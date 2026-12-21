/**
 * Plausible wrong answers for multiple choice (Trello #523).
 *
 * The old rule was `shuffle(pool).slice(0, 3)` — three random other backs from
 * the deck. That is why quiz mode was, in the student's words, "blindingly
 * obvious", and it is measurable rather than a matter of taste.
 *
 * Measured over the real library (21,184 cards across 272 subject-units in
 * scraper/spec_output/flashcard_decks.json), answering with a surface rule and
 * never reading the question:
 *
 *                                    pick the longest     pick the option that
 *                                    option               shares most words
 *                                                         with the question
 *   random distractors (old)              24.9%                  80.8%
 *   this module                           23.4%                  44.0%
 *   chance, 4 options                     25.0%                  25.0%
 *
 * So the giveaway was never length — that was already at chance, and an early
 * version of this module that corrected for length "fixed" a problem that did
 * not exist. The giveaway is vocabulary: the correct answer is the only option
 * that echoes the words in the question, so "pick the one that sounds like the
 * question" scored 81%. A student could clear a deck without knowing any of it,
 * which makes both the mark and the revision worthless.
 *
 * Hence the weighting below: a candidate is judged mostly on how well it
 * matches the QUESTION, not the answer. Matching the answer is what intuition
 * suggests, but it is the wrong target — the student is comparing each option
 * against the question, so that is the comparison that has to stop being
 * informative.
 *
 * Two things that were tried and measurably made it worse, recorded so they
 * are not "fixed" back in:
 *   - Preferring same-topic cards. Pushed the word-match rule back up to 52.8%
 *     at a weight of only 0.10: same-topic cards are not necessarily
 *     question-matched, and they displace candidates that are. Question
 *     overlap already selects same-topic cards on its own, since cards about
 *     one topic share vocabulary.
 *   - Ignoring length entirely. Drops word-match to 42.9%, but length then
 *     rises to 29.0% — above chance, so removing one tell just creates
 *     another. The small length term keeps both at or under chance.
 *
 * The honest limit: 44% is a long way better than 81% but it is not 25%, and
 * no choice of weights here will reach 25%. No *other* card's answer will ever
 * match a question's vocabulary as well as its own answer does. Closing that
 * last gap needs distractors written per card rather than borrowed from the
 * deck, which is what `mcq` cards with curated `options` already do — this
 * module is only the fallback for the ordinary two-sided cards that make up
 * most of the library.
 */

const STOP = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'is', 'are', 'and', 'or', 'it', 'its',
  'that', 'this', 'for', 'as', 'by', 'on', 'at', 'be', 'was', 'were', 'with',
  'from', 'which', 'when', 'what', 'how', 'why', 'can', 'has', 'have', 'you',
]);

/** Content words of a string, lowercased, stop words dropped. */
export function tokens(s) {
  return new Set(
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/** Jaccard overlap of two token sets, 0..1. */
export function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** Weights above; see the table in the module comment before changing them. */
const W_QUESTION = 0.90;
const W_LENGTH = 0.10;

/**
 * How well `candidate` works as a wrong answer to `front`, whose real answer
 * is `answer`. Higher is better. Returns -1 for anything disqualified.
 */
export function plausibility(candidate, answer, front) {
  const c = String(candidate || '').trim();
  const a = String(answer || '').trim();
  if (!c || !a) return -1;
  if (c.toLowerCase() === a.toLowerCase()) return -1;

  const ct = tokens(c);

  // Too close to the real answer to be safely wrong. A student who knows the
  // material could justify picking it, and marking a correct student wrong is
  // worse than letting a guesser through: they lose trust in the app and in
  // their own grasp of the topic. This guard outranks every score.
  if (overlap(ct, tokens(a)) >= 0.8) return -1;

  const lenRatio = Math.min(c.length, a.length) / Math.max(c.length, a.length);
  return W_QUESTION * overlap(ct, tokens(front)) + W_LENGTH * lenRatio;
}

/**
 * Pick `count` plausible wrong answers for `card` out of `pool`.
 *
 * Sampled from a shortlist rather than taken strictly top-N, so a card the
 * student meets repeatedly does not always arrive with the same three options.
 * Memorising the option set is its own way of scoring without knowing the
 * answer.
 *
 * @param {object} card    the card being asked
 * @param {object[]} pool  the other cards available (may include `card`)
 * @param {object} opts    `count`, and `rand` for deterministic tests
 */
export function pickDistractors(card, pool, { count = 3, rand = Math.random } = {}) {
  const answer = card?.back;
  const front = card?.front;

  const seen = new Set([String(answer || '').trim().toLowerCase()]);
  const scored = [];

  for (const c of pool || []) {
    if (!c || c.id === card?.id) continue;
    const back = String(c.back || '').trim();
    const key = back.toLowerCase();
    // Decks legitimately repeat an answer across cards. Offering it twice
    // makes two options identical, which hands over a free elimination.
    if (!back || seen.has(key)) continue;

    const score = plausibility(back, answer, front);
    if (score < 0) continue;

    seen.add(key);
    scored.push({ back, score });
  }

  scored.sort((x, y) => y.score - x.score);

  const shortlist = scored.slice(0, Math.max(count * 2, count));
  const out = [];
  while (out.length < count && shortlist.length) {
    const i = Math.floor(rand() * shortlist.length);
    out.push(shortlist.splice(i, 1)[0].back);
  }
  return out;
}
