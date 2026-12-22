/*
  sw.js — "service worker": keeps a copy of the app's files on your phone so it opens offline.
  It never touches your data (that is in localStorage, separate from these files).
  When the app is updated, change VERSION below; the phone then downloads the new files.
*/
var VERSION = 'skin-planner-1.1.3';
var FILES = ['./', 'index.html', 'styles.css', 'research-data.js', 'data.js', 'engine.js', 'storage.js', 'app.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FILES); }));
});
// The app's "Update" button sends this, so the new version takes over right away.
self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
    return hit || fetch(e.request);
  }));
});
