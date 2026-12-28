import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runInNewContext } from "node:vm";
import {
    compilerDiagnosticSource,
    diagnosticSource,
    sampleProcess,
    sha256,
    validateDiagnosticFields,
} from "./lib/json-memory.mjs";
import { median, validatePair } from "./lib/json-memory-report.mjs";
import {
    decodeTraversalCounters,
    storageReleased,
    validateCandidateDepths,
} from "./lib/json-traversal.mjs";

const source = readFileSync(
    new URL("real/json-big.mjs", import.meta.url),
    "utf8",
);
const smoke = JSON.parse(
    readFileSync(
        new URL(
            "../docs/evidence/json-traversal-735-smoke.json",
            import.meta.url,
        ),
        "utf8",
    ),
);

test("memory probes decode each compiler's own diagnostic layout", () => {
    const [before, after] = smoke.identity.variants.map((v) => v.fields);
    assert.equal(before.length, 29);
    assert.equal(after.length, 33);
    for (const fields of [before, after, after.toReversed()]) {
        validateDiagnosticFields(fields);
        const { prefix } = diagnosticSource(source, "events", fields);
        let marker;
        runInNewContext(prefix + '__jm.end("stringify");', {
            Date,
            performance,
            console: { error: (line) => (marker = JSON.parse(line.slice(13))) },
            __nonaMemoryDiagnostic(words) {
                assert.equal(words.length, fields.length * 2);
                for (let i = 0; i < fields.length; i++) {
                    words[2 * i] = i;
                    words[2 * i + 1] = 1;
                }
            },
        });
        assert.deepEqual(
            marker.before,
            Object.fromEntries(fields.map((name, i) => [name, 2 ** 32 + i])),
        );
    }
    assert.throws(
        () =>
            validateDiagnosticFields(after.filter((f) => f !== "graphNative")),
        /Missing.*graphNative/,
    );
    assert.throws(
        () => validateDiagnosticFields([...before, "peakNative"]),
        /Duplicate/,
    );
});

test("traversal diagnostics require complete uint32 words and released storage", () => {
    const [before, after] = smoke.identity.variants.map((v) => v.fields);
    const words = Array(128).fill("0");
    const decode = (values, fields = after) =>
        decodeTraversalCounters("diagnostic " + values.join(","), fields);
    const baseline = decode(words, before);
    assert.ok(storageReleased(baseline, "before"));
    assert.ok(!storageReleased(baseline, "after"));
    assert.ok(storageReleased(decode(words), "after"));
    assert.ok(!storageReleased(undefined, "after"));
    assert.equal(decode(words.slice(0, 2)), undefined);
    assert.equal(decode(words.slice(1)), undefined);
    assert.equal(decode([...words, "0"]), undefined);
    for (const bad of ["", " ", "NaN", "Infinity", "-1", "1.5", "4294967296"])
        assert.equal(decode(words.with(0, bad)), undefined);
    for (const field of ["builderCurrent", "jsonStackCurrent"]) {
        const counters = decode(words.with(after.indexOf(field) * 2 + 1, "1"));
        assert.equal(counters[field], 2 ** 32);
        assert.ok(!storageReleased(counters, "after"));
    }
});

test("a candidate crash beyond 10,000 fails even with successful storage", () => {
    const depths = structuredClone(smoke.summary.depths);
    const [before, after] = ["before", "after"].map((variant) =>
        depths.find((row) => row.variant === variant && row.kind === "array"),
    );
    before.probes[16384] = "crash";
    after.probes[16384] = "RangeError";
    validateCandidateDepths(depths);
    assert.equal(after.probes[10000], "success");
    assert.equal(after.storage.classification, "success");
    after.probes[16384] = "crash";
    assert.throws(() => validateCandidateDepths(depths), /crash.*array.*16384/);
    assert.equal(after.probes[16384], "crash");
});

test("all four depth checkpoints and storage must succeed for each candidate", () => {
    for (const size of [10, 100, 1000, 10000]) {
        const depths = structuredClone(smoke.summary.depths);
        const row = depths.find(
            (d) => d.variant === "after" && d.kind === "object",
        );
        row.probes[size] = "timeout";
        assert.throws(
            () => validateCandidateDepths(depths),
            /checkpoint.*object.*timeout/,
        );
        delete row.probes[size];
        assert.throws(
            () => validateCandidateDepths(depths),
            /checkpoint.*missing/,
        );
    }
    const depths = structuredClone(smoke.summary.depths);
    const row = depths.find(
        (d) => d.variant === "after" && d.kind === "alternating",
    );
    row.storage.classification = "crash";
    assert.throws(
        () => validateCandidateDepths(depths),
        /storage.*alternating.*crash/,
    );
});

test("JSON memory snapshots pin the baseline and support compiler-declared layouts", () => {
    const baseline = JSON.parse(
        readFileSync(
            new URL(
                "../docs/evidence/json-buffers-step2-smoke.json",
                import.meta.url,
            ),
            "utf8",
        ),
    );
    assert.equal(
        baseline.sourceCommit,
        "ef9583026ca2e8d3a7711ebc92959e4f84ad934b",
    );
    const legacy = Object.keys(baseline.rows[0].phases[0].before);
    assert.equal(legacy.length, 29);
    const numbers = [
        ...legacy,
        "numberSelections",
        "numberSelectionTicks",
        "numberEmissionTicks",
        "numberEmittedBytes",
        "numberTemporaryStrings",
        "numberTemporaryCopied",
        "numberBuilderCopied",
        "numberClockFrequency",
    ];
    const traversal = smoke.identity.variants[1].fields;
    const combined = [...numbers, ...traversal.slice(legacy.length)];
    const candidateCommit = smoke.identity.variants[1].commit;
    for (const [fields, commit] of [
        [legacy, baseline.sourceCommit],
        [numbers, candidateCommit],
        [traversal, candidateCommit],
        [combined, candidateCommit],
        [combined.toReversed(), candidateCommit],
    ]) {
        const generate = compilerDiagnosticSource(source, [...fields], commit);
        const storage = `new Uint32Array(${fields.length * 2})`;
        const names = `const names = ${JSON.stringify(fields)};`;
        for (const mode of ["events", "census", "collect", "verify"]) {
            const program = generate(mode);
            assert.ok(program.includes(storage));
            assert.ok(program.includes(names));
        }
    }
    for (const fields of [
        undefined,
        legacy.slice(0, -1),
        [legacy[1], legacy[0], ...legacy.slice(2)],
        legacy.with(7, "unknown"),
        numbers,
        combined,
    ])
        assert.throws(
            () =>
                compilerDiagnosticSource(source, fields, baseline.sourceCommit),
            /diagnostic field ABI/,
        );
});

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
