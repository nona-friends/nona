import type { Assembler } from "../backend/machine/context.js";
import { GuiControl as C } from "./gui-input-records.js";
import { RuntimeBuilder, slot } from "./abi.js";
import { renderCall as call } from "./gui-render-api.js";

// RCX=validated button record, RDX=borrowed packet. Return an owned, sunk
// GtkBox, zero for text-only, or -1 on failure. All fallible work is off-tree.
// GTK takes its own reference on commit; neither widgets nor textures retain
// pointers into the packet. The image is a fixed 20 logical-pixel decoration.
export function buttonContent(b: RuntimeBuilder) {
    // RCX=control, RDX=validated label. Release staged content only after
    // GTK has taken its reference, before styling the new child hierarchy.
    b.fn("gui.input.commitLabel", 72, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(64), "rdx");
        a.load("rax", { base: "rcx", disp: C.widget });
        a.store(slot(56), "rax");
        const f = (disp: number) => ({ base: "r10" as const, disp });
        a.load("r10", slot(48));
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
        call(a, "gtk_button_set_child", [slot(56), "rdx"]);
        a.load("r10", slot(48));
        a.load("rcx", f(C.content));
        a.mov("rax", 0);
        a.store(f(C.content), "rax");
        call(a, "g_object_unref", ["rcx"]);
        a.jmp(labelled);
        a.label(plainButton);
        call(a, "gtk_button_set_label", [slot(56), slot(64)]);
        // GTK names the button from this visual-label relation before its
        // LABEL property. Nona publishes the effective name below.
        call(a, "gtk_accessible_reset_relation", [slot(56), 10]); // LABELLED_BY
        a.jmp(labelled);
        a.label(notButton);
        a.cmp("rax", 12);
        a.jcc("ne", notToggle);
        call(a, "gtk_check_button_set_label", [slot(56), slot(64)]);
        a.label(notToggle);
        a.label(labelled);
    });

    b.fn("gui.input.buttonContent", 120, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.mov("rax", 0);
        for (const off of [64, 72, 80, 88, 112]) a.store(slot(off), "rax");
        const failed = a.unique("failed"),
            cleanup = a.unique("cleanup");
        a.load("rax", { base: "rcx", disp: 124 }, 32);
        a.test("rax", "rax");
        a.jcc("e", cleanup);
        a.add("rax", "rdx");
        call(a, "g_file_new_for_path", ["rax"]);
        a.store(slot(72), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.lea("rdx", slot(88));
        call(a, "gdk_texture_new_from_file", [slot(72), "rdx"]);
        a.store(slot(80), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        call(a, "gtk_box_new", [0, 6]); // horizontal, six logical-pixel gap
        a.store(slot(64), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        call(a, "g_object_ref_sink", [slot(64)]);
        call(a, "gtk_widget_set_focusable", [slot(64), 0]);
        call(a, "gtk_image_new_from_paintable", [slot(80)]);
        a.store(slot(96), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        // Parent immediately consumes the image's floating reference; later
        // label failure can release the complete candidate through the box.
        call(a, "gtk_box_append", [slot(64), slot(96)]);
        call(a, "gtk_image_set_pixel_size", [slot(96), 20]);
        call(a, "gtk_widget_set_focusable", [slot(96), 0]);
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: 4 }, 32);
        const empty = a.unique("empty"),
            textReady = a.unique("textReady");
        a.test("rax", "rax");
        a.jcc("e", empty);
        a.load("rdx", slot(56));
        a.add("rax", "rdx");
        a.jmp(textReady);
        a.label(empty);
        a.lea("rax", { rip: "gui.input.empty" });
        a.label(textReady);
        call(a, "gtk_label_new", ["rax"]);
        a.store(slot(96), "rax");
        a.test("rax", "rax");
        a.jcc("e", failed);
        call(a, "gtk_box_append", [slot(64), slot(96)]);
        call(a, "gtk_widget_set_focusable", [slot(96), 0]);
        a.load("rax", slot(64));
        a.store(slot(112), "rax");
        a.mov("rax", 0);
        a.store(slot(64), "rax"); // transfer owned candidate to caller
        a.jmp(cleanup);
        a.label(failed);
        a.mov("rax", -1);
        a.store(slot(112), "rax");
        a.label(cleanup);
        for (const off of [64, 72, 80, 88]) {
            const skip = a.unique("skip");
            a.load("rcx", slot(off));
            a.test("rcx", "rcx");
            a.jcc("e", skip);
            call(a, off === 88 ? "g_error_free" : "g_object_unref", ["rcx"]);
            a.label(skip);
        }
        a.load("rax", slot(112));
    });
}

export function prepareButtonContent(
    a: Assembler,
    control: number,
    record: number,
    packet: number,
    failed: string,
) {
    const noContent = a.unique("noContent");
    a.load("r10", slot(control));
    a.load("rax", { base: "r10", disp: C.kind });
    a.cmp("rax", 10);
    a.jcc("ne", noContent);
    a.load("rcx", slot(record));
    a.load("rdx", slot(packet));
    a.call("gui.input.buttonContent");
    a.cmp("rax", -1);
    a.jcc("e", failed);
    a.load("r10", slot(control));
    a.store({ base: "r10", disp: C.content }, "rax");
    a.label(noContent);
}

export const GuiChooser = {
    size: 128,
    state: 0,
    request: 8,
    owner: 16,
    generation: 24,
    dialog: 32,
    cancellable: 40,
    path: 48,
    cancelled: 56,
    error: 64,
} as const;
