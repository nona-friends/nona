import { emitGcMark } from "./gc-mark.js";
import { gcProfileStamp } from "./gc-profile-clock.js";
import { strictRoots, strictPropertyRoots } from "./strict.js";
import { errorRoots, errorPropertyRoots } from "./errors.js";
import { integrityRoots, integrityPropertyRoots } from "./object-integrity.js";
import {
    collectionRoots,
    collectionPropertyRoots,
} from "./object-collections.js";
import { dateRoots, datePropertyRoots } from "./date.js";
import {
    RegExpKind,
    RegExpLayout,
    regexpRoots,
    regexpPropertyRoots,
} from "./regexp.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout,
    arrayBufferRoots,
    arrayBufferPropertyRoots,
} from "./array-buffer.js";
import {
    SharedArrayBufferKind,
    sharedArrayBufferRoots,
    sharedArrayBufferPropertyRoots,
} from "./shared-array-buffer.js";
import { atomicsRoots, atomicsPropertyRoots } from "./atomics.js";
import {
    MapKind,
    MapLayout,
    MapEntryLayout,
    mapRoots,
    mapPropertyRoots,
} from "./map.js";
import { SetKind, setRoots, setPropertyRoots } from "./set.js";
import {
    SetIteratorKind,
    SetIteratorLayout,
    setIteratorRoots,
    setIteratorPropertyRoots,
} from "./set-iterator.js";
import {
    WeakMapKind,
    WeakSetKind,
    WeakFinalizationLayout,
    weakCollectionRoots,
    weakCollectionPropertyRoots,
} from "./weak-collections.js";
import {
    MapIteratorKind,
    MapIteratorLayout,
    mapIteratorRoots,
    mapIteratorPropertyRoots,
} from "./map-iterator.js";
import {
    DataViewKind,
    DataViewLayout,
    dataViewRoots,
    dataViewPropertyRoots,
} from "./data-view.js";
import {
    TypedArrayKind,
    TypedArrayLayout,
    typedArrayRoots,
    typedArrayPropertyRoots,
} from "./typed-array.js";
import {
    typedArrayProxyRoots,
    typedArrayProxyPropertyRoots,
} from "./typed-array-proxy.js";
import {
    descriptorRoots,
    descriptorPropertyRoots,
} from "./property-descriptors.js";
import {
    inspectionRoots,
    inspectionPropertyRoots,
} from "./object-introspection.js";
import {
    constructorRoots,
    constructorPropertyRoots,
} from "./builtin-constructors.js";
import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { HeapLayout as H, HeapKind, RootLayout as R } from "./heap-layout.js";
import { JsFrame as JF } from "./frame-layout.js";
import { StackMapTable as M } from "./stack-maps.js";
import { ObjectLayout as O, PropertyLayout as P } from "./object-layout.js";
import { ShapeLayout } from "./shapes.js";
import { RopeLayout } from "./strings.js";
import {
    ChunkLayout as C,
    LargeLayout as L,
    FreeKind,
    classCount,
} from "./memory.js";
import { FunctionLayout, FunctionKind } from "./functions.js";
import { ContextLayout } from "./context-switch.js";
import {
    GeneratorKind,
    GeneratorLayout as G,
    generatorRoots,
    generatorPropertyRoots,
} from "./generator.js";
import { asyncRoots, asyncPropertyRoots } from "./async.js";
import {
    PromiseKind,
    PromiseLayout,
    PromiseLists,
    promiseValueSlots,
} from "./promise-layout.js";
import { CellTag, EnvironmentLayout as E } from "./environment-layout.js";
import { BoxKind, BoxLayout } from "./boxing.js";
import { callStaticProperties } from "./function-call.js";
import { tailStagingCapacity } from "./tail-calls.js";
import { applyStaticProperties } from "./function-apply.js";
import { bindStaticProperties } from "./function-bind.js";
import { BoundDataLayout as B } from "./bound-layout.js";
import { sourceStaticProperties } from "./function-source.js";
import { ProxyKind, ProxyLayout, proxyPropertyRoots } from "./proxy.js";
import {
    objectMethodRoots,
    objectMethodPropertyRoots,
} from "./object-methods.js";
import {
    wrapperMethodRoots,
    wrapperMethodPropertyRoots,
} from "./wrapper-methods.js";
import { globalStaticProperties } from "./globals.js";
import { consoleRoots, consolePropertyRoots } from "./console.js";
import { symbolRoots, symbolPropertyRoots } from "./symbols.js";
import {
    IteratorKind,
    iteratorRoots,
    iteratorPropertyRoots,
} from "./iterators.js";
import {
    arrayBuiltinRoots,
    arrayBuiltinPropertyRoots,
} from "./array-builtins.js";
import { arraySpliceRoots, arraySplicePropertyRoots } from "./array-splice.js";
import { arrayOfRoots, arrayOfPropertyRoots } from "./array-of.js";
import { arrayFromRoots, arrayFromPropertyRoots } from "./array-from.js";
import { arrayConcatRoots, arrayConcatPropertyRoots } from "./array-concat.js";
import { arrayFlatRoots, arrayFlatPropertyRoots } from "./array-flat.js";
import { arrayLocaleRoots, arrayLocalePropertyRoots } from "./array-locale.js";
import { arraySortRoots, arraySortPropertyRoots } from "./array-sort.js";
import {
    arrayUnscopablesRoots,
    arrayUnscopablesPropertyRoots,
} from "./array-unscopables.js";
import {
    stringBuiltinRoots,
    stringBuiltinPropertyRoots,
} from "./string-builtins.js";
import {
    numberBuiltinRoots,
    numberBuiltinPropertyRoots,
} from "./number-builtins.js";
import { mathRoots, mathPropertyRoots } from "./math.js";
import {
    float16Roots,
    float16PropertyRoots,
    float16TypedArrayRoots,
    float16TypedArrayPropertyRoots,
} from "./float16.js";
import { jsonRoots, jsonPropertyRoots } from "./json.js";
import { bigintRoots, bigintPropertyRoots } from "./bigint.js";
import { uriRoots, uriPropertyRoots } from "./uri.js";
import { stringSplitRoots, stringSplitPropertyRoots } from "./string-split.js";
import {
    stringNormalizeRoots,
    stringNormalizePropertyRoots,
} from "./string-normalize.js";
import {
    stringLocaleCompareRoots,
    stringLocaleComparePropertyRoots,
} from "./string-locale-compare.js";
import {
    stringReplaceRoots,
    stringReplacePropertyRoots,
} from "./string-replace.js";

/**
 * The next collection runs when the managed heap reaches twice the bytes
 * that survived the last one, and never below this. Every collection marks
 * all live objects, so a small floor made programs that churn short-lived
 * buffers (a server receiving request bodies) collect every few hundred
 * kilobytes of garbage.
 */
import { chunkTrimThreshold, minimumGcThreshold } from "./memory.js";
export { minimumGcThreshold };

/** No allocation and no recursive graph walk. Called only at compiler safepoints. */
/** extraRealms: cloned realms (see codegen realm cloning) whose roots must be marked too. */
export function emitGc(
    b: RuntimeBuilder,
    extraRealms = 0,
    float16 = true,
): void {
    for (const name of [
        "gcGlobals",
        "gcGlobalCount",
        "gcRoots",
        "gcGrey",
        "gcCount",
    ])
        b.data("rt." + name, new Uint8Array(8), ".data");
    // Nonzero once a cloned realm is initialized; the main realm is always live.
    b.data("rt.realmReady", new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]), ".data");

    emitGcMark(b);
    // RCX a JS frame's root record (negative count, see frame-layout.ts): marks
    // the locations the frame's stack map lists for its current return address
    // (stack-maps.ts), then this, new.target and the super receiver. The entry
    // is the last one at or before the return address; none before it means an
    // unrecorded call: every slot is marked, and under GC stress it is a bug.
    b.fn("rt.gcMarkFrame", 104, (a) => {
        const search = a.unique("search"),
            searched = a.unique("searched"),
            missing = a.unique("missing"),
            slots = a.unique("slots"),
            above = a.unique("above"),
            rest = a.unique("rest"),
            done = a.unique("done");
        a.store(slot(40), "rcx");
        a.load("rax", { base: "rcx", disp: R.count });
        a.neg("rax");
        a.store(slot(48), "rax");
        a.load("r8", { base: "rcx", disp: JF.maps - JF.roots });
        a.store(slot(56), "r8");
        a.load("rax", { base: "rcx", disp: -(JF.roots + 8) });
        a.subMemory("rax", { base: "r8", disp: M.code });
        // Binary search for the last entry whose offset is at most RAX: R10 low,
        // R11 high (exclusive), R9 the candidate, RCX the field width in bytes.
        a.load("rcx", { base: "r8", disp: M.fieldWidth }, 8);
        a.mov("r10", 0);
        a.load("r11", { base: "r8", disp: M.count }, 32);
        const entry = (index: "r9", dst: "rdx") => {
            a.mov(dst, index);
            a.imul(dst, "rcx");
            a.add(dst, dst);
            a.add(dst, "r8");
        };
        const field = (dst: "rdx" | "r9", at: "rdx", disp: number) => {
            const narrow = a.unique("narrow"),
                read = a.unique("read");
            a.cmp("rcx", 2);
            a.jcc("e", narrow);
            a.load(dst, { base: at, disp: M.entries + disp }, 32);
            a.jmp(read);
            a.label(narrow);
            a.load(dst, { base: at, disp: M.entries + disp }, 16);
            a.label(read);
        };
        a.label(search);
        a.cmp("r10", "r11");
        a.jcc("ae", searched);
        a.mov("r9", "r10");
        a.add("r9", "r11");
        a.shr("r9", 1);
        entry("r9", "rdx");
        field("rdx", "rdx", 0);
        a.cmp("rdx", "rax");
        a.jcc("a", above);
        a.lea("r10", { base: "r9", disp: 1 });
        a.jmp(search);
        a.label(above);
        a.mov("r11", "r9");
        a.jmp(search);
        // R10 is one past the last entry at or before the offset.
        a.label(searched);
        a.test("r10", "r10");
        a.jcc("e", missing);
        a.lea("r9", { base: "r10", disp: -1 });
        entry("r9", "rdx");
        a.mov("r9", "rcx");
        field("rdx", "rdx", 0);
        a.mov("rcx", "r9");
        // Wait: the map index is the second field of the entry.
        a.mov("rdx", "r10");
        a.sub("rdx", 1);
        a.imul("rdx", "rcx");
        a.add("rdx", "rdx");
        a.add("rdx", "r8");
        a.add("rdx", "rcx");
        field("rdx", "rdx", 0);
        // The bitmap: after the entries, map index times the bitmap bytes.
        a.load("r9", { base: "r8", disp: M.bitmapBytes }, 16);
        a.imul("rdx", "r9");
        a.load("r11", { base: "r8", disp: M.count }, 32);
        a.imul("r11", "rcx");
        a.add("r11", "r11");
        a.add("rdx", "r11");
        a.add("rdx", "r8");
        a.add("rdx", M.entries);
        a.store(slot(64), "rdx");
        a.mov("rax", 0);
        a.store(slot(72), "rax");
        a.label(slots);
        a.load("rax", slot(72));
        a.load("r10", slot(48));
        a.sub("r10", 3);
        a.cmp("rax", "r10");
        a.jcc("ae", rest);
        a.mov("r10", "rax");
        a.shr("r10", 3);
        a.load("r11", slot(64));
        a.add("r11", "r10");
        a.load("r11", { base: "r11" }, 8);
        a.mov("rcx", "rax");
        a.and("rcx", 7);
        a.shr("r11", "cl");
        a.and("r11", 1);
        {
            const skip = a.unique("dead");
            a.jcc("e", skip);
            a.shl("rax", 4);
            a.load("rcx", slot(40));
            a.load("rcx", { base: "rcx", disp: R.values });
            a.add("rcx", "rax");
            a.call("rt.gcMarkValue");
            a.label(skip);
        }
        a.load("rax", slot(72));
        a.add("rax", 1);
        a.store(slot(72), "rax");
        a.jmp(slots);
        a.label(rest);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: R.values });
        a.load("rdx", slot(48));
        a.sub("rdx", 3);
        a.shl("rdx", 4);
        a.add("rcx", "rdx");
        a.mov("rdx", 3);
        a.call("rt.gcMarkRange");
        a.jmp(done);
        a.label(missing);
        a.load("rax", { rip: "rt.gcPoison" });
        a.test("rax", "rax");
        failIf(a, "ne");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: R.values });
        a.load("rdx", slot(48));
        a.call("rt.gcMarkRange");
        a.label(done);
    });
    // May also be called on a suspended generator's saved root head once that
    // generator object is traced. Root records remain resident on its own stack.
    // A negative count marks a compiled function's frame (rt.gcMarkFrame).
    b.fn("rt.gcMarkRootChain", 56, (a) => {
        a.store(slot(40), "rcx");
        const loop = a.unique("loop"),
            done = a.unique("done"),
            frame = a.unique("frame"),
            advance = a.unique("advance");
        a.label(loop);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("rdx", { base: "rax", disp: R.count });
        a.test("rdx", "rdx");
        a.jcc("s", frame);
        a.load("rcx", { base: "rax", disp: R.values });
        a.call("rt.gcMarkRange");
        a.jmp(advance);
        a.label(frame);
        a.mov("rcx", "rax");
        a.call("rt.gcMarkFrame");
        a.label(advance);
        a.load("rax", slot(40));
        a.load("rax", { base: "rax", disp: R.next });
        a.store(slot(40), "rax");
        a.jmp(loop);
        a.label(done);
    });
    b.fn("rt.gcTraceObject", 56, (a) => {
        a.store(slot(40), "rcx");
        a.call("rt.elementsTrace");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.properties });
        a.call("rt.gcMarkProperty");
        // A shaped object (shapes.ts): its inline slots, and the out-of-line
        // value list in ObjectLayout.keys (traced as a value list).
        {
            const unshaped = a.unique("unshaped"),
                loop = a.unique("slotLoop"),
                traced = a.unique("slotsTraced");
            a.load("rcx", slot(40));
            a.load("rax", { base: "rcx", disp: O.shape });
            a.test("rax", "rax");
            a.jcc("e", unshaped);
            a.load("rcx", { base: "rcx", disp: O.keys });
            a.call("rt.gcMarkPointer");
            a.mov("rax", 0);
            a.store(slot(48), "rax");
            a.label(loop);
            a.load("r10", slot(40));
            a.load("r10", { base: "r10", disp: O.shape });
            a.load("r11", { base: "r10", disp: ShapeLayout.count });
            a.load("r10", { base: "r10", disp: ShapeLayout.capacity });
            a.cmp("r11", "r10");
            {
                const fewer = a.unique("fewer");
                a.jcc("b", fewer);
                a.mov("r11", "r10");
                a.label(fewer);
            }
            a.load("rax", slot(48));
            a.cmp("rax", "r11");
            a.jcc("ae", traced);
            a.shl("rax", 4);
            a.load("rcx", slot(40));
            a.add("rcx", "rax");
            a.add("rcx", O.size);
            a.call("rt.gcMarkValue");
            a.load("rax", slot(48));
            a.add("rax", 1);
            a.store(slot(48), "rax");
            a.jmp(loop);
            a.label(traced);
            a.label(unshaped);
        }
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.prototype });
        a.call("rt.gcMarkPointer");
        const done = a.unique("done"),
            box = a.unique("box"),
            iterator = a.unique("iterator"),
            generator = a.unique("generator");
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: O.kind });
        a.cmp("rax", FunctionKind);
        a.jcc("ne", box);
        a.load("rcx", { base: "rcx", disp: FunctionLayout.environment });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: FunctionLayout.bound });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: FunctionLayout.homeObject });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.add("rcx", FunctionLayout.lexicalThis);
        a.call("rt.gcMarkValue");
        a.load("rcx", slot(40));
        a.add("rcx", FunctionLayout.lexicalNewTarget);
        a.call("rt.gcMarkValue");
        a.jmp(done);
        a.label(box);
        a.cmp("rax", BoxKind);
        a.jcc("ne", iterator);
        a.add("rcx", BoxLayout.value);
        a.call("rt.gcMarkValue");
        a.jmp(done);
        a.label(iterator);
        a.cmp("rax", IteratorKind);
        a.jcc("ne", generator);
        a.add("rcx", O.size);
        a.call("rt.gcMarkValue");
        a.jmp(done);
        a.label(generator);
        a.cmp("rax", RegExpKind);
        const notRegExp = a.unique("notRegExp");
        a.jcc("ne", notRegExp);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: RegExpLayout.pattern });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: RegExpLayout.flags });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: RegExpLayout.rejectUnits });
        a.call("rt.gcMarkPointer");
        a.jmp(done);
        a.label(notRegExp);
        const notBuffer = a.unique("notBuffer"),
            traceBuffer = a.unique("traceBuffer");
        a.cmp("rax", ArrayBufferKind);
        a.jcc("e", traceBuffer);
        a.cmp("rax", SharedArrayBufferKind);
        a.jcc("ne", notBuffer);
        // Shared bytes are an owned OS allocation, outside the managed heap.
        a.jmp(done);
        a.label(traceBuffer);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: ArrayBufferLayout.bytes });
        a.call("rt.gcMarkPointer");
        a.jmp(done);
        a.label(notBuffer);
        const notView = a.unique("notView");
        a.cmp("rax", DataViewKind);
        a.jcc("ne", notView);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: DataViewLayout.buffer });
        a.call("rt.gcMarkPointer");
        a.jmp(done);
        a.label(notView);
        const notTyped = a.unique("notTyped");
        a.cmp("rax", TypedArrayKind);
        a.jcc("ne", notTyped);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: TypedArrayLayout.buffer });
        a.call("rt.gcMarkPointer");
        a.jmp(done);
        a.label(notTyped);
        const notProxy = a.unique("notProxy");
        a.cmp("rax", ProxyKind);
        a.jcc("ne", notProxy);
        for (const offset of [ProxyLayout.target, ProxyLayout.handler]) {
            a.load("rcx", slot(40));
            a.add("rcx", offset);
            a.call("rt.gcMarkValue");
        }
        a.jmp(done);
        a.label(notProxy);
        const notPromise = a.unique("notPromise");
        a.cmp("rax", PromiseKind);
        a.jcc("ne", notPromise);
        a.load("rcx", slot(40));
        a.add("rcx", PromiseLayout.value);
        a.mov("rdx", promiseValueSlots);
        a.call("rt.gcMarkRange");
        a.jmp(done);
        a.label(notPromise);
        // Private finalization callbacks are strong during marking. A callback
        // closure that captures its weak target therefore keeps that target live.
        const noFinalization = a.unique("noFinalization");
        a.cmp("rax", WeakMapKind);
        a.jcc("ne", noFinalization);
        a.load("rcx", slot(40));
        a.add("rcx", WeakFinalizationLayout.callback);
        a.call("rt.gcMarkValue");
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: O.kind });
        a.label(noFinalization);
        const notMap = a.unique("notMap"),
            notMapIterator = a.unique("notMapIterator");
        a.cmp("rax", MapKind);
        const traceMapLike = a.unique("traceMapLike");
        a.jcc("e", traceMapLike);
        a.cmp("rax", SetKind);
        a.jcc("e", traceMapLike);
        a.cmp("rax", WeakMapKind);
        a.jcc("e", traceMapLike);
        a.cmp("rax", WeakSetKind);
        a.jcc("ne", notMap);
        a.label(traceMapLike);
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: MapLayout.head });
        a.call("rt.gcMarkPointer");
        a.jmp(done);
        a.label(notMap);
        a.cmp("rax", MapIteratorKind);
        const traceMapIterator = a.unique("traceMapIterator");
        a.jcc("e", traceMapIterator);
        a.cmp("rax", SetIteratorKind);
        a.jcc("ne", notMapIterator);
        a.label(traceMapIterator);
        a.load("rcx", slot(40));
        a.add("rcx", MapIteratorLayout.map);
        a.call("rt.gcMarkValue");
        a.jmp(done);
        a.label(notMapIterator);
        a.cmp("rax", GeneratorKind);
        a.jcc("ne", done);
        for (const offset of [
            G.source,
            G.receiver,
            G.resumeValue,
            G.yieldValue,
            G.returnValue,
        ]) {
            a.load("rcx", slot(40));
            a.add("rcx", offset);
            a.call("rt.gcMarkValue");
        }
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: G.arguments });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: G.context + ContextLayout.roots });
        a.call("rt.gcMarkRootChain");
        a.label(done);
    });
    b.fn("rt.gcTraceEnvironment", 56, (a) => {
        a.load("rax", { base: "rcx", disp: E.count });
        a.store(slot(48), "rax");
        a.add("rcx", E.cells);
        a.store(slot(40), "rcx");
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.label(loop);
        a.load("rax", slot(48));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("rcx", slot(40));
        a.call("rt.gcMarkValue");
        a.load("rax", slot(40));
        a.add("rax", E.entry);
        a.store(slot(40), "rax");
        a.load("rax", slot(48));
        a.sub("rax", 1);
        a.store(slot(48), "rax");
        a.jmp(loop);
        a.label(done);
    });
    const tracePropertyValues = (
        a: import("../backend/machine/context.js").Assembler,
    ) => {
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: P.key });
        if (b.memoryDiagnostics) a.call("rt.memdiag.string");
        a.call("rt.gcMarkPointer");
        // Only string, object, symbol, bigint and cell Values hold a pointer
        // (getters and setters are usually absent).
        for (const offset of [P.value, P.getter, P.setter]) {
            const skip = a.unique("skip"),
                mark = a.unique("mark");
            a.load("rcx", slot(40));
            a.load("rax", { base: "rcx", disp: offset });
            a.cmp("rax", 4);
            a.jcc("b", skip);
            a.cmp("rax", 7);
            a.jcc("be", mark);
            a.cmp("rax", CellTag);
            a.jcc("ne", skip);
            a.label(mark);
            a.load("rcx", { base: "rcx", disp: offset + 8 });
            if (b.memoryDiagnostics) {
                const other = a.unique("notString");
                a.cmp("rax", 4);
                a.jcc("ne", other);
                a.call("rt.memdiag.string");
                a.label(other);
            }
            a.sub("rax", 5);
            a.cmp("rax", 1);
            const general = a.unique("general");
            a.jcc("a", general);
            a.call("rt.gcMarkExactPointer");
            a.jmp(skip);
            a.label(general);
            a.call("rt.gcMarkPointer");
            a.label(skip);
        }
    };
    // Static builtin nodes have no heap header. Their successors can include
    // managed nodes, which enter the normal grey list through gcMarkPointer.
    b.fn("rt.gcTraceProperty", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("rcx", { base: "rcx", disp: P.next });
        a.call("rt.gcMarkPointer");
        tracePropertyValues(a);
    });
    const markProperty = (
        a: import("../backend/machine/context.js").Assembler,
        done: string,
    ) => {
        a.load("r10", { base: "rax", disp: H.marked });
        a.load("r11", { rip: "rt.gcEpoch" });
        a.cmp("r10", "r11");
        a.jcc("e", done);
        if (b.memoryDiagnostics) a.call("rt.memdiag.remember");
        a.store({ base: "rax", disp: H.marked }, "r11");
        // Charge the allocator's exact size, as gcMarkPointer does. Property
        // metadata cannot be a WeakMap/WeakSet key, so it needs no pending wake.
        a.load("r10", { base: "rax", disp: H.bytes });
        a.add("r10", H.size + 15);
        a.and("r10", -16);
        a.load("r11", { rip: "rt.markedBytes" });
        a.add("r11", "r10");
        a.store({ rip: "rt.markedBytes" }, "r11");
        a.load("r11", { rip: "rt.markedBlocks" });
        a.add("r11", 1);
        a.store({ rip: "rt.markedBlocks" }, "r11");
    };
    // ObjectLayout.properties is also an exact property payload or a static
    // builtin node. No JS/allocator entry occurs during this bounded traversal.
    b.fn("rt.gcMarkProperty", 56, (a) => {
        const done = a.unique("done");
        a.store(slot(40), "rcx");
        a.call("rt.propertyHeader");
        a.test("rax", "rax");
        a.jcc("e", done);
        markProperty(a, done);
        a.load("rcx", slot(40));
        a.call("rt.gcTracePropertyChain");
        a.label(done);
    });
    // Only the managed grey-list dispatcher enters here. A next link in the
    // same 64 KiB granule necessarily belongs to the same managed mapping:
    // mappings occupy whole aligned granules and cannot share one with static
    // builtin storage. Cross-granule links still prove mapping membership.
    b.fn("rt.gcTracePropertyChain", 56, (a) => {
        const trace = a.unique("trace"),
            done = a.unique("done"),
            boundary = a.unique("boundary"),
            header = a.unique("header");
        a.store(slot(40), "rcx");
        a.label(trace);
        tracePropertyValues(a);
        // An already marked successor is already traced or queued elsewhere.
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: P.next });
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.load("rax", slot(40));
        a.xor("rax", "rcx");
        a.shr("rax", 16);
        a.store(slot(40), "rcx");
        a.jcc("ne", boundary);
        a.lea("rax", { base: "rcx", disp: -H.size });
        a.jmp(header);
        a.label(boundary);
        a.call("rt.propertyHeader");
        a.test("rax", "rax");
        a.jcc("e", done);
        a.label(header);
        markProperty(a, done);
        a.jmp(trace);
        a.label(done);
    });
    // A rope (strings.ts) points at its two halves; the right one is 0 once
    // the rope has been flattened.
    b.fn("rt.gcTraceRope", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("rcx", { base: "rcx", disp: RopeLayout.left });
        a.call("rt.gcMarkPointer");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: RopeLayout.right });
        a.call("rt.gcMarkPointer");
    });
    b.fn("rt.gcTraceMapEntry", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("rcx", { base: "rcx", disp: MapEntryLayout.next });
        a.call("rt.gcMarkPointer");
        a.load("rax", slot(40));
        a.load("rax", { base: "rax", disp: MapEntryLayout.active });
        a.test("rax", "rax");
        const done = a.unique("done");
        a.jcc("e", done);
        for (const offset of [MapEntryLayout.key, MapEntryLayout.value]) {
            a.load("rcx", slot(40));
            a.add("rcx", offset);
            a.call("rt.gcMarkValue");
        }
        a.label(done);
    });
    // A weak entry is an ephemeron: its value is live only if its key is. An
    // entry reached while its key is unmarked waits in the pending table; marking
    // the key later (rt.gcMarkPointer) greys the entry again, and this second
    // visit marks the value. WeakSet entries hold their key as the value and
    // never mark it.
    b.fn("rt.gcTraceWeakEntry", 56, (a) => {
        a.store(slot(40), "rcx");
        a.load("rcx", { base: "rcx", disp: MapEntryLayout.next });
        a.call("rt.gcMarkPointer");
        const done = a.unique("done"),
            live = a.unique("live");
        a.load("rax", slot(40));
        a.load("r10", { base: "rax", disp: MapEntryLayout.active });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("r10", { base: "rax", disp: MapEntryLayout.weak });
        a.test("r10", "r10");
        a.jcc("ne", done);
        a.load("rcx", { base: "rax", disp: MapEntryLayout.key + 8 });
        a.call("rt.gcIsMarkedPointer");
        a.test("rax", "rax");
        a.jcc("ne", live);
        a.load("rdx", slot(40));
        a.load("rcx", { base: "rdx", disp: MapEntryLayout.key + 8 });
        a.call("rt.gcPendingAdd");
        a.jmp(done);
        a.label(live);
        a.load("rcx", slot(40));
        a.add("rcx", MapEntryLayout.value);
        a.call("rt.gcMarkValue");
        a.label(done);
    });
    // Pending ephemerons: an open-addressing table (raw heap, only during a
    // collection) from key payload pointer to weak entry. Slots are {key, entry};
    // key 0 is empty and -1 a consumed slot. A key may appear in several slots,
    // one per weak map holding it.
    for (const name of ["gcPending", "gcPendingCapacity", "gcPendingUsed"])
        b.data("rt." + name, new Uint8Array(8), ".data");
    // RCX key payload pointer, RDX entry payload pointer.
    b.fn("rt.gcPendingAdd", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const room = a.unique("room"),
            loop = a.unique("loop"),
            next = a.unique("next");
        a.load("rax", { rip: "rt.gcPendingUsed" });
        a.add("rax", 1);
        a.shl("rax", 1);
        a.load("r10", { rip: "rt.gcPendingCapacity" });
        a.cmp("rax", "r10");
        a.jcc("be", room);
        a.call("rt.gcPendingGrow");
        a.label(room);
        a.load("r9", { rip: "rt.gcPendingCapacity" });
        a.sub("r9", 1);
        a.load("rax", slot(40));
        a.shr("rax", 4);
        a.mov("r11", 0x9e3779b97f4a7c15n);
        a.imul("rax", "r11");
        a.shr("rax", 20);
        a.and("rax", "r9");
        a.load("r8", { rip: "rt.gcPending" });
        a.label(loop);
        a.mov("r10", "rax");
        a.shl("r10", 4);
        a.add("r10", "r8");
        a.load("r11", { base: "r10" });
        a.test("r11", "r11");
        a.jcc("e", next);
        a.add("rax", 1);
        a.and("rax", "r9");
        a.jmp(loop);
        a.label(next);
        a.load("r11", slot(40));
        a.store({ base: "r10" }, "r11");
        a.load("r11", slot(48));
        a.store({ base: "r10", disp: 8 }, "r11");
        a.load("rax", { rip: "rt.gcPendingUsed" });
        a.add("rax", 1);
        a.store({ rip: "rt.gcPendingUsed" }, "rax");
    });
    // Doubles the table (or creates it with 64 slots) and reinserts the live slots.
    b.fn("rt.gcPendingGrow", 72, (a) => {
        a.load("rax", { rip: "rt.gcPending" });
        a.store(slot(40), "rax");
        a.load("rax", { rip: "rt.gcPendingCapacity" });
        a.store(slot(48), "rax");
        a.shl("rax", 1);
        const sized = a.unique("sized");
        a.test("rax", "rax");
        a.jcc("ne", sized);
        a.mov("rax", 64);
        a.label(sized);
        a.store({ rip: "rt.gcPendingCapacity" }, "rax");
        a.mov("r8", "rax");
        a.shl("r8", 4);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 8);
        a.callImport("HeapAlloc");
        a.test("rax", "rax");
        failIf(a, "e");
        a.store({ rip: "rt.gcPending" }, "rax");
        if (b.gcProfile) {
            // Peak includes the old table while a replacement is being built.
            a.load("r10", slot(48));
            a.addMemory("r10", { rip: "rt.gcPendingCapacity" });
            a.shl("r10", 4);
            a.load("r11", { rip: "rt.gcProfileCollectorPeak" });
            const below = a.unique("belowPeak");
            a.cmp("r10", "r11");
            a.jcc("be", below);
            a.store({ rip: "rt.gcProfileCollectorPeak" }, "r10");
            a.label(below);
        }
        a.mov("rax", 0);
        a.store({ rip: "rt.gcPendingUsed" }, "rax");
        a.store(slot(56), "rax");
        const loop = a.unique("loop"),
            skip = a.unique("skip"),
            done = a.unique("done");
        a.label(loop);
        a.load("rax", slot(56));
        a.load("r10", slot(48));
        a.cmp("rax", "r10");
        a.jcc("ae", done);
        a.shl("rax", 4);
        a.load("r10", slot(40));
        a.add("r10", "rax");
        a.load("rcx", { base: "r10" });
        a.test("rcx", "rcx");
        a.jcc("e", skip);
        a.cmp("rcx", -1);
        a.jcc("e", skip);
        a.load("rdx", { base: "r10", disp: 8 });
        a.call("rt.gcPendingAdd");
        a.label(skip);
        a.load("rax", slot(56));
        a.add("rax", 1);
        a.store(slot(56), "rax");
        a.jmp(loop);
        a.label(done);
        a.load("r8", slot(40));
        a.test("r8", "r8");
        a.jcc("e", done + ".fresh");
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.label(done + ".fresh");
    });
    // RCX payload pointer of a block that just became marked: greys every pending
    // weak entry keyed by it, so the mark loop revisits them and marks their values.
    b.fn("rt.gcPendingWake", 40, (a) => {
        const done = a.unique("done"),
            loop = a.unique("loop"),
            next = a.unique("next");
        a.load("r8", { rip: "rt.gcPending" });
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("rax", { rip: "rt.gcPendingUsed" });
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r9", { rip: "rt.gcPendingCapacity" });
        a.sub("r9", 1);
        a.mov("rax", "rcx");
        a.shr("rax", 4);
        a.mov("r11", 0x9e3779b97f4a7c15n);
        a.imul("rax", "r11");
        a.shr("rax", 20);
        a.and("rax", "r9");
        a.label(loop);
        a.mov("r10", "rax");
        a.shl("r10", 4);
        a.add("r10", "r8");
        a.load("r11", { base: "r10" });
        a.test("r11", "r11");
        a.jcc("e", done);
        a.cmp("r11", "rcx");
        a.jcc("ne", next);
        a.mov("r11", -1);
        a.store({ base: "r10" }, "r11");
        a.load("r11", { base: "r10", disp: 8 });
        a.sub("r11", H.size);
        a.load("rdx", { rip: "rt.gcGrey" });
        a.store({ base: "r11", disp: H.greyNext }, "rdx");
        a.store({ rip: "rt.gcGrey" }, "r11");
        a.label(next);
        a.add("rax", 1);
        a.and("rax", "r9");
        a.jmp(loop);
        a.label(done);
    });
    b.fn("rt.gcPendingFree", 40, (a) => {
        const done = a.unique("done");
        a.load("r8", { rip: "rt.gcPending" });
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.mov("rax", 0);
        a.store({ rip: "rt.gcPending" }, "rax");
        a.store({ rip: "rt.gcPendingCapacity" }, "rax");
        a.store({ rip: "rt.gcPendingUsed" }, "rax");
        a.label(done);
    });
    // RCX payload of a marked WeakMap or WeakSet: unlinks the entries whose key died.
    b.fn("rt.gcPruneWeakCollection", 120, (a) => {
        const entries = a.unique("entries"),
            nextEntry = a.unique("nextEntry"),
            remove = a.unique("remove"),
            keep = a.unique("keep"),
            done = a.unique("done");
        a.store(slot(48), "rcx");
        a.load("rax", { base: "rcx", disp: MapLayout.head });
        a.store(slot(56), "rax");
        a.mov("rax", 0);
        a.store(slot(64), "rax");
        a.label(entries);
        a.load("rax", slot(56));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r10", { base: "rax", disp: MapEntryLayout.next });
        a.store(slot(72), "r10");
        a.load("r10", { base: "rax", disp: MapEntryLayout.active });
        a.test("r10", "r10");
        a.jcc("e", remove);
        a.load("rcx", { base: "rax", disp: MapEntryLayout.key + 8 });
        a.call("rt.gcIsMarkedPointer");
        a.test("rax", "rax");
        a.jcc("ne", keep);
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: MapLayout.count });
        a.sub("rax", 1);
        a.store({ base: "r10", disp: MapLayout.count }, "rax");
        // The hash index would keep pointing at the removed entry; drop it and let
        // the next lookup rebuild it from the surviving entries.
        a.mov("rcx", "r10");
        a.call("rt.mapIndexFree");
        a.label(remove);
        a.load("rax", slot(56));
        a.mov("r10", 0);
        for (const offset of [
            MapEntryLayout.key,
            MapEntryLayout.key + 8,
            MapEntryLayout.value,
            MapEntryLayout.value + 8,
            MapEntryLayout.active,
        ])
            a.store({ base: "rax", disp: offset }, "r10");
        a.load("r10", slot(64));
        const first = a.unique("first"),
            linked = a.unique("linked");
        a.test("r10", "r10");
        a.jcc("e", first);
        a.load("rax", slot(72));
        a.store({ base: "r10", disp: MapEntryLayout.next }, "rax");
        a.jmp(linked);
        a.label(first);
        a.load("r10", slot(48));
        a.load("rax", slot(72));
        a.store({ base: "r10", disp: MapLayout.head }, "rax");
        a.label(linked);
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: MapLayout.tail });
        a.load("r11", slot(56));
        a.cmp("rax", "r11");
        const tailDone = a.unique("tailDone");
        a.jcc("ne", tailDone);
        a.load("rax", slot(64));
        a.store({ base: "r10", disp: MapLayout.tail }, "rax");
        a.label(tailDone);
        a.jmp(nextEntry);
        a.label(keep);
        a.load("rax", slot(56));
        a.store(slot(64), "rax");
        a.label(nextEntry);
        a.load("rax", slot(72));
        a.store(slot(56), "rax");
        a.jmp(entries);
        a.label(done);
        // The mark pass is complete. Clearing a dead target's callback here releases
        // the registry reference; already marked callback objects may survive this
        // sweep, but are no longer retained by this map at the next collection.
        a.load("r9", slot(48));
        a.load("rax", { base: "r9", disp: O.kind });
        a.cmp("rax", WeakMapKind);
        const noCallbackClear = a.unique("noCallbackClear");
        a.jcc("ne", noCallbackClear);
        a.load("rax", { base: "r9", disp: MapLayout.count });
        a.test("rax", "rax");
        a.jcc("ne", noCallbackClear);
        a.mov("rax", 0);
        for (const offset of [
            WeakFinalizationLayout.callback,
            WeakFinalizationLayout.callback + 8,
        ])
            a.store({ base: "r9", disp: offset }, "rax");
        a.label(noCallbackClear);
    });
    // Visits every live weak collection on rt.weakList (linked through
    // MapLayout.weakNext at construction) and unlinks the dead ones.
    b.data("rt.weakList", new Uint8Array(8), ".data");
    b.fn("rt.gcPruneWeakEntries", 56, (a) => {
        const loop = a.unique("loop"),
            done = a.unique("done"),
            dead = a.unique("dead");
        a.lea("rax", { rip: "rt.weakList" });
        a.store(slot(40), "rax");
        a.label(loop);
        a.load("rax", slot(40));
        a.load("rcx", { base: "rax" });
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.load("r10", { base: "rcx", disp: H.marked - H.size });
        a.load("r11", { rip: "rt.gcEpoch" });
        a.cmp("r10", "r11");
        a.jcc("ne", dead);
        a.store(slot(48), "rcx");
        a.call("rt.gcPruneWeakCollection");
        a.load("rcx", slot(48));
        a.lea("rax", { base: "rcx", disp: MapLayout.weakNext });
        a.store(slot(40), "rax");
        a.jmp(loop);
        a.label(dead);
        a.load("r10", { base: "rcx", disp: MapLayout.weakNext });
        a.store({ base: "rax" }, "r10");
        a.jmp(loop);
        a.label(done);
    });
    // Roots owned by one realm: its global storage, intrinsics and static properties.
    b.fn("rt.gcMarkRealm", 40, (a) => {
        a.load("rcx", { rip: "rt.gcGlobals" });
        a.load("rdx", { rip: "rt.gcGlobalCount" });
        a.call("rt.gcMarkRange");
        a.lea("rcx", { rip: "rt.agentCallback" });
        a.mov("rdx", 1);
        a.call("rt.gcMarkRange");
        a.lea("rcx", { rip: "rt.preludeGlobals" });
        a.mov("rdx", 3);
        a.call("rt.gcMarkRange");
        a.lea("rcx", { rip: "rt.promiseRealm" });
        a.mov("rdx", 4);
        a.call("rt.gcMarkRange");
        for (const prototype of [
            "objectPrototype",
            "arrayPrototype",
            "functionPrototype",
            "functionCall",
            "functionApply",
            "functionBind",
            "functionToString",
            "booleanPrototype",
            "numberPrototype",
            "stringPrototype",
            "bigintPrototype",
            "datePrototype",
            "regexpPrototype",
            "mapPrototype",
            "mapIteratorPrototype",
            "setCollectionPrototype",
            "setIteratorPrototype",
            "weakmapPrototype",
            "weaksetPrototype",
            "arraybufferPrototype",
            "sharedarraybufferPrototype",
            "dataviewPrototype",
            "typedArrayPrototype",
            "int8arrayPrototype",
            "uint8arrayPrototype",
            "uint8clampedarrayPrototype",
            "int16arrayPrototype",
            "uint16arrayPrototype",
            "uint32arrayPrototype",
            "int32arrayPrototype",
            "uint32arrayPrototype",
            ...(float16 ? ["float16arrayPrototype"] : []),
            "float32arrayPrototype",
            "float64arrayPrototype",
            "bigint64arrayPrototype",
            "biguint64arrayPrototype",
            "symbolPrototype",
            "generatorPrototype",
            "generatorFunctionPrototype",
            "globalObject",
        ]) {
            a.lea("rcx", { rip: "rt." + prototype });
            a.call("rt.gcTraceObject");
        }
        for (const symbol of [
            ...consoleRoots,
            ...strictRoots,
            ...errorRoots,
            ...dateRoots,
            ...regexpRoots,
            ...mapRoots,
            ...mapIteratorRoots,
            ...setRoots,
            ...setIteratorRoots,
            ...weakCollectionRoots,
            ...arrayBufferRoots,
            ...sharedArrayBufferRoots,
            ...atomicsRoots,
            ...dataViewRoots,
            ...typedArrayRoots,
            ...typedArrayProxyRoots,
            ...objectMethodRoots,
            ...wrapperMethodRoots,
            ...constructorRoots,
            ...numberBuiltinRoots,
            ...uriRoots,
            ...symbolRoots,
            ...iteratorRoots,
            ...generatorRoots,
            ...asyncRoots,
            ...arrayBuiltinRoots,
            ...arraySpliceRoots,
            ...arrayOfRoots,
            ...arrayFromRoots,
            ...arrayConcatRoots,
            ...arrayFlatRoots,
            ...arrayLocaleRoots,
            ...arraySortRoots,
            ...arrayUnscopablesRoots,
            ...stringBuiltinRoots,
            ...stringSplitRoots,
            ...stringReplaceRoots,
            ...stringNormalizeRoots,
            ...stringLocaleCompareRoots,
            ...mathRoots,
            ...(float16 ? [...float16Roots, ...float16TypedArrayRoots] : []),
            ...jsonRoots,
            ...bigintRoots,
            ...inspectionRoots,
            ...descriptorRoots,
            ...collectionRoots,
            ...integrityRoots,
        ]) {
            a.lea("rcx", { rip: symbol });
            a.call("rt.gcTraceObject");
        }
        // Static property nodes are outside the managed heap index. Trace them explicitly.
        for (const name of ["name", "length"]) {
            a.lea("rcx", { rip: "rt.functionPrototype." + name });
            a.call("rt.gcTraceProperty");
        }
        for (const name of [
            ...consolePropertyRoots,
            ...strictPropertyRoots,
            ...errorPropertyRoots,
            ...datePropertyRoots,
            ...regexpPropertyRoots,
            ...mapPropertyRoots,
            ...mapIteratorPropertyRoots,
            ...setPropertyRoots,
            ...setIteratorPropertyRoots,
            ...weakCollectionPropertyRoots,
            ...arrayBufferPropertyRoots,
            ...sharedArrayBufferPropertyRoots,
            ...atomicsPropertyRoots,
            ...dataViewPropertyRoots,
            ...typedArrayPropertyRoots,
            ...typedArrayProxyPropertyRoots,
            ...callStaticProperties,
            ...applyStaticProperties,
            ...bindStaticProperties,
            ...sourceStaticProperties,
            ...proxyPropertyRoots,
            ...objectMethodPropertyRoots,
            ...wrapperMethodPropertyRoots,
            ...globalStaticProperties,
            ...constructorPropertyRoots,
            ...numberBuiltinPropertyRoots,
            ...uriPropertyRoots,
            ...symbolPropertyRoots,
            ...iteratorPropertyRoots,
            ...generatorPropertyRoots,
            ...asyncPropertyRoots,
            ...arrayBuiltinPropertyRoots,
            ...arraySplicePropertyRoots,
            ...arrayOfPropertyRoots,
            ...arrayFromPropertyRoots,
            ...arrayConcatPropertyRoots,
            ...arrayFlatPropertyRoots,
            ...arrayLocalePropertyRoots,
            ...arraySortPropertyRoots,
            ...arrayUnscopablesPropertyRoots,
            ...stringBuiltinPropertyRoots,
            ...stringSplitPropertyRoots,
            ...stringReplacePropertyRoots,
            ...stringNormalizePropertyRoots,
            ...stringLocaleComparePropertyRoots,
            ...mathPropertyRoots,
            ...(float16
                ? [...float16PropertyRoots, ...float16TypedArrayPropertyRoots]
                : []),
            ...jsonPropertyRoots,
            ...bigintPropertyRoots,
            ...inspectionPropertyRoots,
            ...descriptorPropertyRoots,
            ...collectionPropertyRoots,
            ...integrityPropertyRoots,
        ]) {
            a.lea("rcx", { rip: name });
            a.call("rt.gcTraceProperty");
        }
    });
    // RCX header of a dead block: releases what it owns outside the managed heap.
    b.fn("rt.gcFreeBlock", 56, (a) => {
        const done = a.unique("done"),
            noIndex = a.unique("noIndex"),
            noMapIndex = a.unique("noMapIndex"),
            mapLike = a.unique("mapLike"),
            noStack = a.unique("noStack");
        a.store(slot(40), "rcx");
        a.load("r11", { base: "rcx", disp: H.kind });
        a.cmp("r11", HeapKind.object);
        a.jcc("ne", done);
        a.load("r8", { base: "rcx", disp: H.size + O.index });
        a.test("r8", "r8");
        a.jcc("e", noIndex);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        if (b.gcProfile) a.call("rt.gcProfileTableFree.property");
        else a.callImport("HeapFree");
        a.label(noIndex);
        a.load("rcx", slot(40));
        a.lea("rcx", { base: "rcx", disp: H.size });
        a.call("rt.elementsFree");
        a.load("rax", slot(40));
        a.load("r11", { base: "rax", disp: H.size + O.kind });
        a.cmp("r11", MapKind);
        a.jcc("e", mapLike);
        a.cmp("r11", SetKind);
        a.jcc("e", mapLike);
        a.cmp("r11", WeakMapKind);
        a.jcc("e", mapLike);
        a.cmp("r11", WeakSetKind);
        a.jcc("ne", noMapIndex);
        a.label(mapLike);
        a.lea("rcx", { base: "rax", disp: H.size });
        a.call("rt.mapIndexFree");
        a.load("rax", slot(40));
        a.load("r11", { base: "rax", disp: H.size + O.kind });
        a.label(noMapIndex);
        const noShared = a.unique("noShared");
        a.cmp("r11", SharedArrayBufferKind);
        a.jcc("ne", noShared);
        a.load("rcx", { base: "rax", disp: H.size + ArrayBufferLayout.bytes });
        a.mov("r10", 0);
        a.store({ base: "rax", disp: H.size + ArrayBufferLayout.bytes }, "r10");
        a.call("rt.sharedBackingRelease");
        a.jmp(done);
        a.label(noShared);
        a.cmp("r11", GeneratorKind);
        a.jcc("ne", done);
        a.load("rcx", { base: "rax", disp: H.size + G.stack });
        a.test("rcx", "rcx");
        a.jcc("e", done);
        a.call("rt.freeGeneratorStack");
        a.label(done);
    });
    // Large mappings are swept at once: each is one block, and an unmarked one
    // is unmapped (or kept for reuse). Its bytes are already left out of
    // rt.liveBytes, which the collection sets to the marked bytes.
    b.fn("rt.gcSweepLarge", 72, (a) => {
        const largeNext = a.unique("largeNext"),
            largeLive = a.unique("largeLive"),
            done = a.unique("done");
        // slot(56) is the link to patch, slot(48) the mapping.
        a.lea("rax", { rip: "rt.largeList" });
        a.store(slot(56), "rax");
        a.label(largeNext);
        a.load("rax", slot(56));
        a.load("r10", { base: "rax" });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.store(slot(48), "r10");
        a.load("r11", { base: "r10", disp: L.size + H.marked });
        a.load("rax", { rip: "rt.gcEpoch" });
        a.cmp("r11", "rax");
        a.jcc("e", largeLive);
        a.lea("rcx", { base: "r10", disp: L.size });
        a.call("rt.gcFreeBlock");
        a.load("r10", slot(48));
        a.load("rax", { base: "r10", disp: L.next });
        a.load("r11", slot(56));
        a.store({ base: "r11" }, "rax");
        a.mov("rcx", "r10");
        a.load("rdx", { base: "r10", disp: L.bytes });
        a.call("rt.largeUnmapPages");
        a.load("rcx", slot(48));
        a.call("rt.releaseLarge");
        a.jmp(largeNext);
        a.label(largeLive);
        a.load("r10", slot(48));
        a.lea("rax", { base: "r10", disp: L.next });
        a.store(slot(56), "rax");
        a.jmp(largeNext);
        a.label(done);
    });
    // After marking: every chunk is listed as unswept under its class and the
    // free lists start empty (sweeping a chunk lists its free cells again).
    // Under GC stress everything is swept at once, so freed payloads are
    // poisoned before any further code runs.
    b.fn("rt.gcPrepareSweep", 56, (a) => {
        {
            const clear = a.unique("clear");
            a.mov("rax", 0);
            a.mov("rcx", 0);
            a.label(clear);
            a.lea("r10", { rip: "rt.classState" });
            a.add("r10", "rcx");
            a.store({ base: "r10" }, "rax");
            a.lea("r10", { rip: "rt.unswept" });
            a.add("r10", "rcx");
            a.store({ base: "r10" }, "rax");
            a.add("rcx", 8);
            a.cmp("rcx", 8 * classCount);
            a.jcc("b", clear);
        }
        a.load("rax", { rip: "rt.liveBytes" });
        a.cmp("rax", chunkTrimThreshold);
        a.callUnless("b", "rt.trimEmptyChunks");
        {
            const chunks = a.unique("chunks"),
                listed = a.unique("listed");
            a.load("rax", { rip: "rt.chunks" });
            a.store(slot(40), "rax");
            a.label(chunks);
            a.load("rax", slot(40));
            a.test("rax", "rax");
            a.jcc("e", listed);
            a.load("rcx", { base: "rax", disp: C.cellSize });
            a.call("rt.classOf");
            a.shl("rax", 3);
            a.lea("r10", { rip: "rt.unswept" });
            a.add("r10", "rax");
            a.load("rax", slot(40));
            a.load("r11", { base: "r10" });
            a.store({ base: "rax", disp: C.sweepNext }, "r11");
            a.store({ base: "r10" }, "rax");
            a.load("rax", { base: "rax", disp: C.next });
            a.store(slot(40), "rax");
            a.jmp(chunks);
            a.label(listed);
        }
        // Generator objects own their stack mappings (1 MiB each, counted in
        // rt.generatorStackBytes): their class is swept now, so dead coroutines
        // release them at the collection.
        {
            // Shared wrappers own unmanaged stores. Sweep their class now so
            // the final owner releases storage/accounting at this collection,
            // even when no subsequent allocation reuses the class.
            const cell = (ArrayBufferLayout.size + H.size + 15) & -16;
            const again = a.unique("sharedWrappers");
            a.label(again);
            a.mov("rcx", (cell - 48) >> 4);
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
        }
        {
            const cell = (G.size + H.size + 15) & -16;
            if (cell > 1024)
                throw new Error("generator objects need a small size class");
            const none = a.unique("noStacks"),
                again = a.unique("stacks");
            a.load("rax", { rip: "rt.generatorStackBytes" });
            a.test("rax", "rax");
            a.jcc("e", none);
            a.label(again);
            a.mov("rcx", (cell - 48) >> 4);
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
            a.label(none);
        }
        {
            const done = a.unique("done"),
                cls = a.unique("cls"),
                again = a.unique("again");
            a.load("rax", { rip: "rt.gcPoison" });
            a.test("rax", "rax");
            a.jcc("e", done);
            a.mov("rax", 0);
            a.store(slot(48), "rax");
            a.label(cls);
            a.load("rcx", slot(48));
            a.cmp("rcx", classCount);
            a.jcc("ae", done);
            a.label(again);
            a.load("rcx", slot(48));
            a.call("rt.sweepClass");
            a.test("rax", "rax");
            a.jcc("ne", again);
            a.load("rax", slot(48));
            a.add("rax", 1);
            a.store(slot(48), "rax");
            a.jmp(cls);
            a.label(done);
        }
    });
    b.fn("rt.collect", 72, (a) => {
        const mark = a.unique("mark"),
            sweep = a.unique("sweep"),
            sweepLoop = a.unique("sweepLoop"),
            keep = a.unique("keep"),
            finish = a.unique("finish");
        if (b.memoryDiagnostics) {
            a.load("rax", { rip: "rt.memdiag.census" });
            a.test("rax", "rax");
            a.jcc("ne", "rt.memdiag.beginMark");
        }
        if (b.gcProfile) a.call("rt.gcProfileBegin");
        a.load("rax", { rip: "rt.gcCount" });
        a.add("rax", 1);
        a.store({ rip: "rt.gcCount" }, "rax");
        if (b.memoryDiagnostics) a.label("rt.memdiag.beginMark");
        // A new epoch: every block's mark is now stale until marking reaches it.
        a.load("rax", { rip: "rt.gcEpoch" });
        a.add("rax", 1);
        a.store({ rip: "rt.gcEpoch" }, "rax");
        a.mov("rax", 0);
        a.store({ rip: "rt.markedBytes" }, "rax");
        a.store({ rip: "rt.markedBlocks" }, "rax");
        if (b.memoryDiagnostics) {
            const normal = a.unique("normalRoots");
            a.load("rcx", { rip: "rt.memdiag.census" });
            a.test("rcx", "rcx");
            a.jcc("e", normal);
            a.call("rt.gcMarkValue");
            a.jmp(mark);
            a.label(normal);
        }
        a.lea("rcx", { rip: "rt.tailPending" });
        a.mov("rdx", 3);
        a.call("rt.gcMarkRange");
        a.lea("rcx", { rip: "rt.tailStaging" });
        a.mov("rdx", tailStagingCapacity);
        a.call("rt.gcMarkRange");
        a.lea("rcx", { rip: "rt.promiseLists" });
        a.mov("rdx", PromiseLists.size / 16);
        a.call("rt.gcMarkRange");
        a.call("rt.gcMarkRealm");
        a.call("rt.gcMarkShapes");
        for (let realm = 1; realm <= extraRealms; realm++) {
            const skip = a.unique("realmSkip");
            a.load("rax", { rip: `R${realm}$rt.realmReady` });
            a.test("rax", "rax");
            a.jcc("e", skip);
            a.call(`R${realm}$rt.gcMarkRealm`);
            a.label(skip);
        }
        a.load("rax", { rip: "rt.symbolRegistry" });
        a.store(slot(48), "rax");
        const symbolRecord = a.unique("symbolRecord"),
            symbolRecordsDone = a.unique("symbolRecordsDone");
        a.label(symbolRecord);
        a.load("rax", slot(48));
        a.test("rax", "rax");
        a.jcc("e", symbolRecordsDone);
        a.mov("rcx", "rax");
        a.call("rt.gcMarkPointer");
        a.load("rax", slot(48));
        a.load("rcx", { base: "rax", disp: 8 });
        a.call("rt.gcMarkPointer");
        a.load("rax", slot(48));
        a.load("rcx", { base: "rax", disp: 16 });
        a.call("rt.gcMarkPointer");
        a.load("rax", slot(48));
        a.load("rax", { base: "rax" });
        a.store(slot(48), "rax");
        a.jmp(symbolRecord);
        a.label(symbolRecordsDone);
        a.load("rcx", { rip: "rt.gcRoots" });
        a.call("rt.gcMarkRootChain");
        a.load("rcx", { rip: "rt.currentGenerator" });
        a.call("rt.gcMarkPointer");
        // Nested generator calls suspend their callers. Those stack roots must be
        // marked even when no object in the running frame points back to a caller.
        const contexts = a.unique("contexts"),
            contextsDone = a.unique("contextsDone");
        a.load("rax", { rip: "rt.contextChain" });
        a.store(slot(56), "rax");
        a.label(contexts);
        a.load("rax", slot(56));
        a.test("rax", "rax");
        a.jcc("e", contextsDone);
        a.load("rcx", { base: "rax", disp: ContextLayout.roots });
        a.call("rt.gcMarkRootChain");
        a.load("rax", slot(56));
        a.load("rax", { base: "rax", disp: ContextLayout.parent });
        a.store(slot(56), "rax");
        a.jmp(contexts);
        a.label(contextsDone);
        const ephemerons = a.unique("ephemerons");
        a.label(mark);
        a.load("rax", { rip: "rt.gcGrey" });
        a.test("rax", "rax");
        a.jcc("e", ephemerons);
        a.load("r10", { base: "rax", disp: H.greyNext });
        a.store({ rip: "rt.gcGrey" }, "r10");
        a.load("r10", { base: "rax", disp: H.kind });
        a.lea("rcx", { base: "rax", disp: H.size });
        const property = a.unique("property");
        a.cmp("r10", HeapKind.object);
        a.jcc("ne", property);
        a.call("rt.gcTraceObject");
        a.jmp(mark);
        a.label(property);
        const cell = a.unique("cell"),
            environment = a.unique("environment");
        a.cmp("r10", HeapKind.property);
        a.jcc("ne", cell);
        a.call("rt.gcTracePropertyChain");
        a.jmp(mark);
        a.label(cell);
        a.cmp("r10", HeapKind.cell);
        a.jcc("ne", environment);
        a.call("rt.gcMarkValue");
        a.jmp(mark);
        a.label(environment);
        const bound = a.unique("bound"),
            rope = a.unique("rope");
        a.cmp("r10", HeapKind.environment);
        a.jcc("ne", bound);
        a.call("rt.gcTraceEnvironment");
        a.jmp(mark);
        a.label(bound);
        const values = a.unique("values"),
            symbol = a.unique("symbol"),
            mapEntry = a.unique("mapEntry"),
            weakEntry = a.unique("weakEntry");
        a.cmp("r10", HeapKind.mapEntry);
        a.jcc("e", mapEntry);
        a.cmp("r10", HeapKind.weakEntry);
        a.jcc("e", weakEntry);
        a.cmp("r10", HeapKind.symbol);
        a.jcc("e", symbol);
        a.cmp("r10", HeapKind.valueList);
        a.jcc("e", values);
        a.cmp("r10", HeapKind.rope);
        a.jcc("e", rope);
        a.cmp("r10", HeapKind.boundData);
        a.jcc("ne", mark);
        a.load("rdx", { base: "rcx", disp: B.count });
        a.add("rdx", 2);
        a.add("rcx", B.target);
        a.call("rt.gcMarkRange");
        a.jmp(mark);
        a.label(mapEntry);
        a.call("rt.gcTraceMapEntry");
        a.jmp(mark);
        a.label(rope);
        a.call("rt.gcTraceRope");
        a.jmp(mark);
        a.label(weakEntry);
        a.call("rt.gcTraceWeakEntry");
        a.jmp(mark);
        a.label(symbol);
        a.load("rcx", { base: "rcx", disp: 8 });
        a.call("rt.gcMarkPointer");
        a.jmp(mark);
        a.label(values);
        a.load("rdx", { base: "rcx" });
        a.add("rcx", 8);
        a.call("rt.gcMarkRange");
        a.jmp(mark);
        a.label(ephemerons);
        if (b.memoryDiagnostics) {
            a.load("rax", { rip: "rt.memdiag.census" });
            a.test("rax", "rax");
            a.jcc("ne", "rt.memdiag.markDone");
        }
        if (b.gcProfile) gcProfileStamp(a, "rt.gcProfileCollection", 40);
        a.call("rt.gcPendingFree");
        a.call("rt.gcPruneWeakEntries");
        if (b.gcProfile) gcProfileStamp(a, "rt.gcProfileCollection", 48);
        // Chunk cells are swept lazily (rt.sweepClass, when an allocation finds
        // its class's free list empty): the pause only marks.
        a.label(sweep);
        a.call("rt.gcSweepLarge");
        if (b.gcProfile) gcProfileStamp(a, "rt.gcProfileCollection", 56);
        a.lea("rax", { rip: "rt.gcFreeBlock" });
        a.store({ rip: "rt.freeBlockHook" }, "rax");
        a.call("rt.gcPrepareSweep");
        if (b.gcProfile) gcProfileStamp(a, "rt.gcProfileCollection", 64);
        a.load("rax", { rip: "rt.markedBytes" });
        a.store({ rip: "rt.liveBytes" }, "rax");
        a.load("rax", { rip: "rt.markedBlocks" });
        a.store({ rip: "rt.blocks" }, "rax");
        a.call("rt.keyHashCacheClear");
        a.load("rax", { rip: "rt.shapeEpoch" });
        a.add("rax", 1);
        a.store({ rip: "rt.shapeEpoch" }, "rax");
        a.label(finish);
        a.load("rax", { rip: "rt.liveBytes" });
        a.load("r10", { rip: "rt.generatorStackBytes" });
        a.add("rax", "r10");
        a.add("rax", "rax");
        const thresholdReady = a.unique("thresholdReady");
        a.cmp("rax", minimumGcThreshold);
        a.jcc("ae", thresholdReady);
        a.mov("rax", minimumGcThreshold);
        a.label(thresholdReady);
        a.store({ rip: "rt.gcThreshold" }, "rax");
        a.storeByte({ rip: "rt.gcNeeded" }, 0);
        if (b.gcProfile) {
            gcProfileStamp(a, "rt.gcProfileCollection", 72);
            a.call("rt.gcProfileEnd");
        }
        if (b.memoryDiagnostics) a.label("rt.memdiag.markDone");
    });
    b.fn("rt.safepoint", 40, (a) => {
        a.cmpByte({ rip: "rt.gcNeeded" }, 0);
        a.callUnless("e", "rt.collect");
    });
}
