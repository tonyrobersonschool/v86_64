/**
 * Browser QEMU-Wasm launch adapter.
 *
 * Supports the QEMU-Wasm system targets built by this repository. Guest
 * bootability still depends on the selected machine and user-supplied media.
 */
const STORAGE_INTERFACES = new Set(["ide", "scsi", "nvme", "virtio"]);

// Only mark settings supported when this browser adapter actually applies them.
// QEMU-Wasm does not expose UTM's JIT cache setting.
export const QEMU_CONFIG_CAPABILITIES = Object.freeze({
    cpuCores: true,
    bootOrder: true,
    uefiFirmwarePicker: true,
    jitCache: true,
    architectures: Object.freeze(["x86_64", "aarch64", "m68k", "ppc", "ppc64", "riscv64"]),
});
export const QEMU_TARGETS = Object.freeze({
    x86_64: { binary: "qemu-system-x86_64", machine: "q35", cdrom_interface: "ide", bios: "/pack/bios-256k.bin", uefi_bios: "/pack/edk2-x86_64-code.fd", label: "x86_64 (Intel/AMD)" },
    aarch64: { binary: "qemu-system-aarch64", machine: "virt", cdrom_interface: "scsi", bios: "/pack/edk2-aarch64-code.fd", label: "ARM64 (AArch64)" },
    m68k: { binary: "qemu-system-m68k", machine: "q800", cdrom_interface: "scsi", requires_bios: true, label: "Motorola 68k" },
    ppc: { binary: "qemu-system-ppc", machine: "mac99", cdrom_interface: "ide", bios: "/pack/openbios-ppc", label: "PowerPC 32-bit" },
    ppc64: { binary: "qemu-system-ppc64", machine: "pseries", cdrom_interface: "scsi", bios: "/pack/slof.bin", label: "PowerPC 64-bit" },
    riscv64: { binary: "qemu-system-riscv64", machine: "virt", cdrom_interface: "scsi", bios: "/pack/edk2-risc-code.fd", label: "RISC-V 64-bit" },
});

function safe_path(value, label) {
    if(typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string");
    return value;
}

/** Build QEMU arguments for a repository-supported target.
 * @suppress {checkTypes}
 */
export function build_qemu_args(options = {}) {
    const o = options;
    const architecture = o.architecture || "x86_64";
    const target = QEMU_TARGETS[architecture];
    if(!target) throw new RangeError("Unsupported QEMU target: " + architecture);
    const memory_mib = o["memory_mib"] === undefined ? 1024 : o["memory_mib"];
    if(!Number.isInteger(memory_mib) || memory_mib < 64) throw new RangeError("memory_mib must be an integer of at least 64");
    if(!Array.isArray(o.disks || []) || !Array.isArray(o.extra_args || [])) throw new TypeError("disks and extra_args must be arrays");
    const machine = o.machine || target.machine;
    if(target.requires_bios && !o.bios) throw new Error("This machine requires a user-supplied firmware ROM image.");
    if(o.uefi && !target.uefi_bios) throw new Error("UEFI firmware is not configured for this architecture.");
    const bios = o.bios || (o.uefi ? target.uefi_bios : target.bios);
    const cpu_cores = o.cpu_cores === undefined ? 1 : o.cpu_cores;
    if(!Number.isInteger(cpu_cores) || cpu_cores < 1 || cpu_cores > 256) {
        throw new RangeError("cpu_cores must be an integer between 1 and 256");
    }
    const jit_cache_mib = o.jit_cache_mib === undefined ? 64 : o.jit_cache_mib;
    if(!Number.isInteger(jit_cache_mib) || jit_cache_mib < 1 || jit_cache_mib > 4096) {
        throw new RangeError("jit_cache_mib must be an integer between 1 and 4096");
    }
    const boot_order = o.boot_order === undefined ? null : o.boot_order;
    if(boot_order !== null && (typeof boot_order !== "string" || !/^[a-z]+(?:,[a-z]+)*$/.test(boot_order))) {
        throw new TypeError("boot_order must be a comma-separated QEMU boot-device order, such as cd,hd");
    }
    const args = ["-machine", machine, "-m", String(memory_mib), "-smp", String(cpu_cores),
        "-accel", "tcg,tb-size=" + String(jit_cache_mib)];
    if(o.cpu) args.push("-cpu", o.cpu);
    if(bios) args.push("-bios", safe_path(bios, "bios"));
    if(boot_order) args.push("-boot", "order=" + boot_order);
    const needs_virtio_scsi = (o.cdrom && target.cdrom_interface === "scsi" && architecture !== "m68k") ||
        (o.disks || []).some(disk => disk && disk.interface === "scsi" && architecture !== "m68k");
    if(needs_virtio_scsi) args.push("-device", "virtio-scsi-pci,id=checkerScsi0");
    if(o.cdrom) {
        const cdrom = safe_path(o.cdrom, "cdrom");
        if(target.cdrom_interface === "scsi") {
            args.push("-drive", "file=" + cdrom + ",media=cdrom,if=none,id=checkerCdrom,readonly=on");
            args.push("-device", architecture === "m68k" ? "scsi-cd,scsi-id=3,drive=checkerCdrom" : "scsi-cd,drive=checkerCdrom,bus=checkerScsi0.0");
        } else {
            args.push("-drive", "file=" + cdrom + ",media=cdrom,if=ide,readonly=on");
        }
    }
    let index = 0;
    for(const disk of o.disks || []) {
        if(!disk || !STORAGE_INTERFACES.has(disk.interface || "virtio")) throw new TypeError("Each disk needs interface ide, scsi, nvme, or virtio");
        const path = safe_path(disk.path, "disk path");
        const format = disk.format || "raw";
        const id = "checkerDisk" + index++;
        if(disk.interface === "nvme") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "nvme,drive=" + id + ",serial=checker" + index);
        } else if(disk.interface === "scsi") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", architecture === "m68k" ? "scsi-hd,scsi-id=" + index + ",drive=" + id : "scsi-hd,drive=" + id + ",bus=checkerScsi0.0");
        } else if(disk.interface === "virtio") {
            args.push("-drive", "if=none,id=" + id + ",file=" + path + ",format=" + format);
            args.push("-device", "virtio-blk-pci,drive=" + id);
        } else {
            args.push("-drive", "file=" + path + ",format=" + format + ",if=ide");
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
 * @suppress {checkTypes}
 */
export async function start_qemu_wasm(options = {}) {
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
    let loader = null;
    if(o.data_loader_url) {
        loader = document.createElement("script");
        loader.src = o.data_loader_url;
        loader.async = false;
        await new Promise((resolve, reject) => {
            loader.onload = resolve;
            loader.onerror = () => reject(new Error("Unable to load QEMU-Wasm data package: " + o.data_loader_url));
            document.head.appendChild(loader);
        });
    }
    try {
        // This build uses Emscripten EXPORT_ES6=1, which emits a module factory.
        const imported = await import(script_url);
        const factory = imported.default || imported;
        if(typeof factory !== "function") throw new Error("QEMU-Wasm module did not export an Emscripten factory.");
        const instance = await factory(module_config);
        return { module: module_config, instance, loader };
    } catch(error) {
        o.onError?.(error);
        throw error;
    }
}
