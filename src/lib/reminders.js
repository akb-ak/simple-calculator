import { useEffect, useState } from 'react';

/** Live online/offline status from the browser. */
export function useOnlineStatus() {
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

/**
 * Client-side study reminders via the Web Notifications API. (Roadmap #13.)
 *
 * This is the no-backend slice: while the app is open in any tab, if the user
 * has opted in and it's past their chosen hour with topics still due and not yet
 * studied today, fire one local notification per day. (True background web-push
 * needs a service worker + VAPID + push service — tracked separately.)
 */

export function notificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

const LAST_KEY = 'revize_notify_last';

export function useStudyReminder({ enabled, hour = 18, pending = 0, studiedToday = false }) {
  useEffect(() => {
    if (!enabled || !notificationsSupported()) return undefined;

    const check = () => {
      if (Notification.permission !== 'granted') return;
      if (studiedToday || pending <= 0) return;
      const now = new Date();
      if (now.getHours() < hour) return;
      const today = now.toISOString().slice(0, 10);
      let last = null;
      try { last = localStorage.getItem(LAST_KEY); } catch { /* ignore */ }
      if (last === today) return;
      try { localStorage.setItem(LAST_KEY, today); } catch { /* ignore */ }
      try {
        new Notification('RevizeNAI', {
          body: `${pending} topic${pending !== 1 ? 's' : ''} due today, keep your streak alive.`,
          tag: 'revize-daily',
        });
      } catch { /* notification construction can throw on some platforms */ }
    };

    check(); // fire immediately if conditions already met on mount
    const id = setInterval(check, 5 * 60 * 1000); // re-check every 5 min while open
    return () => clearInterval(id);
  }, [enabled, hour, pending, studiedToday]);
}
