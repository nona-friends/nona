// Compare the retained A B B A reports from one hosted runner, never counts timings.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const at = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[at] : (sorted[at - 1] + sorted[at]) / 2;
};
function stats(values) {
    assert.ok(
        values.length && values.every(Number.isFinite),
        "Missing samples",
    );
    return {
        median: median(values),
        min: Math.min(...values),
        max: Math.max(...values),
    };
}
const change = (before, after) => (before ? 100 * (after / before - 1) : null);

export function compareReports(reports) {
    assert.equal(
        reports.length,
        4,
        "Expected before-1, after-1, after-2, before-2",
    );
    const first = reports[0];
    for (const [index, report] of reports.entries()) {
        assert.equal(report.error, undefined, "Incomplete measurement");
        for (const key of [
            "schema",
            "smoke",
            "samples",
            "scale",
            "machine",
            "lockHash",
        ])
            assert.deepEqual(report[key], first[key], `Mismatched ${key}`);
        assert.deepEqual(
            { ...report.versions, commit: null },
            { ...first.versions, commit: null },
            "Mismatched runtime versions",
        );
        assert.equal(
            report.hosted.run,
            first.hosted.run,
            "Different hosted runs",
        );
        if (!report.smoke) {
            assert.ok(report.hosted.run, "Need hosted sources");
            // The CLI verifies that only the retained counter repair was
            // applied to the baseline; the candidate must be clean.
            assert.equal(
                report.dirty,
                index === 0 || index === 3,
                "Unexpected source modifications",
            );
            assert.ok(
                report.samples >= 5 && report.scale === 0.1,
                "Need full-size samples",
            );
        }
        assert.deepEqual(
            report.results.map((r) => r.name),
            first.results.map((r) => r.name),
        );
        for (let i = 0; i < report.results.length; i++) {
            const result = report.results[i],
                baseline = first.results[i];
            assert.equal(
                result.sourceHash,
                baseline.sourceHash,
                "Different workload",
            );
            assert.equal(result.expected, baseline.expected);
            assert.ok(
                result.builds.length === 2 && result.builds.every((b) => b.ok),
            );
            assert.ok(result.diagnostics, "Missing diagnostic build");
            // These are measurements, including internal allocation and
            // dispatch counts. Identity, ordering and settlement are checked
            // by the native Node-oracle tests, not counter equality.
            assert.ok(
                Object.values(result.diagnostics.entries).every(
                    (count) => Number.isSafeInteger(count) && count >= 0,
                ),
                "Invalid diagnostic counter",
            );
            for (const runtime of ["nona", "node"]) {
                const runs = result.runs.filter((r) => r.runtime === runtime);
                assert.deepEqual(
                    runs.map((r) => r.sample),
                    [
                        -1,
                        ...Array.from({ length: report.samples }, (_, n) => n),
                    ],
                );
                for (const run of runs) {
                    assert.ok(
                        run.rc === 0 && !run.signal && !run.timedOut,
                        "Failed sample",
                    );
                    assert.equal(run.values.check, result.expected);
                    assert.ok(
                        Number.isFinite(run.values.promiseMs) &&
                            run.values.promiseMs >= 0,
                    );
                    if (!report.smoke)
                        assert.ok(run.rss > 0, "Missing peak RSS");
                }
            }
        }
    }
    assert.equal(
        reports[0].source,
        reports[3].source,
        "Baseline source changed",
    );
    assert.equal(
        reports[1].source,
        reports[2].source,
        "Candidate source changed",
    );
    if (!first.smoke) assert.notEqual(reports[0].source, reports[1].source);
    const blocks = [
        [reports[0], reports[1]],
        [reports[3], reports[2]],
    ].map(([before, after]) => {
        const rows = before.results.flatMap((baseline, i) =>
            ["nona", "node"].map((runtime) => {
                const candidate = after.results[i];
                const samples = (r) =>
                    r.runs.filter(
                        (s) => s.runtime === runtime && s.sample >= 0,
                    );
                const timing = (r) =>
                    stats(samples(r).map((s) => s.values.promiseMs));
                const rss = (r) =>
                    first.smoke ? null : stats(samples(r).map((s) => s.rss));
                const b = timing(baseline),
                    a = timing(candidate);
                return {
                    name: baseline.name,
                    runtime,
                    beforeMs: b,
                    afterMs: a,
                    changePercent: change(b.median, a.median),
                    beforeRssMiB: rss(baseline),
                    afterRssMiB: rss(candidate),
                    // The original's timer phase remains separate from Promise timing.
                    timers:
                        baseline.name === "original"
                            ? {
                                  beforeMs: stats(
                                      samples(baseline).map(
                                          (s) => s.values.timeout10k,
                                      ),
                                  ),
                                  afterMs: stats(
                                      samples(candidate).map(
                                          (s) => s.values.timeout10k,
                                      ),
                                  ),
                              }
                            : null,
                };
            }),
        );
        assert.ok(
            rows.some((r) => r.name === "original"),
            "Missing original chain",
        );
        const diagnostics = before.results.map((baseline, i) => {
            const b = baseline.diagnostics.entries,
                a = after.results[i].diagnostics.entries;
            const names = [
                ...new Set([...Object.keys(b), ...Object.keys(a)]),
            ].sort();
            return {
                name: baseline.name,
                counters: Object.fromEntries(
                    names.map((name) => [
                        name,
                        {
                            before: b[name] ?? 0,
                            after: a[name] ?? 0,
                            difference: (a[name] ?? 0) - (b[name] ?? 0),
                        },
                    ]),
                ),
            };
        });
        return {
            before: before.source,
            after: after.source,
            rows,
            diagnostics,
        };
    });
    return {
        smoke: first.smoke,
        hostedRun: first.hosted.run,
        repeatableChainImprovement: first.smoke
            ? null
            : blocks.every(
                  (block) =>
                      block.rows.find(
                          (r) => r.name === "original" && r.runtime === "nona",
                      ).changePercent < 0,
              ),
        blocks,
    };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const directory = resolve(process.argv[2]);
    const names = ["before-1", "after-1", "after-2", "before-2"];
    // Both revisions must use the identical measurement driver.
    const drivers = names.map((n) =>
        readFileSync(join(directory, n, "driver.mjs"), "utf8"),
    );
    assert.ok(
        drivers.every((d) => d === drivers[0]),
        "Different measurement drivers",
    );
    const reports = names.map((n) =>
        JSON.parse(readFileSync(join(directory, n, "report.json"))),
    );
    if (!reports[0].smoke) {
        const repair = readFileSync(
            join(directory, "instrumentation.patch"),
            "utf8",
        ).trim();
        assert.ok(
            repair.startsWith(
                "diff --git a/src/backend/x64/assembler.ts b/src/backend/x64/assembler.ts",
            ),
        );
        assert.equal(
            repair.split("diff --git ").length,
            2,
            "Unexpected repair scope",
        );
        for (const name of ["before-1", "before-2"])
            assert.equal(
                readFileSync(
                    join(directory, name, "source.patch"),
                    "utf8",
                ).trim(),
                repair,
                "Unexpected baseline patch",
            );
        for (const name of ["after-1", "after-2"])
            assert.equal(
                readFileSync(
                    join(directory, name, "source.patch"),
                    "utf8",
                ).trim(),
                "",
                "Dirty candidate",
            );
    }
    const result = compareReports(reports);
    writeFileSync(
        join(directory, "comparison.json"),
        JSON.stringify(result, null, 2) + "\n",
    );
    const lines = [
        result.smoke
            ? "Smoke only: no performance conclusion."
            : "Hosted A B B A comparison; negative change is faster.",
    ];
    for (const [index, block] of result.blocks.entries()) {
        lines.push(
            "",
            `Block ${index + 1}: ${block.before} → ${block.after}`,
            "",
            "| Workload | Runtime | Before median ms | After median ms | Change % | Before / after peak RSS MiB (median) |",
            "| --- | --- | ---: | ---: | ---: | ---: |",
        );
        for (const row of block.rows)
            lines.push(
                `| ${row.name} | ${row.runtime} | ${row.beforeMs.median.toFixed(4)} | ${row.afterMs.median.toFixed(4)} | ${row.changePercent?.toFixed(2) ?? "n/a"} | ${row.beforeRssMiB?.median ?? "n/a"} / ${row.afterRssMiB?.median ?? "n/a"} |`,
            );
        for (const diagnostic of block.diagnostics) {
            lines.push(
                "",
                `Diagnostic counter changes: ${diagnostic.name}`,
                "",
                "| Counter | Before | After | Difference |",
                "| --- | ---: | ---: | ---: |",
            );
            for (const [name, counts] of Object.entries(diagnostic.counters))
                if (counts.difference !== 0)
                    lines.push(
                        `| ${name} | ${counts.before} | ${counts.after} | ${counts.difference} |`,
                    );
        }
    }
    writeFileSync(join(directory, "comparison.md"), lines.join("\n") + "\n");
    if (result.repeatableChainImprovement === false) {
        throw new Error(
            "Original chain did not improve in both blocks; inspect raw evidence",
        );
    }
}
