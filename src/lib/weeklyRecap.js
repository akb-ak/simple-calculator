/**
 * Weekly recap (docs/REVISION_PLAN.md, plan M6): "34 cards secured, 88%
 * recall, Biology up to a predicted B" — progress in the terms students
 * actually think about, not reviews-per-day.
 *
 * Deliberately scoped to what's honestly computable from existing data,
 * with nothing new persisted: cards secured and topics at mastery are
 * read straight from this week's activity; the subject line reuses
 * predict.js's own trend ('up'/'flat'/'down', from recent vs older exam
 * attempts) rather than inventing a week-over-week grade snapshot that
 * would need its own new storage and could drift from the number
 * PredictedGrades.jsx already shows on screen.
 */
import dayjs from 'dayjs';
import { predictGrades } from './predict.js';

const WEEK_DAYS = 7;
const MASTERY_PERF_AVG = 4.5; // perfAvg is 1..5; predict.js's own "mastered" bar (see projectWithMastery)

/** YYYY-MM-DD date strings for the last `days` days, including today. */
function recentDates(days, now) {
  const today = dayjs(now).startOf('day');
  const out = new Set();
  for (let i = 0; i < days; i++) out.add(today.subtract(i, 'day').format('YYYY-MM-DD'));
  return out;
}

/**
 * @returns {{
 *   cardsSecured: number,
 *   topicsAtMastery: number,
 *   subjects: Array,        // predictGrades() output, strongest first
 *   headlineSubject: object|null,  // the first subject trending up, if any
 * }}
 */
export function computeWeeklyRecap({
  flashcardSessions = [], subjects = [], topics = [], attempts = [], now = new Date(),
} = {}) {
  const week = recentDates(WEEK_DAYS, now);

  const cardsSecured = flashcardSessions.reduce(
    (a, s) => a + (week.has(s?.date) ? (Number(s.got) || 0) : 0), 0);

  const topicsAtMastery = topics.filter(
    (t) => !t.archived && (t.reps || 0) > 0 && (t.perfAvg ?? 0) >= MASTERY_PERF_AVG).length;

  const subjectRows = predictGrades({ subjects, topics, attempts });
  const headlineSubject = subjectRows.find((s) => s.trend === 'up') || null;

  return { cardsSecured, topicsAtMastery, subjects: subjectRows, headlineSubject };
}
