// @vitest-environment jsdom
/**
 * Trello C5: an mcq-type card carries its own curated distractors. Quiz mode
 * should show exactly those options rather than random other cards' answers.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import FlashcardStudy from '../FlashcardStudy.jsx';

const updateFlashcard = vi.fn();
const recordFlashcardSession = vi.fn();

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({ updateFlashcard, recordFlashcardSession }),
}));
vi.mock('../../lib/confetti.js', () => ({ sparkBurst: () => {}, confettiScore: () => {} }));
vi.mock('../../lib/sfx.js', () => ({ playSfx: () => {}, setSfxEnabled: () => {} }));
vi.mock('../MiniLeaderboard.jsx', () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const MCQ_CARD = {
  id: 'a', front: 'Which organelle makes ATP?', back: 'Mitochondria',
  unit: 'U1', topic: 'Cells', type: 'mcq',
  options: ['Mitochondria', 'Golgi body', 'Vacuole', 'Lysosome'],
};

describe('Quiz mode with an mcq card', () => {
  it("shows the card's own options rather than picking random distractors", () => {
    // A single-card deck makes this unambiguous: the old random-distractor
    // logic has no other card to draw from, so it could only ever put up one
    // button (the correct answer alone). Seeing all four options proves the
    // card's own `options` array was used.
    render(<FlashcardStudy mode="quiz" cards={[MCQ_CARD]}
      subject={{ id: 's1', name: 'Biology' }} userId="u1" onExit={() => {}} />);

    for (const opt of MCQ_CARD.options) expect(screen.getByText(opt)).toBeTruthy();
  });
});
