import assert from "node:assert/strict";
import { test } from "node:test";
import { expected, routes } from "../bench/http/application-fixture.mjs";
import {
    summarize,
    validateApplicationReport,
    validateResponse,
} from "../bench/http/application-metrics.mjs";

test("paired application stages return identical complete payloads", () => {
    assert.equal(expected("precomputed"), expected("serialize"));
    assert.equal(expected("serialize"), expected("generic"));
    assert.equal(expected("slice"), expected("regexp"));
    assert.equal(JSON.parse(expected("parse")).length, 128);
    assert.ok(routes.includes("mixed"));
});
test("response validation rejects status, content type and byte differences", () => {
    const body = Buffer.from(expected("static"));
    assert.equal(
        validateResponse("static", 200, "application/json", body),
        null,
    );
    assert.match(
        validateResponse("static", 500, "application/json", body),
        /status/,
    );
    assert.match(
        validateResponse("static", 200, "text/plain", body),
        /content-type/,
    );
    assert.match(
        validateResponse("static", 200, "application/json", body.subarray(1)),
        /bytes/,
    );
});
test("summary retains failed repeats and computes median and variability only from valid measurements", () => {
    const result = summarize([
        { phase: "warmup", ok: true, rps: 999 },
        { phase: "measure", ok: true, rps: 10 },
        { phase: "measure", ok: false, rps: 1000 },
        { phase: "measure", ok: true, rps: 20 },
    ]);
    assert.equal(result.rps.median, 15);
    assert.equal(result.rps.min, 10);
    assert.equal(result.rps.max, 20);
    assert.equal(result.failed, 1);
    assert.equal(result.successful, 2);
});

function applicationReport() {
    const runtimes = ["nona", "node", "bun", "deno"];
    const concurrency = [1, 16, 64];
    const cells = [];
    for (const runtime of runtimes)
        for (const route of routes)
            for (const level of concurrency)
                cells.push({
                    runtime,
                    route,
                    concurrency: level,
                    status: "ok",
                    errors: [],
                    exit: { code: null, signal: "SIGTERM" },
                    summary: { successful: 5, failed: 0 },
                    samples: Array.from({ length: 6 }, (_, index) => ({
                        phase: index === 0 ? "warmup" : "measure",
                        ok: true,
                        preflight: { error: null },
                        postflight: { error: null },
                        peakRssKiB: 1024,
                        cpuPercent: 0,
                        eventLoopMaxMs: 0,
                    })),
                });
    return {
        source: "measured",
        status: "ok",
        config: {
            runtimes,
            routes,
            concurrency,
            runs: 5,
            seconds: 3,
            warmup: 2,
        },
        versions: Object.fromEntries(runtimes.map((rt) => [rt, { status: 0 }])),
        cells,
    };
}

test("application evidence requires every matrix cell exactly once", () => {
    const app = applicationReport();
    assert.deepEqual(validateApplicationReport(app, "measured"), []);
    app.cells[2].concurrency = 16;
    const problems = validateApplicationReport(app, "measured").join("\n");
    assert.match(problems, /nona\/static\/16/);
    assert.match(problems, /nona\/static\/64/);
    app.cells[2].concurrency = 64;
    app.cells.pop();
    assert.match(
        validateApplicationReport(app, "measured").join("\n"),
        /deno\/postgres\/64/,
    );
});

test("application evidence checks individual samples even with successful summaries", () => {
    const app = applicationReport();
    const { samples } = app.cells[0];
    for (const [index, invalid] of [
        [0, { phase: "measure" }],
        [1, { ok: false }],
        [2, { preflight: { error: "wrong body" } }],
        [5, { postflight: { error: "wrong body" } }],
        [0, { peakRssKiB: 0 }],
        [3, { cpuPercent: null }],
        [4, { eventLoopMaxMs: -1 }],
    ]) {
        const valid = samples[index];
        samples[index] = { ...valid, ...invalid };
        assert.match(
            validateApplicationReport(app, "measured").join("\n"),
            /nona\/static\/1\b/,
            JSON.stringify(invalid),
        );
        samples[index] = valid;
    }
    samples.pop();
    assert.match(
        validateApplicationReport(app, "measured").join("\n"),
        /nona\/static\/1\b/,
    );
});

test("application evidence retains source, runtime and cell failure checks", () => {
    const app = applicationReport();
    app.versions.bun.status = 1;
    app.cells[0].summary.failed = 1;
    app.cells[1].errors.push("cleanup failed");
    delete app.cells[2].exit;
    const problems = validateApplicationReport(app, "other").join("\n");
    assert.match(problems, /source/);
    assert.match(problems, /bun/);
    assert.match(problems, /nona\/static\/1\b/);
    assert.match(problems, /nona\/static\/16/);
    assert.match(problems, /nona\/static\/64/);
});

import { request, load } from "../bench/http/application-run.mjs";
import http from "node:http";
import net from "node:net";

function staticResponse(body = expected("static"), reused = false) {
    return {
        status: 200,
        type: "application/json",
        body: Buffer.from(body),
        reused,
    };
}

test("load compares every body after elapsed time, server counters and timer drift", async (t) => {
    const replies = [staticResponse(), staticResponse(), staticResponse()];
    const bodies = replies.map((reply) => reply.body);
    const compared = new Set();
    const events = [];
    let clock = 0;
    let issued = 0;
    // Observe the real byte comparison, including the diagnostic recheck.
    const equals = Buffer.prototype.equals;
    t.mock.method(Buffer.prototype, "equals", function (body) {
        if (bodies.includes(body)) {
            events.push("compare");
            compared.add(body);
            clock += 100;
        }
        return equals.call(this, body);
    });
    const sample = await load(
        0,
        "/probe",
        1,
        0.005,
        "static",
        { pid: 1, ticks: 100 },
        undefined,
        {
            now: () => clock,
            readUsage() {
                events.push("usage");
                clock += 10;
                return { ticks: 0, peakRssKiB: 1024 };
            },
            async send(port, path) {
                if (path === "/metrics") {
                    return {
                        status: 200,
                        get body() {
                            events.push("drift");
                            clock += 10;
                            return Buffer.from('{"eventLoopMaxMs":7}');
                        },
                    };
                }
                events.push("request");
                clock += issued + 1;
                return replies[issued++];
            },
        },
    );
    assert.deepEqual(events.slice(0, 7), [
        "usage",
        "request",
        "request",
        "request",
        "usage",
        "drift",
        "compare",
    ]);
    assert.equal(compared.size, replies.length);
    assert.equal(sample.ok, true);
    assert.equal(sample.eventLoopMaxMs, 7);
    assert.equal(sample.elapsedMs, 6); // Includes the last in-flight request.
    assert.deepEqual(sample.latenciesMs, [1, 2, 3]);
    assert.equal(sample.rps, 500);
});

async function limitedLoad(concurrency, limits, replies) {
    let issued = 0;
    const sample = await load(
        0,
        "/probe",
        concurrency,
        1,
        "static",
        undefined,
        undefined,
        {
            now: () => issued,
            send: () => replies[issued++],
            limits,
        },
    );
    assert.equal(issued, replies.length);
    assert.equal(sample.retention.requests, issued);
    assert.equal(sample.ok, false);
    return sample;
}

test("request count overflow fails an otherwise valid interval and drains all clients", async () => {
    const sample = await limitedLoad(2, { requests: 2 }, [
        staticResponse(),
        staticResponse(),
    ]);
    assert.deepEqual(sample.retention.overflow, {
        field: "requests",
        limit: 2,
        required: 3,
        inFlight: 1,
    });
    assert.equal(sample.errorCount, 0);
    assert.equal(sample.responses, 2);
    assert.equal(sample.latenciesMs.length, 2);
});

test("body byte overflow stops new requests and validates a mismatch during drain", async () => {
    const first = staticResponse();
    const late = staticResponse('{"ok":null}');
    // Both clients fit initially. The first completion leaves one byte too
    // little to reserve another maximum body alongside the outstanding one.
    const limit = 2 * 256 * 1024 + first.body.length - 1;
    const sample = await limitedLoad(2, { bodyBytes: limit }, [first, late]);
    assert.deepEqual(sample.retention.overflow, {
        field: "bodyBytes",
        limit,
        required: limit + 1,
        inFlight: 1,
    });
    assert.equal(
        sample.retention.bodyBytes,
        first.body.length + late.body.length,
    );
    assert.equal(sample.responses, 1);
    assert.equal(sample.errorCount, 1);
    assert.equal(sample.mismatches.fresh, 1);
    assert.equal(sample.traffic.fresh.error, null);
    assert.equal(
        sample.traffic.invalidFresh.actualBase64,
        late.body.toString("base64"),
    );
});

test("header retention charges duplicate and empty Content-Type fields", async () => {
    const reply = staticResponse();
    reply.type = ["application/json", "", ""];
    const bytes = 3 * "content-type".length + "application/json".length;
    const limit = 16 * 1024 + bytes - 1;
    const sample = await limitedLoad(1, { contentTypeBytes: limit }, [reply]);
    assert.equal(sample.retention.contentTypeBytes, bytes);
    assert.deepEqual(sample.retention.overflow, {
        field: "contentTypeBytes",
        limit,
        required: limit + 1,
        inFlight: 0,
    });
    assert.equal(sample.mismatches.fresh, 1);
    assert.deepEqual(sample.traffic.fresh.contentType, reply.type);
});

test("transport and metrics failures preserve validation and ordered error details", async () => {
    let issued = 0;
    const bad = staticResponse('{"ok":null}', true);
    const sample = await load(
        0,
        "/probe",
        1,
        0.025,
        "static",
        { pid: 1, ticks: 100 },
        undefined,
        {
            now: () => issued,
            readUsage: () => null,
            async send(port, path) {
                if (path === "/metrics") throw new Error("metrics offline");
                issued++;
                if (issued === 1) return staticResponse();
                if (issued === 2) return staticResponse(undefined, true);
                if (issued === 3 || issued === 24) return bad;
                if (issued === 25) return staticResponse(undefined, true);
                throw new Error("incomplete response " + issued);
            },
        },
    );
    assert.equal(sample.ok, false);
    assert.match(sample.resourceError, /metrics offline/);
    assert.equal(sample.errorCount, 22);
    assert.equal(sample.errors.length, 20);
    assert.match(sample.errors[0], /reused response: response bytes differ/);
    assert.match(sample.errors[1], /incomplete response 4$/);
    assert.match(sample.errors.at(-1), /incomplete response 22$/);
    assert.deepEqual(sample.mismatches, { fresh: 0, reused: 2 });
    assert.equal(sample.traffic.reused.error, null);
    assert.equal(
        sample.traffic.invalidReused.actualBase64,
        bad.body.toString("base64"),
    );
    assert.equal(sample.responses, 3);
    assert.equal(sample.reusedResponses, 2);
    assert.deepEqual(sample.latenciesMs, [1, 1, 1]);
});

async function loopback(t, handler) {
    const server = http.createServer(handler);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => {
        return new Promise((resolve) => {
            server.close(resolve);
            server.closeAllConnections();
        });
    });
    return server.address().port;
}

test("load preserves non-success responses as failed measurements", async () => {
    const server = http.createServer((req, res) => {
        res.statusCode = 503;
        res.end("unavailable");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        const result = await load(server.address().port, "/", 1, 0.02);
        assert.equal(result.ok, false);
        assert.ok(result.errorCount > 0);
        assert.equal(result.responses, 0);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
test("keep-alive samples reject wrong response bytes on a reused socket", async () => {
    const sockets = new WeakSet();
    const server = http.createServer((req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(sockets.has(req.socket) ? "" : expected("static"));
        sockets.add(req.socket);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        const result = await load(
            server.address().port,
            "/static",
            1,
            0.2,
            "static",
        );
        assert.equal(result.responses, 1);
        assert.ok(result.errorCount > 0);
        assert.equal(result.ok, false);
        assert.equal(result.traffic.fresh.error, null);
        assert.equal(result.traffic.reused.bytes, 0);
        assert.equal(result.traffic.reused.error, "response bytes differ");
        assert.equal(result.traffic.invalidReused, undefined);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

for (const [problem, type, body, reason] of [
    ["empty body", "application/json", "", /bytes/],
    ["missing content type", undefined, '{"ok":true}', /content-type/],
    ["wrong media type", "text/plain", '{"ok":true}', /content-type/],
    [
        "conflicting content types",
        ["application/json; charset=utf-8", "text/plain"],
        '{"ok":true}',
        /content-type/,
    ],
    [
        "repeated content type",
        ["application/json", "application/json"],
        '{"ok":true}',
        /content-type/,
    ],
    ["same-length corruption", "application/json", '{"ok":null}', /bytes/],
]) {
    test(`late reused responses fail validation for ${problem}`, async (t) => {
        let requests = 0;
        const port = await loopback(t, (req, res) => {
            const valid = ++requests <= 2;
            if (valid || type !== undefined)
                res.setHeader(
                    "Content-Type",
                    valid ? "application/json" : type,
                );
            res.end(valid ? '{"ok":true}' : body);
        });
        const sample = await load(port, "/probe", 1, 0.1, "static");
        assert.ok(requests > 2);
        assert.equal(sample.ok, false);
        assert.equal(sample.responses, 2);
        assert.equal(sample.reusedResponses, 1);
        assert.equal(sample.latenciesMs.length, 2);
        assert.equal(sample.rps, 2 / (sample.elapsedMs / 1000));
        assert.equal(sample.errorCount, requests - 2);
        assert.deepEqual(sample.mismatches, { fresh: 0, reused: requests - 2 });
        assert.equal(sample.errors.length, Math.min(20, requests - 2));
        assert.match(sample.errors[0], reason);
        assert.equal(sample.traffic.fresh.error, null);
        assert.equal(sample.traffic.reused.error, null);
        const failure = sample.traffic.invalidReused;
        assert.match(failure.error, reason);
        assert.deepEqual(failure.contentType, type);
        assert.equal(failure.bytes, Buffer.byteLength(body));
        assert.equal(
            failure.actualBase64,
            Buffer.from(body).toString("base64"),
        );
    });
}

test("a single bad fresh response between valid ones invalidates the repeat", async (t) => {
    let requests = 0;
    const port = await loopback(t, (req, res) => {
        res.setHeader("Connection", "close");
        res.setHeader("Content-Type", "application/json");
        res.end(++requests === 3 ? '{"ok":null}' : '{"ok":true}');
    });
    const sample = await load(port, "/probe", 1, 0.1, "static");
    assert.ok(requests > 3);
    assert.equal(sample.ok, false);
    assert.equal(sample.errorCount, 1);
    assert.deepEqual(sample.mismatches, { fresh: 1, reused: 0 });
    assert.equal(sample.responses, requests - 1);
    assert.equal(sample.reusedResponses, 0);
    assert.equal(sample.traffic.fresh.error, null);
    assert.match(sample.traffic.invalidFresh.error, /bytes/);
});

test("valid chunked JSON with a charset counts on fresh and reused sockets", async (t) => {
    let requests = 0;
    const port = await loopback(t, (req, res) => {
        requests++;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.write('{"ok":');
        res.end("true}");
    });
    const sample = await load(port, "/probe", 1, 0.1, "static");
    assert.ok(requests > 2);
    assert.equal(sample.ok, true);
    assert.equal(sample.errorCount, 0);
    assert.equal(sample.responses, requests);
    assert.equal(sample.reusedResponses, requests - 1);
    assert.equal(sample.latenciesMs.length, requests);
    assert.equal(sample.traffic.fresh.error, null);
    assert.equal(sample.traffic.reused.error, null);
});

// Bound stalled fixtures and verify the client closed the socket first.
function watchForClientClose(res, closed) {
    const cutoff = setTimeout(() => {
        closed.resolve(false);
        res.destroy();
    }, 1000);
    res.once("close", () => {
        clearTimeout(cutoff);
        closed.resolve(true);
    });
}

test("an absolute deadline closes a dripping response and preserves earlier traffic", async (t) => {
    let requests = 0;
    let chunks = 0;
    const closed = Promise.withResolvers();
    const port = await loopback(t, (req, res) => {
        res.setHeader("Content-Type", "application/json");
        if (++requests === 1) return res.end('{"ok":true}');
        res.write("{");
        const drip = setInterval(() => {
            chunks++;
            res.write(" ");
        }, 10);
        res.once("close", () => clearInterval(drip));
        watchForClientClose(res, closed);
    });
    const sample = await load(port, "/probe", 1, 0.1, "static", undefined, 200);
    assert.equal(requests, 2);
    assert.ok(chunks > 1);
    assert.equal(sample.ok, false);
    assert.equal(sample.responses, 1);
    assert.equal(sample.latenciesMs.length, 1);
    assert.equal(sample.errorCount, 1);
    assert.match(sample.errors[0], /timeout/);
    assert.equal(await closed.promise, true, "client must close the socket");
});

test("the deadline also applies before metrics headers arrive", async (t) => {
    const closed = Promise.withResolvers();
    const port = await loopback(t, (req, res) => {
        if (req.url === "/metrics") return watchForClientClose(res, closed);
        res.setHeader("Content-Type", "application/json");
        res.end('{"ok":true}');
    });
    const sample = await load(
        port,
        "/probe",
        1,
        0.05,
        "static",
        { pid: process.pid, ticks: 100 },
        150,
    );
    assert.ok(sample.responses > 0);
    assert.equal(sample.ok, false);
    assert.equal(sample.errorCount, 0);
    assert.match(sample.resourceError, /timeout/);
    assert.equal(sample.latenciesMs.length, sample.responses);
    assert.equal(await closed.promise, true, "client must close the socket");
});

test("oversized chunked bodies fail before unbounded buffering", async (t) => {
    const chunk = Buffer.alloc(160 * 1024);
    const port = await loopback(t, (req, res) => {
        res.write(chunk);
        res.end(chunk);
    });
    await assert.rejects(request(port, "/probe", false), /too large/);
});

test("completed and aborted requests leave no pending deadline timers", async (t) => {
    const port = await loopback(t, (req, res) => {
        if (req.url === "/ok") return res.end("ok");
        res.write("partial");
        setImmediate(() => res.destroy());
    });
    const timers = () => {
        const resources = process.getActiveResourcesInfo();
        return resources.filter((name) => name === "Timeout").length;
    };
    const before = timers();
    for (let i = 0; i < 3; i++) {
        assert.equal((await request(port, "/ok", false)).status, 200);
        await assert.rejects(request(port, "/abort", false));
    }
    assert.equal(timers(), before);
});

test("metric responses invalidate a load without losing raw request timings", async () => {
    const server = http.createServer((req, res) => {
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/metrics") {
            res.statusCode = 500;
            res.end('{"eventLoopMaxMs":0}');
        } else res.end(expected("static"));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        const sample = await load(
            server.address().port,
            "/static",
            1,
            0.1,
            "static",
            { pid: process.pid, ticks: 100 },
        );
        assert.ok(sample.responses > 0);
        assert.equal(sample.ok, false);
        assert.match(sample.resourceError, /metrics status 500/);
        assert.equal(sample.latenciesMs.length, sample.responses);
        assert.equal(sample.traffic.fresh.error, null);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
test("truncated HTTP bodies reject rather than count as complete responses", async () => {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { "content-length": "100" });
        res.write("short");
        setImmediate(() => res.destroy());
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        await assert.rejects(
            request(server.address().port, "/", false),
            /incomplete|aborted|socket/,
        );
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { main, stop, usage } from "../bench/http/application-run.mjs";
import { spawn } from "node:child_process";

for (const file of ["application-server.mjs", "application-postgres.cjs"]) {
    test(`${file} reads pending timer drift and resets the interval boundary`, () => {
        const source = readFileSync(resolve("bench/http", file), "utf8");
        const timer = source.slice(
            source.indexOf("let maxDelay"),
            source.indexOf("}, 20);") + 7,
        );
        const read = /res.end\([\s\S]*?maxDelay = 0;/.exec(source)[0];
        let now = 0;
        let tick;
        let result;
        const context = {
            Date: { now: () => now },
            Math,
            JSON,
            setInterval: (callback) => {
                tick = callback;
            },
            res: {
                end: (body) => {
                    result = JSON.parse(body);
                },
            },
        };
        runInNewContext(
            timer +
                "\nfunction readMetrics() {" +
                read +
                "}\nglobalThis.readMetrics = readMetrics;",
            context,
        );
        now = 120; // Deliberately stall before the overdue timer callback.
        context.readMetrics();
        assert.equal(result.eventLoopMaxMs, 100);
        now = 125;
        tick();
        context.readMetrics();
        assert.equal(result.eventLoopMaxMs, 0);
    });
}

test("metric responses must be successful and report nonnegative finite drift", async () => {
    const { timerDrift } = await import("../bench/http/application-run.mjs");
    const read = (status, body) =>
        timerDrift({ status, body: Buffer.from(body) });
    assert.equal(read(200, '{"eventLoopMaxMs":0}'), 0);
    assert.throws(() => read(500, '{"eventLoopMaxMs":0}'), /status 500/);
    for (const value of [
        "{}",
        "null",
        "invalid",
        '{"eventLoopMaxMs":-1}',
        '{"eventLoopMaxMs":1e999}',
        '{"eventLoopMaxMs":"0"}',
    ]) {
        assert.throws(() => read(200, value));
    }
});

test("cleanup distinguishes requested termination from unexpected exits", async () => {
    for (const [code, signal, expectedExit] of [
        [0, null, true],
        [null, "SIGTERM", true],
        [7, null, false],
        [null, "SIGSEGV", false],
    ]) {
        const closed = { done: false };
        const failure = await stop(
            {
                kill() {
                    Object.assign(closed, { done: true, code, signal });
                    return true;
                },
            },
            closed,
        );
        if (expectedExit) assert.equal(failure, null);
        else assert.match(failure, /unexpected exit/);
    }
    assert.match(
        await stop({}, { done: true, code: 0, signal: null }),
        /before shutdown/,
    );
});
test("cleanup escalation records forced and unsuccessful termination", async () => {
    for (const exits of [true, false]) {
        const closed = { done: false };
        const signals = [];
        const failure = await stop(
            {
                kill(signal) {
                    signals.push(signal);
                    if (signal === "SIGKILL" && exits) closed.done = true;
                },
            },
            closed,
            async () => {},
        );
        assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
        assert.match(failure, exits ? /required SIGKILL/ : /did not close/);
    }
});

test(
    "Linux process metrics contain live CPU ticks and peak RSS",
    { skip: process.platform !== "linux" },
    () => {
        const metrics = usage(process.pid);
        assert.ok(metrics.peakRssKiB > 0);
        assert.ok(Number.isFinite(metrics.ticks) && metrics.ticks >= 0);
    },
);

test("traffic, metrics and postflight failures all survive in the reports", async () => {
    mkdirSync("work", { recursive: true });
    const out = mkdtempSync(resolve("work/http-application-metrics-"));
    const saved = { ...process.env };
    const exitCode = process.exitCode;
    try {
        Object.assign(process.env, {
            APP_OUT: out,
            APP_RUNTIMES: "node",
            APP_ROUTES: "static",
            APP_CONCURRENCY: "1",
            APP_RUNS: "1",
            APP_SECONDS: ".05",
            APP_WARMUP: ".05",
        });
        await main({
            spawnServer(command, args, options) {
                return spawn(
                    process.execPath,
                    [
                        "-e",
                        `
                    let metrics=0, requests=0;
                    require("node:http").createServer((req,res)=>{
                        res.setHeader("Content-Type","application/json");
                        if (req.url==="/metrics"){
                            if (++metrics===3) res.statusCode=500;
                            res.end('{"eventLoopMaxMs":0}');
                        } else if (metrics>=3){
                            res.statusCode=503;
                            res.end("unavailable");
                        } else if (metrics===2 && ++requests===3) {
                            res.end('{"ok":null}');
                        } else res.end('{"ok":true}');
                    }).listen(Number(process.env.PORT),"127.0.0.1");
                `,
                    ],
                    options,
                );
            },
        });
        const {
            cells: [cell],
        } = JSON.parse(readFileSync(resolve(out, "report.json"), "utf8"));
        assert.equal(cell.status, "failed");
        assert.equal(cell.samples.length, 1);
        const raw = JSON.parse(
            readFileSync(resolve(out, "samples.jsonl"), "utf8"),
        );
        assert.equal(raw.latenciesMs.length, raw.responses);
        for (const sample of [raw, cell.samples[0]]) {
            assert.equal(sample.ok, false);
            assert.equal(sample.errorCount, 1);
            assert.equal(sample.mismatches.reused, 1);
            assert.equal(sample.traffic.reused.error, null);
            assert.equal(
                sample.traffic.invalidReused.actualBase64,
                Buffer.from('{"ok":null}').toString("base64"),
            );
            assert.match(sample.resourceError, /metrics status 500/);
            assert.match(sample.error, /status 503/);
            assert.equal(sample.postflight.status, 503);
        }
    } finally {
        process.env = saved;
        process.exitCode = exitCode;
    }
});

test("startup and measurement exits remain in reports while later cells run", async () => {
    mkdirSync("work", { recursive: true });
    const out = mkdtempSync(resolve("work/http-application-failures-"));
    const saved = { ...process.env };
    const exitCode = process.exitCode;
    let cell = 0;
    try {
        Object.assign(process.env, {
            APP_OUT: out,
            APP_RUNTIMES: "node",
            APP_ROUTES: "static,serialize,precomputed,generic",
            APP_CONCURRENCY: "1",
            APP_RUNS: "1",
            APP_SECONDS: ".01",
            APP_WARMUP: ".01",
        });
        await main({
            spawnServer(command, args, options) {
                cell++;
                if (cell === 1)
                    return spawn(
                        process.execPath,
                        ["-e", "process.exit(7)"],
                        options,
                    );
                if (cell === 2)
                    return spawn(
                        process.execPath,
                        [
                            "-e",
                            `let requests=0; require('node:http').createServer((req,res)=> { res.setHeader('Content-Type','application/json'); if(req.url === '/metrics') res.end('{"eventLoopMaxMs":0}'); else if(requests++ === 0) res.end(${JSON.stringify(expected("serialize"))}); else process.exit(8); }).listen(Number(process.env.PORT),'127.0.0.1')`,
                        ],
                        options,
                    );
                const child = spawn(command, args, options);
                if (cell === 3) {
                    const kill = child.kill.bind(child);
                    child.kill = (signal) =>
                        signal === "SIGTERM" ? true : kill(signal);
                }
                return child;
            },
        });
        const report = JSON.parse(
            readFileSync(resolve(out, "report.json"), "utf8"),
        );
        assert.deepEqual(
            report.cells.map((cell) => cell.status),
            ["failed", "failed", "failed", "ok"],
        );
        assert.match(report.cells[0].errors.join(), /startup/);
        assert.equal(report.cells[0].exit.code, 7);
        assert.equal(report.cells[1].samples[0].ok, false);
        assert.equal(report.cells[1].exit.code, 8);
        assert.equal(report.cells[1].samples[0].preflight.error, null);
        assert.ok(report.cells[1].samples[0].errorCount > 0);
        assert.match(
            report.cells[2].errors.join(),
            /cleanup: required SIGKILL/,
        );
        assert.equal(report.cells[3].summary.successful, 1);
        assert.equal(report.status, "incomplete-or-failed");
    } finally {
        process.env = saved;
        process.exitCode = exitCode;
    }
});

test("unavailable runtimes retain every selected cell", () => {
    mkdirSync("work", { recursive: true });
    const out = mkdtempSync(resolve("work/http-application-unavailable-"));
    const run = spawnSync(
        process.execPath,
        ["bench/http/application-run.mjs"],
        {
            env: {
                ...process.env,
                PATH: "",
                APP_OUT: out,
                APP_RUNTIMES: "bun,deno",
                APP_ROUTES: "static,serialize",
                APP_CONCURRENCY: "1",
            },
            encoding: "utf8",
            timeout: 5000,
        },
    );
    assert.equal(run.status, 1);
    const report = JSON.parse(
        readFileSync(resolve(out, "report.json"), "utf8"),
    );
    assert.equal(report.cells.length, 4);
    assert.ok(
        report.cells.every(
            (cell) =>
                cell.status === "unsupported" &&
                cell.errors.includes("runtime unavailable"),
        ),
    );
    assert.ok(report.versions.bun.error);
    assert.ok(report.versions.deno.error);
});

test("all non-database routes validate complete live responses and preserve warm-up separately", () => {
    mkdirSync("work", { recursive: true });
    const out = mkdtempSync(resolve("work/http-application-test-"));
    const run = spawnSync(
        process.execPath,
        ["bench/http/application-run.mjs"],
        {
            env: {
                ...process.env,
                APP_RUNTIMES: "node",
                APP_ROUTES: routes
                    .filter((route) => route !== "postgres")
                    .join(","),
                APP_CONCURRENCY: "1",
                APP_RUNS: "1",
                APP_SECONDS: ".01",
                APP_WARMUP: ".01",
                APP_OUT: out,
            },
            encoding: "utf8",
            timeout: 30000,
        },
    );
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const report = JSON.parse(
        readFileSync(resolve(out, "report.json"), "utf8"),
    );
    assert.equal(report.cells.length, 12);
    for (const cell of report.cells) {
        assert.equal(cell.status, "ok", JSON.stringify(cell));
        assert.equal(cell.summary.successful, 1);
        assert.equal(cell.samples[0].phase, "warmup");
        assert.equal(cell.samples[1].phase, "measure");
        assert.ok(cell.samples[1].responses > 0);
        assert.equal(cell.samples[1].traffic.fresh.error, null);
        if (cell.samples[1].reusedResponses)
            assert.equal(cell.samples[1].traffic.reused.error, null);
        assert.ok(Number.isFinite(cell.samples[1].eventLoopMaxMs));
        assert.ok(cell.exit);
    }
    assert.equal(
        readFileSync(resolve(out, "samples.jsonl"), "utf8").trim().split("\n")
            .length,
        24,
    );
    const repeat = spawnSync(
        process.execPath,
        ["bench/http/application-run.mjs"],
        {
            env: { ...process.env, APP_OUT: out },
            encoding: "utf8",
            timeout: 5000,
        },
    );
    assert.notEqual(repeat.status, 0);
    assert.match(repeat.stderr, /choose a fresh APP_OUT/);
});

test("unconfigured PostgreSQL remains visible as unsupported instead of disappearing", () => {
    mkdirSync("work", { recursive: true });
    const out = mkdtempSync(resolve("work/http-application-test-"));
    const run = spawnSync(
        process.execPath,
        ["bench/http/application-run.mjs"],
        {
            env: {
                ...process.env,
                APP_OUT: out,
                APP_RUNTIMES: "node",
                APP_ROUTES: "postgres",
                APP_CONCURRENCY: "1",
                APP_POSTGRES: "0",
            },
            encoding: "utf8",
            timeout: 5000,
        },
    );
    assert.equal(run.status, 1);
    const report = JSON.parse(
        readFileSync(resolve(out, "report.json"), "utf8"),
    );
    assert.equal(report.status, "incomplete-or-failed");
    assert.equal(report.cells[0].status, "unsupported");
    assert.match(report.cells[0].errors[0], /PostgreSQL not configured/);
});

test(
    "native PostgreSQL entry starts and retains database connection failures",
    { skip: process.env.NONA_HTTP_APPLICATION_NATIVE !== "1" },
    async () => {
        // Use a closed ephemeral port: startup must work without a database,
        // then complete HTTP 500 responses must survive in the failed report.
        const reservation = net.createServer();
        await new Promise((resolve) =>
            reservation.listen(0, "127.0.0.1", resolve),
        );
        const port = reservation.address().port;
        await new Promise((resolve) => reservation.close(resolve));
        mkdirSync("work", { recursive: true });
        const out = mkdtempSync(resolve("work/http-application-native-pg-"));
        const run = spawnSync(
            process.execPath,
            ["bench/http/application-run.mjs"],
            {
                env: {
                    ...process.env,
                    APP_OUT: out,
                    APP_RUNTIMES: "nona",
                    APP_ROUTES: "postgres",
                    APP_CONCURRENCY: "1",
                    APP_RUNS: "1",
                    APP_SECONDS: ".01",
                    APP_WARMUP: ".01",
                    APP_POSTGRES: "1",
                    NONA_PG_PORT: String(port),
                    NONA_CACHE_DIR: resolve(out, "cache"),
                },
                encoding: "utf8",
                timeout: 150000,
            },
        );
        assert.equal(run.error, undefined, run.error?.message);
        assert.equal(run.status, 1, run.stderr + run.stdout);
        const report = JSON.parse(
            readFileSync(resolve(out, "report.json"), "utf8"),
        );
        assert.equal(
            report.builds["bench/http/application-postgres.cjs"].status,
            0,
        );
        const [cell] = report.cells;
        assert.deepEqual(cell.errors, [], JSON.stringify(cell));
        assert.equal(cell.status, "failed");
        // A failed warm-up preflight prevents every timed measurement.
        assert.deepEqual(
            cell.samples.map((sample) => sample.phase),
            ["warmup"],
        );
        assert.equal(cell.summary.successful, 0);
        for (const sample of cell.samples) {
            assert.equal(sample.ok, false);
            assert.equal(sample.preflight.status, 500);
            assert.equal(sample.preflight.contentType, "application/json");
            const body = JSON.parse(
                Buffer.from(sample.preflight.actualBase64, "base64"),
            );
            assert.match(body.error, /connect|ECONNREFUSED/i);
        }
        assert.match(
            readFileSync(resolve(out, "nona-postgres-1.stdout.log"), "utf8"),
            /READY/,
        );
        assert.ok(cell.exit);
        assert.equal(report.status, "incomplete-or-failed");
    },
);
