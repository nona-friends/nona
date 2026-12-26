import { RuntimeBuilder, slot } from "./abi.js";
import { emitNativeFunction } from "./function-builtin.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout as B,
    TypedArrayKind,
    TypedArrayLayout as T,
} from "./array-buffer-layout.js";
import { ObjectLayout as O } from "./object-layout.js";
import {
    emitWorkerPoolCore,
    PoolError,
    poolSymbol,
    workerPoolLimit,
    workerThreadLimit,
} from "./worker-pool.js";

// Only the internal worker-pool module captures this callable. Validate the
// commands and borrowed views before entering the native pool.
const commands = [
    "configure",
    "submit",
    "next",
    "measure",
    "take",
    "change",
    "close",
    "join",
    "state",
    "snapshot",
] as const;

export function workerPoolHelpers(linux: boolean): RuntimeBuilder {
    const b = new RuntimeBuilder();
    emitWorkerPoolCore(b, linux);
    emitNativeFunction(b, poolSymbol("builtin"), "__nonaWorkerPool", 4);
    b.fn(poolSymbol("builtin.code"), 88, (a) => {
        a.store(slot(40), "rcx");
        const invalid = a.unique("invalid"),
            done = a.unique("done"),
            args = a.unique("args");
        a.cmp("rdx", 1);
        a.jcc("b", invalid);
        a.load("rax", { base: "r8" });
        a.cmp("rax", 3);
        a.jcc("ne", invalid);
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rax", "xmm0");
        a.store(slot(48), "rax");
        a.store(slot(56), "rdx");
        a.store(slot(64), "r8");
        a.mov("rcx", 0);
        a.mov("rdx", 0);
        for (const [offset, argRegister] of [
            [16, "rcx"],
            [32, "rdx"],
        ] as const) {
            const next = a.unique("optionalArgument");
            a.load("rax", slot(56));
            a.cmp("rax", offset / 16 + 1);
            a.jcc("b", next);
            a.load("rax", { base: "r8", disp: offset });
            a.cmp("rax", 3);
            a.jcc("ne", invalid);
            a.movsd("xmm0", { base: "r8", disp: offset + 8 });
            a.cvttsd2si(argRegister, "xmm0");
            a.label(next);
        }
        a.load("rax", slot(48));
        a.cmp("rax", commands.length);
        a.jcc("ae", invalid);
        a.cmp("rax", 1); // submit consumes uint8 bytes
        a.jcc("e", args);
        a.cmp("rax", 4); // take consumes destination, or discard flag
        const dispatch = a.unique("dispatch"),
            discard = a.unique("discard");
        a.jcc("ne", dispatch);
        a.test("rdx", "rdx");
        a.jcc("ne", discard);
        a.label(args);
        // Borrow only a fixed, attached, non-shared Uint8Array's storage for
        // this call. No GC or JS calls occur along the borrowing path.
        a.load("rax", slot(56));
        a.cmp("rax", 4);
        a.jcc("b", invalid);
        a.load("rax", { base: "r8", disp: 48 });
        a.cmp("rax", 5);
        a.jcc("ne", invalid);
        a.load("r10", { base: "r8", disp: 56 });
        a.load("rax", { base: "r10", disp: O.kind });
        a.cmp("rax", TypedArrayKind);
        a.jcc("ne", invalid);
        a.load("rax", { base: "r10", disp: T.elementType });
        a.cmp("rax", 1);
        a.jcc("ne", invalid);
        a.load("r11", { base: "r10", disp: T.buffer });
        a.load("rax", { base: "r11", disp: O.kind });
        a.cmp("rax", ArrayBufferKind);
        a.jcc("ne", invalid);
        a.load("rax", { base: "r11", disp: B.detached });
        a.test("rax", "rax");
        a.jcc("ne", invalid);
        a.load("rax", { base: "r11", disp: B.maxByteLength });
        a.test("rax", "rax");
        a.jcc("ns", invalid);
        a.load("r8", { base: "r11", disp: B.bytes });
        a.load("rax", { base: "r10", disp: T.byteOffset });
        a.add("r8", "rax");
        a.load("r9", { base: "r10", disp: T.byteLength });
        a.jmp(dispatch);
        a.label(discard);
        a.mov("r8", 0);
        a.mov("r9", 0);
        a.label(dispatch);
        a.load("rax", slot(48));
        const labels = commands.map((command) => a.unique(command));
        labels.forEach((label, index) => {
            a.cmp("rax", index);
            a.jcc("e", label);
        });
        a.jmp(invalid);
        commands.forEach((command, index) => {
            a.label(labels[index]!);
            if (command === "configure") {
                a.cmp("rcx", 1);
                a.jcc("l", invalid);
                a.cmp("rcx", workerThreadLimit);
                a.jcc("g", invalid);
                a.cmp("rdx", 1);
                a.jcc("l", invalid);
                a.cmp("rdx", workerPoolLimit);
                a.jcc("g", invalid);
            } else if (command === "next") {
                a.cmp("rcx", -1);
                a.jcc("l", invalid);
                a.cmp("rcx", 0x7fffffff);
                a.jcc("g", invalid);
            } else if (command === "take") {
                // Native take(id, destination, length, discard).
                a.mov("r10", "rdx");
                a.mov("rdx", "r8");
                a.mov("r8", "r9");
                a.mov("r9", "r10");
            }
            a.call(poolSymbol(command));
            a.jmp(done);
        });
        a.label(invalid);
        a.mov("rax", PoolError.invalid);
        a.label(done);
        a.load("rcx", slot(40));
        a.mov("r10", 3);
        a.store({ base: "rcx" }, "r10");
        a.cvtsi2sd("xmm0", "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
    return b;
}
