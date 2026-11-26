import { describe, it, expect } from 'vitest';
import { subjectFields, entrySubjectName, OTHER } from '../timetableSubject.js';

describe('timetable subjects (Trello #224)', () => {
  const byId = { s1: { name: 'Biology' } };

  it('stores a chosen subject as a link to it', () => {
    expect(subjectFields('s1', '')).toEqual({ subjectId: 's1', customSubject: null });
  });

  it('stores a class you do not revise here as a name only', () => {
    expect(subjectFields(OTHER, '  Games  ')).toEqual({ subjectId: null, customSubject: 'Games' });
  });

  it('shows whichever name the entry has', () => {
    expect(entrySubjectName({ subjectId: 's1' }, byId)).toBe('Biology');
    expect(entrySubjectName({ subjectId: null, customSubject: 'Form class' }, byId)).toBe('Form class');
    expect(entrySubjectName({ subjectId: 'gone' }, byId)).toBe('Unknown subject');
  });
});
