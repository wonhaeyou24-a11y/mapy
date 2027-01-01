// 웹앱: 인터넷이 되면 새 파일을 받고, 끊기면 마지막으로 받은 화면을 연다. 지도 조각은 저장하지 않는다.
const CACHE = 'facility-map-v1';
const HOSTS = [self.location.host, 'unpkg.com', 'cdn.sheetjs.com', 'cdn.jsdelivr.net'];

// 신호가 약할 때 새 파일을 이만큼만 기다리고, 넘으면 저장해 둔 것으로 먼저 연다
const WAIT = 3000;

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !HOSTS.includes(new URL(request.url).host)) return;
  const network = fetch(request);
  // 늦게 도착해도 저장해 두어 다음에 열 때 새 화면이 나온다
  event.waitUntil(network.then(async (response) => {
    if (!response.ok && response.type !== 'opaque') return;
    const copy = response.clone();
    await (await caches.open(CACHE)).put(request, copy);
  }).catch(() => {}));
  event.respondWith((async () => {
    const saved = await (await caches.open(CACHE)).match(request);
    if (!saved) return network;
    const answer = network.catch(() => saved);
    // 업데이트 버튼과 버전 확인은 새 것이 필요하므로 끝까지 기다린다
    if (request.cache === 'reload' || request.cache === 'no-store') return answer;
    return Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve(saved), WAIT))]);
  })());
});
