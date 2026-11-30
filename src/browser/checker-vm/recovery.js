/*
 * Recovery metadata and diagnostics.
 *
 * This records app-level state only. It cannot restore CPU/RAM/device state.
 * After refresh, a formerly running VM is marked interrupted by session-manager.
 */
const KEY = "checkers-vm.recovery.v1";

export function record_vm_event(vm_id, type, details = {}) {
    try {
        const previous = JSON.parse(globalThis.localStorage.getItem(KEY) || "[]");
        previous.push({
            vm_id,
            type,
            details,
            at: new Date().toISOString(),
        });
        globalThis.localStorage.setItem(KEY, JSON.stringify(previous.slice(-300)));
    } catch(error) {
        console.warn("Checker’s VM: diagnostic event could not be saved", error);
    }
}

export function read_vm_events(vm_id = "") {
    try {
        const events = JSON.parse(globalThis.localStorage.getItem(KEY) || "[]");
        return vm_id ? events.filter((event) => event.vm_id === vm_id) : events;
    } catch{
        return [];
    }
}

export function clear_vm_events(vm_id) {
    try {
        const events = read_vm_events("").filter((event) => event.vm_id !== vm_id);
        globalThis.localStorage.setItem(KEY, JSON.stringify(events));
    } catch(error) {
        console.warn("Checker’s VM: unable to clear diagnostics", error);
    }
}
