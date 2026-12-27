/**
 * The clock for an optional study timer during a session (Trello #529).
 *
 * Pure, so the awkward parts — what follows a work block, when a long break is
 * due, what happens when the tab was hidden across a boundary — are decided
 * here and tested without a component or a real clock.
 */

export const TIMER_MODES = ['off', 'stopwatch', 'countdown', 'pomodoro'];

export const DEFAULTS = {
  mode: 'off',
  workMins: 25,
  breakMins: 5,
  longBreakMins: 15,
  /** Work blocks before the long break. */
  cycle: 4,
};

/** Seconds a phase lasts, from the student's settings. */
export function phaseSeconds(phase, cfg = DEFAULTS) {
  const c = { ...DEFAULTS, ...cfg };
  if (phase === 'break') return Math.max(1, c.breakMins) * 60;
  if (phase === 'longBreak') return Math.max(1, c.longBreakMins) * 60;
  return Math.max(1, c.workMins) * 60;
}

/**
 * What comes after the phase that just ended.
 *
 * `completed` counts work blocks finished *including* the one just ending, so
 * the long break lands on the cycle boundary rather than one block late.
 */
export function nextPhase(phase, completed, cfg = DEFAULTS) {
  const c = { ...DEFAULTS, ...cfg };
  if (phase === 'work') {
    const due = c.cycle > 0 && completed > 0 && completed % c.cycle === 0;
    return due ? 'longBreak' : 'break';
  }
  return 'work';
}

/**
 * Remaining seconds for a phase that started at `startedAt`.
 *
 * Derived from timestamps rather than decremented on a tick, so a tab that was
 * backgrounded — where browsers throttle timers hard, often to once a minute —
 * comes back showing the true remaining time instead of however many ticks it
 * was allowed to run. Clamped at 0; never negative.
 */
export function remainingSeconds(startedAt, phase, now, cfg = DEFAULTS) {
  const total = phaseSeconds(phase, cfg);
  const elapsed = Math.floor(Math.max(0, (now - startedAt) / 1000));
  return Math.max(0, total - elapsed);
}

/** mm:ss, or h:mm:ss past an hour. Always two-digit seconds. */
export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const mm = hrs > 0 ? String(mins).padStart(2, '0') : String(mins);
  return `${hrs > 0 ? `${hrs}:` : ''}${mm}:${String(secs).padStart(2, '0')}`;
}

/** What to call the phase on screen. */
export function phaseLabel(phase) {
  if (phase === 'break') return 'Break';
  if (phase === 'longBreak') return 'Long break';
  return 'Focus';
}
