import { analyticsConsented } from './consent.js';

/**
 * Anonymous usage analytics: which pages people open, what they press, and
 * the routes they take between pages, so the site can be shaped around what's
 * actually used.
 *
 * Deliberately NOT tied to accounts. Most students are under 18, and the ICO's
 * Children's Code asks for data minimisation and high privacy by default; a
 * random code per visit answers "how do people get from A to B" just as well
 * as an account id, and a leak of it exposes nobody. What is never recorded:
 * anything typed, card or answer content, and names on the social pages.
 *
 * Pure, so it can be tested; the listeners live in analyticsClient.js.
 */

/** The page as a pattern: ids become :id and the query is dropped. */
export function routeOf(hashOrPath) {
  const p = String(hashOrPath || '').replace(/^#/, '').split('?')[0] || '/';
  return p.replace(/\/[A-Za-z0-9_-]{12,}/g, '/:id') || '/';
}

// Pages where button text can be another student's name or username.
const SOCIAL_ROUTES = ['/friends', '/crew', '/u/', '/profile'];
const isSocial = (route) => SOCIAL_ROUTES.some((r) => route.startsWith(r));

const INTERACTIVE = 'button, a, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="option"], input[type="checkbox"], input[type="radio"], [data-track]';
// Controls whose visible text is safe to use as a label (not user content).
const TEXT_LABELLED = new Set(['BUTTON', 'A']);
const TEXT_ROLES = new Set(['button', 'tab', 'menuitem', 'option']);

const clean = (s) => String(s || '')
  .replace(/\S+@\S+/g, '[email]')
  .replace(/\d+/g, '#')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 40);

/**
 * A short, content-free name for what was clicked, or null if the click
 * wasn't on a control (or was in a text field, which we never touch).
 * Preference: an explicit data-track name, then aria-label/title, then the
 * control's own short text. On social pages, only explicit names are used.
 */
export function controlLabel(target, route) {
  if (!target?.closest) return null;
  if (target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]')) return null;
  const el = target.closest(INTERACTIVE);
  if (!el) return null;

  const tracked = el.getAttribute('data-track');
  if (tracked) return clean(tracked);
  if (isSocial(route)) return '[social control]';

  const named = el.getAttribute('aria-label') || el.getAttribute('title');
  if (named) return clean(named);

  const role = el.getAttribute('role');
  if (TEXT_LABELLED.has(el.tagName) || TEXT_ROLES.has(role)) {
    const text = clean(el.textContent);
    if (text) return text;
  }
  // An icon with no name: say what kind of control it was.
  if (el.tagName === 'INPUT') return `[${el.type}]`;
  return `[${role || el.tagName.toLowerCase()}]`;
}

export const viewEvent = (visit, path, from, now = Date.now()) =>
  ({ visit, kind: 'view', path, from: from || null, at: new Date(now).toISOString() });

export const clickEvent = (visit, path, label, now = Date.now()) =>
  ({ visit, kind: 'click', path, label, at: new Date(now).toISOString() });

/**
 * May analytics run?
 *
 * This used to be opt-OUT: on unless the student found the switch. It is now
 * opt-IN (Trello #507). Storing the per-visit code is storage on the user's
 * device under UK PECR reg 6, which is not strictly necessary for the service
 * and so needs consent first — and most of these users are children, where the
 * ICO's Children's Code asks for high privacy by default.
 *
 * Browsers sending Global Privacy Control are still treated as a no, and the
 * Settings switch still works as a later withdrawal. See lib/consent.js.
 */
export const analyticsAllowed = (settings, nav = typeof navigator !== 'undefined' ? navigator : {}) =>
  analyticsConsented(settings, nav);
