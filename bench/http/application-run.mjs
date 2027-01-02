import http from "node:http";
import { createHash } from "node:crypto";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import {
    mkdirSync,
    writeFileSync,
    appendFileSync,
    readFileSync,
    existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus, platform, arch, release } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { input, routes, expected } from "./application-fixture.mjs";
import {
    percentile,
    summarize,
    validateResponse,
} from "./application-metrics.mjs";

const requestTimeoutMs = 5000;
const maxResponseBytes = 256 * 1024;
const maxHeaderBytes = 16 * 1024;
const maxErrorDetails = 20;
// Per interval, including reservations for all outstanding requests. See the
// hosted fixture sizes and three-second capacity estimates in bench/README.md.
const retentionLimits = {
    requests: 250_000,
    bodyBytes: 3 * 1024 ** 3,
    contentTypeBytes: 32 * 1024 ** 2,
};

export function request(port, path, agent, timeoutMs = requestTimeoutMs) {
    return new Promise((resolveRequest, reject) => {
        const expires = performance.now() + timeoutMs;
        const req = http.get(
            {
                host: "127.0.0.1",
                port,
                path,
                agent,
                maxHeaderSize: maxHeaderBytes,
            },
            (res) => {
                const chunks = [];
                let bytes = 0;
                res.on("data", (chunk) => {
                    bytes += chunk.length;
                    if (bytes > maxResponseBytes)
                        return fail(new Error("response body too large"));
                    chunks.push(chunk);
                });
                res.on("error", fail);
                res.on("aborted", incomplete);
                res.on("end", () => {
                    if (!timer) return;
                    if (!res.complete) return incomplete();
                    // A busy client may deliver end before an overdue timer.
                    if (performance.now() >= expires) return expire();
                    clearTimeout(timer);
                    timer = null;
                    // Node's res.headers discards later Content-Type fields.
                    // Keep duplicates intact for mismatch diagnostics.
                    const types = res.headersDistinct["content-type"];
                    resolveRequest({
                        status: res.statusCode,
                        reused: req.reusedSocket,
                        type: types?.length === 1 ? types[0] : types,
                        body: Buffer.concat(chunks, bytes),
                    });
                });
            },
        );
        // One deadline through the final body chunk, independent of activity.
        let timer = setTimeout(expire, Math.ceil(expires - performance.now()));
        req.on("error", fail);
        function expire() {
            fail(new Error(`request timeout after ${timeoutMs} ms: ${path}`));
        }
        function incomplete() {
            fail(new Error("incomplete response"));
        }
        function fail(error) {
            if (!timer) return;
            clearTimeout(timer);
            timer = null;
            // Destroy can also emit aborted/error. Keep the original cause.
            reject(error);
            req.destroy();
        }
    });
}
export function timerDrift(response) {
    if (response.status !== 200)
        throw new Error("metrics status " + response.status);
    const drift = JSON.parse(response.body.toString())?.eventLoopMaxMs;
    if (!Number.isFinite(drift) || drift < 0)
        throw new Error("invalid eventLoopMaxMs");
    return drift;
}

function checkBody(route, { status, type, body }) {
    const error = validateResponse(route, status, type, body);
    return {
        status,
        contentType: type,
        bytes: body.length,
        error,
        ...(error ? { actualBase64: body.toString("base64") } : {}),
    };
}

// Node exposes HTTP header values as Latin-1. Charge the field name for
// each occurrence as well, so even repeated empty values consume space.
function contentTypeBytes(type) {
    if (type === undefined) return 0;
    if (typeof type === "string") return "content-type".length + type.length;
    return type.reduce(
        (bytes, value) => bytes + "content-type".length + value.length,
        0,
    );
}

export async function load(
    port,
    path,
    concurrency,
    seconds,
    route,
    server,
    timeoutMs = requestTimeoutMs,
    {
        now = () => performance.now(),
        send = request,
        readUsage = usage,
        limits: overrides,
    } = {},
) {
    const limits = { ...retentionLimits, ...overrides };
    const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
    const pending = [];
    const retention = { requests: 0, bodyBytes: 0, contentTypeBytes: 0 };
    let inFlight = 0;
    const latencies = [];
    const retained = {};
    const mismatches = { fresh: 0, reused: 0 };
    let reusedResponses = 0;
    let responses = 0;
    const errors = [];
    let errorCount = 0;

    function fits(field, required) {
        if (required <= limits[field]) return true;
        retention.overflow = {
            field,
            limit: limits[field],
            required,
            inFlight,
        };
        return false;
    }

    // Reserve worst-case space before dispatch. Completion replaces that
    // reservation with actual bytes. No response needs to be discarded, even
    // when another worker has already stopped admission for the whole interval.
    function reserve() {
        const slots = inFlight + 1;
        if (
            retention.overflow ||
            !fits("requests", retention.requests + 1) ||
            !fits(
                "bodyBytes",
                retention.bodyBytes + slots * maxResponseBytes,
            ) ||
            !fits(
                "contentTypeBytes",
                retention.contentTypeBytes + slots * maxHeaderBytes,
            )
        )
            return false;
        retention.requests++;
        inFlight++;
        return true;
    }

    function recordResponse(response, latency) {
        const { status, type, body, reused } = response;
        const error = validateResponse(route, status, type, body);
        if (error) errorCount++;
        if (status !== 200) return error;
        const kind = reused ? "reused" : "fresh";
        retained[kind] ??= response;
        if (error) {
            // Keep the first mismatch even if the first HTTP 200 was correct.
            if (mismatches[kind] === 0 && retained[kind] !== response)
                retained[reused ? "invalidReused" : "invalidFresh"] = response;
            mismatches[kind]++;
            return kind + " response: " + error;
        }
        if (reused) reusedResponses++;
        responses++;
        latencies.push(latency);
    }

    const startUsage = server && readUsage(server.pid);
    const start = now();
    const deadline = start + seconds * 1000;
    try {
        await Promise.all(
            Array.from({ length: concurrency }, async () => {
                while (now() < deadline && reserve()) {
                    const before = now();
                    let response, latency;
                    try {
                        response = await send(port, path, agent, timeoutMs);
                        latency = now() - before;
                    } catch (error) {
                        // Keep transport failures in completion order with
                        // mismatches that will only be discovered after load.
                        if (++errorCount <= maxErrorDetails)
                            pending.push({ error: String(error) });
                        continue;
                    } finally {
                        inFlight--;
                    }
                    retention.bodyBytes += response.body.length;
                    retention.contentTypeBytes += contentTypeBytes(
                        response.type,
                    );
                    pending.push({ response, latency });
                }
            }),
        );
    } finally {
        agent.destroy();
    }
    const elapsedMs = now() - start;
    // Sample the server before comparing any workload response, including
    // on failed intervals. A failed probe must not bypass validation.
    const result = {};
    if (server) {
        try {
            const endUsage = readUsage(server.pid);
            result.peakRssKiB = endUsage?.peakRssKiB ?? null;
            result.cpuPercent = endUsage
                ? ((endUsage.ticks - startUsage.ticks) /
                      server.ticks /
                      (elapsedMs / 1000)) *
                  100
                : null;
            result.eventLoopMaxMs = timerDrift(
                await send(port, "/metrics", false, timeoutMs),
            );
        } catch (error) {
            result.resourceError = String(error);
        }
    }
    for (const item of pending) {
        const error = item.error ?? recordResponse(item.response, item.latency);
        if (error !== undefined && errors.length < maxErrorDetails)
            errors.push(error);
    }
    pending.length = 0;
    const traffic = {};
    // Recheck and encode the bounded diagnostic samples outside the interval.
    for (const [key, response] of Object.entries(retained))
        traffic[key] = checkBody(route, response);
    latencies.sort((a, b) => a - b);
    return {
        ...result,
        ok:
            errorCount === 0 &&
            responses > 0 &&
            !result.resourceError &&
            !retention.overflow,
        retention,
        traffic,
        mismatches,
        reusedResponses,
        responses,
        errorCount,
        errors,
        elapsedMs,
        rps: responses / (elapsedMs / 1000),
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
        p99: percentile(latencies, 0.99),
        p999: percentile(latencies, 0.999),
        latenciesMs: latencies,
    };
}
async function freePort() {
    const server = net.createServer();
    await new Promise((resolvePort, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolvePort);
    });
    const port = server.address().port;
    await new Promise((resolvePort) => server.close(resolvePort));
    return port;
}
export function usage(pid) {
    if (process.platform !== "linux") return null;
    const status = readFileSync("/proc/" + pid + "/status", "utf8");
    const stat = readFileSync("/proc/" + pid + "/stat", "utf8")
        .split(") ")[1]
        .split(" ");
    return {
        peakRssKiB: Number(/VmHWM:\s+(\d+)/.exec(status)?.[1]),
        ticks: Number(stat[11]) + Number(stat[12]),
    };
}
export async function stop(child, closed, pause = sleep) {
    if (closed.done) return "server exited before shutdown";
    const sent = child.kill("SIGTERM");
    for (let i = 0; i < 40 && !closed.done; i++) await pause(25);
    if (!closed.done) {
        child.kill("SIGKILL");
        for (let i = 0; i < 80 && !closed.done; i++) await pause(25);
        return closed.done
            ? "required SIGKILL after SIGTERM timeout"
            : "child did not close after SIGKILL";
    }
    if (
        !sent ||
        !(
            (closed.signal === "SIGTERM" && closed.code === null) ||
            (closed.code === 0 && closed.signal === null)
        )
    )
        return "unexpected exit after SIGTERM: " + JSON.stringify(closed);
    return null;
}
export async function main({ spawnServer = spawn } = {}) {
    const out = resolve(process.env.APP_OUT || "work/http-application");
    mkdirSync(out, { recursive: true });
    if (existsSync(resolve(out, "report.json")))
        throw new Error(
            "Output already contains a report; choose a fresh APP_OUT",
        );
    const config = {
        runtimes: (process.env.APP_RUNTIMES || "nona,node,bun,deno").split(","),
        routes: (process.env.APP_ROUTES || routes.join(",")).split(","),
        concurrency: (process.env.APP_CONCURRENCY || "1,16,64")
            .split(",")
            .map(Number),
        runs: Number(process.env.APP_RUNS || 5),
        seconds: Number(process.env.APP_SECONDS || 3),
        warmup: Number(process.env.APP_WARMUP || 2),
    };
    for (const value of [config.runs, ...config.concurrency])
        if (!Number.isInteger(value) || value < 1)
            throw new Error("runs/concurrency must be positive integers");
    if (
        ![config.seconds, config.warmup].every(
            (value) => Number.isFinite(value) && value > 0,
        )
    )
        throw new Error("durations must be positive");
    if (config.routes.some((route) => !routes.includes(route)))
        throw new Error("unknown route");
    if (
        config.runtimes.some(
            (runtime) => !["node", "nona", "bun", "deno"].includes(runtime),
        )
    )
        throw new Error("unknown runtime");
    writeFileSync(resolve(out, "events.json"), input);
    const git = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
    const report = {
        schema: 1,
        date: new Date().toISOString(),
        source: git.stdout?.trim(),
        config,
        machine: {
            platform: platform(),
            arch: arch(),
            release: release(),
            cpu: cpus()[0]?.model,
        },
        limitations: [
            "Node HTTP client may bottleneck throughput; closed-loop load has coordinated omission.",
            "Every workload response must complete with HTTP 200, JSON media type and exact bytes. Each interval retains the first HTTP 200 response and first mismatch, if distinct, for fresh and reused sockets separately.",
            "Latency includes body collection and assembly. Elapsed time includes buffering and draining in-flight requests. Full validation follows elapsed time and server resource sampling. Client memory pressure can affect timings.",
            "The 2026-12-30 comparison (ebf48eb0) validated every response during load. The 2026-12-27 comparison (32cd71f7) sampled responses. Neither measured this protocol or provides directly comparable timings.",
            `Each request has an absolute ${requestTimeoutMs} ms deadline, a ${maxResponseBytes / 1024} KiB body limit and a ${maxHeaderBytes / 1024} KiB header limit.`,
            `Each interval reserves space for in-flight requests within ${retentionLimits.requests} requests, ${retentionLimits.bodyBytes} body bytes and ${retentionLimits.contentTypeBytes} Content-Type name/value bytes. A failed reservation stops new requests and invalidates the interval (retention.overflow). These limits bound logical data, not client RSS.`,
            "Nona runs readFileSync inside each readFile promise on file, promises and mixed. The two reads passed to Promise.all run sequentially and block the event loop. These warm-cache routes cannot demonstrate overlapping file I/O.",
            "Linux /proc peak RSS is lifetime high-water (includes startup/warm-up); CPU is server-only.",
            "Event loop delay is maximum 20ms timer drift per interval, not a native histogram.",
            "Allocation and GC pause telemetry unavailable; no inferred allocation/pause claims.",
            "Latency percentiles are per-repeat observations, never correctness gates.",
        ],
        versions: {},
        builds: {},
        cells: [],
    };
    report.dirty = spawnSync("git", ["status", "--porcelain"], {
        encoding: "utf8",
    }).stdout;
    report.sourceFiles = {};
    for (const file of [
        "bench/http/application-run.mjs",
        "bench/http/application-server.mjs",
        "bench/http/application-fixture.mjs",
        "bench/http/application-metrics.mjs",
        "bench/http/application-postgres.cjs",
        "tests/fixtures/postgres/package-lock.json",
        "tests/fixtures/postgres/config.cjs",
        "package-lock.json",
    ])
        report.sourceFiles[file] = createHash("sha256")
            .update(readFileSync(file))
            .digest("hex");
    report.expectedResponses = Object.fromEntries(
        config.routes.map((route) => [
            route,
            createHash("sha256").update(expected(route)).digest("hex"),
        ]),
    );
    const save = () =>
        writeFileSync(
            resolve(out, "report.json"),
            JSON.stringify(report, null, 2),
        );
    const ticks =
        Number(
            spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout,
        ) || 100;
    for (const runtime of config.runtimes) {
        const version =
            runtime === "nona"
                ? spawnSync(
                      process.execPath,
                      ["-p", "require('./package.json').version"],
                      { encoding: "utf8" },
                  )
                : spawnSync(runtime, ["--version"], { encoding: "utf8" });
        report.versions[runtime] = {
            status: version.status,
            stdout: version.stdout,
            stderr: version.stderr,
            error: version.error?.message,
        };
        for (const database of [false, true]) {
            if (
                !config.routes.some(
                    (route) => (route === "postgres") === database,
                )
            )
                continue;
            const script = database
                ? "bench/http/application-postgres.cjs"
                : "bench/http/application-server.mjs";
            const binary = resolve(
                out,
                "server-" +
                    (database ? "pg" : "app") +
                    (process.platform === "win32" ? ".exe" : ""),
            );
            if (runtime === "nona") {
                const build = spawnSync(
                    process.execPath,
                    [
                        "dist/cli.js",
                        "build",
                        script,
                        // Let the CLI detect .mjs versus .cjs. Forcing module
                        // mode bypasses the PostgreSQL entry's CommonJS wrapper.
                        "--target",
                        process.platform === "win32"
                            ? "win32-x64"
                            : "linux-x64",
                        "-o",
                        binary,
                    ],
                    {
                        encoding: "utf8",
                        timeout: 120000,
                        maxBuffer: 16 * 1024 * 1024,
                    },
                );
                report.builds[script] = {
                    status: build.status,
                    stdout: build.stdout,
                    stderr: build.stderr,
                    error: build.error?.message,
                };
            }
            for (const route of config.routes.filter(
                (route) => (route === "postgres") === database,
            ))
                for (const concurrency of config.concurrency) {
                    const cell = {
                        runtime,
                        route,
                        concurrency,
                        samples: [],
                        status: "running",
                        errors: [],
                    };
                    report.cells.push(cell);
                    save();
                    if (version.status !== 0) {
                        cell.status = "unsupported";
                        cell.errors.push("runtime unavailable");
                        save();
                        continue;
                    }
                    if (database && process.env.APP_POSTGRES !== "1") {
                        cell.status = "unsupported";
                        cell.errors.push(
                            "PostgreSQL not configured: set APP_POSTGRES=1 and install pinned fixture",
                        );
                        save();
                        continue;
                    }
                    if (
                        runtime === "nona" &&
                        report.builds[script].status !== 0
                    ) {
                        cell.status = "failed";
                        cell.errors.push("Nona build failed; see builds");
                        save();
                        continue;
                    }
                    const port = await freePort();
                    const path =
                        "/" +
                        route +
                        (route === "url" ? "?camera=cam-42&limit=10" : "");
                    const args =
                        runtime === "nona"
                            ? []
                            : runtime === "deno"
                              ? ["run", "-A", script]
                              : [script];
                    let command = runtime === "nona" ? binary : runtime;
                    if (
                        process.env.SERVER_CPU &&
                        process.platform === "linux"
                    ) {
                        args.unshift("-c", process.env.SERVER_CPU, command);
                        command = "taskset";
                    }
                    cell.command = [command, ...args];
                    const child = spawnServer(command, args, {
                        env: {
                            ...process.env,
                            PORT: String(port),
                            APP_FILE: resolve(out, "events.json"),
                        },
                        stdio: ["ignore", "pipe", "pipe"],
                    });
                    const closed = { done: false };
                    child.on("error", (error) => {
                        cell.errors.push(String(error));
                    });
                    child.on("close", (code, signal) => {
                        Object.assign(closed, { done: true, code, signal });
                        cell.exit = { code, signal };
                    });
                    const logPrefix = resolve(
                        out,
                        runtime + "-" + route + "-" + concurrency,
                    );
                    child.stdout.on("data", (data) =>
                        appendFileSync(logPrefix + ".stdout.log", data),
                    );
                    child.stderr.on("data", (data) =>
                        appendFileSync(logPrefix + ".stderr.log", data),
                    );
                    try {
                        let ready = false;
                        const startupDeadline = Date.now() + 10000;
                        while (Date.now() < startupDeadline) {
                            if (closed.done)
                                throw new Error("server exited during startup");
                            try {
                                timerDrift(
                                    await request(port, "/metrics", false),
                                );
                                ready = true;
                                break;
                            } catch (error) {
                                if (error.code !== "ECONNREFUSED") throw error;
                                await sleep(50);
                            }
                        }
                        if (!ready) throw new Error("startup timeout");
                        for (let run = -1; run < config.runs; run++) {
                            const sample = {
                                phase: run < 0 ? "warmup" : "measure",
                                run,
                                ok: false,
                            };
                            cell.samples.push(sample);
                            try {
                                sample.preflight = checkBody(
                                    route,
                                    await request(port, path, false),
                                );
                                if (sample.preflight.error)
                                    throw new Error(sample.preflight.error);
                                timerDrift(
                                    await request(port, "/metrics", false),
                                );
                                Object.assign(
                                    sample,
                                    await load(
                                        port,
                                        path,
                                        concurrency,
                                        run < 0
                                            ? config.warmup
                                            : config.seconds,
                                        route,
                                        { pid: child.pid, ticks },
                                    ),
                                );
                                sample.postflight = checkBody(
                                    route,
                                    await request(port, path, false),
                                );
                                if (sample.postflight.error) {
                                    throw new Error(sample.postflight.error);
                                }
                                if (closed.done)
                                    throw new Error(
                                        "server exited during measurement",
                                    );
                            } catch (error) {
                                sample.ok = false;
                                sample.error = String(error);
                            }
                            appendFileSync(
                                resolve(out, "samples.jsonl"),
                                JSON.stringify({
                                    runtime,
                                    route,
                                    concurrency,
                                    ...sample,
                                }) + "\n",
                            );
                            delete sample.latenciesMs;
                            save();
                            if (!sample.ok) break;
                        }
                        cell.status =
                            cell.samples.length === config.runs + 1 &&
                            cell.samples.every((sample) => sample.ok)
                                ? "ok"
                                : "failed";
                    } catch (error) {
                        cell.status = "failed";
                        cell.errors.push(String(error));
                    } finally {
                        const failure = await stop(child, closed);
                        if (failure) cell.errors.push("cleanup: " + failure);
                        if (cell.errors.length) cell.status = "failed";
                        cell.summary = summarize(cell.samples);
                        save();
                    }
                }
        }
    }
    report.status = report.cells.every((cell) => cell.status === "ok")
        ? "ok"
        : "incomplete-or-failed";
    save();
    const fmt = (stat) =>
        stat
            ? `${stat.median.toFixed(2)} [${stat.min.toFixed(2)}–${stat.max.toFixed(2)}]; IQR ${stat.iqr.toFixed(2)}`
            : "unavailable";
    const lines = [
        "# HTTP application benchmark",
        "",
        `Source: ${report.source}; ${report.date}. Status: ${report.status}.`,
        "",
        "Values: median [min–max]; IQR across successful measured repeats. Latencies in ms; RSS in KiB.",
        "",
        "| Runtime | Workload | Concurrency | Status | req/s | p50 | p95 | p99 | p99.9 | peak RSS | CPU % | max timer drift |",
        "|---|---|---:|---|---|---|---|---|---|---|---|---|",
    ];
    for (const cell of report.cells)
        lines.push(
            `| ${cell.runtime} | ${cell.route} | ${cell.concurrency} | ${cell.status} (${cell.summary?.successful ?? 0}/${config.runs}) | ${["rps", "p50", "p95", "p99", "p999", "peakRssKiB", "cpuPercent", "eventLoopMaxMs"].map((key) => fmt(cell.summary?.[key])).join(" | ")} |`,
        );
    lines.push(
        "",
        ...report.limitations.map((line) => "- " + line),
        "",
        "See report.json for build/startup/cleanup errors and samples.jsonl for raw latency observations and validation failures.",
    );
    writeFileSync(resolve(out, "report.md"), lines.join("\n") + "\n");
    console.log(lines.join("\n"));
    if (report.status !== "ok") process.exitCode = 1;
}
if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
