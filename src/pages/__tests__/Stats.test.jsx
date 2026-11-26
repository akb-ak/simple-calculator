// @vitest-environment jsdom
/**
 * Trello L3: the Stats page should show a weekly calibration note once the
 * Pi reports any "sure" ratings, and stay quiet for a student who has never
 * used the (optional) confidence rating.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Stats from '../Stats.jsx';

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({
    reviews: [{ date: '2026-09-01', topicId: 't1', rating: 4, minutes: 5 }],
    topics: [{ id: 't1', subjectId: 's1', name: 'Topic 1' }],
    subjects: [{ id: 's1', name: 'Biology' }],
    attempts: [], sessions: [], streak: 3,
  }),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Stats calibration note', () => {
  it('shows the note once the Pi reports sure ratings', async () => {
    vi.doMock('../../lib/piClient.js', () => ({
      piGet: async () => ({ calibration7: { sureN: 12, sureWrong: 3 } }),
    }));
    render(<MemoryRouter><Stats /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/sure and wrong on 3 cards/)).toBeTruthy());
  });

  it('stays quiet when the student has never rated a card "sure"', async () => {
    vi.doMock('../../lib/piClient.js', () => ({
      piGet: async () => ({ calibration7: { sureN: 0, sureWrong: 0 } }),
    }));
    render(<MemoryRouter><Stats /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Streak')).toBeTruthy());
    expect(screen.queryByText(/sure and wrong/)).toBeNull();
  });
});
