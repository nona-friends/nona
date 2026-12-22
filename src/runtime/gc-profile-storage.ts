import { RuntimeBuilder, slot } from "./abi.js";
import {
    ChunkLayout as C,
    LargeLayout as L,
    chunkBytes,
    FreeKind,
} from "./memory.js";
import { HeapLayout as H, HeapKind } from "./heap-layout.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout as B,
} from "./array-buffer-layout.js";
import { GeneratorStack } from "./generator-stack.js";
import { gcAttribution, attribution } from "./gc-profile-allocation.js";

export const gcStorageCapacity = 256;
export const gcStorageWords = 26;
export const gcStorageRecordBytes = (1 + gcStorageWords * 2) * 8;
export const gcStorageNames = [
    "occupiedPayloadBytes",
    "occupiedHeaderBytes",
    "occupiedAlignedBytes",
    "occupiedAccountedBytes",
    "accountedPayloadBytes",
    "accountedAlignedBytes",
    "accountedCellBytes",
    "pendingSweepAlignedBytes",
    "chunkReservedBytes",
    "activeLargeReservedBytes",
    "cachedLargeReservedBytes",
    "generatorLiveBytes",
    "generatorPooledBytes",
    "propertyTableBytes",
    "elementTableBytes",
    "mapTableBytes",
    "allocatorMetadataBytes",
    "collectorMetadataBytes",
    "profilerMetadataBytes",
    "ordinaryBufferLogicalBytes",
    "ordinaryBufferCapacityBytes",
    "sharedCapacityBytes",
    "sharedAllocationBytes",
    "releasedMappingBytes",
    "collectorMetadataPeakBytes",
    "ordinaryBufferDetachedCapacityBytes",
] as const;

/** Unmanaged table calls preserve the host call's result and native ABI. */
export function emitGcStorageProfile(b: RuntimeBuilder): void {
    for (const name of [
        "rt.gcProfileMetadataBytes",
        "rt.gcProfileAllocatorStaticBytes",
        "rt.gcProfileCollectorStaticBytes",
    ])
        b.data(name, new Uint8Array(8), ".data");
    b.data("rt.gcProfileSideTables", new Uint8Array(24), ".data");
    b.data("rt.gcProfileSharedCapacity", new Uint8Array(8), ".data");
    b.data("rt.gcProfileSharedBytes", new Uint8Array(8), ".data");
    b.data("rt.gcProfileCollectorPeak", new Uint8Array(8), ".data");
    b.data(
        "rt.gcProfileStorageEvents",
        new Uint8Array(gcStorageCapacity * gcStorageRecordBytes),
        ".data",
    );
    for (const [index, category, shift] of [
        [0, "property", 5],
        [1, "element", 4],
        [2, "map", 3],
    ] as const) {
        for (const allocate of [true, false]) {
            b.fn(
                `rt.gcProfileTable${allocate ? "Alloc" : "Free"}.${category}`,
                56,
                (a) => {
                    if (allocate) a.store(slot(40), "r8");
                    else {
                        a.load("r10", { base: "r8" });
                        a.shl("r10", shift);
                        a.add("r10", 24);
                        a.store(slot(40), "r10");
                    }
                    a.callImport(allocate ? "HeapAlloc" : "HeapFree");
                    const done = a.unique("done");
                    a.test("rax", "rax");
                    a.jcc("e", done);
                    a.load("r10", slot(40));
                    a.load("r11", {
                        rip: "rt.gcProfileSideTables",
                        addend: index * 8,
                    });
                    if (allocate) a.add("r11", "r10");
                    else a.sub("r11", "r10");
                    a.store(
                        { rip: "rt.gcProfileSideTables", addend: index * 8 },
                        "r11",
                    );
                    a.label(done);
                },
            );
        }
    }
    // Snapshot physical occupancy separately from current-epoch accounted cells.
    // Both use the same requested/aligned/class definitions before and after GC.
    b.fn("rt.gcProfileStorage", 40, (a) => {
        const storage = (offset: number) => ({
            rip: attribution,
            addend: gcAttribution.storage + offset,
        });
        const add = (offset: number, reg: "rax" | "r10" | "r11" | "rcx") => {
            a.load("rdx", storage(offset));
            a.add("rdx", reg);
            a.store(storage(offset), "rdx");
        };
        a.mov("rax", 0);
        for (let i = 0; i < gcStorageWords; i++) a.store(storage(i * 8), "rax");
        const inspect = () => {
            const done = a.unique("blockDone"),
                pending = a.unique("pending");
            // R8 header, R9 charged cell/mapping bytes, RAX/RCX/RDX/R10 scratch.
            a.load("rax", { base: "r8", disp: H.kind });
            a.cmp("rax", FreeKind);
            a.jcc("e", done);
            a.load("rax", { base: "r8", disp: H.bytes });
            add(0, "rax");
            a.mov("rcx", H.size);
            add(8, "rcx");
            a.add("rax", H.size + 15);
            a.and("rax", -16);
            add(16, "rax");
            a.load("rdx", storage(24));
            a.add("rdx", "r9");
            a.store(storage(24), "rdx");
            a.load("rcx", { base: "r8", disp: H.marked });
            a.cmpMemory("rcx", { rip: "rt.gcEpoch" });
            a.jcc("ne", pending);
            add(40, "rax");
            a.load("rax", { base: "r8", disp: H.bytes });
            add(32, "rax");
            a.load("rdx", storage(48));
            a.add("rdx", "r9");
            a.store(storage(48), "rdx");
            a.load("rax", { base: "r8", disp: H.kind });
            a.cmp("rax", HeapKind.object);
            a.jcc("ne", done);
            a.load("rax", { base: "r8", disp: H.size });
            a.cmp("rax", ArrayBufferKind);
            a.jcc("ne", done);
            a.load("rax", { base: "r8", disp: H.size + B.bytes });
            a.test("rax", "rax");
            a.jcc("e", done);
            a.load("rcx", { base: "r8", disp: H.size + B.byteLength });
            add(152, "rcx");
            a.load("rcx", { base: "rax", disp: H.bytes - H.size });
            add(160, "rcx");
            a.load("rax", { base: "r8", disp: H.size + B.detached });
            a.test("rax", "rax");
            a.jcc("e", done);
            add(200, "rcx");
            a.jmp(done);
            a.label(pending);
            add(56, "rax");
            a.label(done);
        };
        a.load("r11", { rip: "rt.chunks" });
        const chunks = a.unique("chunks"),
            nextChunk = a.unique("nextChunk"),
            cells = a.unique("cells"),
            large = a.unique("large");
        a.label(chunks);
        a.test("r11", "r11");
        a.jcc("e", large);
        a.mov("rax", chunkBytes);
        add(64, "rax");
        a.load("r8", { base: "r11", disp: C.cells });
        a.load("r9", { base: "r11", disp: C.cellSize });
        a.label(cells);
        a.cmpMemory("r8", { base: "r11", disp: C.carved });
        a.jcc("ae", nextChunk);
        inspect();
        a.add("r8", "r9");
        a.jmp(cells);
        a.label(nextChunk);
        a.load("r11", { base: "r11", disp: C.next });
        a.jmp(chunks);
        a.label(large);
        for (const [name, offset] of [
            ["rt.largeList", 72],
            ["rt.largeCache", 80],
        ] as const) {
            a.load("r11", { rip: name });
            const loop = a.unique("largeLoop"),
                done = a.unique("largeDone");
            a.label(loop);
            a.test("r11", "r11");
            a.jcc("e", done);
            a.load("rcx", { base: "r11", disp: L.bytes });
            add(offset, "rcx");
            if (name === "rt.largeList") {
                a.lea("r8", { base: "r11", disp: L.size });
                a.load("r9", { base: "r8", disp: H.bytes });
                a.add("r9", H.size + 15);
                a.and("r9", -16);
                inspect();
            }
            a.load("r11", { base: "r11", disp: L.next });
            a.jmp(loop);
            a.label(done);
        }
        for (const [name, offset, factor] of [
            ["rt.generatorStackBytes", 88, 1],
            ["rt.generatorStackPoolCount", 96, GeneratorStack.bytes],
            ["rt.chunkCapacity", 128, 24],
            ["rt.gcPendingCapacity", 136, 16],
            ["rt.gcProfileSharedCapacity", 168, 1],
            ["rt.gcProfileSharedBytes", 176, 1],
            ["rt.gcProfileCollectorPeak", 192, 1],
        ] as const) {
            a.load("rax", { rip: name });
            if (factor !== 1) {
                a.mov("r10", factor);
                a.imul("rax", "r10");
            }
            if (offset === 128)
                a.addMemory("rax", { rip: "rt.gcProfileAllocatorStaticBytes" });
            if (offset === 136 || offset === 192)
                a.addMemory("rax", { rip: "rt.gcProfileCollectorStaticBytes" });
            a.store(storage(offset), "rax");
        }
        for (let i = 0; i < 3; i++) {
            a.load("rax", { rip: "rt.gcProfileSideTables", addend: i * 8 });
            a.store(storage(104 + i * 8), "rax");
        }
        a.load("rax", { rip: attribution, addend: 112 });
        a.store(storage(184), "rax");
        // Exact static mutable/read-only profiler data, including name records.
        a.load("rax", { rip: "rt.gcProfileMetadataBytes" });
        a.store(storage(144), "rax");
    });
    for (const before of [true, false]) {
        b.fn("rt.gcProfileStorage" + (before ? "Before" : "After"), 40, (a) => {
            a.call("rt.gcProfileStorage");
            const full = a.unique("full"),
                done = a.unique("done");
            a.load("rax", { rip: attribution, addend: 88 });
            a.cmp("rax", gcStorageCapacity);
            a.jcc("ae", full);
            a.mov("r10", gcStorageRecordBytes);
            a.imul("rax", "r10");
            a.lea("r9", { rip: "rt.gcProfileStorageEvents" });
            a.add("r9", "rax");
            a.load("rax", { rip: "rt.gcEpoch" });
            if (before) a.add("rax", 1);
            a.store({ base: "r9" }, "rax");
            for (let i = 0; i < gcStorageWords; i++) {
                a.load("rax", {
                    rip: attribution,
                    addend: gcAttribution.storage + i * 8,
                });
                a.store(
                    {
                        base: "r9",
                        disp: 8 + (before ? 0 : gcStorageWords * 8) + i * 8,
                    },
                    "rax",
                );
            }
            if (!before) a.incrementMemory({ rip: attribution, addend: 88 });
            a.jmp(done);
            a.label(full);
            if (!before) a.incrementMemory({ rip: attribution, addend: 96 });
            a.label(done);
        });
    }
}
