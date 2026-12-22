import { test } from "node:test";
import assert from "node:assert/strict";
import {
    compile,
    compileModuleToIR,
    compileToIR,
    modulePath,
} from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { resolveRelative } from "../src/frontend/modules.js";
import { hostTarget } from "./helpers/program.js";
import { runNative } from "./helpers/native.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import {
    readCacheLayout,
    methodCacheLayout,
} from "../src/runtime/read-cache-layout.js";

const hot = `
function read(o) { return o.value; }
const objects = [{value:7,a:1},{value:7,b:1},{value:7,c:1}];
let sum = 0;
for (let i = 0; i < 1200; i++) sum += read(objects[i % 3]);
console.log(sum);`;

test("member source attribution survives cross-module inlining", () => {
    const entry = modulePath("entry.js"),
        reader = modulePath("reader.js");
    const files: Record<string, string> = {
        [entry]:
            "import {read} from './reader.js'; console.log(read({value:7}));",
        [reader]: "export function read(o){return o.value;}",
    };
    const ir = compileModuleToIR(files[entry]!, "entry.js", {
        resolve: resolveRelative,
        read: (path) => files[path],
    });
    const sites = ir.functions.flatMap((fn) =>
        fn.blocks.flatMap((block) =>
            block.operations
                .filter(
                    (op) => op.kind === "property" && op.keyName === "value",
                )
                .map((op) => ({ fn, op })),
        ),
    );
    assert.ok(sites.some((site) => site.fn.id.startsWith("js.module.")));
    for (const { op } of sites) {
        assert.ok(op.kind === "property");
        assert.equal(ir.scripts?.[op.sourceScript!], reader);
        assert.equal(op.sourceOffset, files[reader]!.indexOf("o.value"));
    }
});

test("additional realm caches retain diagnostic counters and source metadata", () => {
    const program = generate(compileToIR("var other=__nonaCreateRealm();"), {
        realms: 1,
        propertyCache: { diagnostics: true },
    });
    const sites = program.fragments.filter(
        (f) => f.name.startsWith("R1$ic.") && f.name.endsWith(".read-site"),
    );
    assert.ok(sites.length > 0);
    const table = program.fragments.find(
        (f) => f.name === "rt.callStatsTable",
    )!;
    const targets = new Set(table.fixups.map((f) => f.target));
    for (const site of sites)
        assert.ok(targets.has(site.name.slice(0, -".read-site".length)));
});

function diagnostic(
    strategy: 2 | 4 | 8 | "adaptive",
    source = hot,
    extra: { gcStress?: boolean; callStats?: boolean } = {},
) {
    const result = compile(source, {
        fileName: "cache-test.js",
        target: hostTarget,
        propertyCache: { strategy, diagnostics: true },
        ...extra,
    });
    assert.ok(result.ok, JSON.stringify(result));
    const run = runNative(result.image);
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
    return { stdout: run.stdout.toString(), report: run.stderr.toString() };
}

function count(report: string, event: string): number {
    return report.split("\n").reduce((total, line) => {
        if (!line.includes("key=value ") || !line.endsWith(" " + event))
            return total;
        return total + Number(line.trim().split(/\s+/)[0]);
    }, 0);
}

test("adaptive own reads stop three-shape capacity churn and report attribution", () => {
    const baseline = diagnostic(2),
        adaptive = diagnostic("adaptive");
    assert.equal(baseline.stdout, "8400\n");
    assert.equal(adaptive.stdout, baseline.stdout);
    assert.match(adaptive.report, /ic .*cache-test.js.*key=value /);
    assert.equal(count(adaptive.report, "distinct"), 3);
    assert.equal(count(adaptive.report, "extensionAllocations"), 1);
    assert.ok(count(baseline.report, "shapeLookup") >= 1200);
    assert.ok(count(adaptive.report, "shapeLookup") < 10);
    assert.ok(count(adaptive.report, "hit2") > 300);
    assert.equal(count(adaptive.report, "epochChanges"), 0);
});

test("a displaced hot shape returns to the first inline slot", () => {
    const run = diagnostic(
        "adaptive",
        `
        function read(o) { return o.value; }
        const objects = [
            {value:11,a:1}, {b:1,value:21}, {c:1,padding:2,value:31},
            {d:1,value:41}, {e:1,padding:2,extra:3,value:51}
        ];
        let sum = 0;
        const after = [];
        for (let i = 0; i < 522; i++) {
            const value = read(objects[i < 5 ? i : i < 517 ? 2 : i - 517]);
            if (i < 517) sum += value;
            else after.push(value);
        }
        console.log(sum, after.join(','));
    `,
        { gcStress: true },
    );
    assert.equal(run.stdout, "16027 11,21,31,41,51\n");
    assert.equal(count(run.report, "extensionAllocations"), 1);
    // The two shapes displaced before the extension existed are filled again.
    assert.equal(count(run.report, "shapeLookup"), 7);
    assert.ok(count(run.report, "hit2") > 0);
    assert.ok(count(run.report, "hit0") > 450);
});

test("fixed capacities and bounded adaptive eviction preserve eight-shape reads", () => {
    const source = `
function read(o) { return o.value; }
const objects = [];
for (let i=0;i<9;i++) { const o={value:7}; o['key'+i]=1; objects.push(o); }
let sum=0;
for(let i=0;i<900;i++) sum+=read(objects[i%9]);
console.log(sum);`;
    for (const strategy of [4, 8, "adaptive"] as const) {
        const run = diagnostic(strategy, source);
        assert.equal(run.stdout, "6300\n");
        assert.equal(count(run.report, "distinct"), 9);
        assert.ok(count(run.report, "evictions") > 0);
        if (strategy === "adaptive")
            assert.equal(count(run.report, "extensionAllocations"), 1);
    }
});

test("one and two shapes allocate no extension; diagnostics compose with call statistics", () => {
    const run = diagnostic("adaptive", hot.replace("i % 3", "i % 2"), {
        callStats: true,
    });
    assert.equal(run.stdout, "8400\n");
    assert.equal(count(run.report, "distinct"), 2);
    assert.equal(count(run.report, "extensionAllocations"), 0);
    assert.equal(count(run.report, "shapeLookup"), 2);
    assert.match(run.report, /rt\.icGet/);
    const mono = diagnostic("adaptive", hot.replace("i % 3", "0"));
    assert.equal(count(mono.report, "distinct"), 1);
    assert.equal(count(mono.report, "shapeLookup"), 1);
    assert.equal(count(mono.report, "extensionAllocations"), 0);
});

test("method cache learns inherited slots shared by several prototypes (#716)", () => {
    const run = diagnostic(
        "adaptive",
        `
class Base { constructor() { this.x = 1; } value() { return 3; } }
class A extends Base {}
class B extends Base { value() { return 4; } }
const objects = [new A(), new B()];
let sum = 0;
for (let i = 0; i < 120; i++) sum += objects[i % 2].value();
console.log(sum);`,
        { gcStress: false },
    );
    assert.equal(run.stdout, "420\n");
    // Only the first read of each prototype goes through rt.icGet.
    assert.equal(count(run.report, "reads"), 2);
});

test("method cache never learns an empty entry for a null prototype (#716)", () => {
    const run = diagnostic(
        "adaptive",
        `
class Base { constructor() { this.x = 1; } value() { return 7; } }
const object = new Base(), proto = Base.prototype;
let sum = 0, missing = 0;
for (let i = 0; i < 6; i++) {
    if (i === 1) Object.setPrototypeOf(object, null);
    if (i === 4) Object.setPrototypeOf(object, proto);
    try { sum += object.value(); }
    catch (error) { if (error instanceof TypeError) missing++; else throw error; }
}
console.log(sum, missing);`,
        { gcStress: false },
    );
    assert.equal(run.stdout, "21 3\n");
});

test("cached own accessors reread the getter and preserve every call (#716)", () => {
    const run = diagnostic(
        "adaptive",
        `
let reads = 0;
function body(x) { "use strict"; return this.w + x; }
const o = { w: 3, get value() { reads++; return body; } };
let sum = 0;
for (let i = 0; i < 40; i++) sum += o.value(i);
console.log(sum, reads);`,
        { gcStress: false },
    );
    assert.equal(run.stdout, "900 40\n");
    assert.equal(count(run.report, "accessor"), 40);
    assert.equal(count(run.report, "misses"), 1);
});

test("own getter cache respects redefinition, deletion and exceptions (#716)", () => {
    const source = `
const log = [];
const o = { x:1, get value(){return this.x;} };
for (let i=0; i<10; i++) {
    if (i===2) Object.defineProperty(o,'value',{configurable:true,get(){throw Error("boom")}});
    if (i===4) Object.defineProperty(o,'value',{configurable:true,set(x){}});
    if (i===6) Object.defineProperty(o,'value',{configurable:true,get(){delete this.value; return 6;}});
    if (i===8) o.value=8;
    try { log.push(String(o.value)); } catch (e) { log.push(e.message); }
}
console.log(log.join('|'));`;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, runOracle(source).stdout);
    }
});

test("diagnostics separate inherited epoch invalidation and accessor fallbacks", () => {
    const run = diagnostic(
        "adaptive",
        `
function read(o){return o.value;}
const proto={}, objects=[];
Object.defineProperty(proto,'value',{value:7,writable:true,configurable:true});
for(let i=0;i<8;i++){const o={};o['key'+i]=1;Object.setPrototypeOf(o,proto);objects.push(o);}
let sum=0;
for(let r=0;r<7;r++) {
  if(r===5) Object.defineProperty(proto,'value',{get(){this.extra=1;return 9;},configurable:true});
  for(const o of objects)sum+=read(o);
}
console.log(sum);`,
    );
    assert.equal(run.stdout, "424\n");
    assert.ok(
        count(run.report, "epochChanges") > 0,
        run.report
            .split("\n")
            .filter((line) => line.includes("key=value "))
            .join("\n"),
    );
    assert.ok(count(run.report, "prototypeEpoch") > 0);
    assert.ok(count(run.report, "accessor") > 0);
});

test("Linux and Windows can link every cache layout with diagnostics", () => {
    for (const target of ["linux-x64", "win32-x64"] as const)
        for (const strategy of [2, 4, 8, "adaptive"] as const) {
            const result = compile(hot, {
                fileName: "cache-link.js",
                target,
                propertyCache: { strategy, diagnostics: true },
            });
            assert.ok(result.ok, JSON.stringify(result));
            assert.ok(result.image.length > 0);
        }
});

test("cache storage is bounded and diagnostic shape overflow is explicit", () => {
    assert.equal(readCacheLayout({ strategy: 2 }).size, 144);
    assert.equal(readCacheLayout({ strategy: 4 }).size, 176);
    assert.equal(readCacheLayout({ strategy: 8 }).size, 240);
    assert.equal(readCacheLayout().size, 152);
    assert.equal(methodCacheLayout().size, 280);
    const run = diagnostic(
        "adaptive",
        `
function read(o){return o.value;}
const objects=[];for(let i=0;i<35;i++){const o={value:7};o['key'+i]=1;objects.push(o);}
let sum=0;for(let i=0;i<140;i++)sum+=read(objects[i%35]);console.log(sum);`,
    );
    assert.equal(run.stdout, "980\n");
    assert.equal(count(run.report, "distinct"), 32);
    assert.ok(count(run.report, "distinctOverflow") > 0);
    assert.equal(count(run.report, "extensionAllocations"), 1);
});

test("polymorphic own reads preserve mutation, receivers and GC invariants", () => {
    const source = `
function read(o) { return o.value; }
function method(o) { return o.value(); }
const objects=[{value:1,a:0},{value:2,b:0},{value:3,c:0},{value:4,d:0},{value:5,e:0}];
const out=[];
for(let round=0;round<8;round++) {
  for(const o of objects) out.push(read(o));
  if(round===1) objects[2].value=33;
  if(round===2) { delete objects[3].value; Object.setPrototypeOf(objects[3],{value:44}); }
  if(round===3) Object.defineProperty(objects[1],'value',{get(){objects[0].value++; return this.b+22;},configurable:true});
  if(round===4) Object.setPrototypeOf(objects[3],{get value(){delete objects[4].value; return 45;}});
  if(round===5) Object.defineProperty(objects[4],'value',{value:55,writable:false});
}
const typed=new Uint8Array(2); typed.value=66;
const child=Object.create(typed);
for(let i=0;i<4;i++) { out.push(read(child)); typed.value++; }
const dictionary=Object.setPrototypeOf({value:90, x:0},null);
out.push(read(dictionary));
delete dictionary.value;
for(let i=0;i<4;i++) out.push(read(dictionary));
dictionary.value=91;
out.push(read(dictionary));
const proto={get value(){this.calls++; Object.setPrototypeOf(this,{value:88}); return this.calls;}};
const receiver={calls:0};
for(let i=0;i<3;i++) out.push(Reflect.get(proto,'value',receiver));
class Base { get value(){ this.calls++; delete this.extra; return this.calls; } }
class Sub extends Base { read(){ return super.value; } }
const sub=new Sub(); sub.calls=0; sub.extra=1;
for(let i=0;i<3;i++) out.push(sub.read());
function Wide(n){this.value=n; for(let i=0;i<12;i++)this['p'+i]=i; this.tail=n+1;}
function tail(o){return o.tail;}
const wide=[new Wide(10),new Wide(20),new Wide(30),new Wide(40),new Wide(50)];
for(let i=0;i<wide.length;i++)wide[i]['extra'+i]=0;
for(let i=0;i<30;i++){ const o=wide[i%5]; out.push(tail(o)); o.tail++; const garbage={i}; }
const methods=[{value(){return 1;},a:0},{value(){return 2;},b:0},{value(){return 3;},c:0}];
for(let i=0;i<12;i++)out.push(method(methods[i%3]));
console.log(out.join(','));`;
    const expected = runOracle(source).stdout;
    for (const gcStress of [false, true]) {
        const run = runOnHost(source, { gcStress });
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, expected, `gcStress=${gcStress}`);
    }
});
test("inherited reads retain hits when prototypes cycle past capacity (#800)", () => {
    const source = `
class Base { value() { return 1; } }
class A extends Base {}
class B extends Base {}
class C extends Base {}
class D extends Base {}
class E extends Base {}
const objects = [new A(),new B(),new C(),new D(),new E()];
function read(o) { return o.value; }
let hits=0;
const expected=Base.prototype.value;
for (let i=0;i<1000;i++) if(read(objects[i%5])===expected) hits++;
console.log(hits);
Base.prototype.value=function(){return 2;};
console.log(read(objects[0])(),read(objects[3])());
Object.defineProperty(Base.prototype,"value",{get(){return this===objects[0]?3:4;}});
console.log(read(objects[0]),read(objects[4]));
`;
    const run = diagnostic("adaptive", source, { gcStress: false });
    assert.equal(run.stdout, runOracle(source).stdout);
    const misses = count(run.report, "prototypeMiss");
    assert.ok(misses > 0 && misses < 750, "prototype misses: " + misses);
});
