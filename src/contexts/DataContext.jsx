import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import dayjs from 'dayjs';
import { useAuth } from './AuthContext.jsx';
import { useColorMode } from './ColorModeContext.jsx';
import { review, seedSchedule, effectiveExamDate } from '../lib/scheduler.js';
import { attachCardEvidence } from '../lib/cardEvidence.js';
import { computeStreak, flashcardStudyDays, examPauseDates, MIN_CARDS_FOR_STUDY_DAY } from '../lib/stats.js';
import { setSfxEnabled } from '../lib/sfx.js';
import { analyticsAllowed } from '../lib/analytics.js';
import { startAnalytics, stopAnalytics } from '../lib/analyticsClient.js';
import { startErrorReporting, stopErrorReporting } from '../lib/errorReporter.js';
import { sendOrQueue, startOutboxFlushing } from '../lib/writeOutbox.js';
import { computeWeeklyXp, computeWeeklyCards, computeXp, levelInfo, weekStartDate } from '../lib/xp.js';
import {
  upsertProfile, deleteAccountSocial, watchEncouragements, RECENT_STUDY_DAYS_WINDOW,
} from '../lib/social.js';
import { findCatalogSubject } from '../data/cceaSubjects.js';
import { cleanQuestion, isImageQuestion } from '../lib/clean.js';
import { getLibraryItems, libraryMatchesSubject } from '../lib/library.js';
import { planDeckTopUp } from '../lib/libraryTopUp.js';
import { curriculumTopicList, planTopicTopUp } from '../lib/topicTopUp.js';
import { cardKeySet, cardInSet, frontKey } from '../lib/cardReports.js';
import { loadAiStatus } from '../lib/ai.js';
import { parentUnit, compareUnits, parseDeckTitle } from '../lib/units.js';
import { getExamDates, examDateFor, subjectExamDate } from '../lib/examDates.js';
import { piGet, piPost, piPut, piDelete } from '../lib/piClient.js';
import {
  deriveNotifications, encouragementNotification, ENCOURAGEMENT_MAX_AGE_MS, DEFAULT_EXAM_LEAD_DAYS,
} from '../lib/notifications.js';

// Derive a human-readable topic name from a library deck document.
// For decks with an explicit `unit` field (e.g. "Unit 1.2") that value is used.
// For unit-less decks the title is stripped of level prefixes, the subject name,
// and "Fact File" / "Factfile" keywords to extract just the topic content
// (e.g. "Fact File_ Blood Brothers" → "Blood Brothers").
export function deckTopicName(item) {
  if (item.unit) return item.unit;
  let t = (item.title || '').trim();
  // Strip GCSE / A-Level prefix
  t = t.replace(/^(?:GCSE|A-?Level|AS\s+Level|A2|AS)\s+/i, '');
  // Strip subject name prefix (e.g. "French_ …" → "…")
  if (item.subjectName) {
    const esc = item.subjectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(`^${esc}[_:\\s-]*`, 'i'), '');
  }
  // Remove "Fact File" / "Factfile" wherever it appears
  t = t.replace(/fact\s*file[_:\\s-]*/gi, '');
  // Clean up leading/trailing punctuation and whitespace
  t = t.replace(/^[_\s\-:.,]+|[_\s\-:.,]+$/g, '').trim();
  return t || item.title || 'General';
}

const DataContext = createContext(null);
export const useData = () => useContext(DataContext);

export const DEFAULT_SETTINGS = {
  maxPerDay: 10,
  includeWeekends: true,
  defaultDifficulty: 3,
  questionsPerSession: 8, // practice questions per subject per day
  breakMinutes: 5, // suggested break between subjects
  dailyGoalMinutes: 25, // target daily study time (drives smart-mix default)
  notifyEnabled: false, // opt-in daily study reminder (Web Notifications)
  notifyHour: 18, // local hour after which the reminder may fire
  twoWeekTimetable: false, // school runs an A/B fortnight rather than one repeating week
  onboarded: false, // set true once the first-run subject picker is done
  streakReminder: true, // show "Don't lose your streak!" banner on Today when not yet studied
  soundEffects: true, // study sound effects (correct/wrong/flip)
  hasDonated: false, // set on return from Stripe, silences the donation prompt
  examLeadDays: DEFAULT_EXAM_LEAD_DAYS, // when exam reminders fire, in days before
  examRemindDaily: false, // also remind every day in the final week
  analyticsOptOut: false, // anonymous usage analytics (src/lib/analytics.js); Settings → Privacy
  restDays: [], // weekdays (0=Sun..6=Sat, M7) that never count as a missed streak day
};

export function DataProvider({ children }) {
  const { user } = useAuth();
  const [subjects, setSubjects] = useState([]);
  const [topics, setTopics] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [flashcards, setFlashcards] = useState([]);
  const [flashcardSessions, setFlashcardSessions] = useState([]);
  const [notes, setNotes] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [libraryItems, setLibraryItems] = useState([]);
  // Library cards hidden for everyone, and ones this student reported (plan C4).
  const [cardHides, setCardHides] = useState({ hidden: [], reportedByMe: [] });
  const [ready, setReady] = useState(false);
  // True when the initial load's Promise.all rejected and nothing was shown
  // from cache — App.jsx uses this to tell a real returning student hitting an
  // outage apart from a genuinely new account with zero subjects, so they get
  // a "couldn't reach the server" screen instead of being walked into
  // Onboarding (which would then write a duplicate subject once the Pi comes
  // back and their real data is still there).
  const [dataLoadError, setDataLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retryDataLoad = useCallback(() => setRetryCount((n) => n + 1), []);
  const importInFlight = useRef(new Set()); // library item ids being auto-imported
  const seedInFlight = useRef(new Set());   // subject ids currently being seeded (guards re-entrancy)
  const dedupedFor = useRef(null);          // uid we've already deduped topics for this session
  const cleanedStaleFor = useRef(null);     // uid we've already cleaned stale library cards for
  // Live mirror of `flashcards` so the delete guard can check a card's origin
  // without making every caller re-created on each card change.
  const flashcardsRef = useRef([]);

  // Ask the Pi which AI models are available. The key itself stays server-side
  // (Trello #127) so this only ever returns capability, never a secret. Needs a
  // signed-in user because the route is behind the same token check as the rest.
  useEffect(() => {
    if (!user) return;
    loadAiStatus().catch(() => {});
  }, [user]);

  // ── Load all user data from the Pi on sign-in ─────────────────────────────
  // Subjects/topics/settings use optimistic local state after this initial load;
  // all write functions update local state immediately before (or after) the Pi
  // call so the UI stays snappy even over a slower home-network connection.
  useEffect(() => {
    if (!user) {
      setSubjects([]); setTopics([]); setReviews([]); setQuestions([]);
      setAttempts([]); setSessions([]); setFlashcards([]); setFlashcardSessions([]);
      setNotes([]); setLessons([]); setTasks([]); setAssessments([]); setNotifications([]);
      setSettings(DEFAULT_SETTINGS); setReady(false); setDataLoadError(false);
      return;
    }

    let cancelled = false;
    setDataLoadError(false);
    const cacheKey = `revize_cache_${user.uid}`;

    // Offline-first read: hydrate instantly from the last cached snapshot so the
    // app opens with data even with no connection, then refresh from the Pi.
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
      if (cached) {
        setSubjects(cached.subjects || []);
        setTopics(cached.topics || []);
        setSettings({ ...DEFAULT_SETTINGS, ...(cached.settings || {}) });
        setQuestions(cached.questions || []);
        setAttempts(cached.attempts || []);
        setSessions(cached.sessions || []);
        setFlashcards(cached.flashcards || []);
        setFlashcardSessions(cached.flashcardSessions || []);
        setReviews(cached.reviews || []);
        setNotes(cached.notes || []);
        setLessons(cached.lessons || []);
        setTasks(cached.tasks || []);
        setAssessments(cached.assessments || []);
        setNotifications(cached.notifications || []);
        setReady(true); // show cached data immediately; network refresh follows
      }
    } catch { /* corrupt/absent cache, ignore */ }

    Promise.all([
      piGet('/subjects'),
      piGet('/topics'),
      piGet('/settings'),
      piGet('/questions'),
      piGet('/attempts'),
      piGet('/sessions'),
      piGet('/flashcards'),
      piGet('/flashcard-sessions'),
      piGet('/reviews'),
      piGet('/notes'),
      // Added after the endpoints above, so a Pi that hasn't been updated yet
      // still 404s these. Degrade to empty rather than failing the whole load —
      // otherwise one missing route drops the user to cached-only data.
      piGet('/lessons').catch(() => []),
      piGet('/tasks').catch(() => []),
      piGet('/assessments').catch(() => []),
      piGet('/notifications').catch(() => []),
      piGet('/card-reports/hidden').catch(() => ({ hidden: [], reportedByMe: [] })),
    ]).then(([subj, top, sett, qs, att, sess, fc, fcSess, rev, nts, lsn, tsk, asmt, ntf, hides]) => {
      if (cancelled) return;
      const cleanQs = qs.map(cleanQuestion).filter((q) => !isImageQuestion(q) || q.imageUrl);
      setSubjects(subj);
      setTopics(top);
      setSettings({ ...DEFAULT_SETTINGS, ...sett });
      setQuestions(cleanQs);
      setAttempts(att);
      setSessions(sess);
      setFlashcards(fc);
      setFlashcardSessions(fcSess);
      setReviews(rev);
      setNotes(nts);
      setLessons(lsn);
      setTasks(tsk);
      setAssessments(asmt);
      setNotifications(ntf);
      setCardHides({ hidden: hides?.hidden || [], reportedByMe: hides?.reportedByMe || [] });
      setDataLoadError(false);
      setReady(true);
      // Refresh the offline snapshot. Wrapped: large decks can exceed quota.
      try {
        localStorage.setItem(cacheKey, JSON.stringify({
          subjects: subj, topics: top, settings: sett, questions: cleanQs,
          attempts: att, sessions: sess, flashcards: fc, flashcardSessions: fcSess,
          reviews: rev, notes: nts, lessons: lsn, tasks: tsk, assessments: asmt,
          notifications: ntf,
        }));
      } catch { /* quota exceeded, skip caching this session */ }
    }).catch((e) => {
      if (cancelled) return;
      // Offline / Pi unreachable: keep any cached data already shown above, but
      // flag the failure so a student with nothing cached (new device, private
      // window, cleared storage) is told the load failed rather than silently
      // treated as a brand-new account with zero subjects.
      console.error('Pi API load failed, using cached data if available:', e);
      setDataLoadError(true);
      setReady(true);
    });

    return () => { cancelled = true; };
  }, [user, retryCount]);

  // Library is global (shared across all users) — one-time load per session.
  // Admin calls refreshLibrary() after publishing to pick up new items.
  // Still served from Firestore (global shared content, not user data).
  useEffect(() => {
    if (!user) { setLibraryItems([]); return; }
    getLibraryItems().then(setLibraryItems).catch(() => setLibraryItems([]));
  }, [user]);

  const refreshLibrary = useCallback(() => {
    if (!user) return;
    getLibraryItems().then(setLibraryItems).catch(() => {});
  }, [user]);

  // ---------- Settings ----------
  const saveSettings = useCallback(async (patch) => {
    const merged = { ...settings, ...patch };
    setSettings(merged); // optimistic, keeps theme sync snappy
    // Already optimistic, but the send still threw while the Pi was down
    // ("PUT /settings → timed out after 15s" in the crash log) and the change
    // never reached the Pi at all. Queue it instead; settings are a whole
    // object, so a later save simply supersedes an earlier queued one.
    await sendOrQueue('PUT', '/settings', merged);
  }, [settings]);

  // ---------- Theme sync (account-wide) ----------
  // Appearance (light/dark + accent) lives in ColorModeContext.
  // Pull stored theme down once on login, push later changes up.
  const { preference, accentColor, setPreference, setAccentColor } = useColorMode();
  const themeHydratedFor = useRef(null);

  useEffect(() => {
    if (!user) { themeHydratedFor.current = null; return; }
    if (!ready || themeHydratedFor.current === user.uid) return;
    themeHydratedFor.current = user.uid;
    if (settings.themeMode && settings.themeMode !== preference) setPreference(settings.themeMode);
    if (settings.accentColor && settings.accentColor !== accentColor) setAccentColor(settings.accentColor);
  }, [user, ready, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user || themeHydratedFor.current !== user.uid) return;
    if (settings.themeMode === preference && settings.accentColor === accentColor) return;
    saveSettings({ themeMode: preference, accentColor }).catch(() => {});
  }, [preference, accentColor]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Subjects ----------
  const addSubject = useCallback(async ({ name, level, tier, examDate, colour, course, subSubject, tiered }) => {
    const cat = findCatalogSubject(level, course || name);
    const data = {
      name, level: level || 'GCSE',
      tier: tier || null,
      tiered: tiered != null ? !!tiered : !!cat?.tiered,
      course: course || null,
      subSubject: subSubject || null,
      examDate: examDate || null,
      papersUrl: cat?.papersUrl || null,
      colour: colour || '#48E5F2',
    };
    const created = await piPost('/subjects', data);
    setSubjects((prev) => [...prev, created]);
    return created; // { id, ...data }
  }, []);

  const updateSubject = useCallback(async (id, patch) => {
    setSubjects((prev) => prev.map((s) => s.id === id ? { ...s, ...patch } : s));
    await piPut(`/subjects/${id}`, patch);
  }, []);

  const deleteSubject = useCallback(async (id) => {
    // Server cascades: deletes the subject's topics, questions, and flashcards.
    await piDelete(`/subjects/${id}`);
    setSubjects((prev) => prev.filter((s) => s.id !== id));
    setTopics((prev) => prev.filter((t) => t.subjectId !== id));
    setQuestions((prev) => prev.filter((q) => q.subjectId !== id));
    setFlashcards((prev) => prev.filter((f) => f.subjectId !== id));
  }, []);

  // ---------- Topics ----------
  // `auto` marks a topic seeded automatically (onboarding/spec). The moment the
  // student adds their own topic for a subject we drop the auto set, so their
  // manual list overrides the generated one (and they never see "auto" state).
  const addTopic = useCallback(async ({ subjectId, name, difficulty, examDate, unit, auto = false, spreadIndex }) => {
    const subject = subjects.find((s) => s.id === subjectId);
    const sr = seedSchedule({ examDate: examDate || subject?.examDate }, {
      includeWeekends: settings.includeWeekends,
      spreadIndex,
      perDay: settings.maxPerDay || 10,
    });
    const data = {
      subjectId, name,
      difficulty: difficulty || settings.defaultDifficulty,
      examDate: examDate || subject?.examDate || null,
      unit: unit || null,
      archived: false,
      auto,
      ...sr,
    };
    const created = await piPost('/topics', data);
    setTopics((prev) => [...prev, created]);
    return created;
  }, [subjects, settings]);

  const updateTopic = useCallback(async (id, patch) => {
    setTopics((prev) => prev.map((t) => t.id === id ? { ...t, ...patch } : t));
    await piPut(`/topics/${id}`, patch);
  }, []);

  const deleteTopic = useCallback(async (id) => {
    setTopics((prev) => prev.filter((t) => t.id !== id));
    await piDelete(`/topics/${id}`);
  }, []);

  // Remove the auto-seeded topics for a subject.
  const clearAutoTopics = useCallback(async (subjectId) => {
    setTopics((prev) => prev.filter((t) => !(t.subjectId === subjectId && t.auto)));
    await piDelete(`/topics/by-subject/${subjectId}`);
  }, []);

  // Seed a subject's starter topics.
  // Priority 1: derive from the published flashcard deck's topicNo metadata.
  // Priority 2: the BBC Bitesize curriculum (`curricula` Firestore collection).
  // Priority 2.5: factfile/library decks with unit metadata.
  // Priority 3: AI-generated list.
  // Priority 4: one generic slot.
  const runSeedForSubject = useCallback(async ({ subjectId, name, level, tier, examDate }) => {
    let topicList = []; // [{ name, unit }]
    const subject = subjects.find((s) => s.id === subjectId);

    // ── Priority 1: spec deck in the library ──
    const deck = libraryItems.find((it) =>
      it.kind === 'deck' && it.cards?.length && libraryMatchesSubject(it, subject));
    if (deck?.cards?.length) {
      const topicMap = new Map();
      for (const card of deck.cards) {
        if (!card.topicNo) continue;
        const parts = String(card.topicNo).split('.');
        const key = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : parts[0];
        if (!key || /^[178]\./.test(key) || key === '1.1' || key === '1.2') continue;
        if (!topicMap.has(key)) {
          const topicLabel = String(card.topic || '').replace(/^\d+(?:\.\d+)*\s*/, '').trim();
          topicMap.set(key, topicLabel || key);
        }
      }
      topicList = [...topicMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([no, label]) => ({
          name: `${no} ${label}`,
          unit: `Unit ${no.split('.')[0]}`,
        }));
    }

    // ── Priority 2: CCEA spec / Bitesize curriculum ──
    // Spec curricula are unit→topics ("AS 1: …" → [real topic names]); expand to
    // one topic per nested topic, each tagged with its parent unit (Unit N / AS n
    // / A2 n). Older Bitesize curricula have no nested topics — fall back to one
    // topic per unit so those subjects still seed.
    if (!topicList.length) {
      try {
        const { getCurriculum } = await import('../lib/curriculum.js');
        const cur = await getCurriculum(subject || { name, level, tier });
        if (cur?.units?.length) topicList = curriculumTopicList(cur);
      } catch { /* offline / none published */ }
    }

    // ── Priority 2.5: factfile/library decks with unit metadata ──
    if (!topicList.length) {
      const matchSubject = subject || { name, level, tier };
      const deckUnits = new Map();
      for (const it of libraryItems) {
        if (it.kind === 'deck' && it.cards?.length && libraryMatchesSubject(it, matchSubject)) {
          const tName = deckTopicName(it);
          if (tName && !deckUnits.has(tName)) deckUnits.set(tName, tName);
        }
      }
      if (deckUnits.size) {
        topicList = [...deckUnits.keys()]
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
          .map((n) => ({ name: n, unit: parentUnit(n) }));
      }
    }

    // ── Priority 3: AI guess ──
    if (!topicList.length) {
      try {
        const { generateTopics } = await import('../lib/ai.js');
        const aiNames = await generateTopics({ subject: name, level, tier });
        topicList = aiNames.map((n) => ({ name: n, unit: null }));
      } catch { /* AI unavailable */ }
    }

    if (!topicList.length) topicList = [{ name: `${name}, general revision`, unit: null }];
    // Stagger first reviews across days (spreadIndex) so a freshly-added subject
    // becomes a real spaced plan, not 100 topics all due today.
    let order = 0;
    for (const item of topicList) {
      await addTopic({ subjectId, name: item.name, unit: item.unit, examDate, auto: true, spreadIndex: order++ });
    }

    // Pull the official CCEA timetable so each unit/subject can be pre-dated
    // (Roadmap #2). Best-effort: empty maps offline / before the import runs.
    const examIndex = await getExamDates(level).catch(() => null);

    // Auto-populate the subject's `units` so the per-unit exam-date editor lists
    // them ready to date (the keystone of exam-aware scheduling). Only when the
    // curriculum yields ≥2 distinct units — single-exam subjects keep the simple
    // subject-level date picker. Existing user-set unit dates are preserved, then
    // any still-blank unit is pre-filled from the CCEA timetable.
    const distinctUnits = [...new Set(topicList.map((i) => i.unit).filter(Boolean))]
      .sort(compareUnits); // AS before A2, then by number, stored in the right order
    if (distinctUnits.length >= 2) {
      const existing = subject?.units || [];
      const merged = distinctUnits.map((u, i) => {
        const prior = existing.find((e) => e.name === u);
        const ccea = examIndex ? examDateFor(examIndex, name, u) : null;
        return {
          id: prior?.id || `unit-${i}-${Date.now()}`,
          name: u,
          examDate: prior?.examDate || ccea || null,
          examSource: prior?.examDate ? prior.examSource : (ccea ? 'ccea-timetable' : null),
        };
      });
      // Re-seed if the unit set changed OR the timetable now fills a blank date.
      const sameAsExisting = existing.length === merged.length
        && existing.every((e) => {
          const m = merged.find((x) => x.name === e.name);
          return m && (m.examDate || null) === (e.examDate || null);
        });
      if (!sameAsExisting) await updateSubject(subjectId, { units: merged });
    } else if (!examDate && examIndex) {
      // Single-exam subject with no user date — pre-fill from the timetable.
      const ccea = subjectExamDate(examIndex, name);
      if (ccea) await updateSubject(subjectId, { examDate: ccea, examSource: 'ccea-timetable' });
    }
    return topicList.length;
  }, [addTopic, updateSubject, libraryItems, subjects]);

  // Public seeding entry point. Guards against the duplicate-topics bug: the
  // library auto-import effect re-fires (deps include subjects/flashcards) and
  // can call this many times for one subject before the first run's topics land
  // in state. Without a lock + a clear-first, each call appended a fresh full set
  // of topics, so subjects with many decks (e.g. Physics) ended up with the topic
  // list duplicated N times. The lock serialises per-subject seeding and the
  // clear makes every (re)seed REPLACE rather than append; manual topics survive.
  const seedTopicsForSubject = useCallback(async (args) => {
    const { subjectId } = args;
    if (!subjectId || seedInFlight.current.has(subjectId)) return 0;
    seedInFlight.current.add(subjectId);
    try {
      await clearAutoTopics(subjectId);
      return await runSeedForSubject(args);
    } finally {
      seedInFlight.current.delete(subjectId);
    }
  }, [clearAutoTopics, runSeedForSubject]);

  /**
   * Record a review: recompute the schedule for the topic AND append to the
   * review log used by the stats dashboard + streaks.
   */
  const recordReview = useCallback(async (topic, rating, minutes) => {
    // Resolve the topic's effective exam date (its own, or its parent unit's) so
    // the scheduler's exam-urgency compression actually fires for A-level topics
    // whose date lives on the unit — without this, SR never tightened near exams.
    const examDate = topic.examDate || effectiveExamDate(topic, subjects) || null;
    // Card-level FSRS evidence (plan S2) already decides the day's ordering
    // (todayPlan.js); attach it here too so it feeds the interval math itself,
    // not just which topic gets shown first. `topic` may already carry `_cards`
    // (Today's queue attaches it) or not (TopicHub, Session read raw topics) —
    // recomputing for this one topic is cheap and keeps both paths consistent.
    const [withEvidence] = attachCardEvidence([{ ...topic, examDate }], flashcards, subjects);
    const sr = review(withEvidence, rating, { includeWeekends: settings.includeWeekends });
    const date = dayjs().format('YYYY-MM-DD');
    const reviewData = {
      topicId: topic.id, subjectId: topic.subjectId,
      rating, minutes: minutes || 0, date,
    };
    // Optimistic: update the topic's spaced-repetition state immediately.
    setTopics((prev) => prev.map((t) => t.id === topic.id ? { ...t, ...sr } : t));
    const [, created] = await Promise.all([
      piPut(`/topics/${topic.id}`, sr),
      piPost('/reviews', reviewData),
    ]);
    setReviews((prev) => [{ id: created.id, ...reviewData }, ...prev]);
    return sr;
  }, [settings, subjects, flashcards]);

  // ---------- Question bank ----------
  const importQuestionBank = useCallback(async (subjectId, paper, subjectName) => {
    const { paperId, questions: newQs } = await piPost('/questions/batch',
      { subjectId, paper, subjectName });
    const valid = newQs.map(cleanQuestion).filter((q) => !isImageQuestion(q) || q.imageUrl);
    setQuestions((prev) => [...prev, ...valid]);
    return { paperId, count: newQs.length };
  }, []);

  const updateQuestion = useCallback(async (id, patch) => {
    await piPut(`/questions/${id}`, patch);
    setQuestions((prev) => prev.map((q) => q.id === id ? { ...q, ...patch } : q));
  }, []);

  const deleteQuestion = useCallback(async (id) => {
    await piDelete(`/questions/${id}`);
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const deletePaper = useCallback(async (subjectId, paperId) => {
    setQuestions((prev) => prev.filter(
      (q) => !(q.subjectId === subjectId && q.paperId === paperId)));
    await piDelete('/questions/by-paper', { paperId });
  }, []);

  const recordAttempt = useCallback(async (question, awarded, total, minutes) => {
    const date = dayjs().format('YYYY-MM-DD');
    const data = {
      questionId: question.id, subjectId: question.subjectId,
      paperId: question.paperId || null, qType: question.type,
      awarded, total, pct: total ? Math.round((awarded / total) * 100) : 0,
      minutes: minutes || 0, date,
    };
    const created = await piPost('/attempts', data);
    setAttempts((prev) => [{ id: created.id, ...data }, ...prev]);
  }, []);

  const recordSession = useCallback(async (s) => {
    const date = dayjs().format('YYYY-MM-DD');
    const data = {
      subjectId: s.subjectId, attempted: s.attempted || 0,
      awarded: s.awarded || 0, total: s.total || 0,
      pct: s.total ? Math.round((s.awarded / s.total) * 100) : 0,
      difficulty: s.difficulty || null, quit: !!s.quit, date,
    };
    const created = await piPost('/sessions', data);
    setSessions((prev) => [{ id: created.id, ...data }, ...prev]);
  }, []);

  const recordFlashcardSession = useCallback(async (s) => {
    const date = dayjs().format('YYYY-MM-DD');
    const data = {
      subjectId: s.subjectId, mode: s.mode || 'flashcard',
      got: s.got || 0, total: s.total || 0, date,
    };
    const created = await piPost('/flashcard-sessions', data);
    setFlashcardSessions((prev) => [{ id: created.id, ...data }, ...prev]);
  }, []);

  // ---------- Flashcards ----------
  const addFlashcards = useCallback(async (subjectId, cards) => {
    const specId = `spec-${Date.now()}`;
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const existing = new Set(
      flashcards.filter((f) => f.subjectId === subjectId).map((f) => norm(f.front)));
    const seenNow = new Set();
    const list = (cards || []).filter((c) => {
      const key = norm(c.front);
      if (!key || existing.has(key) || seenNow.has(key)) return false;
      seenNow.add(key);
      return true;
    }).map((c) => ({
      subjectId, specId, front: c.front, back: c.back,
      unit: c.unit || 'General', topic: c.topic || 'General',
      topicNo: c.topicNo || '', tier: c.tier || null,
      subScience: c.subScience || null, box: 1, lastSeen: null,
      explanation: c.explanation || null,
      type: c.type || 'basic', options: c.options || null,
      steps: c.steps || null, fadeLevel: 0,
    }));
    if (!list.length) return { count: 0 };
    const { cards: created } = await piPost('/flashcards/batch', { cards: list });
    setFlashcards((prev) => [...prev, ...created]);
    return { count: created.length };
  }, [flashcards]);

  /**
   * Apply locally first, then send. The order matters: this used to await the
   * Pi before touching state, so while the Pi was down (2 December) a reviewed
   * card's new FSRS schedule was applied nowhere at all and the student's work
   * was gone. gradeCard() doesn't await this, so the rejection also surfaced
   * as an unhandled crash rather than anything actionable.
   *
   * sendOrQueue never throws: a write that can't go now is kept on disk and
   * retried when the Pi answers again (writeOutbox.js).
   */
  const updateFlashcard = useCallback(async (id, patch) => {
    setFlashcards((prev) => prev.map((f) => f.id === id ? { ...f, ...patch } : f));
    await sendOrQueue('PUT', `/flashcards/${id}`, patch);
  }, []);

  // Raw delete, no ownership check. Only for maintenance that legitimately
  // removes library cards (stale-deck cleanup below) — user-facing deletes go
  // through deleteFlashcard.
  useEffect(() => { flashcardsRef.current = flashcards; }, [flashcards]);

  // Crash reporting starts once there's a signed-in user, because the endpoint
  // is authenticated — the alternative is an unauthenticated write endpoint,
  // which is a far worse trade than missing the rare pre-auth crash. Stops on
  // sign-out so a shared school machine doesn't attribute crashes to whoever
  // logs in next.
  useEffect(() => {
    if (user) startErrorReporting(); else stopErrorReporting();
  }, [user]);

  // Anything queued while the Pi was unreachable goes out once there's a
  // signed-in user again (the Pi authenticates every write, so it can only be
  // sent as somebody). Retries on reconnect, on returning to the tab, and
  // every five minutes — see writeOutbox.js.
  useEffect(() => { if (user) startOutboxFlushing(); }, [user]);

  // Anonymous usage analytics: only past the login screen, only once the
  // student's own settings have loaded, and never if they've opted out or
  // their browser sends Global Privacy Control. Opting out discards anything
  // not yet sent.
  const analyticsOn = !!user && ready && analyticsAllowed(settings);
  useEffect(() => {
    if (analyticsOn) startAnalytics();
    else stopAnalytics({ discard: !!settings.analyticsOptOut });
  }, [analyticsOn, settings.analyticsOptOut]);

  // Sound is read from a module flag rather than context, so a hot path like
  // flipping a card doesn't have to reach into React to know if it's muted.
  useEffect(() => { setSfxEnabled(settings.soundEffects !== false); }, [settings.soundEffects]);

  const forceDeleteFlashcard = useCallback(async (id) => {
    await piDelete(`/flashcards/${id}`);
    setFlashcards((prev) => prev.filter((f) => f.id !== id));
  }, []);

  // Premade (library) cards are not the student's to delete: they are shared
  // spec content that re-imports itself, so deleting one only makes the deck
  // wrong until the next sync. Guarded here rather than only in the UI, so a
  // future call site can't quietly reopen the hole (Trello #164).
  const deleteFlashcard = useCallback(async (id) => {
    const card = flashcardsRef.current.find((f) => f.id === id);
    if (card?.libraryItemId) throw new Error('Premade cards cannot be deleted.');
    await forceDeleteFlashcard(id);
  }, [forceDeleteFlashcard]);

  const deleteFlashcardsForSubject = useCallback(async (subjectId) => {
    setFlashcards((prev) => prev.filter((f) => f.subjectId !== subjectId));
    await piDelete(`/flashcards/by-subject/${subjectId}`);
  }, []);

  const deleteLibraryData = useCallback(async (libraryItemId) => {
    setQuestions((prev) => prev.filter((q) => q.libraryItemId !== libraryItemId));
    setFlashcards((prev) => prev.filter((f) => f.libraryItemId !== libraryItemId));
    await piDelete(`/library-data/${libraryItemId}`);
  }, []);

  // ---------- Library deck import ----------
  const importLibraryDeck = useCallback(async (subjectId, item) => {
    // Library cards arrive as bare { front, back } — the structure is in the
    // deck title. This used to stamp the WHOLE title into both `unit` and
    // `topic` on every card, so every card in a deck shared one enormous
    // identical label, units never matched the subject's real units, and the
    // flashcard screens had nothing meaningful to group by. Parse it properly.
    const { unit: deckUnit, topic: deckTopic } = parseDeckTitle(item.title, item.subjectName);
    const cards = (item.cards || []).map((c) => ({
      subjectId, libraryItemId: item.id, specId: `lib-${item.id}`,
      front: c.front, back: c.back,
      unit: c.unit || deckUnit || deckTopicName(item),
      topic: c.topic || deckTopic || deckTopicName(item),
      topicNo: c.topicNo || '', tier: c.tier || null,
      subScience: c.subScience || null, box: 1, lastSeen: null,
      explanation: c.explanation || null,
      type: c.type || 'basic', options: c.options || null,
      steps: c.steps || null, fadeLevel: 0,
    }));
    const { cards: created } = await piPost('/flashcards/batch', { cards });
    setFlashcards((prev) => [...prev, ...created]);
  }, []);

  // One-time repair for cards imported before parseDeckTitle existed. Their
  // signature is unit === topic, because the old import stamped the same whole
  // deck title into both. Re-derives proper labels from the library item and
  // patches them in place, so existing students get organised cards without
  // having to delete and re-import anything.
  const relabelledFor = useRef(null);
  useEffect(() => {
    if (!user || !ready || !libraryItems.length || !flashcards.length) return;
    if (relabelledFor.current === user.uid) return;
    relabelledFor.current = user.uid;

    const byId = new Map(libraryItems.map((i) => [i.id, i]));
    const broken = flashcards.filter((f) =>
      f.libraryItemId && byId.has(f.libraryItemId)
      && f.unit && f.topic && f.unit === f.topic);
    if (!broken.length) return;

    (async () => {
      const patches = [];
      for (const f of broken) {
        const item = byId.get(f.libraryItemId);
        const { unit, topic } = parseDeckTitle(item.title, item.subjectName);
        if (!topic || (unit === f.unit && topic === f.topic)) continue;
        patches.push({ id: f.id, unit: unit || f.unit, topic });
      }
      if (!patches.length) return;
      // Chunked like the orphan cleanup above — the Pi is a Raspberry Pi on a
      // home connection, not something to fire thousands of requests at.
      for (let i = 0; i < patches.length; i += 8) {
        await Promise.all(patches.slice(i, i + 8).map((p) =>
          piPut(`/flashcards/${p.id}`, { unit: p.unit, topic: p.topic }).catch(() => {})));
      }
      setFlashcards((prev) => {
        const m = new Map(patches.map((p) => [p.id, p]));
        return prev.map((f) => m.has(f.id) ? { ...f, ...m.get(f.id) } : f);
      });
      console.info(`[flashcards] relabelled ${patches.length} card(s) with proper unit/topic`);
    })();
  }, [user, ready, libraryItems, flashcards]);

  // ---------- Notes ----------
  const addNote = useCallback(async (note) => {
    const data = {
      title: note.title || 'Untitled note', body: note.body || '',
      subjectId: note.subjectId || null, topic: note.topic || null,
    };
    const created = await piPost('/notes', data);
    setNotes((prev) => [created, ...prev]);
    return created; // { id, ...data }, .id used for navigation
  }, []);

  const updateNote = useCallback(async (id, patch) => {
    setNotes((prev) => prev.map((n) => n.id === id ? { ...n, ...patch } : n));
    await piPut(`/notes/${id}`, patch);
  }, []);

  const deleteNote = useCallback(async (id) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
    await piDelete(`/notes/${id}`);
  }, []);

  // ---------- Timetable ----------
  // A lesson is one slot in the school week: day 0=Mon…6=Sun, and `week` is
  // 'A' | 'B' | 'Both'. Schools on a single repeating week only ever use 'Both'.
  const addLesson = useCallback(async (lesson) => {
    const data = {
      subjectId: lesson.subjectId || null,
      day: Number(lesson.day) || 0,
      week: lesson.week || 'Both',
      startTime: lesson.startTime || '09:00',
      endTime: lesson.endTime || '10:00',
      room: lesson.room || null,
    };
    const created = await piPost('/lessons', data);
    setLessons((prev) => [...prev, created]);
    return created;
  }, []);

  const updateLesson = useCallback(async (id, patch) => {
    setLessons((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
    await piPut(`/lessons/${id}`, patch);
  }, []);

  const deleteLesson = useCallback(async (id) => {
    setLessons((prev) => prev.filter((l) => l.id !== id));
    await piDelete(`/lessons/${id}`);
  }, []);

  // ---------- Tasks (homework / coursework / reading) ----------
  const addTask = useCallback(async (task) => {
    const data = {
      title: task.title || 'Untitled task',
      subjectId: task.subjectId || null,
      dueDate: task.dueDate || null,
      taskType: task.taskType || 'homework',
      priority: task.priority || 'normal',
      complete: false,
    };
    const created = await piPost('/tasks', data);
    setTasks((prev) => [created, ...prev]);
    return created;
  }, []);

  const updateTask = useCallback(async (id, patch) => {
    setTasks((prev) => prev.map((t) => t.id === id ? { ...t, ...patch } : t));
    await piPut(`/tasks/${id}`, patch);
  }, []);

  const deleteTask = useCallback(async (id) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    await piDelete(`/tasks/${id}`);
  }, []);

  // ---------- Assessments (class tests, mocks, modules) ----------
  // Distinct from a unit's final CCEA exam date: these are the interim dates
  // that should pull revision forward without ending it.
  const addAssessment = useCallback(async (a) => {
    const data = {
      title: a.title || 'Assessment',
      subjectId: a.subjectId || null,
      unit: a.unit || null,
      date: a.date || null,
      kind: a.kind || 'class_test', // class_test | mock | module | final
    };
    const created = await piPost('/assessments', data);
    setAssessments((prev) => [...prev, created]);
    return created;
  }, []);

  const updateAssessment = useCallback(async (id, patch) => {
    setAssessments((prev) => prev.map((a) => a.id === id ? { ...a, ...patch } : a));
    await piPut(`/assessments/${id}`, patch);
  }, []);

  const deleteAssessment = useCallback(async (id) => {
    setAssessments((prev) => prev.filter((a) => a.id !== id));
    await piDelete(`/assessments/${id}`);
  }, []);

  // ---------- Notifications ----------
  const markNotificationRead = useCallback(async (id) => {
    const readAt = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, readAt } : n));
    await piPut(`/notifications/${id}`, { readAt });
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const readAt = new Date().toISOString();
    const unread = notifications.filter((n) => !n.readAt);
    setNotifications((prev) => prev.map((n) => n.readAt ? n : { ...n, readAt }));
    await Promise.all(unread.map((n) => piPut(`/notifications/${n.id}`, { readAt }).catch(() => {})));
  }, [notifications]);

  const dismissNotification = useCallback(async (id) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    await piDelete(`/notifications/${id}`);
  }, []);

  // ---------- Nukes ----------
  const nukeAllContent = useCallback(async () => {
    setQuestions([]); setFlashcards([]);
    await piDelete('/nuke-content');
  }, []);

  const deleteAllUserData = useCallback(async () => {
    if (!user) throw new Error('Not signed in.');
    await piDelete('/all');
    await deleteAccountSocial(user.uid).catch(() => {});
    try {
      const uid = user.uid;
      Object.keys(localStorage)
        .filter((k) => k.includes(uid))
        .forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
    setSubjects([]); setTopics([]); setReviews([]); setQuestions([]);
    setAttempts([]); setSessions([]); setFlashcards([]); setFlashcardSessions([]);
    setNotes([]); setSettings(DEFAULT_SETTINGS);
  }, [user]);

  // ---------- Auto-import of central library content ----------
  // The admin publishes finished card decks to the shared `library` (Firestore).
  // Any item matching a subject the student studies is copied into their Pi
  // account ONCE (tagged with libraryItemId so it's never re-imported).
  useEffect(() => {
    if (!user || !ready || !libraryItems.length) return;
    const validSubjectIds = new Set(subjects.map((s) => s.id));
    const haveCard = new Set(
      flashcards
        .filter((f) => f.libraryItemId && validSubjectIds.has(f.subjectId))
        .map((f) => f.libraryItemId),
    );
    // The student's cards per library deck, so a deck regenerated in place
    // can be topped up rather than skipped as "already imported".
    const mineByLib = new Map();
    for (const f of flashcards) {
      if (!f.libraryItemId || !validSubjectIds.has(f.subjectId)) continue;
      if (!mineByLib.has(f.libraryItemId)) mineByLib.set(f.libraryItemId, []);
      mineByLib.get(f.libraryItemId).push(f);
    }
    const orphansByLib = new Map();
    for (const f of flashcards) {
      if (f.libraryItemId && !validSubjectIds.has(f.subjectId)) {
        if (!orphansByLib.has(f.libraryItemId)) orphansByLib.set(f.libraryItemId, []);
        orphansByLib.get(f.libraryItemId).push(f);
      }
    }
    (async () => {
      // Clean up cards whose source library deck was deleted/replaced (e.g. coarse
      // GCSE unit-decks superseded by per-topic spec decks). Runs once per session;
      // the library is loaded (guarded above) so a missing id means a real removal,
      // and user-made cards (no libraryItemId) are never touched.
      if (cleanedStaleFor.current !== user.uid) {
        cleanedStaleFor.current = user.uid;
        const libIds = new Set(libraryItems.map((it) => it.id));
        const stale = flashcards.filter((f) => f.libraryItemId && !libIds.has(f.libraryItemId));
        if (stale.length) {
          const ids = new Set(stale.map((f) => f.id));
          setFlashcards((prev) => prev.filter((f) => !ids.has(f.id)));
          for (let k = 0; k < stale.length; k += 8) {
            await Promise.all(stale.slice(k, k + 8).map((f) => forceDeleteFlashcard(f.id).catch(() => {})));
          }
          // The subjects whose decks were replaced (e.g. coarse GCSE unit-decks →
          // per-topic spec decks) still have the OLD coarse auto-topics. Re-seed
          // them from the current library so topics match the new per-topic decks.
          const affected = new Set(stale.map((f) => f.subjectId).filter((sid) => validSubjectIds.has(sid)));
          for (const sid of affected) {
            const subj = subjects.find((s) => s.id === sid);
            if (subj) {
              await seedTopicsForSubject({
                subjectId: sid, name: subj.name, level: subj.level,
                tier: subj.tier, examDate: subj.examDate,
              });
            }
          }
          // eslint-disable-next-line no-console
          console.info(`[library] removed ${stale.length} stale card(s), re-seeded ${affected.size} subject(s)`);
        }
      }

      for (const item of libraryItems) {
        if (importInFlight.current.has(item.id)) continue;
        if (item.kind !== 'deck' || !item.cards?.length) continue;
        const subject = subjects.find((s) => libraryMatchesSubject(item, s));
        if (!subject) continue;

        if (orphansByLib.has(item.id)) {
          const orphans = orphansByLib.get(item.id);
          try {
            await piPost('/flashcards/reassign-library',
              { libraryItemId: item.id, subjectId: subject.id });
            setFlashcards((prev) =>
              prev.map((f) =>
                orphans.some((o) => o.id === f.id) ? { ...f, subjectId: subject.id } : f));
          } catch (e) {
            console.warn(`Orphan re-assignment failed for "${item.title || item.id}":`, e);
          }
          continue;
        }

        if (haveCard.has(item.id)) {
          // Already imported: bring it up to date if the deck was regenerated
          // (Trello #209). Studied cards are never removed.
          const mine = mineByLib.get(item.id) || [];
          const { fresh, retired } = planDeckTopUp(item, mine);
          if (!fresh.length) continue;
          importInFlight.current.add(item.id);
          try {
            await importLibraryDeck(mine[0]?.subjectId || subject.id, { ...item, cards: fresh });
            if (retired.length) {
              const ids = new Set(retired.map((f) => f.id));
              setFlashcards((prev) => prev.filter((f) => !ids.has(f.id)));
              for (const f of retired) await forceDeleteFlashcard(f.id).catch(() => {});
            }
            // eslint-disable-next-line no-console
            console.info(`[library] updated "${item.title || item.id}": +${fresh.length} / -${retired.length} card(s)`);
          } catch (e) {
            console.warn(`Library top-up failed for "${item.title || item.id}", will retry next load:`, e);
            importInFlight.current.delete(item.id);
          }
          continue;
        }
        importInFlight.current.add(item.id);
        try {
          await importLibraryDeck(subject.id, item);
          // Seed topics only if this subject has NONE yet. Re-seeding on every deck
          // import is what produced duplicate topics; it's also hundreds of
          // redundant writes. seedTopicsForSubject is now idempotent + locked, but
          // skipping the needless reseed is the real fix.
          const hasAnyTopics = topics.some((t) => t.subjectId === subject.id);
          if (!hasAnyTopics) {
            await seedTopicsForSubject({
              subjectId: subject.id, name: subject.name,
              level: subject.level, tier: subject.tier,
              examDate: subject.examDate,
            });
          }
        } catch (e) {
          console.warn(`Library auto-import failed for "${item.title || item.id}", will retry next load:`, e);
          importInFlight.current.delete(item.id);
        }
      }

      // Migration A: old "Unit X: Description" auto-topics don't match backfilled
      // card unit values ("Unit 1.2"). Only re-seed when topics have that old colon
      // format — never wipe properly-named topics (e.g. "Alkanes").
      // Migration B: if all auto-topics are bare unit codes ("Unit 1.2") but a
      // Bitesize curriculum can supply proper names, repair by re-seeding.
      for (const subject of subjects) {
        const imported = flashcards.filter((f) => f.subjectId === subject.id && f.libraryItemId);
        if (!imported.length) continue;
        const autoTopics = topics.filter((t) => t.subjectId === subject.id && t.auto);
        if (!autoTopics.length) continue;

        // Migration A
        const unitSet = new Set(imported.map((f) => f.unit).filter((u) => u && u !== 'General'));
        const topicNames = new Set(autoTopics.map((t) => t.name));
        const hasOldFormat = autoTopics.some((t) => /^Unit\s+\d+\s*:/i.test(t.name));
        const hasMatch = unitSet.size && [...unitSet].some((u) => topicNames.has(u));
        if (hasOldFormat && !hasMatch) {
          await clearAutoTopics(subject.id);
          await seedTopicsForSubject({
            subjectId: subject.id, name: subject.name,
            level: subject.level, tier: subject.tier, examDate: subject.examDate,
          });
          continue;
        }

        // Migration B: all topics are "Unit X.Y" codes — check if Bitesize gives better names
        const allUnitCodes = autoTopics.every((t) => /^Unit\s+\d+\.\d+/.test(t.name));
        if (allUnitCodes) {
          try {
            const { getCurriculum } = await import('../lib/curriculum.js');
            const cur = await getCurriculum(subject);
            const curNames = (cur?.units || []).map((u) => u.name).filter(Boolean);
            if (curNames.length && curNames.some((n) => !/^Unit\s+\d+\.\d+/.test(n))) {
              await clearAutoTopics(subject.id);
              await seedTopicsForSubject({
                subjectId: subject.id, name: subject.name,
                level: subject.level, tier: subject.tier, examDate: subject.examDate,
              });
              continue;
            }
          } catch { /* no curriculum, unit codes are fine */ }
        }

        // Migration D: a subject regenerated from the spec gains topics, and a
        // student who already had it kept the old list. Their decks top
        // themselves up (planDeckTopUp) but the topics didn't, so the new
        // cards arrived with nothing to reach them from — Software Systems
        // Development landed with 405 cards against one topic. Additive on
        // purpose: re-seeding would clear the schedule and rating on every
        // topic they've been revising. See lib/topicTopUp.js for why it only
        // acts on a list it can recognise.
        try {
          const { getCurriculum } = await import('../lib/curriculum.js');
          const cur = await getCurriculum(subject);
          const missing = planTopicTopUp(curriculumTopicList(cur),
            topics.filter((t) => t.subjectId === subject.id));
          let order = autoTopics.length;
          for (const t of missing) {
            await addTopic({
              subjectId: subject.id, name: t.name, unit: t.unit,
              examDate: subject.examDate, auto: true, spreadIndex: order++,
            });
          }
        } catch { /* offline, or nothing published for this subject */ }

        // Migration C: backfill `unit` tag on topics seeded before unit-tagging was
        // introduced. Derive from topic name — "Unit X.Y ..." → "Unit X",
        // spec-style "1.3 Topic" → "Unit 1".
        const needsUnit = autoTopics.filter((t) => !t.unit);
        if (needsUnit.length) {
          for (const t of needsUnit) {
            const unit = parentUnit(t.name);
            if (unit) await piPut(`/topics/${t.id}`, { unit });
          }
        }
      }
    })();
  }, [user, ready, libraryItems, subjects, flashcards, importLibraryDeck, forceDeleteFlashcard, seedTopicsForSubject]); // eslint-disable-line react-hooks/exhaustive-deps

  // One-time cleanup of duplicate topics created by the old un-guarded seeding
  // (see seedTopicsForSubject). Keeps one topic per subject+name+unit — preferring
  // a manual topic or one with review history — and deletes the surplus AUTO
  // copies. Runs once per session; the seeding guard prevents new duplicates.
  useEffect(() => {
    if (!user || !ready || dedupedFor.current === user.uid || !topics.length) return;
    const seen = new Map(); // key -> kept topic
    const losers = [];
    const score = (t) => (t.auto ? 0 : 2) + ((t.lastReviewed || t.reps || t.repetitions) ? 1 : 0);
    for (const t of topics) {
      const key = `${t.subjectId}|${String(t.name || '').trim().toLowerCase()}|${t.unit || ''}`;
      const kept = seen.get(key);
      if (!kept) { seen.set(key, t); continue; }
      if (score(t) > score(kept)) { losers.push(kept); seen.set(key, t); }
      else { losers.push(t); }
    }
    // Never delete a manual topic during cleanup — only surplus auto copies.
    const toDelete = losers.filter((t) => t.auto);
    dedupedFor.current = user.uid; // mark before async so the effect can't re-enter
    if (!toDelete.length) return;
    const ids = new Set(toDelete.map((t) => t.id));
    setTopics((prev) => prev.filter((t) => !ids.has(t.id)));
    (async () => {
      // Delete in small parallel batches so a few hundred surplus rows clear fast.
      const list = [...ids];
      for (let i = 0; i < list.length; i += 8) {
        await Promise.all(list.slice(i, i + 8).map((id) =>
          piDelete(`/topics/${id}`).catch(() => {})));
      }
      // eslint-disable-next-line no-console
      console.info(`[topics] removed ${list.length} duplicate topic(s)`);
    })();
  }, [user, ready, topics]);

  // Global study streak (any activity type counts).
  const streakInfo = useMemo(() => computeStreak(
    reviews.map((r) => r.date),
    attempts.map((a) => a.date),
    sessions.map((s) => s.date),
    // Flashcards count once a day's sessions reach the minimum (M2).
    flashcardStudyDays(flashcardSessions),
    // A day with double the minimum can repair a single missed day with no
    // freeze spent (M3), so a one-off bad day isn't the difference between
    // keeping a long streak and not. Rest days (M7) are the student's own
    // chosen weekly days off; examDates (M7's other half) is the same
    // exemption but automatic, for the actual days an exam is sat.
    {
      doubleDays: flashcardStudyDays(flashcardSessions, 2 * MIN_CARDS_FOR_STUDY_DAY),
      restDays: settings.restDays,
      examDates: examPauseDates(subjects),
    },
  ), [reviews, attempts, sessions, flashcardSessions, settings.restDays, subjects]);

  // Every day with study activity (any source), deduped and sorted — the same
  // assembly computeStreak() folds its inputs into, just kept as a flat list
  // rather than a streak count. Feeds the friend-streak feature (plan So3):
  // a friend's client intersects this with the `recentStudyDays` it reads off
  // our public profile to work out a mutual streak, with no shared doc either
  // side has to write to.
  const myStudyDays = useMemo(() => {
    const days = new Set([
      ...reviews.map((r) => r.date),
      ...attempts.map((a) => a.date),
      ...sessions.map((s) => s.date),
      ...flashcardStudyDays(flashcardSessions),
    ].filter(Boolean));
    return [...days].sort();
  }, [reviews, attempts, sessions, flashcardSessions]);

  // Lifetime XP + level.
  const xp = useMemo(
    () => computeXp({ attempts, flashcardSessions, flashcards, bonus: settings.bonusXp }),
    [attempts, flashcardSessions, flashcards, settings.bonusXp]);
  const level = useMemo(() => levelInfo(xp), [xp]);

  // This week's XP only, for the weekly league (plan So2) — resets every
  // Monday rather than the all-time total above, which an early joiner can
  // never be caught on.
  const weekKey = useMemo(() => weekStartDate(), []);
  const weeklyXp = useMemo(
    () => computeWeeklyXp({ attempts, flashcardSessions }),
    [attempts, flashcardSessions, weekKey]);
  // Cards reviewed this week, regardless of right/wrong — the volume figure
  // a study group's shared goal (plan So1) is measured against, as opposed
  // to weeklyXp which only rewards correct answers.
  const weeklyCards = useMemo(
    () => computeWeeklyCards({ flashcardSessions }),
    [flashcardSessions, weekKey]);

  // Keep the user's public profile in sync. Still uses Firestore for cross-user
  // social features (leaderboards, friend challenges).
  const lastProfileSig = useRef('');
  useEffect(() => {
    if (!user || !ready) return;
    const studied = reviews.length + attempts.length;
    const minutes = reviews.reduce((a, r) => a + (r.minutes || 0), 0)
      + attempts.reduce((a, x) => a + (x.minutes || 0), 0);
    const sig = `${streakInfo.streak}|${studied}|${minutes}|${xp}|${weeklyXp}|${weekKey}|${user.displayName}|${user.photoURL}`;
    if (sig === lastProfileSig.current) return;
    lastProfileSig.current = sig;
    upsertProfile(user.uid, {
      handle: (user.email || '').toLowerCase(),
      name: user.displayName || (user.email || '').split('@')[0] || 'Student',
      photo: user.photoURL || null,
      streak: streakInfo.streak,
      studied,
      minutes,
      xp,
      level: level.level,
    }).catch(() => { /* offline / rules, non-fatal */ });
    // A separate write: until firestore.rules ships support for these two
    // new fields, a combined write would have Firestore reject the WHOLE
    // document (its rule checks every field on the doc, not just this
    // request's), silently breaking the streak/xp sync above along with it.
    // Split, only this one quietly no-ops in the gap between this code
    // shipping and the rules deploy (plan So2).
    upsertProfile(user.uid, { weeklyXp, weekKey }).catch(() => { /* offline / rules, non-fatal */ });
  }, [user, user?.displayName, ready, streakInfo.streak, reviews, attempts, xp, level.level, weeklyXp, weekKey]);

  // weeklyCards (plan So1) gets the same split-write treatment as weeklyXp
  // above, for the same reason: it isn't in firestore.rules' hasOnly list
  // yet, so a combined write would have the whole profile doc rejected until
  // a human runs the rules deploy.
  const lastWeeklyCardsSig = useRef('');
  useEffect(() => {
    if (!user || !ready) return;
    const sig = `${weeklyCards}|${weekKey}`;
    if (sig === lastWeeklyCardsSig.current) return;
    lastWeeklyCardsSig.current = sig;
    upsertProfile(user.uid, { weeklyCards, weekKey }).catch(() => { /* offline / rules, non-fatal */ });
  }, [user, ready, weeklyCards, weekKey]);

  // Mirror the rolling study-day window onto the public profile too (plan
  // So3), gated on its own signature rather than the one above — myStudyDays
  // already changes less often than reviews/attempts (it's deduped by day).
  // A THIRD separate upsertProfile() call for the same reason weeklyXp/weekKey
  // got their own: hasOnly in firestore.rules rejects the WHOLE document if a
  // field isn't in the deployed rules yet, so splitting the write means only
  // this one field quietly no-ops in the gap before a human runs
  // `firebase deploy --only firestore:rules`, without breaking the
  // streak/xp/weeklyXp syncs above.
  const lastRecentDaysSig = useRef('');
  useEffect(() => {
    if (!user || !ready) return;
    const recent = myStudyDays.slice(-RECENT_STUDY_DAYS_WINDOW);
    const sig = recent.join(',');
    if (sig === lastRecentDaysSig.current) return;
    lastRecentDaysSig.current = sig;
    upsertProfile(user.uid, { recentStudyDays: recent }).catch(() => { /* offline / rules, non-fatal */ });
  }, [user, ready, myStudyDays]);

  // Regenerate derived notifications (exams, streak, overdue work) whenever the
  // inputs change. Each carries a stable dedupeKey and the Pi treats a repeat
  // create as a no-op, so running this on every change is safe.
  const syncedKeys = useRef(new Set());
  useEffect(() => {
    if (!user || !ready) return;
    const wanted = deriveNotifications({ subjects, settings, streak: streakInfo.streak, studiedToday: streakInfo.studiedToday, tasks });
    const have = new Set(notifications.map((n) => n.dedupeKey).filter(Boolean));
    const missing = wanted.filter((n) => !have.has(n.dedupeKey) && !syncedKeys.current.has(n.dedupeKey));
    if (!missing.length) return;
    missing.forEach((n) => syncedKeys.current.add(n.dedupeKey));
    (async () => {
      for (const n of missing) {
        try {
          const created = await piPost('/notifications', n);
          setNotifications((prev) => prev.some((x) => x.id === created.id) ? prev : [created, ...prev]);
        } catch { syncedKeys.current.delete(n.dedupeKey); }
      }
    })();
  }, [user, ready, subjects, settings, streakInfo.streak, streakInfo.studiedToday, tasks]); // eslint-disable-line

  // Mirror friend encouragements into the notification centre (Trello #140).
  // The 'encouragement' kind existed but nothing fed it — encouragements only
  // reached the Friends inbox. Subscribe and forward recent ones to the Pi so
  // they surface alongside exam/streak/homework alerts. Idempotent on the Pi
  // via dedupeKey, so a stale `notifications` snapshot here is harmless.
  const encSyncedKeys = useRef(new Set());
  useEffect(() => {
    if (!user || !ready) return undefined;
    return watchEncouragements(user.uid, (list) => {
      const cutoff = Date.now() - ENCOURAGEMENT_MAX_AGE_MS;
      const fresh = list.filter((e) => {
        const ms = e.ts?.toMillis?.() ?? (e.ts?.seconds || 0) * 1000;
        return !ms || ms >= cutoff;
      });
      const have = new Set(notifications.map((n) => n.dedupeKey).filter(Boolean));
      const missing = fresh
        .map(encouragementNotification)
        .filter((n) => !have.has(n.dedupeKey) && !encSyncedKeys.current.has(n.dedupeKey));
      if (!missing.length) return;
      missing.forEach((n) => encSyncedKeys.current.add(n.dedupeKey));
      (async () => {
        for (const n of missing) {
          try {
            const created = await piPost('/notifications', n);
            setNotifications((prev) => prev.some((x) => x.id === created.id) ? prev : [created, ...prev]);
          } catch { encSyncedKeys.current.delete(n.dedupeKey); }
        }
      })();
    });
  }, [user, ready]); // eslint-disable-line react-hooks/exhaustive-deps


  // What students study: every card except library cards hidden for everyone
  // or reported by this student. Internal bookkeeping (library top-ups,
  // orphan repair) keeps using the full list, or a hidden card would look
  // missing and be re-imported on every load.
  const visibleFlashcards = useMemo(() => {
    const hidden = cardKeySet([...cardHides.hidden, ...cardHides.reportedByMe]);
    return hidden.size ? flashcards.filter((c) => !cardInSet(c, hidden)) : flashcards;
  }, [flashcards, cardHides]);

  const reportCard = useCallback(async (card, reason) => {
    if (!card?.libraryItemId) return;
    const row = { libraryItemId: card.libraryItemId, frontKey: frontKey(card.front) };
    setCardHides((h) => ({ ...h, reportedByMe: [...h.reportedByMe, row] }));
    await piPost('/card-reports', { libraryItemId: card.libraryItemId, front: card.front, back: card.back, reason });
  }, []);

  const value = useMemo(() => ({
    ready, dataLoadError, retryDataLoad, subjects, topics, reviews, questions, attempts, sessions,
    flashcards: visibleFlashcards, flashcardSessions, notes, settings, libraryItems,
    lessons, tasks, assessments, notifications,
    streak: streakInfo.streak, studiedToday: streakInfo.studiedToday,
    // Freeze state travels with the streak so the UI can say a day was
    // covered rather than silently papering over a miss.
    frozenDays: streakInfo.frozenDays, freezesLeft: streakInfo.freezesLeft,
    // Days a double session repaired without spending a freeze (M3).
    repairedDays: streakInfo.repairedDays,
    xp, level, weeklyXp, weeklyCards,
    myStudyDays,
    saveSettings,
    addNote, updateNote, deleteNote,
    addLesson, updateLesson, deleteLesson,
    addTask, updateTask, deleteTask,
    addAssessment, updateAssessment, deleteAssessment,
    markNotificationRead, markAllNotificationsRead, dismissNotification,
    addSubject, updateSubject, deleteSubject,
    addTopic, updateTopic, deleteTopic, clearAutoTopics, seedTopicsForSubject, recordReview,
    importQuestionBank, updateQuestion, deleteQuestion, deletePaper, recordAttempt, recordSession,
    addFlashcards, updateFlashcard, deleteFlashcard, deleteFlashcardsForSubject,
    deleteLibraryData, nukeAllContent, deleteAllUserData,
    recordFlashcardSession, reportCard,
    refreshLibrary,
  }), [ready, dataLoadError, retryDataLoad, subjects, topics, reviews, questions, attempts, sessions,
    visibleFlashcards, reportCard, flashcardSessions, notes, settings, libraryItems, streakInfo, xp, level, weeklyXp,
    weeklyCards, myStudyDays,
    lessons, tasks, assessments, notifications,
    markNotificationRead, markAllNotificationsRead, dismissNotification,
    addNote, updateNote, deleteNote,
    addLesson, updateLesson, deleteLesson,
    addTask, updateTask, deleteTask,
    addAssessment, updateAssessment, deleteAssessment,
    saveSettings, addSubject, updateSubject, deleteSubject,
    addTopic, updateTopic, deleteTopic, clearAutoTopics, seedTopicsForSubject, recordReview,
    importQuestionBank, updateQuestion, deleteQuestion, deletePaper, recordAttempt, recordSession,
    addFlashcards, updateFlashcard, deleteFlashcard, deleteFlashcardsForSubject,
    deleteLibraryData, nukeAllContent, deleteAllUserData,
    recordFlashcardSession,
    refreshLibrary]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
