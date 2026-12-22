import type { FunctionIR, Operation } from "../../ir/model.js";
import type { Assembler } from "./assembler.js";

type PromiseAllocationSite = "resolving" | "capability" | "continuation";

/** Count prelude bookkeeping sites in instrumented builds. User functions
 * with the same names are excluded. Allocation sites do not count heap bytes. */
export function beginPromiseCallStats(
    a: Assembler,
    fn: FunctionIR,
): PromiseAllocationSite | undefined {
    if (!fn.id.startsWith("js.regexpVm.")) return undefined;
    if (fn.name === "awaitValue" || fn.name === "runCapturedUnary")
        a.countEvent("promise." + fn.name);
    if (fn.name === "resolving" || fn.name === "capability") return fn.name;
    const createsContinuation = fn.blocks.some((block) =>
        block.operations.some(
            (op) =>
                op.kind === "newFunction" &&
                (op.name === "step" || op.name === "resumeNext"),
        ),
    );
    return createsContinuation ? "continuation" : undefined;
}

export function emitPromiseAllocation(
    a: Assembler,
    site: PromiseAllocationSite,
    op: Operation,
): void {
    let allocation: string;
    switch (op.kind) {
        case "newCell":
            allocation = "cell";
            break;
        case "newFunction":
            allocation = "function";
            break;
        case "newObject":
            allocation = op.array ? "array" : "record";
            break;
        default:
            return;
    }
    a.countEvent("promise." + site + "." + allocation);
}
