import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { selectNativeConstructPrototype } from "./constructor-prototype.js";
import { rootedFn } from "./root-scope.js";
import { HeapKind, HeapLayout as H } from "./heap-layout.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import { emitNativeFunction } from "./function-builtin.js";
import { stringLiteral } from "./value.js";
import {
    ArrayBufferLayout,
    SharedArrayBufferKind,
    SharedLengthHeader,
} from "./array-buffer-layout.js";
import { emitBufferConstructLengths } from "./array-buffer.js";

export { SharedArrayBufferKind };
export const sharedArrayBufferRoots = [
    "rt.sharedArrayBufferByteLength.fn",
    "rt.SharedArrayBuffer.species.fn",
];
export const sharedArrayBufferPropertyRoots = [
    "rt.sharedarraybufferPrototype.byteLength",
    "rt.sharedarraybufferPrototype.@@toStringTag",
    "rt.SharedArrayBuffer.@@species",
    ...sharedArrayBufferRoots.flatMap((name) => [
        name + ".name",
        name + ".length",
    ]),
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
    b.data("rt.sharedArrayBufferBytes", new Uint8Array(8), ".data");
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
            // Shared backing stores live outside the GC heap: other agents may alias
            // them, so they are zero-initialized raw blocks that are never reclaimed.
            // A growable buffer reserves its maximum after the shared length word.
            a.load("rax", slot(72));
            a.store(slot(112), "rax");
            a.mov("rax", 0);
            a.store(slot(120), "rax");
            const fixed = a.unique("fixed");
            a.load("rax", slot(104));
            a.test("rax", "rax");
            a.jcc("s", fixed);
            a.store(slot(112), "rax");
            a.mov("rax", SharedLengthHeader);
            a.store(slot(120), "rax");
            a.label(fixed);
            a.load("r8", slot(112));
            a.load("rax", slot(120));
            a.add("r8", "rax");
            a.add("r8", 8);
            a.load("rcx", { rip: "rt.heap" });
            a.mov("rdx", 8);
            a.callImport("HeapAlloc");
            a.test("rax", "rax");
            failIf(a, "e");
            if (b.gcProfile) {
                a.load("r10", slot(112));
                a.atomicXadd({ rip: "rt.gcProfileSharedCapacity" }, "r10", 64);
                a.load("r10", slot(112));
                a.addMemory("r10", slot(120));
                a.add("r10", 8);
                a.atomicXadd({ rip: "rt.gcProfileSharedBytes" }, "r10", 64);
            }
            a.load("r10", slot(120));
            a.add("rax", "r10");
            a.store(slot(64), "rax");
            const noHeader = a.unique("noHeader");
            a.test("r10", "r10");
            a.jcc("e", noHeader);
            a.load("r10", slot(72));
            a.store({ base: "rax", disp: -SharedLengthHeader }, "r10");
            a.label(noHeader);
            // Shared backing allocations outlive their GC owners and agent aliases.
            // Count successfully allocated requested bytes independently of GC headers.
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
            a.mov("rcx", ArrayBufferLayout.size);
            a.call("rt.alloc");
            a.mov("r10", HeapKind.object);
            a.store({ base: "rax", disp: H.kind - H.size }, "r10");
            a.mov("r10", SharedArrayBufferKind);
            a.store({ base: "rax", disp: O.kind }, "r10");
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
