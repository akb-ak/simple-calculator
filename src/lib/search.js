/**
 * Global search across everything a student has.
 *
 * The app had no search at all. With a dozen subjects, a few hundred topics and
 * a few thousand flashcards that is the difference between "my notes are in
 * here somewhere" and actually finding them — and it is the first thing anyone
 * arriving from Quizlet or Knowt reaches for, because both are search-first.
 *
 * Pure functions over data already in memory: no index to build, no server
 * round-trip, nothing to keep in sync. At the scale one student generates,
 * scanning is faster than anything cleverer would be.
 */

/** Comparable form: lowercase, accent-free, punctuation collapsed to spaces. */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// How good a match is, before the type weighting. Ordering matters more than
// the absolute numbers: whole-field beats prefix beats word-start beats
// anywhere, which is the order a person expects.
const EXACT = 1000;
const PREFIX = 500;
const WORD = 250;
const ANYWHERE = 100;

/** Score one field against the query, or 0 for no match. */
export function scoreField(field, q) {
  const hay = norm(field);
  if (!hay || !q) return 0;
  if (hay === q) return EXACT;
  if (hay.startsWith(q)) return PREFIX;
  // A word boundary inside the field — "cells" matching "Plant cells".
  if (hay.includes(` ${q}`)) return WORD;
  if (hay.includes(q)) return ANYWHERE;
  return 0;
}

// Types are weighted by how likely you are to be looking for one. A subject is
// a place you navigate to; a flashcard is one of thousands, so an equally good
// card match should not outrank the subject you actually meant.
const TYPE_WEIGHT = {
  subject: 1.4,
  topic: 1.2,
  note: 1.1,
  paper: 1.0,
  task: 1.0,
  card: 0.8,
};

/** Everything searchable, flattened to one shape. */
function collect({ subjects = [], topics = [], notes = [], flashcards = [], questions = [], tasks = [] }) {
  const subjectName = Object.fromEntries(subjects.map((s) => [s.id, s.name]));
  const out = [];

  for (const s of subjects) {
    out.push({ type: 'subject', id: s.id, title: s.name, sub: s.level, route: `/subject/${s.id}`, fields: [s.name, s.level] });
  }
  for (const t of topics) {
    if (t.archived) continue;
    out.push({
      type: 'topic', id: t.id, title: t.name, sub: subjectName[t.subjectId] || '',
      route: `/topic/${t.id}`, fields: [t.name, t.unit],
    });
  }
  for (const n of notes) {
    out.push({
      type: 'note', id: n.id, title: n.title || 'Untitled note',
      sub: subjectName[n.subjectId] || '', route: `/note/${n.id}`,
      // Note bodies are HTML; strip it so a search for "osmosis" isn't beaten
      // by a <span> somewhere.
      fields: [n.title, String(n.body || '').replace(/<[^>]*>/g, ' ').slice(0, 4000)],
    });
  }
  for (const c of flashcards) {
    out.push({
      type: 'card', id: c.id, title: c.front, sub: [subjectName[c.subjectId], c.topic].filter(Boolean).join(' · '),
      route: c.subjectId ? `/subject/${c.subjectId}?tab=cards` : '/subjects',
      fields: [c.front, c.back],
    });
  }
  // One entry per paper, not per question — a paper is the thing you open.
  const seenPapers = new Set();
  for (const q of questions) {
    const key = q.paperId || q.id;
    if (seenPapers.has(key)) continue;
    seenPapers.add(key);
    out.push({
      type: 'paper', id: key, title: q.paperLabel || q.paperId || 'Past paper',
      sub: subjectName[q.subjectId] || '', route: q.subjectId ? `/subject/${q.subjectId}?tab=papers` : '/practice',
      fields: [q.paperLabel, q.paperId],
    });
  }
  for (const t of tasks) {
    if (t.complete) continue;
    out.push({
      type: 'task', id: t.id, title: t.title, sub: subjectName[t.subjectId] || 'Homework',
      route: '/timetable', fields: [t.title, t.notes],
    });
  }
  return out;
}

/**
 * Rank everything against `query`.
 * @returns [{ type, id, title, sub, route, score }] best first
 */
export function searchAll(data, query, { limit = 30 } = {}) {
  const q = norm(query);
  if (q.length < 2) return [];   // one letter matches everything and helps nobody

  const results = [];
  for (const item of collect(data)) {
    let best = 0;
    for (const f of item.fields) {
      const s = scoreField(f, q);
      if (s > best) best = s;
    }
    if (!best) continue;
    // The title matching is worth more than the body matching — a note called
    // "Osmosis" beats one that mentions osmosis in passing.
    const titleBonus = scoreField(item.title, q) ? 1.25 : 1;
    results.push({ ...item, score: best * (TYPE_WEIGHT[item.type] || 1) * titleBonus });
  }

  results.sort((a, b) => (b.score - a.score) || a.title.localeCompare(b.title));
  return results.slice(0, limit).map(({ fields, ...r }) => r); // eslint-disable-line no-unused-vars
}
