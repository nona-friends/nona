import assert from "node:assert/strict";
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";

const runner = () =>
    import(pathToFileURL(resolve("scripts/npm-compat.mjs")).href);
const fixture = resolve("tests/fixtures/npm-compat");
const packages: Record<string, { version: string; integrity?: string }> =
    JSON.parse(
        readFileSync(join(fixture, "package-lock.json"), "utf8"),
    ).packages;
const versions = Object.fromEntries(
    Object.entries(packages)
        .filter(([path]) => path)
        .map(([path, pin]) => [path, pin.version]),
);

function scratch(t: TestContext) {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/npm-compat-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test("npm compatibility probes cover both tiers with exact, locked inputs", async () => {
    const { probes } = await runner();
    const entries = readdirSync(join(fixture, "probes"))
        .filter((name) => name !== "bridge.cjs")
        .map((name) => name.replace(/\.[cm]js$/, ""));
    assert.deepEqual(entries.sort(), [...probes].sort());
    const { dependencies } = JSON.parse(
        readFileSync(join(fixture, "package.json"), "utf8"),
    );
    for (const [name, spec] of Object.entries(dependencies)) {
        const version = versions["node_modules/" + name];
        assert.equal(version, name === "nona-dual" ? "1.0.0" : spec);
        assert.match(version!, /^\d+\.\d+\.\d+$/);
    }
    for (const [path, pin] of Object.entries(packages))
        if (path && path !== "node_modules/nona-dual")
            assert.match(pin.integrity ?? "", /^sha512-/, path);
    assert.equal(versions["node_modules/is-number"], "7.0.0");
    assert.equal(
        versions["node_modules/is-odd/node_modules/is-number"],
        "6.0.0",
    );
});

test("missing and different installed packages fail before compilation", async (t) => {
    const { verifyVersions } = await runner();
    const dir = scratch(t);
    copyFileSync(join(fixture, "package.json"), join(dir, "package.json"));
    assert.throws(() => verifyVersions(dir), /ENOENT/);
    const path = Object.keys(versions)[0]!;
    mkdirSync(join(dir, path), { recursive: true });
    writeFileSync(
        join(dir, path, "package.json"),
        JSON.stringify({
            name: path.slice("node_modules/".length),
            version: "0.0.0",
        }),
    );
    assert.throws(() => verifyVersions(dir), /expected .+, found 0\.0\.0/);
});

test("compatibility builds and stages reject reachable ancestor dependencies", async (t) => {
    const { verifyIsolation } = await runner();
    const dir = scratch(t);
    const stage = join(dir, "stage");
    mkdirSync(stage);
    assert.equal(versions["node_modules/typescript"], undefined);
    const require = createRequire(join(stage, "probe.cjs"));
    assert.ok(require.resolve("typescript"));
    assert.throws(
        () => require(join(fixture, "probes/bridge.cjs")),
        /Undeclared TypeScript peer resolved/,
    );
    assert.throws(() => verifyIsolation(dir), /inside compiler checkout/);
    mkdirSync(join(dir, "node_modules"));
    assert.throws(
        () => verifyIsolation(stage),
        /Unexpected ancestor dependency directory/,
    );
});

test("staging rejects the installation and undeclared data and restricts PATH to the image directory", async (t) => {
    const { stageEnvironment } = await runner();
    const dir = scratch(t);
    const project = join(dir, "project");
    const stage = join(dir, "stage");
    mkdirSync(stage);
    mkdirSync(project);
    const app = join(stage, "app");
    writeFileSync(app, "");
    assert.throws(
        () => stageEnvironment(app, project),
        /installation still present/,
    );
    rmSync(project, { recursive: true });
    const env = stageEnvironment(app, project);
    assert.equal(env.PATH, stage);
    assert.equal(env.NODE_PATH, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    mkdirSync(join(stage, "node_modules"));
    assert.throws(() => stageEnvironment(app, project), /node_modules/);
});

test("image verification rejects other architectures and formats", async () => {
    const { verifyImage } = await runner();
    const elf = Buffer.alloc(64);
    elf.write("7f454c460201", "hex");
    elf.writeUInt16LE(62, 18);
    verifyImage(elf, "linux-x64");
    assert.throws(() => verifyImage(elf, "win32-x64"), /MZ/);
    elf.writeUInt16LE(183, 18);
    assert.throws(() => verifyImage(elf, "linux-x64"), /x86-64/);
    const pe = Buffer.alloc(128);
    pe.write("MZ");
    pe.writeUInt32LE(64, 0x3c);
    pe.write("PE", 64);
    pe.writeUInt16LE(0x8664, 68);
    pe.writeUInt16LE(0x20b, 88);
    verifyImage(pe, "win32-x64");
    pe.writeUInt16LE(0xaa64, 68);
    assert.throws(() => verifyImage(pe, "win32-x64"), /AMD64/);
});

const ok = { status: 0, stdout: "value\n", stderr: "", durationMs: 1 };
test("oracle comparison rejects mismatches, timeouts and empty successes", async () => {
    const { compare } = await runner();
    assert.equal(compare(ok, ok), undefined);
    for (const key of ["stdout", "stderr", "status"])
        assert.match(
            compare(ok, { ...ok, [key]: key === "status" ? 1 : "different" }),
            /mismatch/,
        );
    assert.match(compare(ok, { ...ok, failure: "ETIMEDOUT" }), /ETIMEDOUT/);
    const empty = { ...ok, stdout: "" };
    assert.match(compare(empty, empty), /nonempty/);
});

test("only the specific Fastify runtime failure satisfies the known limitation", async () => {
    const { outcome, passed } = await runner();
    const stderr =
        "EvalError: Nona compiles ahead of time: eval and Function need source text known at compile time\n";
    const failure = "exit 1: " + stderr.trim();
    const row = {
        name: "fastify",
        oracle: ok,
        compile: ok,
        imageBytes: 1024,
        match: false,
        outcome: "unsupported",
        failure: "run: " + failure,
        run: {
            status: 1,
            stdout: "",
            stderr,
            failure,
        },
    };
    for (const target of ["win32-x64", "linux-x64"]) {
        const report = {
            schemaVersion: 1,
            target,
            node: "26.9.0",
            install: ok,
            versions,
            rows: [row],
        };
        assert.equal(outcome(row, target), "unsupported");
        assert.equal(passed(report, [row.name]), true);
        const fixed = {
            ...row,
            outcome: "passed",
            run: ok,
            match: true,
            failure: undefined,
        };
        assert.equal(outcome(fixed, target), "passed");
        for (const changed of [
            fixed,
            {
                ...row,
                run: {
                    ...row.run,
                    stderr: "Error: Cannot find module 'node:diagnostics_channel'\n",
                },
            },
            { ...row, run: { ...row.run, failure: "ETIMEDOUT" } },
            { ...row, run: { ...row.run, stderr: "another failure" } },
            { ...row, run: { ...row.run, stdout: "unexpected output" } },
            { ...row, oracle: { ...ok, failure: "ETIMEDOUT" } },
            { ...row, oracle: { ...ok, stdout: "" } },
            { ...row, compile: { ...ok, status: 1 } },
            { ...row, imageBytes: null },
        ])
            assert.equal(
                passed({ ...report, rows: [changed] }, [row.name]),
                false,
            );
    }
});

test("a successful subset cannot stand in for a complete compatibility report", async () => {
    const { passed } = await runner();
    const selected = ["minimist"];
    const row = {
        name: "minimist",
        oracle: ok,
        compile: ok,
        run: ok,
        match: true,
        outcome: "passed",
        imageBytes: 1024,
    };
    const report = {
        schemaVersion: 1,
        target: "linux-x64",
        node: "26.9.0",
        install: ok,
        versions,
        rows: [row],
    };
    assert.equal(passed(report, selected), true);
    assert.equal(passed(report), false);
    for (const change of [
        { rows: [] },
        { rows: [row, row] },
        { versions: {} },
        { node: "26.0.0" },
        { install: null },
        { target: undefined },
        { schemaVersion: 2 },
        { failure: "cleanup failed" },
    ])
        assert.equal(passed({ ...report, ...change }, selected), false);
    for (const change of [
        { name: "zod" },
        { oracle: null },
        { compile: null },
        { run: null },
        { run: { ...ok, stdout: "different" } },
        { imageBytes: null },
        { match: null },
    ])
        assert.equal(
            passed({ ...report, rows: [{ ...row, ...change }] }, selected),
            false,
        );
});

test("versioned reports retain failed setup, expected rows and missing evidence", async (t) => {
    const { runCompatibility, writeReports, probes } = await runner();
    const dir = scratch(t);
    const setup = process.env.NONA_NPM_COMPAT_SETUP;
    process.env.NONA_NPM_COMPAT_SETUP = "failure";
    let report;
    try {
        report = runCompatibility();
    } finally {
        if (setup === undefined) delete process.env.NONA_NPM_COMPAT_SETUP;
        else process.env.NONA_NPM_COMPAT_SETUP = setup;
    }
    assert.equal(report.accepted, false);
    assert.equal(report.rows.length, probes.length);
    assert.match(report.failure, /CI prerequisite failed/);
    report.rows.pop();
    writeReports(report, dir);
    const machine = JSON.parse(
        readFileSync(join(dir, "report-v1.json"), "utf8"),
    );
    const human = readFileSync(join(dir, "report-v1.md"), "utf8");
    assert.equal(machine.schemaVersion, 1);
    assert.equal(machine.accepted, false);
    assert.match(human, /Result: \*\*fail\*\*/);
    assert.match(human, /CI prerequisite failed/);
    assert.match(
        human,
        /node_modules\/is-odd\/node_modules\/is-number@6\.0\.0/,
    );
    assert.match(human, /find-my-way 9\.10\.2/);
    assert.match(human, /\| rxjs \|.*\| missing \|/);
});
