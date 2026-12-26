import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { emitShapeGuard } from "./shapes.js";
import { bumpEpochIfPrototype } from "./property-cache.js";
import { FieldCacheLayout, fieldCacheEvents } from "./read-cache-layout.js";
import { rootedFn } from "./root-scope.js";
import {
    DescriptorLayout as D,
    DescriptorFields as F,
} from "./descriptor-layout.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
    ObjectFlags as OF,
} from "./object-layout.js";
import { HeapLayout as H, HeapKind } from "./heap-layout.js";
import { CellTag } from "./environment-layout.js";
import { emitDescriptorValidation } from "./descriptor-validation.js";
import { prependFunctionBuiltin } from "./function-builtin.js";
import { TypedArrayKind, TypedArrayLayout } from "./typed-array.js";
import { ArrayBufferLayout } from "./array-buffer.js";
import { ProxyKind } from "./proxy.js";
import { MapEntryLayout } from "./map.js";
import { emitViewCheck } from "./view-bounds.js";

// RCX receiver, RDX literal key, R8 evaluated value (all Value*), R9 site.
// Only absence on this exact shape licenses an ordinary own definition.
// Neither an inherited property nor the prototype chain participates.
function emitDefineFieldCached(b: RuntimeBuilder): void {
    const L = FieldCacheLayout;
    rootedFn(
        b,
        "rt.defineFieldCached",
        88,
        [
            { kind: "value", register: "rcx" },
            { kind: "value", register: "rdx" },
            { kind: "value", register: "r8" },
        ],
        (a) => {
            const slow = a.unique("slow"),
                install = a.unique("install"),
                done = a.unique("done");
            type Event = (typeof fieldCacheEvents)[number];
            const count = (event: Event) => {
                if (b.propertyCache.diagnostics)
                    a.incrementMemory({
                        base: "r9",
                        disp: L.size + 8 * fieldCacheEvents.indexOf(event),
                    });
            };
            const reasons = new Map<string, Event>();
            const fallback = (event: Event) => {
                if (!b.propertyCache.diagnostics) return slow;
                const label = a.unique(event);
                reasons.set(label, event);
                return label;
            };
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            a.store(slot(64), "r9");
            a.load("rax", { base: "rcx" });
            a.cmp("rax", 5);
            a.jcc("ne", fallback("nonObject"));
            a.load("r11", { base: "rcx", disp: 8 });
            a.load("rax", { base: "r11", disp: O.kind });
            a.test("rax", "rax");
            a.jcc("ne", fallback("exotic"));
            a.load("rax", { base: "r11", disp: O.flags });
            a.and("rax", OF.nonExtensible);
            a.test("rax", "rax");
            a.jcc("ne", fallback("nonExtensible"));
            a.load("rcx", { base: "r11", disp: O.shape });
            a.test("rcx", "rcx");
            a.jcc("e", fallback("dictionary"));
            for (const offset of [0, L.entry]) {
                const next = a.unique("next");
                a.load("rax", { base: "r9", disp: offset + L.from });
                a.cmp("rcx", "rax");
                a.jcc("ne", next);
                count("hit");
                a.load("rdx", { base: "r9", disp: offset + L.to });
                a.jmp(install);
                a.label(next);
            }
            // No callbacks between validating absence and installing the child.
            count("miss");
            a.store(slot(72), "rcx");
            a.load("rdx", { base: "rdx", disp: 8 });
            a.call("rt.shapeLookup");
            a.test("rax", "rax");
            a.jcc("ns", fallback("own"));
            a.load("rcx", slot(72));
            a.load("rdx", slot(48));
            a.load("rdx", { base: "rdx", disp: 8 });
            a.call("rt.shapeTransition");
            a.test("rax", "rax");
            a.jcc("e", fallback("transitionLimit"));
            a.load("r9", slot(64));
            for (const field of [L.from, L.to]) {
                a.load("r10", { base: "r9", disp: field });
                a.store({ base: "r9", disp: L.entry + field }, "r10");
            }
            a.load("r10", slot(72));
            a.store({ base: "r9", disp: L.from }, "r10");
            a.store({ base: "r9", disp: L.to }, "rax");
            a.mov("rdx", "rax");
            a.label(install);
            a.load("rcx", slot(40));
            a.load("rcx", { base: "rcx", disp: 8 });
            bumpEpochIfPrototype(a, "rcx");
            a.load("r8", slot(56));
            a.call("rt.shapeInstall");
            a.jmp(done);
            for (const [label, reason] of reasons) {
                a.label(label);
                a.load("r9", slot(64));
                count(reason);
                a.jmp(slow);
            }
            a.label(slow);
            a.load("rcx", slot(40));
            a.load("rdx", slot(48));
            a.load("r8", slot(56));
            a.call("rt.defineField");
            a.label(done);
        },
    );
}

export function emitDefineProperty(b: RuntimeBuilder): void {
    emitDefineFieldCached(b);
    emitDescriptorValidation(b);
    prependFunctionBuiltin(
        b,
        "rt.objectDefineProperty",
        "defineProperty",
        3,
        "rt.Object",
    );
    rootedFn(
        b,
        "rt.objectDefineProperty.code",
        232,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
            { kind: "locals", offset: 64, count: 10 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            for (const i of [0, 1, 2]) {
                const absent = a.unique("absent");
                a.load("rax", slot(48));
                a.cmp("rax", i);
                a.jcc("be", absent);
                a.load("r8", slot(56));
                for (const n of [0, 8]) {
                    a.load("rax", { base: "r8", disp: 16 * i + n });
                    a.store(slot(64 + 16 * i + n), "rax");
                }
                a.label(absent);
            }
            a.load("rax", slot(64));
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            // A Number key stays a Number: its conversion has no side effects and
            // rt.defineOwnProperty takes the element fast path for it (and converts
            // it itself otherwise), so defineProperty(array, array.length, ...)
            // does not format and re-parse the index.
            {
                const keyReady = a.unique("keyReady");
                a.load("rax", slot(80));
                a.cmp("rax", 3);
                a.jcc("ne", "rt.objectDefineProperty.convertKey");
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + n));
                    a.store(slot(112 + n), "rax");
                }
                a.jmp(keyReady);
                a.label("rt.objectDefineProperty.convertKey");
                a.lea("rcx", slot(112));
                a.lea("rdx", slot(80));
                a.call("rt.toPropertyKey");
                a.label(keyReady);
            }
            a.lea("rcx", slot(128));
            a.lea("rdx", slot(96));
            a.call("rt.toPropertyDescriptor");
            a.lea("rcx", slot(64));
            a.lea("rdx", slot(112));
            a.lea("r8", slot(128));
            a.call("rt.defineOwnProperty");
            a.test("rax", "rax");
            failIf(a, "e", "rt.throwTypeError");
            a.load("rcx", slot(40));
            for (const n of [0, 8]) {
                a.load("rax", slot(64 + n));
                a.store({ base: "rcx", disp: n }, "rax");
            }
        },
    );
    // RCX object, RDX property key, R8 value: CreateDataPropertyOrThrow, as a
    // class field definition (DefineField) needs it.
    rootedFn(
        b,
        "rt.defineField",
        248,
        [
            { kind: "value", register: "rcx" },
            { kind: "value", register: "rdx" },
            { kind: "value", register: "r8" },
            { kind: "locals", offset: 112, count: 6 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.mov("rax", 2);
            for (const offset of [D.enumerable, D.configurable, D.writable])
                a.store(slot(112 + offset), "rax");
            a.mov("rax", 1);
            for (const offset of [D.enumerable, D.configurable, D.writable])
                a.store(slot(112 + offset + 8), "rax");
            for (const offset of [0, 8]) {
                a.load("rax", { base: "r8", disp: offset });
                a.store(slot(112 + D.value + offset), "rax");
            }
            a.mov("rax", F.data);
            a.store(slot(112 + D.present), "rax");
            a.load("rcx", slot(40));
            a.load("rdx", slot(48));
            a.lea("r8", slot(112));
            a.call("rt.defineOwnProperty");
            a.test("rax", "rax");
            failIf(a, "e", "rt.throwTypeError");
        },
    );
    // Private fields and methods (class elements): the private name is a
    // WeakMap from each object that has the element to its value (a method's
    // brand maps to the method). RCX result, RDX object, R8 name -> the value;
    // TypeError when the object does not have it.
    b.fn("rt.privateGet", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("rax", { base: "rdx" });
        a.cmp("rax", 5);
        failIf(a, "ne", "rt.throwTypeError");
        a.load("rcx", { base: "r8", disp: 8 });
        a.call("rt.mapFind");
        a.test("rax", "rax");
        failIf(a, "e", "rt.throwTypeError");
        a.load("rcx", slot(40));
        for (const n of [0, 8]) {
            a.load("r10", { base: "rax", disp: MapEntryLayout.value + n });
            a.store({ base: "rcx", disp: n }, "r10");
        }
    });
    // RCX object, RDX name, R8 value: writes a private field.
    b.fn("rt.privateSet", 56, (a) => {
        a.store(slot(40), "r8");
        a.load("rax", { base: "rcx" });
        a.cmp("rax", 5);
        failIf(a, "ne", "rt.throwTypeError");
        a.mov("r10", "rcx");
        a.load("rcx", { base: "rdx", disp: 8 });
        a.mov("rdx", "r10");
        a.call("rt.mapFind");
        a.test("rax", "rax");
        failIf(a, "e", "rt.throwTypeError");
        a.load("r8", slot(40));
        for (const n of [0, 8]) {
            a.load("r10", { base: "r8", disp: n });
            a.store({ base: "rax", disp: MapEntryLayout.value + n }, "r10");
        }
    });
    // RCX complete record -> RAX compact property attributes.
    b.fn("rt.descriptorAttributes", 40, (a) => {
        a.load("rax", { base: "rcx", disp: D.enumerable + 8 });
        a.shl("rax", 1);
        a.load("r10", { base: "rcx", disp: D.configurable + 8 });
        a.shl("r10", 2);
        a.or("rax", "r10");
        a.load("r10", { base: "rcx", disp: D.present });
        a.and("r10", F.get | F.set);
        a.test("r10", "r10");
        const data = a.unique("data"),
            done = a.unique("done");
        a.jcc("e", data);
        a.or("rax", A.accessor);
        a.jmp(done);
        a.label(data);
        a.load("r10", { base: "rcx", disp: D.writable + 8 });
        a.or("rax", "r10");
        a.label(done);
    });
    // Target/key are stable Values; partial descriptor is initialized. Array
    // length normalization may call JS, so all records and temporaries are roots.
    rootedFn(
        b,
        "rt.defineOwnProperty",
        280,
        [
            { kind: "value", register: "rcx" },
            { kind: "value", register: "rdx" },
            { kind: "range", register: "r8", count: 6 },
            { kind: "locals", offset: 80, count: 6 },
            { kind: "locals", offset: 184, count: 1 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            a.load("rax", { base: "rcx", disp: 8 });
            a.store(slot(64), "rax");
            {
                const object = a.unique("object");
                a.load("r10", { base: "rcx" });
                a.cmp("r10", 5);
                a.jcc("ne", object);
                a.load("r10", slot(64));
                emitShapeGuard(a, "r10");
                a.label(object);
            }
            // A Number key (rt.arrayIndexKey) with a complete ordinary data descriptor
            // is CreateDataProperty of an element: the indexed fast path creates it
            // when the object is a plain extensible array or object; otherwise the key
            // is converted and defined like any other.
            {
                const convert = a.unique("convert"),
                    converted = a.unique("converted"),
                    numberDone = a.unique("numberDone");
                a.load("rax", { base: "rdx" });
                a.cmp("rax", 3);
                a.jcc("ne", converted);
                a.load("rax", { base: "r8", disp: D.present });
                a.cmp("rax", F.data);
                a.jcc("ne", convert);
                for (const offset of [
                    D.enumerable,
                    D.configurable,
                    D.writable,
                ]) {
                    a.load("rax", { base: "r8", disp: offset });
                    a.cmp("rax", 2);
                    a.jcc("ne", convert);
                    a.load("rax", { base: "r8", disp: offset + 8 });
                    a.cmp("rax", 1);
                    a.jcc("ne", convert);
                }
                a.lea("r8", { base: "r8", disp: D.value });
                a.mov("r9", 1);
                a.call("rt.arraySetFast");
                a.test("rax", "rax");
                a.jcc("e", convert);
                a.mov("rax", 1);
                a.jmp("rt.defineOwnProperty.done");
                a.label(convert);
                a.lea("rcx", slot(184));
                a.load("rdx", slot(48));
                a.call("rt.toPropertyKey");
                a.lea("rax", slot(184));
                a.store(slot(48), "rax");
                a.load("rcx", slot(40));
                a.load("rdx", slot(48));
                a.load("r8", slot(56));
                a.load("rax", { base: "rcx", disp: 8 });
                a.label(converted);
                a.load("rax", { base: "rcx", disp: 8 });
            }
            a.load("r10", { base: "rax", disp: O.kind });
            const ordinaryDefine = a.unique("ordinaryDefine");
            a.cmp("r10", ProxyKind);
            a.jcc("ne", ordinaryDefine);
            a.load("rcx", slot(40));
            a.load("rdx", slot(48));
            a.load("r8", slot(56));
            a.call("rt.proxyDefineOwnProperty");
            const proxyDone = a.unique("proxyDone");
            a.jmp(proxyDone);
            a.label(ordinaryDefine);
            a.mov("r10", -1);
            a.store(slot(72), "r10");
            a.mov("r10", 0);
            a.store(slot(224), "r10");
            const lookup = a.unique("lookup"),
                index = a.unique("index"),
                typed = a.unique("typed"),
                no = a.unique("no"),
                yes = a.unique("yes"),
                done = a.unique("done");
            a.load("rax", { base: "rax", disp: O.kind });
            a.cmp("rax", TypedArrayKind);
            a.jcc("e", typed);
            a.cmp("rax", 1);
            a.jcc("ne", lookup);
            a.load("rcx", { base: "rdx", disp: 8 });
            a.lea("rdx", { rip: "rt.str.length" });
            a.call("rt.compareStrings");
            a.test("rax", "rax");
            a.jcc("ne", index);
            a.mov("rax", 1);
            a.store(slot(224), "rax");
            a.load("r8", slot(56));
            a.load("rax", { base: "r8", disp: D.present });
            a.and("rax", F.value);
            a.test("rax", "rax");
            a.jcc("e", lookup);
            a.lea("rcx", slot(184));
            a.lea("rdx", { base: "r8", disp: D.value });
            a.call("rt.normalizeArrayLength");
            a.load("r8", slot(56));
            for (const n of [0, 8]) {
                a.load("rax", slot(184 + n));
                a.store({ base: "r8", disp: D.value + n }, "rax");
            }
            a.jmp(lookup);
            a.label(index);
            a.load("rcx", slot(48));
            a.load("rcx", { base: "rcx", disp: 8 });
            a.call("rt.arrayIndex");
            a.store(slot(72), "rax");
            a.cmp("rax", -1);
            a.jcc("e", lookup);
            a.load("r10", slot(64));
            a.load("r11", { base: "r10", disp: O.length });
            a.cmp("rax", "r11");
            a.jcc("b", lookup);
            a.load("r10", { base: "r10", disp: O.flags });
            a.and("r10", OF.lengthReadonly);
            a.test("r10", "r10");
            a.jcc("ne", no);
            a.jmp(lookup);
            a.label(typed);
            a.load("rcx", slot(48));
            a.load("rcx", { base: "rcx", disp: 8 });
            a.call("rt.typedArrayNumericIndex");
            a.cmp("rax", -1);
            a.jcc("e", lookup);
            a.cmp("rax", -2);
            a.jcc("e", no);
            a.load("r10", slot(64));
            emitViewCheck(a, "r10");
            a.test("r11", "r11");
            a.jcc("ne", no);
            a.load("r11", { base: "r10", disp: TypedArrayLayout.length });
            a.cmp("rax", "r11");
            a.jcc("ae", no);
            a.store(slot(208), "rax");
            a.load("r8", slot(56));
            a.load("rax", { base: "r8", disp: D.present });
            a.and("rax", F.get | F.set);
            a.test("rax", "rax");
            a.jcc("ne", no);
            for (const [field, flag] of [
                [D.configurable, F.configurable],
                [D.enumerable, F.enumerable],
                [D.writable, F.writable],
            ] as const) {
                const allowed = a.unique("allowed");
                a.load("rax", { base: "r8", disp: D.present });
                a.and("rax", flag);
                a.test("rax", "rax");
                a.jcc("e", allowed);
                a.load("rax", { base: "r8", disp: field + 8 });
                a.test("rax", "rax");
                a.jcc("e", no);
                a.label(allowed);
            }
            a.load("rax", { base: "r8", disp: D.present });
            a.and("rax", F.value);
            a.test("rax", "rax");
            a.jcc("e", yes);
            const regularByte = a.unique("regularByte"),
                floating = a.unique("floating"),
                bigint = a.unique("bigint"),
                byteReady = a.unique("byteReady");
            a.load("r10", slot(64));
            a.load("rax", { base: "r10", disp: TypedArrayLayout.elementType });
            if (b.float16) {
                a.cmp("rax", 12);
                a.jcc("e", floating);
            }
            a.cmp("rax", 10);
            a.jcc("ae", bigint);
            a.cmp("rax", 8);
            a.jcc("ae", floating);
            a.cmp("rax", 3);
            a.jcc("ne", regularByte);
            a.lea("rcx", { base: "r8", disp: D.value });
            a.call("rt.toUint8Clamp");
            a.jmp(byteReady);
            a.label(bigint);
            a.lea("rdx", { base: "r8", disp: D.value });
            a.call("rt.bigintToUint64");
            a.jmp(byteReady);
            a.label(floating);
            a.lea("rcx", slot(240));
            a.lea("rdx", { base: "r8", disp: D.value });
            a.call("rt.toNumber");
            a.movsd("xmm0", slot(248));
            a.load("r10", slot(64));
            a.load("r10", { base: "r10", disp: TypedArrayLayout.elementType });
            if (b.float16) {
                const single = a.unique("single");
                a.cmp("r10", 12);
                a.jcc("ne", single);
                a.call("rt.float16FromDouble");
                a.jmp(byteReady);
                a.label(single);
            }
            a.cmp("r10", 8);
            const rawFloat = a.unique("rawFloat");
            a.jcc("ne", rawFloat);
            a.cvtsd2ss("xmm0", "xmm0");
            a.label(rawFloat);
            a.movqFromXmm("rax", "xmm0");
            a.jmp(byteReady);
            a.label(regularByte);
            a.lea("rcx", { base: "r8", disp: D.value });
            a.call("rt.toInt32");
            a.load("r10", slot(64));
            a.load("r10", { base: "r10", disp: TypedArrayLayout.elementType });
            const mask16 = a.unique("mask16"),
                mask32 = a.unique("mask32");
            a.cmp("r10", 4);
            a.jcc("ae", mask16);
            a.and("rax", 255);
            a.jmp(byteReady);
            a.label(mask16);
            a.cmp("r10", 6);
            a.jcc("ae", mask32);
            a.and("rax", 65535);
            a.jmp(byteReady);
            a.label(mask32);
            a.mov("r10", 0xffffffffn);
            a.and("rax", "r10");
            a.label(byteReady);
            a.store(slot(200), "rax");
            a.load("r10", slot(64));
            a.load("rax", slot(208));
            a.load("r11", { base: "r10", disp: TypedArrayLayout.elementType });
            const byteAddress = a.unique("byteAddress"),
                wordAddress = a.unique("wordAddress"),
                doubleAddress = a.unique("doubleAddress");
            if (b.float16) {
                a.cmp("r11", 12);
                a.jcc("e", wordAddress);
            }
            a.cmp("r11", 4);
            a.jcc("b", byteAddress);
            a.cmp("r11", 6);
            a.jcc("b", wordAddress);
            a.cmp("r11", 9);
            a.jcc("ae", doubleAddress);
            a.shl("rax", 2);
            a.jmp(byteAddress);
            a.label(doubleAddress);
            a.shl("rax", 3);
            a.jmp(byteAddress);
            a.label(wordAddress);
            a.shl("rax", 1);
            a.label(byteAddress);
            a.load("r11", { base: "r10", disp: TypedArrayLayout.byteOffset });
            a.add("rax", "r11");
            // Detached by the value conversion: TypedArraySetElement ignores the write and [[DefineOwnProperty]] succeeds (ES2021+).
            emitViewCheck(a, "r10");
            a.test("r11", "r11");
            a.jcc("ne", yes);
            a.load("rdx", { base: "r10", disp: TypedArrayLayout.buffer });
            a.load("rdx", { base: "rdx", disp: ArrayBufferLayout.bytes });
            a.add("rdx", "rax");
            a.load("rax", slot(200));
            a.load("r10", { base: "r10", disp: TypedArrayLayout.elementType });
            const storeByte = a.unique("storeByte"),
                storeWord = a.unique("storeWord"),
                storeDouble = a.unique("storeDouble");
            if (b.float16) {
                a.cmp("r10", 12);
                a.jcc("e", storeWord);
            }
            a.cmp("r10", 4);
            a.jcc("b", storeByte);
            a.cmp("r10", 6);
            a.jcc("b", storeWord);
            a.cmp("r10", 9);
            a.jcc("ae", storeDouble);
            a.store({ base: "rdx" }, "rax", 32);
            a.jmp(yes);
            a.label(storeDouble);
            a.store({ base: "rdx" }, "rax", 64);
            a.jmp(yes);
            a.label(storeWord);
            a.store({ base: "rdx" }, "rax", 16);
            a.jmp(yes);
            a.label(storeByte);
            a.store({ base: "rdx" }, "rax", 8);
            a.jmp(yes);
            a.label(lookup);
            a.lea("rcx", slot(80));
            a.load("rdx", slot(40));
            a.load("r8", slot(48));
            a.call("rt.getOwnDescriptor");
            a.load("rcx", slot(56));
            a.lea("rdx", slot(80));
            a.load("r8", slot(64));
            a.load("r8", { base: "r8", disp: O.flags });
            a.and("r8", OF.nonExtensible);
            a.xor("r8", 1);
            a.call("rt.validateDescriptor");
            a.test("rax", "rax");
            a.jcc("e", no);
            a.load("rax", slot(224));
            a.test("rax", "rax");
            const nonLength = a.unique("nonLength");
            a.jcc("e", nonLength);
            a.load("rcx", slot(64));
            a.lea("rdx", slot(80));
            a.call("rt.applyArrayLength");
            a.jmp(done);
            a.label(nonLength);
            a.load("rcx", slot(40));
            a.load("rdx", slot(48));
            a.load("rdx", { base: "rdx", disp: 8 });
            a.call("rt.isStringOwn");
            a.test("rax", "rax");
            a.jcc("ne", yes);
            a.lea("rcx", slot(80));
            a.call("rt.descriptorAttributes");
            a.store(slot(200), "rax");
            a.load("rcx", slot(64));
            a.load("rdx", slot(48));
            a.load("rdx", { base: "rdx", disp: 8 });
            a.call("rt.findGlobalBinding");
            a.test("rax", "rax");
            const ordinary = a.unique("ordinary");
            a.jcc("e", ordinary);
            a.mov("r11", "rax");
            a.load("rax", slot(200));
            a.store({ base: "rdx" }, "rax");
            for (const n of [0, 8]) {
                a.load("rax", slot(80 + D.value + n));
                a.store({ base: "r11", disp: n }, "rax");
            }
            a.jmp(yes);
            a.label(ordinary);
            a.load("rcx", slot(64));
            a.load("rdx", slot(48));
            a.load("rdx", { base: "rdx", disp: 8 });
            a.call("rt.findOwnProperty");
            a.test("rax", "rax");
            const node = a.unique("node");
            a.jcc("ne", node);
            a.load("rcx", slot(64));
            a.call("rt.allocPropertyNode");
            a.mov("r10", 0);
            for (const n of [
                P.value,
                P.value + 8,
                P.getter,
                P.getter + 8,
                P.setter,
                P.setter + 8,
            ])
                a.store({ base: "rax", disp: n }, "r10");
            a.load("r10", slot(64));
            a.load("r11", { base: "r10", disp: O.properties });
            a.store({ base: "rax", disp: P.next }, "r11");
            a.store({ base: "r10", disp: O.properties }, "rax");
            a.load("r10", slot(48));
            a.load("r10", { base: "r10", disp: 8 });
            a.store({ base: "rax", disp: P.key }, "r10");
            a.load("rcx", slot(64));
            a.mov("rdx", "rax");
            a.call("rt.propIndexAdd");
            a.label(node);
            a.store(slot(208), "rax");
            a.load("r10", slot(64));
            bumpEpochIfPrototype(a, "r10");
            a.load("rax", slot(208));
            a.load("r10", slot(200));
            a.store({ base: "rax", disp: P.attributes }, "r10");
            a.and("r10", A.accessor);
            a.test("r10", "r10");
            const accessor = a.unique("accessor"),
                stored = a.unique("stored"),
                copyData = a.unique("copyData"),
                clearMethods = a.unique("clearMethods");
            a.jcc("ne", accessor);
            a.load("r10", { base: "rax", disp: P.value });
            a.cmp("r10", CellTag);
            a.jcc("ne", copyData);
            // Mapped arguments update the parameter first. Readonly then disconnects it.
            a.lea("rcx", { base: "rax", disp: P.value });
            a.lea("rdx", slot(80 + D.value));
            a.call("rt.writeCell");
            a.load("rax", slot(80 + D.writable + 8));
            a.test("rax", "rax");
            a.jcc("ne", clearMethods);
            a.label(copyData);
            a.load("r11", slot(208));
            for (const n of [0, 8]) {
                a.load("rax", slot(80 + D.value + n));
                a.store({ base: "r11", disp: P.value + n }, "rax");
            }
            a.label(clearMethods);
            a.load("r11", slot(208));
            a.mov("rax", 0);
            for (const n of [P.getter, P.getter + 8, P.setter, P.setter + 8])
                a.store({ base: "r11", disp: n }, "rax");
            a.jmp(stored);
            a.label(accessor);
            a.load("r11", slot(208));
            a.mov("rax", 0);
            a.store({ base: "r11", disp: P.value }, "rax");
            a.store({ base: "r11", disp: P.value + 8 }, "rax");
            for (const [field, offset] of [
                [D.get, P.getter],
                [D.set, P.setter],
            ])
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + field! + n));
                    a.store({ base: "r11", disp: offset! + n }, "rax");
                }
            a.label(stored);
            a.load("rax", slot(72));
            a.cmp("rax", -1);
            a.jcc("e", yes);
            a.load("r10", slot(64));
            a.load("r11", { base: "r10", disp: O.length });
            a.cmp("rax", "r11");
            a.jcc("b", yes);
            a.add("rax", 1);
            a.store({ base: "r10", disp: O.length }, "rax");
            a.label(yes);
            a.mov("rax", 1);
            a.jmp(done);
            a.label(no);
            a.mov("rax", 0);
            a.label(done);
            a.label(proxyDone);
            a.label("rt.defineOwnProperty.done");
        },
    );
}
