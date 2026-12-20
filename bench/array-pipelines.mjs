// Hosted, serial #719 acceptance experiment. Timing images are uninstrumented;
// actual intermediate allocations are measured in separate test executables.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { cpus, platform, arch, release } from "node:os";
import { compile } from "../dist/src/compiler.js";
import { requireHostTarget } from "../dist/src/target.js";
import { pipelineAllocationRun } from "../dist/tests/helpers/array-pipeline-counters.js";
import { summarize } from "./lib/stats.mjs";

if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted"
)
    throw new Error(
        "Run repeated pipeline measurements on a GitHub-hosted runner",
    );
const out = resolve(process.argv[2] || "work/array-pipelines");
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out); // Refuse to overwrite a prior receipt or executable.
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (...args) => {
    const run = spawnSync("git", args, { encoding: "utf8", windowsHide: true });
    if (run.status !== 0) throw new Error(run.stderr);
    return run.stdout.trim();
};
if (git("status", "--porcelain", "--untracked-files=no"))
    throw new Error("Measure a clean committed source");
const sourceSha = git("rev-parse", "HEAD");
const cases = [
    {
        file: "bench/05_array.js",
        metric: "mfr",
        expression: "a.map(x=>x*2).filter(x=>x%3===0).reduce((acc,x)=>acc+x,0)",
    },
    {
        file: "bench/19_array_pipeline.js",
        metric: "mfrIndexed",
        expression:
            "a.map((x,i)=>x*2+i).filter((x,i)=>(x+i)%3===0).reduce((acc,x,i)=>acc+x+i,0)",
    },
];
const receipt = {
    sourceSha,
    startedAt: new Date().toISOString(),
    runUrl: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    machine: {
        platform: platform(),
        arch: arch(),
        release: release(),
        cpu: cpus()[0]?.model,
    },
    node: {
        version: process.version,
        v8: process.versions.v8,
        sha256: sha256(readFileSync(process.execPath)),
    },
    nona: JSON.parse(readFileSync("package.json", "utf8")).version,
    protocol: {
        scale: 0.1,
        warmups: 1,
        samples: 10,
        serial: true,
        baseline: "same source SHA, NONA_NO_ARRAY_PIPELINES=1",
        dispersion: "q1/q3 and IQR",
    },
    cases: [],
};
const save = () =>
    writeFileSync(
        join(out, "receipt.json"),
        JSON.stringify(receipt, null, 2) + "\n",
    );
const invoke = (command, args) => {
    const run = spawnSync(command, args, {
        encoding: "utf8",
        env: { ...process.env, SCALE: "0.1" },
        timeout: 180000,
        windowsHide: true,
    });
    if (run.error || run.status !== 0)
        throw new Error(`${command}: ${run.error || run.stderr}`);
    return {
        stdout: run.stdout,
        stderr: run.stderr,
        metrics: JSON.parse(run.stdout.trim().split("\n").at(-1)),
    };
};
for (const item of cases) {
    const source = readFileSync(item.file, "utf8");
    const record = {
        ...item,
        sourceSha256: sha256(source),
        variants: {},
        allocations: {},
    };
    receipt.cases.push(record);
    save();
    for (const disabled of [true, false]) {
        if (disabled) process.env.NONA_NO_ARRAY_PIPELINES = "1";
        else delete process.env.NONA_NO_ARRAY_PIPELINES;
        const built = compile(source, {
            fileName: resolve(item.file),
            target: requireHostTarget(),
        });
        if (!built.ok) throw new Error(JSON.stringify(built));
        const name = `${item.metric}-${disabled ? "disabled" : "optimized"}${process.platform === "win32" ? ".exe" : ""}`;
        const path = join(out, name);
        writeFileSync(path, built.image, { mode: 0o755 });
        record.variants[disabled ? "disabled" : "optimized"] = {
            sourceSha,
            path: name,
            sha256: sha256(built.image),
            bytes: built.image.length,
        };
    }
    record.variants.node = { sourceSha, sha256: receipt.node.sha256 };
    for (const [name, variant] of Object.entries(record.variants)) {
        const command =
            name === "node" ? process.execPath : join(out, variant.path);
        const args = name === "node" ? [resolve(item.file)] : [];
        variant.warmup = invoke(command, args);
        variant.samples = [];
        for (let sample = 0; sample < 10; sample++) {
            variant.samples.push(invoke(command, args));
            save();
        }
        variant.statistics = summarize(
            variant.samples.map((s) => s.metrics[item.metric]),
        );
        variant.statistics.iqr = variant.statistics.q3 - variant.statistics.q1;
    }
    // No timing code or production helper is instrumented for these counts.
    for (const disabled of [true, false]) {
        const run = pipelineAllocationRun(
            "const a=[]; for(let i=0;i<100000;i++) a.push(i);",
            item.expression,
            { disabled },
        );
        if (run.status !== 0 || run.error)
            throw new Error(run.error || run.stderr.toString());
        record.allocations[disabled ? "disabled" : "optimized"] = JSON.parse(
            run.stdout.toString(),
        );
    }
    record.lowerMedian =
        record.variants.optimized.statistics.median <
        record.variants.disabled.statistics.median;
    record.checksAgree =
        new Set(
            Object.values(record.variants).flatMap((v) =>
                [v.warmup, ...v.samples].map((s) => s.metrics.check),
            ),
        ).size === 1;
    record.allocationsAgree =
        record.allocations.disabled.result ===
            record.allocations.optimized.result &&
        record.allocations.disabled.arrays === 2 &&
        record.allocations.optimized.arrays === 0 &&
        record.allocations.disabled.storage >= 2 &&
        record.allocations.disabled.bytes > 0 &&
        record.allocations.optimized.storage === 0 &&
        record.allocations.optimized.bytes === 0 &&
        record.allocations.optimized.admissions === 1;
    save();
}
receipt.finishedAt = new Date().toISOString();
receipt.accepted = receipt.cases.every(
    (c) => c.lowerMedian && c.checksAgree && c.allocationsAgree,
);
save();
console.log(
    JSON.stringify(
        receipt.cases.map((c) => ({
            metric: c.metric,
            lowerMedian: c.lowerMedian,
            checksAgree: c.checksAgree,
            allocationsAgree: c.allocationsAgree,
            variants: Object.fromEntries(
                Object.entries(c.variants).map(([name, v]) => [
                    name,
                    v.statistics,
                ]),
            ),
            allocations: c.allocations,
        })),
        null,
        2,
    ),
);
if (!receipt.accepted) process.exitCode = 1;
