# GitHub Pages browser isolation

Checker's VM remains hosted on GitHub Pages. GitHub Pages does not expose custom
response-header configuration, so the Pages build publishes the same-origin
`coi-serviceworker.js` adapter.

The generated home page and Classic Macintosh launcher register the adapter.
It decorates top-level navigation responses with:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

It also decorates same-origin worker and asset responses with the embedder policy.
After first registration, the page reloads once so the service worker can control
the navigation. This enables `crossOriginIsolated` and `SharedArrayBuffer`
for the existing Basilisk II worker without changing hosting providers.

When changing the Classic Macintosh worker or adding cross-origin resources,
verify that worker scripts receive COEP and that cross-origin assets opt in via
CORS or Cross-Origin-Resource-Policy. Do not remove the service-worker bootstrap
from the Pages build unless the hosting provider supplies equivalent headers.
