import { RuntimeBuilder, slot } from "./abi.js";
import { gcProfileStamp } from "./gc-profile-clock.js";
import { HeapLayout as H, HeapKind } from "./heap-layout.js";
import { largestClass, LargeLayout as L } from "./memory.js";

// Fixed unmanaged storage. These offsets are the v2 attribution wire contract.
export const gcAllocationCapacity = 4096;
export const gcLatencyCapacity = 1024;
export const gcAttribution = {
    size: 1024 + gcAllocationCapacity * 64 + gcLatencyCapacity * 64,
    kinds: 128,
    storage: 672,
    lifetimes: 1024,
    latencies: 1024 + gcAllocationCapacity * 64,
} as const;
export const attribution = "rt.gcProfileAttribution";
const at = (addend: number) => ({ rip: attribution, addend });

/** Exact counters are independent of bounded lifetime/latency samples. */
export function emitGcAllocationProfile(b: RuntimeBuilder): void {
    const bytes = new Uint8Array(gcAttribution.size);
    bytes.set(new TextEncoder().encode("GCPATTR2"));
    new DataView(bytes.buffer).setBigUint64(8, BigInt(bytes.length), true);
    b.data(attribution, bytes, ".data");
    b.data("rt.gcProfileAllocationClock", new Uint8Array(16), ".data");
    b.data("rt.gcProfilePendingMapping", new Uint8Array(8), ".data");
    b.data("rt.gcProfileAllocationId", new Uint8Array(8), ".data");
    b.data("rt.gcProfileSite", new Uint8Array(8), ".data");
    // Producer headers are complete before another allocation or a safepoint.
    // Finalize here, rather than counting every allocation as raw or counting
    // rt.allocRawSlow's delegation twice. No managed allocation/collection.
    b.fn("rt.gcProfileFinalizeAllocation", 40, (a) => {
        const done = a.unique("done"),
            noSample = a.unique("noSample");
        a.load("r9", at(24));
        a.test("r9", "r9");
        a.jcc("e", done);
        a.load("r10", { base: "r9", disp: H.kind - H.size });
        a.cmp("r10", Object.keys(HeapKind).length);
        // Unknown heap kinds must never index outside static metadata.
        const known = a.unique("known");
        a.jcc("b", known);
        a.mov("r10", 0);
        a.label(known);
        a.mov("r8", "r10");
        a.shl("r8", 1);
        a.add("r8", "r10");
        a.shl("r8", 4);
        a.lea("r11", at(gcAttribution.kinds));
        a.add("r8", "r11");
        a.incrementMemory({ base: "r8" });
        a.load("rdx", { base: "r9", disp: H.bytes - H.size });
        a.load("rax", { base: "r8", disp: 8 });
        a.add("rax", "rdx");
        a.store({ base: "r8", disp: 8 }, "rax");
        a.add("rdx", H.size + 15);
        a.and("rdx", -16);
        a.load("rax", { base: "r8", disp: 16 });
        a.add("rax", "rdx");
        a.store({ base: "r8", disp: 16 }, "rax");
        a.load("rdx", at(32));
        a.load("rax", { base: "r8", disp: 24 });
        a.add("rax", "rdx");
        a.store({ base: "r8", disp: 24 }, "rax");
        a.load("rdx", { rip: "rt.gcProfilePendingMapping" });
        a.load("rax", { base: "r8", disp: 32 });
        a.add("rax", "rdx");
        a.store({ base: "r8", disp: 32 }, "rax");
        const small = a.unique("small");
        a.test("rdx", "rdx");
        a.jcc("e", small);
        a.incrementMemory({ base: "r8", disp: 40 });
        a.label(small);
        a.load("rax", at(104));
        a.cmp("rax", -1);
        a.jcc("e", noSample);
        a.shl("rax", 6);
        a.lea("r8", at(gcAttribution.lifetimes));
        a.add("r8", "rax");
        a.store({ base: "r8", disp: 40 }, "r10");
        a.label(noSample);
        a.mov("rax", 0);
        a.store(at(24), "rax");
        a.label(done);
    });
    for (const [name, raw] of [
        ["rt.alloc", false],
        ["rt.allocRaw", true],
    ] as const) {
        b.fn(name, 104, (a) => {
            a.store(slot(40), "rcx");
            a.load("rax", { rip: "rt.gcProfileSite" });
            a.store(slot(48), "rax");
            a.mov("rax", 0);
            a.store({ rip: "rt.gcProfileSite" }, "rax");
            a.call("rt.gcProfileFinalizeAllocation");
            a.load("rax", at(16));
            a.add("rax", 1);
            a.store({ rip: "rt.gcProfileAllocationId" }, "rax");
            a.load("rax", at(64));
            a.store(slot(56), "rax");
            const unsampled = a.unique("unsampled"),
                end = a.unique("end");
            a.cmp("rax", gcLatencyCapacity);
            a.jcc("ae", unsampled);
            a.load("rax", at(80));
            a.store(slot(64), "rax");
            gcProfileStamp(a, "rt.gcProfileAllocationClock", 0);
            a.label(unsampled);
            a.load("rcx", slot(40));
            a.call(name + ".impl");
            a.store(slot(72), "rax");
            a.load("rax", slot(56));
            a.cmp("rax", gcLatencyCapacity);
            a.jcc("ae", end);
            gcProfileStamp(a, "rt.gcProfileAllocationClock", 8);
            a.label(end);
            a.mov("rax", 0);
            a.store({ rip: "rt.gcProfileAllocationId" }, "rax");
            a.incrementMemory(at(16));
            a.load("rax", slot(48));
            a.test("rax", "rax");
            const knownSite = a.unique("knownSite");
            a.jcc("ne", knownSite);
            a.incrementMemory(at(120));
            a.label(knownSite);
            // Class occupancy and mapping reservations have distinct units.
            a.mov("rax", 0);
            a.store({ rip: "rt.gcProfilePendingMapping" }, "rax");
            a.load("rcx", slot(40));
            a.add("rcx", H.size + 15);
            a.and("rcx", -16);
            const large = a.unique("large"),
                charged = a.unique("charged");
            a.cmp("rcx", largestClass);
            a.jcc("a", large);
            a.call("rt.classOf");
            a.mov("rcx", "rax");
            a.call("rt.classSize");
            a.jmp(charged);
            a.label(large);
            a.load("r10", slot(72));
            a.load("rax", { base: "r10", disp: L.bytes - L.size - H.size });
            a.store({ rip: "rt.gcProfilePendingMapping" }, "rax");
            a.mov("rax", "rcx");
            a.label(charged);
            a.store(at(32), "rax");
            a.load("rax", slot(72));
            a.store(at(24), "rax");
            a.load("rax", slot(48));
            a.store(at(40), "rax");
            a.load("rax", at(48));
            a.store(at(104), "rax");
            const lifetimeFull = a.unique("lifetimeFull"),
                lifetimeDone = a.unique("lifetimeDone");
            a.cmp("rax", gcAllocationCapacity);
            a.jcc("ae", lifetimeFull);
            a.shl("rax", 6);
            a.lea("r9", at(gcAttribution.lifetimes));
            a.add("r9", "rax");
            for (const [offset, source] of [
                [0, slot(72)],
                [8, at(16)],
                [16, { rip: "rt.gcEpoch" }],
                [48, slot(40)],
                [56, slot(48)],
            ] as const) {
                a.load("rax", source);
                a.store({ base: "r9", disp: offset }, "rax");
            }
            a.incrementMemory(at(48));
            a.jmp(lifetimeDone);
            a.label(lifetimeFull);
            a.incrementMemory(at(56));
            a.mov("rax", -1);
            a.store(at(104), "rax");
            a.label(lifetimeDone);
            const latencyFull = a.unique("latencyFull"),
                done = a.unique("done");
            a.load("rax", slot(56));
            a.cmp("rax", gcLatencyCapacity);
            a.jcc("ae", latencyFull);
            a.shl("rax", 6);
            a.lea("r9", at(gcAttribution.latencies));
            a.add("r9", "rax");
            for (const [offset, source] of [
                [0, at(16)],
                [8, { rip: "rt.gcEpoch" }],
                [16, slot(48)],
                [24, { rip: "rt.gcProfileAllocationClock" }],
                [32, { rip: "rt.gcProfileAllocationClock", addend: 8 }],
                [56, slot(40)],
            ] as const) {
                a.load("rax", source);
                a.store({ base: "r9", disp: offset }, "rax");
            }
            a.load("rax", at(80));
            a.load("r10", slot(64));
            a.sub("rax", "r10");
            a.store({ base: "r9", disp: 40 }, "rax");
            a.mov("rax", raw ? 1 : 0);
            a.store({ base: "r9", disp: 48 }, "rax");
            a.incrementMemory(at(64));
            a.jmp(done);
            a.label(latencyFull);
            a.incrementMemory(at(72));
            a.label(done);
            a.load("rax", slot(72));
        });
    }
    // Runs after the final collection clock. Look up sample pointers before
    // dereferencing them: large mappings may already have been unmapped. Dead
    // records are terminal, so address reuse cannot resurrect a former sample.
    b.fn("rt.gcProfileSurvival", 72, (a) => {
        a.mov("rax", 0);
        a.store(slot(40), "rax");
        const loop = a.unique("loop"),
            next = a.unique("next"),
            dead = a.unique("dead"),
            done = a.unique("done");
        a.label(loop);
        a.load("rax", slot(40));
        a.cmpMemory("rax", at(48));
        a.jcc("ae", done);
        a.shl("rax", 6);
        a.lea("r9", at(gcAttribution.lifetimes));
        a.add("r9", "rax");
        a.store(slot(48), "r9");
        a.load("rax", { base: "r9", disp: 24 });
        a.test("rax", "rax");
        a.jcc("ne", next);
        a.load("rcx", { base: "r9" });
        a.call("rt.exactHeader");
        a.test("rax", "rax");
        a.jcc("e", dead);
        a.load("r10", { base: "rax", disp: H.marked });
        a.cmpMemory("r10", { rip: "rt.gcEpoch" });
        a.jcc("ne", dead);
        a.load("r9", slot(48));
        a.incrementMemory({ base: "r9", disp: 32 });
        a.jmp(next);
        a.label(dead);
        a.load("r9", slot(48));
        a.load("rax", { rip: "rt.gcEpoch" });
        a.store({ base: "r9", disp: 24 }, "rax");
        a.label(next);
        a.incrementMemory(slot(40));
        a.jmp(loop);
        a.label(done);
    });
}
