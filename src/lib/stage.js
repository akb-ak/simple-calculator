/**
 * AS / A2 staging — don't hand a first-year A-level student second-year work.
 *
 * CCEA A-level is two years: AS units are sat in the first, A2 in the second.
 * The library seeds every unit of a subject at once, so a student who has just
 * started AS 1 was getting A2 flashcards in their daily deck, A2 topics in the
 * queue and A2 questions in practice — content for a paper they will not sit
 * for another eighteen months, competing with the one they sit in June.
 *
 * The stage is DERIVED from what the student has already told us (which units
 * they have dated, and which they have marked as sat), with an explicit
 * override for the cases derivation cannot know. Deriving beats asking: almost
 * nobody would find a settings toggle, and the two signals we already collect
 * say exactly where they are in the course.
 *
 * GCSE and anything without AS/A2 unit tags is unaffected — `stageAllows`
 * returns true for everything there.
 */
import { parentUnit } from './units.js';

/** 'AS' | 'A2' | null (no A-level stage in this label). */
export function unitStage(name) {
  const tag = parentUnit(name) || String(name || '').trim();
  const m = String(tag).match(/\b(AS|A2)\b/i);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Which stage a student is working on for this subject.
 *
 * 'AS'   — first year: hide A2.
 * 'A2'   — second year: show everything. A2 papers are synoptic, so AS content
 *          is still fair game and stays visible rather than being swapped out.
 * 'all'  — not an A-level subject, or no AS/A2 units to reason about.
 *
 * `subject.stage` ('AS' | 'A2') overrides the derivation outright — a resit
 * student, or someone doing both years at once, can just say so.
 */
export function subjectStage(subject) {
  if (!subject) return 'all';
  if (subject.stage === 'AS' || subject.stage === 'A2') return subject.stage;
  if (subject.level !== 'A-level') return 'all';

  const units = subject.units || [];
  const staged = units.filter((u) => unitStage(u.name));
  if (!staged.length) return 'all'; // nothing tagged AS/A2, nothing to gate on

  // Started on A2 work: an A2 unit has a date, or a sitting has been recorded.
  const a2Active = staged.some((u) => unitStage(u.name) === 'A2' && (u.examDate || u.examComplete));
  if (a2Active) return 'A2';

  // Finished AS: every AS unit sat, so they can only be moving on.
  const asUnits = staged.filter((u) => unitStage(u.name) === 'AS');
  if (asUnits.length && asUnits.every((u) => u.examComplete)) return 'A2';

  return 'AS';
}

/**
 * Should content tagged with this unit be shown for this subject?
 *
 * Untagged content is always allowed: a card with no unit could belong to
 * either year, and silently hiding it would be worse than showing it.
 */
export function stageAllows(unitLabel, subject) {
  const stage = subjectStage(subject);
  if (stage !== 'AS') return true;
  return unitStage(unitLabel) !== 'A2';
}

/** How many items a stage filter is currently holding back, for the UI to explain. */
export function countHeldBack(items, subject, labelOf = (i) => i.unit || i.topic) {
  if (subjectStage(subject) !== 'AS') return 0;
  return items.reduce((n, i) => (unitStage(labelOf(i)) === 'A2' ? n + 1 : n), 0);
}
