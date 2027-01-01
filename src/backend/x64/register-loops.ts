import {
    type BlockIR,
    type FunctionIR,
    type InductionVariableIR,
    type Operation,
} from "../../ir/model.js";
import {
    isLive,
    operationUses,
    type BlockLiveness,
} from "../../ir/liveness.js";
import { destinations } from "../../ir/locations.js";
import type { Reg, Xmm } from "./assembler.js";
import { canEmitAvx2 } from "../machine/context.js";
import { typedElementSite, type ElementType } from "./element-sites.js";
import { planPackedLoop } from "./packed-loops.js";

/**
 * Register-resident Numbers in loops (#424, roadmap item 15): the plan the
 * code generator (operations.ts) follows for the loops that
 * src/ir/representations.ts annotated.
 *
 * A planned loop is emitted as a register copy: on entry its int32 induction
 * variables and integer temporaries move into callee-saved GPRs (R12-R15,
 * kept as sign-extended int64s: `i++` is `add`, `i & m` is `and`, a typed
 * array index is the register) and its written double slots into XMM2-XMM4
 * (XMM5 is the conversion scratch of the write-backs). Inside the copy the
 * frame slot of a register-resident slot is stale. It is written back as a
 * boxed Number (tag 3 and the double; cvtsi2sd for an integer)
 *   - before every call the copy makes (runtime calls, safepoint polls,
 *     gcStress collections, slow paths, throws): every such slot live there
 *     is written, so the stack maps, the collector, the runtime and an
 *     exception handler outside the loop all see valid Values, and the
 *     XMM registers (volatile in the runtime ABI) are reloaded after it;
 *   - before an operation the copy has no register form for, which then
 *     runs unchanged on the frame slots (its destination is reloaded);
 *   - on every edge leaving the loop, for the slots live into its target,
 *     and before a return.
 * Numbers are no roots (docs/runtime-memory.md), so a register needs no map
 * entry of its own; written back, its slot is an ordinary live Number.
 *
 * The GPRs are saved in the frame on entry and restored on every exit and
 * return. An exception that leaves the loop restores them from its handler
 * record (pushed outside the loop) or its caller's: loops that push a
 * handler, are entered by one or suspend are not planned, nor are slots live
 * into a handler.
 *
 * An induction variable with an `entryCheck` gets its register copy only
 * when its bound is an integral Number within the limit and any dynamic
 * start passes the int32 test. The loop is then emitted twice, and a
 * failed test runs the unchanged copy. Nothing is deoptimized inside a loop.
 * Integer comparisons of the induction variable with its bound (a constant,
 * or the bound converted once on entry) replace the double ones: an integral
 * bound gives the same order. Doubles keep their IEEE operations, so NaN,
 * the infinities and -0 behave as before (an integer slot never holds -0).
 */

export type IntegerKind = "int32" | "uint32" | "int53";
export interface RegisterLoop {
    packed?: ReturnType<typeof planPackedLoop>;
    header: number;
    /** The loop's blocks, in the function's order with the header first. */
    blocks: number[];
    members: ReadonlySet<number>;
    /** Integer slots: the GPR and the range of the values. */
    integers: Map<number, { reg: Reg; kind: IntegerKind }>;
    /** Invariant views narrowed once on entry to 32-bit integer elements. */
    integerViews: ReadonlySet<number>;
    /** Exact element kinds to check before entering the scalar register copy. */
    elementTypes: Map<number, ElementType>;
    /** Double slots. */
    doubles: Map<number, Xmm>;
    /** Read-only bounds and index offsets held as int64s (their frame slots stay current). */
    bounds: Map<number, Reg>;
    /** Entry tests for integral bounds and exact signed int32 inputs. */
    checks: { slot: number; max?: number; min?: number; int32?: boolean }[];
    /** Induction steps (`i++`, `i += c`) that are int32 adds in the register copy. */
    steps: Set<Operation>;
    /** The header's comparisons of an induction variable with its bound that only decide its branch: of two Numbers in the register copy, fused into the branch. */
    compares: Set<Operation>;
    /** The callee-saved GPRs to save on entry and restore on exit. */
    saved: Reg[];
}

// NONA_REGISTER_LOOPS=off keeps every loop boxed (to measure the effect).
const disabled = globalThis.process?.env?.NONA_REGISTER_LOOPS === "off";
const gprs: readonly Reg[] = ["r12", "r13", "r14", "r15"];
const xmms: readonly Xmm[] = ["xmm2", "xmm3", "xmm4"];
const maxLoopBlocks = 64,
    maxLoopOperations = 600;
const suspendKinds = new Set<Operation["kind"]>([
    "yield",
    "await",
    "yieldDelegated",
    "generatorInitialSuspend",
]);
const int32Constant = (value: unknown): value is number =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= -(2 ** 31) &&
    value < 2 ** 31 &&
    !Object.is(value, -0);

// Element tags from runtime/typed-array.ts. A global constructor can be
// replaced, so this is only a prediction for the entry test.
const viewConstructors = new Map<string, ElementType>([
    ["Uint8Array", 1],
    ["Uint32Array", 6],
    ["Int32Array", 7],
    ["Float32Array", 8],
    ["Float64Array", 9],
]);

function localViewHints(fn: FunctionIR) {
    // Keep the last write in a single defining block. In particular a
    // pinned local can have a dead-zone marker before its initializer.
    const defs = new Map<number, { block: number; op: Operation } | null>();
    for (const block of fn.blocks)
        for (const op of block.operations)
            for (const d of destinations(op)) {
                const prior = defs.get(d);
                defs.set(
                    d,
                    prior === undefined || prior?.block === block.id
                        ? { block: block.id, op }
                        : null,
                );
            }
    return (object: number, members: ReadonlySet<number>) => {
        const def = defs.get(object);
        // The actual receiver slot must be invariant, even when its
        // initializer reads another slot that can change later.
        if (!def || members.has(def.block)) return;
        const result =
            def.op.kind === "copy" ? defs.get(def.op.source)?.op : def.op;
        if (result?.kind !== "constructorResult") return;
        const instance = defs.get(result.instance)?.op;
        if (instance?.kind !== "newInstance") return;
        const callee = defs.get(instance.callee)?.op;
        if (callee?.kind === "readGlobalProperty")
            return viewConstructors.get(callee.name);
    };
}

/** The plan of every loop of fn that keeps Numbers in registers (see above). */
export function planRegisterLoops(
    fn: FunctionIR,
    liveness: ReadonlyMap<number, BlockLiveness>,
    floor: number,
    /** The slot's only value is this constant (a static constant of the code generator). */
    constantOf: (slot: number) => { value: unknown } | undefined,
): RegisterLoop[] {
    const loops = fn.representations;
    if (disabled || !loops?.length || fn.generator) return [];
    const byId = new Map(fn.blocks.map((b) => [b.id, b]));
    const handlerTargets = new Set<number>();
    // Checked header -> counter for packing, or undefined for scalar only.
    const guarded = new Map<number, number | undefined>();
    let hasConstructor = false;
    const vectorize = canEmitAvx2();
    for (const block of fn.blocks) {
        const call = block.operations.at(-1),
            t = block.terminator;
        if (
            t.kind === "branch" &&
            call?.kind === "call" &&
            call.target === "rt.typedLoopGuard" &&
            call.dest === t.condition
        ) {
            // Only direct guard-to-header edges permit packing. A dynamic
            // subtraction preheader admits ordered same-view dependencies.
            const entry = byId.get(t.yes)!;
            if (entry.terminator.kind === "branch")
                guarded.set(t.yes, vectorize ? call.arguments[1] : undefined);
            else if (
                entry.terminator.kind === "jump" &&
                entry.operations.length === 1 &&
                entry.operations[0]?.kind === "binary" &&
                entry.operations[0].operator === "-"
            )
                guarded.set(entry.terminator.target, undefined);
        }
        if (block.exceptionTarget !== undefined)
            handlerTargets.add(block.exceptionTarget);
        for (const op of block.operations) {
            if (suspendKinds.has(op.kind)) return [];
            if (op.kind === "pushHandler") handlerTargets.add(op.target);
            if (op.kind === "newInstance") hasConstructor = true;
        }
    }
    let hint: ReturnType<typeof localViewHints> | undefined;
    const plans: RegisterLoop[] = [];
    const taken = new Set<number>();
    const ordered = [...loops].sort(
        (x, y) => x.blocks.length - y.blocks.length,
    );
    for (const loop of ordered) {
        const members = new Set(loop.blocks);
        if (
            loop.header === fn.blocks[0]!.id ||
            members.size > maxLoopBlocks ||
            loop.blocks.some((id) => taken.has(id) || handlerTargets.has(id))
        )
            continue;
        const blocks = loop.blocks.map((id) => byId.get(id));
        if (blocks.some((b) => !b || !liveness.has(b.id))) continue;
        const loopBlocks = blocks as BlockIR[];
        if (
            loopBlocks.some(
                (b) =>
                    b.terminator.kind === "switch" ||
                    b.operations.some(
                        (op) =>
                            op.kind === "pushHandler" ||
                            op.kind === "popHandler",
                    ),
            ) ||
            loopBlocks.reduce((n, b) => n + b.operations.length, 0) >
                maxLoopOperations
        )
            continue;
        const plan = planLoop(
            fn,
            loop.header,
            loopBlocks,
            members,
            loop.induction,
            new Set(loop.integerViews),
            loop.unboxed,
            loop.escapes,
            liveness,
            floor,
            constantOf,
        );
        if (!plan) continue;
        const counter = guarded.get(loop.header);
        if (counter !== undefined)
            plan.packed = planPackedLoop(
                loopBlocks,
                plan,
                counter,
                liveness.get(loop.header)!.liveIn,
                floor,
            );
        if (
            hasConstructor &&
            guarded.has(loop.header) &&
            !plan.packed &&
            !plan.integerViews.size
        ) {
            // Amortize an entry check over repeated accesses. The checked
            // loop already proves each receiver is a fixed Number view.
            const seen = new Set<number>();
            const live = liveness.get(loop.header)!.liveIn;
            for (const block of loopBlocks)
                for (const op of block.operations) {
                    if (
                        !typedElementSite(fn.id, op) ||
                        !op.unchecked ||
                        !op.typedAccess ||
                        !isLive(live, op.object, floor)
                    )
                        continue;
                    if (seen.has(op.object)) {
                        hint ??= localViewHints(fn);
                        const type = hint(op.object, members);
                        if (type !== undefined)
                            plan.elementTypes.set(op.object, type);
                    }
                    seen.add(op.object);
                }
        }
        for (const id of members) taken.add(id);
        plans.push(plan);
    }
    return plans;
}

/**
 * For each operation, the invariant view whose element-zero address must
 * arrive in R11. Only mark spans between actual uses in one x64 block.
 * elementTypes requires the fixed-view guard, an exact kind check and no
 * writes to the receiver slot in the loop. Its next use keeps the Value
 * live in the ordinary stack map, including on a dynamic read's cold path.
 */
export function planElementBases(
    fnId: string,
    block: BlockIR,
    loop: RegisterLoop,
    needsFlatten: (slot: number) => boolean,
): (number | undefined)[] {
    const bases: (number | undefined)[] = new Array(
        block.operations.length,
    ).fill(undefined);
    let receiver: number | undefined;
    let start = 0;
    for (const [i, op] of block.operations.entries()) {
        if (typedElementSite(fnId, op) && op.unchecked && op.typedAccess) {
            // A rope test before the site has its own cold call.
            if (receiver !== undefined && operationUses(op).some(needsFlatten))
                receiver = undefined;
            if (loop.elementTypes.has(op.object)) {
                if (receiver === op.object) bases.fill(receiver, start, i + 1);
                // A store can consume the base, but its conversion may
                // call the runtime. Only an exact load starts a new span.
                receiver = op.kind === "property" ? op.object : undefined;
                start = i + 1;
                continue;
            }
            // Interleaved guarded reads use R8 and reconstruct R11 on
            // return from rt.elementGet. No other cold call is allowed.
            if (op.kind === "property") continue;
        }
        // Both the frame and register forms must preserve R11. Integer
        // multiplication can use it for an immediate. selectNumber uses
        // alternate scratch when marked. Everything else ends the span.
        if (
            op.kind === "copy" ||
            op.kind === "constant" ||
            op.kind === "uninitialized" ||
            op.kind === "selectNumber" ||
            (op.kind === "binary" &&
                op.numeric &&
                ["+", "-", "*", "/"].includes(op.operator) &&
                !(op.operator === "*" && loop.integers.has(op.dest)))
        )
            continue;
        receiver = undefined;
    }
    return bases;
}

function planLoop(
    fn: FunctionIR,
    header: number,
    loopBlocks: BlockIR[],
    members: ReadonlySet<number>,
    induction: readonly InductionVariableIR[],
    integerViews: ReadonlySet<number>,
    unboxed: NonNullable<FunctionIR["representations"]>[number]["unboxed"],
    escapes: NonNullable<FunctionIR["representations"]>[number]["escapes"],
    liveness: ReadonlyMap<number, BlockLiveness>,
    floor: number,
    constantOf: (slot: number) => { value: unknown } | undefined,
): RegisterLoop | undefined {
    const excluded = new Set<number>();
    for (const e of escapes)
        if (e.kind === "handler" || e.kind === "suspend") excluded.add(e.slot);
    const candidate = (slot: number) =>
        slot >= floor && !excluded.has(slot) && !constantOf(slot);
    const defs = new Map<number, Operation[]>();
    for (const block of loopBlocks)
        for (const op of block.operations)
            for (const d of destinations(op)) {
                if (!defs.has(d)) defs.set(d, []);
                defs.get(d)!.push(op);
            }
    const liveIn = liveness.get(header)!.liveIn;
    const eligible = new Map(unboxed.map((u) => [u.slot, u]));
    const intConstant = (slot: number): number | undefined => {
        const c = constantOf(slot);
        return c && int32Constant(c.value) ? c.value : undefined;
    };
    const integers = new Map<number, { reg: Reg; kind: IntegerKind }>(),
        doubles = new Map<number, Xmm>(),
        bounds = new Map<number, Reg>(),
        checks: RegisterLoop["checks"] = [],
        steps = new Set<Operation>(),
        compares = new Set<Operation>();
    const head = loopBlocks[0]!,
        test = head.terminator;
    // The comparison that only decides the header's branch (fused into it).
    const last = head.operations[head.operations.length - 1];
    const compare =
        test.kind === "branch" &&
        last?.kind === "binary" &&
        last.dest === test.condition &&
        !isLive(liveness.get(header)!.liveOut, last.dest, floor)
            ? last
            : undefined;
    const free = [...gprs];
    const snapshots = new Set<number>();
    // Induction variables: the steps are int32 adds once the bound holds.
    for (const iv of induction) {
        if (!candidate(iv.slot) || !eligible.has(iv.slot) || !free.length)
            continue;
        if (!iv.int32 && !iv.entryCheck) continue;
        const ivSteps: Operation[] = [];
        const ok = (defs.get(iv.slot) ?? []).every((op) => {
            if (
                op.kind === "unary" &&
                (op.operator === "increment" || op.operator === "decrement")
            ) {
                ivSteps.push(op);
                return true;
            }
            if (
                op.kind === "binary" &&
                (op.operator === "+" || op.operator === "-")
            ) {
                const other =
                    op.left === iv.slot
                        ? op.right
                        : op.operator === "+" && op.right === iv.slot
                          ? op.left
                          : -1;
                if (other >= 0 && intConstant(other) !== undefined) {
                    ivSteps.push(op);
                    return true;
                }
            }
            return false;
        });
        if (!ok || !ivSteps.length) continue;
        // The bound: a constant, or an int64 converted on entry (and tested
        // there for an entryCheck); without a register for it, an int32
        // bound is compared as a double.
        const known =
            iv.boundValue !== undefined || intConstant(iv.bound) !== undefined;
        const shared = bounds.get(iv.bound);
        const boundReg =
            known || shared
                ? undefined
                : free.length >= 2
                  ? free[1]
                  : undefined;
        // (A shared bound was tested for its first variable: the limits
        // differ per variable, so a second checked one is left boxed.)
        if (iv.entryCheck && !boundReg) continue;
        integers.set(iv.slot, { reg: free.shift()!, kind: "int32" });
        if (boundReg) {
            free.splice(free.indexOf(boundReg), 1);
            bounds.set(iv.bound, boundReg);
            if (iv.entryCheck) {
                const { checkStart, ...limit } = iv.entryCheck;
                if (checkStart) checks.push({ slot: iv.slot, int32: true });
                checks.push({ slot: iv.bound, ...limit });
            }
        }
        for (const s of ivSteps) {
            steps.add(s);
            // inductionShape proves the argument is the counter or its
            // immediately preceding snapshot. Keep the latter exact too.
            if (s.kind === "unary" && s.argument !== iv.slot)
                snapshots.add(s.argument);
        }
        if (
            compare &&
            ((compare.left === iv.slot && compare.right === iv.bound) ||
                (compare.right === iv.slot && compare.left === iv.bound))
        )
            compares.add(compare);
    }
    // Exact intervals (including guarded loads) take precedence. The
    // existing step-based proof also handles checked induction bounds.
    const kinds = new Map<number, IntegerKind>();
    const int32Kind = (slot: number) =>
        kinds.get(slot) === "int32" || kinds.get(slot) === "uint32";
    const temporaryKind = (slot: number): IntegerKind | undefined => {
        let kind: IntegerKind | undefined;
        for (const op of defs.get(slot) ?? []) {
            let k: IntegerKind | undefined;
            if (
                (op.kind === "binary" || op.kind === "unary") &&
                op.int32 &&
                !(op.kind === "unary" && op.operator !== "~")
            )
                k = "int32";
            else if (op.kind === "binary" && op.uint32) k = "uint32";
            else if (
                op.kind === "copy" &&
                snapshots.has(slot) &&
                integers.has(op.source)
            )
                k = "int32";
            else if (
                op.kind === "binary" &&
                op.numeric &&
                (op.operator === "+" || op.operator === "-") &&
                ((int32Kind(op.left) && intConstant(op.right) !== undefined) ||
                    (op.operator === "+" &&
                        int32Kind(op.right) &&
                        intConstant(op.left) !== undefined))
            )
                k = "int53";
            if (!k || (kind && kind !== k)) return undefined;
            kind = k;
        }
        return kind;
    };
    const temporaries: number[] = [];
    for (const [slot, { kind }] of integers) kinds.set(slot, kind);
    // A constant/copy join feeding only floating arithmetic gains nothing
    // from a GPR on both incoming edges. Keep the range proof intact.
    const preferDouble = new Set<number>();
    let soleUse: Map<number, Operation | null> | undefined;
    for (const u of unboxed) {
        if (!u.integerRange || u.liveIn) continue;
        const writes = defs.get(u.slot);
        if (writes?.length !== 2) continue;
        const copy = writes.find((op) => op.kind === "copy");
        if (!copy || !writes.some((op) => op.kind === "constant")) continue;
        if (!soleUse) {
            soleUse = new Map();
            for (const block of loopBlocks)
                for (const op of block.operations)
                    for (const slot of operationUses(op))
                        soleUse.set(slot, soleUse.has(slot) ? null : op);
        }
        const use = soleUse.get(u.slot);
        if (
            use?.kind !== "binary" ||
            !use.numeric ||
            use.int32 ||
            use.uint32 ||
            !["+", "-", "*", "/"].includes(use.operator) ||
            eligible.get(use.dest)?.integerRange
        )
            continue;
        preferDouble.add(u.slot);
        const source = defs.get(copy.source);
        if (
            soleUse.get(copy.source) === copy &&
            source?.length === 1 &&
            source[0]?.kind === "copy" &&
            !eligible.get(copy.source)?.liveIn
        )
            preferDouble.add(copy.source);
    }
    // (int53 temporaries in a second pass, after the int32 ones they add to.)
    for (const pass of [0, 1])
        for (const u of unboxed) {
            if (
                kinds.has(u.slot) ||
                preferDouble.has(u.slot) ||
                !candidate(u.slot) ||
                bounds.has(u.slot) ||
                (!u.integerRange && (u.liveIn || isLive(liveIn, u.slot, floor)))
            )
                continue;
            const r = u.integerRange;
            const kind = !r
                ? temporaryKind(u.slot)
                : r.min >= -(2 ** 31) && r.max < 2 ** 31
                  ? "int32"
                  : r.min >= 0 && r.max < 2 ** 32
                    ? "uint32"
                    : "int53";
            if (!kind || (kind === "int53") !== (pass === 1)) continue;
            kinds.set(u.slot, kind);
            temporaries.push(u.slot);
        }
    // A checked key i +/- d can use a second int32 input. Keep the sum
    // or difference in 64 bits, including when it is also used as a value.
    // The offset must be invariant and the key must have no incoming value.
    const offsets = new Map<number, number>();
    if (integers.size && free.length)
        for (const block of loopBlocks)
            for (const site of block.operations) {
                if (
                    !typedElementSite(fn.id, site) ||
                    !site.unchecked ||
                    !site.typedAccess
                )
                    continue;
                const key = site.key,
                    writes = defs.get(key);
                if (
                    kinds.has(key) ||
                    !candidate(key) ||
                    !eligible.has(key) ||
                    isLive(liveIn, key, floor) ||
                    writes?.length !== 1
                )
                    continue;
                const op = writes[0]!;
                if (
                    op.kind !== "binary" ||
                    !op.numeric ||
                    (op.operator !== "+" && op.operator !== "-")
                )
                    continue;
                const offset = integers.has(op.left)
                    ? op.right
                    : op.operator === "+" && integers.has(op.right)
                      ? op.left
                      : undefined;
                if (
                    offset === undefined ||
                    defs.has(offset) ||
                    !eligible.get(offset)?.liveIn
                )
                    continue;
                offsets.set(key, offset);
                kinds.set(key, "int53");
                temporaries.push(key);
            }
    // Double slots written in the loop whose reads take the double as it is
    // (a slot read as a Value in every iteration would be written back in
    // every iteration).
    const byBlock = new Map(loopBlocks.map((b) => [b.id, b]));
    const boxedReads = new Set<number>();
    for (const e of escapes) {
        if (e.kind === "exit" || e.kind === "return" || e.kind === "throw")
            continue;
        const op = byBlock.get(e.block)?.operations[e.index];
        if (
            e.kind === "convert" &&
            op &&
            destinations(op).some((d) => kinds.has(d))
        )
            continue;
        if (
            e.kind === "store" &&
            op?.kind === "setProperty" &&
            op.unchecked &&
            op.typedAccess
        )
            continue;
        boxedReads.add(e.slot);
    }
    const doubleCandidates = unboxed
        .filter(
            (u) =>
                u.written &&
                candidate(u.slot) &&
                !kinds.has(u.slot) &&
                !bounds.has(u.slot) &&
                !boxedReads.has(u.slot) &&
                // A copy from an integer slot would change representation.
                !(defs.get(u.slot) ?? []).some(
                    (op) => op.kind === "copy" && kinds.has(op.source),
                ),
        )
        .map((u) => u.slot);
    // Temporaries share registers when their live ranges in the loop do not
    // meet (see interference below).
    const meets = interference(
        loopBlocks,
        liveness,
        floor,
        new Set([...temporaries, ...doubleCandidates]),
    );
    const assign = <R>(slots: number[], pool: readonly R[]) => {
        const result = new Map<number, R>();
        for (const slot of slots) {
            const taken = new Set<R>();
            for (const other of meets.get(slot) ?? [])
                if (result.has(other)) taken.add(result.get(other)!);
            const reg = pool.find((r) => !taken.has(r));
            if (reg !== undefined) result.set(slot, reg);
        }
        return result;
    };
    const assigned = assign(temporaries, free);
    const occupied = new Set(assigned.values());
    const spare = free.filter((reg) => !occupied.has(reg));
    for (const [slot, reg] of assigned) {
        const offset = offsets.get(slot);
        if (offset !== undefined) {
            // Reuse a checked bound such as d in i >= d. Otherwise spend
            // only a spare register and never evict another temporary.
            if (!bounds.has(offset)) {
                const extra = spare.pop();
                if (!extra) continue;
                bounds.set(offset, extra);
                checks.push({ slot: offset, int32: true });
            } else {
                const check = checks.find((c) => c.slot === offset);
                // A register bound with no entry check is already int32.
                if (check) check.int32 = true;
            }
        }
        integers.set(slot, { reg, kind: kinds.get(slot)! });
    }
    for (const [slot, reg] of assign(doubleCandidates, xmms))
        doubles.set(slot, reg);
    if (!integers.size && !doubles.size) return undefined;
    const used = new Set<Reg>([
        ...[...integers.values()].map((i) => i.reg),
        ...bounds.values(),
    ]);
    return {
        header,
        blocks: [
            header,
            ...fn.blocks
                .map((b) => b.id)
                .filter((id) => members.has(id) && id !== header),
        ],
        members,
        integers,
        integerViews,
        elementTypes: new Map(),
        doubles,
        bounds,
        checks,
        steps,
        compares,
        saved: gprs.filter((r) => used.has(r)),
    };
}

/** For each of the slots, the others whose live ranges in the loop meet its own. */
function interference(
    loop: readonly BlockIR[],
    liveness: ReadonlyMap<number, BlockLiveness>,
    floor: number,
    slots: ReadonlySet<number>,
): Map<number, Set<number>> {
    const meets = new Map<number, Set<number>>();
    const add = (x: number, y: number) => {
        if (x === y) return;
        if (!meets.has(x)) meets.set(x, new Set());
        if (!meets.has(y)) meets.set(y, new Set());
        meets.get(x)!.add(y);
        meets.get(y)!.add(x);
    };
    const list = [...slots];
    for (const block of loop) {
        const l = liveness.get(block.id)!,
            points = [...l.before, l.beforeTerminator];
        for (const point of points) {
            const live = list.filter((n) => isLive(point, n, floor));
            for (let i = 0; i < live.length; i++)
                for (let j = i + 1; j < live.length; j++)
                    add(live[i]!, live[j]!);
        }
        block.operations.forEach((op, k) => {
            // selectNumber reads both comparison operands and both payloads
            // into scratch registers before writing its result. It has no
            // cold path, so a dying input can hold the selected Number.
            for (const d of destinations(op)) {
                if (!slots.has(d)) continue;
                for (const n of list)
                    if (
                        (op.kind !== "selectNumber" &&
                            isLive(points[k]!, n, floor)) ||
                        isLive(points[k + 1]!, n, floor)
                    )
                        add(d, n);
            }
        });
    }
    return meets;
}
