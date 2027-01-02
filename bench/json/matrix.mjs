// Node-side inventory. Only plain data crosses into a benchmark process.
// Never build a large fixture while enumerating cases.
import { pairedRecord } from "./fixtures.mjs";

const cases = [];
const seed = 731;

function add(group, variant, rows, options = {}) {
    const { tier = "extended", operation = "stringify", ...size } = options;
    cases.push(
        Object.freeze({
            id: [operation, group, variant, rows].join("."),
            group,
            variant,
            operation,
            tier,
            seed,
            rows,
            ...size,
        }),
    );
}

for (const rows of [1000, 10000, 100000, 1000000]) {
    for (const [variant, width] of [
        ["narrow", 2],
        ["events", 6],
        ["wide", 32],
    ]) {
        const tier =
            rows === 1000000
                ? "stress"
                : rows === 1000 && variant === "events"
                  ? "smoke"
                  : "extended";
        add("homogeneous", variant, rows, { width, tier });
    }
}

for (const shapes of [2, 4, 16]) {
    add("polymorphic", "alternating-" + shapes, 10000, { shapes });
}
for (const variant of ["random-order", "missing-extra", "mostly-unique"]) {
    add("polymorphic", variant, 10000);
}

for (const width of [63, 64, 65]) {
    for (const pattern of ["uniform", "alternating", "midpoint"]) {
        add("boundary", pattern + "-" + width, 1000, { width, pattern });
    }
}

// Calibrate on serialized bytes, including UTF-8, quotes and property names.
// Only the ASCII padding varies, so the adjustment is exactly one byte per unit.
for (const rows of [1, 512]) {
    const bytes = Buffer.byteLength(JSON.stringify(pairedRecord(64, 16)));
    const overhead = Buffer.byteLength(JSON.stringify(pairedRecord(1, 0)));
    const targetBytes = (bytes + 1) * rows + 1;
    const tier = rows === 1 ? "smoke" : "extended";
    add("paired", "many-short", rows, {
        width: 64,
        padding: 16,
        targetBytes,
        tier,
    });
    add("paired", "one-long", rows, {
        width: 1,
        padding: bytes - overhead,
        targetBytes,
        tier,
    });
}

for (const variant of [
    "short-ascii",
    "long-ascii",
    "cyrillic",
    "cjk",
    "emoji",
    "mixed-unicode",
    "escaping",
    "controls",
    "lone-surrogates",
]) {
    add("strings", variant, variant === "long-ascii" ? 1000 : 10000);
}
for (const variant of [
    "small-integers",
    "large-integers",
    "floats",
    "scientific",
    "mixed",
    "telemetry",
    "coordinates",
]) {
    add("numbers", variant, 10000);
}
add("nested", "shallow-wide", 1000, { width: 100 });
for (const variant of ["deep-objects", "deep-arrays", "mixed"]) {
    add("nested", variant, 100, { depth: 100 });
}
add("nested", "shared", 10000);
for (const variant of [
    "replacer-function",
    "replacer-array",
    "toJSON",
    "getters",
    "pretty",
    "dictionary",
]) {
    add("generic", variant, 10000);
}
for (const variant of [
    "repeated-keys",
    "repeated-sequence",
    "unique-sequences",
    "escaped-keys",
    "numeric-array",
    "nested",
    "reviver",
]) {
    add("parsing", variant, 10000, { operation: "parse" });
}
for (const variant of [
    "rest",
    "database",
    "logs",
    "telemetry",
    "video-events",
    "bounding-boxes",
    "configuration",
    "http",
]) {
    add("application", variant, 10000);
}

// A small cross-section for local iteration. These are distinct sizes, not
// scaled runs reported under the IDs of the hosted workloads.
add("boundary", "midpoint-64", 32, {
    width: 64,
    pattern: "midpoint",
    tier: "smoke",
});
add("polymorphic", "random-order", 128, { tier: "smoke" });
add("strings", "mixed-unicode", 128, { tier: "smoke" });
add("numbers", "mixed", 128, { tier: "smoke" });
add("nested", "mixed", 8, { depth: 16, tier: "smoke" });
add("generic", "getters", 128, { tier: "smoke" });
add("application", "http", 128, { tier: "smoke" });
for (const variant of ["escaped-keys", "reviver"]) {
    add("parsing", variant, 128, { operation: "parse", tier: "smoke" });
}

// Decimal MB. One fixed-width record including its separator costs 1000 bytes.
for (const mb of [1, 10, 20, 100, 200]) {
    for (const operation of ["stringify", "parse"]) {
        add("memory", "records", mb * 1000, {
            operation,
            targetBytes: mb * 1000000,
            tier: mb > 100 ? "stress" : "extended",
        });
    }
}

export const matrix = Object.freeze(cases);

// Extended includes the smoke controls. Stress is a separate opt-in selection.
export function selectCases(mode = "smoke") {
    if (mode === "extended") return matrix.filter((c) => c.tier !== "stress");
    if (mode === "smoke" || mode === "stress")
        return matrix.filter((c) => c.tier === mode);
    throw new Error("Unknown JSON benchmark mode: " + mode);
}
