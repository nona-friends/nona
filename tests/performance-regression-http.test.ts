import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
    existsSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { registerHooks } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const load = (name: string) =>
    import(pathToFileURL(resolve("bench/regression", name)).href);
function scratch(t: any) {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/regression-http-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}
const smoke = {
    connections: 1,
    warmupMs: 30,
    durationMs: 100,
    requestTimeoutMs: 500,
    startupTimeoutMs: 2000,
    sampleMs: 20,
    settleMs: 30,
};

test("the first HTTP attempt can start while the CLI awaits the suite", async (t) => {
    // The CLI's top-level await cannot settle if a helper imports it back.
    // Reject the back edge explicitly instead of waiting for Node to exit 13.
    const cli = pathToFileURL(resolve("bench/regression/run.mjs")).href;
    const hook = registerHooks({
        resolve(specifier, context, nextResolve) {
            const result = nextResolve(specifier, context);
            assert.notEqual(
                result.url,
                cli,
                "measurement imported its waiting CLI",
            );
            return result;
        },
    });
    t.after(() => hook.deregister());
    const { measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    // Reach the real process supervisor without starting a server.
    await assert.rejects(
        measureHttp({
            ...smoke,
            firstOnly: true,
            command: [process.execPath],
            cwd: dir,
            env: {},
            directory: join(dir, "first"),
            timeoutSeconds: 0,
        }),
        /Invalid bounded process attempt/,
    );
});

test("HTTP pair uses identical validated bytes and excludes first invocation and warm-up", async (t) => {
    const { prepareHttpWorkloads, measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    const workloads = prepareHttpWorkloads(join(dir, "inputs"));
    assert.deepEqual(
        workloads.map((w: any) => w.id),
        ["http-json", "http-bytes"],
    );
    const observations = [];
    for (const w of workloads) {
        const result = await measureHttp({
            ...smoke,
            command: [process.execPath, w.entry],
            cwd: dir,
            env: process.env,
            directory: join(dir, w.id),
            timeoutSeconds: 6,
        });
        assert.equal(
            result.ok,
            result.cleanupComplete,
            JSON.stringify(result.criteria),
        );
        if (process.platform === "linux")
            assert.equal(result.cleanupComplete, true);
        assert.ok(
            result.criteria
                .filter((c: any) => c.name !== "process-tree cleanup")
                .every((c: any) => c.pass),
        );
        assert.ok(result.firstInvocation.wallMs >= 0);
        assert.ok(result.warmup.requests > 0);
        assert.ok(result.measured.requests > 0);
        assert.equal(result.measured.histogram.n, result.measured.ok);
        assert.equal(result.measured.failed, 0);
        assert.ok(result.measured.throughput > 0);
        assert.equal(result.measured.elapsedMs >= smoke.durationMs, true);
        assert.equal(result.measured.p99.gating, false);
        assert.equal(result.health.availability, "not-measured");
        assert.ok(existsSync(join(dir, w.id, "server-stdout.txt")));
        observations.push(result.firstInvocation.response);
    }
    assert.deepEqual(observations[0], observations[1]);
    assert.equal(observations[0].status, 200);
    assert.equal(observations[0].headers["content-type"], "application/json");
    assert.equal(observations[0].bodySha256.length, 64);
});

test("HTTP validation rejects wrong status, headers and body independently", async () => {
    const { validateHttpResponse, expectedHttpBody, expectedHttpHeaders } =
        await load("http.mjs");
    const response = { statusCode: 200, headers: expectedHttpHeaders };
    assert.equal(validateHttpResponse(response, expectedHttpBody), null);
    assert.match(
        validateHttpResponse(
            { ...response, statusCode: 500 },
            expectedHttpBody,
        ),
        /status/,
    );
    assert.match(
        validateHttpResponse(
            {
                ...response,
                headers: {
                    ...expectedHttpHeaders,
                    "content-type": "text/plain",
                },
            },
            expectedHttpBody,
        ),
        /header/,
    );
    assert.match(
        validateHttpResponse(response, Buffer.from("{}")),
        /body|JSON/,
    );
});

test("first HTTP invocation validates the response without running load phases", async (t) => {
    const { prepareHttpWorkloads, measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    const [workload] = prepareHttpWorkloads(join(dir, "inputs"));
    const result = await measureHttp({
        ...smoke,
        firstOnly: true,
        command: [process.execPath, workload.entry],
        cwd: dir,
        env: process.env,
        directory: join(dir, "first"),
        timeoutSeconds: 5,
    });
    assert.equal(result.firstInvocation.validated, true);
    assert.equal(result.firstInvocation.included, false);
    assert.equal(result.warmup, null);
    assert.equal(result.measured, null);
    assert.equal(result.ok, result.cleanupComplete);
    assert.ok(
        result.criteria.every(
            (c: any) => c.pass || c.name === "process-tree cleanup",
        ),
    );
});

function healthyEvidence() {
    const stat = {
        rss: 1000,
        openSockets: 1,
        fds: 5,
        activeResources: 2,
        errors: 0,
    };
    return {
        crash: null,
        error: null,
        timedOut: false,
        interrupted: [],
        cleanupComplete: true,
        measured: {
            requests: 8,
            ok: 8,
            failed: 0,
            elapsedMs: 100,
            histogram: {
                n: 8,
                counts: Array.from({ length: 2000 }, (_, i) =>
                    i === 0 ? 8 : 0,
                ),
            },
        },
        warmup: { requests: 1, ok: 1, failed: 0 },
        health: {
            availability: "available",
            baseline: { ...stat },
            after: { ...stat },
            samples: [20, 40, 60, 80, 100].map((t) => ({ t, ...stat })),
        },
    };
}

for (const failure of [
    "crash",
    "request",
    "body",
    "memory",
    "resource",
    "coverage",
    "cleanup",
    "timeout",
    "interruption",
    "server-error",
]) {
    test(`HTTP ${failure} failure stays fatal while short p99 is observational`, async () => {
        const { evaluateHttpBlock } = await load("http.mjs");
        const evidence: any = healthyEvidence();
        assert.equal(
            evaluateHttpBlock(evidence, { ...smoke, health: true }).ok,
            true,
        );
        switch (failure) {
            case "crash":
                evidence.crash = { code: 7 };
                break;
            case "request":
                evidence.measured.failed = 1;
                break;
            case "body":
                evidence.warmup.failed = 1;
                break;
            case "memory":
                evidence.health.samples.at(-1).rss = 9000;
                evidence.health.samples.at(-2).rss = 9000;
                break;
            case "resource":
                evidence.health.after.fds = 99;
                break;
            case "coverage":
                evidence.health.samples.splice(2, 1);
                break;
            case "cleanup":
                evidence.cleanupComplete = false;
                break;
            case "timeout":
                evidence.timedOut = true;
                break;
            case "interruption":
                evidence.interrupted = ["SIGINT"];
                break;
            case "server-error":
                evidence.health.after.errors = 1;
                break;
        }
        assert.equal(
            evaluateHttpBlock(evidence, { ...smoke, health: true }).ok,
            false,
        );
    });
}

test("raw request errors and bad response evidence survive failed HTTP startup", async (t) => {
    const { measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    const server = join(dir, "bad.mjs");
    writeFileSync(
        server,
        `import http from 'node:http';const port=+process.env.PORT;http.createServer((q,s)=>{s.end('wrong');}).listen(port,'127.0.0.1',()=>console.log('ready '+port));`,
    );
    const bad = await measureHttp({
        ...smoke,
        command: [process.execPath, server],
        cwd: dir,
        env: process.env,
        directory: join(dir, "bad"),
        timeoutSeconds: 5,
    });
    assert.equal(bad.ok, false);
    assert.match(JSON.stringify(bad), /wrong|JSON|header/);
    const missing = await measureHttp({
        ...smoke,
        command: [join(dir, "absent")],
        cwd: dir,
        env: process.env,
        directory: join(dir, "missing"),
        timeoutSeconds: 5,
    });
    assert.equal(missing.ok, false);
    assert.match(JSON.stringify(missing), /ENOENT/);
});

test("allocation parser distinguishes missing, malformed and exact cumulative counts", async () => {
    const { parseAllocations, gcPauseCapability } =
        await load("diagnostic.mjs");
    assert.equal(parseAllocations("NONA_COMPLETED_ALLOCATIONS=123\n"), 123);
    for (const raw of [
        "",
        "NONA_COMPLETED_ALLOCATIONS=1\nNONA_COMPLETED_ALLOCATIONS=2\n",
        "NONA_COMPLETED_ALLOCATIONS=NaN\n",
        "NONA_COMPLETED_ALLOCATIONS=9007199254740993\n",
    ])
        assert.throws(() => parseAllocations(raw), /allocation/i);
    assert.equal(gcPauseCapability().availability, "unavailable");
    assert.match(gcPauseCapability().reason, /validated.*adapter/);
});

test("historical missing diagnostic capability is unavailable; supported build failures remain failed", async (t) => {
    const { runAllocationDiagnostic } = await load("diagnostic.mjs");
    const dir = scratch(t);
    const missing = await runAllocationDiagnostic({
        root: dir,
        entry: join(dir, "fixture.cjs"),
        cwd: dir,
        env: process.env,
        directory: join(dir, "missing"),
        timeoutSeconds: 3,
    });
    assert.equal(missing.availability, "unavailable");
    assert.equal(missing.included, false);
    assert.equal(missing.allocations, null);
    assert.match(missing.reason, /missing|capability/i);
    assert.equal(missing.error, null);
});

test("instrumented samples never enter ordinary timing summaries", async () => {
    const { summarizeSamples } = await load("protocol.mjs");
    const samples = ["base", "candidate"].map((revision) => ({
        revision,
        kind: "allocations",
        diagnostic: true,
        included: true,
        pair: 0,
        workload: "hello",
        ok: true,
        wallMs: 99999,
    }));
    assert.deepEqual(summarizeSamples(samples).groups, []);
});

test("HTTP and diagnostic extension plan alternates each adjacent revision block", async () => {
    const { extensionPlan, profiles } = await load("protocol.mjs");
    const plan = [
        ...extensionPlan(
            ["http-json", "http-bytes"],
            ["hello"],
            profiles.pr,
            7,
        ),
    ];
    for (let i = 0; i < plan.length; i += 2) {
        const pair = plan.slice(i, i + 2);
        assert.equal(pair[0].pair, 7 + i / 2);
        assert.deepEqual(
            pair.map((s: any) => s.revision),
            (7 + i / 2) % 2 ? ["candidate", "base"] : ["base", "candidate"],
        );
    }
    assert.ok(plan.some((s: any) => s.kind === "http-first" && !s.included));
    assert.equal(plan.filter((s: any) => s.kind === "http-timing").length, 12);
    assert.ok(
        plan.filter((s: any) => s.diagnostic).every((s: any) => !s.included),
    );
    assert.ok(plan.some((s: any) => s.kind === "allocations"));
});

for (const reason of [
    "supported-build",
    "probe-count",
    "missing-counter",
    "timeout",
    "cleanup",
    "supervisor-rejection",
    "crash",
    "interruption",
]) {
    test(`supported diagnostic ${reason} is a failure rather than unavailable`, async (t) => {
        const { runAllocationDiagnostic } = await load("diagnostic.mjs");
        const dir = scratch(t);
        writeFileSync(join(dir, "input.cjs"), "console.log('workload');");
        const files = [
            "compiler.js",
            "frontend/lexer.js",
            "backend/x64/codegen.js",
            "runtime/abi.js",
            "runtime/function-builtin.js",
            "link.js",
            "backend/linux/index.js",
        ];
        for (const name of files) {
            const file = join(dir, "dist/src", name);
            mkdirSync(resolve(file, ".."), { recursive: true });
            writeFileSync(
                file,
                "capability placeholder; never loaded by test adapter",
            );
        }
        const result = await runAllocationDiagnostic(
            {
                root: dir,
                entry: join(dir, "input.cjs"),
                directory: join(dir, "attempt"),
                cwd: dir,
                env: {},
                timeoutSeconds: 2,
            },
            {
                measure: async (c: any) => {
                    if (c.command.includes("--build")) {
                        const build = JSON.parse(
                            readFileSync(c.command.at(-1), "utf8"),
                        );
                        writeFileSync(
                            join(build.directory, "capability.json"),
                            JSON.stringify({ availability: "available" }),
                        );
                        writeFileSync(build.binary, "diagnostic image");
                        if (reason === "supported-build")
                            return {
                                status: 7,
                                cleanupComplete: true,
                                stderr: "compiler failure",
                            };
                        return { status: 0, cleanupComplete: true };
                    }
                    if (reason === "supervisor-rejection")
                        throw new Error("diagnostic supervisor disappeared");
                    return {
                        status: 0,
                        cleanupComplete: reason !== "cleanup",
                        timedOut: reason === "timeout",
                        signal: reason === "crash" ? "SIGSEGV" : null,
                        interrupted:
                            reason === "interruption" ? ["SIGTERM"] : [],
                        stdout: reason === "probe-count" ? "5\n" : "4\n",
                        stderr:
                            reason === "missing-counter"
                                ? ""
                                : "NONA_COMPLETED_ALLOCATIONS=10\n",
                    };
                },
            },
        );
        assert.equal(result.availability, "failed");
        assert.equal(result.allocations, null);
        assert.equal(result.included, false);
        assert.ok(result.error);
        assert.ok(result.samples.length > 0);
        if (reason === "supported-build")
            assert.equal(result.samples[0].stderr, "compiler failure");
        if (reason === "probe-count")
            assert.match(result.error, /exactly four/);
        if (reason === "missing-counter")
            assert.match(result.error, /allocation report/);
        if (reason === "timeout") assert.equal(result.timedOut, true);
        if (reason === "crash") assert.equal(result.signal, "SIGSEGV");
        if (reason === "interruption")
            assert.deepEqual(result.interrupted, ["SIGTERM"]);
        if (reason === "cleanup") assert.equal(result.cleanupComplete, false);
        if (reason === "supervisor-rejection") {
            assert.equal(result.cleanupComplete, false);
            assert.match(result.error, /diagnostic supervisor disappeared/);
        }
    });
}

const diagnosticModules = {
    "compiler.js": "export function compileToIR() { return {}; }",
    "frontend/lexer.js":
        "export function collectSourceUsage(fn) { return {result: fn(), usage: []}; }",
    "backend/x64/codegen.js":
        "export function generate() { return {fragments: []}; }",
    "runtime/abi.js":
        "export class RuntimeBuilder { fn() {} } export function slot() {}",
    "runtime/function-builtin.js":
        "export function prependFunctionBuiltin() {}",
    "link.js": "export function requestLink() {}",
    "backend/linux/index.js": "export function linkLinux() {}",
};

for (const mode of [
    "missing-export",
    "incompatible-layout",
    "import-error",
    "compile-error",
]) {
    test(`historical diagnostic capability: ${mode} retains its distinct outcome`, async (t) => {
        const { runAllocationDiagnostic } = await load("diagnostic.mjs");
        const { measureProcess } = await load("run.mjs");
        const dir = scratch(t);
        writeFileSync(
            join(dir, "package.json"),
            JSON.stringify({ type: "module" }),
        );
        for (const [name, source] of Object.entries(diagnosticModules)) {
            const file = join(dir, "dist/src", name);
            mkdirSync(resolve(file, ".."), { recursive: true });
            writeFileSync(file, source);
        }
        if (mode === "missing-export")
            writeFileSync(
                join(dir, "dist/src/compiler.js"),
                "export const historical = true;",
            );
        if (mode === "import-error")
            writeFileSync(
                join(dir, "dist/src/compiler.js"),
                "throw new Error('raw import failure');",
            );
        if (mode === "compile-error")
            writeFileSync(
                join(dir, "dist/src/compiler.js"),
                "export function compileToIR() { throw new Error('raw supported compiler failure'); }",
            );
        const result = await runAllocationDiagnostic(
            {
                root: dir,
                entry: join(dir, "input.cjs"),
                cwd: dir,
                env: process.env,
                directory: join(dir, "attempt"),
                timeoutSeconds: 8,
            },
            { measure: measureProcess },
        );
        const unavailable = ["missing-export", "incompatible-layout"].includes(
            mode,
        );
        assert.equal(
            result.availability,
            unavailable ? "unavailable" : "failed",
            JSON.stringify(result),
        );
        assert.equal(result.allocations, null);
        assert.equal(result.included, false);
        assert.equal(result.cleanupComplete, true);
        if (unavailable) {
            assert.equal(result.error, null);
            assert.match(
                result.reason,
                mode === "missing-export" ? /export/ : /layout/,
            );
            assert.equal(result.samples[0].status, 0);
        } else {
            assert.ok(result.error);
            assert.match(
                result.samples[0].stderr,
                mode === "import-error"
                    ? /raw import failure/
                    : /raw supported compiler failure/,
            );
        }
    });
}

test("successful diagnostic validates both probe modes and hashes separate images", async (t) => {
    const { runAllocationDiagnostic } = await load("diagnostic.mjs");
    const dir = scratch(t);
    for (const name of Object.keys(diagnosticModules)) {
        const file = join(dir, "dist/src", name);
        mkdirSync(resolve(file, ".."), { recursive: true });
        writeFileSync(file, "capability placeholder");
    }
    const entry = join(dir, "input.cjs");
    writeFileSync(entry, "console.log('workload');");
    const builds: any[] = [];
    const result = await runAllocationDiagnostic(
        {
            root: dir,
            entry,
            cwd: dir,
            env: {},
            directory: join(dir, "attempt"),
            timeoutSeconds: 3,
        },
        {
            measure: async (c: any) => {
                if (c.command.includes("--build")) {
                    const config = JSON.parse(
                        readFileSync(c.command.at(-1), "utf8"),
                    );
                    builds.push(config);
                    writeFileSync(
                        join(config.directory, "capability.json"),
                        JSON.stringify({ availability: "available" }),
                    );
                    writeFileSync(
                        config.binary,
                        `separate diagnostic image ${builds.length}`,
                    );
                    return { status: 0, cleanupComplete: true };
                }
                return {
                    status: 0,
                    cleanupComplete: true,
                    stdout: builds.at(-1).probe ? "4\n" : "workload\n",
                    stderr: "NONA_COMPLETED_ALLOCATIONS=10\n",
                };
            },
        },
    );
    assert.equal(result.availability, "available", JSON.stringify(result));
    assert.equal(result.allocations, 10);
    assert.equal(result.stdout, "workload\n");
    assert.deepEqual(
        builds.map((c) => [c.probe, c.gcStress]),
        [
            [true, false],
            [true, true],
            [false, false],
        ],
    );
    assert.deepEqual(result.validation.modes, ["ordinary", "gc-stress"]);
    assert.equal(result.binaries.length, 3);
    assert.equal(new Set(result.binaries.map((b: any) => b.path)).size, 3);
    assert.equal(new Set(result.binaries.map((b: any) => b.sha256)).size, 3);
    assert.ok(
        result.binaries.every(
            (b: any) => b.diagnostic && b.overhead && b.bytes > 0,
        ),
    );
    assert.equal(result.samples.length, 6);
    assert.ok(result.samples.every((s: any) => s.diagnostic && !s.included));
    assert.equal(result.gcPauses.availability, "unavailable");
});

const hostedLinux =
    process.platform === "linux" &&
    process.arch === "x64" &&
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted";

test(
    "hosted Linux validates native allocation probes in ordinary and GC-stress modes",
    { skip: !hostedLinux, timeout: 180000 },
    async () => {
        const { runAllocationDiagnostic } = await load("diagnostic.mjs");
        const { controlledEnvironment } = await load("run.mjs");
        const { profiles } = await load("protocol.mjs");
        mkdirSync("work", { recursive: true });
        // Retain actual native images and all subprocess receipts for hosted artifacts.
        const dir = mkdtempSync(resolve("work/regression-native-"));
        mkdirSync(join(dir, "home/tmp"), { recursive: true });
        const entry = join(dir, "hello.cjs");
        writeFileSync(entry, "console.log('allocation workload');");
        const result = await runAllocationDiagnostic({
            root: resolve("."),
            entry,
            cwd: dir,
            env: controlledEnvironment(
                join(dir, "cache"),
                join(dir, "home"),
                profiles.pr,
            ),
            directory: join(dir, "diagnostic"),
            timeoutSeconds: 120,
        });
        assert.equal(result.availability, "available", JSON.stringify(result));
        assert.equal(result.error, null);
        assert.equal(result.cleanupComplete, true);
        assert.deepEqual(result.validation.modes, ["ordinary", "gc-stress"]);
        const probes = result.samples.filter((s: any) =>
            ["probe-run", "probe-gc-run"].includes(s.id),
        );
        assert.equal(probes.length, 2);
        assert.ok(
            probes.every(
                (s: any) =>
                    s.status === 0 &&
                    s.stdout.trim() === "4" &&
                    s.cleanupComplete &&
                    !s.included,
            ),
        );
        assert.equal(result.stdout, "allocation workload\n");
        assert.ok(
            Number.isSafeInteger(result.allocations) && result.allocations > 0,
        );
        assert.equal(result.binaries.length, 3);
        assert.ok(
            result.binaries.every(
                (b: any) => b.diagnostic && b.sha256.length === 64,
            ),
        );
        assert.equal(result.gcPauses.availability, "unavailable");
    },
);

test(
    "hosted Linux compiles equivalent HTTP controls and keeps health polling separate",
    { skip: !hostedLinux, timeout: 180000 },
    async () => {
        const { prepareHttpWorkloads, measureHttp, httpProfiles } =
            await load("http.mjs");
        const { measureProcess, controlledEnvironment } = await load("run.mjs");
        const { profiles } = await load("protocol.mjs");
        mkdirSync("work", { recursive: true });
        const dir = mkdtempSync(resolve("work/regression-native-http-"));
        mkdirSync(join(dir, "home/tmp"), { recursive: true });
        const env = controlledEnvironment(
            join(dir, "cache"),
            join(dir, "home"),
            profiles.pr,
        );
        const responses = [];
        for (const workload of prepareHttpWorkloads(join(dir, "inputs"))) {
            const binary = join(dir, workload.id);
            const build = await measureProcess({
                command: [
                    process.execPath,
                    resolve("dist/cli.js"),
                    "build",
                    workload.entry,
                    "-o",
                    binary,
                    "--target",
                    "linux-x64",
                    ...workload.flags,
                ],
                cwd: resolve("."),
                env,
                directory: join(dir, workload.id + "-build"),
                timeoutSeconds: 60,
            });
            assert.equal(build.status, 0, JSON.stringify(build));
            assert.equal(build.cleanupComplete, true);
            const timed = await measureHttp({
                ...smoke,
                command: [binary],
                cwd: dir,
                env,
                directory: join(dir, workload.id + "-timed"),
                timeoutSeconds: 10,
            });
            assert.equal(timed.ok, true, JSON.stringify(timed));
            assert.equal(timed.health.availability, "not-measured");
            assert.equal(timed.warmup.included, false);
            assert.equal(timed.measured.included, true);
            assert.equal(timed.measured.p99.gating, false);
            responses.push(timed.firstInvocation.response);
            const health = await measureHttp({
                ...httpProfiles.pr,
                health: true,
                command: [binary],
                cwd: dir,
                env,
                directory: join(dir, workload.id + "-health"),
                timeoutSeconds: 20,
            });
            assert.equal(health.ok, true, JSON.stringify(health));
            assert.equal(health.measured.included, false);
            assert.equal(health.health.availability, "available");
        }
        assert.deepEqual(responses[0], responses[1]);
    },
);

async function until(check: () => boolean, ms = 4000) {
    const end = performance.now() + ms;
    while (!check()) {
        if (performance.now() > end)
            throw new Error("fixture readiness timeout");
        await sleep(10);
    }
}
function alive(pid: number) {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

for (const failure of ["startup", "timeout", "interruption"]) {
    test(
        `Linux subreaper verifies HTTP process-tree cleanup after ${failure}`,
        { skip: process.platform !== "linux" },
        async (t) => {
            const dir = scratch(t);
            const pids = join(dir, "pids.json");
            const server = join(dir, "tree.mjs");
            writeFileSync(
                server,
                `import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});c.unref();writeFileSync(${JSON.stringify(pids)},JSON.stringify([process.pid,c.pid]));setInterval(()=>{},1000);`,
            );
            const config = {
                ...smoke,
                startupTimeoutMs: failure === "startup" ? 300 : 20000,
                command: [process.execPath, server],
                cwd: dir,
                env: process.env,
                directory: join(dir, "attempt"),
                timeoutSeconds: failure === "timeout" ? 0.7 : 8,
            };
            const wrapper = join(dir, "wrapper.mjs"),
                configFile = join(dir, "config.json"),
                receipt = join(dir, "receipt.json");
            writeFileSync(configFile, JSON.stringify(config));
            writeFileSync(
                wrapper,
                `import {measureHttp} from ${JSON.stringify(pathToFileURL(resolve("bench/regression/http.mjs")).href)};import {readFileSync,writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(receipt)},JSON.stringify(await measureHttp(JSON.parse(readFileSync(${JSON.stringify(configFile)},'utf8')))));`,
            );
            const worker = spawn(process.execPath, [wrapper], {
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true,
            });
            t.after(() => {
                if (worker.exitCode === null) worker.kill("SIGKILL");
            });
            let stderr = "";
            worker.stderr.on("data", (x) => {
                stderr += x;
            });
            const closed = new Promise<void>((done, reject) => {
                worker.on("error", reject);
                worker.on("close", (code) =>
                    code === 0 ? done() : reject(new Error(stderr)),
                );
            });
            await until(() => existsSync(pids));
            const ids = JSON.parse(readFileSync(pids, "utf8"));
            t.after(() => {
                for (const pid of ids)
                    if (alive(pid)) process.kill(pid, "SIGKILL");
            });
            if (failure === "interruption") worker.kill("SIGTERM");
            await closed;
            const result = JSON.parse(readFileSync(receipt, "utf8"));
            assert.equal(result.ok, false);
            assert.equal(result.cleanupComplete, true, JSON.stringify(result));
            if (failure === "timeout") assert.equal(result.timedOut, true);
            if (failure === "interruption")
                assert.ok(result.interrupted.length > 0);
            for (const pid of ids)
                assert.equal(alive(pid), false, `leaked process ${pid}`);
        },
    );
}
