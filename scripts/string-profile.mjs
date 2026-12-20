// Opt-in Linux x64 hosted experiment for #714. All child processes are serial.
import { spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
    diagnosticCompiler,
    hookSource,
    replaceOnce,
} from "./string-profile-instrument.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const baselineSha = "f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c";
export function sourcePin(value) {
    if (!/^[0-9a-f]{40}$/.test(value))
        throw new Error("Source must be a full lowercase commit SHA");
    return value;
}
export function summarize(values) {
    if (!values.length || values.some((v) => !Number.isFinite(v) || v < 0))
        throw new Error("Invalid samples");
    const sorted = [...values].sort((a, b) => a - b);
    const q = (p) => {
        const at = (sorted.length - 1) * p,
            low = Math.floor(at);
        return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
    };
    return {
        n: values.length,
        median: q(0.5),
        min: sorted[0],
        q1: q(0.25),
        q3: q(0.75),
        max: sorted.at(-1),
    };
}
export function compareReceipt(expected, actual) {
    assert.deepEqual(actual, expected);
}
export const measurementRuntimes = ["node", "baseline", "candidate"];
export function measurementOrder(iteration) {
    return measurementRuntimes.map(
        (_, index) => measurementRuntimes[(index + iteration + 1) % 3],
    );
}
export function compareSummaries(summary, counters = []) {
    const comparisons = [];
    for (const id of new Set(summary.map((row) => row.case))) {
        const row = (runtime) => {
            const found = summary.find(
                (s) => s.case === id && s.runtime === runtime,
            );
            if (!found)
                throw new Error("Missing " + runtime + " summary: " + id);
            return found;
        };
        const baseline = row("baseline"),
            candidate = row("candidate"),
            node = row("node");
        assert.equal(candidate.check, baseline.check);
        assert.equal(candidate.check, node.check);
        const native = (runtime) => {
            const found = counters.filter(
                (s) => s.case === id && s.runtime === runtime,
            );
            if (found.length !== 1)
                throw new Error(
                    `${found.length ? "Duplicate" : "Missing"} ${runtime} allocation counters: ${id}`,
                );
            const counts = found[0].counts.delta.native;
            for (const field of ["allocCalls", "allocPayloadBytes"])
                assert.ok(
                    Number.isFinite(counts[field]) && counts[field] >= 0,
                    `Invalid ${runtime} ${field}: ${id}`,
                );
            return counts;
        };
        const before = native("baseline"),
            after = native("candidate");
        comparisons.push({
            case: id,
            check: candidate.check,
            candidateOverBaseline:
                candidate.processMs.median / baseline.processMs.median,
            candidateOverNode:
                candidate.processMs.median / node.processMs.median,
            peakRssDeltaKiB:
                candidate.peakRssKiB.median - baseline.peakRssKiB.median,
            phases: Object.fromEntries(
                Object.entries(candidate.phasesMs).map(([phase, value]) => [
                    phase,
                    {
                        baselineMs: baseline.phasesMs[phase].median,
                        candidateMs: value.median,
                        nodeMs: node.phasesMs[phase].median,
                        candidateOverNode:
                            value.median / node.phasesMs[phase].median,
                    },
                ]),
            ),
            allocationDelta: {
                calls: after.allocCalls - before.allocCalls,
                payloadBytes:
                    after.allocPayloadBytes - before.allocPayloadBytes,
            },
        });
    }
    return comparisons;
}
const hash = (data) => createHash("sha256").update(data).digest("hex");
const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const environment = (extra = {}) => {
    const env = { ...process.env };
    for (const name of Object.keys(env))
        if (
            /^(NONA_|SCALE$|VERIFY$|STRING_HELPER$|MARKED_STAGE$|PROFILE_CONTROL$|PROFILE_SECTIONS$|NODE_OPTIONS$)/.test(
                name,
            )
        )
            delete env[name];
    return { ...env, ...extra };
};

export const cases = [
    ...["camelCase", "kebabCase", "capitalize"].map((id) => ({
        id,
        file: "bench/diagnostics/lodash-strings.mjs",
        env: { STRING_HELPER: id },
        verify: "helpers",
    })),
    ...["lex", "parse"].map((stage) => ({
        id: "marked-" + stage,
        file: "bench/diagnostics/marked-stages.mjs",
        env: { MARKED_STAGE: stage },
        verify: "marked",
    })),
    {
        id: "replaceAll",
        file: "bench/diagnostics/plain-replaceall.mjs",
        env: {},
        verify: "replaceAll",
    },
    { id: "lodash-original", file: "bench/real/lodash.mjs", env: {} },
    { id: "marked-original", file: "bench/real/marked.mjs", env: {} },
    { id: "log-scan-original", file: "bench/real/log-scan.js", env: {} },
];

// Only diagnostic entries bracket original module bodies. Timing builds always
// consume c.file directly. Static imports finish before the start snapshot;
// input construction is counted, while result serialization/logging is not.
export function diagnosticEntry(c, diagnosticDir) {
    const workload = resolve(root, c.file);
    const specifier = (file) =>
        "./" + relative(diagnosticDir, file).replaceAll("\\", "/");
    const hooks = "import './hooks.mjs';\n";
    if (c.verify)
        return hooks + `import ${JSON.stringify(specifier(workload))};\n`;
    const source = readFileSync(workload, "utf8").replace(
        /\bfrom\s+(["'])(\.[^"']+)\1/g,
        (_, quote, dependency) =>
            "from " +
            JSON.stringify(specifier(resolve(dirname(workload), dependency))),
    );
    return (
        hooks +
        "globalThis.__stringProfileStart();\n" +
        replaceOnce(
            source,
            "console.log(",
            "globalThis.__stringProfileEnd();\nconsole.log(",
        )
    );
}

export async function run(options) {
    if (platform() !== "linux" || process.arch !== "x64")
        throw new Error(
            "Hosted Linux x64 only; use targeted unit tests locally",
        );
    if (
        process.env.GITHUB_ACTIONS !== "true" ||
        process.env.RUNNER_ENVIRONMENT !== "github-hosted"
    )
        throw new Error("Full workloads must run on a GitHub-hosted runner");
    const out = resolve(options.out || "work/string-profile");
    if (existsSync(out))
        throw new Error("Refusing to reuse output directory: " + out);
    mkdirSync(out, { recursive: true });
    const raw = join(out, "raw");
    mkdirSync(raw);
    const execute = (command, args, env = {}, timeout = 600000) => {
        const result = spawnSync(command, args, {
            cwd: root,
            env: environment(env),
            encoding: "utf8",
            timeout,
            maxBuffer: 128 * 1024 * 1024,
        });
        if (result.error || result.status !== 0)
            throw new Error(
                `${command} ${args.join(" ")} failed (${result.status}): ${result.error || ""}\n${result.stdout}\n${result.stderr}`,
            );
        return result;
    };
    const git = (directory, ...args) =>
        execute("git", ["-C", directory, ...args]).stdout.trim();
    const baselineRoot = resolve(options["baseline-root"] || root);
    const source = sourcePin(git(baselineRoot, "rev-parse", "HEAD"));
    if (source !== sourcePin(options["baseline-sha"] || baselineSha))
        throw new Error("Baseline checkout SHA mismatch");
    if (
        git(
            baselineRoot,
            "status",
            "--porcelain",
            "--",
            "src",
            "scripts/build.mjs",
            "scripts/lib-sources.mjs",
            "package.json",
            "package-lock.json",
        )
    )
        throw new Error("Dirty baseline compiler sources");
    const compilers = [
        { runtime: "baseline", root: baselineRoot, source },
        {
            runtime: "candidate",
            root,
            source: sourcePin(git(root, "rev-parse", "HEAD")),
        },
    ];
    if (
        git(
            root,
            "status",
            "--porcelain",
            "--",
            "src",
            "scripts/build.mjs",
            "scripts/lib-sources.mjs",
            "package.json",
            "package-lock.json",
        )
    )
        throw new Error("Dirty candidate compiler sources");
    const runs = Number(options.runs || 10);
    if (!Number.isInteger(runs) || runs < 10)
        throw new Error("At least ten measured runs are required");
    const profileScale = Number(options["profile-scale"] || 0.00002);
    if (
        !Number.isFinite(profileScale) ||
        profileScale <= 0 ||
        profileScale > 0.01
    )
        throw new Error("QEMU scale must be in (0, 0.01]");
    const manifest = {
        baseline: source,
        candidate: compilers[1].source,
        diagnosticHarness: git(root, "rev-parse", "HEAD"),
        scale: 1,
        runs,
        warmups: 1,
        profileScale,
        instructionProfileShape: {
            markedSections: 1,
            helperCalls: Math.max(1, Math.round(50000 * profileScale)),
        },
        node: process.version,
        os: release(),
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        memoryBytes: totalmem(),
        runUrl: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
        libraries: {},
        workloads: {},
        artifacts:
            "See the run's string-profile artifact; no timing from instrumented builds is accepted.",
    };
    for (const [name, version] of [
        ["lodash", "4.17.21"],
        ["marked", "12.0.2"],
    ]) {
        const pkg = JSON.parse(
            readFileSync(join(root, "bench/real/vendor", name, "package.json")),
        );
        assert.equal(pkg.version, version);
        const entry = join(
            root,
            "bench/real/vendor",
            name,
            name === "lodash" ? "lodash.js" : "lib/marked.esm.js",
        );
        manifest.libraries[name] = {
            version,
            entrySha256: hash(readFileSync(entry)),
        };
    }
    for (const c of cases) {
        const bytes = readFileSync(join(root, c.file));
        if (c.id.endsWith("-original")) {
            const pinned = spawnSync(
                "git",
                ["-C", baselineRoot, "show", source + ":" + c.file],
                { maxBuffer: 1024 * 1024 },
            );
            assert.equal(pinned.status, 0, "Cannot verify original workload");
            // Git working trees can use CRLF; comparison preserves source text.
            assert.equal(
                bytes.toString().replaceAll("\r\n", "\n"),
                pinned.stdout.toString().replaceAll("\r\n", "\n"),
                "Original workload changed: " + c.file,
            );
        }
        manifest.workloads[c.id] = {
            file: c.file,
            sha256: hash(bytes),
            env: c.env,
        };
    }
    save(join(out, "manifest.json"), manifest);
    const log = [];
    save(join(out, "samples.json"), log);
    const build = (cli, file, executable) =>
        execute(process.execPath, [
            cli,
            "build",
            file,
            "--target",
            "linux-x64",
            "-o",
            executable,
        ]);
    const binaries = join(out, "bin");
    mkdirSync(binaries);
    const programs = new Map();
    for (const compiler of compilers)
        for (const c of cases) {
            const id = compiler.runtime + "." + c.id;
            const executable = join(binaries, id);
            const result = build(
                join(compiler.root, "dist/cli.js"),
                join(root, c.file),
                executable,
            );
            writeFileSync(
                join(raw, id + ".build.txt"),
                result.stdout + result.stderr,
            );
            programs.set(id, executable);
        }
    // Separate processes emit complete receipts. Hashes are provenance only;
    // validation compares parsed contents, including same-length differences.
    const verified = new Set(),
        receiptChecks = new Map();
    for (const c of cases.filter((c) => c.verify)) {
        if (verified.has(c.verify)) continue;
        verified.add(c.verify);
        const env = { ...c.env, SCALE: "1", VERIFY: "1" };
        const expected = execute(
            process.execPath,
            [join(root, c.file)],
            env,
        ).stdout;
        writeFileSync(join(raw, c.verify + ".node-receipt.json"), expected);
        const receipt = JSON.parse(expected);
        for (const compiler of compilers) {
            const actual = execute(
                programs.get(compiler.runtime + "." + c.id),
                [],
                env,
            ).stdout;
            writeFileSync(
                join(raw, c.verify + "." + compiler.runtime + "-receipt.json"),
                actual,
            );
            compareReceipt(receipt, JSON.parse(actual));
        }
        if (c.verify === "helpers")
            for (const [index, id] of [
                "camelCase",
                "kebabCase",
                "capitalize",
            ].entries())
                receiptChecks.set(
                    id,
                    receipt.strings.reduce(
                        (sum, row) => sum + row[index].length,
                        0,
                    ),
                );
        if (c.verify === "marked")
            for (const id of ["marked-lex", "marked-parse", "marked-original"])
                receiptChecks.set(id, receipt.html.length);
        if (c.verify === "replaceAll")
            receiptChecks.set(c.id, receipt.replaced.length);
    }
    const checks = new Map();
    for (const c of cases)
        for (let iteration = -1; iteration < runs; iteration++) {
            // Rotate all three processes on the same runner and inputs.
            for (const runtime of measurementOrder(iteration)) {
                const prefix = `${c.id}.${runtime}.${iteration < 0 ? "warmup" : iteration}`;
                const command =
                    runtime === "node"
                        ? process.execPath
                        : programs.get(runtime + "." + c.id);
                const args = runtime === "node" ? [join(root, c.file)] : [];
                const timeFile = join(raw, prefix + ".time.txt");
                const result = execute(
                    "/usr/bin/time",
                    ["-f", "%e %M", "-o", timeFile, command, ...args],
                    { ...c.env, SCALE: "1" },
                );
                writeFileSync(
                    join(raw, prefix + ".stdout.json"),
                    result.stdout,
                );
                writeFileSync(join(raw, prefix + ".stderr.txt"), result.stderr);
                const metrics = JSON.parse(result.stdout.trim());
                if (!Number.isFinite(metrics.check))
                    throw new Error("Missing checksum: " + prefix);
                if (receiptChecks.has(c.id))
                    assert.equal(
                        metrics.check,
                        receiptChecks.get(c.id),
                        prefix + " complete-value checksum",
                    );
                if (checks.has(c.id))
                    assert.equal(
                        metrics.check,
                        checks.get(c.id),
                        prefix + " checksum",
                    );
                else checks.set(c.id, metrics.check);
                const [seconds, rssKiB] = readFileSync(timeFile, "utf8")
                    .trim()
                    .split(/\s+/)
                    .map(Number);
                log.push({
                    case: c.id,
                    runtime,
                    iteration,
                    warmup: iteration === -1,
                    processMs: seconds * 1000,
                    peakRssKiB: rssKiB,
                    metrics,
                });
                save(join(out, "samples.json"), log);
            }
            console.log(
                c.id +
                    " " +
                    (iteration < 0 ? "warmup" : iteration + 1 + "/" + runs),
            );
        }
    const summary = [];
    for (const c of cases)
        for (const runtime of measurementRuntimes) {
            const samples = log.filter(
                (s) => s.case === c.id && s.runtime === runtime && !s.warmup,
            );
            const metrics = Object.keys(samples[0].metrics).filter(
                (key) =>
                    !["check", "calls"].includes(key) &&
                    typeof samples[0].metrics[key] === "number",
            );
            summary.push({
                case: c.id,
                runtime,
                check: checks.get(c.id),
                processMs: summarize(samples.map((s) => s.processMs)),
                peakRssKiB: summarize(samples.map((s) => s.peakRssKiB)),
                phasesMs: Object.fromEntries(
                    metrics.map((key) => [
                        key,
                        summarize(samples.map((s) => s.metrics[key])),
                    ]),
                ),
            });
        }
    save(join(out, "summary.json"), summary);
    const phases = summary.flatMap((s) =>
        Object.entries(s.phasesMs).map(
            ([phase, v]) =>
                `| ${s.case} | ${s.runtime} | ${phase} | ${v.median} | ${v.q1}–${v.q3} | ${v.min}–${v.max} |`,
        ),
    );
    writeFileSync(
        join(out, "report.md"),
        `# String profile comparison\n\nBaseline: ${source}; candidate: ${manifest.candidate}; Node ${process.version}. [Hosted run](${manifest.runUrl}). SCALE=1; one process warm-up and ${runs} measured processes per row. Times below are whole-process medians and IQR; all distributions are in summary.json.\n\n| Case | Runtime | Median ms | Q1–Q3 ms | Min–max ms | Peak RSS median KiB | Check |\n|---|---|---:|---:|---:|---:|---:|\n` +
            summary
                .map(
                    (s) =>
                        `| ${s.case} | ${s.runtime} | ${s.processMs.median} | ${s.processMs.q1}–${s.processMs.q3} | ${s.processMs.min}–${s.processMs.max} | ${s.peakRssKiB.median} | ${s.check} |`,
                )
                .join("\n") +
            "\n\n## Timed phases\n\n| Case | Runtime | Phase | Median ms | Q1–Q3 ms | Min–max ms |\n|---|---|---|---:|---:|---:|\n" +
            phases.join("\n") +
            "\n\nInstrumented operation counts and QEMU profiles are separate from these timings. See priorities.md for measured attribution; no production optimization is selected automatically.\n",
    );
    const observations = [];
    for (const compiler of compilers) {
        const diagnostic = await diagnosticCompiler(
            compiler.root,
            join(
                compiler.root,
                "work/string-profile-diagnostic-" + compiler.runtime,
            ),
        );
        const diagnosticDir = join(out, "diagnostic", compiler.runtime);
        mkdirSync(diagnosticDir, { recursive: true });
        writeFileSync(join(diagnosticDir, "hooks.mjs"), hookSource);
        for (const c of cases) {
            const entry = join(diagnosticDir, c.id + ".mjs");
            writeFileSync(entry, diagnosticEntry(c, diagnosticDir));
            const executable = join(
                binaries,
                compiler.runtime + "." + c.id + ".instrumented",
            );
            build(diagnostic, entry, executable);
            const result = execute(executable, [], { ...c.env, SCALE: "1" });
            writeFileSync(join(diagnosticDir, c.id + ".jsonl"), result.stdout);
            const lines = result.stdout
                .trim()
                .split("\n")
                .map((line) => JSON.parse(line));
            assert.equal(lines.at(-1).check, checks.get(c.id));
            assert.ok(
                lines.some(
                    (line) => line.diagnostic?.delta.native.allocCalls > 0,
                ),
                "Missing native allocation counters",
            );
            const counts = lines.find((line) => line.diagnostic).diagnostic;
            const timing = summary.find(
                (row) => row.case === c.id && row.runtime === compiler.runtime,
            );
            observations.push({
                case: c.id,
                runtime: compiler.runtime,
                scope: c.verify ? "timed-operation" : "module-body",
                productionPhasesMs: timing.phasesMs,
                counts,
            });
            save(join(out, "counters.json"), observations);
            writeFileSync(
                join(out, "counters.md"),
                "# Production phase time beside separate diagnostic counters\n\nSCALE=1; timing medians come from the uninstrumented ten-run distribution. Counts come from one independent diagnostic execution. timed-operation brackets the isolated helper/stage; module-body includes original input construction and every original phase, excluding imports and result logging. Source construction operations and cumulative native allocation requests are different measures; allocator blocks are an end snapshot, not total allocations. See the reference report for copy-site coverage and overlapping byte categories.\n\n| Case | Runtime | Counter scope | Production phase medians ms | Searches / candidates / VM runs | Result / capture arrays | Callbacks | Case units / points | Managed requests / payload bytes | Current blocks |\n|---|---|---|---|---|---|---:|---|---|---:|\n" +
                    observations
                        .map((row) => {
                            const n = row.counts.delta.native,
                                s = row.counts.delta.source;
                            const phases = Object.entries(
                                row.productionPhasesMs,
                            )
                                .map(
                                    ([name, value]) =>
                                        name + ": " + value.median,
                                )
                                .join("; ");
                            return `| ${row.case} | ${row.runtime} | ${row.scope} | ${phases} | ${s.searchCalls || 0} / ${s.candidates || 0} / ${s.engineRuns || 0} | ${s.resultArrays || 0} / ${s.captureArrays || 0} | ${s.callbacks || 0} | ${n.caseInputUnits} / ${n.caseCodePoints} | ${n.allocCalls} / ${n.allocPayloadBytes} | ${row.counts.after.native.survivingBlocks} |`;
                        })
                        .join("\n") +
                    "\n\nComplete copied-unit, concatenation, OS allocation and replacement-construction counts are in counters.json.\n",
            );
            // Full values must agree for the instrumented compiler as well.
            if (!c.verify) continue;
            const receipt = execute(executable, [], {
                ...c.env,
                SCALE: "1",
                VERIFY: "1",
            }).stdout;
            writeFileSync(join(diagnosticDir, c.id + ".receipt.json"), receipt);
            compareReceipt(
                JSON.parse(
                    readFileSync(
                        join(raw, c.verify + ".node-receipt.json"),
                        "utf8",
                    ),
                ),
                JSON.parse(receipt),
            );
            console.log(c.id + " native/source counters complete");
        }
    }
    const comparisons = compareSummaries(summary, observations);
    save(join(out, "comparison.json"), comparisons);
    const lodash = comparisons.find((row) => row.case === "lodash-original");
    const strings = lodash.phases.strings;
    const acceptance = {
        stringsWithinTenTimesNode: strings.candidateOverNode <= 10,
        strings,
        baseline: source,
        candidate: manifest.candidate,
        check: lodash.check,
    };
    save(join(out, "acceptance.json"), acceptance);
    writeFileSync(
        join(out, "comparison.md"),
        "# Candidate effects\n\nNegative deltas mean a reduction. Allocation requests are separate diagnostic counts, not RSS. Original workloads and checksums are unchanged.\n\n| Case | Candidate / baseline process | Candidate / Node process | Peak RSS delta KiB | Allocation call delta | Payload byte delta |\n|---|---:|---:|---:|---:|---:|\n" +
            comparisons
                .map(
                    (row) =>
                        `| ${row.case} | ${row.candidateOverBaseline} | ${row.candidateOverNode} | ${row.peakRssDeltaKiB} | ${row.allocationDelta.calls} | ${row.allocationDelta.payloadBytes} |`,
                )
                .join("\n") +
            `\n\nUnchanged Lodash strings phase: baseline ${strings.baselineMs} ms; candidate ${strings.candidateMs} ms; Node ${strings.nodeMs} ms. Candidate / Node: ${strings.candidateOverNode}. Within 10× target: ${acceptance.stringsWithinTenTimesNode}.\n`,
    );
    // QEMU counts production instructions, with independent resource bounds.
    const profiles = join(out, "instructions");
    mkdirSync(profiles);
    const priorities = [];
    let instructionsComplete = true;
    for (const compiler of compilers)
        for (const c of cases.filter((c) => c.verify)) {
            const pair = [];
            for (const control of [false, true]) {
                const id =
                    compiler.runtime + "." + c.id + (control ? ".control" : "");
                const result = spawnSync(
                    process.execPath,
                    [
                        join(root, "scripts/profile-runtime.mjs"),
                        join(root, c.file),
                        "--compiler",
                        join(compiler.root, "dist/cli.js"),
                        "--scale",
                        String(profileScale),
                        "--group",
                        "--timeout",
                        "180",
                        "--max-trace-mb",
                        "1024",
                        "--json",
                        join(profiles, id + ".json"),
                    ],
                    {
                        cwd: root,
                        env: environment({
                            ...c.env,
                            PROFILE_CONTROL: control ? "1" : "0",
                            PROFILE_SECTIONS: "1",
                        }),
                        encoding: "utf8",
                        maxBuffer: 4 * 1024 * 1024,
                    },
                );
                writeFileSync(
                    join(profiles, id + ".txt"),
                    (result.stdout || "") + (result.stderr || ""),
                );
                save(join(profiles, id + ".status.json"), {
                    status: result.status,
                    error: result.error?.message,
                    scale: profileScale,
                });
                if (result.status !== 0) {
                    instructionsComplete = false;
                    console.error(
                        id + " QEMU incomplete; see retained status/log",
                    );
                } else
                    pair.push(
                        JSON.parse(
                            readFileSync(join(profiles, id + ".json"), "utf8"),
                        ),
                    );
            }
            if (pair.length === 2) {
                const [work, control] = pair;
                const difference = (field) =>
                    Object.fromEntries(
                        [
                            ...new Set([
                                ...Object.keys(work[field]),
                                ...Object.keys(control[field]),
                            ]),
                        ].map((key) => [
                            key,
                            (work[field][key] || 0) -
                                (control[field][key] || 0),
                        ]),
                    );
                const delta = {
                    total: work.total - control.total,
                    routines: difference("routines"),
                    families: difference("families"),
                };
                save(
                    join(
                        profiles,
                        compiler.runtime + "." + c.id + ".delta.json",
                    ),
                    delta,
                );
                const ranked = Object.entries(delta.families).sort(
                    (a, b) => b[1] - a[1],
                );
                priorities.push(
                    `| ${c.id} | ${compiler.runtime} | ${delta.total} | ${ranked
                        .slice(0, 3)
                        .map(([name, n]) => name + ": " + n)
                        .join("; ")} |`,
                );
            }
        }
    writeFileSync(
        join(out, "priorities.md"),
        `# Measured attribution\n\nMatched production QEMU runs at SCALE=${profileScale}, with Marked restricted to one original section for trace size. Timing, full counters and receipts retain all 200 sections. Work/control pairs retain identical imports, input construction and prebuilt tokens. Each delta subtracts a zero-operation control; startup, checksum printing and data-dependent hash paths can leave small signed residuals. These instruction deltas are not wall-clock timings and must not be extrapolated linearly to SCALE=1. Native and source counts at SCALE=1 are in diagnostic/<runtime>/*.jsonl.\n\n| Case | Runtime | Delta instructions | Largest instruction families (investigate first) |\n|---|---|---:|---|\n` +
            priorities.join("\n") +
            `\n\nInstruction coverage complete: ${instructionsComplete}. Review the full routine ranks and native counters before selecting an optimization; result/capture and callback materialization costs span multiple instruction families.\n`,
    );
    save(join(out, "complete.json"), {
        timingAndReceipts: true,
        diagnostics: true,
        instructions: instructionsComplete,
        source,
        candidate: manifest.candidate,
        stringsWithinTenTimesNode: acceptance.stringsWithinTenTimesNode,
        runUrl: manifest.runUrl,
    });
    if (!instructionsComplete)
        throw new Error(
            "Bounded QEMU profiles incomplete; retained timing data is valid but step 1 attribution remains pending",
        );
    if (!acceptance.stringsWithinTenTimesNode)
        throw new Error(
            "Lodash strings exceed the 10× Node target; see acceptance.json and comparison.md",
        );
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    const args = process.argv.slice(2),
        options = {};
    while (args.length) {
        const name = args.shift();
        if (
            !/^--(out|baseline-root|baseline-sha|runs|profile-scale)$/.test(
                name,
            ) ||
            !args.length
        )
            throw new Error("Unknown or missing option: " + name);
        options[name.slice(2)] = args.shift();
    }
    await run(options);
}
