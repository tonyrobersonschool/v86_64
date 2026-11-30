export { CHECKER_VM_TEMPLATES, getTemplate } from "./templates.js";
export { VMRegistry } from "./session-manager.js";
export { MediaLibrary, PersistentDiskBuffer, createVirtualDisk, openVirtualDisk, listVirtualDisks, deleteVirtualDisk } from "./storage-manager.js";
export { installKeyboardBridge, shouldForwardKey } from "./keyboard-bridge.js";
export { recordVMEvent, readVMEvents, clearVMEvents } from "./recovery.js";
