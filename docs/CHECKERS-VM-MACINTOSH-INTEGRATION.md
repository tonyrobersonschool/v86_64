# Checker’s VM Macintosh integration

## Current implementation on this feature branch

The Macintosh selector is now part of the existing Checker’s VM manager. It opens as an in-app dialog and does not navigate to a separate website.

- **Classic 68k:** the manager can open the existing Basilisk II test harness inside the dialog. It accepts a user-provided compatible 68k ROM and disk image. The harness currently keeps disk writes in memory; closing or refreshing it loses those writes. This is a test path, not yet a persistent saved-VM engine.
- **PowerPC 32-bit:** profile entries are visible but disabled. The QEMU Wasm workflow now attempts a `ppc-softmmu` build. The runtime adapter, firmware, machine model, storage, display/input mapping, and guest boot tests remain to be completed.
- **PowerPC 64-bit / G5:** profile entries are visible but disabled. The workflow attempts `ppc64-softmmu`; this is experimental and must not be treated as proven G5 support.
- **Intel OS X:** profile entries are visible but disabled. The existing x86_64 QEMU artifact is not by itself an Apple-compatible Mac boot environment. Version-specific EFI/boot configuration and browser runtime integration remain required.

## Design boundaries

1. Keep Basilisk II for compatible 68k Macintosh guests. Do not send PowerPC or Intel guest media/ROMs to Basilisk II.
2. Use QEMU for PowerPC and Intel targets only after the matching Wasm runtime, firmware, machine configuration, and manager adapter are ready.
3. Keep all launch choices in the existing Checker’s VM manager. Engine modules and runtime files may be separate repository files, but users should not need a second website or launcher.
4. Support user-selected installation media and preconfigured templates only after each format and guest profile is validated. A file extension alone does not prove that an ISO/DMG is bootable.
5. Do not bundle Apple copyrighted installers, ROMs, firmware, activation keys, or proprietary boot components. Users must supply media and components they are entitled to use.
6. Do not change existing v86 VM profiles, IndexedDB records, user disks, or live hosting configuration as part of this work.

## QEMU build workflow

The existing GitHub Actions workflow now includes experimental `ppc-softmmu` and `ppc64-softmmu` targets alongside the existing x86_64 and AArch64 targets. It uploads build artifacts only; it does not deploy or publish them to the website.

A successful compile is only the first gate. Before enabling a QEMU Macintosh profile, the build output must be inspected, loaded in the browser, and tested with a suitable machine model, firmware, user media, persistent disk, keyboard/mouse, display, and reset/stop lifecycle.

## Remaining work

- Confirm the PowerPC and PPC64 Wasm builds compile successfully.
- Add a QEMU browser runtime adapter to the existing VM manager.
- Package and select compatible firmware and machine models without bundling proprietary Apple components.
- Add persistent virtual disks and safe media handling for Classic and QEMU Macintosh VMs.
- Add real preconfigured templates with version-specific RAM, CPU, graphics, boot, and storage defaults.
- Test each advertised OS release individually on desktop browsers and Chromebook-class hardware.
- Only then change profile cards from disabled/experimental to launchable.

## Hosting and release status

No live site, hosting provider, deployment workflow, or production URL was changed. This branch and its draft pull request are for review and testing only. The current Classic harness still requires cross-origin isolation for SharedArrayBuffer; the actual hosted page must be checked for the required headers or a compatible isolation mechanism before browser boot testing.
