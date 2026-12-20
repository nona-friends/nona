import test from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { requireHostTarget } from "../src/target.js";
import { compileToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import {
    constructorDiagnosticBytes,
    constructorDiagnosticFields as fields,
    constructorHistogramStride,
} from "../src/runtime/constructor-diagnostics.js";

const target = requireHostTarget();
const diagnosticTest =
    target === "win32-x64" || target === "linux-x64" ? test : test.skip;

function run(source: string, diagnostics: boolean, gcStress = false) {
    const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
    process.env.NONA_MEMORY_DIAGNOSTICS = diagnostics ? "1" : "0";
    try {
        const result = runOnHost(source, { gcStress });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    } finally {
        if (previous === undefined) delete process.env.NONA_MEMORY_DIAGNOSTICS;
        else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
    }
}

function census(body: string, bins: [number, number][], gcStress = false) {
    const offsets = [
        ...fields.map((_, i) => i),
        ...bins.map(
            ([capacity, count]) =>
                fields.length + capacity * constructorHistogramStride + count,
        ),
    ];
    const output = run(
        `
        const snap = globalThis.__nonaMemoryDiagnostic;
        const before = new Uint32Array(${constructorDiagnosticBytes / 4});
        const after = new Uint32Array(${constructorDiagnosticBytes / 4});
        snap(before, 4);
        ${body}
        snap(after, 4);
        console.log([${offsets.map((i) => `after[${2 * i}]-before[${2 * i}]`).join(",")}].join(","));
        console.log(keep.length);
    `,
        true,
        gcStress,
    );
    const values = output.split(/\r?\n/)[0]!.split(",").map(Number);
    return {
        ...(Object.fromEntries(
            fields.map((name, i) => [name, values[i]]),
        ) as Record<(typeof fields)[number], number>),
        histogram: values.slice(fields.length),
    };
}

for (const stress of [false, true])
    diagnosticTest(
        `one promotion, two list replacements and a shared reference (stress=${stress})`,
        () => {
            const result = census(
                `
            class Item {
                constructor(wide) {
                    this.x = 1; this.y = 2;
                    if (wide) for(let i=0;i<11;i++) this["p"+i] = i;
                }
            }
            const keep = [];
            for(let i=0;i<3;i++) keep.push(new Item(i===0));
            keep.push(keep[0]);
            const literal = {};
            for(let i=0;i<6;i++) literal["f"+i] = i;
            keep.push(literal);
        `,
                [
                    [4, 13],
                    [5, 2],
                    [4, 6],
                ],
                stress,
            );
            assert.deepEqual(result, {
                instancesAllocated: 3,
                objectBytesAllocated: 176 + 2 * 192,
                backingsAllocated: 3,
                backingBytesAllocated: 112 + 176 + 304,
                backingReallocations: 2,
                rootPromotions: 1,
                liveInstances: 3,
                objectBytes: 176 + 2 * 192,
                unusedInlineSlots: 6,
                backingBytes: 304,
                unusedBackingSlots: 7,
                shapes: 23,
                shapeBytes: 23 * 96,
                transitionTableBytes: 0,
                histogram: [1, 2, 0],
            });
        },
    );

diagnosticTest(
    "large size classes, dropped instances and dictionary conversion",
    () => {
        const result = census(
            `
        function Wide(n) { for(let i=0;i<n;i++) this["k"+i]=i; }
        function discard() { new Wide(1); }
        discard();
        const keep = [new Wide(100), new Wide(3)];
        delete keep[1].k0;
    `,
            [
                [4, 100],
                [4, 1],
                [5, 3],
            ],
        );
        assert.equal(result.instancesAllocated, 3);
        assert.equal(result.liveInstances, 1);
        assert.equal(result.objectBytes, 176);
        // 128 values + count + heap header = 2096, rounded up to 2720.
        assert.equal(result.backingBytes, 2720);
        assert.equal(result.unusedBackingSlots, 32);
        assert.deepEqual(result.histogram, [1, 0, 0]);
    },
);

diagnosticTest("only the replacement transition table remains charged", () => {
    const result = census(
        `
        function Key(i) { this["key"+i] = i; }
        const keep = [];
        for(let i=0;i<32;i++) keep.push(new Key(i));
    `,
        [[4, 1]],
    );
    assert.equal(result.transitionTableBytes, 8 + 128 * 16);
    assert.equal(result.shapes, 33);
    assert.deepEqual(result.histogram, [32]);
});

diagnosticTest("constructor snapshot rejects a short view", () => {
    assert.equal(
        run(
            `
        try { globalThis.__nonaMemoryDiagnostic(new Uint32Array(${constructorDiagnosticBytes / 4 - 1}),4); }
        catch (e) { console.log(e instanceof RangeError); }
    `,
            true,
        ),
        "true",
    );
});

test("ordinary builds omit both the diagnostic hook and its native counters", () => {
    const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
    delete process.env.NONA_MEMORY_DIAGNOSTICS;
    try {
        const program = generate(compileToIR("class C {} new C();"));
        assert.equal(
            program.fragments.some((f) => f.name.startsWith("rt.memdiag.")),
            false,
        );
        assert.equal(
            run("console.log(typeof globalThis.__nonaMemoryDiagnostic)", false),
            "undefined",
        );
    } finally {
        if (previous !== undefined)
            process.env.NONA_MEMORY_DIAGNOSTICS = previous;
    }
});
