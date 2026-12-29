import {
    terminatorTargets,
    type BlockIR,
    type FunctionIR,
    type Operation,
} from "./model.js";
import { definitions } from "./copies.js";
import { analyzeBlockLiveness, isLive, liveFloor } from "./liveness.js";

/**
 * Number type inference (roadmap item 15, first step): a forward
 * must-analysis of the slots that hold a Number at each point. An
 * arithmetic, comparison or update operation whose operands are all such
 * slots is marked `numeric`; the code generator then emits it without tag
 * checks and without the generic runtime fallback, and since it cannot reach
 * the runtime, without clearing dead slots before it. An element read or
 * assignment whose key is such a slot is marked `numericKey` (#240).
 *
 * Numbers come from number constants, from + - * / on Numbers, and from the
 * numeric/increment/decrement/negation unary operators on Numbers. BigInt
 * operands never qualify (their arithmetic allocates), and nothing read
 * from a global, a cell, an ordinary property or a call is assumed to be a Number.
 * Only the successful typedLoopGuard edge admits fixed Number views.
 *
 * Some operators produce a Number whatever their operands are, or throw:
 * unary `+` and `>>>` always, `- * / % ** & | ^ << >>` and `~` when an
 * operand is a Number (mixing a BigInt with a Number is a TypeError). Their
 * results are Numbers although the operations themselves keep their generic
 * code (#146 item 15). A branch on `typeof x === 'number'` makes x a Number
 * on the edge where the test holds (#146 item 15).
 *
 * A block's entry state keeps only slots live there: a temporary that held a
 * Number stays a Number forever, so without pruning every block of a large
 * function carried every such temporary (time and memory blocks × slots).
 */
const arithmetic = new Set(["+", "-", "*", "/"]);
const relation = new Set(["<", "<=", ">", ">=", "==", "===", "!=", "!=="]);
const numericUnary = new Set(["numeric", "increment", "decrement", "-", "+"]);

/**
 * `object[key]` reads and `object[key] = value` assignments whose key is not
 * a literal name: with a Number key (marked `numericKey`) the code generator
 * may access a typed array element inline (#240).
 */
function elementSite(
    op: Operation,
): op is Extract<Operation, { kind: "property" | "setProperty" }> {
    return (
        (op.kind === "property" &&
            op.operation === "get" &&
            op.keyName === undefined) ||
        (op.kind === "setProperty" &&
            !op.define &&
            op.keyName === undefined &&
            op.literalSlot === undefined &&
            op.literalElement === undefined)
    );
}

type State = Set<number> | null;
function intersect(a: Set<number>, b: ReadonlySet<number>): void {
    for (const slot of a) if (!b.has(slot)) a.delete(slot);
}
export function isNumericOperation(
    operation: Operation,
    state: ReadonlySet<number>,
): boolean {
    if (operation.kind === "binary")
        return (
            (arithmetic.has(operation.operator) ||
                relation.has(operation.operator)) &&
            state.has(operation.left) &&
            state.has(operation.right)
        );
    if (operation.kind === "unary")
        return (
            numericUnary.has(operation.operator) &&
            state.has(operation.argument)
        );
    return false;
}
/** Operators whose result is a Number when one operand is (a BigInt with a Number throws). */
const numberWithNumber = new Set([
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
]);
/** Whether operation's result is a Number when the slots in state hold Numbers (or it throws). */
export function producesNumber(
    operation: Operation,
    state: ReadonlySet<number>,
): boolean {
    if (operation.kind === "selectNumber") return true;
    if (operation.kind === "property")
        return (
            operation.operation === "get" &&
            (!!operation.typedLength ||
                (!!operation.unchecked && !!operation.typedAccess))
        );
    if (operation.kind === "binary") {
        const { operator, left, right } = operation;
        if (operator === ">>>") return true;
        if (
            numberWithNumber.has(operator) &&
            (state.has(left) || state.has(right))
        )
            return true;
        return isNumericOperation(operation, state) && arithmetic.has(operator);
    }
    if (operation.kind === "unary")
        return (
            operation.operator === "+" ||
            (operation.operator === "~" && state.has(operation.argument)) ||
            isNumericOperation(operation, state)
        );
    return false;
}
/** The Number facts across one operation. */
export function stepNumbers(operation: Operation, state: Set<number>): void {
    if (operation.kind === "constant") {
        if (typeof operation.value === "number") state.add(operation.dest);
        else state.delete(operation.dest);
        return;
    }
    if (operation.kind === "copy") {
        if (state.has(operation.source)) state.add(operation.dest);
        else state.delete(operation.dest);
        return;
    }
    if (
        operation.kind === "binary" ||
        operation.kind === "unary" ||
        operation.kind === "property" ||
        operation.kind === "selectNumber"
    ) {
        if (producesNumber(operation, state)) state.add(operation.dest);
        else state.delete(operation.dest);
        return;
    }
    if (operation.kind === "getIterator") {
        state.delete(operation.iterator);
        state.delete(operation.next);
    }
    if (operation.kind === "iteratorStep") state.delete(operation.done);
    if (operation.kind === "yieldDelegated") state.delete(operation.mode);
    if ("dest" in operation) state.delete(operation.dest);
}

/**
 * A forward must-analysis over fn's blocks (shared with representations.ts):
 * the slots with some property at each block's entry, null where no block
 * reaches. `step` updates the set across one operation; `edge` may add
 * facts that hold on one terminator edge. Exception edges carry only facts
 * that hold throughout the protected code. Entry sets keep only live slots.
 */
export function solveForwardMust(
    fn: FunctionIR,
    step: (operation: Operation, state: Set<number>) => void,
    edge?: (
        block: number,
        target: number,
        out: Set<number>,
    ) => ReadonlySet<number>,
    liveness = analyzeBlockLiveness(fn),
): (Set<number> | null)[] {
    const index = new Map(fn.blocks.map((block, i) => [block.id, i]));
    const floor = liveFloor(fn);
    const liveAt = (j: number, state: ReadonlySet<number>): Set<number> => {
        const liveIn = liveness.get(fn.blocks[j]!.id)!.liveIn,
            kept = new Set<number>();
        for (const slot of state)
            if (isLive(liveIn, slot, floor)) kept.add(slot);
        return kept;
    };
    const entry: State[] = fn.blocks.map((_, i) =>
        i === 0 ? new Set<number>() : null,
    );
    // Preserve block order, but replay a transfer only when its input changes.
    // A later block can consume a change in this sweep, even at a join.
    const pending = new Uint8Array(fn.blocks.length);
    pending[0] = 1;
    let changed = true;
    while (changed) {
        changed = false;
        fn.blocks.forEach((block, i) => {
            if (!pending[i]) return;
            pending[i] = 0;
            const start = entry[i]!;
            const state = new Set(start);
            let handlers =
                block.exceptionTarget === undefined
                    ? undefined
                    : [block.exceptionTarget];
            let everywhere = handlers && new Set(start);
            for (const operation of block.operations) {
                // A handler can protect operations in this very block, before
                // any successor has an exceptionTarget. The runtime writes
                // the thrown value into the error slot on transfer.
                if (operation.kind === "pushHandler") {
                    (handlers ??= []).push(operation.target);
                    (everywhere ??= new Set(state)).delete(operation.error);
                }
                step(operation, state);
                if (everywhere) intersect(everywhere, state);
            }
            const flow = (target: number, out: ReadonlySet<number>) => {
                const j = index.get(target);
                if (j === undefined) return;
                // Only the first edge needs live-in filtering. The private
                // entry set can only shrink, and transfers use a copy of it.
                const known = entry[j];
                if (known == null) entry[j] = liveAt(j, out);
                else {
                    const size = known.size;
                    intersect(known, out);
                    if (known.size === size) return;
                }
                pending[j] = 1;
                if (j <= i) changed = true;
            };
            for (const target of terminatorTargets(block.terminator))
                flow(target, edge ? edge(i, target, state) : state);
            if (handlers)
                for (const target of handlers) flow(target, everywhere!);
        });
    }
    return entry;
}

/** The slots that hold a Number at the entry of each block (null: unreachable). */
export function numberStates(
    fn: FunctionIR,
    liveness?: ReturnType<typeof analyzeBlockLiveness>,
): (Set<number> | null)[] {
    const guards = fn.blocks.map(numberGuard);
    return solveForwardMust(
        fn,
        stepNumbers,
        (i, target, state) => {
            const guard = guards[i];
            return guard?.target !== target ||
                guard.slots.every((n) => state.has(n))
                ? state
                : new Set([...state, ...guard.slots]);
        },
        liveness,
    );
}

export function markNumericOperations(fn: FunctionIR): FunctionIR {
    if (
        !fn.blocks.some((block) =>
            block.operations.some(
                (op) =>
                    op.kind === "binary" ||
                    op.kind === "unary" ||
                    elementSite(op),
            ),
        )
    )
        return fn;
    const entry = numberStates(fn),
        step = stepNumbers;
    return {
        ...fn,
        blocks: fn.blocks.map((block, i) => {
            const start = entry[i];
            if (start === null) return block;
            const state = new Set(start);
            let marked = false;
            const operations = block.operations.map((operation) => {
                if (elementSite(operation) && state.has(operation.key)) {
                    step(operation, state);
                    marked = true;
                    return { ...operation, numericKey: true } as Operation;
                }
                const numeric = isNumericOperation(operation, state);
                step(operation, state);
                if (!numeric) return operation;
                marked = true;
                // ToNumeric (and unary +) of a Number is the Number itself.
                if (
                    operation.kind === "unary" &&
                    (operation.operator === "numeric" ||
                        operation.operator === "+")
                )
                    return {
                        kind: "copy",
                        dest: operation.dest,
                        source: operation.argument,
                    } as Operation;
                return { ...operation, numeric: true } as Operation;
            });
            return marked ? { ...block, operations } : block;
        }),
    };
}

/**
 * A successful typed loop guard proves the Number inputs recorded by
 * versioning. The remaining primitive checks alone do not rule out strings.
 * A branch on `typeof x === 'number'` (or `!==`) proves the same for x
 * when x has not changed since the test.
 * (When both targets are the same block, nothing is known there.)
 */
function numberGuard(
    block: BlockIR,
): { slots: number[]; target: number } | undefined {
    const t = block.terminator;
    if (t.kind !== "branch" || t.yes === t.no) return undefined;
    const ops = block.operations;
    const last = ops.at(-1);
    if (
        last?.kind === "call" &&
        last.target === "rt.typedLoopGuard" &&
        last.dest === t.condition
    ) {
        const slots = (last.typedNumberArguments ?? [1])
            .map((i) => last.arguments[i])
            .filter((n): n is number => n !== undefined && n !== last.dest);
        return { slots, target: t.yes };
    }
    for (let i = ops.length - 1; i >= 0; i--) {
        const op = ops[i]!;
        if (!definitions(op).includes(t.condition)) continue;
        if (
            op.kind !== "unary" ||
            (op.operator !== "typeofIs:number" &&
                op.operator !== "typeofNot:number") ||
            op.argument === op.dest
        )
            return undefined;
        if (
            ops
                .slice(i + 1)
                .some((later) => definitions(later).includes(op.argument))
        )
            return undefined;
        return {
            slots: [op.argument],
            target: op.operator === "typeofIs:number" ? t.yes : t.no,
        };
    }
    return undefined;
}
