import { RuntimeBuilder, slot, failIf } from "./abi.js";
import type { Assembler } from "../backend/machine/context.js";
import { HeapLayout as H, HeapKind } from "./heap-layout.js";
import { ObjectLayout as O } from "./object-layout.js";
import {
    ArrayBufferLayout as AB,
    TypedArrayKind,
    TypedArrayLayout as T,
} from "./array-buffer-layout.js";
import { BuilderLayout as B } from "./string-builder.js";
import { rootedFn } from "./root-scope.js";
import { emitDiagnosticHeapSnapshot } from "./process-memory.js";
import { emitViewCheck } from "./view-bounds.js";
import {
    constructorDiagnosticBytes,
    constructorDiagnosticMode,
    emitConstructorDiagnostics,
} from "./constructor-diagnostics.js";

/** Private binary protocol for bench/json-memory.mjs. All values are uint64 bytes/counts.
 * Subsets (builder, JSON stack, final, strings) must never be added to their owning totals. */
export const memoryDiagnosticFields = [
    "managedAccounted",
    "nativeRequested",
    "mapped",
    "managedAllocations",
    "managedRequestedTotal",
    "nativeAllocations",
    "builderGrowths",
    "builderCopied",
    "builderCurrent",
    "builderOldNewPeak",
    "builderFinalOverlapPeak",
    "finalCopied",
    "accountedPeak",
    "peakManaged",
    "peakNative",
    "peakBuilder",
    "mappedPeak",
    "graphManaged",
    "graphNative",
    "graphStrings",
    "censusScratch",
    "allocatedRequested",
    "allocatedRounded",
    "largeCacheBytes",
    "staleUnsweptRequested",
    "unreachableRequested",
    "unreachableRounded",
    "nativePrefixBytes",
    "peakPrefixBytes",
    "numberSelections",
    "numberSelectionTicks",
    "numberEmissionTicks",
    "numberEmittedBytes",
    "numberTemporaryStrings",
    "numberTemporaryCopied",
    "numberBuilderCopied",
    "numberClockFrequency",
    "jsonFrames",
    "jsonFallbacks",
    "jsonStackGrowths",
    "jsonStackCurrent",
] as const;
// A separate snapshot bank keeps parser counters out of the memory field ABI.
export const jsonParseDiagnosticFields = [
    "keyCacheHits",
    "keyCacheMisses",
    "keyCacheBypasses",
    "sequencePredictions",
    "sequenceMatchedKeys",
    "sequenceMismatches",
    "ordinaryShapeTransitions",
    "reusedShapeTransitions",
    "forcedCollections",
] as const;
const D = "rt.memdiag.";
export const collectAtArrayComma = D + "collectAtArrayComma";

/** Clobbers R10 and flags. Only called from diagnostic emission sites. */
export function countJsonParse(
    a: Assembler,
    field: (typeof jsonParseDiagnosticFields)[number],
) {
    a.load("r10", { rip: D + field });
    a.add("r10", 1);
    a.store({ rip: D + field }, "r10");
}
const saved = ["rax", "rcx", "rdx", "r8", "r9", "r10", "r11"] as const;
// These helpers may be inserted while any volatile integer register is live.
function preserving(
    b: RuntimeBuilder,
    name: string,
    body: (a: Assembler) => void,
) {
    b.fn(D + name, 104, (a) => {
        saved.forEach((r, i) => a.store(slot(40 + i * 8), r));
        body(a);
        saved.forEach((r, i) => a.load(r, slot(40 + i * 8)));
    });
}
const add = (a: Assembler, name: string, reg: "r10" | "r8") => {
    a.load("r11", { rip: D + name });
    a.add("r11", reg);
    a.store({ rip: D + name }, "r11");
};
function maximum(a: Assembler, name: string, reg: "r10" | "r8") {
    const done = a.unique("maximum");
    a.load("r11", { rip: D + name });
    a.cmp(reg, "r11");
    a.jcc("be", done);
    a.store({ rip: D + name }, reg);
    a.label(done);
}

export function emitMemoryDiagnostics(b: RuntimeBuilder): void {
    emitConstructorDiagnostics(b);
    emitDiagnosticHeapSnapshot(b);
    for (const name of [
        ...memoryDiagnosticFields,
        ...jsonParseDiagnosticFields,
        "collectAtArrayComma",
        "census",
        "saved",
        "savedCount",
        "savedLimit",
        "numberStart",
    ])
        b.data(D + name, new Uint8Array(8), ".data");
    // Selection/emission are allocation-free and cannot re-enter JavaScript.
    // Preserve all volatile integer registers; no XMM value is live at these
    // integer-only formatter boundaries. Timings include timer-call overhead.
    b.fn(D + "numberBegin", 104, (a) => {
        saved.forEach((r, i) => a.store(slot(40 + i * 8), r));
        a.lea("rcx", { rip: D + "numberStart" });
        a.callImport("QueryPerformanceCounter");
        saved.forEach((r, i) => a.load(r, slot(40 + i * 8)));
    });
    for (const phase of ["Selection", "Emission"]) {
        b.fn(D + "number" + phase + "End", 120, (a) => {
            saved.forEach((r, i) => a.store(slot(40 + i * 8), r));
            a.lea("rcx", slot(96));
            a.callImport("QueryPerformanceCounter");
            a.load("r10", slot(96));
            a.load("r11", { rip: D + "numberStart" });
            a.sub("r10", "r11");
            add(a, "number" + phase + "Ticks", "r10");
            if (phase === "Selection") {
                a.mov("r10", 1);
                add(a, "numberSelections", "r10");
            }
            a.lea("rcx", { rip: D + "numberClockFrequency" });
            a.callImport("QueryPerformanceFrequency");
            saved.forEach((r, i) => a.load(r, slot(40 + i * 8)));
        });
    }
    preserving(b, "numberEmitted", (a) => {
        a.mov("r10", "r15");
        add(a, "numberEmittedBytes", "r10");
    });
    preserving(b, "numberTemporary", (a) => {
        a.mov("r10", "r13");
        a.shl("r10", 1);
        add(a, "numberTemporaryCopied", "r10");
        a.mov("r10", 1);
        add(a, "numberTemporaryStrings", "r10");
    });
    preserving(b, "numberBuilderCopy", (a) => {
        // R8 = output bytes copied from a managed numeric string.
        add(a, "numberBuilderCopied", "r8");
    });
    preserving(b, "event", (a) => {
        a.load("r10", { rip: "rt.liveBytes" });
        a.store({ rip: D + "managedAccounted" }, "r10");
        a.load("r11", { rip: D + "nativeRequested" });
        a.add("r10", "r11");
        const done = a.unique("peak");
        a.load("r11", { rip: D + "accountedPeak" });
        a.cmp("r10", "r11");
        a.jcc("b", done);
        a.store({ rip: D + "accountedPeak" }, "r10");
        for (const [out, input] of [
            ["peakManaged", "rt.liveBytes"],
            ["peakNative", D + "nativeRequested"],
            ["peakBuilder", D + "builderCurrent"],
            ["peakPrefixBytes", D + "nativePrefixBytes"],
        ]) {
            a.load("r10", { rip: input! });
            a.store({ rip: D + out }, "r10");
        }
        a.label(done);
        a.load("r10", { rip: D + "mapped" });
        maximum(a, "mappedPeak", "r10");
    });
    preserving(b, "allocation", (a) => {
        a.load("r10", { base: "rax", disp: H.bytes });
        add(a, "managedRequestedTotal", "r10");
        a.mov("r10", 1);
        add(a, "managedAllocations", "r10");
        a.call(D + "event");
    });
    // A diagnostic-only 16-byte prefix records requested sizes. It is excluded
    // from nativeRequested; nativeAllocations * 16 is cumulative instrumentation
    // overhead, not current RSS. No production allocation ABI changes.
    b.fn(D + "HeapAlloc", 72, (a) => {
        a.store(slot(40), "r8");
        a.add("r8", 16);
        failIf(a, "b");
        a.callImport("HeapAlloc");
        const done = a.unique("failed");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r10", slot(40));
        a.store({ base: "rax" }, "r10");
        a.mov("r11", 0);
        a.store({ base: "rax", disp: 8 }, "r11");
        a.add("rax", 16);
        add(a, "nativeRequested", "r10");
        a.mov("r10", 1);
        add(a, "nativeAllocations", "r10");
        a.mov("r10", 16);
        add(a, "nativePrefixBytes", "r10");
        a.call(D + "event");
        a.label(done);
    });
    b.fn(D + "HeapFree", 40, (a) => {
        const done = a.unique("null");
        a.test("r8", "r8");
        a.jcc("e", done);
        a.sub("r8", 16);
        a.load("r10", { rip: D + "nativePrefixBytes" });
        a.sub("r10", 16);
        a.store({ rip: D + "nativePrefixBytes" }, "r10");
        a.load("r10", { base: "r8" });
        const ordinary = a.unique("ordinary");
        a.load("r11", { base: "r8", disp: 8 });
        a.test("r11", "r11");
        a.jcc("e", ordinary);
        const builder = a.unique("builder");
        a.cmp("r11", 1);
        a.jcc("e", builder);
        a.load("r11", { rip: D + "jsonStackCurrent" });
        a.sub("r11", "r10");
        a.store({ rip: D + "jsonStackCurrent" }, "r11");
        a.jmp(ordinary);
        a.label(builder);
        a.load("r11", { rip: D + "builderCurrent" });
        a.sub("r11", "r10");
        a.store({ rip: D + "builderCurrent" }, "r11");
        a.label(ordinary);
        a.load("r11", { rip: D + "nativeRequested" });
        a.sub("r11", "r10");
        a.store({ rip: D + "nativeRequested" }, "r11");
        a.label(done);
        a.callImport("HeapFree");
    });
    // Prefix tag 2 distinguishes overflow blocks from builder allocations
    // (tag 1). Only HeapFree decrements the live byte count.
    preserving(b, "jsonStackGrow", (a) => {
        a.mov("r10", 2);
        a.store({ base: "rax", disp: -8 }, "r10");
        a.mov("r10", 1);
        add(a, "jsonStackGrowths", "r10");
        a.load("r10", { base: "rax", disp: -16 });
        add(a, "jsonStackCurrent", "r10");
    });
    for (const counter of ["jsonFrames", "jsonFallbacks"])
        preserving(b, counter + "Inc", (a) => {
            a.mov("r10", 1);
            add(a, counter, "r10");
        });
    // RAX new allocation, RCX old builder, R8 new capacity in bytes.
    preserving(b, "builderGrow", (a) => {
        a.mov("r10", 1);
        a.store({ base: "rax", disp: -8 }, "r10");
        add(a, "builderGrowths", "r10");
        add(a, "builderCurrent", "r8");
        a.load("r10", { rip: D + "builderCurrent" });
        maximum(a, "builderOldNewPeak", "r10");
        a.load("r10", { base: "rcx", disp: B.length });
        const bytes = a.unique("bytes");
        a.load("r11", { base: "rcx", disp: B.mode });
        a.test("r11", "r11");
        a.jcc("ne", bytes);
        a.shl("r10", 1);
        a.label(bytes);
        add(a, "builderCopied", "r10");
        a.call(D + "event");
    });
    // R8 final managed payload bytes, already included in managedAccounted.
    preserving(b, "builderFinish", (a) => {
        add(a, "finalCopied", "r8");
        a.load("r10", { rip: D + "builderCurrent" });
        a.add("r10", "r8");
        maximum(a, "builderFinalOverlapPeak", "r10");
        a.call(D + "event");
    });
    // The first-mark hook counts constructor survivors during a full collection
    // or saves marks for restoration during a reversible JSON traversal.
    preserving(b, "remember", (a) => {
        const done = a.unique("inactive");
        const ordinary = a.unique("ordinary");
        a.load("r10", { rip: D + "constructorOutput" });
        a.test("r10", "r10");
        a.jcc("e", ordinary);
        a.load("r10", { base: "rax", disp: H.kind });
        a.cmp("r10", HeapKind.object);
        a.jcc("ne", done);
        a.lea("rcx", { base: "rax", disp: H.size });
        a.call(D + "liveInstance");
        a.jmp(done);
        a.label(ordinary);
        a.load("r10", { rip: D + "census" });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("r10", { rip: D + "savedCount" });
        a.cmpMemory("r10", { rip: D + "savedLimit" });
        failIf(a, "ae");
        a.shl("r10", 5);
        a.load("r11", { rip: D + "saved" });
        a.add("r10", "r11");
        a.store({ base: "r10" }, "rax");
        a.load("r11", { base: "rax", disp: H.marked });
        a.store({ base: "r10", disp: 8 }, "r11");
        a.load("r11", { base: "rax", disp: H.greyNext });
        a.store({ base: "r10", disp: 16 }, "r11");
        a.mov("r10", 1);
        add(a, "savedCount", "r10");
        a.load("r10", { base: "rax", disp: H.kind });
        a.cmp("r10", HeapKind.object);
        a.jcc("ne", done);
        // Native side tables are exclusively owned by their managed object.
        // Inline dense elements share that object's cell and are already counted.
        for (const [offset, inline] of [
            [O.elements, true],
            [O.index, false],
        ] as const) {
            const skip = a.unique("noTable");
            a.load("r10", { base: "rax", disp: H.size + offset });
            a.test("r10", "r10");
            a.jcc("e", skip);
            if (inline) {
                a.lea("r11", { base: "rax", disp: H.size + O.size });
                a.cmp("r10", "r11");
                a.jcc("e", skip);
            }
            a.load("r10", { base: "r10", disp: -16 });
            add(a, "graphNative", "r10");
            a.label(skip);
        }
        a.label(done);
    });
    preserving(b, "string", (a) => {
        const done = a.unique("notNewString");
        a.load("r10", { rip: D + "census" });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.call("rt.blockOf");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r10", { base: "rax", disp: H.kind });
        a.cmp("r10", HeapKind.raw);
        a.jcc("ne", done);
        a.load("r10", { base: "rax", disp: H.marked });
        a.cmpMemory("r10", { rip: "rt.gcEpoch" });
        a.jcc("e", done);
        a.load("r10", { base: "rax", disp: H.bytes });
        a.add("r10", H.size + 15);
        a.and("r10", -16);
        add(a, "graphStrings", "r10");
        a.label(done);
    });
    // (Uint32Array output, mode, root). Modes: 0 snapshot; 1 reset phase
    // counters; 2 reversible JSON graph census; 3 full collection (separate pass);
    // 4 parser snapshot; 5 arm a one-shot collection at the next array comma;
    // 6 constructor census with its own output layout and cumulative counters.
    rootedFn(
        b,
        D + "snapshot.code",
        152,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
        ],
        (a) => {
            a.store(slot(40), "r8");
            a.mov("rax", 0);
            a.store({ base: "rcx" }, "rax");
            a.cmp("rdx", 2);
            failIf(a, "b", "rt.throwTypeError");
            a.load("rax", { base: "r8" });
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            a.load("rax", { base: "r8", disp: 16 });
            a.cmp("rax", 3);
            failIf(a, "ne", "rt.throwTypeError");
            a.load("rax", { base: "r8", disp: 8 });
            a.load("r10", { base: "rax", disp: O.kind });
            a.cmp("r10", TypedArrayKind);
            failIf(a, "ne", "rt.throwTypeError");
            emitViewCheck(a, "rax");
            a.test("r11", "r11");
            failIf(a, "ne", "rt.throwTypeError");
            a.load("r10", { base: "rax", disp: T.byteLength });
            a.cmp(
                "r10",
                Math.max(
                    memoryDiagnosticFields.length,
                    jsonParseDiagnosticFields.length,
                ) * 8,
            );
            failIf(a, "b", "rt.throwRangeError");
            a.store(slot(104), "r10");
            a.load("r10", { base: "rax", disp: T.byteOffset });
            a.load("rax", { base: "rax", disp: T.buffer });
            a.load("rax", { base: "rax", disp: AB.bytes });
            a.add("rax", "r10");
            a.store(slot(48), "rax");
            a.movsd("xmm0", { base: "r8", disp: 24 });
            a.cvttsd2si("rax", "xmm0");
            const writeFields = (fields: readonly string[]) => {
                a.load("rcx", slot(48));
                for (const [i, name] of fields.entries()) {
                    a.load("rax", { rip: D + name });
                    a.store({ base: "rcx", disp: i * 8 }, "rax");
                }
            };
            const arm = a.unique("arm"),
                constructor = a.unique("constructor"),
                memory = a.unique("memory"),
                census = a.unique("census"),
                collect = a.unique("collect"),
                output = a.unique("output"),
                finished = a.unique("finished");
            a.cmp("rax", 4);
            a.jcc("ne", arm);
            writeFields(jsonParseDiagnosticFields);
            a.jmp(finished);
            a.label(arm);
            a.cmp("rax", 5);
            a.jcc("ne", constructor);
            a.mov("r10", 1);
            a.store({ rip: collectAtArrayComma }, "r10");
            a.jmp(finished);
            a.label(constructor);
            a.cmp("rax", constructorDiagnosticMode);
            a.jcc("ne", memory);
            a.load("rcx", slot(104));
            a.cmp("rcx", constructorDiagnosticBytes);
            failIf(a, "b", "rt.throwRangeError");
            a.load("rcx", slot(48));
            a.call(D + "constructors");
            a.jmp(finished);
            a.label(memory);
            a.cmp("rax", 2);
            a.jcc("e", census);
            a.cmp("rax", 3);
            a.jcc("e", collect);
            a.cmp("rax", 1);
            a.jcc("ne", output);
            a.mov("r10", 0);
            for (const name of [
                "managedAllocations",
                "managedRequestedTotal",
                "nativeAllocations",
                "builderGrowths",
                "jsonFrames",
                "jsonFallbacks",
                "jsonStackGrowths",
                "builderCopied",
                "builderOldNewPeak",
                "builderFinalOverlapPeak",
                "finalCopied",
                "accountedPeak",
                "mappedPeak",
                "numberSelections",
                "numberSelectionTicks",
                "numberEmissionTicks",
                "numberEmittedBytes",
                "numberTemporaryStrings",
                "numberTemporaryCopied",
                "numberBuilderCopied",
                "numberClockFrequency",
                ...jsonParseDiagnosticFields,
                "collectAtArrayComma",
            ])
                a.store({ rip: D + name }, "r10");
            a.jmp(output);
            a.label(collect);
            a.call(D + "heap");
            a.load("rax", { rip: D + "allocatedRequested" });
            a.store(slot(88), "rax");
            a.load("rax", { rip: D + "allocatedRounded" });
            a.store(slot(96), "rax");
            a.call("rt.collect");
            a.call(D + "heap");
            for (const [offset, before, after] of [
                [88, "allocatedRequested", "unreachableRequested"],
                [96, "allocatedRounded", "unreachableRounded"],
            ] as const) {
                a.load("rax", slot(offset));
                a.load("r10", { rip: D + before });
                a.sub("rax", "r10");
                a.store({ rip: D + after }, "rax");
            }
            a.jmp(output);
            a.label(census);
            a.cmp("rdx", 3);
            failIf(a, "b");
            for (const [i, name] of [
                "rt.gcEpoch",
                "rt.markedBytes",
                "rt.markedBlocks",
                "rt.gcGrey",
            ].entries()) {
                a.load("rax", { rip: name });
                a.store(slot(56 + 8 * i), "rax");
            }
            // Census is only valid outside collection and for ordinary JSON graphs
            // (no ephemerons, finalizers, proxies or accessors).
            a.test("rax", "rax");
            failIf(a, "ne");
            a.load("r8", { rip: "rt.blocks" });
            a.add("r8", 1);
            a.store({ rip: D + "savedLimit" }, "r8");
            a.shl("r8", 5);
            a.store({ rip: D + "censusScratch" }, "r8");
            a.load("rcx", { rip: "rt.heap" });
            a.mov("rdx", 0);
            a.callImport("HeapAlloc");
            a.test("rax", "rax");
            failIf(a, "e");
            a.store({ rip: D + "saved" }, "rax");
            a.mov("r10", 0);
            for (const name of ["savedCount", "graphNative", "graphStrings"])
                a.store({ rip: D + name }, "r10");
            a.load("rcx", slot(40));
            a.add("rcx", 32);
            a.store({ rip: D + "census" }, "rcx");
            a.call("rt.collect");
            a.load("rax", { rip: "rt.markedBytes" });
            a.store({ rip: D + "graphManaged" }, "rax");
            a.load("r8", { rip: D + "saved" });
            a.load("rdx", { rip: D + "savedCount" });
            const restore = a.unique("restore"),
                restored = a.unique("restored");
            a.label(restore);
            a.test("rdx", "rdx");
            a.jcc("e", restored);
            a.load("rax", { base: "r8" });
            for (const [offset, field] of [
                [8, H.marked],
                [16, H.greyNext],
            ]) {
                a.load("r10", { base: "r8", disp: offset });
                a.store({ base: "rax", disp: field }, "r10");
            }
            a.add("r8", 32);
            a.sub("rdx", 1);
            a.jmp(restore);
            a.label(restored);
            for (const [i, name] of [
                "rt.gcEpoch",
                "rt.markedBytes",
                "rt.markedBlocks",
                "rt.gcGrey",
            ].entries()) {
                a.load("rax", slot(56 + 8 * i));
                a.store({ rip: name }, "rax");
            }
            a.mov("r10", 0);
            a.store({ rip: D + "census" }, "r10");
            a.load("rcx", { rip: "rt.heap" });
            a.mov("rdx", 0);
            a.load("r8", { rip: D + "saved" });
            a.callImport("HeapFree");
            a.label(output);
            a.call(D + "event");
            a.call(D + "heap");
            writeFields(memoryDiagnosticFields);
            a.label(finished);
        },
    );
}
