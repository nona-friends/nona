import { spawn } from "node:child_process";
import {
    lastJson,
    summarize,
    mdTable,
    fmtSpread,
} from "../bench/lib/stats.mjs";
import { parseGcProfile } from "./gc-profile-report.mjs";
import { evaluateRun, postWarmupSummary } from "./http-soak-support.mjs";

export const arms = ["baseline", "off", "on"];
export const gcProfileSoakEnv = {
    NONA_SOAK_MINUTES: "15",
    NONA_SOAK_WARMUP_MINUTES: "2",
    // Five-second samples fit the 195-second post-warm-up comparison windows.
    NONA_SOAK_SAMPLE_SECONDS: "5",
    NONA_SOAK_CONNECTIONS: "32",
    NONA_SOAK_PAUSE_MS: "0",
    NONA_SOAK_MIX:
        "text=35,json=28,big=5,echo=12,close=10,slow=4,missing=3,throw=3",
    NONA_SOAK_SEED: "722",
    NONA_SOAK_CONTROLLED_EXIT: "1",
};
export const workloads = {
    gc: { source: "bench/09_gc.js", module: false },
    "json-big": { source: "bench/real/json-big.mjs", module: true },
    http: { source: "bench/http/soak-server.mjs", module: true },
};
export const order = (round) =>
    arms.map((_, i) => arms[(round + i) % arms.length]);
export const percent = (value, reference) => {
    if (
        !Number.isFinite(value) ||
        !Number.isFinite(reference) ||
        reference <= 0
    )
        throw new Error("Invalid comparison denominator/value");
    return (value / reference - 1) * 100;
};

export function checkedProfile(bytes) {
    const p = parseGcProfile(bytes);
    if (
        p.version !== 2 ||
        !p.outputComplete ||
        p.interruptedCollection ||
        p.clockFailures ||
        p.invalidTimings ||
        !p.allocations ||
        !p.storage ||
        !p.survival ||
        !p.allocationLatency ||
        p.allocationLatency.invalidTimings ||
        BigInt(p.frequencyHz) <= 0n
    )
        throw new Error("Incomplete or invalid GC benchmark profile");
    return p;
}

export function profileSummary(p) {
    const phases = [
        "rootMarkNs",
        "weakProcessingNs",
        "largeBlockNs",
        "sweepPreparationNs",
        "finishNs",
    ];
    const sum = (items, key) => items.reduce((n, x) => n + x[key], 0);
    for (const c of p.collections) {
        const phaseTotal = phases.reduce((n, key) => n + c[key], 0);
        if (
            Math.abs(phaseTotal - c.durationNs) >
                Math.max(1, c.durationNs * 1e-12) ||
            c.beforeBytes - c.afterBytes !== c.reclaimedBytes
        )
            throw new Error("Inconsistent collection arithmetic");
    }
    const dead = p.survival.samples.filter((s) => s.deathEpoch !== null);
    const diedUnmarked = dead.filter((s) => s.markCount === 0);
    return {
        collectionCount: p.collectionCount,
        delayedSweepCount: p.delayedSweepCount,
        recordedEvents: p.recordedEvents,
        droppedEvents: p.droppedSamples,
        percentileAccuracy: p.percentileAccuracy,
        pauseStatisticsNs: p.pauseStatisticsNs,
        delayedSweepStatisticsNs: p.delayedSweepStatisticsNs,
        retainedTotals: {
            pauseNs: sum(p.collections, "durationNs"),
            delayedSweepNs: sum(p.delayedSweeps, "durationNs"),
            reclaimedBytes: sum(p.collections, "reclaimedBytes"),
            phasesNs: Object.fromEntries(
                phases.map((key) => [key, sum(p.collections, key)]),
            ),
        },
        allocations: p.allocations,
        allocationLatency: {
            sampleCount: p.allocationLatency.sampleCount,
            droppedSamples: p.allocationLatency.droppedSamples,
            percentileAccuracy: p.allocationLatency.percentileAccuracy,
            statisticsNs: p.allocationLatency.statisticsNs,
            sweepStatisticsNs: p.allocationLatency.sweepStatisticsNs,
        },
        survival: {
            sampleCount: p.survival.sampleCount,
            droppedSamples: p.survival.droppedSamples,
            accuracy: p.survival.accuracy,
            observedDeaths: dead.length,
            diedBeforeFirstMark: diedUnmarked.length,
            diedBeforeFirstMarkRequestedBytes: sum(
                diedUnmarked,
                "requestedBytes",
            ),
            diedAfterMark: dead.length - diedUnmarked.length,
            censoredAtExit: p.survival.samples.length - dead.length,
            byEpoch: p.survival.byEpoch,
        },
        storage: p.storage,
        reservedBytes: p.reservedBytes,
        externallyOwnedBytes: p.externallyOwnedBytes,
    };
}

export function workloadCheck(stdout) {
    const metrics = lastJson(stdout);
    if (!Number.isFinite(metrics?.check))
        throw new Error("Missing workload check");
    return {
        check: metrics.check,
        ...(metrics.bytes === undefined ? {} : { bytes: metrics.bytes }),
    };
}

export function validateHttp(
    report,
    settings,
    sourceHash,
    imageHash,
    sourceCommit,
) {
    if (
        report.test !== "http-soak" ||
        report.crash !== null ||
        !report.summary?.pass ||
        report.summary.failed !== 0 ||
        report.failure ||
        !report.config ||
        !report.mix ||
        !report.criteria?.length ||
        report.criteria.some((c) => !c.pass) ||
        report.shutdown?.code !== 0 ||
        report.shutdown?.signal !== null ||
        report.workloadSource?.sha256 !== sourceHash ||
        report.server?.imageSha256 !== imageHash ||
        report.server?.measuredSourceCommit !== sourceCommit ||
        report.loadInput?.seed !== settings.seed ||
        report.loadInput?.algorithm !== "per-worker-lcg32-v1"
    )
        throw new Error("Incomplete or mismatched HTTP evidence");
    for (const [key, value] of Object.entries(settings.config))
        if (JSON.stringify(report.config[key]) !== JSON.stringify(value))
            throw new Error(`HTTP workload configuration mismatch: ${key}`);
    if (
        JSON.stringify(report.mix) !== JSON.stringify(settings.mix) ||
        Object.keys(settings.mix).some(
            (route) => !(report.routeCounts?.[route] > 0),
        )
    )
        throw new Error("HTTP workload mix/coverage mismatch");
    const workers = report.loadInput.workers;
    if (
        !Array.isArray(workers) ||
        workers.length !== settings.config.connections ||
        new Set(workers.map((worker) => worker.index)).size !==
            workers.length ||
        workers.some(
            ({ index, requests, draws, routes }) =>
                !Number.isInteger(index) ||
                index < 0 ||
                index >= workers.length ||
                !Number.isSafeInteger(requests) ||
                requests <= 0 ||
                !Number.isSafeInteger(draws) ||
                draws < requests ||
                !routes ||
                Object.entries(routes).some(
                    ([route, count]) =>
                        !Object.hasOwn(settings.mix, route) ||
                        !Number.isSafeInteger(count) ||
                        count < 0,
                ) ||
                Object.values(routes).reduce((sum, count) => sum + count, 0) !==
                    requests,
        ) ||
        workers.reduce((sum, { requests }) => sum + requests, 0) !==
            report.summary.requests
    )
        throw new Error("Incomplete HTTP worker evidence");
    const { samples, histograms, loadSeconds } = report;
    if (
        !Array.isArray(samples) ||
        !Array.isArray(histograms) ||
        samples.length !== histograms.length ||
        !Number.isFinite(loadSeconds) ||
        loadSeconds < settings.config.minutes * 60 ||
        !report.summary.deliberate
    )
        throw new Error("Incomplete HTTP interval evidence");
    const baseline = samples.find((sample) => sample.phase === "baseline"),
        after = samples.find((sample) => sample.phase === "after");
    if (!baseline || !after) throw new Error("Incomplete HTTP handle evidence");
    const reproduced = evaluateRun({
        config: settings.config,
        samples,
        histograms,
        crash: null,
        counters: report.summary,
        baseline,
        after,
        loadSeconds,
    });
    if (
        !reproduced.summary.pass ||
        report.criteria.at(-1)?.name !== "configured routes covered" ||
        JSON.stringify(report.criteria.slice(0, -1)) !==
            JSON.stringify(reproduced.criteria)
    )
        throw new Error("HTTP criteria mismatch");
    const measured = report.summary.postWarmup;
    if (
        !(measured?.successfulRps > 0) ||
        !(measured.seconds > 0) ||
        measured.failed !== 0 ||
        !Number.isSafeInteger(measured.successfulRequests) ||
        measured.successfulRequests <= 0 ||
        measured.successfulRequests !== measured.requests - measured.failed ||
        Math.abs(
            measured.successfulRps -
                measured.successfulRequests / measured.seconds,
        ) > 1e-9 ||
        ["p50", "p95", "p99"].some((key) => !(measured.latencyMs?.[key] > 0)) ||
        JSON.stringify(measured) !==
            JSON.stringify(
                postWarmupSummary(
                    samples,
                    histograms,
                    settings.config.warmupMinutes,
                ),
            )
    )
        throw new Error("Missing HTTP throughput/latency evidence");
    return measured;
}

export function comparisons(rows, builds, runs) {
    const result = {};
    for (const name of Object.keys(workloads)) {
        const selected = rows.filter((r) => r.workload === name && !r.warmup);
        if (selected.length !== runs * arms.length)
            throw new Error("Missing measurement rows");
        const pairs = [];
        let expectedCheck;
        for (const r of rows.filter(
            (r) => r.workload === name && name !== "http",
        )) {
            if (!Number.isFinite(r.check?.check))
                throw new Error("Missing workload check");
            const check = JSON.stringify(r.check);
            if (expectedCheck === undefined) expectedCheck = check;
            if (check !== expectedCheck)
                throw new Error("Workload check mismatch (including warm-up)");
        }
        for (let round = 0; round < runs; round++) {
            const pair = Object.fromEntries(
                arms.map((arm) => {
                    const found = selected.filter(
                        (r) => r.arm === arm && r.round === round,
                    );
                    if (found.length !== 1)
                        throw new Error("Missing/duplicate paired row");
                    const r = found[0];
                    if (
                        r.code !== 0 ||
                        r.signal !== null ||
                        r.timedOut ||
                        r.aborted ||
                        r.overflow ||
                        !Number.isFinite(r.wallSeconds) ||
                        r.wallSeconds <= 0 ||
                        !Number.isFinite(r.rssBytes) ||
                        r.rssBytes <= 0
                    )
                        throw new Error("Incomplete process measurement");
                    if (name !== "http") {
                        if (!Number.isFinite(r.check?.check))
                            throw new Error("Missing workload check");
                        const check = JSON.stringify(r.check);
                        if (expectedCheck === undefined) expectedCheck = check;
                        if (check !== expectedCheck)
                            throw new Error("Workload check mismatch");
                    }
                    return [arm, r];
                }),
            );
            pairs.push(
                name === "http"
                    ? {
                          enabledThroughputPct: percent(
                              pair.on.http.successfulRps,
                              pair.off.http.successfulRps,
                          ),
                          disabledThroughputPct: percent(
                              pair.off.http.successfulRps,
                              pair.baseline.http.successfulRps,
                          ),
                          enabledP99Pct: percent(
                              pair.on.http.latencyMs.p99,
                              pair.off.http.latencyMs.p99,
                          ),
                          disabledP99Pct: percent(
                              pair.off.http.latencyMs.p99,
                              pair.baseline.http.latencyMs.p99,
                          ),
                      }
                    : {
                          enabledElapsedPct: percent(
                              pair.on.wallSeconds,
                              pair.off.wallSeconds,
                          ),
                          disabledElapsedPct: percent(
                              pair.off.wallSeconds,
                              pair.baseline.wallSeconds,
                          ),
                      },
            );
            Object.assign(pairs.at(-1), {
                enabledRssPct: percent(pair.on.rssBytes, pair.off.rssBytes),
                disabledRssPct: percent(
                    pair.off.rssBytes,
                    pair.baseline.rssBytes,
                ),
            });
        }
        result[name] = {
            paired: pairs,
            pairedSummary: Object.fromEntries(
                Object.keys(pairs[0]).map((key) => [
                    key,
                    summarize(pairs.map((p) => p[key])),
                ]),
            ),
            arms: Object.fromEntries(
                arms.map((arm) => [
                    arm,
                    {
                        elapsedSeconds: summarize(
                            selected
                                .filter((r) => r.arm === arm)
                                .map((r) => r.wallSeconds),
                        ),
                        rssBytes: summarize(
                            selected
                                .filter((r) => r.arm === arm)
                                .map((r) => r.rssBytes),
                        ),
                        executableBytes: builds[name][arm].bytes,
                    },
                ]),
            ),
            disabledSizeBytes:
                builds[name].off.bytes - builds[name].baseline.bytes,
            disabledSizePct: percent(
                builds[name].off.bytes,
                builds[name].baseline.bytes,
            ),
            enabledSizeBytes: builds[name].on.bytes - builds[name].off.bytes,
        };
    }
    return result;
}

export function markdown(report) {
    const rows = Object.entries(report.comparisons).map(([name, c]) => {
        const fmt = (key) => {
            const s = c.pairedSummary[key];
            return `${s.median.toFixed(2)} (${s.q1.toFixed(2)}–${s.q3.toFixed(2)})`;
        };
        return [
            name,
            fmt(name === "http" ? "enabledThroughputPct" : "enabledElapsedPct"),
            fmt(
                name === "http"
                    ? "disabledThroughputPct"
                    : "disabledElapsedPct",
            ),
            c.disabledSizeBytes,
            c.enabledSizeBytes,
        ];
    });
    const armRows = Object.entries(report.comparisons).flatMap(([name, c]) =>
        arms.map((arm) => [
            name,
            arm,
            c.arms[arm].executableBytes,
            fmtSpread(c.arms[arm].elapsedSeconds),
            fmtSpread(c.arms[arm].rssBytes),
        ]),
    );
    const captures = (report.rows ?? []).filter(
        (r) => r.arm === "on" && !r.warmup,
    );
    const phaseRows = captures.map((r) => {
        const p = r.profile,
            t = p.retainedTotals;
        return [
            `${r.workload}/${r.round}`,
            p.collectionCount,
            t.pauseNs,
            t.phasesNs.rootMarkNs,
            t.phasesNs.largeBlockNs,
            t.delayedSweepNs,
            p.pauseStatisticsNs.p99,
            p.allocationLatency.statisticsNs.p99,
            p.droppedEvents,
            p.allocationLatency.droppedSamples,
        ];
    });
    const storageRows = captures.map((r) => {
        const p = r.profile;
        return [
            `${r.workload}/${r.round}`,
            p.storage.final.accountedAlignedBytes,
            p.reservedBytes,
            p.externallyOwnedBytes,
            p.storage.final.profilerMetadataBytes,
            p.outputBytes,
            p.survival.diedBeforeFirstMark,
            p.survival.diedAfterMark,
            p.survival.censoredAtExit,
            p.survival.droppedSamples,
        ];
    });
    const http = report.comparisons.http.pairedSummary;
    return (
        `# GC profiling comparison — ${report.date}\n\nSource: ${report.sourceUrl}\n\nPrechange: ${report.baselineUrl}\n\nHosted run: ${report.runUrl}\n\nRaw evidence: [artifact gc-profile-${report.sourceCommit}](${report.runUrl}#artifacts); see SHA256SUMS.\n\n` +
        mdTable(
            [
                "Workload",
                "On / off % median (q1–q3)",
                "Off / prechange % median (q1–q3)",
                "Off size delta bytes",
                "On size delta bytes",
            ],
            rows,
        ) +
        "\n\nPer-arm medians (q1–q3); finite-workload elapsed includes profiler drain:\n\n" +
        mdTable(
            [
                "Workload",
                "Arm",
                "Executable bytes",
                "Elapsed seconds",
                "RSS bytes",
            ],
            armRows,
        ) +
        `\n\nHTTP paired p99 latency changes (%): on/off ${fmtSpread(http.enabledP99Pct)}, off/prechange ${fmtSpread(http.disabledP99Pct)}.\n\n` +
        "Retained phase totals and nearest-rank p99, in ns (prefix only when drops are nonzero):\n\n" +
        mdTable(
            [
                "Workload/round",
                "Collections",
                "Pause sum",
                "Root mark sum",
                "Large-block sum",
                "Delayed sweep sum",
                "Pause p99",
                "Allocation p99",
                "Event drops",
                "Allocation latency drops",
            ],
            phaseRows,
        ) +
        "\n\nFinal accounted bytes are occupancy since the last collection, not a fresh reachability census. Survival counts describe only the bounded prefix:\n\n" +
        mdTable(
            [
                "Workload/round",
                "Accounted bytes",
                "Reserved bytes",
                "External bytes",
                "Profiler data bytes",
                "Profile output bytes",
                "Died before mark",
                "Died after mark",
                "Censored",
                "Lifetime drops",
            ],
            storageRows,
        ) +
        "\n\nPercentages compare each interleaved pair before summarizing. Positive elapsed/latency changes are slower; positive HTTP throughput changes are faster. HTTP wall time includes readiness, settle and shutdown and is not a throughput metric.\n\n" +
        "Machine, toolchain, settings, per-arm elapsed/RSS/size summaries, paired latency changes, collection phases, allocation kinds/latency, survival, reserved/external bytes and all dropped counters are in report.json and individual raw records. Phase and sweep sums cover retained events only; do not extrapolate dropped events.\n\n" +
        "Survival and allocation latency use bounded startup prefixes, not representative sustained samples. A short-lived prefix plus expensive marking is a hypothesis for a separate generational study; allocation-time sweeping with correlated tail latency is a hypothesis for incremental sweeping. These measurements alone do not establish either benefit. Inspect per-epoch live bytes, marking share, sweep events and coverage across all three workloads before proposing an experiment. No collector redesign is justified solely by prefix survival or enabled timings.\n"
    );
}

// On POSIX, use a separate process group so timeout signals reach GNU time and
// the soak driver's server. Wait for the direct child's close and signal
// remaining group members without waiting for their exit.
export async function runBounded(
    command,
    args,
    { cwd, env, timeoutMs = 600000, signal, maxOutput = 8 * 1024 * 1024 } = {},
) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
        throw new Error("Invalid process deadline");
    const start = performance.now();
    const child = spawn(command, args, {
        cwd,
        env: { ...process.env, ...env },
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
        stderr = "",
        timedOut = false,
        aborted = false,
        overflow = false,
        killTimer;
    const kill = (sig) => {
        if (!child.pid) return;
        try {
            if (process.platform !== "win32") process.kill(-child.pid, sig);
            else child.kill(sig);
        } catch (error) {
            if (error.code !== "ESRCH") throw error;
        }
    };
    const stop = () => {
        kill("SIGTERM");
        killTimer ??= setTimeout(() => kill("SIGKILL"), 1000);
    };
    const abort = () => {
        aborted = true;
        stop();
    };
    const collect = (key, chunk) => {
        if (overflow) return;
        if (key === "stdout") stdout += chunk;
        else stderr += chunk;
        if (stdout.length + stderr.length > maxOutput) {
            stdout = stdout.slice(0, maxOutput);
            stderr = stderr.slice(0, maxOutput - stdout.length);
            overflow = true;
            stop();
        }
    };
    child.stdout.on("data", (chunk) => collect("stdout", chunk));
    child.stderr.on("data", (chunk) => collect("stderr", chunk));
    const timer = setTimeout(() => {
        timedOut = true;
        stop();
    }, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    try {
        const { code, signal: exitSignal } = await new Promise(
            (done, reject) => {
                child.once("error", reject);
                child.once("close", (code, signal) => done({ code, signal }));
            },
        );
        // A descendant may close inherited stdio and outlive its parent.
        kill("SIGKILL");
        return {
            code,
            signal: exitSignal,
            timedOut,
            aborted,
            overflow,
            wallSeconds: (performance.now() - start) / 1000,
            stdout,
            stderr,
        };
    } finally {
        clearTimeout(timer);
        clearTimeout(killTimer);
        signal?.removeEventListener("abort", abort);
    }
}
