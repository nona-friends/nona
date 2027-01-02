import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { builtinShards } from "../scripts/native-builtins.mjs";
import {
    combine,
    partition,
    partitionFiltered,
    verifyPromise,
} from "../scripts/ci-test262.mjs";
import { loadSuites, suiteTests, testNames } from "../scripts/run-suite.mjs";

test("filtered Promise lanes partition after selection and keep Promise.any separate", () => {
    const files = ["a", "b", "c", "d", "e", "f"];
    const group = "built-ins/Promise";
    const promise = { TEST262_PROMISE_PART: "2" };
    const typed = { TEST262_TYPEDARRAY_PART: "1" };
    assert.deepEqual(partitionFiltered(files, group, promise).paths, [
        "b",
        "e",
    ]);
    assert.deepEqual(
        partitionFiltered(files, "built-ins/TypedArray", typed).paths,
        ["a", "d"],
    );
    assert.deepEqual(partitionFiltered(files, group + "/any", {}), {
        paths: files,
    });
    assert.throws(
        () => partitionFiltered(files, group + "/any", promise),
        /main Promise/,
    );
    assert.throws(
        () => partitionFiltered(files, group, { ...promise, ...typed }),
        /main Promise/,
    );
});

function workflow(name) {
    return readFileSync(
        new URL("../.github/workflows/" + name + ".yml", import.meta.url),
        "utf8",
    ).replaceAll("\r\n", "\n");
}

test("each native target gets one complete builtins inventory", () => {
    const yaml = workflow("native-platforms");
    const loaders = yaml
        .split("    loaders:\n")[1]
        .split("    x64-builtins:\n")[0];
    const x64 =
        yaml.split("    x64-builtins:\n")[1]?.split("    arm-builtins:\n")[0] ??
        "";
    const arm = yaml
        .split("    arm-builtins:\n")[1]
        .split("    linux-distributions:\n")[0];
    const rows = [...loaders.matchAll(/runner: ([\w.-]+), target: ([\w-]+)/g)];
    const matrix = arm.match(/runner: \[([^\]]+)\]/)[1].split(", ");
    assert.equal(rows.length, 5);
    assert.deepEqual(
        matrix.sort(),
        rows
            .filter(([, , t]) => t.endsWith("-arm64"))
            .map(([, r]) => r)
            .sort(),
    );
    assert.doesNotMatch(loaders, /run-suite.mjs builtins|native-builtins.mjs/);
    assert.deepEqual(
        x64
            .match(/runner: \[([^\]]+)\]/)?.[1]
            .split(", ")
            .sort(),
        rows
            .filter(([, , t]) => t.endsWith("-x64"))
            .map(([, r]) => r)
            .sort(),
    );
    assert.equal(yaml.split("node scripts/run-suite.mjs builtins").length, 2);
    assert.ok(x64.includes("node scripts/run-suite.mjs builtins"));
    for (const section of [x64, arm]) {
        assert.match(section, /runs-on: \$\{\{ matrix.runner \}\}/);
        assert.match(
            section,
            /github.event_name != 'pull_request' \|\| contains\(github.event.pull_request.labels.\*.name, 'full-ci'\)/,
        );
    }
    assert.match(arm, /shard: \[1, 2\]/);
    assert.match(
        arm,
        /node scripts\/native-builtins.mjs \$\{\{ matrix.shard \}\}\/2/,
    );
    assert.deepEqual(
        builtinShards().flat().sort(),
        suiteTests(loadSuites(), "builtins", testNames()).sort(),
    );
    assert.match(
        loaders,
        /npm run compare:linux\n +if: matrix.target == 'linux-arm64'/,
    );
});

test("the two Linux HTTP Agent files still run together and exactly once in check", () => {
    const yaml = workflow("check");
    const block =
        yaml.split("    linux-http-agent:\n")[1]?.split(/\n    [a-z-]+:/)[0] ??
        "";
    assert.match(block, /runs-on: ubuntu-latest/);
    const command =
        "node --test --test-concurrency=1 dist/tests/http-agent-source.test.js dist/tests/http-agent.test.js";
    assert.equal(yaml.split(command).length, 2);
    assert.ok(block.includes(command));
    assert.ok(block.includes("npm run build"));
});

test("only superseded PR runs cancel, and distinct hosted OS rows run independently", () => {
    for (const name of [
        "promise-validation",
        "array-pipelines",
        "call-benchmark",
        "own-read-cache",
    ]) {
        const yaml = workflow(name);
        const group = yaml.match(/^    group: (.*)$/m)[1];
        assert.match(
            group,
            /github.event.pull_request.number \|\| github.ref/,
            name,
        );
        assert.match(
            yaml,
            /^    cancel-in-progress: \$\{\{ github.event_name == 'pull_request' \}\}$/m,
            name,
        );
        assert.doesNotMatch(yaml, /max-parallel: 1|ready_for_review/, name);
        assert.match(yaml, /os: \[ubuntu-24.04, windows-(latest|2025)\]/, name);
        assert.match(yaml, /fail-fast: false/, name);
    }
    const promises = workflow("promise-validation");
    const lanes = promises
        .split("    promises:\n")[1]
        .split(/\n    [a-z-]+:/)[0];
    assert.doesNotMatch(lanes, /max-parallel:/);
    assert.match(lanes, /TEST262_JOBS: "4"/);
    assert.match(lanes, /timeout-minutes: 240/);
    const callWorkflow = workflow("call-benchmark");
    assert.doesNotMatch(callWorkflow, /^    push:/m);
    assert.match(callWorkflow, /^    workflow_dispatch:/m);
    assert.match(callWorkflow, /^    pull_request:/m);
    const calls = callWorkflow.split("    measure:\n")[1];
    assert.match(calls, /timeout-minutes: 240/);
    assert.match(calls, /--runs 30 --builds 12\b/);
    for (const flag of ["TEST262_GC_STRESS", "TEST262_RUN_ASYNC"])
        assert.ok(promises.includes(flag + ': "1"'));
    assert.match(promises, /TEST262_RUNTIME_TIMEOUT_MS: "180000"/);
    assert.match(
        promises,
        /node scripts\/test262-smoke.mjs built-ins\/Promise\/any/,
    );
    assert.match(
        promises,
        /TEST262_EXCLUDE_PATH_FILTERS: "built-ins\/Promise\/any\//,
    );
    assert.match(promises, /NONA_GC_STRESS_SCOPE: all/);
});

test("Promise Test262 lanes preserve all results and reject inconsistent reports", () => {
    const yaml = workflow("promise-validation");
    assert.ok(yaml.includes("part: [0, 1, 2, 3]"));
    assert.ok(yaml.includes("TEST262_PROMISE_PART: ${{ matrix.part }}"));
    assert.match(yaml, /repository: tc39\/test262[\s\S]*Focused Promise/);
    assert.match(yaml, /ls-tree .* > work\/promise-validation\/paths.txt/);
    const merge = yaml.indexOf(
        "node scripts/ci-test262.mjs --promise ${{ matrix.os }}",
    );
    assert.ok(
        merge > 0 &&
            merge < yaml.indexOf("test -s work/promise-validation/focused.txt"),
    );
    assert.ok(yaml.includes("needs: promises"));
    const group = "built-ins/Promise";
    const paths = Array.from(
        { length: 13 },
        (_, i) => group + "/test-" + i + ".js",
    );
    const parts = [1, 2, 3].map((n) => {
        const p = partition(paths, n);
        const outcome = ["pass", "skip", "fail"][n - 1];
        return {
            group,
            gcStress: true,
            shard: p.shard,
            counts: { pass: 0, fail: 0, skip: 0, [outcome]: p.paths.length },
            results: p.paths.map((path) => ({ path, outcome })),
        };
    });
    const full = combine(parts.slice().reverse(), group);
    assert.deepEqual(
        full.results.map((r) => r.path),
        paths,
    );
    assert.deepEqual(full.counts, { pass: 5, skip: 4, fail: 4 });
    assert.throws(() => combine(parts));
    assert.throws(() => combine(parts.slice(0, 2), group));
    assert.throws(() => combine([parts[0], parts[0], parts[2]], group));
    for (const edit of [
        (p) => p.results.pop(),
        (p) => (p.gcStress = false),
        (p) => (p.results[0].path = paths[0]),
        (p) => p.counts.skip++,
    ]) {
        const invalid = structuredClone(parts);
        edit(invalid[1]);
        assert.throws(() => combine(invalid, group));
    }
});

test("both Promise reports must match the pinned inventory and hosted profile", () => {
    const root = "built-ins/Promise";
    const files = [
        "b.js",
        "a.js",
        "any/a.js",
        "any/b.js",
        "any/ctx-non-ctor.js",
        "any/data_FIXTURE.js",
        "allKeyed/excluded.js",
        "proto-from-ctor-realm.js",
    ].map((path) => "test/" + root + "/" + path);
    for (const group of [root, root + "/any"]) {
        const report = {
            group,
            target: "linux-x64",
            revision: "pin",
            runAsync: true,
            gcStress: true,
            jobs: 4,
            runtimeTimeout: 180000,
            counts: { pass: 2, fail: 0, skip: 0 },
            results: ["a.js", "b.js"].map((name) => ({
                path: group + "/" + name,
                outcome: "pass",
            })),
        };
        const check = (edit) =>
            verifyPromise(
                { ...report, ...edit },
                group,
                files,
                "pin",
                "ubuntu-24.04",
            );
        check({});
        verifyPromise(
            { ...report, target: "win32-x64" },
            group,
            files,
            "pin",
            "windows-latest",
        );
        for (const edit of [
            { group: "other" },
            { revision: "other" },
            { target: "win32-x64" },
            { runAsync: false },
            { gcStress: false },
            { jobs: 1 },
            { runtimeTimeout: 30000 },
            { counts: { pass: 1, fail: 0, skip: 0 } },
            { results: [], counts: { pass: 0, fail: 0, skip: 0 } },
            {
                results: report.results.slice(1),
                counts: { pass: 1, fail: 0, skip: 0 },
            },
            {
                results: [
                    report.results[0],
                    { ...report.results[1], outcome: "fail" },
                ],
                counts: { pass: 1, fail: 1, skip: 0 },
            },
        ])
            assert.throws(() => check(edit));
    }
});
