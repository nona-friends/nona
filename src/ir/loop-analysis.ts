import {
    terminatorTargets,
    type BlockIR,
    type InductionVariableIR,
    type Operation,
} from "./model.js";
import { definitions } from "./copies.js";

export const isInt32 = (value: unknown): value is number =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= -(2 ** 31) &&
    value < 2 ** 31 &&
    !Object.is(value, -0);

type Comparison = InductionVariableIR["operator"];
const flipped: Record<Comparison, Comparison> = {
    "<": ">",
    "<=": ">=",
    ">": "<",
    ">=": "<=",
};

/** Match a natural-loop test by binding (IR slot), in either operand order. */
export function matchCounter(
    head: BlockIR,
    blocks: ReadonlySet<number>,
    loopDefs: ReadonlyMap<number, Operation[]>,
) {
    const t = head.terminator;
    if (
        t.kind !== "branch" ||
        t.yes === t.no ||
        !blocks.has(t.yes) ||
        blocks.has(t.no)
    )
        return undefined;
    const ops = head.operations;
    let at = -1;
    for (let k = ops.length - 1; k >= 0 && at < 0; k--)
        if (definitions(ops[k]!).includes(t.condition)) at = k;
    const compare = ops[at];
    if (
        compare?.kind !== "binary" ||
        !(compare.operator in flipped) ||
        compare.left === compare.right
    )
        return undefined;
    // The counter must be updated outside the header. The bound may
    // instead be computed by the header (callers validate its source).
    const changes = (slot: number) =>
        loopDefs.has(slot) && !ops.some((op) => definitions(op).includes(slot));
    let slot: number, bound: number, operator: Comparison;
    if (changes(compare.left) && !changes(compare.right)) {
        slot = compare.left;
        bound = compare.right;
        operator = compare.operator as Comparison;
    } else if (changes(compare.right) && !changes(compare.left)) {
        slot = compare.right;
        bound = compare.left;
        operator = flipped[compare.operator as Comparison];
    } else return undefined;
    if (ops.slice(at).some((op) => definitions(op).includes(bound)))
        return undefined;
    return { slot, bound, operator, at, body: t.yes };
}

/** The constant operand still needs a reaching-value proof at the step. */
export function matchStep(
    op: Operation,
    slot: number,
    valueOf: (slot: number) => number | undefined,
) {
    let delta: number | undefined,
        constant = -1;
    if (op.kind === "unary" && op.argument === slot && op.dest === slot)
        delta =
            op.operator === "increment"
                ? 1
                : op.operator === "decrement"
                  ? -1
                  : undefined;
    else if (
        op.kind === "binary" &&
        op.dest === slot &&
        (op.operator === "+" || op.operator === "-")
    ) {
        constant =
            op.left === slot
                ? op.right
                : op.operator === "+" && op.right === slot
                  ? op.left
                  : -1;
        const value =
            constant >= 0 && constant !== slot ? valueOf(constant) : undefined;
        if (value !== undefined && isInt32(value))
            delta = op.operator === "+" ? value : -value;
    }
    return delta === undefined ? undefined : { delta, constant };
}

/** Local snapshots of the tested binding. The caller clears the proof at
 * joins and after the first change to the counter. Under the heap guard,
 * 0 < i <= INT32_MAX, so both shifts of i - 1 give a parent in [0,i).
 * ToNumeric is the identity only on the guarded Number induction. */
export function counterSnapshots(counter: number) {
    type Snapshot =
        "counter" | "one" | "previous" | "parent" | "next" | "decremented";
    const slots = new Map<number, Snapshot>();
    const get = (s: number) => (s === counter ? "counter" : slots.get(s));
    function result(op: Operation): Snapshot | undefined {
        if (op.kind === "copy") return get(op.source);
        if (op.kind === "constant" && op.value === 1) return "one";
        if (op.kind === "unary" && get(op.argument) === "counter") {
            if (op.operator === "numeric") return "counter";
            if (op.operator === "increment") return "next";
            if (op.operator === "decrement") return "decremented";
        }
        if (op.kind !== "binary" || get(op.right) !== "one") return;
        if (op.operator === "-" && get(op.left) === "counter")
            return "previous";
        if (
            (op.operator === ">>" || op.operator === ">>>") &&
            get(op.left) === "previous"
        )
            return "parent";
    }
    function record(op: Operation) {
        if (!("dest" in op)) return;
        const value = result(op);
        if (value) slots.set(op.dest, value);
        else slots.delete(op.dest);
    }
    function step(op: Operation) {
        const value = result(op);
        if (value === "next") return { delta: 1 };
        if (value === "decremented") return { delta: -1 };
    }
    return { get, result, record, step };
}

/** True only where the header's successful test still describes this slot. */
export function testedEntries(
    byId: ReadonlyMap<number, BlockIR>,
    blocks: ReadonlySet<number>,
    header: number,
    body: number,
    slot: number,
) {
    const checkedIn = new Map<number, boolean>();
    for (const id of blocks) checkedIn.set(id, id !== header);
    for (let changed = true; changed;) {
        changed = false;
        const clear = (target: number) => {
            if (blocks.has(target) && checkedIn.get(target)) {
                checkedIn.set(target, false);
                changed = true;
            }
        };
        for (const id of blocks) {
            const block = byId.get(id)!;
            let checked = id !== header && checkedIn.get(id)!;
            for (const op of block.operations) {
                if (op.kind === "pushHandler") clear(op.target);
                if (definitions(op).includes(slot)) checked = false;
            }
            if (block.exceptionTarget !== undefined)
                clear(block.exceptionTarget);
            for (const target of terminatorTargets(block.terminator))
                if (
                    target !== header &&
                    !(id === header ? target === body : checked)
                )
                    clear(target);
        }
    }
    return checkedIn;
}

export interface IntegerInterval {
    min: number;
    max: number;
}

/** All inputs are exact integers. Reject overflow at this operation,
 * even when a later operation could bring the result back into range.
 * The caller separately decides whether signed zero is observable. */
export function exactInterval(
    operator: string,
    x: IntegerInterval,
    y: IntegerInterval,
): IntegerInterval | undefined {
    let min: number, max: number;
    switch (operator) {
        case "+":
            min = x.min + y.min;
            max = x.max + y.max;
            break;
        case "-":
            min = x.min - y.max;
            max = x.max - y.min;
            break;
        case "*": {
            const ends = [
                x.min * y.min,
                x.min * y.max,
                x.max * y.min,
                x.max * y.max,
            ];
            min = Math.min(...ends);
            max = Math.max(...ends);
            break;
        }
        default:
            return;
    }
    if (Number.isSafeInteger(min) && Number.isSafeInteger(max))
        return { min, max };
}

/** One invariant binding (e.g. the enclosing row) and the tested counter.
 * Every intermediate must be exact, even if later terms cancel. */
export interface AffineIndex extends IntegerInterval {
    slope: number;
    invariant?: number;
    second?: number;
    sign?: number;
    invariantProduct?: true;
    strideSlot?: number;
    factor: number;
    offset: number;
}

export const counterIndex: AffineIndex = {
    slope: 1,
    factor: 0,
    offset: 0,
    min: -(2 ** 35),
    max: 2 ** 35,
};
export function invariantIndex(slot: number): AffineIndex {
    return {
        slope: 0,
        invariant: slot,
        factor: 1,
        offset: 0,
        min: -(2 ** 34),
        max: 2 ** 34,
    };
}

/** Transfer through a block in execution order. The caller kills facts at
 * redefinitions and supplies the domain checked by rt.typedLoopGuard. */
export function transferIndex(
    op: Operation,
    get: (slot: number) => AffineIndex | undefined,
): AffineIndex | undefined {
    if (
        op.kind === "constant" &&
        typeof op.value === "number" &&
        Number.isSafeInteger(op.value)
    )
        return {
            slope: 0,
            factor: 0,
            offset: op.value,
            min: op.value,
            max: op.value,
        };
    if (op.kind === "copy") return get(op.source);
    if (op.kind !== "binary") return;
    let x = get(op.left),
        y = get(op.right);
    if (!x || !y) return;
    const complex = (index: AffineIndex) =>
        index.strideSlot !== undefined || index.invariantProduct;
    if (complex(y)) {
        if (op.operator !== "+" || complex(x)) return;
        [x, y] = [y, x];
    }
    if (complex(x)) {
        if (op.operator !== "+" && op.operator !== "-") return;
        if (x.strideSlot !== undefined && y.slope) return;
        if (x.invariantProduct && y.invariant !== undefined) return;
    }
    // A pure counter times a dynamic coefficient. The range guard
    // requires 1..2^17, keeping the product within ±2^52.
    if (op.operator === "*" && (x === counterIndex || y === counterIndex)) {
        const scale = x === counterIndex ? y : x;
        if (
            scale.invariant !== undefined &&
            scale.factor === 1 &&
            scale.second === undefined &&
            !scale.slope &&
            !scale.offset
        )
            return {
                ...counterIndex,
                strideSlot: scale.invariant,
                min: -(2 ** 52),
                max: 2 ** 52,
            };
    }
    // A row origin such as row * width is invariant across the inner loop.
    // The range guard checks both inputs and the product before using it.
    if (
        op.operator === "*" &&
        x.invariant !== undefined &&
        y.invariant !== undefined &&
        x.second === undefined &&
        y.second === undefined &&
        !x.slope &&
        !y.slope &&
        !x.offset &&
        !y.offset &&
        x.factor === 1 &&
        y.factor === 1
    )
        return {
            ...x,
            second: y.invariant,
            invariantProduct: true,
            min: -(2 ** 52),
            max: 2 ** 52,
        };
    const bounds = exactInterval(op.operator, x, y);
    if (!bounds) return;
    if (op.operator === "*") {
        if (x.second !== undefined || y.second !== undefined) return;
        if (x.min === x.max && x.invariant === undefined) [x, y] = [y, x];
        if (y.min !== y.max || y.invariant !== undefined) return;
        const k = y.min;
        return {
            slope: x.slope * k,
            invariant: x.invariant,
            factor: x.factor * k,
            offset: x.offset * k,
            ...bounds,
        };
    } else if (op.operator === "+" || op.operator === "-") {
        const k = op.operator === "+" ? 1 : -1;
        const distinct =
            x.invariant !== undefined &&
            y.invariant !== undefined &&
            x.invariant !== y.invariant;
        if (
            y.second !== undefined ||
            (x.second !== undefined && y.invariant !== undefined)
        )
            return;
        if (distinct && Math.abs(y.factor) !== 1) return;
        // Do not cancel a binding out of the descriptor. It must
        // still be checked as a Number before removing its coercions.
        return {
            second: distinct ? y.invariant : x.second,
            sign: distinct ? k * y.factor : x.sign,
            strideSlot: x.strideSlot,
            invariantProduct: x.invariantProduct,
            slope: x.slope + k * y.slope,
            invariant: x.invariant ?? y.invariant,
            factor: distinct ? x.factor : x.factor + k * y.factor,
            offset: x.offset + k * y.offset,
            ...bounds,
        };
    }
}
