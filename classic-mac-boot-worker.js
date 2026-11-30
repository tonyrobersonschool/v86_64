/*
 * Checker’s Classic Mac boot-test worker.
 *
 * The workerApi bridge follows the Basilisk II WebAssembly interface used by
 * Infinite Mac (Apache-2.0; see THIRD_PARTY_LICENSES/INFINITE-MAC-APACHE-2.0.txt).
 * This isolated test intentionally keeps disks in memory and does not upload
 * the selected ROM or disk image to the hosting site.
 */

const INPUT = {
  globalLockAddr: 0,
  mousePositionFlagAddr: 1,
  mousePositionXAddr: 2,
  mousePositionYAddr: 3,
  mouseButtonStateAddr: 4,
  keyEventFlagAddr: 5,
  keyCodeAddr: 6,
  keyStateAddr: 7,
  stopFlagAddr: 8,
  ethernetInterruptFlagAddr: 9,
  audioContextRunningFlagAddr: 10,
  speedFlagAddr: 11,
  speedAddr: 12,
  mouseDeltaXAddr: 13,
  mouseDeltaYAddr: 14,
  keyModifiersAddr: 15,
  mouseButton2StateAddr: 16,
  useMouseDeltasFlagAddr: 17,
  useMouseDeltasAddr: 18,
  pausedAddr: 19
};

const LOCK = {
  READY_FOR_UI_THREAD: 0,
  UI_THREAD_LOCK: 1,
  READY_FOR_EMUL_THREAD: 2,
  EMUL_THREAD_LOCK: 3
};

let started = false;
let inputView;
let videoView;
let videoModeView;
let lastBlitFrameId = 0;
let lastIdleFrameId = 0;
let nextExpectedBlitTime = 0;
let moduleOverrides;
let diskBytes;
let diskName = "System753.img";

self.addEventListener("message", event => {
  const data = event.data || {};
  if (data.type === "start" && !started) {
    started = true;
    startEmulator(data).catch(error => {
      postError(error && (error.stack || error.message) || String(error));
    });
  }
});

self.addEventListener("error", event => {
  postError(event.message || "Worker error");
});

self.addEventListener("unhandledrejection", event => {
  postError(event.reason && (event.reason.stack || event.reason.message) || String(event.reason));
});

function postError(message) {
  self.postMessage({ type: "emulator_error", error: String(message) });
}

function resetInput() {
  inputView[INPUT.mousePositionFlagAddr] = 0;
  inputView[INPUT.mousePositionXAddr] = 0;
  inputView[INPUT.mousePositionYAddr] = 0;
  inputView[INPUT.mouseButtonStateAddr] = 0;
  inputView[INPUT.mouseButton2StateAddr] = -1;
  inputView[INPUT.keyEventFlagAddr] = 0;
  inputView[INPUT.keyCodeAddr] = 0;
  inputView[INPUT.keyStateAddr] = 0;
  inputView[INPUT.keyModifiersAddr] = 0;
  inputView[INPUT.useMouseDeltasAddr] = 0;
  inputView[INPUT.pausedAddr] = 0;
}

function acquireInputLock() {
  return Atomics.compareExchange(
    inputView,
    INPUT.globalLockAddr,
    LOCK.READY_FOR_EMUL_THREAD,
    LOCK.EMUL_THREAD_LOCK
  ) === LOCK.READY_FOR_EMUL_THREAD ? 1 : 0;
}

function releaseInputLock() {
  resetInput();
  Atomics.store(inputView, INPUT.globalLockAddr, LOCK.READY_FOR_UI_THREAD);
}

function createDisksApi() {
  let nextId = 1;
  const opened = new Map();

  function matchesName(name) {
    const clean = String(name || "").replace(/\\/g, "/").split("/").pop();
    return clean === diskName;
  }

  return {
    open(name) {
      if (!matchesName(name)) {
        self.postMessage({ type: "emulator_log", text: "Disk open request did not match configured image: " + name });
        return -1;
      }
      const id = nextId++;
      opened.set(id, diskName);
      self.postMessage({ type: "emulator_log", text: "Basilisk II opened disk image: " + diskName });
      return id;
    },
    close(id) {
      opened.delete(id);
    },
    read(id, bufferPointer, offset, length) {
      if (!opened.has(id) || !moduleOverrides || !moduleOverrides.HEAPU8) return -1;
      if (!Number.isFinite(offset) || offset < 0 || offset >= diskBytes.length) return 0;
      const count = Math.max(0, Math.min(length, diskBytes.length - offset));
      moduleOverrides.HEAPU8.set(diskBytes.subarray(offset, offset + count), bufferPointer);
      return count;
    },
    write(id, bufferPointer, offset, length) {
      if (!opened.has(id) || !moduleOverrides || !moduleOverrides.HEAPU8) return -1;
      if (!Number.isFinite(offset) || offset < 0 || offset >= diskBytes.length) return 0;
      const count = Math.max(0, Math.min(length, diskBytes.length - offset));
      diskBytes.set(moduleOverrides.HEAPU8.subarray(bufferPointer, bufferPointer + count), offset);
      return count;
    },
    size(idOrName) {
      if (typeof idOrName === "string") return matchesName(idOrName) ? diskBytes.length : 0;
      return opened.has(idOrName) ? diskBytes.length : 0;
    },
    isMediaPresent(id) {
      return opened.has(id) ? 1 : 0;
    },
    isFixedDisk(id) {
      return opened.has(id) ? 1 : 0;
    },
    eject() {},
    validate() {},
    consumeDiskName() { return undefined; },
    consumeCdromName() { return undefined; },
    stats() { return { diskBytesRead: 0, diskBytesWritten: 0 }; }
  };
}

async function startEmulator(data) {
  if (typeof SharedArrayBuffer === "undefined" || !self.crossOriginIsolated) {
    throw new Error("SharedArrayBuffer is unavailable. The test site needs the Netlify COOP/COEP headers, then reload the page.");
  }

  if (!(data.romBuffer instanceof ArrayBuffer) || !(data.diskBuffer instanceof ArrayBuffer)) {
    throw new Error("The ROM or System 7.5.3 disk image was not received. Choose both files again.");
  }

  const romBytes = new Uint8Array(data.romBuffer);
  diskBytes = new Uint8Array(data.diskBuffer);

  if (![512 * 1024, 1024 * 1024].includes(romBytes.byteLength)) {
    throw new Error("Unsupported Macintosh ROM size: " + romBytes.byteLength.toLocaleString() + " bytes. Choose a 512 KB or 1 MB 68k Mac ROM.");
  }
  const romVersion = (romBytes[8] << 8) | romBytes[9];
  const isClassicRom = romVersion === 0x0276 && romBytes.byteLength === 512 * 1024;
  const is32BitCleanMacRom = romVersion === 0x067c;
  if (!isClassicRom && !is32BitCleanMacRom) {
    throw new Error("This does not appear to be a supported Basilisk II Macintosh ROM. The ROM header is not a recognized 68k Mac ROM signature.");
  }
  if (diskBytes.byteLength < 1024 * 1024) {
    throw new Error("The selected disk image is unexpectedly small.");
  }

  self.postMessage({ type: "emulator_status", text: "Preparing Macintosh LC II memory and display…" });

  const screenWidth = 512;
  const screenHeight = 384;
  const videoBufferSize = Math.max(screenWidth, 1600) * Math.max(screenHeight, 1200) * 4;
  const videoBuffer = new SharedArrayBuffer(videoBufferSize);
  const videoModeBuffer = new SharedArrayBuffer(10 * 4);
  const inputBuffer = new SharedArrayBuffer(100 * 4);

  videoView = new Uint8Array(videoBuffer);
  videoModeView = new Int32Array(videoModeBuffer);
  inputView = new Int32Array(inputBuffer);

  self.postMessage({
    type: "emulator_handles",
    videoBuffer,
    videoModeBuffer,
    inputBuffer,
    screenWidth,
    screenHeight
  });

  const coreUrl = new URL("./classic-mac-engine/BasiliskII.js", self.location.href);
  const wasmUrl = new URL("./classic-mac-engine/BasiliskII.wasm", self.location.href);

  self.postMessage({ type: "emulator_status", text: "Loading Basilisk II WebAssembly…" });
  const wasmResponse = await fetch(wasmUrl.href);
  if (!wasmResponse.ok) throw new Error("Could not load BasiliskII.wasm: HTTP " + wasmResponse.status);
  const wasmBytes = await wasmResponse.arrayBuffer();

  const prefs = [
    "rom Macintosh.rom",
    "disk " + diskName,
    "bootdrive 0",
    "bootdriver 0",
    "cpu 3",
    "modelid 5",
    "fpu false",
    "ramsize " + (isClassicRom ? 4194304 : 8388608),
    "screen win/512/" + (isClassicRom ? "342" : "384"),
    "frameskip 0",
    "nocdrom true",
    "nosound true",
    "noclipconversion true",
    "nogui true",
    "jit false",
    "idlewait true",
    "keyboardtype 5",
    "keycodes false",
    "jsfrequentreadinput true"
  ].join("\n") + "\n";

  moduleOverrides = {
    arguments: ["--config", "prefs"],
    noExitRuntime: true,
    locateFile(path) {
      if (path.endsWith(".wasm")) return wasmUrl.href;
      return new URL(path, coreUrl).href;
    },
    instantiateWasm(imports, successCallback) {
      WebAssembly.instantiate(wasmBytes, imports).then(result => {
        successCallback(result.instance);
      }).catch(error => {
        postError("WebAssembly initialization failed: " + (error.stack || error.message || error));
      });
      return {};
    },
    preRun: [function () {
      const FS = moduleOverrides.FS || self.FS;
      if (!FS) throw new Error("Emscripten filesystem was not ready during preRun.");
      if (!FS.analyzePath("/Shared").exists) FS.mkdir("/Shared");
      FS.createDataFile("/", "prefs", new TextEncoder().encode(prefs), true, true, true);
      FS.createDataFile("/", "Macintosh.rom", romBytes, true, true, true);
      self.postMessage({ type: "emulator_status", text: "ROM and disk image attached in browser memory. Starting Macintosh…" });
    }],
    onRuntimeInitialized() {
      self.postMessage({ type: "emulator_ready" });
    },
    print(...args) {
      self.postMessage({ type: "emulator_log", text: args.join(" ") });
    },
    printErr(...args) {
      self.postMessage({ type: "emulator_log", text: "[Basilisk II] " + args.join(" ") });
    },
    onAbort(reason) {
      postError("Basilisk II aborted: " + reason);
    },
    quit(status, error) {
      postError(error && error.message ? error.message : "Basilisk II exited with status " + status);
    }
  };

  const api = {
    InputBufferAddresses: INPUT,
    disks: createDisksApi(),
    resources: {
      resourceLoaded() {},
      tick() {},
      flush() {}
    },
    setAbortError() {},
    emulatorDidHaveError(status, error) {
      postError(error && error.message ? error.message : "Basilisk II error " + status);
    },
    reportError(message) { postError(message); },
    exit() {
      self.postMessage({ type: "emulator_stopped" });
    },
    didOpenVideo(width, height) {
      self.postMessage({ type: "emulator_video_open", width, height });
    },
    blit(bufferPointer, bufferSize) {
      lastBlitFrameId++;
      if (bufferPointer && bufferSize > 0 && moduleOverrides.HEAPU8) {
        const source = moduleOverrides.HEAPU8.subarray(bufferPointer, bufferPointer + bufferSize);
        const count = Math.min(source.length, videoView.length);
        videoView.set(source.subarray(0, count), 0);
        videoModeView[0] = count;
      }
      nextExpectedBlitTime = performance.now() + 16;
      self.postMessage({ type: "emulator_blit" });
    },
    didOpenAudio() {},
    audioBufferSize() { return 0; },
    enqueueAudio() {},
    idleWait() {
      if (lastIdleFrameId === lastBlitFrameId) return false;
      lastIdleFrameId = lastBlitFrameId;
      const waitMs = nextExpectedBlitTime - performance.now() - 2;
      if (waitMs <= 0) return false;
      return Atomics.wait(inputView, INPUT.globalLockAddr, LOCK.READY_FOR_UI_THREAD, waitMs) === "ok";
    },
    sleep(seconds) {
      if (seconds > 0) Atomics.wait(inputView, INPUT.globalLockAddr, LOCK.READY_FOR_UI_THREAD, seconds * 1000);
    },
    acquireInputLock,
    releaseInputLock,
    getInputValue(address) { return inputView[address] || 0; },
    etherSeed() {
      const seed = new Uint32Array(1);
      crypto.getRandomValues(seed);
      return seed[0];
    },
    etherInit() {},
    etherWrite() {},
    etherRead() { return 0; },
    setClipboardText() {},
    getClipboardText() { return undefined; },
    updateEmulatorStats() {},
    willLoadChunk() {},
    didLoadChunk() {},
    didFailToLoadChunk(index, url, error) { postError("Disk read failed: " + url + " (" + error + ")"); },
    async initDiskSavers() {},
    checkForPeriodicTasks() {}
  };

  moduleOverrides.workerApi = api;
  self.workerApi = api;

  self.postMessage({ type: "emulator_status", text: "Starting Basilisk II…" });
  const imported = await import(coreUrl.href);
  if (!imported || typeof imported.default !== "function") {
    throw new Error("BasiliskII.js did not provide its Emscripten factory.");
  }
  await imported.default(moduleOverrides);
}
