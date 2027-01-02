import { test } from "node:test";
import assert from "node:assert/strict";
import {
    readFileSync,
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    rmSync,
} from "node:fs";
import { runInNewContext } from "node:vm";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { compile, compileModuleToIR } from "../src/compiler.js";
import { RuntimeBuilder, slot, failIf } from "../src/runtime/abi.js";
import { guiSystemCall } from "../src/runtime/gui-abi.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { replaceImport } from "./helpers/native.js";
import {
    canRunGuiProbe,
    guiManagedSource,
    guiWrapper,
    guiProbe,
    probeProgram,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { withNativeTarget } from "../src/backend/machine/context.js";
import {
    guiRenderProgram,
    runGuiRenderWork,
    fontWorkCalls,
} from "./helpers/gui-render-native.js";
import { linkHost } from "./helpers/program.js";

function managed() {
    let failure = 0,
        poller: any,
        current: Uint32Array | null = null;
    const calls: Uint32Array[] = [];
    const context: any = {
        TextEncoder,
        TextDecoder,
        process: { execPath: "/app/bin/demo" },
        performance: { now: () => 0 },
        __nonaGui(buffer: Uint32Array) {
            calls.push(buffer.slice());
            if (failure) {
                const code = failure;
                failure = 0;
                return code;
            }
            if (buffer[0] === 1) {
                buffer[1] = 0;
                buffer[2] = 1;
            }
            if (buffer[0] === 6) current = buffer.slice();
            return 0;
        },
        __nonaIoLoop(value: unknown) {
            poller = value;
        },
    };
    runInNewContext(
        guiManagedSource +
            "\nglobalThis.api = {Window, Element, state, scene, deviceBounds, capabilities};",
        context,
    );
    return {
        ...context.api,
        calls,
        get current() {
            return current;
        },
        get poller() {
            return poller;
        },
        fail() {
            failure = -6;
        },
    };
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

test("GUI colors accept exactly six or eight ASCII hexadecimal digits", () => {
    const { Element } = managed();
    for (const length of [6, 8])
        for (let code = 0; code < 256; code++) {
            const value = "#" + String.fromCharCode(code).repeat(length);
            const valid =
                (code >= 48 && code <= 57) ||
                (code >= 65 && code <= 70) ||
                (code >= 97 && code <= 102);
            if (valid)
                assert.equal(
                    new Element("text", { color: value }).properties.color,
                    value,
                );
            else
                assert.throws(
                    () => new Element("text", { color: value }),
                    /GUI color/,
                );
        }
    for (const value of [
        null,
        123,
        new String("#abcdef"),
        "abcdef",
        "#abc",
        "#abcdefg",
        "#abcdef\n",
        "#abcdé0",
        "#ＡＢＣＤＥＦ",
    ])
        assert.throws(() => new Element("text", { color: value }), /GUI color/);
    assert.equal(
        new Element("text", { color: "#aB09cF80" }).properties.color,
        "#aB09cF80",
    );
});

test("GUI element defaults remain immutable own properties and updates are isolated", () => {
    const m = managed(),
        a = new m.Element("button"),
        b = new m.Element("entry");
    assert.equal(Object.hasOwn(a.properties, "padding"), true);
    assert.equal(Object.hasOwn(a.properties, "text"), true);
    assert.equal(a.properties.role, "button");
    assert.equal(b.properties.role, "textbox");
    assert.ok(Object.isFrozen(a.properties.padding));
    assert.ok(Object.isFrozen(a.properties.commands));
    a.update({ text: "Run", padding: 8 });
    assert.equal(b.properties.text, "");
    assert.deepEqual(json(b.properties.padding), [0, 0, 0, 0]);
});

function appearanceCss(packet: Uint32Array) {
    const view = new DataView(packet.buffer);
    const offset = Array.from(
        { length: packet[10]! },
        (_, index) => 640 + index * 128,
    ).find((start) => view.getUint32(start, true) === 18)!;
    assert.ok(offset);
    const start = view.getUint32(offset + 4, true);
    const bytes = new Uint8Array(packet.buffer);
    return new TextDecoder().decode(
        bytes.subarray(start, bytes.indexOf(0, start)),
    );
}

test("GUI native control appearance is immutable and has a separate scene record", () => {
    const m = managed();
    const appearance = { background: "#526ed3", color: "#ffffff", radius: 12 };
    const button = new m.Element("button", { text: "Save", appearance });
    const window = new m.Window().setRoot(button).open();
    appearance.radius = 99;
    assert.equal(button.properties.appearance.radius, 12);
    assert.ok(Object.isFrozen(button.properties.appearance));
    const css = appearanceCss(m.current!);
    assert.match(css, /background-color:#526ed3/);
    assert.match(css, /border-radius:12px/);
    assert.throws(
        () => button.update({ appearance: { color: "red;" } }),
        /GUI color/,
    );
    button.update({ appearance: null });
    assert.equal(button.properties.appearance, null);
    assert.equal(
        Array.from(
            { length: m.current![10]! },
            (_, index) => m.current![160 + index * 32],
        ).includes(18),
        false,
    );
    window.dispose();
});

test("GUI constructor getters normalize once and publish stable frozen snapshots before rollback", () => {
    const m = managed(),
        reads: string[] = [],
        padding = [1, 2, 3, 4];
    const root = new m.Element("column", {
        get padding() {
            reads.push("padding");
            return padding;
        },
        get gap() {
            reads.push("gap");
            return 8;
        },
    });
    const label = new m.Element("text", {
        get text() {
            reads.push("text");
            return "original";
        },
    });
    root.setChildren([label]);
    padding[0] = 100;
    const window = new m.Window().setRoot(root).open(),
        snapshot = root.properties;
    assert.equal(root.properties, snapshot);
    assert.ok(Object.isFrozen(snapshot));
    assert.ok(Object.isFrozen(snapshot.padding));
    assert.deepEqual(json(snapshot.padding), [1, 2, 3, 4]);
    const descriptor = Object.getOwnPropertyDescriptor(snapshot, "gap")!;
    assert.deepEqual(descriptor, {
        value: 8,
        writable: false,
        enumerable: true,
        configurable: false,
    });
    m.fail();
    assert.throws(() => root.update({ gap: 16 }), /scene update/);
    assert.equal(root.properties, snapshot);
    // The label has not published a snapshot before its failed update.
    m.fail();
    assert.throws(() => label.update({ text: "failed" }), /scene update/);
    assert.equal(label.properties.text, "original");
    assert.ok(Object.isFrozen(label.properties));
    root.update({ gap: 12 });
    assert.equal(snapshot.gap, 8);
    assert.equal(root.properties.gap, 12);
    assert.notEqual(root.properties, snapshot);
    assert.deepEqual(reads, ["padding", "gap", "text"]);
    window.dispose();
});

test(
    "GUI native private publication preserves own-data descriptors and old snapshots",
    { skip: !canRunGuiProbe },
    () => {
        const source = `import {Element,acceptControlState} from 'nona:internal/gui-elements';
function rejects(fn){try{fn();return false;}catch(e){return e instanceof TypeError;}}
function check(snapshot){
    return Reflect.ownKeys(snapshot).every(key=>{
        const d=Object.getOwnPropertyDescriptor(snapshot,key);
        return 'value' in d && !d.writable && !d.configurable && d.enumerable;
    }) && !Object.isExtensible(snapshot) && Object.isFrozen(snapshot);
}
for(const kind of ['entry','toggle','text','drawing']){
    const element=new Element(kind,kind==='drawing'?{}:{text:'Run'}),old=element.properties,keys=Object.keys(old).join(','),text=old.text;
    console.log(kind,check(old),old===element.properties,
        rejects(()=>{old.text='changed';}),rejects(()=>{delete old.text;}),
        rejects(()=>{old.extra=1;}),rejects(()=>Object.defineProperty(old,'text',{value:'changed'})),
        Object.isFrozen(old.padding),Object.isFrozen(old.commands));
    if(kind==='entry')acceptControlState(element,{code:5,text:'gateway🐈'});
    else if(kind==='toggle')acceptControlState(element,{code:6,value:1});
    else if(kind==='drawing')element.update({background:'#abcdef'});
    else element.update({text:'gateway🐈'});
    const next=element.properties;
    const changed=kind==='toggle'?next.checked===true && old.checked===false:
        kind==='drawing'?next.background==='#abcdef' && old.background!=='#abcdef':next.text==='gateway🐈';
    console.log('next',next!==old,check(next),old.text===text,Object.keys(next).join(',')===keys,changed);
}
console.log(typeof __nonaGuiFreeze,Object.hasOwn(globalThis,'__nonaGuiFreeze'));
`;
        const program = probeProgram(source, false);
        assert.equal(
            program.imports.some(({ symbol }) =>
                symbol.startsWith("gui.import."),
            ),
            false,
            "Importing the element-only module must not load GTK",
        );
        const result = runGuiProbe(program);
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
            result.stdout,
            ["entry", "toggle", "text", "drawing"]
                .map(
                    (kind) =>
                        kind +
                        " true true true true true true true true\nnext true true true true true\n",
                )
                .join("") + "undefined false\n",
        );
    },
);

test("GUI scene packet preserves signed and fractional drawing scalars in little endian", () => {
    const m = managed();
    const root = new m.Element("drawing", {
        width: 80,
        height: 40,
        commands: [
            {
                op: "line",
                x1: -1.25,
                y1: 2.5,
                x2: 30.125,
                y2: -4.5,
                lineWidth: 0.5,
                color: "#ff000080",
            },
        ],
    });
    const w = new m.Window().setRoot(root).open();
    const packet = m.current!,
        view = new DataView(packet.buffer);
    const record = Array.from(
        { length: packet[10]! },
        (_, i) => 640 + i * 128,
    ).find((start) => view.getUint32(start, true) === 8)!;
    assert.ok(record);
    assert.deepEqual(
        Array.from({ length: 9 }, (_, i) =>
            view.getFloat64(record + 8 + i * 8, true),
        ),
        [-1.25, 2.5, 30.125, -4.5, 0.5, 1, 0, 0, 128 / 255],
    );
    assert.equal(view.getUint32(record + 120, true), 0);
    w.dispose();
});

test("GUI typed properties and drawing snapshots reject malformed updates before native work", () => {
    const m = managed(),
        E = m.Element;
    const commands = [
        { op: "fillRect", x: 1, y: 2, width: 3, height: 4, color: "#123456" },
    ];
    const e = new E("drawing", { commands });
    commands[0]!.width = 900;
    assert.equal(e.properties.commands[0].width, 3);
    assert.ok(Object.isFrozen(e.properties));
    assert.ok(Object.isFrozen(e.properties.commands[0]));
    for (const patch of [
        { width: NaN },
        { height: Infinity },
        { width: -1 },
        { padding: [1, 2] },
        { clip: 1 },
        { background: "red" },
        { align: "baseline" },
        { unknown: 1 },
        { minWidth: 20, maxWidth: 10 },
        { commands: [{ op: "javascript" }] },
        {
            commands: [
                { op: "circle", x: 1, y: 2, radius: -1, color: "#ffffff" },
            ],
        },
    ])
        assert.throws(() => e.update(patch));
    assert.throws(() => new E("unknown-control"));
    assert.throws(() => new E("image", { text: "wrong kind" }));
    assert.throws(() => new E("text", { fontSize: 0 }));
    assert.throws(() => new E("text", { text: "NUL\0" }));
    assert.throws(() => new E("text", {}, [e]));
    assert.equal(m.calls.length, 0);
});

test("GUI ownership, cycles, IDs, explicit subtree disposal and window disposal include detached elements", () => {
    const m = managed(),
        E = m.Element,
        leaf = new E("text", { text: "hello" }),
        root = new E("column", {}, [leaf]);
    const a = new m.Window(),
        b = new m.Window();
    a.setRoot(root);
    assert.throws(() => root.setChildren([root]), /cycle|attached/);
    assert.throws(() => root.setChildren([leaf, leaf]), /duplicate/);
    assert.throws(() => b.setRoot(root), /attached/);
    root.setChildren([]);
    assert.throws(() => b.setRoot(leaf), /another window/);
    root.setChildren([leaf]);
    const id = leaf.id;
    root.setChildren([]);
    root.setChildren([leaf]);
    assert.equal(leaf.id, id);
    leaf.dispose();
    leaf.dispose();
    assert.equal(root.children.length, 0);
    assert.equal(leaf.disposed, true);
    assert.equal(leaf.id, id);
    assert.throws(() => leaf.update({ text: "dead" }), /disposed/);
    assert.throws(() => root.setChildren([leaf]), /disposed/);
    const detached = new E("stack");
    root.setChildren([detached]);
    root.setChildren([]);
    a.dispose();
    assert.equal(root.disposed, true);
    assert.equal(detached.disposed, true);
    assert.throws(() => a.setRoot(null), /disposed/);
});

test("GUI window disposal releases published topology for attached and detached descendants", () => {
    for (const detached of [false, true]) {
        const m = managed(),
            grandchild = new m.Element("text", { text: "retained descendant" }),
            child = new m.Element("column", {}, [grandchild]),
            root = new m.Element("column", {}, [child]),
            window = new m.Window().setRoot(root).open();
        const states = [root, child, grandchild].map((element) =>
            m.state(element),
        );
        assert.ok(states.every((s) => s.bounds));
        if (detached) root.setChildren([]);
        window.dispose();
        for (const s of states) {
            assert.equal(s.disposed, true);
            assert.equal(s.bounds, null);
            assert.equal(s.layout, null);
            assert.equal(s.children.length, 0);
            assert.equal(s.parent, null);
            assert.equal(s.owner, null);
        }
    }
});

test("GUI native failure rolls back property, child, root and disposal transactions", () => {
    const m = managed(),
        E = m.Element,
        first = new E("text", { text: "old" }),
        root = new E("column", {}, [first]);
    const window = new m.Window();
    window.setRoot(root).open();
    const nativeBefore = m.current;
    m.fail();
    assert.throws(() => first.update({ text: "new" }), /scene update/);
    assert.equal(first.properties.text, "old");
    assert.equal(m.current, nativeBefore);
    const child = new E("text", { text: "new child" });
    m.fail();
    assert.throws(() => root.setChildren([child]));
    assert.equal(root.children[0], first);
    assert.equal(m.state(child).owner, null);
    m.fail();
    assert.throws(() => window.setRoot(child));
    assert.equal(window.root, root);
    assert.equal(m.state(root).root, window);
    m.fail();
    assert.throws(() => first.dispose());
    assert.equal(first.disposed, false);
    assert.equal(root.children[0], first);
    first.update({ text: "success" });
    assert.equal(first.properties.text, "success");
    window.close();
    window.open();
    assert.equal(window.root, root);
    window.dispose();
});

test("GUI tree depth/capacity and padding holes reject without changing existing children", () => {
    const m = managed(),
        E = m.Element;
    let chain = new E("stack");
    for (let i = 0; i < 64; i++) chain = new E("stack", {}, [chain]);
    assert.throws(() => new E("stack", {}, [chain]), /depth/);
    const root = new E("column"),
        tooMany: any[] = [];
    for (let i = 0; i < 4096; i++) tooMany.push(new E("text"));
    assert.throws(() => root.setChildren(tooMany), /capacity/);
    assert.equal(root.children.length, 0);
    assert.throws(() => root.update({ padding: new Array(4) }));
    root.setChildren([tooMany[0]]);
    const snapshot = root.children;
    snapshot.length = 0;
    assert.equal(root.children.length, 1);
});

function fixtureTree(E: any) {
    return new E(
        "column",
        {
            padding: 8,
            gap: 4,
            align: "stretch",
            scroll: true,
            scrollY: 6,
            background: "#ffffff",
        },
        [
            new E("row", { height: 24, gap: 4, align: "center" }, [
                new E("text", {
                    width: 40,
                    height: 16,
                    text: "Nona",
                    font: "assets/Abel-Regular.ttf",
                    fontFamily: "Abel",
                }),
                new E("drawing", {
                    width: "fill",
                    height: 20,
                    commands: [
                        {
                            op: "circle",
                            x: 4,
                            y: 4,
                            radius: 3,
                            color: "#ff0000",
                        },
                    ],
                }),
            ]),
            new E(
                "stack",
                { height: 72, width: "fill", clip: true, radius: 4 },
                [
                    new E("image", {
                        x: 2,
                        y: 3,
                        width: 32,
                        height: 16,
                        src: "assets/pixels.png",
                        imageFit: "cover",
                    }),
                    new E("drawing", { x: -3, y: -2, width: 20, height: 20 }),
                ],
            ),
        ],
    );
}
test("GUI deterministic layout, scrolling, clipping, resize and device coverage match owned fixtures", () => {
    const m = managed(),
        root = fixtureTree(m.Element);
    const expected = JSON.parse(
        readFileSync("tests/fixtures/gui/layout.json", "utf8"),
    );
    for (const [width, height] of [
        [200, 120],
        [240, 160],
    ]) {
        const result = m.scene(root, width, height);
        const bounds = result.bounds.map(
            ({ element, x, y, width, height }: any) => ({
                kind: element.kind,
                x,
                y,
                width,
                height,
            }),
        );
        assert.deepEqual(json(bounds), expected[width!]);
        const clips = result.commands
            .filter((c: any) => c.op === 3)
            .map((c: any) => c.args);
        assert.equal(clips.length, 6);
        assert.deepEqual(json(clips[0]), [0, 0, width, height, 0]);
        assert.deepEqual(json(clips[3]), [8, 36, width! - 16, 72, 4]);
    }
    assert.deepEqual(
        json(
            m.deviceBounds(
                { x: -0.25, y: 0.25, width: 10.5, height: 4.5 },
                1.5,
            ),
        ),
        { x: -1, y: 0, width: 17, height: 8 },
    );
    assert.throws(() => m.deviceBounds({}, 0));
    const window = new m.Window({ width: 200, height: 120 });
    window.setRoot(root).open();
    const bytes = new Uint8Array(m.current!.buffer);
    const decoded = new TextDecoder().decode(bytes);
    assert.ok(decoded.includes("/app/bin/assets/Abel-Regular.ttf\0"));
    assert.ok(decoded.includes("/app/bin/assets/pixels.png\0"));
    window.dispose();
});

for (const gcStress of [false, true])
    test(
        `GUI compiled retained scene, native replay and cleanup (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
let loop; globalThis.__nonaIoLoop = p => {loop=p;};
const text = new Element('text',{text:'Nona',font:'Abel-Regular.ttf',fontFamily:'Abel',height:24});
const image = new Element('image',{src:'pixels.png',width:16,height:16});
const art = new Element('drawing',{width:40,height:40,commands:[{op:'fillRect',x:1,y:2,width:5,height:7,radius:2,color:'#ff0000'},{op:'strokeRect',x:2,y:3,width:8,height:9,lineWidth:1,color:'#000000'},{op:'line',x1:0,y1:0,x2:12,y2:4,color:'#00ff00'},{op:'circle',x:5,y:6,radius:3,color:'#0000ff'}]});
const root = new Element('column',{padding:4,clip:true},[text,image,art]);
const w = new Window({width:320,height:240,onEvent(e){if(e.type==='resize')console.log('resized',root.bounds.width===e.width);}});w.setRoot(root).open();
const id=text.id;text.update({text:'updated'});root.setChildren([art]);
image.dispose();text.dispose();
loop.poll(0);loop.run();
console.log(id===text.id,text.disposed,image.disposed,art.bounds.width);
w.close();w.open();w.dispose();
console.log(root.disposed,art.disposed,globalThis.guiStat(8)===globalThis.guiStat(10),globalThis.guiStat(10)===globalThis.guiStat(11),globalThis.guiStat(9)===globalThis.guiStat(8)+globalThis.guiStat(19),globalThis.guiStat(13),globalThis.guiStat(12)>0,globalThis.guiStat(20)===globalThis.guiStat(28));
`;
            const run = runGuiProbe(
                guiProbe(source, gcStress, {
                    render: true,
                    drawOnIteration: true,
                }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(
                run.stdout.replaceAll("\r", ""),
                "resized true\ntrue true true 40\ntrue true true true true 2 true true\n",
            );
        },
    );

for (const gcStress of [false, true])
    test(
        `GUI native packet rejects invalid extents, strings and save stacks before graphics allocation (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const run = runGuiProbe(
                guiProbe(
                    `
const raw=globalThis.guiNative, p=new Uint32Array(new ArrayBuffer(1152),0,256), bytes=new Uint8Array(p.buffer), view=new DataView(p.buffer);
p[0]=1;p[3]=64;p[4]=64;p[10]=1;p[11]=1;console.log(raw(new Uint32Array(p.buffer)));
p[0]=6;p[10]=16385;p[11]=p.byteLength;console.log(raw(p));
p[10]=0;p[15]=4097;console.log(raw(p));p[15]=0;
p[10]=2;p[160]=1;p[192]=2;view.setFloat64(648,Infinity,true);console.log(raw(p));
view.setFloat64(648,0,true);p[161]=1023;bytes[1023]=65;console.log(raw(p));
p[161]=0;p[160]=2;console.log(raw(p));
p[160]=1;p[192]=1;console.log(raw(p));
console.log(globalThis.guiStat(8));p[0]=2;console.log(raw(p));
`,
                    gcStress,
                    { render: true },
                ),
            );
            assert.equal(run.status, 0, run.stderr);
            assert.equal(
                run.stdout.replaceAll("\r", ""),
                "0\n-3\n-3\n-3\n-3\n-3\n-3\n0\n0\n",
            );
        },
    );

for (const gcStress of [false, true])
    test(
        `GUI failed native asset update keeps committed scene and frees candidate resources (GC stress ${gcStress})`,
        { skip: !canRunGuiProbe },
        () => {
            const run = runGuiProbe(
                guiProbe(
                    `${guiWrapper}
globalThis.__nonaIoLoop = () => {};
const leaf=new Element('drawing',{width:10,height:10});const root=new Element('column',{},[leaf]);
const w=new Window();w.setRoot(root).open();
const bad=new Element('image',{src:'missing.png',width:5,height:5});
try {root.setChildren([bad]);} catch(e) {console.log(e.message.includes('-6'));}
console.log(root.children[0]===leaf,bad.disposed,globalThis.guiStat(14));
w.dispose();bad.dispose();
console.log(globalThis.guiStat(8),globalThis.guiStat(10),globalThis.guiStat(11),globalThis.guiStat(9));
const other=new Window();const badRoot=new Element('image',{src:'missing.png',width:5,height:5});other.setRoot(badRoot);
try {other.open();} catch(e) {console.log('initial',!other.isOpen,!badRoot.disposed,globalThis.guiStat(0),globalThis.guiStat(1));}
other.dispose();
`,
                    gcStress,
                    { render: true, failImage: true },
                ),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(
                run.stdout.replaceAll("\r", ""),
                "true\ntrue false 1\n2 2 2 3\ninitial true true 2 2\n",
            );
        },
    );

for (const shiftedStack of [false, true])
    test(
        `GUI mixed scalar ABI independently marshals GP/FP registers, stack doubles and floating return (shifted stack ${shiftedStack})`,
        { skip: !canRunGuiProbe },
        () => {
            const program = probeProgram(
                    "console.log(globalThis.guiMixed());",
                    true,
                ),
                b = new RuntimeBuilder();
            b.bundle = program;
            withNativeTarget("linux-x64", () =>
                guiSystemCall(b, "gui-test", "mixed", "pddpddp"),
            );
            const values = new Float64Array([1.25, -2.5, 3.75, 4.5, 10.25]);
            b.data("gui.test.fp", new Uint8Array(values.buffer));
            prependFunctionBuiltin(
                b,
                "gui.test.mixed",
                "guiMixed",
                0,
                "rt.globalObject",
            );
            // Exercise both runtime stack parities without misaligning host APIs.
            b.fn("gui.test.mixed.code", shiftedStack ? 96 : 88, (a) => {
                a.store(slot(64), "rcx");
                a.mov("rcx", 11);
                a.movsd("xmm1", { rip: "gui.test.fp" });
                a.movsd("xmm2", { rip: "gui.test.fp", addend: 8 });
                a.mov("r9", 22);
                for (const [i, at] of [16, 24].entries()) {
                    a.load("rax", { rip: "gui.test.fp", addend: at });
                    a.store(slot(32 + i * 8), "rax");
                }
                a.mov("rax", 33);
                a.store(slot(48), "rax");
                a.call("gui.abi.mixed");
                a.load("rcx", slot(64));
                a.mov("rax", 3);
                a.store({ base: "rcx" }, "rax");
                a.storesd({ base: "rcx", disp: 8 }, "xmm0");
            });
            b.fn("gui.test.mixed.sysv", 40, (a) => {
                a.cmp("rax", 4);
                failIf(a, "ne");
                for (const [reg, value] of [
                    ["rdi", 11],
                    ["rsi", 22],
                    ["rdx", 33],
                ] as const) {
                    a.cmp(reg, value);
                    failIf(a, "ne");
                }
                for (const [i, reg] of (
                    ["xmm0", "xmm1", "xmm2", "xmm3"] as const
                ).entries()) {
                    a.ucomisd(reg, { rip: "gui.test.fp", addend: i * 8 });
                    failIf(a, "ne");
                }
                a.mov("rax", "rsp");
                a.and("rax", 15);
                a.cmp("rax", 0);
                failIf(a, "ne");
                a.movsd("xmm0", { rip: "gui.test.fp", addend: 32 });
            });
            replaceImport(program, "gui.import.mixed", "gui.test.mixed.sysv");
            const run = runGuiProbe(program);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout.trim(), "10.25");
        },
    );

test("GUI pinned font identity and retained fixture compile in both GC modes", () => {
    assert.equal(
        createHash("sha256")
            .update(readFileSync("tests/fixtures/gui/Abel-Regular.ttf"))
            .digest("hex"),
        "8809dcad25318225052f88333e208c5aad4adcb7b2c934c135735ec19aa410b4",
    );
    const fileName = resolve("tests/fixtures/gui/retained.mjs");
    for (const gcStress of [false, true]) {
        const result = compile(readFileSync(fileName, "utf8"), {
            fileName,
            target: "linux-x64",
            gcStress,
        });
        assert.ok(result.ok, JSON.stringify(result));
        const captureImage = linkHost(
            guiRenderProgram(
                guiWrapper + "\nglobalThis.guiCapture(0);",
                gcStress,
            ),
            "linux-x64",
        );
        assert.deepEqual(
            Array.from(captureImage.slice(0, 4)),
            [127, 69, 76, 70],
        );
    }
});

function fontWorkSource() {
    const font = JSON.stringify(resolve("tests/fixtures/gui/Abel-Regular.ttf"));
    const other = JSON.stringify(
        resolve("site/samples/gui-assets/Abel-Regular.ttf"),
    );
    return `${guiWrapper}
const fontWork=globalThis.guiFontWork, fail=globalThis.guiFontFail;
const calls=${JSON.stringify(fontWorkCalls)};
const stats=()=>calls.map((_,i)=>fontWork(i));
const label=new Element('text',{text:Array.from({length:28},(_,i)=>'service stdout '+i).join('\\n'),font:${font},fontFamily:'Abel',height:780});
const second=new Element('text',{text:'other file',font:${other},fontFamily:'Abel'});
const system=new Element('text',{text:'system font'});
const root=new Element('column',{clip:true},[label,second,system]);
const w=new Window({width:64,height:64}).setRoot(root).open();
console.log(JSON.stringify(stats()));
for(let i=0;i<3;i++)label.update({color:i%2?'#203047':'#102030'});
console.log(JSON.stringify(stats()));
const capture=()=>{globalThis.guiCapture(1);return globalThis.guiFingerprint();};const stable=capture();
for(const stage of [0,1,2,3,4,5,9]) {
 const before=stats();fail(stage);
 try {label.update({text:'failed '+stage});console.log('unexpected');}catch(e){console.log('rollback',label.properties.text.includes('service stdout 27'),capture()===stable);}
 const after=stats(),delta=after.map((v,i)=>v-before[i]);
 console.log('clean',delta[9]-(stage===9?1:0)===delta[10],delta[6]===[0,1,1,1,2,3,0][[0,1,2,3,4,5,9].indexOf(stage)],delta[7]===(stage===2||stage===3||stage===4||stage===5?1:0),delta[8]===0);
}
const before=stats();try{second.update({font:'/nonexistent-nona-second-font.ttf'});console.log('unexpected');}catch(e){console.log('later rollback',second.properties.font===${other},capture()===stable);}
console.log(JSON.stringify(stats().map((v,i)=>v-before[i])));
w.dispose();globalThis.guiCapture(0);
`;
}

test("GUI composed real font work probe compiles before native execution", () => {
    compileModuleToIR(
        fontWorkSource(),
        resolve("gui-font-work-probe.mjs"),
        undefined,
        "",
        "linux-x64",
    );
});

for (const gcStress of [false, true])
    test(
        `GUI real recording bounds font loads by distinct files and releases failed owners (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_GUI_TESTS !== "1",
        },
        () => {
            const source = fontWorkSource();
            const run = runGuiRenderWork(source, gcStress, "counts");
            assert.equal(run.status, 0, run.stderr + run.stdout);
            const rows = run.stdout.trim().split("\n");
            // Two files and the system font use isolated maps/contexts. All 30
            // text records still get layouts and are actually shown, even clipped.
            assert.deepEqual(
                JSON.parse(rows[0]!),
                [3, 2, 2, 3, 30, 30, 36, 2, 30, 3, 3, 30],
            );
            assert.deepEqual(
                JSON.parse(rows[1]!),
                [12, 8, 8, 12, 120, 120, 144, 8, 120, 12, 12, 120],
            );
            assert.deepEqual(
                rows.slice(2, 16),
                Array.from({ length: 7 }, () => [
                    "rollback true true",
                    "clean true true true true",
                ]).flat(),
            );
            assert.equal(rows[16], "later rollback true true");
            assert.deepEqual(
                JSON.parse(rows[17]!),
                [2, 2, 2, 1, 28, 28, 31, 2, 28, 2, 2, 28],
            );
        },
    );

for (const gcStress of [false, true])
    test(
        `GUI real shared font pixels match per-line setup and missing/replaced assets roll back (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_GUI_TESTS !== "1",
        },
        () => {
            mkdirSync("work", { recursive: true });
            const directory = mkdtempSync(resolve("work/gui-font-assets-"));
            const font = resolve(directory, "live.ttf");
            const bytes = readFileSync("tests/fixtures/gui/Abel-Regular.ttf");
            try {
                const source = `import {readFileSync as readAsset,writeFileSync as writeAsset,unlinkSync as removeAsset} from 'node:fs';
${guiWrapper}
const font=${JSON.stringify(font)}, original=readAsset(font);
const cap=globalThis.guiCapture, hash=globalThis.guiFingerprint;
const label=new Element('text',{text:'Nona\\ncafé 🙂\\nWide W',font,fontFamily:'Abel',fontSize:12,lineHeight:14,height:100});
const bold=new Element('text',{x:31,y:8,width:40,text:'Nona',font,fontFamily:'Abel',fontWeight:700,fontSize:18,lineHeight:20,height:30});
const log=new Element('stack',{width:56,height:40,scroll:true,clip:true},[label,bold]);
const art=new Element('drawing',{y:45,height:16,commands:[{op:'circle',x:12,y:8,radius:6,color:'#e68c32'}]});
const root=new Element('stack',{background:'#ffffff'},[log,art]);
const w=new Window({width:64,height:64}).setRoot(root).open();
console.log('loads',JSON.stringify([0,1,2,3].map(i=>globalThis.guiFontWork(i))));
for(const scale of [1,2]){cap(scale);console.log('pixels',scale,hash());}
log.update({scrollY:7});cap(1);const stable=hash();console.log('scroll',stable);
for(const invalid of [false,true]) {
 if(invalid)writeAsset(font,'invalid font');else removeAsset(font);
 try{label.update({color:'#abcdef'});console.log('unexpected');}catch(e){cap(1);console.log('stale rollback',label.properties.color==='#000000',hash()===stable);}
 writeAsset(font,original);
}
label.update({color:'#203047'});cap(1);console.log('restored',hash()!==stable);
w.close();w.open();cap(2);console.log('reopen',hash());w.dispose();cap(0);
`;
                const output = [];
                for (const perLine of [true, false]) {
                    writeFileSync(font, bytes);
                    const run = runGuiRenderWork(
                        source,
                        gcStress,
                        perLine ? "per-line" : "shared",
                    );
                    assert.equal(run.status, 0, run.stderr + run.stdout);
                    assert.doesNotMatch(run.stdout, /unexpected/);
                    assert.match(
                        run.stdout,
                        /stale rollback true true\nstale rollback true true\nrestored true/,
                    );
                    const [loads, ...pixels] = run.stdout.trim().split("\n");
                    assert.equal(
                        loads,
                        perLine ? "loads [4,4,4,4]" : "loads [1,1,1,1]",
                        "actual library calls distinguish fresh per-line setup from recording reuse",
                    );
                    output.push(pixels.join("\n"));
                }
                assert.equal(
                    output[1],
                    output[0],
                    "captured pixel fingerprints, scroll, sizes and weights must agree with fresh per-line setup",
                );
            } finally {
                assert.equal(resolve(directory, ".."), resolve("work"));
                rmSync(directory, { recursive: true, force: true });
            }
        },
    );

for (const gcStress of [false, true])
    test(
        `GUI real Cairo rendered pixels, local assets and rollback at scales 1/2 (GC stress ${gcStress})`,
        {
            skip:
                process.platform !== "linux" ||
                process.arch !== "x64" ||
                process.env.NONA_GTK_GUI_TESTS !== "1",
        },
        () => {
            const pixels = JSON.parse(
                readFileSync("tests/fixtures/gui/pixels.json", "utf8"),
            );
            const source = `${guiWrapper}
const cap=globalThis.guiCapture,pixel=globalThis.guiPixel;
const label=new Element('text',{x:4,y:44,width:56,height:16,text:'Nona',font:${JSON.stringify(resolve("tests/fixtures/gui/Abel-Regular.ttf"))},fontFamily:'Abel',fontSize:12,lineHeight:14});
const image=new Element('image',{x:40,y:8,width:16,height:16,src:${JSON.stringify(resolve("tests/fixtures/gui/pixels.png"))},imageFit:'stretch'});
const art=new Element('drawing',{x:8,y:8,width:32,height:32,commands:[{op:'fillRect',x:-4,y:-4,width:40,height:40,color:'#ff0000'},{op:'circle',x:16,y:16,radius:8,color:'#00ff00'}]});
const root=new Element('stack',{background:'#ffffff',clip:true},[art,image,label]);
const w=new Window({width:64,height:64});w.setRoot(root).open();
const points=${JSON.stringify(pixels.points)};
for(const scale of [1,2]) {cap(scale);console.log(points.map(p=>pixel((p[1]*scale)*64*scale+p[0]*scale).toString(16)).join(','));const ink=pixel(-1);console.log('font',ink>10*scale*scale,ink<300*scale*scale);}
try {label.update({font:'/nonexistent-nona-font.ttf'});} catch(e) {console.log('font rollback',label.properties.font.includes('Abel-Regular.ttf'));}
try {image.update({src:'/nonexistent-nona-image.png'});} catch(e) {console.log('image rollback',image.properties.src.includes('pixels.png'));}
art.update({commands:[{op:'fillRect',x:0,y:0,width:32,height:32,color:'#0000ff'}]});cap(1);console.log('update',pixel(9*64+9).toString(16));
root.setChildren([image,label]);art.dispose();cap(1);console.log('remove',pixel(9*64+9).toString(16));
w.close();w.open();cap(2);console.log('reopen',pixel(-1)>40);w.dispose();cap(0);
`;
            const run = runGuiProbe(guiRenderProgram(source, gcStress));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            const expected = pixels.argb.join(",") + "\nfont true true\n";
            assert.equal(
                run.stdout,
                expected +
                    expected +
                    "font rollback true\nimage rollback true\nupdate ff0000ff\nremove ffffffff\nreopen true\n",
            );
        },
    );

test("GUI style-only appearance preserves stretch and scroll extents", () => {
    const m = managed();
    for (const [kind, axis, overflow, padding] of [
        ["column", "width", "maxScrollX", [0, 30, 0, 30]],
        ["row", "height", "maxScrollY", [30, 0, 30, 0]],
    ] as const) {
        const button = new m.Element("button", { padding }),
            root = new m.Element(
                kind,
                { scroll: true, align: "stretch", [axis]: 40 },
                [button],
            ),
            w = new m.Window().setRoot(root).open();
        assert.equal(button.bounds[axis], 40);
        for (const appearance of [
            {},
            { color: "#123456" },
            { normal: { background: "#abcdef" }, hover: { padding: 12 } },
            { padding: 4, normal: { padding: 0 } },
            null,
        ]) {
            button.update({ appearance });
            assert.equal(button.bounds[axis], 40);
            assert.equal(root.viewport[overflow], 0);
            const plan = m.state(root).layout;
            assert.deepEqual(
                Array.from((axis === "width" ? plan.xs : plan.ys)(35)),
                [35, 0],
            );
        }
        button.update({ appearance: { padding: 4 } });
        assert.equal(button.bounds[axis], 68);
        assert.equal(root.viewport[overflow], 28);
        w.dispose();
    }
});

test("GUI cross-axis stretch respects automatic appearance minima and element constraints", () => {
    const m = managed();
    for (const [kind, axis, max] of [
        ["row", "height", "maxHeight"],
        ["column", "width", "maxWidth"],
    ] as const) {
        const appearance = {
                normal: {
                    minHeight: 60,
                    minWidth: 60,
                    padding: 5,
                    borderWidth: 2,
                },
                hover: { minHeight: 120, minWidth: 120 },
            },
            auto = new m.Element("button", { appearance }),
            capped = new m.Element("button", {
                appearance,
                [axis]: "auto",
                [max]: 50,
            }),
            fixed = new m.Element("button", { appearance, [axis]: 30 }),
            root = new m.Element(kind, { align: "stretch", [axis]: 40 }, [
                auto,
                capped,
                fixed,
            ]),
            w = new m.Window().setRoot(root).open();
        assert.equal(auto.bounds[axis], 74);
        assert.equal(capped.bounds[axis], 50);
        assert.equal(fixed.bounds[axis], 30);
        const plan = m.state(root).layout;
        const place = axis === "width" ? plan.xs : plan.ys;
        assert.deepEqual(Array.from(place(35)), [74, 0, 50, 0, 30, 0]);
        root.update({ [axis]: 85 });
        assert.equal(auto.bounds[axis], 85);
        assert.equal(capped.bounds[axis], 50);
        assert.equal(fixed.bounds[axis], 30);
        w.dispose();
    }
});

test("GUI editable appearance paints translucent fills once across text and padding", () => {
    const m = managed();
    for (const kind of ["entry", "password", "textview"]) {
        const editor = new m.Element(kind, {
                appearance: {
                    padding: 8,
                    background: "#ff000080",
                    focus: { color: "#123456" },
                    hover: { background: "#00ff0080" },
                },
            }),
            w = new m.Window().setRoot(editor).open(),
            css = appearanceCss(m.current!),
            root = kind === "textview" ? kind : "entry";
        assert.deepEqual(
            css.match(/background-color:[^;]+/g),
            [
                "background-color:#ff000080",
                "background-color:transparent",
                "background-color:#00ff0080",
                "background-color:transparent",
            ],
            kind,
        );
        assert.ok(css.includes(root + "{background-color:#ff000080;"));
        assert.ok(css.includes(root + ":hover{background-color:#00ff0080;"));
        assert.ok(css.includes(root + ":focus-within text{color:#123456;"));
        assert.doesNotMatch(css, /selection|caret|outline/);
        editor.update({ appearance: { color: "#123456" } });
        assert.doesNotMatch(appearanceCss(m.current!), /background-/);
        w.dispose();
    }
});

test("GUI appearance snapshots validate nested fields and order simultaneous states", () => {
    const m = managed(),
        padding = [2, 3, 4, 5],
        normal = { padding, color: "#010203", minHeight: 52 },
        appearance = {
            disabled: { color: "#dddddd" },
            hover: { color: "#333333" },
            pressed: { color: "#444444" },
            focus: { borderColor: "#222222" },
            checked: { color: "#111111" },
            normal,
            fontStyle: "italic",
            fontFamily: "Noto Sans",
            color: "#abcdef",
        },
        control = new m.Element("toggle", { appearance }),
        w = new m.Window()
            .setRoot(new m.Element("column", {}, [control]))
            .open(),
        props = control.properties,
        current = m.current!;
    assert.equal(m.capabilities.controlAppearance, true);
    assert.ok(Object.isFrozen(m.capabilities.controlAppearanceStates));
    assert.ok(m.capabilities.controlAppearanceFields.includes("padding"));
    assert.ok(Object.isFrozen(props.appearance.normal));
    assert.ok(Object.isFrozen(props.appearance.normal.padding));
    padding[0] = 99;
    normal.color = "#badbad";
    assert.equal(control.bounds.height, 58);
    assert.equal(props.appearance.normal.padding[0], 2);
    const css = new TextDecoder().decode(new Uint8Array(current.buffer));
    assert.match(css, /font-family:"Noto Sans"/);
    assert.match(css, /padding:2px 3px 4px 5px/);
    assert.match(css, /checkbutton:checked > check\{color:#111111/);
    assert.doesNotMatch(css, /#abcdef|outline/);
    let previous = -1;
    for (const selector of [
        "checkbutton{",
        "checkbutton:checked{",
        "checkbutton:focus-within{",
        "checkbutton:hover{",
        "checkbutton:active{",
        "checkbutton:disabled{",
    ]) {
        const at = css.indexOf(selector);
        assert.ok(at > previous, selector);
        previous = at;
    }
    for (const invalid of [
        [],
        false,
        { normal: null },
        { disabled: { hover: {} } },
        { pressed: [] },
        { focus: { color: "blue" } },
        { checked: { fontWeight: 0 } },
        { hover: { fontSize: NaN } },
        { padding: [1, 2] },
        { normal: { padding: [1, 2, 3, -1] } },
        { fontFamily: 'a";} button {' },
        { fontFamily: "a\\b" },
        { fontStyle: "bold" },
        { minHeight: Infinity },
        { css: "*{}" },
    ]) {
        assert.throws(() => control.update({ appearance: invalid }));
        assert.equal(control.properties, props);
        assert.equal(m.current, current);
    }
    m.fail();
    assert.throws(() => control.update({ appearance: null }));
    assert.equal(control.properties, props);
    control.update({ enabled: false });
    assert.equal(control.bounds.height, 58);
    w.dispose();
});
