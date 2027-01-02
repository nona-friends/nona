import { RuntimeBuilder, slot, jsonPlanOptions } from "./abi.js";
import { ShapeLayout as S } from "./shapes.js";

// Relative to the stringify state (replacer, gap, indent, 56-byte builder).
// Entries are never evicted: invocation lifetime pins every recursive reader.
export const jsonPlanState = {
    head: 104,
    bytes: 112,
    count: 120,
    mode: 128,
    seenNext: 136,
    seen: 144,
} as const;
export const jsonPlanBudget = 65536;
export const jsonPlanLimit = 4;
export const jsonPlanPropertyLimit = 64;
export const JsonKeyPlan = {
    next: 0,
    shape: 8,
    count: 16,
    bytes: 24,
    members: 32,
} as const;
export const JsonKeyMember = {
    key: 0,
    slot: 8,
    length: 16,
    fragment: 24,
    size: 32,
} as const;

export function emitJsonKeyPlans(b: RuntimeBuilder): void {
    const { admission, controlBytes } = jsonPlanOptions();
    const C = jsonPlanState,
        P = JsonKeyPlan,
        M = JsonKeyMember;
    // RCX state, RDX eligible shape -> RAX immutable plan or zero. Native-only:
    // no callbacks, managed allocation or safepoints. Shape keys are marked by
    // rt.shapeList, including keys referenced only by an otherwise dead shape.
    b.fn("rt.jsonKeyPlan", 1144, (a) => {
        if (admission === "disabled") {
            if (b.memoryDiagnostics) a.call("rt.memdiag.jsonPlanMisses.inc");
            a.mov("rax", 0);
            return;
        }
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const search = a.unique("search"),
            miss = a.unique("miss"),
            no = a.unique("no"),
            done = a.unique("done"),
            measure = a.unique("measure"),
            measured = a.unique("measured"),
            write = a.unique("write"),
            written = a.unique("written");
        a.load("rax", { base: "rcx", disp: C.head });
        a.label(search);
        a.test("rax", "rax");
        a.jcc("e", miss);
        a.load("r10", { base: "rax", disp: P.shape });
        a.cmp("r10", "rdx");
        const next = a.unique("next");
        a.jcc("ne", next);
        if (b.memoryDiagnostics) {
            a.load("r10", { rip: "rt.memdiag.jsonPlanHits" });
            a.add("r10", 1);
            a.store({ rip: "rt.memdiag.jsonPlanHits" }, "r10");
        }
        a.jmp(done);
        a.label(next);
        a.load("rax", { base: "rax", disp: P.next });
        a.jmp(search);
        a.label(miss);
        if (b.memoryDiagnostics) a.call("rt.memdiag.jsonPlanMisses.inc");
        a.load("rax", { base: "rcx", disp: C.count });
        a.cmp("rax", jsonPlanLimit);
        a.jcc("ae", no);
        a.load("rax", { base: "rdx", disp: S.count });
        a.cmp("rax", jsonPlanPropertyLimit);
        a.jcc("a", no);
        if (admission === "reuse") {
            const observed = a.unique("observed"),
                scan = a.unique("seen");
            a.mov("r10", 0);
            a.lea("r11", { base: "rcx", disp: C.seen });
            a.label(scan);
            a.load("r8", { base: "r11" });
            a.cmp("r8", "rdx");
            a.jcc("e", observed);
            a.add("r11", 8);
            a.add("r10", 1);
            a.cmp("r10", 8);
            a.jcc("b", scan);
            a.load("r10", { base: "rcx", disp: C.seenNext });
            a.mov("r11", "r10");
            a.shl("r11", 3);
            a.add("r11", "rcx");
            a.store({ base: "r11", disp: C.seen }, "rdx");
            a.add("r10", 1);
            a.and("r10", 7);
            a.store({ base: "rcx", disp: C.seenNext }, "r10");
            a.jmp(no);
            a.label(observed);
        }
        a.store(slot(56), "rax");
        a.shl("rax", 5);
        a.add("rax", P.members);
        a.store(slot(64), "rax"); // allocation size
        a.load("rax", { base: "rcx", disp: C.mode });
        a.store(slot(96), "rax");
        a.store(slot(72), "rdx"); // walking shape
        if (b.memoryDiagnostics) a.call("rt.memdiag.jsonPlanShapeWalks.inc");
        a.label(measure);
        a.load("r10", slot(72));
        a.load("rax", { base: "r10", disp: S.parent });
        a.test("rax", "rax");
        a.jcc("e", measured);
        a.store(slot(72), "rax");
        a.load("rax", { base: "r10", disp: S.count });
        a.sub("rax", 1);
        a.shl("rax", 4);
        a.lea("r11", slot(112)); // temporary {key, fragment length}[64]
        a.add("r11", "rax");
        a.store(slot(80), "r11");
        a.load("rcx", { base: "r10", disp: S.key });
        a.store({ base: "r11" }, "rcx");
        // Each code unit requires at least one output unit. Reject long keys
        // before scanning them; all subsequent arithmetic is bounded by 64 KiB.
        a.load("rax", { base: "rcx" });
        a.cmp("rax", jsonPlanBudget);
        a.jcc("a", no);
        a.load("rdx", slot(96));
        a.call("rt.jsonQuotedLength");
        a.add("rax", 1); // colon
        a.load("r11", slot(80));
        a.store({ base: "r11", disp: 8 }, "rax");
        a.load("r10", slot(96));
        a.test("r10", "r10");
        const bytes = a.unique("bytes");
        a.jcc("ne", bytes);
        a.shl("rax", 1);
        a.label(bytes);
        a.add("rax", 7);
        a.and("rax", -8);
        a.load("r10", slot(64));
        a.add("rax", "r10");
        a.store(slot(64), "rax");
        a.load("rcx", slot(40));
        a.load("r10", { base: "rcx", disp: C.bytes });
        a.add("rax", "r10");
        a.cmp("rax", jsonPlanBudget);
        a.jcc("a", no);
        a.jmp(measure);
        a.label(measured);
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: C.bytes });
        a.load("r8", slot(64));
        a.add("rax", "r8");
        a.cmp("rax", jsonPlanBudget);
        a.jcc("a", no);
        a.load("r8", slot(64));
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapAlloc");
        a.test("rax", "rax");
        a.jcc("e", no); // optional optimization, allocation failure falls back
        a.store(slot(88), "rax");
        a.load("rcx", slot(40));
        a.load("r10", { base: "rcx", disp: C.head });
        a.store({ base: "rax", disp: P.next }, "r10");
        a.store({ base: "rcx", disp: C.head }, "rax");
        a.load("r10", slot(48));
        a.store({ base: "rax", disp: P.shape }, "r10");
        a.load("r10", slot(56));
        a.store({ base: "rax", disp: P.count }, "r10");
        a.shl("r10", 5);
        a.add("r10", P.members);
        a.add("r10", "rax");
        a.store(slot(72), "r10"); // next fragment
        a.load("r10", slot(64));
        a.store({ base: "rax", disp: P.bytes }, "r10");
        a.load("r11", { base: "rcx", disp: C.bytes });
        a.add("r11", "r10");
        a.store({ base: "rcx", disp: C.bytes }, "r11");
        a.load("r10", { base: "rcx", disp: C.count });
        a.add("r10", 1);
        a.store({ base: "rcx", disp: C.count }, "r10");
        if (b.memoryDiagnostics) {
            a.load("r10", { rip: "rt.memdiag.jsonPlanBuilds" });
            a.add("r10", 1);
            a.store({ rip: "rt.memdiag.jsonPlanBuilds" }, "r10");
            a.load("r10", { rip: "rt.memdiag.jsonPlanCurrent" });
            a.load("r11", slot(64));
            a.add("r10", "r11");
            a.store({ rip: "rt.memdiag.jsonPlanCurrent" }, "r10");
            a.load("r11", { rip: "rt.memdiag.jsonPlanPeak" });
            a.cmp("r10", "r11");
            const peak = a.unique("peak");
            a.jcc("be", peak);
            a.store({ rip: "rt.memdiag.jsonPlanPeak" }, "r10");
            a.label(peak);
            a.load("r10", slot(64));
            a.call("rt.memdiag.jsonPlanRetain");
        }
        a.mov("rax", 0);
        a.store(slot(104), "rax"); // member index
        a.label(write);
        a.load("rax", slot(104));
        a.load("r10", slot(56));
        a.cmp("rax", "r10");
        a.jcc("ae", written);
        a.mov("r10", "rax");
        a.shl("r10", 5);
        a.load("r11", slot(88));
        a.add("r11", P.members);
        a.add("r11", "r10");
        a.store({ base: "r11", disp: M.slot }, "rax");
        a.shl("rax", 4);
        a.lea("r10", slot(112));
        a.add("r10", "rax");
        a.load("rdx", { base: "r10" });
        a.store({ base: "r11", disp: M.key }, "rdx");
        a.load("rax", { base: "r10", disp: 8 });
        a.store({ base: "r11", disp: M.length }, "rax");
        a.load("rcx", slot(72));
        a.store({ base: "r11", disp: M.fragment }, "rcx");
        a.load("r8", slot(96));
        if (b.memoryDiagnostics) a.call("rt.memdiag.jsonPlanKeyQuotes.inc");
        a.call("rt.jsonWriteKeyFragment");
        a.add("rax", 7);
        a.and("rax", -8);
        a.store(slot(72), "rax");
        a.load("rax", slot(104));
        a.add("rax", 1);
        a.store(slot(104), "rax");
        a.jmp(write);
        a.label(written);
        a.load("rax", slot(88));
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    // RCX invocation state. The exception cleanup entry owns this whole state,
    // so nested caught exceptions dispose only their own invocation's entries.
    b.fn("rt.jsonStringifyDispose", 56, (a) => {
        a.store(slot(40), "rcx");
        a.add("rcx", 48);
        a.call("rt.jsonBuilderDispose");
        a.load("rcx", slot(40));
        a.load("r8", { base: "rcx", disp: C.head });
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.label(loop);
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("rax", { base: "r8", disp: P.next });
        a.store(slot(48), "rax");
        if (b.memoryDiagnostics) {
            a.load("rax", { base: "r8", disp: P.bytes });
            a.load("r10", { rip: "rt.memdiag.jsonPlanCurrent" });
            a.sub("r10", "rax");
            a.store({ rip: "rt.memdiag.jsonPlanCurrent" }, "r10");
            a.mov("r10", "rax");
            a.call("rt.memdiag.jsonPlanRelease");
        }
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.load("r8", slot(48));
        a.jmp(loop);
        a.label(done);
        a.load("rcx", slot(40));
        a.mov("rax", 0);
        for (const offset of [C.head, C.bytes, C.count])
            a.store({ base: "rcx", disp: offset }, "rax");
        if (b.memoryDiagnostics) {
            a.mov("r10", controlBytes);
            a.call("rt.memdiag.jsonPlanRelease");
        }
    });
}
