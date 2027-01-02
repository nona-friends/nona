import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { join, resolve } from "node:path";
import { environment, generateProject, snapshot } from "./incremental.mjs";

// Diagnostic wall times include the V8 sampling profiler. They do not replace
// measurements from the release benchmark.
const source = "aa6602768933d91bbe311c082055c97128bb1625";
const compiler = resolve("dist/cli.js");
const out = resolve("work/cache-profile");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha = (data) => createHash("sha256").update(data).digest("hex");
const write = (name, data) =>
    writeFileSync(join(out, name), JSON.stringify(data, null, 2) + "\n");

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
assert.equal(process.version, "v26.9.0");
assert.equal(git("rev-parse", "HEAD^"), source);
assert.equal(
    git(
        "diff",
        "--name-only",
        source,
        "--",
        "src",
        "bench/compiler/incremental.mjs",
        "package-lock.json",
    ),
    "",
);
mkdirSync(out, { recursive: true });
write("metadata.json", {
    source,
    diagnostic: git("rev-parse", "HEAD"),
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    machine: {
        cpu: cpus()[0]?.model,
        platform: process.platform,
        release: release(),
    },
    node: process.version,
    modules: 1000,
    intervalMicroseconds: 1000,
    repetitions: 4,
});

function execute(name, binary, args, env) {
    const start = performance.now();
    const result = spawnSync(binary, args, {
        env,
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
    });
    const wallMs = performance.now() - start;
    assert.equal(
        result.status,
        0,
        name + ": " + (result.error ?? result.stderr),
    );
    assert.equal(result.signal, null, name);
    return { wallMs, stdout: result.stdout, stderr: result.stderr };
}

function build({ fixture, image, conditions, env, profile }) {
    const profiler = profile
        ? [
              "--cpu-prof",
              "--cpu-prof-interval=1000",
              "--cpu-prof-dir=" + out,
              "--cpu-prof-name=" + profile,
          ]
        : [];
    const receipt = execute(
        profile ?? "seed",
        process.execPath,
        [
            ...profiler,
            compiler,
            "build",
            fixture.entry,
            "-o",
            image,
            "--target",
            "linux-x64",
            "--cache-stats",
            ...conditions,
        ],
        env,
    );
    const stats = receipt.stderr
        .split(/\r?\n/)
        .filter((line) => line.startsWith('{"kind":"nona-cache-statistics"'));
    assert.equal(stats.length, 1, profile);
    const cache = JSON.parse(stats[0]);
    assert.equal(cache.version, 1);
    const result = { wallMs: receipt.wallMs, stats: cache };
    if (profile) {
        const raw = readFileSync(join(out, profile));
        const data = JSON.parse(raw);
        assert(data.endTime > data.startTime);
        assert(data.samples.length > 0);
        assert.equal(data.samples.length, data.timeDeltas.length);
        result.profile = {
            name: profile,
            sha256: sha(raw),
            samples: data.samples.length,
        };
    }
    return result;
}

const scenarios = ["unchanged", "conditions"];
const observations = [];
for (let round = 0; round < 4; round++) {
    const ordered = round % 2 ? [...scenarios].reverse() : scenarios;
    for (const scenario of ordered) {
        const label = scenario + "-" + round;
        const directory = join(out, label);
        mkdirSync(directory);
        const fixture = generateProject(join(directory, "project"), 1000);
        const cache = join(directory, "cache");
        const cachedEnv = environment(cache, "default", false);
        const cleanEnv = environment(cache, "default", true);
        const conditions =
            scenario === "conditions" ? ["--conditions", "alternate"] : [];
        const inputs = snapshot(fixture.root);
        build({
            fixture,
            image: join(directory, "seed"),
            conditions: [],
            env: cachedEnv,
        });
        const results = {};
        const order =
            (round + scenarios.indexOf(scenario)) % 2
                ? ["clean", "cached"]
                : ["cached", "clean"];
        for (const mode of order) {
            const image = join(directory, mode);
            const result = build({
                fixture,
                image,
                env: mode === "cached" ? cachedEnv : cleanEnv,
                conditions,
                profile: label + "-" + mode + ".cpuprofile",
            });
            const output = execute(mode, image, [], cleanEnv).stdout;
            assert.match(output, /^\d+\n$/);
            results[mode] = {
                ...result,
                sha256: sha(readFileSync(image)),
                output,
            };
        }
        const oracle = execute(
            "Node.js",
            process.execPath,
            [...conditions, fixture.entry],
            cleanEnv,
        );
        assert.equal(results.cached.output, oracle.stdout);
        assert.equal(results.clean.output, oracle.stdout);
        assert.equal(results.cached.sha256, results.clean.sha256);
        assert.equal(results.cached.stats.stages["runtime-base"].diskHits, 1);
        for (const stage of Object.values(results.clean.stats.stages)) {
            assert.equal(stage.hits, 0);
            assert.equal(stage.bytesRead.cache, 0);
        }
        assert.deepEqual(snapshot(fixture.root), inputs);
        observations.push({ label, scenario, round, order, results });
        write("observations.json", observations);
        console.log(
            label,
            results.cached.wallMs.toFixed(2),
            results.clean.wallMs.toFixed(2),
        );
    }
}
