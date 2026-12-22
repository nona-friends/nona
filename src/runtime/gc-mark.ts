import { RuntimeBuilder, slot } from "./abi.js";
import { HeapLayout as H, HeapKind } from "./heap-layout.js";
import { CellTag } from "./environment-layout.js";

/** Primitive marking and tagged/range dispatch shared by roots and graph tracing. */
export function emitGcMark(b: RuntimeBuilder): void {
    // General pointers can be interior (strings and internal storage). Only
    // tagged Object/Symbol payloads use the exact entry: their producers return
    // the allocation's payload start. Both entries prove mapping membership,
    // reread mutable metadata, and perform identical accounting/weak-key wakes.
    for (const [name, lookup] of [
        ["rt.gcMarkPointer", "rt.blockOf"],
        ["rt.gcMarkExactPointer", "rt.exactHeader"],
    ] as const)
        b.fn(name, 56, (a) => {
            const done = a.unique("done");
            a.load("r10", { rip: "rt.heapLow" });
            a.cmp("rcx", "r10");
            a.jcc("b", done);
            a.load("r10", { rip: "rt.heapHigh" });
            a.cmp("rcx", "r10");
            a.jcc("ae", done);
            a.call(lookup);
            a.test("rax", "rax");
            a.jcc("e", done);
            // A block is marked when its mark is the current collection's epoch
            // (blocks allocated since the last collection carry the previous one).
            a.load("r10", { base: "rax", disp: H.marked });
            a.load("r11", { rip: "rt.gcEpoch" });
            a.cmp("r10", "r11");
            a.jcc("e", done);
            if (b.memoryDiagnostics) a.call("rt.memdiag.remember");
            a.store({ base: "rax", disp: H.marked }, "r11");
            // Survivor bytes and blocks: rt.liveBytes and rt.blocks after the collection.
            // Profiling survival is read from these marks after the final pause
            // timestamp; profiler addresses never participate in root tracing.
            a.load("r10", { base: "rax", disp: H.bytes });
            a.add("r10", H.size + 15);
            a.and("r10", -16);
            a.load("r11", { rip: "rt.markedBytes" });
            a.add("r11", "r10");
            a.store({ rip: "rt.markedBytes" }, "r11");
            a.load("r11", { rip: "rt.markedBlocks" });
            a.add("r11", 1);
            a.store({ rip: "rt.markedBlocks" }, "r11");
            // A raw block (string, number scratch, byte storage) holds no references and
            // is never a weak key: marking it is all there is to do.
            a.load("r10", { base: "rax", disp: H.kind });
            a.cmp("r10", HeapKind.raw);
            a.jcc("e", done);
            a.load("r10", { rip: "rt.gcGrey" });
            a.store({ base: "rax", disp: H.greyNext }, "r10");
            a.store({ rip: "rt.gcGrey" }, "rax");
            a.lea("rcx", { base: "rax", disp: H.size });
            a.call("rt.gcPendingWake");
            a.label(done);
        });
    // A non-heap object (for example an intrinsic prototype) is permanently
    // reachable, and so is a well-known symbol (static .data). Weak collection
    // keys are object or unregistered symbol payload pointers.
    b.fn("rt.gcIsMarkedPointer", 56, (a) => {
        const done = a.unique("done"),
            heap = a.unique("heap");
        a.test("rcx", "rcx");
        const nonnull = a.unique("nonnull");
        a.jcc("ne", nonnull);
        a.mov("rax", 0);
        a.jmp(done);
        a.label(nonnull);
        a.call("rt.blockOf");
        a.test("rax", "rax");
        a.jcc("ne", heap);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(heap);
        a.load("r10", { base: "rax", disp: H.marked });
        a.load("r11", { rip: "rt.gcEpoch" });
        a.mov("rax", 0);
        a.cmp("r10", "r11");
        a.jcc("ne", done);
        a.mov("rax", 1);
        a.label(done);
    });
    b.raw("rt.gcMarkValue", (a) => {
        const mark = a.unique("mark"),
            done = a.unique("done");
        a.load("rax", { base: "rcx" });
        // Undefined/null/boolean/number dominate absent fields and root slots.
        a.cmp("rax", 4);
        a.jcc("b", done);
        a.cmp("rax", 7);
        a.jcc("be", mark);
        a.cmp("rax", CellTag);
        a.jcc("ne", done);
        a.label(mark);
        a.load("rcx", { base: "rcx", disp: 8 });
        if (b.memoryDiagnostics) {
            const other = a.unique("notString");
            a.cmp("rax", 4);
            a.jcc("ne", other);
            // gcMarkValue is a frameless tail dispatcher in production.
            a.sub("rsp", 40);
            a.call("rt.memdiag.string");
            a.add("rsp", 40);
            a.label(other);
        }
        a.sub("rax", 5);
        a.cmp("rax", 1);
        const general = a.unique("general");
        a.jcc("a", general);
        a.tailJump("rt.gcMarkExactPointer");
        a.label(general);
        a.tailJump("rt.gcMarkPointer");
        a.label(done);
        a.ret();
    });
    // RCX first Value*, RDX initialized count. A runtime range may itself be a
    // managed allocation (apply argv), so retain its container before its Values.
    b.fn("rt.gcMarkRange", 56, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.call("rt.gcMarkPointer");
        a.label(loop);
        a.load("rax", slot(48));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("rcx", slot(40));
        a.call("rt.gcMarkValue");
        a.load("rax", slot(40));
        a.add("rax", 16);
        a.store(slot(40), "rax");
        a.load("rax", slot(48));
        a.sub("rax", 1);
        a.store(slot(48), "rax");
        a.jmp(loop);
        a.label(done);
    });
}
