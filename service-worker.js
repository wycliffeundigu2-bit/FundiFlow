const CACHE_NAME = 'fundiflow-shell-v4';
const APP_SHELL = [
  '/',
  '/index.html',
  '/team/',
  '/team/index.html',
  '/customer-portal.html',
  '/manifest.webmanifest',
  '/aurora.css',
  '/professional.css',\n  '/brand.css',
  '/styles.css',
  '/quotation-builder.css',
  '/portal.css',
  '/team/team.css',
  '/supabase-config.js',
  '/database.js',
  '/theme.js',
  '/script.js',
  '/auth.js',
  '/team/team.js',
  '/assets/fundiflow-logo.svg',\n  '/assets/fundiflow-hero.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('fundiflow-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        const cache = await caches.open(CACHE_NAME);
        const exact = await cache.match(request);
        if (exact) return exact;
        const pathFallback = await cache.match(url.pathname);
        if (pathFallback) return pathFallback;
        return new Response(
          '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#6a0dad"><title>FundiFlow offline</title><body style="margin:0;padding:12vh 8vw;background:#0b0b1a;color:#f8f7ff;font:16px system-ui"><h1>You are offline</h1><p>FundiFlow needs an internet connection to securely load your live business data. Reconnect and refresh to continue.</p></body></html>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 }
        );
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    const network = fetch(request).then(response => {
      if (response && response.ok && response.type === 'basic') cache.put(request, response.clone()).catch(() => {});
      return response;
    });
    return cached || network;
  })());
});
