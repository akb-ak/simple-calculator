// @vitest-environment jsdom
/**
 * Trello C6: a worked-example card's steps fade progressively — the first
 * pass shows everything, then getting through with no peeking hides one more
 * step next time, peeking un-hides one. Not auto-graded (no single right
 * answer to compare a multi-step working against), so the student's own
 * "Show this step" clicks are the signal.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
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

const makeCard = (fadeLevel) => ({
  id: 'w1', front: 'Solve \\(2x + 4 = 10\\)', back: 'x = 3',
  unit: 'U1', topic: 'Equations', type: 'worked', fadeLevel,
  steps: ['Subtract 4 from both sides: 2x = 6', 'Divide both sides by 2: x = 3'],
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Worked examples mode', () => {
  it('shows every step on the first pass and fades one in after finishing it', () => {
    render(<FlashcardStudy mode="worked" cards={[makeCard(0)]}
      subject={{ id: 's1', name: 'Maths' }} userId="u1" onExit={() => {}} />);

    // Nothing hidden yet: both steps are visible text, no "Show this step".
    expect(screen.getByText(/Subtract 4/)).toBeTruthy();
    expect(screen.getByText(/Divide both sides/)).toBeTruthy();
    expect(screen.queryByText('Show this step')).toBeNull();

    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText(/First pass/)).toBeTruthy();
    fireEvent.click(screen.getByText('Finish'));
    expect(updateFlashcard).toHaveBeenCalledWith('w1', { fadeLevel: 1 });
  });

  it('un-fades a step when the student has to peek', () => {
    render(<FlashcardStudy mode="worked" cards={[makeCard(1)]}
      subject={{ id: 's1', name: 'Maths' }} userId="u1" onExit={() => {}} />);

    // fadeLevel 1 of 2 steps: the last step is hidden behind a reveal button.
    expect(screen.getByText(/Subtract 4/)).toBeTruthy();
    fireEvent.click(screen.getByText('Show this step'));
    expect(screen.getByText(/Divide both sides/)).toBeTruthy();

    fireEvent.click(screen.getByText("I've worked it through"));
    expect(screen.getByText(/Peeked at 1 step/)).toBeTruthy();
    fireEvent.click(screen.getByText('Finish'));
    expect(updateFlashcard).toHaveBeenCalledWith('w1', { fadeLevel: 0 });
  });

  it('fades another step in when no peeking was needed', () => {
    render(<FlashcardStudy mode="worked" cards={[makeCard(1)]}
      subject={{ id: 's1', name: 'Maths' }} userId="u1" onExit={() => {}} />);

    fireEvent.click(screen.getByText("I've worked it through"));
    expect(screen.getByText(/No peeking needed/)).toBeTruthy();
    fireEvent.click(screen.getByText('Finish'));
    expect(updateFlashcard).toHaveBeenCalledWith('w1', { fadeLevel: 2 });
  });
});

describe('Study mode picker', () => {
  it('only offers Worked examples when the deck actually has one', () => {
    render(<FlashcardStudy cards={[{ id: 'a', front: 'f', back: 'b', unit: 'U1', topic: 'T1' }]}
      subject={{ id: 's1', name: 'Maths' }} userId="u1" onExit={() => {}} />);
    expect(screen.queryByText('Worked examples')).toBeNull();
  });

  it('offers Worked examples once the deck has a valid worked card', () => {
    render(<FlashcardStudy cards={[makeCard(0)]}
      subject={{ id: 's1', name: 'Maths' }} userId="u1" onExit={() => {}} />);
    expect(screen.getByText('Worked examples')).toBeTruthy();
  });
});
