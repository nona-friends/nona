import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
    assess,
    compareReports,
    distribution,
    validateReport,
} from "./compare.mjs";
import { summarizeRun } from "./report.mjs";
import { render } from "./markdown.mjs";
import { controls, phases, program } from "./run.mjs";
import { root } from "../lib/measure.mjs";
import { selectCases } from "./matrix.mjs";
import { decodeEvents } from "./memory.mjs";
import { sha256 } from "../lib/json-memory.mjs";

const spec = selectCases().find((c) => c.group === "homogeneous");
const expected = { outputBytes: 100000, outputSha256: sha256("fixture") };

// Construct runner-shaped evidence without launching a compiler or depending
// on any runtime clocks. Warmups and cold times intentionally dwarf warm times.
function evidence(time = 10) {
    const runtimes = ["node", "bun", "nona"];
    const config = {
        mode: "smoke",
        cases: [spec],
        runs: 5,
        runtimes,
        warmups: 1,
        iterations: 3,
        diagnostics: true,
    };
    const data = {
        config,
        machine: { cpu: "test" },
        versions: {
            commit: "a".repeat(40),
            node: "v26",
            bun: "1",
            nona: "0.38",
        },
        target: "linux-x64",
        builds: Object.fromEntries(
            [
                "01_hello.js",
                "json/native.mjs",
                ...controls(config.mode).map((c) => c.script),
            ].map((script) => [script, { ok: true, bytes: 1024, seconds: 1 }]),
        ),
        startup: [],
        results: [],
        controls: [],
    };
    let sequence = 0;
    const processes = (rt, values) =>
        Array.from({ length: 5 }, () => ({
            sequence: ++sequence,
            rt,
            peakRssBytes: rt === "node" ? null : 1024,
            ...values,
        }));
    for (const rt of runtimes)
        data.startup.push(...processes(rt, { wallSeconds: 0.5 }));
    for (const phase of phases(spec)) {
        for (const rt of runtimes) {
            const row = { phase, id: spec.id, rt, expected, processes: [] };
            data.results.push(row);
            if (!program(rt, phase)) {
                row.unsupported = "nona:json only";
                continue;
            }
            row.verification = { sequence: ++sequence, ...expected };
            const t = rt === "nona" ? time : rt === "bun" ? 5 : 20;
            row.processes = processes(rt, {
                coldMs: 500,
                warmupMs: [999],
                warmMs: [t, t, 100],
            });
            row.diagnostics = [
                {
                    pass: "rss",
                    verification: expected,
                    sampledPeakRssBytes: null,
                    sampleCount: 0,
                },
            ];
            if (rt === "nona")
                row.diagnostics.push({
                    pass: "events",
                    verification: expected,
                    events: decodeEvents(
                        ["builderCopied", "managedAllocations"],
                        [0, 0, 0, 0],
                    ),
                });
            if (rt === "node")
                row.diagnostics.push({
                    pass: "events",
                    verification: expected,
                    events: decodeEvents([], null, {
                        before: 100,
                        after: 420,
                        start: 1,
                        finish: 2,
                        gc: [],
                    }),
                });
        }
    }
    for (const { script, scale, keys } of controls(config.mode)) {
        const metrics = {
            bytes: 100,
            check: 1,
            ...Object.fromEntries(keys.map((k) => [k, 3])),
        };
        for (const rt of runtimes)
            data.controls.push({
                rt,
                script,
                scale,
                expected: { metrics, hash: null },
                processes: processes(rt, { metrics }),
            });
    }
    return data;
}

const report = (name, data = evidence()) =>
    summarizeRun(data, { sha256: sha256(name) });
const find = (r, phase, rt = "nona") =>
    r.results.find((row) => row.phase === phase && row.rt === rt);

test("summarize per-process medians, retain separate cold, memory and equivalent byte paths", () => {
    const data = evidence();
    const row = find(data, "stringify");
    // Pooled median would be 90. The five process medians are 1, 2, 3, 90, 90.
    row.processes.forEach((p, i) => {
        const n = [1, 2, 3, 90, 90][i];
        p.warmMs = [n, n, 100];
    });
    const r = report("a", data);
    const result = find(r, "stringify");
    assert.deepEqual(result.timings.warmMs, {
        n: 5,
        min: 1,
        max: 90,
        q1: 2,
        q3: 90,
        median: 3,
        iqr: 88,
        p95: null,
    });
    assert.equal(result.timings.coldMs.median, 500);
    assert.equal(find(r, "startup").timings.wallMs.median, 500);
    assert.equal(find(r, "direct").utf8MBps, 10);
    assert.equal(find(r, "direct").objectsPerSecond, 100000);
    assert.equal(find(r, "read").objectsPerSecond, null);
    assert.equal(find(r, "generate").utf8MBps, null);
    assert.equal(find(r, "direct").ratios.node.warmMs, 0.5);
    assert.equal(find(r, "direct").ratios.bun.warmMs, 2);
    assert.equal(find(r, "direct", "node").timings, undefined);
    assert.equal(find(r, "encode", "node").peakRssBytes, null);
    assert.equal(result.peakRssBytes.median, 1024);
    assert.equal(result.phaseMemory.sampledPeakRssBytes, null);
    assert.equal(result.phaseMemory.events.builderCopied, 0);
    assert.equal(result.phaseMemory.events.finalCopied, null);
    assert.equal(result.phaseMemory.events.gcCount, null);
    const node = find(r, "stringify", "node").phaseMemory.events;
    assert.equal(node.totalAllocatedBytes, 320);
    assert.equal(node.gcCount, 0);
    assert.equal(node.gcPauseMs, 0);
    assert.equal(find(r, "stringify", "bun").phaseMemory.events, null);
    assert.match(render(r), /\| 320 \| 0 \| 0 \|/);
    assert.match(render(r), /Growth copies/);
});

test("percentiles require 20 independent processes and invalid measurements are never filtered", () => {
    const samples = Array.from({ length: 20 }, (_, i) => i + 1);
    assert.equal(distribution(samples.slice(1)).p95, null);
    assert.equal(distribution(samples).p95, 19.05);
    for (const bad of [[], [1, NaN], [null], [-1], [Infinity]])
        assert.throws(() => distribution(bad));
});

test("missing, failed, duplicate and mismatched evidence cannot support comparisons", () => {
    for (const damage of [
        (d) => d.startup.pop(),
        (d) => d.results.pop(),
        (d) => d.controls.pop(),
        (d) => (d.builds["json/native.mjs"].ok = false),
        (d) => delete d.versions.bun,
        (d) => find(d, "encode").processes.pop(),
        (d) => find(d, "write").processes[0].warmMs.pop(),
        (d) => find(d, "write").processes.fill(find(d, "write").processes[0]),
        (d) => (find(d, "read").verification.outputSha256 = "wrong"),
        (d) => find(d, "direct").diagnostics.pop(),
        (d) =>
            (find(d, "direct").diagnostics[1].events = decodeEvents([], null)),
        (d) => find(d, "read", "node").diagnostics.pop(),
    ]) {
        const data = evidence();
        damage(data);
        assert.throws(() => report("broken", data));
    }
    const saved = report("first");
    validateReport(JSON.parse(JSON.stringify(saved)));
    assert.throws(() => validateReport({ ...saved, ok: false }));
    assert.throws(() => validateReport({ ...saved, validation: "failed" }));
    find(saved, "encode").timings.warmMs.median++;
    assert.throws(() => validateReport(saved), /Invalid/);
});

test("child exits and checksum mismatches produce distinct failures without advisory results", (t) => {
    const dir = mkdtempSync(join(root, "bench", "json-failure-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [status, effect, message] of [
        ["incomplete", "process.exit(23)", /Child failed: 23/],
        ["failed", "console.log('bad checksum')", /Parsed checksum mismatch/],
    ]) {
        const out = join(dir, status);
        // Fault injection is scoped to the verification child in this run.
        const source = "if (process.env.JSON_VERIFY === '1') " + effect;
        const child = spawnSync(
            process.execPath,
            [
                "bench/report.mjs",
                "--suite",
                "json",
                "--runtimes",
                "node",
                "--only",
                "parse.parsing.reviver.128",
                "--runs",
                "1",
                "--out",
                out,
            ],
            {
                cwd: root,
                encoding: "utf8",
                timeout: 30000,
                env: {
                    ...process.env,
                    NODE_OPTIONS:
                        "--import=data:text/javascript," +
                        encodeURIComponent(source),
                },
            },
        );
        assert.equal(child.status, 1, child.stderr);
        const result = JSON.parse(readFileSync(join(out, "json.json"), "utf8"));
        assert.equal(result.validation, status);
        assert.match(result.error, message);
        assert.equal(result.comparison, undefined);
        assert.throws(() => validateReport(result));
        const failure = JSON.parse(
            readFileSync(
                join(out, result.raw.directory, "failure.json"),
                "utf8",
            ),
        );
        assert.equal(failure.current.pass, "verify");
    }
});

test("compare like fixtures, machines, runtimes and sampling configurations only", () => {
    const baseline = report("base");
    for (const change of [
        (d) => (d.machine.cpu = "different"),
        (d) => (d.versions.bun = "2"),
        (d) => (d.target = "different"),
        (d) => {
            d.config.warmups = 0;
            for (const row of d.results)
                for (const p of row.processes) p.warmupMs = [];
        },
        (d) => (d.config.cases = [{ ...spec, seed: 99 }]),
    ]) {
        const data = evidence();
        change(data);
        assert.throws(
            () => compareReports(baseline, report("candidate", data)),
            /Incompatible/,
        );
    }
});

test("practical and noise thresholds apply on both sides, even for a large apparent slowdown", () => {
    const steady = distribution([100, 100, 100, 100, 100]);
    const noisy = distribution([80, 90, 100, 110, 120]);
    assert.equal(
        assess(steady, distribution([120, 120, 120, 120])),
        "insufficient",
    );
    assert.equal(assess(steady, distribution([0, 0, 0, 0, 0])), "unavailable");
    assert.equal(
        assess(noisy, distribution([200, 200, 200, 200, 200])),
        "noisy",
    );
    assert.equal(assess(steady, noisy), "noisy");
    assert.equal(
        assess(steady, distribution([109, 109, 109, 109, 109])),
        "within-threshold",
    );
    assert.equal(
        assess(steady, distribution([105, 105, 110, 110, 115])),
        "within-threshold",
    );
    assert.equal(
        assess(steady, distribution([110, 110, 110, 110, 110])),
        "needs-repeat",
    );
});

test("confirmation requires an independent matching candidate at the same commit", () => {
    const base = report("base");
    const data = evidence(12);
    data.versions.commit = "b".repeat(40);
    const first = report("first", data);
    const second = report("second", data);
    const status = (...args) =>
        compareReports(...args).changes.find(
            (c) =>
                c.rt === "nona" &&
                c.phase === "stringify" &&
                c.metric === "warmMs",
        ).status;
    assert.equal(status(base, first), "needs-repeat");
    assert.equal(status(base, second, first), "confirmed");
    assert.ok(second.ok);
    assert.throws(() => status(base, first, first), /Independent/);
    assert.throws(
        () => status(base, second, report("other")),
        /same candidate commit/,
    );
    const unchanged = evidence();
    unchanged.versions.commit = data.versions.commit;
    assert.equal(
        status(base, second, report("fast", unchanged)),
        "needs-repeat",
    );
});

test("offline comparison accepts downloaded reports without raw directories", (t) => {
    const dir = mkdtempSync(join(root, "bench", "json-compare-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const reports = [
        report("baseline"),
        report("second", evidence(12)),
        report("first", evidence(12)),
    ];
    const files = reports.map((r, i) => {
        const file = join(dir, i + ".json");
        writeFileSync(file, JSON.stringify(r));
        return file;
    });
    for (const n of [2, 3]) {
        const child = spawnSync(
            process.execPath,
            [join(root, "bench/json/compare.mjs"), ...files.slice(0, n)],
            { cwd: dir, encoding: "utf8" },
        );
        assert.equal(child.status, 0, child.stderr);
        assert.deepEqual(
            JSON.parse(child.stdout),
            compareReports(...reports.slice(0, n)),
        );
    }
});
