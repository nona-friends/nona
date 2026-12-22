import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { selectNativeConstructPrototype } from "./constructor-prototype.js";
import { rootedFn } from "./root-scope.js";
import {
    HeapKind,
    HeapLayout as H,
    ChunkLayout as C,
    LargeLayout as L,
} from "./heap-layout.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import {
    emitNativeFunction,
    prependFunctionBuiltin,
    builtinPropertyRoots,
} from "./function-builtin.js";
import { stringLiteral } from "./value.js";
import {
    ArrayBufferLayout,
    SharedArrayBufferKind,
    SharedLengthHeader,
    SharedBackingStoreLayout as S,
} from "./array-buffer-layout.js";
import { emitBufferConstructLengths } from "./array-buffer.js";

export { SharedArrayBufferKind };
export const sharedArrayBufferRoots = [
    "rt.sharedArrayBufferByteLength.fn",
    "rt.SharedArrayBuffer.species.fn",
    "rt.sharedArrayBufferAlias.fn",
    "rt.sharedArrayBufferSameStorage.fn",
];
export const sharedArrayBufferPropertyRoots = [
    "rt.sharedarraybufferPrototype.byteLength",
    "rt.sharedarraybufferPrototype.@@toStringTag",
    "rt.SharedArrayBuffer.@@species",
    ...sharedArrayBufferRoots.flatMap((name) => [
        name + ".name",
        name + ".length",
    ]),
    ...builtinPropertyRoots(
        "rt.sharedArrayBufferAlias.fn",
        "__nonaAliasInternal",
        "rt.SharedArrayBuffer",
    ),
    ...builtinPropertyRoots(
        "rt.sharedArrayBufferSameStorage.fn",
        "__nonaSameStorageInternal",
        "rt.SharedArrayBuffer",
    ),
];

export function emitSharedArrayBufferPrototype(b: RuntimeBuilder): void {
    const bytes = new Uint8Array(O.size);
    b.bundle.fragments.push({
        name: "rt.sharedarraybufferPrototype",
        section: ".data",
        alignment: 8,
        bytes,
        symbols: {},
        fixups: [
            {
                offset: O.prototype,
                kind: "va64",
                target: "rt.objectPrototype",
                addend: 0,
            },
        ],
    });
}

export function emitSharedArrayBuffer(b: RuntimeBuilder): void {
    // The creator's accounting record also identifies its optional profiler
    // counters. A last owner in an unprofiled agent can release a profiled store.
    b.bundle.fragments.push({
        name: "rt.sharedArrayBufferBytes",
        section: ".data",
        alignment: 8,
        bytes: new Uint8Array(24),
        symbols: {},
        fixups: b.gcProfile
            ? [
                  {
                      offset: 8,
                      kind: "va64",
                      target: "rt.gcProfileSharedCapacity",
                      addend: 0,
                  },
                  {
                      offset: 16,
                      kind: "va64",
                      target: "rt.gcProfileSharedBytes",
                      addend: 0,
                  },
              ]
            : [],
    });
    // RCX is the shared data pointer. No allocation, callback or safepoint.
    b.fn("rt.sharedBackingRetain", 40, (a) => {
        a.mov("rax", 1);
        a.atomicXadd({ base: "rcx", disp: S.owners - S.size }, "rax", 64);
    });
    b.fn("rt.sharedBackingRelease", 40, (a) => {
        const done = a.unique("done");
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.sub("rcx", S.size);
        a.mov("rax", -1);
        a.atomicXadd({ base: "rcx", disp: S.owners }, "rax", 64);
        a.cmp("rax", 1);
        a.jcc("ne", done);
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.neg("r10");
        a.load("r11", { base: "rcx", disp: S.accounting });
        a.atomicXadd({ base: "r11" }, "r10", 64);
        const free = a.unique("free");
        a.load("rdx", { base: "r11", disp: 8 });
        a.test("rdx", "rdx");
        a.jcc("e", free);
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.neg("r10");
        a.atomicXadd({ base: "rdx" }, "r10", 64);
        a.load("rdx", { base: "r11", disp: 16 });
        a.load("r10", { base: "rcx", disp: S.capacity });
        a.add("r10", S.size);
        a.neg("r10");
        a.atomicXadd({ base: "rdx" }, "r10", 64);
        a.label(free);
        a.mov("r8", "rcx");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.label(done);
    });
    prependFunctionBuiltin(
        b,
        "rt.sharedArrayBufferSameStorage.fn",
        "__nonaSameStorageInternal",
        2,
        "rt.SharedArrayBuffer",
    );
    b.fn("rt.sharedArrayBufferSameStorage.fn.code", 40, (a) => {
        a.cmp("rdx", 2);
        failIf(a, "b", "rt.throwTypeError");
        for (const [offset, reg] of [
            [0, "r10"],
            [16, "r11"],
        ] as const) {
            a.load("rax", { base: "r8", disp: offset });
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            a.load(reg, { base: "r8", disp: offset + 8 });
            a.load("rax", { base: reg, disp: O.kind });
            a.cmp("rax", SharedArrayBufferKind);
            failIf(a, "ne", "rt.throwTypeError");
            a.load(reg, { base: reg, disp: ArrayBufferLayout.bytes });
        }
        a.mov("rax", 0);
        const different = a.unique("different");
        a.cmp("r10", "r11");
        a.jcc("ne", different);
        a.mov("rax", 1);
        a.label(different);
        a.mov("r10", 2);
        a.store({ base: "rcx" }, "r10");
        a.store({ base: "rcx", disp: 8 }, "rax");
    });
    // Process/agent teardown must also release wrappers that are still rooted.
    b.fn("rt.sharedBackingDispose", 72, (a) => {
        const inspect = () => {
            const skip = a.unique("skip");
            a.load("r10", { base: "rcx", disp: H.kind });
            a.cmp("r10", HeapKind.object);
            a.jcc("ne", skip);
            a.load("r10", { base: "rcx", disp: H.size + O.kind });
            a.cmp("r10", SharedArrayBufferKind);
            a.jcc("ne", skip);
            a.load("r10", {
                base: "rcx",
                disp: H.size + ArrayBufferLayout.bytes,
            });
            a.mov("rax", 0);
            a.store(
                { base: "rcx", disp: H.size + ArrayBufferLayout.bytes },
                "rax",
            );
            a.mov("rcx", "r10");
            a.call("rt.sharedBackingRelease");
            a.label(skip);
        };
        a.load("rax", { rip: "rt.chunks" });
        a.store(slot(40), "rax");
        const chunk = a.unique("chunk"),
            chunksDone = a.unique("chunksDone");
        a.label(chunk);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", chunksDone);
        a.load("rcx", { base: "rax", disp: C.cells });
        a.store(slot(48), "rcx");
        const cell = a.unique("cell"),
            next = a.unique("next");
        a.label(cell);
        a.load("rax", slot(40));
        a.load("rcx", slot(48));
        a.load("r10", { base: "rax", disp: C.carved });
        a.cmp("rcx", "r10");
        a.jcc("ae", next);
        inspect();
        a.load("rax", slot(40));
        a.load("r10", { base: "rax", disp: C.cellSize });
        a.load("rcx", slot(48));
        a.add("rcx", "r10");
        a.store(slot(48), "rcx");
        a.jmp(cell);
        a.label(next);
        a.load("rax", { base: "rax", disp: C.next });
        a.store(slot(40), "rax");
        a.jmp(chunk);
        a.label(chunksDone);
        a.load("rax", { rip: "rt.largeList" });
        a.store(slot(40), "rax");
        const large = a.unique("large"),
            done = a.unique("done");
        a.label(large);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.lea("rcx", { base: "rax", disp: L.size });
        inspect();
        a.load("rax", slot(40));
        a.load("rax", { base: "rax", disp: L.next });
        a.store(slot(40), "rax");
        a.jmp(large);
        a.label(done);
    });
    prependFunctionBuiltin(
        b,
        "rt.sharedArrayBufferAlias.fn",
        "__nonaAliasInternal",
        1,
        "rt.SharedArrayBuffer",
    );
    rootedFn(
        b,
        "rt.sharedArrayBufferAlias.fn.code",
        72,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "r8");
            a.test("rdx", "rdx");
            failIf(a, "e", "rt.throwTypeError");
            a.load("rax", { base: "r8" });
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            a.load("rax", { base: "r8", disp: 8 });
            a.load("rax", { base: "rax", disp: O.kind });
            a.cmp("rax", SharedArrayBufferKind);
            failIf(a, "ne", "rt.throwTypeError");
            a.mov("rcx", ArrayBufferLayout.size);
            a.call("rt.alloc");
            a.mov("r10", HeapKind.object);
            a.store({ base: "rax", disp: H.kind - H.size }, "r10");
            a.mov("r10", SharedArrayBufferKind);
            a.store({ base: "rax", disp: O.kind }, "r10");
            a.lea("r10", { rip: "rt.sharedarraybufferPrototype" });
            a.store({ base: "rax", disp: O.prototype }, "r10");
            a.load("r11", slot(48));
            a.load("r11", { base: "r11", disp: 8 });
            for (const offset of [
                ArrayBufferLayout.bytes,
                ArrayBufferLayout.byteLength,
                ArrayBufferLayout.maxByteLength,
            ]) {
                a.load("r10", { base: "r11", disp: offset });
                a.store({ base: "rax", disp: offset }, "r10");
            }
            a.load("rcx", slot(40));
            a.mov("r10", 5);
            a.store({ base: "rcx" }, "r10");
            a.store({ base: "rcx", disp: 8 }, "rax");
            a.load("rcx", { base: "rax", disp: ArrayBufferLayout.bytes });
            a.call("rt.sharedBackingRetain");
        },
    );
    const prototype = b.bundle.fragments.find(
        (f) => f.name === "rt.sharedarraybufferPrototype",
    )!;
    b.bundle.fragments.push(
        stringLiteral("rt.sharedArrayBufferTag", "SharedArrayBuffer"),
    );
    const tag = new Uint8Array(P.size);
    tag[P.value] = 4;
    tag[P.attributes] = A.configurable;
    const tagHead = prototype.fixups.find((f) => f.offset === O.properties)!;
    b.bundle.fragments.push({
        name: "rt.sharedarraybufferPrototype.@@toStringTag",
        section: ".data",
        alignment: 8,
        bytes: tag,
        symbols: {},
        fixups: [
            { offset: P.next, kind: "va64", target: tagHead.target, addend: 0 },
            {
                offset: P.key,
                kind: "va64",
                target: "rt.Symbol.toStringTag.value",
                addend: 0,
            },
            {
                offset: P.value + 8,
                kind: "va64",
                target: "rt.sharedArrayBufferTag",
                addend: 0,
            },
        ],
    });
    tagHead.target = "rt.sharedarraybufferPrototype.@@toStringTag";
    emitNativeFunction(
        b,
        "rt.SharedArrayBuffer.species.fn",
        "get [Symbol.species]",
        0,
    );
    const species = new Uint8Array(P.size);
    species[P.attributes] = A.accessor | A.configurable;
    species[P.getter] = 5;
    const constructor = b.bundle.fragments.find(
        (f) => f.name === "rt.SharedArrayBuffer",
    )!;
    const speciesHead = constructor.fixups.find(
        (f) => f.offset === O.properties,
    )!;
    b.bundle.fragments.push({
        name: "rt.SharedArrayBuffer.@@species",
        section: ".data",
        alignment: 8,
        bytes: species,
        symbols: {},
        fixups: [
            {
                offset: P.next,
                kind: "va64",
                target: speciesHead.target,
                addend: 0,
            },
            {
                offset: P.key,
                kind: "va64",
                target: "rt.Symbol.species.value",
                addend: 0,
            },
            {
                offset: P.getter + 8,
                kind: "va64",
                target: "rt.SharedArrayBuffer.species.fn",
                addend: 0,
            },
        ],
    });
    speciesHead.target = "rt.SharedArrayBuffer.@@species";
    b.fn("rt.SharedArrayBuffer.species.fn.code", 40, (a) => {
        a.load("rdx", slot(80));
        for (const offset of [0, 8]) {
            a.load("rax", { base: "rdx", disp: offset });
            a.store({ base: "rcx", disp: offset }, "rax");
        }
    });
    emitNativeFunction(
        b,
        "rt.sharedArrayBufferByteLength.fn",
        "get byteLength",
        0,
    );
    const property = new Uint8Array(P.size);
    property[P.attributes] = A.accessor | A.configurable;
    property[P.getter] = 5;
    b.bundle.fragments.push(
        stringLiteral(
            "rt.sharedarraybufferPrototype.byteLength.key",
            "byteLength",
        ),
    );
    const head = prototype.fixups.find((f) => f.offset === O.properties);
    b.bundle.fragments.push({
        name: "rt.sharedarraybufferPrototype.byteLength",
        section: ".data",
        alignment: 8,
        bytes: property,
        symbols: {},
        fixups: [
            ...(head
                ? [
                      {
                          offset: P.next,
                          kind: "va64" as const,
                          target: head.target,
                          addend: 0,
                      },
                  ]
                : []),
            {
                offset: P.key,
                kind: "va64",
                target: "rt.sharedarraybufferPrototype.byteLength.key",
                addend: 0,
            },
            {
                offset: P.getter + 8,
                kind: "va64",
                target: "rt.sharedArrayBufferByteLength.fn",
                addend: 0,
            },
        ],
    });
    if (head) head.target = "rt.sharedarraybufferPrototype.byteLength";
    else
        prototype.fixups.push({
            offset: O.properties,
            kind: "va64",
            target: "rt.sharedarraybufferPrototype.byteLength",
            addend: 0,
        });
    b.fn("rt.sharedArrayBufferByteLength.fn.code", 40, (a) => {
        a.load("rdx", slot(80));
        a.load("rax", { base: "rdx" });
        a.cmp("rax", 5);
        failIf(a, "ne", "rt.throwTypeError");
        a.load("rdx", { base: "rdx", disp: 8 });
        a.load("rax", { base: "rdx", disp: O.kind });
        a.cmp("rax", SharedArrayBufferKind);
        failIf(a, "ne", "rt.throwTypeError");
        // A growable buffer refreshes this agent's view of the shared length.
        const fixed = a.unique("fixed"),
            ready = a.unique("ready");
        a.load("rax", { base: "rdx", disp: ArrayBufferLayout.maxByteLength });
        a.test("rax", "rax");
        a.jcc("s", fixed);
        a.load("rax", { base: "rdx", disp: ArrayBufferLayout.bytes });
        a.load("rax", { base: "rax", disp: -SharedLengthHeader });
        a.store({ base: "rdx", disp: ArrayBufferLayout.byteLength }, "rax");
        a.jmp(ready);
        a.label(fixed);
        a.load("rax", { base: "rdx", disp: ArrayBufferLayout.byteLength });
        a.label(ready);
        a.cvtsi2sd("xmm0", "rax");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
    b.fn("rt.SharedArrayBuffer.code", 40, (a) => a.call("rt.throwTypeError"));
    rootedFn(
        b,
        "rt.SharedArrayBuffer.construct",
        168,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
            { kind: "locals", offset: 80, count: 1 },
            { kind: "locals", offset: 128, count: 1 },
        ],
        (a, frame) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            emitBufferConstructLengths(
                a,
                frame,
                "rt.sharedarraybufferPrototype",
            );
            // Allocate/root the wrapper first: a managed allocation failure cannot
            // strand a raw store. HeapAlloc cannot collect or invoke user code.
            a.mov("rcx", ArrayBufferLayout.size);
            a.call("rt.alloc");
            a.mov("r10", HeapKind.object);
            a.store({ base: "rax", disp: H.kind - H.size }, "r10");
            a.mov("r10", SharedArrayBufferKind);
            a.store({ base: "rax", disp: O.kind }, "r10");
            a.mov("r10", 5);
            a.store(slot(128), "r10");
            a.store(slot(136), "rax");
            a.load("rax", slot(72));
            a.store(slot(112), "rax");
            const fixed = a.unique("fixed");
            a.load("rax", slot(104));
            a.test("rax", "rax");
            a.jcc("s", fixed);
            a.store(slot(112), "rax");
            a.label(fixed);
            a.load("r8", slot(112));
            a.add("r8", S.size);
            a.load("rcx", { rip: "rt.heap" });
            a.mov("rdx", 8);
            a.callImport("HeapAlloc");
            a.test("rax", "rax");
            failIf(a, "e");
            a.mov("r10", 1);
            a.store({ base: "rax", disp: S.owners }, "r10");
            a.load("r10", slot(112));
            a.store({ base: "rax", disp: S.capacity }, "r10");
            a.lea("r10", { rip: "rt.sharedArrayBufferBytes" });
            a.store({ base: "rax", disp: S.accounting }, "r10");
            a.add("rax", S.size);
            if (b.gcProfile) {
                a.load("r10", slot(112));
                a.atomicXadd({ rip: "rt.gcProfileSharedCapacity" }, "r10", 64);
                a.load("r10", slot(112));
                a.add("r10", S.size);
                a.atomicXadd({ rip: "rt.gcProfileSharedBytes" }, "r10", 64);
            }
            a.store(slot(64), "rax");
            a.load("r10", slot(72));
            a.store({ base: "rax", disp: -SharedLengthHeader }, "r10");
            // Count the reserved data once, independently of wrapper count.
            a.load("r10", slot(112));
            a.atomicXadd({ rip: "rt.sharedArrayBufferBytes" }, "r10", 64);
            a.load("r8", slot(112));
            a.load("rdx", slot(64));
            a.mov("r10", 0);
            const fill = a.unique("fill"),
                filled = a.unique("filled");
            a.label(fill);
            a.test("r8", "r8");
            a.jcc("e", filled);
            a.store({ base: "rdx" }, "r10", 8);
            a.add("rdx", 1);
            a.sub("r8", 1);
            a.jmp(fill);
            a.label(filled);
            a.load("rax", slot(136));
            a.mov("r10", 0);
            for (const offset of [O.properties, O.length, O.shape, O.flags])
                a.store({ base: "rax", disp: offset }, "r10");
            selectNativeConstructPrototype(
                a,
                frame,
                "rt.sharedarraybufferPrototype",
            );
            a.store({ base: "rax", disp: O.prototype }, "r10");
            a.load("r10", slot(64));
            a.store({ base: "rax", disp: ArrayBufferLayout.bytes }, "r10");
            a.load("r10", slot(72));
            a.store({ base: "rax", disp: ArrayBufferLayout.byteLength }, "r10");
            a.mov("r10", 0);
            a.store({ base: "rax", disp: ArrayBufferLayout.detached }, "r10");
            a.load("r10", slot(104));
            a.store(
                { base: "rax", disp: ArrayBufferLayout.maxByteLength },
                "r10",
            );
            a.load("rcx", slot(40));
            a.mov("r10", 5);
            a.store({ base: "rcx" }, "r10");
            a.store({ base: "rcx", disp: 8 }, "rax");
        },
    );
}
