import { RuntimeBuilder } from "./abi.js";
import {
    HeapLayout as H,
    HeapKind,
    ChunkLayout as C,
    LargeLayout as L,
    chunkBytes,
    FreeKind,
} from "./heap-layout.js";
import { ArrayBufferKind, ArrayBufferLayout as B } from "./array-buffer.js";

/** Snapshot allocator state without allocating, collecting, or calling host code. */
export function emitProcessMemory(b: RuntimeBuilder): void {
    b.fn("process.heapSnapshot.code", 40, (a) => {
        a.mov("r9", "rcx");
        a.mov("rax", 0);
        a.store({ base: "r9" }, "rax");
        a.load("rax", { rip: "rt.sharedArrayBufferBytes" });
        a.store({ base: "r9", disp: 16 }, "rax");
        a.load("rax", { rip: "rt.liveBytes" });
        a.store({ base: "r9", disp: 8 }, "rax");
        a.load("rax", { rip: "rt.blocks" });
        a.store({ base: "r9", disp: 24 }, "rax");
        // Ordinary ArrayBuffer backing stores are managed raw allocations. Shared
        // stores use reference-counted OS allocations without GC headers. Their
        // creator's counter counts each reservation once, regardless of aliases,
        // and the last owner decrements it (possibly in a different agent).
        // This public snapshot reports owned backing capacity. Views never add a
        // second backing count.
        // gc-profile-storage.ts additionally separates logical length, detached
        // capacity, mapping reservations and external ownership.
        const inspect = (prefix: string) => {
            const done = a.unique(prefix + "done"),
                yes = a.unique(prefix + "buffer");
            // Chunk cells are swept lazily. A dead ArrayBuffer can still have
            // its old kind and a pointer to backing pages already released by
            // the large sweep. Only current-epoch allocations are safe to read.
            a.load("r10", { base: "rdx", disp: H.marked });
            a.cmpMemory("r10", { rip: "rt.gcEpoch" });
            a.jcc("ne", done);
            a.load("r10", { base: "rdx", disp: H.kind });
            a.cmp("r10", HeapKind.object);
            a.jcc("ne", done);
            a.load("r10", { base: "rdx", disp: H.size });
            a.cmp("r10", ArrayBufferKind);
            a.jcc("ne", done);
            a.label(yes);
            a.load("r10", { base: "rdx", disp: H.size + B.bytes });
            a.test("r10", "r10");
            a.jcc("e", done);
            a.load("r10", { base: "r10", disp: H.bytes - H.size });
            a.load("rax", { base: "r9", disp: 16 });
            a.add("rax", "r10");
            a.store({ base: "r9", disp: 16 }, "rax");
            a.label(done);
        };
        a.load("r8", { rip: "rt.chunks" });
        const chunks = a.unique("chunks"),
            chunksDone = a.unique("chunksDone");
        a.label(chunks);
        a.test("r8", "r8");
        a.jcc("e", chunksDone);
        a.load("rax", { base: "r9" });
        a.add("rax", chunkBytes);
        a.store({ base: "r9" }, "rax");
        a.load("rdx", { base: "r8", disp: C.cells });
        a.load("r11", { base: "r8", disp: C.carved });
        const cells = a.unique("cells"),
            next = a.unique("nextChunk");
        a.label(cells);
        a.cmp("rdx", "r11");
        a.jcc("ae", next);
        inspect("cell");
        a.load("r10", { base: "r8", disp: C.cellSize });
        a.add("rdx", "r10");
        a.jmp(cells);
        a.label(next);
        a.load("r8", { base: "r8", disp: C.next });
        a.jmp(chunks);
        a.label(chunksDone);
        for (const name of ["rt.largeList", "rt.largeCache"]) {
            a.load("r8", { rip: name });
            const loop = a.unique("large"),
                done = a.unique("largeDone");
            a.label(loop);
            a.test("r8", "r8");
            a.jcc("e", done);
            a.load("r10", { base: "r8", disp: L.bytes });
            a.load("rax", { base: "r9" });
            a.add("rax", "r10");
            a.store({ base: "r9" }, "rax");
            if (name === "rt.largeList") {
                a.lea("rdx", { base: "r8", disp: L.size });
                inspect("large");
            }
            a.load("r8", { base: "r8", disp: L.next });
            a.jmp(loop);
            a.label(done);
        }
    });
}

/** Private census of current-epoch allocated payloads. Unlike liveBytes this
 * uses the same requested-byte unit before and after an explicit collection.
 * It does not call the collector, touch payloads, or classify these as reachable. */
export function emitDiagnosticHeapSnapshot(b: RuntimeBuilder): void {
    b.fn("rt.memdiag.heap", 40, (a) => {
        a.mov("rax", 0);
        for (const name of [
            "allocatedRequested",
            "allocatedRounded",
            "largeCacheBytes",
            "staleUnsweptRequested",
        ])
            a.store({ rip: "rt.memdiag." + name }, "rax");
        const inspect = () => {
            const skip = a.unique("skip"),
                current = a.unique("current");
            a.load("r10", { base: "rdx", disp: H.kind });
            a.cmp("r10", FreeKind);
            a.jcc("e", skip);
            a.load("r10", { base: "rdx", disp: H.marked });
            a.cmpMemory("r10", { rip: "rt.gcEpoch" });
            a.jcc("e", current);
            a.load("rax", { rip: "rt.memdiag.staleUnsweptRequested" });
            a.load("r10", { base: "rdx", disp: H.bytes });
            a.add("rax", "r10");
            a.store({ rip: "rt.memdiag.staleUnsweptRequested" }, "rax");
            a.jmp(skip);
            a.label(current);
            a.load("r10", { base: "rdx", disp: H.bytes });
            a.load("rax", { rip: "rt.memdiag.allocatedRequested" });
            a.add("rax", "r10");
            a.store({ rip: "rt.memdiag.allocatedRequested" }, "rax");
            a.add("r10", H.size + 15);
            a.and("r10", -16);
            a.load("rax", { rip: "rt.memdiag.allocatedRounded" });
            a.add("rax", "r10");
            a.store({ rip: "rt.memdiag.allocatedRounded" }, "rax");
            a.label(skip);
        };
        a.load("r8", { rip: "rt.chunks" });
        const chunks = a.unique("chunks"),
            chunksDone = a.unique("chunksDone"),
            cells = a.unique("cells"),
            next = a.unique("next");
        a.label(chunks);
        a.test("r8", "r8");
        a.jcc("e", chunksDone);
        a.load("rdx", { base: "r8", disp: C.cells });
        a.load("r9", { base: "r8", disp: C.carved });
        a.label(cells);
        a.cmp("rdx", "r9");
        a.jcc("ae", next);
        inspect();
        a.load("r10", { base: "r8", disp: C.cellSize });
        a.add("rdx", "r10");
        a.jmp(cells);
        a.label(next);
        a.load("r8", { base: "r8", disp: C.next });
        a.jmp(chunks);
        a.label(chunksDone);
        for (const name of ["rt.largeList", "rt.largeCache"]) {
            a.load("r8", { rip: name });
            const loop = a.unique("large"),
                done = a.unique("done");
            a.label(loop);
            a.test("r8", "r8");
            a.jcc("e", done);
            if (name === "rt.largeList") {
                a.lea("rdx", { base: "r8", disp: L.size });
                inspect();
            } else {
                a.load("rax", { rip: "rt.memdiag.largeCacheBytes" });
                a.load("r10", { base: "r8", disp: L.bytes });
                a.add("rax", "r10");
                a.store({ rip: "rt.memdiag.largeCacheBytes" }, "rax");
            }
            a.load("r8", { base: "r8", disp: L.next });
            a.jmp(loop);
            a.label(done);
        }
    });
}
