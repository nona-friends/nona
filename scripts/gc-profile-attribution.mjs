const names = [
    "raw",
    "object",
    "property",
    "cell",
    "environment",
    "boundData",
    "valueList",
    "symbol",
    "mapEntry",
    "weakEntry",
    "rope",
];
const safe = (value) => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error(
            "GC profile integer exceeds JSON's exact integer range",
        );
    return Number(value);
};
export const storageBytes = 256 * (1 + 26 * 2) * 8;
const storageNames = [
    "occupiedPayloadBytes",
    "occupiedHeaderBytes",
    "occupiedAlignedBytes",
    "occupiedAccountedBytes",
    "accountedPayloadBytes",
    "accountedAlignedBytes",
    "accountedCellBytes",
    "pendingSweepAlignedBytes",
    "chunkReservedBytes",
    "activeLargeReservedBytes",
    "cachedLargeReservedBytes",
    "generatorLiveBytes",
    "generatorPooledBytes",
    "propertyTableBytes",
    "elementTableBytes",
    "mapTableBytes",
    "allocatorMetadataBytes",
    "collectorMetadataBytes",
    "profilerMetadataBytes",
    "ordinaryBufferLogicalBytes",
    "ordinaryBufferCapacityBytes",
    "sharedCapacityBytes",
    "sharedAllocationBytes",
    "releasedMappingBytes",
    "collectorMetadataPeakBytes",
    "ordinaryBufferDetachedCapacityBytes",
];
export const attributionBytes = 1024 + 4096 * 64 + 1024 * 64;
export function parseSiteRecords(bytes, offset) {
    const sites = [{ id: 0, function: null, source: null }];
    let cursor = offset;
    for (let i = 0; i < 2; i++) {
        if (bytes.length < cursor + 8) return { sites, end: null };
        const length = safe(bytes.readBigUInt64LE(cursor));
        if (length > 16 * 1024 * 1024)
            throw new Error("Invalid GC source metadata length");
        if (bytes.length < cursor + 8 + length) return { sites, end: null };
        const records = JSON.parse(
            bytes.toString("utf8", cursor + 8, cursor + 8 + length),
        );
        if (!Array.isArray(records) || records.length > (i ? 2048 : 2047))
            throw new Error("Invalid GC source metadata");
        for (const site of records) {
            if (
                !Number.isInteger(site.id) ||
                site.id < (i ? 2048 : 1) ||
                site.id > (i ? 4095 : 2047) ||
                sites.some((s) => s.id === site.id) ||
                typeof site.function !== "string"
            )
                throw new Error("Invalid GC allocation site ID");
            sites.push(site);
        }
        cursor += 8 + length;
    }
    return { sites, end: cursor };
}
export function parseAttribution(
    bytes,
    offset,
    frequency,
    clockFailures,
    statistics,
) {
    if (bytes.length < offset + attributionBytes) return {};
    const w = (o) => bytes.readBigUInt64LE(offset + o);
    if (
        bytes.toString("latin1", offset, offset + 8) !== "GCPATTR2" ||
        w(8) !== BigInt(attributionBytes)
    )
        throw new Error("Invalid GC attribution layout");
    const byKind = {};
    let totalCount = 0,
        requestedBytes = 0,
        alignedBytes = 0,
        accountedBytes = 0;
    for (let i = 0; i < names.length; i++) {
        const base = 128 + i * 48;
        const count = safe(w(base)),
            requested = safe(w(base + 8)),
            aligned = safe(w(base + 16)),
            accounted = safe(w(base + 24)),
            largeCount = safe(w(base + 40));
        if (largeCount > count || !Number.isSafeInteger(largeCount * 64))
            throw new Error("Invalid GC large allocation count");
        if (aligned < requested + count * 40 || accounted < aligned)
            throw new Error("Invalid GC allocation bytes");
        byKind[names[i]] = {
            largeReservationCharges: safe(w(base + 32)),
            largeCount,
            largeHeaderBytes: largeCount * 64,
            count,
            requestedBytes: requested,
            headerBytes: count * 40,
            alignmentBytes: aligned - requested - count * 40,
            alignedBytes: aligned,
            accountedBytes: accounted,
            classSlackBytes: accounted - aligned,
        };
        totalCount += count;
        requestedBytes += requested;
        alignedBytes += aligned;
        accountedBytes += accounted;
    }
    if (totalCount !== safe(w(16)))
        throw new Error("Inconsistent GC allocation count");
    for (const value of [
        requestedBytes,
        alignedBytes,
        accountedBytes,
        totalCount * 40,
    ])
        if (!Number.isSafeInteger(value))
            throw new Error(
                "GC profile integer exceeds JSON's exact integer range",
            );
    if (w(120) > w(16)) throw new Error("Invalid GC unknown-site count");
    const sampleCount = safe(w(48)),
        dropped = safe(w(56)),
        latencyCount = safe(w(64)),
        latencyDropped = safe(w(72));
    if (
        sampleCount > 4096 ||
        latencyCount > 1024 ||
        sampleCount + dropped !== totalCount ||
        latencyCount + latencyDropped !== totalCount
    )
        throw new Error("Inconsistent GC allocation samples");
    const samples = [];
    for (let i = 0; i < sampleCount; i++) {
        const base = 1024 + i * 64,
            kind = safe(w(base + 40));
        if (kind >= names.length) throw new Error("Invalid GC allocation kind");
        if (w(base + 8) !== BigInt(i + 1) || w(base + 56) > 4095n)
            throw new Error("Invalid GC lifetime sample");
        samples.push({
            allocationId: w(base + 8).toString(),
            birthEpoch: w(base + 16).toString(),
            deathEpoch: w(base + 24) ? w(base + 24).toString() : null,
            markCount: safe(w(base + 32)),
            kind: names[kind],
            requestedBytes: safe(w(base + 48)),
            siteId: safe(w(base + 56)),
        });
    }
    let invalidTimings = 0;
    const latencies = [];
    for (let i = 0; i < latencyCount; i++) {
        const base = 1024 + 4096 * 64 + i * 64;
        const start = w(base + 24),
            end = w(base + 32),
            sweep = w(base + 40);
        if (
            w(base) !== BigInt(i + 1) ||
            w(base + 16) > 4095n ||
            w(base + 48) > 1n
        )
            throw new Error("Invalid GC latency sample");
        const valid =
            frequency > 0n &&
            !clockFailures &&
            end >= start &&
            sweep <= end - start;
        if (!valid) invalidTimings++;
        const ns = (ticks) =>
            valid ? (Number(ticks) * 1e9) / Number(frequency) : null;
        latencies.push({
            allocationId: w(base).toString(),
            epoch: w(base + 8).toString(),
            siteId: safe(w(base + 16)),
            startTicks: start.toString(),
            endTicks: end.toString(),
            durationNs: ns(end - start),
            sweepNs: ns(sweep),
            path: w(base + 48) ? "raw" : "zeroed",
            requestedBytes: safe(w(base + 56)),
        });
    }
    const storage = (base) =>
        Object.fromEntries(
            storageNames.map((name, i) => [name, safe(w(base + i * 8))]),
        );
    const storageCount = safe(w(88)),
        storageDropped = safe(w(96));
    if (
        storageCount > 256 ||
        BigInt(storageCount + storageDropped) !== bytes.readBigUInt64LE(16)
    )
        throw new Error("Invalid GC storage sample count");
    const snapshots = [];
    if (bytes.length >= offset + attributionBytes + storageBytes) {
        for (let i = 0; i < storageCount; i++) {
            const base = attributionBytes + i * 424;
            snapshots.push({
                epoch: w(base).toString(),
                before: storage(base + 8),
                after: storage(base + 216),
            });
        }
    }
    const finalStorage = storage(672);
    const byEpoch = snapshots.map(({ epoch }) => {
        const e = BigInt(epoch);
        let firstMarked = 0,
            repeatedlyMarked = 0,
            diedUnmarked = 0,
            diedAfterSurvival = 0;
        for (const sample of samples) {
            const birth = BigInt(sample.birthEpoch),
                death =
                    sample.deathEpoch === null
                        ? null
                        : BigInt(sample.deathEpoch);
            if (death === e) {
                if (sample.markCount) diedAfterSurvival++;
                else diedUnmarked++;
            } else if (birth < e && (death === null || death > e)) {
                if (birth + 1n === e) firstMarked++;
                else repeatedlyMarked++;
            }
        }
        return {
            epoch,
            firstMarked,
            repeatedlyMarked,
            diedUnmarked,
            diedAfterSurvival,
        };
    });
    return {
        storage: {
            sampleCount: storageCount,
            droppedSamples: storageDropped,
            final: finalStorage,
            collections: snapshots,
        },
        reservedBytes:
            finalStorage.chunkReservedBytes +
            finalStorage.activeLargeReservedBytes +
            finalStorage.cachedLargeReservedBytes +
            finalStorage.generatorLiveBytes +
            finalStorage.generatorPooledBytes,
        externallyOwnedBytes: finalStorage.sharedAllocationBytes,
        allocations: {
            totalCount,
            unknownSiteCount: safe(w(120)),
            requestedBytes,
            headerBytes: totalCount * 40,
            alignedBytes,
            accountedBytes,
            classSlackBytes: accountedBytes - alignedBytes,
            byKind,
        },
        survival: {
            sampleCount,
            droppedSamples: dropped,
            accuracy: dropped
                ? "retained-prefix-only"
                : "exact-recorded-allocations",
            byEpoch,
            samples,
        },
        allocationLatency: {
            sampleCount: latencyCount,
            droppedSamples: latencyDropped,
            invalidTimings,
            percentileAccuracy:
                invalidTimings || !frequency || clockFailures
                    ? "invalid-clock"
                    : latencyDropped
                      ? "retained-prefix-only"
                      : "exact-recorded-ticks",
            statisticsNs: statistics(
                latencies.flatMap((s) =>
                    s.durationNs === null ? [] : [s.durationNs],
                ),
            ),
            sweepStatisticsNs: statistics(
                latencies.flatMap((s) =>
                    s.sweepNs === null ? [] : [s.sweepNs],
                ),
            ),
            samples: latencies,
        },
    };
}
