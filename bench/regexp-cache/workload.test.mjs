import { test } from "node:test";
import assert from "node:assert/strict";
import {
    regexpVmDiagnosticSource,
    regexpVmSource,
} from "../../dist/src/runtime/regexp-vm-source.js";
import {
    boundaryWorkload,
    boundaryWorkloads,
    workloadSource,
} from "./workload.mjs";

test("boundary workloads cover the exact pair counts and deterministic reuse", () => {
    const workloads = [...boundaryWorkloads()];
    assert.equal(workloads.length, 36);
    for (const workload of workloads) {
        const { size, access, sharedSources, pairs, trace } = workload;
        assert.deepEqual(
            workload,
            boundaryWorkload(size, access, sharedSources),
        );
        assert.equal(
            new Set(
                pairs.map(({ source, flags }) =>
                    JSON.stringify([source, flags]),
                ),
            ).size,
            size,
        );
        assert.equal(
            new Set(pairs.map(({ source }) => source)).size,
            sharedSources ? Math.ceil(size / 4) : size,
        );
        assert.equal(new Set(trace).size, size);
        const uses = Array(size).fill(0);
        for (const index of trace) uses[index]++;
        if (access === "cyclic") assert.ok(uses.every((count) => count === 3));
        if (access === "skewed" && size > 1)
            assert.ok(uses[0] > uses[size - 1]);
        if (access === "hot-plus-one-off" && size > 1)
            assert.equal(uses[size - 1], 1);
    }
});

test("generated cyclic workloads reproduce the clear-at-capacity baseline", () => {
    for (const workload of boundaryWorkloads()) {
        if (workload.access !== "cyclic") continue;
        let result;
        new Function(
            "console",
            workloadSource(workload, regexpVmDiagnosticSource, "compile"),
        )({
            log: (line) => (result = JSON.parse(line)),
        });
        const { size, trace } = workload;
        const { counts } = result.profile;
        assert.equal(result.requests, trace.length);
        assert.equal(result.check, trace.length);
        assert.equal(counts.firstCompilations, size);
        assert.equal(counts.lastPatternHits, size === 1 ? 2 : 0);
        assert.equal(counts.mapHits, size > 1 && size <= 256 ? size * 2 : 0);
        assert.equal(counts.recompilations, size > 256 ? size * 2 : 0);
        const clears = size > 256 ? Math.floor((trace.length - 1) / 256) : 0;
        assert.equal(counts.cacheClears, clears);
        assert.equal(counts.cacheEvictions, clears * 256);
        assert.equal(
            counts.residentPairs,
            size > 256 ? trace.length - clears * 256 : size,
        );
        assert.equal(counts.peakResidentPairs, Math.min(size, 256));
    }
});

test("generated exec workloads agree with the Node checksum and count every lookup", () => {
    for (const access of ["cyclic", "skewed", "hot-plus-one-off"]) {
        const workload = boundaryWorkload(257, access, true);
        const checks = workload.pairs.map(({ source, flags, subject }) => {
            const match = new RegExp(source, flags).exec(subject);
            return match.index + match[0].length + match[1].length;
        });
        const expected = workload.trace.reduce(
            (sum, index) => sum + checks[index],
            0,
        );
        for (const source of [regexpVmSource, regexpVmDiagnosticSource]) {
            let result;
            new Function("console", workloadSource(workload, source))({
                log: (line) => (result = JSON.parse(line)),
            });
            assert.equal(result.check, expected);
            if (result.profile) {
                const { counts, calls } = result.profile;
                assert.equal(
                    counts.lastPatternHits +
                        counts.mapHits +
                        counts.cacheMisses,
                    workload.trace.length,
                );
                assert.equal(counts.firstCompilations, 257);
                assert.equal(calls.compileUncached, counts.cacheMisses);
                assert.equal(calls.assemble, counts.cacheMisses);
                assert.equal(
                    calls.resultMaterialization,
                    workload.trace.length,
                );
            }
        }
    }
});
