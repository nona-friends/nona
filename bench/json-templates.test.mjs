import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compileToIR } from "../dist/src/compiler.js";
import { fixtures, measure, modes, allocations } from "./json-templates.mjs";
import { compare } from "./json-templates-report.mjs";

test("fixture mix covers layout sharing, rejected widths and the direct HTTP control", () => {
    for (const { name, source } of fixtures()) {
        const ir = compileToIR(source, "/app.mjs", undefined, undefined, {
            inline: true,
            jsonMode: "elided-template",
        });
        const ops = ir.functions.flatMap((fn) =>
            fn.blocks.flatMap((b) => b.operations),
        );
        const plan = ir.jsonSpecialization;
        if (name === "http-utf8") {
            assert.ok(ops.some((op) => op.target === "rt.prelude.endJson"));
            assert.equal(plan, undefined);
        } else {
            assert.ok(plan.candidates > 0, name);
            assert.equal(
                plan.templates.length,
                name === "width-17" ? 0 : name === "unique" ? 4 : 1,
                name,
            );
            assert.equal(
                ops.filter((op) => op.jsonMaterialize).length,
                plan.sites,
                name,
            );
            if (name === "reused") assert.ok(plan.sites >= 4);
        }
    }
});

test("tiny paired measurement verifies output and keeps instrumentation out of timings", () => {
    const dir = mkdtempSync(join(tmpdir(), "nona-templates-"));
    try {
        const fixture = {
            ...fixtures().find((f) => f.name === "escaped-omitted"),
            iterations: 8,
        };
        const rows = measure(fixture, dir, modes, 1);
        const [generic, retained, elided] = rows;
        const report = compare(fixture, generic, rows, 1);
        assert.equal(
            report[3].extraCodeBytesPerSite,
            (elided.codeBytes - generic.codeBytes) / elided.accepted,
        );
        assert.ok(report[3].medianOpsPerSecond > 0);
        const repeated = rows.map((row) => ({
            ...row,
            samples: [20, 30, 10].map((ms, round) => ({
                ...row.samples[0],
                round,
                compileMs: ms,
                elapsedMs: 2 * ms,
            })),
        }));
        const summary = compare(fixture, repeated[0], repeated, 3);
        assert.equal(summary[3].medianCompileMs, 20);
        assert.equal(summary[3].medianOpsPerSecond, 200);
        assert.equal(
            summary[3].allocationDeltaVsGeneric,
            elided.allocations - generic.allocations,
        );
        assert.equal(retained.templateBytes, elided.templateBytes);
        assert.equal(retained.helperBytes, elided.helperBytes);
        assert.throws(() => allocations(""));
        assert.throws(() => allocations(elided.countLog.repeat(2)));
        for (const invalid of [
            { samples: [] },
            { input: "other" },
            { expected: "wrong" },
            { layouts: [] },
            { allocations: 0 },
        ]) {
            assert.throws(() =>
                compare(
                    fixture,
                    generic,
                    [generic, retained, { ...elided, ...invalid }],
                    1,
                ),
            );
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
