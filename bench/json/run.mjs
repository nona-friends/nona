// npm run build, then node bench/json/run.mjs --out work/json-smoke
// --only accepts comma-separated matrix IDs. Full sizes are for hosted runs.
// --diagnostics adds separate one-operation RSS and allocation probes.
import { execFileSync } from "node:child_process";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
    buildNona,
    command,
    exe,
    machine,
    measure,
    root,
    target,
    versions,
} from "../lib/measure.mjs";
import { sha256 } from "../lib/json-memory.mjs";
import { selectCases } from "./matrix.mjs";
import {
    diagnosticPasses,
    diagnostics,
    processMemory,
    productionEnv,
} from "./memory.mjs";
import { oracle } from "./oracle.mjs";
import { prepareWorkers } from "./workers.mjs";

const bench = join(root, "bench");

export function phases(spec) {
    if (spec.operation === "parse") return ["parse"];
    const list = [
        "generate",
        "stringify",
        "encode",
        "stringify-encode",
        "direct",
        "read",
        "write",
    ];
    if (spec.group === "application" && spec.variant === "http")
        list.push("http-end", "http-buffer");
    return list;
}

export function program(rt, phase) {
    if (phase === "direct" && rt !== "nona") return null;
    if (phase.startsWith("http-")) return "json/http.mjs";
    return rt === "nona" ? "json/native.mjs" : "json/worker.mjs";
}

export function checkChild(result) {
    if (result.rc !== 0 || result.signal || result.timedOut)
        throw new Error(
            "Child failed: " +
                (result.signal ?? result.rc) +
                " " +
                result.stderr,
        );
    return result.stdout.trim();
}

function duration(n) {
    return Number.isFinite(n) && n >= 0;
}

export function samples(stdout, warmups, iterations) {
    const values = stdout.split(",").map((s) => (s.trim() ? Number(s) : NaN));
    if (values.length !== 1 + warmups + iterations || !values.every(duration))
        throw new Error("Invalid or incomplete timing samples: " + stdout);
    return {
        coldMs: values[0],
        warmupMs: values.slice(1, 1 + warmups),
        warmMs: values.slice(1 + warmups),
    };
}

export class VerificationError extends Error {}

export function verifyOutput(expected, stdout, bytes) {
    if (expected.valueChecksum !== undefined) {
        if (stdout !== String(expected.valueChecksum))
            throw new VerificationError("Parsed checksum mismatch");
        return { valueChecksum: Number(stdout) };
    }
    const outputSha256 = sha256(bytes);
    if (
        stdout !== "verified" ||
        bytes.length !== expected.outputBytes ||
        outputSha256 !== expected.outputSha256
    )
        throw new VerificationError(
            "Output mismatch: " +
                bytes.length +
                " bytes, SHA-256 " +
                outputSha256,
        );
    return { outputBytes: bytes.length, outputSha256 };
}

function verifyReplay(expected, phase, count, stdout, output) {
    const lines = stdout.split(/\r?\n/);
    let receipt;
    for (let i = 0; i < count; i++) {
        try {
            if (phase === "parse") receipt = verifyOutput(expected, lines[i]);
            else if (lines[i] !== "verified")
                throw new VerificationError("Output mismatch");
        } catch (error) {
            if (error instanceof VerificationError)
                error.message = "Iteration " + (i + 1) + ": " + error.message;
            throw error;
        }
    }
    if (lines.length !== count)
        throw new VerificationError("Unexpected verification count");
    return receipt ?? verifyOutput(expected, "verified", readFileSync(output));
}

export function controls(mode) {
    return [
        {
            script: "11_json.mjs",
            scale: mode === "smoke" ? 0.0001 : 0.1,
            keys: ["stringify", "parse"],
        },
        {
            script: "real/json-big.mjs",
            scale: mode === "smoke" ? 0.0001 : 1,
            keys: ["stringify", "read", "parse", "pretty"],
        },
    ];
}

export function parseOptions(args, extra = []) {
    const { values } = parseArgs({
        args,
        options: {
            diagnostics: { type: "boolean", default: false },
            ...Object.fromEntries(
                [
                    "mode",
                    "out",
                    "runs",
                    "warmups",
                    "iterations",
                    "runtimes",
                    "only",
                    ...extra,
                ].map((k) => [k, { type: "string" }]),
            ),
        },
    });
    return values;
}

function settings(values, installed) {
    const mode = values.mode ?? "smoke";
    let cases = selectCases(mode);
    if (
        mode !== "smoke" &&
        !(
            process.env.GITHUB_ACTIONS === "true" &&
            process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
            process.platform === "linux" &&
            process.arch === "x64"
        )
    )
        throw new Error(
            "Full JSON benchmarks require GitHub-hosted Linux x64; use --mode smoke locally",
        );
    if (values.only !== undefined) {
        const ids = new Set(values.only.split(","));
        cases = cases.filter((c) => ids.has(c.id));
        if (cases.length !== ids.size)
            throw new Error("Unknown case for mode " + mode);
    }
    const runtimes = values.runtimes?.split(",") ?? [
        "node",
        ...(installed.bun ? ["bun"] : []),
        "nona",
    ];
    if (new Set(runtimes).size !== runtimes.length)
        throw new Error("Duplicate JSON runtime selection");
    const missing = runtimes.filter(
        (rt) => !["node", "bun", "nona"].includes(rt) || !installed[rt],
    );
    if (missing.length)
        throw new Error(
            "Invalid or unavailable runtime: " + missing.join(", "),
        );
    const runs = Number(values.runs ?? (mode === "smoke" ? 2 : 5));
    const warmups = Number(values.warmups ?? (mode === "smoke" ? 1 : 2));
    const iterations = Number(values.iterations ?? (mode === "smoke" ? 2 : 5));
    if (
        ![runs, warmups, iterations].every(Number.isSafeInteger) ||
        runs < 1 ||
        iterations < 1 ||
        warmups < 0
    )
        throw new Error("Invalid sample counts");
    const out = resolve(root, values.out ?? "bench/results/json-" + Date.now());
    const rel = relative(root, out);
    if (!rel || rel.startsWith("..") || isAbsolute(rel) || existsSync(out))
        throw new Error("Expected a fresh output directory in the checkout");
    return {
        mode,
        out,
        cases,
        runtimes,
        runs,
        warmups,
        iterations,
        diagnostics: values.diagnostics,
    };
}

export function run(args) {
    return runSelected(parseOptions(args));
}

export async function runSelected(values) {
    const installed = versions();
    installed.commit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
    }).trim();
    const config = settings(values, installed);
    const { mode, out, cases, runtimes, runs, warmups, iterations } = config;
    const cwd = join(out, "child");
    const replayDir = join(out, "verification");
    const count = 1 + warmups + iterations;
    mkdirSync(cwd, { recursive: true });
    const save = (name, obj) =>
        writeFileSync(join(out, name), JSON.stringify(obj, null, 2) + "\n");
    const report = {
        config,
        versions: installed,
        machine: machine(),
        target,
        memory: {
            peakRssBytes: "Linux GNU time %M (KiB × 1024), whole fresh process",
            sampledPeakRssBytes:
                "Linux /proc VmRSS reads strictly inside phase markers, lower bound",
            events: "Separate one-operation processes for Node V8 allocation and GC events and Nona allocator counters",
            unavailable: null,
        },
        builds: {},
        verificationBuilds: {},
        startup: [],
        controls: [],
        results: [],
    };
    save("config.json", report);
    let current;
    let sequence = 0;

    // The evidence log survives even a failed verification or a partial run.
    function launch(rt, script, label, env = {}) {
        current = { sequence: ++sequence, rt, script, ...label };
        const replay = label.pass === "verify";
        const source = replay
            ? join(replayDir, basename(script))
            : join(bench, script);
        const builds = replay ? report.verificationBuilds : report.builds;
        if (rt === "nona" && !builds[script]) {
            const binary = join(
                replay ? replayDir : out,
                script.replaceAll("/", "-") + exe,
            );
            const build = buildNona(source, binary, {
                module: true,
                env: productionEnv,
            });
            builds[script] = build;
            save(replay ? "verification/builds.json" : "builds.json", builds);
            if (!build.ok)
                throw new Error("Compilation failed: " + build.error);
        }
        const [cmd, argv] = command(rt, source, builds[script]?.out);
        const result = measure(cmd, argv, { cwd, env, stderrLimit: 65536 });
        appendFileSync(
            join(out, "children.jsonl"),
            JSON.stringify({ ...current, env, ...result }) + "\n",
        );
        return {
            sequence,
            stdout: checkChild(result),
            wallSeconds: result.wall,
            rssMiB: result.rss,
            peakRssBytes: result.peakRssBytes,
        };
    }

    function releaseControl({ script, scale, keys }) {
        const dir = join(out, "build");
        const file = join(dir, "json-big.json");
        function control(rt, pass, index) {
            // Give json-big a fresh ../build on each invocation. Bun on
            // Windows can reject recursive mkdir of an existing directory.
            if (existsSync(dir)) {
                rmSync(file, { force: true });
                rmdirSync(dir);
            }
            const child = launch(
                rt,
                script,
                { pass, index },
                { SCALE: String(scale) },
            );
            const metrics = JSON.parse(child.stdout);
            if (
                !keys.every((k) => duration(metrics[k])) ||
                !Number.isInteger(metrics.bytes) ||
                metrics.bytes <= 0 ||
                !Number.isFinite(metrics.check)
            )
                throw new Error("Incomplete control: " + script);
            const hash =
                script === "real/json-big.mjs"
                    ? sha256(readFileSync(file))
                    : null;
            return { ...child, metrics, hash };
        }
        const expected = control("node", "oracle");
        for (const rt of runtimes) {
            const row = { rt, script, scale, expected, processes: [] };
            for (let i = -1; i < runs; i++) {
                const actual = control(rt, i < 0 ? "warmup" : "sample", i);
                if (
                    actual.metrics.bytes !== expected.metrics.bytes ||
                    actual.metrics.check !== expected.metrics.check ||
                    actual.hash !== expected.hash
                )
                    throw new VerificationError(
                        "Release control mismatch: " + script,
                    );
                if (i < 0) row.warmup = actual;
                else row.processes.push(actual);
            }
            row.memory = processMemory(row.processes);
            report.controls.push(row);
        }
    }

    async function workload(spec, diagnose) {
        const input = join(cwd, "input.json");
        const output = join(cwd, "output.json");
        const expected = oracle(spec, (text) => writeFileSync(input, text));
        // Override optional fields too, so inherited environment settings
        // cannot turn e.g. random-order into a fixed set of shapes.
        const fields = Object.fromEntries(
            [
                "operation",
                "group",
                "variant",
                "rows",
                "seed",
                "pattern",
                "width",
                "shapes",
                "depth",
                "padding",
            ].map((k) => ["JSON_" + k.toUpperCase(), String(spec[k] ?? "")]),
        );
        for (const phase of phases(spec)) {
            for (const rt of runtimes) {
                const script = program(rt, phase);
                const row = { id: spec.id, phase, rt, expected, processes: [] };
                report.results.push(row);
                if (!script) {
                    row.unsupported = "nona:json only";
                    continue;
                }
                const env = {
                    ...fields,
                    JSON_PHASE: phase,
                    JSON_COUNT: String(count),
                    JSON_BYTES: String(
                        expected.outputBytes ?? expected.inputBytes,
                    ),
                };
                function child(verify, index) {
                    rmSync(output, { force: true });
                    return launch(
                        rt,
                        script,
                        {
                            id: spec.id,
                            phase,
                            pass: verify ? "verify" : "sample",
                            index,
                        },
                        {
                            ...env,
                            JSON_VERIFY: verify ? "1" : "0",
                            ...(verify && phase === "parse"
                                ? {
                                      JSON_EXPECTED_CHECKSUM: String(
                                          expected.valueChecksum,
                                      ),
                                  }
                                : {}),
                        },
                    );
                }
                try {
                    const check = child(true);
                    row.verification = {
                        sequence: check.sequence,
                        repetitions: count,
                        ...verifyReplay(
                            expected,
                            phase,
                            count,
                            check.stdout,
                            output,
                        ),
                    };
                } finally {
                    rmSync(output, { force: true });
                }
                for (let i = 0; i < runs; i++) {
                    const result = child(false, i);
                    row.processes.push({
                        ...result,
                        ...samples(result.stdout, warmups, iterations),
                    });
                }
                row.memory = processMemory(row.processes);
                if (!diagnose) continue;
                row.diagnostics = [];
                for (const pass of diagnosticPasses(rt)) {
                    rmSync(output, { force: true });
                    sequence++;
                    current = {
                        sequence,
                        rt,
                        script,
                        id: spec.id,
                        phase,
                        pass,
                        evidence: "diagnostics/" + sequence + ".raw.json",
                    };
                    const result = await diagnose(current, {
                        ...env,
                        JSON_VERIFY: "1",
                        JSON_COUNT: "1",
                    });
                    row.diagnostics.push({
                        ...current,
                        ...result,
                        verification: verifyOutput(
                            expected,
                            result.stdout,
                            phase === "parse"
                                ? undefined
                                : readFileSync(output),
                        ),
                    });
                }
            }
        }
        rmSync(input);
        rmSync(output, { force: true });
    }

    try {
        for (const rt of runtimes) {
            for (let i = 0; i < runs; i++) {
                const child = launch(rt, "01_hello.js", {
                    pass: "startup",
                    index: i,
                });
                if (child.stdout !== "hello")
                    throw new VerificationError("Startup control failed");
                report.startup.push({ rt, ...child });
            }
        }
        prepareWorkers(replayDir);
        const diagnose = config.diagnostics
            ? await diagnostics(out, cwd, report)
            : null;
        for (const spec of cases) await workload(spec, diagnose);
        for (const control of controls(mode)) releaseControl(control);
        save("raw.json", report);
        return report;
    } catch (error) {
        save("failure.json", { current, error: error.message });
        save("partial.json", report);
        throw error;
    }
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    const report = await run(process.argv.slice(2));
    console.log(join(report.config.out, "raw.json"));
}
