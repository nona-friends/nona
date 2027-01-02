import {
    readFileSync,
    writeFileSync,
    appendFileSync,
    existsSync,
    mkdirSync,
    rmSync,
    chmodSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { fileURLToPath } from "node:url";
import { supportedContract } from "./test262-audit-config.mjs";
import {
    validatePlan,
    digest,
    hostedExecution,
    verifyHosted,
} from "./test262-audit-plan.mjs";
import { spawnSync } from "node:child_process";
import {
    caseToken,
    compilerOptions,
    returnedResult,
    validAdapterResult,
} from "./test262-audit-outcomes.mjs";
import {
    attemptStart,
    attemptFinish,
    makeReport,
    atomicJSON,
} from "./test262-audit-reports.mjs";
import {
    sha256,
    gitSources,
    boundedProcess,
    compileOutcome,
    runtimeOutcome,
    verifyBuild,
    requireCleanAuditSource,
    prepareEvidence,
    treeHashes,
    freezeToolchain,
} from "./test262-audit-helpers.mjs";

const project = fileURLToPath(new URL("..", import.meta.url));
const supportedEnvironment = [
    "NONA_NO_ARRAY_PIPELINES",
    "NONA_NO_BUILTIN_PRUNING",
    "NONA_NO_INLINE",
    "NONA_DEBUG_FAIL_PHASE",
    "NONA_SHAPE_STATS",
    "NONA_FN_NAMES",
];

// Environment keys are case-insensitive on Windows. Strip aliases before
// assigning canonical keys so spawn cannot choose an inherited value instead.
export function auditEnvironment(parent = process.env) {
    const env = {};
    const supported = {};
    for (const [key, value] of Object.entries(parent)) {
        const canonical = key.toUpperCase();
        if (supportedEnvironment.includes(canonical) && value !== undefined) {
            if (
                Object.hasOwn(supported, canonical) &&
                supported[canonical] !== value
            )
                throw Error(
                    `Conflicting audit environment aliases: ${canonical}`,
                );
            supported[canonical] = value;
        } else if (
            !/^(NONA_|NODE_OPTIONS$|NODE_V8_COVERAGE$|TZ$|LANG$|LC_)/.test(
                canonical,
            )
        ) {
            env[key] = value;
        }
    }
    return {
        ...env,
        ...supported,
        NONA_CACHE: "0",
        TZ: "UTC",
        LANG: "C",
        LC_ALL: "C",
        // Node re-injects parent coverage when this own property is missing.
        // An explicit undefined blocks that injection and is omitted at spawn.
        NODE_V8_COVERAGE: undefined,
    };
}

// Record only controlled settings, never unrelated host variables or secrets.
// null means absent in the effective child environment, not an empty value.
export function auditEnvironmentProvenance(env) {
    return Object.fromEntries(
        [
            ...supportedEnvironment,
            "NONA_CACHE",
            "NONA_GC_STRESS",
            "NODE_OPTIONS",
            "NODE_V8_COVERAGE",
            "TZ",
            "LANG",
            "LC_ALL",
        ].map((key) => [key, env[key] ?? null]),
    );
}

const list = (value = "") =>
    value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
function timeout(name, fallback) {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > 600000)
        throw Error(`${name} must be an integer from 1 to 600000`);
    return value;
}

export function auditSettings(env = process.env) {
    if (
        env.TEST262_TYPEDARRAY_PART ||
        (env.TEST262_JOBS && env.TEST262_JOBS !== "1")
    )
        throw Error(
            "Supported-contract audit requires sequential execution; partition using explicit group/path selections",
        );
    const excludeFeatures = list(env.TEST262_EXCLUDE_FEATURES);
    if (excludeFeatures.includes("post-es2020"))
        throw Error(
            "Supported-contract audit does not accept the stale post-es2020 macro",
        );
    const group = process.argv[2] || "";
    if (
        group &&
        (!/^[A-Za-z0-9_./-]+$/.test(group) ||
            group.includes("..") ||
            group.startsWith("/"))
    )
        throw Error("Invalid Test262 group");
    return {
        group,
        pathFilter: env.TEST262_PATH_FILTER || "",
        excludePathFilters: [
            ...list(env.TEST262_EXCLUDE_PATH_FILTER),
            ...list(env.TEST262_EXCLUDE_PATH_FILTERS),
        ],
        excludeFeatures,
        directOnly: env.TEST262_DIRECT_ONLY === "1",
        fileList: env.TEST262_FILE_LIST
            ? readFileSync(resolve(env.TEST262_FILE_LIST), "utf8")
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .sort()
            : null,
    };
}

export function auditSelection(filters, env = process.env) {
    if (!env.TEST262_SELECTION) {
        if (env.TEST262_SHARD !== undefined || env.TEST262_SELECTION_SHA256)
            throw Error("Shard requires frozen selection");
        if (!filters.group && !filters.pathFilter && !filters.fileList)
            throw Error(
                "Full audit requires an approved frozen selection on GitHub-hosted runners. Scope validation by group, path or file list.",
            );
        return;
    }
    verifyHosted(env);
    if (
        env.GITHUB_ACTIONS !== "true" ||
        env.GITHUB_REPOSITORY !== "nona-friends/nona" ||
        env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
        env.GITHUB_ACTOR !== "40oleg" ||
        env.GITHUB_TRIGGERING_ACTOR !== "40oleg" ||
        !env.GITHUB_WORKFLOW_REF?.startsWith(
            "nona-friends/nona/.github/workflows/test262-audit.yml@",
        )
    )
        throw Error("Owner dispatch of the hosted audit workflow required");
    // The launcher supplies a checksum for transport. Approval comes from the
    // original dispatch inputs, independently of the child process arguments.
    const { inputs } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
    const bytes = readFileSync(resolve(env.TEST262_SELECTION));
    const plan = validatePlan(JSON.parse(bytes));
    if (
        inputs?.mode !== "execute-candidate" ||
        inputs.compiler_sha !== plan.compiler ||
        inputs.test262_sha !== plan.test262 ||
        env.GITHUB_SHA !== plan.tooling ||
        inputs.selection_sha256 !== digest(bytes) ||
        env.TEST262_SELECTION_SHA256 !== inputs.selection_sha256 ||
        !equal(filters, plan.filters)
    )
        throw Error("Frozen selection does not match candidate approval");
    const index = Number(env.TEST262_SHARD);
    if (
        !Number.isInteger(index) ||
        String(index) !== env.TEST262_SHARD ||
        index < 0 ||
        index >= plan.shards
    )
        throw Error("Invalid audit shard index");
    return { plan, index, execution: hostedExecution(env) };
}

export function runAudit() {
    if (
        process.arch !== "x64" ||
        !["win32", "linux"].includes(process.platform)
    )
        throw Error("Audit requires native Windows x64 or Linux x64");
    const filters = auditSettings();
    const hosted = auditSelection(filters);
    if (
        Object.entries(process.env).some(
            ([key, value]) => key.toUpperCase() === "NODE_OPTIONS" && value,
        )
    )
        throw Error(
            "Audit cannot verify NODE_OPTIONS preloads in its parent process",
        );
    const env = auditEnvironment();
    const settings = {
        compileTimeout: timeout("TEST262_COMPILE_TIMEOUT_MS", 60000),
        runtimeTimeout: timeout("TEST262_RUNTIME_TIMEOUT_MS", 30000),
        target: process.platform === "linux" ? "linux-x64" : "win32-x64",
        gcStress: process.env.TEST262_GC_STRESS === "1",
        fullRuntime: process.env.TEST262_FULL_RUNTIME === "1",
        unhandledRejections: "ignore",
        async: true,
        jobs: 1,
        timeZone: "UTC",
        locale: "C",
        canBlock: true,
        environment: auditEnvironmentProvenance(env),
        cache: false,
        outputCapture: "untruncated-files",
        deleteBinaries: true,
    };
    requireCleanAuditSource(project);
    const compilerRoot = resolve(process.env.TEST262_COMPILER_ROOT || project);
    requireCleanAuditSource(compilerRoot);
    const build = verifyBuild(
        compilerRoot,
        JSON.parse(
            readFileSync(join(compilerRoot, "dist/test262-build.json"), "utf8"),
        ),
    );
    const source = gitSources(
        resolve(process.env.TEST262_ROOT || "work/test262"),
        supportedContract.revision,
    );
    const report = resolve(
        process.env.TEST262_REPORT || "work/test262-supported-contract.json",
    );
    const progress = resolve(
        process.env.TEST262_PROGRESS_LOG || report + ".progress",
    );
    const evidence = report + ".inputs";
    const tools = Object.fromEntries(
        [
            "test262-smoke.mjs",
            "test262-host.mjs",
            "test262-audit-config.mjs",
            "test262-audit-helpers.mjs",
            "test262-audit-outcomes.mjs",
            "test262-audit-runner.mjs",
            "test262-audit-compile.mjs",
            "test262-audit-reports.mjs",
            "test262-audit-plan.mjs",
        ].map((name) => [
            name,
            sha256(readFileSync(join(project, "scripts", name))),
        ]),
    );
    tools.yaml = treeHashes(project, "node_modules/yaml");
    const toolingRun = spawnSync("git", ["-C", project, "rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
    });
    if (toolingRun.status !== 0)
        throw Error("Cannot identify audit tooling revision");
    const toolingRevision = toolingRun.stdout.trim();
    if (hosted) {
        const { plan } = hosted;
        if (
            plan.compiler !== build.revision ||
            plan.tooling !== toolingRevision
        )
            throw Error("Frozen selection compiler/tooling mismatch");
        if (
            plan.execution.node !== process.version ||
            Object.entries(plan.execution).some(
                ([key, value]) => key !== "node" && settings[key] !== value,
            )
        )
            throw Error("Frozen selection execution settings mismatch");
    }
    const base = {
        config: supportedContract,
        compiler: build,
        test262: { revision: source.revision, blobs: source.blobs },
        tools,
        toolingRevision,
        ...(hosted
            ? {
                  selection: {
                      hash: process.env.TEST262_SELECTION_SHA256,
                      shards: hosted.plan.shards,
                  },
              }
            : {}),
        node: {
            version: process.version,
            versions: process.versions,
            executableHash: sha256(readFileSync(process.execPath)),
            execArgv: process.execArgv,
        },
        platform: process.platform,
        arch: process.arch,
        filters,
        settings,
    };
    const {
        header,
        filesPath,
        filesHash,
        cases,
        results,
        snapshot,
        provenance,
        events,
        attempts,
    } = prepareEvidence(
        evidence,
        progress,
        source,
        base,
        filters,
        report,
        hosted,
    );
    const toolchain = join(evidence, "toolchain");
    const nodeName = process.platform === "win32" ? "node.exe" : "node";
    const toolHashes = {
        ...build.outputs,
        ...Object.fromEntries(
            Object.entries(tools)
                .filter(([name]) => name !== "yaml")
                .map(([name, hash]) => ["scripts/" + name, hash]),
        ),
        ...tools.yaml,
        "package.json": build.inputs["package.json"],
        [nodeName]: base.node.executableHash,
    };
    freezeToolchain(project, toolchain, toolHashes, {
        [nodeName]: process.execPath,
        ...Object.fromEntries(
            Object.keys(build.outputs).map((path) => [
                path,
                join(compilerRoot, path),
            ]),
        ),
        "package.json": join(compilerRoot, "package.json"),
    });
    const manifest = { header, provenance, cases };
    const reruns = process.env.TEST262_RERUN_IDS
        ? readFileSync(resolve(process.env.TEST262_RERUN_IDS), "utf8")
              .split(/\r?\n/)
              .filter(Boolean)
        : [];
    if (
        new Set(reruns).size !== reruns.length ||
        reruns.some((id) => !cases.some((row) => row.id === id))
    )
        throw Error("Unknown or duplicate explicit rerun case IDs");
    const save = (event) => {
        appendFileSync(progress, JSON.stringify(event) + "\n");
        events.push(event);
    };
    try {
        for (const row of cases) {
            if (results.has(row.id) && !reruns.includes(row.id)) continue;
            const sequence = attempts.filter((a) => a.id === row.id).length + 1;
            const start = attemptStart(header, row.id, sequence);
            save(start);
            try {
                if (row.reasons.length) {
                    save(
                        attemptFinish(start, {
                            ...row,
                            outcome: "skip",
                            phase: "selection",
                        }),
                    );
                    continue;
                }
                const scratch = join(evidence, "attempts", start.attempt);
                mkdirSync(scratch, { recursive: true });
                const token = caseToken(header, row);
                const image = join(
                    scratch,
                    "case" + (process.platform === "win32" ? ".exe" : ""),
                );
                const resultPath = join(scratch, "compiled.json");
                const requestPath = join(scratch, "request.json");
                rmSync(resultPath, { force: true });
                rmSync(image, { force: true });
                const request = JSON.stringify({
                    row,
                    attempt: start.attempt,
                    snapshot,
                    filesPath,
                    filesHash,
                    options: compilerOptions(settings),
                    token,
                    image,
                    result: resultPath,
                });
                writeFileSync(requestPath, request);
                // This marker survives termination even if compilation never returns.
                writeFileSync(
                    join(evidence, "active-case.json"),
                    JSON.stringify({
                        id: row.id,
                        phase: "compile",
                        request,
                    }) + "\n",
                );
                const compilerProcess = boundedProcess(
                    join(toolchain, nodeName),
                    [
                        join(toolchain, "scripts/test262-audit-compile.mjs"),
                        requestPath,
                    ],
                    {
                        timeout: settings.compileTimeout,
                        env,
                        outputDirectory: join(
                            evidence,
                            "attempts",
                            start.attempt,
                            "compile",
                        ),
                    },
                );
                let compiled = compilerProcess;
                if (returnedResult(compilerProcess) && existsSync(resultPath)) {
                    try {
                        compiled = JSON.parse(readFileSync(resultPath, "utf8"));
                        if (
                            !validAdapterResult(
                                row,
                                compiled,
                                provenance.test262.files,
                                token,
                                start.attempt,
                            ) ||
                            (compiled.requestHash !== undefined &&
                                compiled.requestHash !== sha256(request))
                        )
                            compiled = {
                                infrastructure:
                                    "Inconsistent compiler input evidence",
                            };
                    } catch {
                        compiled = {
                            infrastructure: "Malformed compiler result",
                        };
                    }
                }
                let outcome =
                    compilerProcess.error && !compilerProcess.timedOut
                        ? {
                              outcome: null,
                              phase: "compile",
                              infrastructure: compilerProcess.error,
                          }
                        : compiled.infrastructure ||
                            (returnedResult(compilerProcess) &&
                                !existsSync(resultPath))
                          ? {
                                outcome: null,
                                phase: "compile",
                                infrastructure:
                                    compiled.infrastructure ||
                                    "Missing compiler result",
                            }
                          : compileOutcome(
                                row.metadata.negative,
                                compiled,
                                row,
                            );
                let runtime;
                if (!outcome) {
                    chmodSync(image, 0o755);
                    writeFileSync(
                        join(evidence, "active-case.json"),
                        JSON.stringify({ id: row.id, phase: "runtime" }) + "\n",
                    );
                    runtime = boundedProcess(image, [], {
                        timeout: settings.runtimeTimeout,
                        env,
                        outputDirectory: join(
                            evidence,
                            "attempts",
                            start.attempt,
                            "runtime",
                        ),
                    });
                    outcome =
                        runtime.error && !runtime.timedOut
                            ? {
                                  outcome: null,
                                  phase: "runtime",
                                  infrastructure: runtime.error,
                              }
                            : runtimeOutcome(
                                  row.metadata.negative,
                                  row.metadata.flags.includes("async"),
                                  runtime,
                                  token,
                                  row.variant,
                              );
                }
                save(
                    attemptFinish(start, {
                        ...row,
                        ...outcome,
                        compilerProcess,
                        compiled,
                        ...(runtime ? { runtime } : {}),
                    }),
                );
                rmSync(image, { force: true });
                rmSync(join(evidence, "active-case.json"), { force: true });
            } catch (error) {
                if (
                    events.at(-1)?.event === "finish" &&
                    events.at(-1)?.attempt === start.attempt
                )
                    throw error;
                save(
                    attemptFinish(start, {
                        ...row,
                        outcome: null,
                        infrastructure: String(error?.stack || error),
                    }),
                );
            }
        }
    } finally {
        // Progress is authoritative on interruption; the final report is a
        // convenient snapshot, not permission to silently skip existing work.
        const final = makeReport(manifest, events, {
            revision: source.revision,
            target: settings.target,
            group: filters.group || "supported-contract",
            evidence,
        });
        atomicJSON(report, final);
        const counts = final.counts;
        console.log(
            `Test262 supported-contract: ${JSON.stringify(counts)} (${final.results.length}/${cases.length} variants; infrastructure ${final.infrastructure.length})`,
        );
        if (counts.fail || counts.timeout || counts.crash || !final.complete)
            process.exitCode = 1;
    }
}
