import { describe, it, expect } from 'vitest';
import { groupForMatching } from '../matchBatches.js';

const id = (n) => ({ id: String(n) });
const make = (topic, n) => Array.from({ length: n }, (_, i) => ({ ...id(`${topic}-${i}`), topic }));
const identity = (a) => a;

describe('groupForMatching (Trello #523)', () => {
  it('keeps every card exactly once', () => {
    // Grouping, not filtering: a student must still meet the whole deck.
    const cards = [...make('A', 10), ...make('B', 7), ...make('C', 3)];
    const out = groupForMatching(cards, 4, identity);
    expect(out).toHaveLength(cards.length);
    expect(new Set(out.map((c) => c.id)).size).toBe(cards.length);
  });

  it('fills whole rounds from one topic', () => {
    const cards = [...make('A', 8), ...make('B', 8)];
    const out = groupForMatching(cards, 8, identity);
    for (let i = 0; i < out.length; i += 8) {
      const round = out.slice(i, i + 8);
      expect(new Set(round.map((c) => c.topic)).size).toBe(1);
    }
  });

  it('carries a remainder into the next topic instead of a short round', () => {
    // A four-card round is visibly easier than an eight-card one, and a
    // student would learn to rush the small ones.
    const cards = [...make('A', 10), ...make('B', 6)];
    const out = groupForMatching(cards, 8, identity);
    expect(out).toHaveLength(16);
    expect(out.slice(0, 8).every((c) => c.topic === 'A')).toBe(true);
    // The leftover two A cards ride along with B rather than standing alone.
    expect(out.slice(8).filter((c) => c.topic === 'A')).toHaveLength(2);
  });

  it('falls back to the plain order when there is no topic to group by', () => {
    const cards = [id(1), id(2), id(3), id(4), id(5), id(6), id(7), id(8), id(9)];
    expect(groupForMatching(cards, 4, identity).map((c) => c.id))
      .toEqual(cards.map((c) => c.id));
  });

  it('groups by unit when topic is missing', () => {
    const cards = [
      ...Array.from({ length: 4 }, (_, i) => ({ id: `u${i}`, unit: 'U1' })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: `v${i}`, unit: 'U2' })),
    ];
    const out = groupForMatching(cards, 4, identity);
    expect(new Set(out.slice(0, 4).map((c) => c.unit)).size).toBe(1);
  });

  it('handles decks smaller than a batch, and empty input', () => {
    expect(groupForMatching([id(1), id(2)], 8, identity)).toHaveLength(2);
    expect(groupForMatching([], 8, identity)).toEqual([]);
    expect(groupForMatching(undefined, 8, identity)).toEqual([]);
  });

  it('works without a shuffle function', () => {
    const cards = [...make('A', 8), ...make('B', 8)];
    expect(groupForMatching(cards, 8)).toHaveLength(16);
  });
});
