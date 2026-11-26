/**
 * When each card comes back (docs/REVISION_PLAN.md, S1 and S3).
 *
 * Cards used to carry a Leitner box 1-5 and nothing else. A box has no date
 * attached, so "mastered" and "shaky" were only an ordering: a card in box 5
 * could reappear the moment a student opened the deck, and one in box 2 could
 * go unseen for months. Every card now has a due date from FSRS, the
 * open-source scheduler that beats SM-2's recall predictions for 99.6% of
 * users in the public benchmark of ~350M reviews.
 *
 * Two things this keeps from the old world:
 *  • `box` is still written, because XP and the flashcard screens read it.
 *    It follows the schedule rather than leading it.
 *  • Every card that has never been reviewed is simply due.
 *
 * Exam-aware (S3): the closer a unit's exam, the higher the target retention,
 * so revision tightens as the exam approaches instead of drifting on the same
 * intervals. That is the spacing research applied honestly: the right gap
 * depends on when the test is.
 */
import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';

const DAY_MS = 86_400_000;

// Aim to remember this much of what's been learnt. Higher means shorter gaps
// and more reviews, which is what you want with an exam in a fortnight and
// not what you want in October.
export const RETENTION_NORMAL = 0.85;
export const RETENTION_EXAM_SOON = 0.92;
export const EXAM_SOON_DAYS = 21;

/** Target retention for a card's subject, given how close its exam is. */
export function targetRetention(daysToExam) {
  if (daysToExam == null || !Number.isFinite(daysToExam)) return RETENTION_NORMAL;
  if (daysToExam < 0) return RETENTION_NORMAL;         // already sat
  if (daysToExam <= EXAM_SOON_DAYS) return RETENTION_EXAM_SOON;
  return RETENTION_NORMAL;
}

/**
 * Days until this subject's next exam, from the subject's own date or the
 * soonest of its units'. Null when nothing is dated, which is most of the year
 * for most students.
 */
export function daysToSubjectExam(subject, now = Date.now()) {
  const dates = [subject?.examDate, ...(subject?.units || []).map((u) => u.examDate)]
    .filter(Boolean)
    .map((d) => new Date(`${d}T23:59:59`).getTime())
    .filter((t) => Number.isFinite(t) && t >= now);
  if (!dates.length) return null;
  return (Math.min(...dates) - now) / DAY_MS;
}

const schedulerFor = (retention) => fsrs({ request_retention: retention });

/**
 * The FSRS view of a stored card. Cards from before this existed have only a
 * Leitner box and a lastSeen, so treat the box as a rough head start rather
 * than throwing that history away: box 1 is new, box 5 is a well-known card.
 */
const BOX_STABILITY_DAYS = [0, 0, 1, 3, 8, 21];

export function toFsrsCard(card, now = new Date()) {
  if (card?.fsrs?.due) {
    return {
      ...card.fsrs,
      due: new Date(card.fsrs.due),
      last_review: card.fsrs.last_review ? new Date(card.fsrs.last_review) : undefined,
    };
  }
  const empty = createEmptyCard(now);
  const box = Math.min(5, Math.max(1, card?.box || 1));
  const seen = Number(card?.lastSeen) || 0;
  if (box <= 1 || !seen) return empty;
  return {
    ...empty,
    state: State.Review,
    stability: BOX_STABILITY_DAYS[box],
    difficulty: 5,
    reps: box - 1,
    last_review: new Date(seen),
    due: new Date(seen + BOX_STABILITY_DAYS[box] * DAY_MS),
  };
}

/**
 * Grade a card. `correct` is the answer every study mode already gives us;
 * a wrong answer is Again, a right one Good by default. `rating` lets a mode
 * that can tell Hard/Easy apart (so far: flip) say so instead — only
 * meaningful when correct is true, since a wrong answer is always Again
 * regardless. XP, streaks and box all still key off `correct` alone: Hard
 * and Easy are both a successful recall, just scheduled differently.
 * Returns the fields to persist, including the box the rest of the app reads.
 */
export function reviewCard(card, correct, { now = new Date(), daysToExam = null, rating = null } = {}) {
  const scheduler = schedulerFor(targetRetention(daysToExam));
  const grade = !correct ? Rating.Again : (rating || Rating.Good);
  const next = scheduler.next(toFsrsCard(card, now), now, grade).card;
  return {
    fsrs: {
      due: next.due.toISOString(),
      stability: next.stability,
      difficulty: next.difficulty,
      state: next.state,
      reps: next.reps,
      lapses: next.lapses,
      learning_steps: next.learning_steps,
      elapsed_days: next.elapsed_days,
      scheduled_days: next.scheduled_days,
      last_review: (next.last_review || now).toISOString(),
    },
    // Kept in step for XP and the existing screens: a wrong answer resets,
    // a right one moves up, exactly as before.
    box: correct ? Math.min(5, (card.box || 1) + 1) : 1,
    lastSeen: now.getTime(),
  };
}

/**
 * When is this card next due? Never-reviewed cards are due now. A card from
 * before FSRS has no due date of its own, so it gets the one its Leitner box
 * implies, the same head start toFsrsCard() gives it. Without this, every
 * existing card in every account would have looked due the day this shipped.
 */
export function dueAt(card) {
  if (card?.fsrs?.due) return new Date(card.fsrs.due).getTime();
  const seen = Number(card?.lastSeen) || 0;
  const box = Math.min(5, Math.max(1, card?.box || 1));
  if (!seen || box <= 1) return 0;
  return seen + BOX_STABILITY_DAYS[box] * DAY_MS;
}

export const isDue = (card, now = Date.now()) => dueAt(card) <= now;

/**
 * How likely the student still remembers this, 0-1. Used for ordering when
 * nothing is due: the shakiest card is the one worth the next minute.
 */
export function recallProbability(card, now = Date.now()) {
  const stability = card?.fsrs?.stability;
  const last = card?.fsrs?.last_review ? new Date(card.fsrs.last_review).getTime() : Number(card?.lastSeen) || 0;
  if (!stability || !last) return 0;              // never studied: nothing to recall
  const days = Math.max(0, (now - last) / DAY_MS);
  return (1 + (19 / 81) * (days / stability)) ** -0.5;  // FSRS forgetting curve
}

/**
 * Study order: everything due first, most overdue leading, then cards never
 * seen, then the rest by how shaky they are. Replaces "lowest box first",
 * which had no sense of time at all.
 */
export function sortForStudy(cards, now = Date.now()) {
  const rank = (c) => {
    if (!c?.fsrs?.due && !c?.lastSeen) return 1;   // brand new: after due work
    return isDue(c, now) ? 0 : 2;
  };
  return [...cards].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return dueAt(a) - dueAt(b);       // most overdue first
    if (ra === 2) return recallProbability(a, now) - recallProbability(b, now);
    return (a.box || 1) - (b.box || 1);
  });
}

/** Has this card never been studied? */
const isNew = (card) => !card?.fsrs?.due && !card?.lastSeen;

/** Cards ready for review right now (new cards included). */
export const dueNow = (cards, now = Date.now()) =>
  cards.filter((c) => isDue(c, now) || isNew(c));

/**
 * How many never-seen cards a student is offered from one subject at a time.
 *
 * Spaced repetition fails in exactly one way: the student meets 200 new cards
 * on a Sunday, every one of them comes back over the next fortnight, the pile
 * outgrows the time they have, and they stop opening the app. A subject with
 * 400 unstudied cards saying "Review 400 due" is that failure written on the
 * button (plan S4).
 */
export const NEW_CARDS_PER_SESSION = 20;

/**
 * The deck to actually put in front of someone: everything whose due date has
 * come round, then new cards up to the cap, in study order.
 *
 * Reviews are never capped. A card already learnt and now due is a promise the
 * schedule made, and dropping it is how knowledge quietly rots; it's new cards
 * that are optional today.
 */
export function studyQueue(cards, { now = Date.now(), newLimit = NEW_CARDS_PER_SESSION } = {}) {
  const ordered = sortForStudy(cards || [], now);
  const reviews = ordered.filter((c) => !isNew(c) && isDue(c, now));
  const fresh = ordered.filter(isNew).slice(0, Math.max(0, newLimit));
  return [...reviews, ...fresh];
}
