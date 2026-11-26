/**
 * Milestones tied to learning outcomes, not time spent (docs/REVISION_PLAN.md,
 * plan M5) — pairs with XP (src/lib/xp.js), which already rewards correct
 * answers and mastery with diminishing returns rather than grind, and with
 * LevelUpCelebration.jsx's existing celebrate-a-crossing pattern, which this
 * follows rather than inventing a second one.
 *
 * A pure function of the student's current totals + what they last saw
 * (the caller persists "seen" — see MilestoneCelebration.jsx — exactly like
 * LevelUpCelebration's own localStorage pattern). Nothing new is written to
 * Firestore/the Pi: this only decides whether to show a celebration.
 */
import { predictGrades, gradeBands } from './predict.js';

// Round numbers worth noticing. Denser early (where the climb from "new" to
// "known" matters most — xp.js's own comment) and sparser later.
export const CARD_THRESHOLDS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
export const TOPIC_THRESHOLDS = [5, 10, 25, 50, 100, 200];

/** Total cards answered correctly, lifetime, across every flashcard session. */
export function lifetimeCardsSecured(flashcardSessions = []) {
  return flashcardSessions.reduce((a, s) => a + (Number(s.got) || 0), 0);
}

/** Topics currently at predict.js's own "mastered" bar (see projectWithMastery). */
export function lifetimeTopicsMastered(topics = []) {
  return topics.filter((t) => !t.archived && (t.reps || 0) > 0 && (t.perfAvg ?? 0) >= 4.5).length;
}

/** The highest threshold `value` has reached, or 0 if none. */
function highestCrossed(thresholds, value) {
  let best = 0;
  for (const t of thresholds) if (value >= t) best = t;
  return best;
}

/** Position in a level's grade table, high → low (0 = top grade). -1 if unknown. */
export function gradeBandIndex(level, grade) {
  return gradeBands(level).findIndex(([, g]) => g === grade);
}

/**
 * @param data   { flashcardSessions, topics, subjects, attempts }
 * @param seen   { cardsThreshold, topicsThreshold, grades: {subjectId: grade} }
 *               — the student's last-acknowledged state, or {} on a first run.
 * @returns {{ milestone: {type, label}|null, nextSeen }}
 *          `milestone` is at most one: a grade moving up a band takes
 *          priority over a round-number crossing, since that's the most
 *          meaningful thing that can happen in this app. `nextSeen` is the
 *          FULL current snapshot regardless of which milestone fired (or
 *          none did) — same simplification LevelUpCelebration makes: any
 *          other simultaneous crossing is acknowledged silently rather than
 *          queued, and would need its own fresh crossing to celebrate again.
 */
export function nextMilestone({ flashcardSessions = [], topics = [], subjects = [], attempts = [] } = {}, seen = {}) {
  const cardsThreshold = highestCrossed(CARD_THRESHOLDS, lifetimeCardsSecured(flashcardSessions));
  const topicsThreshold = highestCrossed(TOPIC_THRESHOLDS, lifetimeTopicsMastered(topics));
  const grades = predictGrades({ subjects, topics, attempts });
  const gradeSnapshot = Object.fromEntries(grades.map((g) => [g.subjectId, g.grade]));

  let milestone = null;
  const seenGrades = seen.grades || {};
  for (const g of grades) {
    const prevGrade = seenGrades[g.subjectId];
    if (!prevGrade) continue; // first time we've ever seen this subject — nothing to compare to
    if (gradeBandIndex(g.level, g.grade) < gradeBandIndex(g.level, prevGrade)) {
      milestone = { type: 'grade', label: `${g.name} up to a predicted ${g.grade}` };
      break;
    }
  }
  if (!milestone && topicsThreshold > (seen.topicsThreshold || 0)) {
    milestone = { type: 'topics', label: `${topicsThreshold} topics mastered` };
  }
  if (!milestone && cardsThreshold > (seen.cardsThreshold || 0)) {
    milestone = { type: 'cards', label: `${cardsThreshold} cards secured` };
  }

  return { milestone, nextSeen: { cardsThreshold, topicsThreshold, grades: gradeSnapshot } };
}
