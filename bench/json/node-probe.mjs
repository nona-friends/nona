// Imported only by the one-operation Node event worker.
import { performance, PerformanceObserver } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";

const phase = process.env.JSON_PHASE;
const gc = PerformanceObserver.supportedEntryTypes.includes("gc") ? [] : null;
const observer = gc
    ? new PerformanceObserver((list) => gc.push(...list.getEntries()))
    : null;
let startedAt, before, start;

export function begin() {
    observer?.observe({ entryTypes: ["gc"] });
    startedAt = Date.now();
    before = getHeapStatistics().total_allocated_bytes ?? null;
    start = performance.now();
}

export function end() {
    const finish = performance.now();
    const after = getHeapStatistics().total_allocated_bytes ?? null;
    const at = Date.now();
    // GC notifications can reach the observer after the synchronous work.
    // Allow native delivery and observer dispatch, then drain pending entries.
    // The parent uses the original performance timestamps for attribution.
    setImmediate(() => setImmediate(flush));
    function flush() {
        if (observer) {
            gc.push(...observer.takeRecords());
            observer.disconnect();
        }
        const node = {
            before,
            after,
            start,
            finish,
            gc:
                gc?.map(({ startTime, duration }) => ({
                    startTime,
                    duration,
                })) ?? null,
        };
        console.error(
            "@json-memory " +
                JSON.stringify({ event: "begin", phase, at: startedAt }),
        );
        console.error(
            "@json-memory " + JSON.stringify({ event: "end", phase, at, node }),
        );
    }
}
