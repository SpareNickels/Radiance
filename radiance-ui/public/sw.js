// Makes Radiance installable. It deliberately caches nothing but a copy of the page shell for when you are offline:
// every page load asks the server first, so the app is always the latest build. Everything else (audio, spectrum,
// the catalog, scripts) goes straight to the network untouched.
const SHELL = 'radiance-shell'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(
  (async () => {
    for (const k of await caches.keys()) if (k !== SHELL) await caches.delete(k)
    await self.clients.claim()
  })()
))

self.addEventListener('fetch', e => {
  const r = e.request
  if (r.mode !== 'navigate') return                      // not a page load: let the browser handle it
  e.respondWith((async () => {
    try {
      const res = await fetch(r)
      if (res.ok) (await caches.open(SHELL)).put('/', res.clone())
      return res
    } catch {
      return (await caches.match('/')) || Response.error()
    }
  })())
})
