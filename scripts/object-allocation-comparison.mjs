// Hosted-only before/after receipts: timings come from uninstrumented images;
// completed counts come from separate images. Never infer counts from IR sites.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const [before, after, output] = process.argv.slice(2);
if (!before || !after || !output)
    throw new Error(
        "Usage: node scripts/object-allocation-comparison.mjs <before-dir> <after-dir> <output.json>",
    );
const read = (dir, file) =>
    JSON.parse(readFileSync(resolve(dir, file), "utf8"));
const environments = [before, after].map((d) => read(d, "environment.json"));
assert.deepEqual(
    environments[0].machine,
    environments[1].machine,
    "same hosted machine",
);
const runtimes = environments.map(
    ({ versions: { commit, ...versions } }) => versions,
);
assert.deepEqual(
    runtimes[0],
    runtimes[1],
    "identical runtime versions (compiler commits intentionally differ)",
);
assert.deepEqual(
    environments[0].optimizationEnvironment,
    environments[1].optimizationEnvironment,
);
for (const file of [
    "package-lock.json",
    "scripts/object-allocation-investigation.mjs",
    "tests/helpers/object-allocation-counter.ts",
    "tests/helpers/gui-allocation-counter.ts",
    "tests/helpers/object-allocation-cases.ts",
])
    assert.equal(
        environments[0].inputs[file],
        environments[1].inputs[file],
        file,
    );
const distribution = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const quantile = (q) => {
        const at = (sorted.length - 1) * q,
            lo = Math.floor(at);
        return sorted[lo] + (sorted[Math.ceil(at)] - sorted[lo]) * (at - lo);
    };
    return {
        min: sorted[0],
        p10: quantile(0.1),
        median: quantile(0.5),
        p90: quantile(0.9),
        max: sorted.at(-1),
    };
};
const workloads = {};
for (const name of [
    "09_gc",
    "log-scan",
    "sales-summary",
    "sales-summary0",
    "sales-summary-alias",
    "sales-summary-alias0",
    "sales-summary1",
    "sales-summary-alias1",
]) {
    const inputs = [before, after].map((d) => read(d, name + ".input.json"));
    assert.equal(
        inputs[0].sha256,
        inputs[1].sha256,
        "unchanged workload: " + name,
    );
    assert.deepEqual(inputs[0].env, inputs[1].env);
    const observations = [before, after].map((dir) => {
        const samples = read(dir, name + ".samples.json"),
            count = read(dir, name + ".count.json");
        assert.equal(samples.length, 20);
        assert.equal(count.rc, 0);
        assert.ok(Number.isSafeInteger(count.allocations));
        const expected = JSON.parse(count.stdout).check;
        const runtimes = {};
        for (const runtime of ["node", "nona"]) {
            const runs = samples.filter((s) => s.runtime === runtime);
            assert.equal(runs.length, 10);
            for (const run of runs) {
                assert.equal(run.rc, 0);
                assert.equal(JSON.parse(run.stdout).check, expected);
            }
            runtimes[runtime] = {
                wallSeconds: distribution(runs.map((s) => s.wall)),
                peakRssMiB: distribution(runs.map((s) => s.rss)),
            };
        }
        return { allocations: count.allocations, check: expected, runtimes };
    });
    assert.equal(observations[0].check, observations[1].check);
    workloads[name] = {
        before: observations[0],
        after: observations[1],
        allocationReduction:
            observations[0].allocations - observations[1].allocations,
    };
}
const app = workloads["sales-summary"],
    zero = workloads["sales-summary0"],
    first = workloads["sales-summary1"],
    alias = workloads["sales-summary-alias"],
    aliasFirst = workloads["sales-summary-alias1"];
const iterations = JSON.parse(
    read(after, "sales-summary.count.json").stdout,
).rows;
const firstIterations = JSON.parse(
    read(after, "sales-summary1.count.json").stdout,
).rows;
const reduction = app.allocationReduction - first.allocationReduction;
assert.ok(app.allocationReduction > 0);
assert.equal(
    reduction,
    iterations - firstIterations,
    "one removed allocation per additional application row, subtracting first-use setup",
);
assert.equal(
    alias.after.allocations -
        aliasFirst.after.allocations -
        (app.after.allocations - first.after.allocations),
    iterations - firstIterations,
    "observable alias retains that allocation",
);
for (const [dir, expected] of [
    [before, 1],
    [after, 0],
]) {
    const ir = read(dir, "sales-summary.ir.json").find(
        (s) => s.inline,
    ).functions;
    const ops = ir
        .find((f) => f.name === "summarize")
        .blocks.flatMap((b) => b.operations);
    assert.equal(
        ops.filter(
            (op) =>
                op.kind === "newObject" && op.keys?.join() === "quantity,cents",
        ).length,
        expected,
    );
    assert.ok(ops.some((op) => op.kind === "isFunctionCode"));
    assert.ok(ops.some((op) => op.kind === "invoke" && op.direct));
}
writeFileSync(
    output,
    JSON.stringify(
        {
            environments,
            iterations,
            firstIterations,
            applicationReductionExcludingProcessSetup:
                app.allocationReduction - zero.allocationReduction,
            applicationReductionExcludingFirstUseSetup: reduction,
            workloads,
        },
        null,
        2,
    ) + "\n",
);
