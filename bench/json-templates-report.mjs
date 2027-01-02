import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { allocations, fixtures, modes, digest } from "./json-templates.mjs";

export function compare(fixture, before, rows, repeats) {
    assert.deepEqual(
        rows.map((r) => r.mode),
        modes,
    );
    const [generic, retained, elided] = rows;
    assert.equal(before.mode, "generic");
    assert.equal(before.accepted, 0);
    assert.equal(generic.accepted, 0);
    assert.equal(retained.elided, 0);
    assert.equal(retained.accepted, elided.accepted);
    assert.deepEqual(retained.layouts, elided.layouts);
    assert.equal(retained.helperBytes, elided.helperBytes);
    assert.equal(retained.templateBytes, elided.templateBytes);
    assert.equal(elided.elided, elided.accepted);
    assert.equal(generic.rejected, elided.accepted + elided.rejected);
    assert.equal(retained.rejected, elided.rejected);
    const direct = fixture.name === "http-utf8";
    const rejected = fixture.name === "width-17";
    assert.equal(
        elided.uniqueTemplates,
        direct || rejected ? 0 : fixture.name === "unique" ? 4 : 1,
    );
    if (rejected) assert.ok(elided.rejected > 0);
    if (fixture.name === "reused") assert.ok(elided.accepted >= 4);
    const median = (values) => {
        for (const n of values) assert.ok(Number.isFinite(n) && n > 0);
        return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    };
    return [before, ...rows].map((row, i) => {
        const { samples, countLog, layouts, input, expected, ...metrics } = row;
        assert.equal(row.name, fixture.name);
        assert.equal(row.iterations, fixture.iterations);
        for (const size of [row.binaryBytes, row.codeBytes])
            assert.ok(Number.isSafeInteger(size) && size > 0);
        assert.equal(input, digest(fixture.source));
        assert.equal(expected, generic.expected);
        assert.ok(expected.trim());
        assert.equal(row.direct, Number(direct));
        assert.equal(row.allocations, allocations(countLog));
        assert.equal(layouts.length, row.uniqueTemplates);
        assert.equal(row.helperBytes > 0, row.accepted > 0);
        assert.equal(row.templateBytes > 0, row.accepted > 0);
        assert.equal(samples.length, repeats);
        samples.forEach((sample, index) => {
            assert.equal(sample.round, index);
            assert.equal(sample.output, digest(expected));
        });
        return {
            ...metrics,
            mode: i ? row.mode : "before",
            rejected: i ? row.rejected : null,
            allocationDeltaVsGeneric: row.allocations - generic.allocations,
            binaryDeltaVsGeneric: row.binaryBytes - generic.binaryBytes,
            extraCodeBytesPerSite: row.accepted
                ? (row.codeBytes - generic.codeBytes) / row.accepted
                : null,
            medianCompileMs: median(samples.map((s) => s.compileMs)),
            medianOpsPerSecond: median(
                samples.map((s) => (1000 * row.iterations) / s.elapsedMs),
            ),
        };
    });
}

if (import.meta.main) {
    const [dir, base, head] = process.argv.slice(2);
    const read = (stage, name) =>
        JSON.parse(readFileSync(resolve(dir, stage, name + ".json"), "utf8"));
    const before = read("before", "environment"),
        after = read("branch", "environment");
    assert.equal(before.revision, base);
    assert.equal(after.revision, head);
    for (const key of ["hostTarget", "node", "cpu", "release"])
        assert.equal(before[key], after[key]);
    const results = [];
    let response;
    for (const f of fixtures()) {
        const baseline = read("before", f.name);
        assert.equal(baseline.length, 1);
        const rows = read("branch", f.name);
        results.push(...compare(f, baseline[0], rows, 9));
        if (f.name === "http-string") response = rows[0].expected;
        if (f.name === "http-utf8") assert.equal(rows[0].expected, response);
    }
    console.table(results);
    writeFileSync(
        resolve(dir, "summary.json"),
        JSON.stringify({ before, after, results }, null, 2),
    );
}
