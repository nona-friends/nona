import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
    appendFileSync,
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import {
    checkResponse,
    newHistogram,
    record,
    quantile,
} from "../../scripts/http-soak-support.mjs";
import { driverRoot, hash, requiredHttpWorkloads } from "./workloads.mjs";
import { successful } from "./protocol.mjs";

const save = (path, value) =>
    writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
// Match the existing soak oracle, then also require byte-for-byte identity.
const doc = { generated: "soak", version: 1, items: [], tags: {} };
for (let i = 0; i < 24; i++) {
    doc.items.push({
        id: i,
        name: "item-" + i,
        price: i * 1.25,
        active: i % 3 !== 0,
        sizes: [i, i + 1, i + 2],
        owner: { id: 1000 + i, login: "user" + i },
    });
    doc.tags["tag" + i] = i % 2 === 0;
}
export const expectedHttpBody = Buffer.from(JSON.stringify(doc));
export const expectedHttpHeaders = {
    "content-type": "application/json",
    "content-length": String(expectedHttpBody.length),
    connection: "keep-alive",
    date: "Thu, 01 Jan 1970 00:00:00 GMT",
};
export const httpProfiles = {
    pr: {
        connections: 4,
        warmupMs: 1000,
        durationMs: 4000,
        sampleMs: 1000,
        settleMs: 1000,
        requestTimeoutMs: 3000,
        startupTimeoutMs: 10000,
    },
    full: {
        connections: 16,
        warmupMs: 3000,
        durationMs: 12000,
        sampleMs: 1000,
        settleMs: 2000,
        requestTimeoutMs: 5000,
        startupTimeoutMs: 15000,
    },
};

export function validateHttpResponse(res, body) {
    const error = checkResponse("json", res, body);
    if (error) return error;
    if (!body.equals(expectedHttpBody)) return "wrong response bytes";
    for (const [key, value] of Object.entries(expectedHttpHeaders))
        if (res.headers[key] !== value)
            return `wrong header ${key}: ${res.headers[key]}`;
    return null;
}

export function prepareHttpWorkloads(directory) {
    mkdirSync(directory);
    const source = readFileSync(
        join(driverRoot, "bench/regression/fixtures/http-server.mjs"),
        "utf8",
    );
    if (source.split("const dynamic = true;").length !== 2)
        throw new Error("HTTP fixture switch changed");
    return requiredHttpWorkloads.map((id) => {
        const dynamic = id === "http-json";
        const entry = join(directory, id + ".mjs");
        writeFileSync(
            entry,
            source.replace(
                "const dynamic = true;",
                `const dynamic = ${dynamic};`,
            ),
        );
        return {
            id,
            entry,
            sensitive: dynamic,
            control: dynamic ? "http-bytes" : true,
            inputHashes: { [entry]: hash(readFileSync(entry)) },
            flags: ["--module"],
            expectedBodySha256: hash(expectedHttpBody),
            headers: expectedHttpHeaders,
        };
    });
}

function validateConfig(c) {
    for (const [key, max] of Object.entries({
        connections: 32,
        warmupMs: 10000,
        durationMs: 60000,
        sampleMs: 5000,
        settleMs: 10000,
        requestTimeoutMs: 10000,
        startupTimeoutMs: 30000,
    }))
        if (!Number.isInteger(c[key]) || c[key] <= 0 || c[key] > max)
            throw new Error(`Invalid bounded HTTP ${key}`);
    if (!c.command?.length || c.durationMs < 4 * c.sampleMs)
        throw new Error(
            "HTTP requires a command and at least four sample intervals",
        );
}

const median = (values) => {
    const a = values.toSorted((a, b) => a - b);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
export function evaluateHttpBlock(r, c) {
    const criteria = [];
    const add = (name, pass) =>
        criteria.push({ name, pass: pass === true, gating: true });
    add(
        "no crash or interruption",
        !r.crash && !r.error && !r.timedOut && !r.interrupted?.length,
    );
    if (c.firstOnly) {
        add("validated first response", r.firstInvocation?.validated === true);
        add("process-tree cleanup", r.cleanupComplete);
        return { ok: criteria.every((c) => c.pass), criteria };
    }
    add(
        "no request or body errors",
        r.measured?.failed === 0 && r.warmup?.failed === 0,
    );
    const m = r.measured;
    const histogram = m?.histogram;
    const validHistogram =
        histogram?.counts?.length === 2000 &&
        histogram.counts.every(
            (v) => Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff,
        ) &&
        histogram.counts.reduce((a, b) => a + b, 0) === histogram.n;
    add(
        "request coverage",
        m?.requests > 0 &&
            m.ok === m.requests &&
            validHistogram &&
            histogram.n === m.ok &&
            m.elapsedMs >= c.durationMs,
    );
    add("process-tree cleanup", r.cleanupComplete);
    if (c.health) {
        const h = r.health,
            s = h?.samples ?? [];
        const coverage =
            h?.availability === "available" &&
            s.length === Math.floor(c.durationMs / c.sampleMs) &&
            s.length >= 4 &&
            s[0].t <= 2 * c.sampleMs &&
            s.at(-1).t >= c.durationMs &&
            s.every(
                (v, i) =>
                    Number.isFinite(v.rss) &&
                    v.rss > 0 &&
                    Number.isFinite(v.t) &&
                    (i === 0 ||
                        (v.t > s[i - 1].t &&
                            v.t - s[i - 1].t <= 2 * c.sampleMs)),
            );
        add("health sample coverage", coverage);
        add(
            "RSS growth after warm-up",
            coverage &&
                median(s.slice(-2).map((v) => v.rss)) <=
                    median(s.slice(0, 2).map((v) => v.rss)) * 1.1,
        );
        const resources = [
            ["openSockets", 2],
            ["fds", 4],
            ["activeResources", 2],
        ];
        const available = resources.filter(
            ([key]) =>
                Number.isFinite(h?.baseline?.[key]) &&
                Number.isFinite(h?.after?.[key]),
        );
        add(
            "resources back to baseline",
            available.length > 0 &&
                available.every(
                    ([key, slack]) => h.after[key] <= h.baseline[key] + slack,
                ),
        );
        add(
            "no server errors",
            h?.after?.errors === 0 && s.every((v) => v.errors === 0),
        );
    }
    return { ok: criteria.every((c) => c.pass), criteria };
}

function freePort() {
    return new Promise((done, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close((error) => (error ? reject(error) : done(port)));
        });
    });
}

function request(port, agent, c, signal, path = "/") {
    return new Promise((done, reject) => {
        let settled = false;
        const finish = (error, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            error ? reject(error) : done(value);
        };
        const start = performance.now();
        const req = http.get(
            { hostname: "127.0.0.1", port, path, agent, signal },
            (res) => {
                const chunks = [];
                let bytes = 0;
                res.on("data", (chunk) => {
                    bytes += chunk.length;
                    if (bytes > 65536)
                        req.destroy(new Error("oversized response body"));
                    else chunks.push(chunk);
                });
                res.on("error", (error) => finish(error));
                res.on("aborted", () =>
                    finish(new Error("response body aborted")),
                );
                res.on("end", () => {
                    const body = Buffer.concat(chunks);
                    const response = {
                        status: res.statusCode,
                        headers: res.headers,
                        bodySha256: hash(body),
                        bodyBase64: body.toString("base64"),
                    };
                    const error =
                        path === "/"
                            ? validateHttpResponse(res, body)
                            : res.statusCode === 200
                              ? null
                              : `status ${res.statusCode}`;
                    if (error)
                        finish(Object.assign(new Error(error), { response }));
                    else
                        finish(null, {
                            wallMs: performance.now() - start,
                            response,
                            body,
                        });
                });
            },
        );
        const timer = setTimeout(
            () => req.destroy(new Error("request timeout")),
            c.requestTimeoutMs,
        );
        req.on("error", (error) => finish(error));
    });
}

async function stopServer(child) {
    if (!child?.pid) return { complete: true };
    if (process.platform !== "win32") {
        // All descendants remain owned by the outer Linux subreaper, including
        // escaped sessions; its final receipt is authoritative for tree cleanup.
        if (child.exitCode === null && child.signalCode === null)
            child.kill("SIGKILL");
        return {
            complete: true,
            scope: "outer Linux subreaper verifies descendants",
        };
    }
    if (child.exitCode !== null || child.signalCode !== null)
        return {
            complete: false,
            error: "Windows leader exited before tree cleanup could be verified",
        };
    return new Promise((done) => {
        const killer = spawn(
            join(
                process.env.SystemRoot ?? "C:\\Windows",
                "System32/taskkill.exe",
            ),
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "",
            stderr = "";
        killer.stdout.on("data", (chunk) => {
            stdout += chunk;
        });
        killer.stderr.on("data", (chunk) => {
            stderr += chunk;
        });
        let error = null;
        const timer = setTimeout(() => {
            error = "taskkill timeout";
            killer.kill();
            child.kill("SIGKILL");
        }, 2000);
        killer.on("error", (e) => {
            error = String(e);
            child.kill("SIGKILL");
        });
        killer.on("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) child.kill("SIGKILL");
            done({
                complete: !error && code === 0,
                code,
                error,
                stdout,
                stderr,
            });
        });
    });
}

async function httpChild(c) {
    validateConfig(c);
    const controller = new AbortController(),
        signal = controller.signal;
    const r = {
        error: null,
        crash: null,
        timedOut: false,
        interrupted: [],
        cleanupComplete: false,
        firstInvocation: null,
        warmup: null,
        measured: null,
        health: {
            availability: c.health ? "available" : "not-measured",
            reason: c.health
                ? null
                : "separate HTTP health pass; no telemetry polling in timings",
            samples: [],
        },
    };
    const rawError = (phase, error) => {
        const value = {
            phase,
            message: error.message,
            stack: error.stack,
            code: error.code ?? null,
            response: error.response ?? null,
        };
        appendFileSync(
            join(c.directory, "errors.jsonl"),
            JSON.stringify(value) + "\n",
        );
        return value;
    };
    const onInt = () => {
        r.interrupted.push("SIGINT");
        controller.abort();
    };
    const onTerm = () => {
        r.interrupted.push("SIGTERM");
        controller.abort();
    };
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    const stdout = openSync(join(c.directory, "server-stdout.txt"), "wx");
    const stderr = openSync(join(c.directory, "server-stderr.txt"), "wx");
    writeFileSync(join(c.directory, "errors.jsonl"), "");
    let child,
        agent,
        stopping = false;
    try {
        const port = await freePort(),
            token = randomBytes(16).toString("hex");
        child = spawn(c.command[0], c.command.slice(1), {
            cwd: c.cwd,
            env: { ...c.env, PORT: String(port), NONA_HTTP_TOKEN: token },
            stdio: ["ignore", stdout, stderr],
            windowsHide: true,
        });
        child.on("error", (error) => {
            r.error = rawError("spawn", error);
            controller.abort();
        });
        child.on("exit", (code, exitSignal) => {
            if (!stopping) {
                r.crash = { code, signal: exitSignal };
                controller.abort();
            }
        });
        save(join(c.directory, "server.json"), {
            pid: child.pid ?? null,
            port,
            command: c.command,
        });
        const readyStart = performance.now();
        while (
            !readFileSync(join(c.directory, "server-stdout.txt"), "utf8")
                .split(/\r?\n/)
                .includes("ready " + port)
        ) {
            if (performance.now() - readyStart >= c.startupTimeoutMs)
                throw new Error("HTTP readiness timeout");
            await sleep(10, undefined, { signal });
        }
        agent = new http.Agent({
            keepAlive: true,
            maxSockets: c.connections,
            maxFreeSockets: c.connections,
        });
        const stats = async () => {
            const value = JSON.parse(
                (await request(port, false, c, signal, "/__stats")).body,
            );
            if (value.token !== token)
                throw new Error("HTTP server identity mismatch");
            value.fds =
                process.platform === "linux"
                    ? readdirSync(`/proc/${child.pid}/fd`).length
                    : null;
            return value;
        };
        r.readinessMs = performance.now() - readyStart;
        const first = await request(port, agent, c, signal);
        r.firstInvocation = {
            wallMs: first.wallMs,
            response: first.response,
            validated: true,
            included: false,
        };
        if (!c.firstOnly) {
            if (c.health) r.health.baseline = await stats();
            const phase = async (name, durationMs) => {
                const histogram = newHistogram();
                const counts = { requests: 0, ok: 0, failed: 0 };
                const start = performance.now(),
                    end = start + durationMs;
                const worker = async () => {
                    while (performance.now() < end && !signal.aborted) {
                        counts.requests++;
                        try {
                            const response = await request(
                                port,
                                agent,
                                c,
                                signal,
                            );
                            counts.ok++;
                            record(histogram, response.wallMs);
                        } catch (error) {
                            counts.failed++;
                            rawError(name, error);
                        }
                    }
                };
                let samplingError;
                const sampler = async () => {
                    if (!c.health || name !== "measured") return;
                    for (
                        let next = start + c.sampleMs;
                        next <= end;
                        next += c.sampleMs
                    ) {
                        while (performance.now() < next)
                            await sleep(
                                Math.max(
                                    1,
                                    Math.ceil(next - performance.now()),
                                ),
                                undefined,
                                { signal },
                            );
                        const s = await stats();
                        r.health.samples.push({
                            ...s,
                            t: performance.now() - start,
                        });
                    }
                };
                // Start a fixed number of serial request streams; revisions never overlap.
                const sampling = sampler().catch((error) => {
                    samplingError = error;
                    controller.abort();
                });
                await Promise.all(
                    Array.from({ length: c.connections }, worker),
                );
                await sampling;
                if (samplingError) throw samplingError;
                const elapsedMs = performance.now() - start;
                return {
                    ...counts,
                    included: name === "measured" && !c.health,
                    elapsedMs,
                    throughput: counts.ok / (elapsedMs / 1000),
                    histogram: {
                        counts: [...histogram.counts],
                        n: histogram.n,
                    },
                    p50Ms: quantile(histogram, 0.5),
                    p95Ms: quantile(histogram, 0.95),
                    p99: {
                        ms: quantile(histogram, 0.99),
                        gating: false,
                        observation:
                            "short HTTP p99 observation; no regression verdict",
                    },
                };
            };
            r.warmup = await phase("warmup", c.warmupMs);
            r.measured = await phase("measured", c.durationMs);
            agent.destroy();
            if (c.health) {
                await sleep(c.settleMs, undefined, { signal });
                r.health.after = await stats();
            }
        }
    } catch (error) {
        r.error ??= rawError("adapter", error);
    } finally {
        stopping = true;
        agent?.destroy();
        r.cleanup = await stopServer(child);
        if (child?.pid && child.exitCode === null && child.signalCode === null)
            await new Promise((done) => {
                const timer = setTimeout(() => {
                    r.cleanup.complete = false;
                    done();
                }, 2000);
                child.once("close", () => {
                    clearTimeout(timer);
                    done();
                });
            });
        r.cleanupComplete = r.cleanup.complete;
        closeSync(stdout);
        closeSync(stderr);
        process.off("SIGINT", onInt);
        process.off("SIGTERM", onTerm);
    }
    Object.assign(r, evaluateHttpBlock(r, c));
    save(join(c.directory, "http-result.json"), r);
    return r;
}

export async function measureHttp(config) {
    validateConfig(config);
    const c = { ...config, directory: resolve(config.directory) };
    mkdirSync(dirname(c.directory), { recursive: true });
    mkdirSync(c.directory);
    save(join(c.directory, "http-config.json"), c);
    const { measureProcess } = await import("./process.mjs");
    const supervisor = await measureProcess({
        command: [
            process.execPath,
            fileURLToPath(import.meta.url),
            "--http-child",
            join(c.directory, "http-config.json"),
        ],
        cwd: c.cwd,
        env: c.env,
        directory: join(c.directory, "supervisor"),
        timeoutSeconds: c.timeoutSeconds,
    });
    const file = join(c.directory, "http-result.json");
    const r = existsSync(file)
        ? JSON.parse(readFileSync(file, "utf8"))
        : {
              ok: false,
              error: "HTTP child did not write a receipt",
              cleanupComplete:
                  process.platform === "linux" &&
                  supervisor.cleanupComplete === true,
          };
    r.cleanupComplete =
        r.cleanupComplete === true && supervisor.cleanupComplete === true;
    r.ok = r.ok === true && successful(supervisor) && r.cleanupComplete;
    r.supervisor = {
        ...supervisor,
        timingUse: "cleanup only; wrapper timing/RSS excluded",
    };
    r.timedOut = r.timedOut || supervisor.timedOut;
    r.interrupted = [
        ...(r.interrupted ?? []),
        ...(supervisor.interrupted ?? []),
    ];
    r.health ??= { availability: "failed" };
    save(join(c.directory, "result.json"), r);
    return r;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href &&
    process.argv[2] === "--http-child"
)
    await httpChild(JSON.parse(readFileSync(process.argv[3], "utf8")));
