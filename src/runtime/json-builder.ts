import { RuntimeBuilder, slot, failIf, jsonBufferOptions } from "./abi.js";
import { FORMAT_FINITE_CAPACITY } from "./numeric/format.js";
import { BuilderLayout as B, ifByteBuilder } from "./string-builder.js";

// The shared 32-byte builder remains the active segment. Completed segments
// form a doubly linked list, each {buffer,length,capacity,previous,next}.
// All lengths count units in UTF-16 mode, bytes in UTF-8 mode.
export const JsonBuilderLayout = {
    ...B,
    first: 32,
    last: 40,
    completed: 48,
    size: 56,
} as const;
const J = JsonBuilderLayout;
const N = {
    buffer: 0,
    length: 8,
    capacity: 16,
    previous: 24,
    next: 32,
    size: 40,
} as const;
// Keep byte multiplication, doubling and final header arithmetic within signed
// native address arithmetic, including on targets with 64-bit size_t.
const maxUnits = 0x1ffffffffffffffn;

export function emitJsonBuilder(b: RuntimeBuilder): void {
    const { segmented, segmentBytes, managedNumbers } = jsonBufferOptions();
    // RCX builder -> RAX logical length. No Values or safepoints in this module.
    b.fn("rt.jsonBuilderLength", 40, (a) => {
        a.load("rax", { base: "rcx", disp: B.length });
        a.load("r10", { base: "rcx", disp: J.completed });
        a.add("rax", "r10");
    });
    // RCX builder: free all native buffers and descriptors, including on throw.
    b.fn("rt.jsonBuilderDispose", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("r8", { base: "rcx", disp: B.buffer });
        const nodes = a.unique("nodes"),
            loop = a.unique("loop"),
            done = a.unique("done");
        a.test("r8", "r8");
        a.jcc("e", nodes);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.label(nodes);
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: J.first });
        a.label(loop);
        a.test("rax", "rax");
        a.jcc("e", done);
        a.store(slot(48), "rax");
        a.load("r8", { base: "rax", disp: N.buffer });
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("r8", slot(48));
        a.load("rax", { base: "r8", disp: N.next });
        a.store(slot(48), "rax");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("rax", slot(48));
        a.jmp(loop);
        a.label(done);
        a.load("rcx", slot(40));
        a.mov("rax", 0);
        for (let offset = 0; offset < J.size; offset += 8)
            a.store({ base: "rcx", disp: offset }, "rax");
    });
    if (!segmented) return;

    b.fn("rt.jsonBuilderAppendJsonFragment", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.mov("rdx", "r8");
        a.call("rt.jsonBuilderReserve");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r8", slot(56));
        a.call("rt.builderAppendJsonFragment");
    });

    // A reserve guarantees one contiguous append, never copies the prefix.
    // Large appends receive a dedicated (power-of-two) segment; ordinary pieces
    // use the selected minimum. Consolidation happens only at the final copy.
    b.fn("rt.jsonBuilderReserve", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.load("rax", { base: "rcx", disp: B.length });
        a.add("rax", "rdx");
        failIf(a, "b", "rt.throwRangeError");
        a.load("r10", { base: "rcx", disp: J.completed });
        a.add("r10", "rax");
        failIf(a, "b", "rt.throwRangeError");
        a.mov("r11", maxUnits);
        a.cmp("r10", "r11");
        failIf(a, "a", "rt.throwRangeError");
        a.load("r10", { base: "rcx", disp: B.capacity });
        a.cmp("rax", "r10");
        const done = a.unique("done");
        a.jcc("be", done);
        const allocate = a.unique("allocate"),
            first = a.unique("first"),
            linked = a.unique("linked");
        a.load("rax", { base: "rcx", disp: B.buffer });
        a.test("rax", "rax");
        a.jcc("e", allocate);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.mov("r8", N.size);
        a.callImport("HeapAlloc");
        a.test("rax", "rax");
        failIf(a, "e");
        a.load("rcx", slot(40));
        for (const offset of [B.buffer, B.length, B.capacity]) {
            a.load("r10", { base: "rcx", disp: offset });
            a.store({ base: "rax", disp: offset }, "r10");
        }
        a.load("r10", { base: "rcx", disp: J.completed });
        a.load("r11", { base: "rcx", disp: B.length });
        a.add("r10", "r11");
        a.store({ base: "rcx", disp: J.completed }, "r10");
        a.load("r10", { base: "rcx", disp: J.last });
        a.store({ base: "rax", disp: N.previous }, "r10");
        a.mov("r11", 0);
        a.store({ base: "rax", disp: N.next }, "r11");
        a.test("r10", "r10");
        a.jcc("e", first);
        a.store({ base: "r10", disp: N.next }, "rax");
        a.jmp(linked);
        a.label(first);
        a.store({ base: "rcx", disp: J.first }, "rax");
        a.label(linked);
        a.store({ base: "rcx", disp: J.last }, "rax");
        for (const offset of [B.buffer, B.length, B.capacity])
            a.store({ base: "rcx", disp: offset }, "r11");
        a.label(allocate);
        // Seed capacity (without a buffer) so the shared allocator doubles from
        // half the selected segment size; RDX forces the first allocation.
        a.mov("r10", segmentBytes / 2);
        const bytes = a.unique("bytes");
        ifByteBuilder(a, "rcx", bytes);
        a.shr("r10", 1);
        a.label(bytes);
        a.store({ base: "rcx", disp: B.capacity }, "r10");
        a.load("rdx", slot(48));
        a.cmp("rdx", "r10");
        const enough = a.unique("enough");
        a.jcc("a", enough);
        a.lea("rdx", { base: "r10", disp: 1 });
        a.label(enough);
        a.call("rt.builderReserve");
        a.label(done);
    });
    // Shared append implementations see only the active segment and cannot
    // grow it again after this reservation. Quoted appends reserve in json.ts.
    for (const [name, count] of [
        ["AppendUnit", 1],
        ["AppendInteger", 17],
        ["AppendNumber", FORMAT_FINITE_CAPACITY],
        ["Append", 0],
    ] as const) {
        b.fn("rt.jsonBuilder" + name, 56, (a) => {
            if (name === "AppendNumber" && managedNumbers) {
                // The formatted string determines the reservation, including
                // builderAppendUtf8's three bytes per UTF-16 unit.
                a.call("rt.builderAppendNumber");
                return;
            }
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            if (count) a.mov("rdx", count);
            else {
                a.load("rdx", { base: "rdx" });
                const units = a.unique("units");
                a.load("rax", { base: "rcx", disp: B.mode });
                a.test("rax", "rax");
                a.jcc("e", units);
                a.mov("r10", maxUnits / 3n);
                a.cmp("rdx", "r10");
                failIf(a, "a", "rt.throwRangeError");
                a.mov("r10", 3);
                a.imul("rdx", "r10");
                a.label(units);
            }
            a.call("rt.jsonBuilderReserve");
            a.load("rcx", slot(40));
            a.load("rdx", slot(48));
            a.call("rt.builder" + name);
        });
    }
    // RCX builder, RDX logical mark. Drop segments after the mark and restore
    // the segment containing it as active (including a mark at a boundary).
    b.fn("rt.jsonBuilderRollback", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const loop = a.unique("loop"),
            fits = a.unique("fits"),
            first = a.unique("first"),
            linked = a.unique("linked");
        a.label(loop);
        a.load("rax", { base: "rcx", disp: J.completed });
        a.cmp("rdx", "rax");
        a.jcc("a", fits);
        // At a boundary, discard the new active segment too. Otherwise many
        // omitted, increasingly long keys would retain empty large segments.
        a.load("r10", { base: "rcx", disp: J.last });
        a.test("r10", "r10");
        a.jcc("e", fits);
        a.load("r8", { base: "rcx", disp: B.buffer });
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: J.last });
        a.store(slot(56), "rax");
        for (const offset of [B.buffer, B.length, B.capacity]) {
            a.load("r10", { base: "rax", disp: offset });
            a.store({ base: "rcx", disp: offset }, "r10");
        }
        a.load("r11", { base: "rcx", disp: J.completed });
        a.load("r10", { base: "rax", disp: N.length });
        a.sub("r11", "r10");
        a.store({ base: "rcx", disp: J.completed }, "r11");
        a.load("r10", { base: "rax", disp: N.previous });
        a.store({ base: "rcx", disp: J.last }, "r10");
        a.mov("rax", 0);
        a.test("r10", "r10");
        a.jcc("e", first);
        a.store({ base: "r10", disp: N.next }, "rax");
        a.jmp(linked);
        a.label(first);
        a.store({ base: "rcx", disp: J.first }, "rax");
        a.label(linked);
        a.load("r8", slot(56));
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.jmp(loop);
        a.label(fits);
        a.sub("rdx", "rax");
        a.store({ base: "rcx", disp: B.length }, "rdx");
    });
    // RCX builder, RDX final managed destination. Copy in order, without an
    // intermediate native consolidation buffer. Caller disposes after copying.
    b.fn("rt.jsonBuilderCopy", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.load("rax", { base: "rcx", disp: J.first });
        const loop = a.unique("loop"),
            active = a.unique("active"),
            bytes = a.unique("bytes");
        a.label(loop);
        a.test("rax", "rax");
        a.jcc("e", active);
        a.store(slot(56), "rax");
        a.load("rdx", { base: "rax", disp: N.buffer });
        a.load("r8", { base: "rax", disp: N.length });
        a.load("rcx", slot(40));
        ifByteBuilder(a, "rcx", bytes);
        a.shl("r8", 1);
        a.label(bytes);
        a.store(slot(64), "r8");
        a.load("rcx", slot(48));
        a.call("rt.copyBytes");
        a.load("rax", slot(48));
        a.load("r10", slot(64));
        a.add("rax", "r10");
        a.store(slot(48), "rax");
        a.load("rax", slot(56));
        a.load("rax", { base: "rax", disp: N.next });
        a.jmp(loop);
        a.label(active);
        a.load("rcx", slot(40));
        a.load("rdx", { base: "rcx", disp: B.buffer });
        a.load("r8", { base: "rcx", disp: B.length });
        const activeBytes = a.unique("bytes");
        ifByteBuilder(a, "rcx", activeBytes);
        a.shl("r8", 1);
        a.label(activeBytes);
        a.load("rcx", slot(48));
        a.call("rt.copyBytes");
    });
}
