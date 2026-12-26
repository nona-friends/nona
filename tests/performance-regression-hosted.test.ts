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
const dispatch = {
    eventName: "workflow_dispatch",
    repository,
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
    const { calibrationEvidence } = await load();
    const { runSynthetic } = await import(
        pathToFileURL(resolve("bench/regression/synthetic.mjs")).href
    );
    const report = await runSynthetic({
        out: join(scratch(t), "fixture"),
        mode: "unchanged",
    });
    report.revisions = {
        base: { sha: candidate },
        candidate: { sha: candidate },
    };
    report.driver = { sha: driver };
    assert.equal(
        calibrationEvidence(report, { candidate, driver }).observed,
        false,
    );
    // Exercise the native report contract using the small receipt fixture.
    report.synthetic = false;
    const evidence = calibrationEvidence(report, { candidate, driver });
    assert.equal(evidence.observed, true);
    assert.equal(evidence.stabilityEstablished, false);
    assert.equal(evidence.metrics[0].pairedChange.median, 0);
    assert.equal(evidence.metrics[0].pairedChange.min, 0);
    assert.equal(evidence.metrics[0].pairedChange.max, 0);
    report.revisions.base.sha = base;
    assert.equal(
        calibrationEvidence(report, { candidate, driver }).observed,
        false,
    );
    report.revisions = null;
    assert.equal(
        calibrationEvidence(report, { candidate, driver }).observed,
        false,
    );
    report.driver = null;
    assert.equal(calibrationEvidence(report, {}).observed, false);
});

test("offline publication reports improvements, diagnostic availability and original failures", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const { summarizeSamples } = await import(
        pathToFileURL(resolve("bench/regression/protocol.mjs")).href
    );
    const root = scratch(t),
        directory = join(root, "comparison");
    const plan = resolveHostedPlan({
        ...dispatch,
        eventName: "pull_request",
        event: {
            pull_request: { base: { sha: base }, head: { sha: candidate } },
        },
    });
    save(root, "plan.json", plan);
    mkdirSync(directory);
    const samples = [];
    for (let pair = 0; pair < 9; pair++) {
        const order = pair % 2 ? ["candidate", "base"] : ["base", "candidate"];
        for (const [position, revision] of order.entries())
            samples.push({
                workload: "hello",
                kind: "fresh-process",
                cache: "disabled",
                pair,
                order,
                position,
                revision,
                included: true,
                ok: true,
                status: 0,
                wallMs: revision === "base" ? 100 : 50,
            });
    }
    samples.push({
        workload: "hello",
        kind: "gc-pauses",
        revision: "base",
        diagnostic: true,
        included: false,
        availability: "unavailable",
        reason: "No compatible telemetry",
        ok: true,
    });
    const report = {
        ...summarizeSamples(samples),
        complete: false,
        failures: ["original body mismatch"],
        revisions: { base: { sha: base }, candidate: { sha: candidate } },
        driver: { sha: candidate },
    };
    save(directory, "summary.json", report);
    const result = publishHosted(root, { measure: "failure" });
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.ok(result.errors.length);
    assert.match(markdown, /improvement/);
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
    const { runSynthetic } = await import(
        pathToFileURL(resolve("bench/regression/synthetic.mjs")).href
    );
    const root = scratch(t);
    const plan = resolveHostedPlan(dispatch);
    save(root, "plan.json", plan);
    for (const name of [
        "comparison",
        "calibration",
        "synthetic-unchanged",
        "synthetic-slowdown",
    ]) {
        const out = join(root, name);
        const report = await runSynthetic({
            out,
            mode:
                name === "calibration" || name === "synthetic-unchanged"
                    ? "unchanged"
                    : "slowdown",
        });
        if (!name.startsWith("synthetic-")) {
            report.synthetic = false;
            report.revisions = {
                base: { sha: name === "calibration" ? candidate : base },
                candidate: { sha: candidate },
            };
            report.driver = { sha: driver };
            save(out, "summary.json", report);
        }
    }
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
    assert.match(readFileSync(githubSummary, "utf8"), /regression/);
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
    assert.match(markdown, /regression/);
});

test("incomplete checkpoints recover later raw attempts and keep original failure and identity receipts", async (t) => {
    const { resolveHostedPlan, publishHosted } = await load();
    const { runSynthetic } = await import(
        pathToFileURL(resolve("bench/regression/synthetic.mjs")).href
    );
    const { summarizeSamples } = await import(
        pathToFileURL(resolve("bench/regression/protocol.mjs")).href
    );
    const root = scratch(t);
    save(root, "plan.json", resolveHostedPlan(dispatch));
    const out = join(root, "comparison");
    await runSynthetic({ out, mode: "slowdown" });
    save(out, "summary.json", {
        ...summarizeSamples([]),
        complete: false,
        failures: ["original interrupted checkpoint"],
        revisions: { base: { sha: base }, candidate: { sha: candidate } },
        driver: { sha: driver },
    });
    const result = publishHosted(root);
    assert.equal(result.reports.comparison.recovered, true);
    assert.equal(result.reports.comparison.complete, false);
    assert.ok(
        !result.errors.some((e: string) =>
            /comparison: compared revision/.test(e),
        ),
    );
    const markdown = readFileSync(join(root, "summary.md"), "utf8");
    assert.match(markdown, /synthetic-latency.*fresh-process/);
    assert.match(markdown, /original interrupted checkpoint/);
    assert.match(markdown, /regression/);
});
