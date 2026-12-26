// Independent #740 protocol. Never changes the pinned release comparison plan.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { cpus, hostname, release, totalmem, version } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sizes = [10, 100, 256, 1000];
const scenarios = [
    "full",
    "cold",
    "runtime-warm",
    "unchanged",
    "leaf",
    "shared",
    "conditions",
];
const applicationStages = [
    "parsing",
    "resolution",
    "binding",
    "lowering",
    "optimization",
    "emitted-fragments",
];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const save = (path, value) =>
    writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

export function makePlan(options = {}) {
    const plan = {
        version: 1,
        sizes,
        scenarios,
        assumptions: ["default", "no-inline"],
        repetitions: 5,
        timeout: 300_000,
        ...options,
    };
    for (const [key, allowed] of [
        ["sizes", sizes],
        ["scenarios", scenarios],
        ["assumptions", ["default", "no-inline"]],
    ]) {
        if (
            !Array.isArray(plan[key]) ||
            !plan[key].length ||
            new Set(plan[key]).size !== plan[key].length ||
            plan[key].some((x) => !allowed.includes(x))
        )
            throw new Error("Invalid " + key);
    }
    if (
        !Number.isInteger(plan.repetitions) ||
        plan.repetitions < 1 ||
        plan.repetitions > 20
    )
        throw new Error("Invalid repetitions (1..20)");
    if (
        !Number.isInteger(plan.timeout) ||
        plan.timeout < 1 ||
        plan.timeout > 600_000
    )
        throw new Error("Invalid timeout (1..600000 ms)");
    return plan;
}

export function generateProject(directory, count) {
    if (!sizes.includes(count)) throw new Error("Unsupported module count");
    const root = resolve(directory);
    mkdirSync(root, { recursive: true });
    save(join(root, "package.json"), {
        name: "incremental-fixture",
        type: "module",
        exports: {
            "./selected": { alternate: "./leaf.mjs", default: "./shared.mjs" },
        },
    });
    editProject(root, "reset");
    const imports = [],
        calls = [];
    for (let i = 0; i < count - 3; i++) {
        // Entry reaches every consumer; consumer 0 reaches the sole leaf;
        // all consumers reach shared. Both conditions reach exactly count modules.
        writeFileSync(
            join(root, `consumer-${i}.mjs`),
            `import {value as shared} from './shared.mjs';\n` +
                (i === 0 ? `import {value as leaf} from './leaf.mjs';\n` : "") +
                `export function value(){return shared()+${i}${i === 0 ? "+leaf()" : ""};}\n`,
        );
        imports.push(`import {value as v${i}} from './consumer-${i}.mjs';`);
        calls.push(`v${i}()`);
    }
    writeFileSync(
        join(root, "entry.mjs"),
        imports.join("\n") +
            `\nimport {value as selected} from 'incremental-fixture/selected';\nconsole.log(${calls.join("+")}+selected());\n`,
    );
    return { root, entry: join(root, "entry.mjs"), modules: count };
}

export function editProject(root, scenario) {
    if (!["reset", "leaf", "shared"].includes(scenario))
        throw new Error("Unknown edit");
    if (scenario === "reset" || scenario === "leaf")
        writeFileSync(
            join(root, "leaf.mjs"),
            `export function value(){return ${scenario === "leaf" ? 11 : 7};}\n`,
        );
    if (scenario === "reset" || scenario === "shared")
        writeFileSync(
            join(root, "shared.mjs"),
            `export function value(){return ${scenario === "shared" ? 5 : 3};}\n`,
        );
}

export function snapshot(directory) {
    const files = [];
    function walk(root) {
        for (const entry of readdirSync(root, { withFileTypes: true }).sort(
            (a, b) => a.name.localeCompare(b.name, "en"),
        )) {
            const path = join(root, entry.name);
            if (entry.isSymbolicLink())
                throw new Error("Protocol requires materialized files");
            if (entry.isDirectory()) walk(path);
            else {
                const bytes = readFileSync(path);
                files.push({
                    path: relative(directory, path).replaceAll("\\", "/"),
                    bytes: bytes.length,
                    sha256: sha(bytes),
                });
            }
        }
    }
    walk(directory);
    return files;
}

export function environment(
    cache,
    assumptions,
    disabled,
    inherited = process.env,
) {
    const env = Object.fromEntries(
        Object.entries(inherited).filter(
            ([key]) =>
                !key.toUpperCase().startsWith("NONA_") &&
                !["NODE_OPTIONS", "NODE_PATH", "NODE_COMPILE_CACHE"].includes(
                    key.toUpperCase(),
                ),
        ),
    );
    return {
        ...env,
        NONA_CACHE_DIR: cache,
        NONA_CACHE: disabled ? "0" : "1",
        ...(assumptions === "no-inline" ? { NONA_NO_INLINE: "1" } : {}),
        SOURCE_DATE_EPOCH: "0",
        TZ: "UTC",
        LC_ALL: "C",
    };
}

// These controlled fixtures never spawn children. The bounded synchronous call
// reaps each compiler/native/oracle process before another process can start.
export function command(argv, env, directory, timeout) {
    mkdirSync(directory, { recursive: true });
    save(join(directory, "command.json"), {
        argv,
        cwd: process.cwd(),
        timeout,
        environment: Object.fromEntries(
            Object.entries(env).filter(([key]) =>
                /^(NONA_|NODE_|SOURCE_DATE_EPOCH|TZ|LC_ALL)/.test(key),
            ),
        ),
    });
    const start = performance.now();
    const result = spawnSync(argv[0], argv.slice(1), {
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 8 * 1024 * 1024,
    });
    const receipt = {
        elapsedMs: performance.now() - start,
        status: result.status,
        signal: result.signal,
        error: result.error?.message,
        timedOut: result.error?.code === "ETIMEDOUT",
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
    writeFileSync(join(directory, "stdout.txt"), receipt.stdout);
    writeFileSync(join(directory, "stderr.txt"), receipt.stderr);
    save(join(directory, "result.json"), receipt);
    return receipt;
}

function statistics(result) {
    const records = result.stderr
        .split(/\r?\n/)
        .filter((line) => line.startsWith('{"kind":"nona-cache-statistics"'));
    if (records.length !== 1)
        throw new Error("Expected exactly one cache statistics record");
    return JSON.parse(records[0]);
}

function validStatistics(stats) {
    return (
        !!stats &&
        !!stats.reasons &&
        [
            stats.hits,
            stats.misses,
            stats.bypasses,
            stats.bytesRead?.source,
            stats.bytesRead?.metadata,
            stats.bytesRead?.cache,
            ...Object.values(stats.reasons),
        ].every((x) => Number.isSafeInteger(x) && x >= 0)
    );
}

export function validateSample(sample) {
    const errors = [];
    if (!sample.imageEqual)
        errors.push(
            "Cached and deterministic uncached executable bytes differ",
        );
    if (
        sample.native?.status !== 0 ||
        sample.oracle?.status !== 0 ||
        sample.native?.stdout !== sample.oracle?.stdout ||
        sample.native?.stderr !== sample.oracle?.stderr
    )
        errors.push("Native output/status differs from successful Node oracle");
    const stages = sample.stats?.stages;
    if (sample.stats?.version !== 1 || !stages)
        return [...errors, "Missing cache statistics"];
    for (const stage of ["runtime-base", ...applicationStages]) {
        const stats = stages[stage];
        if (!validStatistics(stats)) {
            errors.push("Invalid statistics for " + stage);
            continue;
        }
        if (
            sample.scenario === "unchanged" &&
            (stats.hits === 0 || stats.misses !== 0 || stats.bypasses !== 0)
        )
            errors.push("Unchanged build did not fully reuse " + stage);
        if (
            ["full", "cold", "runtime-warm"].includes(sample.scenario) &&
            applicationStages.includes(stage) &&
            stats.hits !== 0
        )
            errors.push(
                "Unexpected application hit in " +
                    sample.scenario +
                    ": " +
                    stage,
            );
        if (
            sample.scenario === "full" &&
            (stats.hits !== 0 || stats.bytesRead.cache !== 0)
        )
            errors.push("Disabled cache was read: " + stage);
    }
    if (
        ["runtime-warm", "unchanged", "leaf", "shared", "conditions"].includes(
            sample.scenario,
        ) &&
        !(stages["runtime-base"]?.diskHits > 0)
    )
        errors.push("Expected disk runtime-base reuse");
    if (sample.scenario === "cold" && stages["runtime-base"]?.hits !== 0)
        errors.push("Cold cache unexpectedly reused runtime-base");
    return errors;
}

export function distribution(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = (p) =>
        sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
    return {
        count: sorted.length,
        min: sorted[0],
        p50: percentile(0.5),
        p90: percentile(0.9),
        p95: percentile(0.95),
        max: sorted.at(-1),
    };
}

export function summarize(samples, expected) {
    const groups = [];
    for (const sample of samples) {
        let group = groups.find(
            (g) =>
                g.modules === sample.modules &&
                g.assumptions === sample.assumptions &&
                g.scenario === sample.scenario,
        );
        if (!group)
            groups.push(
                (group = {
                    modules: sample.modules,
                    assumptions: sample.assumptions,
                    scenario: sample.scenario,
                    attempts: 0,
                    failures: 0,
                    values: [],
                    stages: {},
                    evidenceBytesRead: 0,
                }),
            );
        group.attempts++;
        if (sample.failures.length) group.failures++;
        else group.values.push(sample.elapsedMs);
        group.evidenceBytesRead += sample.stats?.evidenceBytesRead ?? 0;
        for (const [stage, stats] of Object.entries(
            sample.stats?.stages ?? {},
        )) {
            // Invalid records have already failed sample validation. Keep the
            // failure in the receipt without letting aggregation abort the run.
            if (!validStatistics(stats)) continue;
            const sum = (group.stages[stage] ??= {
                hits: 0,
                misses: 0,
                bypasses: 0,
                reasons: {},
                bytesRead: { source: 0, metadata: 0, cache: 0 },
            });
            for (const key of ["hits", "misses", "bypasses"])
                sum[key] += stats[key];
            for (const key of ["source", "metadata", "cache"])
                sum.bytesRead[key] += stats.bytesRead[key];
            for (const [key, value] of Object.entries(stats.reasons))
                sum.reasons[key] = (sum.reasons[key] ?? 0) + value;
        }
    }
    for (const group of groups) {
        group.timingMs = distribution(group.values);
        delete group.values;
    }
    const regressions = [];
    for (const group of groups) {
        const baseline = groups.find(
            (g) =>
                g.modules === group.modules &&
                g.assumptions === group.assumptions &&
                g.scenario === "full",
        );
        if (baseline?.timingMs.p50 > 0 && group.timingMs.count) {
            group.relativeToFull = group.timingMs.p50 / baseline.timingMs.p50;
            if (
                ["unchanged", "leaf", "shared", "conditions"].includes(
                    group.scenario,
                ) &&
                group.relativeToFull > 1.1
            )
                regressions.push({
                    modules: group.modules,
                    assumptions: group.assumptions,
                    scenario: group.scenario,
                    ratio: group.relativeToFull,
                });
        }
    }
    return {
        complete: samples.length === expected,
        ok:
            samples.length === expected &&
            samples.every((s) => !s.failures.length),
        expected,
        completed: samples.length,
        failed: samples.filter((s) => s.failures.length).length,
        groups,
        regressions,
    };
}

function report(summary) {
    return (
        "# Incremental compiler measurements\n\n" +
        `Completed ${summary.completed}/${summary.expected}; failed ${summary.failed}. Correctness acceptance: ${summary.ok ? "PASS" : "FAIL/incomplete"}.\n\n` +
        "Wall times include fresh Node startup and statistics; setup, oracle, byte comparison and filesystem accounting are excluded. OS filesystem caches are not flushed.\n\n" +
        "| Modules | Assumptions | Scenario | Valid/attempted | Min / p50 / p90 / p95 / max (ms) | p50/full |\n| --- | --- | --- | --- | --- | --- |\n" +
        summary.groups
            .map(
                (g) =>
                    `| ${g.modules} | ${g.assumptions} | ${g.scenario} | ${g.timingMs.count}/${g.attempts} | ${["min", "p50", "p90", "p95", "max"].map((k) => g.timingMs[k]?.toFixed(2) ?? "—").join(" / ")} | ${g.relativeToFull?.toFixed(3) ?? "—"} |`,
            )
            .join("\n") +
        `\n\nRegressions (>10% median slowdown versus uncached full rebuild, informational): ${JSON.stringify(summary.regressions)}. No statistical significance is implied.\n\n` +
        "Stage totals below include measured attempts with statistics, including failed validation; seed/reference statistics remain in the raw evidence. Diagnostic history bytes are separately aggregated in completion.json.\n\n" +
        "| Modules / assumptions / scenario | Stage | Hit / miss / bypass | Source / metadata / cache bytes read | Reasons |\n| --- | --- | --- | --- | --- |\n" +
        summary.groups
            .flatMap((g) =>
                Object.entries(g.stages).map(
                    ([stage, s]) =>
                        `| ${g.modules} / ${g.assumptions} / ${g.scenario} | ${stage} | ${s.hits} / ${s.misses} / ${s.bypasses} | ${s.bytesRead.source} / ${s.bytesRead.metadata} / ${s.bytesRead.cache} | ${JSON.stringify(s.reasons)} |`,
                ),
            )
            .join("\n") +
        "\n\nSee samples.json and each sample directory for failures, commands, executable bytes and process output.\n"
    );
}

function footprint(root) {
    if (!existsSync(root)) return 0;
    return readdirSync(root, { withFileTypes: true }).reduce(
        (sum, entry) =>
            sum +
            (entry.isDirectory()
                ? footprint(join(root, entry.name))
                : statSync(join(root, entry.name)).size),
        0,
    );
}

export async function runIncremental(output, options = {}) {
    const plan = makePlan(options);
    if (
        !["linux", "win32"].includes(process.platform) ||
        process.arch !== "x64"
    )
        throw new Error("Native oracle protocol requires Linux or Windows x64");
    const out = resolve(output);
    if (existsSync(out)) throw new Error("Use a fresh output directory");
    mkdirSync(out, { recursive: true });
    save(join(out, "plan.json"), plan);
    const samples = [];
    const expected =
        plan.sizes.length *
        plan.assumptions.length *
        plan.repetitions *
        plan.scenarios.length;
    function publish() {
        const summary = summarize(samples, expected);
        save(join(out, "samples.json"), samples);
        save(join(out, "completion.json"), summary);
        writeFileSync(join(out, "report.md"), report(summary));
        return summary;
    }
    publish();
    const compiler = resolve("dist/cli.js");
    const { compilerFingerprint } = await import(
        pathToFileURL(resolve("dist/src/cache.js")).href
    );
    const { nonaVersion } = await import(
        pathToFileURL(resolve("dist/src/version.js")).href
    );
    const git = (args) =>
        spawnSync("git", args, {
            encoding: "utf8",
            windowsHide: true,
        }).stdout?.trim();
    save(join(out, "identity.json"), {
        recordedAt: new Date().toISOString(),
        compiler: {
            version: nonaVersion,
            fingerprint: compilerFingerprint(),
            cli: compiler,
        },
        source: {
            commit: git(["rev-parse", "HEAD"]),
            status: git(["status", "--porcelain=v1"]),
            files: snapshot(resolve("src")),
        },
        tooling: snapshot(resolve("bench/compiler")).filter(
            (f) => f.path === "incremental.mjs",
        ),
        lock: sha(readFileSync("package-lock.json")),
        machine: {
            hostname: hostname(),
            platform: process.platform,
            arch: process.arch,
            release: release(),
            version: version(),
            cpus: cpus(),
            totalmem: totalmem(),
            node: process.version,
            execPath: process.execPath,
        },
        limitations:
            "Shared machine, filesystem caches not flushed; serial processes. No peak RSS or phase timing attribution. Compiler flags and effective NONA environment are retained for every process.",
    });
    const target = process.platform === "win32" ? "win32-x64" : "linux-x64";
    // Interleave assumptions and scenarios per repetition, reversing scenario
    // order on alternating repetitions to expose rather than hide timing drift.
    for (const modules of plan.sizes)
        for (let repetition = 0; repetition < plan.repetitions; repetition++)
            for (const assumptions of plan.assumptions)
                for (const scenario of repetition % 2
                    ? [...plan.scenarios].reverse()
                    : plan.scenarios) {
                    const id = `${modules}-${assumptions}-${repetition}-${scenario}`;
                    const dir = join(out, id);
                    mkdirSync(dir);
                    const sample = {
                        id,
                        modules,
                        repetition,
                        assumptions,
                        scenario,
                        target,
                        failures: [],
                    };
                    save(join(dir, "started.json"), sample);
                    try {
                        const fixture = generateProject(
                            join(dir, "project"),
                            modules,
                        );
                        const cache = join(dir, "cache");
                        const env = environment(
                            cache,
                            assumptions,
                            scenario === "full",
                        );
                        const flags = ["--target", target, "--cache-stats"];
                        const build = (
                            name,
                            image,
                            buildEnv,
                            conditions = [],
                        ) => {
                            const result = command(
                                [
                                    process.execPath,
                                    compiler,
                                    "build",
                                    fixture.entry,
                                    "-o",
                                    image,
                                    ...flags,
                                    ...conditions.flatMap((c) => [
                                        "--conditions",
                                        c,
                                    ]),
                                ],
                                buildEnv,
                                join(dir, name),
                                plan.timeout,
                            );
                            if (result.status !== 0 || result.error)
                                throw new Error(
                                    `${name} failed: ${result.error ?? result.stderr}`,
                                );
                            return { ...result, stats: statistics(result) };
                        };
                        const image = join(
                            dir,
                            process.platform === "win32"
                                ? "sample.exe"
                                : "sample",
                        );
                        if (!["full", "cold"].includes(scenario)) {
                            sample.setup = build("seed", image, env);
                            if (scenario === "runtime-warm")
                                rmSync(join(cache, "stages-v1"), {
                                    recursive: true,
                                    force: true,
                                });
                        }
                        if (["leaf", "shared"].includes(scenario))
                            editProject(fixture.root, scenario);
                        const conditions =
                            scenario === "conditions" ? ["alternate"] : [];
                        const files = snapshot(fixture.root);
                        save(join(dir, "input-files.json"), files);
                        sample.inputBytes = {
                            source: files
                                .filter((f) => f.path.endsWith(".mjs"))
                                .reduce((sum, f) => sum + f.bytes, 0),
                            metadata: files
                                .filter((f) => !f.path.endsWith(".mjs"))
                                .reduce((sum, f) => sum + f.bytes, 0),
                        };
                        sample.cacheBytesBefore = footprint(cache);
                        const measured = build(
                            "measured",
                            image,
                            env,
                            conditions,
                        );
                        sample.elapsedMs = measured.elapsedMs;
                        sample.stats = measured.stats;
                        sample.cacheBytesAfter = footprint(cache);
                        // The uncached/ directory holds command receipts on every host.
                        const reference = join(
                            dir,
                            process.platform === "win32"
                                ? "uncached-image.exe"
                                : "uncached-image",
                        );
                        sample.reference = build(
                            "uncached",
                            reference,
                            environment(cache, assumptions, true),
                            conditions,
                        );
                        const bytes = readFileSync(image),
                            clean = readFileSync(reference);
                        sample.imageEqual = bytes.equals(clean);
                        sample.images = {
                            cachedSha256: sha(bytes),
                            uncachedSha256: sha(clean),
                            bytes: bytes.length,
                        };
                        sample.native = command(
                            [image],
                            env,
                            join(dir, "native"),
                            plan.timeout,
                        );
                        sample.oracle = command(
                            [
                                process.execPath,
                                ...conditions.flatMap((c) => [
                                    "--conditions",
                                    c,
                                ]),
                                fixture.entry,
                            ],
                            env,
                            join(dir, "oracle"),
                            plan.timeout,
                        );
                        sample.failures.push(...validateSample(sample));
                    } catch (error) {
                        sample.failures.push(String(error));
                    }
                    samples.push(sample);
                    save(join(dir, "sample.json"), sample);
                    publish();
                    console.log(
                        `${id}: ${sample.failures.length ? "FAIL " + sample.failures.join("; ") : sample.elapsedMs.toFixed(2) + " ms"}`,
                    );
                    // Keep raw stage statistics, input snapshots and both executable
                    // images; remove disposable caches so 1,000-module runs stay bounded.
                    rmSync(join(dir, "cache"), {
                        recursive: true,
                        force: true,
                    });
                }
    return publish();
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const args = process.argv.slice(2);
    let out = "work/incremental-benchmark",
        options = {};
    while (args.length) {
        const flag = args.shift(),
            value = args.shift();
        if (value === undefined) throw new Error("Missing value for " + flag);
        if (flag === "--out") out = value;
        else if (flag === "--sizes")
            options.sizes = value.split(",").map(Number);
        else if (flag === "--scenarios") options.scenarios = value.split(",");
        else if (flag === "--assumptions")
            options.assumptions = value.split(",");
        else if (flag === "--repetitions") options.repetitions = Number(value);
        else if (flag === "--timeout") options.timeout = Number(value);
        else throw new Error("Unknown option " + flag);
    }
    const result = await runIncremental(out, options);
    if (!result.ok) process.exitCode = 1;
}
