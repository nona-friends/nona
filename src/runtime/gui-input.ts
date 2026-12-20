import {
    connectSelectionSignals,
    emitPopupShortcuts,
    guiSelection,
    guiSelectionCalls,
    prepareSelectionControl,
    releaseSelectionControl,
    releaseSelectionSnapshot,
} from "./gui-selection.js";
import { RuntimeBuilder, slot } from "./abi.js";
import type { Assembler } from "../backend/machine/context.js";
import { guiDialogs, guiDialogCalls, dialogGuard } from "./gui-dialogs.js";
import { guiSystemCall } from "./gui-abi.js";
import { renderCall as call } from "./gui-render-api.js";
import { guiPointer, guiPointerCalls } from "./gui-pointer.js";
import {
    guiAccessibility,
    guiAccessibilityCalls,
} from "./gui-accessibility.js";
import { buttonContent } from "./gui-composite.js";
import { guiScrolling } from "./gui-scroll.js";
import { guiSecret, guiSecretCalls } from "./gui-secret.js";
import { inspectControl } from "./gui-input-inspect.js";
import {
    GuiControl,
    GuiEvent,
    guiControlSlots,
    windowControl,
} from "./gui-input-records.js";

export {
    GuiChooser,
    GuiControl,
    GuiEvent,
    guiControlSlots,
    guiTextBytes,
    windowControl,
} from "./gui-input-records.js";

const C = GuiControl,
    E = GuiEvent;
// Only synthetic window records use these bytes. Keep modal capture separate
// from scroll drag (C.click, signal IDs 176/184/192) and shortcutHeld at 216.
const windowModalController = 256,
    windowModalSignal = 264;
const mem = (name: string, addend = 0) => ({
    rip: "gui.input." + name,
    addend,
});
const f = (offset: number) => ({ base: "r10" as const, disp: offset });
const narrow = (a: Assembler) => {
    a.shl("rax", 32);
    a.shr("rax", 32);
};
export const guiInputCalls: [string, string, string][] = [
    ...guiDialogCalls,
    ...guiPointerCalls,
    ...guiAccessibilityCalls,
    ...guiSecretCalls,
    ...guiSelectionCalls,
    ...[
        ["gtk_overlay_new", ""],
        ["gtk_overlay_set_child", "pp"],
        ["gtk_overlay_add_overlay", "pp"],
        ["gtk_fixed_new", ""],
        ["gtk_fixed_put", "ppdd"],
        ["gtk_fixed_move", "ppdd"],
        ["gtk_fixed_remove", "pp"],
        ["gtk_scrolled_window_new", ""],
        ["gtk_scrolled_window_set_child", "pp"],
        ["gtk_scrolled_window_get_child", "p"],
        ["gtk_scrolled_window_get_type", ""],
        ["gtk_scrolled_window_set_policy", "ppp"],
        ["gtk_button_new", ""],
        ["gtk_button_set_label", "pp"],
        ["gtk_button_set_child", "pp"],
        ["gtk_box_new", "pp"],
        ["gtk_box_append", "pp"],
        ["gtk_image_new_from_paintable", "p"],
        ["gtk_image_set_pixel_size", "pp"],
        ["gtk_label_new", "p"],
        ["gdk_texture_new_from_file", "pp"],
        ["gtk_entry_new", ""],
        ["gtk_entry_set_max_length", "pp"],
        ["gtk_editable_set_text", "pp"],
        ["gtk_editable_get_text", "p"],
        ["gtk_text_view_new", ""],
        ["gtk_text_view_get_type", ""],
        ["gtk_text_view_get_buffer", "p"],
        ["gtk_text_view_set_editable", "pp"],
        ["gtk_text_view_set_wrap_mode", "pp"],
        ["gtk_text_buffer_get_bounds", "ppp"],
        ["gtk_text_buffer_get_text", "pppp"],
        ["gtk_text_buffer_set_text", "ppp"],
        ["gtk_check_button_new", ""],
        ["gtk_check_button_set_label", "pp"],
        ["gtk_check_button_set_active", "pp"],
        ["gtk_check_button_get_active", "p"],
        ["gtk_widget_set_size_request", "ppp"],
        ["gtk_widget_set_sensitive", "pp"],
        ["gtk_widget_set_visible", "pp"],
        ["gtk_widget_set_hexpand", "pp"],
        ["gtk_widget_set_vexpand", "pp"],
        ["gtk_widget_set_overflow", "pp"],
        ["gtk_widget_grab_focus", "p"],
        ["gtk_widget_activate", "p"],
        ["gtk_widget_add_controller", "pp"],
        ["gtk_widget_set_focusable", "pp"],
        ["gtk_widget_get_style_context", "p"],
        ["gtk_css_provider_new", ""],
        ["gtk_css_provider_load_from_data", "ppp"],
        ["gtk_style_context_add_provider", "ppp"],
        ["gtk_style_context_remove_provider", "pp"],
        ["gtk_widget_insert_after", "ppp"],
        ["gtk_widget_compute_bounds", "ppp"],
        ["gtk_widget_compute_point", "pppp"],
        ["gtk_widget_get_root", "p"],
        ["gtk_widget_get_mapped", "p"],
        ["gtk_widget_is_ancestor", "pp"],
        ["gtk_window_get_child", "p"],
        ["gtk_overlay_get_child", "p"],
        ["gtk_widget_get_parent", "p"],
        ["gtk_widget_get_ancestor", "pp"],
        ["gtk_native_get_surface_transform", "ppp"],
        ["gtk_event_controller_key_new", ""],
        ["gtk_event_controller_scroll_new", "p"],
        ["gtk_event_controller_scroll_get_unit", "p"],
        ["gtk_event_controller_get_current_event", "p"],
        ["gdk_event_get_seat", "p"],
        ["gdk_seat_get_pointer", "p"],
        ["gdk_surface_get_device_position", "ppppp"],
        ["gtk_widget_pick", "pddp"],
        ["gtk_gesture_drag_new", ""],
        ["gtk_event_controller_focus_new", ""],
        ["gtk_gesture_click_new", ""],
        ["gtk_event_controller_set_propagation_phase", "pp"],
        ["gtk_gesture_single_set_button", "pp"],
        ["gtk_gesture_single_get_current_button", "p"],
        ["gtk_event_controller_get_current_event_state", "p"],
        ["gtk_accessible_update_property", "pppp"],
        ["gtk_accessible_reset_relation", "pp"],
    ].map(
        ([name, sig]) =>
            ["libgtk-4.so.1", name!, sig!] as [string, string, string],
    ),
    ["libgobject-2.0.so.0", "g_object_ref_sink", "p"],
    ["libgobject-2.0.so.0", "g_signal_stop_emission_by_name", "pp"],
    ["libglib-2.0.so.0", "g_strdup", "p"],
];

/** Dedicated SysV callback adapters only use volatile registers. All calls to
 * GTK go through the Win64/SysV bank adapter; all frames include shadow space. */
export function guiInput(b: RuntimeBuilder): void {
    for (const [lib, name, sig] of guiInputCalls)
        guiSystemCall(b, lib, name, sig);
    guiPointer(b, C, E);
    guiAccessibility(b);
    b.data(
        "gui.input.controls",
        new Uint8Array(32 * guiControlSlots * C.size),
        ".data",
    );
    b.data("gui.input.windows", new Uint8Array(32 * C.size), ".data");
    b.data("gui.input.shortcuts", new Uint8Array(32 * 32 * 16), ".data");
    b.data("gui.input.queue", new Uint8Array(256 * E.size), ".data");
    b.data("gui.input.indices", new Uint8Array(24), ".data"); // read, write, count
    b.data("gui.input.pending", new Uint8Array(128 * 16), ".data");
    for (const signal of [
        "clicked",
        "changed",
        "toggled",
        "activate",
        "enter",
        "leave",
        "key-pressed",
        "key-released",
        "pressed",
        "released",
        "event",
        "scroll",
        "drag-begin",
        "drag-update",
        "drag-end",
        "insert-text",
        "preedit-changed",
    ])
        b.data("gui.input." + signal, new TextEncoder().encode(signal + "\0"));
    b.data("gui.input.zero", new Uint8Array(8));
    b.data("gui.input.empty", new Uint8Array(1));
    guiSelection(b);
    inputQueue(b);
    guiSecret(b, C);
    inputCallbacks(b);
    guiScrolling(b, C, E, windowControl, connect);
    inputControls(b);
    inspectControl(b, C, guiControlSlots);
    guiDialogs(b);
}

function inputQueue(b: RuntimeBuilder) {
    // RCX=control, RDX=code. Reserve before copying any transient text. A full
    // queue drops the newest event and increments an out-of-band overflow count.
    b.fn("gui.input.reserve", 40, (a) => {
        const no = a.unique("no"),
            full = a.unique("full"),
            done = a.unique("done");
        a.mov("r10", "rcx");
        a.load("rax", f(C.widget));
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("rax", f(C.muted));
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.load("r11", f(C.owner));
        dialogGuard(a, no);
        a.load("rax", { base: "r11" });
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("rax", { base: "r11", disp: 24 });
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.load("rax", f(C.generation));
        a.load("rcx", { base: "r11", disp: 16 });
        a.cmp("rax", "rcx");
        a.jcc("ne", no);
        a.load("rax", mem("indices", 16));
        a.cmp("rax", 256);
        a.jcc("ae", full);
        a.add("rax", 1);
        a.store(mem("indices", 16), "rax");
        a.load("rax", mem("indices", 8));
        a.mov("rcx", "rax");
        a.add("rcx", 1);
        a.and("rcx", 255);
        a.store(mem("indices", 8), "rcx");
        a.shl("rax", 7);
        a.lea("rcx", mem("queue"));
        a.add("rax", "rcx");
        a.store({ base: "rax", disp: E.owner }, "r11");
        a.store({ base: "rax", disp: E.code }, "rdx");
        for (const [src, dest] of [
            [C.generation, E.generation],
            [C.id, E.id],
            [C.epoch, E.epoch],
            [C.revision, E.revision],
        ]) {
            a.load("rcx", f(src!));
            a.store({ base: "rax", disp: dest }, "rcx");
        }
        a.mov("rcx", 0);
        for (const offset of [
            E.value,
            E.modifiers,
            E.text,
            E.x,
            E.y,
            E.dx,
            E.dy,
        ])
            a.store({ base: "rax", disp: offset }, "rcx");
        a.jmp(done);
        a.label(full);
        a.load("rax", { base: "r11", disp: 96 });
        a.add("rax", 1);
        a.store({ base: "r11", disp: 96 }, "rax");
        // Overflow is a native cancellation boundary, independent of whether
        // JS ever receives a pointer release or the overflow notification.
        a.mov("rcx", "r11");
        a.call("gui.pointer.clear");
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    // RCX=packet, RDX=borrowed byte size. Removes a single FIFO record. Stale
    // generations still release text ownership, even after a close/reopen.
    b.fn("gui.input.take", 88, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        const none = a.unique("none"),
            done = a.unique("done"),
            release = a.unique("release"),
            noText = a.unique("noText"),
            short = a.unique("short");
        a.load("rax", mem("indices", 16));
        a.test("rax", "rax");
        a.jcc("e", none);
        a.sub("rax", 1);
        a.store(mem("indices", 16), "rax");
        a.load("rax", mem("indices"));
        a.mov("r11", "rax");
        a.add("r11", 1);
        a.and("r11", 255);
        a.store(mem("indices"), "r11");
        a.shl("rax", 7);
        a.lea("r10", mem("queue"));
        a.add("r10", "rax");
        a.store(slot(64), "r10");
        a.mov("rax", 0);
        a.store(slot(72), "rax");
        a.load("r11", f(E.owner));
        a.test("r11", "r11");
        a.jcc("e", release);
        a.load("rax", { base: "r11" });
        a.test("rax", "rax");
        a.jcc("e", release);
        a.load("rax", f(E.generation));
        a.load("rdx", { base: "r11", disp: 16 });
        a.cmp("rax", "rdx");
        a.jcc("ne", release);
        a.load("rcx", slot(48));
        a.store({ base: "rcx", disp: 8 }, "rax", 32);
        a.lea("rax", { rip: "gui.records" });
        a.sub("r11", "rax");
        a.shr("r11", 7);
        a.store({ base: "rcx", disp: 4 }, "r11", 32);
        for (const [src, dest] of [
            [E.code, 6],
            [E.revision, 9],
            [E.id, 10],
            [E.epoch, 11],
            [E.value, 12],
            [E.modifiers, 13],
        ]) {
            a.load("rax", f(src!));
            a.store({ base: "rcx", disp: dest! * 4 }, "rax", 32);
        }
        for (const [src, dest] of [
            [E.x, 28],
            [E.y, 32],
        ]) {
            a.movsd("xmm0", f(src!));
            a.cvtsd2ss("xmm0", "xmm0");
            a.movqFromXmm("rax", "xmm0");
            a.store({ base: "rcx", disp: dest }, "rax", 32);
        }
        a.mov("rax", 0);
        a.store({ base: "rcx", disp: 56 }, "rax", 32);
        // Scroll deltas use independent double slots, never a borrowed text
        // pointer. Only code 15 reads them on the managed side.
        for (const [src, dest] of [
            [E.dx, 64],
            [E.dy, 72],
        ]) {
            a.load("rax", f(src!));
            a.store({ base: "rcx", disp: dest }, "rax");
        }
        a.load("rdx", f(E.text));
        a.test("rdx", "rdx");
        a.jcc("e", noText);
        a.load("r8", slot(56));
        a.call("gui.input.copyText");
        a.test("rax", "rax");
        a.jcc("s", short);
        a.label(noText);
        a.mov("rax", 1);
        a.store(slot(72), "rax");
        a.label(release);
        a.load("r10", slot(64));
        a.load("rcx", f(E.text));
        call(a, "g_free", ["rcx"]);
        a.load("r10", slot(64));
        a.mov("rax", 0);
        a.store(f(E.text), "rax");
        a.store(f(E.owner), "rax");
        a.load("rax", slot(72));
        a.jmp(done);
        a.label(short);
        // No GTK/JS call intervenes while taking a record. Restore its FIFO
        // position and retain its owned payload for a sufficiently large retry.
        a.load("rax", mem("indices"));
        a.sub("rax", 1);
        a.and("rax", 255);
        a.store(mem("indices"), "rax");
        a.load("rax", mem("indices", 16));
        a.add("rax", 1);
        a.store(mem("indices", 16), "rax");
        a.mov("rax", -2);
        a.jmp(done);
        a.label(none);
        a.mov("rax", 0);
        a.label(done);
    });
    b.fn("gui.input.purge", 88, (a) => {
        a.store(slot(48), "rcx");
        a.lea("rax", mem("queue"));
        a.store(slot(56), "rax");
        a.mov("rax", 256);
        a.store(slot(64), "rax");
        const loop = a.unique("loop"),
            next = a.unique("next");
        a.label(loop);
        a.load("r10", slot(56));
        a.load("rax", f(E.owner));
        a.load("r11", slot(48));
        a.cmp("rax", "r11");
        a.jcc("ne", next);
        a.load("rcx", f(E.text));
        a.mov("rax", 0);
        a.store(f(E.text), "rax");
        a.store(f(E.owner), "rax");
        call(a, "g_free", ["rcx"]);
        a.label(next);
        a.load("rax", slot(56));
        a.add("rax", E.size);
        a.store(slot(56), "rax");
        a.load("rax", slot(64));
        a.sub("rax", 1);
        a.store(slot(64), "rax");
        a.jcc("ne", loop);
        // If every remaining record is now invalid, releasing the queue slots
        // avoids a full stale queue on an immediate reopen without polling.
        a.lea("r10", mem("queue"));
        a.mov("r11", 256);
        const check = a.unique("check"),
            done = a.unique("done");
        a.label(check);
        a.load("rax", f(E.owner));
        a.test("rax", "rax");
        a.jcc("ne", done);
        a.add("r10", E.size);
        a.sub("r11", 1);
        a.jcc("ne", check);
        a.mov("rax", 0);
        for (const off of [0, 8, 16]) a.store(mem("indices", off), "rax");
        a.label(done);
    });
}

function inputCallbacks(b: RuntimeBuilder) {
    // Legacy capture runs before GTK target/default handlers, for pointer and
    // keyboard input alike. The alert has its own top-level, outside this owner.
    b.fn("gui.input.modalCaptureCallback", 8, (a) => {
        const blocked = a.unique("blocked"),
            done = a.unique("done");
        a.mov("r11", "rdx");
        dialogGuard(a, blocked);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(blocked);
        a.mov("rax", 1);
        a.label(done);
    });
    for (const [name, code] of [
        ["activate", 4],
        ["changed", 5],
        ["toggled", 6],
        ["enter", 7],
        ["leave", 8],
    ] as const) {
        b.fn("gui.input." + name + "Callback", 72, (a) => {
            a.store(slot(48), "rdi");
            a.store(slot(56), "rsi");
            if (code === 8) {
                a.mov("r10", "rsi");
                a.load("rax", f(C.kind));
                const ordinary = a.unique("ordinary");
                a.cmp("rax", 13);
                a.jcc("ne", ordinary);
                a.mov("rax", 0);
                a.store(f(C.preedit), "rax");
                a.label(ordinary);
                a.load("r10", f(C.owner));
                windowControl(a);
                a.mov("rax", 0);
                a.store(f(C.shortcutHeld), "rax");
            }
            a.mov("rcx", "rsi");
            a.mov("rdx", code);
            a.call("gui.input.reserve");
            const done = a.unique("done");
            a.test("rax", "rax");
            a.jcc("e", done);
            a.store(slot(64), "rax");
            if (code === 5) {
                const ordinary = a.unique("ordinary"),
                    read = a.unique("read");
                a.load("r10", slot(56));
                a.load("rax", f(C.kind));
                a.cmp("rax", 14);
                a.jcc("ne", ordinary);
                a.load("rcx", f(C.secret));
                a.test("rcx", "rcx");
                a.jcc("e", done);
                call(a, "gtk_entry_buffer_get_text", ["rcx"]);
                a.jmp(read);
                a.label(ordinary);
                call(a, "gtk_editable_get_text", [slot(48)]);
                a.label(read);
                call(a, "g_strdup", ["rax"]);
                a.load("r10", slot(64));
                a.store(f(E.text), "rax");
            }
            if (code === 6) {
                call(a, "gtk_check_button_get_active", [slot(48)]);
                narrow(a);
                a.load("r10", slot(64));
                a.store(f(E.value), "rax");
            }
            a.label(done);
        });
    }
    for (const [name, code] of [
        ["key-pressed", 9],
        ["key-released", 10],
    ] as const) {
        b.fn("gui.input." + name + "Callback", 88, (a) => {
            // SysV controller, keyval, hardware code, modifiers, data.
            a.store(slot(48), "r8");
            a.store(slot(56), "rsi");
            a.store(slot(64), "rcx");
            const blocked = a.unique("blocked");
            a.load("r11", { base: "r8", disp: C.owner });
            dialogGuard(a, blocked);
            a.mov("rcx", "r8");
            a.mov("rdx", code);
            a.call("gui.input.reserve");
            const no = a.unique("no"),
                done = a.unique("done");
            a.test("rax", "rax");
            a.jcc("e", no);
            a.load("r11", slot(56));
            a.store({ base: "rax", disp: E.value }, "r11");
            a.load("r11", slot(64));
            a.store({ base: "rax", disp: E.modifiers }, "r11");
            a.label(no);
            if (code === 9) {
                // GTK buttons handle Space on release. Return/KP_Enter explicitly
                // activate buttons/toggles once, synchronously, before JS runs.
                a.load("rax", slot(56));
                const activate = a.unique("activate");
                a.cmp("rax", 65293);
                a.jcc("e", activate);
                a.cmp("rax", 65421);
                a.jcc("ne", done);
                a.label(activate);
                a.load("r10", slot(48));
                a.load("rax", f(C.kind));
                const actionable = a.unique("actionable");
                a.cmp("rax", 10);
                a.jcc("e", actionable);
                a.cmp("rax", 12);
                a.jcc("ne", done);
                a.label(actionable);
                a.load("rcx", f(C.widget));
                call(a, "gtk_widget_activate", ["rcx"]);
                a.mov("rax", 1);
                const end = a.unique("end");
                a.jmp(end);
                a.label(done);
                a.mov("rax", 0);
                a.label(end);
                const returned = a.unique("returned");
                a.jmp(returned);
                a.label(blocked);
                a.mov("rax", 1);
                a.label(returned);
            } else {
                a.label(blocked);
                a.label(done);
                a.mov("rax", 0);
            }
        });
    }
    for (const [name, code] of [
        ["pressed", 11],
        ["released", 13],
    ] as const) {
        b.fn("gui.input." + name + "Callback", 88, (a) => {
            // SysV GP and FP banks are independent: data is RDX, x/y XMM0/1.
            a.store(slot(48), "rdi");
            a.store(slot(56), "rdx");
            a.storesd(slot(64), "xmm0");
            a.storesd(slot(72), "xmm1");
            a.mov("rcx", "rdx");
            a.mov("rdx", code);
            a.call("gui.input.reserve");
            const done = a.unique("done");
            a.test("rax", "rax");
            a.jcc("e", done);
            a.store(slot(80), "rax");
            for (const [src, dest] of [
                [64, E.x],
                [72, E.y],
            ]) {
                a.load("r11", slot(src!));
                a.store({ base: "rax", disp: dest }, "r11");
            }
            call(a, "gtk_gesture_single_get_current_button", [slot(48)]);
            narrow(a);
            a.load("r10", slot(80));
            a.store(f(E.value), "rax");
            call(a, "gtk_event_controller_get_current_event_state", [slot(48)]);
            narrow(a);
            a.load("r10", slot(80));
            a.store(f(E.modifiers), "rax");
            a.label(done);
        });
    }
    b.fn("gui.input.shortcutCallback", 104, (a) => {
        a.store(slot(48), "r8");
        a.store(slot(56), "rsi");
        a.store(slot(64), "rcx");
        a.store(slot(88), "rdi");
        const blocked = a.unique("blocked");
        a.mov("r11", "r8");
        dialogGuard(a, blocked);
        a.mov("rcx", "r8");
        a.call("gui.input.composing");
        const propagate = a.unique("propagate"),
            rules = a.unique("rules");
        a.test("rax", "rax");
        a.jcc("e", rules);
        // Let the IM handle a composition press, but retain that physical
        // Ctrl+Enter until release: its commit can clear preedit before an
        // auto-repeat arrives, which must not become a fresh submission.
        a.load("rax", slot(64));
        a.and("rax", 0x1c00000d);
        a.cmp("rax", 4);
        a.jcc("ne", propagate);
        a.load("rax", slot(56));
        const composingSubmit = a.unique("composingSubmit");
        a.cmp("rax", 65293);
        a.jcc("e", composingSubmit);
        a.cmp("rax", 65421);
        a.jcc("ne", propagate);
        a.label(composingSubmit);
        a.load("r10", slot(48));
        windowControl(a);
        a.load("rax", slot(56));
        a.store(f(C.shortcutHeld), "rax");
        a.jmp(propagate);
        a.label(rules);
        // Window capture policy is installed synchronously. JavaScript return
        // values cannot retroactively stop GTK dispatch or prevent text entry.
        a.load("r10", slot(48));
        a.load("r10", { base: "r10", disp: 120 });
        a.store(slot(72), "r10");
        a.mov("rax", 32);
        a.store(slot(80), "rax");
        const loop = a.unique("loop"),
            next = a.unique("next"),
            done = a.unique("done"),
            matched = a.unique("matched");
        a.label(loop);
        a.load("r10", slot(72));
        a.load("rax", { base: "r10" }, 32);
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", { base: "r10", disp: 4 }, 32);
        a.load("r11", slot(56));
        a.cmp("rax", "r11");
        a.jcc("ne", next);
        a.load("rax", { base: "r10", disp: 8 }, 32);
        a.load("r11", slot(64));
        a.and("r11", 0x1c00000d);
        a.cmp("rax", "r11");
        a.jcc("e", matched);
        a.label(next);
        a.load("rax", slot(72));
        a.add("rax", 16);
        a.store(slot(72), "rax");
        a.load("rax", slot(80));
        a.sub("rax", 1);
        a.store(slot(80), "rax");
        a.jcc("ne", loop);
        // Unmatched keys on a modal popover belong to GTK's popup navigation.
        // Only the window controller can fall back to scene scrolling.
        a.load("r10", slot(48));
        windowControl(a);
        a.load("rax", f(C.key));
        a.load("r11", slot(88));
        a.cmp("rax", "r11");
        a.jcc("ne", propagate);
        a.load("rcx", slot(48));
        a.load("rdx", slot(56));
        a.load("r8", slot(64));
        a.call("gui.scroll.key");
        a.jmp(done);
        a.label(matched);
        // An independently owned synthetic control record represents the
        // window, so shortcuts share the bounded FIFO and generation checks.
        a.load("r10", slot(48));
        windowControl(a);
        const enqueue = a.unique("enqueue");
        a.load("r11", slot(56));
        a.cmp("r11", 65293);
        const submission = a.unique("submission");
        a.jcc("e", submission);
        a.cmp("r11", 65421);
        a.jcc("ne", enqueue);
        a.label(submission);
        a.load("rax", slot(64));
        a.and("rax", 0x1c00000d);
        a.cmp("rax", 4);
        a.jcc("ne", enqueue);
        a.load("rax", f(C.shortcutHeld));
        a.cmp("rax", "r11");
        const dropped = a.unique("dropped");
        a.jcc("e", dropped);
        a.store(f(C.shortcutHeld), "r11");
        a.label(enqueue);
        a.mov("rcx", "r10");
        a.mov("rdx", 12);
        a.call("gui.input.reserve");
        a.test("rax", "rax");
        a.jcc("e", dropped);
        a.load("r10", slot(72));
        a.load("r11", { base: "r10" }, 32);
        a.store({ base: "rax", disp: E.value }, "r11");
        a.label(dropped);
        a.label(blocked);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(propagate);
        a.mov("rax", 0);
        a.label(done);
    });
}

export function connect(
    a: Assembler,
    widget: number,
    signal: string,
    callback: string,
    data: number,
    idOffset = 0,
) {
    a.lea("rdx", mem(signal));
    a.lea("r8", { rip: "gui.input." + callback + "Callback" });
    call(a, "g_signal_connect_data", [
        slot(widget),
        "rdx",
        "r8",
        slot(data),
        0,
        0,
    ]);
    if (idOffset) {
        a.load("r10", slot(data));
        a.store(f(idOffset), "rax");
    }
}

function inputControls(b: RuntimeBuilder) {
    emitPopupShortcuts(b, connect);
    // RCX=window record, RDX=window slot. Fixed arrays outlive any synchronous
    // destruction callbacks; invalidation precedes disconnect and unparenting.
    b.fn("gui.input.initialize", 72, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.mov("rax", "rdx");
        a.mov("r11", guiControlSlots * C.size);
        a.imul("rax", "r11");
        a.lea("r11", mem("controls"));
        a.add("rax", "r11");
        a.store({ base: "rcx", disp: 112 }, "rax");
        a.mov("r10", "rcx");
        windowControl(a);
        a.load("rax", { base: "rcx" });
        a.store(f(C.widget), "rax");
        a.store(f(C.owner), "rcx");
        a.load("rax", { base: "rcx", disp: 16 });
        a.store(f(C.generation), "rax");
        a.mov("rax", 0);
        a.store(f(C.shortcutHeld), "rax");
        a.mov("rax", "rdx");
        a.shl("rax", 9);
        a.lea("r11", mem("shortcuts"));
        a.add("rax", "r11");
        a.store({ base: "rcx", disp: 120 }, "rax");
        a.mov("r10", "rax");
        a.mov("rax", 0);
        for (let i = 0; i < 32; i++)
            a.store({ base: "r10", disp: i * 16 }, "rax");
        call(a, "gtk_event_controller_key_new", []);
        a.store(slot(64), "rax");
        a.load("r10", slot(48));
        windowControl(a);
        a.store(f(C.key), "rax");
        connect(a, 64, "key-pressed", "shortcut", 48);
        a.load("r10", slot(48));
        windowControl(a);
        a.store(f(144), "rax");
        connect(a, 64, "key-released", "shortcutRelease", 48);
        a.load("r10", slot(48));
        windowControl(a);
        a.store(f(152), "rax");
        call(a, "gtk_event_controller_set_propagation_phase", [slot(64), 1]);
        a.load("r10", slot(48));
        a.load("rcx", f(0));
        call(a, "gtk_widget_add_controller", ["rcx", slot(64)]);
        call(a, "gtk_event_controller_legacy_new", []);
        a.store(slot(64), "rax");
        a.load("r10", slot(48));
        windowControl(a);
        a.store(f(windowModalController), "rax");
        connect(a, 64, "event", "modalCapture", 48);
        a.load("r10", slot(48));
        windowControl(a);
        a.store(f(windowModalSignal), "rax");
        call(a, "gtk_event_controller_set_propagation_phase", [slot(64), 1]);
        a.load("rcx", slot(48));
        a.load("rcx", { base: "rcx" });
        call(a, "gtk_widget_add_controller", ["rcx", slot(64)]);
        a.load("rcx", slot(48));
        a.call("gui.scroll.initialize");
        a.load("rcx", slot(48));
        a.call("gui.pointer.initialize");
    });
    b.fn("gui.input.remove", 88, (a) => {
        a.store(slot(48), "rcx");
        a.call("gui.dialog.beforeDetach");
        a.load("rcx", slot(48));
        const noViewport = a.unique("noViewport");
        a.load("rax", { base: "rcx", disp: C.kind });
        a.cmp("rax", 13);
        a.jcc("ne", noViewport);
        a.call("gui.text.cancel");
        a.label(noViewport);
        a.load("rcx", slot(48));
        a.load("rax", { base: "rcx" });
        a.store(slot(56), "rax");
        for (const field of [C.appearance, C.pendingAppearance]) {
            a.load("r10", slot(48));
            a.load("rcx", f(field));
            const noProvider = a.unique("noProvider");
            a.test("rcx", "rcx");
            a.jcc("e", noProvider);
            a.mov("rax", 0);
            a.store(f(field), "rax");
            call(a, "g_object_unref", ["rcx"]);
            a.label(noProvider);
        }
        a.load("rcx", slot(48));
        a.mov("rax", 0);
        a.store({ base: "rcx" }, "rax");
        // The private buffer never outlives the GTK control or a reused slot.
        const ordinary = a.unique("ordinary");
        a.load("rax", { base: "rcx", disp: C.kind });
        a.cmp("rax", 14);
        a.jcc("ne", ordinary);
        a.call("gui.secret.dispose");
        a.label(ordinary);
        releaseSelectionControl(a, 48);
        // Disconnect every source before removing ownership, including
        // controllers temporarily retained by in-flight native dispatch.
        for (const [off, start] of [
            [C.widget, 128],
            [C.key, 144],
            [C.focus, 160],
            [C.click, 176],
        ]) {
            for (const id of [start!, start! + 8]) {
                a.load("r10", slot(48));
                a.load("rdx", f(id));
                const skip = a.unique("skip");
                a.test("rdx", "rdx");
                a.jcc("e", skip);
                if (off === C.widget) a.load("rcx", slot(56));
                else a.load("rcx", f(off!));
                call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
                a.label(skip);
            }
        }
        const detachedTextSignals = a.unique("detachedTextSignals");
        a.load("r10", slot(48));
        a.load("rax", f(C.kind));
        a.cmp("rax", 13);
        a.jcc("ne", detachedTextSignals);
        for (const [source, signal] of [
            [C.buffer, C.bufferSignal],
            [C.buffer, C.insertSignal],
            [C.widget, C.preeditSignal],
        ] as const) {
            a.load("r10", slot(48));
            a.load("rdx", f(signal));
            const skip = a.unique("skip");
            a.test("rdx", "rdx");
            a.jcc("e", skip);
            if (source === C.widget) a.load("rcx", slot(56));
            else a.load("rcx", f(source));
            call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
            a.label(skip);
        }
        a.label(detachedTextSignals);
        a.load("r10", slot(48));
        a.load("rax", f(C.wrapper));
        a.store(slot(64), "rax");
        const noWrapper = a.unique("noWrapper"),
            unparented = a.unique("unparented");
        a.test("rax", "rax");
        a.jcc("e", noWrapper);
        a.load("rax", f(C.attached));
        a.test("rax", "rax");
        a.jcc("e", unparented);
        a.load("r11", f(C.owner));
        a.load("rcx", { base: "r11", disp: 80 });
        call(a, "gtk_fixed_remove", ["rcx", slot(64)]);
        a.label(unparented);
        call(a, "g_object_unref", [slot(64)]);
        a.label(noWrapper);
        call(a, "g_object_unref", [slot(56)]);
    });
    b.fn("gui.input.destroy", 88, (a) => {
        a.store(slot(48), "rcx");
        a.call("gui.a11y.destroy");
        a.load("rcx", slot(48));
        a.call("gui.pointer.destroy");
        a.load("rcx", slot(48));
        a.load("rax", { base: "rcx", disp: 112 });
        a.store(slot(56), "rax");
        a.mov("rax", guiControlSlots);
        a.store(slot(64), "rax");
        const loop = a.unique("loop"),
            skip = a.unique("skip"),
            done = a.unique("done");
        a.load("rax", slot(56));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.label(loop);
        a.load("rcx", slot(56));
        a.load("rax", { base: "rcx" });
        a.test("rax", "rax");
        a.jcc("e", skip);
        a.call("gui.input.remove");
        a.label(skip);
        a.load("rax", slot(56));
        a.add("rax", C.size);
        a.store(slot(56), "rax");
        a.load("rax", slot(64));
        a.sub("rax", 1);
        a.store(slot(64), "rax");
        a.jcc("ne", loop);
        a.label(done);
        // The window key controller may be held by an in-flight GTK event;
        // disconnect its callback before this window slot can be reused.
        a.load("r10", slot(48));
        const noShortcut = a.unique("noShortcut");
        windowControl(a);
        a.mov("rax", 0);
        a.store(f(C.widget), "rax");
        a.load("rcx", f(C.key));
        a.load("rdx", f(144));
        a.store(f(144), "rax");
        a.test("rdx", "rdx");
        a.jcc("e", noShortcut);
        call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
        a.label(noShortcut);
        a.load("r10", slot(48));
        windowControl(a);
        a.load("rcx", f(windowModalController));
        a.load("rdx", f(windowModalSignal));
        a.mov("rax", 0);
        a.store(f(windowModalSignal), "rax");
        const noCapture = a.unique("noCapture");
        a.test("rdx", "rdx");
        a.jcc("e", noCapture);
        call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
        a.label(noCapture);
        a.load("r10", slot(48));
        windowControl(a);
        a.load("rcx", f(C.key));
        a.load("rdx", f(152));
        a.mov("rax", 0);
        a.store(f(152), "rax");
        a.test("rdx", "rdx");
        const noRelease = a.unique("noRelease");
        a.jcc("e", noRelease);
        call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
        a.label(noRelease);
        a.load("rcx", slot(48));
        a.call("gui.scroll.destroy");
        a.load("rcx", slot(48));
        a.call("gui.folder.cancelWindow");
        a.load("rcx", slot(48));
        a.call("gui.file.cancelWindow");
        a.load("rcx", slot(48));
        a.call("gui.confirm.cancelWindow");
        a.load("rcx", slot(48));
        a.call("gui.input.purge");
        a.load("r10", slot(48));
        a.mov("rax", 0);
        for (const off of [80, 88, 96]) a.store(f(off), "rax");
    });
    controlsTransaction(b);
}

function controlsTransaction(b: RuntimeBuilder) {
    buttonContent(b);
    for (const [name, rollback] of [
        ["rollback", true],
        ["retire", false],
    ] as const) {
        b.fn("gui.input." + name, 72, (a) => {
            a.load("rax", { base: "rcx", disp: 112 });
            a.store(slot(48), "rax");
            a.mov("rax", guiControlSlots);
            a.store(slot(56), "rax");
            const loop = a.unique("loop"),
                next = a.unique("next");
            a.label(loop);
            a.load("r10", slot(48));
            if (rollback) {
                releaseSelectionSnapshot(a, 48, C.pendingSelection);
                a.load("r10", slot(48));
                const noAppearance = a.unique("noAppearance");
                a.load("rcx", f(C.pendingAppearance));
                a.test("rcx", "rcx");
                a.jcc("e", noAppearance);
                a.mov("rax", 0);
                a.store(f(C.pendingAppearance), "rax");
                call(a, "g_object_unref", ["rcx"]);
                a.label(noAppearance);
                a.load("r10", slot(48));
            }
            a.load("rax", f(C.widget));
            a.test("rax", "rax");
            a.jcc("e", next);
            if (rollback) {
                const noContent = a.unique("noContent");
                a.load("rcx", f(C.content));
                a.test("rcx", "rcx");
                a.jcc("e", noContent);
                a.mov("rax", 0);
                a.store(f(C.content), "rax");
                call(a, "g_object_unref", ["rcx"]);
                a.load("r10", slot(48));
                a.label(noContent);
            }
            a.load("rax", f(C.seen));
            a.cmp("rax", rollback ? 2 : 0);
            a.jcc("ne", next);
            a.mov("rcx", "r10");
            a.call("gui.input.remove");
            a.label(next);
            a.load("rax", slot(48));
            a.add("rax", C.size);
            a.store(slot(48), "rax");
            a.load("rax", slot(56));
            a.sub("rax", 1);
            a.store(slot(56), "rax");
            a.jcc("ne", loop);
        });
    }
    // RCX=window, RDX=scene packet. Called after complete packet validation and
    // a successful Cairo candidate. New widgets are staged off-tree; old entry
    // instances survive every successful layout/style/state-only update.
    b.fn("gui.input.prepare", 136, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.load("rax", { base: "rdx", disp: 40 }, 32);
        a.store(slot(64), "rax");
        a.add("rdx", 640);
        a.store(slot(72), "rdx");
        a.mov("rax", 0);
        a.store(slot(80), "rax");
        a.load("r10", { base: "rcx", disp: 112 });
        a.mov("r11", guiControlSlots);
        const clear = a.unique("clear");
        a.label(clear);
        a.store(f(C.seen), "rax");
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", clear);
        const loop = a.unique("loop"),
            next = a.unique("next"),
            finish = a.unique("finish"),
            failed = a.unique("failed"),
            done = a.unique("done");
        a.label(loop);
        a.load("rax", slot(64));
        a.test("rax", "rax");
        a.jcc("e", finish);
        a.load("r10", slot(72));
        a.load("rax", f(0), 32);
        a.cmp("rax", 10);
        a.jcc("b", next);
        a.cmp("rax", 17);
        a.jcc("a", next);
        a.cmp("rax", 15); // scene pointer regions are not native controls
        a.jcc("e", next);
        a.load("rax", slot(80));
        a.cmp("rax", 128);
        a.jcc("ae", failed);
        a.load("r10", slot(72));
        for (const i of [0, 1, 8]) {
            a.movsd("xmm0", { base: "r10", disp: 8 + i * 8 });
            a.cvttsd2si("rax", "xmm0");
            a.cmp("rax", 1);
            a.jcc("b", failed);
            a.cmp("rax", 0x7fffffff);
            a.jcc("a", failed);
            a.cvtsi2sd("xmm1", "rax");
            a.ucomisd("xmm0", "xmm1");
            a.jcc("ne", failed);
        }
        // Find existing (ID, epoch), or an unused staging slot. Never reuse
        // a removed slot until all new widgets have been constructed.
        a.movsd("xmm0", { base: "r10", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(88), "rax");
        a.movsd("xmm0", { base: "r10", disp: 16 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(96), "rax");
        a.load("r10", slot(48));
        a.load("r10", f(112));
        a.mov("r11", guiControlSlots);
        a.mov("rax", 0);
        a.store(slot(104), "rax");
        const scan = a.unique("scan"),
            occupied = a.unique("occupied"),
            advance = a.unique("advance"),
            found = a.unique("found"),
            create = a.unique("create"),
            staged = a.unique("staged");
        a.label(scan);
        a.load("rax", f(C.widget));
        a.test("rax", "rax");
        a.jcc("ne", occupied);
        a.store(slot(104), "r10");
        a.jmp(advance);
        a.label(occupied);
        a.load("rax", f(C.id));
        a.load("rdx", slot(88));
        a.cmp("rax", "rdx");
        a.jcc("ne", advance);
        a.load("rax", f(C.epoch));
        a.load("rdx", slot(96));
        a.cmp("rax", "rdx");
        a.jcc("e", found);
        a.label(advance);
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", scan);
        a.load("r10", slot(104));
        a.test("r10", "r10");
        a.jcc("e", failed);
        a.jmp(create);
        a.label(found);
        a.load("rax", f(C.seen));
        a.test("rax", "rax");
        a.jcc("ne", failed); // duplicate
        a.mov("rax", 1);
        a.store(f(C.seen), "rax");
        a.jmp(staged);
        a.label(create);
        a.store(slot(112), "r10");
        a.mov("rax", 0);
        for (const off of [
            C.widget,
            C.wrapper,
            C.key,
            C.focus,
            C.click,
            C.revision,
            C.attached,
            C.content,
            C.selection,
            C.pendingSelection,
            C.selected,
            C.selectionList,
            C.popover,
            C.selectionSignal,
            C.closedSignal,
            C.programmaticFocus,
            C.appearance,
            C.pendingAppearance,
            C.buffer,
            C.scroller,
            C.preedit,
            C.shortcutHeld,
            C.insertSignal,
            C.preeditSignal,
            C.bufferSignal,
            C.viewport,
            128,
            136,
            144,
            152,
            160,
            168,
            176,
            184,
        ])
            a.store(f(off), "rax");
        a.load("rax", slot(88));
        a.store(f(C.id), "rax");
        a.load("rax", slot(96));
        a.store(f(C.epoch), "rax");
        a.load("rcx", slot(48));
        a.store(f(C.owner), "rcx");
        a.load("rax", { base: "rcx", disp: 16 });
        a.store(f(C.generation), "rax");
        a.mov("rax", 1);
        a.store(f(C.muted), "rax");
        a.mov("rax", 2);
        a.store(f(C.seen), "rax");
        a.load("r11", slot(72));
        a.load("rax", { base: "r11" }, 32);
        a.store(f(C.kind), "rax");
        const entry = a.unique("entry"),
            password = a.unique("password"),
            textview = a.unique("textview"),
            toggle = a.unique("toggle"),
            made = a.unique("made");
        const dropdown = a.unique("dropdown"),
            list = a.unique("list");
        a.cmp("rax", 16);
        a.jcc("e", dropdown);
        a.cmp("rax", 17);
        a.jcc("e", list);
        a.cmp("rax", 11);
        a.jcc("e", entry);
        a.cmp("rax", 12);
        a.jcc("e", toggle);
        a.cmp("rax", 13);
        a.jcc("e", textview);
        a.cmp("rax", 14);
        a.jcc("e", password);
        call(a, "gtk_button_new", []);
        a.jmp(made);
        a.label(entry);
        call(a, "gtk_entry_new", []);
        a.jmp(made);
        a.label(password);
        call(a, "gtk_password_entry_new", []);
        a.jmp(made);
        a.label(textview);
        call(a, "gtk_text_view_new", []);
        a.jmp(made);
        a.label(toggle);
        call(a, "gtk_check_button_new", []);
        a.jmp(made);
        a.label(dropdown);
        a.label(list);
        a.load("rcx", slot(112));
        a.call("gui.selection.create");
        a.label(made);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("r10", slot(112));
        a.store(f(C.widget), "rax");
        a.store(slot(120), "rax");
        call(a, "g_object_ref_sink", ["rax"]);
        const notPassword = a.unique("notPassword");
        a.load("r10", slot(112));
        a.load("rax", f(C.kind));
        a.cmp("rax", 14);
        a.jcc("ne", notPassword);
        a.mov("rcx", "r10");
        a.call("gui.secret.initialize");
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.label(notPassword);
        call(a, "gtk_scrolled_window_new", []);
        a.load("r10", slot(112));
        a.store(f(C.wrapper), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        call(a, "g_object_ref_sink", ["rax"]);
        // EXTERNAL policies preserve clipping without a scrollbar or a child
        // minimum size enlarging the retained viewport allocation.
        a.load("r10", slot(112));
        a.load("rcx", f(C.wrapper));
        call(a, "gtk_scrolled_window_set_policy", ["rcx", 3, 3]);
        a.load("r10", slot(112));
        a.load("rcx", f(C.wrapper));
        call(a, "gtk_widget_set_focusable", ["rcx", 0]);
        a.load("r10", slot(112));
        a.load("rcx", f(C.wrapper));
        call(a, "gtk_widget_set_overflow", ["rcx", 1]);
        call(a, "gtk_fixed_new", []);
        a.load("r10", slot(112));
        a.store(f(C.layout), "rax");
        a.store(slot(128), "rax");
        a.load("rcx", f(C.wrapper));
        call(a, "gtk_scrolled_window_set_child", ["rcx", slot(128)]);
        const simpleControl = a.unique("simpleControl"),
            childReady = a.unique("childReady");
        a.load("r10", slot(112));
        a.load("rax", f(C.kind));
        a.cmp("rax", 13);
        a.jcc("ne", simpleControl);
        call(a, "gtk_text_view_get_buffer", [slot(120)]);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("r10", slot(112));
        a.store(f(C.buffer), "rax");
        a.store(slot(128), "rax");
        connect(a, 128, "changed", "textChanged", 112, C.bufferSignal);
        connect(a, 128, "insert-text", "insertText", 112, C.insertSignal);
        connect(a, 120, "preedit-changed", "preedit", 112, C.preeditSignal);
        call(a, "gtk_widget_set_focusable", [slot(120), 1]);
        call(a, "gtk_scrolled_window_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("r10", slot(112));
        a.store(f(C.scroller), "rax");
        a.store(slot(128), "rax");
        call(a, "gtk_scrolled_window_set_child", [slot(128), slot(120)]);
        call(a, "gtk_scrolled_window_set_policy", [slot(128), 1, 1]); // AUTOMATIC
        a.jmp(childReady);
        a.label(simpleControl);
        a.load("rax", slot(120));
        a.store(slot(128), "rax");
        a.label(childReady);
        a.load("r10", slot(112));
        a.load("rcx", f(C.layout));
        call(a, "gtk_fixed_put", [
            "rcx",
            slot(128),
            { double: mem("zero") },
            { double: mem("zero") },
        ]);
        const noEntry = a.unique("noEntry");
        a.load("r10", slot(112));
        a.load("rax", f(C.kind));
        a.cmp("rax", 11);
        a.jcc("ne", noEntry);
        call(a, "gtk_entry_set_max_length", [slot(120), 1024]);
        a.label(noEntry);
        connectSelectionSignals(a, 112);
        // Widget-level activation/state signals.
        for (const [kind, signal, callback] of [
            [10, "clicked", "activate"],
            [11, "changed", "changed"],
            [14, "changed", "changed"],
            [12, "toggled", "toggled"],
        ] as const) {
            const skip = a.unique("skip");
            a.load("r10", slot(112));
            a.load("rax", f(C.kind));
            a.cmp("rax", kind);
            a.jcc("ne", skip);
            connect(a, 120, signal, callback, 112, 128);
            a.label(skip);
        }
        const skipActivate = a.unique("skipActivate");
        a.load("r10", slot(112));
        a.load("rax", f(C.kind));
        const activateEntry = a.unique("activateEntry");
        a.cmp("rax", 11);
        a.jcc("e", activateEntry);
        a.cmp("rax", 14);
        a.jcc("ne", skipActivate);
        a.label(activateEntry);
        connect(a, 120, "activate", "activate", 112, 136);
        a.label(skipActivate);
        for (const [factory, offset, signals] of [
            [
                "gtk_event_controller_key_new",
                C.key,
                ["key-pressed", "key-released"],
            ],
            ["gtk_event_controller_focus_new", C.focus, ["enter", "leave"]],
            ["gtk_gesture_click_new", C.click, ["pressed", "released"]],
        ] as const) {
            call(a, factory, []);
            a.load("r10", slot(112));
            a.store(f(offset), "rax");
            a.store(slot(128), "rax");
            for (const [index, signal] of signals.entries())
                connect(
                    a,
                    128,
                    signal,
                    signal,
                    112,
                    (offset === C.key ? 144 : offset === C.focus ? 160 : 176) +
                        index * 8,
                );
            call(a, "gtk_event_controller_set_propagation_phase", [
                slot(128),
                1,
            ]);
            if (offset === C.click)
                call(a, "gtk_gesture_single_set_button", [slot(128), 0]);
            call(a, "gtk_widget_add_controller", [slot(120), slot(128)]);
        }
        a.load("r10", slot(112));
        a.label(staged);
        // Even a reused button receives only independently owned candidate
        // content here. No GTK mutation of the committed button before commit.
        a.store(slot(112), "r10");
        // The optional style record follows its control; stage the provider
        // without modifying the live widget. The next transaction can reset it.
        const noAppearance = a.unique("noAppearance");
        a.load("rax", slot(64));
        a.cmp("rax", 1);
        a.jcc("be", noAppearance);
        a.load("r11", slot(72));
        a.load("rax", { base: "r11", disp: 128 }, 32);
        a.cmp("rax", 18);
        a.jcc("ne", noAppearance);
        for (const offset of [8, 16]) {
            a.load("rax", { base: "r11", disp: offset });
            a.load("rdx", { base: "r11", disp: 128 + offset });
            a.cmp("rax", "rdx");
            a.jcc("ne", failed);
        }
        a.load("rax", { base: "r11", disp: 132 }, 32);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("rdx", slot(56));
        a.add("rax", "rdx");
        a.store(slot(128), "rax");
        call(a, "gtk_css_provider_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("r10", slot(112));
        a.store(f(C.pendingAppearance), "rax");
        call(a, "gtk_css_provider_load_from_data", ["rax", slot(128), -1]);
        a.label(noAppearance);
        const noContent = a.unique("noContent");
        a.load("r10", slot(112));
        a.load("rax", f(C.kind));
        a.cmp("rax", 10);
        a.jcc("ne", noContent);
        a.load("rcx", slot(72));
        a.load("rdx", slot(56));
        a.call("gui.input.buttonContent");
        a.cmp("rax", -1);
        a.jcc("e", failed);
        a.load("r10", slot(112));
        a.store(f(C.content), "rax");
        a.label(noContent);
        prepareSelectionControl(a, 112, 72, 56, failed);
        a.load("r10", slot(112));
        a.load("rax", slot(80));
        a.shl("rax", 4);
        a.lea("r11", mem("pending"));
        a.add("r11", "rax");
        a.store({ base: "r11" }, "r10");
        a.load("rax", slot(72));
        a.store({ base: "r11", disp: 8 }, "rax");
        a.load("rax", slot(80));
        a.add("rax", 1);
        a.store(slot(80), "rax");
        a.label(next);
        a.load("rax", slot(72));
        a.add("rax", 128);
        a.store(slot(72), "rax");
        a.load("rax", slot(64));
        a.sub("rax", 1);
        a.store(slot(64), "rax");
        a.jmp(loop);
        a.label(finish);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(failed);
        a.load("rcx", slot(48));
        a.call("gui.input.rollback");
        a.mov("rax", -6);
        a.label(done);
        // Save the staged count for the immediate synchronous commit.
        a.load("r10", slot(48));
        a.load("r11", slot(80));
        a.store({ base: "r10", disp: 104 }, "r11");
    });
    b.fn("gui.input.commit", 152, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.call("gui.input.retire");
        a.load("r10", slot(48));
        a.load("rax", f(104));
        a.store(slot(64), "rax");
        const done = a.unique("done"),
            haveContainer = a.unique("haveContainer");
        a.test("rax", "rax");
        const needsContainer = a.unique("needsContainer");
        a.jcc("ne", needsContainer);
        a.load("r11", slot(56));
        a.load("rax", { base: "r11", disp: 56 }, 32);
        a.test("rax", "rax");
        a.jcc("e", done);
        a.label(needsContainer);
        a.load("rax", f(80));
        a.test("rax", "rax");
        a.jcc("ne", haveContainer);
        call(a, "gtk_overlay_new", []);
        a.store(slot(72), "rax");
        call(a, "gtk_fixed_new", []);
        a.store(slot(80), "rax");
        for (const name of ["gtk_widget_set_hexpand", "gtk_widget_set_vexpand"])
            call(a, name, [slot(80), 1]);
        call(a, "gtk_widget_set_overflow", [slot(80), 1]);
        a.load("r10", slot(48));
        a.load("rcx", f(64));
        call(a, "g_object_ref_sink", ["rcx"]);
        a.load("r10", slot(48));
        a.load("rcx", f(0));
        call(a, "gtk_window_set_child", ["rcx", 0]);
        a.load("r10", slot(48));
        a.load("rdx", f(64));
        call(a, "gtk_overlay_set_child", [slot(72), "rdx"]);
        a.load("r10", slot(48));
        a.load("rcx", f(64));
        call(a, "g_object_unref", ["rcx"]);
        call(a, "gtk_overlay_add_overlay", [slot(72), slot(80)]);
        a.load("r10", slot(48));
        a.load("rcx", f(0));
        call(a, "gtk_window_set_child", ["rcx", slot(72)]);
        a.load("r10", slot(48));
        a.load("rax", slot(80));
        a.store(f(80), "rax");
        a.load("rax", slot(72));
        a.store(f(88), "rax");
        a.label(haveContainer);
        a.load("rax", slot(64));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.mov("rax", 0);
        a.store(slot(128), "rax"); // previous wrapper in retained order
        a.lea("rax", mem("pending"));
        a.store(slot(72), "rax");
        const loop = a.unique("loop"),
            next = a.unique("next");
        a.label(loop);
        a.load("r11", slot(72));
        a.load("r10", { base: "r11" });
        a.store(slot(80), "r10");
        a.load("rax", { base: "r11", disp: 8 });
        a.store(slot(88), "rax");
        a.mov("rax", 1);
        a.store(f(C.muted), "rax");
        a.load("rax", f(C.widget));
        a.store(slot(96), "rax");
        // Replace the per-widget provider only after preparation succeeded.
        const appearanceDone = a.unique("appearanceDone");
        a.load("rax", f(C.appearance));
        a.load("rdx", f(C.pendingAppearance));
        a.or("rax", "rdx");
        a.jcc("e", appearanceDone);
        call(a, "gtk_widget_get_style_context", [slot(96)]);
        a.store(slot(144), "rax");
        a.load("r10", slot(80));
        const oldAppearance = a.unique("oldAppearance"),
            newAppearance = a.unique("newAppearance");
        a.load("rax", f(C.appearance));
        a.test("rax", "rax");
        a.jcc("e", oldAppearance);
        a.store(slot(112), "rax");
        call(a, "gtk_style_context_remove_provider", [slot(144), slot(112)]);
        call(a, "g_object_unref", [slot(112)]);
        a.label(oldAppearance);
        a.load("r10", slot(80));
        a.load("rax", f(C.pendingAppearance));
        a.store(f(C.appearance), "rax");
        a.mov("rdx", 0);
        a.store(f(C.pendingAppearance), "rdx");
        a.test("rax", "rax");
        a.jcc("e", newAppearance);
        call(a, "gtk_style_context_add_provider", [slot(144), "rax", 800]);
        a.label(newAppearance);
        a.label(appearanceDone);
        a.load("r10", slot(80));
        a.load("rax", slot(96));
        // GtkFixed owns the inner scroller for a textview and the outer
        // widget for every other control. Passwords use this field for the
        // GtkText delegate, which is owned by GtkPasswordEntry.
        a.load("rdx", f(C.kind));
        a.cmp("rdx", 13);
        const directChild = a.unique("directChild");
        a.jcc("ne", directChild);
        a.load("rax", f(C.scroller));
        a.label(directChild);
        a.store(slot(136), "rax");
        a.load("rax", f(C.wrapper));
        a.store(slot(104), "rax");
        // All strings have been validated and GTK copies them synchronously.
        // Zero denotes empty text, not a pointer to the scene packet header.
        const stringPointer = (field: number) => {
            const empty = a.unique("empty"),
                ready = a.unique("ready");
            a.load("r10", slot(88));
            a.load("rax", { base: "r10", disp: field }, 32);
            a.test("rax", "rax");
            a.jcc("e", empty);
            a.load("rdx", slot(56));
            a.add("rax", "rdx");
            a.jmp(ready);
            a.label(empty);
            a.lea("rax", mem("empty"));
            a.label(ready);
        };
        stringPointer(4);
        a.store(slot(112), "rax");
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        const notButton = a.unique("notButton"),
            notToggle = a.unique("notToggle"),
            labelled = a.unique("labelled");
        a.cmp("rax", 10);
        a.jcc("ne", notButton);
        a.load("rdx", f(C.content));
        const plainButton = a.unique("plainButton");
        a.test("rdx", "rdx");
        a.jcc("e", plainButton);
        call(a, "gtk_button_set_child", [slot(96), "rdx"]);
        a.load("r10", slot(80));
        a.load("rcx", f(C.content));
        a.mov("rax", 0);
        a.store(f(C.content), "rax");
        call(a, "g_object_unref", ["rcx"]);
        a.jmp(labelled);
        a.label(plainButton);
        call(a, "gtk_button_set_label", [slot(96), slot(112)]);
        // GTK names the button from this visual-label relation before its
        // LABEL property. Nona publishes the effective name below.
        call(a, "gtk_accessible_reset_relation", [slot(96), 10]); // LABELLED_BY
        a.jmp(labelled);
        a.label(notButton);
        a.cmp("rax", 12);
        a.jcc("ne", notToggle);
        call(a, "gtk_check_button_set_label", [slot(96), slot(112)]);
        a.label(notToggle);
        a.label(labelled);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 72 });
        a.cvttsd2si("rax", "xmm0");
        a.load("r10", slot(80));
        a.load("r11", f(C.revision));
        a.cmp("rax", "r11");
        const unchanged = a.unique("unchanged");
        a.jcc("e", unchanged);
        a.store(f(C.revision), "rax");
        a.load("rcx", slot(80));
        a.load("rdx", slot(88));
        a.call("gui.selection.commit");
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        const noEntry = a.unique("noEntry"),
            noToggle = a.unique("noToggle");
        a.cmp("rax", 11);
        a.jcc("ne", noEntry);
        call(a, "gtk_editable_set_text", [slot(96), slot(112)]);
        a.label(noEntry);
        const noTextview = a.unique("noTextview");
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        a.cmp("rax", 13);
        a.jcc("ne", noTextview);
        a.mov("rcx", "r10");
        a.load("rdx", slot(112));
        a.call("gui.text.replace");
        a.label(noTextview);
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        const noPassword = a.unique("noPassword");
        a.cmp("rax", 14);
        a.jcc("ne", noPassword);
        a.mov("rcx", "r10");
        a.load("rdx", slot(112));
        a.call("gui.secret.set");
        a.label(noPassword);
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        a.cmp("rax", 12);
        a.jcc("ne", noToggle);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 56 });
        a.cvttsd2si("rdx", "xmm0");
        call(a, "gtk_check_button_set_active", [slot(96), "rdx"]);
        a.label(noToggle);
        a.label(unchanged);
        const modesDone = a.unique("modesDone");
        a.load("r10", slot(80));
        a.load("rax", f(C.kind));
        a.cmp("rax", 13);
        a.jcc("ne", modesDone);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 112 });
        a.cvttsd2si("rdx", "xmm0");
        a.and("rdx", 1);
        call(a, "gtk_text_view_set_editable", [slot(96), "rdx"]);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 112 });
        a.cvttsd2si("rax", "xmm0");
        a.and("rax", 2);
        a.mov("rdx", 0);
        const unwrapped = a.unique("unwrapped");
        a.test("rax", "rax");
        a.jcc("e", unwrapped);
        a.mov("rdx", 3); // GTK_WRAP_WORD_CHAR
        a.label(unwrapped);
        call(a, "gtk_text_view_set_wrap_mode", [slot(96), "rdx"]);
        a.label(modesDone);
        stringPointer(120);
        // set_child does not infer the button's name. Always explicitly publish
        // the effective name after child/label replacement, including empty.
        // GTK_ACCESSIBLE_PROPERTY_LABEL = 4; varargs terminator is signed -1.
        call(a, "gtk_accessible_update_property", [slot(96), 4, "rax", -1]);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 64 });
        a.cvttsd2si("rdx", "xmm0");
        // Disable the clipping wrapper. Otherwise GtkScrolledWindow can
        // claim Tab navigation even when its only child cannot take focus.
        call(a, "gtk_widget_set_sensitive", [slot(104), "rdx"]);
        for (const widget of [136, 104]) {
            a.load("r10", slot(88));
            for (const [arg, reg] of [
                [widget === 136 ? 4 : 11, "rdx"],
                [widget === 136 ? 5 : 12, "r8"],
            ] as const) {
                a.movsd("xmm0", { base: "r10", disp: 8 + arg * 8 });
                a.cvttsd2si(reg, "xmm0");
            }
            a.load("rcx", slot(widget));
            call(a, "gtk_widget_set_size_request", ["rcx", "rdx", "r8"]);
        }
        a.load("r10", slot(80));
        a.load("rax", f(C.attached));
        a.test("rax", "rax");
        const placed = a.unique("placed");
        a.jcc("ne", placed);
        a.load("r10", slot(48));
        a.load("rcx", f(80));
        call(a, "gtk_fixed_put", [
            "rcx",
            slot(104),
            { double: mem("zero") },
            { double: mem("zero") },
        ]);
        a.load("r10", slot(80));
        a.mov("rax", 1);
        a.store(f(C.attached), "rax");
        a.label(placed);
        // Reorder already-parented wrappers without unparenting their entry
        // widgets: preserve caret/preedit while matching retained z/focus order.
        a.load("r10", slot(48));
        a.load("rdx", f(80));
        call(a, "gtk_widget_insert_after", [slot(104), "rdx", slot(128)]);
        a.load("rax", slot(104));
        a.store(slot(128), "rax");
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 80 });
        a.storesd(slot(112), "xmm0");
        a.movsd("xmm0", { base: "r10", disp: 88 });
        a.storesd(slot(120), "xmm0");
        a.load("r10", slot(48));
        a.load("rcx", f(80));
        call(a, "gtk_fixed_move", [
            "rcx",
            slot(104),
            { double: slot(112) },
            { double: slot(120) },
        ]);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 24 });
        a.subsd("xmm0", slot(112));
        a.storesd(slot(112), "xmm0");
        a.movsd("xmm0", { base: "r10", disp: 32 });
        a.subsd("xmm0", slot(120));
        a.storesd(slot(120), "xmm0");
        a.load("r10", slot(80));
        a.load("rcx", f(C.layout));
        call(a, "gtk_fixed_move", [
            "rcx",
            slot(136),
            { double: slot(112) },
            { double: slot(120) },
        ]);
        a.load("r10", slot(88));
        a.movsd("xmm0", { base: "r10", disp: 96 });
        a.cvttsd2si("rax", "xmm0");
        a.mov("rdx", 0);
        const hidden = a.unique("hidden");
        a.test("rax", "rax");
        a.jcc("e", hidden);
        a.movsd("xmm0", { base: "r10", disp: 104 });
        a.cvttsd2si("rax", "xmm0");
        a.test("rax", "rax");
        a.jcc("e", hidden);
        a.mov("rdx", 1);
        a.label(hidden);
        call(a, "gtk_widget_set_visible", [slot(104), "rdx"]);
        a.load("r10", slot(80));
        a.mov("rax", 0);
        a.store(f(C.muted), "rax");
        a.label(next);
        a.load("rax", slot(72));
        a.add("rax", 16);
        a.store(slot(72), "rax");
        a.load("rax", slot(64));
        a.sub("rax", 1);
        a.store(slot(64), "rax");
        a.jcc("ne", loop);
        a.label(done);
    });
}
