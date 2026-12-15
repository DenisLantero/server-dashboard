// Only a public, self-contained help page is available without the server.
// A live request is required for every dashboard page, asset and API call.
const cacheName = "serverspace-offline-v1";
const fallback = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch(fallback, {
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("text/html")
      )
        throw new Error("Offline page unavailable");
      const cache = await caches.open(cacheName);
      await cache.put(fallback, response);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("serverspace-offline-") && key !== cacheName)
          await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    (url.pathname !== "/" && !url.pathname.startsWith("/servers/"))
  )
    return;
  event.respondWith(
    (async () => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open(cacheName);
        return (await cache.match(fallback)) ?? Response.error();
      }
    })(),
  );
});
