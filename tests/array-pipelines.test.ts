import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileToIR } from "../src/compiler.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { pipelineAllocationRun } from "./helpers/array-pipeline-counters.js";

const pure =
    "a.map(x => x * 2).filter(x => x % 3 === 0).reduce((acc, x) => acc + x, 0)";
const indexed =
    "a.map((x, i) => x * 2 + i).filter((x, i) => (x + i) % 3 === 0).reduce((acc, x, i) => acc + x + i, 0)";
function admissions(source: string, enabled = true) {
    return compileToIR(source, undefined, undefined, undefined, {
        inline: false,
        arrayPipelines: enabled,
    })
        .functions.flatMap((f) => f.blocks.flatMap((b) => b.operations))
        .filter(
            (o) => o.kind === "call" && o.target === "rt.arrayPipelineGuard",
        ).length;
}
function oracle(source: string, fragments: string[] = []) {
    const expected = runOracle(source).stdout;
    for (const fragment of fragments)
        assert.ok(expected.includes(fragment), fragment);
    for (const gcStress of [false, true]) {
        const actual = runOnHost(source, { gcStress });
        assert.equal(actual.status, 0, actual.stderr);
        assert.equal(actual.error, undefined);
        assert.equal(actual.stdout, expected, `gcStress=${gcStress}`);
    }
}

test("pipeline IR requires callback bodies, local definitions and unobservable intermediates", () => {
    for (const expression of [pure, indexed]) {
        const source = `function pipeline(a) { return ${expression}; }`;
        assert.equal(admissions(source), 1);
        assert.equal(admissions(source, false), 0);
    }
    assert.equal(
        admissions(`function pipeline(a) { return (${pure}) + (${indexed}); }`),
        2,
    );
    for (const file of ["bench/05_array.js", "bench/19_array_pipeline.js"])
        assert.equal(admissions(readFileSync(file, "utf8")), 1);
    const ir = compileToIR(
        `function pipeline(a) { return ${pure}; }`,
        undefined,
        undefined,
        undefined,
        { inline: false },
    );
    const fused = ir.functions.find((f) => f.name === "pipeline")!;
    const fallback = fused.blocks.find(
        (b) => b.operations.filter((o) => o.kind === "invoke").length === 3,
    )!;
    assert.ok(fallback, "the original three stages remain together");
    assert.equal(
        fallback.operations.filter((o) => o.kind === "property").length,
        3,
    );
    const guard = fused.blocks.find((b) =>
        b.operations.some(
            (o) => o.kind === "call" && o.target === "rt.arrayPipelineGuard",
        ),
    )!;
    assert.equal(
        guard.terminator.kind === "branch" && guard.terminator.no,
        fallback.id,
    );
    const rejected = [
        pure.replace("x * 2", "unknown(x)"),
        pure.replace("x * 2", "x.value"),
        pure.replace("x * 2", "x * captured"),
        pure.replace("x * 2", "(log.push(x), x * 2)"),
        pure.replace("x * 2", "this.factor * x"),
        pure.replace("x * 2", "arguments[0] * 2"),
        pure.replace("x * 2", "new Number(x) * 2"),
        pure.replace("x => x * 2", "(x, i, array) => array[i] * 2"),
        pure.replace(
            "x => x % 3 === 0",
            "(x, i, array) => (saved = array, true)",
        ),
        pure.replace(
            "(acc, x) => acc + x",
            "(acc, x, i, array) => acc + array[i]",
        ),
        pure.replace("x => x * 2", "x => { while (x) x--; return x; }"),
        pure.replace("x => x * 2", "(...xs) => xs[0] * 2"),
        pure.replace("x => x * 2", "x => { if (x) return x; return 0; }"),
        pure.replace("x => x * 2", "callback"),
        pure.replace("x => x * 2", "makeCallback()"),
        pure.replace("x => x * 2", "new Proxy(x => x * 2, {})"),
        pure.replace("acc + x, 0", "acc + x"),
        pure.replace("acc + x, 0", "acc + x, undefined"),
        pure.replace(".map(x => x * 2)", ".map(x => x * 2, {})"),
    ];
    for (const expression of rejected)
        assert.equal(
            admissions(
                `function pipeline(a, callback, captured) { return ${expression}; }`,
            ),
            0,
            expression,
        );
    assert.equal(
        admissions(`function pipeline(a, condition) {
        let callback; if (condition) callback = x => x * 2;
        return a.map(callback).filter(x => x > 0).reduce((a, b) => a + b, 0);
    }`),
        0,
    );
    assert.equal(
        admissions(`function pipeline(a) { const b = a.map(x => x * 2); saved = b;
        return b.filter(x => x > 0).reduce((a, b) => a + b, 0); }`),
        0,
    );
});

test("dense numeric pipelines preserve indices, accumulator order, NaN and signed zero", () =>
    oracle(`
function pipeline(a) { return ${pure}; }
function indexed(a) { return ${indexed}; }
function zero(a) { return a.map(x => x * 1).filter(x => x === 0).reduce((acc, x) => acc * x, -0); }
function nan(a) { return a.map(x => x / 0).filter(x => x !== 0).reduce((acc, x) => acc + x, 0); }
function attempted(a) { try { return ${pure}; } catch(e) { return e.name; } }
function multiple(a) { return (${pure}) + (${indexed}); }
console.log(pipeline([0,1,2,3,4,5,6]), indexed([0,1,2,3,4,5,6]), pipeline([]), pipeline([1,2]));
console.log(1 / zero([0]), 1 / zero([-0]), nan([0,1,-1]));
console.log(pipeline([0.5,1.5,3]), indexed([NaN,Infinity,-Infinity,-0,1.5]));
console.log(attempted([1,2,3]), attempted(null), multiple([0,1,2,3,4,5,6]));
`));

test("observable stages, throws and intermediate identity retain their original order", () =>
    oracle(
        `
const log = [];
console.log([1,2,3].map((x,i) => { log.push('m'+i); return x*2; })
    .filter((x,i) => { log.push('f'+i); return x>2; })
    .reduce((acc,x,i) => { log.push('r'+i); return acc+x; },0), log.join(','));
log.length=0;
try { [1,2,3].map((x,i) => { log.push('m'+i); if(i===2) throw 'late'; return x*2; })
    .filter((x,i) => { log.push('f'+i); return true; }).reduce((a,x)=>a+x,0); }
catch(e) { console.log(e, log.join(',')); }
let saved;
console.log([1,2,3].map(x=>x*2).filter((x,i,array)=>{ saved=array; if(i===0) array[2]=40; return true; })
    .reduce((a,x)=>a+x,0), saved.join(','));
console.log([1,2,3].map(x=>x*2).filter(x=>x>0)
    .reduce((a,x,i,array)=>{ if(i===0) array[2]=50; return a+x; },0));
const source=[1,2,3]; console.log(source.map((x,i)=>{ if(i===0) source.length=1; return x*2; })
    .filter(x=>true).reduce((a,x)=>a+x,0));
console.log([1,2,3].map(x=>x*2).filter((x,i,array)=>{ if(i===0) array.length=1; return true; }).reduce((a,x)=>a+x,0));
console.log([1,2,3].map(x=>x*2).filter(x=>true).reduce((acc,x,i,array)=>{ if(i===0) array.length=1; return acc+x; },0));
console.log([1,2].map(function(x){ return this.factor*x; }, {factor:3}).filter(x=>true).reduce((a,x)=>a+x,0));
const obj={ valueOf(){ log.push('coerce'); return 3; } };
console.log([obj].map(x=>x*2).filter(x=>x>0).reduce((a,x)=>a+x,0));
console.log([1,2,obj].map(x=>x*2).filter(x=>x>0).reduce((a,x)=>a+x,0), log.join(','));
log.length=0;
console.log([1,2].map(x=>{log.push('map'); return x*2;})
    .filter((log.push('filter argument'),x=>{log.push('filter');return true;}))
    .reduce((a,x)=>a+x,0),log.join(','));
for (const a of [[],[1,2]]) {
    try { console.log(a.map(x=>x*2).filter(x=>false).reduce((a,x)=>a+x)); } catch(e) { console.log(e.name); }
    console.log(a.map(x=>x*2).filter(x=>false).reduce((a,x)=>a+x,undefined));
}
console.log([1,2,3].map(x=>x*2).filter(x=>true).reduce((acc,x)=>acc+x));
console.log([1,2,3].map(x=>x*2).filter(x=>true).reduce((acc,x)=>acc+x,undefined));
try { [1,2,3].map(x=>x*2).filter((x,i)=>{ if(i===2) throw 'filter'; return true; }).reduce((a,x)=>a+x,0); } catch(e) { console.log(e); }
try { [1,2,3].map(x=>x*2).filter(x=>true).reduce((a,x,i)=>{ if(i===2) throw 'reduce'; return a+x; },0); } catch(e) { console.log(e); }
`,
        ["10 m0,m1,m2,f0,f1,f2,r0,r1\n", "late m0,m1,m2\n"],
    ));

test("admission is inert and rechecked after holes, descriptors, species, proxies and replacements", () =>
    oracle(`
function pipeline(a) { return ${pure}; }
console.log(pipeline([1,,3]), pipeline([1,undefined,3]));
const inherited=[1,,3]; Object.defineProperty(Array.prototype,'1',{ configurable:true, get(){ return 4; }, set(v){} });
console.log(pipeline(inherited)); delete Array.prototype[1];
Array.prototype[1]=4; const inheritedData=pipeline([1,,3]); delete Array.prototype[1]; console.log(inheritedData);
const own=[1,2,3]; Object.defineProperty(own,'1',{get(){ return 4; },configurable:true}); console.log(pipeline(own));
const events=[]; const species=[1,2,3]; species.constructor={ get [Symbol.species](){ events.push('species'); return Array; } };
console.log(pipeline(species),events.join(','));
class Custom extends Array {} class Input extends Array { static get [Symbol.species](){ events.push('custom'); return Custom; } }
console.log(pipeline(new Input(1,2,3)),events.join(','));
const proxy=new Proxy([1,2,3],{get(target,key,receiver){ events.push(String(key)); return Reflect.get(target,key,receiver); }});
console.log(pipeline(proxy),events.join(','));
const revoked=Proxy.revocable([1,2,3],{}); revoked.revoke();
try { pipeline(revoked.proxy); } catch(e) { console.log(e.name); }
const map=Array.prototype.map; Array.prototype.map=function(cb){ events.push('map'); return map.call(this,cb); };
const replaced1=pipeline([1,2,3]),replaced2=pipeline([3,6]); Array.prototype.map=map; console.log(replaced1,replaced2,events.join(','));
const filter=Array.prototype.filter; Object.defineProperty(Array.prototype,'filter',{get(){events.push('filter'); return filter;},configurable:true});
console.log(pipeline([1,2,3]),events.join(',')); Object.defineProperty(Array.prototype,'filter',{value:filter,writable:true,configurable:true});
const reduce=Array.prototype.reduce; Array.prototype.reduce=function(cb,initial){events.push('reduce'); return reduce.call(this,cb,initial);};
console.log(pipeline([1,2,3]),events.join(',')); Array.prototype.reduce=reduce;
const ownMethod=[1,2,3]; ownMethod.map=function(cb){events.push('ownMap');return [6];};
console.log(pipeline(ownMethod),events.join(','));
const constructor=Array.prototype.constructor; Array.prototype.constructor=function(n){events.push('constructor'); return new Array(n);};
console.log(pipeline([1,2,3]),events.join(',')); Array.prototype.constructor=constructor;
const descriptor=Object.getOwnPropertyDescriptor(Array,Symbol.species);
Object.defineProperty(Array,Symbol.species,{get(){events.push('globalSpecies'); return Array;},configurable:true});
console.log(pipeline([1,2,3]),events.join(',')); Object.defineProperty(Array,Symbol.species,descriptor);
const proto=Object.getPrototypeOf(Array.prototype); Object.setPrototypeOf(Array.prototype,new Proxy(proto,{get(t,k,r){events.push('proto');return Reflect.get(t,k,r);}}));
console.log(pipeline([1,2,3])); Object.setPrototypeOf(Array.prototype,proto);
`));

test("branch and loop entries cannot reuse facts from a different path or iteration", () =>
    oracle(`
function joined(a,flag) { let cb; if(flag) cb=x=>x*2; else cb=x=>x*3;
    return a.map(cb).filter(x=>x%3===0).reduce((a,x)=>a+x,0); }
console.log(joined([1,2,3],true),joined([1,2,3],false));
function guarded(a,flag) { if(flag) Array.prototype.map=function(cb){return [99];}; return ${pure}; }
const map=Array.prototype.map; const first=guarded([1,2,3],false),second=guarded([1,2,3],true); Array.prototype.map=map; console.log(first,second);
function loop(a) { let result=0; for(let i=0;i<3;i++) {
    if(i===1) Array.prototype.map=function(cb){return [99];};
    result+=${pure}; } return result; }
const loopResult=loop([1,2,3]); Array.prototype.map=map; console.log(loopResult);
`));

test("completed intermediate array and backing allocation counts are independent of timing", (t) => {
    const setup = "const a=[]; for(let i=0;i<24;i++) a.push(i);";
    const sample = (
        expression: string,
        disabled: boolean,
        gcStress = false,
        extra = "",
    ) => {
        const run = pipelineAllocationRun(setup + extra, expression, {
            disabled,
            gcStress,
        });
        assert.equal(run.status, 0, run.stderr.toString());
        return JSON.parse(run.stdout.toString());
    };
    for (const expression of [pure, indexed]) {
        const baseline = sample(expression, true),
            optimized = sample(expression, false);
        assert.equal(optimized.result, baseline.result);
        assert.equal(optimized.admissions, 1);
        assert.equal(optimized.arrays, 0);
        assert.equal(optimized.storage, 0);
        assert.equal(optimized.bytes, 0);
        assert.equal(baseline.arrays, 2);
        assert.ok(baseline.storage >= 2);
        assert.ok(baseline.bytes > 0);
        t.diagnostic(JSON.stringify({ expression, baseline, optimized }));
    }
    const stressed = sample(pure, false, true);
    assert.equal(stressed.admissions, 1);
    assert.equal(stressed.arrays, 0);
    for (const [expression, extra] of [
        [pure, "delete a[3];"],
        [pure, "a.constructor = { [Symbol.species]: Array };"],
        [pure, "a[23] = { valueOf() { return 23; } };"],
        [
            pure,
            "const originalMap=Array.prototype.map; Array.prototype.map = function(cb) { return originalMap.call(this,cb); };",
        ],
        [pure.replace("x * 2", "(seen++, x * 2)"), "let seen=0;"],
    ]) {
        const baseline = sample(expression!, true, false, extra),
            optimized = sample(expression!, false, false, extra);
        assert.equal(optimized.result, baseline.result);
        assert.equal(optimized.admissions, 0);
        assert.equal(optimized.arrays, baseline.arrays);
        assert.equal(optimized.storage, baseline.storage);
        assert.equal(optimized.bytes, baseline.bytes);
    }
    const repeated = pipelineAllocationRun(
        setup +
            `
function pipeline(a) { return ${pure}; }
function repeated(a) {
    const before=pipeline(a), original=Array.prototype.map;
    Array.prototype.map=function(cb) { return original.call(this,cb); };
    const after=pipeline(a); Array.prototype.map=original;
    return before+after;
}`,
        "repeated(a)",
    );
    assert.equal(repeated.status, 0, repeated.stderr.toString());
    const counts = JSON.parse(repeated.stdout.toString());
    assert.equal(
        counts.admissions,
        1,
        "only the call before replacement is admitted",
    );
    assert.equal(
        counts.arrays,
        2,
        "the call after replacement retains both generic intermediates",
    );
});
