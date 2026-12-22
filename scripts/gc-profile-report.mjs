import {
    parseAttribution,
    attributionBytes,
    storageBytes,
    parseSiteRecords,
} from "./gc-profile-attribution.mjs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HEADER = 80;
const RECORD = 80;
const safeNumber = (value) => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error(
            "GC profile integer exceeds JSON's exact integer range",
        );
    return Number(value);
};
const statistics = (values) => {
    if (!values.length) return { p50: null, p95: null, p99: null, max: null };
    const sorted = values.toSorted((a, b) => a - b);
    const rank = (p) => sorted[Math.ceil(sorted.length * p) - 1];
    return {
        p50: rank(0.5),
        p95: rank(0.95),
        p99: rank(0.99),
        max: sorted.at(-1),
    };
};

/** Parse versions 1 and 2, retaining complete records even if the writer was interrupted. */
export function parseGcProfile(input) {
    const bytes = Buffer.from(input);
    if (bytes.length < HEADER) throw new Error("Incomplete GC profile header");
    const version = bytes.toString("latin1", 0, 8) === "NONAGCP2" ? 2 : 1;
    if (bytes.toString("latin1", 0, 8) !== `NONAGCP${version}`)
        throw new Error("Unsupported GC profile format/version");
    const word = (offset) => bytes.readBigUInt64LE(offset);
    const frequency = word(8);
    const collectionCount = safeNumber(word(16));
    const delayedSweepCount = safeNumber(word(24));
    const recorded = safeNumber(word(32));
    const droppedSamples = safeNumber(word(40));
    const clockFailures = safeNumber(word(48));
    const capacity = safeNumber(word(56));
    const interruptedCollection = word(72) === 1n;
    if (
        word(64) !== BigInt(RECORD) ||
        word(72) > 1n ||
        capacity !== 4096 ||
        recorded > capacity
    )
        throw new Error("Invalid GC profile layout");
    if (recorded + droppedSamples !== collectionCount + delayedSweepCount)
        throw new Error("Inconsistent GC profile event counts");
    const end = HEADER + recorded * RECORD;
    const metadata =
        version === 2
            ? parseSiteRecords(bytes, end + attributionBytes + storageBytes)
            : null;
    const footer = version === 2 ? metadata.end : end;
    const outputComplete =
        footer !== null &&
        bytes.length === footer + 8 &&
        bytes.toString("latin1", footer) === `GCPEND0${version}`;
    const available = Math.min(
        recorded,
        Math.floor((bytes.length - HEADER) / RECORD),
    );
    const collections = [],
        delayedSweeps = [];
    let invalidTimings = 0;
    for (let i = 0; i < available; i++) {
        const base = HEADER + i * RECORD;
        const kind = word(base);
        const epoch = word(base + 8).toString();
        const ticks = Array.from({ length: 6 }, (_, j) =>
            word(base + 32 + j * 8),
        );
        if (kind !== 1n && kind !== 2n)
            throw new Error("Unknown GC profile event kind");
        const boundaries = kind === 1n ? ticks : [ticks[0], ticks[5]];
        const valid =
            frequency > 0n &&
            clockFailures === 0 &&
            boundaries.every((tick, j) => j === 0 || tick >= boundaries[j - 1]);
        if (!valid) invalidTimings++;
        const ns = (from, to) =>
            valid ? (Number(to - from) * 1e9) / Number(frequency) : null;
        const common = {
            epoch,
            startTicks: ticks[0].toString(),
            endTicks: ticks[5].toString(),
            durationNs: ns(ticks[0], ticks[5]),
        };
        if (kind === 2n) {
            delayedSweeps.push({
                ...common,
                ...(version === 2
                    ? {
                          allocationId: word(base + 16)
                              ? word(base + 16).toString()
                              : null,
                      }
                    : {}),
            });
            continue;
        }
        const before = word(base + 16),
            after = word(base + 24);
        if (after > before)
            throw new Error(
                "GC profile live bytes increased during collection",
            );
        collections.push({
            ...common,
            beforeBytes: safeNumber(before),
            afterBytes: safeNumber(after),
            reclaimedBytes: safeNumber(before - after),
            rootMarkNs: ns(ticks[0], ticks[1]),
            weakProcessingNs: ns(ticks[1], ticks[2]),
            largeBlockNs: ns(ticks[2], ticks[3]),
            sweepPreparationNs: ns(ticks[3], ticks[4]),
            finishNs: ns(ticks[4], ticks[5]),
        });
    }
    if (
        collections.length > collectionCount ||
        delayedSweeps.length > delayedSweepCount ||
        (outputComplete &&
            droppedSamples === 0 &&
            (collections.length !== collectionCount ||
                delayedSweeps.length !== delayedSweepCount))
    )
        throw new Error("Inconsistent GC profile event kinds");
    const durations = (events) =>
        events.flatMap((e) => (e.durationNs === null ? [] : [e.durationNs]));
    return {
        schema: "nona.gc-profile.report",
        version,
        timeUnit: "ns",
        frequencyHz: frequency.toString(),
        collectionCount,
        delayedSweepCount,
        recordedEvents: available,
        droppedSamples,
        overflow: droppedSamples > 0,
        outputComplete,
        interruptedCollection,
        clockFailures,
        invalidTimings,
        percentileMethod: "nearest-rank",
        percentileAccuracy: !outputComplete
            ? "incomplete-output"
            : interruptedCollection
              ? "interrupted-collection"
              : droppedSamples
                ? "retained-prefix-only"
                : invalidTimings || !frequency
                  ? "invalid-clock"
                  : "exact-recorded-ticks",
        pauseStatisticsNs: statistics(durations(collections)),
        delayedSweepStatisticsNs: statistics(durations(delayedSweeps)),
        // Storage ownership and reserved mappings are deliberately outside v1.
        reservedBytes: null,
        externallyOwnedBytes: null,
        collections,
        delayedSweeps,
        ...(version === 2
            ? {
                  ...parseAttribution(
                      bytes,
                      end,
                      frequency,
                      clockFailures,
                      statistics,
                  ),
                  allocationSites: metadata.sites,
              }
            : {}),
    };
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    try {
        if (process.argv.length !== 3)
            throw new Error(
                "Usage: node scripts/gc-profile-report.mjs <profile-path>",
            );
        const report = parseGcProfile(readFileSync(process.argv[2]));
        console.log(JSON.stringify(report, null, 2));
        if (!report.outputComplete) process.exitCode = 1;
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
