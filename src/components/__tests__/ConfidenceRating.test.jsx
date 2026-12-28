// @vitest-environment jsdom
/**
 * Trello L3: a confidence rating given before the flip reveals the answer,
 * logged with the review so a weekly calibration note can later say "you
 * were sure and wrong on N cards". Purely optional — the card still flips
 * unrated if the student just taps it, exactly as before this existed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import FlashcardStudy from '../FlashcardStudy.jsx';
import { reviewLogger } from '../../lib/reviewLogClient.js';

const updateFlashcard = vi.fn();
const recordFlashcardSession = vi.fn();

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({ updateFlashcard, recordFlashcardSession, reportCard: vi.fn() }),
}));
vi.mock('../../lib/confetti.js', () => ({ sparkBurst: () => {}, confettiScore: () => {} }));
vi.mock('../../lib/sfx.js', () => ({ playSfx: () => {}, setSfxEnabled: () => {} }));
vi.mock('../MiniLeaderboard.jsx', () => ({ default: () => null }));

const CARDS = [
  { id: 'a', front: 'Powerhouse of the cell', back: 'Mitochondria', unit: 'U1', topic: 'Cells' },
  { id: 'b', front: 'Site of photosynthesis', back: 'Chloroplast', unit: 'U1', topic: 'Cells' },
];

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Flashcard confidence rating', () => {
  it('flips and logs the rating when a confidence chip is tapped', () => {
    const logSpy = vi.spyOn(reviewLogger, 'log');
    render(<FlashcardStudy mode="flashcard" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    fireEvent.click(screen.getAllByText('Sure')[0]);
    // Flipped straight to the answer — no separate tap needed.
    expect(screen.getByText('Mitochondria')).toBeTruthy();

    fireEvent.click(screen.getByText('Got it'));
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ confidence: 'sure', correct: true }));
    logSpy.mockRestore();
  });

  it('still flips unrated on a plain tap, same as before', () => {
    render(<FlashcardStudy mode="flashcard" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    fireEvent.click(screen.getByLabelText('Show answer'));
    expect(screen.getByText('Mitochondria')).toBeTruthy();
  });
});

// Trello #534: confidence was only ever collected in flip mode, which the
// real deck sizes mean almost no planned session lands in — quiz and write
// need to collect it too, or the calibration feature has barely any data.
describe('Quiz mode confidence rating (Trello #534)', () => {
  it('logs the rating given before an option is picked', () => {
    const logSpy = vi.spyOn(reviewLogger, 'log');
    render(<FlashcardStudy mode="quiz" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const shown = CARDS.find((c) => screen.queryByText(c.front));
    fireEvent.click(screen.getAllByText('Sure')[0]);
    fireEvent.click(screen.getByText(shown.back));
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ confidence: 'sure', correct: true }));
    logSpy.mockRestore();
  });

  it('still grades an unrated pick, same as before', () => {
    const logSpy = vi.spyOn(reviewLogger, 'log');
    render(<FlashcardStudy mode="quiz" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const shown = CARDS.find((c) => screen.queryByText(c.front));
    fireEvent.click(screen.getByText(shown.back));
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ confidence: null, correct: true }));
    logSpy.mockRestore();
  });
});

describe('Write mode confidence rating (Trello #534)', () => {
  it('logs the rating given before Check reveals the answer', () => {
    const logSpy = vi.spyOn(reviewLogger, 'log');
    render(<FlashcardStudy mode="write" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
      userId="u1" onExit={() => {}} />);

    const shown = CARDS.find((c) => screen.queryByText(c.front));
    fireEvent.click(screen.getAllByText('Sure')[0]);
    fireEvent.change(screen.getByPlaceholderText('Your answer'), { target: { value: shown.back } });
    fireEvent.click(screen.getByText('Check'));
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ confidence: 'sure', correct: true }));
    logSpy.mockRestore();
  });
});
