import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateRunIdentity } from "./lib/json-memory-report.mjs";

function load(directory) {
    const read = (name) =>
        JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
    const identity = read("identity");
    assert.equal(identity.benchmark, "json-parse-layouts");
    const summary = read("summary");
    const fixtures = read("fixtures");
    assert.equal(Object.keys(fixtures).length, identity.smoke ? 3 : 12);
    assert.equal(summary.length, 2 * Object.keys(fixtures).length);
    return { identity, fixtures, summary };
}

const before = load(process.argv[2]),
    after = load(process.argv[3]);
validateRunIdentity(before, after);
assert.deepEqual(
    before.fixtures,
    after.fixtures,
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
for (const mode of ["production", "diagnostic"]) {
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
        const [a, b] = [before, after].map(({ summary, identity }) => {
            const row = summary.find((r) => r.id === id && r.mode === mode);
            assert.equal(
                row?.runs,
                identity.runs,
                `Missing ${id} ${mode} samples`,
            );
            return row;
        });
        const cells = [
            id,
            pair(a.medianBytesPerSecond, b.medianBytesPerSecond, 1e6),
            pair(a.medianPeakRss, b.medianPeakRss, 2 ** 20),
        ];
        if (mode === "diagnostic") {
            const x = a.medianCounters,
                y = b.medianCounters;
            for (const key of [
                "managedAllocations",
                "nativeAllocations",
                "managedRequestedTotal",
            ])
                cells.push(pair(x[key], y[key]));
            for (const keys of [
                ["keyCacheHits", "keyCacheMisses", "keyCacheBypasses"],
                [
                    "sequencePredictions",
                    "sequenceMatchedKeys",
                    "sequenceMismatches",
                ],
                ["ordinaryShapeTransitions", "reusedShapeTransitions"],
            ]) {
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
