import { RuntimeBuilder, slot } from "./abi.js";
import type { Assembler } from "../backend/machine/context.js";
import { HeapLayout as H, ValueListLayout as V } from "./heap-layout.js";
import { ObjectLayout as O } from "./object-layout.js";
import {
    ShapeLayout as S,
    ShapeTableLayout as T,
    maxInlineCapacity,
    maxShapeProperties,
} from "./shapes.js";

const traffic = [
    "instancesAllocated",
    "objectBytesAllocated",
    "backingsAllocated",
    "backingBytesAllocated",
    "backingReallocations",
    "rootPromotions",
] as const;
const retained = [
    "liveInstances",
    "objectBytes",
    "unusedInlineSlots",
    "backingBytes",
    "unusedBackingSlots",
    "shapes",
    "shapeBytes",
    "transitionTableBytes",
] as const;

// Constructor census mode of __nonaMemoryDiagnostic. All fields and histogram
// bins are uint64, with (inline capacity, property count) in row-major order.
export const constructorDiagnosticMode = 6;
export const constructorDiagnosticFields = [...traffic, ...retained] as const;
export const constructorHistogramStride = maxShapeProperties + 1;
const histogramOffset = constructorDiagnosticFields.length * 8;
export const constructorDiagnosticBytes =
    histogramOffset + (maxInlineCapacity + 1) * constructorHistogramStride * 8;

const D = "rt.memdiag.";
export const constructorDiagnosticData = [
    ...constructorDiagnosticFields,
    "constructorOutput",
].map((name) => D + name);

function add(
    a: Assembler,
    name: (typeof constructorDiagnosticFields)[number],
    reg: "rax" | "r8",
) {
    a.load("r11", { rip: D + name });
    a.add("r11", reg);
    a.store({ rip: D + name }, "r11");
}

// RCX payload. These bounded objects and lists always use chunk cells.
// Use the allocator's actual class, including its jumps above 1024 bytes.
function cellBytes(a: Assembler) {
    a.load("rcx", { base: "rcx", disp: H.bytes - H.size });
    a.add("rcx", H.size + 15);
    a.and("rcx", -16);
    a.call("rt.classOf");
    a.mov("rcx", "rax");
    a.call("rt.classSize");
}

export function emitConstructorDiagnostics(b: RuntimeBuilder): void {
    for (const name of constructorDiagnosticData)
        b.data(name, new Uint8Array(8), ".data");

    // RCX object. For a list allocation RDX is the replacement (returned
    // in RAX), and O.keys still holds the previous list, if any.
    for (const event of ["instance", "backing", "liveInstance"])
        b.fn(D + event, 56, (a) => {
            const done = a.unique("done");
            if (event === "backing") a.store(slot(40), "rdx");
            a.load("r9", { base: "rcx", disp: O.shape });
            a.test("r9", "r9");
            a.jcc("e", done);
            // Match shapeGrowRoot's distinction between shared literal roots
            // and private constructor roots, even after a root was promoted.
            a.load("r8", { base: "r9", disp: S.capacity });
            a.mov("r10", "r8");
            a.shl("r10", 3);
            a.lea("r11", { rip: "rt.shapeLiteralRoots" });
            a.add("r10", "r11");
            a.load("r10", { base: "r10" });
            a.cmpMemory("r10", { base: "r9", disp: S.root });
            a.jcc("e", done);
            if (event === "instance") {
                a.incrementMemory({ rip: D + "instancesAllocated" });
                cellBytes(a);
                add(a, "objectBytesAllocated", "rax");
            } else if (event === "backing") {
                const first = a.unique("first");
                a.incrementMemory({ rip: D + "backingsAllocated" });
                a.load("r10", { base: "rcx", disp: O.keys });
                a.test("r10", "r10");
                a.jcc("e", first);
                a.incrementMemory({ rip: D + "backingReallocations" });
                a.label(first);
                a.mov("rcx", "rdx");
                cellBytes(a);
                add(a, "backingBytesAllocated", "rax");
            } else {
                // The collector calls remember only on first mark. Attribute
                // the exclusively owned list here, never at its own mark.
                a.incrementMemory({ rip: D + "liveInstances" });
                a.load("rdx", { base: "r9", disp: S.count });
                a.mov("rax", constructorHistogramStride);
                a.imul("rax", "r8");
                a.add("rax", "rdx");
                a.shl("rax", 3);
                a.load("r11", { rip: D + "constructorOutput" });
                a.add("rax", "r11");
                a.incrementMemory({ base: "rax", disp: histogramOffset });

                const inline = a.unique("inline"),
                    object = a.unique("object");
                a.cmp("rdx", "r8");
                a.jcc("be", inline);
                a.store(slot(40), "rcx");
                a.load("rcx", { base: "rcx", disp: O.keys });
                a.load("rax", { base: "rcx", disp: V.count });
                a.add("rax", "r8");
                a.sub("rax", "rdx");
                add(a, "unusedBackingSlots", "rax");
                cellBytes(a);
                add(a, "backingBytes", "rax");
                a.load("rcx", slot(40));
                a.jmp(object);
                a.label(inline);
                a.sub("r8", "rdx");
                add(a, "unusedInlineSlots", "r8");
                a.label(object);
                cellBytes(a);
                add(a, "objectBytes", "rax");
            }
            a.label(done);
            if (event === "backing") a.load("rax", slot(40));
        });

    // RCX points into the caller's rooted nonmoving output view. Only a
    // full collection with this pointer set contributes to live totals.
    b.fn(D + "constructors", 40, (a) => {
        a.store({ rip: D + "constructorOutput" }, "rcx");
        a.mov("rax", 0);
        for (const name of retained) a.store({ rip: D + name }, "rax");
        a.mov("rdx", histogramOffset);
        const clear = a.unique("clear");
        a.label(clear);
        a.store({ base: "rcx", disp: histogramOffset }, "rax");
        a.add("rcx", 8);
        a.add("rdx", 8);
        a.cmp("rdx", constructorDiagnosticBytes);
        a.jcc("b", clear);
        a.call("rt.collect");
        a.load("rcx", { rip: D + "constructorOutput" });
        a.mov("rax", 0);
        a.store({ rip: D + "constructorOutput" }, "rax");

        // Process-wide raw allocations. Only current tables remain owned;
        // shapeTableBuild frees the old table when it replaces one.
        a.load("rax", { rip: "rt.shapeCount" });
        a.store({ rip: D + "shapes" }, "rax");
        a.mov("rdx", S.size);
        a.imul("rax", "rdx");
        a.store({ rip: D + "shapeBytes" }, "rax");
        const loop = a.unique("loop"),
            next = a.unique("next"),
            output = a.unique("output");
        a.load("r9", { rip: "rt.shapeList" });
        a.label(loop);
        a.test("r9", "r9");
        a.jcc("e", output);
        a.load("rax", { base: "r9", disp: S.table });
        a.test("rax", "rax");
        a.jcc("e", next);
        a.load("rax", { base: "rax", disp: T.capacity });
        a.mov("rdx", T.entry);
        a.imul("rax", "rdx");
        a.add("rax", T.entries);
        add(a, "transitionTableBytes", "rax");
        a.label(next);
        a.load("r9", { base: "r9", disp: S.next });
        a.jmp(loop);
        a.label(output);
        for (const [i, name] of constructorDiagnosticFields.entries()) {
            a.load("rax", { rip: D + name });
            a.store({ base: "rcx", disp: i * 8 }, "rax");
        }
    });
}
