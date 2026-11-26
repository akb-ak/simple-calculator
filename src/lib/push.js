/**
 * Real (background) web-push reminders (plan M4).
 *
 * lib/reminders.js's useStudyReminder only fires while the app is open in a
 * tab — exactly when a reminder is least needed, since a student who hasn't
 * opened the app that day was never going to see it. This is the other half:
 * a service worker (public/sw.js) + a push subscription the Pi can wake at
 * the student's chosen hour even with the app fully closed.
 *
 * The subscription itself rides on the existing settings blob
 * (`pushSubscription`, saved via DataContext's saveSettings) rather than a
 * dedicated endpoint — the Pi's PUT /settings already merges an arbitrary
 * patch into that per-user JSON document.
 */
import { piGet } from './piClient.js';

export function pushSupported() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

/** urlsafe-base64 (no padding) -> Uint8Array, the form applicationServerKey needs. */
export function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function registerWorker() {
  return navigator.serviceWorker.register('/sw.js');
}

/**
 * Subscribe this browser to push and hand the subscription to `saveSettings`
 * (DataContext) so the Pi can use it. Returns 'subscribed', or a reason it
 * didn't happen ('unsupported' | 'not-configured' | 'denied' | 'error') the
 * caller can show as a hint, mirroring requestNotificationPermission's shape.
 */
export async function subscribeToPush(saveSettings) {
  if (!pushSupported()) return 'unsupported';

  let vapidKey;
  try {
    const status = await piGet('/push/vapid-public-key');
    if (!status?.configured || !status.publicKey) return 'not-configured';
    vapidKey = status.publicKey;
  } catch {
    return 'not-configured';
  }

  if (Notification.permission !== 'granted') {
    const perm = await Notification.requestPermission().catch(() => 'denied');
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'error';
  }

  try {
    const reg = await registerWorker();
    const existing = await reg.pushManager.getSubscription();
    const sub = existing || await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
    await saveSettings({ pushSubscription: sub.toJSON() });
    return 'subscribed';
  } catch {
    return 'error';
  }
}

/** Undo subscribeToPush: drop the browser subscription and clear it server-side. */
export async function unsubscribeFromPush(saveSettings) {
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = await reg?.pushManager.getSubscription();
      await sub?.unsubscribe();
    }
  } catch {
    // Best effort — even if the browser side fails, still clear it server-side
    // so the Pi stops trying to reach a subscription the student turned off.
  }
  await saveSettings({ pushSubscription: null });
}
