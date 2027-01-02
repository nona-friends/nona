import assert from "node:assert/strict";
import {
    measurementRuntimes,
    summarize,
} from "../../scripts/string-profile.mjs";

export const criteria = {
    runs: 10,
    minWins: 8,
    gain: 0.05,
    maxSlowdown: 0.03,
    maxRssGrowth: 0.05,
    maxRetainedGrowth: 65536,
};
export const fixtures = ["lodash.mjs", "marked.mjs", "log-scan.js"];

export function validateProfile(
    { counts: c, calls, exclusiveMs },
    residentPairs,
    requests,
) {
    assert.equal(c.residentPairs, residentPairs);
    assert.ok(
        c.peakResidentPairs >= residentPairs && c.peakResidentPairs <= 256,
    );
    assert.equal(c.lastPatternHits + c.mapHits + c.cacheMisses, calls.compile);
    assert.equal(
        c.firstCompilations + c.recompilations + c.failedCompilations,
        c.cacheMisses,
    );
    assert.equal(calls.compileUncached, c.cacheMisses);
    if (requests !== undefined) assert.equal(calls.compile, requests);
    for (const value of Object.values(exclusiveMs))
        assert.ok(Number.isFinite(value));
    const sum = (...names) =>
        names.reduce((total, name) => total + (exclusiveMs[name] ?? 0), 0);
    return {
        compilation: sum(
            "compile",
            "compileUncached",
            "assemble",
            "pikeCompile",
        ),
        matching: sum(
            "execute",
            "prepare",
            "search",
            "prefixSearch",
            "firstUnitSearch",
            "run",
            "digitRun",
            "pikeSearch",
        ),
        materialization: sum(
            "captureCopy",
            "resultMaterialization",
            "indices",
            "substring",
        ),
        protocol: sum("exec", "matchStrings"),
        fused: sum("nativeDigitExec"),
    };
}

export function summarizeCase(id, samples, diagnostics) {
    const rows = {};
    for (const runtime of measurementRuntimes) {
        const measured = samples.filter(
            (s) => s.runtime === runtime && s.round >= 0,
        );
        assert.deepEqual(
            measured.map((s) => s.round),
            Array.from({ length: criteria.runs }, (_, i) => i),
        );
        const stats = (key) => summarize(measured.map((s) => s[key]));
        const phases = Object.fromEntries(
            Object.keys(measured[0].phases).map((key) => [
                key,
                summarize(measured.map((s) => s.phases[key])),
            ]),
        );
        rows[runtime] = {
            processMs: stats("processMs"),
            rssMiB: measured.every((s) => s.rssMiB > 0)
                ? stats("rssMiB")
                : null,
            phases,
        };
    }
    const wins = samples.filter(
        (s) =>
            s.round >= 0 &&
            s.runtime === "candidate" &&
            s.processMs <
                samples.find(
                    (b) => b.runtime === "baseline" && b.round === s.round,
                ).processMs,
    ).length;
    return { id, check: samples[0].check, rows, wins, diagnostics };
}

// A synthetic win cannot qualify a policy for production. Correctness and
// the required CI are independent gates even if the performance gate passes.
export function evaluate(results) {
    const gains = [],
        regressions = [];
    for (const id of fixtures) {
        const { rows, wins, diagnostics } = results.find((s) => s.id === id);
        const ratio = (key) =>
            rows.candidate[key].median / rows.baseline[key].median;
        const before = diagnostics.baseline,
            after = diagnostics.candidate;
        if (
            ratio("processMs") <= 1 - criteria.gain &&
            wins >= criteria.minWins &&
            after.counts.recompilations < before.counts.recompilations
        )
            gains.push(id);
        if (ratio("processMs") > 1 + criteria.maxSlowdown)
            regressions.push(id + " time");
        if (ratio("rssMiB") > 1 + criteria.maxRssGrowth)
            regressions.push(id + " RSS");
        for (const key of ["cacheOnly", "includingSearch"]) {
            if (after[key] - before[key] > criteria.maxRetainedGrowth)
                regressions.push(id + " " + key);
        }
    }
    return {
        gains,
        regressions,
        performanceGate: gains.length > 0 && regressions.length === 0,
    };
}

export function report(results, decision) {
    const lines = [
        "# RegExp cache comparison",
        decision.performanceGate
            ? "Protection meets the performance criteria. Check GC oracles and required CI before adoption."
            : "Retain clear-all.",
        `Qualifying gains — ${decision.gains.join(", ") || "none"}`,
        `Regressions — ${decision.regressions.join(", ") || "none"}`,
        "Times are median [Q1, Q3] in ms over ten runs. Fixture times cover the process. Synthetic times cover the trace.",
        "| Case | Baseline | Protected | Node | Check |",
        "|---|---:|---:|---:|---:|",
    ];
    for (const { id, rows, check } of results) {
        const cell = (rt) => {
            const { median, q1, q3 } =
                rows[rt].phases.elapsedMs ?? rows[rt].processMs;
            return `${median.toFixed(4)} [${q1.toFixed(4)}, ${q3.toFixed(4)}]`;
        };
        lines.push(
            [
                "",
                id,
                cell("baseline"),
                cell("candidate"),
                cell("node"),
                check,
                "",
            ].join("|"),
        );
    }
    lines.push(
        "",
        "## Diagnostic runs",
        "Exclusive milliseconds include diagnostic overhead. Retention is in bytes. See summary.json for phase distributions, occupancy and all counters.",
        "| Case | Policy | Last | Map | Miss | Clear | Recompile | Cache | With search | Compile | Match | Materialize | Protocol | Fused |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    );
    for (const { id, diagnostics } of results)
        for (const [policy, d] of Object.entries(diagnostics)) {
            const c = d.counts;
            lines.push(
                [
                    "",
                    id,
                    policy,
                    c.lastPatternHits,
                    c.mapHits,
                    c.cacheMisses,
                    c.cacheClears,
                    c.recompilations,
                    d.cacheOnly,
                    d.includingSearch,
                    ...Object.values(d.costs).map((v) => v.toFixed(3)),
                    "",
                ].join("|"),
            );
        }
    return lines.join("\n\n").replaceAll("|\n\n|", "|\n|") + "\n";
}
