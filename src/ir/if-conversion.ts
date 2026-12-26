import {
    terminatorTargets,
    type FunctionIR,
    type BlockIR,
    type Operation,
} from "./model.js";
import { definitions } from "./copies.js";
import { analyzeLiveness, isLive, liveFloor } from "./liveness.js";
import { numberStates, stepNumbers } from "./numbers.js";

/** Only single-entry arms with the same continuation and exception context. */
function diamonds(fn: FunctionIR) {
    const byId = new Map(fn.blocks.map((b) => [b.id, b]));
    const incoming = new Map<number, number>();
    const edge = (id: number) => incoming.set(id, (incoming.get(id) ?? 0) + 1);
    edge(fn.blocks[0]!.id);
    for (const b of fn.blocks) {
        for (const id of terminatorTargets(b.terminator)) edge(id);
        if (b.exceptionTarget !== undefined) edge(b.exceptionTarget);
        for (const op of b.operations) {
            if (op.kind === "newArguments") return [];
            if (op.kind === "pushHandler") edge(op.target);
        }
    }
    const found = [];
    for (const [index, head] of fn.blocks.entries()) {
        const t = head.terminator;
        if (
            t.kind !== "branch" ||
            incoming.get(t.yes) !== 1 ||
            incoming.get(t.no) !== 1
        )
            continue;
        const yes = byId.get(t.yes)!,
            no = byId.get(t.no)!;
        if (
            yes.terminator.kind !== "jump" ||
            no.terminator.kind !== "jump" ||
            yes.terminator.target !== no.terminator.target ||
            yes.exceptionTarget !== head.exceptionTarget ||
            no.exceptionTarget !== head.exceptionTarget
        )
            continue;
        const join = byId.get(yes.terminator.target)!;
        found.push({
            index,
            head,
            yes,
            no,
            join,
            exclusive: incoming.get(join.id) === 2,
        });
    }
    return found;
}

/** Lowering snapshots the LHS of a[k] = test ? x : y before the branch.
 * Expose the original receiver and counter to affine matching only if both
 * paths preserve the snapshot and its source all the way to the store. */
export function forwardStoreSnapshots(fn: FunctionIR): FunctionIR {
    const replacements = new Map<number, BlockIR>();
    for (const { head, yes, no, join, exclusive } of diamonds(fn)) {
        const store = join.operations[0];
        if (
            !exclusive ||
            store?.kind !== "setProperty" ||
            store.define ||
            store.keyName !== undefined
        )
            continue;
        const changed = new Set(
            [...yes.operations, ...no.operations].flatMap(definitions),
        );
        const alias = new Map<number, number>();
        for (const op of [...head.operations].reverse()) {
            if (
                op.kind === "copy" &&
                !changed.has(op.dest) &&
                !changed.has(op.source)
            )
                alias.set(op.dest, op.source);
            for (const d of definitions(op)) changed.add(d);
        }
        if (!alias.has(store.object) && !alias.has(store.key)) continue;
        replacements.set(join.id, {
            ...join,
            operations: [
                {
                    ...store,
                    object: alias.get(store.object) ?? store.object,
                    key: alias.get(store.key) ?? store.key,
                },
                ...join.operations.slice(1),
            ],
        });
    }
    return replacements.size
        ? { ...fn, blocks: fn.blocks.map((b) => replacements.get(b.id) ?? b) }
        : fn;
}

/** Speculate only silent Number computations. Fresh slots keep the two
 * evaluations independent even when both arms assign the same local. */
export function convertNumberBranches(fn: FunctionIR): FunctionIR {
    const candidates = diamonds(fn).filter(({ head }) => {
        const op = head.operations.at(-1);
        return op?.kind === "binary" && op.numeric;
    });
    if (!candidates.length) return fn;
    const numbers = numberStates(fn),
        live = analyzeLiveness(fn),
        floor = liveFloor(fn);
    const remove = new Set<number>(),
        replacements = new Map<number, BlockIR>();
    let slotCount = fn.slotCount;
    for (const { index, head, yes, no, join } of candidates) {
        const cmp = head.operations.at(-1)!,
            t = head.terminator,
            entry = numbers[index];
        if (
            !entry ||
            t.kind !== "branch" ||
            cmp.kind !== "binary" ||
            t.condition !== cmp.dest ||
            isLive(live.get(head.id)!.liveOut, cmp.dest, floor) ||
            cmp.dest < fn.localCount
        )
            continue;
        const operator = cmp.operator;
        if (
            operator !== "<" &&
            operator !== "<=" &&
            operator !== ">" &&
            operator !== ">="
        )
            continue;
        const prefix = head.operations.slice(0, -1);
        const state = new Set(entry);
        for (const op of prefix) stepNumbers(op, state);
        if (!state.has(cmp.left) || !state.has(cmp.right)) continue;
        const a = yes.operations.at(-1),
            b = no.operations.at(-1);
        if (!a || !b) continue;
        let next = slotCount,
            dest: number;
        let store: Operation | undefined;
        if (
            a.kind === "setProperty" &&
            b.kind === "setProperty" &&
            a.unchecked &&
            b.unchecked &&
            a.typedAccess &&
            b.typedAccess &&
            a.object === b.object &&
            a.key === b.key &&
            a.strict === b.strict
        ) {
            dest = next++;
            store = { ...a, source: dest };
        } else if ("dest" in a && "dest" in b && a.dest === b.dest)
            dest = a.dest;
        else continue;
        const arm = (block: BlockIR) => {
            if (block.operations.length > 8) return;
            const renamed = new Map<number, number>();
            const read = (slot: number) =>
                renamed.get(slot) ?? (state.has(slot) ? slot : undefined);
            for (const op of block.operations) {
                if (
                    op.kind === "setProperty" &&
                    op === block.operations.at(-1) &&
                    store
                )
                    return read(op.source);
                if (!("dest" in op)) return;
                if (
                    store?.kind === "setProperty" &&
                    (op.dest === store.object || op.dest === store.key)
                )
                    return;
                if (
                    op !== block.operations.at(-1) &&
                    (op.dest < fn.localCount ||
                        isLive(live.get(block.id)!.liveOut, op.dest, floor))
                )
                    return;
                if (op.kind === "copy") {
                    const source = read(op.source);
                    if (source === undefined) return;
                    renamed.set(op.dest, source);
                    continue;
                }
                const temp = next++;
                if (op.kind === "constant" && typeof op.value === "number")
                    prefix.push({ ...op, dest: temp });
                else if (
                    op.kind === "binary" &&
                    op.numeric &&
                    ["+", "-", "*", "/"].includes(op.operator)
                ) {
                    const left = read(op.left),
                        right = read(op.right);
                    if (left === undefined || right === undefined) return;
                    prefix.push({ ...op, dest: temp, left, right });
                } else if (
                    op.kind === "unary" &&
                    op.numeric &&
                    op.operator === "-"
                ) {
                    const argument = read(op.argument);
                    if (argument === undefined) return;
                    prefix.push({ ...op, dest: temp, argument });
                } else return;
                renamed.set(op.dest, temp);
            }
            return renamed.get(dest);
        };
        const y = arm(yes),
            n = arm(no);
        if (y === undefined || n === undefined) continue;
        prefix.push({
            kind: "selectNumber",
            operator,
            left: cmp.left,
            right: cmp.right,
            yes: y,
            no: n,
            dest,
        });
        if (store) prefix.push(store);
        slotCount = next;
        replacements.set(head.id, {
            ...head,
            operations: prefix,
            terminator: { kind: "jump", target: join.id },
        });
        remove.add(yes.id);
        remove.add(no.id);
    }
    return remove.size
        ? {
              ...fn,
              slotCount,
              blocks: fn.blocks
                  .filter((b) => !remove.has(b.id))
                  .map((b) => replacements.get(b.id) ?? b),
          }
        : fn;
}
