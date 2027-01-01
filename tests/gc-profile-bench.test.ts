import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import http from "node:http";
import { EventEmitter } from "node:events";

const source = (name: string) =>
    import(pathToFileURL(resolve("scripts", name)).href);
const {
    checkedProfile,
    gcProfileSoakEnv,
    profileSummary,
    comparisons,
    order,
    percent,
    workloadCheck,
    validateHttp,
    runBounded,
    markdown,
} = await source("gc-profile-bench-support.mjs");
const { attributionBytes, storageBytes } = await source(
    "gc-profile-attribution.mjs",
);
const { controlledShutdown, seededRandom, readConfig } = await source(
    "http-soak-evidence.mjs",
);
const { evaluateRun, postWarmupSummary, newHistogram, record, quantile } =
    await source("http-soak-support.mjs");

test("measurement CLI refuses local execution before creating output", async () => {
    const out = resolve("work/gc-profile-local-refusal");
    assert.equal(existsSync(out), false);
    const r = await runBounded(
        process.execPath,
        [resolve("scripts/gc-profile-bench.mjs"), "--out", out],
        {
            env: { GITHUB_ACTIONS: "false", RUNNER_ENVIRONMENT: "self-hosted" },
            timeoutMs: 3000,
        },
    );
    assert.equal(r.code, 1);
    assert.match(r.stderr, /GitHub-hosted/);
    assert.equal(existsSync(out), false);
});

test("post-warm-up throughput includes slow aborts and quantiles merge bins", () => {
    const histograms = Array.from({ length: 5 }, () => newHistogram());
    record(histograms[0], 1000);
    record(histograms[1], 1000);
    record(histograms[2], 1);
    for (let i = 0; i < 19; i++) record(histograms[3], 10);
    record(histograms[4], 1000);
    const samples = [
        {
            phase: "baseline",
            intervalStart: 0,
            intervalEnd: 0,
            requests: 0,
            failed: 0,
        },
        {
            phase: "load",
            intervalStart: 0,
            intervalEnd: 10,
            observation: "complete",
            requests: 1,
            failed: 0,
        },
        {
            phase: "load",
            intervalStart: 10,
            intervalEnd: 20,
            observation: "complete",
            requests: 2,
            failed: 0,
        },
        {
            phase: "load",
            intervalStart: 20,
            intervalEnd: 30,
            observation: "complete",
            requests: 19,
            failed: 0,
        },
        {
            phase: "load",
            intervalStart: 30,
            intervalEnd: 31,
            observation: "terminal-partial",
            requests: 1,
            failed: 0,
        },
    ];
    const result = postWarmupSummary(samples, histograms, 10 / 60);
    assert.equal(result.seconds, 20);
    assert.equal(result.requests, 21);
    assert.equal(result.successfulRequests, 21);
    assert.equal(result.histogramSamples, 20);
    assert.equal(result.successfulRps, 1.05);
    assert.equal(result.latencyMs.p50, quantile(histograms[3], 0.5));
    assert.equal(result.latencyMs.p95, quantile(histograms[3], 0.95));
    assert.equal(result.latencyMs.p99, quantile(histograms[3], 0.99));
    const empty = postWarmupSummary([], [], 0);
    assert.equal(empty.successfulRps, null);
    assert.equal(empty.latencyMs.p99, null);
});

function profile(collections = 0): Buffer {
    const attr = 80 + collections * 80;
    const metadata = attr + attributionBytes + storageBytes;
    const bytes = Buffer.alloc(metadata + 28);
    const w = (at: number, value: number) =>
        bytes.writeBigUInt64LE(BigInt(value), at);
    bytes.write("NONAGCP2");
    for (const [offset, value] of [
        [8, 1e9],
        [16, collections],
        [32, collections],
        [56, 4096],
        [64, 80],
    ])
        w(offset!, value!);
    for (let i = 0; i < collections; i++) {
        const base = 80 + i * 80;
        w(base, 1);
        w(base + 8, i + 1);
        w(base + 16, 100);
        w(base + 24, 40);
        for (let j = 0; j < 6; j++)
            w(base + 32 + j * 8, 1000 + (j ? i + 1 : 0));
        w(attr + attributionBytes + i * 424, i + 1);
    }
    bytes.write("GCPATTR2", attr);
    w(attr + 8, attributionBytes);
    w(attr + 88, collections);
    w(metadata, 2);
    bytes.write("[]", metadata + 8);
    w(metadata + 10, 2);
    bytes.write("[]", metadata + 18);
    bytes.write("GCPEND02", metadata + 20);
    return bytes;
}

test("hosted profile quantiles, phase/byte arithmetic and zero collections", () => {
    const p = checkedProfile(profile(100));
    assert.deepEqual(p.pauseStatisticsNs, {
        p50: 50,
        p95: 95,
        p99: 99,
        max: 100,
    });
    const s = profileSummary(p);
    assert.equal(s.retainedTotals.pauseNs, 5050);
    assert.equal(s.retainedTotals.phasesNs.rootMarkNs, 5050);
    assert.equal(s.retainedTotals.reclaimedBytes, 6000);
    assert.equal(s.reservedBytes, 0);
    assert.deepEqual(checkedProfile(profile()).pauseStatisticsNs, {
        p50: null,
        p95: null,
        p99: null,
        max: null,
    });
    assert.throws(
        () =>
            profileSummary({
                ...p,
                collections: [{ ...p.collections[0], finishNs: 100 }],
            }),
        /arithmetic/,
    );
});

test("missing, truncated, interrupted and invalid-clock evidence cannot become a benchmark pass", () => {
    assert.throws(() => checkedProfile(Buffer.alloc(0)), /header/);
    const bytes = profile(2);
    for (const length of [40, 80, 130, bytes.length - 1, bytes.length - 12])
        assert.throws(
            () => checkedProfile(bytes.subarray(0, length)),
            /Incomplete|invalid/i,
        );
    for (const [offset, value] of [
        [48, 1],
        [72, 1],
        [8, 0],
    ]) {
        const bad = Buffer.from(bytes);
        bad.writeBigUInt64LE(BigInt(value!), offset);
        assert.throws(() => checkedProfile(bad), /Incomplete|invalid/i);
    }
    const saturated = profile(2);
    saturated.writeBigUInt64LE(3n, 16);
    saturated.writeBigUInt64LE(1n, 40);
    saturated.writeBigUInt64LE(1n, 80 + 160 + 96);
    const p = checkedProfile(saturated);
    assert.equal(p.percentileAccuracy, "retained-prefix-only");
    assert.equal(profileSummary(p).droppedEvents, 1);
});

function evidence() {
    const builds = Object.fromEntries(
        ["gc", "json-big", "http"].map((name) => [
            name,
            {
                baseline: { bytes: 100 },
                off: { bytes: 110 },
                on: { bytes: 200 },
            },
        ]),
    );
    const rows = [];
    for (const workload of ["gc", "json-big", "http"])
        for (let round = 0; round < 3; round++)
            for (const [i, arm] of ["baseline", "off", "on"].entries())
                rows.push({
                    workload,
                    round,
                    arm,
                    warmup: false,
                    code: 0,
                    signal: null,
                    timedOut: false,
                    aborted: false,
                    wallSeconds: i + 1,
                    rssBytes: 1024,
                    check: { check: 42, bytes: 100 },
                    http: {
                        successfulRps: 100 / (i + 1),
                        latencyMs: { p99: i + 1 },
                    },
                });
    return { rows, builds };
}

test("paired ratios use each round, preserve direction, sizes and quartiles", () => {
    assert.deepEqual(order(0), ["baseline", "off", "on"]);
    assert.deepEqual(order(1), ["off", "on", "baseline"]);
    assert.deepEqual(order(2), ["on", "baseline", "off"]);
    assert.throws(() => percent(1, 0), /denominator/);
    const { rows, builds } = evidence();
    const c = comparisons(rows, builds, 3);
    assert.equal(c.gc.pairedSummary.enabledElapsedPct.median, 50);
    assert.equal(c.gc.pairedSummary.disabledElapsedPct.median, 100);
    assert.equal(c.gc.disabledSizeBytes, 10);
    assert.equal(c.gc.enabledSizeBytes, 90);
    assert.ok(
        Math.abs(c.http.pairedSummary.enabledThroughputPct.median + 100 / 3) <
            1e-10,
    );
    rows[0]!.wallSeconds = 4;
    rows[1]!.wallSeconds = 4;
    assert.equal(
        comparisons(rows, builds, 3).gc.pairedSummary.disabledElapsedPct.q1,
        50,
    );
    assert.match(
        markdown({ date: "fixture", comparisons: c }),
        /retained events only/,
    );
});

test("missing/duplicate rows, failed processes and mismatching checks are rejected", () => {
    const { rows, builds } = evidence();
    assert.throws(() => comparisons(rows.slice(1), builds, 3), /Missing/);
    assert.throws(
        () => comparisons([rows[1], ...rows.slice(1)], builds, 3),
        /paired/,
    );
    for (const change of [
        { code: 1 },
        { rssBytes: null },
        { wallSeconds: NaN },
        { timedOut: true },
        { check: null },
        { check: { check: 41 } },
    ])
        assert.throws(
            () =>
                comparisons(
                    [{ ...rows[0], ...change }, ...rows.slice(1)],
                    builds,
                    3,
                ),
            /Incomplete|mismatch|Missing/,
        );
    assert.throws(() => workloadCheck("no JSON\n{}"), /Missing/);
    assert.deepEqual(workloadCheck('{"check":42,"bytes":100,"parse":1}'), {
        check: 42,
        bytes: 100,
    });
});

test("GC profile HTTP sampling covers both comparison windows with a clipped final observation", () => {
    const config = readConfig(gcProfileSoakEnv, false);
    const loadSeconds = config.minutes * 60;
    const handles = { rss: 4096, openSockets: 1, fds: 2, activeResources: 3 };
    const baseline = { phase: "baseline", ...handles };
    const after = { phase: "after", ...handles };
    const samplingPeriod = config.sampleSeconds + 0.003;
    const load = Array.from(
        { length: Math.ceil(loadSeconds / samplingPeriod) },
        (_, i) => {
            const start = i * samplingPeriod;
            const end = Math.min(loadSeconds, (i + 1) * samplingPeriod);
            return {
                ...handles,
                phase: "load",
                observation:
                    end - start < config.sampleSeconds
                        ? "terminal-partial"
                        : "complete",
                t: end,
                intervalStart: start,
                intervalEnd: end,
                requests: 1,
                failed: 0,
            };
        },
    );
    assert.equal(load.at(-1)?.observation, "terminal-partial");
    const samples = [baseline, ...load, after];
    const histograms = samples.map(({ phase }) => {
        const histogram = newHistogram();
        if (phase === "load") record(histogram, 1);
        return histogram;
    });
    const result = evaluateRun({
        config,
        samples,
        histograms,
        crash: null,
        baseline,
        after,
        loadSeconds,
        counters: {
            ok: load.length,
            failed: 0,
            deliberate: { missing: 0, throw: 0, slowAborted: 0 },
            failures: {},
            nearCrash: {},
        },
    });
    const coverage = result.criteria.find(
        (criterion: { name: string }) =>
            criterion.name === "comparison sample coverage",
    );
    assert.equal(coverage?.pass, true, JSON.stringify(coverage));
    assert.equal(result.summary.pass, true);
});

test("HTTP comparisons require the existing soak checks, input identity and successful drain", () => {
    const settings = {
        config: readConfig(
            {
                NONA_SOAK_MINUTES: "1",
                NONA_SOAK_WARMUP_MINUTES: "0.1",
                NONA_SOAK_SAMPLE_SECONDS: "1",
                NONA_SOAK_CONNECTIONS: "2",
            },
            false,
        ),
        mix: { text: 1 },
        seed: 722,
    };
    const handles = { rss: 4096, openSockets: 1, fds: 2, activeResources: 3 };
    const baseline = { phase: "baseline", ...handles };
    const after = { phase: "after", ...handles };
    const samples = [
        baseline,
        ...Array.from({ length: 60 }, (_, i) => ({
            ...handles,
            phase: "load",
            observation: "complete",
            t: i + 1,
            intervalStart: i,
            intervalEnd: i + 1,
            requests: 2,
            failed: 0,
        })),
        after,
    ];
    const histograms = samples.map(({ phase }) => {
        const histogram = newHistogram();
        if (phase === "load") {
            record(histogram, 1);
            record(histogram, 2);
        }
        return { counts: Array.from(histogram.counts), n: histogram.n };
    });
    const result = evaluateRun({
        config: settings.config,
        samples,
        histograms,
        crash: null,
        baseline,
        after,
        loadSeconds: 60,
        counters: {
            ok: 120,
            failed: 0,
            deliberate: { missing: 0, throw: 0, slowAborted: 0 },
            failures: {},
            nearCrash: {},
        },
    });
    const commit = "1".repeat(40);
    const fixture = {
        test: "http-soak",
        crash: null,
        config: settings.config,
        mix: settings.mix,
        routeCounts: { text: 120 },
        summary: {
            ...result.summary,
            postWarmup: postWarmupSummary(
                samples,
                histograms,
                settings.config.warmupMinutes,
            ),
        },
        criteria: [
            ...result.criteria,
            { name: "configured routes covered", pass: true },
        ],
        shutdown: { code: 0, signal: null },
        workloadSource: { sha256: "source" },
        server: { imageSha256: "image", measuredSourceCommit: commit },
        samples,
        histograms,
        loadSeconds: 60,
        loadInput: {
            seed: 722,
            algorithm: "per-worker-lcg32-v1",
            workers: [0, 1].map((index) => ({
                index,
                requests: 60,
                draws: 60,
                routes: { text: 60 },
            })),
        },
    };
    assert.equal(
        validateHttp(fixture, settings, "source", "image", commit)
            .successfulRps,
        2,
    );
    for (const change of [
        { shutdown: null },
        { workloadSource: { sha256: "different" } },
        { config: { ...settings.config, connections: 1 } },
        { routeCounts: {} },
        { mix: { json: 1 } },
        { loadInput: { seed: 1 } },
        { loadInput: { ...fixture.loadInput, workers: [] } },
        { loadSeconds: 10 },
        { histograms: [] },
        { criteria: [{ name: "configured routes covered", pass: true }] },
        { server: { ...fixture.server, measuredSourceCommit: "different" } },
        { criteria: [{ pass: false }] },
        { failure: { message: "truncated" } },
    ])
        assert.throws(
            () =>
                validateHttp(
                    { ...fixture, ...change },
                    settings,
                    "source",
                    "image",
                    commit,
                ),
            /evidence|mismatch/,
        );
    const a = seededRandom(722, 0),
        b = seededRandom(722, 0),
        c = seededRandom(722, 1);
    const stream = Array.from({ length: 20 }, () => a());
    assert.deepEqual(
        stream,
        Array.from({ length: 20 }, () => b()),
    );
    assert.notDeepEqual(
        stream,
        Array.from({ length: 20 }, () => c()),
    );
});

test(
    "bounded process completion, timeout, cancellation and output limit reap children",
    { timeout: 15000 },
    async () => {
        const ok = await runBounded(
            process.execPath,
            ["-e", "console.log('fixture')"],
            { timeoutMs: 3000 },
        );
        assert.equal(ok.code, 0);
        assert.equal(ok.stdout.trim(), "fixture");
        const timed = await runBounded(
            process.execPath,
            ["-e", "setInterval(()=>{},1000)"],
            { timeoutMs: 100 },
        );
        assert.equal(timed.timedOut, true);
        assert.ok(timed.wallSeconds < 5);
        const controller = new AbortController();
        controller.abort();
        const aborted = await runBounded(
            process.execPath,
            ["-e", "setInterval(()=>{},1000)"],
            { timeoutMs: 3000, signal: controller.signal },
        );
        assert.equal(aborted.aborted, true);
        const overflow = await runBounded(
            process.execPath,
            ["-e", "console.log('x'.repeat(10000))"],
            { timeoutMs: 3000, maxOutput: 64 },
        );
        assert.equal(overflow.overflow, true);
        assert.ok(overflow.stdout.length <= 64);
        await assert.rejects(
            runBounded(resolve("work/missing-gc-bench-command"), [], {
                timeoutMs: 100,
            }),
            /ENOENT/,
        );
    },
);

async function linuxDescendantState(
    pid: number,
    readStat = (path: string) => readFile(path, "utf8"),
): Promise<string> {
    const path = `/proc/${pid}/stat`;
    let stat: string;
    try {
        stat = await readStat(path);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return "absent";
        // Reaping between open and read can yield ESRCH. Let the next poll
        // reopen stat to confirm that the process is gone.
        if (code === "ESRCH") return code;
        throw error;
    }
    // The process name may itself contain spaces and closing parentheses.
    const commandStart = `${pid} (`;
    const commandEnd = stat.lastIndexOf(")");
    const state = /^ ([RSDZTtXxKWPI]) \d+ \d+ /.exec(
        stat.slice(commandEnd + 1),
    )?.[1];
    assert.ok(
        stat.startsWith(commandStart) &&
            commandEnd >= commandStart.length &&
            state,
        `Malformed ${path}`,
    );
    return state;
}

async function descendantState(pid: number): Promise<string> {
    if (process.platform === "linux") return linuxDescendantState(pid);
    try {
        process.kill(pid, 0);
        return "live";
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return "absent";
        throw error;
    }
}

async function waitForDescendantExit(
    pid: number,
    deadline: number,
    probe = descendantState,
    { now = () => performance.now(), wait = (ms: number) => delay(ms) } = {},
): Promise<void> {
    let state = "unobserved";
    while (now() <= deadline) {
        state = await probe(pid);
        const remaining = deadline - now();
        if (remaining < 0) break;
        if (state === "Z" || state === "absent") return;
        if (remaining === 0) break;
        await wait(Math.min(20, remaining));
    }
    assert.fail(
        `Descendant PID ${pid} was not observed stopped by the cleanup deadline (last state: ${state})`,
    );
}

function fakeDescendantClock() {
    let time = 0;
    const advance = (ms: number) => {
        time += ms;
    };
    return {
        now: () => time,
        wait: async (ms: number) => advance(ms),
        advance,
    };
}

test("descendant exit observer polls immediately and allows delayed exit", async () => {
    const clock = fakeDescendantClock();
    const observations: number[] = [];
    await waitForDescendantExit(
        123,
        50,
        async () => {
            observations.push(clock.now());
            return observations.length === 1 ? "R" : "Z";
        },
        clock,
    );
    assert.deepEqual(observations, [0, 20]);
});

test("descendant exit observer confirms disappearance after procfs reports ESRCH", async () => {
    const clock = fakeDescendantClock();
    let reads = 0;
    const readStat = async () => {
        reads++;
        if (reads === 1) return "123 (fixture) R 1 123 0";
        const code = reads === 2 ? "ESRCH" : "ENOENT";
        throw Object.assign(new Error(code), { code });
    };
    await waitForDescendantExit(
        123,
        50,
        (pid) => linuxDescendantState(pid, readStat),
        clock,
    );
    assert.equal(reads, 3);
});

test("descendant exit observer fails on unconfirmed ESRCH at the deadline", async () => {
    const clock = fakeDescendantClock();
    const readStat = async () => {
        throw Object.assign(new Error("process gone"), { code: "ESRCH" });
    };
    await assert.rejects(
        waitForDescendantExit(
            123,
            25,
            (pid) => linuxDescendantState(pid, readStat),
            clock,
        ),
        /PID 123.*cleanup deadline.*last state: ESRCH/,
    );
    assert.equal(clock.now(), 25);
});

test("descendant exit observer fails on persistent liveness at the deadline", async () => {
    const clock = fakeDescendantClock();
    const observations: number[] = [];
    await assert.rejects(
        waitForDescendantExit(
            123,
            25,
            async () => {
                observations.push(clock.now());
                return "R";
            },
            clock,
        ),
        /PID 123.*cleanup deadline.*last state: R/,
    );
    assert.deepEqual(observations, [0, 20, 25]);
});

test("descendant exit observer rejects an exit observed after the deadline", async () => {
    const clock = fakeDescendantClock();
    await assert.rejects(
        waitForDescendantExit(
            123,
            25,
            async () => {
                clock.advance(26);
                return "Z";
            },
            clock,
        ),
        /PID 123.*cleanup deadline.*last state: Z/,
    );
});

test("descendant exit observer propagates unexpected procfs read errors", async () => {
    const clock = fakeDescendantClock();
    const denied = Object.assign(new Error("procfs access denied"), {
        code: "EACCES",
    });
    await assert.rejects(
        waitForDescendantExit(
            123,
            50,
            (pid) =>
                linuxDescendantState(pid, async () => {
                    throw denied;
                }),
            clock,
        ),
        (error) => error === denied,
    );
    assert.equal(clock.now(), 0);
});

test("descendant exit observer checks the procfs state field and PID", async () => {
    const readStat = async (path: string) => {
        assert.equal(path, "/proc/123/stat");
        return "123 (fixture) Z inside name) R 1 123 123 0 -1 0\n";
    };
    assert.equal(await linuxDescendantState(123, readStat), "R");
    for (const stat of ["124 (fixture) Z 1 123 0", "123 (fixture) ? 1 123 0"]) {
        await assert.rejects(
            linuxDescendantState(123, async () => stat),
            /Malformed \/proc\/123\/stat/,
        );
    }
    assert.equal(
        await linuxDescendantState(123, async () => {
            throw Object.assign(new Error("process gone"), { code: "ENOENT" });
        }),
        "absent",
    );
});

test(
    "POSIX timeout stops a descendant even when it detached stdio",
    { skip: process.platform === "win32", timeout: 10000 },
    async () => {
        const timeoutMs = 500;
        const cleanupMs = 2000;
        // Each process exits on its own if the test loses track of it.
        const fixtureLifetimeMs = 5000;
        const descendant = `
            process.on("SIGTERM", () => {});
            setTimeout(() => process.exit(0), ${fixtureLifetimeMs});
            process.send(process.pid);
        `;
        const parent = `
            const { spawn } = require("node:child_process");
            setTimeout(() => process.exit(0), ${fixtureLifetimeMs});
            const child = spawn(process.execPath, ["-e", ${JSON.stringify(descendant)}], {
                detached: false,
                stdio: ["ignore", "ignore", "ignore", "ipc"],
            });
            console.log("descendant " + child.pid);
            child.once("message", (pid) => {
                if (pid === child.pid) console.log("ready " + pid);
            });
        `;
        let descendantPid: number | undefined;
        try {
            const deadline = performance.now() + timeoutMs + cleanupMs;
            const result = await runBounded(process.execPath, ["-e", parent], {
                timeoutMs,
            });
            const pid = Number(
                /^descendant ([1-9]\d*)$/m.exec(result.stdout)?.[1],
            );
            assert.ok(
                Number.isSafeInteger(pid) &&
                    pid <= 0x7fffffff &&
                    pid !== process.pid,
                `Missing or invalid descendant PID in ${JSON.stringify(result.stdout)}`,
            );
            descendantPid = pid;
            assert.equal(
                result.stdout,
                `descendant ${pid}\nready ${pid}\n`,
                `Descendant PID ${pid} did not report SIGTERM readiness`,
            );
            assert.equal(result.timedOut, true);
            assert.equal(result.signal, "SIGTERM");
            await waitForDescendantExit(pid, deadline);
            descendantPid = undefined;
        } finally {
            // runBounded owns the direct child. Clean up its reported descendant
            // if any assertion failed before we observed it stop.
            if (descendantPid !== undefined) {
                try {
                    process.kill(descendantPid, "SIGKILL");
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "ESRCH")
                        throw error;
                }
            }
        }
    },
);

test(
    "off-path shutdown requires acknowledgement and normal exit, with a deadline",
    { timeout: 5000 },
    async () => {
        const child = Object.assign(new EventEmitter(), {
            exitCode: null as number | null,
            signalCode: null,
        });
        let mode = "success";
        const server = http.createServer((req, res) => {
            assert.equal(req.url, "/__benchmark_exit");
            assert.equal(req.method, "POST");
            res.end(mode === "wrong" ? "wrong" : "benchmark exit");
            if (mode === "success")
                setImmediate(() => {
                    child.exitCode = 0;
                    child.emit("close");
                });
        });
        await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
        const port = (server.address() as { port: number }).port;
        try {
            assert.equal((await controlledShutdown(child, port, 1000)).code, 0);
            mode = "wrong";
            child.exitCode = null;
            await assert.rejects(
                controlledShutdown(child, port, 1000),
                /mismatch/,
            );
            mode = "timeout";
            await assert.rejects(
                controlledShutdown(child, port, 30),
                /timed out/,
            );
        } finally {
            server.closeAllConnections();
            await new Promise<void>((done) => server.close(() => done()));
        }
    },
);
