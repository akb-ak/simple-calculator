// @vitest-environment jsdom
/**
 * Regression tests for Trello #239: Quiz and Write used to just move on after
 * a miss, with no way to see that card again in the same sitting. FlashcardView
 * (flip mode) already re-queues a lapsed card ~REQUEUE_GAP cards later; these
 * confirm Quiz and Write now do the same instead of dropping it for good.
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

const CARDS = [
  { id: 'a', front: 'Powerhouse of the cell', back: 'Mitochondria', unit: 'U1', topic: 'Cells' },
  { id: 'b', front: 'Site of photosynthesis', back: 'Chloroplast', unit: 'U1', topic: 'Cells' },
  { id: 'c', front: 'Controls the cell', back: 'Nucleus', unit: 'U1', topic: 'Cells' },
  { id: 'd', front: 'Water movement', back: 'Osmosis', unit: 'U1', topic: 'Cells' },
];

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('Quiz mode re-queues a miss', () => {
  it('brings a missed card back instead of finishing without it', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    // Miss the first question on purpose (pick any option that isn't correct).
    const firstFront = CARDS.find((c) => screen.queryByText(c.front));
    const wrongOpt = CARDS.find((c) => c.id !== firstFront.id).back;
    fireEvent.click(screen.getByText(wrongOpt));
    expect(screen.getByText(/Correct answer/)).toBeTruthy();
    fireEvent.click(screen.getByText('Next'));

    // Answer everything else correctly. If the miss weren't re-queued, the
    // session would finish after exactly CARDS.length questions; it shouldn't.
    let seenMissedCardAgain = false;
    for (let n = 0; n < 20 && !screen.queryByText('Quiz complete'); n++) {
      const card = CARDS.find((c) => screen.queryByText(c.front));
      if (card.id === firstFront.id) seenMissedCardAgain = true;
      fireEvent.click(screen.getByText(card.back));
      const nextBtn = screen.queryByText('Next') || screen.queryByText('Finish');
      if (nextBtn) fireEvent.click(nextBtn);
    }

    expect(seenMissedCardAgain).toBe(true);
    expect(screen.getByText('Quiz complete')).toBeTruthy();
  });
});

describe('Write mode re-queues a miss', () => {
  it('brings a missed card back instead of finishing without it', () => {
    render(<FlashcardStudy mode="write" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const firstCard = CARDS.find((c) => screen.queryByText(c.front));
    fireEvent.click(screen.getByText("Don't know"));
    expect(screen.getByText('Not quite.')).toBeTruthy();
    fireEvent.click(screen.getByText('Next'));

    let seenMissedCardAgain = false;
    for (let n = 0; n < 20 && !screen.queryByText('Write complete'); n++) {
      const box = screen.getByPlaceholderText('Your answer');
      const card = CARDS.find((c) => screen.queryByText(c.front));
      if (card.id === firstCard.id) seenMissedCardAgain = true;
      fireEvent.change(box, { target: { value: card.back } });
      fireEvent.click(screen.getByText('Check'));
      const nextBtn = screen.queryByText('Next') || screen.queryByText('Finish');
      if (nextBtn) fireEvent.click(nextBtn);
    }

    expect(seenMissedCardAgain).toBe(true);
    expect(screen.getByText('Write complete')).toBeTruthy();
  });
});
