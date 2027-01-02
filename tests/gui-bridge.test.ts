import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { compile, compileModuleToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { withNativeTarget } from "../src/backend/machine/context.js";
import { supportedNativeTargets, type Target } from "../src/target.js";
import { isFfiLibraryImport, parseFfiSignature } from "../src/ffi.js";
import { RuntimeBuilder, slot, failIf } from "../src/runtime/abi.js";
import { guiSystemCall } from "../src/runtime/gui-abi.js";
import { guiHelpers } from "../src/runtime/gui-bridge.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { replaceImport } from "./helpers/native.js";
import {
    canRunGuiProbe,
    guiProbe,
    guiWrapper,
    guiManagedSource,
    probeProgram,
    runGuiProbe,
} from "./helpers/gui-native.js";
import type { Reg, Xmm } from "../src/backend/machine/context.js";
import { runNative } from "./helpers/native.js";
import { executionFailure } from "./helpers/execution.js";
import { runOracle } from "./helpers/oracle.js";

const wrapper = guiManagedSource;
const source = `import {Window, Element, capabilities} from 'nona:gui';
const w = new Window({title:'Nona bridge',width:320,height:240});
w.setRoot(new Element('button', {
    text: 'Save',
    appearance: capabilities.controlAppearance ? { color: '#123456' } : null,
}));
w.open(); w.resize(400,300); w.show(); w.dispose();`;

test("GUI integrated runtime emits each native symbol once", () => {
    const bundle = withNativeTarget("linux-x64", () => guiHelpers().bundle);
    for (const names of [
        bundle.imports.map((entry) => entry.symbol),
        bundle.fragments.map((entry) => entry.name),
        bundle.functions.map((entry) => entry.begin),
    ])
        assert.equal(new Set(names).size, names.length);
});

test("GUI surface inspection requires an open session and copies native observations", () => {
    const m = managed();
    const window = new m.Window();
    assert.throws(() => window.inspectSurface(), /not open/);
    window.open();
    // No mapped surface is available in this managed-only double.
    const observation = window.inspectSurface();
    assert.equal(observation.mapped, false);
    assert.equal(observation.session, 1);
    assert.equal(observation.backend, "");
    assert.equal(observation.presentationTime, 0);
    assert.equal(m.calls.at(-1)?.[0], 11);
    window.dispose();
    assert.throws(() => window.inspectSurface(), /disposed/);
});

for (const gcStress of [false, true]) {
    test(
        `GUI surface inspection copies mapped GDK data across the native ABI (GC ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const program = guiProbe(
                `${guiWrapper}
const w = new Window(); w.open();
const s = w.inspectSurface();
console.log(s.backend, s.surface, s.mapped, s.width, s.height, s.scaleFactor,
    s.frame, s.presentationTime, s.complete, s.slot, s.session);
w.dispose();`,
                gcStress,
                { surface: true },
            );
            const result = runGuiProbe(program);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(
                result.stdout.trim(),
                "GdkWaylandDisplay 12345678:87654321 true 760 650 2 16 4294967303 true 0 1",
            );
        },
    );
}

// This double tests only the JS wrapper. Native ownership and GTK dispatch
// have separate executable tests below; a fake display establishes neither.
function managed(batch = false) {
    let poller: any,
        failure = 0,
        next = 0;
    const live = new Map<number, number>();
    const generations: number[] = [];
    const events: number[][] = [];
    const calls: number[][] = [];
    const context: any = {
        TextEncoder,
        TextDecoder,
        performance: {
            now() {
                return 100;
            },
        },
        __nonaGui(buffer: Uint32Array) {
            calls.push(Array.from(buffer));
            if (failure) {
                const result = failure;
                failure = 0;
                return result;
            }
            if (buffer[0] === 1) {
                while (live.has(next)) next++;
                buffer[1] = next;
                buffer[2] = generations[next] = (generations[next] || 0) + 1;
                live.set(next, buffer[2]!);
                next = 0;
            } else if (buffer[0] === 2) {
                assert.equal(live.get(buffer[1]!), buffer[2]);
                live.delete(buffer[1]!);
                for (let i = events.length - 1; i >= 0; i--)
                    if (
                        events[i]![0] === buffer[1] &&
                        events[i]![1] === buffer[2]
                    )
                        events.splice(i, 1);
            } else if (buffer[0] === 3 || (batch && buffer[0] === 14)) {
                if (buffer[0] === 14 && events[0]?.[2] === 1) return 0;
                const event = events.shift();
                if (!event) return 0;
                const [
                    slot,
                    generation,
                    code,
                    width = 640,
                    height = 480,
                    scale = 2,
                ] = event;
                buffer[1] = slot!;
                buffer[2] = generation!;
                buffer[6] = code!;
                buffer[7] = width;
                buffer[8] = height;
                buffer[9] = scale;
                buffer[12] = width;
                if (code === 1 && live.get(slot!) === generation)
                    live.delete(slot!);
                return 1;
            }
            return 0;
        },
        __nonaIoLoop(value: unknown) {
            assert.equal(poller, undefined);
            poller = value;
        },
    };
    runInNewContext(
        wrapper.replace("class Window", "globalThis.Window = class Window") +
            "\nglobalThis.Element = Element;",
        context,
    );
    return {
        Window: context.Window,
        Element: context.Element,
        get poller() {
            return poller;
        },
        fail(code: number) {
            failure = code;
        },
        events,
        calls,
        context,
    };
}

test("GUI opening a shorter Unicode title clears the previous native title bytes", () => {
    const m = managed();
    new m.Window({ title: "é".repeat(255) + "x" }).open().dispose();
    new m.Window({ title: "猫" }).open().dispose();
    const opens = m.calls.filter((packet: number[]) => packet[0] === 1);
    const title = new Uint8Array(new Uint32Array(opens[1]!).buffer, 64, 512);
    assert.deepEqual(Array.from(title.slice(0, 3)), [0xe7, 0x8c, 0xab]);
    assert.ok(title.subarray(3).every((value) => value === 0));
});

test("GUI metadata clears the native tail after a long chooser path", async () => {
    const m = managed();
    const w = new m.Window().open();
    const longIcon = "é".repeat(255) + "z";
    const initialFolder = "/" + "x".repeat(1200);

    async function writeFolderPath() {
        m.fail(-3);
        await assert.rejects(w.chooseFolder({ initialFolder }), /\(-3\)/);
    }

    function assertTail(op: number, value: string) {
        const packets = m.calls.filter((packet) => packet[0] === op);
        const tail = new Uint8Array(
            new Uint32Array(packets.at(-1)!).buffer,
            640,
            512,
        );
        assert.equal(tail[511], 0);
        assert.equal(new TextDecoder().decode(tail).split("\0")[0], value);
    }

    for (const iconName of [null, "document-open", longIcon]) {
        await writeFolderPath();
        w.close();
        w.setIconName(iconName).open();
        assertTail(1, iconName ?? "");
    }

    for (const detail of ["", "Short detail", longIcon]) {
        await writeFolderPath();
        m.fail(-4);
        await assert.rejects(w.confirm({ detail }), /\(-4\)/);
        assertTail(19, detail);
    }
    w.dispose();
});

test("GUI metadata validates, commits successful updates and survives failed creation and reopen", () => {
    const m = managed();
    for (const options of [
        { minWidth: 0 },
        { minHeight: 16385 },
        { minWidth: 1.5 },
        { iconName: "" },
        { iconName: 42 },
        { iconName: "a\0b" },
        { iconName: "/tmp/icon.png" },
        { iconName: "é".repeat(256) },
    ])
        assert.throws(() => new m.Window(options));
    const w = new m.Window({
        title: "Initial",
        iconName: "applications-system",
        minWidth: 300,
        minHeight: 200,
    });
    assert.equal(w.setTitle("猫"), w);
    assert.equal(w.setMinimumSize(320, 240), w);
    assert.equal(w.setIconName(null), w);
    assert.equal(m.calls.length, 0);
    m.fail(-4);
    assert.throws(() => w.open(), /-4/);
    assert.equal(w.isOpen, false);
    assert.equal(w.title, "猫");
    w.open();
    const before = m.calls.length;
    assert.throws(() => w.setTitle("a\0b"), /title/);
    assert.throws(() => w.setIconName("a/b"), /icon/);
    assert.throws(() => w.setMinimumSize(123, NaN), /size/);
    assert.equal(m.calls.length, before);
    for (const update of [
        () => w.setTitle("Failed"),
        () => w.setIconName("failed"),
        () => w.setMinimumSize(500, 400),
    ]) {
        m.fail(-3);
        assert.throws(update, /-3/);
    }
    assert.equal(w.title, "猫");
    assert.equal(w.iconName, null);
    assert.equal(w.minWidth, 320);
    assert.equal(w.minHeight, 240);
    w.setTitle("Changed").setIconName("document-open").setMinimumSize(360, 260);
    w.resize(900, 700);
    m.events.push([0, 1, 2, 800, 600]);
    m.poller.poll(0);
    m.poller.run();
    w.close();
    w.open();
    const packet = m.calls.filter((p: number[]) => p[0] === 1).at(-1)!;
    assert.deepEqual(packet.slice(3, 5), [900, 700]);
    assert.deepEqual(packet.slice(10, 12), [360, 260]);
    const bytes = new Uint8Array(new Uint32Array(packet).buffer);
    const string = (offset: number) =>
        new TextDecoder()
            .decode(bytes.subarray(offset, offset + 512))
            .split("\0")[0];
    assert.equal(string(64), "Changed");
    assert.equal(string(640), "document-open");
    w.setTitle("").setIconName(null);
    for (const p of m.calls
        .filter((p: number[]) => p[0] === 16 || p[0] === 18)
        .slice(-2))
        assert.ok(
            new Uint8Array(new Uint32Array(p).buffer, 64, 512).every(
                (v) => v === 0,
            ),
        );
    w.dispose();
    for (const update of [
        () => w.setTitle("x"),
        () => w.setIconName(null),
        () => w.setMinimumSize(1, 1),
    ])
        assert.throws(update, /disposed/);
});

test("GUI top-level activation is deferred, session checked and independent of element focus", () => {
    const m = managed(true),
        seen: boolean[] = [];
    const w = new m.Window({
        onEvent(e: any) {
            if (e.type === "activation") {
                assert.equal(w.isActive, e.active);
                seen.push(e.active);
            }
        },
    }).open();
    assert.equal(w.isActive, false);
    m.events.push([0, 1, 26, 1]);
    const n = m.poller.poll(0);
    assert.equal(w.isActive, false);
    for (let i = 0; i < n; i++) m.poller.run(i);
    assert.equal(w.isActive, true);
    m.events.push([0, 1, 7], [0, 1, 8]);
    const focus = m.poller.poll(0);
    for (let i = 0; i < focus; i++) m.poller.run(i);
    assert.deepEqual(seen, [true]);
    m.events.push([0, 1, 26, 0]);
    m.poller.poll(0);
    w.close();
    w.open();
    m.poller.run(0);
    assert.equal(w.isActive, false);
    assert.deepEqual(seen, [true]);
    m.events.push([0, 1, 26, 1], [0, 2, 26, 1], [0, 2, 26, 0]);
    const fresh = m.poller.poll(0);
    for (let i = 0; i < fresh; i++) m.poller.run(i);
    assert.deepEqual(seen, [true, true, false]);
    w.dispose();
});

test("GUI validates options before creating native resources and retries failed creation", () => {
    const m = managed();
    for (const options of [
        null,
        1,
        { width: 0 },
        { height: 16385 },
        { width: 1.5 },
        { width: NaN },
        { height: Infinity },
        { title: 1 },
        { title: "a\0b" },
        { title: "é".repeat(256) },
        { onEvent: true },
    ])
        assert.throws(() => new m.Window(options));
    assert.equal(m.calls.length, 0);
    assert.equal(m.context.__nonaGui, undefined);
    const w = new m.Window({
        title: "é".repeat(255) + "x",
        width: 1,
        height: 16384,
    });
    assert.throws(() => w.show(), /not open/);
    m.fail(-4);
    assert.throws(() => w.open(), /-4/);
    assert.equal(w.isOpen, false);
    assert.equal(m.poller.active(), 0);
    assert.equal(w.open(), w);
    assert.equal(m.poller.active(), 1);
    assert.throws(() => w.open(), /already open/);
    const before = m.calls.length;
    assert.throws(() => w.resize(12, 0), /size/);
    assert.equal(m.calls.length, before);
    m.fail(-3);
    assert.throws(() => w.resize(12, 13), /-3/);
    w.close();
    w.open();
    assert.equal(
        m.calls.at(-1)![3],
        1,
        "failed resize must not update saved size",
    );
    assert.equal(m.calls.at(-1)![4], 16384);
    w.dispose();
    w.dispose();
    assert.throws(() => w.open(), /disposed/);
    assert.throws(() => w.resize(10, 10), /disposed/);
    assert.equal(m.poller.total(), 0);
});

test("GUI keeps independent windows and invalidates stale and taken notifications", () => {
    const m = managed(),
        seen: string[] = [];
    const first = new m.Window({
        onEvent(e: any) {
            assert.equal(this, first);
            seen.push(e.type);
        },
    });
    const second = new m.Window({
        onEvent(e: any) {
            seen.push("second:" + e.type);
        },
    });
    first.open();
    second.open();
    assert.equal(m.poller.active(), 2);
    m.events.push([0, 1, 2, 800, 600]);
    assert.equal(m.poller.poll(0), 1);
    first.dispose();
    m.poller.run();
    assert.deepEqual(seen, []);
    m.events.push([0, 1, 3], [1, 1, 2, 900, 700], [1, 1, 3]);
    assert.equal(m.poller.poll(0), 0);
    assert.equal(m.poller.poll(0), 1);
    m.poller.run();
    assert.equal(m.poller.poll(0), 1);
    m.poller.run();
    assert.deepEqual(seen, ["second:resize", "second:scale"]);
    second.close();
    second.open();
    m.events.push([1, 1, 1]);
    assert.equal(m.poller.poll(0), 0);
    assert.equal(second.isOpen, true);
    second.dispose();
    assert.equal(m.poller.active(), 0);
});

test("GUI layout keeps observed dimensions after an ignored resize request", () => {
    const m = managed(),
        root = new m.Element("column", { width: "fill", height: "fill" }),
        seen: number[][] = [],
        w = new m.Window({
            width: 640,
            height: 480,
            onEvent(event: any) {
                if (event.type === "resize") {
                    // Layout must reflect the observation before user code runs.
                    seen.push([root.bounds.width, root.bounds.height]);
                }
            },
        })
            .setRoot(root)
            .open();
    const bounds = () => [root.bounds.width, root.bounds.height];
    m.events.push([0, 1, 2, 800, 600]);
    assert.equal(m.poller.poll(0), 1);
    m.poller.run();
    assert.deepEqual(bounds(), [800, 600]);

    // The native double accepts the request but reports no changed allocation.
    assert.equal(w.resize(1200, 900), w);
    assert.deepEqual(m.calls.at(-1)!.slice(0, 5), [5, 0, 1, 1200, 900]);
    assert.equal(m.poller.poll(0), 0);
    root.update({ background: "#112233" });
    assert.deepEqual(bounds(), [800, 600]);
    assert.deepEqual(seen, [[800, 600]]);

    // A later real allocation may differ from both the request and old bounds.
    m.events.push([0, 1, 2, 1000, 700]);
    assert.equal(m.poller.poll(0), 1);
    m.poller.run();
    root.update({ background: "#334455" });
    assert.deepEqual(bounds(), [1000, 700]);
    assert.deepEqual(seen, [
        [800, 600],
        [1000, 700],
    ]);
    w.dispose();
});

test("GUI detaches terminal sessions before handlers, reopen and listener exceptions", () => {
    const m = managed();
    let handled = 0;
    const w = new m.Window({
        onEvent(e: any) {
            assert.equal(e.type, "close");
            assert.equal(this, w);
            assert.equal(w.isOpen, false);
            assert.equal(m.poller.active(), 0);
            handled++;
            w.open();
            throw new Error("listener failure");
        },
    });
    w.open();
    m.events.push([0, 1, 1]);
    m.poller.poll(0);
    assert.throws(() => m.poller.run(), /listener failure/);
    m.poller.run();
    assert.equal(handled, 1);
    assert.equal(w.isOpen, true);
    m.events.push([0, 2, 1]);
    m.poller.poll(0);
    const before = m.calls.length;
    w.close();
    w.open();
    m.poller.run();
    assert.equal(
        m.calls.length,
        before + 1,
        "taken close must not destroy an already released slot",
    );
    assert.equal(handled, 1);
    w.dispose();
});

test("GUI earlier resize callback cannot reuse another window's pending terminal slot", () => {
    const m = managed(true);
    let third: any,
        closed = 0;
    const first = new m.Window({
        onEvent() {
            third = new m.Window().open();
        },
    }).open();
    const second = new m.Window({
        onEvent(e: any) {
            if (e.type === "close") closed++;
        },
    }).open();
    m.events.push([0, 1, 2, 800, 600], [1, 1, 1]);
    for (let turn = 0; turn < 3; turn++) {
        const n = m.poller.poll(0);
        for (let i = 0; i < n; i++) m.poller.run(i);
    }
    assert.equal(closed, 1);
    assert.equal(second.isOpen, false);
    assert.equal(third.isOpen, true);
    assert.equal(m.poller.active(), 2);
    second.close();
    second.open();
    assert.equal(second.inspectSurface().slot, 1);
    assert.equal(second.inspectSurface().session, 2);
    second.dispose();
    first.dispose();
    third.dispose();
    assert.equal(m.poller.active(), 0);
});

test("GUI exclusive terminal callback can dispose another closing session without discarding other windows", () => {
    const m = managed(true),
        seen: string[] = [];
    let second: any;
    const first = new m.Window({
        onEvent() {
            seen.push("first");
            second.dispose();
        },
    }).open();
    second = new m.Window({
        onEvent() {
            assert.fail("disposed terminal callback");
        },
    }).open();
    const third = new m.Window({
        onEvent(e: any) {
            seen.push(e.type);
        },
    }).open();
    m.events.push([0, 1, 1], [1, 1, 1], [2, 1, 2, 800, 600]);
    assert.equal(m.poller.poll(0), 1);
    const before = m.calls.length;
    m.poller.run(0);
    assert.equal(m.poller.poll(0), 1);
    m.poller.run(0);
    assert.deepEqual(seen, ["first", "resize"]);
    assert.equal(
        m.calls.slice(before).filter((packet: number[]) => packet[0] === 2)
            .length,
        1,
        "the other closing native slot stays owned until explicit disposal",
    );
    assert.equal(m.poller.active(), 1);
    first.dispose();
    third.dispose();
});

test("GUI poll clamps waits to the outer timer budget and does no work after last disposal", () => {
    const m = managed(),
        w = new m.Window();
    w.open();
    for (const [timeout, want] of [
        [-1, 10],
        [100, 10],
        [3, 3],
        [0, 0],
    ]) {
        assert.equal(m.poller.poll(timeout), 0);
        assert.equal(m.calls.at(-1)![5], want);
    }
    w.dispose();
    const before = m.calls.length;
    assert.equal(m.poller.poll(100), 0);
    m.poller.run();
    assert.equal(m.calls.length, before);
});

test("GUI poll recomputes the absolute timer deadline after earlier pollers consumed time", () => {
    const m = managed(),
        w = new m.Window();
    w.open();
    for (const [timeout, deadline, want] of [
        [100, 103, 3],
        [100, 99, 0],
        [-1, 102, 2],
        [5, Infinity, 5],
    ]) {
        m.poller.poll(timeout, deadline);
        assert.equal(m.calls.at(-1)![5], want);
    }
    w.dispose();
});

test("GUI service preserves a taken event and stops native calls after disposal", () => {
    const m = managed(),
        events: string[] = [];
    const w = new m.Window({ onEvent: (e: any) => events.push(e.type) }).open();
    m.events.push([0, 1, 2, 640, 480]);
    assert.equal(m.poller.poll(0), 1);
    m.poller.service();
    assert.equal(m.calls.at(-1)![0], 12);
    assert.deepEqual(events, []);
    m.poller.run();
    assert.deepEqual(events, ["resize"]);
    w.dispose();
    const calls = m.calls.length;
    m.poller.service();
    assert.equal(m.calls.length, calls);
});

test("GUI import rejects unsupported targets and worker programs without adding public FFI callbacks", () => {
    for (const target of supportedNativeTargets.filter(
        (t) => t !== "linux-x64",
    )) {
        const result = compile(source, { fileName: "gui.mjs", target });
        assert.equal(result.ok, false, target);
        if (!result.ok)
            assert.match(
                JSON.stringify(result.diagnostics),
                /Ubuntu Linux x64/,
            );
    }
    const worker = compile("console.log('main');", {
        fileName: "main.js",
        target: "linux-x64",
        agents: ["__nonaGui(undefined);"],
    });
    assert.equal(worker.ok, false);
    if (!worker.ok)
        assert.match(
            JSON.stringify(worker.diagnostics),
            /main Linux x64 JavaScript thread/,
        );
    assert.throws(() => parseFfiSignature("void(cb)"), /reserved/);
});

test(
    "GUI private primitives stay unavailable to ordinary console programs",
    { skip: !canRunGuiProbe },
    () => {
        const text = `"use strict";
console.log(typeof __nonaGuiFreeze, typeof __nonaGuiCopy,
    Object.hasOwn(globalThis,'__nonaGuiFreeze'), Object.hasOwn(globalThis,'__nonaGuiCopy'));
console.log(typeof __nonaGuiPackLines, Object.hasOwn(globalThis,'__nonaGuiPackLines'));
const calls=[], target={value:1};
const proxy=new Proxy(target,{
    preventExtensions(o){calls.push('prevent');return Reflect.preventExtensions(o);},
    ownKeys(o){calls.push('keys');return Reflect.ownKeys(o);},
    getOwnPropertyDescriptor(o,k){calls.push('descriptor');return Reflect.getOwnPropertyDescriptor(o,k);},
    defineProperty(o,k,d){calls.push('define');return Reflect.defineProperty(o,k,d);}
});
console.log(Object.freeze(proxy)===proxy,calls.join(','));
const d=Object.getOwnPropertyDescriptor(target,'value');
let rejected=false;try{proxy.value=2;}catch(e){rejected=e instanceof TypeError;}
console.log(d.value,d.writable,d.enumerable,d.configurable,Object.isFrozen(target),rejected);
let reads=0;
Object.defineProperty(globalThis,'__nonaGuiCopy',{configurable:true,get(){reads++;return 17;}});
function readPrivateName(){return __nonaGuiCopy;}
console.log(readPrivateName(),readPrivateName(),reads);
delete globalThis.__nonaGuiCopy;
console.log(typeof __nonaGuiCopy);
try{readPrivateName();}catch(e){console.log(e instanceof ReferenceError);}
{const __nonaGuiFreeze=23;console.log(__nonaGuiFreeze);}
`;
        const result = runGuiProbe(probeProgram(text, false));
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, runOracle(text).stdout);
    },
);

test("GUI private captures bind only the linked builtin module bodies", () => {
    const text = `console.log(typeof __nonaGuiFreeze, typeof __nonaGuiCopy);
import('nona:gui').then(({Element})=>{
    console.log(new Element('entry',{text:'gateway🐈'}).properties.text,
        typeof __nonaGuiFreeze,typeof __nonaGuiCopy);
});`;
    const program = withNativeTarget("linux-x64", () => {
        const { result, usage } = collect(text);
        const program = generate(result, { link: usage });
        for (const [path, symbol] of [
            ["nona:internal/gui-elements", "rt.Object.freeze.fn"],
            ["nona:internal/gui-scene", "rt.arrayBufferCopy.fn"],
            ["nona:internal/gui-scene", "gui.packLines"],
        ]) {
            const index = result.scripts!.indexOf(path!) - 1;
            assert.ok(index >= 0);
            const captures = program.fragments.filter(
                (f) =>
                    f.name.startsWith("js.") &&
                    f.fixups.some((x) => x.target === symbol),
            );
            assert.deepEqual(
                captures.map((f) => f.name),
                ["js.module." + index],
            );
        }
        return program;
    });
    assert.ok(
        !program.fragments.some((f) =>
            /^host\.__nonaGui(?:Freeze|Copy|PackLines)/.test(f.name),
        ),
    );
});

test("GUI computed builtin discovery keeps console ELF dependencies opt-in", () => {
    for (const text of [
        "console.log(process.getBuiltinModule('process').platform);",
        "const name = 'process'; console.log(process.getBuiltinModule(name).platform);",
        "function process(...stages) { return stages.length; } console.log(process(x => x));",
        'const read = Reflect.get; const key = "Proxy"; console.log(typeof read(globalThis, key));',
    ]) {
        const result = compile(text, {
            fileName: "console.mjs",
            target: "linux-x64",
        });
        assert.ok(result.ok, JSON.stringify(result));
        assert.deepEqual(elfNeeded(result.image), [], text);
    }
    const result = compile(
        "const {Window} = process.getBuiltinModule('nona:gui'); new Window().dispose();",
        { fileName: "gui-lookup.mjs", target: "linux-x64" },
    );
    assert.ok(result.ok, JSON.stringify(result));
    assert.ok(elfNeeded(result.image).includes("libgtk-4.so.1"));
});

test("GUI imports are opt-in across every supported native target", () => {
    for (const target of supportedNativeTargets) {
        const program = withNativeTarget(target, () => {
            const { result, usage } = collect(
                'console.log("portable");',
                target,
            );
            return generate(result, { link: usage });
        });
        assert.ok(
            !program.imports.some((i) =>
                /gui\.|gtk|gobject|glib/i.test(i.symbol + i.dll),
            ),
            target,
        );
        assert.ok(
            !program.fragments.some((f) => f.name.startsWith("gui.")),
            target,
        );
        const result = compile('console.log("portable");', {
            fileName: "portable.js",
            target,
        });
        assert.ok(result.ok, target);
        if (target.startsWith("linux-"))
            assert.deepEqual(elfNeeded(result.image), [], target);
    }
    const program = withNativeTarget("linux-x64", () => {
        const { result, usage } = collect(source);
        return generate(result, { link: usage });
    });
    assert.deepEqual(
        [
            ...new Set(
                program.imports.filter(isFfiLibraryImport).map((i) => i.dll),
            ),
        ].sort(),
        [
            "libcairo.so.2",
            "libfontconfig.so.1",
            "libgio-2.0.so.0",
            "libglib-2.0.so.0",
            "libgobject-2.0.so.0",
            "libgtk-4.so.1",
            "libpango-1.0.so.0",
            "libpangocairo-1.0.so.0",
            "libpangoft2-1.0.so.0",
        ],
    );
    const result = compile(source, {
        fileName: "gui.mjs",
        target: "linux-x64",
    });
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(elfNeeded(result.image).sort(), [
        "libcairo.so.2",
        "libfontconfig.so.1",
        "libgio-2.0.so.0",
        "libglib-2.0.so.0",
        "libgobject-2.0.so.0",
        "libgtk-4.so.1",
        "libpango-1.0.so.0",
        "libpangocairo-1.0.so.0",
        "libpangoft2-1.0.so.0",
    ]);
});

function elfNeeded(image: Uint8Array): string[] {
    const v = new DataView(image.buffer, image.byteOffset, image.byteLength);
    const headers = Array.from({ length: v.getUint16(56, true) }, (_, i) => {
        const at = Number(v.getBigUint64(32, true)) + i * v.getUint16(54, true);
        return {
            type: v.getUint32(at, true),
            offset: Number(v.getBigUint64(at + 8, true)),
            address: Number(v.getBigUint64(at + 16, true)),
            size: Number(v.getBigUint64(at + 32, true)),
        };
    });
    const dynamic = headers.find((h) => h.type === 2);
    if (!dynamic) return [];
    const needed: number[] = [];
    let strings = 0;
    for (
        let at = dynamic.offset;
        at < dynamic.offset + dynamic.size;
        at += 16
    ) {
        const tag = Number(v.getBigUint64(at, true)),
            value = Number(v.getBigUint64(at + 8, true));
        if (tag === 0) break;
        if (tag === 1) needed.push(value);
        if (tag === 5) strings = value;
    }
    const segment = headers.find(
        (h) =>
            h.type === 1 &&
            strings >= h.address &&
            strings < h.address + h.size,
    );
    assert.ok(segment);
    return needed.map((offset) => {
        const at = segment.offset + strings - segment.address + offset;
        return new TextDecoder().decode(
            image.subarray(at, image.indexOf(0, at)),
        );
    });
}

function collect(text: string, target: Target = "linux-x64") {
    return collectSourceUsage(() =>
        compileModuleToIR(text, resolve("gui-test.mjs"), undefined, "", target),
    );
}
import { collectSourceUsage } from "../src/frontend/lexer.js";

function expectProbe(
    text: string,
    expected: string,
    gcStress: boolean,
    options = {},
) {
    const run = runGuiProbe(guiProbe(text, gcStress, options));
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.replaceAll("\r", ""), expected);
}

const raw = `const raw = globalThis.guiNative;
const cmd = new Uint32Array(288);
function send(op) { cmd[0]=op; return raw(cmd); }
function open() { cmd[3]=320; cmd[4]=240; cmd[10]=1; cmd[11]=1; return send(1); }
function stats(...indices) { console.log(...indices.map(i => globalThis.guiStat(i))); }
`;

for (const gcStress of [false, true]) {
    test(
        `GUI native metadata borrowing, minimums and stale updates (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
const short=new Uint32Array(160);short[0]=1;short[3]=320;short[4]=240;short[10]=1;short[11]=1;
console.log('short',raw(short));
cmd[3]=320;cmd[4]=240;cmd[10]=0;cmd[11]=1;console.log('bad-create-minimum',send(1));
cmd[10]=1;new Uint8Array(cmd.buffer)[1151]=1;console.log('bad-create-icon',send(1));
new Uint8Array(cmd.buffer)[1151]=0;stats(6,0);
console.log('open',open());
const bytes=new Uint8Array(cmd.buffer);
bytes[64]=65;console.log('title',send(16));
bytes[64]=66;console.log('icon',send(18));
cmd[3]=360;cmd[4]=260;console.log('minimum',send(17));stats(24,25,26,27);
bytes[575]=1;console.log('bad-title',send(16),'bad-icon',send(18));bytes[575]=0;
cmd[3]=0;console.log('bad-minimum',send(17));
cmd[2]++;console.log('stale',send(16),send(17),send(18));cmd[2]--;
bytes[64]=0;console.log('clear',send(18));stats(25);
send(2);console.log('closed',send(16),send(17),send(18));
console.log('retry',open(),cmd[2]);send(2);
`,
                "short -3\nbad-create-minimum -3\nbad-create-icon -3\n0 0\nopen 0\ntitle 0\nicon 0\nminimum 0\n65 66 360 260\nbad-title -3 bad-icon -3\nbad-minimum -3\nstale -3 -3 -3\nclear 0\n0\nclosed -3 -3 -3\nretry 0 2\n",
                gcStress,
            );
        },
    );
    test(
        `GUI native activity sampling is deferred and reset across reopen (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
open();
for(let i=0;i<3;i++)console.log('event',send(i===0?3:14),cmd[6],cmd[12]);
console.log('inactive',send(3),cmd[6],cmd[12]);
send(2);open();console.log('reopen',cmd[2]);
for(let i=0;i<3;i++)console.log('event',send(i===0?3:14),cmd[6],cmd[12]);
send(2);console.log('empty',send(3));
`,
                "event 1 2 0\nevent 1 3 0\nevent 1 26 1\ninactive 1 26 0\nreopen 2\nevent 1 2 0\nevent 1 3 0\nevent 1 26 1\nempty 0\n",
                gcStress,
                { activeFromIterations: true },
            );
        },
    );
    test(
        `GUI native buffer validation, offset borrowing and command validation (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
let rejected=0;
const detached=new ArrayBuffer(640); const detachedView=new Uint32Array(detached); detached.transfer();
const rab=new ArrayBuffer(640,{maxByteLength:1280});
for(const bad of [undefined,null,{},[],new Uint8Array(640),new Int32Array(160),new Float64Array(160),
    new DataView(new ArrayBuffer(640)),new Uint32Array(159),new Uint32Array(new SharedArrayBuffer(640)),
    new Uint32Array(rab),detachedView]) {
    try {raw(bad);} catch(e) {if(e instanceof TypeError) rejected++;}
}
try {raw();} catch(e) {if(e instanceof TypeError) rejected++;}
console.log('rejected',rejected);
console.log('empty',send(3));
cmd[3]=0; cmd[4]=240; console.log('size',send(1));
cmd[3]=320; cmd[4]=16385; console.log('size',send(1));
cmd[10]=1;cmd[11]=1;
cmd[4]=240; new Uint8Array(cmd.buffer)[575]=1; console.log('title',send(1));
stats(6,0);
new Uint8Array(cmd.buffer)[575]=0;
const backing=new Uint32Array(308), view=backing.subarray(10,298);
view[0]=1;view[3]=320;view[4]=240;view[10]=1;view[11]=1;
console.log('offset',raw(view),view[1],view[2],backing[0]);
view[0]=2; console.log('destroy',raw(view));
cmd[1]=32; console.log('slot',send(2));
cmd[1]=0;cmd[2]=1;console.log('stale',send(2));
stats(0,1,2);
`,
                "rejected 13\nempty 0\nsize -3\nsize -3\ntitle -3\n0 0\noffset 0 0 1 0\ndestroy 0\nslot -3\nstale -3\n1 1 1\n",
                gcStress,
            );
        },
    );
    for (const failure of ["failNew", "failConnect"] as const)
        test(
            `GUI native partial ${failure} cleanup permits a fresh generation (GC stress ${gcStress})`,
            { skip: !canRunGuiProbe },
            () => {
                expectProbe(
                    `${raw}
console.log('failed',open()); stats(0,1,2,7);
console.log('retry',open(),cmd[1],cmd[2]);
console.log('close',send(2)); stats(0,1,2,7);
`,
                    failure === "failNew"
                        ? "failed -4\n1 0 0 0\nretry 0 0 2\nclose 0\n2 1 1 1\n"
                        : "failed -4\n1 1 0 1\nretry 0 0 2\nclose 0\n2 2 1 2\n",
                    gcStress,
                    { [failure]: true },
                );
            },
        );
    test(
        `GUI native initialization failure is cached and wrong threads touch no GTK (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw} console.log(open(),open()); stats(6,0);`,
                "-1 -1\n1 0\n",
                gcStress,
                { initFails: true },
            );
            expectProbe(
                `${raw} console.log(open(),send(3)); stats(6,0,3);`,
                "-5 -5\n0 0 0\n",
                gcStress,
                { wrongThread: true },
            );
        },
    );
    test(
        `GUI native generations retire instead of wrapping (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw} console.log(open(),cmd[1],cmd[2]); console.log(send(2),open()); stats(0,1);`,
                "0 0 2147483647\n0 -2\n1 1\n",
                gcStress,
                { exhausted: true },
            );
        },
    );
    test(
        `GUI native capacity failure leaves existing sessions usable (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
for(let i=0;i<32;i++) {if(open()!==0 || cmd[1]!==i || cmd[2]!==1) throw new Error('slot ownership');}
console.log('full',open());
for(let i=0;i<32;i++) {cmd[1]=i;cmd[2]=1;if(send(2)!==0) throw new Error('destroy after capacity');}
stats(0,1,2);console.log('reuse',open(),cmd[1],cmd[2]);send(2);
`,
                "full -2\n32 32 32\nreuse 0 0 2\n",
                gcStress,
            );
        },
    );
    test(
        `GUI buffered terminal retains another window until earlier callbacks finish (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${guiWrapper}
let loop;globalThis.__nonaIoLoop=p=>{loop=p;};
let third=null,closed=0;
const first=new Window({onEvent(e){if(e.type==='resize'&&!third){
    console.log('owned',second.inspectSurface().mapped);
    third=new Window().open();console.log('third',third.inspectSurface().slot);
}}}).open();
const second=new Window({onEvent(e){if(e.type==='close')closed++;}}).open();
for(let turn=0;turn<8;turn++){const n=loop.poll(0);for(let i=0;i<n;i++)loop.run(i);}
console.log('close',closed,first.isOpen,second.isOpen,third.isOpen,loop.active());
second.close();const reused=new Window().open();
console.log('reused',reused.inspectSurface().slot,reused.inspectSurface().session);
first.dispose();third.dispose();reused.dispose();console.log('active',loop.active());`,
                "owned true\nthird 2\nclose 1 true false true 2\nreused 1 2\nactive 0\n",
                gcStress,
                { closeOnIteration: 1, closeSlot: 1, surface: true },
            );
        },
    );
    test(
        `GUI native round-robin and stale commands (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
open(); open();
for(let i=0;i<4;i++) console.log('event',send(3),cmd[1],cmd[2],cmd[6],cmd[7],cmd[8],cmd[9]);
console.log('terminal',send(3),cmd[1],cmd[6]);
console.log('stale',send(2));
console.log('reopen',open(),cmd[1],cmd[2]);send(2);
cmd[1]=1;cmd[2]=1;send(2);stats(0,1,2);
`,
                "event 1 0 1 2 640 480 2\nevent 1 1 1 2 640 480 2\nevent 1 0 1 3 640 480 2\nevent 1 1 1 3 640 480 2\nterminal 1 0 1\nstale -3\nreopen 0 0 2\n3 3 3\n",
                gcStress,
                { closeOnIteration: 5 },
            );
        },
    );
    test(
        `GUI native close dominates pending scale and sampling coalesces dispatch observations (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}
open();console.log('resize',send(3),cmd[6]);
console.log('close',send(3),cmd[6]);console.log('empty',send(3));stats(1,2);
`,
                "resize 1 2\nclose 1 1\nempty 0\n1 1\n",
                gcStress,
                { closeOnIteration: 2 },
            );
            expectProbe(
                `${raw}
open();
for(let i=0;i<2;i++) console.log(send(3),cmd[6],cmd[7],cmd[8],cmd[9]);
send(2);
`,
                "1 2 648 480 2\n1 2 656 480 2\n",
                gcStress,
                { busy: true, widthFromIterations: true },
            );
        },
    );
    test(
        `GUI native service yields by elapsed time and leaves close ready for dispatch (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${raw}open();console.log(send(12));stats(1,3,4);console.log(send(3),cmd[6]);stats(1);`,
                "0\n0 2 0\n1 1\n1\n",
                gcStress,
                { busy: true, dispatchMicros: 1000, closeOnIteration: 2 },
            );
        },
    );
    test(
        `GUI native polling normalizes narrow returns and subtracts dispatch from timer deadline (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            for (const [timeout, delay, busy, want] of [
                [3, 0, false, 3000],
                [3, 1000, false, 2000],
                [3, 1000, true, 1000],
                [100, 0, false, 10000],
                [0, 0, false, 0],
            ] as const)
                expectProbe(
                    `${raw}open();send(3);send(3);cmd[5]=${timeout};console.log(send(3));stats(4,3);send(2);`,
                    `0\n${want} ${busy ? 6 : 3}\n`,
                    gcStress,
                    { dispatchMicros: delay, busy },
                );
            expectProbe(
                `${raw}open();console.log(send(3),cmd[6],cmd[9]);console.log(send(3));send(2);`,
                "1 3 2\n0\n",
                gcStress,
                { width: -1 },
            );
        },
    );
    test(
        `GUI native wrapper roots listeners, checkpoints Promises after exceptions and exits after disposal (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${guiWrapper}
process.on('uncaughtException',e => {if(e.message!=='expected') process.exit(92);console.log('caught');});
let ticks=0,other=0,watching=true;
globalThis.__nonaIoLoop({active(){return watching?1:0;},total(){return watching?1:0;},poll(){return 1;},run(){other++;}});
const iv=setInterval(()=>{ticks++;},1);
const w=new Window({onEvent(e){
    if(e.type!=='close') return;
    console.log('close',this===w,w.isOpen);
    w.open();w.close();w.open();w.dispose();
    clearInterval(iv);watching=false;
    Promise.resolve().then(()=>console.log('microtask'));
    setTimeout(()=>console.log('timer',!w.isOpen,other>0,ticks>0),1);
    throw new Error('expected');
}});
w.open();
`,
                "close true false\ncaught\nmicrotask\ntimer true true true\n",
                gcStress,
                { closeOnIteration: 5, iterationWait: 1 },
            );
        },
    );
    test(
        `GUI alone references the event loop and runs its last Promise (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            expectProbe(
                `${guiWrapper}
new Window({onEvent(e){if(e.type==='close'){
    console.log('close',this.isOpen);Promise.resolve().then(()=>console.log('last job'));
}}}).open();
`,
                "close false\nlast job\n",
                gcStress,
                { closeOnIteration: 1 },
            );
        },
    );
    test(
        `GUI unhandled listener exception fails normally after detaching the window (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const run = runGuiProbe(
                guiProbe(
                    `${guiWrapper}
new Window({onEvent(e){if(e.type==='close') {
    console.log('close',this.isOpen);throw new Error('unhandled GUI listener');
}}}).open();
`,
                    gcStress,
                    { closeOnIteration: 1 },
                ),
            );
            assert.equal(run.error, undefined);
            assert.notEqual(run.status, 0);
            assert.equal(run.stdout.replaceAll("\r", ""), "close false\n");
            assert.match(run.stderr, /unhandled GUI listener/);
        },
    );
}

test(
    "GUI ABI preserves all Win64 nonvolatile registers and forwards six SysV arguments with aligned stacks",
    { skip: !canRunGuiProbe },
    () => {
        const program = probeProgram("console.log(globalThis.guiAbi());", true),
            b = new RuntimeBuilder();
        b.bundle = program;
        prependFunctionBuiltin(
            b,
            "gui.test.abi",
            "guiAbi",
            0,
            "rt.globalObject",
        );
        guiSystemCall(b, "test-only", "six");
        replaceImport(program, "gui.import.six", "gui.test.six");
        const gp: Reg[] = [
            "rbx",
            "rbp",
            "rdi",
            "rsi",
            "r12",
            "r13",
            "r14",
            "r15",
        ];
        const xmms = Array.from(
            { length: 10 },
            (_, i) => ("xmm" + (i + 6)) as Xmm,
        );
        for (let i = 0; i < 10; i++) {
            const bytes = new Uint8Array(16),
                v = new DataView(bytes.buffer);
            v.setBigUint64(0, 0x1122334455667700n + BigInt(i), true);
            v.setBigUint64(8, 0x8877665544332200n + BigInt(i), true);
            b.data("gui.test.vector" + i, bytes);
        }
        b.fn("gui.test.abi.code", 328, (a) => {
            a.store(slot(48), "rcx");
            gp.forEach((r, i) => {
                a.store(slot(56 + i * 8), r);
                a.mov(r, 0x123400 + i);
            });
            xmms.forEach((r, i) => {
                a.storeXmm128(slot(128 + i * 16), r);
                a.loadXmm128(r, { rip: "gui.test.vector" + i });
            });
            for (const [i, r] of (
                ["rcx", "rdx", "r8", "r9"] as const
            ).entries())
                a.mov(r, i + 1);
            a.mov("rax", 5);
            a.store(slot(32), "rax");
            a.mov("rax", 6);
            a.store(slot(40), "rax");
            a.call("gui.abi.six");
            a.cmp("rax", 0x2345);
            failIf(a, "ne");
            gp.forEach((r, i) => {
                a.cmp(r, 0x123400 + i);
                failIf(a, "ne");
            });
            xmms.forEach((r, i) => {
                a.storeXmm128(slot(296), r);
                for (const [offset, bits] of [
                    [0, 0x1122334455667700n],
                    [8, 0x8877665544332200n],
                ] as const) {
                    a.load("rax", slot(296 + offset));
                    a.mov("r10", bits + BigInt(i));
                    a.cmp("rax", "r10");
                    failIf(a, "ne");
                }
            });
            gp.forEach((r, i) => a.load(r, slot(56 + i * 8)));
            xmms.forEach((r, i) => a.loadXmm128(r, slot(128 + i * 16)));
            a.load("rcx", slot(48));
            a.mov("rax", 2);
            a.store({ base: "rcx" }, "rax");
            a.mov("rax", 1);
            a.store({ base: "rcx", disp: 8 }, "rax");
        });
        b.fn("gui.test.six", 40, (a) => {
            // fn has already subtracted 40: its outgoing call boundary is aligned.
            a.mov("rax", "rsp");
            a.and("rax", 15);
            a.cmp("rax", 0);
            failIf(a, "ne");
            for (const [i, r] of (
                ["rdi", "rsi", "rdx", "rcx", "r8", "r9"] as const
            ).entries()) {
                a.cmp(r, i + 1);
                failIf(a, "ne");
            }
            a.mov("rdi", 0);
            a.mov("rsi", 0);
            xmms.forEach((r) => a.vectorZero(r));
            a.mov("rax", 0x2345);
        });
        const run = runGuiProbe(program);
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout.replaceAll("\r", ""), "true\n");
    },
);

test(
    "GUI SysV close callback preserves its caller registers and ignores a stale native window",
    { skip: !canRunGuiProbe },
    () => {
        const program = guiProbe(
                "console.log(globalThis.guiCallbackAbi());",
                true,
            ),
            b = new RuntimeBuilder();
        b.bundle = program;
        prependFunctionBuiltin(
            b,
            "gui.test.callback",
            "guiCallbackAbi",
            0,
            "rt.globalObject",
        );
        const bytes = new Uint8Array(64);
        new DataView(bytes.buffer).setBigUint64(0, 123n, true);
        b.data("gui.test.record", bytes, ".data");
        const gp: Reg[] = ["rbx", "rbp", "r12", "r13", "r14", "r15"];
        b.fn("gui.test.callback.code", 136, (a) => {
            a.store(slot(48), "rcx");
            a.store(slot(104), "rdi");
            a.store(slot(112), "rsi");
            gp.forEach((r, i) => {
                a.store(slot(56 + i * 8), r);
                a.mov(r, 0x345600 + i);
            });
            a.mov("rdi", 123);
            a.lea("rsi", { rip: "gui.test.record" });
            a.call("gui.closeCallback");
            a.cmp("rax", 1);
            failIf(a, "ne");
            a.load("rax", { rip: "gui.test.record", addend: 24 });
            a.cmp("rax", 1);
            failIf(a, "ne");
            a.mov("rax", 0);
            a.store({ rip: "gui.test.record", addend: 24 }, "rax");
            a.mov("rdi", 124);
            a.lea("rsi", { rip: "gui.test.record" });
            a.call("gui.closeCallback");
            a.cmp("rax", 1);
            failIf(a, "ne");
            a.load("rax", { rip: "gui.test.record", addend: 24 });
            a.cmp("rax", 0);
            failIf(a, "ne");
            gp.forEach((r, i) => {
                a.cmp(r, 0x345600 + i);
                failIf(a, "ne");
                a.load(r, slot(56 + i * 8));
            });
            a.load("rdi", slot(104));
            a.load("rsi", slot(112));
            a.load("rcx", slot(48));
            a.mov("rax", 2);
            a.store({ base: "rcx" }, "rax");
            a.mov("rax", 1);
            a.store({ base: "rcx", disp: 8 }, "rax");
        });
        const run = runGuiProbe(program);
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout.replaceAll("\r", ""), "true\n");
    },
);

for (const gcStress of [false, true]) {
    test(`GUI bounded real-window fixture cross-compiles to Linux ELF (GC stress ${gcStress})`, () => {
        const fileName = resolve("tests/fixtures/gui-window.mjs");
        const result = compile(readFileSync(fileName, "utf8"), {
            fileName,
            target: "linux-x64",
            gcStress,
        });
        assert.ok(result.ok, JSON.stringify(result));
        assert.ok(elfNeeded(result.image).includes("libgtk-4.so.1"));
    });
    test(
        `GUI real GTK live window, timers, stdout, close/reopen and disposal (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_GUI_TESTS !== "1",
        },
        () => {
            const fileName = resolve("tests/fixtures/gui-window.mjs");
            const result = compile(readFileSync(fileName, "utf8"), {
                fileName,
                target: "linux-x64",
                gcStress,
            });
            assert.ok(result.ok, JSON.stringify(result));
            const evidence = resolve(
                "work/gui-evidence",
                "window-" +
                    (process.env.GDK_BACKEND || "default") +
                    "-" +
                    (process.env.GDK_SCALE || "1") +
                    "-gc-" +
                    gcStress,
            );
            mkdirSync(evidence, { recursive: true });
            writeFileSync(
                resolve(evidence, "fixture.mjs"),
                readFileSync(fileName),
            );
            writeFileSync(resolve(evidence, "image.bin"), result.image);
            const run = runNative(result.image);
            // Save both byte streams before any assertion, independently of
            // the optional generic execution recorder and in both GC modes.
            writeFileSync(resolve(evidence, "stdout.bin"), run.stdout);
            writeFileSync(resolve(evidence, "stderr.bin"), run.stderr);
            writeFileSync(
                resolve(evidence, "result.json"),
                executionFailure({
                    fileName,
                    gcStress,
                    status: run.status,
                    signal: run.signal,
                    error: run.error,
                }) + "\n",
            );
            assert.equal(run.error, undefined);
            assert.equal(
                run.status,
                0,
                run.stderr.toString() + run.stdout.toString(),
            );
            assert.equal(
                run.stdout.toString(),
                "initial job\nnative close\ncaught listener\nclose job\ndisposed\nstdout ended\nprogress true true true true true true true\nnormal exit\n",
            );
        },
    );
    test(
        `GUI real GTK headless open reports a cached error; console startup remains independent (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_GUI_TESTS !== "1",
        },
        () => {
            const result = compile(
                `import {Window} from 'nona:gui';
const w=new Window();
for(let i=0;i<2;i++) {try {w.open();} catch(e) {console.log(e.message.includes('no usable display'),w.isOpen);}}
`,
                { fileName: "headless.mjs", target: "linux-x64", gcStress },
            );
            assert.ok(result.ok, JSON.stringify(result));
            const env = {
                ...process.env,
                DISPLAY: "",
                WAYLAND_DISPLAY: "",
                GDK_BACKEND: "x11",
            };
            const run = runNative(result.image, 60_000, false, env);
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr.toString());
            assert.equal(run.stdout.toString(), "true false\ntrue false\n");
            const consoleImage = compile("console.log('headless console');", {
                fileName: "console.js",
                target: "linux-x64",
                gcStress,
            });
            assert.ok(consoleImage.ok, JSON.stringify(consoleImage));
            const consoleRun = runNative(
                consoleImage.image,
                60_000,
                false,
                env,
            );
            assert.equal(consoleRun.error, undefined);
            assert.equal(consoleRun.status, 0, consoleRun.stderr.toString());
            assert.equal(consoleRun.stdout.toString(), "headless console\n");
        },
    );
}
