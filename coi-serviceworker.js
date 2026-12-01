/* Checker’s VM GitHub Pages cross-origin-isolation adapter.
 * GitHub Pages cannot set response headers directly. This same-origin
 * service worker decorates navigation responses with the headers required
 * for SharedArrayBuffer and threaded WebAssembly.
 */
self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", event => {
    if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
    event.respondWith((async () => {
        const response = await fetch(event.request);
        if (!response || response.type === "opaque" || response.status === 0) return response;
        const headers = new Headers(response.headers);
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    })());
});
