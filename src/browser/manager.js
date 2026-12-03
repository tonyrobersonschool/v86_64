// The machine manager: the start page listing the served and imported machine profiles
// (see machines.js), with details, settings, import/export and image availability checks.
//
// Profile contents are untrusted (they can be imported from anywhere), so they're only ever
// inserted into the page as text.

import { download } from "../lib.js";
import { CHECKER_MACINTOSH_PROFILES } from "./checker-vm/macintosh-profiles.js";
import { CHECKER_VM_TEMPLATES, MediaLibrary, create_virtual_disk, open_virtual_disk, delete_virtual_disk } from "./checker-vm/index.js";
import {
    PROFILE_SCHEMA, load_catalogue, load_imported, save_imported, load_overrides, save_overrides,
    parse_profile_text, validate_profile, normalize_profile, profile_media, probe_url, media_label,
    format_bytes, parse_boot_order, describe_boot_order, supports_wasm_mem64, expand_relay_url,
} from "./machines.js";

const MAX_LOW_MEMORY_MB = 3072;

// [match, badge text, colour]
const DISTRO_BADGES = [
    ["debian", "Db", "#e8366e"],
    ["ubuntu", "Ub", "#ff6a2b"],
    ["xubuntu", "Xu", "#2f8fff"],
    ["puppy", "Pu", "#8bd450"],
    ["alpine", "Al", "#2fa6e8"],
    ["arch", "Ar", "#1fa4e8"],
    ["fedora", "Fe", "#5aa7ff"],
    ["mint", "Mi", "#87cf3e"],
    ["kali", "Ka", "#4aa3ff"],
    ["tinycore", "Tc", "#3fd0c9"],
    ["freebsd", "Fb", "#ff4a4a"],
    ["openbsd", "Ob", "#f2c94c"],
    ["netbsd", "Nb", "#ff8c2b"],
    ["haiku", "Hk", "#4ab3ff"],
    ["reactos", "Ro", "#5cc0ff"],
    ["windows", "Wi", "#2fb6ff"],
    ["dos", "DO", "#c0c0c0"],
];

function $(id)
{
    return document.getElementById(id);
}

/**
 * @param {string} tag
 * @param {string=} class_name
 * @param {string=} text
 * @return {!Element}
 */
function el(tag, class_name, text)
{
    const e = document.createElement(tag);
    if(class_name) e.className = class_name;
    if(text !== undefined) e.textContent = text;
    return e;
}

function clone(obj)
{
    return JSON.parse(JSON.stringify(obj));
}

function str(value)
{
    return typeof value === "string" ? value : "";
}

function file_name_of(url)
{
    try
    {
        const path = new URL(url, location.href).pathname;
        return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || url;
    }
    catch(e)
    {
        return url;
    }
}

function badge_for(p)
{
    const icon = p["icon"];
    if(icon && typeof icon === "object" && typeof icon["text"] === "string")
    {
        const color = /^#[0-9a-f]{3,8}$/i.test(str(icon["color"])) ? icon["color"] : "#39ff88";
        return [icon["text"].slice(0, 2), color];
    }
    const os = p["os"] || {};
    const haystack = [os["distro"], os["family"], p["id"], p["name"]].map(str).join(" ").toLowerCase();
    for(const [match, text, color] of DISTRO_BADGES)
    {
        if(haystack.includes(match)) return [text, color];
    }
    const name = str(p["name"]).replace(/[^a-z0-9]/gi, "");
    return [(name.slice(0, 1).toUpperCase() + name.slice(1, 2).toLowerCase()) || "??", "#39ff88"];
}

function make_badge(p, big)
{
    const [text, color] = badge_for(p);
    const badge = el("span", big ? "vm-badge vm-badge-big" : "vm-badge", text);
    badge.style.setProperty("--badge", color);
    return badge;
}

function safe_http_url(url)
{
    return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
}

function os_summary(p)
{
    const os = p["os"] || {};
    return [os["family"], os["distro"] && os["distro"] !== os["family"] ? os["distro"] : null, os["version"]]
        .map(str).filter(s => s).join(" ");
}

function memory_mb(p)
{
    const machine = p["machine"] || {};
    return machine["memory_mb"] || 128;
}

/**
 * @param {{ start: function(!Object, boolean), query_args: !URLSearchParams }} options
 */
export function init_manager(options)
{
    const query_args = options.query_args;
    const has_mem64 = supports_wasm_mem64();

    /** @type {!Array<!Object>} */
    let machines = [];
    let image_base = "images/";
    let selected = null;
    let filter = "";
    const probe_cache = new Map();
    // id -> { type -> File }, local images replacing the served ones (this session only)
    const local_files = new Map();
    const media_library = new MediaLibrary();
    const LOCAL_MEDIA_KEY = "checkers-vm.local-media.v1";

    function read_local_media_refs()
    {
        try { return JSON.parse(globalThis.localStorage.getItem(LOCAL_MEDIA_KEY) || "{}"); }
        catch(e) { return {}; }
    }

    function write_local_media_refs(refs)
    {
        globalThis.localStorage.setItem(LOCAL_MEDIA_KEY, JSON.stringify(refs));
    }

    // Template media URLs are identifiers for browser-local IndexedDB records,
    // not files hosted under the site's images/ directory. Older imported profiles
    // can keep the ID embedded in their local-* media URL after the profile ID changes.
    function local_media_refs_for(machine)
    {
        const all_refs = read_local_media_refs();
        const ids = [machine.id];
        for(const item of profile_media(machine.raw, image_base))
        {
            if(!is_local_media_url(item.url)) continue;
            let name = file_name_of(item.url).replace(/^local-/, "");
            if(item.type === "hda" || item.type === "hdb")
            {
                name = name.replace(/-disk\.(?:img|ima|raw)$/i, "");
            }
            else
            {
                name = name.replace(/\.[^.]+$/, "");
            }
            if(name && !ids.includes(name)) ids.push(name);
        }
        const merged = {};
        for(const id of ids.slice().reverse())
        {
            if(all_refs[id]) Object.assign(merged, all_refs[id]);
        }
        return merged;
    }

    function has_saved_local_media(machine, type)
    {
        const ref = local_media_refs_for(machine)[type];
        return !!(ref && (ref.mediaId || ref.diskId));
    }

    // "local-*" URLs are storage identifiers, never site-relative HTTP files.
    function is_local_media_url(url)
    {
        return typeof url === "string" && /(?:^|\/)local-[^/?#]*$/.test(url);
    }

    function move_local_media_identity(from, to)
    {
        if(from === to) return;
        const refs = read_local_media_refs();
        if(refs[from])
        {
            refs[to] = Object.assign({}, refs[to] || {}, refs[from]);
            delete refs[from];
            write_local_media_refs(refs);
        }
        if(local_files.has(from))
        {
            local_files.set(to, local_files.get(from));
            local_files.delete(from);
        }
    }

    async function restore_local_files(machine)
    {
        if(local_files.has(machine.id)) return local_files.get(machine.id);
        const refs = local_media_refs_for(machine);
        const local = {};
        for(const type of ["cdrom", "hda", "hdb", "fda", "fdb", "bzimage", "initrd", "multiboot", "state"])
        {
            if(refs[type] && refs[type].mediaId)
            {
                const record = await media_library.get(refs[type].mediaId);
                if(!record || !record.blob)
                {
                    throw new Error("Saved " + media_label(type) + " could not be found in browser storage. The VM was not started with a remote placeholder.");
                }
                local[type] = new File([record.blob], record.name, { type: record.type });
            }
        }
        for(const type of ["hda", "hdb"])
        {
            if(refs[type] && refs[type].diskId)
            {
                const disk = await open_virtual_disk(refs[type].diskId);
                disk.onerror = (error, operation) => toast(
                    "Virtual disk " + operation + " failed. Stop this VM before continuing; the disk operation was not confirmed as successful. " +
                    (error && error.message ? error.message : String(error)),
                    "error"
                );
                local[type] = disk;
            }
        }
        local_files.set(machine.id, local);
        return local;
    }

    const list = $("vm_list");
    const details = $("vm_details");

    /**
     * @param {string} message
     * @param {string=} kind "info", "ok" or "error"
     */
    function toast(message, kind)
    {
        const container = $("mgr_toasts");
        const t = el("div", "toast toast-" + (kind || "info"), message);
        container.appendChild(t);
        setTimeout(() => t.classList.add("toast-out"), kind === "error" ? 9000 : 4000);
        setTimeout(() => t.remove(), kind === "error" ? 9500 : 4500);
    }

    function set_status(text)
    {
        $("mgr_status").textContent = text;
    }

    function read_hidden_served()
    {
        try
        {
            const value = JSON.parse(globalThis.localStorage.getItem("checkers-vm.hidden-served.v1") || "[]");
            return Array.isArray(value) ? value.filter(id => typeof id === "string") : [];
        }
        catch(e) { return []; }
    }

    function write_hidden_served(ids)
    {
        globalThis.localStorage.setItem("checkers-vm.hidden-served.v1", JSON.stringify(ids));
    }

    function rebuild(catalogue_profiles)
    {
        const overrides = load_overrides();
        const hidden = new Set(read_hidden_served());
        const served_ids = new Set();
        const result = [];
        for(const p of catalogue_profiles)
        {
            served_ids.add(p["id"]);
            if(hidden.has(p["id"])) continue;
            const override = overrides[p["id"]];
            const edited = !!override && !validate_profile(override).length;
            result.push({ id: p["id"], raw: edited ? override : p, served: p, source: "served", edited });
        }
        for(const p of load_imported())
        {
            if(served_ids.has(p["id"])) continue;
            result.push({ id: p["id"], raw: p, served: null, source: "imported", edited: false });
        }
        return result;
    }

    let catalogue = [];

    function refresh(keep_selection)
    {
        const previous = keep_selection && selected ? selected.id : null;
        machines = rebuild(catalogue);
        selected = machines.find(m => m.id === previous) || selected && machines.find(m => m.id === selected.id) || machines[0] || null;
        render_list();
        render_details();
        probe_all();
    }

    // ---- availability ----

    function media_of(machine)
    {
        return profile_media(machine.raw, image_base);
    }

    function probe(url)
    {
        if(!probe_cache.has(url))
        {
            probe_cache.set(url, probe_url(url));
        }
        return probe_cache.get(url);
    }

    function machine_state(machine)
    {
        const local = local_files.get(machine.id) || {};
        let state = "ok";
        for(const m of media_of(machine))
        {
            if(local[m.type] || has_saved_local_media(machine, m.type)) continue;
            if(is_local_media_url(m.url))
            {
                state = "missing";
                continue;
            }
            const result = machine.probes && machine.probes[m.url];
            if(!result) return "probing";
            if(!result.ok) state = "missing";
        }
        return state;
    }

    function probe_all()
    {
        for(const machine of machines)
        {
            const probes = machine.probes = machine.probes || {};
            for(const m of media_of(machine))
            {
                if(has_saved_local_media(machine, m.type) || is_local_media_url(m.url)) continue;
                if(probes[m.url]) continue;
                probe(m.url).then(result =>
                {
                    probes[m.url] = result;
                    update_machine_status(machine);
                });
            }
        }
        update_footer();
    }

    function update_machine_status(machine)
    {
        const item = Array.from(list.querySelectorAll(".vm-item")).find(item => item.dataset["id"] === machine.id);
        if(item)
        {
            const dot = item.querySelector(".vm-dot");
            dot.className = "vm-dot vm-dot-" + machine_state(machine);
        }
        if(selected === machine)
        {
            render_details();
        }
        update_footer();
    }

    function update_footer()
    {
        let online = 0;
        for(const machine of machines)
        {
            if(machine_state(machine) === "ok") online++;
        }
        $("mgr_count").textContent = `[${machines.length}]`;
        set_status(`${online} of ${machines.length} computers ready`);
    }

    // ---- list ----

    function visible_machines()
    {
        if(!filter) return machines;
        const needle = filter.toLowerCase();
        return machines.filter(m =>
            [m.raw["name"], m.raw["id"], os_summary(m.raw), m.raw["description"]].map(str).join(" ").toLowerCase().includes(needle));
    }

    function render_list()
    {
        list.textContent = "";
        const visible = visible_machines();
        for(const machine of visible)
        {
            const p = machine.raw;
            const item = el("li", "vm-item" + (machine === selected ? " selected" : ""));
            item.setAttribute("role", "option");
            item.setAttribute("aria-selected", String(machine === selected));
            item.dataset["id"] = machine.id;

            item.appendChild(make_badge(p, false));

            const text = el("div", "vm-item-text");
            text.appendChild(el("div", "vm-item-name", p["name"]));
            const os = p["os"] || {};
            const sub = [str(os["arch"]) || "x86", format_bytes(memory_mb(p) * 1024 * 1024)];
            if(machine.source === "imported") sub.push("imported");
            if(machine.edited) sub.push("edited");
            text.appendChild(el("div", "vm-item-sub", sub.join(" · ")));
            item.appendChild(text);

            item.appendChild(el("span", "vm-dot vm-dot-" + machine_state(machine)));

            item.onclick = () => select(machine);
            item.ondblclick = () => start(machine);
            list.appendChild(item);
        }

        if(!visible.length)
        {
            const empty = el("li", "vm-empty");
            empty.textContent = machines.length ? `no machine matches "${filter}"` : "no machines loaded";
            list.appendChild(empty);
        }

        update_toolbar();
    }

    function select(machine)
    {
        if(selected === machine) return;
        selected = machine;
        for(const item of list.querySelectorAll(".vm-item"))
        {
            const is_selected = item.dataset["id"] === machine.id;
            item.classList.toggle("selected", is_selected);
            item.setAttribute("aria-selected", String(is_selected));
            if(is_selected) item.scrollIntoView({ block: "nearest" });
        }
        render_details();
        update_toolbar();
    }

    function update_toolbar()
    {
        const has = !!selected;
        $("tb_start").disabled = !has;
        $("tb_settings").disabled = !has;
        $("tb_export").disabled = !has;
        $("tb_remove").disabled = !has;
        $("tb_remove").title = has ? "Remove this computer from the list" : "Select a computer first";
    }

    // ---- details ----

    function section(title, icon, rows)
    {
        const box = el("section", "detail-box");
        const head = el("h3", "detail-head");
        head.appendChild(el("span", "detail-icon", icon));
        head.appendChild(document.createTextNode(title));
        box.appendChild(head);
        const table = el("dl", "detail-rows");
        for(const [key, value] of rows)
        {
            if(value === null || value === undefined || value === "") continue;
            table.appendChild(el("dt", "", key));
            const dd = el("dd");
            if(typeof value === "object") dd.appendChild(/** @type {!Node} */ (value));
            else dd.textContent = String(value);
            table.appendChild(dd);
        }
        box.appendChild(table);
        return box;
    }

    function render_details()
    {
        details.textContent = "";
        if(!selected)
        {
            const empty = el("div", "details-empty");
            empty.appendChild(el("pre", "ascii-logo", ASCII_LOGO));
            empty.appendChild(el("p", "", "Choose a computer to see its details, or use Add VM to create one."));
            details.appendChild(empty);
            return;
        }

        const machine = selected;
        const p = machine.raw;
        const os = p["os"] || {};
        const m = p["machine"] || {};
        const state = machine_state(machine);
        const local = local_files.get(machine.id) || {};
        const media = media_of(machine);
        const mem = memory_mb(p);

        // header
        const header = el("div", "details-header");
        header.appendChild(make_badge(p, true));
        const title = el("div", "details-title");
        title.appendChild(el("h2", "glow", p["name"]));
        title.appendChild(el("div", "details-subtitle", [os_summary(p), str(os["arch"])].filter(s => s).join("  ·  ") || p["id"]));
        const pills = el("div", "pills");
        const state_text = { "ok": "READY", "probing": "PROBING", "missing": "IMAGE MISSING" }[state];
        pills.appendChild(el("span", "pill pill-" + state, state_text));
        pills.appendChild(el("span", "pill", machine.source === "served" ? "SERVED" : "IMPORTED"));
        if(machine.edited) pills.appendChild(el("span", "pill pill-warn", "EDITED"));
        if(Object.keys(local).length || media.some(item => has_saved_local_media(machine, item.type)))
        {
            pills.appendChild(el("span", "pill pill-info", "LOCAL MEDIA"));
        }
        if(mem > MAX_LOW_MEMORY_MB) pills.appendChild(el("span", "pill" + (has_mem64 ? "" : " pill-missing"), "MEM64"));
        title.appendChild(pills);
        header.appendChild(title);

        const start_button = el("button", "big-start");
        start_button.appendChild(el("span", "big-start-icon", "▶"));
        start_button.appendChild(document.createTextNode("Start"));
        start_button.onclick = () => start(machine);
        header.appendChild(start_button);
        details.appendChild(header);

        // terminal preview
        const term = el("div", "term-preview");
        const lines = [["$ ", "v86 inspect " + p["id"]]];
        lines.push(["  ", "arch    " + (str(os["arch"]) || "x86") + (str(os["arch"]).includes("64") ? " (long mode)" : "")]);
        const boot = p["media"]["bzimage"] ? "direct kernel boot" : p["media"]["cdrom"] ? "cdrom (el torito)" : p["media"]["hda"] ? "hard disk" : p["media"]["fda"] ? "floppy" : "custom";
        lines.push(["  ", "boot    " + boot]);
        lines.push(["  ", `ram     ${mem} MiB   vram ${m["vram_mb"] || 8} MiB`]);
        for(const item of media)
        {
            const result = machine.probes && machine.probes[item.url];
            const status = local[item.type] || has_saved_local_media(machine, item.type) ?
                "LOCAL" : !result ? "...." : result.ok ? "ONLINE" : "MISSING";
            lines.push(["  ", `${item.type.padEnd(7)} ${file_name_of(item.url)} [${status}]`]);
        }
        lines.push(["$ ", ""]);
        lines.forEach(([prompt, text], i) =>
        {
            const line = el("div", "term-line");
            line.style.setProperty("--i", String(i));
            line.appendChild(el("span", prompt.trim() ? "term-prompt" : "", prompt));
            line.appendChild(el("span", "", text));
            if(i === lines.length - 1) line.appendChild(el("span", "blinking-cursor term-cursor", " "));
            term.appendChild(line);
        });
        details.appendChild(term);

        // detail boxes
        const grid = el("div", "detail-grid");

        grid.appendChild(section("General", "◆", [
            ["Name", p["name"]],
            ["ID", p["id"]],
            ["Operating System", os_summary(p) || "Unknown"],
            ["Architecture", str(os["arch"]) || "x86"],
            ["Interface", str(os["ui"])],
        ]));

        let mem_text = `${mem} MiB`;
        if(mem > MAX_LOW_MEMORY_MB)
        {
            mem_text += has_mem64 ? " (mem64 build)" : " (needs wasm memory64: unsupported here)";
        }
        grid.appendChild(section("System", "▣", [
            ["Base Memory", mem_text],
            ["Boot Order", describe_boot_order(parse_boot_order(m["boot_order"]))],
            ["ACPI", m["acpi"] ? "Enabled" : "Disabled"],
            ["Floppy drives", m["floppy_drives"] === false ? "Disconnected" : null],
        ]));

        grid.appendChild(section("Display", "▤", [
            ["Video Memory", `${m["vram_mb"] || 8} MiB`],
            ["Graphics Controller", m["virtio_gpu"] ? "virtio-gpu (WebGPU)" : "VGA (Bochs VBE)"],
        ]));

        const storage_rows = [];
        for(const item of media)
        {
            const value = el("span", "media-value");
            const file = local[item.type];
            if(file || has_saved_local_media(machine, item.type))
            {
                value.appendChild(el("span", "media-name", file ? file.name : file_name_of(item.url)));
                value.appendChild(el("span", "media-meta", file ?
                    ` ${format_bytes(file.size)} · local file` : " · saved in browser storage"));
                value.appendChild(el("span", "media-status media-status-ok", " [saved locally]"));
            }
            else
            {
                const result = machine.probes && machine.probes[item.url];
                const size = item.size !== undefined ? item.size : result && result.size;
                value.appendChild(el("span", "media-name", file_name_of(item.url)));
                value.appendChild(el("span", "media-meta", " " + (size !== undefined ? format_bytes(size) : "")));
                const status = !result ? "probing" : result.ok ? "ok" : "missing";
                value.appendChild(el("span", "media-status media-status-" + status,
                    { "probing": " [probing]", "ok": " [online]", "missing": ` [missing${result && result.status ? ": HTTP " + result.status : ""}]` }[status]));
                value.title = item.url;
            }
            storage_rows.push([media_label(item.type), value]);
        }
        if(typeof p["cmdline"] === "string")
        {
            storage_rows.push(["Kernel command line", el("code", "cmdline", p["cmdline"])]);
        }
        const storage = section("Storage", "▥", storage_rows);
        storage.classList.add("detail-span2");
        grid.appendChild(storage);

        const nic = m["net_device_type"] || "ne2k";
        grid.appendChild(section("Network", "⇄", [
            ["Adapter", nic === "none" ? "Not attached" : nic === "virtio" ? "virtio-net" : "NE2000 (ne2k)"],
            ["Relay", m["relay_url"] !== undefined ? (expand_relay_url(str(m["relay_url"])) || "None") : "Default (see manual setup)"],
        ]));

        grid.appendChild(section("Audio", "♪", [
            ["Controller", m["disable_audio"] ? "Disabled" : "SB16 + PC speaker"],
        ]));

        const homepage = safe_http_url(p["homepage"]);
        const download_url = safe_http_url(p["download"]);
        const desc_rows = [];
        if(p["description"]) desc_rows.push(["", el("p", "description-text", str(p["description"]))]);
        if(homepage)
        {
            const a = el("a", "", homepage);
            a.href = homepage;
            a.target = "_blank";
            a.rel = "noopener";
            desc_rows.push(["Homepage", a]);
        }
        if(download_url)
        {
            const a = el("a", "", file_name_of(download_url));
            a.href = download_url;
            a.target = "_blank";
            a.rel = "noopener";
            a.title = download_url;
            desc_rows.push(["Upstream image", a]);
        }
        if(p["notes"]) desc_rows.push(["Notes", el("p", "description-text", str(p["notes"]))]);
        if(desc_rows.length)
        {
            const box = section("Description", "¶", desc_rows);
            box.classList.add("detail-wide");
            grid.appendChild(box);
        }

        details.appendChild(grid);

        if(state === "missing")
        {
            const warn = el("div", "details-warning");
            warn.textContent = "One or more images aren't available on this host. Place them under " +
                image_base + ", attach a local file in Settings → Storage, or fix the url in the profile.";
            details.insertBefore(warn, grid);
        }
    }

    // ---- actions ----

    async function start(machine)
    {
        if(!machine) return;
        let local;
        try { local = await restore_local_files(machine); }
        catch(error) { toast("Could not restore this VM’s saved storage: " + error.message, "error"); return; }
        const state = machine_state(machine);
        // local-* is a browser-storage key, never a fetchable site URL.
        // Starting with a missing local image causes the guest to request a
        // fake URL and hang at "Loading image" (usually HTTP 404).
        for(const item of media_of(machine))
        {
            if(is_local_media_url(item.url) && !local[item.type])
            {
                toast("Missing local " + media_label(item.type) + " for " + machine.raw["name"] +
                    ". Reattach it in Settings → Storage; the VM was not started.", "error");
                return;
            }
        }
        if(state === "missing")
        {
            toast("One or more remote images are unavailable. Fix the image URL or attach the correct local file before starting.", "error");
            return;
        }
        const mem = memory_mb(machine.raw);
        if(mem > MAX_LOW_MEMORY_MB && !has_mem64)
        {
            toast(`${mem} MiB of RAM need WebAssembly memory64 + multi-memory (e.g. Chrome 133+). ` +
                `Lower the memory to ${MAX_LOW_MEMORY_MB} MiB in Settings.`, "error");
            return;
        }

        const profile = normalize_profile(machine.raw, image_base);
        for(const type of Object.keys(local))
        {
            const image = local[type] && local[type].get && local[type].set && local[type].load ? local[type] : { buffer: local[type] };
            switch(type)
            {
                case "cdrom": profile.cdrom = image; break;
                case "hda": profile.hda = image; break;
                case "hdb": profile.hdb = image; break;
                case "fda": profile.fda = image; break;
                case "fdb": profile.fdb = image; break;
                case "bzimage": profile.bzimage = image; break;
                case "initrd": profile.initrd = image; break;
                case "multiboot": profile.multiboot = image; break;
                case "state": profile.state = image; break;
            }
        }

        // Never pass a browser-local placeholder URL through to v86. If the
        // IndexedDB restore did not provide its actual file/buffer, stop here.
        for(const type of ["cdrom", "hda", "hdb", "fda", "fdb"])
        {
            const image = profile[type];
            if(image && is_local_media_url(image.url))
            {
                toast("Saved local " + media_label(type) + " was not restored from browser storage. Reopen the VM's storage settings and reattach it; no remote placeholder will be downloaded.", "error");
                return;
            }
        }

        for(const dialog of document.querySelectorAll("dialog[open]"))
        {
            dialog.close();
        }
        $("manager").classList.add("booting");
        options.start(profile, false);
    }

    function export_machine(machine)
    {
        const text = JSON.stringify(machine.raw, null, 4) + "\n";
        download(new Blob([text], { type: "application/json" }), machine.id + ".json");
    }

    function remove_machine(machine)
    {
        if(!machine) return;
        const scope = machine.source === "served" ?
            "This hides the built-in entry on this browser only. Its shared profile and disk files are kept." :
            "This removes the saved profile from this browser. Its stored disk files are kept separately.";
        if(!window.confirm("Remove " + JSON.stringify(machine.raw["name"]) + "?\n\n" + scope)) return;
        if(machine.source === "served")
        {
            const hidden = new Set(read_hidden_served());
            hidden.add(machine.id);
            try
            {
                write_hidden_served(Array.from(hidden));
                const overrides = load_overrides();
                delete overrides[machine.id];
                save_overrides(overrides);
            }
            catch(error) { toast("Could not hide this computer: " + error.message, "error"); return; }
        }
        else
        {
            save_imported(load_imported().filter(p => p["id"] !== machine.id));
            local_files.delete(machine.id);
        }
        selected = null;
        toast("Removed " + machine.raw["name"]);
        refresh(false);
    }
    /**
     * Add profiles (already validated) to the imported list
     * @param {!Array<!Object>} profiles
     */
    function import_profiles(profiles)
    {
        const imported = load_imported();
        const served_ids = new Set(catalogue.map(p => p["id"]));
        let last_id = null;
        const messages = [];
        for(const original of profiles)
        {
            const p = clone(original);
            if(served_ids.has(p["id"]))
            {
                const original_id = p["id"];
                let n = 2;
                while(served_ids.has(`${p["id"]}-${n}`) || imported.some(q => q["id"] === `${p["id"]}-${n}`)) n++;
                p["id"] = `${p["id"]}-${n}`;
                // Template storage was created under the original ID. Keep the
                // IndexedDB references and in-memory files attached after renaming.
                move_local_media_identity(original_id, p["id"]);
            }
            const existing = imported.findIndex(q => q["id"] === p["id"]);
            if(existing >= 0)
            {
                imported[existing] = p;
                messages.push(`Updated ${p["name"]}`);
            }
            else
            {
                imported.push(p);
                messages.push(`Saved ${p["name"]}`);
            }
            last_id = p["id"];
        }
        // save_imported now throws if localStorage rejects the write or cannot
        // read back the exact profile list. Do not update the UI as if it worked.
        save_imported(imported);
        for(const message of messages) toast(message, "ok");
        machines = rebuild(catalogue);
        selected = machines.find(m => m.id === last_id) || selected;
        render_list();
        render_details();
        probe_all();
    }

    /**
     * Parse text that is a profile, an array of profiles or a { profiles: [...] } bundle
     * @param {string} text
     * @param {string} source
     * @return {!Array<!Object>}
     */
    function profiles_from_text(text, source)
    {
        let data;
        try
        {
            data = JSON.parse(text);
        }
        catch(e)
        {
            throw new Error(`${source}: invalid JSON (${e.message})`);
        }
        const items = Array.isArray(data) ? data :
            data && Array.isArray(data["profiles"]) && typeof data["profiles"][0] === "object" ? data["profiles"] :
            [data];
        return items.map((item, i) =>
        {
            try
            {
                return parse_profile_text(JSON.stringify(item));
            }
            catch(e)
            {
                throw new Error(`${source}${items.length > 1 ? " #" + (i + 1) : ""}: ${e.message}`);
            }
        });
    }

    async function import_files(files)
    {
        const profiles = [];
        const errors = [];
        for(const file of files)
        {
            try
            {
                if(file.size > 1024 * 1024) throw new Error(`${file.name}: too large for a machine profile`);
                profiles.push(...profiles_from_text(await file.text(), file.name));
            }
            catch(e)
            {
                errors.push(e.message);
            }
        }
        if(profiles.length) import_profiles(profiles);
        return errors;
    }

    // ---- import dialog ----

    function open_import()
    {
        $("import_error").textContent = "";
        $("import_paste").value = "";
        show_import_tab("file");
        $("import_dialog").showModal();
    }

    function show_import_tab(name)
    {
        for(const tab of document.querySelectorAll("#import_dialog [data-tab]"))
        {
            tab.classList.toggle("active", tab.dataset["tab"] === name);
        }
        for(const pane of document.querySelectorAll("#import_dialog [data-pane]"))
        {
            pane.hidden = pane.dataset["pane"] !== name;
        }
    }

    function import_finished(errors)
    {
        if(errors.length)
        {
            $("import_error").textContent = errors.join("\n");
        }
        else
        {
            $("import_dialog").close();
        }
    }

    for(const tab of document.querySelectorAll("#import_dialog [data-tab]"))
    {
        tab.onclick = () => show_import_tab(tab.dataset["tab"]);
    }

    $("import_file").onchange = async function()
    {
        const files = Array.from($("import_file").files);
        $("import_file").value = "";
        import_finished(await import_files(files));
    };

    $("import_url_go").onclick = async function()
    {
        const url = $("import_url").value.trim();
        if(!url) return;
        $("import_error").textContent = "fetching...";
        try
        {
            const response = await fetch(new URL(url, location.href).href);
            if(!response.ok) throw new Error("HTTP " + response.status);
            const profiles = profiles_from_text(await response.text(), file_name_of(url));
            for(const p of profiles)
            {
                // images given relative to the profile are relative to where it came from
                if(!p["image_base"]) p["image_base"] = new URL(".", new URL(url, location.href)).href;
            }
            import_profiles(profiles);
            import_finished([]);
        }
        catch(e)
        {
            import_finished([`${url}: ${e.message}`]);
        }
    };

    $("import_paste_go").onclick = function()
    {
        try
        {
            import_profiles(profiles_from_text($("import_paste").value, "pasted text"));
            import_finished([]);
        }
        catch(e)
        {
            import_finished([e.message]);
        }
    };

    $("import_template").onclick = function()
    {
        $("import_paste").value = JSON.stringify(TEMPLATE, null, 4);
    };

    $("import_cancel").onclick = () => $("import_dialog").close();

    // ---- drag and drop ----

    let drag_depth = 0;
    const is_file_drag = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");

    document.addEventListener("dragenter", e =>
    {
        if(!is_file_drag(e) || $("manager").offsetParent === null) return;
        drag_depth++;
        $("drop_overlay").classList.add("visible");
        e.preventDefault();
    });
    document.addEventListener("dragover", e =>
    {
        if(!is_file_drag(e) || $("manager").offsetParent === null) return;
        e.preventDefault();
    });
    document.addEventListener("dragleave", e =>
    {
        if(!is_file_drag(e)) return;
        drag_depth = Math.max(0, drag_depth - 1);
        if(!drag_depth) $("drop_overlay").classList.remove("visible");
    });
    document.addEventListener("drop", async e =>
    {
        if(!is_file_drag(e) || $("manager").offsetParent === null) return;
        e.preventDefault();
        drag_depth = 0;
        $("drop_overlay").classList.remove("visible");
        const files = Array.from(e.dataTransfer.files);
        const json = files.filter(f => /\.json$/i.test(f.name) || f.type === "application/json");
        const images = files.filter(f => !json.includes(f));
        const errors = await import_files(json);
        for(const error of errors) toast(error, "error");
        if(images.length && selected)
        {
            attach_local_image(selected, images[0]);
        }
    });

    async function extract_iso_from_zip(file)
    {
        // Read the ZIP directory only, then stream the ISO member. Avoid
        // loading the whole compressed archive into one ArrayBuffer.
        const tail_start = Math.max(0, file.size - 65557);
        const tail = new DataView(await file.slice(tail_start).arrayBuffer());
        let eocd = -1;
        for(let i = tail.byteLength - 22; i >= 0; i--)
        {
            if(tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if(eocd < 0) throw new Error("ZIP directory not found.");
        const entries = tail.getUint16(eocd + 10, true);
        const directory_size = tail.getUint32(eocd + 12, true);
        const directory_offset = tail.getUint32(eocd + 16, true);
        if(directory_offset + directory_size > file.size) throw new Error("ZIP directory is outside the file.");
        const directory = new DataView(await file.slice(directory_offset, directory_offset + directory_size).arrayBuffer());
        let pos = 0;
        let selected = null;
        for(let i = 0; i < entries; i++)
        {
            if(directory.getUint32(pos, true) !== 0x02014b50) throw new Error("Invalid ZIP directory entry.");
            const method = directory.getUint16(pos + 10, true);
            const compressed_size = directory.getUint32(pos + 20, true);
            const uncompressed_size = directory.getUint32(pos + 24, true);
            const name_len = directory.getUint16(pos + 28, true);
            const extra_len = directory.getUint16(pos + 30, true);
            const comment_len = directory.getUint16(pos + 32, true);
            const local_offset = directory.getUint32(pos + 42, true);
            const name = new TextDecoder().decode(new Uint8Array(directory.buffer, directory.byteOffset + pos + 46, name_len));
            if(/\\.iso$/i.test(name))
            {
                if(selected) throw new Error("ZIP contains more than one ISO; select the intended ISO directly.");
                selected = { method, compressed_size, uncompressed_size, local_offset, name };
            }
            pos += 46 + name_len + extra_len + comment_len;
        }
        if(!selected) throw new Error("No .iso file found inside the ZIP.");
        const local_header = new DataView(await file.slice(selected.local_offset, selected.local_offset + 30).arrayBuffer());
        if(local_header.getUint32(0, true) !== 0x04034b50) throw new Error("Invalid ZIP local-file header.");
        const start = selected.local_offset + 30 + local_header.getUint16(26, true) + local_header.getUint16(28, true);
        const compressed = file.slice(start, start + selected.compressed_size);
        let blob;
        if(selected.method === 0) blob = compressed;
        else if(selected.method === 8)
        {
            const DecompressionStreamClass = window["DecompressionStream"];
            if(typeof DecompressionStreamClass !== "function") throw new Error("This browser cannot decompress ZIP here. Extract the ISO first and select the .iso file.");
            try { blob = await new Response(compressed.stream().pipeThrough(new DecompressionStreamClass("deflate-raw"))).blob(); }
            catch(error) { throw new Error("ZIP decompression failed in this browser. Extract the ISO first and select the .iso file."); }
        }
        else throw new Error("Unsupported ZIP compression method. Extract the ISO first and select the .iso file.");
        if(blob.size !== selected.uncompressed_size) throw new Error("Extracted ISO size does not match the ZIP directory.");
        return new File([blob], file_name_of(selected.name), { type: "application/x-iso9660-image" });
    }

    function guess_media_type(machine, file)
    {
        const name = file.name.toLowerCase();
        if(/\.iso$/.test(name)) return "cdrom";
        if(/\.(img|ima|flp)$/.test(name) && file.size <= 2949120) return "fda";
        if(/vmlinuz|bzimage/.test(name)) return "bzimage";
        if(/initrd|initramfs/.test(name)) return "initrd";
        if(/\.(img|bin|raw|hdd)$/.test(name)) return "hda";
        return machine.raw["media"]["cdrom"] ? "cdrom" : "hda";
    }

    /**
     * @param {string=} type media type, guessed from the file name if not given
     */
    async function attach_local_image(machine, file, type)
    {
        type = type || guess_media_type(machine, file);
        const local = local_files.get(machine.id) || {};
        local[type] = file;
        local_files.set(machine.id, local);
        if(type === "cdrom" || type === "fda" || type === "fdb")
        {
            try
            {
                const refs = read_local_media_refs();
                refs[machine.id] = refs[machine.id] || {};
                refs[machine.id][type] = { mediaId: (await media_library.put(file, "installer-media")).id };
                write_local_media_refs(refs);
                toast(file.name + " saved for " + machine.raw["name"] + " as " + media_label(type), "ok");
            }
            catch(error)
            {
                toast("Could not save " + file.name + ": " + error.message, "error");
            }
        }
        else
        {
            toast(file.name + " attached as " + media_label(type) + " for this session. Imported hard-disk images are not yet write-through persistent.", "info");
        }
        render_list();
        render_details();
    }

    // ---- settings dialog ----

    let editing = null;
    let working = null;
    let settings_tab = "general";

    function form_from_working()
    {
        const p = working;
        const m = p["machine"] || {};
        const media = p["media"] || {};
        $("set_name").value = str(p["name"]);
        $("set_id").textContent = p["id"];
        $("set_description").value = str(p["description"]);
        $("set_memory").value = memory_mb(p);
        $("set_memory_range").value = Math.min(16384, memory_mb(p));
        $("set_acpi").checked = !!m["acpi"];
        const order = parse_boot_order(m["boot_order"]).toString(16);
        $("set_boot_order").value = Array.from($("set_boot_order").options).some(o => o.value === order) ? order : "0";
        $("set_vram").value = m["vram_mb"] || 8;
        $("set_virtio_gpu").checked = !!m["virtio_gpu"];
        $("set_floppy").checked = m["floppy_drives"] !== false;
        const cdrom = media["cdrom"];
        $("set_cdrom_url").value = typeof cdrom === "string" ? cdrom : cdrom ? str(cdrom["url"]) : "";
        $("set_cmdline").value = str(p["cmdline"]);
        $("set_nic").value = m["net_device_type"] || "ne2k";
        $("set_relay_default").checked = m["relay_url"] === undefined;
        $("set_relay").value = str(m["relay_url"]);
        $("set_relay").disabled = m["relay_url"] === undefined;
        $("set_mute").checked = !!m["disable_audio"];
        update_memory_hint();
        render_local_files();
    }

    function working_from_form()
    {
        const p = working;
        const m = p["machine"] = p["machine"] || {};
        const media = p["media"] = p["media"] || {};
        p["name"] = $("set_name").value.trim() || p["name"];
        const description = $("set_description").value.trim();
        if(description) p["description"] = description;
        else delete p["description"];
        m["memory_mb"] = Math.max(16, parseInt($("set_memory").value, 10) || 128);
        m["acpi"] = $("set_acpi").checked;
        const order = parseInt($("set_boot_order").value, 16);
        if(order) m["boot_order"] = order;
        else delete m["boot_order"];
        m["vram_mb"] = Math.max(1, parseInt($("set_vram").value, 10) || 8);
        if($("set_virtio_gpu").checked) m["virtio_gpu"] = true;
        else delete m["virtio_gpu"];
        if($("set_floppy").checked) delete m["floppy_drives"];
        else m["floppy_drives"] = false;
        const cdrom_url = $("set_cdrom_url").value.trim();
        if(cdrom_url)
        {
            if(typeof media["cdrom"] === "object" && media["cdrom"])
            {
                if(media["cdrom"]["url"] !== cdrom_url)
                {
                    media["cdrom"] = { "url": cdrom_url };
                }
            }
            else
            {
                media["cdrom"] = cdrom_url;
            }
        }
        else
        {
            delete media["cdrom"];
        }
        const cmdline = $("set_cmdline").value.trim();
        if(cmdline) p["cmdline"] = cmdline;
        else delete p["cmdline"];
        m["net_device_type"] = $("set_nic").value;
        if($("set_relay_default").checked) delete m["relay_url"];
        else m["relay_url"] = $("set_relay").value.trim();
        if($("set_mute").checked) m["disable_audio"] = true;
        else delete m["disable_audio"];
    }

    function update_memory_hint()
    {
        const mem = parseInt($("set_memory").value, 10) || 0;
        const hint = $("set_memory_hint");
        if(mem > MAX_LOW_MEMORY_MB)
        {
            hint.textContent = has_mem64 ? "> 3 GiB: uses the mem64 build" : "> 3 GiB needs wasm memory64, which this browser lacks";
            hint.className = "hint" + (has_mem64 ? "" : " hint-error");
        }
        else
        {
            hint.textContent = "";
        }
    }

    function render_local_files()
    {
        const container = $("set_local_files");
        container.textContent = "";
        const local = local_files.get(editing.id) || {};
        for(const type of Object.keys(local))
        {
            const row = el("div", "local-file");
            row.appendChild(el("span", "", `${media_label(type)}: ${local[type].name} (${format_bytes(local[type].size)})`));
            const detach = el("button", "small", "detach");
            detach.onclick = () =>
            {
                delete local[type];
                render_local_files();
            };
            row.appendChild(detach);
            container.appendChild(row);
        }
    }

    function show_settings_tab(name)
    {
        if(settings_tab === "json" && name !== "json")
        {
            if(!apply_json()) return;
            form_from_working();
        }
        if(name === "json" && settings_tab !== "json")
        {
            working_from_form();
            $("set_json").value = JSON.stringify(working, null, 4);
        }
        settings_tab = name;
        for(const tab of document.querySelectorAll("#settings_dialog [data-tab]"))
        {
            tab.classList.toggle("active", tab.dataset["tab"] === name);
        }
        for(const pane of document.querySelectorAll("#settings_dialog [data-pane]"))
        {
            pane.hidden = pane.dataset["pane"] !== name;
        }
        $("set_error").textContent = "";
    }

    function apply_json()
    {
        try
        {
            const p = parse_profile_text($("set_json").value);
            if(p["id"] !== editing.id)
            {
                throw new Error("the id can't be changed here (export, edit and import instead)");
            }
            working = p;
            return true;
        }
        catch(e)
        {
            $("set_error").textContent = e.message;
            return false;
        }
    }

    function open_settings(machine)
    {
        if(!machine) return;
        editing = machine;
        working = clone(machine.raw);
        settings_tab = "general";
        $("settings_title").textContent = "Edit VM — " + machine.raw["name"];
        $("set_revert").hidden = !machine.edited;
        form_from_working();
        show_settings_tab("general");
        $("settings_dialog").showModal();
    }

    for(const tab of document.querySelectorAll("#settings_dialog [data-tab]"))
    {
        tab.onclick = () => show_settings_tab(tab.dataset["tab"]);
    }

    $("set_memory").oninput = function()
    {
        $("set_memory_range").value = $("set_memory").value;
        update_memory_hint();
    };
    $("set_memory_range").oninput = function()
    {
        $("set_memory").value = $("set_memory_range").value;
        update_memory_hint();
    };
    $("set_relay_default").onchange = function()
    {
        $("set_relay").disabled = $("set_relay_default").checked;
    };
    for(const preset of document.querySelectorAll("#settings_dialog [data-relay]"))
    {
        preset.onclick = function()
        {
            const value = preset.dataset["relay"];
            $("set_relay_default").checked = false;
            $("set_relay").disabled = false;
            $("set_relay").value = value;
        };
    }
    $("set_local_file").onchange = function()
    {
        const file = $("set_local_file").files[0];
        $("set_local_file").value = "";
        if(file)
        {
            attach_local_image(editing, file, $("set_local_type").value);
            render_local_files();
        }
    };

    $("set_cancel").onclick = () => $("settings_dialog").close();

    $("set_ok").onclick = function()
    {
        if(settings_tab === "json")
        {
            if(!apply_json()) return;
        }
        else
        {
            working_from_form();
        }
        const errors = validate_profile(working);
        if(errors.length)
        {
            $("set_error").textContent = errors.join("\n");
            return;
        }
        if(editing.source === "imported")
        {
            save_imported(load_imported().map(p => p["id"] === editing.id ? working : p));
        }
        else
        {
            const overrides = load_overrides();
            if(JSON.stringify(working) === JSON.stringify(editing.served))
            {
                delete overrides[editing.id];
            }
            else
            {
                overrides[editing.id] = working;
            }
            save_overrides(overrides);
        }
        $("settings_dialog").close();
        refresh(true);
    };

    $("set_revert").onclick = function()
    {
        const overrides = load_overrides();
        delete overrides[editing.id];
        save_overrides(overrides);
        $("settings_dialog").close();
        toast(`Restored the served settings of ${editing.served["name"]}`);
        refresh(true);
    };

    // ---- Checker’s VM template catalogue and creation wizard ----

    let template_dialog = null;

    function unique_template_id(template)
    {
        const base = "checker-" + template.id;
        const used = new Set([...catalogue, ...load_imported()].map(p => p["id"]));
        if(!used.has(base)) return base;
        let n = 2;
        while(used.has(base + "-" + n)) n++;
        return base + "-" + n;
    }

    function open_templates()
    {
        if(!template_dialog)
        {
            template_dialog = el("dialog", "win");
            template_dialog.setAttribute("aria-label", "Checker’s VM templates");

            const title = el("div", "win-title", "Checker’s VM · Create a computer");
            const body = el("div", "win-body");
            const intro = el("p", "", "Choose an operating system, then attach its installer ISO or floppy image. The VM profile will be added to this browser’s machine list. Template settings are starting suggestions, not certified compatibility claims.");
            const picker_label = el("label", "field");
            picker_label.appendChild(el("span", "", "Operating system"));
            const picker = el("select");
            picker.id = "checker_vm_template_picker";
            for(const template of CHECKER_VM_TEMPLATES)
            {
                const option = el("option", "", template.name);
                option.value = template.id;
                picker.appendChild(option);
            }
            picker_label.appendChild(picker);

            const arch_label = el("label", "field");
            arch_label.appendChild(el("span", "", "Architecture"));
            const arch_picker = el("select");
            arch_picker.id = "checker_vm_template_arch";
            arch_label.appendChild(arch_picker);

            const preview = el("section", "detail-box");
            preview.id = "checker_vm_template_preview";

            const media_heading = el("h3", "detail-head", "Installation media");
            const iso_label = el("label", "field");
            iso_label.appendChild(el("span", "", "ISO image (optional if using a floppy)"));
            const iso_input = el("input");
            iso_input.type = "file";
            iso_input.accept = ".iso,.zip,application/x-iso9660-image,application/zip";
            iso_label.appendChild(iso_input);

            const floppy_label = el("label", "field");
            floppy_label.appendChild(el("span", "", "First floppy image (optional)"));
            const floppy_input = el("input");
            floppy_input.type = "file";
            floppy_input.accept = ".img,.ima,.flp,application/octet-stream";
            floppy_label.appendChild(floppy_input);

            const second_floppy_label = el("label", "field");
            second_floppy_label.appendChild(el("span", "", "Second floppy image (optional)"));
            const second_floppy_input = el("input");
            second_floppy_input.type = "file";
            second_floppy_input.accept = ".img,.ima,.flp,application/octet-stream";
            second_floppy_label.appendChild(second_floppy_input);

            const disk_label = el("label", "field");
            disk_label.appendChild(el("span", "", "Primary virtual hard drive (GiB)"));
            const disk_input = el("input");
            disk_input.type = "number";
            disk_input.min = "0.25";
            disk_input.max = "128";
            disk_input.step = "0.25";
            disk_label.appendChild(disk_input);

            const second_disk_label = el("label", "field");
            second_disk_label.appendChild(el("span", "", "Optional second virtual hard drive (GiB)"));
            const second_disk_input = el("input");
            second_disk_input.type = "number";
            second_disk_input.min = "0.25";
            second_disk_input.max = "128";
            second_disk_input.step = "0.25";
            second_disk_input.placeholder = "Leave blank to skip";
            second_disk_label.appendChild(second_disk_input);

            const status = el("p", "hint", "Choose at least one installer image. Installer media and the virtual hard drive will be saved in this browser’s IndexedDB storage.");
            const warning = el("p", "hint", "Virtual disks are sparse: the selected capacity does not reserve that amount of browser storage immediately. Browser data can still be cleared or evicted; export/backup support is not included yet.");

            function render_template_preview()
            {
                const template = CHECKER_VM_TEMPLATES.find(item => item.id === picker.value) || CHECKER_VM_TEMPLATES[0];
                disk_input.value = String(template.suggestedDiskGiB);
                second_disk_input.value = "";
                preview.textContent = "";
                const heading = el("h3", "detail-head", template.name);
                preview.appendChild(heading);
                const rows = el("dl", "detail-rows");
                const values = [
                    ["Suggested RAM", template.suggestedMemoryMiB + " MiB"],
                    ["Suggested disk target", template.suggestedDiskGiB + " GiB (not created yet)"],
                    ["Media accepted", template.media.join(" or ")],
                    ["Template status", template.status],
                ];
                if(template.storageProfile) values.push(["Storage profile", template.storageProfile]);
                if(template.notes) values.push(["Notes", template.notes]);
                for(const [key, value] of values)
                {
                    rows.appendChild(el("dt", "", key));
                    rows.appendChild(el("dd", "", value));
                }

                arch_picker.textContent = "";
                for(const arch of template.architectures)
                {
                    const option = el("option", "", arch);
                    option.value = arch;
                    arch_picker.appendChild(option);
                }
                arch_label.hidden = template.architectures.length < 2;
                preview.appendChild(rows);
            }
            picker.onchange = render_template_preview;
            render_template_preview();

            const buttons = el("div", "win-buttons");
            const close = el("button", "ghost", "Cancel");
            close.type = "button";
            close.onclick = () => template_dialog.close();
            const create = el("button", "", "Create VM");
            create.type = "button";
            create.onclick = async function()
            {
                const template = CHECKER_VM_TEMPLATES.find(item => item.id === picker.value);
                if(!template) return;
                let iso = iso_input.files && iso_input.files[0];
                const floppy = floppy_input.files && floppy_input.files[0];
                const second_floppy = second_floppy_input.files && second_floppy_input.files[0];
                if(!iso && !floppy && !second_floppy)
                {
                    status.textContent = "Select an ISO or floppy image before creating the VM.";
                    status.className = "hint hint-error";
                    return;
                }
                if(iso && !/\.(iso|zip)$/i.test(iso.name))
                {
                    status.textContent = "Select an ISO, or a ZIP archive containing exactly one ISO.";
                    status.className = "hint hint-error";
                    return;
                }
                if(template.id === "windows-95" && !floppy && !second_floppy)
                {
                    status.textContent = "This Windows 95B CD is not bootable by itself. Attach a compatible boot floppy image as well as the CD.";
                    status.className = "hint hint-error";
                    return;
                }
                if(iso && /\.zip$/i.test(iso.name))
                {
                    status.textContent = "Extracting the ISO from the ZIP in this browser…";
                    status.className = "hint";
                    try { iso = await extract_iso_from_zip(iso); }
                    catch(error)
                    {
                        status.textContent = "Could not use ZIP: " + error.message;
                        status.className = "hint hint-error";
                        return;
                    }
                }
                for(const floppy_file of [floppy, second_floppy])
                {
                    if(floppy_file && (!/\.(img|ima|flp)$/i.test(floppy_file.name) || floppy_file.size > 2949120))
                    {
                        status.textContent = "Each floppy image must be .img, .ima or .flp and no larger than 2.88 MiB.";
                        status.className = "hint hint-error";
                        return;
                    }
                }

                const id = unique_template_id(template);
                const architecture = arch_picker.value || template.architectures[0];
                const disk_size = Number(disk_input.value);
                const second_disk_size = second_disk_input.value.trim() === "" ? null : Number(second_disk_input.value);
                if(!Number.isFinite(disk_size) || disk_size < 0.25 || disk_size > 128)
                {
                    status.textContent = "Primary virtual disk size must be between 0.25 and 128 GiB.";
                    status.className = "hint hint-error";
                    return;
                }
                if(second_disk_size !== null && (!Number.isFinite(second_disk_size) || second_disk_size < 0.25 || second_disk_size > 128))
                {
                    status.textContent = "Second virtual disk size must be between 0.25 and 128 GiB.";
                    status.className = "hint hint-error";
                    return;
                }
                const profile = {
                    schema: PROFILE_SCHEMA,
                    id,
                    name: template.name,
                    os: {
                        family: template.family === "windows" ? "Windows" : template.family,
                        distro: template.name,
                        version: template.name,
                        arch: architecture === "x86-64" ? "x86_64" : "x86",
                        ui: "graphical",
                    },
                    description: "Created from a Checker’s VM template. Compatibility status: untested.",
                    machine: {
                        memory_mb: template.suggestedMemoryMiB,
                        vram_mb: 8,
                        acpi: template.family === "windows",
                        boot_order: (floppy || second_floppy) ? (iso ? "cd,fd,hd" : "fd,cd,hd") : (iso ? "cd,hd" : "hd"),
                        floppy_drives: !!(floppy || second_floppy),
                        net_device_type: "ne2k",
                    },
                    media: {},
                    checkerVM: { storage: "indexeddb-sparse-v1" },
                };
                const local = {};
                if(iso)
                {
                    profile["media"]["cdrom"] = { url: "local-" + id + ".iso", async: true };
                    local.cdrom = iso;
                }
                if(floppy)
                {
                    profile["media"]["fda"] = { url: "local-" + id + ".img" };
                    local.fda = floppy;
                }
                if(second_floppy)
                {
                    profile["media"]["fdb"] = { url: "local-" + id + "-2.img" };
                    local.fdb = second_floppy;
                }
                profile["media"]["hda"] = { url: "local-" + id + "-disk.img", size: disk_size * 1024 * 1024 * 1024, async: true };
                if(second_disk_size !== null)
                {
                    profile["media"]["hdb"] = { url: "local-" + id + "-disk2.img", size: second_disk_size * 1024 * 1024 * 1024, async: true };
                }
                const errors = validate_profile(profile);
                if(errors.length)
                {
                    status.textContent = "Could not create this profile: " + errors.join("; ");
                    status.className = "hint hint-error";
                    return;
                }
                create.disabled = true;
                create.textContent = "Creating…";
                const created_disk_ids = [];
                const created_media_ids = [];
                try
                {
                    const disk = await create_virtual_disk({ name: template.name + " virtual disk", size_gib: disk_size });
                    created_disk_ids.push(disk.id);
                    local.hda = await open_virtual_disk(disk.id);
                    local.hda.onerror = (error, operation) => toast(
                        "Virtual disk " + operation + " failed. Stop this VM before continuing; the disk operation was not confirmed as successful. " +
                        (error && error.message ? error.message : String(error)),
                        "error"
                    );
                    const refs = read_local_media_refs();
                    refs[id] = refs[id] || {};
                    if(iso)
                    {
                        const media = await media_library.put(iso, "installer-iso");
                        created_media_ids.push(media.id);
                        refs[id].cdrom = { mediaId: media.id };
                    }
                    if(floppy)
                    {
                        const media = await media_library.put(floppy, "installer-floppy");
                        created_media_ids.push(media.id);
                        refs[id].fda = { mediaId: media.id };
                    }
                    if(second_floppy)
                    {
                        const media = await media_library.put(second_floppy, "installer-floppy");
                        created_media_ids.push(media.id);
                        refs[id].fdb = { mediaId: media.id };
                    }
                    refs[id].hda = { diskId: disk.id };
                    if(second_disk_size !== null)
                    {
                        const second_disk = await create_virtual_disk({ name: template.name + " second virtual disk", size_gib: second_disk_size });
                        created_disk_ids.push(second_disk.id);
                        local.hdb = await open_virtual_disk(second_disk.id);
                        local.hdb.onerror = local.hda.onerror;
                        refs[id].hdb = { diskId: second_disk.id };
                    }
                    write_local_media_refs(refs);
                    local_files.set(id, local);
                    import_profiles([profile]);
                    template_dialog.close();
                    toast("Created " + template.name + " with " + disk_size + " GiB" + (second_disk_size !== null ? " + " + second_disk_size + " GiB" : "") + " persistent virtual disk" + (second_disk_size !== null ? "s." : "."), "ok");
                }
                catch(error)
                {
                    for(const disk_id of created_disk_ids)
                    {
                        try { await delete_virtual_disk(disk_id); } catch(cleanupError) { console.error("Could not clean up failed template disk", cleanupError); }
                    }
                    for(const media_id of created_media_ids)
                    {
                        try { await media_library.remove(media_id); } catch(cleanupError) { console.error("Could not clean up failed template media", cleanupError); }
                    }
                    const refs = read_local_media_refs();
                    delete refs[id];
                    write_local_media_refs(refs);
                    local_files.delete(id);
                    status.textContent = "Storage creation failed: " + error.message;
                    status.className = "hint hint-error";
                    create.disabled = false;
                    create.textContent = "Create VM";
                }
            };

            body.append(intro, picker_label, arch_label, preview, disk_label, second_disk_label, media_heading, iso_label, floppy_label, second_floppy_label, status, warning);
            buttons.append(close, create);
            template_dialog.append(title, body, buttons);
            document.body.appendChild(template_dialog);
        }
        template_dialog.showModal();
    }

    // ---- manual VM persistence ----

    async function save_manual_machine()
    {
        const button = $("manual_save_vm");
        button.disabled = true;
        button.textContent = "Saving…";
        try
        {
            const id = "manual-" + Date.now().toString(36);
            const selected_files = {};
            const input_ids = {
                cdrom: "cdrom_image", fda: "fda_image", fdb: "fdb_image",
                hda: "hda_image", hdb: "hdb_image", bzimage: "bzimage",
                initrd: "initrd", multiboot: "multiboot_image",
            };
            for(const [type, input_id] of Object.entries(input_ids))
            {
                const input = $(input_id);
                const file = input && input.files && input.files[0];
                if(file) selected_files[type] = file;
            }
            for(const type of ["fda", "fdb", "hda", "hdb"])
            {
                if(selected_files[type]) continue;
                const empty_size = Number($(type + "_empty_size")?.value || 0);
                if(empty_size > 0)
                {
                    const bytes = type === "hda" || type === "hdb" ?
                        Math.max(1, Math.min(512, empty_size)) * 1024 * 1024 : empty_size;
                    const extension = type === "fda" || type === "fdb" ? "img" : "img";
                    selected_files[type] = new File([new Uint8Array(bytes)], "empty-" + type + "." + extension, {
                        type: "application/octet-stream",
                    });
                }
            }
            if(!Object.keys(selected_files).length)
            {
                throw new Error("Attach at least one disk, CD, floppy, or boot image before saving this VM.");
            }

            const first_file = Object.values(selected_files)[0];
            const guessed_name = first_file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
            const name = guessed_name || "Custom VM";
            const profile = {
                schema: PROFILE_SCHEMA,
                id,
                name,
                os: { family: "Other", distro: "Custom", version: "Custom", arch: "x86", ui: "graphical" },
                description: "Custom machine created in Checker’s VM.",
                machine: {
                    memory_mb: Math.max(16, Number($("memory_size").value) || 128),
                    vram_mb: Math.max(1, Number($("vga_memory_size").value) || 8),
                    acpi: $("acpi").checked,
                    net_device_type: $("net_device_type").value || "ne2k",
                    disable_audio: $("disable_audio").checked,
                },
                media: {},
                checkerVM: { storage: "indexeddb-media-v1" },
            };
            const refs = read_local_media_refs();
            refs[id] = {};
            const local = {};
            for(const [type, file] of Object.entries(selected_files))
            {
                const extension = (file.name.match(/\.([a-z0-9]+)$/i) || [null, "img"])[1].toLowerCase();
                const url = "local-" + id + "-" + type + "." + extension;
                profile.media[type] = { url, size: file.size, async: ["cdrom", "hda", "hdb"].includes(type) };
                refs[id][type] = { mediaId: (await media_library.put(file, "manual-" + type)).id };
                local[type] = file;
            }
            const errors = validate_profile(profile);
            if(errors.length) throw new Error(errors.join("; "));
            write_local_media_refs(refs);
            import_profiles([profile]);
            local_files.set(id, local);
            refresh(true);
            $("manual_dialog").close();
            toast("Saved " + name + " to the VM list. Its attached media is stored in this browser.", "ok");
        }
        catch(error)
        {
            toast("Could not save this VM: " + error.message, "error");
        }
        finally
        {
            button.disabled = false;
            button.textContent = "Save to VM List";
        }
    }

    // ---- toolbar and keyboard ----

    $("tb_import").onclick = open_import;
    const template_button = el("button", "tb", "Add VM");
    template_button.type = "button";
    template_button.title = "Add a computer from a ready-made template";
    $("tb_manual").parentNode.insertBefore(template_button, $("tb_manual"));
    template_button.onclick = open_templates;
    const restore_button = el("button", "tb", "Restore built-in VMs");
    restore_button.type = "button";
    restore_button.title = "Show built-in computers that were hidden from this browser";
    restore_button.onclick = () => { write_hidden_served([]); toast("Built-in computers restored", "ok"); refresh(true); };
    template_button.parentNode.insertBefore(restore_button, template_button.nextSibling);
    $("tb_manual").onclick = () => $("manual_dialog").showModal();
    $("manual_cancel").onclick = () => $("manual_dialog").close();
    const manual_save_button = el("button", "ghost", "Save to VM List");
    manual_save_button.id = "manual_save_vm";
    manual_save_button.type = "button";
    manual_save_button.onclick = save_manual_machine;
    $("start_emulation").parentNode.insertBefore(manual_save_button, $("start_emulation"));
    $("tb_start").onclick = () => start(selected);
    $("tb_classic_mac").onclick = open_macintosh_dialog;

    function open_macintosh_dialog()
    {
        const dialog = $("macintosh_dialog");
        const profile_list = $("macintosh_profiles");
        const frame = $("macintosh_frame");
        profile_list.textContent = "";
        frame.hidden = true;
        frame.removeAttribute("src");
        for(const profile of CHECKER_MACINTOSH_PROFILES)
        {
            const card = el("section", "mac-profile-card");
            const heading = el("h3", "", profile.name);
            const detail = el("p", "mac-profile-meta",
                profile.architecture.toUpperCase() + " · " + profile.engine);
            const status = profile.id === "mac-system-7" ? "Classic 68k test available" :
                profile.engine === "intel" ? "Experimental · Intel QEMU integration pending" :
                profile.engine === "powerpc64" ? "Experimental · PPC64 build and boot testing pending" :
                profile.engine === "powerpc" ? "Experimental · PowerPC QEMU build and boot testing pending" :
                "Not yet enabled · profile-specific boot testing pending";
            card.append(heading, detail, el("p", "mac-profile-status", status));
            const launch = el("button", "small", profile.id === "mac-system-7" ? "Open Classic Macintosh" : "Not available yet");
            launch.type = "button";
            launch.disabled = profile.id !== "mac-system-7";
            if(profile.id === "mac-system-7")
            {
                launch.onclick = () =>
                {
                    profile_list.hidden = true;
                    frame.hidden = false;
                    frame.src = "classic-mac-boot-test.html?embedded=1";
                };
            }
            card.appendChild(launch);
            profile_list.appendChild(card);
        }
        dialog.showModal();
    }

    $("macintosh_close").onclick = () =>
    {
        $("macintosh_dialog").close();
        $("macintosh_frame").removeAttribute("src");
        $("macintosh_frame").hidden = true;
        $("macintosh_profiles").hidden = false;
    };
    window.addEventListener("message", event =>
    {
        if(event.origin !== location.origin || !event.data || event.data.type !== "checkers-vm-close-macintosh") return;
        $("macintosh_close").click();
    });
    $("tb_settings").onclick = () => open_settings(selected);
    $("tb_export").onclick = () => selected && export_machine(selected);
    $("tb_remove").onclick = () => remove_machine(selected);
    $("mgr_search").oninput = function()
    {
        filter = $("mgr_search").value.trim();
        render_list();
    };

    document.addEventListener("keydown", e =>
    {
        if($("manager").offsetParent === null || document.querySelector("dialog[open]")) return;
        const target = /** @type {Element} */ (e.target);
        if(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
        {
            if(e.key === "Escape") target.blur();
            return;
        }
        const visible = visible_machines();
        const index = visible.indexOf(selected);
        if(e.key === "ArrowDown" || e.key === "j")
        {
            if(visible.length) select(visible[Math.min(visible.length - 1, index + 1)]);
            e.preventDefault();
        }
        else if(e.key === "ArrowUp" || e.key === "k")
        {
            if(visible.length) select(visible[Math.max(0, index - 1)]);
            e.preventDefault();
        }
        else if(e.key === "Enter")
        {
            start(selected);
            e.preventDefault();
        }
        else if(e.key === "/")
        {
            $("mgr_search").focus();
            e.preventDefault();
        }
        else if(e.key === "Delete")
        {
            remove_machine(selected);
        }
        else if(e.key === "i" && (e.ctrlKey || e.metaKey))
        {
            open_import();
            e.preventDefault();
        }
        else if(e.key === "s" && (e.ctrlKey || e.metaKey))
        {
            open_settings(selected);
            e.preventDefault();
        }
    });

    // ---- startup ----

    const clock = $("mgr_clock");
    const tick = () => clock.textContent = new Date().toISOString().slice(11, 19);
    tick();
    setInterval(tick, 1000);

    set_status("Getting your computers ready…");
    render_details();

    return load_catalogue(query_args.get("cdn")).then(result =>
    {
        catalogue = result.profiles;
        image_base = result.image_base;
        for(const error of result.errors)
        {
            toast(error, "error");
        }
        machines = rebuild(catalogue);

        const wanted = query_args.get("profile");
        const machine = wanted && machines.find(m => m.id === wanted);
        if(machine)
        {
            // Link-based startup must use the same IndexedDB restore path as
            // the normal Start button; otherwise local-* media becomes a Pages URL.
            selected = machine;
            start(machine);
            return true;
        }
        if(wanted && wanted !== "custom")
        {
            toast(`Unknown machine "${wanted}"`, "error");
        }

        selected = machines[0] || null;
        render_list();
        render_details();
        probe_all();
        return false;
    });
}

const ASCII_LOGO = String.raw`
        ___    __     _____ __ __
 _   __/ _ \  / /_   / ___// // /
| | / / (_) |/ __ \ / __ \/ // /_
| |/ /\__, // /_/ // /_/ /__  __/
|___//____/ \____/ \____/  /_/
`;

const TEMPLATE = {
    "schema": PROFILE_SCHEMA,
    "id": "my-distro",
    "name": "My Distro 1.0",
    "os": { "family": "Linux", "distro": "mydistro", "version": "1.0", "arch": "x86_64", "ui": "graphical" },
    "description": "A short description shown in the machine details.",
    "homepage": "https://example.org/",
    "machine": {
        "memory_mb": 2048,
        "vram_mb": 16,
        "acpi": true,
        "boot_order": "cd,hd,fd",
        "net_device_type": "ne2k",
    },
    "media": {
        "cdrom": { "url": "my-distro-1.0-amd64.iso", "async": true },
    },
};
