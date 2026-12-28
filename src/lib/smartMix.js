/**
 * SMART MIX — assemble one interleaved, time-boxed study session from everything
 * the student should do today: due spaced-repetition topics, weak-area flashcard
 * bursts, and past-paper questions. Reduces "what do I even do now?" to one button.
 * (Roadmap #15.)
 *
 * Three principles govern the ordering:
 *
 *   1. HARD DEADLINES LEAD — homework/coursework that is overdue or due within
 *      a few days opens the session before any revision. The school set it and
 *      will collect it; no amount of spaced repetition makes a missing essay
 *      acceptable. Each task step links to the School page where it's ticked
 *      off.
 *   2. SCHOOL LIFE FIRST — a class test on Thursday beats a June exam. Every
 *      revision pool is ranked by the subject's soonest upcoming assessment
 *      (class test / mock / module, from the School page) or exam date, so
 *      whatever is closest on the calendar leads. Steps for anything within a
 *      fortnight carry a "Test 3d" style tag so the student can see WHY it's
 *      first.
 *   3. WOVEN, NOT STACKED — modes alternate step by step (review / cards /
 *      review / question) and consecutive steps avoid repeating a subject where
 *      the pools allow it. Exception: a subject whose test/exam is ≤3 days away
 *      is exempt from the variety skip — imminent assessments outrank variety.
 *
 * Pure function so it's unit-testable and deterministic. Returns an ordered list
 * of steps.
 *
 * A step is a JOB, NOT A LINK. Each one carries the exact material it will run
 * — the card ids, the question id, the topic id — resolved here, at plan time.
 * The session runner (/session) then executes it directly: no deck picker, no
 * unit filter, no paper list, no mode menu. "Click the button and revise" only
 * holds if the plan already decided everything the student would otherwise be
 * asked. `to` is kept purely as a deep link for anyone who leaves the runner.
 */
import dayjs from 'dayjs';
import { daysBetween } from './dates.js';
import { ASSESSMENT_LABELS } from './scheduler.js';
import { cardApplies, cardsForTopic, weakestFirst } from './topicCards.js';
import { filterCardsByTopic, skippedTopicNames } from './topicSelection.js';
import { cleanTopicLabel } from './units.js';

// A subject with a test/exam this close always leads, variety be damned.
const CRITICAL_DAYS = 3;
// Tag steps with "Test Nd" / "Exam Nd" when the date is within this window.
const TAG_DAYS = 14;
// Homework/coursework due within this many days (or overdue) joins the session.
const TASK_WINDOW_DAYS = 3;
// A task with a big estimate opens earlier than TASK_WINDOW_DAYS so no single
// day's slice has to exceed this many minutes (plan: Trello #511).
const TASK_DAILY_CAP_MINUTES = 40;
// Cards in one flashcard burst — long enough to be worth starting, short enough
// to stay a burst rather than becoming the whole session.
const BURST_CARDS = 10;

/**
 * Round-robin a priority-ordered card list across topics, each topic keeping
 * its own internal order. Interleaved maths practice scored 61% vs 38% for
 * blocked practice a month later (Rohrer et al., 2020) — the opposite of what
 * a pure due-date sort gives you, since cards studied together are usually
 * due together (plan S6).
 */
function interleaveByTopic(cards) {
  const byTopic = new Map();
  for (const c of cards) {
    const key = c.topic || c.unit || '';
    if (!byTopic.has(key)) byTopic.set(key, []);
    byTopic.get(key).push(c);
  }
  const groups = [...byTopic.values()];
  const out = [];
  for (let i = 0; out.length < cards.length; i++) {
    for (const g of groups) if (g[i]) out.push(g[i]);
  }
  return out;
}

export function buildSmartMix({
  queue = [], subjects = [], flashcards = [], questions = [], assessments = [],
  tasks = [], attempts = [], topics = [], targetMinutes = 25, today,
} = {}) {
  const t = dayjs(today || undefined).startOf('day');
  const subjById = Object.fromEntries(subjects.map((s) => [s.id, s]));

  // ── Per-subject urgency: soonest upcoming assessment OR exam date ─────────
  // A unit-tagged class test still means "study that subject", so unit scoping
  // is deliberately ignored at this level — buildTodayQueue already handles the
  // per-topic version via assessUrgency.
  const urgency = new Map(); // sid -> { days, label }
  for (const s of subjects) {
    let best = null;
    const consider = (dateStr, label) => {
      if (!dateStr) return;
      const days = daysBetween(t, dateStr);
      if (days >= 0 && (!best || days < best.days)) best = { days, label };
    };
    consider(s.examDate, 'Exam');
    for (const u of s.units || []) consider(u.examDate, 'Exam');
    for (const a of assessments) {
      if (a.subjectId === s.id) consider(a.date, ASSESSMENT_LABELS[a.kind] || 'Test');
    }
    if (best) urgency.set(s.id, best);
  }
  const urgencyDays = (sid) => urgency.get(sid)?.days ?? Infinity;
  const urgencyTag = (sid) => {
    const u = urgency.get(sid);
    return u && u.days <= TAG_DAYS ? ` · ${u.label} ${u.days}d` : '';
  };

  // ── Hard deadlines: open homework/coursework due soon (or overdue) ─────────
  // These open the session ahead of the revision weave, most urgent first.
  // Without an estimate, 10 minutes is a nominal pointer, not a promise — an
  // essay takes what it takes — but it keeps the session estimate from
  // pretending tasks are free. With one (Trello #511), split it evenly across
  // the window it's open for, rather than showing the same guess every day.
  // The window (`windowDays + 1` days, today included) is picked wide enough
  // that the even split stays at or under TASK_DAILY_CAP_MINUTES; it has to be
  // the SAME window on every day the task is shown; a run that recomputes it
  // from that day's own `days-to-due` (as this once did, Trello #518) makes
  // the slice grow every day and land as the whole, uncapped estimate on the
  // day it's due — exactly what the cap exists to prevent.
  const taskPool = tasks
    .filter((k) => !k.complete && k.dueDate)
    .map((k) => {
      const windowDays = k.estimatedMinutes
        ? Math.max(TASK_WINDOW_DAYS, Math.ceil(k.estimatedMinutes / TASK_DAILY_CAP_MINUTES) - 1)
        : TASK_WINDOW_DAYS;
      return { k, days: daysBetween(t, k.dueDate), windowDays };
    })
    .filter(({ days, windowDays }) => days <= windowDays)
    .sort((a, b) => a.days - b.days)
    .map(({ k, days, windowDays }) => ({
      id: `task-${k.id}`, type: 'task', title: k.title,
      sub: [
        subjById[k.subjectId]?.name,
        days < 0 ? `Overdue ${-days}d` : days === 0 ? 'Due today' : `Due ${days}d`,
      ].filter(Boolean).join(' · '),
      minutes: k.estimatedMinutes ? Math.ceil(k.estimatedMinutes / (windowDays + 1)) : 10,
      to: '/timetable', subjectId: k.subjectId,
      taskId: k.id,
    }));

  // ── One pool per study mode ────────────────────────────────────────────────
  // Due SR topics: buildTodayQueue has already priority-ordered these (with
  // assessment urgency baked into the score when the caller passes assessments
  // through) and interleaved them by subject — keep its order.
  // Each review step also carries the cards the runner will drill first, picked
  // with the topic → unit widening the topic hub uses, so the student is never
  // asked "which deck?" on the way in. NOT the last rung, the whole subject:
  // the topic hub labels that fallback, but a review step doesn't, so a review
  // of "Algebra and functions" silently drilled A2 Mechanics cards (Trello
  // #199). With nothing topic- or unit-specific the step goes straight to the
  // recall rating instead.
  const reviewPool = queue.map((tp) => {
    const { cards: found, scope } = cardsForTopic(flashcards, tp, subjById[tp.subjectId]);
    const cards = scope === 'subject' ? [] : found;
    return {
      id: `rev-${tp.id}`, type: 'review', title: cleanTopicLabel(tp.name),
      sub: `${subjById[tp.subjectId]?.name || 'Topic'}${tp.unit ? ` · ${tp.unit}` : ''}${urgencyTag(tp.subjectId)}`,
      minutes: Math.min(8, Math.max(4, tp.estTime || 6)),
      to: `/topic/${tp.id}`, subjectId: tp.subjectId,
      topicId: tp.id,
      cardIds: weakestFirst(cards).slice(0, BURST_CARDS).map((c) => c.id),
      // Why this topic made the plan ("Overdue 3d", "Grade impact", …), carried
      // through from the caller so the rendered step can explain itself.
      reasons: tp._reasons || [],
    };
  });

  // Flashcard bursts: subjects with the nearest test/exam first, then weakest
  // (lowest average Leitner box) so shaky material still floats up among
  // subjects with nothing imminent. The burst itself is the shakiest cards in
  // that subject — chosen here, not left to a picker.
  // Topics the student has marked as not currently studied (Trello #524) are
  // dropped here too — SubjectHub already does this for its own card lists,
  // but Today's plan is the app's main daily entry point, and a student who
  // skipped a topic specifically to stop seeing it should not get it anyway
  // via the burst.
  const subjectCards = new Map(
    subjects.map((s) => {
      const cards = flashcards.filter((c) => c.subjectId === s.id && cardApplies(c, s));
      return [s.id, filterCardsByTopic(cards, skippedTopicNames(topics, s.id))];
    }));
  const avgBox = (sid) => {
    const cs = subjectCards.get(sid) || [];
    if (!cs.length) return Infinity;
    return cs.reduce((a, c) => a + (c.box || 1), 0) / cs.length;
  };
  const cardPool = subjects
    .filter((s) => (subjectCards.get(s.id) || []).length > 0)
    .sort((a, b) => urgencyDays(a.id) - urgencyDays(b.id) || avgBox(a.id) - avgBox(b.id))
    .map((s) => {
      // Due-priority order alone tends to come out blocked by topic — cards
      // last studied together are usually due together. Interleaving across
      // topics before the slice is what the randomised maths trial actually
      // tested (plan S6): round-robin preserves each topic's own
      // weakest-first order, it just stops one topic's run of due cards from
      // eating the whole burst.
      const picked = interleaveByTopic(weakestFirst(subjectCards.get(s.id))).slice(0, BURST_CARDS);
      return {
        id: `fc-${s.id}`, type: 'flashcards',
        title: `${picked.length} flashcard${picked.length === 1 ? '' : 's'}`,
        // 7, not 5: since plan L1 these bursts ask the student to type or pick
        // an answer rather than flip a card and self-mark, which is the point,
        // but it is slower. The session estimate should say so.
        sub: `${s.name}${urgencyTag(s.id)}`, minutes: 7,
        to: `/subject/${s.id}?tab=cards`, subjectId: s.id,
        cardIds: picked.map((c) => c.id),
      };
    });

  // Past-paper questions: nearest test/exam first (an imminent mock is exactly
  // when past-paper practice earns the most marks). One concrete question is
  // named per step — least attempted, then worst scoring — so the step opens
  // straight into it instead of a list of papers to choose between.
  const qStats = new Map();
  for (const a of attempts) {
    const s = qStats.get(a.questionId) || { n: 0, sumPct: 0 };
    s.n += 1; s.sumPct += a.pct || 0;
    qStats.set(a.questionId, s);
  }
  const leastPractised = (a, b) => {
    const sa = qStats.get(a.id) || { n: 0, sumPct: 0 };
    const sb = qStats.get(b.id) || { n: 0, sumPct: 0 };
    if (sa.n !== sb.n) return sa.n - sb.n;
    return (sa.n ? sa.sumPct / sa.n : 0) - (sb.n ? sb.sumPct / sb.n : 0);
  };
  const questionPool = subjects
    .map((s) => ({ s, qs: questions.filter((q) => q.subjectId === s.id) }))
    .filter(({ qs }) => qs.length > 0)
    .sort((a, b) => urgencyDays(a.s.id) - urgencyDays(b.s.id))
    .map(({ s, qs }) => {
      const q = [...qs].sort(leastPractised)[0];
      return {
        id: `q-${s.id}`, type: 'question',
        // The question's own short title says what the step is; a bare
        // "Question 1" on the Today list said nothing (Trello #209).
        title: q.title || (q.n ? `Question ${q.n}` : '1 exam question'),
        sub: `${s.name}${q.paperLabel ? ` · ${q.paperLabel}` : ''}${urgencyTag(s.id)}`,
        minutes: 8,
        to: `/subject/${s.id}?tab=papers`, subjectId: s.id,
        questionId: q.id,
      };
    });

  // ── Weave the modes together ───────────────────────────────────────────────
  const pools = { review: reviewPool, flashcards: cardPool, question: questionPool };
  // Reviews stay the backbone (every other slot), with a card burst or an exam
  // question threaded between them.
  const PATTERN = ['review', 'flashcards', 'review', 'question'];

  // Now that steps name their cards outright, two steps can name the SAME card
  // — a topic whose scope widened to the whole subject drills the same deck a
  // burst of that subject's weakest cards would. Claim ids as steps are taken so
  // no card appears twice in one session. A review step stripped bare still
  // stands (its recall rating is the point); an empty burst is dropped.
  const claimed = new Set();
  const claim = (step) => {
    if (!step?.cardIds) return step;
    const fresh = step.cardIds.filter((id) => !claimed.has(id));
    if (step.type === 'flashcards' && !fresh.length) return null;
    for (const id of fresh) claimed.add(id);
    return step.type === 'flashcards'
      ? { ...step, cardIds: fresh, title: `${fresh.length} flashcard${fresh.length === 1 ? '' : 's'}` }
      : { ...step, cardIds: fresh };
  };

  // Pull the next step of a given mode, preferring one whose subject differs
  // from the previous step. Two exceptions: an imminent (≤CRITICAL_DAYS)
  // subject at the head of the pool is never skipped for variety, and the skip
  // never reaches past a critical entry to a non-critical one.
  const take = (mode, prev) => {
    const pool = pools[mode];
    while (pool.length) {
      let idx = 0;
      if (prev && urgencyDays(pool[0].subjectId) > CRITICAL_DAYS) {
        const alt = pool.findIndex((s) => s.subjectId !== prev.subjectId);
        if (alt !== -1) idx = alt;
      }
      const step = claim(pool.splice(idx, 1)[0]);
      if (step) return step;
    }
    return null;
  };

  const steps = [];
  let used = 0;

  // Deadlines first: homework due tomorrow outranks every kind of revision.
  // The budget still applies (a long backlog of coursework will crowd revision
  // out — correctly: do your homework), but the first step always fits so a
  // short session never comes back empty.
  for (const step of taskPool) {
    if (steps.length && used + step.minutes > targetMinutes) break;
    steps.push(step);
    used += step.minutes;
  }

  for (let i = 0; used < targetMinutes; i++) {
    const prev = steps[steps.length - 1];
    // Preferred mode for this slot, else whatever is left — so an empty pool
    // (no flashcards yet, no papers imported) just yields to the others rather
    // than stalling the weave.
    let step = take(PATTERN[i % PATTERN.length], prev);
    if (!step) {
      for (const mode of ['review', 'flashcards', 'question']) {
        step = take(mode, prev);
        if (step) break;
      }
    }
    if (!step) break;                                       // every pool drained
    if (steps.length && used + step.minutes > targetMinutes) break; // over budget
    steps.push(step);
    used += step.minutes;
  }

  return { steps, estMinutes: steps.reduce((a, s) => a + s.minutes, 0) };
}
