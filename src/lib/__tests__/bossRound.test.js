// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  cardsThisWeek, canPlayBossRound, pickBossRoundCards,
  recordBossRound, scoreToBeat, thisWeekRecord, weekKey,
} from '../bossRound.js';

const DAY_MS = 86_400_000;
const now = Date.UTC(2026, 9, 2); // 2026-10-02

beforeEach(() => { localStorage.clear(); });

describe('cardsThisWeek', () => {
  it('keeps only cards seen in the last 7 days', () => {
    const cards = [
      { id: 'a', lastSeen: now - 2 * DAY_MS },
      { id: 'b', lastSeen: now - 10 * DAY_MS },
      { id: 'c', lastSeen: null },
      { id: 'd' },
    ];
    expect(cardsThisWeek(cards, now).map((c) => c.id)).toEqual(['a']);
  });
});

describe('canPlayBossRound', () => {
  it('needs at least 4 reviewed cards', () => {
    const few = Array.from({ length: 3 }, (_, i) => ({ id: `${i}`, lastSeen: now }));
    const enough = Array.from({ length: 4 }, (_, i) => ({ id: `${i}`, lastSeen: now }));
    expect(canPlayBossRound(few, now)).toBe(false);
    expect(canPlayBossRound(enough, now)).toBe(true);
  });
});

describe('pickBossRoundCards', () => {
  it('caps at 25 cards drawn only from this week', () => {
    const thisWeek = Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, lastSeen: now }));
    const stale = [{ id: 'old', lastSeen: now - 30 * DAY_MS }];
    const picked = pickBossRoundCards([...thisWeek, ...stale], now);
    expect(picked.length).toBe(25);
    expect(picked.every((c) => c.id.startsWith('w'))).toBe(true);
  });
});

describe('weekly history (plan L6)', () => {
  it('has nothing to beat and no record on a first play', () => {
    expect(scoreToBeat('u1', now)).toBeNull();
    expect(thisWeekRecord('u1', now)).toBeNull();
  });

  it('records this week\'s score and offers it back as this week\'s record', () => {
    recordBossRound('u1', 8, 10, now);
    expect(thisWeekRecord('u1', now)).toEqual({ weekKey: weekKey(now), got: 8, total: 10 });
    // Not yet "last week" — a week that's still in progress isn't a target to beat.
    expect(scoreToBeat('u1', now)).toBeNull();
  });

  it('replaying the same week overwrites that week\'s own attempt', () => {
    recordBossRound('u1', 5, 10, now);
    recordBossRound('u1', 9, 10, now);
    expect(thisWeekRecord('u1', now)).toEqual({ weekKey: weekKey(now), got: 9, total: 10 });
  });

  it('a prior week\'s score becomes this week\'s target', () => {
    const lastWeek = now - 8 * DAY_MS;
    recordBossRound('u1', 6, 10, lastWeek);
    expect(scoreToBeat('u1', now)).toEqual({ weekKey: weekKey(lastWeek), got: 6, total: 10 });
    expect(thisWeekRecord('u1', now)).toBeNull();
  });

  it('keeps students\' histories separate', () => {
    recordBossRound('u1', 10, 10, now);
    expect(thisWeekRecord('u2', now)).toBeNull();
  });

  // Trello #537: saveHistory appends (oldest first) and keeps the last two,
  // so with two stored weeks and the current week matching neither, the
  // target should be the MORE recent of the two, not whichever was stored
  // first.
  it('with two stored weeks, offers the more recent one as the target', () => {
    const twoWeeksAgo = now - 15 * DAY_MS;
    const lastWeek = now - 8 * DAY_MS;
    recordBossRound('u1', 10, 20, twoWeeksAgo);
    recordBossRound('u1', 15, 20, lastWeek);
    expect(scoreToBeat('u1', now)).toEqual({ weekKey: weekKey(lastWeek), got: 15, total: 20 });
  });
});
