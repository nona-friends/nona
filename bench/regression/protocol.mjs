import { summarize } from "../lib/stats.mjs";
import { compareSamples } from "./comparison.mjs";
export { compareSamples } from "./comparison.mjs";

export const schemaVersion = 1;
export function hostedIdentity() {
    return {
        runId: process.env.GITHUB_RUN_ID ?? null,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
        runnerEnvironment: process.env.RUNNER_ENVIRONMENT ?? null,
    };
}

export const profiles = Object.freeze({
    pr: Object.freeze({
        runs: 3,
        builds: 1,
        repeatedRuns: 1,
        rssRuns: 1,
        warmups: 1,
        iterations: 3,
        innerWarmups: 1,
        scale: "0.01",
        controlIterations: 20000,
        timeoutSeconds: 60,
        budgetSeconds: 900,
        native: false,
    }),
    full: Object.freeze({
        runs: 9,
        builds: 6,
        repeatedRuns: 6,
        rssRuns: 6,
        warmups: 2,
        iterations: 9,
        innerWarmups: 2,
        scale: "1",
        controlIterations: 1000000,
        timeoutSeconds: 180,
        budgetSeconds: 7200,
        native: true,
    }),
});

export function validateProfile(profile) {
    if (
        !profile ||
        [
            "runs",
            "builds",
            "repeatedRuns",
            "rssRuns",
            "warmups",
            "iterations",
            "innerWarmups",
        ].some(
            (key) =>
                !Number.isInteger(profile[key]) ||
                profile[key] < 1 ||
                profile[key] > 20,
        ) ||
        !(profile.timeoutSeconds > 0 && profile.timeoutSeconds <= 180) ||
        !(
            profile.budgetSeconds > 0 &&
            profile.budgetSeconds <= profiles.full.budgetSeconds
        )
    )
        throw new Error("Invalid bounded measurement profile");
}

// Like calls/measurement-plan.mjs, alternate EVERY adjacent revision pair,
// including warm-ups, preparation and diagnostics. Never run revisions in parallel.
export function* measurementPlan(workloads, profile) {
    validateProfile(profile);
    if (!workloads.length || new Set(workloads).size !== workloads.length)
        throw new Error("Missing or duplicate workloads");
    let pair = 0;
    function* emit(event) {
        const order = pair % 2 ? ["candidate", "base"] : ["base", "candidate"];
        for (const [position, revision] of order.entries())
            yield {
                ...event,
                pair,
                position,
                order,
                revision,
                included: event.included ?? !event.warmup,
            };
        pair++;
    }
    if (profile.native)
        yield* emit({ kind: "bootstrap", included: false, cache: "disabled" });
    for (const workload of workloads) {
        for (const kind of profile.native
            ? ["compile-node", "compile-native"]
            : ["compile-node"])
            for (const cache of ["disabled", "retained"]) {
                for (
                    let sample = 0;
                    sample < profile.warmups + profile.builds;
                    sample++
                ) {
                    yield* emit({
                        workload,
                        kind,
                        cache,
                        sample,
                        warmup: sample < profile.warmups,
                        capturesFirstInvocation: true,
                    });
                }
                for (let sample = 0; sample < profile.rssRuns; sample++)
                    yield* emit({
                        workload,
                        kind: kind + "-rss",
                        compiler: kind,
                        cache,
                        sample,
                        included: true,
                        capturesFirstInvocation: true,
                    });
            }
        yield* emit({
            workload,
            kind: "build-repeated",
            cache: "disabled",
            included: false,
            capturesFirstInvocation: true,
        });
        for (let sample = 0; sample < profile.warmups + profile.runs; sample++)
            yield* emit({
                workload,
                kind: "fresh-process",
                cache: "disabled",
                sample,
                warmup: sample < profile.warmups,
            });
        for (let sample = 0; sample < profile.repeatedRuns; sample++)
            yield* emit({
                workload,
                kind: "in-process",
                cache: "disabled",
                sample,
                included: true,
            });
        for (let sample = 0; sample < profile.rssRuns; sample++)
            yield* emit({
                workload,
                kind: "rss",
                cache: "disabled",
                sample,
                included: true,
            });
    }
}

export function successful(result) {
    return (
        result.status === 0 &&
        !result.error &&
        !result.signal &&
        !result.timedOut &&
        !result.interrupted?.length &&
        result.cleanupComplete === true
    );
}

// Continue the global pair numbering so preparation, HTTP load and diagnostic
// blocks alternate revisions too. Diagnostic data is never a timing input.
export function* extensionPlan(
    httpWorkloads,
    allocationWorkloads,
    profile,
    startPair = 0,
) {
    validateProfile(profile);
    let pair = startPair;
    function* emit(event) {
        const order = pair % 2 ? ["candidate", "base"] : ["base", "candidate"];
        for (const [position, revision] of order.entries())
            yield {
                cache: "disabled",
                ...event,
                pair,
                position,
                order,
                revision,
            };
        pair++;
    }
    for (const workload of httpWorkloads) {
        yield* emit({ workload, kind: "http-build", included: false });
        yield* emit({ workload, kind: "http-first", included: false });
        for (let sample = 0; sample < profile.runs; sample++)
            yield* emit({
                workload,
                kind: "http-timing",
                sample,
                included: true,
            });
        yield* emit({
            workload,
            kind: "http-health",
            included: false,
            diagnostic: true,
        });
    }
    for (const workload of allocationWorkloads)
        yield* emit({
            workload,
            kind: "allocations",
            included: false,
            diagnostic: true,
        });
    yield* emit({
        workload: "runtime",
        kind: "gc-pauses",
        included: false,
        diagnostic: true,
    });
}

export function suitePlan(workloads, httpWorkloads, profile) {
    const plan = [...measurementPlan(workloads, profile)];
    plan.push(
        ...extensionPlan(httpWorkloads, workloads, profile, plan.length / 2),
    );
    return plan;
}

export function syntheticPlan() {
    const plan = [];
    for (let pair = 0; pair < 9; pair++) {
        const order = pair % 2 ? ["candidate", "base"] : ["base", "candidate"];
        for (const [position, revision] of order.entries())
            plan.push({
                workload: "synthetic-latency",
                kind: "fresh-process",
                cache: "disabled",
                pair,
                order,
                position,
                revision,
                included: true,
            });
    }
    return plan;
}

// A matching count alone can hide a missing slot replaced by a duplicate.
export function matchesEvent(sample, event) {
    return (
        event !== undefined &&
        sample.pair === event.pair &&
        sample.position === event.position &&
        sample.revision === event.revision &&
        Array.isArray(sample.order) &&
        sample.order.length === 2 &&
        sample.order.every((r, i) => r === event.order[i]) &&
        sample.workload === event.workload &&
        sample.kind === event.kind &&
        sample.cache === event.cache &&
        sample.sample === event.sample &&
        sample.included === event.included &&
        (sample.warmup ?? false) === (event.warmup ?? false) &&
        (sample.diagnostic ?? false) === (event.diagnostic ?? false)
    );
}

export function unavailable(result) {
    return (
        result.availability === "unavailable" &&
        !result.error &&
        !result.signal &&
        !result.timedOut &&
        !result.interrupted?.length &&
        result.cleanupComplete === true &&
        (result.status == null || result.status === 0)
    );
}

// Keep the original descriptive groups for raw-contract consumers. Independent
// process-level statistical decisions live in the separate comparisons block.
export function summarizeSamples(samples, plan) {
    const groups = new Map();
    const pairs = new Map();
    for (const sample of samples) {
        if (!sample.included || sample.warmup || sample.diagnostic) continue;
        const key = JSON.stringify([
            sample.workload,
            sample.kind,
            sample.cache,
        ]);
        if (!groups.has(key))
            groups.set(key, {
                workload: sample.workload,
                kind: sample.kind,
                cache: sample.cache,
                pairs: [],
                base: {},
                candidate: {},
                confidence: "not-assessed",
                verdict: "inconclusive",
                observationalMetrics:
                    sample.kind === "http-timing" ? ["p99Ms"] : [],
            });
        const pairKey = `${key}/${sample.pair}`;
        const pair = pairs.get(pairKey) ?? { key, records: [] };
        pair.records.push(sample);
        pairs.set(pairKey, pair);
    }
    for (const pair of pairs.values()) {
        const valid =
            pair.records.length === 2 &&
            pair.records.every((s) => s.ok) &&
            new Set(pair.records.map((s) => s.revision)).size === 2;
        if (valid) groups.get(pair.key).pairs.push(pair.records[0].pair);
        pair.valid = valid;
    }
    for (const [key, group] of groups) {
        for (const revision of ["base", "candidate"]) {
            const records = [...pairs.values()]
                .filter((p) => p.key === key && p.valid)
                .flatMap((p) => p.records)
                .filter((s) => s.revision === revision);
            for (const metric of [
                "wallMs",
                "peakRssBytes",
                "executableBytes",
                "throughput",
                "p50Ms",
                "p95Ms",
                "p99Ms",
            ])
                group[revision][metric] =
                    records.some((s) => Number.isFinite(s[metric])) &&
                    !(group.kind === "in-process" && metric === "wallMs")
                        ? summarize(records.map((s) => s[metric]))
                        : null;
            const phases = new Set(
                records.flatMap((s) => Object.keys(s.phases ?? {})),
            );
            group[revision].phases = Object.fromEntries(
                [...phases].map((phase) => [
                    phase,
                    summarize(records.map((s) => s.phases?.[phase])),
                ]),
            );
            const iterations = records
                .flatMap((s) => s.iterations ?? [])
                .filter((s) => !s.warmup);
            group[revision].repeatedMs = iterations.length
                ? summarize(iterations.map((s) => s.wallMs))
                : null;
            group[revision].repeatedPhases = Object.fromEntries(
                [
                    ...new Set(
                        iterations.flatMap((s) => Object.keys(s.result ?? {})),
                    ),
                ]
                    .filter((key) => key !== "check")
                    .map((key) => [
                        key,
                        summarize(iterations.map((s) => s.result?.[key])),
                    ]),
            );
        }
    }
    const scheduled = samples.filter((s) => Number.isInteger(s.pair));
    const planComplete = plan
        ? scheduled.length === plan.length &&
          scheduled.every((s, i) => matchesEvent(s, plan[i]))
        : null;
    return {
        schemaVersion,
        mode: "reporting",
        planComplete,
        complete:
            samples.length > 0 &&
            planComplete !== false &&
            [...pairs.values()].every((pair) => pair.records.length === 2) &&
            samples.every((s) => s.ok || unavailable(s)),
        groups: [...groups.values()],
        comparisons: compareSamples(samples, plan),
    };
}
