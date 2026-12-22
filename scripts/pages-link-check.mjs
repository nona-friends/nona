// Lychee v0.24.2 is authoritative; recovery always checks the complete site.
import { spawn } from "node:child_process";
import {
    appendFileSync,
    globSync,
    lstatSync,
    mkdtempSync,
    readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

// Used by both the initial action (quoted constant arguments) and subprocesses.
export const PRODUCTION_ARGS = Object.freeze([
    "--no-progress",
    "--accept",
    "200..=299,429",
    "--max-retries",
    "5",
    "--retry-wait-time",
    "10",
    "--host-concurrency",
    "2",
    "--cache",
    "--base-url",
    "https://nona-friends.github.io/",
    "--exclude",
    String.raw`^https://github\.com/nona-friends/nona/(blob|tree|edit)/`,
    "--exclude",
    "^https?://localhost",
    "--exclude",
    String.raw`^https://nona-friends\.github\.io/`,
    "--exclude",
    String.raw`^https://nodejs\.org/(api|docs)/`,
    "--exclude",
    String.raw`^https://blog\.platformatic\.dev/`,
    // A valid Deno article that intermittently returns HTTP 500 to checkers.
    "--exclude",
    String.raw`^https://deno\.com/blog/aws-lambda-coldstart-benchmarks$`,
    "site/.vitepress/dist/**/*.html",
]);
const RECOVERY_DELAYS = Object.freeze([
    30_000, 60_000, 120_000, 120_000, 120_000,
]);
const RECOVERY_BUDGET_MS = 600_000;
const OUTCOMES = [
    "successful",
    "unknown",
    "unsupported",
    "timeouts",
    "excludes",
    "errors",
];

const check = (condition, message) => {
    if (!condition) throw new Error(message);
};
const object = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);

export function initialize(
    root = process.cwd(),
    temp = process.env.RUNNER_TEMP ?? tmpdir(),
) {
    check(
        !lstatSync(join(root, ".lycheecache"), { throwIfNoEntry: false }),
        "Refusing pre-existing Lychee cache",
    );
    check(
        globSync("site/.vitepress/dist/**/*.html", { cwd: root }).length > 0,
        "No built HTML input",
    );
    return mkdtempSync(join(temp, "pages-link-check-"));
}

// Failure maps are per-source sets, so their size may be below the counters.
// Completeness comes from the action checking the full site with unchanged flags.
export function verifyReport(path, exitCode, expectedTotal) {
    check(
        exitCode === "0" || exitCode === "2",
        "Missing or unexpected Lychee exit code",
    );
    const report = JSON.parse(readFileSync(path, "utf8"));
    check(object(report), "Invalid Lychee report");
    for (const key of [
        "total",
        "unique",
        ...OUTCOMES,
        "redirects",
        "remaps",
        "cached",
    ])
        check(
            Number.isSafeInteger(report[key]) &&
                report[key] >= 0 &&
                report[key] <= report.total,
            `Invalid report counter: ${key}`,
        );
    // v0.24.2 ResponseStats increments one outcome for every occurrence.
    // Cached outcomes are also counted there; redirects/remaps overlap outcomes.
    check(
        report.total > 0 &&
            report.unique > 0 &&
            OUTCOMES.reduce((sum, key) => sum + report[key], 0) ===
                report.total,
        "Empty or inconsistent report totals",
    );
    check(
        object(report.duration) &&
            Number.isSafeInteger(report.duration.secs) &&
            report.duration.secs >= 0 &&
            Number.isSafeInteger(report.duration.nanos) &&
            report.duration.nanos >= 0 &&
            report.duration.nanos < 1_000_000_000 &&
            typeof report.detailed_stats === "boolean",
        "Invalid report metadata",
    );
    for (const map of [
        "success_map",
        "suggestion_map",
        "redirect_map",
        "excluded_map",
    ])
        check(
            object(report[map]) &&
                Object.values(report[map]).every(
                    (entries) => Array.isArray(entries) && entries.length > 0,
                ),
            `Missing or invalid ${map}`,
        );
    check(
        expectedTotal === undefined || report.total === expectedTotal,
        "Full-site occurrence total changed between passes",
    );
    const failures = [];
    for (const [map, count] of [
        ["error_map", "errors"],
        ["timeout_map", "timeouts"],
    ]) {
        check(object(report[map]), `Missing or invalid ${map}`);
        const groups = Object.values(report[map]);
        check(
            groups.every(
                (entries) => Array.isArray(entries) && entries.length > 0,
            ),
            `Invalid ${map} entries`,
        );
        const entries = groups.flat();
        check(
            entries.length <= report[count] &&
                entries.length > 0 === report[count] > 0,
            `Inconsistent ${map}`,
        );
        failures.push(...entries);
    }
    check(
        (exitCode === "0") === (failures.length === 0),
        "Report disagrees with Lychee exit code",
    );
    return {
        total: report.total,
        outcome:
            exitCode === "0"
                ? "success"
                : failures.every(
                        (entry) =>
                            [502, 503, 504].includes(entry?.status?.code) &&
                            typeof entry?.url === "string" &&
                            URL.canParse(entry.url) &&
                            /^https?:/.test(entry.url),
                    )
                  ? "temporary"
                  : "failure",
    };
}

// Resolve only on close: a cancelled/timed-out child must be terminated and reaped.
function runChecker(binary, args, { root, signal, timeoutMs }) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const child = spawn(binary, args, {
            cwd: root,
            stdio: "inherit",
            shell: false,
        });
        let failure;
        const stop = (message) => {
            failure ??= new Error(message);
            child.kill("SIGKILL");
        };
        const cancel = () => stop("Cancelled during checker execution");
        const timer = setTimeout(
            () => stop("Recovery deadline exhausted during checker execution"),
            timeoutMs,
        );
        signal?.addEventListener("abort", cancel, { once: true });
        if (signal?.aborted) cancel();
        child.once("error", (error) => {
            failure ??= error;
        });
        child.once("close", (code, killedBy) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", cancel);
            if (failure) reject(failure);
            else if (killedBy)
                reject(new Error(`Checker terminated by ${killedBy}`));
            else resolve(String(code));
        });
    });
}

// Tests inject timing and a checker executable, never different production flags.
export async function recover({
    directory,
    firstExitCode,
    root = process.cwd(),
    binary = "lychee",
    prefixArgs = [],
    signal,
    delays = RECOVERY_DELAYS,
    budgetMs = RECOVERY_BUDGET_MS,
    now = () => performance.now(),
    wait = sleep,
    log = console.log,
}) {
    const started = now();
    const deadline = started + budgetMs;
    const remaining = () => {
        signal?.throwIfAborted();
        const left = deadline - now();
        check(left > 0, "Recovery deadline exhausted");
        return left;
    };
    let attempts = 1;
    let success = false;
    let reason;
    try {
        signal?.throwIfAborted();
        let verdict = verifyReport(
            join(directory, "first.json"),
            firstExitCode,
        );
        const total = verdict.total;
        for (let pass = 0; verdict.outcome === "temporary"; pass++) {
            check(pass < delays.length, "Recovery attempt limit exhausted");
            const delay = Math.min(delays[pass], remaining());
            log(
                `Temporary HTTP 502/503/504 failures; waiting ${delay / 1000}s before recovery pass ${pass + 1}.`,
            );
            await wait(delay, undefined, { signal });
            // A timer may wake slightly early; a budget-truncated wait never
            // permits another request to an unavailable host.
            check(
                delay === delays[pass],
                "Recovery deadline exhausted during wait",
            );
            remaining();
            const path = join(directory, `retry-${pass + 1}.json`);
            log(
                `Starting recovery pass ${pass + 1} (complete site, same job-private success cache).`,
            );
            attempts++;
            const code = await runChecker(
                binary,
                [
                    ...prefixArgs,
                    // Match the initial action's default checkbox/report mode.
                    "--mode",
                    "task",
                    "--format",
                    "json",
                    "--output",
                    path,
                    ...PRODUCTION_ARGS,
                ],
                { root, signal, timeoutMs: remaining() },
            );
            remaining();
            verdict = verifyReport(path, code, total);
        }
        check(
            verdict.outcome === "success",
            "Permanent or mixed link failures",
        );
        success = true;
        reason = `Successful full-site Lychee exit 0 (${total} occurrences)`;
    } catch (error) {
        reason = signal?.aborted ? "Cancelled" : error.message;
    }
    const elapsedMs = now() - started;
    const message = `${success ? "Passed" : "Unresolved"}; attempts: ${attempts} (including initial); elapsed: ${(elapsedMs / 1000).toFixed(1)}s recovery; reason: ${reason}. See retained reports.`;
    log(message);
    return { success, attempts, elapsedMs, reason, message };
}

async function main() {
    const command = process.argv[2];
    if (command === "init") {
        // These are trusted constants, quoted for the action's argument parser.
        const args = PRODUCTION_ARGS.map(
            (arg) => `'${arg.replaceAll("'", "'\\''")}'`,
        ).join(" ");
        appendFileSync(
            process.env.GITHUB_OUTPUT,
            `directory=${initialize()}\nargs=${args}\n`,
        );
        return;
    }
    check(command === "recover", "Expected init or recover");
    const controller = new AbortController();
    let cancelledCode;
    const interrupt = () => {
        cancelledCode = 130;
        controller.abort();
    };
    const terminate = () => {
        cancelledCode = 143;
        controller.abort();
    };
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
    try {
        const result = await recover({
            directory: process.env.LINK_REPORT_DIR,
            firstExitCode: process.env.LYCHEE_EXIT_CODE,
            signal: controller.signal,
        });
        if (process.env.GITHUB_STEP_SUMMARY)
            appendFileSync(
                process.env.GITHUB_STEP_SUMMARY,
                `### Pages external links\n\n${result.message}\n`,
            );
        process.exitCode = cancelledCode ?? (result.success ? 0 : 1);
    } finally {
        process.removeListener("SIGINT", interrupt);
        process.removeListener("SIGTERM", terminate);
    }
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
    await main();
