// Node only. Compute expectations independently of benchmark execution.
import { sha256 } from "../lib/json-memory.mjs";
import {
    makeFixture,
    prepareParseInput,
    reviver,
    valueChecksum,
} from "./fixtures.mjs";

// Optionally stage the exact document used for the expectation, avoiding a
// second large fixture on the host during memory and stress runs.
export function oracle(spec, stage) {
    if (spec.operation === "parse") {
        const input = prepareParseInput(spec);
        stage?.(input);
        const parsed = JSON.parse(
            input,
            spec.variant === "reviver" ? reviver : undefined,
        );
        return {
            inputBytes: Buffer.byteLength(input),
            inputSha256: sha256(input),
            valueChecksum: valueChecksum(parsed),
        };
    }
    const { value, replacer, space } = makeFixture(spec);
    const output = JSON.stringify(value, replacer, space);
    stage?.(output);
    return {
        outputBytes: Buffer.byteLength(output),
        outputSha256: sha256(output),
    };
}
