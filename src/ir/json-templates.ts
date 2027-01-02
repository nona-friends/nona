import {
    terminatorUse,
    type FunctionIR,
    type JsonTemplateIR,
    type ModuleIR,
    type Operation,
} from "./model.js";
import { definitions } from "./copies.js";
import { operationUses } from "./liveness.js";
import { annotateRepresentations } from "./representations.js";

type Invoke = Extract<Operation, { kind: "invoke" }>;

/** Register-loop plans are disjoint. Only a bound check can add a generic
 * copy, so charge at most one extra copy even for nested loop candidates.
 * Pipeline fusion can discard the facts that literal elision will recompute.
 * Elision preserves the CFG and induction definitions in each block. */
function possiblyDuplicatedBlocks(fn: FunctionIR): Set<number> {
    const blocks = new Set<number>();
    if (fn.blocks.length === 1) return blocks;
    const loops =
        fn.representations ?? annotateRepresentations(fn).representations;
    for (const loop of loops ?? [])
        if (loop.induction.some((iv) => iv.entryCheck))
            for (const id of loop.blocks) blocks.add(id);
    return blocks;
}

/**
 * Run after inlining and loop versioning so cloned sites pay their own guard
 * cost. Only annotate a fresh literal consumed immediately by the original
 * invoke. Its static keys describe inline slots, including last-write-wins
 * duplicates. Only admitted sites may then sink the allocation into fallback.
 */
export function specializeJson(
    module: ModuleIR,
    mode = globalThis.process?.env?.NONA_JSON_SPECIALIZATION ??
        "elided-template",
): ModuleIR {
    if (
        mode !== "generic" &&
        mode !== "retained-template" &&
        mode !== "elided-template"
    )
        throw new Error("Invalid JSON specialization mode");
    const layouts = new Map<
        string,
        { keys: string[]; calls: Invoke[]; copies: number }
    >();
    let candidates = 0;
    for (const fn of module.functions) {
        let duplicated: Set<number> | undefined;
        for (const { id: block, operations } of fn.blocks)
            for (const [i, op] of operations.entries()) {
                if (op.kind !== "invoke" || op.intrinsic !== "jsonStringify")
                    continue;
                delete op.intrinsic;
                candidates++;
                const literal = operations[i - 1];
                if (
                    mode === "generic" ||
                    op.direct ||
                    op.construct ||
                    op.newTarget !== undefined ||
                    op.receiver === undefined ||
                    op.arguments.length !== 1 ||
                    literal?.kind !== "newObject" ||
                    literal.array ||
                    literal.dest !== op.arguments[0] ||
                    !literal.literal ||
                    !literal.keys?.length ||
                    literal.literal.keys.length !== literal.keys.length ||
                    literal.literal.values.length !== literal.keys.length ||
                    literal.keys.length > 16 ||
                    literal.keys.includes("toJSON") ||
                    literal.keys.some((key) => key.length > 512)
                )
                    continue;
                // The compiler host may define Array.prototype.toJSON.
                // Frame each key by its UTF-16 length so delimiters inside
                // a key cannot turn it into two different layout entries.
                let id = "utf16";
                for (const key of literal.keys) id += key.length + ":" + key;
                duplicated ??= possiblyDuplicatedBlocks(fn);
                let group = layouts.get(id);
                if (!group) {
                    group = { keys: literal.keys, calls: [], copies: 0 };
                    layouts.set(id, group);
                }
                group.calls.push(op);
                group.copies += duplicated.has(block) ? 2 : 1;
            }
    }
    if (!candidates) return module;

    // Charge the shared helper once, the two identity guards and dispatch
    // per emitted copy, and a terminated pointer table plus aligned string records
    // per layout. Ignore cross-layout string pooling for a conservative cost.
    const templates: JsonTemplateIR[] = [];
    let sites = 0,
        estimatedInstructions = 0,
        estimatedBytes = 0;
    for (const { keys, calls, copies } of layouts.values()) {
        const fragments = keys.map((key) => JSON.stringify(key) + ":");
        const dataBytes =
            8 +
            fragments.reduce((n, s) => n + 16 + 8 * Math.ceil(s.length / 4), 0);
        // Budget the elided path even in retained mode so both experiments
        // select identical sites. Allow for four x64 moves per packed Value
        // plus frame/stack displacement growth in the #737 width probes.
        const instructions =
            (sites ? 0 : 256) + (40 + 6 * keys.length) * copies;
        const bytes =
            (sites ? 0 : 2048) + (192 + 36 * keys.length) * copies + dataBytes;
        if (
            dataBytes > 512 * calls.length ||
            estimatedInstructions + instructions > 4096 ||
            estimatedBytes + bytes > 32768
        )
            continue;
        const index = templates.length;
        templates.push(
            Object.freeze({
                encoding: "utf16",
                fragments: Object.freeze(fragments),
            }),
        );
        for (const call of calls) call.jsonTemplate = index;
        sites += calls.length;
        estimatedInstructions += instructions;
        estimatedBytes += bytes;
    }
    return {
        ...module,
        functions:
            mode === "elided-template" && sites
                ? module.functions.map(elideLiterals)
                : module.functions,
        jsonSpecialization: {
            mode,
            candidates,
            sites,
            estimatedInstructions,
            estimatedBytes,
            templates: Object.freeze(templates),
        },
    };
}

/**
 * Stronger than tracking aliases across a CFG: insist on a single temporary
 * definition and its sole use in the very next operation. No copy, capture,
 * identity observation, terminator or back-edge use can then see any instance.
 * As for #717, leave mapped arguments, suspension and handlers alone. This
 * exception to ordinary call escape applies only to the guarded JSON site.
 */
function elideLiterals(fn: FunctionIR): FunctionIR {
    if (
        fn.generator ||
        fn.handlerCount ||
        !fn.blocks.some((b) =>
            b.operations.some(
                (op) => op.kind === "invoke" && op.jsonTemplate !== undefined,
            ),
        )
    )
        return fn;
    const writes = new Map<number, number>(),
        reads = new Map<number, number>();
    for (const block of fn.blocks) {
        if (block.exceptionTarget !== undefined) return fn;
        for (const op of block.operations) {
            if (
                op.kind === "pushHandler" ||
                op.kind === "newArguments" ||
                op.kind === "await" ||
                op.kind === "yield" ||
                op.kind === "yieldDelegated"
            )
                return fn;
            for (const d of definitions(op))
                writes.set(d, (writes.get(d) ?? 0) + 1);
            for (const u of operationUses(op))
                reads.set(u, (reads.get(u) ?? 0) + 1);
        }
        const u = terminatorUse(block.terminator);
        if (u >= 0) reads.set(u, (reads.get(u) ?? 0) + 1);
    }
    let maxArguments = fn.maxArguments,
        changed = false;
    const blocks = fn.blocks.map((block) => {
        const operations: Operation[] = [];
        for (const op of block.operations) {
            const object = operations.at(-1);
            if (
                op.kind === "invoke" &&
                op.jsonTemplate !== undefined &&
                object?.kind === "newObject" &&
                object.literal &&
                object.dest === op.arguments[0] &&
                object.dest >= Math.max(fn.localCount, fn.parameterCount) &&
                writes.get(object.dest) === 1 &&
                reads.get(object.dest) === 1 &&
                // operationUses counts a repeated slot in one op only once.
                op.receiver !== object.dest &&
                op.callee !== object.dest
            ) {
                operations.pop();
                operations.push({ ...op, jsonMaterialize: object });
                maxArguments = Math.max(
                    maxArguments,
                    object.literal.values.length,
                );
                changed = true;
            } else operations.push(op);
        }
        return { ...block, operations };
    });
    // Recompute loop escape positions and boxing decisions after fusion.
    return changed
        ? annotateRepresentations({ ...fn, blocks, maxArguments })
        : fn;
}
