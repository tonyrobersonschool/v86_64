/**
 * Browser QEMU-Wasm launch adapter.
 *
 * This module prepares a QEMU command line and loads the generated Emscripten
 * runtime. It intentionally does not replace the existing v86 engine.
 */
const STORAGE_INTERFACES = new Set(["ide", "scsi", "nvme", "virtio"]);

function safe_path(value, label) {
    if(typeof value !== "string" || !value.trim()) {
        throw new TypeError(label + " must be a non-empty string");
    }
    return value;
}

/** @param {*} options */
export function build_qemu_args(options = {}) {
    const option_values = /** @type {*} */ (options);
    const {
        memory_mib = 1024,
        cpu = "max",
        machine = "q35",
        cdrom,
        disks = [],
        extra_args = [],
    } = option_values;

    if(!Number.isInteger(memory_mib) || memory_mib < 64) {
        throw new RangeError("memory_mib must be an integer of at least 64");
    }
    if(!Array.isArray(disks) || !Array.isArray(extra_args)) {
        throw new TypeError("disks and extra_args must be arrays");
    }

    const args = ["-machine", machine, "-m", String(memory_mib), "-cpu", cpu];
    let disk_index = 0;

    if(cdrom) {
        args.push("-drive", "file=" + safe_path(cdrom, "cdrom") + ",media=cdrom,if=ide,readonly=on");
    }

    for(const disk of disks) {
        if(!disk || !STORAGE_INTERFACES.has(disk.interface || "virtio")) {
            throw new TypeError("Each disk needs interface ide, scsi, nvme, or virtio");
        }
        const path = safe_path(disk.path, "disk path");
        const format = disk.format || "raw";
        const id = "checkerDisk" + disk_index++;
        if(disk.interface === "nvme") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "nvme,drive=" + id);
        } else if(disk.interface === "scsi") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "scsi-hd,drive=" + id);
        } else if(disk.interface === "ide") {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=ide");
        } else {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=virtio");
        }
    }

    for(const arg of extra_args) {
        if(typeof arg !== "string") throw new TypeError("extra_args must contain strings");
        args.push(arg);
    }
    return args;
}

/**
 * Load QEMU's generated Emscripten JavaScript bundle.
 * Call only after the QEMU .js/.wasm/.worker.js/.data files are hosted together.
 */
/** @param {*} options */
export function start_qemu_wasm(options = {}) {
    const option_values = /** @type {*} */ (options);
    const {
        script_url,
        wasm_url,
        worker_url,
        data_url,
        args = [],
        on_runtime_ready,
        onExit: on_exit,
        onError: on_error,
        module_overrides = {},
    } = option_values;

    safe_path(script_url, "script_url");
    safe_path(wasm_url, "wasm_url");
    if(!Array.isArray(args) || args.some(arg => typeof arg !== "string")) {
        throw new TypeError("args must be an array of strings");
    }
    if(typeof document === "undefined") {
        throw new Error("QEMU-Wasm must be started in a browser document");
    }

    const module_config = {
        ...module_overrides,
        arguments: args,
        locateFile(path) {
            if(path.endsWith(".wasm")) return wasm_url;
            if(path.endsWith(".worker.js") && worker_url) return worker_url;
            if(path.endsWith(".data") && data_url) return data_url;
            return new URL(path, script_url).href;
        },
        onRuntimeInitialized() {
            module_overrides.onRuntimeInitialized?.();
            on_runtime_ready?.(module_config);
        },
        onExit(status) {
            module_overrides.onExit?.(status);
            on_exit?.(status);
        },
        onAbort(reason) {
            module_overrides.onAbort?.(reason);
            on_error?.(reason instanceof Error ? reason : new Error(String(reason)));
        },
    };

    // Emscripten's non-modularized output reads the global Module object.
    globalThis.Module = module_config;
    const script = document.createElement("script");
    script.src = script_url;
    script.async = true;
    script.onerror = () => on_error?.(new Error("Unable to load QEMU-Wasm runtime: " + script_url));
    document.head.appendChild(script);
    return { module: module_config, script };
}
