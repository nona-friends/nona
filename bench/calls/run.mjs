import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    appendFileSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { resolve, relative, dirname } from "node:path";
import { cases, sourceFor } from "./matrix.mjs";
import { measurementPlan } from "./measurement-plan.mjs";
import { textSize } from "./image-size.mjs";
import {
    measure,
    machine,
    versions,
    root as driverRoot,
    target,
    exe,
} from "../lib/measure.mjs";
import { summarize, lastJson } from "../lib/stats.mjs";

const args = process.argv.slice(2);
const option = (key, fallback) => {
    const at = args.indexOf(key);
    if (at < 0) return fallback;
    if (!args[at + 1] || args[at + 1].startsWith("--"))
        throw new Error(`missing ${key}`);
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
};
const flag = (key) => {
    const at = args.indexOf(key);
    if (at < 0) return false;
    args.splice(at, 1);
    return true;
};
const smoke = flag("--smoke"),
    nodeOnly = flag("--node-only");
const out = resolve(option("--out", "work/calls"));
const before = option("--before", "");
const beforeOut = option("--before-out", "");
if (Boolean(before) !== Boolean(beforeOut))
    throw new Error("--before and --before-out must be supplied together");
const paired = Boolean(before);
if (paired && resolve(before) === driverRoot)
    throw new Error("--before must name a separate checkout");
const runs = Number(option("--runs", smoke ? "1" : "10"));
const builds = Number(option("--builds", smoke ? "1" : "5"));
const iterations = Number(option("--iterations", smoke ? "30" : "1000000"));
const scale = option("--scale", smoke ? "0.00003" : "0.1");
const only = option("--only", "").split(",").filter(Boolean);
if (
    args.length ||
    [runs, builds, iterations].some((n) => !Number.isSafeInteger(n) || n < 1) ||
    !(Number(scale) > 0)
)
    throw new Error("invalid options; see bench/README.md");
const workloads = [
    ...cases,
    ...["14_calls", "15_classes"].map((id) => ({ id, acceptance: true })),
].filter((entry) => !only.length || only.includes(entry.id));
if (only.some((id) => !workloads.some((entry) => entry.id === id)))
    throw new Error("unknown case in --only");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const host = machine(),
    tools = versions();
// The current checkout supplies the timing harness for both compilers.
const driver = {
    sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: driverRoot,
        encoding: "utf8",
    }).trim(),
    checksums: Object.fromEntries(
        [
            "bench/calls/run.mjs",
            "bench/calls/measurement-plan.mjs",
            "bench/calls/matrix.mjs",
            "bench/calls/image-size.mjs",
            "bench/lib/measure.mjs",
            "bench/lib/stats.mjs",
        ].map((file) => [file, hash(readFileSync(resolve(driverRoot, file)))]),
    ),
};
function session(root, out, revision) {
    // Refuse reused directories: a stale cache would make the preseed build unclear.
    mkdirSync(dirname(out), { recursive: true });
    mkdirSync(out);

    const git = (...args) =>
        execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    const json = (name, value) =>
        writeFileSync(
            resolve(out, name),
            JSON.stringify(value, null, 2) + "\n",
        );
    const sourceFiles = git(
        "ls-files",
        "src",
        "package-lock.json",
        "bench/lib",
        "bench/14_calls.js",
        "bench/15_classes.js",
    ).split("\n");
    json("environment.json", {
        date: new Date().toISOString(),
        machine: host,
        versions: {
            ...tools,
            node: process.version,
            nona: JSON.parse(
                readFileSync(resolve(root, "package.json"), "utf8"),
            ).version,
            commit: git("rev-parse", "--short", "HEAD"),
        },
        revision,
        driver,
        sourceCommit: git("rev-parse", "HEAD"),
        status: git("status", "--porcelain"),
        sourceChecksums: Object.fromEntries(
            sourceFiles.map((file) => [
                file,
                hash(readFileSync(resolve(root, file))),
            ]),
        ),
        toolChecksums: {
            ...driver.checksums,
            "dist/cli.js": hash(readFileSync(resolve(root, "dist/cli.js"))),
            "dist/src/compiler.js": hash(
                readFileSync(resolve(root, "dist/src/compiler.js")),
            ),
        },
        compiler: {
            options: ["--target", target],
            inlining: true,
            callStats: false,
            coverage: false,
            gcStress: false,
        },
        protocol: {
            smoke,
            runs,
            builds,
            iterations,
            acceptanceScale: scale,
            order: "Node/Nona alternating by sample; first pair discarded",
            ...(paired
                ? {
                      revisionOrder:
                          "Adjacent baseline/candidate then candidate/baseline pairs per case, including warm-ups and builds",
                  }
                : {}),
            compileCache:
                "fresh Node process per build; disabled cache and per-case preseeded disk cache measured separately; OS file cache uncontrolled",
        },
        hosted: process.env.GITHUB_ACTIONS === "true",
        run: process.env.GITHUB_RUN_ID ?? null,
    });
    writeFileSync(
        resolve(out, "source.diff"),
        execFileSync(
            "git",
            [
                "diff",
                "HEAD",
                "--",
                "src",
                "bench",
                ".github/workflows/call-benchmark.yml",
            ],
            { cwd: root },
        ),
    );
    const samplesFile = resolve(out, "samples.jsonl");
    writeFileSync(samplesFile, "");
    const record = (value) =>
        appendFileSync(samplesFile, JSON.stringify(value) + "\n");
    return { root, out, revision, json, record, report: [] };
}
const sessions = paired
    ? [
          session(resolve(before), resolve(beforeOut), "baseline"),
          session(driverRoot, out, "candidate"),
      ]
    : [session(driverRoot, out, "standalone")];
const cleanEnv = {
    NONA_NO_INLINE: "",
    NONA_ELF_MAP: "",
    NONA_FN_NAMES: "",
    CALL_TARGET: "",
    NODE_OPTIONS: "",
    SCALE: scale,
};
function prepare({ root, out }, entry) {
    const dir = resolve(out, entry.id);
    mkdirSync(dir, { recursive: true });
    const script = entry.acceptance
        ? resolve(root, "bench", entry.id + ".js")
        : resolve(dir, "input.js");
    const source = entry.acceptance
        ? readFileSync(script)
        : sourceFor(entry, iterations);
    writeFileSync(
        resolve(dir, entry.acceptance ? "acceptance-input.js" : "input.js"),
        source,
    );
    const binary = resolve(dir, "program" + exe);
    const buildArgs = [
        resolve(root, "dist/cli.js"),
        "build",
        script,
        "-o",
        binary,
        "--target",
        target,
    ];
    const compilation = { disabled: [], warm: [] };

    return {
        dir,
        script,
        sourceSha256: hash(source),
        binary,
        buildArgs,
        compilation,
        timings: { node: [], nona: [] },
        oracle: undefined,
    };
}
function execute(entry, { root, record }, job, sample) {
    const { dir, script, binary, buildArgs, compilation, timings } = job;
    if (sample.kind === "compile") {
        const mode = sample.cache;
        const result = measure(process.execPath, buildArgs, {
            cwd: root,
            timeout: 120000,
            env: {
                ...cleanEnv,
                NONA_CACHE: mode === "disabled" ? "0" : "1",
                NONA_CACHE_DIR: resolve(dir, "cache"),
            },
        });
        record({
            case: entry.id,
            ...sample,
            command: [process.execPath, ...buildArgs],
            ...result,
        });
        if (result.rc !== 0)
            throw new Error(`${entry.id} compile failed: ${result.stderr}`);

        if (!sample.warmup) compilation[mode].push(result.wall * 1000);
        return;
    }
    const { runtime } = sample;
    const command =
        runtime === "node" ? [process.execPath, [script]] : [binary, []];
    const result = measure(...command, {
        cwd: root,
        timeout: 60000,
        env: cleanEnv,
    });
    const metrics = lastJson(result.stdout);
    record({
        case: entry.id,
        ...sample,
        command,
        metrics,
        ...result,
    });
    if (result.rc !== 0 || !metrics || !Number.isFinite(metrics.check))
        throw new Error(
            `${entry.id}/${runtime}: invalid result: ${result.stderr}`,
        );
    if (job.oracle === undefined) {
        if (runtime !== "node")
            throw new Error("Node must establish the oracle first");
        job.oracle = metrics.check;
    }
    if (
        metrics.check !== job.oracle ||
        (!entry.acceptance && metrics.check !== entry.expected(iterations)) ||
        (entry.getter && metrics.reads !== iterations)
    )
        throw new Error(
            `${entry.id}/${runtime}: checksum or getter read mismatch`,
        );
    for (const [key, value] of Object.entries(metrics)) {
        if (
            key !== "check" &&
            key !== "reads" &&
            key !== "iterations" &&
            (!Number.isFinite(value) || value < 0)
        )
            throw new Error(`${entry.id}/${runtime}: invalid timing ${key}`);
    }
    if (!sample.warmup)
        timings[runtime].push({
            wallMs: result.wall * 1000,
            ...metrics,
        });
}
function summarizeCase(
    entry,
    { root, json, report, revision },
    { script, timings, compilation, binary, sourceSha256, oracle },
) {
    const summary = {};
    for (const [runtime, records] of Object.entries(timings)) {
        summary[runtime] = Object.fromEntries(
            Object.keys(records[0] ?? {})
                .filter(
                    (key) =>
                        key !== "check" &&
                        key !== "reads" &&
                        key !== "iterations",
                )
                .map((key) => [
                    key,
                    summarize(records.map((record) => record[key])),
                ]),
        );
    }
    const image = nodeOnly ? null : readFileSync(binary);
    report.push({
        id: entry.id,
        input: relative(root, script),
        sourceSha256,
        check: oracle,
        compileMs: Object.fromEntries(
            Object.entries(compilation).map(([mode, values]) => [
                mode,
                summarize(values),
            ]),
        ),
        executable: image && {
            bytes: image.length,
            sha256: hash(image),
            text: textSize(image),
        },
        summary,
    });
    json("summary.json", { complete: false, cases: report });
    console.log(`${paired ? revision + " " : ""}${entry.id}: checks agree`);
}
try {
    for (const entry of workloads) {
        const jobs = sessions.map((s) => prepare(s, entry));
        if (paired && jobs[0].sourceSha256 !== jobs[1].sourceSha256)
            throw new Error(`${entry.id}: different inputs`);
        for (const { revision, sample } of measurementPlan({
            runs,
            builds,
            nodeOnly,
            paired,
        }))
            execute(entry, sessions[revision], jobs[revision], sample);
        for (const [index, session] of sessions.entries())
            summarizeCase(entry, session, jobs[index]);
    }
    for (const { json, report } of sessions)
        json("summary.json", { complete: true, cases: report });
} catch (error) {
    for (const { json, report } of sessions)
        json("summary.json", {
            complete: false,
            error: String(error),
            cases: report,
        });
    throw error;
}
