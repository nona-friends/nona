import assert from "node:assert/strict";
import { test } from "node:test";
import { measurementPlan } from "./measurement-plan.mjs";

test("paired builds and runtime samples alternate revisions without omissions", () => {
    const plan = [...measurementPlan({ runs: 10, builds: 5, paired: true })];
    const expected = [];
    for (const cache of ["disabled", "warm"])
        for (let sample = 0; sample <= 5; sample++)
            expected.push({
                kind: "compile",
                cache,
                sample,
                warmup: sample === 0,
            });
    for (let sample = 0; sample <= 10; sample++)
        for (const runtime of sample % 2 ? ["nona", "node"] : ["node", "nona"])
            expected.push({
                kind: "run",
                runtime,
                sample,
                warmup: sample === 0,
            });
    assert.equal(plan.length, 68);
    for (const [index, { revision, sample }] of plan.entries()) {
        const pair = Math.floor(index / 2),
            position = index % 2;
        assert.equal(revision, (position + pair) % 2);
        assert.deepEqual(sample, { ...expected[pair], pair, position });
    }
    for (const runtime of ["nona", "node"]) {
        const first = plan.filter(
            ({ sample }) =>
                sample.runtime === runtime &&
                !sample.warmup &&
                sample.position === 0,
        );
        assert.equal(first.filter(({ revision }) => revision === 0).length, 5);
        assert.equal(first.filter(({ revision }) => revision === 1).length, 5);
    }
});

test("standalone and Node-only runs preserve their warm-ups and order", () => {
    const spin = (options) => [
        ...measurementPlan({ runs: 1, builds: 1, ...options }),
    ];
    assert.deepEqual(
        spin({}).map(({ revision, sample }) => {
            assert.equal(revision, 0);
            assert.equal(sample.warmup, sample.sample === 0);
            assert.ok(!("pair" in sample));
            return sample.cache ?? sample.runtime;
        }),
        [
            "disabled",
            "disabled",
            "warm",
            "warm",
            "node",
            "nona",
            "nona",
            "node",
        ],
    );
    const node = spin({ nodeOnly: true });
    assert.equal(node.length, 2);
    assert.ok(node.every(({ sample }) => sample.runtime === "node"));
    assert.deepEqual(
        spin({ nodeOnly: true, paired: true }).map(({ revision }) => revision),
        [0, 1, 1, 0],
    );
});
