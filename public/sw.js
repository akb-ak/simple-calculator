/**
 * RevizeNAI service worker — push notifications only (M4).
 *
 * This is not a PWA/offline cache: the app has no offline story and this
 * worker doesn't add one. Its only job is receiving a push event while the
 * app isn't open (Notifications while the tab is open are handled directly
 * by lib/reminders.js, no service worker needed for those) and routing a
 * click on the resulting notification back into the app.
 */

self.addEventListener('install', () => {
  // Take over immediately — there's no cached content to version, so there's
  // nothing to lose by skipping the usual wait for old tabs to close.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = { title: 'RevizeNAI', body: 'You have revision due today.', url: '/' };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    // Non-JSON push payload (shouldn't happen, the Pi always sends JSON) —
    // fall back to the default message rather than dropping the notification.
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.png',
      badge: '/favicon-48x48.png',
      tag: 'revize-daily',
      data: { url: payload.url || '/' },
    })
  );
});

// Focus an already-open tab rather than opening a new one where possible —
// a student who taps the notification wants to land in their app, not a
// second copy of it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })
  );
});
