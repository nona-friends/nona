import { RuntimeBuilder, slot } from "./abi.js";
import { GuiControl as C } from "./gui-input-records.js";
import { renderCall as call } from "./gui-render-api.js";

export const guiAppearanceCalls = [
    ["gtk_widget_get_style_context", "p"],
    ["gtk_css_provider_new", ""],
    ["gtk_css_provider_load_from_data", "ppp"],
    ["gtk_style_context_add_provider", "ppp"],
    ["gtk_style_context_remove_provider", "pp"],
];

export function guiAppearance(b: RuntimeBuilder) {
    b.data(
        "gui.appearance.signal",
        new TextEncoder().encode("parsing-error\0"),
    );
    // SysV (provider, section, error, userData). The handler is connected
    // only for synchronous loading and never retained by a live provider.
    b.fn("gui.appearance.error", 8, (a) => {
        a.mov("rax", 1);
        a.store({ base: "rcx" }, "rax");
    });
    // RCX=control, RDX=validated control command, R8=packet, R9=records left.
    // The pending reference belongs to rollback until commit consumes it.
    b.fn("gui.appearance.prepare", 104, (a) => {
        const done = a.unique("done"),
            failed = a.unique("failed");
        a.mov("rax", 0);
        a.cmp("r9", 1);
        a.jcc("be", done);
        a.load("r11", { base: "rdx", disp: 128 }, 32);
        a.cmp("r11", 18);
        a.jcc("ne", done);
        a.store(slot(48), "rcx");
        a.load("r11", { base: "rdx", disp: 132 }, 32);
        a.add("r8", "r11");
        a.store(slot(56), "r8");
        a.store(slot(64), "rax");
        call(a, "gtk_css_provider_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(72), "rax");
        a.load("r10", slot(48));
        a.store({ base: "r10", disp: C.pendingAppearance }, "rax");
        a.lea("rdx", { rip: "gui.appearance.signal" });
        a.lea("r8", { rip: "gui.appearance.error" });
        a.lea("r9", slot(64));
        call(a, "g_signal_connect_data", [slot(72), "rdx", "r8", "r9", 0, 0]);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(80), "rax");
        call(a, "gtk_css_provider_load_from_data", [slot(72), slot(56), -1]);
        call(a, "g_signal_handler_disconnect", [slot(72), slot(80)]);
        a.load("rax", slot(64));
        a.jmp(done);
        a.label(failed);
        a.mov("rax", 1);
        a.label(done);
    });

    // RCX=control, RDX=nonzero if resetting a style or changing revision.
    b.fn("gui.appearance.commit", 56, (a) => {
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rcx", disp: C.pendingAppearance });
        const attach = a.unique("attach"),
            measure = a.unique("measure"),
            done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("ne", attach);
        a.test("rdx", "rdx");
        a.jcc("e", done);
        a.jmp(measure);
        a.label(attach);
        a.store({ base: "rcx", disp: C.appearance }, "rax");
        a.mov("rdx", 0);
        a.store({ base: "rcx", disp: C.pendingAppearance }, "rdx");
        a.load("rcx", { base: "rcx", disp: C.widget });
        a.mov("rdx", "rax");
        a.call("gui.appearance.attachTree");
        a.label(measure);
        a.load("rcx", slot(48));
        a.call("gui.selection.measurePopup");
        a.label(done);
    });
    // A widget-local provider is not inherited by descendants. Walk only this
    // control's GTK subtree (including the menu button's owned popover). Never
    // install packet CSS on the display or the shared clipping container.
    for (const attach of [true, false]) {
        const name = attach
            ? "gui.appearance.attachTree"
            : "gui.appearance.detachTree";
        b.fn(name, 72, (a) => {
            a.store(slot(48), "rcx");
            a.store(slot(56), "rdx");
            call(a, "gtk_widget_get_style_context", [slot(48)]);
            if (attach)
                call(a, "gtk_style_context_add_provider", [
                    "rax",
                    slot(56),
                    800,
                ]);
            else
                call(a, "gtk_style_context_remove_provider", ["rax", slot(56)]);
            call(a, "gtk_widget_get_first_child", [slot(48)]);
            const loop = a.unique("child"),
                done = a.unique("done");
            a.label(loop);
            a.test("rax", "rax");
            a.jcc("e", done);
            a.store(slot(64), "rax");
            a.mov("rcx", "rax");
            a.load("rdx", slot(56));
            a.call(name);
            call(a, "gtk_widget_get_next_sibling", [slot(64)]);
            a.jmp(loop);
            a.label(done);
        });
    }
    for (const field of [C.appearance, C.pendingAppearance]) {
        const committed = field === C.appearance;
        b.fn(
            committed ? "gui.appearance.detach" : "gui.appearance.discard",
            56,
            (a) => {
                const done = a.unique("done");
                a.load("rdx", { base: "rcx", disp: field });
                a.test("rdx", "rdx");
                a.jcc("e", done);
                a.mov("rax", 0);
                a.store({ base: "rcx", disp: field }, "rax");
                a.store(slot(48), "rdx");
                if (committed) {
                    a.load("rcx", { base: "rcx", disp: C.widget });
                    a.call("gui.appearance.detachTree");
                }
                call(a, "g_object_unref", [slot(48)]);
                a.label(done);
            },
        );
    }
}
