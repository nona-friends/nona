// Serial, bounded #715 experiment. Build first; use --diagnostics separately
// from timing runs. Each case does exactly 1,200,000 reads at one site.
// node bench/own-read-cache.mjs --output=bench/results/own-read-cache.json
import { compile } from "../dist/src/compiler.js";
import { requireHostTarget } from "../dist/src/target.js";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    writeFileSync,
    readFileSync,
    statSync,
    chmodSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { cpus, platform, release } from "node:os";

const args = process.argv.slice(2);
const diagnostics = args.includes("--diagnostics");
const richards = args.includes("--richards");
const output = resolve(
    args.find((a) => a.startsWith("--output="))?.slice(9) ??
        `bench/results/own-read-cache${diagnostics ? "-diagnostics" : ""}${richards ? "-richards" : ""}.json`,
);
const directory = resolve("bench/results/own-read-cache-work");
mkdirSync(directory, { recursive: true });
mkdirSync(resolve("bench/results"), { recursive: true });
const history = [1, 2, 3, 4, 5, 8, 2, 1];
const source = `
const sequence = JSON.parse(process.env.CACHE_SEQUENCE);
const pools = [];
for(let n=1;n<=8;n++) {
    const pool=[];
    for(let i=0;i<120;i++) { const o={value:7}; o['key'+(i%n)]=1; pool.push(o); }
    pools.push(pool);
}
function reads(objects) {
    let sum=0;
    for(let round=0;round<10000;round++)
        for(let i=0;i<120;i++) sum+=objects[i].value;
    return sum;
}
for(let caseIndex=0;caseIndex<sequence.length;caseIndex++) {
    const shapes=sequence[caseIndex], times=[];
    let sum=0;
    for(let trial=0;trial<${diagnostics ? 1 : 7};trial++) {
        const t=performance.now();
        sum=reads(pools[shapes-1]);
        times.push(performance.now()-t);
        if(sum!==8400000) throw new Error('wrong checksum');
    }
    console.log(JSON.stringify({shapes,sum,times}));
}`;
function retainProcess(name, run, sequence) {
    writeFileSync(join(directory, name + ".stdout.txt"), run.stdout ?? "");
    writeFileSync(join(directory, name + ".stderr.txt"), run.stderr ?? "");
    writeFileSync(
        join(directory, name + ".process.json"),
        JSON.stringify(
            {
                sequence,
                status: run.status,
                signal: run.signal,
                error: run.error
                    ? { code: run.error.code, message: run.error.message }
                    : null,
            },
            null,
            2,
        ) + "\n",
    );
}
const sourceFiles = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "src"],
    { encoding: "utf8", windowsHide: true },
)
    .stdout.split("\0")
    .filter(Boolean)
    .sort();
const sourceHash = createHash("sha256");
for (const path of [...sourceFiles, "package.json"])
    sourceHash.update(path + "\0").update(readFileSync(path));
const report = {
    compilerSourceSha256: sourceHash.digest("hex"),
    benchmarkDriverSha256: createHash("sha256")
        .update(readFileSync(new URL(import.meta.url)))
        .digest("hex"),
    sourceCommit: spawnSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
    }).stdout.trim(),
    dirty:
        spawnSync("git", ["status", "--porcelain"], {
            encoding: "utf8",
            windowsHide: true,
        }).stdout.trim() !== "",
    date: new Date().toISOString(),
    platform: platform(),
    release: release(),
    cpu: cpus()[0].model,
    node: process.version,
    target: requireHostTarget(),
    runnerEnvironment: process.env.NONA_RUNNER_ENVIRONMENT ?? "local",
    workflowRun: process.env.GITHUB_RUN_ID ?? null,
    workflowAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    richardsRevision: richards
        ? readFileSync("bench/awfy/vendor/REVISION", "utf8").trim()
        : null,
    diagnostics,
    richards,
    runs: [],
};
for (const strategy of [2, 4, 8, "adaptive"]) {
    const fileName = richards
        ? resolve("bench/awfy/richards-cache.js")
        : "own-read-cache.js";
    const input = richards
        ? `const bench=require('./vendor/richards').newInstance();
const times=[];let check=true;
for(let i=0;i<7;i++){const t=performance.now();if(!bench.innerBenchmarkLoop(1))check=false;times.push(performance.now()-t);}
console.log(JSON.stringify({check,times}));`
        : source;
    const compiled = compile(input, {
        fileName,
        target: requireHostTarget(),
        propertyCache: { strategy, diagnostics },
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled));
    const name = `cache-${strategy}${richards ? "-richards" : ""}${diagnostics ? "-diagnostics" : ""}`;
    const executable = join(
        directory,
        name + (process.platform === "win32" ? ".exe" : ""),
    );
    writeFileSync(join(directory, name + ".js"), input);
    writeFileSync(executable, compiled.image);
    if (process.platform !== "win32") chmodSync(executable, 0o755);
    const sequences = richards
        ? [[1]]
        : [history, ...[1, 2, 3, 4, 5, 8].map((n) => [n])];
    for (const [index, sequence] of sequences.entries()) {
        const run = spawnSync(executable, [], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60000,
            maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, CACHE_SEQUENCE: JSON.stringify(sequence) },
        });
        retainProcess(name + "-" + index, run, sequence);
        if (run.error || run.status !== 0)
            throw new Error(`${run.status}: ${run.error ?? run.stderr}`);
        const cases = run.stdout
            .trim()
            .split(/\r?\n/)
            .map((line) => JSON.parse(line));
        for (const result of cases) {
            if (richards ? !result.check : result.sum !== 8400000)
                throw new Error("checksum failed");
            const sorted = [...result.times].sort((a, b) => a - b);
            result.median = sorted[Math.floor(sorted.length / 2)];
        }
        const row = {
            strategy,
            mode: index === 0 ? "history" : "isolated",
            sequence,
            executableBytes: statSync(executable).size,
            executableSha256: createHash("sha256")
                .update(compiled.image)
                .digest("hex"),
            workloadSha256: createHash("sha256").update(input).digest("hex"),
            cases,
            ...(diagnostics
                ? {
                      counters: run.stderr
                          .trim()
                          .split(/\r?\n/)
                          .filter((line) => line.includes("key=value ")),
                  }
                : {}),
        };
        report.runs.push(row);
        writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
        console.log(
            JSON.stringify({
                strategy,
                mode: row.mode,
                sequence,
                bytes: row.executableBytes,
                medians: cases.map((c) => Number(c.median.toFixed(3))),
            }),
        );
    }
}
// Alternate process order to expose shared-host drift in the timing matrix.
// Each fresh process runs the same shape sequence or the pinned Richards workload.
if (args.includes("--paired") && !diagnostics) {
    report.pairs = [];
    const sequence = richards ? [1] : [1, 3];
    for (let pair = 0; pair < 6; pair++)
        for (const strategy of pair % 2 ? ["adaptive", 2] : [2, "adaptive"]) {
            const name = `cache-${strategy}${richards ? "-richards" : ""}`;
            const executable = join(
                directory,
                name + (process.platform === "win32" ? ".exe" : ""),
            );
            const run = spawnSync(executable, [], {
                encoding: "utf8",
                windowsHide: true,
                timeout: 60000,
                env: {
                    ...process.env,
                    CACHE_SEQUENCE: JSON.stringify(sequence),
                },
            });
            retainProcess(`${name}-pair-${pair}`, run, sequence);
            if (run.error || run.status !== 0)
                throw new Error(`${run.status}: ${run.error ?? run.stderr}`);
            const cases = run.stdout
                .trim()
                .split(/\r?\n/)
                .map((line) => JSON.parse(line));
            for (const row of cases) {
                if (richards ? row.check !== true : row.sum !== 8400000)
                    throw new Error("checksum failed");
                const times = [...row.times].sort((a, b) => a - b);
                row.median = times[Math.floor(times.length / 2)];
            }
            report.pairs.push({ pair, strategy, cases });
            writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
            console.log(
                JSON.stringify({
                    pair,
                    strategy,
                    medians: cases.map((c) => c.median),
                }),
            );
        }
}
console.log(`Saved ${output}`);
