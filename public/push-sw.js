// Runs in the background, so it can show a notification while the app is closed
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const openPages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
const home = new URL('./', self.location);

self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch (_) { /* shown as a plain notification */ }
  event.waitUntil(Promise.all([
    // Browsers require that something is always shown
    self.registration.showNotification(message.title || 'SPAUL', {
      body: message.body || '',
      icon: new URL('icons/Icon-192.png', home).href,
      badge: new URL('icons/badge-96.png', home).href,
      data: { type: message.type || '' },
    }),
    openPages().then((pages) => pages.forEach((page) => page.postMessage({ spaul: 'received' }))),
  ]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { type } = event.notification.data || {};
  event.waitUntil(openPages().then((pages) => {
    const page = pages.find((p) => p.url.startsWith(home.href));
    if (!page) return self.clients.openWindow(`${home.href}?alert=${encodeURIComponent(type)}`);
    page.postMessage({ spaul: 'opened', type });
    return page.focus();
  }));
});
