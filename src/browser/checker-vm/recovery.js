/*
 * Recovery metadata and diagnostics.
 *
 * This records app-level state only. It cannot restore CPU/RAM/device state.
 * After refresh, a formerly running VM is marked interrupted by session-manager.
 */
const KEY = "checkers-vm.recovery.v1";

export function recordVMEvent(vmId, type, details = {}) {
    try {
        const previous = JSON.parse(localStorage.getItem(KEY) || "[]");
        previous.push({
            vmId,
            type,
            details,
            at: new Date().toISOString(),
        });
        localStorage.setItem(KEY, JSON.stringify(previous.slice(-300)));
    } catch (error) {
        console.warn("Checker’s VM: diagnostic event could not be saved", error);
    }
}

export function readVMEvents(vmId) {
    try {
        const events = JSON.parse(localStorage.getItem(KEY) || "[]");
        return vmId ? events.filter((event) => event.vmId === vmId) : events;
    } catch {
        return [];
    }
}

export function clearVMEvents(vmId) {
    try {
        const events = readVMEvents().filter((event) => event.vmId !== vmId);
        localStorage.setItem(KEY, JSON.stringify(events));
    } catch (error) {
        console.warn("Checker’s VM: unable to clear diagnostics", error);
    }
}
