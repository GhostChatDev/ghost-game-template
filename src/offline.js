// Install and offline play. Registers sw.js (next to index.html) and, once the page has loaded, puts every file it
// loaded (this page, scripts, styles, the engine from the CDN) into the offline cache from the page itself.
// window.offline.ready turns true when the game can run with no network. Nothing here is needed to play.
const state = { ready: false, error: null };
Object.defineProperty(window, "offline", { value: Object.freeze({ get ready() { return state.ready; }, get error() { return state.error; } }) });
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  const cacheAll = async () => {
    try {
      await navigator.serviceWorker.register("sw.js");
      const urls = [location.href.split("#")[0], ...performance.getEntriesByType("resource").map((e) => e.name)].filter((u) => /^https?:/.test(u));
      const cache = await caches.open("ghost-game-offline-v1");
      await Promise.all([...new Set(urls)].map((u) => cache.add(u).catch(() => {})));
      state.ready = true;
    } catch (e) { state.error = String(e); }      // e.g. a sandboxed iframe: the game still runs online
  };
  if (document.readyState === "complete") cacheAll(); else addEventListener("load", cacheAll);
}
