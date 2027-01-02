import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import {
    readFileSync,
    mkdirSync,
    mkdtempSync,
    writeFileSync,
    chmodSync,
    rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile } from "../src/compiler.js";
import {
    guiManagedSource,
    guiWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiControlProbe } from "./helpers/gui-controls-native.js";

function managed() {
    let poller: any,
        generation = 0,
        failure = 0;
    const events: any[] = [],
        calls: Uint32Array[] = [];
    const context: any = {
        TextEncoder,
        TextDecoder,
        process: { execPath: "/app/demo" },
        performance: { now: () => 0 },
        __nonaIoLoop(p: any) {
            poller = p;
        },
        __nonaGui(p: Uint32Array) {
            calls.push(p.slice());
            if (failure && p[0] === 6) {
                failure = 0;
                return -6;
            }
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = ++generation;
            }
            if ((p[0] !== 3 && p[0] !== 14) || !events.length) return 0;
            const e = events.shift();
            p[1] = 0;
            p[2] = e.generation || generation;
            p[6] = e.code || 25;
            p[9] = e.revision;
            p[10] = e.element.id;
            p[11] = e.epoch || 1;
            p[12] = e.value;
            p[13] = 0;
            p[14] = 0;
            return 1;
        },
    };
    runInNewContext(
        guiManagedSource +
            "\nglobalThis.api={Window,Element,state,deliverEvent};",
        context,
    );
    return {
        ...context.api,
        calls,
        events,
        fail() {
            failure = 1;
        },
        drain() {
            const n = poller.poll(0);
            for (let i = 0; i < n; i++) poller.run(i);
        },
        queue(
            element: any,
            value: number,
            revision = context.api.state(element).revision,
        ) {
            events.push({ element, value, revision });
        },
    };
}
const choices = [
    { id: "nona", label: "Nona" },
    { id: "ветка", label: "Ветка 🐈" },
    { id: "same", label: "Nona" },
];

for (const kind of ["dropdown", "list"]) {
    test(`GUI ${kind} copies bounded indexed choices despite input mutation or iteration overrides`, () => {
        const m = managed(),
            input = Array.from({ length: 256 }, (_, i) => ({
                id: String(i),
                label: "Choice",
            }));
        Object.defineProperty(input[0], "id", {
            get() {
                input.push({ id: "overflow", label: "Extra" });
                return "0";
            },
        });
        const c = new m.Element(kind, { items: input });
        assert.equal(c.properties.items.length, 256);
        const overridden = [{ id: "one", label: "One" }];
        overridden[Symbol.iterator] = function* () {
            throw new Error(
                "choice snapshots must not invoke custom iteration",
            );
        };
        c.update({ items: overridden });
        assert.equal(c.properties.items.length, 1);
        assert.equal(c.properties.items[0].id, "one");
        const old = c.properties;
        assert.throws(() => c.update({ items: input }));
        assert.equal(c.properties, old);
        c.dispose();
    });
    test(`GUI ${kind} validates and owns immutable snapshots atomically`, () => {
        const m = managed(),
            input = choices.map((x) => ({ ...x })),
            c = new m.Element(kind, { items: input });
        assert.equal(c.properties.selectedId, null);
        assert.ok(Object.isFrozen(c.properties.items));
        assert.ok(Object.isFrozen(c.properties.items[0]));
        input[0]!.label = "mutated";
        input.pop();
        assert.equal(c.properties.items[0].label, "Nona");
        assert.equal(c.properties.items.length, 3);
        c.update({ selectedId: "ветка" });
        const snapshot = c.properties;
        for (const patch of [
            { items: [{ id: "", label: "empty" }] },
            {
                items: [
                    { id: "a", label: "A" },
                    { id: "a", label: "B" },
                ],
            },
            { items: [{ id: 1, label: "A" }] },
            { items: [{ id: "a", label: 42 }] },
            { selectedId: "unknown" },
            { items: [], selectedId: "nona" },
            { items: [{ id: "a\0", label: "A" }] },
            { items: [{ id: "\ud800", label: "A" }] },
            { items: [{ id: "a", label: "\x1f" }] },
            { items: [{ id: "я".repeat(128), label: "A" }] },
            { items: [{ id: "a", label: "я".repeat(513) }] },
            {
                items: Array.from({ length: 257 }, (_, i) => ({
                    id: String(i),
                    label: "A",
                })),
            },
        ]) {
            assert.throws(() => c.update(patch));
            assert.equal(c.properties, snapshot);
        }
        assert.throws(() => new m.Element("button", { items: choices }));
        assert.throws(() => new m.Element(kind, { role: "button" }));
        c.dispose();
    });
    test(`GUI ${kind} preserves selection by ID and rejects stale ordinals`, () => {
        const m = managed(),
            c = new m.Element(kind, { items: choices, selectedId: "ветка" }),
            w = new m.Window().setRoot(c).open();
        let changes = 0;
        c.on("change", () => changes++);
        const old = c.properties,
            rev = m.state(c).revision;
        m.queue(c, 1, rev);
        c.update({
            items: [
                choices[2],
                { id: "new", label: "Inserted" },
                { id: "ветка", label: "Renamed" },
                choices[0],
            ],
        });
        m.drain();
        assert.equal(c.properties.selectedId, "ветка");
        assert.equal(changes, 0);
        assert.equal(old.items[1].label, "Ветка 🐈");
        c.update({ items: [choices[0]] });
        assert.equal(c.properties.selectedId, null);
        assert.equal(changes, 0);
        c.update({ items: [] });
        c.focus();
        assert.equal(c.properties.selectedId, null);
        c.update({ items: choices });
        assert.equal(c.properties.selectedId, null);
        m.queue(c, 3);
        m.drain();
        assert.equal(c.properties.selectedId, "same");
        assert.equal(changes, 1);
        m.queue(c, 3);
        m.drain();
        assert.equal(changes, 1);
        w.dispose();
    });
    test(`GUI ${kind} delivers unobserved state and immutable FIFO events with listener replacement`, () => {
        const m = managed(),
            c = new m.Element(kind, { items: choices }),
            w = new m.Window().setRoot(c).open();
        const old = c.properties;
        m.queue(c, 2);
        m.drain();
        assert.equal(c.properties.selectedId, "ветка");
        assert.equal(old.selectedId, null);
        const seen: any[] = [];
        let off: () => void;
        c.on("change", (e: any) => {
            assert.ok(Object.isFrozen(e));
            assert.equal(c.properties.selectedId, e.selectedId);
            seen.push(e);
            off();
            c.on("change", () => seen.push("late"));
            if (e.selectedId === "nona") c.update({ items: [choices[2]] });
        });
        off = c.on("change", () => assert.fail("removed listener"));
        m.queue(c, 1);
        m.queue(c, 2);
        m.drain();
        assert.equal(seen.length, 1);
        assert.equal(seen[0].selectedId, "nona");
        assert.equal(c.properties.selectedId, null);
        m.queue(c, 1);
        m.drain();
        assert.equal(seen[1].selectedId, "same");
        assert.equal(seen[2], "late");
        w.close();
        w.open();
        m.events.push({
            element: c,
            value: 0,
            revision: m.state(c).revision,
            generation: 1,
        });
        m.drain();
        assert.equal(c.properties.selectedId, "same");
        w.dispose();
    });
    test(`GUI ${kind} rolls back native rejection and serializes fresh state on retained paths`, () => {
        const m = managed(),
            c = new m.Element(kind, { items: choices, selectedId: "ветка" }),
            text = new m.Element("text", { text: "before", height: 24 }),
            root = new m.Element("column", { height: 240, scroll: true }, [
                text,
                c,
            ]),
            w = new m.Window().setRoot(root).open();
        const props = c.properties,
            revision = m.state(c).revision,
            packet = w._scenePacket;
        m.fail();
        assert.throws(() => c.update({ items: [] }));
        assert.equal(c.properties, props);
        assert.equal(m.state(c).revision, revision);
        assert.equal(w._scenePacket, packet);
        c.update({ items: [choices[1], choices[0]] });
        text.update({ text: "after" });
        root.update({ scrollY: 10 });
        w.resize(500, 400);
        const before = Array.from(w._scenePacket);
        w._render(false, true);
        assert.deepEqual(Array.from(w._scenePacket), before);
        const p = w._scenePacket,
            op = kind === "dropdown" ? 16 : 17;
        let found = false;
        for (let i = 0; i < p[10]; i++)
            if (p[160 + i * 32] === op) {
                found = true;
                const floats = new Float64Array(p.buffer, 640 + i * 128, 16);
                assert.equal(floats[7], 1);
                assert.equal(floats[9], m.state(c).revision);
                const offset = p[191 + i * 32],
                    bytes = new Uint8Array(p.buffer),
                    end = bytes.indexOf(0, offset);
                assert.equal(
                    new TextDecoder().decode(bytes.subarray(offset, end)),
                    "ветка\x1fВетка 🐈\x1enona\x1fNona\x1e",
                );
            }
        assert.ok(found);
        w.inspectControl(c);
        w.dispose();
    });
}

test("GUI selection, text controls and scene pointers keep distinct records in a mixed scene", () => {
    const m = managed(),
        textview = new m.Element("textview", { height: 60 }),
        password = new m.Element("password", { height: 36 }),
        pointer = new m.Element("text", {
            text: "Pointer target",
            height: 24,
            pointerEvents: true,
        }),
        dropdown = new m.Element("dropdown", { items: choices, height: 36 }),
        list = new m.Element("list", { items: choices, height: 100 }),
        ordinary = [textview, password, pointer],
        root = new m.Element("column", {}, [...ordinary, dropdown, list]),
        w = new m.Window({ width: 500, height: 400 }).setRoot(root).open();
    const opcodes = () => {
        const packet = w._scenePacket as Uint32Array;
        return Array.from(
            { length: packet[10]! },
            (_, i) => packet[160 + i * 32]!,
        )
            .filter((op) => op >= 13)
            .sort((a, b) => a - b);
    };
    assert.deepEqual(opcodes(), [13, 14, 15, 16, 17]);
    const appearance = {
        normal: { fontSize: 15, color: "#334455" },
        focus: { background: "#102030" },
        checked: { color: "#aabbcc" },
    };
    for (const control of [dropdown, password, textview, list])
        control.update({ appearance });
    assert.equal(w._scene.controlCount, 4);
    assert.equal(w._scene.pointerCount, 1);
    assert.equal(w._attached.size, 5);
    assert.deepEqual(opcodes(), [13, 14, 15, 16, 17, 18, 18, 18, 18]);
    const packet = w._scenePacket as Uint32Array,
        bytes = Buffer.from(packet.buffer);
    const css = new Map<number, string>();
    for (let at = 160; at < 160 + 32 * packet[10]!; at += 32) {
        if (packet[at] !== 18) continue;
        const start = packet[at + 1]!;
        css.set(
            packet[at - 32]!,
            bytes.toString("utf8", start, bytes.indexOf(0, start)),
        );
    }
    for (const [op, root] of [
        [13, "textview"],
        [14, "entry"],
    ] as const) {
        const style = css.get(op)!;
        assert.ok(
            style.includes(root + " text{font-size:15px;color:#334455;}"),
        );
        assert.ok(
            style.includes(root + ":focus-within{background-color:#102030;"),
        );
        assert.ok(
            style.includes(
                root + ":focus-within text{background-color:transparent;",
            ),
        );
    }
    assert.match(css.get(16)!, /menubutton > button label\{/);
    for (const op of [16, 17])
        assert.match(css.get(op)!, /list > row:selected label\{color:#aabbcc/);
    m.fail();
    assert.throws(() => root.setChildren(ordinary));
    assert.equal(w._scenePacket, packet);
    for (const control of [dropdown, password, textview, list])
        control.update({ appearance: null });
    assert.deepEqual(opcodes(), [13, 14, 15, 16, 17]);
    m.queue(dropdown, 2);
    m.drain();
    assert.equal(dropdown.properties.selectedId, "ветка");
    root.setChildren(ordinary);
    assert.deepEqual(opcodes(), [13, 14, 15]);
    w.dispose();
});

test("GUI dependent repository/branch replacement preserves only surviving identities", () => {
    const m = managed(),
        repo = new m.Element("dropdown", {
            items: [
                { id: "a", label: "Repo A" },
                { id: "b", label: "Репозиторий" },
            ],
        }),
        branch = new m.Element("list", {
            items: [
                { id: "main", label: "main" },
                { id: "old", label: "old" },
            ],
            selectedId: "main",
        }),
        w = new m.Window()
            .setRoot(new m.Element("column", {}, [repo, branch]))
            .open();
    repo.on("change", () =>
        branch.update({
            items: [
                { id: "main", label: "Основная" },
                { id: "new", label: "Новая" },
            ],
        }),
    );
    m.queue(repo, 2);
    m.drain();
    assert.equal(branch.properties.selectedId, "main");
    m.queue(branch, 2);
    m.drain();
    repo.update({ selectedId: null });
    assert.equal(branch.properties.selectedId, "new");
    w.dispose();
});

test(
    "GUI dropdown final item uses only the live caption provider with and without styling",
    { skip: !canRunGuiProbe },
    () => {
        const result = runGuiProbe(
            guiControlProbe(
                guiWrapper +
                    `
let selectionPoller; globalThis.__nonaIoLoop=p=>{selectionPoller=p};
const items=[];
for(let i=1;i<=256;i++)items.push({id:'id'+i,label:'Choice '+i});
const dropdown=new Element('dropdown',{items});
const w=new Window().setRoot(dropdown).open();
const stat=globalThis.guiControlStat;
function selectLast(styled){
    const added=stat(208), removed=stat(216);
    globalThis.guiSelect(16,256);
    const count=styled?2:0;
    if(stat(216)-removed!==count || stat(208)-added!==count)throw Error('wrong caption provider count');
    const n=selectionPoller.poll(0);
    for(let i=0;i<n;i++)selectionPoller.run(i);
    if(dropdown.properties.selectedId!=='id256')throw Error('last choice lost');
}
selectLast(false);
dropdown.update({selectedId:null,appearance:{color:'#123456'}});
selectLast(true);
w.dispose();
console.log('final caption');
`,
                false,
                { selection: true, appearanceFailAt: 2 },
            ),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "final caption\n");
    },
);

test(
    "GUI dropdown reserves native scrollbar width across scene and row state changes",
    { skip: !canRunGuiProbe },
    () => {
        const result = runGuiProbe(
            guiControlProbe(
                guiWrapper +
                    `
const first={id:'a',label:'A'}, second={id:'b',label:'B'};
const dropdown=new Element('dropdown',{items:[first],appearance:{hover:{padding:10},checked:{fontWeight:600}}});
const window=new Window().setRoot(dropdown).open();
const policy=()=>globalThis.guiControlStat(192);
if(policy()!==1)throw new Error('fitting popup lost the automatic scrollbar');
// GTK reallocates on pointer enter/leave without submitting another scene.
globalThis.guiPopupResize();
globalThis.guiPopupResize();
globalThis.guiPopupIdle();
if(policy()!==0)throw new Error('hover overflow clipped the option');
globalThis.guiPopupResize();
globalThis.guiPopupIdle();
if(policy()!==1)throw new Error('leaving hover kept the scrollbar');
dropdown.update({appearance:{padding:10}});
if(policy()!==0)throw new Error('styled rows were not remeasured');
dropdown.update({items:[first,second]});
if(policy()!==0)throw new Error('overflowing popup did not reserve scrollbar width');
let rejected=false;
try {dropdown.update({items:[first,second,{id:'c',label:'C'}]});}
catch(error){rejected=true;}
if(!rejected||dropdown.properties.items.length!==2||policy()!==0)throw new Error('failed candidate changed the scrollbar policy');
dropdown.update({items:[first]});
if(policy()!==1)throw new Error('shrinking popup kept an always-visible scrollbar');
globalThis.guiPopupResize();
window.dispose();
if(globalThis.guiControlStat(264)!==0)throw new Error('pending popup resize survived disposal');
console.log('popup scrollbar policy');
`,
                false,
                {
                    selection: true,
                    selectionFailRowAt: 3,
                    popupHeights: [320, 321, 320, 321, 321, 320],
                },
            ),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "popup scrollbar policy\n");
    },
);

for (const stress of [false, true]) {
    test(
        `GUI native selection replacement rollback preserves rows and queued events (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const result = runGuiProbe(
                guiControlProbe(
                    guiWrapper +
                        `
let selectionPoller; globalThis.__nonaIoLoop=p=>{selectionPoller=p};
const c=new Element('list',{appearance:{checked:{color:'#123456'}},items:[{id:'a',label:'A'},{id:'б',label:'Бета'}]});
const w=new Window().setRoot(c).open();
const row=globalThis.guiSelectionRow, select=globalThis.guiSelect;
const first=row(17,0), survivor=row(17,1), props=c.properties, revision=state(c).revision;
select(17,2);
let rejected=false;
try {c.update({appearance:{padding:3},items:[{id:'б',label:'renamed'},{id:'new',label:'New'},{id:'fail',label:'Fail'}]});}
catch(error) {rejected=true;}
if(!rejected)throw new Error('expected replacement preparation failure');
if(c.properties!==props || state(c).revision!==revision)throw new Error('managed rollback changed state');
if(row(17,0)!==first || row(17,1)!==survivor)throw new Error('rollback changed committed rows');
if(row(0,3)!==2)throw new Error('rollback leaked staged row references');
const n=selectionPoller.poll(0); for(let i=0;i<n;i++)selectionPoller.run(i);
if(c.properties.selectedId!=='б')throw new Error('rollback invalidated a live queued selection');
c.update({items:[{id:'б',label:'renamed'},{id:'new',label:'New'}]});
if(row(17,0)!==survivor || c.properties.selectedId!=='б')throw new Error('retry lost surviving identity');
c.update({items:[]}); c.update({items:[{id:'a',label:'A'}]});
if(c.properties.selectedId!==null)throw new Error('population selected an item');
w.setRoot(null); w.close(); w.open(); w.setRoot(c); w.dispose();
if(row(0,0)!==row(0,1) || row(0,3)!==0)throw new Error('replacement resource leak');
console.log('replacement rollback');
`,
                    stress,
                    { selection: true, selectionFailRowAt: 4 },
                ),
            );
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(result.stdout, "replacement rollback\n");
        },
    );
    test(
        `GUI native selection staging rollback releases snapshots (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const result = runGuiProbe(
                guiControlProbe(
                    guiWrapper +
                        `
globalThis.__nonaIoLoop=()=>{};
const c=new Element('list',{items:[{id:'a',label:'A'},{id:'b',label:'B'}]});
const w=new Window().setRoot(c);
let rejected=false; try {w.open();} catch(error) {rejected=true;}
if(!rejected)throw new Error('expected native preparation failure');
w.dispose(); const stat=globalThis.guiSelectionRow;
if(stat(0,0)!==stat(0,1))throw new Error('rollback snapshot leak');
if(stat(0,3)!==0)throw new Error('rollback row reference leak');
console.log('rollback');
`,
                    stress,
                    { selection: true, selectionFailRowAt: 2 },
                ),
            );
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(result.stdout, "rollback\n");
        },
    );
    test(
        `GUI native selection snapshot reconciliation and deferred events (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const result = runGuiProbe(
                guiControlProbe(
                    guiWrapper +
                        `
let selectionPoller; globalThis.__nonaIoLoop=p=>{selectionPoller=p};
const c=new Element('list',{items:[{id:'a',label:'Один'},{id:'b',label:'Один'}]});
const d=new Element('dropdown',{items:[{id:'я',label:'Ветка'}]});
const v=new Element('textview',{text:'Ж\\n🐈'});
const w=new Window().setRoot(new Element('column',{},[c,v,d])).open();
const select=globalThis.guiSelect, nativeRow=globalThis.guiSelectionRow;
v.focus();v.update({editable:false,wrap:false});
let textInputs=0;v.on('input',()=>{textInputs++;});
globalThis.guiTextviewEmit(0);
const textBatch=selectionPoller.poll(0);for(let i=0;i<textBatch;i++)selectionPoller.run(i);
if(textInputs!==1||v.properties.text!=='日本語 e\u0301 🐈')throw new Error('mixed textview input lost');
if(globalThis.guiControlStat(120)!==1||globalThis.guiControlStat(136)!==0||globalThis.guiControlStat(152)!==0)throw new Error('mixed textview mode or identity lost');
let accepted;
d.on('change',event=>{
    if(!Object.isFrozen(event) || event.selectedId!==d.properties.selectedId)throw new Error('mutable or stale event snapshot');
    accepted=event;
});
const survivor=nativeRow(17,1), option=nativeRow(16,0);
if(!survivor || !option)throw new Error('missing native row');
c.focus(); if(c.properties.selectedId!==null)throw new Error('focus selected an item');
const selectionBadPacket=w._scenePacket.slice();
for(let selectionIndex=0;selectionIndex<selectionBadPacket[10];selectionIndex++){
    const selectionWord=160+selectionIndex*32;
    if(selectionBadPacket[selectionWord]!==17)continue;
    const selectionRaw=new Uint8Array(selectionBadPacket.buffer);
    const selectionPayloadAt=selectionBadPacket[selectionWord+31];
    selectionRaw[selectionRaw.indexOf(30,selectionPayloadAt)+1]=97;
}
if(globalThis.guiNative(selectionBadPacket)>=0)throw new Error('duplicate native payload accepted');
if(nativeRow(17,1)!==survivor)throw new Error('invalid packet mutated native rows');
select(17,2); const n=selectionPoller.poll(0); for(let i=0;i<n;i++)selectionPoller.run(i);
console.log(c.properties.selectedId,d.properties.selectedId);
c.update({items:[{id:'b',label:'Два'},{id:'a',label:'Один'}]});
if(nativeRow(17,0)!==survivor)throw new Error('row identity changed');
select(17,2); c.update({items:[{id:'a',label:'Один'}]});
const q=selectionPoller.poll(0); for(let i=0;i<q;i++)selectionPoller.run(i);
console.log(c.properties.selectedId);
select(16,1); const r=selectionPoller.poll(0); for(let i=0;i<r;i++)selectionPoller.run(i);
console.log(d.properties.selectedId);
d.update({items:[]});
if(accepted.selectedId!=='я' || d.properties.selectedId!==null)throw new Error('event snapshot changed after replacement');
w.close(); w.open(); w.dispose();
if(nativeRow(0,0)!==nativeRow(0,1))throw new Error('native snapshot leak');
if(nativeRow(0,3)!==0)throw new Error('native row reference leak');
console.log('closed');
`,
                    stress,
                    { selection: true },
                ),
            );
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(result.stdout, "b null\nnull\nя\nclosed\n");
        },
    );
    test(`GUI selection sample compiles (GC stress ${stress})`, () => {
        for (const source of [
            "site/samples/gui-selection.linux.mjs",
            "tests/fixtures/gui/selection.mjs",
        ]) {
            const result = compile(readFileSync(source, "utf8"), {
                fileName: resolve(source),
                target: "linux-x64",
                gcStress: stress,
            });
            assert.ok(result.ok, JSON.stringify(result));
        }
    });
    test(
        `GUI real GTK selection input and accessibility (GC stress ${stress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_INPUT_TESTS !== "1",
        },
        () => {
            mkdirSync("work", { recursive: true });
            const directory = mkdtempSync(resolve("work/gui-selection-")),
                binary = join(directory, "selection"),
                evidence = resolve(
                    "work/gui-evidence/selection-bridge-" +
                        (stress ? "on" : "off"),
                );
            try {
                const fileName = resolve("tests/fixtures/gui/selection.mjs"),
                    source = readFileSync(fileName, "utf8"),
                    result = compile(source, {
                        fileName,
                        target: "linux-x64",
                        gcStress: stress,
                    });
                assert.ok(result.ok, JSON.stringify(result));
                writeFileSync(binary, result.image);
                chmodSync(binary, 0o755);
                writeFileSync(
                    join(directory, "compiler.json"),
                    JSON.stringify({
                        target: "linux-x64",
                        gcStress: stress,
                        images: {
                            selection: {
                                sha256: createHash("sha256")
                                    .update(result.image)
                                    .digest("hex"),
                                build: "production",
                                allocation_fault: null,
                            },
                        },
                    }),
                );
                mkdirSync(evidence, { recursive: true });
                writeFileSync(join(evidence, "fixture.mjs"), source);
                writeFileSync(join(evidence, "image.bin"), result.image);
                const run = spawnSync(
                    "python3",
                    [
                        resolve("tests/fixtures/gui/desktop.py"),
                        "drive",
                        "--selection",
                        "--backend",
                        "x11",
                        "--scale",
                        "1",
                        "--binary",
                        binary,
                        "--output",
                        evidence,
                    ],
                    { encoding: "utf8", timeout: stress ? 360000 : 180000 },
                );
                writeFileSync(
                    join(evidence, "driver.stdout.txt"),
                    run.stdout || "",
                );
                writeFileSync(
                    join(evidence, "driver.stderr.txt"),
                    run.stderr || "",
                );
                writeFileSync(
                    join(evidence, "result.json"),
                    JSON.stringify({
                        gcStress: stress,
                        status: run.status,
                        signal: run.signal,
                        error: run.error?.message,
                    }),
                );
                assert.equal(run.status, 0, run.stderr + run.stdout);
                assert.equal(
                    JSON.parse(
                        readFileSync(
                            join(evidence, "SELECTION-PASS.json"),
                            "utf8",
                        ),
                    ).live_atspi,
                    true,
                );
            } finally {
                rmSync(directory, { recursive: true, force: true });
            }
        },
    );
}
