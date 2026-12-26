import { execFileSync } from "node:child_process";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { arch, cpus, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { measureDirect, measureProcess, measureRss } from "./process.mjs";
import { lastJson } from "../lib/stats.mjs";
import {
    hostedIdentity,
    profiles,
    schemaVersion,
    suitePlan,
    successful,
    summarizeSamples,
    unavailable,
} from "./protocol.mjs";
import {
    driverRoot,
    hash,
    prepareWorkloads,
    verifyInputs,
} from "./workloads.mjs";
import { prepareHttpWorkloads, measureHttp, httpProfiles } from "./http.mjs";
import { runAllocationDiagnostic, gcPauseCapability } from "./diagnostic.mjs";
export { measureProcess, measureRss };

const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const git = (root, ...args) =>
    execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        timeout: 10000,
        maxBuffer: 32 * 1024 * 1024,
    }).trim();

export function controlledEnvironment(
    cache,
    home,
    profile,
    inherited = process.env,
) {
    // Allowlist rather than deleting known diagnostics: future profiling switches
    // must not silently contaminate ordinary timings. Do not serialize secrets.
    return {
        PATH: inherited.PATH ?? inherited.Path ?? "/usr/bin:/bin",
        ...(inherited.SystemRoot ? { SystemRoot: inherited.SystemRoot } : {}),
        HOME: home,
        USERPROFILE: home,
        TMPDIR: join(home, "tmp"),
        TMP: join(home, "tmp"),
        TEMP: join(home, "tmp"),
        LANG: "C.UTF-8",
        LC_ALL: "C.UTF-8",
        TZ: "UTC",
        NONA_CACHE: "0",
        NONA_CACHE_DIR: cache,
        SCALE: profile.scale,
    };
}

function treeHashes(root, subdirectory) {
    const result = {};
    const walk = (dir) => {
        for (const entry of readdirSync(join(root, dir), {
            withFileTypes: true,
        }).sort((a, b) => a.name.localeCompare(b.name))) {
            const file = `${dir}/${entry.name}`;
            if (entry.isSymbolicLink())
                throw new Error(`Materialized tool files required: ${file}`);
            if (entry.isDirectory()) walk(file);
            else result[file] = hash(readFileSync(join(root, file)));
        }
    };
    walk(subdirectory);
    return result;
}

export function provenance(root) {
    const sha = git(root, "rev-parse", "HEAD");
    const files = git(
        root,
        "ls-files",
        "src",
        "scripts/bootstrap-selfhost.mjs",
        "scripts/build.mjs",
        "package.json",
        "package-lock.json",
    )
        .split("\n")
        .filter(Boolean);
    return {
        root,
        sha,
        url: `https://github.com/nona-friends/nona/commit/${sha}`,
        status: git(root, "status", "--porcelain"),
        sourceHashes: Object.fromEntries(
            files.map((f) => [f, hash(readFileSync(join(root, f)))]),
        ),
        toolHashes: {
            "dist/cli.js": hash(readFileSync(join(root, "dist/cli.js"))),
            ...treeHashes(root, "dist/src"),
        },
        diff: git(
            root,
            "diff",
            "HEAD",
            "--",
            "src",
            "scripts/bootstrap-selfhost.mjs",
            "package.json",
            "package-lock.json",
        ),
    };
}

function driverProvenance() {
    const sha = git(driverRoot, "rev-parse", "HEAD");
    const files = [
        "bench/regression/run.mjs",
        "bench/regression/process.mjs",
        "bench/regression/protocol.mjs",
        "bench/regression/comparison.mjs",
        "bench/regression/workloads.mjs",
        "bench/regression/http.mjs",
        "bench/regression/diagnostic.mjs",
        "bench/regression/fixtures/http-server.mjs",
        "bench/regression/fixtures/allocation-probe.cjs",
        "scripts/http-soak-support.mjs",
        "scripts/http-soak-smoke-policy.mjs",
        "bench/real/log-scan.js",
        "bench/compiler/run.mjs",
        "bench/compiler/measure.py",
        "bench/compiler/fixture.mjs",
        "bench/compiler/report.mjs",
        "bench/compiler/prepare.mjs",
        "bench/lib/stats.mjs",
    ];
    return {
        sha,
        url: `https://github.com/nona-friends/nona/commit/${sha}`,
        status: git(driverRoot, "status", "--porcelain"),
        hashes: Object.fromEntries(
            files.map((f) => [f, hash(readFileSync(join(driverRoot, f)))]),
        ),
        node: {
            path: process.execPath,
            version: process.version,
            sha256: hash(readFileSync(process.execPath)),
        },
        supervisor:
            process.platform === "linux"
                ? pythonProvenance()
                : {
                      availability: "unavailable",
                      reason: "Linux wait4 supervisor required",
                  },
    };
}

function pythonProvenance() {
    const [path, version] = execFileSync(
        "python3",
        ["-I", "-c", "import sys;print(sys.executable);print(sys.version)"],
        { encoding: "utf8", timeout: 10000 },
    )
        .trim()
        .split("\n");
    return {
        path,
        version,
        sha256: hash(readFileSync(path)),
        command: ["python3", "bench/compiler/measure.py"],
        environment: Object.fromEntries(
            Object.entries(process.env).filter(([key]) =>
                /^(PATH|PYTHON.*|LD_.*)$/.test(key),
            ),
        ),
    };
}

function validateOutput(workload, result, expectedCheck, repeated, profile) {
    if (!successful(result)) return false;
    if (workload.expected !== undefined)
        return result.stdout === workload.expected;
    const metrics = lastJson(result.stdout);
    const valid = (value) =>
        value &&
        Number.isFinite(value.check) &&
        value.check === expectedCheck &&
        workload.phases.every(
            (key) => Number.isFinite(value[key]) && value[key] >= 0,
        );
    if (!repeated) return valid(metrics);
    return (
        metrics?.check === expectedCheck &&
        metrics.iterations?.length ===
            profile.innerWarmups + profile.iterations &&
        metrics.iterations.every(
            (v, i) =>
                v.index === i &&
                v.warmup === i < profile.innerWarmups &&
                Number.isFinite(v.wallMs) &&
                v.wallMs >= 0 &&
                valid(v.result),
        )
    );
}

// A rejected adapter may have lost its supervisor while the child is alive.
// Keep the error on the attempted command, even for nested first invocations.
function supervised(measure) {
    return async (config) => {
        try {
            const result = await measure(config);
            if (result?.cleanupComplete === true) return result;
            return { ...result, cleanupComplete: false };
        } catch (error) {
            return { error: String(error), cleanupComplete: false };
        }
    };
}

export async function runSuite(options, dependencies = {}) {
    const profile = profiles[options.profile];
    if (!profile) throw new Error("Expected --profile pr or full");
    if (!options.base || !options.candidate || !options.out)
        throw new Error(
            "Explicit base, candidate and fresh output paths required",
        );
    const roots = {
        base: resolve(options.base),
        candidate: resolve(options.candidate),
    };
    if (roots.base === roots.candidate)
        throw new Error("Separate base/candidate checkouts required");
    if (
        !dependencies.measure &&
        (process.platform !== "linux" ||
            arch() !== "x64" ||
            process.env.GITHUB_ACTIONS !== "true" ||
            process.env.RUNNER_ENVIRONMENT !== "github-hosted")
    )
        throw new Error(
            "Substantial measurements require a Linux x64 GitHub-hosted runner",
        );
    const out = resolve(options.out);
    mkdirSync(dirname(out), { recursive: true });
    mkdirSync(out); // Atomic refusal of ANY reused output directory, even an empty one.
    const samplesFile = join(out, "samples.jsonl");
    writeFileSync(samplesFile, "");
    save(join(out, "environment.json"), {
        schemaVersion,
        phase: "preflight",
        complete: false,
        options,
    });
    const samples = [],
        failures = [];
    const hosted = hostedIdentity();
    const record = (sample) => {
        samples.push({
            schemaVersion,
            ...sample,
            profile: options.profile,
            hosted,
        });
        appendFileSync(samplesFile, JSON.stringify(samples.at(-1)) + "\n");
    };
    const now = dependencies.now ?? (() => performance.now());
    const deadline = now() + profile.budgetSeconds * 1000;
    const remaining = (limit = profile.timeoutSeconds) => {
        const seconds = Math.min(limit, (deadline - now()) / 1000);
        if (seconds <= 0) throw new Error("Profile wall budget exhausted");
        return seconds;
    };
    const measure = supervised(dependencies.measure ?? measureProcess);
    const rss = supervised(dependencies.measureRss ?? measureRss);
    const http = supervised(dependencies.measureHttp ?? measureHttp);
    const allocations = supervised(
        dependencies.runAllocationDiagnostic ?? runAllocationDiagnostic,
    );
    let environment, workloads, httpWorkloads, plan;
    const finish = (complete) => {
        const statistics = summarizeSamples(samples, plan);
        const report = {
            ...statistics,
            profile: options.profile,
            hosted,
            complete: complete && statistics.complete,
            failures,
            expectedSamples: environment?.plannedSamples ?? null,
            recordedSamples: samples.filter((s) => Number.isInteger(s.pair))
                .length,
            environment: "environment.json",
            revisions: environment?.revisions ?? null,
            driver: environment?.driver ?? null,
            workloads: workloads ?? [],
            httpWorkloads: httpWorkloads ?? [],
        };
        save(join(out, "summary.json"), report);
        if (environment)
            save(join(out, "environment.json"), {
                ...environment,
                complete: report.complete,
                updatedAt: new Date().toISOString(),
            });
        return report;
    };
    try {
        const revisions = Object.fromEntries(
            Object.entries(roots).map(([id, root]) => [
                id,
                (dependencies.provenance ?? provenance)(root),
            ]),
        );
        workloads = (dependencies.prepareWorkloads ?? prepareWorkloads)(
            join(out, "inputs"),
            options,
        );
        if (
            !workloads.length ||
            new Set(workloads.map((w) => w.id)).size !== workloads.length
        )
            throw new Error("Missing or duplicate workloads");
        const checkInputs =
            dependencies.verifyInputs ??
            (dependencies.prepareWorkloads ? () => {} : verifyInputs);
        checkInputs(workloads);
        httpWorkloads = (
            dependencies.prepareHttpWorkloads ?? prepareHttpWorkloads
        )(join(out, "http-inputs"));
        const checkHttpInputs = () => {
            for (const workload of httpWorkloads)
                for (const [file, expected] of Object.entries(
                    workload.inputHashes,
                ))
                    if (hash(readFileSync(file)) !== expected)
                        throw new Error(`Mismatched HTTP input: ${file}`);
        };
        checkHttpInputs();
        plan = suitePlan(
            workloads.map((w) => w.id),
            httpWorkloads.map((w) => w.id),
            profile,
        );
        const target = "linux-x64";
        const flags = ["--target", target];
        const states = {};
        for (const revision of ["base", "candidate"]) {
            const dir = join(out, revision),
                home = join(dir, "home");
            mkdirSync(join(home, "tmp"), { recursive: true });
            states[revision] = {
                dir,
                home,
                env: controlledEnvironment(join(dir, "cache"), home, profile),
                binaries: {},
                native: null,
            };
        }
        environment = {
            schemaVersion,
            complete: false,
            startedAt: new Date().toISOString(),
            profile: options.profile,
            mode: "reporting",
            revisions,
            driver: driverProvenance(),
            machine: {
                platform: process.platform,
                arch: arch(),
                release: release(),
                cpus: cpus().map((c) => c.model),
                memoryBytes: totalmem(),
            },
            hosted,
            protocol: {
                ...profile,
                flags,
                osCaches:
                    "uncontrolled: filesystem/page caches, CPU frequency, thermals and scheduling are not flushed or pinned",
                compilation:
                    "fresh process per build; disabled and revision/workload/compiler-specific retained disk caches; initial retained build seeds the cache as an excluded warm-up",
                timing: "spawn-to-exit hrtime milliseconds; first invocation per generated image retained separately, fresh-process warm-ups excluded; repeated in-process warm-ups retained",
                rss: "separate wait4 measurement; maximum individual process high-water mark, not simultaneous tree RSS",
                http: {
                    ...httpProfiles[options.profile],
                    responseValidation:
                        "every response: status, headers, exact bytes and soak JSON oracle",
                    order: "sequential alternating revision blocks; first request and warm-up excluded",
                    health: "separate RSS/resource diagnostic pass; short p99 observational",
                },
                diagnostics:
                    "separate images, hashes and samples; completed-allocation probes in ordinary and GC-stress modes; GC pauses unavailable without a validated compatible adapter; no diagnostic timing enters comparisons",
            },
            plannedSamples: plan.length,
            effectiveEnvironment: Object.fromEntries(
                Object.entries(states).map(([id, s]) => [id, s.env]),
            ),
            workloads,
            httpWorkloads,
        };
        save(join(out, "environment.json"), environment);
        finish(false);
        for (const revision of ["base", "candidate"])
            writeFileSync(
                join(out, `${revision}.diff`),
                revisions[revision].diff ?? "",
            );
        // Establish the same Node oracle for both revisions, before either compiler.
        for (const workload of workloads) {
            const config = {
                kind: "oracle",
                command: [process.execPath, workload.entry],
                cwd: join(out, "inputs"),
                env: states.base.env,
                directory: join(out, "oracles", workload.id),
                timeoutSeconds: remaining(),
            };
            const result = await measure(config);
            workload.expectedCheck =
                workload.expectedCheck ?? lastJson(result.stdout)?.check;
            const ok = validateOutput(
                workload,
                result,
                workload.expectedCheck,
                false,
                profile,
            );
            record({
                workload: workload.id,
                kind: "oracle",
                included: false,
                ok,
                driverSha: environment.driver.sha,
                inputHashes: workload.inputHashes,
                directory: config.directory,
                command: config.command,
                effectiveEnvironment: config.env,
                ...result,
            });
            if (!ok) throw new Error(`Node oracle failed: ${workload.id}`);
        }
        for (const event of plan) {
            const state = states[event.revision],
                root = roots[event.revision];
            const workload = [...workloads, ...httpWorkloads].find(
                (w) => w.id === event.workload,
            );
            const directory = join(
                state.dir,
                "attempts",
                `${event.pair}-${event.kind}`,
            );
            const cacheKey = `${event.workload ?? "bootstrap"}-${event.compiler?.replace(/-rss$/, "") ?? event.kind}-${event.cache}`;
            const cacheDir = join(state.dir, "caches", cacheKey);
            const cacheSnapshot = () =>
                existsSync(cacheDir)
                    ? treeHashes(state.dir, "caches/" + cacheKey)
                    : {};
            const cacheContentsBefore = cacheSnapshot();
            const cacheBefore =
                event.cache === "disabled"
                    ? "disabled"
                    : Object.keys(cacheContentsBefore).length
                      ? "retained"
                      : "empty";
            const env = {
                ...state.env,
                NONA_CACHE_DIR: cacheDir,
                NONA_CACHE: event.cache === "retained" ? "1" : "0",
            };
            let command,
                result,
                ok = false;
            let recorded = false;
            const sample = {
                ...event,
                effectiveEnvironment: env,
                cacheBefore,
                cacheContentsBefore,
                inputHashes: workload?.inputHashes ?? null,
                revisionSha: revisions[event.revision].sha,
                driverSha: environment.driver.sha,
                directory,
            };
            checkInputs(workloads);
            checkHttpInputs();
            try {
                if (event.kind === "http-build") {
                    const binary = join(state.dir, workload.id);
                    command = [
                        process.execPath,
                        join(root, "dist/cli.js"),
                        "build",
                        workload.entry,
                        "-o",
                        binary,
                        ...flags,
                        ...workload.flags,
                    ];
                    result = await measure({
                        ...event,
                        command,
                        cwd: root,
                        env,
                        directory,
                        timeoutSeconds: remaining(),
                    });
                    ok =
                        successful(result) &&
                        existsSync(binary) &&
                        statSync(binary).size > 0;
                    if (ok) {
                        result.binary = binary;
                        result.executableBytes = statSync(binary).size;
                        result.executableSha256 = hash(readFileSync(binary));
                        state.binaries[workload.id] = binary;
                    }
                } else if (
                    ["http-first", "http-timing", "http-health"].includes(
                        event.kind,
                    )
                ) {
                    const binary = state.binaries[workload.id];
                    if (!binary)
                        throw new Error(
                            "No HTTP executable after build failure",
                        );
                    command = [binary];
                    result = await http({
                        ...httpProfiles[options.profile],
                        ...event,
                        firstOnly: event.kind === "http-first",
                        health: event.kind === "http-health",
                        command,
                        cwd: join(out, "http-inputs"),
                        env,
                        directory,
                        timeoutSeconds: remaining(),
                    });
                    // The HTTP receipt's warmup is a phase object. Keep the
                    // plan's boolean warmup flag separate or every HTTP sample
                    // would be excluded from ordinary summaries as truthy.
                    result.httpWarmup = result.warmup;
                    result.warmup = false;
                    ok =
                        result.ok === true &&
                        result.cleanupComplete === true &&
                        !result.error &&
                        !result.crash &&
                        !result.timedOut &&
                        !result.interrupted?.length;
                    if (event.kind === "http-timing" && !event.diagnostic) {
                        result.throughput = result.measured?.throughput ?? null;
                        result.p50Ms = result.measured?.p50Ms ?? null;
                        result.p95Ms = result.measured?.p95Ms ?? null;
                        result.p99Ms = result.measured?.p99?.ms ?? null;
                    }
                } else if (event.kind === "allocations") {
                    result = await allocations({
                        ...event,
                        root,
                        entry: workload.entry,
                        cwd: join(out, "inputs"),
                        env,
                        directory,
                        timeoutSeconds: remaining(profile.timeoutSeconds),
                    });
                    ok =
                        unavailable(result) ||
                        (result.availability === "available" &&
                            Number.isSafeInteger(result.allocations) &&
                            result.allocations >= 0 &&
                            validateOutput(
                                workload,
                                { ...result, status: 0 },
                                workload.expectedCheck,
                                false,
                                profile,
                            ));
                } else if (event.kind === "gc-pauses") {
                    result = { ...gcPauseCapability(), cleanupComplete: true };
                    ok = unavailable(result);
                } else if (event.kind === "bootstrap") {
                    state.native = join(state.dir, "native", "nona");
                    command = [
                        process.execPath,
                        join(root, "scripts/bootstrap-selfhost.mjs"),
                        target,
                        state.native,
                        "--cli",
                    ];
                } else if (
                    event.kind.startsWith("compile-") ||
                    event.kind === "build-repeated"
                ) {
                    const native = event.kind.startsWith("compile-native");
                    if (native && !state.native)
                        throw new Error("Native CLI bootstrap unavailable");
                    const binary = join(
                        state.dir,
                        `${workload.id}-${event.kind}-${event.pair}`,
                    );
                    command = [
                        ...(native
                            ? [state.native]
                            : [process.execPath, join(root, "dist/cli.js")]),
                        "build",
                        event.kind === "build-repeated"
                            ? workload.repeatedEntry
                            : workload.entry,
                        "-o",
                        binary,
                        ...flags,
                    ];
                    result = await (
                        event.kind.endsWith("-rss") ? rss : measure
                    )({
                        ...event,
                        command,
                        cwd: root,
                        env,
                        directory,
                        timeoutSeconds: remaining(),
                    });
                    if (unavailable(result)) {
                        record({ ...sample, command, ...result, ok: false });
                        continue;
                    }
                    ok = successful(result) && existsSync(binary);
                    if (ok) {
                        result.executableBytes = statSync(binary).size;
                        if (result.executableBytes === 0)
                            throw new Error("Generated executable is empty");
                        result.executableSha256 = hash(readFileSync(binary));
                        result.binary = binary;
                        const firstConfig = {
                            ...event,
                            kind: "first-invocation",
                            command: [binary],
                            cwd: join(out, "inputs"),
                            env,
                            directory: directory + "-first",
                            timeoutSeconds: remaining(),
                        };
                        const first = await measure(firstConfig);
                        const firstOk = validateOutput(
                            workload,
                            first,
                            workload.expectedCheck,
                            event.kind === "build-repeated",
                            profile,
                        );
                        record({
                            ...sample,
                            ...firstConfig,
                            effectiveEnvironment: env,
                            parentKind: event.kind,
                            parentPair: event.pair,
                            pair: null,
                            included: false,
                            ...first,
                            ok: firstOk,
                        });
                        result.firstInvocation = {
                            directory: firstConfig.directory,
                            ok: firstOk,
                            wallMs: first.wallMs,
                        };
                        if (!firstOk) ok = false;
                        if (
                            first.cleanupComplete === false ||
                            first.interrupted?.length
                        ) {
                            result.cleanupComplete = false;
                            result.error =
                                "First invocation interrupted or cleanup incomplete";
                        }
                        if (
                            firstOk &&
                            event.cache === "disabled" &&
                            ["compile-node", "build-repeated"].includes(
                                event.kind,
                            )
                        ) {
                            const role =
                                event.kind === "build-repeated"
                                    ? "repeated"
                                    : "ordinary";
                            state.binaries[`${workload.id}/${role}`] = binary;
                        }
                    }
                } else {
                    const binary =
                        state.binaries[
                            `${workload.id}/${event.kind === "in-process" ? "repeated" : "ordinary"}`
                        ];
                    if (!binary)
                        throw new Error("No validated executable for workload");
                    command = [binary];
                }
                if (!result) {
                    const config = {
                        ...event,
                        command,
                        cwd:
                            event.kind === "bootstrap"
                                ? root
                                : join(out, "inputs"),
                        env,
                        directory,
                        timeoutSeconds: remaining(
                            event.kind === "bootstrap"
                                ? 900
                                : profile.timeoutSeconds,
                        ),
                    };
                    result = await (event.kind === "rss" ? rss : measure)(
                        config,
                    );
                    ok =
                        unavailable(result) ||
                        (event.kind === "bootstrap"
                            ? successful(result) && existsSync(state.native)
                            : validateOutput(
                                  workload,
                                  result,
                                  workload.expectedCheck,
                                  event.kind === "in-process",
                                  profile,
                              ));
                    if (event.kind === "bootstrap") {
                        if (ok) {
                            result.nativeCliSha256 = hash(
                                readFileSync(state.native),
                            );
                            revisions[event.revision].nativeCli = {
                                path: state.native,
                                sha256: result.nativeCliSha256,
                                bootstrapDirectory: directory,
                            };
                        } else state.native = null;
                    }
                }
                const metrics = lastJson(result.stdout);
                const phases = Object.fromEntries(
                    (workload?.phases ?? [])
                        .map((key) => [key, metrics?.[key]])
                        .filter(([, value]) => Number.isFinite(value)),
                );
                record({
                    ...sample,
                    command,
                    ...result,
                    ok,
                    phases,
                    iterations: metrics?.iterations ?? null,
                    cacheContentsAfter: cacheSnapshot(),
                });
                recorded = true;
                if (!ok)
                    failures.push({
                        revision: event.revision,
                        workload: event.workload,
                        kind: event.kind,
                        directory,
                    });
                if (
                    result.interrupted?.length ||
                    result.cleanupComplete === false
                )
                    throw new Error(
                        "Interrupted measurement or incomplete process cleanup",
                    );
                if (profile.native && event.kind === "bootstrap" && !ok)
                    throw new Error("Required native CLI bootstrap failed");
            } catch (error) {
                // Completed results were already recorded. Preserve setup/spawn failures too.
                if (!recorded)
                    record({
                        ...sample,
                        command: command ?? null,
                        ...result,
                        ok: false,
                        error: result?.error ?? String(error),
                        setupError: String(error),
                        availability: "failed",
                    });
                failures.push({
                    revision: event.revision,
                    workload: event.workload,
                    kind: event.kind,
                    error: String(error),
                });
                if (
                    result?.interrupted?.length ||
                    result?.cleanupComplete === false ||
                    event.kind === "bootstrap" ||
                    now() >= deadline
                )
                    throw error;
            }
        }
        checkInputs(workloads);
        checkHttpInputs();
        // Detect compiler/source/tool mutation while measuring, as well as input mutation.
        for (const [id, root] of Object.entries(roots)) {
            const after = (dependencies.provenance ?? provenance)(root);
            if (
                after.sha !== revisions[id].sha ||
                JSON.stringify(after.sourceHashes) !==
                    JSON.stringify(revisions[id].sourceHashes) ||
                JSON.stringify(after.toolHashes) !==
                    JSON.stringify(revisions[id].toolHashes)
            )
                throw new Error(
                    `${id} source/tool provenance changed during measurement`,
                );
        }
        const afterDriver = driverProvenance();
        if (
            afterDriver.sha !== environment.driver.sha ||
            JSON.stringify(afterDriver.hashes) !==
                JSON.stringify(environment.driver.hashes) ||
            JSON.stringify(afterDriver.node) !==
                JSON.stringify(environment.driver.node) ||
            JSON.stringify(afterDriver.supervisor) !==
                JSON.stringify(environment.driver.supervisor)
        )
            throw new Error(
                "Driver/tool provenance changed during measurement",
            );
        return finish(failures.length === 0);
    } catch (error) {
        failures.push({ error: String(error) });
        // Invalid manifest/preflight is a caller error; measurements retain partial results.
        if (!environment) {
            save(join(out, "environment.json"), {
                schemaVersion,
                phase: "preflight",
                complete: false,
                options,
                error: String(error),
            });
            finish(false);
            throw error;
        }
        return finish(false);
    }
}

export function parseOptions(args) {
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
        const key = args[i]?.slice(2);
        if (
            !args[i]?.startsWith("--") ||
            !["base", "candidate", "out", "profile", "acorn"].includes(key) ||
            options[key] !== undefined ||
            !args[i + 1] ||
            args[i + 1].startsWith("--")
        )
            throw new Error(
                "Usage: node bench/regression/run.mjs --base PATH --candidate PATH --out NEW_PATH --profile pr|full [--acorn acorn@8.18.0/dist/acorn.mjs]",
            );
        options[key] = args[i + 1];
    }
    return options;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    try {
        if (process.argv[2] === "--timing-child") {
            await measureDirect(
                JSON.parse(readFileSync(process.argv[3], "utf8")),
            );
        } else {
            const result = await runSuite(parseOptions(process.argv.slice(2)));
            if (!result.complete) process.exitCode = 1;
        }
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    }
}
