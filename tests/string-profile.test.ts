import { test } from "node:test";
import assert from "node:assert/strict";
import {
    readFileSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";

const load = (file: string) => import(pathToFileURL(resolve(file)).href);

test("string profile preserves the original deterministic records, including RNG advances", async () => {
    const { lodashUsers, markdownDocument, logText } = await load(
        "bench/diagnostics/string-inputs.mjs",
    );
    const users = lodashUsers(0.00006);
    let seed = 11;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    const expected = [];
    for (let i = 0; i < 3; i++)
        expected.push({
            id: i,
            name: "user_" + (next() % 5000),
            age: 18 + (next() % 60),
            city: "city" + (next() % 50),
            scores: [next() % 100, next() % 100, next() % 100],
            profile: {
                active: i % 2 === 0,
                tags: ["a", "b", "c"].slice(0, i % 3),
            },
        });
    assert.deepEqual(users, expected);
    const originalLodash = readFileSync("bench/real/lodash.mjs", "utf8");
    const generatedUsers = runInNewContext(
        originalLodash.slice(
            originalLodash.indexOf("const SCALE"),
            originalLodash.indexOf("let check = 0"),
        ) + ";JSON.stringify(users)",
        { process: { env: { SCALE: "0.00006" } } },
    );
    assert.deepEqual(users, JSON.parse(generatedUsers));
    assert.equal(lodashUsers(1).length, 50000);
    assert.ok(markdownDocument().includes("const x = 199;"));
    const originalMarked = readFileSync("bench/real/marked.mjs", "utf8");
    assert.equal(
        markdownDocument(),
        runInNewContext(
            originalMarked.slice(
                originalMarked.indexOf('let doc = ""'),
                originalMarked.indexOf("let t ="),
            ) + ";doc",
        ),
    );
    assert.ok(markdownDocument().startsWith(markdownDocument(1)));
    assert.equal(
        logText(0.000005),
        "2026-10-18T12:00:00 INFO [auth] request 69070 took 0ms",
    );
});

test("profile summaries retain spread and reject bad samples and source pins", async () => {
    const { summarize, sourcePin, compareReceipt } = await load(
        "scripts/string-profile.mjs",
    );
    assert.deepEqual(summarize([10, 1, 3, 2]), {
        n: 4,
        median: 2.5,
        min: 1,
        q1: 1.75,
        q3: 4.75,
        max: 10,
    });
    assert.throws(() => summarize([]));
    assert.throws(() => summarize([NaN]));
    assert.throws(() => sourcePin("main"));
    assert.equal(
        sourcePin("f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c"),
        "f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c",
    );
    assert.throws(() =>
        compareReceipt({ strings: ["ab"] }, { strings: ["cd"] }),
    );
    compareReceipt({ strings: ["İ", "😀", ""] }, { strings: ["İ", "😀", ""] });
});

test("profile compares candidate timing, checksums, RSS and allocations on the same cases", async () => {
    const { measurementOrder, compareSummaries } = await load(
        "scripts/string-profile.mjs",
    );
    assert.deepEqual(measurementOrder(-1), ["node", "baseline", "candidate"]);
    assert.deepEqual(measurementOrder(0), ["baseline", "candidate", "node"]);
    assert.deepEqual(measurementOrder(1), ["candidate", "node", "baseline"]);
    const summary = [
        ["node", 2, 40, 1],
        ["baseline", 80, 100, 50],
        ["candidate", 16, 70, 10],
    ].map(([runtime, time, rss, phase]) => ({
        case: "lodash-original",
        runtime,
        check: 123,
        processMs: { median: time },
        peakRssKiB: { median: rss },
        phasesMs: { strings: { median: phase } },
    }));
    const counters = [
        ["baseline", 100, 1000],
        ["candidate", 40, 300],
    ].map(([runtime, calls, bytes]) => ({
        case: "lodash-original",
        runtime,
        counts: {
            delta: { native: { allocCalls: calls, allocPayloadBytes: bytes } },
        },
    }));
    assert.deepEqual(compareSummaries(summary, counters), [
        {
            case: "lodash-original",
            check: 123,
            candidateOverBaseline: 0.2,
            candidateOverNode: 8,
            peakRssDeltaKiB: -30,
            phases: {
                strings: {
                    baselineMs: 50,
                    candidateMs: 10,
                    nodeMs: 1,
                    candidateOverNode: 10,
                },
            },
            allocationDelta: { calls: -60, payloadBytes: -700 },
        },
    ]);
    assert.throws(
        () => compareSummaries(summary.slice(0, 2)),
        /Missing candidate/,
    );
    assert.throws(() =>
        compareSummaries(
            summary.map((row) => ({
                ...row,
                check: row.runtime === "candidate" ? 999 : 123,
            })),
        ),
    );
    assert.throws(
        () => compareSummaries(summary, counters.slice(0, 1)),
        /Missing candidate allocation counters: lodash-original/,
    );
    assert.throws(
        () => compareSummaries(summary, [...counters, counters[0]]),
        /Duplicate baseline allocation counters: lodash-original/,
    );
    for (const value of [NaN, -1])
        assert.throws(
            () =>
                compareSummaries(
                    summary,
                    counters.map((row) => ({
                        ...row,
                        counts: {
                            delta: {
                                native: {
                                    allocCalls: value,
                                    allocPayloadBytes: 1000,
                                },
                            },
                        },
                    })),
                ),
            /Invalid baseline allocCalls: lodash-original/,
        );
});

test("original diagnostic entries count the module body without changing workload output", async (t) => {
    const { diagnosticEntry } = await load("scripts/string-profile.mjs");
    mkdirSync(resolve("work"), { recursive: true });
    const dir = mkdtempSync(resolve("work/string-profile-entry-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const generated = resolve(dir, "generated");
    mkdirSync(generated);
    writeFileSync(
        resolve(dir, "input.mjs"),
        'console.log("imported");export const inputs=["One", "TWO", ""];',
    );
    const file = resolve(dir, "original.mjs");
    const source = `import {inputs} from "./input.mjs";
const strings=inputs.map(s=>s.toLowerCase());
console.log(JSON.stringify({check:strings.join("-")}));`;
    writeFileSync(file, source);
    writeFileSync(
        resolve(generated, "hooks.mjs"),
        'globalThis.__stringProfileStart=()=>console.log("start");globalThis.__stringProfileEnd=()=>console.log("end");',
    );
    const entry = resolve(generated, "original.mjs");
    writeFileSync(
        entry,
        diagnosticEntry({ id: "fixture-original", file }, generated),
    );
    const run = spawnSync(process.execPath, [entry], {
        encoding: "utf8",
        timeout: 10000,
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.deepEqual(run.stdout.trim().split(/\r?\n/), [
        "imported",
        "start",
        "end",
        '{"check":"one-two-"}',
    ]);
    assert.equal(readFileSync(file, "utf8"), source);
    writeFileSync(file, source.replace("console.log(", "console.info("));
    assert.throws(
        () => diagnosticEntry({ id: "fixture-original", file }, generated),
        /anchor/,
    );
});

test("diagnostic transforms fail closed on source drift and leave their input untouched", async () => {
    const { instrumentSources } = await load(
        "scripts/string-profile-instrument.mjs",
    );
    const files = [
        "runtime/abi.js",
        "runtime/memory.js",
        "runtime/strings.js",
        "runtime/string-builder.js",
        "runtime/string-case.js",
        "runtime/process-memory.js",
        "runtime/process-source.js",
    ];
    const sources = Object.fromEntries(
        files.map((file) => [
            file,
            readFileSync(resolve("dist/src", file), "utf8"),
        ]),
    );
    const before = structuredClone(sources);
    const patched = instrumentSources(sources);
    assert.deepEqual(sources, before);
    // Exactly one hook per fn/raw entry, never a second hook in the factory.
    const abi = sources["runtime/abi.js"];
    assert.ok(abi);
    const direct = "const a = createAssembler(name);";
    const shared = "const a = this.assembler(name);";
    const legacyAbi = abi.replace(direct, "").replaceAll(shared, direct);
    for (const source of [abi, legacyAbi]) {
        const result = instrumentSources({
            ...sources,
            "runtime/abi.js": source,
        });
        assert.equal(
            result["runtime/abi.js"].match(/profile\.heapAllocCalls/g)?.length,
            4,
        );
    }
    for (const drift of [
        abi.replace(shared, direct),
        abi + shared,
        abi + direct,
    ]) {
        assert.throws(
            () => instrumentSources({ ...sources, "runtime/abi.js": drift }),
            /assembler anchor drift/,
        );
    }
    assert.match(patched["runtime/string-case.js"], /profile\.caseInputUnits/);
    assert.match(patched["runtime/string-case.js"], /profile\.caseCodePoints/);
    // A pinned baseline still provides the same anchors in string-builtins.
    const legacy = {
        ...sources,
        "runtime/string-builtins.js": sources["runtime/string-case.js"],
    };
    Reflect.deleteProperty(legacy, "runtime/string-case.js");
    assert.equal(
        instrumentSources(legacy)["runtime/string-builtins.js"],
        patched["runtime/string-case.js"],
    );
    assert.match(patched["runtime/memory.js"], /profile\.allocCalls/);
    assert.match(patched["runtime/strings.js"], /profile\.copyUnits/);
    assert.match(
        patched["runtime/process-memory.js"],
        /process\.profileSnapshot\.code/,
    );
    assert.throws(
        () =>
            instrumentSources({
                ...sources,
                "runtime/memory.js": "unexpected source",
            }),
        /anchor/,
    );
});

test(
    "diagnostic native smoke preserves output and counts callbacks, Unicode mapping and managed allocation",
    {
        skip:
            process.arch !== "x64" ||
            !["win32", "linux"].includes(process.platform),
    },
    async (t) => {
        const { diagnosticCompiler, hookSource } = await load(
            "scripts/string-profile-instrument.mjs",
        );
        const { diagnosticEntry } = await load("scripts/string-profile.mjs");
        mkdirSync(resolve("work"), { recursive: true });
        const dir = mkdtempSync(resolve("work/string-profile-test-"));
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        const cli = await diagnosticCompiler(
            process.cwd(),
            resolve(dir, "compiler"),
        );
        const hooks = resolve(dir, "hooks.mjs");
        writeFileSync(hooks, hookSource);
        const source = resolve(dir, "smoke.mjs");
        const receiptImport =
            "./" +
            relative(
                dir,
                resolve("bench/diagnostics/string-receipts.mjs"),
            ).replaceAll("\\", "/");
        writeFileSync(
            source,
            `import './hooks.mjs';
import {replacementReceipts} from ${JSON.stringify(receiptImport)};
globalThis.__stringProfileStart();
const strings=['a1 a2'.replace(/a(\\d)/g,(m,d)=>d+'!'), 'ΟΣ İ ß 😀'.toLowerCase(), 'Straße'.toUpperCase()];
globalThis.__stringProfileEnd();console.log(JSON.stringify(strings));console.log(JSON.stringify(replacementReceipts()));`,
        );
        const executable = resolve(
            dir,
            process.platform === "win32" ? "smoke.exe" : "smoke",
        );
        const build = spawnSync(
            process.execPath,
            [
                cli,
                "build",
                source,
                "--target",
                process.platform === "win32" ? "win32-x64" : "linux-x64",
                "-o",
                executable,
            ],
            { encoding: "utf8", timeout: 60000 },
        );
        assert.equal(build.status, 0, build.stdout + build.stderr);
        const run = spawnSync(executable, [], {
            encoding: "utf8",
            timeout: 60000,
        });
        assert.equal(run.status, 0, run.stdout + run.stderr);
        const [stats, strings, receipt] = run.stdout
            .trim()
            .split("\n")
            .map((s) => JSON.parse(s));
        assert.deepEqual(strings, [
            "1! 2!",
            "ΟΣ İ ß 😀".toLowerCase(),
            "Straße".toUpperCase(),
        ]);
        assert.equal(stats.diagnostic.delta.source.callbacks, 2);
        assert.equal(stats.diagnostic.delta.source.resultArrays, 2);
        assert.equal(stats.diagnostic.delta.source.captureArrays, 2);
        assert.ok(stats.diagnostic.delta.native.allocCalls > 0);
        assert.ok(stats.diagnostic.delta.native.allocPayloadBytes > 0);
        assert.ok(stats.diagnostic.delta.native.copyUnits > 0);
        assert.ok(stats.diagnostic.delta.native.concatCopyUnits > 0);
        assert.ok(stats.diagnostic.delta.native.builderUnitStores > 0);
        assert.equal(
            stats.diagnostic.delta.native.caseInputUnits,
            "ΟΣ İ ß 😀".length + "Straße".length,
        );
        assert.ok(stats.diagnostic.delta.native.caseCodePoints > 0);
        assert.equal(
            stats.diagnostic.delta.native.caseCodePoints,
            [..."ΟΣ İ ß 😀"].length + [..."Straße"].length,
        );
        const { replacementReceipts } = await load(
            "bench/diagnostics/string-receipts.mjs",
        );
        assert.deepEqual(receipt, replacementReceipts());

        // Original workloads have no hooks or VERIFY branch. Exercise the same
        // generated-entry path with a tiny workload, keeping full runs hosted.
        const original = resolve(dir, "original.mjs");
        writeFileSync(
            resolve(dir, "original-inputs.mjs"),
            `export const inputs=['a1 a2','ΟΣ İ ß 😀'];
'i1'.replace(/(\\d)/g,m=>m);`,
        );
        writeFileSync(
            original,
            `import {inputs} from './original-inputs.mjs';
const strings=inputs.map(s=>s.replace(/a(\\d)/g,(m,d)=>d+'!').toUpperCase());
console.log(JSON.stringify({strings,check:strings.join('|').length}));`,
        );
        const entry = resolve(dir, "original-diagnostic.mjs");
        writeFileSync(
            entry,
            diagnosticEntry({ id: "smoke-original", file: original }, dir),
        );
        const diagnosticBuild = spawnSync(
            process.execPath,
            [
                cli,
                "build",
                entry,
                "--target",
                process.platform === "win32" ? "win32-x64" : "linux-x64",
                "-o",
                executable,
            ],
            { encoding: "utf8", timeout: 60000 },
        );
        assert.equal(
            diagnosticBuild.status,
            0,
            diagnosticBuild.stdout + diagnosticBuild.stderr,
        );
        const originalRun = spawnSync(process.execPath, [original], {
            encoding: "utf8",
            timeout: 10000,
        });
        assert.equal(originalRun.status, 0, originalRun.stderr);
        const diagnosticRun = spawnSync(executable, [], {
            encoding: "utf8",
            timeout: 60000,
        });
        assert.equal(
            diagnosticRun.status,
            0,
            diagnosticRun.stdout + diagnosticRun.stderr,
        );
        const [originalStats, originalOutput] = diagnosticRun.stdout
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line));
        assert.deepEqual(originalOutput, JSON.parse(originalRun.stdout));
        assert.equal(originalStats.diagnostic.delta.source.callbacks, 2);
        assert.ok(originalStats.diagnostic.delta.native.allocCalls > 0);
        assert.ok(originalStats.diagnostic.delta.native.allocPayloadBytes > 0);
    },
);
