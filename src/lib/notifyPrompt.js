/**
 * When to offer reminders (Trello #500).
 *
 * Everything needed for real push already existed — a service worker, VAPID
 * keys on the Pi, push_reminders.py, and subscribeToPush wired to a permission
 * request. The gap was that all of it sat inside the study-reminder row in
 * Settings, so a student would only ever find it by going looking for a thing
 * they did not know was there. Nothing ever asked.
 *
 * It asks now, but not the way most sites do. A permission prompt on first
 * load, before anyone knows what the app is, is the pattern browsers added
 * permanent blocking to defend against, and a child who taps Block has shut
 * the door for good — there is no second chance from inside the page. So:
 *
 *  - only after they have actually studied, so the offer means something
 *  - only once; dismissed is dismissed, and taking the offer ends it too
 *  - never when the browser has already been asked (granted or denied)
 *  - never when it cannot work at all
 *
 * Pure and storage-guarded so it can be tested and cannot break a page.
 */

const KEY = 'revizenai.notifyPromptDone';

/** Has this student already been offered reminders, or taken them up? */
export function notifyPromptSeen() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return true; }
}

/** Offered, or taken. Either way it is not offered again. */
export function markNotifyPromptSeen() {
  try { localStorage.setItem(KEY, '1'); } catch { /* private window */ }
}

export function resetNotifyPrompt() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/**
 * Should the offer be shown?
 *
 * `permission` is Notification.permission, passed in so this stays pure.
 * 'default' is the only value worth asking on: 'granted' means they already
 * have it and 'denied' cannot be undone from here, so showing anything would
 * be a dead end.
 */
export function shouldOfferReminders({ supported, permission, studiedDays = 0, seen = notifyPromptSeen() }) {
  if (!supported || seen) return false;
  if (permission !== 'default') return false;
  return studiedDays >= 1;
}
