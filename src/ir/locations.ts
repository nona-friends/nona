import type { FunctionIR, Operation } from "./model.js";
import { liveFloor, type BlockLiveness } from "./liveness.js";

/** Frame locations of a function's IR slots: slots with disjoint live ranges share one. */
export interface SlotLocations {
    /** Location of every slot, indexed by slot number. */
    readonly location: readonly number[];
    /** Number of distinct locations. */
    readonly count: number;
}

/** Slots an operation writes. */
export function destinations(operation: Operation): number[] {
    const dests: number[] = [];
    if ("dest" in operation) dests.push(operation.dest);
    if (operation.kind === "getIterator")
        dests.push(operation.iterator, operation.next);
    if (operation.kind === "iteratorStep") dests.push(operation.done);
    if (operation.kind === "yieldDelegated") dests.push(operation.mode);
    return dests;
}

/** Assign frame locations to the slots of a function.
 *
 * The lowering gives every temporary a fresh slot, so a function's frame
 * holds one 16-byte Value per expression it ever evaluates and the prologue
 * zeroes all of them on every call. Most of those slots are dead the moment
 * the next operation runs. Two slots interfere when one is written while the
 * other is live; slots that never interfere can share a frame location. The
 * written slot interferes with every slot live before the operation as well,
 * so a destination never aliases an operand of the same operation and the
 * runtime may write its result before it finishes reading its inputs.
 *
 * Parameters and the error slots of exception handlers are written by the
 * prologue or by the runtime's unwinder rather than by an operation, so they
 * keep locations of their own. */
export function assignLocations(
    fn: FunctionIR,
    liveness: ReadonlyMap<number, BlockLiveness>,
): SlotLocations {
    // A bounded bit matrix avoids two Set entries per interference edge.
    // Keep sparse storage for large functions (at most 512 KiB per matrix).
    const n = fn.slotCount,
        words = Math.ceil(n / 32);
    const bits = n <= 2048 ? new Uint32Array(n * words) : undefined;
    const edges = bits
        ? []
        : Array.from({ length: n }, () => new Set<number>());
    const link = (x: number, y: number) => {
        if (x === y) return;
        if (bits) {
            const a = x * words + (y >>> 5),
                b = y * words + (x >>> 5);
            bits[a] = bits[a]! | (1 << (y & 31));
            bits[b] = bits[b]! | (1 << (x & 31));
        } else {
            edges[x]!.add(y);
            edges[y]!.add(x);
        }
    };
    // Parameters, and every local of a function whose locals are always live
    // (liveness.ts liveFloor), keep locations of their own.
    const pinned = new Set<number>(),
        floor = liveFloor(fn);
    for (let i = 0; i < Math.max(fn.parameterCount, floor); i++) pinned.add(i);
    const order: number[] = [];
    for (const block of fn.blocks) {
        const before = liveness.get(block.id)!.before;
        for (const [index, op] of block.operations.entries()) {
            if (op.kind === "pushHandler") pinned.add(op.error);
            const dests = destinations(op);
            for (const d of dests) {
                if (d < floor) continue;
                order.push(d);
                for (const s of before[index]!) link(d, s);
                for (const e of dests) link(d, e);
            }
        }
    }
    const location: number[] = new Array(n).fill(-1);
    let count = 0;
    // Pinned slots first, each at its own location that no other slot may take.
    for (const slot of pinned) location[slot] = count++;
    // Preserve first-write order and visit any remaining slots numerically.
    // A slot's own index plus one stamps the locations used by its neighbors.
    const firstShared = count,
        taken = new Uint32Array(n);
    for (let i = 0; i < order.length + n; i++) {
        const slot = i < order.length ? order[i]! : i - order.length;
        if (location[slot]! >= 0) continue;
        const stamp = slot + 1;
        if (bits) {
            for (let w = 0; w < words; w++) {
                let mask = bits[slot * words + w]!;
                while (mask) {
                    const other = w * 32 + 31 - Math.clz32(mask & -mask);
                    const assigned = location[other]!;
                    if (assigned >= 0) taken[assigned] = stamp;
                    mask &= mask - 1;
                }
            }
        } else {
            for (const other of edges[slot]!) {
                const assigned = location[other]!;
                if (assigned >= 0) taken[assigned] = stamp;
            }
        }
        let candidate = firstShared;
        while (taken[candidate] === stamp) candidate++;
        location[slot] = candidate;
        if (candidate >= count) count = candidate + 1;
    }
    return { location, count };
}
