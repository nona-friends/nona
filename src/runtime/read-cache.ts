import type { Assembler } from "../backend/machine/context.js";
import { slot } from "./abi.js";
import { ObjectLayout as O } from "./object-layout.js";
import {
    readCacheEvents,
    diagnosticShapeLimit,
    extensionEntries,
    extensionThreshold,
    type ReadCacheLayout,
} from "./read-cache-layout.js";

const extensionEntriesBytes = 16 * extensionEntries;
const extensionPromotionInterval = 32;

export function beginReadDiagnostics(
    a: Assembler,
    l: ReadCacheLayout,
    enabled: boolean,
): void {
    if (!enabled) return;
    cacheEvent(a, l, true, "reads");
    const same = a.unique("sameObservedEpoch");
    a.load("rax", { rip: "rt.shapeEpoch" });
    // Epoch zero is valid; zero in the diagnostic field means unseen.
    a.add("rax", 1);
    a.load("r11", { base: "r9", disp: l.shapes - 8 });
    a.test("r11", "r11");
    a.jcc("e", same);
    a.cmp("rax", "r11");
    a.jcc("e", same);
    cacheEvent(a, l, true, "epochChanges");
    a.label(same);
    a.store({ base: "r9", disp: l.shapes - 8 }, "rax");
}

export function extensionHit(
    a: Assembler,
    l: ReadCacheLayout,
    diagnostics: boolean,
    inherited: string,
    copy: string,
    miss: string,
): void {
    const promote = a.unique("promoteReadShape"),
        decode = a.unique("decodeReadShape"),
        noOffset = a.unique("readShapeNoOffset");
    probeExtension(a, l, diagnostics, (entry) => {
        a.incrementMemory({ base: "r11", disp: extensionEntriesBytes });
        a.lea("r11", { base: "r11", disp: entry });
        a.jcc("e", promote);
        a.jmp(decode);
    });
    a.jmp(miss);
    a.label(promote);
    // Swap complete entries periodically so a previously displaced hot
    // shape can return to the first inline slot without dropping a shape.
    const first = { base: "r9", disp: l.shape } as const;
    a.loadXmm128("xmm0", { base: "r11" });
    a.loadXmm128("xmm1", first);
    a.storeXmm128(first, "xmm0");
    a.storeXmm128({ base: "r11" }, "xmm1");
    a.load("r11", { base: "r9", disp: l.extension });
    a.mov("rax", -extensionPromotionInterval);
    a.store({ base: "r11", disp: extensionEntriesBytes }, "rax");
    a.lea("r11", first);
    a.label(decode);
    a.load("rax", { base: "r11", disp: 12 }, 32);
    a.test("rax", "rax");
    a.jcc("e", noOffset);
    a.mov("r11", "rax");
    a.jmp(copy + ".inline");
    a.label(noOffset);
    a.loadSigned32("r11", { base: "r11", disp: 8 });
    a.load("rax", { base: "r10", disp: O.shape });
    a.jmp(inherited);
}

export function cacheEvent(
    a: Assembler,
    l: ReadCacheLayout,
    enabled: boolean,
    event: string,
): void {
    if (enabled)
        a.incrementMemory({
            base: "r9",
            disp: l.diagnostic + 8 * readCacheEvents.indexOf(event),
        });
}

export function fixedCacheEviction(
    a: Assembler,
    l: ReadCacheLayout,
    enabled: boolean,
): void {
    if (!enabled || l.adaptive) return;
    const empty = a.unique("emptyShapeTail");
    a.load("r11", { base: "r9", disp: l.shape + 16 * (l.shapeEntries - 1) });
    a.test("r11", "r11");
    a.jcc("e", empty);
    cacheEvent(a, l, true, "evictions");
    a.label(empty);
}

/** RAX shape, R9 site; diagnostic builds only. Clobbers R11. */
export function observeShape(a: Assembler, l: ReadCacheLayout): void {
    const done = a.unique("observed");
    for (let i = 0; i < diagnosticShapeLimit; i++) {
        const occupied = a.unique("occupied");
        a.load("r11", { base: "r9", disp: l.shapes + 8 * i });
        a.cmp("rax", "r11");
        a.jcc("e", done);
        a.test("r11", "r11");
        a.jcc("ne", occupied);
        a.store({ base: "r9", disp: l.shapes + 8 * i }, "rax");
        cacheEvent(a, l, true, "distinct");
        a.jmp(done);
        a.label(occupied);
    }
    cacheEvent(a, l, true, "distinctOverflow");
    a.label(done);
}

/** Tail entries contain only immortal shapes and integer slot/offset metadata. */
export function probeExtension(
    a: Assembler,
    l: ReadCacheLayout,
    diagnostics: boolean,
    found: (entry: number) => void,
): void {
    if (!l.adaptive) return;
    const done = a.unique("noExtension");
    a.load("r11", { base: "r9", disp: l.extension });
    a.cmp("r11", extensionThreshold);
    a.jcc("be", done);
    for (let i = 0; i < extensionEntries; i++) {
        const next = a.unique("extensionEntry");
        a.cmpMemory("rax", { base: "r11", disp: 16 * i });
        a.jcc("ne", next);
        cacheEvent(a, l, diagnostics, `hit${i + 2}`);
        found(16 * i);
        a.label(next);
    }
    a.label(done);
}

/** Called in getPropertyCached after shapeLookup. Preserves slot result in RAX.
 * Frame slots 40..72 already hold the arguments/receiver. HeapAlloc cannot GC.
 */
export function extendReadCache(
    a: Assembler,
    l: ReadCacheLayout,
    diagnostics: boolean,
): void {
    if (!l.adaptive) return;
    const done = a.unique("extensionDone"),
        have = a.unique("haveExtension"),
        allocate = a.unique("allocateExtension");
    a.load("r11", { base: "r9", disp: l.extension });
    a.cmp("r11", extensionThreshold);
    a.jcc("a", have);
    // Count only misses after the second inline slot has been populated.
    a.load("rcx", { base: "r9", disp: l.shape + 16 });
    a.test("rcx", "rcx");
    a.jcc("e", done);
    a.add("r11", 1);
    a.store({ base: "r9", disp: l.extension }, "r11");
    a.cmp("r11", extensionThreshold);
    a.jcc("ae", allocate);
    cacheEvent(a, l, diagnostics, "evictions");
    a.jmp(done);
    a.label(allocate);
    a.store(slot(80), "rax");
    a.load("rcx", { rip: "rt.heap" });
    a.mov("rdx", 8);
    a.mov("r8", extensionEntriesBytes + 8);
    a.callImport("HeapAlloc");
    a.test("rax", "rax");
    const ok = a.unique("extensionAllocated");
    a.jcc("ne", ok);
    a.call("rt.fail");
    a.label(ok);
    a.load("r9", slot(64));
    a.store({ base: "r9", disp: l.extension }, "rax");
    a.mov("r11", "rax");
    a.mov("rcx", -extensionPromotionInterval);
    a.store({ base: "r11", disp: extensionEntriesBytes }, "rcx");
    cacheEvent(a, l, diagnostics, "extensionAllocations");
    a.load("rax", slot(80));
    a.load("r10", slot(72));
    a.load("r8", slot(56));
    a.label(have);
    if (diagnostics) {
        const empty = a.unique("extensionEmpty");
        a.load("rcx", { base: "r11", disp: 16 * (extensionEntries - 1) });
        a.test("rcx", "rcx");
        a.jcc("e", empty);
        cacheEvent(a, l, true, "evictions");
        a.label(empty);
    }
    for (let i = extensionEntries - 1; i > 0; i--)
        for (const field of [0, 8]) {
            a.load("rcx", { base: "r11", disp: 16 * (i - 1) + field });
            a.store({ base: "r11", disp: 16 * i + field }, "rcx");
        }
    for (const field of [0, 8]) {
        a.load("rcx", { base: "r9", disp: l.shape + 16 + field });
        a.store({ base: "r11", disp: field }, "rcx");
    }
    a.label(done);
}
