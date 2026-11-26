/**
 * DETERMINISTIC AUTO-MARKER (no AI).
 *
 * Marks a candidate answer against a mark-scheme part. Three modes:
 *   - 'fuzzy'    languages/humanities: token-set + edit-distance similarity
 *   - 'presence' sciences: every key term of an accepted answer must be PRESENT
 *                (exact terminology, substring/token match — typos NOT forgiven)
 *   - 'exact'    maths: normalised exact / numeric equality (one right answer)
 *
 * Letter questions (matching / mcq / wordbank) are marked by exact letter compare.
 * Free-text questions are marked point-by-point; each point can list several
 * accepted alternatives. Positive marking: a point is awarded if ANY alternative
 * is satisfied. The user can always override the result afterwards.
 */

// ---------- normalisation ----------
const stripAccents = (s) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '');

export function normalise(s = '') {
  return stripAccents(String(s).toLowerCase())
    .replace(/[.,;:!?¿¡"'`()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words ignored when comparing meaning (EN + ES function words).
const STOP = new Set(
  ('the a an to of in on at and or is are was were be been being it its this that ' +
   'i you he she we they my your his her our their for with as el la los las un una ' +
   'unos unas de del y o en que se su sus mi tu lo al es son').split(' ')
);

const tokens = (s) => normalise(s).split(' ').filter(Boolean);
const contentTokens = (s) => tokens(s).filter((t) => !STOP.has(t));

// ---------- edit distance ----------
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

const similarity = (a, b) => {
  if (!a && !b) return 1;
  const d = levenshtein(a, b);
  return 1 - d / Math.max(a.length, b.length, 1);
};

// Jaccard overlap of content tokens.
function tokenSetScore(a, b) {
  const A = new Set(contentTokens(a));
  const B = new Set(contentTokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / new Set([...A, ...B]).size;
}

// ---------- numeric (maths) ----------
function numeric(s) {
  const m = normalise(s).replace(/[^0-9./-]/g, ' ').trim().split(' ').filter(Boolean);
  if (m.length !== 1) return null;
  const tok = m[0];
  if (tok.includes('/')) {
    const [p, q] = tok.split('/').map(Number);
    if (q) return p / q;
  }
  const v = Number(tok);
  return Number.isFinite(v) ? v : null;
}

// ---------- single-answer test ----------
function matchesAccepted(answer, accepted, mode) {
  const ans = normalise(answer);
  const acc = normalise(accepted);
  if (!ans) return false;

  if (mode === 'exact') {
    const na = numeric(answer), nb = numeric(accepted);
    if (na !== null && nb !== null) return Math.abs(na - nb) < 1e-9;
    // Ignore spaces and the '^' exponent marker so "m6" matches "m^6".
    const norm = (x) => normalise(x).replace(/[\^\s]/g, '');
    return ans === acc || norm(answer) === norm(accepted);
  }

  if (mode === 'presence') {
    // Every content token of the accepted key term must appear in the answer.
    const need = contentTokens(accepted);
    if (!need.length) return ans.includes(acc);
    const have = new Set(tokens(answer));
    return need.every((t) => have.has(t));
  }

  // fuzzy
  if (ans === acc) return true;
  if (acc && ans.includes(acc)) return true;
  if (similarity(ans, acc) >= 0.82) return true;          // typo tolerance
  if (tokenSetScore(answer, accepted) >= 0.6) return true; // word overlap
  return false;
}

// A 0–1 closeness score (used to detect borderline / ambiguous answers).
function scoreAccepted(answer, accepted, mode) {
  const ans = normalise(answer), acc = normalise(accepted);
  if (!ans) return 0;
  if (mode === 'exact') return matchesAccepted(answer, accepted, mode) ? 1 : 0;
  if (mode === 'presence') {
    const need = contentTokens(accepted);
    if (!need.length) return ans.includes(acc) ? 1 : 0;
    const have = new Set(tokens(answer));
    return need.filter((t) => have.has(t)).length / need.length;
  }
  if (ans === acc || (acc && ans.includes(acc))) return 1;
  return Math.max(similarity(ans, acc), tokenSetScore(answer, accepted));
}

/**
 * Mark one part.
 * @param {object} part   { marks, answer:{ raw, points:[{marks, accept:[]}] } }
 * @param {*} response     string (text) | letter (mcq/matching) | {gapLetter} map
 * @param {string} mode    'fuzzy' | 'presence' | 'exact'
 * @param {string} qtype   question type
 */
export function markPart(part, response, mode = 'fuzzy', qtype = 'short_answer') {
  const points = part.answer?.points?.length
    ? part.answer.points
    : [{ marks: part.marks || 1, accept: part.answer?.raw ? [part.answer.raw] : [] }];

  // Letter-based questions: compare the chosen letter to the scheme letter (never ambiguous).
  if (qtype === 'matching' || qtype === 'mcq' || qtype === 'wordbank') {
    const want = (part.answer?.raw || '').trim().charAt(0).toUpperCase();
    const got = String(response ?? '').trim().charAt(0).toUpperCase();
    const ok = want && got === want;
    return {
      awarded: ok ? (part.marks || 1) : 0,
      total: part.marks || 1,
      perPoint: [{ accept: [want], awarded: ok ? 1 : 0 }],
      ambiguous: false,
    };
  }

  // Free-text: evaluate each marking point independently (positive marking).
  const text = String(response ?? '');
  const hasAnswer = normalise(text).length > 0;
  let awarded = 0, ambiguous = false;
  const perPoint = points.map((pt) => {
    const accepts = pt.accept || [];
    const hit = accepts.some((a) => matchesAccepted(text, a, mode));
    const best = accepts.length ? Math.max(...accepts.map((a) => scoreAccepted(text, a, mode))) : 0;
    const got = hit ? (pt.marks || 1) : 0;
    awarded += got;

    // A point is "ambiguous" (worth a second look by AI) when the student wrote
    // something but the deterministic verdict isn't clear-cut.
    if (hasAnswer) {
      if (!accepts.length) ambiguous = true;                              // no scheme to match against
      else if (mode === 'fuzzy' && !hit && best >= 0.5) ambiguous = true; // close miss / paraphrase
      else if (mode === 'fuzzy' && hit && best < 0.9) ambiguous = true;   // borderline accept
      else if (mode === 'exact' && !hit && /[a-z^/()+\-]/i.test(text)) ambiguous = true; // equivalent form?
      else if (mode === 'presence' && !hit && best >= 0.5) ambiguous = true;
    }
    return { accept: accepts, awarded: got, marks: pt.marks || 1, best };
  });

  // Cap awarded marks at the declared part total.
  // This matters for "Any N from M" science questions where the points pool is
  // larger than the available marks (e.g. "Any 3 from 7" → 7 points each worth 1
  // but part.marks = 3, so a student who mentions all 7 still gets 3/3 not 7/3).
  const partTotal = part.marks || points.reduce((s, p) => s + (p.marks || 1), 0);
  awarded = Math.min(awarded, partTotal);

  // Point-level credited/missed (plan L4), same shape the AI examiner's
  // explanation uses — the fallback shown when there's no AI feedback (not
  // configured, or the call failed) rather than leaving a raw score with
  // nothing to show which mark-scheme points it came from. A point with no
  // accepted answer to compare against is skipped from both: the ambiguous
  // flag above already says it needs a second look, and listing it as
  // "missed" would be misleading when there was nothing to match.
  const credited = perPoint.filter((p) => p.awarded > 0 && p.accept.length).map((p) => p.accept[0]);
  const missed = perPoint.filter((p) => p.awarded === 0 && p.accept.length).map((p) => p.accept[0]);
  return { awarded, total: partTotal, perPoint, ambiguous, credited, missed };
}

/** Mark a whole question (all parts). responses keyed by part letter. */
export function markQuestion(question, responses, mode) {
  const m = mode || 'fuzzy';
  let awarded = 0, total = 0;
  let ambiguous = false;
  const parts = (question.parts || []).map((p) => {
    const res = markPart(p, responses?.[p.part], m, question.type);
    awarded += res.awarded;
    total += res.total;
    if (res.ambiguous) ambiguous = true;
    return { part: p.part, ...res };
  });
  return { awarded, total, parts, ambiguous };
}

export const MODE_LABEL = {
  fuzzy: 'Fuzzy match (typo-tolerant)',
  presence: 'Presence of key terms (exact terminology)',
  exact: 'Exact answer (maths)',
  ai: 'Examiner (open-ended answers)',
};
