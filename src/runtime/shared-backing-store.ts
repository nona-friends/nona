import { RuntimeBuilder, slot } from "./abi.js";
import {
    ArrayBufferLayout,
    SharedArrayBufferKind,
    SharedBackingStoreLayout as S,
} from "./array-buffer-layout.js";
import {
    HeapKind,
    HeapLayout as H,
    ChunkLayout as C,
    LargeLayout as L,
} from "./heap-layout.js";
import { ObjectLayout as O } from "./object-layout.js";

/** rt.dispose needs these helpers even in runtimes without the JS built-ins. */
export function emitSharedBackingStore(b: RuntimeBuilder): void {
    // RCX is the shared data pointer. No allocation, callback or safepoint.
    b.fn("rt.sharedBackingRetain", 40, (a) => {
        a.mov("rax", 1);
        a.atomicXadd({ base: "rcx", disp: S.owners - S.size }, "rax", 64);
    });
    b.fn("rt.sharedBackingRelease", 40, (a) => {
        const done = a.unique("done");
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.sub("rcx", S.size);
        a.mov("rax", -1);
        a.atomicXadd({ base: "rcx", disp: S.owners }, "rax", 64);
        a.cmp("rax", 1);
        a.jcc("ne", done);
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.neg("r10");
        a.load("r11", { base: "rcx", disp: S.accounting });
        a.atomicXadd({ base: "r11" }, "r10", 64);
        const free = a.unique("free");
        a.load("rdx", { base: "r11", disp: 8 });
        a.test("rdx", "rdx");
        a.jcc("e", free);
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.neg("r10");
        a.atomicXadd({ base: "rdx" }, "r10", 64);
        a.load("rdx", { base: "r11", disp: 16 });
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.add("r10", S.size);
        a.neg("r10");
        a.atomicXadd({ base: "rdx" }, "r10", 64);
        a.label(free);
        a.mov("r8", "rcx");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.label(done);
    });
    // Process/agent teardown must also release wrappers that are still rooted.
    b.fn("rt.sharedBackingDispose", 72, (a) => {
        const inspect = () => {
            const skip = a.unique("skip");
            a.load("r10", { base: "rcx", disp: H.kind });
            a.cmp("r10", HeapKind.object);
            a.jcc("ne", skip);
            a.load("r10", { base: "rcx", disp: H.size + O.kind });
            a.cmp("r10", SharedArrayBufferKind);
            a.jcc("ne", skip);
            a.load("r10", {
                base: "rcx",
                disp: H.size + ArrayBufferLayout.bytes,
            });
            a.mov("rax", 0);
            a.store(
                { base: "rcx", disp: H.size + ArrayBufferLayout.bytes },
                "rax",
            );
            a.mov("rcx", "r10");
            a.call("rt.sharedBackingRelease");
            a.label(skip);
        };
        a.load("rax", { rip: "rt.chunks" });
        a.store(slot(40), "rax");
        const chunk = a.unique("chunk"),
            chunksDone = a.unique("chunksDone");
        a.label(chunk);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", chunksDone);
        a.load("rcx", { base: "rax", disp: C.cells });
        a.store(slot(48), "rcx");
        const cell = a.unique("cell"),
            next = a.unique("next");
        a.label(cell);
        a.load("rax", slot(40));
        a.load("rcx", slot(48));
        a.load("r10", { base: "rax", disp: C.carved });
        a.cmp("rcx", "r10");
        a.jcc("ae", next);
        inspect();
        a.load("rax", slot(40));
        a.load("r10", { base: "rax", disp: C.cellSize });
        a.load("rcx", slot(48));
        a.add("rcx", "r10");
        a.store(slot(48), "rcx");
        a.jmp(cell);
        a.label(next);
        a.load("rax", { base: "rax", disp: C.next });
        a.store(slot(40), "rax");
        a.jmp(chunk);
        a.label(chunksDone);
        a.load("rax", { rip: "rt.largeList" });
        a.store(slot(40), "rax");
        const large = a.unique("large"),
            done = a.unique("done");
        a.label(large);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.lea("rcx", { base: "rax", disp: L.size });
        inspect();
        a.load("rax", slot(40));
        a.load("rax", { base: "rax", disp: L.next });
        a.store(slot(40), "rax");
        a.jmp(large);
        a.label(done);
    });
}
