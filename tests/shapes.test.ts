import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { ObjectLayout as O } from "../src/runtime/object-layout.js";
import { HeapLayout as H } from "../src/runtime/heap-layout.js";

// Shapes (src/runtime/shapes.ts): plain objects keep named properties in
// slots described by a shared shape until something needs a property node.
// Every case runs under GC stress and is compared with Node.js.

function expectProgram(source: string): void {
    const native = runOnHost(source);
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, runOracle(source).stdout);
}

const cases: [string, string][] = [
    [
        "literal order, overwrite and computed keys",
        `
const k = 'dyn'; const lit = {b: 1, a: 2, [k]: 3, b: 4};
console.log(Object.keys(lit).join(), lit.b, lit.dyn, JSON.stringify(lit));`,
    ],
    [
        "inline and out-of-line slots",
        `
const many = {};
for (let i = 0; i < 40; i++) many['p' + i] = i;
for (let i = 0; i < 40; i += 7) many['p' + i] *= 2;
let sum = 0; for (const key in many) sum += many[key];
console.log(sum, Object.keys(many).length, many.p38, many.p7, 'p39' in many, many.hasOwnProperty('p20'), Object.values(many).length);`,
    ],
    [
        "delete and re-add keep the order of a dictionary",
        `
const d = {x: 1, y: 2, z: 3}; delete d.y; d.y = 4; d.w = 5;
console.log(Object.keys(d).join(), d.y, 'y' in d, d.x);`,
    ],
    [
        "attributes, accessors and integrity levels",
        `
const g = {a: 1}; Object.defineProperty(g, 'hidden', {value: 2, enumerable: false}); g.b = 3;
console.log(Object.keys(g).join(), g.hidden, JSON.stringify(g));
const acc = {v: 1, get double() { return this.v * 2; }, set double(x) { this.v = x / 2; }};
acc.double = 10; console.log(acc.v, acc.double, Object.keys(acc).join());
const fr = Object.freeze({a: 1, b: 2}); fr.a = 9; console.log(fr.a, Object.isFrozen(fr));
const ne = {a: 1}; Object.preventExtensions(ne); ne.b = 2; ne.a = 3; console.log(JSON.stringify(ne), Object.isExtensible(ne));
const se = Object.seal({a: 1}); se.a = 2; delete se.a; se.c = 1; console.log(JSON.stringify(se));`,
    ],
    [
        "setters and readonly properties on the chain",
        `
const proto = {set s(v) { this._s = v * 10; }}; Object.defineProperty(proto, 'ro', {value: 1, writable: false});
const child = Object.create(proto); child.s = 2; child.ro = 5; child.n = 1;
console.log(child._s, child.ro, Object.keys(child).join(), child.hasOwnProperty('ro'));
const dataProto = {shared: 1}; const c2 = Object.create(dataProto); c2.shared = 2; console.log(c2.shared, dataProto.shared);`,
    ],
    [
        "a shaped prototype that changes after a cache saw it",
        `
const base = {hello() { return 'hi ' + this.name; }};
const objs = [];
for (let i = 0; i < 4; i++) { const o = Object.create(base); o.name = 'n' + i; objs.push(o); }
const greet = o => o.hello();
console.log(objs.map(greet).join());
base.hello = function () { return 'bye ' + this.name; };
console.log(objs.map(greet).join());
objs[1].hello = () => 'own';
console.log(objs.map(greet).join());
delete base.hello; base.hello = () => 'again';
console.log(objs.map(greet).join());`,
    ],
    [
        "classes, fields, super and getters",
        `
class A { constructor(x) { this.x = x; this.tag = 'A'; } get twice() { return this.x * 2; } m() { return this.x + 1; } }
class B extends A { constructor(x) { super(x); this.y = x * 3; } m() { return super.m() + this.y; } }
const arr = []; for (let i = 0; i < 12; i++) arr.push(i % 3 ? new A(i) : new B(i));
let total = 0; for (const o of arr) total += o.m() + o.twice + (o.y || 0);
console.log(total, Object.keys(arr[1]).join(), Object.keys(arr[0]).join());
class F { a = 1; b = this.a + 1; static s = 3; }
console.log(JSON.stringify(new F()), F.s);`,
    ],
    [
        "constructors that outgrow their inline slots",
        `
function Grow(n) { for (let i = 0; i < n; i++) this['f' + i] = i; }
const g1 = new Grow(3), g2 = new Grow(12), g3 = new Grow(12), g4 = new Grow(2);
console.log(Object.keys(g2).length, g3.f11, g4.f1, g4.f5, Object.keys(g4).join(), g1.f2);`,
    ],
    [
        "polymorphic reads and writes",
        `
const shapes = [{a: 1}, {b: 1, a: 2}, {c: 1, b: 2, a: 3}, {a: 4, z: 0}, Object.create({a: 5}), {get a() { return 6; }}];
let pa = 0; for (let r = 0; r < 6; r++) for (const s of shapes) pa += s.a;
const ws = shapes.slice(0, 4); for (let r = 0; r < 4; r++) for (const s of ws) s.a = (s.a || 0) + 1;
console.log(pa, ws.map(s => s.a).join());`,
    ],
    [
        "symbols, index keys and __proto__",
        `
const sym = Symbol('s'); const sy = {a: 1}; sy[sym] = 2; sy.b = 3; console.log(Object.keys(sy).join(), sy[sym], Object.getOwnPropertySymbols(sy).length);
const ix = {a: 1}; ix[0] = 'zero'; ix['1'] = 'one'; ix.b = 2; console.log(Object.keys(ix).join(), ix[0], ix[1]);
const pr = {a: 1, ['__proto__']: 7}; console.log(Object.keys(pr).join(), pr.__proto__);
const pl = {__proto__: {inherited: 1}, own: 2}; console.log(pl.inherited, Object.keys(pl).join());`,
    ],
    [
        "spread, assign, entries and JSON",
        `
const src = {p: 1, q: [1, 2], r: {s: 'x'}};
const spread = {...src, q: 'replaced', t: true};
const assigned = Object.assign({}, src, {u: null});
console.log(JSON.stringify(spread), JSON.stringify(assigned), JSON.stringify(Object.entries(src)));
const parsed = JSON.parse('{"k1":1,"k2":{"n":[1,2,3]},"k3":"v"}'); parsed.k4 = 4; console.log(JSON.stringify(parsed), Object.keys(parsed).join());`,
    ],
    [
        "own-property queries",
        `
const q = {a: 1, b: undefined};
console.log('a' in q, 'b' in q, 'c' in q, 'toString' in q, q.hasOwnProperty('b'), q.propertyIsEnumerable('a'), JSON.stringify(Object.getOwnPropertyDescriptor(q, 'a')));
for (const key in q) console.log(key);`,
    ],
    [
        "objects used as maps",
        `
const maps = []; for (let i = 0; i < 60; i++) { const m = {}; m['key' + (i % 30)] = i; m.common = i; maps.push(m); }
console.log(maps.reduce((s, m) => s + m.common + m['key' + (m.common % 30)], 0));
const dict = {}; for (let i = 0; i < 200; i++) dict['w' + i] = i; delete dict.w5; console.log(Object.keys(dict).length, dict.w199);`,
    ],
    [
        // rt.icSet's transition hit (#403): one assignment site that adds a
        // key, run again after each change that must make it miss.
        "a site that adds a key after the transition is cached",
        `
function make(o, v) { o.a = 1; o.b = v; return o; }
for (let i = 0; i < 3; i++) make({}, i);
const frozen = Object.preventExtensions({ a: 0 });
try { make(frozen, 2); } catch (e) { console.log(e.constructor.name); }
console.log(Object.keys(frozen).join(), frozen.b);
const sealed = { a: 0 }; Object.seal(sealed);
try { make(sealed, 3); } catch (e) { console.log(e.constructor.name); }
console.log(Object.keys(sealed).join(), sealed.b);
function P() {} P.prototype.x = 0;
function add(o, v) { o.y = v; return o; }
for (let i = 0; i < 3; i++) add(new P(), i);
Object.defineProperty(P.prototype, 'y', { set(v) { console.log('setter', v); }, configurable: true });
const p = add(new P(), 4); console.log(Object.keys(p).join(), p.hasOwnProperty('y'));
delete P.prototype.y; console.log(Object.keys(add(new P(), 5)).join());
function Q() {} Q.prototype.x = 0;
Object.defineProperty(Q.prototype, 'y', { get() { return 'q'; }, configurable: true });
const q = new Q(); add(q, 6); console.log(q.y, q.hasOwnProperty('y'));
const proto = {}; add(proto, 7); const child = Object.create(proto);
console.log(child.y); const proto2 = {}; Object.create(proto2).y; add(proto2, 8);
const c2 = Object.create(proto2); console.log(c2.y, proto2.y);
const wide = {}; for (let i = 0; i < 40; i++) { const o = {}; for (let j = 0; j <= i; j++) o['k' + j] = j; if (i === 39) Object.assign(wide, o); }
console.log(Object.keys(wide).length, wide.k39);
const list = []; for (let i = 0; i < 50; i++) list.push(make({}, i));
console.log(list.reduce((s, o) => s + o.a + o.b, 0), JSON.stringify(list[7]));`,
    ],
    [
        // rt.icGet's out-of-line hit (#403): sites that read fields past the
        // inline slots of objects with many fields, as values change, the
        // list grows and a delete leaves the shapes.
        "reads of fields stored out of line",
        `
function Wide(n) { for (let i = 0; i < n; i++) this['f' + i] = i; this.last = 'end'; }
function read(o) { return o.f0 + o.f9 + o.f20 + o.f39 + ':' + o.last + ':' + o.missing; }
const objects = [new Wide(40), new Wide(40), new Wide(48)];
let out = [];
for (let round = 0; round < 3; round++)
  for (const o of objects) { out.push(read(o)); o.f39 += 100; o.f20 = 'x' + round; }
const grown = objects[0]; for (let i = 40; i < 120; i++) grown['g' + i] = i;
out.push(read(grown), grown.g119, read(objects[1]));
delete objects[1].f9; out.push(read(objects[1]), read(objects[2]));
const literal = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: 10, k: 11, l: 12, m: 13, n: 14, o: 15, p: 16, q: 17, r: 18 };
function sum(o) { return o.a + o.h + o.q + o.r; }
for (let i = 0; i < 3; i++) { out.push(sum(literal)); literal.r *= 2; }
console.log(out.join(' '));`,
    ],
];
for (const [name, source] of cases)
    test(`shapes: ${name}`, () => expectProgram(source));

for (const gcStress of [false, true])
    test(`shapes: public field definitions on mixed warm receivers (gcStress=${gcStress})`, () => {
        const source = String.raw`
class Base { constructor(o) { return o; } }
class Fields extends Base {
  a = 17;
  b = this.a + 1;
  c = this.b + 1;
}
function read(o) { return [o.a, o.b, o.c, o.tail].join(':'); }
function construct(o) { return new Fields(o); }
// Inherited read caches need property nodes on the holder. Keep the
// receiver and its child shaped so both fast paths can run.
const proto = Object.create(null);
proto.a = 1;
proto.b = 2;
function receiver(mode) {
  const o = Object.setPrototypeOf({}, proto);
  if (mode === 0) { o.x = 1; o.y = 2; }
  if (mode === 1) { o.y = 2; o.x = 1; }
  if (mode === 2) {
    for (let i = 0; i < 40; i++) o['p' + i] = i;
    o.tail = 40;
  }
  if (mode === 3) { o.x = 1; o.y = 2; delete o.x; o.x = 3; }
  if (mode === 4) Object.defineProperty(o, 'a', {value: 8, configurable: true});
  return o;
}
for (const mode of [0, 0, 0, 1, 2, 3, 4, 1, 2, 0]) {
  const o = receiver(mode);
  const child = Object.setPrototypeOf({}, o);
  // Keep one child read site even when read() is inlined. Warm inherited
  // a and b twice, then check that the new fields shadow the cached nodes.
  for (let i = 0; i < 3; i++) {
    const result = i === 2 ? construct(o) : o;
    console.log(mode, result === o, read(child), read(o));
  }
  console.log(Object.keys(o).join(), o.p39,
    JSON.stringify(Object.getOwnPropertyDescriptor(o, 'a')),
    JSON.stringify(Object.getOwnPropertyDescriptor(o, 'c')));
  delete o.b;
  console.log(read(child), read(o));
  construct(o);
  console.log(read(child), Object.keys(o).join());
}
`;
        const oracle = runOracle(source);
        const run = runOnHost(source, {
            gcStress,
            propertyCache: { diagnostics: true },
        });
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, oracle.stdout);
        const events = new Set<string>();
        for (const line of run.stderr.split(/\r?\n/)) {
            const match = /^\s*[1-9]\d*\s+ic fc\.\d+ .* key=(\w+ \w+)$/.exec(
                line,
            );
            if (match) events.add(match[1]!);
        }
        for (const key of ["a", "b", "c"]) {
            assert.ok(
                events.has(`${key} hit`),
                `no cached transition for ${key}`,
            );
            assert.ok(
                events.has(`${key} dictionary`),
                `no dictionary fallback for ${key}`,
            );
        }
    });

test("a five-property object fits in 200 bytes with its heap header", () => {
    // A shaped object is its header and one 16-byte slot per property.
    assert.ok(
        H.size + O.size + 5 * 16 <= 200,
        `${H.size + O.size + 5 * 16} bytes`,
    );
});
