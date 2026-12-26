import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
    comparisonBase,
    cases,
    programSource,
    summarize,
    compare,
    validateDiagnostics,
} from "./lib/json-plans.mjs";

test("#732 checks out and verifies the base commit of this PR event", () => {
    const base = "a".repeat(40);
    const event = {
        pull_request: { base: { sha: base }, head: { sha: "b".repeat(40) } },
    };
    assert.equal(comparisonBase("pull_request", event), base);
    for (const sha of [
        undefined,
        null,
        42,
        "main",
        base.slice(1),
        base + "0",
        "x".repeat(40),
    ]) {
        assert.throws(
            () =>
                comparisonBase("pull_request", {
                    pull_request: { base: { sha } },
                }),
            /base SHA/,
        );
    }
    assert.throws(() => comparisonBase("pull_request", {}), /base SHA/);
    const manual = comparisonBase("workflow_dispatch");
    assert.equal(comparisonBase(), manual);
    const workflow = readFileSync(
        new URL("../.github/workflows/json-plans.yml", import.meta.url),
        "utf8",
    );
    assert.ok(
        workflow.includes(
            "BEFORE_SHA: ${{ github.event.pull_request.base.sha || '" +
                manual +
                "' }}",
        ),
    );
    assert.ok(workflow.includes("ref: ${{ env.BEFORE_SHA }}"));
});

test("#732 includes exact event sizes, boundary widths and unique streams", () => {
    assert.deepEqual(
        cases.filter((c) => c.name === "events").map((c) => c.count),
        [1000, 10000, 100000],
    );
    assert.deepEqual(
        cases.filter((c) => c.name === "width").map((c) => c.width),
        [63, 64, 65],
    );
    assert.equal(cases.filter((c) => c.name === "unique").length, 3);
});
test("#732 fixtures execute independently on Node", () => {
    for (const fixture of cases) {
        const source = programSource({
            encoding: "utf16",
            mode: "timing",
            node: true,
        });
        const run = spawnSync(
            process.execPath,
            ["--input-type=module", "-e", source],
            {
                encoding: "utf8",
                env: {
                    ...process.env,
                    JP_CASE: fixture.name,
                    JP_COUNT: fixture.name === "string" ? "10" : "3",
                    JP_WIDTH: String(fixture.width || 0),
                    JP_ITERATIONS: "1",
                },
                windowsHide: true,
            },
        );
        assert.equal(run.status, 0, run.stderr);
        assert.ok(JSON.parse(run.stdout).units > 0);
    }
});
test("#732 separates complete verification from timed serialization", () => {
    const timed = programSource({ encoding: "utf8", mode: "timing" });
    assert.ok(!timed.includes("output.bin"));
    assert.ok(!timed.includes("__nonaMemoryDiagnostic"));
    assert.ok(timed.indexOf("const elapsedMs") < timed.indexOf("console.log"));
    const verified = programSource({ encoding: "utf16", mode: "verify" });
    assert.ok(verified.includes("Buffer.from(output,'utf16le')"));
    assert.ok(!verified.includes("performance.now"));
});
test("#732 reports variation and flags regressions outside noise", () => {
    assert.equal(summarize([1, 2, 3, 4]).median, 2.5);
    assert.ok(compare([10, 10, 10], [8, 8, 8]).improvement);
    assert.ok(compare([10, 10, 10], [12, 12, 12]).investigate);
    assert.ok(!compare([10, 10, 10], [10.1, 10.1, 10.1]).investigate);
    assert.throws(() => summarize([]));
});

test("#732 rejects fake reuse, leaks, unaccounted native plans and growing retention", () => {
    const c = {
        jsonPlanCurrent: 0,
        jsonPlanRetainedCurrent: 0,
        builderCurrent: 0,
        jsonPlanRetainedPeak: 320,
        nativeAllocations: 2,
        jsonPlanBuilds: 1,
        jsonPlanHits: 11,
        jsonPlanMisses: 1,
        jsonPlanShapeWalks: 1,
        jsonPlanKeyQuotes: 6,
    };
    const row = {
        name: "events-12",
        encoding: "utf16",
        variant: "first",
        metrics: { counters: c },
    };
    assert.doesNotThrow(() => validateDiagnostics([row]));
    const boundary = {
        ...row,
        name: "width-3-64",
        metrics: { counters: { ...c, jsonPlanHits: 2, jsonPlanKeyQuotes: 64 } },
    };
    assert.doesNotThrow(() => validateDiagnostics([boundary]));
    assert.throws(() =>
        validateDiagnostics([{ ...boundary, name: "width-3-65" }]),
    );
    assert.doesNotThrow(() =>
        validateDiagnostics([
            {
                ...boundary,
                name: "width-3-65",
                metrics: {
                    counters: {
                        ...c,
                        jsonPlanBuilds: 0,
                        jsonPlanHits: 0,
                        jsonPlanKeyQuotes: 195,
                        jsonPlanShapeWalks: 3,
                    },
                },
            },
        ]),
    );
    for (const change of [
        { jsonPlanCurrent: 1 },
        { jsonPlanRetainedCurrent: 1 },
        { builderCurrent: 1 },
        { jsonPlanRetainedPeak: 65537 },
        { jsonPlanHits: 0 },
        { nativeAllocations: 0 },
    ])
        assert.throws(() =>
            validateDiagnostics([
                { ...row, metrics: { counters: { ...c, ...change } } },
            ]),
        );
    const unique = {
        ...row,
        name: "unique-1000",
        metrics: {
            counters: { ...c, jsonPlanBuilds: 4, nativeAllocations: 4 },
        },
    };
    assert.throws(() =>
        validateDiagnostics([
            unique,
            {
                ...unique,
                name: "unique-10000",
                metrics: {
                    counters: {
                        ...unique.metrics.counters,
                        jsonPlanRetainedPeak: 400,
                    },
                },
            },
        ]),
    );
});
