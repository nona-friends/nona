// Read-only reduction of raw evidence; never substitute diagnostic RSS for
// untouched production runs. All paths are relative to this checkout.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { median, validatePair } from "./lib/json-memory-report.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)),
    args = process.argv.slice(2);
function path(option) {
    const at = args.indexOf(option);
    if (at < 0 || !args[at + 1])
        throw new Error(
            "Required: --before DIR --after DIR --buffers DIR --out FILE",
        );
    const value = resolve(root, args[at + 1]),
        rel = relative(root, value);
    if (!rel || rel.startsWith("..") || isAbsolute(rel))
        throw new Error("Evidence must stay inside this checkout");
    return value;
}
const beforePath = path("--before"),
    afterPath = path("--after"),
    buffersPath = path("--buffers"),
    out = path("--out");
if (existsSync(out + ".json") || existsSync(out + ".md"))
    throw new Error("Report already exists");
const read = (dir, file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
function revision(dir) {
    for (const file of ["failure.json"])
        if (existsSync(join(dir, file)))
            throw new Error("Failed measurement: " + dir);
    return Object.fromEntries(
        [
            "identity",
            "baseline",
            "diagnostics",
            "verification",
            "small",
            "attribution",
        ].map((name) => [name, read(dir, name + ".json")]),
    );
}
const before = revision(beforePath),
    after = revision(afterPath);
validatePair(before, after);
const bufferIdentity = read(buffersPath, "identity.json"),
    buffers = read(buffersPath, "comparison.json");
assert.ok(
    !existsSync(join(buffersPath, "failure.json")),
    "Failed buffer comparison",
);
assert.equal(bufferIdentity.smoke, after.identity.smoke);
assert.equal(
    bufferIdentity.commit,
    after.identity.commit,
    "Buffer experiment revision mismatch",
);
assert.deepEqual([...new Set(buffers.map((row) => row.workload))].sort(), [
    "json-big",
    "long-ascii",
    "short-ascii",
    "small-json",
]);
assert.deepEqual([...new Set(buffers.map((row) => row.growth))].sort(), [
    "contiguous",
    "segmented",
]);
assert.deepEqual([...new Set(buffers.map((row) => row.reservation))].sort(), [
    "adaptive",
    "current",
]);
assert.equal(bufferIdentity.fixtureSha256, after.identity.fixtureSha256);
assert.equal(bufferIdentity.runner, after.identity.machine.runner);
assert.equal(bufferIdentity.runId, after.identity.machine.runId);
assert.equal(buffers.length, 16, "Incomplete four-way comparison");
assert.equal(
    new Set(
        buffers.map((row) =>
            [row.workload, row.growth, row.reservation].join("/"),
        ),
    ).size,
    16,
);
for (const row of buffers)
    assert.equal(
        row.production.length,
        after.identity.runs,
        "Incomplete buffer samples",
    );
const MiB = 1048576,
    target = 400 * MiB;
const rss = [],
    phases = [],
    small = [],
    storage = [];
for (const [name, revision] of [
    ["before", before],
    ["after", after],
]) {
    for (const runtime of ["node", "nona"]) {
        const rows = revision.baseline.filter((row) => row.runtime === runtime);
        rss.push({
            revision: name,
            runtime,
            runs: rows.length,
            medianMiB: rows.every((row) => row.peakRss !== null)
                ? median(rows.map((row) => row.peakRss)) / MiB
                : null,
            medianWallMs: median(rows.map((row) => row.wallMs)),
        });
        for (const phase of ["stringify", "read", "parse", "pretty"]) {
            const ms = median(rows.map((row) => row.data[phase])),
                bytes = revision.verification.find(
                    (row) =>
                        row.phase ===
                        (phase === "pretty" ? "pretty" : "stringify"),
                ).bytes;
            phases.push({
                revision: name,
                runtime,
                phase,
                mode: "production",
                samples: rows.length,
                ms,
                MiBPerSecond: bytes / MiB / (ms / 1000),
            });
        }
        for (const workload of ["11_json", "small-document"])
            for (const phase of ["stringify", "parse"]) {
                const rows = revision.small.filter(
                    (row) =>
                        row.runtime === runtime && row.workload === workload,
                );
                const ms = median(rows.map((row) => row.data[phase]));
                small.push({
                    revision: name,
                    runtime,
                    workload,
                    phase,
                    samples: rows.length,
                    scale: rows[0].scale,
                    ms,
                    operationsPerSecond:
                        workload === "small-document"
                            ? rows[0].data.check / (ms / 1000)
                            : null,
                });
            }
    }
    const eventRuns = revision.diagnostics.filter(
        (row) => row.mode === "events" && row.runtime === "nona",
    );
    assert.equal(
        eventRuns.length,
        revision.identity.runs,
        "Incomplete diagnostic timing samples",
    );
    const events = eventRuns[0].phases;
    for (const phase of events) {
        if (["generate", "write"].includes(phase.phase)) {
            const bytes = revision.verification.find(
                (row) => row.phase === "stringify",
            ).bytes;
            const ms = median(
                eventRuns.map(
                    (row) =>
                        row.phases.find((p) => p.phase === phase.phase)
                            .elapsedMs,
                ),
            );
            phases.push({
                revision: name,
                runtime: "nona",
                phase: phase.phase,
                mode: "diagnostic",
                samples: eventRuns.length,
                ms,
                MiBPerSecond:
                    phase.phase === "write" ? bytes / MiB / (ms / 1000) : null,
                recordsPerSecond:
                    phase.phase === "generate"
                        ? Math.max(
                              1,
                              Math.round(
                                  100000 * Number(revision.identity.scale),
                              ),
                          ) /
                          (ms / 1000)
                        : null,
            });
        }
        const c = phase.before;
        storage.push({
            revision: name,
            phase: phase.phase,
            sampledPeakRss: phase.sampledPeakRss,
            sampleCount: phase.sampleCount,
            accountedPeak: c.accountedPeak,
            managedAtPeak: c.peakManaged,
            nativeAtPeak: c.peakNative,
            builderAtPeak: c.peakBuilder,
            builderOldNewPeak: c.builderOldNewPeak,
            builderCopied: c.builderCopied,
            finalCopied: c.finalCopied,
            builderFinalOverlapPeak: c.builderFinalOverlapPeak,
        });
    }
}
const graph = after.attribution.graphLowerBounds.find(
        (row) => row.phase === "parse",
    ),
    graphBytes = graph.managedRounded + graph.nativeOwned;
const afterRss = rss.find(
    (row) => row.revision === "after" && row.runtime === "nona",
).medianMiB;
const beforeRss = rss.find(
    (row) => row.revision === "before" && row.runtime === "nona",
).medianMiB;
const bufferSummary = buffers.map((row) => ({
    workload: row.workload,
    growth: row.growth,
    reservation: row.reservation,
    runs: row.production.length,
    medianPeakRssMiB: row.production.every((r) => r.peakRss !== null)
        ? median(row.production.map((r) => r.peakRss)) / MiB
        : null,
    stringifyMs: median(row.production.map((r) => r.data.stringify)),
    parseMs: row.production.every((r) => Number.isFinite(r.data.parse))
        ? median(row.production.map((r) => r.data.parse))
        : null,
    phases: row.phases,
}));
const report = {
    status: after.identity.smoke
        ? "smoke only; hosted acceptance pending"
        : "hosted measurement complete; review regression and full CI receipts separately",
    before: before.identity,
    after: after.identity,
    bufferIdentity,
    rss,
    phases,
    small,
    storage,
    bufferSummary,
    verification: after.verification,
    target: {
        MiB: 400,
        met: after.identity.smoke ? null : afterRss <= 400,
        remainingMiB: afterRss === null ? null : Math.max(0, afterRss - 400),
        reductionPercent:
            afterRss === null
                ? null
                : (100 * (beforeRss - afterRss)) / beforeRss,
    },
    parsedGraph: {
        ...graph,
        total: graphBytes,
        budgetRemaining: target - graphBytes,
        note: "Root-owned storage lower bound from a separate census pass; strings included. Do not sum with other roots/passes or infer RSS ownership.",
    },
};
const f = (value) =>
    value === null || value === undefined ? "unavailable" : value.toFixed(3);
const lines = [
    "# JSON memory comparison (#718)",
    "",
    report.status,
    "",
    `Before: ${before.identity.commit}; after: ${after.identity.commit}.`,
    "",
    `Fixture SHA-256: ${after.identity.fixtureSha256}. Same measurement tooling and runner: ${after.identity.machine.runner ?? "local smoke"}; ${after.identity.machine.cpus[0].model}; ${after.identity.machine.cpus.length} CPUs; ${f(after.identity.machine.totalmem / 1073741824)} GiB RAM; ${after.identity.machine.platform} ${after.identity.machine.release} ${after.identity.machine.arch}; Node ${after.identity.runtimeVersions.node}.`,
    "",
    "| Revision | Runtime | Runs | Median peak RSS (MiB) | Whole process (ms) |",
    "| --- | --- | --- | --- | --- |",
    ...rss.map(
        (row) =>
            `| ${row.revision} | ${row.runtime} | ${row.runs} | ${f(row.medianMiB)} | ${f(row.medianWallMs)} |`,
    ),
    "",
    after.identity.smoke
        ? "400 MiB target remains unverified; smoke data cannot establish progress."
        : `400 MiB target ${report.target.met ? "met" : "UNMET"}; ${f(report.target.remainingMiB)} MiB above target; RSS reduction ${f(report.target.reductionPercent)}%.`,
    "",
    `Production RSS excludes compilation, oracles and diagnostics. ${after.identity.runs} fresh executions per revision, no warm-up. Generate/write throughput uses ${after.identity.runs} separate instrumented event passes; it is not production throughput. The storage table shows the first event pass; every pass remains in the raw evidence.`,
    "",
    "| Revision | Runtime | Phase | Mode / samples | ms | MiB/s | Records/s |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...phases.map(
        (row) =>
            `| ${row.revision} | ${row.runtime} | ${row.phase} | ${row.mode} / ${row.samples} | ${f(row.ms)} | ${f(row.MiBPerSecond)} | ${f(row.recordsPerSecond)} |`,
    ),
    "",
    "| Revision | Runtime | Small workload | Phase | Scale | Median ms | Operations/s |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...small.map(
        (row) =>
            `| ${row.revision} | ${row.runtime} | ${row.workload} | ${row.phase} | ${row.scale} | ${f(row.ms)} | ${f(row.operationsPerSecond)} |`,
    ),
    "",
    "| Revision | Phase | Sampled RSS (MiB) | Samples | Event-accounted peak (MiB) | Managed at event | Native at event | Builder subset at event |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...storage.map(
        (row) =>
            `| ${row.revision} | ${row.phase} | ${f(row.sampledPeakRss === null ? null : row.sampledPeakRss / MiB)} | ${row.sampleCount} | ${f(row.accountedPeak / MiB)} | ${f(row.managedAtPeak / MiB)} | ${f(row.nativeAtPeak / MiB)} | ${f(row.builderAtPeak / MiB)} |`,
    ),
    "",
    `Parsed-root lower bound: ${graphBytes} bytes (${f(graphBytes / MiB)} MiB); managed ${graph.managedRounded}, exclusively owned native ${graph.nativeOwned}, string subset ${graph.stringsSubset}. Budget after this root alone: ${f((target - graphBytes) / MiB)} MiB. Census instrumentation changes allocation layout. This is not an RSS partition or a claim that the generated graph remains live.`,
    "",
    "| Workload | Growth | Reservation | Runs | Peak RSS MiB | Stringify ms | Parse ms |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...bufferSummary.map(
        (row) =>
            `| ${row.workload} | ${row.growth} | ${row.reservation} | ${row.runs} | ${f(row.medianPeakRssMiB)} | ${f(row.stringifyMs)} | ${f(row.parseMs)} |`,
    ),
    "",
    "The JSON report retains buffer copy/capacity/final-overlap counters. Compare reservation at fixed growth and growth at fixed reservation; long ASCII and split ASCII have equal content bytes, different structural overhead. Production remains contiguous/adaptive; optional segmentation can save prefix copies but retain segment slack. The four-way experiment includes the adaptive change and does not replace the actual pre-change revision (including exception ownership) comparison.",
    "",
    "Full generated and parsed values were reserialized and compared byte-for-byte with Node outside timing. Compact, read and pretty SHA-256 receipts:",
    "",
    "| Phase | UTF-8 bytes | SHA-256 |",
    "| --- | --- | --- |",
    ...after.verification.map(
        (row) => `| ${row.phase} | ${row.bytes} | ${row.sha256} |`,
    ),
    "",
    "GC-stress regression and full-CI results require their separate workflow logs. A benchmark result does not imply those checks passed.",
    "",
];
writeFileSync(out + ".json", JSON.stringify(report, null, 2) + "\n");
writeFileSync(out + ".md", lines.join("\n"));
console.log(
    JSON.stringify({ out, status: report.status, target: report.target }),
);
