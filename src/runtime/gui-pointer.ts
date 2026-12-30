import { RuntimeBuilder, slot } from "./abi.js";
import type { Assembler } from "../backend/machine/context.js";
import { renderCall as call } from "./gui-render-api.js";
import type { GuiControl, GuiEvent } from "./gui-input.js";

// Per-window image-owned state. Tables contain only copied native scalars, never
// addresses into the borrowed scene packet or managed objects. The first 72
// bytes of a hit record match GuiControl for the bounded input FIFO's reserve.
export const GuiPointer = {
    size: 256,
    controller: 0,
    eventSignal: 8,
    unmapSignal: 16,
    owner: 24,
    generation: 32,
    table: 40,
    count: 48,
    capture: 56,
    captureEpoch: 64,
    captureButton: 72,
    hover: 80,
    hoverEpoch: 88,
    x: 96,
    y: 104,
    modifiers: 112,
    visible: 128,
    mapSignal: 136,
    widget: 144,
    crossingController: 152,
    enterSignal: 160,
    leaveSignal: 168,
    refreshInputRegion: 176,
    gtkButtonBytes: 184,
    gtkButtons: 192,
    gtkButtonCapacity: 200,
    inlineButtons: 208,
} as const;
export const GuiHit = {
    size: 128,
    x: 72,
    y: 80,
    width: 88,
    height: 96,
    capture: 104,
    layeredOp: 112, // zero in native stacking mode
} as const;
const P = GuiPointer,
    H = GuiHit;
const f = (offset: number) => ({ base: "r10" as const, disp: offset });
const gtkPointerCalls = [
    ["gtk_event_controller_legacy_new", ""],
    ["gtk_event_controller_motion_new", ""],
    ["gtk_widget_get_display", "p"],
    ["gdk_display_get_default_seat", "p"],
    ["gdk_device_get_modifier_state", "p"],
    ["gdk_event_get_event_type", "p"],
    ["gdk_event_get_position", "ppp"],
    ["gdk_event_get_surface", "p"],
    ["gdk_event_get_modifier_state", "p"],
    ["gdk_button_event_get_button", "p"],
    ["gdk_surface_set_input_region", "pp"],
    ["gtk_widget_queue_allocate", "p"],
] as const;
export const guiPointerCalls: [string, string, string][] = [
    ...gtkPointerCalls.map(([name, signature]): [string, string, string] => [
        "libgtk-4.so.1",
        name,
        signature,
    ]),
    ["libglib-2.0.so.0", "g_strcmp0", "pp"],
];

// RCX=GuiRecord -> R10=its pointer state; record size stays 128 bytes.
function pointerState(a: Assembler) {
    a.mov("r10", "rcx");
    a.lea("r11", { rip: "gui.records" });
    a.sub("r10", "r11");
    a.shl("r10", 1);
    a.lea("r11", { rip: "gui.pointer.windows" });
    a.add("r10", "r11");
}
function clear(a: Assembler) {
    a.mov("rax", 0);
    for (const off of [
        P.capture,
        P.captureEpoch,
        P.captureButton,
        P.gtkButtonBytes,
        P.hover,
        P.hoverEpoch,
    ])
        a.store(f(off), "rax");
}

export function guiPointer(
    b: RuntimeBuilder,
    C: typeof GuiControl,
    E: typeof GuiEvent,
): void {
    b.data("gui.pointer.windows", new Uint8Array(32 * P.size), ".data");
    for (const signal of ["event", "enter", "leave", "map", "unmap"])
        b.data(
            "gui.pointer." + signal,
            new TextEncoder().encode(signal + "\0"),
        );
    b.fn("gui.pointer.clear", 8, (a) => {
        pointerState(a);
        clear(a);
    });
    pointerTables(b, C);
    pointerRouting(b, C, E);
    pointerCallbacks(b);
}

function pointerTables(b: RuntimeBuilder, C: typeof GuiControl) {
    // A validated command-15 has [id, epoch, clipped x,y,w,h, capture]. Prepare
    // runs before either scene/control commit. Failure leaves all live state.
    // RAX=candidate table (0 when no eligible elements), R8=count, -1=failure.
    b.fn("gui.pointer.prepare", 136, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.load("r9", { base: "rdx", disp: 40 }, 32);
        a.add("rdx", 640);
        a.mov("r8", 0);
        a.mov("rcx", 0);
        const scan = a.unique("scan"),
            next = a.unique("next"),
            counted = a.unique("counted"),
            failed = a.unique("failed"),
            done = a.unique("done");
        a.label(scan);
        a.test("r9", "r9");
        a.jcc("e", counted);
        a.load("rax", { base: "rdx" }, 32);
        a.cmp("rax", 10);
        a.jcc("b", next);
        a.cmp("rax", 18);
        a.jcc("e", next);
        a.add("r8", 1);
        // Pointer and wheel-only bodies are mutually exclusive per element.
        const body = a.unique("body");
        a.cmp("rax", 15);
        a.jcc("e", body);
        a.cmp("rax", 20);
        a.jcc("ne", next);
        a.label(body);
        a.add("rcx", 1);
        a.label(next);
        a.add("rdx", 128);
        a.sub("r9", 1);
        a.jmp(scan);
        a.label(counted);
        a.mov("rax", 0);
        a.test("r8", "r8");
        a.jcc("e", done);
        a.test("rcx", "rcx");
        const nonempty = a.unique("nonempty");
        a.jcc("ne", nonempty);
        // A layered scene can enable its first overlay during a control
        // gesture. Keep the starting control's hit even before that update.
        a.load("r10", slot(56));
        a.load("r11", f(64), 32);
        a.test("r11", "r11");
        a.jcc("ne", nonempty);
        a.mov("r8", 0);
        a.jmp(done);
        a.label(nonempty);
        a.cmp("rcx", 4096);
        a.jcc("a", failed);
        // A viewport can also contribute two track blockers in scene order.
        a.cmp("r8", 4224 + 2 * 4096);
        a.jcc("a", failed);
        a.store(slot(64), "r8");
        a.mov("rcx", "r8");
        a.shl("rcx", 7);
        call(a, "g_try_malloc0", ["rcx"]);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(72), "rax");
        a.store(slot(80), "rax");
        a.load("r10", slot(56));
        a.load("rax", f(40), 32);
        a.store(slot(88), "rax");
        a.add("r10", 640);
        a.store(slot(96), "r10");
        const loop = a.unique("loop"),
            skip = a.unique("skip"),
            finish = a.unique("finish"),
            bad = a.unique("bad"),
            control = a.unique("control"),
            copied = a.unique("copied");
        a.label(loop);
        a.load("rax", slot(88));
        a.test("rax", "rax");
        a.jcc("e", finish);
        a.load("r10", slot(96));
        a.load("rax", f(0), 32);
        a.cmp("rax", 10);
        a.jcc("b", skip);
        a.cmp("rax", 18);
        a.jcc("e", skip);
        a.load("r11", slot(80));
        a.load("rdx", slot(56));
        a.load("rdx", { base: "rdx", disp: 64 }, 32);
        const native = a.unique("native");
        a.test("rdx", "rdx");
        a.jcc("e", native);
        a.store({ base: "r11", disp: H.layeredOp }, "rax");
        a.label(native);
        a.cmp("rax", 15);
        a.jcc("ne", control);
        for (const [arg, off] of [
            [0, C.id],
            [1, C.epoch],
            [6, H.capture],
        ] as const) {
            a.movsd("xmm0", f(8 + arg * 8));
            a.cvttsd2si("rax", "xmm0");
            a.cvtsi2sd("xmm1", "rax");
            a.ucomisd("xmm0", "xmm1");
            a.jcc("ne", bad);
            a.cmp("rax", arg === 6 ? 0 : 1);
            a.jcc("l", bad);
            a.cmp("rax", arg === 6 ? 1 : 0x7fffffff);
            a.jcc("a", bad);
            a.store({ base: "r11", disp: off }, "rax");
        }
        // Reject duplicate identities before publishing any table. Bounded by
        // the same 4096-element tree limit; ordinary routing is linear.
        a.load("r9", slot(72));
        const unique = a.unique("unique"),
            duplicate = a.unique("duplicate");
        a.label(duplicate);
        a.cmp("r9", "r11");
        a.jcc("ae", unique);
        a.load("rax", { base: "r9", disp: C.id });
        a.load("rdx", { base: "r11", disp: C.id });
        a.cmp("rax", "rdx");
        a.jcc("e", bad);
        a.add("r9", 128);
        a.jmp(duplicate);
        a.label(unique);
        for (const [arg, off] of [
            [2, H.x],
            [3, H.y],
            [4, H.width],
            [5, H.height],
        ] as const) {
            a.load("rax", f(8 + arg * 8));
            if (arg >= 4) {
                a.test("rax", "rax");
                a.jcc("s", bad);
            }
            a.store({ base: "r11", disp: off }, "rax");
        }
        a.mov("rax", 1);
        a.store({ base: "r11", disp: C.kind }, "rax");
        a.store({ base: "r11", disp: C.widget }, "rax");
        a.load("rdx", slot(48));
        a.store({ base: "r11", disp: C.owner }, "rdx");
        a.load("rax", { base: "rdx", disp: 16 });
        a.store({ base: "r11", disp: C.generation }, "rax");
        a.jmp(copied);
        a.label(control);
        // Native viewports block even when disabled. Tracks and wheel-only
        // bodies use the first four scalars instead of the control clip.
        const viewport = a.unique("viewport");
        a.cmp("rax", 19);
        a.jcc("b", viewport);
        a.sub("r10", 72);
        a.label(viewport);
        for (const [arg, off] of [
            [9, H.x],
            [10, H.y],
            [11, H.width],
            [12, H.height],
        ] as const) {
            a.load("rax", f(8 + arg * 8));
            a.store({ base: "r11", disp: off }, "rax");
        }
        a.label(copied);
        a.add("r11", 128);
        a.store(slot(80), "r11");
        a.label(skip);
        a.load("rax", slot(96));
        a.add("rax", 128);
        a.store(slot(96), "rax");
        a.load("rax", slot(88));
        a.sub("rax", 1);
        a.store(slot(88), "rax");
        a.jmp(loop);
        a.label(finish);
        a.load("rax", slot(72));
        a.load("r8", slot(64));
        a.jmp(done);
        a.label(bad);
        call(a, "g_free", [slot(72)]);
        a.label(failed);
        a.mov("rax", -1);
        a.label(done);
    });
    // Atomic publication is between native dispatches: no JS/GLib service here.
    b.fn("gui.pointer.commit", 88, (a) => {
        a.store(slot(48), "rcx");
        pointerState(a);
        a.store(slot(56), "r10");
        a.load("rax", f(P.table));
        a.store(slot(64), "rax");
        a.store(f(P.table), "rdx");
        a.store(f(P.count), "r8");
        for (const [id, epoch, capture] of [
            [P.capture, P.captureEpoch, true],
            [P.hover, P.hoverEpoch, false],
        ] as const) {
            a.load("r10", slot(56));
            a.mov("rcx", "r10");
            a.load("rdx", f(id));
            a.load("r8", f(epoch));
            a.call("gui.pointer.find");
            const keep = a.unique("keep"),
                remove = a.unique("remove");
            a.test("rax", "rax");
            a.jcc("e", remove);
            if (capture) {
                a.load("rax", { base: "rax", disp: H.capture });
                a.test("rax", "rax");
                a.jcc("e", remove);
            }
            a.jmp(keep);
            a.label(remove);
            a.load("r10", slot(56));
            a.mov("rax", 0);
            a.store(f(id), "rax");
            a.store(f(epoch), "rax");
            if (capture) a.store(f(P.captureButton), "rax");
            a.label(keep);
        }
        call(a, "g_free", [slot(64)]);
    });
    b.fn("gui.pointer.find", 8, (a) => {
        a.load("r10", { base: "rcx", disp: P.table });
        a.load("r11", { base: "rcx", disp: P.count });
        const loop = a.unique("loop"),
            next = a.unique("next"),
            none = a.unique("none"),
            done = a.unique("done");
        a.label(loop);
        a.test("r11", "r11");
        a.jcc("e", none);
        a.load("rax", f(C.kind));
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", f(C.id));
        a.cmp("rax", "rdx");
        a.jcc("ne", next);
        a.load("rax", f(C.epoch));
        a.cmp("rax", "r8");
        a.jcc("ne", next);
        a.mov("rax", "r10");
        a.jmp(done);
        a.label(next);
        a.add("r10", 128);
        a.sub("r11", 1);
        a.jmp(loop);
        a.label(none);
        a.mov("rax", 0);
        a.label(done);
    });
    // Wheel queries use the event's canvas coordinates without changing
    // pointer capture or hover. Return the winning layered opcode, or zero
    // to use ordinary GTK picking. Pointer hits return the winning record in
    // RAX for a scene target or RDX for a GTK control or track. A miss zeros both.
    for (const wheel of [false, true])
        b.fn(wheel ? "gui.pointer.wheelHit" : "gui.pointer.hit", 8, (a) => {
            if (wheel) {
                pointerState(a);
                a.mov("rcx", "r10");
                a.movsd("xmm0", { base: "rdx" });
                a.movsd("xmm1", { base: "rdx", disp: 8 });
            } else {
                a.mov("rdx", 0);
                a.movsd("xmm0", { base: "rcx", disp: P.x });
                a.movsd("xmm1", { base: "rcx", disp: P.y });
            }
            a.load("r10", { base: "rcx", disp: P.table });
            a.load("r11", { base: "rcx", disp: P.count });
            a.mov("r9", 0);
            const loop = a.unique("loop"),
                next = a.unique("next"),
                done = a.unique("done");
            a.label(loop);
            a.test("r11", "r11");
            a.jcc("e", done);
            for (const [pos, size, reg] of [
                [H.x, H.width, "xmm0"],
                [H.y, H.height, "xmm1"],
            ] as const) {
                a.movsd("xmm2", f(pos));
                a.ucomisd(reg, "xmm2");
                a.jcc("b", next);
                a.jcc("p", next);
                a.addsd("xmm2", f(size));
                a.ucomisd(reg, "xmm2");
                a.jcc("ae", next);
            }
            if (wheel) a.load("r9", f(H.layeredOp));
            else {
                a.load("rax", f(H.layeredOp));
                a.cmp("rax", 20);
                a.jcc("e", next);
                a.load("r8", f(C.kind));
                a.test("r8", "r8");
                const eligible = a.unique("eligible");
                a.jcc("ne", eligible);
                a.mov("r9", 0);
                a.mov("rdx", "r10");
                a.test("rax", "rax");
                a.jcc("e", done);
                a.jmp(next);
                a.label(eligible);
                a.mov("rdx", 0);
                a.mov("r9", "r10"); // last eligible scene hit wins
            }
            a.label(next);
            a.add("r10", 128);
            a.sub("r11", 1);
            a.jmp(loop);
            a.label(done);
            a.mov("rax", "r9");
        });
}

// Only the first 12 simultaneous buttons fit in the window record. Double
// the array on demand and reuse it across gestures until window destruction.
function growGtkButtons(a: Assembler, ordinary: string) {
    const allocated = a.unique("allocated"),
        copied = a.unique("copied");
    a.mov("rcx", "rax");
    a.add("rcx", "rax");
    a.store(slot(120), "rcx");
    call(a, "g_try_malloc0", ["rcx"]);
    a.load("r10", slot(56));
    a.test("rax", "rax");
    a.jcc("ne", allocated);
    // Cancel and hit-test this press afresh instead of forwarding an
    // untracked press whose release could reach a scene listener.
    clear(a);
    a.jmp(ordinary);
    a.label(allocated);
    a.store(slot(128), "rax");
    a.load("rdx", f(P.gtkButtons));
    a.mov("rcx", "rax");
    a.load("r8", f(P.gtkButtonBytes));
    a.call("rt.copyBytes");
    a.load("r10", slot(56));
    a.lea("rax", f(P.inlineButtons));
    a.load("rcx", f(P.gtkButtons));
    a.cmp("rcx", "rax");
    a.jcc("e", copied);
    call(a, "g_free", ["rcx"]);
    a.load("r10", slot(56));
    a.label(copied);
    a.load("r11", slot(128));
    a.store(f(P.gtkButtons), "r11");
    a.load("rax", slot(120));
    a.store(f(P.gtkButtonCapacity), "rax");
    a.load("rax", f(P.gtkButtonBytes));
    a.add("r11", "rax");
    a.load("r8", slot(72));
}

// Keep exact guint button numbers across hit-table replacements. No borrowed
// hit records or GTK objects survive dispatch. R10 = pointer state, RDX = event
// type, R8 = button (zero on motion/crossing).
function routeGtkButtons(
    a: Assembler,
    ordinary: string,
    refresh: string,
    no: string,
) {
    const scan = a.unique("scan"),
        found = a.unique("found"),
        append = a.unique("append");
    a.load("rax", f(P.gtkButtonBytes));
    a.test("rax", "rax");
    a.jcc("e", ordinary);
    a.test("r8", "r8");
    a.jcc("e", no);
    a.load("rcx", f(P.gtkButtons));
    a.mov("r11", "rcx");
    a.add("r11", "rax");
    a.label(scan);
    a.load("r9", { base: "rcx" }, 32);
    a.cmp("r9", "r8");
    a.jcc("e", found);
    a.add("rcx", 4);
    a.cmp("rcx", "r11");
    a.jcc("b", scan);
    a.cmp("rdx", 2);
    a.jcc("ne", no); // unrelated release
    a.load("r9", f(P.gtkButtonCapacity));
    a.cmp("rax", "r9");
    a.jcc("b", append);
    growGtkButtons(a, ordinary);
    a.label(append);
    a.store({ base: "r11" }, "r8", 32);
    a.add("rax", 4);
    a.store(f(P.gtkButtonBytes), "rax");
    a.jmp(no);

    // Swap the last button into the released slot. A repeated press is a
    // fresh hit test only if no other forwarded button is still held.
    a.label(found);
    a.cmp("rdx", 3);
    const remove = a.unique("remove");
    a.jcc("e", remove);
    a.cmp("rax", 4);
    a.jcc("ne", no);
    a.label(remove);
    a.sub("rax", 4);
    a.load("r9", { base: "r11", disp: -4 }, 32);
    a.store({ base: "rcx" }, "r9", 32);
    a.store(f(P.gtkButtonBytes), "rax");
    a.test("rax", "rax");
    a.jcc("ne", no);
    a.cmp("rdx", 3);
    a.jcc("e", refresh); // propagate the last release after updating hover
}

function pointerRouting(
    b: RuntimeBuilder,
    C: typeof GuiControl,
    E: typeof GuiEvent,
) {
    // RCX=pointer state, RDX=hit, R8=event code. Queue failure may clear capture;
    // callers never restore it after reserve. State precedes deferred listeners.
    b.fn("gui.pointer.emit", 88, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "r8");
        a.mov("rcx", "rdx");
        a.mov("rdx", "r8");
        a.call("gui.input.reserve");
        const done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r10", slot(48));
        for (const [src, dest] of [
            [P.x, E.x],
            [P.y, E.y],
            [P.modifiers, E.modifiers],
        ] as const) {
            a.load("r11", f(src));
            a.store({ base: "rax", disp: dest }, "r11");
        }
        a.load("r11", slot(56));
        const value = a.unique("value");
        a.cmp("r11", 11);
        a.jcc("e", value);
        a.cmp("r11", 13);
        a.jcc("ne", done);
        a.label(value);
        a.load("r11", { base: "r10", disp: 120 });
        a.store({ base: "rax", disp: E.value }, "r11");
        a.label(done);
    });
    b.fn("gui.pointer.hover", 104, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.mov("r10", "rcx");
        a.mov("r9", 0);
        a.mov("r8", 0);
        const compare = a.unique("compare"),
            done = a.unique("done"),
            leave = a.unique("leave"),
            enter = a.unique("enter");
        a.test("rdx", "rdx");
        a.jcc("e", compare);
        a.load("r9", { base: "rdx", disp: C.id });
        a.load("r8", { base: "rdx", disp: C.epoch });
        a.label(compare);
        a.store(slot(64), "r9");
        a.store(slot(72), "r8");
        a.load("rax", f(P.hover));
        a.cmp("rax", "r9");
        a.jcc("ne", leave);
        a.load("rax", f(P.hoverEpoch));
        a.cmp("rax", "r8");
        a.jcc("e", done);
        a.label(leave);
        a.load("rdx", f(P.hover));
        a.load("r8", f(P.hoverEpoch));
        a.call("gui.pointer.find");
        a.test("rax", "rax");
        a.jcc("e", enter);
        a.load("rcx", slot(48));
        a.mov("rdx", "rax");
        a.mov("r8", 24);
        a.call("gui.pointer.emit");
        a.label(enter);
        a.load("r10", slot(48));
        a.load("rax", slot(64));
        a.store(f(P.hover), "rax");
        a.load("rax", slot(72));
        a.store(f(P.hoverEpoch), "rax");
        a.load("rdx", slot(56));
        a.test("rdx", "rdx");
        a.jcc("e", done);
        a.load("rcx", slot(48));
        a.mov("r8", 23);
        a.call("gui.pointer.emit");
        a.label(done);
    });
    // Internal scalar ABI: RCX=window, RDX=GdkEventType, R8=button,
    // R9=GdkModifierType, XMM4/5=window logical x/y. RAX=consume GTK dispatch.
    b.fn("gui.pointer.route", 168, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(64), "rdx");
        a.store(slot(72), "r8");
        a.store(slot(80), "r9");
        a.storesd(slot(88), "xmm4");
        a.storesd(slot(96), "xmm5");
        pointerState(a);
        a.store(slot(56), "r10");
        const no = a.unique("no"),
            cancel = a.unique("cancel"),
            motion = a.unique("motion"),
            supported = a.unique("supported"),
            ordinary = a.unique("ordinary"),
            refresh = a.unique("refresh"),
            target = a.unique("target"),
            after = a.unique("after"),
            done = a.unique("done");
        a.load("rax", { base: "rcx" });
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("rax", { base: "rcx", disp: 24 });
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.load("rax", { base: "rcx", disp: 16 });
        a.load("r11", f(P.generation));
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        a.load("rax", f(P.visible));
        a.test("rax", "rax");
        a.jcc("e", no);
        a.cmp("rdx", 16);
        a.jcc("e", cancel);
        for (const type of [1, 2, 3, 6, 7]) {
            a.cmp("rdx", type);
            a.jcc("e", supported);
        }
        a.jmp(no);
        a.label(cancel);
        clear(a);
        a.jmp(no);
        a.label(supported);
        for (const [src, dest] of [
            [88, P.x],
            [96, P.y],
            [80, P.modifiers],
            [72, 120],
        ] as const) {
            a.load("rax", slot(src));
            a.store(f(dest), "rax");
        }
        routeGtkButtons(a, ordinary, refresh, no);
        a.label(ordinary);
        a.mov("rcx", "r10");
        a.load("rdx", f(P.capture));
        a.load("r8", f(P.captureEpoch));
        a.call("gui.pointer.find");
        a.test("rax", "rax");
        a.jcc("ne", target);
        a.load("rax", slot(64));
        a.cmp("rax", 7);
        a.mov("rax", 0);
        a.jcc("e", motion);
        a.load("rcx", slot(56));
        a.call("gui.pointer.hit");
        a.test("rdx", "rdx");
        a.jcc("e", motion);
        a.load("r11", slot(64));
        a.cmp("r11", 2);
        a.jcc("ne", motion);
        a.load("r11", slot(72));
        // Controls listen to every button. GtkGestureDrag uses only primary.
        const own = a.unique("own");
        a.test("r11", "r11");
        a.jcc("e", motion);
        a.cmp("r11", 1);
        a.jcc("e", own);
        a.load("r10", { base: "rdx", disp: H.layeredOp });
        a.cmp("r10", 19);
        a.jcc("e", motion);
        a.label(own);
        a.load("r10", slot(56));
        a.load("rcx", f(P.gtkButtons));
        a.store({ base: "rcx" }, "r11", 32);
        a.mov("r11", 4);
        a.store(f(P.gtkButtonBytes), "r11");
        a.label(motion);
        a.store(slot(104), "rax");
        a.load("rcx", slot(56));
        a.mov("rdx", "rax");
        a.call("gui.pointer.hover");
        a.load("rax", slot(104));
        a.test("rax", "rax");
        a.jcc("e", no);
        a.label(target);
        a.store(slot(104), "rax");
        a.load("rdx", slot(64));
        a.cmp("rdx", 6);
        a.jcc("e", no);
        a.cmp("rdx", 7);
        a.jcc("e", no);
        const press = a.unique("press"),
            release = a.unique("release"),
            emit = a.unique("emit");
        a.cmp("rdx", 2);
        a.jcc("e", press);
        a.cmp("rdx", 3);
        a.jcc("e", release);
        a.mov("r8", 22);
        a.jmp(emit);
        a.label(press);
        a.load("r10", slot(56));
        a.load("rax", f(P.capture));
        a.test("rax", "rax");
        a.jcc("ne", after);
        a.load("r11", slot(104));
        a.load("rax", { base: "r11", disp: H.capture });
        a.test("rax", "rax");
        a.jcc("e", after);
        a.load("rax", { base: "r11", disp: C.id });
        a.store(f(P.capture), "rax");
        a.load("rax", { base: "r11", disp: C.epoch });
        a.store(f(P.captureEpoch), "rax");
        a.load("rax", slot(72));
        a.store(f(P.captureButton), "rax");
        a.label(after);
        a.mov("r8", 11);
        a.jmp(emit);
        a.label(release);
        a.mov("r8", 13);
        a.label(emit);
        a.load("rcx", slot(56));
        a.load("rdx", slot(104));
        a.call("gui.pointer.emit");
        // Release/cancellation cleanup is unconditional, including queue overflow.
        a.load("rax", slot(64));
        a.cmp("rax", 3);
        const consumed = a.unique("consumed");
        a.jcc("ne", consumed);
        a.load("r10", slot(56));
        a.load("rax", f(P.captureButton));
        a.load("r11", slot(72));
        a.cmp("rax", "r11");
        a.jcc("ne", consumed);
        a.mov("rax", 0);
        for (const off of [P.capture, P.captureEpoch, P.captureButton])
            a.store(f(off), "rax");
        a.mov("rax", 1);
        a.label(refresh);
        a.store(slot(112), "rax"); // only a scene capture consumes the release
        a.mov("rcx", "r10");
        a.call("gui.pointer.hit");
        a.load("rcx", slot(56));
        a.mov("rdx", "rax");
        a.call("gui.pointer.hover");
        a.load("rax", slot(112));
        a.jmp(done);
        a.label(consumed);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
}

function pointerCallbacks(b: RuntimeBuilder) {
    b.data(
        "gui.pointer.waylandDisplay",
        new TextEncoder().encode("GdkWaylandDisplay\0"),
    );
    b.fn("gui.pointer.hide", 72, (a) => {
        a.store(slot(48), "rcx");
        pointerState(a);
        clear(a);
        a.mov("rax", 0);
        a.store(f(P.visible), "rax");
        a.load("r10", slot(48));
        a.load("rcx", f(0));
        call(a, "gtk_widget_set_visible", ["rcx", 0]);

        // A remapped Wayland surface needs its input region committed again.
        // Drop the cached region while hidden so GTK's next allocation writes
        // its normal decoration-aware region, even at the same dimensions.
        a.load("r10", slot(48));
        call(a, "gtk_native_get_surface", [f(0)]);
        const done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.store(slot(56), "rax");
        call(a, "gdk_surface_get_display", ["rax"]);
        call(a, "g_type_name_from_instance", ["rax"]);
        a.lea("rdx", { rip: "gui.pointer.waylandDisplay" });
        call(a, "g_strcmp0", ["rax", "rdx"]);
        a.shl("rax", 32);
        a.test("rax", "rax");
        a.jcc("ne", done);
        call(a, "gdk_surface_set_input_region", [slot(56), 0]);
        a.load("rcx", slot(48));
        pointerState(a);
        a.mov("rax", 1);
        a.store(f(P.refreshInputRegion), "rax");
        a.label(done);
    });
    // RCX=GuiRecord, RDX=logical widget point, R8=canvas result (Graphene floats).
    b.fn("gui.pointer.canvasPoint", 40, (a) => {
        a.mov("r9", "r8");
        a.mov("r8", "rdx");
        a.load("rdx", { base: "rcx", disp: 64 });
        a.mov("rax", 0);
        a.test("rdx", "rdx");
        const done = a.unique("done");
        a.jcc("e", done);
        a.load("rcx", { base: "rcx" });
        call(a, "gtk_widget_compute_point", ["rcx", "rdx", "r8", "r9"]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.label(done);
    });
    b.fn("gui.pointer.eventCallback", 152, (a) => {
        // SysV controller,event,data. Read GDK synchronously; no borrowed event
        // or surface pointer survives this callback. Capture phase precedes GTK
        // control handling, so a captured release cannot activate an overlay.
        a.store(slot(48), "rdx");
        a.store(slot(56), "rsi");
        call(a, "gdk_event_get_event_type", [slot(56)]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.store(slot(64), "rax");
        const dispatch = a.unique("dispatch"),
            done = a.unique("done"),
            cancel = a.unique("cancel");
        a.cmp("rax", 16);
        a.jcc("e", cancel);
        for (const type of [1, 2, 3]) {
            a.cmp("rax", type);
            a.jcc("e", dispatch);
        }
        a.mov("rax", 0);
        a.jmp(done);
        a.label(dispatch);
        // A menu popover has its own GdkSurface and coordinate space.
        // Never reinterpret its local events as canvas hits.
        call(a, "gdk_event_get_surface", [slot(56)]);
        a.store(slot(136), "rax");
        a.load("r10", slot(48));
        call(a, "gtk_native_get_surface", [f(0)]);
        a.load("r11", slot(136));
        a.cmp("rax", "r11");
        const canvasEvent = a.unique("canvasEvent");
        a.jcc("e", canvasEvent);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(canvasEvent);
        a.lea("rdx", slot(72));
        a.lea("r8", slot(80));
        call(a, "gdk_event_get_position", [slot(56), "rdx", "r8"]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.test("rax", "rax");
        const position = a.unique("position");
        a.jcc("ne", position);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(position);
        a.load("r10", slot(48));
        a.load("rcx", f(0));
        a.lea("rdx", slot(88));
        a.lea("r8", slot(96));
        call(a, "gtk_native_get_surface_transform", ["rcx", "rdx", "r8"]);
        // Match GTK's pointer focus conversion by subtracting the surface
        // origin before converting into the committed drawing canvas.
        // Graphene points contain two floats, not the two doubles above.
        for (const [position, translation, out] of [
            [72, 88, 120],
            [80, 96, 124],
        ] as const) {
            a.movsd("xmm0", slot(position));
            a.subsd("xmm0", slot(translation));
            a.cvtsd2ss("xmm0", "xmm0");
            a.movqFromXmm("rax", "xmm0");
            a.store(slot(out), "rax", 32);
        }
        a.load("rcx", slot(48));
        a.lea("rdx", slot(120));
        a.lea("r8", slot(128));
        a.call("gui.pointer.canvasPoint");
        a.test("rax", "rax");
        a.jcc("e", cancel);
        call(a, "gdk_event_get_modifier_state", [slot(56)]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.store(slot(104), "rax");
        a.mov("rax", 0);
        a.store(slot(112), "rax");
        a.load("rax", slot(64));
        const button = a.unique("button"),
            routed = a.unique("routed");
        a.cmp("rax", 2);
        a.jcc("e", button);
        a.cmp("rax", 3);
        a.jcc("ne", routed);
        a.label(button);
        call(a, "gdk_button_event_get_button", [slot(56)]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.store(slot(112), "rax");
        a.label(routed);
        a.load("rcx", slot(48));
        a.load("rdx", slot(64));
        a.load("r8", slot(112));
        a.load("r9", slot(104));
        a.cvtss2sd("xmm4", slot(128));
        a.cvtss2sd("xmm5", slot(132));
        a.call("gui.pointer.route");
        a.jmp(done);
        a.label(cancel);
        a.load("rcx", slot(48));
        a.call("gui.pointer.clear");
        a.mov("rax", 0);
        a.label(done);
    });
    // GTK consumes GDK crossing events during widget picking. Listen to
    // the window motion controller for crossings and keep the legacy
    // controller for motion and buttons, which GTK does propagate.
    b.fn("gui.pointer.crossingModifiers", 40, (a) => {
        a.load("rcx", { base: "rcx" });
        call(a, "gtk_widget_get_display", ["rcx"]);
        const done = a.unique("done");
        for (const query of [
            "gdk_display_get_default_seat",
            "gdk_seat_get_pointer",
            "gdk_device_get_modifier_state",
        ]) {
            a.test("rax", "rax");
            a.jcc("e", done);
            call(a, query, ["rax"]);
        }
        a.shl("rax", 32);
        a.shr("rax", 32);
        a.label(done);
    });
    for (const [signal, type] of [
        ["enter", 6],
        ["leave", 7],
    ] as const)
        b.fn("gui.pointer." + signal + "Callback", 88, (a) => {
            // SysV: controller in RDI, closure data in RSI. Enter receives
            // logical widget coordinates in XMM0/1; leave has no point.
            a.store(slot(48), "rsi");
            const done = a.unique("done");
            if (signal === "enter") {
                for (const [reg, offset] of [
                    ["xmm0", 56],
                    ["xmm1", 60],
                ] as const) {
                    a.cvtsd2ss(reg, reg);
                    a.movqFromXmm("rax", reg);
                    a.store(slot(offset), "rax", 32);
                }
                a.mov("rcx", "rsi");
                a.lea("rdx", slot(56));
                a.lea("r8", slot(64));
                a.call("gui.pointer.canvasPoint");
                a.test("rax", "rax");
                a.jcc("e", done);
                a.cvtss2sd("xmm0", slot(64));
                a.cvtss2sd("xmm1", slot(68));
            } else {
                a.mov("rcx", "rsi");
                pointerState(a);
                a.movsd("xmm0", f(P.x));
                a.movsd("xmm1", f(P.y));
            }
            a.storesd(slot(72), "xmm0");
            a.storesd(slot(80), "xmm1");
            a.load("rcx", slot(48));
            a.call("gui.pointer.crossingModifiers");
            a.mov("r9", "rax");
            a.load("rcx", slot(48));
            a.mov("rdx", type);
            a.mov("r8", 0);
            a.movsd("xmm4", slot(72));
            a.movsd("xmm5", slot(80));
            a.call("gui.pointer.route");
            a.label(done);
        });
    for (const [signal, visible] of [
        ["map", 1],
        ["unmap", 0],
    ] as const)
        b.fn("gui.pointer." + signal + "Callback", visible ? 40 : 8, (a) => {
            a.mov("rcx", "rsi");
            pointerState(a);
            clear(a);
            a.mov("rax", visible);
            a.store(f(P.visible), "rax");
            if (visible) {
                const done = a.unique("done");
                a.load("rax", f(P.refreshInputRegion));
                a.test("rax", "rax");
                a.jcc("e", done);
                a.mov("rax", 0);
                a.store(f(P.refreshInputRegion), "rax");
                call(a, "gtk_widget_queue_allocate", [f(P.widget)]);
                a.label(done);
            }
        });
    b.fn("gui.pointer.initialize", 88, (a) => {
        a.store(slot(48), "rcx");
        pointerState(a);
        clear(a);
        a.lea("rax", f(P.inlineButtons));
        a.store(f(P.gtkButtons), "rax");
        a.mov("rax", P.size - P.inlineButtons);
        a.store(f(P.gtkButtonCapacity), "rax");
        a.store(f(P.owner), "rcx");
        a.load("rax", { base: "rcx", disp: 16 });
        a.store(f(P.generation), "rax");
        a.load("rax", { base: "rcx" });
        a.store(f(P.widget), "rax");
        a.mov("rax", 1);
        a.store(f(P.visible), "rax");
        for (const [constructor, controller] of [
            ["gtk_event_controller_legacy_new", P.controller],
            ["gtk_event_controller_motion_new", P.crossingController],
        ] as const) {
            call(a, constructor, []);
            a.load("rcx", slot(48));
            pointerState(a);
            a.store(f(controller), "rax");
        }
        for (const [signal, target, off] of [
            ["event", P.controller, P.eventSignal],
            ["enter", P.crossingController, P.enterSignal],
            ["leave", P.crossingController, P.leaveSignal],
            ["map", P.widget, P.mapSignal],
            ["unmap", P.widget, P.unmapSignal],
        ] as const) {
            a.load("rcx", slot(48));
            pointerState(a);
            a.load("rcx", f(target));
            a.lea("rdx", { rip: "gui.pointer." + signal });
            a.lea("r8", { rip: "gui.pointer." + signal + "Callback" });
            call(a, "g_signal_connect_data", [
                "rcx",
                "rdx",
                "r8",
                slot(48),
                0,
                0,
            ]);
            a.load("rcx", slot(48));
            pointerState(a);
            a.store(f(off), "rax");
        }
        for (const controller of [P.controller, P.crossingController]) {
            a.load("rcx", slot(48));
            pointerState(a);
            a.load("rax", f(controller));
            a.store(slot(56), "rax");
            call(a, "gtk_event_controller_set_propagation_phase", [
                slot(56),
                1,
            ]);
            a.load("r10", slot(48));
            a.load("rcx", f(0));
            call(a, "gtk_widget_add_controller", ["rcx", slot(56)]);
        }
    });
    b.fn("gui.pointer.destroy", 88, (a) => {
        a.store(slot(48), "rcx");
        pointerState(a);
        a.store(slot(56), "r10");
        clear(a);
        a.load("rax", f(P.table));
        a.store(slot(64), "rax");
        a.mov("rax", 0);
        for (const off of [
            P.owner,
            P.generation,
            P.table,
            P.count,
            P.visible,
            P.refreshInputRegion,
        ])
            a.store(f(off), "rax");
        for (const [signal, widget] of [
            [P.eventSignal, P.controller],
            [P.enterSignal, P.crossingController],
            [P.leaveSignal, P.crossingController],
            [P.mapSignal, P.widget],
            [P.unmapSignal, P.widget],
        ] as const) {
            a.load("r10", slot(56));
            a.load("rdx", f(signal));
            const skip = a.unique("skip");
            a.test("rdx", "rdx");
            a.jcc("e", skip);
            a.load("rcx", f(widget));
            a.mov("rax", 0);
            a.store(f(signal), "rax");
            call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
            a.label(skip);
        }
        call(a, "g_free", [slot(64)]);
        a.load("r10", slot(56));
        a.load("rcx", f(P.gtkButtons));
        a.lea("rax", f(P.inlineButtons));
        const inline = a.unique("inline");
        a.cmp("rcx", "rax");
        a.jcc("e", inline);
        a.store(f(P.gtkButtons), "rax");
        call(a, "g_free", ["rcx"]);
        a.label(inline);
    });
}
