/**
 * localStorage helpers for mid-paper practice progress, so a student can leave a
 * past paper half-finished and pick it up later. Keyed per user + subject + paper.
 * Mirrors flashcardProgress.js. Progress expires after 14 days.
 *
 * Shape saved:
 * {
 *   paperId, paperLabel,
 *   doneIds: string[],            // question IDs already marked, in order done
 *   acc: { awarded, total, attempted },
 *   totalQuestions: number,       // paper size when saved (for display)
 *   savedAt: number,
 * }
 */
const key = (userId, subjectId, paperId) => `pp_progress_${userId}_${subjectId}_${paperId}`;
const TTL = 14 * 86_400_000; // 14 days

export function savePaperProgress(userId, subjectId, paperId, data) {
  if (!userId || !subjectId || !paperId) return;
  try {
    localStorage.setItem(key(userId, subjectId, paperId), JSON.stringify({ ...data, savedAt: Date.now() }));
  } catch { /* storage full, ignore */ }
}

export function loadPaperProgress(userId, subjectId, paperId) {
  if (!userId || !subjectId || !paperId) return null;
  try {
    const raw = localStorage.getItem(key(userId, subjectId, paperId));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (Date.now() - data.savedAt > TTL) { clearPaperProgress(userId, subjectId, paperId); return null; }
    return data;
  } catch { return null; }
}

export function clearPaperProgress(userId, subjectId, paperId) {
  if (!userId || !subjectId || !paperId) return;
  try { localStorage.removeItem(key(userId, subjectId, paperId)); } catch { /* ignore */ }
}
