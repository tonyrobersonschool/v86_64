# QEMU-Wasm browser backend

The QEMU-Wasm adapter is an additional engine entry point. It does not remove or
change the existing v86 runtime. Generated QEMU Emscripten assets must be served
from the same origin (or with suitable CORS headers), including the JavaScript,
WASM, worker, and optional data-packager files.

## Use

```js
import { build_qemu_args, start_qemu_wasm } from "./qemu-wasm.js";

const args = build_qemu_args({
  memoryMiB: 2048,
  machine: "q35",
  disks: [
    { interface: "nvme", path: "/media/system.img", format: "raw" },
    { interface: "scsi", path: "/media/archive.img", format: "raw" },
  ],
});

start_qemu_wasm({
  scriptUrl: "/qemu/qemu-system-x86_64.js",
  wasmUrl: "/qemu/qemu-system-x86_64.wasm",
  workerUrl: "/qemu/qemu-system-x86_64.worker.js",
  dataUrl: "/qemu/qemu-system-x86_64.data",
  args,
  onRuntimeReady: () => console.info("QEMU runtime initialized"),
  onError: error => console.error(error),
});
```

The adapter uses QEMU's `-drive` and `-device` arguments to describe IDE, SCSI,
NVMe, and virtio disks. The guest must include drivers for the selected device.
This layer only assembles the QEMU launch configuration; it does not convert
existing v86 disk images or claim that a particular guest OS boots.

## Build/runtime assets

Build and publish the QEMU-Wasm Emscripten output separately, then place its
runtime assets at the URLs passed to `start_qemu_wasm`. Keep large guest images
out of the repository; use the app's existing media/storage flow to supply paths
that the QEMU virtual filesystem can access. Browser deployment must account for
WASM MIME types, worker loading, memory limits, and browser isolation headers
required by the generated runtime.

The v86 engine remains the default until the application explicitly selects this
adapter and its runtime assets are available.