/*
 * Checker’s VM persistent browser storage.
 *
 * Media blobs are stored in IndexedDB. Virtual disks are sparse, chunked
 * IndexedDB block devices: absent chunks read as zeroes, and guest writes
 * are committed to IndexedDB before the write callback completes.
 *
 * This is browser-local storage, not cloud backup. Browser storage can still
 * be evicted or cleared by the user or browser.
 */
const DB_NAME = "checkers-vm-storage";
const DB_VERSION = 2;
const MEDIA_STORE = "media";
const DISK_STORE = "disks";
const CHUNK_STORE = "diskChunks";
const CHUNK_SIZE = 1024 * 1024;
const MIN_BLOCK_SIZE = 256;
// Keep browser memory bounded while the guest scans or reads large virtual disks.
const MAX_CACHED_CHUNKS = 32;

function request_to_promise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    });
}

function transaction_done(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Storage transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
    });
}

function make_id(prefix) {
    return globalThis.crypto?.randomUUID?.() || prefix + "-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

let database_promise;

function open_database() {
    if(database_promise) return database_promise;
    database_promise = new Promise((resolve, reject) => {
        if(!globalThis.indexedDB) {
            reject(new Error("IndexedDB is unavailable in this browser."));
            return;
        }
        const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if(!db.objectStoreNames.contains(MEDIA_STORE)) {
                const store = db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
                store.createIndex("kind", "kind", { unique: false });
                store.createIndex("name", "name", { unique: false });
            }
            if(!db.objectStoreNames.contains(DISK_STORE)) {
                db.createObjectStore(DISK_STORE, { keyPath: "id" });
            }
            if(!db.objectStoreNames.contains(CHUNK_STORE)) {
                const store = db.createObjectStore(CHUNK_STORE, { keyPath: "key" });
                store.createIndex("diskId", "diskId", { unique: false });
            }
        };
        request.onsuccess = () => {
            request.result.onversionchange = () => request.result.close();
            resolve(request.result);
        };
        request.onerror = () => {
            database_promise = null;
            reject(request.error || new Error("Could not open VM storage."));
        };
    });
    return database_promise;
}

export class MediaLibrary {
    async put(file, kind = "media") {
        if(!(file instanceof Blob)) throw new TypeError("Expected a File or Blob.");
        const db = await open_database();
        const record = {
            id: make_id("media"),
            name: file.name || "Imported media",
            kind,
            type: file.type || "application/octet-stream",
            size: file.size,
            updatedAt: new Date().toISOString(),
            blob: file,
        };
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        tx.objectStore(MEDIA_STORE).put(record);
        await transaction_done(tx);
        const { blob, ...metadata } = record;
        return metadata;
    }

    async get(id) {
        const db = await open_database();
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const record = await request_to_promise(tx.objectStore(MEDIA_STORE).get(id));
        return record || null;
    }

    async list(kind) {
        const db = await open_database();
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const records = await request_to_promise(tx.objectStore(MEDIA_STORE).getAll());
        return records.filter(record => !kind || record.kind === kind)
            .map(({ blob, ...metadata }) => metadata);
    }

    async remove(id) {
        const db = await open_database();
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        tx.objectStore(MEDIA_STORE).delete(id);
        await transaction_done(tx);
    }
}

/**
 * Sparse virtual disk store. It implements the get/set/load contract consumed
 * by v86's IDE block devices. Reads and writes are sector-buffer operations;
 * writes are persisted in IndexedDB before their callback is called.
 */
export class PersistentDiskBuffer {
    constructor(id) {
        this.id = id;
        this.byteLength = 0;
        this.onload = undefined;
        this.onprogress = undefined;
        this.cache = new Map();
        this.write_queue = Promise.resolve();
        this.metadata = null;
        this.onerror = undefined;
        this.last_io_error = null;
        this.failed_error = null;
    }

    async load() {
        const db = await open_database();
        const tx = db.transaction(DISK_STORE, "readonly");
        const metadata = await request_to_promise(tx.objectStore(DISK_STORE).get(this.id));
        if(!metadata) throw new Error("Virtual disk not found: " + this.id);
        this.metadata = metadata;
        this.byteLength = Number(metadata.byteLength ?? metadata.byte_length);
        if(!Number.isSafeInteger(this.byteLength) || this.byteLength <= 0) {
            throw new Error("Virtual disk metadata has no valid capacity.");
        }
        this.onload?.({ buffer: undefined });
    }

    report_io_error(operation, error) {
        this.last_io_error = { operation, message: error && error.message ? error.message : String(error), time: Date.now() };
        this.failed_error = error instanceof Error ? error : new Error(this.last_io_error.message);
        console.error("Checker’s VM disk " + operation + " failed", error);
        try { this.onerror?.(error, operation); }
        catch(handlerError) { console.error("Checker’s VM disk error handler failed", handlerError); }
    }

    cacheChunk(index, bytes) {
        // Refresh insertion order so frequently used chunks behave like an LRU cache.
        this.cache.delete(index);
        this.cache.set(index, bytes);
        while(this.cache.size > MAX_CACHED_CHUNKS) {
            this.cache.delete(this.cache.keys().next().value);
        }
        return bytes;
    }

    async readChunk(index) {
        if(this.cache.has(index)) {
            const cached = this.cache.get(index);
            this.cache.delete(index);
            this.cache.set(index, cached);
            return cached;
        }
        const db = await open_database();
        const tx = db.transaction(CHUNK_STORE, "readonly");
        const record = await request_to_promise(tx.objectStore(CHUNK_STORE).get(this.id + ":" + index));
        const bytes = record ? new Uint8Array(record.data) : new Uint8Array(CHUNK_SIZE);
        return this.cacheChunk(index, bytes);
    }

    get(start, len, callback) {
        if(!Number.isSafeInteger(start) || !Number.isSafeInteger(len) ||
            start < 0 || len <= 0 || start + len > this.byteLength ||
            start % MIN_BLOCK_SIZE || len % MIN_BLOCK_SIZE) {
            throw new RangeError("Invalid virtual disk read range.");
        }
        this.write_queue.then(async () => {
            if(this.failed_error) throw this.failed_error;
            const first = Math.floor(start / CHUNK_SIZE);
            const last = Math.floor((start + len - 1) / CHUNK_SIZE);
            const indexes = [];
            for(let index = first; index <= last; index++) indexes.push(index);

            // Fetch all cache misses in one readonly transaction instead of
            // opening a separate IndexedDB transaction for every 1 MiB chunk.
            const missing = indexes.filter(index => !this.cache.has(index));
            if(missing.length) {
                const db = await open_database();
                const tx = db.transaction(CHUNK_STORE, "readonly");
                const done = transaction_done(tx);
                const store = tx.objectStore(CHUNK_STORE);
                const records = await Promise.all(missing.map(index =>
                    request_to_promise(store.get(this.id + ":" + index))
                ));
                await done;
                records.forEach((record, i) => {
                    const bytes = record ? new Uint8Array(record.data) : new Uint8Array(CHUNK_SIZE);
                    this.cacheChunk(missing[i], bytes);
                });
            }

            const result = new Uint8Array(len);
            let copied = 0;
            while(copied < len) {
                const absolute = start + copied;
                const index = Math.floor(absolute / CHUNK_SIZE);
                const within = absolute % CHUNK_SIZE;
                const chunk = this.cache.get(index);
                const count = Math.min(len - copied, CHUNK_SIZE - within);
                result.set(chunk.subarray(within, within + count), copied);
                copied += count;
            }
            callback(result, null);
        }).catch(error => {
            this.report_io_error("read", error);
            callback(undefined, error);
        });
    }

    set(start, data, callback) {
        if(!(data instanceof Uint8Array) || !Number.isSafeInteger(start) ||
            start < 0 || !data.byteLength || start + data.byteLength > this.byteLength ||
            start % MIN_BLOCK_SIZE || data.byteLength % MIN_BLOCK_SIZE) {
            throw new RangeError("Invalid virtual disk write range.");
        }
        const copy = data.slice();
        const write = this.write_queue.then(async () => {
            if(this.failed_error) throw this.failed_error;
            const db = await open_database();
            const first = Math.floor(start / CHUNK_SIZE);
            const last = Math.floor((start + copy.byteLength - 1) / CHUNK_SIZE);
            const indexes = [];
            for(let index = first; index <= last; index++) indexes.push(index);

            // Read-modify-write every touched chunk in one transaction. This
            // avoids one commit per MiB for large guest writes.
            const tx = db.transaction(CHUNK_STORE, "readwrite");
            const done = transaction_done(tx);
            const store = tx.objectStore(CHUNK_STORE);
            const records = await Promise.all(indexes.map(index =>
                request_to_promise(store.get(this.id + ":" + index))
            ));
            const chunks = records.map((record, i) =>
                record ? new Uint8Array(record.data) : new Uint8Array(CHUNK_SIZE)
            );
            let consumed = 0;
            for(let i = 0; i < indexes.length; i++) {
                const absolute = start + consumed;
                const within = absolute % CHUNK_SIZE;
                const count = Math.min(copy.byteLength - consumed, CHUNK_SIZE - within);
                chunks[i].set(copy.subarray(consumed, consumed + count), within);
                consumed += count;
                store.put({
                    key: this.id + ":" + indexes[i],
                    diskId: this.id,
                    index: indexes[i],
                    data: chunks[i].buffer,
                });
            }
            await done;
            chunks.forEach((chunk, i) => this.cacheChunk(indexes[i], chunk));
            callback?.(null);
        });
        // Complete the device callback with an error instead of leaving the IDE
        // controller waiting forever. A failed disk is fail-closed for this session.
        this.write_queue = write.catch(error => {
            this.report_io_error("write", error);
            callback?.(error);
        });
    }

    get_and_cache(start, len, callback) {
        this.get(start, len, data => callback(data));
    }

    get_from_cache(start, len) {
        if(start < 0 || len <= 0 || start + len > this.byteLength) return undefined;
        const first = Math.floor(start / CHUNK_SIZE);
        const last = Math.floor((start + len - 1) / CHUNK_SIZE);
        if(first !== last || !this.cache.has(first)) return undefined;
        const offset = start % CHUNK_SIZE;
        return this.cache.get(first).subarray(offset, offset + len);
    }

    get_buffer(callback) {
        callback(undefined);
    }

    get_state() {
        // Guest disk sectors are persisted separately; emulator snapshots need
        // only retain the disk identity and geometry.
        return [this.id, this.byteLength];
    }

    set_state(state) {
        if(!state || state[0] !== this.id || state[1] !== this.byteLength) {
            throw new Error("Snapshot virtual disk identity or size does not match.");
        }
    }
}

/** Create a sparse disk. Unwritten sectors return zeroes and use no chunk quota. */
export async function create_virtual_disk({ name = "New Virtual Disk", size_gib = 8 } = {}) {
    if(!Number.isFinite(size_gib) || size_gib < 0.25 || size_gib > 128) {
        throw new RangeError("Virtual disk size must be between 0.25 and 128 GiB.");
    }
    const byte_length = Math.floor(size_gib * 1024 * 1024 * 1024 / MIN_BLOCK_SIZE) * MIN_BLOCK_SIZE;
    if(!Number.isSafeInteger(byte_length)) throw new RangeError("Virtual disk size is not supported.");
    const metadata = {
        id: make_id("disk"),
        name: String(name).slice(0, 100),
        byte_length,
        size_gib,
        sectorSize: 512,
        chunkSize: CHUNK_SIZE,
        sparse: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
    const db = await open_database();
    const tx = db.transaction(DISK_STORE, "readwrite");
    tx.objectStore(DISK_STORE).add(metadata);
    await transaction_done(tx);
    return { ...metadata };
}

export async function open_virtual_disk(id) {
    const disk = new PersistentDiskBuffer(id);
    await disk.load();
    return disk;
}

export async function list_virtual_disks() {
    const db = await open_database();
    const tx = db.transaction(DISK_STORE, "readonly");
    return await request_to_promise(tx.objectStore(DISK_STORE).getAll());
}

export async function delete_virtual_disk(id) {
    const db = await open_database();
    const tx = db.transaction([DISK_STORE, CHUNK_STORE], "readwrite");
    tx.objectStore(DISK_STORE).delete(id);
    const index = tx.objectStore(CHUNK_STORE).index("diskId");
    const request = index.openKeyCursor(globalThis.IDBKeyRange.only(id));
    request.onsuccess = () => {
        const cursor = request.result;
        if(cursor) {
            tx.objectStore(CHUNK_STORE).delete(cursor.primaryKey);
            cursor.continue();
        }
    };
    await transaction_done(tx);
}
