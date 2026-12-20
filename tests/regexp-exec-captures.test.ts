import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost, executionFailure } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { checkCacheEviction, fillCache } from "./helpers/regexp-cache.js";
import { regexpVmSource } from "../src/runtime/regexp-vm-source.js";

// Exercise the public native dispatcher, not only an evaluated copy of the VM.
// Keep each program small enough to collect on every allocation on both hosts.
function expectOracle(source: string): void {
    const expected = runOracle(source);
    const actual = runOnHost(source, { gcStress: true });
    const diagnostic = executionFailure(actual);
    assert.equal(actual.status, 0, diagnostic);
    assert.equal(actual.stdout, expected.stdout, diagnostic);
}

const shape = String.raw`
function shape(m) {
  return m === null ? null : {
    values: Array.from(m), index: m.index, input: m.input,
    groups: m.groups, indices: m.indices,
    indexGroups: m.indices && m.indices.groups,
    own: Object.keys(m),
    present: Array.from(m, (_, i) => Object.hasOwn(m, i))
  };
}`;

test("interleaved exec across cache eviction matches Node under GC stress (#744)", () => {
    checkCacheEviction(
        shape +
            String.raw`
const pattern="(?<word>a+)(b)?", text="aaB Aab aab";
const a=new RegExp(pattern,"dg"), b=new RegExp(pattern,"dg");
const insensitive=new RegExp(pattern,"dgi"), sticky=new RegExp(pattern,"dy");
function read(r) {
  const m=r.exec(text);
  console.log(r.flags,r.lastIndex,JSON.stringify(shape(m)));
  return m;
}
const first=read(a), second=read(insensitive);
read(b); read(b); read(sticky);
${fillCache}
for (const args of [["[z-a]","g"],[pattern,"gg"]]) {
  try { new RegExp(args[0],args[1]); } catch(e) { console.log(e.name,a.lastIndex); }
}
read(a); read(insensitive); read(sticky); read(b);
read(a); read(b); read(a);
console.log(JSON.stringify(shape(first)),JSON.stringify(shape(second)));
Object.defineProperty(a,"lastIndex",{writable:false});
try { read(a); } catch(e) { console.log(e.name,a.lastIndex); }
`,
    );
});

test("public capturing exec handles digit hits, near misses and overlapping prefixes under GC stress", () => {
    expectOracle(
        shape +
            String.raw`
const cases = [
  [/took (\d+)ms/dg, 'took xms took 12mx took 0ms took 345ms took 99m'],
  [/aba(\d+)x/dg, 'ababa12x aba3y ababa004x aba9'],
  [/11a(\d+)x/dg, '11a111a22x'],
  [/1(\d+)x/dg, '11111111!12x'],
  [/111(\d+)x/g, '11111111111111111111111111111111111!1112x'],
  [/aba(\d+)x/g, 'ababa12x aba3y ababa004x aba9'],
  [/😀(\d+)終/g, '😀12x 😀0終 😀004終 😀9'],
  [/took (\d+)ms/g, '😀 took ١ms took ９ms took 42ms'],
  [/took (\d+)1/dg, 'took 121 took 1 took 991'],
  [/took (\d+?)ms/dg, 'took 12mx took 345ms'],
  [/took (\d{1,2})ms/dg, 'took 123ms took 45ms'],
  [/took (\d+)(?:ms|s)/dg, 'took 1s took 22ms'],
  [/took (\d+)ms\1/dg, 'took 12ms13 took 34ms34'],
  [/TOOK (\d+)MS/dgi, 'took 12ms TOOK 0MS'],
  [/took (\d+)ms/dgu, '😀 took 12ms took 0ms'],
  [/took (\d+)ms/dgv, '😀 took 12ms took 0ms']
];
for (const [re, subject] of cases) {
  const found = []; let m;
  while ((m = re.exec(subject)) !== null) found.push(shape(m));
  console.log(String(re), JSON.stringify(found), re.lastIndex);
}`,
    );
});

test("public exec retains captures, unmatched groups and indices across later calls under GC stress", () => {
    expectOracle(
        shape +
            String.raw`
for (const re of [/took (\d+)ms/dg, /took (?<duration>\d+)ms/dg, /took (?<duration>\d+)(?<unit>ms)?|(z)/dg]) {
  const subject = 'took 12ms took 345 z';
  const first = re.exec(subject), before = JSON.stringify(shape(first));
  const second = re.exec(subject), secondBefore = JSON.stringify(shape(second));
  for (let i = 0; i < 4; i++) /took (\d+)ms/dg.exec('took 999ms');
  while (re.exec(subject) !== null) {}
  re.lastIndex = 0;
  const again = re.exec('took 6ms');
  console.log(before === JSON.stringify(shape(first)),
    secondBefore === JSON.stringify(shape(second)), first !== again,
    first.indices !== again.indices, first.indices[1] !== again.indices[1]);
  console.log(before, secondBefore, JSON.stringify(shape(again)));
}
for (const [re, subject] of [
  [/took (\d+)?ms/dg, 'took ms took 12ms'],
  [/(?<a>a)?(?<empty>)/dg, 'b'],
  [/(.)?/dgu, '😀x'],
  [/(a)?()|(?<b>b)/dg, 'b']
]) {
  // exec deliberately leaves lastIndex unchanged after an empty success.
  for (let i = 0; i < 3; i++) console.log(String(re), JSON.stringify(shape(re.exec(subject))), re.lastIndex);
}`,
    );
});

test("capturing exec coerces lastIndex and respects sticky starts and read-only state under GC stress", () => {
    expectOracle(
        shape +
            String.raw`
const subject = 'xx took 12ms took 345ms';
for (const flags of ['', 'g', 'y', 'gy', 'dgy']) {
  const re = new RegExp('took (\\d+)ms', flags);
  for (const at of [-1, 0, 3.9, '3', undefined, NaN, Infinity, 100]) {
    re.lastIndex = at;
    const m = re.exec(subject);
    console.log(flags, String(at), JSON.stringify(shape(m)), String(re.lastIndex));
  }
}
for (const subject of ['took 12ms', 'miss']) {
  const re = /took (\d+)ms/g;
  Object.defineProperty(re, 'lastIndex', {writable: false});
  try { re.exec(subject); console.log('accepted'); }
  catch (e) { console.log(e.name, re.lastIndex); }
}
const extended = /took (\d+)ms/g;
extended.extra = 'kept';
console.log(JSON.stringify(shape(extended.exec('took 123ms'))), extended.lastIndex, extended.extra);
console.log(extended.exec('miss'), extended.lastIndex);
const re = /took (\d+)ms/dg;
let calls = 0;
re.lastIndex = {valueOf() { calls++; return 3; }};
console.log(JSON.stringify(shape(re.exec(subject))), calls, re.lastIndex);
re.lastIndex = {valueOf() { throw new Error('coercion'); }};
try { re.exec(subject); } catch (e) { console.log(e.message); }
`,
    );
});

test("capturing exec preserves earlier results across reentrant coercion under GC stress", () => {
    expectOracle(
        shape +
            String.raw`
const re = /took (\d+)ms/g;
let inner, calls = 0;
re.lastIndex = {valueOf() {
  calls++;
  re.lastIndex = 0;
  inner = re.exec('took 7ms');
  return 2;
}};
const outer = re.exec('xx took 123ms');
console.log(calls, JSON.stringify(shape(inner)), JSON.stringify(shape(outer)), re.lastIndex);
const before = JSON.stringify(shape(outer));
const next = re.exec({toString() {
  re.lastIndex = 0;
  inner = re.exec('took 88ms');
  re.lastIndex = 0;
  return 'took 999ms';
}});
console.log(before === JSON.stringify(shape(outer)), JSON.stringify(shape(inner)), JSON.stringify(shape(next)), re.lastIndex);
`,
    );
});

test("capturing exec uses own data properties and captured intrinsics under GC stress", () => {
    expectOracle(
        shape +
            String.raw`
const re = /took (\d+)ms/g;
re.exec('took 1ms'); re.lastIndex = 0;
const push = Array.prototype.push, slice = String.prototype.slice;
const indexOf = String.prototype.indexOf, charCodeAt = String.prototype.charCodeAt;
const startsWith = String.prototype.startsWith;
let result, fresh;
function poisoned() { throw new Error('prototype hook'); }
try {
  Array.prototype.push = poisoned;
  String.prototype.slice = poisoned;
  String.prototype.indexOf = poisoned;
  String.prototype.charCodeAt = poisoned;
  String.prototype.startsWith = poisoned;
  Object.defineProperty(Object.prototype, 'captures', {get: poisoned, configurable: true});
  Object.defineProperty(Object.prototype, 'digitCapture', {get: poisoned, set: poisoned, configurable: true});
  for (const key of ['1', 'index', 'input', 'groups'])
    Object.defineProperty(Array.prototype, key, {set: poisoned, configurable: true});
  result = re.exec('x took 42ms');
  fresh = new RegExp('fresh-(\\d+)end', 'dg').exec('x fresh-72end');
} finally {
  delete Object.prototype.captures;
  delete Object.prototype.digitCapture;
  for (const key of ['1', 'index', 'input', 'groups']) delete Array.prototype[key];
  Array.prototype.push = push; String.prototype.slice = slice;
  String.prototype.indexOf = indexOf; String.prototype.charCodeAt = charCodeAt;
  String.prototype.startsWith = startsWith;
}
console.log(JSON.stringify(shape(result)), re.lastIndex);
console.log(JSON.stringify(shape(fresh)));
for (const key of ['index', 'input', 'groups']) {
  const d = Object.getOwnPropertyDescriptor(result, key);
  console.log(key, d.writable, d.enumerable, d.configurable, d.get);
}
`,
    );
});

test("execute results own capture bounds across subsequent successful and failed searches under GC stress", () => {
    const source = `const vm = ${regexpVmSource};
const compiled = vm.compile('took (\\\\d+)ms', 'g');
const first = vm.execute(compiled, 'x took 12ms', 0, false);
const before = JSON.stringify(Array.from(first.captures));
const second = vm.execute(compiled, 'took 345ms', 0, false);
const failed = vm.execute(compiled, 'took xms', 0, false);
console.log(first.start, first.end, before,
  before === JSON.stringify(Array.from(first.captures)),
  first.captures !== second.captures, failed === null);
console.log(second.start, second.end, JSON.stringify(Array.from(second.captures)));`;
    // execute is private; compare its retained bounds with the Node d oracle.
    const first = /took (\d+)ms/d.exec("x took 12ms")!;
    const second = /took (\d+)ms/d.exec("took 345ms")!;
    const bounds = (m: RegExpExecArray) =>
        JSON.stringify([0, 0, ...m.indices![1]!]);
    const actual = runOnHost(source, { gcStress: true });
    assert.equal(actual.status, 0, executionFailure(actual));
    assert.equal(
        actual.stdout,
        `${first.index} ${first.index + first[0].length} ${bounds(first)} true true true\n` +
            `${second.index} ${second.index + second[0].length} ${bounds(second)}\n`,
    );
});
