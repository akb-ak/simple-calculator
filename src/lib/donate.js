/**
 * Donations — Ko-fi.
 *
 * Deliberately a plain link to the Ko-fi page rather than Ko-fi's Widget_2.js
 * embed. That widget injects a <script> from storage.ko-fi.com, which would let
 * a third-party CDN run arbitrary JS inside our origin — the same origin that
 * holds the signed-in student's Firebase ID token and all their study data. A
 * donate button is not worth that blast radius, and the widget's own styling
 * (Quicksand, fixed colours) doesn't match the app either. Opening the hosted
 * page in a new tab gets the identical outcome with none of it.
 *
 * Set VITE_DONATE_URL to the Ko-fi page. Unset disables the whole feature (no
 * button, no prompt) rather than shipping a donate button that leads nowhere.
 *
 * There is deliberately no timer or "seen" flag here any more (Trello #185).
 * The donation prompt used to open itself once a day on arrival; asking for
 * money before someone has done anything is the kind of nag that gets an app
 * closed. The button now earns attention by being visible instead of by
 * interrupting, and the once-a-week interruption budget goes to asking for
 * suggestions — see `lib/feedbackPrompt.js`.
 */

export const DONATE_URL = (import.meta.env.VITE_DONATE_URL || '').trim();

/** Suggested amount, purely for the UI copy. Ko-fi sets the real minimum. */
export const SUGGESTED_GBP = 3;

/**
 * TURNED OFF (24 September 2026): the Ko-fi page was deleted, so every "chip
 * in" button led to a dead page. The whole feature hides itself behind this
 * one check — button, dialog and prompt — so it is switched off here rather
 * than by deleting code that works and will be wanted again if donations come
 * back somewhere else.
 *
 * To bring it back: restore the line below and set VITE_DONATE_URL to the new
 * page.
 *
 *   export const donateConfigured = () => !!DONATE_URL;
 */
export const donateConfigured = () => false;

/**
 * Handles a ?donated=1 return.
 *
 * Unlike a Stripe Payment Link, Ko-fi has no configurable post-payment redirect
 * back to us on the free tier, so nothing triggers this automatically today. It
 * stays because the flag is also settable by hand ("I've donated" in the
 * dialog) and because a redirect can be pointed here later without a code
 * change. Either way this is not a verified receipt: it only silences the
 * prompt, and unlocks nothing, which is why it doesn't warrant a webhook.
 *
 * @returns {boolean} true when the URL carried the marker. The param is
 *   stripped regardless so a refresh or a shared link can't re-trigger it.
 */
export function consumeDonationReturn() {
  if (typeof window === 'undefined') return false;
  let hit = false;
  try {
    const url = new URL(window.location.href);
    hit = url.searchParams.get('donated') === '1';
    if (hit) {
      url.searchParams.delete('donated');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch { /* malformed URL, nothing to consume */ }
  return hit;
}

/** Open the Ko-fi page. noopener so the new tab can't reach back into ours. */
export function openDonatePage() {
  if (!DONATE_URL) return;
  window.open(DONATE_URL, '_blank', 'noopener,noreferrer');
}
