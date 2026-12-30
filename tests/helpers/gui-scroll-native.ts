// Execute production SysV callbacks and the native FIFO against scalar GTK
// doubles. These probes check ABI/transport, not real compositor input.
import { RuntimeBuilder, slot, failIf } from "../../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../../src/runtime/function-builtin.js";
import { guiControlProbe } from "./gui-controls-native.js";
import { guiPointerProbe } from "./gui-pointer-native.js";
import type { Assembler } from "../../src/backend/machine/context.js";

export function guiScrollProbe(
    source: string,
    stress: boolean,
    layered = false,
    drag: [x: number, y: number, dx: number, dy: number] = [202, 16, 0, 1000],
) {
    const canvasOffset: [number, number] = [7, 11];
    const program = layered
            ? guiPointerProbe(source, stress, { layered, canvasOffset })
            : guiControlProbe(source, stress),
        b = new RuntimeBuilder();
    b.bundle = program;
    function replace(name: string, body: (a: Assembler) => void) {
        const symbol = "gui.test." + name;
        program.fragments = program.fragments.filter((f) => f.name !== symbol);
        program.functions = program.functions.filter((f) => f.begin !== symbol);
        b.fn(symbol, 8, body);
    }
    b.data(
        "gui.scroll.test.numbers",
        new Uint8Array(
            new Float64Array([0.25, 1.5, 34, 41, 3, 5, ...drag]).buffer,
        ),
    );
    const n = (i: number) => ({
        rip: "gui.scroll.test.numbers",
        addend: i * 8,
    });
    replace("gtk_event_controller_get_current_event", (a) => a.mov("rax", 1));
    replace("gtk_event_controller_scroll_get_unit", (a) => a.mov("rax", 1));
    replace("gtk_event_controller_get_current_event_state", (a) =>
        a.mov("rax", 0),
    );
    replace("gtk_widget_get_width", (a) => a.mov("rax", 200));
    replace("gtk_widget_get_height", (a) => a.mov("rax", 100));
    const nativeScroll = { rip: "gui.scroll.test.nativeScroll" };
    b.data(nativeScroll.rip, new Uint8Array(8), ".data");
    replace("gtk_widget_pick", (a) => {
        const canvas = a.unique("canvas"),
            done = a.unique("done");
        a.load("rax", nativeScroll);
        a.test("rax", "rax");
        a.jcc("e", canvas);
        for (const [arg, value] of [
            ["xmm0", 31],
            ["xmm1", 36],
        ] as const) {
            a.cvttsd2si("rax", arg);
            a.cmp("rax", value);
            a.jcc("ne", canvas);
        }
        a.mov("rax", 0x4c01);
        a.jmp(done);
        a.label(canvas);
        a.load("rax", { rip: "gui.records", addend: 64 });
        a.label(done);
    });
    replace("gtk_scrolled_window_get_type", (a) => a.mov("rax", 0x7100));
    replace("gtk_text_view_get_type", (a) => a.mov("rax", 0x7200));
    replace("gtk_scrolled_window_get_child", (a) => {
        a.cmp("rdi", 0x4c02);
        failIf(a, "ne");
        a.load("rax", nativeScroll);
        a.add("rax", 0x4c02); // GtkTextView for mode 1, GtkViewport for mode 2.
    });
    replace("g_type_check_instance_is_a", (a) => {
        a.cmp("rsi", 0x7200);
        failIf(a, "ne");
        a.xor("rax", "rax");
        a.cmp("rdi", 0x4c03);
        const done = a.unique("done");
        a.jcc("ne", done);
        a.mov("rax", 1);
        a.label(done);
    });
    replace("gtk_widget_get_ancestor", (a) => {
        const done = a.unique("done");
        a.mov("rax", 0);
        a.cmp("rdi", 0x4c01);
        a.jcc("ne", done);
        a.cmp("rsi", 0x7100);
        a.jcc("ne", done);
        a.mov("rax", 0x4c02);
        a.label(done);
    });
    b.data("gui.scroll.test.controlFocus", new Uint8Array(8), ".data");
    replace("gtk_window_get_focus", (a) => {
        const done = a.unique("done");
        a.load("rax", { rip: "gui.scroll.test.controlFocus" });
        a.test("rax", "rax");
        a.mov("rax", 0);
        a.jcc("ne", done);
        a.load("rax", { rip: "gui.records", addend: 64 });
        a.label(done);
    });
    // The wheel source and the seat pointer are distinct devices on X11.
    replace("gdk_event_get_seat", (a) => a.mov("rax", 0x60));
    replace("gdk_seat_get_pointer", (a) => {
        a.cmp("rdi", 0x60);
        failIf(a, "ne");
        a.mov("rax", 4);
    });
    replace("gtk_native_get_surface", (a) => a.mov("rax", 3));
    replace("gdk_event_get_surface", (a) => a.mov("rax", 3));
    replace("gdk_surface_get_device_position", (a) => {
        const wrongDevice = a.unique("wrongDevice"),
            done = a.unique("done");
        a.cmp("rdi", 3);
        a.jcc("ne", wrongDevice);
        a.cmp("rsi", 4);
        a.jcc("ne", wrongDevice);
        a.movsd("xmm0", n(2));
        a.storesd({ base: "rdx" }, "xmm0");
        a.movsd("xmm0", n(3));
        a.storesd({ base: "rcx" }, "xmm0");
        a.mov("rax", 1);
        a.jmp(done);
        a.label(wrongDevice);
        a.mov("rax", 0);
        a.label(done);
    });
    replace("gtk_native_get_surface_transform", (a) => {
        a.movsd("xmm0", n(4));
        a.storesd({ base: "rsi" }, "xmm0");
        a.movsd("xmm0", n(5));
        a.storesd({ base: "rdx" }, "xmm0");
    });
    replace("gtk_widget_compute_bounds", (a) => {
        const values = new Uint32Array(
            new Float32Array([...canvasOffset, 200, 100]).buffer,
        );
        for (let i = 0; i < values.length; i++) {
            a.mov("rax", values[i]!);
            a.store({ base: "rdx", disp: i * 4 }, "rax", 32);
        }
        a.mov("rax", 1);
    });
    prependFunctionBuiltin(
        b,
        "gui.scroll.test.inject",
        "guiScrollInject",
        1,
        "rt.globalObject",
    );
    b.fn("gui.scroll.test.inject.code", 88, (a) => {
        a.store(slot(48), "rcx");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("r10", "xmm0");
        a.lea("rsi", { rip: "gui.input.windows" });
        a.mov("rdi", 1);
        const done = a.unique("done");
        const key = a.unique("key");
        a.cmp("r10", 5);
        a.jcc("ne", key);
        a.mov("rax", 1);
        a.store({ rip: "gui.scroll.test.controlFocus" }, "rax");
        a.mov("rax", 0);
        a.jmp(done);
        a.label(key);
        const ordinary = a.unique("ordinary");
        a.cmp("r10", 6);
        a.jcc("ne", ordinary);
        a.mov("rax", 1);
        a.store(nativeScroll, "rax");
        a.mov("r10", 0);
        const wheel = a.unique("wheel");
        a.jmp(wheel);
        a.label(ordinary);
        a.cmp("r10", 7);
        a.jcc("ne", wheel);
        a.mov("rax", 2);
        a.store(nativeScroll, "rax");
        a.mov("r10", 0);
        a.label(wheel);
        for (const [kind, callback, x, y] of [
            [0, "wheel", 0, 1],
            [1, "dragBegin", 6, 7],
            [2, "dragUpdate", 8, 9],
            [3, "dragEnd", 8, 9],
        ] as const) {
            const next = a.unique("next");
            a.cmp("r10", kind);
            a.jcc("ne", next);
            a.movsd("xmm0", n(x));
            a.movsd("xmm1", n(y));
            a.call("gui.input." + callback + "Callback");
            a.jmp(done);
            a.label(next);
        }
        a.lea("rcx", { rip: "gui.records" });
        a.mov("rdx", 65360);
        a.mov("r8", 0);
        a.call("gui.scroll.key");
        a.label(done);
        a.load("rcx", slot(48));
        a.cvtsi2sd("xmm0", "rax");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
    return program;
}
