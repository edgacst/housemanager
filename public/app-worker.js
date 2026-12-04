/* global caches */
const offlineCache = 'housemanager-offline-v1';
const offlinePage = '/offline.html';
const badgeCache = 'housemanager-app-badge-v1';
const badgeStateUrl = new URL('/.housemanager-badge-state', self.location.origin).href;
let badgeQueue = Promise.resolve();

function notificationPath(path) {
  return ['/tenant', '/staff', '/admin', '/qna?waiting=1', '/qna?mine=1'].includes(path) ? path : '/app';
}

function updateBadge(badge, fromPush = false) {
  badgeQueue = badgeQueue.catch(() => {}).then(async () => {
    const cache = await caches.open(badgeCache);
    if (!fromPush && badge?.account === null) {
      await cache.delete(badgeStateUrl);
      await self.navigator.clearAppBadge?.();
      return;
    }
    if (typeof badge?.account !== 'string' || badge.account.length !== 36
      || !Number.isSafeInteger(badge.count) || badge.count < 0
      || !Number.isSafeInteger(badge.revision) || badge.revision < 0) return;
    const previous = await (await cache.match(badgeStateUrl))?.json();
    if (fromPush && previous?.account !== badge.account) return;
    if (previous?.account === badge.account && previous.revision > badge.revision) return;
    await cache.put(badgeStateUrl, new Response(JSON.stringify(badge)));
    if (badge.count > 0) await self.navigator.setAppBadge?.(badge.count);
    else await self.navigator.clearAppBadge?.();
  });
  return badgeQueue.catch(() => {});
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(offlineCache);
    await cache.add(offlinePage);
    await self.skipWaiting();
  })());
});

self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { payload = null; }
  event.waitUntil(Promise.all([
    self.registration.showNotification('하우스매니저', {
      body: typeof payload?.body === 'string' ? payload.body : '하우스매니저에 새 알림이 있습니다.',
      icon: '/app-192.png',
      tag: typeof payload?.id === 'string' ? payload.id : undefined,
      data: { path: notificationPath(payload?.path) },
    }),
    updateBadge(payload?.badge, true),
    self.clients.matchAll({ type: 'window' }).then((clients) => {
      clients.forEach((client) => client.postMessage({ type: 'housemanager-device-push' }));
    }),
  ]));
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'housemanager-badge') return;
  event.waitUntil(updateBadge(event.data.badge));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(notificationPath(event.notification.data?.path), self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => { const url = new URL(client.url); return url.pathname === target.pathname && url.search === target.search; });
    if (existing) await existing.focus();
    else await self.clients.openWindow(target.href);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('housemanager-offline-') && key !== offlineCache).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const path = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || path.origin !== self.location.origin || !/^\/(?:(?:admin|app|features|login|notices|pricing|install|privacy|qna|signup|staff|tenant|terms)\/?)?$/.test(path.pathname)) return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.match(offlinePage)) ?? Response.error()));
});
