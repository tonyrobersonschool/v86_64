import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { build_qemu_args, QEMU_TARGETS } from "../src/browser/checker-vm/qemu-wasm.js";

test("all configured QEMU-Wasm targets have a machine and binary", () => {
    for(const [arch, target] of Object.entries(QEMU_TARGETS)) {
        assert.ok(target.binary, arch);
        assert.ok(target.machine, arch);
    }
});

test("QEMU arguments include hardware, cache, boot, and disk settings", () => {
    const args = build_qemu_args({
        architecture: "x86_64",
        machine: "pc",
        memory_mib: 2048,
        cpu: "pentium",
        cpu_cores: 2,
        jit_cache_mib: 128,
        boot_order: "d,c",
        cdrom: "/media/setup.iso",
        disks: [{ interface: "ide", path: "/media/disk.img", format: "raw" }],
    });
    assert.ok(args.includes("pc"));
    assert.ok(args.includes("2048"));
    assert.ok(args.includes("pentium"));
    assert.ok(args.includes("2"));
    assert.ok(args.includes("tcg,tb-size=128"));
    assert.ok(args.includes("order=d,c"));
    assert.ok(args.some(arg => arg.includes("media=cdrom")));
    assert.ok(args.some(arg => arg.includes("/media/disk.img")));
});

test("reject invalid memory, core count, and cache size", () => {
    assert.throws(() => build_qemu_args({ memory_mib: 32 }), RangeError);
    assert.throws(() => build_qemu_args({ cpu_cores: 0 }), RangeError);
    assert.throws(() => build_qemu_args({ jit_cache_mib: 0 }), RangeError);
});

test("VM console inline module script parses as JavaScript", () => {
    const html = readFileSync(new URL("../vm-console.html", import.meta.url), "utf8");
    const match = html.match(/<script type="module">([\s\S]*?)<\/script>/);
    assert.ok(match, "module script exists");
    const temp = mkdtempSync(path.join(os.tmpdir(), "checker-vm-console-"));
    const source = path.join(temp, "console.mjs");
    try {
        writeFileSync(source, match[1]);
        const result = spawnSync(process.execPath, ["--check", source], { encoding: "utf8" });
        assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
});
