/**
 * Lightweight localStorage helpers for mid-session flashcard progress.
 * Keyed per user+subject so multiple subjects are tracked independently.
 * Progress expires after 7 days if not resumed.
 */

const key = (userId, subjectId) => `fc_progress_${userId}_${subjectId}`;
const TTL = 7 * 86_400_000; // 7 days

/**
 * Shape saved:
 * {
 *   mode: 'flashcard' | 'quiz' | 'write' | 'match',
 *   remainingIds: string[],   // card IDs not yet done, in order
 *   stats: { got, again },    // flashcard/quiz/write modes
 *   score: number,            // match mode
 *   totalCards: number,       // full deck size for display
 *   savedAt: number,
 * }
 */
export function saveProgress(userId, subjectId, data) {
  if (!userId || !subjectId) return;
  try {
    localStorage.setItem(key(userId, subjectId), JSON.stringify({ ...data, savedAt: Date.now() }));
  } catch { /* storage full, ignore */ }
}

export function loadProgress(userId, subjectId) {
  if (!userId || !subjectId) return null;
  try {
    const raw = localStorage.getItem(key(userId, subjectId));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (Date.now() - data.savedAt > TTL) { clearProgress(userId, subjectId); return null; }
    return data;
  } catch { return null; }
}

export function clearProgress(userId, subjectId) {
  if (!userId || !subjectId) return;
  try { localStorage.removeItem(key(userId, subjectId)); } catch { /* ignore */ }
}
