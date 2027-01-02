import { expected, routes } from "./application-fixture.mjs";

export function percentile(sorted, fraction) {
    return sorted.length
        ? sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]
        : null;
}
export function distribution(values) {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return {
        median:
            sorted.length % 2
                ? sorted[mid]
                : (sorted[mid - 1] + sorted[mid]) / 2,
        min: sorted[0],
        max: sorted.at(-1),
        iqr: percentile(sorted, 0.75) - percentile(sorted, 0.25),
    };
}
export function summarize(samples) {
    const measured = samples.filter((sample) => sample.phase === "measure");
    const good = measured.filter((sample) => sample.ok);
    const result = {
        successful: good.length,
        failed: measured.length - good.length,
    };
    for (const key of [
        "rps",
        "p50",
        "p95",
        "p99",
        "p999",
        "peakRssKiB",
        "cpuPercent",
        "eventLoopMaxMs",
    ])
        result[key] = distribution(good.map((sample) => sample[key]));
    return result;
}

// Materialize the reference bytes once, before any load interval.
const expectedBodies = new Map(
    routes.map((route) => [route, Buffer.from(expected(route))]),
);

export function validateResponse(route, status, contentType, body) {
    if (status !== 200) return "status " + status;
    const matches = expectedBodies.get(route).equals(body);
    if (
        typeof contentType !== "string" ||
        contentType.split(";")[0] !== "application/json"
    )
        return (
            "content-type " +
            contentType +
            (matches ? "" : ", response bytes differ")
        );
    return matches ? null : "response bytes differ";
}

// Both hosted modes require the release matrix, independent of the selected
// cells in the report. Collect failures so other suites can still be reported.
export function validateApplicationReport(app, source) {
    const problems = [];
    const cells = Array.isArray(app?.cells) ? app.cells : [];
    if (!source || app?.source !== source)
        problems.push("HTTP application source mismatch");
    if (
        app?.status !== "ok" ||
        app.config?.runs !== 5 ||
        app.config.seconds !== 3 ||
        app.config.warmup !== 2 ||
        cells.length !== 156
    )
        problems.push("HTTP application protocol incomplete");
    if (!cells.length) return problems;

    for (const runtime of ["nona", "node", "bun", "deno"]) {
        if (app.versions?.[runtime]?.status !== 0)
            problems.push(`HTTP application ${runtime}: version check failed`);
        for (const route of routes)
            for (const concurrency of [1, 16, 64]) {
                const matches = cells.filter(
                    (cell) =>
                        cell?.runtime === runtime &&
                        cell.route === route &&
                        cell.concurrency === concurrency,
                );
                if (matches.length !== 1)
                    problems.push(
                        `HTTP application ${runtime}/${route}/${concurrency}: expected one cell, found ${matches.length}`,
                    );
            }
    }

    for (const cell of cells) {
        if (!cell) continue;
        const label = `HTTP application ${cell.runtime}/${cell.route}/${cell.concurrency}`;
        if (cell.status !== "ok") problems.push(`${label}: ${cell.status}`);
        if (!cell.exit) problems.push(`${label}: missing server exit`);
        if (!Array.isArray(cell.errors) || cell.errors.length)
            problems.push(
                `${label}: server errors ${JSON.stringify(cell.errors)}`,
            );
        if (cell.summary?.successful !== 5 || cell.summary.failed !== 0)
            problems.push(`${label}: expected five successes and no failures`);
        if (!Array.isArray(cell.samples) || cell.samples.length !== 6) {
            problems.push(
                `${label}: expected one warm-up and five measurements`,
            );
            continue;
        }
        for (const [index, sample] of cell.samples.entries()) {
            const phase = index === 0 ? "warmup" : "measure";
            if (
                sample?.phase !== phase ||
                sample.ok !== true ||
                sample.preflight?.error !== null ||
                sample.postflight?.error !== null
            )
                problems.push(`${label}: invalid ${phase} sample ${index}`);
            if (
                !Number.isFinite(sample?.peakRssKiB) ||
                sample.peakRssKiB <= 0 ||
                !Number.isFinite(sample.cpuPercent) ||
                sample.cpuPercent < 0 ||
                !Number.isFinite(sample.eventLoopMaxMs) ||
                sample.eventLoopMaxMs < 0
            )
                problems.push(
                    `${label}: invalid resource metrics in sample ${index}`,
                );
        }
    }
    return problems;
}
