import {
    exactInterval,
    isInt32,
    matchCounter,
    matchStep,
    type IntegerInterval,
} from "../../ir/loop-analysis.js";
import { isLive } from "../../ir/liveness.js";
import type { BlockIR, Operation } from "../../ir/model.js";
import {
    ArrayBufferLayout as B,
    TypedArrayLayout as T,
} from "../../runtime/array-buffer-layout.js";
import type { NamedFragment } from "../machine/model.js";
import type { Assembler, Mem, Reg, Xmm } from "./assembler.js";
import type { packedOpcodes, Ymm } from "./encoder.js";
import type { RegisterLoop } from "./register-loops.js";

type Access = Extract<Operation, { kind: "property" | "setProperty" }>;
type Bound = { constant: number } | { lengthOf: number } | { slot: number };
type Expression =
    | { kind: "load"; access: Access }
    | { kind: "constant"; value: number }
    | { kind: "binary"; operator: string; left: Expression; right: Expression }
    | {
          kind: "select";
          operator: string;
          left: Expression;
          right: Expression;
          yes: Expression;
          no: Expression;
      };

interface Kernel {
    counter: number;
    bound: Bound;
    descending: boolean;
    inclusive: boolean;
    store: Access;
    result: Expression;
    views: Map<number, Reg>;
    selection: boolean;
}
const bases: Reg[] = ["r10", "r11", "rcx", "rdx"];

/** Only consider the true edge of this counter's fixed-view guard. Its
 * access descriptors prove the entire span and reject loop-carried memory
 * dependencies. Follow jumps in execution order, including converted diamonds.
 * The counter must be the only written value live at the next header (also
 * covers loop exits). No calls, effects or deoptimization inside a chunk. */
export function planPackedLoop(
    blocks: BlockIR[],
    loop: RegisterLoop,
    guardedCounter: number,
    live: ReadonlySet<number>,
    floor: number,
): Kernel | undefined {
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const head = byId.get(loop.header)!;
    const defs = new Map<number, Operation[]>();
    for (const id of loop.blocks) {
        const block = byId.get(id)!;
        if (block.exceptionTarget !== undefined) return;
        for (const op of block.operations) {
            if (!("dest" in op)) continue;
            if (defs.has(op.dest)) return;
            defs.set(op.dest, [op]);
        }
    }
    const test = matchCounter(head, loop.members, defs);
    if (!test || test.slot !== guardedCounter) return;
    const { slot: counter, operator } = test;
    for (const slot of defs.keys())
        if (slot !== counter && isLive(live, slot, floor)) return;
    const descending = operator === ">" || operator === ">=";
    const boundOp = defs.get(test.bound)?.[0];
    let bound: Bound;
    if (!boundOp) bound = { slot: test.bound };
    else if (boundOp.kind === "constant" && isInt32(boundOp.value))
        bound = { constant: boundOp.value };
    else if (
        boundOp.kind === "property" &&
        boundOp.typedLength &&
        !defs.has(boundOp.object)
    )
        bound = { lengthOf: boundOp.object };
    else return;
    if (
        head.operations.some(
            (op, i) =>
                i !== test.at && op !== boundOp && op.kind !== "constant",
        )
    )
        return;

    const body: Operation[] = [];
    const seen = new Set<number>([head.id]);
    for (let id = test.body; id !== head.id;) {
        if (seen.has(id) || !loop.members.has(id)) return;
        seen.add(id);
        const block = byId.get(id)!;
        if (block.terminator.kind !== "jump") return;
        body.push(...block.operations);
        id = block.terminator.target;
    }
    const update = body.pop();
    if (
        seen.size !== loop.members.size ||
        !update ||
        matchStep(update, counter, (n) => {
            const op = defs.get(n)?.[0];
            return op?.kind === "constant" && isInt32(op.value)
                ? op.value
                : undefined;
        })?.delta !== (descending ? -1 : 1)
    )
        return;

    const views = new Map<number, Reg>();
    const values = new Map<number, Expression>();
    let store: Access | undefined,
        selection = false;
    for (const op of body) {
        if (op.kind === "property" || op.kind === "setProperty") {
            const x = op.typedAccess;
            if (
                !op.unchecked ||
                !x ||
                x.heapPath ||
                x.slope !== 1 ||
                x.factor !== 0 ||
                !isInt32(x.offset * 8) ||
                defs.has(op.object) ||
                store
            )
                return;
            if (!views.has(op.object)) {
                const base = bases[views.size];
                if (!base) return;
                views.set(op.object, base);
            }
            if (op.kind === "property")
                values.set(op.dest, { kind: "load", access: op });
            else store = op;
        } else if (op.kind === "constant" && typeof op.value === "number") {
            values.set(op.dest, { kind: "constant", value: op.value });
        } else if (op.kind === "copy") {
            const source = values.get(op.source);
            if (source) values.set(op.dest, source);
        } else if (op.kind === "binary") {
            const left = values.get(op.left),
                right = values.get(op.right);
            // Pure index arithmetic can be omitted. Its checked descriptor
            // gives the displacement, but the counter cannot feed lane data.
            if (!left || !right) {
                if (!op.numeric || !["+", "-", "*"].includes(op.operator))
                    return;
                continue;
            }
            if (
                ![
                    "+",
                    "-",
                    "*",
                    "/",
                    "&",
                    "|",
                    "^",
                    ">>>",
                    ">>",
                    "<<",
                ].includes(op.operator)
            )
                return;
            values.set(op.dest, {
                kind: "binary",
                operator: op.operator,
                left,
                right,
            });
        } else if (op.kind === "selectNumber") {
            const left = values.get(op.left),
                right = values.get(op.right),
                yes = values.get(op.yes),
                no = values.get(op.no);
            if (!left || !right || !yes || !no) return;
            selection = true;
            values.set(op.dest, {
                kind: "select",
                operator: op.operator,
                left,
                right,
                yes,
                no,
            });
        } else return;
    }
    if (store?.kind !== "setProperty") return;
    const result = values.get(store.source);
    if (result)
        return {
            counter,
            bound,
            descending,
            inclusive: operator.endsWith("="),
            store,
            result,
            views,
            selection,
        };
}

type Emit = (a: Assembler) => void;
const wordOps: Record<string, keyof typeof packedOpcodes> = {
    "+": "vpaddd",
    "-": "vpsubd",
    "*": "vpmulld",
    "&": "vpand",
    "|": "vpor",
    "^": "vpxor",
};
const doubleOps: Record<string, keyof typeof packedOpcodes> = {
    "+": "vaddpd",
    "-": "vsubpd",
    "*": "vmulpd",
    "/": "vdivpd",
};
const signed = { min: -(2 ** 31), max: 2 ** 31 - 1 },
    unsigned = { min: 0, max: 2 ** 32 - 1 };
const fitsSigned = (x: IntegerInterval) =>
    x.min >= signed.min && x.max <= signed.max;

/** Schedule a bounded expression before emitting anything. Integer lanes
 * retain low words only. Prove every Number intermediate exact even if a
 * later conversion drops high bits. Signed zero is immaterial at word stores.
 * Ordered comparisons require the whole operand to fit a signed lane. */
function schedule(
    k: Kernel,
    word: boolean,
    hoist = true,
): { ops: Emit[]; setup: Emit[] } | undefined {
    const ops: Emit[] = [];
    const setup: Emit[] = [];
    const address = (op: Access): Mem => ({
        base: k.views.get(op.object)!,
        disp: op.typedAccess!.offset * (word ? 4 : 8),
    });
    const registers: Ymm[] = ["ymm0", "ymm1", "ymm2", "ymm3", "ymm4", "ymm5"];
    // Scratch grows from the bottom. A constant hoisted above the back
    // edge must survive *every* instruction, including earlier subtrees.
    // Reserve their high-water mark and retry without hoisting if a later
    // subtree needs a register already reserved for a constant.
    let scratch = 0,
        budget = 32;
    const constants = new Map<number | bigint, Ymm>();
    const splat = (value: number, d: Ymm, once: boolean) => {
        const bits = new DataView(new ArrayBuffer(8));
        bits.setFloat64(0, value, true);
        const immediate = word ? value | 0 : bits.getBigUint64(0, true);
        if (once) {
            const known = constants.get(immediate);
            if (known) return known;
            d = registers.pop()!;
            constants.set(immediate, d);
        }
        const low = ("xmm" + d.slice(3)) as Xmm;
        (once ? setup : ops).push((a) => {
            a.mov("rax", immediate);
            a.vmovq(low, "rax");
            if (word) a.vpbroadcastd(d, low);
            else a.vpbroadcastq(d, low);
        });
        return d;
    };
    function pack(e: Expression, index: number): IntegerInterval | undefined {
        const d = registers[index],
            r = registers[index + 1];
        if (!d || --budget < 0) return;
        scratch = Math.max(scratch, index + 1);
        if (e.kind === "load") {
            ops.push((a) => a.vmovdqu(d, address(e.access)));
            return k.selection
                ? signed
                : { min: signed.min, max: unsigned.max };
        }
        if (e.kind === "constant") {
            if (word && !Number.isSafeInteger(e.value)) return;
            splat(e.value, d, false);
            return { min: e.value, max: e.value };
        }
        if (!r) return;
        const left = pack(e.left, index);
        if (!left) return;
        const op = e.operator;
        if (e.kind === "binary" && word && [">>>", ">>", "<<"].includes(op)) {
            if (e.right.kind !== "constant" || (e.right.value & 31) !== 0)
                return;
            return op === ">>>" ? unsigned : signed;
        }
        let operand = r;
        let right: IntegerInterval | undefined;
        if (
            hoist &&
            e.kind === "binary" &&
            e.right.kind === "constant" &&
            registers.length > scratch
        ) {
            const value = e.right.value;
            if (word && !Number.isSafeInteger(value)) return;
            operand = splat(value, r, true);
            right = { min: value, max: value };
        } else right = pack(e.right, index + 1);
        if (!right) return;
        if (e.kind === "binary") {
            const code = (word ? wordOps : doubleOps)[op];
            if (!code) return;
            ops.push((a) => a.packed(code, d, d, operand));
            if (!word || ["&", "|", "^"].includes(op)) return signed;
            return exactInterval(op, left, right);
        }
        const other = registers[index + 2];
        if (!other) return;
        const greater = op.startsWith(">"),
            equal = op.endsWith("=");
        if (word) {
            if (!fitsSigned(left) || !fitsSigned(right)) return;
            const swap = greater === equal;
            ops.push((a) =>
                a.packed("vpcmpgtd", d, swap ? r : d, swap ? d : r),
            );
        } else {
            ops.push((a) =>
                a.vcmppd(d, greater ? r : d, greater ? d : r, equal ? 18 : 17),
            );
        }
        const yes = pack(e.yes, index + 1),
            no = pack(e.no, index + 2);
        if (!yes || !no) return;
        // Inclusive integer predicates invert the strict mask. Each mask
        // lane is all bits set or clear, so byte blends preserve NaN and -0.
        const invert = word && equal;
        ops.push((a) =>
            a.vpblendvb(d, invert ? r : other, invert ? other : r, d),
        );
        return {
            min: Math.min(yes.min, no.min),
            max: Math.max(yes.max, no.max),
        };
    }
    if (!pack(k.result, 0))
        return constants.size ? schedule(k, word, false) : undefined;
    ops.push((a) => a.vmovdqu(address(k.store), "ymm0"));
    return { ops, setup };
}

/** Memoize at this site. CPUID overwrites nonvolatile RBX, saved in
 * volatile R11 across the leaf probe. No AVX instruction on a miss. */
function dispatch(a: Assembler, fragments: NamedFragment[], scalar: string) {
    const flag = { rip: a.unique("avx2State") },
        ready = a.unique("avx2Ready"),
        missing = a.unique("avx2Missing");
    fragments.push({
        name: flag.rip,
        section: ".data",
        bytes: new Uint8Array(1),
        symbols: {},
        fixups: [],
    });
    a.cmpByte(flag, 1);
    a.jcc("e", ready);
    a.jcc("a", scalar);
    a.mov("r11", "rbx");
    a.mov("rax", 0);
    a.cpuid();
    a.cmp("rax", 7);
    a.jcc("b", missing);
    a.mov("rax", 1);
    a.cpuid();
    const features = 0x1c000000; // XSAVE, OSXSAVE, AVX
    a.and("rcx", features);
    a.cmp("rcx", features);
    a.jcc("ne", missing);
    a.mov("rcx", 0);
    a.xgetbv();
    a.and("rax", 6); // XCR0 enables both XMM and YMM state
    a.cmp("rax", 6);
    a.jcc("ne", missing);
    a.mov("rax", 7);
    a.mov("rcx", 0);
    a.cpuid();
    a.and("rbx", 32);
    a.jcc("e", missing);
    a.mov("rbx", "r11");
    a.storeByte(flag, 1);
    a.jmp(ready);
    a.label(missing);
    a.mov("rbx", "r11");
    a.storeByte(flag, 2);
    a.jmp(scalar);
    a.label(ready);
}

/** Enter before the scalar copy loads registers. The frame is current.
 * Rejoin it with only the counter changed, at the first unprocessed lane. */
export function emitPackedPrefix(
    a: Assembler,
    fragments: NamedFragment[],
    loop: RegisterLoop,
    k: Kernel,
    payload: (n: number) => Mem,
) {
    const words = schedule(k, true),
        doubles = loop.integerViews.size ? undefined : schedule(k, false);
    if (!words && !doubles) return;
    const scalar = a.unique("scalarTail");
    const { counter, bound, descending } = k;
    a.movsd("xmm0", payload(counter));
    a.cvttsd2si("r8", "xmm0");
    if ("constant" in bound) a.mov("r9", bound.constant);
    else if ("lengthOf" in bound) {
        a.load("rax", payload(bound.lengthOf));
        a.load("r9", { base: "rax", disp: T.length });
    } else {
        a.movsd("xmm0", payload(bound.slot));
        a.cvttsd2si("r9", "xmm0");
        a.cvtsi2sd("xmm1", "r9");
        a.ucomisd("xmm0", "xmm1");
        a.jcc("p", scalar);
        a.jcc("ne", scalar);
    }
    // Keep endpoint adjustments and every update exact, even when an
    // inclusive bound puts the final counter one past the int32 domain.
    for (const reg of ["r8", "r9"] as const) {
        a.movsxd("rax", reg);
        a.cmp("rax", reg);
        a.jcc("ne", scalar);
    }
    const dir = descending ? -1 : 1;
    dispatch(a, fragments, scalar);
    const variant = (
        { ops, setup }: NonNullable<ReturnType<typeof schedule>>,
        word: boolean,
        miss: string,
    ) => {
        const lanes = word ? 8 : 4;
        for (const object of k.views.keys()) {
            a.load("rax", payload(object));
            a.load("rax", { base: "rax", disp: T.elementType });
            if (word && !k.selection) {
                a.sub("rax", 6);
                a.cmp("rax", 1);
                a.jcc("a", miss);
            } else {
                a.cmp("rax", word ? 7 : 9);
                a.jcc("ne", miss);
            }
        }
        // Compare the leading counter against the last legal full chunk.
        a.sub("r9", dir * (lanes - Number(k.inclusive)));
        a.cmp("r8", "r9");
        a.jcc(descending ? "l" : "g", scalar);
        for (const [object, base] of k.views) {
            a.load("rax", payload(object));
            a.load(base, { base: "rax", disp: T.buffer });
            a.load(base, { base, disp: B.bytes });
            a.addMemory(base, { base: "rax", disp: T.byteOffset });
            a.mov("rax", "r8");
            if (descending) a.sub("rax", lanes - 1);
            a.shl("rax", word ? 2 : 3);
            a.add(base, "rax");
        }
        const next = a.unique("packed");
        for (const emit of setup) emit(a);
        a.label(next);
        for (const emit of ops) emit(a);
        for (const base of k.views.values()) a.add(base, dir * 32);
        a.add("r8", dir * lanes);
        a.cmp("r8", "r9");
        a.jcc(descending ? "ge" : "le", next);
        a.vzeroupper();
        a.cvtsi2sd("xmm0", "r8");
        a.storesd(payload(counter), "xmm0");
    };
    if (words) {
        const miss = doubles ? a.unique("tryDouble") : scalar;
        variant(words, true, miss);
        if (doubles) {
            a.jmp(scalar);
            a.label(miss);
        }
    }
    if (doubles) variant(doubles, false, scalar);
    a.label(scalar);
}
