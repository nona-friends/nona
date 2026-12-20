import { test } from "node:test";
import assert from "node:assert/strict";
import { compileToIR } from "../src/compiler.js";
import { diagnoseScalarReplacement } from "../src/ir/scalar-replacement.js";
import { replaceScalars } from "../src/ir/scalar-replacement.js";
import type { FunctionIR } from "../src/ir/model.js";

test("scalar diagnostics and rewriting agree on a raw guarded record join", () => {
    const fn: FunctionIR = {
        id: "js.fn.test",
        name: "raw",
        parameterCount: 1,
        localCount: 1,
        slotCount: 7,
        maxArguments: 0,
        blocks: [
            {
                id: 0,
                operations: [
                    { kind: "constant", dest: 4, value: "x" },
                    {
                        kind: "isFunctionCode",
                        dest: 1,
                        callee: 0,
                        target: "helper",
                    },
                ],
                terminator: { kind: "branch", condition: 1, yes: 1, no: 2 },
            },
            {
                id: 1,
                operations: [
                    { kind: "constant", dest: 2, value: 42 },
                    {
                        kind: "newObject",
                        dest: 3,
                        array: false,
                        length: 0,
                        keys: ["x"],
                        literal: { keys: [4], values: [2], strict: false },
                    },
                    { kind: "copy", dest: 5, source: 3 },
                ],
                terminator: { kind: "jump", target: 3 },
            },
            {
                id: 2,
                operations: [
                    {
                        kind: "invoke",
                        dest: 5,
                        callee: 0,
                        direct: "helper",
                        arguments: [],
                    },
                ],
                terminator: { kind: "jump", target: 3 },
            },
            {
                id: 3,
                operations: [
                    {
                        kind: "property",
                        operation: "get",
                        dest: 6,
                        object: 5,
                        key: 4,
                        keyName: "x",
                    },
                ],
                terminator: { kind: "return", value: 6 },
            },
        ],
    };
    const snapshot = structuredClone(fn);
    assert.deepEqual(diagnoseScalarReplacement(fn)[0]!.rejections, []);
    const optimized = replaceScalars(fn);
    assert.equal(
        optimized.blocks
            .flatMap((b) => b.operations)
            .filter((op) => op.kind === "newObject").length,
        0,
    );
    assert.deepEqual(
        fn,
        snapshot,
        "analysis and rewriting leave input IR unchanged",
    );
});

function inspect(source: string, inline = true) {
    const ir = compileToIR(source, undefined, undefined, undefined, { inline });
    const before = structuredClone(ir);
    const sites = ir.functions.flatMap(diagnoseScalarReplacement);
    assert.deepEqual(ir, before, "diagnostics must not mutate IR");
    return { ir, sites };
}

test("scalar diagnostics classify surviving sites and preserve default compilation", () => {
    const cases = [
        [
            "mapped-arguments",
            "function f(x) { const o={x}; arguments[0]=2; return o.x; }",
        ],
        [
            "unknown-call",
            "function f(g) { const o = {x:1}; g(o); return o.x; }",
        ],
        ["capture", "function f() { const o = {x:1}; return () => o.x; }"],
        [
            "identity-observation",
            "function f(p) { const o = {x:1}; return o === p; }",
        ],
        [
            "missing-own-key",
            "function f() { const o = {x:1}; return o.missing; }",
        ],
        ["dynamic-key", "function f(k) { const o = {x:1}; return o[k]; }"],
        [
            "unsupported-literal-metadata",
            "function f() { const o = {get x(){return 1}}; return o.x; }",
        ],
        [
            "mutation-or-escape",
            "function f() { const o = {x:1}; const a=o; a.x=2; return o.x; }",
        ],
        [
            "conflicting-definition",
            "function f(c) { let o={x:1}; if(c)o={x:2}; return o.x; }",
        ],
        [
            "stale-loop-alias",
            "function f(n) { let keep,s=0; for(let i=0;i<n;i++){ const o={x:i}; if(i===0)keep=o; s+=keep.x; } return s; }",
        ],
        ["exceptional-path", "function f() { const o={x:1}; throw o; }"],
    ];
    for (const [cause, source] of cases) {
        const { sites } = inspect(source!);
        assert.ok(
            sites.some((s) => s.rejections.some((r) => r.cause === cause)),
            cause!,
        );
        for (const s of sites) {
            assert.equal(typeof s.function, "string");
            assert.ok(s.block >= 0 && s.operation >= 0);
        }
    }
    assert.equal(
        inspect("function f(x){const o={x};return o.x;}").sites.length,
        0,
    );
});

test("scalar diagnostics inspect the optimized caller after guarded scalar replacement", () => {
    const source = `function pair(x){return {x,y:x+1};}
function work(n){let s=0;for(let i=0;i<n;i++){const p=pair(i);s+=p.x+p.y;}return s;}
console.log(work(20));`;
    const disabled = inspect(source, false),
        enabled = inspect(source, true);
    assert.equal(disabled.sites.filter((s) => s.name === "work").length, 0);
    const caller = enabled.ir.functions.find((f) => f.name === "work")!;
    assert.equal(enabled.sites.filter((s) => s.name === "work").length, 0);
    const operations = caller.blocks.flatMap((b) => b.operations);
    assert.ok(operations.some((op) => op.kind === "isFunctionCode"));
    assert.ok(operations.some((op) => op.kind === "invoke"));
    assert.equal(
        replaceScalars(caller),
        caller,
        "the optimized caller has no remaining candidate",
    );
});

test("scalar diagnostics include handler flow without blanket rejection of try", () => {
    const { sites } = inspect(
        `function f(n){let keep,s=0;for(let i=0;i<n;i++){try{const o={x:i};if(i===0)keep=o;s+=keep.x;}catch(e){s++;}}return s;}`,
    );
    assert.ok(
        sites.some((s) =>
            s.rejections.some((r) => r.cause === "exceptional-path"),
        ),
    );
    assert.equal(
        inspect(
            "function f(x){try{const o={x};return o.x;}catch(e){return 0;}}",
        ).sites.length,
        0,
    );
});
