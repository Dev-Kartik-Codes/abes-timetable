const CACHE_NAME = 'abes-timetable-v4';

const APP_SHELL = [
    './',
    './index.html',
    './attendance.html',
    './style.css',
    './attendance.css',
    './script.js',
    './attendance.js',
    './lib/xlsx-reader.js',
    './lib/timetable-parser.js',
    './lib/attendance-parser.js',
    './lib/attendance-api.js',
    './manifest.webmanifest',
    './icons/icon.svg'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    // Never intercept cross-origin requests (ERP API, fonts, external links) or serverless API routes
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/')) return;

    // Network-first for HTML navigations and timetable.json so schedule updates show promptly
    const isDynamicData = req.mode === 'navigate' || url.pathname.endsWith('/data/timetable.json');
    if (isDynamicData) {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res && res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                    }
                    return res;
                })
                .catch(async () => {
                    const cached = await caches.match(req);
                    if (cached) return cached;
                    if (req.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                    return Response.error();
                })
        );
        return;
    }

    // Stale-while-revalidate for static app shell assets (instant mobile open)
    event.respondWith(
        caches.match(req).then((cached) => {
            const networkFetch = fetch(req)
                .then((res) => {
                    if (res && res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                    }
                    return res;
                })
                .catch(() => cached);
            return cached || networkFetch;
        })
    );
});
