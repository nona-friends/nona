import type { Assembler, Mem, Reg, Xmm } from "./assembler.js";
import type { Operation } from "../../ir/model.js";
import { ObjectLayout as O } from "../../runtime/object-layout.js";
import { ElementsLayout, HoleTag } from "../../runtime/array-elements.js";
import {
    ArrayBufferLayout,
    TypedArrayKind,
    TypedArrayLayout,
} from "../../runtime/array-buffer-layout.js";

/** Numeric layouts with direct scalar loads and stores. */
export type ElementType = 1 | 6 | 7 | 8 | 9;

/** What the element and literal store paths need of the function being emitted (operations.ts). */
export interface SiteEmitter {
    a: Assembler;
    value(n: number): Mem;
    payload(n: number): Mem;
    pointer(reg: "rcx" | "rdx" | "r8" | "r9", n: number): void;
    /** Code emitted after the blocks, under the stack map of its origin. */
    pushCold(emit: () => void): void;
    /** The GPR that holds slot n as an integer inside a register loop (register-loops.ts). */
    integerKey?(n: number): Reg | undefined;
    /** Exact kind checked at register-loop entry for an invariant view. */
    elementType?(n: number): ElementType | undefined;
    /** Slot of the invariant view whose offset-adjusted base is live in R11. */
    r11View?: number;
}
type PropertyOp = Extract<Operation, { kind: "property" }>;
type SetPropertyOp = Extract<Operation, { kind: "setProperty" }>;

// Prelude code (shared by every program) works on ordinary arrays: there the
// inline typed array test would only add size and a miss before every call.
const programCode = (fnId: string) => !fnId.startsWith("js.regexpVm.");

// A numeric key must round-trip exactly. The following unsigned bounds
// comparison rejects negative integers and the out-of-range sentinel.
function checkedIndex(s: SiteEmitter, key: number, slow: string) {
    const { a } = s,
        integer = s.integerKey?.(key);
    if (integer) a.mov("rax", integer);
    else {
        a.movsd("xmm0", s.payload(key));
        a.cvttsd2si("rax", "xmm0");
        a.cvtsi2sd("xmm1", "rax");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("ne", slow);
        a.jcc("p", slow);
    }
}

type ElementBase = "r11" | "r8";

function loadViewBuffer(s: SiteEmitter, object: number, base: ElementBase) {
    s.a.load("r10", s.payload(object));
    s.a.load(base, { base: "r10", disp: TypedArrayLayout.buffer });
}

function finishViewBase(a: Assembler, base: ElementBase) {
    a.load(base, { base, disp: ArrayBufferLayout.bytes });
    a.load("rcx", { base: "r10", disp: TypedArrayLayout.byteOffset });
    a.add(base, "rcx");
}

/**
 * The inline part of an element site with a Number key (#240), as the typed
 * array path of rt.elementGet / rt.elementSet (array-elements.ts): a typed
 * array over a fixed-length buffer that is not detached and an integer index
 * below its length, with -0 as 0. RAX = the index, R9 = the element type
 * unless returned statically, base = the address of element 0. R10 holds
 * the view unless reusing R11. Anything else jumps to slow before any slot
 * is written. Changes RCX and XMM0-1. A key held as an integer in a
 * register (register-loops.ts) is the index as it is. A negative one fails
 * the unsigned length test.
 */
function typedElement(
    s: SiteEmitter,
    object: number,
    key: number,
    slow: string | undefined,
    ordinary?: string,
    base: ElementBase = "r11",
): ElementType | undefined {
    const { a } = s,
        integer = s.integerKey?.(key);
    // In a loop versioned by src/ir/typed-loops.ts the guard has established
    // both endpoints of this affine key. Use its original value (including
    // -0), never recompute it with wrapping integer arithmetic.
    if (slow === undefined) {
        const type = s.elementType?.(object),
            reuse = type !== undefined && s.r11View === object;
        if (!reuse) loadViewBuffer(s, object, base);
        if (integer) a.mov("rax", integer);
        else {
            a.movsd("xmm0", s.payload(key));
            a.cvttsd2si("rax", "xmm0");
        }
        if (type === undefined)
            a.load("r9", { base: "r10", disp: TypedArrayLayout.elementType });
        if (!reuse) finishViewBase(a, base);
        return type;
    }
    a.load("rax", s.value(object));
    a.cmp("rax", 5);
    a.jcc("ne", slow);
    a.load("r10", s.payload(object));
    a.load("rax", { base: "r10", disp: O.kind });
    a.cmp("rax", TypedArrayKind);
    a.jcc("ne", ordinary ?? slow);
    a.load("r11", { base: "r10", disp: TypedArrayLayout.buffer });
    a.load("rax", { base: "r11", disp: ArrayBufferLayout.maxByteLength });
    a.test("rax", "rax");
    a.jcc("ns", slow);
    a.load("rax", { base: "r11", disp: ArrayBufferLayout.detached });
    a.test("rax", "rax");
    a.jcc("ne", slow);
    checkedIndex(s, key, slow);
    a.load("r9", { base: "r10", disp: TypedArrayLayout.length });
    a.cmp("rax", "r9");
    a.jcc("ae", slow);
    a.load("r9", { base: "r10", disp: TypedArrayLayout.elementType });
    finishViewBase(a, "r11");
}

// typedElement has already included the view's byteOffset in base. RAX
// remains the element index until the memory instruction on x64.
function indexed(
    a: Assembler,
    scale: 1 | 4 | 8,
    base: ElementBase = "r11",
): Mem {
    if (a.scaledIndex) return { base, raxScale: scale };
    if (scale !== 1) a.shl("rax", scale === 8 ? 3 : 2);
    a.add(base, "rax");
    return { base };
}

/** Only reached after the outer guard proved a stable Number view. */
export function checkElementType(
    a: Assembler,
    object: Mem,
    type: ElementType,
    slow: string,
) {
    a.load("r10", object);
    a.load("rax", { base: "r10", disp: TypedArrayLayout.elementType });
    a.cmp("rax", type);
    a.jcc("ne", slow);
}

/** The outer typed guard proved a stable Number view and the original
 * index. The register entry test further restricts it to Uint32 or Int32. */
export function checkWordView(a: Assembler, object: Mem, slow: string) {
    a.load("r10", object);
    a.load("rax", { base: "r10", disp: TypedArrayLayout.elementType });
    a.sub("rax", 6);
    a.cmp("rax", 1);
    a.jcc("a", slow);
}
export function emitWordElement(
    s: SiteEmitter,
    op: PropertyOp | SetPropertyOp,
    reg: Reg,
) {
    const { a } = s;
    typedElement(s, op.object, op.key, undefined);
    const address = indexed(a, 4);
    if (op.kind === "setProperty") {
        a.store(address, reg, 32);
        return;
    }
    const done = a.unique("wordLoaded");
    a.load(reg, address, 32);
    a.cmp("r9", 6);
    a.jcc("e", done);
    a.movsxd(reg, reg);
    a.label(done);
}

/** Whether op is an element site whose inline path reads its key only as an index (typedElement). */
export function typedElementSite(
    fnId: string,
    op: Operation,
): op is PropertyOp | SetPropertyOp {
    if (!programCode(fnId)) return false;
    if (op.kind === "property")
        return (
            !!op.numericKey &&
            op.operation === "get" &&
            op.keyName === undefined &&
            !op.typedLength
        );
    return (
        op.kind === "setProperty" &&
        !!op.numericKey &&
        !op.define &&
        op.keyName === undefined &&
        op.literalElement === undefined &&
        op.literalSlot === undefined
    );
}

/**
 * `object[i]` with a Number i in program code. An exact entry check lets
 * the load write its destination directly. Otherwise try Float64 inline,
 * Int32, Float32, Uint8 and dense own elements out of line, then rt.elementGet.
 */
export function emitTypedElementGet(
    s: SiteEmitter,
    fnId: string,
    op: PropertyOp,
    target?: Xmm,
): boolean {
    if (
        !programCode(fnId) ||
        !op.numericKey ||
        op.operation !== "get" ||
        op.keyName !== undefined
    )
        return false;
    const { a } = s,
        slow = a.unique("elementSlow"),
        other = a.unique("elementOther"),
        number = a.unique("elementNumber"),
        dense = target || op.unchecked ? undefined : a.unique("elementDense"),
        done = a.unique("elementDone");
    // Capture the live receiver now. Cold stubs are emitted after all
    // blocks, when the site's per-operation state is no longer current.
    const guarded = op.unchecked && op.typedAccess;
    const restore = guarded && s.r11View !== op.object ? s.r11View : undefined;
    const base = restore === undefined ? "r11" : "r8";
    const type = typedElement(
        s,
        op.object,
        op.key,
        guarded ? undefined : slow,
        dense,
        base,
    );
    if (type === undefined) {
        a.cmp("r9", 9);
        a.jcc("ne", other);
    }
    const result = type !== undefined && target ? target : "xmm0";
    if (type === undefined || type === 9) a.movsd(result, indexed(a, 8, base));
    else if (type === 8) a.cvtss2sd(result, indexed(a, 4, base));
    else {
        if (type === 7) a.loadSigned32("rax", indexed(a, 4, base));
        else if (type === 6) a.load("rax", indexed(a, 4, base), 32);
        else a.load("rax", indexed(a, 1, base), 8);
        a.cvtsi2sd(result, "rax");
    }
    if (type !== undefined && target) return true;
    a.label(number);
    if (target) a.movsd(target, "xmm0");
    else {
        a.mov("rax", 3);
        a.store(s.value(op.dest), "rax");
        a.storesd(s.payload(op.dest), "xmm0");
    }
    if (type !== undefined) return true;
    s.pushCold(() => {
        const uint8 = a.unique("elementUint8"),
            integer = a.unique("elementInteger");
        a.label(other);
        const word = a.unique("elementWord");
        a.cmp("r9", 8);
        a.jcc("ne", word);
        a.cvtss2sd("xmm0", indexed(a, 4, base));
        a.jmp(number);
        a.label(word);
        a.cmp("r9", 7);
        a.jcc("ne", uint8);
        a.loadSigned32("rax", indexed(a, 4, base));
        a.jmp(integer);
        a.label(uint8);
        a.cmp("r9", 1);
        a.jcc("ne", slow);
        a.load("rax", indexed(a, 1, base), 8);
        a.label(integer);
        a.cvtsi2sd("xmm0", "rax");
        a.jmp(number);
        if (dense) {
            // The receiver tag is Object. R10 still holds its payload and
            // RAX its kind. Mirror rt.elementGet for ordinary objects and
            // arrays only. Holes must consult descriptors and prototypes.
            a.label(dense);
            a.cmp("rax", 1);
            a.jcc("a", slow);
            checkedIndex(s, op.key, slow);
            a.load("r11", { base: "r10", disp: O.elements });
            a.test("r11", "r11");
            a.jcc("e", slow);
            a.load("r9", { base: "r11", disp: ElementsLayout.capacity });
            a.cmp("rax", "r9");
            a.jcc("ae", slow);
            a.shl("rax", 4);
            a.add("rax", "r11");
            a.load("r9", { base: "rax", disp: ElementsLayout.values });
            a.cmp("r9", HoleTag);
            a.jcc("e", slow);
            // Read both words before writing a potentially aliased result.
            a.load("r11", { base: "rax", disp: ElementsLayout.values + 8 });
            a.store(s.value(op.dest), "r9");
            a.store(s.payload(op.dest), "r11");
            a.jmp(done);
        }
        a.label(slow);
        s.pointer("rcx", op.dest);
        s.pointer("rdx", op.object);
        s.pointer("r8", op.key);
        a.call("rt.elementGet");
        if (restore !== undefined) {
            // Only guarded Number reads can interleave. Rebuild from
            // the live Value after the call. No raw address is spilled.
            loadViewBuffer(s, restore, "r11");
            finishViewBase(a, "r11");
        }
        if (target) a.movsd(target, s.payload(op.dest));
        a.jmp(done);
    });
    a.label(done);
    return true;
}

/** XMM0 holds the Number. Conversion failures go to this store's stub,
 * never back to loop entry after earlier writes. */
function storeNumber(a: Assembler, type: ElementType, slow: string) {
    if (type === 9) a.storesd(indexed(a, 8), "xmm0");
    else if (type === 8) {
        a.cvtsd2ss("xmm0", "xmm0");
        a.movqFromXmm("r10", "xmm0");
        a.store(indexed(a, 4), "r10", 32);
    } else {
        // NaN, infinities and magnitudes from 2^63 give the indefinite
        // integer. RCX is free once the base is ready. Keep RAX as index.
        a.cvttsd2si("r10", "xmm0");
        a.mov("rcx", 0x8000000000000000n);
        a.cmp("r10", "rcx");
        a.jcc("e", slow);
        if (type === 1) a.store(indexed(a, 1), "r10", 8);
        else a.store(indexed(a, 4), "r10", 32);
    }
}

/**
 * `object[i] = value` with a Number i in program code. Inline the checked
 * layout or try Float64 first. Other supported layouts use the same
 * conversions out of line. Non-Numbers and misses use rt.elementSet (#240).
 */
export function emitTypedElementSet(
    s: SiteEmitter,
    fnId: string,
    op: SetPropertyOp,
    source?: Xmm,
): boolean {
    if (
        !programCode(fnId) ||
        !op.numericKey ||
        op.define ||
        op.keyName !== undefined
    )
        return false;
    const { a } = s,
        slow = a.unique("elementSlow"),
        other = a.unique("elementOther"),
        done = a.unique("elementDone");
    if (!source) {
        a.load("rax", s.value(op.source));
        a.cmp("rax", 3);
        a.jcc("ne", slow);
    }
    const type = typedElement(
        s,
        op.object,
        op.key,
        op.unchecked && op.typedAccess ? undefined : slow,
    );
    a.movsd("xmm0", source ?? s.payload(op.source));
    if (type === undefined) {
        a.cmp("r9", 9);
        a.jcc("ne", other);
    }
    storeNumber(a, type ?? 9, slow);
    if (source && (type === 8 || type === 9)) return true;
    s.pushCold(() => {
        if (type === undefined) {
            const byte = a.unique("elementByte");
            a.label(other);
            const word = a.unique("elementWord");
            a.cmp("r9", 8);
            a.jcc("ne", word);
            storeNumber(a, 8, slow);
            a.jmp(done);
            a.label(word);
            a.cmp("r9", 6);
            a.jcc("b", byte);
            a.cmp("r9", 7);
            a.jcc("a", slow);
            storeNumber(a, 7, slow);
            a.jmp(done);
            a.label(byte);
            a.cmp("r9", 2);
            a.jcc("a", slow);
            storeNumber(a, 1, slow);
            a.jmp(done);
        }
        a.label(slow);
        s.pointer("rcx", op.object);
        s.pointer("rdx", op.key);
        s.pointer("r8", op.source);
        a.mov("r9", op.strict ? 2 : 0);
        a.call("rt.elementSet");
        a.jmp(done);
    });
    a.label(done);
    return true;
}

/**
 * `object.length` of a typed array in a loop versioned by
 * src/ir/typed-loops.ts: the guard found the intrinsic getter and a
 * fixed-length attached buffer, so it is the view's length field. False when
 * the read is no such one.
 */
export function emitTypedLength(s: SiteEmitter, op: PropertyOp): boolean {
    if (!op.typedLength) return false;
    const { a } = s;
    a.load("r10", s.payload(op.object));
    a.load("rax", { base: "r10", disp: TypedArrayLayout.length });
    a.cvtsi2sd("xmm0", "rax");
    a.mov("rax", 3);
    a.store(s.value(op.dest), "rax");
    a.storesd(s.payload(op.dest), "xmm0");
    return true;
}

/**
 * The initial definition of an element of an array literal created with its
 * table (#48) is stored into its slot; a definition in an object literal with
 * known keys stores its slot directly while the object still has the site's
 * shape (`site`, the literal's record). Otherwise rt.setProperty. False when
 * the operation is no such definition.
 */
export function emitLiteralStore(
    s: SiteEmitter,
    op: SetPropertyOp,
    arrayLiteral: boolean,
    site: string | undefined,
): boolean {
    const element = op.literalElement !== undefined && arrayLiteral;
    if (!element && (op.literalSlot === undefined || site === undefined))
        return false;
    const { a } = s,
        slow = a.unique(element ? "elementSlow" : "literalSlow"),
        done = a.unique(element ? "elementDone" : "literalDone");
    if (element) {
        const index = op.literalElement!,
            offset = ElementsLayout.values + 16 * index;
        a.load("r10", s.payload(op.object));
        a.load("r10", { base: "r10", disp: O.elements });
        a.test("r10", "r10");
        a.jcc("e", slow);
        a.load("rax", { base: "r10", disp: ElementsLayout.capacity });
        a.cmp("rax", index);
        a.jcc("be", slow);
        a.load("rax", s.value(op.source));
        a.store({ base: "r10", disp: offset }, "rax");
        a.load("rax", s.payload(op.source));
        a.store({ base: "r10", disp: offset + 8 }, "rax");
    } else {
        const offset = O.size + 16 * op.literalSlot!;
        a.load("r10", s.payload(op.object));
        a.load("r11", { base: "r10", disp: O.shape });
        a.load("rax", { rip: site! });
        a.cmp("r11", "rax");
        a.jcc("ne", slow);
        a.load("rax", s.value(op.source));
        a.store({ base: "r10", disp: offset }, "rax");
        a.load("rax", s.payload(op.source));
        a.store({ base: "r10", disp: offset + 8 }, "rax");
    }
    s.pushCold(() => {
        a.label(slow);
        s.pointer("rcx", op.object);
        s.pointer("rdx", op.key);
        s.pointer("r8", op.source);
        a.mov("r9", (op.define ? 1 : 0) | (op.strict ? 2 : 0));
        a.call("rt.setProperty");
        a.jmp(done);
    });
    a.label(done);
    return true;
}
