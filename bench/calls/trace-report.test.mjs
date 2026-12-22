import assert from "node:assert/strict";
import { test } from "node:test";
import { compareTraces, traceMarkdown } from "./report-traces.mjs";

const receipt = () => ({
    complete: true,
    sourceCommit: "a".repeat(40),
    iterations: 30,
    machine: { cpu: "test" },
    versions: { node: "26.9.0" },
    qemu: "8.2.2",
    readerSha256: "b".repeat(64),
    cases: [
        "shared-1",
        "shared-5",
        "nested-1",
        "nested-2",
        "nested-3",
        "nested-5",
        "lookup-3",
        "preread-3",
        "getter-lookup",
        "getter-call",
        "direct-args-2-params-2",
        "indirect-args-2-params-2",
        "receiver-method-bound",
    ].map((id) => ({
        id,
        checksums: Object.fromEntries(
            ["input.js", "program", "symbols.json", "qemu.log"].map((name) => [
                name,
                "c".repeat(64),
            ]),
        ),
        counts: {
            executions: 100,
            lookups: [
                "js.main$callbench.lookup.scaled$1",
                "js.fn.0$callbench.lookup.area$2",
                "js.prelude$callbench.lookup.setup$3",
            ].map((id, index) => ({
                id,
                key: index === 0 ? "scaled" : "area",
                entries: index === 1 ? 0 : 30,
                methodEntries: 0,
                methodMisses: 0,
                methodBypasses: 0,
                slowLookups: 0,
            })),
            methods: [{ id: "js.main$4", entries: 30, fast: 29, fallback: 1 }],
            guards: [{ id: "js.main$5", entries: 30, hits: 20, misses: 10 }],
        },
    })),
});

test("trace report preserves distinct build-local lookup, eligibility and identity sites", () => {
    const before = receipt(),
        after = receipt();
    after.sourceCommit = "d".repeat(40);
    after.cases[0].counts.guards[0].id = "js.main$900";
    const report = compareTraces(before, after);
    assert.equal(report.before.cases[0].counts.lookups.length, 2);
    assert.equal(report.before.cases[0].counts.lookups[1].entries, 0);
    assert.equal(report.before.cases[0].counts.guards[0].id, "js.main$5");
    assert.equal(report.after.cases[0].counts.guards[0].id, "js.main$900");
    const markdown = traceMarkdown(report);
    assert.match(markdown, /Cache-fill misses.*Bypasses.*Slow lookups/);
    assert.match(markdown, /Eligibility site/);
    assert.match(markdown, /Code-identity site/);
    assert.doesNotMatch(markdown, /js.prelude/);
});

test("trace report rejects incomplete, missing, duplicated or mismatched evidence", () => {
    for (const change of [
        (r) => {
            r.complete = false;
        },
        (r) => {
            r.error = "trace failed";
        },
        (r) => {
            r.cases.pop();
        },
        (r) => {
            r.cases.push(r.cases[0]);
        },
        (r) => {
            r.iterations++;
        },
        (r) => {
            r.machine.cpu = "another";
        },
        (r) => {
            r.traceEnvironment = { CALL_TARGET: "other" };
        },
        (r) => {
            r.readerSha256 = "d".repeat(64);
        },
        (r) => {
            r.cases[0].checksums["input.js"] = "e".repeat(64);
        },
        (r) => {
            delete r.cases[0].checksums["qemu.log"];
        },
        (r) => {
            r.cases[0].counts.executions = 0;
        },
        (r) => {
            r.cases[0].counts.methods[0].fallback++;
        },
        (r) => {
            r.cases[0].counts.guards[0].misses--;
        },
        (r) => {
            r.cases[0].counts.lookups[0].methodMisses = -1;
        },
    ]) {
        const after = receipt();
        change(after);
        assert.throws(() => compareTraces(receipt(), after));
    }
});
