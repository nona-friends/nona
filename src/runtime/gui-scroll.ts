import { RuntimeBuilder, slot } from "./abi.js";
import type {
    GuiControl,
    GuiEvent,
    windowControl as EmitWindowControl,
    connect as EmitSignalConnection,
} from "./gui-input.js";
import { renderCall as call } from "./gui-render-api.js";

// Window-owned GTK controllers queue scalar input only. Geometry ownership and
// user callbacks stay in the managed event-loop phase, never in GTK dispatch.
export function guiScrolling(
    b: RuntimeBuilder,
    C: typeof GuiControl,
    E: typeof GuiEvent,
    windowControl: typeof EmitWindowControl,
    connect: typeof EmitSignalConnection,
): void {
    b.fn("gui.scroll.initialize", 72, (a) => {
        a.store(slot(48), "rcx");
        for (const [factory, args, field, signals] of [
            [
                "gtk_event_controller_scroll_new",
                [3],
                C.focus,
                [["scroll", "wheel", 160]],
            ],
            [
                "gtk_gesture_drag_new",
                [],
                C.click,
                [
                    ["drag-begin", "dragBegin", 176],
                    ["drag-update", "dragUpdate", 184],
                    ["drag-end", "dragEnd", 192],
                ],
            ],
        ] as const) {
            call(a, factory, [...args]);
            a.store(slot(64), "rax");
            a.load("r10", slot(48));
            windowControl(a);
            a.store({ base: "r10", disp: field }, "rax");
            a.store(slot(56), "r10");
            for (const [signal, callback, id] of signals)
                connect(a, 64, signal, callback, 56, id);
            call(a, "gtk_event_controller_set_propagation_phase", [
                slot(64),
                1,
            ]);
            if (field === C.click)
                call(a, "gtk_gesture_single_set_button", [slot(64), 1]);
            a.load("r10", slot(48));
            a.load("rcx", { base: "r10" });
            call(a, "gtk_widget_add_controller", ["rcx", slot(64)]);
        }
        a.load("r10", slot(48));
        windowControl(a);
        a.mov("rax", 0);
        for (const off of [C.revision, C.seen])
            a.store({ base: "r10", disp: off }, "rax");
    });
    b.fn("gui.scroll.destroy", 56, (a) => {
        a.store(slot(48), "rcx");
        for (const [field, id] of [
            [C.focus, 160],
            [C.click, 176],
            [C.click, 184],
            [C.click, 192],
        ]) {
            a.load("r10", slot(48));
            windowControl(a);
            a.load("rcx", { base: "r10", disp: field });
            a.load("rdx", { base: "r10", disp: id });
            a.mov("rax", 0);
            a.store({ base: "r10", disp: id }, "rax");
            const skip = a.unique("skip");
            a.test("rdx", "rdx");
            a.jcc("e", skip);
            call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
            a.label(skip);
        }
    });
    b.fn("gui.scroll.scene", 56, (a) => {
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rdx", disp: 60 }, 32);
        a.mov("r10", "rcx");
        windowControl(a);
        a.load("r11", { base: "r10", disp: C.revision });
        a.store({ base: "r10", disp: C.revision }, "rax");
        const done = a.unique("done");
        a.cmp("rax", "r11");
        a.jcc("e", done);
        a.mov("rdx", 0);
        a.test("rax", "rax");
        const zero = a.unique("zero");
        a.jcc("e", zero);
        a.mov("rdx", 1);
        a.label(zero);
        a.load("r10", slot(48));
        a.load("rcx", { base: "r10", disp: 64 });
        call(a, "gtk_widget_set_focusable", ["rcx", "rdx"]);
        a.label(done);
    });
    // RCX=window, RDX=controller, R8=two doubles. Convert surface coordinates
    // as GTK does for pointer focus: subtract the surface origin in GtkNative
    // and then the canvas's actual window allocation.
    // GTK 4.14 scroll events have no position. Query the seat's logical
    // pointer: the XInput position request requires a master pointer.
    b.fn("gui.scroll.position", 136, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "r8");
        call(a, "gtk_event_controller_get_current_event", ["rdx"]);
        const no = a.unique("no"),
            done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("e", no);
        a.store(slot(120), "rax");
        call(a, "gdk_event_get_surface", ["rax"]);
        a.store(slot(128), "rax");
        call(a, "gdk_event_get_seat", [slot(120)]);
        a.test("rax", "rax");
        a.jcc("e", no);
        call(a, "gdk_seat_get_pointer", ["rax"]);
        a.test("rax", "rax");
        a.jcc("e", no);
        a.store(slot(112), "rax");
        a.load("r10", slot(48));
        call(a, "gtk_native_get_surface", [{ base: "r10" }]);
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("r11", slot(128));
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        a.lea("r8", slot(64));
        a.lea("r9", slot(72));
        call(a, "gdk_surface_get_device_position", [
            "rax",
            slot(112),
            "r8",
            "r9",
            0,
        ]);
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("r10", slot(48));
        a.load("rcx", { base: "r10" });
        a.lea("rdx", slot(80));
        a.lea("r8", slot(88));
        call(a, "gtk_native_get_surface_transform", ["rcx", "rdx", "r8"]);
        for (let axis = 0; axis < 2; axis++) {
            a.movsd("xmm0", slot(64 + axis * 8));
            a.subsd("xmm0", slot(80 + axis * 8));
            a.storesd(slot(64 + axis * 8), "xmm0");
        }
        a.load("r10", slot(48));
        a.load("rcx", { base: "r10", disp: 64 });
        a.load("rdx", { base: "r10" });
        a.lea("r8", slot(96));
        call(a, "gtk_widget_compute_bounds", ["rcx", "rdx", "r8"]);
        a.test("rax", "rax");
        a.jcc("e", no);
        for (let axis = 0; axis < 2; axis++) {
            a.movsd("xmm0", slot(64 + axis * 8));
            a.load("rax", slot(96 + axis * 4), 32);
            a.movqToXmm("xmm1", "rax");
            a.cvtss2sd("xmm1", "xmm1");
            a.subsd("xmm0", "xmm1");
            a.load("r10", slot(56));
            a.storesd({ base: "r10", disp: axis * 8 }, "xmm0");
        }
        // A later panel body participates in scene wheel order even when
        // GTK can pick a textview through it. Only a winning textview (or
        // native stacking) may hand the event to the native scroller.
        const canvas = a.unique("canvas"),
            pick = a.unique("pick");
        a.load("rcx", slot(48));
        a.load("rdx", slot(56));
        a.call("gui.pointer.wheelHit");
        a.test("rax", "rax");
        a.jcc("e", pick);
        a.cmp("rax", 13);
        a.jcc("ne", canvas);
        a.label(pick);
        // All native controls have a clipping scroller. Only the inner
        // scroller with a GtkTextView child owns native wheel input.
        a.load("r10", slot(48));
        call(a, "gtk_widget_pick", [
            { base: "r10" },
            { double: slot(64) },
            { double: slot(72) },
            0,
        ]);
        a.test("rax", "rax");
        a.jcc("e", canvas);
        a.store(slot(120), "rax");
        call(a, "gtk_scrolled_window_get_type", []);
        call(a, "gtk_widget_get_ancestor", [slot(120), "rax"]);
        a.test("rax", "rax");
        a.jcc("e", canvas);
        call(a, "gtk_scrolled_window_get_child", ["rax"]);
        a.test("rax", "rax");
        a.jcc("e", canvas);
        a.store(slot(120), "rax");
        call(a, "gtk_text_view_get_type", []);
        call(a, "g_type_check_instance_is_a", [slot(120), "rax"]);
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.label(canvas);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    b.fn("gui.input.wheelCallback", 120, (a) => {
        // SysV: controller RDI, dx/dy XMM0/1, synthetic control RSI.
        a.store(slot(48), "rdi");
        a.store(slot(56), "rsi");
        a.storesd(slot(64), "xmm0");
        a.storesd(slot(72), "xmm1");
        a.mov("r10", "rsi");
        a.load("rax", { base: "r10", disp: C.revision });
        const no = a.unique("no"),
            done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("rcx", { base: "r10", disp: C.owner });
        a.mov("rdx", "rdi");
        a.lea("r8", slot(80));
        a.call("gui.scroll.position");
        a.test("rax", "rax");
        a.jcc("e", no);
        call(a, "gtk_event_controller_scroll_get_unit", [slot(48)]);
        a.store(slot(96), "rax");
        call(a, "gtk_event_controller_get_current_event_state", [slot(48)]);
        a.store(slot(104), "rax");
        a.load("rcx", slot(56));
        a.mov("rdx", 15);
        a.call("gui.input.reserve");
        a.test("rax", "rax");
        const dropped = a.unique("dropped");
        a.jcc("e", dropped);
        for (const [src, dest] of [
            [64, E.dx],
            [72, E.dy],
            [80, E.x],
            [88, E.y],
            [96, E.value],
            [104, E.modifiers],
        ] as const) {
            a.load("r11", slot(src));
            a.store({ base: "rax", disp: dest }, "r11");
        }
        a.label(dropped);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    for (const [name, code] of [
        ["dragBegin", 16],
        ["dragUpdate", 17],
        ["dragEnd", 18],
    ] as const)
        b.fn("gui.input." + name + "Callback", 120, (a) => {
            a.store(slot(48), "rsi");
            a.storesd(slot(56), "xmm0");
            a.storesd(slot(64), "xmm1");
            const done = a.unique("done");
            a.mov("r10", "rsi");
            if (code === 16) {
                a.mov("rax", 0);
                a.store({ base: "r10", disp: C.seen }, "rax");
                a.load("rax", { base: "r10", disp: C.revision });
                a.test("rax", "rax");
                a.jcc("e", done);
                a.load("r10", { base: "r10", disp: C.owner });
                a.store(slot(72), "r10");
                a.load("rcx", { base: "r10" });
                call(a, "gtk_widget_pick", [
                    "rcx",
                    { double: slot(56) },
                    { double: slot(64) },
                    0,
                ]);
                a.test("rax", "rax");
                a.jcc("e", done);
                a.load("r10", slot(72));
                const background = a.unique("background");
                for (const field of [64, 80, 88]) {
                    a.load("r11", { base: "r10", disp: field });
                    a.cmp("rax", "r11");
                    a.jcc("e", background);
                }
                a.mov("rcx", "r10");
                a.mov("rdx", "rax");
                a.call("gui.layers.isTrack");
                a.test("rax", "rax");
                a.jcc("e", done);
                a.load("r10", slot(72));
                a.label(background);
                a.load("rcx", { base: "r10", disp: 64 });
                call(a, "gtk_widget_grab_focus", ["rcx"]);
                a.load("r10", slot(72));
                a.load("rcx", { base: "r10", disp: 64 });
                a.load("rdx", { base: "r10" });
                a.lea("r8", slot(80));
                call(a, "gtk_widget_compute_bounds", ["rcx", "rdx", "r8"]);
                a.test("rax", "rax");
                a.jcc("e", done);
                for (let axis = 0; axis < 2; axis++) {
                    a.load("rax", slot(80 + axis * 4), 32);
                    a.movqToXmm("xmm1", "rax");
                    a.cvtss2sd("xmm1", "xmm1");
                    a.movsd("xmm0", slot(56 + axis * 8));
                    a.subsd("xmm0", "xmm1");
                    a.storesd(slot(56 + axis * 8), "xmm0");
                }
                a.load("r10", slot(48));
                a.mov("rax", 1);
                a.store({ base: "r10", disp: C.seen }, "rax");
            } else {
                a.load("rax", { base: "r10", disp: C.seen });
                a.test("rax", "rax");
                a.jcc("e", done);
                if (code === 18) {
                    a.mov("rax", 0);
                    a.store({ base: "r10", disp: C.seen }, "rax");
                }
            }
            a.load("rcx", slot(48));
            a.mov("rdx", code);
            a.call("gui.input.reserve");
            a.test("rax", "rax");
            a.jcc("e", done);
            a.load("r11", slot(56));
            a.store({ base: "rax", disp: E.x }, "r11");
            a.load("r11", slot(64));
            a.store({ base: "rax", disp: E.y }, "r11");
            a.label(done);
        });
    b.fn("gui.scroll.key", 88, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.store(slot(64), "r8");
        const no = a.unique("no"),
            done = a.unique("done"),
            key = a.unique("key");
        a.mov("r10", "rcx");
        windowControl(a);
        a.load("rax", { base: "r10", disp: C.revision });
        a.test("rax", "rax");
        a.jcc("e", no);
        a.and("r8", 0x1c00000c);
        a.test("r8", "r8");
        a.jcc("ne", no);
        for (const value of [
            65360, 65361, 65362, 65363, 65364, 65365, 65366, 65367,
        ]) {
            a.cmp("rdx", value);
            a.jcc("e", key);
        }
        a.jmp(no);
        a.label(key);
        a.load("r10", slot(48));
        a.load("rcx", { base: "r10" });
        call(a, "gtk_window_get_focus", ["rcx"]);
        a.load("r10", slot(48));
        a.load("r11", { base: "r10", disp: 64 });
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        windowControl(a);
        a.mov("rcx", "r10");
        a.mov("rdx", 19);
        a.call("gui.input.reserve");
        const dropped = a.unique("dropped");
        a.test("rax", "rax");
        a.jcc("e", dropped);
        a.load("r11", slot(56));
        a.store({ base: "rax", disp: E.value }, "r11");
        a.label(dropped);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
}
