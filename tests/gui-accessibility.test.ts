import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import {
    guiManagedSource,
    guiWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiAccessibilityProbe } from "./helpers/gui-accessibility-native.js";

function managed(extra: Record<string, unknown> = {}) {
    let last: Uint32Array,
        fail = false,
        calls = 0;
    const context: any = {
        TextEncoder,
        TextDecoder,
        process: { execPath: "/opt/launcher/demo" },
        performance: { now: () => 0 },
        __nonaIoLoop() {},
        __nonaGui(p: Uint32Array) {
            if (p[0] === 1) p[2] = 1;
            if (p[0] === 6) {
                calls++;
                if (fail) {
                    fail = false;
                    return -6;
                }
                last = p.slice();
            }
            return 0;
        },
        ...extra,
    };
    runInNewContext(
        guiManagedSource + "\nglobalThis.api={Window,Element};",
        context,
    );
    return {
        ...context.api,
        packet: () => last,
        calls: () => calls,
        evaluate: (source: string) => runInNewContext(source, context),
        fail() {
            fail = true;
        },
    };
}

function peers(p: Uint32Array) {
    const bytes = Buffer.from(p.buffer);
    const string = (at: number) =>
        at ? bytes.toString("utf8", at, bytes.indexOf(0, at)) : "";
    return Array.from({ length: p[14]! }, (_, i) => {
        const at = p[13]! + i * 64;
        return {
            role: bytes.readUInt32LE(at),
            parent: bytes.readUInt32LE(at + 4),
            text: string(bytes.readUInt32LE(at + 8)),
            name: string(bytes.readUInt32LE(at + 12)),
            selected: bytes.readInt32LE(at + 16),
            x: bytes.readDoubleLE(at + 32),
            y: bytes.readDoubleLE(at + 40),
            width: bytes.readDoubleLE(at + 48),
            height: bytes.readDoubleLE(at + 56),
        };
    });
}

test("scene accessibility rejects unsupported role/state combinations before native work", () => {
    const m = managed();
    for (const [kind, props] of [
        ["text", { role: "button" }],
        ["button", { role: "option" }],
        ["image", { role: "heading" }],
        ["row", { role: "status" }],
        ["text", { selected: true }],
        ["text", { role: "status", selected: false }],
        ["text", { role: "option", selected: "yes" }],
    ] as const)
        assert.throws(() => new m.Element(kind, props), /role|selected|state/i);
    const orphan = new m.Element("text", { role: "option", selected: true });
    assert.throws(() => new m.Window().setRoot(orphan).open(), /listbox/i);
    assert.equal(m.calls(), 0);
});

test("desktop accessibility fixture commits overflowing containers and clipped text", () => {
    const deadlines: number[] = [];
    const events: { seq: number; type: string; calls: number }[] = [];
    const clock = { now: () => 0 };
    const m = managed({
        console: {
            log(line: string) {
                events.push({ ...JSON.parse(line), calls: m.calls() });
            },
        },
        performance: clock,
        process: {
            pid: 42,
            execPath: "/opt/launcher/demo",
            env: { NONA_GUI_SCENE_DEADLINE_MS: "360000" },
        },
        setTimeout: (_callback: () => void, delay: number) => {
            deadlines.push(delay);
            return 0;
        },
        setInterval: () => 0,
        clearTimeout() {},
        clearInterval() {},
    });
    clock.now = () => 100 + m.calls() * 7.5;
    const fixture = readFileSync(
        "tests/fixtures/gui/interaction.mjs",
        "utf8",
    ).replace(/^import .*;\r?\n/gm, "");
    const window = m.evaluate(fixture + "\nwindow;");
    const scroll = m.evaluate(
        "[...window._shortcuts.values()].find(s => s.keyval === 0x37 && s.modifiers === 4).listener",
    );
    assert.deepEqual(deadlines, [360000]);
    const callsBeforeReset = m.calls();
    m.evaluate("reset();");
    assert.equal(m.calls(), callsBeforeReset);
    m.evaluate("splitter.update({ x: 500 }); reset();");
    assert.equal(m.calls(), callsBeforeReset + 2);
    const snapshot = peers(m.packet());
    const overflow = snapshot.filter((p) => /overflow/i.test(p.name));
    assert.deepEqual(
        overflow.map((p) => [p.name, p.role, p.x, p.y, p.width, p.height]),
        [
            ["Overflow group", 18, 400, 160, 10, 10],
            ["Group overflow", 22, 50, 0, 100, 20],
            ["Overflow listbox", 27, -20, 30, 10, 10],
            ["Option overflow", 42, 50, 0, 100, 20],
        ],
    );
    assert.deepEqual(
        overflow.map((p) => (p.parent ? snapshot[p.parent - 1]!.name : null)),
        [null, "Overflow group", "Overflow group", "Overflow listbox"],
    );
    const geometry = () =>
        peers(m.packet())
            .filter((p) => /Tiny multiline|Scrolled /.test(p.name))
            .map((p) => [p.name, p.x, p.y, p.width, p.height]);
    function shortcut(scrollY: number, fail = false) {
        const before = events.length,
            seq = events.at(-1)!.seq,
            calls = m.calls();
        assert.ok(window._scene.pointerCount > 0);
        const start = {
            type: "clip-scroll-start",
            seq: seq + 1,
            pid: 42,
            scrollY,
            calls,
        };
        if (fail) {
            m.fail();
            assert.throws(scroll, /scene update failed/);
            assert.deepEqual(events.slice(before), [start]);
        } else {
            scroll();
            assert.deepEqual(events.slice(before), [
                start,
                {
                    type: "clip-scroll",
                    seq: seq + 2,
                    pid: 42,
                    scrollY,
                    calls: calls + 1,
                    updateMs: 7.5,
                },
            ]);
        }
        assert.equal(m.calls(), calls + 1);
    }
    const clips = [
        [
            30,
            [
                ["Scrolled first", 300, 100, 64, 10],
                ["Scrolled second", 300, 110, 64, 10],
            ],
        ],
        [
            39,
            [
                ["Scrolled first", 300, 100, 64, 1],
                ["Scrolled second", 300, 101, 64, 19],
            ],
        ],
        [40, [["Scrolled second", 300, 100, 64, 20]]],
        [0, [["Scrolled first", 300, 100, 64, 20]]],
        [
            30,
            [
                ["Scrolled first", 300, 100, 64, 10],
                ["Scrolled second", 300, 110, 64, 10],
            ],
        ],
    ] as const;
    for (const [index, [scrollY, expected]] of clips.entries()) {
        if (index > 0) shortcut(scrollY);
        assert.deepEqual(geometry(), [
            ["Tiny multiline", 300, 20, 1, 1],
            ...expected,
        ]);
        for (const peer of peers(m.packet()).filter((p) =>
            /Scrolled /.test(p.name),
        ))
            assert.ok(
                peer.text.includes("\n"),
                "clipping retains multiline text",
            );
    }
    const committed = m.packet();
    shortcut(39, true);
    assert.equal(m.packet(), committed);
    window.dispose();
});

test("scene accessibility preserves full Unicode text and native control authority", () => {
    const m = managed();
    const status = new m.Element("text", {
        text: "Ready\nПривет 🐈",
        role: "status",
        accessibleName: "Build status",
        height: 50,
    });
    const option = new m.Element("text", {
        text: "First",
        role: "option",
        selected: true,
    });
    const list = new m.Element(
        "column",
        { role: "listbox", accessibleName: "Choices" },
        [option],
    );
    const root = new m.Element("column", {}, [
        status,
        list,
        new m.Element("button", { text: "Launch", src: "pixels.png" }),
        new m.Element("entry", { text: "Name" }),
        new m.Element("toggle", { text: "Enabled" }),
    ]);
    const w = new m.Window().setRoot(root).open();
    const initial = peers(m.packet());
    assert.deepEqual(
        initial.map((p) => [p.role, p.text, p.name, p.selected, p.parent]),
        [
            [61, "Ready\nПривет 🐈", "Build status", -1, 0],
            [27, "", "Choices", -1, 0],
            [42, "First", "First", 1, 2],
        ],
    );
    status.update({ text: "A longer updated status\n第二行" });
    assert.equal(peers(m.packet())[0]!.text, status.properties.text);
    status.update({ text: "Build status" });
    const shared = m.packet(),
        statusWord = shared[13]! / 4;
    assert.equal(shared[statusWord + 2], shared[statusWord + 3]);
    status.update({ text: "Updated again" });
    const separate = peers(m.packet());
    assert.equal(separate[0]!.text, "Updated again");
    assert.equal(separate[0]!.name, "Build status");
    assert.deepEqual(separate.slice(1), initial.slice(1));
    option.update({ selected: false, accessibleName: "First choice" });
    assert.equal(peers(m.packet())[2]!.selected, 0);
    assert.equal(peers(m.packet())[2]!.name, "First choice");
    w._width += 50;
    w._render(true);
    assert.equal(peers(m.packet())[0]!.width, status.bounds.width);
    const packet = m.packet(),
        scene = w._scenePacket,
        props = status.properties;
    m.fail();
    assert.throws(
        () => status.update({ text: "Rejected" }),
        /scene update failed/,
    );
    assert.equal(status.properties, props);
    assert.equal(w._scenePacket, scene);
    assert.deepEqual(m.packet(), packet);
    root.setChildren([list]);
    assert.equal(peers(m.packet()).length, 2);
    root.setChildren([status, list]);
    assert.equal(peers(m.packet())[0]!.text, props.text);
    w.setRoot(null);
    assert.equal(peers(m.packet()).length, 0);
    w.dispose();
});

test("scroll accessibility follows clipped committed bounds and removes hidden peers", () => {
    const m = managed();
    const text = new m.Element("text", { text: "Scrollable", height: 20 });
    const scroll = new m.Element("column", { scroll: true, height: 20 }, [
        text,
        new m.Element("drawing", { height: 40 }),
    ]);
    const w = new m.Window().setRoot(scroll).open();
    assert.equal(peers(m.packet())[0]!.text, "Scrollable");
    scroll.update({ scrollY: 5 });
    assert.equal(peers(m.packet())[0]!.height, 15);
    scroll.update({ scrollY: 1000 });
    assert.equal(scroll.properties.scrollY, 40);
    assert.equal(peers(m.packet()).length, 0);
    scroll.update({ scrollY: 0 });
    assert.equal(peers(m.packet())[0]!.height, 20);
    w.dispose();
});

test("scroll accessibility preserves siblings, option ancestry and subsequent text geometry", () => {
    const m = managed();
    const option = new m.Element("text", {
        text: "First",
        role: "option",
        selected: true,
        height: 30,
    });
    const list = new m.Element(
        "column",
        {
            role: "listbox",
            accessibleName: "Choices",
            scroll: true,
            width: 200,
            height: 40,
        },
        [option, new m.Element("text", { text: "Second", height: 50 })],
    );
    const status = new m.Element("text", {
        x: 250,
        y: 50,
        width: 150,
        height: 30,
        text: "Ready",
        role: "status",
    });
    const root = new m.Element("stack", {}, [list, status]);
    const w = new m.Window().setRoot(root).open();
    const initial = peers(m.packet());
    list.update({ scrollY: 5 });
    assert.equal(w._scenePacket[12], 1, "exercise retained scroll publication");
    const scrolled = peers(m.packet());
    assert.deepEqual(
        scrolled.map((p) => [p.role, p.parent]),
        initial.map((p) => [p.role, p.parent]),
    );
    assert.deepEqual(
        scrolled[3],
        initial[3],
        "unrelated status remains accessible",
    );
    assert.equal(scrolled[1]!.height, 25);
    option.update({ text: "Changed" });
    assert.equal(w._scenePacket[12], 1, "exercise retained text publication");
    assert.equal(peers(m.packet())[1]!.text, "Changed");
    assert.equal(
        peers(m.packet())[1]!.height,
        25,
        "text edit preserves scrolled geometry",
    );
    const before = m.packet(),
        scene = w._scene;
    m.fail();
    assert.throws(() => list.update({ scrollY: 10 }), /scene update failed/);
    assert.equal(w._scene, scene);
    assert.deepEqual(m.packet(), before);
    list.update({ scrollY: 35 });
    assert.equal(list.properties.scrollY, 35);
    assert.deepEqual(
        peers(m.packet()).map((p) => p.text),
        ["", "Second", "Ready"],
    );
    list.update({ scrollY: 0 });
    assert.deepEqual(
        peers(m.packet()).map((p) => p.text),
        ["", "Changed", "Second", "Ready"],
    );
    w.dispose();
});

test("accessibility ancestry uses the candidate topology before parent links publish", () => {
    const m = managed();
    const list = new m.Element("column", { role: "listbox", height: 100 });
    const w = new m.Window().setRoot(list).open();
    const option = new m.Element("text", {
        role: "option",
        text: "New choice",
        selected: true,
    });
    list.setChildren([option]);
    assert.equal(peers(m.packet())[1]!.parent, 1);
    const before = m.packet(),
        props = list.properties;
    assert.throws(() => list.update({ role: "group" }), /listbox/);
    assert.equal(list.properties, props);
    assert.deepEqual(m.packet(), before);
    w.dispose();
});

test("accessibility matches fresh scenes after retained subtree reuse and scale reflow", () => {
    const m = managed();
    const text = new m.Element("text", {
        text: "First\n\n尾\n",
        height: 90,
        role: "status",
        accessibleName: "Status",
    });
    const branch = new m.Element("column", { height: 120 }, [text]);
    const other = new m.Element("text", { text: "Other", height: 30 });
    const root = new m.Element("stack", {}, [branch]);
    const w = new m.Window().setRoot(root).open();
    function matchesFresh(action: () => void) {
        action();
        const actual = peers(m.packet());
        w._render(false, true);
        assert.deepEqual(actual, peers(m.packet()));
    }
    matchesFresh(() =>
        text.update({ text: "Long 🐈 ".repeat(40) + "\n\nFin\n" }),
    );
    assert.equal(peers(m.packet())[0]!.text, text.properties.text);
    matchesFresh(() => root.setChildren([other]));
    assert.deepEqual(
        peers(m.packet()).map((p) => p.text),
        ["Other"],
    );
    text.update({ text: "Edited while detached\n第二行" });
    assert.deepEqual(
        peers(m.packet()).map((p) => p.text),
        ["Other"],
    );
    matchesFresh(() => root.setChildren([branch]));
    assert.equal(peers(m.packet())[0]!.text, text.properties.text);
    matchesFresh(() => {
        w._width = 777;
        w._scaleFactor = 2;
        w._render(true);
    });
    assert.equal(peers(m.packet())[0]!.width, text.bounds.width);
    w.dispose();
});

test("accessibility packet byte rejection preserves the committed scene before native submission", () => {
    const m = managed();
    const oldRoot = new m.Element("text", { text: "Committed" });
    const w = new m.Window().setRoot(oldRoot).open();
    const packet = m.packet(),
        scene = w._scene,
        calls = m.calls();
    const large = "ࠀ".repeat(65535);
    const candidate = new m.Element(
        "stack",
        {},
        Array.from(
            { length: 22 },
            () => new m.Element("text", { text: large, width: 1, height: 1 }),
        ),
    );
    assert.throws(
        () => w.setRoot(candidate),
        /with accessibility exceeds 8 MiB/,
    );
    assert.equal(m.calls(), calls);
    assert.equal(w.root, oldRoot);
    assert.equal(w._scene, scene);
    assert.deepEqual(m.packet(), packet);
    w.dispose();
});

test("text and scroll accessibility discard retained reservations before rejecting fitting scenes", () => {
    const m = managed();
    const label = new m.Element("text", { text: "First", height: 30 });
    const scroll = new m.Element("column", { scroll: true, height: 20 }, [
        label,
    ]);
    const w = new m.Window().setRoot(scroll).open();
    for (const edit of [
        () => label.update({ text: "Other" }),
        () => scroll.update({ scrollY: 5 }),
    ]) {
        // A valid draw packet can reserve the entire byte budget. Those private
        // unused bytes must be compacted when adding accessibility would exceed it.
        const reserved = new Uint32Array(8388608 / 4);
        reserved.set(w._scenePacket);
        reserved[11] = reserved.byteLength;
        w._scenePacket = reserved;
        w._scene = { ...w._scene, bytes: reserved.byteLength };
        const calls = m.calls();
        edit();
        assert.equal(
            m.calls(),
            calls + 1,
            "submit only the fitting fresh candidate",
        );
        assert.ok(m.packet().byteLength < 4096);
        assert.equal(peers(m.packet())[0]!.text, "Other");
    }
    assert.equal(peers(m.packet())[0]!.height, 20);
    w.dispose();
});

for (const stress of [false, true])
    test(
        `native accessibility container layout allocates overflowing children gcStress=${stress}`,
        { skip: !canRunGuiProbe },
        () => {
            const r = runGuiProbe(
                guiAccessibilityProbe(
                    guiWrapper +
                        `
const text = new Element("text", {x:50,y:3,width:100,height:20,text:"Overflow"});
const group = new Element("stack", {width:10,height:10,role:"group"}, [text]);
const w = new Window().setRoot(group).open();
console.log(a11yLayout(0),a11yStat(10),a11yStat(11),a11yStat(12),a11yStat(13),a11yStat(14));
const choice = new Element("text", {x:-12,y:15,width:80,height:30,text:"Choice",role:"option",selected:true});
const list = new Element("stack", {x:30,y:20,width:10,height:10,role:"listbox"}, [choice]);
w.setRoot(new Element("stack", {width:200,height:100,role:"group"}, [list]));
console.log(a11yLayout(1),a11yStat(10),a11yStat(11),a11yStat(12),a11yStat(13),a11yStat(14));
group.setChildren([text,new Element("text", {x:80,y:25,width:40,height:5,text:"Second"})]);
w.setRoot(group);
console.log(a11yLayout(0),a11yStat(14));
w.setRoot(new Element("stack", {width:0,height:0,role:"group"}));
console.log(a11yLayout(0),a11yStat(14));
w.root.setChildren([new Element("text", {x:50,y:3,width:100,height:20,text:"Overflow"})]);
console.log(a11yLayout(0),a11yStat(10),a11yStat(11),a11yStat(12),a11yStat(13),a11yStat(14));
w.dispose();
`,
                    stress,
                ),
            );
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.equal(
                r.stdout.replaceAll("\r", ""),
                "1 50 3 100 20 1\n1 -12 15 80 30 2\n1 4\n1 4\n1 50 3 100 20 5\n",
            );
        },
    );

for (const stress of [false, true])
    test(
        `native accessibility stages, rolls back and removes peers gcStress=${stress}`,
        { skip: !canRunGuiProbe },
        () => {
            const r = runGuiProbe(
                guiAccessibilityProbe(
                    guiWrapper +
                        `
const label = new Element("text", {text:"Привет 🐈", height:24});
const root = new Element("column", {}, [label]);
const w = new Window().setRoot(root).open();
const old = a11yStat(4);
console.log(old > 0, a11yStat(5), a11yStat(3));
for (const field of [0,4,8,12,16,48]) {
    // Build an independent candidate so corruptions cannot change the
    // immutable submission associated with the committed draw packet.
    const p = accessibleScenePacket(copyScenePacket(w._scenePacket),w._scene.bounds,w._scene.textRecords,w._scene.structure);
    const bytes = new DataView(p.buffer), at = p[13];
    if (field === 48) bytes.setFloat64(at+field,NaN,true);
    else bytes.setUint32(at+field,field === 0 ? 3 : field === 16 ? 1 : 0xffffffff,true);
    const before = a11yStat(0);
    if (guiNative(p) >= 0 || a11yStat(0) !== before || a11yStat(4) !== old)
        throw Error("invalid accessibility packet mutated GTK");
}
// Fail the root, text peer, then its layout manager. All are transactional.
for (const fail of [1,2,3]) {
    a11yFail(fail);
    let caught = false;
    try { label.update({text:"Failed"}); } catch { caught = true; }
    console.log(caught, a11yStat(4) === old, a11yStat(5), label.properties.text);
}
label.update({text:"Updated"});
console.log(a11yStat(4) !== old, a11yStat(3));
const option = new Element("text", {text:"Choice", role:"option", selected:true});
root.setChildren([new Element("column", {role:"listbox"}, [option])]);
console.log(a11yStat(2));
option.update({selected:false});
console.log(a11yStat(2));
const sibling = new Element("text", {text:"Outside",height:30});
const list = root.children[0];
list.update({scroll:true,height:10});
root.setChildren([list,sibling]);
list.update({scrollY:2});
console.log(a11yStat(3));
sibling.update({text:"Sibling edited"});
console.log(a11yStat(3));
w.setRoot(null);
console.log(a11yStat(4), a11yStat(5));
w.setRoot(root); w.close();
console.log(a11yStat(4), a11yStat(5));
w.open(); w.dispose();
console.log(a11yStat(4), a11yStat(5));
`,
                    stress,
                ),
            );
            assert.equal(r.status, 0, r.stdout + r.stderr);
            const sum = Buffer.from("Привет 🐈").reduce((n, b) => n + b, 0);
            assert.equal(
                r.stdout.replaceAll("\r", ""),
                `true 0 ${sum}\ntrue true 0 Привет 🐈\ntrue true 0 Привет 🐈\ntrue true 0 Привет 🐈\ntrue 711\n1\n0\n733\n1367\n0 0\n0 0\n0 0\n`,
            );
        },
    );
