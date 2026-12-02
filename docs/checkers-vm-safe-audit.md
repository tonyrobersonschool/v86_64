# Checker’s VM safe cleanup and compatibility audit

## Scope and safety rules

This audit is the baseline for incremental VM-provider work. Do not delete or replace emulator code based only on age, duplication, or naming. A path is removable only after references are traced and a regression check demonstrates it is not required.

Protected behavior:
- Existing v86 x86 boot and machine-profile flow.
- The published Classic Mac boot test at `classic-mac-boot-test.html`, its worker, BasiliskII assets, and the site-build copy rules.
- Existing Pages deployment and QEMU-Wasm artifact staging.

## Findings from the current default-branch source

1. `src/browser/checker-vm/templates.js` is metadata only. Its comment explicitly says the memory/disk values are suggestions, not verified compatibility claims. All listed Windows templates currently use `status: "untested"`.
2. `src/browser/checker-vm/index.js` is an export barrel for templates, session, storage, keyboard, and recovery modules; it is not itself an emulator provider.
3. `src/browser/machines.js` normalizes profiles into the existing v86 `start_emulation` shape. This is a v86-specific path and should not be generalized into QEMU by changing its current contract.
4. `pages/build.mjs` explicitly copies the Classic Mac test, its worker, BasiliskII engine files, and v86 build assets into the Pages package. Those entries are protected from cleanup.
5. The current Pages build is an artifact assembler. QEMU-Wasm runtime integration should remain a distinct provider path with its own architecture/device configuration and boot tests.

## Compatibility status policy

Use distinct labels:
- `boot-tested`: exact template + engine + browser combination passed a recorded boot test.
- `needs-image`: supported configuration, but user-provided boot media is required.
- `not-validated`: configuration is selectable, but no successful boot test is recorded.
- `unsupported`: known technical limitation; explain it rather than hiding the option.

Never infer OS compatibility from CPU architecture alone. Keep Windows x86, Windows ARM, classic PowerPC Mac OS, and Intel macOS as separate configurations.

## Safe implementation sequence

1. Inventory runtime entry points, script imports, build copies, and workflow artifacts before deleting anything.
2. Add/verify smoke checks for v86, Classic Mac, and each QEMU-Wasm architecture artifact.
3. Add a provider boundary so v86 and QEMU use separate launch/configuration paths.
4. Make template status explicit and visible in the selector without hiding choices.
5. Remove obsolete code only when the inventory proves it unreachable and the protected smoke checks pass.
6. Deploy from a review branch; verify the published Pages run and the Classic Mac test URL after deployment.

## Not yet claimed

This document is an audit baseline, not proof that every Windows/macOS release or every QEMU-Wasm architecture boots. No emulator code has been removed or compatibility status upgraded by this audit.
