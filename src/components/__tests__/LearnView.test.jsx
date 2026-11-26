// @vitest-environment jsdom
/**
 * Regression tests for Learn mode (Trello #168).
 *
 * The bug these exist for: the question type was derived from the card's
 * progress, and answering bumps that progress immediately — so the moment you
 * picked a multiple-choice answer, the options were replaced by a text box for
 * the *next* stage while "Correct!" was still on screen, and that box was
 * disabled, which is why typing appeared not to work at all.
 *
 * Pure-function tests could never have caught it. These drive the real
 * component.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import FlashcardStudy from '../FlashcardStudy.jsx';

const updateFlashcard = vi.fn();
const recordFlashcardSession = vi.fn();

vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({ updateFlashcard, recordFlashcardSession }),
}));
// Confetti and audio both reach for browser APIs jsdom doesn't have, and
// neither is what's under test.
vi.mock('../../lib/confetti.js', () => ({ sparkBurst: () => {}, confettiScore: () => {} }));
vi.mock('../../lib/sfx.js', () => ({ playSfx: () => {}, setSfxEnabled: () => {} }));
vi.mock('../MiniLeaderboard.jsx', () => ({ default: () => null }));

// Short answers on both sides, so every card is eligible for the typed stage.
const CARDS = [
  { id: 'a', front: 'Powerhouse of the cell', back: 'Mitochondria', unit: 'U1', topic: 'Cells' },
  { id: 'b', front: 'Site of photosynthesis', back: 'Chloroplast', unit: 'U1', topic: 'Cells' },
  { id: 'c', front: 'Controls the cell', back: 'Nucleus', unit: 'U1', topic: 'Cells' },
  { id: 'd', front: 'Water movement', back: 'Osmosis', unit: 'U1', topic: 'Cells' },
];

const renderLearn = () =>
  render(<FlashcardStudy mode="learn" cards={CARDS} subject={{ id: 's1', name: 'Biology' }}
    userId="u1" onExit={() => {}} />);

/** The answer currently being asked for, read off the prompt on screen. */
const askedCard = () => CARDS.find((c) => screen.queryByText(c.front));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('Learn mode', () => {
  it('starts on multiple choice, not a text box', () => {
    renderLearn();
    expect(screen.getByText('Recognise')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Type the answer')).toBeNull();
  });

  it('keeps the multiple choice on screen while the feedback is showing', () => {
    renderLearn();
    const card = askedCard();
    fireEvent.click(screen.getByText(card.back));

    // This is the regression: before the fix, answering swapped the options for
    // a disabled text box belonging to the next stage.
    expect(screen.getByText('Correct!')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Type the answer')).toBeNull();
    expect(screen.getByText('Recognise')).toBeTruthy();
  });

  it('clears the feedback when it moves on', () => {
    renderLearn();
    fireEvent.click(screen.getByText(askedCard().back));
    expect(screen.getByText('Correct!')).toBeTruthy();

    fireEvent.click(screen.getByText('Next'));
    expect(screen.queryByText('Correct!')).toBeNull();
  });

  it('auto-advances a correct answer after a beat', () => {
    renderLearn();
    fireEvent.click(screen.getByText(askedCard().back));
    expect(screen.getByText('Correct!')).toBeTruthy();

    act(() => { vi.advanceTimersByTime(1200); });
    expect(screen.queryByText('Correct!')).toBeNull();
  });

  it('leaves a wrong answer up to be read rather than auto-advancing', () => {
    renderLearn();
    const card = askedCard();
    const wrong = CARDS.find((c) => c.id !== card.id).back;
    fireEvent.click(screen.getByText(wrong));

    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByText(/Not quite/)).toBeTruthy();
  });

  it('asks for the typed answer on the second pass, and accepts typing', () => {
    renderLearn();

    // Answer correctly until a card comes back round for its typed stage. The
    // requeue gap means that happens partway through the deck, not after it.
    for (let n = 0; n < 20 && !screen.queryByPlaceholderText('Type the answer'); n++) {
      fireEvent.click(screen.getByText(askedCard().back));
      fireEvent.click(screen.getByText('Next'));
    }

    const box = screen.getByPlaceholderText('Type the answer');
    expect(screen.getByText('From memory')).toBeTruthy();
    expect(box.disabled).toBe(false);

    const card = askedCard();
    fireEvent.change(box, { target: { value: card.back } });
    expect(box.value).toBe(card.back);

    fireEvent.click(screen.getByText('Check'));
    expect(screen.getByText('Correct!')).toBeTruthy();
  });
});
