import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createProbe } from "./json-quote-probe.mjs";

test("native JSON writers dispatch at the target cutoff and count exceptional blocks", (t) => {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync("work/quote-test-");
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const probe = createProbe(dir, ["scalar", "swar", "simd", "auto"]);
    const threshold = 8;
    assert.equal(probe.threshold, threshold);
    const diagnostic = (input) => {
        // Every invocation compares both outputs and canaries with Node.
        const rows = probe.run(input, 1, 1, true);
        return (scanner, form = "units") =>
            rows.find((r) => r.scanner === scanner && r.form === form).counts;
    };
    for (const n of [7, 8, 9, 15, 16, 17]) {
        const scan = diagnostic("a".repeat(n));
        for (const form of ["units", "bytes"]) {
            const auto = scan("auto", form);
            assert.equal(auto.setups, Number(n >= threshold));
            assert.equal(
                auto.vectorBlocks,
                n < threshold ? 0 : Math.floor(n / 8),
            );
            assert.equal(auto.tailCalls, n % 4);
            assert.equal(scan("scalar", form).scalar, n);
        }
    }
    const low = diagnostic("中".repeat(16));
    assert.equal(low("swar").swarCopies, 4);
    assert.equal(low("swar").conservative, 0);
    const high = diagnostic("龍".repeat(16));
    assert.equal(high("swar").conservative, 13);
    assert.equal(high("swar").swarHits, 13);
    assert.equal(high("simd").vectorHits, 0);
    assert.equal(high("simd", "bytes").vectorHits, 9);
    assert.equal(
        high("auto", "bytes").vectorHits,
        process.arch === "x64" ? 2 : 9,
    );
    const dense = diagnostic('"'.repeat(16));
    // The pair starts in the last lane of the rejected block. Resume
    // after both units with exactly one safe vector left.
    const restart = diagnostic('a"aaaaa😀' + "b".repeat(8));
    for (const form of ["units", "bytes"]) {
        const auto = dense("auto", form);
        assert.equal(auto.vectorHits, process.arch === "x64" ? 2 : 9);
        assert.equal(auto.scalar, 16);
        assert.equal(auto.tailCalls, 3);
        const resumed = restart("auto", form);
        assert.equal(resumed.setups, 1);
        assert.equal(resumed.vectorHits, process.arch === "x64" ? 1 : 2);
        assert.equal(resumed.vectorBlocks, resumed.vectorHits + 1);
        assert.equal(resumed.tailCalls, 0);
    }
    const special = diagnostic("龍龍龍\ud800");
    assert.equal(special("swar").conservative, 0);
    assert.equal(special("swar").swarHits, 1);
    const edge = "a".repeat(15) + "😀" + "b".repeat(16) + '\u001f\\"\\\\\udfff';
    const split = diagnostic(edge);
    assert.equal(split("simd").vectorHits, 1);
    if (probe.avx2) assert.equal(split("avx2").vectorHits, 1);
    const timed = probe.run(edge, 10, 3, false);
    assert.ok(timed.every((row) => row.nsPerCall.length === 3 && !row.counts));
});
