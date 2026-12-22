// Paired hosted receipts only: smoke runs and historical results cannot pass.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cases } from "./matrix.mjs";
import { fmtSpread, mdTable } from "../lib/stats.mjs";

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
    const rows = [],
        sizes = [],
        regressions = [];
    const stats = (s, n) => {
        assert.equal(s.n, n, "missing retained samples");
        for (const k of ["median", "q1", "q3", "min", "max"])
            assert.ok(Number.isFinite(s[k]) && s[k] >= 0, `invalid ${k}`);
        assert.ok(
            s.min <= s.q1 &&
                s.q1 <= s.median &&
                s.median <= s.q3 &&
                s.q3 <= s.max,
        );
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
                stats(x, a.protocol.runs);
                stats(y, a.protocol.runs);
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
                rows.push(row);
                if (y.q1 > x.q3 && row.percent > 10) regressions.push(row);
            }
        }
        for (const mode of ["disabled", "warm"]) {
            const x = left.compileMs[mode],
                y = right.compileMs[mode];
            stats(x, a.protocol.builds);
            stats(y, a.protocol.builds);
            const row = {
                id: left.id,
                metric: `compile/${mode}`,
                before: x,
                after: y,
                percent: x.median ? 100 * (y.median / x.median - 1) : null,
            };
            rows.push(row);
            if (y.q1 > x.q3 && row.percent > 10) regressions.push(row);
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
    const read = (dir) =>
        Object.fromEntries(
            ["environment", "summary"].map((name) => [
                name,
                JSON.parse(readFileSync(resolve(dir, `${name}.json`), "utf8")),
            ]),
        );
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
            `Regressions exceeding 10% with separated IQRs: ${report.regressions.map((r) => `${r.id}/${r.metric}`).join(", ") || "none"}. Investigate these before accepting #716.`,
            `Flagged Nona timings with identical executable SHA-256: ${
                report.regressions
                    .filter((r) => r.identicalImage)
                    .map((r) => `${r.id}/${r.metric}`)
                    .join(", ") || "none"
            }. These controls still fail the regression gate.`,
            "The sequential pair shares a hosted runner; OS caches, thermal state and frequency remain uncontrolled. Raw receipts include every sample, environment, source hash and command. QEMU traces are separate diagnostics, never timings.",
        ].join("\n\n") + "\n";
    writeFileSync(resolve(out, "comparison.md"), markdown);
    if (!report.demonstrated || report.regressions.length) process.exitCode = 1;
}
