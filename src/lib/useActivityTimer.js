import { useCallback, useEffect, useRef, useState } from 'react';
import { attendedMs, toMinutes, IDLE_TIMEOUT_MS } from './activityTimer.js';

/**
 * Tracks attended time for a study activity (Trello #530).
 *
 * Pass `active: true` while the activity is on screen, then read `minutes`
 * when it finishes. Null means too little happened to be worth logging, so the
 * caller can fall back rather than record a spurious "1 min".
 *
 * Events go in a ref, not state: a tick per second would re-render every quiz
 * card for the whole session, and nothing on screen is driven by the running
 * total. The total is computed on demand instead.
 */
export default function useActivityTimer(active) {
  const events = useRef([]);
  const idleTimer = useRef(null);
  const paused = useRef(false);
  const [, force] = useState(0);

  const push = useCallback((type) => {
    events.current.push({ type, at: Date.now() });
  }, []);

  const pause = useCallback(() => {
    if (paused.current) return;
    paused.current = true;
    push('pause');
  }, [push]);

  const resume = useCallback(() => {
    if (!paused.current) return;
    paused.current = false;
    push('resume');
  }, [push]);

  // Any interaction resumes the clock and restarts the idle countdown.
  const poke = useCallback(() => {
    resume();
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(pause, IDLE_TIMEOUT_MS);
  }, [pause, resume]);

  useEffect(() => {
    if (!active) return undefined;

    events.current = [{ type: 'start', at: Date.now() }];
    paused.current = false;
    idleTimer.current = setTimeout(pause, IDLE_TIMEOUT_MS);

    const onVisibility = () => (document.visibilityState === 'hidden' ? pause() : poke());
    // passive: these only observe. capture: study screens stop propagation on
    // some keys, and a session that silently stopped counting because of that
    // would be worse than no timer at all.
    const opts = { passive: true, capture: true };
    const kinds = ['pointerdown', 'keydown', 'wheel', 'touchstart'];

    document.addEventListener('visibilitychange', onVisibility);
    for (const k of kinds) window.addEventListener(k, poke, opts);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      for (const k of kinds) window.removeEventListener(k, poke, opts);
      if (idleTimer.current) clearTimeout(idleTimer.current);
      events.current.push({ type: 'stop', at: Date.now() });
      force((n) => n + 1);
    };
  }, [active, pause, poke]);

  /** Whole minutes attended so far, or null if too short to log. */
  const readMinutes = useCallback(() => toMinutes(attendedMs(events.current, Date.now())), []);

  return readMinutes;
}
