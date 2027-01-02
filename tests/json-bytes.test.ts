import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { memoryDiagnosticFields } from "../src/runtime/memory-diagnostics.js";
import { jsonKeyPlanSource } from "./helpers/json-key-plans.js";
import { requireHostTarget } from "../src/target.js";
import {
    jsonBufferStrategies,
    jsonNumberSource,
    withJsonBuffers,
} from "./helpers/json-buffers.js";

// nona:json stringifyToBuffer (#155) against Buffer.from(JSON.stringify(...))
// in Node.js: the same program prints the bytes as hex on both sides.
const nona = `import {stringifyToBuffer as toBytes} from 'nona:json';\n`;
const oracle = `const toBytes=(v,r,s)=>{const t=JSON.stringify(v,r,s);return t===undefined?undefined:Buffer.from(t)};\n`;
const prelude = `import {Buffer} from 'node:buffer';
const show=(b)=>b===undefined?'undefined':(Buffer.isBuffer(b)?'':'not a Buffer ')+b.toString('hex');
const run=(...args)=>{try{console.log(show(toBytes(...args)))}catch(e){console.log(e.name)}};
`;

function expectSameAsNode(body: string, gcStress = true) {
    const { native, oracle: expected } = runModulesOnHost(
        { "main.mjs": nona + prelude + body },
        "main.mjs",
        { gcStress, oracleSource: oracle + prelude + body },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, expected);
}

for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON byte key plans ${growth}/${reservation} match Node under GC stress`, () => {
        const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
        const target = requireHostTarget();
        if (target === "win32-x64" || target === "linux-x64")
            process.env.NONA_MEMORY_DIAGNOSTICS = "1";
        else delete process.env.NONA_MEMORY_DIAGNOSTICS;
        const current = memoryDiagnosticFields.indexOf("jsonPlanCurrent") * 2;
        try {
            withJsonBuffers(growth, reservation, () =>
                expectSameAsNode(
                    `
                let depth=0;
                const storage=new Uint32Array(${memoryDiagnosticFields.length * 2});
                const snap=globalThis.__nonaMemoryDiagnostic;
                const serialize=(v,r,s)=>{
                    depth++;
                    try{const b=toBytes(v,r,s);return b===undefined?undefined:b.toString()}
                    finally{
                        depth--;
                        if(depth===0&&snap){snap(storage,0);if(storage[${current}]!==0||storage[${current + 1}]!==0)throw new Error('byte key plan leak')}
                    }
                };
                const repeated={first:1,middle:2,last:3};
                const gcProbe={gc:{toJSON(){if(snap)snap(storage,3);return 1}}};
                console.log(serialize([repeated,gcProbe,repeated]));
                ` + jsonKeyPlanSource,
                ),
            );
        } finally {
            if (previous === undefined)
                delete process.env.NONA_MEMORY_DIAGNOSTICS;
            else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
        }
    });

for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON byte buffers ${growth}/${reservation} preserve UTF-8 and cross-segment rollback`, () =>
        withJsonBuffers(growth, reservation, () =>
            expectSameAsNode(String.raw`
// Buffer.equals walks the bytes in JavaScript, triggering collections before
// every loop operation under GC stress. Use the native hex encoder and compare
// the complete output both to the local string path and to the Node oracle.
function checkBytes(bytes,text){
    const hex=show(bytes);
    if(hex!==show(Buffer.from(text)))throw new Error("JSON byte mismatch");
    console.log(bytes.length,hex);
}
for(const n of [63,127,2047,2048,4095]){
    const v={s:'a'.repeat(n)+'é中😀\ud800x\udc00"\\\n\u0001',n:[-0,NaN,Infinity,1e-300,1e30]};
    checkBytes(toBytes(v),JSON.stringify(v));
}
for(const unit of ['\u0000','\b\t\n\f\r','"\\','é','中','😀','\ud800','\udc00']){
    for(const n of [127,128]){
        const s=unit.repeat(n),b=toBytes(s);
        checkBytes(b,JSON.stringify(s));
    }
}
const key='😀'.repeat(9000),v={first:'a'.repeat(4090)};v[key]=undefined;v.last=[1,undefined,Symbol()];
for(const gap of [2,'é→😀','\ud800']){
    checkBytes(toBytes(v,null,gap),JSON.stringify(v,null,gap));
}
const diagnostic=globalThis.__nonaMemoryDiagnostic,storage=new Uint32Array(${memoryDiagnosticFields.length * 2});
function checkStorage(){
    if(!diagnostic)return;
    diagnostic(storage,0);
    const i=${memoryDiagnosticFields.indexOf("builderCurrent") * 2};
    if(storage[i]!==0||storage[i+1]!==0)throw new Error('native byte builder leak');
}
for(let i=0;i<2;i++){
    const x={s:'é😀'.repeat(1000),n:1};
    try{toBytes(x,(k,v)=>{if(k==='n')throw new RangeError('user');return v})}catch(e){console.log(e.name)}
    checkStorage();
    x.n=x;try{toBytes(x)}catch(e){console.log(e.name)}
    checkStorage();
    x.n=1n;try{toBytes(x)}catch(e){console.log(e.name)}
    checkStorage();
    x.n=1;checkBytes(toBytes(x),JSON.stringify(x));
    checkStorage();
}
const b=toBytes(v,function(k,v){if(k==='last'){try{toBytes({s:'x'.repeat(6000),n:1n})}catch(e){return e.name}}return v},1);
console.log(b.length,b.toString().endsWith('"TypeError"\n}'));
checkStorage();
for(const v of [undefined,Symbol(),()=>1]){run(v);checkStorage();}
`),
        ));

test("nona:json stringifyToBuffer matches Buffer.from(JSON.stringify()) under GC stress", () =>
    expectSameAsNode(`
const nested={a:[1,{b:2,c:[true,false,null]}],s:"x",e:{},z:[]};
run(nested);
run({toJSON(k){return {key:k,v:1}}});
run({d:new Date(0),n:{toJSON(){return undefined}}});
run({a:1,b:[1,2],c:{d:3,s:'q'}},(k,v)=>typeof v==='number'?v*2:v);
run({a:1,b:2,c:{a:5,z:6}},['a','c']);
run({a:1,b:2,1:3},['1','b',1]);
run([1,{a:2}],(k,v)=>k==='a'?undefined:v);
for(const space of [2,'\\t',20,-1,'abcdefghijklmn','é→🎉','\\ud800',new Number(1),new String('--')])
    run(nested,null,space);
for(const s of ['Latin-1 éàü ÿ','Кириллица','中文漢字','emoji 🎉👍🏽','\\ud800','\\udc00x','a\\ud800\\udc00b','\\udbff','x\\udfff\\ud800',
    'abcdefgh','abc"defgh','abcd\\\\efgh','abcdéfgh','abcdefg\\n','\\u0000\\u0001\\u001f\\b\\t\\n\\f\\r"\\\\/\\u007f\\u0080\\u07ff\\u0800\\uffff'])
    run(s);
run({'\\ud83d':1,'ключ':'значение','😀':'\\udfff','a"b':'\\n'},null,1);
run(-0);
run([-0,NaN,Infinity,-Infinity,1e21,1.5e-7,123456789012345680000,0.1,-5,9007199254740991,-9007199254740992]);
for(const v of [undefined,function(){},Symbol('x'),true,null,'str',new Number(3),new String('s'),new Boolean(false)])
    run(v);
run({a:undefined,b:()=>1,c:Symbol(),d:1});
run([undefined,()=>1,Symbol()]);
run(1n);
run({a:[1n]});
run(Object(2n));
const cycle={a:[]};cycle.a.push(cycle);
run(cycle);
run({after:'cycle'});
let holder;
run(5,function(k,v){if(k==='')holder=this;return v});
console.log(JSON.stringify(holder),Object.keys(holder).length);
console.log(JSON.stringify(nested,null,2),JSON.stringify('\\ud800é🎉'),JSON.stringify(undefined));
`));

test("nona:json stringifyToBuffer grows past 64 KiB and nests as deep as JSON.stringify", () =>
    expectSameAsNode(
        `
const big=Array.from({length:6000},(_,i)=>({i,s:'ж'+i+'🎉',q:'"\\\\'}));
const bytes=toBytes(big,null,1);
console.log(bytes.length,bytes.equals(Buffer.from(JSON.stringify(big,null,1))));
let sum=0;for(const b of bytes)sum=(sum*31+b)%1000003;console.log(sum);
let deep=[];for(let i=0;i<1000;i++)deep=[deep,{k:i}];
console.log(toBytes(deep).equals(Buffer.from(JSON.stringify(deep))));
let deeper=[];for(let i=0;i<1000000;i++)deeper=[deeper];
const outcome=(f)=>{try{f();return 'ok'}catch(e){return e.name}};
// Node.js serializes this; Nona throws a RangeError for both. Either way the two agree.
console.log(outcome(()=>JSON.stringify(deeper))===outcome(()=>toBytes(deeper)));
run({ok:1});
`,
        false,
    ));

test("JSON.stringify and stringifyToBuffer give distinct cycle and BigInt messages (#508)", () => {
    const { native, oracle: expected } = runModulesOnHost(
        {
            "main.mjs":
                nona +
                `
const msg=(f)=>{try{f();return 'no error'}catch(e){return e.name+': '+(e.message.startsWith('Converting circular structure to JSON')?'circular':e.message)}};
const o={};o.self=o;
const a=[];a.push({x:a});
for(const f of [JSON.stringify,toBytes]){
    console.log(msg(()=>f(o)));
    console.log(msg(()=>f(a)));
    console.log(msg(()=>f({n:1n})));
    console.log(msg(()=>f([Object(2n)])));
}
`,
        },
        "main.mjs",
        {
            gcStress: true,
            oracleSource: `import {Buffer} from 'node:buffer';\n${oracle}
const msg=(f)=>{try{f();return 'no error'}catch(e){return e.name+': '+(e.message.startsWith('Converting circular structure to JSON')?'circular':e.message)}};
const o={};o.self=o;
const a=[];a.push({x:a});
for(const f of [JSON.stringify,toBytes]){
    console.log(msg(()=>f(o)));
    console.log(msg(()=>f(a)));
    console.log(msg(()=>f({n:1n})));
    console.log(msg(()=>f([Object(2n)])));
}
`,
        },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.match(
        expected,
        /^TypeError: circular\nTypeError: circular\nTypeError: Do not know how to serialize a BigInt\n/,
    );
    assert.equal(native.stdout, expected);
});

for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON bytes direct floating-point ${growth}/${reservation} matches Node`, () =>
        withJsonBuffers(growth, reservation, () =>
            expectSameAsNode(
                "const serialize=(...args)=>show(toBytes(...args));\n" +
                    jsonNumberSource,
                false,
            ),
        ));

test("JSON bytes direct floating-point GC-stress smoke", () => {
    expectSameAsNode(
        `run({a:[-0,5e-324,-5e-324,1e21,NaN,Infinity],b:new Number(1.005),c:'中'});`,
    );
});
