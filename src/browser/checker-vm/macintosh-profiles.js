/*
 * Checker’s VM Macintosh profile catalog.
 *
 * This catalog is consumed by the Checker’s VM Macintosh selector. A selectable profile is not a claim that its guest OS has passed boot testing.
 * Profiles describe intended targets; they do not certify that an engine,
 * firmware combination, or guest installer has booted successfully.
 *
 * Keep the existing Classic Macintosh Basilisk II engine separate from the
 * QEMU PowerPC and Intel paths. Never pass PowerPC or Intel media/ROMs to
 * Basilisk II.
 */

export const MACINTOSH_ENGINES = Object.freeze({
    classic68k: {
        id: "classic68k",
        label: "Classic Macintosh (68k)",
        runtime: "BasiliskII",
        status: "existing-isolated-test",
        architectures: ["m68k"],
    },
    powerpc: {
        id: "qemu-ppc",
        label: "QEMU PowerPC",
        runtime: "qemu-system-ppc",
        status: "build-and-runtime-integration-required",
        architectures: ["ppc"],
    },
    powerpc64: {
        id: "qemu-ppc64",
        label: "QEMU PowerPC 64-bit",
        runtime: "qemu-system-ppc64",
        status: "experimental-build-and-runtime-integration-required",
        architectures: ["ppc64"],
    },
    intel: {
        id: "qemu-x86_64",
        label: "QEMU Intel Macintosh",
        runtime: "qemu-system-x86_64",
        status: "experimental-runtime-integration-required",
        architectures: ["x86_64"],
    },
});

export const CHECKER_MACINTOSH_PROFILES = Object.freeze([
    {
        id: "mac-system-7",
        name: "System 7",
        family: "classic-mac",
        architecture: "m68k",
        engine: "classic68k",
        status: "embedded-test-harness",
        media: ["disk-image"],
        requiresUserMedia: true,
        requiresCompatibleRom: true,
        suggestedMemoryMiB: 8,
        notes: "Retain the existing Basilisk II classic Macintosh engine and hosting path. The current embedded test harness accepts a user-provided 68k ROM and disk image. Disk writes remain in memory and are lost when the test closes or refreshes.",
    },
    {
        id: "mac-os-8",
        name: "Mac OS 8",
        family: "classic-mac",
        architecture: "m68k",
        engine: "classic68k",
        status: "planned-integration",
        media: ["disk-image"],
        requiresUserMedia: true,
        requiresCompatibleRom: true,
        suggestedMemoryMiB: 32,
    },
    {
        id: "mac-os-9",
        name: "Mac OS 9",
        family: "classic-mac",
        architecture: "ppc",
        engine: "powerpc",
        status: "experimental-target",
        media: ["supported-disk-image"],
        requiresUserMedia: true,
        suggestedMemoryMiB: 128,
        notes: "PowerPC Mac OS 9 requires a PowerPC-capable emulator and suitable machine firmware; it is not a Basilisk II guest.",
    },
    {
        id: "mac-osx-ppc",
        name: "Mac OS X PowerPC",
        family: "powerpc-mac",
        architecture: "ppc",
        engine: "powerpc",
        status: "experimental-target",
        media: ["supported-install-image"],
        requiresUserMedia: true,
        suggestedMemoryMiB: 512,
        notes: "Target selected releases only after per-version boot testing. Do not imply every 10.0–10.5 installer is compatible.",
    },
    {
        id: "mac-osx-g5",
        name: "PowerPC G5 (64-bit)",
        family: "powerpc-mac",
        architecture: "ppc64",
        engine: "powerpc64",
        status: "experimental-research",
        media: ["supported-install-image"],
        requiresUserMedia: true,
        suggestedMemoryMiB: 2048,
        notes: "Requires a proven G5-capable machine model and firmware. Stock QEMU support must not be assumed.",
    },
    ...[
        ["10.7", "Lion", 2048],
        ["10.8", "Mountain Lion", 2048],
        ["10.9", "Mavericks", 2048],
        ["10.10", "Yosemite", 2048],
        ["10.11", "El Capitan", 2048],
        ["10.12", "Sierra", 2048],
        ["10.13", "High Sierra", 4096],
        ["10.14", "Mojave", 4096],
        ["10.15", "Catalina", 4096],
    ].map(([version, name, memory]) => ({
        id: "macos-" + version.replace(".", "-"),
        name: "OS X " + version + " " + name,
        family: "intel-mac",
        architecture: "x86_64",
        engine: "intel",
        status: "experimental-target",
        media: ["supported-install-image"],
        requiresUserMedia: true,
        suggestedMemoryMiB: memory,
        notes: "Requires version-specific Apple-compatible boot configuration and successful browser-QEMU testing. Installer media and proprietary components are user-provided.",
    })),
]);

export function get_macintosh_profile(id) {
    return CHECKER_MACINTOSH_PROFILES.find(profile => profile.id === id) || null;
}

export function get_macintosh_engine(id) {
    return MACINTOSH_ENGINES[id] || null;
}
