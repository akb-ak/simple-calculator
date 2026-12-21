/**
 * Which topics the student is actually studying (Trello #524).
 *
 * Two real situations the app got wrong by assuming a subject means all of it:
 *
 *   1. Part-way through the course. In November a Year 12 has been taught
 *      maybe a third of the spec. Scheduling the other two thirds does not
 *      stretch them, it buries them — the queue fills with material no one has
 *      taught yet, the student fails cards they were never going to know, and
 *      the honest conclusion they draw is that the app is wrong about them.
 *
 *   2. Optional content. English Literature sets one text from a list of six;
 *      the other five are on the spec and are never sat. Revising them is not
 *      merely wasted, it displaces the one that is examined.
 *
 * So a topic carries `skipped`. Absent means studying it, which is what every
 * existing topic has, so nothing changes for anyone until they say otherwise.
 *
 * Deliberately *not* a delete. The student has not finished the course — a
 * topic skipped in November is studied in February, and their progress, cards
 * and review history for it have to survive that. It is also reversible in one
 * tap, which a delete is not.
 */

/** True when the student has marked this topic as not currently studied. */
export function isSkipped(topic) {
  return Boolean(topic?.skipped);
}

/** The topics to schedule, revise and count — everything not skipped. */
export function activeTopics(topics) {
  return (topics || []).filter((t) => !isSkipped(t));
}

/**
 * Topic names the student is skipping, for a given subject, lowercased for
 * matching against flashcards — which carry a topic *name*, not an id.
 */
export function skippedTopicNames(topics, subjectId) {
  const out = new Set();
  for (const t of topics || []) {
    if (!isSkipped(t)) continue;
    if (subjectId && t.subjectId !== subjectId) continue;
    if (t.name) out.add(String(t.name).trim().toLowerCase());
  }
  return out;
}

/**
 * Drop the cards belonging to skipped topics.
 *
 * Cards reference their topic by name rather than id, so this matches on name.
 * A card whose topic doesn't resolve is KEPT: a student losing cards because of
 * a naming mismatch is a silent data loss they cannot diagnose, which is far
 * worse than showing a few extra cards from a topic they skipped.
 */
export function filterCardsByTopic(cards, skippedNames) {
  if (!skippedNames || skippedNames.size === 0) return cards || [];
  return (cards || []).filter((c) => {
    const name = String(c?.topic || '').trim().toLowerCase();
    if (!name) return true;
    return !skippedNames.has(name);
  });
}
