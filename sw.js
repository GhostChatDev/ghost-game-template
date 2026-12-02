// Offline play: after one visit the game runs with no network. src/offline.js puts every file the page loaded into
// the cache; this worker answers from the cache first and refreshes it in the background, so an updated game
// arrives on the next visit. It lives next to index.html so its scope is the whole game folder.
const CACHE = "ghost-game-offline-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !/^https?:/.test(e.request.url)) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (!hit) return fresh;
    e.waitUntil(fresh.catch(() => {}));       // offline: keep the cached copy, quietly
    return hit;
  }));
});
