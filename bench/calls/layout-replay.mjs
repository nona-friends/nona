import assert from "node:assert/strict";
import { lastJson, summarize } from "../lib/stats.mjs";
import { measurementPlan } from "./measurement-plan.mjs";

const keys = ["calls10M", "closures1M", "callApply4M"];
const runs = 30;

export function replayPair(baseline, candidate, { check, run, record }) {
    const builds = [baseline, candidate];
    const values = { node: [[], []], nona: [[], []] };
    const plan = measurementPlan({
        runs,
        builds: 12,
        nodeOnly: false,
        paired: true,
    });
    // The hosted benchmark uses 12 builds per cache mode. Here the binaries
    // already exist. Skip the builds but retain the original pair indices.
    for (const { revision, sample } of plan) {
        if (sample.kind !== "run") continue;
        const build = builds[revision];
        const receipt = run(build, sample.runtime);
        const metrics = lastJson(receipt.stdout);
        const row = {
            comparison: candidate.name,
            name: build.name,
            revision,
            ...sample,
            receipt,
            metrics,
        };
        record(row);
        assert.equal(receipt.rc, 0, build.name);
        assert(!receipt.signal && !receipt.timedOut, build.name);
        assert.equal(metrics?.check, check, build.name);
        for (const key of keys)
            assert(Number.isFinite(metrics[key]) && metrics[key] > 0, key);
        if (!sample.warmup) values[sample.runtime][revision].push(metrics);
    }
    const timings = Object.fromEntries(
        Object.entries(values).map(([runtime, [before, after]]) => {
            assert.equal(before.length, runs);
            assert.equal(after.length, runs);
            const metrics = Object.fromEntries(
                keys.map((key) => [
                    key,
                    {
                        baseline: summarize(before.map((row) => row[key])),
                        candidate: summarize(after.map((row) => row[key])),
                        paired: summarize(
                            after.map(
                                (row, index) => row[key] / before[index][key],
                            ),
                        ),
                    },
                ]),
            );
            return [runtime, metrics];
        }),
    );
    return {
        baseline: baseline.name,
        candidate: candidate.name,
        runs,
        timings,
    };
}
