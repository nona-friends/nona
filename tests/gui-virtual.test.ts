import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compile, compileModuleToIR } from "../src/compiler.js";
import { collectBuiltinPruning } from "../src/frontend/builtin-pruning.js";
import {
    virtualGuiManagedSource,
    guiNativeWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiControlProbe } from "./helpers/gui-controls-native.js";

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
function managed() {
    let fail = false,
        commits = 0;
    const focusCalls: number[] = [];
    const context: any = {
        TextEncoder,
        TextDecoder,
        performance,
        process: { execPath: "/app/demo" },
        __nonaIoLoop() {},
        __nonaGui(p: Uint32Array) {
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = 1;
            }
            if (p[0] === 6) {
                commits++;
                if (fail) {
                    fail = false;
                    return -6;
                }
            }
            if (p[0] === 7) focusCalls.push(p[10]!);
            return 0;
        },
    };
    runInNewContext(
        virtualGuiManagedSource() +
            "\nglobalThis.api={Element,Window,VirtualList,createVirtualLog,createVirtualTable,state,deliverElementEvent,poller};",
        context,
    );
    return {
        ...context.api,
        focusCalls,
        fail() {
            fail = true;
        },
        commits: () => commits,
    };
}

test("virtual cards expose all three actions on 99 identities with bounded scene and ownership", () => {
    const m = managed(),
        actions: string[] = [],
        items = Array.from({ length: 99 }, (_, id) => ({ id })),
        list = new m.VirtualList({
            items,
            key: (item: any) => item.id,
            height: 120,
            rowHeight: 40,
            createRow(item: any) {
                return new m.Element(
                    "row",
                    { width: 600 },
                    ["Open", "Stop", "Delete"].map((action) => {
                        const button = new m.Element("button", {
                            text: action,
                            width: 120,
                            height: 40,
                            accessibleName: action + " " + item.id,
                        });
                        button.on("activate", () =>
                            actions.push(item.id + ":" + action),
                        );
                        return button;
                    }),
                );
            },
        }),
        w = new m.Window({ width: 400, height: 120 }).setRoot(list.root).open();
    for (const item of items) {
        for (let part = 0; part < 3; part++) {
            list.focusItem(item.id, part);
            const row = list._rows.get(item.id),
                control = row.controls[part];
            m.deliverElementEvent(control, "activate", {});
            assert.ok(list.mountedCount <= 6);
            assert.ok(w._attached.size <= 18);
            assert.ok(
                w._elements.size <= 26,
                "recycled rows must leave the ownership set",
            );
        }
    }
    assert.equal(new Set(actions).size, 297);
    assert.equal(actions[296], "98:Delete");
    w.dispose();
    assert.equal(list.items.length, 0);
    assert.equal(list.mountedCount, 0);
    assert.equal(w._elements.size, 0);
});

test("virtual identity preserves focused widget on reorder/update and falls back to viewport on removal", () => {
    const m = managed(),
        items = Array.from({ length: 99 }, (_, id) => ({
            id,
            text: "Item " + id,
        })),
        list = m.createVirtualLog({
            items,
            follow: false,
            height: 120,
            rowHeight: 40,
        }),
        w = new m.Window({ width: 400, height: 120 }).setRoot(list.root).open();
    w._textSnapshot = (element: any) => ({
        text: element.properties.text,
        anchor: 0,
        caret: 0,
    });
    list.focusItem(1);
    const control = list._rows.get(1).element,
        epoch = m.state(control).epoch;
    list.scrollToIndex(80);
    assert.equal(list._rows.get(1).element, control);
    m.deliverElementEvent(control, "blur", {});
    assert.equal(
        list.focus.key,
        1,
        "clipping may drop GTK focus but must retain logical identity",
    );
    const reordered = [...items]
        .reverse()
        .map((item) => (item.id === 1 ? { ...item, text: "Changed" } : item));
    list.setItems(reordered);
    assert.deepEqual(plain(list.focus), { key: 1, part: 0 });
    assert.equal(list._rows.get(1).element, control);
    assert.equal(m.state(control).epoch, epoch);
    assert.equal(control.properties.text, "Changed");
    list.focusItem(1);
    list.setItems(reordered.filter((item) => item.id !== 1));
    assert.equal(list.focus, null);
    assert.equal(control.disposed, true);
    assert.equal(m.focusCalls.at(-1), 0);
    w.dispose();
});

for (const externalFocus of [false, true])
    test(`removing a clipped logical focus does not request viewport focus (external entry focused: ${externalFocus})`, () => {
        const m = managed(),
            items = Array.from({ length: 10 }, (_, id) => ({ id })),
            list = new m.VirtualList({
                items,
                key: (item: any) => item.id,
                height: 80,
                rowHeight: 40,
                overscan: 0,
                createRow: () => new m.Element("button", { text: "Open" }),
            }),
            entry = new m.Element("entry", { height: 40 }),
            root = new m.Element("column", {}, [entry, list.root]),
            w = new m.Window({ width: 400, height: 120 }).setRoot(root).open();
        list.focusItem(0);
        const control = list._rows.get(0).element;
        m.deliverElementEvent(control, "focus", {});
        list.scrollToIndex(8);
        m.deliverElementEvent(control, "blur", {});
        assert.deepEqual(plain(list.focus), { key: 0, part: 0 });
        if (externalFocus) {
            entry.focus();
            m.deliverElementEvent(entry, "focus", {});
        }
        const calls = m.focusCalls.slice();
        list.setItems(items.slice(1));
        assert.equal(list.focus, null);
        assert.equal(control.disposed, true);
        assert.deepEqual(
            m.focusCalls,
            calls,
            "removal must not issue a native focus command",
        );
        w.dispose();
    });

test("5000-record burst follows end in one scene commit; paused anchor, selection and focus stay stable", (t) => {
    const m = managed(),
        list = m.createVirtualLog({
            items: [{ id: 0, text: "Selected 🐈 record" }],
            height: 160,
            rowHeight: 40,
        }),
        w = new m.Window({ width: 400, height: 160 }).setRoot(list.root).open();
    list.focusItem(0);
    const selected = list._rows.get(0).element;
    w._textSnapshot = (element: any) => ({
        text: element.properties.text,
        anchor: element === selected ? 13 : 0,
        caret: element === selected ? 9 : 0,
    });
    const records = Array.from({ length: 5000 }, (_, i) => ({
        id: i + 1,
        text: "Record " + (i + 1) + " synthetic log payload",
    }));
    const before = m.commits(),
        start = performance.now();
    list.append(records);
    const elapsed = performance.now() - start;
    assert.equal(m.commits() - before, 1);
    assert.equal(list.root.viewport.scrollY, list.root.viewport.maxScrollY);
    assert.ok(list._rows.has(5000));
    assert.equal(list._rows.get(0).element, selected);
    assert.deepEqual(plain(list.focus), { key: 0, part: 0 });
    assert.equal(list.selection.text, "🐈 r");
    list.setFollow(false).scrollToIndex(100);
    list.focusItem(101);
    list.root.scrollTo(17, list.root.properties.scrollY + 5);
    list.refresh();
    const paused = plain(list.root.viewport),
        focus = plain(list.focus),
        selection = plain(list.selection);
    list.append([{ id: 5001, text: "paused tail" }]);
    assert.equal(list.root.viewport.scrollY, paused.scrollY);
    assert.equal(list.root.viewport.scrollX, paused.scrollX);
    assert.deepEqual(plain(list.focus), focus);
    assert.deepEqual(plain(list.selection), selection);
    let copied = "";
    list.copySelection({
        writeClipboardText(value: string) {
            copied = value;
        },
    });
    assert.equal(copied, "🐈 r");
    assert.ok(list.mountedCount <= 8);
    t.diagnostic(
        JSON.stringify({
            fixture: "managed scene, native bridge stubbed",
            records: 5000,
            rowHeight: 40,
            viewport: [400, 160],
            elapsedMs: elapsed,
            mounted: list.mountedCount,
        }),
    );
    w.dispose();
});

test("SQL cells keep explicit widths, NULL, long Unicode selection and row/cell navigation across refresh", () => {
    const m = managed(),
        value = "Long 🐈\n" + "wide value ".repeat(1000),
        items = Array.from({ length: 99 }, (_, id) => ({
            id,
            name: id === 0 ? null : "Row " + id,
            value,
        })),
        table = m.createVirtualTable({
            items,
            key: (item: any) => item.id,
            height: 120,
            rowHeight: 40,
            columns: [
                { key: "name", label: "Name", width: 160 },
                { key: "value", label: "SQL value", width: 900 },
            ],
        }),
        w = new m.Window({ width: 400, height: 120 })
            .setRoot(table.root)
            .open();
    w._textSnapshot = (element: any) => ({
        text: element.properties.text,
        anchor: 7,
        caret: 0,
    });
    const cell = table._rows.get(0).controls[1];
    assert.equal(table._rows.get(0).controls[0].properties.text, "NULL");
    assert.equal(cell.properties.text, value);
    assert.equal(cell.properties.width, 900);
    assert.equal(cell.properties.wrap, false);
    assert.equal(cell.properties.accessibleName, "SQL value, row 0");
    assert.equal(table.root.viewport.contentWidth, 1060);
    table.focusItem(0, 1);
    assert.ok(table.root.viewport.scrollX > 0);
    assert.equal(table.captureSelection().text, "Long 🐈");
    table.setItems(items.map((item) => ({ ...item })));
    assert.equal(table._rows.get(0).controls[1], cell);
    table.bindNavigation(w);
    assert.equal(w._shortcuts.size, 4);
    table.moveFocus(98, 0);
    assert.deepEqual(plain(table.focus), { key: 98, part: 1 });
    table.moveFocus(0, -1);
    assert.deepEqual(plain(table.focus), { key: 98, part: 0 });
    table.dispose();
    assert.equal(w._shortcuts.size, 0);
    w.dispose();
});

test("virtual updates roll back tree, offsets, model and ownership on native staging failure", () => {
    const m = managed(),
        items = Array.from({ length: 99 }, (_, id) => ({
            id,
            text: "Row " + id,
        })),
        list = m.createVirtualLog({
            items,
            follow: false,
            height: 120,
            rowHeight: 40,
        }),
        w = new m.Window({ width: 400, height: 120 }).setRoot(list.root).open(),
        elements = [...w._elements],
        packet = w._scenePacket,
        viewport = plain(list.root.viewport),
        oldRows = [...list._rows.keys()];
    m.fail();
    assert.throws(() => list.scrollToIndex(90), /scene update/);
    assert.deepEqual([...list._rows.keys()], oldRows);
    assert.deepEqual([...w._elements], elements);
    assert.equal(w._scenePacket, packet);
    assert.deepEqual(plain(list.root.viewport), viewport);
    const first = list._rows.get(0).element,
        properties = first.properties;
    m.fail();
    assert.throws(
        () =>
            list.setItems(
                items.map((item) => ({ ...item, text: "Changed " + item.id })),
            ),
        /scene update/,
    );
    assert.equal(first.properties, properties);
    assert.equal(list.items[0], items[0]);
    list.scrollToIndex(90);
    w.dispose();
});

test("nested VirtualList rollback preserves control appearance on reopen", () => {
    const m = managed(),
        button = new m.Element("button", {
            text: "Save",
            appearance: { color: "#123456" },
        }),
        list = new m.VirtualList({
            items: [{ id: 1 }],
            key: (item: any) => item.id,
            createRow: () => button,
            updateRow(row: any) {
                row.update({ appearance: null });
                throw new Error("row failed");
            },
        }),
        column = new m.Element("column", {}, [list.root]),
        root = new m.Element("stack", {}, [column]),
        w = new m.Window().setRoot(root).open(),
        packet = w._scenePacket,
        props = button.properties;
    const css = () => {
        const p = w._scenePacket;
        for (let i = 0; i < p[10]; i++) {
            const word = 160 + 32 * i;
            if (p[word] !== 18) continue;
            const start = p[word + 1],
                bytes = new Uint8Array(p.buffer);
            return new TextDecoder().decode(
                bytes.subarray(start, bytes.indexOf(0, start)),
            );
        }
        assert.fail("missing appearance record");
    };
    const committed = css();
    assert.match(committed, /color:#123456/);
    assert.throws(() => list.setItems([{ id: 1 }]), /row failed/);
    assert.equal(button.properties, props);
    assert.equal(w._scenePacket, packet);
    w.close();
    w.open();
    assert.equal(css(), committed);
    w.dispose();
});

test("paused reorder keeps the visible key and sub-row offset; updated selection clamps by key", () => {
    const m = managed(),
        items = Array.from({ length: 10 }, (_, id) => ({
            id,
            text: "abcdefgh",
        })),
        list = m.createVirtualLog({
            items,
            follow: false,
            height: 80,
            rowHeight: 40,
        }),
        w = new m.Window({ width: 400, height: 80 }).setRoot(list.root).open();
    let collapsed = false;
    w._textSnapshot = (element: any) => ({
        text: element.properties.text,
        anchor: collapsed ? 0 : 8,
        caret: collapsed ? 0 : 4,
    });
    list.focusItem(2);
    list.root.scrollTo(0, 85);
    list.refresh();
    list.setItems([
        items[0],
        items[3],
        items[4],
        items[1],
        items[2],
        ...items.slice(5),
    ]);
    assert.equal(list.root.viewport.scrollY, 165);
    const selection = plain(list.selection);
    assert.equal(selection.key, 2);
    list.setItems(
        list.items.map((item: any) =>
            item.id === 2 ? { ...item, text: "abc🐈" } : item,
        ),
    );
    collapsed = true;
    const updated = plain(list.captureSelection());
    assert.equal(updated.key, 2);
    assert.equal(updated.anchor, 5);
    assert.equal(updated.caret, 3, "do not split the supplementary character");
    assert.equal(updated.text, "🐈");
    list.clearSelection();
    assert.equal(list.selection, null);
    m.fail();
    assert.throws(() => list.setFollow(true), /scene update/);
    assert.equal(list.follow, false);
    w.dispose();
});

test("virtual views reject duplicate keys, excessive extents and viewport budgets without losing old rows", () => {
    const m = managed(),
        list = m.createVirtualLog({
            items: [{ id: "a", text: "a" }],
            follow: false,
            height: 120,
            rowHeight: 40,
        });
    assert.throws(() => list.setItems([{ id: "a" }, { id: "a" }]), /unique/);
    assert.throws(() => list.setItems(new Array(30000)), /1048576/);
    const w = new m.Window({ width: 400, height: 120 })
        .setRoot(list.root)
        .open();
    list._maxRows = 3;
    assert.throws(
        () =>
            list.setItems(
                Array.from({ length: 99 }, (_, id) => ({ id, text: "row" })),
            ),
        /maxRows/,
    );
    assert.equal(list.items.length, 1);
    w.close();
    assert.equal(w._attached.size, 0);
    w.open();
    assert.equal(w._attached.size, 1);
    w.setRoot(new m.Element("column"));
    list.dispose();
    assert.equal(list.items.length, 0);
    assert.equal(list.mountedCount, 0);
    assert.equal(w._elements.size, 1);
    assert.throws(() => list.refresh(), /disposed/);
    w.dispose();
});

test("named Window and Element imports do not retain virtual view code", () => {
    const { pruning } = collectBuiltinPruning(() =>
        compileModuleToIR(
            'import { Window, Element } from "nona:gui"; console.log(Window, Element);',
            resolve("gui-window-imports.mjs"),
            undefined,
            "",
            "linux-x64",
        ),
    );
    const virtual = pruning.find(
        ({ path }) => path === "nona:internal/gui-virtual",
    );
    assert.ok(virtual);
    assert.deepEqual(virtual.kept, []);
});

test("public virtualized sample compiles through the Linux builtin module resolver", () => {
    const fileName = resolve("site/samples/gui-virtual.linux.mjs"),
        result = compile(readFileSync(fileName, "utf8"), {
            fileName,
            target: "linux-x64",
        });
    assert.ok(result.ok, JSON.stringify(result.ok ? {} : result));
});

for (const stress of [false, true])
    test(
        `compiled virtual rows retain identity and release native attachments (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiNativeWrapper(virtualGuiManagedSource())}
globalThis.__nonaIoLoop=()=>{};
const items=Array.from({length:6},(_,id)=>({id,text:'Row '+id}));
const list=new VirtualList({items,key:item=>item.id,height:40,rowHeight:40,overscan:0,
createRow:item=>new Element('button',{text:item.text,width:160}),
updateRow:(element,item)=>element.update({text:item.text})});
const w=new Window({width:200,height:40}).setRoot(list.root).open();
list.focusItem(0);const first=list._rows.get(0).element;
list.scrollToIndex(5);if(list._rows.get(0).element!==first||list.mountedCount!==2)throw Error('pin');
const reordered=items.slice().reverse();list.setItems(reordered);
if(list._rows.get(0).element!==first||list.focus.key!==0)throw Error('identity');
list.setItems(reordered.filter(item=>item.id!==0));
if(!first.disposed||list.focus!==null)throw Error('removed focus');
const disconnects=globalThis.guiControlStat(168);
w.close();if(w._attached.size!==0||globalThis.guiControlStat(168)<=disconnects)throw Error('native close');w.open();
const reopened=globalThis.guiControlStat(168);
w.dispose();if(list.items.length||list.mountedCount||w._elements.size||w._attached.size||globalThis.guiControlStat(168)<=reopened)throw Error('release');
const log=createVirtualLog({items:[{id:0,text:'first'}],height:40,rowHeight:40,overscan:0});
const logWindow=new Window({width:200,height:40}).setRoot(log.root).open();
log.append([{id:1,text:'tail'}]);
if(log.items.length!==2||log.mountedCount!==1||!log._rows.has(1))throw Error('compiled log append');
logWindow.dispose();if(log.items.length||log.mountedCount)throw Error('compiled log release');
console.log('virtual native released');`;
            const run = runGuiProbe(guiControlProbe(source, stress));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "virtual native released\n");
        },
    );
