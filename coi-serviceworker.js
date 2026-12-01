/* Checker’s VM GitHub Pages cross-origin-isolation adapter.
 * GitHub Pages cannot set COOP/COEP response headers. This same-origin
 * service worker adds COEP to worker/resource responses and COOP+COEP to
 * navigations, enabling SharedArrayBuffer without changing hosting providers.
 */
self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", event => {
    const request = event.request;
    if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
    event.respondWith((async () => {
        const response = await fetch(request);
        if (!response || response.type === "opaque" || response.status === 0) return response;
        const headers = new Headers(response.headers);
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        if (request.mode === "navigate") {
            headers.set("Cross-Origin-Opener-Policy", "same-origin");
        }
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    })());
});
