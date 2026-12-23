import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const digest = (paths) =>
    createHash("sha256").update(JSON.stringify(paths)).digest("hex");

// Partition only after applying every existing runner filter. Interleave sorted
// paths so a slow subdirectory cannot dominate a single VM.
export function partition(paths, part, total = 3) {
    if (
        !Number.isSafeInteger(total) ||
        total < 1 ||
        !Number.isSafeInteger(part) ||
        part < 1 ||
        part > total ||
        paths.length < total ||
        new Set(paths).size !== paths.length
    )
        throw Error("Invalid Test262 partition");
    return {
        paths: paths.filter((_, i) => i % total === part - 1),
        shard: { part, total, size: paths.length, sha256: digest(paths) },
    };
}

export function partitionFiltered(paths, group, env) {
    const promisePart = env.TEST262_PROMISE_PART;
    if (
        promisePart &&
        (group !== "built-ins/Promise" || env.TEST262_TYPEDARRAY_PART)
    )
        throw Error("Promise sharding requires the main Promise group only");
    const part = promisePart || env.TEST262_TYPEDARRAY_PART;
    return part ? partition(paths, Number(part)) : { paths };
}

export function combine(reports, group = "built-ins/TypedArray") {
    const [{ shard: first, ...base }] = reports;
    const { part, total, size, sha256 } = first;
    if (
        total !== 3 ||
        reports.length !== total ||
        base.group !== group ||
        !Number.isSafeInteger(size) ||
        size < total
    )
        throw Error("Missing " + group + " shards");
    const meta = ({ shard, date, results, counts, ...settings }) => settings;
    const results = [],
        parts = new Set();
    for (const report of reports) {
        const n = report.shard.part;
        if (
            !Number.isInteger(n) ||
            n < 1 ||
            n > total ||
            parts.has(n) ||
            !isDeepStrictEqual({ ...first, part: n }, report.shard) ||
            !isDeepStrictEqual(meta(base), meta(report))
        )
            throw Error("Incompatible " + group + " reports");
        parts.add(n);
        const rows = report.results;
        if (rows.length !== Math.ceil((size - n + 1) / total))
            throw Error("Incomplete " + group + " report");
        rows.forEach((row, i) => {
            if (
                !row.path.startsWith(base.group + "/") ||
                !["pass", "fail", "skip"].includes(row.outcome)
            )
                throw Error("Invalid " + group + " row");
            results[i * total + n - 1] = row;
        });
        for (const outcome of ["pass", "fail", "skip"])
            if (
                report.counts[outcome] !==
                rows.filter((r) => r.outcome === outcome).length
            )
                throw Error("Inconsistent " + group + " counts");
    }
    const paths = results.map((r) => r.path);
    if (
        results.length !== size ||
        new Set(paths).size !== size ||
        digest(paths) !== sha256
    )
        throw Error("Test262 coverage mismatch");
    const counts = { pass: 0, fail: 0, skip: 0 };
    for (const result of results) counts[result.outcome]++;
    return { ...base, date: new Date().toISOString(), counts, results };
}

// Check against the pinned Git tree, independently of the runner's selection
// and the digest supplied by the shards. Promise.any runs without sharding.
export function verifyPromise(report, group, files, revision, os) {
    const target = {
        "ubuntu-24.04": "linux-x64",
        "windows-latest": "win32-x64",
    }[os];
    if (
        !target ||
        !revision ||
        report.target !== target ||
        report.revision !== revision ||
        report.group !== group ||
        report.runAsync !== true ||
        report.gcStress !== true ||
        report.jobs !== 4 ||
        report.runtimeTimeout !== 180000
    )
        throw Error("Unexpected Test262 profile for " + group);
    const paths = files
        .filter(
            (file) =>
                file.startsWith("test/" + group + "/") &&
                file.endsWith(".js") &&
                !file.includes("_FIXTURE") &&
                !file.includes("ctx-non-ctor.js") &&
                !file.includes("proto-from-ctor-realm.js") &&
                (group === "built-ins/Promise/any" ||
                    !/^test\/built-ins\/Promise\/(any|allKeyed|allSettledKeyed|try|withResolvers)\//.test(
                        file,
                    )),
        )
        .map((file) => file.slice(5))
        .sort();
    if (
        !paths.length ||
        !isDeepStrictEqual(
            report.results.map((row) => row.path),
            paths,
        )
    )
        throw Error("Incomplete Test262 inventory for " + group);
    const counts = { pass: 0, fail: 0, skip: 0 };
    for (const row of report.results) {
        if (!["pass", "fail", "skip"].includes(row.outcome))
            throw Error("Invalid Test262 outcome for " + group);
        counts[row.outcome]++;
    }
    if (
        !isDeepStrictEqual(counts, report.counts) ||
        !counts.pass ||
        counts.fail
    )
        throw Error("Failed or inconsistent Test262 results for " + group);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const promise = process.argv[2] === "--promise";
    const prefix = promise
        ? "work/promise-validation/promise-"
        : "work/typedarray-";
    const report = combine(
        [1, 2, 3].map((i) =>
            JSON.parse(readFileSync(prefix + i + ".json", "utf8")),
        ),
        promise ? "built-ins/Promise" : "built-ins/TypedArray",
    );
    writeFileSync(
        promise
            ? "work/promise-validation/test262-promise.json"
            : "work/test262-typedarray-report.json",
        JSON.stringify(report, null, 2) + "\n",
    );
    if (report.counts.fail) process.exitCode = 1;
    if (promise) {
        const root = "work/promise-validation/";
        const files = readFileSync(root + "paths.txt", "utf8").split(/\r?\n/);
        const profile = [files, process.env.TEST262_REF, process.argv[3]];
        verifyPromise(report, "built-ins/Promise", ...profile);
        verifyPromise(
            JSON.parse(readFileSync(root + "test262-any.json", "utf8")),
            "built-ins/Promise/any",
            ...profile,
        );
    }
}
