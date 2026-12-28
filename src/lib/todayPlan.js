/**
 * THE PLAN. One computation, one answer.
 *
 * Today and the smart mix used to disagree about what you should do. Today ran
 * buildTodayQueue plus the marks engine and showed a list of topics; "Start
 * today" ran buildSmartMix off a different queue and produced a different list
 * in a different order, with homework in a third list below both. Three
 * rankings, three sets of numbers, one student — who reasonably concluded the
 * app had no idea what it wanted them to do.
 *
 * There is now exactly one plan, built here, and everything renders it:
 *
 *   due topics (spaced repetition, exam/assessment aware)
 *     + grade-impact topics the marks engine surfaces
 *     → buildSmartMix, which weaves in flashcard bursts, a past-paper question
 *       and any homework due inside three days, and time-boxes the result
 *     → an ordered list of runnable steps
 *
 * Today shows those steps. Pressing start runs those steps. They cannot drift,
 * because there is no second copy to drift from.
 */
import { useMemo } from 'react';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { buildTodayQueue, priorityReasons } from './scheduler.js';
import { activeTopics } from './topicSelection.js';
import { attachCardEvidence } from './cardEvidence.js';
import { rankByMarks } from './marksEngine.js';
import { buildSmartMix } from './smartMix.js';

/** Session lengths offered on Today. */
export const SESSION_LENGTHS = [15, 25, 45, 60];

// How many grade-impact topics may top up the plan when spaced repetition alone
// hasn't filled the session. They come after everything genuinely due.
const FOCUS_EXTRAS = 4;

export function useTodayPlan(targetMinutes) {
  const {
    topics: allTopics, subjects, flashcards, questions, settings,
    assessments, tasks, attempts, reviews,
  } = useData();

  // Only what the student says they're actually studying (Trello #524).
  // Filtered once, here, so everything downstream — the queue, the marks
  // engine, the reasons chips — works from the same list. Filtering in the
  // individual consumers instead is how a topic ends up skipped in the plan
  // but still counted in "topics left", which is worse than not having the
  // feature.
  const topics = useMemo(() => activeTopics(allTopics), [allTopics]);

  const minutes = targetMinutes || settings.dailyGoalMinutes || 25;

  const doneToday = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    return new Set(reviews.filter((r) => r.date === today).map((r) => r.topicId));
  }, [reviews]);

  // What the student's cards say about each topic, so the day is ordered by
  // what they can actually recall rather than by what they told us in a
  // dialog (plan S2). Rides along on the topic, so everything downstream —
  // the queue, the reasons chips, the smart mix — sees the same evidence.
  const gradedTopics = useMemo(
    () => attachCardEvidence(topics, flashcards, subjects),
    [topics, flashcards, subjects]);

  // Assessments MUST flow in: without them a class test on Thursday scores the
  // same as nothing at all.
  const { queue, overdueCount } = useMemo(
    () => buildTodayQueue(gradedTopics, settings, subjects, dayjs(), assessments),
    [gradedTopics, settings, subjects, assessments]);

  const pending = useMemo(
    () => queue.filter((t) => !doneToday.has(t.id)), [queue, doneToday]);

  const marksRows = useMemo(
    () => rankByMarks({ topics, subjects, attempts, limit: 8, perSubjectCap: 2 }),
    [topics, subjects, attempts]);

  // The single revision queue the whole plan is built from. Reasons ride along
  // on each topic so the rendered step can explain why it's there.
  const planQueue = useMemo(() => {
    const due = pending.map((t) => ({ ...t, _reasons: priorityReasons(t) }));
    const seen = new Set(pending.map((t) => t.id));
    const extras = marksRows
      .filter((r) => !seen.has(r.topic.id) && !doneToday.has(r.topic.id))
      .slice(0, FOCUS_EXTRAS)
      .map((r) => ({
        ...r.topic,
        _reasons: [{ label: 'Grade impact', tone: 'info' }, ...r.reasons],
      }));
    return [...due, ...extras];
  }, [pending, marksRows, doneToday]);

  const { steps, estMinutes } = useMemo(
    () => buildSmartMix({
      queue: planQueue, subjects, flashcards, questions,
      assessments, tasks, attempts, topics: allTopics, targetMinutes: minutes,
    }),
    [planQueue, subjects, flashcards, questions, assessments, tasks, attempts, allTopics, minutes]);

  return {
    steps, estMinutes, minutes,
    queue, pending, doneToday, overdueCount,
    total: queue.length,
    completed: queue.length - pending.length,
  };
}
