import {
    terminatorTargets,
    terminatorUse,
    type BlockIR,
    type FunctionIR,
    type InductionVariableIR,
    type LoopRepresentationIR,
    type Operation,
    type UnboxedEscapeIR,
    type UnboxedSlotIR,
} from "./model.js";
import { definitions } from "./copies.js";
import {
    analyzeLiveness,
    isLive,
    liveFloor,
    operationUses,
} from "./liveness.js";
import {
    numberStates,
    producesNumber,
    solveForwardMust,
    stepNumbers,
} from "./numbers.js";
import {
    isInt32,
    exactInterval,
    type IntegerInterval,
    matchCounter,
    matchStep,
    testedEntries,
} from "./loop-analysis.js";
import { LoopAnalysis } from "./typed-loops.js";

/**
 * Representation facts for the code generator (#424, roadmap item 15). The
 * pass changes no operation's meaning; it only annotates the IR.
 *
 * Integer ranges. `& | ^ << >>` with a Number operand and `~` of a Number
 * produce an int32 when they complete (a BigInt mixed with a Number
 * throws), `>>>` always a uint32: they are marked `int32` / `uint32`.
 *
 * Int32 induction variables. A natural loop whose header ends in a branch
 * on `i < bound` (`<=`, `>`, `>=`, operands in either order) into the loop
 * and out of it, where
 *   - i is changed in the loop only by `i++`, `i--`, `i += c`, `i -= c`
 *     (c a slot whose only definitions are one int32 constant), all steps
 *     of one direction and that direction the comparison's (up for `<`,
 *     `<=`, down for `>`, `>=`), the header not changing i, and every step
 *     taken where the comparison held and i has not changed since (no
 *     second step per test, no step reached through an exception edge),
 *   - the loop does not change bound (or sets it to one constant in the
 *     header before the test),
 *   - i holds an int32 on every edge entering the loop (or a guarded
 *     typed loop checks its start before entering the register copy),
 * keeps i in int32 range when bound is at most U (counting up) or at least
 * L (counting down): counting up by at most c, `i < bound <= 2^31 - c`
 * gives i <= 2^31 - c - 1 for the integer i, so i + c <= 2^31 - 1, and
 * `i <= bound <= 2^31 - 1 - c` gives the same; counting down is symmetric
 * (`i > bound >= -2^31 + c - 1`, `i >= bound >= -2^31 + c`). The final step
 * past the bound is included: it is the step the inequalities bound. A NaN
 * bound makes the comparison false, so the loop exits and no step runs.
 * When bound is a known constant or an int32 slot the limit is checked
 * here and i is marked `int32` (with its steps); `i < n; i++` with an int32
 * n always qualifies, `i <= n` never does (n may be 2^31 - 1). Otherwise
 * the fact records an `entryCheck`: i stays int32 when bound is a Number
 * within the limit and the start is proven or checked as an int32 on
 * entry to the loop. As bound does not change in the
 * loop, one test before the loop decides it and the comparison then calls
 * no user code; no guard is needed inside the loop and nothing is
 * deoptimized (the code generator keeps the generic loop for a failed test).
 *
 * The int32 slots are a forward must-analysis (solveForwardMust) that assumes
 * the steps of the candidate variables produce int32s; a candidate whose
 * start or bound does not hold up is dropped and the analysis repeated, so
 * the remaining assumptions are discharged by induction over the steps
 * executed. An int32 slot never holds -0: int32 constants exclude it, and
 * neither int32 steps from a non-negative-zero value nor bit operations
 * produce it.
 *
 * Unboxed slots. Inside a natural loop a slot is eligible when every
 * definition of it in the loop produces a Number (src/ir/numbers.ts: a
 * Number constant, arithmetic on Numbers, a Number-producing operator) or
 * copies an eligible slot, and, when it is live into the header, it holds a
 * Number on every entry. Such a slot can live in an XMM register (or a GPR
 * for an int32) inside the loop: its value is an IEEE double whose
 * operations are the boxed ones, so NaN, the infinities and -0 behave as
 * before (nothing assumes fast-math). Per loop the facts list each eligible
 * slot (read, written, live in) and its escapes: operations that read it as
 * a Value (calls, cells and captures, stores, copies to other slots, any
 * generic operation, return and throw), edges leaving the loop and
 * exception handlers where it is live, and yield/await across which it is
 * live, all of which need the boxed value (`box`), and the reads that take
 * a Number as it is (an element key, a bit operation's ToInt32, a branch).
 *
 * The garbage collector scans only String and Object payloads
 * (docs/runtime-memory.md); a slot that holds Numbers is never a root, so an
 * unboxed value needs no stack map entry. The code generator must still not
 * leave a stale pointer in a slot the stack maps call live: an eligible slot
 * live into the loop holds a Number there already, a temporary defined in
 * the loop must be written (or its tag set to Number) before a safepoint
 * where it is live, or be left out of the maps. Exceptions see the stack
 * slot, so the `handler` escapes say where it must be current.
 *
 * Functions with a mapped arguments object are skipped (their parameters
 * change through it), as are very large functions.
 */

const int32Min = -(2 ** 31),
    int32Max = 2 ** 31 - 1;
const maxBlocks = 4000;
const maxLoops = 32;
const bitwise = new Set(["&", "|", "^", "<<", ">>"]);
const callKinds = new Set<Operation["kind"]>([
    "invoke",
    "call",
    "invokeArray",
    "newInstance",
    "constructForward",
    "constructorResult",
    "derivedReturn",
]);
const cellKinds = new Set<Operation["kind"]>([
    "newCell",
    "writeCell",
    "newFunction",
]);
const storeKinds = new Set<Operation["kind"]>([
    "storeGlobal",
    "setProperty",
    "defineDataProperty",
    "defineField",
    "privateSet",
    "superSet",
    "defineAccessor",
    "newObject",
]);
const suspendKinds = new Set<Operation["kind"]>([
    "yield",
    "await",
    "yieldDelegated",
    "generatorInitialSuspend",
]);

type Comparison = InductionVariableIR["operator"];
/** Removes the facts of an earlier run (inlining optimizes a function again). */
function strip(fn: FunctionIR): FunctionIR {
    let changed = false;
    const blocks = fn.blocks.map((block) => {
        if (
            !block.operations.some(
                (op) =>
                    (op.kind === "binary" || op.kind === "unary") &&
                    (op.int32 !== undefined ||
                        (op.kind === "binary" && op.uint32 !== undefined)),
            )
        )
            return block;
        changed = true;
        return {
            ...block,
            operations: block.operations.map((op) => {
                if (op.kind !== "binary" && op.kind !== "unary") return op;
                const {
                    int32: _int32,
                    uint32: _uint32,
                    ...rest
                } = op as typeof op & { uint32?: boolean };
                return rest as Operation;
            }),
        };
    });
    if (!changed && fn.representations === undefined) return fn;
    const { representations: _, ...rest } = fn;
    return { ...rest, blocks };
}

interface Step {
    op: Operation;
    /** The step's constant slot (`i += c`), or -1. */
    constant: number;
}
interface Candidate {
    header: number;
    blocks: Set<number>;
    slot: number;
    operator: Comparison;
    bound: number;
    boundValue?: number;
    step: number;
    steps: Step[];
}

/** The only value a slot ever gets: every definition of it in fn is that constant. */
function constantSlot(
    fn: FunctionIR,
    slot: number,
    defs: ReadonlyMap<number, Operation[]>,
): number | undefined {
    if (slot < fn.parameterCount) return undefined;
    const ds = defs.get(slot);
    if (!ds?.length) return undefined;
    const first = ds[0]!;
    if (first.kind !== "constant" || typeof first.value !== "number")
        return undefined;
    const value = first.value;
    return ds.every(
        (op) => op.kind === "constant" && Object.is(op.value, value),
    )
        ? value
        : undefined;
}

/** The induction variable shape of a loop (see above), before its ranges are checked. */
function inductionShape(
    fn: FunctionIR,
    byId: ReadonlyMap<number, BlockIR>,
    header: number,
    blocks: Set<number>,
    allDefs: ReadonlyMap<number, Operation[]>,
    handlerTargets: ReadonlySet<number>,
    guarded: boolean,
): Candidate | undefined {
    if (header === fn.blocks[0]!.id || handlerTargets.has(header))
        return undefined;
    const loopDefs = new Map<number, Operation[]>();
    for (const id of blocks)
        for (const op of byId.get(id)!.operations)
            for (const d of definitions(op)) {
                if (!loopDefs.has(d)) loopDefs.set(d, []);
                loopDefs.get(d)!.push(op);
            }
    const head = byId.get(header)!;
    const test = matchCounter(head, blocks, loopDefs);
    if (!test) return undefined;
    const { slot, bound, operator, at, body } = test,
        ops = head.operations;
    // The bound: unchanged in the loop, or one constant set in the header.
    let boundValue: number | undefined;
    const boundDefs = loopDefs.get(bound);
    if (boundDefs) {
        const first = boundDefs[0]!;
        if (
            first.kind !== "constant" ||
            typeof first.value !== "number" ||
            !boundDefs.every(
                (op) =>
                    op.kind === "constant" &&
                    Object.is(op.value, (first as { value: number }).value),
            ) ||
            !ops
                .slice(0, at)
                .some((op) => op.kind === "constant" && op.dest === bound) ||
            ops.slice(at + 1).some((op) => definitions(op).includes(bound))
        )
            return undefined;
        boundValue = first.value;
    } else boundValue = constantSlot(fn, bound, allDefs);
    // The steps.
    const up = operator === "<" || operator === "<=";
    const steps: Step[] = [];
    let largest = 0;
    // Every step is taken where the comparison held, i unchanged since.
    const checkedIn = testedEntries(byId, blocks, header, body, slot);
    for (const id of blocks) {
        let checked = checkedIn.get(id)!;
        const operations = byId.get(id)!.operations;
        for (const [i, op] of operations.entries()) {
            if (!definitions(op).includes(slot)) continue;
            if (!checked) return undefined;
            checked = false;
            // After the view guard, ToNumeric can be an adjacent snapshot
            // of the counter. Keep both operations and prove the same step.
            const prev = operations[i - 1];
            const update =
                guarded &&
                op.kind === "unary" &&
                op.numeric &&
                prev?.kind === "copy" &&
                prev.source === slot &&
                prev.dest === op.argument
                    ? { ...op, argument: slot }
                    : op;
            const step = matchStep(update, slot, (s) =>
                constantSlot(fn, s, allDefs),
            );
            if (!step) return undefined;
            const { delta, constant } = step;
            if ((delta > 0 && !up) || (delta < 0 && up)) return undefined;
            largest = Math.max(largest, Math.abs(delta));
            steps.push({ op, constant });
        }
    }
    return {
        header,
        blocks,
        slot,
        operator,
        bound,
        ...(boundValue !== undefined ? { boundValue } : {}),
        step: largest,
        steps,
    };
}

/** The limit a bound must respect (see above). */
function limit(c: Candidate): { max: number } | { min: number } {
    switch (c.operator) {
        case "<":
            return { max: 2 ** 31 - c.step };
        case "<=":
            return { max: int32Max - c.step };
        case ">":
            return { min: int32Min + c.step - 1 };
        case ">=":
            return { min: int32Min + c.step };
    }
}
function within(value: number, l: { max: number } | { min: number }): boolean {
    // NaN: the loop body never runs.
    if (Number.isNaN(value)) return true;
    return "max" in l ? value <= l.max : value >= l.min;
}

/** Annotates fn with integer ranges and loop representation facts (see above). */
export function annotateRepresentations(
    input: FunctionIR,
    analysis = new LoopAnalysis(),
): FunctionIR {
    const fn = strip(input);
    if (fn.blocks.length > maxBlocks) return fn;
    const hasBits = fn.blocks.some((block) =>
        block.operations.some(
            (op) =>
                (op.kind === "binary" &&
                    (bitwise.has(op.operator) || op.operator === ">>>")) ||
                (op.kind === "unary" && op.operator === "~"),
        ),
    );
    const mapped = fn.blocks.some((block) =>
        block.operations.some((op) => op.kind === "newArguments"),
    );
    const loops = mapped ? [] : analysis.find(fn).slice(0, maxLoops);
    if (!loops.length && !hasBits) return fn;
    // All induction trials and escape checks see the same final CFG. Only
    // loops need the per-operation snapshots (for suspension escapes).
    const liveness = loops.length ? analyzeLiveness(fn) : undefined;
    const numbers = numberStates(fn, liveness);
    // Operations whose result is an int32 (or uint32) whatever the loops do.
    const int32Results = new Set<Operation>(),
        uint32Results = new Set<Operation>(),
        numberResults = new Set<Operation>();
    fn.blocks.forEach((block, i) => {
        const start = numbers[i];
        if (!start) return;
        const state = new Set(start);
        for (const op of block.operations) {
            if (op.kind === "binary") {
                if (op.operator === ">>>") uint32Results.add(op);
                else if (
                    bitwise.has(op.operator) &&
                    (state.has(op.left) || state.has(op.right))
                )
                    int32Results.add(op);
            } else if (
                op.kind === "unary" &&
                op.operator === "~" &&
                state.has(op.argument)
            )
                int32Results.add(op);
            if (
                liveness &&
                ((op.kind === "constant" && typeof op.value === "number") ||
                    producesNumber(op, state))
            )
                numberResults.add(op);
            stepNumbers(op, state);
        }
    });

    // Bitwise marks depend on Number facts alone. No induction or loop
    // range consumer remains when the graph has no eligible loops.
    if (!liveness)
        return {
            ...fn,
            blocks: markRanges(fn, int32Results, uint32Results),
        };

    // Int32 induction variables.
    const byId = analysis.byId(fn),
        allDefs = new Map<number, Operation[]>(),
        handlerTargets = new Set<number>(),
        guardedHeaders = new Set<number>();
    for (const block of fn.blocks) {
        const last = block.operations.at(-1),
            t = block.terminator;
        if (
            t.kind === "branch" &&
            last?.kind === "call" &&
            last.target === "rt.typedLoopGuard" &&
            last.dest === t.condition
        )
            guardedHeaders.add(t.yes);
        if (block.exceptionTarget !== undefined)
            handlerTargets.add(block.exceptionTarget);
        for (const op of block.operations) {
            if (op.kind === "pushHandler") handlerTargets.add(op.target);
            for (const d of definitions(op)) {
                if (!allDefs.has(d)) allDefs.set(d, []);
                allDefs.get(d)!.push(op);
            }
        }
    }
    const candidates: Candidate[] = [];
    for (const { header, blocks } of loops) {
        const c = inductionShape(
            fn,
            byId,
            header,
            blocks,
            allDefs,
            handlerTargets,
            guardedHeaders.has(header),
        );
        if (c) candidates.push(c);
    }
    const index = new Map(fn.blocks.map((b, i) => [b.id, i]));
    let assumed = new Set(candidates),
        assumedSteps = new Set<Operation>(),
        int32: (Set<number> | null)[] = [];
    // The int32 slots across one operation, the assumed steps giving int32s.
    const stepInt32 = (op: Operation, state: Set<number>) => {
        const yes =
            op.kind === "constant"
                ? isInt32(op.value)
                : op.kind === "copy"
                  ? state.has(op.source)
                  : int32Results.has(op) || assumedSteps.has(op);
        for (const d of definitions(op)) state.delete(d);
        if (yes && "dest" in op) state.add(op.dest);
    };
    /** The int32 slots before operation k of block id (k = length: at its end). */
    const int32Before = (id: number, k: number): Set<number> | null => {
        const i = index.get(id)!,
            start = int32[i];
        if (!start) return null;
        const state = new Set(start),
            ops = fn.blocks[i]!.operations;
        for (let j = 0; j < k; j++) stepInt32(ops[j]!, state);
        return state;
    };
    type Verdict = "int32" | "check" | "checkStart" | "no";
    /** Whether c's start and steps hold up; then whether its bound needs no check. */
    const verdict = (c: Candidate): Verdict => {
        // Require an int32 start on every entry or check it at runtime.
        let entries = 0,
            checkStart = false;
        for (const block of fn.blocks) {
            if (c.blocks.has(block.id)) continue;
            if (!terminatorTargets(block.terminator).includes(c.header))
                continue;
            const out = int32Before(block.id, block.operations.length);
            if (out === null) continue;
            if (!out.has(c.slot)) {
                // The view guard admits -0 and starts outside int32. Only
                // the register copy can rely on an additional range check.
                if (!guardedHeaders.has(c.header) || c.boundValue !== undefined)
                    return "no";
                checkStart = true;
            }
            entries++;
        }
        if (!entries) return "no";
        // `i += c`: c holds its constant there.
        for (const s of c.steps) {
            if (s.constant < 0) continue;
            for (const id of c.blocks) {
                const k = byId.get(id)!.operations.indexOf(s.op);
                if (k < 0) continue;
                const before = int32Before(id, k);
                if (before && !before.has(s.constant)) return "no";
            }
        }
        if (checkStart) return "checkStart";
        const l = limit(c);
        if (c.boundValue !== undefined)
            return within(c.boundValue, l) ? "int32" : "no";
        const atHeader = int32[index.get(c.header)!];
        if (
            atHeader?.has(c.bound) &&
            within("max" in l ? int32Max : int32Min, l)
        )
            return "int32";
        return "check";
    };
    let verdicts = new Map<Candidate, Verdict>();
    for (;;) {
        assumedSteps = new Set(
            [...assumed].flatMap((c) => c.steps.map((s) => s.op)),
        );
        int32 = solveForwardMust(fn, stepInt32, undefined, liveness);
        verdicts = new Map(candidates.map((c) => [c, verdict(c)]));
        const kept = new Set(
            [...assumed].filter((c) => verdicts.get(c) === "int32"),
        );
        if (kept.size === assumed.size) break;
        assumed = kept;
    }
    // (Fewer assumptions cannot prove more: a dropped candidate stays dropped.)
    for (const c of candidates)
        if (verdicts.get(c) === "int32" && !assumed.has(c))
            verdicts.set(c, "check");

    // Unboxed slots per loop.
    const representations: LoopRepresentationIR[] = [];
    const floor = liveFloor(fn);
    for (const { header, blocks: members } of loops) {
        const h = index.get(header)!,
            atHeader = numbers[h];
        if (!atHeader) continue;
        const loopBlocks = fn.blocks.filter((b) => members.has(b.id));
        loopBlocks.sort(
            (x, y) => Number(y.id === header) - Number(x.id === header),
        );
        const induction: InductionVariableIR[] = [];
        for (const c of candidates) {
            if (c.header !== header) continue;
            const v = verdicts.get(c);
            if (v === "no" || v === undefined) continue;
            const iv: InductionVariableIR = {
                slot: c.slot,
                operator: c.operator,
                bound: c.bound,
                ...(c.boundValue !== undefined
                    ? { boundValue: c.boundValue }
                    : {}),
                step: c.step,
                int32: v === "int32",
            };
            if (v !== "int32") {
                iv.entryCheck = limit(c);
                if (v === "checkStart") iv.entryCheck.checkStart = true;
            }
            induction.push(iv);
        }
        const facts = unboxedSlots(
            loopBlocks,
            members,
            liveness,
            floor,
            atHeader,
            numberResults,
        );
        for (const u of facts.unboxed)
            if (induction.some((x) => x.int32 && x.slot === u.slot))
                u.int32 = true;
        if (!induction.length && !facts.unboxed.length) continue;
        const views = integerRanges(
            loopBlocks,
            facts.unboxed,
            int32[h]!,
            int32Results,
            uint32Results,
            guardedHeaders.has(header),
        );
        representations.push({
            ...(views.length ? { integerViews: views } : {}),
            header,
            blocks: loopBlocks.map((b) => b.id),
            induction,
            unboxed: facts.unboxed,
            escapes: facts.escapes,
        });
    }
    return {
        ...fn,
        ...(representations.length ? { representations } : {}),
        blocks: markRanges(fn, int32Results, uint32Results, assumedSteps),
    };
}

function markRanges(
    fn: FunctionIR,
    int32Results: ReadonlySet<Operation>,
    uint32Results: ReadonlySet<Operation>,
    int32Steps?: ReadonlySet<Operation>,
): BlockIR[] {
    const signed = (op: Operation) =>
        int32Results.has(op) || int32Steps?.has(op);
    return fn.blocks.map((block) => {
        if (!block.operations.some((op) => signed(op) || uint32Results.has(op)))
            return block;
        return {
            ...block,
            operations: block.operations.map((op) =>
                signed(op)
                    ? ({ ...op, int32: true } as Operation)
                    : uint32Results.has(op)
                      ? ({ ...op, uint32: true } as Operation)
                      : op,
            ),
        };
    });
}

/** Propagate only closed, exact intervals. A loop-carried bitwise result
 * also needs an int32 entry proof. Cyclic arithmetic and unknown operands
 * simply stay doubles. Use the same endpoint checks as affine indices,
 * additionally excluding negative zero (observable for Number results). */
function integerRanges(
    blocks: BlockIR[],
    slots: UnboxedSlotIR[],
    entry: ReadonlySet<number>,
    signed: ReadonlySet<Operation>,
    unsigned: ReadonlySet<Operation>,
    guarded: boolean,
) {
    const defs = new Map<number, Operation[]>();
    let bits = false;
    for (const block of blocks)
        for (const op of block.operations) {
            bits ||= signed.has(op) || unsigned.has(op);
            for (const d of definitions(op)) {
                if (!defs.has(d)) defs.set(d, []);
                defs.get(d)!.push(op);
            }
        }
    // Prefer the general double copy for floating-point loops. A bitwise
    // consumer makes a second, integer-only specialization worthwhile.
    const views = new Set<number>();
    if (guarded && bits)
        for (const block of blocks)
            for (const op of block.operations)
                if (
                    op.kind === "property" &&
                    op.unchecked &&
                    op.typedAccess &&
                    !defs.has(op.object)
                )
                    views.add(op.object);
    const ranges = new Map<number, IntegerInterval>();
    const range = (min: number, max: number) => ({ min, max });
    const int = range(int32Min, int32Max);
    const transfer = (op: Operation) => {
        if (signed.has(op)) return int;
        if (unsigned.has(op)) return range(0, 2 ** 32 - 1);
        if (
            op.kind === "property" &&
            op.unchecked &&
            op.typedAccess &&
            views.has(op.object)
        )
            return range(int32Min, 2 ** 32 - 1);
        if (
            op.kind === "constant" &&
            typeof op.value === "number" &&
            Number.isSafeInteger(op.value) &&
            !Object.is(op.value, -0)
        )
            return range(op.value, op.value);
        if (op.kind === "copy") return ranges.get(op.source);
        if (op.kind !== "binary" || !op.numeric) return;
        const x = ranges.get(op.left),
            y = ranges.get(op.right);
        if (!x || !y) return;
        if (op.operator === "*") {
            const zero = (v: IntegerInterval) => v.min <= 0 && v.max >= 0;
            if ((zero(x) && y.min < 0) || (zero(y) && x.min < 0)) return;
        }
        return exactInterval(op.operator, x, y);
    };
    for (const u of slots) if (u.int32) ranges.set(u.slot, int);
    for (let pass = 0; pass < 8; pass++) {
        let changed = false;
        for (const u of slots) {
            if (
                ranges.has(u.slot) ||
                !u.written ||
                (u.liveIn && !entry.has(u.slot))
            )
                continue;
            const sources = defs.get(u.slot)!;
            const values = sources.map(transfer);
            if (values.some((v) => !v)) continue;
            let min = u.liveIn ? int32Min : Infinity,
                max = u.liveIn ? int32Max : -Infinity;
            for (const v of values) {
                min = Math.min(min, v!.min);
                max = Math.max(max, v!.max);
            }
            ranges.set(u.slot, range(min, max));
            u.integerRange = { min, max };
            changed = true;
        }
        if (!changed) break;
    }
    return [...views];
}

/** The eligible slots of one loop and their escapes (see above). */
function unboxedSlots(
    loop: readonly BlockIR[],
    members: ReadonlySet<number>,
    liveness: ReturnType<typeof analyzeLiveness>,
    floor: number,
    atHeader: ReadonlySet<number>,
    numberResults: ReadonlySet<Operation>,
): { unboxed: UnboxedSlotIR[]; escapes: UnboxedEscapeIR[] } {
    const header = loop[0]!;
    const liveIn = liveness.get(header.id)!.liveIn;
    const read = new Set<number>(),
        written = new Set<number>(),
        copies: { dest: number; source: number }[] = [];
    const rejected = new Set<number>();
    for (const block of loop) {
        for (const op of block.operations) {
            for (const u of operationUses(op)) read.add(u);
            for (const d of definitions(op)) {
                written.add(d);
                if (op.kind === "copy") copies.push(op);
                else if (!numberResults.has(op) || definitions(op).length > 1)
                    rejected.add(d);
            }
        }
        const use = terminatorUse(block.terminator);
        if (use >= 0) read.add(use);
    }
    const eligible = new Set<number>();
    for (const slot of new Set([...read, ...written]))
        if (
            !rejected.has(slot) &&
            (!isLive(liveIn, slot, floor) || atHeader.has(slot))
        )
            eligible.add(slot);
    // A copy of an ineligible slot makes its destination ineligible.
    for (let changed = true; changed;) {
        changed = false;
        for (const { dest, source } of copies)
            if (eligible.has(dest) && !eligible.has(source)) {
                eligible.delete(dest);
                changed = true;
            }
    }
    const escapes: UnboxedEscapeIR[] = [];
    const escape = (
        slot: number,
        kind: UnboxedEscapeIR["kind"],
        block: number,
        index: number,
        box: boolean,
        target?: number,
    ) =>
        escapes.push({
            slot,
            kind,
            block,
            index,
            ...(target !== undefined ? { target } : {}),
            box,
        });
    for (const block of loop) {
        const ops = block.operations,
            live = liveness.get(block.id)!;
        ops.forEach((op, k) => {
            for (const slot of operationUses(op)) {
                if (!eligible.has(slot)) continue;
                const use = classify(op, slot, eligible);
                if (use) escape(slot, use.kind, block.id, k, use.box);
            }
            if (suspendKinds.has(op.kind)) {
                const after = live.before[k + 1] ?? live.beforeTerminator;
                for (const slot of eligible)
                    if (
                        isLive(after, slot, floor) &&
                        !definitions(op).includes(slot)
                    )
                        escape(slot, "suspend", block.id, k, true);
            }
        });
        const t = block.terminator,
            use = terminatorUse(t);
        if (use >= 0 && eligible.has(use))
            escape(
                use,
                t.kind === "branch"
                    ? "branch"
                    : t.kind === "return"
                      ? "return"
                      : t.kind === "throw"
                        ? "throw"
                        : "generic",
                block.id,
                -1,
                t.kind !== "branch",
            );
        for (const target of new Set(terminatorTargets(t))) {
            if (members.has(target)) continue;
            const into = liveness.get(target)!.liveIn;
            for (const slot of eligible)
                if (isLive(into, slot, floor))
                    escape(slot, "exit", block.id, -1, true, target);
        }
        const handlers = new Set<number>();
        if (block.exceptionTarget !== undefined)
            handlers.add(block.exceptionTarget);
        for (const op of ops)
            if (op.kind === "pushHandler") handlers.add(op.target);
        for (const target of handlers) {
            const into = liveness.get(target)?.liveIn;
            if (!into) continue;
            for (const slot of eligible)
                if (isLive(into, slot, floor))
                    escape(slot, "handler", block.id, -1, true, target);
        }
    }
    const unboxed = [...eligible]
        .sort((x, y) => x - y)
        .map((slot) => ({
            slot,
            read: read.has(slot),
            written: written.has(slot),
            liveIn: isLive(liveIn, slot, floor),
        }));
    return { unboxed, escapes };
}

/** How op reads the unboxed slot (undefined: as a Number operand of a Number operation). */
function classify(
    op: Operation,
    slot: number,
    eligible: ReadonlySet<number>,
): { kind: UnboxedEscapeIR["kind"]; box: boolean } | undefined {
    switch (op.kind) {
        case "selectNumber":
            return undefined;
        case "copy":
            return eligible.has(op.dest)
                ? undefined
                : { kind: "copy", box: true };
        case "binary":
            if (op.numeric) return undefined;
            if (bitwise.has(op.operator) || op.operator === ">>>")
                return { kind: "convert", box: false };
            return { kind: "generic", box: true };
        case "unary":
            if (op.numeric) return undefined;
            if (op.operator === "~") return { kind: "convert", box: false };
            return { kind: "generic", box: true };
        case "property":
            return op.key === slot && op.numericKey && op.object !== slot
                ? { kind: "key", box: false }
                : { kind: "generic", box: true };
        case "setProperty":
            if (op.source === slot) return { kind: "store", box: true };
            return op.key === slot && op.numericKey && op.object !== slot
                ? { kind: "key", box: false }
                : { kind: "generic", box: true };
    }
    if (callKinds.has(op.kind)) return { kind: "call", box: true };
    if (cellKinds.has(op.kind)) return { kind: "cell", box: true };
    if (storeKinds.has(op.kind)) return { kind: "store", box: true };
    if (suspendKinds.has(op.kind)) return { kind: "suspend", box: true };
    return { kind: "generic", box: true };
}
