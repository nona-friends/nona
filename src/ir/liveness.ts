import type { BlockIR, FunctionIR, Operation, Terminator } from "./model.js";

export interface BlockLiveness {
    readonly liveIn: ReadonlySet<number>;
    readonly liveOut: ReadonlySet<number>;
    readonly before: readonly ReadonlySet<number>[];
    readonly beforeTerminator: ReadonlySet<number>;
}

/**
 * Functions with very many locals (a bundle's top-level scope wrapped in one
 * function, such as typescript.js with tens of thousands of declarations)
 * treat their locals as live everywhere: tracking them per operation needs
 * memory and time proportional to locals times operations. Below the returned
 * floor every slot counts as live; liveness sets only hold slots at or above
 * it (temporaries). Ordinary functions track every slot (floor 0).
 */
// NONA_PINNED_LOCALS overrides the threshold (tests run the suite with 0 to
// exercise always-live locals in every function).
export const pinnedLocalThreshold = Number(
    globalThis.process?.env?.NONA_PINNED_LOCALS ?? 256,
);
export function liveFloor(fn: FunctionIR): number {
    return fn.localCount > pinnedLocalThreshold ? fn.localCount : 0;
}
/** Whether slot is live in a set computed for fn (see liveFloor). */
export function isLive(
    set: ReadonlySet<number>,
    slot: number,
    floor: number,
): boolean {
    return slot < floor || set.has(slot);
}
/** A work set that ignores slots below the floor. */
class FloorSet extends Set<number> {
    // (Set's constructor calls add before fields are set: values are added after.)
    readonly floor: number;
    constructor(floor: number, values?: Iterable<number>) {
        super();
        this.floor = floor;
        if (values) for (const value of values) this.add(value);
    }
    override add(value: number): this {
        return value >= this.floor ? super.add(value) : this;
    }
}

function unreachable(value: never): never {
    throw new Error(`Unknown IR variant: ${JSON.stringify(value)}`);
}

/** The slots an operation reads (its destination too when it reads it). */
export function operationUses(operation: Operation): number[] {
    const uses = new Set<number>();
    transfer(operation, uses);
    return [...uses];
}

function transfer(operation: Operation, live: Set<number>): void {
    // Kill before adding uses: an operation may read its own destination.
    if ("dest" in operation) live.delete(operation.dest);
    if (operation.kind === "getIterator")
        (live.delete(operation.iterator), live.delete(operation.next));
    if (operation.kind === "iteratorStep") live.delete(operation.done);
    if (operation.kind === "yieldDelegated") live.delete(operation.mode);
    if (operation.kind === "superConstructor" && operation.func !== undefined)
        live.add(operation.func);
    switch (operation.kind) {
        case "pushHandler":
        case "popHandler":
        case "generatorInitialSuspend":
            return;
        case "newTarget":
        case "superBase":
        case "superConstructor":
        case "superReceiver":
        case "currentThis":
        case "currentFunction":
        case "loadCapture":
        case "newRestArray":
        case "uninitialized":
        case "immutableWrite":
        case "constant":
        case "loadGlobal":
        case "globalObject":
        case "readGlobalProperty":
            return;
        case "newObject":
            if (operation.literal)
                for (const n of [
                    ...operation.literal.keys,
                    ...operation.literal.values,
                ])
                    live.add(n);
            for (const n of operation.elementValues ?? []) live.add(n);
            return;
        case "superGet":
            live.add(operation.object);
            live.add(operation.key);
            live.add(operation.receiver);
            return;
        case "superSet":
            live.add(operation.object);
            live.add(operation.key);
            live.add(operation.receiver);
            live.add(operation.source);
            return;
        case "property":
            live.add(operation.object);
            live.add(operation.key);
            return;
        case "privateGet":
            live.add(operation.object);
            live.add(operation.name);
            return;
        case "privateSet":
            live.add(operation.object);
            live.add(operation.name);
            live.add(operation.source);
            return;
        case "newInstance":
            live.add(operation.callee);
            return;
        case "forInKeys":
            live.add(operation.object);
            return;
        case "forInHas":
            live.add(operation.object);
            live.add(operation.key);
            return;
        case "getIterator":
            live.add(operation.object);
            return;
        case "iteratorStep":
            live.add(operation.iterator);
            live.add(operation.next);
            return;
        case "iteratorClose":
            live.add(operation.iterator);
            return;
        case "requireIterable":
            live.add(operation.object);
            return;
        case "forOfValue":
            live.add(operation.iterable);
            live.add(operation.index);
            return;
        case "newArguments":
            for (const parameter of operation.parameters)
                if (parameter >= 0) live.add(parameter);
            return;
        case "constructorResult":
            live.add(operation.result);
            live.add(operation.instance);
            return;
        case "derivedReturn":
            live.add(operation.source);
            return;
        case "defineAccessor":
        case "setProperty":
        case "defineDataProperty":
        case "defineField":
            live.add(operation.object);
            live.add(operation.key);
            live.add(operation.source);
            return;
        case "setPrototype":
            live.add(operation.object);
            live.add(operation.prototype);
            return;
        case "setFunctionHomeObject":
            live.add(operation.func);
            live.add(operation.homeObject);
            return;
        case "setCurrentThis":
            live.add(operation.source);
            return;
        case "validateClassHeritage":
            live.add(operation.base);
            return;
        case "validateClassPrototype":
            live.add(operation.prototype);
            return;
        case "checkInitialized":
        case "checkResolvable":
            live.add(operation.slot);
            return;
        case "copy":
        case "storeGlobal":
        case "newCell":
            live.add(operation.source);
            return;
        case "realmFunction":
            live.add(operation.ctor);
            return;
        case "isFunctionCode":
            live.add(operation.callee);
            return;
        case "newFunction":
            if (operation.homeObject !== undefined)
                live.add(operation.homeObject);
            for (const capture of operation.captures ?? []) live.add(capture);
            if (operation.nameSlot !== undefined) live.add(operation.nameSlot);
            return;
        case "readCell":
            live.add(operation.cell);
            return;
        case "writeCell":
            live.add(operation.cell);
            live.add(operation.source);
            return;
        case "unary":
            live.add(operation.argument);
            return;
        case "selectNumber":
            live.add(operation.yes);
            live.add(operation.no);
            live.add(operation.left);
            live.add(operation.right);
            return;
        case "binary":
            live.add(operation.left);
            live.add(operation.right);
            return;
        case "call":
            for (const argument of operation.arguments) live.add(argument);
            return;
        case "invoke":
            live.add(operation.callee);
            if (operation.receiver !== undefined) live.add(operation.receiver);
            if (operation.newTarget !== undefined)
                live.add(operation.newTarget);
            for (const argument of operation.arguments) live.add(argument);
            return;
        case "constructForward":
            live.add(operation.callee);
            live.add(operation.receiver);
            live.add(operation.newTarget);
            return;
        case "invokeArray":
            live.add(operation.callee);
            live.add(operation.array);
            if (operation.receiver !== undefined) live.add(operation.receiver);
            if (operation.newTarget !== undefined)
                live.add(operation.newTarget);
            return;
        case "yield":
        case "await":
            live.add(operation.source);
            return;
        case "yieldDelegated":
            live.add(operation.source);
            return;
        case "requireObject":
            live.add(operation.source);
            return;
        case "nullishDestructure":
            live.add(operation.source);
            if (operation.key !== undefined) live.add(operation.key);
            return;
        default:
            unreachable(operation);
    }
}

function successors(terminator: Terminator): number[] {
    switch (terminator.kind) {
        case "jump":
            return [terminator.target];
        case "branch":
            return [terminator.yes, terminator.no];
        case "switch":
            return [...terminator.targets, terminator.otherwise];
        case "throw":
        case "return":
            return [];
        default:
            return unreachable(terminator);
    }
}

function readTerminator(terminator: Terminator, live: Set<number>): void {
    switch (terminator.kind) {
        case "jump":
            return;
        case "branch":
            live.add(terminator.condition);
            return;
        case "switch":
            live.add(terminator.value);
            return;
        case "throw":
        case "return":
            if (terminator.value >= 0) live.add(terminator.value);
            return;
        default:
            unreachable(terminator);
    }
}

function equal(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
    if (a.size !== b.size) return false;
    for (const slot of a) if (!b.has(slot)) return false;
    return true;
}

/** Backward may-liveness over the complete CFG, including loop back edges.
 * Globals are roots independently; only local Value slots are represented here. */
function solveLiveness(fn: FunctionIR) {
    const floor = liveFloor(fn),
        work = (values?: Iterable<number>) =>
            floor ? new FloorSet(floor, values) : new Set<number>(values);
    const boundaries = new Map<
        number,
        { liveIn: Set<number>; liveOut: Set<number> }
    >();
    const predecessors = new Map<number, number[]>();
    for (const block of fn.blocks) {
        if (boundaries.has(block.id))
            throw new Error(`Duplicate IR block ${block.id}`);
        boundaries.set(block.id, { liveIn: new Set(), liveOut: new Set() });
        predecessors.set(block.id, []);
    }
    function transferBlock(
        block: BlockIR,
        live: Set<number>,
        before?: Set<number>[],
    ) {
        const handler =
            block.exceptionTarget === undefined
                ? undefined
                : boundaries.get(block.exceptionTarget)!.liveIn;
        for (let i = block.operations.length - 1; i >= 0; i--) {
            transfer(block.operations[i]!, live);
            if (handler) for (const slot of handler) live.add(slot);
            if (before) before[i] = new Set(live);
        }
    }
    // Visit every block once, including unreachable ones. Record dependencies
    // as we read them: a predecessor not yet seen is already pending. Later
    // sweeps need only revisit readers of a changed live-in set.
    const pending = new Uint8Array(fn.blocks.length).fill(1);
    let first = true;
    let changed: boolean;
    do {
        changed = false;
        for (let index = fn.blocks.length - 1; index >= 0; index--) {
            if (!pending[index]) continue;
            pending[index] = 0;
            const block = fn.blocks[index]!,
                boundary = boundaries.get(block.id)!,
                out = new Set<number>();
            const targets = successors(block.terminator);
            if (block.exceptionTarget !== undefined)
                targets.push(block.exceptionTarget);
            for (const target of targets) {
                const next = boundaries.get(target);
                if (!next) throw new Error(`Missing IR successor ${target}`);
                if (first) predecessors.get(target)!.push(index);
                for (const slot of next.liveIn) out.add(slot);
            }
            const live = work(out);
            readTerminator(block.terminator, live);
            transferBlock(block, live);
            boundary.liveOut = out;
            if (!equal(live, boundary.liveIn)) {
                boundary.liveIn = live;
                for (const reader of predecessors.get(block.id)!) {
                    pending[reader] = 1;
                    if (reader >= index) changed = true;
                }
            }
        }
        first = false;
    } while (changed);
    return { boundaries, work, transferBlock };
}

/** Data flow across block boundaries needs no per-operation snapshots. */
export function analyzeBlockLiveness(
    fn: FunctionIR,
): ReadonlyMap<number, Pick<BlockLiveness, "liveIn" | "liveOut">> {
    return solveLiveness(fn).boundaries;
}

/** Returned sets are separate snapshots, never aliases of the mutable work set. */
export function analyzeLiveness(
    fn: FunctionIR,
): ReadonlyMap<number, BlockLiveness> {
    const { boundaries, work, transferBlock } = solveLiveness(fn);
    const result = new Map<number, BlockLiveness>();
    for (const block of fn.blocks) {
        const { liveIn, liveOut } = boundaries.get(block.id)!,
            live = work(liveOut);
        readTerminator(block.terminator, live);
        const beforeTerminator = new Set(live),
            before: Set<number>[] = [];
        transferBlock(block, live, before);
        result.set(block.id, {
            liveIn,
            liveOut,
            before,
            beforeTerminator,
        });
    }
    return result;
}
