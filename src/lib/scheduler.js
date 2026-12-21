import dayjs from 'dayjs';
import { addDays, daysBetween, fmt, nextAllowedDay, isDueToday } from './dates.js';
import { unitMatches } from './units.js';
import { stageAllows } from './stage.js';
import { topicWeakness } from './cardEvidence.js';

/**
 * ADAPTIVE EXAM-CRAMMING SCHEDULER
 * --------------------------------
 * SM-2 inspired, but heavily modified for a single student cramming for exams
 * that are only 1–3 months away. Key differences from classic SM-2:
 *
 *   1. EXAM URGENCY    — intervals are compressed as the exam approaches, and a
 *                        topic is never scheduled past its exam date.
 *   2. DIFFICULTY BIAS — harder topics (1–5) get shorter intervals, so weak
 *                        material is seen more often.
 *   3. AGGRESSIVE FAIL — a poor rating (1–2) collapses the interval to same/next
 *                        day instead of SM-2's gentle reset.
 *   4. PERFORMANCE EMA — a running average of past ratings further shortens
 *                        intervals for topics the student keeps getting wrong.
 *
 * Performance rating scale used everywhere: 1 (blank) … 5 (perfect recall).
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Pure runaway guard on the calendar's per-topic projection. Each step is
// forced strictly forward in time, so the forecast horizon is what actually
// ends the chain — this only exists so a model change can never spin here.
const MAX_PROJECTED_REPS = 400;

// Short chip labels for the "why am I seeing this?" reasons on Today.
export const ASSESSMENT_LABELS = {
  class_test: 'Test',
  mock: 'Mock',
  module: 'Module',
  final: 'Exam',
};

export const DEFAULT_TOPIC_SR = {
  ease: 2.3, // starts slightly below SM-2's 2.5 to keep early reps tight
  interval: 0, // days
  reps: 0,
  perfAvg: 3, // exponential moving average of ratings (1–5)
  lastRating: null,
};

/**
 * Compute the new scheduling state for a topic after a review.
 * @param {object} topic   topic doc (needs difficulty, examDate + SR fields)
 * @param {number} rating  1–5 performance rating
 * @param {object} opts    { includeWeekends, today }
 * @returns {object} fields to merge back onto the topic
 */
export function review(topic, rating, opts = {}) {
  const today = dayjs(opts.today || undefined).startOf('day');
  const includeWeekends = opts.includeWeekends !== false;
  const difficulty = clamp(topic.difficulty || 3, 1, 5);

  let ease = topic.ease ?? DEFAULT_TOPIC_SR.ease;
  let interval = topic.interval ?? DEFAULT_TOPIC_SR.interval;
  let reps = topic.reps ?? DEFAULT_TOPIC_SR.reps;
  let perfAvg = topic.perfAvg ?? DEFAULT_TOPIC_SR.perfAvg;

  const q = clamp(rating, 1, 5);

  // --- 1. Update ease factor (SM-2 formula, quality mapped 1..5 -> 0..4) ---
  const quality0to5 = q - 1; // 0..4
  ease = ease + (0.1 - (5 - quality0to5) * (0.08 + (5 - quality0to5) * 0.02));
  ease = clamp(ease, 1.3, 2.8);

  // --- 2. Running performance average (EMA, weight 0.4 on newest) ---
  perfAvg = clamp(perfAvg * 0.6 + q * 0.4, 1, 5);

  // --- 3. Base interval from reps / ease ---
  let base;
  if (q <= 2) {
    // Aggressive fail: collapse and review immediately/next day.
    reps = 0;
    interval = 0;
    base = q === 1 ? 0 : 1;
  } else {
    reps += 1;
    if (reps === 1) base = 1;
    else if (reps === 2) base = 3;
    else base = interval * ease;
    base = Math.max(1, base);
  }

  // --- 4. Difficulty bias: diff 5 -> x0.64, diff 3 -> x1, diff 1 -> x1.36 ---
  base *= 1 - (difficulty - 3) * 0.18;

  // --- 5. Weak-topic bias: prefer the topic's own cards' recall once there's
  // enough of it (plan S2) — the same evidence priorityScore already orders
  // the day by (cardEvidence.js topicWeakness), now feeding the interval
  // itself rather than only deciding what's shown first. Falls back to the
  // just-updated self-rating EMA exactly as before when a topic has no cards
  // or too few have been studied to trust them.
  const weakness = topic?._cards?.recall != null ? topicWeakness(topic) : 5 - perfAvg;
  base *= clamp(0.4 + (5 - weakness) * 0.15, 0.6, 1.0);

  // --- 6. Exam urgency compression (kicks in inside 30 days) ---
  const daysToExam = topic.examDate ? daysBetween(today, topic.examDate) : 60;
  if (daysToExam <= 30) {
    base *= clamp(daysToExam / 30, 0.2, 1); // squeeze hard near the exam
  }

  let finalInterval = clamp(Math.round(base), 0, 365);
  interval = finalInterval;

  // --- 7. Schedule next review, respecting weekends + never past the exam ---
  let next = nextAllowedDay(addDays(today, finalInterval), includeWeekends);
  if (topic.examDate) {
    const examMinus1 = dayjs(topic.examDate).startOf('day').subtract(1, 'day');
    if (next.isAfter(examMinus1)) next = examMinus1.isAfter(today) ? examMinus1 : today;
  }

  return {
    ease: Number(ease.toFixed(3)),
    interval,
    reps,
    perfAvg: Number(perfAvg.toFixed(2)),
    lastRating: q,
    lastReviewed: fmt(today),
    nextReview: fmt(next),
  };
}

/**
 * Initial schedule for a brand-new topic. When a whole subject is seeded at once
 * (dozens of topics), staggering the FIRST review over the next few days — instead
 * of dumping every topic onto day one — makes the plan a real spaced schedule the
 * student can actually keep up with. `spreadIndex` is the topic's position in the
 * batch and `perDay` the daily cap; the first review is offset by
 * floor(spreadIndex / perDay) days, capped at a week, and never on/after the exam.
 * A single manual add (no spreadIndex) stays due today.
 */
export function seedSchedule(topic, opts = {}) {
  const today = dayjs(opts.today || undefined).startOf('day');
  const includeWeekends = opts.includeWeekends !== false;
  const perDay = Math.max(1, opts.perDay || 10);
  const idx = Number.isFinite(opts.spreadIndex) ? opts.spreadIndex : 0;
  const offset = Math.min(Math.floor(idx / perDay), 6); // spread first reviews over ≤7 days

  let first = addDays(today, offset);
  if (topic.examDate) {
    const examMinus1 = dayjs(topic.examDate).startOf('day').subtract(1, 'day');
    if (first.isAfter(examMinus1)) first = examMinus1.isAfter(today) ? examMinus1 : today;
  }
  return {
    ...DEFAULT_TOPIC_SR,
    lastReviewed: null,
    nextReview: fmt(nextAllowedDay(first, includeWeekends)),
  };
}

/**
 * PRIORITY SCORE — used to order the daily queue and to decide which topics
 * make the cut when the day's max-topic limit is exceeded. Higher = revise first.
 */
/**
 * Days of lateness past which being *more* overdue stops adding urgency.
 * Two weeks: long enough that ordinary slippage still orders the queue,
 * short enough that a holiday's worth of backlog doesn't flatten every
 * other signal. See the note in priorityScore (Trello #522).
 */
export const OVERDUE_CAP_DAYS = 14;

export function priorityScore(topic, today = dayjs()) {
  const t = dayjs(today).startOf('day');
  // daysBetween(a, b) is b - a, so this is already days late and positive
  // once the review date has passed. It used to be negated (Trello #522),
  // which made every overdue topic score <= 0 and Math.max(0, ...) then
  // flattened it to nothing — so 'overdue dominates' below has never been
  // true, and a topic 30 days late ranked exactly level with one due today.
  const overdue = topic.nextReview ? daysBetween(topic.nextReview, t) : 0; // days late (>0 when late)
  const difficulty = clamp(topic.difficulty || 3, 1, 5);
  // 0..4, higher = weaker. From the topic's cards when enough have been
  // studied (plan S2), otherwise from the student's own rating — see
  // cardEvidence.js for why the cards get the final say.
  const weakness = topicWeakness(topic);
  // Cards sitting due under a topic are work already owed. Capped low: a big
  // backlog should pull a topic forward, not bury a genuinely overdue one.
  const cardBacklog = clamp((topic._cards?.due || 0) / 5, 0, 4);
  const daysToExam = topic.examDate ? daysBetween(t, topic.examDate) : 999;
  // Trello #522. This was clamp(40 / daysToExam, 0, 12), which could never
  // compete with the overdue term: a topic ten days overdue for a June exam
  // scored 50 against 12 for a topic whose exam was TOMORROW, so the night
  // before a paper the app sent you to revise June material. The curve is
  // steeper and the ceiling far higher, so an imminent exam wins outright and
  // a distant one still barely registers (170 days out scores under 2).
  const examUrgency = daysToExam <= 0 ? 0 : clamp(300 / (daysToExam + 1), 0, 90);
  // Same shape for class tests and mocks, at half the weight: a mock matters
  // more than ordinary overdue work, and less than the real exam.
  // Set by buildTodayQueue via nextAssessmentDate().
  const daysToAssess = topic.assessmentDate ? daysBetween(t, topic.assessmentDate) : 999;
  const assessUrgency = daysToAssess <= 0 ? 0 : clamp(150 / (daysToAssess + 1), 0, 45);

  return (
    // Overdue dominates, but is capped (Trello #522). Uncapped, a student
    // coming back after three weeks off had every topic scoring 100+ purely
    // for being stale, which swamped exam proximity and weakness — so the
    // queue after a holiday was ordered by whatever happened to be scheduled
    // earliest, which is close to arbitrary. Capped, a backlog of equally
    // stale topics ties on this term and is then ordered by what actually
    // distinguishes them: how close the exam is, and how weak the topic is.
    clamp(Math.max(0, overdue), 0, OVERDUE_CAP_DAYS) * 5 +
    weakness * 3 + // weak topics float up
    (difficulty - 3) * 2 + // harder first
    examUrgency + // closer exams first
    assessUrgency + // imminent class tests / mocks pull forward
    cardBacklog // cards already due under this topic
  );
}

/**
 * Human-readable reasons a topic is in the queue, mirroring priorityScore's
 * components — drives the "why am I seeing this?" chips on the Today screen.
 * Returns [{ label, tone }] where tone maps to an MUI palette colour.
 */
export function priorityReasons(topic, today = dayjs()) {
  const t = dayjs(today).startOf('day');
  const reasons = [];

  const overdue = topic.nextReview ? daysBetween(topic.nextReview, t) : 0;
  if (overdue > 0) reasons.push({ label: `Overdue ${overdue}d`, tone: 'error' });
  else if (overdue === 0) reasons.push({ label: 'Due today', tone: 'primary' });

  const due = topic._cards?.due || 0;
  if (due > 0) reasons.push({ label: `${due} card${due === 1 ? '' : 's'} due`, tone: 'primary' });

  // "Weak" now means the cards say so, where they've been studied enough to
  // have an opinion; otherwise it still means the student said so.
  if (topicWeakness(topic) >= 2.5) reasons.push({ label: 'Weak', tone: 'warning' });
  if ((topic.difficulty || 3) >= 4) reasons.push({ label: 'Hard', tone: 'secondary' });

  const daysToExam = topic.examDate ? daysBetween(t, topic.examDate) : null;
  if (daysToExam != null && daysToExam >= 0 && daysToExam <= 21) {
    reasons.push({ label: `Exam ${daysToExam}d`, tone: 'error' });
  }

  const daysToAssess = topic.assessmentDate ? daysBetween(t, topic.assessmentDate) : null;
  if (daysToAssess != null && daysToAssess >= 0 && daysToAssess <= 14) {
    const label = topic.assessmentLabel || 'Test';
    reasons.push({ label: `${label} ${daysToAssess}d`, tone: 'warning' });
  }
  return reasons;
}

/**
 * Soonest upcoming assessment covering a topic, or null.
 * An assessment tagged with a unit only covers that unit's topics; one without
 * a unit is subject-wide and covers everything in the subject.
 */
export function nextAssessmentFor(topic, assessments = [], today = dayjs()) {
  const t = dayjs(today).startOf('day');
  const covering = assessments.filter((a) => {
    if (!a.date || !a.subjectId || a.subjectId !== topic.subjectId) return false;
    if (daysBetween(t, a.date) < 0) return false; // already sat
    if (a.unit && topic.unit) return unitMatches(topic.unit, a.unit);
    return !a.unit; // subject-wide
  });
  if (!covering.length) return null;
  return covering.reduce((soonest, a) =>
    !soonest || dayjs(a.date).isBefore(dayjs(soonest.date)) ? a : soonest, null);
}

/**
 * True once the student has sat the exam for this topic's unit. Their revision
 * shouldn't keep being scheduled for a paper that's already behind them —
 * during study leave that's most of the timetable.
 */
export function unitExamComplete(topic, subjects) {
  if (!topic.unit || !subjects?.length) return false;
  const subj = subjects.find((s) => s.id === topic.subjectId);
  const match = (subj?.units || []).find((u) => unitMatches(topic.unit, u.name));
  return !!match?.examComplete;
}

/**
 * Resolve the effective exam date for a topic: its own, else its parent unit's
 * (matched by `unit` tag), else the subject's.
 *
 * The subject-level fallback was missing, and it mattered everywhere this is
 * called. A topic with no `unit` tag in a subject that HAS an exam date
 * resolved to null, so as far as the scheduler was concerned that topic had no
 * exam at all: no urgency compression as the date approached, no "stop
 * scheduling this" once it passed, and a planner happily projecting revision
 * for a paper already sat.
 */
export function effectiveExamDate(topic, subjects) {
  if (topic.examDate) return topic.examDate;
  if (!subjects?.length) return null;
  const subj = subjects.find((s) => s.id === topic.subjectId);
  if (topic.unit) {
    const match = (subj?.units || []).find((u) => unitMatches(topic.unit, u.name));
    if (match?.examDate) return match.examDate;
  }
  return subj?.examDate || null;
}

/**
 * Spread subjects through a priority-ordered list.
 *
 * Straight priority ordering clusters badly: topics seeded from the same
 * subject share a seed date and difficulty, so they score almost identically
 * and the whole day becomes "do Maths" — usually whichever subject was added
 * first. Round-robin one topic per subject at a time instead. Each subject
 * keeps its internal priority order, and the subject holding the single most
 * urgent topic still leads, so nothing genuinely urgent gets buried — it just
 * stops one subject monopolising the cap.
 */
export function interleaveBySubject(items) {
  const groups = new Map();
  for (const it of items) {
    const key = it.subjectId || '_none';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  if (groups.size < 2) return items;

  const queues = [...groups.values()].sort((a, b) => (b[0]._priority ?? 0) - (a[0]._priority ?? 0));
  const out = [];
  for (let i = 0; out.length < items.length; i++) {
    for (const q of queues) if (i < q.length) out.push(q[i]);
  }
  return out;
}

/**
 * Cap how many of a single subject's due topics can occupy one day's queue.
 *
 * `interleaveBySubject` only rotates through the subjects that made it into
 * `items` — it can't invent representation for a subject once its own due
 * items run out. A subject with a large backlog (added earlier, or just
 * genuinely weaker) then quietly fills every remaining slot after the other
 * subjects' smaller due-piles are exhausted, so the visible queue reads as
 * "one subject" for as many days as that backlog lasts. Capping each subject
 * at a share of maxPerDay (never fewer than 2) pushes the overflow to
 * `deferred` — it stays due and leads tomorrow's queue too — instead of
 * crowding out other subjects that also have something due today.
 */
function capPerSubject(due, maxPerDay, subjectCount) {
  if (subjectCount < 2) return { kept: due, overflow: [] };
  const perSubjectCap = Math.max(2, Math.ceil(maxPerDay / subjectCount));
  const counts = new Map();
  const kept = [];
  const overflow = [];
  for (const item of due) {
    const key = item.subjectId || '_none';
    const count = counts.get(key) || 0;
    if (count < perSubjectCap) {
      kept.push(item);
      counts.set(key, count + 1);
    } else {
      overflow.push(item);
    }
  }
  return { kept, overflow };
}

/**
 * Build TODAY'S queue: every topic due today or overdue, ordered by priority
 * then spread across subjects, capped at maxPerDay. Topics for already-passed
 * exams (or units already sat) are dropped.
 */
export function buildTodayQueue(topics, settings = {}, subjects = [], today = dayjs(),
                                assessments = []) {
  const t = dayjs(today).startOf('day');
  const maxPerDay = settings.maxPerDay || 12;

  const subjById = new Map(subjects.map((s) => [s.id, s]));

  const due = topics
    .filter((tp) => !tp.archived)
    // Second-year work stays out of a first-year student's queue entirely —
    // an A2 topic is not "low priority" for someone sitting AS in June, it is
    // not theirs to revise yet (Trello #190).
    .filter((tp) => stageAllows(tp.unit || tp.name, subjById.get(tp.subjectId)))
    .filter((tp) => !unitExamComplete(tp, subjects))
    .filter((tp) => {
      const ed = effectiveExamDate(tp, subjects);
      return !ed || daysBetween(t, ed) >= 0;
    })
    .filter((tp) => isDueToday(tp.nextReview))
    .map((tp) => {
      const ed = effectiveExamDate(tp, subjects);
      const next = nextAssessmentFor(tp, assessments, t);
      const enriched = {
        ...tp,
        ...(ed && !tp.examDate ? { examDate: ed } : {}),
        ...(next ? { assessmentDate: next.date, assessmentLabel: ASSESSMENT_LABELS[next.kind] } : {}),
      };
      return {
        ...enriched,
        _overdueDays: tp.nextReview ? Math.max(0, daysBetween(tp.nextReview, t)) : 0,
        _priority: priorityScore(enriched, t),
      };
    })
    .sort((a, b) => b._priority - a._priority);

  const subjectCount = new Set(due.map((d) => d.subjectId || '_none')).size;
  const { kept, overflow } = capPerSubject(due, maxPerDay, subjectCount);
  const mixed = interleaveBySubject(kept);

  return {
    queue: mixed.slice(0, maxPerDay),
    deferred: [...overflow, ...mixed.slice(maxPerDay)], // exceeded today's limit or subject cap
    overdueCount: due.filter((d) => d._overdueDays > 0).length,
  };
}

/**
 * Forecast workload for the calendar. Shows each topic's NEXT due date, but
 * **respects the daily limit**: no day gets more than `maxPerDay` topics — any
 * overflow is pushed forward to the next allowed day (skipping weekends if the
 * user excludes them, never scheduled past the exam). Overdue topics pull onto
 * today first. This mirrors how the Today queue actually caps each day, so the
 * calendar no longer piles every topic onto the same day.
 */
export function forecastByDay(topics, fromDate, days = 60, settings = {}, subjects = [],
                              assessments = []) {
  const start = dayjs(fromDate).startOf('day');
  const horizon = start.add(days, 'day');
  const maxPerDay = settings.maxPerDay || 9999;
  const includeWeekends = settings.includeWeekends !== false;

  const byId = new Map(subjects.map((s) => [s.id, s]));

  const active = topics
    .filter((t) => !t.archived && t.nextReview)
    // Same gate as the daily queue, or the calendar would forecast months of
    // A2 revision for a student who is still on AS.
    .filter((t) => stageAllows(t.unit || t.name, byId.get(t.subjectId)))
    .filter((t) => !unitExamComplete(t, subjects))
    .filter((t) => {
      const ed = effectiveExamDate(t, subjects);
      return !ed || daysBetween(start, ed) >= 0;
    });

  // Every review each topic is projected to need across the window — not just
  // the next one. Chaining is what makes this a forecast: reviewing a topic is
  // precisely what schedules the review after it, so a calendar that stops at
  // the first repetition shows a fortnight of work and then an empty month,
  // which is not what the student's spring looks like.
  const events = [];
  for (const t of active) {
    const ed = effectiveExamDate(t, subjects);
    const next = nextAssessmentFor(t, assessments, start);
    const base = {
      ...t,
      ...(ed && !t.examDate ? { examDate: ed } : {}),
      ...(next ? { assessmentDate: next.date, assessmentLabel: ASSESSMENT_LABELS[next.kind] } : {}),
    };
    const examDay = base.examDate ? dayjs(base.examDate).startOf('day') : null;

    // The projection assumes the student turns up and recalls adequately. Their
    // own running average is used where it's better than that, but it is floored
    // at "OK": rolling a weak topic's current perfAvg forward would model them
    // failing it every day until June, which is a threat, not a plan.
    const rating = clamp(Math.max(3, Math.round(base.perfAvg ?? 3)), 1, 5);

    let state = base;
    let day = dayjs(t.nextReview).startOf('day');
    if (day.isBefore(start)) day = start; // overdue -> pull onto today
    for (let rep = 0; rep < MAX_PROJECTED_REPS; rep++) {
      if (day.isAfter(horizon)) break;
      if (examDay && day.isAfter(examDay)) break;
      events.push({
        topic: state, day, estTime: state.estTime || 20,
        priority: priorityScore(state, start),
        // Only the first entry is a real scheduled review; the rest are the
        // model's projection, and the calendar says so.
        projected: rep > 0,
      });
      const after = review({ ...state, nextReview: fmt(day) }, rating,
        { includeWeekends, today: day });
      state = { ...state, ...after };
      let nd = dayjs(after.nextReview).startOf('day');
      // The model can return "again today" for a hard or shaky topic. On a
      // calendar with one cell per day that means the next day — the topic is
      // already on today's. Forcing progress also makes the loop unable to spin.
      if (!nd.isAfter(day)) nd = nextAllowedDay(day.add(1, 'day'), includeWeekends);
      day = nd;
    }
  }

  events.sort((a, b) => a.day.valueOf() - b.day.valueOf() || b.priority - a.priority);

  // Place chronologically, honouring the daily cap. A bumped review nudges the
  // day it lands on but not the chain that produced it — the chain is a model,
  // and re-deriving it from every bump would be false precision.
  const map = {};
  const counts = {};
  for (const ev of events) {
    let day = nextAllowedDay(ev.day, includeWeekends);
    const examDay = ev.topic.examDate ? dayjs(ev.topic.examDate).startOf('day') : null;
    let guard = 0;
    while ((counts[day.format('YYYY-MM-DD')] || 0) >= maxPerDay && guard < 400) {
      const next = nextAllowedDay(day.add(1, 'day'), includeWeekends);
      if (examDay && next.isAfter(examDay)) break; // keep it on/by exam day
      day = next;
      guard += 1;
    }
    if (day.isAfter(horizon)) continue;
    const key = day.format('YYYY-MM-DD');
    (map[key] = map[key] || []).push({ topic: ev.topic, estTime: ev.estTime, projected: ev.projected });
    counts[key] = (counts[key] || 0) + 1;
  }
  return map;
}
