/**
 * CCEA past-paper -> question-bank parser. 100% deterministic, NO AI.
 *
 * Design principle (v2): the MARK SCHEME is the source of truth.
 *   - It declares exactly how many questions exist, their sub-part structure,
 *     and the authoritative marks for each. The question paper is used only for
 *     question wording and to locate diagram pages.
 *   - This kills three whole classes of bug that plagued the text-first parser:
 *       1. Formula-sheet lines ("1 Potential Difference = ...") parsed as Qs.
 *       2. Stray numbers in diagrams ("10 20", "10 mm") hallucinated as Qs.
 *       3. The right-hand "AVAILABLE MARKS" running-total column leaking into
 *          answers.
 *   - Diagram / flowchart / drawing questions and levels-of-response (QWC)
 *     questions are served as the rendered page image + mark-scheme guidance,
 *     never shredded into phantom text parts.
 *
 * Four mark-scheme formats are routed automatically:
 *   1. Objective / short-answer (sciences, humanities, languages) — this file's
 *      MS-first pipeline.  Also handles MCQ / matching / word-bank layouts.
 *   2. Maths   — M/A/MA codes + far-right running-total column + worked solutions.
 *   3. Further Maths — MW/W/M codes, roman-numeral first-level sub-parts.
 *   4. Writing — levels-of-response band descriptors, AI-marked.
 *
 * Takes already-extracted page rows/lines (see pdfExtract.js) and returns
 * { meta, questions }.
 */
import { isImageQuestion, stripCodes } from './clean.js';

// ---------------------------------------------------------------- helpers
const stripAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

function repairLigatures(text) {
  // pdf engines split fi/fl/ff ligatures with a stray space.
  return text.replace(/\b(ffi|ffl|fi|fl|ff)\s(?=[a-z])/g, '$1');
}

// The right-hand "AVAILABLE MARKS" running-total column gets glued onto answer
// rows by the PDF text layer. These tokens are ALWAYS the column header (real
// answer prose uses lower/mixed case), so stripping the all-caps forms is safe.
function stripColumnHeader(s) {
  return String(s)
    .replace(/\^?\s*AVAILABLE\s*MARKS?/g, ' ')   // "Response ^AVAILABLEMARKS", "AVAILABLE MARKS"
    .replace(/\bAVAILABLE\b/g, ' ')
    .replace(/\bSTART\s+MARKS?\b/g, ' ')
    .replace(/(?<![A-Za-z])MARKS(?![A-Za-z])/g, ' ') // standalone all-caps MARKS
    .replace(/\s+/g, ' ')
    .trim();
}

// Lines that are page chrome / boilerplate, never question content.
const NOISE = /^(?:\d{4,6}\.\d+\s*[A-Z]?(?:\s+\d+)*|\d{5,6}|\*[0-9A-Z]+\*|\*\s*[0-9A-Z]+\s*\*|\[?Turn over\]?|BLANK PAGE|DO NOT WRITE.*|\(Questions? (?:start|continue).*\)|THIS IS THE END.*|For Examiner.*|AVAILABLE\s*MARKS?|MARKS|AVAILABLE|START\s*MARKS?|Centre Number|Candidate Number|Total\s+\d+)\s*$/i;

const cleanLines = (lines) =>
  lines.map((l) => stripColumnHeader(l.trim())).filter((s) => s && !NOISE.test(s));

// ---------------------------------------------------------------- page roles
// Classify a page so we can skip non-question pages (cover, blank, formula
// sheet, data sheet) before segmenting. Anchored on the FIRST few lines so a
// content page that merely mentions a formula is never skipped.
const FORMULA_HEAD = /^(?:Formulae?\b|Formula Sheet|Data Sheet|Equations? (?:you (?:may|might)|sheet)|Useful (?:formulae|equations|data))/i;
export function paperPageRole(page) {
  const lines = (page?.lines || []).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return 'blank';
  const head = lines.slice(0, 4);
  if (head.some((l) => FORMULA_HEAD.test(l))) return 'formula';
  const joined = lines.join(' ');
  if (lines.length <= 8 && /BLANK PAGE|DO NOT WRITE ON THIS PAGE/i.test(joined)) return 'blank';
  if (/Centre Number/i.test(joined) && /General Certificate|Candidate Number/i.test(joined)
      && /INSTRUCTIONS TO CANDIDATES|TIME\b|hour/i.test(joined)) return 'cover';
  return 'content';
}

// Diagram-dependent cues that text alone cannot represent — such questions are
// served as the rendered page image. Complements clean.js isImageQuestion with
// CCEA design/engineering vocabulary.
const DIAGRAM_CUE = /\b(?:flow\s?chart|circuit diagram|orthographic|isometric|exploded view|assembly drawing|wiring diagram|truth table|block diagram|free[\s-]?hand sketch|produce a (?:neat )?(?:sketch|drawing)|sketch,? (?:in|the)|draw the|complete the (?:drawing|circuit|flow\s?chart)|in the space below|not drawn (?:accurately|to scale)|not to scale|diagram (?:below|above|opposite|shows)|(?:shown|graph|grid|figure|fig\.?|table) (?:below|above|opposite)|see (?:figure|fig\.?|diagram))\b/i;

// ---------------------------------------------------------------- mark scheme
// Matches: [Q#] (letter-a-h) [(roman-subpart)] body
const PART_RE = /^\s*(?:(\d{1,2})\s+)?\(([a-h])\)\s*(?:\(([ivx]+)\)\s*)?(.*?)\s*$/;
const SUBPART_RE = /^\s*\(([ivx]+)\)\s+(.*\S?)\s*$/;
const QSTART_NUM_RE = /^\s*(\d{1,2})\s+\(([a-h])\)/;
const BRACKET_RE = /\[(\d+)\]/g;
const ENDS_WITH_MARKS_RE = /\[\d+\]\s*$/;
// A running per-question total: "...[3] 9" — a bare integer after the final [n].
const RUNNING_TOTAL_RE = /\]\s+(\d{1,3})\s*$/;

const MAX_PART_MARKS = 40;
const markBrackets = (s) =>
  [...String(s).matchAll(/\[(\d+)\]/g)].filter((m) => {
    const n = parseInt(m[1], 10);
    return n > 0 && n <= MAX_PART_MARKS;
  });

const stripTrailingColMark = (t) => t.replace(/(\[\d+\])\s+\d+\s*$/, '$1');

// Levels-of-response / extended-writing signals inside a mark-scheme block.
const EXTENDED_MS = /Indicative Content|Levels? of response|Quality of written communication|Response\s+Marks?\b|Band\s+[A-E]\b|Candidates?\s+(?:explain|describe|discuss|who)/i;
const MARK_RANGE_RE = /\[\d+\]\s*[–—-]\s*\[?\d+\]?/; // "[5]–[6]"

function alts(seg) {
  seg = seg.trim();
  const rawAlts = [];
  let prev = null;
  for (const chunk of seg.split(/\/|\s+OR\s+/i).map((c) => c.trim()).filter(Boolean)) {
    if (chunk === 's' && prev) rawAlts.push(prev + 's');
    else { rawAlts.push(chunk); prev = chunk; }
  }
  const out = new Set();
  for (const a of rawAlts) {
    const noParens = a.replace(/\(.*?\)/g, '');
    const withParens = a.replace(/[()]/g, '');
    for (let v of [a, noParens, withParens]) {
      v = v.replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').trim();
      if (v) out.add(v);
    }
  }
  return [...out].sort();
}

function cleanSegment(s) {
  return s
    .replace(/correct\s+answer\s*=\s*\[\d+\]\s*marks?\s*/gi, '')
    .replace(/;\s*$/, '')
    .trim();
}

function splitPoints(body, marks) {
  body = body.trim();
  body = body.replace(/^Any\s+(?:one|two|three|four|five|\d+)\s+from\s*:\s*/i, '').trim();
  body = body.replace(/correct\s+answer\s*=\s*\[\d+\]\s*marks?\s*/gi, '').trim();

  const inner = [...body.matchAll(BRACKET_RE)];
  if (inner.length) {
    const points = [];
    let last = 0;
    for (const m of inner) {
      const seg = cleanSegment(body.slice(last, m.index).replace(/^[ /;]+|[ /;]+$/g, ''));
      if (seg) points.push({ marks: parseInt(m[1], 10), accept: alts(seg) });
      last = m.index + m[0].length;
    }
    const tail = cleanSegment(body.slice(last).replace(/^[ /;]+|[ /;]+$/g, ''));
    if (tail) points.push({ marks: 1, accept: alts(tail) });
    if (points.length) return points;
  }

  const semiSegs = body.split(';').map((s) => cleanSegment(s)).filter(Boolean);
  if (semiSegs.length > 1) {
    return semiSegs.map((s) => ({ marks: 1, accept: alts(s) }));
  }

  const segs = body.split('/').map((s) => s.trim()).filter(Boolean);
  if (marks > 1 && segs.length === marks) return segs.map((s) => ({ marks: 1, accept: alts(cleanSegment(s)) }));
  return [{ marks, accept: alts(cleanSegment(body)) }];
}

/**
 * Parse the mark scheme into the AUTHORITATIVE question set.
 * Returns { questions: {n: {...}}, grandTotal: number|null }
 * Each question: { parts:{key:{marks,raw,points}}, order:[], total, kindHint,
 *                  solutionLines:[], rawLines:[] }
 */
function parseMarkscheme(pages) {
  const questions = {};
  let currentQ = null;
  let currentPart = null;
  let pending = null;
  let inAnswers = false;
  let grandTotal = null;

  function getQ(n) {
    return (questions[n] = questions[n] || {
      parts: {}, order: [], total: null,
      solutionLines: [], rawLines: [],
    });
  }

  function commitPart(qnum, key, body, lineCount = 1, rawLines = null) {
    const brs = markBrackets(body);
    if (!brs.length) return false;
    const last = brs[brs.length - 1];
    const lastN = parseInt(last[1], 10);

    let marks, answerBody;
    if (lastN > 1) {
      marks = lastN;
      answerBody = body.slice(0, last.index).trim();
    } else if (lineCount > 1) {
      marks = brs.reduce((s, m) => s + parseInt(m[1], 10), 0) || 1;
      answerBody = body.replace(/\s*\[\d+\]/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
      marks = 1;
      answerBody = body.slice(0, last.index).trim();
    }

    let points;
    if (lineCount > 1 && rawLines && rawLines.length > 1) {
      const contentLines = rawLines
        .filter((l) => !/^\s*Any\s+(?:one|two|three|four|five|\d+)\s+from\s*:?\s*$/i.test(l.trim()))
        .filter((l) => !/^\s*\[\d+\]\s*\d*\s*$/.test(l.trim()))
        // Drop examiner guidance lines — they're not marking points.
        .filter((l) => !/^(?:All relevant|Accept\b|Ignore\b|Allow\b|Do not accept|Credit\b|Note:|Award\b|e\.g\.|This|Or\b)/i.test(l.trim()))
        .map((l) => l.trim()
          .replace(/\s*\[\d+\]\s*\d*\s*$/, '')
          .replace(/;\s*$/, '')
          .trim())
        .filter(Boolean);
      if (contentLines.length > 0) {
        points = contentLines.map((line) => ({ marks: 1, accept: alts(line) }));
        marks = lastN > 1 ? lastN : (brs.reduce((s, mm) => s + parseInt(mm[1], 10), 0) || 1);
      }
    }
    if (!points) points = splitPoints(answerBody, marks);

    const q = getQ(qnum);
    if (!(key in q.parts)) q.order.push(key);
    q.parts[key] = { marks, raw: answerBody, points };
    return true;
  }

  function flushPending() {
    if (!pending) return;
    commitPart(pending.qnum, pending.key, pending.lines.join(' ').trim(),
      pending.lines.length, pending.lines);
    pending = null;
  }

  function startPending(qnum, key, body) {
    // A part accumulates ALL its lines until the NEXT part / sub-part / question
    // boundary (which calls startPending again and flushes this one). We never
    // flush on an intermediate [n] — CCEA parts often show sub-scores ("X..[2]
    // Y..[2] [4]") before the part total, and the total is the LAST bracket.
    flushPending();
    pending = { qnum, key, lines: body ? [body] : [] };
  }

  // LEFT-margin x threshold (PDF points): question numbers and (a)/(b) parts
  // start here; the right-hand "AVAILABLE MARKS" running-total column (and its
  // stray digits) sit far right, so geometry tells a question header from a
  // running total even when both are a bare integer.
  const LEFT_MARGIN = 70;

  for (const page of pages) {
    const rows = (page?.rows && page.rows.length)
      ? page.rows
      : (page?.lines || []).map((t) => ({ text: t, items: [{ str: t, x: 0 }] }));
    if (!rows.length) continue;
    if (!inAnswers) {
      // Marking starts at the first question. Triggers: "1 (a)" on one line, OR
      // (humanities layout) a bare question number whose parts sit on following
      // lines — detected by a line that STARTS with a part marker "(a) ..." /
      // "(a) (i) ...". The General Marking Instructions preamble has no such line.
      if (rows.some((r) => {
        const t = stripColumnHeader(r.text);
        return QSTART_NUM_RE.test(t) || /^\s*\d+\s*\([a-h]\)/.test(t) || /^\([a-h]\)\s+\S/.test(t);
      })) inAnswers = true;
      else continue;
    }
    for (const row of rows) {
      const rawLine = row.text;
      const firstX = (row.items && row.items.length) ? Math.min(...row.items.map((c) => c.x)) : 0;

      // Grand total line "Total 70" — capture, then skip.
      const gt = rawLine.trim().match(/^Total\s+(\d{1,3})\s*$/i);
      if (gt) { grandTotal = parseInt(gt[1], 10); continue; }

      const cleaned = stripColumnHeader(rawLine);
      if (!cleaned.trim()) continue;

      const rt = cleaned.match(RUNNING_TOTAL_RE);   // per-question running total
      const ln = stripTrailingColMark(cleaned);
      if (!ln.trim()) continue;

      // ── 1. Full part line: [Q#] (letter) [(roman)] body
      const m = ln.match(PART_RE);
      if (m) {
        const qnum = m[1] ? parseInt(m[1], 10) : currentQ;
        if (qnum == null) continue;
        currentQ = qnum;
        currentPart = m[2];
        const subpart = m[3] || null;
        const key = subpart ? `${m[2]}.${subpart}` : m[2];
        startPending(qnum, key, (m[4] || '').trim());
        getQ(qnum).rawLines.push(ln);
        if (rt) getQ(qnum).total = parseInt(rt[1], 10);
        continue;
      }

      // ── 2. Standalone sub-part: (roman) body
      const ms2 = ln.match(SUBPART_RE);
      if (ms2 && currentQ != null && currentPart != null) {
        startPending(currentQ, `${currentPart}.${ms2[1]}`, (ms2[2] || '').trim());
        getQ(currentQ).rawLines.push(ln);
        if (rt) getQ(currentQ).total = parseInt(rt[1], 10);
        continue;
      }

      // ── 3. Bare question start (checked BEFORE pending so it can break out of
      // a still-open part). "5 Gas/hydrogen" (number+text) or a lone "7" whose
      // "AVAILABLE START MARKS" was stripped. MUST be at the left margin —
      // a right-column running-total digit is NOT a question header.
      const bareQm = ln.match(/^\s*(\d{1,2})\s+((?!\()[^\n]+)$/);
      const loneNum = ln.trim().match(/^(\d{1,3})$/);

      // A lone integer in the RIGHT column is a per-question running total (the
      // "AVAILABLE MARKS" column). Captures totals for diagram/flowchart
      // questions whose marks are scattered and have no "[n] N" line.
      if (loneNum && firstX >= LEFT_MARGIN && currentQ != null) {
        getQ(currentQ).total = parseInt(loneNum[1], 10);
        getQ(currentQ).rawLines.push(ln);
        continue;
      }

      const bareN = bareQm ? parseInt(bareQm[1], 10) : (loneNum && loneNum[1].length <= 2) ? parseInt(loneNum[1], 10) : null;
      const isNextQ = bareN != null && bareN >= 1 && bareN <= 30 &&
        (currentQ == null ? bareN === 1 : bareN === currentQ + 1) &&
        firstX < LEFT_MARGIN;
      if (isNextQ) {
        flushPending();
        currentQ = bareN;
        currentPart = null;
        const entry = getQ(bareN);
        if (bareQm) entry.solutionLines.push(bareQm[2].trim());
        entry.rawLines.push(ln);
        if (rt) entry.total = parseInt(rt[1], 10);
        continue;
      }

      // ── 4. Continuation of a pending multi-line answer
      if (pending) {
        const body = ln.trim();
        if (rt) getQ(pending.qnum).total = parseInt(rt[1], 10);
        getQ(pending.qnum).rawLines.push(body);
        if (/^(?:Band|Response|Mark(?:s)?|Indicative (?:content|points))\s*[A-E]?\s*$/i.test(body)) continue;
        if (/^\[?\d+\]?\s*[–-]\s*\[?\d+\]?\s*$/.test(body)) continue;
        if (/^[A-E]\s*$/.test(body)) continue;
        if (/^Candidates?\b.*\b(?:points?|content|standard)\b/i.test(body)) continue;
        pending.lines.push(body);
        continue;
      }

      // ── 5. Unmatched continuation — accumulate as the question's solution text.
      if (currentQ != null) {
        const body = ln.trim();
        const entry = getQ(currentQ);
        entry.rawLines.push(body);
        if (rt) entry.total = parseInt(rt[1], 10);
        if (/^(?:Band|Response|Mark(?:s)?|Indicative (?:content|points))\s*[A-E]?\s*$/i.test(body)) continue;
        if (/^\[?\d+\]?\s*[–-]\s*\[?\d+\]?\s*$/.test(body)) continue;
        if (/^[A-E]\s*$/.test(body)) continue;
        if (/^Candidates?\b/i.test(body)) continue;
        if (/^\d{1,3}$/.test(body)) continue;   // stray running-total digit
        entry.solutionLines.push(body);
      }
    }
  }
  flushPending();

  // Post-process: per-question total + kind hint.
  for (const [n, q] of Object.entries(questions)) {
    const partSum = q.order.reduce((s, k) => s + (q.parts[k]?.marks || 0), 0);
    const blockText = q.rawLines.join(' ');
    // Extended / levels-of-response.
    if (EXTENDED_MS.test(blockText) || MARK_RANGE_RE.test(blockText)) {
      q.kindHint = 'extended';
      if (q.total == null) {
        // Highest upper bound of a "[5]–[6]" range, else sum.
        const ranges = [...blockText.matchAll(/\[(\d+)\]\s*[–-]\s*\[?(\d+)\]?/g)]
          .map((mm) => parseInt(mm[2], 10));
        q.total = ranges.length ? Math.max(...ranges) : (partSum || 1);
      }
    }
    if (q.total == null) q.total = partSum || null;
    // A question with no parsed (a)/(b) parts but with solution/indicative text
    // is a diagram or extended question (decided at merge time with paper text).
    q.hasParts = q.order.length > 0;
  }

  return { questions, grandTotal };
}

// ---------------------------------------------------------------- paper
const GAP_RE = /_{3,}|\.{6,}/g;
const PART_PAPER_RE = /^\(([a-h])\)\s*(?:\(([ivx]+)\)\s*)?(.*)?$/;
const SUBPART_PAPER_RE = /^\(([ivx]+)\)\s+(.*)?$/;
const QNUM_PAPER_RE = /^(\d{1,2})\s+(\S.*)$/;
// A paper question boundary: number + a letter/paren (NOT another digit — that
// would be a dimension like "10 20").
const QBOUNDARY_RE = /^(\d{1,2})\s+([A-Za-z(À-ſ].*)$/;
const PAPER_END = /THIS IS THE END OF THE QUESTION PAPER|For Examiner|Permission to reproduce|Question Number\s+Marks/i;
const OPTION_RE = /^([A-G])\s+(\S.*?)\.?$/;
const BANK_RE = /^([A-G])\s+([A-Za-zÀ-ſ].*?)\s*$/;

const INSTR_KEYWORDS = [
  'empareja', 'escribe la letra', 'pon una marca', 'put a tick', 'tick',
  'rellena los espacios', 'fill in the gaps', 'complete the following',
  'translate', 'answer the following', 'mira las', 'lee ',
];

function classify(instruction, hasGaps, hasWordbank, letterAnswers) {
  const s = stripAccents(instruction.toLowerCase());
  if (s.includes('translate')) return 'translation';
  if (hasWordbank) return 'wordbank';
  if (s.includes('empareja') || s.includes('escribe la letra')) return 'matching';
  if (s.includes('tick') || s.includes('pon una marca') || s.includes('put a tick') || s.includes('marca')) return 'mcq';
  if (s.includes('answer the following')) return 'short_answer';
  if (s.includes('complete the following') || s.includes('fill in the gaps') || hasGaps) return 'gapfill';
  if (letterAnswers) return 'mcq';
  return 'short_answer';
}

const stripMarks = (t) => (t == null ? '' : String(t).replace(/\s*\[\d+\]\s*$/, '').trim());

function needsAiMarking(text) {
  const s = stripAccents(text.toLowerCase());
  if (/translate.*into\s+(spanish|french|german|irish|welsh|italian)/.test(s)) return true;
  if (/\b(escribe|ecris|schreib|scrivi)\b/.test(s)) return true;
  if (/\bwrite\b.*\b(in (spanish|french|german|irish|welsh|italian)|about|describe)\b/.test(s)) return true;
  return false;
}

/**
 * Segment the paper into question blocks, GATED by the authoritative set of
 * mark-scheme question numbers. A boundary is accepted only when its number is
 * the next expected MS number — so formula-sheet numbers and diagram dimensions
 * can never open a phantom question.
 */
function parsePaperBlocks(pages, expectedNums, boundaryRe = QBOUNDARY_RE) {
  const expected = expectedNums.slice().sort((a, b) => a - b);
  const expectedSet = new Set(expected);
  let ei = 0;

  // Flatten content lines, skipping cover/blank/formula pages and stopping at
  // end-of-paper back-matter. Track source page for image rendering.
  const allLines = [];
  let started = false, stop = false;
  for (let pi = 0; pi < pages.length; pi++) {
    const role = paperPageRole(pages[pi]);
    if (role !== 'content') continue;            // skip cover/blank/formula/data
    for (const raw of pages[pi].lines) {
      const ln = stripColumnHeader(raw.trim());
      if (PAPER_END.test(ln)) { stop = true; break; }
      if (!ln || NOISE.test(ln)) continue;
      if (!started) {
        // Prefer an explicit "Answer all ... questions" marker.
        if (/^Answer all\b/i.test(ln)) { started = true; continue; }
        if (/^Section\s+[A-Z]\b/i.test(ln)) { started = true; continue; }
        // Else start at the first boundary for the smallest expected number.
        const bm = ln.match(boundaryRe);
        if (bm && parseInt(bm[1], 10) === expected[0]) started = true;
        else if (new RegExp(`^${expected[0]}\\.?\\s*$`).test(ln)) started = true;
        else continue;
      }
      allLines.push({ text: ln, page: pi + 1 });
    }
    if (stop) break;
  }

  const blocks = [];
  let current = null;
  const nextExpected = () => (ei < expected.length ? expected[ei] : null);

  for (const item of allLines) {
    const ln = item.text;
    const want = nextExpected();
    const bm = ln.match(boundaryRe);
    const bare = ln.match(/^(\d{1,2})\.?\s*$/);
    const n = bm ? parseInt(bm[1], 10) : bare ? parseInt(bare[1], 10) : null;

    if (n != null && want != null && n === want && !PART_PAPER_RE.test(ln) && expectedSet.has(n)) {
      if (current) blocks.push(current);
      current = { n, title: bm ? bm[2].trim() : '', body: [], pageNum: item.page };
      ei += 1;
      continue;
    }
    if (current) current.body.push(ln);
  }
  if (current) blocks.push(current);

  // Per-block paper marks: sum of the [n] tags PRINTED ON THE PAPER for this
  // question. The paper has no level-descriptor tables, so this is a clean
  // upper bound used to detect/repair mark schemes that absorbed junk.
  for (const b of blocks) {
    b.paperMarks = markBrackets([b.title, ...b.body].join(' '))
      .reduce((s, m) => s + parseInt(m[1], 10), 0);
  }

  // Ensure EVERY mark-scheme question gets a block (diagram-only questions may
  // have no detectable paper boundary — they still exist and need an image).
  const byNum = {};
  for (const b of blocks) byNum[b.n] = b;
  for (const n of expected) {
    if (!byNum[n]) byNum[n] = { n, title: '', body: [], pageNum: null, paperMarks: 0 };
  }
  return byNum;
}

/**
 * Build the final question object for one mark-scheme question, attaching paper
 * wording. Routes to image / extended / text serving based on the MS kind hint
 * and the paper wording.
 */
function buildQuestion(n, msQ, blk, opts) {
  const paperText = [blk.title, ...(blk.body || [])].join('  ');
  const msText = (msQ.rawLines || []).join('  ');
  const combined = `${paperText}  ${msText}`;
  const partSum = msQ.order.reduce((s, k) => s + (msQ.parts[k]?.marks || 0), 0);
  const paperMarks = blk.paperMarks || 0;
  // Authoritative total: MS running total, else part sum, else paper marks.
  // The paper's bracket [n] is the definitive mark allocation — always cap to
  // it when set, so MS over-counts (levels tables, alternatives, absorbed pages)
  // never inflate the displayed mark.
  let total = msQ.total || partSum || paperMarks || 1;
  if (paperMarks > 0) total = Math.min(total, paperMarks);

  const solutionText = () => {
    const lines = (msQ.solutionLines && msQ.solutionLines.length)
      ? msQ.solutionLines
      : msQ.order.map((k) => {
        const p = msQ.parts[k];
        return `(${k}) ${p.raw || (p.points || []).map((pt) => (pt.accept || [])[0]).filter(Boolean).join(' / ')} [${p.marks}]`;
      });
    return stripCodes(lines.join('\n')).trim();
  };

  // ---- Diagram / image questions: serve the page, don't shred into parts.
  const diagram = DIAGRAM_CUE.test(paperText) || isImageQuestion({
    instruction: '', context: paperText, title: blk.title,
    parts: (blk.body || []).map((s) => ({ stem: s })),
  });
  const flowchartMs = !msQ.hasParts && (msQ.solutionLines || []).length >= 3 && DIAGRAM_CUE.test(combined);

  if ((diagram && !msQ.hasParts) || flowchartMs || (diagram && msQ.kindHint !== 'extended' && msQ.order.length <= 1)) {
    return {
      n, title: stripCodes(blk.title || `Question ${n}`),
      type: 'short_answer', instruction: '',
      context: stripCodes(cleanPaperBody(blk).join('\n')).trim(),
      options: [], optionLabels: [], wordbank: [],
      parts: [{ part: '', stem: '', options: [], marks: total,
        answer: { raw: solutionText(), points: [{ marks: total, accept: [] }] } }],
      marks: total,
      solution: solutionText(),
      markMode: 'ai',
      needsImage: true,
      ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
    };
  }

  // ---- Extended writing / levels-of-response (QWC): AI-marked against indicative content.
  // Guard: if all solution lines are short (≤ 4 words each), they're word-accepts for a
  // fill-in-the-blank question (e.g. "universe", "billion"), not essay guidance. Only treat
  // as extended when at least one line looks like a sentence / marking descriptor.
  const isLongFormSolutions = (msQ.solutionLines || []).some((l) => l.trim().split(/\s+/).length >= 5);
  // Only collapse to a single AI-marked block when the question has NO sub-parts.
  // If a question has parts (a)(b)... and only ONE of them is an essay, we must
  // not swallow the whole question — buildTextQuestion handles each part separately.
  if (!msQ.hasParts && (msQ.kindHint === 'extended' || ((msQ.solutionLines || []).length >= 2 && isLongFormSolutions))) {
    const context = stripCodes(cleanPaperBody(blk).join('\n')).trim() || stripCodes(blk.title || '');
    const needImg = isImageQuestion({ instruction: '', context: paperText, title: blk.title, parts: [] }) || DIAGRAM_CUE.test(paperText);
    return {
      n, title: stripCodes(blk.title || `Question ${n}`),
      type: 'short_answer', instruction: '',
      context,
      options: [], optionLabels: [], wordbank: [],
      parts: [{ part: '', stem: '', options: [], marks: total,
        answer: { raw: solutionText(), points: [{ marks: total, accept: [] }] } }],
      marks: total,
      solution: solutionText(),
      markMode: 'ai',
      ...(needImg ? { needsImage: true } : {}),
      ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
    };
  }

  // ---- Standard text question (sciences / humanities / languages MCQ etc.).
  const q = buildTextQuestion(n, msQ, blk, opts, total);

  // Repair levels-of-response / absorbed questions: if the parsed parts sum to
  // far more than the question's AUTHORITATIVE total, the MS interleaved
  // level-descriptor tables (essay subjects) or absorbed trailing pages.
  // Collapse to one AI-marked part worth the authoritative total, keeping the
  // MS text as guidance. Authoritative = the captured running total (most
  // reliable — e.g. RS "[10] 20"), else the paper's declared marks.
  const qSum = q.parts.reduce((s, p) => s + (p.marks || 0), 0);
  const authoritative = msQ.total || paperMarks || 0;
  if (authoritative > 0 && qSum > authoritative * 1.35) {
    const sol = solutionText();
    return {
      ...q,
      type: 'short_answer',
      parts: [{ part: '', stem: '', options: [], marks: authoritative,
        answer: { raw: sol, points: [{ marks: authoritative, accept: [] }] } }],
      marks: authoritative,
      solution: sol || q.solution || null,
      markMode: 'ai',
    };
  }
  return q;
}

// Clean a paper block's body lines for display (drop codes, gaps, mark tags).
// blk.title is deliberately excluded: QuestionRunner already renders it as
// "Q{n}. {title}" — including it here would repeat it in the context box.
function cleanPaperBody(blk) {
  const out = [];
  for (const ln of blk.body || []) {
    if (NOISE.test(ln)) continue;
    out.push(ln.replace(GAP_RE, ' ____ ').replace(/\s*\[\d+\]\s*/g, ' ').replace(/\s+/g, ' ').trim());
  }
  return out.filter(Boolean);
}

function buildTextQuestion(n, msQ, blk, opts, total) {
  const body = blk.body || [];
  let firstPartIdx = body.findIndex((ln) => PART_PAPER_RE.test(ln));
  if (firstPartIdx === -1) firstPartIdx = body.length;
  const head = body.slice(0, firstPartIdx);
  const partsRegion = body.slice(firstPartIdx);

  // Word bank: short "A word" lines in the head.
  let wordbank = [];
  let contextLines = [];
  for (const ln of head) {
    const mb = ln.match(BANK_RE);
    if (mb && mb[2].split(' ').length <= 3 && !/_{3,}|\.{6,}/.test(ln)) {
      wordbank.push({ label: mb[1], word: mb[2].trim() });
    } else contextLines.push(ln);
  }
  if (wordbank.length < 3) { contextLines = head; wordbank = []; }

  let instruction = '';
  for (const ln of contextLines) {
    if (INSTR_KEYWORDS.some((k) => stripAccents(ln.toLowerCase()).includes(k))) instruction += ' ' + ln;
  }
  instruction = instruction.trim();

  const sharedOptions = [];
  for (const ln of contextLines) {
    const mo = ln.match(/^([A-G])\s+(\S.*)$/);
    if (mo && mo[2].split(' ').length >= 2) sharedOptions.push({ label: mo[1], text: mo[2].trim() });
  }

  // Parts — 2-level (a)(b)(c) and 3-level (a)(i)(ii).
  const parts = [];
  let cur = null;
  let hasGaps = false;
  let currentPartLetter = null;
  let parentContext = '';

  for (const ln of partsRegion) {
    const mp = ln.match(PART_PAPER_RE);
    if (mp) {
      if (cur) parts.push(cur);
      const letter = mp[1];
      const roman = mp[2] || null;
      const partKey = roman ? `${letter}.${roman}` : letter;
      let stem = (mp[3] || '').trim();
      if (/_{3,}|\.{6,}/.test(stem)) hasGaps = true;
      if (roman) {
        const fullStem = parentContext ? `${parentContext} ${stem}`.trim() : stem;
        cur = { part: partKey, stem: stripMarks(fullStem.replace(GAP_RE, ' ____ ')), options: [] };
        currentPartLetter = letter;
      } else {
        currentPartLetter = letter;
        const hasMark = /\[\d+\]/.test(stem);
        parentContext = hasMark ? '' : stem;
        cur = { part: partKey, stem: stripMarks(stem.replace(GAP_RE, ' ____ ')), options: [] };
      }
      continue;
    }
    if (currentPartLetter) {
      const ms2 = ln.match(SUBPART_PAPER_RE);
      if (ms2) {
        if (cur) parts.push(cur);
        const partKey = `${currentPartLetter}.${ms2[1]}`;
        let stem = (ms2[2] || '').trim();
        if (/_{3,}|\.{6,}/.test(stem)) hasGaps = true;
        const fullStem = parentContext ? `${parentContext} ${stem}`.trim() : stem;
        cur = { part: partKey, stem: stripMarks(fullStem.replace(GAP_RE, ' ____ ')), options: [] };
        continue;
      }
    }
    if (cur) {
      const mo = ln.match(OPTION_RE);
      if (mo && 'ABCDEFG'.includes(mo[1]) && mo[1].length === 1) {
        cur.options.push({ label: mo[1], text: stripMarks(mo[2]) });
      } else {
        if (/_{3,}|\.{6,}/.test(ln)) hasGaps = true;
        cur.stem = stripMarks((cur.stem + ' ' + stripMarks(ln.replace(GAP_RE, ' ____ '))).trim());
      }
    }
  }
  if (cur) parts.push(cur);
  for (const p of parts) p.stem = stripMarks(p.stem);

  // Merge mark-scheme answers (MS is authoritative for marks + parts).
  const msParts = msQ.parts || {};
  const hasSubpartAnswers = Object.keys(msParts).some((k) => k.includes('.'));
  let filteredParts = hasSubpartAnswers
    ? parts.filter((p) => p.part.includes('.') || msParts[p.part])
    : parts;
  let letterAnswers = false;
  for (const p of filteredParts) {
    const a = msParts[p.part];
    if (a) {
      p.marks = a.marks;
      p.answer = { raw: a.raw, points: a.points };
      if (/^[A-G]$/.test((a.raw || '').trim())) letterAnswers = true;
    } else {
      p.marks = 1;
      p.answer = { raw: '', points: [{ marks: 1, accept: [] }] };
    }
  }

  // MS has parts the paper didn't surface — add them from the MS (authoritative).
  const seen = new Set(filteredParts.map((p) => p.part));
  for (const key of (msQ.order || [])) {
    if (!seen.has(key)) {
      const a = msParts[key];
      filteredParts.push({ part: key, stem: '', options: [], marks: a.marks, answer: { raw: a.raw, points: a.points } });
      if (/^[A-G]$/.test((a.raw || '').trim())) letterAnswers = true;
    }
  }
  // Keep MS order.
  if (msQ.order && msQ.order.length) {
    const orderIdx = (k) => { const i = msQ.order.indexOf(k); return i === -1 ? 999 : i; };
    filteredParts.sort((x, y) => orderIdx(x.part) - orderIdx(y.part));
  }

  // No parts at all but the MS has content → single part with the MS total.
  // stem is intentionally '' — the title is already shown as "Q{n}. {title}" in the runner.
  if (!filteredParts.length) {
    filteredParts.push({ part: '', stem: '', options: [], marks: total,
      answer: { raw: (msQ.solutionLines || []).join('; '), points: [{ marks: total, accept: [] }] } });
  }

  const solution = msQ.solutionLines?.length ? stripCodes(msQ.solutionLines.join('\n')) : null;
  const qtype = classify(instruction + ' ' + contextLines.join(' '), hasGaps, wordbank.length > 0, letterAnswers);

  const optionTextSet = new Set(sharedOptions.map((o) => o.text));
  const passage = contextLines.filter((ln) =>
    !optionTextSet.has(ln) &&
    !INSTR_KEYWORDS.some((k) => stripAccents(ln.toLowerCase()).includes(k)) &&
    !/^[A-G]\s/.test(ln));

  const answerLetters = new Set(filteredParts
    .map((p) => (p.answer?.raw || '').trim())
    .filter((r) => /^[A-G]$/.test(r))
    .map((r) => r[0]));
  const optLabels = [...new Set([...sharedOptions.map((o) => o.label), ...answerLetters])].sort();

  const sumMarks = filteredParts.reduce((s, p) => s + (p.marks || 0), 0);
  return {
    n,
    title: stripCodes(blk.title || ''),
    type: qtype,
    instruction: stripCodes(instruction),
    context: stripCodes(passage.join('\n').trim()),
    options: sharedOptions,
    optionLabels: (qtype === 'matching' || qtype === 'mcq') ? optLabels : [],
    wordbank,
    parts: filteredParts,
    marks: sumMarks || total,
    solution,
    markMode: needsAiMarking(`${instruction} ${contextLines.join(' ')}`) ? 'ai' : null,
    ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
  };
}

/** Objective / short-answer orchestrator (MS-first). */
function scrapeObjective(paper, ms, opts) {
  const { questions: scheme, grandTotal } = parseMarkscheme(ms);
  const expectedNums = Object.keys(scheme).map(Number).filter((n) => n >= 1 && n <= 60);

  // If the mark scheme yielded nothing usable, fall back to a paper-only scan
  // (keeps languages working even when the MS layout is unusual).
  if (!expectedNums.length) {
    return scrapePaperOnly(paper, ms, opts);
  }

  const paperBlocks = parsePaperBlocks(paper, expectedNums);
  let questions = expectedNums
    .sort((a, b) => a - b)
    .map((n) => buildQuestion(n, scheme[n], paperBlocks[n] || { n, title: '', body: [], pageNum: null }, opts));

  questions = questions.map((q) => (q.needsImage || isImageQuestion(q)) ? { ...q, needsImage: true } : q);

  const meta = detectMeta(ms.length ? ms : paper, opts);
  const summed = questions.reduce((s, q) => s + (q.marks || 0), 0);
  meta.totalMarks = grandTotal && Math.abs(grandTotal - summed) <= Math.max(4, grandTotal * 0.15)
    ? grandTotal : summed;
  meta.schemeTotal = grandTotal || null;
  meta.questionCount = questions.length;

  // Confidence guard — surface likely bad imports (wrong pair, unreadable MS)
  // so the UI can warn rather than silently serve garbage.
  const answeredParts = questions.reduce(
    (s, q) => s + (q.parts || []).filter((p) => (p.answer?.raw || '').trim() || (p.answer?.points || []).some((pt) => (pt.accept || []).length)).length, 0);
  const warnings = [];
  if (questions.length < 2) warnings.push('Very few questions detected, check this is a matching paper + mark scheme.');
  if (!answeredParts) warnings.push('No mark-scheme answers detected, the mark scheme may be unreadable or mismatched.');
  if (grandTotal && Math.abs(grandTotal - summed) > Math.max(6, grandTotal * 0.2)) {
    warnings.push(`Marks mismatch: scheme states ${grandTotal}, parsed ${summed}.`);
  }
  if (warnings.length) meta.warning = warnings.join(' ');
  return { meta, questions };
}

// Last-resort fallback when the MS can't be segmented: scan the paper alone.
function scrapePaperOnly(paper, ms, opts) {
  const meta = detectMeta(ms.length ? ms : paper, opts);
  // Build a synthetic expected set 1..N by scanning paper boundaries.
  const nums = [];
  for (let pi = 0; pi < paper.length; pi++) {
    if (paperPageRole(paper[pi]) !== 'content') continue;
    for (const raw of paper[pi].lines) {
      const m = stripColumnHeader(raw.trim()).match(QBOUNDARY_RE);
      if (m) { const n = parseInt(m[1], 10); if (n === nums.length + 1) nums.push(n); }
    }
  }
  if (!nums.length) return { meta, questions: [] };
  const blocks = parsePaperBlocks(paper, nums);
  const questions = nums.map((n) => buildQuestion(n, { parts: {}, order: [], total: null, solutionLines: [], rawLines: [], hasParts: false }, blocks[n], opts))
    .map((q) => isImageQuestion(q) ? { ...q, needsImage: true } : q);
  meta.totalMarks = questions.reduce((s, q) => s + (q.marks || 0), 0);
  return { meta, questions };
}

// ============================ UNIFIED MATHS / FURTHER MATHS (MS-first) ========
// CCEA maths + further-maths mark schemes share one skeleton:
//   • Question number at the LEFT MARGIN (x < ~56): "1 ...", "2 (a) ...", "3 (i)".
//   • Working indented (x ≈ 65); marks are M/A/MA/MW/W/B/SC codes (digit = marks).
//   • A per-question RUNNING TOTAL sits in the far-right column (x > ~470) on the
//     question's last line, e.g. "...W1 13" / "...A1 MA1 6".
//   • Grand total "Total N" at the end.
// This is the same MS-authoritative model as the objective route, so we segment
// by left-margin question number (next-expected gated → no fragmentation) and
// take marks from the running total (fallback: sum of code digits).
const MATHS_CODE_RE = /\b(?:MW|MA|SC|M|W|A|B)(\d)\b/g;
const MATHS_CODE_TEST = /\b(?:MW|MA|SC|M|W|A|B)\d\b/;
const Q_LEFT_MARGIN = 56;
// Maths questions can begin with numeric content ("1 15% of 60 …"), so the
// paper boundary allows a number followed by anything (still next-expected gated).
const MATHS_QBOUNDARY_RE = /^(\d{1,2})\s+(\S.*)$/;

// Clean a mark-scheme line for DISPLAY: drop M/A/MW marking codes and the
// trailing running-total integer (only when a code was present — so a genuine
// numeric answer like "= 102" is preserved), plus lone "^" superscript
// artifacts left by the PDF text layer.
function cleanMathsLine(line) {
  const hadCode = MATHS_CODE_TEST.test(line);
  let s = line.replace(/\b(?:MW|MA|SC|M|W|A|B)\d\b/g, ' ');
  if (hadCode) s = s.replace(/\s+\d{1,3}\s*$/, '');
  s = s.replace(/\s*\^\s*(?=$|\s)/g, ' ');   // dangling caret
  return s.replace(/\s{2,}/g, ' ').trim();
}
function cleanMathsSolution(lines) {
  return lines.map((l, i) => {
    let s = cleanMathsLine(l);
    // The first solution line is the MS boundary ("1 Probability = ×"), strip the leading question number.
    if (i === 0) s = s.replace(/^\d{1,2}\s+/, '');
    return s;
  }).filter(Boolean).join('\n');
}

function parseMathsScheme(pages) {
  const questions = {};
  let currentQ = null, inAnswers = false, grandTotal = null;
  const getQ = (n) => (questions[n] = questions[n] || { n, total: null, codeSum: 0, solutionLines: [] });

  for (const page of pages) {
    const rows = (page?.rows && page.rows.length)
      ? page.rows
      : (page?.lines || []).map((t) => ({ text: t, items: [{ str: t, x: 0 }] }));
    if (!inAnswers) {
      if (rows.some((r) => {
        const fx = Math.min(...r.items.map((c) => c.x));
        return fx < Q_LEFT_MARGIN && /^\d+\s+[\(a-z0-9]/i.test(stripColumnHeader(r.text)) && MATHS_CODE_TEST.test(r.text);
      })) inAnswers = true;
      else continue;
    }
    for (const row of rows) {
      const xs = (row.items && row.items.length) ? row.items.map((c) => c.x) : [0];
      const fx = Math.min(...xs), lx = Math.max(...xs);
      const rawT = row.text.trim();
      const gt = rawT.match(/^Total\s+(\d{1,3})\s*$/i);
      if (gt) { grandTotal = parseInt(gt[1], 10); continue; }
      const t = stripColumnHeader(rawT);
      if (!t) continue;

      // Question number detection. Most start at the hard left margin (x≈43)
      // but some are indented (x≈65) like working, so the next-expected number
      // is accepted at a looser indent. A small forward jump at the hard margin
      // recovers a question whose start line was missed (prevents the whole
      // tail of the paper collapsing into one question).
      const qm = t.match(/^(\d{1,2})\b/);
      const cand = qm ? parseInt(qm[1], 10) : null;
      let isStart = false;
      if (cand != null) {
        if (currentQ == null) isStart = cand === 1 && fx < Q_LEFT_MARGIN;
        else if (cand === currentQ + 1 && fx < 74) isStart = true;
        else if (cand > currentQ + 1 && cand <= currentQ + 3 && fx < Q_LEFT_MARGIN) isStart = true;
      }
      if (isStart) {
        for (let g = (currentQ || 0) + 1; g < cand; g++) getQ(g); // keep numbering aligned
        currentQ = cand;
        getQ(currentQ);
      }
      if (currentQ == null) continue;
      if (NOISE.test(t)) continue;   // skip page footers / doc codes / barcodes
      const q = getQ(currentQ);
      for (const m of t.matchAll(MATHS_CODE_RE)) q.codeSum += parseInt(m[1], 10);
      // Running total: trailing integer in the far-right column. The total sits
      // right of the mark codes; accept a coded row, or any far-right trailing
      // integer (construction questions have a total but no code).
      const trail = t.match(/(\d{1,3})\s*$/);
      if (trail && lx > 460) q.total = parseInt(trail[1], 10);
      q.solutionLines.push(t);
    }
  }
  for (const q of Object.values(questions)) {
    if (q.total == null || q.total === 0) q.total = q.codeSum || 1;
    q.answer = extractFinalAnswer(q.solutionLines.map(cleanMathsLine).filter(Boolean));
  }
  return { questions, grandTotal };
}

function scrapeMathsUnified(paper, ms, opts, format) {
  const { questions: scheme, grandTotal } = parseMathsScheme(ms);
  const nums = Object.keys(scheme).map(Number).filter((n) => n >= 1 && n <= 60).sort((a, b) => a - b);
  if (!nums.length) {
    const meta = detectMeta(ms.length ? ms : paper, opts);
    meta.format = format;
    return { meta, questions: [] };
  }

  const blocks = parsePaperBlocks(paper, nums, MATHS_QBOUNDARY_RE);
  const questions = nums.map((n) => {
    const q = scheme[n];
    const blk = blocks[n] || { n, title: '', body: [], pageNum: null, paperMarks: 0 };
    let total = q.total || q.codeSum || blk.paperMarks || 1;
    // Clamp to paper marks if the MS clearly over-counted.
    if (blk.paperMarks > 0 && total > blk.paperMarks * 1.5) total = blk.paperMarks;
    const context = stripCodes(cleanPaperBody(blk).join('\n')).trim();
    const solution = stripCodes(cleanMathsSolution(q.solutionLines)).trim();
    const out = {
      n, title: stripCodes(blk.title || `Question ${n}`), type: 'working', instruction: '',
      context, solution,
      options: [], optionLabels: [], wordbank: [],
      parts: [{ part: '', stem: '', options: [], marks: total,
        answer: { raw: q.answer.raw, points: [{ marks: total, accept: q.answer.accept }] } }],
      marks: total,
      ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
    };
    return (isImageQuestion(out) || DIAGRAM_CUE.test(context)) ? { ...out, needsImage: true } : out;
  });

  const meta = detectMeta(ms.length ? ms : paper, opts);
  meta.format = format;
  meta.subjectMode = opts.subjectMode || 'exact';
  const summed = questions.reduce((s, q) => s + (q.marks || 0), 0);
  meta.totalMarks = grandTotal && Math.abs(grandTotal - summed) <= Math.max(4, grandTotal * 0.15)
    ? grandTotal : summed;
  meta.schemeTotal = grandTotal || null;
  meta.questionCount = questions.length;
  return { meta, questions };
}

// ===================== MATHS / FURTHER MATHS FORMAT DETECTORS =================
// (Parsing is done by the unified MS-first handler above; these only route.)
function isMathsMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  const codeHits = (text.match(/\b(?:MA|M|A|B)\d\b/g) || []).length;
  const bracketHits = (text.match(/\[\d+\]/g) || []).length;
  return codeHits >= 8 && codeHits > bracketHits;
}

function extractFinalAnswer(solutionLines) {
  const lines = solutionLines.filter((l) => l && !/^\([A-Z]{1,3}\d/.test(l));
  if (!lines.length) return { raw: '', accept: [] };
  let line = [...lines].reverse().find((l) => /answer\s*=/i.test(l)) || lines[lines.length - 1];
  let raw = line.replace(/^answer\s*=?\s*/i, '').replace(/^\([a-z]+\)\s*/, '').trim();
  const accept = new Set([raw]);
  if (raw.includes('=')) accept.add(raw.split('=').pop().trim());
  accept.add(raw.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim());
  return { raw, accept: [...accept].filter(Boolean) };
}

function isFurtherMathsMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  return (text.match(/\bMW\d\b/g) || []).length >= 3;
}

// ================================================================ WRITING FORMAT
function isWritingMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  return /Performance Descriptors/i.test(text) &&
    (/Levels of response/i.test(text) || /Extended Writing/i.test(text) || (text.match(/\bBand\b/gi) || []).length >= 2);
}

function msBlocksByQuestion(pages) {
  const blocks = {};
  let cur = null, expected = 1, inAnswers = false;
  for (const page of pages) {
    if (!inAnswers) {
      if (page.lines.some((l) => /^1\s+\S/.test(l) && /response|translation|writing|sentence|extended/i.test(l))) inAnswers = true;
      else continue;
    }
    for (const ln of page.lines) {
      if (!ln || NOISE.test(ln)) continue;
      const m = ln.match(/^(\d+)\s+(\S.*)$/);
      if (m && parseInt(m[1], 10) === expected && !/^\d+\s*\[/.test(ln)) { cur = expected; blocks[cur] = ''; expected += 1; }
      if (cur) blocks[cur] += ln + '\n';
    }
  }
  return blocks;
}

function parseWritingPaper(pages) {
  const allLines = [];
  let started = false, stop = false;
  for (let pi = 0; pi < pages.length; pi++) {
    if (paperPageRole(pages[pi]) !== 'content') continue;
    for (const raw of pages[pi].lines) {
      const ln = stripColumnHeader(raw.trim());
      if (PAPER_END.test(ln)) { stop = true; break; }
      if (!ln || NOISE.test(ln) || /^_+$/.test(ln)) continue;
      if (!started) {
        if (/^Answer all/i.test(ln)) { started = true; continue; }
        if (QNUM_PAPER_RE.test(ln) && ln.split(/\s+/)[0] === '1') started = true; else continue;
      }
      allLines.push({ text: ln, page: pi + 1 });
    }
    if (stop) break;
  }
  const blocks = [];
  let cur = null, expected = 1;
  for (const item of allLines) {
    const ln = item.text;
    const m = ln.match(QNUM_PAPER_RE);
    if (m && parseInt(m[1], 10) === expected && !PART_PAPER_RE.test(ln)) {
      if (cur) blocks.push(cur);
      cur = { n: expected, title: m[2].trim(), body: [], pageNum: item.page };
      expected += 1;
    } else if (cur) cur.body.push(ln);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

const tidy = (s) => s.replace(GAP_RE, ' ').replace(/\s*\[\d+\]\s*/g, ' ').replace(/\s+/g, ' ').trim();

function scrapeWriting(paper, ms, opts) {
  const blocks = parseWritingPaper(paper);
  const msBlocks = msBlocksByQuestion(ms);
  const questions = blocks.map((blk) => {
    const parts = [];
    const intro = [];
    let curPart = null, beforeParts = true;
    for (const ln of blk.body) {
      const mp = ln.match(PART_PAPER_RE);
      if (mp) {
        beforeParts = false;
        curPart = { part: mp[1], stem: tidy(mp[2]), marks: null };
        parts.push(curPart);
        const mm = mp[2].match(/\[(\d+)\]/);
        if (mm) curPart.marks = parseInt(mm[1], 10);
      } else if (beforeParts) intro.push(ln);
      else if (curPart) {
        const mm = ln.match(/\[(\d+)\]/);
        if (mm && curPart.marks == null) curPart.marks = parseInt(mm[1], 10);
        const extra = tidy(ln);
        if (extra) curPart.stem = `${curPart.stem} ${extra}`.trim();
      }
    }
    const instruction = intro.join(' ');
    const blockText = blk.body.join(' ');
    const allMarks = (blockText.match(/\[(\d+)\]/g) || []).map((x) => parseInt(x.replace(/\D/g, ''), 10));
    const bigMark = allMarks.length ? Math.max(...allMarks) : 0;
    const everyPartHasMark = parts.length > 0 && parts.every((p) => p.marks != null);
    const isExtended = /choose one|paragraphs?|paragraphes/i.test(blockText) || bigMark >= 20 || !everyPartHasMark;
    const isTranslation = /translate/i.test(instruction);
    let qParts, qType, marks, context;
    if (isExtended) {
      marks = bigMark || allMarks.reduce((a, b) => a + b, 0) || 1;
      qType = 'short_answer';
      qParts = [{ part: '', stem: '', options: [], marks, answer: { raw: '', points: [{ marks, accept: [] }] } }];
      context = tidy(blk.body.join('\n')).replace(/\s+/g, ' ');
    } else {
      qType = isTranslation ? 'translation' : 'short_answer';
      qParts = parts.map((p) => ({
        part: p.part, stem: p.stem, options: [], marks: p.marks || 2,
        answer: { raw: '', points: [{ marks: p.marks || 2, accept: [] }] },
      }));
      marks = qParts.reduce((s, p) => s + p.marks, 0);
      context = instruction;
    }
    return {
      n: blk.n, title: blk.title, type: qType, instruction,
      context, solution: (msBlocks[blk.n] || '').trim(),
      options: [], optionLabels: [], wordbank: [],
      parts: qParts, marks, markMode: 'ai',
      ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
    };
  });
  const meta = detectMeta(ms.length ? ms : paper, opts);
  meta.format = 'writing';
  meta.subjectMode = opts.subjectMode || 'ai';
  const kept = questions.map((q) => isImageQuestion(q) ? { ...q, needsImage: true } : q);
  meta.totalMarks = kept.reduce((s, q) => s + q.marks, 0);
  return { meta, questions: kept };
}

// ---------------------------------------------------------------- meta + entry
function detectMeta(pages, opts = {}) {
  if (!Array.isArray(pages) || !pages.length) {
    return {
      subject: opts.subject || null, level: opts.level || 'GCSE', tier: opts.tier || null,
      unit: null, unitNo: null, paperCode: opts.code || null, year: null,
      subjectMode: opts.subjectMode || 'fuzzy',
    };
  }
  const head = [pages[0]?.lines, pages[1]?.lines].filter(Boolean).map((l) => l.join('\n')).join('\n');
  const code = head.match(/\[([A-Z]{2,4}\d{2,3})\]/);
  const unitM = head.match(/\b(?:Unit|Component|Module)\s+\d+\b\s*[:\-–]?\s*[^\n]*/i);
  let unit = null, unitNo = null;
  if (unitM) {
    unit = stripCodes(unitM[0].replace(/\s+/g, ' '))
      .replace(/\s*(?:Higher|Foundation)\s+Tier.*$/i, '')
      .replace(/\s*\[?\s*\d+\s*marks?.*$/i, '')
      .replace(/[\s:–-]+$/, '')
      .trim();
    if (unit.length > 80) unit = unit.slice(0, 80).replace(/\s+\S*$/, '').trim();
    const noM = unit.match(/\b(?:Unit|Component|Module)\s+(\d+)/i);
    unitNo = noM ? noM[1] : (unit.match(/\d+/)?.[0] || null);
  }
  const yearMatches = [...head.matchAll(/\b(20\d{2})\b/g)]
    .map((m) => m[1]).filter((y) => parseInt(y, 10) >= 2010 && parseInt(y, 10) <= 2035);
  const year = yearMatches.length ? yearMatches[yearMatches.length - 1] : null;
  return {
    subject: opts.subject || null,
    level: opts.level || 'GCSE',
    tier: opts.tier || null,
    unit, unitNo,
    paperCode: code ? code[1] : (opts.code || null),
    year,
    subjectMode: opts.subjectMode || 'fuzzy',
  };
}

/**
 * @param {object} args { paperPages, msPages } each = [{lines:[...], rows:[...]}], plus meta opts
 * @returns {object} { meta, questions }
 */
export function scrape({ paperPages, msPages, ...opts }) {
  if (!Array.isArray(paperPages) || !paperPages.length) {
    throw new Error('scrape(): paperPages must be a non-empty array');
  }
  if (!Array.isArray(msPages) || !msPages.length) {
    throw new Error('scrape(): msPages must be a non-empty array');
  }

  const fix = (pages) => pages.map((p) => ({
    lines: (p.lines || []).map(repairLigatures),
    rows: (p.rows || []).map((r) => ({ ...r, text: repairLigatures(r.text) })),
  }));
  const paper = fix(paperPages);
  const ms = fix(msPages);

  // Route by mark-scheme format. Further Maths before regular maths (FM also has
  // M codes that would partially match the maths detector).
  if (isFurtherMathsMarkscheme(ms)) return scrapeMathsUnified(paper, ms, opts, 'further_maths');
  if (isMathsMarkscheme(ms)) return scrapeMathsUnified(paper, ms, opts, 'maths');
  if (isWritingMarkscheme(ms)) return scrapeWriting(paper, ms, opts);

  return scrapeObjective(paper, ms, opts);
}
