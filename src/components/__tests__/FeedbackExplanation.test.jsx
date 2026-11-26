// @vitest-environment jsdom
/**
 * Trello L2: a missed card should show its explanation alongside the correct
 * answer, in every mode that reveals a right/wrong verdict. No explanation on
 * the card means no extra line, not a crash.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import FlashcardStudy from '../FlashcardStudy.jsx';

const updateFlashcard = vi.fn();
const recordFlashcardSession = vi.fn();

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({ updateFlashcard, recordFlashcardSession }),
}));
vi.mock('../../lib/confetti.js', () => ({ sparkBurst: () => {}, confettiScore: () => {} }));
vi.mock('../../lib/sfx.js', () => ({ playSfx: () => {}, setSfxEnabled: () => {} }));
vi.mock('../MiniLeaderboard.jsx', () => ({ default: () => null }));

// Every card shares the same explanation, so a shuffled deck still puts it on
// whichever card lands first — the point under test is that the line renders
// on a miss, not which card the shuffle picked.
const EXPLANATION = 'It makes ATP by respiration.';
const CARDS_WITH_EXPLANATION = [
  { id: 'a', front: 'Powerhouse of the cell', back: 'Mitochondria', unit: 'U1', topic: 'Cells', explanation: EXPLANATION },
  { id: 'b', front: 'Site of photosynthesis', back: 'Chloroplast', unit: 'U1', topic: 'Cells', explanation: EXPLANATION },
  { id: 'c', front: 'Controls the cell', back: 'Nucleus', unit: 'U1', topic: 'Cells', explanation: EXPLANATION },
  { id: 'd', front: 'Water movement', back: 'Osmosis', unit: 'U1', topic: 'Cells', explanation: EXPLANATION },
];

const CARDS_NO_EXPLANATION = CARDS_WITH_EXPLANATION.map(({ explanation, ...c }) => c);

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('Quiz mode miss feedback', () => {
  it('shows the explanation when the missed card has one', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS_WITH_EXPLANATION} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const current = CARDS_WITH_EXPLANATION.find((c) => screen.queryByText(c.front));
    const wrongOpt = CARDS_WITH_EXPLANATION.find((c) => c.id !== current.id).back;
    fireEvent.click(screen.getByText(wrongOpt));

    expect(screen.getByText(/Correct answer/)).toBeTruthy();
    expect(screen.getByText(EXPLANATION)).toBeTruthy();
  });

  it('shows no extra line when the missed card has no explanation', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS_NO_EXPLANATION} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const current = CARDS_NO_EXPLANATION.find((c) => screen.queryByText(c.front));
    const wrongOpt = CARDS_NO_EXPLANATION.find((c) => c.id !== current.id).back;
    fireEvent.click(screen.getByText(wrongOpt));

    expect(screen.getByText(/Correct answer/)).toBeTruthy();
    expect(screen.queryByText(EXPLANATION)).toBeNull();
  });
});

describe('Write mode miss feedback', () => {
  it('shows the explanation when the missed card has one', () => {
    render(<FlashcardStudy mode="write" cards={CARDS_WITH_EXPLANATION} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    fireEvent.click(screen.getByText("Don't know"));
    expect(screen.getByText(EXPLANATION)).toBeTruthy();
  });
});
