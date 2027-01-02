// Explicitly opt-in. Large runs are restricted to GitHub-hosted Linux x64.
import { spawnSync, execFileSync } from "node:child_process";
import {
    readFileSync,
    writeFileSync,
    mkdirSync,
    existsSync,
    realpathSync,
    statSync,
} from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cpus, totalmem, release } from "node:os";
import {
    compilerDiagnosticSource,
    sampleProcess,
    sha256,
} from "./lib/json-memory.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const layouts = args.includes("--parse-layouts");
const destination = args.indexOf("--out");
const compilerAt = args.indexOf("--compiler-root");
const baseAt = args.indexOf("--layout-base");
const baseSha = baseAt < 0 ? null : args[baseAt + 1];
if (
    baseAt >= 0 &&
    (!layouts ||
        compilerAt >= 0 ||
        args.lastIndexOf("--layout-base") !== baseAt ||
        !/^[0-9a-f]{40}$/.test(baseSha))
)
    throw new Error(
        "--layout-base requires --parse-layouts, a full base SHA and the candidate compiler",
    );
const compilerRoot =
    compilerAt < 0 ? root : resolve(root, args[compilerAt + 1] ?? "");
const compilerRelative = relative(root, compilerRoot);
if (
    compilerRelative.startsWith("..") ||
    isAbsolute(compilerRelative) ||
    (compilerAt >= 0 && !args[compilerAt + 1])
)
    throw new Error("Compiler must be inside this checkout");
if (destination < 0 || !args[destination + 1])
    throw new Error(
        "Usage: node bench/json-memory.mjs [--smoke] [--parse-layouts [--layout-base SHA]] [--compiler-root work/before] --out work/json-memory-UNIQUE",
    );
if (
    args.some(
        (arg, i) =>
            ![
                "--smoke",
                "--out",
                "--compiler-root",
                "--parse-layouts",
                "--layout-base",
            ].includes(arg) &&
            i !== destination + 1 &&
            !(baseAt >= 0 && i === baseAt + 1) &&
            !(compilerAt >= 0 && i === compilerAt + 1),
    )
)
    throw new Error("Unknown argument");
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
        "Full measurements require a GitHub-hosted Linux x64 runner; use --smoke locally",
    );
const out = resolve(root, args[destination + 1]);
const rel = relative(root, out);
if (!rel || rel.startsWith("..") || isAbsolute(rel) || existsSync(out))
    throw new Error("Output must be a fresh directory inside this checkout");
mkdirSync(out, { recursive: true });
const source = layouts
    ? null
    : readFileSync(join(root, "bench/real/json-big.mjs"), "utf8");
const fixtureHash = layouts ? undefined : sha256(source);
const scale = smoke ? "0.0001" : "1";
const runs = smoke ? 1 : 10;
const save = (name, value) =>
    writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");
process.on("uncaughtExceptionMonitor", (error) =>
    save("failure.json", {
        at: new Date().toISOString(),
        message: error.message,
        stack: error.stack,
    }),
);
function git(...args) {
    return execFileSync("git", args, {
        cwd: compilerRoot,
        encoding: "utf8",
    }).trim();
}
if (resolve(git("rev-parse", "--show-toplevel")) !== resolve(compilerRoot))
    throw new Error(
        "Compiler root must be its own Git checkout, not an unversioned copy",
    );
const compilerCommit = git("rev-parse", "HEAD");
const {
    memoryDiagnosticFields: compilerFields,
    jsonParseDiagnosticFields: compilerParserFields,
} = await import(
    pathToFileURL(join(compilerRoot, "dist/src/runtime/memory-diagnostics.js"))
        .href
);
const makeDiagnosticSource = compilerDiagnosticSource(
    source,
    compilerFields,
    compilerCommit,
);
if (layouts) {
    const { jsonParseDiagnosticFields } = await import(
        "../dist/src/runtime/memory-diagnostics.js"
    );
    if (
        JSON.stringify(compilerParserFields) !==
        JSON.stringify(jsonParseDiagnosticFields)
    )
        throw new Error(
            "Compiler parser diagnostic field ABI differs from the measurement tooling",
        );
}
const compilerFixtureHash = layouts
    ? undefined
    : sha256(readFileSync(join(compilerRoot, "bench/real/json-big.mjs")));
if (compilerFixtureHash !== fixtureHash)
    throw new Error("Compiler revision's fixture differs");
const productionEnv = { ...process.env };
for (const key of [
    "NONA_MEMORY_DIAGNOSTICS",
    "NONA_JSON_BUFFER",
    "NONA_JSON_RESERVATION",
    "NONA_JSON_SEGMENT_BYTES",
])
    delete productionEnv[key];
function version(cmd) {
    const result = spawnSync(cmd, ["--version"], {
        encoding: "utf8",
        windowsHide: true,
    });
    return result.status === 0 ? result.stdout.trim() : null;
}
const runtimeVersions = {
    node: process.version,
    bun: version("bun"),
    deno: version("deno"),
};
const runtimes = [
    "node",
    "nona",
    ...["bun", "deno"].filter((name) => runtimeVersions[name]),
];
save("identity.json", {
    date: new Date().toISOString(),
    smoke,
    ...(layouts ? { benchmark: "json-parse-layouts" } : { scale }),
    runs,
    commit: compilerCommit,
    sourceTree: git("rev-parse", "HEAD^{tree}"),
    status: git("status", "--porcelain"),
    fixtureSha256: fixtureHash,
    compilerFixtureHash,
    memoryDiagnosticFields: compilerFields,
    tooling: Object.fromEntries(
        [
            "bench/json-memory.mjs",
            "bench/lib/json-memory.mjs",
            ...(layouts ? ["bench/lib/json-parse-layouts.mjs"] : []),
        ].map((name) => [name, sha256(readFileSync(join(root, name)))]),
    ),
    sources: Object.fromEntries(
        [
            "bench/json-memory.mjs",
            "bench/lib/json-memory.mjs",
            "src/runtime/memory-diagnostics.ts",
            "src/runtime/memory.ts",
            "src/runtime/gc.ts",
            "src/runtime/gc-mark.ts",
            "src/runtime/string-builder.ts",
            "src/runtime/abi.ts",
            "src/runtime/json.ts",
            "src/runtime/json-builder.ts",
            "src/runtime/json-stringify.ts",
            "src/runtime/json-parser.ts",
            "src/runtime/exceptions.ts",
            "src/backend/x64/codegen.ts",
            "src/runtime/process-memory.ts",
            "src/lib/modules/fs-common.js",
            "package-lock.json",
        ].map((name) => [
            name,
            existsSync(join(compilerRoot, name))
                ? sha256(readFileSync(join(compilerRoot, name)))
                : null,
        ]),
    ),
    machine: {
        platform: process.platform,
        arch: process.arch,
        release: release(),
        cpus: cpus(),
        totalmem: totalmem(),
        runner: process.env.RUNNER_NAME,
        environment: process.env.RUNNER_ENVIRONMENT,
        imageOS: process.env.ImageOS,
        imageVersion: process.env.ImageVersion,
        runId: process.env.GITHUB_RUN_ID,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    },
    runtimeVersions,
    nonaVersion: JSON.parse(readFileSync(join(compilerRoot, "package.json")))
        .version,
});
writeFileSync(join(out, "source.patch"), git("diff", "HEAD"));
writeFileSync(
    join(out, "protocol.md"),
    readFileSync(join(root, "bench/README.md")),
);
const extension = process.platform === "win32" ? ".exe" : "";
function build(input, binary, diagnostic, compiler = compilerRoot) {
    const result = spawnSync(
        process.execPath,
        [
            join(compiler, "dist/cli.js"),
            "build",
            input,
            "--module",
            "--target",
            process.platform === "win32" ? "win32-x64" : "linux-x64",
            "-o",
            binary,
        ],
        {
            cwd: compiler,
            env: {
                ...productionEnv,
                NONA_MEMORY_DIAGNOSTICS: diagnostic ? "1" : "0",
                // The pinned baseline predates mode-aware runtime cache keys.
                NONA_CACHE_DIR: join(
                    out,
                    "cache",
                    compiler !== compilerRoot
                        ? "base"
                        : diagnostic
                          ? "diagnostic"
                          : "production",
                ),
            },
            encoding: "utf8",
            windowsHide: true,
            timeout: 300000,
        },
    );
    writeFileSync(
        binary + ".build.txt",
        (result.stdout ?? "") + (result.stderr ?? ""),
    );
    save(relative(out, binary) + ".build-status.json", {
        status: result.status,
        signal: result.signal,
        error: result.error?.message ?? null,
    });
    if (result.error || result.status !== 0)
        throw result.error ?? new Error("Build failed: " + result.stderr);
}
function command(runtime, input, binary) {
    if (runtime === "nona") return [binary, []];
    return [
        runtime === "node" ? process.execPath : runtime,
        runtime === "deno" ? ["run", "-A", input] : [input],
    ];
}
function metrics(stdout) {
    const row = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
    if (!Number.isFinite(row.check) || !Number.isFinite(row.bytes))
        throw new Error("Missing workload checksum");
    return row;
}
if (layouts) {
    const { measureLayouts } = await import("./lib/json-parse-layouts.mjs");
    let layoutBase;
    if (baseSha) {
        // The PR base need not expose the diagnostic ABI. It compiles
        // exactly the same uninstrumented program as the candidate.
        const baseRoot = realpathSync(join(root, "work/layout-base"));
        const baseGit = (...args) => git("-C", baseRoot, ...args);
        const candidate = git("rev-parse", "HEAD");
        if (
            relative(realpathSync(root), baseRoot) !==
                join("work", "layout-base") ||
            realpathSync(baseGit("rev-parse", "--show-toplevel")) !==
                baseRoot ||
            baseGit("rev-parse", "HEAD") !== baseSha ||
            candidate === baseSha ||
            baseGit("status", "--porcelain") ||
            (!smoke && git("status", "--porcelain"))
        )
            throw new Error(
                "Expected clean, distinct candidate and exact PR base checkouts",
            );
        layoutBase = {
            commit: baseSha,
            candidate,
            build: (input, binary) => build(input, binary, false, baseRoot),
        };
    }
    measureLayouts({
        out,
        smoke,
        runs,
        save,
        build,
        layoutBase,
        productionEnv,
        memoryDiagnosticFields: compilerFields,
        jsonParseDiagnosticFields: compilerParserFields,
    });
    process.exit(0);
}
let expected;
const baseline = [];
const summaries = {};
// Fresh processes, no warm-up. Production is measured before instrumented code.
const production = join(out, "json-big" + extension);
build(join(root, "bench/real/json-big.mjs"), production, false);
save("production-binary.json", {
    sha256: sha256(readFileSync(production)),
    bytes: statSync(production).size,
});
for (const runtime of runtimes) {
    for (let i = 0; i < runs; i++) {
        const cwd = join(out, `baseline-${runtime}-${i}`, "cwd");
        mkdirSync(cwd, { recursive: true });
        const [cmd, argv] = command(
            runtime,
            join(root, "bench/real/json-big.mjs"),
            production,
        );
        const rssFile = join(cwd, "peak-rss-kib.txt");
        const start = performance.now();
        const result = spawnSync(
            process.platform === "linux" ? "/usr/bin/time" : cmd,
            process.platform === "linux"
                ? ["-f", "%M", "-o", rssFile, cmd, ...argv]
                : argv,
            {
                cwd,
                env: { ...productionEnv, SCALE: scale },
                encoding: "utf8",
                windowsHide: true,
                timeout: 600000,
            },
        );
        const wallMs = performance.now() - start;
        writeFileSync(join(cwd, "stdout.txt"), result.stdout ?? "");
        writeFileSync(join(cwd, "stderr.txt"), result.stderr ?? "");
        writeFileSync(
            join(cwd, "status.json"),
            JSON.stringify({
                status: result.status,
                signal: result.signal,
                error: result.error?.message ?? null,
            }),
        );
        if (result.error || result.status !== 0)
            throw result.error ?? new Error(result.stderr);
        const data = metrics(result.stdout);
        const hash = sha256(readFileSync(join(cwd, "../build/json-big.json")));
        const identity = JSON.stringify({
            check: data.check,
            bytes: data.bytes,
            hash,
        });
        expected ??= identity;
        if (identity !== expected)
            throw new Error("Baseline checksum/hash mismatch: " + runtime);
        baseline.push({
            runtime,
            run: i,
            wallMs,
            peakRss:
                process.platform === "linux"
                    ? Number(readFileSync(rssFile, "utf8")) * 1024
                    : null,
            data,
            hash,
            fileBytes: statSync(join(cwd, "../build/json-big.json")).size,
        });
        save("baseline.json", baseline);
    }
    const peaks = baseline
        .filter((row) => row.runtime === runtime)
        .map((row) => row.peakRss)
        .filter((value) => value !== null)
        .sort((a, b) => a - b);
    summaries[runtime] = {
        runs,
        medianPeakRss: peaks.length
            ? (peaks[Math.floor((peaks.length - 1) / 2)] +
                  peaks[Math.floor(peaks.length / 2)]) /
              2
            : null,
    };
}
save("baseline-summary.json", summaries);
const diagnostics = [];
for (const mode of ["events", "census", "collect", "verify"]) {
    const input = join(out, `json-big-${mode}.mjs`);
    writeFileSync(input, makeDiagnosticSource(mode));
    const binary = input + extension + ".bin";
    build(input, binary, true);
    // Node verifies marker-derived output hashes; native accounts storage.
    for (const [runtime, run] of (mode === "verify"
        ? ["node", "nona"]
        : ["nona"]
    ).flatMap((runtime) =>
        Array.from({ length: mode === "events" ? runs : 1 }, (_, run) => [
            runtime,
            run,
        ]),
    )) {
        const name = `${mode}-${runtime}${run ? "-" + run : ""}`;
        const cwd = join(out, name, "cwd");
        mkdirSync(cwd, { recursive: true });
        const [cmd, argv] = command(runtime, input, binary);
        const result = await sampleProcess(cmd, argv, {
            cwd,
            env: { SCALE: scale },
            evidencePath: join(out, `${name}.raw.json`),
        });
        const data = metrics(result.stdout);
        const hash = sha256(readFileSync(join(cwd, "../build/json-big.json")));
        if (
            JSON.stringify({ check: data.check, bytes: data.bytes, hash }) !==
            expected
        )
            throw new Error("Diagnostic checksum/hash mismatch");
        if (result.markers.length !== 12)
            throw new Error("Missing phase markers");
        const phases = result.markers
            .filter((marker) => marker.event === "end")
            .map((marker) => {
                const start = result.markers.find(
                    (item) =>
                        item.event === "begin" && item.phase === marker.phase,
                );
                const samples = result.samples.filter(
                    (sample) => sample.at >= start.at && sample.at <= marker.at,
                );
                return {
                    ...marker,
                    sampledPeakRss: samples.length
                        ? Math.max(...samples.map((sample) => sample.rss))
                        : null,
                    sampleCount: samples.length,
                };
            });
        diagnostics.push({ mode, runtime, run, phases, data, hash });
        save(`${name}.json`, result);
        save("diagnostics.json", diagnostics);
    }
}
const hashes = diagnostics
    .filter((row) => row.mode === "verify")
    .map((row) => row.phases.map((phase) => phase.outputHash));
if (JSON.stringify(hashes[0]) !== JSON.stringify(hashes[1]))
    throw new Error("Generated/parsed/serialized output hash mismatch");
if (hashes.some((values) => new Set(values.slice(0, 5)).size !== 1))
    throw new Error("Parsed/generated values differ from serialized input");
// Compare every serialized byte of every generated/parsed value, in verification
// processes only. FNV alone is not a full-value equality check.
const verification = [];
for (const phase of [
    "generate",
    "stringify",
    "write",
    "read",
    "parse",
    "pretty",
]) {
    const contents = ["node", "nona"].map((runtime) =>
        readFileSync(
            join(out, `verify-${runtime}`, "cwd", `verify-${phase}.json`),
        ),
    );
    if (!contents[0].equals(contents[1]))
        throw new Error("Full output differs from Node: " + phase);
    const compact = readFileSync(
        join(out, "verify-node/cwd/verify-stringify.json"),
    );
    if (phase !== "pretty" && !contents[0].equals(compact))
        throw new Error("Full generated/parsed values differ: " + phase);
    verification.push({
        phase,
        bytes: contents[0].length,
        sha256: sha256(contents[0]),
    });
}
save("verification.json", verification);

// Two distinct smaller workloads, built with the same production compiler.
// Their Node oracle processes run outside the native timing processes.
const smallDocument = `
const value={id:1,name:'small é中😀',escaped:'"\\\\\\n',values:[-0,1e-300,1e30,null,true],nested:{ok:true}};
const count=${smoke ? 10 : 50000};
let text='',back,t=performance.now();
for(let i=0;i<count;i++)text=JSON.stringify(value);
const stringify=performance.now()-t;t=performance.now();
for(let i=0;i<count;i++)back=JSON.parse(text);
const parse=performance.now()-t;
if(JSON.stringify(back)!==text)throw new Error('small document mismatch');
console.log(JSON.stringify({stringify,parse,bytes:text.length,check:count,compact:text}));
`;
const small = [];
for (const [name, source, scale] of [
    [
        "11_json",
        readFileSync(join(root, "bench/11_json.mjs"), "utf8"),
        smoke ? "0.0001" : "0.1",
    ],
    ["small-document", smallDocument, "1"],
]) {
    const input = join(out, name + ".mjs"),
        binary = input + extension + ".bin";
    writeFileSync(input, source);
    build(input, binary, false);
    let identity;
    for (const runtime of ["node", "nona"])
        for (let run = 0; run < runs; run++) {
            const [cmd, argv] = command(runtime, input, binary);
            const result = spawnSync(cmd, argv, {
                cwd: out,
                env: { ...productionEnv, SCALE: scale },
                encoding: "utf8",
                windowsHide: true,
                timeout: 600000,
            });
            writeFileSync(
                join(out, `${name}-${runtime}-${run}.stdout.txt`),
                result.stdout ?? "",
            );
            writeFileSync(
                join(out, `${name}-${runtime}-${run}.stderr.txt`),
                result.stderr ?? "",
            );
            save(`${name}-${runtime}-${run}.status.json`, {
                status: result.status,
                signal: result.signal,
                error: result.error?.message ?? null,
            });
            if (result.error || result.status !== 0)
                throw result.error ?? new Error("Small workload failed");
            const data = metrics(result.stdout);
            const actual = JSON.stringify(
                Object.fromEntries(
                    Object.entries(data).filter(
                        ([key]) => !["stringify", "parse"].includes(key),
                    ),
                ),
            );
            identity ??= actual;
            if (identity !== actual)
                throw new Error("Small workload oracle mismatch");
            small.push({
                workload: name,
                sourceSha256: sha256(source),
                scale,
                runtime,
                run,
                data,
            });
            save("small.json", small);
        }
}
if (sha256(readFileSync(join(root, "bench/real/json-big.mjs"))) !== fixtureHash)
    throw new Error("Fixture changed during measurement");
const events = diagnostics.find((row) => row.mode === "events").phases;
const dominant = [...events].sort(
    (a, b) => b.before.accountedPeak - a.before.accountedPeak,
)[0];
save("attribution.json", {
    status: smoke
        ? "smoke-only; no scale-1 attribution"
        : "diagnostic accounting; RSS is independently sampled in the same process",
    largestAccountedPhase: dominant.phase,
    peak: dominant.before,
    graphLowerBounds: diagnostics
        .find((row) => row.mode === "census")
        .phases.map((phase) => ({
            phase: phase.phase,
            managedRounded: phase.census.graphManaged,
            nativeOwned: phase.census.graphNative,
            stringsSubset: phase.census.graphStrings,
        })),
    constraints: [
        "Never sum graph measurements from different markers or passes; generated data can die after stringify.",
        "At each marker graphManaged + graphNative is a storage lower bound for that root; strings are a subset.",
        "managedAccounted and nativeRequested are disjoint; mapped and builder/final counters overlap their owners.",
        "Forced-collection results are perturbation evidence, not production peaks or throughput.",
        "Inspect raw same-process RSS samples, allocation peaks, retained strings and collector evidence before choosing a bottleneck.",
    ],
});
console.log(JSON.stringify({ out, smoke, summaries, checksumsVerified: true }));
