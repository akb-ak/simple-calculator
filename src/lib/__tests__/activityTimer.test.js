import { describe, it, expect } from 'vitest';
import { attendedMs, toMinutes, MIN_LOGGABLE_MS } from '../activityTimer.js';

const S = 1000;
const M = 60 * S;

describe('attendedMs (Trello #530)', () => {
  it('counts a straightforward session', () => {
    expect(attendedMs([{ type: 'start', at: 0 }, { type: 'stop', at: 12 * M }], 0))
      .toBe(12 * M);
  });

  it('does not count time while the tab was hidden', () => {
    // The whole point: 12 minutes of quiz either side of an hour at dinner is
    // a 12-minute session, not a 72-minute one.
    const ms = attendedMs([
      { type: 'start', at: 0 },
      { type: 'pause', at: 6 * M },
      { type: 'resume', at: 66 * M },
      { type: 'stop', at: 72 * M },
    ], 0);
    expect(ms).toBe(12 * M);
  });

  it('closes an activity that is still running, using now', () => {
    expect(attendedMs([{ type: 'start', at: 0 }], 5 * M)).toBe(5 * M);
  });

  it('ignores a repeated resume rather than double-counting', () => {
    // Two resumes with no pause between them must not restart the clock, or
    // the span between them is counted twice.
    expect(attendedMs([
      { type: 'start', at: 0 },
      { type: 'resume', at: 2 * M },
      { type: 'stop', at: 10 * M },
    ], 0)).toBe(10 * M);
  });

  it('ignores a pause with nothing running', () => {
    expect(attendedMs([
      { type: 'pause', at: 5 * M },
      { type: 'start', at: 10 * M },
      { type: 'stop', at: 12 * M },
    ], 0)).toBe(2 * M);
  });

  it('never returns negative time if the clock jumps backwards', () => {
    // System clock changes and DST are real; a negative session would corrupt
    // the review log in a way nothing downstream checks for.
    expect(attendedMs([{ type: 'start', at: 10 * M }, { type: 'stop', at: 0 }], 0)).toBe(0);
    expect(attendedMs([{ type: 'start', at: 10 * M }], 0)).toBe(0);
  });

  it('survives empty and missing input', () => {
    expect(attendedMs([], 0)).toBe(0);
    expect(attendedMs(undefined, 0)).toBe(0);
  });
});

describe('toMinutes', () => {
  it('returns null below the loggable floor, so the caller can fall back', () => {
    expect(toMinutes(0)).toBe(null);
    expect(toMinutes(MIN_LOGGABLE_MS - 1)).toBe(null);
    expect(toMinutes(undefined)).toBe(null);
  });

  it('never rounds a real session down to zero', () => {
    // "0 min" reads as the app failing to notice, and the student corrects it
    // by hand — which is the thing this exists to stop.
    expect(toMinutes(25 * S)).toBe(1);
    expect(toMinutes(29 * S)).toBe(1);
  });

  it('rounds to the nearest minute', () => {
    expect(toMinutes(12 * M)).toBe(12);
    expect(toMinutes(12 * M + 31 * S)).toBe(13);
    expect(toMinutes(12 * M + 29 * S)).toBe(12);
  });
});
