// Node only. Compute expectations independently of benchmark execution.
import { sha256 } from "../lib/json-memory.mjs";
import {
    makeFixture,
    prepareParseInput,
    reviver,
    valueChecksum,
} from "./fixtures.mjs";

export function oracle(spec) {
    if (spec.operation === "parse") {
        const input = prepareParseInput(spec);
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
    return {
        outputBytes: Buffer.byteLength(output),
        outputSha256: sha256(output),
    };
}
