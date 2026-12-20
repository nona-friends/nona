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
import { fileURLToPath } from "node:url";
import { supportedContract } from "./test262-audit-config.mjs";
import {
    sha256,
    identity,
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

export function runAudit() {
    if (
        process.arch !== "x64" ||
        !["win32", "linux"].includes(process.platform)
    )
        throw Error("Audit requires native Windows x64 or Linux x64");
    const filters = auditSettings();
    if (process.env.NODE_OPTIONS || process.env.NONA_ELF_MAP)
        throw Error(
            "Audit cannot verify NODE_OPTIONS preloads or external NONA_ELF_MAP outputs",
        );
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
        // Capture all environment knobs that can affect compilation/runtime.
        environment: Object.fromEntries(
            [
                "NONA_NO_ARRAY_PIPELINES",
                "NONA_NO_BUILTIN_PRUNING",
                "NONA_NO_INLINE",
                "NONA_DEBUG_FAIL_PHASE",
                "NONA_SHAPE_STATS",
                "NONA_FN_NAMES",
            ].map((key) => [key, process.env[key] || ""]),
        ),
        cache: false,
        maxOutputBytes: 4 * 1024 * 1024,
        deleteBinaries: true,
    };
    requireCleanAuditSource(project);
    const build = verifyBuild(
        project,
        JSON.parse(
            readFileSync(join(project, "dist/test262-build.json"), "utf8"),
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
            "test262-audit-runner.mjs",
            "test262-audit-compile.mjs",
        ].map((name) => [
            name,
            sha256(readFileSync(join(project, "scripts", name))),
        ]),
    );
    tools.yaml = treeHashes(project, "node_modules/yaml");
    const base = {
        config: supportedContract,
        compiler: build,
        test262: { revision: source.revision, blobs: source.blobs },
        tools,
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
    const { header, filesPath, cases, results, snapshot } = prepareEvidence(
        evidence,
        progress,
        source,
        base,
        filters,
        report,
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
    });
    const filesHash = sha256(readFileSync(filesPath));
    const scratch = join(evidence, "active");
    mkdirSync(scratch, { recursive: true });
    const env = {
        ...process.env,
        TZ: "UTC",
        LANG: "C",
        LC_ALL: "C",
        NONA_CACHE: "0",
    };
    delete env.NODE_V8_COVERAGE;
    const save = (row) => {
        appendFileSync(progress, JSON.stringify(row) + "\n");
        results.set(row.id, row);
    };
    try {
        for (const row of cases) {
            if (results.has(row.id)) continue;
            if (row.reasons.length) {
                save({ ...row, outcome: "skip", phase: "selection" });
                continue;
            }
            const token = "NONA_TEST262_" + identity([header.identity, row.id]);
            const image = join(
                scratch,
                "case" + (process.platform === "win32" ? ".exe" : ""),
            );
            const resultPath = join(scratch, "compiled.json");
            const requestPath = join(scratch, "request.json");
            rmSync(resultPath, { force: true });
            rmSync(image, { force: true });
            writeFileSync(
                requestPath,
                JSON.stringify({
                    row,
                    snapshot,
                    filesPath,
                    filesHash,
                    options: {
                        target: settings.target,
                        gcStress: settings.gcStress,
                        fullRuntime: settings.fullRuntime,
                        unhandledRejections: settings.unhandledRejections,
                    },
                    token,
                    image,
                    result: resultPath,
                }),
            );
            // This marker survives termination even if compilation never returns.
            writeFileSync(
                join(evidence, "active-case.json"),
                JSON.stringify({
                    id: row.id,
                    phase: "compile",
                    request: readFileSync(requestPath, "utf8"),
                }) + "\n",
            );
            const compilerProcess = boundedProcess(
                join(toolchain, nodeName),
                [
                    join(toolchain, "scripts/test262-audit-compile.mjs"),
                    requestPath,
                ],
                { timeout: settings.compileTimeout, env },
            );
            let compiled = compilerProcess;
            if (
                !compilerProcess.error &&
                !compilerProcess.signal &&
                compilerProcess.status === 0 &&
                existsSync(resultPath)
            ) {
                try {
                    compiled = JSON.parse(readFileSync(resultPath, "utf8"));
                } catch {
                    compiled = { error: "Malformed compiler result" };
                }
            }
            let outcome = compiled.adapter
                ? {
                      outcome: "skip",
                      phase: "compile",
                      reasonKind: "adapter",
                      reason: compiled.adapter,
                  }
                : compileOutcome(row.metadata.negative, compiled);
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
                });
                outcome = runtimeOutcome(
                    row.metadata.negative,
                    row.metadata.flags.includes("async"),
                    runtime,
                    token,
                );
            }
            save({
                ...row,
                ...outcome,
                compilerProcess,
                compiled,
                ...(runtime ? { runtime } : {}),
            });
            rmSync(image, { force: true });
            rmSync(join(evidence, "active-case.json"), { force: true });
        }
    } finally {
        // Progress is authoritative on interruption; the final report is a
        // convenient snapshot, not permission to silently skip existing work.
        const counts = { pass: 0, fail: 0, skip: 0, timeout: 0, crash: 0 };
        for (const result of results.values()) counts[result.outcome]++;
        const final = {
            ...header,
            date: new Date().toISOString(),
            complete: results.size === cases.length,
            revision: source.revision,
            target: settings.target,
            group: filters.group || "supported-contract",
            counts,
            evidence,
            results: [...results.values()],
        };
        writeFileSync(report, JSON.stringify(final, null, 2) + "\n");
        console.log(
            `Test262 supported-contract: ${JSON.stringify(counts)} (${results.size}/${cases.length} variants)`,
        );
        if (counts.fail || counts.timeout || counts.crash || !final.complete)
            process.exitCode = 1;
    }
}
