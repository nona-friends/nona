import { compileToIR } from "../../src/compiler.js";
import { generate } from "../../src/backend/x64/codegen.js";
import { RuntimeBuilder, slot } from "../../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../../src/runtime/function-builtin.js";
import { ObjectLayout as O } from "../../src/runtime/object-layout.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout as B,
    TypedArrayLayout as T,
} from "../../src/runtime/array-buffer-layout.js";
import { linkHost } from "./program.js";
import { runNative } from "./native.js";

/** Test-only synthetic lengths. No backing allocation or element dereference.
 * The actual runtime guard/bounds routines execute; the reference is BigInt JS.
 * Neither routine allocates or calls user code, so stack records need no roots.
 */
export function runTypedBoundsFixture(source: string) {
    const program = generate(compileToIR(source), { gcStress: true });
    const b = new RuntimeBuilder();
    b.bundle = program;
    prependFunctionBuiltin(
        b,
        "test.viewBounds",
        "probeViewBounds",
        4,
        "rt.globalObject",
    );
    const view = 64,
        buffer = view + T.size;
    const frame = Math.ceil((buffer + B.size) / 16) * 16 + 8;
    b.fn("test.viewBounds.code", frame, (a) => {
        a.store(slot(40), "rcx");
        a.lea("rax", slot(buffer));
        a.store(slot(view + T.buffer), "rax");
        for (const [argument, offset] of [
            [0, buffer + B.byteLength],
            [1, view + T.byteOffset],
            [2, view + T.fixedByteLength],
            [3, view + T.elementType],
        ]) {
            a.movsd("xmm0", { base: "r8", disp: 16 * argument! + 8 });
            a.cvttsd2si("rax", "xmm0");
            a.store(slot(offset!), "rax");
        }
        a.mov("rax", ArrayBufferKind);
        a.store(slot(buffer + O.kind), "rax");
        a.mov("rax", 0);
        a.store(slot(buffer + B.detached), "rax");
        a.store(slot(buffer + B.maxByteLength), "rax");
        a.lea("r11", slot(view));
        a.call("rt.typedArrayBounds");
        const outside = a.unique("outside"),
            done = a.unique("done");
        a.test("r11", "r11");
        a.jcc("ne", outside);
        a.load("rax", slot(view + T.length));
        a.jmp(done);
        a.label(outside);
        a.mov("rax", -1);
        a.label(done);
        a.cvtsi2sd("xmm0", "rax");
        a.load("rcx", slot(40));
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
    });
    prependFunctionBuiltin(
        b,
        "test.loopGuard",
        "probeLoopGuard",
        4,
        "rt.globalObject",
    );
    b.fn("test.loopGuard.code", 152, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "r8");
        a.load("r10", { base: "r8", disp: 8 });
        a.store(slot(56), "r10");
        a.load("rax", { base: "r10", disp: T.length });
        a.store(slot(64), "rax");
        a.movsd("xmm0", { base: "r8", disp: 56 });
        a.cvttsd2si("rax", "xmm0");
        a.store({ base: "r10", disp: T.length }, "rax");
        a.mov("rax", 3);
        a.store(slot(80), "rax");
        a.mov("rax", 16);
        a.cvtsi2sd("xmm0", "rax");
        a.storesd(slot(88), "xmm0");
        for (const [argument, dest] of [
            [1, 96],
            [2, 112],
            [0, 128],
        ])
            for (const part of [0, 8]) {
                a.load("rax", { base: "r8", disp: 16 * argument! + part });
                a.store(slot(dest! + part), "rax");
            }
        a.mov("rdx", 4);
        a.lea("r8", slot(80));
        a.call("rt.typedLoopGuard");
        // Restore the real view before any allocation, safepoint or user code.
        a.load("r10", slot(56));
        a.load("rax", slot(64));
        a.store({ base: "r10", disp: T.length }, "rax");
    });
    // Test the actual guard decision independently of the two equivalent
    // loop bodies. Callers supply compiler-shaped records, never user code.
    prependFunctionBuiltin(
        b,
        "test.ranges",
        "probeRanges",
        19,
        "rt.globalObject",
    );
    b.fn("test.ranges.code", 40, (a) => a.call("rt.typedLoopGuard"));
    return runNative(linkHost(program));
}
