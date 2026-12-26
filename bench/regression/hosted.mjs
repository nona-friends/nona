// Hosted event planning and offline publication. Never executes compared code.
import { execFileSync } from "node:child_process";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
    hostedIdentity,
    matchesEvent,
    profiles,
    suitePlan,
    summarizeSamples,
    syntheticPlan,
    unavailable,
} from "./protocol.mjs";
import { healthy, renderComparisonMarkdown } from "./comparison.mjs";
import { requiredHttpWorkloads, requiredWorkloads } from "./workloads.mjs";

const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const text = (value) =>
    String(typeof value === "string" ? value : JSON.stringify(value))
        .replaceAll("|", "\\|")
        .replaceAll("\n", " ")
        .replaceAll("<", "&lt;");
const immutable = (value) => {
    if (!/^[0-9a-f]{40}$/.test(value ?? ""))
        throw new Error(
            "Expected an explicit immutable 40-character commit SHA",
        );
    return value;
};

export function resolveHostedPlan({
    eventName,
    event = {},
    workflowSha,
    repository,
    previousSha,
    hosted = hostedIdentity(),
    profile = eventName === "pull_request" ? "pr" : "full",
}) {
    let base, candidate;
    if (eventName === "pull_request") {
        base = event.pull_request?.base?.sha;
        candidate = event.pull_request?.head?.sha;
    } else if (eventName === "workflow_dispatch") {
        base = event.inputs?.base_sha;
        candidate = event.inputs?.candidate_sha;
    } else if (eventName === "schedule") {
        base = previousSha;
        candidate = workflowSha;
    } else throw new Error("Unsupported performance workflow event");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? ""))
        throw new Error("Invalid repository identity");
    const pr = event.pull_request;
    const validationDraft =
        pr?.draft === true &&
        pr.head?.repo?.full_name === repository &&
        pr.head?.ref === "nona/issue-741";
    if (
        eventName === "pull_request"
            ? profile !== "pr" && !(profile === "full" && validationDraft)
            : profile !== "full"
    )
        throw new Error("Invalid profile for this event");
    return {
        schemaVersion: 1,
        mode: "reporting",
        event: eventName,
        repository,
        base: immutable(base),
        candidate: immutable(candidate),
        driver: immutable(
            eventName === "pull_request" ? candidate : workflowSha,
        ),
        workflow: immutable(workflowSha),
        hosted,
        profile,
        calibration: profile === "full",
        scheduleBaseline:
            eventName === "schedule"
                ? "first parent of the scheduled commit"
                : null,
        thresholds: "provisional; stability not established",
    };
}

function validHostedPlan(plan) {
    return (
        Object.hasOwn(profiles, plan.profile) &&
        plan.calibration === (plan.profile === "full") &&
        plan.hosted?.runnerEnvironment === "github-hosted" &&
        /^[1-9]\d*$/.test(plan.hosted.runId) &&
        /^[1-9]\d*$/.test(plan.hosted.runAttempt)
    );
}

function sameRun(receipt, plan) {
    const expected = plan.hosted;
    return (
        validHostedPlan(plan) &&
        receipt?.profile === plan.profile &&
        receipt.hosted?.runnerEnvironment === expected.runnerEnvironment &&
        receipt.hosted.runId === expected.runId &&
        receipt.hosted.runAttempt === expected.runAttempt
    );
}

function suiteIdentity(receipt, plan, base) {
    return (
        sameRun(receipt, plan) &&
        receipt.synthetic !== true &&
        receipt.revisions?.base?.sha === base &&
        receipt.revisions?.candidate?.sha === plan.candidate &&
        receipt.driver?.sha === plan.driver &&
        [base, plan.candidate, plan.driver].every((sha) =>
            /^[0-9a-f]{40}$/.test(sha),
        )
    );
}

function fixtureIdentity(receipt, plan, scenario) {
    return (
        sameRun(receipt, plan) &&
        receipt.synthetic === true &&
        receipt.source === "measured-child-processes" &&
        receipt.scenario === scenario
    );
}

export function calibrationEvidence(report, plan) {
    const identical =
        /^[0-9a-f]{40}$/.test(plan.candidate ?? "") &&
        /^[0-9a-f]{40}$/.test(plan.driver ?? "") &&
        report.revisions?.base?.sha === plan.candidate &&
        report.revisions?.candidate?.sha === plan.candidate &&
        report.driver?.sha === plan.driver;
    return {
        observed:
            identical &&
            plan.profile === "full" &&
            suiteIdentity(report, plan, plan.candidate) &&
            report.complete === true &&
            report.verifiedSamples > 0 &&
            report.verifiedSamples === report.expectedSamples &&
            report.verifiedSamples === report.recordedSamples,
        identicalRevision: identical,
        complete: report.complete === true,
        stabilityEstablished: false,
        policy: "Provisional thresholds; a single same-runner calibration cannot establish stability or an experiment-wide false-positive rate.",
        metrics: (report.comparisons?.metrics ?? []).map((m) => ({
            workload: m.workload,
            kind: m.kind,
            cache: m.cache,
            metric: m.metric,
            base: m.base,
            candidate: m.candidate,
            pairedChange: m.pairedChange,
            counts: m.counts,
            order: m.order,
            confidence: m.confidence,
            outcome: m.outcome,
            reasons: m.reasons,
            failed: m.failed,
            thresholdPercent: m.thresholdPercent,
            observational: m.observational,
        })),
    };
}

function matchesReceipt(sample, events, plan, base, scenario) {
    if (sample.kind !== "oracle" && ![0, 1].includes(sample.position))
        return false;
    if (scenario) {
        if (!fixtureIdentity(sample, plan, scenario)) return false;
    } else {
        if (
            !sameRun(sample, plan) ||
            sample.synthetic === true ||
            sample.driverSha !== plan.driver
        )
            return false;
        // The common Node oracle has no compared revision.
        if (sample.kind === "oracle")
            return (
                !sample.included &&
                sample.pair == null &&
                sample.revision == null &&
                requiredWorkloads.includes(sample.workload)
            );
        if (
            !["base", "candidate"].includes(sample.revision) ||
            sample.revisionSha !==
                (sample.revision === "base" ? base : plan.candidate)
        )
            return false;
        if (sample.kind === "first-invocation") {
            if (!Number.isInteger(sample.parentPair)) return false;
            const parent = events[2 * sample.parentPair + sample.position];
            return (
                sample.pair === null &&
                !sample.included &&
                parent?.capturesFirstInvocation === true &&
                matchesEvent(
                    {
                        ...sample,
                        pair: sample.parentPair,
                        kind: sample.parentKind,
                        included: parent.included,
                    },
                    parent,
                )
            );
        }
    }
    return (
        Number.isInteger(sample.pair) &&
        matchesEvent(sample, events[2 * sample.pair + sample.position])
    );
}

// Oracles and first launches are additional receipts outside planned pair counts.
function hasSupportingReceipts(samples, events) {
    const oracles = new Set(requiredWorkloads);
    const launches = new Set();
    for (const sample of samples) {
        if (sample.kind === "oracle") {
            if (!oracles.delete(sample.workload)) return false;
        } else if (sample.kind === "first-invocation") {
            const slot = 2 * sample.parentPair + sample.position;
            if (launches.has(slot)) return false;
            launches.add(slot);
        } else {
            const slot = 2 * sample.pair + sample.position;
            if (
                events[slot].capturesFirstInvocation &&
                sample.ok &&
                !unavailable(sample) &&
                !launches.delete(slot)
            )
                return false;
        }
    }
    return oracles.size === 0 && launches.size === 0;
}

const object = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);

function* rawRecords(directory, errors) {
    const file = join(directory, "samples.jsonl");
    if (!existsSync(file)) {
        errors.push(`Unavailable raw samples in ${directory}`);
        return;
    }
    const lines = readFileSync(file, "utf8").split("\n");
    for (const [index, line] of lines.entries()) {
        if (!line.trim()) continue;
        try {
            const sample = JSON.parse(line);
            if (
                !object(sample) ||
                typeof sample.kind !== "string" ||
                typeof sample.included !== "boolean" ||
                (sample.iterations != null &&
                    (!Array.isArray(sample.iterations) ||
                        !sample.iterations.every(object)))
            )
                throw new Error("Invalid raw record shape");
            yield { sample, number: index + 1 };
        } catch {
            errors.push(
                `Malformed or truncated raw record ${index + 1} in ${directory}`,
            );
        }
    }
}

// Rebuild even a "complete" checkpoint from its raw evidence. A killed
// driver can leave a stale summary or an incomplete final JSONL line.
function readReport(directory, name, plan, errors) {
    const read = (file) =>
        JSON.parse(readFileSync(join(directory, file), "utf8"));
    let checkpoint;
    if (existsSync(join(directory, "summary.json"))) {
        try {
            const report = read("summary.json");
            if (!Array.isArray(report.comparisons?.metrics))
                throw new Error("Missing comparison metrics");
            if (
                report.failures !== undefined &&
                !Array.isArray(report.failures)
            )
                throw new Error("Invalid failure receipts");
            // Validate the rendering contract before accepting a completed report.
            // A corrupt object must not prevent other evidence from publishing.
            renderComparisonMarkdown(report);
            checkpoint = report;
        } catch (e) {
            errors.push(`Malformed summary in ${directory}: ${e.message}`);
        }
    } else errors.push(`Unavailable summary in ${directory}`);
    const scenario = name.startsWith("synthetic-")
        ? name.slice("synthetic-".length)
        : null;
    const base = name === "calibration" ? plan.candidate : plan.base;
    const events = scenario
        ? syntheticPlan()
        : Object.hasOwn(profiles, plan.profile)
          ? suitePlan(
                requiredWorkloads,
                requiredHttpWorkloads,
                profiles[plan.profile],
            )
          : [];
    let environment;
    if (!scenario) {
        try {
            environment = read("environment.json");
            if (!object(environment))
                throw new Error("Invalid environment shape");
        } catch (e) {
            errors.push(
                `Unavailable or malformed environment in ${directory}: ${e.message}`,
            );
        }
    }
    const trusted = scenario
        ? !checkpoint || fixtureIdentity(checkpoint, plan, scenario)
        : events.length > 0 &&
          suiteIdentity(environment, plan, base) &&
          (!checkpoint || suiteIdentity(checkpoint, plan, base));
    if (!trusted)
        errors.push(
            scenario
                ? `${name}: hosted fixture scenario, source, profile or run identity unavailable/mismatched`
                : `${name}: profile, hosted run/attempt, revision or driver identity unavailable/mismatched`,
        );
    const samples = [];
    const failures = [...(checkpoint?.failures ?? [])];
    for (const { sample, number } of rawRecords(directory, errors)) {
        if (!healthy(sample)) failures.push(sample);
        if (!trusted) continue;
        if (
            (sample.ok === true && sample.cleanupComplete !== true) ||
            !matchesReceipt(sample, events, plan, base, scenario)
        ) {
            errors.push(
                `${name}: raw record ${number} has missing or mismatched provenance, cleanup or planned slot`,
            );
            continue;
        }
        samples.push(sample);
    }
    const statistics = summarizeSamples(samples, events);
    const verifiedSamples = samples.filter((s) =>
        Number.isInteger(s.pair),
    ).length;
    if (
        !statistics.planComplete ||
        (!scenario &&
            (environment?.plannedSamples !== events.length ||
                checkpoint?.expectedSamples !== events.length ||
                checkpoint?.recordedSamples !== events.length))
    )
        errors.push(
            `${name}: incomplete or inconsistent planned sample coverage (${verifiedSamples}/${events.length})`,
        );
    if (
        !scenario &&
        trusted &&
        statistics.complete &&
        !hasSupportingReceipts(samples, events)
    )
        errors.push(`${name}: missing or duplicate oracle or first invocation`);
    if (
        checkpoint?.complete === true &&
        !isDeepStrictEqual(
            checkpoint.comparisons.metrics,
            statistics.comparisons.metrics,
        )
    )
        errors.push(`${name}: summary metrics disagree with raw evidence`);
    if (
        checkpoint?.complete === true &&
        !isDeepStrictEqual(
            checkpoint.comparisons.diagnostics,
            statistics.comparisons.diagnostics,
        )
    )
        errors.push(`${name}: summary diagnostics disagree with raw evidence`);
    const complete =
        checkpoint?.complete === true &&
        (scenario !== null || environment?.complete === true) &&
        statistics.complete &&
        !failures.length &&
        !errors.length;
    const expected = scenario === "slowdown" ? "regression" : "inconclusive";
    const metric = statistics.comparisons.metrics[0];
    return {
        ...checkpoint,
        ...statistics,
        complete,
        recovered: !complete,
        verifiedSamples,
        revisions: checkpoint?.revisions ?? environment?.revisions,
        driver: checkpoint?.driver ?? environment?.driver,
        failures,
        validationPassed:
            scenario !== null &&
            complete &&
            checkpoint.validationPassed === true &&
            checkpoint.expectedOutcome === expected &&
            metric?.metric === "wallMs" &&
            metric.counts.paired === events.length / 2 &&
            metric.outcome === expected,
    };
}

export function publishHosted(root, outcomes = {}) {
    root = resolve(root);
    mkdirSync(root, { recursive: true });
    const errors = [],
        reports = {};
    let plan = {};
    try {
        plan = JSON.parse(readFileSync(join(root, "plan.json"), "utf8")) ?? {};
        if (!validHostedPlan(plan))
            errors.push(
                "Invalid or missing hosted run, attempt or profile in plan",
            );
    } catch (e) {
        errors.push(`Unavailable plan: ${e.message}`);
    }
    const link = (sha) =>
        /^[0-9a-f]{40}$/.test(sha ?? "")
            ? `[${sha}](https://github.com/${plan.repository}/commit/${sha})`
            : "unavailable";
    const lines = [
        "# Hosted performance regression report",
        "",
        "Reporting only. Thresholds are provisional; measurement stability is not established.",
        `Base: ${link(plan.base)} · Candidate: ${link(plan.candidate)}`,
        `Driver: ${link(plan.driver)} · Workflow source: ${link(plan.workflow)}`,
        `Profile: ${plan.profile ?? "unavailable"}. OS caches and shared-runner contention are uncontrolled.`,
        "",
        "## Step outcomes",
        "",
        "| Step | Outcome |",
        "| --- | --- |",
        ...Object.entries(outcomes).map(
            ([key, value]) => `| ${text(key)} | ${text(value)} |`,
        ),
        "",
    ];
    for (const [key, value] of Object.entries(outcomes))
        if (["failure", "cancelled"].includes(value))
            errors.push(`${key}: ${value}`);
    const names = [
        "comparison",
        ...(plan.profile === "full" ? ["calibration"] : []),
        "synthetic-unchanged",
        "synthetic-slowdown",
    ];
    for (const name of names) {
        const localErrors = [];
        let report;
        try {
            report = readReport(join(root, name), name, plan, localErrors);
        } catch (e) {
            localErrors.push(
                `${name}: raw recovery failed: ${e.message}; original files retained`,
            );
            report = {
                ...summarizeSamples([]),
                complete: false,
                recovered: true,
            };
        }
        reports[name] = {
            complete: report.complete === true,
            recovered: report.recovered === true,
        };
        if (report.complete !== true)
            localErrors.push(
                `${name}: incomplete measurement; absent evidence is unavailable, never an improvement`,
            );
        if (name.startsWith("synthetic-")) {
            reports[name].validationPassed = report.validationPassed === true;
            lines.push(
                `## ${name} (isolated detector fixture)`,
                "",
                `Source: ${text(report.source ?? "unavailable")}; validation: ${report.validationPassed === true ? "passed" : "failed or unavailable"}.`,
                "",
            );
            if (report.validationPassed !== true)
                localErrors.push(
                    `${name}: detector validation failed or unavailable`,
                );
        } else {
            lines.push(`## ${name}`, "");
            if (name === "calibration") {
                const evidence = calibrationEvidence(report, plan);
                save(join(root, "calibration.json"), evidence);
                if (!evidence.observed)
                    localErrors.push(
                        "calibration: valid identical-revision evidence unavailable",
                    );
                lines.push(
                    `Identical-revision observed variance: ${evidence.observed ? "available in medians, IQR, range, paired changes, order strata and intervals below (full ranges in calibration.json)" : "unavailable or incomplete"}.`,
                    evidence.policy,
                    "",
                );
            }
        }
        lines.push(
            `Measurement status: ${report.complete ? "complete" : "incomplete"}.`,
            "",
            renderComparisonMarkdown(report).replace(
                /^# Performance comparison/m,
                "### Performance comparison",
            ),
        );
        const failures = report.failures ?? [];
        if (failures.length) {
            localErrors.push(
                `${name}: ${failures.length} execution/diagnostic failure(s)`,
            );
            lines.push(
                "Failures (original full receipts/stdout/stderr remain in raw artifacts):",
                "",
                ...failures
                    .slice(0, 20)
                    .map((f) => `- ${text(f).slice(0, 2000)}`),
                "",
            );
        }
        errors.push(...localErrors);
    }
    lines.push(
        "## Publication and limitations",
        "",
        "Startup and binary size remain controls. First invocation is separate from repeated execution. Instrumented allocations and GC pause availability are diagnostic observations. Short HTTP p99 is observational. Correctness, memory/resource, coverage and cleanup failures retain failing step status.",
        "Raw/partial attempts, preparation logs, exact inputs and environment receipts accompany this summary in the run artifact. A forced runner termination can prevent final publication; absence is not success.",
        "",
        ...errors.map((e) => `- ${text(e)}`),
        "",
    );
    const publication = { schemaVersion: 1, plan, outcomes, reports, errors };
    save(join(root, "publication.json"), publication);
    writeFileSync(join(root, "summary.md"), lines.join("\n"));
    return publication;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    try {
        const [command, root, ...extra] = process.argv.slice(2);
        if (!root || extra.length)
            throw new Error("Usage: hosted.mjs plan|publish DIRECTORY");
        if (command === "plan") {
            const plan = resolveHostedPlan({
                eventName: process.env.GITHUB_EVENT_NAME,
                profile: process.env.MEASUREMENT_PROFILE,
                event: JSON.parse(
                    readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
                ),
                workflowSha: process.env.GITHUB_SHA,
                repository: process.env.GITHUB_REPOSITORY,
                previousSha:
                    process.env.GITHUB_EVENT_NAME === "schedule"
                        ? execFileSync("git", ["rev-parse", "HEAD^"], {
                              encoding: "utf8",
                              timeout: 10000,
                          }).trim()
                        : null,
            });
            mkdirSync(root, { recursive: true });
            save(join(root, "plan.json"), plan);
            if (process.env.GITHUB_OUTPUT)
                appendFileSync(
                    process.env.GITHUB_OUTPUT,
                    Object.entries(plan)
                        .filter(([, v]) =>
                            ["string", "boolean"].includes(typeof v),
                        )
                        .map(([k, v]) => `${k}=${v}\n`)
                        .join(""),
                );
        } else if (command === "publish") {
            const steps = JSON.parse(
                process.env.STEP_OUTCOMES ??
                    (existsSync(join(root, "steps.json"))
                        ? readFileSync(join(root, "steps.json"), "utf8")
                        : "{}"),
            );
            mkdirSync(root, { recursive: true });
            save(join(root, "steps.json"), steps);
            const outcomes = Object.fromEntries(
                Object.entries(steps).map(([key, value]) => [
                    key,
                    typeof value === "string" ? value : value.outcome,
                ]),
            );
            const publication = publishHosted(root, outcomes);
            if (process.env.GITHUB_STEP_SUMMARY) {
                const markdown = readFileSync(join(root, "summary.md"), "utf8");
                appendFileSync(
                    process.env.GITHUB_STEP_SUMMARY,
                    markdown.slice(0, 900000) +
                        (markdown.length > 900000
                            ? "\nSummary truncated; see summary.md in the raw artifact.\n"
                            : ""),
                );
            }
            if (publication.errors.length) process.exitCode = 1;
        } else throw new Error("Expected plan or publish");
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    }
}
