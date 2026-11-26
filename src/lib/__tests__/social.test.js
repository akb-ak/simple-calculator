import { describe, it, expect, vi } from 'vitest';
import dayjs from 'dayjs';

// computeFriendStreak is a pure function, but social.js also sets up
// Firestore collection refs at module scope — mock firebase.js the same way
// push.test.js does so importing the module doesn't need a real config.
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const { computeFriendStreak, RECENT_STUDY_DAYS_WINDOW } = await import('../social.js');

// Dates relative to today, so the tests don't rot (same pattern as stats.test.js).
const ago = (n) => dayjs().startOf('day').subtract(n, 'day').format('YYYY-MM-DD');
const run = (from, count) => Array.from({ length: count }, (_, i) => ago(from + i));

describe('computeFriendStreak', () => {
  it('counts a mutual run ending today', () => {
    // Both studied today and yesterday.
    expect(computeFriendStreak(run(0, 2), run(0, 2))).toBe(2);
  });

  it('is zero when only one side studied today and there is no shared history', () => {
    expect(computeFriendStreak([ago(0)], [])).toBe(0);
  });

  it('does not reset first thing in the morning before either has studied', () => {
    // Both studied yesterday, neither has opened the app yet today.
    expect(computeFriendStreak([ago(1)], [ago(1)])).toBe(1);
  });

  it('a one-day gap with no overlap breaks the run rather than bridging it', () => {
    // Both studied today and 2 days ago, but not yesterday (gap(1) missing
    // from both) — the older overlapping day must not extend today's run
    // across the gap, unlike computeStreak()'s freeze bridging.
    const mine = [ago(0), ago(2)];
    const theirs = [ago(0), ago(2)];
    expect(computeFriendStreak(mine, theirs)).toBe(1);
  });

  it('counts only days where BOTH studied, not the union', () => {
    // I studied every day for a week, friend only studied today — the
    // streak is bounded by the weaker side.
    expect(computeFriendStreak(run(0, 7), [ago(0)])).toBe(1);
  });

  it('is capped by the rolling window either side actually stores', () => {
    // recentStudyDays only ever holds RECENT_STUDY_DAYS_WINDOW days (see
    // social.js), so even a genuinely longer mutual streak can't be read
    // back past that — a trade-off of having no permanent shared state,
    // not a bug in computeFriendStreak() itself.
    const longRun = run(0, RECENT_STUDY_DAYS_WINDOW + 10);
    expect(computeFriendStreak(longRun, longRun)).toBe(longRun.length);

    const windowed = longRun.slice(0, RECENT_STUDY_DAYS_WINDOW);
    expect(computeFriendStreak(windowed, windowed)).toBe(RECENT_STUDY_DAYS_WINDOW);
  });

  it('handles empty input without throwing', () => {
    expect(computeFriendStreak([], [])).toBe(0);
    expect(computeFriendStreak(undefined, undefined)).toBe(0);
  });
});
