/**
 * Browser QEMU-Wasm launch adapter.
 *
 * Supports the QEMU-Wasm system targets built by this repository. Guest
 * bootability still depends on the selected machine and user-supplied media.
 */
const STORAGE_INTERFACES = new Set(["ide", "scsi", "nvme", "virtio"]);
export const QEMU_TARGETS = Object.freeze({
    x86_64: { binary: "qemu-system-x86_64", machine: "q35", label: "x86_64 (Intel/AMD)" },
    aarch64: { binary: "qemu-system-aarch64", machine: "virt", label: "ARM64 (AArch64)" },
    ppc: { binary: "qemu-system-ppc", machine: "mac99", label: "PowerPC 32-bit" },
    ppc64: { binary: "qemu-system-ppc64", machine: "pseries", label: "PowerPC 64-bit" },
});

function safe_path(value, label) {
    if(typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string");
    return value;
}

/** Build QEMU arguments for a repository-supported target. */
export function build_qemu_args(options = {}) {
    const o = options;
    const architecture = o.architecture || "x86_64";
    const target = QEMU_TARGETS[architecture];
    if(!target) throw new RangeError("Unsupported QEMU target: " + architecture);
    const memory_mib = o["memory_mib"] === undefined ? 1024 : o["memory_mib"];
    if(!Number.isInteger(memory_mib) || memory_mib < 64) throw new RangeError("memory_mib must be an integer of at least 64");
    if(!Array.isArray(o.disks || []) || !Array.isArray(o.extra_args || [])) throw new TypeError("disks and extra_args must be arrays");
    const machine = o.machine || target.machine;
    const args = ["-machine", machine, "-m", String(memory_mib), "-cpu", o.cpu || "max"];
    if(o.cdrom) args.push("-drive", "file=" + safe_path(o.cdrom, "cdrom") + ",media=cdrom,if=ide,readonly=on");
    let index = 0;
    for(const disk of o.disks || []) {
        if(!disk || !STORAGE_INTERFACES.has(disk.interface || "virtio")) throw new TypeError("Each disk needs interface ide, scsi, nvme, or virtio");
        const path = safe_path(disk.path, "disk path");
        const format = disk.format || "raw";
        const id = "checkerDisk" + index++;
        if(disk.interface === "nvme" || disk.interface === "scsi") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", (disk.interface === "nvme" ? "nvme" : "scsi-hd") + ",drive=" + id);
        } else {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=" + (disk.interface || "virtio"));
        }
    }
    for(const arg of o.extra_args || []) {
        if(typeof arg !== "string") throw new TypeError("extra_args must contain strings");
        args.push(arg);
    }
    return args;
}

/**
 * Load the matching Emscripten QEMU bundle. An ISO File/ArrayBuffer can be
 * staged in MEMFS before QEMU starts; it is never uploaded to a server.
 */
export function start_qemu_wasm(options = {}) {
    const o = options;
    const script_url = safe_path(o["script_url"], "script_url");
    const wasm_url = safe_path(o["wasm_url"], "wasm_url");
    const args = o.args === undefined ? [] : o.args;
    if(!Array.isArray(args) || args.some(arg => typeof arg !== "string")) throw new TypeError("args must be an array of strings");
    if(typeof document === "undefined") throw new Error("QEMU-Wasm must be started in a browser document");
    const module_overrides = o.module_overrides || {};
    const staged_files = o.staged_files || [];
    const pre_run = Array.isArray(module_overrides.preRun) ? [...module_overrides.preRun] : module_overrides.preRun ? [module_overrides.preRun] : [];
    for(const staged of staged_files) {
        const path = safe_path(staged.path, "staged file path");
        if(!(staged.data instanceof Uint8Array)) throw new TypeError("staged file data must be a Uint8Array");
        pre_run.push(function() {
            const FS = module_config.FS;
            const parent = path.slice(0, path.lastIndexOf("/")) || "/";
            try { FS["mkdirTree"](parent); } catch(e) {}
            FS["writeFile"](path, staged.data);
        });
    }
    const module_config = {
        ...module_overrides,
        preRun: pre_run,
        arguments: args,
        locateFile(path) {
            if(path.endsWith(".wasm")) return wasm_url;
            if(path.endsWith(".worker.js") && o.worker_url) return o.worker_url;
            if(path.endsWith(".data") && o.data_url) return o.data_url;
            return new URL(path, script_url).href;
        },
        onRuntimeInitialized() {
            module_overrides.onRuntimeInitialized?.();
            o.on_runtime_ready?.(module_config);
        },
        onExit(status) {
            module_overrides.onExit?.(status);
            o.onExit?.(status);
        },
        onAbort(reason) {
            module_overrides.onAbort?.(reason);
            o.onError?.(reason instanceof Error ? reason : new Error(String(reason)));
        },
    };
    globalThis.Module = module_config;
    const script = document.createElement("script");
    script.src = script_url;
    script.async = true;
    script.onerror = () => o.onError?.(new Error("Unable to load QEMU-Wasm runtime: " + script_url));
    document.head.appendChild(script);
    return { module: module_config, script };
}
