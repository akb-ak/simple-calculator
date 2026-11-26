/**
 * THE MARKS ENGINE (Flagship #21) — turn the app from a "what's due" tracker into
 * a grade-maximiser. For every topic it estimates the **marks you'd gain by
 * studying it now**, so the home screen can rank actions by grade impact:
 * "do X → +4 marks; exam in 9 days → first."
 *
 * The estimate blends the four levers that actually move a grade:
 *   1. Mark weight   — how many marks this topic is worth (unit-aware split of the
 *                      course's marks across its units → topics).
 *   2. Headroom      — how many of those marks you're NOT yet getting (mastery gap
 *                      from recall `perfAvg` + subject practice accuracy).
 *   3. Exam proximity— banked marks only count if the exam is near enough to matter
 *                      (and never for an exam already sat).
 *   4. Decay         — overdue topics are leaking marks; studying now stops the loss.
 *
 * EMG (expected marks gained, one session) = weight × headroom × capture × proximity × decay
 *
 * Everything here is a transparent *estimate* — CCEA boundaries shift yearly — so
 * surfaces must label it as such. CCEA only.
 */
import dayjs from 'dayjs';
import { daysBetween } from './dates.js';
import { unitMatches } from './units.js';

// Notional raw marks across a whole course, per level — keeps cross-subject
// comparison consistent and makes EMG read as believable marks (not 0.0x).
const COURSE_MARKS = { 'A-level': 300, GCSE: 200 };
const courseMarks = (level) => COURSE_MARKS[level] || 250;

// Fraction of a topic's remaining headroom a single focused session realistically
// captures (you don't master a weak topic in one sitting).
const SESSION_CAPTURE = 0.35;

/** Resolve a topic's exam date, falling back to its parent unit's date. */
function effectiveExamDate(topic, subject) {
  if (topic.examDate) return topic.examDate;
  if (!topic.unit || !subject?.units?.length) return null;
  const m = subject.units.find((u) => unitMatches(topic.unit, u.name));
  return m?.examDate || null;
}

/** 0..1 mastery. Never-studied → low (lots to gain); else from recall EMA. */
function masteryOf(topic, subjectAccuracy) {
  if (!topic.reps) return 0.12; // unstudied: mostly unlearned → high headroom
  const recall = Math.max(0, Math.min(1, ((topic.perfAvg ?? 3) - 1) / 4));
  // Blend in subject-level practice accuracy when we have real attempts — it's a
  // harder signal than self-rated recall.
  if (subjectAccuracy != null) return recall * 0.7 + subjectAccuracy * 0.3;
  return recall;
}

/** Exam-proximity multiplier: sooner exam ⇒ studying now matters more; past ⇒ 0. */
function proximityMult(daysToExam) {
  if (daysToExam == null) return 1;     // no date set, neutral
  if (daysToExam < 0) return 0;         // exam already sat
  if (daysToExam >= 45) return 0.8;     // far off, slight discount
  return 0.8 + ((45 - daysToExam) / 45) * 1.7; // 45d→0.8 … 0d→2.5
}

/** Short, human "why this is worth your time" tags. */
function reasonsFor(topic, daysToExam, mastery, overdue) {
  const out = [];
  if (!topic.reps) out.push({ label: 'Never studied', tone: 'secondary' });
  else if (mastery < 0.45) out.push({ label: 'Weak recall', tone: 'warning' });
  if (overdue > 0) out.push({ label: `Overdue ${overdue}d`, tone: 'error' });
  if (daysToExam != null && daysToExam <= 21) out.push({ label: `Exam ${daysToExam}d`, tone: 'error' });
  if ((topic.difficulty || 3) >= 4) out.push({ label: 'High-tariff', tone: 'primary' });
  return out.slice(0, 3);
}

/**
 * Rank topics by expected marks gained (highest leverage first).
 *
 * @param {object} p
 * @param {Array}  p.topics
 * @param {Array}  p.subjects
 * @param {Array}  p.attempts     past-paper attempts ({subjectId, awarded, total})
 * @param {number} p.limit        cap the result (0/undefined = all)
 * @param {number} p.perSubjectCap max rows per subject in a capped list (variety)
 * @returns {Array<{topic, subject, emg, marksAtStake, headroom, mastery,
 *                  daysToExam, overdue, reasons}>}  sorted by emg desc
 */
export function rankByMarks({ topics = [], subjects = [], attempts = [], today, limit = 0, perSubjectCap = 0 } = {}) {
  const t = dayjs(today || undefined).startOf('day');
  const subjById = new Map(subjects.map((s) => [s.id, s]));
  const active = topics.filter((tp) => !tp.archived);

  // Per-subject unit map (for unit-aware mark weighting).
  const bySubject = new Map();
  for (const tp of active) {
    if (!bySubject.has(tp.subjectId)) bySubject.set(tp.subjectId, new Map());
    const uc = bySubject.get(tp.subjectId);
    const ukey = tp.unit || '__none';
    uc.set(ukey, (uc.get(ukey) || 0) + 1);
  }

  // Per-subject practice accuracy (0..1) from real attempts.
  const subjAcc = new Map();
  for (const a of attempts) {
    if (!a.subjectId || !(a.total > 0)) continue;
    const c = subjAcc.get(a.subjectId) || { aw: 0, tot: 0 };
    c.aw += a.awarded || 0; c.tot += a.total;
    subjAcc.set(a.subjectId, c);
  }
  const accPct = (sid) => {
    const c = subjAcc.get(sid);
    return c && c.tot ? Math.max(0, Math.min(1, c.aw / c.tot)) : null;
  };

  const rows = [];
  for (const tp of active) {
    const subject = subjById.get(tp.subjectId);
    const ed = effectiveExamDate(tp, subject);
    const daysToExam = ed ? daysBetween(t, ed) : null;
    const prox = proximityMult(daysToExam);
    if (prox === 0) continue; // exam already sat → no marks to win

    const uc = bySubject.get(tp.subjectId) || new Map();
    const nUnits = uc.size || 1;
    const topicsInUnit = uc.get(tp.unit || '__none') || 1;
    const marksAtStake = courseMarks(subject?.level) / nUnits / topicsInUnit;

    const mastery = masteryOf(tp, accPct(tp.subjectId));
    const headroom = 1 - mastery;
    const overdue = tp.nextReview ? Math.max(0, -daysBetween(tp.nextReview, t)) : 0;
    const decay = 1 + Math.min(0.5, overdue / 14);

    const emg = marksAtStake * headroom * SESSION_CAPTURE * prox * decay;
    if (emg <= 0) continue;
    rows.push({
      topic: tp, subject, emg, marksAtStake, headroom, mastery,
      daysToExam, overdue, reasons: reasonsFor(tp, daysToExam, mastery, overdue),
    });
  }

  rows.sort((a, b) => b.emg - a.emg);
  if (!limit) return rows;

  // Capped list: optionally limit rows per subject so the board shows variety
  // rather than six topics from one subject.
  if (perSubjectCap > 0) {
    const seen = new Map();
    const picked = [];
    for (const r of rows) {
      const n = seen.get(r.subject?.id) || 0;
      if (n >= perSubjectCap) continue;
      seen.set(r.subject?.id, n + 1);
      picked.push(r);
      if (picked.length >= limit) break;
    }
    // top up if the cap left us short
    if (picked.length < limit) {
      for (const r of rows) {
        if (picked.includes(r)) continue;
        picked.push(r);
        if (picked.length >= limit) break;
      }
    }
    return picked;
  }
  return rows.slice(0, limit);
}

/** Round EMG to a display "+N" (at least +1 for anything meaningful). */
export function fmtMarks(emg) {
  const n = Math.round(emg);
  return `+${Math.max(n, emg >= 0.5 ? 1 : 0)}`;
}

/**
 * Headline: total est. marks within reach across the top wins, for a board
 * subtitle ("≈ +24 marks within reach right now").
 */
export function marksWithinReach(rows) {
  return Math.round(rows.reduce((a, r) => a + r.emg, 0));
}
