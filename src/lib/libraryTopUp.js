/**
 * Bring a student's copy of a library deck up to date (Trello #209).
 *
 * Decks are regenerated in place: same library id, more and better cards. The
 * auto-import used to copy a deck once per id and never look again, so anyone
 * who had the old 5-card version kept it forever. This works out the change:
 * the deck's cards the student doesn't have yet, and the old cards that have
 * left the deck. An old card is only retired if it has never been studied;
 * one the student has worked on keeps its place and its history.
 *
 * Cards are matched on their question text, since library cards carry no id
 * of their own.
 */
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

const studied = (card) => (card.box || 1) > 1 || !!card.lastSeen;

/**
 * @param {{cards?: {front: string}[]}} item  the library deck as published now
 * @param {{front: string, box?: number, lastSeen?: unknown}[]} mine  the student's
 *        cards imported from this deck
 * @returns {{ fresh: object[], retired: object[] }}
 */
export function planDeckTopUp(item, mine) {
  const deckCards = item?.cards || [];
  const have = new Set((mine || []).map((c) => norm(c.front)));
  const wanted = new Set(deckCards.map((c) => norm(c.front)));

  const seen = new Set();
  const fresh = deckCards.filter((c) => {
    const k = norm(c.front);
    if (!k || have.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // Nothing new means nothing to retire either: a deck that only LOST cards
  // is more likely a bad regeneration than a better one, so leave it be.
  const retired = fresh.length
    ? (mine || []).filter((c) => !wanted.has(norm(c.front)) && !studied(c))
    : [];
  return { fresh, retired };
}
