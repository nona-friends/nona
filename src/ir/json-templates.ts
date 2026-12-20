import type { JsonTemplateIR, ModuleIR, Operation } from "./model.js";

type Invoke = Extract<Operation, { kind: "invoke" }>;

/**
 * Run after inlining and loop versioning so cloned sites pay their own guard
 * cost. Only annotate a fresh literal consumed immediately by the original
 * invoke. Its static keys describe inline slots, including last-write-wins
 * duplicates. No operation, slot use or exceptional edge changes.
 */
export function specializeJson(
    module: ModuleIR,
    mode = globalThis.process?.env?.NONA_JSON_SPECIALIZATION ??
        "retained-template",
): ModuleIR {
    if (mode !== "generic" && mode !== "retained-template")
        throw new Error("Invalid JSON specialization mode");
    const layouts = new Map<string, { keys: string[]; calls: Invoke[] }>();
    let candidates = 0;
    for (const fn of module.functions)
        for (const { operations } of fn.blocks)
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
                    op.receiver === undefined ||
                    op.arguments.length !== 1 ||
                    literal?.kind !== "newObject" ||
                    literal.array ||
                    literal.dest !== op.arguments[0] ||
                    !literal.literal ||
                    !literal.keys ||
                    literal.keys.length > 16 ||
                    literal.keys.includes("toJSON") ||
                    literal.keys.some((key) => key.length > 512)
                )
                    continue;
                const id = JSON.stringify(["utf16", literal.keys]);
                const group = layouts.get(id);
                if (group) group.calls.push(op);
                else layouts.set(id, { keys: literal.keys, calls: [op] });
            }
    if (!candidates) return module;

    // Charge the shared helper once, the two identity guards and dispatch
    // per call, and a terminated pointer table plus aligned string records
    // per layout. Ignore cross-layout string pooling for a conservative cost.
    const templates: JsonTemplateIR[] = [];
    let sites = 0,
        estimatedInstructions = 0,
        estimatedBytes = 0;
    for (const { keys, calls } of layouts.values()) {
        const fragments = keys.map((key) => JSON.stringify(key) + ":");
        const dataBytes =
            8 +
            fragments.reduce((n, s) => n + 16 + 8 * Math.ceil(s.length / 4), 0);
        const instructions = (sites ? 0 : 256) + 24 * calls.length;
        const bytes = (sites ? 0 : 2048) + 160 * calls.length + dataBytes;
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
