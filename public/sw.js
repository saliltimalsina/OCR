/*
 * Service worker.
 *
 * Two jobs, both modest on purpose:
 *
 *   1. Keep the app shell available offline. All the data lives in IndexedDB, so
 *      once the shell is cached the app genuinely works with no network — which
 *      matters when someone is standing in a shop on a bad connection.
 *   2. Host the win check. Periodic Background Sync fetches the winners feed and
 *      fires a *local* notification on a match, so nothing about a person's coupons
 *      ever leaves the device. Chrome/Android only, and it requires the PWA to be
 *      installed; iOS has no equivalent, which is why the in-app win state has to
 *      carry the urgency on its own.
 */

const SHELL_CACHE = 'bill-shell-v1';
const SHELL_URLS = ['/', '/bills', '/prizes', '/scan', '/settings', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The winners feed must never be served stale from here — a cached copy could
  // hide a win. Network-only, and the page keeps its own last-known-good copy.
  if (url.pathname.startsWith('/api/')) return;

  // Tesseract's wasm core and language data: immutable, several megabytes, and
  // needed before any bill can be read. Cache-first, so OCR works offline after the
  // first scan and never re-downloads on a cold start.
  if (url.pathname.startsWith('/tesseract/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        });
      }),
    );
    return;
  }

  // Network-first for navigations so a deploy is picked up promptly, with the cache
  // as the offline fallback.
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached ?? caches.match('/'))),
  );
});

/** Fired by Periodic Background Sync when registered. */
self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'check-winners') return;
  event.waitUntil(checkWinners());
});

async function checkWinners() {
  try {
    const response = await fetch('/api/winners', { cache: 'no-store' });
    if (!response.ok) return;
    const feed = await response.json();

    const held = await readHeldCoupons();
    if (held.length === 0) return;

    const winning = new Set(feed.allWinners ?? []);
    const hits = held.filter((couponNo) => winning.has(couponNo));
    if (hits.length === 0) return;

    await self.registration.showNotification('तपाईंको कुपन जित्यो!', {
      body: 'पुरस्कार दाबी गर्ने अन्तिम मिति नजिकै छ — विवरण हेर्नुहोस्।',
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: 'bill-win',
      data: { url: '/prizes' },
      requireInteraction: true,
    });
  } catch {
    // A failed background check is not worth surfacing; the page re-checks on open.
  }
}

/** Read coupon numbers straight out of IndexedDB — no server involvement. */
function readHeldCoupons() {
  return new Promise((resolve) => {
    const open = indexedDB.open('bill');
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const database = open.result;
      if (!database.objectStoreNames.contains('coupons')) return resolve([]);
      const request = database.transaction('coupons', 'readonly').objectStore('coupons').getAll();
      request.onerror = () => resolve([]);
      request.onsuccess = () =>
        resolve((request.result ?? []).map((row) => row.couponNo).filter(Boolean));
    };
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url ?? '/prizes';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((clients) => {
      const existing = clients.find((client) => 'focus' in client);
      if (existing) {
        existing.navigate(target);
        return existing.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
