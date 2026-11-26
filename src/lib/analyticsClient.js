/**
 * Listens for page changes and clicks and batches anonymous usage events to
 * the Pi (see analytics.js for what is and isn't recorded, and why). Only runs
 * while someone is signed in and hasn't opted out.
 *
 * Watching 'hashchange' alone was not enough, and the first 90 days of data
 * showed it: 17 visits, a median of one page each, four page-to-page moves in
 * total, and nav buttons clicked fifteen times on pages that were never
 * recorded as opened. React Router moves between pages with history.pushState,
 * which fires no event at all, so only full page loads were ever counted.
 * Wrapping pushState/replaceState is what makes a route change observable
 * without every page having to report itself.
 */
import { createReviewLogger } from './reviewLog.js';
import { routeOf, controlLabel, viewEvent, clickEvent } from './analytics.js';

const VISIT_KEY = 'rv_visit';

// A random code for this visit (this tab, until it's closed). Never the
// account id, never stored anywhere that outlives the tab.
function visitId() {
  try {
    let v = sessionStorage.getItem(VISIT_KEY);
    if (!v) {
      v = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(VISIT_KEY, v);
    }
    return v;
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

let unsupported = false; // an older Pi without the route
const batcher = createReviewLogger({
  maxBatch: 40,
  flushMs: 15_000,
  send: async (events) => {
    if (unsupported) return;
    try {
      const { piPost } = await import('./piClient.js');
      await piPost('/analytics/batch', { events });
    } catch (e) {
      if (/→ 404/.test(e?.message || '')) { unsupported = true; return; }
      throw e;
    }
  },
});

// One event for "the URL changed", however it changed.
const LOCATION_EVENT = 'rv:locationchange';
let historyPatched = false;

function patchHistory() {
  if (historyPatched || typeof history === 'undefined') return;
  historyPatched = true;
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    if (typeof original !== 'function') continue;
    history[name] = function patched(...args) {
      const result = original.apply(this, args);
      try { window.dispatchEvent(new Event(LOCATION_EVENT)); } catch { /* ignore */ }
      return result;
    };
  }
}

let running = null;

export function startAnalytics() {
  if (running || typeof window === 'undefined') return;
  const visit = visitId();
  let current = routeOf(window.location.hash);
  batcher.log(viewEvent(visit, current, null));

  const onRoute = () => {
    // pushState updates the URL before React renders, so read it fresh each time.
    const next = routeOf(window.location.hash);
    if (next === current) return;
    batcher.log(viewEvent(visit, next, current));
    current = next;
  };
  const onClick = (e) => {
    const label = controlLabel(e.target, current);
    if (label) batcher.log(clickEvent(visit, current, label));
  };
  const onHide = () => { if (document.visibilityState === 'hidden') batcher.flush(); };

  patchHistory();
  window.addEventListener('hashchange', onRoute);   // back/forward, typed URLs
  window.addEventListener('popstate', onRoute);
  window.addEventListener(LOCATION_EVENT, onRoute); // router navigation
  document.addEventListener('click', onClick, true);
  document.addEventListener('visibilitychange', onHide);
  running = () => {
    window.removeEventListener('hashchange', onRoute);
    window.removeEventListener('popstate', onRoute);
    window.removeEventListener(LOCATION_EVENT, onRoute);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onHide);
  };
}

/** Stop listening. On opt-out, anything not yet sent is thrown away, not sent. */
export function stopAnalytics({ discard = false } = {}) {
  if (running) { running(); running = null; }
  if (discard) batcher.clear(); else batcher.flush();
}
