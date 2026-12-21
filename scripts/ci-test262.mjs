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
}
