import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { compile, compileToIR } from "../src/compiler.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { pipelineAllocationRun } from "./helpers/array-pipeline-counters.js";
import { runTypedBoundsFixture } from "./helpers/typed-loop-bounds.js";

const projection =
    "a.map((v,i)=>({weight:v*3,bias:i+v})).reduce((s,r,j)=>s+r.weight-r.bias+j,0)";
const numeric = "a.map((v,i)=>v*2+i).reduce((s,x,j)=>s-x*j,0)";
const filtered = projection.replace(
    ".reduce",
    ".filter((r,i)=>r.bias>i).reduce",
);
const kernels = `
function project(a){return ${projection}}
function stream(a){return ${numeric}}
function rise(a,i,x){
 while(i>0){const p=(i-1)>>1;const y=a[p];if(y<=x)break;a[i]=y;i=p}
 a[i]=x
}
function tile(a,b,w){
 let s=0;
 for(let k=0;k<a.length;k+=w){
   const end=k+w<a.length?k+w:a.length;
   for(let i=k;i<end;i++)s+=a[i]*b[k]
 }
 return s
}
function compare(v){return v<"abcdefgh"}
function positive(a){return ${filtered}}
`;

function operations(source: string) {
    return compileToIR(source)
        .functions.find((f) => f.id === "js.fn.0")!
        .blocks.flatMap((b) => b.operations);
}

test("782: admit only own numeric projections into a single unobservable consumer", () => {
    for (const expr of [
        projection,
        filtered,
        numeric,
        projection.replaceAll("weight", "mass").replace("*3", "*17"),
    ]) {
        const ops = operations(`function f(a){return ${expr}}`);
        assert.equal(
            ops.filter(
                (o) =>
                    o.kind === "call" && o.target === "rt.arrayPipelineGuard",
            ).length,
            1,
        );
        assert.equal(
            ops.filter((o) => o.kind === "invoke").length,
            expr === filtered ? 3 : 2,
        );
        assert.ok(
            !ops.some(
                (o) =>
                    o.kind === "newObject" ||
                    (o.kind === "property" &&
                        o.keyName !== "map" &&
                        o.keyName !== "filter" &&
                        o.keyName !== "reduce"),
            ),
        );
    }
    for (const expr of [
        projection.replace("r.bias", "r.missing"),
        filtered.replace("r.bias>i", "(r.bias=i)"),
        filtered.replace("r.bias>i", "(seen.push(r),true)"),
        projection.replace("r.bias", "(r.bias=4)"),
        projection.replace("r.bias", "(seen.push(r),r.bias)"),
        projection.replace("r.weight", "r[j]"),
        projection.replace("v*3", "touch(v)"),
        projection.replace("weight:v*3", "get weight(){return v}"),
        projection.replace("s+r.weight", "r"),
        projection
            .replace("s,r,j", "s,r,j,rows")
            .replace("r.bias", "rows[j].bias"),
    ])
        assert.ok(
            !operations(`function f(a,seen,touch){return ${expr}}`).some(
                (o) =>
                    o.kind === "call" && o.target === "rt.arrayPipelineGuard",
            ),
            expr,
        );
});

test("782: projection eliminates the builder under GC stress", () => {
    const run = pipelineAllocationRun("const a=[2,4,6,8];", projection, {
        gcStress: true,
    });
    assert.equal(run.status, 0, run.stderr.toString());
    assert.deepEqual(JSON.parse(run.stdout.toString()), {
        result: 40,
        arrays: 0,
        storage: 0,
        bytes: 0,
        admissions: 1,
    });
});

test("782: heap paths and tile broadcasts have distinct checked spans and native copies", () => {
    const ir = compileToIR(kernels);
    const result = compile(kernels, {
        fileName: "/random.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    const body = (name: string) => {
        const f = ir.functions.find((f) => f.name === name)!;
        const asm = result
            .assembly!.split(f.id + ":\n")[1]!
            .split(f.id + ".end:")[0]!;
        return { asm, ops: f.blocks.flatMap((b) => b.operations), f };
    };
    for (const name of ["project", "stream", "positive"]) {
        const { asm } = body(name);
        assert.match(asm, /call rt\.arrayPipelineGuard/);
        const hot = asm
            .split("call rt.arrayPipelineElement")[1]!
            .split(/call rt\.safepoint/)[0]!;
        assert.match(hot, /mulsd xmm/);
        assert.doesNotMatch(
            hot.split("call rt.newFunction")[0]!,
            /call rt\.newObject/,
        );
    }
    assert.match(body("compare").asm, /packAscii8 r10, xmm1/);
    assert.match(body("compare").asm, /0x6162636465666768/);
    for (const name of ["rise", "tile"]) {
        const { ops, asm, f } = body(name);
        const reads = ops.filter((o) => o.kind === "property" && o.typedAccess);
        assert.ok(
            reads.some(
                (o) =>
                    o.kind === "property" &&
                    (name === "rise"
                        ? o.typedAccess?.heapPath
                        : o.typedAccess?.slope === 0),
            ),
        );
        const branch = f.blocks.find((b) =>
            b.operations.some(
                (o) => o.kind === "call" && o.target === "rt.typedLoopGuard",
            ),
        )!.terminator;
        assert.ok(branch.kind === "branch");
        const fast = asm
            .split(f.id + ".block." + branch.yes + ":")[1]!
            .split(f.id + ".block." + branch.no + ":")[0]!;
        assert.match(fast, /movsd xmm0, \[r11\+rax\*8\]/);
        assert.doesNotMatch(fast, /cmp rax, 0xd\n|cmp rax, r9\n/);
    }
    const walk = kernels.slice(
        kernels.indexOf("function rise"),
        kernels.indexOf("function tile"),
    );
    for (const source of [
        walk.replace("i-1", "i+1"),
        walk.replace("i=p", "i=x"),
        walk.replace("i>0", "i>=0"),
        walk.replace("a[p]", "a[p+1]"),
        walk.replace("i=p", "i=p;i++"),
    ])
        assert.ok(
            !operations(source).some(
                (o) => o.kind === "property" && o.typedAccess,
            ),
            source,
        );
});

test("782: actual guard rejects overlapping heap writes and checks the fixed coefficient", () => {
    const result = runTypedBoundsFixture(`
function heap(a,b,i){return probeRanges(558,i,0,a,b,1,0,a,1,0,0,0,1,b,1,0,0,0,1)}
function tile(a,b,k){return probeRanges(544,0,4,a,b,1,0,a,1,0,0,0,1,b,0,0,k,1,0)}
function scale(a,n,k,start=0){return probeRanges(65808,start,n,a,1,0,a,2147483647,0,0,0,0,0,0,k)}
function taps(a,x,y){return probeRanges(65808,0,4,a,1,0,a,1,0,x,1,0,y,-1,0)}
function outputs(a,b){return probeRanges(131616,0,4,a,b,1,0,a,1,0,0,0,1,b,1,0,0,0,1)}
const all=new Uint8Array(8),a=all.subarray(0,4),b=all.subarray(4);
console.log(heap(a,b,3),heap(a,b,4),heap(a,a,3),heap(a,all.subarray(1),3));
console.log(tile(a,b,3),tile(a,b,4),tile(a,b,-1),tile(a,a,2),tile(a,all,4));
console.log(scale(all,4,2),scale(all,4,3),scale(a,1,131072),scale(a,1,131073),scale(a,1,0.5));
// A negative stride fails even at index zero. Empty ranges recover even
// when both the start and the nominal last index are in bounds.
console.log(scale(a,1,-1),scale(a,1,1,1),scale(a,2,1,1));
console.log(taps(all,6,2),taps(all,7,2),taps(all,0,1),taps(all,2,"2"));
console.log(outputs(a,b),outputs(a,a),outputs(a,all.subarray(2)));
`);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(
        result.stdout.toString(),
        "true false false false\ntrue false false false true\n" +
            "true false true false false\nfalse false true\ntrue false false false\ntrue false false\n",
    );
});

test("782: wide guard admits row products and checks shifted strides and aliases", () => {
    const result = runTypedBoundsFixture(`
function matrix(a, n, offset, row, width, shift, stride, write = 0) {
    return probeRanges(65536 + 512 + 16, 0, n, a, 1, 0,
        a, 1, offset, row, 1, write, width, 2, 0,
        a, 2147483647, 0, shift, 1, 0, 0, 0, stride);
}
function reverseBias(a, shift) {
    return probeRanges(65808, 0, 3, a, 1, 0,
        a, 2147483647, 3, shift, -1, 0, 0, 0, 2);
}
const a = new Int32Array(24).subarray(1, 20);
console.log(matrix(a, 3, 0, 2, 3, 2, 3), matrix(a, 3, 8, -2, 3, 2, 3));
console.log(matrix(a, 3, 0, 2, 3, 2, 3, 1), matrix(a, 3, 4, 2, 3, 2, 3, 1),
    matrix(a, 3, 0, 2, 1, 2, 1, 1));
// The last synthetic record cancels the product to probe the runtime cutoff.
console.log(matrix(a, 3, 0, 2 ** 32, 2 ** 32, 2, 3),
    matrix(a, 3, 0, 1.5, 3, 2, 3), matrix(a, 3, 0, 2, "3", 2, 3),
    matrix(a, 3, -(2 ** 53) + 2, 2 ** 27, 2 ** 26, 2, 3));
console.log(matrix(a, 1, 0, 2, 3, 2, 131072), matrix(a, 1, 0, 2, 3, 2, 131073),
    matrix(a, 3, 0, 2, 3, -1, 3), matrix(a, 3, 0, 2, 3, 13, 3));
console.log(reverseBias(a, 2), reverseBias(a, 4));
`);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(
        result.stdout.toString(),
        "true true\nfalse true true\nfalse false false false\ntrue false false false\ntrue false\n",
    );
});

test("782: mixed kernels and observable fallbacks match Node under GC stress", () => {
    const source =
        kernels +
        String.raw`
for(const a of [[],[1],[4,-3,8,0],[1e20,1,-1e20],[NaN,-0,Infinity],[,2,5],[{valueOf(){return 4}},6]]){
 console.log(project(a),stream(a),positive(a))
}
const real=Array.prototype.reduce;
let calls=0;
Array.prototype.reduce=function(f,z){calls++;this[0].weight=55;return real.call(this,f,z)};
const modified=project([3,7]);
Array.prototype.reduce=real;
console.log(calls,modified);
const saved=[];
console.log([1,2].map(v=>({x:v})).reduce((s,r)=>(saved.push(r),s+r.x),0),saved[0]===saved[1]);
saved[0].x=9;
console.log(saved[1].x,Object.getOwnPropertyDescriptor(saved[0],"x").writable);
let log="";
Object.defineProperty(Object.prototype,"absent",{get(){log+="g";return 4},configurable:true});
const sum=[1,2].map(x=>(log+="m",{x})).reduce((s,r)=>(log+="r",s+r.absent),0);
delete Object.prototype.absent;
console.log(sum,log);
for(const C of [Int32Array,Float64Array]){
 for(const i of [0,1,5,6,2.5,2147483649]){
    const a=new C([1,5,4,8,9,11]);rise(a,i,0);console.log(a.join())
 }
 const a=new C([2,-3,4,5,-6,7,8]);
 for(const w of [1,2,3,8])console.log(tile(a,a,w),tile(a,a.subarray(1),w));
}
let reads=0;
const data={get 0(){reads++;return 5},get 1(){reads++;return 3}};
console.log(tile([1,2,3],data,1),reads);
const pivot="abcdefgh";
for(const x of [pivot,"abcdefg","abcdefghi","abcd\0fgh","abcd\x7ffgh","abcd\x80fgh","abcd\u0100fgh","abcd\ud800fgh","abcd\udc00fgh","ABzzzzzz","z0000000",42,{valueOf(){calls++;return pivot}}]){
 console.log(compare(x),"abcdefgh"<=x,x>"abcdefgh",x!="abcdefgh",x===pivot,x<pivot,x>pivot)
}
console.log(calls)
`;
    const native = runOnHost(source, { gcStress: true });
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, runOracle(source).stdout);
});

function suiteFunctions(group: string, ...names: string[]) {
    const src = readFileSync("bench/fast6/" + group + "/suite.js", "utf8");
    return names
        .map((name) => {
            const start = src.indexOf("function " + name + "(");
            assert.ok(start >= 0);
            return src.slice(start, src.indexOf("\n}", start) + 2);
        })
        .join("\n");
}

const producers =
    suiteFunctions("first", "records", "edges", "searchItem", "quickItem") +
    suiteFunctions("second", "items", "pairs", "bag");
const numerical =
    suiteFunctions(
        "first",
        "convolution",
        "convolutionReal",
        "multiply",
        "multiplyReal",
        "fft",
    ) +
    `function widen(a,b,n){for(let i=0;i<n;i++)b[i]=a[i]/4}
function total(a,b,n){let s=0; for(let j=0;j<n;j++)s+=a[j]*b[j];return s}
function split(a,b,n){for(let i=0;i<n;i++){let x=a[i], y=b[i];a[i]=x+y;b[i]=x-y}}`;

test("782: production push layouts, field reads and numerical tiles reach native code", () => {
    const source = producers + numerical;
    const { functions } = compileToIR(source);
    const result = compile(source, {
        fileName: "/kernel.js",
        target: "linux-x64",
        printAsm: true,
    });
    assert.ok(result.ok);
    const code = (name: string) => {
        const f = functions.find((f) => f.name === name)!;
        return result
            .assembly!.split(f.id + ":\n")[1]!
            .split(f.id + ".end:")[0]!;
    };
    for (const name of ["records", "edges", "items", "pairs"]) {
        assert.match(
            code(name),
            /rt\.arrayPush\.fn[\s\S]*call rt\.arraySetFast[\s\S]*recordAppend/,
        );
    }
    for (const name of ["quickItem", "searchItem", "bag"])
        assert.match(code(name), /recordProject[\s\S]*rt\.icGet/);
    // Both producers have the same ordered keys. A producer that runs
    // only in an inlined copy must resolve the consumer's descriptor too.
    const layout = (name: string) =>
        code(name).match(/record\.layout\.\d+/)?.[0];
    assert.ok(layout("records"));
    assert.equal(layout("records"), layout("items"));
    assert.equal(layout("items"), layout("searchItem"));
    assert.notEqual(layout("edges"), layout("records"));
    for (const name of ["multiply", "multiplyReal", "total"]) {
        const strips = code(name).split("vzeroupper").slice(0, -1);
        assert.equal(strips.length, 2);
        for (const [i, strip] of strips.entries()) {
            const body = strip.slice(strip.indexOf("$packed$"));
            assert.match(body, i ? /vcvtdq2pd / : /vmovdqu ymm/);
            assert.match(body, /vmulpd [\s\S]*vmovdqu \[.*\], ymm0/);
            assert.equal(
                (body.match(/\bvaddsd xmm2, xmm2, /g) ?? []).length,
                4,
            );
            assert.doesNotMatch(body, /\b(?:movsd|addsd)\b/);
            assert.match(
                strip,
                /vmovsd xmm2, \[.*\][\s\S]*\$packed\$[\s\S]*jle .*\$packed\$[\s\S]*vmovsd \[.*\], xmm2/,
            );
            assert.equal((strip.match(/\bvmovsd /g) ?? []).length, 2);
        }
    }
    assert.match(code("widen"), /vcvtdq2pd [\s\S]*vdivpd/);
    assert.match(code("convolution"), /vpmulld [\s\S]*vpsravd/);
    assert.match(code("convolutionReal"), /vmulpd [\s\S]*vaddpd [\s\S]*vdivpd/);
    for (const name of ["fft", "split"]) {
        const tile = code(name).split("vzeroupper")[0]!;
        assert.match(
            tile,
            /call rt\.typedLoopGuard[\s\S]*vsubpd|call rt\.typedLoopGuard[\s\S]*vpsubd/,
        );
        assert.ok(
            (tile.match(/vmovdqu \[r(?!bp)/g) ?? []).length >=
                (name === "fft" ? 4 : 2),
        );
    }
});

test("782: pushed records and tiled reductions preserve escapes, mutations and scalar misses", () => {
    const source =
        producers +
        numerical +
        `
const a=records([4,1,3,2]), saved=a[0];
quickItem(a,0,3);
console.log(saved===a[3],a[0].key,a[3].id,searchItem(a,items([1,3,8])).join());
saved.key=72;console.log(a[3].key);
Object.defineProperty(saved,"key",{get(){return 93}});
console.log(a[3].key);
const row=pairs([1],[2])[0];delete row.x;console.log(row.x,row.y,edges([3],[4])[0].weight);
const original=Array.prototype.push;
let captured;
Array.prototype.push=function(v){captured=v;v.key+=9;return original.call(this,v)};
const alt=records([5]);
Array.prototype.push=original;
console.log(alt[0]===captured,alt[0].key);
for(const C of [Float64Array,Int32Array]){
 const grid=new C(121);
 for(let i=0;i<121;i++)grid[i]=i*399999991-21;
 console.log(convolution(grid,11).join(),convolutionReal(grid,11).join());
 console.log(multiply(grid,grid,5).join(),multiplyReal(grid,grid,5).join());
 const b=new Float64Array(17);widen(grid,b,17);console.log(b.join());
 console.log(total(grid,grid,11),total(grid,grid,122));
 split(grid,grid.subarray(1),10);console.log(grid.subarray(0,12).join());
}
const q=new Float64Array([1e20,1,-1e20,2,3,4,5,6,7]);
console.log(total(q,new Float64Array(9).fill(1),9));
const r=new Float64Array(16),v=new Float64Array(16),w=new Float64Array(8),z=new Float64Array(8);
for(let i=0;i<16;i++){r[i]=i+1;v[i]=i*i;w[i]=i-3;z[i]=i+1}
fft(r,v,w,z,16);console.log(r.join(),v.join());
split(r,v,13);console.log(r.join(),v.join());
console.log(total([2,3,4,5],[1,1,1,1],4));
`;
    const expected = runOracle(source).stdout;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, expected);
});
