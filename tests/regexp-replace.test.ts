import { test } from "node:test";
import { expectProgram } from "./helpers/program.js";
import { runOracle } from "./helpers/oracle.js";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";

test("RegExp replacement retains captures across matches and reentrant coercion (#714)", () => {
    const source = String.raw`
const rx = /(?<letter>a)(b)?/g;
let events = '';
const output = 'ab a'.replace(rx, function(match, first, second, index, input, groups) {
  events += JSON.stringify([match, first, second, index, input, groups, rx.lastIndex, arguments.length]) + ';';
  rx.exec('ab');
  return {toString() {
    /(?<letter>x)(y)?/g.exec('xy');
    return '[' + first.toUpperCase() + ':' + second + ']';
  }};
});
console.log(output, events);
console.log('ab a'.replace(/(?<x>a)(b)?/g, "[$$][$&][$\x60][$'][$1][$2][$12][$<x>][$<missing>]"));
for (const text of ['', '😀', 'İßΣ\u0301', '\ud800A\udfff']) {
  console.log(JSON.stringify(text.replace(/(?:)/g, '-')));
  console.log(JSON.stringify(text.replace(/(?:)/gu, (m, i) => '[' + i + ']')));
}
for (const callback of [() => Symbol('return'), () => {throw new RangeError('callback');},
  () => ({toString() {throw new SyntaxError('coercion');}})]) {
  try { 'aa'.replace(/a/g, callback); } catch (error) { console.log(error.name); }
}
`;
    const result = runOnHost(source, { gcStress: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, runOracle(source).stdout);
});

test("RegExp replacement observes exec and result getters before callbacks (#714)", () => {
    const source = String.raw`
let events = '', calls = 0;
const rx = /a/g;
Object.defineProperty(rx, 'flags', {get() { events += 'flags;'; return 'g'; }});
Object.defineProperty(rx, 'exec', {get() {
  events += 'get-exec;';
  return function(input) {
    events += 'exec;';
    if (calls++ > 0) return null;
    return {get 0() { events += 'match;'; return 'a'; },
      get length() { events += 'length;'; return 2; },
      get index() { events += 'index;'; return 0; },
      get 1() { events += 'capture;'; return {toString() { events += 'capture-string;'; return 'A'; }}; },
      get groups() { events += 'groups;'; return undefined; }};
  };
}});
console.log('a'.replace(rx, function(m, capture, at, input) {
  events += 'callback;'; return capture + at + input;
}), events);
let count = 0;
const original = RegExp.prototype.exec;
const replacement = {toString() {
  RegExp.prototype.exec = function(s) { count++; return original.call(this, s); };
  return '!';
}};
console.log('aba'.replace(/a/g, replacement), count);
RegExp.prototype.exec = original;
const target = /a/g;
let proxyCalls = 0;
const proxy = new Proxy(target, {get(object, key) {
  if (key === 'exec') return function(input) { proxyCalls++; return original.call(object, input); };
  return Reflect.get(object, key, object);
}});
console.log('aba'.replace(proxy, (m, at) => m.toUpperCase() + at), proxyCalls);
const throwing = {flags: 'g', global: true, exec() {
  if (this.finished) return null;
  this.finished = true;
  return {0: 'a', get length() { throw new RangeError('length'); },
    get index() { throw new SyntaxError('index'); }};
}};
try { RegExp.prototype[Symbol.replace].call(throwing, 'a', '!'); }
catch (error) { console.log(error.name); }
`;
    const result = runOnHost(source, { gcStress: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, runOracle(source).stdout);
});

test("native replacement miss proof survives recompile, mutation and GC (#714)", () => {
    const source = String.raw`
const rx=/[\x80-\xff]/g, short=/[x\u2019]/g;
let calls=0;
function record(){calls++;return "#";}
for(const text of ["", "hello", "x", "à", "’", "a".repeat(128), "a".repeat(129)]){
  console.log(text.replace(rx,record),text.replace(short,record),calls,rx.lastIndex,short.lastIndex);
}
console.log("abc".replace(/(?:x|)/g,"!"),"abc".replace(/x*/g,"!"));
rx.lastIndex=7;
console.log("abc".replace(rx,"!"),rx.lastIndex);
rx.compile("[ab]","g");
console.log("abc".replace(rx,"!"));
rx.compile("[\\x80-\\xff]","g");
console.log("abc".replace(rx,{toString(){rx.compile("b","g");return "?";}}));
const frozen=Object.freeze(/[x]/g);
try{"abc".replace(frozen,"?");}catch(e){console.log(e.name);}
const proto=RegExp.prototype, getter=Object.getOwnPropertyDescriptor(proto,"ignoreCase");
const original=proto.exec;
let reads=0;
Object.defineProperty(proto,"ignoreCase",{configurable:true,get(){reads++;return false;}});
console.log("abc".replace(short,"?"),reads);
Object.defineProperty(proto,"ignoreCase",getter);
proto.exec=function(s){reads++;return original.call(this,s);};
console.log("abc".replace(short,"?"),reads);
proto.exec=original;
Object.defineProperty(short,"global",{get(){reads++;return true;}});
console.log("abc".replace(short,"?"),reads);
const own=/[x]/g;
Object.setPrototypeOf(own,{exec(){reads++;return null;},flags:"g",global:true});
console.log(proto[Symbol.replace].call(own,"abc","?"),reads);
`;
    const result = runOnHost(source, { gcStress: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, runOracle(source).stdout);
});

test("RegExp replacement on a first miss preserves coercions and exec effects (#714)", () => {
    const source = String.raw`
const events=[];
const rx=/x/g;
rx.lastIndex=5;
const subject={toString(){events.push("input");return "abc";}};
const replacement={toString(){events.push("replacement");return "$&";}};
Object.defineProperty(rx,"flags",{get(){events.push("flags");return "g";}});
Object.defineProperty(rx,"exec",{get(){
  events.push("exec-get");
  return function(text){
    events.push("exec:"+text+":"+this.lastIndex);
    this.lastIndex=7;
    return null;
  };
}});
console.log(RegExp.prototype[Symbol.replace].call(rx,subject,replacement),rx.lastIndex,events.join(","));
let calls=0;
for(const pattern of [/x/, /x/g, /x/y, /x/gu]){
  pattern.lastIndex=1;
  console.log("a😀".replace(pattern, () => {calls++;return "bad";}),pattern.lastIndex,calls);
}
const bad={flags:"g",global:true,get exec(){throw new RangeError("exec");}};
try {RegExp.prototype[Symbol.replace].call(bad,"abc",replacement);}
catch(error){console.log(error.name,events.length);}
console.log("abc".replace(/(?:)/g, (m,i)=> i));
`;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("RegExp Symbol.replace handles captures, patterns and callbacks", () =>
    expectProgram(
        `
  console.log('abc'.replace(/b/,'X'));
  console.log('abab'.replace(/a/g,'X'));
  console.log('ab'.replace(/(a)(b)/,'$2$1'));
  console.log('ab'.replace(/(?<x>a)b/,'$<x>!'));
  console.log('abc'.replace(/b/,(match,index,input)=>match+index+input));
  console.log('abc'.replace(/b/,'$$-$&-$'+String.fromCharCode(96)+'-$'+String.fromCharCode(39)));
  console.log('abc'.replace(/z/,'X'));
`,
        "aXc\nXbXb\nba\na!\nab1abcc\na$-b-a-cc\nabc\n",
    ));

test("global replace and replaceAll take linear time in the number of matches", () => {
    // 100 000 matches each: joining the pieces once instead of appending to one string.
    const source = `var s='ab cd! '.repeat(50000),t=Date.now();
var a=s.replace(/\\s+/g,''),b=s.replace(/ /g,'_'),c=s.replaceAll(' ','-'),d=s.replace(/(c)(d)/g,'$2$1');
console.log(a.length,b.length,c.length,d.slice(0,8),Date.now()-t<20000);`;
    expectProgram(source, runOracle(source).stdout);
});
