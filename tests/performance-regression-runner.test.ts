import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const load = (name: string) =>
    import(pathToFileURL(resolve("bench/regression", name)).href);
function scratch(t: any) {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/regression-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function extensionAdapters(calls: any[]) {
    return {
        measureHttp: async (c: any) => {
            calls.push(c);
            return {
                ok: true,
                cleanupComplete: true,
                firstInvocation: { wallMs: 9000, included: false },
                warmup: c.firstOnly
                    ? null
                    : { throughput: 9000, included: false },
                measured: c.firstOnly
                    ? null
                    : {
                          throughput: 100,
                          p50Ms: 1,
                          p95Ms: 2,
                          p99: { ms: 3, gating: false },
                      },
            };
        },
        runAllocationDiagnostic: async (c: any) => {
            calls.push(c);
            return {
                availability: "unavailable",
                reason: "Historical fixture has no diagnostic adapter",
                allocations: null,
                error: null,
                included: false,
                diagnostic: true,
                cleanupComplete: true,
            };
        },
    };
}

test("paired plans alternate globally, retain warmups, and separate compilation, RSS and first invocation", async () => {
    const { measurementPlan, profiles } = await load("protocol.mjs");
    const plan = [...measurementPlan(["hello", "log-scan"], profiles.pr)];
    for (let i = 0; i < plan.length; i += 2) {
        const pair = plan.slice(i, i + 2);
        assert.equal(pair[0].pair, i / 2);
        assert.deepEqual(
            pair.map((x: any) => x.revision),
            (i / 2) % 2 ? ["candidate", "base"] : ["base", "candidate"],
        );
        assert.deepEqual(
            pair.map((x: any) => x.position),
            [0, 1],
        );
    }
    assert.ok(
        plan.some(
            (x: any) =>
                x.kind === "compile-node" && x.cache === "disabled" && x.warmup,
        ),
    );
    assert.ok(
        plan.some(
            (x: any) => x.kind === "compile-node" && x.cache === "retained",
        ),
    );
    assert.ok(plan.some((x: any) => x.capturesFirstInvocation));
    assert.ok(
        plan.some(
            (x: any) => x.kind === "fresh-process" && x.warmup && !x.included,
        ),
    );
    assert.ok(plan.some((x: any) => x.kind === "rss"));
    assert.ok(plan.some((x: any) => x.kind === "in-process"));
    assert.equal(
        plan.some((x: any) => x.kind === "compile-native"),
        false,
    );
    assert.ok(
        [...measurementPlan(["hello"], profiles.full)].some(
            (x: any) => x.kind === "compile-native",
        ),
    );
    assert.throws(() => [...measurementPlan([], profiles.pr)], /workload/);
    for (const key of ["runs", "builds", "repeatedRuns", "rssRuns"])
        assert.throws(
            () => [
                ...measurementPlan(["hello"], { ...profiles.pr, [key]: 10000 }),
            ],
            /bound/,
        );
    for (const [kind, count] of [
        ["compile-node", 1],
        ["compile-node-rss", 1],
        ["fresh-process", 3],
        ["in-process", 1],
        ["rss", 1],
    ] as const)
        assert.equal(
            plan.filter(
                (event: any) =>
                    event.workload === "hello" &&
                    event.kind === kind &&
                    event.cache === "disabled" &&
                    event.revision === "base" &&
                    event.included,
            ).length,
            count,
            `lightweight PR profile: ${kind}`,
        );
});

test("summary excludes warmups, partial pairs and unavailable RSS without inventing improvements", async () => {
    const { summarizeSamples } = await load("protocol.mjs");
    const sample = (revision: string, wallMs: number, extra = {}) => ({
        workload: "hello",
        kind: "fresh-process",
        cache: "disabled",
        pair: 1,
        revision,
        included: true,
        ok: true,
        wallMs,
        ...extra,
    });
    const result = summarizeSamples([
        sample("base", 10),
        sample("candidate", 11),
        sample("base", 9000, { pair: 2, warmup: true, included: false }),
        sample("candidate", 9000, { pair: 2, warmup: true, included: false }),
        sample("base", 8000, { pair: 3 }),
        sample("candidate", 0, { pair: 3, ok: false }),
    ]);
    const group = result.groups[0];
    assert.equal(group.base.wallMs.n, 1);
    assert.equal(group.base.wallMs.median, 10);
    assert.equal(group.candidate.wallMs.median, 11);
    assert.equal(group.base.peakRssBytes, null);
    assert.equal(group.confidence, "not-assessed");
    assert.equal(group.verdict, "inconclusive");
    assert.equal(result.complete, false);
    assert.equal(summarizeSamples([]).complete, false);
    assert.equal(summarizeSamples([sample("base", 10)]).complete, false);
});

test("workloads preserve original capture bytes, pin Acorn, and check the monomorphic control independently", async (t) => {
    const {
        prepareWorkloads,
        controlSource,
        controlExpected,
        pinnedAcornSha256,
    } = await load("workloads.mjs");
    const { measureProcess } = await load("run.mjs");
    const dir = scratch(t);
    const input = join(dir, "control.cjs");
    writeFileSync(input, controlSource(20));
    const result = await measureProcess({
        command: [process.execPath, input],
        cwd: dir,
        env: process.env,
        directory: join(dir, "attempt"),
        timeoutSeconds: 3,
    });
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).check, controlExpected(20));
    assert.equal(pinnedAcornSha256.length, 64);
    assert.throws(
        () =>
            prepareWorkloads(join(dir, "inputs"), {
                profile: "pr",
                acorn: join(dir, "missing"),
            }),
        /Acorn|ENOENT/,
    );
    writeFileSync(join(dir, "bad-acorn.mjs"), "export const parse=()=>{};");
    assert.throws(
        () =>
            prepareWorkloads(join(dir, "inputs2"), {
                profile: "pr",
                acorn: join(dir, "bad-acorn.mjs"),
            }),
        /Acorn.*hash/,
    );
    assert.ok(
        readFileSync(resolve("bench/real/log-scan.js"), "utf8").includes(
            "while ((m = re.exec(log)) !== null)",
        ),
    );
});

test("bounded process receipts retain full output, spawn errors and timeouts; RSS is explicitly unavailable off Linux", async (t) => {
    const { measureProcess, measureRss } = await load("run.mjs");
    const dir = scratch(t);
    const run = (id: string, command: string[], timeoutSeconds = 3) =>
        measureProcess({
            command,
            cwd: dir,
            env: process.env,
            directory: join(dir, id),
            timeoutSeconds,
        });
    const large = await run("large", [
        process.execPath,
        "-e",
        "process.stdout.write('o'.repeat(12000));process.stderr.write('e'.repeat(12000));process.exitCode=7",
    ]);
    assert.equal(large.stdout.length, 12000);
    assert.equal(large.stderr.length, 12000);
    assert.equal(large.status, 7);
    assert.ok(large.wallMs > 0);
    assert.equal(
        readFileSync(join(dir, "large/stderr.txt"), "utf8"),
        large.stderr,
    );
    const missing = await run("spawn", [join(dir, "no-such-command")]);
    assert.match(missing.error, /ENOENT/);
    assert.equal(missing.cleanupComplete, true);
    const timeout = await run(
        "timeout",
        [process.execPath, "-e", "setInterval(()=>{},1000)"],
        0.1,
    );
    assert.equal(timeout.timedOut, true);
    assert.equal(typeof timeout.cleanupComplete, "boolean");
    // Windows sandbox may deny taskkill; that is retained as a cleanup failure,
    // never silently promoted to success after killing just the direct child.
    if (process.platform !== "win32")
        assert.equal(timeout.cleanupComplete, true);
    await assert.rejects(
        () => run("large", [process.execPath, "-e", ""]),
        /EEXIST|fresh/,
    );
    if (process.platform !== "linux") {
        const rss = await measureRss({
            command: ["must-not-spawn"],
            directory: join(dir, "rss"),
            cwd: dir,
            env: {},
            timeoutSeconds: 1,
        });
        assert.equal(rss.peakRssBytes, null);
        assert.equal(rss.availability, "unavailable");
    }
});

test("paired runner isolates caches, checks inputs and records failures without aborting the other revision", async (t) => {
    const { runSuite } = await load("run.mjs");
    const dir = scratch(t);
    const invocations: any[] = [];
    const dependencies = {
        ...extensionAdapters(invocations),
        provenance: (root: string) => ({
            root,
            sha: root.endsWith("base") ? "a".repeat(40) : "b".repeat(40),
            sourceHashes: {},
            toolHashes: {},
        }),
        prepareWorkloads: (input: string) => {
            mkdirSync(input);
            const entry = join(input, "hello.cjs");
            writeFileSync(entry, 'console.log("hello");');
            return [
                {
                    id: "hello",
                    entry,
                    repeatedEntry: entry,
                    inputHashes: { "hello.cjs": "same" },
                    expected: "hello\n",
                    phases: [],
                },
            ];
        },
        measure: async (config: any) => {
            invocations.push(config);
            const candidate = config.env.NONA_CACHE_DIR.includes("candidate");
            const compile = config.command.includes("build");
            if (compile)
                writeFileSync(
                    config.command[config.command.indexOf("-o") + 1],
                    "fake native image",
                );
            return {
                status: candidate && config.kind === "fresh-process" ? 7 : 0,
                stdout: compile ? "" : "hello\n",
                stderr: "",
                wallMs: 10,
                cleanupComplete: true,
                timedOut: false,
                error: null,
            };
        },
        measureRss: async () => ({
            availability: "unavailable",
            peakRssBytes: null,
            cleanupComplete: true,
        }),
    };
    const config = {
        base: join(dir, "base"),
        candidate: join(dir, "candidate"),
        out: join(dir, "out"),
        profile: "pr",
    };
    const result = await runSuite(config, dependencies);
    assert.equal(result.complete, false);
    assert.ok(result.failures.length > 0);
    const samples = readFileSync(join(config.out, "samples.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
    assert.ok(
        samples.some(
            (s: any) =>
                s.revision === "base" && s.kind === "fresh-process" && s.ok,
        ),
    );
    assert.ok(samples.some((s: any) => s.revision === "candidate" && !s.ok));
    const builds = invocations.filter((x) => x.command?.includes("build"));
    assert.ok(builds.some((x) => x.env.NONA_CACHE === "0"));
    assert.ok(builds.some((x) => x.env.NONA_CACHE === "1"));
    assert.ok(builds.every((x) => x.env.NONA_CACHE_DIR.includes(x.revision)));
    assert.equal(
        new Set(
            builds
                .filter(
                    (x) => x.revision === "base" && x.kind === "compile-node",
                )
                .map((x) => x.env.NONA_CACHE_DIR),
        ).size,
        2,
    );
    const environment = JSON.parse(
        readFileSync(join(config.out, "environment.json"), "utf8"),
    );
    assert.equal(environment.schemaVersion, 1);
    assert.equal(environment.revisions.base.sha, "a".repeat(40));
    assert.ok(environment.driver.sha);
    assert.ok(environment.protocol.osCaches.includes("uncontrolled"));
    await assert.rejects(() => runSuite(config, dependencies), /fresh|EEXIST/);
    await assert.rejects(
        () =>
            runSuite(
                { ...config, out: join(dir, "empty") },
                { ...dependencies, prepareWorkloads: () => [] },
            ),
        /workload/,
    );
    const mismatch = {
        ...dependencies,
        prepareWorkloads: (input: string) =>
            dependencies.prepareWorkloads(input),
        verifyInputs: () => {
            throw new Error("mismatched inputs");
        },
    };
    const before = invocations.length;
    await assert.rejects(
        () => runSuite({ ...config, out: join(dir, "mismatch") }, mismatch),
        /mismatched inputs/,
    );
    assert.equal(invocations.length, before);
});

test("unchanged log source and generated repeated control validate in small Node processes", async (t) => {
    const { workloadSources, repeatedSource, verifyInputs, hash } =
        await load("workloads.mjs");
    const { profiles } = await load("protocol.mjs");
    const { measureProcess, controlledEnvironment } = await load("run.mjs");
    const dir = scratch(t);
    const definitions = workloadSources("pr");
    const log = definitions.find((w: any) => w.id === "log-scan");
    assert.deepEqual(
        log.bytes,
        readFileSync(resolve("bench/real/log-scan.js")),
    );
    assert.equal(log.sensitive, "execLoop");
    assert.equal(log.control, "replaceAll");
    const workloads = definitions.map((w: any) => {
        const file = join(dir, w.id + ".cjs");
        writeFileSync(file, w.body);
        return { id: w.id, inputHashes: { [file]: hash(readFileSync(file)) } };
    });
    verifyInputs(workloads);
    assert.throws(() => verifyInputs(workloads.slice(1)), /Missing/);
    writeFileSync(join(dir, "log-scan.cjs"), log.body + "\n// changed");
    assert.throws(() => verifyInputs(workloads), /Mismatched inputs/);
    const mono = definitions.find((w: any) => w.id === "monomorphic");
    const input = join(dir, "repeated.cjs");
    writeFileSync(input, repeatedSource(mono.body, "", profiles.pr));
    const result = await measureProcess({
        command: [process.execPath, input],
        cwd: dir,
        directory: join(dir, "repeated-result"),
        env: controlledEnvironment(join(dir, "cache"), dir, profiles.pr),
        timeoutSeconds: 3,
    });
    const metrics = JSON.parse(result.stdout);
    assert.equal(metrics.check, mono.expectedCheck);
    assert.equal(metrics.iterations.length, 4);
    assert.deepEqual(
        metrics.iterations.map((i: any) => i.warmup),
        [true, false, false, false],
    );
    assert.ok(
        metrics.iterations.every(
            (i: any) => i.result.check === mono.expectedCheck,
        ),
    );
    const sanitized = controlledEnvironment("cache", "home", profiles.pr, {
        PATH: "bin",
        NODE_OPTIONS: "--jitless",
        NONA_NO_INLINE: "1",
        NONA_SELFHOST_TRACE: "bad",
        SECRET: "hidden",
    });
    assert.equal(sanitized.NODE_OPTIONS, undefined);
    assert.equal(sanitized.NONA_NO_INLINE, undefined);
    assert.equal(sanitized.NONA_SELFHOST_TRACE, undefined);
    assert.equal(sanitized.SECRET, undefined);
});

function fakeSuite(t: any) {
    const dir = scratch(t);
    const calls: any[] = [];
    const config = {
        base: join(dir, "base"),
        candidate: join(dir, "candidate"),
        out: join(dir, "out"),
        profile: "pr",
    };
    const dependencies: any = {
        ...extensionAdapters(calls),
        provenance: (root: string) => ({
            root,
            sha: root.endsWith("base") ? "a".repeat(40) : "b".repeat(40),
            sourceHashes: {},
            toolHashes: {},
        }),
        prepareWorkloads: (input: string) => {
            mkdirSync(input);
            const entry = join(input, "hello.cjs");
            writeFileSync(entry, "fixture");
            return [
                {
                    id: "hello",
                    entry,
                    repeatedEntry: entry,
                    inputHashes: { fixture: "hash" },
                    expectedCheck: 7,
                    phases: ["execute"],
                },
            ];
        },
        measure: async (c: any) => {
            calls.push(c);
            const compile = c.command.includes("build");
            const bootstrap = c.command.some((s: string) =>
                s.endsWith("bootstrap-selfhost.mjs"),
            );
            if (compile)
                writeFileSync(
                    c.command[c.command.indexOf("-o") + 1],
                    "native image",
                );
            if (bootstrap) {
                mkdirSync(resolve(c.command[3], ".."), { recursive: true });
                writeFileSync(c.command[3], "native CLI");
            }
            const repeated =
                c.kind === "in-process" ||
                c.command[0].includes("build-repeated");
            const full = config.profile === "full";
            return {
                status: 0,
                cleanupComplete: true,
                wallMs: 10,
                stdout:
                    compile || bootstrap
                        ? ""
                        : JSON.stringify({
                              check: 7,
                              execute: 2,
                              ...(repeated
                                  ? {
                                        iterations: Array.from(
                                            { length: full ? 11 : 4 },
                                            (_, index) => ({
                                                index,
                                                warmup: index < (full ? 2 : 1),
                                                wallMs:
                                                    index < (full ? 2 : 1)
                                                        ? 9000
                                                        : 3,
                                                result: {
                                                    check: 7,
                                                    execute: 2,
                                                },
                                            }),
                                        ),
                                    }
                                  : {}),
                          }),
                stderr: "",
            };
        },
        measureRss: async () => ({
            availability: "unavailable",
            peakRssBytes: null,
            cleanupComplete: true,
        }),
    };
    return { config, dependencies, calls };
}

test("complete reporting retains unavailable telemetry and excludes internal warmups", async (t) => {
    const { runSuite } = await load("run.mjs");
    const { config, dependencies, calls } = fakeSuite(t);
    const result = await runSuite(config, dependencies);
    assert.equal(result.complete, true);
    assert.equal(result.recordedSamples, result.expectedSamples);
    assert.equal(result.failures.length, 0);
    const repeated = result.groups.find((g: any) => g.kind === "in-process");
    assert.equal(repeated.base.repeatedMs.n, 3);
    assert.equal(repeated.base.repeatedMs.median, 3);
    assert.equal(repeated.base.wallMs, null);
    assert.equal(repeated.base.repeatedPhases.execute.median, 2);
    const samples = readFileSync(join(config.out, "samples.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
    assert.ok(
        samples.some(
            (s: any) =>
                s.kind === "first-invocation" &&
                !s.included &&
                s.parentPair !== undefined,
        ),
    );
    const builds = calls.filter(
        (c) => c.kind === "compile-node" && c.cache === "disabled",
    );
    assert.deepEqual(
        builds.map((c) => c.revision),
        ["base", "candidate", "candidate", "base"],
    );
    const rss = result.groups.find((g: any) => g.kind === "rss");
    assert.equal(rss.base.peakRssBytes, null);
    assert.equal(rss.verdict, "inconclusive");
    const planned = samples.filter((s: any) => Number.isInteger(s.pair));
    for (let i = 0; i < planned.length; i += 2) {
        assert.equal(planned[i].pair, i / 2);
        assert.deepEqual(
            planned.slice(i, i + 2).map((s: any) => s.revision),
            (i / 2) % 2 ? ["candidate", "base"] : ["base", "candidate"],
        );
    }
    const http = result.groups.filter((g: any) => g.kind === "http-timing");
    assert.equal(http.length, 2);
    for (const group of http) {
        assert.equal(group.base.throughput.n, 3);
        assert.equal(group.base.throughput.median, 100);
        assert.equal(group.candidate.p99Ms.median, 3);
        assert.deepEqual(group.observationalMetrics, ["p99Ms"]);
        assert.equal(group.verdict, "inconclusive");
    }
    assert.equal(
        result.groups.some((g: any) =>
            ["http-first", "http-health", "allocations", "gc-pauses"].includes(
                g.kind,
            ),
        ),
        false,
    );
    const first = calls.filter((c) => c.kind === "http-first");
    assert.equal(first.length, 4);
    assert.ok(first.every((c) => c.firstOnly && !c.included));
    assert.ok(
        calls
            .filter((c) => c.kind === "http-health")
            .every((c) => c.health && c.diagnostic && !c.included),
    );
    assert.equal(
        samples.filter(
            (s: any) =>
                s.kind === "allocations" &&
                s.availability === "unavailable" &&
                s.allocations === null,
        ).length,
        2,
    );
    assert.equal(
        samples.filter(
            (s: any) =>
                s.kind === "gc-pauses" && s.availability === "unavailable",
        ).length,
        2,
    );
});

test("fresh-process and RSS use the validated disabled-cache image after retained builds", async (t) => {
    const { runSuite } = await load("run.mjs");
    const { config, dependencies, calls } = fakeSuite(t);
    const measure = dependencies.measure;
    dependencies.measure = async (c: any) => {
        const result = await measure(c);
        if (c.kind === "compile-node")
            writeFileSync(
                c.command[c.command.indexOf("-o") + 1],
                `${c.revision}/${c.cache}`,
            );
        return result;
    };
    const rss = dependencies.measureRss;
    dependencies.measureRss = async (c: any) => {
        calls.push(c);
        return rss(c);
    };
    const report = await runSuite(config, dependencies);
    assert.equal(report.complete, true);
    for (const revision of ["base", "candidate"]) {
        const attempts = calls.filter((c) => c.revision === revision);
        assert.ok(
            attempts.some(
                (c) => c.kind === "first-invocation" && c.cache === "retained",
            ),
        );
        for (const kind of ["fresh-process", "rss"]) {
            const runs = attempts.filter((c) => c.kind === kind);
            assert.ok(runs.length);
            for (const run of runs)
                assert.equal(
                    readFileSync(run.command[0], "utf8"),
                    `${revision}/disabled`,
                );
        }
    }
});

test("rejected supervisors and missing cleanup receipts stop the suite immediately", async (t) => {
    const { runSuite } = await load("run.mjs");
    for (const [adapter, kind] of [
        ["measure", "first-invocation"],
        ["measure", "fresh-process"],
        ["measureRss", "compile-node-rss"],
        ["measureHttp", "http-first"],
        ["runAllocationDiagnostic", "allocations"],
    ] as const) {
        const { config, dependencies, calls } = fakeSuite(t);
        const original = dependencies[adapter];
        dependencies[adapter] = async (c: any) => {
            if (c.kind !== kind) return original(c);
            calls.push(c);
            if (kind === "fresh-process") return { status: 0 };
            throw new Error("supervisor disappeared");
        };
        const report = await runSuite(config, dependencies);
        assert.equal(report.complete, false, kind);
        assert.equal(calls.at(-1).kind, kind);
        assert.equal(calls.filter((c) => c.kind === kind).length, 1);
        const raw = readFileSync(join(config.out, "samples.jsonl"), "utf8")
            .trim()
            .split("\n")
            .map((s) => JSON.parse(s));
        const receipt = raw.find((s) => s.kind === kind);
        assert.equal(receipt.cleanupComplete, false, kind);
        assert.equal(receipt.ok, false, kind);
        if (kind !== "fresh-process")
            assert.match(receipt.error, /supervisor disappeared/);
    }
});

test("extension failures retain raw evidence and cleanup stops subsequent work", async (t) => {
    const { runSuite } = await load("run.mjs");
    for (const failure of [
        "http-build",
        "http-request",
        "http-cleanup",
        "allocation-build",
        "allocation-cleanup",
        "unavailable-with-error",
    ]) {
        const { config, dependencies, calls } = fakeSuite(t);
        if (failure === "http-build") {
            const original = dependencies.measure;
            dependencies.measure = async (c: any) => {
                const r = await original(c);
                return c.kind === "http-build"
                    ? { ...r, status: 7, stderr: "raw HTTP compiler error" }
                    : r;
            };
        } else if (failure.startsWith("http-")) {
            const original = dependencies.measureHttp;
            dependencies.measureHttp = async (c: any) => ({
                ...(await original(c)),
                ok: false,
                error: { code: "ECONNRESET", message: "raw request error" },
                cleanupComplete: failure !== "http-cleanup",
            });
        } else
            dependencies.runAllocationDiagnostic = async (c: any) => {
                calls.push(c);
                return {
                    availability:
                        failure === "unavailable-with-error"
                            ? "unavailable"
                            : "failed",
                    error: "raw diagnostic error",
                    allocations: null,
                    diagnostic: true,
                    included: false,
                    cleanupComplete: failure !== "allocation-cleanup",
                };
            };
        const result = await runSuite(config, dependencies);
        assert.equal(result.complete, false, failure);
        assert.ok(result.failures.length > 0, failure);
        const raw = readFileSync(join(config.out, "samples.jsonl"), "utf8");
        assert.match(
            raw,
            failure === "http-build"
                ? /raw HTTP compiler error/
                : failure.startsWith("http-")
                  ? /raw request error/
                  : /raw diagnostic error/,
        );
        if (failure.endsWith("cleanup"))
            assert.equal(
                calls.at(-1).kind,
                failure === "http-cleanup" ? "http-first" : "allocations",
            );
    }
});

test("available allocation diagnostics complete without entering timing groups", async (t) => {
    const { runSuite } = await load("run.mjs");
    const { config, dependencies, calls } = fakeSuite(t);
    dependencies.runAllocationDiagnostic = async (c: any) => {
        calls.push(c);
        return {
            availability: "available",
            allocations: 42,
            wallMs: 99999,
            stdout: JSON.stringify({ check: 7, execute: 2 }),
            cleanupComplete: true,
            included: false,
            diagnostic: true,
        };
    };
    const result = await runSuite(config, dependencies);
    assert.equal(result.complete, true);
    assert.equal(
        result.groups.some((g: any) => g.kind === "allocations"),
        false,
    );
    const samples = readFileSync(join(config.out, "samples.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
    const diagnostics = samples.filter((s: any) => s.kind === "allocations");
    assert.equal(diagnostics.length, 2);
    assert.ok(
        diagnostics.every(
            (s: any) =>
                s.ok && s.allocations === 42 && s.diagnostic && !s.included,
        ),
    );
});

test("full profile bootstraps both exact native CLIs and measures native compilation independently", async (t) => {
    const { runSuite } = await load("run.mjs");
    const { config, dependencies, calls } = fakeSuite(t);
    config.profile = "full";
    const result = await runSuite(config, dependencies);
    assert.equal(result.complete, true);
    const boots = calls.filter((c) => c.kind === "bootstrap");
    assert.equal(boots.length, 2);
    assert.ok(
        boots.every(
            (c) => c.command.includes("--cli") && c.env.NONA_CACHE === "0",
        ),
    );
    const native = calls.filter((c) => c.kind === "compile-native");
    assert.ok(native.length > 0);
    assert.ok(
        native.every(
            (c) =>
                c.command[0].endsWith("nona") &&
                c.command[0] !== process.execPath,
        ),
    );
    assert.ok(result.groups.some((g: any) => g.kind === "compile-native"));
    assert.equal(
        calls.some((c) => c.command?.[0] === "npm"),
        false,
    );
});

test("full profile completes the HTTP tail after 90 minutes", async (t) => {
    const { runSuite } = await load("run.mjs");
    const { config, dependencies } = fakeSuite(t);
    config.profile = "full";
    let timedByteAttempts = 0;
    dependencies.now = () => (timedByteAttempts < 6 ? 0 : 90 * 60 * 1000);
    const measureHttp = dependencies.measureHttp;
    dependencies.measureHttp = async (attempt: any) => {
        if (attempt.kind === "http-timing" && attempt.workload === "http-bytes")
            timedByteAttempts++;
        return measureHttp(attempt);
    };
    const result = await runSuite(config, dependencies);
    assert.deepEqual(result.failures, []);
    assert.equal(result.complete, true);
    assert.equal(timedByteAttempts, 18);
});

test("checksum, cleanup and provenance failures cannot become successful comparisons", async (t) => {
    const { runSuite } = await load("run.mjs");
    for (const failure of ["checksum", "cleanup", "provenance"]) {
        const { config, dependencies, calls } = fakeSuite(t);
        const original = dependencies.measure;
        if (failure === "provenance") {
            const originalProvenance = dependencies.provenance;
            dependencies.provenance = (root: string) => ({
                ...originalProvenance(root),
                toolHashes: calls.length ? { changed: "yes" } : {},
            });
        } else
            dependencies.measure = async (c: any) => {
                const result = await original(c);
                if (c.kind === "fresh-process") {
                    if (failure === "checksum")
                        result.stdout = JSON.stringify({
                            check: 8,
                            execute: 2,
                        });
                    else result.cleanupComplete = false;
                }
                return result;
            };
        const result = await runSuite(config, dependencies);
        assert.equal(result.complete, false);
        assert.ok(result.failures.length > 0);
        if (failure === "cleanup")
            assert.equal(calls.at(-1).kind, "fresh-process");
    }
});

test("invalid CLI options and local substantial runs are refused before execution", async (t) => {
    const { parseOptions, runSuite } = await load("run.mjs");
    assert.throws(
        () => parseOptions(["--profile", "pr", "--profile", "full"]),
        /Usage/,
    );
    assert.throws(() => parseOptions(["--missing", "x"]), /Usage/);
    assert.throws(() => parseOptions(["--base"]), /Usage/);
    const { config } = fakeSuite(t);
    await assert.rejects(
        () => runSuite({ ...config, profile: "unknown" }),
        /profile/,
    );
    await assert.rejects(
        () => runSuite({ ...config, candidate: config.base }),
        /Separate/,
    );
    if (process.env.RUNNER_ENVIRONMENT !== "github-hosted")
        await assert.rejects(() => runSuite(config), /hosted/);
});

test("profile exhaustion and errored RSS receipts preserve incomplete evidence", async (t) => {
    const { runSuite } = await load("run.mjs");
    const budget = fakeSuite(t);
    budget.dependencies.now = () => (budget.calls.length ? 1e9 : 0);
    const expired = await runSuite(budget.config, budget.dependencies);
    assert.equal(expired.complete, false);
    assert.equal(budget.calls.length, 1);
    assert.ok(
        expired.failures.some((f: any) => String(f.error).includes("budget")),
    );
    const rss = fakeSuite(t);
    rss.dependencies.measureRss = async () => ({
        availability: "unavailable",
        status: 7,
        error: "rss command failed",
        cleanupComplete: true,
    });
    const failed = await runSuite(rss.config, rss.dependencies);
    assert.equal(failed.complete, false);
    assert.ok(failed.failures.length > 0);
});

test(
    "Linux high-resolution timings use verified subreaper cleanup without wrapper wall/RSS metrics",
    { skip: process.platform !== "linux" },
    async (t) => {
        const { measureProcess } = await load("run.mjs");
        const dir = scratch(t);
        const result = await measureProcess({
            command: [process.execPath, "-e", "console.log('checked')"],
            cwd: dir,
            env: process.env,
            directory: join(dir, "supervised"),
            timeoutSeconds: 3,
        });
        assert.equal(result.stdout, "checked\n");
        assert.equal(result.status, 0);
        assert.equal(result.cleanupComplete, true);
        assert.equal(result.timingSupervisor.cleanupComplete, true);
        assert.ok(result.wallMs > 0);
        assert.equal(result.peakRssBytes, null);
        assert.ok(
            result.timingSupervisor.elapsedSeconds > result.wallMs / 1000,
        );
    },
);
