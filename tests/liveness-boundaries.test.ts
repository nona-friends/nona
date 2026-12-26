import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as liveness from "../src/ir/liveness.js";
import type { BlockIR, FunctionIR } from "../src/ir/model.js";

const fn = (blocks: BlockIR[], localCount = 0): FunctionIR => ({
    id: "boundary-test",
    name: "boundary-test",
    parameterCount: 0,
    localCount,
    slotCount: localCount + 12,
    maxArguments: 0,
    blocks,
});

const boundaries = liveness.analyzeBlockLiveness;

function slots(actual: ReadonlySet<number>, expected: number[]) {
    assert.deepEqual(
        [...actual].sort((a, b) => a - b),
        expected,
    );
}

test("block-only liveness solves back edges and switch successors", () => {
    const result = boundaries(
        fn([
            {
                id: 10,
                operations: [],
                terminator: { kind: "jump", target: 20 },
            },
            {
                id: 20,
                operations: [
                    {
                        kind: "binary",
                        dest: 1,
                        operator: "+",
                        left: 1,
                        right: 2,
                    },
                ],
                terminator: { kind: "jump", target: 30 },
            },
            {
                id: 30,
                operations: [],
                terminator: {
                    kind: "switch",
                    value: 0,
                    low: 0,
                    targets: [20, 40],
                    otherwise: 40,
                },
            },
            {
                id: 40,
                operations: [],
                terminator: { kind: "return", value: 1 },
            },
        ]),
    );
    slots(result.get(10)!.liveIn, [0, 1, 2]);
    slots(result.get(20)!.liveOut, [0, 1, 2]);
    slots(result.get(30)!.liveIn, [0, 1, 2]);
    slots(result.get(40)!.liveIn, [1]);
});

test("block boundaries preserve handler inputs before overwrites and kill all multi-result slots", () => {
    const input = fn([
        {
            id: 10,
            exceptionTarget: 90,
            operations: [
                { kind: "constant", dest: 0, value: 1 },
                { kind: "binary", dest: 1, operator: "+", left: 0, right: 2 },
            ],
            terminator: { kind: "jump", target: 20 },
        },
        {
            id: 20,
            operations: [
                { kind: "getIterator", iterator: 3, next: 4, object: 1 },
                {
                    kind: "iteratorStep",
                    dest: 5,
                    done: 6,
                    iterator: 3,
                    next: 4,
                },
                { kind: "yieldDelegated", dest: 7, mode: 8, source: 5 },
                { kind: "binary", dest: 9, operator: "+", left: 7, right: 8 },
            ],
            terminator: { kind: "return", value: 9 },
        },
        {
            id: 90,
            operations: [{ kind: "copy", dest: 2, source: 0 }],
            terminator: { kind: "throw", value: 2 },
        },
    ]);
    const result = boundaries(input);
    slots(result.get(10)!.liveIn, [0, 2]);
    slots(result.get(10)!.liveOut, [0, 1]);
    slots(result.get(20)!.liveIn, [1]);
    slots(result.get(90)!.liveIn, [0]);
    const full = liveness.analyzeLiveness(input);
    slots(full.get(20)!.before[1]!, [3, 4]);
    slots(full.get(20)!.before[2]!, [5]);
    slots(full.get(20)!.before[3]!, [7, 8]);
    // Consumers may retain snapshots: changing one must not corrupt boundaries
    // or an adjacent snapshot used for roots and copy elimination.
    (full.get(20)!.before[2]! as Set<number>).clear();
    slots(full.get(20)!.before[1]!, [3, 4]);
    slots(full.get(20)!.before[3]!, [7, 8]);
    slots(full.get(20)!.liveIn, [1]);
    slots(full.get(10)!.liveOut, [0, 1]);
});

test("block-only liveness respects the implicit pinned-local floor", () => {
    const count = Math.max(257, liveness.pinnedLocalThreshold + 1);
    const result = boundaries(
        fn(
            [
                {
                    id: 0,
                    operations: [{ kind: "copy", dest: count + 1, source: 0 }],
                    terminator: {
                        kind: "branch",
                        condition: count,
                        yes: 1,
                        no: 1,
                    },
                },
                {
                    id: 1,
                    operations: [],
                    terminator: { kind: "return", value: count + 1 },
                },
            ],
            count,
        ),
    );
    slots(result.get(0)!.liveIn, [count]);
    slots(result.get(0)!.liveOut, [count + 1]);
    assert.equal(liveness.isLive(result.get(0)!.liveIn, 0, count), true);
});

test("both liveness APIs reject duplicate blocks and missing normal or exceptional successors", () => {
    for (const analyze of [boundaries, liveness.analyzeLiveness]) {
        assert.throws(
            () =>
                analyze(
                    fn([
                        {
                            id: 0,
                            operations: [],
                            terminator: { kind: "return", value: -1 },
                        },
                        {
                            id: 0,
                            operations: [],
                            terminator: { kind: "return", value: -1 },
                        },
                    ]),
                ),
            /Duplicate IR block 0/,
        );
        for (const block of [
            { id: 0, operations: [], terminator: { kind: "jump", target: 99 } },
            {
                id: 0,
                exceptionTarget: 99,
                operations: [],
                terminator: { kind: "return", value: -1 },
            },
        ] as BlockIR[])
            assert.throws(
                () => analyze(fn([block])),
                /Missing IR successor 99/,
            );
    }
});

test("captured self-hosted graph has identical ordered boundaries without operation snapshots", () => {
    const input: FunctionIR = JSON.parse(
        readFileSync(
            new URL(
                "../../tests/fixtures/selfhost-regexp-run-ir.json",
                import.meta.url,
            ),
            "utf8",
        ),
    );
    const original = JSON.stringify(input);
    const full = liveness.analyzeLiveness(input);
    const result = boundaries(input);
    assert.deepEqual([...result.keys()], [...full.keys()]);
    for (const [id, boundary] of result) {
        assert.deepEqual(
            [...boundary.liveIn],
            [...full.get(id)!.liveIn],
            `entry ${id}`,
        );
        assert.deepEqual(
            [...boundary.liveOut],
            [...full.get(id)!.liveOut],
            `exit ${id}`,
        );
        assert.equal("before" in boundary, false);
        assert.equal("beforeTerminator" in boundary, false);
    }
    assert.equal(JSON.stringify(input), original);
});
