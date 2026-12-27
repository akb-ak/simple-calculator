import { describe, it, expect } from 'vitest';
import {
  nextPhase, phaseSeconds, remainingSeconds, formatClock, phaseLabel, DEFAULTS,
} from '../sessionTimer.js';

describe('pomodoro phases (Trello #529)', () => {
  it('follows work with a short break, and a break with work', () => {
    expect(nextPhase('work', 1)).toBe('break');
    expect(nextPhase('break', 1)).toBe('work');
    expect(nextPhase('longBreak', 4)).toBe('work');
  });

  it('puts the long break on the cycle boundary, not one block late', () => {
    // Four blocks per cycle: the long break follows the 4th and the 8th.
    expect(nextPhase('work', 4)).toBe('longBreak');
    expect(nextPhase('work', 8)).toBe('longBreak');
    expect(nextPhase('work', 3)).toBe('break');
    expect(nextPhase('work', 5)).toBe('break');
  });

  it('never offers a long break when cycles are switched off', () => {
    expect(nextPhase('work', 4, { cycle: 0 })).toBe('break');
  });

  it('refuses a zero-length phase, which would end the instant it began', () => {
    expect(phaseSeconds('work', { workMins: 0 })).toBe(60);
    expect(phaseSeconds('break', { breakMins: -5 })).toBe(60);
  });
});

describe('remainingSeconds', () => {
  it('is derived from the clock, so a throttled background tab stays true', () => {
    // Browsers throttle background timers hard — often to once a minute — so a
    // tick-decremented countdown comes back minutes slow. This reads the
    // actual elapsed time instead.
    const started = 1000;
    expect(remainingSeconds(started, 'work', started + 60_000)).toBe(24 * 60);
    expect(remainingSeconds(started, 'work', started + 25 * 60_000)).toBe(0);
  });

  it('clamps at zero rather than going negative', () => {
    expect(remainingSeconds(0, 'work', 99 * 60_000)).toBe(0);
  });

  it('handles a clock that jumps backwards', () => {
    expect(remainingSeconds(10_000, 'work', 0)).toBe(DEFAULTS.workMins * 60);
  });
});

describe('formatClock', () => {
  it('shows mm:ss with two-digit seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9)).toBe('0:09');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(25 * 60)).toBe('25:00');
  });

  it('grows to h:mm:ss past an hour', () => {
    expect(formatClock(3600)).toBe('1:00:00');
    expect(formatClock(3661)).toBe('1:01:01');
  });

  it('does not render a negative or missing value as nonsense', () => {
    expect(formatClock(-30)).toBe('0:00');
    expect(formatClock(undefined)).toBe('0:00');
  });
});

describe('phaseLabel', () => {
  it('names each phase for the student, not the code', () => {
    expect(phaseLabel('work')).toBe('Focus');
    expect(phaseLabel('break')).toBe('Break');
    expect(phaseLabel('longBreak')).toBe('Long break');
  });
});
