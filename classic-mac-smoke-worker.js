self.addEventListener("message", async event => {
    if (event.data?.type !== "test") return;
    try {
        const wasmUrl = new URL("./classic-mac-engine/BasiliskII.wasm", self.location.href);
        const response = await fetch(wasmUrl);
        if (!response.ok) throw new Error("WASM request failed: HTTP " + response.status);
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength === 0) throw new Error("The WASM file is empty.");
        await WebAssembly.compile(bytes);

        const moduleUrl = new URL("./classic-mac-engine/BasiliskII.js", self.location.href);
        const imported = await import(moduleUrl.href);
        if (typeof imported.default !== "function") {
            throw new Error("The Basilisk II module did not export its factory function.");
        }

        const module = await imported.default({
            noInitialRun: true,
            locateFile(path) {
                return new URL(path, moduleUrl).href;
            },
            print(...args) { console.log("[Basilisk II]", ...args); },
            printErr(...args) { console.warn("[Basilisk II]", ...args); },
        });

        const hasMemory = module.HEAPU8 instanceof Uint8Array;
        const hasFS = !!module.FS;
        if (!hasMemory) throw new Error("The module loaded but did not expose WebAssembly memory.");
        self.postMessage({
            ok: true,
            message: "SUCCESS: Basilisk II JavaScript and WebAssembly loaded in a dedicated worker.\nWASM size: " + bytes.byteLength.toLocaleString() + " bytes.\nMemory interface: ready.\nFilesystem interface: " + (hasFS ? "available" : "not exposed") + ".\n\nThis is an engine-load test only; Mac OS has not booted yet."
        });
    } catch (error) {
        self.postMessage({
            ok: false,
            message: "FAILED: " + (error?.stack || error?.message || String(error))
        });
    }
});
