import assert from "node:assert/strict";
import { test } from "node:test";
import { expected, routes } from "../bench/http/application-fixture.mjs";
import {
    summarize,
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
import { request, load } from "../bench/http/application-run.mjs";
import http from "node:http";
import net from "node:net";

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
                            `let requests=0; require('node:http').createServer((req,res)=> { res.setHeader('Content-Type','application/json'); if(req.url === '/metrics') res.end('{}'); else if(requests++ === 0) res.end(${JSON.stringify(expected("serialize"))}); else process.exit(8); }).listen(Number(process.env.PORT),'127.0.0.1')`,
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
