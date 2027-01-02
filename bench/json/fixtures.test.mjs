import assert from "node:assert/strict";
import { test } from "node:test";
import { matrix, selectCases } from "./matrix.mjs";
import { makeFixture, prepareParseInput, valueChecksum } from "./fixtures.mjs";
import { oracle } from "./oracle.mjs";

// Exercise even stress variants without allocating their hosted sizes.
function sample(group, variant, rows = 8) {
    const spec = matrix.find((c) => c.group === group && c.variant === variant);
    assert.ok(spec, group + "." + variant);
    return { ...spec, rows };
}

function output(spec) {
    const { value, replacer, space } = makeFixture(spec);
    return JSON.stringify(value, replacer, space);
}

test("stable, serializable metadata and reproducible small inputs for all variants", () => {
    assert.equal(new Set(matrix.map((c) => c.id)).size, matrix.length);
    for (const spec of matrix) {
        assert.equal(
            spec.id,
            [spec.operation, spec.group, spec.variant, spec.rows].join("."),
        );
        assert.ok(Number.isInteger(spec.rows) && spec.rows > 0);
        assert.equal(spec.seed, 731);
        assert.deepEqual(JSON.parse(JSON.stringify(spec)), spec);
        const tiny = { ...spec, rows: 4 };
        const first = oracle(tiny);
        assert.deepEqual(oracle(tiny), first, spec.id);
        assert.match(first.outputSha256 ?? first.inputSha256, /^[0-9a-f]{64}$/);
        if (spec.operation === "parse") {
            assert.equal(JSON.parse(prepareParseInput(tiny)).length, 4);
            assert.ok(Number.isInteger(first.valueChecksum));
        } else {
            assert.equal(spec.operation, "stringify");
            const data = JSON.parse(output(tiny));
            assert.equal(
                (data.items ?? data.results ?? data.services ?? data).length,
                4,
            );
        }
    }
    const required = {
        polymorphic:
            "alternating-2 alternating-4 alternating-16 random-order missing-extra mostly-unique",
        strings:
            "short-ascii long-ascii cyrillic cjk emoji mixed-unicode escaping controls lone-surrogates",
        numbers:
            "small-integers large-integers floats scientific mixed telemetry coordinates",
        nested: "shallow-wide deep-objects deep-arrays mixed shared",
        generic:
            "replacer-function replacer-array toJSON getters pretty dictionary",
        parsing:
            "repeated-keys repeated-sequence unique-sequences escaped-keys numeric-array nested reviver",
        application:
            "rest database logs telemetry video-events bounding-boxes configuration http",
    };
    for (const [group, variants] of Object.entries(required)) {
        for (const name of variants.split(" ")) {
            const spec = sample(group, name);
            assert.equal(
                spec.operation,
                group === "parsing" ? "parse" : "stringify",
            );
        }
    }
});

test("smoke stays small and stress never enters extended", () => {
    const smoke = selectCases();
    assert.ok(smoke.length > 0 && smoke.length <= 12);
    assert.ok(smoke.some((c) => c.operation === "parse"));
    assert.ok(smoke.some((c) => c.operation === "stringify"));
    let bytes = 0;
    for (const spec of smoke) {
        assert.ok(spec.rows <= 1000 && (spec.targetBytes ?? 0) <= 100000);
        const result = oracle(spec);
        bytes += result.inputBytes ?? result.outputBytes;
    }
    assert.ok(bytes < 250000);
    const extended = selectCases("extended");
    const stress = selectCases("stress");
    assert.ok(smoke.every((c) => extended.includes(c)));
    assert.equal(extended.length + stress.length, matrix.length);
    for (const spec of matrix) {
        assert.equal(
            stress.includes(spec),
            spec.rows === 1000000 || spec.targetBytes > 100000000,
        );
        assert.equal(extended.includes(spec), !stress.includes(spec));
    }
    assert.throws(() => selectCases("typo"), /Unknown/);
});

test("homogeneous sizes and exact event property order, values and UTF-8 digest", () => {
    for (const width of [2, 6, 32]) {
        const cases = matrix.filter(
            (c) => c.group === "homogeneous" && c.width === width,
        );
        assert.deepEqual(
            cases.map((c) => c.rows),
            [1000, 10000, 100000, 1000000],
        );
        for (const spec of cases) {
            const { value } = makeFixture({ ...spec, rows: 3 });
            assert.equal(Object.keys(value[0]).length, width);
            assert.deepEqual(Object.keys(value[0]), Object.keys(value[2]));
        }
    }
    const events = matrix.find(
        (c) => c.id === "stringify.homogeneous.events.100000",
    );
    assert.ok(events);
    const tiny = { ...events, rows: 1000 };
    assert.deepEqual(makeFixture(tiny).value[105], {
        id: 105,
        cameraId: 41,
        timestamp: 1700000000105,
        type: "heartbeat",
        confidence: 0.04,
        active: true,
    });
    assert.deepEqual(oracle(tiny), {
        outputBytes: 100750,
        outputSha256:
            "38978aacc568a2a175bb1270385c5d3e2aa17fd85f85a1757392c32b2fb38ecc",
    });
});

test("shaped-key boundary changes one ordinary key, without changing width or values", () => {
    for (const width of [63, 64, 65]) {
        for (const pattern of ["uniform", "alternating", "midpoint"]) {
            const spec = sample("boundary", pattern + "-" + width);
            const { value } = makeFixture(spec);
            for (const [i, row] of value.entries()) {
                const keys = Object.keys(row);
                assert.equal(keys.length, width);
                const changed =
                    pattern === "alternating"
                        ? i % 2 === 1
                        : pattern === "midpoint" && i === 4;
                for (let j = 0; j < width; j++) {
                    assert.equal(
                        keys[j],
                        (changed && j === Math.floor(width / 2) ? "g" : "f") +
                            j,
                    );
                    assert.equal(row[keys[j]], i + j);
                }
            }
        }
    }
});

test("shape counts, seeded permutations and missing or additional keys", () => {
    const shapes = (name) =>
        makeFixture(sample("polymorphic", name, 100)).value.map((row) =>
            Object.keys(row).join(","),
        );
    for (const n of [2, 4, 16]) {
        const keys = shapes("alternating-" + n);
        assert.equal(new Set(keys).size, n);
        assert.deepEqual(keys.slice(0, -n), keys.slice(n));
    }
    assert.equal(new Set(shapes("mostly-unique")).size, 91);
    assert.deepEqual(shapes("missing-extra").slice(0, 3), [
        "id,name",
        "id",
        "id,name,extra",
    ]);
    const keys = shapes("random-order");
    assert.ok(new Set(keys).size > 50);
    assert.equal(
        new Set(keys.map((k) => k.split(",").sort().join(","))).size,
        1,
    );
    const spec = sample("polymorphic", "random-order");
    assert.notEqual(output(spec), output({ ...spec, seed: spec.seed + 1 }));
});

test("paired sizes match actual UTF-8 bytes, including non-ASCII and framing", () => {
    for (const rows of [1, 512]) {
        const pair = matrix.filter(
            (c) => c.group === "paired" && c.rows === rows,
        );
        assert.deepEqual(
            pair.map((c) => c.width),
            [64, 1],
        );
        for (const spec of pair) {
            const text = output(spec);
            assert.equal(Buffer.byteLength(text), pair[0].targetBytes);
            assert.equal(spec.targetBytes, pair[0].targetBytes);
            assert.equal(spec.targetBytes - text.length, rows);
            assert.equal(Object.keys(JSON.parse(text)[0]).length, spec.width);
        }
    }
});

test("fixed-width memory records meet decimal byte targets for both operations", () => {
    for (const operation of ["stringify", "parse"]) {
        const specs = matrix.filter(
            (c) => c.group === "memory" && c.operation === operation,
        );
        assert.deepEqual(
            specs.map((c) => c.targetBytes / 1e6),
            [1, 10, 20, 100, 200],
        );
        for (const spec of specs) {
            const tiny = { ...spec, rows: 3 };
            const text =
                operation === "parse" ? prepareParseInput(tiny) : output(tiny);
            const stride = (Buffer.byteLength(text) - 1) / tiny.rows;
            assert.ok(Math.abs(stride * spec.rows + 1 - spec.targetBytes) <= 1);
            assert.ok(100000 + spec.rows - 1 < 1000000);
        }
    }
    const small = sample("memory", "records", 1000);
    const text = output(small);
    assert.equal(Buffer.byteLength(text), 1000001);
    assert.equal(prepareParseInput({ ...small, operation: "parse" }), text);
});

test("UTF-8 lengths and JS escaping cover lone surrogates, controls and multibyte text", () => {
    const text = (name) => output(sample("strings", name, 1));
    assert.equal(text("lone-surrogates"), '["\\ud800x\\udfff0"]');
    assert.equal(text("controls"), '["\\u0000\\b\\t\\n\\f\\r\\u001f0"]');
    assert.match(text("escaping"), /\\"\\\\/);
    for (const name of ["cyrillic", "cjk", "emoji", "mixed-unicode"]) {
        assert.ok(Buffer.byteLength(text(name)) > text(name).length);
        assert.equal(
            oracle(sample("strings", name, 1)).outputBytes,
            Buffer.byteLength(text(name)),
        );
    }
});

test("special serialization paths exercise real callbacks, accessors and aliases", () => {
    const spec = (name) => sample("generic", name, 2);
    assert.equal(
        output(spec("replacer-array")),
        '[{"value":0,"id":0},{"value":2,"id":1}]',
    );
    const expected = '[{"id":0,"value":0},{"id":1,"value":2}]';
    assert.equal(output(spec("replacer-function")), expected);
    assert.equal(output(spec("dictionary")), expected);
    assert.equal(output(spec("getters")), expected);
    assert.ok(
        Object.getOwnPropertyDescriptor(
            makeFixture(spec("getters")).value[0],
            "value",
        ).get,
    );
    assert.equal(output(spec("toJSON")), '[{"value":0},{"value":2}]');
    assert.match(output(spec("pretty")), /\n    "id": 0/);
    const { value } = makeFixture(sample("nested", "shared"));
    assert.equal(value[0].a, value[1].b);
    assert.match(output(sample("numbers", "scientific")), /e-15,2e\+25/);
});

test("parse inputs retain exact spelling and order, and reviver checks the transformed result", () => {
    const spec = (name) => sample("parsing", name, 2);
    const input = (name) => prepareParseInput(spec(name));
    const normal = '[{"id":0,"value":1},{"id":1,"value":2}]';
    assert.equal(input("repeated-sequence"), normal);
    assert.equal(
        input("repeated-keys"),
        '[{"id":0,"value":1},{"value":2,"id":1}]',
    );
    assert.equal(
        input("unique-sequences"),
        '[{"id0":0,"value0":1},{"id1":1,"value1":2}]',
    );
    assert.equal(
        input("escaped-keys"),
        '[{"\\u0069d":0,"v\\u0061lue":1},{"\\u0069d":1,"v\\u0061lue":2}]',
    );
    assert.equal(input("reviver"), normal);
    const plain = oracle(spec("repeated-sequence"));
    const escaped = oracle(spec("escaped-keys"));
    assert.notEqual(plain.inputSha256, escaped.inputSha256);
    assert.equal(plain.valueChecksum, escaped.valueChecksum);
    const revived = oracle(spec("reviver"));
    assert.equal(plain.inputSha256, revived.inputSha256);
    assert.notEqual(plain.valueChecksum, revived.valueChecksum);
    assert.equal(
        revived.valueChecksum,
        valueChecksum([
            { id: 0, value: 2 },
            { id: 1, value: 4 },
        ]),
    );
    assert.throws(() => makeFixture(spec("reviver")), /stringify/);
});

test("full checksum distinguishes late mutations, types, boundaries, keys and order", () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
        id: i,
        nested: [null, true, "x"],
    }));
    const before = valueChecksum(rows);
    rows[997].nested[2] = "y";
    assert.notEqual(before, valueChecksum(rows));
    const values = [
        0,
        -0,
        false,
        "0",
        null,
        [],
        {},
        ["ab", "c"],
        ["a", "bc"],
        { a: 1, b: 2 },
        { b: 2, a: 1 },
        { a: 1, c: 2 },
        "\ud800",
        "\udfff",
        "�",
    ];
    assert.equal(new Set(values.map(valueChecksum)).size, values.length);
});
