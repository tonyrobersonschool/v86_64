// Resolve browser-local media identifiers before constructing v86.
// A local-* basename is an IndexedDB key, never an HTTP resource.
import { MediaLibrary, open_virtual_disk } from "./checker-vm/index.js";

const LOCAL_MEDIA_KEY = "checkers-vm.local-media.v1";
const MEDIA_TYPES = ["cdrom", "hda", "hdb", "fda", "fdb"];

export function local_media_id(url, type)
{
    if(typeof url !== "string") return null;
    let filename = url;
    try
    {
        const parsed = new URL(url, globalThis.location?.href || "http://localhost/");
        filename = decodeURIComponent(parsed.pathname.slice(parsed.pathname.lastIndexOf("/") + 1));
    }
    catch(e)
    {
        filename = url.split(/[?#]/, 1)[0].split("/").pop();
    }
    if(!/^local-[^/?#]+$/i.test(filename)) return null;

    let id = filename.replace(/^local-/i, "");
    if(type === "hda" || type === "hdb")
    {
        id = id.replace(/-disk\.(?:img|ima|raw)$/i, "");
    }
    else
    {
        id = id.replace(/\.[^.]+$/, "");
    }
    return id || null;
}

export function assert_no_local_media_urls(settings)
{
    for(const type of MEDIA_TYPES)
    {
        const image = settings[type];
        if(image && typeof image.url === "string" && local_media_id(image.url, type))
        {
            throw new Error("Local " + type + " media was not restored from browser storage: " + image.url);
        }
    }
}

export async function restore_local_media(settings)
{
    const has_local_media = MEDIA_TYPES.some(type =>
        settings[type] && typeof settings[type].url === "string" && local_media_id(settings[type].url, type));
    if(!has_local_media) return settings;

    let refs = {};
    try
    {
        refs = JSON.parse(globalThis.localStorage?.getItem(LOCAL_MEDIA_KEY) || "{}");
    }
    catch(e)
    {
        throw new Error("Saved local media references could not be read from this browser.");
    }

    const library = new MediaLibrary();
    for(const type of MEDIA_TYPES)
    {
        const image = settings[type];
        if(!image || typeof image.url !== "string") continue;
        const id = local_media_id(image.url, type);
        if(!id) continue;

        const ref = refs[id]?.[type];
        if(type === "hda" || type === "hdb")
        {
            if(!ref?.diskId)
                throw new Error("The saved " + type.toUpperCase() + " disk for VM '" + id + "' is not registered in browser storage. The VM was stopped safely; no placeholder URL was requested.");
            settings[type] = await open_virtual_disk(ref.diskId);
        }
        else
        {
            if(!ref?.mediaId)
                throw new Error("The saved " + type.toUpperCase() + " image for VM '" + id + "' is not registered in browser storage. Reattach the original file in VM storage settings.");
            const record = await library.get(ref.mediaId);
            if(!record?.blob)
                throw new Error("The saved " + type.toUpperCase() + " file for VM '" + id + "' is missing from browser storage. Reattach the original file.");
            settings[type] = { buffer: new File([record.blob], record.name, { type: record.type }) };
        }
    }
    assert_no_local_media_urls(settings);
    return settings;
}
