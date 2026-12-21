// Site IDs belong to one build. Report both maps without joining numeric IDs.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mdTable } from "../lib/stats.mjs";

const required = [
    "shared-1",
    "shared-5",
    "nested-1",
    "nested-2",
    "nested-3",
    "nested-5",
    "lookup-3",
    "preread-3",
    "getter-lookup",
    "getter-call",
    "direct-args-2-params-2",
    "indirect-args-2-params-2",
    "receiver-method-bound",
];
const userSite = (site) => /^js\.(main\$|fn\.)/.test(site.id);
const digest = (value) =>
    assert.match(value, /^[a-f0-9]{64}$/, "missing digest");

export function compareTraces(before, after) {
    for (const receipt of [before, after]) {
        assert.equal(receipt.complete, true, "incomplete trace matrix");
        assert.ok(!receipt.error, "trace diagnostic failed");
        assert.match(receipt.sourceCommit, /^[a-f0-9]{40}$/);
        digest(receipt.readerSha256);
        assert.ok(
            Number.isSafeInteger(receipt.iterations) && receipt.iterations > 0,
        );
        const ids = receipt.cases.map((entry) => entry.id);
        assert.equal(new Set(ids).size, ids.length, "duplicate trace case");
        for (const id of required)
            assert.ok(ids.includes(id), `missing trace ${id}`);
        for (const entry of receipt.cases) {
            for (const file of [
                "input.js",
                "program",
                "symbols.json",
                "qemu.log",
            ])
                digest(entry.checksums[file]);
            assert.ok(entry.counts.executions > 0, "empty trace");
            for (const kind of ["lookups", "methods", "guards"]) {
                const sites = entry.counts[kind];
                assert.equal(
                    new Set(sites.map((site) => site.id)).size,
                    sites.length,
                );
                for (const site of sites) {
                    const fields =
                        kind === "lookups"
                            ? [
                                  "entries",
                                  "methodEntries",
                                  "methodMisses",
                                  "methodBypasses",
                                  "slowLookups",
                              ]
                            : kind === "methods"
                              ? ["entries", "fast", "fallback"]
                              : ["entries", "hits", "misses"];
                    for (const field of fields)
                        assert.ok(
                            Number.isSafeInteger(site[field]) &&
                                site[field] >= 0,
                            `invalid ${kind}/${field}`,
                        );
                    if (kind === "methods")
                        assert.equal(site.entries, site.fast + site.fallback);
                    if (kind === "guards")
                        assert.equal(site.entries, site.hits + site.misses);
                }
            }
        }
    }
    assert.equal(before.iterations, after.iterations, "different trace inputs");
    assert.deepEqual(before.machine, after.machine, "different trace machines");
    assert.deepEqual(
        before.traceEnvironment,
        after.traceEnvironment,
        "different trace environments",
    );
    assert.equal(
        before.versions.node,
        after.versions.node,
        "different Node versions",
    );
    assert.equal(before.qemu, after.qemu, "different QEMU versions");
    assert.equal(
        before.readerSha256,
        after.readerSha256,
        "different trace readers",
    );
    assert.deepEqual(
        before.cases.map((c) => c.id).sort(),
        after.cases.map((c) => c.id).sort(),
    );
    for (const left of before.cases) {
        const right = after.cases.find((entry) => entry.id === left.id);
        assert.equal(
            left.checksums["input.js"],
            right.checksums["input.js"],
            `${left.id}: different source inputs`,
        );
    }
    const select = (receipt) => ({
        sourceCommit: receipt.sourceCommit,
        cases: receipt.cases.map((entry) => ({
            ...entry,
            counts: {
                executions: entry.counts.executions,
                ...Object.fromEntries(
                    ["lookups", "methods", "guards"].map((kind) => [
                        kind,
                        entry.counts[kind].filter(userSite),
                    ]),
                ),
            },
        })),
    });
    return {
        complete: true,
        scope: "All user-program sites, including setup and zero-entry sites; prelude sites excluded. IDs are local to each build. Counts are diagnostics, not timings or frame costs.",
        iterations: before.iterations,
        machine: before.machine,
        versions: before.versions,
        qemu: before.qemu,
        readerSha256: before.readerSha256,
        before: select(before),
        after: select(after),
    };
}

export function traceMarkdown(report) {
    const sections = [
        "# Paired source-site call traces",
        report.scope,
        `Iterations: ${report.iterations}. Before: ${report.before.sourceCommit}. After: ${report.after.sourceCommit}.`,
        `Reader SHA-256: ${report.readerSha256}.`,
    ];
    for (const phase of ["before", "after"]) {
        sections.push(`## ${phase}`);
        for (const entry of report[phase].cases) {
            sections.push(
                `### ${entry.id}`,
                mdTable(
                    [
                        "Lookup site",
                        "Entries",
                        "Method cache entries",
                        "Cache-fill misses",
                        "Bypasses",
                        "Slow lookups",
                    ],
                    entry.counts.lookups.map((s) => [
                        s.id,
                        s.entries,
                        s.methodEntries,
                        s.methodMisses,
                        s.methodBypasses,
                        s.slowLookups,
                    ]),
                ),
                mdTable(
                    ["Eligibility site", "Entries", "Fast", "Fallback"],
                    entry.counts.methods.map((s) => [
                        s.id,
                        s.entries,
                        s.fast,
                        s.fallback,
                    ]),
                ),
                mdTable(
                    ["Code-identity site", "Entries", "Hits", "Misses"],
                    entry.counts.guards.map((s) => [
                        s.id,
                        s.entries,
                        s.hits,
                        s.misses,
                    ]),
                ),
            );
        }
    }
    return sections.join("\n\n") + "\n";
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const [beforeDir, afterDir, out] = process.argv.slice(2);
    assert.ok(
        beforeDir && afterDir && out,
        "usage: report-traces.mjs BEFORE AFTER OUT",
    );
    const read = (dir) =>
        JSON.parse(readFileSync(resolve(dir, "trace-summary.json"), "utf8"));
    const report = compareTraces(read(beforeDir), read(afterDir));
    mkdirSync(out, { recursive: true });
    writeFileSync(
        resolve(out, "traces.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    writeFileSync(resolve(out, "traces.md"), traceMarkdown(report));
}
