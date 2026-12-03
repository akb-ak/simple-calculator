// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// sharedDecks.js imports piClient.js, which imports firebase.js — not under
// test here, and a real Firebase init throws on a fake API key outside the
// browser (same workaround as push.test.js).
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const { shareableCards } = await import('../sharedDecks.js');

describe('shareableCards', () => {
  it('keeps only self-authored cards (no libraryItemId)', () => {
    const cards = [
      { front: 'a', back: '1' },
      { front: 'b', back: '2', libraryItemId: 'lib1' },
      { front: 'c', back: '3' },
    ];
    expect(shareableCards(cards)).toEqual([
      { front: 'a', back: '1' },
      { front: 'c', back: '3' },
    ]);
  });

  it('drops a card with no front or back', () => {
    const cards = [{ front: '', back: '2' }, { front: 'a', back: '' }, { front: 'x', back: 'y' }];
    expect(shareableCards(cards)).toEqual([{ front: 'x', back: 'y' }]);
  });

  it('carries card-type fields along but nothing else', () => {
    const cards = [{
      front: 'q', back: 'a', type: 'mcq', options: ['a', 'b'], explanation: 'why',
      id: 'keep-out', subjectId: 'keep-out-too', createdAt: 123,
    }];
    expect(shareableCards(cards)).toEqual([
      { front: 'q', back: 'a', type: 'mcq', options: ['a', 'b'], explanation: 'why' },
    ]);
  });

  it('returns an empty list for no cards', () => {
    expect(shareableCards([])).toEqual([]);
    expect(shareableCards(null)).toEqual([]);
  });
});
