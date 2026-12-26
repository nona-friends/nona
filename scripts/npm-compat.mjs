// After npm run build: node scripts/npm-compat.mjs [probe ...] > report.json
// Both tiers run by default. NONA_NPM_COMPAT_REPORT_DIR writes JSON and Markdown.
// An unexpected outcome remains in the report and sets exit 1.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { release, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), "..");
const fixture = join(root, "tests/fixtures/npm-compat");
const oracleVersion = "26.9.0";
const targets = ["linux-x64", "win32-x64"];
const core = [
    "lodash",
    "lodash-es",
    "dayjs",
    "semver",
    "minimist",
    "eventemitter3",
    "zod",
    "transitive",
    "conditions",
];
export const probes = [
    ...core,
    "uuid",
    "vue-reactivity",
    "vue",
    "axios",
    "express",
    "fastify",
    "rxjs",
];

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const pins = json(join(fixture, "package-lock.json")).packages;
const schemaVersion = 1;
const fastifyFailure =
    "EvalError: Nona compiles ahead of time: eval and Function need source text known at compile time";
const packagePaths = {
    "vue-reactivity": ["node_modules/@vue/reactivity"],
    conditions: ["node_modules/nona-dual"],
    transitive: [
        "node_modules/is-odd",
        "node_modules/is-number",
        "node_modules/is-odd/node_modules/is-number",
    ],
};

function expectedPackages(name) {
    return Object.fromEntries(
        (packagePaths[name] ?? ["node_modules/" + name]).map((path) => [
            path,
            pins[path].version,
        ]),
    );
}

function expectation(name) {
    return name === "fastify" &&
        pins["node_modules/fastify"].version === "5.8.3" &&
        pins["node_modules/find-my-way"].version === "9.10.2"
        ? {
              outcome: "unsupported",
              reason: "Fastify 5.8.3 uses find-my-way 9.10.2 to generate route matchers with new Function",
          }
        : { outcome: "passed" };
}

const remove = (path) =>
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });

// Both Node and the compiler walk up from the importer. An empty PATH or
// NODE_PATH alone cannot prevent an optional peer leaking in from the checkout.
export function verifyIsolation(directory) {
    const checkout = realpathSync(root);
    for (let dir = realpathSync(directory); ; dir = dirname(dir)) {
        assert(
            relative(checkout, dir) !== "",
            "Compatibility directory inside compiler checkout",
        );
        const modules = join(dir, "node_modules");
        assert(
            !existsSync(modules),
            "Unexpected ancestor dependency directory: " + modules,
        );
        if (dir === dirname(dir)) return;
    }
}

// Key by install path, since name alone would lose nested versions.
export function verifyVersions(project) {
    const { dependencies } = json(join(project, "package.json"));
    assert.deepEqual(pins[""].dependencies, dependencies);
    const versions = {};
    for (const [path, pin] of Object.entries(pins)) {
        if (!path) continue;
        const dir = join(project, path);
        assert(!lstatSync(dir).isSymbolicLink(), "Unexpected link: " + path);
        const { name, version } = json(join(dir, "package.json"));
        assert.equal(name, path.split("node_modules/").at(-1), path);
        assert.ok(
            version && version === pin.version,
            path + ": expected " + pin.version + ", found " + version,
        );
        versions[path] = version;
    }
    for (const [name, spec] of Object.entries(dependencies)) {
        const version =
            spec === "file:dual"
                ? json(join(project, "dual/package.json")).version
                : spec;
        assert.equal(versions["node_modules/" + name], version, name);
    }
    return versions;
}

export function verifyImage(image, target) {
    if (target === "linux-x64") {
        // ELF64, little endian, EM_X86_64.
        assert.equal(
            image.subarray(0, 6).toString("hex"),
            "7f454c460201",
            "expected ELF64",
        );
        assert.equal(image.readUInt16LE(18), 62, "expected ELF x86-64");
    } else {
        assert.equal(target, "win32-x64");
        assert.equal(image.readUInt16LE(0), 0x5a4d, "expected MZ");
        const pe = image.readUInt32LE(0x3c);
        assert.equal(image.readUInt32LE(pe), 0x4550, "expected PE signature");
        assert.equal(image.readUInt16LE(pe + 4), 0x8664, "expected AMD64");
        assert.equal(image.readUInt16LE(pe + 24), 0x20b, "expected PE32+");
    }
}

function command(file, args, cwd, env, timeout) {
    const start = performance.now();
    const result = spawnSync(file, args, {
        cwd,
        env,
        timeout,
        killSignal: "SIGKILL",
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
    });
    const { status, signal, stdout, stderr, error } = result;
    const durationMs = performance.now() - start;
    return {
        status,
        stdout,
        stderr,
        durationMs,
        failure:
            error?.message ??
            (signal
                ? "signal " + signal
                : status !== 0
                  ? "exit " + status + ": " + (stderr || stdout || "").trim()
                  : undefined),
    };
}

export function compare(oracle, native) {
    if (oracle.failure || native.failure || native.status !== oracle.status)
        return oracle.failure || native.failure || "exit status mismatch";
    if (oracle.status !== 0 || !oracle.stdout?.trim())
        return "expected a successful, nonempty oracle";
    for (const stream of ["stdout", "stderr"]) {
        if (
            typeof oracle[stream] !== "string" ||
            native[stream] !== oracle[stream]
        )
            return stream + " mismatch";
    }
}

export function stageEnvironment(executable, project) {
    assert(!existsSync(project), "installation still present");
    const cwd = dirname(executable);
    // No probe declares runtime data. Reject sidecars and links before launch.
    assert.deepEqual(
        readdirSync(cwd).map((name) => join(cwd, name)),
        [executable],
    );
    assert(lstatSync(executable).isFile(), "expected a regular file");
    const env = { PATH: cwd, TZ: "UTC", NODE_ENV: "production" };
    if (process.platform === "win32") env.SystemRoot = process.env.SystemRoot;
    return env;
}

function install(project, env) {
    mkdirSync(project);
    for (const file of ["package.json", "package-lock.json", ".npmrc"])
        copyFileSync(join(fixture, file), join(project, file));
    for (const dir of ["dual", "probes"])
        cpSync(join(fixture, dir), join(project, dir), { recursive: true });
    const npm = join(
        dirname(process.execPath),
        process.platform === "win32"
            ? "node_modules/npm/bin/npm-cli.js"
            : "../lib/node_modules/npm/bin/npm-cli.js",
    );
    return command(
        process.execPath,
        [
            npm,
            "ci",
            "--ignore-scripts",
            "--no-bin-links",
            "--install-links",
            "--no-audit",
            "--no-fund",
            "--maxsockets=1",
        ],
        project,
        env,
        180_000,
    );
}

function build(row, project, env, executable, target) {
    const extension = ["lodash-es", "conditions"].includes(row.name)
        ? ".mjs"
        : ".cjs";
    const entry = "probes/" + row.name + extension;
    row.oracle = command(
        process.execPath,
        ["--no-global-search-paths", entry],
        project,
        env,
        30_000,
    );
    if (row.oracle.failure) throw new Error("oracle: " + row.oracle.failure);
    row.compile = command(
        process.execPath,
        [
            join(root, "dist/cli.js"),
            "build",
            entry,
            "--target",
            target,
            "-o",
            executable,
        ],
        project,
        env,
        180_000,
    );
    if (row.compile.failure) throw new Error("compile: " + row.compile.failure);
    const image = readFileSync(executable);
    row.imageBytes = image.length;
    verifyImage(image, target);
}

// Only classify the observed failure. Keep new failures and fixes visible.
export function outcome(row, target) {
    if (row.match === true) return "passed";
    if (
        targets.includes(target) &&
        row.name === "fastify" &&
        row.match === false &&
        row.run?.status === 1 &&
        row.run.stdout === "" &&
        row.run.stderr === fastifyFailure + "\n" &&
        row.run.failure === "exit 1: " + row.run.stderr.trim() &&
        row.failure === "run: " + row.run.failure
    )
        return "unsupported";
    return "failed";
}

export function runCompatibility(names = probes) {
    assert(
        names.length && new Set(names).size === names.length,
        "empty or duplicate selection",
    );
    for (const name of names)
        assert(probes.includes(name), "Unknown probe: " + name);
    const target = process.platform + "-" + process.arch;
    const rows = names.map((name) => ({
        name,
        tier: core.includes(name) ? 1 : 2,
        packages: expectedPackages(name),
        expected: expectation(name),
        oracle: null,
        compile: null,
        imageBytes: null,
        run: null,
        match: null,
    }));
    const report = {
        schemaVersion,
        target,
        node: process.versions.node,
        compilerVersion: json(join(root, "package.json")).version,
        sourceCommit: process.env.GITHUB_SHA ?? null,
        fixtureLockSha256: createHash("sha256")
            .update(readFileSync(join(fixture, "package-lock.json")))
            .digest("hex"),
        runner: {
            environment: process.env.RUNNER_ENVIRONMENT ?? "local",
            image: process.env.ImageOS ?? null,
            imageVersion: process.env.ImageVersion ?? null,
            osRelease: release(),
        },
        cache: "disabled",
        rows,
    };
    let temp;
    const env = {
        ...process.env,
        NODE_OPTIONS: "",
        NODE_PATH: "",
        NONA_CACHE: "0",
        NODE_ENV: "production",
        TZ: "UTC",
    };
    try {
        assert(
            !process.env.NONA_NPM_COMPAT_SETUP ||
                process.env.NONA_NPM_COMPAT_SETUP === "success",
            "CI prerequisite failed: " + process.env.NONA_NPM_COMPAT_SETUP,
        );
        assert.equal(
            report.node,
            oracleVersion,
            "Run with Node " + oracleVersion,
        );
        assert(targets.includes(target), "Unsupported host: " + target);
        if (process.env.NONA_NPM_COMPAT_TARGET) {
            assert.equal(target, process.env.NONA_NPM_COMPAT_TARGET);
            assert.equal(report.runner.environment, "github-hosted");
        }
        const work = process.env.RUNNER_TEMP || tmpdir();
        verifyIsolation(work);
        temp = mkdtempSync(join(work, "npm-compat-"));
        const project = join(temp, "project");
        const output = (row) =>
            join(temp, row.name, target === "win32-x64" ? "app.exe" : "app");
        report.install = install(project, env);
        if (report.install.failure) throw new Error(report.install.failure);
        verifyIsolation(temp);
        report.versions = verifyVersions(project);
        for (const row of rows) {
            try {
                build(row, project, env, output(row), target);
            } catch (error) {
                row.failure = error.message;
            }
        }
        // Destroy the whole build input before starting even the first native process.
        remove(project);
        for (const row of rows) {
            if (row.failure) continue;
            const executable = output(row);
            try {
                const nativeEnv = stageEnvironment(executable, project);
                verifyIsolation(dirname(executable));
                row.run = command(
                    executable,
                    [],
                    dirname(executable),
                    nativeEnv,
                    30_000,
                );
                row.failure = row.run.failure
                    ? "run: " + row.run.failure
                    : compare(row.oracle, row.run);
                row.match = !row.failure;
            } catch (error) {
                row.failure = "run: " + error.message;
            }
        }
    } catch (error) {
        report.failure = error.message;
        for (const row of rows) row.failure ??= "setup: " + error.message;
    } finally {
        if (temp) {
            try {
                remove(temp);
            } catch (error) {
                report.failure ??= "cleanup: " + error.message;
            }
        }
    }
    for (const row of rows) row.outcome = outcome(row, target);
    report.accepted = passed(report, names);
    return report;
}

export function passed(report, names = probes) {
    return (
        report.schemaVersion === schemaVersion &&
        !report.failure &&
        targets.includes(report.target) &&
        report.node === oracleVersion &&
        report.install?.status === 0 &&
        !report.install.failure &&
        Object.entries(pins).every(
            ([path, pin]) => !path || report.versions?.[path] === pin.version,
        ) &&
        names.length > 0 &&
        new Set(names).size === names.length &&
        Array.isArray(report.rows) &&
        report.rows.length === names.length &&
        names.every((name, index) => {
            const row = report.rows[index];
            return (
                probes.includes(name) &&
                row?.name === name &&
                row.compile?.status === 0 &&
                !row.compile.failure &&
                Number.isFinite(row.compile.durationMs) &&
                row.compile.durationMs > 0 &&
                Number.isSafeInteger(row.imageBytes) &&
                row.imageBytes > 0 &&
                row.oracle &&
                !compare(row.oracle, row.oracle) &&
                row.outcome === expectation(name).outcome &&
                row.outcome === outcome(row, report.target) &&
                (row.outcome === "unsupported" ||
                    (!row.failure && row.run && !compare(row.oracle, row.run)))
            );
        })
    );
}

export function markdownReport(report, names = probes) {
    const cell = (value) =>
        String(value ?? "—")
            .replace(/\|/g, "\\|")
            .replace(/\r?\n/g, "<br>");
    const status = (result) =>
        result
            ? result.failure
                ? `failed (exit ${result.status ?? "unavailable"})`
                : `exit ${result.status}`
            : "not run";
    const lines = [
        "# npm compatibility report v" + report.schemaVersion,
        "",
        `Target **${report.target}** · Node **${report.node}** · Nona **${report.compilerVersion}**`,
        `Source commit: ${report.sourceCommit ?? "local checkout"}`,
        `Fixture lock SHA-256: ${report.fixtureLockSha256}`,
        `Runner: ${report.runner.environment}, ${report.runner.image ?? report.runner.osRelease} ${report.runner.imageVersion ?? ""}`,
        `Compiler cache: ${report.cache}. Result: **${passed(report, names) ? "pass" : "fail"}**.`,
        "",
        `Fixture install: ${status(report.install)}. ${cell(report.failure ?? report.install?.failure ?? "")}`,
        "",
        "| Probe | Pinned packages | Tier | Oracle | Compile | Native | Cold compile (ms) | Image (bytes) | Expected | Actual | Reason |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ];
    for (const name of names) {
        const row = report.rows?.find((row) => row.name === name);
        const expected = expectation(name);
        lines.push(
            "| " +
                [
                    name,
                    Object.entries(expectedPackages(name))
                        .map(([path, version]) => path + "@" + version)
                        .join("; "),
                    row?.tier,
                    status(row?.oracle),
                    status(row?.compile),
                    status(row?.run),
                    row?.compile?.durationMs?.toFixed(1),
                    row?.imageBytes,
                    expected.outcome,
                    row?.outcome ?? "missing",
                    [expected.reason, row?.failure].filter(Boolean).join("; "),
                ]
                    .map(cell)
                    .join(" | ") +
                " |",
        );
    }
    lines.push(
        "",
        "The JSON report contains all installed versions by path, raw process outputs and timings.",
        "",
    );
    return lines.join("\n");
}

export function writeReports(report, directory, names = probes) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "report-v1.json"),
        JSON.stringify(
            { ...report, accepted: passed(report, names) },
            null,
            2,
        ) + "\n",
    );
    writeFileSync(
        join(directory, "report-v1.md"),
        markdownReport(report, names),
    );
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
    const names = process.argv.length > 2 ? process.argv.slice(2) : probes;
    const report = runCompatibility(names);
    if (process.env.NONA_NPM_COMPAT_REPORT_DIR)
        writeReports(report, process.env.NONA_NPM_COMPAT_REPORT_DIR, names);
    console.log(JSON.stringify(report, null, 2));
    if (!passed(report, names)) process.exitCode = 1;
}
