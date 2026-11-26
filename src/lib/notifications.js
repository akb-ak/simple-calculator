/**
 * Notification centre (Trello #132).
 *
 * Before this there was no notification model at all — an exam nudge was
 * derived state computed on render, a streak reminder was a fire-and-forget
 * browser Notification, and an encouragement was a Firestore doc. Each is now
 * normalised into one record shape and persisted on the Pi, so read state
 * follows a student across devices rather than living in localStorage.
 *
 * Derived notifications (exams, streak) are regenerated on every app open and
 * carry a stable `dedupeKey`; the Pi treats a repeat create as a no-op, so this
 * is safe to run as often as we like.
 *
 * Delivery is in-app only. Real push would need a service worker plus FCM
 * setup, which is a separate job — see the card.
 */
import dayjs from 'dayjs';

export const DEFAULT_EXAM_LEAD_DAYS = [35, 28, 21, 14, 7, 3, 1];

export const KINDS = {
  exam: { label: 'Exam', tone: 'error' },
  streak: { label: 'Streak', tone: 'warning' },
  encouragement: { label: 'Crew', tone: 'primary' },
  task: { label: 'Due', tone: 'info' },
};

/** Build the notification records that *should* exist right now. */
export function deriveNotifications({ subjects = [], settings = {}, streak = 0, studiedToday = false, tasks = [] }, today = dayjs()) {
  const t = dayjs(today).startOf('day');
  const out = [];
  const leads = settings.examLeadDays?.length ? settings.examLeadDays : DEFAULT_EXAM_LEAD_DAYS;

  // ── Exams. One per (unit, lead) so each milestone lands once. ──
  for (const s of subjects) {
    const sittings = (s.units?.length ? s.units : [{ id: s.id, name: null, examDate: s.examDate }])
      .filter((u) => u.examDate && !u.examComplete);
    for (const u of sittings) {
      const days = dayjs(u.examDate).startOf('day').diff(t, 'day');
      if (days < 0) continue;
      const hit = leads.find((l) => l === days);
      if (hit == null && !(settings.examRemindDaily && days <= 7)) continue;
      const label = u.name ? `${s.name} · ${u.name}` : s.name;
      out.push({
        kind: 'exam',
        dedupeKey: `exam:${s.id}:${u.name || 'main'}:${days}`,
        title: days === 0 ? `${label} is today` : `${label} in ${days} day${days === 1 ? '' : 's'}`,
        body: dayjs(u.examDate).format('ddd D MMM YYYY'),
        actionUrl: `/subject/${s.id}`,
      });
    }
  }

  // ── Missing exam dates — the nudge that used to be a strip on HQ. ──
  const undated = subjects.filter((s) => !s.examDate && !(s.units || []).some((u) => u.examDate));
  if (undated.length) {
    out.push({
      kind: 'exam',
      dedupeKey: `exam-dates-missing:${undated.length}`,
      title: `${undated.length} subject${undated.length === 1 ? '' : 's'} without exam dates`,
      body: 'Scheduling is exam-aware, add dates so revision tightens as they approach.',
      actionUrl: '/you',
    });
  }

  // ── Units dated only in part. The nudge above only fires when a subject has
  // NO date anywhere, so a subject with four units and one date looked handled
  // while three units' topics were still scheduled with no exam to aim at
  // (roadmap #1). Exam-complete units are excluded — those are finished, not
  // missing.
  const partlyDated = subjects.filter((s) => {
    const units = s.units || [];
    if (units.length < 2) return false;
    return units.some((u) => u.examDate) && units.some((u) => !u.examDate && !u.examComplete);
  });
  for (const s of partlyDated) {
    const missing = (s.units || []).filter((u) => !u.examDate && !u.examComplete);
    out.push({
      kind: 'exam',
      dedupeKey: `unit-dates-missing:${s.id}:${missing.length}`,
      title: `${s.name}: ${missing.length} unit${missing.length === 1 ? '' : 's'} still undated`,
      body: `${missing.slice(0, 3).map((u) => u.name).join(' · ')}, topics in ${missing.length === 1 ? 'it' : 'them'} are scheduled with no exam to aim at.`,
      actionUrl: '/you',
    });
  }

  // ── Streak, once per day and only while it is still savable. ──
  if (settings.streakReminder !== false && !studiedToday && streak > 0) {
    out.push({
      kind: 'streak',
      dedupeKey: `streak:${t.format('YYYY-MM-DD')}`,
      title: `Keep your ${streak}-day streak alive`,
      body: 'You have not studied yet today.',
      actionUrl: '/',
    });
  }

  // ── Overdue homework. ──
  const overdue = tasks.filter((x) => !x.complete && x.dueDate && dayjs(x.dueDate).startOf('day').isBefore(t));
  if (overdue.length) {
    out.push({
      kind: 'task',
      dedupeKey: `tasks-overdue:${t.format('YYYY-MM-DD')}:${overdue.length}`,
      title: `${overdue.length} overdue task${overdue.length === 1 ? '' : 's'}`,
      body: overdue.slice(0, 3).map((x) => x.title).join(' · '),
      actionUrl: '/timetable',
    });
  }

  return out;
}

/** ms age past which a friend encouragement is too stale to surface as new. */
export const ENCOURAGEMENT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * One notification record for a friend encouragement (Trello #140).
 *
 * The `encouragement` kind existed from the start but nothing ever fed it —
 * encouragements only landed in the Friends inbox. DataContext now subscribes
 * to them and forwards recent ones through here so "Crew" alerts show up
 * alongside exam, streak and homework ones.
 */
export function encouragementNotification(e) {
  return {
    kind: 'encouragement',
    dedupeKey: `encouragement:${e.id}`,
    title: `${e.fromName || 'A friend'} sent you encouragement`,
    body: e.phrase || '',
    actionUrl: '/friends',
  };
}

export const unreadCount = (list) => list.filter((n) => !n.readAt).length;

/** Newest first, unread above read. */
export function sortNotifications(list) {
  return [...list].sort((a, b) => {
    if (!!a.readAt !== !!b.readAt) return a.readAt ? 1 : -1;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}
