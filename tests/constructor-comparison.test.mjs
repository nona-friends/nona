import test from "node:test";
import assert from "node:assert/strict";
import {
    cases,
    compare,
    configureBuild,
    pairs,
    policies,
} from "../bench/lib/constructor-comparison.mjs";

test("constructor builds clear inherited shape counters before every compilation", () => {
    for (const mode of ["census", "cache", "production"]) {
        for (const policy of policies) {
            for (const value of ["1", "0"]) {
                const env = { NONA_SHAPE_STATS: value };
                configureBuild(env, mode, policy);
                assert.deepEqual(env, {
                    NONA_MEMORY_DIAGNOSTICS: mode === "census" ? "1" : "0",
                    NONA_CONSTRUCTOR_CAPACITY: policy,
                });
            }
        }
    }
});

// A deterministic improvement large enough to pass before introducing faults.
function fixture() {
    const builds = [],
        runs = [];
    for (const name of ["synthetic", "acorn"])
        for (const mode of ["census", "cache", "production"])
            for (const policy of policies)
                builds.push({
                    name,
                    mode,
                    policy,
                    sourceSha256: name,
                    imageSha256: policy,
                    shapeLimit: 2 ** 20 - (policy === "current" ? 0 : 65),
                });
    for (const c of cases) {
        for (const policy of policies) {
            const bytesPerAdditionalInstance = policy === "current" ? 200 : 180;
            runs.push({
                ...c,
                policy,
                check: 100,
                mode: "census",
                trial: 0,
                storage: {
                    delta: {
                        liveInstances: 110000,
                        objectBytes: 110000 * (bytesPerAdditionalInstance - 10),
                        backingBytes: 1100000,
                    },
                    after: {
                        shapes: 10,
                        shapeBytes: 960,
                        transitionTableBytes: 0,
                    },
                    bytesPerAdditionalInstance,
                },
            });
        }
        for (const policy of policies)
            runs.push({
                ...c,
                policy,
                check: 100,
                mode: "cache",
                trial: 0,
                cache: { reads: 42, misses: 1 },
            });
        for (let trial = 0; trial < pairs; ++trial)
            for (const policy of trial % 2
                ? policies.slice().reverse()
                : policies)
                runs.push({
                    ...c,
                    policy,
                    trial,
                    check: 100,
                    mode: "production",
                    unitsPerSecond: 100,
                    peakRssBytes: 1000,
                });
    }
    return {
        builds,
        runs,
        repetitions: pairs,
        size: 100000,
        tail: 10000,
        scale: "1",
        propertyCache: "adaptive",
        acorn: { version: "8.18.0" },
    };
}

test("account for warm-up metadata, backing storage and application regressions", () => {
    const report = fixture();
    const passed = compare(report);
    assert.equal(passed.results.length, 22);
    assert.equal(passed.outcome, "Meets criteria on this host");
    assert.equal(passed.results[0].current.total, 22000960);
    for (const r of report.runs) {
        if (r.policy === "current") continue;
        if (r.mode === "census") r.storage.after.transitionTableBytes = 2000000;
        if (r.scenario === "acorn" && r.mode === "production") {
            r.peakRssBytes = 1100;
            if (r.trial < 3) r.unitsPerSecond = 90;
        }
    }
    const failed = compare(report);
    assert.equal(failed.outcome, "Retain current");
    assert.deepEqual(failed.reasons, [
        "acorn/cold throughput",
        "Acorn RSS",
        "Insufficient outlier savings",
    ]);
    assert.deepEqual(failed.results.at(-1).throughputRatio, {
        median: 1,
        low: 0.9,
        high: 1,
    });
});

test("reject malformed, over-budget or unpaired evidence", () => {
    for (const [mutate, error] of [
        [(r) => r.runs.pop(), /Incomplete matrix/],
        [(r) => (r.runs[6].policy = "current"), /pair order/],
        [(r) => r.runs.at(-1).check++, /Checksum/],
        [(r) => (r.builds[1].sourceSha256 = "different"), /Different source/],
        [
            (r) =>
                (r.runs[1].storage.after.transitionTableBytes = 232 * 2 ** 20),
            /metadata budget/,
        ],
        [(r) => (r.runs[4].peakRssBytes = NaN), /Invalid measurement/],
    ]) {
        const report = fixture();
        mutate(report);
        assert.throws(() => compare(report), error);
    }
});
