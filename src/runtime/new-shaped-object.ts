import { slot, type RuntimeBuilder } from "./abi.js";
import { emitShapedObjectHeader } from "./object-header.js";
import { ObjectLayout as O } from "./object-layout.js";
import { ShapeLayout } from "./shapes.js";

export function emitNewShapedObject(b: RuntimeBuilder): void {
    // RCX result Value*, RDX root shape -> a plain object with that shape and
    // its inline slots, whose prototype is Object.prototype.
    // The cell is not cleared by rt.alloc (rt.allocRaw): every header field
    // and slot is written here, before anything can trigger a collection.
    b.fn("rt.newShapedObject", 56, (a) => {
        const done = a.unique("done");
        if (b.constructorCapacity.policy === "repeated") {
            // Both constructor paths pass zero when private roots run out.
            const shaped = a.unique("shaped");
            a.test("rdx", "rdx");
            a.jcc("ne", shaped);
            a.mov("r8", 0);
            a.call("rt.newObject");
            a.jmp(done);
            a.label(shaped);
        }
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.load("rcx", { base: "rdx", disp: ShapeLayout.capacity });
        a.shl("rcx", 4);
        a.add("rcx", O.size);
        a.call("rt.allocRaw");
        a.load("rdx", slot(48));
        emitShapedObjectHeader(a, "rdx");
        // Every inline slot undefined.
        {
            const loop = a.unique("slots"),
                done = a.unique("slotsDone");
            a.load("rdx", { base: "rdx", disp: ShapeLayout.capacity });
            a.shl("rdx", 4);
            a.lea("r10", { base: "rax", disp: O.size });
            a.add("rdx", "r10");
            a.mov("r11", 0);
            a.label(loop);
            a.cmp("r10", "rdx");
            a.jcc("ae", done);
            a.store({ base: "r10" }, "r11");
            a.store({ base: "r10", disp: 8 }, "r11");
            a.add("r10", 16);
            a.jmp(loop);
            a.label(done);
        }
        a.load("rcx", slot(40));
        a.store({ base: "rcx", disp: 8 }, "rax");
        // Both cached and generic constructor paths allocate here. The
        // diagnostic filters out shared literal roots (including fallbacks).
        if (b.memoryDiagnostics) {
            a.mov("rcx", "rax");
            a.call("rt.memdiag.instance");
            a.load("rcx", slot(40));
        }
        a.mov("rax", 5);
        a.store({ base: "rcx" }, "rax");
        a.label(done);
    });
}
