import { test } from "node:test";
import assert from "node:assert/strict";
import {
    Arm64Assembler,
    createAssembler,
    currentNativeTarget,
} from "../src/backend/machine/context.js";
import { Assembler } from "../src/backend/x64/assembler.js";
import { linkHost } from "./helpers/program.js";
import { emitRuntime } from "../src/runtime/index.js";
import { replaceImport, runNative } from "./helpers/native.js";
import { lex, collectSourceUsage } from "../src/frontend/lexer.js";
import { parse } from "../src/frontend/parser.js";
import { bind } from "../src/frontend/binder.js";
import { lower } from "../src/ir/lower.js";
import { generate } from "../src/backend/x64/codegen.js";
import { runOracle } from "./helpers/oracle.js";
import { expectProgram } from "./helpers/program.js";
import { RuntimeBuilder } from "../src/runtime/abi.js";
import { emitProcessMemory } from "../src/runtime/process-memory.js";
import { HeapLayout as H, HeapKind } from "../src/runtime/heap-layout.js";
import { chunkTrimThreshold } from "../src/runtime/memory.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout as B,
} from "../src/runtime/array-buffer-layout.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
} from "../src/runtime/object-layout.js";
import { CellTag } from "../src/runtime/environment-layout.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { compileModuleToIR, compileToIR } from "../src/compiler.js";
import { resolve } from "node:path";
import { rootedFn } from "../src/runtime/root-scope.js";
import { slot } from "../src/runtime/abi.js";
import { fullRuntimeLink } from "../src/link.js";

function native(body: (a: Assembler) => void, failPageRelease = false): void {
    const r = emitRuntime(),
        a = createAssembler("entry");
    const memory = new RuntimeBuilder();
    emitProcessMemory(memory);
    r.fragments.push(...memory.bundle.fragments);
    r.functions.push(...memory.bundle.functions);
    a.initializeStack();
    a.sub("rsp", 104);
    const prologSize = a.offset;
    a.call("rt.init");
    a.lea("rax", { rip: "test.roots" });
    a.store({ rip: "rt.gcGlobals" }, "rax");
    a.mov("rax", 2);
    a.store({ rip: "rt.gcGlobalCount" }, "rax");
    body(a);
    a.call("rt.dispose");
    a.mov("rcx", 0);
    a.callImport("ExitProcess");
    a.label("test.fail");
    a.mov("rcx", 42);
    a.callImport("ExitProcess");
    a.label("entry.end");
    r.fragments.push(
        {
            name: "test.roots",
            section: ".data",
            alignment: 16,
            bytes: new Uint8Array(32),
            fixups: [],
            symbols: {},
        },
        { ...a.finish(), name: "entry", section: ".text" },
    );
    r.functions.push({
        begin: "entry",
        end: "entry.end",
        prologSize,
        stackAllocation: 104,
        savedRegisters: [],
    });
    const program = { ...r, entry: "entry" };
    if (failPageRelease) {
        const name = "test.rejectPageRelease";
        const stub = createAssembler(name);
        stub.mov(
            "rax",
            currentNativeTarget()?.startsWith("win32-") ? 0x100000000n : 0,
        );
        // Windows ARM64 calls this IAT slot with BLR, so return to X30.
        // Nona's logical ret would instead pop a nonexistent x28 stack entry.
        if (
            currentNativeTarget() === "win32-arm64" &&
            stub instanceof Arm64Assembler
        )
            stub.nativeWord(0xd65f03c0); // ret x30
        else stub.ret();
        program.fragments.push({ ...stub.finish(), name, section: ".text" });
        replaceImport(program, "VirtualFree", name);
    }
    const run = runNative(linkHost(program));
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
}
function equal(a: Assembler, symbol: string, value: number): void {
    a.load("rax", { rip: symbol });
    a.cmp("rax", value);
    a.jcc("ne", "test.fail");
}

for (const fullRuntime of [false, true])
    for (const gcStress of [false, true])
        test(`shared clone backing ownership survives only a wrapper/view, fullRuntime=${fullRuntime}, gcStress=${gcStress} (#729)`, () => {
            const source = `
var baseline = cloneCollect();
var freedBefore = cloneFreeCount();
function onlyView() {
    var source = new SharedArrayBuffer(8, { maxByteLength: 16 });
    var alias = structuredClone(source);
    var view = new Uint8Array(alias, 2);
    view[0] = 42;
    return view;
}
var kept = onlyView();
console.log(cloneCollect() - baseline, kept[0], kept.length);
kept.buffer.grow(12);
console.log(cloneCollect() - baseline, kept[0], kept.length);
kept = null;
console.log(cloneCollect() - baseline, cloneCollect() - baseline);
for (var first of [true, false]) {
    var source = new SharedArrayBuffer(8);
    var alias = structuredClone(source);
    console.log(cloneCollect() - baseline);
    if (first) source = null; else alias = null;
    console.log(cloneCollect() - baseline);
    if (first) alias = null; else source = null;
    console.log(cloneCollect() - baseline, cloneCollect() - baseline);
}
function onlyWrapper() {
    var source = new SharedArrayBuffer(0, { maxByteLength: 8 });
    return structuredClone(source);
}
var wrapper = onlyWrapper();
console.log(cloneCollect() - baseline);
wrapper.grow(8); new Uint8Array(wrapper)[7] = 99;
console.log(cloneCollect() - baseline, new Uint8Array(wrapper)[7]);
wrapper = null;
console.log(cloneCollect() - baseline);
function onlyDataView() {
    var source = new SharedArrayBuffer(8, { maxByteLength: 16 });
    var alias = structuredClone(structuredClone(source));
    var view = new DataView(alias, 2);
    view.setUint8(0, 37);
    return view;
}
var data = onlyDataView();
console.log(cloneCollect() - baseline, data.getUint8(0));
data.buffer.grow(12);
console.log(data.byteLength);
data = null;
console.log(cloneCollect() - baseline);
var empty = structuredClone(new SharedArrayBuffer(0));
cloneCollect(); empty = null; cloneCollect(); cloneCollect();
console.log(cloneFreeCount() - freedBefore);
`;
            const { result: ir, usage } = collectSourceUsage(() =>
                compileToIR(source),
            );
            const program = generate(ir, {
                gcStress,
                link: fullRuntime ? fullRuntimeLink : usage,
            });
            const b = new RuntimeBuilder();
            b.bundle = program;
            // Count actual raw frees through the production last-owner path.
            // Only that helper is redirected; GC's managed frees are untouched.
            const release = program.fragments.find(
                (item) => item.name === "rt.sharedBackingRelease",
            )!;
            for (const fixup of release.fixups)
                if (fixup.target === "HeapFree")
                    fixup.target = "test.freeSharedBacking.address";
            program.fragments.push({
                name: "test.freeSharedBacking.address",
                section: ".rdata",
                alignment: 8,
                bytes: new Uint8Array(8),
                symbols: {},
                fixups: [
                    {
                        offset: 0,
                        kind: "va64",
                        target: "test.freeSharedBacking",
                        addend: 0,
                    },
                ],
            });
            b.data("test.sharedFreeCount", new Uint8Array(8), ".data");
            // Tail-call the real import without adapting its ABI a second time.
            // In particular Windows ARM64 arrives with native argument registers
            // and X30, whereas the other targets use the logical runtime ABI.
            const free = createAssembler("test.freeSharedBacking");
            free.load("r10", { rip: "test.sharedFreeCount" });
            free.add("r10", 1);
            free.store({ rip: "test.sharedFreeCount" }, "r10");
            free.load("r11", { rip: "HeapFree" });
            free.jumpRegister("r11");
            program.fragments.push({
                ...free.finish(),
                name: "test.freeSharedBacking",
                section: ".text",
            });
            prependFunctionBuiltin(
                b,
                "test.cloneFreeCount",
                "cloneFreeCount",
                0,
                "rt.globalObject",
            );
            b.fn("test.cloneFreeCount.code", 40, (a) => {
                a.load("rax", { rip: "test.sharedFreeCount" });
                a.cvtsi2sd("xmm0", "rax");
                a.mov("rax", 3);
                a.store({ base: "rcx" }, "rax");
                a.storesd({ base: "rcx", disp: 8 }, "xmm0");
            });
            // This private native probe is allocation-free except for collection.
            // It reads the same reservation counter as process.memoryUsage().
            prependFunctionBuiltin(
                b,
                "test.cloneCollect",
                "cloneCollect",
                0,
                "rt.globalObject",
            );
            rootedFn(
                b,
                "test.cloneCollect.code",
                56,
                [{ kind: "output", register: "rcx" }],
                (a) => {
                    a.store(slot(40), "rcx");
                    a.call("rt.collect");
                    a.load("rcx", slot(40));
                    a.load("rax", { rip: "rt.sharedArrayBufferBytes" });
                    a.cvtsi2sd("xmm0", "rax");
                    a.mov("rax", 3);
                    a.store({ base: "rcx" }, "rax");
                    a.storesd({ base: "rcx", disp: 8 }, "xmm0");
                },
            );
            const run = runNative(linkHost(program));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr.toString());
            assert.equal(
                run.stdout.toString(),
                "16 42 6\n16 42 10\n0 0\n8\n8\n0 0\n8\n8\n0 0\n8\n8 99\n0\n16 37\n10\n0\n6\n",
            );
        });

test("shared backing allocation failure leaves no storage or accounting to release (#729)", () => {
    const { result: ir, usage } = collectSourceUsage(() =>
        compileToIR(
            'new SharedArrayBuffer(8, { maxByteLength: 16 }); throw new Error("allocation unexpectedly succeeded");',
        ),
    );
    const program = generate(ir, { gcStress: true, link: usage });
    const b = new RuntimeBuilder();
    b.bundle = program;
    const construct = program.fragments.find(
        (item) => item.name === "rt.SharedArrayBuffer.construct",
    )!;
    // Fail only the raw backing-store allocation, leaving managed allocation
    // and collection operational. Keep the production fatal-failure branch.
    for (const fixup of construct.fixups) {
        if (fixup.target === "HeapAlloc")
            fixup.target = "test.rejectSharedBacking.address";
        if (fixup.target === "rt.fail")
            fixup.target = "test.inspectSharedFailure";
    }
    program.fragments.push({
        name: "test.rejectSharedBacking.address",
        section: ".rdata",
        alignment: 8,
        bytes: new Uint8Array(8),
        symbols: {},
        fixups: [
            {
                offset: 0,
                kind: "va64",
                target: "test.rejectSharedBacking",
                addend: 0,
            },
        ],
    });
    const reject = createAssembler("test.rejectSharedBacking");
    reject.mov("rax", 0);
    if (
        currentNativeTarget() === "win32-arm64" &&
        reject instanceof Arm64Assembler
    )
        reject.nativeWord(0xd65f03c0); // ret x30, matching the native import call
    else reject.ret();
    program.fragments.push({
        ...reject.finish(),
        name: "test.rejectSharedBacking",
        section: ".text",
    });
    b.fn("test.inspectSharedFailure", 40, (a) => {
        const failed = a.unique("failed");
        for (const cleanup of [
            undefined,
            "rt.collect",
            "rt.dispose",
        ] as const) {
            if (cleanup) a.call(cleanup);
            a.load("rax", { rip: "rt.sharedArrayBufferBytes" });
            a.test("rax", "rax");
            a.jcc("ne", failed);
        }
        a.mov("rcx", 0);
        a.callImport("ExitProcess");
        a.label(failed);
        a.mov("rcx", 42);
        a.callImport("ExitProcess");
    });
    const run = runNative(linkHost(program));
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
});

// Query a saved payload pointer (possibly interior), checking the actual header
// or a miss. The expected header comes from the allocator's returned payload.
function blockAt(
    a: Assembler,
    pointerSlot: number,
    offset: number,
    found = true,
    lookup = "rt.blockOf",
): void {
    a.load("rcx", { base: "rsp", disp: pointerSlot });
    a.add("rcx", offset);
    a.call(lookup);
    if (found) {
        a.load("r10", { base: "rsp", disp: pointerSlot });
        a.sub("r10", H.size);
        a.cmp("rax", "r10");
    } else a.cmp("rax", 0);
    a.jcc("ne", "test.fail");
}

function countRuntimeOperations(
    nameToCount: string,
    body: (a: Assembler) => void,
): void {
    const raw = RuntimeBuilder.prototype.raw;
    const fn = RuntimeBuilder.prototype.fn;
    const instrument =
        (name: string, body: (a: Assembler) => void) => (a: Assembler) => {
            if (name !== nameToCount) return body(a);
            let emitting = false;
            const skip = new Set([
                "unique",
                "label",
                "finish",
                "listInstructions",
            ]);
            body(
                new Proxy(a, {
                    get(target, key) {
                        const value = Reflect.get(target, key);
                        if (typeof value !== "function") return value;
                        return (...args: unknown[]) => {
                            if (emitting || skip.has(String(key)))
                                return value.apply(target, args);
                            emitting = true;
                            a.emit([0x9c]);
                            a.incrementMemory({
                                rip: "test.roots",
                                addend: 24,
                            });
                            a.emit([0x9d]);
                            const result = value.apply(target, args);
                            emitting = false;
                            return result;
                        };
                    },
                }),
            );
        };
    RuntimeBuilder.prototype.raw = function (name, body) {
        return raw.call(this, name, instrument(name, body));
    };
    RuntimeBuilder.prototype.fn = function (name, size, body) {
        return fn.call(this, name, size, instrument(name, body));
    };
    try {
        native(body);
    } finally {
        RuntimeBuilder.prototype.raw = raw;
        RuntimeBuilder.prototype.fn = fn;
    }
}

// Counting preserves flags with x64 opcodes. The correctness tests below run
// on every native target, independently of these architecture-specific budgets.
const x64OperationCounts = {
    skip: currentNativeTarget()?.endsWith("-x64")
        ? false
        : "x64 flag-preserving operation counters",
};

test(
    "object and symbol root dispatch avoids general interior resolution",
    x64OperationCounts,
    () => {
        countRuntimeOperations("rt.blockOf", (a) => {
            a.mov("rcx", 200);
            a.call("rt.alloc");
            a.store({ rip: "test.roots", addend: 8 }, "rax");
            a.mov("rax", 0);
            a.store({ rip: "test.roots", addend: 24 }, "rax");
            for (const tag of [5, 6]) {
                a.mov("rax", tag);
                a.store({ rip: "test.roots" }, "rax");
                for (let i = 0; i < 64; i++) {
                    a.lea("rcx", { rip: "test.roots" });
                    a.call("rt.gcMarkValue");
                }
            }
            a.load("rax", { rip: "test.roots", addend: 24 });
            a.cmp("rax", 1000);
            a.jcc("a", "test.fail");
        });
    },
);

test(
    "tagged root dispatch rejects common non-pointers without testing every pointer kind",
    x64OperationCounts,
    () => {
        countRuntimeOperations("rt.gcMarkValue", (a) => {
            for (const tag of [0, 3]) {
                a.mov("rax", tag);
                a.store({ rip: "test.roots" }, "rax");
                a.mov("rax", 0);
                a.store({ rip: "test.roots", addend: 24 }, "rax");
                for (let i = 0; i < 64; i++) {
                    a.lea("rcx", { rip: "test.roots" });
                    a.call("rt.gcMarkValue");
                }
                a.load("rax", { rip: "test.roots", addend: 24 });
                a.cmp("rax", 300);
                a.jcc("a", "test.fail");
            }
        });
    },
);

test("tag boundaries retain only pointer Values across ordinary collections", () =>
    native((a) => {
        for (const tag of [0, 1, 2, 3, 4, 5, 6, 7, 8, 253, CellTag, 255]) {
            a.mov("rcx", 64);
            a.call("rt.alloc");
            a.store({ rip: "test.roots", addend: 8 }, "rax");
            a.mov("rax", tag);
            a.store({ rip: "test.roots" }, "rax");
            a.call("rt.collect");
            equal(a, "rt.blocks", [4, 5, 6, 7, CellTag].includes(tag) ? 1 : 0);
        }
    }));

test("exact tagged payload lookup preserves interior aliases, epochs, free cells and mapping growth", () =>
    native((a) => {
        for (const bytes of [200, 65400, 150000]) {
            a.mov("rcx", bytes);
            a.call("rt.alloc");
            a.store({ base: "rsp", disp: 40 }, "rax");
            a.mov("r10", HeapKind.object);
            a.store({ base: "rax", disp: H.kind - H.size }, "r10");
            a.store({ rip: "test.roots", addend: 8 }, "rax");
            a.add("rax", bytes - 16);
            a.store({ rip: "test.roots", addend: 24 }, "rax");
            a.mov("rax", 5);
            a.store({ rip: "test.roots" }, "rax");
            a.mov("rax", 4);
            a.store({ rip: "test.roots", addend: 16 }, "rax");
            blockAt(a, 40, 0, true, "rt.exactHeader");
            // Grow the table after an exact lookup. The allocation is garbage;
            // the two differently typed roots must still identify one survivor.
            a.mov("rcx", 3 << 20);
            a.call("rt.alloc");
            for (let epoch = 0; epoch < 2; epoch++) {
                a.call("rt.collect");
                equal(a, "rt.blocks", 1);
                blockAt(a, 40, 0, true, "rt.exactHeader");
                blockAt(a, 40, bytes - 16);
            }
            // Keep only the interior string reference, then release both.
            a.mov("rax", 0);
            a.store({ rip: "test.roots" }, "rax");
            a.call("rt.collect");
            equal(a, "rt.blocks", 1);
            a.mov("rax", 0);
            a.store({ rip: "test.roots", addend: 16 }, "rax");
            a.mov("rax", 1);
            a.store({ rip: "rt.gcPoison" }, "rax");
            a.call("rt.collect");
            equal(a, "rt.blocks", 0);
            blockAt(a, 40, 0, false, "rt.exactHeader");
            a.mov("rcx", bytes);
            a.call("rt.alloc");
            a.store({ base: "rsp", disp: 40 }, "rax");
            blockAt(a, 40, 0, true, "rt.exactHeader");
        }
        for (const pointer of [null, "test.roots", "rt.objectPrototype"]) {
            if (pointer) a.lea("rcx", { rip: pointer });
            else a.mov("rcx", 0);
            a.call("rt.exactHeader");
            a.cmp("rax", 0);
            a.jcc("ne", "test.fail");
        }
    }));

test("block lookup accepts only requested payload bytes across cell and mapping sizes (#646)", () =>
    native((a) => {
        // The table is initially absent; static and null pointers must miss.
        a.mov("rcx", 0);
        a.call("rt.blockOf");
        a.cmp("rax", 0);
        a.jcc("ne", "test.fail");
        a.lea("rcx", { rip: "test.roots" });
        a.call("rt.blockOf");
        a.cmp("rax", 0);
        a.jcc("ne", "test.fail");
        // Includes cell padding, non-power-of-two classes and a large mapping.
        for (const bytes of [1, 63, 985, 4096, 65400, 150000])
            for (let cell = 0; cell < 3; cell++) {
                // Successive cells exercise nonzero cell indices as well.
                a.mov("rcx", bytes);
                a.call("rt.alloc");
                a.store({ base: "rsp", disp: 40 }, "rax");
                blockAt(a, 40, -H.size, false);
                blockAt(a, 40, -1, false);
                blockAt(a, 40, 0);
                blockAt(a, 40, bytes - 1);
                blockAt(a, 40, bytes, false);
                // A mapping header is never a payload, even with a valid page key.
                a.load("rcx", { base: "rsp", disp: 40 });
                a.and("rcx", -65536);
                a.call("rt.blockOf");
                a.cmp("rax", 0);
                a.jcc("ne", "test.fail");
            }
    }));

test("interior lookup and weak mark queries track collection epochs and cell reuse (#646)", () =>
    native((a) => {
        a.mov("rcx", 64);
        a.call("rt.alloc");
        a.store({ base: "rsp", disp: 40 }, "rax");
        a.add("rax", 17);
        a.store({ rip: "test.roots", addend: 8 }, "rax");
        a.mov("rax", 4);
        a.store({ rip: "test.roots" }, "rax");
        const marked = (expected: number) => {
            a.load("rcx", { base: "rsp", disp: 40 });
            a.add("rcx", 17);
            a.call("rt.gcIsMarkedPointer");
            a.cmp("rax", expected);
            a.jcc("ne", "test.fail");
        };
        for (let epoch = 0; epoch < 3; epoch++) {
            a.call("rt.collect");
            equal(a, "rt.blocks", 1);
            blockAt(a, 40, 17);
            marked(1);
        }
        // Lazy sweep leaves the dead header present, but its mark is stale.
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        marked(0);
        // Force sweeping so lookup must now reject the free cell itself.
        a.mov("rax", 1);
        a.store({ rip: "rt.gcPoison" }, "rax");
        a.call("rt.collect");
        blockAt(a, 40, 17, false);
        equal(a, "rt.blocks", 0);
        a.mov("rcx", 64);
        a.call("rt.alloc");
        a.load("r10", { base: "rsp", disp: 40 });
        a.cmp("rax", "r10");
        a.jcc("ne", "test.fail");
        blockAt(a, 40, 17);
        marked(1);
        a.call("rt.collect");
        blockAt(a, 40, 17, false);
        equal(a, "rt.blocks", 0);
        // Preserve weak-key treatment of null and permanently live statics.
        a.mov("rcx", 0);
        a.call("rt.gcIsMarkedPointer");
        a.cmp("rax", 0);
        a.jcc("ne", "test.fail");
        a.lea("rcx", { rip: "rt.objectPrototype" });
        a.call("rt.gcIsMarkedPointer");
        a.cmp("rax", 1);
        a.jcc("ne", "test.fail");
    }));

test("large interior lookup survives page-map growth, tombstones and shorter cached reuse (#646)", () =>
    native((a) => {
        // Each mapping spans 49 granules, forcing growth of the initial table.
        for (const pointerSlot of [40, 48]) {
            a.mov("rcx", 3 << 20);
            a.call("rt.alloc");
            a.store({ base: "rsp", disp: pointerSlot }, "rax");
            blockAt(a, pointerSlot, 0);
            blockAt(a, pointerSlot, 65536);
            blockAt(a, pointerSlot, (3 << 20) - 1);
        }
        // Keep only the second mapping via an interior root. Removing all page
        // keys of the first must not break probes that pass through tombstones.
        a.load("rax", { base: "rsp", disp: 48 });
        a.add("rax", 65536);
        a.store({ rip: "test.roots", addend: 8 }, "rax");
        a.mov("rax", 4);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        for (const offset of [0, 65536, (3 << 20) - 1]) {
            blockAt(a, 40, offset, false);
            blockAt(a, 48, offset);
        }
        // The cached 3 MiB mapping fits a 2 MiB payload; its old tail remains
        // mapped and registered, but must not be accepted as the new payload.
        a.mov("rcx", 2 << 20);
        a.call("rt.alloc");
        a.load("r10", { base: "rsp", disp: 40 });
        a.cmp("rax", "r10");
        a.jcc("ne", "test.fail");
        blockAt(a, 40, 65536);
        blockAt(a, 40, (2 << 20) - 1);
        blockAt(a, 40, 2 << 20, false);
        blockAt(a, 40, (3 << 20) - 1, false);
        blockAt(a, 48, (3 << 20) - 1);
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        blockAt(a, 40, 65536, false);
        blockAt(a, 48, 65536, false);
        equal(a, "rt.blocks", 0);
    }));

for (const bytes of [64, 9 << 20])
    test(`heap snapshot excludes unswept dead ArrayBuffers with ${bytes}-byte backing stores (#601)`, () =>
        native((a) => {
            // Allocate a real backing store and its owning ArrayBuffer cell.
            a.mov("rcx", bytes);
            a.call("rt.alloc");
            a.store({ base: "rsp", disp: 40 }, "rax");
            // Pad this synthetic owner into a lazy size class. The normal
            // buffer class is swept eagerly for shared backing ownership.
            a.mov("rcx", B.size + 16);
            a.call("rt.alloc");
            a.store({ base: "rsp", disp: 48 }, "rax");
            a.mov("r10", HeapKind.object);
            a.store({ base: "rax", disp: H.kind - H.size }, "r10");
            a.mov("r10", ArrayBufferKind);
            a.store({ base: "rax" }, "r10");
            a.load("r10", { base: "rsp", disp: 40 });
            a.store({ base: "rax", disp: B.bytes }, "r10");
            a.mov("r10", bytes);
            a.store({ base: "rax", disp: B.byteLength }, "r10");
            a.store({ rip: "test.roots", addend: 8 }, "rax");
            a.mov("r10", 5);
            a.store({ rip: "test.roots" }, "r10");
            const snapshot = (expected: number) => {
                a.lea("rcx", { base: "rsp", disp: 56 });
                a.call("process.heapSnapshot.code");
                a.load("rax", { base: "rsp", disp: 72 });
                a.cmp("rax", expected);
                a.jcc("ne", "test.fail");
            };
            snapshot(bytes); // Newly allocated buffers count before any GC.
            a.call("rt.collect");
            snapshot(bytes); // Rooted buffers still count after marking.
            a.mov("rax", 0);
            a.store({ rip: "test.roots" }, "rax");
            a.call("rt.collect");
            // Large backing stores are already unmapped; the dead owner cell
            // still has its old kind and pointer until its class is swept.
            a.load("rax", { base: "rsp", disp: 48 });
            a.load("r10", { base: "rax", disp: H.kind - H.size });
            a.cmp("r10", HeapKind.object);
            a.jcc("ne", "test.fail");
            snapshot(0);
        }));
test("large linked graphs are traced without recursive collector stack growth", () => {
    const source =
        "let a=null;for(let i=0;i<40000;i++){a={next:a};}let count=0;while(a){count++;a=a.next;}console.log(count);";
    expectProgram(source, runOracle(source).stdout);
});
test("collector frees unrooted raw blocks and tolerates repeated empty collections", () =>
    native((a) => {
        a.mov("rcx", 256);
        a.call("rt.alloc");
        a.call("rt.collect");
        equal(a, "rt.blocks", 0);
        equal(a, "rt.liveBytes", 0);
        a.call("rt.collect");
        equal(a, "rt.gcCount", 2);
    }));
test("interior string roots retain the containing allocation then release it", () =>
    native((a) => {
        a.mov("rcx", 4096);
        a.call("rt.alloc");
        a.add("rax", 2400);
        a.store({ rip: "test.roots", addend: 8 }, "rax");
        a.mov("rax", 4);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        a.load("rax", { rip: "rt.blocks" });
        a.test("rax", "rax");
        a.jcc("e", "test.fail");
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        equal(a, "rt.liveBytes", 0);
    }));
for (const [scenario, poison, failPageRelease] of [
    ["ordinary sweep", false, false],
    ["GC poison", true, false],
    ["OS release failure", false, true],
] as const)
    test(`a large collection handles empty retired chunks: ${scenario}`, () =>
        native((a) => {
            // One cell per chunk. Keep the middle cell live, leave the oldest
            // fully dead, and keep the newest chunk available as the carve chunk.
            for (const offset of [40, 48, 56]) {
                a.mov("rcx", 60000);
                a.call("rt.alloc");
                a.store({ base: "rsp", disp: offset }, "rax");
            }
            a.load("rax", { base: "rsp", disp: 48 });
            a.store({ rip: "test.roots", addend: 8 }, "rax");
            a.mov("rax", 4);
            a.store({ rip: "test.roots" }, "rax");
            equal(a, "rt.chunkCount", 3);
            // Exercise the large-heap policy without allocating that much memory.
            a.mov("rax", chunkTrimThreshold);
            a.store({ rip: "rt.liveBytes" }, "rax");
            a.mov("rax", Number(poison));
            a.store({ rip: "rt.gcPoison" }, "rax");
            a.call("rt.collect");
            equal(a, "rt.chunkCount", failPageRelease ? 3 : 2);
            equal(a, "rt.blocks", 1);
            blockAt(a, 40, 0, false);
            blockAt(a, 48, 1);
            a.mov("rcx", 60000);
            a.call("rt.alloc");
            a.load("r10", { base: "rsp", disp: failPageRelease ? 40 : 56 });
            a.cmp("rax", "r10");
            a.jcc("ne", "test.fail");
            equal(a, "rt.chunkCount", failPageRelease ? 3 : 2);
        }, failPageRelease));
test("numeric bits that resemble heap pointers are not roots", () =>
    native((a) => {
        a.mov("rcx", 64);
        a.call("rt.alloc");
        a.store({ rip: "test.roots", addend: 8 }, "rax");
        a.mov("rax", 3);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        equal(a, "rt.blocks", 0);
    }));
test("rooted object-property cycle survives and unrooted cycle is reclaimed", () =>
    native((a) => {
        a.lea("rcx", { rip: "test.roots" });
        a.mov("rdx", 0);
        a.mov("r8", 0);
        a.call("rt.newObject");
        // Static string key Value on the stack, self-referential property.
        a.mov("rax", 4);
        a.store({ base: "rsp", disp: 48 }, "rax");
        a.lea("rax", { rip: "rt.str.length" });
        a.store({ base: "rsp", disp: 56 }, "rax");
        a.lea("rcx", { rip: "test.roots" });
        a.lea("rdx", { base: "rsp", disp: 48 });
        a.lea("r8", { rip: "test.roots" });
        a.mov("r9", 1);
        a.call("rt.setProperty");
        a.call("rt.collect");
        a.lea("rcx", { rip: "test.roots", addend: 16 });
        a.lea("rdx", { rip: "test.roots" });
        a.lea("r8", { base: "rsp", disp: 48 });
        a.call("rt.getProperty");
        a.load("rax", { rip: "test.roots", addend: 8 });
        a.load("r10", { rip: "test.roots", addend: 24 });
        a.cmp("rax", "r10");
        a.jcc("ne", "test.fail");
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.store({ rip: "test.roots", addend: 16 }, "rax");
        a.call("rt.collect");
        equal(a, "rt.blocks", 0);
    }));

test("static prototypes retain dynamic properties after all Value roots disappear", () =>
    native((a) => {
        a.lea("rcx", { rip: "test.roots" });
        a.mov("rdx", 0);
        a.mov("r8", 0);
        a.call("rt.newObject");
        a.mov("rax", 5);
        a.store({ rip: "test.roots", addend: 16 }, "rax");
        a.lea("rax", { rip: "rt.objectPrototype" });
        a.store({ rip: "test.roots", addend: 24 }, "rax");
        a.mov("rax", 4);
        a.store({ base: "rsp", disp: 48 }, "rax");
        a.lea("rax", { rip: "rt.str.length" });
        a.store({ base: "rsp", disp: 56 }, "rax");
        a.lea("rcx", { rip: "test.roots", addend: 16 });
        a.lea("rdx", { base: "rsp", disp: 48 });
        a.lea("r8", { rip: "test.roots" });
        a.mov("r9", 1);
        a.call("rt.setProperty");
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.call("rt.collect");
        a.load("rax", { rip: "rt.blocks" });
        a.test("rax", "rax");
        a.jcc("e", "test.fail");
        a.lea("rcx", { rip: "test.roots" });
        a.lea("rdx", { rip: "test.roots", addend: 16 });
        a.lea("r8", { base: "rsp", disp: 48 });
        a.call("rt.deleteProperty");
        a.call("rt.collect");
        equal(a, "rt.blocks", 0);
    }));

test("property chains retain every edge across granules, queued aliases, static tails and collection epochs", () =>
    native((a) => {
        a.lea("rcx", { rip: "test.roots" });
        a.mov("rdx", 0);
        a.mov("r8", 0);
        a.call("rt.newObject");
        // Separate interior string allocations are retained only through
        // value/key/getter/setter edges. The tracer must visit all three Values,
        // regardless of whether JS could invoke the tagged fields as accessors.
        for (const offset of [48, 72, 80, 88]) {
            a.mov("rcx", 256);
            a.call("rt.alloc");
            a.add("rax", 80);
            a.store({ base: "rsp", disp: offset }, "rax");
        }
        a.lea("rax", { rip: "rt.functionPrototype.name" });
        a.store({ base: "rsp", disp: 56 }, "rax");
        a.mov("rax", 0);
        a.store({ base: "rsp", disp: 64 }, "rax");
        const build = a.unique("build");
        a.label(build);
        a.mov("rcx", P.size);
        a.call("rt.alloc");
        a.mov("r10", HeapKind.property);
        a.store({ base: "rax", disp: H.kind - H.size }, "r10");
        a.load("r10", { base: "rsp", disp: 56 });
        a.store({ base: "rax", disp: P.next }, "r10");
        a.store({ base: "rsp", disp: 56 }, "rax");
        a.load("r10", { base: "rsp", disp: 48 });
        a.store({ base: "rax", disp: P.key }, "r10");
        for (const [i, offset] of [P.value, P.getter, P.setter].entries()) {
            a.load("r10", { base: "rsp", disp: 72 + i * 8 });
            a.mov("r11", 4);
            a.store({ base: "rax", disp: offset }, "r11");
            a.store({ base: "rax", disp: offset + 8 }, "r10");
        }
        a.load("r10", { base: "rsp", disp: 64 });
        a.add("r10", 1);
        a.store({ base: "rsp", disp: 64 }, "r10");
        const noAlias = a.unique("noAlias");
        a.cmp("r10", 600);
        a.jcc("ne", noAlias);
        a.store({ rip: "test.roots", addend: 24 }, "rax");
        a.mov("r11", CellTag);
        a.store({ rip: "test.roots", addend: 16 }, "r11");
        a.label(noAlias);
        a.cmp("r10", 1200);
        a.jcc("b", build);
        a.load("r10", { rip: "test.roots", addend: 8 });
        a.store({ base: "r10", disp: O.properties }, "rax");
        for (let epoch = 0; epoch < 2; epoch++) {
            a.call("rt.collect");
            equal(a, "rt.blocks", 1205);
            equal(a, "rt.markedBlocks", 1205);
            // 1200 property cells + one object (112 bytes each), and four
            // 256-byte raw payloads charged as 304 bytes including headers.
            equal(a, "rt.markedBytes", 1201 * 112 + 4 * 304);
            equal(a, "rt.liveBytes", 1201 * 112 + 4 * 304);
            a.load("rax", { base: "rsp", disp: 56 });
            a.mov("r9", 1200);
            const check = a.unique("check");
            a.label(check);
            a.load("r10", { base: "rax", disp: H.marked - H.size });
            a.load("r11", { rip: "rt.gcEpoch" });
            a.cmp("r10", "r11");
            a.jcc("ne", "test.fail");
            a.load("rax", { base: "rax", disp: P.next });
            a.sub("r9", 1);
            a.jcc("ne", check);
            a.lea("r10", { rip: "rt.functionPrototype.name" });
            a.cmp("rax", "r10");
            a.jcc("ne", "test.fail");
        }
        a.mov("rax", 0);
        a.store({ rip: "test.roots" }, "rax");
        a.store({ rip: "test.roots", addend: 16 }, "rax");
        a.call("rt.collect");
        equal(a, "rt.blocks", 0);
    }));

test("typed property header lookup crosses a page-map tombstone and excludes static nodes", () =>
    native((a) => {
        a.mov("rcx", P.size);
        a.call("rt.alloc");
        a.mov("r10", HeapKind.property);
        a.store({ base: "rax", disp: H.kind - H.size }, "r10");
        a.store({ base: "rsp", disp: 48 }, "rax");
        a.mov("rdx", "rax");
        a.shr("rdx", 16);
        a.shl("rdx", 16);
        a.load("r8", { rip: "rt.chunkTable" });
        a.load("r9", { rip: "rt.chunkCapacity" });
        a.sub("r9", 1);
        a.mov("r10", 0);
        const find = a.unique("find"),
            found = a.unique("found"),
            empty = a.unique("empty"),
            moved = a.unique("moved");
        a.label(find);
        a.mov("rax", "r10");
        a.mov("r11", 24);
        a.imul("rax", "r11");
        a.add("rax", "r8");
        a.load("r11", { base: "rax" });
        a.cmp("r11", "rdx");
        a.jcc("e", found);
        a.add("r10", 1);
        a.cmp("r10", "r9");
        a.jcc("be", find);
        a.jmp("test.fail");
        a.label(found);
        a.store({ base: "rsp", disp: 56 }, "rax");
        // Move this valid entry to the first empty probe slot after it and
        // leave a tombstone in its former slot. Its lookup must pass that slot.
        a.label(empty);
        a.add("r10", 1);
        a.and("r10", "r9");
        a.mov("rax", "r10");
        a.mov("r11", 24);
        a.imul("rax", "r11");
        a.add("rax", "r8");
        a.load("r11", { base: "rax" });
        a.test("r11", "r11");
        a.jcc("e", moved);
        a.jmp(empty);
        a.label(moved);
        a.load("rdx", { base: "rsp", disp: 56 });
        for (const offset of [0, 8, 16]) {
            a.load("r11", { base: "rdx", disp: offset });
            a.store({ base: "rax", disp: offset }, "r11");
        }
        a.mov("r11", -1);
        a.store({ base: "rdx" }, "r11");
        a.incrementMemory({ rip: "rt.chunkUsed" });
        a.load("rcx", { base: "rsp", disp: 48 });
        a.call("rt.propertyHeader");
        a.load("r10", { base: "rsp", disp: 48 });
        a.sub("r10", H.size);
        a.cmp("rax", "r10");
        a.jcc("ne", "test.fail");
        for (const name of ["rt.functionPrototype.name", null]) {
            if (name) a.lea("rcx", { rip: name });
            else a.mov("rcx", 0);
            a.call("rt.propertyHeader");
            a.test("rax", "rax");
            a.jcc("ne", "test.fail");
        }
    }));

test("dictionary property edges preserve object and symbol weak keys and typed storage across explicit collections", () => {
    const source = `
const table=new WeakMap(), members=new WeakSet(), holder={};
let object={key:1}, getter=function(){return 17;}, setter=function(v){}, symbol=Symbol('only property key');
for(const [key,label] of [[object,'object'],[getter,'getter'],[setter,'setter'],[symbol,'symbol']]){table.set(key,{label});members.add(key);}
Object.defineProperty(holder,'value',{value:object,configurable:true});
Object.defineProperty(holder,'accessor',{get:getter,set:setter,configurable:true});
holder[symbol]='symbol property';holder.typed=new Uint8Array([197,23]);
object=null;getter=null;setter=null;symbol=null;
for(let i=0;i<2;i++){
 globalThis.collectProperties();
 const d=Object.getOwnPropertyDescriptor(holder,'accessor'),s=Reflect.ownKeys(holder).find(k=>typeof k==='symbol');
 for(const key of [holder.value,d.get,d.set,s])console.log(table.get(key).label,members.has(key));
 console.log(holder.typed[0],holder.typed[1],holder[s],holder.accessor);
}
`;
    const { result: ir, usage } = collectSourceUsage(() =>
        compileModuleToIR(source, resolve("property-probe.mjs")),
    );
    const program = generate(ir, { link: usage }),
        b = new RuntimeBuilder();
    b.bundle = program;
    prependFunctionBuiltin(
        b,
        "test.collectProperties",
        "collectProperties",
        0,
        "rt.globalObject",
    );
    b.fn("test.collectProperties.code", 56, (a) => {
        a.store({ base: "rsp", disp: 40 }, "rcx");
        a.call("rt.collect");
        a.load("rcx", { base: "rsp", disp: 40 });
        a.mov("rax", 0);
        a.store({ base: "rcx" }, "rax");
    });
    const result = runNative(linkHost(program));
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(
        result.stdout.toString(),
        runOracle(source.replace("globalThis.collectProperties();", "")).stdout,
    );
});

for (const source of [
    'function build(n){let a={x:""+n};if(n){a.next=build(n-1);}return a;}let a=build(20);let sum=0;while(a){sum+=+a.x;a=a.next;}console.log(sum);',
    'let a=[1,,3];let k=[1];for(let i=0;i<20;i++){a[k]=(k[0]=2);a[0]={value:""+i};}console.log(a.length,a[0].value,a[2],1 in a);',
    'function f(n){let o={text:""+n};let a=[o,o];return a;}let sum=0;for(let i=0;i<100;i++){let a=f(i);sum+=+a[0].text;console.log(a[0]===a[1] && i===99 ? sum : 0);}',
])
    test(`compiler roots survive collection at every operation: ${source}`, () => {
        const module = lower(bind(parse(lex(source))));
        const program = generate(module, { gcStress: true });
        const run = runNative(linkHost(program));
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr.toString());
        assert.equal(run.stdout.toString(), runOracle(source).stdout);
    });

for (const [name, source, requireCollection] of [
    [
        "allocation pressure",
        'function work(){let total=0;for(let i=0;i<40000;i++){let o={text:""+i};o.self=o;let a=[o,o];total+=+a[0].text;}return total;}console.log(work());',
        true,
    ],
    [
        "expired top-level blocks",
        '{let a={x:1};}for(let a={x:2};false;){}outer:{const a={x:3};break outer;}console.log("released");',
        false,
    ],
] as const)
    test(`exited scopes retain no heap roots: ${name}`, () => {
        const program = generate(lower(bind(parse(lex(source)))));
        // Observe native counters after js.main, before the ordinary shutdown path.
        // This test-only wrapper does not add a JavaScript-visible GC builtin.
        const a = createAssembler("test.afterMain");
        a.sub("rsp", 40);
        const prologSize = a.offset;
        if (requireCollection) {
            a.load("rax", { rip: "rt.gcCount" });
            a.test("rax", "rax");
            a.jcc("e", "test.afterMain.fail");
        }
        a.load("rax", { rip: "rt.gcRoots" });
        a.test("rax", "rax");
        a.jcc("ne", "test.afterMain.fail");
        // The pressure program now legitimately retains its declared function in the
        // global environment. Tear down that environment, not the expired-scope test's
        // roots: the latter must still catch accidentally persistent block bindings.
        if (requireCollection) {
            a.mov("rax", 0);
            a.store({ rip: "rt.gcGlobalCount" }, "rax");
        }
        a.call("rt.collect");
        a.load("rax", { rip: "rt.liveBytes" });
        a.test("rax", "rax");
        a.jcc("ne", "test.afterMain.fail");
        a.call("rt.dispose");
        a.add("rsp", 40);
        a.ret();
        a.label("test.afterMain.fail");
        a.mov("rcx", 42);
        a.callImport("ExitProcess");
        a.label("test.afterMain.end");
        const entry = program.fragments.find(
            (fragment) => fragment.name === "entry",
        )!;
        const dispose = entry.fixups.find(
            (fixup) => fixup.target === "rt.dispose",
        )!;
        dispose.target = "test.afterMain";
        program.fragments.push({
            ...a.finish(),
            name: "test.afterMain",
            section: ".text",
        });
        program.functions.push({
            begin: "test.afterMain",
            end: "test.afterMain.end",
            prologSize,
            stackAllocation: 40,
            savedRegisters: [],
        });
        const run = runNative(linkHost(program));
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr.toString());
        assert.equal(run.stdout.toString(), runOracle(source).stdout);
    });
