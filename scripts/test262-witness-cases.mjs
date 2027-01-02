// Bounded semantic witnesses, deliberately outside the Test262 inventory/totals.
const grammar = [
    ["script-sloppy", "script", 'with ({x: 1}) { effects.push("x=" + x); }'],
    [
        "module-strict",
        "module",
        'with ({x: 1}) { effects.push("x=" + x); }',
        "SyntaxError",
    ],
    [
        "async-arrow",
        "script",
        "const f = async (x) => x; effects.push(typeof f);",
    ],
    [
        "async-call",
        "script",
        'function async(x) { effects.push("call=" + x); } async(1);',
    ],
    [
        "escaped-identifier",
        "script",
        'const \\u0061 = 1; effects.push("a=" + a);',
    ],
    ["escaped-keyword", "script", "var \\u0069f = 1;", "SyntaxError"],
    [
        "arrow-line",
        "script",
        'const f = (x) => x; effects.push("value=" + f(2));',
    ],
    ["arrow-line-break", "script", "const f = (x)\n=> x;", "SyntaxError"],
    [
        "cover-arrow",
        "script",
        'const f = ({x = 2}) => x; effects.push("value=" + f({}));',
    ],
    ["cover-expression", "script", "({x = 2});", "SyntaxError"],
    [
        "runtime-throw",
        "script",
        'effects.push("before"); throw new TypeError("witness");',
        "TypeError",
        "runtime",
    ],
];
export const witnessCases = [
    ...grammar.map(([id, mode, source, error, phase]) => ({
        id,
        mode,
        source,
        expectedPhase: phase || (error ? "parse" : "runtime"),
        expectedCompletion: error
            ? { kind: "throw", type: error }
            : { kind: "normal" },
    })),
    ...[
        [
            "getter-default-receiver",
            'const proto = {get x() { effects.push("get:" + this.tag); identity.push(this === base); return this; }}; const base = Object.create(proto); base.tag = "base"; identity.push(base.x === base);',
        ],
        [
            "getter-other-receiver",
            'const proto = {get x() { effects.push("get:" + this.tag); identity.push(this === receiver); return this; }}; const base = Object.create(proto); base.tag = "base"; const receiver = {tag: "other"}; identity.push(Reflect.get(base, "x", receiver) === receiver);',
        ],
        [
            "findLast-sparse",
            'const a = [1,,]; const value = a.findLast(function(v,i,o) { effects.push(i + ":" + String(v) + ":" + (i in o)); identity.push(o === a); return false; }); identity.push(value === undefined);',
        ],
        [
            "findLast-dense",
            'const a = [1,undefined]; const value = a.findLast(function(v,i,o) { effects.push(i + ":" + String(v) + ":" + (i in o)); identity.push(o === a); return false; }); identity.push(value === undefined);',
        ],
        [
            "regexp-indices",
            'const r = /(?<word>a)/dg; const m = r.exec("aa"); identity.push(m.indices[1] === m.indices.groups.word); m.indices[1][0] = 7; effects.push("named=" + m.indices.groups.word[0]); m.indices.groups.word[1] = 8; effects.push("numbered=" + m.indices[1][1]); const next = r.exec("aa"); identity.push(next.indices[1] !== m.indices[1]); effects.push("next=" + next.indices[1][0]);',
        ],
        [
            "regexp-no-indices",
            'const m = /(?<word>a)/.exec("a"); identity.push(m.indices === undefined); effects.push(m.groups.word);',
        ],
    ].map(([id, source]) => ({
        id,
        mode: "script",
        source,
        expectedPhase: "runtime",
        expectedCompletion: { kind: "normal" },
    })),
];

export function witnessSource(row) {
    // A parse control must diagnose the original bytes on both sides.
    if (row.expectedPhase === "parse")
        return { prelude: "", source: row.source };
    // A separate prelude keeps module and script bodies in their original mode.
    const prelude = `var effects = [], identity = [];\nfunction observe(completion) { console.log("NONA_WITNESS:" + JSON.stringify({completion: completion, effects: effects, identity: identity})); }\nprocess.setUncaughtExceptionCaptureCallback(function(e) { observe({kind:"throw",type:e.constructor.name}); process.exit(1); });\n`;
    return { prelude, source: row.source + '\nobserve({kind:"normal"});\n' };
}
