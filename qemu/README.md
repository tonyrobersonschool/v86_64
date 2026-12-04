# Checker’s VM — QEMU engine (experimental)

This directory documents the separate browser QEMU engine. It does not replace v86.

## Current status

- QEMU Wasm build pipeline: available as a manually triggered GitHub Actions workflow.
- Guest targets in the current workflow matrix: x86_64, AArch64, PowerPC 32-bit, and PowerPC 64-bit. The new PowerPC jobs are experimental and their compile results are pending.
- Runtime integration into the Checker’s VM manager: not yet complete.
- UTM/QEMU package import and graphics/device mapping: not yet complete.

The upstream QEMU Wasm port is experimental. Its browser build uses Emscripten, WebAssembly and pthread support. The initial build artifact is a QEMU executable plus its `.wasm`, worker and packaged runtime data. These artifacts must be served together; do not copy only the JavaScript file.

## Build the engine without Terminal

1. Open **Actions** in the repository.
2. Select **Build QEMU Wasm engine**.
3. Choose **Run workflow**.
4. Download the `checkers-qemu-wasm` artifact after the run completes.

The workflow pins the upstream source revision so the build is reproducible. It builds x86_64, AArch64, PowerPC 32-bit, and PowerPC 64-bit separately and uploads generated runtime files as Actions artifacts. The PowerPC targets are experimental; a successful build does not establish that a Macintosh guest boots. It does not change VM profiles or deploy anything to the live site.

## Hosting requirements

The upstream threaded build needs cross-origin isolation for SharedArrayBuffer. The existing GitHub Pages `_headers` file is not, by itself, proof that those response headers are being served. Before enabling this engine in the main interface, the deployment must be verified for COOP/COEP (or a compatible COI service-worker approach) on the actual Pages URL.

## References

- Upstream source: https://github.com/ktock/qemu-wasm
- Upstream demo: https://ktock.github.io/qemu-wasm-demo/
- Upstream license: Apache-2.0 (plus the licenses of bundled dependencies).
