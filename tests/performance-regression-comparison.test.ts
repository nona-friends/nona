import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const load = (name = "protocol.mjs") =>
    import(pathToFileURL(resolve("bench/regression", name)).href);

function samples(changes: number[], extra: any = {}) {
    return changes.flatMap((change, pair) =>
        ["base", "candidate"].map((revision, index) => ({
            schemaVersion: 1,
            workload: "hello",
            kind: "fresh-process",
            cache: "disabled",
            pair,
            revision,
            position: pair % 2 ? 1 - index : index,
            order: pair % 2 ? ["candidate", "base"] : ["base", "candidate"],
            included: true,
            ok: true,
            cleanupComplete: true,
            wallMs: revision === "base" ? 100 : 100 + change,
            ...extra,
        })),
    );
}
async function metric(raw: any[], name = "wallMs") {
    const { compareSamples } = await load();
    assert.equal(typeof compareSamples, "function");
    return compareSamples(raw).metrics.find((m: any) => m.metric === name);
}

test("confidence intervals disclose exact finite-sample coverage", async () => {
    const m = await metric(
        samples([50, 20, 20, 20, 20, 20, 20, 20, -40], { resolutionMs: 0 }),
    );
    assert.equal(m.confidence.coverage, 0.9609375);
    assert.ok(Math.abs(m.confidence.low - 20) < 1e-10);
    assert.ok(Math.abs(m.confidence.high - 20) < 1e-10);
    assert.equal(m.base.n, 9);
    assert.equal(m.pairedChange.min, -40);
});

test("floating-point rounding at the exact size threshold cannot confirm a finding", async () => {
    const raw = samples(Array(9).fill(0), { kind: "compile-node" }).map(
        (s) => ({ ...s, executableBytes: s.revision === "base" ? 100 : 105 }),
    );
    assert.equal(
        (await metric(raw, "executableBytes")).outcome,
        "inconclusive",
    );
});

test("readable report links exact revisions and exposes unavailable diagnostic reasons", async () => {
    const { summarizeSamples } = await load();
    const { renderComparisonMarkdown } = await load("comparison.mjs");
    const report = summarizeSamples([
        ...samples(Array(9).fill(0)),
        ...samples([0], {
            kind: "gc-pauses",
            included: false,
            diagnostic: true,
            availability: "unavailable",
            reason: "no compatible pause clock",
        }),
    ]);
    const md = renderComparisonMarkdown({
        ...report,
        revisions: {
            base: { sha: "a".repeat(40) },
            candidate: { sha: "b".repeat(40) },
        },
    });
    assert.ok(
        md.includes(
            "https://github.com/nona-friends/nona/commit/" + "a".repeat(40),
        ),
    );
    assert.ok(
        md.includes(
            "https://github.com/nona-friends/nona/commit/" + "b".repeat(40),
        ),
    );
    assert.match(md, /gc-pauses.*unavailable.*no compatible pause clock/);
});

test("stable regressions and improvements require independent paired confidence beyond the threshold", async () => {
    const bad = await metric(samples(Array(9).fill(25)));
    assert.equal(bad.outcome, "regression");
    assert.equal(bad.base.median, 100);
    assert.equal(bad.candidate.median, 125);
    assert.equal(bad.base.q1, 100);
    assert.equal(bad.pairedChange.median, 25);
    assert.equal(bad.counts.paired, 9);
    assert.ok(bad.confidence.coverage >= 0.95);
    assert.ok(bad.confidence.low > 10);
    assert.equal(bad.thresholdPercent, 10);
    const good = await metric(samples(Array(9).fill(-25)));
    assert.equal(good.outcome, "improvement");
    assert.ok(good.confidence.high < -10);
});

test("the full measurement plan can confirm build, size, RSS and repeated-process changes", async () => {
    const { measurementPlan, profiles, compareSamples } = await load();
    const plan = [...measurementPlan(["hello", "log-scan"], profiles.full)];
    for (const [factor, outcome] of [
        [2, "regression"],
        [0.5, "improvement"],
        [1, "inconclusive"],
    ] as const) {
        const raw = plan.map((event: any) => {
            const value = 100 * (event.revision === "base" ? 1 : factor);
            return {
                ...event,
                ok: true,
                cleanupComplete: true,
                wallMs: value,
                executableBytes: value,
                peakRssBytes: value,
                phases: { execute: value },
                iterations: [
                    ...Array.from(
                        { length: profiles.full.innerWarmups },
                        () => ({
                            warmup: true,
                            wallMs: 99999,
                            result: { execute: 99999 },
                        }),
                    ),
                    ...Array.from({ length: profiles.full.iterations }, () => ({
                        warmup: false,
                        wallMs: value,
                        result: { execute: value },
                    })),
                ],
            };
        });
        const { metrics } = compareSamples(raw);
        for (const workload of ["hello", "log-scan"]) {
            const expected = [
                ...["disabled", "retained"].flatMap((cache) =>
                    ["compile-node", "compile-native"].flatMap((kind) => [
                        [kind, cache, "wallMs"],
                        [kind, cache, "executableBytes"],
                        [kind + "-rss", cache, "peakRssBytes"],
                    ]),
                ),
                ["fresh-process", "disabled", "wallMs"],
                ["fresh-process", "disabled", "phases.execute"],
                ["in-process", "disabled", "repeatedMs"],
                ["in-process", "disabled", "repeatedPhases.execute"],
                ["rss", "disabled", "peakRssBytes"],
            ];
            for (const [kind, cache, name] of expected) {
                const label = `${workload}/${kind}/${cache}/${name}/${factor}`;
                const m = metrics.find(
                    (m: any) =>
                        m.workload === workload &&
                        m.kind === kind &&
                        m.cache === cache &&
                        m.metric === name,
                );
                assert.ok(m, label);
                assert.equal(m.outcome, outcome, label);
                assert.ok(m.counts.paired >= 6, label);
                assert.ok(m.order["base-first"].n >= 3, label);
                assert.ok(m.order["candidate-first"].n >= 3, label);
                assert.ok(m.confidence.coverage >= 0.95, label);
                if (kind === "in-process")
                    assert.equal(
                        m.counts.baseInnerIterations,
                        m.counts.paired * profiles.full.iterations,
                        label,
                    );
            }
        }
        assert.equal(metrics.length, 34);
    }
});

test("unchanged, noisy, marginal and sparse measurements remain inconclusive", async () => {
    for (const changes of [
        Array(9).fill(0),
        [-40, 40, -30, 30, 0, 50, -50, 0, 20],
        Array(9).fill(10),
        Array(3).fill(80),
    ]) {
        assert.equal((await metric(samples(changes))).outcome, "inconclusive");
    }
    const sparse = await metric(samples(Array(3).fill(80)));
    assert.match(sparse.reasons.join(" "), /independent/);
    assert.equal(sparse.confidence.low, null);
});

test("direction and provisional metric-specific thresholds apply without gating short p99", async () => {
    for (const [kind, key, change, expected] of [
        ["compile-native", "wallMs", 12, "inconclusive"],
        ["compile-native", "wallMs", 20, "regression"],
        ["rss", "peakRssBytes", 20, "regression"],
        ["compile-node", "executableBytes", 7, "regression"],
        ["http-timing", "throughput", -20, "regression"],
        ["http-timing", "throughput", 20, "improvement"],
        ["http-timing", "p99Ms", 80, "inconclusive"],
    ] as const) {
        const raw = samples(Array(9).fill(0), { kind }).map((s) => ({
            ...s,
            [key]: s.revision === "base" ? 100 : 100 + change,
        }));
        const m = await metric(raw, key);
        assert.equal(m.outcome, expected, `${kind}/${key}`);
        if (key === "p99Ms") {
            assert.equal(m.observational, true);
            assert.equal(m.thresholdPercent, 15);
        }
    }
});

test("missing, invalid and failed pairs cannot be selectively dropped into an improvement", async () => {
    const { compareSamples } = await load();
    for (const invalid of [
        { ok: false, error: "raw body error" },
        { ok: true, cleanupComplete: false },
        { ok: true, timedOut: true },
        { wallMs: null },
        { wallMs: NaN },
        { wallMs: -1 },
        { availability: "unavailable", wallMs: null },
    ]) {
        const raw = samples(Array(9).fill(-40));
        Object.assign(raw[1], invalid);
        const result = compareSamples(raw);
        const m = result.metrics.find((m: any) => m.metric === "wallMs");
        assert.equal(m.outcome, "inconclusive");
        assert.equal(m.counts.paired, 8);
        assert.ok(m.excludedPairs.length);
    }
    const missing = samples(Array(9).fill(-40)).slice(1);
    assert.equal((await metric(missing)).outcome, "inconclusive");
    const duplicate = samples(Array(9).fill(-40));
    duplicate.push({ ...duplicate[0] });
    assert.equal((await metric(duplicate)).outcome, "inconclusive");
    const absent = await metric(samples(Array(9).fill(0)), "peakRssBytes");
    assert.equal(absent, undefined);
    const rss = await metric(
        samples([0], {
            kind: "rss",
            availability: "unavailable",
            peakRssBytes: null,
        }),
        "peakRssBytes",
    );
    assert.equal(rss.outcome, "unavailable");
    assert.equal(rss.base, null);
    assert.equal(compareSamples([]).metrics.length, 0);
});

test("six balanced pairs from a nine-pair plan stay inconclusive without losing measured changes", async () => {
    const { summarizeSamples, measurementPlan, profiles } = await load();
    const { renderComparisonMarkdown } = await load("comparison.mjs");
    const plan = [...measurementPlan(["hello"], profiles.full)].filter(
        (s) => s.kind === "fresh-process" && s.included,
    );
    const raw = plan.slice(0, 12).map((s) => ({
        ...s,
        ok: true,
        cleanupComplete: true,
        wallMs: s.revision === "base" ? 100 : 50,
    }));
    const report = summarizeSamples(raw, plan);
    assert.equal(report.complete, false);
    const m = report.comparisons.metrics[0];
    assert.equal(m.outcome, "inconclusive");
    assert.equal(m.failed, false);
    assert.equal(m.pairedChange.median, -50);
    assert.equal(m.counts.attempted, 6);
    assert.equal(m.counts.planned, 9);
    assert.deepEqual(
        m.excludedPairs.map((p: any) => p.pair),
        plan
            .slice(12)
            .filter((s) => s.position === 0)
            .map((s) => s.pair),
    );
    assert.match(renderComparisonMarkdown(report), /6\/9.*inconclusive/);
    const absent = summarizeSamples([], plan).comparisons.metrics[0];
    assert.equal(absent.outcome, "unavailable");
    assert.equal(absent.failed, false);
    assert.equal(absent.counts.excluded, 9);
    raw[0]!.ok = false;
    assert.equal(
        summarizeSamples(raw, plan).comparisons.metrics[0].failed,
        true,
    );
});

test("timer quantization, missing order and order effects prevent confident decisions", async () => {
    const quantized = samples(Array(9).fill(30)).map((s) => ({
        ...s,
        wallMs: s.wallMs / 100,
        resolutionMs: 1,
    }));
    assert.equal((await metric(quantized)).outcome, "inconclusive");
    const zero = samples(Array(9).fill(30)).map((s) => ({
        ...s,
        wallMs: s.revision === "base" ? 0 : 1,
    }));
    assert.equal((await metric(zero)).outcome, "inconclusive");
    assert.equal(
        (await metric(samples([40, -40, 40, -40, 40, -40, 40, -40, 40])))
            .outcome,
        "inconclusive",
    );
    const noOrder = samples(Array(9).fill(40)).map((s) => ({
        ...s,
        order: undefined,
        position: undefined,
    }));
    assert.match((await metric(noOrder)).reasons.join(" "), /order/);
    const drift = await metric(samples([20, 60, 20, 60, 20, 60, 20, 60, 20]));
    assert.equal(drift.outcome, "inconclusive");
    assert.match(drift.reasons.join(" "), /order/);
});

test("inner iterations count as one process sample and warmups and diagnostics stay separate", async () => {
    const iterations = (value: number) => [
        { warmup: true, wallMs: 99999, result: { execute: 99999 } },
        ...Array.from({ length: 20 }, () => ({
            warmup: false,
            wallMs: value,
            result: { execute: value },
        })),
    ];
    const raw = samples([0], { kind: "in-process" }).map((s) => ({
        ...s,
        iterations: iterations(s.revision === "base" ? 100 : 200),
    }));
    const m = await metric(raw, "repeatedMs");
    assert.equal(m.outcome, "inconclusive");
    assert.equal(m.base.n, 1);
    assert.equal(m.base.median, 100);
    assert.equal(m.counts.paired, 1);
    assert.equal(m.counts.baseInnerIterations, 20);
    const { compareSamples } = await load();
    const result = compareSamples([
        ...samples(Array(9).fill(0)),
        ...samples([9999], { warmup: true }),
        ...samples([9999], {
            kind: "allocations",
            diagnostic: true,
            included: false,
            allocations: 42,
        }),
        ...samples([0], {
            kind: "gc-pauses",
            diagnostic: true,
            included: false,
            availability: "unavailable",
            reason: "no pause telemetry",
        }),
        ...samples([10], {
            kind: "first-invocation",
            pair: null,
            parentPair: 4,
            parentKind: "compile-node",
            included: false,
        }),
    ]);
    assert.equal(result.metrics[0].counts.paired, 9);
    assert.equal(result.diagnostics.length, 4);
    assert.match(JSON.stringify(result.diagnostics), /no pause telemetry/);
    assert.equal(result.firstInvocations.length, 2);
    assert.equal(result.firstInvocations[0].wallMs, 100);
});

test("controls retain absolute broad regressions and report missing coverage explicitly", async () => {
    const { compareSamples } = await load();
    const result = compareSamples([
        ...samples(Array(9).fill(30)),
        ...samples(Array(9).fill(0), { workload: "log-scan" }).map((s) => ({
            ...s,
            phases: {
                execLoop: s.revision === "base" ? 100 : 130,
                replaceAll: s.revision === "base" ? 50 : 65,
            },
        })),
    ]);
    const log = result.controls.find(
        (c: any) => c.name === "log-scan capture / replaceAll",
    );
    assert.equal(log.sensitive.outcome, "regression");
    assert.equal(log.control.outcome, "regression");
    assert.equal(
        result.controls.find((c: any) => c.name === "Acorn / monomorphic")
            .coverage,
        "unavailable",
    );
    assert.equal(
        result.controls.find((c: any) => c.name === "HTTP JSON / bytes")
            .coverage,
        "unavailable",
    );
    assert.equal(
        result.controls.find((c: any) => c.name === "startup").sensitive
            .outcome,
        "regression",
    );
    assert.equal(
        result.controls.find((c: any) => c.name === "size").coverage,
        "unavailable",
    );
});

test("isolated synthetic receipt pipeline preserves non-gating findings and fatal errors", async (t) => {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/regression-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const fixture = resolve("bench/regression/synthetic.mjs");
    for (const [mode, status] of [
        ["unchanged", 0],
        ["slowdown", 0],
        ["failure", 1],
    ] as const) {
        const out = join(dir, mode);
        const run = spawnSync(
            process.execPath,
            [fixture, "--mode", mode, "--out", out],
            { encoding: "utf8" },
        );
        assert.equal(run.status, status, run.stderr);
        const summary = JSON.parse(
            readFileSync(join(out, "summary.json"), "utf8"),
        );
        assert.equal(
            summary.comparisons.metrics[0].outcome,
            mode === "slowdown"
                ? "regression"
                : mode === "failure"
                  ? "unavailable"
                  : "inconclusive",
        );
        assert.equal(summary.complete, mode !== "failure");
        const raw = readFileSync(join(out, "samples.jsonl"), "utf8");
        if (mode === "failure")
            assert.match(raw, /synthetic correctness failure/);
        const md = readFileSync(join(out, "summary.md"), "utf8");
        assert.match(md, /Reporting only/);
        assert.match(md, /median.*IQR/i);
        assert.match(md, /independent/i);
    }
});
