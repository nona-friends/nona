// #747. Run from the checkout root after building and fetching bench/real.
import { execFileSync, spawnSync } from "node:child_process";
import {
    appendFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { cpus, release } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "../dist/src/compiler.js";
import { requireHostTarget } from "../dist/src/target.js";
import { constructorCapacityOptions } from "../dist/src/runtime/abi.js";
import {
    constructorDiagnosticBytes,
    constructorDiagnosticFields as fields,
    constructorDiagnosticMode,
    constructorHistogramStride as stride,
} from "../dist/src/runtime/constructor-diagnostics.js";
import { sha256 } from "./lib/json-memory.mjs";
import {
    cases,
    compare,
    configureBuild,
    markdown,
    pairs,
    policies,
} from "./lib/constructor-comparison.mjs";

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const paired = args.includes("--paired");
if (
    args.some(
        (arg) =>
            !["--smoke", "--synthetic", "--acorn", "--paired"].includes(arg),
    ) ||
    (paired &&
        (args.includes("--synthetic") ||
            args.includes("--acorn") ||
            process.env.NONA_CONSTRUCTOR_SHAPE_LIMIT !== undefined)) ||
    (args.includes("--synthetic") && args.includes("--acorn"))
)
    throw new Error(
        "Usage: node bench/constructor-capacity.mjs [--smoke] [--synthetic | --acorn | --paired]",
    );
const target = requireHostTarget();
if (!["linux-x64", "win32-x64"].includes(target))
    throw new Error("Requires Linux or Windows x64");
const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8", windowsHide: true }).trim();
const size = smoke ? 1000 : 100000;
const tail = size / 10;
const repetitions = smoke ? 1 : paired ? pairs : 7;
const scale = smoke ? "0.1" : "1";
mkdirSync("bench/results", { recursive: true });
const dir = mkdtempSync(resolve("bench/results/constructor-capacity-"));
console.log(dir);
const report = {
    commit: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
    date: new Date().toISOString(),
    driverSha256: sha256(readFileSync(new URL(import.meta.url))),
    target,
    os: release(),
    cpu: cpus()[0].model,
    node: process.version,
    workflow: process.env.GITHUB_RUN_ID ?? null,
    attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    runner: process.env.RUNNER_NAME ?? null,
    smoke,
    size,
    tail,
    scale,
    repetitions,
    constructorCapacity: paired ? undefined : constructorCapacityOptions(),
    propertyCache: "adaptive",
    builds: [],
    runs: [],
};
const save = () =>
    writeFileSync(
        join(dir, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
    );

// The buffers exist before either collection. Decode after the second
// snapshot so the reporting code cannot contribute shapes to the delta.
const begin = `
const first = new Uint32Array(${constructorDiagnosticBytes / 4});
const last = new Uint32Array(${constructorDiagnosticBytes / 4});
globalThis.__nonaMemoryDiagnostic(first, ${constructorDiagnosticMode});
`;
const end = `
globalThis.__nonaMemoryDiagnostic(last, ${constructorDiagnosticMode});
function unpack(view) {
    const data = [];
    for (let i=0;i<view.length;i+=2) {
        const n = view[i] + 4294967296 * view[i+1];
        if(n) data.push([i/2,n]);
    }
    return data;
}
console.log(JSON.stringify([unpack(first),unpack(last)]));
`;
function decode(entries) {
    const data = Object.fromEntries(entries);
    const values = Object.fromEntries(
        fields.map((key, i) => [key, data[i] ?? 0]),
    );
    const histogram = entries
        .filter(([i]) => i >= fields.length)
        .map(([i, instances]) => ({
            capacity: Math.floor((i - fields.length) / stride),
            properties: (i - fields.length) % stride,
            instances,
        }));
    if (
        histogram.reduce((sum, b) => sum + b.instances, 0) !==
        values.liveInstances
    )
        throw new Error("Incomplete constructor histogram");
    return { ...values, histogram };
}
function accounting(line) {
    const [before, after] = JSON.parse(line).map(decode);
    const delta = Object.fromEntries(
        fields.map((k) => [k, after[k] - before[k]]),
    );
    const bytes = delta.objectBytes + delta.backingBytes;
    return {
        before,
        after,
        delta,
        bytesPerAdditionalInstance:
            delta.liveInstances > 0 ? bytes / delta.liveInstances : null,
    };
}

function synthetic(census) {
    const extras = Array.from(
        { length: 20 },
        (_, i) => `this.extra${i} = v + ${i};`,
    ).join("\n");
    return `
const scenario = process.env.CASE, order = process.env.ORDER;
class Base {
    constructor(v) { this.payload = v; this.b = 1; }
}
class Derived extends Base {
    constructor(v, wide) {
        super(v); this.c = 2; this.d = 3;
        if (wide) { ${extras} }
    }
}
class Item {
    constructor(v, wide) {
        this.payload = v; this.b = 1; this.c = 2; this.d = 3;
        if (wide) { ${extras} }
    }
}
function make(i,wide) {
    return scenario==="inherited" ? new Derived(i,wide) : new Item(i,wide);
}
function warm() {
    let check = 0;
    if(order!=="cold") for(let i=0;i<16;i++)
        check += make(i,order==="wide-narrow" ? i<8 : i>=8).payload;
    return check;
}
const warmCheck = warm();
const cohort = [];
${census ? begin : ""}
const start = performance.now();
for(let i=0;i<${size + tail};i++) {
    const wide = scenario==="wide" ||
        (scenario==="wide-first" && i===0) ||
        (scenario==="wide-last" && i===${size - 1}) ||
        (scenario==="rare" && i<${size} && i%1000===999) ||
        ((scenario==="alternating" || scenario==="inherited") && i%2===0);
    cohort.push(make(i,wide));
}
const ms = performance.now()-start;
let check = warmCheck;
for(let i=0;i<cohort.length;i++) {
    const row = cohort[i];
    check += row.payload + (row.extra19 || 0);
}
${census ? end : ""}
console.log(JSON.stringify({check,ms,count:cohort.length,last:cohort[cohort.length-1].payload}));
`;
}

function application(source, census) {
    if (!census) return source;
    const anchor = "const nodes = count(parse(source, options));";
    if (source.split(anchor).length !== 2)
        throw new Error("Acorn fixture changed");
    // Count walks enumerable keys and can materialize dictionaries. Census
    // the retained first parse before that traversal, then check it as usual.
    return source.replace(
        anchor,
        `${begin}
const tree = parse(source, options);
${end}
const nodes = count(tree);`,
    );
}

function cacheCounters(stderr, acorn) {
    let reads = 0,
        misses = 0;
    for (const line of stderr.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+ic .* (reads|misses)$/.exec(line);
        if (!match || (!acorn && !line.includes("key=payload "))) continue;
        if (match[2] === "reads") reads += Number(match[1]);
        else misses += Number(match[1]);
    }
    if (!reads || misses > reads) throw new Error("Invalid read-cache report");
    return { reads, misses };
}

// Check independently of the benchmark loop by summing the arithmetic
// progression of wide indices. Warm instances contribute 0 through 15.
function expectedChecksum(scenario, order) {
    if (scenario === "acorn") return 32757; // Node, pinned module with locations.
    const n = size + tail;
    const ordinary = (n * (n - 1)) / 2 + (order === "cold" ? 0 : 120);
    const extras = (first, step, count) =>
        count * (first + 19) + (step * count * (count - 1)) / 2;
    return (
        ordinary +
        {
            narrow: 0,
            wide: extras(0, 1, n),
            "wide-first": 19,
            "wide-last": size - 1 + 19,
            rare: extras(999, 1000, size / 1000),
            alternating: extras(0, 2, n / 2),
            inherited: extras(0, 2, n / 2),
        }[scenario]
    );
}

function* schedule(matrix, images, trials) {
    for (let trial = 0; trial < trials; trial++) {
        const ordered = trial % 2 ? images.slice().reverse() : images;
        for (const workload of matrix)
            for (const image of ordered) yield { ...workload, ...image, trial };
    }
}

function measure(acorn) {
    const name = acorn ? "acorn" : "synthetic";
    const cwd = resolve(acorn ? "bench/real" : ".");
    const fileName = join(cwd, acorn ? "acorn.mjs" : "constructor-capacity.js");
    const fixture = acorn ? readFileSync(fileName, "utf8") : "";
    if (acorn) {
        const path = join(cwd, "vendor/acorn");
        const version = JSON.parse(
            readFileSync(join(path, "package.json"), "utf8"),
        ).version;
        if (version !== "8.18.0")
            throw new Error("Run node bench/real/fetch.mjs for pinned Acorn");
        report.acorn = {
            version,
            sha256: sha256(readFileSync(join(path, "dist/acorn.mjs"))),
        };
    }
    const matrix = cases.filter((c) => (c.scenario === "acorn") === acorn);
    const variants = paired ? policies : [report.constructorCapacity.policy];
    for (const mode of ["census", "cache", "production"]) {
        const census = mode === "census";
        const input = acorn ? application(fixture, census) : synthetic(census);
        const images = variants.map((policy) => {
            configureBuild(process.env, mode, policy);
            const result = compile(input, {
                fileName,
                target,
                module: acorn,
                propertyCache: {
                    strategy: "adaptive",
                    diagnostics: mode === "cache",
                },
            });
            if (!result.ok) throw new Error(JSON.stringify(result));
            const stem = [name, mode, policy].join("-");
            const exe = join(
                dir,
                stem + (process.platform === "win32" ? ".exe" : ""),
            );
            writeFileSync(exe, result.image, { mode: 0o755 });
            writeFileSync(join(dir, stem + (acorn ? ".mjs" : ".js")), input);
            report.builds.push({
                name,
                mode,
                ...constructorCapacityOptions(),
                sourceSha256: sha256(input),
                imageSha256: sha256(result.image),
            });
            return { policy, stem, exe };
        });
        delete process.env.NONA_CONSTRUCTOR_CAPACITY;
        save();
        const trials = mode === "production" ? repetitions : 1;
        for (const { scenario, order, policy, stem, exe, trial } of schedule(
            matrix,
            images,
            trials,
        )) {
            const id = [stem, scenario, order, trial].join("-");
            const rss = join(dir, id + ".rss-kib");
            const [command, ...argv] =
                mode !== "production"
                    ? [exe]
                    : target === "linux-x64"
                      ? ["/usr/bin/time", "-f", "%M", "-o", rss, exe]
                      : [
                            "python",
                            "-B",
                            resolve("bench/lib/windows-peak-rss.py"),
                            exe,
                            rss,
                        ];
            const run = spawnSync(command, argv, {
                cwd,
                windowsHide: true,
                encoding: "utf8",
                timeout: 300000,
                maxBuffer: 32 * 1024 * 1024,
                env: {
                    ...process.env,
                    CASE: scenario,
                    ORDER: order,
                    SCALE: scale,
                },
            });
            writeFileSync(join(dir, id + ".stdout"), run.stdout ?? "");
            writeFileSync(join(dir, id + ".stderr"), run.stderr ?? "");
            if (run.status !== 0 || run.error)
                throw new Error(
                    `${id}: ${run.error ?? run.status} ${run.stderr?.slice(0, 500)}`,
                );
            const lines = run.stdout.trim().split(/\r?\n/);
            const data = JSON.parse(lines.pop());
            const expected = expectedChecksum(scenario, order);
            if (
                !acorn &&
                (data.count !== size + tail || data.last !== size + tail - 1)
            )
                throw new Error(id + " lost cohort");
            if (data.check !== expected)
                throw new Error(`${id}: checksum ${data.check} != ${expected}`);
            const row = {
                scenario,
                order,
                mode,
                policy,
                trial,
                check: data.check,
            };
            if (census) {
                row.storage = accounting(lines.pop());
                if (!acorn && row.storage.delta.liveInstances !== data.count)
                    throw new Error(
                        id +
                            " unexpected live cohort: " +
                            JSON.stringify(row.storage),
                    );
            } else if (mode === "cache")
                row.cache = cacheCounters(run.stderr, acorn);
            else {
                const ms = acorn ? data.parse10 : data.ms;
                const units = acorn
                    ? Math.round(10 * Number(scale))
                    : data.count;
                if (!(ms > 0))
                    throw new Error(id + " insufficient timer resolution");
                row.ms = ms;
                row.unitsPerSecond = (units * 1000) / ms;
                row.peakRssBytes = Number(readFileSync(rss, "utf8")) * 1024;
                if (!(row.peakRssBytes > 0))
                    throw new Error(id + " missing RSS");
            }
            report.runs.push(row);
            if (mode !== "production") save();
        }
        save();
        console.log(name + "-" + mode + " complete");
    }
}
if (!args.includes("--acorn")) measure(false);
if (!args.includes("--synthetic")) measure(true);
if (paired) {
    const comparison = compare(report);
    const summary = markdown(report, comparison);
    writeFileSync(
        join(dir, "comparison.json"),
        JSON.stringify(comparison, null, 2) + "\n",
    );
    writeFileSync(join(dir, "comparison.md"), summary);
    if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    console.log(comparison.outcome);
}
