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
    if (contentType?.split(";")[0] !== "application/json")
        return (
            "content-type " +
            contentType +
            (matches ? "" : ", response bytes differ")
        );
    return matches ? null : "response bytes differ";
}
