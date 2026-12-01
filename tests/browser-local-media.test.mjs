import test from "node:test";
import assert from "node:assert/strict";
import { readFile as fs_read_file } from "node:fs/promises";

globalThis.location = {
    href: "https://tonyrobersonschool.github.io/v86_64/",
};

const { resolve_url, normalize_profile, save_imported, load_imported } = await import("../src/browser/machines.js");
const { local_media_id, assert_no_local_media_urls } = await import("../src/browser/local-media.js");

test("local ISO identifiers never become GitHub Pages URLs", () =>
{
    assert.equal(resolve_url("local-checker-windows-95.iso", "images/"), "local-checker-windows-95.iso");
});

test("legacy expanded local ISO URLs are converted back to local identifiers", () =>
{
    assert.equal(
        resolve_url(
            "https://tonyrobersonschool.github.io/v86_64/images/local-checker-windows-95.iso",
            "images/"
        ),
        "local-checker-windows-95.iso"
    );
});

test("legacy expanded local disk URLs are converted back to local identifiers", () =>
{
    assert.equal(
        resolve_url(
            "https://tonyrobersonschool.github.io/v86_64/images/local-checker-windows-95-disk.img",
            "images/"
        ),
        "local-checker-windows-95-disk.img"
    );
});

test("ordinary remote media URLs remain remote URLs", () =>
{
    const url = "https://example.com/images/windows.iso";
    assert.equal(resolve_url(url, "images/"), url);
});

test("ISO-only profiles do not acquire floppy media during normalization", () =>
{
    const profile = normalize_profile({
        id: "iso-only",
        name: "ISO only",
        media: { cdrom: "local-checker-windows-95.iso" },
        machine: { floppy_drives: false },
    }, "images/");

    assert.equal(profile.fda, undefined);
    assert.equal(profile.fdb, undefined);
    assert.equal(profile.cdrom.url, "local-checker-windows-95.iso");
});

test("direct custom ISO identifiers resolve to the VM storage identity", () =>
{
    assert.equal(local_media_id("local-checker-windows-95-5.iso", "cdrom"), "checker-windows-95-5");
    assert.equal(local_media_id("https://tonyrobersonschool.github.io/v86_64/images/local-checker-windows-95-5.iso", "cdrom"), "checker-windows-95-5");
});

test("direct custom floppy and hard-disk identifiers resolve to the VM storage identity", () =>
{
    assert.equal(local_media_id("local-checker-windows-95-5.img", "fda"), "checker-windows-95-5");
    assert.equal(local_media_id("local-checker-windows-95-5-disk.img", "hda"), "checker-windows-95-5");
});

test("v86 launch guard rejects local ISO and IMG URLs in every disk slot", () =>
{
    for(const type of ["cdrom", "hda", "hdb", "fda", "fdb"])
    {
        const extension = type === "cdrom" ? ".iso" : type === "hda" || type === "hdb" ? "-disk.img" : ".img";
        assert.throws(
            () => assert_no_local_media_urls({ [type]: { url: "local-checker-windows-95-5" + extension } }),
            /Local .* media was not restored/
        );
    }
});

test("v86 launch guard allows restored buffers and ordinary remote media", () =>
{
    assert.doesNotThrow(() => assert_no_local_media_urls({
        cdrom: { buffer: new ArrayBuffer(8) },
        hda: { url: "https://example.com/windows-disk.img" },
    }));
});

test("every main VM launch restores and guards local media before constructing v86", async () =>
{
    const source = await fs_read_file(new URL("../src/browser/main.js", import.meta.url), "utf8");
    const restore = source.indexOf("await restore_local_media(settings)");
    const guard = source.indexOf("assert_no_local_media_urls(settings)", restore);
    const starter = source.indexOf("const emulator = new V86({", guard);

    assert.notEqual(restore, -1, "main launch must restore browser-local media");
    assert.ok(guard > restore, "local-media guard must run after restoration");
    assert.ok(starter > guard, "v86 must not be constructed before the local-media guard");
    assert.match(source, /async function start_emulation\(profile, query_args\)/);
});

test("manager launch restores saved media and blocks unresolved local placeholders", async () =>
{
    const source = await fs_read_file(new URL("../src/browser/manager.js", import.meta.url), "utf8");
    const start = source.indexOf("async function start(machine)");
    const restore = source.indexOf("await restore_local_files(machine)", start);
    const guard = source.indexOf("is_local_media_url(image.url)", restore);
    const launch = source.indexOf("options.start(profile, false)", guard);

    assert.ok(start >= 0 && restore > start, "manager must restore saved browser media");
    assert.ok(guard > restore, "manager must reject unresolved local media");
    assert.ok(launch > guard, "manager must not launch before local media validation");
});


test("imported VM profiles are written and read back from browser storage", () =>
{
    const values = new Map();
    globalThis.window = {
        localStorage: {
            setItem(key, value) { values.set(key, value); },
            getItem(key) { return values.get(key) || null; },
        },
    };
    const profile = {
        schema: "v86-machine/1",
        id: "manual-test-vm",
        name: "Manual Test VM",
        os: { family: "Other", distro: "Custom", arch: "x86" },
        media: { hda: { url: "local-manual-test-vm-hda.img" } },
    };
    save_imported([profile]);
    assert.deepEqual(load_imported(), [profile]);
});

test("profile persistence errors are surfaced instead of silently ignored", () =>
{
    globalThis.window = {
        localStorage: {
            setItem() { throw new Error("storage quota exceeded"); },
            getItem() { return null; },
        },
    };
    assert.throws(() => save_imported([]), /storage quota exceeded/);
});

test("manual Add dialog exposes a separate Save to VM List action", async () =>
{
    const source = await fs_read_file(new URL("../src/browser/manager.js", import.meta.url), "utf8");
    assert.match(source, /manual_save_vm/);
    assert.match(source, /async function save_manual_machine\(\)/);
    assert.match(source, /media_library\.put\(file, "manual-" \+ type\)/);
    assert.match(source, /import_profiles\(\[profile\]\)/);
});

test("Save State pauses the VM and resumes it after success or failure", async () =>
{
    const source = await fs_read_file(new URL("../src/browser/main.js", import.meta.url), "utf8");
    const handler = source.indexOf('$("save_state").onclick = async function()');
    const stop = source.indexOf("await emulator.stop()", handler);
    const snapshot = source.indexOf("await emulator.save_state(", stop);
    const resume = source.indexOf("emulator.run()", snapshot);
    assert.ok(handler >= 0 && stop > handler && snapshot > stop && resume > snapshot);
    const save_handler = source.slice(handler, source.indexOf('$("load_state").onclick', handler));
    assert.match(save_handler, /progress\s*=>/);
    assert.match(save_handler, /button\.textContent = "Saving… " \+ percent/);
    assert.match(save_handler, /finally/);
});
