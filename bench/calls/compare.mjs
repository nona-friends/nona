// Paired hosted receipts only: smoke runs and historical results cannot pass.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cases } from "./matrix.mjs";
import { measurementPlan } from "./measurement-plan.mjs";
import { fmtSpread, mdTable, summarize } from "../lib/stats.mjs";

const regressionPercent = 10;

function retainedSamples(id, before, after, plan) {
    const revisions = [before, after];
    const measurements = new Map();
    assert.ok(
        revisions.every((samples) => samples?.length === plan.length / 2),
        `${id}: missing or extra samples`,
    );
    for (const { revision, sample } of plan) {
        const actual = revisions[revision][sample.pair];
        assert.ok(
            actual.rc === 0 &&
                !actual.timedOut &&
                Object.entries(sample).every(
                    ([key, value]) => actual[key] === value,
                ),
            `${id}: invalid sample pair ${sample.pair}`,
        );
        if (sample.warmup) continue;
        const key =
            sample.kind === "compile"
                ? `compile/${sample.cache}`
                : sample.runtime;
        if (!measurements.has(key)) measurements.set(key, [[], []]);
        measurements.get(key)[revision].push(actual);
    }
    return measurements;
}

function checkTimingSummary(values, summary, metric) {
    assert.ok(
        values.every((value) => Number.isFinite(value) && value >= 0),
        `invalid sample for ${metric}`,
    );
    assert.deepEqual(
        summarize(values),
        summary,
        `sample summary differs for ${metric}`,
    );
}

export function compareReceipts(before, after) {
    const a = before.environment,
        b = after.environment;
    assert.ok(
        before.summary.complete && after.summary.complete,
        "incomplete measurements",
    );
    assert.ok(
        a.hosted && b.hosted && !a.protocol.smoke && !b.protocol.smoke,
        "hosted measurements required",
    );
    assert.deepEqual(a.protocol, b.protocol, "different protocols");
    assert.deepEqual(a.machine, b.machine, "different machines");
    assert.equal(a.versions.node, b.versions.node, "different Node versions");
    assert.equal(a.run, b.run, "different hosted runs");
    assert.deepEqual(a.compiler, b.compiler, "different compiler options");
    assert.ok(
        a.compiler.inlining &&
            !a.compiler.callStats &&
            !a.compiler.coverage &&
            !a.compiler.gcStress,
    );
    assert.ok(
        a.protocol.runs >= 10 && a.protocol.builds >= 5,
        "insufficient samples",
    );
    const ids = [...cases.map((c) => c.id), "14_calls", "15_classes"].sort();
    assert.deepEqual(
        before.summary.cases.map((c) => c.id).sort(),
        ids,
        "missing baseline workloads",
    );
    assert.deepEqual(
        after.summary.cases.map((c) => c.id).sort(),
        ids,
        "missing candidate workloads",
    );
    const beforeSamples = Map.groupBy(before.samples, (sample) => sample.case);
    const afterSamples = Map.groupBy(after.samples, (sample) => sample.case);
    for (const groups of [beforeSamples, afterSamples])
        assert.deepEqual(
            [...groups.keys()].sort(),
            ids,
            "missing or extra sample workloads",
        );
    const { runs, builds } = a.protocol;
    const plan = [...measurementPlan({ runs, builds, paired: true })];
    const rows = [],
        sizes = [],
        regressions = [],
        unconfirmed = [];
    const record = (row, [baseline, candidate]) => {
        checkTimingSummary(baseline, row.before, `${row.id}/${row.metric}`);
        checkTimingSummary(candidate, row.after, `${row.id}/${row.metric}`);
        rows.push(row);
        if (row.after.q1 <= row.before.q3 || !(row.percent > regressionPercent))
            return;
        // Marginal quartiles discard the runner's adjacent pairing. Require the
        // slowdown in at least three quarters of the actual pairs as well.
        const slowerPairs = candidate.filter(
            (value, index) =>
                value > baseline[index] * (1 + regressionPercent / 100),
        ).length;
        const finding = { ...row, slowerPairs, pairs: baseline.length };
        (4 * slowerPairs >= 3 * baseline.length
            ? regressions
            : unconfirmed
        ).push(finding);
    };
    for (const left of before.summary.cases) {
        const right = after.summary.cases.find((c) => c.id === left.id);
        assert.equal(
            left.sourceSha256,
            right.sourceSha256,
            `${left.id}: different inputs`,
        );
        assert.equal(
            left.check,
            right.check,
            `${left.id}: different checksums`,
        );
        const samples = retainedSamples(
            left.id,
            beforeSamples.get(left.id),
            afterSamples.get(left.id),
            plan,
        );
        const phases =
            left.id === "14_calls"
                ? ["calls10M", "closures1M", "callApply4M"]
                : left.id === "15_classes"
                  ? ["mono5M", "poly5M", "new1M"]
                  : ["elapsedMs"];
        for (const runtime of ["node", "nona"]) {
            assert.ok(
                phases.every(
                    (p) =>
                        left.summary[runtime][p] && right.summary[runtime][p],
                ),
                "missing benchmark phase",
            );
            assert.deepEqual(
                Object.keys(left.summary[runtime]).sort(),
                Object.keys(right.summary[runtime]).sort(),
            );
            for (const metric of Object.keys(left.summary[runtime])) {
                const x = left.summary[runtime][metric],
                    y = right.summary[runtime][metric];
                const row = {
                    id: left.id,
                    metric: `${runtime}/${metric}`,
                    ...(runtime === "nona" && {
                        identicalImage:
                            /^[a-f0-9]{64}$/.test(left.executable.sha256) &&
                            left.executable.sha256 === right.executable.sha256,
                    }),
                    before: x,
                    after: y,
                    percent: x.median ? 100 * (y.median / x.median - 1) : null,
                };
                record(
                    row,
                    samples
                        .get(runtime)
                        .map((series) =>
                            series.map((sample) =>
                                metric === "wallMs"
                                    ? sample.wall * 1000
                                    : sample.metrics[metric],
                            ),
                        ),
                );
            }
        }
        for (const mode of ["disabled", "warm"]) {
            const x = left.compileMs[mode],
                y = right.compileMs[mode];
            const row = {
                id: left.id,
                metric: `compile/${mode}`,
                before: x,
                after: y,
                percent: x.median ? 100 * (y.median / x.median - 1) : null,
            };
            record(
                row,
                samples
                    .get(row.metric)
                    .map((series) =>
                        series.map((sample) => sample.wall * 1000),
                    ),
            );
        }
        assert.equal(
            left.executable.text.definition,
            right.executable.text.definition,
        );
        sizes.push({
            id: left.id,
            before: left.executable,
            after: right.executable,
        });
    }
    const required = [
        ["15_classes", "mono5M"],
        ["15_classes", "poly5M"],
        ...[1, 2, 3, 5].flatMap((n) => [
            [`shared-${n}`, "elapsedMs"],
            [`nested-${n}`, "elapsedMs"],
        ]),
    ];
    const improvements = required.map(([id, metric]) => {
        const row = rows.find(
            (r) => r.id === id && r.metric === `nona/${metric}`,
        );
        assert.ok(row, `missing required metric: ${id}/${metric}`);
        return {
            id,
            metric,
            improved: row.after.median < row.before.median,
            separatedIQR: row.after.q3 < row.before.q1,
        };
    });
    return {
        complete: true,
        before: a.sourceCommit,
        after: b.sourceCommit,
        run: a.run,
        machine: a.machine,
        protocol: a.protocol,
        improvements,
        demonstrated: improvements.every((r) => r.improved && r.separatedIQR),
        rows,
        sizes,
        regressions,
        unconfirmed,
    };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const [beforeDir, afterDir, out] = process.argv.slice(2);
    assert.ok(
        beforeDir && afterDir && out,
        "usage: compare.mjs BEFORE AFTER OUT",
    );
    const read = (dir) => ({
        environment: JSON.parse(
            readFileSync(resolve(dir, "environment.json"), "utf8"),
        ),
        summary: JSON.parse(readFileSync(resolve(dir, "summary.json"), "utf8")),
        samples: readFileSync(resolve(dir, "samples.jsonl"), "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line)),
    });
    const report = compareReceipts(read(beforeDir), read(afterDir));
    mkdirSync(out, { recursive: true });
    writeFileSync(
        resolve(out, "comparison.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    const markdown =
        [
            `# Paired call measurements`,
            `Before: ${report.before}. After: ${report.after}. Hosted run: ${report.run}.`,
            `Demonstrated inherited/polymorphic improvements: ${report.demonstrated}.`,
            `Values are milliseconds, median (Q1–Q3); ${report.protocol.runs} retained runs, ${report.protocol.builds} retained builds per cache condition.`,
            mdTable(
                ["Case", "Metric", "Before", "After", "Change"],
                report.rows.map((r) => [
                    r.id,
                    r.metric,
                    fmtSpread(r.before),
                    fmtSpread(r.after),
                    r.percent === null ? "n/a" : `${r.percent.toFixed(1)}%`,
                ]),
            ),
            mdTable(
                [
                    "Case",
                    "Executable before/after, bytes",
                    "Text before/after, bytes",
                ],
                report.sizes.map((r) => [
                    r.id,
                    `${r.before.bytes} / ${r.after.bytes}`,
                    `${r.before.text.bytes} / ${r.after.text.bytes}`,
                ]),
            ),
            `Regressions exceeding 10% with separated IQRs and at least 75% of adjacent pairs exceeding 10%: ${report.regressions.map((r) => `${r.id}/${r.metric} (${r.slowerPairs}/${r.pairs} pairs)`).join(", ") || "none"}.`,
            `Shifts exceeding 10% with separated IQRs and weaker paired evidence: ${report.unconfirmed.map((r) => `${r.id}/${r.metric} (${r.slowerPairs}/${r.pairs} pairs)`).join(", ") || "none"}.`,
            `Confirmed Nona regressions with identical executable SHA-256: ${
                report.regressions
                    .filter((r) => r.identicalImage)
                    .map((r) => `${r.id}/${r.metric}`)
                    .join(", ") || "none"
            }.`,
            "The sequential pair shares a hosted runner; OS caches, thermal state and frequency remain uncontrolled. Raw receipts include every sample, environment, source hash and command. QEMU traces are separate diagnostics, never timings.",
        ].join("\n\n") + "\n";
    writeFileSync(resolve(out, "comparison.md"), markdown);
    if (!report.demonstrated || report.regressions.length) {
        const missing = report.improvements.filter(
            (r) => !r.improved || !r.separatedIQR,
        );
        for (const { id, metric } of missing)
            console.error(
                `${id}/nona/${metric}: required improvement was not demonstrated`,
            );
        for (const { id, metric, slowerPairs, pairs } of report.regressions)
            console.error(
                `${id}/${metric}: regression in ${slowerPairs}/${pairs} adjacent pairs`,
            );
        process.exitCode = 1;
    }
}
