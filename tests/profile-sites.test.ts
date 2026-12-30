import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
    compileModuleToIR,
    compileToIR,
    loweringOptions,
    modulePath,
    nodeModuleHost,
} from "../src/compiler.js";
import { bind } from "../src/frontend/binder.js";
import { withBuiltinModules } from "../src/frontend/builtin-modules.js";
import { lowerDynamicFunctions } from "../src/frontend/dynamic-functions.js";
import { lowerLiteralEval } from "../src/frontend/eval-aot.js";
import { lex } from "../src/frontend/lexer.js";
import { resolveRelative } from "../src/frontend/modules.js";
import { generatedSource, parse } from "../src/frontend/parser.js";
import type { LowerOptions } from "../src/ir/lower.js";
import type { ModuleIR, ProfileSpan } from "../src/ir/model.js";
import type { ProfileMap } from "../src/ir/profile.js";
import type { Target } from "../src/target.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const slice =
    (source: string) =>
    ({ start, end }: ProfileSpan) =>
        source.slice(start, end);

// Compare the complete pre-instrumentation IR (including undefined, bigint,
// coverage names, representations and slot numbers). Strip only our fields.
function compare(build: (profile: boolean) => ModuleIR): ProfileMap {
    const plain = build(false);
    const ir = build(true);
    const map = ir.profile!;
    assert.ok(map);
    delete ir.profile;
    for (const fn of ir.functions) {
        delete fn.profileEntry;
        for (const block of fn.blocks) {
            delete block.profileLoop;
            delete block.terminator.profileEdges;
            delete block.profileCallbacks;
            if (block.terminator.kind === "branch")
                delete block.terminator.profileGuard;
            for (const op of block.operations)
                if ("profile" in op) delete op.profile;
        }
    }
    assert.deepEqual(ir, plain);
    assert.equal(map.version, 1);
    assert.deepEqual(
        map.sites.filter((s) => s.kind === "entry").map((s) => s.owner),
        plain.functions.map((_, i) => i),
    );
    for (const [i, site] of map.sites.entries()) {
        assert.equal(site.id, i);
        const block = plain.functions[site.owner]!.blocks.find(
            (b) => b.id === site.block,
        )!;
        assert.ok(block);
        if ("before" in site) assert.ok(site.before <= block.operations.length);
        if ("to" in site) {
            const t = block.terminator;
            assert.ok(
                (t.kind === "jump" && t.target === site.to) ||
                    (t.kind === "branch" &&
                        (t.yes === site.to || t.no === site.to)),
            );
        }
    }
    return map;
}
function profile(
    source: string,
    options: LowerOptions = {},
    target: Target = "linux-x64",
) {
    return compare((enabled) =>
        compileToIR(
            source,
            undefined,
            undefined,
            target,
            enabled
                ? { ...options, profile: true }
                : Object.keys(options).length
                  ? options
                  : undefined,
        ),
    );
}

function checkSpans(map: ProfileMap, sources: string[]) {
    assert.deepEqual(map.digests, sources.map(digest));
    return map.sites.map((site) => {
        for (const { script, start, end } of [site, ...site.inline]) {
            assert.ok(
                start >= 0 && start <= end && end <= sources[script]!.length,
                JSON.stringify(site),
            );
        }
        return slice(sources[site.script]!)(site);
    });
}

test("threaded typed loop guards retain their loop spans in the callee and both callers", () => {
    const loop = "for(;;){if(i<a.length){s+=a[i];i++}else break}";
    const calls = ["sum([1,2,3])", "sum(new Uint8Array([1,2,3]))"];
    const source =
        "function sum(a){let s=0,i=0;" +
        loop +
        "return s} console.log(" +
        calls.join(", ") +
        ")";
    const { sites } = profile(source);
    const guards = sites.filter(
        (site) => site.kind === "fallback" && slice(source)(site) === loop,
    );
    assert.deepEqual(
        guards.map((site) => site.inline.map(slice(source))),
        [[calls[0]], [calls[1]], []],
    );
});

test("only profiling indexes generated Function and eval spans", () => {
    const dynamic = "function anonymous(x\n) {\nreturn x\n}";
    const evaluated = "function g(){return 2}";
    const source = `Function("x","return x"); eval("${evaluated}")`;
    for (const enabled of [false, true, false]) {
        const program = lowerLiteralEval(
            lowerDynamicFunctions(parse(lex(source)), enabled),
            enabled,
        );
        const functions = bind(program).functions.map((f) => f.declaration);
        for (const [text, wrapper] of [
            [dynamic, `(${dynamic})`],
            [evaluated, `(function(){\n${evaluated}\n})`],
        ] as const) {
            const fn = functions.find((f) => f.sourceText === text);
            assert.ok(fn, text);
            assert.equal(
                generatedSource(fn.span),
                enabled ? wrapper : undefined,
            );
        }
    }
});

test("literal eval and Function retain the source of every site and inline frame", () => {
    for (const [source, generated] of [
        ['eval("g(1)")', "(function(){\ng(1)\n})"],
        [
            'Function("return g(1)")()',
            "(function anonymous(\n) {\nreturn g(1)\n})",
        ],
    ] as const) {
        const map = profile(source);
        const text = checkSpans(map, [source, generated]);
        assert.ok(
            map.sites.some(
                (s) =>
                    s.kind === "call" &&
                    s.script === 1 &&
                    text[s.id] === "g(1)",
            ),
        );
        if (source.startsWith("eval"))
            assert.ok(
                map.sites.some(
                    (s) =>
                        s.script === 1 &&
                        s.inline.some(
                            (frame) =>
                                frame.script === 0 &&
                                slice(source)(frame) === source,
                        ),
                ),
            );
    }
});

test("CommonJS factory header and wrapped body use separate sources", () => {
    const fileName = "private.cjs",
        source = "module.exports=g(1)";
    const target = "linux-x64";
    const map = compare((profile) =>
        compileToIR(source, fileName, undefined, target, {
            profile,
            profileReads: profile,
        }),
    );
    const host = nodeModuleHost(target, { fileName, source });
    const path = modulePath(fileName);
    const ordinary = host.program(path + "?commonjs")!;
    assert.equal(generatedSource(ordinary.span), undefined);
    const factory = host.program(path + "?commonjs", true)!;
    const header = generatedSource(factory.span)!;
    assert.match(header, /__nona_cjs_define/);
    const text = checkSpans(map, [
        "",
        host.mainSource(path),
        factory.source!,
        withBuiltinModules(host, target).read("nona:internal/commonjs")!,
        header,
    ]);
    assert.ok(map.sites.some((s) => s.script === 2 && text[s.id] === "g(1)"));
    assert.ok(
        map.sites.some((s) => s.script === 4 && text[s.id] === "new Map([])"),
    );
    assert.doesNotMatch(JSON.stringify(map), /private.cjs|__nona_cjs_define/);
});

test("a reused CommonJS host profiles generated code after an ordinary build", () => {
    const fileName = "generated.cjs";
    const source = 'module.exports=Function("return g(1)")()';
    const host = nodeModuleHost("linux-x64", { fileName, source });
    const map = compare((profile) =>
        compileToIR(source, fileName, host, "linux-x64", { profile }),
    );
    const generated = "(function anonymous(\n) {\nreturn g(1)\n})";
    const script = map.digests.indexOf(digest(generated));
    assert.ok(
        map.sites.some(
            (s) =>
                s.script === script &&
                s.kind === "call" &&
                slice(generated)(s) === "g(1)",
        ),
    );
});

test("rotated inline loops keep their spans and caller frames with merged or shared tests", () => {
    for (const loop of [
        "while(n)n--;",
        "while(n){if(g()){n--;continue} n--;}",
        "for(;;){if(n)n--;else break;}",
        "for(;;){if(n){if(g()){n--;continue} n--;}else break;}",
    ]) {
        const source = "function f(n){" + loop + "} f(4); f(5);";
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge" && s.owner === 0,
        );
        assert.deepEqual(edges.map(slice(source)), [loop, loop]);
        assert.deepEqual(
            edges.map((s) => s.inline.map(slice(source))),
            [["f(4)"], ["f(5)"]],
        );
    }
});

test("every rotated short-circuit backedge keeps the loop span and inline caller", () => {
    for (const [condition, call, count] of [
        ["n||m", "f(3,4)", 2],
        ["n||m", "f(0,4)", 1],
        ["n&&m", "f(3,4)", 1],
    ] as const) {
        const loop = "while(" + condition + "){n>>=1;m>>=1}";
        const source = "function f(n,m){" + loop + "} " + call;
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge" && s.owner === 0,
        );
        assert.equal(edges.length, count);
        for (const edge of edges) {
            assert.equal(slice(source)(edge), loop);
            assert.deepEqual(edge.inline.map(slice(source)), [call]);
        }
    }
});

test("array and argument spread loops retain each element and inline caller", () => {
    for (const body of ["[...a, ...b]", "g(...a, ...b)"]) {
        const source = "function f(a,b){return " + body + "} f(x,y); f(y,x);";
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge",
        );
        assert.deepEqual(
            edges.map((s) => [
                slice(source)(s),
                ...s.inline.map(slice(source)),
            ]),
            [
                ["...a", "f(x,y)"],
                ["...b", "f(x,y)"],
                ["...a", "f(y,x)"],
                ["...b", "f(y,x)"],
                ["...a"],
                ["...b"],
            ],
        );
    }
});

test("destructuring rest loops identify their binding or assignment target", () => {
    for (const source of [
        "const [head, ...tail]=xs;",
        "let tail; [...tail]=xs;",
        "function f([...tail]){return tail}",
    ]) {
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge",
        );
        assert.deepEqual(edges.map(slice(source)), ["tail"]);
        assert.equal(edges[0]!.start, source.indexOf("...tail") + 3);
    }
});

test("a rotated outer loop keeps its origin when it returns to an inner loop", () => {
    for (const inner of ["while(g())h();", "while(n)n--;"]) {
        const outer = "while(n){" + inner + "n--;}";
        const source = "function f(n){" + outer + "} f(4);";
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge" && s.owner === 0,
        );
        assert.deepEqual(edges.map(slice(source)), [inner, outer]);
    }
});

test("threading nested headers keeps the loop of each transferred edge", () => {
    const inner = "while(n<0)n++;";
    const outer = "do {" + inner + " n--}while(n>0);";
    for (const source of [
        "let n=3; " + outer,
        "function f(n){" + outer + "} f(3);",
    ]) {
        const map = profile(source);
        const texts = checkSpans(map, [source]);
        const edges = map.sites.filter((s) => s.kind === "backedge");
        for (const owner of source.startsWith("let") ? [0] : [0, 1]) {
            const pair = edges.filter((s) => s.owner === owner);
            assert.deepEqual(
                pair.map((s) => texts[s.id]),
                [inner, outer],
            );
            assert.equal(new Set(pair.map((s) => "to" in s && s.to)).size, 1);
            if (owner === 0 && source.startsWith("function"))
                assert.deepEqual(
                    pair.map((s) => slice(source)(s.inline[0]!)),
                    ["f(3)", "f(3)"],
                );
        }
    }
});

test("rotating either arm of a shared test preserves the two loop origins", () => {
    // The for header disappears. The while test keeps its inner marker
    // even when the outer latch also returns to it.
    for (const inner of ["for(;;){if(n)n--;else break;}", "while(n)n--;"]) {
        const outer = "do{" + inner + "n=m--;}while(m);";
        for (const call of ["f(0,3)", "f(1,3)"]) {
            const source = "function f(n,m){" + outer + "} " + call + ";";
            const edges = profile(source)
                .sites.filter((s) => s.kind === "backedge")
                .sort((a, b) => a.start - b.start);
            for (const owner of [0, 1]) {
                const pair = edges.filter((s) => s.owner === owner);
                assert.deepEqual(pair.map(slice(source)), [outer, inner]);
                assert.equal(new Set(pair.map((s) => s.block)).size, 2);
                // The callee shares a header. Inlining rotates one latch
                // onto the test itself, leaving the other pointing to it.
                assert.equal(
                    new Set(pair.map((s) => "to" in s && s.to)).size,
                    owner === 0 ? 2 : 1,
                );
                for (const edge of pair)
                    assert.deepEqual(
                        edge.inline.map((f) => [slice(source)(f), f.target]),
                        owner === 0 ? [[call, 1]] : [],
                    );
            }
        }
    }
});

test("a threaded self-loop and the remaining shared test keep distinct origins", () => {
    const call = "f(3,1)";
    for (const [inner, outerContinue] of [
        ["while(n){if(--n)continue outer;n=m--;}", true],
        ["while(n){if(--n)continue;n=m--;continue outer;}", false],
        // Both latches bypass the first test. Only the assignment reaches
        // the right operand, and the inner for header is already gone.
        [
            "for(;;){if(n||(n=m--)){if(--n)continue outer;n=0;}else break;}",
            true,
        ],
    ] as const) {
        const outer = "for(;;){" + inner + "break;}";
        const source = "function f(n,m){outer:" + outer + "} " + call + ";";
        const edges = profile(source).sites.filter(
            (s) => s.kind === "backedge",
        );
        for (const owner of [0, 1]) {
            const pair = edges
                .filter((s) => s.owner === owner)
                .sort((a, b) => a.start - b.start);
            assert.deepEqual(pair.map(slice(source)), [outer, inner]);
            assert.notEqual(pair[0]!.block, pair[1]!.block);
            assert.equal(new Set(pair.map((s) => "to" in s && s.to)).size, 1);
            // Only the inline copy enters at --n. Its truthy arm returns
            // directly to --n, and the assignment still goes via a test.
            assert.deepEqual(
                pair.map((s) => "to" in s && s.block === s.to),
                owner === 0 ? [outerContinue, !outerContinue] : [false, false],
            );
            for (const edge of pair)
                assert.deepEqual(
                    edge.inline.map((f) => [slice(source)(f), f.target]),
                    owner === 0 ? [[call, 1]] : [],
                );
        }
    }
});

test("a shared backedge keeps each inline caller after both loop headers disappear", () => {
    const outer = `for (;;) {
        for (;;) {
            if (n) {
                if (n & 1) {
                    n--;
                    continue outer;
                }
                n--;
            } else break;
        }
        break;
    }`;
    const source = `function f(n) {
    outer: ${outer}
}
f(3);
f(4);`;
    const map = profile(source);
    const text = checkSpans(map, [source]);
    const edges = map.sites.filter(
        (s) => s.kind === "backedge" && s.owner === 0,
    );
    assert.deepEqual(
        edges.map((s) => [
            text[s.id],
            s.inline.map((f) => [slice(source)(f), f.target]),
        ]),
        [
            [outer, [["f(3)", 1]]],
            [outer, [["f(4)", 1]]],
        ],
    );
});

test("threading both continues onto one edge keeps the enclosing loop in either branch order", () => {
    for (const branch of [
        "if ((n & 1) === 0) continue outer; else continue;",
        "if (n & 1) continue; else continue outer;",
    ]) {
        const outer = `for (;;) {
            for (;;) {
                if (n) {
                    n--;
                    ${branch}
                } else break;
            }
            break;
        }`;
        const source = `function f(n) { outer: ${outer} } f(3); f(4);`;
        const map = profile(source);
        const text = checkSpans(map, [source]);
        const edges = map.sites.filter((s) => s.kind === "backedge");
        // The arms already share one edge in the callee, before inlining
        // rotates the test separately for each caller.
        assert.deepEqual(
            edges.map((s) => [
                s.owner,
                text[s.id],
                s.inline.map((f) => [slice(source)(f), f.target]),
            ]),
            [
                [0, outer, [["f(3)", 1]]],
                [0, outer, [["f(4)", 1]]],
                [1, outer, []],
            ],
            branch,
        );
    }
});

test("two inline sites keep UTF-16 call spans, inner origins and a shared target", () => {
    const source =
        "/*🚀*/ function run(g){return g(1)} run(first); run(second);";
    const { sites } = profile(source);
    const calls = sites.filter((s) => s.kind === "call" && s.owner === 0);
    const clones = calls.filter((s) => s.inline.length);
    assert.deepEqual(clones.map(slice(source)), ["g(1)", "g(1)"]);
    assert.deepEqual(
        clones.map((s) => slice(source)(s.inline[0]!)),
        ["run(first)", "run(second)"],
    );
    assert.deepEqual(
        clones.map((s) => s.inline[0]!.target),
        [1, 1],
    );
    assert.deepEqual(
        calls
            .filter((s) => !s.inline.length)
            .map((s) => s.kind === "call" && s.expected),
        [1, 1],
    );
    assert.equal(sites.filter((s) => s.kind === "inline").length, 2);
    assert.equal(sites.filter((s) => s.kind === "fallback").length, 2);
    assert.deepEqual(
        sites
            .filter((s) => s.owner === 1 && s.kind === "call")
            .map((s) => s.inline),
        [[]],
    );
});

test("provenance does not consume the caller growth budget", () => {
    const calls = Array.from({ length: 100 }, () => "f(globalThis.n)").join(
        ",",
    );
    const { sites } = profile(
        "function f(x){return x*x+x*3-x/2+1} consume(" + calls + ")",
    );
    const hits = sites.filter((s) => s.kind === "inline");
    assert.ok(hits.length > 0 && hits.length < 100);
    assert.equal(
        sites.filter((s) => s.kind === "call" && s.expected === 1).length,
        100,
    );
});

test("module digests and inline chains exclude host paths, names and text", () => {
    const source = "import {secret} from './hidden.js'; secret(callback);";
    const dependency = "export function secret(f){return f('sensitive');}";
    function build(dir: string, body: string) {
        const file = dir + "/entry.js";
        return compare((profile) =>
            compileModuleToIR(
                source,
                file,
                {
                    resolve: resolveRelative,
                    read: (p) =>
                        p === modulePath(dir + "/hidden.js") ? body : undefined,
                },
                "",
                "linux-x64",
                { inline: true, profile },
            ),
        );
    }
    const map = build("private_directory", dependency);
    assert.deepEqual(map.digests, ["", source, dependency].map(digest));
    assert.doesNotMatch(
        JSON.stringify(map),
        /secret|hidden|callback|sensitive|private_directory|entry\.js|[\\/]/,
    );
    assert.deepEqual(map, build("relocated", dependency));
    assert.notEqual(
        map.buildId,
        build("relocated", dependency.replace("sensitive", "different"))
            .buildId,
    );
    const clone = map.sites.find((s) => s.kind === "call" && s.inline.length)!;
    assert.equal(clone.script, 2);
    assert.equal(slice(dependency)(clone), "f('sensitive')");
    assert.equal(clone.inline[0]!.script, 1);
    assert.equal(slice(source)(clone.inline[0]!), "secret(callback)");
    for (const s of map.sites)
        assert.ok(s.end <= ["", source, dependency][s.script]!.length);
});

test("each guarded method candidate has one success and only the final miss falls back", () => {
    const source =
        "'use strict';const a={privateKey(x){return x()}},b={privateKey(x){return x(1)}};function run(o,g){return 1+o.privateKey(g)}";
    const map = profile(source);
    const hits = map.sites.filter((s) => s.kind === "inline");
    assert.deepEqual(hits.map(slice(source)), [
        "o.privateKey(g)",
        "o.privateKey(g)",
    ]);
    assert.equal(new Set(hits.map((s) => s.target)).size, 2);
    assert.deepEqual(
        map.sites
            .filter((s) => s.inline.length)
            .map((s) => s.inline[0]!.target),
        hits.map((s) => s.target),
    );
    const misses = map.sites.filter((s) => s.kind === "fallback");
    assert.equal(misses.length, 1);
    const miss = misses[0]!;
    assert.ok(
        miss.kind === "fallback" &&
            map.sites.some(
                (s) =>
                    s.kind === "call" &&
                    s.block === miss.to &&
                    s.owner === miss.owner &&
                    s.start === miss.start &&
                    !s.inline.length,
            ),
    );
    assert.doesNotMatch(JSON.stringify(map), /privateKey/);
});

const chain = "a.map(x=>x*2).filter(x=>x%3===0).reduce((s,x)=>s+x,0)";
const pipeline = "function pipeline(a){return " + chain + "}";
test("pipeline planning observes the fused loop, callback positions and original slow calls", () => {
    const { sites } = profile(pipeline);
    const callbacks = sites.filter((s) => s.kind === "inline");
    assert.equal(callbacks.length, 3);
    assert.ok(callbacks.every((s) => "before" in s));
    assert.deepEqual(
        callbacks.map(slice(pipeline)),
        sites.filter((s) => s.kind === "call").map(slice(pipeline)),
    );
    assert.deepEqual(
        sites.filter((s) => s.kind === "backedge").map(slice(pipeline)),
        [chain],
    );
    assert.deepEqual(
        sites.filter((s) => s.kind === "fallback").map(slice(pipeline)),
        [chain],
    );
    const disabled = profile(pipeline, { arrayPipelines: false });
    assert.ok(
        disabled.sites.every((s) => s.kind === "call" || s.kind === "entry"),
    );
});

test("versioned loops have distinct backedges and one generic entry", () => {
    const loop = "for(let i=0;i<a.length;i++){s+=a[i]}";
    const source = "function sum(a){let s=0;" + loop + "return s}";
    const { sites } = profile(source);
    const edges = sites.filter((s) => s.kind === "backedge");
    assert.deepEqual(edges.map(slice(source)), [loop, loop]);
    assert.equal(new Set(edges.map((s) => "to" in s && s.to)).size, 2);
    assert.deepEqual(
        sites.filter((s) => s.kind === "fallback").map(slice(source)),
        [loop],
    );
});

test("only surviving dominance backedges count, including multiple latches and threaded headers", () => {
    const loop = "while(n--){if(n)continue;g()}";
    const source = "function f(n){" + loop + " while(false){h()} }";
    const { sites } = profile(source);
    assert.deepEqual(
        sites.filter((s) => s.kind === "backedge").map(slice(source)),
        [loop, loop],
    );
    assert.deepEqual(
        sites.filter((s) => s.kind === "call").map(slice(source)),
        ["g()"],
    );
    for (const body of ["for(;;){g()}", "for(;;);", "do{g()}while(n--);"]) {
        const text = "function f(n){" + body + "} f(1)";
        const edges = profile(text).sites.filter((s) => s.kind === "backedge");
        assert.deepEqual(edges.map(slice(text)), [body, body]);
        assert.equal(
            slice(text)(edges.find((s) => s.owner === 0)!.inline[0]!),
            "f(1)",
        );
    }
});

test("scalar replacement retains the call miss and deferred property fallbacks", () => {
    const source =
        "function pair(n){return {x:n,y:n+1}}function run(n){const a=pair(n);return a.x+a.y} run(1)";
    const { sites } = profile(source);
    assert.deepEqual(
        sites.filter((s) => s.kind === "fallback").map(slice(source)),
        ["pair(n)", "a.x", "a.y"],
    );
});

test("optional chains, spread, tagged templates and nested fallback calls retain their own spans", () => {
    const source =
        "fn?.()?.(); new C(...args); tag`abc`; response.end(JSON.stringify(data));";
    const { sites } = profile(source);
    assert.deepEqual(
        sites.filter((s) => s.kind === "backedge").map(slice(source)),
        ["...args"],
    );
    assert.deepEqual(
        sites.filter((s) => s.kind === "call").map(slice(source)),
        [
            "fn?.()",
            "fn?.()?.()",
            "new C(...args)",
            "tag`abc`",
            "JSON.stringify(data)",
            "response.end(JSON.stringify(data))",
        ],
    );
});

test("method reads and calls keep distinct spans in the original and inlined body", () => {
    const source = "function run(x){return x.f(123)} run(value)";
    const { sites } = profile(source, { profileReads: true });
    const origins = (kind: "read" | "call") =>
        sites
            .filter(
                (s) => s.kind === kind && (s.owner === 1 || s.inline.length),
            )
            .map((s) => [slice(source)(s), ...s.inline.map(slice(source))]);
    assert.deepEqual(origins("read"), [["x.f", "run(value)"], ["x.f"]]);
    assert.deepEqual(origins("call"), [
        ["x.f(123)", "run(value)"],
        ["x.f(123)"],
    ]);
});

test("materialized member reads retain their spans and cache eligibility", () => {
    const fixtures: {
        expression: string;
        member: string;
        calls: string[];
        copies?: number;
        inline?: boolean;
    }[] = [
        { expression: "(x.f)?.(123)", member: "x.f", calls: ["(x.f)?.(123)"] },
        {
            expression: "x.f`abc`",
            member: "x.f",
            calls: ["x.f`abc`"],
            inline: false,
        },
        { expression: "x.n++", member: "x.n", calls: [], copies: 2 },
        { expression: "--x.n", member: "x.n", calls: [], copies: 2 },
        ...["+=", "&&=", "||=", "??="].map((operator) => ({
            expression: `x["n"]${operator}rhs()`,
            member: 'x["n"]',
            calls: ["rhs()"],
            copies: 2,
        })),
    ];
    for (const {
        expression,
        member,
        calls,
        copies = 1,
        inline = true,
    } of fixtures) {
        const source = `/*🚀*/ function run(x){return ${expression}} run(first); run(second);`;
        const map = profile(source, { profileReads: true });
        checkSpans(map, [source]);
        const origins = (kind: "read" | "call") =>
            map.sites
                .filter(
                    (s) =>
                        s.kind === kind && (s.owner === 1 || s.inline.length),
                )
                .map((s) => [slice(source)(s), ...s.inline.map(slice(source))]);
        const expected = (members: string[]) =>
            (inline ? [["run(first)"], ["run(second)"], []] : [[]]).flatMap(
                (frames) => members.map((member) => [member, ...frames]),
            );
        // Read-modify-write has a separate read on the nullish error path.
        assert.deepEqual(
            origins("read"),
            expected(Array.from({ length: copies }, () => member)),
            expression,
        );
        assert.deepEqual(origins("call"), expected(calls), expression);
    }
});

test("flattened optional links retain member provenance without gaining cache sites", () => {
    const expression = "x?.a.f?.(123)";
    const source = `/*🚀*/ function run(x){return ${expression}} run(first); run(second);`;
    const map = compare((profile) => {
        const ir = compileToIR(source, undefined, undefined, "linux-x64", {
            profile,
            profileReads: true,
        });
        if (profile) {
            const reads = ir.functions.flatMap((fn) =>
                fn.blocks.flatMap((block) =>
                    block.operations.flatMap((op) => {
                        if (op.kind !== "property" || op.operation !== "get")
                            return [];
                        assert.equal(op.keyName, undefined);
                        assert.ok(op.profile);
                        return [
                            [
                                slice(source)(op.profile),
                                ...op.profile.inline.map(slice(source)),
                            ],
                        ];
                    }),
                ),
            );
            assert.deepEqual(reads, [
                ["x?.a", "run(first)"],
                ["x?.a.f", "run(first)"],
                ["x?.a", "run(second)"],
                ["x?.a.f", "run(second)"],
                ["x?.a"],
                ["x?.a.f"],
            ]);
        }
        return ir;
    });
    checkSpans(map, [source]);
    assert.deepEqual(
        map.sites.filter((s) => s.kind === "read"),
        [],
    );
    assert.deepEqual(
        map.sites
            .filter(
                (s) => s.kind === "call" && (s.owner === 1 || s.inline.length),
            )
            .map((s) => [slice(source)(s), ...s.inline.map(slice(source))]),
        [[expression, "run(first)"], [expression, "run(second)"], [expression]],
    );
});

test("endJson cache reads retain the spans of the individual members", () => {
    const source = "response.end(JSON.stringify(data))";
    assert.deepEqual(
        profile(source, { profileReads: true })
            .sites.filter((s) => s.kind === "read")
            .map(slice(source)),
        ["response.end", "JSON.stringify"],
    );
});

test("build IDs are reproducible and include effective options even when layout is unchanged", () => {
    const source = "unknown(123n)";
    const map = profile(source);
    assert.match(map.buildId, /^[0-9a-f]{64}$/);
    assert.deepEqual(
        map,
        profile(source, { inline: true, arrayPipelines: true }),
    );
    for (const other of [
        profile(source, { inline: false }),
        profile(source, { arrayPipelines: false }),
        profile(source, {}, "win32-x64"),
        profile("unknown(456n)"),
    ]) {
        assert.deepEqual(map.sites, other.sites);
        assert.notEqual(map.buildId, other.buildId);
    }
});

test("partial IR options keep inlining enabled when only array pipelines are disabled", () => {
    const source = "function f(x){return x+1} f(4);";
    for (const build of [
        (options: LowerOptions) =>
            compileToIR(source, undefined, undefined, "linux-x64", options),
        (options: LowerOptions) =>
            compileModuleToIR(
                source,
                "entry.mjs",
                undefined,
                "",
                "linux-x64",
                options,
            ),
    ]) {
        const inlineCalls = (options: LowerOptions) =>
            compare((enabled) =>
                build(enabled ? { ...options, profile: true } : options),
            )
                .sites.filter((s) => s.kind === "inline")
                .map(slice(source));
        assert.deepEqual(inlineCalls({ arrayPipelines: false }), ["f(4)"]);
        assert.deepEqual(
            inlineCalls({ arrayPipelines: false, inline: false }),
            [],
        );
    }
});

test("coverage, call statistics and explicit switches retain their lowering policy", () => {
    const source = pipeline + " function f(){return 1} f();";
    const saved = [
        process.env.NONA_NO_INLINE,
        process.env.NONA_NO_ARRAY_PIPELINES,
    ];
    try {
        delete process.env.NONA_NO_INLINE;
        delete process.env.NONA_NO_ARRAY_PIPELINES;
        for (const mode of [
            { callStats: true },
            { coverage: { directory: "dir", url: "file:///test" } },
        ]) {
            const options = loweringOptions(mode);
            assert.deepEqual(options, { inline: false, arrayPipelines: false });
            const { sites } = profile(source, options);
            assert.ok(
                sites.every((s) => s.kind === "entry" || s.kind === "call"),
            );
        }
        process.env.NONA_NO_INLINE = "1";
        assert.deepEqual(loweringOptions({}), {
            inline: false,
            arrayPipelines: true,
        });
        assert.equal(
            profile(source, loweringOptions({})).sites.filter(
                (s) => s.kind === "inline",
            ).length,
            3,
        );
        delete process.env.NONA_NO_INLINE;
        process.env.NONA_NO_ARRAY_PIPELINES = "1";
        assert.deepEqual(loweringOptions({}), {
            inline: true,
            arrayPipelines: false,
        });
        assert.equal(
            profile(source, loweringOptions({})).sites.filter(
                (s) => s.kind === "inline",
            ).length,
            1,
        );
    } finally {
        for (const [i, key] of [
            "NONA_NO_INLINE",
            "NONA_NO_ARRAY_PIPELINES",
        ].entries())
            if (saved[i] === undefined) delete process.env[key];
            else process.env[key] = saved[i];
    }
});
