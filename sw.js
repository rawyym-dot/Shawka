// ملعب الشوكا — Service Worker
// غيّر رقم الإصدار مع كل تحديث عشان الموبايلات تاخد النسخة الجديدة
const VERSION = 'shouka-v1.1.0';
const CORE = [
  './', 'index.html', 'manifest.json', 'css/styles.css?v=1.1.0',
  'js/app.js?v=1.1.0', 'js/logic.js', 'js/db.js', 'js/firebase-config.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// ملفات التطبيق: الشبكة الأول (عشان التحديثات توصل)، ولو مفيش نت من الكاش
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // متدخلش في طلبات Firebase نفسها
  if (url.hostname.includes('googleapis.com') && !url.hostname.startsWith('fonts')) return;
  if (url.hostname.includes('firebaseio') || url.hostname.includes('identitytoolkit') || url.hostname.includes('securetoken')) return;
  const sameOrigin = url.origin === self.location.origin;
  const cacheable = sameOrigin || url.hostname === 'www.gstatic.com' || url.hostname.startsWith('fonts.');
  if (!cacheable) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const bookingId = e.notification.data && e.notification.data.bookingId;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list[0];
    if (c) { c.focus(); if (bookingId) c.postMessage({ type: 'open-booking', bookingId }); return; }
    return self.clients.openWindow('./');
  }));
});
