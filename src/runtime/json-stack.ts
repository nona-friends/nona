import { failIf, RuntimeBuilder, slot } from "./abi.js";
import { RootLayout as R } from "./heap-layout.js";
import { ObjectFlags, ObjectLayout as O } from "./object-layout.js";
import { maxShapeProperties, ShapeLayout } from "./shapes.js";
import type { Assembler } from "../backend/machine/context.js";

// The invocation's cleanup record is [next, null, builder, stack...].
// Blocks never move: a suspended callback can keep both a holder address
// and a GC root-chain boundary inside a frame. Reuse blocks on sibling visits.
export const jsonStackOffset = 24;
const block = { next: 0, end: 8, data: 16 };
const overflowBytes = 16384;
export const JsonStack = { top: 0, inline: 8, size: 8 + block.data + 512 };
const S = JsonStack;

export function initJsonStack(a: Assembler, offset: number): void {
    a.mov("rax", 0);
    a.store(slot(offset + S.top), "rax");
    a.store(slot(offset + S.inline + block.next), "rax");
    a.lea("rax", slot(offset + S.size));
    a.store(slot(offset + S.inline + block.end), "rax");
}

// Each active frame starts with one precise root range for the container.
// The shape chain is immutable and rt.shapeList traces all snapshot keys.
// shape == 0 selects the array loop. next is advanced before visiting a
// child, so the parent resumes at the next member even after generic calls.
export const JsonFrame = {
    container: R.size,
    object: R.size + 8,
    parent: 40,
    block: 48,
    cursor: 56,
    shape: 64,
    count: 72,
    next: 80,
    emitted: 88,
    mark: 96,
    clearMask: 104,
    keys: 112,
} as const;
const F = JsonFrame;

// A callback can stringify a container that is still active in its caller.
// Only on a mark collision, search this invocation's generic cleanup records
// and then its iterative frames. Borrow an outer mark without clearing it.
// RDX container -> RAX mask to apply on either normal or exceptional exit.
export function jsonCycleMask(a: Assembler): void {
    const ready = a.unique("maskReady");
    a.load("r10", { base: "rdx", disp: O.flags });
    a.mov("rax", ~ObjectFlags.stringifying);
    a.and("r10", ObjectFlags.stringifying);
    a.jcc("e", ready);
    a.call("rt.jsonCheckAncestor");
    a.label(ready);
}

export function emitJsonStack(b: RuntimeBuilder): void {
    b.fn("rt.jsonCheckAncestor", 40, (a) => {
        const generic = a.unique("generic"),
            next = a.unique("next"),
            owner = a.unique("owner"),
            frame = a.unique("frame"),
            borrowed = a.unique("borrowed");
        a.load("r10", { rip: "rt.cleanupHead" });
        a.label(generic);
        a.load("rax", { base: "r10", disp: 8 });
        a.test("rax", "rax");
        a.jcc("e", owner);
        // Join has its own guard and cleanup mask. Only JSON records are ancestors.
        a.load("rax", { base: "r10", disp: 16 });
        a.cmp("rax", ~ObjectFlags.joining);
        a.jcc("e", next);
        a.load("rax", { base: "r10", disp: 8 });
        a.cmp("rax", "rdx");
        failIf(a, "e", "rt.throwJsonCircular");
        a.label(next);
        a.load("r10", { base: "r10" });
        a.jmp(generic);
        a.label(owner);
        a.load("r10", { base: "r10", disp: jsonStackOffset + S.top });
        a.label(frame);
        a.test("r10", "r10");
        a.jcc("e", borrowed);
        a.cmpMemory("rdx", { base: "r10", disp: F.object });
        failIf(a, "e", "rt.throwJsonCircular");
        a.load("r10", { base: "r10", disp: F.parent });
        a.jmp(frame);
        a.label(borrowed);
        a.mov("rax", -1);
    });
    // RCX stack, RDX container payload, R8 shape or zero. No safepoints
    // between claiming the cycle mark and publishing the complete frame.
    b.fn("rt.jsonPush", 88, (a) => {
        const array = a.unique("array"),
            sized = a.unique("sized"),
            first = a.unique("first"),
            reserve = a.unique("reserve"),
            reuse = a.unique("reuse"),
            fits = a.unique("fits"),
            fill = a.unique("fill"),
            publish = a.unique("publish");
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        jsonCycleMask(a);
        a.store(slot(32), "rax");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r8", slot(56));
        a.mov("r9", F.keys);
        a.test("r8", "r8");
        a.jcc("e", array);
        a.load("rax", { base: "r8", disp: ShapeLayout.count });
        // Bound the trailing snapshot before scaling. Every frame must
        // fit in a fresh block, including the block header.
        a.cmp(
            "rax",
            Math.min(
                maxShapeProperties,
                Math.floor((overflowBytes - block.data - F.keys) / 8),
            ),
        );
        failIf(a, "a", "rt.throwRangeError");
        a.mov("r10", "rax");
        a.shl("r10", 3);
        a.add("r9", "r10");
        a.jmp(sized);
        a.label(array);
        a.load("rax", { base: "rdx", disp: O.length });
        a.label(sized);
        a.store(slot(64), "rax");
        a.load("rax", { base: "rcx", disp: S.top });
        a.test("rax", "rax");
        a.jcc("e", first);
        a.load("r10", { base: "rax", disp: F.block });
        a.load("r11", { base: "rax", disp: F.cursor });
        a.jmp(reserve);
        a.label(first);
        a.lea("r10", { base: "rcx", disp: S.inline });
        a.lea("r11", { base: "r10", disp: block.data });
        a.label(reserve);
        a.load("rax", { base: "r10", disp: block.end });
        a.sub("rax", "r11");
        a.cmp("rax", "r9");
        a.jcc("ae", fits);
        a.load("rax", { base: "r10", disp: block.next });
        a.test("rax", "rax");
        a.jcc("ne", reuse);
        a.store(slot(72), "r10");
        a.store(slot(80), "r9");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.mov("r8", overflowBytes);
        a.callImport("HeapAlloc");
        a.test("rax", "rax");
        failIf(a, "e", "rt.throwRangeError");
        if (b.memoryDiagnostics) a.call("rt.memdiag.jsonStackGrow");
        a.load("r10", slot(72));
        a.load("r9", slot(80));
        a.store({ base: "r10", disp: block.next }, "rax");
        a.mov("r10", 0);
        a.store({ base: "rax", disp: block.next }, "r10");
        a.lea("r10", { base: "rax", disp: overflowBytes });
        a.store({ base: "rax", disp: block.end }, "r10");
        a.label(reuse);
        a.mov("r10", "rax");
        a.lea("r11", { base: "rax", disp: block.data });
        a.label(fits);
        a.load("rax", slot(32));
        a.store({ base: "r11", disp: F.clearMask }, "rax");
        a.store({ base: "r11", disp: F.block }, "r10");
        a.add("r9", "r11");
        a.store({ base: "r11", disp: F.cursor }, "r9");
        a.load("rax", slot(64));
        a.store({ base: "r11", disp: F.count }, "rax");
        a.mov("rax", 0);
        for (const disp of [F.next, F.emitted, F.mark])
            a.store({ base: "r11", disp }, "rax");
        a.load("r8", slot(56));
        a.store({ base: "r11", disp: F.shape }, "r8");
        a.test("r8", "r8");
        a.jcc("e", publish);
        // Walk newest to oldest, filling the snapshot backwards from cursor.
        a.label(fill);
        a.load("rax", { base: "r8", disp: ShapeLayout.parent });
        a.test("rax", "rax");
        a.jcc("e", publish);
        a.load("r10", { base: "r8", disp: ShapeLayout.key });
        a.sub("r9", 8);
        a.store({ base: "r9" }, "r10");
        a.mov("r8", "rax");
        a.jmp(fill);
        a.label(publish);
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("rax", { base: "rdx", disp: O.flags });
        a.or("rax", ObjectFlags.stringifying);
        a.store({ base: "rdx", disp: O.flags }, "rax");
        a.load("rax", { base: "rcx", disp: S.top });
        a.store({ base: "r11", disp: F.parent }, "rax");
        a.store({ base: "rcx", disp: S.top }, "r11");
        a.mov("rax", 5);
        a.store({ base: "r11", disp: F.container }, "rax");
        a.store({ base: "r11", disp: F.object }, "rdx");
        a.load("rax", { rip: "rt.gcRoots" });
        a.store({ base: "r11", disp: R.next }, "rax");
        a.lea("rax", { base: "r11", disp: F.container });
        a.store({ base: "r11", disp: R.values }, "rax");
        a.mov("rax", 1);
        a.store({ base: "r11", disp: R.count }, "rax");
        a.store({ rip: "rt.gcRoots" }, "r11");
        if (b.memoryDiagnostics) a.call("rt.memdiag.jsonFramesInc");
    });

    // RCX stack. Normal pops unlink their range. On throw, the selected
    // handler has already restored its root boundary before disposal.
    b.fn("rt.jsonStackDispose", 56, (a) => {
        const clear = a.unique("clear"),
            blocks = a.unique("blocks"),
            release = a.unique("release"),
            done = a.unique("done");
        a.load("r11", { base: "rcx", disp: S.top });
        a.label(clear);
        a.test("r11", "r11");
        a.jcc("e", blocks);
        a.load("r10", { base: "r11", disp: F.object });
        a.load("rax", { base: "r10", disp: O.flags });
        a.load("r8", { base: "r11", disp: F.clearMask });
        a.and("rax", "r8");
        a.store({ base: "r10", disp: O.flags }, "rax");
        a.load("r11", { base: "r11", disp: F.parent });
        a.jmp(clear);
        a.label(blocks);
        a.load("r8", { base: "rcx", disp: S.inline + block.next });
        a.label(release);
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("rax", { base: "r8", disp: block.next });
        a.store(slot(40), "rax");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("r8", slot(40));
        a.jmp(release);
        a.label(done);
    });
}
