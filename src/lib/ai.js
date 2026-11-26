/**
 * AI marking + flashcard generation — provider-agnostic.
 *
 * Two providers are supported and auto-detected from the API-key prefix, so the
 * admin can switch simply by pasting a different key (no redeploy):
 *   • OpenRouter  (key `sk-or-...`)  — RECOMMENDED. One key fans out to dozens of
 *       models; the chain below is all FREE (`:free`) tier, so it costs nothing,
 *       and if one is busy it rolls to the next. Get a key at
 *       https://openrouter.ai/keys
 *   • Groq        (key `gsk_...`)    — legacy. Fast free tier, fewer models.
 *
 * The key lives on the Pi (ai_config.json), never in the browser. Overrides:
 *   VITE_AI_PROVIDER = openrouter | groq
 *   VITE_AI_MODEL    = explicit model id (must belong to the active provider)
 */

// Provider catalogue. `models` is tried top-to-bottom on 429 / unavailable.
import { piBase, piAuthHeaders } from './piClient.js';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase.js';
import { escapeLatexForJson } from './latexJson.js';
import {
  createRateLimiter, chunk, createModelPicker, runPool, formatDuration,
  FAILOVER_STATUSES, isModelRefusal, shouldFailover,
} from './visionQueue.js';

const PROVIDERS = {
  openrouter: {
    label: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    keysUrl: 'https://openrouter.ai/keys',
    // All FREE-tier — strongest general model first, then a deep bench so a
    // single model being rate-limited never takes the app down. OpenRouter
    // pools every provider's free quota behind one key.
    // PREFERENCE order only. What may actually be asked for is the Pi's list,
    // which it builds from OpenRouter's live catalogue of free models
    // (pi-daemon/free_models.py): getAiConfig keeps these in this order, drops
    // any the Pi doesn't offer, and appends the Pi's others. So when OpenRouter
    // retires one of these (it retired five at once in September 2026) it just
    // falls out, instead of 404ing on every call. Mirrors free_models.py.
    models: [
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3-super-120b-a12b:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nex-agi/nex-n2.5-pro:free',
      'openrouter/free',
    ],
    // FREE multimodal models for SPARK vision extraction — they read the actual
    // page image (diagrams, tables, equations, layout) instead of flattened text.
    visionModels: [
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'inclusionai/ling-3.0-flash-vl:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'openrouter/free',
    ],
    // Most free models reject an explicit response_format; we lean on the
    // "Return ONLY valid JSON" prompts + parseLoose instead.
    jsonMode: false,
    // OpenRouter uses these purely for its public app-ranking; harmless.
    headers: {
      'HTTP-Referer': 'https://revizenai.pages.dev',
      'X-Title': 'RevizeNAI',
    },
  },
  groq: {
    label: 'Groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    keysUrl: 'https://console.groq.com/keys',
    // llama-3.1-70b-versatile and llama3-70b-8192 were decommissioned in 2025.
    models: [
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'gemma2-9b-it',
    ],
    jsonMode: true,
    visionModels: [], // Groq has no reliable free vision model
    headers: {},
  },
};

/** Infer which provider a key belongs to from its prefix. */
export function detectProvider(key) {
  const k = String(key || '').trim();
  if (k.startsWith('gsk_')) return 'groq';
  return 'openrouter'; // sk-or-... and anything else default to OpenRouter
}

// ── Server-side key (Trello #127) ────────────────────────────────────────────
// The key used to live in Firestore doc `config/examiner`, which every signed-in
// student could read, and the browser called the provider directly with it. The
// key now lives only on the Pi; the browser posts to /api/v1/ai/chat and never
// sees it. What the client still needs is *which* models it may ask for, which
// the Pi reports from /api/v1/ai/status.
let _status = null;          // cached { configured, provider, models, visionModels, jsonMode }
let _statusPromise = null;

/**
 * Fetch AI availability from the Pi. Cached for the session.
 *
 * LEGACY FALLBACK: the browser used to hold the provider key and call
 * OpenRouter/Groq directly. #127 moved that to the Pi, but the frontend
 * auto-deploys on push while the Pi is deployed by hand — so for a window the
 * client asked for routes that did not exist yet and every AI feature died
 * (#141). If the proxy is missing we fall back to the old direct path, which is
 * exactly the pre-#127 behaviour: no worse than before, and it disappears on its
 * own the moment the Pi ships the proxy.
 */
export async function loadAiStatus() {
  if (_status) return _status;
  if (!_statusPromise) {
    _statusPromise = (async () => {
      try {
        const res = await fetch(`${piBase()}/api/v1/ai/status`, { headers: await piAuthHeaders() });
        if (res.ok) {
          _status = await res.json();
          return _status;
        }
      } catch { /* fall through to legacy */ }

      // Proxy unavailable — try the old Firestore-held key so marking still works.
      try {
        const snap = await getDoc(doc(db, 'config', 'examiner'));
        const key = snap.exists() ? (snap.data().apiKey || '').trim() : '';
        if (key) {
          const provider = (snap.data().provider || detectProvider(key)).trim();
          const p = PROVIDERS[provider] || PROVIDERS.openrouter;
          console.warn('[ai] Pi proxy unavailable, using the legacy direct key path. Deploy the Pi to re-secure it.');
          _status = {
            configured: true, provider, legacyKey: key,
            models: p.models, visionModels: p.visionModels || [], jsonMode: p.jsonMode,
          };
          return _status;
        }
      } catch { /* no legacy key either */ }

      _status = { configured: false, models: [], visionModels: [] };
      return _status;
    })();
  }
  return _statusPromise;
}

/** Kept for callers that used to seed the key at startup — now a no-op warm-up. */
export function setExaminerKey() { loadAiStatus(); }
export function getExaminerKey() { return ''; }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function getAiConfig() {
  const st = _status || { configured: false, provider: 'openrouter', models: [], visionModels: [], jsonMode: false };
  const p = PROVIDERS[st.provider] || PROVIDERS.openrouter;
  // The Pi's list is the ALLOWLIST (what we're permitted to ask for); the local
  // list is the PREFERENCE (what order to try). Taking order from the Pi meant a
  // Pi that hadn't been redeployed dictated latency — it would put a dead model
  // first and every call burned the fallback chain to get past it. Order locally,
  // filter by the Pi, then append anything the Pi allows that we don't rank.
  const allowed = st.models?.length ? st.models : null;
  const models = allowed
    ? [...p.models.filter((m) => allowed.includes(m)),
       ...allowed.filter((m) => !p.models.includes(m))]
    : p.models;
  const vision = st.visionModels?.length
    ? [...(p.visionModels || []).filter((m) => st.visionModels.includes(m)),
       ...st.visionModels.filter((m) => !(p.visionModels || []).includes(m))]
    : (p.visionModels || []);
  const legacy = !!st.legacyKey;
  return {
    // Normally no key in the browser and `url` is the Pi proxy. Only the legacy
    // fallback above puts a key here and points straight at the provider.
    key: st.legacyKey || '', legacy, provider: st.provider || 'openrouter',
    model: models[0],
    url: legacy ? p.url : `${piBase()}/api/v1/ai/chat`,
    headersExtra: legacy ? (p.headers || {}) : {},
    models,
    visionModels: vision,
    jsonMode: !!st.jsonMode,
    headers: {},
    keysUrl: p.keysUrl, providerLabel: p.label,
    configured: !!st.configured, defaultModel: models[0],
  };
}

export const aiConfigured = () => !!getAiConfig().configured;

// Every "AI isn't set up" message shown to a student used to say how to fix
// it: set VITE_AI_API_KEY in .env and redeploy, or the key on the Pi in
// ai_config.json. That's copy for whoever deploys the app — a student has no
// .env file and can't act on any of it, so it just reads as the app being
// broken (Trello #243). One honest, student-facing message instead.
export const AI_UNAVAILABLE_MESSAGE = "Smart AI features aren't switched on right now — check back another time.";

/** True when a key is set AND the active provider offers a free vision model. */
export function aiVisionConfigured() {
  const c = getAiConfig();
  return !!c.configured && c.visionModels.length > 0;
}

// Robustly parse model output into JSON, tolerating code fences and TRUNCATION.
function parseLoose(text) {
  if (!text || !text.trim()) return null;
  let t = escapeLatexForJson(text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
  try { return JSON.parse(t); } catch { /* fall through */ }
  // Salvage: collect every complete flat {...} object from a truncated array.
  const objs = [];
  const re = /\{[^{}]*\}/g;
  let m;
  while ((m = re.exec(t))) { try { objs.push(JSON.parse(m[0])); } catch { /* skip */ } }
  if (objs.length) return objs;
  const om = t.match(/\{[\s\S]*\}/);
  if (om) { try { return JSON.parse(om[0]); } catch { /* skip */ } }
  return null;
}

// One raw chat-completion call (OpenAI-compatible) → model's text output.
async function rawChat(model, prompt, cfg, { maxTokens = 1024, temperature = 0 } = {}) {
  const body = {
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature,
    max_tokens: maxTokens,
  };
  if (cfg.jsonMode) body.response_format = { type: 'json_object' };

  let res;
  try {
    res = await fetch(cfg.url, {
      method: 'POST',
      headers: cfg.legacy
        ? { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}`, ...cfg.headersExtra }
        : await piAuthHeaders(),
      body: JSON.stringify(body),
    });
  } catch (networkErr) {
    // A rejected fetch ("Failed to fetch") means the request never got a readable
    // response — almost always the key's access restrictions (HTTP-referrer /
    // allowed-origins) blocking it, or no network. Surface something actionable.
    const e = new Error(`Could not reach the marking service. Check the API key has no domain/referrer restriction at ${cfg.keysUrl} (or your connection).`);
    e.status = 0;
    throw e;
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    const e = new Error(`HTTP ${res.status} ${t.slice(0, 160)}`);
    e.status = res.status;
    throw e;
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  const finishReason = data?.choices?.[0]?.finish_reason;
  return { text, finishReason };
}

// Shared by every text call this session: the model that last answered goes
// first, and one that 402/404s is skipped from then on, so a retired model
// costs one failed request per session instead of one per mark.
let _textPicker = null;
let _textPickerKey = '';
function textPicker(models) {
  const key = models.join('|');
  if (!_textPicker || key !== _textPickerKey) {
    _textPicker = createModelPicker(models);
    _textPickerKey = key;
  }
  return _textPicker;
}

// Generic JSON generation with model fallback + 429/5xx retry. Returns parsed JSON.
async function chatJSON(prompt, opts = {}) {
  const cfg = getAiConfig();
  if (!cfg.configured) throw new Error('Smart marking is not configured');
  const picker = textPicker(cfg.models);
  let lastErr = new Error('No AI model is available right now');
  for (const m of picker.order()) {
    try {
      const { text, finishReason } = await rawChat(m, prompt, cfg, opts);
      const parsed = parseLoose(text);
      if (parsed != null) { picker.win(m); return parsed; }
      const e = new Error(finishReason === 'length'
        ? 'The response was cut off (try again)'
        : `No usable response${finishReason ? ` (${finishReason})` : ''}`);
      e.status = 503;
      throw e;
    } catch (e) {
      lastErr = e;
      // 413 = payload too large for this model. Fallback models have SMALLER
      // context windows so they'll also 413. Stop immediately rather than
      // burning retries — the caller should reduce its chunk size.
      if (e.status === 413) throw e;
      // Was [404, 429, 500, 503]: a 402 ("no longer free"), a 504 timeout or
      // an unreachable model stopped the whole chain on the first model.
      if (!shouldFailover(e)) throw e;
      picker.fail(m, e.status, e);
      // 429 = rate limited. Back off before trying the next model; anything
      // else says nothing about the next model, so move straight on.
      if (e.status === 429) await sleep(3000);
    }
  }
  throw lastErr;
}

// ── multimodal (vision) variants ──────────────────────────────────────────────
// One raw multimodal call. `content` is the OpenAI content-parts array, e.g.
// [{type:'text',text}, {type:'image_url',image_url:{url:dataUrl}}].
async function rawChatVision(model, content, cfg, { maxTokens = 4000, temperature = 0, timeoutMs = 0 } = {}) {
  // A hung free-model request used to hold its slot until the Pi gave up. With
  // a timeout it fails over to the next model instead (Trello #157).
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const timedOut = () => {
    const e = new Error(`The vision model took longer than ${Math.round(timeoutMs / 1000)}s`);
    e.status = 408;
    return e;
  };
  try {
    let res;
    try {
      res = await fetch(cfg.url, {
        method: 'POST',
        headers: cfg.legacy
          ? { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}`, ...cfg.headersExtra }
          : await piAuthHeaders(),
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature, max_tokens: maxTokens }),
        signal: controller?.signal,
      });
    } catch (networkErr) {
      if (controller?.signal.aborted) throw timedOut();
      const e = new Error(`Could not reach the vision service. Check the API key at ${cfg.keysUrl} (or your connection).`);
      e.status = 0;
      throw e;
    }
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      const e = new Error(`HTTP ${res.status} ${t.slice(0, 160)}`);
      e.status = res.status;
      throw e;
    }
    const data = await res.json();
    return {
      text: data?.choices?.[0]?.message?.content || '',
      finishReason: data?.choices?.[0]?.finish_reason,
    };
  } catch (e) {
    if (controller?.signal.aborted && e.status !== 408) throw timedOut();
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * OCR: extract plain text from an image using vision models.
 * @param {string} dataUrl  base64 data URL (image/png, image/jpeg, image/webp)
 * @returns {Promise<string>}
 */
export async function ocrImageToText(dataUrl) {
  const cfg = getAiConfig();
  if (!cfg.configured) throw new Error('AI not configured');
  if (!cfg.visionModels.length) throw new Error('No vision model available for this provider');
  const content = [
    { type: 'text', text: 'Transcribe ALL text visible in this image. Include headings, bullet points, tables and any other content. Return plain text only, no commentary, no markdown fences.' },
    { type: 'image_url', image_url: { url: dataUrl } },
  ];
  let lastErr;
  for (const m of cfg.visionModels) {
    try {
      const { text } = await rawChatVision(m, content, cfg, { maxTokens: 4000, temperature: 0 });
      if (text && text.trim()) return text.trim();
    } catch (e) {
      lastErr = e;
      if (!shouldFailover(e)) throw e;
      await sleep(e.status === 429 ? 3000 : 800);
    }
  }
  throw lastErr || new Error('Vision OCR failed on all models');
}

/**
 * Mark a question PART-BY-PART against its mark scheme.
 * @returns {Promise<{awarded:number, parts:Array<{part,awarded}>, feedback:string}>}
 */
export async function markWithAI({ subject, level, question, responses }) {
  if (!aiConfigured()) throw new Error('Smart marking is not configured');
  const parts = question.parts || [];

  // Number the mark-scheme points per part so the model can cite them precisely
  // ("awarded 2/3: missed point 2"). A real-paper question has multiple accepted
  // points; an AI/notes question has a single model answer — both work.
  const partsBlock = parts.map((p) => {
    const pts = (p.answer?.points || []);
    const msLines = pts.flatMap((pt, i) => {
      const accepts = (pt.accept || []).join(' / ');
      return accepts ? [`  • [${pt.marks} mk] ${accepts}`] : [];
    });
    const msText = msLines.length ? msLines.join('\n') : `  • ${p.answer?.raw || '(examiner judgement)'}`;
    const stu = String(responses?.[p.part] ?? '').trim() || '(blank)';
    return `PART (${p.part || '·'}), worth ${p.marks} mark${p.marks !== 1 ? 's' : ''}
Question: ${p.stem || '(see context)'}
Mark-scheme points (award up to ${p.marks}):
${msText}
Student wrote: ${stu}`;
  }).join('\n\n');

  const solutionBlock = question.solution
    ? `\nINDICATIVE CONTENT / MARK SCHEME SOLUTION:\n${question.solution}\n`
    : '';

  const prompt =
`You are a fair CCEA ${level || ''} ${subject || ''} examiner marking a student's answer part by part, STRICTLY against the official mark scheme.

MARKING RULES:
- Award each part only up to its stated marks. NEVER exceed a part's mark total.
- A mark IS earned when the student's answer means the SAME as a mark-scheme point, accept synonyms, paraphrase, different word order, minor spelling/grammar slips.
- Do NOT require exact wording. Reward correct meaning.
- Award one mark per DISTINCT mark-scheme point the student satisfies, up to the part total.
- For levels-of-response questions, use the indicative content / band descriptors to pick the band, then award marks in the middle of that band.
- The student is NOT required to show working. NEVER deduct marks because working or method steps are absent, only the final answer and stated mark-scheme points matter.
- Ground EVERY decision in the mark-scheme points listed. Do not credit anything the scheme does not allow.

CONTEXT (stimulus / reading text, if any):
${question.context || '(none)'}
${solutionBlock}
PARTS TO MARK:
${partsBlock}

For EACH part provide:
- "awarded": integer marks given (0..part total).
- "credited": array of the mark-scheme points (short phrase each) the student DID earn.
- "missed": array of the mark-scheme points the student did NOT earn (the marks they lost).
- "explanation": 1-3 sentences citing those points directly, e.g. "Awarded 2/3: you gave X and Y, but missed 'activation energy'." Never vague.

Also provide a "summary": one sentence of overall encouragement or key takeaway.

Return ONLY valid JSON (no markdown fences):
{"parts": [{"part": "a", "awarded": 2, "credited": ["X", "Y"], "missed": ["activation energy"], "explanation": "Awarded 2/3: you gave X and Y but missed activation energy (1 mark)."}, ...], "summary": "..."}`;

  const parsed = await chatJSON(prompt, { maxTokens: 1400, temperature: 0 });

  const cleanList = (a) => (Array.isArray(a) ? a : [])
    .map((s) => String(s).trim()).filter(Boolean).slice(0, 6);
  const map = {};
  for (const x of (parsed.parts || [])) {
    const key = String(x.part).replace(/[()]/g, '');
    map[key] = {
      awarded: x.awarded,
      explanation: String(x.explanation || '').trim(),
      credited: cleanList(x.credited),
      missed: cleanList(x.missed),
    };
  }
  let awarded = 0;
  const outParts = parts.map((p) => {
    const entry = map[p.part] || {};
    // Bracket guard — a part's award can never exceed its mark total (so the
    // question total can never exceed the paper bracket).
    const a = Math.max(0, Math.min(p.marks || 1, Math.round(Number(entry.awarded) || 0)));
    awarded += a;
    return {
      part: p.part, awarded: a, marks: p.marks || 1,
      explanation: entry.explanation || '',
      credited: entry.credited || [],
      missed: a >= (p.marks || 1) ? [] : (entry.missed || []), // full marks ⇒ nothing missed
    };
  });
  return {
    awarded,
    parts: outParts,
    feedback: String(parsed.summary || parsed.feedback || '').slice(0, 400),
  };
}

/** Lightweight connectivity test for the Settings screen. */
export async function testAI() {
  return markWithAI({
    subject: 'test', level: '',
    question: { context: '', parts: [{ part: 'a', marks: 1, stem: 'Reply ok', answer: { raw: 'ok', points: [{ marks: 1, accept: ['ok'] }] } }] },
    responses: { a: 'ok' },
  });
}

// ── MCQ option repair ─────────────────────────────────────────────────────────

/**
 * CCEA language papers lay out A/B/C options in a horizontal 3-column grid.
 * pdfLines.js collapses each row into one string, so options like "fireworks.",
 * "parades.", "markets." all merge — neither them nor the trailing "A B C" row
 * matches the parser's OPTION_RE, leaving every MCQ part with an empty options
 * array and all three option texts glued into the stem.
 *
 * This function sends every such broken question to the AI in a SINGLE call,
 * asks it to un-merge the options, and patches the returned corrections back in.
 * Falls back to the original array if the AI call fails for any reason.
 *
 * @param {Array} questions  parsed question array from scraper.js
 * @returns {Promise<Array>} same array, with options populated where possible
 */
export async function repairMcqOptions(questions) {
  if (!aiConfigured()) return questions;

  // Only questions where at least one part is mcq-typed, has no options array,
  // but has a single letter in the mark-scheme answer — those are the broken ones.
  const broken = questions.filter((q) =>
    q.type === 'mcq' &&
    q.parts.some(
      (p) => (!p.options || p.options.length === 0) &&
             /^[A-G]$/.test((p.answer?.raw || '').trim()),
    ),
  );
  if (!broken.length) return questions;

  // Build a compact but complete description of every broken question.
  const block = broken.map((q) => {
    const partLines = q.parts.map((p) =>
      `  Part (${p.part}): "${String(p.stem || '').slice(0, 300)}" | correct: ${p.answer?.raw || '?'}`,
    ).join('\n');
    return `Q${q.n} "${q.title || ''}":\n  Passage: "${String(q.context || '').slice(0, 250)}"\n${partLines}`;
  }).join('\n\n');

  const prompt =
`A PDF parser merged horizontal MCQ answer options into the question stem.
For each part, separate the THREE individual options (A, B, C) from the garbled stem.
The "correct" letter confirms which option is right, use it as a sanity check.

RULES:
- Every part has exactly 3 options: A, B, C.
- Options are short phrases (1–8 words each).
- "stem" in your output must be the question only, no option text.
- Keep option text concise and accurate to the passage.

QUESTIONS:
${block}

Return ONLY valid JSON (absolutely no markdown fences):
{"repairs":[{"n":8,"parts":[{"part":"a","stem":"clean stem text","options":[{"label":"A","text":"..."},{"label":"B","text":"..."},{"label":"C","text":"..."}]}]}]}`;

  try {
    const raw = await chatJSON(prompt, { maxTokens: 2400, temperature: 0 });
    const repairs = Array.isArray(raw?.repairs) ? raw.repairs : [];
    const byN = new Map(repairs.map((r) => [Number(r.n), r]));

    return questions.map((q) => {
      const fix = byN.get(q.n);
      if (!fix) return q;
      const byPart = new Map((fix.parts || []).map((p) => [String(p.part), p]));
      return {
        ...q,
        parts: q.parts.map((p) => {
          const rp = byPart.get(String(p.part));
          if (!rp || !Array.isArray(rp.options) || rp.options.length < 2) return p;
          return {
            ...p,
            stem: String(rp.stem || p.stem).trim(),
            options: rp.options.map((o) => ({ label: String(o.label), text: String(o.text || '') })),
          };
        }),
      };
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[AI] MCQ option repair failed (non-fatal):', e.message);
    return questions; // display slightly garbled rather than crash
  }
}

// ── AI question-bank extraction (PDF pair → structured questions) ─────────────

const onlyLetter = (s) => {
  const m = String(s || '').trim().match(/[A-G]/i);
  return m ? m[0].toUpperCase() : '';
};

// Map one AI-returned question object onto the app's internal question schema
// (the exact shape the renderers + marker expect).
function mapAiQuestion(q) {
  const type = ['short_answer', 'translation', 'gapfill', 'mcq', 'matching', 'wordbank', 'working']
    .includes(q.type) ? q.type : 'short_answer';
  const isLetter = type === 'mcq' || type === 'matching' || type === 'wordbank';

  const parts = (Array.isArray(q.parts) && q.parts.length ? q.parts : [{ part: '', stem: q.stem || '', marks: q.marks, answer: q.answer }])
    .map((p) => {
      const marks = Math.max(1, parseInt(p.marks, 10) || 1);
      let answer;
      if (isLetter) {
        const L = onlyLetter(p.answer);
        answer = { raw: L, points: [{ marks, accept: L ? [L] : [] }] };
      } else {
        const raw = String(p.answer ?? '').trim();
        const accept = [raw, ...(Array.isArray(p.acceptable) ? p.acceptable : [])]
          .map((s) => String(s).trim()).filter(Boolean);
        answer = { raw, points: [{ marks, accept: [...new Set(accept)] }] };
      }
      const out = {
        part: String(p.part ?? '').replace(/[()]/g, '').trim(),
        stem: String(p.stem ?? '').trim(),
        marks, answer, options: [],
      };
      if (type === 'mcq' && Array.isArray(p.options)) {
        out.options = p.options
          .map((o) => ({ label: onlyLetter(o.label) || String(o.label || '').trim(), text: String(o.text || '').trim() }))
          .filter((o) => o.label);
      }
      return out;
    });

  // Shared option pool (matching) / word bank (wordbank), from question-level options.
  const qOptions = (Array.isArray(q.options) ? q.options : [])
    .map((o) => ({ label: String(o.label || '').trim(), text: String(o.text || '').trim() }))
    .filter((o) => o.label);

  const out = {
    n: q.n,
    title: String(q.title || `Question ${q.n}`).trim(),
    type,
    instruction: String(q.instruction || '').trim(),
    context: String(q.context || '').trim(),
    solution: String(q.solution || '').trim(),
    options: type === 'matching' ? qOptions : [],
    optionLabels: [],
    wordbank: type === 'wordbank' ? qOptions.map((o) => ({ label: o.label, word: o.text })) : [],
    parts,
    marks: parts.reduce((s, p) => s + (p.marks || 0), 0),
    requiresImage: !!q.requiresImage,
  };
  if (type === 'mcq') out.optionLabels = [...new Set(parts.flatMap((p) => (p.options || []).map((o) => o.label)))].sort();
  if (type === 'matching') out.optionLabels = qOptions.map((o) => o.label);
  return out;
}

/**
 * AI-driven question-bank extraction.
 *
 * Sends the raw PDF text (paper + mark scheme) directly to the AI — no
 * pre-segmentation on our side, which was the source of "no questions detected"
 * failures when question numbers appeared alone on a line or used unusual
 * formatting. The AI reads the full text, identifies every question, and emits
 * structured JSON. Image-dependent questions are flagged and dropped by the
 * caller.
 *
 * We chunk ONLY because Groq has a per-call token limit (~8 k output). Each
 * chunk is a TEXT WINDOW (a run of lines), not a logical-question boundary, and
 * we ask the AI to extract whatever complete questions appear in it. Incomplete
 * questions at chunk boundaries come out on the next call.
 *
 * @returns {Promise<Array>} questions in the app's internal schema (transient
 *   `requiresImage` flag included). Throws on hard auth failure or if nothing
 *   is extracted, so the caller can fall back to the deterministic parser.
 */
export async function aiScrapeQuestions({ subject, level, tier, paperText, msText, onStatus }) {
  if (!aiConfigured()) throw new Error('AI parser not configured');

  // Clean up the raw PDF text: collapse noise lines, normalise spacing.
  const clean = (t) => String(t)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:\d{4,6}\.\d|\*[0-9A-Z]+\*|\[?Turn over\]?|BLANK PAGE|DO NOT WRITE|For Examiner|Question Number\s+Marks?|THIS IS THE END|Sources?:.*|Centre Number|Candidate Number|Available Marks?|AVAILABLE MARKS?)/i.test(l))
    .join('\n');

  const paperClean = clean(paperText);
  const msClean    = clean(msText);

  // Keep windows small enough to fit inside even Groq's smaller fallback models.
  // llama-3.1-8b-instant has ~8k token limit; 2500 chars paper + 2500 chars MS
  // + prompt overhead stays comfortably under that.
  const WINDOW = 2500, OVERLAP = 300;
  const pLines = paperClean.split('\n');
  const windows = [];
  let start = 0;
  while (start < pLines.length) {
    const chunk = [];
    let len = 0;
    let i = start;
    while (i < pLines.length && len < WINDOW) { chunk.push(pLines[i]); len += pLines[i].length + 1; i++; }
    windows.push(chunk.join('\n'));
    if (i >= pLines.length) break;
    // Step back `OVERLAP` chars so we don't miss a question split across windows.
    let back = 0;
    while (i > start + 1 && back < OVERLAP) { i--; back += pLines[i].length + 1; }
    start = i;
  }

  // Keep track of which question numbers we've already emitted so overlapping
  // windows don't produce duplicates.
  const seenN = new Set();
  const out = [];

  const systemNote =
`You are extracting exam questions from a CCEA ${level || ''} ${subject || ''}${tier ? ` (${tier} tier)` : ''} past paper for a revision app.`;

  const schema =
`For EVERY question in the paper text below, output one JSON object with:
  "n": integer question number.
  "title": ≤8-word summary.
  "type": one of "short_answer" | "translation" | "gapfill" | "mcq" | "matching" | "wordbank" | "working".
        Use "working" for maths/calculation questions. Use "translation" for translate-into/from a language.
        Use "gapfill" when the student fills blanks in sentences. Use "wordbank" when a word pool is given.
        Use "mcq" for tick-one-of-several. Use "matching" for letter-match tasks. Otherwise "short_answer".
  "instruction": the command verb / instruction line, if any.
  "context": any reading passage, data table, quote or stimulus text printed IN THE PAPER that the student needs.
             Reproduce it faithfully. If it is a picture/diagram description or reference, set requiresImage:true instead.
  "parts": array, one entry per labelled sub-part (a),(b),(c)… If none, one entry with "part":"".
    Each part:
      "part": letter without brackets, or "".
      "stem": EXACT question text. NEVER empty, if the stem is only in the main question, repeat it here.
              For gapfill/wordbank replace each blank with ____.
      "marks": integer (from [n] in paper or mark scheme).
      "answer": correct answer from the MARK SCHEME.
                For mcq/matching/wordbank: the single correct LETTER (A–G only).
                For everything else: the model-answer text.
      "acceptable": (written parts only) array of accepted alternatives from the mark scheme.
      "options": (mcq parts only) [{"label":"A","text":"…"}, …], each option as a separate object.
  "options": (matching / wordbank questions) the shared letter pool at question level: [{"label":"A","text":"…"}, …].
  "solution": (working/maths only) full worked solution from the mark scheme.
  "requiresImage": true when the question or part CANNOT be answered without seeing a diagram, photo, picture,
                   graph, table, chart, or map that is NOT reproduced as text. Set true for ANY of these:
                   • the stem says "from the graph/table/figure/diagram", "use the data", "Fig. N", "shown above/below"
                   • the stem asks to "draw", "plot", "sketch", or "complete the table/chart"
                   • the stem says "label", "name the parts", "add to the diagram"
                   • the answer requires reading a specific number off a graph/table not given in the text
                   • picture-to-word matching in any subject/language
                   When in doubt about a graph/diagram reference, set true, it's safer to skip than to show a broken question.

RULES:
- Include ONLY questions that have AT LEAST ONE complete part with a non-empty stem.
- Do NOT invent answers not in the mark scheme.
- Do NOT merge MCQ option text into the question stem.
- Omit questions entirely if all parts require an image (requiresImage:true for the whole question is fine too).
- For science subjects (Biology, Chemistry, Physics), write chemical formulae using _ for subscripts: CO_2, H_2O, C_6H_12O_6.`;

  for (let wi = 0; wi < windows.length; wi++) {
    onStatus?.(`AI reading paper… section ${wi + 1}/${windows.length}`);

    const prompt =
`${systemNote}

${schema}

PAPER TEXT (section ${wi + 1} of ${windows.length}):
"""
${windows[wi]}
"""

MARK SCHEME (full):
"""
${msClean.slice(0, 2500)}
"""

Return ONLY valid JSON, no markdown, no explanation:
{"questions":[…]}`;

    try {
      const parsed = await chatJSON(prompt, { maxTokens: 8000, temperature: 0 });
      const arr = Array.isArray(parsed) ? parsed
        : (Array.isArray(parsed?.questions) ? parsed.questions : []);
      for (const q of arr) {
        const n = Number(q.n);
        if (!n || seenN.has(n)) continue; // skip duplicates from overlap
        seenN.add(n);
        out.push(mapAiQuestion(q));
      }
    } catch (e) {
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
      // eslint-disable-next-line no-console
      console.warn(`[AI] window ${wi + 1} failed (non-fatal):`, e.message);
    }
    await sleep(1500); // give Groq rate-limit headroom between windows
  }

  if (!out.length) throw new Error('AI parser produced no questions from this paper');
  // Sort by question number so they appear in exam order.
  out.sort((a, b) => (a.n || 0) - (b.n || 0));
  return out;
}

/**
 * SPARK vision extraction — the high-fidelity path.
 *
 * Instead of flattening the PDF to text (which mangles diagrams, tables,
 * multi-column layouts, sub/superscripts and the question→part→roman hierarchy),
 * this hands the model the actual RENDERED PAGE IMAGE. A free multimodal model
 * reads each page the way a human examiner would and returns clean, structured
 * questions — and because we feed it one page at a time, every question is
 * tagged with the exact page it came from, so diagram pages are pinpointed for
 * free (no fuzzy text search later).
 *
 * @param {Object} p
 * @param {Array<{pageNum:number, dataUrl:string}>} p.pageImages rendered paper pages
 * @param {string} p.msText  mark-scheme text (cheap to pass; images optional)
 * @returns {Promise<Array>} questions in the app's internal schema, each carrying
 *   a `pageNum` (source page) and transient `requiresImage` flag.
 */
export async function aiVisionScrapeQuestions({ subject, level, tier, pageImages, msText, onStatus }) {
  if (!aiVisionConfigured()) throw new Error('Vision extraction not available');
  const cfg = getAiConfig();

  const msClean = String(msText || '')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
    .slice(0, 6000);

  // Where the time went (Trello #157, second pass): one request per page, each
  // re-sending the whole mark scheme; every page walking the model list from
  // the top and sleeping after each failure; a flat 1.2s pause per page; and no
  // timeout, so a hung free-model request held its slot for three minutes. One
  // 32-page paper also spent most of the free tier's DAILY request allowance.
  const PAGES_PER_REQUEST = 3;   // a batch that fails is re-read page by page
  const CONCURRENCY = 4;
  const PER_MINUTE = 16;         // under the free tier's 20 a minute, with headroom
  // Backstop only. The Pi gives up at 95s and answers with a readable 504,
  // before Cloudflare's 100s cut-off, whose 524 the browser shows as a bare
  // CORS failure. This fires only if the Pi itself never answers.
  const TIMEOUT_MS = 105_000;

  const schemaFor = (pages) => {
    const many = pages.length > 1;
    return `Extract EVERY exam question visible on ${many ? `these ${pages.length} page images` : 'this page image'} of a CCEA ${level || ''} ${subject || ''}${tier ? ` (${tier} tier)` : ''} past paper.${many ? `
The images are, in order: ${pages.map((p, i) => `image ${i + 1} = page ${p.pageNum}`).join(', ')}.` : ''}
Output one JSON object per question with:${many ? `
  "page": the page number (from the list above) the question starts on.` : ''}
  "n": integer question number (as printed). If a question continues from a previous page with no number visible, use its number if you can infer it, else omit it.
  "title": ≤8-word summary.
  "type": "short_answer" | "translation" | "gapfill" | "mcq" | "matching" | "wordbank" | "working".
  "instruction": the command/instruction line if any.
  "context": passage / data / quote / table printed on the page that the student needs. Transcribe tables faithfully as text. If the essential stimulus is a DIAGRAM/photo/graph that cannot be written as text, leave context short and set requiresImage:true.
  "parts": one entry per labelled sub-part (a),(b),(i),(ii)… Each: "part" (label without brackets, e.g. "a" or "b i"), "stem" (EXACT question text, never empty), "marks" (integer from the [n] on the page or the mark scheme), "answer" (from the MARK SCHEME, single LETTER A–G for mcq/matching/wordbank, else model answer), "acceptable" (array of accepted alternatives, written parts), "options" (mcq only: [{"label":"A","text":"…"}]).
  "options": (matching/wordbank) the shared pool [{"label":"A","text":"…"}].
  "solution": (working/maths) the full worked solution from the mark scheme.
  "requiresImage": true if the question CANNOT be answered without seeing a diagram/graph/figure/photo/map on the page (e.g. "from the graph", "Fig. 2", "complete the diagram", "label the parts", picture-matching).

RULES:
- Keep the question→part→roman hierarchy SEPARATE. Never merge a part's stem into the parent stem (no run-on sentences).
- Never merge MCQ option text into the stem.
- Use the mark scheme for answers; do not invent them.
- Sciences: write formulae with _ for subscripts (CO_2, H_2O).
- ${many ? 'Pages with NO questions (cover/blank/formula sheet) contribute nothing. If none of the pages have questions' : 'If the page has NO questions (cover/blank/formula sheet)'}, return {"questions":[]}.`;
  };

  const picker = createModelPicker(cfg.visionModels);
  const limiter = createRateLimiter({ perMinute: PER_MINUTE });
  const stats = { requests: 0, failovers: 0, retriedBatches: 0, models: {} };
  const started = Date.now();
  const total = pageImages.length;
  const seenN = new Set();
  const out = [];
  let done = 0;

  // Counts pages FINISHED, not pages started: the old "Reading page 15/32"
  // ticked up as requests began, so it sat on a number for minutes.
  const report = () =>
    onStatus?.(`SPARK vision: ${done} of ${total} pages read · ${formatDuration(Date.now() - started)}`);

  // One multimodal request for a group of pages, trying models in picker order.
  async function ask(pages) {
    const content = [
      { type: 'text', text:
`${schemaFor(pages)}

MARK SCHEME (full paper, for answers):
"""
${msClean}
"""

Return ONLY valid JSON: {"questions":[…]}` },
      ...pages.map((p) => ({ type: 'image_url', image_url: { url: p.dataUrl } })),
    ];
    let lastErr = new Error('No vision model available for this provider');
    for (const m of picker.order()) {
      await limiter.acquire();
      stats.requests += 1;
      try {
        const { text, finishReason } = await rawChatVision(m, content, cfg, {
          maxTokens: pages.length > 1 ? 8000 : 5000, temperature: 0, timeoutMs: TIMEOUT_MS,
        });
        const parsed = parseLoose(text);
        if (parsed == null) {
          const e = new Error(finishReason === 'length' ? 'Response cut off' : 'No usable response');
          e.status = 503;
          throw e;
        }
        picker.win(m);
        stats.models[m] = (stats.models[m] || 0) + 1;
        const questions = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.questions) ? parsed.questions : []);
        return { questions, cutOff: finishReason === 'length' };
      } catch (e) {
        if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
        lastErr = e;
        if (!shouldFailover(e)) throw e;
        picker.fail(m, e.status, e);
        stats.failovers += 1;
        if (e.status === 429) await sleep(3000); // the one failure worth waiting out
      }
    }
    throw lastErr;
  }

  async function retrySingly(pages) {
    stats.retriedBatches += 1;
    for (const p of pages) await readPages([p]); // eslint-disable-line no-use-before-define
  }

  async function readPages(pages) {
    let res;
    try {
      res = await ask(pages);
    } catch (e) {
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
      if (pages.length > 1) return retrySingly(pages);
      // eslint-disable-next-line no-console
      console.warn(`[vision] page ${pages[0].pageNum} failed (non-fatal):`, e.message);
      done += 1;
      report();
      return undefined;
    }
    // A batch whose answer ran out of room has silently lost its last
    // questions: re-read those pages one at a time rather than keep half.
    if (res.cutOff && pages.length > 1) return retrySingly(pages);

    for (const q of res.questions) {
      const n = Number(q.n);
      if (!n || seenN.has(n)) continue;
      seenN.add(n);
      const mapped = mapAiQuestion(q);
      // Exact source page → precise diagram render. Only trust the page the
      // model names if it is one of the pages it was actually shown.
      const claimed = Number(q.page);
      mapped.pageNum = pages.some((p) => p.pageNum === claimed) ? claimed : pages[0].pageNum;
      out.push(mapped);
    }
    done += pages.length;
    report();
    return undefined;
  }

  onStatus?.(`SPARK vision: reading ${total} pages…`);
  const batches = chunk(pageImages, PAGES_PER_REQUEST);
  await runPool(batches, readPages, CONCURRENCY);

  const elapsed = Date.now() - started;
  onStatus?.(`SPARK vision: read ${total} pages in ${formatDuration(elapsed)}`);
  // Real numbers from a real run, so the next "it's slow" comes with evidence.
  // eslint-disable-next-line no-console
  console.info('[vision] run stats', {
    pages: total, batches: batches.length, elapsedMs: elapsed, ...stats, deadModels: picker.dead(),
  });

  if (!out.length) throw new Error('Vision parser produced no questions from this paper');
  out.sort((a, b) => (a.n || 0) - (b.n || 0));
  return out;
}

// ── Mock-exam generation (Flagship #22) ───────────────────────────────────────

/**
 * Generate an ORIGINAL, real-format CCEA practice paper targeting specific topics
 * (Flagship #22 — Mock Exam Studio). Unlike aiScrapeQuestions (which extracts from
 * a real paper PDF), this AUTHORS exam-style questions across the given topics with
 * a realistic mark spread + mark schemes, so a student can sit a timed mock tuned
 * to their weak spots and be examiner-graded against a boundary.
 *
 * @param {object} p
 * @param {string} p.subject
 * @param {string} p.level
 * @param {string} [p.tier]
 * @param {Array<{name, unit}>} p.topics  target topics (from the Marks Engine)
 * @param {number} p.targetMarks          ~total marks to aim for
 * @returns {Promise<Array>} questions in the app's internal schema (markMode 'ai',
 *   tagged with topic/unit, mock:true). Throws if nothing usable is produced.
 */
export async function generateMockPaper({ subject, level, tier, topics = [], targetMarks = 60, onStatus }) {
  if (!aiConfigured()) throw new Error('Smart generation is not configured');
  const picked = topics.filter((t) => t && t.name).slice(0, 10);
  if (!picked.length) throw new Error('No topics to build a mock from');

  // Split into batches so each call stays well within token limits and the marks
  // accumulate toward the target across batches.
  const perBatch = 5;
  const batches = [];
  for (let i = 0; i < picked.length; i += perBatch) batches.push(picked.slice(i, i + perBatch));
  const marksPerBatch = Math.max(20, Math.round(targetMarks / batches.length));

  const out = [];
  let n = 1;
  for (let b = 0; b < batches.length; b++) {
    onStatus?.(`Writing your paper… section ${b + 1}/${batches.length}`);
    const topicList = batches[b].map((t, i) => `${i + 1}. ${t.name}${t.unit ? ` (${t.unit})` : ''}`).join('\n');
    const prompt =
`You are a CCEA ${level || ''} ${subject || ''}${tier ? ` (${tier} tier)` : ''} examiner writing an ORIGINAL practice paper.

Write exam-style questions covering ONLY these topics:
${topicList}

Aim for about ${marksPerBatch} marks total in this section, with a realistic CCEA spread:
- several 1-3 mark recall / short-answer questions (real CCEA command words: State, Name, Define, Give)
- some 4-6 mark "Describe / Explain" questions
- where the topic suits it, one 8-10 mark extended question with a levels-of-response indicative-content "solution".
For any calculation (maths/physics/chemistry), use type "working" and give a full worked "solution".

For EACH question output one JSON object:
  "title": <=8-word summary
  "type": "short_answer" | "working"
  "topic": the EXACT topic name from the list it tests
  "instruction": the command line if any
  "parts": [{ "part": "a"|"" , "stem": exact question text, "marks": integer,
              "answer": model answer from a standard CCEA mark scheme,
              "acceptable": [accepted alternative points/answers] }]
  "solution": full worked solution (working) or indicative content (extended), else ""

Rules:
- Base every answer on standard CCEA mark-scheme content for the topic. Do NOT invent non-CCEA content.
- Do NOT write any question that needs a diagram, graph, photo or data the student can't see.
- Sciences: write formulae with _ for subscripts (CO_2, H_2O).

Return ONLY valid JSON: {"questions":[…]}`;

    try {
      const parsed = await chatJSON(prompt, { maxTokens: 7000, temperature: 0.3 });
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.questions) ? parsed.questions : []);
      for (const q of arr) {
        const mapped = mapAiQuestion({ ...q, n: n++ });
        if (!mapped.parts.length || mapped.parts.every((p) => !p.stem)) continue;
        if (mapped.requiresImage) continue; // belt-and-braces: no diagram questions in a mock
        mapped.markMode = 'ai';
        mapped.mock = true;
        mapped.topic = q.topic || batches[b][0]?.name || null;
        mapped.unit = batches[b].find((t) => t.name === q.topic)?.unit || batches[b][0]?.unit || null;
        out.push(mapped);
      }
    } catch (e) {
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
      // eslint-disable-next-line no-console
      console.warn(`[mock] section ${b + 1} failed (non-fatal):`, e.message);
    }
    await sleep(600);
  }

  if (!out.length) throw new Error('The mock generator produced no questions, try again');
  return out;
}

// ── Topic generation (onboarding) ─────────────────────────────────────────────

/**
 * Ask the model for the main revision topics of a CCEA subject, so onboarding
 * can seed a topic-centric schedule without the student typing anything.
 * Falls back to throwing if AI is unavailable — callers should catch and seed a
 * single general slot instead.
 * @returns {Promise<string[]>} a deduped list of topic names (may be empty)
 */
export async function generateTopics({ subject, level, tier }) {
  if (!aiConfigured()) throw new Error('Smart generation is not configured');
  const prompt =
`List the main revision topics a student must cover for CCEA ${level || ''} ${subject || ''}${tier ? ` (${tier} tier)` : ''}.
Base it on the official CCEA specification content. Give the actual unit/topic names a student would recognise, not generic study advice.
Aim for 8-20 concise topics covering the whole course.

Return ONLY valid JSON: {"topics": ["Topic one", "Topic two", ...]}`;
  const parsed = await chatJSON(prompt, { maxTokens: 900, temperature: 0.2 });
  const arr = Array.isArray(parsed) ? parsed : (parsed?.topics || []);
  const seen = new Set();
  const out = [];
  for (const t of arr) {
    const name = String(typeof t === 'string' ? t : (t?.name || t?.topic || '')).trim();
    if (!name || name.length > 90) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.slice(0, 24);
}

/**
 * CCEA spec-statement checklist for a single topic (Roadmap #19). Returns the
 * "students should be able to…" assessment statements a student is examined
 * against for this topic, so they can tick off exactly what they've mastered.
 * Grounded in the official CCEA specification; CCEA only.
 * @returns {Promise<string[]>} concise spec statements (may be empty)
 */
export async function generateSpecStatements({ subject, level, unit, topic }) {
  if (!aiConfigured()) throw new Error('Smart generation is not configured');
  const prompt =
`List the official CCEA ${level || ''} ${subject || ''} specification assessment statements for the topic "${topic}"${unit ? ` within ${unit}` : ''}.
These are the "students should be able to…" learning outcomes this topic is assessed against, as written in the CCEA specification. Base them on the real CCEA spec, do not invent content from other exam boards.
Give 4-12 concise, specific, individually-testable statements. Start each with a command verb (Describe, Explain, State, Define, Calculate, Compare, Evaluate, Outline). No numbering, no preamble.

Return ONLY valid JSON: {"statements": ["Describe …", "Explain …"]}`;
  const parsed = await chatJSON(prompt, { maxTokens: 800, temperature: 0.2 });
  const arr = Array.isArray(parsed) ? parsed : (parsed?.statements || []);
  const seen = new Set();
  const out = [];
  for (const s of arr) {
    const text = String(typeof s === 'string' ? s : (s?.text || s?.statement || '')).trim();
    if (!text || text.length > 200) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out.slice(0, 12);
}

/**
 * Post-paper review: an examiner-style overview of what to improve, with the
 * weakest areas named so the UI can link to matching flashcards and notes.
 * @param {Object} p
 * @param {Array<{n, title, unit, topic, awarded, total}>} p.results per-question scores
 * @returns {Promise<{overview:string, weakTopics:string[], strengths:string[]}>}
 */
export async function generatePaperReview({ subject, level, paperLabel, results }) {
  if (!aiConfigured()) throw new Error('Smart marking is not configured');
  const lines = (results || []).map((r) =>
    `Q${r.n ?? '?'} [area: ${r.topic || r.unit || 'General'}] "${String(r.title || '').slice(0, 80)}", scored ${r.awarded}/${r.total}`);
  const prompt =
`You are a supportive CCEA ${level || ''} ${subject || ''} examiner reviewing a student's completed practice paper${paperLabel ? ` (${paperLabel})` : ''}.

PER-QUESTION RESULTS:
${lines.join('\n')}

Write:
- "overview": 3-5 sentences for the student. State overall performance, the specific content areas costing them the most marks and WHY (use the question titles to infer the actual topic, e.g. "photosynthesis", "the carbon cycle"), and one concrete next step. Address the student as "you". No generic filler.
- "weakTopics": 1-5 short topic names where they lost the most marks, most-costly first. Use recognisable course topic wording taken from the question titles/areas above.
- "strengths": 0-3 short topic names they did well in.

Return ONLY valid JSON (no markdown fences):
{"overview": "...", "weakTopics": ["..."], "strengths": ["..."]}`;
  const parsed = await chatJSON(prompt, { maxTokens: 900, temperature: 0.2 });
  const clean = (a, n) => (Array.isArray(a) ? a : []).map((s) => String(s).trim()).filter(Boolean).slice(0, n);
  return {
    overview: String(parsed.overview || '').trim().slice(0, 1500),
    weakTopics: clean(parsed.weakTopics, 5),
    strengths: clean(parsed.strengths, 3),
  };
}

// ── Flashcard generation ──────────────────────────────────────────────────────

/** Split long spec text into chunks (~maxChars) on paragraph boundaries. */
export function chunkText(text, maxChars = 8000) {
  const paras = String(text).split(/\n{2,}/);
  const chunks = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + '\n\n' + p).length > maxChars && cur) { chunks.push(cur); cur = p; }
    else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}

/**
 * Generate comprehension questions from a student's own notes.
 * Every piece of information in the notes becomes a testable question.
 * Questions are returned in the app's internal question schema so they can
 * be imported directly into the question bank via importQuestionBank.
 * @returns {Promise<Array>} questions in the app's internal schema
 */
export async function generateNotesQuestions({ subject, level, text, onStatus }) {
  if (!aiConfigured()) throw new Error(AI_UNAVAILABLE_MESSAGE);

  const clean = (t) => String(t)
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  const cleaned = clean(text);

  const chunks = chunkText(cleaned, 4000);
  const all = [];
  const seen = new Set();
  let n = 1;

  for (let i = 0; i < chunks.length; i++) {
    onStatus?.(`Generating questions… section ${i + 1}/${chunks.length}`);

    const prompt =
`You are generating comprehension questions from a student's revision notes for ${level || ''} ${subject || ''}.

Read every piece of information in the notes below and write a question for each one that would test a student's understanding. Cover EVERYTHING, definitions, facts, processes, causes, effects, examples, dates, names, formulas. Do not skip anything.

For each question:
- "stem": a clear question that tests understanding of one piece of information from the notes
- "answer": the correct answer, drawn directly from the notes
- "acceptable": array of 1-3 paraphrased alternatives that would also be correct

Return ONLY valid JSON, no markdown:
{"questions":[{"stem":"...","answer":"...","acceptable":["..."]}]}

NOTES:
"""
${chunks[i]}
"""`;

    try {
      const parsed = await chatJSON(prompt, { maxTokens: 6000, temperature: 0.2 });
      const arr = Array.isArray(parsed) ? parsed
        : (Array.isArray(parsed?.questions) ? parsed.questions : []);
      for (const q of arr) {
        const stem = String(q.stem || '').trim();
        const answer = String(q.answer || '').trim();
        if (!stem || !answer) continue;
        const key = stem.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
        const accept = [answer, ...(Array.isArray(q.acceptable) ? q.acceptable : [])]
          .map((s) => String(s).trim()).filter(Boolean);
        all.push({
          n: n++,
          title: stem.slice(0, 60),
          type: 'short_answer',
          instruction: '',
          context: '',
          options: [], optionLabels: [], wordbank: [],
          parts: [{
            part: '',
            stem,
            marks: 1,
            options: [],
            answer: { raw: answer, points: [{ marks: 1, accept: [...new Set(accept)] }] },
          }],
          marks: 1,
          markMode: 'ai',
        });
      }
    } catch (e) {
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
      // eslint-disable-next-line no-console
      console.warn(`[AI] notes chunk ${i + 1} failed (non-fatal):`, e.message);
    }
    await sleep(400);
  }

  if (!all.length) throw new Error('No questions could be generated from these notes');
  return all;
}

/**
 * Turn a student's OWN revision notes into flashcards. Unlike generateFlashcards
 * (which expects formal CCEA spec text and numbered topics), this prompt is tuned
 * for free-form notes: it pulls every fact into a Q→A card and files it under the
 * note's title rather than a spec number. In-run deduped; cross-run dedup happens
 * in DataContext.addFlashcards.
 * @returns {Promise<Array<{front,back,unit,topic}>>}
 */
export async function generateFlashcardsFromNotes({ subject, level, text, topic, onProgress }) {
  if (!aiConfigured()) throw new Error(AI_UNAVAILABLE_MESSAGE);
  const cleaned = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  const chunks = chunkText(cleaned, 2000);
  const all = [];
  const seen = new Set();
  let errors = 0, lastErr;

  for (let i = 0; i < chunks.length; i++) {
    onProgress?.({ chunk: i, total: chunks.length, cards: all.length });
    const prompt =
`You are making revision flashcards from a student's OWN study notes for ${level || ''} ${subject || ''}.

Pull out EVERY testable fact in the notes below and turn each into one flashcard. Cover definitions, facts, processes, causes, effects, examples, dates, names and formulae. If one line holds several facts, make several cards. Ignore headings, to-do markers and personal asides.

For each card:
- "front": a clear question testing one fact (start with What / How / Why / Define / State / Describe / Give)
- "back": the concise correct answer (1–3 sentences), taken from the notes
- Maths/formulae: write every expression as LaTeX inside \\( \\), e.g. \\(\\frac{1}{2}\\), \\(x^{2}\\). Never bare LaTeX, never $ signs (they clash with money). Inside the JSON every backslash must be doubled: "\\\\(\\\\frac{1}{2}\\\\)".

Return ONLY a valid JSON array, no markdown, no commentary:
[{"front":"…","back":"…"}]

NOTES (section ${i + 1} of ${chunks.length}):
"""
${chunks[i]}
"""`;

    try {
      const parsed = await chatJSON(prompt, { maxTokens: 3000, temperature: 0.2 });
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : []);
      for (const c of arr) {
        const front = String(c.front || '').trim();
        const back = String(c.back || '').trim();
        if (!front || !back) continue;
        const key = front.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
        all.push({ front, back, unit: topic || 'Notes', topic: topic || 'Notes' });
      }
    } catch (e) {
      errors += 1; lastErr = e;
      console.warn(`[notes→cards] section ${i + 1}/${chunks.length} failed: ${e.message}`);
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
    }
    await sleep(400);
  }

  onProgress?.({ chunk: chunks.length, total: chunks.length, cards: all.length, failed: errors });
  if (!all.length && lastErr) throw lastErr;
  return all;
}

const normTier = (t) => {
  const s = String(t || '').toLowerCase();
  if (s.startsWith('high')) return 'Higher';
  if (s.startsWith('found')) return 'Foundation';
  return null;
};

const SCIENCES = ['Biology', 'Chemistry', 'Physics'];
const normScience = (s) => {
  const v = String(s || '').toLowerCase();
  return SCIENCES.find((x) => v.startsWith(x.toLowerCase().slice(0, 4))) || null;
};
// CCEA numbers topics like "1.1", "2.3" — first digit is the unit. Keep just the
// numeric code so we can sort/curate by it.
const cleanTopicNo = (t) => {
  const m = String(t || '').match(/\d+(?:\.\d+)*/);
  return m ? m[0] : '';
};

// Topics/units that are spec admin, not examinable content — filter these out
// regardless of what the AI returns.
const ADMIN_TOPIC_RE = /^(?:aims?|key features?|cross.curricular|using (?:ict|mathematics?|math\b)|mathematical skills|communication skills|task marking|assessment objectives?|grade criteria|practical skills guidance|health and safety|introduction|foreword|contents?|overview|weighting|curriculum objectives?)\b/i;
// topicNo patterns that map to known admin sections (1.1, 1.2, 7.x in CCEA specs)
const ADMIN_TOPICNO_RE = /^(?:1\.1|1\.2|7\b|7\.|8\b|8\.)/;

/**
 * Turn CCEA spec text into flashcards — exhaustive, tier-aware, organised by
 * unit + numbered topic. Pass `splitScience` for a combined-science spec (e.g.
 * Double Award) to tag each card with Biology/Chemistry/Physics.
 * Pass `targetScience` (e.g. "Biology") to extract ONLY that science from a
 * combined spec — the AI is instructed to ignore the other two sciences and the
 * results are post-filtered as a belt-and-braces check.
 * @returns {Promise<Array<{front,back,unit,topic,topicNo,tier,subScience}>>}
 */
export async function generateFlashcards({ subject, level, chunks, onProgress, splitScience = false, targetScience = null }) {
  if (!aiConfigured()) throw new Error(AI_UNAVAILABLE_MESSAGE);
  const all = [];
  const seen = new Set();
  let errors = 0, lastErr;

  // For a targeted single-science extraction (e.g. student studying DA Biology),
  // we still use split-science semantics so every card is tagged — then we
  // post-filter. This gives belt-and-braces accuracy.
  const effectiveSplit = splitScience || !!targetScience;
  const scienceField = effectiveSplit
    ? '\n- "science": which science this content belongs to, exactly "Biology", "Chemistry" or "Physics"'
    : '';
  let scienceRule;
  if (targetScience) {
    const others = SCIENCES.filter((s) => s !== targetScience).join(' and ');
    scienceRule = `\nThis specification contains Biology, Chemistry, and Physics content. Extract ONLY ${targetScience} content, completely ignore any ${others} content. Tag every card with "science": "${targetScience}".`;
  } else if (splitScience) {
    scienceRule = '\nThis specification covers THREE sciences (Biology, Chemistry, Physics). Decide which science each fact belongs to and tag it.';
  } else {
    scienceRule = '';
  }

  for (let i = 0; i < chunks.length; i++) {
    onProgress?.({ chunk: i, total: chunks.length, cards: all.length });
    const prompt =
`You are building an EXHAUSTIVE set of revision flashcards from a CCEA ${level || ''} ${subject || ''} specification.${scienceRule}

════ WHAT TO EXTRACT ════
Create a flashcard for EVERY piece of examinable content, regardless of how it is phrased in the spec:
• Bullet points and numbered statements ("students should be able to", "students should know", "recall that", plain facts)
• Named substances, elements, compounds, reactions and their properties
• Definitions of key terms and scientific vocabulary
• Chemical equations, formulae and symbols
• Processes, mechanisms and their stages
• Comparisons, trends and patterns
• Numerical values, units and thresholds
• Causes, effects, advantages, disadvantages
If one sentence contains multiple facts, make a SEPARATE card for each.

════ WHAT TO SKIP, skip these entirely, produce ZERO cards ════
• Sections titled or labelled: Aims, Objectives, Key Features, Introduction, Foreword, Contents, Overview, Assessment, Weighting, Grade Criteria, Task Marking
• Cross-Curricular Skills, Using ICT, Using Mathematics, Mathematical Skills, Communication Skills
• Practical Skills booklet guidance, Health and Safety guidance
• Examiner notes, marking guidance, administrative instructions
• Any text that describes the course structure rather than testable subject content

════ OUTPUT FORMAT ════
For each card:
- "front": exam-style question testing one fact (start with What / How / Why / Define / State / Describe / Give)
- "back": concise correct answer (1–3 sentences max)
- Maths/formulae: write every expression as LaTeX inside \\( \\), e.g. \\(\\frac{1}{2}\\), \\(x^{2}\\), \\(\\sqrt{b^{2}-4ac}\\). Never bare LaTeX, never $ signs (they clash with money). Inside the JSON every backslash must be doubled: "\\\\(\\\\frac{1}{2}\\\\)".
- "topicNo": EXACT spec number, e.g. "1.3.2" or "2.1". Use "" only if truly no number.
- "unit": unit heading, e.g. "Unit 1" or "Unit 2"
- "topic": section heading text WITHOUT the number
- "tier": "Higher" if Higher-only content, "Foundation" if Foundation-only, "" if both${scienceField}

SPECIFICATION EXTRACT (section ${i + 1} of ${chunks.length}):
"""
${chunks[i]}
"""

Return ONLY a valid JSON array, no markdown, no explanation:
[{"front":"…","back":"…","topicNo":"1.3","unit":"Unit 1","topic":"Ionic bonding","tier":""${effectiveSplit ? ',"science":"Chemistry"' : ''}}]`;

    try {
      const cards = await chatJSON(prompt, { maxTokens: 8000, temperature: 0.2 });
      const arr = Array.isArray(cards) ? cards : (Array.isArray(cards?.cards) ? cards.cards : []);
      for (const c of arr) {
        const front = String(c.front || '').trim();
        const back = String(c.back || '').trim();
        if (!front || !back) continue;

        // ── Post-processing guard: drop admin / meta cards ──────────────────
        const topicRaw = String(c.topic || '').trim();
        if (ADMIN_TOPIC_RE.test(topicRaw)) continue;
        const unitRaw  = String(c.unit  || '').trim();
        if (ADMIN_TOPIC_RE.test(unitRaw)) continue;
        // Drop cards whose topicNo is a known admin section (1.1 = Aims, 7.x = cross-curricular)
        const rawNo = String(c.topicNo || '').trim();
        if (ADMIN_TOPICNO_RE.test(rawNo)) continue;

        const dedupe = front.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);

        const topicNo = cleanTopicNo(rawNo);
        const topicName = topicRaw || 'General';
        const unitNo = topicNo ? topicNo.split('.')[0] : '';
        all.push({
          front, back,
          topicNo,
          unit: unitRaw || (unitNo ? `Unit ${unitNo}` : 'General'),
          topic: topicNo ? `${topicNo} ${topicName}` : topicName,
          tier: normTier(c.tier),
          subScience: effectiveSplit ? normScience(c.science) : null,
        });
      }
    } catch (e) {
      errors += 1; lastErr = e;
      console.warn(`[flashcards] section ${i + 1}/${chunks.length} failed: ${e.message}`);
      // Auth failures won't recover on later chunks — fail fast.
      if (e.status === 401 || (e.status === 403 && !isModelRefusal(e))) throw e;
    }
    await sleep(400);
  }

  onProgress?.({ chunk: chunks.length, total: chunks.length, cards: all.length, failed: errors });

  // If most sections errored, the run is unreliable even when a few cards slipped
  // through — surface it rather than silently returning a partial deck.
  if (errors > 0) {
    console.warn(`[flashcards] ${errors}/${chunks.length} sections failed, ${all.length} cards extracted`);
    if (errors >= Math.ceil(chunks.length / 2) && lastErr) {
      throw new Error(`Generation unreliable, ${errors} of ${chunks.length} sections failed (${lastErr.message}). Try again.`);
    }
  }

  // Belt-and-braces: if a target science was specified, drop any cards the AI
  // accidentally tagged with a different science.
  const result = targetScience
    ? all.filter((c) => !c.subScience || c.subScience === targetScience)
    : all;

  if (!result.length && lastErr) throw lastErr;
  return result;
}
