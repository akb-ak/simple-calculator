/**
 * Give a student the topics a regenerated curriculum added (Trello #209).
 *
 * Decks already top themselves up: a subject rewritten from the spec sends its
 * new cards to everyone who has it (libraryTopUp.js). The topic list didn't,
 * and topics are how a student reaches those cards. Software Systems
 * Development landed with 405 cards against a single topic — 190 of them
 * visible in the subject total and almost none of them reachable from the
 * revise list.
 *
 * Seeding can't just be re-run: it clears and replaces, which would throw away
 * every schedule and rating on the topics the student has been revising. So
 * this is strictly additive — it works out which curriculum topics have no
 * topic yet, and nothing else.
 */
import { parentUnit } from './units.js';

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Flatten a published curriculum into [{ name, unit }], one entry per topic,
 * each tagged with its parent unit. A unit with no topics of its own becomes a
 * single topic, which is how the older Bitesize curricula are shaped.
 */
export function curriculumTopicList(cur) {
  const out = [];
  for (const u of cur?.units || []) {
    const unit = parentUnit(u?.name);
    const subs = Array.isArray(u?.topics) ? u.topics : [];
    if (subs.length) {
      for (const t of subs) {
        const name = (typeof t === 'string' ? t : t?.name || '').trim();
        if (name) out.push({ name, unit });
      }
    } else if (u?.name?.trim()) {
      out.push({ name: u.name.trim(), unit });
    }
  }
  return out;
}

/**
 * Which curriculum topics this subject is missing.
 *
 * Returns nothing unless at least one curriculum topic is already there. That
 * overlap is the evidence that these two lists describe the same thing: a
 * subject seeded from somewhere else entirely (spec decks number their topics
 * "1.2 Cells", the AI seeder writes its own names) would otherwise have a
 * second, differently-worded set of topics bolted on beside the first.
 */
export function planTopicTopUp(curriculumTopics, existingTopics) {
  const wanted = curriculumTopics || [];
  if (!wanted.length) return [];

  const have = new Set((existingTopics || []).map((t) => norm(t?.name)));
  if (![...wanted].some((t) => have.has(norm(t.name)))) return [];

  const seen = new Set();
  return wanted.filter((t) => {
    const k = norm(t.name);
    if (!k || have.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
