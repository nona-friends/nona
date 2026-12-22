import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const archive = JSON.parse(
    readFileSync("docs/measurements/issue-715-windows.json", "utf8"),
);
const sourceCommit = "a".repeat(40);
// Test fixtures only: the retained measurements themselves remain unchanged.
function fixture() {
    const reports = structuredClone(archive);
    for (const report of Object.values(reports)) {
        report.sourceCommit = sourceCommit;
        report.dirty = false;
        report.runnerEnvironment = "github-hosted";
        report.workflowRun = "1234";
        report.workflowAttempt = "1";
        for (const row of report.runs) {
            row.executableSha256 = "c".repeat(64);
            row.workloadSha256 = "d".repeat(64);
        }
    }
    reports.richards.richardsRevision =
        "https://github.com/smarr/are-we-fast-yet 74306fec151070fd07157cefeacf19e7e0bcdc89";
    reports.richards.pairs = reports.timing.pairs.map(({ pair, strategy }) => ({
        pair,
        strategy,
        cases: structuredClone(
            reports.richards.runs.find((row) => row.strategy === strategy)
                .cases,
        ),
    }));
    return reports;
}
async function verify(reports) {
    const { verifyOwnReadCacheReports } =
        await import("../scripts/verify-own-read-cache.mjs");
    return verifyOwnReadCacheReports(reports, {
        sourceCommit,
        platform: "win32",
    });
}

test("own-read evidence summarizes complete timing, diagnostic and Richards matrices", async () => {
    const summary = await verify(fixture());
    assert.equal(summary.sourceCommit, sourceCommit);
    assert.equal(summary.isolatedThreeShapeLookups.fixed2, 1200000);
    assert.equal(summary.isolatedThreeShapeLookups.adaptive, 5);
    assert.ok(summary.pairedTimeRatio.threeShapes < 1);
    assert.ok(summary.richardsTimeRatio > 1);
});

test("own-read evidence rejects missing history returns, isolated cases, strategies and pairs", async () => {
    const edits = [
        (r) => r.timing.runs[0].cases.pop(),
        (r) => r.diagnostics.runs.splice(1, 1),
        (r) =>
            (r.richards.runs = r.richards.runs.filter((x) => x.strategy !== 8)),
        (r) => r.timing.pairs.pop(),
        (r) => (r.timing.pairs[1] = structuredClone(r.timing.pairs[0])),
        (r) => r.richards.pairs.pop(),
    ];
    for (const edit of edits) {
        const reports = fixture();
        edit(reports);
        await assert.rejects(verify(reports), { name: "AssertionError" });
    }
});

test("own-read evidence rejects bad checksums, invalid samples and Richards failures", async () => {
    const edits = [
        (r) => (r.timing.runs[0].cases[0].sum = 7),
        (r) => (r.timing.pairs[0].cases[0].sum = 7),
        (r) => (r.timing.runs[0].cases[0].times[0] = NaN),
        (r) => (r.timing.runs[0].cases[0].times = [1]),
        (r) => (r.richards.runs[0].cases[0].check = false),
        (r) => (r.richards.pairs[0].cases[0].check = false),
        (r) => (r.diagnostics.runs[0].executableBytes = 0),
    ];
    for (const edit of edits) {
        const reports = fixture();
        edit(reports);
        await assert.rejects(verify(reports), { name: "AssertionError" });
    }
});

test("own-read evidence rejects mismatched source, target, mode and dirty trees", async () => {
    const edits = [
        (r) => (r.timing.sourceCommit = "b".repeat(40)),
        (r) => (r.diagnostics.compilerSourceSha256 = "b".repeat(64)),
        (r) => (r.richards.benchmarkDriverSha256 = "b".repeat(64)),
        (r) => (r.timing.platform = "linux"),
        (r) => (r.timing.target = "linux-x64"),
        (r) => (r.timing.dirty = true),
        (r) => (r.timing.diagnostics = true),
    ];
    for (const edit of edits) {
        const reports = fixture();
        edit(reports);
        await assert.rejects(verify(reports), { name: "AssertionError" });
    }
});

test("own-read evidence requires attributed capacity diagnostics without epoch invalidation", async () => {
    const edits = [
        (r) => (r.diagnostics.runs[0].counters = []),
        (r) => {
            const row = r.diagnostics.runs.find(
                (x) =>
                    x.strategy === "adaptive" &&
                    x.sequence.length === 1 &&
                    x.sequence[0] === 3,
            );
            row.counters = row.counters.filter(
                (line) => !line.endsWith(" shapeLookup"),
            );
        },
        (r) => {
            const row = r.diagnostics.runs.find(
                (x) =>
                    x.strategy === "adaptive" &&
                    x.sequence.length === 1 &&
                    x.sequence[0] === 3,
            );
            row.counters.push("1 ic cache-test key=value epochChanges");
        },
    ];
    for (const edit of edits) {
        const reports = fixture();
        edit(reports);
        await assert.rejects(verify(reports), { name: "AssertionError" });
    }
});

test("own-read evidence requires image/workload hashes, pinned Richards source and hosted run identity", async () => {
    const edits = [
        (r) => delete r.timing.runs[0].executableSha256,
        (r) => (r.timing.runs[0].workloadSha256 = "invalid"),
        (r) => delete r.richards.richardsRevision,
        (r) => (r.diagnostics.runnerEnvironment = "local"),
        (r) => (r.richards.workflowRun = "5678"),
        (r) => (r.timing.workflowAttempt = "0"),
    ];
    for (const edit of edits) {
        const reports = fixture();
        edit(reports);
        await assert.rejects(verify(reports), { name: "AssertionError" });
    }
});
