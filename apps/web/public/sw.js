/* Runs in the background: shows notifications, and a friendly page when there is no internet.
   App files are deliberately not stored, so people always get the latest version. */
const API = new URL(self.location.href).searchParams.get('api') ?? '/api/v1';
const CACHE = 'neqtra-offline-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add('/offline.html')));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
});

self.addEventListener('push', (event) => {
  const { title, body, url, tag, approveToken } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: Boolean(tag),
      icon: '/icons/icon-green-192.png',
      badge: '/icons/badge-green-96.png',
      data: { url, approveToken },
      // iPhones don't show buttons; tapping opens the reply there
      ...(approveToken && {
        requireInteraction: true,
        actions: [
          { action: 'approve', title: 'Approve & send' },
          { action: 'open', title: 'Review' },
        ],
      }),
    })
  );
});

/** Approves without opening the app, then says how it went. */
async function approve({ data, tag }) {
  let title = 'Reply sent';
  let body = '';
  try {
    const res = await fetch(`${API}/notifications/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: data.approveToken }),
    });
    const { success, data: result, error } = await res.json();
    if (success && result.outcomeUnknown) {
      title = 'Could not confirm';
      body = 'Check your Sent mail before sending this reply again.';
    } else if (!success || !result.delivered) {
      title = 'Reply not sent';
      body = (success ? result.note : error.message) ?? 'Tap to open it in Neqtra.';
    }
  } catch {
    title = 'Could not confirm';
    body = 'The connection was lost. Tap to check in Neqtra whether the reply was sent.';
  }
  await self.registration.showNotification(title, {
    body,
    tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: data.url },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'approve') {
    event.waitUntil(approve(event.notification));
    return;
  }
  const url = new URL(event.notification.data?.url ?? '/app', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).pathname.startsWith('/app'));
      if (!open) return self.clients.openWindow(url.href);
      await open.focus();
      // The running app moves to the page itself, without reloading
      open.postMessage({ type: 'open-link', path: url.pathname + url.search });
    })
  );
});
