/* Service Worker — РК Калькулятор
 * Стратегия: cache-first, версионированный кэш.
 * Кэширует все 7 файлов приложения → полная работа офлайн.
 */
const CACHE_VERSION = 'rk-calc-v1.0.0';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './apparats.json',
  './gosts.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[SW] install failed:', err);
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Только GET
  if (req.method !== 'GET') return;

  // Пропускаем chrome-extension и прочие схемы
  if (!req.url.startsWith('http')) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Фоновое обновление для JSON (актуализация данных)
        if (req.url.endsWith('.json')) {
          event.waitUntil(
            fetch(req).then((resp) => {
              if (resp && resp.status === 200) {
                return caches.open(CACHE_VERSION).then((c) => c.put(req, resp.clone()));
              }
            }).catch(() => { /* offline — оставляем кэш */ })
          );
        }
        return cached;
      }

      return fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            const clone = resp.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, clone));
          }
          return resp;
        })
        .catch(() => {
          // Офлайн-fallback для HTML-навигации
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Офлайн', { status: 503, statusText: 'Offline' });
        });
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
