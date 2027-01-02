import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

test(
    "Acorn driver preserves the pinned parser and runs the Node oracle",
    {
        skip: !process.env.NONA_REGRESSION_ACORN,
    },
    async (t) => {
        const { prepareWorkloads, pinnedAcornSha256 } = await import(
            pathToFileURL(resolve("bench/regression/workloads.mjs")).href
        );
        const cwd = join(scratch(t), "inputs");
        const workload = prepareWorkloads(cwd, {
            profile: "full",
            acorn: process.env.NONA_REGRESSION_ACORN,
        }).find((item: { id: string }) => item.id === "acorn");
        assert.equal(
            workload.inputHashes[join(cwd, "acorn.mjs")],
            pinnedAcornSha256,
        );
        assert.equal(Object.keys(workload.inputHashes).length, 3);
        const run = spawnSync(process.execPath, [workload.entry], {
            cwd,
            encoding: "utf8",
        });
        assert.equal(run.status, 0, run.stderr);
        assert.ok(JSON.parse(run.stdout).check > 0);
    },
);

const load = () =>
    import(pathToFileURL(resolve("bench/regression/hosted.mjs")).href);
const base = "1".repeat(40),
    candidate = "2".repeat(40),
    driver = "3".repeat(40);
const repository = "nona-friends/nona";
const hosted = {
    runId: "123456",
    runAttempt: "2",
    runnerEnvironment: "github-hosted",
};
const dispatch = {
    eventName: "workflow_dispatch",
    repository,
    hosted,
    workflowSha: driver,
    event: { inputs: { base_sha: base, candidate_sha: candidate } },
};
function scratch(t: any) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work/regression-hosted-test-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}
function save(root: string, file: string, value: any) {
    writeFileSync(join(root, file), JSON.stringify(value));
}

function saveRaw(out: string, samples: any[]) {
    writeFileSync(
        join(out, "samples.jsonl"),
        samples.map((s) => JSON.stringify(s) + "\n").join(""),
    );
}

// Mock the on-disk contracts only. No native workloads or hosted processes run.
async function suiteBundle(root: string, name: string, plan: any, ratio = 1) {
    const { profiles, suitePlan, summarizeSamples } = await import(
        pathToFileURL(resolve("bench/regression/protocol.mjs")).href
    );
    const { requiredWorkloads, requiredHttpWorkloads } = await import(
        pathToFileURL(resolve("bench/regression/workloads.mjs")).href
    );
    const out = join(root, name);
    mkdirSync(out);
    const profile = profiles[plan.profile];
    const events = suitePlan(requiredWorkloads, requiredHttpWorkloads, profile);
    const identity = {
        profile: plan.profile,
        hosted: plan.hosted,
        revisions: {
            base: { sha: name === "calibration" ? plan.candidate : plan.base },
            candidate: { sha: plan.candidate },
        },
        driver: { sha: plan.driver },
    };
    const common = {
        profile: plan.profile,
        hosted: plan.hosted,
        driverSha: plan.driver,
        ok: true,
        cleanupComplete: true,
    };
    const samples: any[] = requiredWorkloads.map((workload: string) => ({
        ...common,
        workload,
        kind: "oracle",
        included: false,
    }));
    for (const e of events) {
        const revision = e.revision === "base" ? "base" : "candidate";
        const wallMs = revision === "base" ? 100 : 100 * ratio;
        const s = {
            ...e,
            ...common,
            revisionSha: identity.revisions[revision].sha,
            wallMs,
            executableBytes: 100,
            peakRssBytes: 100,
            throughput: 100,
            p50Ms: 1,
            p95Ms: 2,
            p99Ms: 3,
        };
        if (e.kind === "in-process")
            s.iterations = Array.from(
                { length: profile.innerWarmups + profile.iterations },
                (_, i) => ({ warmup: i < profile.innerWarmups, wallMs }),
            );
        if (e.diagnostic) {
            s.availability = "unavailable";
            s.reason = "No compatible telemetry";
        }
        if (e.capturesFirstInvocation)
            samples.push({
                ...s,
                kind: "first-invocation",
                parentKind: e.kind,
                parentPair: e.pair,
                pair: null,
                included: false,
            });
        samples.push(s);
    }
    const report = {
        ...summarizeSamples(samples, events),
        ...identity,
        expectedSamples: events.length,
        recordedSamples: events.length,
        failures: [],
    };
    const environment = {
        ...identity,
        plannedSamples: events.length,
        complete: true,
    };
    save(out, "summary.json", report);
    save(out, "environment.json", environment);
    saveRaw(out, samples);
    return { out, report, environment, samples };
}

async function fixtureBundle(root: string, scenario: string) {
    const { syntheticPlan, summarizeSamples } = await import(
        pathToFileURL(resolve("bench/regression/protocol.mjs")).href
    );
    const out = join(root, "synthetic-" + scenario);
    mkdirSync(out);
    const events = syntheticPlan();
    const identity = {
        synthetic: true,
        scenario,
        hosted,
        profile: "full",
        source: "measured-child-processes",
    };
    const samples = events.map((s: any) => ({
        ...s,
        ...identity,
        ok: true,
        cleanupComplete: true,
        wallMs:
            scenario === "slowdown" && s.revision === "candidate" ? 150 : 100,
    }));
    const report = {
        ...summarizeSamples(samples, events),
        ...identity,
        expectedOutcome:
            scenario === "slowdown" ? "regression" : "inconclusive",
        validationPassed: true,
    };
    save(out, "summary.json", report);
    saveRaw(out, samples);
    return { out, report, samples };
}

test("hosted plans use exact event SHAs and keep the workflow and driver identities separate", async () => {
    const { resolveHostedPlan } = await load();
    const pr = resolveHostedPlan({
        eventName: "pull_request",
        repository,
        workflowSha: driver,
        event: {
            pull_request: { base: { sha: base }, head: { sha: candidate } },
        },
    });
    assert.equal(pr.base, base);
    assert.equal(pr.candidate, candidate);
    assert.equal(pr.driver, candidate);
    assert.equal(pr.workflow, driver);
    assert.equal(pr.profile, "pr");
    assert.equal(pr.calibration, false);
    const manual = resolveHostedPlan(dispatch);
    assert.deepEqual(manual.hosted, hosted);
    assert.equal(manual.driver, driver);
    assert.equal(manual.candidate, candidate);
    assert.equal(manual.profile, "full");
    assert.equal(manual.calibration, true);
    const scheduled = resolveHostedPlan({
        eventName: "schedule",
        repository,
        workflowSha: driver,
        previousSha: base,
    });
    assert.equal(scheduled.base, base);
    assert.equal(scheduled.candidate, driver);
});

test("the regression workflow can validate both profiles on its own draft", async () => {
    const { resolveHostedPlan } = await load();
    const head = {
        sha: candidate,
        ref: "nona/issue-741",
        repo: { full_name: repository },
    };
    const pr = { draft: true, base: { sha: base }, head };
    const plan = (pull_request: typeof pr, profile: string) =>
        resolveHostedPlan({
            eventName: "pull_request",
            event: { pull_request },
            workflowSha: driver,
            repository,
            profile,
        });
    assert.equal(plan(pr, "pr").calibration, false);
    const full = plan(pr, "full");
    assert.equal(full.profile, "full");
    assert.equal(full.calibration, true);
    assert.equal(full.base, base);
    assert.equal(full.candidate, candidate);
    assert.equal(full.driver, candidate);
    assert.equal(full.workflow, driver);
    for (const other of [
        { ...pr, draft: false },
        { ...pr, head: { ...head, ref: "other" } },
        { ...pr, head: { ...head, repo: { full_name: "fork/nona" } } },
    ])
        assert.throws(() => plan(other, "full"), /profile/);
    assert.throws(() => plan(pr, "unknown"), /profile/);
    assert.throws(
        () => resolveHostedPlan({ ...dispatch, profile: "pr" }),
        /profile/,
    );
});

test("the regression workflow stops measurements on failure and retains partial evidence", () => {
    const workflow = readFileSync(
        ".github/workflows/performance-regression.yml",
        "utf8",
    ).replaceAll("\r\n", "\n");
    const steps = workflow.split(/^ +- name: /m);
    for (const id of ["calibrate", "unchanged", "slowdown"]) {
        const step = steps.find((s) => s.includes("id: " + id + "\n"));
        assert.ok(step, id);
        assert.match(step, /^ +if: success\(\)(?: && .*)?\s*$/m);
    }
    for (const name of ["Publish complete", "Retain summaries"])
        assert.match(
            steps.find((s) => s.startsWith(name)) ?? "",
            /^ +if: always\(\)\s*$/m,
        );
});

test("hosted plans reject mutable, missing or shell-like revisions before checkout", async () => {
    const { resolveHostedPlan } = await load();
    for (const value of [
        "main",
        "v0.47.0",
        "123abcd",
        "$(touch bad)",
        "",
        null,
    ]) {
        assert.throws(
            () =>
                resolveHostedPlan({
                    ...dispatch,
                    event: {
                        inputs: { base_sha: value, candidate_sha: candidate },
                    },
                }),
            /immutable.*SHA/i,
        );
    }
    assert.throws(
        () =>
            resolveHostedPlan({
                ...dispatch,
                eventName: "pull_request_target",
            }),
        /event/i,
    );
});

test("publication preserves truncated evidence and never calls preparation failure an improvement", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    save(root, "plan.json", resolveHostedPlan(dispatch));
    mkdirSync(join(root, "comparison"));
    const raw = '{"included":false}\n{"interrupted":';
    writeFileSync(join(root, "comparison/samples.jsonl"), raw);
    const publication = publishHosted(root, {
        build: "failure",
        measure: "skipped",
    });
    assert.ok(publication.errors.length);
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.match(markdown, /incomplete|unavailable/i);
    assert.match(markdown, /truncated|malformed/i);
    assert.match(markdown, /build.*failure/i);
    assert.match(markdown, new RegExp(`commit/${base}`));
    assert.match(markdown, new RegExp(`commit/${candidate}`));
    assert.match(markdown, new RegExp(`commit/${driver}`));
    assert.equal(
        readFileSync(join(root, "comparison/samples.jsonl"), "utf8"),
        raw,
    );
    assert.doesNotMatch(markdown, /Outcome: improvement/);
});

test("calibration reports measured spread and refuses mismatched or missing identities", async (t) => {
    const { resolveHostedPlan, publishHosted, calibrationEvidence } =
        await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { report } = await suiteBundle(root, "calibration", plan);
    // A summary by itself has no verified raw coverage.
    assert.equal(calibrationEvidence(report, plan).observed, false);
    publishHosted(root);
    const evidence = JSON.parse(
        readFileSync(join(root, "calibration.json"), "utf8"),
    );
    assert.equal(evidence.observed, true);
    assert.equal(evidence.stabilityEstablished, false);
    assert.equal(evidence.metrics[0].pairedChange.median, 0);
    assert.equal(evidence.metrics[0].pairedChange.min, 0);
    assert.equal(evidence.metrics[0].pairedChange.max, 0);
    report.verifiedSamples = report.recordedSamples;
    assert.equal(calibrationEvidence(report, plan).observed, true);
    report.synthetic = true;
    assert.equal(calibrationEvidence(report, plan).observed, false);
    report.synthetic = false;
    report.revisions.base.sha = base;
    assert.equal(calibrationEvidence(report, plan).observed, false);
    report.revisions = null;
    assert.equal(calibrationEvidence(report, plan).observed, false);
    report.driver = null;
    assert.equal(calibrationEvidence(report, {}).observed, false);
});

test("offline publication reports improvements, diagnostic availability and original failures", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { out, report } = await suiteBundle(root, "comparison", plan, 0.5);
    save(out, "summary.json", {
        ...report,
        complete: false,
        failures: ["original body mismatch"],
    });
    const result = publishHosted(root, { measure: "failure" });
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.ok(result.errors.length);
    assert.match(markdown, /hello.*fresh-process.*9\/9.*improvement/);
    assert.match(markdown, /No compatible telemetry/);
    assert.match(markdown, /original body mismatch/);
    assert.match(markdown, /incomplete/i);
    assert.match(markdown, /Controls/);
    assert.match(markdown, /95%/);
});

test("publication can diagnose a missing checkout or plan without hiding the failure", async (t) => {
    const { publishHosted } = await load();
    const root = scratch(t);
    const result = publishHosted(root, { checkout: "failure" });
    assert.ok(result.errors.length);
    assert.match(
        readFileSync(join(root, "summary.md"), "utf8"),
        /checkout.*failure/,
    );
});

test("offline CLI republishes a complete bundle without gating on a detected slowdown", async (t) => {
    const { resolveHostedPlan } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    await suiteBundle(root, "comparison", plan, 1.5);
    await suiteBundle(root, "calibration", plan);
    await fixtureBundle(root, "unchanged");
    await fixtureBundle(root, "slowdown");
    const githubSummary = join(root, "github-summary.md");
    const result = spawnSync(
        process.execPath,
        [resolve("bench/regression/hosted.mjs"), "publish", root],
        {
            encoding: "utf8",
            env: {
                ...process.env,
                GITHUB_STEP_SUMMARY: githubSummary,
                STEP_OUTCOMES: JSON.stringify({
                    measure: { outcome: "success", conclusion: "success" },
                }),
            },
        },
    );
    assert.equal(result.status, 0, result.stderr);
    const publication = JSON.parse(
        readFileSync(join(root, "publication.json"), "utf8"),
    );
    assert.deepEqual(publication.errors, []);
    assert.equal(publication.outcomes.measure, "success");
    assert.equal(
        JSON.parse(readFileSync(join(root, "calibration.json"), "utf8"))
            .observed,
        true,
    );
    assert.match(
        readFileSync(githubSummary, "utf8"),
        /hello.*fresh-process.*9\/9.*regression/,
    );
    assert.equal(
        readFileSync(githubSummary, "utf8"),
        readFileSync(join(root, "summary.md"), "utf8"),
    );
    const offlineEnvironment = { ...process.env };
    delete offlineEnvironment.STEP_OUTCOMES;
    delete offlineEnvironment.GITHUB_STEP_SUMMARY;
    const offline = spawnSync(
        process.execPath,
        [resolve("bench/regression/hosted.mjs"), "publish", root],
        {
            encoding: "utf8",
            env: offlineEnvironment,
        },
    );
    assert.equal(offline.status, 0, offline.stderr);
    assert.equal(
        JSON.parse(readFileSync(join(root, "publication.json"), "utf8"))
            .outcomes.measure,
        "success",
    );
});

test("a malformed comparison object cannot prevent publication of the remaining partial evidence", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    save(root, "plan.json", resolveHostedPlan(dispatch));
    mkdirSync(join(root, "comparison"));
    save(root, "comparison/summary.json", {
        complete: true,
        comparisons: { metrics: [null] },
    });
    const result = publishHosted(root);
    assert.ok(result.errors.some((e: string) => /malformed|render/i.test(e)));
    assert.match(
        readFileSync(join(root, "summary.md"), "utf8"),
        /incomplete|unavailable/i,
    );
    assert.equal(
        readFileSync(join(root, "comparison/summary.json"), "utf8"),
        '{"complete":true,"comparisons":{"metrics":[null]}}',
    );
});

test("publication isolates invalid raw record shapes and null environments from other reports", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const { runSynthetic } = await import(
        pathToFileURL(resolve("bench/regression/synthetic.mjs")).href
    );
    const root = scratch(t);
    save(root, "plan.json", resolveHostedPlan(dispatch));
    mkdirSync(join(root, "comparison"));
    writeFileSync(
        join(root, "comparison/samples.jsonl"),
        'null\n{"kind":"in-process","included":true,"iterations":{}}\n',
    );
    save(root, "comparison/environment.json", null);
    await runSynthetic({
        out: join(root, "synthetic-slowdown"),
        mode: "slowdown",
    });
    const result = publishHosted(root);
    assert.ok(
        result.errors.some((e: string) => /record.*1|record.*2/i.test(e)),
    );
    assert.ok(result.errors.some((e: string) => /environment/i.test(e)));
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.match(markdown, /synthetic-slowdown/);
    assert.match(markdown, /deterministic-receipts/);
    assert.equal(result.reports["synthetic-slowdown"].validationPassed, false);
});

test("incomplete checkpoints recover later raw attempts and keep original failure and identity receipts", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { out, report } = await suiteBundle(root, "comparison", plan, 1.5);
    save(out, "summary.json", {
        ...report,
        complete: false,
        recordedSamples: 0,
        comparisons: { ...report.comparisons, metrics: [] },
        failures: ["original interrupted checkpoint"],
    });
    const result = publishHosted(root);
    assert.equal(result.reports.comparison.recovered, true);
    assert.equal(result.reports.comparison.complete, false);
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.match(markdown, /hello.*fresh-process.*9\/9.*regression/);
    assert.match(markdown, /original interrupted checkpoint/);
});

test("complete summaries require the planned profile, hosted run and attempt", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const draft = {
        ...dispatch,
        eventName: "pull_request",
        event: {
            pull_request: {
                draft: true,
                base: { sha: base },
                head: {
                    sha: candidate,
                    ref: "nona/issue-741",
                    repo: { full_name: repository },
                },
            },
        },
    };
    const pr = resolveHostedPlan(draft);
    const plan = resolveHostedPlan({ ...draft, profile: "full" });
    save(root, "plan.json", plan);
    await suiteBundle(root, "comparison", pr);
    const { out, environment, report } = await suiteBundle(
        root,
        "calibration",
        plan,
    );
    for (const other of [
        { ...hosted, runId: "456" },
        { ...hosted, runAttempt: "1" },
        { ...hosted, runAttempt: null },
        { ...hosted, runnerEnvironment: "self-hosted" },
    ]) {
        save(out, "environment.json", { ...environment, hosted: other });
        const result = publishHosted(root);
        assert.equal(result.reports.comparison.complete, false);
        assert.equal(result.reports.calibration.complete, false);
        assert.equal(
            JSON.parse(readFileSync(join(root, "calibration.json"), "utf8"))
                .observed,
            false,
        );
    }
    save(out, "environment.json", environment);
    save(out, "summary.json", { ...report, profile: "pr" });
    assert.equal(publishHosted(root).reports.calibration.complete, false);
    save(out, "summary.json", report);
    rmSync(join(out, "environment.json"));
    assert.equal(publishHosted(root).reports.calibration.complete, false);
    save(root, "plan.json", pr);
    assert.equal(publishHosted(root).reports.comparison.complete, true);
});

test("complete publication rejects failed checkpoint diagnostics despite healthy raw samples", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { out, report } = await suiteBundle(root, "comparison", plan);
    assert.equal(publishHosted(root).reports.comparison.complete, true);
    Object.assign(report.comparisons.diagnostics[0], {
        ok: false,
        availability: "failed",
        error: "diagnostic crashed",
    });
    save(out, "summary.json", report);
    assert.equal(publishHosted(root).reports.comparison.complete, false);
    assert.match(
        readFileSync(join(root, "summary.md"), "utf8"),
        /summary diagnostics disagree with raw evidence/,
    );
});

test("complete publication checks raw slots even when the recorded counts match", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { out, samples, report } = await suiteBundle(
        root,
        "comparison",
        plan,
        0.5,
    );
    const fresh = samples.filter(
        (s) =>
            s.workload === "hello" && s.kind === "fresh-process" && s.included,
    );
    const missing = fresh.slice(12);
    saveRaw(
        out,
        samples.filter((s) => !missing.includes(s)),
    );
    assert.equal(publishHosted(root).reports.comparison.complete, false);
    assert.match(
        readFileSync(join(root, "summary.md"), "utf8"),
        /hello.*fresh-process.*6\/9.*inconclusive/,
    );
    // Substitute another excluded warm-up so all metric summaries still match.
    const warmups = samples.filter(
        (s) => s.kind === "fresh-process" && s.warmup,
    );
    saveRaw(
        out,
        samples.map((s) => (s === warmups[0] ? warmups[1] : s)),
    );
    assert.equal(publishHosted(root).reports.comparison.complete, false);
    saveRaw(out, samples);
    save(out, "summary.json", { ...report, recordedSamples: 0 });
    assert.equal(publishHosted(root).reports.comparison.complete, false);
    save(out, "summary.json", report);
    rmSync(join(out, "samples.jsonl"));
    assert.equal(publishHosted(root).reports.comparison.complete, false);
    assert.doesNotMatch(
        readFileSync(join(root, "summary.md"), "utf8"),
        /hello.*fresh-process.*improvement/,
    );
});

test("recovery excludes wrong and unidentified revision or driver receipts from inference", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    const { out, samples, report } = await suiteBundle(
        root,
        "comparison",
        plan,
        1.5,
    );
    save(out, "summary.json", {
        ...report,
        complete: false,
        failures: ["original interruption"],
    });
    const fresh = samples.filter(
        (s) =>
            s.workload === "hello" &&
            s.kind === "fresh-process" &&
            s.included &&
            s.revision === "base",
    );
    fresh[0].revisionSha = candidate;
    delete fresh[1].revisionSha;
    fresh[2].driverSha = base;
    delete fresh[3].driverSha;
    fresh[4].hosted = { ...hosted, runAttempt: "1" };
    saveRaw(out, samples);
    const result = publishHosted(root);
    assert.equal(result.reports.comparison.complete, false);
    assert.equal(
        result.errors.filter((e: string) =>
            /comparison: raw record.*provenance/.test(e),
        ).length,
        5,
    );
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.match(markdown, /hello.*fresh-process.*4\/9.*inconclusive/);
    assert.match(markdown, /acorn.*fresh-process.*9\/9.*regression/);
    assert.match(markdown, /original interruption/);
});

test("hosted fixture validation checks scenario, source and recomputed outcome", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const root = scratch(t);
    save(root, "plan.json", resolveHostedPlan(dispatch));
    const unchanged = await fixtureBundle(root, "unchanged");
    const { out, report, samples } = await fixtureBundle(root, "slowdown");
    const passed = () => {
        const { reports } = publishHosted(root);
        assert.equal(reports["synthetic-unchanged"].validationPassed, true);
        return reports["synthetic-slowdown"].validationPassed;
    };
    save(out, "summary.json", unchanged.report);
    saveRaw(out, unchanged.samples);
    assert.equal(passed(), false);
    save(out, "summary.json", report);
    saveRaw(
        out,
        samples.map((s: any) => ({ ...s, wallMs: 100 })),
    );
    assert.equal(passed(), false);
    saveRaw(out, samples);
    for (const invalid of [
        { source: "deterministic-receipts" },
        { expectedOutcome: "inconclusive" },
        { profile: "pr" },
        { synthetic: false },
        { hosted: { ...hosted, runId: "888" } },
    ]) {
        save(out, "summary.json", { ...report, ...invalid });
        assert.equal(passed(), false);
    }
    save(out, "summary.json", report);
    assert.equal(passed(), true);

    // An unusable pair also produces "inconclusive" in the unchanged case.
    const { syntheticPlan, summarizeSamples } = await import(
        pathToFileURL(resolve("bench/regression/protocol.mjs")).href
    );
    unchanged.samples[0].wallMs = null;
    saveRaw(unchanged.out, unchanged.samples);
    save(unchanged.out, "summary.json", {
        ...unchanged.report,
        ...summarizeSamples(unchanged.samples, syntheticPlan()),
    });
    const result = publishHosted(root);
    assert.equal(result.reports["synthetic-unchanged"].validationPassed, false);
});
