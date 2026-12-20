import assert from "node:assert/strict";
import { fullRuntimeLink, preludeSet } from "../../src/link.js";
import { runOnHost, executionFailure } from "./host.js";
import { runOracle } from "./oracle.js";

// Constructor validation reaches the same compile cache as exec. Keep the
// filler patterns small because every allocation triggers a collection.
export const fillCache = `
for (let i = 0; i < 256; i++) new RegExp(String.fromCharCode(1024 + i));
`;

export function checkCachePolicies(source: string): void {
    const expected = runOracle(source).stdout;
    for (const regexpCache of ["clear", "protect"] as const) {
        const actual = runOnHost(source, {
            gcStress: true,
            link: {
                ...fullRuntimeLink,
                regexpCache,
                unicodeProperties: false,
                unicodeSets: false,
                unicodeStringProperties: false,
                preludes: { ...preludeSet(false), es2021: true, annexB: true },
            },
        });
        const detail = regexpCache + " " + executionFailure(actual);
        assert.equal(actual.status, 0, detail);
        assert.equal(actual.stdout, expected, detail);
    }
}
