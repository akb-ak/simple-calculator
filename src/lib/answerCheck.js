/**
 * Grading for typed-recall ("Write") study.
 *
 * Typed recall is the most valuable flashcard mode — producing an answer beats
 * recognising one — but it is only usable if the grader is forgiving. A student
 * who typed the right thing and lost a mark to a missing "the" learns to
 * distrust the mode and stops using it. So:
 *
 *  • Compare on a normalised form (case, accents, punctuation, articles and
 *    filler whitespace all removed).
 *  • Accept any one of several alternatives — card backs are written with
 *    "mitochondrion / mitochondria" and "(the) nucleus" all over the place.
 *  • Treat a near miss as `almost`, not wrong. The caller shows the real answer
 *    and lets the student decide, exactly like marking your own paper.
 */

// Words that carry no meaning in a one-line answer.
const FILLER = new Set(['a', 'an', 'the', 'to', 'of', 'is', 'are', 'it', 'its']);

/** Case/accent/punctuation-insensitive comparison key. */
export function normalise(s) {
  const flat = String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip diacritics
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')                     // punctuation → space
    .replace(/\s+/g, ' ')
    .trim();
  const words = flat.split(' ').filter((w) => w && !FILLER.has(w));
  // An answer that is *only* filler ("the") still deserves a key.
  return (words.length ? words : flat.split(' ').filter(Boolean)).join(' ');
}

/**
 * Split a card back into the answers that should each be accepted on their own.
 * Handles "a / b", "a, or b", and optional bracketed qualifiers — for
 * "(the) nucleus" both "nucleus" and "the nucleus" are right.
 */
export function acceptedAnswers(back) {
  const raw = String(back ?? '').trim();
  if (!raw) return [];
  const parts = raw
    .split(/\s*(?:\/|;|\bor\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = new Set();
  for (const p of parts.length ? parts : [raw]) {
    out.add(p);
    // Same answer with every bracketed aside dropped.
    const bare = p.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (bare) out.add(bare);
  }
  return [...out];
}

/** Levenshtein distance, capped — we only ever care about "within a typo or two". */
export function editDistance(a, b, cap = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (row[j] < best) best = row[j];
    }
    if (best > cap) return cap + 1; // whole row already past the cap
    prev = row;
  }
  return prev[b.length];
}

/** Typos tolerated for an answer of this length — longer answers, more slack. */
const typoBudget = (len) => (len <= 4 ? 0 : len <= 8 ? 1 : 2);

/**
 * Grade a typed answer.
 * @returns {'correct'|'almost'|'wrong'}
 */
export function gradeAnswer(typed, back) {
  const got = normalise(typed);
  if (!got) return 'wrong';
  const targets = acceptedAnswers(back).map(normalise).filter(Boolean);
  if (!targets.length) return 'wrong';

  if (targets.includes(got)) return 'correct';

  for (const t of targets) {
    const budget = typoBudget(t.length);
    if (budget > 0 && editDistance(got, t, budget) <= budget) return 'almost';
    // Right idea, extra words either side ("mitochondria" vs "the
    // mitochondria are the powerhouse") — worth showing rather than failing.
    if (t.length >= 6 && (got.includes(t) || t.includes(got))) return 'almost';
  }
  return 'wrong';
}

/**
 * Question-shaped card sides whose remainder really is the answer. Ordered so
 * "what does X mean" is tried before the generic "what is".
 *
 * Deliberately narrow. "Explain why…" and "Describe the process…" are left
 * alone: there the stem is doing real work and the answer is a paragraph, not
 * a term, so stripping it would promise a match it can't grade.
 */
const TERM_QUESTIONS = [
  /^what\s+(?:does|do)\s+(.+?)\s+means?\s*\??$/i,
  /^what\s+(?:is|are|was|were)\s+(.+?)\s*\??$/i,
  /^what(?:'s|s)\s+(.+?)\s*\??$/i,
  /^(?:define|name)\s+(?:the\s+term\s+)?(.+?)\s*\??$/i,
];

/**
 * The bare term a question-shaped card side is asking for.
 *
 * Our fronts are written as prompts — "What is opportunity cost?" — which is
 * exactly right while the front is the question. But most cards carry a long
 * definition on the back, so Write mode asks them the other way round, and that
 * same front then becomes the *answer*. Nobody types "What is opportunity
 * cost?" when asked to name a definition, and being shown it under "Answer:"
 * reads as a broken card rather than a strict one (Trello #187).
 *
 * Returns the input untouched when it isn't one of those shapes, so this is a
 * no-op for the ordinary term-on-the-front card.
 */
export function answerTerm(s) {
  const raw = String(s ?? '').trim();
  for (const re of TERM_QUESTIONS) {
    const m = raw.match(re);
    // A stem with nothing behind it ("What is?") names no term — keep the raw
    // string rather than handing the grader an empty target.
    if (m && m[1].trim()) return m[1].trim();
  }
  return raw;
}

// Above this, an answer stops being something a student can reasonably type and
// the prompt should be flipped (or the card skipped).
const TYPEABLE_MAX = 60;

// A side written in LaTeX isn't an answer anyone can type: nobody should have
// to produce "\frac{1}{2}" from memory on a phone keyboard (Trello #197). The
// control characters are LaTeX that JSON mangled on the way in.
const LATEX_RE = /\\[a-zA-Z]+|\\[([]|\$[^$\s][^$]*\$|[\f\t\b]/;

/** Is this side short enough, and plain enough, to be typed as an answer? */
export const isTypeable = (s) => {
  const t = String(s ?? '').trim();
  return t.length > 0 && t.length <= TYPEABLE_MAX && !LATEX_RE.test(t);
};

/**
 * Choose which way round to ask a card in Write mode.
 *
 * Most of our cards are question → full definition, and nobody is typing a
 * 200-character definition. But those same cards usually have a short *term*
 * on one side, so we ask in whichever direction has the typeable answer,
 * preferring the natural front → back. Cards with two long sides are dropped:
 * better to study fewer cards than to hand someone an impossible one.
 *
 * Whichever side ends up as the answer goes through `answerTerm` first, because
 * the side we flip onto is usually written as a question. Length is measured
 * after that, so a card is judged on the answer a student would actually type.
 *
 * @returns {{prompt:string, answer:string, flipped:boolean}|null}
 */
export function writePromptFor(card) {
  if (!card) return null;
  const front = String(card.front ?? '').trim();
  const back = String(card.back ?? '').trim();
  const backTerm = answerTerm(back);
  const frontTerm = answerTerm(front);
  if (isTypeable(backTerm) && front) return { prompt: front, answer: backTerm, flipped: false };
  if (isTypeable(frontTerm) && back) return { prompt: back, answer: frontTerm, flipped: true };
  return null;
}
