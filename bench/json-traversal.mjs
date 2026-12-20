// Sequential paired comparison for #735. Full measurements are hosted only.
import { execFileSync, spawnSync } from "node:child_process";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { cpus, release, totalmem } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { sha256 } from "./lib/json-memory.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const baseline = "4fdcedcce9a754920ad0d3e57cdf78fd38fe359e";
const { values: options } = parseArgs({
    options: {
        smoke: { type: "boolean" },
        before: { type: "string" },
        "before-archive": { type: "boolean" },
        out: { type: "string" },
    },
});
const smoke = options.smoke ?? false;
if (!options.out || (!smoke && !options.before))
    throw new Error(
        "Usage: node bench/json-traversal.mjs [--smoke] [--before work/json-before] --out work/UNIQUE",
    );
if (
    !smoke &&
    !(
        process.env.GITHUB_ACTIONS === "true" &&
        process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
        process.platform === "linux" &&
        process.arch === "x64"
    )
)
    throw new Error("Full comparison requires hosted Linux x64");
if (options["before-archive"] && (!smoke || !options.before))
    throw new Error(
        "Archive inputs are supported only for paired smoke checks",
    );
function inside(path) {
    const absolute = resolve(root, path);
    const rel = relative(root, absolute);
    if (!rel || rel.startsWith("..") || isAbsolute(rel))
        throw new Error("Expected path inside checkout");
    return absolute;
}
const out = inside(options.out);
if (existsSync(out)) throw new Error("Use a fresh output directory");
mkdirSync(out, { recursive: true });
const save = (name, data) =>
    writeFileSync(join(out, name), JSON.stringify(data, null, 2) + "\n");
const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const fixture = join(root, "bench/json-traversal-fixture.mjs");
const target = process.platform === "win32" ? "win32-x64" : "linux-x64";
const env = { ...process.env };
for (const key of Object.keys(env))
    if (key.startsWith("NONA_")) delete env[key];
const variants = [];
for (const [name, cwd] of [
    ["before", options.before && inside(options.before)],
    ["after", root],
]) {
    if (!cwd) continue;
    const archive = name === "before" && options["before-archive"];
    // A local smoke can use a git archive without creating another branch or
    // worktree. Verify the compiler/build inputs against the pinned Git blobs.
    if (archive) {
        const entries = git(
            root,
            "ls-tree",
            "-r",
            "-z",
            baseline,
            "src",
            "scripts",
            "tests",
            "package.json",
            "package-lock.json",
            "tsconfig.json",
        )
            .split("\0")
            .filter(Boolean);
        for (const entry of entries) {
            const [metadata, path] = entry.split("\t");
            const bytes = readFileSync(join(cwd, path));
            const actual = createHash("sha1")
                .update(`blob ${bytes.length}\0`)
                .update(bytes)
                .digest("hex");
            if (actual !== metadata.split(" ")[2])
                throw new Error("Baseline archive mismatch: " + path);
        }
    } else if (
        resolve(git(cwd, "rev-parse", "--show-toplevel")) !== resolve(cwd)
    ) {
        throw new Error("Expected separate compiler checkout: " + cwd);
    }
    const commit = archive ? baseline : git(cwd, "rev-parse", "HEAD");
    if (name === "before" && commit !== baseline)
        throw new Error("Wrong baseline commit: " + commit);
    const status = archive
        ? "verified archive inputs"
        : git(cwd, "status", "--porcelain");
    if (!smoke && status)
        throw new Error("Hosted measurement requires clean sources: " + status);
    const fields = (
        await import(
            pathToFileURL(join(cwd, "dist/src/runtime/memory-diagnostics.js"))
                .href
        )
    ).memoryDiagnosticFields;
    if (fields.length > 64)
        throw new Error("Diagnostic ABI exceeds fixture storage");
    variants.push({
        name,
        cwd,
        commit,
        status,
        fields,
        lockSha256: sha256(readFileSync(join(cwd, "package-lock.json"))),
    });
}
const identity = {
    date: new Date().toISOString(),
    smoke,
    baseline,
    target,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    release: release(),
    cpus: cpus(),
    totalmem: totalmem(),
    runner: process.env.RUNNER_NAME,
    runnerEnvironment: process.env.RUNNER_ENVIRONMENT,
    image: process.env.ImageVersion,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    fixtureSha256: sha256(readFileSync(fixture)),
    toolingSha256: sha256(readFileSync(fileURLToPath(import.meta.url))),
    variants,
    build: {
        diagnostics: [0, 1],
        buffer: "production defaults",
        gcStress: false,
        target,
        module: true,
    },
    timeoutMs: 30000,
    runs: smoke ? 1 : 10,
    warmups: smoke ? 1 : 2,
    ceiling: smoke ? 10000 : 65536,
};
save("identity.json", identity);
writeFileSync(join(out, "fixture.mjs"), readFileSync(fixture));
writeFileSync(
    join(out, "runner.mjs"),
    readFileSync(fileURLToPath(import.meta.url)),
);
writeFileSync(join(out, "source.patch"), git(root, "diff", "HEAD"));
const raw = [];
function persist(row) {
    raw.push(row);
    appendFileSync(join(out, "samples.jsonl"), JSON.stringify(row) + "\n");
    return row;
}
function invoke(program, args, cwd, extraEnv, timeout) {
    const start = performance.now();
    const r = spawnSync(program, args, {
        cwd,
        env: { ...env, ...extraEnv },
        encoding: "utf8",
        timeout,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
    });
    return {
        status: r.status,
        signal: r.signal,
        error: r.error?.message ?? null,
        errorCode: r.error?.code ?? null,
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? "",
        wallMs: performance.now() - start,
    };
}
for (const variant of variants) {
    for (const diagnostic of [false, true]) {
        const mode = diagnostic ? "diagnostic" : "production";
        const binary = join(
            out,
            `${variant.name}-${mode}${target === "win32-x64" ? ".exe" : ".bin"}`,
        );
        const args = [
            join(variant.cwd, "dist/cli.js"),
            "build",
            fixture,
            "--module",
            "--target",
            target,
            "-o",
            binary,
        ];
        const result = invoke(
            process.execPath,
            args,
            variant.cwd,
            {
                NONA_MEMORY_DIAGNOSTICS: diagnostic ? "1" : "0",
                NONA_CACHE_DIR: join(out, "cache", variant.name, mode),
            },
            300000,
        );
        save(`${variant.name}-${mode}-build.json`, {
            args,
            ...result,
            binarySha256:
                result.status === 0 ? sha256(readFileSync(binary)) : null,
        });
        if (result.status !== 0 || result.error)
            throw new Error("Build failed: " + result.stderr);
        variant[mode] = binary;
    }
}
function depthText(kind, depth) {
    let prefix = "",
        suffix = "";
    for (let i = depth - 1; i >= 0; i--) {
        const array =
            kind === "array" || (kind === "alternating" && i % 2 === 1);
        prefix += array ? "[" : '{"d":';
        suffix = (array ? "]" : "}") + suffix;
    }
    return prefix + "1" + suffix;
}
function measure(variant, mode, workload, run, expected) {
    const { kind, size, iterations } = workload;
    const extraEnv = {
        JSON_CASE: kind,
        JSON_SIZE: String(size),
        JSON_ITERATIONS: String(iterations),
    };
    const oracle = variant.name === "node";
    const measureRss = !oracle && process.platform === "linux";
    const rssFile = join(out, `rss-${raw.length}.txt`);
    const result = invoke(
        oracle
            ? process.execPath
            : measureRss
              ? "/usr/bin/time"
              : variant[mode],
        oracle
            ? [fixture]
            : measureRss
              ? [
                    "-f",
                    "%M",
                    "-o",
                    rssFile,
                    "/usr/bin/timeout",
                    "--kill-after=2s",
                    `${identity.timeoutMs / 1000}s`,
                    variant[mode],
                ]
              : [],
        out,
        extraEnv,
        measureRss ? identity.timeoutMs + 10000 : identity.timeoutMs,
    );
    // Preserve the whole output in a raw process record, including failed probes.
    const lines = result.stdout.replace(/\r\n/g, "\n").trimEnd().split("\n");
    const error = lines.find((line) => line.startsWith("error "));
    const timingIndex = lines.findIndex((line) => line.startsWith("timing "));
    const [elapsedMs, calls] =
        timingIndex < 0
            ? []
            : lines[timingIndex].slice(7).split(" ").map(Number);
    const output =
        timingIndex < 0 ? "" : lines.slice(timingIndex + 1).join("\n");
    const diagnosticLine = lines.find((line) => line.startsWith("diagnostic "));
    const words = diagnosticLine?.slice(11).split(",").map(Number);
    const counters =
        words &&
        Object.fromEntries(
            variant.fields.map((field, i) => [
                field,
                words[i * 2] + words[i * 2 + 1] * 4294967296,
            ]),
        );
    const expectedCalls = ["fallback", "generic"].includes(kind)
        ? iterations
        : 0;
    let classification;
    if (
        result.errorCode === "ETIMEDOUT" ||
        (measureRss && result.status === 124)
    )
        classification = "timeout";
    else if (result.error) classification = "process-error";
    else if (result.status !== 0 || result.signal) classification = "crash";
    else if (error)
        classification =
            error === "error RangeError" ? "RangeError" : "exception";
    else if (
        !Number.isFinite(elapsedMs) ||
        calls !== expectedCalls ||
        !output ||
        (expected !== undefined && output !== expected)
    )
        classification = "mismatch";
    else if (
        mode === "diagnostic" &&
        (!counters || counters.builderCurrent || counters.jsonStackCurrent)
    )
        classification = "diagnostic-mismatch";
    else classification = "success";
    const row = persist({
        variant: variant.name,
        mode,
        ...workload,
        run,
        classification,
        ...result,
        elapsedMs,
        calls,
        outputSha256: sha256(output),
        outputUnits: output.length,
        peakRssBytes:
            measureRss && existsSync(rssFile)
                ? Number(
                      readFileSync(rssFile, "utf8").trim().split("\n").at(-1),
                  ) * 1024
                : null,
        counters,
        // Overflow blocks are retained until disposal. In these one-call fixtures
        // (no reentrant stringify), total allocated blocks equal peak capacity.
        traversalOverflowPeakBytes:
            counters?.jsonStackGrowths === undefined
                ? null
                : counters.jsonStackGrowths * 16384,
    });
    return { row, output };
}
const workloads = [
    { kind: "shallow", size: 1, iterations: smoke ? 5 : 2000 },
    { kind: "wide", size: smoke ? 32 : 20000, iterations: smoke ? 2 : 10 },
    { kind: "array", size: smoke ? 10 : 1000, iterations: smoke ? 2 : 20 },
    { kind: "mixed", size: smoke ? 4 : 1000, iterations: smoke ? 2 : 10 },
    { kind: "fallback", size: smoke ? 5 : 100, iterations: smoke ? 2 : 100 },
    { kind: "generic", size: smoke ? 5 : 30, iterations: smoke ? 2 : 100 },
];
const med = (values) => {
    const sorted = values.slice().sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
const summary = { workloads: [], depths: [] };
for (const workload of workloads) {
    const oracle = measure({ name: "node" }, "production", workload, "oracle");
    if (oracle.row.classification !== "success")
        throw new Error("Oracle failed: " + workload.kind);
    const rows = [];
    for (let run = -identity.warmups; run < identity.runs; run++) {
        // Alternate order across rounds to reduce time-of-run bias.
        for (const variant of run % 2 === 0
            ? variants
            : variants.slice().reverse()) {
            const sample = measure(
                variant,
                "production",
                workload,
                run,
                oracle.output,
            ).row;
            if (sample.classification !== "success")
                throw new Error(
                    "Workload failed: " +
                        JSON.stringify({
                            variant: variant.name,
                            workload,
                            run,
                            classification: sample.classification,
                        }),
                );
            if (run >= 0) rows.push(sample);
        }
    }
    for (const variant of variants) {
        const diagnostic = measure(
            variant,
            "diagnostic",
            { ...workload, iterations: 1 },
            "storage",
            oracle.output,
        ).row;
        if (diagnostic.classification !== "success")
            throw new Error("Diagnostic failed: " + workload.kind);
        const samples = rows.filter((row) => row.variant === variant.name);
        summary.workloads.push({
            variant: variant.name,
            ...workload,
            medianMs: med(samples.map((row) => row.elapsedMs)),
            medianPeakRssBytes:
                process.platform === "linux"
                    ? med(samples.map((row) => row.peakRssBytes))
                    : null,
            traversalOverflowPeakBytes: diagnostic.traversalOverflowPeakBytes,
            counters: diagnostic.counters,
        });
    }
    save("summary.json", summary);
}
for (const variant of variants) {
    for (const kind of ["array", "object", "alternating"]) {
        const probes = new Map();
        function probe(size) {
            if (!probes.has(size)) {
                const result = measure(
                    variant,
                    "production",
                    { kind, size, iterations: 1 },
                    "depth",
                    depthText(kind, size),
                ).row.classification;
                probes.set(size, result);
                if (
                    !["success", "RangeError", "crash", "timeout"].includes(
                        result,
                    )
                )
                    throw new Error(
                        `Unexpected depth result: ${variant.name} ${kind} ${size} ${result}`,
                    );
            }
            return probes.get(size) === "success";
        }
        // Run fixed checkpoints even if one fails, then bracket the first
        // observed failure with exponential steps and refine that boundary.
        for (const size of [10, 100, 1000, 10000]) probe(size);
        let low = 0,
            high = 1;
        while (probe(high)) {
            low = high;
            if (high === identity.ceiling) break;
            high = Math.min(high * 2, identity.ceiling);
        }
        while (high - low > 1) {
            const mid = Math.floor((high + low) / 2);
            if (probe(mid)) low = mid;
            else high = mid;
        }
        const lowerBound = low === identity.ceiling;
        summary.depths.push({
            variant: variant.name,
            kind,
            maximumSuccessful: low,
            lowerBound,
            firstFailureDepth: lowerBound ? null : high,
            firstFailure: lowerBound ? null : probes.get(high),
            probes: Object.fromEntries(probes),
        });
        if (low > 0) {
            const diagnostic = measure(
                variant,
                "diagnostic",
                { kind, size: low, iterations: 1 },
                "depth-storage",
                depthText(kind, low),
            ).row;
            summary.depths.at(-1).storage = {
                classification: diagnostic.classification,
                counters: diagnostic.counters,
                traversalOverflowPeakBytes:
                    diagnostic.traversalOverflowPeakBytes,
            };
        }
        save("summary.json", summary);
    }
}
summary.comparisons = workloads.flatMap(({ kind }) => {
    const before = summary.workloads.find(
        (row) => row.kind === kind && row.variant === "before",
    );
    const after = summary.workloads.find(
        (row) => row.kind === kind && row.variant === "after",
    );
    return before
        ? [
              {
                  kind,
                  speedup:
                      after.medianMs > 0
                          ? before.medianMs / after.medianMs
                          : null,
                  peakRssDeltaBytes:
                      before.medianPeakRssBytes === null
                          ? null
                          : after.medianPeakRssBytes -
                            before.medianPeakRssBytes,
              },
          ]
        : [];
});
save("summary.json", summary);
if (
    summary.depths.some(
        (row) =>
            row.variant === "after" &&
            (row.probes[10000] !== "success" ||
                row.storage?.classification !== "success"),
    )
)
    throw new Error("Iterative depth/storage regression");
console.log(JSON.stringify(summary, null, 2));
