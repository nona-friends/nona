import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { compileToIR } from "../src/compiler.js";

// RegExp match indices (#307): the d flag, RegExp.prototype.hasIndices and
// the indices array of exec results.
function expectOracle(source: string, gcStress = true): void {
    const run = runOnHost(source, { gcStress });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
}

test("d flag on literals and the constructor, hasIndices and flags order", () =>
    expectOracle(`
const lit = /a/d, made = new RegExp('a', 'd'), all = new RegExp('x', 'yusmigd');
console.log(lit.hasIndices, made.hasIndices, /a/.hasIndices, /a/gd.hasIndices);
console.log(lit.flags, made.flags, all.flags, /x/dgimsuy.flags, /x/ygd.flags);
console.log(String(all), String(/b/gd), all.source, new RegExp(lit).flags, new RegExp(lit, 'g').flags);
const get = Object.getOwnPropertyDescriptor(RegExp.prototype, 'flags').get;
console.log(get.call({ hasIndices: 1, global: 1 }), get.call({ hasIndices: 0, sticky: 1 }));
for (const flags of ['dd', 'gdd', 'dgd'])
  try { new RegExp('a', flags); console.log('no error'); } catch (e) { console.log(e instanceof SyntaxError); }
`));

test("hasIndices getter descriptor and receivers", () =>
    expectOracle(`
const desc = Object.getOwnPropertyDescriptor(RegExp.prototype, 'hasIndices');
console.log(typeof desc.get, desc.set, desc.enumerable, desc.configurable);
console.log(desc.get.name, desc.get.length, RegExp.prototype.hasIndices);
for (const receiver of [{}, 1, undefined, Object.create(RegExp.prototype)])
  try { desc.get.call(receiver); console.log('no error'); } catch (e) { console.log(e instanceof TypeError); }
console.log(Object.getOwnPropertyNames(RegExp.prototype).includes('hasIndices'));
`));

test("indices of exec, match, matchAll and replace", () =>
    expectOracle(`
const show = (m) => m === null ? 'null' : JSON.stringify(m.indices) + ' ' + (m.indices && m.indices.groups);
console.log(show(/b/d.exec('abc')), show('xxabab'.match(/ab/d)), show(/b/.exec('abc')));
console.log('indices' in /b/.exec('abc'), 'indices' in /(b)/.exec('abc'));
console.log([...'a1b22c333'.matchAll(/\\d+/dg)].map((m) => m.indices[0].join('-')).join(' '));
console.log('a1b22'.replace(/\\d+/dg, function () { return '[' + arguments.length + ']'; }));
const re = /o/dg, seen = [];
let m;
while ((m = re.exec('foo boo')) !== null) seen.push(m.indices[0].join(':') + '@' + re.lastIndex);
console.log(seen.join(' '), re.lastIndex);
const sticky = /o/dy;
sticky.lastIndex = 1;
console.log(show(sticky.exec('foo')), sticky.lastIndex, show(sticky.exec('fox')), sticky.lastIndex);
`));

test("indices of captures, unmatched groups and named groups", () =>
    expectOracle(`
const m = /(a)(x)?(?:(b)|c)/d.exec('zzac');
console.log(m.indices.length, JSON.stringify(m.indices), m.indices[2], m.indices.groups, 2 in m.indices);
const n = /(?<year>\\d{4})-(?<month>\\d\\d)(?<day>-\\d\\d)?/d.exec('on 2024-05!');
console.log(JSON.stringify(n.indices), Object.getPrototypeOf(n.indices.groups));
console.log(Object.keys(n.indices.groups).join(), JSON.stringify(n.indices.groups), n.indices.groups.day);
console.log(Object.keys(n).join(), Object.keys(n.indices).join());
const d = Object.getOwnPropertyDescriptor(n, 'indices'), g = Object.getOwnPropertyDescriptor(n.indices, 'groups');
console.log(d.writable, d.enumerable, d.configurable, g.writable, g.enumerable, g.configurable);
console.log(Array.isArray(n.indices), Array.isArray(n.indices[1]), n.indices[1].length);
const u = /(\\u{1F600})(.)/du.exec('ab\\u{1F600}c');
console.log(JSON.stringify(u.indices), JSON.stringify(/(.)(.)/d.exec('\\u{1F600}').indices));
console.log(JSON.stringify(/(?<w>x)|(?<v>y)/d.exec('y').indices.groups));
`));

test("named index pairs share identity with only their own numbered capture", () =>
    expectOracle(String.raw`
const m = /(?<outer>(?<inner>a))(?<missing>b)?/d.exec('a');
const p = m.indices, g = p.groups;
console.log(p[1] === g.outer, p[2] === g.inner, p[1] !== p[2], p[0] !== p[1]);
p[1][0] = 7;
console.log(g.outer[0], g.inner[0], p[0][0]);
g.inner[1] = 9;
console.log(p[2][1], p[1][1], p[0][1]);
console.log(3 in p, p[3], Object.hasOwn(g, 'missing'), g.missing);

const digit = /took (?<duration>\d+)ms/d.exec('took 12ms');
console.log(digit.indices[1] === digit.indices.groups.duration);
digit.indices[1][0] = 8;
digit.indices.groups.duration[1] = 10;
console.log(digit.indices.groups.duration[0], digit.indices[1][1]);
for (const noIndices of [/(?<outer>a)/.exec('a'), /took (?<duration>\d+)ms/.exec('took 12ms')])
  console.log('indices' in noIndices, noIndices.indices, JSON.stringify(noIndices.groups));
`));

test("named index pairs select the participating duplicate name", () =>
    expectOracle(`
const re = /(?<word>a)|(?<word>b)|c/d;
for (const subject of ['a', 'b', 'c']) {
  const p = re.exec(subject).indices, g = p.groups;
  console.log(subject, JSON.stringify(p), Object.hasOwn(g, 'word'), g.word === p[1], g.word === p[2]);
  if (g.word !== undefined) {
    g.word[0] = 7;
    console.log(JSON.stringify(p));
    const selected = subject === 'a' ? p[1] : p[2];
    selected[1] = 9;
    console.log(g.word[1]);
  } else console.log(g.word, p[1], p[2]);
}
`));

test("named index pairs remain independent across global exec and matchAll results", () =>
    expectOracle(String.raw`
function check(first, next) {
  const a = first.indices;
  a[1][0] = 7;
  a.groups.word[1] = 9;
  const b = next().indices;
  console.log(a[1] === a.groups.word, b[1] === b.groups.word);
  console.log(a !== b, a.groups !== b.groups, a[0] !== b[0], a[1] !== b[1]);
  console.log(a.groups.word[0], a[1][1], b[1].join('-'));
  b.groups.word[0] = 11;
  b[1][1] = 13;
  console.log(b[1][0], b.groups.word[1], a[1].join('-'));
}
const re = /(?<word>a)/dg;
check(re.exec('aa'), () => re.exec('aa'));
const iter = 'aa'.matchAll(/(?<word>a)/dg);
check(iter.next().value, () => iter.next().value);
console.log(iter.next().done);
`));

test("a repeated d flag in a literal is a syntax error", () => {
    assert.throws(
        () => compileToIR("/a/dd;"),
        /Invalid regular expression flags/,
    );
    assert.throws(
        () => compileToIR("/a/gdgd;"),
        /Invalid regular expression flags/,
    );
    compileToIR("/a/dgimsuy;");
});
