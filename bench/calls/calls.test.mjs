import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { cases, sourceFor } from "./matrix.mjs";
import { traceEnvironment, traceReader } from "./trace-reader.mjs";
import { textSize } from "./image-size.mjs";
import { compareReceipts } from "./compare.mjs";
import { measurementPlan } from "./measurement-plan.mjs";
import { summarize } from "../lib/stats.mjs";

test("paired report requires complete comparable hosted inputs and demonstrated method wins", () => {
    const receipt = (revision, value, wallMs = [100, 100, 100, 100, 100]) => {
        const protocol = { smoke: false, runs: 10, builds: 5 };
        const plan = [...measurementPlan({ ...protocol, paired: true })].filter(
            (entry) => entry.revision === revision,
        );
        const samples = [];
        return {
            environment: {
                hosted: true,
                sourceCommit: String(value),
                run: "one-run",
                machine: { cpu: "test" },
                versions: { node: "26.9.0" },
                compiler: {
                    inlining: true,
                    callStats: false,
                    coverage: false,
                    gcStress: false,
                },
                protocol,
            },
            samples,
            summary: {
                complete: true,
                cases: [
                    ...cases.map((c) => c.id),
                    "14_calls",
                    "15_classes",
                ].map((id) => {
                    const phases =
                        id === "14_calls"
                            ? ["calls10M", "closures1M", "callApply4M"]
                            : id === "15_classes"
                              ? ["mono5M", "poly5M", "new1M"]
                              : ["elapsedMs"];
                    for (const { sample } of plan) {
                        samples.push({
                            case: id,
                            ...sample,
                            rc: 0,
                            timedOut: false,
                            wall:
                                sample.cache === "disabled" || sample.warmup
                                    ? 0.1
                                    : wallMs[
                                          (sample.sample - 1) % wallMs.length
                                      ] / 1000,
                            ...(sample.kind === "run" && {
                                metrics: Object.fromEntries(
                                    phases.map((phase) => [
                                        phase,
                                        value + (sample.sample % 5) - 2,
                                    ]),
                                ),
                            }),
                        });
                    }
                    const retained = samples.filter(
                        (s) => s.case === id && !s.warmup,
                    );
                    const stats = (key, read) =>
                        summarize(
                            retained
                                .filter(
                                    (s) => s.cache === key || s.runtime === key,
                                )
                                .map(read),
                        );
                    return {
                        id,
                        sourceSha256: id,
                        check: 1,
                        summary: Object.fromEntries(
                            ["node", "nona"].map((rt) => [
                                rt,
                                {
                                    wallMs: stats(rt, (s) => s.wall * 1000),
                                    ...Object.fromEntries(
                                        phases.map((p) => [
                                            p,
                                            stats(rt, (s) => s.metrics[p]),
                                        ]),
                                    ),
                                },
                            ]),
                        ),
                        compileMs: {
                            disabled: stats("disabled", (s) => s.wall * 1000),
                            warm: stats("warm", (s) => s.wall * 1000),
                        },
                        executable: {
                            bytes: 123,
                            text: { definition: "test", bytes: 100 },
                        },
                    };
                }),
            },
        };
    };
    const before = receipt(0, 20),
        after = receipt(1, 10, [109, 109, 111, 111, 111]);
    for (const r of [before, after])
        r.summary.cases[0].executable.sha256 = "a".repeat(64);
    const report = compareReceipts(before, after);
    assert.equal(report.demonstrated, true);
    assert.ok(
        report.rows.some(
            (r) => r.id === "14_calls" && r.metric === "nona/closures1M",
        ),
    );
    assert.equal(compareReceipts(before, receipt(1, 20)).demonstrated, false);
    // The median is 11% slower with disjoint IQRs. Only 3/5 build pairs
    // and 6/10 runtime pairs individually exceed 10%.
    const flagged = report.regressions;
    for (const metric of ["compile/warm", "node/wallMs", "nona/wallMs"])
        assert.equal(
            flagged.filter((r) => r.metric === metric).length,
            before.summary.cases.length,
        );
    assert.ok(flagged.some((r) => r.identicalImage));
    assert.ok(
        flagged.every((r) => !r.identicalImage || r.metric.startsWith("nona/")),
    );
    assert.ok(flagged.some((r) => r.identicalImage === false));
    assert.equal(
        flagged.find((r) => r.metric === "compile/warm").slowerPairs,
        3,
    );
    // Neither a smaller slowdown nor touching IQRs is enough.
    for (const times of [[109], [100, 100, 111, 111, 111]])
        assert.equal(
            compareReceipts(before, receipt(1, 10, times)).regressions.length,
            0,
        );
    const bad = structuredClone(after);
    bad.summary.cases[0].sourceSha256 = "different";
    assert.throws(() => compareReceipts(before, bad), /different inputs/);
    bad.summary.cases[0].sourceSha256 = after.summary.cases[0].sourceSha256;
    bad.environment.protocol.smoke = true;
    assert.throws(
        () => compareReceipts(before, bad),
        /hosted measurements required/,
    );
    bad.environment.protocol.smoke = false;
    bad.summary.complete = false;
    assert.throws(
        () => compareReceipts(before, bad),
        /incomplete measurements/,
    );
    const missing = structuredClone(after);
    missing.summary.cases.pop();
    assert.throws(
        () => compareReceipts(before, missing),
        /missing candidate workloads/,
    );
    const missingPair = structuredClone(after);
    missingPair.samples.pop();
    assert.throws(
        () => compareReceipts(before, missingPair),
        /missing or extra samples/,
    );
    const wrongOrder = structuredClone(after);
    wrongOrder.samples[0].position ^= 1;
    assert.throws(
        () => compareReceipts(before, wrongOrder),
        /invalid sample pair/,
    );
    const inconsistent = structuredClone(after);
    inconsistent.samples.find((s) => s.cache === "warm" && !s.warmup).wall *= 2;
    assert.throws(
        () => compareReceipts(before, inconsistent),
        /sample summary differs/,
    );
});

test("each focused workload has an independently checked Node result", () => {
    for (const entry of cases) {
        let output;
        const execute = (env) =>
            vm.runInNewContext(sourceFor(entry, 30), {
                process: { env },
                performance: { now: () => 0 },
                console: { log: (line) => (output = JSON.parse(line)) },
            });
        execute({});
        assert.equal(output.check, entry.expected(30), entry.id);
        assert.equal(output.iterations, 30, entry.id);
        if (entry.getter) assert.equal(output.reads, 30, entry.id);
        execute(traceEnvironment);
        assert.equal(output.check, entry.expected(30), entry.id + "/trace");
        assert.equal(output.iterations, 30, entry.id);
        if (entry.getter) assert.equal(output.reads, 30, entry.id);
        execute({ CALL_TARGET: "other" });
        assert.equal(output.check, entry.expected(30), entry.id + "/other");
    }
});

test("code identity misses are separate from lookup and method eligibility misses", () => {
    const reader = traceReader({
        "js.main$callbench.guard.enter$1": 0x100,
        "js.main$callbench.guard.hit$1": 0x110,
        "js.main$callbench.guard.enter$2": 0x200,
        "js.main$callbench.guard.hit$2": 0x210,
    });
    for (const address of [0x100, 0x110, 0x200]) {
        reader.line("IN: ");
        reader.line(`0x${address.toString(16)}: nop`);
        reader.line(`Trace 0: 0 [0/${address.toString(16)}/0/0]`);
    }
    const counts = reader.result();
    assert.deepEqual(
        counts.guards.map((site) => site.misses),
        [0, 1],
    );
    assert.equal(counts.lookups.length, 0);
    assert.equal(counts.methods.length, 0);
});

test("text sizes distinguish PE padding and ELF non-executable segments", () => {
    const pe = Buffer.alloc(256);
    pe.write("MZ");
    pe.writeUInt32LE(64, 0x3c);
    pe.writeUInt16LE(1, 70);
    pe.writeUInt16LE(0, 84);
    pe.write(".text", 88);
    pe.writeUInt32LE(123, 96);
    pe.writeUInt32LE(512, 104);
    assert.deepEqual(textSize(pe), {
        definition: "PE .text virtual bytes",
        bytes: 123,
        fileBytes: 512,
    });
    const elf = Buffer.alloc(256);
    Buffer.from([0x7f, 69, 76, 70]).copy(elf);
    elf.writeBigUInt64LE(64n, 0x20);
    elf.writeUInt16LE(56, 0x36);
    elf.writeUInt16LE(2, 0x38);
    elf.writeUInt32LE(1, 64);
    elf.writeUInt32LE(5, 68);
    elf.writeBigUInt64LE(321n, 96);
    elf.writeUInt32LE(1, 120);
    elf.writeUInt32LE(6, 124);
    elf.writeBigUInt64LE(999n, 152);
    assert.equal(textSize(elf).bytes, 321);
    assert.throws(() => textSize(Buffer.alloc(256)), /unsupported/);
});

test("trace attributes nested lookup misses and method fallbacks to their own sites", () => {
    const reader = traceReader({
        "js.main$callbench.lookup.scaled$1": 0x100,
        "js.scaled$callbench.lookup.area$2": 0x200,
        "js.main$callbench.method.enter$3": 0x110,
        "js.main$callbench.method.fallback$3": 0x120,
        "js.scaled$callbench.method.enter$4": 0x210,
        "js.scaled$callbench.method.fast$4": 0x220,
        "rt.icMethod.callbenchMiss": 0x300,
        "rt.icGet.callbenchSlow": 0x400,
    });
    const block = (at, addresses) => {
        reader.line("IN: ");
        for (const address of addresses)
            reader.line(`0x${address.toString(16)}: nop`);
        reader.line(`Trace 0: 0 [0000/${at.toString(16)}/0000/0000]`);
    };
    block(0x100, [0x100]);
    block(0x300, [0x300, 0x400]);
    block(0x110, [0x110, 0x120]);
    block(0x200, [0x200]);
    block(0x300, [0x300, 0x400]);
    block(0x210, [0x210, 0x220]);
    reader.line("Trace 0: 0 [0000/210/0000/0000]");
    const result = reader.result();
    assert.equal(result.lookups[0].methodMisses, 1);
    assert.equal(result.lookups[1].slowLookups, 1);
    assert.equal(result.methods[0].fallback, 1);
    assert.equal(result.methods[1].fast, 2);
    assert.equal(result.methods[1].entries, 2);
});

test("trace rejects missing translation blocks and uncompleted method guards", () => {
    assert.throws(() => traceReader({}).line("Trace 0: 0 [0/123/0/0]"));
    const reader = traceReader({ "js.main$callbench.method.enter$1": 0x100 });
    reader.line("IN: ");
    reader.line("0x100: nop");
    reader.line("Trace 0: 0 [0/100/0/0]");
    assert.throws(() => reader.result(), /incomplete/);
    assert.throws(() => traceReader({}).line("0x123:"), /translation block/);
    assert.throws(() => traceReader({}).line("OBJD-T: 90c3"), /byte trace/);
});

test("byte-only QEMU blocks count every site in execution order across payload lines", () => {
    const reader = traceReader({
        // Deliberately unordered map: execution follows addresses, not map order.
        "rt.icMethod": 0x101,
        "js.main$callbench.lookup.scaled$1": 0x100,
        "rt.icGet.callbenchSlow": 0x121,
        "rt.icMethod.callbenchMiss": 0x120,
        "js.main$callbench.guard.enter$2": 0x122,
        "js.main$callbench.guard.hit$2": 0x123,
    });
    reader.line("IN: ");
    reader.line("0x00000100:  ");
    reader.line("OBJD-T: " + "90".repeat(32));
    reader.line("OBJD-T: 9090");
    reader.line("");
    reader.line("Trace 0: 0 [0000/100/0000/0000]");
    reader.line("Trace 0: 0 [0000/100/0000/0000]");
    let counts = reader.result();
    assert.deepEqual(
        counts.lookups.map(
            ({ entries, methodEntries, methodMisses, slowLookups }) => [
                entries,
                methodEntries,
                methodMisses,
                slowLookups,
            ],
        ),
        [[2, 2, 2, 2]],
    );
    // The label at the exclusive end belongs to the following block.
    assert.equal(counts.guards[0].entries, 0);
    reader.line("IN: ");
    reader.line("0x00000122:");
    reader.line("OBJD-T: 9090");
    reader.line("");
    reader.line("Trace 0: 0 [0000/122/0000/0000]");
    counts = reader.result();
    assert.deepEqual(
        counts.guards.map(({ entries, hits, misses }) => [
            entries,
            hits,
            misses,
        ]),
        [[1, 1, 0]],
    );
});

test("byte-only QEMU blocks reject missing, malformed or mixed payloads", () => {
    for (const payload of ["OBJD-T: 9", "OBJD-T: xx", "0x100: nop"]) {
        const reader = traceReader({});
        reader.line("IN: ");
        reader.line("0x100:");
        assert.throws(() => reader.line(payload), /byte trace/);
    }
    const empty = traceReader({});
    empty.line("IN: ");
    empty.line("0x100:");
    assert.throws(
        () => empty.line("Trace 0: 0 [0/100/0/0]"),
        /empty byte trace/,
    );
    assert.throws(() => empty.result(), /empty byte trace/);
});

test("method lookup bypasses are counted separately from cache-fill misses", () => {
    const reader = traceReader({
        "js.main$callbench.lookup.bound$1": 0x100,
        "rt.icMethod": 0x200,
        "rt.icMethod.callbenchBypass": 0x210,
        "rt.icGet.callbenchSlow": 0x220,
    });
    reader.line("IN: ");
    for (const address of [0x100, 0x200, 0x210, 0x220])
        reader.line(`0x${address.toString(16)}: nop`);
    reader.line("Trace 0: 0 [0/100/0/0]");
    const [site] = reader.result().lookups;
    assert.equal(site.entries, 1);
    assert.equal(site.methodEntries, 1);
    assert.equal(site.methodBypasses, 1);
    assert.equal(site.methodMisses, 0);
    assert.equal(site.slowLookups, 1);
});

test("arity address filter retains all potential block starts for every event", () => {
    const symbols = {
        "js.main$callbench.lookup.value$0": 8000,
        "js.main$callbench.method.enter$1": 8001,
        "js.main$callbench.method.fast$1": 8002,
        "js.main$callbench.method.fallback$1": 8003,
        "js.fn.2$callbench.guard.enter$2": 8004,
        "js.fn.2$callbench.guard.hit$2": 8005,
        "rt.icMethod": 20000,
        "rt.icMethod.callbenchBypass": 40000,
        "rt.icMethod.callbenchMiss": 60000,
        "rt.icGet.callbenchSlow": 80000,
    };
    const reader = traceReader({ ...symbols, unrelated: 100000 });
    const ranges = reader
        .addressFilter()
        .split(",")
        .map((range) => range.split("..").map(Number));
    assert.equal(ranges.length, 5);
    for (const pc of Object.values(symbols)) {
        assert.ok(ranges.some(([lo, hi]) => lo <= pc - 512 * 15 && pc <= hi));
    }
    assert.deepEqual(ranges[0], [320, 8005]);
    assert.deepEqual(ranges.at(-1), [72320, 80000]);
    assert.equal(traceReader({ "rt.icMethod": 1 }).addressFilter(), "0..1");
    assert.throws(() => traceReader({}).addressFilter(), /no trace sites/);
});
