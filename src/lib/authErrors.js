/**
 * Plain-English messages for Firebase Auth errors.
 *
 * Firebase's own text ("Firebase: Error (auth/invalid-credential).") means
 * nothing to a pupil at 11pm. Two rules shape the wording:
 *  - Never say whether an email has an account. Firebase's enumeration
 *    protection deliberately returns the same error for "no such account" and
 *    "wrong password", and the UI mustn't undo that by guessing which it was.
 *  - Say what to do next, not what went wrong internally.
 */

export const MIN_PASSWORD = 8;

const MESSAGES = {
  'auth/invalid-email': "That doesn't look like an email address.",
  'auth/missing-email': 'Enter your email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/weak-password': `Use at least ${MIN_PASSWORD} characters for your password.`,
  'auth/email-already-in-use':
    'There is already an account with that email. Sign in instead, or use "Sign in with Google" if that is how you made it.',
  // All three mean "these don't match" and must read identically.
  'auth/invalid-credential': "That email and password don't match. Check them, or reset your password.",
  'auth/wrong-password': "That email and password don't match. Check them, or reset your password.",
  'auth/user-not-found': "That email and password don't match. Check them, or reset your password.",
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes, then try again.',
  'auth/network-request-failed': "Couldn't reach the sign-in service. Check your connection and try again.",
  'auth/user-disabled': 'This account has been switched off. Contact us if you think that is a mistake.',
  // Shows while the provider is still switched off in the Firebase console.
  'auth/operation-not-allowed': "Email sign-in isn't switched on yet. Please use Google for now.",
  // The case this feature exists for: a school-managed Google account that
  // isn't allowed to sign in to outside apps.
  'auth/admin-restricted-operation':
    "Your school account isn't allowed to sign in to outside apps. Use email instead.",
  'auth/popup-blocked':
    'Your browser blocked the Google sign-in window. Allow pop-ups for this site, or use email instead.',
};

// Not really errors: the pupil closed the Google window themselves.
const SILENT = new Set([
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/user-cancelled',
]);

/** A message to show for an auth error, or null when nothing should be shown. */
export function authMessage(err) {
  const code = typeof err === 'string' ? err : err?.code;
  if (SILENT.has(code)) return null;
  return MESSAGES[code] || 'Something went wrong signing in. Please try again.';
}
