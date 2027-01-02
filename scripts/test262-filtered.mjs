import { partitionFiltered } from "./ci-test262.mjs";
import { removeOwnedImage } from "./semantic-replay/cleanup.mjs";
import { spawnSync } from "node:child_process";
import {
    readFileSync,
    mkdirSync,
    writeFileSync,
    appendFileSync,
    readdirSync,
    chmodSync,
    rmSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import {
    Worker,
    isMainThread,
    parentPort,
    workerData,
} from "node:worker_threads";

const { compile } = await import("../dist/src/compiler.js");
const {
    moduleHost,
    realmHarness,
    agentSources,
    agentHarness,
    filteredScriptPrefix,
} = await import("./test262-host.mjs");
const PIN = "7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd";
const root = resolve(process.env.TEST262_ROOT || "work/test262");
const manifest = JSON.parse(
    readFileSync(
        new URL("../tests/test262-smoke.json", import.meta.url),
        "utf8",
    ),
);
const group = process.argv[2];
const pathFilter = process.env.TEST262_PATH_FILTER || "";
// TEST262_FILE_LIST: a file with one test path per line (relative to test/); only those run.
const fileList = process.env.TEST262_FILE_LIST
    ? new Set(
          readFileSync(resolve(process.env.TEST262_FILE_LIST), "utf8")
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
      )
    : undefined;
const excludePathFilter = process.env.TEST262_EXCLUDE_PATH_FILTER || "";
const excludePathFilters = [
    excludePathFilter,
    ...(process.env.TEST262_EXCLUDE_PATH_FILTERS || "").split(","),
]
    .map((value) => value.trim())
    .filter(Boolean);
// Test262 feature tags introduced after ES2020; `post-es2020` in
// TEST262_EXCLUDE_FEATURES expands to this list for gate audits.
// Features newer than ES2020 that Nona implements (see CHANGELOG) are not in
// this list: AggregateError, Array.fromAsync (its tests stay skipped until a
// Test262 checkout is run), Array/String/TypedArray .at, findLast,
// error cause, logical assignment, numeric separators, Object.hasOwn,
// Object.groupBy, Map.groupBy, Promise.any, Float16Array (#321), String.prototype.isWellFormed/toWellFormed (and the
// well-formed-unicode-strings tag), and the ES2022 class elements (fields, private methods and
// accessors, static blocks, `#x in obj`, and private elements refused on
// non-extensible objects), symbols as WeakMap keys and WeakSet values, RegExp
// match indices (the d flag), the RegExp v flag (unicodeSets) and RegExp pattern
// modifiers, the ES2025 Set methods, the ES2025 iterator helpers (#322), and resizable/transferable ArrayBuffers
// with growable SharedArrayBuffers (resizable-arraybuffer, arraybuffer-transfer).
const postEs2020Features = [
    "Iterator.prototype.join",
    "iterator-chunking",
    "iterator-includes",
    "source-phase-imports-module-source",
    "Array.fromAsync",
    "arbitrary-module-namespace-names",
    "Atomics.pause",
    "Atomics.waitAsync",
    "change-array-by-copy",
    "decorators",
    "Error.isError",
    "explicit-resource-management",
    "hashbang",
    "immutable-arraybuffer",
    "import-assertions",
    "import-attributes",
    "import-defer",
    "import-bytes",
    "import-text",
    "iterator-sequencing",
    "joint-iteration",
    "json-modules",
    "json-parse-with-source",
    "legacy-regexp",
    "Math.sumPrecise",
    "promise-with-resolvers",
    "Promise.allKeyed",
    "regexp-duplicate-named-groups",
    "regexp-match-indices",
    "regexp-v-flag",
    "ShadowRealm",
    "source-phase-imports",
    "String.prototype.replaceAll",
    "Temporal",
    "uint8array-base64",
    "upsert",
    "WeakRef",
    "well-formed-unicode-strings",
    "await-dictionary",
    "Intl.Locale-info",
    "canonical-tz",
    "Intl.DurationFormat",
    "Intl.Era-monthcode",
    "error-stack-accessor",
    // Non-standard extension: own caller/arguments on sloppy functions (ES2020 16.2 leaves it optional).
    "caller",
    // Host-defined [[IsHTMLDDA]] objects (Annex B.3.7) are optional; Nona's host has none.
    "IsHTMLDDA",
];
const excludeFeatures = (process.env.TEST262_EXCLUDE_FEATURES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .flatMap((value) =>
        value === "post-es2020" ? postEs2020Features : [value],
    );
const directOnly = process.env.TEST262_DIRECT_ONLY === "1";
const runAsync = process.env.TEST262_RUN_ASYNC === "1";
// TEST262_FULL_RUNTIME=1 links the whole runtime instead of the parts each test can reach.
const fullRuntime = process.env.TEST262_FULL_RUNTIME === "1";
// Opt in independently of the focused test runner's GC-stress scope.
const gcStress = process.env.TEST262_GC_STRESS === "1";
const deleteBinaries = process.env.TEST262_DELETE_BINARIES === "1";
const runtimeTimeout = Number(process.env.TEST262_RUNTIME_TIMEOUT_MS || 30000);
const jobs = Number(process.env.TEST262_JOBS || 1);
if (
    !Number.isSafeInteger(runtimeTimeout) ||
    runtimeTimeout < 1 ||
    runtimeTimeout > 600000
) {
    throw new Error(
        "TEST262_RUNTIME_TIMEOUT_MS must be an integer from 1 to 600000",
    );
}
if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 8) {
    throw new Error("TEST262_JOBS must be an integer from 1 to 8");
}
if (
    group &&
    (!/^[A-Za-z0-9_./-]+$/.test(group) ||
        group.includes("..") ||
        group.startsWith("/"))
) {
    throw new Error("Group must be a relative Test262 test directory");
}
const reportPath = resolve(
    process.env.TEST262_REPORT || "work/test262-smoke-report.json",
);
const progressPath = process.env.TEST262_PROGRESS_LOG
    ? resolve(process.env.TEST262_PROGRESS_LOG)
    : "";
// A checkout without git metadata (for example one copied to another host)
// may instead carry the pinned revision in .nona-test262-revision.
const revisionMarker = join(root, ".nona-test262-revision");
const markedRevision = (() => {
    try {
        return readFileSync(revisionMarker, "utf8").trim();
    } catch {
        return "";
    }
})();
const revision =
    markedRevision === PIN
        ? { status: 0, stdout: PIN }
        : spawnSync("git", ["-C", root, "rev-parse", "HEAD"], {
              encoding: "utf8",
          });
if (revision.error || revision.status !== 0 || revision.stdout.trim() !== PIN) {
    throw new Error(
        `Test262 checkout must be pinned at ${PIN}; found ${revision.stdout?.trim() || revision.stderr}`,
    );
}
if (
    (process.platform !== "win32" && process.platform !== "linux") ||
    process.arch !== "x64"
) {
    throw new Error(
        "Native Test262 smoke run requires Windows x64 or Linux x64",
    );
}
const target = process.platform === "linux" ? "linux-x64" : "win32-x64";
const harness =
    "var print = function(){}; var $262={detachArrayBuffer:ArrayBuffer.__nonaDetachInternal}; delete ArrayBuffer.__nonaDetachInternal;\n" +
    realmHarness +
    ["sta.js", "assert.js"]
        .map((file) => readFileSync(join(root, "harness", file), "utf8"))
        .join("\n");
function filesUnder(directory, prefix) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = `${prefix}/${entry.name}`;
        return entry.isDirectory()
            ? filesUnder(join(directory, entry.name), path)
            : entry.isFile() &&
                entry.name.endsWith(".js") &&
                !entry.name.includes("_FIXTURE")
              ? [path]
              : [];
    });
}
function hasExcludedFeature(path) {
    if (!excludeFeatures.length) return false;
    const source = readFileSync(join(root, "test", path), "utf8");
    const metadata = source.match(/\/\*---([\s\S]*?)---\*\//)?.[1] || "";
    const features =
        metadata
            .match(/^features:\s*\[([^\]]*)\]/m)?.[1]
            .split(",")
            .map((value) => value.trim()) || [];
    return excludeFeatures.some((value) => features.includes(value));
}
async function runCase(path) {
    // Windows Git may rewrite checkout line endings. Tests of source text must
    // use the pinned blob so their intended CR, LF, and CRLF bytes survive.
    const blob = path.includes("line-terminator-normalisation-")
        ? spawnSync("git", ["-C", root, "show", `HEAD:test/${path}`], {
              encoding: "utf8",
          })
        : null;
    if (blob && blob.status !== 0 && markedRevision !== PIN)
        throw new Error(blob.stderr || `Cannot read Test262 blob ${path}`);
    const source =
        blob && blob.status === 0
            ? blob.stdout
            : readFileSync(join(root, "test", path), "utf8");
    const metadata = source.match(/\/\*---([\s\S]*?)---\*\//)?.[1] || "";
    const flags =
        metadata
            .match(/^flags:\s*\[([^\]]*)\]/m)?.[1]
            .split(",")
            .map((x) => x.trim()) || [];
    const includes =
        metadata
            .match(/^includes:\s*\[([^\]]*)\]/m)?.[1]
            .split(",")
            .map((x) => x.trim()) || [];
    const negativePhase = metadata.match(
        /^negative:\s*\r?\n\s*phase:\s*(\w+)/m,
    )?.[1];
    const moduleCase = flags.includes("module");
    if (
        negativePhase === "parse" ||
        (moduleCase && negativePhase === "resolution")
    ) {
        const parsed = moduleCase
            ? compile(source, {
                  fileName: join(root, "test", path),
                  target,
                  module: true,
                  scriptPrelude: harness,
                  gcStress,
              })
            : compile(
                  `${flags.includes("onlyStrict") ? '"use strict";\n' : ""}${source}`,
                  { fileName: path, target, gcStress },
              );
        return {
            path,
            outcome: parsed.ok ? "fail" : "pass",
            phase: "parse",
            reason: parsed.ok ? "Expected compiler diagnostic" : undefined,
            diagnostics: parsed.ok ? undefined : parsed.diagnostics,
        };
    }
    const asyncCase = flags.includes("async");
    // Nona's main agent can block ([[CanBlock]] is true), so CanBlockIsFalse tests do not apply.
    if (flags.includes("CanBlockIsFalse"))
        return { path, outcome: "skip", reason: "Host agent can block" };
    if ((asyncCase && !runAsync) || flags.includes("raw") || negativePhase) {
        return {
            path,
            outcome: "skip",
            reason: "Unsupported harness mode in smoke runner",
        };
    }
    const baseHarness = asyncCase
        ? harness.replace(
              "var print = function(){};",
              "var print = function(message){console.log(message)};",
          )
        : harness;
    const entry = moduleCase
        ? { fileName: join(root, "test", path), moduleHost }
        : undefined;
    const prefix = filteredScriptPrefix(source, flags);
    const agents = agentSources(prefix + source, false, entry);
    const prelude =
        baseHarness +
        "\n" +
        agentHarness(agents) +
        (asyncCase
            ? readFileSync(join(root, "harness", "doneprintHandle.js"), "utf8")
            : "") +
        "\n" +
        includes
            .map((file) => readFileSync(join(root, "harness", file), "utf8"))
            .join("\n");
    const program = `${prefix}${prelude}\n${source}`;
    // Test262 leaves the host's unhandled-rejection policy unspecified. Several
    // Promise tests intentionally abandon a rejected result after checking the
    // synchronous semantics, so use the non-failing host policy for this harness.
    const realms = Math.min(
        4,
        (source.match(/createRealm/g) || []).length +
            includes.reduce(
                (count, file) =>
                    count +
                    (
                        readFileSync(join(root, "harness", file), "utf8").match(
                            /createRealm\(/g,
                        ) || []
                    ).length,
                0,
            ),
    );
    const compiled = moduleCase
        ? compile(source, {
              fileName: join(root, "test", path),
              target,
              module: true,
              gcStress,
              scriptPrelude: prelude,
              unhandledRejections: "ignore",
              realms,
              agents,
              moduleHost,
              fullRuntime,
          })
        : compile(program, {
              gcStress,
              fileName: join(root, "test", path),
              target,
              unhandledRejections: "ignore",
              realms,
              agents,
              moduleHost,
              fullRuntime,
          });
    if (!compiled.ok) {
        return {
            path,
            outcome: "fail",
            phase: "compile",
            diagnostics: compiled.diagnostics,
        };
    }
    const exe = resolve(
        "work/test262-smoke",
        path.replaceAll("/", "_") + (target === "win32-x64" ? ".exe" : ""),
    );
    mkdirSync(dirname(exe), { recursive: true });
    writeFileSync(exe, compiled.image, { mode: 0o755 });
    if (target !== "win32-x64") chmodSync(exe, 0o755);
    // Linux worker threads can briefly leak another thread's write descriptor
    // into a forked child, making exec report ETXTBSY; retry that host race.
    let run;
    for (let attempt = 0; attempt < 20; attempt++) {
        run = spawnSync(exe, [], {
            encoding: "utf8",
            timeout: runtimeTimeout,
            windowsHide: true,
            maxBuffer: 1024 * 1024,
        });
        if (run.error?.code !== "ETXTBSY") break;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    if (deleteBinaries)
        await removeOwnedImage(exe, {
            unlink: (image) => rmSync(image, { force: true }),
        });
    const completions = asyncCase
        ? (run.stdout?.match(/Test262:AsyncTestComplete/g)?.length ?? 0)
        : 0;
    const asyncSuccess =
        !asyncCase ||
        (completions === 1 &&
            !run.stdout?.includes("Test262:AsyncTestFailure:"));
    return {
        path,
        outcome:
            !run.error && run.status === 0 && asyncSuccess ? "pass" : "fail",
        phase: "runtime",
        status: run.status,
        error: run.error?.message,
        stderr: run.stderr?.slice(0, 2000),
        ...(asyncCase
            ? { completions, stdout: run.stdout?.slice(0, 2000) }
            : {}),
    };
}
// A compiler crash is reported as that test's failure instead of aborting the run.
async function safeRunCase(path) {
    try {
        return await runCase(path);
    } catch (error) {
        return {
            path,
            outcome: "fail",
            phase: "compiler-crash",
            error: String(error?.stack || error).slice(0, 2000),
        };
    }
}
if (!isMainThread) {
    for (const path of workerData.paths)
        parentPort.postMessage(await safeRunCase(path));
} else {
    const selected = (
        group
            ? filesUnder(join(root, "test", group), group).sort()
            : manifest.tests
    ).filter(
        (path) =>
            path.includes(pathFilter) &&
            (!fileList || fileList.has(path)) &&
            !excludePathFilters.some((value) => path.includes(value)) &&
            !hasExcludedFeature(path) &&
            (!directOnly ||
                !group ||
                !path.slice(group.length + 1).includes("/")),
    );
    const { paths, shard } = partitionFiltered(selected, group, process.env);
    if (progressPath) {
        mkdirSync(dirname(progressPath), { recursive: true });
        writeFileSync(
            progressPath,
            JSON.stringify({
                revision: PIN,
                group: group || "smoke-manifest",
                pathFilter,
                excludePathFilters,
                excludeFeatures,
                directOnly,
                runAsync,
                gcStress,
                fullRuntime,
                runtimeTimeout,
                jobs,
                expected: paths.length,
            }) + "\n",
        );
    }
    const record = (result) => {
        if (progressPath)
            appendFileSync(progressPath, JSON.stringify(result) + "\n");
    };
    let results;
    if (jobs === 1 || paths.length < 2) {
        results = [];
        for (const path of paths) {
            const result = await safeRunCase(path);
            record(result);
            results.push(result);
        }
    } else {
        const received = new Map();
        const activeJobs = Math.min(jobs, paths.length);
        const batches = Array.from({ length: activeJobs }, () => []);
        paths.forEach((path, index) => batches[index % activeJobs].push(path));
        await Promise.all(
            batches.map(
                (batch) =>
                    new Promise((resolveWorker, rejectWorker) => {
                        const worker = new Worker(new URL(import.meta.url), {
                            workerData: { paths: batch },
                        });
                        worker.on("message", (result) => {
                            received.set(result.path, result);
                            record(result);
                        });
                        worker.on("error", rejectWorker);
                        worker.on("exit", (code) =>
                            code === 0
                                ? resolveWorker()
                                : rejectWorker(
                                      new Error(
                                          `Test262 worker exited with ${code}`,
                                      ),
                                  ),
                        );
                    }),
            ),
        );
        results = paths.map((path) => received.get(path));
        if (results.some((result) => result === undefined)) {
            throw new Error("Test262 worker did not return every test result");
        }
    }
    const counts = Object.fromEntries(
        ["pass", "fail", "skip"].map((k) => [
            k,
            results.filter((r) => r.outcome === k).length,
        ]),
    );
    const report = {
        shard,
        date: new Date().toISOString(),
        revision: PIN,
        target,
        group: group || "smoke-manifest",
        pathFilter,
        excludePathFilters,
        excludeFeatures,
        directOnly,
        runAsync,
        gcStress,
        runtimeTimeout,
        jobs,
        counts,
        results,
    };
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    console.log(
        `Test262 smoke: ${counts.pass} pass, ${counts.fail} fail, ${counts.skip} skip`,
    );
    for (const result of results)
        console.log(
            `${result.outcome.toUpperCase()} ${result.path}${result.phase ? ` (${result.phase})` : ""}`,
        );
    if (counts.fail) process.exitCode = 1;
}
