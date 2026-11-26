/**
 * PREDICTED GRADE — a transparent, clearly-labelled *estimate* of where a student
 * is tracking per subject, blending exam-practice accuracy with topic recall and
 * coverage. Not an official prediction — CCEA grade boundaries shift yearly — so
 * every surface that shows this must label it an estimate. (Roadmap #20.)
 *
 * CCEA only. Band thresholds are approximate typical boundaries.
 */

// Approximate CCEA boundaries (% → grade). Transparent + intentionally simple.
const BANDS = {
  'A-level': [
    [90, 'A*'], [80, 'A'], [70, 'B'], [60, 'C'], [50, 'D'], [40, 'E'], [0, 'U'],
  ],
  GCSE: [
    [85, '9'], [77, '8'], [70, '7'], [60, '6'], [53, '5'],
    [45, '4'], [34, '3'], [22, '2'], [10, '1'], [0, 'U'],
  ],
};

function gradeFor(level, score) {
  const table = BANDS[level] || BANDS['A-level'];
  for (const [min, grade] of table) if (score >= min) return grade;
  return 'U';
}

/** Map a percentage to an approximate CCEA grade (estimate). Public helper. */
export function gradeFromPercent(level, pct) {
  return gradeFor(level, Math.max(0, Math.min(100, pct)));
}

/** The [minPct, grade] boundary table for a level (estimate). */
export function gradeBands(level) {
  return BANDS[level] || BANDS['A-level'];
}

/**
 * @returns per-subject [{ subjectId, name, grade, score, confidence, trend, basis }]
 *   confidence: 'low' | 'medium' | 'high'
 *   trend:      'up' | 'flat' | 'down'
 *   basis:      short human explanation of what fed the estimate
 */
export function predictGrades({ subjects = [], topics = [], attempts = [] } = {}) {
  const out = [];

  for (const s of subjects) {
    const subjTopics = topics.filter((t) => t.subjectId === s.id && !t.archived);
    const studied = subjTopics.filter((t) => t.reps > 0);
    const subjAttempts = attempts.filter((a) => a.subjectId === s.id && a.total > 0);

    // Nothing to go on yet → skip (don't show a meaningless grade).
    if (!studied.length && !subjAttempts.length) continue;

    // Exam-practice accuracy (mark-weighted).
    const awarded = subjAttempts.reduce((a, x) => a + (x.awarded || 0), 0);
    const totalMk = subjAttempts.reduce((a, x) => a + (x.total || 0), 0);
    const examPct = totalMk ? (awarded / totalMk) * 100 : null;

    // Topic recall → %. perfAvg is 1..5.
    const recallPct = studied.length
      ? ((studied.reduce((a, t) => a + (t.perfAvg ?? 3), 0) / studied.length) - 1) / 4 * 100
      : null;

    const coverage = subjTopics.length ? studied.length / subjTopics.length : 0;

    // Blend: lean on real exam marks when present, else recall alone.
    let score;
    if (examPct != null && recallPct != null) score = examPct * 0.65 + recallPct * 0.35;
    else score = examPct != null ? examPct : recallPct;
    // Light coverage penalty: thin coverage shouldn't read as a confident A.
    score = Math.round(score * (0.85 + 0.15 * Math.min(1, coverage)));
    score = Math.max(0, Math.min(100, score));

    // Confidence from evidence volume + coverage.
    let confidence = 'low';
    if (subjAttempts.length >= 12 && coverage >= 0.6) confidence = 'high';
    else if (subjAttempts.length >= 4 || (coverage >= 0.5 && studied.length >= 5)) confidence = 'medium';

    // Trend: recent half vs older half of attempts (by date).
    let trend = 'flat';
    if (subjAttempts.length >= 4) {
      const sorted = [...subjAttempts].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      const mid = Math.floor(sorted.length / 2);
      const pctOf = (arr) => {
        const aw = arr.reduce((a, x) => a + (x.awarded || 0), 0);
        const tt = arr.reduce((a, x) => a + (x.total || 0), 0);
        return tt ? (aw / tt) * 100 : 0;
      };
      const delta = pctOf(sorted.slice(mid)) - pctOf(sorted.slice(0, mid));
      trend = delta > 5 ? 'up' : delta < -5 ? 'down' : 'flat';
    }

    const basisParts = [];
    if (subjAttempts.length) basisParts.push(`${subjAttempts.length} question${subjAttempts.length !== 1 ? 's' : ''}`);
    if (studied.length) basisParts.push(`${studied.length}/${subjTopics.length} topics`);

    out.push({
      subjectId: s.id, name: s.name, level: s.level,
      grade: gradeFor(s.level, score), score, confidence, trend,
      basis: basisParts.join(' · '),
    });
  }

  // Strongest-first so the dashboard reads encouragingly; ties by name.
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

// ── Grade dial (roadmap #21 backlog) ─────────────────────────────────────────
// The predicted grade told a student where they were tracking and stopped
// there, which is the half of the sentence that doesn't help. This answers the
// other half: what the next grade needs, and which topics get you there.
//
// It works by re-running predictGrades over a *simulated* topic set with the
// chosen topics mastered, rather than inventing a second scoring model — so the
// projection can never drift away from the number on screen.

/** The next band up from `score`, or null when already at the top. */
export function nextBandUp(level, score) {
  const table = gradeBands(level);
  // Tables run high → low; the last entry at or below the score is the current
  // band, so the one before it is the next rung.
  const asc = [...table].reverse();
  for (const [min, grade] of asc) if (min > score) return { grade, min };
  return null;
}

/**
 * What mastering `focusIds` would do to a subject's projected grade.
 * @returns {{ current, projected, gain }|null}
 */
export function projectWithMastery({ subject, topics, attempts, focusIds = [] }) {
  const args = { subjects: [subject], attempts };
  const current = predictGrades({ ...args, topics })[0];
  if (!current) return null;
  const focus = new Set(focusIds);
  // Mastered = top recall, and counted as studied so coverage improves too —
  // both are what actually happens when you learn a topic properly.
  const simulated = topics.map((t) => (focus.has(t.id)
    ? { ...t, perfAvg: 5, reps: Math.max(1, t.reps || 0) }
    : t));
  const projected = predictGrades({ ...args, topics: simulated })[0];
  return { current, projected, gain: (projected?.score ?? current.score) - current.score };
}

/**
 * The shortest route to the next grade.
 *
 * Walks the candidate topics in priority order, adding one at a time until the
 * projected grade actually changes — so the answer is "these N topics", not a
 * vague "revise more". Returns null when the next grade is out of reach from
 * topic mastery alone, which is honest: past a point only more exam practice
 * moves the number, and saying so beats promising an A that isn't there.
 *
 * @param candidates topic objects already ordered by leverage (marks engine)
 */
export function gradeDial({ subject, topics, attempts, candidates = [], maxTopics = 8 }) {
  const base = predictGrades({ subjects: [subject], topics, attempts })[0];
  if (!base) return null;
  const target = nextBandUp(subject.level, base.score);
  if (!target) return { subjectId: subject.id, current: base, target: null, route: [], reachable: false };

  const pool = candidates.filter((t) => t.subjectId === subject.id).slice(0, maxTopics);
  const picked = [];
  for (const t of pool) {
    picked.push(t);
    const sim = projectWithMastery({ subject, topics, attempts, focusIds: picked.map((x) => x.id) });
    if (sim && sim.projected.grade !== base.grade) {
      return {
        subjectId: subject.id,
        current: base,
        target,
        route: [...picked],
        gain: sim.gain,
        reachable: true,
      };
    }
  }
  return {
    subjectId: subject.id,
    current: base,
    target,
    route: [],
    pointsNeeded: Math.max(1, target.min - base.score),
    reachable: false,
  };
}
