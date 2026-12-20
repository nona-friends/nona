import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createProbe } from "./json-quote-probe.mjs";

test("native JSON writers dispatch at the target cutoff and count exceptional blocks", (t) => {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync("work/quote-test-");
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const probe = createProbe(dir, ["scalar", "swar", "simd", "auto"]);
    const threshold = process.arch === "arm64" ? 16 : 8;
    assert.equal(probe.threshold, threshold);
    const diagnostic = (input) => {
        // Every invocation compares both outputs and canaries with Node.
        const rows = probe.run(input, 1, 1, true);
        return (scanner, form = "units") =>
            rows.find((r) => r.scanner === scanner && r.form === form).counts;
    };
    for (const n of [threshold - 1, threshold, threshold + 1]) {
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
    if (process.arch === "x64")
        assert.equal(high("auto", "bytes").vectorHits, 2);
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
