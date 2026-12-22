// Hosted-only focused companion to bench/report.mjs, not a replacement protocol.
import { execFileSync } from "node:child_process";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { machine } from "../bench/lib/measure.mjs";
import { lastJson } from "../bench/lib/stats.mjs";
import {
    machineIdentity,
    hashFile,
    readConfig,
} from "./http-soak-evidence.mjs";
import {
    arms,
    gcProfileSoakEnv as soakEnv,
    workloads,
    order,
    checkedProfile,
    profileSummary,
    workloadCheck,
    validateHttp,
    comparisons,
    markdown,
    runBounded,
} from "./gc-profile-bench-support.mjs";

export const prechangeCommit = "1723aaec6aeee6afc36de716789e64e094172291";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const json = (path, value) =>
    writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
const git = (args, cwd = root) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"])
    process.once(sig, () => controller.abort());

export async function main(args = process.argv.slice(2)) {
    if (
        process.env.GITHUB_ACTIONS !== "true" ||
        process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
        process.platform !== "linux" ||
        process.arch !== "x64"
    )
        throw new Error(
            "GC profile measurements require a GitHub-hosted Linux x64 runner",
        );
    const options = {
        out: "work/gc-profile",
        "baseline-root": "work/gc-baseline",
        runs: "3",
        scale: "1",
    };
    for (let i = 0; i < args.length; i += 2) {
        const key = args[i].slice(2);
        if (
            !args[i].startsWith("--") ||
            !Object.hasOwn(options, key) ||
            !args[i + 1]
        )
            throw new Error("Unknown/missing option " + args[i]);
        options[key] = args[i + 1];
    }
    const runs = Number(options.runs),
        scale = Number(options.scale);
    if (
        !Number.isInteger(runs) ||
        runs < 3 ||
        runs > 6 ||
        !Number.isFinite(scale) ||
        scale <= 0 ||
        scale > 1
    )
        throw new Error("Expected 3–6 rounds and 0 < SCALE <= 1");
    const out = resolve(root, options.out),
        baseline = resolve(root, options["baseline-root"]);
    for (const path of [out, baseline]) {
        const rel = relative(root, path);
        if (!rel || rel.startsWith("..") || isAbsolute(rel))
            throw new Error("Benchmark paths must stay inside this checkout");
    }
    if (existsSync(out))
        throw new Error("Refusing to reuse benchmark output directory");
    const sourceCommit = git(["rev-parse", "HEAD"]);
    const expectedCommit =
        process.env.GC_PROFILE_SOURCE_COMMIT ?? process.env.GITHUB_SHA;
    if (sourceCommit !== expectedCommit)
        throw new Error("Checkout does not match the workflow source commit");
    if (
        git(["status", "--porcelain", "--untracked-files=no"]) ||
        git(["status", "--porcelain", "--untracked-files=no"], baseline)
    )
        throw new Error(
            "Benchmark compilers must be clean committed checkouts",
        );
    if (git(["rev-parse", "HEAD"], baseline) !== prechangeCommit)
        throw new Error(
            "Baseline is not the pinned pre-profiler source commit",
        );
    git(["merge-base", "--is-ancestor", prechangeCommit, sourceCommit]);
    const settings = {
        runs,
        scale,
        warmupProcesses: 1,
        order: "rotating baseline/off/on; one process at a time",
        http: {
            config: readConfig(soakEnv, false),
            seed: 722,
            mix: {
                text: 35,
                json: 28,
                big: 5,
                echo: 12,
                close: 10,
                slow: 4,
                missing: 3,
                throw: 3,
            },
        },
        profiler: {
            format: 2,
            timer: "QPC ABI, Linux monotonic adapter; actual Hz in each profile",
            eventCapacity: 4096,
            lifetimeCapacity: 4096,
            allocationLatencyCapacity: 1024,
            storageEpochCapacity: 256,
            sampling: "bounded prefix, counters continue after saturation",
            output: "exit hook after measured load; end-to-end elapsed includes profiler output",
            phaseTiming:
                "excludes heap snapshots/survival/copying/output, includes clocks and in-phase bookkeeping",
        },
    };
    mkdirSync(out, { recursive: true });
    const report = {
        schema: "nona.gc-profile.bench",
        version: 1,
        complete: false,
        date: new Date().toISOString(),
        sourceCommit,
        sourceUrl: `https://github.com/nona-friends/nona/commit/${sourceCommit}`,
        baselineCommit: prechangeCommit,
        baselineUrl: `https://github.com/nona-friends/nona/commit/${prechangeCommit}`,
        runUrl: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT,
        machine: { ...machineIdentity(), ...machine() },
        runner: Object.fromEntries(
            [
                "RUNNER_ENVIRONMENT",
                "RUNNER_OS",
                "RUNNER_ARCH",
                "ImageOS",
                "ImageVersion",
            ].map((key) => [key, process.env[key] ?? null]),
        ),
        toolchain: {
            node: process.version,
            nodeSha256: hashFile(process.execPath),
            timeSha256: hashFile("/usr/bin/time"),
            compilers: {},
        },
        settings,
        workloads: {},
        builds: {},
        rows: [],
    };
    const save = () => json(join(out, "report.json"), report);
    const attempt = async (label, command, cmdArgs, extra = {}) => {
        const result = await runBounded(command, cmdArgs, {
            signal: controller.signal,
            ...extra,
        });
        json(join(out, label + ".process.json"), {
            command,
            args: cmdArgs,
            ...result,
        });
        if (
            result.code !== 0 ||
            result.signal ||
            result.timedOut ||
            result.aborted ||
            result.overflow
        )
            throw new Error(`Failed bounded process: ${label}`);
        return result;
    };
    try {
        if (!report.toolchain.timeSha256)
            throw new Error("GNU time is required for peak RSS");
        for (const [arm, checkout] of [
            ["baseline", baseline],
            ["current", root],
        ]) {
            const pkg = JSON.parse(
                readFileSync(join(checkout, "package.json")),
            );
            report.toolchain.compilers[arm] = {
                sourceCommit:
                    arm === "baseline" ? prechangeCommit : sourceCommit,
                entrySha256: hashFile(join(checkout, "dist/src/cli.js")),
                lockSha256: hashFile(join(checkout, "package-lock.json")),
                cache: "disabled (NONA_CACHE=0)",
                typescript: JSON.parse(
                    readFileSync(
                        join(checkout, "node_modules/typescript/package.json"),
                    ),
                ).version,
                version: pkg.version,
            };
            if (!report.toolchain.compilers[arm].entrySha256)
                throw new Error("Missing built compiler");
        }
        for (const [name, workload] of Object.entries(workloads)) {
            const source = join(root, workload.source);
            report.workloads[name] = { ...workload, sha256: hashFile(source) };
            copyFileSync(
                source,
                join(out, name + (workload.module ? ".mjs" : ".js")),
            );
            report.builds[name] = {};
            for (const arm of arms) {
                const image = join(out, `${name}-${arm}`),
                    profile = join(out, `${name}.active.bin`);
                const compiler = join(
                    arm === "baseline" ? baseline : root,
                    "dist/cli.js",
                );
                const commandArgs = [
                    compiler,
                    "build",
                    source,
                    "-o",
                    image,
                    "--target",
                    "linux-x64",
                    ...(workload.module ? ["--module"] : []),
                    ...(arm === "on" ? ["--gc-profile", profile] : []),
                ];
                await attempt(
                    `build-${name}-${arm}`,
                    process.execPath,
                    commandArgs,
                    { cwd: root, env: { NONA_CACHE: "0" } },
                );
                report.builds[name][arm] = {
                    image,
                    sha256: hashFile(image),
                    bytes: statSync(image).size,
                    compilerCommit:
                        arm === "baseline" ? prechangeCommit : sourceCommit,
                    commandArgs,
                };
            }
        }
        save();
        for (const name of Object.keys(workloads)) {
            // HTTP has its own two-minute warm-up on every process. The finite
            // workloads follow bench/report.mjs: one discarded warm-up per arm.
            for (let round = name === "http" ? 0 : -1; round < runs; round++) {
                for (const arm of order(Math.max(0, round))) {
                    if (controller.signal.aborted)
                        throw new Error("Benchmark interrupted");
                    const label = `${name}-${round < 0 ? "warmup" : round}-${arm}`;
                    console.log(label);
                    const runDir = join(out, label),
                        cwd = join(runDir, "cwd");
                    mkdirSync(cwd, { recursive: true }); // json-big writes ../build, inside this run.
                    const profilePath = join(out, `${name}.active.bin`);
                    rmSync(profilePath, { force: true });
                    const image = report.builds[name][arm].image;
                    let result,
                        rssBytes,
                        http = null,
                        shutdown = null,
                        check = null;
                    if (name === "http") {
                        const soakOut = join(runDir, "soak");
                        result = await attempt(
                            label,
                            process.execPath,
                            [
                                join(root, "scripts/http-soak.mjs"),
                                "--out",
                                soakOut,
                            ],
                            {
                                cwd: root,
                                timeoutMs: 17 * 60000,
                                env: {
                                    ...soakEnv,
                                    SCALE: String(scale),
                                    NONA_SOAK_SERVER: image,
                                    NONA_SOAK_SOURCE_COMMIT:
                                        report.builds[name][arm].compilerCommit,
                                },
                            },
                        );
                        const soak = JSON.parse(
                            readFileSync(join(soakOut, "http-soak.json")),
                        );
                        http = validateHttp(
                            soak,
                            settings.http,
                            report.workloads.http.sha256,
                            report.builds.http[arm].sha256,
                            report.builds.http[arm].compilerCommit,
                        );
                        shutdown = soak.shutdown;
                        rssBytes = Math.max(
                            ...soak.samples.map((s) =>
                                Math.max(s.maxRss ?? 0, s.rss ?? 0),
                            ),
                        );
                    } else {
                        const rssFile = join(runDir, "time.txt");
                        result = await attempt(
                            label,
                            "/usr/bin/time",
                            ["-f", "%M", "-o", rssFile, image],
                            {
                                cwd,
                                env: { SCALE: String(scale) },
                                timeoutMs: 10 * 60000,
                            },
                        );
                        rssBytes =
                            Number(readFileSync(rssFile, "utf8").trim()) * 1024;
                        check = workloadCheck(result.stdout);
                        if (name === "json-big") {
                            check.fileSha256 = hashFile(
                                join(runDir, "build/json-big.json"),
                            );
                            if (!check.fileSha256)
                                throw new Error("Missing json-big file");
                        }
                    }
                    const row = {
                        workload: name,
                        arm,
                        round,
                        warmup: round < 0,
                        ...result,
                        rssBytes,
                        check,
                        http,
                        shutdown,
                        metrics:
                            name === "http" ? null : lastJson(result.stdout),
                        throughput:
                            name === "http"
                                ? {
                                      unit: "successful requests/s",
                                      value: http.successfulRps,
                                  }
                                : {
                                      unit:
                                          name === "gc"
                                              ? "loop iterations/s"
                                              : "records/s",
                                      value:
                                          Math.max(
                                              1,
                                              Math.round(
                                                  (name === "gc"
                                                      ? 5000000
                                                      : 100000) * scale,
                                              ),
                                          ) / result.wallSeconds,
                                  },
                        stdoutSha256: null,
                        profile: null,
                    };
                    writeFileSync(join(runDir, "stdout.txt"), result.stdout);
                    row.stdoutSha256 = hashFile(join(runDir, "stdout.txt"));
                    if (arm === "on") {
                        const bytes = readFileSync(profilePath); // Missing exit output is a hard failure.
                        const p = checkedProfile(bytes);
                        const parsed = join(runDir, "profile.json");
                        json(parsed, p);
                        renameSync(profilePath, join(runDir, "profile.bin"));
                        row.profile = {
                            path: label + "/profile.bin",
                            sha256: hashFile(join(runDir, "profile.bin")),
                            outputBytes: bytes.length,
                            frequencyHz: p.frequencyHz,
                            ...profileSummary(p),
                        };
                    } else if (existsSync(profilePath))
                        throw new Error(
                            "Diagnostics-off build produced a profile",
                        );
                    report.rows.push(row);
                    save();
                }
            }
        }
        report.comparisons = comparisons(report.rows, report.builds, runs);
        report.complete = true;
        save();
        writeFileSync(join(out, "report.md"), markdown(report));
    } catch (error) {
        report.complete = false;
        rmSync(join(out, "report.md"), { force: true });
        report.failure = { message: error.message, stack: error.stack };
        save();
        throw error;
    } finally {
        const sums = [];
        const walk = (dir) => {
            for (const e of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, e.name);
                if (e.isDirectory()) walk(path);
                else if (e.name !== "SHA256SUMS")
                    sums.push(
                        `${hashFile(path)}  ${path.slice(out.length + 1).replaceAll("\\", "/")}`,
                    );
            }
        };
        walk(out);
        writeFileSync(join(out, "SHA256SUMS"), sums.sort().join("\n") + "\n");
    }
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    main().catch((error) => {
        console.error(error.stack ?? error);
        process.exitCode = 1;
    });
}
