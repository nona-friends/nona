import { test } from "node:test";
import assert from "node:assert/strict";
import {
    regexpVmDiagnosticSource,
    regexpVmDiagnosticPrelude,
} from "../src/runtime/regexp-vm-source.js";
import { regexpProtocolPreludeSource } from "../src/runtime/regexp-protocol-source.js";
import { runInNewContext } from "node:vm";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { checkCachePolicies, fillCache } from "./helpers/regexp-cache.js";

test("global collection across cache eviction matches Node under GC stress (#744)", () => {
    checkCachePolicies(String.raw`
const a=/(?:a+|b+)/g, b=new RegExp(a.source,"g"), other=new RegExp(a.source,"gi");
function collect(r) {
  r.lastIndex=3;
  const m="AaBBb".match(r);
  console.log(r.flags,JSON.stringify(m),r.lastIndex);
  return m;
}
const saved=collect(a);
collect(b); collect(other); collect(a);
${fillCache}
collect(b); collect(a); collect(other);
const changed={toString(){ a.compile("(?:b+)","g"); return "aabb"; }};
console.log(JSON.stringify(RegExp.prototype[Symbol.match].call(a,changed)),a.lastIndex);
collect(a); collect(b);
console.log(JSON.stringify(saved));
Object.defineProperty(b,"lastIndex",{writable:false});
try { "aa".match(b); } catch(e) { console.log(e.name,b.lastIndex); }
`);
});

// The global match loop in the engine (#389): RegExp.prototype[Symbol.match]
// lets one call of the builtin exec collect every matched string when the
// expression's exec is the builtin one and its own flags agree with the
// flags read; otherwise it runs the generic loop.
test("global match collected by the engine matches Node.js", () => {
    const source = String.raw`const lv = ["INFO", "WARN", "ERROR", "DEBUG"], sv = ["auth", "billing", "gateway"];
let log = "";
for (let i = 0; i < 60; i++) log += lv[i % 4] + " [" + sv[i % 3] + "] request " + i + "\n";
const patterns = [/(?:ERROR|WARN) \[(?:auth|gateway)\]/g, /(?:ERROR|WARN) \[(\w+)\]/g, /(?:ab|abc)/g, /(?:abc|ab)/g, /aa|a/g,
  /(?:WARN|ERROR) \[auth\]/gy, /(?:INFO|WARN) /gy, /ERROR \[auth\]/g, /request \d+/g, /(?:FATAL|TRACE)/g, /e/gi, /\d+/g];
for (const p of patterns) {
  p.lastIndex = 7;
  const m = log.match(p);
  console.log(String(p), p.lastIndex, m && m.length, m && m.slice(0, 4).join("|"), m && m[m.length - 1]);
  console.log(log.replace(p, "#").length, [...log.matchAll(p)].length, p.lastIndex);
}
for (const s of ["abcabab abc", "aaaaa", "INFO WARN ERROR", ""]) console.log(JSON.stringify(s.match(/(?:ab|abc)/g)), JSON.stringify(s.match(/aa|a/g)), JSON.stringify(s.match(/(?:INFO|WARN) /gy)));`;
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("repeat global collection rechecks flag and exec mutations after coercion (#714)", () => {
    const source = String.raw`
const re=/(?:a+|b+)/g;
function collect(r){console.log(JSON.stringify("AaBBb".match(r)),r.lastIndex);}
collect(re);collect(re);
collect(new RegExp(re.source,"gi"));
collect(new RegExp(re.source,"g"));
collect(re);
re.lastIndex=2;collect(re);
const proto=RegExp.prototype, orig=proto.exec;
const flags=Object.getOwnPropertyDescriptor(proto,"flags");
let reads=0;
const override=function(s){reads++;return orig.call(this,s);};
const operand={toString(){proto.exec=override;return "ab";}};
console.log(JSON.stringify(proto[Symbol.match].call(re,operand)),reads);
proto.exec=orig;
collect(re);
Object.defineProperty(proto,"flags",{get(){reads++;return "g";},configurable:true});
collect(re);console.log(reads);
Object.defineProperty(proto,"flags",flags);
collect(re);
const again={toString(){re.compile("(?:b+)","g");return "abb";}};
console.log(JSON.stringify(proto[Symbol.match].call(re,again)));
collect(re);
Object.defineProperty(re,"exec",{configurable:true,get(){reads++;return orig;}});
collect(re);console.log(reads);
delete re.exec;
collect(re);
Object.freeze(re);
try{collect(re);}catch(e){console.log(e.name);}
`;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("global match advances past empty matches like Node.js", () => {
    const source = String.raw`const high = String.fromCharCode(0xd83d), low = String.fromCharCode(0xde00), pair = high + low;
const texts = ["a" + pair + "b", pair + pair, "", "xx\nyy", low + high];
const patterns = [/(?:)/g, /(?:)/gu, /x*/g, /x*/gu, /(?:x|)/g, /\b/g, /$/gm, /^/gm, /[^]?/gu, /.?/gv];
for (const t of texts) for (const p of patterns) {
  const m = t.match(p);
  console.log(String(p), JSON.stringify(t), m && m.length, JSON.stringify(m), p.lastIndex);
}`;
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("global match keeps the generic loop's observable steps", () => {
    const source = String.raw`const text = "ab ab ab";
const show = (label, f) => { try { console.log(label, JSON.stringify(f())); } catch (e) { console.log(label, e.constructor.name); } };
// An exec on the instance, on RegExp.prototype and as a getter.
let calls = 0;
const own = /ab/g; own.exec = function (s) { calls++; return RegExp.prototype.exec.call(this, s); };
show("own", () => [text.match(own), calls, own.lastIndex]);
const original = RegExp.prototype.exec;
RegExp.prototype.exec = function (s) { calls++; return original.call(this, s); };
show("prototype", () => [text.match(/(?:ab|x)/g), calls]);
RegExp.prototype.exec = original;
let reads = 0;
Object.defineProperty(RegExp.prototype, "exec", { get() { reads++; return original; }, configurable: true });
show("getter", () => [text.match(/(?:ab|x)/g), reads]);
Object.defineProperty(RegExp.prototype, "exec", { value: original, writable: true, configurable: true });
// Subclasses: with and without their own exec.
class Counting extends RegExp { exec(s) { calls++; return super.exec(s); } }
class Plain extends RegExp {}
calls = 0;
show("subclass", () => [text.match(new Counting("(?:ab|x)", "g")), calls, text.match(new Plain("(?:ab|x)", "g"))]);
// lastIndex: reset to 0 first, left 0, and a non-writable one throws.
const re = /(?:ab|x)/g;
re.lastIndex = { valueOf() { calls++; return 3; } };
calls = 0;
show("lastIndex", () => [text.match(re), re.lastIndex, calls]);
const frozen = /(?:ab|x)/g; Object.defineProperty(frozen, "lastIndex", { value: 2, writable: false });
show("frozen", () => text.match(frozen));
show("frozen lastIndex", () => frozen.lastIndex);
// Flags: overrides that drop g, keep g without the y the expression has,
// or add u (with the flag property too: Node.js 22 reads global and
// unicode, the specification flags); a flags getter; and the d flag.
const noG = /(?:ab|x)/g; Object.defineProperties(noG, { flags: { value: "" }, global: { value: false } });
show("flags without g", () => { const m = text.match(noG); return [m[0], m.index, noG.lastIndex]; });
const sticky = /(?:ab|x)/gy; Object.defineProperty(sticky, "flags", { value: "g" });
show("flags without y", () => [text.match(sticky), "abab".match(sticky)]);
const addU = /(?:)/g; Object.defineProperties(addU, { flags: { value: "gu" }, unicode: { value: true } });
show("flags with u", () => (String.fromCharCode(0xd83d, 0xde00) + "x").match(addU));
const flags = Object.getOwnPropertyDescriptor(RegExp.prototype, "flags");
Object.defineProperty(RegExp.prototype, "flags", { get() { return flags.get.call(this); }, configurable: true });
show("flags getter", () => text.match(/(?:ab|x)/g));
Object.defineProperty(RegExp.prototype, "flags", flags);
show("d flag", () => text.match(/(?:ab|x)/dg));
// Not a RegExp: a Proxy and an object inheriting from RegExp.prototype.
show("proxy", () => RegExp.prototype[Symbol.match].call(new Proxy(/ab/g, {}), text));
show("fake", () => RegExp.prototype[Symbol.match].call(Object.create(RegExp.prototype, { flags: { value: "g" } }), text));
show("prototype receiver", () => RegExp.prototype[Symbol.match].call(RegExp.prototype, text));
// Array.prototype.push replaced: the collected result does not use it.
const push = Array.prototype.push;
show("push", () => { Array.prototype.push = function () { throw new Error("push"); }; try { return text.match(/(?:ab|x)/g); } finally { Array.prototype.push = push; } });`;
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("global match results survive collections", () => {
    const source = String.raw`let log = "";
for (let i = 0; i < 30; i++) log += (i % 2 ? "WARN" : "INFO") + " [auth] " + i + "\n";
const m = log.match(/(?:ERROR|WARN) \[(?:auth|gateway)\] \d/g);
const n = log.match(/(?:WARN|INFO) \[auth\]/g);
console.log(m.length, m.join("|"), n.length, n[0], n[n.length - 1], (String.fromCharCode(0xd83d, 0xde00) + "a").match(/(?:)/gu).length);`;
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("global offset hits enforce guarded pairs before skipping VM setup (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    const pattern = /\w*(?:1a|2b)|[A-Z]+(?=[0-9])|[a-z]+|\d+|,|\b/g;
    const compiled = vm.compile(pattern.source, pattern.flags);
    let setups = 0;
    function check(text: string, expectedSetups: number) {
        setups = 0;
        const re = { lastIndex: 9 };
        const got = vm.matchStrings(
            re,
            text,
            0,
            false,
            pattern.source,
            "g",
            false,
        );
        assert.deepEqual(got, text.match(pattern));
        assert.equal(setups, expectedSetups);
        assert.equal(re.lastIndex, 0);
        if (got) got[0] = "mutated";
    }
    for (let i = 0; i < 4; i++) check("AA11,!", 0);
    const program = compiled.program;
    assert.equal(program.cache.mask, 7);
    const size = program.stateSize;
    Object.defineProperty(program, "stateSize", {
        get() {
            setups++;
            return size;
        },
    });
    // No digit followed by a lower-case letter. No projected pair can occur.
    check("BB22,!", 0);
    // The next four inputs have identical projected keys. The first and
    // last exclude both guarded pairs, the middle two activate the arm.
    check("AB3x,!", 1);
    check("CD1a,!", 1);
    check("EF2b,!", 1);
    check("GH5y,!", 0);
    assert.notEqual(
        "AB3x,!".match(pattern)?.length,
        "AB1a,!".match(pattern)?.length,
    );
    // An ordinary VM search on a different pattern must not provide the
    // active flags or branch exclusions for the next cached match.
    vm.exec({ lastIndex: 0 }, "AZ", 0, false, "[a-z]", "iu");
    check("GH4z,!", 0);
    check("GH1a,!", 1);
    check("πβ12,!", 1);
    check("a".repeat(33), 1);
    const mismatch = { lastIndex: 4 };
    assert.equal(
        vm.matchStrings(
            mismatch,
            "AA11,!",
            0,
            false,
            pattern.source,
            "g",
            true,
        ),
        undefined,
    );
    assert.equal(mismatch.lastIndex, 4);
    assert.deepEqual(
        vm.matchStrings(
            mismatch,
            "AA11,!",
            2,
            false,
            pattern.source,
            "g",
            false,
        ),
        ["11", ","],
    );
    assert.equal(mismatch.lastIndex, 0);
});

test("global offset cache verifies character classes, collisions and fresh results (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    const pattern = /\w*(?:1a|2b)|[A-Z]+(?=[0-9])|[a-z]+|\d+|,|\b/g;
    function check(text: string, hit?: boolean) {
        vm.diagnostics.reset();
        const re = { lastIndex: 0 };
        const result = vm.matchStrings(
            re,
            text,
            0,
            false,
            pattern.source,
            "g",
            false,
        );
        assert.deepEqual(result, text.match(pattern));
        assert.equal(re.lastIndex, 0);
        if (hit !== undefined)
            assert.equal(!vm.diagnostics.snapshot().calls.search, hit);
        if (result !== null) result[0] = "mutated";
    }
    for (let i = 0; i < 4; i++) check("AB12,!", false);
    check("CD34,!", true);
    // The comma and '<' have equal low nibbles but different match results.
    check("EF56<!", false);
    check("AD78<!", true);
    check("AB1a,!", false);
    check("πβ12,!", false);
    check("!".repeat(33), false);
    check("AB12,!", false);
    check("ZZ88,!", true);

    // A zero-width match at every position includes the final position.
    const empty = /(?=.)|(?<=.)|^|$|(?=[.!]+)|\b|(?=a)|(?=b)|(?=c)/g;
    for (let i = 0; i < 6; i++) {
        const text = String(i).repeat(32);
        assert.deepEqual(
            vm.matchStrings(
                { lastIndex: 0 },
                text,
                0,
                false,
                empty.source,
                "g",
                false,
            ),
            text.match(empty),
        );
    }

    // Distinct literals and partial ranges make the whole corresponding
    // category ineligible, even when other categories can still be folded.
    const cases = [
        /1\d+|[0-4]+|[a-z]+(?=[A-Z])|[A-Z]+|[.!]+|[,:]+|\b/g,
        /\d+|[a-z]+|[A-Z]+|[!?.]+|[:]+|[,]+|\b/gy,
        /\d+|[a-z]+|[A-Z]+|[!?.]+|[:]+|[,]+|\b/giu,
        /(\d+)|[a-z]+|[A-Z]+|[!?.]+|[:]+|[,]+|\b/g,
        /[\D]+|[a-z]+|[A-Z]+|[!?.]+|[:]+|[,]+|\b/g,
    ];
    for (const re of cases) {
        for (const text of ["AB12", "AB12", "AB12", "AB12", "CD75", "AB12"]) {
            assert.deepEqual(
                vm.matchStrings(
                    { lastIndex: 0 },
                    text,
                    0,
                    re.sticky,
                    re.source,
                    re.flags,
                    re.unicode,
                ),
                text.match(re),
            );
        }
        const cache = vm.compile(re.source, re.flags).program.cache;
        if (re === cases[0]) assert.equal(cache.mask & 1, 0);
        else assert.equal(cache, null);
    }
    const source = String.raw`
const re = /\w*(?:1a|2b)|[A-Z]+(?=[0-9])|[a-z]+|\d+|,|\b/g;
let previous;
for(const text of ["AB12,!","AB12,!","AB12,!","AB12,!","CD34,!","EF56<!","AD78<!","AB1a,!","πβ12,!","ZZ88,!"]){
  re.lastIndex=3;
  const m=text.match(re);
  console.log(m===previous,re.lastIndex,JSON.stringify(m));
  previous=m; m[0]="mutated";
}
const upper = "AB12,!";
const oldSlice=String.prototype.slice, oldAt=String.prototype.charCodeAt, oldPush=Array.prototype.push;
let current;
try {
  String.prototype.slice=String.prototype.charCodeAt=Array.prototype.push=function(){throw Error("overridden")};
  current=upper.match(re);
}finally{
  String.prototype.slice=oldSlice;String.prototype.charCodeAt=oldAt;Array.prototype.push=oldPush;
}
console.log(JSON.stringify(current));
const original=RegExp.prototype.exec;
let gets=0,calls=0;
Object.defineProperty(re,"exec",{get(){gets++;return function(s){calls++;return original.call(this,s)}}});
console.log(JSON.stringify(upper.match(re)),gets,calls,re.lastIndex);
Object.defineProperty(re,"lastIndex",{writable:false});
try{upper.match(re)}catch(e){console.log(e.name,gets,calls)}
`;
    const stress = String.raw`
const re=/\w*(?:1a|2b)|[A-Z]+(?=[0-9])|[a-z]+|\d+|,|\b/g;
let first;
for(const text of ["AA11","BB22","CC33","DD44","EE55","AB3x,!","CD1a,!","EF2b,!","GH5y,!"]){
  const value=text.match(re);
  if(first===undefined)first=value;
  console.log(value.join("/"),first[0],re.lastIndex);
}
`;
    const gc = runOnHost(stress, { gcStress: true });
    assert.equal(gc.status, 0, gc.stderr);
    assert.equal(gc.stdout, runOracle(stress).stdout);
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("native offset projection compares every unit at both size limits (#714)", () => {
    const source = String.raw`
const re = /\w*(?:1a|2b)|[A-Z]+(?=[0-9])|[a-z]+|\d+|,|\b/g;
const empty = /(?=.)|(?<=.)|^|$|(?=[.!]+)|\b|(?=a)|(?=b)|(?=c)/g;
const first = 'A2b,';
for (let i = 0; i < 6; ++i) 'A87,'.match(re);
for (const n of [3,4,31,32,33]) {
    const prefix = "A" + "5".repeat(n - 2);
    for (const suffix of [",","<",",","\x7f","\x80","\ud800","π"]) {
        const text=prefix+suffix;
        re.lastIndex=5;
        const m=text.match(re);
        console.log(JSON.stringify(m),re.lastIndex);
        if(m)m[0]="changed";
    }
}
for(let i=0;i<6;i++) {
    const text=String(i).repeat(32);
    const m=text.match(empty);
    console.log(m.length,m.join("."),empty.lastIndex);
}
console.log(typeof globalThis.__nonaRegexpScan,JSON.stringify(first.match(re)));
`;
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("RegExp compile cache separates flags and caps pattern/flag pairs (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    const plain = vm.compile("p0", "");
    const global = vm.compile("p0", "g");
    assert.notEqual(plain, global);
    for (let i = 1; i < 128; i++) {
        vm.compile("p" + i, "");
        vm.compile("p" + i, "g");
    }
    assert.equal(vm.compile("p0", ""), plain);
    assert.equal(vm.compile("p0", "g"), global);
    assert.equal(vm.diagnostics.snapshot().counts.residentPairs, 256);
    assert.equal(vm.diagnostics.snapshot().counts.firstCompilations, 256);
    assert.equal(vm.diagnostics.snapshot().counts.cacheClears, 0);
    vm.diagnostics.reset();
    // A failed miss at capacity must leave every resident pair intact.
    assert.throws(() => vm.compile("(", "g"), SyntaxError);
    assert.equal(vm.diagnostics.snapshot().counts.residentPairs, 256);
    assert.equal(vm.diagnostics.snapshot().counts.cacheClears, 0);
    // The 257th pair reuses an existing pattern. Its old bucket must
    // be dropped along with every other entry before recording this pair.
    const insensitive = vm.compile("p0", "i");
    const cleared = vm.diagnostics.snapshot().counts;
    assert.equal(cleared.cacheMisses, 2);
    assert.equal(cleared.failedCompilations, 1);
    assert.equal(cleared.firstCompilations, 1);
    assert.equal(cleared.recompilations, 0);
    assert.equal(cleared.cacheClears, 1);
    assert.equal(cleared.cacheEvictions, 256);
    assert.equal(cleared.residentPairs, 1);
    assert.equal(cleared.peakResidentPairs, 256);
    vm.diagnostics.reset();
    assert.notEqual(vm.compile("p0", ""), plain);
    assert.notEqual(vm.compile("p0", "g"), global);
    assert.equal(vm.compile("p0", "i"), insensitive);
    const reloaded = vm.diagnostics.snapshot().counts;
    assert.equal(reloaded.cacheMisses, 2);
    assert.equal(reloaded.recompilations, 2);
    assert.equal(reloaded.firstCompilations, 0);
    assert.equal(reloaded.mapHits, 1);
    assert.equal(reloaded.residentPairs, 3);
    assert.equal(reloaded.peakResidentPairs, 3);
    for (const re of [/a+/, /a+/g, /a+/gi, /a+/dy, /a+/du, /a+/dg, /a+/]) {
        const state = { lastIndex: 0 };
        assert.deepEqual(
            vm.exec(state, "Aa", 0, re.sticky, re.source, re.flags),
            re.exec("Aa"),
        );
        assert.equal(state.lastIndex, re.lastIndex);
    }
});

for (const regexpCache of ["clear", "protect"] as const)
    test(`cache diagnostics distinguish verified global collection from compile lookups (${regexpCache})`, () => {
        const prelude = regexpVmDiagnosticPrelude({
            regexpCache,
            regexp: true,
            unicodeProperties: false,
            unicodeSets: false,
            unicodeStringProperties: false,
        });
        // Model the native exec bridge and its collectable guard for these plain
        // RegExp instances. The actual protocol and diagnostic VM run unchanged.
        const result = JSON.parse(
            runInNewContext(
                `
Function.prototype.__nonaMarkNativeInternal=function(){};
RegExp.prototype.exec=function(s){return __nonaRegexpVm(this,String(s),this.lastIndex,this.sticky,this.source,this.flags)};
${prelude}
${regexpProtocolPreludeSource}
const engine=__nonaRegexpVm;
engine.collectable=function(re,pattern){return re.source===pattern&&re.flags==='g'};
const re=/a+/g,other=/a+/gi;
const first='aa Aa'.match(re),second='aa Aa'.match(re),third='aa Aa'.match(other);
const vm=engine.core,initial=vm.diagnostics.snapshot();
vm.diagnostics.reset();
const fourth='aa Aa'.match(re),warm=vm.diagnostics.snapshot();
vm.compile(re.source,"g"); // A map hit, eligible for protection.
for(let i=0;i<255;i++)vm.compile('cold'+i,'');
const fifth='aa Aa'.match(re),cleared=vm.diagnostics.snapshot();
// Only the gi pair of this source is reused before the next overflow.
vm.compile(other.source,"gi");
vm.compile("cold254","");
vm.compile(other.source,"gi");
vm.diagnostics.reset();
for(let i=0;i<254;i++)vm.compile('next'+i,'');
const invalidated=engine.collectPattern===undefined;
const sixth='aa Aa'.match(re),after=vm.diagnostics.snapshot();
JSON.stringify({first,second,third,fourth,fifth,sixth,initial,warm,cleared,invalidated,after,lastIndex:re.lastIndex});`,
                { performance },
            ),
        );
        for (const match of [
            result.first,
            result.second,
            result.fourth,
            result.fifth,
            result.sixth,
        ]) {
            assert.deepEqual(match, "aa Aa".match(/a+/g));
        }
        assert.deepEqual(result.third, "aa Aa".match(/a+/gi));
        assert.equal(result.lastIndex, 0);
        assert.equal(result.initial.counts.verifiedGlobalBypasses, 1);
        assert.equal(result.initial.counts.cacheMisses, 2);
        assert.equal(result.initial.calls.compile, 2);
        assert.equal(result.initial.calls.matchStrings, 3);
        assert.equal(result.warm.counts.verifiedGlobalBypasses, 1);
        assert.equal(result.warm.calls.compile, undefined);
        const protectedPair = regexpCache === "protect";
        assert.equal(
            result.cleared.counts.verifiedGlobalBypasses,
            protectedPair ? 2 : 1,
        );
        assert.equal(result.cleared.counts.cacheClears, protectedPair ? 0 : 1);
        assert.equal(
            result.cleared.counts.recompilations,
            protectedPair ? 0 : 1,
        );
        assert.equal(result.cleared.counts.residentPairs, 2);
        assert.equal(result.invalidated, true);
        assert.equal(result.after.counts.verifiedGlobalBypasses, 0);
        assert.equal(result.after.counts.recompilations, 1);
    });

test("global match brand checks ignore overridden RegExp properties and reject proxies (#714)", () => {
    const source = String.raw`
const re=new RegExp("[a-z/]+","g");
let probes=0;
const fail=()=>{ probes++; throw new Error("unexpected getter"); };
Object.defineProperties(re,{flags:{value:"g"},source:{get:fail},global:{get:fail}});
Object.defineProperty(Object.prototype,"g",{get:fail,set:fail,configurable:true});
try {
  console.log(JSON.stringify("ab/c 12 yz".match(re)),re.lastIndex,probes);
  console.log(JSON.stringify("Ab 9".match(new RegExp("[a-z/]+","gi"))),probes);
} finally { delete Object.prototype.g; }
const proxy=new Proxy(re,{
  get(o,k){ if(k==="flags")return "g"; return o[k]; },
  getOwnPropertyDescriptor(){probes++;throw new Error("descriptor trap");},
  getPrototypeOf(){probes++;throw new Error("prototype trap");},
  set(o,k,v){o[k]=v;return true;}
});
try { RegExp.prototype[Symbol.match].call(proxy,"aa"); }
catch(e) { console.log(e.name,probes); }
`;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});
