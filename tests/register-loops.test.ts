import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, compileToIR } from "../src/compiler.js";
import { supportedNativeTargets } from "../src/target.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import {
    capturedCounter,
    nestedMatrix,
    constantBoundProbe,
    constantBoundProbeOutput,
    packedProbe,
    packedProbeOutput,
} from "./helpers/numeric-loop-fixtures.js";

// Register loops (#424, src/backend/x64/register-loops.ts): int32 counters in
// GPRs, proven Number accumulators in XMM registers, written back as boxed
// Numbers at calls, safepoints and exits.

function functionAssembly(
    source: string,
    fn = "js.fn.0",
    gcStress = false,
): string {
    const result = compile(source, {
        fileName: "/app.js",
        target: "linux-x64",
        printAsm: true,
        gcStress,
    });
    assert.ok(result.ok);
    const assembly = result.assembly!;
    return assembly.slice(
        assembly.indexOf(fn + ":"),
        assembly.indexOf(fn + ".end:"),
    );
}

/** The register copy of fn's first planned loop (its `.r` blocks). */
function registerCopy(source: string, fn = "js.fn.0"): string {
    return firstRegisterCopy(functionAssembly(source, fn));
}

function firstRegisterCopy(body: string): string {
    const start = body.search(/\.block\.\d+\.r:/);
    assert.ok(start >= 0, "the loop has a register copy");
    const rest = body.slice(start),
        end = rest.search(/\.block\.\d+(\.generic)?:/);
    return end >= 0 ? rest.slice(0, end) : rest;
}

test("782: numeric default argument joins feed the floating add without a GPR round trip", () => {
    for (const args of ["i & 7", "i & 7, 2"]) {
        const source = `
function target(p) { "use strict"; return 1 + (p === undefined ? 0 : p); }
let check = 0;
for (let i = 0; i < 1000; i++) check += target(${args});
console.log(check, target(), target(-1));`;
        // Keep the benchmark's global bindings and timing calls: removing
        // them changes register allocation and can hide the regression.
        const benchmark = `function target(p0) { "use strict"; return 1 + (p0 === undefined ? 0 : p0); }
function other(p0) { "use strict"; return 1 + (p0 === undefined ? 0 : p0); }
const callee = process.env.CALL_TARGET === "other" ? other : target;
const iterations = 1000000;
let check = 0;
const start = performance.now();
for (let i = 0; i < iterations; i++) check += target(${args});
const elapsedMs = performance.now() - start;
console.log(JSON.stringify({ iterations, elapsedMs, check }));`;
        const body = registerCopy(benchmark, "js.main");
        assert.match(body, /callbench\.guard\.hit/);
        assert.doesNotMatch(body, /mov r13, r12[\s\S]*mov r12, r13/);
        const native = runOnHost(source, { gcStress: true });
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, runOracle(source).stdout);
    }
});

test("782: guarded scalar inputs remove per-iteration arithmetic and comparison tag checks", () => {
    const loop = registerCopy(
        "function relax(a,n,d,v){for(let j=n;j>=d;j--){const x=a[j-d]+v;if(x>a[j])a[j]=x}}",
    );
    // The loop test and index use integers. Element arithmetic and the
    // ordered comparison still use Numbers.
    const decision = loop.search(/\bja .*\.block\.\d+\.r\n/);
    assert.ok(decision > 0);
    const hot = loop.slice(0, decision);
    assert.match(
        hot,
        /cmp r12, r13[\s\S]*sub r10, r13[\s\S]*addsd [\s\S]*ucomisd /,
    );
    assert.equal(hot.match(/movsd xmm0, \[r11\+rax\*8\]/g)?.length, 2);
    assert.doesNotMatch(hot, /cmp rax, 3\n|\$ropeCheck\$/);
    assert.doesNotMatch(loop, /\$generic\$|\$branchSlow\$|ymm\d/);
});

const sweep = `
function sweep(input, count) {
    const state = new Int32Array(count);
    for (let gap = 1; gap < count; gap++) {
        for (let k = 0; k < count - gap; k++) {
            const left = state[k + 1] + input[k];
            const right = state[k] - input[k + gap];
            if (left < right) state[k] = left;
            else state[k] = right;
        }
    }
    return state;
}`;

const blend = `
function blend(shifts, offsets, last) {
    const state = new Int32Array(last + 1);
    for (let row = 0; row < shifts.length; row++) {
        const jump = shifts[row] + 1, amount = offsets[row] - 3;
        for (let k = last; k >= jump; k--) {
            const updated = state[k - jump] + amount;
            if (updated < state[k]) state[k] = updated;
        }
    }
    return state;
}`;

for (const [name, source] of [
    ["ascending selection", sweep],
    ["descending update", blend],
] as const)
    test(`782: guarded affine indices stay in registers for a nested ${name}`, () => {
        const body = functionAssembly(source);
        const hot = firstRegisterCopy(body);
        assert.match(hot, /movsxd rax, dword \[r11\+rax\*4\]/);
        assert.equal(hot.match(/mov \[r11\+rax\*4\], r10d/g)?.length, 1);
        // Only the selected Number needs truncating for the Int32 store.
        assert.deepEqual(hot.match(/cvttsd2si .*/g), ["cvttsd2si r10, xmm0"]);
        assert.match(hot, /cmp r12, r13/);
        assert.doesNotMatch(hot, /cmp rax, 3\n|\$ropeCheck\$/);
        if (source === sweep) {
            assert.match(hot, /add r10, r1[45]/);
            assert.match(hot, /seta al[\s\S]*and r10, rax/);
            assert.equal(hot.match(/add r11, rcx/g)?.length, 1);
            assert.equal(hot.match(/movsd xmm0, \[r8\+rax\*8\]/g)?.length, 2);
            assert.match(hot, /movq r8, xmm1/);
            // Both dynamic loads can miss. Each stub must reconstruct
            // the local view's base before rejoining the register copy.
            const restores = body
                .split("call rt.elementGet\n")
                .slice(1)
                .map((s) => s.split("jmp ", 1)[0]!)
                .filter((s) => s.includes("add r11, rcx"));
            assert.equal(restores.length, 2);
        } else {
            assert.match(hot, /sub r10, r13[\s\S]*add r12, -1/);
            // The conditional store starts a separate block.
            assert.equal(hot.match(/add r11, rcx/g)?.length, 2);
        }
    });

const stamp = `
function stamp(a, start, base) {
    let i = start;
    for (; i >= base; i--) a[i - base] = i;
    return i;
}`;

test("782: row products and shifted dynamic strides preserve checked matrix reads", () => {
    const kernel = `
function matrixRead(view, row, width, start, end) {
    let sum = 0;
    for (let i = start; i < end; i++) {
        sum += view[row * width + i] + view[i * width + row];
    }
    return sum;
}`;
    const fn = compileToIR(kernel).functions.find(
        (f) => f.name === "matrixRead",
    )!;
    assert.equal(
        fn.blocks
            .flatMap((b) => b.operations)
            .filter(
                (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
            ).length,
        1,
    );
    const reads = fn.blocks
        .flatMap((b) => b.operations)
        .filter(
            (op) =>
                op.kind === "property" &&
                op.unchecked &&
                op.typedAccess?.scalarOnly,
        );
    assert.equal(reads.length, 2);

    const source =
        kernel +
        `
const data = new Int32Array([101, 10, -7, 20, 30, -5, 40, 50, 60, 70, -99]);
const view = data.subarray(1, 10);
for (const args of [[1, 3, 0, 3], [2, 3, 0, 3], [-0, 3, -0, 3], [0, 0, 0, 3],
        [1, 3, 0, 4], [-1, 3, 0, 3], [0, 2.5, 0, 3], [0, 131073, 0, 1],
        [2 ** 33, 2 ** 17, 0, 1], [2 ** 33, 2 ** 33, 0, 1], [1, 3, 3, 3]]) {
    console.log(matrixRead(view, args[0], args[1], args[2], args[3]));
}
let order = "";
const row = {valueOf(){order += "r"; return 1}};
const width = {valueOf(){order += "w"; return 3}};
console.log(matrixRead(view, row, width, 0, 3), order);
console.log(matrixRead({0: 11, 1: 22, 2: 33, 3: 44}, 1, 2, 0, 2));
function rowOnly(view, row, width, start, end) {
    let sum = 0;
    for (let i = start; i < end; i++) sum += view[row * width + i];
    return sum;
}
console.log(rowOnly(view, 1, 3, 0, 3));
console.log(rowOnly(view, 2 ** 32, 2 ** 32, 0, 1));
`;
    const oracle = runOracle(source);
    assert.equal(oracle.status, 0, oracle.stderr);
    for (const gcStress of [false, true]) {
        const actual = runOnHost(source, { gcStress });
        assert.equal(actual.status, 0, actual.stderr);
        assert.equal(actual.stdout, oracle.stdout, `gcStress=${gcStress}`);
    }
});

test("782: dynamic start and final step checks belong only to the guarded copy", () => {
    const f = compileToIR(stamp).functions.find((fn) => fn.name === "stamp")!;
    const guard = f.blocks.find((b) =>
        b.operations.some(
            (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
        ),
    )!.terminator;
    assert.ok(guard.kind === "branch");
    const iv = f.representations!.find((l) => l.header === guard.yes)!
        .induction[0]!;
    assert.equal(iv.int32, false);
    assert.deepEqual(iv.entryCheck, { min: -(2 ** 31) + 1, checkStart: true });
    assert.ok(
        !f.representations!.some(
            (l) => l.header === guard.no && l.induction.length,
        ),
    );
    const body = functionAssembly(stamp);
    const entry = body.slice(
        body.indexOf("call rt.typedLoopGuard"),
        body.search(/\.block\.\d+\.r:/),
    );
    assert.match(
        entry,
        /movq r10, xmm1\n.*cmp r10, \[rbp.*\n.*jne .*\.generic/,
    );
    assert.match(entry, /movsxd r10, eax\n.*cmp rax, r10\n.*jne .*\.generic/);
    assert.match(entry, /cmp rax, -0x7fffffff\n.*jl .*\.generic/);
    for (const changed of [
        stamp.replace("i--", "i--, i--"),
        stamp.replace("i--", "i--, base++"),
        stamp.replace("= i;", "= observe(i);"),
    ])
        assert.doesNotMatch(
            functionAssembly(changed),
            /call rt\.typedLoopGuard/,
        );
});

test("782: affine conditional stores, live inputs and guard misses agree with Node", () => {
    const source =
        sweep +
        blend +
        stamp +
        `
for (const C of [Int32Array, Uint32Array, Uint8Array, Float64Array]) {
    const a = new C([17, -2147483648, 2147483647, -3, 4294967295, 1, 18]);
    console.log(sweep(a.subarray(1, 6), 5).join());
}
console.log(sweep(new Float64Array([NaN, Infinity, -Infinity, -0, 2 ** 64]), 5).join());
console.log(sweep(new Int32Array([5, 2]), 4).join());
try { sweep(new BigInt64Array(3), 3); } catch (e) { console.log(e.name); }
console.log(blend([0, 2, 1, 0, 4], [-9, 3, 4, -2147483648, -Infinity], 6).join());
for (const [start, base] of [[-0, 0], [2, -0], [2, 1], [1, 2], [4, 1],
        [2147483648, 2147483647], [-2147483647, -2147483648], [2.5, 1.5], ["2", 0]]) {
    const a = new Float64Array(3);
    console.log(stamp(a, start, base), a.join(), Object.is(a[0], -0));
}
function retain(a, b, n) {
    for (let k = 0; k < n; k++) {
        const x = a[k], y = b[k];
        if (x > y) a[k] = x; else a[k] = y;
        b[k] = x;
    }
}
const a = new Float64Array([-0, 2, 3, NaN]), b = new Float64Array([0, 5, -3, 1]);
retain(a, b, 4);
console.log(a.join(), b.join(), Object.is(a[0], -0), Object.is(b[0], -0));
function choose(out, extra, start, d) {
    for (let k = start; k >= d; k--) {
        const v = out[k - d];
        if (v < 0) out[k] = v;
        else out[k] = extra[k];
    }
}
const out = new Int32Array([9, -1, 0]);
choose(out, {get 2(){throw Error("unchosen")}, get 1(){return 7}}, 2, 1);
console.log(out.join());
const Original = Int32Array;
let state, events = "";
globalThis.Int32Array = function() { return state; };
for (const shift of [0, 1, 4]) {
    const data = new Original([77, 1, 2, -3, 4, 5, 6, 7, 8, 88]);
    state = data.subarray(1, 5);
    sweep(shift ? data.subarray(1 + shift, 5 + shift) : state, 4);
    console.log(data.join());
}
state = new Float64Array([-0, -0, -0]);
console.log(sweep(new Float64Array([0, 0, 0]), 3).join(), Object.is(state[0], -0));
state = {get 1(){events += "a"; return 2}, get 0(){events += "b"; return 5},
    set 0(v){events += "w" + v}};
const input = {get 0(){events += "c"; return 1}, get 1(){events += "d"; return 4}};
sweep(input, 2);
console.log(events);
globalThis.Int32Array = Original;
`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, expected, `gcStress=${gcStress}`);
    }
});

const stencil = `
function stencil(buffer, n, gain) {
    const data = new Int32Array(buffer, 4, n);
    for (let gap = 1; gap < n; gap++) {
        for (let i = 0; i < n - gap; i++) {
            data[i] = data[i + gap] + data[i] * gain;
        }
    }
    return data;
}`;

test("782: a checked local view avoids per-element kind dispatch in the inner loop", () => {
    const hot = registerCopy(stencil);
    assert.doesNotMatch(hot, /\$elementOther\$|cmp r9, 9/);
    assert.equal(hot.match(/mov r11, \[r11\+/g)?.length, 1);
    assert.equal(hot.match(/add r11, rcx/g)?.length, 1);
    assert.equal(hot.match(/movsxd rax, dword \[r11\+rax\*4\]/g)?.length, 2);
    assert.equal(hot.match(/mov \[r11\+rax\*4\], r10d/g)?.length, 1);
    assert.match(hot, /mulsd [\s\S]*addsd /);
    assert.match(hot, /\$elementSlow\$/, "overflow still has a slow store");

    if (process.env.NONA_GC_STRESS !== "off") {
        const stress = firstRegisterCopy(
            functionAssembly(stencil, "js.fn.0", true),
        );
        assert.match(stress, /call rt\.collect/);
        assert.equal(stress.match(/add r11, rcx/g)?.length, 3);
    }
    const unknown = registerCopy(
        stencil.replace("new Int32Array(buffer, 4, n)", "buffer"),
    );
    assert.equal(unknown.match(/\$elementOther\$/g)?.length, 3);
    assert.equal(unknown.match(/add r11, rcx/g)?.length, 3);
    const calls = functionAssembly(stencil.replace("* gain", "* gain()"));
    assert.doesNotMatch(calls, /call rt\.typedLoopGuard/);
    assert.match(calls, /call rt\.elementGet/);
});

test("782: a guarded view reloads after a slow store and matches Node at nonzero offsets", () => {
    const update = `
function update(buffer, n, gap, input) {
    const a = new Int32Array(buffer, 4, n);
    for (let i = 0; i < n - gap; i++) {
        a[i] = a[i] - input[i];
        a[i] = a[i + gap] - a[i];
    }
}`;
    const hot = registerCopy(update);
    assert.equal(hot.match(/add r11, rcx/g)?.length, 2);
    assert.equal(hot.match(/mov \[r11\+rax\*4\], r10d/g)?.length, 2);
    assert.match(
        hot,
        /cmp r10, rcx\n.*je .*\$elementSlow\$[\s\S]*add r11, rcx/,
    );

    const source =
        update +
        `
for (const C of [Int16Array, Uint32Array, Float32Array, Float64Array]) {
    const words = new Int32Array([77, 2147483647, -2147483648, 5, -7, 3, 88]);
    const input = new C([99, -1, 4294967295, NaN, Infinity, 33]);
    update(words.buffer, 5, 1, input.subarray(1, 5));
    console.log(words.join());
}
// A short input and a shifted overlap both miss the outer guard.
const words = new Int32Array([77, -4, 3, 1, -9, 11, 88]);
for (const input of [new Int16Array([7, 2]), words.subarray(0, 4)]) {
    update(words.buffer, 5, 1, input);
    console.log(words.join());
}`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, expected, `gcStress=${gcStress}`);
    }
});

const rescale = (type: string) => `
function rescale${type}(values, divisor) {
    const view = new ${type}(values);
    for (let i = 0; i < 3; i++) view[i] = view[i] / divisor;
    return view;
}`;

test("782: a kind miss has a boxed loop even with a constant bound", () => {
    const body = functionAssembly(rescale("Uint32Array"));
    const entry = body.slice(0, body.search(/\.block\.\d+\.r:/));
    assert.match(
        entry,
        /call rt\.typedLoopGuard[\s\S]*cmp rax, 6\n.*jne .*\.generic\n/,
    );
    assert.match(
        body,
        /mov eax, \[r11\+rax\*4\][\s\S]*\.generic:[\s\S]*\$elementOther\$/,
    );
    const redefined = rescale("Uint32Array")
        .replace("const view", "let view")
        .replace("for (let", "if (divisor < 0) view = values; for (let");
    assert.match(registerCopy(redefined), /\$elementOther\$/);
});

test("782: local view kinds, conversion misses and replaced constructors agree with Node", () => {
    const types = [
        "Uint8Array",
        "Uint32Array",
        "Int32Array",
        "Float32Array",
        "Float64Array",
    ];
    const source =
        stencil +
        types.map(rescale).join("") +
        `
for (const scale of [${types.map((t) => "rescale" + t).join(",")}]) {
    for (const divisor of [3, -2, 0, NaN, 1e-30]) {
        const view = scale([4294967295, -2147483648, 0], divisor);
        console.log(view.join(), Object.is(view[2], -0));
    }
}
const original = Int32Array;
function combine(buffer, input) {
    const out = new Int32Array(buffer, 4, 4);
    for (let i = 0; i < 4; i++) out[i] = out[i] / 2 + input[i];
}
for (const offset of [0, 1, 5]) {
    const words = new original([21, 4, -2, 8, 12, 3, 5, 6, 9]);
    combine(words.buffer, words.subarray(offset, offset + 4));
    console.log(words.join());
}
for (const gain of [-1.5, 2 ** 33, -(2 ** 63), NaN, Infinity]) {
    const words = new original([99, 1, 2147483647, -3, -2147483648, 7, 88]);
    stencil(words.buffer, 5, gain);
    console.log(words.join());
}
// A replacement can return another fixed layout, a shorter view, a
// BigInt view, or an ordinary object with observable element accesses.
let replacement, events = "";
globalThis.Int32Array = function () { return replacement; };
for (const view of [new Float64Array([-0, -0, 3.25, 9.5]),
                    new Uint32Array([4294967295, 2, 3, 4]),
                    new original([9, 8]), new BigInt64Array(4),
                    {get 0(){events += "r"; return 3}, set 0(v){events += v}, 1:4, 2:5, 3:6}]) {
    replacement = view;
    try {
        const result = stencil(null, 4, 0.5);
        console.log(result[0], result[1], result[2], events);
    } catch (e) { console.log(e.name); }
}
globalThis.Int32Array = original;
`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, expected, `gcStress=${gcStress}`);
    }
});

test("782: word loads, exact products and low-word stores stay in GPRs", () => {
    for (const factor of [3, 11]) {
        const name = "words" + factor;
        const body = (scale: number) =>
            `function remap${factor}(${name}){for(let lane=0;lane<6;lane++)${name}[lane]=(${name}[lane]*${scale}+9)>>>0}`;
        const fast = registerCopy(body(factor));
        assert.match(fast, /mov r1[3-5]d, \[r11\+rax\*4\]/);
        assert.match(fast, /imul r10, r11/);
        assert.match(fast, /mov \[r11\+rax\*4\], r1[3-5]d/);
        assert.doesNotMatch(fast, /cvttsd2si|mulsd/);
        const wide = registerCopy(body(2 ** 27));
        assert.doesNotMatch(wide, /imul /);
        assert.match(wide, /mulsd /);
    }
});

test("782: a narrowed index also supplies the typed store value", () => {
    const source = `
function scatter(a) {
    for (let i = 0; i < 4; i++) {
        const k = i * 2;
        a[k] = k;
    }
}
for (const a of [new Int32Array(8), new Float64Array(8)]) {
    a.fill(-1);
    scatter(a);
    console.log(a.join());
}`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, expected, `gcStress=${gcStress}`);
    }
});

test("782: nested typed arithmetic and ordered selections stay in the register copy", () => {
    const loop = registerCopy(
        "function project(data){for(let row=0;row<2;row++)for(let col=0;col<3;col++){let p=row*3+col;let y=data[p];if(y<=0)data[p]=y;else data[p]=y*0.5}}",
    );
    assert.match(loop, /mulsd xmm[2-4], /);
    assert.match(loop, /setae al/);
    assert.match(loop, /and r10, rax/);
    assert.doesNotMatch(loop, /cmp rax, 0xd\n/);
});

test("an f64AddChain loop keeps its counter in a register", () => {
    const loop = registerCopy(
        "function f(t, n) { let s = 0; for (let i = 0; i < n; i++) s = s + t[i & 1023]; return s; }\nconsole.log(f(new Float64Array(1024), 10));\n",
    );
    // i < n compares integers, i++ is an add, i & 1023 and the typed-array
    // index use the register: no cvttsd2si round trip on the counter.
    assert.match(loop, /cmp r12, r13/);
    assert.match(loop, /add r12, 1\n/);
    assert.match(loop, /mov r10, r12/);
    assert.doesNotMatch(loop, /cvttsd2si/);
});

test("double accumulators stay in XMM registers without tag tests", () => {
    const loop = registerCopy(
        "function f(n) { let s = 0, q = 1; for (let i = 0; i < 1000; i++) { s = s * 0.5 + i; q = q / 3 - s; } return s + q + n; }\nconsole.log(f(1));\n",
    );
    assert.match(loop, /mulsd xmm[2-4], /);
    assert.match(loop, /subsd xmm[2-4], /);
    assert.doesNotMatch(loop, /cmp rax, 3/);
    assert.doesNotMatch(loop, /cvttsd2si/);
    assert.doesNotMatch(loop, /rt\.collect/);
});

test("register loops match Node.js on NaN, infinities, -0 and int32 bounds", () => {
    const source = `function chain(t, n) { let s = 0; for (let i = 0; i < n; i++) s = s + t[i & 1023]; return s; }
function mulx4(t, n) { let p0 = 1, p1 = 1, p2 = 1, p3 = 1;
  for (let i = 0; i < n; i += 4) { p0 = p0 * t[i & 1023]; p1 = p1 * t[(i + 1) & 1023]; p2 = p2 * t[(i + 2) & 1023]; p3 = p3 * t[(i + 3) & 1023]; }
  return p0 * p1 * (p2 * p3); }
function dbl(n) { let s = 0, q = 1; for (let i = 0; i < n; i++) { s = s * 0.5 + i; q = q / 3 - s; } return s + "," + q; }
function negz(n) { let z = -0; for (let i = 0; i < n; i++) z = z * 1; return Object.is(z, -0); }
function nan(n) { let x = 0; for (let i = 0; i < n; i++) x = x + 0 / 0; return x; }
function inf(n) { let x = 1; for (let i = 0; i < n; i++) x = x * 1e300; return x; }
function big(n) { let c = 0; for (let i = 2147483640; i < n; i++) c = c + (i & 7); return c; }
function sum(n) { let c = 0; for (let i = 0; i < n; i++) c += i; return c; }
function half(n) { let c = 0; for (let i = 0.5; i < n; i++) c += i; return c; }
function down(n) { let c = 0; for (let i = n; i > 0; i--) c = c ^ i; return c; }
function brk(n) { let i = 0; for (; i < n; i++) { if ((i & 15) === 9) break; } return i; }
function thr(n) { let i = 0; try { for (; i < n; i++) { if (i === 5) throw new Error("x" + i); } } catch (e) { return e.message + i; } return i; }
function alloc(n) { let s = 0; const a = []; for (let i = 0; i < n; i++) { s = s + i * 0.25; a.push({ v: s }); } return a.length + ":" + s + ":" + a[n - 1].v; }
const t = new Float64Array(1024);
for (let j = 0; j < 1024; j++) t[j] = 1 + (j % 7) / 1e6;
console.log(chain(t, 5000), mulx4(t, 4000), dbl(50), negz(10), nan(3), inf(5));
console.log(big(2147483650), big(2147483648.5), sum(100), sum(10.5), sum(NaN), sum("12"), sum(2 ** 31 + 3 > 0 ? 7 : 0));
console.log(half(10), down(100), down(-3), brk(100), thr(100), alloc(300));
console.log(chain([1, 2, 3], 10), chain("abc", 3), chain(t, 0));`;
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("720: the nested matrix register copy keeps k but still checks every receiver", () => {
    const loop = registerCopy(nestedMatrix);
    assert.match(loop, /cmp r12, r13/);
    assert.match(loop, /add r12, 1\n/);
    assert.equal(
        (loop.match(/cmp rax, 0xd\n/g) ?? []).length,
        4,
        "four typed receiver probes for a[row][k] * b[k][column]",
    );
    assert.equal(
        (loop.match(/cmp rax, r9\n/g) ?? []).length,
        4,
        "four inline bounds tests",
    );
    assert.match(loop, /mulsd xmm0, /);
    assert.match(loop, /addsd xmm0, /);
    assert.match(
        loop,
        /cmp rax, 3\n/,
        "element and accumulator tags are still reloaded",
    );
    assert.match(
        loop,
        /cvtsi2sd xmm5, r12/,
        "live counter write-back at the safepoint",
    );
    assert.match(loop, /call rt.collect/);
});

test("720: a call changing the captured counter observes the same cell as the loop", () => {
    const source = capturedCounter + "\nconsole.log(f());";
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "5\n");
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("720: nested matrix values and row mutations retain generic semantics", () => {
    const source =
        nestedMatrix +
        `
function show(a,b,n){try{const r=f(a,b,n);console.log(r,Object.is(r,-0))}catch(e){console.log(e.name)}}
show([[1,2],[3,4]],[[5,6],[7,8]],2);
show([[1,2],[3,4]],[[5,6],[7,8]],1.5);
show([new Float64Array([1,-0]),[NaN,1]],[[1,2],[3,4]],2);
show([[-0]],[[1]],1);
show([[2**31]],[[2**32]],1);
show([[1],[2]],[[3],[4]],2);
show([[1]],[[2]],3);
const a=[[1,2],[3,4]],b=[[5,6],[7,8]];
Object.defineProperty(a,0,{get(){b[1]=[9,10];return [1,2]}});
show(a,b,2);
const right=[[1,2],[3,4]],left=[[{valueOf(){right[1].length=0;return 2}},1],[1,2]];
show(left,right,2);
`;
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("720: constant-bound guarded register loops omit receiver, bounds and index conversions", () => {
    const source =
        "function f(a){let s=0;for(let i=0;i<8;i++)s+=a[i]*a[i];return s}";
    const loop = registerCopy(source);
    assert.match(loop, /cmp r12, 8\n/);
    assert.match(loop, /add r12, 1\n/);
    assert.doesNotMatch(loop, /cmp rax, 0xd\n|cmp rax, r9\n|cvttsd2si/);
    const scalarCases = `
        function reduceWords(data){for(let u=0;u<4;u++)data[u]=(data[u]*5+7)>>>0}
        function clip(input){for(let p=0;p<4;p++){const v=input[p];input[p]=v>=1?v:1}}
    `;
    // Compile the shared emitter for all targets. Execution is runOnHost below
    // and the hosted platform probes, not inferred from successful linking.
    for (const target of supportedNativeTargets) {
        const result = compile(source + scalarCases + packedProbe, {
            fileName: "/app.js",
            target,
            printAsm: target.endsWith("x64"),
        });
        assert.ok(
            result.ok,
            `${target}: ${JSON.stringify(result.ok ? [] : result.diagnostics)}`,
        );
        assert.ok(result.image.length > 0);
        if (target.endsWith("x64")) {
            assert.match(result.assembly!, /rt\.typedLoopGuard/);
            const asm = result.assembly!;
            assert.match(
                asm,
                /cpuid[\s\S]*and rcx, 0x1c000000[\s\S]*xgetbv[\s\S]*and rax, 6[\s\S]*cpuid[\s\S]*and rbx, 0x20[\s\S]*vmovdqu/,
            );
            assert.match(
                asm,
                /vpmulld .*\n.*vpaddd .*\n.*vmovdqu \[r10\], ymm0/,
            );
            assert.match(asm, /vpcmpgtd [\s\S]*vpblendvb [\s\S]*add r8, -8/);
            assert.match(asm, /vcmppd [\s\S]*vpblendvb [\s\S]*add r8, -4/);
            assert.match(
                asm,
                /vmulpd [\s\S]*vaddpd [\s\S]*vzeroupper\n.*cvtsi2sd/,
            );
            assert.doesNotMatch(asm, /vfmadd/);
        }
    }
});

test("720: portable constant-bound execution probe agrees with Node under GC stress", () => {
    assert.equal(
        runOracle(constantBoundProbe).stdout,
        constantBoundProbeOutput,
    );
    const result = runOnHost(constantBoundProbe);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, constantBoundProbeOutput);
});

test("782: reject carry dependencies, inexact products and multiple writes", () => {
    const result = compile(
        `
    function wide(a){for(let i=0;i<32;i++)a[i]=(a[i]*134217729)>>>0}
    function sum(a){let s=0;for(let i=0;i<32;i++){s+=a[i];a[i]=s}return s}
    function two(a,b){for(let i=0;i<32;i++){a[i]=a[i]+1;b[i]=a[i]+1}}
    function carried(a){let x;for(let i=0;i<32;i++){x=a[i];a[i]=x+1}return x}
    function unused(a,x){for(let i=0;i<a.length;i++){x+1; a[i]=a[i]+1}}
    `,
        { fileName: "/app.js", target: "linux-x64", printAsm: true },
    );
    assert.ok(result.ok);
    assert.match(result.assembly!, /rt\.typedLoopGuard/);
    assert.doesNotMatch(result.assembly!, /ymm\d/);
});

test("782: packed shift scratch preserves constants across chunks", () => {
    const source = `
function shifted(a) {
    for(let i=0;i<16;i++) a[i]=(a[i]+1+2+3+4+10)>>1;
}
const a=new Int32Array(16);
shifted(a);
console.log(a.join());
`;
    const result = compile(source, {
        fileName: "/app.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    assert.match(result.assembly!, /vpsravd/);
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("782: ordered sums preserve cancellation, scalar tails and live broadcasts under register pressure", () => {
    const source = `
function up(a,n){let s=7;for(let i=0;i<n;i++)s+=a[i]*3;return s}
function down(a,n){let s=7;for(let i=n-1;i>=0;i--)s+=a[i]*3;return s}
function full(a,n){let s=3;for(let i=0;i<n;i++)s+=a[i]+1+2+3+4+5;return s}
function deep(a,n){let s=3;for(let i=0;i<n;i++)s+=a[i]+(a[i]+(a[i]+(a[i]+(a[i]+a[i]))));return s}
for(const C of [Float64Array,Int32Array,Uint32Array,Array]){
 const a=C.from([1e20,1,-1e20,2,3,4,5,6,7,8,9,-0,Infinity,-Infinity,NaN]);
 for(const n of [0,3,4,5,8,9,11,12,13,14,15,16])
    console.log(up(a,n),down(a,n),full(a,n),deep(a,n));
}
`;
    const result = compile(source, {
        fileName: "/sums.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    const code = result.assembly!;
    assert.match(code, /vpbroadcastq [\s\S]*vaddsd [\s\S]*jge .*\$packed\$/);
    // Both the deep expression and the five broadcasts can consume all
    // six volatile registers. Reuse the dead result only after its spill.
    assert.match(
        code,
        /vmovdqu \[.*\], ymm0\n.*vmovsd xmm0, \[.*\]\n.*vaddsd xmm0, xmm0, /,
    );
    const oracle = runOracle(source);
    assert.equal(oracle.status, 0, oracle.stderr);
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, oracle.stdout);
});

test("782: packed chunks and scalar tails agree with Node under GC stress, including AVX2 disabled", () => {
    assert.equal(runOracle(packedProbe).stdout, packedProbeOutput);
    const source =
        packedProbe +
        `
function shift(a,b,n){for(let i=0;i<n;i++)b[i]=a[i]+1}
function back(a,b){for(let i=15;i>=0;i--)b[i]=a[i]^17}
function offset(a,b){for(let i=0;i<9;i++)b[i]=(a[i+1]*3-4)|0}
function wide(a){for(let i=0;i<17;i++)a[i]=(a[i]*134217729)>>>0}
function unused(a,x){for(let i=0;i<a.length;i++){x+1; a[i]=a[i]+1}}
for (const x of [1n, Symbol("key"), 2]) {
    const a = new Int32Array(8);
    try { unused(a,x); } catch(e) { console.log(e.name); }
    console.log(a.join());
}
// Five temporaries precede the constants. Hoisted broadcasts must not
// overlap any temporary, even one already dead at the first constant.
function deep(a){for(let i=0;i<17;i++)a[i]=(a[i]+(a[i]+(a[i]+(a[i]+a[i])))+1+2+3+4)|0}
const many=new Int32Array(17);
many.fill(3);
deep(many);
console.log(many.join());
const buffer=new Int32Array(19);
for(const n of [0,1,7,8,9,16,17,17.5,21])console.log(mix(buffer,n), buffer.join());
const low=buffer.subarray(0,16),high=buffer.subarray(1,17);
shift(low,high,16);
console.log(buffer.join());
back(high,low);
console.log(buffer.join());
back(low,low);
offset(words,high);
console.log(buffer.join());
wide(words);
console.log(words.join());
const small=new Uint8Array(9);
mix(small,9);
console.log(small.join());
const z=new Float64Array([1,-0,Infinity,-Infinity,NaN,0,1,2,3]);
shift(z,z,9);
console.log(z.join());
`;
    const expected = runOracle(source).stdout;
    const saved = process.env.NONA_AVX2;
    try {
        for (const setting of ["auto", "off"]) {
            process.env.NONA_AVX2 = setting;
            const run = runOnHost(source, { gcStress: true });
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout, expected);
        }
        const result = compile(packedProbe, {
            fileName: "/app.js",
            target: "win32-x64",
            printAsm: true,
        });
        assert.ok(result.ok);
        assert.doesNotMatch(result.assembly!, /cpuid|xgetbv|ymm\d|vzeroupper/);
    } finally {
        if (saved === undefined) delete process.env.NONA_AVX2;
        else process.env.NONA_AVX2 = saved;
    }
});
