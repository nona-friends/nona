import { RuntimeBuilder, slot } from "../../src/runtime/abi.js";
import type { NativeProgram } from "../../src/backend/machine/model.js";
import {
    countGuiAllocations,
    guiAllocationCounter,
} from "./gui-allocation-counter.js";

export const allocationMarker = "NONA_COMPLETED_ALLOCATIONS=";

/** Investigation executables only. Reuse the validated completed-call wrapper,
 * then print its process-total count without allocating or enabling callStats.
 * This includes runtime startup, program execution and shutdown before the hook.
 */
export function reportObjectAllocations(program: NativeProgram): void {
    countGuiAllocations(program);
    const b = new RuntimeBuilder();
    b.bundle = program;
    let hooks = 0;
    for (const fragment of program.fragments)
        for (const fixup of fragment.fixups)
            if (fixup.target === "rt.runExitHook") {
                fixup.target = "investigation.allocations.exit";
                hooks++;
            }
    if (!hooks) throw new Error("Missing runtime exit hook");
    b.data(
        "investigation.allocations.prefix",
        new TextEncoder().encode(allocationMarker),
        ".rdata",
    );
    b.fn("investigation.allocations.exit", 136, (a) => {
        a.call("rt.runExitHook");
        // Decimal conversion into the stack, without managed strings or Values.
        a.load("rax", { rip: guiAllocationCounter });
        a.lea("r11", slot(120));
        a.mov("r10", 10);
        a.store({ base: "r11" }, "r10", 8);
        const digit = a.unique("digit");
        a.label(digit);
        a.mov("rdx", 0);
        a.div("r10");
        a.add("rdx", 48);
        a.sub("r11", 1);
        a.store({ base: "r11" }, "rdx", 8);
        a.test("rax", "rax");
        a.jcc("ne", digit);
        a.store(slot(40), "r11");
        a.lea("r8", slot(121));
        a.sub("r8", "r11");
        a.store(slot(48), "r8");
        a.mov("rcx", -12);
        a.callImport("GetStdHandle");
        a.store(slot(56), "rax");
        a.mov("rcx", "rax");
        a.lea("rdx", { rip: "investigation.allocations.prefix" });
        a.mov("r8", allocationMarker.length);
        a.lea("r9", slot(64));
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.callImport("WriteFile");
        a.load("rcx", slot(56));
        a.load("rdx", slot(40));
        a.load("r8", slot(48));
        a.lea("r9", slot(64));
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.callImport("WriteFile");
    });
}
