import { regexpVmCacheSource } from "./experiment.mjs";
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

// Pair indices are unique regardless of the VM's source bucket layout.
function simulate(trace, policy) {
    let resident = new Set(),
        next = new Set(),
        last = -1;
    let lastPatternHits = 0,
        mapHits = 0,
        cacheMisses = 0,
        cacheClears = 0,
        cacheEvictions = 0;
    for (const index of trace) {
        if (index === last) lastPatternHits++;
        else if (resident.has(index)) {
            mapHits++;
            if (policy === "protect" && next.size < 16) next.add(index);
        } else {
            cacheMisses++;
            if (resident.size === 256) {
                if (policy === "clear") cacheClears++;
                cacheEvictions += resident.size - next.size;
                resident = next;
                next = new Set();
            }
            resident.add(index);
        }
        last = index;
    }
    return {
        lastPatternHits,
        mapHits,
        cacheMisses,
        cacheEvictions,
        cacheClears,
        residentPairs: resident.size,
    };
}

test("both cache policies follow the pair model on all boundary traces", () => {
    for (const policy of ["clear", "protect"]) {
        const timing = regexpVmCacheSource(policy);
        const memory = regexpVmCacheSource(policy, "memory");
        const counts = regexpVmCacheSource(policy, "counts");
        assert.doesNotMatch(
            timing,
            /diagnostic|finishCacheProbe|@@(CLEAR|PROTECT|MEMORY)/,
        );
        assert.doesNotMatch(memory, /diagnostic/);
        assert.match(memory, /finishCacheProbe/);
        assert.doesNotMatch(counts, /finishCacheProbe/);
        if (policy === "clear") {
            assert.equal(timing, regexpVmSource);
            assert.doesNotMatch(timing, /survivors/);
        }
        for (const workload of boundaryWorkloads()) {
            const { size, pairs, trace } = workload;
            const vm = new Function("return " + counts)();
            for (const index of trace)
                vm.compile(pairs[index].source, pairs[index].flags);
            const got = vm.diagnostics.snapshot().counts;
            const expected = simulate(trace, policy);
            for (const [key, value] of Object.entries(expected))
                assert.equal(got[key], value, key);
            assert.equal(got.peakResidentPairs, Math.min(size, 256));
            assert.equal(got.firstCompilations, size);
            assert.equal(got.recompilations, expected.cacheMisses - size);
            if (
                policy === "protect" &&
                size > 256 &&
                workload.access === "hot-plus-one-off"
            )
                assert.equal(got.recompilations, 0);
        }
    }
});

test("protection stops at 16 distinct map hits, including shared sources", () => {
    const vm = new Function(
        "return " + regexpVmCacheSource("protect", "counts"),
    )();
    const { pairs } = boundaryWorkload(257, "cyclic", true);
    const lookup = ({ source, flags }) => vm.compile(source, flags);
    const entries = pairs.slice(0, 256).map(lookup);
    for (const pair of pairs.slice(0, 32)) lookup(pair);
    lookup(pairs[256]);
    const counts = vm.diagnostics.snapshot().counts;
    assert.equal(counts.cacheEvictions, 240);
    assert.equal(counts.residentPairs, 17);
    for (let i = 0; i < 16; i++) assert.equal(lookup(pairs[i]), entries[i]);
    assert.notEqual(lookup(pairs[16]), entries[16]);
});

test("protected flag buckets survive only the epoch in which they are reused", () => {
    const vm = new Function(
        "return " + regexpVmCacheSource("protect", "counts"),
    )();
    const hot = vm.compile("a", "g"),
        cold = vm.compile("a", "i");
    for (let i = 0; i < 254; i++) vm.compile("p" + i, "");
    assert.equal(vm.compile("a", "g"), hot);
    assert.throws(() => vm.compile("(", "g"), SyntaxError);
    assert.equal(vm.compile("a", "g"), hot);
    const added = vm.compile("a", "dg");
    const c = vm.diagnostics.snapshot().counts;
    assert.equal(c.failedCompilations, 1);
    assert.equal(c.lastPatternHits, 1);
    assert.equal(c.residentPairs, 2);
    assert.equal(c.cacheEvictions, 255);
    assert.notEqual(vm.compile("a", "i"), cold);
    assert.equal(vm.compile("a", "dg"), added);
    for (let i = 0; i < 254; i++) vm.compile("q" + i, "");
    assert.equal(vm.diagnostics.snapshot().counts.residentPairs, 2);
    assert.notEqual(vm.compile("a", "g"), hot);
    assert.equal(vm.compile("a", "dg"), added);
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
        for (const source of [
            regexpVmSource,
            regexpVmDiagnosticSource,
            regexpVmCacheSource("protect"),
            regexpVmCacheSource("protect", "counts"),
        ]) {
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
