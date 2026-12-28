import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { withJsonBuffers } from "./helpers/json-buffers.js";
import { memoryDiagnosticFields as fields } from "../src/runtime/memory-diagnostics.js";
import { requireHostTarget } from "../src/target.js";

const target = requireHostTarget();
const skip = target !== "win32-x64" && target !== "linux-x64";
const at = (name: (typeof fields)[number]) => fields.indexOf(name) * 2;

function withNumberDiagnostics(body: () => void) {
    const previous = { ...process.env };
    try {
        process.env.NONA_MEMORY_DIAGNOSTICS = "1";
        body();
    } finally {
        for (const key of [
            "NONA_MEMORY_DIAGNOSTICS",
            "NONA_JSON_NUMBER_OUTPUT",
        ]) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
}

test(
    "numeric diagnostics separate selection, emission and managed copies",
    { skip },
    () =>
        withNumberDiagnostics(() => {
            for (const mode of ["direct", "managed"]) {
                process.env.NONA_JSON_NUMBER_OUTPUT = mode;
                const source = `import {stringifyToBuffer} from 'nona:json';
const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
const value=[0.1,-1.005,1e21,5e-324];
for(const f of [JSON.stringify,stringifyToBuffer]){
snap(out,1);const result=f(value);snap(out,0);
console.log(out[${at("numberSelections")}],out[${at("numberTemporaryStrings")}],
out[${at("numberTemporaryCopied")}],out[${at("numberBuilderCopied")}],
out[${at("numberEmittedBytes")}],out[${at("numberClockFrequency")}]>0,result.length);
}
snap(out,1);JSON.stringify([1,2,3]);snap(out,0);console.log(out[${at("numberSelections")}],out[${at("numberClockFrequency")}]);`;
                const { native } = runModulesOnHost(
                    { "main.mjs": source },
                    "main.mjs",
                    { gcStress: false },
                );
                assert.equal(native.status, 0, native.stderr);
                const rows = native.stdout.trim().split("\n");
                for (const [i, row] of rows.slice(0, 2).entries()) {
                    const [
                        selections,
                        strings,
                        temporary,
                        copied,
                        emitted,
                        clock,
                    ] = row.split(" ");
                    assert.equal(selections, "4");
                    assert.equal(clock, "true");
                    assert.equal(Number(strings), mode === "direct" ? 0 : 4);
                    assert.equal(
                        Number(temporary),
                        mode === "managed" ? 40 : 0,
                    );
                    assert.equal(
                        Number(copied),
                        mode === "managed" ? 40 / (i + 1) : 0,
                    );
                    assert.equal(
                        Number(emitted),
                        mode === "managed" ? 40 : 40 / (i + 1),
                    );
                    if (mode === "managed")
                        assert.equal(
                            Number(copied),
                            Number(temporary) / (i + 1),
                        );
                }
                assert.equal(
                    rows[2],
                    "0 0",
                    "integer control bypasses Schubfach",
                );
            }
        }),
);

test(
    "managed segmented UTF-8 numbers roll over without copying the prefix",
    { skip },
    () =>
        withNumberDiagnostics(() => {
            process.env.NONA_JSON_NUMBER_OUTPUT = "managed";
            // After '[' and 168 numbers with commas, 63 of 4096 bytes remain.
            // The last 23-character string needs a 69-byte UTF-8 reservation.
            const input = "const values=Array(169).fill(Number.MAX_VALUE);";
            const source = `import {stringifyToBuffer} from 'nona:json';
${input}
const out=new Uint32Array(${fields.length * 2}),snap=globalThis.__nonaMemoryDiagnostic;
snap(out,1);
const bytes=stringifyToBuffer(values);
snap(out,0);
console.log(out[${at("builderGrowths")}],out[${at("builderCopied")}],out[${at("builderCurrent")}],
    out[${at("numberTemporaryStrings")}],out[${at("numberBuilderCopied")}],out[${at("finalCopied")}]);
console.log(bytes.toString("hex"));`;
            const { native, oracle, oracleStatus, oracleStderr } =
                withJsonBuffers("segmented", "adaptive", () =>
                    runModulesOnHost({ "main.mjs": source }, "main.mjs", {
                        gcStress: false,
                        oracleSource: `${input}console.log(Buffer.from(JSON.stringify(values)).toString("hex"));`,
                    }),
                );
            assert.equal(native.status, 0, native.stderr);
            assert.equal(oracleStatus, 0, oracleStderr);
            const [counts, hex] = native.stdout.trim().split(/\r?\n/);
            assert.equal(hex, oracle.trim());
            const [growths, copied, retained, strings, numeric, final] = counts!
                .split(" ")
                .map(Number);
            assert.equal(growths, 2, "one rollover");
            assert.equal(copied, 0, "no prefix copy");
            assert.equal(retained, 0, "all segments released");
            assert.equal(strings, 169);
            assert.equal(numeric, 169 * 23, "managed numeric copies");
            assert.equal(final, oracle.trim().length / 2);
        }),
);
