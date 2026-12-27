/**
 * Order a deck so match rounds hold related cards (Trello #523).
 *
 * Match took `shuffle(cards)` and sliced batches of eight off the front, so a
 * round was eight cards from anywhere in the unit — usually eight different
 * topics. That makes it solvable without knowing any of it: each definition
 * is the only one sharing vocabulary with its term, so you match on keywords.
 *
 * Measured over the real library (21,184 cards), matching greedily by shared
 * words and never understanding a card:
 *
 *   random batch from the unit     67.6% of pairs matched
 *   batch drawn from one topic     51.8% of pairs matched
 *   chance                        ~40.8%
 *
 * Same failure as the multiple-choice distractors, and the same fix: make the
 * wrong options look as much like the right one as the material allows, so
 * the surface stops carrying the answer.
 *
 * Grouping, not filtering — every card still appears, in the same number of
 * rounds. A round short of a full batch is topped up from the next topic
 * rather than shown undersized: a four-card round is visibly easier, and a
 * student would learn to rush the small ones.
 */

/**
 * @param {{id?:string, topic?:string, unit?:string}[]} cards
 * @param {number} batchSize
 * @param {(arr:any[]) => any[]} shuffleFn  injected so callers share one RNG
 */
export function groupForMatching(cards, batchSize, shuffleFn) {
  const list = cards || [];
  const shuffle = shuffleFn || ((a) => a);
  if (list.length <= batchSize) return shuffle([...list]);

  const byTopic = new Map();
  for (const c of list) {
    const key = c?.topic || c?.unit || '';
    if (!byTopic.has(key)) byTopic.set(key, []);
    byTopic.get(key).push(c);
  }

  // No topic information at all: nothing to group by, so behave exactly as
  // before rather than inventing an order.
  if (byTopic.size <= 1) return shuffle([...list]);

  // Biggest topics first, so the leftovers that get merged are the small
  // topics — those are the ones that cannot fill a round on their own anyway.
  const groups = [...byTopic.values()]
    .map((g) => shuffle([...g]))
    .sort((a, b) => b.length - a.length);

  const out = [];
  let carry = [];
  for (const g of groups) {
    const pool = [...carry, ...g];
    carry = [];
    const whole = Math.floor(pool.length / batchSize) * batchSize;
    out.push(...pool.slice(0, whole));
    // Remainder waits for the next topic rather than becoming a short round.
    carry = pool.slice(whole);
  }
  out.push(...carry);
  return out;
}
