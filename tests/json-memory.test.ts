import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost, runModulesOnHost } from "./helpers/host.js";
import {
    memoryDiagnosticFields as fields,
    jsonParseDiagnosticFields as parserFields,
} from "../src/runtime/memory-diagnostics.js";
import { runOracle } from "./helpers/oracle.js";
import {
    configureDiagnostics,
    diagnostics,
    jsonBufferStrategies,
    jsonRollbackSource,
    withJsonBuffers,
} from "./helpers/json-buffers.js";

// Only the two x64 diagnostic targets expose private allocation counters.
// Portable hosts still exercise the same serializers and exception paths.
const diagnosticTest = diagnostics ? test : test.skip;

diagnosticTest(
    "iterative JSON frames survive GC and release overflow storage on every exit",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        const index = (name: (typeof fields)[number]) =>
            fields.indexOf(name) * 2;
        const source = `
        ${jsonRollbackSource}
        const snap = globalThis.__nonaMemoryDiagnostic;
        const words = new Uint32Array(${fields.length * 2});
        function at(i) { return words[i] + words[i+1]*4294967296; }
        function reset() { if (snap) snap(words,1); }
        function check(frames, growths, fallbacks) {
            if (!snap) return;
            snap(words,0);
            if (at(${index("jsonFrames")}) !== frames ||
                at(${index("jsonStackGrowths")}) !== growths ||
                at(${index("jsonFallbacks")}) !== fallbacks)
                throw new Error('unexpected traversal counts: ' + at(${index("jsonFrames")}) + ',' +
                    at(${index("jsonStackGrowths")}) + ',' + at(${index("jsonFallbacks")}));
            if (at(${index("jsonStackCurrent")}) || at(${index("builderCurrent")}))
                throw new Error('retained JSON storage');
        }
        function encode(value, frames, growths, fallbacks) {
            reset();
            let result;
            try { result = JSON.stringify(value); }
            catch (e) { result = e === stop ? 'stop' : e.name; }
            check(frames, growths, fallbacks);
            console.log(result);
        }
        const stop = new Error('stop');
        encode([[[[1]]]], 4, 0, 0);
        encode([[[[[1]]]]], 5, 1, 0);
        encode(rollbackValue(2036), 2, 0, 0);
        encode(undefined, 0, 0, 0);
        const child = {x:1};
        const row = {left:child, right:child, late:undefined, tail:42};
        const tree = [[[[[row]]]]];
        encode(tree, 8, 1, 0);
        row.late = tree;
        encode(tree, 8, 1, 0);
        row.late = 1n;
        encode(tree, 8, 1, 1);
        row.late = {toJSON(k) {
            if (snap) {
                snap(words,0);
                if (!at(${index("jsonStackCurrent")}) || !at(${index("builderCurrent")}) ||
                    at(${index("jsonFrames")}) !== 8 || at(${index("jsonFallbacks")}) !== 1)
                    throw new Error('expected suspended traversal');
            }
            console.log(k);
            throw stop;
        }};
        encode(tree, 8, 1, 1);
        row.late = {toJSON(){return undefined}};
        encode(tree, 8, 1, 1);
        row.late = 7;
        encode(tree, 8, 1, 0);
        // Drop the only edge from the input to the active branch. Its
        // remaining members must still be traced through overflow frames.
        const hook = {toJSON() {
            detached[0] = null;
            if (snap) snap(words,3);
            return 'ok';
        }};
        const detached = [[[[[{inner:{hook}, after:{s:'alive'.repeat(3)}}]]]]];
        encode(detached, 8, 1, 1);
    `;
        try {
            const expected = runOracle(source).stdout;
            const requireSnapshot =
                "if (!globalThis.__nonaMemoryDiagnostic) throw new Error('missing diagnostics');";
            for (const growth of ["contiguous", "segmented"])
                withJsonBuffers(growth, "adaptive", () => {
                    const run = runOnHost(requireSnapshot + source, {
                        gcStress: true,
                    });
                    assert.equal(run.status, 0, run.stderr);
                    assert.equal(run.stdout, expected);
                });
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

diagnosticTest(
    "JSON buffer selectors produce independent runtime cache entries and measured savings",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        const rows: number[][] = [];
        const index = (name: (typeof fields)[number]) =>
            fields.indexOf(name) * 2;
        try {
            for (const [growth, reservation] of jsonBufferStrategies)
                withJsonBuffers(growth, reservation, () => {
                    const run = runOnHost(
                        `
                    const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
                    const value={s:'a'.repeat(10000)};
                    snap(out,1);const text=JSON.stringify(value);snap(out,0);
                    console.log(text.length,out[${index("builderOldNewPeak")}],out[${index("builderCopied")}],out[${index("builderCurrent")}],out[${index("finalCopied")}]);
                `,
                        { gcStress: false },
                    );
                    assert.equal(run.status, 0, run.stderr);
                    rows.push(run.stdout.trim().split(" ").map(Number));
                });
            for (const row of rows) {
                assert.equal(row[0], 10008);
                assert.equal(row[3], 0);
                assert.equal(row[4], 20016);
            }
            assert.ok(
                rows[0]![1]! > rows[1]![1]! * 2,
                "adaptive reservation reduces contiguous capacity",
            );
            assert.ok(
                rows[2]![1]! > rows[3]![1]! * 2,
                "reservation savings are independent of segmentation",
            );
            assert.ok(rows[0]![2]! > 0 && rows[1]![2]! > 0);
            assert.equal(rows[2]![2], 0);
            assert.equal(rows[3]![2], 0);
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON native storage ${growth}/${reservation} is released after repeated exceptions`, () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            withJsonBuffers(growth, reservation, () => {
                const run = runOnHost(
                    `
                    const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
                    if (!!snap !== ${diagnostics}) throw new Error("unexpected diagnostic availability");
                    const x={a:'x'.repeat(5000),b:1};
                    let failures=0;
                    for(let i=0;i<8;i++){
                        try{JSON.stringify(x,(k,v)=>{if(k==='b')throw 1;return v})}catch(e){failures++}
                        x.b=x;try{JSON.stringify(x)}catch(e){failures++}
                        x.b=1n;try{JSON.stringify(x)}catch(e){failures++}
                        x.b=1;
                        if (!snap) continue;
                        snap(out,0);
                        if(out[${fields.indexOf("builderCurrent") * 2}]!==0 || out[${fields.indexOf("builderCurrent") * 2 + 1}]!==0)throw new Error('native builder leak');
                    }
                    if(failures!==24)throw new Error('expected all three exceptions in every round');
                    const q={head:'x'.repeat(2000)};q['k'.repeat(12000)]=undefined;
                    Object.defineProperty(q,'tail',{enumerable:true,get(){
                        if (!snap) return 1;
                        snap(out,0);
                        ${growth === "segmented" ? `if(out[${fields.indexOf("builderCurrent") * 2}]>65536)throw new Error('rollback retained discarded segments');` : ""}
                        return 1;
                    }});
                    JSON.stringify(q);
                    console.log(JSON.stringify(x).length);
                `,
                    { gcStress: true },
                );
                assert.equal(run.status, 0, run.stderr);
                assert.equal(run.stdout, "5014\n");
            });
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    });

diagnosticTest(
    "JSON.parse keeps shape keys but invalidates cache probes across a forced collection",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            const input = String.raw`[{"a":1,"b":2},{"a":3,"b":4},{"a":5,"b":6,"a":7,"\u0062":8}]`;
            const source = `
            const snap = globalThis.__nonaMemoryDiagnostic;
            const out = new Uint32Array(${fields.length * 2});
            const text = ${JSON.stringify(input)};
            for (const force of [false, true, false]) {
                if (snap) {
                    snap(out, 1);
                    if (force) snap(out, 5);
                }
                const rows = JSON.parse(text);
                if (snap) {
                    snap(out, 4);
                    console.log("counts", ${parserFields.map((_, i) => `out[${2 * i}]`).join(",")});
                }
                console.log(JSON.stringify(rows), Object.keys(rows[2]).join("|"));
            }
        `;
            const run = runOnHost(source, { gcStress: false });
            assert.equal(run.status, 0, run.stderr);
            const counts: Record<string, number>[] = [];
            const output = run.stdout.replace(
                /^counts (.*)\n/gm,
                (_, row: string) => {
                    const values = row.split(" ").map(Number);
                    counts.push(
                        Object.fromEntries(
                            parserFields.map((key, i) => [key, values[i]!]),
                        ),
                    );
                    return "";
                },
            );
            assert.equal(output, runOracle(source).stdout);
            // Two matched rows, then the duplicate goes through the cache
            // and the escaped key goes directly to the decoder.
            const normal = {
                keyCacheHits: 1,
                keyCacheMisses: 2,
                keyCacheBypasses: 1,
                sequencePredictions: 2,
                sequenceMatchedKeys: 4,
                sequenceMismatches: 1,
                ordinaryShapeTransitions: 2,
                reusedShapeTransitions: 4,
                forcedCollections: 0,
            };
            assert.deepEqual(counts, [
                normal,
                {
                    ...normal,
                    keyCacheHits: 0,
                    keyCacheMisses: 3,
                    forcedCollections: 1,
                },
                normal,
            ]);
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);
diagnosticTest(
    "JSON.parse learns only complete eligible layouts and stops at the first mismatch",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            const wide = (n: number) =>
                JSON.stringify(
                    Object.fromEntries(
                        Array.from({ length: n }, (_, i) => ["p" + i, i]),
                    ),
                );
            const inputs = [
                '[{"a":1,"a":2},{"a":3}]',
                '[{"a":1,"__proto__":2},{"a":3,"__proto__":4}]',
                `[${wide(17)},${wide(17)}]`,
                `[${wide(16)},${wide(16)}]`,
                '[{"a":1,"b":2,"c":3},{"a":4,"bb":5,"c":6}]',
                '[{"a":1,"b":2,"c":3},{"a":4,"b":5}]',
                String.raw`[{"a":1,"b":2,"c":3},{"a":4,"\u0062":5,"c":6}]`,
                '[{"a":{"k":1},"b":2},{"a":{"k":3},"b":4}]',
                '[{"a":1},{"b":2},{"a":3},{"b":4}]',
                JSON.stringify([
                    ...Array.from({ length: 19 }, (_, i) => ({
                        ["k" + 2 * (i % 4)]: i,
                    })),
                    ...Array.from({ length: 4 }, () => ({ k8: 1 })),
                ]),
            ];
            const source = `
            const snap = globalThis.__nonaMemoryDiagnostic;
            const out = new Uint32Array(${fields.length * 2});
            for (const text of ${JSON.stringify(inputs)}) {
                snap(out, 1);
                JSON.parse(text);
                snap(out, 4);
                console.log(out[${parserFields.indexOf("sequencePredictions") * 2}],
                    out[${parserFields.indexOf("reusedShapeTransitions") * 2}],
                    out[${parserFields.indexOf("sequenceMismatches") * 2}]);
            }
        `;
            const run = runOnHost(source, { gcStress: false });
            assert.equal(run.status, 0, run.stderr);
            assert.deepEqual(run.stdout.trim().split("\n"), [
                "0 0 0",
                "0 0 0",
                "0 0 0",
                "1 16 0",
                "1 1 1",
                "1 2 1",
                "1 1 1",
                "2 3 0",
                "2 2 0",
                "5 3 2",
            ]);
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);
test("JSON memory diagnostics are absent from ordinary builds", () => {
    const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
    delete process.env.NONA_MEMORY_DIAGNOSTICS;
    try {
        const run = runOnHost(
            "console.log(typeof globalThis.__nonaMemoryDiagnostic)",
            { gcStress: false },
        );
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, "undefined\n");
    } finally {
        if (previous === undefined) delete process.env.NONA_MEMORY_DIAGNOSTICS;
        else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
    }
});

diagnosticTest(
    "JSON memory snapshots respect the destination view bounds",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            const words = fields.length * 2;
            const run = runOnHost(
                `
            const storage = new Uint32Array(${words + 2}).fill(0xffffffff);
            const out = storage.subarray(1, ${words + 1});
            const snap = globalThis.__nonaMemoryDiagnostic;
            snap(out, 0);
            let tooSmall = false;
            try { snap(out.subarray(1), 0); }
            catch (error) { tooSmall = error instanceof RangeError; }
            console.log(storage[0], storage[${words + 1}], out[0] !== 0xffffffff, tooSmall);
            `,
                { gcStress: false },
            );
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout.trim(), "4294967295 4294967295 true true");
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

for (const growth of ["contiguous", "segmented"] as const)
    test(`large pretty arrays preserve Unicode and release ${growth} storage on throw`, () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        const storageField = fields.indexOf("builderCurrent") * 2;
        const copiedField = fields.indexOf("finalCopied") * 2;
        const overlapField = fields.indexOf("builderFinalOverlapPeak") * 2;
        const source = `
        const array = [];
        array.length = 4096;
            array[0] = "é".repeat(4600);
        array[1] = { value: 'a"b' };
        const snap = globalThis.__nonaMemoryDiagnostic;
        const words = new Uint32Array(${fields.length * 2});
        const stop = new Error("stop");
        let caught = false;
        try {
            JSON.stringify(array, (key, value) => {
                if (key === "1") {
                    if (snap) {
                        snap(words, 0);
                        if (words[${storageField}] <= 4096) throw new Error("expected live builder storage");
                            ${growth === "contiguous" ? `if (words[${storageField}] > 8192) throw new Error("expected one byte per Latin-1 code unit");` : ""}
                    }
                    throw stop;
                }
                return value;
            }, 2);
        } catch (error) {
            if (error !== stop) throw error;
            caught = true;
        }
        if (!caught) throw new Error("expected the replacer to throw");
        if (snap) {
            snap(words, 0);
            if (words[${storageField}] !== 0) throw new Error("byte builder storage survived the throw");
            snap(words, 1);
        }
            const latin1 = JSON.stringify(array, null, 2);
        if (snap) {
            snap(words, 0);
                if (words[${copiedField}] !== latin1.length * 2) throw new Error("expected one final string");
                ${growth === "contiguous" ? `if (words[${overlapField}] - words[${copiedField}] >= latin1.length * 2) throw new Error("expected a Latin-1 source buffer at finalization");` : ""}
        }
            array[4094] = "漢😀\\ud800";
            array[4095] = "\\ufeff";
            const promoted = JSON.stringify(array, null, 2);
            array[2] = { "漢": undefined, value: "kept" };
            const numeric = JSON.stringify(array, null, 2);
        const unusual = JSON.stringify(array, null, "\\ud800");
            console.log(JSON.stringify([latin1, promoted, numeric, unusual]));
    `;
        try {
            withJsonBuffers(growth, "adaptive", () => {
                const run = runOnHost(source, { gcStress: true });
                assert.equal(run.status, 0, run.stderr);
                assert.equal(run.stdout, runOracle(source).stdout);
            });
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    });

test("large JSON.parse inputs can be reclaimed at the next safepoint", () => {
    const run = runOnHost(
        `
        const value = JSON.parse("[" + " ".repeat(4 * 1024 * 1024) + "42]");
        let heapUsed;
        for (let i = 0; i < 2; i++) heapUsed = process.memoryUsage().heapUsed;
        console.log(value[0], heapUsed < 8 * 1024 * 1024);
        `,
        { gcStress: false },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "42 true\n");
});

test("large JSON inputs preserve short string values across cache collisions", () => {
    const source = String.raw`
        const rows = '{"key":"Aa","Aa":"BB","BB":"Aa","eight":"12345678","nine":"123456789","escape":"a\\u00e9","slash":"a\\/b","wide":"日本"}';
        const text = "[" + rows + ("," + rows).repeat(23) + "]" + " ".repeat(4 * 1024 * 1024);
        const values = JSON.parse(text, (key, value) => key === "BB" ? value + "!" : value);
        console.log(values.length, JSON.stringify(values[0]), JSON.stringify(values[23]));
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("JSON preserves Unicode, numeric edges, replacers, revivers, indentation and errors", () => {
    const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
    configureDiagnostics();
    const source = `
        const data = {unicode:"é😀\\ud800", escape:'"\\\\\\n\\t', numbers:[-0,1e-300,1e30,NaN,Infinity,null]};
        const text = JSON.stringify(data, function(k,v){return k==='escape'?v+'!':v}, '→ ');
        console.log(text);
        console.log(JSON.stringify(JSON.parse(JSON.stringify(data), function(k,v){return k==='unicode'?v+'!':v})));
        console.log(JSON.stringify(data, ['unicode','numbers'], 2));
        for (const kind of ['cycle','bigint','replacer','reviver','syntax']) {
            try {
                if(kind==='cycle'){const x={};x.x=x;JSON.stringify(x)}
                if(kind==='bigint')JSON.stringify({x:1n});
                if(kind==='replacer')JSON.stringify(data,function(){throw new RangeError('user')});
                if(kind==='reviver')JSON.parse('[1]',function(){throw new RangeError('user')});
                if(kind==='syntax')JSON.parse('{"bad":}');
            } catch(e){console.log(kind,e.name)}
        }
    `;
    try {
        const run = runOnHost(source, { gcStress: true });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, runOracle(source).stdout);
    } finally {
        if (previous === undefined) delete process.env.NONA_MEMORY_DIAGNOSTICS;
        else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
    }
});

diagnosticTest(
    "JSON memory census restores GC marks, deduplicates sharing and records synchronous overlap",
    () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        const index = (name: (typeof fields)[number]) =>
            fields.indexOf(name) * 2;
        try {
            const run = runOnHost(
                `
            const out = new Uint32Array(${fields.length * 2});
            const snap = globalThis.__nonaMemoryDiagnostic;
            function at(i) { return out[i] + out[i+1]*4294967296; }
            let child = {name: "x".repeat(2000), numbers: [1, -0, 1e30]};
            let graph = [child, child]; graph.push(graph);
            snap(out, 2, graph);
            const first = at(${index("graphManaged")});
            snap(out, 2, graph);
            console.log(first > 0, first === at(${index("graphManaged")}), at(${index("graphStrings")}) > 4000);
            const single = [child];
            snap(out, 2, single);
            console.log(first === at(${index("graphManaged")}));
            snap(out, 1);
            const text = JSON.stringify(child, null, 2);
            snap(out, 0);
            console.log(at(${index("builderGrowths")}) > 0, at(${index("builderCopied")}) > 0,
                at(${index("builderFinalOverlapPeak")}) >= text.length*2,
                at(${index("builderCurrent")}) === 0, at(${index("accountedPeak")}) > 0);
            snap(out, 3);
            console.log(at(${index("unreachableRequested")}) < 10000000,
                at(${index("nativePrefixBytes")}) < at(${index("nativeRequested")}));
            snap(out, 2, graph);
            console.log(first === at(${index("graphManaged")}), graph[0] === graph[1], graph[2] === graph,
                JSON.parse(text).name.length === 2000);
        `,
                { gcStress: true },
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(
                run.stdout,
                "true true true\ntrue\ntrue true true true true\ntrue true\ntrue true true true\n",
            );
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

for (const [growth, reservation] of jsonBufferStrategies)
    diagnosticTest(
        `JSON direct floating-point allocation counts ${growth}/${reservation}`,
        () => {
            const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
            configureDiagnostics();
            try {
                withJsonBuffers(growth, reservation, () => {
                    const allocated = fields.indexOf("managedAllocations") * 2;
                    const current = fields.indexOf("builderCurrent") * 2;
                    const source = `
                    import {stringifyToBuffer} from 'nona:json';
                    const snap=globalThis.__nonaMemoryDiagnostic;
                    const out=new Uint32Array(${fields.length * 2});
                    for(const serialize of [JSON.stringify,stringifyToBuffer]){
                    const counts=[];
                    for(const size of [8,800]){
                        const values=[];
                        for(let i=0;i<size;i++)values.push(i%2?1.2345678901234567:-5e-324);
                        snap(out,1);
                        const text=serialize(values);
                        snap(out,0);
                        counts.push(out[${allocated}]);
                        if(out[${current}]!==0)throw new Error('builder leak');
                        if(text.length<10)throw new Error('missing output');
                    }
                    console.log(counts[0],counts[1]);
                    }
                `;
                    const { native: result } = runModulesOnHost(
                        { "main.mjs": source },
                        "main.mjs",
                        { gcStress: false, oracleSource: "" },
                    );
                    assert.equal(result.status, 0, result.stderr);
                    const rows = result.stdout.trim().split("\n");
                    assert.equal(rows.length, 2);
                    for (const row of rows) {
                        const counts = row.split(" ").map(Number);
                        assert.equal(counts.length, 2);
                        assert.ok(
                            counts[0]! > 0,
                            "counts include the managed result",
                        );
                        assert.equal(
                            counts[1],
                            counts[0],
                            "no managed allocation per number",
                        );
                    }
                });
            } finally {
                if (previous === undefined)
                    delete process.env.NONA_MEMORY_DIAGNOSTICS;
                else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
            }
        },
    );
