/* Shalom Stream service worker: installable app + offline shell + push notifications */
const CACHE = 'shalomstream-v8';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './badge-96.png', './notif-icon.png'];
/* Outside files the page needs to start (the Supabase library and fonts). Kept so the app opens with no internet. */
const OUTSIDE = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Newsreader:opsz,wght@6..72,400;6..72,500;6..72,600&display=swap'
];
const OUTSIDE_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const NAV_WAIT = 4000;   /* slow connection: open the saved page after 4 seconds, keep updating it in the background */

self.addEventListener('install', e => {
  /* Never let one missing file stop the install */
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all([
        ...SHELL.map(u => c.add(u).catch(() => {})),
        ...OUTSIDE.map(u => fetch(new Request(u, { mode: 'no-cors' })).then(r => c.put(u, r)).catch(() => {}))
      ]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;                  /* audio and video streaming goes straight to the network */
  const url = new URL(req.url);

  /* Supabase library and fonts: saved copy first, refreshed quietly in the background */
  if (OUTSIDE_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.open(CACHE).then(async c => {
        const hit = await c.match(req);
        const net = fetch(req).then(res => {
          if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
          return res;
        }).catch(() => hit);
        if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
        return net;
      })
    );
    return;
  }

  if (url.origin !== location.origin) return;           /* Supabase data, songs and other media go straight to the network */

  if (req.mode === 'navigate') {                        /* pages: newest copy when online, saved copy when offline or very slow */
    e.respondWith((async () => {
      const cached = (await caches.match('./index.html')) || (await caches.match('./'));
      const net = fetch(req).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); }
        return res;
      });
      if (!cached) return net;
      e.waitUntil(net.catch(() => {}));
      return Promise.race([
        net.catch(() => cached),
        new Promise(r => setTimeout(() => r(cached), NAV_WAIT))
      ]);
    })());
    return;
  }

  /* own files (icons, manifest): saved copy first, saved after the first load */
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res && res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});

/* ---------- Push: shows a notification even when the app is closed ---------- */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { try { d = { body: e.data.text() }; } catch (__) {} }
  /* The notification headline is always the app name, so it is big, bold and never cut short.
     The message's own title and text go underneath it. */
  const BRAND = 'Shalom Stream';
  const own = String(d.title || '').trim();
  const lead = /^shalom\s*stream$/i.test(own) ? '' : own;
  const text = [lead, String(d.body || '').trim()].filter(Boolean).join('\n');
  const title = BRAND;
  const opts = {
    body: text,
    icon: './notif-icon.png',               /* round logo shown on the right instead of a letter */
    badge: d.badge || './badge-96.png',      /* small white logo in the status bar */
    tag: d.tag || 'shalomstream',
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: d.url || './' }
  };
  if (d.image) opts.image = d.image;
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
