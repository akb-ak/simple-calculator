/**
 * Curriculum structure (units + topics per subject) scraped from BBC Bitesize
 * (CCEA GCSE) and published to the top-level `curricula` collection by
 * scraper/upload_curriculum.py. Used to seed a subject's revision topics so
 * flashcards' unit/topic tags line up with the real course structure.
 */
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase.js';

const cache = new Map();

/**
 * Fetch the curriculum for a subject ({ course?, name, level }).
 * Returns { subjectName, units: [{ name, topics: [...] }] } or null.
 */
export async function getCurriculum(subject) {
  if (!subject) return null;
  const courseName = subject.course || subject.name || '';
  const level = subject.level || 'GCSE';
  const key = `${level}|${courseName}`;
  if (cache.has(key)) return cache.get(key);

  let result = null;
  try {
    const snap = await getDocs(query(
      collection(db, 'curricula'),
      where('level', '==', level),
      where('subjectName', '==', courseName),
    ));
    if (!snap.empty) result = snap.docs[0].data();
  } catch {
    // offline / rules not deployed — treated as "no curriculum"
  }
  cache.set(key, result);
  return result;
}
