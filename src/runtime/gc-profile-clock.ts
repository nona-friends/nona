import type { Assembler } from "../backend/machine/context.js";

export const gcProfileHeader = "rt.gcProfileHeader";

/** Only emit at boundaries with no live volatile registers. No managed allocation. */
export function gcProfileStamp(
    a: Assembler,
    record: string,
    offset: number,
): void {
    const ok = a.unique("clockOk");
    a.lea("rcx", { rip: record, addend: offset });
    a.callImport("QueryPerformanceCounter");
    a.test("rax", "rax");
    a.jcc("ne", ok);
    a.incrementMemory({ rip: gcProfileHeader, addend: 48 });
    a.mov("rax", 0);
    a.store({ rip: record, addend: offset }, "rax");
    a.label(ok);
}
