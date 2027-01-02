import type { BlockIR, FunctionIR, ModuleIR, Operation } from "./model.js";
import { terminatorUse } from "./model.js";
import { operationUses } from "./liveness.js";
import { recordProjection } from "./scalar-replacement.js";

type Closure = Extract<Operation, { kind: "newFunction" }>;
type Invoke = Extract<Operation, { kind: "invoke" }>;
type Get = Extract<Operation, { kind: "property" }>;
type Type = "number" | "boolean" | "string" | "record";
interface Callback {
    closure: Closure;
    body: FunctionIR;
    fields?: Map<string, number>;
}
const arithmetic = new Set(["+", "-", "*", "/", "%"]);
const comparisons = new Set(["<", "<=", ">", ">=", "===", "!=="]);

/** A bounded total expression over Numbers. No heap reads, frame inspection,
 * captures, coercion, calls, allocation, handlers, branches or back edges.
 * The result of reduce must remain a Number, including NaN and -0.
 * An immediately consumed record is virtual. Its fields must all be
 * Numbers and the consumer may only perform static own data reads.
 * Merely having the right name or arity never establishes callback identity. */
function callback(
    closure: Closure,
    bodies: ReadonlyMap<string, FunctionIR>,
    stage: "map" | "filter" | "reduce",
    input?: Map<string, number>,
): Callback | undefined {
    const body = bodies.get(closure.target);
    if (
        !body ||
        !body.simpleParameters ||
        body.generator ||
        closure.generator ||
        closure.async ||
        closure.method ||
        closure.classConstructor ||
        closure.homeObject !== undefined ||
        closure.nameSlot !== undefined ||
        closure.captures?.length ||
        body.blocks.length !== 1 ||
        body.slotCount > 128
    )
        return;
    const block = body.blocks[0]!;
    if (
        block.exceptionTarget !== undefined ||
        block.operations.length > 32 ||
        block.terminator.kind !== "return"
    )
        return;
    const fields = stage === "map" ? recordProjection(block) : undefined;
    const types = new Map<number, Type>();
    const element = stage === "reduce" ? 1 : 0;
    // The array argument is intentionally unknown even if it is unused in
    // a declaration with more parameters. Reading it fails this proof.
    for (
        let i = 0;
        i < Math.min(body.parameterCount, stage === "reduce" ? 3 : 2);
        i++
    )
        types.set(i, input && i === element ? "record" : "number");
    for (const op of block.operations) {
        let type: Type | undefined;
        if (fields && op === block.operations.at(-1)) {
            if (
                [...fields.values()].some(
                    (slot) => types.get(slot) !== "number",
                )
            )
                return;
            return { closure, body, fields };
        }
        if (op.kind === "constant") {
            if (
                typeof op.value === "number" ||
                typeof op.value === "boolean" ||
                ((fields || input) && typeof op.value === "string")
            )
                type = typeof op.value as Type;
        } else if (op.kind === "copy") {
            type = types.get(op.source);
            if (type === "record") return;
        } else if (
            op.kind === "property" &&
            op.operation === "get" &&
            types.get(op.object) === "record" &&
            op.keyName !== undefined &&
            input?.has(op.keyName)
        )
            type = "number";
        else if (
            op.kind === "binary" &&
            types.get(op.left) === "number" &&
            types.get(op.right) === "number"
        ) {
            if (arithmetic.has(op.operator)) type = "number";
            else if (comparisons.has(op.operator)) type = "boolean";
        } else if (
            op.kind === "unary" &&
            (op.operator === "+" || op.operator === "-") &&
            types.get(op.argument) === "number"
        )
            type = "number";
        if (!type || !("dest" in op)) return;
        types.set(op.dest, type);
    }
    const result = types.get(block.terminator.value);
    if (result !== "number" && !(stage === "filter" && result === "boolean"))
        return;
    return { closure, body };
}

interface Plan {
    start: number;
    end: number;
    gets: Get[];
    calls: Invoke[];
    callbacks: Callback[];
    preparation: Operation[];
}

/** Facts never cross a block boundary. All argument definitions must occur in
 * this very chain, with no intervening observable operations. Thus joins,
 * loops, unknown calls and prototype writes cannot supply stale facts. The
 * runtime independently checks every mutable heap condition on every entry. */
function plan(
    fn: FunctionIR,
    block: BlockIR,
    start: number,
    bodies: ReadonlyMap<string, FunctionIR>,
    uses: ReadonlyMap<number, number>,
): Plan | undefined {
    const first = block.operations[start]!;
    if (
        first.kind !== "property" ||
        first.operation !== "get" ||
        first.keyName !== "map"
    )
        return;
    const gets: Get[] = [],
        calls: Invoke[] = [],
        preparation: Operation[] = [];
    const defs = new Map<number, Operation>();
    const written = new Set<number>([first.object]);
    let wantGet = true;
    for (
        let end = start;
        end < Math.min(block.operations.length, start + 64);
        end++
    ) {
        const op = block.operations[end]!;
        if ("dest" in op) {
            if (written.has(op.dest)) return;
            written.add(op.dest);
        }
        if (op.kind === "property") {
            if (
                !wantGet ||
                op.operation !== "get" ||
                (op.keyName !== ["map", "filter", "reduce"][calls.length] &&
                    !(calls.length === 1 && op.keyName === "reduce")) ||
                (calls.length && op.object !== calls[calls.length - 1]!.dest)
            )
                return;
            gets.push(op);
            wantGet = false;
        } else if (op.kind === "invoke") {
            const get = gets[calls.length];
            if (
                wantGet ||
                !get ||
                op.callee !== get.dest ||
                op.receiver !== get.object ||
                op.construct ||
                op.newTarget !== undefined ||
                op.tail ||
                op.arguments.length !== (get.keyName === "reduce" ? 2 : 1)
            )
                return;
            calls.push(op);
            wantGet = true;
            if (get.keyName !== "reduce") continue;
            const callbacks: Callback[] = [];
            for (const [stage, call] of calls.entries()) {
                const def = defs.get(call.arguments[0]!);
                if (def?.kind !== "newFunction") return;
                const method = gets[stage]!.keyName;
                if (
                    method !== "map" &&
                    method !== "filter" &&
                    method !== "reduce"
                )
                    return;
                const proof = callback(
                    def,
                    bodies,
                    method,
                    callbacks[0]?.fields,
                );
                if (!proof) return;
                callbacks.push(proof);
            }
            const initial = defs.get(op.arguments[1]!);
            if (
                initial?.kind !== "constant" ||
                typeof initial.value !== "number"
            )
                return;
            // No intermediate identity or method value may escape, including
            // through a handler, a later block or a caller's pinned locals.
            if (
                gets.some((g) => uses.get(g.dest) !== 1) ||
                calls
                    .slice(0, -1)
                    .some(
                        (c) => c.dest < fn.localCount || uses.get(c.dest) !== 2,
                    )
            )
                return;
            return { start, end, gets, calls, callbacks, preparation };
        } else {
            if (
                !("dest" in op) ||
                op.dest < fn.localCount ||
                (op.kind !== "constant" &&
                    op.kind !== "newFunction" &&
                    op.kind !== "copy")
            )
                return;
            if (
                op.kind === "newFunction" &&
                (op.captures?.length ||
                    op.homeObject !== undefined ||
                    op.nameSlot !== undefined ||
                    op.generator ||
                    op.async ||
                    op.classConstructor ||
                    op.method)
            )
                return;
            if (op.kind === "copy" && !defs.has(op.source)) return;
            // No operation may depend on a skipped property access or call.
            defs.set(op.dest, op);
            preparation.push(op);
        }
    }
    return;
}

function fuse(
    fn: FunctionIR,
    bodies: ReadonlyMap<string, FunctionIR>,
    budget: { left: number },
): FunctionIR {
    if (
        fn.generator ||
        fn.id.startsWith("js.regexpVm.") ||
        fn.blocks.length > 512 ||
        fn.blocks.reduce((n, b) => n + b.operations.length, 0) > 20000
    )
        return fn;
    if (
        !fn.blocks.some((b) =>
            b.operations.some(
                (o) => o.kind === "property" && o.keyName === "map",
            ),
        )
    )
        return fn;
    // Count once per caller, rather than rescanning a large caller for each
    // rejected chain. Multiple reads in one operation count as one use site.
    const uses = new Map<number, number>();
    const use = (slot: number) => uses.set(slot, (uses.get(slot) ?? 0) + 1);
    for (const b of fn.blocks) {
        const slot = terminatorUse(b.terminator);
        if (slot >= 0) use(slot);
        for (const op of b.operations)
            for (const slot of new Set(operationUses(op))) use(slot);
    }
    let slotCount = fn.slotCount,
        nextBlock = 1 + Math.max(...fn.blocks.map((b) => b.id)),
        changed = false;
    const fresh = () => slotCount++;
    const blocks: BlockIR[] = [],
        cold: BlockIR[] = [];
    for (const original of fn.blocks) {
        let block = original;
        for (let sites = 0; ; sites++) {
            let p: Plan | undefined;
            if (sites < 8 && budget.left > 0)
                for (let i = 0; i < block.operations.length && !p; i++)
                    p = plan(fn, block, i, bodies, uses);
            if (!p) {
                blocks.push(block);
                break;
            }
            changed = true;
            budget.left--;
            const fallback = nextBlock++,
                entry = nextBlock++,
                header = nextBlock++,
                body = nextBlock++,
                keep = nextBlock++,
                advance = nextBlock++,
                exit = nextBlock++,
                join = nextBlock++;
            const handler =
                block.exceptionTarget === undefined
                    ? {}
                    : { exceptionTarget: block.exceptionTarget };
            const prepared = new Map<number, number>();
            const guardOps: Operation[] = [];
            for (const op of p.preparation) {
                if (!("dest" in op))
                    throw new Error("Invalid pipeline preparation");
                const dest = fresh();
                guardOps.push(
                    op.kind === "copy"
                        ? { ...op, dest, source: prepared.get(op.source)! }
                        : { ...op, dest },
                );
                prepared.set(op.dest, dest);
            }
            const identities = p.callbacks.map(({ closure }) => {
                const dest = fresh();
                guardOps.push({
                    kind: "isFunctionCode",
                    dest,
                    callee: prepared.get(closure.dest)!,
                    target: closure.target,
                });
                return dest;
            });
            const source = p.gets[0]!.object,
                last = p.calls.at(-1)!,
                result = last.dest;
            const initial = prepared.get(last.arguments[1]!)!;
            const admitted = fresh();
            guardOps.push({
                kind: "call",
                dest: admitted,
                target: "rt.arrayPipelineGuard",
                arguments: [source, initial, ...identities],
            });
            blocks.push({
                ...block,
                operations: [
                    ...block.operations.slice(0, p.start),
                    ...guardOps,
                ],
                terminator: {
                    kind: "branch",
                    condition: admitted,
                    yes: entry,
                    no: fallback,
                },
            });
            cold.push({
                id: fallback,
                ...handler,
                operations: block.operations.slice(p.start, p.end + 1),
                terminator: { kind: "jump", target: join },
            });
            const length = fresh(),
                index = fresh(),
                compact = fresh(),
                accumulator = fresh(),
                zero = fresh(),
                one = fresh(),
                condition = fresh(),
                value = fresh();
            const emit = (
                id: number,
                operations: Operation[],
                terminator: BlockIR["terminator"],
            ) => blocks.push({ id, ...handler, operations, terminator });
            emit(
                entry,
                [
                    {
                        kind: "call",
                        dest: length,
                        target: "rt.arrayPipelineLength",
                        arguments: [source],
                    },
                    { kind: "constant", dest: zero, value: 0 },
                    { kind: "constant", dest: one, value: 1 },
                    { kind: "copy", dest: index, source: zero },
                    { kind: "copy", dest: compact, source: zero },
                    { kind: "copy", dest: accumulator, source: initial },
                ],
                { kind: "jump", target: header },
            );
            emit(
                header,
                [
                    {
                        kind: "binary",
                        dest: condition,
                        operator: "<",
                        left: index,
                        right: length,
                        numeric: true,
                    },
                ],
                { kind: "branch", condition, yes: body, no: exit },
            );
            const projected = new Map<string, number>();
            const clone = (
                proof: Callback,
                args: (number | undefined)[],
                operations: Operation[],
            ) => {
                const slots = new Map<number, number>();
                const s = (n: number) => {
                    if (!slots.has(n)) slots.set(n, fresh());
                    return slots.get(n)!;
                };
                // Parameters can be assigned by the callback; use private slots.
                for (
                    let i = 0;
                    i < Math.min(args.length, proof.body.parameterCount);
                    i++
                ) {
                    if (args[i] === undefined) continue; // virtual record
                    const dest = fresh();
                    slots.set(i, dest);
                    operations.push({ kind: "copy", dest, source: args[i]! });
                }
                for (const op of proof.body.blocks[0]!.operations) {
                    if (op.kind === "newObject" && proof.fields) {
                        // No Value for the record itself. Its only possible
                        // reads in the consumer become copies below.
                        for (const [key, value] of proof.fields)
                            projected.set(key, s(value));
                    } else if (op.kind === "property")
                        operations.push({
                            kind: "copy",
                            dest: s(op.dest),
                            source: projected.get(op.keyName!)!,
                        });
                    else if (op.kind === "constant")
                        operations.push({ ...op, dest: s(op.dest) });
                    else if (op.kind === "copy")
                        operations.push({
                            ...op,
                            dest: s(op.dest),
                            source: s(op.source),
                        });
                    else if (op.kind === "binary")
                        operations.push({
                            ...op,
                            dest: s(op.dest),
                            left: s(op.left),
                            right: s(op.right),
                            numeric: true,
                        });
                    else if (op.kind === "unary")
                        operations.push({
                            ...op,
                            dest: s(op.dest),
                            argument: s(op.argument),
                            numeric: true,
                        });
                }
                const t = proof.body.blocks[0]!.terminator;
                if (t.kind !== "return")
                    throw new Error("Invalid pipeline callback");
                return s(t.value);
            };
            const expressions: Operation[] = [
                {
                    kind: "call",
                    dest: value,
                    target: "rt.arrayPipelineElement",
                    arguments: [source, index],
                },
            ];
            const resultSlot = clone(
                p.callbacks[0]!,
                [value, index],
                expressions,
            );
            const mapped = projected.size ? undefined : resultSlot;
            const filtered = p.callbacks.length === 3;
            const selected = filtered
                ? clone(p.callbacks[1]!, [mapped, index], expressions)
                : undefined;
            emit(
                body,
                expressions,
                selected === undefined
                    ? { kind: "jump", target: keep }
                    : {
                          kind: "branch",
                          condition: selected,
                          yes: keep,
                          no: advance,
                      },
            );
            const reduction: Operation[] = [];
            const reduced = clone(
                p.callbacks.at(-1)!,
                [accumulator, mapped, filtered ? compact : index],
                reduction,
            );
            reduction.push({
                kind: "copy",
                dest: accumulator,
                source: reduced,
            });
            if (filtered)
                reduction.push({
                    kind: "binary",
                    dest: compact,
                    operator: "+",
                    left: compact,
                    right: one,
                    numeric: true,
                });
            emit(keep, reduction, { kind: "jump", target: advance });
            emit(
                advance,
                [
                    {
                        kind: "binary",
                        dest: index,
                        operator: "+",
                        left: index,
                        right: one,
                        numeric: true,
                    },
                ],
                { kind: "jump", target: header },
            );
            // Both paths define the original result at the join. The fast exit
            // needs a separate block: the cold path must keep its own result.
            emit(exit, [{ kind: "copy", dest: result, source: accumulator }], {
                kind: "jump",
                target: join,
            });
            block = {
                ...block,
                id: join,
                operations: block.operations.slice(p.end + 1),
            };
        }
    }
    return changed
        ? {
              ...fn,
              representations: undefined,
              slotCount,
              maxArguments: Math.max(fn.maxArguments, 5),
              blocks: [...blocks, ...cold],
          }
        : fn;
}

/** Module-level because the ordering/effect proof requires actual callback IR.
 * All speculative numeric annotations are confined to the admitted loop. */
export function fuseArrayPipelines(module: ModuleIR): ModuleIR {
    const bodies = new Map(module.functions.map((f) => [f.id, f]));
    const budget = { left: 128 };
    return {
        ...module,
        functions: module.functions.map((fn) => fuse(fn, bodies, budget)),
    };
}
