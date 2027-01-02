// Original MIT-licensed sources, generated without npm/network dependencies.
import { createHash } from "node:crypto";
import {
    existsSync,
    copyFileSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    lstatSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

// Exact coordinator-supplied bytes from #672, not a regenerated npm lock.
export const pgFixtureProvenance = {
    sourceRevision: "1565680f4c628ab54c974e06fe559683f721234f",
    sourcePath: "tests/fixtures/postgres",
    sourcePR: "https://github.com/40oleg/nona/pull/672",
    dependencies: { pg: "8.16.3", "pg-copy-streams": "7.0.0" },
    files: {
        "package.json":
            "6a6fbe309763dec7b1ae43f72e306619fa16a2bfa36c74a16003fd97c05614d0",
        "package-lock.json":
            "7bc22fc0db8ad18a793eb9a2e2216dbf0f01215a0888f557ce7270c74b34694f",
        "load.cjs":
            "86085a8b5d295dc783f4996f207c92d0a0af0ba14283d128d3859be89ab3a0c2",
    },
};

export function verifyPgFixture(directory) {
    for (const [name, expected] of Object.entries(pgFixtureProvenance.files)) {
        const actual = createHash("sha256")
            .update(readFileSync(join(directory, name)))
            .digest("hex");
        if (actual !== expected)
            throw new Error("Pinned pg fixture bytes changed: " + name);
    }
}

export function copyPgFixture(directory) {
    if (existsSync(directory))
        throw new Error("pg fixture needs a fresh directory");
    const source = join(
        dirname(fileURLToPath(import.meta.url)),
        "fixtures/pg-load",
    );
    verifyPgFixture(source);
    mkdirSync(directory, { recursive: true });
    for (const name of Object.keys(pgFixtureProvenance.files))
        copyFileSync(join(source, name), join(directory, name));
    verifyPgFixture(directory);
}

export function hashTree(directory) {
    if (lstatSync(directory).isSymbolicLink())
        throw new Error(
            "Input root must be a materialized snapshot: " + directory,
        );
    const files = [];
    function walk(dir) {
        for (const name of readdirSync(dir).sort()) {
            const path = join(dir, name);
            const stat = lstatSync(path);
            if (stat.isSymbolicLink())
                throw new Error(
                    "Input symlinks need an explicit materialized snapshot: " +
                        path,
                );
            if (stat.isDirectory()) walk(path);
            else if (stat.isFile())
                files.push({
                    // A backslash in a POSIX filename is not a directory boundary.
                    path: relative(directory, path).replaceAll(sep, "/"),
                    bytes: stat.size,
                    sha256: createHash("sha256")
                        .update(readFileSync(path))
                        .digest("hex"),
                });
        }
    }
    walk(directory);
    return {
        sha256: createHash("sha256")
            .update(JSON.stringify(files))
            .digest("hex"),
        files,
    };
}

function writeSources(directory, sources) {
    if (existsSync(directory))
        throw new Error(
            "Fixture directory already exists; use a new empty path",
        );
    for (const [path, text] of sources) {
        const file = join(directory, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
    }
}

function commonJsFixture(size) {
    if (!Number.isInteger(size) || size < 1 || size > 1024)
        throw new Error("Invalid graph size (1..1024)");
    const sources = new Map();
    const put = (path, text) => sources.set(path, text);
    put("package.json", '{"private":true,"type":"commonjs"}\n');
    put("shared.json", '{"value":7}\n');
    put(
        "cycle-a.cjs",
        'exports.value=1;const b=require("./cycle-b.cjs");exports.value+=b.value;\n',
    );
    put(
        "cycle-b.cjs",
        'const a=require("./cycle-a.cjs");exports.value=a.value+1;\n',
    );
    let entry = "let sum=0;\n";
    for (let i = 0; i < size; i++) {
        const pkg = `node_modules/graph-${i}`;
        put(
            pkg + "/package.json",
            JSON.stringify({
                name: `graph-${i}`,
                version: "1.0.0",
                type: "commonjs",
                exports: {
                    ".": { require: "./index.js", default: "./index.js" },
                    "./value": "./value.js",
                },
            }) + "\n",
        );
        put(pkg + "/value.js", `module.exports=${i + 1};\n`);
        // Shared bare/subpath imports, JSON, optional misses and a package ring.
        // The ring is only read from exported functions, after initialization.
        put(
            pkg + "/index.js",
            `const shared=require("../../shared.json");\nconst value=require("graph-${i}/value");\nconst next=require("graph-${(i + 1) % size}/value");\ntry{require("./optional-missing")}catch(e){}\nexports.value=function(){return value+shared.value};\nexports.next=function(){return next};\n`,
        );
        entry += `sum+=require("graph-${i}").value();\n`;
    }
    entry += `sum+=require("./cycle-a.cjs").value;console.log("graph ${size} "+sum);\n`;
    put("main.cjs", entry);
    return {
        sources,
        entry: "main.cjs",
        expectedStdout: `graph ${size} ${(size * (size + 1)) / 2 + size * 7 + 3}\n`,
    };
}

export function generateFixture(directory, size = 8) {
    const fixture = commonJsFixture(size);
    directory = resolve(directory);
    writeSources(directory, fixture.sources);
    const inventory = hashTree(directory);
    return {
        ...inventory,
        packages: size,
        entry: join(directory, fixture.entry),
        sourceBytes: inventory.files.reduce((n, f) => n + f.bytes, 0),
        expectedStdout: fixture.expectedStdout,
    };
}

// ES module cycles access live bindings only after initialization. Both package
// branches import the same JSON module and shared dependency.
function esmFixture() {
    const sources = new Map();
    const put = (name, text) => sources.set(name, text + "\n");
    put("package.json", '{"private":true,"type":"module"}');
    put("shared.mjs", "export const shared={value:7};");
    put("data.json", '{"value":5}');
    put(
        "a.mjs",
        'import {b} from "./b.mjs";export const a=1;export function cycle(){return a+b()}',
    );
    put("b.mjs", 'import {a} from "./a.mjs";export function b(){return a+1}');
    put(
        "node_modules/esm-graph/package.json",
        '{"name":"esm-graph","version":"1.0.0","type":"module","exports":{".":{"import":"./index.js","default":"./index.js"},"./value":"./value.js"}}',
    );
    put(
        "node_modules/esm-graph/index.js",
        'import {shared} from "../../shared.mjs";import data from "../../data.json" with {type:"json"};export {shared};export const value=shared.value+data.value;',
    );
    put(
        "node_modules/esm-graph/value.js",
        'export {shared} from "../../shared.mjs";',
    );
    put(
        "main.mjs",
        'import {value,shared} from "esm-graph";import {shared as other} from "esm-graph/value";import {cycle} from "./a.mjs";console.log("esm "+(value+cycle())+" "+(shared===other));',
    );
    return {
        sources,
        entry: "main.mjs",
        expectedStdout: "esm 15 true\n",
    };
}

export function generateEsmFixture(directory) {
    const fixture = esmFixture();
    directory = resolve(directory);
    writeSources(directory, fixture.sources);
    return {
        ...hashTree(directory),
        entry: join(directory, fixture.entry),
        expectedStdout: fixture.expectedStdout,
    };
}

// Derive both preparation and verification from the pinned sources and graph
// generators. The prepared directory and its manifest are both under test.
function workloadDefinitions(directory) {
    const pinned = join(
        dirname(fileURLToPath(import.meta.url)),
        "fixtures/current",
    );
    const provenance = JSON.parse(
        readFileSync(join(pinned, "provenance.json"), "utf8"),
    );
    const cases = [];
    for (const [name, file, validation, targetSeconds] of [
        ["hello", "hello.js", { stdout: "hello\n" }, 0.5],
        [
            "filesystem",
            "filesystem.mjs",
            { timingFields: ["write100MB", "read100MB"], check: 104857600 },
            5,
        ],
        [
            "log-processing",
            "log-scan.js",
            {
                timingFields: [
                    "match",
                    "replaceAll",
                    "execLoop",
                    "splitFilter",
                    "sort",
                    "group",
                ],
                check: logScanCheck(),
            },
            5,
        ],
    ]) {
        const original = readFileSync(join(pinned, file));
        if (
            createHash("sha256").update(original).digest("hex") !==
            provenance.files[file].sha256
        )
            throw new Error("Pinned workload bytes changed: " + file);
        const root = join(directory, name);
        // Never let the I/O oracle and executables touch a global /tmp file or
        // mutate the hashed source tree. Their cwd is a separate execution area.
        const adaptation =
            name === "filesystem"
                ? "Replace /tmp/bench_io.bin with ./bench_io.bin; SCALE=1"
                : "SCALE=1; no source adaptation";
        const source = original
            .toString("utf8")
            .replace('"/tmp/bench_io.bin"', '"./bench_io.bin"');
        cases.push({
            name,
            root,
            entry: join(root, file),
            sources: new Map([[file, source]]),
            validation,
            targetSeconds,
            provenance: { ...provenance, file, adaptation },
        });
    }
    for (const [name, fixture] of [
        ["commonjs", commonJsFixture(8)],
        ["esm", esmFixture()],
    ]) {
        const root = join(directory, name);
        cases.push({
            name,
            root,
            entry: join(root, fixture.entry),
            sources: fixture.sources,
            validation: { stdout: fixture.expectedStdout },
            provenance: { classification: "New original dependency graph" },
        });
    }
    return cases.map((input) => ({
        ...input,
        cwd: input.root,
        oracle: [process.execPath, input.entry],
        flags: ["--target", "linux-x64"],
        executionTimeout: 60,
    }));
}

export function comparisonWorkloads(directory) {
    return workloadDefinitions(directory).map(({ sources, ...input }) => {
        writeSources(input.root, sources);
        return input;
    });
}

export function verifyComparisonWorkloads(directory, cases) {
    const expected = workloadDefinitions(directory);
    if (cases.length !== expected.length)
        throw new Error("Expected the complete pinned workload set");
    const hashes = {};
    for (const [index, { sources, ...input }] of expected.entries()) {
        if (!isDeepStrictEqual(cases[index], input))
            throw new Error("Pinned workload plan changed: " + input.name);
        const tree = hashTree(input.root);
        const files = new Map(tree.files.map((f) => [f.path, f.sha256]));
        if (tree.files.length !== sources.size)
            throw new Error("Pinned workload files changed: " + input.name);
        for (const [path, text] of sources)
            if (
                files.get(path) !==
                createHash("sha256").update(text).digest("hex")
            )
                throw new Error(
                    `Pinned workload bytes changed: ${input.name}/${path}`,
                );
        hashes[input.name] = tree;
    }
    return hashes;
}

// Independent semantic oracle: no RegExp, sort, Map, large log or timers.
export function logScanCheck() {
    let seed = 1,
        length = 0,
        durations = 0,
        matches = 0;
    for (let i = 0; i < 200000; i++) {
        seed = (seed * 69069 + 1) % 4294967296;
        const level = ["INFO", "WARN", "ERROR", "DEBUG"][i % 4];
        const service = ["auth", "billing", "gateway"][i % 3];
        length +=
            `2026-10-18T12:00:00 ${level} [${service}] request ${seed} took ${i % 997}ms`
                .length;
        durations += i % 997;
        if ((i % 4 === 1 || i % 4 === 2) && i % 3 !== 1) matches++;
    }
    length += 199999;
    // replacement shortens each row by four; rows are unique, twelve groups.
    return (
        length * 2 -
        4 * 200000 +
        durations +
        matches +
        200000 +
        50000 +
        66666 +
        50000 +
        12
    );
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    console.log(
        JSON.stringify(
            generateFixture(process.argv[2], Number(process.argv[3] || 8)),
            null,
            2,
        ),
    );
}
