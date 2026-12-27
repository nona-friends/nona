import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, compileToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { hostTarget } from "./helpers/program.js";
import { runNative } from "./helpers/native.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

// ES2022 class elements (#106): public and private fields, private methods
// and accessors, static blocks and `#x in obj`, compared with Node.js under
// GC stress.
const agree = (source: string) => {
    const run = runOnHost(source);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
};

test("public fields are defined in order on the new instance", () =>
    agree(String.raw`
const log=[];
const key=(k)=>{log.push('key '+k);return k};
class A {
  a = (log.push('a'), 1);
  [key('b')] = this.a + 1;
  c;
  static s = (log.push('static s'), 'S');
  [key('d')] = function () {};
  e = () => this;
  f = class {};
  [Symbol.toStringTag] = 'A!';
  constructor(x = log.push('parameter')) { log.push('constructor ' + this.b); }
}
log.push('defined');
const a = new A();
console.log(log.join(','));
console.log(JSON.stringify(Object.getOwnPropertyNames(a)), a.c, a.d.name, a.e() === a, a.f.name, String(a), A.s);
console.log(JSON.stringify(Object.getOwnPropertyDescriptor(a, 'a')));
// Fields are defined, not assigned: setters on the prototype are not called.
class P { set x(v) { console.log('setter'); } }
class Q extends P { x = 1; }
console.log(Object.getOwnPropertyDescriptor(new Q(), 'x').value);
// A field cannot be added to a frozen this returned by the base constructor.
class Frozen { constructor() { return Object.freeze({}); } }
class Late extends Frozen { y = 1; }
try { new Late(); } catch (e) { console.log(e instanceof TypeError); }
`));

test("derived classes initialize their fields when super() returns", () =>
    agree(String.raw`
class Base { constructor() { this.order = ['base']; } }
class Derived extends Base {
  x = (this.order.push('field'), 'x');
  constructor() { const f = () => super(); f(); this.order.push('body'); }
}
class Default extends Derived { y = this.x + 'y'; }
const d = new Default();
console.log(d.order.join(), d.x, d.y);
class Twice extends Base { z = 1; constructor() { super(); try { super(); } catch (e) { console.log(e.constructor.name); } } }
new Twice();
// super.x in an initializer reads the parent prototype.
class Up { get who() { return 'up'; } }
class Down extends Up { who2 = super.who; }
console.log(new Down().who2);
`));

test("private fields, methods and accessors check the brand", () =>
    agree(String.raw`
class Counter {
  #count = 0;
  static #instances = 0;
  #step() { return 1; }
  get #value() { return this.#count; }
  set #value(v) { this.#count = v; }
  constructor() { Counter.#instances++; }
  inc() { this.#value = this.#value + this.#step(); this.#count++; this.#count += 2; return this.#count; }
  static instances() { return Counter.#instances; }
  static has(o) { return #count in o && #step in o; }
  static read(o) { return o.#count; }
  static optional(o) { return o?.#count; }
}
const c = new Counter();
console.log(c.inc(), c.inc(), Counter.instances(), Counter.has(c), Counter.has({}), Counter.optional(null), Counter.optional(c));
for (const action of [() => Counter.read({}), () => Counter.prototype.inc.call({}), () => Counter.has(1)]) {
  try { action(); } catch (e) { console.log(e.constructor.name); }
}
console.log(Object.keys(c).length, JSON.stringify(c), Reflect.ownKeys(c).length);
class Methods {
  #m() { return 'm'; }
  get #g() { return 'g'; }
  set #s(v) {}
  write() { try { this.#m = 1; } catch (e) { return e.constructor.name; } }
  readSetter() { try { return this.#s; } catch (e) { return e.constructor.name; } }
  writeGetter() { try { this.#g = 1; } catch (e) { return e.constructor.name; } }
  same(o) { return this.#m === o.#m; }
}
const m = new Methods();
console.log(m.write(), m.readSetter(), m.writeGetter(), m.same(new Methods()));
// Each evaluation of a class creates new private names.
const make = () => class { #v = 1; static get(o) { return o.#v; } };
const K1 = make(), K2 = make();
try { K1.get(new K2()); } catch (e) { console.log('distinct', e.constructor.name); }
console.log(K2.get(new K2()));
// A proxy does not forward private names.
class Target { #t = 1; static t(o) { return o.#t; } }
try { Target.t(new Proxy(new Target(), {})); } catch (e) { console.log('proxy', e.constructor.name); }
// Private fields can be stamped on any object returned by a base constructor.
class Stamp { constructor(o) { return o; } }
class Stamper extends Stamp { #mark = 'marked'; static mark(o) { return o.#mark; } }
const plain = {};new Stamper(plain);
console.log(Stamper.mark(plain), Object.keys(plain).length);
`));

test("static fields and blocks run in order with the class as this", () =>
    agree(String.raw`
const log = [];
class S {
  static a = (log.push('a'), 1);
  static { log.push('block ' + this.a); this.b = this.a + 1; }
  static c = S.b + 1;
  static #d = 4;
  static { var local = S.#d; log.push('second block ' + local); }
  static ['e'] = this.c;
  static f = () => this;
}
console.log(log.join(), S.a, S.b, S.c, S.e, S.f() === S, typeof local);
class Named { static n = function () {}; static m = class {}; static ['comp' + 1] = () => {}; static #p = function () {}; static p() { return Named.#p.name; } }
console.log(Named.n.name, Named.m.name, Named.comp1.name, Named.p());
try { class Bad { static [(() => 'prototype')()] = 1; } } catch (e) { console.log(e.constructor.name); }
const fromExpression = class { static self = this; };
console.log(fromExpression.self === fromExpression);
`));

test("only supported literal instance names get production field caches", () => {
    const ir = compileToIR(`
        class Example {
            plain; "quoted-name"; ["computed"]; 7; ""; "1start"; length;
            __proto__; #secret; static other; static { this.extra = 1; }
        }
        new Example();
    `);
    const names = ir.functions.flatMap((fn) =>
        fn.blocks.flatMap((block) =>
            block.operations.flatMap((op) =>
                op.kind === "defineField" && op.keyName !== undefined
                    ? [op.keyName]
                    : [],
            ),
        ),
    );
    assert.deepEqual(names, ["plain", "quoted-name"]);
    const program = generate(ir);
    const records = program.fragments.filter((f) => f.name.startsWith("fc."));
    assert.deepEqual(
        records.map((f) => f.bytes.length),
        [32, 32],
    );
    assert.ok(records.every((f) => !f.fixups.length && !f.bytes.some(Boolean)));
});

test("the cached field helper belongs only to programs with eligible sites", () => {
    const plain = compileToIR("class A { #x = 1; ['y'] = 2; } new A();");
    const cached = compileToIR("class A { x = 1; y = 2; } new A();");
    const helper = "rt.defineFieldCached";
    for (const diagnostics of [false, true]) {
        // Reuse the same runtime base in both directions, including listings.
        for (const ir of [plain, cached, plain, cached]) {
            const program = generate(ir, {
                propertyCache: { diagnostics },
                listing: diagnostics,
            });
            const expected = ir === cached ? 1 : 0;
            assert.equal(
                program.fragments.filter((f) => f.name === helper).length,
                expected,
            );
            assert.equal(
                program.functions.filter((f) => f.begin === helper).length,
                expected,
            );
        }
    }
});

for (const gcStress of [false, true])
    test(`field transitions check the post-initializer shape (gcStress=${gcStress})`, () => {
        const source = `
let calls = 0, mode = 0;
class Base { constructor(o) { return o; } }
class Subject extends Base {
    probe = initialize(this);
}
function initialize(o) {
    calls++;
    if (mode === 1) o.probe = 0;
    if (mode === 2) Object.preventExtensions(o);
    if (mode === 3) Object.defineProperty(o, 'probe', {value: 1});
    return {calls};
}
function run(o, next) {
    mode = next;
    try { console.log(new Subject(o) === o, o.probe.calls); }
    catch (e) { console.log(e.constructor.name, calls); }
}
// Force growth on both hits and misses with a newly allocated field value.
function receiver(x) {
    return x ? {a: 0, b: 0, c: 0, x: 1} : {a: 0, b: 0, c: 0, y: 2};
}
for (let i = 0; i < 6; i++) run(receiver(i % 2), 0);
for (let i = 1; i <= 3; i++) run(receiver(true), i);
run(new Proxy({}, {}), 0);
const full = {};
for (let i = 0; i < 128; i++) full['p' + i] = i;
run(full, 0);
run(receiver(false), 0);
`;
        const result = compile(source, {
            fileName: "field-transitions.js",
            target: hostTarget,
            gcStress,
            propertyCache: { diagnostics: true },
        });
        assert.ok(
            result.ok,
            result.ok ? "" : JSON.stringify(result.diagnostics),
        );
        const run = runNative(result.image, 180000);
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr.toString());
        assert.equal(run.stdout.toString(), runOracle(source).stdout);
        const events: Record<string, number> = {};
        for (const line of run.stderr.toString().split(/\r?\n/)) {
            const match = /^\s*(\d+)\s+ic fc\.\d+ .* key=probe (\w+)$/.exec(
                line,
            );
            if (match) events[match[2]!] = Number(match[1]);
        }
        assert.deepEqual(events, {
            hit: 5,
            miss: 4,
            own: 1,
            nonExtensible: 1,
            dictionary: 1,
            exotic: 1,
            transitionLimit: 1,
        });
    });

const warmFieldCases = [
    [
        "ordering, duplicate names, computed keys and reentrant initialization",
        String.raw`
const trace = [];
const symbol = Symbol('field');
function key() { trace.push('key'); return 'computed'; }
let depth = 0, evaluations = 0;
class Parent {
  set a(v) { trace.push('setter ' + v); }
}
class Fields extends Parent {
  static first = (trace.push('static first'), 1);
  static { trace.push('block ' + this.first); }
  static last = (trace.push('static last'), 2);
  a = (trace.push('a ' + depth), ++evaluations);
  a = (trace.push('duplicate ' + this.a), ++evaluations);
  b = (trace.push('b ' + depth), depth ? this.a : nested());
  [key()] = (trace.push('computed ' + depth), ++evaluations);
  [symbol] = (trace.push('symbol ' + depth), this.b);
  empty;
  constructor() { super(); trace.push('body ' + depth); }
}
function nested() {
  depth++;
  const result = new Fields().a;
  depth--;
  return result;
}
function descriptor(o, k) {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return [d.value, d.writable, d.enumerable, d.configurable].join(':');
}
for (let i = 0; i < 5; i++) {
  const o = new Fields();
  console.log(Object.keys(o).join(), Object.getOwnPropertySymbols(o)[0] === symbol,
    descriptor(o, 'a'), descriptor(o, 'b'), descriptor(o, 'computed'),
    descriptor(o, symbol), descriptor(o, 'empty'));
}
console.log(evaluations, trace.join());
// Re-evaluating the same class expression repeats static block initialization.
function staticClass(i) {
  return class {
    static a = (trace.push('static a ' + i), i);
    static { Object.defineProperty(this, 'b', {value: 99, configurable: true}); }
    static b = (trace.push('static b ' + this.a), this.a + 1);
  };
}
trace.length = 0;
for (let i = 0; i < 5; i++) {
  const C = staticClass(i);
  console.log(descriptor(C, 'a'), descriptor(C, 'b'));
}
console.log(trace.join());
`,
    ],
    [
        "receiver changes during earlier and current initializers",
        String.raw`
const trace = [];
let mode = 0;
class Base { constructor(o) { trace.push('super'); return o; } }
class Fields extends Base {
  first = (trace.push('first'), prepare(this), 1);
  later = (trace.push('later'), redefine(this), 2);
  last = (trace.push('last'), 3);
  constructor(o) { super(o); trace.push('body'); }
}
function prepare(o) {
  if (mode === 1) Object.defineProperty(o, 'later', {
    get() { trace.push('getter'); return 7; }, configurable: true
  });
  if (mode === 2) Object.defineProperty(o, 'later', {value: 8});
  if (mode === 3) Object.preventExtensions(o);
  if (mode === 4) throw new Error('earlier');
}
function redefine(o) {
  if (mode === 5) Object.defineProperty(o, 'later', {value: 9, configurable: true});
  if (mode === 6) Object.defineProperty(o, 'later', {value: 10});
  if (mode === 7 || mode === 9) Object.preventExtensions(o);
  if (mode === 8) throw new Error('current');
}
for (const next of [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
  mode = next;
  const o = mode === 7 ? {later: 0} : {};
  try { console.log('same', new Fields(o) === o); }
  catch (e) { console.log(e.constructor.name); }
  console.log(mode, trace.join(), Object.isExtensible(o), Object.keys(o).join());
  for (const k of ['first', 'later', 'last']) {
    const d = Object.getOwnPropertyDescriptor(o, k);
    console.log(k, d && d.value, d && d.writable, d && d.enumerable, d && d.configurable);
  }
  trace.length = 0;
}
// A receiver may already be non-extensible before the first initializer.
const locked = Object.preventExtensions({});
try { new Fields(locked); } catch (e) { console.log(e.constructor.name, trace.join()); }
`,
    ],
    [
        "replacement proxies and private brands at warm sites",
        String.raw`
const trace = [];
class Base { constructor(o) { return o; } }
class Fields extends Base {
  #method() { return 4; }
  a = (trace.push('a ' + (#method in this)), 1);
  #value = (trace.push('private'), 2);
  b = (trace.push('b ' + this.#method()), this.#value);
  static branded(o) { return #method in o && #value in o; }
}
for (let i = 0; i < 6; i++) {
  const target = {};
  const proxy = new Proxy(target, {
    set() { trace.push('set'); return false; },
    defineProperty(t, k, d) {
      trace.push(k + ':' + [d.value, d.writable, d.enumerable, d.configurable].join(':'));
      if (i === 4 && k === 'b') return false;
      return Reflect.defineProperty(t, k, d);
    }
  });
  const receiver = i < 3 ? target : proxy;
  try { console.log(new Fields(receiver) === receiver); }
  catch (e) { console.log(e.constructor.name); }
  console.log(JSON.stringify(target), Fields.branded(receiver), Fields.branded(target));
  try { new Fields(receiver); } catch (e) { console.log('duplicate method', e.constructor.name); }
  console.log(trace.join());
  trace.length = 0;
}
// A repeated private field evaluates its initializer before the duplicate check.
class Stamp extends Base {
  first = (trace.push('first'), 1);
  #mark = (trace.push('mark'), 2);
  last = (trace.push('last'), 3);
}
const o = {};
new Stamp(o);
try { new Stamp(o); } catch (e) { console.log(e.constructor.name); }
console.log(trace.join(), JSON.stringify(o));
`,
    ],
] as const;

for (const [name, source] of warmFieldCases)
    for (const gcStress of [false, true])
        test(`warm class fields: ${name} (gcStress=${gcStress})`, () => {
            const oracle = runOracle(source);
            const run = runOnHost(source, { gcStress });
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout, oracle.stdout);
        });

test("a class with thousands of private names compiles and runs", () => {
    const count = 3000,
        names = Array.from({ length: count }, (_, i) => "#p" + i);
    const source =
        "class Many {" +
        names.map((name, i) => name + " = " + i + ";").join("\n") +
        "\nstatic #s() { return 1; }" +
        "\nsum() { return this." +
        names[0] +
        " + this." +
        names[count - 1] +
        " + Many.#s(); } }\nconsole.log(new Many().sum());\n";
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, String(count) + "\n");
});

const earlyErrors = [
    "class A { constructor = 1; }",
    'class A { "constructor"; }',
    "class A { static prototype = 1; }",
    "class A { static constructor; }",
    "class A { #x; #x; }",
    "class A { #x; get #x() {} }",
    "class A { get #x() {} get #x() {} }",
    "class A { static get #x() {} set #x(v) {} }",
    "class A { #constructor; }",
    "class A { m() { this.#y; } }",
    "this.#x;",
    "class A { #x; m() { delete this.#x; } }",
    "class A { #x; m() { delete this?.#x; } }",
    "class A { x = arguments; }",
    "class A { x = () => arguments; }",
    "class A { static { arguments; } }",
    "class A { static { return; } }",
    "class A { static { await; } }",
    "class A extends B { x = super(); }",
    "class A { #x; m() { #x; } }",
    "class A { #x; m() { 1 + #x in this; } }",
    "class A { x = 1 y = 2 }",
    "class A { #x; m() { super.#x; } }",
    "class A extends (class { m(o) { return o.#x; } }) { #x; }",
];
for (const source of earlyErrors)
    test("class element early error: " + source, () => {
        assert.equal(
            compile(source, { fileName: "early.js", target: "linux-x64" }).ok,
            false,
        );
    });

const accepted = [
    "class A { static; get; set; async; static static; }",
    "class A { get\n x() {} }",
    "class A { x\n y }",
    'class A { "a" = 1; 2 = 3; [4]; }',
    "class A { #x; m() { return class { y = this; m(o) { return o.#x; } }; } }",
    "class A { x = function () { return arguments; }; }",
    "class A { static get #x() {} static set #x(v) {} }",
];
for (const source of accepted)
    test("class elements accepted: " + JSON.stringify(source), () => {
        const result = compile(source, {
            fileName: "accepted.js",
            target: "linux-x64",
        });
        assert.ok(
            result.ok,
            result.ok ? "" : JSON.stringify(result.diagnostics),
        );
    });
