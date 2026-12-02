/**
 * Where a teacher goes to pay for a class licence.
 *
 * Switched off until configured, the same way donate.js is: no checkout
 * button appears anywhere until VITE_BILLING_URL is set, so this can ship
 * safely before any payment provider exists. Nothing here touches card
 * details — it hands off to a hosted Stripe Checkout or Payment Link and the
 * provider does the rest. We never see a card number.
 *
 * To switch it on:
 *   1. Create a Stripe Payment Link or Checkout Session for the class plan.
 *   2. Set VITE_BILLING_URL to it and redeploy.
 *   3. Point a Stripe webhook at the Pi, which writes licences/{groupId}
 *      with the admin SDK. Clients can only ever read that document
 *      (firestore.rules) — a client able to write it could licence itself
 *      for free.
 *
 * The webhook needs to know WHICH class was paid for. That is what
 * `client_reference_id` carries: checkoutUrlFor() puts the group id there,
 * Stripe echoes it back on checkout.session.completed, and the handler
 * writes the licence against exactly that group. Without it a payment cannot
 * be matched to a class and the money arrives attached to nothing.
 */

const BILLING_URL = (import.meta.env?.VITE_BILLING_URL || '').trim();

/** No checkout is offered anywhere until a real URL is configured. */
export const billingConfigured = () => !!BILLING_URL;

/** Stripe allows at most 200 characters, and no whitespace, in this field. */
const REF_MAX = 200;

/**
 * The checkout URL for one group, or null when billing isn't set up.
 *
 * `groupId` is required: a checkout with no group attached produces a payment
 * nobody can match to a class, which is worse than no checkout at all.
 */
export function checkoutUrlFor(groupId) {
  if (!billingConfigured()) return null;
  const ref = String(groupId || '').trim();
  if (!ref || ref.length > REF_MAX || /\s/.test(ref)) return null;

  const url = new URL(BILLING_URL);
  url.searchParams.set('client_reference_id', ref);
  return url.toString();
}

/**
 * Did the student/teacher just come back from a successful checkout?
 *
 * Stripe redirects back with ?billing=success. That only means the payment
 * was taken, not that the webhook has landed yet, so the caller should say
 * "this can take a moment" rather than claiming the licence is live. The flag
 * is stripped from the URL so a refresh doesn't show the message twice.
 */
export function consumeBillingReturn(search = typeof window !== 'undefined' ? window.location.search : '') {
  let params;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  const value = params.get('billing');
  if (value !== 'success' && value !== 'cancelled') return null;

  if (typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      params.delete('billing');
      const qs = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    } catch { /* a replaceState that fails must not break the page */ }
  }
  return value;
}
