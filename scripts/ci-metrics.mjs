// Read only Actions metadata on the default branch. Never load PR artifacts or scripts.
import { appendFileSync, readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const elapsed = (start, end) => (Date.parse(end) - Date.parse(start)) / 1000;
export function measure(run, jobs) {
    // Never-started cancellations can carry timestamps spanning their entire queue.
    const executed = jobs.filter(
        (j) =>
            j.started_at &&
            j.completed_at &&
            j.conclusion !== "skipped" &&
            (j.runner_id ||
                j.steps?.some(
                    (s) => s.started_at && s.conclusion !== "skipped",
                )),
    );
    const rows = executed.map((j) => ({
        name: j.name,
        wait: elapsed(j.created_at, j.started_at),
        runtime: elapsed(j.started_at, j.completed_at),
    }));
    const shards = rows
        .filter((j) => /windows \(\d+\/4\)$/.test(j.name))
        .map((j) => j.runtime);
    const failed = jobs.filter(
        (j) =>
            ["failure", "timed_out", "startup_failure"].includes(
                j.conclusion,
            ) && j.completed_at,
    );
    return {
        wall: elapsed(run.created_at, run.updated_at),
        compute: rows.reduce((n, j) => n + j.runtime, 0),
        wait: Math.max(0, ...rows.map((j) => j.wait)),
        first: failed.length
            ? Math.min(
                  ...failed.map((j) => elapsed(run.created_at, j.completed_at)),
              )
            : null,
        failures: failed.map((j) => j.name),
        spread:
            shards.length === 4
                ? Math.max(...shards) - Math.min(...shards)
                : null,
        slowest: rows.sort((a, b) => b.runtime - a.runtime).slice(0, 8),
    };
}

const retryStatuses = new Set([429, 500, 502, 503, 504]);
const retryTransportCodes = new Set([
    "EAI_AGAIN",
    "ECONNABORTED",
    "ECONNREFUSED",
    "ECONNRESET",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "EPIPE",
    "ETIMEDOUT",
    "UND_ERR_BODY_TIMEOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_SOCKET",
]);
const maxAttempts = 4;
const requestTimeoutMs = 10_000;
const pageBudgetMs = 20_000;
const reportBudgetMs = 120_000;

class ActionsRequestError extends Error {
    constructor(reason, attempts, elapsedMs) {
        super("Actions API: " + reason);
        this.attempts = attempts;
        this.elapsedMs = elapsedMs;
    }
}

function retryableTransport(error) {
    const cause = error?.cause ?? error;
    return (
        retryTransportCodes.has(cause?.code) ||
        (cause instanceof AggregateError &&
            cause.errors.length > 0 &&
            cause.errors.every(retryableTransport))
    );
}

function retryAfterMs(header, wallNow) {
    if (header === null) return 0;
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    const date = Date.parse(header);
    return Number.isNaN(date) ? 0 : Math.max(0, date - wallNow());
}

export function createActionsClient({
    repository = process.env.GITHUB_REPOSITORY,
    token = process.env.GITHUB_TOKEN,
    request = fetch,
    wait = sleep,
    now = () => performance.now(),
    wallNow = Date.now,
    random = Math.random,
    logRetry = console.warn,
} = {}) {
    const deadline = now() + reportBudgetMs;
    return async (path, valid) => {
        if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !token?.trim())
            throw new ActionsRequestError(
                "missing or invalid configuration",
                0,
                0,
            );
        const started = now();
        const pageDeadline = Math.min(deadline, started + pageBudgetMs);
        let attempts = 0;
        let reason = "report request budget exhausted";
        while (attempts < maxAttempts) {
            const remaining = Math.floor(pageDeadline - now());
            if (remaining < 1) break;
            const controller = new AbortController();
            const timer = setTimeout(
                () => controller.abort(),
                Math.min(remaining, requestTimeoutMs),
            );
            let retry = false;
            let retryAfter = 0;
            let readingBody = false;
            attempts++;
            try {
                const response = await request(
                    `https://api.github.com/repos/${repository}/actions/${path}`,
                    {
                        headers: { authorization: "Bearer " + token },
                        redirect: "error",
                        signal: controller.signal,
                    },
                );
                if (response.ok) {
                    readingBody = true;
                    const data = await response.json();
                    if (valid(data)) return data;
                    reason = "invalid or incomplete response data";
                } else {
                    reason = "HTTP " + response.status;
                    retry = retryStatuses.has(response.status);
                    if (retry)
                        retryAfter = retryAfterMs(
                            response.headers.get("retry-after"),
                            wallNow,
                        );
                    void response.body?.cancel().catch(() => {});
                }
            } catch (error) {
                // Keep URLs, response bodies and underlying error messages out of diagnostics.
                retry = controller.signal.aborted || retryableTransport(error);
                if (controller.signal.aborted) reason = "request timed out";
                else if (retry) reason = "temporary transport failure";
                else if (readingBody)
                    reason = "invalid or unreadable response body";
                else reason = "request failed";
            } finally {
                clearTimeout(timer);
            }
            if (!retry || attempts === maxAttempts) break;
            const backoff = 500 * 2 ** (attempts - 1);
            const delay = Math.max(
                retryAfter,
                Math.ceil(backoff * (0.5 + random() / 2)),
            );
            if (delay + 1 > pageDeadline - now()) {
                reason += " (retry delay exceeds remaining budget)";
                break;
            }
            logRetry(
                `Actions API ${reason} on attempt ${attempts}/${maxAttempts}. Retrying in ${delay} ms.`,
            );
            await wait(delay);
        }
        throw new ActionsRequestError(
            reason,
            attempts,
            Math.ceil(now() - started),
        );
    };
}

const minutes = (seconds) =>
    seconds === null ? "—" : (seconds / 60).toFixed(1);
const safe = (name) => name.replace(/[^a-zA-Z0-9 .,/()_-]/g, " ");
async function collectReport(run, api, lines, progress) {
    const recent = (
        await api(
            `workflows/${run.workflow_id}/runs?status=completed&event=${run.event}&per_page=20`,
            (data) => Array.isArray(data?.workflow_runs),
        )
    ).workflow_runs;
    const history = [run, ...recent.filter((r) => r.id !== run.id)].slice(0, 5);
    lines.push(
        recent.filter((r) => r.conclusion === "cancelled").length +
            " of the latest " +
            recent.length +
            " completed runs cancelled.",
        "",
        "Run | Result | Elapsed min | Longest job wait min | Runner min | First failure min | Windows spread min",
        "---|---|---:|---:|---:|---:|---:",
    );
    const failures = new Map();
    let current;
    for (const r of history) {
        const jobs = [];
        for (let page = 1; ; page++) {
            const lastPage = page === 1 ? "none" : page - 1;
            progress.line = `Run ${r.id} jobs page ${page} (last successful page: ${lastPage}, jobs collected: ${jobs.length})`;
            const batch = await api(
                `runs/${r.id}/attempts/${r.run_attempt}/jobs?per_page=100&page=${page}`,
                (data) =>
                    Array.isArray(data?.jobs) &&
                    Number.isSafeInteger(data.total_count) &&
                    data.total_count >= 0 &&
                    (data.jobs.length > 0 || jobs.length >= data.total_count),
            );
            jobs.push(...batch.jobs);
            if (jobs.length >= batch.total_count) break;
        }
        const m = measure(r, jobs);
        current ??= m;
        lines.push(
            [
                "[" + r.id + "](" + r.html_url + ")",
                r.conclusion,
                ...[m.wall, m.wait, m.compute, m.first, m.spread].map(minutes),
            ].join(" | "),
        );
        for (const name of new Set(m.failures))
            failures.set(name, (failures.get(name) ?? 0) + 1);
    }
    lines.push(
        "",
        "Elapsed and first failure start at workflow creation. Job times cover the indicated run’s latest attempt. Wait starts at job creation and includes scheduling constraints.",
        "",
        "Longest jobs | Runner min | Wait min",
        "---|---:|---:",
    );
    for (const j of current.slowest)
        lines.push(
            [safe(j.name), minutes(j.runtime), minutes(j.wait)].join(" | "),
        );
    lines.push("", "Repeated failures in this sample");
    for (const [name, count] of failures)
        if (count > 1) lines.push("- " + safe(name) + " (" + count + ")");
}

export async function writeReport(
    run,
    {
        api = createActionsClient(),
        append = (summary) =>
            appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary),
    } = {},
) {
    const lines = ["## Hosted CI (" + run.event + ")", ""];
    const progress = { line: "Recent workflow runs" };
    try {
        await collectReport(run, api, lines, progress);
    } catch (error) {
        if (!(error instanceof ActionsRequestError)) throw error;
        const status = lines.length === 2 ? "Unavailable" : "Partial";
        lines.push("", "**" + status + " CI timing evidence.**");
        lines.push(
            `${progress.line}: ${error.message} after ${error.attempts} request attempt(s) and ${error.elapsedMs} ms.`,
        );
        throw error;
    } finally {
        append(lines.join("\n") + "\n");
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const run = JSON.parse(
        readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
    ).workflow_run;
    await writeReport(run);
}
