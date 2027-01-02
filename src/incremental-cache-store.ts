/** Node-only persistence. No frontend/backend imports or compiler integration. */
import { randomUUID } from "node:crypto";
import {
    closeSync,
    fstatSync,
    fsyncSync,
    lstatSync,
    mkdirSync,
    openSync,
    opendirSync,
    readSync,
    renameSync,
    rmdirSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { cacheReadFailure, defaultCacheDirectory } from "./cache.js";
import {
    decodeStageValue,
    encodeStageValue,
} from "./incremental-cache-codec.js";
import {
    sourceContentHash,
    stageCacheKey,
    stageDescriptor,
    stageInvalidations,
} from "./incremental-cache-keys.js";
import {
    stageSchemas,
    type CacheLookup,
    type CacheStage,
    type InvalidationReason,
    type StageCache,
    type StageRequest,
    type StageStatistics,
} from "./incremental-cache.js";

const storageSchema = 1;
const defaultMaxEntryBytes = 64 * 1024 * 1024;
const day = 24 * 60 * 60 * 1000;
const entryName = /^[0-9a-f]{64}\.entry$/;
const temporaryName = /^[0-9a-f]{64}\.[0-9a-f-]{36}\.tmp$/;

export interface CleanupOptions {
    /** Best-effort byte budget for the scanned batch, not a global disk quota. */
    maxBytes?: number;
    maxAgeMs?: number;
    maxScanned?: number;
    maxRemoved?: number;
}
export interface CleanupResult {
    scanned: number;
    removed: number;
    bytesRemoved: number;
    incomplete: boolean;
}
export interface FileStageCache extends StageCache {
    entryPath(request: StageRequest): string;
    cleanup(options?: CleanupOptions): CleanupResult;
}
export interface FileStageCacheOptions {
    directory?: string;
    enabled?: boolean;
    maxEntryBytes?: number;
}

export function fileStageCache(
    options: FileStageCacheOptions = {},
): FileStageCache {
    const directory =
        options.directory ?? join(defaultCacheDirectory(), "stages-v1");
    const enabled = options.enabled ?? process.env.NONA_CACHE !== "0";
    const maxEntryBytes = options.maxEntryBytes ?? defaultMaxEntryBytes;
    if (!Number.isSafeInteger(maxEntryBytes) || maxEntryBytes < 1)
        throw new Error("Invalid entry byte limit");
    const stages = Object.keys(stageSchemas) as CacheStage[];
    const statistics = Object.fromEntries(
        stages.map((stage) => [
            stage,
            {
                hits: 0,
                misses: 0,
                bypasses: 0,
                reasons: {},
                bytesRead: { source: 0, metadata: 0, cache: 0 },
            },
        ]),
    ) as Record<CacheStage, StageStatistics>;
    const pathForKey = (stage: CacheStage, key: string) =>
        join(directory, stage, key + ".entry", "entry.json");
    const entryPath = (request: StageRequest) =>
        pathForKey(request.stage, stageCacheKey(request));
    let cleanupOffset = 0;

    function readEntry(
        path: string,
        stats: StageStatistics,
    ): { data: string } | { reason: InvalidationReason } {
        let fd: number | undefined;
        try {
            fd = openSync(path, "r");
            const stat = fstatSync(fd);
            if (!stat.isFile()) return { reason: "inaccessible" };
            if (stat.size > maxEntryBytes) return { reason: "oversized" };
            const buffer = Buffer.alloc(stat.size + 1);
            let length = 0;
            while (length < buffer.length) {
                const n = readSync(
                    fd,
                    buffer,
                    length,
                    buffer.length - length,
                    null,
                );
                stats.bytesRead.cache += n;
                if (!n) break;
                length += n;
            }
            if (length !== stat.size) return { reason: "corrupt" };
            return { data: buffer.toString("utf8", 0, length) };
        } catch (error) {
            return {
                reason: cacheReadFailure(path, error),
            };
        } finally {
            if (fd !== undefined) {
                try {
                    closeSync(fd);
                } catch {
                    /* best effort */
                }
            }
        }
    }

    const store: FileStageCache = {
        enabled,
        entryPath,
        bypass(stage, reason) {
            const stats = statistics[stage];
            stats.bypasses++;
            stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
        },
        get<T>(
            request: StageRequest,
            validate: (value: unknown) => value is T,
            previous?: StageRequest,
            validationFailure:
                "payload-invalid" | "resolution-changed" = "payload-invalid",
        ): CacheLookup<T> {
            const descriptor = stageDescriptor(request),
                key = sourceContentHash(descriptor),
                path = pathForKey(request.stage, key),
                stats = statistics[request.stage];
            const miss = (reason: InvalidationReason): CacheLookup<T> => {
                if (
                    [
                        "corrupt",
                        "incompatible",
                        "payload-invalid",
                        "resolution-changed",
                    ].includes(reason)
                ) {
                    // A concurrent cleanup/republication may turn this into an extra
                    // miss, but can never expose a partial or mismatched payload.
                    try {
                        unlinkSync(path);
                        rmdirSync(dirname(path));
                    } catch {
                        /* best effort */
                    }
                }
                const changes = previous
                    ? stageInvalidations(previous, request)
                    : [];
                for (const cause of new Set([reason, ...changes]))
                    stats.reasons[cause] = (stats.reasons[cause] ?? 0) + 1;
                if (reason === "disabled") stats.bypasses++;
                else stats.misses++;
                return {
                    status: reason === "disabled" ? "bypass" : "miss",
                    key,
                    reason: changes[0] ?? reason,
                };
            };
            if (!enabled) return miss("disabled");
            const read = readEntry(path, stats);
            if ("reason" in read) return miss(read.reason);
            try {
                const entry = JSON.parse(read.data);
                if (
                    !entry ||
                    entry.magic !== "NONASTAGE" ||
                    typeof entry.storage !== "number" ||
                    typeof entry.schema !== "number"
                )
                    return miss("corrupt");
                if (
                    entry.storage !== storageSchema ||
                    entry.schema !== stageSchemas[request.stage]
                )
                    return miss("incompatible");
                if (
                    Object.keys(entry).sort().join() !==
                        "descriptor,digest,magic,payload,schema,storage" ||
                    typeof entry.payload !== "string" ||
                    typeof entry.digest !== "string"
                )
                    return miss("corrupt");
                if (entry.descriptor !== descriptor)
                    return miss("incompatible");
                if (sourceContentHash(entry.payload) !== entry.digest)
                    return miss("corrupt");
                const value = decodeStageValue(entry.payload);
                try {
                    if (!validate(value)) return miss(validationFailure);
                } catch {
                    return miss("payload-invalid");
                }
                stats.hits++;
                return { status: "hit", key, value };
            } catch {
                return miss("corrupt");
            }
        },
        set(request, value) {
            if (!enabled) return false;
            const descriptor = stageDescriptor(request),
                key = sourceContentHash(descriptor),
                target = dirname(pathForKey(request.stage, key)),
                parent = join(directory, request.stage),
                temporary = join(parent, key + "." + randomUUID() + ".tmp");
            let fd: number | undefined;
            try {
                const payload = encodeStageValue(
                    value,
                    request.stage === "lowering" ||
                        request.stage === "optimization" ||
                        request.stage === "emitted-fragments"
                        ? "compact"
                        : "original",
                );
                const data = JSON.stringify({
                    magic: "NONASTAGE",
                    storage: storageSchema,
                    schema: stageSchemas[request.stage],
                    descriptor,
                    digest: sourceContentHash(payload),
                    payload,
                });
                if (Buffer.byteLength(data) > maxEntryBytes) return false;
                mkdirSync(parent, { recursive: true });
                mkdirSync(temporary);
                fd = openSync(join(temporary, "entry.json"), "wx", 0o600);
                writeFileSync(fd, data);
                fsyncSync(fd);
                closeSync(fd);
                fd = undefined;
                // A nonempty directory cannot be replaced by rename on either
                // Windows or POSIX. Remove only empty remnants of interrupted cleanup.
                try {
                    rmdirSync(target);
                } catch {
                    /* absent or immutable entry */
                }
                renameSync(temporary, target);
                return true;
            } catch {
                return false;
            } finally {
                if (fd !== undefined) {
                    try {
                        closeSync(fd);
                    } catch {
                        /* best effort */
                    }
                }
                try {
                    unlinkSync(join(temporary, "entry.json"));
                } catch {
                    /* absent, inaccessible or already cleaned */
                }
                try {
                    rmdirSync(temporary);
                } catch {
                    /* best effort */
                }
            }
        },
        recordRead(stage, kind, bytes) {
            if (!Number.isSafeInteger(bytes) || bytes < 0)
                throw new Error("Invalid read byte count");
            statistics[stage].bytesRead[kind] += bytes;
        },
        statistics() {
            return Object.fromEntries(
                stages.map((stage) => [
                    stage,
                    {
                        ...statistics[stage],
                        reasons: { ...statistics[stage].reasons },
                        bytesRead: { ...statistics[stage].bytesRead },
                    },
                ]),
            ) as Record<CacheStage, StageStatistics>;
        },
        cleanup(cleanup = {}) {
            const result: CleanupResult = {
                scanned: 0,
                removed: 0,
                bytesRemoved: 0,
                incomplete: false,
            };
            if (!enabled) return result;
            const maxBytes = cleanup.maxBytes ?? 256 * 1024 * 1024,
                maxAgeMs = cleanup.maxAgeMs ?? 7 * day,
                maxScanned = cleanup.maxScanned ?? 512,
                maxRemoved = cleanup.maxRemoved ?? 64;
            for (const limit of [maxBytes, maxAgeMs, maxScanned, maxRemoved])
                if (!Number.isSafeInteger(limit) || limit < 0)
                    throw new Error("Invalid cleanup limit");
            const now = Date.now(),
                candidates: {
                    path: string;
                    size: number;
                    age: number;
                    temporary: boolean;
                }[] = [];
            let total = 0;
            // Rotate namespaces so a large parsing cache cannot starve other stages.
            const first = cleanupOffset++ % stages.length;
            for (let i = 0; i < stages.length; i++) {
                let handle: ReturnType<typeof opendirSync> | undefined;
                try {
                    handle = opendirSync(
                        join(directory, stages[(first + i) % stages.length]!),
                    );
                    for (;;) {
                        if (result.scanned >= maxScanned) {
                            result.incomplete = true;
                            break;
                        }
                        const entry = handle.readSync();
                        if (!entry) break;
                        result.scanned++;
                        const temporary = temporaryName.test(entry.name);
                        if (
                            (!entryName.test(entry.name) && !temporary) ||
                            !entry.isDirectory()
                        )
                            continue;
                        const path = join(
                                directory,
                                stages[(first + i) % stages.length]!,
                                entry.name,
                            ),
                            stat = lstatSync(path);
                        if (!stat.isDirectory()) continue;
                        let fileStat;
                        try {
                            fileStat = lstatSync(join(path, "entry.json"));
                        } catch {
                            /* interrupted creation or cleanup */
                        }
                        if (fileStat && !fileStat.isFile()) continue;
                        const size = fileStat?.size ?? 0;
                        const age = now - stat.mtimeMs;
                        if (temporary && age < day) continue;
                        candidates.push({
                            path,
                            size,
                            age,
                            temporary,
                        });
                        if (!temporary) total += size;
                    }
                } catch {
                    /* cleanup and publication may race; storage is best effort */
                } finally {
                    try {
                        handle?.closeSync();
                    } catch {
                        /* best effort */
                    }
                }
                if (result.incomplete) break;
            }
            candidates.sort((a, b) => b.age - a.age);
            for (const entry of candidates) {
                if (
                    !entry.temporary &&
                    entry.age <= maxAgeMs &&
                    total <= maxBytes
                )
                    continue;
                if (result.removed >= maxRemoved) {
                    result.incomplete = true;
                    break;
                }
                try {
                    try {
                        unlinkSync(join(entry.path, "entry.json"));
                    } catch (error) {
                        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                            throw error;
                    }
                    rmdirSync(entry.path);
                    result.removed++;
                    result.bytesRemoved += entry.size;
                    if (!entry.temporary) total -= entry.size;
                } catch {
                    /* an open reader on Windows or another cleaner may win */
                }
            }
            return result;
        },
    };
    return { ...store, snapshotWriter: store.set };
}
