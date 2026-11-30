/*
 * IndexedDB Blob/File library foundation.
 *
 * This stores imported media and disk-image blobs. It is NOT yet a persistent
 * writable v86 disk backend. Guest sector writes must be wired into this
 * storage layer by an emulator-specific block-device adapter.
 */
const DB_NAME = "checkers-vm-storage";
const DB_VERSION = 1;
const STORE = "media";

function requestToPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    });
}

export class MediaLibrary {
    constructor() {
        this.dbPromise = null;
    }

    open() {
        if (this.dbPromise) return this.dbPromise;
        this.dbPromise = new Promise((resolve, reject) => {
            if (!globalThis.indexedDB) {
                reject(new Error("IndexedDB is unavailable in this browser."));
                return;
            }
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE)) {
                    const store = db.createObjectStore(STORE, { keyPath: "id" });
                    store.createIndex("kind", "kind", { unique: false });
                    store.createIndex("name", "name", { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return this.dbPromise;
    }

    async put(file, kind = "media") {
        if (!(file instanceof Blob)) throw new TypeError("Expected a File or Blob.");
        const db = await this.open();
        const record = {
            id: globalThis.crypto?.randomUUID?.() || `media-${Date.now()}-${Math.random()}`,
            name: file.name || "Imported media",
            kind,
            type: file.type || "application/octet-stream",
            size: file.size,
            updatedAt: new Date().toISOString(),
            blob: file,
        };
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(record);
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
        });
        return { ...record, blob: undefined };
    }

    async get(id) {
        const db = await this.open();
        const tx = db.transaction(STORE, "readonly");
        const record = await requestToPromise(tx.objectStore(STORE).get(id));
        return record || null;
    }

    async list(kind) {
        const db = await this.open();
        const tx = db.transaction(STORE, "readonly");
        const records = await requestToPromise(tx.objectStore(STORE).getAll());
        return records
            .filter((record) => !kind || record.kind === kind)
            .map(({ blob, ...metadata }) => metadata);
    }

    async remove(id) {
        const db = await this.open();
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
        });
    }
}
