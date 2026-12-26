import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
    assess,
    compareReports,
    distribution,
    evidenceDigest,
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
            row.verification = {
                sequence: ++sequence,
                repetitions: 5,
                ...expected,
            };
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

test("verification changes preserve the hosted baseline's measured source hash", () => {
    const file = new URL(
        "./baselines/linux-x64-b4b4f7d11439f5a7b8159d1606b9935966f5c114.json",
        import.meta.url,
    );
    const baseline = JSON.parse(readFileSync(file, "utf8"));
    validateReport(baseline);
    assert.equal(report("candidate").info.sourceHash, baseline.info.sourceHash);
});

test("replay coverage distinguishes legacy reports without changing the timing baseline", () => {
    const candidate = report("candidate");
    assert.deepEqual(candidate.info.replay, {
        protocol: "full-replay-v1",
        repetitions: 5,
    });
    const old = report("old");
    delete old.info.replay;
    old.digest = evidenceDigest(old);
    const first = report("first");
    delete first.info.replay;
    first.digest = evidenceDigest(first);
    const comparison = compareReports(old, candidate, first);
    assert.deepEqual(comparison.legacyReplay, ["baseline", "confirmation"]);
    assert.match(
        render({ ...candidate, comparison }),
        /Legacy reports.*baseline, confirmation/,
    );
    assert.match(render(candidate), /full-replay-v1.*5 operations/);
    assert.deepEqual(compareReports(candidate, report("new")).legacyReplay, []);
    for (const replay of [
        null,
        { protocol: "other", repetitions: 5 },
        { protocol: "full-replay-v1", repetitions: 1 },
    ]) {
        const damaged = report("bad");
        damaged.info.replay = replay;
        damaged.digest = evidenceDigest(damaged);
        assert.throws(() => validateReport(damaged), /replay/);
    }
});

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
        (d) => delete find(d, "write").verification.repetitions,
        (d) => (find(d, "stringify").verification.repetitions = 1),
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

for (const { name, phase, effect, message, status = "failed" } of [
    {
        name: "a verification child exit leaves incomplete evidence",
        phase: "parse",
        effect: "process.exit(23)",
        message: /Child failed: 23/,
        status: "incomplete",
    },
    {
        name: "an unexpected checksum fails validation",
        phase: "parse",
        effect: "console.log('bad checksum')",
        message: /Parsed checksum mismatch/,
    },
    {
        name: "verification rejects a property dropped only on the first warmed stringify",
        phase: "stringify",
        effect: `
            const stringify = JSON.stringify;
            let calls = 0;
            let first;
            JSON.stringify = (value, ...args) => {
                const text = stringify(value, ...args);
                if (!value?.ok) return text;
                first ??= value;
                return first === value && ++calls === 4 ? text.replace('"ok":true,', '') : text;
            };`,
        message: /Iteration 4: Output mismatch/,
    },
    {
        name: "verification rejects a wrong final warmed parse checksum",
        phase: "parse",
        effect: `
            const parse = JSON.parse;
            let calls = 0;
            JSON.parse = (text, reviver) => {
                const value = parse(text, reviver);
                if (reviver && ++calls === 5) delete value[0].id;
                return value;
            };`,
        message: /Iteration 5: Parsed checksum mismatch/,
    },
    {
        name: "verification rejects the first bad parse before a later exception",
        phase: "parse",
        effect: `
            const parse = JSON.parse;
            let calls = 0;
            JSON.parse = (text, reviver) => {
                const value = parse(text, reviver);
                if (!reviver) return value;
                if (++calls === 2) delete value[0].id;
                if (calls === 3) throw Error("parsed after mismatch");
                return value;
            };`,
        message: /Iteration 2: Parsed checksum mismatch/,
    },
    {
        name: "verification rejects appending instead of overwriting on a second write",
        phase: "write",
        effect: `
            const fs = (await import("node:fs")).default;
            const {syncBuiltinESMExports}=await import("node:module");
            const write = fs.writeFileSync;
            let writes = 0;
            fs.writeFileSync = (file, data, options) => {
                if (file === "output.json" && ++writes > 2) throw Error("wrote after mismatch");
                return write(file, data, file === "output.json" && fs.existsSync(file) ? {flag:"a"} : options);
            };
            syncBuiltinESMExports();`,
        message: /Iteration 2: Output mismatch/,
    },
    {
        name: "verification rejects adjacent corrupted reads before the final correct read",
        phase: "read",
        effect: `
            const fs = (await import("node:fs")).default;
            const { syncBuiltinESMExports } = await import("node:module");
            const read = fs.readFileSync;
            let reads = 0;
            fs.readFileSync = (file, ...args) => {
                const result = read(file, ...args);
                if (file === "input.json" && [3, 4].includes(++reads)) result[1] ^= 1;
                return result;
            };
            syncBuiltinESMExports();`,
        message: /Iteration 2: Output mismatch/,
    },
    {
        name: "verification rejects transient same-size HTTP body corruption",
        phase: "http-end",
        effect: `
            const stringify = JSON.stringify;
            let calls = 0;
            JSON.stringify = (value, ...args) => {
                const text = stringify(value, ...args);
                return value?.ok && ++calls === 4 ? text.replace('"ok"', '"OK"') : text;
            };`,
        message: /Iteration 4: Output mismatch/,
    },
]) {
    test(name, (t) => {
        const dir = mkdtempSync(join(root, "bench", "json-failure-"));
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        const out = join(dir, status);
        const source = `if (process.env.JSON_VERIFY === '1' && process.env.JSON_PHASE === '${phase}') { ${effect} }`;
        const child = spawnSync(
            process.execPath,
            [
                "bench/report.mjs",
                "--suite",
                "json",
                "--runtimes",
                "node",
                "--only",
                phase === "parse"
                    ? "parse.parsing.reviver.128"
                    : "stringify.application.http.128",
                "--runs",
                "1",
                "--warmups",
                "2",
                "--iterations",
                "2",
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
        const raw = join(out, result.raw.directory);
        assert.deepEqual(
            readdirSync(join(raw, "child")).filter((name) =>
                /^output(?:-\d+)?\.json$/.test(name),
            ),
            [],
        );
        const failure = JSON.parse(
            readFileSync(join(raw, "failure.json"), "utf8"),
        );
        assert.equal(failure.current.pass, "verify");
        assert.equal(failure.current.phase, phase);
        const partial = JSON.parse(
            readFileSync(join(raw, "partial.json"), "utf8"),
        );
        assert.deepEqual(find(partial, phase, "node").processes, []);
    });
}

test("compare like fixtures, machines, runtimes and sampling configurations only", () => {
    const baseline = report("base");
    for (const change of [
        (d) => (d.machine.cpu = "different"),
        (d) => (d.versions.bun = "2"),
        (d) => (d.target = "different"),
        (d) => {
            d.config.warmups = 0;
            for (const row of d.results) {
                if (row.verification) row.verification.repetitions = 4;
                for (const p of row.processes) p.warmupMs = [];
            }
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

test("decimal IQR and slowdown boundaries preserve strict and inclusive thresholds", () => {
    const steady = (ms) => distribution(Array(5).fill(ms));
    const spread = (q3) => distribution([2, 2, 2, q3, q3]);
    for (const [sample, status] of [
        [spread(2.2), "needs-repeat"],
        [spread(2.2000000001), "noisy"],
    ]) {
        assert.equal(assess(sample, steady(3)), status);
        assert.equal(assess(steady(1), sample), status);
    }
    assert.equal(assess(steady(3), steady(3.3)), "needs-repeat");
    assert.equal(assess(steady(3), steady(3.2999999999)), "within-threshold");

    // A 0.4 ms increase exactly twice the 0.2 ms IQR must stay unflagged.
    const candidate = (q1) => distribution([q1, q1, 2.4, 2.4, 2.4]);
    assert.equal(assess(steady(2), candidate(2.2)), "within-threshold");
    assert.equal(assess(steady(2), candidate(2.2000000001)), "needs-repeat");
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
