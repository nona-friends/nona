import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { PassThrough } from "node:stream";
import {
    guiManagedSource,
    guiWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiControlProbe } from "./helpers/gui-controls-native.js";
import { guiConfirmationProbe } from "./helpers/gui-confirmation-native.js";
import { compile } from "../src/compiler.js";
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
import { executionFailure } from "./helpers/execution.js";
import { guiServiceProbe } from "./helpers/gui-service-trace.js";

function managed() {
    let poller: any,
        generation = 0,
        failure = 0,
        layouts = 0;
    const events: {
        code: number;
        id?: number;
        epoch?: number;
        text?: string;
        value?: number;
        request?: number;
        revision?: number;
        scale?: number;
        width?: number;
        height?: number;
        x?: number;
        y?: number;
        dx?: number;
        dy?: number;
    }[] = [];
    const calls: Uint32Array[] = [];
    const borrowed: Uint32Array[] = [];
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
            borrowed.push(p);
            if (failure) {
                const code = failure;
                failure = 0;
                return code;
            }
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = ++generation;
            }
            if ((p[0] !== 3 && p[0] !== 14) || !events.length) return 0;
            const e = events.shift()!;
            p[1] = 0;
            p[2] = generation;
            p[6] = e.code;
            p[7] = e.width || 0;
            p[8] = e.height || 0;
            p[10] = e.id || 0;
            p[11] = e.epoch || 1;
            p[12] = e.value || 0;
            p[9] = e.scale || e.revision || 1;
            p[15] = e.request || 0;
            const bytes = new TextEncoder().encode(e.text || "");
            p[14] = bytes.length;
            new Uint8Array(p.buffer).set(bytes, 64);
            if (e.x !== undefined) {
                const view = new DataView(p.buffer);
                view.setFloat32(28, e.x, true);
                view.setFloat32(32, e.y!, true);
                if (e.code === 15) {
                    view.setFloat64(64, e.dx || 0, true);
                    view.setFloat64(72, e.dy || 0, true);
                }
            }
            return 1;
        },
    };
    runInNewContext(
        guiManagedSource +
            "\nconst originalScene=scene; scene=(...args)=>{countLayout();return originalScene(...args);};\nglobalThis.api = {Window, Element, state, deliverEvent};",
        Object.assign(context, {
            countLayout() {
                layouts++;
            },
        }),
    );
    return {
        ...context.api,
        calls,
        borrowed,
        events,
        get layouts() {
            return layouts;
        },
        fail(code: number) {
            failure = code;
        },
        get poller() {
            return poller;
        },
        drain() {
            const n = poller.poll(0);
            for (let i = 0; i < n; i++) poller.run(i);
        },
    };
}

test("GUI textview validates Unicode limits and immutable modes before native work", () => {
    const m = managed(),
        text = "Ж\n🐈".repeat(2000),
        view = new m.Element("textview", { text });
    assert.equal(text.length, 8000);
    assert.equal(view.properties.editable, true);
    assert.equal(view.properties.wrap, true);
    assert.equal(view.properties.role, "textbox");
    const old = view.properties;
    view.update({ editable: false, wrap: false });
    assert.equal(old.editable, true);
    assert.equal(view.properties.editable, false);
    for (const text of ["x".repeat(65536), "\ud800", "\udc00", "a\0b"])
        assert.throws(() => view.update({ text }));
    for (const props of [{ editable: 0 }, { wrap: "yes" }])
        assert.throws(() => view.update(props));
    assert.throws(() => new m.Element("entry", { editable: false }));
    assert.throws(() => new m.Element("text", { wrap: true }));
    new m.Element("entry", { text: "🐈".repeat(1024) });
    assert.throws(() => new m.Element("entry", { text: "🐈".repeat(1025) }));
    assert.equal(m.calls.length, 0);
});

test("GUI textview owns large input and empty edits, rejects stale revisions and rolls back", () => {
    const m = managed(),
        text = "Ж\n🐈".repeat(2000),
        view = new m.Element("textview", { width: "fill", height: 140 }),
        label = new m.Element("text", { text: "state", height: 20 }),
        root = new m.Element("column", { clip: true }, [view, label]),
        w = new m.Window().setRoot(root).open(),
        seen: string[] = [];
    view.on("input", (e: any) => {
        seen.push(e.text);
        w.show();
    });
    const old = view.properties;
    m.events.push(
        { code: 5, id: view.id, text },
        { code: 5, id: view.id, text: "" },
    );
    m.drain();
    assert.deepEqual(seen, [text, ""]);
    assert.equal(old.text, "");
    assert.equal(view.properties.text, "");
    m.events.push({ code: 5, id: view.id, text: "stale" });
    assert.equal(m.poller.poll(0), 1);
    view.update({ text });
    m.poller.run(0);
    assert.equal(view.properties.text, text);
    const packet = w._scenePacket,
        saved = packet.slice(),
        props = view.properties,
        revision = m.state(view).revision,
        epoch = m.state(view).epoch;
    m.fail(-6);
    assert.throws(() =>
        view.update({ text: "replacement", editable: false, wrap: false }),
    );
    assert.equal(view.properties, props);
    assert.equal(m.state(view).revision, revision);
    assert.deepEqual(packet, saved);
    view.update({ editable: false, wrap: false });
    assert.equal(m.state(view).revision, revision);
    assert.equal(m.state(view).epoch, epoch);
    const layouts = m.layouts;
    label.update({ text: "paint" });
    assert.equal(m.layouts, layouts);
    m.events.push({ code: 2, width: 480, height: 320 });
    m.drain();
    const commands = w._scenePacket,
        index = Array.from({ length: commands[10] }, (_, i) => i).find(
            (i) => commands[160 + i * 32] === 13,
        )!;
    assert.ok(index >= 0);
    const args = new Float64Array(commands.buffer, 640 + index * 128 + 8, 14);
    assert.equal(args[13], 0);
    assert.equal(args[0], view.id);
    m.events.push({ code: 5, id: view.id, revision, text: "old session" });
    assert.equal(m.poller.poll(0), 1);
    w.close();
    w.open();
    m.poller.run(0);
    assert.equal(view.properties.text, text);
    assert.ok(m.state(view).epoch > epoch);
    w.dispose();
});

for (const stress of [false, true]) {
    test(
        `GUI native textview transports bounded Unicode and preserves identity (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const text = "Ж\n🐈".repeat(2000);
            const source = `${guiWrapper}
let loop; globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let n=loop.poll(0);n;n=loop.poll(0))for(let i=0;i<n;i++)loop.run(i);}
const text='Ж\\n🐈'.repeat(2000), v=new Element('textview',{text,width:'fill',height:120}),
 label=new Element('text',{text:'state',height:20}),w=new Window().setRoot(new Element('column',{clip:true},[v,label])).open();drain();
if(globalThis.guiControlStat(120)!==1)throw Error('not a native textview');
let seen=0;const old=v.properties;
v.on('input',e=>{if(e.text!==(seen===0?text:''))throw Error('lossy payload');seen++;w.show();});
globalThis.guiTextviewEmit(0);globalThis.guiTextviewEmit(1);drain();
if(seen!==2||v.properties.text!==''||old.text!==text)throw Error('owned snapshots');
globalThis.guiTextviewEmit(0);if(loop.poll(0)!==1)throw Error('take');
v.update({text:'application'});loop.run(0);
if(v.properties.text!=='application'||seen!==2)throw Error('stale revision');
const sets=globalThis.guiControlStat(8),epoch=state(v).epoch;
v.update({editable:false,wrap:false});label.update({text:'paint'});w.resize(400,300);drain();
if(globalThis.guiControlStat(8)!==sets||state(v).epoch!==epoch||globalThis.guiControlStat(120)!==1)throw Error('replaced buffer');
if(globalThis.guiControlStat(136)!==0||globalThis.guiControlStat(152)!==0)throw Error('readonly/wrap flags');
globalThis.guiTextviewEmit(2);globalThis.guiTextviewEmit(3);globalThis.guiTextviewEmit(4);
w.close();w.open();drain();
if(globalThis.guiControlStat(120)!==2||state(v).epoch<=epoch)throw Error('reopen');
w.dispose();console.log('multiline',seen,globalThis.guiControlStat(24)===globalThis.guiControlStat(32));`;
            const run = runGuiProbe(
                guiControlProbe(source, stress, { inputText: text }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "multiline 2 true\n");
        },
    );

    test(
        `GUI native textview submission respects composition, focus and repeat (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let n=loop.poll(0);n;n=loop.poll(0))for(let i=0;i<n;i++)loop.run(i);}
const v=new Element('textview'),w=new Window().setRoot(v).open();let submits=0;
w.addShortcut(65293,4,()=>{submits++;});drain();
globalThis.guiTextviewEmit(2);drain();if(submits)throw Error('ordinary Enter submitted');
globalThis.guiTextviewEmit(5);drain();if(submits)throw Error('composition submitted');
globalThis.guiTextviewEmit(6);globalThis.guiTextviewEmit(7);globalThis.guiTextviewEmit(7);drain();
if(submits)throw Error('composition commit auto-repeat submitted before release');
globalThis.guiTextviewEmit(8);globalThis.guiTextviewEmit(7);globalThis.guiTextviewEmit(7);drain();
if(submits!==1)throw Error('duplicate submit');
globalThis.guiTextviewEmit(8);globalThis.guiTextviewEmit(7);drain();
if(submits!==2)throw Error('release latch');
globalThis.guiTextviewEmit(5);globalThis.guiTextviewEmit(9);globalThis.guiTextviewEmit(7);drain();
if(submits!==3)throw Error('focus latch');
w.dispose();console.log('submission',submits);`;
            const run = runGuiProbe(guiControlProbe(source, stress));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "submission 3\n");
        },
    );

    test(
        `GUI native textview failure preserves committed buffer (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const v=new Element('textview',{text:'old'}),w=new Window().setRoot(v).open(),packet=w._scenePacket,
 props=v.properties,epoch=state(v).epoch,sets=globalThis.guiControlStat(8);let failed=false;
try{v.update({text:'new',editable:false,wrap:false});}catch(e){failed=true;}
if(!failed||v.properties!==props||state(v).epoch!==epoch||w._scenePacket!==packet||globalThis.guiControlStat(8)!==sets)throw Error('rollback');
v.update({text:'new'});if(v.properties.text!=='new'||globalThis.guiControlStat(120)!==1)throw Error('retry');
w.dispose();console.log('rollback true');`;
            const run = runGuiProbe(
                guiControlProbe(source, stress, { failSecondRecording: true }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "rollback true\n");
        },
    );
}

for (const stress of [false, true]) {
    test(
        `GUI native textview large UTF-8 transfer retries without dropping FIFO ownership (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const text = "界".repeat(8000);
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let n=loop.poll(0);n;n=loop.poll(0))for(let i=0;i<n;i++)loop.run(i);}
const v=new Element('textview',{text:'界'.repeat(8000)}),w=new Window().setRoot(v).open();drain();
let seen=0;v.on('input',e=>{if(e.text!==(seen===0?'界'.repeat(8000):''))throw Error('payload');seen++;});
globalThis.guiTextviewEmit(0);globalThis.guiTextviewEmit(1);
const short=new Uint32Array(160);short[0]=14;
const freed=globalThis.guiControlStat(32);
if(globalThis.guiNative(short)!==-2||globalThis.guiControlStat(32)!==freed)throw Error('destructive short take');
drain();if(seen!==2)throw Error('FIFO retry');
globalThis.guiTextviewEmit(0);const before=globalThis.guiControlStat(24);
for(let i=0;i<260;i++)globalThis.guiTextviewEmit(0);
if(globalThis.guiControlStat(24)!==before+255)throw Error('overflow allocated newest');
w.close();if(globalThis.guiControlStat(24)!==globalThis.guiControlStat(32))throw Error('purge leaked');
w.open();drain();w.dispose();console.log('maximum 24000 true');`;
            const run = runGuiProbe(
                guiControlProbe(source, stress, { inputText: text }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "maximum 24000 true\n");
        },
    );

    test(
        `GUI native textview staged failure disconnects buffer and preedit sources (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const w=new Window().open(),v=new Element('textview',{text:'preserved'});let failed=false;
const before=globalThis.guiControlStat(168);
try{w.setRoot(v);}catch(e){failed=true;}
if(!failed||w.root!==null||v.properties.text!=='preserved'||globalThis.guiControlStat(120)!==1||globalThis.guiControlStat(8)!==0)throw Error('staged rollback');
if(globalThis.guiControlStat(168)-before!==9)throw Error('buffer/view/controller handlers not disconnected');
w.dispose();console.log('staged rollback true');`;
            const run = runGuiProbe(
                guiControlProbe(source, stress, { failArea: true }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "staged rollback true\n");
        },
    );
}

test("GUI batch owns text, excludes new work and rejects reentrant replacement", () => {
    const m = managed(),
        entry = new m.Element("entry"),
        w = new m.Window().setRoot(entry).open();
    const seen: string[] = [];
    entry.on("input", (e: any) => {
        seen.push(e.text);
        m.events.push({ code: 5, id: entry.id, text: "later" });
        if (seen.length < 3) {
            const before = m.calls.length;
            assert.equal(m.poller.poll(10), 0);
            assert.equal(
                m.calls.length,
                before,
                "nested poll cannot take or service ready work",
            );
        }
        m.poller.service();
        w.show(); // overwrite the shared packet between owned entries
    });
    for (const text of ["日本語", "", "é 🐈"])
        m.events.push({ code: 5, id: entry.id, text });
    assert.equal(m.poller.poll(0), 3);
    m.poller.run(1); // an out-of-order/duplicate index cannot take another record
    m.poller.run(0);
    m.poller.run(0);
    m.poller.run(1);
    m.poller.run(2);
    assert.deepEqual(seen, ["日本語", "", "é 🐈"]);
    assert.equal(
        m.events.length,
        3,
        "newly arriving records wait for the next batch",
    );
    w.dispose();
});

test("GUI unobserved keys defer public fields until delivery-time listener registration", () => {
    const m = managed(),
        entry = new m.Element("entry"),
        w = new m.Window().setRoot(entry).open(),
        seen: any[] = [];
    // An unobserved key still validates ownership but needs no public detail.
    const unobserved = {
        session: w._session,
        code: 10,
        id: entry.id,
        epoch: 1,
        get value() {
            return assert.fail("unobserved key detail was prepared");
        },
    };
    m.deliverEvent(unobserved);
    const off = entry.on("keyup", () => assert.fail("removed listener"));
    off();
    m.deliverEvent(unobserved);
    entry.on("keydown", () =>
        entry.on("keyup", (event: any) => seen.push(event)),
    );
    m.events.push(
        { code: 9, id: entry.id, value: 102 },
        { code: 10, id: entry.id, value: 102 },
        { code: 10, id: entry.id, value: 52 },
    );
    assert.equal(m.poller.poll(0), 3);
    for (let i = 0; i < 3; i++) m.poller.run(i);
    assert.deepEqual(
        seen.map((e) => [e.type, e.keyval, e.target === entry]),
        [
            ["keyup", 102, true],
            ["keyup", 52, true],
        ],
    );
    assert.notEqual(seen[0], seen[1], "each record owns a fresh public event");
    w.dispose();
});

test("GUI singleton listeners defer additions and preserve state without listeners", () => {
    const m = managed(),
        entry = new m.Element("entry"),
        toggle = new m.Element("toggle"),
        w = new m.Window()
            .setRoot(new m.Element("column", {}, [entry, toggle]))
            .open(),
        seen: string[] = [];
    const old = entry.properties;
    let off: () => void;
    off = entry.on("keyup", () => {
        seen.push("first");
        off();
        entry.on("keyup", () => seen.push("late"));
    });
    m.events.push(
        { code: 5, id: entry.id, text: "日本語 🐈" },
        { code: 6, id: toggle.id, value: 1 },
        { code: 10, id: entry.id, value: 102 },
        { code: 10, id: entry.id, value: 52 },
    );
    m.drain();
    assert.deepEqual(seen, ["first", "late"]);
    assert.equal(old.text, "");
    assert.equal(entry.properties.text, "日本語 🐈");
    assert.equal(toggle.properties.checked, true);
    w.dispose();
});

test("GUI service borrows a clean independent packet without changing taken event bytes", () => {
    const m = managed(),
        entry = new m.Element("entry"),
        w = new m.Window().setRoot(entry).open(),
        seen: string[] = [];
    entry.on("input", (e: any) => seen.push(e.text));
    m.events.push({ code: 5, id: entry.id, text: "日本語 é 🐈" });
    assert.equal(m.poller.poll(0), 1);
    const packet = m.borrowed.at(-1)!,
        bytes = packet.slice(),
        calls = m.calls.length;
    m.poller.service();
    m.poller.service(); // The managed clock stays at zero: no cadence throttle.
    assert.equal(m.calls.length, calls + 2);
    assert.ok(
        m.calls.slice(calls).every((value: Uint32Array) => value[0] === 12),
    );
    const service = m.calls.at(-1)!;
    assert.notEqual(m.borrowed.at(-1), packet);
    assert.deepEqual(packet, bytes);
    assert.equal(service[0], 12);
    assert.ok(service.subarray(1).every((value: number) => value === 0));
    assert.deepEqual(seen, []);
    m.poller.run(0);
    assert.deepEqual(seen, ["日本語 é 🐈"]);
    assert.equal(packet[0], 14);
    w.dispose();
});

test(
    "GUI small controls managed boundaries have bounded compiled forced-GC work",
    { skip: !canRunGuiProbe },
    (t) => {
        // Count managed work on a fixed clock. Desktop acceptance separately
        // exercises the live service cadence and real GTK input.
        const setup = readFileSync("tests/fixtures/gui/controls.mjs", "utf8")
            .replace(/^import .*;\r?\n/gm, "")
            .split('stage("listeners-start");')[0];
        const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const stat=globalThis.guiControlStat;
${setup}
for(let n;(n=loop.poll(0));)for(let i=0;i<n;i++)loop.run(i);
function measure(name,fn){const before=stat(96);fn();console.log('controls-cost',name,stat(96)-before);}
measure('updates',()=>{for(let i=1;i<=4;i++)label.update({text:'Background '+i});});
measure('services',()=>{for(let i=0;i<4;i++)loop.service();});
measure('polls',()=>{for(let i=0;i<4;i++)loop.poll(0);});
scratch[1]=window._session.slot;scratch[2]=window._session.generation;scratch[6]=7;
measure('focus-capture',()=>{for(let i=0;i<4;i++)captureEvent();});
let deliveries=0;for(const control of [run,choose,finish])for(const type of ['keydown','activate','keyup'])control.on(type,()=>{deliveries++;});
measure('mixed',()=>{for(let i=0;i<4;i++){
 label.update({text:'Background '+(i+5)});
 for(let j=0;j<10;j++)loop.service();
 globalThis.guiEmit(5);globalThis.guiEmit(11);
 const n=loop.poll(0);for(let j=0;j<n;j++)loop.run(j);
}});
console.log('controls-deliveries',deliveries);
console.log('controls-result',label.properties.text,Object.isFrozen(label.properties));
window.dispose();`;
        const result = runGuiProbe(
            guiControlProbe(source, true, { fixedClock: true }),
        );
        assert.equal(result.error, undefined, result.stdout);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        const costs = [
            ...result.stdout.matchAll(/^controls-cost (\S+) (\d+)$/gm),
        ];
        t.diagnostic(costs.map((row) => row[0]).join("\n"));
        assert.deepEqual(
            costs.map((row) => row[1]),
            ["updates", "services", "polls", "focus-capture", "mixed"],
        );
        // ae81d50c: 2865 / 221 / 309 / 433 / 9553 collections on this composition.
        assert.ok(Number(costs[0]![2]) < 3000, result.stdout);
        assert.ok(Number(costs[1]![2]) < 160, result.stdout);
        assert.ok(Number(costs[2]![2]) < 280, result.stdout);
        assert.ok(Number(costs[3]![2]) < 400, result.stdout);
        assert.ok(Number(costs[4]![2]) < 8600, result.stdout);
        assert.match(result.stdout, /controls-result Background 8 true/);
        assert.match(result.stdout, /controls-deliveries 12/);
    },
);

test("GUI batch revalidates revisions, detached controls and reopened sessions per callback", () => {
    for (const action of ["revision", "detach", "dispose", "reopen"]) {
        const m = managed(),
            entry = new m.Element("entry"),
            button = new m.Element("button"),
            root = new m.Element("column", {}, [button, entry]),
            w = new m.Window().setRoot(root).open();
        let inputs = 0;
        entry.on("input", () => inputs++);
        button.on("activate", () => {
            if (action === "revision") entry.update({ text: "application" });
            if (action === "detach") root.setChildren([button]);
            if (action === "dispose") entry.dispose();
            if (action === "reopen") {
                w.close();
                w.open();
            }
        });
        m.events.push(
            { code: 4, id: button.id },
            { code: 5, id: entry.id, text: "stale" },
        );
        assert.equal(m.poller.poll(0), 2);
        m.poller.run(0);
        m.poller.run(1);
        assert.equal(inputs, 0, action);
        w.dispose();
        assert.equal(m.poller.active(), 0);
    }
});

test("GUI batch copies pointer coordinates before callbacks overwrite the shared packet", () => {
    const m = managed(),
        button = new m.Element("button"),
        w = new m.Window().setRoot(button).open();
    const seen: number[][] = [];
    for (const type of ["pointerdown", "pointerup"])
        button.on(type, (event: any) => {
            seen.push([event.x, event.y]);
            w.inspectSurface();
        });
    m.events.push(
        { code: 11, id: button.id, x: 1.25, y: -7.5 },
        { code: 13, id: button.id, x: 82.5, y: 31.25 },
    );
    assert.equal(m.poller.poll(0), 2);
    m.poller.run(0);
    m.poller.run(1);
    assert.deepEqual(seen, [
        [1.25, -7.5],
        [82.5, 31.25],
    ]);
    w.dispose();
});

test("GUI batch releases consumed entries before throwing callbacks and last-entry reentry", () => {
    const m = managed(),
        button = new m.Element("button"),
        w = new m.Window().setRoot(button).open();
    let callbacks = 0;
    button.on("activate", () => {
        if (++callbacks === 1) throw new Error("expected callback failure");
        if (callbacks === 2) {
            m.events.push({ code: 4, id: button.id });
            assert.equal(
                m.poller.poll(0),
                1,
                "last entry no longer owns the ready list",
            );
            m.poller.run(0);
        }
    });
    m.events.push({ code: 4, id: button.id }, { code: 4, id: button.id });
    assert.equal(m.poller.poll(0), 2);
    assert.throws(() => m.poller.run(0), /expected callback failure/);
    m.poller.run(1);
    assert.equal(callbacks, 3);
    assert.equal(m.poller.poll(0), 0);
    w.dispose();
});

test("GUI batch rechecks chooser cancellation after an earlier callback", async () => {
    const m = managed(),
        button = new m.Element("button"),
        w = new m.Window().setRoot(button).open();
    const chooser = w.chooseFolder();
    button.on("activate", () => w.cancelFolder());
    m.events.push(
        { code: 4, id: button.id },
        { code: 20, request: 1, text: "/selected" },
    );
    assert.equal(m.poller.poll(0), 2);
    m.poller.run(0);
    m.poller.run(1);
    assert.equal(await chooser, null);
    assert.equal(m.poller.total(), 1);
    w.dispose();
});

test("GUI text-only redraw reuses layout and preserves controls transactionally", () => {
    const m = managed(),
        label = new m.Element("text", {
            text: "Background progress",
            height: 24,
        });
    const entry = new m.Element("entry", { text: "initial" });
    const button = new m.Element("button", { text: "Run" });
    const root = new m.Element("column", {}, [label, entry, button]);
    const w = new m.Window().setRoot(root).open();
    const attached = w._attached,
        bounds = m.state(entry).bounds;
    const layouts = m.layouts;
    const snapshot = label.properties;
    const packet = () => m.calls.filter((p: Uint32Array) => p[0] === 6).at(-1)!;
    label.update({ text: "Background 1" });
    assert.equal(snapshot.text, "Background progress");
    assert.ok(Object.isFrozen(label.properties));
    assert.deepEqual(Object.keys(label.properties), Object.keys(snapshot));
    assert.equal(m.layouts, layouts, "text paint must not walk layout");
    assert.equal(w._attached, attached);
    assert.equal(m.state(entry).bounds, bounds);
    assert.equal(
        packet()[12],
        1,
        "native repaint must bypass GTK reconciliation",
    );
    assert.ok(
        Buffer.from(packet().buffer).includes(Buffer.from("Background 1\0")),
    );
    m.fail(-6);
    assert.throws(
        () => label.update({ text: "FAILED" }),
        /scene update failed/,
    );
    assert.equal(label.properties.text, "Background 1");
    label.update({ text: "Background 2" });
    assert.equal(m.layouts, layouts);
    assert.ok(
        Buffer.from(packet().buffer).includes(Buffer.from("Background 2\0")),
    );
    label.update({ text: "a\nb" });
    assert.equal(m.layouts, layouts, "fixed height permits changed line count");
    assert.equal(packet()[12], 1);
    label.update({ text: "longer text beyond the committed UTF-8 storage\nb" });
    assert.equal(m.layouts, layouts, "storage growth repaints transactionally");
    root.update({ gap: 8 });
    assert.equal(packet()[12], 0);
    assert.ok(entry.bounds.y > bounds.y);
    w.close();
    w.open();
    assert.equal(packet()[12], 0, "reopen must recreate controls");
    w.dispose();
});

test("GUI text update rebuilds after property access reenters rendering", () => {
    for (const enumerate of [false, true]) {
        const m = managed(),
            label = new m.Element("text", { text: "initial" }),
            w = new m.Window().setRoot(label).open(),
            layouts = m.layouts;
        const patch = enumerate
            ? new Proxy(
                  { text: "small" },
                  {
                      ownKeys(target) {
                          label.update({ fontSize: 48 });
                          return Reflect.ownKeys(target);
                      },
                  },
              )
            : {
                  get text() {
                      label.update({ fontSize: 48 });
                      return "small";
                  },
              };
        label.update(patch);
        const packet = m.calls.filter((p: Uint32Array) => p[0] === 6).at(-1)!,
            view = new DataView(packet.buffer),
            textRecord = Array.from(
                { length: packet[10]! },
                (_, i) => 640 + i * 128,
            ).find((offset) => view.getUint32(offset, true) === 6)!;
        assert.equal(label.properties.fontSize, 16);
        assert.equal(view.getFloat64(textRecord + 40, true), 16);
        assert.equal(label.properties.text, "small");
        assert.ok(Buffer.from(packet.buffer).includes(Buffer.from("small\0")));
        assert.equal(packet[12], 0, "reentrant commits require full rendering");
        assert.equal(m.layouts, layouts + 2);
        w.dispose();
    }
});

test("GUI repeated short label paints keep committed packets and roll back failed recordings", () => {
    const m = managed(),
        label = new m.Element("text", {
            text: "Background progress",
            height: 24,
        }),
        w = new m.Window().setRoot(label).open(),
        original = w._scenePacket;
    const snapshot = label.properties;
    label.update({ text: "Background 1" });
    const first = w._scenePacket,
        firstBytes = first.slice();
    label.update({ text: "Background 2" });
    const current = w._scenePacket,
        committed = current.slice();
    assert.deepEqual(
        first,
        firstBytes,
        "each successful candidate owns its bytes",
    );
    m.fail(-6);
    assert.throws(
        () => label.update({ text: "FAILED" }),
        /scene update failed/,
    );
    assert.equal(w._scenePacket, current);
    assert.deepEqual(
        current,
        committed,
        "failure cannot mutate the committed packet",
    );
    assert.equal(label.properties.text, "Background 2");
    assert.equal(snapshot.text, "Background progress");
    label.update({ text: "Background 3" });
    assert.notEqual(w._scenePacket, current);
    assert.ok(
        Buffer.from(w._scenePacket.buffer).includes(
            Buffer.from("Background 3\0"),
        ),
    );
    w.close();
    w.open();
    assert.notEqual(w._scenePacket, original, "reopen owns a new recording");
    assert.notEqual(w._scenePacket, current);
    w.dispose();
});

test("GUI native close releases cached scene before disposal or reopen", () => {
    const m = managed();
    let w: any;
    w = new m.Window({
        onEvent(event: any) {
            if (event.type !== "close") return;
            assert.equal(w._scene, null);
            assert.equal(w._scenePacket, null);
            w.dispose();
        },
    })
        .setRoot(new m.Element("text", { text: "cached" }))
        .open();
    assert.ok(w._scenePacket);
    m.events.push({ code: 1 });
    m.drain();
    assert.equal(w._scenePacket, null);
    assert.equal(w._scene, null);
});

test("GUI text repaint retries full layout after a failed resize", () => {
    const m = managed(),
        label = new m.Element("text", { text: "Background progress" });
    const w = new m.Window({ width: 400, height: 340 }).setRoot(label).open();
    m.events.push({ code: 3, scale: 1 });
    m.drain();
    const previous = w._scenePacket;
    m.events.push({ code: 2, width: 420, height: 360 });
    assert.equal(m.poller.poll(0), 1);
    m.fail(-6);
    assert.throws(() => m.poller.run(), /scene update failed/);
    assert.equal(w._scenePacket, previous);
    label.update({ text: "Background 1" });
    assert.equal(w._scenePacket[12], 0);
    assert.equal(label.bounds.width, 420);
    m.events.push({ code: 3, scale: 2 });
    m.drain();
    label.update({ text: "scale repair" });
    assert.equal(
        w._scenePacket[12],
        0,
        "changed scale invalidates cached geometry",
    );
    label.update({ text: "scale retry" });
    assert.equal(w._scenePacket[12], 1);
    w.close();
    w.open();
    m.events.push({ code: 3, scale: 3 });
    m.drain();
    label.update({ text: "reopened scale" });
    assert.equal(
        w._scenePacket[12],
        1,
        "reopen establishes its own initial scale",
    );
    w.dispose();
});

test("GUI initial allocation with unchanged dimensions delivers resize without rebuilding the scene", () => {
    const m = managed(),
        sizes: number[][] = [],
        w = new m.Window({
            width: 400,
            height: 340,
            onEvent: (e: any) => sizes.push([e.width, e.height]),
        })
            .setRoot(new m.Element("entry", { text: "initial" }))
            .open();
    const scenes = () => m.calls.filter((p: Uint32Array) => p[0] === 6).length;
    const initial = scenes();
    m.events.push({ code: 2, width: 400, height: 340 });
    m.drain();
    assert.equal(
        scenes(),
        initial,
        "first mapping must leave time for GTK registration instead of rebuilding the identical scene",
    );
    m.events.push({ code: 2, width: 420, height: 360 });
    m.drain();
    assert.equal(
        scenes(),
        initial + 1,
        "a changed allocation still rebuilds layout and controls",
    );
    assert.deepEqual(sizes, [
        [400, 340],
        [420, 360],
    ]);
    w.dispose();
});

test("GUI controls defer redraws until startup input and pace slow updates", () => {
    const source = readFileSync(
        "tests/fixtures/gui/controls.mjs",
        "utf8",
    ).replace(/^import .*;\r?\n/gm, "");
    let now = 0;
    const redraws: any[][] = [];
    const entryInputs: ((event: { text: string }) => void)[] = [];
    const pending: { callback: () => void; when: number; repeat: number }[] =
        [];
    function schedule(callback: () => void, delay: number, repeat = 0) {
        const timer = { callback, when: now + delay, repeat };
        pending.push(timer);
        return timer;
    }
    class Element {
        kind: string;
        constructor(kind: string) {
            this.kind = kind;
        }
        on(type: string, handler: (event: { text: string }) => void) {
            if (this.kind === "entry" && type === "input")
                entryInputs.push(handler);
        }
        update() {
            now += 100;
        } // synchronous forced-GC work exceeds the 50 ms interval
    }
    class Window {
        setRoot() {
            return this;
        }
        open() {
            return this;
        }
        addShortcut() {}
    }
    runInNewContext(source, {
        Element,
        Window,
        spawn: () => ({ stdout: { on() {} }, on() {} }),
        process: { env: { NONA_GUI_CONTROLS_STARTUP_SNAPSHOT: "1" } },
        performance: { now: () => now },
        console: {
            log(...args: any[]) {
                if (args[0] === "redraw-end") redraws.push(args);
            },
        },
        setInterval: (callback: () => void, delay: number) =>
            schedule(callback, delay, delay),
        setTimeout: schedule,
    });
    pending.sort((a, b) => a.when - b.when);
    const first = pending.shift()!;
    now = first.when;
    if (first.repeat) schedule(first.callback, first.repeat, first.repeat);
    first.callback();
    assert.equal(
        now,
        50,
        "the startup timer must leave the semantic tree intact",
    );
    assert.deepEqual(redraws, []);
    for (const input of entryInputs) input({ text: "Unicode edit" });
    pending.sort((a, b) => a.when - b.when);
    const released = pending.shift()!;
    now = released.when;
    released.callback();
    assert.equal(now, 200);
    assert.equal(
        Math.min(...pending.map((timer) => timer.when)),
        250,
        "the next redraw must be 50 ms after completion, leaving GTK time to dispatch AT-SPI",
    );
    for (let i = 0; i < 3; i++) {
        pending.sort((a, b) => a.when - b.when);
        const timer = pending.shift()!;
        now = timer.when;
        timer.callback();
    }
    assert.deepEqual(
        redraws.map((r) => r[1]),
        [2, 3, 4, 5],
        "IME discovery must observe real completions after the first three samples",
    );
});

for (const stress of [false, true])
    test(
        `GUI textview and password size and move their direct GTK children (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
const view=new Element('textview',{x:-8,y:-4,width:83,height:61});
const password=new Element('password',{x:-13,y:66,width:93,height:41,text:'secret'});
const root=new Element('stack',{width:100,height:120,clip:true},[view,password]);
const w=new Window({width:100,height:120}).setRoot(root).open();
console.log('placement',globalThis.guiControlStat(176),globalThis.guiControlStat(184));
w.dispose();`;
            const result = runGuiProbe(
                guiControlProbe(source, stress, { verifyTextPlacement: true }),
            );
            assert.equal(result.error, undefined);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(result.stdout, "placement 2 2\n");
        },
    );

test("GUI controls deliver copied Unicode state before listeners and invalidate detached events", () => {
    const m = managed(),
        e = new m.Element("entry", {
            text: "old",
            accessibleName: "Service name",
        });
    const w = new m.Window().setRoot(e).open(),
        seen: string[] = [];
    e.on("input", (event: any) =>
        seen.push(event.text + ":" + e.properties.text),
    );
    m.events.push({ code: 5, id: e.id, text: "日本語 e\u0301 🐈" });
    m.drain();
    assert.deepEqual(seen, ["日本語 e\u0301 🐈:日本語 e\u0301 🐈"]);
    m.events.push({ code: 5, id: e.id, text: "late" });
    assert.equal(m.poller.poll(0), 1);
    w.setRoot(null);
    w.setRoot(e);
    m.poller.run();
    assert.equal(seen.length, 1);
    w.dispose();
});

test("GUI toggle events update state, listener removal and disposal stop delivery", () => {
    const m = managed(),
        e = new m.Element("toggle", { text: "Enabled", checked: false });
    const w = new m.Window().setRoot(e).open();
    let n = 0;
    const off = e.on("change", () => {
        assert.equal(e.properties.checked, true);
        n++;
    });
    m.events.push({ code: 6, id: e.id, value: 1 });
    m.drain();
    off();
    m.events.push({ code: 6, id: e.id });
    m.drain();
    assert.equal(n, 1);
    assert.equal(e.properties.checked, false);
    e.dispose();
    m.events.push({ code: 6, id: e.id, value: 1 });
    m.drain();
    assert.equal(n, 1);
    w.dispose();
});

for (const taken of [false, true])
    test(`GUI toggle captions preserve ${taken ? "taken" : "queued"} changes while checked updates replace state`, () => {
        const m = managed(),
            toggle = new m.Element("toggle", {
                text: "Enabled",
                checked: false,
            }),
            w = new m.Window().setRoot(toggle).open(),
            seen: boolean[] = [];
        toggle.on("change", (event: any) => {
            assert.equal(event.checked, toggle.properties.checked);
            seen.push(event.checked);
        });
        const deliver = () => {
            if (taken) m.poller.run();
            else m.drain();
        };
        m.events.push({ code: 6, id: toggle.id, value: 1, revision: 1 });
        if (taken) assert.equal(m.poller.poll(0), 1);
        toggle.update({ text: "New caption" });
        deliver();
        assert.deepEqual(seen, [true]);
        assert.equal(toggle.properties.text, "New caption");
        assert.equal(toggle.properties.checked, true);

        m.events.push({ code: 6, id: toggle.id, value: 0, revision: 1 });
        if (taken) assert.equal(m.poller.poll(0), 1);
        // Even an explicit write of the current value supersedes queued input.
        toggle.update({ checked: true });
        deliver();
        assert.deepEqual(seen, [true]);
        assert.equal(toggle.properties.checked, true);
        m.events.push({ code: 6, id: toggle.id, value: 0, revision: 2 });
        m.drain();
        assert.deepEqual(seen, [true, false]);
        assert.equal(toggle.properties.checked, false);
        w.dispose();
    });

test("GUI state revisions and disposal invalidate already-taken input", () => {
    const m = managed(),
        entry = new m.Element("entry", { text: "initial" }),
        w = new m.Window().setRoot(entry).open();
    let inputs = 0;
    entry.on("input", () => inputs++);
    m.events.push({
        code: 5,
        id: entry.id,
        text: "old native text",
        revision: 1,
    });
    assert.equal(m.poller.poll(0), 1);
    entry.update({ text: "application text" });
    m.poller.run();
    assert.equal(entry.properties.text, "application text");
    assert.equal(inputs, 0);
    m.events.push({ code: 5, id: entry.id, text: "current", revision: 2 });
    m.drain();
    assert.equal(entry.properties.text, "current");
    assert.equal(inputs, 1);
    m.events.push({
        code: 5,
        id: entry.id,
        text: "after disposal",
        revision: 2,
    });
    assert.equal(m.poller.poll(0), 1);
    w.dispose();
    m.poller.run();
    assert.equal(inputs, 1);
    assert.equal(m.poller.total(), 0);
});

test("GUI listeners observe FIFO snapshots and honor removal/disposal during delivery", () => {
    const m = managed(),
        e = new m.Element("entry"),
        w = new m.Window().setRoot(e).open(),
        seen: string[] = [];
    let off = () => {};
    e.on("input", (event: any) => {
        seen.push(event.text);
        off();
        if (event.text === "second") w.dispose();
    });
    off = e.on("input", () => seen.push("removed"));
    e.on("input", () => seen.push("observer"));
    m.events.push(
        { code: 5, id: e.id, text: "first" },
        { code: 5, id: e.id, text: "second" },
    );
    m.drain();
    m.drain();
    assert.deepEqual(seen, ["first", "observer", "second"]);
});

test("GUI chooser stays referenced through late cancellation and settles across parent reopen", async () => {
    const m = managed(),
        w = new m.Window().open();
    const chosen = w.chooseFolder({
        title: "Choose workspace",
        initialFolder: "/tmp",
    });
    const request = m.calls.at(-1)![15]!;
    assert.equal(m.poller.total(), 2);
    m.events.push({ code: 20, request, text: "/tmp/日本語" });
    m.drain();
    assert.equal(await chosen, "/tmp/日本語");
    assert.equal(m.poller.total(), 1);
    const cancelled = w.chooseFolder();
    const late = m.calls.at(-1)![15]!;
    w.close();
    w.open();
    m.events.push({ code: 20, request: late, text: "/must/not/deliver" });
    m.drain();
    assert.equal(await cancelled, null);
    assert.equal(m.poller.total(), 1);
    const pending = w.chooseFolder();
    const last = m.calls.at(-1)![15]!;
    w.dispose();
    assert.equal(m.poller.active(), 1);
    m.events.push({ code: 20, request: last });
    m.drain();
    assert.equal(await pending, null);
    assert.equal(m.poller.total(), 0);
});

test("GUI chooser cancellation after native extraction overrides a selected path", async () => {
    const m = managed(),
        w = new m.Window().open();
    const selection = w.chooseFolder(),
        request = m.calls.at(-1)![15]!;
    m.events.push({ code: 20, request, text: "/selected" });
    assert.equal(m.poller.poll(0), 1);
    w.cancelFolder();
    assert.equal(m.poller.active(), 2);
    m.poller.run();
    assert.equal(await selection, null);
    const failure = w.chooseFolder(),
        failed = m.calls.at(-1)![15]!;
    const rejected = assert.rejects(failure, /folder selection failed/);
    m.events.push({ code: 20, request: failed, value: 2 });
    m.drain();
    await rejected;
    w.dispose();
    assert.equal(m.poller.total(), 0);
});

test("GUI controls validate kinds, native roles, entry limits and shortcuts before native work", () => {
    const m = managed();
    assert.throws(() => new m.Element("entry", { checked: true }));
    assert.throws(() => new m.Element("button", { role: "textbox" }));
    assert.throws(() => new m.Element("entry", { text: "a".repeat(1025) }));
    const e = new m.Element("button", {
        text: "Run",
        role: "button",
        accessibleName: "Run service",
    });
    assert.throws(() => e.on("made-up", () => {}));
    const w = new m.Window();
    assert.throws(() => w.addShortcut(0, 0, () => {}));
    assert.equal(m.calls.length, 0);
});

test("GUI control viewport follows retained scroll/clip bounds without replacing entry generation", () => {
    const m = managed(),
        entry = new m.Element("entry", { x: 10, width: 100, height: 36 });
    const root = new m.Element(
        "stack",
        { width: 80, height: 50, padding: 5, scroll: true, scrollX: 20 },
        [entry],
    );
    const w = new m.Window().setRoot(root).open();
    function control() {
        const packet = m.calls.filter((p: Uint32Array) => p[0] === 6).at(-1)!;
        const view = new DataView(packet.buffer);
        for (let i = 0; i < packet[10]!; i++)
            if (view.getUint32(640 + i * 128, true) === 11)
                return Array.from({ length: 13 }, (_, j) =>
                    view.getFloat64(648 + i * 128 + j * 8, true),
                );
        throw new Error("entry missing");
    }
    assert.deepEqual(
        control().slice(1),
        [1, -5, 5, 100, 36, 0, 1, 1, 0, 5, 80, 36],
    );
    root.update({ scrollX: 25 });
    assert.deepEqual(
        control().slice(1),
        [1, -10, 5, 100, 36, 0, 1, 1, 0, 5, 80, 36],
    );
    w.dispose();
});

function constructionPublicationSource(publicFreeze = false, overhead = false) {
    assert.equal(
        guiWrapper.split("globalThis.guiFreezeProperties").length - 1,
        2,
    );
    const wrapper = publicFreeze
        ? guiWrapper.replaceAll("globalThis.guiFreezeProperties", "undefined")
        : guiWrapper;
    return `${wrapper}
const stat=globalThis.guiControlStat;
${overhead ? "const emptyBefore=stat(96);console.log('counter-overhead',stat(96)-emptyBefore);" : ""}
const before=stat(96);
let reads='';
const a=new Element('entry',{get text(){reads+='a';return 'Run';}});
const b=new Element('text',{get text(){reads+='b';return 'Status';},font:'gui-assets/Abel-Regular.ttf',fontFamily:'Abel',fontSize:20,lineHeight:26});
console.log('construction',stat(96)-before,reads);
const snapshot=a.properties,other=b.properties;
a.update({text:'Start'});
console.log('snapshots',Object.isFrozen(snapshot),Object.isFrozen(other),snapshot.text,a.properties.text,other.text,snapshot!==other,snapshot.padding===a.properties.padding);
const nativeBefore=stat(96);
acceptControlState(a,{code:5,text:''});const empty=state(a).props.text;
acceptControlState(a,{code:5,text:'日本語 é 🐈'});
const nativeWork=stat(96)-nativeBefore,publicationBefore=stat(96),published=a.properties;
console.log('publication',stat(96)-publicationBefore);
console.log('native',nativeWork,empty==='',snapshot.text==='Run',published.text==='日本語 é 🐈',Object.isFrozen(published));
`;
}

function constructionPublicationResult(stdout: string) {
    const match = stdout.match(
        /^construction (\d+) ab\nsnapshots true true Run Start Status true true\npublication (\d+)\nnative (\d+) true true true true\n$/,
    );
    assert.ok(match, stdout);
    const counts = [Number(match[1]), Number(match[2]), Number(match[3])];
    assert.ok(counts.every(Number.isSafeInteger), stdout);
    return counts;
}

test(
    "GUI snapshot publication bounds ordinary allocated blocks against public freeze",
    { skip: !canRunGuiProbe },
    (t) => {
        const allocations: number[][] = [];
        for (const publicFreeze of [false, true]) {
            const program = guiControlProbe(
                    constructionPublicationSource(publicFreeze, true),
                    false,
                ),
                counter = program.fragments
                    .find((f) => f.name === "gui.controlStat.code")!
                    .fixups.find((f) => f.target === "rt.gcEpoch")!;
            let blocks: number[] = [];
            for (const target of ["rt.blocks", "rt.gcEpoch"]) {
                counter.target = target;
                const result = runGuiProbe(program);
                assert.equal(result.error, undefined, result.stdout);
                assert.equal(result.status, 0, result.stderr + result.stdout);
                assert.match(result.stdout, /^counter-overhead 0\n/);
                const counts = constructionPublicationResult(
                    result.stdout.replace(/^counter-overhead 0\n/, ""),
                );
                t.diagnostic(
                    JSON.stringify({ publicFreeze, counter: target, counts }),
                );
                if (target === "rt.blocks") blocks = counts;
                else assert.deepEqual(counts, [0, 0, 0]);
            }
            allocations.push(blocks);
        }
        const bound = (counts: number[]) =>
            assert.ok(
                counts[1]! < 80,
                "allocated blocks per snapshot publication: " + counts[1],
            );
        bound(allocations[0]!);
        assert.throws(() => bound(allocations[1]!), assert.AssertionError);
    },
);

for (const gcStress of [false, true]) {
    test(
        `GUI controls label repaint bounds cumulative managed work (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        (t) => {
            const fixture = `
globalThis.__nonaIoLoop=()=>{};
const stat=globalThis.guiControlStat;
const label=new Element('text',{text:'Background progress',height:24});
const entry=new Element('entry',{text:'initial',accessibleName:'Service name',width:300});
const run=new Element('button',{text:'Run service',width:180});
const toggle=new Element('toggle',{text:'Enabled',width:180});
const choose=new Element('button',{text:'Choose folder',width:180});
const finish=new Element('button',{text:'Finish probe',width:180});
const w=new Window({width:400,height:340}).setRoot(new Element('column',{padding:12,gap:8},[entry,run,toggle,choose,finish,label])).open();
const snapshot=label.properties,n=stat(96),sets=stat(104),draws=globalThis.guiStat(14);
for(let i=0;i<12;i++)label.update({text:'Background '+i});
console.log('cost',stat(96)-n,stat(104)-sets,globalThis.guiStat(14)-draws);
console.log('state',snapshot.text,label.properties.text,entry.properties.text,Object.isFrozen(snapshot));
label.update({text:'日本語 é 🐈'});
console.log('unicode',new TextDecoder().decode(new Uint8Array(w._scenePacket.buffer)).includes('日本語 é 🐈'));
w.dispose();`;
            // Isolate label writing: both variants keep the same full-packet
            // bulk copy. A typed-source constructor's per-word path cannot be
            // credited as a native copy from a small-packet GC count.
            const labelCopy =
                /copySceneBytes\(\s*encoded\.buffer,\s*packet\.buffer,\s*encoded\.byteOffset,\s*encoded\.length,\s*offset,?\s*\);/g;
            assert.equal([...guiWrapper.matchAll(labelCopy)].length, 1);
            const bulkLabelWrapper = guiWrapper.replace(
                labelCopy,
                "raw.set(encoded, offset);",
            );
            assert.notEqual(bulkLabelWrapper, guiWrapper);
            const source = guiWrapper + fixture;
            const result = runGuiProbe(
                guiControlProbe(source, gcStress, { fixedClock: true }),
            );
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            const match = result.stdout.match(
                /^cost (\d+) 0 12\nstate Background progress Background 11 initial true\nunicode true\n$/,
            );
            assert.ok(match, result.stdout);
            t.diagnostic(result.stdout.trim());
            if (gcStress) {
                const baseline = runGuiProbe(
                    guiControlProbe(bulkLabelWrapper + fixture, gcStress, {
                        fixedClock: true,
                    }),
                );
                assert.equal(baseline.error, undefined, baseline.stdout);
                assert.equal(
                    baseline.status,
                    0,
                    baseline.stderr + baseline.stdout,
                );
                const before = baseline.stdout.match(
                    /^cost (\d+) 0 12\nstate Background progress Background 11 initial true\nunicode true\n$/,
                );
                assert.ok(before, baseline.stdout);
                t.diagnostic("bulk label baseline: " + baseline.stdout.trim());
                assert.ok(
                    Number(match[1]) <= Number(before[1]) * 0.9,
                    "bounded label writes must save at least 10% of cumulative collections with packet copying held fixed: " +
                        JSON.stringify({
                            before: baseline.stdout,
                            after: result.stdout,
                        }),
                );
            }
        },
    );
    test(
        `GUI buffered takes never repump GTK or sleep (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const emit=globalThis.guiEmit,stat=globalThis.guiStat;
const button=new Element('button',{text:'Run'}),w=new Window().setRoot(button).open();
for(let n;(n=loop.poll(0));)for(let i=0;i<n;i++)loop.run(i);
for(let i=0;i<3;i++){emit(5);emit(11);}
const iterations=stat(3),n=loop.poll(0);
console.log('snapshot',n,stat(3)-iterations);
for(let i=0;i<n;i++)loop.run(i);
const before=stat(3),sleep=stat(4);command(14);scratch[5]=10;
console.log('take',native(scratch),stat(3)-before,stat(4)===sleep);
command(14);scratch[5]=10;console.log('empty',native(scratch),stat(3)-before,stat(4)===sleep);
w.dispose();`;
            const result = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(
                result.stdout,
                "snapshot 8 1\ntake 1 0 true\nempty 0 0 true\n",
            );
        },
    );
    test(
        `GUI buffered native backlog shares mixed turns and yields after eight records (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        (t) => {
            const source = `import {nextTick} from 'node:process';\n${guiWrapper}
const register=globalThis.__nonaIoLoop;let loop;globalThis.__nonaIoLoop=p=>{loop=p;register(p);};
const emit=globalThis.guiEmit;
const button=new Element('button',{text:'Run'}),w=new Window().setRoot(button).open();
function dispatch(){const n=loop.poll(0);for(let i=0;i<n;i++)loop.run(i);return n;}
while(dispatch()){}
let open=true,turns=0,children=0,jobs=0,ticks=0,timers=0;
// This poller is READY in every full mixed enumeration, not just watched.
register({active:()=>+open,total:()=>+open,poll:()=>{turns++;return 1;},run:()=>{children++;}});
const seen=[],childAt=[],timerAt=[],objects=[];
function record(e){
 if(jobs!==seen.length||ticks!==seen.length)throw new Error('missing per-callback Promise/nextTick checkpoint');
 seen.push(e.type);objects.push(e);childAt.push(children);timerAt.push(timers);
 Promise.resolve().then(()=>jobs++);nextTick(()=>ticks++);
 if(seen.length===1)setTimeout(()=>{timers++;console.log('timer jobs',jobs);},0);
 if(seen.length===9){console.log(seen.join(','));console.log('fair',turns,children,childAt.join(','),timerAt[8],objects[0]!==objects[3],objects[0].keyval===65293);open=false;w.dispose();}
}
button.on('keydown',record);button.on('activate',record);button.on('keyup',record);
for(let i=0;i<3;i++){emit(5);emit(11);}`;
            const result = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(result.status, 0, result.stderr + result.stdout);
            t.diagnostic(result.stdout.trim());
            assert.match(
                result.stdout,
                /keydown,activate,keyup,keydown,activate,keyup,keydown,activate,keyup\nfair 1 1 0,0,0,0,0,0,0,0,1 [01] true true\n/,
            );
            assert.match(result.stdout, /timer jobs [89]\n/);
        },
    );
    test(
        `GUI queued key activation bounds managed dispatch work (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        (t) => {
            const source = `${guiWrapper}
const register=globalThis.__nonaIoLoop;let loop;globalThis.__nonaIoLoop=p=>{loop=p;register(p);};
const emit=globalThis.guiEmit,stat=globalThis.guiControlStat;
const button=new Element('button',{text:'Run'}),w=new Window().setRoot(button).open();
for(let n;(n=loop.poll(0));)for(let i=0;i<n;i++)loop.run(i);
let open=true,children=0;register({active:()=>+open,total:()=>+open,poll:()=>1,run:()=>{children++;}});
let jobs=0;
const seen=[];button.on('keydown',e=>{seen.push(e);queueMicrotask(()=>jobs++);});button.on('activate',e=>{if(jobs!==1)throw new Error('missing callback checkpoint');seen.push(e);});button.on('keyup',e=>{
seen.push(e);console.log('work',stat(96)-before);
console.log(seen.map(e=>e.type).join(','),seen[0]!==seen[1]&&seen[1]!==seen[2],seen[0].target===button,seen[0].keyval===65293,seen[2].keyval===65293,children);
open=false;w.dispose();});
emit(5);emit(11);
const before=stat(96);`;
            const result = runGuiProbe(
                guiControlProbe(source, gcStress, { fixedClock: true }),
            );
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            t.diagnostic(result.stdout.trim());
            const match = result.stdout.match(
                /^work (\d+)\nkeydown,activate,keyup true true true true 0\n$/,
            );
            assert.ok(match, result.stdout);
            if (gcStress)
                assert.ok(
                    Number(match[1]) < 2600,
                    "three FIFO events must avoid rebuilding event types and empty job drains: " +
                        result.stdout,
                );
        },
    );
    test(
        `GUI construction defers snapshot work until publication (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        (t) => {
            const source = constructionPublicationSource();
            const result = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            const [construction, publication, native] =
                constructionPublicationResult(result.stdout);
            t.diagnostic(result.stdout.trim());
            // Two real property bags, including the sample's font fields.
            // Eagerly freezing unobserved constructor state used 7330 GCs.
            assert.ok(construction! < 4000, result.stdout);
            assert.ok(
                native! < 400,
                "unpublished native edits must not freeze every property: " +
                    result.stdout,
            );
            assert.ok(
                publication! < 80,
                "GC epochs for publishing the private plain bag must avoid public descriptor objects: " +
                    result.stdout,
            );
        },
    );
}

for (const stress of [false, true])
    test(
        `GUI executable controls, copied text, FIFO overflow, cleanup and late chooser (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop = p => {loop=p;};
const emit=globalThis.guiEmit,stat=globalThis.guiControlStat;
const entry=new Element('entry',{text:'before',accessibleName:'Service name'});
const button=new Element('button',{text:'Run'}),toggle=new Element('toggle',{text:'Enabled'});
const root=new Element('column',{},[entry,button,toggle]);
const w=new Window({onEvent(e){if(e.type==='overflow')console.log('overflow',e.dropped);}}).setRoot(root).open();
function drain(){for(let i=0;i<320;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
drain();let inputs=0;
entry.on('input',e=>{inputs++;if(inputs===1)console.log('input',e.text,entry.properties.text===e.text);});
button.on('activate',()=>console.log('activate'));
button.on('keydown',e=>console.log('key',e.keyval));
button.on('pointerdown',e=>console.log('pointer',e.button,e.x,e.y,e.modifiers));
button.on('focus',()=>console.log('focus'));button.on('blur',()=>console.log('blur'));
w.addShortcut(115,4,()=>console.log('shortcut'));
toggle.on('change',()=>console.log('toggle',toggle.properties.checked));
emit(1);emit(2);drain();
const sets=stat(8);root.update({gap:3});console.log('entry preserved',stat(8)===sets);
emit(3);emit(4);emit(5);emit(8);emit(6);emit(7);emit(9);drain();
for(let i=0;i<260;i++)emit(1);
// Drain the overflow burst at the native boundary; the Unicode/state delivery
// above already crosses the managed boundary with forced GC at allocations.
let received=0,dropped=0;for(let i=0;i<260;i++){command(3);scratch[5]=0;if(native(scratch)){if(scratch[6]===5)received++;if(scratch[6]===14)dropped=scratch[12];}}
console.log('overflow',dropped,'received',received,'text freed',stat(24)===stat(32));
emit(1);const freed=stat(32);w.close();console.log('close frees',stat(32)===freed+1);
w.open();drain();
w.chooseFolder().then(p=>console.log('folder',p));emit(21);drain();
w.chooseFolder().then(p=>console.log('cancel',p));w.close();w.open();console.log('pending',loop.total());emit(21);drain();
w.chooseFolder().then(p=>console.log('failure missing',p),e=>console.log('failure',e.message.includes('failed')));emit(22);drain();
w.chooseFolder().then(p=>console.log('disposed',p));w.dispose();console.log('retained',loop.total());emit(20);drain();console.log('drained',loop.total(),stat(48)>0);
`;
            const result = runGuiProbe(guiControlProbe(source, stress));
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(
                result.stdout,
                "input 日本語 é 🐈 true\nentry preserved true\ntoggle true\nactivate\nkey 65293\nactivate\npointer 1 12 7 4\nfocus\nblur\nshortcut\noverflow 4 received 256 text freed true\nclose frees true\npending 2\nretained 1\ndrained 0 true\nfolder /tmp/日本語\ncancel null\nfailure true\ndisposed null\n",
            );
        },
    );

for (const gcStress of [false, true]) {
    test(
        `GUI text getter reentrancy preserves rendered font size (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const label=new Element('text',{text:'initial'});
const w=new Window().setRoot(label).open();
label.update({get text(){label.update({fontSize:48});return 'small';}});
const packet=w._scenePacket,view=new DataView(packet.buffer);
let font=0;
for(let i=0;i<packet[10];i++){const start=640+i*128;if(view.getUint32(start,true)===6)font=view.getFloat64(start+40,true);}
console.log(label.properties.text,label.properties.fontSize,font,packet[12]);
w.dispose();`;
            const result = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(result.stdout, "small 16 16 0\n");
        },
    );
    test(
        `GUI failed text recording preserves committed controls and retries (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const label=new Element('text',{text:'Background progress',height:24}),entry=new Element('entry',{text:'initial'});
const w=new Window().setRoot(new Element('column',{},[entry,label])).open();
const packet=w._scenePacket,targets=w._attached,stat=globalThis.guiControlStat;
const calls=stat(104),draws=globalThis.guiStat(14);
try {label.update({text:'failed'});} catch(e) {console.log('rollback',label.properties.text==='Background progress',w._scenePacket===packet,w._attached===targets);}
label.update({text:'Background 2'});
console.log('retry',label.properties.text==='Background 2',w._attached===targets,stat(104)-calls,globalThis.guiStat(14)-draws);
w.dispose();`;
            const result = runGuiProbe(
                guiControlProbe(source, gcStress, {
                    failSecondRecording: true,
                }),
            );
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(
                result.stdout,
                "rollback true true true\nretry true true 0 1\n",
            );
        },
    );
    test(
        `GUI caption updates preserve queued native toggle state (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const emit=globalThis.guiEmit,stat=globalThis.guiControlStat;
const toggle=new Element('toggle',{text:'Enabled',checked:false});
const w=new Window().setRoot(toggle).open();
function drain(){for(let i=0;i<10;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
drain();let changes=0;toggle.on('change',()=>changes++);
const sets=stat(16);emit(3);toggle.update({text:'New caption'});
console.log('caption preserves native state',stat(16)===sets);drain();
console.log('user change',changes,toggle.properties.checked,toggle.properties.text);
emit(3);toggle.update({checked:false});drain();
console.log('application state',changes,toggle.properties.checked,stat(16)===sets+1);
w.dispose();`;
            const run = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(
                run.stdout,
                "caption preserves native state true\nuser change 1 true New caption\napplication state 1 false true\n",
            );
        },
    );
    test(
        `GUI passes empty and Unicode control text and accessible labels to GTK (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
for(const kind of ['entry','button','toggle','textview']){
    const control=new Element(kind),w=new Window().setRoot(control).open();
    control.update({text:'日本語 é 🐈',accessibleName:'Label 🐈'});
    control.update({text:'',accessibleName:''});
    w.dispose();
}
console.log('checked strings',globalThis.guiControlStat(80));`;
            const run = runGuiProbe(
                guiControlProbe(source, gcStress, {
                    controlStrings: Array.from({ length: 4 }, () => [
                        "",
                        "",
                        "日本語 é 🐈",
                        "Label 🐈",
                        "",
                        "",
                    ]).flat(),
                }),
            );
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "checked strings 24\n");
        },
    );
    test(
        `GUI failed graphics candidate cannot roll back live controls (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let i=0;i<10;i++){const n=loop.poll(0);for(let j=0;j<n;j++)loop.run(j);}}
const w=new Window().open();drain();
const entry=new Element('entry'),root=new Element('column',{},[entry]);w.setRoot(root);
entry.on('input',e=>console.log('usable',e.text));
const disconnects=globalThis.guiStat(2),sets=globalThis.guiControlStat(8);
try{root.setChildren([entry,new Element('image',{src:'/missing.png'})]);}catch(e){console.log('rollback',root.children.length===1,globalThis.guiStat(2)===disconnects,globalThis.guiControlStat(8)===sets);}
globalThis.guiEmit(1);drain();w.dispose();`;
            const run = runGuiProbe(
                guiControlProbe(source, gcStress, {
                    failImage: true,
                    poisonScene: true,
                }),
            );
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(
                run.stdout,
                "rollback true true true\nusable 日本語 é 🐈\n",
            );
        },
    );
    test(
        `GUI native sibling reorder and insertion preserve entry state (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const stat=globalThis.guiControlStat,a=new Element('entry'),b=new Element('button');
const root=new Element('stack',{},[a,b]),w=new Window().setRoot(root).open();
const sets=stat(8);console.log('initial',stat(64));
root.setChildren([b,a]);console.log('reorder',stat(64));
root.setChildren([new Element('button'),b,a]);console.log('insert',stat(64),stat(72),stat(8)===sets);w.dispose();`;
            const run = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(
                run.stdout,
                "initial 12\nreorder 1221\ninsert 1221421 102042 true\n",
            );
        },
    );
    test(
        `GUI independent window shortcuts survive another window's disposal and reopen (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const emit=globalThis.guiEmit,a=new Window().open(),b=new Window().open();
a.addShortcut(115,4,()=>console.log('first'));
b.addShortcut(115,4,()=>console.log('second'));
function drain(){for(let i=0;i<20;i++){const n=loop.poll(0);for(let j=0;j<n;j++)loop.run(j);}}
drain();emit(9,a._session.slot);emit(9,b._session.slot);a.close();drain();
a.open();emit(9,a._session.slot);emit(9,b._session.slot);drain();
a.dispose();emit(9,b._session.slot);drain();b.dispose();console.log('empty',loop.total());`;
            const run = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(
                run.stdout,
                "second\nfirst\nsecond\nsecond\nempty 0\n",
            );
        },
    );
    test(
        `GUI release events, stale state and terminal close survive input pressure (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const emit=globalThis.guiEmit,stat=globalThis.guiControlStat;
const entry=new Element('entry'),button=new Element('button',{text:'Run'});
const w=new Window({onEvent(e){if(e.type==='close')console.log('closed');}}).setRoot(new Element('column',{},[entry,button])).open();
function drain(){for(let i=0;i<270;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
drain();let inputs=0;
entry.on('input',()=>inputs++);
button.on('keyup',e=>console.log('keyup',e.keyval));
button.on('pointerup',e=>console.log('pointerup',e.button,e.x,e.y));
emit(10);emit(11);emit(1);entry.update({text:'application'});drain();
console.log('state',inputs,entry.properties.text);
for(let i=0;i<260;i++)emit(1);
const copies=stat(24);emit(12);drain();
console.log('terminal',!w.isOpen,loop.total(),stat(32)===copies,inputs);
w.open();drain();w.dispose();`;
            const run = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(run.error, undefined, run.stdout);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(
                run.stdout,
                "pointerup 1 12 7\nkeyup 65293\nstate 0 application\nclosed\nterminal true 0 true 0\n",
            );
        },
    );
    test(
        `GUI atomically replaces all 128 native controls (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            // Build one native scene without managed layout/string churn so
            // forcing a GC at every allocation remains a short, bounded probe.
            const source = `
const native=globalThis.guiNative,p=new Uint32Array(4257),v=new DataView(p.buffer);
p[0]=1;p[3]=640;p[4]=480;p[10]=1;p[11]=1;native(p);
p[0]=6;p[10]=128;p[11]=p.byteLength;
for(let i=0;i<128;i++){
 const r=640+i*128;
 v.setUint32(r,10,true);v.setUint32(r+4,17024,true);v.setUint32(r+120,17024,true);
 v.setFloat64(r+8,i+1,true);v.setFloat64(r+16,1,true);
 v.setFloat64(r+40,100,true);v.setFloat64(r+48,36,true);
 v.setFloat64(r+64,1,true);v.setFloat64(r+72,1,true);
 v.setFloat64(r+96,100,true);v.setFloat64(r+104,36,true);
}
console.log('initial',native(p));
for(let i=0;i<128;i++)v.setFloat64(648+i*128,i+129,true);
console.log('replacement',native(p));
p[0]=2;native(p);`;
            const run = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "initial 0\nreplacement 0\n");
        },
    );
    test(
        `GUI failed first scene releases staged controls (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop = () => {};
const w=new Window().open(),entry=new Element('entry',{text:'preserved'});
try {w.setRoot(entry);} catch(e) {console.log('rollback',w.root===null,entry.properties.text==='preserved',globalThis.guiStat(21)===2);}
w.dispose();`;
            const run = runGuiProbe(
                guiControlProbe(source, gcStress, { failArea: true }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout, "rollback true true true\n");
        },
    );
    test(
        `GUI initial allocation avoids repeated scene GC work (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        (t) => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const stat=globalThis.guiControlStat,label=new Element('text',{text:'Background progress',height:24});
const entry=new Element('entry',{text:'initial'});
const w=new Window({width:640,height:480}).setRoot(new Element('column',{},[entry,label])).open();
let before=stat(96);const start=performance.now();
if(loop.poll(0))loop.run();
console.log('allocation',stat(96)-before,performance.now()-start);
before=stat(96);let calls=stat(104);label.update({text:'Background 1',color:'#000000'});
console.log('full',stat(96)-before,stat(104)-calls);
before=stat(96);calls=stat(104);const draws=globalThis.guiStat(14),redraw=performance.now();label.update({text:'Background 2'});
console.log('redraw',stat(96)-before,performance.now()-redraw,entry.properties.text==='initial',stat(104)-calls,globalThis.guiStat(14)-draws);
w.dispose();`;
            const result = runGuiProbe(guiControlProbe(source, gcStress));
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            const match = result.stdout.match(
                /^allocation (\d+) [\d.]+\nfull (\d+) (\d+)\nredraw (\d+) [\d.]+ true (\d+) 1\n$/,
            );
            assert.ok(match, result.stdout);
            t.diagnostic(result.stdout.trim());
            assert.ok(
                Number(match[3]) > 0,
                "full path exercises real reconciliation",
            );
            assert.equal(
                Number(match[5]),
                0,
                "text paint must call no GTK control setters",
            );
            if (gcStress) {
                assert.ok(
                    Number(match[4]) < 1000,
                    "bounded text repaint GC work",
                );
                assert.ok(
                    Number(match[2]) > Number(match[4]) * 5,
                    "avoid full redraw work",
                );
            }
            // First mapping should only dispatch the native allocation, even if
            // collecting at every IR operation. An unnecessary scene took >5900
            // collections on this tiny tree; a real redraw must still do its work.
            if (gcStress) {
                assert.ok(Number(match[1]) < 1000, result.stdout);
                assert.ok(Number(match[2]) > 1000, result.stdout);
            }
        },
    );
    test(`GUI input/chooser fixture cross-compiles (GC stress ${gcStress})`, () => {
        const result = compile(
            readFileSync("tests/fixtures/gui/controls.mjs", "utf8"),
            {
                fileName: resolve("tests/fixtures/gui/controls.mjs"),
                target: "linux-x64",
                gcStress,
            },
        );
        assert.ok(result.ok, JSON.stringify(result));
    });
    test(
        `GUI real GTK accessibility, Unicode, input and chooser (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_INPUT_TESTS !== "1",
        },
        () => {
            mkdirSync("work", { recursive: true });
            const directory = mkdtempSync(resolve("work/gui-controls-")),
                binary = join(directory, "probe");
            // Keep backend-specific receipts with the workflow artifacts, including
            // failures. Only the temporary executable is removed.
            const evidence = resolve(
                "work/gui-evidence",
                "controls-" +
                    (process.env.GDK_BACKEND || "default") +
                    "-" +
                    (process.env.GDK_SCALE || "1") +
                    "-gc-" +
                    gcStress,
            );
            try {
                const fileName = resolve("tests/fixtures/gui/controls.mjs");
                const result = compile(readFileSync(fileName, "utf8"), {
                    fileName,
                    target: "linux-x64",
                    gcStress,
                });
                assert.ok(result.ok, JSON.stringify(result));
                writeFileSync(binary, result.image);
                chmodSync(binary, 0o755);
                mkdirSync(evidence, { recursive: true });
                writeFileSync(
                    join(evidence, "fixture.mjs"),
                    readFileSync("tests/fixtures/gui/controls.mjs"),
                );
                writeFileSync(join(evidence, "image.bin"), result.image);
                const run = spawnSync(
                    "python3",
                    [
                        resolve("tests/fixtures/gui/drive-controls.py"),
                        binary,
                        evidence,
                    ],
                    { encoding: "utf8", timeout: 180000 },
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
                    executionFailure({
                        build: "production",
                        gcStress,
                        status: run.status,
                        signal: run.signal,
                        error: run.error,
                    }) + "\n",
                );
                // Explicit, separately identified replay only. Never replace the
                // production image, receipts or outcome with an instrumented run.
                if (process.env.NONA_GUI_SERVICE_DIAGNOSTIC === "1") {
                    const diagnostic = evidence + "-service-diagnostic";
                    mkdirSync(diagnostic, { recursive: true });
                    try {
                        const probe = guiServiceProbe(
                            gcStress,
                            join(diagnostic, "controls.service.bin"),
                        );
                        const instrumented = join(directory, "service-probe");
                        writeFileSync(instrumented, probe.image);
                        chmodSync(instrumented, 0o755);
                        writeFileSync(
                            join(diagnostic, "image.bin"),
                            probe.image,
                        );
                        writeFileSync(
                            join(diagnostic, "fixture.mjs"),
                            readFileSync(fileName),
                        );
                        writeFileSync(
                            join(diagnostic, "controls.service-schema.json"),
                            JSON.stringify({
                                phases: probe.phases,
                                costs: probe.costs,
                                bytes: probe.bytes,
                                capacity: probe.capacity,
                            }),
                        );
                        const replay = spawnSync(
                            "python3",
                            [
                                resolve("tests/fixtures/gui/drive-controls.py"),
                                instrumented,
                                diagnostic,
                                "--service-diagnostic",
                            ],
                            { encoding: "utf8", timeout: 180000 },
                        );
                        writeFileSync(
                            join(diagnostic, "driver.stdout.txt"),
                            replay.stdout || "",
                        );
                        writeFileSync(
                            join(diagnostic, "driver.stderr.txt"),
                            replay.stderr || "",
                        );
                        writeFileSync(
                            join(diagnostic, "result.json"),
                            executionFailure({
                                build: "service-diagnostic",
                                gcStress,
                                status: replay.status,
                                signal: replay.signal,
                                error: replay.error,
                            }) + "\n",
                        );
                    } catch (error) {
                        writeFileSync(
                            join(diagnostic, "diagnostic-error.txt"),
                            String(error),
                        );
                    }
                }
                assert.equal(run.error, undefined);
                assert.equal(run.status, 0, run.stderr + run.stdout);
            } finally {
                assert.equal(resolve(directory, ".."), resolve("work"));
                rmSync(directory, { recursive: true, force: true });
            }
        },
    );
}

for (const [fixture, requestCode, resultCode, progressDelay] of [
    ["confirmation", 19, 27, 100],
    ["file-choice", 21, 28, 250],
] as const)
    test(`GUI hosted ${fixture} owner close waits for its lifecycle signal and late cancellation`, async () => {
        const m = managed(),
            stdin = new PassThrough(),
            timers = new Map<number, () => any>(),
            intervals = new Map<number, () => void>(),
            events: any[] = [],
            initialFolder = "/tmp/nona file fixture";
        const surfaceObserver = readFileSync(
            "tests/fixtures/gui/fixture-surface.mjs",
            "utf8",
        ).replace(/^export /m, "");
        const { window, invoker } = runInNewContext(
            surfaceObserver +
                "\n" +
                readFileSync(
                    `tests/fixtures/gui/${fixture}.mjs`,
                    "utf8",
                ).replace(/^import .*;\r?\n/gm, "") +
                "\n;({window, invoker});",
            {
                Window: m.Window,
                Element: m.Element,
                process: {
                    argv:
                        fixture === "file-choice"
                            ? ["nona", "owner-close", initialFolder]
                            : ["nona", "owner-close"],
                    pid: 42,
                    stdin,
                    env: { GDK_SCALE: "2" },
                },
                readFile: async () => new Uint8Array([1]),
                setTimeout(callback: () => any, delay: number) {
                    timers.set(delay, callback);
                    return delay;
                },
                clearTimeout: (delay: number) => timers.delete(delay),
                setInterval(callback: () => void, delay: number) {
                    intervals.set(delay, callback);
                    return delay;
                },
                clearInterval: (delay: number) => intervals.delete(delay),
                console: {
                    log: (line: string) => events.push(JSON.parse(line)),
                },
            },
        );
        try {
            let scaleFactor = 1;
            // Supply compositor observations while exercising the real helper.
            window.inspectSurface = () => ({
                mapped: true,
                width: 480,
                height: 300,
                scaleFactor,
            });
            const checkSurface = intervals.get(50)!;
            checkSurface();
            assert.equal(events.length, 0, "ignore the prior mapped scale");
            scaleFactor = 2;
            checkSurface();
            assert.equal(events[0].type, "ready");
            assert.equal(events[0].scenario, "owner-close");
            assert.equal(events[0].surface.scaleFactor, 2);
            assert.equal(intervals.size, 0);
            m.events.push({ code: 4, id: invoker.id });
            m.drain();
            const requestPacket = m.calls.find(
                (p: Uint32Array) => p[0] === requestCode,
            )!;
            if (fixture === "file-choice")
                assert.equal(
                    new TextDecoder()
                        .decode(new Uint8Array(requestPacket.buffer, 640, 4096))
                        .split("\0", 1)[0],
                    initialFolder,
                );
            const request = requestPacket[15];
            await timers.get(progressDelay)!();
            assert.ok(events.some((event) => event.type === "progress"));
            assert.ok(
                window._session,
                "owner stays open until the driver signal",
            );
            assert.ok(!events.some((event) => event.type === "result"));
            await new Promise<void>((resolve) => {
                stdin.once("end", resolve);
                stdin.end();
            });
            assert.ok(
                window._session === null,
                "EOF calls the real Window.close()",
            );
            assert.equal(events.at(-1).type, "owner-close");
            assert.equal(events.at(-1).source, "application");
            assert.equal(
                m.poller.total(),
                1,
                "retain the pending native completion",
            );
            assert.ok(!events.some((event) => event.type === "result"));
            m.events.push({
                code: resultCode,
                request,
                value: 1,
                text: "/tmp/stale.png",
            });
            m.drain();
            // Drain the fixture's cross-realm async continuation after delivery.
            await new Promise<void>((resolve) => setImmediate(resolve));
            const result = events.find((event) => event.type === "result");
            assert.ok(result, JSON.stringify(events));
            if (fixture === "confirmation") {
                assert.equal(result.result, "cancel");
                assert.equal(result.actions, 0);
            } else assert.equal(result.path, null);
            assert.equal(events.at(-1).type, "done");
            assert.equal(m.poller.total(), 0);
        } finally {
            stdin.destroy();
            window.dispose();
        }
    });

for (const [method, properties] of [
    ["confirm", { message: "Confirm?", detail: "Details" }],
    [
        "chooseFile",
        {
            title: "Choose",
            initialFolder: "/tmp",
            filters: [{ name: "Images", patterns: ["*.png"] }],
        },
    ],
    ["chooseFolder", { title: "Choose", initialFolder: "/tmp" }],
] as const) {
    test(`GUI ${method} revalidates its session after option getters`, () => {
        for (const [property, value] of Object.entries(properties))
            for (const lifecycle of ["close", "dispose", "reopen"]) {
                const m = managed(),
                    w = new m.Window().open();
                let read = false;
                const options = Object.defineProperty({}, property, {
                    get() {
                        if (!read) {
                            read = true;
                            if (lifecycle === "dispose") w.dispose();
                            else w.close();
                            if (lifecycle === "reopen") w.open();
                        }
                        return value;
                    },
                });
                assert.throws(() => {
                    // Handle the old implementation's rejection so a failed
                    // assertion cannot leave an unhandled Promise behind.
                    w[method](options).catch(() => {});
                }, /not open|disposed|session changed/);
                assert.equal(read, true);
                assert.equal(
                    m.calls.some((p: Uint32Array) =>
                        [8, 19, 21].includes(p[0]!),
                    ),
                    false,
                    `${method}.${property} must not start native work after ${lifecycle}`,
                );
                assert.equal(m.poller.total(), lifecycle === "reopen" ? 1 : 0);
                w.dispose();
                assert.equal(m.poller.total(), 0);
            }
    });

    test(`GUI ${method} preserves a confirmation opened by an option getter`, async () => {
        const m = managed(),
            w = new m.Window().open();
        let pending: Promise<string> | undefined;
        const options = Object.defineProperty(
            {},
            method === "confirm" ? "message" : "title",
            {
                get() {
                    pending ??= w.confirm();
                    return "Outer dialog";
                },
            },
        );
        const outer = w[method](options);
        outer.catch(() => {});
        const dialogs = m.calls.filter((p: Uint32Array) =>
            [8, 19, 21].includes(p[0]!),
        );
        assert.equal(dialogs.length, 1);
        await assert.rejects(outer, /pending/);
        assert.equal(m.poller.total(), 2);
        m.events.push({ code: 27, request: dialogs[0]![15], value: 1 });
        m.drain();
        assert.equal(await pending, "accept");
        w.dispose();
        assert.equal(m.poller.total(), 0);
    });

    test(`GUI ${method} removes work when native setup fails`, async () => {
        const m = managed(),
            w = new m.Window().open();
        m.fail(-6);
        await assert.rejects(w[method](), /operation failed/);
        assert.equal(m.poller.total(), 1);
        assert.equal(w._session.confirmation, null);
        w.dispose();
        assert.equal(m.poller.total(), 0);
    });
}

for (const method of ["confirm", "chooseFile"])
    test(`GUI ${method} removes work when modal setup throws before the native call`, async () => {
        const m = managed(),
            w = new m.Window().open(),
            before = m.calls.length;
        // Inject a failure after registration but before native ownership.
        Object.freeze(w._session);
        await assert.rejects(w[method](), /read only/);
        assert.equal(m.calls.length, before);
        assert.equal(m.poller.total(), 1);
        w.dispose();
        assert.equal(m.poller.total(), 0);
    });

test("GUI confirmation validates text, rejects overlaps and arbitrates choosers", async () => {
    const m = managed(),
        w = new m.Window().open();
    for (const options of [
        null,
        { message: 3 },
        { detail: "bad\0text" },
        { message: "x".repeat(512) },
    ])
        assert.throws(() => w.confirm(options));
    const chosen = w.chooseFolder();
    await assert.rejects(w.confirm(), /pending dialog/);
    w.cancelFolder();
    await assert.rejects(w.confirm(), /pending dialog/);
    const folderRequest = m.calls.find((p: Uint32Array) => p[0] === 8)![15];
    m.events.push({ code: 20, request: folderRequest, text: "/ignored" });
    m.drain();
    assert.equal(await chosen, null);
    const pending = w.confirm({
        message: "Delete item?",
        detail: "Cannot be undone",
    });
    const packet = m.calls.at(-1)!;
    assert.equal(packet[0], 19);
    assert.equal(
        new TextDecoder().decode(new Uint8Array(packet.buffer, 64, 12)),
        "Delete item?",
    );
    await assert.rejects(w.confirm(), /pending dialog/);
    await assert.rejects(w.chooseFolder(), /confirmation is pending/);
    assert.equal(m.poller.total(), 2);
    m.events.push({ code: 27, request: packet[15], value: 1 });
    m.drain();
    assert.equal(await pending, "accept");
    m.fail(-6);
    await assert.rejects(w.confirm(), /operation failed/);
    assert.equal(m.poller.total(), 1);
    w.dispose();
});

test("GUI merged pointer, scroll, choice and dialog events remain distinct", async () => {
    const m = managed(),
        pointer = new m.Element("stack", {
            pointerEvents: true,
            height: 200,
        }),
        choice = new m.Element("dropdown", {
            items: [{ id: "one", label: "One" }],
        }),
        root = new m.Element("column", { scroll: true }, [pointer, choice]),
        w = new m.Window({ width: 200, height: 80 }).setRoot(root).open(),
        seen: string[] = [];
    for (const type of ["pointermove", "pointerenter", "pointerleave"])
        pointer.on(type, (event: any) => {
            assert.equal(event.x, 12.5);
            assert.equal(event.y, 20.25);
            seen.push(event.type);
        });
    choice.on("change", () => seen.push("choice"));
    root.on("viewportchange", () => seen.push("viewport"));
    for (const code of [22, 23, 24])
        m.events.push({ code, id: pointer.id, x: 12.5, y: 20.25 });
    m.events.push(
        { code: 25, id: choice.id, value: 1 },
        { code: 26, value: 1 },
        { code: 15, x: 10, y: 10, dy: 10, value: 1 },
    );
    m.drain();
    m.drain(); // Viewport publication is deferred to the next poll turn.
    assert.equal(w.isActive, true);
    assert.equal(choice.properties.selectedId, "one");
    assert.equal(root.viewport.scrollY, 10);
    assert.deepEqual(seen, [
        "pointermove",
        "pointerenter",
        "pointerleave",
        "choice",
        "viewport",
    ]);
    const pending = w.confirm(),
        request = m.calls.at(-1)![15];
    m.events.push(
        { code: 27, request, value: 1 },
        { code: 22, id: pointer.id, x: 12.5, y: 20.25 },
        { code: 25, id: choice.id, value: 0 },
        { code: 15, x: 10, y: 10, dy: 10, value: 1 },
    );
    m.drain();
    assert.equal(await pending, "accept");
    assert.equal(seen.length, 5);
    assert.equal(root.viewport.scrollY, 10);
    assert.equal(choice.properties.selectedId, "one");
    w.dispose();
});

test("GUI confirmation suppresses copied owner actions throughout a poll batch", async () => {
    const m = managed(),
        button = new m.Element("button"),
        entry = new m.Element("entry"),
        w = new m.Window()
            .setRoot(new m.Element("column", {}, [button, entry]))
            .open();
    let pending: Promise<string> | undefined,
        actions = 0,
        keys = 0,
        pointers = 0,
        shortcuts = 0;
    button.on("activate", () => {
        actions++;
        pending = w.confirm();
    });
    button.on("keydown", () => keys++);
    button.on("pointerdown", () => pointers++);
    w.addShortcut(115, 4, () => shortcuts++);
    m.events.push(
        { code: 4, id: button.id },
        { code: 4, id: button.id },
        { code: 9, id: button.id },
        { code: 11, id: button.id },
        { code: 12, value: 1 },
        { code: 5, id: entry.id, text: "blocked" },
    );
    m.drain();
    assert.deepEqual([actions, keys, pointers, shortcuts], [1, 0, 0, 0]);
    assert.equal(entry.properties.text, "");
    assert.throws(() => entry.focus(), /owns focus/);
    // The completion and actions captured while modal share one batch. Clearing
    // the lock in the first delivery must not admit the following actions.
    const request = m.calls.find((p: Uint32Array) => p[0] === 19)![15];
    m.events.push(
        { code: 27, request, value: 1 },
        { code: 4, id: button.id },
        { code: 12, value: 1 },
    );
    m.drain();
    assert.equal(await pending, "accept");
    assert.equal(actions, 1);
    assert.equal(shortcuts, 0);
    m.events.push(
        { code: 9, id: button.id },
        { code: 11, id: button.id },
        { code: 12, value: 1 },
    );
    m.drain();
    assert.deepEqual([keys, pointers, shortcuts], [1, 1, 1]);
    w.dispose();
});

test("GUI confirmation is rooted until late completion, cancels once and ignores stale results", async () => {
    const m = managed(),
        w = new m.Window().open();
    let settlements = 0,
        destructive = 0;
    const begin = () =>
        w.confirm().then((result: string) => {
            settlements++;
            if (result === "accept") destructive++;
            return result;
        });
    const pending = begin();
    const request = m.calls.at(-1)![15];
    w.cancelConfirmation().cancelConfirmation();
    assert.equal(m.calls.filter((p: Uint32Array) => p[0] === 20).length, 1);
    assert.equal(m.poller.active(), 2);
    await assert.rejects(w.chooseFolder(), /pending/);
    m.events.push({ code: 27, request, value: 1 });
    m.drain();
    assert.equal(await pending, "cancel");
    const old = begin(),
        oldRequest = m.calls.at(-1)![15];
    w.close();
    w.open();
    const fresh = begin(),
        freshRequest = m.calls.at(-1)![15];
    m.events.push(
        { code: 27, request: oldRequest, value: 1 },
        { code: 27, request: oldRequest, value: 1 },
    );
    m.drain();
    assert.equal(await old, "cancel");
    assert.equal(m.poller.total(), 2);
    m.events.push(
        { code: 27, request: freshRequest, value: 1 },
        { code: 27, request: freshRequest, value: 1 },
    );
    m.drain();
    assert.equal(await fresh, "accept");
    assert.equal(destructive, 1);
    const disposed = begin(),
        last = m.calls.at(-1)![15];
    w.dispose();
    assert.equal(m.poller.total(), 1);
    m.events.push({ code: 27, request: last, value: 1 });
    m.drain();
    assert.equal(await disposed, "cancel");
    assert.equal(m.poller.total(), 0);
    assert.equal(settlements, 4);
});

test("GUI confirmation close event and cancellation after extraction fail safe", async () => {
    const m = managed(),
        w = new m.Window().open();
    let pending = w.confirm(),
        request = m.calls.at(-1)![15];
    m.events.push({ code: 27, request, value: 1 });
    assert.equal(m.poller.poll(0), 1);
    w.cancelConfirmation();
    m.poller.run(0);
    assert.equal(await pending, "cancel");
    pending = w.confirm();
    request = m.calls.at(-1)![15];
    m.events.push({ code: 1 });
    m.drain();
    m.events.push({ code: 27, request, value: 1 });
    m.drain();
    assert.equal(await pending, "cancel");
    assert.equal(m.poller.total(), 0);
});

test("GUI confirmation can retire a sole ready input before close and reopen", async () => {
    const m = managed(),
        button = new m.Element("button"),
        w = new m.Window().setRoot(button).open();
    let actions = 0;
    button.on("activate", () => actions++);
    m.events.push({ code: 4, id: button.id });
    assert.equal(m.poller.poll(0), 1);
    const pending = w.confirm(),
        request = m.calls.at(-1)![15];
    w.close();
    w.open();
    m.poller.run(0);
    m.events.push({ code: 27, request, value: 1 });
    m.drain();
    assert.equal(await pending, "cancel");
    assert.equal(actions, 0);
    w.dispose();
});

for (const stress of [false, true])
    test(
        `GUI native confirmation ownership, modality, identity focus and safe results (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
const complete=globalThis.guiConfirmComplete, stat=globalThis.guiConfirmStat, emit=globalThis.guiEmit;
function drain(){for(let i=0;i<320;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
const entry=new Element('entry'),button=new Element('button',{text:'Delete'});
const root=new Element('column',{},[entry,button]);const w=new Window().setRoot(root).open();drain();
let actions=0;button.on('activate',()=>actions++);w.addShortcut(115,4,()=>actions++);
button.focus();const focus=stat(40);
let destructive=0;w.confirm().then(r=>{if(r==='accept')destructive++;console.log('accept',r,destructive);});
console.log('capture',globalThis.guiConfirmCapture(w._session.slot)===1);
command(8,w._session);scratch[15]=10001;titleBytes.fill(0);new Uint8Array(scratch.buffer,640,4096).fill(0);
console.log('native arbitration',native(scratch)===-7);
command(19,w._session);scratch[15]=10002;console.log('native overlap',native(scratch)===-7);
for(let i=0;i<4;i++){emit(4);emit(5);emit(8);emit(9);}drain();
console.log('modal',actions===0,stat(8)===3);
const peer=new Window().open();peer.addShortcut(115,4,()=>actions++);emit(9,peer._session.slot);drain();console.log('independent owner',actions===1);peer.dispose();
complete(0,1);complete(0,0);drain();
console.log('once',stat(24)===1,'focus',stat(40)===focus);
console.log('capture released',globalThis.guiConfirmCapture(w._session.slot)===0);
w.confirm().then(r=>console.log('escape',r));complete(1,0);drain();
w.confirm().then(r=>console.log('error',r));complete(2,2);drain();
w.confirm().then(r=>console.log('detached',r));root.setChildren([entry]);complete(3,0);drain();console.log('fallback',stat(40)===0);
root.setChildren([entry,button]);button.focus();w.confirm().then(r=>console.log('disabled',r));button.update({enabled:false});complete(4,0);drain();console.log('disabled focus',stat(40)===0);
button.update({enabled:true});button.focus();w.confirm().then(r=>console.log('disposed invoker',r));button.dispose();complete(5,0);drain();console.log('disposed focus',stat(40)===0);
w.confirm().then(r=>console.log('old',r));w.close();w.open();
w.confirm().then(r=>console.log('new',r));complete(6,1);drain();
console.log('new retained',loop.total()===2);console.log('new modality',globalThis.guiConfirmCapture(w._session.slot)===1);complete(7,1);drain();
w.confirm().then(r=>console.log('disposed owner',r));w.dispose();console.log('callback retained',loop.total()===1);complete(8,1);drain();console.log('released',loop.total()===0);
const input=new Element('entry'),owner=new Window().setRoot(input).open();input.focus();const inputFocus=stat(40);globalThis.guiConfirmChildFocus();
owner.confirm().then(r=>console.log('internal child',r));complete(9,0);drain();console.log('internal focus',stat(40)===inputFocus);
input.focus();owner.confirm().then(r=>console.log('reattached',r));owner.setRoot(null);owner.setRoot(input);complete(10,0);drain();console.log('reattached focus',stat(40)===0);owner.dispose();
`;
            const result = runGuiProbe(guiConfirmationProbe(source, stress));
            assert.equal(result.error, undefined, result.stdout);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.equal(
                result.stdout,
                "capture true\nnative arbitration true\nnative overlap true\nmodal true true\nindependent owner true\nonce true focus true\ncapture released true\nfallback true\ndisabled focus true\ndisposed focus true\nnew retained true\nnew modality true\ncallback retained true\nreleased true\ninternal focus true\nreattached focus true\naccept accept 1\nescape cancel\nerror cancel\ndetached cancel\ndisabled cancel\ndisposed invoker cancel\nold cancel\nnew accept\ndisposed owner cancel\ninternal child cancel\nreattached cancel\n",
            );
        },
    );

test(
    "GUI native mixed-control modal focus retains state",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let i=0;i<100;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
const root=new Element('column'),w=new Window().setRoot(root).open();let events=0,request=0;
for(const kind of ['entry','textview','dropdown','list']){
 const props=kind==='dropdown'||kind==='list'?{items:[{id:'a',label:'A'},{id:'b',label:'B'}],selectedId:'b'}:{text:'Synthetic 🐈'};
 const control=new Element(kind,props);root.setChildren([control]);drain();
 control.on(kind==='dropdown'||kind==='list'?'change':'input',()=>events++);
 control.focus();const focus=globalThis.guiConfirmStat(40),before=JSON.stringify(control.properties);
 w.confirm();globalThis.guiConfirmComplete(request++,0);drain();
 console.log(kind,globalThis.guiConfirmStat(40)===focus,JSON.stringify(control.properties)===before,events===0);
}
w.dispose();
`;
        const result = runGuiProbe(
            guiConfirmationProbe(source, false, { selection: true }),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout,
            "entry true true true\ntextview true true true\ndropdown true true true\nlist true true true\n",
        );
    },
);

test(
    "GUI extracted folder ownership keeps 32 slots independent of confirmation",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
function drain(){for(let i=0;i<100;i++){const n=loop.poll(0);if(!n)break;for(let j=0;j<n;j++)loop.run(j);}}
const a=new Window().open(),b=new Window().open();drain();let folders=0;
for(let i=0;i<32;i++)a.chooseFolder().then(p=>{if(p===null)folders++;if(folders===32)console.log('folders',folders);});
a.chooseFolder().then(()=>console.log('overflow accepted'),e=>console.log('capacity',e.message.includes('-2')));
command(19,a._session);scratch[15]=10001;titleBytes.fill(0);scratch[160]=0;console.log('folder arbitration',native(scratch)===-7);
b.confirm().then(r=>console.log('independent confirmation',r));
console.log('pending',loop.total()===35);a.cancelFolder();
globalThis.guiFoldersComplete();globalThis.guiConfirmComplete(0,1);drain();a.dispose();b.dispose();console.log('released',loop.total()===0);
`;
        const result = runGuiProbe(guiConfirmationProbe(source, false));
        assert.equal(result.error, undefined, result.stdout);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.match(result.stdout, /folder arbitration true/);
        assert.match(result.stdout, /capacity true/);
        assert.match(result.stdout, /folders 32/);
        assert.match(result.stdout, /independent confirmation accept/);
        assert.match(result.stdout, /pending true/);
        assert.match(result.stdout, /released true/);
    },
);

test(
    "GUI native appearance rollback, replacement and theme reset preserve live widgets",
    { skip: !canRunGuiProbe },
    () => {
        const result = runGuiProbe(
            guiControlProbe(
                guiWrapper +
                    `
const look={normal:{fontFamily:'Sans',padding:2},focus:{color:'#112233'}};
const entry=new Element('entry',{text:'kept',appearance:look});
const toggle=new Element('toggle',{checked:true});
const w=new Window().setRoot(new Element('column',{},[entry,toggle])).open();
const stat=globalThis.guiControlStat,epoch=state(entry).epoch,props=toggle.properties;
const widgets=stat(0),texts=stat(8);
function verify(made,added,removed,released){
 if(stat(200)!==made||stat(208)!==added||stat(216)!==removed||stat(224)!==released)
    throw Error('providers '+stat(200)+' '+stat(208)+' '+stat(216)+' '+stat(224));
}
verify(1,2,0,0);
let failed=false;
try{ toggle.update({appearance:look}); }catch(e){failed=true;}
if(!failed||toggle.properties!==props)throw Error('parse rollback');
verify(3,2,0,2);
toggle.update({appearance:{checked:{background:'#ffaa00'}}});
verify(5,6,2,3);
entry.update({appearance:null});
verify(6,8,6,5);
if(stat(0)!==widgets||stat(8)!==texts||state(entry).epoch!==epoch)throw Error('widget replaced');
toggle.update({appearance:null});
verify(6,8,8,6);
entry.update({appearance:look});
w.dispose();verify(7,10,10,7);
console.log('restored');
`,
                false,
                { appearanceFailAt: 3 },
            ),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "restored\n");
    },
);
