import { Buffer } from "node:buffer";
import { readFileSync, writeFileSync } from "node:fs";
import { makeFixture, reviver, valueChecksum } from "./fixtures.mjs";

// Do not even parse a configuration document before a cold JSON.parse.
export const spec = {
    operation: process.env.JSON_OPERATION,
    group: process.env.JSON_GROUP,
    variant: process.env.JSON_VARIANT,
    pattern: process.env.JSON_PATTERN,
    rows: Number(process.env.JSON_ROWS),
    seed: Number(process.env.JSON_SEED),
    width: Number(process.env.JSON_WIDTH),
    shapes: Number(process.env.JSON_SHAPES),
    depth: Number(process.env.JSON_DEPTH),
    padding: Number(process.env.JSON_PADDING),
};
export const phase = process.env.JSON_PHASE;
export const count = Number(process.env.JSON_COUNT);
export const verify = process.env.JSON_VERIFY === "1";

function operation(toBytes) {
    if (phase === "generate") return () => makeFixture(spec);
    if (phase === "read") return () => readFileSync("input.json");
    if (phase === "write") {
        const bytes = readFileSync("input.json");
        return () => writeFileSync("output.json", bytes);
    }
    if (phase === "encode" || phase === "parse") {
        const input = readFileSync("input.json", "utf8");
        if (phase === "encode") return () => Buffer.from(input, "utf8");
        if (spec.variant === "reviver") return () => JSON.parse(input, reviver);
        return () => JSON.parse(input);
    }
    const { value, replacer, space } = makeFixture(spec);
    if (phase === "stringify")
        return () => JSON.stringify(value, replacer, space);
    if (phase === "stringify-encode")
        return () =>
            Buffer.from(JSON.stringify(value, replacer, space), "utf8");
    if (phase === "direct" && toBytes)
        return () => toBytes(value, replacer, space);
    throw new Error("Unsupported phase " + phase);
}

export function run(toBytes) {
    const perform = operation(toBytes);
    if (verify) {
        const result = perform();
        if (phase === "parse") {
            console.log(valueChecksum(result));
            return;
        }
        if (phase === "generate")
            writeFileSync(
                "output.json",
                JSON.stringify(result.value, result.replacer, result.space),
            );
        else if (phase !== "write") writeFileSync("output.json", result);
        console.log("verified");
        return;
    }
    const times = [];
    for (let i = 0; i < count; i++) {
        const start = performance.now();
        const result = perform();
        const elapsed = performance.now() - start;
        if (phase !== "write" && result === undefined)
            throw new Error("Missing result");
        times.push(elapsed);
    }
    console.log(times.join(","));
}
