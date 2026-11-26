/**
 * Official CCEA examination dates, imported from the published timetable into the
 * top-level `examDates` Firestore collection by scraper/timetable_scraper.py.
 *
 * Roadmap #2 — autofill: when a subject is added, each of its units is pre-dated
 * from this collection so the exam-aware scheduler works from day one without the
 * student hand-entering (and mistyping) dates. Every date is an override-able
 * default — the per-unit editor in SubjectManager still wins.
 *
 * Docs are keyed `{level}_{subjectSlug}__{unitSlug|whole}` and shaped:
 *   { level, subjectName, unit: "AS 1" | "Unit 1" | null, date: "YYYY-MM-DD",
 *     session: "AM"|"PM", code, source: "ccea-timetable" }
 */
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase.js';

// Cache per level — the timetable changes once a year, so a session-lifetime
// cache is plenty and keeps subject-add instant.
const cache = new Map();

/**
 * Load every CCEA exam date for a level. Returns an index:
 *   { byUnit: Map<"SubjectName|UnitTag", {date, session, code}>,
 *     bySubject: Map<"SubjectName", {date, session, code}> }   // whole-subject rows
 * Resolves to empty maps offline / when the collection isn't populated yet.
 */
export async function getExamDates(level) {
  if (!level) return { byUnit: new Map(), bySubject: new Map() };
  if (cache.has(level)) return cache.get(level);

  const index = { byUnit: new Map(), bySubject: new Map() };
  try {
    const snap = await getDocs(query(
      collection(db, 'examDates'), where('level', '==', level),
    ));
    for (const d of snap.docs) {
      const e = d.data();
      if (!e.subjectName || !e.date) continue;
      const meta = { date: e.date, session: e.session || null, code: e.code || null };
      if (e.unit) index.byUnit.set(`${e.subjectName}|${e.unit}`, meta);
      else index.bySubject.set(e.subjectName, meta);
    }
  } catch {
    // offline / rules not deployed — treated as "no timetable"
  }
  cache.set(level, index);
  return index;
}

/**
 * The official exam date (YYYY-MM-DD) for a specific subject + unit tag, or null.
 * `unitTag` is the parentUnit() form ("AS 1", "A2 2", "Unit 1").
 */
export function examDateFor(index, subjectName, unitTag) {
  if (!index || !subjectName) return null;
  if (unitTag) {
    const hit = index.byUnit.get(`${subjectName}|${unitTag}`);
    if (hit) return hit.date;
  }
  const whole = index.bySubject.get(subjectName);
  return whole ? whole.date : null;
}

/**
 * Best single exam date for a whole subject (earliest unit, or the whole-subject
 * row) — used to pre-fill the onboarding/subject-add date picker. null if none.
 */
export function subjectExamDate(index, subjectName) {
  if (!index || !subjectName) return null;
  const whole = index.bySubject.get(subjectName);
  let best = whole ? whole.date : null;
  for (const [key, meta] of index.byUnit) {
    if (!key.startsWith(`${subjectName}|`)) continue;
    if (!best || meta.date < best) best = meta.date;
  }
  return best;
}

/** Clear the cache (after an admin re-import would change the data). */
export function clearExamDateCache() { cache.clear(); }
