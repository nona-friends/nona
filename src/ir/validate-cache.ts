import { everyDense } from "../incremental-cache.js";
import { operationUses } from "./liveness.js";
import { destinations } from "./locations.js";
import { terminatorTargets, terminatorUse, type FunctionIR } from "./model.js";

// Required operation fields; optional operands are checked by operationUses.
// A new operation must be admitted explicitly before it can be restored.
const required: Record<string, string> = {
    realmFunction: "dest ctor target",
    newFunction: "dest target",
    defineDataProperty: "object key source attributes",
    defineField: "object key source",
    privateGet: "dest object name",
    privateSet: "object name source",
    newCell: "dest source",
    readCell: "dest cell",
    writeCell: "cell source",
    loadCapture: "dest index",
    currentFunction: "dest",
    superConstructor: "dest",
    superReceiver: "dest",
    setFunctionHomeObject: "func homeObject",
    setCurrentThis: "source",
    validateClassHeritage: "base",
    validateClassPrototype: "prototype",
    pushHandler: "index target error",
    popHandler: "",
    newTarget: "dest",
    superBase: "dest",
    superGet: "dest object key receiver",
    superSet: "object key receiver source",
    currentThis: "dest",
    globalObject: "dest",
    isFunctionCode: "dest callee target",
    readGlobalProperty: "dest name allowMissing",
    invoke: "dest callee arguments",
    invokeArray: "dest callee array",
    constructForward: "dest callee receiver newTarget",
    yield: "dest source",
    await: "dest source",
    yieldDelegated: "dest mode source",
    generatorInitialSuspend: "",
    requireObject: "source",
    newInstance: "dest callee",
    constructorResult: "dest result instance",
    derivedReturn: "dest source",
    newArguments: "dest parameters",
    newRestArray: "dest start",
    newObject: "dest array length",
    forInKeys: "dest object",
    forInHas: "dest object key",
    getIterator: "iterator next object",
    iteratorStep: "dest done iterator next",
    iteratorClose: "iterator",
    requireIterable: "object",
    forOfValue: "dest iterable index",
    property: "operation dest object key",
    setProperty: "object key source define",
    defineAccessor: "object key source setter",
    setPrototype: "object prototype",
    uninitialized: "dest",
    checkInitialized: "slot",
    checkResolvable: "slot",
    immutableWrite: "",
    nullishDestructure: "source",
    constant: "dest value",
    copy: "dest source",
    loadGlobal: "dest index",
    storeGlobal: "source index",
    unary: "dest operator argument",
    binary: "dest operator left right",
    call: "dest target arguments",
};
const integer = (value: unknown): value is number =>
    Number.isSafeInteger(value);
const strings = new Set(
    "target function name methodKey sourceText keyName direct notCallableMessage notConstructorMessage operator operation intrinsic callApply hasOwn stringIndex handlerKind error message".split(
        " ",
    ),
);
const arrays = new Set([
    "arguments",
    "captures",
    "parameters",
    "elementValues",
]);
const booleans = new Set(
    (
        "strict method classConstructor arrow generator async allowMissing construct tail directStrict directNoThis directEntry " +
        "unmapped elements numericKey unchecked typedLength define setter nonEnumerable prelude numeric int32 uint32"
    ).split(" "),
);

/** Validate persisted data before optimizers/backend can index into its graph.
 * The store independently checks schema, descriptor, codec and checksum.
 */
export function validFunctionIR(value: unknown): value is FunctionIR {
    const fn = value as FunctionIR | null;
    if (
        !fn ||
        typeof fn.id !== "string" ||
        typeof fn.name !== "string" ||
        ![
            fn.parameterCount,
            fn.localCount,
            fn.slotCount,
            fn.maxArguments,
        ].every((n) => integer(n) && n >= 0) ||
        fn.localCount > fn.slotCount ||
        fn.parameterCount > fn.slotCount ||
        !Array.isArray(fn.blocks) ||
        !fn.blocks.length
    )
        return false;
    if (
        fn.source &&
        (!integer(fn.source.script) ||
            fn.source.script < 0 ||
            typeof fn.source.name !== "string" ||
            !integer(fn.source.start) ||
            !integer(fn.source.end))
    )
        return false;
    if (
        fn.origin &&
        (typeof fn.origin.script !== "string" || !integer(fn.origin.start))
    )
        return false;
    if (
        [
            fn.simpleParameters,
            fn.derivedConstructor,
            fn.generator,
            fn.directEntry,
        ].some((v) => v !== undefined && typeof v !== "boolean")
    )
        return false;
    if (
        fn.handlerCount !== undefined &&
        (!integer(fn.handlerCount) || fn.handlerCount < 0)
    )
        return false;
    const ids = new Set(fn.blocks.map((b) => b?.id));
    if (
        ids.size !== fn.blocks.length ||
        [...ids].some((n) => !integer(n) || n < 0)
    )
        return false;
    const slot = (n: number) => integer(n) && n >= 0 && n < fn.slotCount;
    try {
        for (const block of fn.blocks) {
            if (
                block.exceptionTarget !== undefined &&
                !ids.has(block.exceptionTarget)
            )
                return false;
            if (!Array.isArray(block.operations)) return false;
            for (const op of block.operations) {
                if (!op || !Object.hasOwn(required, op.kind)) return false;
                const fields = op as unknown as Record<string, unknown>;
                for (const name of required[op.kind]!.split(" ").filter(
                    Boolean,
                ))
                    if (
                        !Object.hasOwn(fields, name) ||
                        (fields[name] === undefined &&
                            !(op.kind === "constant" && name === "value"))
                    )
                        return false;
                for (const [name, item] of Object.entries(fields)) {
                    if (item === undefined || name === "kind") continue;
                    if (name === "value" && op.kind === "constant") {
                        if (
                            item !== null &&
                            !["boolean", "number", "bigint", "string"].includes(
                                typeof item,
                            )
                        )
                            return false;
                    } else if (
                        name === "value" &&
                        op.kind === "yieldDelegated"
                    ) {
                        if (typeof item !== "boolean") return false;
                    } else if (
                        name === "name" &&
                        (op.kind === "privateGet" || op.kind === "privateSet")
                    ) {
                        if (!slot(item as number)) return false;
                    } else if (
                        (name === "target" || name === "error") &&
                        op.kind === "pushHandler"
                    ) {
                        if (!integer(item)) return false;
                    } else if (strings.has(name)) {
                        if (typeof item !== "string") return false;
                    } else if (arrays.has(name)) {
                        if (!Array.isArray(item) || !everyDense(item, integer))
                            return false;
                    } else if (
                        booleans.has(name) ||
                        (name === "array" && op.kind === "newObject")
                    ) {
                        if (typeof item !== "boolean") return false;
                    } else if (name === "keys") {
                        if (
                            !Array.isArray(item) ||
                            !everyDense(item, (s) => typeof s === "string")
                        )
                            return false;
                    } else if (name === "sourceRange") {
                        const r = item as {
                            source: string;
                            start: number;
                            end: number;
                        };
                        // Synthetic namespace getters use a module span with
                        // the classic script's (possibly empty) source text.
                        if (
                            !r ||
                            typeof r.source !== "string" ||
                            !integer(r.start) ||
                            !integer(r.end) ||
                            r.start < 0 ||
                            r.end < r.start
                        )
                            return false;
                    } else if (name === "literal") {
                        const r = item as {
                            keys: number[];
                            values: number[];
                            strict: boolean;
                        };
                        if (
                            !r ||
                            !Array.isArray(r.keys) ||
                            !Array.isArray(r.values) ||
                            !everyDense(r.keys, slot) ||
                            !everyDense(r.values, slot) ||
                            r.keys.length !== r.values.length ||
                            typeof r.strict !== "boolean"
                        )
                            return false;
                    } else if (!integer(item)) return false;
                }
                if (![...destinations(op), ...operationUses(op)].every(slot))
                    return false;
                if (
                    op.kind === "pushHandler" &&
                    (!ids.has(op.target) ||
                        !slot(op.error) ||
                        op.index < 0 ||
                        op.index >= (fn.handlerCount ?? 0))
                )
                    return false;
                if (
                    op.kind === "property" &&
                    !["get", "delete", "has"].includes(op.operation)
                )
                    return false;
            }
            const t = block.terminator;
            if (
                !t ||
                !["return", "throw", "jump", "branch", "switch"].includes(
                    t.kind,
                )
            )
                return false;
            if (
                t.kind === "switch" &&
                (!integer(t.low) || !Array.isArray(t.targets))
            )
                return false;
            const use = terminatorUse(t);
            if (
                !terminatorTargets(t).every((id) => ids.has(id)) ||
                (t.kind !== "jump" && !slot(use))
            )
                return false;
        }
        if (fn.representations !== undefined) {
            if (!Array.isArray(fn.representations)) return false;
            for (const loop of fn.representations) {
                if (
                    !loop ||
                    !ids.has(loop.header) ||
                    !Array.isArray(loop.blocks) ||
                    loop.blocks[0] !== loop.header ||
                    !everyDense(loop.blocks, (id) => ids.has(id)) ||
                    ![loop.induction, loop.unboxed, loop.escapes].every(
                        Array.isArray,
                    )
                )
                    return false;
                for (const induction of loop.induction) {
                    if (
                        !induction ||
                        !slot(induction.slot) ||
                        !slot(induction.bound) ||
                        !["<", "<=", ">", ">="].includes(induction.operator) ||
                        !Number.isFinite(induction.step) ||
                        typeof induction.int32 !== "boolean" ||
                        (induction.boundValue !== undefined &&
                            typeof induction.boundValue !== "number")
                    )
                        return false;
                    if (
                        induction.entryCheck &&
                        !Object.entries(induction.entryCheck).every(
                            ([key, v]) =>
                                ["max", "min"].includes(key) &&
                                typeof v === "number",
                        )
                    )
                        return false;
                }
                for (const unboxed of loop.unboxed)
                    if (
                        !unboxed ||
                        !slot(unboxed.slot) ||
                        ![unboxed.read, unboxed.written, unboxed.liveIn].every(
                            (v) => typeof v === "boolean",
                        ) ||
                        (unboxed.int32 !== undefined &&
                            typeof unboxed.int32 !== "boolean")
                    )
                        return false;
                for (const escape of loop.escapes) {
                    const block = fn.blocks.find((b) => b.id === escape?.block);
                    if (
                        !escape ||
                        !slot(escape.slot) ||
                        !block ||
                        !"call cell store copy return throw generic suspend handler exit key convert branch"
                            .split(" ")
                            .includes(escape.kind) ||
                        !integer(escape.index) ||
                        escape.index < -1 ||
                        escape.index >= block.operations.length ||
                        typeof escape.box !== "boolean" ||
                        (escape.target !== undefined && !ids.has(escape.target))
                    )
                        return false;
                }
            }
        }
        return true;
    } catch {
        return false;
    }
}
