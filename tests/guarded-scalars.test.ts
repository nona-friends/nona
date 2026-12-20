import assert from "node:assert/strict";
import { test } from "node:test";
import { compileToIR } from "../src/compiler.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

function operations(source: string) {
    return compileToIR(source)
        .functions.find((f) => f.id === "js.fn.0")!
        .blocks.flatMap((b) => b.operations);
}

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
