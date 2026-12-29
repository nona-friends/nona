import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, compileToIR } from "../src/compiler.js";
import { readFileSync } from "node:fs";
import {
    LoopAnalysis,
    naturalLoops,
    versionTypedLoops,
} from "../src/ir/typed-loops.js";
import { annotateRepresentations } from "../src/ir/representations.js";
import { runTypedBoundsFixture } from "./helpers/typed-loop-bounds.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import {
    affineRows,
    capturedCounter,
    flatTypedLoop,
    nestedMatrix,
} from "./helpers/numeric-loop-fixtures.js";

// Counted typed array loops are versioned (src/ir/typed-loops.ts, #240): a
// guard on entry selects a copy whose element accesses have no receiver and
// bounds tests, or the original loop.

function expectOracle(source: string, gcStress = true): void {
    const native = runOnHost(source, { gcStress });
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, runOracle(source).stdout);
}

test("782: a copied decrement keeps the tested counter and the original fallback", () => {
    const loop = `
        function shift(a, start, distance, value) {
            for (let i = start; i >= distance; i--) {
                const next = a[i - distance] + value;
                if (next > a[i]) a[i] = next;
            }
        }
    `;
    assert.equal(versioned(loop), 1);
    assert.equal(versioned(loop.replace("i--", "i++")), 0);
    assert.equal(versioned(loop.replace("i--", "i--, i--")), 0);
    const fn = compileToIR(loop).functions.find((f) => f.name === "shift")!;
    const steps = fn.blocks
        .flatMap((b) => b.operations)
        .filter((op) => op.kind === "unary" && op.operator === "decrement");
    assert.equal(steps.length, 2);
    assert.equal(
        steps.filter((op) => op.kind === "unary" && op.numeric).length,
        1,
    );
    const source =
        loop +
        `
        const a = new Int32Array([97, 3, 1, 0, 0, 0, 0, 98]);
        const v = a.subarray(1, 7);
        let calls = 0;
        const start = { valueOf() { calls++; return 5; } };
        for (const i of [5, 1, 0, 6, 3.5, "5", start]) {
            shift(v, i, 1, 2);
            console.log(a.join(","), calls);
        }
        try { shift(v, 4n, 1, 1); } catch (e) { console.log(e.name); }
    `;
    expectOracle(source, false);
    expectOracle(source);
});

test("782: ordered conditional writes stay scalar and keep the original view", () => {
    const source = `
        function carry(a, n) {
            for (let i = 1; i < n; i++) {
                if (a[i] < a[i - 1]) a[i] = a[i - 1] + 1;
            }
        }
        const a = new Int32Array(69);
        a[1] = 1;
        const v = a.subarray(1, 68);
        carry(v, v.length);
        console.log(a[0], a[2], a[33], a[67], a[68]);
    `;
    const f = compileToIR(source).functions.find((f) => f.name === "carry")!;
    const writes = f.blocks
        .flatMap((b) => b.operations)
        .filter((op) => op.kind === "setProperty");
    assert.equal(writes.length, 2);
    assert.equal(writes.filter((op) => op.typedAccess?.scalarOnly).length, 1);
    assert.equal(writes.filter((op) => !op.unchecked).length, 1);
    expectOracle(source);
});

for (const [kind, update, instruction] of [
    ["compound", "a[i] += v;", /vpaddd/],
    ["conditional", "a[i] = v >= 0 ? v : 1;", /vpcmpgtd/],
] as const)
    test(`782: disjoint ${kind} updates retain their guarded AVX2 path`, () => {
        const source = `
        function sum(a) {
            for (let i = 0; i < 32; i++) {
                const v = a[i + 32];
                ${update}
            }
        }
        const a = new Int32Array(64);
        a.fill(7, 0, 32);
        a.fill(-3, 32, 48);
        a.fill(3, 48);
        sum(a);
        console.log(a[0], a[31], a[32], a[63]);
    `;
        const f = compileToIR(source).functions.find((f) => f.name === "sum")!;
        const result = compile(source, {
            fileName: "/app.js",
            target: "linux-x64",
            printAsm: true,
        });
        assert.ok(result.ok);
        const code = result
            .assembly!.split(f.id + ":\n")[1]!
            .split(f.id + ".end:")[0]!;
        assert.match(code, /call rt\.typedLoopGuard[\s\S]*vzeroupper/);
        assert.match(code, instruction);
        expectOracle(source);
    });

test("782: guard invariant subtraction checks the actual adjusted endpoint", () => {
    const result = runTypedBoundsFixture(`
        const a = new Uint8Array(8);
        function fits(n, width) {
            return probeRanges(262144 + 272, 0, n, a, 1, width, a, 1, 0, 0, 0, 0);
        }
        console.log(fits(10, 2), fits(10, 1), fits(7, -1), fits(8, -1));
        console.log(fits(10, 2.5), fits(10, "2"), fits(10, NaN), fits(10, Infinity));
        console.log(fits(2 ** 34, 2 ** 34 - 8), fits(2 ** 35, 2 ** 35 - 8));
        function adjacent(src, dst, flags) {
            const adjustment = (flags & 262144) ? 1 : -1;
            return probeRanges(flags + 544, 0, 8, src, dst, 1, adjustment,
                src, 1, 1, 0, 0, 0, dst, 1, 0, 0, 0, 1);
        }
        console.log(adjacent(a,a,262144), adjacent(a,a.subarray(0),262144),
            adjacent(a,a,262144 + 131072));
        console.log(adjacent(a,a,524288), adjacent(a,a.subarray(0),524288),
            adjacent(a,a,524288 + 131072), adjacent(a,a,0));
    `);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(
        result.stdout.toString(),
        "true false true false\nfalse false false false\ntrue false\ntrue false false\ntrue false false false\n",
    );
});

test("782: guard invariant differences keep same-view updates in scalar order", () => {
    const source = `
        function update(a, n, width) {
            for (let j = 0; j < n - width; j++) a[j + 1] = a[j] + 1;
        }
        const a = new Int32Array(66);
        update(a, 66, 1);
        console.log(a[1], a[32], a[65]);
    `;
    assert.equal(versioned(source), 1);
    expectOracle(source);
});

test("782: guard invariant differences without moving fallback coercions", () => {
    const loop = `
        function sum(a, n, width) {
            let s = 0;
            for (let j = 0; j < n - width; j++) s += a[j] + a[j + 1];
            return s;
        }
    `;
    assert.equal(versioned(loop), 1);
    assert.equal(versioned(loop.replace("s +=", "s += width++ +")), 0);
    expectOracle(
        loop +
            `
        const a = new Int32Array([1, 2, 3, 4, 5]);
        let calls = 0;
        const width = { valueOf() { return ++calls; } };
        for (const w of [1, 2, 0, -1, 2.5, NaN, "2", width, 2 ** 35])
            console.log(sum(a, 5, w));
        console.log(calls);
        try { sum(a, 5, 1n); } catch (e) { console.log(e.name); }
    `,
    );
});

/** The number of versioned loops of the program's own functions. */
function versioned(source: string): number {
    const ir = compileToIR(source, "/app.js");
    let count = 0;
    for (const fn of ir.functions)
        if (!fn.id.startsWith("js.regexpVm."))
            for (const block of fn.blocks)
                for (const op of block.operations)
                    if (op.kind === "call" && op.target === "rt.typedLoopGuard")
                        count++;
    return count;
}

test("782: share loop discovery on rejection and rediscover both loops after versioning", () => {
    const lower = (body: string) =>
        compileToIR(
            `function f(a,g){for(let i=0;i<4;i++){${body}}}`,
            undefined,
            undefined,
            undefined,
            { stage: "coalesced" },
        ).functions.find((f) => f.name === "f")!;
    const analysis = new LoopAnalysis();
    const generic = lower("g(a[i])");
    assert.equal(versionTypedLoops(generic, analysis), generic);
    const rejected = analysis.find(generic);
    assert.equal(rejected.length, 1);
    assert.deepEqual(
        annotateRepresentations(generic, analysis),
        annotateRepresentations(generic),
    );
    assert.equal(analysis.find(generic), rejected);

    const input = lower("a[i]=a[i]+1");
    const original = analysis.find(input);
    assert.equal(original.length, 1);
    const versioned = versionTypedLoops(input, analysis);
    assert.notEqual(versioned, input);
    assert.equal(versioned.id, input.id);
    assert.deepEqual(
        annotateRepresentations(versioned, analysis),
        annotateRepresentations(versioned),
    );
    assert.equal(analysis.find(versioned).length, 2);
    assert.equal(original.length, 1);
});

test("which loops are versioned", () => {
    const loop = (body: string, head = "let i = 0; i < a.length; i++") =>
        `function f(a, b, n, g) { let s = 0; for (${head}) { ${body} } return s; }`;
    assert.equal(versioned(loop("s += a[i] * a[i];")), 1);
    assert.equal(
        versioned(loop("a[i] = i * 0.5;", "let i = 0; i < n; i++")),
        1,
    );
    assert.equal(versioned(loop("b[i] = a[i] + 1;")), 1);
    assert.equal(versioned(loop("const v = a[i]; s = s + v;")), 1);
    assert.equal(versioned(loop("if (a[i] > 1) s++; else s--;")), 1);
    // A call, a property other than length, a reassigned receiver, an unproved key.
    assert.equal(versioned(loop("s += g(a[i]);")), 0);
    assert.equal(versioned(loop("s += a[i] + b.x;")), 0);
    assert.equal(versioned(loop("s += a[i]; a = b;")), 0);
    assert.equal(versioned(loop("s += a[i + 1];")), 1);
    assert.equal(versioned(loop("s += a[i]; i += 2;")), 0);
    assert.equal(versioned(loop("s += a[i] instanceof g;")), 0);
    // A bound the loop changes.
    assert.equal(
        versioned(loop("s += a[i]; n--;", "let i = 0; i < n; i++")),
        0,
    );
    // Script bindings at the top level, as in bench/13_typed.js.
    assert.equal(
        versioned(
            "const N = 8; const a = new Float64Array(N); let s = 0;\nfor (let i = 0; i < N; i++) s += a[i];\nconsole.log(s);",
        ),
        1,
    );
});

test("720: header constants version with stable receivers; rows and calls do not", () => {
    assert.equal(versioned(flatTypedLoop), 1);
    assert.equal(
        versioned(flatTypedLoop.replace("i<n", "i<8")),
        1,
        "the guard materializes the header's bound before the first test",
    );
    assert.equal(
        versioned(nestedMatrix),
        0,
        "different keys and row receivers defined inside the loop",
    );
    assert.equal(versioned(capturedCounter), 0);
    assert.equal(
        versioned(flatTypedLoop.replace("s+=a[i]*a[i];", "{s+=a[i]*a[i];g()}")),
        0,
    );
    assert.equal(
        versioned(flatTypedLoop.replace("a[i]*a[i]", "a[i+1]*a[i]")),
        1,
    );
});

test("720: constant materialization preserves the guard argument and generic loop", () => {
    for (const value of ["8", "2.5", "Infinity", "2147483648", "4294967296"]) {
        const ir = compileToIR(flatTypedLoop.replace("i<n", `i<${value}`));
        const f = ir.functions.find((f) => f.name === "f")!;
        const guard = f.blocks.find((b) =>
            b.operations.some(
                (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
            ),
        )!;
        const call = guard.operations.find((op) => op.kind === "call")!;
        assert.ok(call.kind === "call");
        const bound = guard.operations.find(
            (op) => op.kind === "constant" && op.dest === call.arguments[2],
        );
        assert.ok(bound?.kind === "constant");
        assert.ok(Object.is(bound.value, Number(value)));
        const reads = f.blocks
            .flatMap((b) => b.operations)
            .filter((op) => op.kind === "property");
        assert.equal(reads.filter((op) => op.unchecked).length, 2);
        assert.equal(reads.filter((op) => !op.unchecked).length, 2);
    }
    for (const value of ["-0", "NaN"])
        assert.equal(
            versioned(flatTypedLoop.replace("i<n", `i<${value}`)),
            0,
            "a statically empty loop needs no version",
        );
    // The real workload is read unchanged, including the nested outer loop.
    const source = readFileSync("bench/17_typed_arrays.js", "utf8");
    const ir = compileToIR(source);
    const main = ir.functions.find((f) => f.name === "<main>")!;
    const byId = new Map(main.blocks.map((b) => [b.id, b]));
    const update = naturalLoops(main, byId).find(({ header, blocks }) => {
        const ops = [...blocks].flatMap((id) => byId.get(id)!.operations);
        return (
            blocks.size === 2 &&
            main.representations?.some(
                (loop) =>
                    loop.header === header &&
                    loop.induction.some((iv) => iv.boundValue === 4096),
            ) &&
            ops.filter(
                (op) =>
                    (op.kind === "property" || op.kind === "setProperty") &&
                    op.unchecked,
            ).length === 3
        );
    });
    assert.ok(
        update,
        "the unchanged y[i] = y[i] * .5 + x[i] loop has three unchecked sites",
    );
    const result = compile(source, {
        fileName: "/app.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    const label = `${main.id}.block.${update.header}.r`;
    const start = result.assembly!.indexOf(label + ":");
    const end = result.assembly!.indexOf("jmp " + label + "\n", start);
    assert.ok(start >= 0 && end > start);
    assert.doesNotMatch(
        result.assembly!.slice(start, end),
        /cmp rax, 0xd\n|cmp rax, r9\n|cvttsd2si/,
        "no receiver, bounds or index conversion checks in the real guarded update",
    );
});

test("720: versioning limits bound duplication and rejects a bound changed in the body", () => {
    for (const source of [flatTypedLoop, flatTypedLoop.replace("i<n", "i<8")]) {
        const f = compileToIR(source).functions.find((f) => f.name === "f")!;
        assert.equal(
            versionTypedLoops(f),
            f,
            "repeated optimization must not duplicate either existing version",
        );
        assert.equal(
            f.blocks
                .flatMap((b) => b.operations)
                .filter(
                    (op) =>
                        op.kind === "call" && op.target === "rt.typedLoopGuard",
                ).length,
            1,
        );
    }
    assert.equal(
        versioned(
            "function f(a){let s=0,n=4;for(let i=0;i<n;i++){n--;s+=a[i]}return s}",
        ),
        0,
    );
    assert.equal(
        versioned(
            "function f(a){let s=0;for(let i=0;i<4;i++){s+=a[i];a.length=0}return s}",
        ),
        0,
    );
    assert.equal(
        versioned(
            `function f(a){let s=0;${"for(let i=0;i<4;i++)s+=a[i];".repeat(10)}return s}`,
        ),
        8,
        "existing guards count toward the budget after reoptimization",
    );
    const f = compileToIR(
        "function f(a,n,g){let s=0;for(let i=0;i<n;i++){s+=a[i];g()}return s}",
    ).functions.find((f) => f.name === "f")!;
    const enlarged = {
        ...f,
        blocks: f.blocks.map((b) => ({
            ...b,
            operations: b.operations.flatMap((op) =>
                op.kind === "invoke"
                    ? Array.from({ length: 601 }, () => ({
                          kind: "constant" as const,
                          dest: op.dest,
                          value: 0,
                      }))
                    : [op],
            ),
        })),
    };
    assert.equal(
        versionTypedLoops(enlarged),
        enlarged,
        "large regions are never cloned",
    );
});

test("720: literal bounds retain fallback for aliases, holes, accessors and invalidation", () => {
    expectOracle(`
function sum(a,start){let s=0;for(let i=+start;i<4;i++)s+=a[i];return s}
function copy(a,b){for(let i=0;i<4;i++)b[i]=a[i]+1;return b.join()}
for(const start of [-0,-1,0.5,NaN,Infinity,2**31,2**32])console.log(sum(new Float64Array([1,2,3,4]),start));
console.log(sum([1,2,3,4],0),sum([1,2],0),sum([,2,3,4],0));
const arr=[1,2,3,4],alias=arr;
Object.defineProperty(arr,0,{get(){alias.length=1;return 7}});console.log(sum(arr,0));
const holes=[,2,3,4];Object.setPrototypeOf(holes,Object.create(Array.prototype,{0:{get(){return 9}}}));console.log(sum(holes,0));
const base=new Float64Array([1,2,3,4,5]);console.log(copy(base.subarray(0,4),base.subarray(1)));
const t=new Float64Array([1,2,3,4]);t.buffer.transfer();console.log(sum(t,0));
const rab=new ArrayBuffer(64,{maxByteLength:128}),tracking=new Float64Array(rab,8),fixed=new Float64Array(rab,8,4);
tracking.fill(2);console.log(sum(tracking,0),sum(fixed,0));rab.resize(16);console.log(sum(tracking,0),sum(fixed,0));
const c=new Float64Array([1,2,3,4]),coerce={valueOf(){if(c.length)c.buffer.transfer();return 0}};console.log(sum(c,coerce),c.length);
function changed(a,g){let s=0;for(let i=0;i<4;i++){s+=a[i];g()}return s}
const d=new Float64Array([1,2,3,4]);console.log(changed(d,()=>{if(d.length)d.buffer.transfer()}));
`);
});

test("720: aliasing, changed lengths and buffer-invalidating calls keep observable checks", () => {
    expectOracle(`
function scan(a,n,change){let s=0;for(let i=0;i<n;i++){if(i===1)change();s+=a[i]===undefined?100:a[i]}return s}
const a=[1,2,3,4], alias=a;
console.log(scan(a,4,()=>{alias.length=1}),a.length);
const rows=[[2,3],[4,5]];
Object.defineProperty(rows[0],0,{get(){rows[1].length=0;return 2}});
console.log(rows[0][0]*rows[1][0]);
const t=new Uint8Array([1,2,3,4]);
console.log(scan(t,4,()=>{t.buffer.transfer()}),t.length);
const rab=new ArrayBuffer(8,{maxByteLength:16});
const tracking=new Uint8Array(rab), fixed=new Uint8Array(rab,4,4);
tracking.fill(2);
console.log(scan(tracking,8,()=>{rab.resize(2)}),tracking.length,fixed.length);
rab.resize(8);tracking.fill(3);
console.log(scan(fixed,4,()=>{rab.resize(0)}),fixed.length);
function shifted(a,b,n){for(let i=0;i<n;i++)b[i]=a[i]+1;return a.join()+':'+b.join()}
const shared=new Uint8Array([1,2,3,4]);
console.log(shifted(shared.subarray(0,3),shared.subarray(1),3));
`);
});

test("720: small index and byte arithmetic fixtures cross 2^31 and 2^32 without allocation", () => {
    expectOracle(`
function address(offset,index,width,length){return offset+index*width+':'+(index<length)+':'+(length*width)+':'+((length-1)*width)}
for(const n of [2**31-1,2**31,2**31+1,2**32-1,2**32,2**32+1]){
 console.log(address(n-1,1,8,n));
 console.log(address(8,n-1,8,n));
 console.log(n|0,n>>>0);
}
const a=new Float64Array([1,-0,NaN,4]);
for(const i of [-0,-1,0.5,NaN,Infinity,2**31,2**32-1,2**32]){
 a[i]=9;console.log(String(i),String(a[i]),a.length);
}
console.log(Object.is(a[1],-0),Number.isNaN(a[2]));
function last(start,end){let s=0;for(let i=start;i<end;i++)s+=i;return s}
console.log(last(2**31-2,2**31+2),last(2**32-2,2**32+2),last(0.5,3),last(NaN,3));
`);
});

test("720: production guard and view arithmetic keep wide lengths, offsets and scaling", () => {
    const reference = `
function reference(bytes,offset,fixed,type){
 const width=type===1?1n:type===4?2n:type===7?4n:8n;
 const b=BigInt(bytes),o=BigInt(offset),f=BigInt(fixed);
 return o>b||f>=0n&&o+f>b?-1:Number((f<0n?b-o:f)/width);
}
const a=new Uint8Array(4);
`;
    let body = "";
    // These are synthetic metadata records, never multi-GiB allocations.
    for (const n of [
        2 ** 31 - 1,
        2 ** 31,
        2 ** 31 + 1,
        2 ** 32 - 1,
        2 ** 32,
        2 ** 32 + 1,
    ]) {
        for (const [type, width] of [
            [1, 1],
            [4, 2],
            [7, 4],
            [9, 8],
        ] as const) {
            for (const offset of [8, n - 1]) {
                for (const fixed of [
                    -1,
                    0,
                    width,
                    n * width,
                    n * width + width,
                ])
                    body += `console.log(probeViewBounds(${n * width + 8},${offset},${fixed},${type}));\n`;
            }
        }
        for (const start of [
            "-0",
            "-1",
            "0.5",
            "NaN",
            "Infinity",
            String(n - 1),
            String(n),
        ])
            for (const bound of [n - 0.5, n, n + 1])
                body += `console.log(probeLoopGuard(a,${start},${bound},${n}));\n`;
    }
    const result = runTypedBoundsFixture(reference + body);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr.toString());
    const oracle =
        reference +
        body
            .replaceAll("probeViewBounds", "reference")
            .replaceAll("probeLoopGuard(a,", "guard(") +
        "\nfunction guard(start,bound,length){return Number.isInteger(start)&&start>=0&&!Number.isNaN(bound)&&bound<=length}";
    assert.equal(result.stdout.toString(), runOracle(oracle).stdout);
});

const helpers = `
function show(x) { return typeof x === 'number' && Object.is(x, -0) ? '-0' : typeof x === 'bigint' ? x + 'n' : String(x); }
function sum(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
function sumTo(a, n) { let s = 0; for (let i = 0; i < n; i++) s += a[i]; return s; }
function list(a) { let out = ''; for (let i = 0; i < a.length; i++) out = out + a[i] + ','; return out; }
function fill(a, v) { for (let i = 0; i < a.length; i++) a[i] = v; return a; }
function iota(a) { for (let i = 0; i < a.length; i++) a[i] = i; return a; }
function copy(a, b) { for (let i = 0; i < a.length; i++) b[i] = a[i]; return b; }
function from(a, k) { let out = ''; for (let i = k; i < a.length; i++) out = out + a[i] + ','; return out; }
function signs(a) { let out = ''; for (let i = 0; i < a.length; i++) out = out + (1 / a[i] < 0 ? '-' : '+'); return out; }
`;

test("versioned loops over every element type, with bounds below, at and above the length", () =>
    expectOracle(
        helpers +
            `
const values = [0, 1, -1, 300, -129, 70000, 2 ** 31, 2 ** 32 + 5, 1.5, -1.5, 2.5, NaN, Infinity, -0, 1e20, 0.1];
for (const C of [Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array]) {
    const a = new C(values.length);
    for (let i = 0; i < a.length; i++) a[i] = values[i];
    console.log(C.name, list(a), sum(a), sumTo(a, 3), sumTo(a, 2.5), sumTo(a, 100), sumTo(a, NaN), sumTo(a, '4'));
    console.log(list(fill(new C(3), 300.7)), signs(fill(new C(2), -0)), list(iota(new C(4))));
    console.log(list(fill(new C(2), '7')), list(fill(new C(2), true)), list(fill(new C(2), undefined)));
}
for (const C of [BigInt64Array, BigUint64Array]) {
    const a = new C(4);
    for (let i = 0; i < a.length; i++) a[i] = 2n ** 63n + BigInt(i);
    let total;
    try { total = sum(a); } catch (e) { total = e.constructor.name; }
    console.log(C.name, list(a), total);
    try { fill(a, 1); } catch (e) { console.log(e.constructor.name); }
    try { console.log(list(copy(a, new Float64Array(4)))); } catch (e) { console.log(e.constructor.name); }
    console.log(list(fill(a, 5n)), list(copy(a, new C(2))), list(copy(new C(2), a)));
}
const c = new Uint8ClampedArray(6), clamp = [1.5, 2.5, 300, -5, 0.5, NaN];
for (let i = 0; i < c.length; i++) c[i] = clamp[i] + 0;
console.log(list(c), list(copy(new Float64Array([254.5, 255.5, -0.5, 3.49]), new Uint8ClampedArray(4))));
const base = iota(new Uint8Array(12));
console.log(list(base.subarray(3, 7)), sum(new Int16Array(base.buffer, 2, 3)), list(copy(base.subarray(8), new Float32Array(6))));
`,
    ));

test("starts that are negative, fractional, -0 or not Numbers", () =>
    expectOracle(
        helpers +
            `
const a = iota(new Float64Array(5));
for (const k of [0, -0, 2, 4, 5, 9, -1, -0.5, 0.5, 1.5, NaN, Infinity, 2 ** 53]) console.log(show(k), from(a, k));
let out = '';
for (let i = -2; i < a.length; i++) out += show(a[i]) + ',';
for (let i = 0.25; i < a.length; i++) out += show(a[i]) + ',';
for (let i = -0; i < a.length; i++) out += show(a[i]) + ',';
console.log(out);
`,
    ));

test("detached and resizable buffers before and inside the loop", () =>
    expectOracle(
        helpers +
            `
const a = iota(new Float64Array(4));
const moved = a.buffer.transfer();
console.log(a.length, sum(a), sumTo(a, 4), list(fill(a, 1)), new Float64Array(moved).join());
const b = iota(new Int32Array(6));
let s = 0;
for (let i = 0; i < 6; i++) { if (i === 3) b.buffer.transfer(); s += b[i] === undefined ? 1000 : b[i]; b[i] = 7; }
console.log(s, b.length, sumTo(b, 6));
const c = iota(new Uint8Array(8));
const kept = [];
for (let i = 0; i < 8; i++) { kept.push(c[i]); if (i === 2) c.buffer.transferToFixedLength(); }
console.log(kept.join(), c.length);
const rab = new ArrayBuffer(16, { maxByteLength: 64 });
const tracking = new Uint8Array(rab), fixed = new Uint8Array(rab, 4, 8);
iota(tracking);
console.log(list(tracking), list(fixed), sumTo(tracking, 16));
rab.resize(8);
console.log(list(tracking), list(fixed), sumTo(tracking, 16), sumTo(fixed, 8));
const seen = [];
rab.resize(16);
for (let i = 0; i < 16; i++) { if (i === 6) rab.resize(4); seen.push(show(tracking[i])); tracking[i] = 50; }
console.log(seen.join(), list(tracking), fixed.length);
`,
    ));

test("conversions that would run user code keep the loop on the generic path", () =>
    expectOracle(
        helpers +
            `
const a = iota(new Float64Array(6));
let detacher = { valueOf() { console.log('valueOf'); a.buffer.transfer(); return 0; } };
let s = detacher;
for (let i = 0; i < a.length; i++) s += a[i];
console.log(show(s), a.length);
const b = iota(new Float64Array(4));
let t = 0;
const odd = { valueOf() { b.buffer.transfer(); return 1; } };
for (let i = 0; i < b.length; i++) { t += b[i]; if (i === 1) t = odd; }
console.log(show(t), b.length);
function store(target, v) { for (let i = 0; i < target.length; i++) target[i] = v; return target; }
const c = new Float64Array(3);
console.log(list(store(c, { valueOf() { console.log('store'); return 2; } })));
const d = new Float64Array(3);
console.log(list(store(d, { valueOf() { d.buffer.transfer(); return 3; } })), d.length);
`,
    ));

test("shadowed lengths, subclasses, proxies, shared buffers and other receivers", () =>
    expectOracle(
        helpers +
            `
const own = iota(new Float64Array(3));
Object.defineProperty(own, 'length', { value: 6 });
console.log(list(own), sum(own));
const proto = iota(new Int32Array(3));
Object.setPrototypeOf(proto, Object.create(Int32Array.prototype, { length: { get() { return 5; } } }));
console.log(list(proto), sum(proto));
class Big extends Float64Array { get length() { return 4; } }
class Plain extends Float64Array {}
console.log(list(iota(new Big(2))), list(iota(new Plain(3))));
const target = iota(new Float64Array(3));
const proxy = new Proxy(target, { get(t, k) { if (k !== 'length') console.log('get', String(k)); return Reflect.get(t, k); } });
console.log(sum(proxy));
console.log(list(iota(new Int32Array(new SharedArrayBuffer(16)))));
const short = new Float64Array(2);
console.log(list(copy(iota(new Float64Array(5)), short)), list(copy(new Float64Array(1), iota(new Uint8Array(3)))));
console.log(sum([1, 2, 3]), sum('123'), sum({ length: 2, 0: 5, 1: 6 }), list([, 1, , 3]));
Object.defineProperty(Object.prototype, '0', { get() { return 'inherited'; }, set(v) { console.log('setter', v); }, configurable: true });
const holes = [, 1, , 3];
console.log(list(holes), list(fill(holes, 9)), holes.hasOwnProperty(0), list(new Float64Array(2)));
delete Object.prototype[0];
// (Node's own output uses Uint8Arrays: shadow the getter on Int8Array.prototype.)
Object.defineProperty(Int8Array.prototype, 'length', { get() { return 2; }, configurable: true });
console.log(list(iota(new Int8Array(4))), sum(new Int8Array([5, 6, 7])));
delete Int8Array.prototype.length;
console.log(list(iota(new Int8Array(4))));
`,
    ));

test("top-level loops over script bindings, nested loops and exceptions", () =>
    expectOracle(
        `
const N = 9;
const a = new Float64Array(N);
for (let i = 0; i < N; i++) a[i] = i * 0.5;
let s = 0;
for (let i = 0; i < N; i++) s += a[i] * a[i];
const b = new Float64Array(N);
for (let i = 0; i < N; i++) b[i] = a[i] + 1;
console.log(s, b.join());
const m = new Int32Array(12);
for (let r = 0; r < 3; r++) for (let i = 0; i < m.length; i++) m[i] = m[i] + r + i;
console.log(m.join());
try { const big = new BigInt64Array(3); for (let i = 0; i < big.length; i++) big[i] = i; } catch (e) { console.log(e.constructor.name); }
let label = 'x';
for (let i = 0; i < 3; i++) label = label + a[i];
console.log(label);
let u;
try { for (let i = 0; i < N; i++) u += a[i]; } catch (e) { console.log(e.constructor.name); }
console.log(u);
`,
    ));

test("782: the versioned loop body of a Float64Array sum calls no element stub", () => {
    const result = compile(
        "function f(a){let s=0; for(let i=0;i<a.length;i++) s+=a[i]*a[i]; return s}\nconsole.log(f(new Float64Array([1, 2])));\n",
        { fileName: "/app.js", target: "linux-x64", printAsm: true },
    );
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const f = result
        .assembly!.split(/^js\.fn\.0:$/m)[1]!
        .split(/^js\.fn\.0\.end:$/m)[0]!;
    // The guard branches to the copy's header, the first block after it
    // (its own branch on the result may jump there too);
    // the copy's back edge jumps there.
    const [, afterGuard] = f.split(/call rt\.typedLoopGuard\n/);
    assert.ok(afterGuard, "the loop guard");
    const header = /^js\.fn\.0\.block\.(\d+):$/m.exec(afterGuard)![1]!;
    const start = afterGuard.indexOf(`js.fn.0.block.${header}:`),
        end = afterGuard.indexOf(`jmp js.fn.0.block.${header}.r\n`, start);
    assert.ok(start >= 0 && end > start, "the versioned loop");
    const body = afterGuard.slice(start, end);
    assert.doesNotMatch(body, /call rt\.elementGet/);
    assert.doesNotMatch(body, /call rt\.getLengthCached/);
    assert.match(body, /movsd xmm0, \[r11\+rax\*8\]/, "the Float64 load");
    // The original loop is the fallback.
    const rest = afterGuard.slice(end);
    assert.match(rest, /call rt\.getLengthCached/);
    assert.match(rest, /call rt\.elementGet/);
});

test("782: checked numeric reads keep a guarded dense path and the generic miss", () => {
    const source = `
function read(a, k) { return a[+k] }
function column(rows, j) {
    let total = 0;
    for (let i = 0; i < rows.length; i++) total += rows[i][+j];
    return total;
}
console.log(column([[1, 2], [3, 4]], 1), column([new Uint8Array([5, 6]), [7, 8]], 0));
const a = [11, , -0, undefined, { value: 9 }];
const proto = Object.create(Array.prototype);
let calls = 0;
Object.defineProperty(proto, "1", {get(){ calls++; return 47; }});
Object.setPrototypeOf(a, proto);
console.log(read(a, -0), read(a, 1), calls, Object.is(read(a, 2), -0), read(a, 3), read(a, 4).value);
delete a[0];
console.log(read(a, 0));
Object.defineProperty(a, "0", {get(){ calls++; return 31; }});
console.log(read(a, 0), calls);
for (const key of [-1, 0.5, NaN, Infinity, 2 ** 32, 2 ** 63]) {
    a[key] = "special:" + key;
    console.log(read(a, key));
}
const p = new Proxy([1], {get(t,k){ calls++; return "proxy:" + k; }});
console.log(read(p, 0), calls, read("xy", 1), read({0: 8}, 0));
try { read(null, 0) } catch (e) { console.log(e.name); }
`;
    const result = compile(source, {
        fileName: "/app.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const body = result
        .assembly!.split(/^js\.fn\.0:$/m)[1]!
        .split(/^js\.fn\.0\.end:$/m)[0]!;
    assert.ok(body.includes("elementDense"), "missing checked dense read");
    assert.match(body, /call rt\.elementGet/);
    for (const stress of [false, true]) expectOracle(source, stress);
});

test("782: affine guards dominate only the renamed accesses", () => {
    const ir = compileToIR(affineRows);
    for (const name of ["rows", "walk", "reverse"]) {
        const f = ir.functions.find((f) => f.name === name)!;
        const byId = new Map(f.blocks.map((b) => [b.id, b]));
        const guards = f.blocks.filter((b) =>
            b.operations.some(
                (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
            ),
        );
        assert.equal(guards.length, 1, name);
        const edge = guards[0]!.terminator;
        assert.ok(edge.kind === "branch");
        const reads = (header: number) => {
            const loop = naturalLoops(f, byId).find(
                (x) => x.header === header,
            )!;
            return [...loop.blocks]
                .flatMap((id) => byId.get(id)!.operations)
                .filter(
                    (op) => op.kind === "property" || op.kind === "setProperty",
                )
                .filter((op) => !op.keyName);
        };
        const fast = reads(edge.yes),
            generic = reads(edge.no);
        assert.equal(fast.length, generic.length);
        assert.ok(
            fast.every((op) => op.unchecked && op.numericKey && op.typedAccess),
        );
        assert.ok(generic.every((op) => !op.unchecked && !op.typedAccess));
        if (name === "rows") {
            assert.equal(fast[0]!.typedAccess!.factor, 4);
            for (const header of [edge.yes, edge.no]) {
                const iv = f.representations!.find((x) => x.header === header)!
                    .induction[0]!;
                assert.equal(iv.operator, ">=");
                assert.equal(iv.step, 2);
            }
        } else
            assert.deepEqual(
                fast.map((op) => op.typedAccess!.offset),
                name === "walk" ? [0, 1] : [-1, 1],
            );
        assert.equal(versionTypedLoops(f), f);
    }
    const loop = (key: string) =>
        `function f(a,n){let s=0;for(let j=0;n>j;j+=3)s+=a[${key}];return s}`;
    assert.equal(versioned(loop("9-2*j")), 1);
    for (const key of [
        "j*j",
        "j+0.25",
        "j*2147483647-2147483646*j",
        "j++",
        "j+(n++)",
    ])
        assert.equal(versioned(loop(key)), 0, key);
    assert.equal(
        versioned("function f(a,n){for(let i=0;i<n;i++){let i=n;a[i]=1}}"),
        0,
    );
});

test("782: only the guarded strided copy omits native receiver and bounds tests", () => {
    const source =
        "function f(a,n){let s=0;for(let i=1;i<n;i+=2)s+=a[i-1];return s}";
    const f = compileToIR(source).functions.find((f) => f.name === "f")!;
    const guard = f.blocks.find((b) =>
        b.operations.some(
            (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
        ),
    )!.terminator;
    assert.ok(guard.kind === "branch");
    const result = compile(source, {
        fileName: "/app.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    const registerBody = (header: number) => {
        const label = `${f.id}.block.${header}.r`;
        const start = result.assembly!.indexOf(label + ":");
        const end = result.assembly!.indexOf("jmp " + label + "\n", start);
        assert.ok(start >= 0 && end > start);
        return result.assembly!.slice(start, end);
    };
    const fast = registerBody(guard.yes),
        slow = registerBody(guard.no);
    assert.match(fast, /movsd xmm0, \[r11\+rax\*8\]/);
    assert.doesNotMatch(fast, /cmp rax, 0xd\n|cmp rax, r9\n/);
    assert.match(slow, /cmp rax, 0xd\n/);
    assert.match(slow, /cmp rax, r9\n/);
});

test("782: affine endpoints follow the last visited lane in both directions", () => {
    const source = `
const a=new Int32Array(9);let results='';
for(const flags of [0,2,4,6]){
 for(const step of [1,2,3,8,11]){
   for(const first of [-1,0,1,7,8,9]){
    for(const bound of [-2,-1,0,1,7,8,9,10]){
     const ok=probeRanges(272+flags,first,bound,a,step,0,a,1,0,0,0,1);
     results+=ok?'1':'0';
    }
   }
 }
}
console.log(results);
`;
    const expected: string[] = [];
    for (const flags of [0, 2, 4, 6]) {
        const down = !!(flags & 2),
            inclusive = !!(flags & 4);
        for (const step of [1, 2, 3, 8, 11]) {
            for (const first of [-1, 0, 1, 7, 8, 9])
                for (const bound of [-2, -1, 0, 1, 7, 8, 9, 10]) {
                    let count = 0,
                        valid = true;
                    for (
                        let i = first;
                        (inclusive && i === bound) ||
                        (down ? i > bound : i < bound);
                        i += down ? -step : step
                    ) {
                        count++;
                        valid &&= i >= 0 && i < 9;
                    }
                    expected.push(count > 0 && valid ? "1" : "0");
                }
        }
    }
    const result = runTypedBoundsFixture(source);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.toString().trim(), expected.join(""));
});

test("782: real range guard checks last visited index and backing bytes", () => {
    const result = runTypedBoundsFixture(`
// Two receivers and two access records, with stride two.
function ok(a,b,start,end,flags,offset,base){
 return probeRanges(544+flags,start,end,a,b,2,0,a,1,0,0,0,0,b,1,offset,base,1,1);
}
const a=new Uint8Array(16), left=a.subarray(0,8);
console.log(ok(left,a,0,8,0,0,0),ok(left,a.subarray(2),0,8,0,0,0),ok(left,a.subarray(8),0,8,0,0,0));
console.log(ok(left,a,0,8,0,1,0),ok(left,a,0,8,0,0,8),ok(left,new Uint16Array(a.buffer),0,8,0,0,0));
// Matched byte addresses despite different view offsets, reversed
// slope with the same span, and a read-only overlap.
console.log(ok(left,a.subarray(1),2,8,0,-1,0),
 probeRanges(544,0,8,a,a,2,0,a,1,0,0,0,0,a,-1,6,0,0,1),
 probeRanges(544,0,8,a,a,2,0,a,1,0,0,0,0,a,-1,6,0,0,0));
const b=new Uint8Array(8);
console.log(ok(left,b,0,8,0,1,0),ok(left,b,0,8,4,0,0),ok(left,b,7,0,6,-1,0),ok(left,b,6,0,6,-1,0));
console.log(ok(left,b,0,8,0,0,2**32),ok(left,b,0,8,0,0,0.5),ok(left,b,0,8,0,0,"0"));
const t=new Uint8Array(new ArrayBuffer(8,{maxByteLength:16}),0,8);
console.log(ok(left,t,0,8,0,0,0),ok(left,new Uint8Array(new SharedArrayBuffer(8)),0,8,0,0,0));
b.buffer.transfer();console.log(ok(left,b,0,8,0,0,0));
`);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(
        result.stdout.toString(),
        "true false true\nfalse true false\ntrue false true\ntrue false true false\nfalse false false\nfalse false\nfalse\n",
    );
});

test("782: affine fast paths and fallbacks agree with Node under GC stress", () => {
    expectOracle(
        affineRows +
            `
const a=new Float64Array([2,3,4,5,6,7,8,9]);
for(const n of [0,1,2,3])console.log(rows(a,n));
function scan(v,k,n){let s=0;for(let i=0;i<n;i++)s+=v[k+i];return s}
function backwards(v){let s=0;for(let i=v.length-1;i>=0;i--)s+=v[i];return s}
console.log(backwards(a),backwards(new Float64Array(0)),reverse(a));
function flipped(v,n){let s=0;for(let j=0;n>j;j+=3)s+=v[7-2*j];return s}
console.log(flipped(a,6),flipped(a,7));
function caught(v){let s=0;try{for(let i=3;i>=0;i--)s+=v[i+1]}catch(e){return e.name+":"+s}return s}
console.log(caught(a),caught(new BigInt64Array(5)));
for(const k of [0,-1,0.5,2**32,2**53,"1"])console.log(scan(a,k,3));
for(const n of [0,4,6.5,8,9]){const b=new Float64Array(8);walk(a,b,n);console.log(b.join())}
walk(a.subarray(0,6),a.subarray(1),6);console.log(a.join());
walk(a,a,8);console.log(a.join());
const r=new Uint8Array(new ArrayBuffer(8,{maxByteLength:16}));r.fill(2);
console.log(rows(r,2));r.buffer.resize(4);console.log(rows(r,2));
let calls=0;
const key={valueOf(){calls++;if(r.length)r.buffer.transfer();return 0}};
console.log(scan(r,key,3),calls,rows(r,1),backwards(r));
const x=new Int32Array(8);
Object.defineProperty(x,"length",{get(){calls++;return 5}});
console.log(reverse(x),calls);
try{console.log(rows(new BigInt64Array(8),2))}catch(e){console.log(e.name)}
`,
    );
});
