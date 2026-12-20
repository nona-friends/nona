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

// Only fields populated by reset (1) and snapshot (0). The zeros in census
// and collection slots have no meaning in this pass. All sizes are bytes.
// See bench/README.md, "Interpreting the storage counters".
const eventFields = {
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

export function decodeEvents(fields, words) {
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
    return {
        ...Object.fromEntries(
            Object.keys(eventFields).map((k) => [k, values.get(k) ?? null]),
        ),
        // Current-epoch allocations can include dead objects. There is no
        // lifetime classification, cumulative native byte total or #722
        // profiling protocol in this checkout.
        retainedBytes: null,
        temporaryAllocations: null,
        totalAllocatedBytes: null,
        gcCount: null,
        gcPauseMs: null,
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
    // Same-process /proc samples only. A short phase can fall between polls.
    let sampledPeakRssBytes = null;
    let sampleCount = 0;
    for (const { at, rss } of samples) {
        if (
            at >= begin.at &&
            at <= end.at &&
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
        events: decodeEvents(fields, end.words),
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

function prepare(dir) {
    mkdirSync(dir);
    for (const file of ["fixtures", "probe", "worker", "native"])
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
    prepare(dir);
    const fields = report.config.runtimes.includes("nona")
        ? (await import("../../dist/src/runtime/memory-diagnostics.js"))
              .memoryDiagnosticFields
        : [];
    const builds = {};
    report.diagnostics = { fields, eventFields, builds };
    return async function sample({ rt, script, phase, pass, evidence }, env) {
        const file = script.slice("json/".length);
        const source = join(dir, file);
        const key = pass + "-" + file;
        const events = pass === "events";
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
        return {
            stdout: raw.stdout.trim(),
            ...phaseMemory(phase, raw, fields),
        };
    };
}
