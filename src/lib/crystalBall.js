/**
 * CRYSTAL BALL (Flagship #24) — the CCEA question predictor.
 *
 * Mines the student's imported past-paper question bank for topic rotation and
 * question-type frequency, then surfaces which topics are most likely to come up
 * in the next series — cross-referenced with where they're weak. "Question
 * spotting", done rigorously off real papers instead of playground rumour.
 *
 * It's a PROBABILISTIC aid, clearly labelled — past frequency ≠ a guarantee.
 * CCEA only (the only papers in the bank).
 */

const yearOf = (label) => {
  const m = String(label || '').match(/\b(20\d\d)\b/);
  return m ? Number(m[1]) : null;
};

/**
 * @param {object} p
 * @param {Array} p.questions   the question bank (imported past papers)
 * @param {Array} p.topics      seeded topics (for the weakness cross-reference)
 * @param {string} p.subjectId
 * @returns {{ rows, years, latestYear, totalQuestions, confidence }}
 *   rows: [{ topic, unit, appearances, years, lastSeen, gap, likelihood,
 *            weakness(0..1|null), topType }] sorted by likelihood desc.
 */
export function predictPaper({ questions = [], topics = [], subjectId }) {
  const qs = questions.filter((q) => q.subjectId === subjectId && (q.topic || q.unit));
  if (!qs.length) return { rows: [], years: [], latestYear: null, totalQuestions: 0, confidence: 'none' };

  const years = [...new Set(qs.map((q) => yearOf(q.paperLabel)).filter(Boolean))].sort((a, b) => a - b);
  const latestYear = years.length ? years[years.length - 1] : null;

  // Aggregate per topic.
  const byTopic = new Map();
  for (const q of qs) {
    const key = String(q.topic || q.unit || '').trim();
    if (!key) continue;
    const g = byTopic.get(key) || { topic: key, unit: q.unit || null, count: 0, marks: 0, years: new Set(), types: new Map() };
    g.count += 1;
    g.marks += q.marks || 0;
    const y = yearOf(q.paperLabel);
    if (y) g.years.add(y);
    g.types.set(q.type, (g.types.get(q.type) || 0) + 1);
    byTopic.set(key, g);
  }

  // Weakness lookup (0 = strong … 1 = weak) from topic recall.
  const perf = new Map(topics.filter((t) => t.subjectId === subjectId)
    .map((t) => [String(t.name || '').toLowerCase(), t.perfAvg]));
  const weaknessOf = (name) => {
    const p = perf.get(String(name).toLowerCase());
    return p == null ? null : Math.max(0, Math.min(1, 1 - (p - 1) / 4));
  };

  const maxCount = Math.max(...[...byTopic.values()].map((g) => g.count));

  const rows = [...byTopic.values()].map((g) => {
    const freq = g.count / maxCount;                       // 0..1 historical frequency
    const lastSeen = g.years.size ? Math.max(...g.years) : null;
    const gap = latestYear && lastSeen ? latestYear - lastSeen : 0; // years since last appeared
    const overdue = Math.min(1, gap / 2);                  // a 2-year gap reads as "due back"
    // Frequent topics that are also overdue are the strongest bets.
    const likelihood = Math.round((freq * 0.6 + overdue * 0.4) * 100);
    const topType = [...g.types.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return {
      topic: g.topic, unit: g.unit, appearances: g.count,
      years: [...g.years].sort((a, b) => a - b), lastSeen, gap,
      likelihood, weakness: weaknessOf(g.topic), topType,
    };
  }).sort((a, b) => b.likelihood - a.likelihood || b.appearances - a.appearances);

  // Confidence scales with how much paper history we have to go on.
  const confidence = (years.length >= 4 && qs.length >= 40) ? 'high'
    : (years.length >= 2 && qs.length >= 15) ? 'medium' : 'low';

  return { rows, years, latestYear, totalQuestions: qs.length, confidence };
}
