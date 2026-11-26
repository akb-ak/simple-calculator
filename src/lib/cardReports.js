/**
 * Reported library cards (docs/REVISION_PLAN.md, C4). Library cards are copied
 * into every student's account, so a card is identified across accounts by its
 * deck plus its normalised question text.
 */

/** Must match _front_key() in pi-daemon/server.py. */
export const frontKey = (front) => String(front || '').split(/\s+/).filter(Boolean).join(' ').toLowerCase().slice(0, 300);

const keyOf = (libraryItemId, key) => `${libraryItemId}\u0000${key}`;

/** Set of hidden-card keys from the Pi's [{ libraryItemId, frontKey }] list. */
export const cardKeySet = (list) => new Set((list || []).map((r) => keyOf(r.libraryItemId, r.frontKey)));

/** Is this card in the set? Only library cards can be reported, so only they can match. */
export const cardInSet = (card, set) =>
  !!card?.libraryItemId && set.has(keyOf(card.libraryItemId, frontKey(card.front)));

export const REPORT_REASONS = [
  { id: 'wrong', label: 'The answer is wrong' },
  { id: 'unclear', label: "The question doesn't make sense" },
  { id: 'not_on_spec', label: 'Not on my course' },
  { id: 'broken', label: 'Maths or formatting is broken' },
  { id: 'other', label: 'Something else' },
];
