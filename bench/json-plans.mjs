// Narrow #732 comparison; full runs require one GitHub-hosted Linux x64 runner.
import { execFileSync, spawnSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cpus, release, totalmem } from "node:os";
import { sampleProcess, sha256 } from "./lib/json-memory.mjs";
import {
    cases,
    compare,
    comparisonBase,
    fixtureSource,
    policies,
    programSource,
    summarize,
    validateDiagnostics,
} from "./lib/json-plans.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2),
    smoke = args.includes("--smoke");
function option(name) {
    const i = args.indexOf(name);
    return i < 0 ? null : args[i + 1];
}
for (let i = 0; i < args.length; i++) {
    if (args[i] === "--smoke") continue;
    if (
        !["--out", "--before-root"].includes(args[i]) ||
        !args[i + 1] ||
        args[i + 1].startsWith("--")
    )
        throw new Error("Unknown/missing argument");
    i++;
}
if (!option("--out") || (!smoke && !option("--before-root")))
    throw new Error(
        "Usage: node bench/json-plans.mjs [--smoke] [--before-root work/before] --out work/UNIQUE",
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
    throw new Error(
        "Full measurements require GitHub-hosted Linux x64; use --smoke locally",
    );
function inside(value) {
    const path = resolve(root, value),
        rel = relative(root, path);
    if (rel.startsWith("..") || isAbsolute(rel))
        throw new Error("Path must stay inside checkout");
    return path;
}
const out = inside(option("--out"));
if (out === resolve(root) || existsSync(out))
    throw new Error("Output must be a fresh directory");
mkdirSync(out, { recursive: true });
const save = (name, value) =>
    writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");
const git = (cwd, ...argv) =>
    execFileSync("git", argv, { cwd, encoding: "utf8" }).trim();
process.on("uncaughtExceptionMonitor", (e) =>
    save("failure.json", { message: e.message, stack: e.stack }),
);
const cleanEnv = { ...process.env };
for (const key of [
    "NONA_MEMORY_DIAGNOSTICS",
    "NONA_JSON_BUFFER",
    "NONA_JSON_RESERVATION",
    "NONA_JSON_SEGMENT_BYTES",
    "NONA_JSON_PLAN_ADMISSION",
    "NONA_CACHE_DIR",
])
    delete cleanEnv[key];
const eventName = process.env.GITHUB_EVENT_NAME;
const startingCommit = comparisonBase(
    eventName,
    eventName === "pull_request"
        ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
        : undefined,
);
const variants = [];
if (option("--before-root")) {
    const before = inside(option("--before-root"));
    if (
        resolve(git(before, "rev-parse", "--show-toplevel")) !== before ||
        git(before, "rev-parse", "HEAD") !== startingCommit ||
        git(before, "diff", "HEAD")
    )
        throw new Error(
            "Baseline must be its own unchanged checkout at " + startingCommit,
        );
    variants.push({ name: "baseline", compiler: before });
}
for (const policy of policies)
    variants.push({ name: policy, policy, compiler: root });
const identity = {
    date: new Date().toISOString(),
    smoke,
    baseline: startingCommit,
    commit: git(root, "rev-parse", "HEAD"),
    tree: git(root, "rev-parse", "HEAD^{tree}"),
    status: git(root, "status", "--porcelain"),
    fixtureSha256: sha256(fixtureSource),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    release: release(),
    cpus: cpus(),
    totalmem: totalmem(),
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    image: process.env.ImageVersion,
    commands: process.argv,
    tooling: {},
};
for (const name of [
    "bench/json-plans.mjs",
    "bench/lib/json-plans.mjs",
    "bench/lib/json-memory.mjs",
])
    identity.tooling[name] = sha256(readFileSync(join(root, name)));
save("identity.json", identity);
writeFileSync(join(out, "source.patch"), git(root, "diff", "HEAD"));
writeFileSync(
    join(out, "protocol.md"),
    readFileSync(join(root, "bench/README.md")),
);
const selected = smoke
    ? [
          { name: "events", count: 12 },
          { name: "unique", count: 40 },
          { name: "unique", count: 400 },
      ]
    : cases;
const rounds = smoke ? 1 : 11,
    rows = [],
    checks = [],
    diagnostics = [];
const binaries = new Map();
function run(command, argv, cwd, env, prefix) {
    const result = spawnSync(command, argv, {
        cwd,
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 600000,
        maxBuffer: 16 * 1024 * 1024,
    });
    writeFileSync(prefix + ".stdout.txt", result.stdout ?? "");
    writeFileSync(prefix + ".stderr.txt", result.stderr ?? "");
    writeFileSync(
        prefix + ".status.json",
        JSON.stringify(
            {
                status: result.status,
                signal: result.signal,
                error: result.error?.message,
            },
            null,
            2,
        ),
    );
    if (result.error || result.status !== 0)
        throw result.error ?? new Error(result.stderr || "Child failed");
    return result.stdout;
}
// Six binaries per variant; every workload selects its fixture at runtime.
for (const variant of variants) {
    const fields = (
        await import(
            pathToFileURL(
                join(
                    variant.compiler,
                    "dist/src/runtime/memory-diagnostics.js",
                ),
            ).href
        )
    ).memoryDiagnosticFields;
    variant.fields = fields;
    for (const encoding of ["utf16", "utf8"])
        for (const mode of ["timing", "verify", "diagnostic"]) {
            const id = variant.name + "-" + encoding + "-" + mode,
                dir = join(out, id);
            mkdirSync(dir);
            const source = join(dir, "fixture.mjs"),
                binary = join(
                    dir,
                    "fixture" + (process.platform === "win32" ? ".exe" : ""),
                );
            writeFileSync(source, programSource({ encoding, mode, fields }));
            const env = {
                ...cleanEnv,
                NONA_MEMORY_DIAGNOSTICS: mode === "diagnostic" ? "1" : "0",
                NONA_CACHE_DIR: join(dir, "cache"),
            };
            if (variant.policy) env.NONA_JSON_PLAN_ADMISSION = variant.policy;
            run(
                process.execPath,
                [
                    join(variant.compiler, "dist/cli.js"),
                    "build",
                    source,
                    "--module",
                    "--target",
                    process.platform === "win32" ? "win32-x64" : "linux-x64",
                    "-o",
                    binary,
                ],
                variant.compiler,
                env,
                join(dir, "build"),
            );
            binaries.set(id, {
                binary,
                bytes: statSync(binary).size,
                sha256: sha256(readFileSync(binary)),
            });
        }
}
save("binaries.json", Object.fromEntries(binaries));
for (const encoding of ["utf16", "utf8"]) {
    const oracleSource = join(out, "node-" + encoding + ".mjs");
    writeFileSync(
        oracleSource,
        programSource({ encoding, mode: "verify", node: true }),
    );
    for (const fixture of selected) {
        const name =
                fixture.name +
                "-" +
                fixture.count +
                (fixture.width ? "-" + fixture.width : ""),
            base = join(out, encoding + "-" + name);
        mkdirSync(base);
        const env = {
            ...cleanEnv,
            JP_CASE: fixture.name,
            JP_COUNT: String(fixture.count),
            JP_WIDTH: String(fixture.width || 0),
            JP_ITERATIONS: smoke ? "1" : fixture.count >= 100000 ? "3" : "20",
        };
        const oracle = join(base, "node");
        mkdirSync(oracle);
        run(
            process.execPath,
            [oracleSource],
            oracle,
            env,
            join(oracle, "verify"),
        );
        const expected = readFileSync(join(oracle, "output.bin"));
        for (const variant of variants) {
            const dir = join(base, variant.name);
            mkdirSync(dir);
            const verified = binaries.get(
                variant.name + "-" + encoding + "-verify",
            );
            run(verified.binary, [], dir, env, join(dir, "verify"));
            const actual = readFileSync(join(dir, "output.bin"));
            checks.push({
                name,
                encoding,
                variant: variant.name,
                bytes: actual.length,
                sha256: sha256(actual),
                nodeSha256: sha256(expected),
                equal: actual.equals(expected),
            });
            save("verification.json", checks);
            if (!actual.equals(expected))
                throw new Error(
                    "Complete Node output mismatch: " +
                        encoding +
                        " " +
                        name +
                        " " +
                        variant.name,
                );
            const binary = binaries.get(
                variant.name + "-" + encoding + "-diagnostic",
            ).binary;
            const data = await sampleProcess(binary, [], {
                cwd: dir,
                env,
                evidencePath: join(dir, "diagnostic.raw.json"),
            });
            const metrics = JSON.parse(data.stdout.trim());
            if (
                variant.policy &&
                (metrics.counters.jsonPlanCurrent !== 0 ||
                    metrics.counters.jsonPlanRetainedCurrent !== 0 ||
                    metrics.counters.jsonPlanRetainedPeak > 65536)
            )
                throw new Error("Cache budget/cleanup failed");
            diagnostics.push({
                name,
                encoding,
                variant: variant.name,
                metrics,
                samples: data.samples,
            });
            save("diagnostics.json", diagnostics);
        }
        // Rotate adjacent before/after runs to avoid timing every baseline first.
        for (let round = 0; round < rounds; round++)
            for (let offset = 0; offset < variants.length; offset++) {
                const variant = variants[(round + offset) % variants.length],
                    dir = join(base, variant.name);
                const binary = binaries.get(
                    variant.name + "-" + encoding + "-timing",
                );
                const rss = join(dir, "rss-" + round + ".txt"),
                    linux = process.platform === "linux";
                const stdout = run(
                    linux ? "/usr/bin/time" : binary.binary,
                    linux ? ["-f", "%M", "-o", rss, binary.binary] : [],
                    dir,
                    env,
                    join(dir, "timing-" + round),
                );
                const metrics = JSON.parse(stdout.trim());
                rows.push({
                    name,
                    encoding,
                    variant: variant.name,
                    round,
                    ...metrics,
                    peakRss: linux
                        ? Number(readFileSync(rss, "utf8")) * 1024
                        : null,
                    binaryBytes: binary.bytes,
                });
                save("timing.json", rows);
            }
        console.log(encoding, name, "verified and measured");
    }
}
validateDiagnostics(diagnostics);
const summary = [];
for (const encoding of ["utf16", "utf8"])
    for (const fixture of selected) {
        const name =
            fixture.name +
            "-" +
            fixture.count +
            (fixture.width ? "-" + fixture.width : "");
        const matching = rows.filter(
            (r) => r.name === name && r.encoding === encoding,
        );
        for (const variant of variants) {
            const data = matching.filter((r) => r.variant === variant.name),
                reference = matching.filter(
                    (r) => r.variant === variants[0].name,
                );
            summary.push({
                name,
                encoding,
                variant: variant.name,
                timing: summarize(data.map((r) => r.perCallMs)),
                comparison: compare(
                    reference.map((r) => r.perCallMs),
                    data.map((r) => r.perCallMs),
                ),
                peakRss:
                    data[0].peakRss === null
                        ? null
                        : summarize(data.map((r) => r.peakRss)),
                binaryBytes: data[0].binaryBytes,
            });
        }
    }
save("summary.json", summary);
let report =
    "# Issue #732 admission experiment\n\n" +
    (smoke
        ? "SMOKE ONLY: not performance acceptance."
        : "Hosted raw comparison; investigate flagged regressions before selecting a policy.") +
    "\n\n";
report +=
    "Source: " +
    identity.commit +
    "; baseline: " +
    startingCommit +
    "; run: " +
    (identity.runId || "local") +
    "\n\n";
report +=
    "| Fixture | Encoding | Policy | Median ms | CV | Change vs reference | Investigate | Peak RSS bytes (median) | Binary bytes |\n|---|---|---|---:|---:|---:|---|---:|---:|\n";
for (const r of summary)
    report += `| ${r.name} | ${r.encoding} | ${r.variant} | ${r.timing.median.toFixed(4)} | ${r.timing.cv.toFixed(3)} | ${(r.comparison.change * 100).toFixed(1)}% | ${r.comparison.investigate} | ${r.peakRss?.median ?? "unavailable"} | ${r.binaryBytes} |\n`;
report +=
    "\n| Fixture | Encoding | Policy | Managed allocations | Native allocations | Plan builds / hits / misses | Key walks / quotes | Cache peak bytes (includes tracking) | Native cache peak bytes |\n|---|---|---|---:|---:|---|---|---:|---:|\n";
for (const r of diagnostics) {
    const c = r.metrics.counters;
    report += `| ${r.name} | ${r.encoding} | ${r.variant} | ${c.managedAllocations} | ${c.nativeAllocations} | ${c.jsonPlanBuilds ?? "n/a"} / ${c.jsonPlanHits ?? "n/a"} / ${c.jsonPlanMisses ?? "n/a"} | ${c.jsonPlanShapeWalks ?? "n/a"} / ${c.jsonPlanKeyQuotes ?? "n/a"} | ${c.jsonPlanRetainedPeak ?? "n/a"} | ${c.jsonPlanPeak ?? "n/a"} |\n`;
}
report +=
    "\nAllocation counts and retained-byte counters: diagnostics.json (separate binaries/processes). Raw timings: timing.json and timing-*.stdout.txt. Complete Node comparisons: verification.json and output.bin. RSS covers the whole process including fixture construction and warmup; it is not serialization-only. Diagnostic samples are lower bounds. No acceptance or default-policy decision is inferred automatically.\n";
writeFileSync(join(out, "report.md"), report);
