import { describe, it, expect } from 'vitest';
import { buildSmartMix } from '../smartMix.js';

/**
 * Trello #524 shipped topic-skipping for SubjectHub's own card lists, but the
 * flashcard burst in Today's plan (buildSmartMix) kept pulling from every
 * card regardless. A student who skips a topic specifically to stop seeing
 * it should not get it back via the burst.
 */
const english = { id: 'e', name: 'English Literature' };

const card = (id, topic) => ({
  id, subjectId: 'e', topic, unit: topic, front: 'f', back: 'b', box: 1,
});

describe('buildSmartMix flashcard burst respects skipped topics (Trello #524)', () => {
  it('drops cards from a skipped topic out of the burst', () => {
    const flashcards = [
      card('a1', 'Macbeth'),
      card('a2', 'Macbeth'),
      card('b1', 'An Inspector Calls'),
    ];
    const topics = [
      { id: 't1', subjectId: 'e', name: 'Macbeth', skipped: true },
      { id: 't2', subjectId: 'e', name: 'An Inspector Calls' },
    ];
    const { steps } = buildSmartMix({
      subjects: [english], flashcards, topics, targetMinutes: 60, today: '2026-09-14',
    });
    const step = steps.find((s) => s.type === 'flashcards');
    const cardTopics = step.cardIds.map((id) => flashcards.find((c) => c.id === id).topic);
    expect(cardTopics).not.toContain('Macbeth');
    expect(cardTopics).toContain('An Inspector Calls');
  });

  it('with no topics passed, behaves exactly as before (nothing skipped)', () => {
    const flashcards = [card('a1', 'Macbeth'), card('b1', 'An Inspector Calls')];
    const { steps } = buildSmartMix({
      subjects: [english], flashcards, targetMinutes: 60, today: '2026-09-14',
    });
    const step = steps.find((s) => s.type === 'flashcards');
    expect(step.cardIds.length).toBe(2);
  });
});
