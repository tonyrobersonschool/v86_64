#!/usr/bin/env node
// Assembles a static GitHub Pages site in _site/ from a release build (make all), pointing the
// machine manager at the image server named in pages/site.json and adding link previews.
// Nothing else in the repository depends on this directory.
//
// The images listed under "bundle" (small enough for Pages: < 100 MB per file) are downloaded,
// verified and published with the site, as a fallback catalogue used while the image server is
// unreachable.
//
// The pages listed under "moved" are published as redirects to where they live now (the Bitcoin
// tools moved to https://github.com/portlandhodl/wasm-bitcoin-tools), so old links keep working.
//
//   make all build/v86-fallback.wasm && node pages/build.mjs [--out _site] [--catalogue <url>]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const args = process.argv.slice(2);
const arg = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};

const site = JSON.parse(fs.readFileSync(path.join(here, "site.json"), "utf8"));
const out = path.resolve(arg("--out", path.join(root, "_site")));
const catalogue = arg("--catalogue", process.env.V86_CATALOGUE_URL || site.catalogue_url);
const site_url = (process.env.V86_SITE_URL || site.site_url).replace(/\/?$/, "/");
const qemu_runtime = arg("--qemu-runtime", process.env.CHECKERS_QEMU_RUNTIME || "");

const FILES = [
    "_headers",
    "v86.css",
    "classic-mac-boot-test.html",\n    "vm-console.html",\n    "src/browser/checker-vm/qemu-wasm.js",
    "coi-serviceworker.js",
    "classic-mac-boot-worker.js",
    "classic-mac-engine/BasiliskII.js",
    "classic-mac-engine/BasiliskII.wasm",
    "classic-mac-engine/BASILISKII-LICENSE.txt",
    "THIRD_PARTY_LICENSES/INFINITE-MAC-APACHE-2.0.txt",
    "build/v86_all.js",
    "build/libv86.js",
    "build/v86.wasm",
    "build/v86-mem64.wasm",
    "build/v86-fallback.wasm",
    "build/xterm.js",
    "bios/seabios.bin",
    "bios/vgabios.bin",
    "icons/favicon.svg",
    "icons/icon-32.png",
    "icons/icon-180.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
];
const REQUIRED = new Set(["v86.css", "classic-mac-boot-test.html", "vm-console.html", "src/browser/checker-vm/qemu-wasm.js", "coi-serviceworker.js", "classic-mac-boot-worker.js", "classic-mac-engine/BasiliskII.js", "classic-mac-engine/BasiliskII.wasm", "build/v86_all.js", "build/libv86.js", "build/v86.wasm", "bios/seabios.bin", "bios/vgabios.bin"]);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for(const file of FILES)
{
    const src = path.join(root, file);
    if(!fs.existsSync(src))
    {
        if(REQUIRED.has(file)) throw new Error(`${file} is missing: run make all first`);
        console.warn(`skipping ${file} (not built)`);
        continue;
    }
    fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    fs.copyFileSync(src, path.join(out, file));
}
const has_image = fs.existsSync(path.join(here, site.image));
if(has_image) fs.copyFileSync(path.join(here, site.image), path.join(out, site.image));
else console.warn(`pages/${site.image} is missing: no preview image`);
// Publish QEMU-Wasm artifacts only when the workflow supplied a complete runtime bundle.
// Each architecture directory must retain its JS, Wasm, worker, data, and loader files together.
if(qemu_runtime)
{
    const runtime_root = path.resolve(qemu_runtime);
    if(!fs.existsSync(runtime_root)) throw new Error(`QEMU runtime directory is missing: ${runtime_root}`);
    const targets = new Set(["x86_64", "aarch64", "m68k", "ppc", "ppc64", "riscv64"]);
    for(const target of targets)
    {
        const source = path.join(runtime_root, target);
        if(!fs.existsSync(source)) throw new Error(`QEMU runtime target is missing: ${target}`);
        const files = fs.readdirSync(source);
        if(!files.some(file => file.endsWith(".wasm")) || !files.some(file => file.endsWith(".worker.js")) || !files.some(file => file.endsWith(".data")))
        {
            throw new Error(`QEMU runtime target ${target} is incomplete; refusing to publish a partial engine.`);
        }
        const destination = path.join(out, "qemu-wasm", target);
        fs.mkdirSync(destination, { recursive: true });
        for(const file of files)
        {
            if(!/^[a-zA-Z0-9._-]+$/.test(file)) throw new Error(`Unexpected QEMU runtime filename: ${file}`);
            fs.copyFileSync(path.join(source, file), path.join(destination, file));
        }
    }
    fs.writeFileSync(path.join(out, "qemu-wasm", "runtime-manifest.json"), JSON.stringify({ schema: "checkers-qemu-wasm-runtime/1", targets: Array.from(targets), files_are_colocated: true }, null, 2) + "\n");
    console.log("Published QEMU-Wasm runtime bundle for x86_64, aarch64, m68k, ppc, ppc64, and riscv64.");
}

// serve files starting with an underscore as they are
fs.writeFileSync(path.join(out, ".nojekyll"), "");

// bundled images: downloaded once into pages/.cache, verified on every build
const cache = path.join(here, ".cache");
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const bundled_profiles = [];
for(const item of site.bundle || [])
{
    const cached = path.join(cache, item.file);
    if(!fs.existsSync(cached) || sha256(cached) !== item.sha256)
    {
        console.log(`downloading ${item.url}`);
        const response = await fetch(item.url);
        if(!response.ok) throw new Error(`${item.url}: HTTP ${response.status}`);
        fs.mkdirSync(cache, { recursive: true });
        fs.writeFileSync(cached, Buffer.from(await response.arrayBuffer()));
        const actual = sha256(cached);
        if(actual !== item.sha256)
        {
            fs.rmSync(cached);
            throw new Error(`${item.file}: checksum mismatch (expected ${item.sha256}, got ${actual})`);
        }
    }
    if(fs.statSync(cached).size >= 100 * 1024 * 1024) throw new Error(`${item.file}: too large for GitHub Pages`);
    fs.mkdirSync(path.join(out, "images"), { recursive: true });
    fs.copyFileSync(cached, path.join(out, "images", item.file));
    fs.mkdirSync(path.join(out, "profiles"), { recursive: true });
    fs.copyFileSync(path.join(root, "profiles", item.profile), path.join(out, "profiles", item.profile));
    bundled_profiles.push(item.profile);
}
if(bundled_profiles.length)
{
    const index = { schema: "v86-machine-catalogue/1", image_base: "../images/", profiles: bundled_profiles };
    fs.writeFileSync(path.join(out, "profiles", "index.json"), JSON.stringify(index, null, 4) + "\n");
}
const escape = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Open Graph / Twitter card tags for a page published at url
function card_tags({ url, title, description, image, image_alt, site_name = "Checker’s VM" })
{
    const image_url = image && new URL(image, site_url).href;
    const image_type = image && (/\.png$/i.test(image) ? "image/png" : "image/jpeg");
    return [
        `<link rel="canonical" href="${escape(url)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:locale" content="en_US">`,
        `<meta property="og:site_name" content="${escape(site_name)}">`,
        `<meta property="og:url" content="${escape(url)}">`,
        `<meta property="og:title" content="${escape(title)}">`,
        `<meta property="og:description" content="${escape(description)}">`,
        ...(image ? [
            `<meta property="og:image" content="${escape(image_url)}">`,
            `<meta property="og:image:secure_url" content="${escape(image_url)}">`,
            `<meta property="og:image:type" content="${image_type}">`,
            `<meta property="og:image:width" content="1200">`,
            `<meta property="og:image:height" content="630">`,
            `<meta property="og:image:alt" content="${escape(image_alt)}">`,
            `<meta name="twitter:image" content="${escape(image_url)}">`,
            `<meta name="twitter:image:alt" content="${escape(image_alt)}">`,
            `<meta itemprop="image" content="${escape(image_url)}">`,
            `<link rel="image_src" href="${escape(image_url)}">`,
        ] : []),
        `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
        `<meta name="twitter:title" content="${escape(title)}">`,
        `<meta name="twitter:description" content="${escape(description)}">`,
    ].join("\n");
}

// pages that moved elsewhere: a redirect at the old address
for(const { page, to } of site.moved || [])
{
    const target = escape(to);
    fs.mkdirSync(path.dirname(path.join(out, page)), { recursive: true });
    fs.writeFileSync(path.join(out, page), `<!doctype html>
<meta charset="utf-8">
<title>Moved</title>
<link rel="canonical" href="${target}">
<meta http-equiv="refresh" content="0; url=${target}">
<p>This page moved to <a href="${target}">${target}</a>.</p>
`);
    console.log(`moved: ${page} -> ${to}`);
}

// the image server first, the bundled machines while it's unreachable
const catalogues = [catalogue, ...(bundled_profiles.length ? ["profiles/index.json"] : [])].filter(Boolean);

const head = [
    `<meta name="v86-catalogue" content="${escape(catalogues.join(" "))}">`,
    card_tags({ url: site_url, title: site.title, description: site.description,
                image: has_image && site.image, image_alt: site.image_alt }),
    `<meta name="theme-color" content="#f4f1eb">`,
].join("\n");

let html = fs.readFileSync(path.join(root, "index.html"), "utf8");
if(!html.includes('<link rel="manifest"')) throw new Error("index.html: no manifest link to insert the meta tags before");
html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(site.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escape(site.description)}">`)
    .replace('<link rel="manifest"', head + "\n\n<link rel=\"manifest\"");

fs.writeFileSync(path.join(out, "index.html"), html);

// GitHub Pages cannot configure COOP/COEP response headers. A same-origin
// service worker adds them to navigations so WebAssembly can use SharedArrayBuffer.
const isolationBootstrap = '<script>(async function(){if(!("serviceWorker" in navigator))return;try{await navigator.serviceWorker.register(new URL("./coi-serviceworker.js",document.baseURI),{scope:"./"});await navigator.serviceWorker.ready;if(window.crossOriginIsolated){try{sessionStorage.removeItem("checkers-vm-coi-reload")}catch(_){}return}let alreadyReloaded=false;try{alreadyReloaded=sessionStorage.getItem("checkers-vm-coi-reload")==="1";if(!alreadyReloaded)sessionStorage.setItem("checkers-vm-coi-reload","1")}catch(_){alreadyReloaded=true}if(!alreadyReloaded)location.reload()}catch(error){console.error("Checker VM isolation bootstrap failed:",error)}})();</script>';
for (const page of ["index.html", "classic-mac-boot-test.html"]) {
    const target = path.join(out, page);
    if (!fs.existsSync(target)) continue;
    const source = fs.readFileSync(target, "utf8");
    if (!source.includes("checkers-vm-coi-reload")) {
        fs.writeFileSync(target, source.replace("</head>", isolationBootstrap + "\n</head>"));
    }
}


const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
manifest.start_url = "./";
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 4) + "\n");

console.log(`site in ${out}, catalogues: ${catalogues.join(", ")}`);
