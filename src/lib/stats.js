import dayjs from 'dayjs';

// ── streak freezes ───────────────────────────────────────────────────────────
// A streak is powerful because losing it hurts, but an all-or-nothing streak
// is also the single biggest quit moment: miss one day to illness or a family
// thing, watch 40 days go to zero, and there is no reason to come back.
//
// Modelled on Duolingo's own tested design (docs/REVISION_PLAN.md, M1): a
// student HOLDS up to FREEZE_MAX freezes, STARTS with FREEZE_START of them,
// spends one per missed day, and earns one back for every FREEZE_EVERY days
// studied. Duolingo found two beat one, three were no better, and handing new
// streaks two at the start kept more people. We used to make students earn the
// first one over a week, so a new streak had no safety net at all.
//
// Still a pure function of history (like XP): replaying the days is the model,
// so there's nothing stored to migrate or drift out of sync.
export const FREEZE_START = 2;
export const FREEZE_MAX = 2;
export const FREEZE_EVERY = 7;

// A day only counts for the streak if real revision happened (M2). Opening a
// deck and flipping two cards used to count. Topic reviews, marked exam
// questions and practice sessions count as they are; flashcards need this
// many cards across the day.
export const MIN_CARDS_FOR_STUDY_DAY = 10;

/** Days whose flashcard sessions add up to at least MIN_CARDS_FOR_STUDY_DAY cards. */
export function flashcardStudyDays(flashcardSessions = [], min = MIN_CARDS_FOR_STUDY_DAY) {
  const perDay = new Map();
  for (const s of flashcardSessions) {
    if (!s?.date) continue;
    perDay.set(s.date, (perDay.get(s.date) || 0) + (Number(s.total) || 0));
  }
  return [...perDay].filter(([, n]) => n >= min).map(([d]) => d);
}

/** Cards reviewed on a day, towards MIN_CARDS_FOR_STUDY_DAY. */
export function cardsOn(day, flashcardSessions = []) {
  const d = day || dayjs().format('YYYY-MM-DD');
  return flashcardSessions.reduce((a, s) => a + (s?.date === d ? (Number(s.total) || 0) : 0), 0);
}

/**
 * Consecutive-day study streak from any number of activity sources. A "study
 * day" is any day that appears in one of the passed date arrays (strings in
 * 'YYYY-MM-DD'). The streak counts back from today (or yesterday, so a fresh
 * morning before studying doesn't reset it), bridging missed days with the
 * freezes the student held at the time.
 *
 * Frozen days are NOT counted as study days: a freeze protects the streak, it
 * doesn't inflate it.
 *
 * An optional trailing options object (detected by Array.isArray() being
 * false on the last argument, so the existing ...dateArrays spread at every
 * call site is untouched) can carry `doubleDays`: days whose activity was at
 * least double the usual minimum (M3, streak repair). A single missed day
 * that the freeze bank can't cover is still bridged, with no freeze spent,
 * if the day studying resumed was one of these — losing a long streak to one
 * bad day is the thing that makes people quit, and a freeze already spent
 * earlier in the same streak shouldn't be the difference between keeping it
 * and not. A two-day gap, or a double session that isn't the very next day,
 * still isn't bridgeable: repair only ever covers exactly the one day.
 *
 * The same options object can carry `restDays` (M7): weekday numbers
 * (0=Sunday..6=Saturday, dayjs's `.day()`) the student has chosen never to
 * study on — "I never study on Sundays" shouldn't read as a missed day every
 * single week. A rest day is skipped over entirely rather than bridged like
 * a freeze: it costs nothing, is never capped at FREEZE_MAX, and — like a
 * frozen day — is never itself counted as a study day, so an all-rest-day
 * week still isn't a streak. The exemption is per-day only: it doesn't widen
 * a neighbouring real miss, which still spends a freeze (or ends the streak)
 * exactly as it would with no rest days chosen at all.
 *
 * `examDates` (M7's other half) is the same exemption, but for specific
 * calendar days rather than a recurring weekday: every exam date across the
 * student's subjects and units (see examPauseDates below), so the day
 * actually sitting an exam never reads as a missed study day either.
 * @returns {{ streak, studiedToday, lastStudyDate, frozenDays, repairedDays, freezesLeft }}
 */
export function computeStreak(...dateArrays) {
  const options = dateArrays.length && !Array.isArray(dateArrays[dateArrays.length - 1])
    ? dateArrays.pop() : null;
  const doubleDays = new Set(options?.doubleDays || []);
  const restDays = new Set(options?.restDays || []);
  const examDates = new Set(options?.examDates || []);

  const studiedDays = new Set();
  for (const arr of dateArrays) for (const d of arr || []) if (d) studiedDays.add(d);

  const today = dayjs().startOf('day');
  const key = (d) => d.format('YYYY-MM-DD');
  const studied = (d) => studiedDays.has(key(d));
  const isRestDay = (d) => restDays.has(d.day()) || examDates.has(key(d));
  const studiedToday = studied(today);
  const sorted = [...studiedDays].sort();
  const earliest = sorted[0] || null;
  const lastStudyDate = sorted[sorted.length - 1] || null;
  const inHistory = (d) => !!earliest && key(d) >= earliest;

  // Days missed since the last study day, not counting today (the day isn't
  // over). If there are any, the streak is only still alive if a freeze
  // covers them.
  let cursor = studiedToday ? today : today.subtract(1, 'day');
  const leadingGap = [];
  while (inHistory(cursor) && !studied(cursor)) {
    // A chosen rest day is invisible to the gap: skip it for free, with no
    // cap, and without it ever counting as a missed day in its own right.
    if (isRestDay(cursor)) { cursor = cursor.subtract(1, 'day'); continue; }
    if (leadingGap.length > FREEZE_MAX) break;
    leadingGap.push(key(cursor));
    cursor = cursor.subtract(1, 'day');
  }

  // Runs of study days and the gaps between them, newest first:
  // runs[0], gaps[0], runs[1], gaps[1], … where gaps[i] sits between runs[i]
  // and the older runs[i + 1]. A gap longer than anyone can hold ends it.
  const runs = [];
  const gaps = [];
  if (leadingGap.length <= FREEZE_MAX) {
    while (inHistory(cursor) && studied(cursor)) {
      const run = [];
      while (inHistory(cursor) && studied(cursor)) { run.push(key(cursor)); cursor = cursor.subtract(1, 'day'); }
      runs.push(run);
      const gap = [];
      while (inHistory(cursor) && !studied(cursor)) {
        if (isRestDay(cursor)) { cursor = cursor.subtract(1, 'day'); continue; }
        if (gap.length > FREEZE_MAX) break;
        gap.push(key(cursor));
        cursor = cursor.subtract(1, 'day');
      }
      if (!inHistory(cursor) || gap.length > FREEZE_MAX) break;
      gaps.push(gap);
    }
  }

  // Replay forward from the run at index k (the streak's first day) to today.
  const replay = (k) => {
    let held = FREEZE_START;
    let days = 0;
    const frozen = [];
    const repaired = [];
    const spend = (gap, dayAfter) => {
      if (gap.length === 1 && held < 1 && dayAfter && doubleDays.has(dayAfter)) {
        repaired.push(...gap);
        return true;
      }
      held -= gap.length;
      frozen.push(...gap);
      return held >= 0;
    };
    for (let i = k; i >= 0; i--) {
      for (let d = 0; d < runs[i].length; d++) {
        days += 1;
        if (days % FREEZE_EVERY === 0) held = Math.min(FREEZE_MAX, held + 1);
      }
      if (i > 0 && !spend(gaps[i - 1], runs[i - 1][runs[i - 1].length - 1])) return null;
    }
    if (leadingGap.length && !spend(leadingGap)) return null;
    return { streak: days, frozen, repaired, held };
  };

  // Starting later always leaves at least as many freezes in hand (a fresh
  // streak starts full), so the earliest start that replays cleanly is THE
  // streak.
  let best = null;
  for (let k = runs.length - 1; k >= 0 && !best; k--) best = replay(k);

  return {
    streak: best ? best.streak : 0,
    studiedToday,
    lastStudyDate,
    frozenDays: best ? best.frozen.sort().reverse() : [],
    repairedDays: best ? best.repaired.sort().reverse() : [],
    freezesLeft: best ? best.held : FREEZE_START,
  };
}

/**
 * Every exam date (subject-level or per-unit) across a student's subjects,
 * as 'YYYY-MM-DD' strings — feed straight into computeStreak's `examDates`
 * option (M7's automatic half: rest days above are the student's own
 * choice, this is "during exams, the streak pauses automatically", nothing
 * for the student to set up). Sitting an exam is reason enough on its own;
 * this doesn't try to guess a wider "exam week" window around it.
 */
export function examPauseDates(subjects = []) {
  const dates = new Set();
  for (const s of subjects || []) {
    if (s?.examDate) dates.add(s.examDate);
    for (const u of s?.units || []) if (u?.examDate) dates.add(u.examDate);
  }
  return [...dates];
}

/** Minutes studied on a given day, across reviews and marked paper attempts. */
export function minutesOn(day, reviews = [], attempts = []) {
  const d = day || dayjs().format('YYYY-MM-DD');
  const sum = (rows) => rows.reduce((a, r) => a + (r.date === d ? (r.minutes || 0) : 0), 0);
  return sum(reviews) + sum(attempts);
}

/**
 * Derive dashboard statistics from the review log + topics.
 * reviews: [{ topicId, subjectId, rating, minutes, date('YYYY-MM-DD'), ts }]
 */
export function computeStats(reviews = [], topics = [], subjects = [], attempts = []) {
  const subjectName = Object.fromEntries(subjects.map((s) => [s.id, s.name]));
  const topicById = Object.fromEntries(topics.map((t) => [t.id, t]));

  const totalReviews = reviews.length;
  const totalMinutes = reviews.reduce((a, r) => a + (r.minutes || 0), 0);
  const avgRating = totalReviews
    ? reviews.reduce((a, r) => a + (r.rating || 0), 0) / totalReviews
    : 0;
  const accuracyPct = totalReviews ? Math.round(((avgRating - 1) / 4) * 100) : 0;

  // --- Streak: consecutive days (ending today or yesterday) with study activity.
  // Exam practice counts as revision too, so attempt days extend the streak. ---
  const { streak } = computeStreak(reviews.map((r) => r.date), attempts.map((a) => a.date));

  // --- Per-subject weakness (lower avg rating = weaker) ---
  const bySubject = {};
  for (const r of reviews) {
    const sid = r.subjectId || topicById[r.topicId]?.subjectId || 'unknown';
    const b = (bySubject[sid] = bySubject[sid] || { sum: 0, n: 0, minutes: 0 });
    b.sum += r.rating || 0;
    b.n += 1;
    b.minutes += r.minutes || 0;
  }
  const subjectStats = Object.entries(bySubject)
    // A review outlives the subject it was for. Delete a subject and its old
    // reviews still carry the id, which resolved to a row labelled "Unknown"
    // sitting in the weakest-first ranking (Trello #499) — as did any review
    // whose subject and topic were both gone, via the 'unknown' key above.
    // Neither is something the student can study or improve, so it is noise in
    // a list whose whole job is to say what to work on next. Dropped rather
    // than relabelled. The totals above still count those reviews: the study
    // happened, it just has no subject left to rank.
    .filter(([sid]) => subjectName[sid])
    .map(([sid, b]) => ({
      subjectId: sid,
      name: subjectName[sid],
      avg: b.n ? b.sum / b.n : 0,
      reviews: b.n,
      minutes: b.minutes,
    }))
    .sort((a, b) => a.avg - b.avg);

  // --- Weakest individual topics (live perfAvg from topic docs) ---
  const weakestTopics = topics
    .filter((t) => !t.archived && t.reps > 0)
    .map((t) => ({
      id: t.id,
      name: t.name,
      subject: subjectName[t.subjectId] || '',
      perfAvg: t.perfAvg ?? 3,
      difficulty: t.difficulty || 3,
    }))
    .sort((a, b) => a.perfAvg - b.perfAvg)
    .slice(0, 8);

  // --- Last 14 days minutes for a mini bar chart ---
  const last14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = dayjs().startOf('day').subtract(i, 'day').format('YYYY-MM-DD');
    const mins = reviews.filter((r) => r.date === d).reduce((a, r) => a + (r.minutes || 0), 0);
    last14.push({ date: d, minutes: mins });
  }

  return {
    totalReviews,
    totalMinutes,
    avgRating,
    accuracyPct,
    streak,
    subjectStats,
    weakestSubject: subjectStats[0] || null,
    weakestTopics,
    last14,
  };
}
