// @vitest-environment jsdom
/**
 * Trello L6: the weekly boss round should stay locked until there's enough
 * of this week's reviewed cards to actually play, and starting it should
 * run a real quiz over exactly that pool.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import BossRound from '../BossRound.jsx';

vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));
vi.mock('../../contexts/AuthContext.jsx', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

const SUBJECT = { id: 's1', name: 'Biology' };
const now = Date.now();

let flashcards;
vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({ subjects: [SUBJECT], flashcards }),
}));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('BossRound', () => {
  it('stays locked without enough cards reviewed this week', () => {
    flashcards = [{ id: 'a', subjectId: 's1', front: 'f', back: 'b', lastSeen: now }];
    render(<BossRound />);
    expect(screen.getByText('No boss round yet')).toBeTruthy();
  });

  it('unlocks and starts a quiz once enough cards were reviewed this week', () => {
    flashcards = Array.from({ length: 6 }, (_, i) => ({
      id: `${i}`, subjectId: 's1', front: `Q${i}`, back: `A${i}`, lastSeen: now,
    }));
    render(<BossRound />);
    expect(screen.getByText('Boss Round')).toBeTruthy();
    expect(screen.getByText('6 cards this week')).toBeTruthy();

    fireEvent.click(screen.getByText('Start the Boss Round'));
    // The quiz runner is up: one of the deck's fronts is on screen.
    expect(flashcards.some((c) => screen.queryByText(c.front))).toBe(true);
  });
});
