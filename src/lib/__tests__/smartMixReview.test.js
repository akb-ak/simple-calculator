import { describe, it, expect } from 'vitest';
import { buildSmartMix } from '../smartMix.js';

const maths = { id: 'm', name: 'Mathematics' };
const algebra = { id: 't1', subjectId: 'm', name: 'Algebra and functions', unit: 'AS 1', estTime: 6 };

const card = (id, topic, unit) => ({ id, subjectId: 'm', topic, unit, front: 'f', back: 'b' });

function reviewStep(flashcards) {
  const { steps } = buildSmartMix({
    queue: [algebra], subjects: [maths], flashcards, targetMinutes: 60, today: '2026-09-14',
  });
  return steps.find((s) => s.type === 'review');
}

describe('buildSmartMix review steps (Trello #199)', () => {
  it('drills the cards for the topic being reviewed', () => {
    const step = reviewStep([card('a', 'Algebra and functions', 'AS 1'), card('x', 'Kinematics', 'A2 2')]);
    expect(step.cardIds).toEqual(['a']);
  });

  it('never fills a topic review with cards from another unit', () => {
    // The only Maths card is A2 Mechanics: a review of AS algebra used to
    // drill it anyway, via the whole-subject fallback.
    const step = reviewStep([card('x', 'Impulse and momentum', 'A2 2 (Mechanics (advanced))')]);
    expect(step.cardIds).toEqual([]);
  });
});
