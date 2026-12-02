# Checker’s VM Macintosh integration plan

## Scope

Add Macintosh choices to the existing Checker’s VM manager and keep the current
website, repository, and hosting destination. This work is developed on a
feature branch and must not be deployed or merged without approval.

## Engine boundaries

- **Classic 68k (System 7 and compatible releases):** reuse the existing
  Basilisk II WebAssembly engine under `classic-mac-engine/`. The current
  `classic-mac-boot-test.html` and worker are an isolated test harness, not an
  integrated VM-manager feature. Bring the runtime into the manager only after
  its disk I/O is adapted to persistent VM storage and tested.
- **PowerPC G3/G4:** add a QEMU `ppc` system target and validate a suitable
  PowerMac machine model, OpenBIOS, display, input, IDE, and media boot.
- **PowerPC G5:** keep as a separate experimental `ppc64` research target.
  Do not advertise it as supported until a G5-capable machine model and
  firmware combination is demonstrated.
- **Intel Mac OS X 10.7–10.15:** use the QEMU x86_64 target with a tested,
  version-specific boot configuration. A generic PC template is not sufficient.

## Installation media

Provide both workflows in the same site:

1. User selects an existing image from Checker’s VM media library or uploads
   their own supported image.
2. User selects a preconfigured Macintosh profile; Checker’s VM supplies
   hardware and boot defaults while the user supplies the installer media.

Do not assume DMG can be mounted directly. Inspect image containers and
partition/boot structures, and only support conversions the browser runtime
can perform safely. Keep original uploaded media unchanged. Do not bundle
Apple copyrighted installers, ROMs, firmware, keys, or proprietary boot files.

## Shared VM manager integration

- Keep the Classic 68k runtime, QEMU PPC runtime, and QEMU x86_64 runtime
  behind a small engine adapter interface.
- Reuse the VM manager's saved-profile registry and persistent media library.
- Store engine ID, architecture, machine model, firmware references, boot
  order, disk references, and installer-media reference in the VM profile.
- Never route PPC or Intel images/ROMs to Basilisk II.
- Never let an untested profile appear as supported.
- Report missing firmware, unsupported image type, unavailable browser
  isolation, and storage quota failures before boot.
- Do not alter existing PC profiles, disk records, or default VM behavior.

## Delivery phases

1. Catalog and engine boundaries (this branch): metadata only; no live UI.
2. Integrate Classic 68k into the VM manager and persistent storage.
3. Extend the reproducible QEMU Wasm workflow to build PPC and investigate
   PPC64. Verify the actual output artifacts before wiring them into UI.
4. Connect QEMU engine adapters and Intel/PPC boot configuration.
5. Add the unified Macintosh creation screens and both installation flows.
6. Run per-profile boot, installation, refresh, persistence, and recovery tests.
7. Only after approval, merge and deploy through the existing hosting workflow.

## Current verified repository facts

- The repository already contains `classic-mac-engine/BasiliskII.js` and
  `BasiliskII.wasm`, plus an isolated boot-test page and worker.
- The boot-test page currently requests a 68k ROM and disk image, stores disk
  changes only in memory, and depends on cross-origin isolation.
- The existing QEMU Wasm workflow currently builds x86_64 and AArch64 targets,
  not PowerPC. Its README says runtime integration into the VM manager is not
  complete.
- Therefore, neither the Classic test page nor the current QEMU build pipeline
  is a finished integrated Macintosh VM feature.
