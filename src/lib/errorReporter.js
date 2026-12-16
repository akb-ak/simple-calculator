/**
 * Client crash reporting.
 *
 * Without this you find out the app is broken from the feedback board, if at
 * all — and only from the students confident enough to report it. A fault that
 * hits one browser or one code path is otherwise invisible.
 *
 * Reports go to our own Pi rather than Sentry or similar. A crash report from a
 * schools app carries whatever happened to be on screen, and every third party
 * it touches is another processor to name in the privacy notice and another
 * place a student's work ends up. This keeps it inside the same boundary as the
 * rest of their data.
 *
 * Three rules, because a reporter that misbehaves is worse than none:
 *  • It never throws. An error in the error handler is how you lose the
 *    original error.
 *  • It never blocks. Reports are fire-and-forget.
 *  • It never floods. A component crashing in a render loop would otherwise
 *    fire thousands of times a minute; identical faults are sent once per
 *    session and the whole reporter has a hard ceiling.
 */
import { piPost } from './piClient.js';
import { isStaleBuildError } from './staleBuild.js';

// Vite substitutes this at build time; it maps a crash to a release.
const BUILD = import.meta.env?.VITE_BUILD_ID || 'dev';

const MAX_PER_SESSION = 12;
let sent = 0;
const seen = new Set();
let enabled = false;

/** Strip anything that identifies a person or a specific piece of work. */
function safeRoute() {
  try {
    // Hash routes carry record ids (/topic/abc123). The shape of the route is
    // what's diagnostic; the id is somebody's revision.
    const path = (window.location.hash || '').replace(/^#/, '') || '/';
    return path.replace(/\/[A-Za-z0-9_-]{12,}/g, '/:id');
  } catch { return '?'; }
}

/** Group repeats of the same fault: message + the first frame that is ours. */
function fingerprint(message, stack) {
  const frame = String(stack || '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.includes('/assets/') || l.includes('/src/')) || '';
  return `${String(message).slice(0, 160)} @ ${frame.slice(0, 120)}`;
}

/**
 * Report one error. Safe to call from anywhere, including an error boundary
 * that is itself mid-crash.
 */
/**
 * Is this a condition the app already handles, rather than a bug?
 *
 * Two kinds fill the crash list without ever being actionable (Trello #505):
 *
 *  - A Pi write that could not be sent. piClient tags these `retryable` and
 *    writeOutbox keeps them on disk and sends them when the Pi answers, so by
 *    the time one is reported it has already been dealt with. The Pi being
 *    briefly unreachable is an operational fact, not a crash, and the student
 *    loses nothing.
 *  - A chunk that failed to load because a deploy landed mid-session.
 *    lazyPage retries and then reloads onto the current build.
 *
 * The Pi drops both from Trello already (CRASH_NOISE in server.py), but they
 * were still stored and still shown in the admin list, which is where they
 * were noticed. Dropping them here stops them at source. The Pi-side filter
 * stays as the second line, because older bundles still report them.
 */
function isHandled(error) {
  if (error?.retryable === true) return true;          // piClient, see above
  return isStaleBuildError(error);
}

export function reportError(error, kind = 'error', extra = {}) {
  try {
    if (!enabled || sent >= MAX_PER_SESSION) return;
    if (isHandled(error)) return;
    const message = String(error?.message || error || 'Unknown error').slice(0, 500);
    const stack = String(error?.stack || '').slice(0, 4000);
    const fp = fingerprint(message, stack);
    if (seen.has(fp)) return;     // one report per distinct fault per session
    seen.add(fp);
    sent += 1;

    piPost('/client-errors', {
      message,
      stack,
      fingerprint: fp,
      kind,
      route: safeRoute(),
      build: BUILD,
      agent: String(navigator.userAgent || '').slice(0, 300),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      ...extra,
    }).catch(() => { /* the report failing must never surface to a student */ });
  } catch { /* see above: never throw from the thing that reports throws */ }
}

/**
 * Start listening. Called once the user is signed in, because the endpoint is
 * authenticated — anonymous crash reporting would mean an unauthenticated write
 * endpoint, which is a much worse trade than missing pre-auth crashes.
 */
export function startErrorReporting() {
  if (enabled) return;
  enabled = true;

  window.addEventListener('error', (e) => {
    // Failed <img>/<script> loads also fire this with no error object; those
    // are noise, not crashes.
    if (!e?.error) return;
    reportError(e.error, 'uncaught');
  });

  window.addEventListener('unhandledrejection', (e) => {
    reportError(e?.reason, 'unhandled-rejection');
  });
}

/** Stop on sign-out, so a shared machine doesn't attribute crashes to whoever is next. */
export function stopErrorReporting() {
  enabled = false;
}
