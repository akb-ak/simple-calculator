// @vitest-environment jsdom
/**
 * Trello #533: the lesson delete icon is permanently visible on touch
 * (Trello #527/#526, 088891a), with no hover to catch an accidental tap, so
 * a bare onClick={() => deleteLesson(l.id)} was a one-tap data-loss risk on
 * mobile. It should ask first, the same pattern SubjectManager already uses
 * for deleting a subject.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import Timetable from '../Timetable.jsx';

vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const deleteLesson = vi.fn();
const subjects = [{ id: 's1', name: 'Biology', colour: '#000' }];
const todayIdx = new Date().getDay() === 0 ? 6 : new Date().getDay() - 1;
const lessons = [{ id: 'l1', day: todayIdx, startTime: '09:00', endTime: '10:00', subjectId: 's1', week: 'Both' }];

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({
    subjects, lessons, assessments: [], tasks: [],
    settings: {}, saveSettings: vi.fn(),
    addLesson: vi.fn(), deleteLesson, addAssessment: vi.fn(), deleteAssessment: vi.fn(),
    addTask: vi.fn(), updateTask: vi.fn(), deleteTask: vi.fn(),
  }),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Timetable lesson delete confirmation (Trello #533)', () => {
  it('does not delete the lesson on the first tap', () => {
    render(<Timetable />);
    fireEvent.click(screen.getByLabelText('Delete Biology lesson'));
    expect(deleteLesson).not.toHaveBeenCalled();
    expect(screen.getByText('Delete Biology?')).toBeTruthy();
  });

  it('deletes only after the confirm dialog is accepted', () => {
    render(<Timetable />);
    fireEvent.click(screen.getByLabelText('Delete Biology lesson'));
    fireEvent.click(screen.getByText('Delete'));
    expect(deleteLesson).toHaveBeenCalledWith('l1');
  });

  it('deletes nothing when the dialog is cancelled', () => {
    render(<Timetable />);
    fireEvent.click(screen.getByLabelText('Delete Biology lesson'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(deleteLesson).not.toHaveBeenCalled();
  });
});
