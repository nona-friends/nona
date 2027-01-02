import { RuntimeBuilder, slot } from "./abi.js";
import { GuiControl, windowControl } from "./gui-input-records.js";
import { renderCall as call } from "./gui-render-api.js";

// Layers above the base canvas are siblings of existing clipping wrappers.
// Keep only copied coordinates and a one-based control ordinal. The tail
// matches GuiRecord's drawingArea/surface pair for gui.drawCallback.
const L = {
    next: 0,
    after: 8,
    x: 16,
    y: 24,
    op: 32,
    area: 64,
    surface: 72,
    size: 80,
};
const windowLayers = 272; // synthetic window control only
const f = (disp: number) => ({ base: "r10" as const, disp });

export function guiLayers(b: RuntimeBuilder) {
    // RCX=previous head, RDX=control count, R8=packet, R9=command.
    // Return a new owned head or null, leaving the previous list intact.
    b.fn("gui.layers.add", 104, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.store(slot(64), "r8");
        a.store(slot(72), "r9");
        call(a, "g_try_malloc0", [L.size]);
        const done = a.unique("done"),
            paint = a.unique("paint"),
            ready = a.unique("ready"),
            fail = a.unique("fail");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.store(slot(80), "rax");
        a.mov("r10", "rax");
        a.load("rax", slot(48));
        a.store(f(L.next), "rax");
        a.load("rax", slot(56));
        a.store(f(L.after), "rax");
        a.load("r11", slot(72));
        a.load("rax", { base: "r11" }, 32);
        a.store(f(L.op), "rax");
        a.cmp("rax", 10);
        a.jcc("b", paint);
        // Transparent target above a native widget. GTK picking (including
        // hover and native text scrolling) must agree with capture routing.
        const geometry = a.unique("geometry"),
            pointer = a.unique("pointer");
        a.cmp("rax", 19);
        a.jcc("e", geometry);
        a.cmp("rax", 15);
        a.jcc("e", pointer);
        a.add("r11", 72);
        a.jmp(geometry);
        a.label(pointer);
        a.add("r11", 16);
        a.label(geometry);
        for (const off of [L.x, L.y]) {
            a.load("rax", { base: "r11", disp: off - 8 });
            a.store(f(off), "rax");
        }
        a.store(slot(72), "r11");
        call(a, "gtk_fixed_new", []);
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.store(slot(88), "rax");
        a.load("r10", slot(72));
        // gui.render validated integral extents from the covered edges.
        // These conversions are exact for every target in the hit table.
        a.movsd("xmm0", f(24));
        a.cvttsd2si("rdx", "xmm0");
        a.movsd("xmm0", f(32));
        a.cvttsd2si("r8", "xmm0");
        call(a, "gtk_widget_set_size_request", [slot(88), "rdx", "r8"]);
        a.jmp(ready);
        a.label(paint);
        call(a, "gtk_drawing_area_new", []);
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.store(slot(88), "rax");
        call(a, "gtk_widget_set_can_target", [slot(88), 0]);
        a.load("r10", slot(64));
        a.load("rdx", f(64), 32);
        a.load("r8", f(68), 32);
        call(a, "gtk_widget_set_size_request", [slot(88), "rdx", "r8"]);
        a.lea("rdx", { rip: "gui.drawCallback" });
        call(a, "gtk_drawing_area_set_draw_func", [
            slot(88),
            "rdx",
            slot(80),
            0,
        ]);
        a.label(ready);
        call(a, "gtk_widget_set_focusable", [slot(88), 0]);
        // GTK_ACCESSIBLE_STATE_HIDDEN. These siblings have no semantic
        // children. Only the real controls and scene peers belong in AT-SPI.
        call(a, "gtk_accessible_update_state", [slot(88), 4, 1, -1]);
        call(a, "g_object_ref_sink", [slot(88)]);
        a.load("r10", slot(80));
        a.load("rax", slot(88));
        a.store(f(L.area), "rax");
        a.mov("rax", "r10");
        a.jmp(done);
        a.label(fail);
        call(a, "g_free", [slot(80)]);
        a.mov("rax", 0);
        a.label(done);
    });

    // RCX=head, RDX=parent (null for an uncommitted list).
    b.fn("gui.layers.free", 88, (a) => {
        a.store(slot(56), "rdx");
        const loop = a.unique("loop"),
            done = a.unique("done"),
            detached = a.unique("detached"),
            target = a.unique("target");
        a.label(loop);
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.store(slot(48), "rcx");
        a.mov("r10", "rcx");
        a.load("rax", f(L.area));
        a.store(slot(64), "rax");
        a.load("rax", f(L.next));
        a.store(slot(72), "rax");
        a.load("rax", f(L.surface));
        a.store(slot(80), "rax");
        a.test("rax", "rax");
        a.jcc("e", target);
        call(a, "gtk_drawing_area_set_draw_func", [slot(64), 0, 0, 0]);
        call(a, "cairo_surface_destroy", [slot(80)]);
        a.label(target);
        a.load("rcx", slot(56));
        a.test("rcx", "rcx");
        a.jcc("e", detached);
        call(a, "gtk_fixed_remove", ["rcx", slot(64)]);
        a.label(detached);
        call(a, "g_object_unref", [slot(64)]);
        call(a, "g_free", [slot(48)]);
        a.load("rcx", slot(72));
        a.jmp(loop);
        a.label(done);
    });
    b.fn("gui.layers.isTrack", 8, (a) => {
        a.mov("r10", "rcx");
        windowControl(a);
        a.load("r10", f(windowLayers));
        const loop = a.unique("loop"),
            found = a.unique("found"),
            done = a.unique("done");
        a.mov("rax", 0);
        a.label(loop);
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("r11", f(L.area));
        a.cmp("r11", "rdx");
        a.jcc("e", found);
        a.load("r10", f(L.next));
        a.jmp(loop);
        a.label(found);
        a.load("r11", f(L.op));
        a.cmp("r11", 19);
        a.jcc("ne", done);
        a.mov("rax", 1);
        a.label(done);
    });
    // RCX=window, RDX=new head. No fallible preparation or dispatch here.
    // Reverse insertion after a common anchor restores retained paint order.
    b.fn("gui.layers.commit", 88, (a) => {
        a.store(slot(48), "rdx");
        a.mov("r10", "rcx");
        a.load("rdx", f(80));
        a.store(slot(56), "rdx");
        windowControl(a);
        a.load("rcx", f(windowLayers));
        a.load("rax", slot(48));
        a.store(f(windowLayers), "rax");
        a.call("gui.layers.free");
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.label(loop);
        a.load("r10", slot(48));
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("rax", f(L.area));
        a.store(slot(64), "rax");
        a.load("rax", f(L.after));
        a.sub("rax", 1);
        a.shl("rax", 4);
        a.lea("r11", { rip: "gui.input.pending" });
        a.add("r11", "rax");
        a.load("r11", { base: "r11" });
        a.load("rax", { base: "r11", disp: GuiControl.wrapper });
        a.store(slot(72), "rax");
        a.load("rax", f(L.next));
        a.store(slot(48), "rax");
        call(a, "gtk_fixed_put", [
            slot(56),
            slot(64),
            { double: f(L.x) },
            { double: f(L.y) },
        ]);
        call(a, "gtk_widget_insert_after", [slot(64), slot(56), slot(72)]);
        a.jmp(loop);
        a.label(done);
    });
}
