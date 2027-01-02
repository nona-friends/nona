import test from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { constructorCapacityOptions } from "../src/runtime/abi.js";
import { maxInlineCapacity, maxShapes } from "../src/shape-limits.js";
import { requireHostTarget } from "../src/target.js";
import { compileToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import {
    constructorDiagnosticBytes,
    constructorDiagnosticFields as fields,
    constructorDiagnosticMode,
    constructorHistogramStride,
} from "../src/runtime/constructor-diagnostics.js";

const target = requireHostTarget();
const diagnosticTest =
    target === "win32-x64" || target === "linux-x64" ? test : test.skip;

function withPolicy<T>(
    policy: string | undefined,
    body: () => T,
    limit?: number,
): T {
    const changes = {
        NONA_CONSTRUCTOR_CAPACITY: policy,
        NONA_CONSTRUCTOR_SHAPE_LIMIT: limit?.toString(),
    };
    const previous = Object.fromEntries(
        Object.keys(changes).map((key) => [key, process.env[key]]),
    );
    function set(values: Record<string, string | undefined>) {
        for (const [key, value] of Object.entries(values)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
    set(changes);
    try {
        return body();
    } finally {
        set(previous);
    }
}

test("constructor capacity is opt-in and the shape budget can only be lowered", () => {
    assert.deepEqual(withPolicy(undefined, constructorCapacityOptions), {
        policy: "current",
        shapeLimit: maxShapes,
    });
    assert.equal(
        withPolicy("repeated", constructorCapacityOptions).shapeLimit,
        maxShapes - (maxInlineCapacity + 1),
    );
    assert.throws(
        () => withPolicy("other", constructorCapacityOptions),
        /Invalid constructor/,
    );
    for (const limit of [0, 2.5, maxShapes, NaN])
        assert.throws(
            () => withPolicy("repeated", constructorCapacityOptions, limit),
            /Invalid constructor/,
        );
});

function run(
    source: string,
    diagnostics: boolean,
    gcStress = false,
    realms = 0,
) {
    const previous = process.env.NONA_MEMORY_DIAGNOSTICS;
    process.env.NONA_MEMORY_DIAGNOSTICS = diagnostics ? "1" : "0";
    try {
        const result = runOnHost(source, { gcStress, realms });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    } finally {
        if (previous === undefined) delete process.env.NONA_MEMORY_DIAGNOSTICS;
        else process.env.NONA_MEMORY_DIAGNOSTICS = previous;
    }
}

function census(
    body: string,
    bins: [number, number][],
    { gcStress = false, extraRealm = false } = {},
) {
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
        ${extraRealm ? "const other = __nonaCreateRealm();" : ""}
        snap(before, ${constructorDiagnosticMode});
        ${body}
        snap(after, ${constructorDiagnosticMode});
        console.log([${offsets.map((i) => `after[${2 * i}]-before[${2 * i}]`).join(",")}].join(","));
        console.log(keep.length);
    `,
        true,
        gcStress,
        extraRealm ? 1 : 0,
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
            const result = withPolicy("current", () =>
                census(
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
                    { gcStress: stress },
                ),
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

diagnosticTest("instance retained only by another realm's prototype", () => {
    const result = withPolicy("current", () =>
        census(
            `
        function C() { this.a=1; this.b=2; this.c=3; this.d=4; this.e=5; }
        // Return before collection so no local keeps the instance alive.
        function install() { other.Object.prototype.hold = new C(); }
        install();
        const keep = [other];
    `,
            [[4, 5]],
            { extraRealm: true },
        ),
    );
    assert.equal(result.instancesAllocated, 1);
    assert.equal(result.backingsAllocated, 1);
    assert.equal(result.rootPromotions, 1);
    assert.equal(result.liveInstances, 1);
    assert.equal(result.objectBytes, 176);
    assert.equal(result.backingBytes, 112);
    assert.equal(result.unusedBackingSlots, 3);
    assert.deepEqual(result.histogram, [1]);
});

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
        try {
            const view = new Uint32Array(${constructorDiagnosticBytes / 4 - 1});
            globalThis.__nonaMemoryDiagnostic(view, ${constructorDiagnosticMode});
        } catch (e) { console.log(e instanceof RangeError); }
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

for (const stress of [false, true]) {
    diagnosticTest(
        `repeated growth requires two distinct overflows within four allocations (stress=${stress})`,
        () => {
            const result = withPolicy("repeated", () =>
                census(
                    `
            class Row {
                constructor(n) {
                    for (let i = 0; i < n; ++i) this["k"+i] = i;
                }
            }
            const keep = [];
            // First pair is five allocations apart. The next is four apart.
            for (const n of [21,1,1,1,1,5,1,1,1,5,6,6,6])
                keep.push(new Row(n));
            const literal = {};
            for (let i = 0; i < 10; i++) literal["k"+i] = i;
            keep.push(literal);
        `,
                    [
                        [4, 21],
                        [4, 1],
                        [4, 5],
                        [5, 6],
                        [6, 6],
                    ],
                    { gcStress: stress },
                ),
            );
            assert.equal(result.rootPromotions, 2);
            assert.equal(result.backingReallocations, 3);
            assert.equal(result.backingsAllocated, 8);
            assert.deepEqual(result.histogram, [1, 7, 2, 2, 1]);
        },
    );

    for (const policy of ["current", "repeated"]) {
        test(`constructor layouts match Node after promotion (${policy}, stress=${stress})`, () => {
            const source = `
                class Base {
                    constructor(v) { this.a = v; this.b = v+1; }
                    get sum() { return this.a + this.b; }
                }
                class Child extends Base {
                    constructor(v) {
                        super(v);
                        this.c = v+2; this.d = v+3; this.e = v+4;
                    }
                }
                function read(o) { return [o.a,o.e,o.sum].join(); }
                const rows = [];
                for (let i = 0; i < 5; i++) {
                    const row = new Child(i);
                    rows.push(row);
                    console.log(read(row));
                }
                const old = rows[0], fresh = rows[4];
                old.e += 10; fresh.e += 20;
                console.log(read(old), read(fresh), Object.keys(old).join());
                const d = Object.getOwnPropertyDescriptor(old,"e");
                console.log(d.value,d.writable,d.configurable,d.enumerable);
                Object.defineProperty(old,"alias",{
                    get() { return this.e; }, set(v) { this.e = v; }, enumerable:true
                });
                old.alias = 42;
                Object.defineProperty(old,"hidden",{value:17});
                console.log(old.alias, old.hidden, Object.keys(old).join(), read(old));
                delete fresh.b; fresh.b = 90;
                console.log(Object.keys(fresh).join(), read(fresh));
                Object.setPrototypeOf(rows[1], {sum: 88});
                console.log(read(rows[1]), read(rows[2]), rows[1] instanceof Child);
                function Plain(v) { this.a=v; this.b=2; this.c=3; this.d=4; this.e=v+4; }
                Plain.prototype.sum = 8;
                for (let i=0; i<5; ++i) {
                    if (i===3) Plain.prototype = {sum: 11};
                    const p = new Plain(i);
                    console.log(read(p), p instanceof Plain);
                }
                const many = rows[2];
                for (let i=0; i<130; ++i) many["k"+i] = i;
                console.log(read(many), Object.keys(many).length, many.k122, many.k129);
            `;
            const expected = runOracle(source);
            assert.equal(
                withPolicy(policy, () => run(source, false, stress)),
                expected.stdout.trim(),
            );
        });
    }
}

diagnosticTest(
    "isolated overflows expire and repeated promotion stops at the inline limit",
    () => {
        const result = withPolicy("repeated", () =>
            census(
                `
        function Row(n) { for (let i=0; i<n; i++) this["k"+i] = i; }
        const keep = [];
        for (let i=0; i<=2000; i++) keep.push(new Row(i%1000===0 ? 9 : 1));
        function Wide() { for (let i=0; i<65; i++) this["f"+i] = i; }
        for (let i=0; i<123; i++) keep.push(new Wide());
    `,
                [
                    [4, 9],
                    [4, 1],
                    [63, 65],
                    [64, 65],
                ],
            ),
        );
        assert.deepEqual(result.histogram, [3, 1998, 2, 3]);
        assert.equal(result.rootPromotions, maxInlineCapacity - 4);
    },
);

diagnosticTest(
    "the repeated budget covers roots, successors, transitions and retained tables",
    () => {
        const limit = 1024;
        const output = withPolicy(
            "repeated",
            () =>
                run(
                    `
        const snap = globalThis.__nonaMemoryDiagnostic;
        const view = new Uint32Array(${constructorDiagnosticBytes / 4});
        function Row() { this.a=1; this.b=2; this.c=3; this.d=4; this.e=5; }
        function Key(i) { this["key"+i] = i; }
        function Late(i) { this.x = i; }
        Late.prototype.y = 17;
        const old = new Row();
        for (let i=0; i<1100; i++) new Key(i);
        snap(view, ${constructorDiagnosticMode});
        const shapes = view[${2 * fields.indexOf("shapes")}];
        const promotions = view[${2 * fields.indexOf("rootPromotions")}];
        const again = new Row();
        let sum = 0;
        for (let i=0; i<5; i++) {
            const late = new Late(i);
            sum += late.x + late.y;
        }
        const last = new Key(1101);
        snap(view, ${constructorDiagnosticMode});
        console.log(shapes,view[${2 * fields.indexOf("shapes")}],
            view[${2 * fields.indexOf("shapeBytes")}],view[${2 * fields.indexOf("transitionTableBytes")}],
            view[${2 * fields.indexOf("rootPromotions")}]-promotions);
        console.log(old.e, again.e, last.key1101, sum);
    `,
                    true,
                ),
            limit,
        );
        const [counts, values] = output.split(/\r?\n/);
        const [before, after, bytes, tables, promotions] = counts!
            .split(" ")
            .map(Number);
        assert.equal(before, limit);
        assert.equal(after, limit);
        assert.equal(bytes, limit * 96);
        assert.ok(tables! > 0 && tables! <= limit * (8 + 8 * 16));
        assert.equal(promotions, 0);
        assert.equal(values, "5 5 1101 95");
    },
);
