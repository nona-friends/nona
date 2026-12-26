import { test } from "node:test";
import assert from "node:assert/strict";
import { expectProgram } from "./helpers/program.js";
import {
    regexpVmSource,
    regexpVmDiagnosticSource,
    regexpVmPrelude,
    regexpVmDiagnosticPrelude,
} from "../src/runtime/regexp-vm-source.js";
import { runOnHost } from "./helpers/host.js";
import { lex, setRegExpValidator } from "../src/frontend/lexer.js";
import { validateRegExp } from "../src/regexp-validator.js";

// Diagnostics are an explicit bench/test source, never a runtime option.
test("capture diagnostics are absent from ordinary RegExp sources", () => {
    assert.doesNotMatch(regexpVmSource, /diagnostic|@@DIAGNOSTICS/);
    assert.match(regexpVmDiagnosticSource, /diagnosticCounts/);
    const link = {
        regexp: true,
        unicodeProperties: false,
        unicodeSets: false,
        unicodeStringProperties: false,
    };
    const cacheHooks =
        /diagnosticHistory|diagnosticCompiled|lastPatternHits|verifiedGlobalBypasses|resultMaterialization|@@DIAGNOSTICS/;
    assert.doesNotMatch(regexpVmPrelude(link), cacheHooks);
    assert.match(regexpVmDiagnosticPrelude(link), cacheHooks);
    assert.equal(
        new Function(`return ${regexpVmSource}`)().diagnostics,
        undefined,
    );
});

test("cache diagnostics count exact pairs, failed attempts and exclusive phases", () => {
    const vm = new Function(`return ${regexpVmDiagnosticSource}`)();
    const plain = vm.compile("(a+)", "");
    assert.equal(vm.compile("(a+)", ""), plain);
    const global = vm.compile("(a+)", "g");
    assert.notEqual(global, plain);
    assert.equal(vm.compile("(a+)", ""), plain);
    for (let i = 0; i < 2; i++) {
        assert.throws(() => vm.compile("(", ""), SyntaxError);
    }
    assert.equal(vm.compile("(a+)", ""), plain);
    const initial = vm.diagnostics.snapshot();
    const counts = initial.counts;
    assert.equal(counts.lastPatternHits, 2);
    assert.equal(counts.mapHits, 1);
    assert.equal(counts.cacheMisses, 4);
    assert.equal(counts.firstCompilations, 2);
    assert.equal(counts.recompilations, 0);
    assert.equal(counts.failedCompilations, 2);
    assert.equal(counts.cacheClears, 0);
    assert.equal(counts.cacheEvictions, 0);
    assert.equal(counts.residentPairs, 2);
    assert.equal(counts.peakResidentPairs, 2);
    assert.equal(counts.verifiedGlobalBypasses, 0);
    assert.equal(initial.calls.compile, 7);
    assert.equal(initial.calls.compileUncached, 4);
    assert.equal(initial.calls.assemble, undefined);

    vm.diagnostics.reset();
    const reset = vm.diagnostics.snapshot();
    for (const key of Object.keys(reset.counts)) {
        assert.equal(
            reset.counts[key],
            key === "residentPairs" || key === "peakResidentPairs" ? 2 : 0,
            key,
        );
    }
    assert.deepEqual(Object.keys(reset.calls), []);
    assert.deepEqual(Object.keys(reset.exclusiveMs), []);
    const re = { lastIndex: 0 };
    for (let i = 0; i < 2; i++) {
        assert.deepEqual(
            vm.exec(re, "aa", 0, false, "(a+)", "g"),
            /(a+)/g.exec("aa"),
        );
    }
    const warm = vm.diagnostics.snapshot();
    assert.equal(warm.counts.mapHits, 1);
    assert.equal(warm.counts.lastPatternHits, 1);
    assert.equal(warm.counts.cacheMisses, 0);
    assert.equal(warm.calls.compileUncached, undefined);
    assert.equal(warm.calls.assemble, 1);
    assert.equal(warm.calls.execute, 2);
    assert.equal(warm.calls.search, 2);
    assert.equal(warm.calls.resultMaterialization, 2);
    assert.equal(initial.counts.lastPatternHits, 2);
});

const diagnosticCases: [string, string, string, number][] = [
    [String.raw`took (\d+)ms`, "g", "x took 12ms took 0ms", 0],
    [String.raw`(?<n>\d+)(x)?|(z)`, "dg", "12 3x z", 0],
    ["(a)?()", "g", "b", 0],
    ["(.)", "gu", "😀x", 1],
    ["(a)?b", "dy", "ab", 1],
    ["(a)", "g", "a", 9],
    ["(a)", "", "a", 8],
];

function diagnosticChecks(source: string) {
    return `const vm=${source};
const cases=${JSON.stringify(diagnosticCases)};
function shape(m){return m===null?null:{values:Array.from(m),index:m.index,input:m.input,groups:m.groups,indices:m.indices,indexGroups:m.indices&&m.indices.groups};}
const all=[];
for(const [p,f,s,at] of cases){
  const re=new RegExp(p,f);re.lastIndex=at;
  const first=vm.exec(re,s,f.includes('g')||f.includes('y')?at:0,f.includes('y'),p,f);
  const retained=JSON.stringify(shape(first));const nextAt=re.lastIndex;
  const second=vm.exec(re,s,f.includes('g')||f.includes('y')?nextAt:0,f.includes('y'),p,f);
  if(retained!==JSON.stringify(shape(first)))throw new Error('Retained result changed');
  all.push([shape(first),nextAt,shape(second),re.lastIndex]);
}
console.log(JSON.stringify(all));`;
}

test("capture diagnostics preserve groups, indices, lastIndex and retained results under GC stress", () => {
    const source = diagnosticChecks(regexpVmDiagnosticSource);
    const expected = diagnosticChecks("{exec:(re,s)=>re.exec(s)}");
    // Node oracle and the ordinary VM independently agree on values.
    const capture = (program: string) => {
        let output = "";
        const execute = new Function("console", program);
        execute({ log: (value: string) => (output += value + "\n") });
        return output;
    };
    const oracle = capture(expected);
    assert.equal(capture(source), oracle);
    assert.equal(capture(diagnosticChecks(regexpVmSource)), oracle);
    const native = runOnHost(source, { gcStress: true });
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("diagnostics count capture work and prove actual and forced Pike entry", () => {
    const pattern = JSON.stringify(String.raw`took (\d+)ms`);
    const program = `const vm=${regexpVmDiagnosticSource};
const compiled=vm.compile(${pattern},'g');
vm.execute(compiled,'took 12ms',0,false);vm.diagnostics.reset();
const re={lastIndex:0};vm.exec(re,'took 12ms',0,false,${pattern},'g');
const counts=vm.diagnostics.snapshot().counts;
console.log(counts.candidatePositions,counts.captureCopies,counts.captureBounds,counts.substrings,counts.publicResults);
const pathological=vm.compile('(a+)+b','');vm.setBacktrackBudget(0);vm.diagnostics.reset();
const result=vm.execute(pathological,'aaaaaaaa!',0,false),switched=vm.diagnostics.snapshot();
const forced=vm.diagnostics.forcePike(pathological,'aaaaaaaa!',0,false);
console.log(result===null,forced===null,switched.counts.pikeSwitches>0,switched.counts.switchBacktracks,switched.counts.pikeActivePeak>0);
vm.diagnostics.reset();vm.execute(compiled,'took 12ms',0,false);
console.log(vm.diagnostics.snapshot().counts.pikeEntries);
console.log(vm.diagnostics.pikeEligible(vm.compile(${JSON.stringify(String.raw`(a)\1`)},'')),vm.diagnostics.pikeEligible(vm.compile('(?=a)a','')));`;
    const expected = "1 0 0 2 1\ntrue true true 1 true\n0\nfalse false\n";
    let output = "";
    new Function("console", program)({
        log: (...values: unknown[]) => (output += values.join(" ") + "\n"),
    });
    assert.equal(output, expected);
});

test("ordinary digit capture exec skips VM preparation and intermediate bounds", () => {
    const vm = new Function(`return ${regexpVmSource}`)();
    const pattern = String.raw`took (?<duration>\d+)ms`;
    const compiled = vm.compile(pattern, "dg");
    assert.deepEqual(compiled.digitCapture, { prefix: "took ", suffix: "ms" });
    const shape = compiled.digitCapture;
    vm.compile("other", "");
    assert.equal(vm.compile(pattern, "dg").digitCapture, shape);
    const re = { lastIndex: 0 };
    const first = vm.exec(
        re,
        "x took 12ms took 345ms",
        0,
        false,
        pattern,
        "dg",
    );
    const retained = JSON.stringify(first);
    vm.exec(re, "x took 12ms took 345ms", re.lastIndex, false, pattern, "dg");
    assert.equal(JSON.stringify(first), retained);
    assert.equal(
        compiled.program,
        undefined,
        "fast exec must not prepare the VM",
    );
    const a = vm.execute(compiled, "took 1ms", 0, false);
    const b = vm.execute(compiled, "took 22ms", 0, false);
    assert.deepEqual(Array.from(a.captures), [0, 0, 5, 6]);
    assert.deepEqual(Array.from(b.captures), [0, 0, 5, 7]);
    assert.notEqual(a.captures, b.captures);

    const diagnostic = new Function(`return ${regexpVmDiagnosticSource}`)();
    diagnostic.exec({ lastIndex: 0 }, "took 12ms", 0, false, pattern, "dg");
    const counts = diagnostic.diagnostics.snapshot().counts;
    assert.equal(counts.digitHits, 1);
    assert.equal(counts.captureBuffersSaved, 1);
    assert.equal(counts.captureCopies, 0);
    assert.equal(counts.captureBounds, 0);
    assert.equal(counts.indexPairs, 2);
});

test("index pair diagnostics count only allocated numbered pairs", () => {
    const vm = new Function(`return ${regexpVmDiagnosticSource}`)();
    const cases: [string, string, string, number][] = [
        ["(?<outer>(?<inner>a))(?<missing>b)?", "d", "a", 3],
        ["(?<name>a)|(?<name>b)|c", "d", "a", 2],
        ["(?<name>a)|(?<name>b)|c", "d", "b", 2],
        ["(?<name>a)|(?<name>b)|c", "d", "c", 1],
        ["(?<name>a)", "", "a", 0],
        [String.raw`took (?<duration>\d+)ms`, "d", "took 12ms", 2],
        [String.raw`took (?<duration>\d+)ms`, "", "took 12ms", 0],
    ];
    for (const [pattern, flags, subject, count] of cases) {
        vm.diagnostics.reset();
        const result = vm.exec(
            { lastIndex: 0 },
            subject,
            0,
            false,
            pattern,
            flags,
        );
        assert.ok(result);
        assert.equal(
            vm.diagnostics.snapshot().counts.indexPairs,
            count,
            pattern,
        );
    }
});

test("digit capture search makes one scan per rejected digit run", () => {
    const vm = new Function("return " + regexpVmDiagnosticSource)();
    const repeated = vm.compile(String.raw`1(\d+)x`, "");
    const overlap = vm.compile(String.raw`11a(\d+)x`, "d");
    for (const mode of ["production", "digits"]) {
        vm.diagnostics.setSearchMode(mode);
        for (const size of [16, 128]) {
            vm.diagnostics.reset();
            assert.equal(
                vm.execute(repeated, "1".repeat(size) + "!", 0, false),
                null,
            );
            assert.equal(
                vm.diagnostics.snapshot().counts.candidatePositions,
                1,
            );
        }

        const subject = "11a111a22x";
        const expected = /11a(\d+)x/d.exec(subject)!;
        const match = vm.execute(overlap, subject, 0, false);
        assert.equal(match.start, expected.index);
        assert.equal(match.end, expected.index + expected[0].length);
        assert.deepEqual(
            Array.from(match.captures).slice(2),
            expected.indices![1],
        );
    }
});

test("ordinary digit capture search agrees with Node and forced general execution", () => {
    const vm = new Function(`return ${regexpVmSource}`)();
    const patterns = [
        String.raw`took (\d+)ms`,
        String.raw`aba(\d+)x`,
        String.raw`1(\d+)x`,
        String.raw`a(?<n>\d+)x`,
        String.raw`\.(\d+)\+`,
        String.raw`😀(\d+)é`,
    ];
    const subjects = [
        "",
        "took xms took 12mx took 0ms took 345ms",
        "ababa12x aba3y ababa004x",
        "112y121x 111x 1x",
        "a0x a12y a345x",
        ".12+ .x+ .0+",
        "😀12é 😀0é",
    ];
    // Include near misses and overlapping digit prefixes at every start offset.
    for (let n = 0; n < 64; n++) {
        let s = "",
            bits = n;
        for (let i = 0; i < 3; i++, bits >>= 2) s += "a1x0"[bits & 3];
        subjects.push(s);
    }
    const shape = (m: RegExpExecArray | null) =>
        m && {
            values: Array.from(m),
            index: m.index,
            groups: m.groups,
            indices: m.indices,
            input: m.input,
        };
    for (const p of patterns)
        for (const flags of ["", "g", "dg", "dy"]) {
            const compiled = vm.compile(p, flags),
                fast = compiled.digitCapture;
            assert.notEqual(fast, null, p);
            for (const subject of subjects)
                for (let at = 0; at <= subject.length + 1; at++) {
                    const oracle = new RegExp(p, flags);
                    oracle.lastIndex = at;
                    const expected = shape(oracle.exec(subject));
                    for (const enabled of [true, false]) {
                        compiled.digitCapture = enabled ? fast : null;
                        const re = { lastIndex: at };
                        const actual = vm.exec(
                            re,
                            subject,
                            flags ? at : 0,
                            flags.includes("y"),
                            p,
                            flags,
                        );
                        assert.deepEqual(
                            shape(actual),
                            expected,
                            JSON.stringify([p, flags, subject, at, enabled]),
                        );
                        assert.equal(re.lastIndex, oracle.lastIndex);
                    }
                }
            compiled.digitCapture = fast;
        }
    for (const [p, flags] of [
        [String.raw`(\d+)ms`, ""],
        [String.raw`took (\d+)`, ""],
        [String.raw`took (\d+)1`, ""],
        [String.raw`took (\d+?)ms`, ""],
        [String.raw`took (\d{1,2})ms`, ""],
        [String.raw`took (\d+)?ms`, ""],
        [String.raw`took (\d+)(ms)`, ""],
        [String.raw`took (\d+)ms\1`, ""],
        [String.raw`took (\d+)(?:ms|s)`, ""],
        [String.raw`(?i:took )(\d+)ms`, ""],
        ...["i", "m", "s", "u", "v"].map((f) => [String.raw`took (\d+)ms`, f]),
    ])
        assert.equal(vm.compile(p, flags).digitCapture, null, p + "/" + flags);
});

test("RegExp literals use the Nona grammar during lexing", () => {
    setRegExpValidator(validateRegExp);
    assert.equal(lex(String.raw`/\u{000000003f}/u`)[0]?.kind, "regexp");
    assert.equal(lex("/[𝌆]/u")[0]?.kind, "regexp");
    assert.throws(
        () => lex("/(?<x>a)(?<x>b)/"),
        /Invalid regular expression pattern/,
    );
    for (const pattern of [
        "/{2}/",
        "/.(?<=.)?/",
        "/.(?=.)?/u",
        String.raw`/(?<a>.)\k/`,
    ])
        assert.throws(() => lex(pattern), /Invalid regular expression pattern/);
    assert.equal(lex("/(?=a)?a/")[0]?.kind, "regexp");
});

test("RegExp VM parses groups, alternatives and quantifiers in native code", () =>
    expectProgram(
        `
  let vm=${regexpVmSource};
  let one=vm.execute(vm.compile('(a+)(b)',''),'xaab',0,false);
  console.log(one.start,one.end,one.captures[2],one.captures[3],one.captures[4],one.captures[5]);
  let two=vm.execute(vm.compile('(?:ab|cd)\\\\d?',''),'xcd2',0,false);
  console.log(two.start,two.end);
  let three=vm.execute(vm.compile('[Nn]?ever',''),'Never',0,false);
  console.log(three.start,three.end);
  let four=vm.execute(vm.compile('a{2,4}?',''),'aaaaa',0,false);
  console.log(four.start,four.end);
`,
        "1 4 1 3 3 4\n1 4\n0 5\n0 2\n",
    ));

test("RegExp lookbehind matches backwards with captures and greedy repeats", () =>
    expectProgram(
        `
  let pair=/(?<=(\\w{2}))def/.exec('abcdef');
  console.log(pair[0],pair[1]);
  let repeated=/(?<=(b+))c/.exec('abbbbbbc');
  console.log(repeated[0],repeated[1]);
  let choice=/(?<=(bc)|(cd))./.exec('abcd');
  console.log(choice[0],choice[1],choice[2]);
`,
        "def bc\nc bbbbbb\nd bc undefined\n",
    ));

test("RegExp named groups decode Unicode escapes and validate identifiers", () =>
    expectProgram(
        `
  let found=/(?<\\u{72f8}>x)\\k<\\u{72f8}>/u.exec('xx');
  console.log(found.groups.狸);
  try{new RegExp('(?<🦊>x)');console.log('accepted')}catch(error){console.log(error instanceof SyntaxError)}
  try{new RegExp('(?<2bad>x)');console.log('accepted')}catch(error){console.log(error instanceof SyntaxError)}
`,
        "x\ntrue\ntrue\n",
    ));

test("RegExp Unicode classes combine astral characters and escaped surrogate pairs", () =>
    expectProgram(
        `
  console.log(/[𝌆]/u.test('𝌆'),/[^𝌆]/u.test('𝌆'));
  console.log(/[\\ud834\\udf06]/u.test('𝌆'),/[\\u{1d306}]/u.test('𝌆'));
  console.log(new RegExp('\\\\u{000000003f}','u').test('?'));
`,
        "true false\ntrue true\ntrue\n",
    ));

test("RegExp simple repeats backtrack after long Unicode runs", () =>
    expectProgram(
        String.raw`
  let letters='A'.repeat(1300);
  console.log(/^\p{L}+!$/u.test(letters+'!'),/^\p{L}+?A!$/u.test(letters+'!'));
  let sequence='a'.repeat(1300)+'b';
  console.log(/a+ab/.test(sequence),/(?<=a{1100})b/.test(sequence));
  let intrinsic=Uint32Array;
  let byteIntrinsic=Uint8Array, fillIntrinsic=Uint8Array.prototype.fill;
  Uint32Array=function(){throw new Error('replaced')};
  Uint8Array=function(){throw new Error('replaced')};
  byteIntrinsic.prototype.fill=function(){throw new Error('replaced')};
  try{console.log(/^\p{L}+!$/u.test(letters+'!'))}finally{
    Uint32Array=intrinsic;
    Uint8Array=byteIntrinsic;
    byteIntrinsic.prototype.fill=fillIntrinsic
  }
`,
        "true true\ntrue true\ntrue\n",
    ));

test("RegExp Unicode properties match categories, scripts and supplementary points", () =>
    expectProgram(
        `
  console.log(/\\p{L}+/u.exec('12αβ')[0]);
  console.log(/\\P{ASCII}+/u.exec('abαβ')[0]);
  console.log(/[\\p{Script=Greek}]+/u.exec('abαβ')[0]);
  console.log(/\\p{General_Category=Decimal_Number}+/u.exec('ab123')[0]);
  console.log(/\\p{scx=Hira}/u.test('ー'),/\\p{sc=Hira}/u.test('ー'));
  console.log(/\\p{Script=Deseret}/u.test('𐐀'));
  console.log(/\\p{Cn}/u.test('\u0378'),/\\p{Script=Unknown}/u.test('\u0378'));
  console.log(/\\p{LC}+/u.exec('12Aa')[0]);
  console.log(/\\p{L}/.test('p{L}'));
`,
        "αβ\nαβ\nαβ\n123\ntrue false\ntrue\ntrue true\nAa\ntrue\n",
    ));

test("RegExp nullable repeats backtrack and preserve required captures", () =>
    expectProgram(
        `
  let match=/(a?b??)*/.exec('ab');
  console.log(match[0],match[1]);
  console.log('abc'.match(/(?:(?=(abc)))?a/)[1]);
  console.log('abc'.match(/(?:(?=(abc))){1,1}a/)[1]);
`,
        "ab b\nundefined\nabc\n",
    ));

test("RegExp whitespace escapes include ES2020 Unicode spaces", () =>
    expectProgram(
        `
  for(let code of [0x1680,0x2000,0x202f,0x205f,0x3000,0xfeff]){
    let value=String.fromCharCode(code);
    console.log(/\\s/.test(value),/\\S/.test(value),value.replace(/\\S+/g,'x')===value);
  }
`,
        "true false true\n".repeat(6),
    ));

test("RegExp VM backtracks on explicit stacks without a step limit", () =>
    expectProgram(
        String.raw`
  let long='ab'.repeat(20000)+'c';
  console.log(/(?:a|b)*c/.exec(long)[0].length,/(a|b)*?c/.exec(long)[1]);
  let haystack='x'.repeat(100000)+'abc123-'+'y'.repeat(1000)+'abc456-',found=[],re=/abc(\d{3})-/g,m;
  while((m=re.exec(haystack))!==null)found.push(m[1]+'@'+m.index);
  console.log(found.join(' '));
  console.log(JSON.stringify(/(z)((a+)?(b+)?(c))*/.exec('zaacbbbcac')));
  console.log(JSON.stringify(/(a*)*b/.exec('aaab')),JSON.stringify(/(a?)*?b/.exec('ab')),JSON.stringify(/(?:a{0,2}){3}b/.exec('aaaab')));
  console.log(JSON.stringify(/(.*?)a(?!(a+)b\2c)\2(.*)/.exec('baaabaac')));
  console.log(/(a+)+b/.test('a'.repeat(24)+'b'),JSON.stringify(/^(?:(a)|b)*$/.exec('ab')));
  console.log(JSON.stringify(/(?<=(\d+)(\d+))$/.exec('1053')),JSON.stringify(/[^"]*"/.exec('abc"d')));
  console.log(JSON.stringify(/\u{1F600}+?./u.exec('\u{1F600}\u{1F600}x')),JSON.stringify(/(?<=\u{1F600}{2})x/u.exec('\u{1F600}\u{1F600}x')));
`,
        "40001 b\n123@100000 456@101007\n" +
            '["zaacbbbcac","z","ac","a",null,"c"]\n' +
            '["aaab","aaa"] ["ab","a"] ["aaaab"]\n' +
            '["baaabaac","ba",null,"abaac"]\n' +
            'true ["ab",null]\n' +
            '["","1","053"] ["abc\\""]\n' +
            '["😀😀"] ["x"]\n',
    ));

// Linear-time fallback (roadmap item 12): past the backtracking budget an
// eligible pattern is matched by the Pike VM, with the same result.
test("catastrophic patterns finish through the linear-time fallback", () =>
    expectProgram(
        String.raw`
  const a='a'.repeat(28);
  console.log(/(a+)+b/.test(a),/(?:a|aa)*c/.exec(a+'b'),/^(\w+\s?)*$/.test('word '.repeat(6)+'!'));
  const m=/(a+)+(b)?/.exec(a+'x');console.log(m[0].length,m[1].length,m[2]);
`,
        "false null false\n28 28 undefined\n",
    ));

test("the Pike VM finds the match the backtracker finds", () => {
    const cases: [string, string, string][] = [
        ["(a|ab)(c|bcd)(d*)", "", "abcd"],
        ["(z)((a+)?(b+)?(c))*", "", "zaacbbbcac"],
        ["(a+)+b", "", "aaab"],
        ["(?:a|b)*?c", "", "ababc"],
        ["\\b\\w+\\b", "", "  hello world"],
        ["x{2,3}?", "", "xxxx"],
        ["(\\d+)-(\\d+)?", "", "12-"],
        ["^(?:(a)|b)+$", "m", "ab\nba"],
        ['[^"]*"', "i", 'abc"d'],
        ["(.)*?x", "", "abcx"],
        ["(a{2})+", "", "aaaaa"],
        ["(?:(a)|(b))+", "", "ab"],
        ["a$|b", "m", "a\nb"],
        ["(a?b){2,3}", "", "ababab"],
    ];
    const native = `let vm=${regexpVmSource};vm.setBacktrackBudget(0);
  for(const [p,f,s] of ${JSON.stringify(cases)}){const c=vm.compile(p,f),r=vm.execute(c,s,0,false);
   if(r===null){console.log('null');continue}
   const parts=[s.slice(r.start,r.end)];for(let g=1;g<=c.groups;g++){const b=r.captures[g*2];parts.push(b===4294967295?'-':s.slice(b,r.captures[g*2+1]))}
   console.log(r.start+':'+parts.join('|'))}`;
    const expected =
        cases
            .map(([p, f, s]) => {
                const m = new RegExp(p, f).exec(s);
                return m
                    ? m.index +
                          ":" +
                          [...m]
                              .map((x) => (x === undefined ? "-" : x))
                              .join("|")
                    : "null";
            })
            .join("\n") + "\n";
    expectProgram(native, expected);
});

// A pattern whose every alternative starts with ^ (no m flag) is only tried
// at index 0 (#107): a failing exec on a long string is constant time.
test("anchored patterns are tried only at the start of the input", () => {
    const cases: [string, string, string, number][] = [
        ["^abc", "", "xabc", 0],
        ["^abc", "g", "abcabc", 3],
        ["^a|^b", "", "cab", 0],
        ["^(?:a|b)c", "", "bc", 0],
        ["(^a)|b", "", "cb", 0],
        ["^b", "m", "a\nb", 0],
        ["^a", "y", "ab", 0],
        ["^a", "y", "ba", 1],
        ["^(a+)+$", "", "aaaa!", 0],
        ["(?:^x|^y)z", "", "yz", 0],
        ["^", "g", "abc", 2],
        ["^\\w+", "", "  word", 0],
    ];
    const native = `let vm=${regexpVmSource};
  for(const [p,f,s,start] of ${JSON.stringify(cases)}){const r=vm.execute(vm.compile(p,f),s,start,f.includes('y'));console.log(r===null?'null':r.start+'-'+r.end)}
  const long='x'.repeat(100000)+'abc';let found=0;
  for(let i=0;i<500;i++)if(vm.execute(vm.compile('^abc',''),long,0,false)!==null)found++;
  console.log(found)`;
    const expected =
        cases
            .map(([p, f, s, start]) => {
                const re = new RegExp(
                    p,
                    f.includes("y") || f.includes("g") ? f : f + "g",
                );
                re.lastIndex = start;
                const m = re.exec(s);
                return m ? m.index + "-" + (m.index + m[0].length) : "null";
            })
            .join("\n") + "\n0\n";
    expectProgram(native, expected);
});
