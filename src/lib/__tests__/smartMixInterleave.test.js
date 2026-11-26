import { describe, it, expect } from 'vitest';
import { buildSmartMix } from '../smartMix.js';

/**
 * Trello S6: a flashcard burst used to be pure due-date order, which comes
 * out blocked by topic whenever one topic's cards happen to be due together
 * (the common case, since they were usually studied together). The burst
 * should mix topics instead.
 */
const maths = { id: 'm', name: 'Mathematics' };

// Topic A has every one of its cards more overdue than topic B's — a plain
// due-date sort would put all of A before any of B.
const card = (id, topic, daysOverdue) => ({
  id, subjectId: 'm', topic, unit: topic, front: 'f', back: 'b',
  fsrs: { due: new Date(Date.now() - daysOverdue * 86400000).toISOString() },
});

function burstStep(flashcards) {
  const { steps } = buildSmartMix({ subjects: [maths], flashcards, targetMinutes: 60, today: '2026-09-14' });
  return steps.find((s) => s.type === 'flashcards');
}

describe('buildSmartMix flashcard burst (Trello S6)', () => {
  it('interleaves topics instead of drilling one topic in a block', () => {
    const flashcards = [
      ...Array.from({ length: 6 }, (_, i) => card(`a${i}`, 'Topic A', 10 - i)),
      ...Array.from({ length: 4 }, (_, i) => card(`b${i}`, 'Topic B', 4 - i)),
    ];
    const step = burstStep(flashcards);
    const topics = step.cardIds.map((id) => flashcards.find((c) => c.id === id).topic);

    // Topic A is more overdue, so it still leads — but Topic B should show up
    // well before the burst runs out, not be crowded out entirely.
    expect(topics[0]).toBe('Topic A');
    expect(topics.slice(0, 4)).toContain('Topic B');
  });
});
