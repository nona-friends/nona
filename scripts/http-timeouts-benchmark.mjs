// Bounded, serial #726 comparison. Run this identical fixture against two
// separately built, pinned checkouts on the same hosted runner. Local --count
// is deliberately small; measurements are observations, never CI thresholds.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { resolve, join } from "node:path";
import { once } from "node:events";

const args = process.argv.slice(2);
function option(name, fallback) {
    const index = args.indexOf(name);
    return index < 0 ? fallback : args[index + 1];
}
const root = resolve(option("--root", "."));
const out = resolve(option("--output", "work/http-726/benchmark"));
const phase = option("--phase", "candidate");
assert.ok(["baseline", "candidate"].includes(phase));
const count = Number(option("--count", "5000"));
assert.ok(Number.isInteger(count) && count > 0 && count <= 20000);
mkdirSync(out, { recursive: true });
const source = `import http from 'node:http';
let connections = 0;
const server = http.createServer({headersTimeout: 300, requestTimeout: 300,
    connectionsCheckingInterval: 25}, (req, res) => {
    req.on('error', () => {});
    if (req.url === '/metrics') {
        res.end(JSON.stringify(process.memoryUsage()));
    } else if (req.url === '/stop') {
        res.end('ok');
        server.close(() => console.log('cleanup', connections,
            server._receiveCount, server._receiveTimer === null));
    } else {
        req.resume();
        req.on('end', () => { res.setHeader('Content-Length', '2'); res.end('ok'); });
    }
});
server.on('connection', socket => { connections++; socket.on('error', () => {}); });
server.listen(0, '127.0.0.1', () => console.log('ready', server.address().port));
`;
const report = {
    phase,
    commit: spawnSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
    }).stdout.trim(),
    dirty:
        spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], {
            cwd: root,
            encoding: "utf8",
        }).stdout.trim() !== "",
    implementationSha256: createHash("sha256")
        .update(
            [
                "src/lib/modules/http.js",
                "src/lib/modules/native.js",
                "src/lib/runtime/network.js",
                "src/lib/runtime/timers.js",
            ]
                .map((path) =>
                    readFileSync(join(root, path), "utf8").replaceAll(
                        "\r\n",
                        "\n",
                    ),
                )
                .join("\n"),
        )
        .digest("hex"),
    fixtureSha256: createHash("sha256").update(source).digest("hex"),
    identity: {
        hostname: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        runner: process.env.RUNNER_NAME,
        image: process.env.ImageVersion,
        run: process.env.GITHUB_RUN_ID,
    },
    count,
    successfulRequestLatencyMs: [],
    partialBodyCorrectness: [],
    stdout: "",
    stderr: "",
    pass: false,
};
const sourcePath = join(out, phase + "-server.mjs");
const binary = join(out, phase + (process.platform === "win32" ? ".exe" : ""));
writeFileSync(sourcePath, source);
let child;
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
const clients = new Set();
const guard = setTimeout(() => {
    for (const socket of clients) socket.destroy();
    agent.destroy();
    child?.kill();
}, 90000);
try {
    const build = spawnSync(
        process.execPath,
        [
            join(root, "dist/cli.js"),
            "build",
            sourcePath,
            "--module",
            "-o",
            binary,
            "--target",
            process.platform === "win32" ? "win32-x64" : "linux-x64",
        ],
        { cwd: root, encoding: "utf8", timeout: 60000, windowsHide: true },
    );
    report.build = {
        status: build.status,
        stdout: build.stdout,
        stderr: build.stderr,
    };
    assert.equal(build.status, 0, build.stderr);
    child = spawn(binary, [], {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = once(child, "close");
    child.stdout.on("data", (chunk) => {
        report.stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
        report.stderr += chunk;
    });
    let port;
    await new Promise((done, reject) => {
        const timer = setTimeout(
            () => reject(Error("server startup timeout")),
            15000,
        );
        child.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on("exit", () => {
            clearTimeout(timer);
            reject(Error("server exited before ready"));
        });
        child.stdout.on("data", () => {
            const match = /ready (\d+)/.exec(report.stdout);
            if (match) {
                port = Number(match[1]);
                clearTimeout(timer);
                done();
            }
        });
    });
    async function request(path = "/") {
        return new Promise((done, reject) => {
            const req = http.get(
                { host: "127.0.0.1", port, path, agent },
                (res) => {
                    let body = "";
                    res.on("data", (b) => {
                        body += b;
                    });
                    res.on("error", reject);
                    res.on("end", () => {
                        if (res.statusCode !== 200)
                            reject(
                                Error(
                                    "unexpected HTTP status " + res.statusCode,
                                ),
                            );
                        else done(body);
                    });
                },
            );
            req.on("error", reject);
            req.setTimeout(5000, () => req.destroy(Error("request stalled")));
        });
    }
    for (let i = 0; i < 100; i++) assert.equal(await request(), "ok");
    report.memoryBefore = JSON.parse(await request("/metrics"));
    const start = performance.now();
    for (let i = 0; i < count; i++) {
        const at = performance.now();
        assert.equal(await request(), "ok");
        report.successfulRequestLatencyMs.push(performance.now() - at);
    }
    report.elapsedMs = performance.now() - start;
    report.requestsPerSecond = (count * 1000) / report.elapsedMs;
    report.memoryAfter = JSON.parse(await request("/metrics"));
    const sorted = report.successfulRequestLatencyMs
        .slice()
        .sort((a, b) => a - b);
    report.percentilesMs = Object.fromEntries(
        [50, 95, 99].map((p) => [
            "p" + p,
            sorted[Math.ceil((count * p) / 100) - 1],
        ]),
    );
    // Errors/partial bodies are correctness observations, excluded from all
    // successful-request percentiles. The old implementation is expected to
    // require the client-side bound; the candidate must enforce its deadline.
    for (const framing of [
        "Content-Length: 3\r\n\r\na",
        "Transfer-Encoding: chunked\r\n\r\n1\r\na\r\n0\r\nX-T: yes\r\n",
    ]) {
        const result = await new Promise((done) => {
            const socket = net.connect(port, "127.0.0.1");
            clients.add(socket);
            let response = "",
                bounded = false;
            const timer = setTimeout(() => {
                bounded = true;
                socket.destroy();
            }, 1200);
            socket.on("connect", () =>
                socket.write("POST / HTTP/1.1\r\nHost: local\r\n" + framing),
            );
            socket.on("data", (b) => {
                response += b;
            });
            socket.on("error", () => {});
            socket.on("close", () => {
                clearTimeout(timer);
                clients.delete(socket);
                done({
                    framing,
                    bounded,
                    response,
                    timeout408: response.startsWith("HTTP/1.1 408"),
                });
            });
        });
        report.partialBodyCorrectness.push(result);
        if (phase === "candidate") assert.equal(result.timeout408, true);
    }
    const cleanupAt = performance.now();
    await request("/stop");
    agent.destroy();
    report.exit = await exited;
    report.cleanupMs = performance.now() - cleanupAt;
    assert.equal(report.exit[0], 0);
    if (phase === "candidate")
        assert.match(report.stdout, /cleanup \d+ 0 true/);
    report.pass = true;
} catch (error) {
    report.failure = error.stack || String(error);
    process.exitCode = 1;
} finally {
    clearTimeout(guard);
    agent.destroy();
    for (const socket of clients) socket.destroy();
    if (child && child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, "exit");
    }
    writeFileSync(
        join(out, phase + ".json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    console.log(
        JSON.stringify({
            phase,
            commit: report.commit,
            pass: report.pass,
            requestsPerSecond: report.requestsPerSecond,
            percentilesMs: report.percentilesMs,
            memoryBefore: report.memoryBefore,
            memoryAfter: report.memoryAfter,
            cleanupMs: report.cleanupMs,
            failure: report.failure,
        }),
    );
}
