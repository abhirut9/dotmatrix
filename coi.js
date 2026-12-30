/*
 * Cross-origin isolation for GitHub Pages.
 *
 * mGBA (the Game Boy Advance core) runs on several threads, which browsers only allow on
 * "cross-origin isolated" pages. GitHub Pages can't send the two headers that turn this on,
 * so this service worker adds them to every response from this site.
 * Dot Matrix registers it only when a Game Boy Advance game is loaded.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  // Check with the server each time for this site's own files (cheap: unchanged files come
  // back as "not modified"), so a new version of Dot Matrix shows up on the next load.
  const own = req.method === 'GET' && req.mode !== 'navigate' && new URL(req.url).origin === self.location.origin;
  event.respondWith(
    fetch(req, own ? { cache: 'no-cache' } : undefined).then((res) => {
      if (res.status === 0) return res; // opaque responses can't be changed
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    })
  );
});
