// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

afterEach(cleanup);

const ACTIVE_WEEK = {
  flashcardSessions: [{ date: new Date().toISOString().slice(0, 10), got: 34, total: 40 }],
  subjects: [{ id: 's1', name: 'Biology', level: 'A-level' }],
  topics: [{ id: 't1', subjectId: 's1', reps: 3, perfAvg: 4 }],
  attempts: [
    { subjectId: 's1', date: '2026-08-01', awarded: 1, total: 10 },
    { subjectId: 's1', date: '2026-08-02', awarded: 1, total: 10 },
    { subjectId: 's1', date: '2026-08-03', awarded: 1, total: 10 },
    { subjectId: 's1', date: '2026-08-04', awarded: 1, total: 10 },
    { subjectId: 's1', date: '2026-09-15', awarded: 9, total: 10 },
    { subjectId: 's1', date: '2026-09-16', awarded: 9, total: 10 },
    { subjectId: 's1', date: '2026-09-17', awarded: 9, total: 10 },
    { subjectId: 's1', date: '2026-09-18', awarded: 9, total: 10 },
  ],
};
const QUIET_WEEK = { flashcardSessions: [], subjects: [], topics: [], attempts: [] };

const state = vi.hoisted(() => ({ data: null, recall: null }));
vi.mock('../../contexts/DataContext.jsx', () => ({ useData: () => state.data }));
vi.mock('../../lib/piClient.js', () => ({ piGet: () => Promise.resolve(state.recall) }));

const WeeklyRecap = (await import('../WeeklyRecap.jsx')).default;

describe('Weekly recap (plan M6)', () => {
  it('shows cards secured, recall and the trending-up subject, in one line', async () => {
    state.data = ACTIVE_WEEK;
    state.recall = { last7: { n: 20, ok: 18, due_n: 10, due_ok: 9 } };
    render(<WeeklyRecap />);
    expect(screen.getByText(/34 cards secured/)).toBeTruthy();
    expect(screen.getByText(/Biology up to a predicted/)).toBeTruthy();
    // Recall comes from an async Pi fetch — 9/10 due-card reviews = 90%.
    await waitFor(() => expect(screen.getByText(/90% recall/)).toBeTruthy());
  });

  it('renders nothing for a quiet week rather than a discouraging all-zero card', async () => {
    state.data = QUIET_WEEK;
    state.recall = { last7: { n: 0, ok: 0, due_n: 0, due_ok: 0 } };
    const { container } = render(<WeeklyRecap />);
    await waitFor(() => expect(container).toBeTruthy());
    expect(container.textContent).toBe('');
  });

  it('does not show a recall figure when no cards were due this week (new cards only)', async () => {
    state.data = { ...QUIET_WEEK, flashcardSessions: [{ date: new Date().toISOString().slice(0, 10), got: 5, total: 5 }] };
    state.recall = { last7: { n: 5, ok: 5, due_n: 0, due_ok: 0 } }; // all first sightings
    render(<WeeklyRecap />);
    expect(screen.getByText(/5 cards secured/)).toBeTruthy();
    expect(screen.queryByText(/recall/)).toBeNull();
  });
});
