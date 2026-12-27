/**
 * How long a study activity actually took (Trello #530).
 *
 * The rating dialog asked "time spent" and defaulted to `estTime || 20` — an
 * estimate written when the topic was created, not anything the student did.
 * That number is not cosmetic: it feeds the review log, the stats page and the
 * weekly recap, so every session silently recorded a guess.
 *
 * Wall-clock from start to finish is the obvious measure and the wrong one. A
 * student opens a quiz, goes for dinner, comes back and finishes: an hour and
 * a half of "study" lands in their stats, their average session time is
 * nonsense, and the one number they might have been proud of is a lie. Worse,
 * it is not recoverable — nothing downstream can tell a real 90-minute session
 * from an abandoned one.
 *
 * So this counts *attended* time:
 *   - the clock stops when the tab is hidden, and resumes when it comes back;
 *   - it stops after IDLE_TIMEOUT_MS with no interaction, even on a visible
 *     tab, which covers walking away with the laptop open;
 *   - any interaction resumes it.
 *
 * The bias is deliberately toward under-counting. A student who really did sit
 * there for 40 minutes and gets credited with 38 has lost nothing. One
 * credited with 90 for a 12-minute quiz has had their record corrupted.
 */

/** No keyboard or pointer activity for this long and the clock pauses. */
export const IDLE_TIMEOUT_MS = 3 * 60 * 1000;

/** Below this, an activity is noise rather than study. */
export const MIN_LOGGABLE_MS = 20 * 1000;

/**
 * Fold a list of timeline events into attended milliseconds.
 *
 * Pure, so the awkward cases — hidden before any resume, two pauses in a row,
 * an unterminated final run — are testable without a browser.
 *
 * @param {{type:'start'|'pause'|'resume'|'stop', at:number}[]} events
 * @param {number} now  used to close an activity that is still running
 */
export function attendedMs(events, now) {
  let total = 0;
  let runningSince = null;
  for (const e of events || []) {
    if (e.type === 'start' || e.type === 'resume') {
      // Already running: a second resume must not restart the clock, or a
      // pair of resumes would double-count the span between them.
      if (runningSince == null) runningSince = e.at;
    } else if (e.type === 'pause' || e.type === 'stop') {
      if (runningSince != null) {
        total += Math.max(0, e.at - runningSince);
        runningSince = null;
      }
    }
  }
  if (runningSince != null) total += Math.max(0, (now ?? runningSince) - runningSince);
  return total;
}

/**
 * Attended milliseconds as the whole minutes to show the student.
 *
 * Rounds to nearest, with a floor of 1 for anything worth logging at all: a
 * 40-second burst that reads "0 min" looks like the app failed to notice, and
 * the student corrects it by hand — which is the thing this is here to stop.
 */
export function toMinutes(ms) {
  if (!ms || ms < MIN_LOGGABLE_MS) return null;
  return Math.max(1, Math.round(ms / 60000));
}
