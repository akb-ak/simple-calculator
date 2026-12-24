// @vitest-environment jsdom
/**
 * Trello #523: multiple choice (quiz, and learn's recognise step) had no
 * keyboard path at all — only flip mode did. 1-4 should pick an option, and
 * Enter should move on once it's answered.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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

// Fixed mcq cards make the option set deterministic, same trick as
// McqOptions.test.jsx — no need to guess which random distractors show up.
// Two cards (not one) so answering the first doesn't finish the session
// before the "Correct!"/"Correct answer:" feedback has a chance to show.
const CARDS = [
  { id: 'a', front: 'Which organelle makes ATP?', back: 'Mitochondria',
    unit: 'U1', topic: 'Cells', type: 'mcq',
    options: ['Mitochondria', 'Golgi body', 'Vacuole', 'Lysosome'] },
  { id: 'b', front: 'Which organelle makes proteins?', back: 'Ribosome',
    unit: 'U1', topic: 'Cells', type: 'mcq',
    options: ['Ribosome', 'Nucleus', 'Mitochondria', 'Chloroplast'] },
];

// optionsFor shuffles an mcq card's options, so which digit is "correct"
// varies run to run — read it off the rendered kbd hint rather than assuming.
const digitFor = (optionText) => screen.getByText(optionText).closest('button').querySelector('kbd').textContent;
const shown = () => CARDS.find((c) => screen.queryByText(c.front));

describe('Quiz mode keyboard shortcuts', () => {
  it('pressing the right digit answers correctly', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS}
      subject={{ id: 's1', name: 'Biology' }} userId="u1" onExit={() => {}} />);
    const card = shown();
    fireEvent.keyDown(window, { key: digitFor(card.back) });
    expect(screen.getByText('Correct!')).toBeTruthy();
  });

  it('a wrong digit answers wrong, and Enter then moves past the feedback', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS}
      subject={{ id: 's1', name: 'Biology' }} userId="u1" onExit={() => {}} />);
    const card = shown();
    const wrongOpt = card.options.find((o) => o !== card.back);
    fireEvent.keyDown(window, { key: digitFor(wrongOpt) });
    expect(screen.getByText('Correct answer:')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.queryByText('Correct answer:')).toBeNull();
    expect(screen.getByText(/Which organelle makes/)).toBeTruthy();
  });

  it('shows a number hint for each option', () => {
    render(<FlashcardStudy mode="quiz" cards={CARDS}
      subject={{ id: 's1', name: 'Biology' }} userId="u1" onExit={() => {}} />);
    expect(screen.getByText('Press 1-4 to answer')).toBeTruthy();
  });
});

describe('Learn mode keyboard shortcuts', () => {
  // Long sides on both ends keep every card on the recognise step throughout
  // this test — writePromptFor needs a short side to ever offer "write".
  const CARDS = [
    { id: 'a', front: 'Powerhouse of the cell, generating ATP via respiration', back: 'Mitochondrial inner membrane cristae structures', unit: 'U1', topic: 'Cells' },
    { id: 'b', front: 'Site of photosynthesis in a plant cell, containing chlorophyll', back: 'Chloroplast stroma and thylakoid membrane system', unit: 'U1', topic: 'Cells' },
    { id: 'c', front: 'Controls the cell and holds its genetic material entirely', back: 'Nuclear envelope surrounding chromatin material', unit: 'U1', topic: 'Cells' },
    { id: 'd', front: 'Movement of water across a partially permeable membrane', back: 'Osmosis down a water potential gradient', unit: 'U1', topic: 'Cells' },
  ];

  it('pressing 1 picks the first option on the recognise step', () => {
    render(<FlashcardStudy mode="learn" cards={CARDS}
      subject={{ id: 's1', name: 'Biology' }} userId="u1" onExit={() => {}} />);
    fireEvent.keyDown(window, { key: '1' });
    // Either a hit ("Correct!") or a miss ("it will come back round") —
    // either way the keypress must have registered as an answer.
    expect(screen.queryByText('Correct!') || screen.queryByText('Not quite, it will come back round.')).toBeTruthy();
  });
});
