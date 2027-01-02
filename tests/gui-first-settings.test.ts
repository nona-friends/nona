import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { StringDecoder } from "node:string_decoder";
import { firstSettingsReplay } from "./helpers/gui-desktop-replay.js";
import {
    guiWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiControlProbe } from "./helpers/gui-controls-native.js";
import { RuntimeBuilder, slot } from "../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { PropertyLayout as P } from "../src/runtime/object-layout.js";
import { CellTag } from "../src/runtime/environment-layout.js";
import { runNative } from "./helpers/native.js";
import { linkHost } from "./helpers/program.js";
import {
    countGuiAllocations,
    guiAllocationCounter,
} from "./helpers/gui-allocation-counter.js";

function ordinaryReplay(wrapper: string) {
    const rows: string[] = [],
        submitted: { packet: Uint32Array; bytes: Buffer }[] = [];
    const transactions: string[] = [],
        accessibility: string[][][] = [];
    const replay = firstSettingsReplay(wrapper);
    const context = {
        Buffer,
        StringDecoder,
        TextEncoder,
        TextDecoder,
        process: {
            execPath: "/home/runner/work/nona/nona/work/gui-probe-FIXED0/probe",
            pid: 42,
        },
        performance: { now: () => 0 },
        console: { log: (...args: unknown[]) => rows.push(args.join(" ")) },
        guiNative(p: Uint32Array) {
            for (const old of submitted)
                assert.deepEqual(
                    Buffer.from(old.packet.buffer),
                    old.bytes,
                    "old submitted packet changed",
                );
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = 1;
            }
            const header = Buffer.from(
                new Uint8Array(p.buffer, p.byteOffset, 640),
            );
            if (p[0] === 6) {
                // String reservations change the packet size and the location
                // of the trailer, but must preserve the peers and their text.
                header.writeUInt32LE(0, 44);
                header.writeUInt32LE(0, 52);
                const bytes = Buffer.from(new Uint8Array(p.buffer));
                const start = p[13]!,
                    count = p[14]!,
                    end = start + count * 64;
                assert.ok(count ? start >= 640 && end <= bytes.length : !start);
                const stringBytes = (offset: number) => {
                    assert.ok(offset >= end && offset < bytes.length);
                    const terminator = bytes.indexOf(0, offset);
                    assert.ok(terminator >= offset);
                    return bytes.toString("hex", offset, terminator);
                };
                accessibility.push(
                    Array.from({ length: count }, (_, i) => {
                        const at = start + i * 64;
                        const peer = Buffer.from(bytes.subarray(at, at + 64));
                        const text = stringBytes(peer.readUInt32LE(8)),
                            name = stringBytes(peer.readUInt32LE(12));
                        peer.fill(0, 8, 16);
                        return [peer.toString("hex"), text, name];
                    }),
                );
                submitted.push({
                    packet: p,
                    bytes,
                });
            }
            transactions.push(header.toString("hex"));
            return 0;
        },
    };
    runInNewContext(replay.source.replace(/^import .*;\r?\n/gm, ""), context);
    return {
        ...replay,
        transactions,
        accessibility,
        rows: rows.filter((s) => /^(receipt|result)/.test(s)),
    };
}

test("GUI exact 674-line first Settings and complete return cycle match independent ordinary construction byte for byte", () => {
    const current = ordinaryReplay(guiWrapper);
    // Force the original command interpreter on every transaction, with fresh
    // layout rules. It cannot copy retained spans or use the packet writer.
    const reference = ordinaryReplay(
        guiWrapper.replace(
            "    _renderCandidate(geometryOnly, fresh) {",
            `    _renderCandidate(geometryOnly, fresh) {
        fresh=true;
        const clear=e=>{state(e).layout=null;for(const c of state(e).children)clear(c);};
        if(this._root)clear(this._root);`,
        ) +
            `
editAccessibleScenePacket = ({packet, scene}) =>
    accessibleScenePacket(packet, scene.bounds, scene.textRecords, scene.structure);
`,
    );
    assert.deepEqual(
        current.transactions,
        reference.transactions,
        "native command order, count and transaction headers",
    );
    assert.deepEqual(
        current.accessibility,
        reference.accessibility,
        "accessible peers, geometry and UTF-8 strings",
    );
    assert.equal(current.rows.length, reference.rows.length);
    for (let i = 0; i < current.rows.length; i++) {
        const a = current.rows[i]!,
            b = reference.rows[i]!;
        let at = 0;
        while (at < a.length && a[at] === b[at]) at++;
        assert.equal(
            a === b,
            true,
            `receipt ${i} differs at ${at}: ${a.slice(Math.max(0, at - 40), at + 80)} / ${b.slice(Math.max(0, at - 40), at + 80)}`,
        );
    }
    assert.equal(current.observations, 161);
    assert.equal(current.callbacks, 26);
    assert.equal(
        current.rows.filter((s) => s.startsWith("receipt")).length,
        current.receipts,
    );
    assert.equal(
        current.rows.at(-1),
        "result 676 28 27 27 4 820 700 788 gateway🐈x 104 92 19",
    );
    // The complete numeric record bytes preserve -0, unused operands and exact
    // UTF-8 payloads; only owned string addresses are normalized per record.
    // Verify the four new scrollbar records and translated bounds, then
    // compare the remaining receipt to the original paint and UTF-8 digest.
    const retainedScroll = new Set([146, 148, 149, 150, 152, 153, 154]);
    const legacyRows = current.rows.map((row) => {
        const receipt = /^(receipt (\S+)) (\S+) (\S+) (.*)$/.exec(row);
        if (!receipt) return row.replace(" 104 92 19", " 104 88 19");
        const [, prefix, event, paint, bounds, rest] = receipt;
        const frames = JSON.parse(bounds!) as [number, number, number][];
        const records = JSON.parse(paint!) as [string, string[]][];
        const draws = records.filter(([hex]) => {
            const bytes = Buffer.from(hex, "hex");
            if (bytes.readUInt32LE(0) !== 4) return true;
            const color = [48, 56, 64, 72]
                .map((offset) => bytes.readDoubleLE(offset))
                .join(",");
            return color !== "0.32,0.38,0.46,1" && color !== "0.85,0.87,0.9,1";
        });
        const log = frames.find(([id]) => id === 12);
        assert.equal(records.length - draws.length, log ? 4 : 0, event!);
        if (retainedScroll.has(Number(event!.split(":")[0]))) {
            const logText = frames.find(([id]) => id === 11)!;
            const unscrolledY = log![2] + 8;
            assert.equal(logText[2], unscrolledY - 104, event!);
            logText[2] = unscrolledY;
        }
        return `${prefix} ${JSON.stringify(draws)} ${JSON.stringify(frames)} ${rest}`;
    });
    assert.equal(
        createHash("sha256").update(legacyRows.join("\n")).digest("hex"),
        "d4afab7daa265b8711c8fadcfc323cef5e557db075d57e75108a45325c582ada",
    );
});

test(
    "GUI native padding snapshots and appearance capabilities stay immutable",
    { skip: !canRunGuiProbe },
    () => {
        const source =
            guiWrapper +
            `
const btn = new Element("button", {padding: 8, appearance: {padding: [1,2,3,4]}});
const arrays = [new Element("row").properties.padding, btn.properties.padding, btn.properties.appearance.padding, capabilities.controlAppearanceStates, capabilities.controlAppearanceFields];
for (const a of arrays) {
    const value = a[0];
    try { a[0] = 999; } catch {}
    if (a[0] !== value || !Object.isFrozen(a)) throw Error("mutable GUI array");
}
console.log(arrays[0][0], arrays[1][0], arrays[2][0], arrays[3][0], arrays[4][0], Object.isFrozen(capabilities));
`;
        const r = runGuiProbe(guiControlProbe(source, false));
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim(), "0 8 1 normal background true");
    },
);

test("GUI first-visit leaf sizing rules preserve signed zero, constraints and detached invalidation", () => {
    const context: any = {
        TextEncoder,
        TextDecoder,
        performance: { now: () => 0 },
        guiNative: () => 0,
    };
    runInNewContext(
        guiWrapper +
            `
const values=[-0,0,1/3,137.25,1048577];let checks=0;
for(const kind of ['button','entry','toggle','text','image','drawing'])
 for(const padding of [0,-0,[0.1,0.2,0.3,0.4]])
  for(const min of [0,-0,7.125])
   for(const maximum of [1048576,137.25])
    for(const size of ['auto','fill',-0,31.125]){
     const props={padding,minWidth:min,minHeight:min,maxWidth:maximum,maxHeight:maximum,width:size,height:size};if(kind==='text')props.text='one\\ntwo\\n三';
     const e=new Element(kind,props),s=state(e),rules=[measureRule(s,[],0,3),measureRule(s,[],1,3)];
     const expected=values.map(space=>[extent(s,0,space),extent(s,1,space)]);
     e.update({width:'fill',height:'auto',padding:1.25,minWidth:2,maxWidth:199.25});
     for(let i=0;i<values.length;i++)for(let axis=0;axis<2;axis++){
      const rule=rules[axis],actual=typeof rule==='number'?rule:rule(values[i]);
      if(!Object.is(actual,expected[i][axis]))throw Error('sizing '+kind+' '+i+' '+axis);checks++;
     }
    }
globalThis.checks=checks;
`,
        context,
    );
    assert.equal(context.checks, 4320);
});

test("GUI private sizing equivalence does not invoke a replaced public comparator", () => {
    const replay = ordinaryReplay(
        guiWrapper +
            "\nObject.is=()=>{throw Error('public comparator entered');};",
    );
    assert.equal(
        replay.rows.at(-1),
        "result 676 28 27 27 4 820 700 788 gateway🐈x 104 92 19",
    );
});

test(
    "GUI exact ordinary compiled cycle preserves every independent scene and control receipt",
    { skip: !canRunGuiProbe },
    () => {
        const expected = ordinaryReplay(guiWrapper);
        const program = guiControlProbe(expected.source, false, {
            fixedClock: true,
        });
        // Full byte receipts exceed spawnSync's pipe buffer. Redirect output,
        // without dropping receipts or changing the executed application cycle.
        const result = runNative(linkHost(program), 60000, true);
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr.toString());
        const actual = result.stdout
            .toString()
            .split("\n")
            .filter((s) => /^(receipt|result)/.test(s));
        assert.deepEqual(actual, expected.rows);
    },
);

test(
    "GUI exact first Settings reduces first-visit construction without moving allocations into cold open",
    { skip: !canRunGuiProbe },
    (t) => {
        const source = firstSettingsReplay()
            .source.replace(
                "function receipt(name){",
                "function receipt(name){return;",
            )
            .replace(
                "let sequence = 0,",
                "const cold=globalThis.guiControlStat(96);let sequence = 0,",
            )
            .replace(
                "receipt('initialization');",
                "console.log('construction','open',globalThis.guiControlStat(96)-cold);console.log('construction','startup',globalThis.guiControlStat(96));receipt('initialization');",
            )
            .replace(
                "globalThis.firstSettings=true;deliverEvent({session:window._session,code:12,value:1});globalThis.firstSettings=false;",
                "const first=globalThis.guiControlStat(96);globalThis.firstSettings=true;deliverEvent({session:window._session,code:12,value:1});globalThis.firstSettings=false;console.log('construction','settings',globalThis.guiControlStat(96)-first);",
            );
        const program = guiControlProbe(source, false, { fixedClock: true });
        countGuiAllocations(program);
        program.fragments
            .find((f) => f.name === "gui.controlStat.code")!
            .fixups.find((f) => f.target === "rt.gcEpoch")!.target =
            guiAllocationCounter;
        const result = runGuiProbe(program);
        assert.equal(result.error, undefined);
        assert.equal(
            result.status,
            0,
            result.stderr + result.stdout.slice(-1000),
        );
        const costs = Object.fromEntries(
            [...result.stdout.matchAll(/^construction (\w+) (\d+)$/gm)].map(
                (m) => [m[1], Number(m[2])],
            ),
        );
        t.diagnostic(JSON.stringify(costs));
        assert.equal(Object.keys(costs).length, 3);
        assert.ok(costs.open! <= 2396, "no extra cold construction");
        assert.ok(
            costs.startup! <= 9965,
            "include module and runtime initialization",
        );
        assert.ok(
            costs.settings! <= 450,
            "reduce the actual first subtree replacement",
        );
        assert.match(
            result.stdout,
            /^result 676 28 27 27 4 820 700 788 gateway🐈x 104 92 19$/m,
        );
    },
);

// Keep the pre-repair collector as an independent mark oracle in this probe.
// It discovers every successor through the general interior-pointer lookup.
function originalPropertyTrace(b: RuntimeBuilder) {
    for (const name of ["rt.gcTraceProperty", "rt.gcTracePropertyChain"]) {
        b.bundle.fragments = b.bundle.fragments.filter((f) => f.name !== name);
        b.bundle.functions = b.bundle.functions.filter((f) => f.begin !== name);
        b.fn(name, 56, (a) => {
            a.store(slot(40), "rcx");
            for (const offset of [P.next, P.key]) {
                a.load("rcx", slot(40));
                a.load("rcx", { base: "rcx", disp: offset });
                a.call("rt.gcMarkPointer");
            }
            for (const offset of [P.value, P.getter, P.setter]) {
                const skip = a.unique("skip"),
                    mark = a.unique("mark");
                a.load("rcx", slot(40));
                a.load("rax", { base: "rcx", disp: offset });
                a.cmp("rax", CellTag);
                a.jcc("e", mark);
                a.sub("rax", 4);
                a.cmp("rax", 3);
                a.jcc("a", skip);
                a.label(mark);
                a.load("rcx", { base: "rcx", disp: offset + 8 });
                a.call("rt.gcMarkPointer");
                a.label(skip);
            }
        });
    }
    b.bundle.fragments = b.bundle.fragments.filter(
        (f) => f.name !== "rt.gcMarkProperty",
    );
    b.bundle.functions = b.bundle.functions.filter(
        (f) => f.begin !== "rt.gcMarkProperty",
    );
    b.fn("rt.gcMarkProperty", 40, (a) => a.call("rt.gcMarkPointer"));
}

test(
    "GUI first Settings marks the same live data with substantially fewer general block lookups",
    { skip: !canRunGuiProbe },
    (t) => {
        const wrapper = guiWrapper.replace(
            "        const prepared =",
            "        if(globalThis.firstSettings)globalThis.guiMarkSnapshot();\n        const prepared =",
        );
        const source =
            firstSettingsReplay(wrapper).source.replace(
                "function receipt(name){",
                "function receipt(name){if(!['initialization','156:resize','161:shortcut','return','status','stdout'].includes(name))return;",
            ) +
            "console.log('mark',globalThis.guiMarkStat(0),globalThis.guiMarkStat(1),globalThis.guiMarkStat(2),globalThis.guiMarkStat(3));";
        const program = guiControlProbe(source, false, { fixedClock: true });
        // Node's Buffer prelude retains a Blob URL prefix. Its random hex
        // suffix can place that one string in different allocator size classes
        // in the two child processes even when the collectors mark the same graph.
        const seed = program.fragments.find(
            (fragment) => fragment.name === "rt.Math.random.state",
        );
        assert.ok(seed, "the Buffer prelude initializes Math.random");
        const seedBytes = seed.bytes.slice();
        seedBytes[0] = 3;
        program.fragments = program.fragments.map((fragment) =>
            fragment === seed ? { ...fragment, bytes: seedBytes } : fragment,
        );
        const b = new RuntimeBuilder();
        b.bundle = program;
        b.data("gui.mark.lookups", new Uint8Array(8), ".data");
        b.data("gui.mark.stats", new Uint8Array(32), ".data");
        // Count general pointer resolution without touching its inputs/result.
        for (const fragment of program.fragments)
            for (const fixup of fragment.fixups)
                if (fixup.target === "rt.blockOf")
                    fixup.target = "gui.mark.blockOf";
        b.fn("gui.mark.blockOf", 40, (a) => {
            a.incrementMemory({ rip: "gui.mark.lookups" });
            a.call("rt.blockOf");
        });
        prependFunctionBuiltin(
            b,
            "gui.mark.snapshot",
            "guiMarkSnapshot",
            0,
            "rt.globalObject",
        );
        b.fn("gui.mark.snapshot.code", 72, (a) => {
            a.store(slot(40), "rcx");
            a.load("rax", { rip: "rt.gcEpoch" });
            a.store(slot(48), "rax");
            a.mov("rax", 0);
            a.store({ rip: "gui.mark.lookups" }, "rax");
            a.call("rt.collect");
            for (const [i, name] of [
                "gui.mark.lookups",
                "rt.markedBlocks",
                "rt.markedBytes",
                "rt.gcEpoch",
            ].entries()) {
                a.load("rax", { rip: name });
                if (i === 3) a.subMemory("rax", slot(48));
                a.store({ rip: "gui.mark.stats", addend: i * 8 }, "rax");
            }
            a.load("rcx", slot(40));
            a.mov("rax", 0);
            a.store({ base: "rcx" }, "rax");
        });
        prependFunctionBuiltin(
            b,
            "gui.mark.stat",
            "guiMarkStat",
            1,
            "rt.globalObject",
        );
        b.fn("gui.mark.stat.code", 8, (a) => {
            a.movsd("xmm0", { base: "r8", disp: 8 });
            a.cvttsd2si("rax", "xmm0");
            a.shl("rax", 3);
            a.lea("r10", { rip: "gui.mark.stats" });
            a.add("r10", "rax");
            a.load("rax", { base: "r10" });
            a.cvtsi2sd("xmm0", "rax");
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
            a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        });
        const current = runGuiProbe(program);
        originalPropertyTrace(b);
        const reference = runGuiProbe(program);
        for (const result of [current, reference]) {
            assert.equal(result.error, undefined);
            assert.equal(result.status, 0, result.stderr + result.stdout);
        }
        const stats = (s: string) => {
            const match = s.match(/^mark (\d+) (\d+) (\d+) (\d+)$/m);
            assert.ok(match, s.slice(-300));
            return match.slice(1).map(Number);
        };
        const actual = stats(current.stdout),
            old = stats(reference.stdout);
        assert.deepEqual(
            current.stdout
                .split("\n")
                .filter((s) => /^(receipt|result)/.test(s))
                .map((s) => createHash("sha256").update(s).digest("hex")),
            reference.stdout
                .split("\n")
                .filter((s) => /^(receipt|result)/.test(s))
                .map((s) => createHash("sha256").update(s).digest("hex")),
        );
        assert.deepEqual(
            actual.slice(1),
            old.slice(1),
            "same marked blocks, bytes and one collection",
        );
        assert.equal(actual[3], 1);
        t.diagnostic(JSON.stringify({ actual, old }));
        assert.ok(
            actual[0]! < old[0]! * 0.75,
            "property successors must avoid repeated general pointer lookup",
        );
    },
);
