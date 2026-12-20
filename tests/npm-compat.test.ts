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

test("only the measured Fastify failure is classified as unsupported", async () => {
    const { outcome } = await runner();
    const row = {
        name: "fastify",
        run: {
            status: 1,
            stderr: "Error: Cannot find module 'node:diagnostics_channel'\nRequire stack:\n",
        },
    };
    assert.equal(outcome(row, "win32-x64"), "unsupported");
    assert.equal(outcome(row, "linux-x64"), "failed");
    assert.equal(
        outcome({ ...row, run: ok, match: true }, "win32-x64"),
        "passed",
    );
    row.run.stderr = "another failure";
    assert.equal(outcome(row, "win32-x64"), "failed");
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
