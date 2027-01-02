import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    appendFileSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lastJson, summarize } from "../lib/stats.mjs";
import { machine, measure } from "../lib/measure.mjs";
import { replayPair } from "./layout-replay.mjs";

const compileOnly = process.argv[2] === "--compile-only";
const out = resolve(
    compileOnly ? process.argv[3] || "work/layout-compile" : "work/call-layout",
);
const current = "5eb1b86e2dd7a3c3caa0d9d0b952a4e51dfb57ed";
const inputHash =
    "375bbf3ef89af856392e5eefcfdcc71e1fc94909c9bee3b8399b154f247ec310";
const input = "bench/14_calls.js";
const scale = "0.1";
const env = {
    NONA_CACHE: "0",
    NONA_NO_INLINE: "",
    NONA_ELF_MAP: "",
    NONA_FN_NAMES: "",
    NODE_OPTIONS: "",
    CALL_TARGET: "",
    SCALE: scale,
};
const stat = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

assert.equal(
    git(
        ".",
        "diff",
        "--name-only",
        current,
        "--",
        "src",
        input,
        "bench/calls/measurement-plan.mjs",
        "bench/lib/measure.mjs",
    ),
    "",
);
if (!compileOnly) {
    assert.equal(process.platform, "linux");
    assert.equal(process.arch, "x64");
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    assert.equal(git(".", "rev-parse", "HEAD"), process.env.GITHUB_SHA);
    const replay = "17c2b0c7e90c701a077dc93978a64a8b14b42cd7";
    git(".", "merge-base", "--is-ancestor", replay, "HEAD");
    assert.equal(
        git(".", "rev-parse", `${replay}^`),
        "2b0659fca7c25a78a23dbdfbefceb17be3aca2e8",
    );
    assert.equal(git(".", "rev-parse", `${replay}^^`), current);
    assert.equal(
        git(
            ".",
            "diff",
            "--name-only",
            replay,
            "--",
            "bench/calls/layout-replay.mjs",
            "bench/calls/layout-witness-link.mjs",
            "bench/lib/stats.mjs",
        ),
        "",
    );
}

const references = [
    {
        name: "baseline",
        directory: "work/layout-baseline",
        revision: "05872ef80771172f4718b19b01c900ec89f21d6f",
        expected:
            "54877e60cf9c0e559efb12c671b3650491ca2f9bc0163b5a7d7473e988eaf80b",
    },
    {
        name: "previous",
        directory: "work/layout-previous",
        revision: "8089ba82228495df3a5e9648ad1f399076d2a557",
        expected:
            "8d0b60a60f552add1a2ee2707a431e78f5ead610f5495f95cc5fa9e379602b3f",
    },
];
const variants = [0, 16, 32, 48].map((padding) => ({
    name: "candidate-" + padding,
    directory: ".",
    revision: current,
    padding,
    expected:
        padding === 0
            ? "c3813e40db88c950d076e1dedd82e22e4567f3026715a7c670ea4052d7bf6dfe"
            : undefined,
}));

mkdirSync(out, { recursive: true });
const samples = resolve(out, "samples.jsonl");
writeFileSync(samples, "", { flag: "wx" });
const builds = [];
for (const variant of [...(compileOnly ? [] : references), ...variants]) {
    const { directory, name, padding, revision, expected } = variant;
    if (directory !== ".")
        assert.equal(git(directory, "rev-parse", "HEAD"), revision);
    assert.equal(stat(readFileSync(resolve(directory, input))), inputHash);
    const binary = resolve(out, name);
    const mapPath = resolve(out, name + "-symbols.json");
    const boot =
        padding === undefined
            ? []
            : [
                  "--import",
                  pathToFileURL(resolve("bench/calls/layout-witness-link.mjs"))
                      .href,
              ];
    const args = [
        ...boot,
        "dist/cli.js",
        "build",
        input,
        "-o",
        binary,
        "--target",
        "linux-x64",
        "--print-asm",
    ];
    const listing = execFileSync(process.execPath, args, {
        cwd: directory,
        env: {
            ...process.env,
            ...env,
            NONA_ELF_MAP: mapPath,
            NONA_CALL_LAYOUT_PADDING: String(padding ?? 0),
        },
        encoding: "utf8",
        timeout: 120_000,
    });
    const binaryHash = stat(readFileSync(binary));
    if (expected) assert.equal(binaryHash, expected, name);
    const symbols = JSON.parse(readFileSync(mapPath, "utf8"));
    const calls = [
        ...listing.matchAll(/^\s*([0-9a-f]+)\s+.*call js\.fn\.0\.direct\s*$/gm),
    ];
    assert.equal(calls.length, 1, name);
    const main = symbols["js.main"];
    const add = symbols["js.fn.0.direct"];
    const call = main + Number.parseInt(calls[0][1], 16);
    assert([main, call, add].every(Number.isSafeInteger), name);
    const anchors = Object.fromEntries(
        ["js.globals", "rt.collect", "rt.gcNeeded"].map((key) => {
            assert(Number.isSafeInteger(symbols[key]), key);
            return [key, symbols[key]];
        }),
    );
    builds.push({
        name,
        revision,
        padding,
        binary,
        binaryHash,
        listingHash: stat(listing),
        main,
        call,
        add,
        anchors,
        callModulo64: call % 64,
        addModulo64: add % 64,
    });
}

const stock = builds.find(({ name }) => name === "candidate-0");
for (const build of builds.filter(({ padding }) => padding !== undefined)) {
    assert.equal(build.listingHash, stock.listingHash, build.name);
    assert.deepEqual(build.anchors, stock.anchors, build.name);
    assert.equal(build.main - stock.main, build.padding, build.name);
    assert.equal(build.call - stock.call, build.padding, build.name);
    assert.equal(build.add - stock.add, build.padding, build.name);
}
writeFileSync(
    resolve(out, "builds.json"),
    JSON.stringify(
        { driver: git(".", "rev-parse", "HEAD"), inputHash, builds },
        null,
        2,
    ) + "\n",
);

if (!compileOnly) {
    const oracleRun = measure(process.execPath, [input], {
        env,
        timeout: 60_000,
    });
    const oracle = lastJson(oracleRun.stdout);
    assert.equal(oracleRun.rc, 0);
    assert(Number.isFinite(oracle?.check));
    appendFileSync(
        samples,
        JSON.stringify({ name: "node-oracle", oracleRun }) + "\n",
    );

    const warmupRounds = builds.length;
    const measuredRounds = 36;
    const results = new Map(builds.map(({ name }) => [name, []]));
    for (let round = 0; round < warmupRounds + measuredRounds; round++) {
        const warmup = round < warmupRounds;
        for (let index = 0; index < builds.length; index++) {
            const build = builds[(index + round) % builds.length];
            const receipt = measure(build.binary, [], { env, timeout: 60_000 });
            const metrics = lastJson(receipt.stdout);
            appendFileSync(
                samples,
                JSON.stringify({
                    round,
                    warmup,
                    name: build.name,
                    receipt,
                    metrics,
                }) + "\n",
            );
            assert.equal(receipt.rc, 0, build.name);
            assert(!receipt.signal && !receipt.timedOut, build.name);
            assert.equal(metrics?.check, oracle.check, build.name);
            assert(
                ["calls10M", "closures1M", "callApply4M"].every(
                    (key) => Number.isFinite(metrics[key]) && metrics[key] > 0,
                ),
                build.name,
            );
            if (!warmup) results.get(build.name).push(metrics.calls10M);
        }
    }
    const timings = builds.map((build) => ({
        name: build.name,
        calls10M: summarize(results.get(build.name)),
        ratioToStock: summarize(
            results
                .get(build.name)
                .map((time, sample) => time / results.get(stock.name)[sample]),
        ),
    }));
    writeFileSync(
        resolve(out, "summary.json"),
        JSON.stringify(
            {
                machine: machine(),
                measuredRounds,
                warmupRounds,
                scale,
                timings,
                run: process.env.GITHUB_RUN_ID,
                attempt: process.env.GITHUB_RUN_ATTEMPT,
            },
            null,
            2,
        ) + "\n",
    );
    for (const result of timings)
        console.log(
            result.name,
            result.calls10M.median,
            result.ratioToStock.median,
        );

    const replaySamples = resolve(out, "paired-samples.jsonl");
    writeFileSync(replaySamples, "", { flag: "wx" });
    const inputs = new Map(
        [...references, ...variants].map(({ name, directory }) => [
            name,
            resolve(directory, input),
        ]),
    );
    const baseline = builds.find(({ name }) => name === "baseline");
    const replays = ["candidate-0", "previous", "candidate-16"].map((name) => {
        const candidate = builds.find((build) => build.name === name);
        return replayPair(baseline, candidate, {
            check: oracle.check,
            run(build, runtime) {
                return runtime === "node"
                    ? measure(process.execPath, [inputs.get(build.name)], {
                          env,
                          timeout: 60_000,
                      })
                    : measure(build.binary, [], { env, timeout: 60_000 });
            },
            record(sample) {
                appendFileSync(replaySamples, JSON.stringify(sample) + "\n");
            },
        });
    });
    writeFileSync(
        resolve(out, "paired-summary.json"),
        JSON.stringify(
            {
                machine: machine(),
                scale,
                run: process.env.GITHUB_RUN_ID,
                attempt: process.env.GITHUB_RUN_ATTEMPT,
                replays,
            },
            null,
            2,
        ) + "\n",
    );
}
