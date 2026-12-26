import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import type { ProfileSpan } from "./ir/model.js";
import {
    diagnosticLayoutId,
    maxProfileBytes,
    nativeBuildId,
    type NativeProfileMap,
    type ProfileDiagnostics,
    type ProfileMap,
    type ProfileSite,
} from "./ir/profile.js";
import {
    readCacheEvents,
    readCacheEventVersion,
} from "./runtime/read-cache-layout.js";
import { getTarget } from "./target.js";
import { nonaVersion } from "./version.js";

const unknown = 0xffffffff;

interface Counter {
    site: ProfileSite;
    target: number;
    count: bigint;
    lastEpoch?: bigint;
}

function check(ok: unknown, message: string): asserts ok {
    if (!ok) throw new Error("Invalid profile: " + message);
}
function fields(value: unknown, allowed: string[], where: string) {
    check(
        value &&
            typeof value === "object" &&
            !Array.isArray(value) &&
            Object.keys(value).every((k) => allowed.includes(k)),
        "unexpected fields in " + where,
    );
}
function uint(n: number) {
    return Number.isInteger(n) && n >= 0 && n <= unknown;
}
function digest(s: string) {
    return typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
}

// V1 encodes the three effective switches only in the build hash. Try the
// eight possible prefixes without reserializing the (potentially large) map.
function verifyIdentity({
    version,
    target,
    digests,
    sites,
    buildId,
    nativeTargets,
}: NativeProfileMap) {
    const suffix = JSON.stringify({ version, target, digests, sites }).slice(1);
    for (const inline of [true, false])
        for (const arrayPipelines of [true, false])
            for (const module of [false, true]) {
                const prefix = JSON.stringify({
                    nonaVersion,
                    options: { inline, arrayPipelines, module },
                }).slice(0, -1);
                const irId = createHash("sha256")
                    .update(prefix + ",")
                    .update(suffix)
                    .digest("hex");
                if (nativeBuildId(irId, nativeTargets) === buildId) return;
            }
    throw new Error(
        "Profile build ID does not match the map. Use the reader from the compiler build that produced it.",
    );
}

function validateSites(map: ProfileMap) {
    const { sites, digests } = map;
    check(Array.isArray(sites) && sites.length, "missing sites");
    const functions = sites.filter((s) => s?.kind === "entry").length;
    const fn = (n: number) => uint(n) && n < functions;
    const span = (s: ProfileSpan) =>
        uint(s.script) &&
        s.script < digests.length &&
        uint(s.start) &&
        uint(s.end) &&
        s.start <= s.end;
    const common = [
        "id",
        "owner",
        "block",
        "kind",
        "script",
        "start",
        "end",
        "inline",
    ];
    let owner = -1;
    for (const [id, s] of sites.entries()) {
        const where = "site " + id;
        check(
            s?.id === id && uint(s.block) && span(s),
            "bad ID, block or span at " + where,
        );
        check(Array.isArray(s.inline), "missing inline chain at " + where);
        for (const frame of s.inline) {
            fields(frame, ["script", "start", "end", "target"], where);
            check(
                span(frame) && fn(frame.target),
                "invalid inline frame at " + where,
            );
        }
        switch (s.kind) {
            case "entry":
                fields(s, common, where);
                check(!s.inline.length, "inlined entry at " + where);
                owner++;
                break;
            case "call":
                fields(s, [...common, "before", "expected"], where);
                check(
                    uint(s.before) &&
                        (s.expected === undefined || fn(s.expected)),
                    "invalid call position or target at " + where,
                );
                break;
            case "read":
                fields(s, [...common, "before"], where);
                check(uint(s.before), "invalid read position at " + where);
                break;
            case "inline":
                fields(
                    s,
                    [...common, "target", "to" in s ? "to" : "before"],
                    where,
                );
                check(
                    fn(s.target) && uint("to" in s ? s.to : s.before),
                    "invalid inline target or position at " + where,
                );
                break;
            case "fallback":
            case "backedge":
                fields(s, [...common, "to"], where);
                check(uint(s.to), "bad edge at " + where);
                break;
            default:
                throw new Error("Unknown profile operation at " + where);
        }
        check(
            s.owner === owner && fn(owner),
            "invalid function owner at " + where,
        );
    }
    return functions;
}

function parseMap(bytes: Uint8Array, capacity: number, expected?: string) {
    let raw: NativeProfileMap & {
        diagnostics?: ProfileDiagnostics & { layoutId: string };
    };
    try {
        raw = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
    } catch {
        throw new Error("Invalid profile map. Expected UTF-8 JSON.");
    }
    fields(
        raw,
        [
            "version",
            "target",
            "digests",
            "sites",
            "buildId",
            "nativeTargets",
            "diagnostics",
        ],
        "map",
    );
    const { diagnostics, ...map } = raw;
    check(map.version === 1, "unsupported map version");
    check(getTarget(map.target), "unsupported native target");
    check(
        Array.isArray(map.digests) &&
            map.digests.length &&
            map.digests.every(digest),
        "invalid source digests",
    );
    check(
        digest(map.nativeTargets) &&
            digest(map.buildId) &&
            (expected === undefined || map.buildId === expected),
        "missing or mismatched build ID",
    );
    const functions = validateSites(map);
    verifyIdentity(map);
    if (diagnostics !== undefined) {
        fields(
            diagnostics,
            ["version", "epochs", "cache", "layoutId"],
            "diagnostics",
        );
        check(
            diagnostics.version === 1 &&
                typeof diagnostics.epochs === "boolean",
            "unsupported diagnostics version or epoch flag",
        );
        const cache = diagnostics.cache;
        if (cache !== undefined) {
            fields(cache, ["version", "sites", "omitted"], "cache");
            check(
                cache.version === readCacheEventVersion,
                "unsupported cache event version",
            );
            check(
                Array.isArray(cache.sites) &&
                    cache.sites.length <= capacity &&
                    uint(cache.omitted) &&
                    (!cache.omitted || cache.sites.length === capacity),
                "invalid cache record count",
            );
            for (const id of cache.sites)
                check(
                    uint(id) && map.sites[id]?.kind === "read",
                    "invalid cache site reference",
                );
        }
        check(
            diagnostics.layoutId ===
                diagnosticLayoutId(map.buildId, capacity, diagnostics),
            "diagnostic layout does not match build or cache order",
        );
    }
    check(
        diagnostics?.cache || !map.sites.some((s) => s.kind === "read"),
        "missing cache diagnostics",
    );
    return { map, functions, diagnostics };
}

function validTarget(site: ProfileSite, target: number, functions: number) {
    switch (site.kind) {
        case "entry":
            return target === site.owner;
        case "inline":
            return target === site.target;
        case "call":
            return target < functions || target >= 0x80000000;
        case "read":
            return false;
        default:
            return target === unknown;
    }
}

/** Decode a complete file. A successful read can still report counter loss. */
export function decodeProfile(bytes: Uint8Array, expectedBuildId?: string) {
    check(
        bytes.length >= 16 && bytes.length <= maxProfileBytes,
        "truncated header or file exceeds 64 MiB",
    );
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    check(
        new TextDecoder().decode(bytes.subarray(0, 8)) === "NONAPRF1",
        "bad magic or unsupported file version",
    );
    const start = 16 + data.getUint32(8, true);
    const capacity = data.getUint32(12, true);
    check(
        capacity && capacity <= 65536 && !(capacity & (capacity - 1)),
        "invalid capacity",
    );
    const epochs = start + 16 + capacity * 16;
    check(epochs <= bytes.length, "truncated map or counter table");
    const { map, functions, diagnostics } = parseMap(
        bytes.subarray(16, start),
        capacity,
        expectedBuildId,
    );
    const cache = diagnostics?.cache;
    const cacheStart = epochs + (diagnostics?.epochs ? (capacity + 1) * 8 : 0);
    const size =
        cacheStart + (cache?.sites.length ?? 0) * readCacheEvents.length * 8;
    check(
        size === bytes.length,
        "truncated or trailing data, expected " + size + " bytes",
    );
    const u64 = (p: number) => data.getBigUint64(p, true);
    const dropped = u64(start);
    check(
        u64(start + 8) === (dropped ? 1n : 0n),
        "overflow flag disagrees with dropped events",
    );
    const finalEpoch = diagnostics?.epochs ? u64(cacheStart - 8) : undefined;
    check(finalEpoch !== 0n, "invalid final GC epoch");
    const rows: Counter[] = [];
    const seen = new Set<bigint>();
    let recorded = 0n;
    for (let i = 0; i < capacity; i++) {
        const p = start + 16 + i * 16;
        const key = u64(p),
            count = u64(p + 8);
        const lastEpoch =
            finalEpoch !== undefined ? u64(epochs + i * 8) : undefined;
        if (!key) {
            check(!count && !lastEpoch, "data in empty bucket " + i);
            continue;
        }
        check(
            count && !seen.has(key),
            "zero or duplicate counter in bucket " + i,
        );
        seen.add(key);
        const site = map.sites[data.getUint32(p + 4, true) - 1];
        const target = data.getUint32(p, true);
        check(
            site && validTarget(site, target, functions),
            "bad site or target in bucket " + i,
        );
        check(
            lastEpoch === undefined || (lastEpoch && lastEpoch <= finalEpoch!),
            "bad GC epoch in bucket " + i,
        );
        rows.push({ site, target, count, lastEpoch });
        recorded += count;
    }
    check(rows.length, "empty counter table");
    // Without a saturated counter, a failed probe needs a full probe window.
    check(
        !dropped ||
            rows.length >= Math.min(capacity, 16) ||
            rows.some((r) => r.count === 0xffffffffffffffffn),
        "dropped events without probe exhaustion or saturation",
    );
    let cursor = cacheStart;
    const reads = cache?.sites.map((id) => {
        const events: Record<string, bigint> = {};
        for (const event of readCacheEvents) {
            events[event] = u64(cursor);
            cursor += 8;
        }
        return { site: map.sites[id]!, events };
    });
    const omitted = cache?.omitted ?? 0;
    return {
        map,
        capacity,
        recorded,
        dropped,
        complete: !dropped && !omitted,
        rows,
        finalEpoch,
        reads,
        omitted,
    };
}

export type Profile = ReturnType<typeof decodeProfile>;

export function readProfile(path: string, expectedBuildId?: string): Profile {
    let bytes;
    try {
        const stat = statSync(path);
        if (!stat.isFile() || stat.size > maxProfileBytes) throw new Error();
        bytes = readFileSync(path);
    } catch {
        throw new Error(
            "Cannot read profile. Supply an existing profile-*.bin file up to 64 MiB.",
        );
    }
    return decodeProfile(bytes, expectedBuildId);
}

function descending(a: bigint, b: bigint) {
    return a === b ? 0 : a > b ? -1 : 1;
}

/** Rank by site total, retaining the individual attempted call targets. */
export function topSites(profile: Profile, limit = 20) {
    check(
        Number.isSafeInteger(limit) && limit > 0,
        "--top requires a positive integer",
    );
    const {
        map,
        capacity,
        recorded,
        dropped,
        complete,
        rows,
        finalEpoch,
        reads,
        omitted,
    } = profile;
    type Ranked = {
        site: ProfileSite;
        count: bigint;
        targets: Omit<Counter, "site">[];
    };
    const groups = new Map<number, Ranked>();
    for (const { site, ...row } of rows) {
        const group = groups.get(site.id) ?? { site, count: 0n, targets: [] };
        group.count += row.count;
        group.targets.push(row);
        groups.set(site.id, group);
    }
    const rank = (
        a: Pick<Ranked, "site" | "count">,
        b: Pick<Ranked, "site" | "count">,
    ) => descending(a.count, b.count) || a.site.id - b.site.id;
    const sites = [...groups.values()].sort(rank).slice(0, limit);
    for (const group of sites)
        group.targets.sort(
            (a, b) => descending(a.count, b.count) || a.target - b.target,
        );
    // Several physical caches can implement the same optimized operation.
    const caches = new Map<
        number,
        { site: ProfileSite; count: bigint; events: Record<string, bigint> }
    >();
    for (const { site, events } of reads ?? []) {
        const group = caches.get(site.id) ?? { site, count: 0n, events: {} };
        group.count += events.reads!;
        for (const event of readCacheEvents)
            group.events[event] = (group.events[event] ?? 0n) + events[event]!;
        caches.set(site.id, group);
    }
    return {
        version: map.version,
        buildId: map.buildId,
        target: map.target,
        digests: map.digests,
        capacity,
        complete,
        recorded,
        dropped,
        finalEpoch: finalEpoch ?? null,
        sites,
        omitted,
        reads: reads ? [...caches.values()].sort(rank).slice(0, limit) : null,
    };
}
