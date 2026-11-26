import { describe, it, expect } from 'vitest';
import { sessionModeFor } from '../studyMode.js';

const typeable = (i) => ({ id: `t${i}`, front: `What is organelle ${i}?`, back: 'Mitochondrion' });

// Both sides long, so there is no direction to ask this in that ends with the
// student typing something short — writePromptFor gives up on it.
const wordy = (i) => ({
  id: `w${i}`,
  front: `Explain, with reference to the equilibrium involved, why process ${i} shifts when the temperature of the system is raised.`,
  back: 'A long answer that runs well past anything a student could reasonably be asked to type out from memory in a revision session.',
});

describe('sessionModeFor', () => {
  it('asks the student to produce the answer when the deck can be typed', () => {
    expect(sessionModeFor([1, 2, 3, 4, 5].map(typeable))).toBe('write');
  });

  it('falls back to multiple choice for a deck of long definitions', () => {
    expect(sessionModeFor([1, 2, 3, 4, 5].map(wordy))).toBe('quiz');
  });

  it('will not start a typed round that would skip due cards', () => {
    // The typed round can't prompt for the essay answer, and would quietly
    // drop it — so the whole deck goes to a mode that asks about all of it.
    expect(sessionModeFor([...[1, 2, 3, 4].map(typeable), wordy(5)])).toBe('quiz');
  });

  it('flips only when the deck is too small for anything better', () => {
    // Quiz has no distractors to offer, and these can't be typed.
    expect(sessionModeFor([wordy(1), wordy(2)])).toBe('flashcard');
    expect(sessionModeFor([typeable(1)])).toBe('flashcard');
    expect(sessionModeFor([])).toBe('flashcard');
  });
});
