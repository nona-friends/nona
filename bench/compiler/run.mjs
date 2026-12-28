import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
    rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
    hashTree,
    verifyComparisonWorkloads,
    verifyPgFixture,
} from "./fixture.mjs";
import {
    revision,
    comparisonCompilers,
    profileCompilers,
    releaseCompilers,
} from "./prepare.mjs";
import {
    compareResults,
    successful,
    renderReport,
    summarizeTrace,
    overheadReports,
    acceptableAttempt,
    summarizePgObservation,
    renderPgObservation,
    validateWorkload,
    summarizeComparison,
    hasCompilerMeasurements,
    hasComparisonCacheEvidence,
    renderComparison,
    renderProfile,
    diagnosticPairs,
    renderDiagnostics,
    summarizeDeterminism,
    renderDeterminism,
    summarizeRelease,
    renderRelease,
} from "./report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const hashFile = (path) =>
    createHash("sha256").update(readFileSync(path)).digest("hex");
const save = (path, value) =>
    writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

export function controlledEnvironment(cache, home, inherited = process.env) {
    const env = {
        PATH: inherited.PATH || "/usr/bin:/bin",
        HOME: home,
        TMPDIR: join(home, "tmp"),
        LANG: "C.UTF-8",
        LC_ALL: "C.UTF-8",
        TZ: "UTC",
        NONA_CACHE_DIR: cache,
    };
    // No NODE_OPTIONS, NONA_CACHE, pruning toggles, user cache or profile leakage.
    return env;
}

export function planAttempts(compilers, cases, budgets, repetitions) {
    if (
        !compilers.length ||
        !cases.length ||
        new Set(budgets).size !== budgets.length ||
        !Number.isInteger(repetitions) ||
        repetitions < 1 ||
        repetitions > 10 ||
        !budgets.length ||
        budgets.some((n) => !Number.isFinite(n) || n <= 0 || n > 900)
    )
        throw new Error("Invalid bounded measurement plan");
    const attempts = [];
    let serial = 0;
    for (const timeoutSeconds of budgets)
        for (const caseName of cases)
            for (let repetition = 1; repetition <= repetitions; repetition++) {
                // Alternate compiler order to expose rather than conceal order effects.
                const ordered =
                    repetition % 2 ? compilers : [...compilers].reverse();
                for (const compiler of ordered) {
                    const cacheKey = String(serial++);
                    for (const cacheState of ["empty", "retained"])
                        attempts.push({
                            compiler,
                            caseName,
                            timeoutSeconds,
                            repetition,
                            cacheKey,
                            cacheState,
                        });
                }
            }
    return attempts;
}

export function validateComparisonPlan(config) {
    if (config.release) {
        if (
            config.comparison ||
            config.observation ||
            config.diagnostics ||
            config.repetitions !== 3 ||
            JSON.stringify(config.budgets) !== "[300]" ||
            JSON.stringify(config.compilers) !==
                JSON.stringify(
                    releaseCompilers(
                        config.release.directory,
                        config.release.revision,
                    ),
                )
        )
            throw new Error("Invalid uninstrumented release measurement plan");
        return verifyComparisonWorkloads(
            join(config.release.directory, "release-inputs"),
            config.cases,
        );
    }
    if (config.diagnostics) {
        if (
            config.comparison ||
            config.observation ||
            config.diagnostics.kind !== "current-function-costs" ||
            config.repetitions !== 1 ||
            JSON.stringify(config.budgets) !== "[300]" ||
            JSON.stringify(config.compilers) !==
                JSON.stringify(
                    profileCompilers(
                        config.diagnostics.directory,
                        config.diagnostics.revision,
                    ),
                )
        )
            throw new Error("Invalid separate diagnostic identity/plan");
        return verifyComparisonWorkloads(
            join(config.diagnostics.directory, "profile-inputs"),
            config.cases,
        );
    }
    if (!config.comparison) return;
    if (
        config.observation ||
        config.comparison.kind !== "matched-revisions" ||
        config.comparison.cacheAudit !== true ||
        config.repetitions !== 3 ||
        JSON.stringify(config.budgets) !== "[300]"
    )
        throw new Error("Invalid separate comparison plan");
    const directory = dirname(dirname(config.compilers[0].receipt));
    const expected = comparisonCompilers(
        directory,
        config.comparison.baseline,
        config.comparison.candidate,
    );
    if (
        JSON.stringify(expected) !== JSON.stringify(config.compilers) ||
        config.compilers.some((c) => c.profile || c.patch)
    )
        throw new Error("Comparison compiler identity mismatch");
    return verifyComparisonWorkloads(
        join(directory, "comparison-inputs"),
        config.cases,
    );
}

// Partial Markdown is uploaded even after cancellation or a failed final
// identity check. Individual build receipts alone cannot authorize ratios.
export function comparisonForPublication(attempts, config, completion) {
    if (
        !config.comparison ||
        completion?.inputsVerified !== true ||
        completion.complete !== true ||
        completion.ok !== true ||
        !Array.isArray(attempts) ||
        attempts.length === 0 ||
        completion.planned !== attempts.length ||
        completion.recorded !== attempts.length ||
        !attempts.every(hasCompilerMeasurements) ||
        !attempts.every(hasComparisonCacheEvidence)
    )
        return null;
    const summary = summarizeComparison(attempts, config);
    return summary.determinism.ok ? summary : null;
}

function inputIdentities(config) {
    return (
        validateComparisonPlan(config) ??
        Object.fromEntries(
            config.cases.map((input) => [input.name, hashTree(input.root)]),
        )
    );
}

export function cacheReadEvidence(trace, cache) {
    if (trace == null)
        return {
            cacheReadFiles: null,
            acceptedHits: null,
            meaning: "No syscall trace available for the untimed probe",
        };
    const files = new Set();
    for (const line of trace.split("\n")) {
        const match = line.match(/\bread\(\d+<([^>]+)>.*\)\s+=\s+([0-9]+)\s*$/);
        if (
            match &&
            Number(match[2]) > 0 &&
            match[1].startsWith(cache + "/") &&
            match[1].endsWith(".bin")
        )
            files.add(match[1].slice(cache.length + 1));
    }
    return {
        cacheReadFiles: [...files].sort(),
        acceptedHits: null,
        meaning:
            "Positive read syscalls in a separate untimed probe; accepted cache hits are not observable without instrumentation",
    };
}

export async function measureAttempt(config) {
    if (process.platform !== "linux")
        throw new Error("Measurements require a Linux hosted runner");
    const directory = resolve(config.directory);
    mkdirSync(directory, { recursive: true });
    if (existsSync(join(directory, "started.json")))
        throw new Error("Attempt directory already used");
    save(join(directory, "config.json"), { ...config, directory });
    const python = spawn(
        "python3",
        [join(here, "measure.py"), join(directory, "config.json")],
        { stdio: ["ignore", "inherit", "inherit"] },
    );
    const forward = () => python.kill("SIGTERM");
    process.on("SIGTERM", forward);
    process.on("SIGINT", forward);
    try {
        await new Promise((done, reject) => {
            python.on("error", reject);
            python.on("exit", (code, signal) =>
                code === 0
                    ? done()
                    : reject(
                          new Error(
                              `Measurement supervisor failed: ${code ?? signal}; see ${directory}`,
                          ),
                      ),
            );
        });
    } finally {
        process.off("SIGTERM", forward);
        process.off("SIGINT", forward);
    }
    const stdout = readFileSync(join(directory, "stdout.txt"));
    const stderr = readFileSync(join(directory, "stderr.txt"));
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
    return {
        ...JSON.parse(readFileSync(join(directory, "result.json"), "utf8")),
        stdout: stdout.toString("utf8"),
        stderr: stderr.toString("utf8"),
        stdoutBytes: stdout.length,
        stderrBytes: stderr.length,
        stdoutSha256: sha(stdout),
        stderrSha256: sha(stderr),
    };
}

export function validateObservationPlan(config) {
    if (!config.observation) return;
    const input = config.cases[0];
    const compilerPairs = config.observation.compilerPairs ?? [];
    const paired = compilerPairs.flat();
    const allowedPairs = [
        ["release-native", "release-source"],
        ["diagnostic-native-off", "diagnostic-source-off"],
        ["diagnostic-native-on", "diagnostic-source-on"],
    ];
    if (
        config.observation.kind !== "v0.36.0-pg-load" ||
        config.cases.length !== 1 ||
        input.name !== "pg-load" ||
        input.entry !== join(input.root, "load.cjs") ||
        input.cwd !== input.root ||
        JSON.stringify(input.flags) !==
            JSON.stringify(["--target", "linux-x64"]) ||
        JSON.stringify(input.oracle) !==
            JSON.stringify([process.execPath, input.entry]) ||
        input.expectedStdout !==
            "PASS load dns pg.Client pg-copy-streams.from\n" ||
        (input.executionArgs?.length ?? 0) !== 0 ||
        paired.length !== config.compilers.length ||
        new Set(paired).size !== config.compilers.length ||
        paired.some((name) => !config.compilers.some((c) => c.name === name)) ||
        compilerPairs.some(
            (pair) =>
                !allowedPairs.some(
                    (p) => JSON.stringify(p) === JSON.stringify(pair),
                ),
        ) ||
        !compilerPairs.some((pair) => pair[0] === "release-native") ||
        config.compilers.some((c) => c.revision !== revision)
    )
        throw new Error(
            "Historical observation requires the pinned pg/release plan",
        );
    verifyPgFixture(input.root);
}

export async function runSuite(config, outputDirectory) {
    if (process.platform !== "linux" || process.arch !== "x64")
        throw new Error("Reference measurements require Linux x64");
    const out = resolve(outputDirectory);
    if (existsSync(out))
        throw new Error(
            "Use a fresh output directory (no stale outputs or cache reuse)",
        );
    mkdirSync(out, { recursive: true });
    save(join(out, "config.json"), config);
    const compilers = new Map(config.compilers.map((c) => [c.name, c]));
    const cases = new Map(config.cases.map((c) => [c.name, c]));
    if (
        compilers.size !== config.compilers.length ||
        cases.size !== config.cases.length
    )
        throw new Error("Duplicate compiler or case name");
    validateObservationPlan(config);
    const inputHashes = inputIdentities(config);
    const plan = planAttempts(
        [...compilers.keys()],
        [...cases.keys()],
        config.budgets ?? [90],
        config.repetitions ?? 2,
    );
    const compilerHashes = {};
    for (const [name, compiler] of compilers) {
        if (!compiler.command.every((s) => typeof s === "string"))
            throw new Error("Compiler command must be an argv array");
        compilerHashes[name] = {
            revision: compiler.revision,
            kind: compiler.kind,
            patch: compiler.patch,
            commandFiles: compiler.command
                .filter(existsSync)
                .map((path) => ({ path, sha256: hashFile(path) })),
            tree: hashTree(compiler.hashRoot),
        };
    }
    const identities = {
        compilerHashes,
        inputHashes,
        filesystemCache:
            "uncontrolled; no drop_caches; later processes usually benefit from filesystem caching",
    };
    save(join(out, "identities.json"), identities);
    const home = join(out, "home");
    mkdirSync(join(home, "tmp"), { recursive: true });
    const oracle = {},
        attempts = [];
    let inputsVerified = false;
    const observation = () => {
        if (!config.observation) return undefined;
        const summary = summarizePgObservation(
            attempts,
            config.observation.compilerPairs,
        );
        const complete = attempts.length === plan.length;
        return {
            ...summary,
            complete,
            planned: plan.length,
            recorded: attempts.length,
            inputsUnchanged: inputsVerified,
            evidenceOk: complete && inputsVerified && summary.evidenceOk,
        };
    };
    const report = (comparison = null, release = null) =>
        renderReport(attempts, config) +
        renderDeterminism(summarizeDeterminism(attempts, config)) +
        (config.release ? renderRelease(release) : "") +
        (config.comparison ? renderComparison(comparison) : "") +
        (config.observation
            ? renderPgObservation(attempts, oracle, observation())
            : "") +
        (config.diagnostics
            ? renderDiagnostics(diagnosticPairs(attempts, config.compilers))
            : "");
    for (const [name, input] of cases) {
        const cwd =
            config.comparison || config.diagnostics || config.release
                ? join(out, "execution-work", "oracle", name)
                : input.cwd;
        if (config.comparison || config.diagnostics || config.release)
            mkdirSync(cwd, { recursive: true });
        oracle[name] = await measureAttempt({
            directory: join(out, "oracle", name),
            command: input.oracle,
            cwd,
            env: {
                ...controlledEnvironment(join(out, "oracle-cache"), home),
                ...(config.comparison || config.diagnostics || config.release
                    ? { SCALE: "1" }
                    : {}),
            },
            timeoutSeconds: input.executionTimeout ?? 10,
        });
        if (config.observation) {
            save(join(out, "oracles.json"), oracle);
            writeFileSync(join(out, "report.md"), report());
        }
        if (!successful(oracle[name]))
            throw new Error("Node oracle failed: " + name);
        if (config.comparison || config.diagnostics || config.release) {
            rmSync(cwd, { recursive: true, force: true });
            if (
                !input.validation ||
                !validateWorkload(oracle[name], input.validation)
            )
                throw new Error("Workload semantic oracle failed: " + name);
        }
        if (
            input.expectedStdout !== undefined &&
            oracle[name].stdout !== input.expectedStdout
        )
            throw new Error(
                "Fixture oracle disagrees with known result: " + name,
            );
    }
    save(join(out, "oracles.json"), oracle);
    for (let i = 0; i < plan.length; i++) {
        const attempt = plan[i],
            compiler = compilers.get(attempt.compiler),
            input = cases.get(attempt.caseName);
        const directory = join(out, "attempts", String(i).padStart(4, "0"));
        const cache = join(out, "caches", attempt.cacheKey);
        const cacheBefore = existsSync(cache) ? hashTree(cache) : { files: [] };
        if (attempt.cacheState === "empty" && cacheBefore.files.length)
            throw new Error("Cold cache was populated");
        // A distinct fresh directory for every attempt means that a failed build
        // cannot execute a prior compiler's output, even following interruption.
        mkdirSync(directory, { recursive: true });
        const output = join(directory, "program");
        const env = controlledEnvironment(cache, home);
        const trace = join(directory, "profile.jsonl");
        if (compiler.profile) env.NONA_PROFILE = trace;
        const command = [
            ...compiler.command,
            "build",
            input.entry,
            "-o",
            output,
            ...(input.flags ?? ["--target", "linux-x64"]),
        ];
        console.error(
            `${i + 1}/${plan.length} ${attempt.compiler} ${attempt.caseName} ${attempt.cacheState} ${attempt.timeoutSeconds}s`,
        );
        const build = await measureAttempt({
            directory,
            command,
            cwd: input.cwd,
            env,
            timeoutSeconds: attempt.timeoutSeconds,
        });
        const record = {
            ...attempt,
            ...build,
            inputSha256: inputHashes[attempt.caseName].sha256,
            compilerSha256: compilerHashes[attempt.compiler].tree.sha256,
            cacheBefore,
            cachePopulatedBefore: cacheBefore.files.length > 0,
            cacheAfter: existsSync(cache) ? hashTree(cache) : { files: [] },
            outputExists: existsSync(output),
            validated: false,
        };
        if (existsSync(output)) record.outputSha256 = hashFile(output);
        if (successful(build) && record.outputExists) {
            const cwd =
                config.comparison || config.diagnostics || config.release
                    ? join(out, "execution-work", String(i))
                    : input.cwd;
            if (config.comparison || config.diagnostics || config.release)
                mkdirSync(cwd, { recursive: true });
            record.execution = await measureAttempt({
                directory: join(directory, "execution"),
                command: [output, ...(input.executionArgs ?? [])],
                cwd,
                env: {
                    ...controlledEnvironment(
                        join(out, "execution-cache"),
                        home,
                    ),
                    ...(config.comparison ||
                    config.diagnostics ||
                    config.release
                        ? { SCALE: "1" }
                        : {}),
                },
                timeoutSeconds: input.executionTimeout ?? 10,
            });
            record.validated =
                config.comparison || config.diagnostics || config.release
                    ? validateWorkload(record.execution, input.validation)
                    : compareResults(
                          record.execution,
                          oracle[attempt.caseName],
                      );
            if (config.comparison || config.diagnostics || config.release)
                rmSync(cwd, { recursive: true, force: true });
        }
        if (existsSync(trace)) {
            try {
                record.profile = summarizeTrace(readFileSync(trace, "utf8"));
            } catch (error) {
                record.profileError = String(error);
            }
            if (record.profile) {
                save(join(directory, "profile.json"), record.profile);
                writeFileSync(
                    join(directory, "profile.md"),
                    renderProfile(record.profile),
                );
                const p = record.profile;
                record.profile = {
                    complete: p.complete,
                    completedSpans: p.spans.length,
                    phases: p.phases,
                    categories: p.categories,
                    memoryKinds: [
                        ...new Set(
                            p.spans.map((s) => s.memory?.kind).filter(Boolean),
                        ),
                    ],
                    open: p.open.length,
                    truncatedTail: p.truncatedTail,
                    dropped: p.dropped,
                    diagnosticFailures: p.diagnosticFailures,
                };
            }
        }
        if (compiler.profile && !record.profile?.complete)
            record.profileError ??=
                "Missing or incomplete diagnostic trace (buffer may be lost on fatal exit/timeout)";
        save(join(directory, "attempt.json"), record);
        attempts.push(record);
        // Incremental report and receipts survive a later timeout/job cancellation.
        save(join(out, "attempts.json"), attempts);
        writeFileSync(join(out, "report.md"), report());
        if (config.observation)
            save(join(out, "observation.json"), observation());
        if (shouldStop(record)) break;
        // Tracing is excluded from every speed sample. Audit the retained cache
        // afterwards with the SAME binary and flags under the same supervisor.
        if (
            config.comparison &&
            attempt.cacheState === "retained" &&
            successful(build)
        ) {
            const auditDir = join(directory, "cache-audit");
            mkdirSync(auditDir, { recursive: true });
            const auditTrace = join(auditDir, "cache-read.strace");
            const auditCommand = [...command];
            auditCommand[auditCommand.indexOf("-o") + 1] = join(
                auditDir,
                "program",
            );
            const probe = await measureAttempt({
                directory: auditDir,
                command: [
                    "strace",
                    "-f",
                    "-yy",
                    "-s",
                    "0",
                    "-e",
                    "trace=openat,read,close",
                    "-o",
                    auditTrace,
                    ...auditCommand,
                ],
                cwd: input.cwd,
                env,
                timeoutSeconds: attempt.timeoutSeconds,
            });
            record.cacheAudit = {
                ...cacheReadEvidence(
                    existsSync(auditTrace)
                        ? readFileSync(auditTrace, "utf8")
                        : null,
                    cache,
                ),
                successful: successful(probe),
                receipt: join(auditDir, "result.json"),
                cacheUnchanged:
                    existsSync(cache) &&
                    hashTree(cache).sha256 === record.cacheAfter.sha256,
            };
            save(join(directory, "attempt.json"), record);
            save(join(out, "attempts.json"), attempts);
            writeFileSync(join(out, "report.md"), report());
            if (shouldStop(probe)) break;
        }
    }
    const { overheads, diagnostics } = overheadReports(attempts, config);
    save(join(out, "overheads.json"), overheads);
    if (diagnostics) save(join(out, "diagnostics.json"), diagnostics);
    const finalInputs = inputIdentities(config);
    if (
        Object.entries(finalInputs).some(
            ([name, tree]) => tree.sha256 !== inputHashes[name].sha256,
        )
    )
        throw new Error("Inputs changed during measurements");
    inputsVerified = true;
    const determinism = summarizeDeterminism(attempts, config);
    save(join(out, "determinism.json"), determinism);
    const release = config.release
        ? summarizeRelease(attempts, config, identities)
        : undefined;
    const complete = attempts.length === plan.length;
    const ok =
        complete &&
        !determinism.groups.some((g) => g.mismatch) &&
        (!(config.comparison || config.release) || determinism.ok) &&
        (!release || release.ok) &&
        attempts.every(acceptableAttempt) &&
        (!(config.comparison || config.diagnostics || config.release) ||
            attempts.every((a) => successful(a) && a.validated)) &&
        (!diagnostics || diagnostics.every((p) => p.valid)) &&
        (!(config.comparison || config.release) ||
            attempts.every(hasCompilerMeasurements)) &&
        (!config.comparison || attempts.every(hasComparisonCacheEvidence));
    const observed = observation();
    const evidenceOk = observed
        ? complete &&
          observed.evidenceOk &&
          !determinism.groups.some((g) => g.mismatch)
        : undefined;
    if (observed) {
        save(join(out, "observation.json"), observed);
        writeFileSync(join(out, "report.md"), report());
    }
    const completion = {
        complete,
        ok,
        ...(config.comparison || config.release ? { inputsVerified } : {}),
        deterministicOutput: determinism.ok,
        planned: plan.length,
        recorded: attempts.length,
        unsuccessful: attempts.filter((a) => !a.validated).length,
        ...(observed
            ? { evidenceOk, nodeEquivalent: observed.nodeEquivalent }
            : {}),
    };
    const comparison = comparisonForPublication(attempts, config, completion);
    save(join(out, "completion.json"), completion);
    if (comparison) save(join(out, "comparison.json"), comparison);
    if (ok && release) save(join(out, "release.json"), release);
    const md = report(comparison, ok ? release : null);
    writeFileSync(join(out, "report.md"), md);
    return {
        attempts,
        overheads,
        md,
        ratios: [],
        complete,
        ok,
        determinism,
        ...(ok && release ? { release } : {}),
        ...(observed ? { evidenceOk, observation: observed } : {}),
    };
}

function shouldStop(record) {
    return Boolean(
        record.interrupted?.length ||
        record.execution?.interrupted?.length ||
        record.cleanupComplete === false ||
        record.execution?.cleanupComplete === false,
    );
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const [configPath, out] = process.argv.slice(2);
    const result = await runSuite(
        JSON.parse(readFileSync(configPath, "utf8")),
        out,
    );
    console.log(result.md);
    if (!(result.evidenceOk ?? result.ok)) process.exitCode = 1;
}
