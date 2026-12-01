import test from "node:test";
import assert from "node:assert/strict";

globalThis.location = {
    href: "https://tonyrobersonschool.github.io/v86_64/",
};

const { resolve_url, normalize_profile } = await import("../src/browser/machines.js");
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
