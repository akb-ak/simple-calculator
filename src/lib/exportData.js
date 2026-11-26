/**
 * Export everything a student has, as one JSON file.
 *
 * Two reasons this exists. The privacy notice says you can export your data,
 * and a notice that promises something the app cannot do is worse than one that
 * says nothing — under UK GDPR portability is a right, not a feature. And the
 * app runs on a single Raspberry Pi: "keep your own copy of anything you cannot
 * afford to lose" is only fair advice if there is a way to keep one.
 *
 * Deliberately plain JSON rather than a proprietary format: it opens in
 * anything, and a student who leaves should be able to take their work with
 * them rather than be held by it.
 */

const VERSION = 1;

/** Assemble the export payload from what the app already has in memory. */
export function buildExport(data = {}, user = null) {
  const {
    subjects = [], topics = [], reviews = [], questions = [], attempts = [],
    sessions = [], flashcards = [], flashcardSessions = [], notes = [],
    settings = {}, lessons = [], tasks = [], assessments = [],
  } = data;

  return {
    format: 'revizenai-export',
    version: VERSION,
    exportedAt: new Date().toISOString(),
    account: user ? { name: user.displayName || null, email: user.email || null } : null,
    counts: {
      subjects: subjects.length,
      topics: topics.length,
      flashcards: flashcards.length,
      notes: notes.length,
      reviews: reviews.length,
      attempts: attempts.length,
    },
    subjects,
    topics,
    flashcards,
    notes,
    reviews,
    attempts,
    sessions,
    flashcardSessions,
    questions,
    lessons,
    tasks,
    assessments,
    settings,
  };
}

/**
 * Save the payload to the user's device.
 *
 * Returns the filename so the caller can say what happened; a download that
 * gives no feedback looks like a button that did nothing, which is how people
 * end up clicking it five times.
 */
export function downloadExport(payload, now = new Date()) {
  const stamp = now.toISOString().slice(0, 10);
  const name = `revizenai-export-${stamp}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking immediately can cancel the download in some browsers; a tick is
  // enough for the navigation to have started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
