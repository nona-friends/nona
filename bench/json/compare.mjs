import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sha256 } from "../lib/json-memory.mjs";
import { quantile, summarize } from "../lib/stats.mjs";

export const schema = "nona-json/v1";
export const rules = {
    minProcesses: 5,
    p95Processes: 20,
    minIncrease: 0.1,
    maxRelativeIqr: 0.1,
    noiseMultiplier: 2,
    confirmations: 2,
};

// Each observation must come from a different process. Never let summarize
// silently drop a failed measurement.
export function distribution(values) {
    assert.ok(
        values.length && values.every((n) => Number.isFinite(n) && n >= 0),
        "Invalid process samples",
    );
    const stats = summarize(values);
    return {
        ...stats,
        iqr: stats.q3 - stats.q1,
        p95: stats.n >= rules.p95Processes ? quantile(values, 0.95) : null,
    };
}

export function ratio(value, reference) {
    return value > 0 && reference > 0 ? value / reference : null;
}

// Quartile and median differences inherit rounding at the scale of the
// original measurements, even when the difference itself is small.
function tolerance(median) {
    return 4 * Number.EPSILON * median;
}

export function assess(before, after) {
    if (ratio(after?.median, before?.median) === null) return "unavailable";
    if (Math.min(before.n, after.n) < rules.minProcesses) return "insufficient";
    for (const { iqr, median } of [before, after])
        if (iqr > rules.maxRelativeIqr * median + tolerance(median))
            return "noisy";
    const delta = after.median - before.median;
    const margin = tolerance(Math.max(before.median, after.median));
    const noise = rules.noiseMultiplier * Math.max(before.iqr, after.iqr);
    if (
        delta >= rules.minIncrease * before.median - margin &&
        delta > noise + margin
    )
        return "needs-repeat";
    return "within-threshold";
}

// Keep a single saved json.json usable away from its raw artifact directory.
// Detect accidental edits to the validated data, independent of rendering,
// elapsed reporting time and any comparisons made when it was collected.
export function evidenceDigest(report) {
    const fields = [
        "schema",
        "info",
        "raw",
        "fixtures",
        "builds",
        "results",
        "validation",
        "rules",
        "memory",
        "eventFields",
    ];
    return sha256(JSON.stringify(fields.map((key) => report[key])));
}

// Timing sources are stable across replay changes. Missing coverage on a
// saved report is unknown, even if its timings match a newer protocol.
export function replayCoverage({ warmups, iterations }) {
    return {
        protocol: "full-replay-v1",
        repetitions: 1 + warmups + iterations,
    };
}

export function validateReport(report) {
    assert.equal(report.schema, schema, "Incompatible JSON report schema");
    assert.ok(
        report.ok === true &&
            report.validation === "passed" &&
            report.results?.length &&
            /^[0-9a-f]{64}$/.test(report.raw?.sha256) &&
            !report.error &&
            report.digest === evidenceDigest(report),
        "Invalid or incomplete JSON evidence",
    );
    if (Object.hasOwn(report.info, "replay"))
        assert.deepEqual(
            report.info.replay,
            replayCoverage(report.info),
            "Invalid JSON replay coverage",
        );
}

function configuration({ info, fixtures }) {
    const { versions, date, replay, ...settings } = info;
    // Nona is the compiler under test. Node also provides the fixture oracle
    // and compiler host, including in runs without Node timing rows.
    return {
        ...settings,
        fixtures,
        node: versions.node,
        bun: settings.runtimes.includes("bun") ? versions.bun : null,
    };
}

export function compareReports(baseline, current, repeat) {
    const reports = repeat ? [baseline, current, repeat] : [baseline, current];
    for (const report of reports) validateReport(report);
    assert.equal(
        new Set(reports.map((r) => r.raw.sha256)).size,
        reports.length,
        "Independent runs required",
    );
    for (const candidate of reports.slice(1)) {
        assert.deepEqual(
            configuration(candidate),
            configuration(baseline),
            "Incompatible JSON benchmark configuration or fixtures",
        );
        const matrix = (report) =>
            report.results.map(({ id, phase, rt, unsupported, timings }) => [
                id,
                phase,
                rt,
                unsupported,
                Object.keys(timings ?? {}),
            ]);
        assert.deepEqual(
            matrix(candidate),
            matrix(baseline),
            "Incompatible result matrix",
        );
    }
    if (repeat)
        assert.equal(
            repeat.info.versions.commit,
            current.info.versions.commit,
            "Confirmation requires the same candidate commit",
        );

    const changes = [];
    for (const [index, row] of current.results.entries()) {
        const { id, phase, rt } = row;
        if (row.unsupported) continue;
        const metrics = (r) => ({ ...r.timings, peakRssBytes: r.peakRssBytes });
        const before = metrics(baseline.results[index]);
        const previous = repeat && metrics(repeat.results[index]);
        for (const [metric, after] of Object.entries(metrics(row))) {
            const base = before[metric];
            let status = assess(base, after);
            const prior = previous ? assess(base, previous[metric]) : null;
            if (status === "needs-repeat" && prior === "needs-repeat")
                status = "confirmed";
            changes.push({
                id,
                phase,
                rt,
                metric,
                baseline: base?.median ?? null,
                current: after?.median ?? null,
                ratio: ratio(after?.median, base?.median),
                prior,
                status,
            });
        }
    }
    return {
        advisory: true,
        baseline: baseline.digest,
        baselineCommit: baseline.info.versions.commit,
        confirmation: repeat?.digest ?? null,
        legacyReplay: reports.flatMap((report, index) =>
            report.info.replay
                ? []
                : [["baseline", "current", "confirmation"][index]],
        ),
        changes,
    };
}

// Reuse the hosted comparison rules without running any benchmarks locally.
if (import.meta.main) {
    const files = process.argv.slice(2);
    assert.ok(
        files.length === 2 || files.length === 3,
        "Usage: node bench/json/compare.mjs baseline.json current.json [first-candidate.json]",
    );
    const reports = files.map((file) => JSON.parse(readFileSync(file, "utf8")));
    console.log(JSON.stringify(compareReports(...reports), null, 2));
}
