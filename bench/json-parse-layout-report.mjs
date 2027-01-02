import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { median, validateRunIdentity } from "./lib/json-memory-report.mjs";
import { compareLayoutPairs } from "./lib/json-parse-layouts.mjs";

const modes = ["production", "diagnostic"];
const allocationCounters = [
    "managedAllocations",
    "nativeAllocations",
    "managedRequestedTotal",
];
const parserGroups = [
    ["keyCacheHits", "keyCacheMisses", "keyCacheBypasses"],
    ["sequencePredictions", "sequenceMatchedKeys", "sequenceMismatches"],
    ["ordinaryShapeTransitions", "reusedShapeTransitions"],
];
const counterKeys = [
    ...allocationCounters,
    ...parserGroups.flat(),
    "forcedCollections",
];

function summarize(id, mode, fixture, rows, smoke) {
    for (const [run, row] of rows.entries()) {
        assert.deepEqual(
            [row.id, row.mode, row.run],
            [id, mode, run],
            `Unexpected sample order for ${id} ${mode} run ${run}`,
        );
        assert.equal(row.verify, false);
        for (const key of ["check", "bytes", "records"])
            assert.equal(row[key], fixture[key]);
        assert.ok(Number.isFinite(row.elapsedMs) && row.elapsedMs > 0);
        assert.ok(
            Number.isFinite(row.bytesPerSecond) && row.bytesPerSecond > 0,
        );
        assert.equal(row.bytesPerSecond, (row.bytes * 1000) / row.elapsedMs);
        if (!smoke || row.peakRss !== null)
            assert.ok(Number.isFinite(row.peakRss) && row.peakRss > 0);
        const { counters } = row;
        if (mode === "production") {
            assert.equal(counters, null);
            continue;
        }
        assert.ok(counters?.managedAllocations > 0);
        assert.equal(counters.forcedCollections, 0);
        assert.equal(Object.keys(counters).length, counterKeys.length);
        for (const key of counterKeys) {
            const value = counters[key];
            assert.ok(
                Number.isSafeInteger(value) && value >= 0,
                `Invalid diagnostic counter ${key} for ${id} run ${run}`,
            );
        }
    }
    const rss = rows.map((row) => row.peakRss);
    return {
        id,
        mode,
        runs: rows.length,
        medianBytesPerSecond: median(rows.map((row) => row.bytesPerSecond)),
        medianPeakRss: rss.every((x) => x === null) ? null : median(rss),
        medianCounters:
            mode === "production"
                ? null
                : Object.fromEntries(
                      counterKeys.map((key) => [
                          key,
                          median(rows.map((row) => row.counters[key])),
                      ]),
                  ),
    };
}

function load(directory) {
    if (existsSync(join(directory, "failure.json")))
        throw new Error("Failed measurement: " + directory);
    const read = (name) =>
        JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
    const identity = read("identity");
    assert.equal(identity.benchmark, "json-parse-layouts");
    const summary = read("summary");
    const fixtures = read("fixtures");
    const samples = read("samples");
    const { runs, smoke } = identity;
    assert.ok(Array.isArray(summary) && Array.isArray(samples));
    assert.equal(Object.keys(fixtures).length, smoke ? 3 : 12);
    assert.equal(summary.length, modes.length * Object.keys(fixtures).length);
    assert.equal(samples.length, summary.length * runs, "Wrong sample count");
    let index = 0;
    for (const [id, fixture] of Object.entries(fixtures)) {
        for (const mode of modes) {
            const rows = samples.slice(index * runs, (index + 1) * runs);
            assert.deepEqual(
                summary[index],
                summarize(id, mode, fixture, rows, smoke),
                `Summary differs from samples for ${id} ${mode} in ${directory}`,
            );
            index++;
        }
    }
    return { identity, fixtures, summary, samples };
}

const before = load(process.argv[2]),
    after = load(process.argv[3]);
validateRunIdentity(before, after);
assert.deepEqual(
    Object.entries(before.fixtures),
    Object.entries(after.fixtures),
    "Layout fixtures or checksums differ",
);
const pair = (x, y, divisor = 1) => {
    if (x === null && y === null && before.identity.smoke) return "unavailable";
    assert.ok(Number.isFinite(x) && x >= 0 && Number.isFinite(y) && y >= 0);
    const show = (n) => (divisor === 1 ? n : (n / divisor).toFixed(2));
    return `${show(x)} → ${show(y)}` + (x ? ` (${(y / x).toFixed(3)}×)` : "");
};
console.log(
    `## JSON.parse layouts${before.identity.smoke ? " (smoke only)" : ""}\n`,
);
const revision = ({ identity }) =>
    identity.commit + (identity.status ? " (working tree)" : "");
const samples = before.identity.smoke
    ? "One cold run"
    : "Medians from ten cold runs";
console.log(
    `${samples} per build. Baseline ${revision(before)} → candidate ${revision(after)}. Ratios divide candidate by baseline.`,
);
for (const mode of modes) {
    console.log(`\n### ${mode}\n`);
    const columns = ["Layout and target bytes", "MB/s", "Peak RSS (MiB)"];
    if (mode === "diagnostic")
        columns.push(
            "Managed allocations",
            "Native allocations",
            "Managed bytes",
            "Cache hits / misses / bypasses",
            "Predictions / matches / mismatches",
            "Ordinary / reused transitions",
        );
    console.log(columns.join(" | "));
    console.log(columns.map(() => "---").join(" | "));
    for (const id of Object.keys(before.fixtures)) {
        const [a, b] = [before, after].map(({ summary }) =>
            summary.find((r) => r.id === id && r.mode === mode),
        );
        const cells = [
            id,
            pair(a.medianBytesPerSecond, b.medianBytesPerSecond, 1e6),
            pair(a.medianPeakRss, b.medianPeakRss, 2 ** 20),
        ];
        if (mode === "diagnostic") {
            const x = a.medianCounters,
                y = b.medianCounters;
            for (const key of allocationCounters)
                cells.push(pair(x[key], y[key]));
            for (const keys of parserGroups) {
                cells.push(
                    [x, y]
                        .map((c) => keys.map((k) => c[k]).join(" / "))
                        .join(" → "),
                );
            }
        }
        console.log(cells.join(" | "));
    }
}

const expectedBase = process.argv[4];
if (expectedBase !== undefined) {
    const read = (file) =>
        JSON.parse(readFileSync(join(process.argv[3], file + ".json"), "utf8"));
    const base = read("base-binary");
    const candidate = read("binaries").production;
    const pairs = read("base-pairs");
    const production = after.samples.filter((s) => s.mode === "production");
    assert.match(expectedBase, /^[0-9a-f]{40}$/);
    assert.equal(base.commit, expectedBase);
    assert.notEqual(base.commit, after.identity.commit);
    assert.equal(base.candidate, after.identity.commit);
    assert.equal(base.sourceSha256, candidate.sourceSha256);
    assert.deepEqual(Object.keys(pairs), Object.keys(after.fixtures));
    const { runs, smoke } = after.identity;
    assert.equal(production.length, Object.keys(pairs).length * runs);
    console.log(
        "\n### Production against the PR base" +
            (smoke ? " (smoke only)" : "") +
            "\n",
    );
    console.log(
        `${samples} per build. PR base ${base.commit} → candidate ${revision(after)}. The first build alternates between pairs. The last column takes the median of the individual throughput ratios.\n`,
    );
    console.log(
        "Layout and target bytes | MB/s | Peak RSS (MiB) | Min–max MB/s | Paired ratio",
    );
    console.log("--- | --- | --- | --- | ---");
    const range = (x) =>
        (x.min / 1e6).toFixed(2) + "–" + (x.max / 1e6).toFixed(2);
    for (const [id, rows] of Object.entries(pairs)) {
        const {
            base: a,
            production: b,
            medianRatio,
        } = compareLayoutPairs(rows, after.fixtures[id], runs, smoke);
        assert.deepEqual(
            production.filter((s) => s.id === id),
            rows.map(({ run, production }) => ({
                id,
                mode: "production",
                run,
                ...production,
            })),
            "Candidate samples differ between reports",
        );
        console.log(
            [
                id,
                pair(a.medianBytesPerSecond, b.medianBytesPerSecond, 1e6),
                pair(a.medianPeakRss, b.medianPeakRss, 2 ** 20),
                range(a) + " → " + range(b),
                medianRatio.toFixed(3) + "×",
            ].join(" | "),
        );
    }
}
