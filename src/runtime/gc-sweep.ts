import { RuntimeBuilder, slot } from "./abi.js";
import { ArrayBufferLayout } from "./array-buffer-layout.js";
import { GeneratorLayout as G } from "./generator.js";
import {
    HeapLayout as H,
    ChunkLayout as C,
    LargeLayout as L,
} from "./heap-layout.js";
import { chunkTrimThreshold, classCount } from "./memory.js";

export function emitGcSweep(b: RuntimeBuilder): void {
    // Large mappings are swept at once: each is one block, and an unmarked one
    // is unmapped (or kept for reuse). Its bytes are already left out of
    // rt.liveBytes, which the collection sets to the marked bytes.
    b.fn("rt.gcSweepLarge", 72, (a) => {
        const largeNext = a.unique("largeNext"),
            largeLive = a.unique("largeLive"),
            done = a.unique("done");
        // slot(56) is the link to patch, slot(48) the mapping.
        a.lea("rax", { rip: "rt.largeList" });
        a.store(slot(56), "rax");
        a.label(largeNext);
        a.load("rax", slot(56));
        a.load("r10", { base: "rax" });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.store(slot(48), "r10");
        a.load("r11", { base: "r10", disp: L.size + H.marked });
        a.load("rax", { rip: "rt.gcEpoch" });
        a.cmp("r11", "rax");
        a.jcc("e", largeLive);
        a.lea("rcx", { base: "r10", disp: L.size });
        a.call("rt.gcFreeBlock");
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: L.next });
        a.load("r11", slot(56));
        a.store({ base: "r11" }, "rax");
        a.mov("rcx", "r10");
        a.load("rdx", { base: "r10", disp: L.bytes });
        a.call("rt.largeUnmapPages");
        a.load("rcx", slot(48));
        a.call("rt.releaseLarge");
        a.jmp(largeNext);
        a.label(largeLive);
        a.load("r10", slot(48));
        a.lea("rax", { base: "r10", disp: L.next });
        a.store(slot(56), "rax");
        a.jmp(largeNext);
        a.label(done);
    });
    // After marking: every chunk is listed as unswept under its class and the
    // free lists start empty (sweeping a chunk lists its free cells again).
    // Under GC stress everything is swept at once, so freed payloads are
    // poisoned before any further code runs.
    b.fn("rt.gcPrepareSweep", 56, (a) => {
        {
            const clear = a.unique("clear");
            a.mov("rax", 0);
            a.mov("rcx", 0);
            a.label(clear);
            a.lea("r10", { rip: "rt.classState" });
            a.add("r10", "rcx");
            a.store({ base: "r10" }, "rax");
            a.lea("r10", { rip: "rt.unswept" });
            a.add("r10", "rcx");
            a.store({ base: "r10" }, "rax");
            a.add("rcx", 8);
            a.cmp("rcx", 8 * classCount);
            a.jcc("b", clear);
        }
        a.load("rax", { rip: "rt.liveBytes" });
        a.cmp("rax", chunkTrimThreshold);
        a.callUnless("b", "rt.trimEmptyChunks");
        {
            const chunks = a.unique("chunks"),
                listed = a.unique("listed");
            a.load("rax", { rip: "rt.chunks" });
            a.store(slot(40), "rax");
            a.label(chunks);
            a.load("rax", slot(40));
            a.test("rax", "rax");
            a.jcc("e", listed);
            a.load("rcx", { base: "rax", disp: C.cellSize });
            a.call("rt.classOf");
            a.shl("rax", 3);
            a.lea("r10", { rip: "rt.unswept" });
            a.add("r10", "rax");
            a.load("rax", slot(40));
            a.load("r11", { base: "r10" });
            a.store({ base: "rax", disp: C.sweepNext }, "r11");
            a.store({ base: "r10" }, "rax");
            a.load("rax", { base: "rax", disp: C.next });
            a.store(slot(40), "rax");
            a.jmp(chunks);
            a.label(listed);
        }
        {
            // Shared wrappers own unmanaged stores. Sweep their class now so
            // the final owner releases storage/accounting at this collection,
            // even when no subsequent allocation reuses the class.
            const cell = (ArrayBufferLayout.size + H.size + 15) & -16;
            const again = a.unique("sharedWrappers");
            a.label(again);
            a.mov("rcx", (cell - 48) >> 4);
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
        }
        // Generator objects own their stack mappings (1 MiB each, counted in
        // rt.generatorStackBytes): their class is swept now, so dead coroutines
        // release them at the collection.
        {
            const cell = (G.size + H.size + 15) & -16;
            if (cell > 1024)
                throw new Error("generator objects need a small size class");
            const none = a.unique("noStacks"),
                again = a.unique("stacks");
            a.load("rax", { rip: "rt.generatorStackBytes" });
            a.test("rax", "rax");
            a.jcc("e", none);
            a.label(again);
            a.mov("rcx", (cell - 48) >> 4);
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
            a.label(none);
        }
        {
            const done = a.unique("done"),
                cls = a.unique("cls"),
                again = a.unique("again");
            a.load("rax", { rip: "rt.gcPoison" });
            a.test("rax", "rax");
            a.jcc("e", done);
            a.mov("rax", 0);
            a.store(slot(48), "rax");
            a.label(cls);
            a.load("rcx", slot(48));
            a.cmp("rcx", classCount);
            a.jcc("ae", done);
            a.label(again);
            a.load("rcx", slot(48));
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
            a.load("rax", slot(48));
            a.add("rax", 1);
            a.store(slot(48), "rax");
            a.jmp(cls);
            a.label(done);
        }
    });
}
