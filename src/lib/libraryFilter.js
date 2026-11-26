/**
 * Search the admin's published-library list (Trello #215). With 16,000+
 * items the list can't be scrolled, so it's collapsed and searched instead.
 * Every word must match somewhere in the item's title, subject, level, tier,
 * unit or kind, so "chem a-level paper 2019" narrows the way you'd expect.
 */
const haystack = (it) => [
  it.title, it.subjectName, it.subSubject, it.level, it.tier, it.unit, it.kind, it.year,
].filter(Boolean).join(' ').toLowerCase();

export function filterLibraryItems(items, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((it) => {
    const h = haystack(it);
    return words.every((w) => h.includes(w));
  });
}

/** How many rows the list draws at once; the rest are reached by searching. */
export const LIBRARY_LIST_LIMIT = 200;
