// 웹앱: 인터넷이 되면 새 파일을 받고, 끊기면 마지막으로 받은 화면을 연다. 지도 조각은 저장하지 않는다.
const CACHE = 'facility-map-v1';
const HOSTS = [self.location.host, 'unpkg.com', 'cdn.sheetjs.com', 'cdn.jsdelivr.net'];

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !HOSTS.includes(new URL(request.url).host)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (error) {
      const saved = await cache.match(request);
      if (saved) return saved;
      throw error;
    }
  })());
});
