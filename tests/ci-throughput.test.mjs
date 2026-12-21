import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { builtinShards } from "../scripts/native-builtins.mjs";
import { loadSuites, suiteTests, testNames } from "../scripts/run-suite.mjs";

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
        .split("    arm-builtins:\n")[0];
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
    assert.match(
        loaders,
        /if: endsWith\(matrix.target, '-x64'\)\n +run: node scripts\/run-suite.mjs builtins/,
    );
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
    assert.match(promises, /TEST262_JOBS: "3"/);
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
