/**
 * Sharing a student's own flashcard topic with friends (plan So5). The Pi
 * stores a copy of the deck and the recipient list at share time — see
 * pi-daemon/db.py's shared_decks table comment for why. This module is a
 * thin wrapper over those endpoints, plus the small amount of client-side
 * shaping: which cards in a unit are shareable, and what a report can say.
 */
import { piGet, piPost, piDelete } from './piClient.js';

export const SHARE_REPORT_REASONS = [
  { id: 'wrong', label: 'The answer is wrong' },
  { id: 'inappropriate', label: 'Not appropriate for a revision app' },
  { id: 'spam', label: "This isn't really a revision deck" },
  { id: 'other', label: 'Something else' },
];

const CARD_FIELDS = ['front', 'back', 'type', 'explanation', 'options', 'steps'];

/**
 * The cards from a unit that are actually shareable: self-authored only
 * (no libraryItemId — the same `userCreated` check CardsByUnit already uses
 * to decide whether a deck can be deleted), stripped down to the fields a
 * card actually needs so nothing like a per-account review schedule or a
 * Firestore-only `subjectId` travels along with it.
 */
export function shareableCards(cards) {
  return (cards || [])
    .filter((c) => c && !c.libraryItemId && c.front && c.back)
    .map((c) => {
      const out = {};
      for (const f of CARD_FIELDS) if (c[f] != null) out[f] = c[f];
      return out;
    });
}

export const shareDeck = (deck) => piPost('/shared-decks', deck);
export const sharedWithMe = () => piGet('/shared-decks');
export const mySharedDecks = () => piGet('/shared-decks/mine');
export const unshareDeck = (id) => piDelete(`/shared-decks/${id}`);
export const reportSharedDeck = (id, reason) => piPost(`/shared-decks/${id}/report`, { reason });

/**
 * A shared deck's cards, ready to pass to DataContext's addFlashcards —
 * importing is just filing a personal copy under the student's own subject,
 * the same path NotesToCardsDialog already uses, rather than a separate
 * Pi-side import endpoint. Tagged with a unit name that shows whose deck it
 * came from, alongside (not replacing) the deck's own topic.
 */
export function cardsToImport(deck) {
  return (deck?.cards || []).map((c) => ({
    ...c, topic: deck.topic, unit: `Shared by ${deck.ownerName || 'a friend'}`,
  }));
}
