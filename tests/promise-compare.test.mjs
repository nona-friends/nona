import { test } from "node:test";
import assert from "node:assert/strict";
import { compareReports } from "../bench/promise-compare.mjs";

function fixture() {
    return ["before", "after", "after", "before"].map((source) => ({
        schema: 1,
        smoke: false,
        samples: 5,
        scale: 0.1,
        source,
        dirty: source === "before",
        machine: { cpu: "same" },
        lockHash: "lock",
        versions: { node: "26.9.0", commit: source },
        hosted: { run: "same" },
        results: ["original", "await-context"].map((name) => ({
            name,
            sourceHash: name,
            expected: 1,
            builds: [{ ok: true }, { ok: true }],
            diagnostics: { entries: { "event.promise.queue.dequeue": 1 } },
            runs: ["node", "nona"].flatMap((runtime) =>
                [-1, 0, 1, 2, 3, 4].map((sample) => ({
                    runtime,
                    sample,
                    rc: 0,
                    signal: null,
                    timedOut: false,
                    rss: 10,
                    values: {
                        check: 1,
                        promiseMs: source === "after" ? 8 : 10,
                        timeout10k: 1,
                    },
                })),
            ),
        })),
    }));
}

test("paired Promise comparison excludes warmup and reports context regressions", () => {
    const reports = fixture();
    reports[1].results[0].runs[6].values.promiseMs = 9999; // Nona warmup
    for (const i of [1, 2])
        for (const run of reports[i].results[1].runs) run.values.promiseMs = 12;
    const summary = compareReports(reports);
    assert.equal(summary.repeatableChainImprovement, true);
    assert.ok(Math.abs(summary.blocks[0].rows[1].changePercent + 20) < 1e-10);
    assert.ok(summary.blocks[1].rows[3].changePercent > 0);
});

test("comparison measures internal allocation and dispatch differences", () => {
    const reports = fixture();
    for (const i of [0, 3])
        Object.assign(reports[i].results[0].diagnostics.entries, {
            "event.promise.allocation.reactionTotal": 8,
            "event.promise.allocation.derivedReaction": 4,
            "event.promise.capability.record": 2,
            "event.promise.continuation.function": 3,
            "rt.promiseReactCore": 8,
        });
    for (const i of [1, 2])
        Object.assign(reports[i].results[0].diagnostics.entries, {
            "event.promise.allocation.reactionTotal": 5,
            "event.promise.allocation.derivedReaction": 4,
            "event.promise.continuation.function": 2,
            "event.promise.delivery.native": 1,
            "rt.promiseReactCore": 4,
        });
    const summary = compareReports(reports);
    for (const block of summary.blocks) {
        const counters = block.diagnostics[0].counters;
        assert.deepEqual(counters["event.promise.allocation.reactionTotal"], {
            before: 8,
            after: 5,
            difference: -3,
        });
        assert.equal(
            counters["event.promise.allocation.derivedReaction"].difference,
            0,
        );
        assert.deepEqual(counters["event.promise.capability.record"], {
            before: 2,
            after: 0,
            difference: -2,
        });
        assert.deepEqual(counters["event.promise.delivery.native"], {
            before: 0,
            after: 1,
            difference: 1,
        });
        assert.deepEqual(counters["rt.promiseReactCore"], {
            before: 8,
            after: 4,
            difference: -4,
        });
        assert.equal(
            counters["event.promise.continuation.function"].difference,
            -1,
        );
        assert.equal(counters["event.promise.queue.dequeue"].difference, 0);
    }
});

test("comparison rejects mismatched inputs, invalid counters, wrong output and missing samples or RSS", () => {
    for (const mutate of [
        (r) => {
            r[1].machine.cpu = "different";
        },
        (r) => {
            r[1].versions.node = "different";
        },
        (r) => {
            r[1].results[0].sourceHash = "different";
        },
        (r) => {
            r[1].results[0].diagnostics.entries["event.promise.queue.dequeue"] =
                -1;
        },
        (r) => {
            r[1].results[0].diagnostics.entries["rt.alloc"] = NaN;
        },
        (r) => {
            r[1].results[0].runs[1].values.check = 2;
        },
        (r) => {
            r[1].results[0].runs.pop();
        },
        (r) => {
            r[1].results[0].runs[1].rss = null;
        },
        (r) => {
            r[1].dirty = true;
        },
        (r) => {
            r[1].error = "interrupted";
        },
    ]) {
        const reports = fixture();
        mutate(reports);
        assert.throws(() => compareReports(reports));
    }
});

test("comparison requires improvement in both orderings and refuses a smoke claim", () => {
    const reports = fixture();
    for (const run of reports[2].results[0].runs) run.values.promiseMs = 11;
    assert.equal(compareReports(reports).repeatableChainImprovement, false);
    for (const report of reports) report.smoke = true;
    assert.equal(compareReports(reports).repeatableChainImprovement, null);
});
