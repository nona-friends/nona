import type { Assembler } from "../backend/machine/context.js";
import { float16ElementType } from "./float16.js";
import type { RuntimeBuilder } from "./abi.js";
import { slot } from "./abi.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout,
    TypedArrayKind,
    TypedArrayLayout,
} from "./array-buffer-layout.js";
import { typedArrayLengthGetter } from "./property-cache.js";

/**
 * rt.typedLoopGuard (#240): the entry test of a loop versioned by
 * src/ir/typed-loops.ts, called like a `call` operation (RCX result Value*,
 * RDX argument count, R8 the argument Values). The arguments are
 *
 *     header, start, bound, receivers..., [stride, adjustment, accesses...], primitives...
 *
 * Bits 0..2 select intrinsic length of receiver zero, descending, inclusive.
 * Bit 3 selects a heap path. Bits 4..7 count receivers. Bits 8..15 count
 * access records. Bit 16 adds a second invariant, its combination mode and
 * an optional dynamic stride to each six-Value record. Mode 2 selects a
 * checked product. Bit 17 requires independent outputs.
 * Bit 18 subtracts a checked invariant in place of adding a literal.
 * Its separate preheader excludes packed dispatch and preserves ordered
 * same-view accesses for narrow, single-output descriptors.
 * Bit 19 permits the same overlap for conditional scalar-only loops.
 * Zero records keeps the direct ascending i < bound test (fractional
 * Number bounds allowed). Otherwise emitRanges checks each affine range
 * and rejects unsafe cross-iteration write dependencies.
 *
 * All receivers require fixed attached nonshared storage and the intrinsic
 * length accessor. Primitive arguments rule out conversion hooks.
 *
 * Nothing here calls user code or allocates on the collected heap.
 */
export function emitTypedLoopGuard(b: RuntimeBuilder): void {
    b.fn("rt.typedLoopGuard", 152 + 12 * 48, (a) => {
        const fail = a.unique("fail"),
            done = a.unique("done"),
            receivers = a.unique("receivers"),
            receiversDone = a.unique("receiversDone"),
            numberBound = a.unique("numberBound"),
            haveBound = a.unique("haveBound"),
            lengths = a.unique("lengths"),
            primitives = a.unique("primitives"),
            passed = a.unique("passed");
        // 40 result, 48 end of the arguments, 56 arguments, 64 header (later
        // direct bound), 72 cursor, 80 end of the receivers, 88 the key "length",
        // 104 the scratch result of rt.namedGetFast.
        a.store(slot(40), "rcx");
        a.shl("rdx", 4);
        a.add("rdx", "r8");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.mov("rax", 4);
        a.store(slot(88), "rax");
        a.lea("rax", { rip: "rt.str.length" });
        a.store(slot(96), "rax");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(64), "rax");
        a.and("rax", 240);
        a.add("rax", "r8");
        a.add("rax", 48);
        a.store(slot(80), "rax");
        // Integral start, including -0. Extended ranges can have negative counters.
        a.load("rax", { base: "r8", disp: 16 });
        a.cmp("rax", 3);
        a.jcc("ne", fail);
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("rax", "xmm0");
        a.cvtsi2sd("xmm1", "rax");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("ne", fail);
        a.jcc("p", fail);
        a.store(slot(120), "rax");
        // The receivers.
        a.lea("rax", { base: "r8", disp: 48 });
        a.store(slot(72), "rax");
        a.label(receivers);
        a.load("rdx", slot(72));
        a.cmpMemory("rdx", slot(80));
        a.jcc("ae", receiversDone);
        a.load("rax", { base: "rdx" });
        a.cmp("rax", 5);
        a.jcc("ne", fail);
        a.load("r10", { base: "rdx", disp: 8 });
        a.load("rax", { base: "r10", disp: O.kind });
        a.cmp("rax", TypedArrayKind);
        a.jcc("ne", fail);
        a.load("rax", { base: "r10", disp: TypedArrayLayout.elementType });
        a.cmp("rax", 1);
        a.jcc("b", fail);
        // A proven load feeds Number arithmetic in the clone. Exclude
        // BigInt64 and BigUint64 even when the index is in bounds.
        const numericView = a.unique("numericView");
        a.cmp("rax", 9);
        a.jcc("be", numericView);
        a.cmp("rax", float16ElementType);
        a.jcc("ne", fail);
        a.label(numericView);
        a.load("rax", { base: "r10", disp: TypedArrayLayout.fixedByteLength });
        a.test("rax", "rax");
        a.jcc("s", fail);
        a.load("r11", { base: "r10", disp: TypedArrayLayout.buffer });
        a.load("rax", { base: "r11", disp: O.kind });
        a.cmp("rax", ArrayBufferKind);
        a.jcc("ne", fail);
        a.load("rax", { base: "r11", disp: ArrayBufferLayout.maxByteLength });
        a.test("rax", "rax");
        a.jcc("ns", fail);
        a.load("rax", { base: "r11", disp: ArrayBufferLayout.detached });
        a.test("rax", "rax");
        a.jcc("ne", fail);
        // `length` is not answered as a data property, and the accessor found
        // is the intrinsic getter.
        a.lea("rcx", slot(104));
        a.lea("r8", slot(88));
        a.call("rt.namedGetFast");
        a.test("rax", "rax");
        a.jcc("ne", fail);
        a.load("rax", { rip: "rt.namedGetNode" });
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.load("r11", { base: "rax", disp: P.attributes });
        a.and("r11", A.accessor);
        a.jcc("e", fail);
        a.load("r11", { base: "rax", disp: P.getter });
        a.cmp("r11", 5);
        a.jcc("ne", fail);
        a.load("r11", { base: "rax", disp: P.getter + 8 });
        a.lea("r10", { rip: typedArrayLengthGetter });
        a.cmp("r11", "r10");
        a.jcc("ne", fail);
        a.load("rdx", slot(72));
        a.add("rdx", 16);
        a.store(slot(72), "rdx");
        a.jmp(receivers);
        a.label(receiversDone);
        // The bound, as a double in slot 64.
        a.load("r8", slot(56));
        a.load("rax", slot(64));
        a.and("rax", 1);
        a.jcc("e", numberBound);
        a.load("r10", { base: "r8", disp: 56 });
        a.load("rax", { base: "r10", disp: TypedArrayLayout.length });
        a.cvtsi2sd("xmm0", "rax");
        a.jmp(haveBound);
        a.label(numberBound);
        a.load("rax", { base: "r8", disp: 32 });
        a.cmp("rax", 3);
        a.jcc("ne", fail);
        a.movsd("xmm0", { base: "r8", disp: 40 });
        a.label(haveBound);
        const direct = a.unique("direct");
        a.load("rax", slot(64));
        a.shr("rax", 8);
        a.test("rax", "rax");
        a.jcc("e", direct);
        emitRanges(a, fail, primitives);
        a.label(direct);
        a.load("rax", slot(120));
        a.test("rax", "rax");
        a.jcc("s", fail);
        a.storesd(slot(64), "xmm0");
        // bound <= length of every receiver.
        a.lea("rdx", { base: "r8", disp: 48 });
        a.label(lengths);
        a.cmpMemory("rdx", slot(80));
        a.jcc("ae", primitives);
        a.load("r10", { base: "rdx", disp: 8 });
        a.load("rax", { base: "r10", disp: TypedArrayLayout.length });
        a.cvtsi2sd("xmm1", "rax");
        a.movsd("xmm0", slot(64));
        a.ucomisd("xmm0", "xmm1");
        a.jcc("p", fail);
        a.jcc("a", fail);
        a.add("rdx", 16);
        a.jmp(lengths);
        // The primitives: no object.
        a.label(primitives);
        a.cmpMemory("rdx", slot(48));
        a.jcc("ae", passed);
        a.load("rax", { base: "rdx" });
        a.cmp("rax", 5);
        a.jcc("e", fail);
        a.add("rdx", 16);
        a.jmp(primitives);
        a.label(passed);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(fail);
        a.mov("rax", 0);
        a.label(done);
        a.load("rcx", slot(40));
        a.store({ base: "rcx", disp: 8 }, "rax");
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
    });
}

/** XMM0 = bound, RAX = descriptor count. Only compiler-created constants
 * are trusted. Dynamic inputs must be integral and within ±2^34, so the
 * adjusted counter is within ±2^35 (see loop-analysis.ts). All affine
 * intermediates fit exact Number integers and all byte arithmetic fits
 * signed 64 bits, including the one-past end. */
function emitRanges(a: Assembler, fail: string, primitives: string) {
    const first = slot(120),
        last = slot(128),
        remaining = slot(136),
        records = slot(152);
    const bounded = () => {
        a.mov("r11", 2 ** 34);
        a.cmp("rax", "r11");
        a.jcc("g", fail);
        a.neg("r11");
        a.cmp("rax", "r11");
        a.jcc("l", fail);
    };
    const integral = () => {
        a.cvttsd2si("rax", "xmm0");
        a.cvtsi2sd("xmm1", "rax");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("p", fail);
        a.jcc("ne", fail);
        bounded();
    };
    // R8 points to a group of Values. Only read numeric compiler constants here.
    const literal = (i: number, reg: "rax" | "r10" | "r11") => {
        a.movsd("xmm0", { base: "r8", disp: i * 16 + 8 });
        a.cvttsd2si(reg, "xmm0");
    };
    a.and("rax", 255);
    a.cmp("rax", 12);
    a.jcc("a", fail);
    a.store(remaining, "rax");
    integral();
    a.load("r8", slot(80));
    const fixedOffset = a.unique("fixedOffset"),
        adjusted = a.unique("adjustedBound");
    a.load("r10", slot(64));
    a.and("r10", 262144);
    a.jcc("e", fixedOffset);
    // Dynamic subtrahend. Both operands are integral Numbers within
    // ±2^34, so signed subtraction is exact and fits the range proof.
    a.mov("rcx", "rax");
    a.load("r10", { base: "r8", disp: 16 });
    a.cmp("r10", 3);
    a.jcc("ne", fail);
    a.movsd("xmm0", { base: "r8", disp: 24 });
    integral();
    a.sub("rcx", "rax");
    a.mov("rax", "rcx");
    a.jmp(adjusted);
    a.label(fixedOffset);
    literal(1, "r10");
    a.add("rax", "r10");
    a.label(adjusted);
    a.mov("rcx", "rax");
    a.load("rax", first);
    bounded();
    // Parent shifts are exact on positive int32 indices. The inclusive
    // descending envelope checks zero as well as the starting leaf.
    const affine = a.unique("affine");
    a.load("r11", slot(64));
    a.and("r11", 8);
    a.jcc("e", affine);
    a.cmp("rax", 0x7fffffff);
    a.jcc("a", fail);
    a.label(affine);
    // Turn strict comparisons into inclusive ones, then round the
    // distance down to a multiple of the actual stride, in either direction.
    const aligned = a.unique("aligned");
    a.load("r10", slot(64));
    a.and("r10", 4);
    a.shr("r10", 2);
    a.sub("r10", 1); // strict: -1, inclusive: 0
    // R11 is the reverse direction (-1 ascending, +1 descending).
    // Both validated endpoints are within ±2^35, so the signed
    // difference, sign changes and strict adjustment all fit int64.
    a.load("r11", slot(64));
    a.and("r11", 2);
    a.sub("r11", 1);
    a.sub("rax", "rcx");
    a.imul("rax", "r11");
    a.add("rax", "r10");
    a.jcc("s", fail); // empty: let the original header handle it
    literal(0, "r10");
    a.cmp("r10", 1);
    a.jcc("e", aligned);
    a.mov("rdx", 0);
    a.div("r10");
    a.imul("rax", "r10");
    a.label(aligned);
    a.imul("rax", "r11");
    a.load("rcx", first);
    a.sub("rcx", "rax");
    a.store(last, "rcx");
    a.add("r8", 32);
    a.lea("r9", records);
    const access = a.unique("access"),
        ordered = a.unique("ordered"),
        width = a.unique("width");
    a.label(access);
    // (validated receiver, slope, offset, invariant, factor, writes)
    a.load("rax", { base: "r8", disp: 48 });
    a.cmp("rax", 3);
    a.jcc("ne", fail);
    a.movsd("xmm0", { base: "r8", disp: 56 });
    integral();
    literal(4, "r11");
    a.imul("rax", "r11");
    literal(2, "r11");
    a.add("rax", "r11");
    literal(1, "r11");
    const simple = a.unique("simple"),
        fixed = a.unique("fixed");
    a.load("rcx", slot(64));
    a.and("rcx", 65536);
    a.jcc("e", simple);
    a.mov("rdx", "rax");
    for (const index of [6, 8]) {
        a.load("rax", { base: "r8", disp: index * 16 });
        a.cmp("rax", 3);
        a.jcc("ne", fail);
        a.movsd("xmm0", { base: "r8", disp: index * 16 + 8 });
        integral();
        if (index === 6) {
            const sum = a.unique("invariantSum"),
                biased = a.unique("invariantBiased");
            literal(7, "r11");
            a.cmp("r11", 2);
            a.jcc("ne", sum);
            // Remove the literal offset before multiplying. Bound the
            // actual product to the interval assumed by transferIndex.
            literal(2, "r11");
            a.sub("rdx", "r11");
            a.imul("rax", "rdx");
            a.jcc("o", fail);
            a.mov("r11", 2 ** 52);
            a.cmp("rax", "r11");
            a.jcc("g", fail);
            a.neg("r11");
            a.cmp("rax", "r11");
            a.jcc("l", fail);
            literal(2, "r11");
            a.mov("rdx", "rax");
            a.add("rdx", "r11");
            a.jmp(biased);
            a.label(sum);
            a.imul("rax", "r11");
            a.add("rdx", "rax");
            a.label(biased);
        }
    }
    literal(1, "r11");
    // Zero in the descriptor's constant slope is reserved for a
    // broadcast. Use an explicit marker to distinguish a dynamic stride.
    a.cmp("r11", 0x7fffffff);
    a.jcc("ne", fixed);
    a.cmp("rax", 1);
    a.jcc("l", fail);
    a.cmp("rax", 2 ** 17);
    a.jcc("g", fail);
    a.mov("r11", "rax");
    a.label(fixed);
    a.mov("rax", "rdx");
    a.label(simple);
    a.store({ base: "r9", disp: 24 }, "r11");
    a.load("rcx", first);
    a.load("rdx", last);
    for (const r of ["rcx", "rdx"] as const) {
        a.imul(r, "r11");
        a.add(r, "rax");
    }
    a.cmp("rcx", "rdx");
    a.jcc("le", ordered);
    a.mov("rax", "rcx");
    a.mov("rcx", "rdx");
    a.mov("rdx", "rax");
    a.label(ordered);
    a.test("rcx", "rcx");
    a.jcc("s", fail);
    a.load("r10", { base: "r8", disp: 8 });
    a.cmpMemory("rdx", { base: "r10", disp: TypedArrayLayout.length });
    a.jcc("ae", fail);
    a.add("rdx", 1);
    a.load("rax", { base: "r10", disp: TypedArrayLayout.elementType });
    a.store({ base: "r9", disp: 32 }, "rax");
    for (const [limit, size] of [
        [4, 1],
        [6, 2],
        [9, 4],
        [float16ElementType, 8],
    ] as const) {
        a.mov("r11", size);
        a.cmp("rax", limit);
        a.jcc("b", width);
    }
    a.mov("r11", 2);
    a.label(width);
    a.load("rax", { base: "r10", disp: TypedArrayLayout.byteOffset });
    a.test("rax", "rax");
    a.jcc("s", fail);
    for (const r of ["rcx", "rdx"] as const) {
        a.imul(r, "r11");
        a.add(r, "rax");
        a.jcc("s", fail);
    }
    a.load("r10", { base: "r10", disp: TypedArrayLayout.buffer });
    a.cmpMemory("rdx", { base: "r10", disp: ArrayBufferLayout.byteLength });
    a.jcc("a", fail);
    a.store({ base: "r9" }, "r10");
    a.store({ base: "r9", disp: 8 }, "rcx");
    a.store({ base: "r9", disp: 16 }, "rdx");
    literal(5, "rax");
    a.store({ base: "r9", disp: 40 }, "rax");
    // Compare against earlier [lo,hi) spans on this backing store.
    // Read/read is harmless. Equal type, slope and low byte imply the
    // same element at every tested counter value (also for reverse walks).
    const pair = a.unique("pair"),
        next = a.unique("next"),
        advance = a.unique("advance");
    a.lea("r11", records);
    a.label(pair);
    a.cmp("r11", "r9");
    a.jcc("ae", advance);
    a.cmpMemory("r10", { base: "r11" });
    a.jcc("ne", next);
    a.cmpMemory("rdx", { base: "r11", disp: 8 });
    a.jcc("be", next);
    a.cmpMemory("rcx", { base: "r11", disp: 16 });
    a.jcc("ae", next);
    // The compiler emits 0 or 1 for each write flag. Only two reads
    // sum to zero. Keep the backing store in R10 for the next pair.
    a.load("rax", { base: "r11", disp: 40 });
    a.addMemory("rax", { base: "r9", disp: 40 });
    a.jcc("e", next);
    // Bit 17 forbids even exact overlap across distinct descriptors for multi-output tiles.
    // Parent and child share an envelope, not necessarily an address.
    // Different receivers with an overlapping write must fall back.
    a.load("rax", slot(64));
    a.and("rax", 131072 + 8);
    a.jcc("ne", fail);
    // Bit 18 selects a subtraction preheader. Bit 19 marks the IR accesses
    // as scalar-only. In both cases the packed planner skips this loop.
    // An ordered recurrence may read and write the same view at different
    // indices. Keep the normal alias proof for distinct views. The narrow
    // argument records occupy 96 bytes per 48-byte scratch record.
    const compareSpans = a.unique("compareSpans");
    a.load("rax", slot(64));
    a.and("rax", 65536);
    a.jcc("ne", compareSpans);
    a.load("rax", slot(64));
    a.and("rax", 262144 + 524288);
    a.jcc("e", compareSpans);
    a.mov("rax", "r11");
    a.sub("rax", "r9");
    a.add("rax", "rax");
    a.add("rax", "r8");
    a.load("rax", { base: "rax", disp: 8 });
    a.cmpMemory("rax", { base: "r8", disp: 8 });
    a.jcc("e", next);
    a.label(compareSpans);
    for (const disp of [8, 24, 32]) {
        a.load("rax", { base: "r11", disp });
        a.cmpMemory("rax", { base: "r9", disp });
        a.jcc("ne", fail);
    }
    a.label(next);
    a.add("r11", 48);
    a.jmp(pair);
    a.label(advance);
    a.add("r9", 48);
    a.add("r8", 96);
    const narrow = a.unique("narrow");
    a.load("rax", slot(64));
    a.and("rax", 65536);
    a.jcc("e", narrow);
    a.add("r8", 48);
    a.label(narrow);
    a.load("rax", remaining);
    a.sub("rax", 1);
    a.store(remaining, "rax");
    a.test("rax", "rax");
    a.jcc("ne", access);
    a.mov("rdx", "r8");
    a.jmp(primitives);
}
