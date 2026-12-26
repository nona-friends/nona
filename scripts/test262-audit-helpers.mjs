import { parseDocument } from "yaml";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
    readdirSync,
    readFileSync,
    mkdirSync,
    writeFileSync,
    existsSync,
    openSync,
    closeSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { supportedContract } from "./test262-audit-config.mjs";
import { partitionCases } from "./test262-audit-plan.mjs";
import {
    readJournal,
    validateRetainedReport,
    atomicJSON,
    validateExecution,
} from "./test262-audit-reports.mjs";

export const sha256 = (bytes) =>
    createHash("sha256").update(bytes).digest("hex");
export const identity = (value) => sha256(JSON.stringify(value));

export function parseMetadata(source) {
    const frontmatter = String(source).match(
        /\/\*---\s*\r?\n([\s\S]*?)---\*\//,
    );
    if (!frontmatter) throw Error("Missing Test262 frontmatter");
    const doc = parseDocument(frontmatter[1], {
        uniqueKeys: true,
        maxAliasCount: 0,
    });
    if (doc.errors.length)
        throw Error(`Invalid Test262 YAML: ${doc.errors[0].message}`);
    const data = doc.toJS({ maxAliasCount: 0 }) ?? {};
    if (!data || typeof data !== "object" || Array.isArray(data))
        throw Error("Expected Test262 metadata mapping");
    for (const key of ["flags", "features", "includes"]) {
        data[key] ??= [];
        if (
            !Array.isArray(data[key]) ||
            data[key].some((s) => typeof s !== "string" || !s)
        )
            throw Error(`Invalid metadata ${key}`);
    }
    const knownFlags = [
        "onlyStrict",
        "noStrict",
        "module",
        "raw",
        "async",
        "generated",
        "CanBlockIsFalse",
        "CanBlockIsTrue",
        "non-deterministic",
    ];
    if (data.flags.some((f) => !knownFlags.includes(f)))
        throw Error("Unknown Test262 flag");
    if (
        (data.flags.includes("onlyStrict") &&
            data.flags.some((f) => ["noStrict", "raw"].includes(f))) ||
        (data.flags.includes("raw") && data.flags.includes("module"))
    )
        throw Error("Conflicting Test262 flags");
    if (data.includes.some((s) => !/^[\w.-]+\.js$/.test(s) || s.includes("..")))
        throw Error("Invalid harness include path");
    if (
        Object.hasOwn(data, "negative") &&
        (!data.negative ||
            typeof data.negative !== "object" ||
            !["parse", "resolution", "runtime"].includes(data.negative.phase) ||
            typeof data.negative.type !== "string" ||
            !/^[A-Za-z][A-Za-z0-9]*$/.test(data.negative.type))
    )
        throw Error("Invalid negative metadata");
    return data;
}

export function variants({ flags = [] }) {
    if (flags.includes("raw")) return ["raw"];
    if (flags.includes("module")) return ["module"];
    if (flags.includes("onlyStrict")) return ["strict"];
    if (flags.includes("noStrict")) return ["sloppy"];
    return ["sloppy", "strict"];
}

export function selectCases(
    paths,
    read,
    filters,
    config = supportedContract,
    requireScope = false,
) {
    let narrowed = false;
    const cases = [...paths].sort().flatMap((path) => {
        if (!path.endsWith(".js") || path.includes("_FIXTURE")) return [];
        const bytes = read(path),
            metadata = parseMetadata(bytes),
            reasons = [];
        const add = (kind, value, reason) =>
            reasons.push({ kind, value, reason });
        const inRoot = config.roots.some((r) => path.startsWith(r + "/"));
        if (!inRoot) add("path", path, "Outside configured audit roots");
        if (
            filters.group &&
            path !== filters.group &&
            !path.startsWith(filters.group + "/")
        )
            add("path", filters.group, "Outside requested group");
        if (filters.pathFilter && !path.includes(filters.pathFilter))
            add(
                "path",
                filters.pathFilter,
                "Does not match requested path filter",
            );
        if (filters.fileList && !filters.fileList.includes(path))
            add("path", "file-list", "Not in explicit file list");
        const outsideScope = inRoot && reasons.length > 0;
        for (const value of filters.excludePathFilters ?? [])
            if (path.includes(value))
                add("path", value, "Explicit path exclusion");
        if (
            filters.directOnly &&
            filters.group &&
            path.slice(filters.group.length + 1).includes("/")
        )
            add("path", "direct-only", "Below requested category root");
        let filterReasons = reasons.length;
        for (const { path: prefix, reason } of config.unsupportedPaths)
            if (path.startsWith(prefix)) add("path", prefix, reason);
        for (const feature of metadata.features) {
            if (config.unsupportedFeatures.includes(feature))
                add(
                    "feature",
                    feature,
                    "Outside documented supported additions to ES2020",
                );
            if (config.hostFeatures[feature])
                add("host", feature, config.hostFeatures[feature]);
            if (filters.excludeFeatures?.includes(feature)) {
                filterReasons++;
                add("feature", feature, "Explicit feature exclusion");
            }
        }
        if (metadata.flags.includes("CanBlockIsFalse"))
            add("host", "CanBlockIsFalse", "Main agent can block");
        if (
            metadata.flags.includes("raw") &&
            (metadata.includes.length || metadata.flags.includes("async"))
        )
            add(
                "harness",
                "raw-harness",
                "Raw source cannot be modified to inject async/includes",
            );
        if (
            metadata.flags.includes("raw") &&
            metadata.negative?.phase === "runtime"
        )
            add(
                "harness",
                "raw-negative",
                "Raw source cannot be modified to observe typed uncaught completion",
            );
        if (
            metadata.flags.includes("raw") &&
            bytes.toString("utf8").includes("$262")
        )
            add(
                "harness",
                "raw-host",
                "Compiler cannot inject host bindings separately from a raw script",
            );
        // A path matching every runnable case is still a full execution.
        // Skipping only already unsupported cases cannot establish scope.
        if (outsideScope && reasons.length === filterReasons) narrowed = true;
        const category = path.startsWith("built-ins/Atomics/")
            ? "Atomics"
            : path.split("/")[0];
        return variants(metadata).map((variant) => ({
            id: `${path}#${variant}`,
            path,
            variant,
            category,
            sourceMode: variant === "module" ? "module" : "script",
            sourceHash: sha256(bytes),
            metadata,
            reasons: [...reasons],
        }));
    });
    if (requireScope && !narrowed)
        throw Error("Scope must exclude at least one runnable audit case");
    return cases;
}

export function prepareSource(bytes, variant, harness, ownStrict = false) {
    if (variant === "raw" || variant === "module") return Buffer.from(bytes);
    return Buffer.concat([
        Buffer.from(
            (variant === "strict" || ownStrict ? '"use strict";\n' : "") +
                harness +
                "\n",
        ),
        bytes,
    ]);
}

export function boundedProcess(command, args, options) {
    const { outputDirectory, ...processOptions } = options;
    if (outputDirectory) {
        mkdirSync(outputDirectory, { recursive: true });
        const paths = ["stdout", "stderr"].map((name) =>
            join(outputDirectory, name),
        );
        const descriptors = paths.map((path) => openSync(path, "wx"));
        let run;
        try {
            run = spawnSync(command, args, {
                windowsHide: true,
                ...processOptions,
                stdio: ["ignore", ...descriptors],
            });
        } finally {
            descriptors.forEach(closeSync);
        }
        return {
            status: run.status,
            signal: run.signal,
            stdout: readFileSync(paths[0], "utf8"),
            stderr: readFileSync(paths[1], "utf8"),
            outputFiles: paths,
            error: run.error?.message,
            errorCode: run.error?.code,
            timedOut: run.error?.code === "ETIMEDOUT",
        };
    }
    const run = spawnSync(command, args, {
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        ...options,
    });
    return {
        status: run.status,
        signal: run.signal,
        stdout: run.stdout ?? "",
        stderr: run.stderr ?? "",
        error: run.error?.message,
        errorCode: run.error?.code,
        timedOut: run.error?.code === "ETIMEDOUT",
    };
}

// Reserved by the one-shot compiler adapter for failed frozen input reads.
export const inputFailureStatus = 66;

// E_BIND and E_MODULE currently conflate early errors, linker restrictions and
// unsupported operations. They cannot by themselves attest phase + error type.
export function compileOutcome(negative, compiled) {
    if (compiled.timedOut) return { outcome: "timeout", phase: "compile" };
    if (compiled.status === inputFailureStatus)
        return {
            outcome: null,
            phase: "compile",
            infrastructure:
                compiled.stderr || "Audit input verification failed",
        };
    if (compiled.errorCode === "ENOBUFS")
        return {
            outcome: "skip",
            phase: "compile",
            reasonKind: "adapter",
            reason: "Compiler output exceeded the capture limit; partial output retained",
        };
    if (
        compiled.error ||
        compiled.signal ||
        compiled.diagnostics?.some((d) => d.code === "E_INTERNAL")
    )
        return { outcome: "crash", phase: "compile" };
    if (compiled.ok)
        return negative && negative.phase !== "runtime"
            ? {
                  outcome: "fail",
                  phase: "compile",
                  reason: "Expected negative was accepted",
              }
            : undefined;
    const diagnostics = compiled.diagnostics ?? [];
    if (!diagnostics.length)
        return {
            outcome: "crash",
            phase: "compile",
            reason: "Compiler returned no result/diagnostics",
        };
    if (
        negative?.phase === "parse" &&
        negative.type === "SyntaxError" &&
        diagnostics.every(
            (d) =>
                ["E_LEX", "E_SYNTAX"].includes(d.code) &&
                (!compiled.entryFile || d.file === compiled.entryFile),
        )
    )
        return {
            outcome: "pass",
            phase: "parse",
            completion: { kind: "throw", type: "SyntaxError" },
        };
    if (
        negative &&
        negative.phase !== "runtime" &&
        diagnostics.every((d) => ["E_BIND", "E_MODULE"].includes(d.code))
    )
        return {
            outcome: "skip",
            phase: "compile",
            reasonKind: "adapter",
            reason: "Compiler diagnostic does not expose an unambiguous ECMAScript phase and exception type",
        };
    return {
        outcome: "fail",
        phase: "compile",
        reason: "Unexpected compiler diagnostic or negative phase/type mismatch",
    };
}

export function runtimeOutcome(negative, asyncCase, run, token) {
    if (run.timedOut) return { outcome: "timeout", phase: "runtime" };
    if (run.errorCode === "ENOBUFS")
        return {
            outcome: "skip",
            phase: "runtime",
            reasonKind: "adapter",
            reason: "Runtime output exceeded the capture limit; partial output retained",
        };
    if (
        run.signal ||
        (run.status !== null && (run.status < 0 || run.status > 255))
    )
        return { outcome: "crash", phase: "runtime" };
    const lines = (run.stdout ?? "").split(/\r?\n/);
    const limitation = lines.find((line) =>
        line.startsWith(token + ":adapter:"),
    );
    if (limitation)
        return {
            outcome: "skip",
            phase: "runtime",
            reasonKind: "adapter",
            reason:
                "Unavailable host capability: " +
                limitation.slice(token.length + 9),
        };
    const throws = lines
        .filter((line) => line.startsWith(token + ":throw:"))
        .map((line) => line.slice(token.length + 7));
    const completions = lines.filter((line) => line === token + ":done").length;
    const asyncFailures = lines.filter((line) =>
        line.startsWith(token + ":async-failure:"),
    ).length;
    const ready = lines.indexOf(token + ":ready");
    const completion =
        throws.length === 1
            ? { kind: "throw", type: throws[0] }
            : {
                  kind:
                      run.status === 0 && !run.error && !throws.length
                          ? "normal"
                          : "unknown",
              };
    const negativeOK =
        negative?.phase === "runtime" &&
        run.status === 1 &&
        throws.length === 1 &&
        throws[0] === negative.type &&
        (!asyncCase || (!asyncFailures && completions <= 1)) &&
        ready >= 0 &&
        lines.findIndex((line) => line.startsWith(token + ":throw:")) > ready;
    const positiveOK =
        !negative &&
        run.status === 0 &&
        throws.length === 0 &&
        (!asyncCase || (completions === 1 && !asyncFailures));
    return {
        outcome: !run.error && (negativeOK || positiveOK) ? "pass" : "fail",
        phase: "runtime",
        completion,
        ...(asyncCase ? { completions, asyncFailures } : {}),
    };
}

export function resumeResults(header, cases, log) {
    const lines = log.trimEnd().split("\n");
    if (!isDeepStrictEqual(JSON.parse(lines.shift()), header))
        throw Error("Incompatible audit resume provenance");
    const valid = new Set(cases.map((c) => c.id)),
        results = new Map();
    for (const line of lines) {
        const row = JSON.parse(line);
        if (
            !valid.has(row.id) ||
            results.has(row.id) ||
            !["pass", "fail", "skip", "timeout", "crash"].includes(row.outcome)
        )
            throw Error("Invalid or duplicate resumed case");
        results.set(row.id, row);
    }
    return results;
}

function git(root, args, binary = false) {
    const run = spawnSync("git", ["-C", root, ...args], {
        encoding: binary ? undefined : "utf8",
        timeout: 30000,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
    });
    if (run.error || run.status !== 0)
        throw Error(
            `Unverifiable Git source: ${run.error?.message || run.stderr}`,
        );
    return binary ? run.stdout : run.stdout.trim();
}

export function gitSources(root, revision) {
    if (
        resolve(git(root, ["rev-parse", "--show-toplevel"])) !==
            resolve(root) ||
        git(root, ["rev-parse", "HEAD"]) !== revision ||
        git(root, [
            "status",
            "--porcelain",
            "--untracked-files=all",
            "--",
            "test",
            "harness",
        ])
    )
        throw Error(
            "Test262 must be a clean, verifiable checkout at the pinned revision",
        );
    const entries = git(
        root,
        ["ls-tree", "-rz", revision, "--", "test", "harness"],
        true,
    )
        .toString()
        .split("\0")
        .filter(Boolean)
        .map((entry) => {
            const match = entry.match(
                /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/,
            );
            if (!match) throw Error("Unsupported Test262 tree entry");
            return [match[2], match[1]];
        });
    const blobs = Object.fromEntries(entries);
    return {
        revision,
        blobs,
        read(path) {
            if (!Object.hasOwn(blobs, path))
                throw Error(`Unverifiable Test262 input: ${path}`);
            const bytes = git(root, ["cat-file", "blob", blobs[path]], true);
            const oid = createHash("sha1")
                .update(`blob ${bytes.length}\0`)
                .update(bytes)
                .digest("hex");
            if (oid !== blobs[path])
                throw Error(`Test262 blob hash mismatch: ${path}`);
            return bytes;
        },
        materialize(directory) {
            // Batch original Git blobs without ever trusting checkout line endings.
            // Small batches bound memory and avoid one Git process per source file.
            const files = {};
            for (let start = 0; start < entries.length; start += 128) {
                const batch = entries.slice(start, start + 128);
                const run = spawnSync(
                    "git",
                    ["-C", root, "cat-file", "--batch"],
                    {
                        input: batch.map(([, oid]) => oid).join("\n") + "\n",
                        timeout: 30000,
                        windowsHide: true,
                        maxBuffer: 32 * 1024 * 1024,
                    },
                );
                if (run.error || run.status !== 0)
                    throw Error("Cannot preserve Test262 Git blobs");
                let offset = 0;
                for (const [path, oid] of batch) {
                    const end = run.stdout.indexOf(10, offset);
                    const header = run.stdout
                        .subarray(offset, end)
                        .toString()
                        .split(" ");
                    const size = Number(header[2]);
                    if (
                        header[0] !== oid ||
                        header[1] !== "blob" ||
                        !Number.isSafeInteger(size) ||
                        size < 0 ||
                        end < 0
                    )
                        throw Error("Invalid Git blob batch");
                    const bytes = run.stdout.subarray(end + 1, end + 1 + size);
                    if (
                        bytes.length !== size ||
                        createHash("sha1")
                            .update(`blob ${size}\0`)
                            .update(bytes)
                            .digest("hex") !== oid
                    )
                        throw Error("Corrupt Git blob batch");
                    mkdirSync(dirname(join(directory, path)), {
                        recursive: true,
                    });
                    writeFileSync(join(directory, path), bytes);
                    files[path] = sha256(bytes);
                    offset = end + size + 2;
                }
                if (offset !== run.stdout.length)
                    throw Error("Unexpected Git blob batch suffix");
            }
            return files;
        },
    };
}

export function requireCleanAuditSource(root) {
    const paths = [
        "src",
        "scripts",
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "tests/test262-smoke.json",
        ...supportedContract.references,
    ];
    if (
        git(root, [
            "status",
            "--porcelain",
            "--untracked-files=all",
            "--",
            ...paths,
        ])
    )
        throw Error("Audit compiler and tools must be committed and clean");
}

export function prepareEvidence(
    directory,
    progress,
    source,
    base,
    filters,
    report,
    hosted,
) {
    const manifestPath = join(directory, "manifest.json");
    const snapshot = join(directory, "sources");
    const previous = existsSync(manifestPath)
        ? JSON.parse(readFileSync(manifestPath, "utf8"))
        : undefined;
    if (report && existsSync(report)) {
        if (!previous || !existsSync(progress))
            throw Error("Cannot replace an orphaned audit report");
        const priorReport = JSON.parse(readFileSync(report, "utf8"));
        if (
            ["schema", "mode", "identity", "execution", "cases"].some(
                (key) => priorReport[key] !== previous.header[key],
            )
        )
            throw Error("Incompatible existing audit report");
    }
    if (!previous && existsSync(progress))
        throw Error("Cannot resume without the frozen input manifest");
    if (previous && !existsSync(progress))
        throw Error("Cannot resume frozen evidence without its audit journal");
    if (previous) validateExecution(previous.header.execution);
    if (hosted) validateExecution(hosted.execution);
    let files;
    if (previous) {
        const { selectionHash, test262, ...priorBase } = previous.provenance;
        if (
            !isDeepStrictEqual(
                {
                    ...priorBase,
                    test262: {
                        revision: test262.revision,
                        blobs: test262.blobs,
                    },
                },
                base,
            )
        )
            throw Error("Incompatible audit evidence provenance");
        files = test262.files;
        if (
            !isDeepStrictEqual(
                Object.keys(files).sort(),
                Object.keys(source.blobs).sort(),
            )
        )
            throw Error("Incomplete frozen Test262 snapshot");
        for (const [path, hash] of Object.entries(files))
            if (sha256(readFileSync(join(snapshot, path))) !== hash)
                throw Error(`Changed frozen audit input: ${path}`);
    } else {
        mkdirSync(directory, { recursive: true });
        files = source.materialize(snapshot);
    }
    const paths = Object.keys(files)
        .filter((path) =>
            base.config.roots.some((root) =>
                path.startsWith("test/" + root + "/"),
            ),
        )
        .map((path) => path.slice(5));
    let cases = selectCases(
        paths,
        (path) => readFileSync(join(snapshot, "test", path)),
        filters,
        base.config,
        !hosted &&
            Boolean(filters.group || filters.pathFilter || filters.fileList),
    );
    if (hosted) cases = partitionCases(cases, hosted.plan, hosted.index);
    const provenance = {
        ...base,
        test262: { ...base.test262, files },
        selectionHash: identity(cases),
    };
    const header = {
        schema: 2,
        mode: "supported-contract",
        identity: identity(provenance),
        execution:
            hosted?.execution ?? previous?.header.execution ?? randomUUID(),
        cases: cases.length,
    };
    if (
        previous &&
        (!isDeepStrictEqual(previous.header, header) ||
            !isDeepStrictEqual(previous.cases, cases) ||
            !isDeepStrictEqual(previous.provenance, provenance))
    )
        throw Error("Incompatible audit evidence identity or inventory");
    const manifest = { header, provenance, cases };
    const journal = existsSync(progress)
        ? readJournal(manifest, readFileSync(progress, "utf8"))
        : { events: [], results: [], attempts: [] };
    if (report && existsSync(report)) {
        const retained = JSON.parse(readFileSync(report, "utf8"));
        validateRetainedReport(
            manifest,
            retained,
            readFileSync(progress, "utf8"),
        );
    }
    const results = new Map(journal.results.map((row) => [row.id, row]));
    const filesPath = join(directory, "files.json");
    // No retained input or progress evidence is replaced before validation.
    const filesBytes = JSON.stringify(files) + "\n";
    writeFileSync(filesPath, filesBytes);
    if (!previous) atomicJSON(manifestPath, manifest);
    mkdirSync(dirname(progress), { recursive: true });
    if (!existsSync(progress))
        writeFileSync(progress, JSON.stringify(header) + "\n");
    return {
        header,
        filesPath,
        filesHash: sha256(filesBytes),
        cases,
        results,
        provenance,
        snapshot,
        events: journal.events,
        attempts: journal.attempts,
    };
}

export function treeHashes(root, directory) {
    const files = readdirSync(join(root, directory), {
        withFileTypes: true,
    }).flatMap((entry) => {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory()) return Object.entries(treeHashes(root, path));
        if (!entry.isFile()) throw Error(`Non-file audit input: ${path}`);
        return [[path, sha256(readFileSync(join(root, path)))]];
    });
    return Object.fromEntries(files.sort(([a], [b]) => a.localeCompare(b)));
}

export function freezeToolchain(root, directory, hashes, sourcePaths = {}) {
    for (const [path, hash] of Object.entries(hashes)) {
        const destination = join(directory, path);
        if (existsSync(destination)) {
            if (sha256(readFileSync(destination)) !== hash)
                throw Error(`Changed frozen toolchain file: ${path}`);
            continue;
        }
        const bytes = readFileSync(sourcePaths[path] || join(root, path));
        if (sha256(bytes) !== hash)
            throw Error(`Toolchain changed while freezing: ${path}`);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, bytes, { mode: 0o755 });
    }
}

export function buildInputs(root) {
    return {
        ...treeHashes(root, "src"),
        ...Object.fromEntries(
            [
                "package.json",
                "package-lock.json",
                "tsconfig.json",
                "scripts/build.mjs",
                "scripts/lib-sources.mjs",
            ].map((path) => [path, sha256(readFileSync(join(root, path)))]),
        ),
    };
}

export function buildProvenance(root) {
    let revision = null;
    try {
        if (
            resolve(git(root, ["rev-parse", "--show-toplevel"])) ===
            resolve(root)
        )
            revision = git(root, ["rev-parse", "HEAD"]);
    } catch {
        /* A normal source-archive build need not have Git metadata. */
    }
    return {
        revision,
        node: process.version,
        inputs: buildInputs(root),
        outputs: treeHashes(root, "dist/src"),
    };
}

export function verifyBuild(root, stamp) {
    if (!stamp.revision || !isDeepStrictEqual(stamp, buildProvenance(root)))
        throw Error(
            "Unverifiable compiler build; rebuild this revision before auditing",
        );
    return stamp;
}
