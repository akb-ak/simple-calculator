/**
 * A durable queue for Pi writes that couldn't be sent.
 *
 * Why this exists: on 2 December the Pi was off for an unknown length of time
 * and every review a student did was silently thrown away. `updateFlashcard`
 * awaited `piPut` *before* touching local state, so when the Pi was gone the
 * request hung for 15 seconds, threw, and the card's new FSRS schedule was
 * never applied anywhere — not on the Pi, not on screen. Nobody was told.
 * The crash log filled with "PUT /flashcards/... timed out after 15s" and
 * "Load failed", which is the only reason we knew at all.
 *
 * A single Raspberry Pi in a house will go down again. The fix is for a write
 * to survive it: apply it locally at once, send it if we can, and keep it on
 * disk until it lands. The student's work is then only lost if they clear
 * their browser storage, rather than any time the Pi reboots.
 *
 * Deliberately not IndexedDB: these records are tiny and few, and
 * localStorage is synchronous, so a flush on `pagehide` can finish writing
 * before the tab dies.
 */

const KEY = 'revizenai.outbox.v1';
const MAX_ENTRIES = 500;       // a hard cap, so a long outage can't fill storage
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

let flushing = false;
let timer = null;

/** Read the queue. Storage can be unavailable or corrupt — never throw. */
export function readOutbox() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOutbox(entries) {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    // Quota or a private window. Dropping the queue is bad, but throwing here
    // would take the caller's optimistic update down with it, which is worse.
  }
}

export function outboxSize() {
  return readOutbox().length;
}

export function clearOutbox() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/**
 * Queue one write. PUTs to the same path are merged rather than stacked: a
 * card reviewed three times offline should send its final state once, not
 * replay three stale schedules in order.
 */
export function enqueueWrite(method, path, body) {
  const entries = readOutbox();
  const now = Date.now();
  const i = method === 'PUT' ? entries.findIndex((e) => e.method === 'PUT' && e.path === path) : -1;
  if (i >= 0) {
    entries[i] = { ...entries[i], body: { ...entries[i].body, ...body }, at: now };
  } else {
    entries.push({ method, path, body, at: now });
  }
  // Oldest first out if we somehow exceed the cap.
  writeOutbox(entries.slice(-MAX_ENTRIES));
}

/**
 * Try to send everything queued, oldest first.
 *
 * Stops at the first retryable failure: if the Pi is still down there is no
 * point walking the whole queue burning 15-second timeouts. A non-retryable
 * failure (a 4xx — the card was deleted, or this user no longer owns it)
 * drops that entry, because it will never succeed.
 */
export async function flushOutbox() {
  if (flushing) return { sent: 0, left: outboxSize() };
  const entries = readOutbox();
  if (!entries.length) return { sent: 0, left: 0 };

  flushing = true;
  let sent = 0;
  try {
    const { piPut, piPost } = await import('./piClient.js');
    const fresh = [...entries];
    while (fresh.length) {
      const entry = fresh[0];
      if (Date.now() - entry.at > MAX_AGE_MS) { fresh.shift(); continue; }
      try {
        if (entry.method === 'PUT') await piPut(entry.path, entry.body);
        else await piPost(entry.path, entry.body);
        fresh.shift();
        sent += 1;
      } catch (e) {
        if (e?.retryable) break;   // Pi still unreachable — keep the rest
        fresh.shift();             // permanently rejected — stop carrying it
      }
    }
    writeOutbox(fresh);
    return { sent, left: fresh.length };
  } catch {
    return { sent, left: outboxSize() };
  } finally {
    flushing = false;
  }
}

/**
 * Send now, and queue it if that fails. Never throws: the caller has already
 * applied the change locally, so a failure here is "not yet", not "lost".
 * Returns true when it went straight through.
 */
export async function sendOrQueue(method, path, body) {
  try {
    const { piPut, piPost } = await import('./piClient.js');
    if (method === 'PUT') await piPut(path, body);
    else await piPost(path, body);
    return true;
  } catch (e) {
    // A 4xx means this write is simply not acceptable, so queuing it would
    // retry something that can never succeed. Everything else is worth keeping.
    if (e?.retryable !== false) enqueueWrite(method, path, body);
    return false;
  }
}

/**
 * Retry whenever there's a reason to think the Pi is back: the browser
 * reports it is online again, the tab is looked at again, or five minutes
 * have passed. Safe to call more than once.
 */
export function startOutboxFlushing({ intervalMs = 5 * 60 * 1000 } = {}) {
  if (typeof window === 'undefined' || timer) return;
  const attempt = () => { flushOutbox(); };
  window.addEventListener('online', attempt);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') attempt();
  });
  timer = setInterval(attempt, intervalMs);
  attempt();
}

export function stopOutboxFlushing() {
  if (timer) { clearInterval(timer); timer = null; }
}
