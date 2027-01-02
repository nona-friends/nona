import assert from "node:assert/strict";
import { test } from "node:test";
import { getHeapStatistics } from "node:v8";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { measure, root } from "../lib/measure.mjs";
import { sha256 } from "../lib/json-memory.mjs";
import {
    checkChild,
    controls,
    phases,
    program,
    run,
    samples,
    verifyOutput,
} from "./run.mjs";

function scratch(t) {
    const parent = join(root, "work");
    mkdirSync(parent, { recursive: true });
    const dir = mkdtempSync(join(parent, "json-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test("parse children consume staged input without a prior parse or stringify", (t) => {
    const cwd = scratch(t);
    writeFileSync(join(cwd, "input.json"), '[{"value":12}]');
    const entry = new URL("./worker.mjs", import.meta.url);
    const child = measure(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
        const parse = JSON.parse;
        let calls = 0;
        JSON.parse = (text, reviver) => {
            if (text !== '[{"value":12}]' || typeof reviver !== "function") throw Error("unexpected input");
            calls++;
            return parse(text, reviver);
        };
        JSON.stringify = () => { throw Error("unexpected stringify"); };
        await import("${entry.href}");
        if (calls !== 3) throw Error("wrong parse count");
    `,
        ],
        {
            cwd,
            env: {
                JSON_PHASE: "parse",
                JSON_VARIANT: "reviver",
                JSON_COUNT: "3",
                JSON_VERIFY: "0",
            },
        },
    );
    samples(checkChild(child), 1, 1);
    assert.deepEqual(phases({ operation: "parse" }), ["parse"]);
});

test("unsupported direct bytes are never emulated or sent to Node and Bun", () => {
    for (const rt of ["node", "bun"]) {
        assert.equal(program(rt, "direct"), null);
        assert.equal(program(rt, "stringify-encode"), "json/worker.mjs");
        assert.equal(program(rt, "http-end"), "json/http.mjs");
    }
    assert.equal(program("nona", "direct"), "json/native.mjs");
    assert.deepEqual(
        controls("extended").map((c) => c.scale),
        [0.1, 1],
    );
});

test("extended and stress measurements refuse non-hosted execution", (t) => {
    const cwd = scratch(t);
    for (const mode of ["extended", "stress"]) {
        const result = measure(
            process.execPath,
            [
                join(root, "bench/json/run.mjs"),
                "--mode",
                mode,
                "--out",
                join(cwd, mode),
            ],
            {
                cwd,
                env: { GITHUB_ACTIONS: "false", RUNNER_ENVIRONMENT: "" },
                stderrLimit: 4096,
            },
        );
        assert.notEqual(result.rc, 0);
        assert.match(result.stderr, /require GitHub-hosted Linux x64/);
    }
});

test("failed, interrupted and incomplete children cannot produce samples", () => {
    for (const failure of [
        { rc: 1 },
        { rc: null },
        { signal: "SIGTERM" },
        { timedOut: true },
    ])
        assert.throws(
            () => checkChild({ rc: 0, stdout: "1,2,3", ...failure }),
            /Child failed/,
        );
    for (const stdout of [
        "1,2",
        "1,,3",
        "1,2,3,4",
        "1,-1,2",
        "1,NaN,3",
        "Infinity,1,2",
    ])
        assert.throws(() => samples(stdout, 1, 1), /incomplete/);
    assert.deepEqual(samples("0,2,3,4", 1, 2), {
        coldMs: 0,
        warmupMs: [2],
        warmMs: [3, 4],
    });
});

test("full byte digests reject same-size late corruption, truncation and bad parse checksums", () => {
    const body = Buffer.from("東京".repeat(20000));
    const expected = { outputBytes: body.length, outputSha256: sha256(body) };
    assert.deepEqual(verifyOutput(expected, "verified", body), expected);
    body[body.length - 1] ^= 1;
    for (const bad of [body, body.subarray(0, -1)])
        assert.throws(
            () => verifyOutput(expected, "verified", bad),
            /Output mismatch/,
        );
    assert.throws(
        () => verifyOutput({ valueChecksum: 0 }, "1"),
        /checksum mismatch/,
    );
});

test("Node smoke retains separate verification, fresh samples, HTTP bodies and original controls", async (t) => {
    const out = join(scratch(t), "out");
    const report = await run([
        "--out",
        out,
        "--runtimes",
        "node",
        "--diagnostics",
        "--only",
        "stringify.application.http.128,parse.parsing.escaped-keys.128",
    ]);
    const children = readFileSync(join(out, "children.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    assert.equal(report.startup.length, 2);
    assert.deepEqual(
        report.controls.map((c) => c.scale),
        [0.0001, 0.0001],
    );
    assert.deepEqual(
        report.results.map((row) => row.phase),
        [
            "generate",
            "stringify",
            "encode",
            "stringify-encode",
            "direct",
            "read",
            "write",
            "http-end",
            "http-buffer",
            "parse",
        ],
    );
    for (const row of report.results) {
        const records = children.filter((c) => c.phase === row.phase);
        if (row.phase === "direct") {
            assert.ok(row.unsupported);
            assert.equal(row.diagnostics, undefined);
            assert.equal(records.length, 0);
            continue;
        }
        assert.deepEqual(
            records.map((c) => c.pass),
            ["verify", "sample", "sample"],
        );
        assert.deepEqual(
            records.map((c) => [c.env.JSON_VERIFY, c.env.JSON_COUNT]),
            [
                ["1", "4"],
                ["0", "4"],
                ["0", "4"],
            ],
        );
        assert.equal(row.verification.sequence, records[0].sequence);
        assert.equal(row.verification.repetitions, 4);
        if (row.phase === "parse")
            assert.equal(
                row.verification.valueChecksum,
                row.expected.valueChecksum,
            );
        else
            assert.equal(
                row.verification.outputSha256,
                row.expected.outputSha256,
            );
        assert.equal(row.processes.length, 2);
        for (const child of row.processes) {
            assert.ok(child.coldMs >= 0);
            assert.equal(child.warmupMs.length, 1);
            assert.equal(child.warmMs.length, 2);
            if (process.platform !== "linux")
                assert.equal(child.peakRssBytes, null);
            assert.equal(
                child.peakRssBytes,
                records.find((r) => r.sequence === child.sequence).peakRssBytes,
            );
        }
        assert.equal(row.diagnostics.length, 2);
        const [probe, counters] = row.diagnostics;
        assert.equal(probe.pass, "rss");
        assert.equal(probe.events.managedAllocations, null);
        assert.equal(probe.events.gcCount, null);
        assert.equal(counters.pass, "events");
        assert.notEqual(counters.sequence, probe.sequence);
        assert.deepEqual(counters.verification, probe.verification);
        if (getHeapStatistics().total_allocated_bytes === undefined)
            assert.equal(counters.events.totalAllocatedBytes, null);
        else
            assert.ok(
                Number.isSafeInteger(counters.events.totalAllocatedBytes),
            );
        assert.ok(Number.isSafeInteger(counters.events.gcCount));
        assert.ok(Number.isFinite(counters.events.gcPauseMs));
        assert.equal(counters.events.managedAllocations, null);
        assert.equal(probe.coldMs, undefined);
        assert.equal(
            probe.verification.valueChecksum,
            row.verification.valueChecksum,
        );
        assert.equal(
            probe.verification.outputSha256,
            row.verification.outputSha256,
        );
        const evidence = JSON.parse(
            readFileSync(join(out, probe.evidence), "utf8"),
        );
        assert.equal(evidence.code, 0);
        assert.match(evidence.stderr, /@json-memory /);
        assert.ok(records.every((r) => !r.stderr.includes("@json-memory")));
        if (!probe.sampleCount) assert.equal(probe.sampledPeakRssBytes, null);
    }
});
