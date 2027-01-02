import {
    RuntimeBuilder,
    slot,
    failIf,
    jsonBufferOptions,
    jsonScannerOptions,
} from "./abi.js";
import { emitJsonBuilder, JsonBuilderLayout } from "./json-builder.js";
import {
    initJsonPlans,
    jsonKeyCacheBytes,
    jsonPlanBytes,
    jsonValueCacheBytes,
    largeJsonInputUnits,
} from "./json-parser.js";
import { rootedFn } from "./root-scope.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import {
    prependFunctionBuiltin,
    builtinPropertyRoots,
} from "./function-builtin.js";
import { stringLiteral } from "./value.js";
import {
    BuilderLayout,
    emitUtf8Sequence,
    ifByteBuilder,
    latin1BuilderMode,
} from "./string-builder.js";
import type { Assembler } from "../backend/machine/context.js";

const latin1BuilderArrayThreshold = 4096;
const jsonParseCacheOffset = 168;
const jsonParseValueCacheOffset = jsonParseCacheOffset + jsonKeyCacheBytes;

export const jsonRoots = [
    "rt.JSON",
    "rt.JSON.parse.fn",
    "rt.JSON.stringify.fn",
];
export const jsonPropertyRoots = [
    "rt.globalObject.JSON",
    "rt.JSON.@@toStringTag",
    ...["parse", "stringify"].flatMap((name) =>
        builtinPropertyRoots("rt.JSON." + name + ".fn", name, "rt.JSON"),
    ),
];

// RAX is the current index and R10 is the input length. A rejected block
// falls through with RAX unchanged; a copied block advances slot(104).
function emitQuoteUnitsSwar(
    a: Assembler,
    loop: string,
    observe: QuoteScanner["observe"],
): void {
    // Four units at a time while none of them needs an escape: no unit below
    // 0x20, no quote or backslash, none at 0x8000 or above (surrogates are
    // among them; such text takes the unit loop).
    const single = a.unique("single"),
        lanes = (v: bigint) => v | (v << 16n) | (v << 32n) | (v << 48n);
    const haszero = (src: "rdx") => {
        a.mov("r10", src);
        a.mov("r8", lanes(1n));
        a.sub("r10", "r8");
        a.not(src);
        a.and("r10", src);
        a.or("rcx", "r10");
    };
    a.sub("r10", "rax");
    a.cmp("r10", 4);
    a.jcc("b", single);
    a.mov("r8", "rax");
    a.shl("r8", 1);
    a.load("r10", slot(72));
    a.add("r8", "r10");
    a.load("r11", { base: "r8", disp: 8 });
    observe?.(a, "swarBlocks");
    a.mov("rcx", "r11");
    a.mov("rdx", lanes(0x20n));
    a.sub("rcx", "rdx");
    a.mov("rdx", "r11");
    a.not("rdx");
    a.and("rcx", "rdx");
    a.or("rcx", "r11");
    for (const code of [0x22n, 0x5cn]) {
        a.mov("rdx", lanes(code));
        a.xor("rdx", "r11");
        haszero("rdx");
    }
    a.mov("rdx", lanes(0x8000n));
    a.and("rcx", "rdx");
    a.jcc("ne", single);
    observe?.(a, "swarCopies");
    a.store({ base: "r9" }, "r11");
    a.add("r9", 8);
    a.add("rax", 4);
    a.store(slot(104), "rax");
    a.jmp(loop);
    a.label(single);
}

// The isolated benchmark supplies a wider candidate or diagnostic probes.
// Neither is selected by the compiler. Probes may clobber RCX and flags.
type QuoteScanner = ReturnType<typeof jsonScannerOptions> & {
    vector?: typeof quoteVector;
    observe?: (
        a: Assembler,
        event:
            | "setups"
            | "vectorBlocks"
            | "vectorHits"
            | "swarBlocks"
            | "swarCopies"
            | "scalar",
    ) => void;
};

export const quoteVector = {
    units: 8,
    setup(a: Assembler, bytes: boolean) {
        a.mov("r8", 34);
        a.vectorBroadcast16("xmm3", "r8");
        a.mov("r8", 92);
        a.vectorBroadcast16("xmm4", "r8");
        a.mov("r8", bytes ? 3 : 0xd800 >>> 11);
        a.vectorBroadcast16("xmm5", "r8");
    },
    // R8 points to a full input block. Jump with the byte mask in RDX
    // on a hit, otherwise store one full block at R9.
    copy(a: Assembler, bytes: boolean, hit: string) {
        a.loadXmm128("xmm0", { base: "r8" });
        a.vectorMove("xmm2", "xmm0");
        a.vectorShiftRight16("xmm2", 5);
        a.vectorZero("xmm1");
        a.vectorEqual16("xmm1", "xmm2"); // controls
        if (bytes) {
            // The shifted lanes are 0..2047, so signed > 3 rejects all non-ASCII.
            a.vectorGreaterSigned16("xmm2", "xmm5");
        } else {
            // Exactly D800..DFFF share the same top five bits.
            a.vectorShiftRight16("xmm2", 6);
            a.vectorEqual16("xmm2", "xmm5");
        }
        a.vectorOr("xmm1", "xmm2");
        for (const special of ["xmm3", "xmm4"] as const) {
            a.vectorMove("xmm2", "xmm0");
            a.vectorEqual16("xmm2", special);
            a.vectorOr("xmm1", "xmm2");
        }
        a.vectorMask("rdx", "xmm1");
        a.test("rdx", "rdx");
        a.jcc("ne", hit);
        if (bytes) {
            a.vectorNarrowAscii("xmm0");
            a.storesd({ base: "r9" }, "xmm0");
        } else a.storeXmm128({ base: "r9" }, "xmm0");
    },
};

// Both writers start at index zero. Only volatile registers are used, and
// neither scalar writer calls out or touches the broadcast constants XMM3-5.
// Fall through at the first exceptional unit with RAX and slot(104) in sync.
function emitQuoteScan(
    a: Assembler,
    {
        swar,
        simdMinUnits,
        finishBlock,
        vector = quoteVector,
        observe,
    }: QuoteScanner,
    bytes: boolean,
    loop: string,
    end: string,
): void {
    const width = vector.units;
    if (simdMinUnits && simdMinUnits < width)
        throw new Error("Incomplete JSON vector");
    const single = a.unique("quoteSingle"),
        tail = a.unique("quoteTail");
    a.mov("rax", 0);
    a.store(slot(104), "rax");
    if (finishBlock) a.store(slot(112), "rax");
    if (simdMinUnits) {
        a.load("r10", slot(96));
        a.cmp("r10", simdMinUnits);
        a.jcc("b", tail);
        observe?.(a, "setups");
        vector.setup(a, bytes);
    }
    a.label(loop);
    a.load("rax", slot(104));
    if (finishBlock) {
        // Avoid retrying overlapping vectors on dense escapes or UTF-8.
        // Only complete blocks set this exclusive end. A pair may consume
        // the first unit beyond it, so resume scanning on >=, not just ==.
        a.load("r10", slot(112));
        a.cmp("rax", "r10");
        a.jcc("b", single);
    }
    a.load("r10", slot(96));
    if (simdMinUnits) {
        const scan = a.unique("quoteVector"),
            hit = a.unique("quoteHit"),
            prefix = a.unique("quotePrefix"),
            ready = a.unique("quoteReady");
        // On re-entry from scalar or SWAR the index only increases, so short
        // strings that bypassed setup can never enter the vector loop.
        a.lea("r8", { base: "rax", disp: simdMinUnits });
        a.cmp("r8", "r10");
        a.jcc("a", tail);
        a.sub("r10", "rax");
        a.load("r8", slot(72));
        a.add("r8", 8);
        a.add("r8", "rax");
        a.add("r8", "rax");
        a.label(scan);
        // R10 >= width. Even an exact reservation leaves at least one output
        // unit (or byte) per remaining input unit, plus the closing quote.
        observe?.(a, "vectorBlocks");
        vector.copy(a, bytes, hit);
        a.add("r9", bytes ? width : width * 2);
        a.add("rax", width);
        a.add("r8", width * 2);
        a.sub("r10", width);
        a.cmp("r10", width);
        a.jcc("ae", scan);
        a.store(slot(104), "rax");
        a.jmp(loop);

        // Copy only the safe prefix. Leave even a high surrogate in the
        // last lane for the scalar writer's bounded lookahead.
        a.label(hit);
        observe?.(a, "vectorHits");
        if (finishBlock) {
            a.lea("r10", { base: "rax", disp: width });
            a.store(slot(112), "r10");
        }
        a.bitScanForward("rdx", "rdx");
        a.shr("rdx", Math.log2(a.vectorMaskBitsPerByte) + 1);
        a.add("rax", "rdx");
        a.store(slot(104), "rax");
        a.test("rdx", "rdx");
        a.jcc("e", ready);
        a.label(prefix);
        a.load("r11", { base: "r8" }, 16);
        a.store({ base: "r9" }, "r11", bytes ? 8 : 16);
        a.add("r8", 2);
        a.add("r9", bytes ? 1 : 2);
        a.sub("rdx", 1);
        a.jcc("ne", prefix);
        a.label(ready);
        a.jmp(single);
    }
    a.label(tail);
    a.cmp("rax", "r10");
    a.jcc("ae", end);
    if (swar) {
        if (bytes) emitQuoteBytesSwar(a, loop, observe);
        else emitQuoteUnitsSwar(a, loop, observe);
    }
    a.label(single);
    observe?.(a, "scalar");
    a.shl("rax", 1);
    a.load("r8", slot(72));
    a.add("r8", "rax");
    a.load("r11", { base: "r8", disp: 8 }, 16);
}

/**
 * Writes JSON Quote of the string record at slot(72) (length at slot(96)) to
 * R9, which advances past the closing quote. Uses slot(104) as the index,
 * slot(112) as the optional scalar block end and volatile registers.
 * Calls nothing, so it runs between safepoints.
 */
export function emitQuoteUnits(a: Assembler, scanner: QuoteScanner): void {
    a.mov("r10", 34);
    a.store({ base: "r9" }, "r10", 16);
    a.add("r9", 2);
    const emit = (code: number) => {
        a.mov("r10", code);
        a.store({ base: "r9" }, "r10", 16);
        a.add("r9", 2);
    };
    const emitHex = (shifts: number[]) => {
        for (const shift of shifts) {
            a.mov("rax", "r11");
            if (shift) a.shr("rax", shift);
            a.and("rax", 15);
            const digit = a.unique("digit"),
                ready = a.unique("ready");
            a.cmp("rax", 10);
            a.jcc("b", digit);
            a.add("rax", 87);
            a.jmp(ready);
            a.label(digit);
            a.add("rax", 48);
            a.label(ready);
            a.store({ base: "r9" }, "rax", 16);
            a.add("r9", 2);
        }
    };
    const loop = a.unique("loop"),
        end = a.unique("end"),
        plain = a.unique("plain"),
        escape = a.unique("escape"),
        control = a.unique("control"),
        surrogate = a.unique("surrogate"),
        next = a.unique("next");
    emitQuoteScan(a, scanner, false, loop, end);
    a.cmp("r11", 34);
    a.jcc("e", escape);
    a.cmp("r11", 92);
    a.jcc("e", escape);
    a.cmp("r11", 32);
    a.jcc("b", control);
    a.cmp("r11", 0xd800);
    a.jcc("b", plain);
    a.cmp("r11", 0xdfff);
    a.jcc("be", surrogate);
    a.jmp(plain);
    a.label(escape);
    emit(92);
    a.store({ base: "r9" }, "r11", 16);
    a.add("r9", 2);
    a.jmp(next);
    a.label(control);
    for (const [code, letter] of [
        [8, 98],
        [9, 116],
        [10, 110],
        [12, 102],
        [13, 114],
    ] as const) {
        const skip = a.unique("skip");
        a.cmp("r11", code);
        a.jcc("ne", skip);
        emit(92);
        emit(letter);
        a.jmp(next);
        a.label(skip);
    }
    emit(92);
    emit(117);
    emit(48);
    emit(48);
    emitHex([4, 0]);
    a.jmp(next);
    a.label(surrogate);
    a.cmp("r11", 0xdbff);
    const lone = a.unique("lone");
    a.jcc("a", lone);
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.load("r10", slot(96));
    a.cmp("rax", "r10");
    a.jcc("ae", lone);
    a.shl("rax", 1);
    a.load("r8", slot(72));
    a.add("r8", "rax");
    a.load("r10", { base: "r8", disp: 8 }, 16);
    a.cmp("r10", 0xdc00);
    a.jcc("b", lone);
    a.cmp("r10", 0xdfff);
    a.jcc("a", lone);
    a.store({ base: "r9" }, "r11", 16);
    a.add("r9", 2);
    a.store({ base: "r9" }, "r10", 16);
    a.add("r9", 2);
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.store(slot(104), "rax");
    a.jmp(next);
    a.label(lone);
    emit(92);
    emit(117);
    emitHex([12, 8, 4, 0]);
    a.jmp(next);
    a.label(plain);
    a.store({ base: "r9" }, "r11", 16);
    a.add("r9", 2);
    a.label(next);
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.store(slot(104), "rax");
    a.jmp(loop);
    a.label(end);
    emit(34);
}

// RAX is the current index and R10 is the input length. A rejected block
// falls through with RAX unchanged; a copied block advances slot(104).
function emitQuoteBytesSwar(
    a: Assembler,
    loop: string,
    observe: QuoteScanner["observe"],
): void {
    // Four units at a time while all are ASCII and none needs an escape; their
    // low bytes are packed into four output bytes.
    const single = a.unique("single"),
        lanes = (v: bigint) => v | (v << 16n) | (v << 32n) | (v << 48n);
    a.sub("r10", "rax");
    a.cmp("r10", 4);
    a.jcc("b", single);
    a.mov("r8", "rax");
    a.shl("r8", 1);
    a.load("r10", slot(72));
    a.add("r8", "r10");
    a.load("r11", { base: "r8", disp: 8 });
    observe?.(a, "swarBlocks");
    a.mov("rcx", "r11");
    a.mov("rdx", lanes(0x20n));
    a.sub("rcx", "rdx");
    a.mov("rdx", "r11");
    a.not("rdx");
    a.and("rcx", "rdx");
    for (const code of [0x22n, 0x5cn]) {
        a.mov("rdx", lanes(code));
        a.xor("rdx", "r11");
        a.mov("r10", "rdx");
        a.mov("r8", lanes(1n));
        a.sub("r10", "r8");
        a.not("rdx");
        a.and("r10", "rdx");
        a.or("rcx", "r10");
    }
    a.mov("rdx", lanes(0x8000n));
    a.and("rcx", "rdx");
    a.mov("rdx", lanes(0xff80n));
    a.and("rdx", "r11");
    a.or("rcx", "rdx");
    a.jcc("ne", single);
    observe?.(a, "swarCopies");
    a.mov("rcx", "r11");
    a.shr("rcx", 8);
    a.or("rcx", "r11");
    a.mov("rdx", 0x0000ffff0000ffffn);
    a.and("rcx", "rdx");
    a.mov("rdx", "rcx");
    a.shr("rdx", 16);
    a.or("rcx", "rdx");
    a.store({ base: "r9" }, "rcx", 32);
    a.add("r9", 4);
    a.add("rax", 4);
    a.store(slot(104), "rax");
    a.jmp(loop);
    a.label(single);
}

/**
 * emitQuoteUnits for a UTF-8 builder (#155): writes JSON Quote of the string
 * at slot(72) (length at slot(96)) to R9 as UTF-8 bytes. Escapes are the
 * same; a paired surrogate becomes one four-byte sequence and a lone one the
 * \uXXXX escape. At most six bytes per unit. Uses the same slots and
 * registers.
 */
export function emitQuoteBytes(
    a: Assembler,
    allowLatin1: boolean,
    scanner: QuoteScanner,
): void {
    const emit = (code: number) => {
        a.mov("r10", code);
        a.store({ base: "r9" }, "r10", 8);
        a.add("r9", 1);
    };
    const emitHex = (shifts: number[]) => {
        for (const shift of shifts) {
            a.mov("rax", "r11");
            if (shift) a.shr("rax", shift);
            a.and("rax", 15);
            const digit = a.unique("digit"),
                ready = a.unique("ready");
            a.cmp("rax", 10);
            a.jcc("b", digit);
            a.add("rax", 87);
            a.jmp(ready);
            a.label(digit);
            a.add("rax", 48);
            a.label(ready);
            a.store({ base: "r9" }, "rax", 8);
            a.add("r9", 1);
        }
    };
    emit(34);
    const loop = a.unique("loop"),
        end = a.unique("end"),
        plain = a.unique("plain"),
        escape = a.unique("escape"),
        control = a.unique("control"),
        two = a.unique("two"),
        three = a.unique("three"),
        surrogate = a.unique("surrogate"),
        next = a.unique("next");
    emitQuoteScan(a, scanner, true, loop, end);
    a.cmp("r11", 34);
    a.jcc("e", escape);
    a.cmp("r11", 92);
    a.jcc("e", escape);
    a.cmp("r11", 32);
    a.jcc("b", control);
    a.cmp("r11", 0x80);
    a.jcc("b", plain);
    if (allowLatin1) {
        a.load("r10", slot(40));
        a.load("r10", { base: "r10", disp: BuilderLayout.mode });
        a.cmp("r10", latin1BuilderMode);
        a.jcc("e", plain);
    }
    a.cmp("r11", 0x800);
    a.jcc("b", two);
    a.cmp("r11", 0xd800);
    a.jcc("b", three);
    a.cmp("r11", 0xdfff);
    a.jcc("be", surrogate);
    a.jmp(three);
    a.label(escape);
    emit(92);
    a.store({ base: "r9" }, "r11", 8);
    a.add("r9", 1);
    a.jmp(next);
    a.label(control);
    for (const [code, letter] of [
        [8, 98],
        [9, 116],
        [10, 110],
        [12, 102],
        [13, 114],
    ] as const) {
        const skip = a.unique("skip");
        a.cmp("r11", code);
        a.jcc("ne", skip);
        emit(92);
        emit(letter);
        a.jmp(next);
        a.label(skip);
    }
    emit(92);
    emit(117);
    emit(48);
    emit(48);
    emitHex([4, 0]);
    a.jmp(next);
    a.label(surrogate);
    a.cmp("r11", 0xdbff);
    const lone = a.unique("lone");
    a.jcc("a", lone);
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.load("r10", slot(96));
    a.cmp("rax", "r10");
    a.jcc("ae", lone);
    a.shl("rax", 1);
    a.load("r8", slot(72));
    a.add("r8", "rax");
    a.load("r10", { base: "r8", disp: 8 }, 16);
    a.cmp("r10", 0xdc00);
    a.jcc("b", lone);
    a.cmp("r10", 0xdfff);
    a.jcc("a", lone);
    a.sub("r11", 0xd800);
    a.shl("r11", 10);
    a.add("r11", "r10");
    a.add("r11", 0x10000 - 0xdc00);
    emitUtf8Sequence(a, 4, "r11", "r8", "r9");
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.store(slot(104), "rax");
    a.jmp(next);
    a.label(lone);
    emit(92);
    emit(117);
    emitHex([12, 8, 4, 0]);
    a.jmp(next);
    a.label(two);
    emitUtf8Sequence(a, 2, "r11", "r8", "r9");
    a.jmp(next);
    a.label(three);
    emitUtf8Sequence(a, 3, "r11", "r8", "r9");
    a.jmp(next);
    a.label(plain);
    a.store({ base: "r9" }, "r11", 8);
    a.add("r9", 1);
    a.label(next);
    a.load("rax", slot(104));
    a.add("rax", 1);
    a.store(slot(104), "rax");
    a.jmp(loop);
    a.label(end);
    emit(34);
}

export function emitJson(b: RuntimeBuilder): void {
    b.data("rt.jsonParseHintAfterGc", new Uint8Array(8), ".data");
    emitJsonBuilder(b);
    const { segmented, adaptive } = jsonBufferOptions();
    const scanner = jsonScannerOptions();
    b.bundle.fragments.push({
        name: "rt.JSON",
        section: ".data",
        alignment: 8,
        bytes: new Uint8Array(O.size),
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
    prependFunctionBuiltin(b, "rt.JSON.parse.fn", "parse", 2, "rt.JSON");
    prependFunctionBuiltin(
        b,
        "rt.JSON.stringify.fn",
        "stringify",
        3,
        "rt.JSON",
    );
    for (const [name, value] of [
        ["JSON", "JSON"],
        ["null", "null"],
        ["true", "true"],
        ["false", "false"],
    ] as const)
        b.bundle.fragments.push(stringLiteral("rt.json." + name, value));
    const json = b.bundle.fragments.find((f) => f.name === "rt.JSON")!,
        head = json.fixups.find((f) => f.offset === O.properties)!;
    const tag = new Uint8Array(P.size);
    tag[P.value] = 4;
    tag[P.attributes] = A.configurable;
    b.bundle.fragments.push({
        name: "rt.JSON.@@toStringTag",
        section: ".data",
        alignment: 8,
        bytes: tag,
        symbols: {},
        fixups: [
            { offset: P.next, kind: "va64", target: head.target, addend: 0 },
            {
                offset: P.key,
                kind: "va64",
                target: "rt.Symbol.toStringTag.value",
                addend: 0,
            },
            {
                offset: P.value + 8,
                kind: "va64",
                target: "rt.json.JSON",
                addend: 0,
            },
        ],
    });
    head.target = "rt.JSON.@@toStringTag";
    const global = b.bundle.fragments.find(
            (f) => f.name === "rt.globalObject",
        )!,
        globalHead = global.fixups.find((f) => f.offset === O.properties)!;
    const property = new Uint8Array(P.size);
    property[P.value] = 5;
    property[P.attributes] = A.writable | A.configurable;
    b.bundle.fragments.push({
        name: "rt.globalObject.JSON",
        section: ".data",
        alignment: 8,
        bytes: property,
        symbols: {},
        fixups: [
            {
                offset: P.next,
                kind: "va64",
                target: globalHead.target,
                addend: 0,
            },
            { offset: P.key, kind: "va64", target: "rt.json.JSON", addend: 0 },
            { offset: P.value + 8, kind: "va64", target: "rt.JSON", addend: 0 },
        ],
    });
    globalHead.target = "rt.globalObject.JSON";

    // JSON.parse: ToString, the value through rt.jsonParseAt (json-parser.ts),
    // only JSON whitespace after it, then the reviver traversal.
    rootedFn(
        b,
        "rt.JSON.parse.fn.code",
        jsonParseValueCacheOffset + jsonValueCacheBytes + 16 + jsonPlanBytes,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
            { kind: "locals", offset: 64, count: 1 },
            { kind: "locals", offset: 112, count: 3 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.cmp("rdx", 2);
            const noReviver = a.unique("noReviver");
            a.jcc("b", noReviver);
            for (const n of [0, 8]) {
                a.load("rax", { base: "r8", disp: 16 + n });
                a.store(slot(112 + n), "rax");
            }
            a.label(noReviver);
            a.test("rdx", "rdx");
            const supplied = a.unique("supplied");
            a.jcc("ne", supplied);
            a.lea("rdx", { rip: "rt.undefinedValue" });
            const convert = a.unique("convert");
            a.jmp(convert);
            a.label(supplied);
            a.mov("rdx", "r8");
            a.label(convert);
            a.lea("rcx", slot(64));
            a.call("rt.toString");
            // The value, then only JSON whitespace up to the end of the text.
            const done = a.unique("done"),
                invalid = a.unique("invalid"),
                trailing = a.unique("trailing"),
                complete = a.unique("complete");
            // Initialize the epochs of the separate key and short-value caches.
            a.mov("rax", -1);
            a.store(slot(jsonParseCacheOffset), "rax");
            a.store(slot(jsonParseValueCacheOffset), "rax");
            initJsonPlans(a, jsonParseCacheOffset);
            a.load("rcx", slot(40));
            a.lea("rdx", slot(64));
            a.mov("r8", 0);
            a.lea("r9", slot(jsonParseCacheOffset));
            a.call("rt.jsonParseAt");
            a.store(slot(80), "rax");
            a.load("r10", slot(72));
            a.load("rax", { base: "r10" });
            a.store(slot(88), "rax");
            a.label(trailing);
            a.load("rax", slot(80));
            a.load("r10", slot(88));
            a.cmp("rax", "r10");
            a.jcc("ae", complete);
            a.shl("rax", 1);
            a.load("r10", slot(72));
            a.add("r10", "rax");
            a.load("r11", { base: "r10", disp: 8 }, 16);
            for (const code of [9, 10, 13, 32]) {
                a.cmp("r11", code);
                a.jcc("e", "rt.JSON.parse.trailingNext");
            }
            a.jmp(invalid);
            a.label("rt.JSON.parse.trailingNext");
            a.load("rax", slot(80));
            a.add("rax", 1);
            a.store(slot(80), "rax");
            a.jmp(trailing);
            a.label(complete);
            a.jmp(done);
            a.label(invalid);
            a.lea("rcx", slot(64));
            a.load("rdx", slot(80));
            a.mov("r8", 1);
            a.call("rt.jsonThrowSyntaxError");
            a.label(done);
            a.load("rax", slot(112));
            const noWalk = a.unique("noWalk");
            a.cmp("rax", 5);
            a.jcc("ne", noWalk);
            a.load("r10", slot(120));
            a.load("rax", { base: "r10", disp: O.kind });
            a.cmp("rax", 2);
            a.jcc("ne", noWalk);
            a.load("rcx", slot(40));
            for (const n of [0, 8]) {
                a.load("rax", { base: "rcx", disp: n });
                a.store(slot(128 + n), "rax");
            }
            a.lea("rcx", slot(144));
            a.mov("rdx", 0);
            a.mov("r8", 0);
            a.call("rt.newObject");
            a.mov("rax", 4);
            a.store(slot(96), "rax");
            a.lea("rax", { rip: "rt.str.empty" });
            a.store(slot(104), "rax");
            a.lea("rcx", slot(144));
            a.lea("rdx", slot(96));
            a.lea("r8", slot(128));
            a.mov("r9", 1);
            a.call("rt.setProperty");
            a.load("rcx", slot(40));
            a.lea("rdx", slot(144));
            a.lea("r8", slot(96));
            a.lea("r9", slot(112));
            a.call("rt.jsonRevive");
            a.label(noWalk);
            // A many-megabyte input may become unreachable once the parser
            // returns. Request collection at the next existing safepoint so
            // subsequent allocations can reuse that storage.
            const defer = a.unique("defer");
            a.load("rax", slot(88));
            a.cmp("rax", largeJsonInputUnits);
            a.jcc("b", defer);
            a.load("rax", { rip: "rt.gcCount" });
            a.cmpMemory("rax", { rip: "rt.jsonParseHintAfterGc" });
            a.jcc("b", defer);
            // Wait for another collection after the requested one. A loop
            // parsing the same retained input cannot force every collection.
            a.add("rax", 2);
            a.store({ rip: "rt.jsonParseHintAfterGc" }, "rax");
            a.storeByte({ rip: "rt.gcNeeded" }, 1);
            a.label(defer);
        },
    );

    // RCX string record, RDX UTF-8 flag -> RAX exact quoted output length.
    // Called only when the pessimistic reservation does not already fit.
    // No allocation, callbacks or safepoints: input remains rooted by the owner.
    b.fn("rt.jsonQuotedLength", 40, (a) => {
        a.load("r8", { base: "rcx" });
        a.add("rcx", 8);
        a.mov("rax", 2);
        const loop = a.unique("loop"),
            done = a.unique("done"),
            next = a.unique("next"),
            escape = a.unique("escape"),
            control = a.unique("control"),
            lone = a.unique("lone"),
            plain = a.unique("plain"),
            pair = a.unique("pair");
        a.label(loop);
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("r10", { base: "rcx" }, 16);
        a.cmp("r10", 32);
        a.jcc("b", control);
        for (const code of [34, 92]) {
            a.cmp("r10", code);
            a.jcc("e", escape);
        }
        a.cmp("r10", 0xd800);
        a.jcc("b", plain);
        a.cmp("r10", 0xdfff);
        a.jcc("a", plain);
        a.cmp("r10", 0xdbff);
        a.jcc("a", lone);
        a.cmp("r8", 2);
        a.jcc("b", lone);
        a.load("r11", { base: "rcx", disp: 2 }, 16);
        a.cmp("r11", 0xdc00);
        a.jcc("b", lone);
        a.cmp("r11", 0xdfff);
        a.jcc("a", lone);
        a.add("rax", 2);
        a.cmp("rdx", 1);
        a.jcc("ne", pair);
        a.add("rax", 2);
        a.label(pair);
        a.add("rcx", 2);
        a.sub("r8", 1);
        a.jmp(next);
        a.label(plain);
        a.add("rax", 1);
        a.cmp("rdx", 1);
        a.jcc("ne", next);
        a.cmp("r10", 0x80);
        a.jcc("b", next);
        a.add("rax", 1);
        a.cmp("r10", 0x800);
        a.jcc("b", next);
        a.add("rax", 1);
        a.jmp(next);
        a.label(control);
        for (const code of [8, 9, 10, 12, 13]) {
            a.cmp("r10", code);
            a.jcc("e", escape);
        }
        a.label(lone);
        a.add("rax", 6);
        a.jmp(next);
        a.label(escape);
        a.add("rax", 2);
        a.label(next);
        a.add("rcx", 2);
        a.sub("r8", 1);
        a.jmp(loop);
        a.label(done);
    });
    // RCX string builder, RDX string record: appends JSON Quote of the string
    // directly. The common case keeps the existing reservation when it fits;
    // otherwise measure actual escaping before allocating (independent of growth).
    b.fn("rt.builderAppendQuoted", 120, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(72), "rdx");
        a.load("rax", { base: "rdx" });
        a.store(slot(96), "rax");
        a.mov("r10", 0x1fffffffffffffn);
        a.cmp("rax", "r10");
        failIf(a, "a", "rt.throwRangeError");
        if (!segmented) {
            const scan = a.unique("latin1Scan"),
                tail = a.unique("latin1Tail"),
                promote = a.unique("wideQuote"),
                checked = a.unique("quoteChecked");
            a.load("r10", { base: "rcx", disp: BuilderLayout.mode });
            a.cmp("r10", latin1BuilderMode);
            a.jcc("ne", checked);
            a.mov("r8", "rax");
            a.lea("r9", { base: "rdx", disp: 8 });
            a.mov("r11", 0xff00ff00ff00ff00n);
            a.label(scan);
            a.cmp("r8", 4);
            a.jcc("b", tail);
            a.load("r10", { base: "r9" });
            a.test("r10", "r11");
            a.jcc("ne", promote);
            a.add("r9", 8);
            a.sub("r8", 4);
            a.jmp(scan);
            a.label(tail);
            a.test("r8", "r8");
            a.jcc("e", checked);
            a.load("r10", { base: "r9" }, 16);
            a.cmp("r10", 0xff);
            a.jcc("a", promote);
            a.add("r9", 2);
            a.sub("r8", 1);
            a.jmp(tail);
            a.label(promote);
            a.call("rt.builderPromoteLatin1");
            a.load("rcx", slot(40));
            a.label(checked);
            a.load("rax", slot(96));
        }
        a.mov("r10", 6);
        a.imul("rax", "r10");
        a.add("rax", 2);
        if (adaptive) {
            a.load("r10", { base: "rcx", disp: BuilderLayout.capacity });
            a.load("r11", { base: "rcx", disp: BuilderLayout.length });
            a.sub("r10", "r11");
            a.cmp("rax", "r10");
            const fits = a.unique("fits");
            a.jcc("be", fits);
            a.load("rdx", { base: "rcx", disp: BuilderLayout.mode });
            a.load("rcx", slot(72));
            a.call("rt.jsonQuotedLength");
            a.load("rcx", slot(40));
            a.label(fits);
        }
        a.mov("rdx", "rax");
        a.load("r10", { base: "rcx", disp: BuilderLayout.length });
        a.add("r10", "rax");
        failIf(a, "b", "rt.throwRangeError");
        a.mov("r11", 0x1ffffffffffffffn);
        a.cmp("r10", "r11");
        failIf(a, "a", "rt.throwRangeError");
        a.call(segmented ? "rt.jsonBuilderReserve" : "rt.builderReserve");
        a.load("rcx", slot(40));
        const bytes = a.unique("bytes"),
            appended = a.unique("appended");
        ifByteBuilder(a, "rcx", bytes);
        a.load("rax", { base: "rcx", disp: BuilderLayout.length });
        a.shl("rax", 1);
        a.load("r9", { base: "rcx", disp: BuilderLayout.buffer });
        a.add("r9", "rax");
        a.store(slot(48), "r9");
        emitQuoteUnits(a, scanner);
        a.load("r10", slot(48));
        a.sub("r9", "r10");
        a.shr("r9", 1);
        a.jmp(appended);
        // A byte builder reserved the same count, in bytes.
        a.label(bytes);
        a.load("rax", { base: "rcx", disp: BuilderLayout.length });
        a.load("r9", { base: "rcx", disp: BuilderLayout.buffer });
        a.add("r9", "rax");
        a.store(slot(48), "r9");
        emitQuoteBytes(a, !segmented, scanner);
        a.load("r10", slot(48));
        a.sub("r9", "r10");
        a.label(appended);
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: BuilderLayout.length });
        a.add("rax", "r9");
        a.store({ base: "rcx", disp: BuilderLayout.length }, "rax");
    });
    rootedFn(
        b,
        "rt.jsonQuote",
        120,
        [
            { kind: "output", register: "rcx" },
            { kind: "locals", offset: 64, count: 2 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.mov("rax", 4);
            a.store(slot(64), "rax");
            a.store(slot(72), "rdx");
            a.load("rax", { base: "rdx" });
            a.store(slot(96), "rax");
            a.mov("r10", 12);
            a.imul("rax", "r10");
            a.add("rax", 12);
            a.mov("rcx", "rax");
            a.call("rt.alloc");
            a.mov("r10", 4);
            a.store(slot(80), "r10");
            a.store(slot(88), "rax");
            a.lea("r9", { base: "rax", disp: 8 });
            emitQuoteUnits(a, scanner);
            a.load("rax", slot(88));
            a.add("rax", 8);
            a.sub("r9", "rax");
            a.shr("r9", 1);
            a.load("rax", slot(88));
            a.store({ base: "rax" }, "r9");
            a.load("rcx", slot(40));
            a.mov("rax", 4);
            a.store({ base: "rcx" }, "rax");
            a.load("rax", slot(88));
            a.store({ base: "rcx", disp: 8 }, "rax");
        },
    );

    // State record at slot 112: replacer, gap, indent, then the string builder
    // (string-builder.ts) every nested rt.jsonStringifyValue appends to.
    // rt.jsonStringifyBytes (#155, __nonaJsonStringifyBytes of
    // nona:internal/native) is the same with the builder in UTF-8 mode: it
    // returns a Uint8Array of the UTF-8 bytes of what JSON.stringify returns,
    // or undefined. A cleanup record owns all temporary buffers until completion,
    // including exceptions from reentrant user callbacks.
    for (const [name, utf8] of [
        ["rt.JSON.stringify.fn.code", false],
        ["rt.jsonStringifyBytes.code", true],
    ] as const)
        rootedFn(
            b,
            name,
            248,
            [
                { kind: "output", register: "rcx" },
                { kind: "range", register: "r8", count: "rdx" },
                { kind: "locals", offset: 64, count: 6 },
            ],
            (a) => {
                a.store(slot(40), "rcx");
                a.store(slot(48), "rdx");
                a.store(slot(56), "r8");
                a.mov("rax", 0);
                for (
                    let offset = 160;
                    offset < 160 + JsonBuilderLayout.size;
                    offset += 8
                )
                    a.store(slot(offset), "rax");
                // cleanupHead records with a null object own a JSON builder at +16.
                a.store(slot(224), "rax");
                a.lea("rax", slot(160));
                a.store(slot(232), "rax");
                a.load("rax", { rip: "rt.cleanupHead" });
                a.store(slot(216), "rax");
                a.lea("rax", slot(216));
                a.store({ rip: "rt.cleanupHead" }, "rax");
                if (utf8) {
                    a.mov("rax", 1);
                    a.store(slot(160 + BuilderLayout.mode), "rax");
                }
                a.test("rdx", "rdx");
                const supplied = a.unique("supplied");
                a.jcc("ne", supplied);
                a.lea("r8", { rip: "rt.undefinedValue" });
                a.label(supplied);
                for (const n of [0, 8]) {
                    a.load("rax", { base: "r8", disp: n });
                    a.store(slot(64 + n), "rax");
                }
                a.cmp("rdx", 2);
                const noReplacer = a.unique("noReplacer");
                a.jcc("b", noReplacer);
                for (const n of [0, 8]) {
                    a.load("rax", { base: "r8", disp: 16 + n });
                    a.store(slot(112 + n), "rax");
                }
                a.label(noReplacer);
                a.lea("rcx", slot(112));
                a.lea("rdx", slot(112));
                a.call("rt.jsonBuildPropertyList");
                a.load("rax", slot(48));
                a.cmp("rax", 3);
                const noSpace = a.unique("noSpace"),
                    spaceReady = a.unique("spaceReady");
                a.jcc("b", noSpace);
                a.load("r10", slot(56));
                a.lea("rdx", { base: "r10", disp: 32 });
                a.jmp(spaceReady);
                a.label(noSpace);
                a.lea("rdx", { rip: "rt.undefinedValue" });
                a.label(spaceReady);
                a.lea("rcx", slot(128));
                a.call("rt.jsonNormalizeGap");
                if (!utf8 && !segmented) {
                    // The pretty separators and indentation are ASCII. Quoted
                    // values keep one byte per code unit until a wide value
                    // causes promotion. Lengths stay in code units.
                    const wide = a.unique("wide"),
                        scanGap = a.unique("scanGap");
                    a.load("rax", slot(64));
                    a.cmp("rax", 5);
                    a.jcc("ne", wide);
                    a.load("rax", slot(72));
                    a.load("r10", { base: "rax", disp: O.kind });
                    a.cmp("r10", 1);
                    a.jcc("ne", wide);
                    a.load("r10", { base: "rax", disp: O.length });
                    a.cmp("r10", latin1BuilderArrayThreshold);
                    a.jcc("b", wide);
                    a.load("rax", slot(136));
                    a.load("r10", { base: "rax" });
                    a.test("r10", "r10");
                    a.jcc("e", wide);
                    a.lea("rax", { base: "rax", disp: 8 });
                    a.label(scanGap);
                    a.load("r11", { base: "rax" }, 16);
                    a.cmp("r11", 0x7f);
                    a.jcc("a", wide);
                    a.add("rax", 2);
                    a.sub("r10", 1);
                    a.jcc("ne", scanGap);
                    a.mov("rax", latin1BuilderMode);
                    a.store(slot(160 + BuilderLayout.mode), "rax");
                    a.label(wide);
                }
                a.mov("rax", 4);
                a.store(slot(144), "rax");
                a.lea("rax", { rip: "rt.str.empty" });
                a.store(slot(152), "rax");
                a.mov("rax", 4);
                a.store(slot(96), "rax");
                a.lea("rax", { rip: "rt.str.empty" });
                a.store(slot(104), "rax");
                // The wrapper {"": value} is only observable as a replacer function's
                // `this`; without one the holder stays undefined.
                {
                    const noWrapper = a.unique("noWrapper");
                    a.mov("rax", 0);
                    a.store(slot(80), "rax");
                    a.store(slot(88), "rax");
                    a.load("rax", slot(112));
                    a.cmp("rax", 5);
                    a.jcc("ne", noWrapper);
                    a.load("r10", slot(120));
                    a.load("rax", { base: "r10", disp: O.kind });
                    a.cmp("rax", 2);
                    a.jcc("ne", noWrapper);
                    a.lea("rcx", slot(80));
                    a.mov("rdx", 0);
                    a.mov("r8", 0);
                    a.call("rt.newObject");
                    a.lea("rcx", slot(80));
                    a.lea("rdx", slot(96));
                    a.lea("r8", slot(64));
                    a.mov("r9", 1);
                    a.call("rt.setProperty");
                    a.label(noWrapper);
                }
                a.lea("rax", slot(112));
                a.store(slot(32), "rax");
                a.load("rcx", slot(40));
                a.lea("rdx", slot(64));
                a.lea("r8", slot(96));
                a.lea("r9", slot(80));
                a.call("rt.jsonStringifyValue");
                const omitted = a.unique("omitted");
                a.load("rcx", slot(40));
                a.load("rax", { base: "rcx" });
                a.test("rax", "rax");
                a.jcc("e", omitted);
                a.lea("rcx", slot(160));
                a.load("rdx", slot(40));
                a.call(
                    segmented
                        ? utf8
                            ? "rt.jsonBuilderFinishBytes"
                            : "rt.jsonBuilderFinish"
                        : utf8
                          ? "rt.builderFinishBytes"
                          : "rt.builderFinish",
                );
                a.label(omitted);
                a.lea("rcx", slot(160));
                a.call("rt.jsonBuilderDispose");
                a.load("rax", slot(216));
                a.store({ rip: "rt.cleanupHead" }, "rax");
            },
        );
}
