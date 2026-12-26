import test from "node:test";
import assert from "node:assert/strict";
import { measurementOrder } from "../../scripts/string-profile.mjs";
import { regexpVmCacheSource } from "./experiment.mjs";
import {
    criteria,
    evaluate,
    fixtures,
    report,
    summarizeCase,
    validateProfile,
} from "./report.mjs";
import { syntheticSource } from "./probe.mjs";
import { boundaryWorkload } from "./workload.mjs";

for (const policy of ["clear", "protect"]) {
    test(`${policy} times only result slices as materialization`, () => {
        let tick = 0;
        const vm = new Function(
            "performance",
            "return " + regexpVmCacheSource(policy, "counts"),
        )({ now: () => ++tick });

        assert.equal(vm.exec({}, "DEF", 0, false, "abc", "i"), null);
        const miss = vm.diagnostics.snapshot();
        const costs = validateProfile(miss, 1, 1);
        assert.ok(miss.counts.substrings > 0);
        assert.equal(miss.counts.publicResults, 0);
        assert.equal(miss.calls.substring, undefined);
        assert.equal(costs.materialization, 0);
        assert.ok(costs.matching > 0);

        vm.diagnostics.reset();
        const re = /(a)\1/i;
        assert.deepEqual(
            vm.exec({}, "aA", 0, false, re.source, re.flags),
            re.exec("aA"),
        );
        const hit = vm.diagnostics.snapshot();
        assert.ok(hit.counts.substrings > 2);
        assert.equal(hit.calls.substring, 2); // Full match and capture.
        assert.ok(hit.exclusiveMs.substring > 0);
    });
}

test("synthetic driver uses the same receipt on Node and both diagnostic VMs", () => {
    const trace = boundaryWorkload(257, "hot-plus-one-off", true).trace;
    for (const mode of ["compile", "exec"]) {
        function run(core) {
            const output = [];
            const args = ["257", "hot-plus-one-off", "shared", mode];
            const code = syntheticSource(core, core ? "counts" : "timing");
            new Function("process", "console", code)(
                {
                    argv: core
                        ? ["image", ...args]
                        : ["node", "script", ...args],
                },
                { log: (line) => output.push(JSON.parse(line)) },
            );
            return output;
        }
        const [{ check }] = run(null);
        for (const policy of ["clear", "protect"]) {
            const [receipt, profile] = run(
                regexpVmCacheSource(policy, "counts"),
            );
            assert.equal(receipt.check, check);
            const { counts } = profile;
            const costs = validateProfile(
                profile,
                counts.residentPairs,
                trace.length,
            );
            assert.equal(counts.recompilations, policy === "clear" ? 8 : 0);
            assert.ok(costs.compilation >= 0);
            if (mode === "compile") assert.equal(costs.materialization, 0);
            assert.throws(() => validateProfile(profile, 257, trace.length));
            assert.throws(() =>
                validateProfile(
                    profile,
                    counts.residentPairs,
                    trace.length + 1,
                ),
            );
        }
    }
});

function fixture(id) {
    const samples = [];
    for (let round = -1; round < criteria.runs; round++) {
        for (const runtime of measurementOrder(round)) {
            samples.push({
                runtime,
                round,
                check: 1,
                processMs:
                    round === -1 ? 999 : runtime === "candidate" ? 95 : 100,
                rssMiB: 100,
                phases: { match: 10 },
            });
        }
    }
    const diagnostic = (n) => ({
        counts: { recompilations: n },
        cacheOnly: 100,
        includingSearch: 150,
        costs: {},
    });
    const diagnostics = { baseline: diagnostic(3), candidate: diagnostic(2) };
    assert.throws(() => summarizeCase(id, samples.slice(4), diagnostics));
    return summarizeCase(id, samples, diagnostics);
}

test("only repeated representative gains linked to recompiles qualify", () => {
    assert.ok(criteria.runs >= 10);
    assert.deepEqual(
        [0, 1, 2].map((i) => measurementOrder(i)[0]),
        ["baseline", "candidate", "node"],
    );
    const results = fixtures.map(fixture);
    assert.equal(results[0].rows.baseline.processMs.max, 100);
    assert.equal(evaluate(results).performanceGate, true);
    for (const row of results) row.wins = 7;
    results.push(fixture("synthetic"));
    assert.equal(evaluate(results).performanceGate, false);
    results[0].wins = 8;
    assert.equal(evaluate(results).performanceGate, true);
    results[0].diagnostics.candidate.counts.recompilations = 3;
    assert.match(report(results, evaluate(results)), /Retain clear-all/);
    assert.equal(evaluate(results).performanceGate, false);
    assert.throws(() => evaluate(results.slice(1)));
});

test("any representative regression vetoes a gain", () => {
    for (const change of [
        (r) => (r.rows.candidate.processMs.median = 104),
        (r) => (r.rows.candidate.rssMiB.median = 106),
        (r) => (r.diagnostics.candidate.cacheOnly += 65537),
        (r) => (r.diagnostics.candidate.includingSearch += 65537),
    ]) {
        const results = fixtures.map(fixture);
        change(results[1]);
        const decision = evaluate(results);
        assert.equal(decision.performanceGate, false);
        assert.equal(decision.regressions.length, 1);
    }
});
