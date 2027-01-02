import { test } from "node:test";
import assert from "node:assert/strict";
import { expectProgram } from "./helpers/program.js";
import { runOracle } from "./helpers/oracle.js";
import { runNative } from "./helpers/native.js";
import { compileToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { linkHost } from "./helpers/program.js";
import { runOnHost } from "./helpers/host.js";
import { memoryDiagnosticFields as fields } from "../src/runtime/memory-diagnostics.js";
import {
    configureDiagnostics,
    diagnostics,
    jsonBufferStrategies,
    jsonNumberSource,
    jsonRollbackSource,
    withJsonBuffers,
} from "./helpers/json-buffers.js";

const bufferBoundarySource = String.raw`
${jsonRollbackSource}
console.log(JSON.stringify(rollbackValue(2036)));
function hash(s){let h=0;for(let i=0;i<s.length;i++)h=(Math.imul(h,31)+s.charCodeAt(i))|0;return h}
for(const n of [0,1,63,127,128,2047,2048,4095,8191]){
    const s='a'.repeat(n)+'é中😀\ud800x\udc00"\\\n\u0001',text=JSON.stringify({s:s});
    console.log(n,text,JSON.parse(text).s===s);
}
// Exercise exact-size reservations dominated by escapes and each UTF-8 width,
// rather than only an ASCII prefix with a short escaped suffix.
for(const unit of ['\u0000','\b\t\n\f\r','"\\','é','中','😀','\ud800','\udc00']){
    for(const n of [127,128,2047,2048]){
        const s=unit.repeat(n),text=JSON.stringify(s);
        console.log(text.length,text,JSON.parse(text)===s);
    }
}
// A very long omitted key forces rollback over several completed segments.
const key='x'.repeat(17000),obj={head:'a'.repeat(2040)};
obj[key]=undefined;obj.tail=[-0,1e-300,1e30,NaN,Infinity,9007199254740991];
for(const gap of [0,2,'é→😀','abcdefghijk']){
    const text=JSON.stringify(obj,function(k,v){if(k==='head')JSON.stringify({nested:'y'.repeat(2200)});return v},gap);
    console.log(text.length,hash(text));
}
console.log(JSON.stringify(obj,['tail','head'],2));
const parsed=JSON.parse('[{"key":"a"},{"key":"b"},{"key":"c"}]',function(k,v){if(k==='key')return v+'!';if(k==='1')return undefined;return v});
console.log(JSON.stringify(parsed));
for(const bad of ['"'+ 'x'.repeat(4096), '"\\u00xz"','[1e+]','{"key":1,}','"a\n"']){
    try{JSON.parse(bad)}catch(e){console.log(e.name)}
}
for(let i=0;i<2;i++){
    const x={prefix:'a'.repeat(6000),tail:1};
    for(const mode of ['replacer','getter','toJSON','cycle','bigint','reviver']){
        try{
            if(mode==='cycle'){x.tail=x;JSON.stringify(x)}
            else if(mode==='bigint'){x.tail=1n;JSON.stringify(x)}
            else if(mode==='getter'){Object.defineProperty(x,'tail',{get(){throw new RangeError('user')},configurable:true});JSON.stringify(x)}
            else if(mode==='toJSON'){x.tail={toJSON(){throw new RangeError('user')}};JSON.stringify(x)}
            else if(mode==='reviver')JSON.parse('[1]',()=>{throw new RangeError('user')});
            else JSON.stringify(x,(k,v)=>{if(k==='tail')throw new RangeError('user');return v});
        }catch(e){console.log(mode,e.name)}
        Object.defineProperty(x,'tail',{value:1,writable:true,enumerable:true,configurable:true});
        console.log(JSON.stringify(x).length);
    }
}
// A caught nested throw must retain the outer invocation's buffers and marks.
console.log(JSON.stringify({s:'a'.repeat(5000),tail:1},function(k,v){if(k==='tail'){try{JSON.stringify({s:'b'.repeat(5000),n:1n})}catch(e){return e.name}}return v}).length);
`;
for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON buffers ${growth}/${reservation} preserve growth, rollback and callbacks under GC stress`, () =>
        withJsonBuffers(growth, reservation, () => {
            const run = runOnHost(bufferBoundarySource, { gcStress: true });
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout, runOracle(bufferBoundarySource).stdout);
        }));

test("JSON Proxy traversal preserves values during GC stress", () => {
    const source = `var replacer=new Proxy(['b'],{get:function(t,k){for(var i=0;i<12;i++)({i:i});return t[k]}});
 console.log(JSON.stringify({a:1,b:2},replacer));
 var values=new Proxy([1,2],{get:function(t,k){for(var i=0;i<12;i++)({i:i});return t[k]}});
 console.log(JSON.stringify(values));
 var lengthProxy=new Proxy(['b'],{get:function(t,k){if(k==='length')return {valueOf:function(){for(var i=0;i<12;i++)({i:i});return 1}};return t[k]}});
 console.log(JSON.stringify({a:1,b:2},lengthProxy));
 var seen=[];JSON.parse('[0,0]',function(k,v){if(k==='0')this[1]=new Proxy([3],{});seen.push(k);return v});console.log(seen.join(','))`;
    const run = runNative(
        linkHost(generate(compileToIR(source), { gcStress: true })),
    );
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
    assert.equal(run.stdout.toString(), runOracle(source).stdout);
});

test("JSON intrinsic metadata", () =>
    expectProgram(
        `console.log(Object.prototype.toString.call(JSON),typeof JSON.parse,JSON.parse.length,typeof JSON.stringify,JSON.stringify.length,Object.getPrototypeOf(JSON)===Object.prototype)`,
        "[object JSON] function 2 function 3 true\n",
    ));
test("JSON.parse exact primitive literals", () =>
    expectProgram(
        `let errors=[];for(let s of ['null','true','false','other']){try{let v=JSON.parse(s);console.log(typeof v,String(v))}catch(e){console.log(e.name)}}`,
        "object null\nboolean true\nboolean false\nSyntaxError\n",
    ));
test("JSON.parse number grammar", () =>
    expectProgram(
        `for(let s of ['0','-0','12','-12.5','1e3','1E-3','01','+1','1.','1e','1e+','NaN','Infinity']){try{let x=JSON.parse(s);console.log(s,Object.is(x,-0)?'-0':String(x))}catch(e){console.log(s,e.name)}}`,
        "0 0\n-0 -0\n12 12\n-12.5 -12.5\n1e3 1000\n1E-3 0.001\n01 SyntaxError\n+1 SyntaxError\n1. SyntaxError\n1e SyntaxError\n1e+ SyntaxError\nNaN SyntaxError\nInfinity SyntaxError\n",
    ));
test("JSON.parse trims JSON whitespace only", () => {
    const inputs = [" \t\ntrue\r ", "\t -12.5 \n", "\u000btrue", " true\u00a0"];
    expectProgram(
        `for(let s of ${JSON.stringify(inputs)}){try{console.log(JSON.parse(s))}catch(e){console.log(e.name)}}`,
        "true\n-12.5\nSyntaxError\nSyntaxError\n",
    );
});
test("JSON.parse quoted strings and escapes", () => {
    const inputs = [
        '"a\\n\\u0041\\/\\"\\\\z"',
        '"\\uD800"',
        '""',
        '"bad\nline"',
        '"\\x"',
        '"unterminated',
    ];
    expectProgram(
        `for(let s of ${JSON.stringify(inputs)}){try{let v=JSON.parse(s);console.log(JSON.stringify(v))}catch(e){console.log(e.name)}}`,
        '"a\\nA/\\"\\\\z"\n"\\ud800"\n""\nSyntaxError\nSyntaxError\nSyntaxError\n',
    );
});
test("JSON.parse nested arrays and objects", () => {
    const value =
        ' { "property" : {}, "prop2" : [true,null,123.456,{"x":[1,2]}] } ';
    expectProgram(
        `let x=JSON.parse(${JSON.stringify(value)});console.log(Object.keys(x).join(','),Object.keys(x.property).length,x.prop2.length,x.prop2[0],x.prop2[1],x.prop2[2],x.prop2[3].x[1])`,
        "property,prop2 0 4 true null 123.456 2\n",
    );
});
test("JSON.parse allows whitespace before every structural token", () => {
    const values = [
        "{}",
        "{ \n }",
        '{"property" : { }}',
        '{ \n "property" : { } , "prop2" : [ true , null , 123.456 ] }',
    ];
    expectProgram(
        `for(let s of ${JSON.stringify(values)}){try{JSON.parse(s);console.log('ok')}catch(e){console.log(e.name)}}`,
        "ok\nok\nok\nok\n",
    );
});
test("JSON.parse defines __proto__ as data and rejects trailing commas", () => {
    const inputs = [
        '{"__proto__":[],"__proto__":2}',
        "[1,]",
        '{"x":1,}',
        "[1,,2]",
    ];
    expectProgram(
        `let a=JSON.parse(${JSON.stringify(inputs[0])});console.log(Object.getPrototypeOf(a)===Object.prototype,a.__proto__);for(let s of ${JSON.stringify(inputs.slice(1))}){try{JSON.parse(s);console.log('accepted')}catch(e){console.log(e.name)}}`,
        "true 2\nSyntaxError\nSyntaxError\nSyntaxError\n",
    );
});
test("JSON.parse handles layout changes and visits only final own properties", () => {
    const input = String.raw`[
        {"id":1,"name":"one","active":true},
        {"id":2,"name":"two","active":false},
        {"id":3,"note":"changed","active":true},
        {"id":4,"name":"short"},
        {"id":5,"name":"extra","active":true,"drop":1},
        {"name":"first","id":6,"active":false},
        {"id":7,"name":"old","id":70,"active":true,"n\u0061me":"last"},
        {"id":8,"n\u0061me":"escaped","active":true},
        {"id":9,"name":"nine","active":false},
        {"漢😀":1,"10":"ten","2":"two","01":1,"__proto__":{"x":1}},
        {"漢😀":2,"10":"X","2":"II","01":2,"__proto__":null},
        {"\u6f22\ud83d\ude00":3,"10":0,"2":1,"10":2,"01":3,"__proto__":1,"__proto__":{"x":3}},
        {"id":10,"children":[{"k":1,"v":2},{"k":3,"v":4}]},
        {"id":11,"children":[{"k":5,"v":6},{"k":7,"w":8}]}
    ]`;
    const source = `
        const text = ${JSON.stringify(input)};
        const plain = JSON.parse(text);
        const trace = [];
        const rows = JSON.parse(text, function(k, v) {
            trace.push([k, typeof v === 'object' && v !== null ? Object.keys(v) : v, this[k] === v]);
            if (k === 'drop') return undefined;
            return k === 'id' ? v + 1 : v;
        });
        console.log(JSON.stringify(plain), JSON.stringify(trace), JSON.stringify(rows));
        for (const row of plain) {
            const d = Object.getOwnPropertyDescriptor(row, '__proto__');
            console.log(Object.keys(row).join('|'), Object.getPrototypeOf(row) === Object.prototype,
                d && d.enumerable, d && d.configurable, d && d.writable, d && d.value === row.__proto__);
        }
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("JSON.parse keeps only initialized slots during nested and out-of-line transitions", () => {
    const row = (id: number, length = 16) =>
        JSON.stringify(
            Object.fromEntries(
                Array.from({ length }, (_, i) => [
                    "漢😀" + i,
                    i === 4
                        ? { a: { a: { a: { a: { a: id } } } }, b: id }
                        : [id, i],
                ]),
            ),
        );
    const short = row(3, 10);
    const input = `[${row(1)},${row(2)},${short},${short.slice(0, -1)},"漢😀5":"again","__proto__":true}]`;
    const source = `
        const rows = JSON.parse(${JSON.stringify(input)});
        for (const row of rows) {
            console.log(Object.keys(row).join("|"), JSON.stringify(row));
        }
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("JSON.parse validates raw keys even when learned from escaped names", () => {
    const inputs = [
        String.raw`[{"a":1,"x\\n":2},{"a":3,"x\n":4}]`,
        String.raw`[{"a":1,"x\"y":2},{"a":3,"x"y":4}]`,
        '[{"a":1,"x\\t":2},{"a":3,"x\t":4}]',
        '[{"a":1,"long":2},{"a":3,"lo',
    ];
    const source = `
        for (const text of ${JSON.stringify(inputs)}) {
            try { console.log(JSON.stringify(JSON.parse(text))); }
            catch (error) { console.log(error.name); }
        }
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("JSON.parse preserves error offsets after a repeated key prefix without calling the reviver", () => {
    const prefix = '[{"😀":1,"b":2},{"😀":3,"b":4},{"😀":5,';
    const inputs = [
        '"b" 6}]',
        '"c" 6}]',
        '"b\\q":6}]',
        '"b":6,}]',
        '"b":6}]x',
        '"b":',
    ].map((tail) => prefix + tail);
    const source = `
        let visits = 0;
        for (const text of ${JSON.stringify(inputs)}) {
            try { JSON.parse(text, () => { visits++; }); }
            catch (e) { console.log(e.name, visits, e.message); }
        }
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    const normalize = (s: string) =>
        s
            .trim()
            .split("\n")
            .map((line) => [
                ...line.split(" ").slice(0, 2),
                line.match(/position (\d+)/)?.[1],
            ]);
    assert.deepEqual(
        normalize(run.stdout),
        normalize(runOracle(source).stdout),
    );
    assert.deepEqual(run.stdout.trim().split("\n"), [
        ...["6", "6", "q", "}"].map(
            (token, i) =>
                `SyntaxError 0 Unexpected token '${token}' in JSON at position ${prefix.length + [4, 4, 3, 6][i]!}`,
        ),
        `SyntaxError 0 Unexpected non-whitespace character after JSON at position ${prefix.length + 7}`,
        "SyntaxError 0 Unexpected end of JSON input",
    ]);
});
test("JSON.parse reviver visits children then root", () =>
    expectProgram(
        `let log=[];let x=JSON.parse('{"b":[1,2],"a":3}',function(k,v){log.push(k);return v});console.log(log.length,'['+log.join('|')+']',x.b[1],x.a)`,
        "5 [0|1|b|a|] 2 3\n",
    ));
test("JSON.parse reviver deletes properties and owns root wrapper", () =>
    expectProgram(
        `let holder;let x=JSON.parse('{"a":1,"b":2}',function(k,v){if(k===''){holder=this}if(k==='a')return undefined;return v});console.log(Object.keys(x).join(','),Object.getPrototypeOf(holder)===Object.prototype,Object.keys(holder).join(','))`,
        "b true \n",
    ));
test("JSON.parse reviver ignores failed ordinary delete and define", () =>
    expectProgram(
        `let a=JSON.parse('[1,2]',function(k,v){if(k==='0')Object.defineProperty(this,'1',{configurable:false});if(k==='1')return 22;return v});let o=JSON.parse('{"a":1,"b":2}',function(k,v){if(k==='a')Object.defineProperty(this,'b',{configurable:false});if(k==='b')return undefined;return v});console.log(a[0],a[1],o.a,o.b)`,
        "1 2 1 2\n",
    ));
test("JSON.stringify primitive values", () =>
    expectProgram(
        `for(let x of [null,true,false,0,-0,12.5,NaN,Infinity,-Infinity,undefined,Symbol('x')])console.log(JSON.stringify(x))`,
        "null\ntrue\nfalse\n0\n0\n12.5\nnull\nnull\nnull\nundefined\nundefined\n",
    ));
test("JSON.stringify classifies numeric boundaries with and without a replacer", () => {
    const values = [
        NaN,
        Infinity,
        -Infinity,
        -0,
        0,
        0.5,
        -1.25,
        Number.MIN_VALUE,
        -Number.MIN_VALUE,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        2 ** 53 - 1,
        -(2 ** 53 - 1),
        2 ** 53,
        -(2 ** 53),
        2 ** 53 + 2,
        -(2 ** 53 + 2),
    ];
    const source = values
        .map((x) => (Object.is(x, -0) ? "-0" : String(x)))
        .join(",");
    expectProgram(
        `const a=[${source}];console.log(JSON.stringify(a));console.log(JSON.stringify(a,(k,v)=>v));`,
        (JSON.stringify(values) + "\n").repeat(2),
    );
});
test("JSON.stringify quotes controls and surrogates", () => {
    const value = 'a"\\\n\t\u0000\ud800\udc00\ud800x';
    expectProgram(
        `console.log(JSON.stringify(${JSON.stringify(value)}))`,
        JSON.stringify(value) + "\n",
    );
});
test("JSON.stringify nested arrays and objects", () =>
    expectProgram(
        `console.log(JSON.stringify([1,undefined,null,{a:true}]));console.log(JSON.stringify({a:1,b:undefined,c:[2]}))`,
        '[1,null,null,{"a":true}]\n{"a":1,"c":[2]}\n',
    ));
test("JSON.stringify detects cycles and clears guard after a throw", () =>
    expectProgram(
        `let a=[];a.push(a);try{JSON.stringify(a)}catch(e){console.log(e.name)}a.pop();console.log(JSON.stringify(a))`,
        "TypeError\n[]\n",
    ));
test("JSON.stringify invokes toJSON with each property key", () =>
    expectProgram(
        `let o={a:{toJSON:function(k){return k+'!'}},b:[{toJSON:function(k){return k+'?'}}]};console.log(JSON.stringify(o));console.log(JSON.stringify({toJSON:function(k){return k+'root'}}))`,
        '{"a":"a!","b":["0?"]}\n"root"\n',
    ));
test("JSON.stringify unwraps primitive wrapper objects", () =>
    expectProgram(
        `console.log(JSON.stringify([new Boolean(true),new Number(2),new String('a')]));console.log(JSON.stringify({b:new Boolean(false),n:new Number(3),s:new String('x')}))`,
        '[true,2,"a"]\n{"b":false,"n":3,"s":"x"}\n',
    ));
test("JSON.stringify invokes BigInt toJSON before the replacer", () =>
    expectProgram(
        `
  BigInt.prototype.toJSON=function(key){'use strict';console.log(typeof this,key);return 'converted'};
  console.log(JSON.stringify({n:1n}));
  delete BigInt.prototype.toJSON;
  try{JSON.stringify(Object(2n))}catch(error){console.log(error.name)}
  try{JSON.stringify(3n,function(key,value){return value})}catch(error){console.log(error.name)}
`,
        'bigint n\n{"n":"converted"}\nTypeError\nTypeError\n',
    ));
test("JSON.stringify replacer function receives holder and key", () =>
    expectProgram(
        `let a={x:1,y:2};console.log(JSON.stringify(a,function(k,v){if(k==='x')return v+5;if(k==='y')return undefined;return v}));console.log(JSON.stringify([1,2],function(k,v){if(k==='1')return undefined;return v}))`,
        '{"x":6}\n[1,null]\n',
    ));
test("JSON.stringify replacer array controls object keys recursively", () =>
    expectProgram(
        `let a={a:{b:2,c:3},b:1,c:4};console.log(JSON.stringify(a,['c','b','a','b']));console.log(JSON.stringify({a:1},[]))`,
        '{"c":4,"b":1,"a":{"c":3,"b":2}}\n{}\n',
    ));
test("JSON operations recognize array proxies and observe their length", () =>
    expectProgram(
        `let r=new Proxy(['b'],{});console.log(JSON.stringify({a:1,b:2},r));let a=new Proxy([], {get(t,k){if(k==='length')return 2;return Number(k)}});console.log(JSON.stringify(a));let seen=0;JSON.parse('[null,null]',function(k,v){if(k==='0')this[1]=new Proxy([],{});if(k==='other')seen++;return v});console.log(seen)`,
        '{"b":2}\n[0,1]\n0\n',
    ));
test("JSON.stringify space indents nested arrays and objects", () =>
    expectProgram(
        `console.log(JSON.stringify({a:[1,{b:2}]},null,'  '));console.log(JSON.stringify([1,2],null,1))`,
        '{\n  "a": [\n    1,\n    {\n      "b": 2\n    }\n  ]\n}\n[\n 1,\n 2\n]\n',
    ));

// Fast paths (roadmap item 14): keys shared through a per-parse cache, exact
// decimals without ToNumber, array elements by Number key, strings quoted and
// integers written straight into the stringify builder. Under GC stress every
// member is a collection, which also invalidates the key cache.
const fastPathSource = String.raw`
const texts=['{"a":1,"a":2,"b":[1,2,{"a":"x"}]}',
 '[0.1,0.2,0.3,1.5,-2.5,123.456,0.000001,9007199254740.993,1234567890.12345,99999999999999.9,0.30000000000000004,-0.0,12.5e-3,5e-324,123456789012345.6,0.1234567890123456,1.0000000000000002]',
 '{"k\\u0041":1,"kA":2,"\\"q":3,"é":4,"":5,"long key with spaces":6}',
 JSON.stringify(Array.from({length:40},(_, i)=>({["key"+i]:i,["key"+(i%7)]:"v"+i})))];
for(const t of texts){const v=JSON.parse(t);console.log(JSON.stringify(v),Object.is(JSON.parse("-0.0"),-0),Object.keys(v).length);}
console.log(JSON.stringify([0,-0,9,-98765,2**31,2**53-1,-(2**53-1),2**53,2**53+2,1e21,4294967295,0.5,-1e-7,NaN,Infinity]));
console.log(JSON.stringify({a:"x\"y\\z\n\u0001\ud800é😀",b:["","plain","tab\there"],"key\"q":1,"ключ":[true,false,null]}));
console.log(JSON.stringify([1,[2,{toJSON(k){return "k="+k+typeof k}}]]),JSON.stringify([5,6],(k,v)=>Array.isArray(v)?v:k+typeof k));
const holes=[1,,3];holes.length=5;console.log(JSON.stringify(holes));
for(const bad of ['{"a" 1}','{"a\\x":1}','[1,]','{"a":01}','1.','.5','-']){try{JSON.parse(bad);console.log('accepted',bad)}catch(e){console.log(e.name)}}
`;
test("JSON fast paths agree with Node.js under GC stress", () => {
    const run = runOnHost(fastPathSource);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(fastPathSource).stdout);
});

// Plain data (issue #45): a shaped object's keys come off its shape chain and
// its values off the slots, a dense array's elements off the element table;
// everything that may observe or change the object on the way (toJSON,
// replacers, getters, deletes, additions, Proxies, many properties, index
// keys) goes through the generic path. Compared with Node.js under GC stress.
const plainDataSource = String.raw`
const log=(...a)=>console.log(a.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' '));
const items=[];for(let i=0;i<40;i++)items.push({id:i,name:'item'+i,tags:['a','b',i%3?'c':'\u00e9\ud83d\ude00'],price:i*1.5,nested:{ok:i%2===0,n:-i,empty:{},list:[]}});
log(JSON.stringify(items));log(JSON.stringify(items,null,2).length,JSON.stringify(items,['id','nested','n']));
// Shapes shared between objects, with and without toJSON, added later or on the prototype.
const a={x:1,y:2},b={x:3,y:4};b.toJSON=function(k){return 'b:'+k};const c={x:5,y:6};
log(JSON.stringify([a,b,c,{x:7,y:8,toJSON(){return {z:9}}}]));
Object.prototype.toJSON=function(){return 'proto'};log(JSON.stringify([a,{q:1}]));delete Object.prototype.toJSON;log(JSON.stringify([a,{q:1}]));
class P{constructor(){this.u=1;this.v=2}}P.prototype.toJSON=function(){return 'P'};log(JSON.stringify({p:new P(),a}));
// A toJSON or replacer that changes the holder while it is being walked.
const h={a:1,b:{toJSON(){delete h.c;h.e='added';h.d='changed';return 'B'}},c:3,d:4};log(JSON.stringify(h),Object.keys(h));
const h2={a:1,b:2,c:3};log(JSON.stringify(h2,function(k,v){if(k==='a'){this.c=30;delete this.b;this.z=1}return v}));
const arr=[1,{toJSON(){arr.length=1;arr.push('p');return 'T'}},3,4];log(JSON.stringify(arr));
const arr2=[1,2,3];log(JSON.stringify(arr2,function(k,v){if(k==='0'){arr2[2]=undefined;delete arr2[1]}return v}));
// Accessors, non-enumerable, symbol and index keys, __proto__, dictionaries.
const g={get a(){return 'got'},b:1};log(JSON.stringify(g));
const ne={a:1};Object.defineProperty(ne,'hidden',{value:2,enumerable:false});ne.b=3;log(JSON.stringify(ne));
const sy={[Symbol('s')]:1,a:2,2:'two',1:'one','-1':'minus','01':'zero one'};log(JSON.stringify(sy));
const pr={};pr['__proto__']=1;Object.defineProperty(pr,'__proto__',{value:'own',enumerable:true,configurable:true,writable:true});log(JSON.stringify(pr));
const big={};for(let i=0;i<130;i++)big['k'+i]=i;log(JSON.stringify(big).length,Object.keys(JSON.parse(JSON.stringify(big))).slice(126).join());
const mid={};for(let i=0;i<70;i++)mid['m'+i]=i%2?i:'s'+i;log(JSON.stringify(mid));
const del={a:1,b:2,c:3};delete del.b;del.d=4;log(JSON.stringify(del));
// Holes, sparse and exotic arrays, boxed primitives, undefined and functions in slots.
const holes=[1,,3];holes.length=6;holes[5]=5;log(JSON.stringify(holes));
const sparse=[];sparse[3]=1;sparse[100]=2;log(JSON.stringify(sparse));
const named=[1,2];named.extra='x';log(JSON.stringify(named));
Array.prototype[1]='inherited';log(JSON.stringify([0,,2]));delete Array.prototype[1];
log(JSON.stringify([undefined,function(){},Symbol('x'),new Number(1),new String('s'),new Boolean(false),null,NaN,-0,1e21,2**53]));
log(JSON.stringify({u:undefined,f(){},s:Symbol('x'),n:new Number(2),d:new Date(0),r:/re/,m:new Map([[1,2]])}));
log(JSON.stringify(new Proxy([1,2],{})),JSON.stringify(new Proxy({a:1,b:2},{get(t,k){return typeof k==='string'&&k in t?t[k]*2:t[k]}})));
// Cycles are TypeErrors whatever the path, and the object is usable afterwards.
const cyc={a:{b:{}}};cyc.a.b.c=cyc;try{JSON.stringify(cyc)}catch(e){log(e.name)}cyc.a.b.c=1;log(JSON.stringify(cyc));
const cya=[[[]]];cya[0][0].push(cya);try{JSON.stringify([cya])}catch(e){log(e.name)}
// A shared descendant is complete before the next branch visits it.
const shared={z:1,a:[null,Infinity,-0]},pair={left:shared,right:shared};
log(JSON.stringify(pair));shared.a.push(pair);
try{JSON.stringify(pair)}catch(e){log(e.name)}
shared.a.pop();log(JSON.stringify(pair));
`;
test("JSON.stringify plain-data path agrees with Node.js under GC stress", () => {
    const run = runOnHost(plainDataSource);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(plainDataSource).stdout);
});

test("JSON.stringify resumes at the pending key after late callbacks under GC stress", () => {
    const source = `
    const trace = [], stop = new Error('stop');
    const shared = {z:1, a:[-0, NaN, Infinity, -Infinity]};
    const hook = Object.create({toJSON(key) {
        trace.push('toJSON:' + key + ':' + typeof key);
        delete holder.deleted;
        holder.added = 99;
        Object.defineProperty(holder, 'later', {get() {
            trace.push('later');
            return {kept:true};
        }, enumerable:true, configurable:true});
        list.length = 3;
        list[2] = 'changed';
        trace.push(JSON.stringify({nested:shared}));
        try { JSON.stringify([[[[[[1n]]]]]]); } catch (e) { trace.push(e.name); }
        return undefined;
    }});
    const list = [shared, hook, 2, 3];
    const holder = {first:shared, list, deleted:1, later:2, right:shared};
    const graph = [{a:[{b:[holder]}]}];
    console.log(JSON.stringify(graph), trace.join('|'));
    trace.length = 0;
    const proxy = new Proxy({2:'two', 1:'one', z:0, a:1}, {
        get(t,k) { trace.push('get:' + k); return t[k]; },
        ownKeys(t) { trace.push('keys'); return ['2','1','z','a']; }
    });
    const tail = {before:shared, get late() {
        trace.push('late');
        list.push(9);
        throw stop;
    }};
    list[1] = proxy;
    list[2] = tail;
    try { JSON.stringify(graph); } catch (e) { console.log(e===stop, trace.join('|')); }
    trace.length = 0;
    list[2] = {toJSON(k) { trace.push('replace:' + k); list.push(10); return 42; }};
    console.log(JSON.stringify(graph), trace.join('|'));
    trace.length = 0;
    const edges = {z:undefined, f:()=>0, sym:Symbol(), a:[,undefined,()=>0,Symbol()], 10:1, 2:2};
    console.log(JSON.stringify([shared, edges, shared]));
    console.log(JSON.stringify([shared, edges], function(k,v) {
        trace.push(k); return k==='z' ? 7 : v;
    }, 2), trace.join('|'));
    console.log(JSON.stringify(edges,['a','10','2','10'], ' '));
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("nested stringify owns its ancestors across success and throw", () => {
    const source = `
    for (const pretty of [false,true]) {
        const trace = [];
        const shared = {x:1};
        const root = {left:shared, right:shared, visit:{toJSON(k) {
            trace.push(k);
            root.visit = 1;
            trace.push(JSON.stringify(root, null, pretty ? 1 : 0));
            root.visit = 1n;
            try { JSON.stringify(root, null, pretty ? 1 : 0); }
            catch (e) { trace.push(e.name); }
            root.visit = 2;
            return root;
        }}};
        try { JSON.stringify([[[[[root]]]]]); }
        catch (e) { trace.push(e.name); }
        console.log(trace.join('|'), JSON.stringify(root));
    }
    `;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

const joinGuardSource = String.raw`
const snapshot = globalThis.__nonaMemoryDiagnostic;
const words = new Uint32Array(${fields.length * 2});
function builderCurrent() {
    if (!snapshot) return 0;
    snapshot(words, 0);
    const i = ${fields.indexOf("builderCurrent") * 2};
    return words[i] + words[i + 1] * 4294967296;
}
for (const gap of [0, 1]) {
    const trace = [], stop = new Error('callback');
    let mode = 'normal';
    const parent = ['x'.repeat(5000), {
        toJSON(k) {
            trace.push('toJSON:' + k);
            const suspended = builderCurrent();
            try {
                const text = parent.join('|');
                trace.push('joined:' + text.length + ':' + text.slice(-7));
            } catch (e) {
                if (builderCurrent() !== suspended) throw new Error('join changed suspended storage');
                trace.push('join throw:' + (e === stop));
                if (mode === 'escape') throw e;
            }
            parent[2] = 4;
            if (mode === 'cycle' || mode === 'caught') return parent;
            return 'done';
        },
        toString() {
            trace.push('toString');
            if (mode === 'caught' || mode === 'escape') throw stop;
            trace.push('recursive join:' + parent.join());
            return 'item';
        }
    }, 3];
    for (const scenario of ['normal', 'cycle', 'caught', 'escape', 'normal']) {
        mode = scenario;
        const before = builderCurrent();
        try {
            const text = JSON.stringify(parent, null, gap);
            console.log(scenario, text.length, text.slice(-16));
        } catch (e) { console.log(scenario, e.name, e === stop); }
        if (builderCurrent() !== before) throw new Error('builder leak: ' + scenario);
        mode = 'normal';
        const text = parent.join('|');
        console.log('reuse', text.length, text.slice(-7), trace.join(';'));
        trace.length = 0;
    }

    const active = [1, {
        toString() {
            active[1] = 2;
            trace.push(JSON.stringify(active, null, gap));
            trace.push('join after stringify:' + active.join());
            active[1] = {toJSON() { throw stop; }};
            try { JSON.stringify(active, null, gap); }
            catch (e) { trace.push('callback throw:' + (e === stop)); }
            active[1] = active;
            try { JSON.stringify(active, null, gap); }
            catch (e) { trace.push('cycle:' + e.name); }
            trace.push('join after throws:' + active.join());
            active[1] = 3;
            return 'done';
        }
    }, 4];
    console.log(active.join('|'), trace.join(';'));
    console.log(active.join('|'), JSON.stringify(active, null, gap));
    active[1] = active;
    console.log('real join cycle', active.join('|'));
    try { JSON.stringify(active, null, gap); }
    catch (e) { console.log(e.name); }
    active[1] = 3;
    console.log(active.join('|'), JSON.stringify(active, null, gap));
}
`;
for (const growth of ["contiguous", "segmented"])
    test(`JSON and array join own independent cycle guards (${growth}) under GC stress`, () =>
        withJsonBuffers(growth, "adaptive", () => {
            const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
            configureDiagnostics();
            try {
                const requireSnapshot = diagnostics
                    ? "if (!globalThis.__nonaMemoryDiagnostic) throw new Error('missing diagnostics');"
                    : "";
                const run = runOnHost(requireSnapshot + joinGuardSource, {
                    gcStress: true,
                });
                assert.equal(run.status, 0, run.stderr);
                assert.equal(run.stdout, runOracle(joinGuardSource).stdout);
            } finally {
                if (previous === undefined)
                    delete process.env.NONA_MEMORY_DIAGNOSTICS;
                else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
            }
        }));

// Build expected text independently of the host engine's nesting limit.
const deepSource = String.raw`
let arrays=1, objects=1;
for(let depth=1;depth<=10000;depth++){
    arrays=[arrays];
    objects={d:objects};
    if(depth===10||depth===100||depth===1000||depth===10000){
        if(JSON.stringify(arrays)!=='['.repeat(depth)+'1'+']'.repeat(depth))throw new Error('array '+depth);
        if(JSON.stringify(objects)!=='{"d":'.repeat(depth)+'1'+'}'.repeat(depth))throw new Error('object '+depth);
    }
}
let deep=1;
for(let depth=2;depth<=100000;depth+=2){
    deep=[{d:deep}];
    if(depth===10||depth===100||depth===1000||depth===10000){
        const expected='[{"d":'.repeat(depth/2)+'1'+'}]'.repeat(depth/2);
        console.log(JSON.stringify(deep)===expected);
    }
}
// Replacer lists still use the stack-limited generic serializer.
for(let k=0;k<2;k++){try{JSON.stringify(deep,['d'])}catch(e){console.log(e.name)}}
console.log(JSON.stringify(deep).length);
`;
test("JSON.stringify iterates deep plain data and retains generic stack limits", () => {
    const run = runOnHost(deepSource, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
        run.stdout,
        "true\ntrue\ntrue\ntrue\nRangeError\nRangeError\n400001\n",
    );
});

// Issue #465: the SyntaxError names the unexpected code unit and its position,
// the end of the input, or data after the value. Positions match V8; the
// wording is Nona's own, so the output is not compared with Node.js.
test("JSON.parse SyntaxError messages name the token and position", () => {
    const inputs = [
        "{'a':1}",
        "[1,]",
        "",
        '{"a":1} x',
        '"abc',
        '"\\q"',
        "01",
        '{"a\\x":1}',
        '"\\u12g4"',
        "-",
        " [1, 2 x",
    ];
    const source = `for(const s of ${JSON.stringify(inputs)}){try{JSON.parse(s);console.log('accepted',s)}catch(e){console.log(e.name+": "+e.message)}}`;
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
        run.stdout,
        [
            "SyntaxError: Unexpected token ''' in JSON at position 1",
            "SyntaxError: Unexpected token ']' in JSON at position 3",
            "SyntaxError: Unexpected end of JSON input",
            "SyntaxError: Unexpected non-whitespace character after JSON at position 8",
            "SyntaxError: Unexpected end of JSON input",
            "SyntaxError: Unexpected token 'q' in JSON at position 2",
            "SyntaxError: Unexpected token '1' in JSON at position 1",
            "SyntaxError: Unexpected token 'x' in JSON at position 4",
            "SyntaxError: Unexpected token 'g' in JSON at position 5",
            "SyntaxError: Unexpected end of JSON input",
            "SyntaxError: Unexpected token 'x' in JSON at position 7",
            "",
        ].join("\n"),
    );
});

for (const [growth, reservation] of jsonBufferStrategies)
    test(`JSON direct floating-point ${growth}/${reservation} matches Node`, () =>
        withJsonBuffers(growth, reservation, () => {
            const source =
                "const serialize=JSON.stringify;\n" + jsonNumberSource;
            const result = runOnHost(source, { gcStress: false });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout, runOracle(source).stdout);
        }));

test("JSON direct floating-point GC-stress smoke", () => {
    const source = `const a=[-0,5e-324,-5e-324,1e21,NaN,Infinity];
        console.log(JSON.stringify({a:a,b:new Number(1.005),c:'中'}));`;
    const result = runOnHost(source, { gcStress: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, runOracle(source).stdout);
});
