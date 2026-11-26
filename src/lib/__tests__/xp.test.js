import { describe, it, expect } from 'vitest';
import { computeWeeklyXp, computeWeeklyCards, weekStartDate } from '../xp.js';

/**
 * Trello So2: the weekly league needs a stable, shared reset boundary and a
 * weekly-only XP figure that excludes the lifetime mastery bonus (which has
 * no date of its own to filter by).
 */
describe('weekStartDate', () => {
  it('is the Monday of the week, regardless of which day it is asked for', () => {
    // 2026-09-28 is a Monday; 2026-10-02 (Friday) and 2026-10-04 (Sunday) are
    // both in the week that starts on it.
    expect(weekStartDate(new Date('2026-09-28T00:00:00'))).toBe('2026-09-28');
    expect(weekStartDate(new Date('2026-10-02T23:00:00'))).toBe('2026-09-28');
    expect(weekStartDate(new Date('2026-10-04T12:00:00'))).toBe('2026-09-28');
    expect(weekStartDate(new Date('2026-10-05T00:00:01'))).toBe('2026-10-05');
  });
});

describe('computeWeeklyXp', () => {
  const now = new Date('2026-10-02T12:00:00'); // Friday of the 2026-09-28 week

  it('only counts activity dated within the current week', () => {
    const xp = computeWeeklyXp({
      attempts: [
        { awarded: 3, date: '2026-09-29' }, // this week
        { awarded: 5, date: '2026-09-20' }, // last week
      ],
      flashcardSessions: [
        { mode: 'quiz', got: 2, date: '2026-09-30' }, // this week
        { mode: 'quiz', got: 10, date: '2026-09-21' }, // last week
      ],
    }, now);
    // 3 marks * 8 + 2 quiz cards * 6 = 24 + 12
    expect(xp).toBe(36);
  });

  it('is zero with no activity this week, even with a long history', () => {
    const xp = computeWeeklyXp({
      attempts: [{ awarded: 100, date: '2026-01-01' }],
      flashcardSessions: [{ mode: 'write', got: 50, date: '2026-01-01' }],
    }, now);
    expect(xp).toBe(0);
  });
});

describe('computeWeeklyCards', () => {
  const now = new Date('2026-10-02T12:00:00'); // Friday of the 2026-09-28 week

  it('counts every card reviewed this week, right or wrong, unlike computeWeeklyXp', () => {
    const cards = computeWeeklyCards({
      flashcardSessions: [
        { total: 12, got: 3, date: '2026-09-30' }, // this week, mostly wrong
        { total: 8, got: 8, date: '2026-09-29' },  // this week, all correct
        { total: 20, got: 20, date: '2026-09-21' }, // last week
      ],
    }, now);
    expect(cards).toBe(20); // 12 + 8, not the `got` figures
  });

  it('is zero with no sessions this week', () => {
    expect(computeWeeklyCards({ flashcardSessions: [{ total: 50, date: '2026-01-01' }] }, now)).toBe(0);
  });

  it('is zero with no sessions at all', () => {
    expect(computeWeeklyCards({}, now)).toBe(0);
  });
});
