import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join, relative } from "node:path";
import { sha256 } from "../lib/json-memory.mjs";
import { median } from "../lib/stats.mjs";
import {
    controls,
    parseOptions,
    phases,
    program,
    runSelected,
    VerificationError,
} from "./run.mjs";
import {
    compareReports,
    distribution,
    evidenceDigest,
    replayCoverage,
    ratio,
    rules,
    schema,
    validateReport,
} from "./compare.mjs";
import { render } from "./markdown.mjs";
import { diagnosticPasses } from "./memory.mjs";

// Count logical record rows, excluding scalar and array rows. Encoding and
// I/O handle bytes, not objects. Generation does not produce a UTF-8 body.
function rates(spec, phase, expected, ms) {
    const objects =
        !["encode", "read", "write"].includes(phase) &&
        spec.group !== "strings" &&
        (spec.group !== "numbers" || spec.variant === "mixed") &&
        !["numeric-array", "deep-arrays"].includes(spec.variant);
    const bytes = expected.inputBytes ?? expected.outputBytes;
    return {
        utf8MBps: phase !== "generate" && ms > 0 ? bytes / 1000 / ms : null,
        objectsPerSecond: objects && ms > 0 ? (spec.rows * 1000) / ms : null,
    };
}

function processStats(processes, runs) {
    assert.equal(processes.length, runs, "Incomplete process samples");
    const sequences = processes.map((p) => p.sequence);
    assert.ok(
        sequences.every(Number.isSafeInteger) &&
            new Set(sequences).size === runs,
        "Invalid sample references",
    );
    const peaks = processes
        .map((p) => p.peakRssBytes)
        .filter((n) => n !== null);
    return {
        sequences,
        peakRssBytes: peaks.length ? distribution(peaks) : null,
    };
}

// A stable dataset alone cannot detect a change to the timed operation.
function sourceHash(mode) {
    const files = [
        "fixtures.mjs",
        "operations.mjs",
        "worker.mjs",
        "native.mjs",
        "http.mjs",
        "../01_hello.js",
        ...controls(mode).map((c) => "../" + c.script),
    ];
    return sha256(
        JSON.stringify(
            files.map((file) => [
                file,
                sha256(readFileSync(new URL(file, import.meta.url))),
            ]),
        ),
    );
}

function workload(spec, row, config) {
    const { rt, phase, id, processes, expected, verification } = row;
    const key = { id, phase, rt };
    if (!program(rt, phase)) {
        assert.ok(row.unsupported && !processes.length);
        return { ...key, unsupported: row.unsupported };
    }
    const { sequence, repetitions, ...actual } = verification;
    assert.equal(
        repetitions,
        replayCoverage(config).repetitions,
        "Incomplete JSON replay",
    );
    const check =
        phase === "parse"
            ? { valueChecksum: expected.valueChecksum }
            : expected;
    assert.deepEqual(actual, check, "Verification mismatch");
    const coldMs = distribution(processes.map((p) => p.coldMs));
    const warmMs = distribution(
        processes.map((p) => {
            assert.equal(p.warmupMs.length, config.warmups);
            assert.equal(p.warmMs.length, config.iterations);
            assert.ok(
                p.warmMs.every((n) => Number.isFinite(n) && n >= 0),
                "Invalid warmed iteration",
            );
            return median(p.warmMs);
        }),
    );
    const probes = row.diagnostics ?? [];
    if (config.diagnostics)
        assert.deepEqual(
            probes.map((p) => p.pass),
            diagnosticPasses(rt),
        );
    for (const probe of probes) {
        assert.deepEqual(probe.verification, check);
        // A missing native hook otherwise looks like an all-null event pass.
        // The ABI always reports managed allocations, including measured zero.
        if (rt === "nona" && probe.pass === "events")
            assert.ok(
                Number.isSafeInteger(probe.events?.managedAllocations) &&
                    probe.events.managedAllocations >= 0,
                "Missing native JSON diagnostic counters for " + phase,
            );
    }
    const rss = probes.find((p) => p.pass === "rss");
    return {
        ...key,
        verification: sequence,
        ...processStats(processes, config.runs),
        timings: { coldMs, warmMs },
        ...rates(spec, phase, expected, warmMs.median),
        phaseMemory: rss
            ? {
                  sampledPeakRssBytes: rss.sampledPeakRssBytes,
                  sampleCount: rss.sampleCount,
                  intervalMs: rss.intervalMs,
                  events:
                      probes.find((p) => p.pass === "events")?.events ?? null,
                  evidence: probes.map((p) => p.evidence),
              }
            : null,
    };
}

function addRatios(results) {
    const key = (id, phase, rt) => [id, phase, rt].join("/");
    const lookup = new Map(results.map((r) => [key(r.id, r.phase, r.rt), r]));
    for (const row of results) {
        if (row.unsupported) continue;
        const phase = row.phase === "direct" ? "stringify-encode" : row.phase;
        row.ratios = {};
        for (const rt of ["node", "bun"]) {
            const ref = lookup.get(key(row.id, phase, rt));
            if (!ref || row.rt === rt) continue;
            row.ratios[rt] = Object.fromEntries(
                Object.entries(row.timings).map(([metric, stats]) => [
                    metric,
                    ratio(stats.median, ref.timings[metric].median),
                ]),
            );
        }
    }
}

// Consume the runner's successful, verified result only. Walk the requested
// matrix so a missing runtime, phase or control cannot become a baseline.
export function summarizeRun(data, raw) {
    const { out, cases, ...config } = data.config;
    const { runs, runtimes } = config;
    const { versions, machine, target, builds } = data;
    assert.match(versions.commit, /^[0-9a-f]{40}$/);
    assert.ok(
        versions.node && runtimes.every((rt) => versions[rt]),
        "Missing runtime version",
    );
    if (runtimes.includes("nona")) {
        const scripts = new Set([
            "01_hello.js",
            ...controls(config.mode).map((c) => c.script),
        ]);
        for (const spec of cases)
            for (const phase of phases(spec))
                scripts.add(program("nona", phase));
        for (const script of scripts) {
            const build = builds[script];
            assert.ok(
                build?.ok &&
                    Number.isSafeInteger(build.bytes) &&
                    build.bytes > 0 &&
                    Number.isFinite(build.seconds) &&
                    build.seconds >= 0,
                "Invalid Nona build: " + script,
            );
        }
    }
    const results = [];
    const fixtures = {};
    for (const rt of runtimes) {
        const startup = data.startup.filter((p) => p.rt === rt);
        results.push({
            id: "01_hello.js",
            phase: "startup",
            rt,
            ...processStats(startup, runs),
            timings: {
                wallMs: distribution(startup.map((p) => p.wallSeconds * 1000)),
            },
        });
    }
    let index = 0;
    for (const spec of cases) {
        const expected = data.results[index].expected;
        fixtures[spec.id] = { spec, expected };
        for (const phase of phases(spec)) {
            for (const rt of runtimes) {
                const row = data.results[index++];
                assert.deepEqual(
                    [row?.id, row?.phase, row?.rt],
                    [spec.id, phase, rt],
                    "Incomplete workload matrix",
                );
                assert.deepEqual(row.expected, expected);
                results.push(workload(spec, row, config));
            }
        }
    }
    assert.equal(index, data.results.length);
    index = 0;
    for (const { script, scale, keys } of controls(config.mode)) {
        for (const rt of runtimes) {
            const control = data.controls[index++];
            assert.deepEqual(
                [control?.script, control?.scale, control?.rt],
                [script, scale, rt],
                "Missing release control",
            );
            const { expected, processes } = control;
            const { bytes, check } = expected.metrics;
            fixtures[script] = {
                scale,
                codeUnits: bytes,
                check,
                hash: expected.hash,
            };
            results.push({
                id: script,
                phase: "control",
                rt,
                ...processStats(processes, runs),
                timings: Object.fromEntries(
                    keys.map((k) => [
                        k + "Ms",
                        distribution(processes.map((p) => p.metrics[k])),
                    ]),
                ),
            });
        }
    }
    assert.equal(index, data.controls.length);
    addRatios(results);
    const info = {
        ...config,
        versions,
        machine,
        target,
        sourceHash: sourceHash(config.mode),
        replay: replayCoverage(config),
        os: platform(),
        release: release(),
        arch: arch(),
        date: new Date().toISOString(),
    };
    const report = {
        schema,
        ok: true,
        validation: "passed",
        info,
        raw,
        fixtures,
        builds,
        results,
        rules,
        memory: data.memory,
        eventFields: data.diagnostics?.eventFields ?? null,
    };
    report.digest = evidenceDigest(report);
    return report;
}

export async function runSuite(args, outDir) {
    const {
        suite,
        out,
        baseline,
        confirm,
        "compiler-config": manifest,
        ...options
    } = parseOptions(args, ["suite", "baseline", "confirm", "compiler-config"]);
    if (confirm && !baseline) throw new Error("--confirm requires --baseline");
    function saved(file) {
        if (!file) return;
        if (!relative(file, join(outDir, "json.json")))
            throw new Error("Use a separate --out to preserve saved evidence");
        const report = JSON.parse(readFileSync(file, "utf8"));
        validateReport(report);
        return report;
    }
    const before = saved(baseline);
    const previous = saved(confirm);
    const directory = "json-raw-" + randomUUID();
    const path = join(outDir, directory);
    options.runtimes ??= "node,bun,nona";
    let data;
    try {
        data = await runSelected({ ...options, out: path });
    } catch (error) {
        const validation =
            error instanceof VerificationError ? "failed" : "incomplete";
        const raw = existsSync(path) ? { directory } : null;
        const evidence = raw ? `\n\nPartial evidence in \`${directory}\`.` : "";
        return {
            schema,
            ok: false,
            validation,
            info: options,
            error: error.message,
            raw,
            md: `# JSON benchmark (${schema})\n\nValidation ${validation}. ${error.message}${evidence}`,
        };
    }
    const report = summarizeRun(data, {
        directory,
        samples: "raw.json",
        children: "children.jsonl",
        sha256: sha256(readFileSync(join(path, "raw.json"))),
    });
    if (before) report.comparison = compareReports(before, report, previous);
    report.md = render(report);
    return report;
}
