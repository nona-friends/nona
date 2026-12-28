import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost, runModulesOnHost } from "./helpers/host.js";
import { memoryDiagnosticFields as fields } from "../src/runtime/memory-diagnostics.js";
import { runOracle } from "./helpers/oracle.js";
import {
    jsonBufferStrategies,
    withJsonBuffers,
} from "./helpers/json-buffers.js";
import { requireHostTarget } from "../src/target.js";

// Only the two x64 diagnostic targets expose private allocation counters.
// Portable hosts still exercise the same serializers and exception paths.
const target = requireHostTarget();
const diagnostics = target === "win32-x64" || target === "linux-x64";
const diagnosticTest = diagnostics ? test : test.skip;
function configureDiagnostics(): void {
    if (diagnostics) process.env.NONA_MEMORY_DIAGNOSTICS = "1";
    else delete process.env.NONA_MEMORY_DIAGNOSTICS;
}

diagnosticTest(
    "JSON key plans reuse metadata within bounded invocation storage",
    () => {
        const names: readonly string[] = fields;
        const field = (name: string) => {
            assert.ok(names.includes(name), `missing ${name} diagnostic`);
            return names.indexOf(name) * 2;
        };
        const builds = field("jsonPlanBuilds"),
            hits = field("jsonPlanHits");
        const current = field("jsonPlanCurrent"),
            peak = field("jsonPlanPeak");
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            const source = `
        const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
        const rows=[];
        for(let i=0;i<12;i++)rows.push({first:i,middle:undefined,last:i});
        snap(out,1);
        JSON.stringify(rows);
        snap(out,0);
        console.log(out[${builds}]===1,out[${hits}]===11,out[${current}]===0,out[${peak}]>0&&out[${peak}]<=65536);
        `;
            const run = runOnHost(source, { gcStress: true });
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout, "true true true true\n");
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

diagnosticTest(
    "JSON key plan cleanup shares accounting across realms on throw",
    () => {
        const counter = (name: (typeof fields)[number]) => {
            const i = fields.indexOf(name) * 2;
            assert.ok(i >= 0);
            return `(out[${i}] + out[${i + 1}] * 4294967296)`;
        };
        const plan = counter("jsonPlanCurrent");
        const retained = counter("jsonPlanRetainedCurrent");
        const builder = counter("builderCurrent");
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        configureDiagnostics();
        try {
            const source = `
                const other = __nonaCreateRealm();
                const out = new Uint32Array(${fields.length * 2});
                const snap = globalThis.__nonaMemoryDiagnostic;
                const rows = [];
                for (let i = 0; i < 12; i++) rows.push({a:i,b:"str"+i});
                const marker = { toJSON() {
                    snap(out, 0);
                    console.log(${plan} > 0, ${retained} > 0, ${builder} > 0);
                    throw 42;
                }};
                function released() {
                    snap(out, 0);
                    console.log(${plan}, ${retained}, ${builder});
                }
                snap(out, 1);
                try { other.JSON.stringify([rows, marker]); }
                catch (e) { console.log("caught", e); }
                released();
                console.log(other.JSON.stringify(rows) === JSON.stringify(rows));
                released();
            `;
            for (const gcStress of [false, true]) {
                const run = runOnHost(source, { gcStress, realms: 1 });
                assert.equal(run.status, 0, run.stderr);
                assert.equal(
                    run.stdout,
                    "true true true\ncaught 42\n0 0 0\ntrue\n0 0 0\n",
                );
            }
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    },
);

for (const [growth, reservation] of jsonBufferStrategies)
    diagnosticTest(
        `JSON key plan bounds and cleanup ${growth}/${reservation} survive GC and reentry`,
        () => {
            const names: readonly string[] = fields;
            const field = (name: string) => names.indexOf(name) * 2;
            const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
            configureDiagnostics();
            try {
                withJsonBuffers(growth, reservation, () => {
                    const source = `
                const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
                function released(){snap(out,0);if(out[${field("jsonPlanCurrent")}]!==0||out[${field("builderCurrent")}]!==0)throw new Error('JSON storage leak')}
                const unique=[];
                for(let i=0;i<40;i++){const o={};o['unique'+i]=i;unique.push(o)}
                snap(out,1);JSON.stringify(unique);snap(out,0);
                console.log(out[${field("jsonPlanBuilds")}]===4,out[${field("jsonPlanPeak")}]<=65536);
                released();
                const large=[];
                for(let i=0;i<12;i++){const o={};o['x'.repeat(16000)+i]=i;large.push(o)}
                snap(out,1);JSON.stringify(large);snap(out,0);
                console.log(out[${field("jsonPlanBuilds")}]===2,out[${field("jsonPlanPeak")}]<=65536);
                released();
                const item={first:1,middle:2,last:3};
                const probe={collect:{toJSON(){snap(out,3);return 1}}};
                console.log(JSON.stringify([item,probe,item])==='[{"first":1,"middle":2,"last":3},{"collect":1},{"first":1,"middle":2,"last":3}]');
                released();
                const stop=new Error('stop');
                const throwing={first:1,middle:{toJSON(){throw stop}},last:3};
                const reentrant={first:{toJSON(){
                    try{JSON.stringify([throwing,throwing])}catch(e){if(e!==stop)throw e}
                    snap(out,0);if(out[${field("jsonPlanCurrent")}]===0)throw new Error('outer plan disposed');
                    return 7;
                }},middle:2,last:3};
                console.log(JSON.stringify([reentrant,reentrant]));released();
                for(let i=0;i<3;i++){
                    try{JSON.stringify([throwing,throwing])}catch(e){if(e!==stop)throw e}
                    released();
                    const cycle={first:1,middle:2,last:3};cycle.middle=cycle;
                    try{JSON.stringify(cycle)}catch(e){}released();
                    JSON.stringify(undefined);released();
                }
                // The cache remains UTF-16 while a contiguous pretty builder
                // starts in Latin-1 and then promotes on a cached wide key.
                const pretty=[];pretty.length=4096;
                pretty[0]={é:1};pretty[1]={é:2};pretty[2]={中:3};pretty[3]={中:4};
                const text=JSON.stringify(pretty,null,1);
                console.log(text.startsWith('[\\n {\\n  "é": 1'),text.includes('"中": 4'));
                released();
                `;
                    const run = runOnHost(source, { gcStress: true });
                    assert.equal(run.status, 0, run.stderr);
                    assert.equal(
                        run.stdout,
                        'true true\ntrue true\ntrue\n[{"first":7,"middle":2,"last":3},{"first":7,"middle":2,"last":3}]\ntrue true\n',
                    );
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
