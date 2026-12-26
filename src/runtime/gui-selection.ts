import { RuntimeBuilder, slot } from "./abi.js";
import type { connect as connectInputSignal } from "./gui-input.js";
import type { Assembler } from "../backend/machine/context.js";
import { renderCall as call } from "./gui-render-api.js";
import { GuiControl as C, GuiEvent as E } from "./gui-input-records.js";

// Owned native snapshots: header (count, kind), 256 identity records, copied
// UTF-8 payload. Each snapshot owns its option rows; both visible and popup
// lists sort persistent rows in place through a native comparator.
const header = 16,
    stride = 64,
    payload = header + 256 * stride;
const popupHeightLimit = 320;
const f = (n: number) => ({ base: "r10" as const, disp: n });
const signal = (name: string) => ({ rip: "gui.selection." + name });
const load = (a: Assembler, local: number) => a.load("r10", slot(local));
export const guiSelectionCalls: [string, string, string][] = [
    ...[
        ["gtk_menu_button_get_type", ""],
        ["gtk_menu_button_set_popover", "pp"],
        ["gtk_menu_button_set_label", "pp"],
        ["gtk_menu_button_popdown", "p"],
        ["gtk_popover_new", ""],
        ["gtk_popover_get_child", "p"],
        ["gtk_popover_set_child", "pp"],
        ["gtk_widget_measure", "ppppppp"],
        ["gtk_scrolled_window_get_vadjustment", "p"],
        ["gtk_scrolled_window_set_max_content_height", "pp"],
        ["gtk_scrolled_window_set_propagate_natural_height", "pp"],
        ["gtk_scrolled_window_set_propagate_natural_width", "pp"],
        ["gtk_scrolled_window_set_overlay_scrolling", "pp"],
        ["gtk_list_box_get_type", ""],
        ["gtk_list_box_row_get_type", ""],
        ["gtk_list_box_set_sort_func", "pppp"],
        ["gtk_list_box_invalidate_sort", "p"],
        ["gtk_list_box_set_selection_mode", "pp"],
        ["gtk_list_box_row_set_child", "pp"],
        ["gtk_list_box_row_get_child", "p"],
        ["gtk_list_box_row_get_index", "p"],
        ["gtk_list_box_select_row", "pp"],
        ["gtk_list_box_insert", "ppp"],
        ["gtk_list_box_remove", "pp"],
        ["gtk_root_get_focus", "p"],
    ].map(
        ([name, sig]) =>
            ["libgtk-4.so.1", name!, sig!] as [string, string, string],
    ),
    ["libgobject-2.0.so.0", "g_object_ref", "p"],
];

export function emitPopupShortcuts(
    b: RuntimeBuilder,
    connect: typeof connectInputSignal,
) {
    b.fn("gui.input.connectPopupShortcuts", 72, (a) => {
        // A modal GtkPopover grabs key propagation before it reaches the window.
        // Use the owner's existing rules, event queue and key-release handling.
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rcx", disp: C.owner });
        a.store(slot(56), "rax");
        call(a, "gtk_event_controller_key_new", []);
        a.store(slot(64), "rax");
        a.load("r10", slot(48));
        a.store(f(C.popupKey), "rax");
        for (const [signal, callback, field] of [
            ["key-pressed", "shortcut", C.popupKeyPressed],
            ["key-released", "shortcutRelease", C.popupKeyReleased],
        ] as const) {
            connect(a, 64, signal, callback, 56);
            a.load("r10", slot(48));
            a.store(f(field), "rax");
        }
        call(a, "gtk_event_controller_set_propagation_phase", [slot(64), 1]);
        a.load("r10", slot(48));
        a.load("rcx", f(C.popover));
        call(a, "gtk_widget_add_controller", ["rcx", slot(64)]);
    });
}

export function guiSelection(b: RuntimeBuilder) {
    for (const name of [
        "row-selected",
        "row-activated",
        "closed",
        "accessible-role",
    ])
        b.data("gui.selection." + name, new TextEncoder().encode(name + "\0"));
    validation(b);
    ownership(b);
    creation(b);
    preparation(b);
    reconciliation(b);
    callbacks(b);
    focusControl(b);
}

function creation(b: RuntimeBuilder) {
    // Construct roles before an AT context exists: COMBO_BOX=8, LIST_BOX=27,
    // OPTION=42 in GTK's stable GtkAccessibleRole enum. No private GTK API.
    b.fn("gui.selection.create", 104, (a) => {
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rcx", disp: C.kind });
        const list = a.unique("list"),
            failed = a.unique("failed"),
            done = a.unique("done");
        a.cmp("rax", 17);
        a.jcc("e", list);
        call(a, "gtk_menu_button_get_type", []);
        a.lea("rdx", signal("accessible-role"));
        call(a, "g_object_new", ["rax", "rdx", 8, 0]);
        a.store(slot(56), "rax");
        a.test("rax", "rax");
        a.jcc("e", done);
        call(a, "gtk_popover_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(64), "rax");
        call(a, "gtk_menu_button_set_popover", [slot(56), slot(64)]);
        call(a, "gtk_scrolled_window_new", []);
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.store(slot(80), "rax");
        call(a, "gtk_popover_set_child", [slot(64), slot(80)]);
        // Let short menus use their natural size, but keep overflowing rows
        // reachable through GTK's viewport adjustment and a visible scrollbar.
        // NEVER horizontally, AUTOMATIC vertically; dimensions are logical px.
        call(a, "gtk_scrolled_window_set_policy", [slot(80), 2, 1]);
        call(a, "gtk_scrolled_window_set_max_content_height", [
            slot(80),
            popupHeightLimit,
        ]);
        call(a, "gtk_scrolled_window_set_propagate_natural_height", [
            slot(80),
            1,
        ]);
        call(a, "gtk_scrolled_window_set_propagate_natural_width", [
            slot(80),
            1,
        ]);
        call(a, "gtk_scrolled_window_set_overlay_scrolling", [slot(80), 0]);
        a.label(list);
        call(a, "gtk_list_box_get_type", []);
        a.lea("rdx", signal("accessible-role"));
        call(a, "g_object_new", ["rax", "rdx", 27, 0]);
        a.store(slot(72), "rax");
        a.test("rax", "rax");
        const madeList = a.unique("madeList");
        a.jcc("ne", madeList);
        load(a, 48);
        a.load("r11", f(C.kind));
        a.cmp("r11", 17);
        a.jcc("e", done);
        a.jmp(failed);
        a.label(madeList);
        call(a, "gtk_list_box_set_selection_mode", [slot(72), 1]);
        call(a, "gtk_widget_set_focusable", [slot(72), 1]);
        a.lea("rdx", { rip: "gui.selection.sortCallback" });
        call(a, "gtk_list_box_set_sort_func", [slot(72), "rdx", slot(48), 0]);
        load(a, 48);
        a.load("rax", slot(72));
        a.store(f(C.selectionList), "rax");
        a.load("r11", f(C.kind));
        a.cmp("r11", 17);
        a.jcc("e", done);
        a.load("rax", slot(64));
        a.store(f(C.popover), "rax");
        call(a, "gtk_scrolled_window_set_child", [slot(80), slot(72)]);
        call(a, "gtk_scrolled_window_get_vadjustment", [slot(80)]);
        load(a, 48);
        a.store(f(C.popupAdjustment), "rax");
        a.load("rax", slot(56));
        a.jmp(done);
        a.label(failed);
        call(a, "g_object_ref_sink", [slot(56)]);
        call(a, "g_object_unref", [slot(56)]);
        a.mov("rax", 0);
        a.label(done);
    });
    // Stable rows are re-ordered by GTK itself, without unparenting survivors.
    // The comparator borrows only process-owned native snapshots, never Values.
    b.fn("gui.selection.sortCallback", 8, (a) => {
        a.mov("r10", "rdx");
        a.load("r10", f(C.pendingSelection));
        const have = a.unique("have"),
            loop = a.unique("loop"),
            next = a.unique("next"),
            left = a.unique("left"),
            right = a.unique("right"),
            done = a.unique("done");
        a.test("r10", "r10");
        a.jcc("ne", have);
        a.mov("r10", "rdx");
        a.load("r10", f(C.selection));
        a.label(have);
        a.mov("rax", 0);
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("r11", f(0));
        a.add("r10", header);
        a.mov("rcx", 0);
        a.mov("r8", 0);
        a.mov("r9", 0);
        a.label(loop);
        a.test("r11", "r11");
        a.jcc("e", right);
        a.load("rdx", f(16));
        a.cmp("rdx", "rdi");
        a.jcc("ne", left);
        a.mov("r8", "rcx");
        a.label(left);
        a.cmp("rdx", "rsi");
        a.jcc("ne", next);
        a.mov("r9", "rcx");
        a.label(next);
        a.add("rcx", 1);
        a.add("r10", stride);
        a.sub("r11", 1);
        a.jmp(loop);
        a.label(right);
        a.mov("rax", "r8");
        a.sub("rax", "r9");
        a.label(done);
    });
}

function callbacks(b: RuntimeBuilder) {
    // GtkAdjustment::changed reports new content/page geometry after GTK
    // applies row state styles. Scrolling alone emits value-changed instead.
    // Coalesce changes until GTK has finished allocating the viewport.
    // Changing the size request inside allocation could lose the resize.
    b.fn("gui.selection.popupResizeCallback", 56, (a) => {
        const pending = a.unique("pending");
        a.load("rax", { base: "rsi", disp: C.popupResizeSource });
        a.test("rax", "rax");
        a.jcc("ne", pending);
        a.store(slot(48), "rsi");
        a.lea("rdx", { rip: "gui.selection.resizeIdle" });
        call(a, "g_idle_add_full", [200, "rdx", slot(48), 0]);
        a.shl("rax", 32);
        a.shr("rax", 32);
        load(a, 48);
        a.store(f(C.popupResizeSource), "rax");
        a.label(pending);
    });
    b.fn("gui.selection.resizeIdle", 40, (a) => {
        a.mov("rax", 0);
        a.store({ base: "rdi", disp: C.popupResizeSource }, "rax");
        a.mov("rcx", "rdi");
        a.call("gui.selection.measurePopup");
        a.mov("rax", 0); // G_SOURCE_REMOVE
    });
    for (const dropdown of [false, true])
        b.fn(
            "gui.selection." + (dropdown ? "dropdown" : "list") + "Callback",
            88,
            (a) => {
                // Both signals use list,row,data. Selection is provisional inside the
                // popup until row-activated; Escape merely emits Popover::closed.
                a.store(slot(48), "rdx");
                a.store(slot(56), "rsi");
                const done = a.unique("done");
                a.mov("r10", "rdx");
                a.load("rax", f(C.widget));
                a.test("rax", "rax");
                a.jcc("e", done);
                a.load("rax", f(C.muted));
                a.test("rax", "rax");
                a.jcc("ne", done);
                a.load("rax", f(C.programmaticFocus));
                a.test("rax", "rax");
                a.jcc("ne", done);
                a.mov("rax", 0);
                a.test("rsi", "rsi");
                const empty = a.unique("empty");
                a.jcc("e", empty);
                call(a, "gtk_list_box_row_get_index", ["rsi"]);
                a.shl("rax", 32);
                a.sar("rax", 32);
                a.add("rax", 1);
                a.label(empty);
                a.store(slot(64), "rax");
                load(a, 48);
                a.load("r11", f(C.selected));
                a.cmp("rax", "r11");
                const same = a.unique("same");
                a.jcc("e", same);
                a.store(f(C.selected), "rax");
                a.mov("rcx", "r10");
                a.mov("rdx", 25);
                a.call("gui.input.reserve");
                a.test("rax", "rax");
                a.jcc("e", same);
                a.load("r11", slot(64));
                a.store({ base: "rax", disp: E.value }, "r11");
                a.label(same);
                if (dropdown) {
                    a.load("rcx", slot(48));
                    a.call("gui.selection.caption");
                    load(a, 48);
                    a.load("rcx", f(C.widget));
                    call(a, "gtk_menu_button_popdown", ["rcx"]);
                }
                a.label(done);
            },
        );
    b.fn("gui.selection.closedCallback", 40, (a) => {
        a.mov("rcx", "rsi");
        a.call("gui.selection.applySelected");
    });
    b.fn("gui.selection.applySelected", 72, (a) => {
        // Restore the accepted visual state after provisional navigation.
        a.mov("r10", "rcx");
        const done = a.unique("done");
        a.load("rax", f(C.widget));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("rcx", f(C.selectionList));
        a.load("rdx", f(C.selected));
        a.load("r10", f(C.selection));
        const none = a.unique("none"),
            ready = a.unique("ready");
        a.test("rdx", "rdx");
        a.jcc("e", none);
        a.sub("rdx", 1);
        a.shl("rdx", 6);
        a.add("r10", "rdx");
        a.load("rdx", f(header + 16));
        a.jmp(ready);
        a.label(none);
        a.mov("rdx", 0);
        a.label(ready);
        call(a, "gtk_list_box_select_row", ["rcx", "rdx"]);
        a.label(done);
    });
    b.fn("gui.selection.caption", 72, (a) => {
        a.store(slot(48), "rcx");
        a.mov("r10", "rcx");
        a.load("rax", f(C.kind));
        const done = a.unique("done"),
            none = a.unique("none"),
            ready = a.unique("ready");
        a.cmp("rax", 16);
        a.jcc("ne", done);
        a.load("rcx", f(C.widget));
        a.load("rax", f(C.selected));
        a.load("r10", f(C.selection));
        a.test("rax", "rax");
        a.jcc("e", none);
        a.sub("rax", 1);
        a.shl("rax", 6);
        a.add("r10", "rax");
        a.load("rdx", f(header + 8));
        a.jmp(ready);
        a.label(none);
        a.lea("rdx", { rip: "gui.input.empty" });
        a.label(ready);
        // User selection may replace the label outside a scene transaction.
        // During commit the old provider is already detached.
        a.store(slot(56), "rdx");
        a.store(slot(64), "rcx");
        load(a, 48); // R10 was advanced into the selection snapshot.
        a.load("rdx", f(C.appearance));
        const plain = a.unique("plain");
        a.test("rdx", "rdx");
        a.jcc("e", plain);
        a.call("gui.appearance.detachTree");
        a.label(plain);
        call(a, "gtk_menu_button_set_label", [slot(64), slot(56)]);
        load(a, 48);
        a.load("rdx", f(C.appearance));
        a.test("rdx", "rdx");
        a.jcc("e", done);
        a.load("rcx", slot(64));
        a.call("gui.appearance.attachTree");
        a.label(done);
    });
}

function validation(b: RuntimeBuilder) {
    // RCX=bounded NUL-terminated UTF-8 payload, RDX=selected ordinal+1.
    // Return byte count including NUL, or zero. This read-only pass runs before
    // Cairo/GTK mutation. Its bounded stack table also rejects duplicate IDs.
    b.fn("gui.selection.validate", 2184, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        call(a, "g_utf8_validate", ["rcx", -1, 0]);
        const bad = a.unique("bad"),
            done = a.unique("done"),
            item = a.unique("item"),
            end = a.unique("end"),
            id = a.unique("id"),
            label = a.unique("label");
        a.test("rax", "rax");
        a.jcc("e", bad);
        a.mov("rax", 0);
        a.store(slot(64), "rax");
        a.load("r10", slot(48));
        a.label(item);
        a.load("rax", f(0), 8);
        a.test("rax", "rax");
        a.jcc("e", end);
        a.load("rax", slot(64));
        a.cmp("rax", 256);
        a.jcc("ae", bad);
        a.store(slot(72), "r10");
        a.mov("r11", 0);
        a.label(id);
        a.load("rax", f(0), 8);
        a.cmp("rax", 31);
        const idEnd = a.unique("idEnd");
        a.jcc("e", idEnd);
        a.test("rax", "rax");
        a.jcc("e", bad);
        a.cmp("rax", 30);
        a.jcc("e", bad);
        a.add("r11", 1);
        a.cmp("r11", 255);
        a.jcc("a", bad);
        a.add("r10", 1);
        a.jmp(id);
        a.label(idEnd);
        a.test("r11", "r11");
        a.jcc("e", bad);
        a.add("r10", 1);
        a.mov("r11", 0);
        a.label(label);
        a.load("rax", f(0), 8);
        a.cmp("rax", 30);
        const labelEnd = a.unique("labelEnd");
        a.jcc("e", labelEnd);
        a.test("rax", "rax");
        a.jcc("e", bad);
        a.cmp("rax", 31);
        a.jcc("e", bad);
        a.add("r11", 1);
        a.cmp("r11", 1024);
        a.jcc("a", bad);
        a.add("r10", 1);
        a.jmp(label);
        a.label(labelEnd);
        a.add("r10", 1);
        a.store(slot(80), "r10");
        a.mov("rax", 0);
        a.store(slot(88), "rax");
        const duplicate = a.unique("duplicate"),
            unique = a.unique("unique"),
            different = a.unique("different"),
            compare = a.unique("compare");
        a.label(duplicate);
        a.load("rax", slot(88));
        a.load("r11", slot(64));
        a.cmp("rax", "r11");
        a.jcc("ae", unique);
        a.shl("rax", 3);
        a.lea("r11", slot(128));
        a.add("r11", "rax");
        a.load("rdx", { base: "r11" });
        a.load("rcx", slot(72));
        a.label(compare);
        a.load("rax", { base: "rdx" }, 8);
        a.load("r11", { base: "rcx" }, 8);
        a.cmp("rax", "r11");
        a.jcc("ne", different);
        a.cmp("rax", 31);
        a.jcc("e", bad);
        a.add("rdx", 1);
        a.add("rcx", 1);
        a.jmp(compare);
        a.label(different);
        a.load("rax", slot(88));
        a.add("rax", 1);
        a.store(slot(88), "rax");
        a.jmp(duplicate);
        a.label(unique);
        a.load("rax", slot(64));
        a.shl("rax", 3);
        a.lea("r11", slot(128));
        a.add("r11", "rax");
        a.load("rax", slot(72));
        a.store({ base: "r11" }, "rax");
        a.load("rax", slot(64));
        a.add("rax", 1);
        a.store(slot(64), "rax");
        a.load("r10", slot(80));
        a.jmp(item);
        a.label(end);
        a.load("rax", slot(56));
        a.load("r11", slot(64));
        a.cmp("rax", "r11");
        a.jcc("a", bad);
        a.mov("rax", "r10");
        a.load("r11", slot(48));
        a.sub("rax", "r11");
        a.add("rax", 1);
        a.jmp(done);
        a.label(bad);
        a.mov("rax", 0);
        a.label(done);
    });
}

function ownership(b: RuntimeBuilder) {
    // RCX=snapshot, RDX=NUL-terminated ID -> identity record or zero.
    b.fn("gui.selection.find", 88, (a) => {
        a.store(slot(48), "rdx");
        const done = a.unique("done"),
            loop = a.unique("loop"),
            no = a.unique("no");
        a.test("rcx", "rcx");
        a.jcc("e", no);
        a.load("rax", { base: "rcx" });
        a.store(slot(56), "rax");
        a.add("rcx", header);
        a.store(slot(64), "rcx");
        a.label(loop);
        a.load("rax", slot(56));
        a.test("rax", "rax");
        a.jcc("e", no);
        load(a, 64);
        a.load("rcx", f(0));
        call(a, "g_strcmp0", ["rcx", slot(48)]);
        a.test("rax", "rax");
        const next = a.unique("next");
        a.jcc("ne", next);
        a.load("rax", slot(64));
        a.jmp(done);
        a.label(next);
        a.load("rax", slot(64));
        a.add("rax", stride);
        a.store(slot(64), "rax");
        a.load("rax", slot(56));
        a.sub("rax", 1);
        a.store(slot(56), "rax");
        a.jmp(loop);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    b.fn("gui.selection.release", 88, (a) => {
        a.store(slot(48), "rcx");
        const done = a.unique("done"),
            loop = a.unique("loop"),
            next = a.unique("next"),
            free = a.unique("free");
        a.test("rcx", "rcx");
        a.jcc("e", done);

        a.load("rax", { base: "rcx" });
        a.store(slot(56), "rax");
        a.add("rcx", header);
        a.store(slot(64), "rcx");
        a.label(loop);
        a.load("rax", slot(56));
        a.test("rax", "rax");
        a.jcc("e", free);
        load(a, 64);
        a.load("rcx", f(16));
        a.test("rcx", "rcx");
        a.jcc("e", next);
        call(a, "g_object_unref", ["rcx"]);
        a.label(next);
        a.load("rax", slot(64));
        a.add("rax", stride);
        a.store(slot(64), "rax");
        a.load("rax", slot(56));
        a.sub("rax", 1);
        a.store(slot(56), "rax");
        a.jmp(loop);
        a.label(free);
        a.load("rcx", slot(48));
        call(a, "g_free", ["rcx"]);
        a.label(done);
    });
}

function preparation(b: RuntimeBuilder) {
    // RCX=control, RDX=record, R8=packet. Only private snapshot/row resources
    // are created here. In particular, the committed model is never edited.
    b.fn("gui.selection.prepare", 136, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.mov("r10", "rcx");
        a.load("rax", f(C.kind));
        const done = a.unique("done"),
            fail = a.unique("fail"),
            success = a.unique("success");
        a.cmp("rax", 16);
        a.jcc("b", success);
        a.cmp("rax", 17);
        a.jcc("a", success);
        a.load("r11", f(C.revision));
        a.movsd("xmm0", { base: "rdx", disp: 72 });
        a.cvttsd2si("rax", "xmm0");
        a.cmp("rax", "r11");
        a.jcc("e", success);
        a.load("rax", { base: "rdx", disp: 124 }, 32);
        const empty = a.unique("empty"),
            haveText = a.unique("haveText");
        a.test("rax", "rax");
        a.jcc("e", empty);
        a.add("rax", "r8");
        a.jmp(haveText);
        a.label(empty);
        a.lea("rax", { rip: "gui.input.empty" });
        a.label(haveText);
        a.store(slot(64), "rax");
        a.mov("rcx", "rax");
        a.movsd("xmm0", { base: "rdx", disp: 56 });
        a.cvttsd2si("rdx", "xmm0");
        a.call("gui.selection.validate");
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.store(slot(72), "rax");
        a.add("rax", payload);
        call(a, "g_try_malloc0", ["rax"]);
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.store(slot(80), "rax");
        load(a, 48);
        a.store(f(C.pendingSelection), "rax");
        a.load("r11", f(C.kind));
        a.store({ base: "rax", disp: 8 }, "r11");
        a.add("rax", payload);
        a.store(slot(88), "rax");
        a.load("rdx", slot(64));
        a.load("r8", slot(72));
        const copy = a.unique("copy");
        a.label(copy);
        a.load("r11", { base: "rdx" }, 8);
        a.store({ base: "rax" }, "r11", 8);
        a.add("rdx", 1);
        a.add("rax", 1);
        a.sub("r8", 1);
        a.jcc("ne", copy);
        a.load("rax", slot(80));
        a.add("rax", header);
        a.store(slot(96), "rax");
        const item = a.unique("item");
        a.label(item);
        load(a, 88);
        a.load("rax", f(0), 8);
        a.test("rax", "rax");
        a.jcc("e", success);
        a.load("r11", slot(96));
        a.store({ base: "r11" }, "r10");
        // Split the owned payload at validated separators, retaining empty labels.
        for (const [separator, offset] of [
            [31, 8],
            [30, -1],
        ] as const) {
            const scan = a.unique("scan"),
                end = a.unique("end");
            a.label(scan);
            a.load("rax", f(0), 8);
            a.cmp("rax", separator);
            a.jcc("e", end);
            a.add("r10", 1);
            a.jmp(scan);
            a.label(end);
            a.mov("rax", 0);
            a.store(f(0), "rax", 8);
            a.add("r10", 1);
            if (offset >= 0) {
                a.load("r11", slot(96));
                a.store({ base: "r11", disp: offset }, "r10");
            }
        }
        a.store(slot(88), "r10");
        load(a, 80);
        a.load("rax", f(0));
        a.add("rax", 1);
        a.store(f(0), "rax");
        load(a, 48);
        a.load("rcx", f(C.selection));
        load(a, 96);
        a.load("rdx", f(0));
        a.call("gui.selection.find");
        const fresh = a.unique("fresh"),
            ready = a.unique("ready");
        a.test("rax", "rax");
        a.jcc("e", fresh);
        a.store(slot(104), "rax");
        load(a, 96);
        a.mov("r11", 1);
        a.store(f(24), "r11");
        for (const offset of [16, 32, 40, 48, 56]) {
            a.load("rdx", { base: "rax", disp: offset });
            a.store(f(offset), "rdx");
        }
        load(a, 96);
        a.load("rcx", f(16));
        call(a, "g_object_ref", ["rcx"]);
        a.jmp(ready);
        a.label(fresh);
        call(a, "gtk_list_box_row_get_type", []);
        a.lea("rdx", signal("accessible-role"));
        call(a, "g_object_new", ["rax", "rdx", 42, 0]);
        a.test("rax", "rax");
        a.jcc("e", fail);
        load(a, 96);
        a.store(f(16), "rax");
        call(a, "g_object_ref_sink", ["rax"]);
        load(a, 96);
        a.load("rcx", f(8));
        call(a, "gtk_label_new", ["rcx"]);
        a.test("rax", "rax");
        a.jcc("e", fail);
        load(a, 96);
        a.load("rcx", f(16));
        call(a, "gtk_list_box_row_set_child", ["rcx", "rax"]);
        a.label(ready);
        a.load("rax", slot(96));
        a.add("rax", stride);
        a.store(slot(96), "rax");
        a.jmp(item);
        a.label(success);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(fail);
        a.mov("rax", -6);
        a.label(done);
    });
}

function reconciliation(b: RuntimeBuilder) {
    // No surviving row is detached. Sorting consults the staged identities;
    // removal only affects vanished rows and never transfers another control's
    // focus. All allocation and validation finished before this commit.
    b.fn("gui.selection.commit", 168, (a) => {
        a.store(slot(48), "rcx");
        a.store(slot(56), "rdx");
        a.mov("r10", "rcx");
        a.load("rax", f(C.pendingSelection));
        const done = a.unique("done");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.store(slot(64), "rax");
        a.load("rax", f(C.selection));
        a.store(slot(72), "rax");
        a.load("rax", f(C.selectionList));
        a.store(slot(80), "rax");
        a.mov("rax", -1);
        a.store(slot(88), "rax"); // removed focused position
        a.mov("rax", 0);
        a.store(slot(96), "rax");
        a.store(slot(104), "rax");
        call(a, "gtk_widget_get_root", [slot(80)]);
        const noRoot = a.unique("noRoot");
        a.test("rax", "rax");
        a.jcc("e", noRoot);
        call(a, "gtk_root_get_focus", ["rax"]);
        a.label(noRoot);
        a.store(slot(112), "rax");
        a.load("r11", slot(80));
        a.cmp("rax", "r11");
        const notControl = a.unique("notControl");
        a.jcc("ne", notControl);
        a.mov("rax", 0);
        a.store(slot(88), "rax");
        a.label(notControl);
        const old = a.unique("old"),
            nextOld = a.unique("nextOld"),
            newItems = a.unique("newItems");
        a.label(old);
        load(a, 72);
        a.test("r10", "r10");
        a.jcc("e", newItems);
        a.load("rax", f(0));
        a.load("rdx", slot(96));
        a.cmp("rdx", "rax");
        a.jcc("ae", newItems);
        a.shl("rdx", 6);
        a.add("r10", "rdx");
        a.add("r10", header);
        a.store(slot(120), "r10");
        a.load("rdx", f(0));
        a.load("rcx", slot(64));
        a.call("gui.selection.find");
        a.test("rax", "rax");
        a.jcc("ne", nextOld);
        load(a, 120);
        a.load("rdx", f(16));
        a.load("rcx", slot(112));
        const notFocused = a.unique("notFocused"),
            focused = a.unique("focused");
        a.test("rcx", "rcx");
        a.jcc("e", notFocused);
        a.cmp("rcx", "rdx");
        a.jcc("e", focused);
        call(a, "gtk_widget_is_ancestor", ["rcx", "rdx"]);
        a.test("rax", "rax");
        a.jcc("e", notFocused);
        a.label(focused);
        a.load("rax", slot(96));
        a.store(slot(88), "rax");
        a.label(notFocused);
        load(a, 120);
        a.load("rdx", f(16));
        call(a, "gtk_list_box_remove", [slot(80), "rdx"]);
        a.label(nextOld);
        a.load("rax", slot(96));
        a.add("rax", 1);
        a.store(slot(96), "rax");
        a.jmp(old);
        a.label(newItems);
        a.mov("rax", 0);
        a.store(slot(96), "rax");
        const loop = a.unique("loop"),
            finish = a.unique("finish");
        a.label(loop);
        load(a, 64);
        a.load("rax", f(0));
        a.load("rdx", slot(96));
        a.cmp("rdx", "rax");
        a.jcc("ae", finish);
        a.shl("rdx", 6);
        a.add("r10", "rdx");
        a.add("r10", header);
        a.store(slot(120), "r10");
        a.load("rax", f(24));
        a.test("rax", "rax");
        const exists = a.unique("exists");
        a.jcc("ne", exists);
        a.load("rdx", f(16));
        call(a, "gtk_list_box_insert", [slot(80), "rdx", -1]);
        a.label(exists);
        load(a, 120);
        a.load("rcx", f(16));
        call(a, "gtk_list_box_row_get_child", ["rcx"]);
        load(a, 120);
        a.load("rdx", f(8));
        call(a, "gtk_label_set_text", ["rax", "rdx"]);
        a.load("rax", slot(96));
        a.add("rax", 1);
        a.store(slot(96), "rax");
        a.jmp(loop);
        a.label(finish);
        call(a, "gtk_list_box_invalidate_sort", [slot(80)]);
        // Publish before any focus/closed callback can read the accepted state.
        load(a, 56);
        a.movsd("xmm0", f(56));
        a.cvttsd2si("rax", "xmm0");
        load(a, 48);
        a.store(f(C.selected), "rax");
        a.load("r11", slot(64));
        a.store(f(C.selection), "r11");
        a.mov("rdx", 0);
        a.store(f(C.pendingSelection), "rdx");
        const noSelected = a.unique("noSelected");
        a.test("rax", "rax");
        a.jcc("e", noSelected);
        a.sub("rax", 1);
        a.shl("rax", 6);
        a.add("r11", "rax");
        a.load("rdx", { base: "r11", disp: header + 16 });
        a.label(noSelected);
        call(a, "gtk_list_box_select_row", [slot(80), "rdx"]);
        a.load("rax", slot(88));
        a.cmp("rax", -1);
        const noFocus = a.unique("noFocus");
        a.jcc("e", noFocus);
        load(a, 64);
        a.load("r11", f(0));
        a.load("rcx", slot(80));
        const focusReady = a.unique("focusReady");
        a.test("r11", "r11");
        a.jcc("e", focusReady);
        a.sub("r11", 1);
        a.cmp("rax", "r11");
        const clamped = a.unique("clamped");
        a.jcc("be", clamped);
        a.mov("rax", "r11");
        a.label(clamped);
        a.shl("rax", 6);
        a.add("r10", "rax");
        a.load("rcx", f(header + 16));
        a.label(focusReady);
        call(a, "gtk_widget_grab_focus", ["rcx"]);
        a.label(noFocus);
        a.load("rcx", slot(48));
        a.call("gui.selection.applySelected");
        a.load("rcx", slot(48));
        a.call("gui.selection.caption");
        a.load("rcx", slot(72));
        a.call("gui.selection.release");
        a.label(done);
    });
    // Measure after installing the provider on the committed rows, including
    // style-only changes and restoration of the system theme.
    b.fn("gui.selection.measurePopup", 152, (a) => {
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rcx", disp: C.selectionList });
        a.store(slot(80), "rax");
        // GTK adds a non-overlay scrollbar to its horizontal requisition
        // only with GTK_POLICY_ALWAYS. Reserve that width when the current
        // rows need a scrollbar at the popup's height cap.
        load(a, 48);
        a.load("rax", f(C.kind));
        const noPopup = a.unique("noPopup");
        a.cmp("rax", 16);
        a.jcc("ne", noPopup);
        a.load("rcx", f(C.popover));
        call(a, "gtk_popover_get_child", ["rcx"]);
        a.test("rax", "rax");
        a.jcc("e", noPopup);
        a.store(slot(128), "rax");
        a.lea("r11", slot(136));
        call(a, "gtk_widget_measure", [slot(80), 1, -1, 0, "r11", 0, 0]);
        a.load("rax", slot(136), 32);
        a.mov("r8", 1); // AUTOMATIC
        a.cmp("rax", popupHeightLimit);
        const policyReady = a.unique("policyReady");
        a.jcc("be", policyReady);
        a.mov("r8", 0); // ALWAYS
        a.label(policyReady);
        call(a, "gtk_scrolled_window_set_policy", [slot(128), 2, "r8"]);
        a.label(noPopup);
    });
}

function focusControl(b: RuntimeBuilder) {
    b.fn("gui.selection.focus", 72, (a) => {
        a.store(slot(48), "rcx");
        a.mov("r10", "rcx");
        a.mov("rax", 1);
        a.store(f(C.programmaticFocus), "rax");
        a.load("rcx", f(C.widget));
        call(a, "gtk_widget_grab_focus", ["rcx"]);
        a.load("rcx", slot(48));
        a.call("gui.selection.applySelected");
        load(a, 48);
        a.mov("rax", 0);
        a.store(f(C.programmaticFocus), "rax");
    });
}

export function connectSelectionSignals(a: Assembler, control: number) {
    for (const [kind, name, callback] of [
        [16, "row-activated", "dropdown"],
        [17, "row-selected", "list"],
    ] as const) {
        const skip = a.unique("skipSelection");
        load(a, control);
        a.load("rax", f(C.kind));
        a.cmp("rax", kind);
        a.jcc("ne", skip);
        a.load("rcx", f(C.selectionList));
        a.lea("rdx", { rip: "gui.selection." + name });
        a.lea("r8", { rip: "gui.selection." + callback + "Callback" });
        call(a, "g_signal_connect_data", [
            "rcx",
            "rdx",
            "r8",
            slot(control),
            0,
            0,
        ]);
        load(a, control);
        a.store(f(C.selectionSignal), "rax");
        if (kind === 16) {
            a.load("rcx", f(C.popover));
            a.lea("rdx", { rip: "gui.selection.closed" });
            a.lea("r8", { rip: "gui.selection.closedCallback" });
            call(a, "g_signal_connect_data", [
                "rcx",
                "rdx",
                "r8",
                slot(control),
                0,
                0,
            ]);
            load(a, control);
            a.store(f(C.closedSignal), "rax");
            a.load("rcx", f(C.popupAdjustment));
            a.lea("rdx", { rip: "gui.input.changed" });
            a.lea("r8", { rip: "gui.selection.popupResizeCallback" });
            call(a, "g_signal_connect_data", [
                "rcx",
                "rdx",
                "r8",
                slot(control),
                0,
                0,
            ]);
            load(a, control);
            a.store(f(C.popupAdjustmentSignal), "rax");
            a.load("rcx", slot(control));
            a.call("gui.input.connectPopupShortcuts");
        }
        a.label(skip);
    }
}

export function releaseSelectionControl(a: Assembler, control: number) {
    load(a, control);
    a.load("rax", f(C.kind));
    a.cmp("rax", 16);
    const noPopup = a.unique("noPopupShortcuts");
    a.jcc("ne", noPopup);
    // Disconnect native callbacks and cancel pending measurements before
    // the owning slot can be reused.
    for (const [source, id] of [
        [C.popupKey, C.popupKeyPressed],
        [C.popupKey, C.popupKeyReleased],
        [C.popupAdjustment, C.popupAdjustmentSignal],
    ] as const) {
        load(a, control);
        a.load("rdx", f(id));
        const skip = a.unique("skipPopupDisconnect");
        a.test("rdx", "rdx");
        a.jcc("e", skip);
        a.load("rcx", f(source));
        call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
        a.label(skip);
    }
    load(a, control);
    a.load("rcx", f(C.popupResizeSource));
    a.test("rcx", "rcx");
    a.jcc("e", noPopup);
    call(a, "g_source_remove", ["rcx"]);
    a.label(noPopup);
    for (const [source, id] of [
        [C.selectionList, C.selectionSignal],
        [C.popover, C.closedSignal],
    ] as const) {
        load(a, control);
        a.load("rdx", f(id));
        const skip = a.unique("skipSelectionDisconnect");
        a.test("rdx", "rdx");
        a.jcc("e", skip);
        a.load("rcx", f(source));
        call(a, "g_signal_handler_disconnect", ["rcx", "rdx"]);
        a.label(skip);
    }
    releaseSelectionSnapshot(a, control, C.selection);
    releaseSelectionSnapshot(a, control, C.pendingSelection);
}

export function releaseSelectionSnapshot(
    a: Assembler,
    control: number,
    offset: number,
) {
    load(a, control);
    a.load("rcx", f(offset));
    a.mov("rax", 0);
    a.store(f(offset), "rax");
    a.call("gui.selection.release");
}

export function prepareSelectionControl(
    a: Assembler,
    control: number,
    record: number,
    packet: number,
    failed: string,
) {
    a.load("rcx", slot(control));
    a.load("rdx", slot(record));
    a.load("r8", slot(packet));
    a.call("gui.selection.prepare");
    a.test("rax", "rax");
    a.jcc("ne", failed);
}
