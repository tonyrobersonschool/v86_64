/*
 * Keyboard forwarding helper.
 *
 * Connect this to the existing v86 keyboard API after confirming the exact
 * API signature. Do not add a second global listener if the existing keyboard
 * module already handles these events.
 *
 * The physical Fn key is generally handled by laptop firmware. A webpage can
 * only forward the resulting KeyboardEvent that the browser exposes.
 */
const FORWARDABLE = new Set([
    "F1", "F2", "F3", "F4", "F5", "F6",
    "F7", "F8", "F9", "F10", "F11", "F12",
    "Escape", "Tab", "Enter", "Backspace",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    "Home", "End", "PageUp", "PageDown", "Insert", "Delete",
]);

export function shouldForwardKey(event, vmHasFocus) {
    if (!vmHasFocus || event.defaultPrevented) return false;
    if (event.isComposing) return false;
    return FORWARDABLE.has(event.key);
}

export function installKeyboardBridge({
    target,
    vmHasFocus = () => false,
    sendKeyDown,
    sendKeyUp,
}) {
    if (!target?.addEventListener || typeof sendKeyDown !== "function" ||
        typeof sendKeyUp !== "function") {
        throw new TypeError("A target and key down/up callbacks are required.");
    }

    const down = (event) => {
        if (!shouldForwardKey(event, vmHasFocus())) return;
        // F5 is commonly browser refresh. Prevent default only while VM focused.
        event.preventDefault();
        sendKeyDown(event);
    };
    const up = (event) => {
        if (!shouldForwardKey(event, vmHasFocus())) return;
        event.preventDefault();
        sendKeyUp(event);
    };

    target.addEventListener("keydown", down, true);
    target.addEventListener("keyup", up, true);

    return () => {
        target.removeEventListener("keydown", down, true);
        target.removeEventListener("keyup", up, true);
    };
}
