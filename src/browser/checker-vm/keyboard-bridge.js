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

export function should_forward_key(event, vm_has_focus) {
    if(!vm_has_focus || event.defaultPrevented) return false;
    if(event.isComposing) return false;
    return FORWARDABLE.has(event.key);
}

/** @param {{target: !EventTarget, vm_has_focus: ((function(): boolean)|undefined), send_key_down: !Function, send_key_up: !Function}} options */
export function install_keyboard_bridge({
    target,
    vm_has_focus = () => false,
    send_key_down,
    send_key_up,
}) {
    if(!target?.addEventListener || typeof send_key_down !== "function" ||
        typeof send_key_up !== "function") {
        throw new TypeError("A target and key down/up callbacks are required.");
    }

    const down = (event) => {
        if(!should_forward_key(event, vm_has_focus())) return;
        // F5 is commonly browser refresh. Prevent default only while VM focused.
        event.preventDefault();
        send_key_down(event);
    };
    const up = (event) => {
        if(!should_forward_key(event, vm_has_focus())) return;
        event.preventDefault();
        send_key_up(event);
    };

    target.addEventListener("keydown", down, true);
    target.addEventListener("keyup", up, true);

    return () => {
        target.removeEventListener("keydown", down, true);
        target.removeEventListener("keyup", up, true);
    };
}
