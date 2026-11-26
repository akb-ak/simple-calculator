/**
 * CCEA past-paper -> question-bank parser. 100% deterministic, NO AI.
 * Handles TWO mark-scheme formats:
 *   1. Objective papers (languages/humanities): "N (x) answer [marks]".
 *   2. Maths papers: M/A/MA method-and-accuracy codes + a far-right "available
 *      marks" column + worked solutions, with maths notation (superscripts,
 *      fractions) preserved for display.
 * Takes already-extracted page rows/lines (see pdfExtract.js) and returns
 * { meta, questions }.
 */
import { joinCells } from './pdfLines.js';
import { isImageQuestion, stripCodes } from './clean.js';

// ---------------------------------------------------------------- helpers
const stripAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

function repairLigatures(text) {
  // pdf engines split fi/fl/ff ligatures with a stray space.
  return text.replace(/\b(ffi|ffl|fi|fl|ff)\s(?=[a-z])/g, '$1');
}

const NOISE = /^(?:\d{4,6}\.\d+\s*[A-Z]?|\d{5,6}|\*[0-9A-Z]+\*|\*\s*[0-9A-Z]+\s*\*|\[?Turn over\]?|BLANK PAGE|DO NOT WRITE.*|\(Questions continue.*\)|THIS IS THE END.*|Sources?:.*|For Examiner.*|AVAILABLE\s*MARKS?|Centre Number|Candidate Number)\s*$/i;

const cleanLines = (lines) =>
  lines.map((l) => l.trim()).filter((s) => s && !NOISE.test(s));

// ---------------------------------------------------------------- mark scheme
// Matches: [Q#] (letter-a-h) [(roman-subpart)] body
// Groups:  1=Q#, 2=part-letter, 3=roman-subpart, 4=body
const PART_RE = /^\s*(?:(\d{1,2})\s+)?\(([a-h])\)\s*(?:\(([ivx]+)\)\s*)?(.*?)\s*$/;
// Standalone sub-part line: (roman) body   e.g. "(ii) UV light [1]"
const SUBPART_RE = /^\s*\(([ivx]+)\)\s+(.*\S?)\s*$/;
const QSTART_NUM_RE = /^\s*(\d{1,2})\s+\(([a-h])\)/;
const BRACKET_RE = /\[(\d+)\]/g;
// A line that ends with a bare [n] mark (possibly after stripping running total).
const ENDS_WITH_MARKS_RE = /\[\d+\]\s*$/;

const stripTrailingColMark = (t) => t.replace(/(\[\d+\])\s+\d+\s*$/, '$1');

function alts(seg) {
  seg = seg.trim();
  const rawAlts = [];
  let prev = null;
  // Split on both "/" and " OR " — CCEA mark schemes use both as alternative separators.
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

// Clean a single mark-scheme segment: strip trailing semicolons and
// "correct answer = [n] marks" patterns before building accept lists.
function cleanSegment(s) {
  return s
    .replace(/correct\s+answer\s*=\s*\[\d+\]\s*marks?\s*/gi, '')
    .replace(/;\s*$/, '')
    .trim();
}

function splitPoints(body, marks) {
  body = body.trim();
  // Strip "Any N from:" prefix (science "any from a pool" format).
  body = body.replace(/^Any\s+(?:one|two|three|four|five|\d+)\s+from\s*:\s*/i, '').trim();
  // Strip "correct answer = [n] marks" noise (calculation questions).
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

  // Science mark schemes: semicolons separate distinct marking points;
  // slashes within each segment are accepted alternatives for that point.
  const semiSegs = body.split(';').map((s) => cleanSegment(s)).filter(Boolean);
  if (semiSegs.length > 1) {
    return semiSegs.map((s) => ({ marks: 1, accept: alts(s) }));
  }

  const segs = body.split('/').map((s) => s.trim()).filter(Boolean);
  if (marks > 1 && segs.length === marks) return segs.map((s) => ({ marks: 1, accept: alts(cleanSegment(s)) }));
  return [{ marks, accept: alts(cleanSegment(body)) }];
}

function parseMarkscheme(pages) {
  const questions = {};
  let currentQ = null;
  let currentPart = null; // tracks current (a)/(b) letter for subpart context
  let pending = null;     // { qnum, key, lines[] } for multi-line answers
  let inAnswers = false;

  // commitPart — create a marking entry for one question sub-part.
  //
  // Science mark schemes (and multi-line language answers) work differently:
  //   • Each physical line in rawLines is a SEPARATE marking point (1 mark each).
  //   • Slashes within a line = accepted alternatives for that point.
  //   • Trailing semicolons on each line are CCEA list-style separators, not
  //     content — strip them before building accept lists.
  //   • "Any N from:" lines start a pool; every subsequent item is 1 mark,
  //     and markPart caps the total at the declared part.marks.
  //
  // Legacy single-line path is preserved for one-liner [1] answers.
  function commitPart(qnum, key, body, lineCount = 1, rawLines = null) {
    const brs = [...body.matchAll(/\[(\d+)\]/g)];
    if (!brs.length) return false;
    const last = brs[brs.length - 1];
    const lastN = parseInt(last[1], 10);

    let marks, answerBody;
    if (lastN > 1) {
      // Explicitly stated total (e.g. "[3]" or "[2]" at end of part).
      marks = lastN;
      answerBody = body.slice(0, last.index).trim();
    } else if (lineCount > 1) {
      // Multiple accumulated lines each ending in [1] — sum them.
      marks = brs.reduce((s, m) => s + parseInt(m[1], 10), 0) || 1;
      answerBody = body.replace(/\s*\[\d+\]/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
      // Single line with [1] — alternatives on one line, total is 1.
      marks = 1;
      answerBody = body.slice(0, last.index).trim();
    }

    let points;

    // Multi-line: treat each physical line as one separate marking point.
    // This handles science papers correctly:
    //   "doubled/replicated [line1] / presence of antibiotic resistant bacteria [2 line2]"
    //   → Point 1: accept ["doubled","replicated","multiplied","reproduced","more bacteria"]
    //   → Point 2: accept ["presence of antibiotic resistant bacteria"]
    // It also handles "Any N from:" pools by stripping the header line and
    // letting markPart cap the total at part.marks.
    if (lineCount > 1 && rawLines && rawLines.length > 1) {
      const contentLines = rawLines
        // drop "Any N from:" header lines (no marking content)
        .filter((l) => !/^\s*Any\s+(?:one|two|three|four|five|\d+)\s+from\s*:?\s*$/i.test(l.trim()))
        // drop pure "[n]" or "[n] running-total" lines
        .filter((l) => !/^\s*\[\d+\]\s*\d*\s*$/.test(l.trim()))
        // strip trailing [n] mark-indicators + optional column total, then trailing ";"
        .map((l) => l.trim()
          .replace(/\s*\[\d+\]\s*\d*\s*$/, '')
          .replace(/;\s*$/, '')
          .trim())
        .filter(Boolean);

      if (contentLines.length > 0) {
        points = contentLines.map((line) => ({ marks: 1, accept: alts(line) }));
        // Override marks to the declared total (not the number of content lines,
        // which may be higher for "any N from" pools).
        marks = lastN > 1 ? lastN : (brs.reduce((s, mm) => s + parseInt(mm[1], 10), 0) || 1);
      }
    }

    if (!points) {
      // Single-line or fallback: use splitPoints (handles semicolons, slashes, etc.)
      points = splitPoints(answerBody, marks);
    }

    const q = (questions[qnum] = questions[qnum] || { parts: {}, order: [] });
    if (!(key in q.parts)) q.order.push(key);
    q.parts[key] = { marks, raw: answerBody, points };
    return true;
  }

  function flushPending() {
    if (!pending) return;
    commitPart(
      pending.qnum, pending.key,
      pending.lines.join(' ').trim(),
      pending.lines.length,
      pending.lines,          // pass raw lines for per-line science marking
    );
    pending = null;
  }

  function startPending(qnum, key, body) {
    flushPending();
    if (ENDS_WITH_MARKS_RE.test(body)) {
      commitPart(qnum, key, body);
    } else {
      // Always open a pending slot — even if body is empty — so that continuation
      // lines (e.g. table rows that follow a bare "(a)" header) are collected.
      pending = { qnum, key, lines: body ? [body] : [] };
    }
  }

  for (const page of pages) {
    if (!page?.lines?.length) continue;
    if (!inAnswers) {
      if (page.lines.some((ln) => QSTART_NUM_RE.test(ln) || /^\s*\d+\s*\([a-h]\)/.test(ln))) inAnswers = true;
      else continue;
    }
    for (const raw of page.lines) {
      const ln = stripTrailingColMark(raw);
      if (!ln.trim()) continue;

      // Try full part line: [Q#] (letter) [(roman)] body
      const m = ln.match(PART_RE);
      if (m) {
        const qnum = m[1] ? parseInt(m[1], 10) : currentQ;
        if (qnum == null) continue;
        currentQ = qnum;
        currentPart = m[2];
        const subpart = m[3] || null;
        const key = subpart ? `${m[2]}.${subpart}` : m[2];
        const body = (m[4] || '').trim();
        startPending(qnum, key, body);
        continue;
      }

      // Try standalone sub-part: (roman) body  e.g. "(ii) UV light [1]"
      const ms2 = ln.match(SUBPART_RE);
      if (ms2 && currentQ != null && currentPart != null) {
        const key = `${currentPart}.${ms2[1]}`;
        const body = (ms2[2] || '').trim();
        startPending(currentQ, key, body);
        continue;
      }

      // Continuation line for a pending multi-line answer
      if (pending) {
        const body = ln.trim();
        // Skip band-descriptor table headers and mark-range rows that appear in
        // extended-writing mark schemes (Band A/B/C/D, "[5]–[8]", "Candidates…" etc.)
        if (/^(?:Band|Response|Mark(?:s)?|Indicative (?:content|points))\s*[A-D]?\s*$/i.test(body)) continue;
        if (/^\[?\d+\]?\s*[–\-]\s*\[?\d+\]?\s*$/.test(body)) continue;      // "[5]–[8]"
        if (/^[A-D]\s*$/.test(body)) continue;                               // bare band letter
        if (/^Candidates?\b.*\b(?:points?|content|standard)\b/i.test(body)) continue;
        pending.lines.push(body);
        // Only flush immediately when the mark is > 1 — that clearly signals the
        // total for this part. Single [1] marks may be individual criteria in a
        // multi-criterion answer; collect them all and let the next startPending flush.
        const endMark = body.match(/\[(\d+)\]\s*$/);
        if (endMark && parseInt(endMark[1], 10) > 1) flushPending();
        continue;
      }

      // No pending slot open.
      // Extended-writing questions (e.g. Q4 in science — "4 1. tar", "4 2. bronchitis...")
      // have no (letter) sub-parts in the mark scheme.  Collect their indicative content as
      // solution text so buildQuestion can attach it to the fallback part.
      const bareQm = ln.match(/^\s*(\d{1,2})\s+((?!\()[^\n]+)$/);
      if (bareQm && !PART_RE.test(ln)) {
        const qn = parseInt(bareQm[1], 10);
        if (qn >= 1 && qn <= 25) {
          currentQ = qn;
          const entry = (questions[qn] = questions[qn] || { parts: {}, order: [] });
          (entry.solutionLines = entry.solutionLines || []).push(bareQm[2].trim());
        }
        continue;
      }

      // Unmatched continuation not in a pending slot — accumulate into current question's
      // solution text (captures numbered indicative points, band descriptors, etc.)
      if (currentQ != null) {
        const body = ln.trim();
        // Still skip band headers and mark-range lines
        if (/^(?:Band|Response|Mark(?:s)?|Indicative (?:content|points))\s*[A-D]?\s*$/i.test(body)) continue;
        if (/^\[?\d+\]?\s*[–\-]\s*\[?\d+\]?\s*$/.test(body)) continue;
        if (/^[A-D]\s*$/.test(body)) continue;
        if (/^Candidates?\b/i.test(body)) continue;
        const entry = (questions[currentQ] = questions[currentQ] || { parts: {}, order: [] });
        (entry.solutionLines = entry.solutionLines || []).push(body);
      }
    }
  }
  flushPending();
  return questions;
}

// ---------------------------------------------------------------- paper
const GAP_RE = /_{3,}|\.{6,}/g;
// (letter-a-h) optionally followed by (roman-subpart)
const PART_PAPER_RE = /^\(([a-h])\)\s*(?:\(([ivx]+)\)\s*)?(.*)?$/;
// Standalone roman sub-part continuation: (i) text, (ii) text …
const SUBPART_PAPER_RE = /^\(([ivx]+)\)\s+(.*)?$/;
const QNUM_PAPER_RE = /^(\d{1,2})\s+(\S.*)$/;
// End-of-paper back-matter — stop collecting question text here.
// NOTE: do NOT treat "Source:"/"Sources:" as an end-of-paper marker — CCEA prints
// per-diagram image attributions ("Source: Principal Examiner") mid-paper, which
// would otherwise truncate parsing. Genuine end-of-paper is caught by the markers
// below; stray Source lines are dropped by NOISE instead.
const PAPER_END = /THIS IS THE END OF THE QUESTION PAPER|For Examiner|Permission to reproduce|Question Number\s+Marks/i;
const OPTION_RE = /^([A-G])\s+(\S.*?)\.?$/;
const BANK_RE = /^([A-G])\s+([A-Za-zÀ-ÿ].*?)\s*$/;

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

// Open-ended production tasks (write/translate INTO the target language) have no
// fixed answer, so default them to AI marking when a key is configured.
function needsAiMarking(text) {
  const s = stripAccents(text.toLowerCase());
  if (/translate.*into\s+(spanish|french|german|irish|welsh|italian)/.test(s)) return true;
  if (/\b(escribe|ecris|schreib|scrivi)\b/.test(s)) return true;
  if (/\bwrite\b.*\b(in (spanish|french|german|irish|welsh|italian)|about|describe)\b/.test(s)) return true;
  return false;
}


function buildQuestion(blk, msQ) {
  const body = blk.body;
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

  // Shared options (matching): lettered paragraphs in the head.
  const sharedOptions = [];
  for (const ln of contextLines) {
    const mo = ln.match(/^([A-G])\s+(\S.*)$/);
    if (mo && mo[2].split(' ').length >= 2) sharedOptions.push({ label: mo[1], text: mo[2].trim() });
  }

  // Parts — handle 2-level (a)(b)(c) and 3-level (a)(i)(ii) hierarchies.
  const parts = [];
  let cur = null;
  let hasGaps = false;
  let currentPartLetter = null;  // tracks current (a)/(b) for subpart context
  let parentContext = '';        // context from an outer (a) that has subparts

  for (const ln of partsRegion) {
    // Full part line: (letter) [(roman)] text
    const mp = ln.match(PART_PAPER_RE);
    if (mp) {
      if (cur) parts.push(cur);
      const letter = mp[1];
      const roman = mp[2] || null;
      const partKey = roman ? `${letter}.${roman}` : letter;
      let stem = (mp[3] || '').trim();
      if (/_{3,}|\.{6,}/.test(stem)) hasGaps = true;
      if (roman) {
        // Subpart: prefix with parent context if any
        const fullStem = parentContext ? `${parentContext} ${stem}`.trim() : stem;
        cur = { part: partKey, stem: stripMarks(fullStem.replace(GAP_RE, ' ____ ')), options: [] };
        currentPartLetter = letter;
      } else {
        currentPartLetter = letter;
        // Check if this part has a mark — if not, it's likely intro context for subparts
        const hasMark = /\[\d+\]/.test(stem);
        if (!hasMark) {
          parentContext = stem; // carry as context into following subparts
          cur = { part: partKey, stem: stripMarks(stem.replace(GAP_RE, ' ____ ')), options: [] };
        } else {
          parentContext = '';
          cur = { part: partKey, stem: stripMarks(stem.replace(GAP_RE, ' ____ ')), options: [] };
        }
      }
      continue;
    }

    // Standalone roman subpart: (i) text, (ii) text …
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

  // Merge mark-scheme answers.
  const msParts = msQ.parts || {};
  // Drop intro-only (a)/(b) parts that have no mark-scheme entry and no subpart
  // children in the mark scheme — they were just context carriers.
  const hasSubpartAnswers = Object.keys(msParts).some((k) => k.includes('.'));
  const filteredParts = hasSubpartAnswers
    ? parts.filter((p) => p.part.includes('.') || msParts[p.part])
    : parts;
  let letterAnswers = false;
  for (const p of filteredParts) {
    const a = msParts[p.part];
    if (a) {
      p.marks = a.marks;
      p.answer = { raw: a.raw, points: a.points };
      if (/^[A-G]$/.test(a.raw.trim())) letterAnswers = true;
    } else {
      p.marks = 1;
      p.answer = { raw: '', points: [{ marks: 1, accept: [] }] };
    }
  }
  if (!filteredParts.length && Object.keys(msParts).length) {
    for (const part of (msQ.order || Object.keys(msParts).sort())) {
      const a = msParts[part];
      filteredParts.push({ part, stem: '', options: [], marks: a.marks, answer: { raw: a.raw, points: a.points } });
      if (/^[A-G]$/.test(a.raw.trim())) letterAnswers = true;
    }
  }

  // Extended-writing / no-sub-part fallback (e.g. Q4 in CCEA science — a levels-of-response
  // question with no (a)(b) structure in the mark scheme).
  // Also covers question-paper questions where part detection yielded nothing at all.
  const hasMsContent = Object.keys(msParts).length > 0 || !!(msQ.solutionLines?.length);
  if (!filteredParts.length && hasMsContent) {
    // Try to extract declared marks from the paper text (e.g. "[6]" at end of question).
    // Prefer the LAST bracket mark in the text (most likely the question total, not a part mark).
    const allText = [blk.title, ...blk.body].join(' ');
    const allBrackets = [...allText.matchAll(/\[(\d+)\]/g)].map((mm) => parseInt(mm[1], 10));
    // Use last bracket value as the total (avoids picking up a large mid-question part mark);
    // fall back to max only if there's just one bracket, or use default 6 for extended writing.
    const maxM = allBrackets.length > 1
      ? allBrackets[allBrackets.length - 1]
      : allBrackets.length === 1
      ? allBrackets[0]
      : (msQ.solutionLines ? 6 : 0);
    if (maxM > 0) {
      const stem = stripMarks([blk.title, ...contextLines].filter(Boolean).join(' '));
      const solutionRaw = (msQ.solutionLines || []).join('; ');
      filteredParts.push({
        part: '',
        stem,
        options: [],
        marks: maxM,
        answer: { raw: solutionRaw, points: [{ marks: maxM, accept: [] }] },
      });
    }
  }

  // Determine if there's indicative solution content (extended writing, levels-of-response)
  const solution = msQ.solutionLines?.length ? msQ.solutionLines.join('\n') : null;
  // Extended writing = has solution text but no (a)/(b) mark-scheme entries
  const isExtendedWriting = !!(solution && !Object.keys(msParts).length);

  const qtype = classify(instruction + ' ' + contextLines.join(' '), hasGaps, wordbank.length > 0, letterAnswers);

  const optionTextSet = new Set(sharedOptions.map((o) => o.text));
  const passage = contextLines.filter((ln) =>
    !optionTextSet.has(ln) &&
    !INSTR_KEYWORDS.some((k) => stripAccents(ln.toLowerCase()).includes(k)) &&
    !/^[A-G]\s/.test(ln));

  const answerLetters2 = new Set(filteredParts
    .map((p) => (p.answer?.raw || '').trim())
    .filter((r) => /^[A-G]$/.test(r))
    .map((r) => r[0]));
  const optLabels2 = [...new Set([...sharedOptions.map((o) => o.label), ...answerLetters2])].sort();

  const total = filteredParts.reduce((s, p) => s + (p.marks || 0), 0);
  return {
    n: blk.n,
    title: blk.title,
    type: qtype,
    instruction,
    context: passage.join('\n').trim(),
    options: sharedOptions,
    optionLabels: (qtype === 'matching' || qtype === 'mcq') ? optLabels2 : [],
    wordbank,
    parts: filteredParts,
    marks: total,
    solution,        // indicative content for extended-writing / levels-of-response
    markMode: isExtendedWriting ? 'ai' : (needsAiMarking(`${instruction} ${contextLines.join(' ')}`) ? 'ai' : null),
    ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
  };
}

function parsePaper(pages, ms) {
  // Flatten, skipping the cover page (page 0) and hard-stopping at end-of-paper
  // back-matter so the examiner grid / copyright never leak into the last Q.
  // Track source page per line so each question block carries a pageNum for
  // reliable image rendering later (diagram questions often have no searchable text).
  const allLines = []; // { text, page }[]
  let started = false, stop = false;
  for (let pi = 1; pi < pages.length; pi++) {
    for (const raw of pages[pi].lines) {
      const ln = raw.trim();
      if (PAPER_END.test(ln)) { stop = true; break; }
      if (!ln || NOISE.test(ln)) continue;
      if (!started) {
        if (/^Section\s+[A-Z]\b/i.test(ln)) { started = true; continue; }
        if (QNUM_PAPER_RE.test(ln) && ln.split(/\s+/)[0] === '1') started = true;
        // Bare "1" or "1." on its own line — Q1 is a diagram with number printed alone.
        else if (/^1\.?\s*$/.test(ln)) started = true;
        else continue;
      }
      allLines.push({ text: ln, page: pi + 1 }); // pi+1 = 1-indexed PDF page number
    }
    if (stop) break;
  }

  const blocks = [];
  let current = null;
  let expected = 1;
  for (const item of allLines) {
    const ln = item.text;
    const mnum = ln.match(QNUM_PAPER_RE);
    const qNum = mnum ? parseInt(mnum[1], 10) : null;
    if (mnum && qNum === expected && !PART_PAPER_RE.test(ln)) {
      if (current) blocks.push(current);
      current = { n: expected, title: mnum[2].trim(), body: [], pageNum: item.page };
      expected += 1;
    } else if (mnum && qNum > expected && qNum <= expected + 8 && !PART_PAPER_RE.test(ln)) {
      // Gap in question numbers — diagram-only questions often have no parseable text.
      // Push empty placeholder blocks for the missing questions then start the found one.
      // Allow gaps up to 8 for papers with extended runs of diagram-only questions.
      if (current) blocks.push(current);
      for (let gn = expected; gn < qNum; gn++) {
        blocks.push({ n: gn, title: '', body: [], pageNum: item.page });
      }
      current = { n: qNum, title: mnum[2].trim(), body: [], pageNum: item.page };
      expected = qNum + 1;
    } else {
      // Bare question number on its own line (e.g. "2" or "2." before a diagram).
      const bareNum = ln.match(/^(\d{1,2})\.?\s*$/);
      const bNum = bareNum ? parseInt(bareNum[1], 10) : null;
      if (bareNum && bNum === expected) {
        if (current) blocks.push(current);
        current = { n: expected, title: '', body: [], pageNum: item.page };
        expected += 1;
      } else if (bareNum && bNum > expected && bNum <= expected + 8) {
        // Gap before a bare diagram number — allow up to 8 question gap
        if (current) blocks.push(current);
        for (let gn = expected; gn < bNum; gn++) {
          blocks.push({ n: gn, title: '', body: [], pageNum: item.page });
        }
        current = { n: bNum, title: '', body: [], pageNum: item.page };
        expected = bNum + 1;
      } else if (current) {
        current.body.push(ln);
      }
    }
  }
  if (current) blocks.push(current);

  return blocks.map((blk) => buildQuestion(blk, ms[blk.n] || {}));
}

// ================================================================ MATHS FORMAT
const MARK_CODE = /\b(?:MA|M|A|B|SC)\d\b/;
// Column boundaries (PDF points) observed across CCEA maths mark schemes.
const COL_CODE = 405;   // mark codes (M/A/MA) live at ~410–490
const COL_TOTAL = 495;  // the "AVAILABLE MARKS" running total sits at ~515

const cellsBefore = (cells, x) => cells.filter((c) => c.x < x);
const cellsBetween = (cells, a, b) => cells.filter((c) => c.x >= a && c.x < b);
const cellsFrom = (cells, x) => cells.filter((c) => c.x >= x);

/** True if this looks like a maths-style mark scheme (M/A codes, no [n] marks). */
function isMathsMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  const codeHits = (text.match(/\b(?:MA|M|A|B)\d\b/g) || []).length;
  const bracketHits = (text.match(/\[\d+\]/g) || []).length;
  return codeHits >= 8 && codeHits > bracketHits;
}

function extractFinalAnswer(solutionLines) {
  // Drop parenthesised marking notes like "(A1 for ...)" but keep "(a)"/"(b)".
  const lines = solutionLines.filter((l) => l && !/^\([A-Z]{1,3}\d/.test(l));
  if (!lines.length) return { raw: '', accept: [] };
  // Prefer an explicit "Answer = X" line, else the last meaningful line.
  let line = [...lines].reverse().find((l) => /answer\s*=/i.test(l)) || lines[lines.length - 1];
  let raw = line.replace(/^answer\s*=?\s*/i, '').replace(/^\([a-z]+\)\s*/, '').trim();
  const accept = new Set([raw]);
  if (raw.includes('=')) accept.add(raw.split('=').pop().trim());     // RHS of last '='
  accept.add(raw.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim()); // drop "(...)"
  return { raw, accept: [...accept].filter(Boolean) };
}

function parseMathsMarkscheme(pages) {
  const questions = {};
  let currentQ = null;
  let inAnswers = false;

  for (const page of pages) {
    if (!inAnswers) {
      const looksLikeAnswers = page.rows.some((r) =>
        /^\d+\s/.test(r.text) && MARK_CODE.test(joinCells(cellsBetween(r.items, COL_CODE, COL_TOTAL))));
      if (looksLikeAnswers) inAnswers = true; else continue;
    }
    for (const row of page.rows) {
      // Skip grand-total / section-total rows and page footers.
      if (/\b(Total|Section)\b/i.test(row.text)) continue;
      const bodyText = joinCells(cellsBefore(row.items, COL_CODE));
      const codeText = joinCells(cellsBetween(row.items, COL_CODE, COL_TOTAL));
      const totalText = joinCells(cellsFrom(row.items, COL_TOTAL));
      if (!bodyText && !codeText && !totalText) continue;
      if (/^\d{4,6}\.\d/.test(bodyText) || NOISE.test(bodyText)) continue; // footers/headers

      const firstX = row.items.length ? Math.min(...cellsBefore(row.items, COL_CODE).map((c) => c.x)) : 999;
      const qm = bodyText.match(/^(\d{1,2})\b\s*(.*)$/);
      let lineText = bodyText;
      if (qm && firstX < 56) {
        currentQ = parseInt(qm[1], 10);
        lineText = qm[2];
        questions[currentQ] = questions[currentQ] || { n: currentQ, solution: [], codes: [], total: null };
      }
      if (currentQ == null) continue;
      const q = questions[currentQ];
      if (lineText) q.solution.push(lineText);
      for (const m of codeText.matchAll(/\b(?:MA|M|A|B|SC)(\d)\b/g)) q.codes.push(parseInt(m[1], 10));
      if (/^\d+$/.test(totalText)) q.total = parseInt(totalText, 10);
    }
  }

  for (const q of Object.values(questions)) {
    if (q.total == null) q.total = q.codes.reduce((a, b) => a + b, 0) || 1;
    q.answer = extractFinalAnswer(q.solution);
  }
  return questions;
}

/** Collect each maths question's prompt text from the paper. */
function parseMathsPaper(pages) {
  const allLines = []; // { text, page }[]
  let started = false, stop = false;
  for (let pi = 1; pi < pages.length; pi++) {
    for (const raw of pages[pi].lines) {
      const ln = raw.trim();
      if (PAPER_END.test(ln)) { stop = true; break; }
      if (!ln || NOISE.test(ln) || /^Formula Sheet|^BLANK/i.test(ln)) continue;
      if (!started) {
        if (QNUM_PAPER_RE.test(ln) && ln.split(/\s+/)[0] === '1') started = true;
        else continue;
      }
      allLines.push({ text: ln, page: pi + 1 });
    }
    if (stop) break;
  }
  const blocks = [];
  let current = null, expected = 1;
  for (const item of allLines) {
    const ln = item.text;
    const mnum = ln.match(QNUM_PAPER_RE);
    const qNum = mnum ? parseInt(mnum[1], 10) : null;
    if (mnum && qNum === expected && !PART_PAPER_RE.test(ln)) {
      if (current) blocks.push(current);
      current = { n: expected, lines: [mnum[2].trim()], pageNum: item.page };
      expected += 1;
    } else if (mnum && qNum > expected && qNum <= expected + 8 && !PART_PAPER_RE.test(ln)) {
      if (current) blocks.push(current);
      for (let gn = expected; gn < qNum; gn++) {
        blocks.push({ n: gn, lines: [], pageNum: item.page });
      }
      current = { n: qNum, lines: [mnum[2].trim()], pageNum: item.page };
      expected = qNum + 1;
    } else if (current) current.lines.push(ln);
  }
  if (current) blocks.push(current);

  // If the last seen block has no mark-scheme entry, it may be a gap artefact —
  // filter out blocks with no lines AND no MS entry after processing.

  const out = {};
  for (const b of blocks) {
    // Marks declared on the paper, e.g. "Answer ____ [4]" or "... [3]".
    const paperMarks = b.lines.join(' ').match(/\[(\d+)\]/g);
    const prompt = b.lines
      .filter((l) => !/^Answer\s*_+/.test(l) && !/^\*?\d{5}/.test(l))
      .map((l) => l.replace(/_{2,}/g, '____').replace(/\s*\[\d+\]\s*/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
    out[b.n] = { prompt, paperMarks: paperMarks ? paperMarks.map((m) => parseInt(m.replace(/\D/g, ''), 10)) : [], pageNum: b.pageNum || null };
  }
  return out;
}

function scrapeMaths(paper, ms, opts) {
  const mathsMs = parseMathsMarkscheme(ms);
  const mathsPaper = parseMathsPaper(paper);

  const nums = [...new Set([...Object.keys(mathsMs), ...Object.keys(mathsPaper)].map(Number))].sort((a, b) => a - b);
  const questions = nums.map((n) => {
    const a = mathsMs[n] || { solution: [], total: 1, answer: { raw: '', accept: [] } };
    const p = mathsPaper[n] || { prompt: '', paperMarks: [] };
    const marks = a.total || p.paperMarks.reduce((s, m) => s + m, 0) || 1;
    return {
      n,
      title: `Question ${n}`,
      type: 'working',
      instruction: '',
      context: p.prompt,
      solution: a.solution.join('\n'),
      options: [], optionLabels: [], wordbank: [],
      parts: [{
        part: '', stem: '', options: [], marks,
        answer: { raw: a.answer.raw, points: [{ marks, accept: a.answer.accept }] },
      }],
      marks,
      ...(p.pageNum ? { pageNum: p.pageNum } : {}),
    };
  });

  const meta = detectMeta(ms.length ? ms : paper, opts);
  meta.format = 'maths';
  meta.subjectMode = opts.subjectMode || 'exact';
  const kept = questions.map((q) => isImageQuestion(q) ? { ...q, needsImage: true } : q);
  meta.totalMarks = kept.reduce((s, q) => s + q.marks, 0);
  return { meta, questions: kept };
}

// ================================================================ FURTHER MATHS FORMAT
// CCEA Further Mathematics papers: use M/W/MW codes (not MA/A/B), and roman
// numeral sub-parts (i)/(ii)/(iii) at first level (no (a) prefix like science).

const FM_CODE_RE_G = /\b(MW|W|M)(\d)\b/g;

/** True if this looks like a Further Maths mark scheme (has MW codes). */
function isFurtherMathsMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  return (text.match(/\bMW\d\b/g) || []).length >= 3;
}

function fmCountCodes(line) {
  FM_CODE_RE_G.lastIndex = 0;
  let n = 0, m;
  while ((m = FM_CODE_RE_G.exec(line)) !== null) n += parseInt(m[2], 10);
  return n;
}

function fmStrip(line) {
  // Remove mark codes and trailing bare running-total integer
  let s = line.replace(/\b(?:MW|W|M)\d\b/g, '').trim();
  // Strip trailing integer that follows at least one code (the running total column)
  s = s.replace(/\s+\d{1,3}\s*$/, '').trim();
  return s;
}

// Q# (roman) pattern, e.g. "1 (i)" or "5 (ii) Previous Σx = ..."
const FM_Q_ROMAN_RE = /^\s*(\d{1,2})\s+\(([ivx]+)\)\s*(.*?)$/i;
// Standalone roman sub-part, e.g. "(ii)" or "(iii) Positive correlation M1"
const FM_ROMAN_RE   = /^\s*\(([ivx]+)\)\s*(.*?)$/i;
// Q# with no roman sub-part, e.g. "2  Day  x  x²"
const FM_Q_ONLY_RE  = /^\s*(\d{1,2})\s+(?!\()(\S.*)?$/;

function parseFurtherMathsMarkscheme(pages) {
  const questions = {};
  let cQ = null, cPart = null, partLines = [], partMarks = 0, inAnswers = false;

  function flush() {
    if (cQ == null || cPart == null || !partMarks) { partLines = []; partMarks = 0; return; }
    const q = (questions[cQ] = questions[cQ] || { parts: {}, order: [] });
    if (!(cPart in q.parts)) q.order.push(cPart);
    const sol = partLines.map(fmStrip).filter(Boolean);
    const ans = extractFinalAnswer(sol);
    q.parts[cPart] = { marks: partMarks, raw: ans.raw, points: [{ marks: partMarks, accept: ans.accept }], solution: sol.join('\n') };
    partLines = []; partMarks = 0;
  }

  for (const page of pages) {
    if (!inAnswers) {
      if (page.lines.some((l) => FM_Q_ROMAN_RE.test(l))) inAnswers = true;
      else continue;
    }
    for (const raw of page.lines) {
      const ln = raw.trim();
      if (!ln || NOISE.test(ln)) continue;
      const mc = fmCountCodes(ln);
      let m;
      if ((m = ln.match(FM_Q_ROMAN_RE))) {
        flush(); cQ = parseInt(m[1], 10); cPart = m[2];
        if (m[3]) partLines.push(m[3]);
        partMarks = mc;
      } else if ((m = ln.match(FM_ROMAN_RE)) && cQ != null) {
        flush(); cPart = m[1];
        if (m[2]) partLines.push(m[2]);
        partMarks = mc;
      } else if ((m = ln.match(FM_Q_ONLY_RE)) && parseInt(m[1], 10) <= 20 && cQ == null) {
        flush(); cQ = parseInt(m[1], 10); cPart = 'i';
        if (m[2]) partLines.push(m[2]);
        partMarks = mc;
      } else if (cQ != null) {
        // Skip "Alternative Solution" headers — don't double-count marks
        if (/^Alternative Solution$/i.test(ln)) continue;
        partLines.push(ln);
        partMarks += mc;
      }
    }
  }
  flush();
  return questions;
}

// FM paper parser: collects Q# blocks then splits on (roman) sub-parts.
const FM_PART_PAPER_RE = /^\(([ivx]+)\)\s*(.*)?$/i;

function parseFurtherMathsPaper(pages) {
  const allLines = []; // { text, page }[]
  let started = false, stop = false;
  for (let pi = 1; pi < pages.length; pi++) {
    for (const raw of pages[pi].lines) {
      const ln = raw.trim();
      if (PAPER_END.test(ln)) { stop = true; break; }
      if (!ln || NOISE.test(ln)) continue;
      if (!started) {
        if (QNUM_PAPER_RE.test(ln) && ln.split(/\s+/)[0] === '1') started = true;
        else continue;
      }
      allLines.push({ text: ln, page: pi + 1 });
    }
    if (stop) break;
  }
  const blocks = [];
  let current = null, expected = 1;
  for (const item of allLines) {
    const ln = item.text;
    const mnum = ln.match(QNUM_PAPER_RE);
    const qNum = mnum ? parseInt(mnum[1], 10) : null;
    if (mnum && qNum === expected && !FM_PART_PAPER_RE.test(ln)) {
      if (current) blocks.push(current);
      current = { n: expected, title: mnum[2].trim(), body: [], pageNum: item.page };
      expected += 1;
    } else if (mnum && qNum > expected && qNum <= expected + 8 && !FM_PART_PAPER_RE.test(ln)) {
      if (current) blocks.push(current);
      for (let gn = expected; gn < qNum; gn++) {
        blocks.push({ n: gn, title: '', body: [], pageNum: item.page });
      }
      current = { n: qNum, title: mnum[2].trim(), body: [], pageNum: item.page };
      expected = qNum + 1;
    } else if (current) {
      current.body.push(ln);
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function buildFMQuestion(blk, msQ) {
  const msParts = msQ.parts || {};
  const parts = [];
  let cur = null, introLines = [];

  for (const ln of blk.body) {
    const mp = ln.match(FM_PART_PAPER_RE);
    if (mp) {
      if (cur) parts.push(cur);
      const stem = (mp[2] || '').trim();
      cur = { part: mp[1], stem: stripMarks(stem.replace(GAP_RE, ' ____ ')), options: [] };
    } else if (cur) {
      cur.stem = stripMarks((cur.stem + ' ' + stripMarks(ln.replace(GAP_RE, ' ____ '))).trim());
    } else {
      introLines.push(ln);
    }
  }
  if (cur) parts.push(cur);

  const context = tidy(introLines.join('\n')) || blk.title;

  // If no roman sub-parts found, treat whole question as one part
  if (!parts.length) {
    const allText = tidy(blk.body.join('\n'));
    parts.push({ part: 'i', stem: allText, options: [] });
  }

  // Merge mark-scheme answers; carry context into each part's stem if no stem
  for (const p of parts) {
    if (!p.stem && context) p.stem = context;
    const a = msParts[p.part];
    if (a) {
      p.marks = a.marks;
      p.answer = { raw: a.raw, points: a.points };
    } else {
      p.marks = 1;
      p.answer = { raw: '', points: [{ marks: 1, accept: [] }] };
    }
  }
  if (!parts.length && Object.keys(msParts).length) {
    for (const part of (msQ.order || Object.keys(msParts).sort())) {
      const a = msParts[part];
      parts.push({ part, stem: context, options: [], marks: a.marks, answer: { raw: a.raw, points: a.points } });
    }
  }

  const total = parts.reduce((s, p) => s + (p.marks || 0), 0);
  return {
    n: blk.n, title: blk.title, type: 'working',
    instruction: '', context,
    options: [], optionLabels: [], wordbank: [],
    parts, marks: total,
    ...(blk.pageNum ? { pageNum: blk.pageNum } : {}),
  };
}

function scrapeFurtherMaths(paper, ms, opts) {
  const fmMs = parseFurtherMathsMarkscheme(ms);
  const blocks = parseFurtherMathsPaper(paper);

  const questions = blocks
    .map((blk) => buildFMQuestion(blk, fmMs[blk.n] || {}))
    .filter((q) => q.marks > 0)
    .map((q) => isImageQuestion(q) ? { ...q, needsImage: true } : q);

  const meta = detectMeta(ms.length ? ms : paper, opts);
  meta.format = 'further_maths';
  meta.subjectMode = opts.subjectMode || 'exact';
  meta.totalMarks = questions.reduce((s, q) => s + q.marks, 0);
  return { meta, questions };
}

// ================================================================ WRITING FORMAT
// CCEA Writing / extended-response papers: marks are on the PAPER ([n]), the mark
// scheme is levels-of-response band descriptors, and every answer is open-ended
// (write/translate INTO the target language). All such questions are AI-marked.

function isWritingMarkscheme(pages) {
  const text = pages.flatMap((p) => p.lines).join('\n');
  return /Performance Descriptors/i.test(text) &&
    (/Levels of response/i.test(text) || /Extended Writing/i.test(text) || (text.match(/\bBand\b/gi) || []).length >= 2);
}

// Per-question mark-scheme text (band descriptors / suggested translations).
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
  const allLines = []; // { text, page }[]
  let started = false, stop = false;
  for (let pi = 1; pi < pages.length; pi++) {
    for (const raw of pages[pi].lines) {
      const ln = raw.trim();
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
    // Split into intro (before first part) and sub-parts with their own marks.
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
      } else if (beforeParts) {
        intro.push(ln);
      } else if (curPart) {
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
  // Guard: pages can be undefined/empty if the wrong PDF was supplied
  if (!Array.isArray(pages) || !pages.length) {
    return {
      subject: opts.subject || null, level: opts.level || 'GCSE', tier: opts.tier || null,
      unit: null, unitNo: null, paperCode: opts.code || null, year: null,
      subjectMode: opts.subjectMode || 'fuzzy',
    };
  }

  // Look across the first two pages — CCEA covers sometimes push the unit title
  // onto the second sheet.
  const head = [pages[0]?.lines, pages[1]?.lines].filter(Boolean).map((l) => l.join('\n')).join('\n');
  const code = head.match(/\[([A-Z]{2,4}\d{2,3})\]/);

  // Unit / Component / Module title, e.g. "Unit 1: Cells, Living Processes…".
  const unitM = head.match(/\b(?:Unit|Component|Module)\s+\d+\b\s*[:\-–]?\s*[^\n]*/i);
  let unit = null, unitNo = null;
  if (unitM) {
    unit = stripCodes(unitM[0].replace(/\s+/g, ' '))
      .replace(/\s*(?:Higher|Foundation)\s+Tier.*$/i, '')   // drop tier suffix
      .replace(/\s*\[?\s*\d+\s*marks?.*$/i, '')              // drop "[80 marks]"
      .replace(/[\s:–-]+$/, '')
      .trim();
    // Truncate at a word boundary to avoid mid-word cuts
    if (unit.length > 80) {
      unit = unit.slice(0, 80).replace(/\s+\S*$/, '').trim();
    }
    const noM = unit.match(/\b(?:Unit|Component|Module)\s+(\d+)/i);
    unitNo = noM ? noM[1] : (unit.match(/\d+/)?.[0] || null);
  }

  // Year: prefer most recent year in the range 2010–2035 (avoid catching question mark numbers)
  const yearMatches = [...head.matchAll(/\b(20\d{2})\b/g)]
    .map((m) => m[1])
    .filter((y) => parseInt(y, 10) >= 2010 && parseInt(y, 10) <= 2035);
  const year = yearMatches.length ? yearMatches[yearMatches.length - 1] : null;

  return {
    subject: opts.subject || null,
    level: opts.level || 'GCSE',
    tier: opts.tier || null,
    unit,
    unitNo,
    paperCode: code ? code[1] : (opts.code || null),
    year,
    subjectMode: opts.subjectMode || 'fuzzy',
  };
}

/**
 * @param {object} args { paperPages, msPages } each = [{lines:[...]}], plus meta opts
 * @returns {object} { meta, questions }
 */
export function scrape({ paperPages, msPages, ...opts }) {
  // Guard against null/undefined page arrays (e.g. caller passed wrong args)
  if (!Array.isArray(paperPages) || !paperPages.length) {
    throw new Error('scrape(): paperPages must be a non-empty array');
  }
  if (!Array.isArray(msPages) || !msPages.length) {
    throw new Error('scrape(): msPages must be a non-empty array');
  }

  // Repair ligatures across all lines first; keep row geometry for maths parsing.
  const fix = (pages) => pages.map((p) => ({
    lines: (p.lines || []).map(repairLigatures),
    rows: (p.rows || []).map((r) => ({ ...r, text: repairLigatures(r.text) })),
  }));
  const paper = fix(paperPages);
  const ms = fix(msPages);

  // Route by mark-scheme format.
  // Check Further Maths BEFORE regular maths — FM also has M codes that
  // would partially match the regular maths detector.
  if (isFurtherMathsMarkscheme(ms)) return scrapeFurtherMaths(paper, ms, opts);
  if (isMathsMarkscheme(ms)) return scrapeMaths(paper, ms, opts);
  if (isWritingMarkscheme(ms)) return scrapeWriting(paper, ms, opts);

  const markscheme = parseMarkscheme(ms);
  let questions = parsePaper(paper, markscheme);
  // Tag image-dependent questions — they'll have a page image attached upstream.
  questions = questions.map((q) => isImageQuestion(q) ? { ...q, needsImage: true } : q);
  const meta = detectMeta(ms.length ? ms : paper, opts);
  meta.totalMarks = questions.reduce((s, q) => s + q.marks, 0);
  return { meta, questions };
}
