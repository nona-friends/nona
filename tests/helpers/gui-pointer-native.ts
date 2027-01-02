// CPU probes execute production routing, callbacks and scene transactions. GTK
// services are replaced; these do not claim desktop/compositor acceptance.
import { RuntimeBuilder, slot, failIf } from "../../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../../src/runtime/function-builtin.js";
import { guiControlProbe } from "./gui-controls-native.js";

export function guiPointerProbe(
    source: string,
    stress: boolean,
    options: {
        failSecondRecording?: boolean;
        layered?: boolean;
        transform?: [number, number];
        canvasOffset?: [number, number];
    } = {},
) {
    const program = guiControlProbe(source, stress, {
        fixedClock: true,
        layered: options.layered,
        failSecondRecording: options.failSecondRecording,
    });
    const b = new RuntimeBuilder();
    b.bundle = program;
    b.data("gui.test.pointerArena", new Uint8Array(1024 * 1024), ".data");
    b.data("gui.test.pointerUsed", new Uint8Array(8), ".data");
    b.data("gui.test.pointerFail", new Uint8Array(8), ".data");
    b.data(
        "gui.test.pointerTransform",
        new Uint8Array(new Float64Array(options.transform || [0, 0]).buffer),
    );
    b.data(
        "gui.test.pointerCanvasOffset",
        new Uint8Array(new Float64Array(options.canvasOffset || [0, 0]).buffer),
    );
    function replace(
        name: string,
        body: Parameters<RuntimeBuilder["fn"]>[2],
        frame = 40,
    ) {
        const symbol = "gui.test." + name;
        program.fragments = program.fragments.filter((f) => f.name !== symbol);
        program.functions = program.functions.filter((f) => f.begin !== symbol);
        b.fn(symbol, frame, body);
    }
    const symbol = "gui.test.g_try_malloc0";
    program.fragments = program.fragments.filter((f) => f.name !== symbol);
    program.functions = program.functions.filter((f) => f.begin !== symbol);
    b.fn(symbol, 8, (a) => {
        const allocate = a.unique("allocate"),
            done = a.unique("done");
        a.load("rax", { rip: "gui.test.pointerFail" });
        a.test("rax", "rax");
        a.jcc("e", allocate);
        a.mov("rax", 0);
        a.store({ rip: "gui.test.pointerFail" }, "rax");
        a.jmp(done);
        a.label(allocate);
        a.load("rax", { rip: "gui.test.pointerUsed" });
        a.mov("r10", "rax");
        a.add("r10", "rdi");
        a.cmp("r10", 1024 * 1024);
        failIf(a, "a");
        a.store({ rip: "gui.test.pointerUsed" }, "r10");
        a.lea("r10", { rip: "gui.test.pointerArena" });
        a.add("rax", "r10");
        a.label(done);
    });
    for (const query of [
        "gtk_widget_get_display",
        "gdk_display_get_default_seat",
        "gdk_seat_get_pointer",
    ])
        replace(query, (a) => a.mov("rax", 0x6000));
    replace("gdk_device_get_modifier_state", (a) => a.mov("rax", 5));

    replace("gdk_event_get_event_type", (a) => a.load("rax", { base: "rdi" }));
    replace("gtk_native_get_surface", (a) => a.mov("rax", 3));
    replace("gdk_event_get_surface", (a) => {
        // The layered probe uses a synthetic extra button on a popup surface.
        a.mov("rax", 3);
        if (options.layered) {
            const canvas = a.unique("canvas");
            a.load("r10", { base: "rdi", disp: 24 });
            a.cmp("r10", 9);
            a.jcc("ne", canvas);
            a.mov("rax", 4);
            a.label(canvas);
        }
    });
    replace("gdk_button_event_get_button", (a) =>
        a.load("rax", { base: "rdi", disp: 24 }),
    );
    replace("gdk_event_get_modifier_state", (a) =>
        a.load("rax", { base: "rdi", disp: 32 }),
    );
    replace("gdk_event_get_position", (a) => {
        a.load("rax", { base: "rdi", disp: 8 });
        a.store({ base: "rsi" }, "rax");
        a.load("rax", { base: "rdi", disp: 16 });
        a.store({ base: "rdx" }, "rax");
        a.mov("rax", 1);
    });
    replace("gtk_native_get_surface_transform", (a) => {
        for (const [offset, reg] of [
            [0, "rsi"],
            [8, "rdx"],
        ] as const) {
            a.load("rax", { rip: "gui.test.pointerTransform", addend: offset });
            a.store({ base: reg }, "rax");
        }
    });
    replace("gtk_widget_compute_point", (a) => {
        for (const off of [0, 4]) {
            a.cvtss2sd("xmm0", { base: "rdx", disp: off });
            a.subsd("xmm0", {
                rip: "gui.test.pointerCanvasOffset",
                addend: off * 2,
            });
            a.cvtsd2ss("xmm0", "xmm0");
            a.movqFromXmm("rax", "xmm0");
            a.store({ base: "rcx", disp: off }, "rax", 32);
        }
        a.mov("rax", 1);
    });
    prependFunctionBuiltin(
        b,
        "gui.test.pointer",
        "guiPointer",
        6,
        "rt.globalObject",
    );
    b.fn("gui.test.pointer.code", 120, (a) => {
        a.store(slot(48), "rcx");
        a.mov("rax", 0);
        a.store(slot(96), "rax");
        const first = a.unique("first");
        a.cmp("rdx", 6);
        a.jcc("b", first);
        a.movsd("xmm0", { base: "r8", disp: 88 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(96), "rax");
        a.label(first);
        for (let i = 0; i < 5; i++) {
            a.movsd("xmm0", { base: "r8", disp: i * 16 + 8 });
            if (i === 1 || i === 2) a.storesd(slot(56 + i * 8), "xmm0");
            else {
                a.cvttsd2si("rax", "xmm0");
                a.store(slot(56 + i * 8), "rax");
            }
        }
        a.load("rax", slot(96)); // optional slot, default zero
        a.shl("rax", 7);
        a.lea("rcx", { rip: "gui.records" });
        a.add("rcx", "rax");
        a.mov("rdx", "rcx");
        a.lea("rsi", slot(56));
        a.mov("rdi", 0x6000);
        a.call("gui.pointer.eventCallback");
        a.load("rcx", slot(48));
        a.store({ base: "rcx", disp: 8 }, "rax");
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
    });
    prependFunctionBuiltin(
        b,
        "gui.test.pointerBoundary",
        "guiPointerBoundary",
        3,
        "rt.globalObject",
    );
    b.fn("gui.test.pointerBoundary.code", 56, (a) => {
        a.store(slot(48), "rcx");
        a.lea("rsi", { rip: "gui.records" });
        a.mov("rdi", 0x6000);
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.cmp("rax", 6);
        const leave = a.unique("leave"),
            done = a.unique("done");
        a.jcc("ne", leave);
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.movsd("xmm1", { base: "r8", disp: 40 });
        a.call("gui.pointer.enterCallback");
        a.jmp(done);
        a.label(leave);
        a.call("gui.pointer.leaveCallback");
        a.label(done);
        a.load("rcx", slot(48));
        a.mov("rax", 0);
        a.store({ base: "rcx" }, "rax");
    });
    prependFunctionBuiltin(
        b,
        "gui.test.pointerState",
        "guiPointerState",
        2,
        "rt.globalObject",
    );
    b.fn("gui.test.pointerState.code", 8, (a) => {
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("r9", "xmm0");
        a.mov("rax", 0);
        const first = a.unique("first");
        a.cmp("rdx", 2);
        a.jcc("b", first);
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("rax", "xmm0");
        a.label(first);
        a.shl("rax", 8);
        a.lea("r10", { rip: "gui.pointer.windows" });
        a.add("r10", "rax");
        a.add("r10", "r9");
        a.load("rax", { base: "r10" });
        a.cvtsi2sd("xmm0", "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
    });
    prependFunctionBuiltin(
        b,
        "gui.test.pointerSignal",
        "guiPointerSignal",
        2,
        "rt.globalObject",
    );
    b.fn("gui.test.pointerSignal.code", 88, (a) => {
        a.store(slot(48), "rcx");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("r9", "xmm0");
        a.mov("rax", 0);
        const first = a.unique("first");
        a.cmp("rdx", 2);
        a.jcc("b", first);
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("rax", "xmm0");
        a.label(first);
        a.shl("rax", 7);
        a.lea("rsi", { rip: "gui.records" });
        a.add("rsi", "rax");
        a.load("rdi", { base: "rsi" });
        const unmap = a.unique("unmap"),
            map = a.unique("map"),
            close = a.unique("close"),
            done = a.unique("done");
        a.cmp("r9", 0);
        a.jcc("e", unmap);
        a.cmp("r9", 1);
        a.jcc("e", map);
        a.cmp("r9", 2);
        a.jcc("e", close);
        a.mov("rax", 1);
        a.store({ rip: "gui.test.pointerFail" }, "rax");
        a.jmp(done);
        a.label(unmap);
        a.call("gui.pointer.unmapCallback");
        a.jmp(done);
        a.label(map);
        a.call("gui.pointer.mapCallback");
        a.jmp(done);
        a.label(close);
        a.call("gui.closeCallback");
        a.label(done);
        a.load("rcx", slot(48));
        a.mov("rax", 1);
        a.store({ base: "rcx" }, "rax");
    });
    return program;
}
