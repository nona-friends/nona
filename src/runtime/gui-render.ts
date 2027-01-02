import { RuntimeBuilder, slot } from "./abi.js";
import type { Assembler, Mem } from "../backend/machine/context.js";
import { guiPacketKernels } from "./gui-packet.js";
import { guiTextLayout } from "./gui-text-layout.js";
import { guiLayers } from "./gui-layers.js";
import {
    registerGuiRenderCalls,
    renderCall as call,
} from "./gui-render-api.js";

const d = (memory: Mem) => ({ double: memory });
const constant = (index: number) => ({
    rip: "gui.render.constants",
    addend: index * 8,
});
const command = (index: number) => ({
    base: "r10" as const,
    disp: 8 + index * 8,
});
const reload = (a: Assembler, offset = 72) => a.load("r10", slot(offset));
const cr = slot(64);
const record = slot(72);
const narrow = (a: Assembler) => {
    a.shl("rax", 32);
    a.shr("rax", 32);
};

/** No managed allocations, JS entry, or retained managed addresses. A candidate
 * recording is built off to the side, checked, then exchanged in one commit.
 * GTK draw callbacks only paint the committed recording. */
export function guiRendering(b: RuntimeBuilder): void {
    guiPacketKernels(b);
    guiLayers(b);
    registerGuiRenderCalls(b);
    const numbers = new Float64Array([
        0,
        0.5,
        Math.PI / 2,
        Math.PI,
        Math.PI * 1.5,
        Math.PI * 2,
        1024,
        1,
    ]);
    b.data("gui.render.constants", new Uint8Array(numbers.buffer));
    b.data("gui.render.empty", new Uint8Array(1));

    b.fn("gui.roundRect", 152, (a) => {
        a.store(cr, "rcx");
        a.store(record, "rdx");
        reload(a);
        // Clamp radius to half the smaller extent, so oversized radii remain
        // well defined for tiny/zero allocations.
        a.movsd("xmm0", command(4));
        for (const axis of [2, 3]) {
            a.movsd("xmm1", command(axis));
            a.mulsd("xmm1", constant(1));
            a.ucomisd("xmm0", "xmm1");
            const small = a.unique("small");
            a.jcc("be", small);
            a.movsd("xmm0", "xmm1");
            a.label(small);
        }
        a.storesd(slot(80), "xmm0");
        // Four centres in clockwise order.
        for (let i = 0; i < 4; i++) {
            for (let axis = 0; axis < 2; axis++) {
                const far =
                    axis === 0 ? i === 0 || i === 1 : i === 1 || i === 2;
                a.movsd("xmm0", command(axis));
                if (far) {
                    a.addsd("xmm0", command(axis + 2));
                    a.subsd("xmm0", slot(80));
                } else a.addsd("xmm0", slot(80));
                a.storesd(slot(88 + axis * 8), "xmm0");
            }
            if (i === 0) call(a, "cairo_new_path", [cr]);
            // top-right, bottom-right, bottom-left, top-left
            const starts = [4, 0, 2, 3],
                ends = [5, 2, 3, 4];
            call(a, "cairo_arc", [
                cr,
                d(slot(88)),
                d(slot(96)),
                d(slot(80)),
                d(constant(starts[i]!)),
                d(constant(ends[i]!)),
            ]);
            if (i !== 3) reload(a);
        }
        call(a, "cairo_close_path", [cr]);
    });

    // SysV GtkDrawingAreaDrawFunc(area, cr, width, height, data). The fifth
    // integer argument is R8, independently of vector arguments. Only volatile
    // registers are used, so all SysV callee-saved registers remain untouched.
    b.fn("gui.drawCallback", 56, (a) => {
        a.store(slot(40), "rsi");
        const done = a.unique("done");
        a.load("rax", { base: "r8", disp: 64 });
        a.cmp("rax", "rdi");
        a.jcc("ne", done);
        a.load("rax", { base: "r8", disp: 72 });
        a.test("rax", "rax");
        a.jcc("e", done);
        a.store(slot(48), "rax");
        call(a, "cairo_save", [slot(40)]);
        call(a, "cairo_set_source_surface", [
            slot(40),
            slot(48),
            d(constant(0)),
            d(constant(0)),
        ]);
        call(a, "cairo_paint", [slot(40)]);
        call(a, "cairo_restore", [slot(40)]);
        a.label(done);
    });

    textRenderer(b);
    guiTextLayout(b);
    imageRenderer(b);

    b.fn("gui.drawCommand", 120, (a) => {
        a.store(cr, "rcx");
        a.store(record, "rdx");
        a.store(slot(80), "r8");
        a.store(slot(88), "r9");
        a.load("rax", { base: "rdx" }, 32);
        const labels = Array.from({ length: 9 }, (_, i) =>
                a.unique("op" + (i + 1)),
            ),
            done = a.unique("done");
        labels.forEach((label, i) => {
            a.cmp("rax", i + 1);
            a.jcc("e", label);
        });
        a.mov("rax", -6);
        a.jmp(done);
        for (const [op, name] of [
            [1, "cairo_save"],
            [2, "cairo_restore"],
        ] as const) {
            a.label(labels[op - 1]!);
            call(a, name, [cr]);
            a.mov("rax", 0);
            a.jmp(done);
        }
        for (const op of [3, 4, 5]) {
            a.label(labels[op - 1]!);
            a.load("rcx", cr);
            a.load("rdx", record);
            a.call("gui.roundRect");
            if (op !== 3) {
                reload(a);
                const offset = op === 4 ? 5 : 6;
                call(a, "cairo_set_source_rgba", [
                    cr,
                    ...[0, 1, 2, 3].map((i) => d(command(offset + i))),
                ]);
                if (op === 5) {
                    reload(a);
                    call(a, "cairo_set_line_width", [cr, d(command(5))]);
                }
            }
            call(
                a,
                op === 3
                    ? "cairo_clip"
                    : op === 4
                      ? "cairo_fill"
                      : "cairo_stroke",
                [cr],
            );
            a.mov("rax", 0);
            a.jmp(done);
        }
        a.label(labels[5]!);
        a.load("rcx", cr);
        a.load("rdx", record);
        a.load("r8", slot(80));
        a.load("r9", slot(88));
        a.call("gui.drawText");
        a.jmp(done);
        a.label(labels[6]!);
        a.load("rcx", cr);
        a.load("rdx", record);
        a.load("r8", slot(80));
        a.call("gui.drawImage");
        a.jmp(done);
        a.label(labels[7]!);
        call(a, "cairo_new_path", [cr]);
        reload(a);
        call(a, "cairo_move_to", [cr, d(command(0)), d(command(1))]);
        reload(a);
        call(a, "cairo_line_to", [cr, d(command(2)), d(command(3))]);
        reload(a);
        call(a, "cairo_set_line_width", [cr, d(command(4))]);
        reload(a);
        call(a, "cairo_set_source_rgba", [
            cr,
            ...[5, 6, 7, 8].map((i) => d(command(i))),
        ]);
        call(a, "cairo_stroke", [cr]);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(labels[8]!);
        call(a, "cairo_new_path", [cr]);
        reload(a);
        call(a, "cairo_arc", [
            cr,
            d(command(0)),
            d(command(1)),
            d(command(2)),
            d(constant(0)),
            d(constant(5)),
        ]);
        reload(a);
        call(a, "cairo_set_source_rgba", [
            cr,
            ...[3, 4, 5, 6].map((i) => d(command(i))),
        ]);
        call(a, "cairo_fill", [cr]);
        a.mov("rax", 0);
        a.label(done);
    });
    sceneRenderer(b);
}

// Resolve a checked packet string to native call-local storage. Graphics APIs
// copy these strings synchronously; the packet itself is never retained.
function stringPointer(a: Assembler, field: number, dest: "rcx" | "rdx") {
    reload(a);
    a.load(dest, { base: "r10", disp: field }, 32);
    const empty = a.unique("empty"),
        ready = a.unique("ready");
    a.test(dest, dest);
    a.jcc("e", empty);
    a.load("rax", slot(80));
    a.add(dest, "rax");
    a.jmp(ready);
    a.label(empty);
    a.lea(dest, { rip: "gui.render.empty" });
    a.label(ready);
}

function textRenderer(b: RuntimeBuilder) {
    // A recording owns a short list of font environments. Keys point into the
    // checked packet only during gui.scene; compare their bytes, not offsets.
    // Different files remain isolated even when they declare the same family.
    // There is no reuse across recordings: asset changes/failures stay visible.
    // Entry: next, filename, map, config, context (40 native bytes).
    b.fn("gui.textFont", 88, (a) => {
        a.store(slot(32), "rcx");
        a.store(slot(40), "rdx");
        a.load("rax", { base: "rcx" });
        const search = a.unique("search"),
            create = a.unique("create"),
            compare = a.unique("compare"),
            next = a.unique("next"),
            found = a.unique("found"),
            fail = a.unique("fail"),
            done = a.unique("done"),
            system = a.unique("system");
        a.label(search);
        a.test("rax", "rax");
        a.jcc("e", create);
        a.store(slot(48), "rax");
        a.load("r10", { base: "rax", disp: 8 });
        a.load("r11", slot(40));
        a.label(compare);
        a.load("rcx", { base: "r10" }, 8);
        a.load("rdx", { base: "r11" }, 8);
        a.cmp("rcx", "rdx");
        a.jcc("ne", next);
        a.test("rcx", "rcx");
        a.jcc("e", found);
        a.add("r10", 1);
        a.add("r11", 1);
        a.jmp(compare);
        a.label(next);
        a.load("r10", slot(48));
        a.load("rax", { base: "r10" });
        a.jmp(search);
        a.label(create);
        call(a, "g_try_malloc0", [40]);
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.store(slot(48), "rax");
        // Link immediately so all partial initialization rolls back through the
        // same deterministic scene cleanup as successful owners.
        a.load("r10", slot(32));
        a.load("r11", { base: "r10" });
        a.store({ base: "rax" }, "r11");
        a.store({ base: "r10" }, "rax");
        a.load("rdx", slot(40));
        a.store({ base: "rax", disp: 8 }, "rdx");
        for (const [name, offset] of [
            ["pango_cairo_font_map_new", 16],
            ["FcInitLoadConfigAndFonts", 24],
        ] as const) {
            if (offset === 24) {
                a.load("r10", slot(40));
                a.load("rax", { base: "r10" }, 8);
                a.test("rax", "rax");
                a.jcc("e", system);
            }
            call(a, name, []);
            a.load("r10", slot(48));
            a.store({ base: "r10", disp: offset }, "rax");
            a.test("rax", "rax");
            a.jcc("e", fail);
        }
        a.load("r10", slot(48));
        call(a, "FcConfigAppFontAddFile", [
            { base: "r10", disp: 24 },
            slot(40),
        ]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.load("r10", slot(48));
        call(a, "pango_fc_font_map_set_config", [
            { base: "r10", disp: 16 },
            { base: "r10", disp: 24 },
        ]);
        a.label(system);
        a.load("r10", slot(48));
        call(a, "pango_font_map_create_context", [{ base: "r10", disp: 16 }]);
        a.load("r10", slot(48));
        a.store({ base: "r10", disp: 32 }, "rax");
        a.jmp(done);
        a.label(found);
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: 32 });
        a.jmp(done);
        a.label(fail);
        a.mov("rax", 0);
        a.label(done);
    });
    b.fn("gui.textFontsFree", 56, (a) => {
        a.store(slot(32), "rcx");
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.label(loop);
        a.load("r10", slot(32));
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("rax", { base: "r10" });
        a.store(slot(40), "rax");
        for (const [offset, name] of [
            [32, "g_object_unref"],
            [16, "g_object_unref"],
            [24, "FcConfigDestroy"],
        ] as const) {
            a.load("r10", slot(32));
            a.load("rcx", { base: "r10", disp: offset });
            const skip = a.unique("skip");
            a.test("rcx", "rcx");
            a.jcc("e", skip);
            call(a, name, ["rcx"]);
            a.label(skip);
        }
        call(a, "g_free", [slot(32)]);
        a.load("rax", slot(40));
        a.store(slot(32), "rax");
        a.jmp(loop);
        a.label(done);
    });
    // Shared font/layout construction. The caller owns the returned layout;
    // descriptions are released here, including partial failures.
    b.fn("gui.textCreate", 184, (a) => {
        a.store(record, "rdx");
        a.store(slot(80), "r8");
        a.store(slot(144), "r9");
        a.mov("rax", 0);
        for (const offset of [112, 120]) a.store(slot(offset), "rax");
        const fail = a.unique("fail"),
            cleanup = a.unique("cleanup"),
            done = a.unique("done");
        stringPointer(a, 124, "rdx");
        a.load("rcx", slot(144));
        a.call("gui.textFont");
        a.store(slot(104), "rax");
        a.test("rax", "rax");
        a.jcc("e", fail);
        call(a, "pango_layout_new", [slot(104)]);
        a.store(slot(112), "rax");
        a.test("rax", "rax");
        a.jcc("e", fail);
        call(a, "pango_font_description_new", []);
        a.store(slot(120), "rax");
        a.test("rax", "rax");
        a.jcc("e", fail);
        stringPointer(a, 120, "rdx");
        call(a, "pango_font_description_set_family", [slot(120), "rdx"]);
        reload(a);
        a.movsd("xmm0", command(4));
        a.mulsd("xmm0", constant(6));
        a.storesd(slot(136), "xmm0");
        call(a, "pango_font_description_set_absolute_size", [
            slot(120),
            d(slot(136)),
        ]);
        reload(a);
        a.movsd("xmm0", command(6));
        a.cvttsd2si("rdx", "xmm0");
        call(a, "pango_font_description_set_weight", [slot(120), "rdx"]);
        call(a, "pango_layout_set_font_description", [slot(112), slot(120)]);
        stringPointer(a, 4, "rdx");
        call(a, "pango_layout_set_text", [slot(112), "rdx", -1]);
        a.jmp(cleanup);
        a.label(fail);
        a.load("rcx", slot(112));
        a.test("rcx", "rcx");
        const noLayout = a.unique("noLayout");
        a.jcc("e", noLayout);
        call(a, "g_object_unref", ["rcx"]);
        a.label(noLayout);
        a.mov("rax", 0);
        a.store(slot(112), "rax");
        a.label(cleanup);
        a.load("rcx", slot(120));
        a.test("rcx", "rcx");
        a.jcc("e", done);
        call(a, "pango_font_description_free", ["rcx"]);
        a.label(done);
        a.load("rax", slot(112));
    });
    b.fn("gui.drawText", 184, (a) => {
        a.store(cr, "rcx");
        a.store(record, "rdx");
        a.store(slot(80), "r8");
        a.store(slot(144), "r9");
        const plain = a.unique("plain"),
            finished = a.unique("finished");
        a.load("rax", { base: "rdx", disp: 96 });
        a.test("rax", "rax");
        a.jcc("e", plain);
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.call("gui.layoutText");
        a.jmp(finished);
        a.label(plain);
        // Layout, description and result are line-local. The map, config and
        // context belong to the candidate recording, never GTK or managed GC.
        a.mov("rax", 0);
        for (const offset of [112, 120, 128]) a.store(slot(offset), "rax");
        const fail = a.unique("fail"),
            cleanup = a.unique("cleanup");
        a.call("gui.textCreate");
        a.store(slot(112), "rax");
        a.test("rax", "rax");
        a.jcc("e", fail);
        reload(a);
        // Match shared layout: padding can consume all content width even
        // while the border-box clip still leaves room for visible glyphs.
        a.movsd("xmm0", command(2));
        a.ucomisd("xmm0", constant(0));
        a.jcc("e", cleanup);
        const ungrouped = a.unique("ungrouped");
        a.movsd("xmm0", command(10));
        a.ucomisd("xmm0", constant(0));
        a.jcc("be", cleanup);
        a.ucomisd("xmm0", constant(7));
        a.jcc("ae", ungrouped);
        call(a, "cairo_push_group", [cr]);
        a.label(ungrouped);
        reload(a);
        call(a, "cairo_move_to", [cr, d(command(0)), d(command(1))]);
        reload(a);
        call(a, "cairo_set_source_rgba", [
            cr,
            ...[7, 8, 9].map((i) => d(command(i))),
            d(constant(7)),
        ]);
        call(a, "pango_cairo_show_layout", [cr, slot(112)]);
        reload(a);
        a.movsd("xmm0", command(10));
        a.ucomisd("xmm0", constant(7));
        a.jcc("ae", cleanup);
        call(a, "cairo_pop_group_to_source", [cr]);
        reload(a);
        call(a, "cairo_paint_with_alpha", [cr, d(command(10))]);
        a.jmp(cleanup);
        a.label(fail);
        a.mov("rax", -6);
        a.store(slot(128), "rax");
        a.label(cleanup);
        for (const [offset, name] of [
            [120, "pango_font_description_free"],
            [112, "g_object_unref"],
        ] as const) {
            a.load("rcx", slot(offset));
            a.test("rcx", "rcx");
            const skip = a.unique("skip");
            a.jcc("e", skip);
            call(a, name, ["rcx"]);
            a.label(skip);
        }
        a.load("rax", slot(128));
        a.label(finished);
    });
}

function imageRenderer(b: RuntimeBuilder) {
    b.fn("gui.drawImage", 168, (a) => {
        a.store(cr, "rcx");
        a.store(record, "rdx");
        a.store(slot(80), "r8");
        stringPointer(a, 4, "rcx");
        call(a, "cairo_image_surface_create_from_png", ["rcx"]);
        a.store(slot(88), "rax");
        const fail = a.unique("fail"),
            cleanup = a.unique("cleanup"),
            scaled = a.unique("scaled"),
            cover = a.unique("cover"),
            xScale = a.unique("xScale");
        call(a, "cairo_surface_status", [slot(88)]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("ne", fail);
        for (const [name, axis, offset] of [
            ["cairo_image_surface_get_width", 2, 96],
            ["cairo_image_surface_get_height", 3, 104],
        ] as const) {
            call(a, name, [slot(88)]);
            a.shl("rax", 32);
            a.sar("rax", 32);
            a.cmp("rax", 0);
            a.jcc("le", fail);
            a.cvtsi2sd("xmm1", "rax");
            a.storesd(slot(offset + 16), "xmm1");
            reload(a);
            a.movsd("xmm0", command(axis));
            a.divsd("xmm0", "xmm1");
            a.storesd(slot(offset), "xmm0");
        }
        reload(a);
        a.movsd("xmm0", command(4));
        a.cvttsd2si("rax", "xmm0");
        a.cmp("rax", 2);
        a.jcc("e", scaled);
        a.cmp("rax", 1);
        a.jcc("e", cover);
        a.movsd("xmm0", slot(96));
        a.ucomisd("xmm0", slot(104));
        a.jcc("be", xScale);
        a.movsd("xmm0", slot(104));
        a.jmp(xScale);
        a.label(cover);
        a.movsd("xmm0", slot(96));
        a.ucomisd("xmm0", slot(104));
        a.jcc("ae", xScale);
        a.movsd("xmm0", slot(104));
        a.label(xScale);
        a.storesd(slot(96), "xmm0");
        a.storesd(slot(104), "xmm0");
        a.label(scaled);
        // Skip a zero-sized image: scaling a Cairo matrix by zero is invalid.
        const empty = a.unique("empty");
        for (const offset of [96, 104]) {
            a.movsd("xmm0", slot(offset));
            a.ucomisd("xmm0", constant(0));
            a.jcc("e", empty);
        }
        call(a, "cairo_save", [cr]);
        reload(a);
        call(a, "cairo_rectangle", [
            cr,
            d(command(0)),
            d(command(1)),
            d(command(2)),
            d(command(3)),
        ]);
        call(a, "cairo_clip", [cr]);
        // Centre contain/cover in the requested box before applying scale.
        reload(a);
        for (let axis = 0; axis < 2; axis++) {
            a.movsd("xmm0", slot(112 + axis * 8));
            a.mulsd("xmm0", slot(96 + axis * 8));
            a.movsd("xmm1", command(2 + axis));
            a.subsd("xmm1", "xmm0");
            a.mulsd("xmm1", constant(1));
            a.addsd("xmm1", command(axis));
            a.storesd(slot(128 + axis * 8), "xmm1");
        }
        call(a, "cairo_translate", [cr, d(slot(128)), d(slot(136))]);
        call(a, "cairo_scale", [cr, d(slot(96)), d(slot(104))]);
        call(a, "cairo_set_source_surface", [
            cr,
            slot(88),
            d(constant(0)),
            d(constant(0)),
        ]);
        call(a, "cairo_get_source", [cr]);
        call(a, "cairo_pattern_set_filter", ["rax", 3]);
        call(a, "cairo_paint", [cr]);
        call(a, "cairo_restore", [cr]);
        a.label(empty);
        a.mov("rax", 0);
        a.jmp(cleanup);
        a.label(fail);
        a.mov("rax", -6);
        a.label(cleanup);
        a.store(slot(144), "rax");
        call(a, "cairo_surface_destroy", [slot(88)]);
        a.load("rax", slot(144));
    });
}

function sceneRenderer(b: RuntimeBuilder) {
    b.fn("gui.scene", 232, (a) => {
        a.store(slot(64), "rcx");
        a.store(slot(72), "rdx");
        a.store(slot(80), "r8");
        a.mov("rax", 0);
        // Only roll back controls after this invocation staged them. Graphics
        // failures before prepare must not retire a previous committed scene.
        for (const offset of [
            88, 96, 104, 112, 120, 128, 160, 168, 184, 192, 200, 208, 216,
        ])
            a.store(slot(offset), "rax");
        const invalid = a.unique("invalid"),
            failed = a.unique("failed"),
            cleanup = a.unique("cleanup"),
            validated = a.unique("validated");
        a.cmp("r8", 8388608);
        a.jcc("a", invalid);
        a.load("rax", { base: "rdx", disp: 44 }, 32);
        a.cmp("rax", "r8");
        a.jcc("ne", invalid);
        // Only an all-zero width/height pair selects native stacking.
        a.load("rax", { base: "rdx", disp: 64 });
        a.store(slot(224), "rax");
        const ordinaryCanvas = a.unique("ordinaryCanvas");
        a.test("rax", "rax");
        a.jcc("e", ordinaryCanvas);
        // Interleaved full scenes require two positive GTK dimensions.
        for (const disp of [64, 68]) {
            a.load("rax", { base: "rdx", disp }, 32);
            a.sub("rax", 1);
            a.cmp("rax", 0x7ffffffe);
            a.jcc("a", invalid);
        }
        a.load("rax", { base: "rdx", disp: 48 }, 32);
        a.test("rax", "rax");
        a.jcc("ne", invalid);
        a.label(ordinaryCanvas);
        // Private packet[12]: 1 repaints an existing scene while preserving
        // committed GTK controls. The wrapper proves unchanged layout/state.
        a.load("rax", { base: "rdx", disp: 48 }, 32);
        a.cmp("rax", 1);
        a.jcc("a", invalid);
        a.load("rax", { base: "rdx", disp: 60 }, 32);
        a.cmp("rax", 4096);
        a.jcc("a", invalid);
        a.load("rax", { base: "rdx", disp: 48 }, 32);
        const fullScene = a.unique("fullScene");
        a.test("rax", "rax");
        a.jcc("e", fullScene);
        a.load("r10", slot(64));
        a.load("rax", { base: "r10", disp: 72 });
        a.test("rax", "rax");
        a.jcc("e", invalid);
        a.label(fullScene);
        a.load("rax", { base: "rdx", disp: 40 }, 32);
        a.cmp("rax", 16384);
        a.jcc("a", invalid);
        a.store(slot(104), "rax");
        a.shl("rax", 7);
        a.add("rax", 640);
        a.cmp("rax", "r8");
        a.jcc("a", invalid);
        a.store(slot(136), "rax");
        a.add("rdx", 640);
        a.store(slot(112), "rdx");
        const check = a.unique("check"),
            checked = a.unique("checked");
        a.label(check);
        a.load("rax", slot(104));
        a.test("rax", "rax");
        a.jcc("e", validated);
        a.load("r10", slot(112));
        a.load("rax", { base: "r10" }, 32);
        const notText = a.unique("notText");
        a.cmp("rax", 6);
        a.jcc("ne", notText);
        a.mov("rcx", "r10");
        a.load("rdx", slot(72));
        a.load("r8", slot(80));
        a.load("r9", slot(136));
        a.call("gui.checkText");
        a.test("rax", "rax");
        a.jcc("ne", invalid);
        a.load("r10", slot(112));
        a.load("rax", { base: "r10" }, 32);
        a.label(notText);
        a.cmp("rax", 1);
        a.jcc("b", invalid);
        a.cmp("rax", 20);
        a.jcc("a", invalid);
        // Validate the dimensions used by transparent GTK input targets
        // before allocating widgets. Controls also delimit recordings, so
        // no Cairo save stack may cross one in an interleaved submission.
        const validGeometry = a.unique("validGeometry"),
            checkDimensions = a.unique("checkDimensions");
        a.cmp("rax", 10);
        a.jcc("b", validGeometry);
        a.cmp("rax", 18);
        a.jcc("e", validGeometry);
        a.load("r11", slot(224));
        a.test("r11", "r11");
        const layered = a.unique("layered");
        a.jcc("ne", layered);
        a.cmp("rax", 19);
        a.jcc("ae", invalid);
        a.jmp(validGeometry);
        a.label(layered);
        a.lea("r11", command(2));
        a.cmp("rax", 19);
        a.jcc("ae", checkDimensions);
        a.lea("r11", command(4));
        a.cmp("rax", 15);
        a.jcc("e", checkDimensions);
        a.load("r11", slot(120));
        a.test("r11", "r11");
        a.jcc("ne", invalid);
        a.lea("r11", command(11));
        a.label(checkDimensions);
        // Layered targets are clipped and rounded outwards by layout. Never
        // let a fractional packet give GTK a smaller target than the hit table.
        for (const disp of [-16, -8, 0, 8]) {
            a.movsd("xmm0", { base: "r11", disp });
            a.cvttsd2si("rdx", "xmm0");
            a.cvtsi2sd("xmm1", "rdx");
            a.ucomisd("xmm0", "xmm1");
            a.jcc("ne", invalid);
        }
        for (const disp of [0, 8]) {
            a.load("rdx", { base: "r11", disp });
            a.test("rdx", "rdx");
            a.jcc("s", invalid);
        }
        a.label(validGeometry);
        const notSave = a.unique("notSave"),
            notRestore = a.unique("notRestore");
        a.cmp("rax", 1);
        a.jcc("ne", notSave);
        a.load("r11", slot(120));
        a.add("r11", 1);
        a.cmp("r11", 65);
        a.jcc("a", invalid);
        a.store(slot(120), "r11");
        a.label(notSave);
        a.cmp("rax", 2);
        a.jcc("ne", notRestore);
        a.load("r11", slot(120));
        a.sub("r11", 1);
        a.jcc("s", invalid);
        a.store(slot(120), "r11");
        a.label(notRestore);
        for (let i = 0; i < 14; i++) {
            // |value| <= 2^30 also rejects NaN/Infinity by bit ordering.
            a.load("rax", command(i));
            a.shl("rax", 1);
            a.shr("rax", 1);
            a.mov("r11", 0x41d0000000000000n);
            a.cmp("rax", "r11");
            a.jcc("a", invalid);
        }
        for (const offset of [4, 120, 124]) {
            a.load("rax", { base: "r10", disp: offset }, 32);
            const empty = a.unique("empty"),
                scan = a.unique("scan"),
                end = a.unique("end");
            a.test("rax", "rax");
            a.jcc("e", empty);
            a.load("r11", slot(136));
            a.cmp("rax", "r11");
            a.jcc("b", invalid);
            a.label(scan);
            a.load("r11", slot(80));
            a.cmp("rax", "r11");
            a.jcc("ae", invalid);
            a.load("rdx", slot(72));
            a.add("rdx", "rax");
            a.load("r11", { base: "rdx" }, 8);
            a.test("r11", "r11");
            a.jcc("e", end);
            a.add("rax", 1);
            a.jmp(scan);
            a.label(end);
            a.label(empty);
        }
        a.load("rax", { base: "r10" }, 32);
        // Styles are metadata on exactly one adjacent native control. Validate
        // even on recording-only submissions, which skip input preparation.
        const noStyle = a.unique("noStyle");
        a.cmp("rax", 18);
        a.jcc("ne", noStyle);
        a.load("rdx", slot(72));
        a.add("rdx", 640);
        a.cmp("r10", "rdx");
        a.jcc("e", invalid);
        a.load("rax", { base: "r10", disp: -128 }, 32);
        a.cmp("rax", 10);
        a.jcc("b", invalid);
        a.cmp("rax", 15);
        a.jcc("e", invalid);
        a.cmp("rax", 17);
        a.jcc("a", invalid);
        for (const offset of [8, 16]) {
            a.load("rax", { base: "r10", disp: offset });
            a.load("r11", { base: "r10", disp: offset - 128 });
            a.cmp("rax", "r11");
            a.jcc("ne", invalid);
        }
        a.load("rax", { base: "r10", disp: 4 }, 32);
        a.test("rax", "rax");
        a.jcc("e", invalid);
        a.load("rdx", slot(72));
        a.add("rax", "rdx");
        a.load("rax", { base: "rax" }, 8);
        a.test("rax", "rax");
        a.jcc("e", invalid);
        for (let offset = 24; offset < 128; offset += 8) {
            a.load("rax", { base: "r10", disp: offset });
            a.test("rax", "rax");
            a.jcc("ne", invalid);
        }
        a.jmp(checked);
        a.label(noStyle);
        const noSelection = a.unique("noSelection");
        a.cmp("rax", 16);
        a.jcc("b", noSelection);
        a.cmp("rax", 17);
        a.jcc("a", noSelection);
        a.movsd("xmm0", { base: "r10", disp: 56 });
        a.cvttsd2si("rdx", "xmm0");
        a.cvtsi2sd("xmm1", "rdx");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("ne", invalid);
        a.cmp("rdx", 256);
        a.jcc("a", invalid);
        a.load("rcx", { base: "r10", disp: 124 }, 32);
        const nonempty = a.unique("nonempty"),
            payloadReady = a.unique("payloadReady");
        a.test("rcx", "rcx");
        a.jcc("ne", nonempty);
        a.lea("rcx", { rip: "gui.render.empty" });
        a.jmp(payloadReady);
        a.label(nonempty);
        a.load("rax", slot(72));
        a.add("rcx", "rax");
        a.label(payloadReady);
        a.call("gui.selection.validate");
        a.test("rax", "rax");
        a.jcc("e", invalid);
        a.label(noSelection);
        // Opcode 13 extends controls with editable/wrap bits in scalar 13.
        // Prove the bounded text contract before any GTK buffer is changed.
        a.load("r10", slot(112));
        a.load("rax", { base: "r10" }, 32);
        const ordinary = a.unique("ordinary");
        a.cmp("rax", 13);
        a.jcc("ne", ordinary);
        a.movsd("xmm0", command(13));
        a.cvttsd2si("rax", "xmm0");
        a.cmp("rax", 3);
        a.jcc("a", invalid);
        a.cvtsi2sd("xmm1", "rax");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("ne", invalid);
        a.load("rcx", { base: "r10", disp: 4 }, 32);
        a.test("rcx", "rcx");
        a.jcc("e", ordinary);
        a.load("rax", slot(72));
        a.add("rcx", "rax");
        a.mov("rdx", -1);
        a.call("gui.input.textUnits");
        a.cmp("rax", 65535);
        a.jcc("a", invalid);
        a.label(ordinary);
        a.label(checked);
        a.load("rax", slot(112));
        a.add("rax", 128);
        a.store(slot(112), "rax");
        a.load("rax", slot(104));
        a.sub("rax", 1);
        a.store(slot(104), "rax");
        a.jmp(check);
        a.label(validated);
        a.load("rax", slot(120));
        a.test("rax", "rax");
        a.jcc("ne", invalid);
        call(a, "cairo_recording_surface_create", [0x3000, 0]);
        a.store(slot(88), "rax");
        call(a, "cairo_surface_status", [slot(88)]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("ne", failed);
        call(a, "cairo_create", [slot(88)]);
        a.store(slot(96), "rax");
        a.load("r10", slot(72));
        a.load("rax", { base: "r10", disp: 40 }, 32);
        a.store(slot(104), "rax");
        a.add("r10", 640);
        a.store(slot(112), "r10");
        const render = a.unique("render"),
            commit = a.unique("commit");
        a.label(render);
        a.load("rax", slot(104));
        a.test("rax", "rax");
        a.jcc("e", commit);
        const draw = a.unique("draw"),
            skipControl = a.unique("skipControl"),
            region = a.unique("region"),
            addLayer = a.unique("addLayer");
        a.load("rax", slot(224));
        a.test("rax", "rax");
        a.jcc("e", draw);
        a.load("r10", slot(112));
        a.load("rax", { base: "r10" }, 32);
        const drawing = a.unique("drawing");
        a.cmp("rax", 10);
        a.jcc("b", drawing);
        a.cmp("rax", 18);
        a.jcc("e", skipControl);
        a.cmp("rax", 20); // Wheel-only regions have no GTK target.
        a.jcc("e", skipControl);
        for (const op of [15, 19]) {
            a.cmp("rax", op);
            a.jcc("e", region);
        }
        a.load("rax", slot(208));
        a.add("rax", 1);
        a.cmp("rax", 128);
        a.jcc("a", invalid);
        a.store(slot(208), "rax");
        a.store(slot(216), "rax");
        // An insensitive wrapper can be skipped by GTK picking. Block
        // activation of earlier siblings at the same clipped allocation.
        a.load("rax", command(7));
        a.test("rax", "rax");
        a.jcc("ne", skipControl);
        a.jmp(addLayer);
        a.label(region);
        a.load("rax", slot(208));
        a.test("rax", "rax");
        a.jcc("e", skipControl);
        a.jmp(addLayer);
        a.label(drawing);
        a.load("rax", slot(216));
        a.test("rax", "rax");
        a.jcc("e", draw);
        // Finish this context before opening the next recording. Its surface
        // stays owned by the base candidate or by a node in the staged list.
        call(a, "cairo_status", [slot(96)]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("ne", failed);
        call(a, "cairo_destroy", [slot(96)]);
        a.mov("rax", 0);
        a.store(slot(96), "rax");
        a.store(slot(216), "rax");
        a.label(addLayer);
        a.load("rcx", slot(200));
        a.load("rdx", slot(208));
        a.load("r8", slot(72));
        a.load("r9", slot(112));
        a.call("gui.layers.add");
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(200), "rax");
        a.load("r10", slot(112));
        a.load("rax", { base: "r10" }, 32);
        a.cmp("rax", 10);
        a.jcc("ae", skipControl);
        call(a, "cairo_recording_surface_create", [0x3000, 0]);
        a.load("r10", slot(200));
        a.store({ base: "r10", disp: 72 }, "rax");
        call(a, "cairo_surface_status", ["rax"]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("ne", failed);
        a.load("r10", slot(200));
        call(a, "cairo_create", [{ base: "r10", disp: 72 }]);
        a.store(slot(96), "rax");
        a.label(draw);
        a.load("rcx", slot(96));
        a.load("rdx", slot(112));
        a.load("r8", slot(72));
        a.lea("r9", slot(168));
        a.load("rax", { base: "rdx" }, 32);
        a.cmp("rax", 10);
        a.jcc("ae", skipControl);
        a.call("gui.drawCommand");
        a.test("rax", "rax");
        a.jcc("ne", failed);
        a.label(skipControl);
        a.load("rax", slot(112));
        a.add("rax", 128);
        a.store(slot(112), "rax");
        a.load("rax", slot(104));
        a.sub("rax", 1);
        a.store(slot(104), "rax");
        a.jmp(render);
        a.label(commit);
        call(a, "cairo_status", [slot(96)]);
        narrow(a);
        a.test("rax", "rax");
        a.jcc("ne", failed);
        const controlsCommitted = a.unique("controlsCommitted");
        a.load("rcx", slot(64));
        a.load("rdx", slot(72));
        a.call("gui.a11y.prepare");
        a.test("rax", "rax");
        a.jcc("ne", failed);
        a.load("r10", slot(72));
        a.load("rax", { base: "r10", disp: 48 }, 32);
        a.test("rax", "rax");
        a.jcc("ne", controlsCommitted);
        a.load("rcx", slot(64));
        a.load("rdx", slot(72));
        a.call("gui.pointer.prepare");
        a.cmp("rax", -1);
        a.jcc("e", failed);
        a.store(slot(184), "rax");
        a.store(slot(192), "r8");
        a.load("rcx", slot(64));
        a.load("rdx", slot(72));
        a.call("gui.input.prepare");
        a.test("rax", "rax");
        a.jcc("ne", failed);
        a.mov("rax", 1);
        a.store(slot(160), "rax");
        a.load("r10", slot(64));
        a.load("rax", { base: "r10", disp: 64 });
        const haveArea = a.unique("haveArea");
        a.test("rax", "rax");
        a.jcc("ne", haveArea);
        call(a, "gtk_drawing_area_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("r10", slot(64));
        a.store({ base: "r10", disp: 64 }, "rax");
        a.store(slot(144), "rax");
        a.lea("rdx", { rip: "gui.drawCallback" });
        call(a, "gtk_drawing_area_set_draw_func", [
            slot(144),
            "rdx",
            slot(64),
            0,
        ]);
        a.load("r10", slot(64));
        call(a, "gtk_window_set_child", [{ base: "r10" }, slot(144)]);
        a.label(haveArea);
        a.load("rcx", slot(64));
        a.load("rdx", slot(72));
        a.call("gui.input.commit");
        a.load("rcx", slot(64));
        a.load("rdx", slot(200));
        a.call("gui.layers.commit");
        a.mov("rax", 0);
        a.store(slot(200), "rax");
        a.load("rcx", slot(64));
        a.load("rdx", slot(184));
        a.load("r8", slot(192));
        a.call("gui.pointer.commit");
        a.mov("rax", 0);
        a.store(slot(184), "rax");
        a.store(slot(160), "rax");
        a.label(controlsCommitted);
        a.load("rcx", slot(64));
        a.call("gui.a11y.commit");
        a.load("rcx", slot(64));
        a.load("rdx", slot(72));
        a.call("gui.scroll.scene");
        a.load("r10", slot(64));
        a.load("rax", { base: "r10", disp: 72 });
        a.store(slot(152), "rax");
        a.load("rax", slot(88));
        a.store({ base: "r10", disp: 72 }, "rax");
        a.mov("rax", 0);
        a.store(slot(88), "rax");
        a.load("rcx", { base: "r10", disp: 64 });
        call(a, "gtk_widget_queue_draw", ["rcx"]);
        a.load("rcx", slot(152));
        a.test("rcx", "rcx");
        const noOld = a.unique("noOld");
        a.jcc("e", noOld);
        call(a, "cairo_surface_destroy", ["rcx"]);
        a.label(noOld);
        a.jmp(cleanup);
        a.label(invalid);
        a.mov("rax", -3);
        a.store(slot(128), "rax");
        a.jmp(cleanup);
        a.label(failed);
        a.load("rax", slot(160));
        const noStaged = a.unique("noStaged");
        a.test("rax", "rax");
        a.jcc("e", noStaged);
        a.load("rcx", slot(64));
        a.call("gui.input.rollback");
        a.label(noStaged);
        a.mov("rax", -6);
        a.store(slot(128), "rax");
        a.label(cleanup);
        a.load("rcx", slot(64));
        a.call("gui.a11y.rollback");
        call(a, "g_free", [slot(184)]);
        a.load("rcx", slot(168));
        a.call("gui.textFontsFree");
        for (const [offset, name] of [
            [96, "cairo_destroy"],
            [88, "cairo_surface_destroy"],
        ] as const) {
            a.load("rcx", slot(offset));
            a.test("rcx", "rcx");
            const skip = a.unique("skip");
            a.jcc("e", skip);
            call(a, name, ["rcx"]);
            a.label(skip);
        }
        a.load("rcx", slot(200));
        a.mov("rdx", 0);
        a.call("gui.layers.free");
        a.load("rax", slot(128));
    });
}
