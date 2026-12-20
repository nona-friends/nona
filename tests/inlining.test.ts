import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { compileToIR } from "../src/compiler.js";
import { requireHostTarget } from "../src/target.js";
import { generate } from "../src/backend/x64/codegen.js";
import type { FunctionIR, ModuleIR, Operation } from "../src/ir/model.js";
import { record } from "./helpers/object-allocation-cases.js";
import { readFileSync } from "node:fs";
import {
    inlineDepthLimit,
    maxInlineCalleeSize,
    maxInlineCallerGrowth,
    maxInlineMethodTargets,
} from "../src/ir/inline.js";

// Guarded inlining of small known callees (#235): a direct call of a small
// plain function is replaced by its body behind the direct call's test, and
// the caller is folded again. Every program must behave exactly as before.
const agree = (source: string, options?: { gcStress?: boolean }) => {
    const run = runOnHost(source, options);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
};

const main = (ir: ModuleIR): FunctionIR =>
    ir.functions.find((fn) => fn.id === "js.main")!;
const operations = (fn: FunctionIR): Operation[] =>
    fn.blocks.flatMap((block) => block.operations);
const guards = (fn: FunctionIR) =>
    operations(fn).filter((op) => op.kind === "isFunctionCode");

test("inlined record: allocation disappears while guard, fallback and deferred reads remain", () => {
    const ir = compileToIR(record);
    assert.ok(
        operations(main(ir)).some(
            (op) => op.kind === "invoke" && op.direct === "js.fn.1",
        ),
        "call the optimized consumer instead of inlining its older allocating body",
    );
    const fn = ir.functions.find((f) => f.name === "work")!;
    const ops = operations(fn);
    assert.equal(ops.filter((op) => op.kind === "newObject").length, 0);
    assert.equal(guards(fn).length, 1);
    assert.ok(
        ops.some((op) => op.kind === "invoke" && op.direct === "js.fn.0"),
    );
    for (const key of ["x", "y"])
        assert.ok(
            ops.some((op) => op.kind === "property" && op.keyName === key),
            key,
        );
    for (const gcStress of [false, true]) agree(record, { gcStress });
});

test("inlined record: rebound getter fallback stays at each read, after intervening effects", () => {
    const source = `
let events = '';
function pair(x) { return {x, y: x + 1}; }
function work(n) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const p = pair(i), q = p;
        const x = q.x;
        events += '|';
        sum += x + p.x + q.y;
    }
    return sum;
}
console.log(work(3));
globalThis.pair = function(x) { return {get x(){events += 'x'; return events.length + x}, get y(){events += 'y'; return events.length + x}}; };
console.log(work(3), events);`;
    const fn = compileToIR(source).functions.find((f) => f.name === "work")!;
    assert.equal(guards(fn).length, 1);
    assert.equal(
        operations(fn).filter((op) => op.kind === "newObject").length,
        0,
    );
    for (const gcStress of [false, true]) agree(source, { gcStress });
});

test("inlined record: initializer order and throwing fallback are preserved", () => {
    const source = `
let events = '';
function step(x) { events += x; if (x === 7) throw x; return x; }
function pair(x) { return {x: step(x), y: step(x + 1), x: step(x + 2)}; }
function work(n) { const p = pair(n); return p.x + p.y; }
try { console.log(work(1), events); work(5); } catch(e) { console.log(e, events); }
globalThis.pair = function() { return {get x(){events += 'g'; throw 'getter'}, get y(){events += 'bad'; return 0}}; };
try { work(0); } catch(e) { console.log(e, events); }`;
    const fn = compileToIR(source).functions.find((f) => f.name === "work")!;
    assert.equal(guards(fn).length, 1);
    assert.equal(
        operations(fn).filter((op) => op.kind === "newObject").length,
        0,
    );
    for (const gcStress of [false, true]) agree(source, { gcStress });
});

test("inlined record: aliases at joins and alternating fallback generations", () => {
    const source = `
function pair(x) { return {x, y:x+1}; }
globalThis.original = pair;
globalThis.shared = {x:100,y:200};
globalThis.replacement = function(){return globalThis.shared};
function work(n) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
        globalThis.pair = i % 2 ? globalThis.replacement : globalThis.original;
        const p = pair(i);
        let q;
        if (i % 3) q = p; else q = p;
        sum += q.x;
        globalThis.shared.x += 1;
        sum += p.x + q.y;
    }
    return sum;
}
console.log(work(6));`;
    const fn = compileToIR(source).functions.find((f) => f.name === "work")!;
    assert.equal(guards(fn).length, 1);
    assert.equal(
        operations(fn).filter((op) => op.kind === "newObject").length,
        0,
    );
    for (const gcStress of [false, true]) agree(source, { gcStress });
});

test("inlined record: managed fields stay rooted across allocating calls", () => {
    const source = `
function pair(x) { return {x, y:x+1}; }
function pressure() { const a=[]; for(let i=0;i<8;i++)a.push({value:'v'+i}); return a.length; }
function work(text) { const p=pair(text); pressure(); return p.x+':'+p.y; }
console.log(work(['a','b','c'].join('')));
globalThis.pair=function(x){return {x, y:'fallback'+x};};
console.log(work(['d','e','f'].join('')));`;
    const fn = compileToIR(source).functions.find((f) => f.name === "work")!;
    assert.ok(guards(fn).some((op) => op.target === "js.fn.0"));
    assert.equal(
        operations(fn).filter(
            (op) => op.kind === "newObject" && op.keys?.join() === "x,y",
        ).length,
        0,
    );
    for (const gcStress of [false, true]) agree(source, { gcStress });
});

test("inlined record: CSV application removes the parseSale allocation only in summarize", () => {
    const source = readFileSync("bench/real/sales-summary.js", "utf8");
    const ir = compileToIR(source);
    const summarize = ir.functions.find((f) => f.name === "summarize")!;
    assert.equal(guards(summarize).length, 1, "parseSale is actually inlined");
    assert.equal(
        operations(summarize).filter((op) => op.kind === "newObject").length,
        0,
    );
    assert.equal(
        operations(ir.functions.find((f) => f.name === "parseSale")!).filter(
            (op) => op.kind === "newObject",
        ).length,
        1,
    );
    // Keep the native regression tiny. Full, unchanged input runs hosted.
    const tiny = source
        .replace("i < 2000", "i < 4")
        .replace("100 * SCALE", "1 * SCALE");
    const expected = JSON.parse(runOracle(tiny).stdout).check;
    for (const gcStress of [false, true]) {
        const result = runOnHost(tiny, { gcStress });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(JSON.parse(result.stdout).check, expected);
    }
});

test("greet('from Nona') folds to its string on the inlined path; the call is only the guard's fallback", () => {
    const fn = main(
        compileToIR(
            "function greet(name){return `Hello world, ${name}!`}console.log(greet('from Nona'))",
        ),
    );
    const ops = operations(fn);
    assert.ok(
        ops.some(
            (op) =>
                op.kind === "constant" &&
                op.value === "Hello world, from Nona!",
        ),
        "folded string",
    );
    assert.ok(
        !ops.some((op) => op.kind === "binary" || op.kind === "unary"),
        "no concatenation left",
    );
    const guard = fn.blocks.find(
        (block) =>
            block.terminator.kind === "branch" &&
            block.operations.at(-1)?.kind === "isFunctionCode",
    )!;
    assert.ok(guard, "guard block");
    const t = guard.terminator as Extract<
        typeof guard.terminator,
        { kind: "branch" }
    >;
    const calls = fn.blocks.filter((block) =>
        block.operations.some(
            (op) => op.kind === "invoke" && op.direct === "js.fn.0",
        ),
    );
    assert.deepEqual(
        calls.map((block) => block.id),
        [t.no],
        "only the fallback calls greet",
    );
});

test("strict inherited methods inline with the saved receiver and an unchanged fallback (#716)", () => {
    const ir = compileToIR(`
class Base { shared(x) { return this.w + x; } }
class A extends Base {} class B extends Base {} class C extends Base {}
function dispatch(o, x) { return o.shared(x) + 1; }
console.log(dispatch(new A(), 2), dispatch(new B(), 3), dispatch(new C(), 4));
`);
    const fn = ir.functions.find((f) => f.name === "dispatch")!;
    const ops = operations(fn);
    const guard = guards(fn)[0]!;
    assert.equal(
        guards(fn).length,
        1,
        "one inherited body, independent of receiver shapes",
    );
    const fallback = ops.find(
        (op): op is Extract<Operation, { kind: "invoke" }> =>
            op.kind === "invoke" && op.methodKey === "shared",
    )!;
    assert.equal(
        guard.callee,
        fallback.callee,
        "guard tests the saved lookup result",
    );
    assert.equal(
        ops.filter((op) => op.kind === "property" && op.keyName === "shared")
            .length,
        1,
    );
    assert.ok(
        ops.some(
            (op) =>
                op.kind === "property" &&
                op.keyName === "w" &&
                op.object === fallback.receiver,
        ),
        "currentThis remapped to original receiver",
    );
    assert.ok(!ops.some((op) => op.kind === "currentThis"));
    const g = fn.blocks.find((b) => b.operations.includes(guard))!;
    assert.equal(g.terminator.kind, "branch");
    if (g.terminator.kind === "branch") {
        const no = g.terminator.no;
        const miss = fn.blocks.find((b) => b.id === no)!;
        assert.ok(
            miss.operations.includes(fallback),
            "the miss retains the method call",
        );
    }
    const fragment = generate(ir).fragments.find((f) => f.name === fn.id)!;
    assert.equal(
        Object.keys(fragment.symbols).filter((s) =>
            s.includes("callbench.guard.hit$"),
        ).length,
        1,
        "emitted identity check",
    );
    assert.ok(
        fragment.fixups.some((f) => f.target === guard.target),
        "guard compares the candidate's code label",
    );
});

test("method target chains are bounded and keep a general fallback (#716)", () => {
    const ir = compileToIR(
        Array.from(
            { length: 6 },
            (_, i) => `class C${i} { area(x) { return this.w + x + ${i}; } }`,
        ).join("\n") +
            `function dispatch(o,x) { return o.area(x) * 2; } console.log(dispatch(new C0(),1));`,
    );
    const fn = ir.functions.find((f) => f.name === "dispatch")!;
    assert.equal(guards(fn).length, maxInlineMethodTargets);
    const fallbacks = operations(fn).filter(
        (op) => op.kind === "invoke" && op.methodKey === "area",
    );
    assert.equal(fallbacks.length, 1);
    assert.ok(
        guards(fn).every(
            (g) =>
                g.callee ===
                (fallbacks[0] as Extract<Operation, { kind: "invoke" }>).callee,
        ),
    );
});

test("strict object methods inline and cloned throws inherit the caller's handler (#716)", () => {
    const ir =
        compileToIR(`const o={m(x){'use strict';if(x)throw x;return this.w}};
        try { console.log(o.m(globalThis.error)); } catch(e) {console.log(e)} finally { console.log('done') }`);
    const fn = main(ir),
        g = guards(fn)[0]!;
    assert.ok(g, "object method guard");
    const guardBlock = fn.blocks.find((b) => b.operations.includes(g))!;
    assert.notEqual(guardBlock.exceptionTarget, undefined);
    const throws = fn.blocks.filter((b) => b.terminator.kind === "throw");
    assert.ok(
        throws.some((b) => b.exceptionTarget === guardBlock.exceptionTarget),
        "inline throw reaches the original catch",
    );
    const fallback = operations(fn).find(
        (op) => op.kind === "invoke" && op.methodKey === "m",
    )!;
    assert.equal(
        fn.blocks.find((b) => b.operations.includes(fallback))!.exceptionTarget,
        guardBlock.exceptionTarget,
    );
});

test("method inlining excludes captures, sloppy this, arguments, rest/defaults, handlers, super and recursion (#716)", () => {
    const ir = compileToIR(`
class A {
    args(){return arguments.length}
    rest(...r){return r.length}
    defaults(x=1){return x}
    handler(){try{return 1}catch(e){return 2}}
    recursive(n){return n ? 1+this.recursive(n-1) : 0}
}
class B extends A { parent(){return super.args()} }
function outer(x) { const o={ captured(){'use strict';return x} }; return o.captured()+1; }
const o={ sloppy(){return typeof this} };
function dispatch(a){ return a.args()+a.rest()+a.defaults()+a.handler()+a.recursive(2)+a.parent()+o.sloppy(); }
console.log(dispatch(new B()),outer(3));
`);
    assert.equal(
        guards(ir.functions.find((f) => f.name === "dispatch")!).length,
        0,
    );
    assert.equal(
        guards(ir.functions.find((f) => f.name === "outer")!).length,
        0,
    );
});

test("square(12) folds to 144 on the inlined path", () => {
    const ops = operations(
        main(
            compileToIR(
                "function square(x){return x*x}console.log(square(12))",
            ),
        ),
    );
    assert.ok(ops.some((op) => op.kind === "constant" && op.value === 144));
    assert.ok(!ops.some((op) => op.kind === "binary"));
});

test("inlining is off on request (coverage and call statistics)", () => {
    const ir = compileToIR(
        "function square(x){return x*x}console.log(square(12))",
        undefined,
        undefined,
        requireHostTarget(),
        { inline: false },
    );
    assert.equal(guards(main(ir)).length, 0);
});

test("a callee over the size budget is not inlined", () => {
    const terms = Array.from(
        { length: maxInlineCalleeSize + 5 },
        (_, i) => `x*${i + 2}`,
    ).join("+");
    const ir = compileToIR(
        `function big(x){return ${terms}}function small(x){return x+1}console.log(big(globalThis.n),small(globalThis.n))`,
    );
    const targets = guards(main(ir)).map(
        (op) => op.kind === "isFunctionCode" && op.target,
    );
    assert.deepEqual(targets, ["js.fn.1"]);
});

test("a chain of calls is inlined to the depth limit only", () => {
    const n = 10,
        source =
            Array.from(
                { length: n },
                (_, i) =>
                    `function f${i}(x){return ${i === n - 1 ? "x" : `f${i + 1}(x)`}+1}`,
            ).join("") + "console.log(f0(globalThis.n))";
    const ir = compileToIR(source),
        fn = main(ir);
    assert.equal(guards(fn).length, inlineDepthLimit);
    // The inlined body of f0 still calls f1, not guarded again.
    assert.ok(
        operations(fn).some(
            (op) => op.kind === "invoke" && op.direct === "js.fn.1",
        ),
    );
    assert.equal(
        ir.functions.reduce((count, f) => count + guards(f).length, 0),
        n,
        "main and f0..f8 each inline their own callee once",
    );
});

test("callees using arguments, new.target, closures or try are not inlined", () => {
    const ir = compileToIR(
        "function a(){return arguments.length}function b(){return new.target}function c(x){return ()=>x}function d(){try{return g()}catch(e){return 1}}function g(){return 2}" +
            "console.log(a(1),b(),c(1),d())",
    );
    assert.deepEqual(
        guards(main(ir)).map((op) => op.kind === "isFunctionCode" && op.target),
        [],
    );
    // d's call of g is inlined (inside d's try).
    const d = ir.functions.find((fn) => fn.name === "d")!;
    assert.equal(guards(d).length, 1);
});

test("each caller and the module have growth budgets", () => {
    const calls = Array.from({ length: 400 }, () => "f(globalThis.n)").join(
        ",",
    );
    const fn = main(
        compileToIR(`function f(x){return x*x+x*3-x/2+1}console.log(${calls})`),
    );
    const count = guards(fn).length;
    assert.ok(count > 0 && count < 400, String(count));
    assert.ok(count * 7 <= maxInlineCallerGrowth, String(count));
});

test("a reassigned callee takes the guard's fallback", () =>
    agree(String.raw`
const out=[];
function swap(){return 'first'}
out.push(swap());
swap=function(){return 'second'};out.push(swap());
function viaGlobal(a){return a+1}
out.push(viaGlobal(1));
globalThis.viaGlobal=(a)=>a*10;out.push(viaGlobal(2));
function k(){return 1}
let t=0;for(let i=0;i<6;i++){if(i===3)k=function(){return 100};t=t+k()}
out.push(t);
function bound(){return this.v}
bound=bound.bind({v:'bound'});out.push(bound());
console.log(out.join('|'));
`));

test("this, arguments and new.target of inlined and guarded callees", () =>
    agree(String.raw`
const out=[];
function sloppyThis(){return this===globalThis}
function strictThis(){'use strict';return this===undefined}
function typeThis(){'use strict';return typeof this}
function args(){return arguments.length}
function nt(){return new.target===undefined}
function me(){return typeof me}
out.push(sloppyThis(),strictThis(),typeThis(),args(1,2,3),args(),nt(),new nt() instanceof nt,me());
const o={m:sloppyThis,s:strictThis};out.push(o.m(),o.s());
function outer(){const fe=function self(){return self};return fe()===fe}
out.push(outer());
console.log(out.join('|'));
`));

test("a throwing callee reaches the caller's catch and finally", () =>
    agree(String.raw`
const out=[];
function thrower(x){if(x)throw new Error('boom'+x);return 'ok'}
try{out.push(thrower(0));out.push(thrower(1));out.push('not here')}catch(e){out.push(e.message)}finally{out.push('fin')}
try{try{thrower(2)}finally{out.push('inner')}}catch(e){out.push('outer '+e.message)}
function f(){try{return thrower(3)}catch(e){return 'caught '+e.message}finally{out.push('f fin')}}
out.push(f());
function bad(o){return o.x.y}
try{bad({})}catch(e){out.push(e instanceof TypeError)}
function tdz(){let r=y;let y=1;return r}
try{tdz()}catch(e){out.push(e.name)}
function hoisted(){var r=typeof v;var v=1;return r+v}
function hoistedRead(){var r=v;var v=2;return String(r)}
out.push(hoisted(),hoistedRead(),hoisted());
function missing(){return notDeclaredAnywhere}
try{missing()}catch(e){out.push(e.name)}
console.log(out.join('|'));
`));

test("arguments are evaluated once, in order, also when unused or extra", () =>
    agree(String.raw`
const log=[];
function e(v){log.push('e'+v);return v}
function two(a,b){return a+':'+b}
function none(){return 'none'}
function unused(a,b,c){return 'u'}
log.push(two(e(1)),two(e(2),e(3),e(4)),none(e(5),e(6)),unused(e(7)));
function mut(a){a=a+1;return a}
let x=5;log.push(mut(x),x);
function same(a){return a}
let y=1;y=same(y+1);log.push(y);
function swap2(a,b){return b+a}
let p='p',q='q';p=swap2(p,q);log.push(p,q);
console.log(log.join(','));
`));

test("recursion, function identity and properties of inlined callees", () =>
    agree(String.raw`
function fib(n){return n<2?n:fib(n-1)+fib(n-2)}
function rec(n){'use strict';if(n===0)return 'done';return rec(n-1)}
function wrap(n){return fib(n)}
function named(a,b){return a+b}
function even(n){return n===0?true:odd(n-1)}
function odd(n){return n===0?false:even(n-1)}
console.log(fib(16),rec(3000),wrap(10),named(1,2),named.name,named.length,named.toString());
console.log(String(named)===Function.prototype.toString.call(named),named===named,even(10),odd(7));
`));

test("callers in loops, nested functions and async functions", () =>
    agree(String.raw`
function add(a,b){return a+b}
function sq(x){return x*x}
function loop(n){let s=0;for(let i=0;i<n;i++)s=add(s,sq(i));return s}
function outer(){function inner(x){return x*2}let t=0;for(let i=0;i<5;i++)t=add(t,inner(i));return t}
async function af(){await null;return add(1,2)}
af().then(v=>console.log('async',v));
const o={m(){return add(this===o,1)}};
console.log(loop(10),outer(),o.m());
for(let i=0;i<3;i++)console.log(sq(i),add('s',i));
`));

test("stack overflow of unbounded recursion through an inlined callee is unchanged", () =>
    agree(
        String.raw`
function deep(n){return n===0?0:1+deep(n-1)}
function step(n){return deep(n)}
let caught=0;
for(let i=0;i<2;i++){try{step(1e8)}catch(e){if(e instanceof RangeError)caught++}}
try{step(1e8)}catch(e){}finally{console.log('finally ran')}
console.log(caught,step(1000));
`,
        { gcStress: false },
    ));

test("proper tail calls in an inlined callee still run at constant depth", () => {
    const run = runOnHost(
        `"use strict";function count(n,acc){if(n===0)return acc;return next(n,acc)}function next(n,acc){return count(n-1,acc+1)}console.log(count(2000000,0))`,
        { gcStress: false },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "2000000\n");
});

test("an inlined callee keeps the slots of its object and array literals", () =>
    agree(`
var x = { value: 5 };
function pair(o) { return [typeof o.value, 1, o.value]; }
function point(a, b) { return { a: a, b: b, c: "k" }; }
console.log(pair(x).join(), JSON.stringify(point(1, 2)), JSON.stringify(point("u", x)));
`));
