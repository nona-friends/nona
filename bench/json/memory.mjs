import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sampleProcess } from "../lib/json-memory.mjs";
import { median } from "../lib/json-memory-report.mjs";
import { buildNona, command, exe } from "../lib/measure.mjs";

// Use the compiler's defaults for both builds, even in an experiment shell.
export const productionEnv = {
    NONA_MEMORY_DIAGNOSTICS: "0",
    NONA_JSON_BUFFER: undefined,
    NONA_JSON_RESERVATION: undefined,
    NONA_JSON_SEGMENT_BYTES: undefined,
};

export function processMemory(processes) {
    const peaks = processes
        .map((p) => p.peakRssBytes)
        .filter((n) => Number.isSafeInteger(n) && n > 0);
    return {
        peakRssSamples: peaks.length,
        medianPeakRssBytes: peaks.length ? median(peaks) : null,
    };
}

export function diagnosticPasses(rt) {
    return rt === "node" || rt === "nona" ? ["rss", "events"] : ["rss"];
}

// For Nona use only fields populated by reset (1) and snapshot (0). The zeros
// in census and collection slots have no meaning here. All sizes are bytes.
// See bench/README.md, "Interpreting the storage counters".
const eventFields = {
    totalAllocatedBytes:
        "Node V8 isolate cumulative allocated byte delta across the operation",
    gcCount: "Node perf_hooks GC events wholly inside the operation",
    gcPauseMs: "Sum of those Node GC event durations in milliseconds",
    managedAllocations: "Managed allocation count during the phase",
    managedRequestedTotal:
        "Cumulative managed payload bytes requested during the phase",
    nativeAllocations: "Successful runtime HeapAlloc count during the phase",
    builderGrowths: "Builder allocation count including initial reservations",
    builderCopied: "Existing payload bytes recopied on builder growth",
    finalCopied:
        "Final payload bytes copied into managed storage, included in managed allocations",
    builderOldNewPeak:
        "Peak simultaneous builder capacity in bytes at growth, including old and new buffers across builders",
    builderFinalOverlapPeak:
        "Peak outstanding builder capacity plus final managed payload in bytes at finish",
    accountedPeak:
        "Maximum simultaneous managed accounting plus outstanding native requests in bytes at phase events",
    peakManaged: "Managed accounting bytes at accountedPeak",
    peakNative: "Outstanding native request bytes at accountedPeak",
    peakBuilder: "Builder bytes within peakNative at accountedPeak",
    peakPrefixBytes:
        "Diagnostic prefix bytes excluded from peakNative at accountedPeak",
    mappedPeak:
        "Peak managed mapping bytes at phase events, overlapping managed storage",
    managedAccounted:
        "Allocator liveBytes at end, including potentially dead storage",
    nativeRequested:
        "Outstanding native request bytes at end excluding prefixes and host allocator overhead",
    nativePrefixBytes: "Outstanding diagnostic prefix bytes at end",
    builderCurrent: "Outstanding builder bytes within nativeRequested at end",
    mapped: "Managed mapping bytes at end including unused capacity",
    largeCacheBytes: "Cached large mapping bytes within mapped at end",
    allocatedRequested:
        "Current-epoch managed payload bytes at end including potentially dead objects",
    allocatedRounded:
        "Current-epoch managed bytes at end including headers and alignment",
    staleUnsweptRequested:
        "Unmarked chunk payload bytes awaiting lazy sweep at end",
};

export function decodeEvents(fields, words, node) {
    const values = new Map();
    if (words != null) {
        if (
            !Array.isArray(words) ||
            words.length !== fields.length * 2 ||
            words.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffffffff)
        )
            throw new Error("Invalid memory diagnostic words");
        for (const [i, field] of fields.entries()) {
            const value = words[i * 2] + words[i * 2 + 1] * 2 ** 32;
            if (!Number.isSafeInteger(value))
                throw new Error("Unsafe memory diagnostic value: " + field);
            values.set(field, value);
        }
    }
    if (node) {
        const { before, after, start, finish, gc } = node;
        if (
            Number.isSafeInteger(before) &&
            Number.isSafeInteger(after) &&
            before >= 0 &&
            after >= before
        )
            values.set("totalAllocatedBytes", after - before);
        if (gc !== null) {
            if (
                !Array.isArray(gc) ||
                !Number.isFinite(start) ||
                !Number.isFinite(finish) ||
                finish < start
            )
                throw new Error("Invalid Node GC diagnostic window");
            let count = 0;
            let ms = 0;
            for (const { startTime, duration } of gc) {
                if (
                    !Number.isFinite(startTime) ||
                    !Number.isFinite(duration) ||
                    duration < 0
                )
                    throw new Error("Invalid Node GC diagnostic entry");
                if (startTime >= start && startTime + duration <= finish) {
                    count++;
                    ms += duration;
                }
            }
            values.set("gcCount", count);
            values.set("gcPauseMs", ms);
        }
    }
    return {
        ...Object.fromEntries(
            Object.keys(eventFields).map((k) => [k, values.get(k) ?? null]),
        ),
        // Current-epoch allocations can include dead objects. There is no
        // lifetime classification, cumulative native byte total or #722
        // profiling protocol in this checkout.
        retainedBytes: null,
        temporaryAllocations: null,
        allocationProfile: null,
    };
}

export function phaseMemory(phase, { markers, samples, intervalMs }, fields) {
    const [begin, end] = markers;
    if (
        markers.length !== 2 ||
        begin?.event !== "begin" ||
        end?.event !== "end" ||
        begin.phase !== phase ||
        end.phase !== phase ||
        !Number.isSafeInteger(begin.at) ||
        !Number.isSafeInteger(end.at) ||
        begin.at > end.at
    )
        throw new Error("Invalid memory markers for " + phase);
    // Require the whole read to fall strictly inside the phase. Millisecond
    // timestamps cannot order a boundary poll relative to the operation.
    let sampledPeakRssBytes = null;
    let sampleCount = 0;
    for (const { at, startedAt = at, rss } of samples) {
        if (
            Number.isSafeInteger(startedAt) &&
            Number.isSafeInteger(at) &&
            begin.at < startedAt &&
            startedAt <= at &&
            at < end.at &&
            Number.isSafeInteger(rss) &&
            rss > 0
        ) {
            sampleCount++;
            sampledPeakRssBytes = Math.max(sampledPeakRssBytes ?? 0, rss);
        }
    }
    return {
        intervalMs,
        sampleCount,
        sampledPeakRssBytes,
        events: decodeEvents(fields, end.words, end.node),
    };
}

// Instrument only copies of the one-shot verification paths. Keep fixture
// setup and output checks outside markers, including the HTTP client. Refuse
// to silently move a marker if the production source changes.
function instrument(source, anchor, replacement, count = 1) {
    const parts = source.split(anchor);
    if (parts.length !== count + 1)
        throw new Error("Unexpected diagnostic anchor count: " + anchor);
    return parts.join(replacement);
}

function prepare(dir, probe) {
    mkdirSync(dir);
    copyFileSync(new URL(probe, import.meta.url), join(dir, "probe.mjs"));
    for (const file of ["fixtures", "worker", "native"])
        copyFileSync(
            new URL(file + ".mjs", import.meta.url),
            join(dir, file + ".mjs"),
        );
    const prefix = 'import { begin, end } from "./probe.mjs";\n';
    const operations = readFileSync(
        new URL("operations.mjs", import.meta.url),
        "utf8",
    );
    const verify = "if (verify) {\n        const result = perform();";
    writeFileSync(
        join(dir, "operations.mjs"),
        prefix +
            instrument(
                operations.replaceAll("\r\n", "\n"),
                verify,
                "if (verify) {\n        begin();\n        const result = perform();\n        end();",
            ),
    );
    const http = readFileSync(new URL("http.mjs", import.meta.url), "utf8");
    // Replace the clocks on both server paths to exclude timing-array growth.
    const marked = instrument(
        http,
        "const start = performance.now();",
        "begin();",
        2,
    );
    writeFileSync(
        join(dir, "http.mjs"),
        prefix +
            instrument(
                marked,
                "times.push(performance.now() - start);",
                "end();",
                2,
            ),
    );
}

export async function diagnostics(out, cwd, report) {
    const dir = join(out, "diagnostics");
    prepare(dir, "probe.mjs");
    const nodeDir = join(dir, "node-events");
    if (report.config.runtimes.includes("node"))
        prepare(nodeDir, "node-probe.mjs");
    const fields = report.config.runtimes.includes("nona")
        ? (await import("../../dist/src/runtime/memory-diagnostics.js"))
              .memoryDiagnosticFields
        : [];
    const builds = {};
    report.diagnostics = { fields, eventFields, builds };
    return async function sample({ rt, script, phase, pass, evidence }, env) {
        const file = script.slice("json/".length);
        const key = pass + "-" + file;
        const events = pass === "events";
        const nodeEvents = rt === "node" && events;
        const source = join(nodeEvents ? nodeDir : dir, file);
        if (rt === "nona" && !builds[key]) {
            const build = buildNona(source, join(dir, key + ".bin" + exe), {
                module: true,
                env: {
                    ...productionEnv,
                    NONA_MEMORY_DIAGNOSTICS: events ? "1" : "0",
                },
            });
            builds[key] = build;
            if (!build.ok)
                throw new Error("Diagnostic build failed: " + build.error);
        }
        const [cmd, args] = command(rt, source, builds[key]?.out);
        const raw = await sampleProcess(cmd, args, {
            cwd,
            env: { ...env, JSON_WORDS: String(fields.length * 2) },
            evidencePath: join(out, evidence),
        });
        if (nodeEvents && !raw.markers[1]?.node)
            throw new Error("Missing Node diagnostic evidence for " + phase);
        return {
            stdout: raw.stdout.trim(),
            ...phaseMemory(phase, raw, fields),
        };
    };
}
