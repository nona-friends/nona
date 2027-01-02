import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { createProbe } from "./json-quote-probe.mjs";

const [, , output, mode] = process.argv;
assert(output && (mode === undefined || mode === "--smoke"));
const smoke = mode === "--smoke";
assert(smoke || (process.platform === "linux" && process.arch === "arm64"));
mkdirSync(output);
const rounds = [
    [8, 9, 12],
    [9, 12, 8],
    [12, 8, 9],
];
const thresholds = [8, 9, 12];
const widths = smoke ? [7, 8, 9, 12] : [7, 8, 9, 12, 15, 16, 32, 64];
const trials = smoke ? 3 : 7;
const iterations = smoke ? 128 : 60000;
const text = (pattern, width) => pattern.repeat(width).slice(0, width);
const fixtures = {
    ascii: (width) => text("abcdefghijklmnopqrstuvwxyz", width),
    escaped: (width) =>
        '"' + text("abcdefghijklmnopqrstuvwxyz", width - 2) + "\n",
    cyrillic: (width) => text("абвгде", width),
    cjk: (width) => text("你高界謝", width),
    pair: (width) => text("a🙂b", width),
    loneSurrogate: (width) => text("abcdef", width - 1) + "\ud800",
};
const variants = smoke ? ["ascii", "loneSurrogate"] : Object.keys(fixtures);
const probes = rounds.map((order, round) => {
    const directory = join(output, "round-" + round);
    mkdirSync(directory);
    const probe = createProbe(directory, ["auto"], order);
    assert.equal(probe.threshold, 8);
    return probe;
});

const median = (values) => {
    const ordered = [...values].sort((a, b) => a - b);
    assert(ordered.length % 2 === 1);
    return ordered[(ordered.length - 1) / 2];
};
const atThreshold = (rows, threshold) => {
    const row = rows.find(
        ({ form, scanner }) =>
            form === "bytes" && scanner === "auto-" + threshold,
    );
    assert(row);
    return row;
};

const metadata = {
    source: process.env.QUOTE_WITNESS_SOURCE ?? null,
    diagnostic: process.env.GITHUB_SHA ?? null,
    run: process.env.GITHUB_RUN_ID ?? null,
    attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    arch: process.arch,
    platform: process.platform,
    cpu: cpus()[0]?.model ?? null,
    node: process.version,
    thresholds,
    orderByRound: rounds,
    widths,
    variants,
    iterations,
    trials,
};
writeFileSync(
    join(output, "metadata.json"),
    JSON.stringify(metadata, null, 2),
    { flag: "wx" },
);
if (!smoke)
    assert(
        metadata.source &&
            metadata.diagnostic &&
            metadata.run &&
            metadata.attempt,
    );

const observations = join(output, "observations.jsonl");
const cases = [];
for (const width of widths) {
    for (const variant of variants) {
        const input = fixtures[variant](width);
        assert.equal(input.length, width);
        const outputSha = createHash("sha256")
            .update(JSON.stringify(input))
            .digest("hex");
        const counts = probes[0].run(input, 1, 1, true);
        const unitControl = counts.find(
            ({ form, scanner }) => form === "units" && scanner === "auto",
        );
        assert(unitControl);
        assert.equal(Boolean(unitControl.counts.vectorBlocks), width >= 8);
        for (const threshold of thresholds) {
            const evidence = atThreshold(counts, threshold).counts;
            assert.equal(Boolean(evidence.setups), width >= threshold);
            assert.equal(Boolean(evidence.vectorBlocks), width >= threshold);
        }
        const timings = probes.map((probe, round) => {
            const rows = probe.run(input, iterations, trials, false);
            assert.deepEqual(
                rows
                    .filter(({ form }) => form === "bytes")
                    .map(({ scanner }) => Number(scanner.slice(5))),
                rounds[round],
            );
            for (const threshold of thresholds) {
                const row = atThreshold(rows, threshold);
                assert.equal(row.nsPerCall.length, trials);
                assert(
                    row.nsPerCall.every(
                        (value) => Number.isFinite(value) && value > 0,
                    ),
                );
            }
            return rows;
        });
        const summary = {
            width,
            variant,
            outputSha,
            medianRatioByThreshold: Object.fromEntries(
                thresholds
                    .slice(1)
                    .map((threshold) => [
                        threshold,
                        median(
                            timings.map(
                                (rows) =>
                                    median(atThreshold(rows, 8).nsPerCall) /
                                    median(
                                        atThreshold(rows, threshold).nsPerCall,
                                    ),
                            ),
                        ),
                    ]),
            ),
        };
        cases.push(summary);
        appendFileSync(
            observations,
            JSON.stringify({ ...summary, counts, timings }) + "\n",
        );
    }
}
assert.equal(cases.length, widths.length * variants.length);
writeFileSync(
    join(output, "summary.json"),
    JSON.stringify({ metadata, cases }, null, 2),
    { flag: "wx" },
);
console.log(
    JSON.stringify({ cases: cases.length, rounds: rounds.length, trials }),
);
