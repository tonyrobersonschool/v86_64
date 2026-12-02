/**
 * Browser QEMU-Wasm launch adapter.
 *
 * This module prepares a QEMU command line and loads the generated Emscripten
 * runtime. It intentionally does not replace the existing v86 engine.
 */
const STORAGE_INTERFACES = new Set(["ide", "scsi", "nvme", "virtio"]);

function safePath(value, label) {
    if (typeof value !== "string" || !value.trim()) {
        throw new TypeError(label + " must be a non-empty string");
    }
    return value;
}

export function build_qemu_args(options = {}) {
    const {
        memoryMiB = 1024,
        cpu = "max",
        machine = "q35",
        cdrom,
        disks = [],
        extraArgs = [],
    } = options;

    if (!Number.isInteger(memoryMiB) || memoryMiB < 64) {
        throw new RangeError("memoryMiB must be an integer of at least 64");
    }
    if (!Array.isArray(disks) || !Array.isArray(extraArgs)) {
        throw new TypeError("disks and extraArgs must be arrays");
    }

    const args = ["-machine", machine, "-m", String(memoryMiB), "-cpu", cpu];
    let diskIndex = 0;

    if (cdrom) {
        args.push("-drive", "file=" + safePath(cdrom, "cdrom") + ",media=cdrom,if=ide,readonly=on");
    }

    for (const disk of disks) {
        if (!disk || !STORAGE_INTERFACES.has(disk.interface || "virtio")) {
            throw new TypeError("Each disk needs interface ide, scsi, nvme, or virtio");
        }
        const path = safePath(disk.path, "disk path");
        const format = disk.format || "raw";
        const id = "checkerDisk" + diskIndex++;
        if (disk.interface === "nvme") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "nvme,drive=" + id);
        } else if (disk.interface === "scsi") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "scsi-hd,drive=" + id);
        } else if (disk.interface === "ide") {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=ide");
        } else {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=virtio");
        }
    }

    for (const arg of extraArgs) {
        if (typeof arg !== "string") throw new TypeError("extraArgs must contain strings");
        args.push(arg);
    }
    return args;
}

/**
 * Load QEMU's generated Emscripten JavaScript bundle.
 * Call only after the QEMU .js/.wasm/.worker.js/.data files are hosted together.
 */
export function start_qemu_wasm(options = {}) {
    const {
        scriptUrl,
        wasmUrl,
        workerUrl,
        dataUrl,
        args = [],
        onRuntimeReady,
        onExit,
        onError,
        moduleOverrides = {},
    } = options;

    safePath(scriptUrl, "scriptUrl");
    safePath(wasmUrl, "wasmUrl");
    if (!Array.isArray(args) || args.some(arg => typeof arg !== "string")) {
        throw new TypeError("args must be an array of strings");
    }
    if (typeof document === "undefined") {
        throw new Error("QEMU-Wasm must be started in a browser document");
    }

    const moduleConfig = {
        ...moduleOverrides,
        arguments: args,
        locateFile(path) {
            if (path.endsWith(".wasm")) return wasmUrl;
            if (path.endsWith(".worker.js") && workerUrl) return workerUrl;
            if (path.endsWith(".data") && dataUrl) return dataUrl;
            return new URL(path, scriptUrl).href;
        },
        onRuntimeInitialized() {
            moduleOverrides.onRuntimeInitialized?.();
            onRuntimeReady?.(moduleConfig);
        },
        onExit(status) {
            moduleOverrides.onExit?.(status);
            onExit?.(status);
        },
        onAbort(reason) {
            moduleOverrides.onAbort?.(reason);
            onError?.(reason instanceof Error ? reason : new Error(String(reason)));
        },
    };

    // Emscripten's non-modularized output reads the global Module object.
    globalThis.Module = moduleConfig;
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onerror = () => onError?.(new Error("Unable to load QEMU-Wasm runtime: " + scriptUrl));
    document.head.appendChild(script);
    return { module: moduleConfig, script };
}
