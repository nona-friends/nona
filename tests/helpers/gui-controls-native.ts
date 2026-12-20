// CPU probes execute the production callbacks, queue, scene transaction and
// chooser ownership with external GTK calls replaced. They are not GDK input.
import { RuntimeBuilder, slot, failIf } from "../../src/runtime/abi.js";
import {
    GuiControl as C,
    guiControlSlots,
} from "../../src/runtime/gui-input.js";
import { prependFunctionBuiltin } from "../../src/runtime/function-builtin.js";
import { guiProbe, guiProbeAccessibilityObject } from "./gui-native.js";
import type { Assembler } from "../../src/backend/machine/context.js";

export function guiControlProbe(
    source: string,
    stress: boolean,
    options: {
        appearanceFailAt?: number;
        layered?: boolean;
        failArea?: boolean;
        failImage?: boolean;
        poisonScene?: boolean;
        controlStrings?: string[];
        failSecondRecording?: boolean;
        fixedClock?: boolean;
        selection?: boolean;
        selectionFailRowAt?: number;
        popupHeights?: number[];
        inputText?: string;
        copyBytes?: number;
        copySlots?: number;
        verifyTextPlacement?: boolean;
    } = {},
) {
    const program = guiProbe(source, stress, {
        render: true,
        failImage: options.failImage,
    });
    const b = new RuntimeBuilder();
    b.bundle = program;
    if (options.fixedClock) {
        // CPU work-count probe only: remove wall-clock service-throttle
        // variability. Real GTK drivers and their clocks never use this option.
        const symbol = "rt.hostNow.code";
        program.fragments = program.fragments.filter((f) => f.name !== symbol);
        program.functions = program.functions.filter((f) => f.begin !== symbol);
        b.fn(symbol, 8, (a) => {
            a.mov("rax", 0);
            a.store({ base: "rcx", disp: 8 }, "rax");
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
        });
    }
    const m = (offset: number) => ({ rip: "gui.test.input", addend: offset });
    b.data("gui.test.input", new Uint8Array(288), ".data");
    b.data("gui.test.objects", new Uint8Array(65536), ".data");
    b.data(
        "gui.test.text",
        new TextEncoder().encode(
            (options.inputText ?? "日本語 e\u0301 🐈") + "\0",
        ),
        ".data",
    );
    b.data("gui.test.path", new TextEncoder().encode("/tmp/日本語\0"));
    // An unrelated error domain with code 2 must not be mistaken for a user
    // dismissal, which uses code 2 in GtkDialogError's domain.
    b.data(
        "gui.test.folderError",
        new Uint8Array(new Uint32Array([99, 2, 0, 0]).buffer),
    );
    const copySize = Math.max(
        4097,
        options.copyBytes ?? 0,
        new TextEncoder().encode(options.inputText ?? "").length + 1,
    );
    const copySlots = options.copySlots ?? 512;
    b.data("gui.test.copies", new Uint8Array(copySlots * copySize), ".data");
    b.data(
        "gui.test.insert",
        new TextEncoder().encode((options.inputText ?? "x") + "\0"),
    );
    function replace(name: string, body: (a: Assembler) => void, frame = 72) {
        const symbol = "gui.test." + name;
        program.fragments = program.fragments.filter((f) => f.name !== symbol);
        program.functions = program.functions.filter((f) => f.begin !== symbol);
        b.fn(symbol, frame, body);
    }
    function bump(a: Assembler, offset: number) {
        a.load("rax", m(offset));
        a.add("rax", 1);
        a.store(m(offset), "rax");
    }
    if (options.appearanceFailAt) {
        // A widget and one internal child have distinct style contexts.
        // Count provider references independently of context attachments.
        replace("gtk_widget_get_first_child", (a) => {
            a.mov("rax", 0);
            a.mov("r10", 1);
            a.test("rdi", "r10");
            const done = a.unique("leaf");
            a.jcc("ne", done);
            a.mov("rax", "rdi");
            a.add("rax", 1);
            a.label(done);
        });
        replace("gtk_widget_get_style_context", (a) => a.mov("rax", "rdi"));
        replace("gtk_css_provider_new", (a) => {
            bump(a, 200);
            a.add("rax", 0x10000);
        });
        replace("g_signal_connect_data", (a) => {
            const other = a.unique("other"),
                done = a.unique("done");
            a.lea("rax", { rip: "gui.appearance.signal" });
            a.cmp("rsi", "rax");
            a.jcc("ne", other);
            a.store(m(232), "rdx");
            a.store(m(240), "rcx");
            a.mov("rax", 12);
            a.jmp(done);
            a.label(other);
            a.mov("rax", 11);
            a.label(done);
        });
        replace("gtk_css_provider_load_from_data", (a) => {
            const done = a.unique("done");
            a.cmp("rdi", 0x10000 + options.appearanceFailAt!);
            a.jcc("ne", done);
            a.load("rcx", m(240));
            a.load("rax", m(232));
            a.lea("r10", { rip: "gui.appearance.error" });
            a.cmp("rax", "r10");
            failIf(a, "ne");
            a.call("gui.appearance.error");
            a.label(done);
        });
        replace("gtk_style_context_add_provider", (a) => bump(a, 208));
        replace("gtk_style_context_remove_provider", (a) => {
            // Only a handle issued by gtk_css_provider_new can be detached.
            a.sub("rsi", 0x10001);
            a.load("rax", m(200));
            a.cmp("rsi", "rax");
            failIf(a, "ae");
            bump(a, 216);
        });
        replace("g_object_unref", (a) => {
            const done = a.unique("done");
            a.cmp("rdi", 0x10000);
            a.jcc("be", done);
            a.cmp("rdi", 0x11000);
            a.jcc("a", done);
            bump(a, 224);
            a.label(done);
        });
    }
    if (options.failArea)
        replace("gtk_drawing_area_new", (a) => a.mov("rax", 0));
    if (options.failSecondRecording)
        replace("cairo_status", (a) => {
            bump(a, 112);
            a.cmp("rax", 2);
            const done = a.unique("done");
            a.mov("rax", 0);
            a.jcc("ne", done);
            a.mov("rax", 1);
            a.label(done);
        });
    if (options.poisonScene) {
        const frame = program.functions.find(
            (f) => f.begin === "gui.scene",
        )!.stackAllocation;
        for (const fragment of program.fragments)
            for (const fixup of fragment.fixups)
                if (fixup.target === "gui.scene")
                    fixup.target = "gui.test.scene";
        b.fn("gui.test.scene", 40, (a) => {
            // Seed the future callee's rollback flag with nonzero stack garbage.
            // There are no intervening calls before the callee owns this word.
            a.mov("rax", 1);
            a.store(slot(160 - frame - 8), "rax");
            a.call("gui.scene");
        });
    }
    replace("gtk_widget_insert_after", (a) => {
        bump(a, 104);
        // Observe the real Nona->GTK boundary: child and previous-sibling IDs,
        // with the owning GtkFixed verified. No mock widget ordering is asserted.
        a.lea("r10", { rip: "gui.records" });
        a.mov("r11", 32);
        const parent = a.unique("parent"),
            found = a.unique("found");
        a.label(parent);
        a.load("rax", { base: "r10", disp: 80 });
        a.cmp("rax", "rsi");
        a.jcc("e", found);
        a.add("r10", 128);
        a.sub("r11", 1);
        a.jcc("ne", parent);
        failIf(a, "e");
        a.label(found);
        a.load("r10", { base: "r10", disp: 112 });
        a.mov("r11", guiControlSlots);
        a.mov("r8", 0);
        a.mov("r9", 0);
        const scan = a.unique("scan"),
            next = a.unique("next"),
            previous = a.unique("previous");
        a.label(scan);
        a.load("rax", { base: "r10" });
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", { base: "r10", disp: C.wrapper });
        a.cmp("rax", "rdi");
        a.jcc("ne", previous);
        a.load("r8", { base: "r10", disp: C.id });
        a.label(previous);
        a.cmp("rax", "rdx");
        a.jcc("ne", next);
        a.load("r9", { base: "r10", disp: C.id });
        a.label(next);
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", scan);
        if (options.layered) {
            const wrapper = a.unique("wrapper");
            a.test("r8", "r8");
            a.jcc("ne", wrapper);
            a.test("r9", "r9");
            failIf(a, "e");
            a.store(m(248), "r9");
            bump(a, 256);
            a.jmp("gui.test.insertEnd");
            a.label(wrapper);
        }
        a.test("r8", "r8");
        failIf(a, "e");
        for (const [offset, reg] of [
            [64, "r8"],
            [72, "r9"],
        ] as const) {
            a.load("rax", m(offset));
            a.mov("r10", 10);
            a.imul("rax", "r10");
            a.add("rax", reg);
            a.store(m(offset), "rax");
        }
        if (options.layered) a.label("gui.test.insertEnd");
    });
    for (const name of [
        "gtk_button_new",
        "gtk_entry_new",
        "gtk_text_view_new",
        "gtk_check_button_new",
        "gtk_fixed_new",
        "gtk_scrolled_window_new",
        "gtk_overlay_new",
        "gtk_event_controller_key_new",
        "gtk_event_controller_focus_new",
        "gtk_gesture_click_new",
        "gtk_file_filter_new",
        "g_list_store_new",
        "gtk_file_dialog_new",
        "g_cancellable_new",
    ])
        replace(name, (a) => {
            bump(a, 0);
            if (name === "gtk_text_view_new") bump(a, 120);
            a.load("rax", m(0));
            a.shl("rax", 4);
            a.lea("r10", { rip: "gui.test.objects" });
            a.add("rax", "r10");
            if (options.layered && name === "gtk_fixed_new")
                a.store(m(264), "rax");
        });
    replace("g_object_ref_sink", (a) => a.mov("rax", "rdi"));
    replace("g_utf8_validate", (a) => a.mov("rax", 1));
    replace("gtk_editable_get_text", (a) =>
        a.lea("rax", { rip: "gui.test.text" }),
    );
    replace("gtk_editable_set_text", (a) => bump(a, 8));
    replace("gtk_text_view_get_buffer", (a) => a.mov("rax", "rdi"));
    replace("gtk_text_buffer_set_text", (a) => {
        a.cmp("rdx", -1);
        failIf(a, "ne");
        bump(a, 8);
    });
    replace("gtk_text_buffer_get_text", (a) => {
        a.cmp("rcx", 1);
        failIf(a, "ne");
        a.lea("rdi", { rip: "gui.test.text" });
        a.call("gui.test.g_strdup");
    });
    replace("g_signal_stop_emission_by_name", (a) => bump(a, 128));
    replace("gtk_window_get_focus", (a) => a.load("rax", m(144)));
    replace("gtk_text_view_set_editable", (a) => a.store(m(136), "rsi"));
    replace("gtk_text_view_set_wrap_mode", (a) => a.store(m(152), "rsi"));
    replace("g_signal_handler_disconnect", (a) => {
        // The base probe counts only close handlers in guiStat(2). Observe
        // input-handler disconnections independently, preserving that counter.
        const input = a.unique("input"),
            done = a.unique("done");
        a.cmp("rsi", 11);
        a.jcc("ne", input);
        a.load("rax", { rip: "gui.test.stats", addend: 16 });
        a.add("rax", 1);
        a.store({ rip: "gui.test.stats", addend: 16 }, "rax");
        a.jmp(done);
        a.label(input);
        bump(a, 168);
        a.label(done);
    });
    // Count actual synchronous reconciliation of interactive controls.
    // Passive accessibility peers have their own native transaction probe.
    for (const name of [
        "gtk_button_set_label",
        "gtk_check_button_set_label",
        "gtk_accessible_update_property",
        "gtk_widget_set_sensitive",
        "gtk_widget_set_size_request",
        "gtk_fixed_move",
        "gtk_widget_set_visible",
    ])
        replace(name, (a) => {
            const peer = a.unique("accessibilityPeer");
            a.cmp("rdi", guiProbeAccessibilityObject);
            a.jcc("e", peer);
            bump(a, 104);
            if (options.layered && name === "gtk_widget_set_size_request") {
                // A transparent blocker is sized immediately after creation.
                a.load("rax", m(264));
                a.cmp("rax", "rdi");
                a.jcc("ne", peer);
                a.store(m(272), "rsi");
                a.store(m(280), "rdx");
            }
            a.label(peer);
        });
    if (options.verifyTextPlacement) {
        // Give the actual native children and the password's private delegate
        // distinct identities. GtkFixed may move only widgets it put itself.
        const password = { rip: "gui.test.placedPassword" },
            delegate = { rip: "gui.test.placedDelegate" },
            textview = { rip: "gui.test.placedTextview" },
            scroller = { rip: "gui.test.placedScroller" };
        for (const location of [password, delegate, textview, scroller])
            b.data(location.rip, new Uint8Array(16), ".data");
        replace("gtk_password_entry_new", (a) => a.lea("rax", password));
        replace("gtk_editable_get_delegate", (a) => a.lea("rax", delegate));
        // Password creation now requires a GtkText key controller with a
        // native IM context and one matching preedit handler.
        const controllers = 0x7100,
            keyController = 0x7200,
            imContext = 0x7300,
            keyType = 81,
            imType = 82,
            preeditSignal = 83;
        replace("gtk_widget_observe_controllers", (a) => {
            a.lea("rax", delegate);
            a.cmp("rdi", "rax");
            failIf(a, "ne");
            a.mov("rax", controllers);
        });
        replace("g_list_model_get_item", (a) => {
            a.cmp("rdi", controllers);
            failIf(a, "ne");
            a.cmp("rsi", 0);
            failIf(a, "ne");
            a.mov("rax", keyController);
        });
        replace("gtk_event_controller_key_get_type", (a) =>
            a.mov("rax", keyType),
        );
        replace("g_type_check_instance_is_a", (a) => {
            a.cmp("rdi", keyController);
            failIf(a, "ne");
            a.cmp("rsi", keyType);
            failIf(a, "ne");
            a.mov("rax", 1);
        });
        replace("gtk_event_controller_key_get_im_context", (a) => {
            a.cmp("rdi", keyController);
            failIf(a, "ne");
            a.mov("rax", imContext);
        });
        replace("gtk_im_context_get_type", (a) => a.mov("rax", imType));
        replace("g_signal_lookup", (a) => {
            a.lea("rax", { rip: "gui.secret.preedit-changed" });
            a.cmp("rdi", "rax");
            failIf(a, "ne");
            a.cmp("rsi", imType);
            failIf(a, "ne");
            a.mov("rax", preeditSignal);
        });
        const signalBlockFrame = 72;
        replace(
            "g_signal_handlers_block_matched",
            (a) => {
                a.cmp("rdi", imContext);
                failIf(a, "ne");
                a.cmp("rsi", 17); // G_SIGNAL_MATCH_ID | G_SIGNAL_MATCH_DATA
                failIf(a, "ne");
                a.cmp("rdx", preeditSignal);
                failIf(a, "ne");
                // The SysV ABI puts the seventh argument above the return address.
                a.load("r10", slot(signalBlockFrame + 8));
                a.lea("rax", delegate);
                a.cmp("r10", "rax");
                failIf(a, "ne");
                a.mov("rax", 1);
            },
            signalBlockFrame,
        );
        replace("gtk_text_view_new", (a) => a.lea("rax", textview));
        replace("gtk_scrolled_window_set_child", (a) => {
            a.lea("rax", textview);
            a.cmp("rsi", "rax");
            const done = a.unique("done");
            a.jcc("ne", done);
            a.store(scroller, "rdi");
            a.label(done);
        });
        replace("gtk_fixed_put", (a) => a.store({ base: "rsi" }, "rdi"));
        replace("gtk_widget_set_size_request", (a) => {
            a.lea("rax", delegate);
            a.cmp("rdi", "rax");
            failIf(a, "e");
            a.lea("rax", textview);
            a.cmp("rdi", "rax");
            failIf(a, "e");
            const multiline = a.unique("multiline"),
                checked = a.unique("checked"),
                done = a.unique("done");
            a.lea("rax", password);
            a.cmp("rdi", "rax");
            a.jcc("ne", multiline);
            a.cmp("rsi", 93);
            failIf(a, "ne");
            a.cmp("rdx", 41);
            failIf(a, "ne");
            a.jmp(checked);
            a.label(multiline);
            a.load("rax", scroller);
            a.cmp("rdi", "rax");
            a.jcc("ne", done);
            a.cmp("rsi", 83);
            failIf(a, "ne");
            a.cmp("rdx", 61);
            failIf(a, "ne");
            a.label(checked);
            bump(a, 176);
            a.label(done);
        });
        replace("gtk_fixed_move", (a) => {
            a.load("rax", { base: "rsi" });
            a.cmp("rdi", "rax");
            failIf(a, "ne");
            const multiline = a.unique("multiline"),
                checked = a.unique("checked"),
                done = a.unique("done");
            a.lea("rax", password);
            a.cmp("rsi", "rax");
            a.jcc("ne", multiline);
            a.cvttsd2si("rax", "xmm0");
            a.cmp("rax", -13);
            failIf(a, "ne");
            a.jmp(checked);
            a.label(multiline);
            a.load("rax", scroller);
            a.cmp("rsi", "rax");
            a.jcc("ne", done);
            a.cvttsd2si("rax", "xmm0");
            a.cmp("rax", -8);
            failIf(a, "ne");
            a.label(checked);
            bump(a, 184);
            a.label(done);
        });
    }
    if (options.controlStrings) {
        const expected = options.controlStrings;
        b.data(
            "gui.test.controlStrings",
            new TextEncoder().encode(expected.join("\0") + "\0"),
        );
        for (const name of [
            "gtk_editable_set_text",
            "gtk_text_buffer_set_text",
            "gtk_button_set_label",
            "gtk_check_button_set_label",
            "gtk_accessible_update_property",
        ])
            replace(name, (a) => {
                const peer = a.unique("accessibilityPeer");
                a.cmp("rdi", guiProbeAccessibilityObject);
                a.jcc("e", peer);
                // Compare actual SysV GTK arguments byte-for-byte, including
                // the terminator. A managed property/packet check misses a
                // decoder that points zero offsets at the scene header.
                a.mov(
                    "r9",
                    name === "gtk_accessible_update_property" ? "rdx" : "rsi",
                );
                if (name === "gtk_accessible_update_property") {
                    a.cmp("rsi", 4);
                    failIf(a, "ne");
                    a.cmp("rcx", -1);
                    failIf(a, "ne");
                }
                if (name === "gtk_text_buffer_set_text") {
                    a.cmp("rdx", -1);
                    failIf(a, "ne");
                }
                if (
                    name === "gtk_editable_set_text" ||
                    name === "gtk_text_buffer_set_text"
                )
                    bump(a, 8);
                a.load("rax", m(80));
                a.cmp("rax", expected.length);
                failIf(a, "ae");
                bump(a, 80);
                a.load("r10", m(88));
                a.lea("r11", { rip: "gui.test.controlStrings" });
                a.add("r10", "r11");
                const loop = a.unique("string");
                a.label(loop);
                a.load("rax", { base: "r9" }, 8);
                a.load("r8", { base: "r10" }, 8);
                a.cmp("rax", "r8");
                failIf(a, "ne");
                a.add("r9", 1);
                a.add("r10", 1);
                a.test("rax", "rax");
                a.jcc("ne", loop);
                a.sub("r10", "r11");
                a.store(m(88), "r10");
                a.label(peer);
            });
    }
    replace("gtk_check_button_get_active", (a) => a.mov("rax", 1));
    replace("gtk_check_button_set_active", (a) => bump(a, 16));
    if (options.selection) {
        // CPU-only GTK stand-ins. Production snapshot parsing, ownership,
        // callbacks, revision stamps and deferred FIFO remain unmodified.
        b.data(
            "gui.test.selectionArena",
            new Uint8Array(8 * 1024 * 1024),
            ".data",
        );
        b.data("gui.test.selectionState", new Uint8Array(48), ".data");
        const sm = (n: number) => ({
            rip: "gui.test.selectionState",
            addend: n,
        });
        const heights = options.popupHeights;
        if (heights) {
            const scroller = { rip: "gui.test.popupScroller" };
            const ordinal = { rip: "gui.test.popupMeasureOrdinal" };
            b.data("gui.test.popupScroller", new Uint8Array(8), ".data");
            b.data("gui.test.popupMeasureOrdinal", new Uint8Array(8), ".data");
            b.data(
                "gui.test.popupHeights",
                new Uint8Array(new Uint32Array(heights).buffer),
            );
            replace("gtk_popover_set_child", (a) => a.store(scroller, "rsi"));
            replace("gtk_popover_get_child", (a) => a.load("rax", scroller));
            replace("gtk_scrolled_window_get_vadjustment", (a) => {
                a.load("rax", scroller);
                a.cmp("rdi", "rax");
                failIf(a, "ne");
                a.mov("rax", 0x7700);
            });
            replace("g_signal_connect_data", (a) => {
                const other = a.unique("other");
                a.cmp("rdi", 0x7700);
                a.jcc("ne", other);
                a.lea("rax", { rip: "gui.input.changed" });
                a.cmp("rsi", "rax");
                failIf(a, "ne");
                a.store(m(248), "rdx");
                a.store(m(256), "rcx");
                a.label(other);
                a.mov("rax", 12);
            });
            replace("g_idle_add_full", (a) => {
                a.load("rax", m(264));
                a.test("rax", "rax");
                failIf(a, "ne"); // only one pending measurement per popup
                a.store(m(264), "rsi");
                a.store(m(272), "rdx");
                a.mov("rax", 73);
            });
            replace("g_source_remove", (a) => {
                a.cmp("rdi", 73);
                failIf(a, "ne");
                a.mov("rax", 0);
                a.store(m(264), "rax");
            });
            prependFunctionBuiltin(
                b,
                "gui.popupResize",
                "guiPopupResize",
                0,
                "rt.globalObject",
            );
            b.fn("gui.popupResize.code", 56, (a) => {
                a.store(slot(48), "rcx");
                a.load("rax", m(248));
                a.test("rax", "rax");
                failIf(a, "e");
                a.mov("rdi", 0x7700);
                a.load("rsi", m(256));
                a.callRegister("rax");
                a.load("rcx", slot(48));
                a.mov("rax", 0);
                a.store({ base: "rcx" }, "rax");
            });
            prependFunctionBuiltin(
                b,
                "gui.popupIdle",
                "guiPopupIdle",
                0,
                "rt.globalObject",
            );
            b.fn("gui.popupIdle.code", 56, (a) => {
                a.store(slot(48), "rcx");
                a.load("rax", m(264));
                a.test("rax", "rax");
                failIf(a, "e");
                a.load("rdi", m(272));
                a.callRegister("rax");
                a.test("rax", "rax");
                failIf(a, "ne");
                a.store(m(264), "rax");
                a.load("rcx", slot(48));
                a.store({ base: "rcx" }, "rax");
            });
            replace("gtk_widget_measure", (a) => {
                a.cmp("rsi", 1);
                failIf(a, "ne");
                a.cmp("rdx", -1);
                failIf(a, "ne");
                a.load("rax", ordinal);
                a.cmp("rax", heights.length);
                failIf(a, "ae");
                a.lea("r10", { rip: "gui.test.popupHeights" });
                a.mov("r11", "rax");
                a.shl("r11", 2);
                a.add("r10", "r11");
                a.load("r11", { base: "r10" }, 32);
                a.store({ base: "r8" }, "r11", 32);
                a.add("rax", 1);
                a.store(ordinal, "rax");
            });
            replace("gtk_scrolled_window_set_policy", (a) => {
                a.load("rax", scroller);
                const done = a.unique("notPopup");
                a.cmp("rdi", "rax");
                a.jcc("ne", done);
                a.cmp("rsi", 2);
                failIf(a, "ne");
                a.store(m(192), "rdx");
                a.label(done);
            });
        }
        replace("g_try_malloc0", (a) => {
            a.load("rax", sm(16));
            a.add("rax", 1);
            a.store(sm(16), "rax");
            a.load("rax", sm(0));
            a.mov("r10", "rax");
            a.add("r10", "rdi");
            a.add("r10", 7);
            a.and("r10", -8);
            a.cmp("r10", 8 * 1024 * 1024);
            failIf(a, "ae");
            a.store(sm(0), "r10");
            a.lea("r10", { rip: "gui.test.selectionArena" });
            a.add("rax", "r10");
        });
        replace("g_utf8_validate", (a) => a.mov("rax", 1));
        for (const [name, delta] of [
            ["g_object_ref", 1],
            ["g_object_unref", -1],
        ] as const)
            replace(name, (a) => {
                const done = a.unique("done");
                a.lea("r10", { rip: "gui.test.objects" });
                a.cmp("rdi", "r10");
                a.jcc("b", done);
                a.add("r10", 65536);
                a.cmp("rdi", "r10");
                a.jcc("ae", done);
                a.load("rax", { base: "rdi", disp: 8 });
                a.cmp("rax", 42);
                a.jcc("ne", done);
                a.load("rax", { base: "rdi" });
                a.add("rax", delta);
                failIf(a, "s");
                a.store({ base: "rdi" }, "rax");
                a.test("rax", "rax");
                a.jcc("ne", done);
                a.load("rax", sm(40));
                a.sub("rax", 1);
                a.store(sm(40), "rax");
                a.label(done);
                a.mov("rax", "rdi");
            });
        replace("g_strcmp0", (a) => {
            const loop = a.unique("loop"),
                done = a.unique("done"),
                different = a.unique("different");
            a.label(loop);
            a.load("rax", { base: "rdi" }, 8);
            a.load("r10", { base: "rsi" }, 8);
            a.cmp("rax", "r10");
            a.jcc("ne", different);
            a.test("rax", "rax");
            a.jcc("e", done);
            a.add("rdi", 1);
            a.add("rsi", 1);
            a.jmp(loop);
            a.label(different);
            a.mov("rax", 1);
            a.label(done);
        });
        for (const name of [
            "gtk_list_box_new",
            "gtk_list_box_row_new",
            "gtk_label_new",
            "g_object_new",
            "gtk_popover_new",
        ])
            replace(name, (a) => {
                if (name === "g_object_new" && options.selectionFailRowAt) {
                    const ready = a.unique("ready"),
                        done = a.unique("done");
                    a.cmp("rdx", 42);
                    a.jcc("ne", ready);
                    a.load("rax", sm(32));
                    a.add("rax", 1);
                    a.store(sm(32), "rax");
                    a.cmp("rax", options.selectionFailRowAt);
                    a.jcc("ne", ready);
                    a.mov("rax", 0);
                    a.jmp(done);
                    a.label(ready);
                    bump(a, 0);
                    a.shl("rax", 4);
                    a.lea("r10", { rip: "gui.test.objects" });
                    a.add("rax", "r10");
                    a.label(done);
                } else {
                    bump(a, 0);
                    a.shl("rax", 4);
                    a.lea("r10", { rip: "gui.test.objects" });
                    a.add("rax", "r10");
                }
                if (name === "g_object_new") {
                    const done = a.unique("done");
                    a.test("rax", "rax");
                    a.jcc("e", done);
                    a.cmp("rdx", 42);
                    a.jcc("ne", done);
                    a.mov("r10", 42);
                    a.store({ base: "rax", disp: 8 }, "r10");
                    a.mov("r10", 1);
                    a.store({ base: "rax" }, "r10");
                    a.load("r10", sm(40));
                    a.add("r10", 1);
                    a.store(sm(40), "r10");
                    a.label(done);
                }
            });
        for (const name of ["gtk_list_box_row_get_index"])
            replace(name, (a) => {
                a.load("rax", sm(8));
                a.sub("rax", 1);
            });
        prependFunctionBuiltin(
            b,
            "gui.select",
            "guiSelect",
            2,
            "rt.globalObject",
        );
        b.fn("gui.select.code", 88, (a) => {
            a.store(slot(48), "rcx");
            a.movsd("xmm0", { base: "r8", disp: 8 });
            a.cvttsd2si("r9", "xmm0");
            a.movsd("xmm0", { base: "r8", disp: 24 });
            a.cvttsd2si("rax", "xmm0");
            a.store(sm(8), "rax");
            a.load("r10", { rip: "gui.records", addend: 112 });
            a.mov("r11", guiControlSlots);
            const loop = a.unique("loop"),
                found = a.unique("found"),
                next = a.unique("next"),
                done = a.unique("done"),
                dropdown = a.unique("dropdown");
            a.label(loop);
            a.load("rax", { base: "r10" });
            a.test("rax", "rax");
            a.jcc("e", next);
            a.load("rax", { base: "r10", disp: C.kind });
            a.cmp("rax", "r9");
            a.jcc("e", found);
            a.label(next);
            a.add("r10", C.size);
            a.sub("r11", 1);
            a.jcc("ne", loop);
            failIf(a, "e");
            a.label(found);
            a.load("rdi", { base: "r10" });
            a.cmp("r9", 16);
            a.jcc("e", dropdown);
            a.mov("rdx", "r10");
            a.mov("rsi", 0x6000);
            a.call("gui.selection.listCallback");
            a.jmp(done);
            a.label(dropdown);
            a.mov("rdx", "r10");
            a.mov("rsi", 0x6000);
            a.call("gui.selection.dropdownCallback");
            a.label(done);
            a.load("rcx", slot(48));
            a.mov("rax", 0);
            a.store({ base: "rcx" }, "rax");
        });
        prependFunctionBuiltin(
            b,
            "gui.selectionRow",
            "guiSelectionRow",
            2,
            "rt.globalObject",
        );
        b.fn("gui.selectionRow.code", 40, (a) => {
            a.movsd("xmm0", { base: "r8", disp: 8 });
            a.cvttsd2si("r9", "xmm0");
            a.movsd("xmm0", { base: "r8", disp: 24 });
            a.cvttsd2si("rdx", "xmm0");
            const counter = a.unique("counter"),
                loop = a.unique("loop"),
                next = a.unique("next"),
                found = a.unique("found"),
                done = a.unique("done");
            a.test("r9", "r9");
            a.jcc("e", counter);
            a.load("r10", { rip: "gui.records", addend: 112 });
            a.mov("r11", guiControlSlots);
            a.label(loop);
            a.load("rax", { base: "r10", disp: C.kind });
            a.cmp("rax", "r9");
            a.jcc("e", found);
            a.label(next);
            a.add("r10", C.size);
            a.sub("r11", 1);
            a.jcc("ne", loop);
            failIf(a, "e");
            a.label(found);
            a.load("r10", { base: "r10", disp: C.selection });
            a.shl("rdx", 6);
            a.add("r10", "rdx");
            a.load("rax", { base: "r10", disp: 32 });
            a.jmp(done);
            a.label(counter);
            a.shl("rdx", 3);
            a.lea("r10", sm(16));
            a.add("r10", "rdx");
            a.load("rax", { base: "r10" });
            a.label(done);
            a.cvtsi2sd("xmm0", "rax");
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
            a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        });
    }
    replace("g_strdup", (a) => {
        a.load("rax", m(24));
        a.cmp("rax", copySlots);
        failIf(a, "ae");
        a.mov("r10", copySize);
        a.imul("rax", "r10");
        a.lea("r10", { rip: "gui.test.copies" });
        a.add("rax", "r10");
        a.store(slot(48), "rax");
        a.mov("r10", "rax");
        const loop = a.unique("loop");
        a.label(loop);
        a.load("r11", { base: "rdi" }, 8);
        a.store({ base: "r10" }, "r11", 8);
        a.add("rdi", 1);
        a.add("r10", 1);
        a.test("r11", "r11");
        a.jcc("ne", loop);
        bump(a, 24);
        a.load("rax", slot(48));
    });
    replace("g_free", (a) => {
        const done = a.unique("done");
        a.test("rdi", "rdi");
        a.jcc("e", done);
        if (options.selection) {
            const outside = a.unique("outside");
            a.lea("r10", { rip: "gui.test.selectionArena" });
            a.cmp("rdi", "r10");
            a.jcc("b", outside);
            a.add("r10", 8 * 1024 * 1024);
            a.cmp("rdi", "r10");
            a.jcc("ae", outside);
            const count = { rip: "gui.test.selectionState", addend: 24 };
            a.load("rax", count);
            a.add("rax", 1);
            a.store(count, "rax");
            a.label(outside);
        }
        // Font environments use the probe's separate native arena; this stat
        // continues to count only copied control/event strings.
        const string = a.unique("string");
        a.lea("r10", { rip: "gui.test.fontOwners" });
        a.cmp("rdi", "r10");
        a.jcc("b", string);
        a.add("r10", 65536);
        a.cmp("rdi", "r10");
        a.jcc("b", done);
        a.label(string);
        bump(a, 32);
        a.label(done);
    });
    replace("gtk_widget_activate", (a) => {
        a.load("r10", { rip: "gui.records", addend: 112 });
        a.mov("r11", guiControlSlots);
        const loop = a.unique("loop"),
            found = a.unique("found");
        a.label(loop);
        a.load("rax", { base: "r10" });
        a.cmp("rax", "rdi");
        a.jcc("e", found);
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", loop);
        failIf(a, "e");
        a.label(found);
        a.mov("rsi", "r10");
        a.call("gui.input.activateCallback");
        a.mov("rax", 1);
    });
    b.data("gui.test.filePacket", new Uint8Array(32 * 16384), ".data");
    b.data("gui.test.fileCopies", new Uint8Array(8), ".data");
    replace("g_memdup2", (a) => {
        a.load("rax", { rip: "gui.test.fileCopies" });
        a.mov("r10", "rax");
        a.add("rax", 1);
        a.store({ rip: "gui.test.fileCopies" }, "rax");
        a.cmp("r10", 32);
        failIf(a, "ae");
        a.shl("r10", 14);
        a.lea("rax", { rip: "gui.test.filePacket" });
        a.add("rax", "r10");
        a.mov("r10", "rax");
        const loop = a.unique("copy");
        a.label(loop);
        a.load("r11", { base: "rdi" }, 8);
        a.store({ base: "r10" }, "r11", 8);
        a.add("rdi", 1);
        a.add("r10", 1);
        a.sub("rsi", 1);
        a.jcc("ne", loop);
    });
    for (const name of [
        "gtk_file_dialog_select_folder",
        "gtk_file_dialog_open",
    ])
        replace(name, (a) => {
            a.store(m(40), "r8");
            a.store(m(120), "rcx");
        });
    replace("g_cancellable_cancel", (a) => bump(a, 48));
    for (const name of [
        "gtk_file_dialog_select_folder_finish",
        "gtk_file_dialog_open_finish",
    ])
        replace(name, (a) => {
            a.load("rax", m(56));
            const done = a.unique("done");
            a.cmp("rax", 2);
            a.jcc("ne", done);
            a.lea("r10", { rip: "gui.test.folderError" });
            a.store({ base: "rdx" }, "r10");
            a.mov("rax", 0);
            a.label(done);
        });
    replace("gtk_dialog_error_quark", (a) => a.mov("rax", 10));
    replace("g_io_error_quark", (a) => a.mov("rax", 20));
    replace("g_error_matches", (a) => {
        const no = a.unique("no"),
            done = a.unique("done");
        a.load("rax", { base: "rdi" }, 32);
        a.cmp("rax", "rsi");
        a.jcc("ne", no);
        a.load("rax", { base: "rdi", disp: 4 }, 32);
        a.cmp("rax", "rdx");
        a.jcc("ne", no);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    replace("g_file_get_path", (a) => a.lea("rax", { rip: "gui.test.path" }));
    replace("gtk_gesture_single_get_current_button", (a) => a.mov("rax", 1));
    replace("gtk_event_controller_get_current_event_state", (a) =>
        a.mov("rax", 4),
    );
    prependFunctionBuiltin(
        b,
        "gui.textviewEmit",
        "guiTextviewEmit",
        1,
        "rt.globalObject",
    );
    b.fn("gui.textviewEmit.code", 104, (a) => {
        a.store(slot(48), "rcx");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(56), "rax");
        a.lea("rax", { rip: "gui.records" });
        a.store(slot(72), "rax");
        a.load("r10", { base: "rax", disp: 112 });
        a.mov("r11", guiControlSlots);
        const scan = a.unique("scan"),
            found = a.unique("found"),
            next = a.unique("next"),
            done = a.unique("done");
        a.label(scan);
        a.load("rax", { base: "r10", disp: C.widget });
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", { base: "r10", disp: C.kind });
        a.cmp("rax", 13);
        a.jcc("e", found);
        a.label(next);
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", scan);
        failIf(a, "e");
        a.label(found);
        a.store(slot(64), "r10");
        a.load("rax", { base: "r10", disp: C.widget });
        a.store(m(144), "rax");
        const actions = Array.from({ length: 10 }, (_, i) =>
            a.unique("action" + i),
        );
        a.load("rax", slot(56));
        actions.forEach((label, i) => {
            a.cmp("rax", i);
            a.jcc("e", label);
        });
        failIf(a, "ne");
        for (const i of [0, 1]) {
            a.label(actions[i]!);
            a.lea("r10", { rip: "gui.test.text" });
            a.mov(
                "rax",
                i
                    ? 0
                    : new TextEncoder().encode(
                          options.inputText ?? "日本語",
                      )[0]!,
            );
            a.store({ base: "r10" }, "rax", 8);
            a.load("rsi", slot(64));
            a.load("rdi", { base: "rsi", disp: C.buffer });
            a.call("gui.input.textChangedCallback");
            a.jmp(done);
        }
        a.label(actions[2]!);
        a.load("r8", slot(64));
        a.mov("rsi", 65293);
        a.mov("rcx", 0);
        a.call("gui.input.key-pressedCallback");
        a.cmp("rax", 0);
        failIf(a, "ne");
        a.jmp(done);
        for (const i of [3, 4]) {
            a.label(actions[i]!);
            // Exercise insertion admission against the current buffer and an
            // explicit paste span; rejection depends on the UTF-16 ceiling.
            a.lea("r10", { rip: "gui.test.text" });
            a.mov(
                "rax",
                i === 4
                    ? 0
                    : new TextEncoder().encode(
                          options.inputText ?? "日本語",
                      )[0]!,
            );
            a.store({ base: "r10" }, "rax", 8);
            a.load("rax", m(128));
            a.store(slot(80), "rax");
            a.load("r8", slot(64));
            a.load("rdi", { base: "r8", disp: C.buffer });
            a.lea("rdx", { rip: "gui.test.insert" });
            a.mov(
                "rcx",
                new TextEncoder().encode(options.inputText ?? "x").length,
            );
            a.call("gui.input.insertTextCallback");
            a.load("rax", m(128));
            a.load("r11", slot(80));
            if (i === 3 && (options.inputText ?? "x").length * 2 > 65535)
                a.add("r11", 1);
            a.cmp("rax", "r11");
            failIf(a, "ne");
            a.jmp(done);
        }
        for (const i of [5, 6]) {
            a.label(actions[i]!);
            a.load("rdx", slot(64));
            a.lea("rsi", {
                rip: i === 5 ? "gui.test.insert" : "gui.input.empty",
            });
            a.call("gui.input.preeditCallback");
            if (i === 6) a.jmp(done);
            a.load("r8", slot(72));
            a.mov("rsi", 65293);
            a.mov("rcx", 4);
            a.call("gui.input.shortcutCallback");
            a.cmp("rax", 0);
            failIf(a, "ne");
            a.jmp(done);
        }
        a.label(actions[7]!);
        a.load("r8", slot(72));
        a.mov("rsi", 65293);
        a.mov("rcx", 4);
        a.call("gui.input.shortcutCallback");
        a.cmp("rax", 1);
        failIf(a, "ne");
        a.jmp(done);
        a.label(actions[8]!);
        a.load("r8", slot(72));
        a.mov("rsi", 65293);
        a.call("gui.input.shortcutReleaseCallback");
        a.jmp(done);
        a.label(actions[9]!);
        a.load("rsi", slot(64));
        a.call("gui.input.leaveCallback");
        a.label(done);
        a.load("rcx", slot(48));
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
        a.mov("rax", 1);
        a.store({ base: "rcx", disp: 8 }, "rax");
    });
    prependFunctionBuiltin(b, "gui.emit", "guiEmit", 3, "rt.globalObject");
    b.fn("gui.emit.code", 104, (a) => {
        a.store(slot(48), "rcx");
        // Optional third argument selects the real GDK keyval. In particular,
        // Space/Tab must propagate; only Return/KP_Enter are consumed by Nona.
        a.mov("rax", 65293);
        const defaultKey = a.unique("defaultKey");
        a.cmp("rdx", 3);
        a.jcc("b", defaultKey);
        a.movsd("xmm0", { base: "r8", disp: 40 });
        a.cvttsd2si("rax", "xmm0");
        a.label(defaultKey);
        a.store(slot(80), "rax");
        // Optional window slot lets probes verify independent synthetic records.
        a.mov("rax", 0);
        const firstWindow = a.unique("firstWindow");
        a.cmp("rdx", 2); // builtin ABI: RDX=argc, R8=argv
        a.jcc("b", firstWindow);
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("rax", "xmm0");
        a.cmp("rax", 32);
        failIf(a, "ae");
        a.label(firstWindow);
        a.shl("rax", 7);
        a.lea("r10", { rip: "gui.records" });
        a.add("rax", "r10");
        a.store(slot(72), "rax");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(56), "rax");
        const done = a.unique("done"),
            mutate = a.unique("mutate"),
            folder = a.unique("folder"),
            close = a.unique("close"),
            shortcut = a.unique("shortcut");
        a.cmp("rax", 2);
        a.jcc("e", mutate);
        a.cmp("rax", 20);
        a.jcc("ae", folder);
        a.cmp("rax", 9);
        a.jcc("e", shortcut);
        a.cmp("rax", 12);
        a.jcc("e", close);
        a.mov("r9", 11);
        a.cmp("rax", 3);
        const kindSet = a.unique("kindSet");
        a.jcc("ne", kindSet);
        a.mov("r9", 12);
        a.label(kindSet);
        const notButton = a.unique("notButton");
        a.cmp("rax", 4);
        a.jcc("b", notButton);
        a.mov("r9", 10);
        a.label(notButton);
        a.load("r10", slot(72));
        a.load("r10", { base: "r10", disp: 112 });
        a.mov("r11", guiControlSlots);
        const loop = a.unique("loop"),
            next = a.unique("next"),
            found = a.unique("found");
        a.label(loop);
        a.load("rax", { base: "r10" });
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", { base: "r10", disp: C.kind });
        a.cmp("rax", "r9");
        a.jcc("e", found);
        a.label(next);
        a.add("r10", C.size);
        a.sub("r11", 1);
        a.jcc("ne", loop);
        failIf(a, "e");
        a.label(found);
        a.store(slot(64), "r10");
        a.load("rdi", { base: "r10" });
        a.mov("rsi", "r10");
        a.load("rax", slot(56));
        for (const [op, name] of [
            [1, "changed"],
            [3, "toggled"],
            [4, "activate"],
            [6, "enter"],
            [7, "leave"],
        ] as const) {
            const skip = a.unique("skip");
            a.cmp("rax", op);
            a.jcc("ne", skip);
            a.call("gui.input." + name + "Callback");
            a.jmp(done);
            a.label(skip);
        }
        const pointer = a.unique("pointer"),
            key = a.unique("key");
        a.cmp("rax", 11);
        a.jcc("e", key);
        a.cmp("rax", 8);
        a.jcc("ae", pointer);
        a.label(key);
        a.load("rsi", slot(80));
        a.mov("rdx", 36);
        a.mov("rcx", 0);
        a.load("r8", slot(64));
        const releaseKey = a.unique("releaseKey");
        a.load("rax", slot(56));
        a.cmp("rax", 11);
        a.jcc("e", releaseKey);
        a.call("gui.input.key-pressedCallback");
        a.load("r10", slot(80));
        a.mov("r11", 0);
        const consumed = a.unique("consumed"),
            checkKey = a.unique("checkKey");
        a.cmp("r10", 65293);
        a.jcc("e", consumed);
        a.cmp("r10", 65421);
        a.jcc("ne", checkKey);
        a.label(consumed);
        a.mov("r11", 1);
        a.label(checkKey);
        a.cmp("rax", "r11");
        failIf(a, "ne");
        a.jmp(done);
        a.label(releaseKey);
        a.call("gui.input.key-releasedCallback");
        a.jmp(done);
        a.label(pointer);
        a.mov("rsi", 1);
        a.load("rdx", slot(64));
        a.mov("rax", 12);
        a.cvtsi2sd("xmm0", "rax");
        a.mov("rax", 7);
        a.cvtsi2sd("xmm1", "rax");
        const releasePointer = a.unique("releasePointer");
        a.load("rax", slot(56));
        a.cmp("rax", 10);
        a.jcc("e", releasePointer);
        a.call("gui.input.pressedCallback");
        a.jmp(done);
        a.label(releasePointer);
        a.call("gui.input.releasedCallback");
        a.jmp(done);
        a.label(mutate);
        a.lea("r10", { rip: "gui.test.text" });
        a.mov("rax", 88);
        a.store({ base: "r10" }, "rax", 8);
        a.jmp(done);
        a.label(shortcut);
        a.load("r8", slot(72));
        a.mov("rsi", 115);
        a.mov("rcx", 4);
        a.mov("rdi", 0);
        a.mov("rdx", 0);
        a.call("gui.input.shortcutCallback");
        a.cmp("rax", 1);
        failIf(a, "ne");
        a.jmp(done);
        a.label(folder);
        a.load("rax", slot(56));
        a.sub("rax", 20);
        a.store(m(56), "rax");
        a.load("rdx", m(40));
        a.mov("rdi", 0);
        a.mov("rsi", 0);
        a.load("rax", m(120));
        a.callRegister("rax");
        a.jmp(done);
        a.label(close);
        a.load("rsi", slot(72));
        a.load("rdi", { base: "rsi" });
        a.call("gui.closeCallback");
        a.label(done);
        a.load("rcx", slot(48));
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
        a.mov("rax", 1);
        a.store({ base: "rcx", disp: 8 }, "rax");
    });
    prependFunctionBuiltin(
        b,
        "gui.controlStat",
        "guiControlStat",
        1,
        "rt.globalObject",
    );
    b.fn("gui.controlStat.code", 8, (a) => {
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        // Reserve offset 96 for deterministic GC-work budgets in setup probes.
        // This is test-only; no runtime or public GUI API is exposed.
        const counter = a.unique("counter"),
            ready = a.unique("ready");
        a.cmp("rax", 96);
        a.jcc("ne", counter);
        a.load("rax", { rip: "rt.gcEpoch" });
        a.jmp(ready);
        a.label(counter);
        a.lea("r10", m(0));
        a.add("r10", "rax");
        a.load("rax", { base: "r10" });
        a.label(ready);
        a.cvtsi2sd("xmm0", "rax");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
    return program;
}
