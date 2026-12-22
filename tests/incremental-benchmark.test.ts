import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const protocol = () =>
    import(pathToFileURL(resolve("bench/compiler/incremental.mjs")).href);
function scratch(t: { after(fn: () => void): void }) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work/incremental-protocol-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

test("incremental fixtures contain exactly the requested reachable modules under both conditions", async (t) => {
    const { generateProject, snapshot } = await protocol();
    for (const count of [10, 100, 256, 1000]) {
        const root = join(scratch(t), String(count));
        const fixture = generateProject(root, count);
        const files = snapshot(root);
        assert.equal(
            files.filter((f: { path: string }) => f.path.endsWith(".mjs"))
                .length,
            count,
        );
        const entry = readFileSync(fixture.entry, "utf8");
        assert.equal(
            (entry.match(/from '\.\/consumer-/g) || []).length,
            count - 3,
        );
        assert.match(entry, /incremental-fixture\/selected/);
        const manifest = JSON.parse(
            readFileSync(join(root, "package.json"), "utf8"),
        );
        assert.equal(manifest.exports["./selected"].alternate, "./leaf.mjs");
        assert.equal(manifest.exports["./selected"].default, "./shared.mjs");
        assert.match(
            readFileSync(join(root, "consumer-0.mjs"), "utf8"),
            /leaf.mjs/,
        );
        assert.match(
            readFileSync(join(root, "consumer-1.mjs"), "utf8"),
            /shared.mjs/,
        );
    }
});

test("leaf/shared/condition scenarios modify only their declared inputs and Node observes each change", async (t) => {
    const { generateProject, editProject, snapshot } = await protocol();
    const root = scratch(t);
    const fixture = generateProject(join(root, "project"), 10);
    const oracle = (conditions: string[] = []) => {
        const result = spawnSync(
            process.execPath,
            [...conditions.flatMap((c) => ["--conditions", c]), fixture.entry],
            { encoding: "utf8", windowsHide: true },
        );
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
    };
    const original = snapshot(fixture.root);
    const output = oracle();
    assert.notEqual(oracle(["alternate"]), output);
    for (const [scenario, file] of [
        ["leaf", "leaf.mjs"],
        ["shared", "shared.mjs"],
    ]) {
        editProject(fixture.root, "reset");
        editProject(fixture.root, scenario);
        const changed = snapshot(fixture.root).filter(
            (f: { sha256: string }, i: number) =>
                f.sha256 !== original[i].sha256,
        );
        assert.deepEqual(
            changed.map((f: { path: string }) => f.path),
            [file],
        );
        assert.notEqual(oracle(), output);
    }
    editProject(fixture.root, "reset");
    assert.deepEqual(snapshot(fixture.root), original);
});

test("plans are bounded and distinguish application reuse from runtime warming", async () => {
    const { makePlan, environment } = await protocol();
    const plan = makePlan();
    assert.deepEqual(plan.sizes, [10, 100, 256, 1000]);
    assert.equal(plan.repetitions, 5);
    assert.deepEqual(plan.assumptions, ["default", "no-inline"]);
    assert.deepEqual(plan.scenarios, [
        "full",
        "cold",
        "runtime-warm",
        "unchanged",
        "leaf",
        "shared",
        "conditions",
    ]);
    assert.throws(() => makePlan({ sizes: [9] }), /sizes/);
    assert.throws(() => makePlan({ repetitions: 0 }), /repetitions/);
    assert.throws(() => makePlan({ scenarios: ["unknown"] }), /scenarios/);
    assert.throws(() => makePlan({ timeout: Infinity }), /timeout/);
    const env = environment("cache", "no-inline", false, {
        NONA_CACHE: "0",
        NONA_GC_STRESS: "1",
        NODE_OPTIONS: "--inspect",
        PATH: "tools",
    });
    assert.equal(env.NONA_CACHE, "1");
    assert.equal(env.NONA_NO_INLINE, "1");
    assert.equal(env.NONA_GC_STRESS, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
});

test("validation refuses mismatched images, oracle output, missing statistics and absent reuse", async () => {
    const { validateSample, distribution, summarize } = await protocol();
    const counters = {
        hits: 1,
        misses: 0,
        bypasses: 0,
        reasons: {},
        bytesRead: { source: 0, metadata: 0, cache: 1 },
    };
    const stats = {
        kind: "nona-cache-statistics",
        version: 1,
        stages: Object.fromEntries(
            [
                "runtime-base",
                "parsing",
                "resolution",
                "binding",
                "lowering",
                "optimization",
                "emitted-fragments",
            ].map((s) => [s, { ...counters, diskHits: 1, memoryHits: 0 }]),
        ),
    };
    const good = {
        scenario: "unchanged",
        imageEqual: true,
        native: { status: 0, stdout: "ok", stderr: "" },
        oracle: { status: 0, stdout: "ok", stderr: "" },
        stats,
    };
    assert.deepEqual(validateSample(good), []);
    assert.ok(validateSample({ ...good, imageEqual: false }).length);
    assert.ok(
        validateSample({
            ...good,
            oracle: { status: 0, stdout: "bad", stderr: "" },
        }).length,
    );
    assert.ok(validateSample({ ...good, stats: undefined }).length);
    stats.stages.parsing!.hits = 0;
    assert.ok(validateSample(good).some((s: string) => s.includes("parsing")));
    assert.deepEqual(distribution([4, 1, 3, 2]), {
        count: 4,
        min: 1,
        p50: 2,
        p90: 4,
        p95: 4,
        max: 4,
    });
    const summary = summarize(
        [
            {
                scenario: "full",
                modules: 10,
                assumptions: "default",
                elapsedMs: 10,
                failures: [],
            },
            {
                scenario: "unchanged",
                modules: 10,
                assumptions: "default",
                elapsedMs: 20,
                failures: [],
            },
        ],
        3,
    );
    assert.equal(summary.complete, false);
    assert.equal(summary.ok, false);
    assert.ok(summary.regressions.length);
    const malformed = summarize(
        [
            {
                scenario: "cold",
                modules: 10,
                assumptions: "default",
                failures: ["Invalid statistics"],
                stats: { stages: { parsing: {} } },
            },
        ],
        1,
    );
    assert.equal(malformed.complete, true);
    assert.equal(malformed.ok, false);
    assert.equal(malformed.failed, 1);
});

test(
    "bounded native protocol retains complete byte/oracle/stage evidence and refuses output reuse",
    {
        skip:
            !["win32", "linux"].includes(process.platform) ||
            process.arch !== "x64",
    },
    async (t) => {
        const { runIncremental } = await protocol();
        const out = join(scratch(t), "evidence");
        const result = await runIncremental(out, {
            sizes: [10],
            assumptions: ["default"],
            repetitions: 1,
            scenarios: ["unchanged"],
            timeout: 30000,
        });
        assert.equal(
            result.ok,
            true,
            readFileSync(join(out, "samples.json"), "utf8"),
        );
        assert.equal(result.completed, 1);
        const [sample] = JSON.parse(
            readFileSync(join(out, "samples.json"), "utf8"),
        );
        assert.equal(sample.imageEqual, true);
        const row = join(out, sample.id);
        const ext = process.platform === "win32" ? ".exe" : "";
        assert.ok(statSync(join(row, "uncached")).isDirectory());
        assert.deepEqual(
            readFileSync(join(row, "uncached-image" + ext)),
            readFileSync(join(row, "sample" + ext)),
        );
        assert.ok(sample.stats.stages["runtime-base"].diskHits);
        assert.ok(sample.stats.stages["emitted-fragments"].hits);
        assert.equal(sample.reference.stats.stages.parsing.hits, 0);
        assert.equal(
            sample.reference.stats.stages.parsing.reasons.disabled > 0,
            true,
        );
        await assert.rejects(runIncremental(out), /fresh output/);
    },
);

test("bounded command failures and timeouts retain evidence without becoming successful samples", async (t) => {
    const { command } = await protocol();
    const root = scratch(t);
    const failed = command(
        [
            process.execPath,
            "-e",
            "process.stderr.write('failed');process.exit(7)",
        ],
        process.env,
        join(root, "failure"),
        1000,
    );
    assert.equal(failed.status, 7);
    assert.equal(
        readFileSync(join(root, "failure/stderr.txt"), "utf8"),
        "failed",
    );
    const expired = command(
        [process.execPath, "-e", "setInterval(()=>{},1000)"],
        process.env,
        join(root, "timeout"),
        100,
    );
    assert.equal(expired.timedOut, true);
    assert.notEqual(expired.status, 0);
});
