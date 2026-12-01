import test from "node:test";
import assert from "node:assert/strict";

globalThis.location = {
    href: "https://tonyrobersonschool.github.io/v86_64/",
};

const { resolve_url, normalize_profile } = await import("../src/browser/machines.js");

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
