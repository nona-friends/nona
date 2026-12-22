import { compileToIR } from "../../src/compiler.js";
import { generate } from "../../src/backend/x64/codegen.js";
import { RuntimeBuilder, slot } from "../../src/runtime/abi.js";
import { ElementsLayout } from "../../src/runtime/array-elements.js";
import type { NativeProgram } from "../../src/backend/machine/model.js";
import { linkHost } from "./program.js";
import { runNative } from "./native.js";

const prefix = "pipeline.test.";
const counters = ["arrays", "storage", "bytes", "admissions"] as const;

/** Test executable only, after generation (like gui-allocation-counter.ts).
 * Count completed allocations, never live heap size. Source construction and
 * console/prelude allocation are outside the explicitly enabled interval.
 * Storage counts each successful elementsAlloc, including growth replacements,
 * and its requested payload bytes (24-byte header plus capacity * 16).
 * Intermediate map/filter arrays use newObject + out-of-line elementsAlloc;
 * inline literals outside this interval are intentionally not counted.
 */
export function countPipelineAllocations(program: NativeProgram): void {
    const b = new RuntimeBuilder();
    b.bundle = program;
    for (const name of ["enabled", ...counters])
        b.data(prefix + "count." + name, new Uint8Array(8), ".data");
    for (const target of [
        "rt.newObject",
        "rt.elementsAlloc",
        "rt.arrayPipelineGuard",
    ]) {
        for (const fragment of program.fragments)
            for (const fixup of fragment.fixups)
                if (fixup.target === target) fixup.target = prefix + target;
        b.fn(prefix + target, 56, (a) => {
            // Only raw integers survive allocating calls. The guard allocates
            // nothing, so its result pointer needs no additional GC root.
            a.store(slot(40), target === "rt.newObject" ? "rdx" : "rcx");
            a.call(target);
            const done = a.unique("done");
            a.load("r10", { rip: prefix + "count.enabled" });
            a.test("r10", "r10");
            a.jcc("e", done);
            const add = (name: string, amount: number | "r11") => {
                a.load("r10", { rip: prefix + "count." + name });
                a.add("r10", amount);
                a.store({ rip: prefix + "count." + name }, "r10");
            };
            if (target === "rt.newObject") {
                a.load("r10", slot(40));
                a.cmp("r10", 1);
                a.jcc("ne", done);
                add("arrays", 1);
            } else if (target === "rt.elementsAlloc") {
                add("storage", 1);
                a.load("r11", slot(40));
                a.shl("r11", 4);
                a.add("r11", ElementsLayout.values);
                add("bytes", "r11");
            } else {
                a.load("r10", slot(40));
                a.load("r10", { base: "r10", disp: 8 });
                a.test("r10", "r10");
                a.jcc("e", done);
                add("admissions", 1);
            }
            a.label(done);
        });
    }
    for (const action of ["start", "stop", ...counters])
        b.fn(prefix + action, 40, (a) => {
            if (action === "start" || action === "stop") {
                a.mov("rax", 0);
                if (action === "start") {
                    for (const name of counters)
                        a.store({ rip: prefix + "count." + name }, "rax");
                    a.mov("rax", 1);
                }
                a.store({ rip: prefix + "count.enabled" }, "rax");
                a.mov("rax", 0);
                a.store({ base: "rcx" }, "rax");
            } else {
                a.load("rax", { rip: prefix + "count." + action });
                a.cvtsi2sd("xmm0", "rax");
                a.storesd({ base: "rcx", disp: 8 }, "xmm0");
                a.mov("rax", 3);
                a.store({ base: "rcx" }, "rax");
            }
        });
}

/** Supply the source setup, then the measured expression. Probe calls are
 * rewritten only after lowering/fusion, without adding production intrinsics. */
export function pipelineAllocationRun(
    setup: string,
    expression: string,
    options: { disabled?: boolean; gcStress?: boolean } = {},
) {
    const names = ["start", "stop", ...counters];
    const source =
        names.map((name) => `function __pipeline_${name}() {}`).join("\n") +
        "\n" +
        setup +
        `
__pipeline_start();
const measuredResult = ${expression};
__pipeline_stop();
console.log(JSON.stringify({ result: measuredResult, arrays: __pipeline_arrays(), storage: __pipeline_storage(), bytes: __pipeline_bytes(), admissions: __pipeline_admissions() }));
`;
    const ir = compileToIR(source, undefined, undefined, undefined, {
        inline: false,
        arrayPipelines: !options.disabled,
    });
    const probes = new Map(
        ir.functions
            .filter((f) => f.name.startsWith("__pipeline_"))
            .map((f) => [f.id, prefix + f.name.slice("__pipeline_".length)]),
    );
    for (const fn of ir.functions)
        for (const block of fn.blocks)
            block.operations = block.operations.map((op) =>
                op.kind === "invoke" && op.direct && probes.has(op.direct)
                    ? {
                          kind: "call",
                          dest: op.dest,
                          target: probes.get(op.direct)!,
                          arguments: [],
                      }
                    : op,
            );
    const program = generate(ir, { gcStress: options.gcStress });
    countPipelineAllocations(program);
    return runNative(linkHost(program), options.gcStress ? 180000 : 60000);
}
