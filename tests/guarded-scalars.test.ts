import assert from "node:assert/strict";
import { test } from "node:test";
import { compileToIR } from "../src/compiler.js";
import type { FunctionIR } from "../src/ir/model.js";
import { numberStates } from "../src/ir/numbers.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

function operations(source: string) {
    return compileToIR(source)
        .functions.find((f) => f.id === "js.fn.0")!
        .blocks.flatMap((b) => b.operations);
}

test("782: Number facts for guarded inputs reach only the checked path", () => {
    const ops = operations(
        "function step(a,n,d,v){for(let j=n;j>=d;j--){let x=a[j-d]+v;if(x>a[j])a[j]=x}return v+1}",
    );
    const binary = ops.filter((op) => op.kind === "binary");
    for (const operator of [">=", "-", "+", ">"]) {
        const matches = binary.filter((op) => op.operator === operator);
        assert.equal(matches.filter((op) => op.numeric).length, 1, operator);
        // The fallback and the addition after the join remain generic.
        assert.equal(matches.length, operator === "+" ? 3 : 2);
    }
    const checks = ops.filter(
        (op) => op.kind === "unary" && op.operator === "typeofIs:number",
    );
    assert.equal(checks.length, 1, "only the addend needs an extra check");
    const changed = operations(
        'function update(a,v){for(let j=0;j<4;j++){a[j]=a[j]+v;v="1"}}',
    );
    assert.deepEqual(
        changed
            .filter((op) => op.kind === "binary" && op.operator === "+")
            .map((op) => op.kind === "binary" && !!op.numeric),
        [false, false],
        "a primitive on entry may change to a string on the back edge",
    );
});

const addLoop = "for(let i=0;i<a.length;i++)a[i]=a[i]+v;";
const checked = 'if(typeof v!=="number")return;';

test("782: omit scalar admission only for Numbers on every loop entry", () => {
    for (const [body, checks, loops] of [
        [checked + addLoop, 0, 1],
        ["if(flag)v=+v;else v=1;" + addLoop, 0, 1],
        [checked + "try{flag()}catch{}" + addLoop, 0, 1],
        ['if(typeof v!=="number"){' + addLoop + "}", 1, 1],
        [checked + "v=other;" + addLoop, 1, 1],
        [checked + "if(flag)v=other;" + addLoop, 1, 1],
        ["if(flag)v=+v;" + addLoop, 1, 1],
        [
            checked +
                "switch(flag){case 0:case 1:case 2:case 3:break;default:v=other}" +
                addLoop,
            1,
            1,
        ],
        [checked + "try{v=other;flag();v=1}catch{}" + addLoop, 1, 1],
        [checked + `for(let k=0;k<2;k++){${addLoop}v=other;}`, 1, 1],
        [checked + addLoop + "v=other;" + addLoop, 1, 2],
        [addLoop + addLoop, 2, 2],
    ] as const) {
        const ops = operations(`function f(a,v,other,flag){${body}}`);
        const admission = ops.filter(
            (op) => op.kind === "unary" && op.operator === "typeofIs:number",
        );
        assert.equal(admission.length, checks, body);
        const adds = ops
            .filter((op) => op.kind === "binary")
            .filter((op) => op.operator === "+");
        assert.equal(adds.filter((op) => op.numeric).length, loops, body);
        assert.equal(adds.filter((op) => !op.numeric).length, loops, body);
    }
});

test("782: a runtime handler can bypass a Number assignment before a join", () => {
    // The handler is installed and popped in the same block. Its target
    // has no incoming terminator or block-wide exceptionTarget edge.
    const fn: FunctionIR = {
        id: "js.fn.0",
        name: "caught",
        parameterCount: 2,
        localCount: 2,
        slotCount: 4,
        maxArguments: 0,
        handlerCount: 1,
        blocks: [
            {
                id: 0,
                operations: [
                    { kind: "pushHandler", index: 0, target: 1, error: 2 },
                    { kind: "invoke", callee: 0, arguments: [], dest: 3 },
                    { kind: "popHandler" },
                    { kind: "constant", dest: 1, value: 1 },
                ],
                terminator: { kind: "jump", target: 2 },
            },
            { id: 1, operations: [], terminator: { kind: "jump", target: 2 } },
            { id: 2, operations: [], terminator: { kind: "return", value: 1 } },
        ],
    };
    const entry = numberStates(fn);
    assert.ok(!entry[2]!.has(1));
});

const walks = `
function walk(a,n,base,delta,stride,offset){
 let s=0;
 for(let i=0;i<n-delta;i++)s+=a[base+i-offset]+a[i*stride];
 return s;
}
function scale(a,factor){for(let i=0;i<a.length;i++)a[i]=factor*a[i]}
`;

function guardFacts(f: FunctionIR) {
    const guards = f.blocks.filter((b) =>
        b.operations.some(
            (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
        ),
    );
    assert.equal(guards.length, 1, f.name);
    const { operations, terminator } = guards[0]!;
    const call = operations.at(-1);
    assert.ok(
        call?.kind === "call" &&
            call.target === "rt.typedLoopGuard" &&
            terminator.kind === "branch" &&
            terminator.condition === call.dest,
    );
    const states = numberStates(f);
    const at = (id: number) => states[f.blocks.findIndex((b) => b.id === id)]!;
    return {
        args: call.arguments,
        fast: at(terminator.yes),
        fallback: at(terminator.no),
    };
}

test("782: scalar admission leaves unrelated primitive checks in the view guard", () => {
    const f = compileToIR(`function f(a,v,w,x){
        ${checked}
        for(let i=0;i<a.length;i++)a[i]=a[i]+v+a[i]*w+x;
    }`).functions.find((fn) => fn.name === "f")!;
    const { args, fast, fallback } = guardFacts(f);
    const checks = f.blocks.flatMap((b) =>
        b.operations.flatMap((op) =>
            op.kind === "unary" && op.operator === "typeofIs:number"
                ? [op.argument]
                : [],
        ),
    );
    assert.deepEqual(checks, [2], "only w needs a Number test");
    assert.deepEqual(args.slice(4), [3], "only x needs a primitive check");
    assert.ok(fast.has(1) && fast.has(2) && !fast.has(3));
    assert.ok(fallback.has(1) && !fallback.has(2) && !fallback.has(3));
});

test("782: guard facts distinguish wide index inputs from a length receiver", () => {
    const ir = compileToIR(walks);
    for (const name of ["walk", "scale"]) {
        const f = ir.functions.find((fn) => fn.name === name)!;
        const { fast, fallback } = guardFacts(f);
        assert.ok(!fast.has(0), "the view is never a Number");
        for (let i = 1; i < f.parameterCount; i++) {
            assert.ok(fast.has(i), name + " checked parameter " + i);
            assert.ok(!fallback.has(i), name + " fallback parameter " + i);
        }
    }
});

const inlined = `
function add(a,n){for(let i=0;i<n;i++)a[i]=a[i]+n}
function caller(items,spare,limit){add(items,limit);return spare+1}
`;

test("782: inlined guard proves the remapped bound only on success", () => {
    const caller = compileToIR(inlined).functions.find(
        (f) => f.name === "caller",
    )!;
    const { args, fast, fallback } = guardFacts(caller);
    const bound = args[2]!;
    assert.ok(bound >= caller.parameterCount, "fresh slot for the inlined n");
    assert.ok(fast.has(bound));
    assert.ok(!fallback.has(bound));
    assert.ok(!fast.has(1), "callee slot 1 is the caller's live spare");
    assert.ok(!fast.has(args[3]!), "the remapped view is not numeric");
});

test("782: scalar input guards preserve ordered updates, coercions and cold stores", () => {
    const source =
        walks +
        inlined +
        `
function twice(a,v,other,flag){
 ${checked}
 ${addLoop}
 if(flag)v=other;
 ${addLoop}
}
function recover(a,v,other,fn){
 ${checked}
 try{v=other;fn();v=1}catch{}
 ${addLoop}
}
for(const a of [[1,2],new Int32Array([1,2])]){
 twice(a,2,"3",true);console.log(a.join());
 twice(a,"2",1,false);console.log(a.join());
 recover(a,2,"4",()=>{throw 0});console.log(a.join());
 recover(a,2,"4",()=>{});console.log(a.join());
 console.log(caller(a,"s",2),a.join());
 console.log(caller(a,"s","2"),a.join());
}
function relax(a,n,d,v){
 for(let j=n;j>=d;j--){const x=a[j-d]+v;if(x>a[j])a[j]=x}
}
function update(a,v){for(let j=0;j<4;j++){a[j]=a[j]+v;v="1"}}
function combine(a,b,x,y){
 for(let i=0;i<4;i++){
  const u=a[i]+x,v=y*b[i],w=b[i]+x,z=a[i]-y;
  b[i]=(u-v)+(w-z);
 }
}
function show(a,n,d,v){
 try{relax(a,n,d,v)}catch(e){console.log(e.name)}
 console.log(a.join(),Object.is(a[1],-0));
}
for(const C of [Int32Array,Float64Array,Uint16Array,Uint8ClampedArray]){
 const data=new C([99,4,0,1,0,2,88]), view=data.subarray(1,6);
 for(const v of [3,0.5,2**31,2**65,NaN,Infinity])show(view,4,2,v);
 console.log(data.join());
}
for(const v of ["3",true,null,1n,Symbol("s")])show(new Int32Array([1,0,0]),2,1,v);
show(new Float64Array([-0,-1,NaN]),2,1,-0);
show(new Int32Array([5,1,2]),3,1,2);
show(new Int32Array([5,1,2]),1,2,3);
show(new Int32Array([5,1,2]),1,2,1n);
show(new BigInt64Array([2n,0n,1n]),2,1,3n);
const t=new Int32Array([2,4,1,3,7]);
let events="";
const distance={valueOf(){events+="d";return 1}};
const addend={valueOf(){events+="v";t[0]++;return 5}};
show(t,3,distance,addend);
console.log(events);
update(t,3);console.log(t.join());
const f=new Float64Array([0,-0,NaN,Infinity,-Infinity]);
scale(f,-2);console.log(f.join(),Object.is(f[0],-0),Object.is(f[1],-0));
for(const stride of [2,0,-1,1.5,"2"])console.log(walk(t,4,2,1,stride,1));
console.log(walk(t,4,"2",1,2,1),walk(t,4,2,"1",2,1),walk(t,4,2,1,2,"1"));
const low=t.subarray(0,4), high=t.subarray(1);
combine(low,low,5,2);console.log(t.join());
combine(low,high,3,7);console.log(t.join());
combine(high,high,"1",4);console.log(t.join());
try{combine(high,high,1,1n)}catch(e){console.log(e.name,t.join())}
`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const result = runOnHost(source, { gcStress });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, expected, `gcStress=${gcStress}`);
    }
});

test("782: select only pure numeric arms or a matching pair of guarded stores", () => {
    for (const [i, symbol] of ["<", "<=", ">", ">="].entries()) {
        const name = "sample" + i;
        const loop = (body: string) =>
            `function adjust${i}(items,out){for(let k=0;k<4;k++){const ${name}=items[k];${body}}}`;
        const condition = name + symbol + i;
        for (const body of [
            `out[k]=${condition}?-${name}:${name}+2;`,
            `if(${condition})out[k]=1;else out[k]=${name};`,
        ]) {
            const ops = operations(loop(body));
            const selects = ops.filter((op) => op.kind === "selectNumber");
            assert.equal(selects.length, 1, body);
            assert.equal(selects[0]!.operator, symbol);
            const writes = ops.filter(
                (op) => op.kind === "setProperty" && op.unchecked,
            );
            assert.equal(writes.length, 1);
            assert.equal(
                writes[0]!.kind === "setProperty" && writes[0].source,
                selects[0]!.dest,
            );
        }
        for (const body of [
            `if(${condition})out[k]=1;else items[k]=2;`,
            `out[k]=${condition}?items[k]:${name};`,
            `out[k]=${condition}?++k:${name};`,
            `out[k]=${condition}?out.read():2;`,
            `out[k]=${condition}?"x":2;`,
        ])
            assert.ok(
                !operations(loop(body)).some(
                    (op) => op.kind === "selectNumber",
                ),
                body,
            );
    }
});

test("782: range proofs stop at an unsafe intermediate or possible negative zero", () => {
    const range = (factor: number) => {
        const f = compileToIR(
            `function scramble(buffer){for(let cursor=0;cursor<4;cursor++)buffer[cursor]=(buffer[cursor]*${factor}+3)>>>0}`,
        ).functions.find((f) => f.name === "scramble")!;
        const loop = f.representations!.find((l) => l.integerViews?.length)!;
        assert.deepEqual(loop.integerViews, [0]);
        const product = f.blocks
            .filter((b) => loop.blocks.includes(b.id))
            .flatMap((b) => b.operations)
            .find((op) => op.kind === "binary" && op.operator === "*");
        assert.ok(product?.kind === "binary");
        return loop.unboxed.find((u) => u.slot === product.dest)?.integerRange;
    };
    assert.deepEqual(range(7), { min: -(2 ** 31) * 7, max: (2 ** 32 - 1) * 7 });
    assert.equal(range(-3), undefined);
    assert.equal(range(0), undefined);
    assert.equal(range(2 ** 22), undefined);
});

test("782: chosen payloads, conditional writes and effects agree under GC stress", () => {
    const source = `
function choose(x,y){x=+x;y=+y;return x>=y?x:y}
function scatter(input,dst){
 for(let p=0;p<5;p++){
   let value=input[p];
   if(value<=0) dst[p]=value;else dst[p]=value+2;
 }
}
function negate(a){for(let p=0;p<5;p++){let v=a[p];a[p]=v<0?-v:v/2}}
function inspect(a){for(const v of a)console.log(v,Object.is(v,-0))}
for(const C of [Float64Array,Float32Array,Int32Array,Uint8ClampedArray]){
 const a=new C([-0,NaN,Infinity,-Infinity,-3.5]);
 const b=new C(5);scatter(a,b);inspect(b);negate(a);inspect(a);
}
for(const v of [-0,0,NaN,Infinity,-Infinity,1])inspect([choose(v,0),choose(0,v),choose(NaN,v)]);
let events="";
const target={set 0(v){events+="a"+v},set 1(v){events+="b"+v;throw Error("stop")}};
try{scatter([{valueOf(){events+="c";return 1}},-2,3,4,5],target)}catch(e){console.log(events,e.message)}
const data=new Float64Array([1,2,3,4,5,6]);
scatter(data.subarray(0,5),data.subarray(1));console.log(data.join());
function snapshot(dst,k){dst[k]=k>0?(k=0):1;console.log(dst.join(),k)}
snapshot([5,6],1);
`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [true, false]) {
        const result = runOnHost(source, { gcStress });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, expected);
    }
});
