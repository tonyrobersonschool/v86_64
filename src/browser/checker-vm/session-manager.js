/*
 * VM session registry.
 *
 * This manages application metadata only. It does NOT instantiate v86 or
 * isolate emulator memory/devices. Connect it to the real emulator lifecycle
 * only after that lifecycle supports independent instances.
 */
const STORAGE_KEY = "checkers-vm.sessions.v1";

function make_id() {
    // Closure's bundled Crypto externs may not declare randomUUID yet.
    const crypto = /** @type {*} */ (globalThis.crypto);
    if(crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    return `vm-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class VMRegistry {
    constructor(storage = globalThis.localStorage) {
        this.storage = storage;
        this.sessions = new Map();
        this.load();
    }

    load() {
        try {
            const raw = this.storage?.getItem(STORAGE_KEY);
            /** @type {!Array<*>} */
            const records = /** @type {!Array<*>} */ (raw ? JSON.parse(raw) : []);
            for(const record of records) {
                if(record && typeof record.id === "string") {
                    this.sessions.set(record.id, {
                        ...record,
                        // A browser refresh destroys live JS emulator state.
                        // Never falsely restore a prior "running" status.
                        status: record.status === "running" ? "interrupted" : record.status,
                    });
                }
            }
        } catch(error) {
            console.warn("Checker’s VM: unable to load session metadata", error);
        }
    }

    persist() {
        try {
            this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.list()));
            return true;
        } catch(error) {
            console.error("Checker’s VM: unable to save session metadata", error);
            return false;
        }
    }

    create(config) {
        const record = {
            id: make_id(),
            name: config.name || "New Computer",
            templateId: config.templateId || "custom",
            architecture: config.architecture || "auto",
            memoryMiB: config.memoryMiB ?? null,
            diskGiB: config.diskGiB ?? null,
            status: "stopped",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        };
        this.sessions.set(record.id, record);
        this.persist();
        return { ...record };
    }

    update(id, patch) {
        const current = this.sessions.get(id);
        if(!current) throw new Error(`Unknown VM: ${id}`);
        const next = {
            ...current,
            ...patch,
            id: current.id,
            updated_at: new Date().toISOString(),
        };
        this.sessions.set(id, next);
        this.persist();
        return { ...next };
    }

    remove(id) {
        this.sessions.delete(id);
        this.persist();
    }

    get(id) {
        const record = this.sessions.get(id);
        return record ? { ...record } : null;
    }

    list() {
        return [...this.sessions.values()].map((record) => ({ ...record }));
    }
}
