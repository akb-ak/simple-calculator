/**
 * Consent for the analytics identifier (Trello #507).
 *
 * The app stores a random per-visit code in sessionStorage (analyticsClient.js)
 * so it can tell "how do people get from A to B". Anonymous, never linked to an
 * account — but UK PECR regulation 6 is about *storing or accessing information
 * on someone's device*, not about whether that information is personal. Only
 * storage that is strictly necessary for a service the user asked for is
 * exempt, and knowing which pages are popular is not that. So it needs consent
 * before it is written, not an opt-out afterwards.
 *
 * That matters more here than on most sites: most of these users are under 18,
 * and the ICO's Children's Code asks for high privacy by DEFAULT. Defaulting a
 * child into analytics and making them find a switch is the thing the code
 * exists to stop.
 *
 * The practical consequence, which is deliberate and worth knowing: analytics
 * volume will fall, because until now everyone was counted unless they opted
 * out, and from now on only people who say yes are. The old numbers and the
 * new ones are not comparable.
 *
 * Pure and storage-guarded, so it can be tested and cannot take a page down in
 * a private window.
 */

const KEY = 'revizenai.consent.v1';

export const GRANTED = 'granted';
export const DENIED = 'denied';

/**
 * Global Privacy Control is a legally recognised opt-out signal. If the browser
 * sends it we treat the answer as given — and never ask, because asking after
 * someone has already said no is the dark pattern the rule is there to prevent.
 */
export function gpcEnabled(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  return nav?.globalPrivacyControl === true;
}

/** `granted`, `denied`, or null when they have not been asked yet. */
export function readConsent() {
  try {
    const v = localStorage.getItem(KEY);
    return v === GRANTED || v === DENIED ? v : null;
  } catch {
    // No storage means no identifier can be stored either, so nothing to allow.
    return null;
  }
}

export function setConsent(value) {
  if (value !== GRANTED && value !== DENIED) return;
  try { localStorage.setItem(KEY, value); } catch { /* private window */ }
}

export function clearConsent() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/**
 * Should the banner be shown?
 *
 * Only when they have genuinely not answered. A GPC browser has answered, so
 * it is never asked.
 */
export function shouldAskConsent(nav) {
  if (gpcEnabled(nav)) return false;
  return readConsent() === null;
}

/**
 * May the analytics identifier be stored?
 *
 * Needs an explicit yes. The Settings switch still works as a later no:
 * `analyticsOptOut` is checked too, so turning it off withdraws consent
 * without having to find this file.
 */
export function analyticsConsented(settings, nav) {
  if (gpcEnabled(nav)) return false;
  if (settings?.analyticsOptOut) return false;
  return readConsent() === GRANTED;
}
