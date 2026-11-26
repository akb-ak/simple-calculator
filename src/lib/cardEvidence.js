/**
 * What a topic's cards say about whether the student knows it (plan S2).
 *
 * The topic scheduler has always run on `perfAvg`: a 1-5 rating the student
 * gives themselves after revising. Students are famously bad at that judgement
 * — rereading feels like learning — so a topic could sit on "4, fine" while
 * every card under it was being failed. Meanwhile the cards knew the truth and
 * nothing read it.
 *
 * This is the bridge. It turns a topic's cards into evidence:
 *
 *   recall  — mean predicted recall across the cards actually studied, 0-1
 *   due     — how many are due right now
 *   unseen  — how many have never been studied
 *
 * `priorityScore` prefers this to the self-rating once there's enough of it,
 * and falls back to the rating when a topic has no cards, which is still most
 * topics. The rating stays; it stops being the only voice.
 */
import { cardsForTopic } from './topicCards.js';
import { recallProbability, isDue } from './cardSchedule.js';

/**
 * How many studied cards a topic needs before its evidence outranks the
 * student's own rating. Two cards is an anecdote; below this we'd be swinging
 * a topic's place in the day on a single unlucky answer.
 */
export const MIN_EVIDENCE_CARDS = 3;

/** Summarise one deck. `recall` is null until enough cards have been studied. */
export function deckEvidence(cards, now = Date.now()) {
  const list = cards || [];
  let seen = 0;
  let due = 0;
  let recallSum = 0;

  for (const card of list) {
    const studied = !!(card?.fsrs?.due || card?.lastSeen);
    if (studied) {
      seen += 1;
      recallSum += recallProbability(card, now);
      if (isDue(card, now)) due += 1;
    } else {
      due += 1; // a card never studied is work waiting to be done
    }
  }

  return {
    total: list.length,
    seen,
    unseen: list.length - seen,
    due,
    recall: seen >= MIN_EVIDENCE_CARDS ? recallSum / seen : null,
  };
}

/**
 * Attach each topic's card evidence as `_cards`, for the scheduler to read.
 *
 * Grouped by subject first: cardsForTopic scans a subject's cards for every
 * topic, and a student with a full library has thousands of them.
 */
export function attachCardEvidence(topics, flashcards, subjects = [], now = Date.now()) {
  if (!topics?.length || !flashcards?.length) return topics || [];

  const bySubject = new Map();
  for (const card of flashcards) {
    const list = bySubject.get(card.subjectId);
    if (list) list.push(card);
    else bySubject.set(card.subjectId, [card]);
  }
  const subjById = new Map(subjects.map((s) => [s.id, s]));

  return topics.map((topic) => {
    const pool = bySubject.get(topic.subjectId);
    if (!pool?.length) return topic;
    const { cards } = cardsForTopic(pool, topic, subjById.get(topic.subjectId));
    if (!cards.length) return topic;
    return { ...topic, _cards: deckEvidence(cards, now) };
  });
}

/**
 * How shaky this topic is, 0 (solid) to 4 (nothing sticking) — the same scale
 * `5 - perfAvg` used, so it drops straight into the priority score.
 *
 * Not a straight line from recall, because recall isn't linear in how much
 * trouble you're in: we aim to keep 85% (cardSchedule.RETENTION_NORMAL), so
 * 0.85 is "fine" rather than "15% bad", and by 0.6 a topic is genuinely
 * slipping. The square root puts the bend in the right place — 0.85 lands
 * around 1.5, 0.6 crosses the 2.5 the "Weak" chip uses, 0.2 is near the top.
 */
export function topicWeakness(topic) {
  const ev = topic?._cards;
  if (ev && ev.recall != null) {
    return Math.max(0, Math.min(4, 4 * Math.sqrt(1 - Math.min(1, ev.recall))));
  }
  return 5 - (topic?.perfAvg ?? 3);
}
