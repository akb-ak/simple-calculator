/**
 * Timetable entries for classes you don't revise in RevizeNAI (Trello #224).
 *
 * Lessons and assessments used to require one of the student's own subjects,
 * so a school week with games, form class or an EPQ in it couldn't be written
 * down properly. Those entries carry a name and nothing else: no revision, no
 * scheduling, they just appear where they belong on the timetable.
 */

/** The "not one of my subjects" option in a subject picker. */
export const OTHER = '__other__';

/** What to store for the subject, whichever way it was chosen. */
export const subjectFields = (subjectId, custom) => (subjectId === OTHER
  ? { subjectId: null, customSubject: String(custom || '').trim() }
  : { subjectId, customSubject: null });

/** A saved entry's subject name, whether it's one of theirs or a custom one. */
export const entrySubjectName = (entry, subjectById = {}) =>
  subjectById[entry?.subjectId]?.name || entry?.customSubject || 'Unknown subject';
