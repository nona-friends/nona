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
import { summarizeSamples } from "./protocol.mjs";
import { renderComparisonMarkdown } from "./comparison.mjs";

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
        profile,
        calibration: profile === "full",
        scheduleBaseline:
            eventName === "schedule"
                ? "first parent of the scheduled commit"
                : null,
        thresholds: "provisional; stability not established",
    };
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
            identical && report.complete === true && report.synthetic !== true,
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
            thresholdPercent: m.thresholdPercent,
            observational: m.observational,
        })),
    };
}

// A killed driver can leave no summary or an incomplete final JSONL line.
// Recover only complete records and disclose every parse error; never rewrite raw input.
function readReport(directory, errors) {
    const read = (file) =>
        JSON.parse(readFileSync(join(directory, file), "utf8"));
    const object = (value) =>
        value !== null && typeof value === "object" && !Array.isArray(value);
    let checkpoint = {};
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
            if (report.complete === true) return report;
            checkpoint = report;
        } catch (e) {
            errors.push(`Malformed summary in ${directory}: ${e.message}`);
        }
    } else errors.push(`Unavailable summary in ${directory}`);
    const samples = [];
    if (existsSync(join(directory, "samples.jsonl"))) {
        for (const [index, line] of readFileSync(
            join(directory, "samples.jsonl"),
            "utf8",
        )
            .split("\n")
            .entries()) {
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
                // Exercise the actual consumer before accepting a record into the
                // recovered set, including nested phase/iteration contracts.
                summarizeSamples([sample]);
                samples.push(sample);
            } catch {
                errors.push(
                    `Malformed or truncated raw record ${index + 1} in ${directory}`,
                );
            }
        }
    }
    let environment = {};
    if (existsSync(join(directory, "environment.json"))) {
        try {
            environment = read("environment.json");
            if (!object(environment))
                throw new Error("Invalid environment shape");
        } catch (e) {
            environment = {};
            errors.push(`Malformed environment in ${directory}: ${e.message}`);
        }
    }
    return {
        ...checkpoint,
        ...(samples.length || !checkpoint.comparisons
            ? summarizeSamples(samples)
            : {}),
        complete: false,
        recovered: true,
        revisions: checkpoint.revisions ?? environment.revisions,
        driver: checkpoint.driver ?? environment.driver,
        failures: [
            ...(checkpoint.failures ?? []),
            ...samples.filter((s) => s.ok === false),
        ],
    };
}

export function publishHosted(root, outcomes = {}) {
    root = resolve(root);
    mkdirSync(root, { recursive: true });
    const errors = [],
        reports = {};
    let plan = {};
    try {
        plan = JSON.parse(readFileSync(join(root, "plan.json"), "utf8"));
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
        ...(plan.calibration ? ["calibration"] : []),
        "synthetic-unchanged",
        "synthetic-slowdown",
    ];
    for (const name of names) {
        const localErrors = [];
        let report;
        try {
            report = readReport(join(root, name), localErrors);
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
            const expectedBase =
                name === "calibration" ? plan.candidate : plan.base;
            if (
                !expectedBase ||
                report.revisions?.base?.sha !== expectedBase ||
                report.revisions?.candidate?.sha !== plan.candidate ||
                report.driver?.sha !== plan.driver
            )
                localErrors.push(
                    `${name}: compared revision or driver identity unavailable/mismatched`,
                );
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
        const failures = [
            ...(report.failures ?? []),
            ...(report.comparisons?.diagnostics ?? [])
                .filter(
                    (s) =>
                        s.availability === "failed" ||
                        s.ok === false ||
                        s.cleanupComplete === false,
                )
                .map((s) => ({
                    workload: s.workload,
                    kind: s.kind,
                    error: s.error ?? s.reason,
                })),
        ];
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
