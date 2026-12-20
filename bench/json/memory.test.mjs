import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sampleProcess } from "../lib/json-memory.mjs";
import { peakRssBytesFromKiB, root } from "../lib/measure.mjs";
import { decodeEvents, phaseMemory, processMemory } from "./memory.mjs";

test("GNU time peak keeps the original KiB precision", () => {
    assert.equal(peakRssBytesFromKiB("1025"), 1049600);
    for (const raw of ["", "0", "-1", "na", "2.5", "9007199254740991"])
        assert.equal(peakRssBytesFromKiB(raw), null);
});

test("probe resets before a cold parse and snapshots before formatting counters", async () => {
    const probe = new URL("./probe.mjs", import.meta.url);
    const script = `
        const stringify = JSON.stringify;
        const calls = [];
        JSON.stringify = (...args) => {
            if (calls.join() !== "1,parse,0") throw Error("premature stringify");
            return stringify(...args);
        };
        globalThis.__nonaMemoryDiagnostic = (words, command) => {
            calls.push(command);
            words.set([command, 0, 7, 1]);
        };
        const {begin, end} = await import("${probe.href}");
        begin();
        calls.push(JSON.parse('"parse"'));
        end();
    `;
    const raw = await sampleProcess(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
            env: { JSON_PHASE: "parse", JSON_WORDS: "4" },
        },
    );
    const { events } = phaseMemory("parse", raw, [
        "builderGrowths",
        "managedRequestedTotal",
    ]);
    assert.equal(events.builderGrowths, 0);
    assert.equal(events.managedRequestedTotal, 2 ** 32 + 7);
});

test("event ABI follows exported order and distinguishes measured zero from missing", () => {
    const fields = [
        "builderOldNewPeak",
        "managedRequestedTotal",
        "builderGrowths",
        "builderCopied",
        "finalCopied",
        "builderFinalOverlapPeak",
        "accountedPeak",
        "peakBuilder",
        "allocatedRounded",
        "graphManaged",
    ];
    const words = [500, 42, 1, 0, 100, 420, 1200, 320, 800, 0].flatMap(
        (low) => [low, 0],
    );
    words[3] = 2;
    const events = decodeEvents(fields, words);
    assert.equal(events.managedRequestedTotal, 2 ** 33 + 42);
    assert.equal(events.builderGrowths, 1);
    assert.equal(events.builderCopied, 0);
    assert.equal(events.finalCopied, 100);
    assert.equal(events.builderOldNewPeak, 500);
    assert.equal(events.builderFinalOverlapPeak, 420);
    assert.equal(events.accountedPeak, 1200);
    assert.equal(events.peakBuilder, 320);
    assert.equal(events.allocatedRounded, 800);
    assert.equal(events.nativeAllocations, null);
    assert.equal(events.retainedBytes, null);
    assert.equal(events.temporaryAllocations, null);
    assert.equal(events.totalAllocatedBytes, null);
    assert.equal(events.gcCount, null);
    assert.equal(events.gcPauseMs, null);
    assert.equal(events.allocationProfile, null);
    assert.ok(!("graphManaged" in events));
    assert.ok(
        Object.values(decodeEvents(fields, null)).every((n) => n === null),
    );
    for (const words of [[1], [-1, 0], [2 ** 32, 0], [0, 2 ** 21], [null, 0]])
        assert.throws(
            () => decodeEvents(["managedAllocations"], words),
            /diagnostic/,
        );
});

test("process peaks are independent from the same-child sampled RSS window", () => {
    const processes = [1024, 4096, null, 0, NaN].map((peakRssBytes) => ({
        peakRssBytes,
    }));
    assert.deepEqual(processMemory(processes), {
        peakRssSamples: 2,
        medianPeakRssBytes: 2560,
    });
    assert.deepEqual(processMemory(processes.slice(2)), {
        peakRssSamples: 0,
        medianPeakRssBytes: null,
    });
    const begin = { event: "begin", phase: "parse", at: 10 };
    const end = { event: "end", phase: "parse", at: 15, words: [99, 0] };
    const samples = [8192, 2048, 3072, 4096, 16384].map((rss, i) => ({
        rss,
        at: [9, 10, 11, 15, 16][i],
    }));
    const summarize = (markers, polls = samples) =>
        phaseMemory("parse", { markers, samples: polls, intervalMs: 5 }, [
            "accountedPeak",
        ]);
    const result = summarize([begin, end]);
    assert.equal(result.sampleCount, 3);
    assert.equal(result.sampledPeakRssBytes, 4096);
    assert.equal(result.events.accountedPeak, 99);
    const missed = summarize([begin, end], [samples[0], samples[4]]);
    assert.equal(missed.sampleCount, 0);
    assert.equal(missed.sampledPeakRssBytes, null);
    assert.equal(missed.events.accountedPeak, 99);
    for (const markers of [
        [],
        [begin],
        [end, begin],
        [begin, end, end],
        [begin, { ...end, phase: "read" }],
        [begin, { ...end, at: 9 }],
        [begin, { ...end, at: null }],
    ])
        assert.throws(() => summarize(markers), /markers/);
});

test("a truncated marker leaves raw phase evidence on disk", async (t) => {
    const parent = join(root, "work");
    mkdirSync(parent, { recursive: true });
    const dir = mkdtempSync(join(parent, "json-marker-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const evidencePath = join(dir, "partial.json");
    await assert.rejects(
        sampleProcess(
            process.execPath,
            [
                "-e",
                `
        console.error('@json-memory {"event":"begin","phase":"parse","at":1}');
        console.error('@json-memory {');
    `,
            ],
            { evidencePath },
        ),
        SyntaxError,
    );
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
    assert.equal(evidence.code, 0);
    assert.match(evidence.stderr, /begin.*\r?\n@json-memory \{/);
    assert.ok(Array.isArray(evidence.samples));
});
