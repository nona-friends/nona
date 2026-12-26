import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { diagnosticSource, sampleProcess, sha256 } from "./lib/json-memory.mjs";
import { median, validatePair } from "./lib/json-memory-report.mjs";
import {
    compareLayoutPairs,
    layoutOrder,
    writeFixture,
} from "./lib/json-parse-layouts.mjs";

test("only production alternates with the PR base, with a separate verification", () => {
    assert.deepEqual(layoutOrder("production", 0, false), ["production"]);
    assert.deepEqual(layoutOrder("diagnostic", 1, true), ["diagnostic"]);
    assert.deepEqual(layoutOrder("production", 0, true), [
        "base",
        "production",
    ]);
    assert.deepEqual(layoutOrder("production", 1, true), [
        "production",
        "base",
    ]);
});

test("PR base comparison rejects incomplete, misordered or non-equivalent pairs", () => {
    const fixture = { records: 5, bytes: 531, check: 567 };
    const sample = (elapsedMs) => ({
        ...fixture,
        elapsedMs,
        peakRss: 4096,
        counters: null,
        verify: false,
        bytesPerSecond: (fixture.bytes * 1000) / elapsedMs,
    });
    const pairs = [
        { run: 0, first: "base", base: sample(2), production: sample(1) },
        { run: 1, first: "production", base: sample(8), production: sample(2) },
    ];
    const compare = (rows) => compareLayoutPairs(rows, fixture, 2, false);
    const result = compare(pairs);
    assert.equal(result.medianRatio, 3);
    assert.equal(result.base.medianPeakRss, 4096);
    assert.equal(result.production.medianBytesPerSecond, 398250);
    assert.throws(() => compare(pairs.slice(1)));
    assert.throws(() => compare(pairs.toReversed()));
    assert.throws(() => compare([pairs[0], { ...pairs[1], first: "base" }]));
    for (const field of [
        { check: 0 },
        { records: 4 },
        { bytes: 530 },
        { verify: true },
        { peakRss: null },
        { counters: {} },
        { bytesPerSecond: 0 },
        { elapsedMs: Infinity },
    ]) {
        for (const mode of ["base", "production"]) {
            const rows = structuredClone(pairs);
            Object.assign(rows[0][mode], field);
            assert.throws(() => compare(rows));
        }
    }
});

test("parse layouts vary key sequences at constant size and values", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-layouts-"));
    try {
        const file = join(directory, "input.json");
        const target = 120000;
        for (const variants of [1, 2, 1024]) {
            const fixture = writeFixture(file, target, variants);
            const input = readFileSync(file);
            assert.equal(sha256(input), fixture.sha256);
            assert.equal(input.length, fixture.bytes);
            assert.ok(fixture.bytes <= target && target - fixture.bytes < 106);
            const rows = JSON.parse(input);
            assert.equal(rows.length, fixture.records);
            const orders = rows.map((row) => Object.keys(row).join());
            assert.equal(new Set(orders).size, variants);
            for (const [i, row] of rows.entries()) {
                assert.equal(orders[i], orders[i % variants]);
                for (let k = 0; k < 8; k++)
                    assert.equal(row["k" + k], 1000000 + 8 * i + k);
            }
        }
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

const source = readFileSync(
    new URL("real/json-big.mjs", import.meta.url),
    "utf8",
);
test("JSON diagnostics only insert markers and preserve every fixture byte", () => {
    for (const mode of ["events", "census", "collect", "verify"]) {
        const derived = diagnosticSource(source, mode, []);
        let restored = derived.source.slice(derived.prefix.length);
        // Remove by original position, starting at the beginning to undo shifts.
        for (const edit of [...derived.edits].sort((a, b) => a.at - b.at)) {
            assert.equal(
                restored.slice(edit.at, edit.at + edit.code.length),
                edit.code,
            );
            restored =
                restored.slice(0, edit.at) +
                restored.slice(edit.at + edit.code.length);
        }
        assert.equal(restored, source);
        if (mode === "events")
            assert.doesNotMatch(
                derived.source,
                /__jm\.end\([^;]*, (records|text|read|parsed|pretty)\)/,
            );
    }
    assert.throws(
        () =>
            diagnosticSource(
                source.replace("const records = [];", "let records = [];"),
                "events",
                [],
            ),
        /anchor/,
    );
});
test("same-process sampler retains synchronous-call markers and failures", async () => {
    const script = `console.error('@json-memory '+JSON.stringify({event:'begin',phase:'sync',at:Date.now()}));let end=Date.now()+20;while(Date.now()<end){};console.error('@json-memory '+JSON.stringify({event:'end',phase:'sync',at:Date.now()}));console.log('ok')`;
    const result = await sampleProcess(process.execPath, ["-e", script]);
    assert.equal(result.stdout.trim(), "ok");
    assert.equal(result.markers.length, 2);
    assert.equal(result.markers[1].phase, "sync");
    if (process.platform === "linux") assert.ok(result.samples.length > 0);
    await assert.rejects(
        sampleProcess(process.execPath, ["-e", "process.exit(7)"]),
        /exited 7/,
    );
    await assert.rejects(
        sampleProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
            timeoutMs: 20,
        }),
        /timed out/,
    );
    assert.equal(
        sha256("abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
});

test("failed diagnostic children preserve stdout, stderr and status", async () => {
    const directory = mkdtempSync(join(tmpdir(), "json-memory-evidence-"));
    const evidencePath = join(directory, "failure.json");
    try {
        await assert.rejects(
            sampleProcess(
                process.execPath,
                [
                    "-e",
                    "console.log('partial');console.error('failure');process.exit(7)",
                ],
                { evidencePath },
            ),
            /exited 7/,
        );
        const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
        assert.equal(evidence.code, 7);
        assert.equal(evidence.stdout.trim(), "partial");
        assert.equal(evidence.stderr.trim(), "failure");
        assert.ok(Array.isArray(evidence.samples));
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

function pairFixture() {
    const data = {
        bytes: 10,
        check: 20,
        stringify: 2,
        read: 1,
        parse: 3,
        pretty: 4,
    };
    const revision = {
        identity: {
            smoke: false,
            runs: 10,
            scale: "1",
            fixtureSha256: "fixture",
            tooling: { runner: "tool" },
            status: "",
            runtimeVersions: { node: "26" },
            machine: {
                environment: "github-hosted",
                platform: "linux",
                arch: "x64",
                runId: "run",
                runner: "same-host",
                cpus: [{ model: "cpu", times: { user: 1 }, speed: 2000 }],
            },
        },
        baseline: ["node", "nona"].flatMap((runtime) =>
            Array.from({ length: 10 }, (_, run) => ({
                runtime,
                run,
                hash: "output",
                peakRss: 450 * 1048576,
                data: { ...data },
            })),
        ),
        verification: [
            "generate",
            "stringify",
            "write",
            "read",
            "parse",
            "pretty",
        ].map((phase) => ({
            phase,
            sha256: phase === "pretty" ? "pretty" : "compact",
            bytes: 10,
        })),
        small: ["11_json", "small-document"].flatMap((workload) =>
            ["node", "nona"].flatMap((runtime) =>
                Array.from({ length: 10 }, (_, run) => ({
                    workload,
                    runtime,
                    run,
                    sourceSha256: "small",
                    scale: "1",
                    data: { bytes: 10, check: 10, stringify: 1, parse: 2 },
                })),
            ),
        ),
    };
    revision.identity.commit = "before";
    const after = structuredClone(revision);
    after.identity.commit = "after";
    return [revision, after];
}

test("paired report rejects incomparable hosts, incomplete samples and changed outputs", () => {
    assert.equal(median([9, 1, 4, 2]), 3);
    assert.equal(median([9, 1, 4]), 4);
    assert.throws(() => median([NaN]), /nonfinite/);
    const [before, after] = pairFixture();
    after.identity.machine.cpus[0].times.user = 999;
    after.identity.machine.cpus[0].speed = 2500;
    validatePair(before, after);
    for (const [change, reason] of [
        [(r) => (r.identity.machine.runner = "different"), /Runner mismatch/],
        [(r) => (r.identity.tooling.runner = "changed"), /tooling mismatch/],
        [(r) => (r.identity.fixtureSha256 = "changed"), /Fixture mismatch/],
        [(r) => (r.identity.commit = "before"), /distinct source revisions/],
        [(r) => r.baseline.pop(), /production samples/],
        [(r) => (r.baseline[0].peakRss = null), /Missing RSS/],
        [(r) => (r.baseline[0].data.check = 99), /checksum mismatch/],
        [(r) => (r.verification[4].sha256 = "wrong"), /value mismatch/],
        [(r) => (r.small[0].sourceSha256 = "changed"), /Small workload/],
    ]) {
        const changed = structuredClone(after);
        change(changed);
        assert.throws(() => validatePair(before, changed), reason);
    }
});
