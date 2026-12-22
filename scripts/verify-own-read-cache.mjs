// Validate retained #715 measurements before drawing any performance conclusion.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const strategies = [2, 4, 8, "adaptive"];
const history = [1, 2, 3, 4, 5, 8, 2, 1];
const sequences = [history, ...[1, 2, 3, 4, 5, 8].map((n) => [n])];
function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return (
        (sorted[Math.floor((sorted.length - 1) / 2)] +
            sorted[Math.floor(sorted.length / 2)]) /
        2
    );
}
function cases(rows, sequence, samples, richards) {
    assert.equal(rows.length, sequence.length, "Missing measurement phases");
    for (const [index, row] of rows.entries()) {
        if (richards) assert.equal(row.check, true, "Richards checksum failed");
        else {
            assert.equal(row.shapes, sequence[index], "Wrong shape history");
            assert.equal(row.sum, 8400000, "Wrong read checksum");
        }
        assert.equal(row.times.length, samples, "Missing timing samples");
        assert.ok(
            row.times.every((n) => Number.isFinite(n) && n > 0),
            "Invalid timing sample",
        );
    }
}
function count(row, event) {
    return row.counters.reduce((sum, line) => {
        if (!line.endsWith(" " + event)) return sum;
        const value = Number(line.trim().split(/\s+/)[0]);
        assert.ok(
            Number.isSafeInteger(value) && value >= 0,
            "Invalid diagnostic counter",
        );
        return sum + value;
    }, 0);
}

export function verifyOwnReadCacheReports(reports, { sourceCommit, platform }) {
    assert.match(sourceCommit, /^[a-f0-9]{40}$/, "Missing source commit");
    assert.ok(platform === "linux" || platform === "win32", "Unsupported host");
    const { timing, diagnostics, richards } = reports;
    assert.ok(timing && diagnostics && richards, "Missing measurement report");
    for (const [name, report] of Object.entries({
        timing,
        diagnostics,
        richards,
    })) {
        assert.equal(
            report.sourceCommit,
            sourceCommit,
            "Wrong measured source",
        );
        assert.equal(report.platform, platform, "Wrong execution host");
        assert.equal(report.target, `${platform}-x64`, "Wrong native target");
        assert.equal(report.dirty, false, "Measured source must be clean");
        assert.equal(
            report.runnerEnvironment,
            "github-hosted",
            "Hosted execution required",
        );
        for (const key of ["workflowRun", "workflowAttempt"]) {
            assert.match(
                report[key] ?? "",
                /^[1-9][0-9]*$/,
                "Missing hosted run identity",
            );
            assert.equal(
                report[key],
                timing[key],
                "Mismatched hosted run identity",
            );
        }
        assert.equal(
            report.diagnostics,
            name === "diagnostics",
            "Wrong diagnostic mode",
        );
        assert.equal(
            report.richards,
            name === "richards",
            "Wrong workload mode",
        );
        for (const key of ["compilerSourceSha256", "benchmarkDriverSha256"]) {
            assert.match(
                report[key],
                /^[a-f0-9]{64}$/,
                "Missing source fingerprint",
            );
            assert.equal(
                report[key],
                timing[key],
                "Mismatched source fingerprints",
            );
        }
        assert.equal(
            report.runs.length,
            name === "richards" ? 4 : 28,
            "Incomplete strategy matrix",
        );
        for (const strategy of strategies) {
            const runs = report.runs.filter((row) => row.strategy === strategy);
            const expected = name === "richards" ? [[1]] : sequences;
            assert.equal(runs.length, expected.length, "Missing strategy runs");
            for (const [index, sequence] of expected.entries()) {
                const row = runs[index];
                assert.deepEqual(
                    row.sequence,
                    sequence,
                    "Missing history or isolated sequence",
                );
                assert.equal(
                    row.mode,
                    index === 0 ? "history" : "isolated",
                    "Wrong process mode",
                );
                assert.ok(
                    Number.isSafeInteger(row.executableBytes) &&
                        row.executableBytes > 0,
                    "Missing executable size",
                );
                for (const key of ["executableSha256", "workloadSha256"])
                    assert.match(
                        row[key] ?? "",
                        /^[a-f0-9]{64}$/,
                        "Missing image or workload hash",
                    );
                cases(
                    row.cases,
                    sequence,
                    name === "diagnostics" ? 1 : 7,
                    name === "richards",
                );
                if (name === "diagnostics") {
                    assert.ok(
                        Array.isArray(row.counters) && row.counters.length > 0,
                        "Missing diagnostic counters",
                    );
                    assert.ok(
                        row.counters.every((line) =>
                            /own-read-cache\.js:\d+ fn=.* key=value /.test(
                                line,
                            ),
                        ),
                        "Missing source attribution",
                    );
                    assert.equal(
                        count(row, "reads"),
                        1200000 * sequence.length,
                        "Incomplete diagnostic execution",
                    );
                    for (const event of [
                        "epochChanges",
                        "prototypeEpoch",
                        "prototypeMiss",
                        "generic",
                    ])
                        assert.equal(
                            count(row, event),
                            0,
                            "Shape workload unexpectedly invalidated",
                        );
                    assert.equal(
                        count(row, "distinct"),
                        Math.max(...sequence),
                        "Wrong distinct shape count",
                    );
                }
            }
        }
    }
    assert.match(
        richards.richardsRevision ?? "",
        /^https:\/\/github\.com\/smarr\/are-we-fast-yet [a-f0-9]{40}$/,
        "Missing pinned Richards source",
    );
    for (const report of [timing, richards]) {
        assert.ok(
            Array.isArray(report.pairs),
            "Missing paired timing controls",
        );
        assert.equal(report.pairs.length, 12, "Missing paired processes");
        for (let pair = 0; pair < 6; pair++) {
            const rows = report.pairs.slice(pair * 2, pair * 2 + 2);
            assert.deepEqual(
                rows.map((row) => row.strategy),
                pair % 2 ? ["adaptive", 2] : [2, "adaptive"],
                "Wrong counterbalanced order",
            );
            for (const row of rows) {
                assert.equal(row.pair, pair, "Wrong timing pair");
                cases(
                    row.cases,
                    report.richards ? [1] : [1, 3],
                    7,
                    report.richards,
                );
            }
        }
    }
    const three = (strategy) =>
        diagnostics.runs.find(
            (row) =>
                row.strategy === strategy &&
                row.sequence.length === 1 &&
                row.sequence[0] === 3,
        );
    const fixed2 = count(three(2), "shapeLookup");
    const adaptive = count(three("adaptive"), "shapeLookup");
    assert.ok(
        adaptive >= 3 && adaptive < fixed2,
        "No reduction in three-shape lookups",
    );
    assert.equal(
        count(three("adaptive"), "extensionAllocations"),
        1,
        "Missing native extension promotion",
    );
    assert.ok(count(three("adaptive"), "hit2") > 0, "No native extension hits");
    const pairedMedian = (report, strategy, index) =>
        median(
            report.pairs
                .filter((row) => row.strategy === strategy)
                .map((row) => median(row.cases[index].times)),
        );
    return {
        sourceCommit,
        platform,
        workflowRun: timing.workflowRun,
        workflowAttempt: timing.workflowAttempt,
        compilerSourceSha256: timing.compilerSourceSha256,
        benchmarkDriverSha256: timing.benchmarkDriverSha256,
        completeMatrix: true,
        isolatedThreeShapeLookups: { fixed2, adaptive },
        pairedTimeRatio: {
            oneShape:
                pairedMedian(timing, "adaptive", 0) /
                pairedMedian(timing, 2, 0),
            threeShapes:
                pairedMedian(timing, "adaptive", 1) /
                pairedMedian(timing, 2, 1),
        },
        richardsTimeRatio:
            pairedMedian(richards, "adaptive", 0) /
            pairedMedian(richards, 2, 0),
        // Completeness is mechanical; noisy timing and application regressions
        // still require review. This receipt never closes issue acceptance.
        performanceAcceptance: "requires review",
    };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const directory = resolve(
        process.argv[2] ?? "bench/results/own-read-cache",
    );
    const reports = Object.fromEntries(
        ["timing", "diagnostics", "richards"].map((name) => [
            name,
            JSON.parse(readFileSync(join(directory, name + ".json"), "utf8")),
        ]),
    );
    const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
    }).trim();
    const summary = verifyOwnReadCacheReports(reports, {
        sourceCommit,
        platform: process.platform,
    });
    writeFileSync(
        join(directory, "summary.json"),
        JSON.stringify(summary, null, 2) + "\n",
    );
    console.log(JSON.stringify(summary, null, 2));
}
