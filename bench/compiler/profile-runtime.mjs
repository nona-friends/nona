// Diagnostic builds only. No serialization or file I/O occurs inside a span.
import { appendFileSync } from "node:fs";
// instrumentBuild binds this private protocol to the measured compiler revision.
const nativeFields = [];
const nativeCounterMode = null;

function nativeSnapshot() {
    if (
        typeof globalThis.__nonaMemoryDiagnostic === "function" &&
        nativeFields.length
    ) {
        const words = (nativeSnapshot.words ??= new Uint32Array(
            nativeFields.length * 2,
        ));
        globalThis.__nonaMemoryDiagnostic(words, nativeCounterMode);
        const values = {};
        for (let i = 0; i < nativeFields.length; i++)
            values[nativeFields[i]] =
                words[i * 2] + words[i * 2 + 1] * 4294967296;
        return {
            kind: "native-cumulative",
            counters: {
                managedRequestedBytes: values.managedRequestedTotal,
                nativeRequestedBytes: values.nativeRequestedTotal,
                managedAllocations: values.managedAllocations,
                nativeAllocations: values.nativeAllocations,
                builderCopiedBytes: values.builderCopied,
                finalCopiedBytes: values.finalCopied,
                gcCollections: values.gcCollections,
            },
            gauges: {
                managedAccountedBytes: values.managedAccounted,
                nativeRequestedBytes: values.nativeRequested,
                mappedBytes: values.mapped,
            },
        };
    }
    const memory = process.memoryUsage();
    return {
        kind:
            process.release?.name === "node"
                ? "node-memory-usage"
                : "host-memory-usage",
        counters: {}, // Node exposes no synchronous cumulative allocation/GC counters.
        gauges: {
            rssBytes: memory.rss,
            heapUsedBytes: memory.heapUsed,
            heapTotalBytes: memory.heapTotal,
            externalBytes: memory.external,
            arrayBuffersBytes: memory.arrayBuffers,
        },
    };
}

function isIR(fn) {
    return (
        typeof fn?.id === "string" &&
        Array.isArray(fn.blocks) &&
        typeof fn.slotCount === "number"
    );
}
function shape(fn) {
    if (!isIR(fn)) return null;
    let operations = 0,
        numeric = 0,
        int32 = 0,
        uint32 = 0;
    for (const b of fn.blocks)
        for (const op of b.operations) {
            operations++;
            if (op.numeric) numeric++;
            if (op.int32) int32++;
            if (op.uint32) uint32++;
        }
    return {
        blocks: fn.blocks.length,
        operations,
        slots: fn.slotCount,
        numeric,
        int32,
        uint32,
        representations: fn.representations?.length ?? 0,
        unboxed: (fn.representations ?? []).reduce(
            (n, r) => n + r.unboxed.length,
            0,
        ),
    };
}

// Injectable dependencies keep accounting tests independent of clock/GC noise.
export function createProfiler({
    enabled,
    write,
    clock = () => Date.now(),
    snapshot = nativeSnapshot,
    limit = 100000,
}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000000)
        limit = 100000;
    const stack = [],
        records = [];
    let serial = 0,
        previous = 0,
        dropped = 0,
        overflow = 0,
        failed = false;
    const now = () => (previous = Math.max(previous, clock()));
    function flush() {
        if (!records.length && !dropped) return;
        try {
            // Write bounded chunks only after the outermost measured span ends.
            // Mark omissions first: losing a final marker after balanced records
            // must never make an incomplete profile appear complete.
            if (dropped)
                write(
                    JSON.stringify({
                        event: "truncated",
                        dropped,
                        ms: records[0]?.ms ?? now(),
                    }) + "\n",
                );
            for (let i = 0; i < records.length; i += 256)
                write(
                    records
                        .slice(i, i + 256)
                        .map((r) => JSON.stringify(r))
                        .join("\n") + "\n",
                );
        } catch {
            failed = true;
        } // Diagnostics must preserve compiler returns/exceptions.
        records.length = 0;
        dropped = 0;
    }
    function enter(phase, category = "phase", fn, context) {
        if (failed || !enabled()) return 0;
        if (overflow || records.length >= limit * 2) {
            dropped++;
            overflow++;
            return -1;
        }
        try {
            const parent = stack.length ? stack[stack.length - 1] : null;
            const diagnostic =
                category === "diagnostic-analysis" || !!parent?.diagnostic;
            if (diagnostic) {
                phase = "diagnostic:" + phase;
                category = "diagnostic-analysis";
            }
            const source = context ?? parent?.source ?? "";
            const identity = isIR(fn)
                ? {
                      id: fn.id.replace("js.regexpVm.", "js."),
                      name: fn.name,
                      script: (fn.id.startsWith("js.regexpVm.")
                          ? "<runtime-prelude>"
                          : fn.origin?.script || source
                      ).replaceAll("\\", "/"),
                      start: fn.origin?.start ?? fn.source?.start ?? null,
                      end: fn.source?.end ?? null,
                  }
                : (parent?.identity ?? null);
            const span = {
                event: "begin",
                id: ++serial,
                parent: parent?.id ?? 0,
                phase,
                category,
                identity,
                source,
                input: shape(fn),
                emittedId: isIR(fn) ? fn.id : undefined,
                memory: snapshot(),
                ms: now(),
            };
            records.push(span);
            stack.push({
                id: span.id,
                diagnostic,
                source,
                identity,
                counters: {},
                reasons: {},
                result: undefined,
                returned: false,
                status: "ok",
            });
            return span.id;
        } catch {
            failed = true;
            return 0;
        }
    }
    function count(site) {
        if (failed || overflow || !stack.length) return;
        const counters = stack[stack.length - 1].counters;
        counters[site] = (counters[site] ?? 0) + 1;
    }
    function reason(site) {
        if (failed || overflow || !stack.length) return;
        const reasons = stack[stack.length - 1].reasons;
        reasons[site] = (reasons[site] ?? 0) + 1;
    }
    function returned(id, value, reasonSite) {
        if (id > 0 && !failed) {
            let index = stack.length - 1;
            while (index >= 0 && stack[index].id !== id) index--;
            if (index < 0) return value;
            const top = stack[index];
            top.result = value;
            top.returned = true;
            if (reasonSite)
                top.reasons[reasonSite] = (top.reasons[reasonSite] ?? 0) + 1;
        }
        return value;
    }
    function threw(id) {
        if (id > 0 && !failed && stack.at(-1)?.id === id)
            stack[stack.length - 1].status = "throw";
    }
    function detail(id, value) {
        if (id > 0 && !failed && stack.at(-1)?.id === id)
            stack[stack.length - 1].detail = value;
    }
    function exit(id, input) {
        if (id === -1) {
            overflow--;
            return;
        }
        if (!id || failed) return;
        try {
            const ms = now(),
                memory = snapshot(),
                top = stack.pop();
            if (!top || top.id !== id) {
                failed = true;
                return;
            }
            records.push({
                event: "end",
                id,
                ms,
                memory,
                status: top.status,
                output: shape(top.result),
                counters: top.counters,
                reasons: top.reasons,
                detail: top.detail,
                outcome:
                    top.status === "throw"
                        ? "exception"
                        : isIR(input) && isIR(top.result)
                          ? input === top.result
                              ? "unchanged-identity"
                              : "returned-new-ir"
                          : top.returned
                            ? "returned"
                            : "completed",
            });
            // Do not retain whole IR graphs until flush.
            top.result = undefined;
            if (!stack.length) flush();
        } catch {
            failed = true;
        }
    }
    return { enter, exit, count, reason, returned, threw, detail, flush };
}

const profiler = createProfiler({
    enabled: () => !!process.env.NONA_PROFILE,
    write: (text) => appendFileSync(process.env.NONA_PROFILE, text),
    limit: Number(process.env.NONA_PROFILE_LIMIT || 100000),
});
export const profileEnter = profiler.enter;
export const profileExit = profiler.exit;
export const profileCount = profiler.count;
export const profileReason = profiler.reason;
export const profileReturn = profiler.returned;
export const profileThrow = profiler.threw;
export const profileDetail = profiler.detail;
export function profileCall(phase, category, operation, input) {
    const id = profileEnter(phase, category, input);
    try {
        return operation();
    } catch (error) {
        profileThrow(id);
        throw error;
    } finally {
        profileExit(id);
    }
}
export function profileIO(phase, operation) {
    return profileCall(phase, "io", operation);
}
