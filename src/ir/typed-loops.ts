import {
    terminatorTargets,
    terminatorUse,
    type BlockIR,
    type FunctionIR,
    type Operation,
    type Terminator,
} from "./model.js";
import {
    matchCounter,
    matchStep,
    counterSnapshots,
    testedEntries,
    counterIndex,
    invariantIndex,
    transferIndex,
    type AffineIndex,
} from "./loop-analysis.js";
import { definitions } from "./copies.js";
import { numberStates } from "./numbers.js";
import {
    analyzeBlockLiveness,
    isLive,
    liveFloor,
    operationUses,
} from "./liveness.js";

/**
 * Loop versioning for typed array loops (#240, part 2). A counted loop
 *
 *     for (let i = start; i < bound; i += step) ... a[row * 8 + i] ...
 *
 * can use a checked copy for stable views. Analyze inner loops first, so
 * enclosing counters can be invariant inputs to each inner guard. Require
 * the same nonzero signed step everywhere, and prove that the successful
 * comparison still holds at every step and access. Reconstruct only exact
 * affine expressions locally or from one predecessor. Heap rises instead
 * prove a decreasing parent recurrence over the entire guarded view prefix.
 * The runtime checks entry values,
 * endpoints and byte spans before any effect. If any test fails control
 * enters the original header. Receivers are invariant slots or unmodified
 * script bindings, and bounds can also be header constants or lengths.
 *
 * Operations are whitelisted:
 * constants, copies, script binding loads and stores, dead-zone markers and
 * checks, the arithmetic, bitwise, comparison and conversion operators that call no
 * user code on primitives, element reads and writes of the receivers and
 * their `length`. A conversion of an object would call valueOf: the slots
 * and bindings such operands (and stored values) come from must hold
 * primitives when the loop is entered, which the guard checks too; inside
 * the loop they are only assigned results of whitelisted operations, which
 * are primitives. Calls, other property accesses, `in`, `instanceof`,
 * allocation, yield/await and exception handlers inside the loop disqualify
 * it.
 *
 * Temporaries that live only inside the loop are renamed in the copy (so a
 * constant keeps its single definition); every other slot is shared by both
 * versions, which leaves liveness and the stack maps as for any other code.
 */

const maxLoops = 8;
const maxBaseArguments = 16;
const maxLoopBlocks = 64;
const maxLoopOperations = 600;
const maxFunctionBlocks = 4000;
const coercing = new Set([
    "+",
    "-",
    "*",
    "/",
    "%",
    "**",
    "&",
    "|",
    "^",
    "<<",
    ">>",
    ">>>",
    "<",
    "<=",
    ">",
    ">=",
    "==",
    "!=",
]);
/** Operators that never convert their operands. */
const inspecting = new Set(["===", "!=="]);
const unaryCoercing = new Set([
    "+",
    "-",
    "~",
    "numeric",
    "increment",
    "decrement",
]);
const unaryInspecting = (operator: string) =>
    operator === "!" ||
    operator === "typeof" ||
    operator === "isNullish" ||
    operator.startsWith("typeofIs:") ||
    operator.startsWith("typeofNot:");

type PropertyOp = Extract<Operation, { kind: "property" }>;
type SetPropertyOp = Extract<Operation, { kind: "setProperty" }>;
const elementGet = (op: Operation): op is PropertyOp =>
    op.kind === "property" &&
    op.operation === "get" &&
    op.keyName === undefined;
const elementSet = (op: Operation): op is SetPropertyOp =>
    op.kind === "setProperty" &&
    !op.define &&
    op.keyName === undefined &&
    op.literalSlot === undefined &&
    op.literalElement === undefined;
const lengthGet = (op: Operation): op is PropertyOp =>
    op.kind === "property" && op.operation === "get" && op.keyName === "length";

function successors(block: BlockIR): number[] {
    const out = terminatorTargets(block.terminator);
    if (block.exceptionTarget !== undefined) out.push(block.exceptionTarget);
    for (const op of block.operations)
        if (op.kind === "pushHandler") out.push(op.target);
    return out;
}

/** Natural loops by header, smallest first: the header and every block that reaches a back edge's source without passing it. */
export function naturalLoops(
    fn: FunctionIR,
    byId: ReadonlyMap<number, BlockIR>,
): { header: number; blocks: Set<number> }[] {
    // Reverse post-order from the entry, then the iterative dominator sets of
    // Cooper, Harvey and Kennedy.
    // Only an edge to an unfinished ancestor can close a DFS cycle. Keep
    // the original successor order for the later dominance and loop walks.
    const order: number[] = [],
        edges = new Map<number, number[] | null>(),
        stack: { id: number; targets: number[]; remaining: number }[] = [];
    let cyclic = false;
    const push = (id: number) => {
        const targets = successors(byId.get(id)!);
        edges.set(id, null);
        stack.push({ id, targets, remaining: targets.length });
    };
    push(fn.blocks[0]!.id);
    while (stack.length) {
        const top = stack[stack.length - 1]!;
        if (!top.remaining) {
            order.push(top.id);
            edges.set(top.id, top.targets);
            stack.pop();
            continue;
        }
        const next = top.targets[--top.remaining]!,
            seen = edges.get(next);
        if (seen === null) cyclic = true;
        else if (seen === undefined && byId.has(next)) push(next);
    }
    if (!cyclic) return [];
    order.reverse();
    const rank = new Map(order.map((id, i) => [id, i]));
    const predecessors = new Map<number, number[]>();
    for (const id of order)
        for (const s of edges.get(id)!)
            if (rank.has(s)) {
                if (!predecessors.has(s)) predecessors.set(s, []);
                predecessors.get(s)!.push(id);
            }
    const idom = new Map<number, number>([[order[0]!, order[0]!]]);
    const intersect = (x: number, y: number) => {
        while (x !== y) {
            while (rank.get(x)! > rank.get(y)!) x = idom.get(x)!;
            while (rank.get(y)! > rank.get(x)!) y = idom.get(y)!;
        }
        return x;
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const id of order.slice(1)) {
            let dom: number | undefined;
            for (const p of predecessors.get(id) ?? [])
                if (idom.has(p))
                    dom = dom === undefined ? p : intersect(p, dom);
            if (dom !== undefined && idom.get(id) !== dom) {
                idom.set(id, dom);
                changed = true;
            }
        }
    }
    const dominates = (d: number, n: number) => {
        for (;;) {
            if (n === d) return true;
            const up = idom.get(n);
            if (up === undefined || up === n) return false;
            n = up;
        }
    };
    const loops = new Map<number, Set<number>>();
    for (const id of order)
        for (const h of edges.get(id)!) {
            const target = rank.get(h);
            if (
                target === undefined ||
                target > rank.get(id)! ||
                !dominates(h, id)
            )
                continue;
            const blocks = loops.get(h) ?? new Set([h]);
            loops.set(h, blocks);
            const work = [id];
            while (work.length) {
                const n = work.pop()!;
                if (blocks.has(n)) continue;
                blocks.add(n);
                work.push(...(predecessors.get(n) ?? []));
            }
        }
    return [...loops]
        .map(([header, blocks]) => ({ header, blocks }))
        .sort((x, y) => x.blocks.size - y.blocks.size);
}

/** Scoped to one optimization. Versioning and representation selection
 * can share discovery only on the very same immutable IR snapshot. */
export class LoopAnalysis {
    private snapshot?: FunctionIR;
    private blocks?: ReadonlyMap<number, BlockIR>;
    private loops?: ReturnType<typeof naturalLoops>;

    byId(fn: FunctionIR) {
        if (this.snapshot !== fn) {
            this.snapshot = fn;
            this.blocks = new Map(fn.blocks.map((b) => [b.id, b]));
            this.loops = undefined;
        }
        return this.blocks!;
    }

    find(fn: FunctionIR) {
        const byId = this.byId(fn);
        return (this.loops ??= naturalLoops(fn, byId));
    }
}

/** A value the loop does not change: a slot it never writes, or a script binding it never stores. */
type Source = { slot: number } | { global: number };
type Bound = Source | { constant: number };
const sourceKey = (s: Source) => ("slot" in s ? "s" + s.slot : "g" + s.global);

interface Access extends AffineIndex {
    receiver: string;
    write: boolean;
}
interface Plan {
    original: Set<number>;
    compound?: BlockIR;
    hasScalarBranch: boolean;
    heapPath: boolean;
    delta: number;
    inclusive: boolean;
    boundOffset: number;
    subtractSlot?: number;
    accesses: Access[];
    sites: Map<Operation, number>;
    extended: boolean;
    header: number;
    blocks: Set<number>;
    induction: number;
    /** The bound is the length of receivers[0] (else `bound`). */
    lengthBound: boolean;
    bound?: Bound;
    receivers: Source[];
    /** Slots and bindings that must hold primitives on entry. */
    primitives: Source[];
    /** Invariant slots combined directly with an element load. */
    scalarInputs: Set<number>;
    unchecked: Set<Operation>;
    renamed: number[];
}

/** Collapse the nullish diamonds emitted by settledReference for a
 * straight-line loop of compound element updates. Only the guarded copy
 * uses this body. Each skipped throw is for an invariant receiver that
 * must pass the fixed-view test. Its converted key must itself reach a
 * checked element access, proving the conversion an identity. */
function compoundBody(
    byId: ReadonlyMap<number, BlockIR>,
    blocks: Set<number>,
    header: number,
) {
    const t = byId.get(header)!.terminator;
    if (t.kind !== "branch" || !blocks.has(t.yes) || blocks.has(t.no)) return;
    const seen = new Set([header]);
    const ops: Operation[] = [];
    const changed = new Set<number>();
    for (const id of blocks)
        for (const op of byId.get(id)!.operations)
            for (const d of definitions(op)) changed.add(d);
    let id = t.yes;
    while (id !== header) {
        if (!blocks.has(id) || seen.has(id)) return;
        seen.add(id);
        const block = byId.get(id)!;
        if (block.exceptionTarget !== undefined) return;
        const edge = block.terminator;
        if (edge.kind === "jump") {
            ops.push(...block.operations);
            id = edge.target;
            continue;
        }
        if (
            edge.kind !== "branch" ||
            !blocks.has(edge.yes) ||
            seen.has(edge.yes)
        )
            return;
        const check = block.operations.at(-1);
        const fail = byId.get(edge.yes)!,
            ok = byId.get(edge.no);
        const key = ok?.operations[0],
            read = ok?.operations[1];
        if (
            check?.kind !== "unary" ||
            check.operator !== "isNullish" ||
            check.dest !== edge.condition ||
            changed.has(check.argument) ||
            fail.exceptionTarget !== undefined ||
            fail.terminator.kind !== "jump" ||
            fail.terminator.target !== edge.no ||
            fail.operations[1]?.kind !== "immutableWrite" ||
            key?.kind !== "unary" ||
            key.operator !== "propertyKeyIndex" ||
            read?.kind !== "property" ||
            read.key !== key.dest ||
            !elementGet(read)
        )
            return;
        const alias = [...block.operations]
            .reverse()
            .find((op) => "dest" in op && op.dest === read.object);
        if (
            read.object !== check.argument &&
            (alias?.kind !== "copy" || alias.source !== check.argument)
        )
            return;
        seen.add(edge.yes);
        ops.push(...block.operations);
        id = edge.no;
    }
    if (
        seen.size !== blocks.size ||
        !ops.some(
            (op) => op.kind === "unary" && op.operator === "propertyKeyIndex",
        )
    )
        return;
    const aliases = new Map<number, number>();
    const normalized: Operation[] = [];
    for (const [i, op] of ops.entries()) {
        for (const d of definitions(op)) aliases.delete(d);
        if (op.kind === "copy" && !changed.has(op.source))
            aliases.set(op.dest, op.source);
        if (op.kind === "unary" && op.operator === "propertyKeyIndex") {
            const read = ops[i + 1];
            if (
                read?.kind !== "property" ||
                !elementGet(read) ||
                read.key !== op.dest
            )
                return;
            normalized.push({
                kind: "copy",
                dest: op.dest,
                source: op.argument,
            });
        } else if (op.kind === "property" || op.kind === "setProperty")
            normalized.push({
                ...op,
                object: aliases.get(op.object) ?? op.object,
            });
        else normalized.push(op);
    }
    return {
        id: t.yes,
        operations: normalized,
        terminator: { kind: "jump" as const, target: header },
    };
}

function analyzeLoop(
    fn: FunctionIR,
    byId: ReadonlyMap<number, BlockIR>,
    header: number,
    blocks: Set<number>,
    liveness: () => ReturnType<typeof analyzeBlockLiveness>,
): Plan | undefined {
    if (header === fn.blocks[0]!.id || blocks.size > maxLoopBlocks)
        return undefined;
    const loop = [...blocks].map((id) => byId.get(id)!);
    if (loop.reduce((n, b) => n + b.operations.length, 0) > maxLoopOperations)
        return undefined;
    for (const block of fn.blocks)
        if (block.exceptionTarget === header) return undefined;
    for (const block of loop)
        if (
            block.exceptionTarget !== undefined &&
            blocks.has(block.exceptionTarget)
        )
            return undefined;
    const original = blocks;
    const compound = loop.some((b) =>
        b.operations.some((op) => op.kind === "immutableWrite"),
    )
        ? compoundBody(byId, blocks, header)
        : undefined;
    if (compound) {
        blocks = new Set([header, compound.id]);
        byId = new Map(byId).set(compound.id, compound);
        loop.splice(0, loop.length, byId.get(header)!, compound);
    }
    // Every operation of the loop is one of the whitelisted kinds.
    const defs = new Map<number, Operation[]>(),
        stored = new Map<number, number[]>();
    let elements = 0;
    for (const block of loop)
        for (const op of block.operations) {
            switch (op.kind) {
                case "constant":
                case "copy":
                case "loadGlobal":
                case "uninitialized":
                case "checkInitialized":
                    break;
                case "storeGlobal":
                    if (op.prelude) return undefined;
                    if (!stored.has(op.index)) stored.set(op.index, []);
                    stored.get(op.index)!.push(op.source);
                    break;
                case "binary":
                    if (
                        !coercing.has(op.operator) &&
                        !inspecting.has(op.operator)
                    )
                        return undefined;
                    break;
                case "unary":
                    if (
                        !unaryCoercing.has(op.operator) &&
                        !unaryInspecting(op.operator)
                    )
                        return undefined;
                    break;
                case "property":
                    if (elementGet(op)) elements++;
                    else if (!lengthGet(op)) return undefined;
                    break;
                case "setProperty":
                    if (!elementSet(op)) return undefined;
                    elements++;
                    break;
                default:
                    return undefined;
            }
            for (const d of definitions(op)) {
                if (!defs.has(d)) defs.set(d, []);
                defs.get(d)!.push(op);
            }
        }
    const head = byId.get(header)!;
    const test = matchCounter(head, blocks, defs);
    if (!elements || !test) return;
    const { slot: induction, operator, bound: testedBound, at, body } = test;
    const descending = operator === ">" || operator === ">=";
    const liveIn = liveness().get(header)!.liveIn,
        floor = liveFloor(fn);
    const live = (slot: number) => isLive(liveIn, slot, floor);
    const literal = (slot: number) => {
        const ds = defs.get(slot);
        if (ds?.length !== 1 || live(slot)) return;
        const op = ds[0]!;
        if (op.kind === "constant" && typeof op.value === "number")
            return op.value;
    };
    const ops = head.operations;
    let boundSlot = testedBound,
        boundOffset = 0;
    const boundOp = defs.get(boundSlot)?.[0];
    let subtractSlot: number | undefined;
    if (
        boundOp?.kind === "binary" &&
        (boundOp.operator === "-" || boundOp.operator === "+")
    ) {
        const amount = literal(boundOp.right);
        if (
            defs.get(boundSlot)!.length !== 1 ||
            live(boundSlot) ||
            !ops.slice(0, at).includes(boundOp)
        )
            return;
        if (amount === undefined) {
            // Only read an invariant slot. The guard must never perform
            // ToNumeric or evaluate a property before the original header.
            if (
                operator !== "<" ||
                boundOp.operator !== "-" ||
                ops.length !== 2 ||
                ops[0] !== boundOp ||
                defs.has(boundOp.left) ||
                defs.has(boundOp.right)
            )
                return;
            subtractSlot = boundOp.right;
        } else {
            if (!Number.isInteger(amount) || Math.abs(amount) > 2 ** 30) return;
            boundOffset = boundOp.operator === "+" ? amount : -amount;
        }
        boundSlot = boundOp.left;
    }
    // A value the loop does not change, as seen from a slot.
    const source = (slot: number): Source | undefined => {
        const ds = defs.get(slot);
        if (ds === undefined) return { slot };
        if (live(slot)) return undefined;
        const first = ds[0]!;
        if (
            first.kind !== "loadGlobal" ||
            first.prelude ||
            stored.has(first.index) ||
            ds.some(
                (op) => op.kind !== "loadGlobal" || op.index !== first.index,
            )
        )
            return undefined;
        return { global: first.index };
    };
    const receivers = new Map<string, Source>();
    const receiver = (slot: number): boolean => {
        const s = source(slot);
        if (s === undefined) return false;
        receivers.set(sourceKey(s), s);
        return true;
    };
    let lengthBound = false,
        bound: Bound | undefined;
    const boundDefs = defs.get(boundSlot);
    if (boundDefs?.length === 1 && lengthGet(boundDefs[0]!)) {
        const length = boundDefs[0] as PropertyOp;
        if (
            !ops.slice(0, at).includes(length) ||
            live(boundSlot) ||
            !receiver(length.object)
        )
            return undefined;
        lengthBound = true;
    } else if (
        boundDefs?.length === 1 &&
        boundDefs[0]!.kind === "constant" &&
        typeof boundDefs[0]!.value === "number" &&
        !live(boundSlot) &&
        ops.slice(0, at).includes(boundDefs[0]!)
    ) {
        // The header temporary has no value on entry. Materialize its exact
        // Number in the guard, not a read of the uninitialized frame slot.
        // All original/clone definitions stay in place, with distinct slots.
        bound = { constant: boundDefs[0]!.value };
    } else {
        bound = source(boundSlot);
        if (bound === undefined) return undefined;
    }
    const lengthReceiver = lengthBound
        ? sourceKey(source((boundDefs![0] as PropertyOp).object)!)
        : undefined;
    const checkedIn = testedEntries(byId, blocks, header, body, induction);
    // A heap walk is a separate induction proof. Never combine its span
    // with affine descriptors, or mix the parent step with a linear step.
    const heapPath =
        operator === ">" &&
        bound !== undefined &&
        "constant" in bound &&
        bound.constant === 0 &&
        boundOffset === 0 &&
        defs.get(induction)!.every((op) => op.kind === "copy");
    if (compound && heapPath) return;
    const accesses: Access[] = [],
        sites = new Map<Operation, number>();
    let delta: number | undefined;
    let extended = operator !== "<" || boundSlot !== testedBound;
    // A conditional store may use a row index computed just before the
    // branch. Carry facts across a single incoming edge only, never a join,
    // a back edge into the header or a change of the tested counter.
    const parent = new Map<number, BlockIR | null>();
    for (const block of loop)
        for (const id of terminatorTargets(block.terminator))
            parent.set(id, parent.has(id) ? null : block);
    // Element accesses and length reads; the operands that must be primitives.
    const unchecked = new Set<Operation>(),
        needed = new Set<number>(),
        scalarInputs = new Set<number>();
    const considerScalar = (slot: number, other: number) => {
        if (defs.has(slot)) return;
        const writes = defs.get(other);
        if (writes?.length === 1 && elementGet(writes[0]!) && !live(other))
            scalarInputs.add(slot);
    };
    for (const block of loop) {
        let checked = checkedIn.get(block.id)!;
        const facts = new Map<number, AffineIndex>();
        const snapshots = counterSnapshots(induction);
        const get = (slot: number) =>
            slot === induction
                ? counterIndex
                : !defs.has(slot)
                  ? invariantIndex(slot)
                  : facts.get(slot);
        const record = (op: Operation) => {
            if (!("dest" in op)) return;
            snapshots.record(op);
            const index = transferIndex(op, get);
            if (index) facts.set(op.dest, index);
            else facts.delete(op.dest);
        };
        const pred = parent.get(block.id);
        if (
            checked &&
            pred &&
            checkedIn.get(pred.id) &&
            !pred.operations.some((op) => "dest" in op && op.dest === induction)
        )
            for (const op of pred.operations) record(op);
        for (const op of block.operations) {
            if (elementGet(op) || elementSet(op)) {
                const index = heapPath ? counterIndex : get(op.key);
                if (
                    heapPath &&
                    op.key !== induction &&
                    snapshots.get(op.key) !== "parent"
                )
                    return;
                // Tile coefficients can be invariant across the inner
                // loop. Require a read and validate the one-element span.
                if (
                    !checked ||
                    !index ||
                    (!index.slope && op.kind === "setProperty") ||
                    !receiver(op.object)
                )
                    return;
                extended ||= op.key !== induction;
                const key = sourceKey(source(op.object)!);
                let descriptor = accesses.findIndex(
                    (x) =>
                        x.receiver === key &&
                        x.slope === index.slope &&
                        x.offset === index.offset &&
                        x.factor === index.factor &&
                        x.invariant === index.invariant &&
                        x.second === index.second &&
                        x.sign === index.sign &&
                        x.strideSlot === index.strideSlot &&
                        x.invariantProduct === index.invariantProduct,
                );
                if (descriptor < 0) {
                    descriptor = accesses.length;
                    if (descriptor >= 12) return;
                    accesses.push({ ...index, receiver: key, write: false });
                }
                if (op.kind === "setProperty")
                    accesses[descriptor]!.write = true;
                sites.set(op, descriptor);
                unchecked.add(op);
                if (op.kind === "setProperty") needed.add(op.source);
            } else if (lengthGet(op)) {
                if (!receiver((op as PropertyOp).object)) return undefined;
                unchecked.add(op);
            } else if (op.kind === "binary" && coercing.has(op.operator)) {
                needed.add(op.left);
                needed.add(op.right);
                if (!op.numeric && ["+", "-", "*", "/"].includes(op.operator)) {
                    considerScalar(op.left, op.right);
                    considerScalar(op.right, op.left);
                }
            } else if (op.kind === "unary" && unaryCoercing.has(op.operator))
                needed.add(op.argument);
            if ("dest" in op) {
                if (op.dest === induction) {
                    if (heapPath) {
                        if (!checked || snapshots.result(op) !== "parent")
                            return;
                        delta = -1; // Check every index from start down through zero.
                        checked = false;
                        continue;
                    }
                    const step =
                        matchStep(op, induction, literal) ?? snapshots.step(op);
                    if (
                        !checked ||
                        !step ||
                        !step.delta ||
                        (descending ? step.delta > 0 : step.delta < 0) ||
                        (delta !== undefined && delta !== step.delta)
                    )
                        return;
                    delta = step.delta;
                    checked = false;
                } else record(op);
            }
        }
    }
    if (delta === undefined) return;
    extended ||= accesses.length > 1 || receivers.size > 1;
    // Close over copies, binding loads and stores: what a needed slot can
    // come from inside the loop is needed too. Every other definition in the
    // loop yields a primitive.
    const neededGlobals = new Set<number>();
    const work = [...needed];
    while (work.length) {
        const slot = work.pop()!;
        for (const op of defs.get(slot) ?? []) {
            if (op.kind === "copy" && !needed.has(op.source)) {
                needed.add(op.source);
                work.push(op.source);
            }
            if (op.kind === "loadGlobal" && !neededGlobals.has(op.index)) {
                neededGlobals.add(op.index);
                for (const s of stored.get(op.index) ?? [])
                    if (!needed.has(s)) {
                        needed.add(s);
                        work.push(s);
                    }
            }
        }
    }
    const primitives: Source[] = [];
    for (const slot of needed)
        if (slot !== induction && (!defs.has(slot) || live(slot)))
            primitives.push({ slot });
    for (const index of neededGlobals) primitives.push({ global: index });
    // A receiver that must also be a primitive would always fail the guard.
    const primitiveKeys = new Set(primitives.map(sourceKey));
    if ([...receivers.keys()].some((k) => primitiveKeys.has(k)))
        return undefined;
    // The receiver of `bound = a.length` goes first.
    const ordered = [...receivers.values()].sort(
        (x, y) =>
            Number(sourceKey(y) === lengthReceiver) -
            Number(sourceKey(x) === lengthReceiver),
    );
    if (3 + ordered.length + primitives.length > maxBaseArguments)
        return undefined;
    // Temporaries defined and read only inside the loop and not live into
    // its header get their own slots in the copy.
    const inside = new Set<number>(),
        outside = new Set<number>();
    for (const block of fn.blocks) {
        const into = original.has(block.id) ? inside : outside;
        for (const op of block.operations)
            for (const n of [...definitions(op), ...operationUses(op)])
                into.add(n);
        const use = terminatorUse(block.terminator);
        if (use >= 0) into.add(use);
    }
    const renamed = [...inside].filter(
        (n) => n >= fn.localCount && !outside.has(n) && !live(n),
    );
    // Inspect the normalized body. A compound update may already be a
    // single block, and convertNumberBranches can turn a comparison
    // diamond into a packed select. Preserve the ordinary span proof
    // in both cases, even before numeric analysis runs.
    const hasScalarBranch = loop.some((block) => {
        const t = block.terminator;
        if (block.id === header || t.kind !== "branch") return false;
        const cmp = block.operations.at(-1);
        if (
            cmp?.kind !== "binary" ||
            !["<", "<=", ">", ">="].includes(cmp.operator)
        )
            return true;
        const yes = byId.get(t.yes)?.terminator;
        const no = byId.get(t.no)?.terminator;
        return (
            yes?.kind !== "jump" ||
            no?.kind !== "jump" ||
            yes.target !== no.target
        );
    });
    return {
        heapPath,
        original,
        compound,
        hasScalarBranch,
        header,
        blocks,
        induction,
        lengthBound,
        bound,
        boundOffset,
        ...(subtractSlot !== undefined ? { subtractSlot } : {}),
        delta,
        inclusive: heapPath || operator === "<=" || operator === ">=",
        accesses,
        sites,
        extended,
        receivers: ordered,
        primitives,
        scalarInputs,
        unchecked,
        renamed,
    };
}

/** A whitelisted operation with its slots renamed. */
function renameOperation(op: Operation, r: (n: number) => number): Operation {
    switch (op.kind) {
        case "constant":
        case "loadGlobal":
        case "uninitialized":
            return { ...op, dest: r(op.dest) };
        case "copy":
            return { ...op, dest: r(op.dest), source: r(op.source) };
        case "storeGlobal":
            return { ...op, source: r(op.source) };
        case "checkInitialized":
            return { ...op, slot: r(op.slot) };
        case "binary":
            return {
                ...op,
                dest: r(op.dest),
                left: r(op.left),
                right: r(op.right),
            };
        case "unary":
            return { ...op, dest: r(op.dest), argument: r(op.argument) };
        case "property":
            return {
                ...op,
                dest: r(op.dest),
                object: r(op.object),
                key: r(op.key),
            };
        case "setProperty":
            return {
                ...op,
                object: r(op.object),
                key: r(op.key),
                source: r(op.source),
            };
        default:
            throw new Error("typed-loops: unexpected operation " + op.kind);
    }
}
function retarget(t: Terminator, m: (id: number) => number): Terminator {
    switch (t.kind) {
        case "jump":
            return { ...t, target: m(t.target) };
        case "branch":
            return { ...t, yes: m(t.yes), no: m(t.no) };
        case "switch":
            return {
                ...t,
                targets: t.targets.map(m),
                otherwise: m(t.otherwise),
            };
        default:
            return t;
    }
}

/** The guarded copy of a loop and its guard block, in front of the header. */
function version(
    fn: FunctionIR,
    plan: Plan,
    knownNumber: (header: number, slot: number) => boolean,
): FunctionIR {
    let slotCount = fn.slotCount,
        nextBlock = Math.max(...fn.blocks.map((b) => b.id)) + 1;
    const slotMap = new Map(plan.renamed.map((n) => [n, slotCount++]));
    const blockMap = new Map(
        [...plan.blocks].map((id) => [id, nextBlock++] as const),
    );
    const guard = nextBlock++;
    const wide = plan.accesses.some(
        (x) => x.second !== undefined || x.strideSlot !== undefined,
    );
    const writes = plan.accesses.filter((x) => x.write);
    // Conditional updates can consume an earlier iteration's result.
    // Keep the checked scalar copy in source order even if a later pass
    // removes the branch.
    const scalarOnly =
        plan.hasScalarBranch &&
        !wide &&
        !plan.heapPath &&
        writes.length === 1 &&
        plan.accesses.some(
            (x) => !x.write && x.receiver === writes[0]!.receiver,
        );
    const renameSlot = (n: number) => slotMap.get(n) ?? n;
    const cloneTarget = (id: number) => blockMap.get(id) ?? id;
    const clones: BlockIR[] = [];
    for (const source of fn.blocks) {
        const block = plan.compound?.id === source.id ? plan.compound : source;
        if (!plan.blocks.has(block.id)) continue;
        const t = block.terminator;
        clones.push({
            id: blockMap.get(block.id)!,
            ...(block.exceptionTarget !== undefined
                ? { exceptionTarget: block.exceptionTarget }
                : {}),
            operations: block.operations.map((op) => {
                const renamed = renameOperation(op, renameSlot);
                if (!plan.unchecked.has(op)) return renamed;
                if (lengthGet(op))
                    return { ...renamed, typedLength: true } as Operation;
                const descriptor = plan.sites.get(op)!;
                const access = plan.accesses[descriptor]!;
                const { slope, factor, offset } = access;
                const scalarAccess =
                    scalarOnly ||
                    access.invariantProduct ||
                    (access.strideSlot !== undefined &&
                        (access.invariant !== undefined ||
                            access.offset !== 0));
                return {
                    ...renamed,
                    numericKey: true,
                    unchecked: true,
                    typedAccess: {
                        descriptor,
                        slope,
                        factor,
                        offset,
                        ...(plan.heapPath ? { heapPath: true } : {}),
                        ...(scalarAccess ? { scalarOnly: true } : {}),
                    },
                } as Operation;
            }),
            terminator: retarget(
                t.kind === "branch"
                    ? { ...t, condition: renameSlot(t.condition) }
                    : t.kind === "switch"
                      ? { ...t, value: renameSlot(t.value) }
                      : t,
                cloneTarget,
            ),
        });
    }
    // The argument layout is shared with rt.typedLoopGuard.
    const operations: Operation[] = [],
        materialize = (s: Bound): number => {
            if ("slot" in s) return s.slot;
            const dest = slotCount++;
            operations.push(
                "constant" in s
                    ? { kind: "constant", dest, value: s.constant }
                    : { kind: "loadGlobal", dest, index: s.global },
            );
            return dest;
        };
    const header = slotCount++;
    operations.push({
        kind: "constant",
        dest: header,
        value:
            (scalarOnly ? 524288 : 0) +
            (plan.subtractSlot !== undefined ? 262144 : 0) +
            (writes.length > 1 ? 131072 : 0) +
            (wide ? 65536 : 0) +
            16 * plan.receivers.length +
            (plan.lengthBound ? 1 : 0) +
            (plan.delta < 0 ? 2 : 0) +
            (plan.inclusive ? 4 : 0) +
            (plan.heapPath ? 8 : 0) +
            (plan.extended ? 256 * plan.accesses.length : 0),
    });
    const receivers = plan.receivers.map(materialize);
    const args = [
        header,
        plan.induction,
        plan.lengthBound ? receivers[0]! : materialize(plan.bound!),
        ...receivers,
    ];
    // The guard tests start and explicit bound tags. For a length bound,
    // argument 2 is the view itself. Only record dynamic descriptor inputs
    // where emitRanges actually checks the Number tag.
    const typedNumberArguments = plan.lengthBound ? [1] : [1, 2];
    if (plan.extended) {
        const constant = (constant: number) => materialize({ constant });
        const invariant = (slot: number | undefined, fallback = 0) => {
            if (slot !== undefined) typedNumberArguments.push(args.length);
            args.push(slot ?? constant(fallback));
        };
        args.push(constant(Math.abs(plan.delta)));
        invariant(plan.subtractSlot, plan.boundOffset);
        for (const x of plan.accesses) {
            const receiver = plan.receivers.findIndex(
                (r) => sourceKey(r) === x.receiver,
            );
            args.push(
                receivers[receiver]!,
                constant(x.strideSlot !== undefined ? 0x7fffffff : x.slope),
                constant(x.offset),
            );
            invariant(x.invariant);
            args.push(constant(x.factor), constant(Number(x.write)));
            if (wide) {
                invariant(x.second);
                // Mode 2 multiplies the two invariants rather than adding
                // a signed second invariant to the first one.
                args.push(constant(x.invariantProduct ? 2 : (x.sign ?? 0)));
                invariant(x.strideSlot);
            }
        }
    }
    // The eligibility budget still counts every primitive. A scalar input
    // needs no separate primitive check once its Number tag is guaranteed
    // by the original header facts, a scalar test or the view guard itself.
    for (const input of plan.primitives) {
        if ("slot" in input && plan.scalarInputs.has(input.slot)) continue;
        args.push(materialize(input));
    }
    const passed = slotCount++;
    operations.push({
        kind: "call",
        dest: passed,
        target: "rt.typedLoopGuard",
        arguments: args,
        typedNumberArguments,
    });
    // Only the successful guard proves both inputs are invariant
    // primitive Numbers. Leave repeated coercions in the fallback.
    let fastEntry = blockMap.get(plan.header)!;
    if (plan.subtractSlot !== undefined) {
        const head = clones.find((block) => block.id === fastEntry)!;
        const [difference, ...rest] = head.operations;
        head.operations = rest;
        clones.unshift({
            id: nextBlock++,
            operations: [difference!],
            terminator: { kind: "jump", target: fastEntry },
        });
        fastEntry = clones[0]!.id;
    }
    const guardBlock: BlockIR = {
        id: guard,
        operations,
        terminator: {
            kind: "branch",
            condition: passed,
            yes: fastEntry,
            no: plan.header,
        },
    };
    // A primitive can still concatenate, coerce or throw. Test each scalar
    // that lacks a Number proof once, without conversion, before the guard.
    // Both failures enter the unchanged header before any iteration runs.
    const admission = [guardBlock];
    const checked = new Set(typedNumberArguments.map((i) => args[i]!));
    for (const argument of plan.scalarInputs) {
        if (checked.has(argument) || knownNumber(plan.header, argument))
            continue;
        const dest = slotCount++;
        admission.unshift({
            id: nextBlock++,
            operations: [
                { kind: "unary", operator: "typeofIs:number", argument, dest },
            ],
            terminator: {
                kind: "branch",
                condition: dest,
                yes: admission[0]!.id,
                no: plan.header,
            },
        });
    }
    const entry = (id: number) => (id === plan.header ? admission[0]!.id : id);
    const blocks: BlockIR[] = [];
    for (const block of fn.blocks) {
        if (block.id === plan.header) blocks.push(...admission, ...clones);
        blocks.push(
            plan.original.has(block.id)
                ? block
                : { ...block, terminator: retarget(block.terminator, entry) },
        );
    }
    return {
        ...fn,
        slotCount,
        maxArguments: Math.max(fn.maxArguments, args.length),
        blocks,
    };
}

/** Versions the qualifying typed array loops of fn (see above). */
export function versionTypedLoops(
    fn: FunctionIR,
    analysis = new LoopAnalysis(),
): FunctionIR {
    // Prelude code works on ordinary arrays (as in element-sites.ts).
    if (
        fn.id.startsWith("js.regexpVm.") ||
        fn.generator ||
        fn.blocks.some((b) =>
            b.operations.some((op) => op.kind === "newArguments"),
        ) ||
        fn.blocks.length > maxFunctionBlocks
    )
        return fn;
    if (
        !fn.blocks.some((block) =>
            block.operations.some((op) => elementGet(op) || elementSet(op)),
        )
    )
        return fn;
    const guarded = new Set<number>();
    const byId = analysis.byId(fn);
    // Inlining runs optimization again. Existing guard successors identify
    // both versions: neither may acquire another guarded copy on that run.
    // Count the existing guards toward the per-function duplication budget.
    let existing = 0;
    for (const block of fn.blocks) {
        const t = block.terminator;
        if (
            t.kind !== "branch" ||
            !block.operations.some(
                (op) =>
                    op.kind === "call" &&
                    op.target === "rt.typedLoopGuard" &&
                    op.dest === t.condition,
            )
        )
            continue;
        guarded.add(t.yes);
        const entry = byId.get(t.yes);
        if (
            entry?.terminator.kind === "jump" &&
            entry.operations.length === 1 &&
            entry.operations[0]?.kind === "binary" &&
            entry.operations[0].operator === "-"
        )
            guarded.add(entry.terminator.target);
        guarded.add(t.no);
        existing++;
    }
    if (existing >= maxLoops) return fn;
    // Analyze disjoint regions of the original CFG, innermost first. An
    // enclosing loop would contain the inner guard call and be ineligible.
    // Versioning redirects incoming edges but preserves the other regions'
    // operations and live slots. Never use a clone's facts for a later loop.
    let computed: ReturnType<typeof analyzeBlockLiveness> | undefined;
    const liveness = () => (computed ??= analyzeBlockLiveness(fn));
    let numbers: Map<number, Set<number> | null> | undefined;
    const knownNumber = (header: number, slot: number) => {
        if (!numbers) {
            const states = numberStates(fn, liveness());
            numbers = new Map(
                fn.blocks.map((b, i) => [b.id, states[i] ?? null]),
            );
        }
        return numbers.get(header)?.has(slot) ?? false;
    };
    let result = fn;
    for (const { header, blocks } of analysis.find(fn)) {
        if ([...blocks].some((id) => guarded.has(id))) continue;
        const plan = analyzeLoop(fn, byId, header, blocks, liveness);
        if (!plan) continue;
        result = version(result, plan, knownNumber);
        for (const id of blocks) guarded.add(id);
        if (++existing === maxLoops) break;
    }
    return result;
}
