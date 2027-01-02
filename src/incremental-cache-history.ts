/** Node-only, bounded, best-effort diagnostic receipts. Never used to accept hits. */
import {
    closeSync,
    fstatSync,
    mkdirSync,
    openSync,
    readSync,
    renameSync,
    rmdirSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultCacheDirectory } from "./cache.js";
import {
    sourceContentHash,
    stageDescriptor,
} from "./incremental-cache-keys.js";
import {
    fileStageCache,
    type FileStageCacheOptions,
} from "./incremental-cache-store.js";
import type { StageRequest } from "./incremental-cache.js";

const maxBytes = 4 * 1024 * 1024,
    maxRequests = 4096;
interface Receipt {
    id: string;
    request: StageRequest;
}

/** Stable identities where available; parsing/analysis without a source path use
 * an ordered language slot. Insertions can therefore lose diagnostic precision.
 */
function identity(request: StageRequest): string {
    const input = request.inputs as unknown as Record<string, unknown>;
    const flags = input.flags as Record<string, unknown>;
    const source = request.dependencies.entries.find(
        (e) => e.kind === "source",
    )?.identity;
    return JSON.stringify([
        request.stage,
        request.stage === "resolution"
            ? [input.requester, input.specifier, flags.kind]
            : (source ?? flags.unit ?? flags.id ?? input.language ?? "stage"),
    ]);
}

export function buildStageCache(
    buildIdentity: string,
    options: FileStageCacheOptions = {},
) {
    const store = fileStageCache(options);
    const enabled = options.enabled ?? process.env.NONA_CACHE !== "0";
    const directory =
        options.directory ?? join(defaultCacheDirectory(), "stages-v1");
    // History occupies a normal cleanup slot, with a disjoint content identity.
    const key = sourceContentHash("NONABUILD1\0" + buildIdentity);
    const path = join(directory, "parsing", key + ".entry", "entry.json");
    const previous = new Map<string, StageRequest>(),
        current: Receipt[] = [];
    const occurrences = new Map<string, number>();
    let evidenceBytesRead = 0;
    let previousText: string | undefined;
    let currentBytes = 128,
        full = false;
    if (enabled) {
        let fd: number | undefined;
        try {
            fd = openSync(path, "r");
            const stat = fstatSync(fd);
            if (stat.isFile() && stat.size <= maxBytes) {
                const buffer = Buffer.alloc(stat.size + 1);
                let n = 0,
                    read = 0;
                do {
                    read = readSync(fd, buffer, n, buffer.length - n, null);
                    n += read;
                } while (read && n < buffer.length);
                evidenceBytesRead = n;
                const text = buffer.toString("utf8", 0, n);
                const data = JSON.parse(text);
                if (
                    n === stat.size &&
                    data.magic === "NONABUILD" &&
                    data.version === 1 &&
                    Array.isArray(data.requests) &&
                    data.requests.length <= maxRequests
                ) {
                    for (const receipt of data.requests) {
                        if (typeof receipt.id !== "string")
                            throw Error("Invalid history identity");
                        stageDescriptor(receipt.request);
                        previous.set(receipt.id, receipt.request);
                    }
                    previousText = text;
                }
            }
        } catch {
            previous.clear();
        } finally {
            try {
                if (fd !== undefined) closeSync(fd);
            } catch {
                /* best effort */
            }
        }
    }
    return {
        ...store,
        supported: true,
        get<T>(
            request: StageRequest,
            validate: (value: unknown) => value is T,
            prior?: StageRequest,
            failure?: "payload-invalid" | "resolution-changed",
        ) {
            if (!enabled || full || current.length >= maxRequests)
                return store.get(request, validate, prior, failure);
            const base = identity(request),
                occurrence = occurrences.get(base) ?? 0;
            occurrences.set(base, occurrence + 1);
            const id = base + ":" + occurrence;
            const receipt = { id, request };
            currentBytes += Buffer.byteLength(JSON.stringify(receipt)) + 1;
            if (currentBytes <= maxBytes) current.push(receipt);
            else full = true;
            return store.get(
                request,
                validate,
                prior ?? previous.get(id),
                failure,
            );
        },
        evidenceBytesRead,
        flushHistory() {
            if (!enabled) return;
            let temporary: string | undefined;
            try {
                const data = JSON.stringify({
                    magic: "NONABUILD",
                    version: 1,
                    requests: current,
                });
                // Leave unchanged evidence alone, including any newer concurrent publication.
                if (data === previousText || Buffer.byteLength(data) > maxBytes)
                    return;
                temporary = join(
                    dirname(dirname(path)),
                    key + "." + randomUUID() + ".tmp",
                );
                mkdirSync(temporary, { recursive: true });
                writeFileSync(join(temporary, "entry.json"), data, {
                    flag: "wx",
                    mode: 0o600,
                });
                mkdirSync(dirname(path), { recursive: true });
                renameSync(join(temporary, "entry.json"), path);
                previousText = data;
            } catch {
                /* Evidence loss affects explanation only, including concurrent builds. */
            } finally {
                if (temporary !== undefined) {
                    try {
                        unlinkSync(join(temporary, "entry.json"));
                    } catch {
                        /* best effort */
                    }
                    try {
                        rmdirSync(temporary);
                    } catch {
                        /* best effort */
                    }
                }
            }
        },
    };
}
