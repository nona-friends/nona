import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import {
    regexpVmSource,
    regexpVmDiagnosticSource,
} from "../src/runtime/regexp-vm-source.js";

test("diagnostic first-unit, prefix and digit searches agree under GC stress", () => {
    const pattern = JSON.stringify(String.raw`took (\d+)ms`);
    const eligibility = JSON.stringify([
        String.raw`took (\d+)ms`,
        String.raw`(\d+)ms`,
        String.raw`took (\d+)?ms`,
        String.raw`took (\d+)1`,
        String.raw`took (\d+)ms(x)`,
        String.raw`took (\d+?)ms`,
    ]);
    const source = `const vm=${regexpVmDiagnosticSource};
const subject='t wrong took xms took 12mx took 345ms 😀 took 0ms';
const p=${pattern};
for(const mode of ['production','first-unit','digits']){
  vm.diagnostics.setSearchMode(mode);vm.diagnostics.reset();
  const re={lastIndex:0},values=[];let m;
  while((m=vm.exec(re,subject,re.lastIndex,false,p,'dg'))!==null)values.push([m[0],m[1],m.index,m.indices]);
  console.log(mode,JSON.stringify(values),re.lastIndex);
  const c=vm.diagnostics.snapshot().counts;
  console.log(c.captureCopies,c.captureBounds,c.substrings,c.publicResults,c.candidatePositions>2);
}
for(const p of ${eligibility})console.log(vm.diagnostics.digitEligible(vm.compile(p,'')));
console.log(vm.diagnostics.digitEligible(vm.compile(${pattern},'i')));
vm.diagnostics.setSearchMode('digits');const sticky={lastIndex:0};
console.log(vm.exec(sticky,subject,0,true,${pattern},'y')===null,sticky.lastIndex);`;
    const values = JSON.stringify(
        [
            ..."t wrong took xms took 12mx took 345ms 😀 took 0ms".matchAll(
                /took (\d+)ms/dg,
            ),
        ].map((m) => [m[0], m[1], m.index, m.indices]),
    );
    const expected =
        ["production", "first-unit", "digits"]
            .map(
                (mode) =>
                    `${mode} ${values} 0\n${mode === "production" ? "0 0" : "2 4"} 4 2 true\n`,
            )
            .join("") +
        "true\nfalse\nfalse\nfalse\nfalse\nfalse\nfalse\ntrue 0\n";
    let output = "";
    new Function("console", source)({
        log: (...args: unknown[]) => (output += args.join(" ") + "\n"),
    });
    assert.equal(output, expected);
    const native = runOnHost(source, { gcStress: true });
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, expected);
});

// The first-unit scan of the RegExp engine (#258): patterns whose matches can
// only start with one of up to eight code units skip ahead with
// __nonaRegexpScan, and literal runs skip ahead with indexOf.
const compileWith = (pattern: string, flags: string) =>
    (
        (0, eval)(regexpVmSource) as {
            compile(
                pattern: string,
                flags: string,
            ): {
                prefix: string | null;
                firstUnits: string | undefined;
                anchored: boolean;
            };
        }
    ).compile(pattern, flags);

test("compile finds literal runs and first-unit sets", () => {
    const cases: [string, string, string | null, string | undefined][] = [
        ["abc(\\d{3})-", "", "abc", undefined],
        ["(ab)(c)d", "", "abcd", undefined],
        ["a(?:bc)+", "", "a", undefined],
        ["[&<>\"']", "", null, "&<>\"'"],
        ["fox|dog", "", null, "fd"],
        ["k", "i", null, "kK"],
        ["s", "iu", null, "sSſ"],
        ["(?<=a)b", "", null, "b"],
        ["(?:x|y)?z", "", null, "xyz"],
        ["\\ud83d\\ude00", "u", null, "\ud83d"],
        ["[\\u{1F600}x]", "u", null, "\ud83dx"],
        // Not usable: nullable, unknown, too many units, anchored, a
        // trailing surrogate in unicode mode, non-ASCII under ignore case.
        ["a*b", "", null, "ab"],
        ["\\d", "", null, undefined],
        ["[a-z]", "", null, undefined],
        ["^ab", "", null, undefined],
        ["[\\ude00x]", "u", null, undefined],
        ["é", "i", null, undefined],
        ["(a)\\1", "", "a", undefined],
    ];
    for (const [pattern, flags, prefix, units] of cases) {
        const compiled = compileWith(pattern, flags);
        assert.equal(compiled.prefix, prefix, `/${pattern}/${flags} prefix`);
        assert.equal(compiled.firstUnits, units, `/${pattern}/${flags} units`);
    }
});

const text = String.raw`The quick brown fox, jumps over the lazy dog; KELVIN \u212a and long \u017f. 123 abc_def $x <tag attr='v'> \ud83d\ude00 smile end\ndc\udc00 a\u00e9b zz&q \"x\" abc123- abcbc xyz xy aq hq`;
const patternGroups = [
    String.raw`/[<>]/g, /fox|dog/g, /(?:ab|cd)e?/g, /k/gi, /s/giu, /K/giu, /[xyz]+/g, /(?<=a)b/g, /(?<!a)b/g, /(?=o)o\w/g`,
    String.raw`/\ud83d\ude00/gu, /[\ud83d\ude00]/gu, /\ude00/gu, /\ude00/g, /[\u{1F600}x]/gu, /[&<>"']/g, /abc(\d{3})-/g, /(ab)(c)/g, /a(?:bc)+/g, /[a-h]q/g`,
    String.raw`/(t|T)he/g, /\bthe\b/gi, /[]a/g, /(?:)x/g, /x?y?$/g, /[ab]c?/gi, /(?<n>o)(?!v)/g, /^T/gm, /e$/gm`,
];
// Without gcStress: case folding for /iu and the Unicode tables allocate
// thousands of objects, which a collection per allocation makes take minutes.
for (const [index, patterns] of patternGroups.entries())
    test(`scanned and literal-run searches match Node.js ${index}`, () => {
        const source = `const text = "${text}";
for (const p of [${patterns}]) {
  const all = [...text.matchAll(p)].map(m => m.index + ":" + m[0]);
  p.lastIndex = 0;
  console.log(String(p), all.join(" "), p.test(text), text.search(p), text.split(p).length, text.replace(p, "#").length);
}`;
        const run = runOnHost(source, { gcStress: false });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, runOracle(source).stdout);
    });

test("sticky patterns and long inputs keep their results", () => {
    const source = `const text = "${text}";
for (const p of [/fox|dog/y, /[<>]/y, /quick/y]) { p.lastIndex = 4; const m = p.exec(text); console.log(String(p), m && m[0], p.lastIndex); }
const big = "x".repeat(300) + "<a>" + "y".repeat(300) + "fox";
console.log(big.search(/[<>]/), big.search(/fox|dog/), big.search(/[<>]q/), /k/i.test(big), big.replace(/[<>]/g, "").length);
const re = /[\\n,]/g; let count = 0; for (const piece of ("a,b\\n".repeat(20)).split(re)) count += piece.length; console.log(count);`;
    // Without gcStress, like the groups above: CI runners took over the 60 s limit.
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

// The literal strings of alternations (#389): candidates that start with
// none of them are rejected without running the matcher, and a pattern that
// is nothing but those strings matches without it.
test("literal-string alternations match Node.js", () => {
    const source = String.raw`const lv = ["INFO", "WARN", "ERROR", "DEBUG"], sv = ["auth", "billing", "gateway"];
let log = "";
for (let i = 0; i < 40; i++) log += lv[i % 4] + " [" + sv[i % 3] + "] request " + i + "\n";
log += "abd abcd ac abc y xy WARN [gateway]";
const patterns = [/(?:ERROR|WARN) \[(?:auth|gateway)\]/g, /(?:ERROR|WARN) \[(\w+)\]/g, /(?:ab|abc)d/g, /(?:a|ab)c/g, /(?:|x)y/g,
  /(?:(ERROR)|(WARN)) \[(a)?/g, /(ERROR|WARN) \[\w+\] request \d+\n\1/g, /(?:error|warn) \[auth\]/gi, /(?:ERROR|WARN) \[auth\]/gu,
  /(?<lv>ERROR|WARN) \[gateway\]$/g, /(?:FATAL|TRACE) \[x\]/g, /(?:ab|cd|ef)/g, /x|y/g, /(?:WARN|ERROR)(?= \[b)/g, /(?:WA|ER)R/dg];
for (const p of patterns) {
  const all = [...log.matchAll(p)].map((m) => m.index + ":" + m.join(",") + ":" + JSON.stringify(m.groups) + (m.indices ? JSON.stringify(m.indices) : ""));
  p.lastIndex = 0;
  console.log(String(p), all.length, all.slice(0, 6).join(" "), all.slice(-2).join(" "), log.match(p)?.length, log.search(p), log.replace(p, "#").length);
}
for (const p of [/(?:ERROR|WARN) \[/y, /(?:ab|abc)d/y, /(?:ERROR|WARN)/gy]) {
  for (const at of [0, 5, 18, 19, log.length - 15]) { p.lastIndex = at; const m = p.exec(log); console.log(String(p), at, m && m.index, m && m[0], p.lastIndex); }
}
const m = /(?:ERROR|WARN) \[auth\]/.exec("x ERROR [auth]");
console.log(Object.keys(m), JSON.stringify(Object.getOwnPropertyDescriptor(m, "index")), m.input, m.groups);
console.log("no candidates here".match(/(?:ERROR|WARN) \[x\]/g), "".match(/(?:a|b)c/g));
console.log("abg cdefg cdeg abcdefg xxWA".match(/(?:ab|cdef)g/g), "xxWA".match(/(?:WARN|ERROR)/g), "xxWAR".search(/(?:WAR|ER)N?/));
const near = /(?:WARN|ERROR)/y; near.lastIndex = 2; console.log(near.exec("xxWAR"), near.lastIndex);
Object.defineProperty(Array.prototype, "index", { set() { throw new Error("setter"); }, configurable: true });
const n = /(?:ab|cd)/.exec("xcd");
console.log(JSON.stringify(Object.getOwnPropertyDescriptor(n, "index")), n[0]);`;
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("ASCII class masks skip impossible VM entries and preserve class boundaries (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    for (const [pattern, text] of [
        ["[A-Z0-9]", "xxx3"],
        ["[^a-z]", "abcd"],
        [String.raw`[^a-z\d]`, "a5x!"],
        [String.raw`[\xc0-\xff]`, "skyscraper8"],
        [String.raw`[\x00-\x2f\x40-\x7f]`, "123AC"],
    ] as const) {
        vm.diagnostics.reset();
        const re = { lastIndex: 0 };
        const actual = vm.exec(re, text, 0, false, pattern, "g");
        const reference = new RegExp(pattern, "g");
        const expected = reference.exec(text);
        assert.equal(actual?.index, expected?.index);
        assert.equal(actual?.[0], expected?.[0]);
        assert.equal(re.lastIndex, reference.lastIndex);
        assert.equal(vm.diagnostics.snapshot().counts.candidatePositions, 0);
    }
    const source = String.raw`
const text = "\x00\x1f !09:?@AZ[_\x60az~\x7f\x80é😀";
for (const re of [/[\x00-\x1f\x3f-\x40\x5f-\x60\x7f-\xff]/g, /[^\x20-\x7e]/g,
  /[A-Z0-9]+(?=[^a-z])|[a-z]+/g, /(?<=[A-Z0-9])[\x20-\x7f]/g,
  /[a-z\d]+/g, /[0-9\D]/g, /[A-Z]/gi, /[^a-z]/gu, /[\x7f-\xff]/dg]) {
  console.log(JSON.stringify(text.match(re)));
  console.log(JSON.stringify([...text.matchAll(re)].map(m => [m.index, m[0], m.indices])));
}
const sticky = /[A-Z0-9]/y;
for (const start of [0, 1, 2, 3]) {
  sticky.lastIndex = start;
  const m = sticky.exec("xZ2");
  console.log(m && m[0], sticky.lastIndex);
}
`;
    const stress = String.raw`
const re = /[A-Z0-9]/g, text = "aB9é";
console.log(text.replace(re, (x) => x + text.match(re).length));
console.log(/(?<=[A-Z])[0-9]+/.exec(text)[0]);
`;
    const result = runOnHost(stress, { gcStress: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, runOracle(stress).stdout);
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("mandatory literal pairs only prune impossible RegExp alternatives (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    const pattern = String.raw`\d*(?:ab|[a-z]cd)|\d+`;
    const compiled = vm.compile(pattern, "g");
    assert.deepEqual(
        vm.matchStrings({ lastIndex: 0 }, "123", 0, false, pattern, "g", false),
        ["123"],
    );
    assert.deepEqual(compiled.program.probes, [["ab", "cd"]]);
    assert.deepEqual(
        vm.matchStrings(
            { lastIndex: 0 },
            "456xcd",
            0,
            false,
            pattern,
            "g",
            false,
        ),
        ["456xcd"],
    );
    // With a zero backtrack budget, an impossible guarded arm never pushes
    // a choice point. A present pair elsewhere cannot prove a match here.
    vm.setBacktrackBudget(0);
    vm.diagnostics.reset();
    assert.equal(vm.execute(compiled, "123", 0, false).end, 3);
    assert.equal(vm.diagnostics.snapshot().counts.pikeSwitches, 0);
    vm.diagnostics.reset();
    assert.equal(vm.execute(compiled, "ab123", 2, false).end, 5);
    assert.equal(vm.diagnostics.snapshot().counts.pikeSwitches, 1);
    // One nullable or unproved arm invalidates the entire exclusion.
    const fallback = String.raw`\d*(?:ab|z?)|\d+`;
    vm.exec({ lastIndex: 0 }, "12z", 0, false, fallback, "g");
    assert.equal(vm.compile(fallback, "g").program.probes, null);

    const source = String.raw`
const re = /\d*(?:(ab)|[a-z](cd))|(\d+)/dg;
for (const s of ["123", "456xcd", "0ab 1xCD 2xcd", "777", "0".repeat(129)+"ab"]) {
  console.log(JSON.stringify([...s.matchAll(re)].map(m => [m.index, m[0], m.indices])));
}
console.log("11AB".match(/\d*ab|\d+/gi), "abc".match(/a*(?:bb|b?)|a+/g));
const sticky = /\d*ab|\d+/y;
for (const s of ["X12ab", "X12", "X12ab"]) {
  sticky.lastIndex = 1;
  console.log(sticky.exec(s)[0], sticky.lastIndex);
}
const replaced = /\d*(?:ab|cd)|\d+/g;
let count = 0;
console.log("12 3ab 4".replace(replaced, x => {
  count++;
  return "56cd".match(replaced)[0] + x;
}), count);
`;
    const observed = String.raw`
const r = /\d*(?:ab|cd)|\d+/g, events = [];
const builtin = RegExp.prototype.exec;
Object.defineProperty(r, "exec", {get() {
  events.push("get");
  return function (s) { events.push("exec"); return builtin.call(this,s); };
}});
console.log("12 3ab".replace(r, x => {events.push(x);return x+"!";}), events.join(":"));
`;
    const stress = runOnHost(observed, { gcStress: true });
    assert.equal(stress.status, 0, stress.stderr);
    assert.equal(stress.stdout, runOracle(observed).stdout);
    const run = runOnHost(source, { gcStress: false });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

test("non-ASCII classes reject ASCII before VM setup only with a positive scan (#714)", () => {
    let calls = 0;
    const intrinsics = Object.assign(function () {}, {
        replaceSlice: String.prototype.slice,
        replaceIndexOf: String.prototype.indexOf,
        replaceCharCodeAt: String.prototype.charCodeAt,
        positionArrayConstructor: Uint32Array,
        byteArrayConstructor: Uint8Array,
        byteArrayFill: Uint8Array.prototype.fill,
        safeCall: Function.prototype.call.bind(Function.prototype.call),
        regexpScan: Object.assign(function () {}, {
            ascii(text: string) {
                calls++;
                if (text === "fallback") return undefined;
                return !/[^\x00-\x7f]/.test(text);
            },
        }),
    });
    const vm = new Function(
        "__nonaRegexpVm",
        "return " + regexpVmDiagnosticSource,
    )(intrinsics);
    const pattern = String.raw`[\x80-\xff]`;
    const state = { lastIndex: 0 };
    const compiled = vm.compile(pattern, "g");
    assert.equal(vm.exec(state, "abc", 0, false, pattern, "g"), null);
    state.lastIndex = 11;
    assert.equal(
        vm.matchStrings(state, "\0\x7f", 0, false, pattern, "g", false),
        null,
    );
    assert.equal(state.lastIndex, 0);
    assert.equal(calls, 2);
    assert.equal(compiled.program, undefined);
    assert.equal(vm.exec(state, "fallback", 0, false, pattern, "g"), null);
    assert.ok(compiled.program);
    assert.deepEqual(
        vm.matchStrings(state, "AÉÿ", 0, false, pattern, "g", false),
        ["É", "ÿ"],
    );
    assert.equal(calls, 4);
    for (const re of [
        /[A-Z]/g,
        new RegExp("[[A-Z]--B]", "gv"),
        /[\x80-\xff]/gi,
        /[\x80-\xff]/gu,
        /[\x80-\xff]/y,
        /[\x80-\xff]*/g,
        /[^\x80-\xff]/g,
    ]) {
        const local = { lastIndex: 0 };
        assert.deepEqual(
            vm.exec(local, "ABC", 0, re.sticky, re.source, re.flags),
            re.exec("ABC"),
        );
        assert.equal(local.lastIndex, re.lastIndex);
    }
    assert.equal(vm.exec(state, "ABC", 1, false, pattern, "g"), null);
    assert.equal(calls, 4);
    const source = String.raw`
const r=/[\x80-\xff]/g;
let calls=0;
for(const text of ["abc","aÉ","xÿ","\0\x7f","😀",""]){
  r.lastIndex=1;
  console.log(text.replace(r,x=>{calls++;return "["+x+"]";}),calls,r.lastIndex);
  console.log(JSON.stringify(text.match(r)),r.lastIndex);
}
const frozen=/[\x80-\xff]/g;
Object.defineProperty(frozen,"lastIndex",{writable:false});
try {frozen.exec("abc");}catch(e){console.log(e.name);}
`;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});

// Keep all inputs for each pattern together, but give each native process
// its own GC-stress budget on slower ARM64 runners.
for (const pattern of [
    /[a-z]|[0-9]/d,
    /[A-Z][a-z]|[A-Z]/d,
    /[A-Z]|[A-Z][a-z]|[0-9]{3}/d,
    /[a-b]|[c-d]|[e-f]|[g-h]|[i-j]|[k-l]|[m-n]|[o-z]{4}/d,
    /[A-Z][^a-z]|[A-Z]/d,
]) {
    test(`native class choices handle every width, EOF and non-ASCII lookahead (#714): ${pattern}`, () => {
        const source = `
const re = ${pattern};
for (const s of ["x","A","123","", "Ab", "A", "AÉ", "ÉA",
    "----123", "zzzz", "zzz", "12", "-".repeat(127)+"a", "-".repeat(128)+"a"]) {
    const m = re.exec(s);
    console.log(m===null?"miss":m[0]+":"+m.index+":"+m.indices[0].join(","));
}
`;
        const run = runOnHost(source, { gcStress: true });
        assert.ifError(run.error);
        assert.equal(run.status, 0, run.stderr);
        const oracle = runOracle(source);
        assert.equal(oracle.status, 0, oracle.stderr);
        assert.equal(run.stdout, oracle.stdout);
    });
}

test("fixed-width class alternatives preserve priority, indices and fallback (#714)", () => {
    const vm = (0, eval)(regexpVmDiagnosticSource);
    for (const re of [
        /[A-Z][a-z]|[A-Z]|[0-9]{3}/dg,
        /[A-Z]|[A-Z][a-z]|[0-9]{3}/dy,
        /[A-Z][\x80-\xff]|[A-Z]|[a-z][A-Z]/dg,
        /[^0-9]{2}|[\d]{2}|[a-z][0-9]/dy,
        /[a-b]|[c-d]|[e-f]|[g-h]|[i-j]|[k-l]|[m-n]|[o-z]{4}/dg,
    ]) {
        for (const text of [
            "Uu",
            "D3",
            "U",
            "Ab",
            "--Ab",
            "123",
            "tttt",
            "ttt",
            "Q",
            "UÉ",
            "x😀",
            "",
        ]) {
            for (const start of [0, 1, text.length + 1]) {
                vm.diagnostics.reset();
                const state = { lastIndex: start };
                re.lastIndex = start;
                const actual = vm.exec(
                    state,
                    text,
                    start,
                    re.sticky,
                    re.source,
                    re.flags,
                );
                assert.deepEqual(actual, re.exec(text));
                assert.equal(state.lastIndex, re.lastIndex);
                if (text === "Ab" || text === "tttt")
                    assert.equal(
                        vm.diagnostics.snapshot().counts.candidatePositions,
                        0,
                    );
            }
        }
    }
    for (const re of [
        /[a-z]|/,
        /[A-Z]{5}|[a-z]/,
        /[A-Z]?|[a-z]/,
        /[a-z]|[A-Z]/iu,
        /[A-Z]([a-z])|[A-Z]/,
        /[a-z](?=[0-9])|[A-Z]/,
        /[\s]|[A-Z]/,
    ]) {
        for (let i = 0; i < 5; i++)
            assert.deepEqual(
                vm.exec({ lastIndex: 0 }, "Aa0", 0, false, re.source, re.flags),
                re.exec("Aa0"),
            );
        assert.equal(vm.compile(re.source, re.flags).program.choices, null);
    }
    const source = `
const re=/[A-Z][a-z]|[A-Z]|[0-9]{3}/g;
for (const text of ["Aa","123","Q","Aa41Q","UÉÄZ",""]) {
  const seen=[];
  console.log(JSON.stringify(text.match(re)),text.replace(re,(m,i,s)=>{
    seen.push([m,i,s]);
    return "<"+m+">";
  }), JSON.stringify(seen), re.lastIndex);
}
`;
    const run = runOnHost(source, { gcStress: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, runOracle(source).stdout);
});
