import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { memoryDiagnosticFields as fields } from "../src/runtime/memory-diagnostics.js";
import { requireHostTarget } from "../src/target.js";

const target = requireHostTarget();
test(
    "numeric diagnostics separate selection, emission and managed copies",
    {
        skip: target !== "win32-x64" && target !== "linux-x64",
    },
    () => {
        const previous = { ...process.env };
        try {
            process.env.NONA_MEMORY_DIAGNOSTICS = "1";
            for (const mode of ["direct", "managed"]) {
                process.env.NONA_JSON_NUMBER_OUTPUT = mode;
                const at = (name: (typeof fields)[number]) =>
                    fields.indexOf(name) * 2;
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
        } finally {
            for (const key of [
                "NONA_MEMORY_DIAGNOSTICS",
                "NONA_JSON_NUMBER_OUTPUT",
            ]) {
                if (previous[key] === undefined) delete process.env[key];
                else process.env[key] = previous[key];
            }
        }
    },
);
