import { describe, it, expect } from 'vitest';
import { planDeckTopUp } from '../libraryTopUp.js';

const card = (front, extra = {}) => ({ front, back: 'b', ...extra });

describe('planDeckTopUp (Trello #209)', () => {
  it('adds the cards a regenerated deck gained', () => {
    const item = { cards: [card('What is a force?'), card('State Newton’s first law.')] };
    const mine = [card('What is a force?')];
    const { fresh, retired } = planDeckTopUp(item, mine);
    expect(fresh.map((c) => c.front)).toEqual(['State Newton’s first law.']);
    expect(retired).toEqual([]);
  });

  it('matches question text loosely, so whitespace and case changes are not new cards', () => {
    const item = { cards: [card('  what IS a   force? ')] };
    expect(planDeckTopUp(item, [card('What is a force?')]).fresh).toEqual([]);
  });

  it('retires old cards that left the deck, but never ones the student has studied', () => {
    const item = { cards: [card('New one')] };
    const unstudied = card('Old, never seen', { id: 'a', box: 1, lastSeen: null });
    const studiedCard = card('Old, worked on', { id: 'b', box: 3, lastSeen: 1700000000000 });
    const { retired } = planDeckTopUp(item, [unstudied, studiedCard]);
    expect(retired.map((c) => c.id)).toEqual(['a']);
  });

  it('leaves an unchanged deck, or one that only lost cards, alone', () => {
    const mine = [card('A'), card('B')];
    expect(planDeckTopUp({ cards: [card('A'), card('B')] }, mine)).toEqual({ fresh: [], retired: [] });
    expect(planDeckTopUp({ cards: [card('A')] }, mine)).toEqual({ fresh: [], retired: [] });
  });

  it('does not add the same new card twice', () => {
    const { fresh } = planDeckTopUp({ cards: [card('X'), card('x ')] }, []);
    expect(fresh).toHaveLength(1);
  });
});
