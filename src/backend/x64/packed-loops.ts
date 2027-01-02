import {
    counterIndex,
    invariantIndex,
    transferIndex,
    type AffineIndex,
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
    adjustment: number;
    reduction?: { slot: number; result: Expression };
    outputs: { store: Access; result: Expression }[];
    streams: Stream[];
    addresses: Map<Access, Stream>;
    selection: boolean;
}
interface Stream {
    object: number;
    index: AffineIndex;
    base?: Reg;
    spill: number;
    read: boolean;
    written: boolean;
}
const bases: Reg[] = ["r10", "r11", "rcx", "rdx"];

/** Only consider the true edge of this counter's fixed-view guard. Its
 * access descriptors prove the entire span and reject loop-carried memory
 * dependencies. Follow jumps in execution order, including converted diamonds.
 * Only the counter and an optional ordered sum may be loop-carried.
 * No calls or deoptimization inside a chunk. */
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
    const carried = [...defs.keys()].filter(
        (slot) => slot !== counter && isLive(live, slot, floor),
    );
    if (carried.length > 1) return;
    const descending = operator === ">" || operator === ">=";
    const boundOp = defs.get(test.bound)?.[0];
    let bound: Bound,
        adjustment = 0;
    if (!boundOp) bound = { slot: test.bound };
    else if (boundOp.kind === "constant" && isInt32(boundOp.value))
        bound = { constant: boundOp.value };
    else if (
        boundOp.kind === "property" &&
        boundOp.typedLength &&
        !defs.has(boundOp.object)
    )
        bound = { lengthOf: boundOp.object };
    else if (
        boundOp.kind === "binary" &&
        !defs.has(boundOp.left) &&
        ["+", "-"].includes(boundOp.operator)
    ) {
        const offset = defs.get(boundOp.right)?.[0];
        if (offset?.kind !== "constant" || !isInt32(offset.value)) return;
        bound = { slot: boundOp.left };
        adjustment = boundOp.operator === "+" ? offset.value : -offset.value;
    } else return;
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

    const streams: Stream[] = [],
        addresses = new Map<Access, Stream>();
    const values = new Map<number, Expression>();
    const outputs: Kernel["outputs"] = [];
    const written = new Set<number>();
    let reduction: Kernel["reduction"],
        selection = false;
    // Reconstruct the checked indices after slot renaming and inlining.
    // Adjacent stencil taps share a moving base and differ by displacement.
    // A fact assumes numeric invariants. Only the guard for an actual
    // access validates that assumption. Trace its key through the unique
    // definitions, including copies and intermediate affine expressions.
    const indices = new Set<number>();
    for (let i = body.length - 1; i >= 0; i--) {
        const op = body[i]!;
        if (op.kind === "property" || op.kind === "setProperty")
            indices.add(op.key);
        else if (op.kind === "copy" && indices.has(op.dest))
            indices.add(op.source);
        else if (op.kind === "binary" && indices.has(op.dest)) {
            indices.add(op.left);
            indices.add(op.right);
        }
    }
    const facts = new Map<number, AffineIndex>();
    const get = (slot: number) =>
        slot === counter
            ? counterIndex
            : !defs.has(slot)
              ? invariantIndex(slot)
              : facts.get(slot);
    for (const op of body) {
        const fact = transferIndex(op, get);
        if (fact && "dest" in op) facts.set(op.dest, fact);
        if (op.kind === "property" || op.kind === "setProperty") {
            const x = op.typedAccess,
                index = get(op.key);
            if (
                !op.unchecked ||
                !x ||
                x.heapPath ||
                x.scalarOnly ||
                !index ||
                index.slope !== 1 ||
                index.factor !== x.factor ||
                index.offset !== x.offset ||
                !isInt32(index.offset * 8) ||
                ![0, 1].includes(index.factor) ||
                defs.has(op.object) ||
                written.has(x.descriptor)
            )
                return;
            let stream = streams.find(
                (s) =>
                    s.object === op.object &&
                    s.index.invariant === index.invariant &&
                    s.index.factor === index.factor &&
                    s.index.second === index.second &&
                    s.index.sign === index.sign &&
                    s.index.strideSlot === index.strideSlot,
            );
            if (!stream) {
                if (streams.length >= 6) return;
                stream = {
                    object: op.object,
                    index,
                    base: bases[streams.length],
                    spill: 128 + 8 * streams.length,
                    read: false,
                    written: false,
                };
                streams.push(stream);
            }
            addresses.set(op, stream);
            if (op.kind === "property") {
                stream.read = true;
                values.set(op.dest, { kind: "load", access: op });
            } else {
                const result = values.get(op.source);
                if (!result || outputs.length >= 4) return;
                stream.written = true;
                written.add(x.descriptor);
                outputs.push({ store: op, result });
            }
        } else if (
            op.kind === "unary" &&
            op.operator === "isNullish" &&
            streams.some((s) => s.object === op.argument)
        ) {
            continue;
        } else if (op.kind === "constant" && typeof op.value === "number") {
            values.set(op.dest, { kind: "constant", value: op.value });
        } else if (op.kind === "copy") {
            const source = values.get(op.source);
            if (source) values.set(op.dest, source);
        } else if (op.kind === "binary") {
            const left = values.get(op.left),
                right = values.get(op.right);
            if (op.dest === carried[0]) {
                if (
                    op.left !== op.dest ||
                    op.operator !== "+" ||
                    !op.numeric ||
                    !right
                )
                    return;
                reduction = { slot: op.dest, result: right };
                continue;
            }
            // Pure index arithmetic can be omitted. Its checked descriptor
            // gives the displacement, but the counter cannot feed lane data.
            if (!left || !right) {
                if (
                    !(fact && indices.has(op.dest)) &&
                    (!op.numeric || !["+", "-", "*"].includes(op.operator))
                )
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
    if (
        !streams.length ||
        (carried.length ? !reduction || outputs.length : !outputs.length)
    )
        return;
    return {
        counter,
        bound,
        descending,
        inclusive: operator.endsWith("="),
        adjustment,
        outputs,
        reduction,
        streams,
        addresses,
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
    convert: boolean,
    scratchAt: (offset: number) => Mem,
    payload: (slot: number) => Mem,
    hoist = true,
): { ops: Emit[]; setup: Emit[]; finish: Emit[] } | undefined {
    const ops: Emit[] = [];
    const setup: Emit[] = [];
    const finish: Emit[] = [];
    const address = (a: Assembler, op: Access): Mem => {
        const stream = k.addresses.get(op)!;
        if (!stream.base) a.load("rax", scratchAt(stream.spill));
        return {
            base: stream.base ?? "rax",
            disp:
                op.typedAccess!.offset *
                (word || (convert && stream.read) ? 4 : 8),
        };
    };
    const registers: Ymm[] = ["ymm0", "ymm1", "ymm2", "ymm3", "ymm4", "ymm5"];
    // Scratch grows from the bottom. A constant hoisted above the back
    // edge must survive *every* instruction, including earlier subtrees.
    // Reserve their high-water mark and retry without hoisting if a later
    // subtree needs a register already reserved for a constant.
    let scratch = 0,
        budget = 96;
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
        const d = registers[index];
        if (!d || --budget < 0) return;
        scratch = Math.max(scratch, index + 1);
        if (e.kind === "load") {
            ops.push((a) =>
                convert
                    ? a.vcvtdq2pd(d, address(a, e.access))
                    : a.vmovdqu(d, address(a, e.access)),
            );
            return k.selection
                ? signed
                : { min: signed.min, max: unsigned.max };
        }
        if (e.kind === "constant") {
            if (word && !Number.isSafeInteger(e.value)) return;
            splat(e.value, d, false);
            return { min: e.value, max: e.value };
        }
        const left = pack(e.left, index);
        // Packing the left subtree can reserve the next register for a
        // hoisted broadcast. Retry without hoisting before using it as scratch.
        const r = registers[index + 1];
        if (!left || !r) return;
        const op = e.operator;
        if (e.kind === "binary" && word && [">>>", ">>", "<<"].includes(op)) {
            if (e.right.kind !== "constant" || !Number.isInteger(e.right.value))
                return;
            const amount = e.right.value & 31;
            if (amount) {
                if (op !== ">>") return;
                scratch = Math.max(scratch, index + 2);
                splat(amount, r, false);
                ops.push((a) => a.packed("vpsravd", d, d, r));
            }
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
    const retry = () =>
        constants.size
            ? schedule(k, word, convert, scratchAt, payload, false)
            : undefined;
    if (k.reduction) {
        const { slot, result } = k.reduction;
        if (word) return;
        if (!pack(result, 0)) return retry();
        // The first register above the high-water mark is free for the
        // whole strip if no hoisted broadcast reserved it. Under pressure,
        // reuse XMM0 only after spilling the four contributions. Use VEX
        // throughout so live YMM constants survive across chunks.
        const spare = registers[scratch];
        const sum: Xmm = spare ? (`xmm${spare.slice(3)}` as Xmm) : "xmm0";
        const load: Emit = (a) => a.vmovsd(sum, payload(slot));
        const store: Emit = (a) => a.vmovsd(payload(slot), sum);
        if (spare) {
            setup.push(load);
            finish.push(store);
        }
        ops.push((a) => {
            a.vmovdqu(scratchAt(0), "ymm0");
            if (!spare) load(a);
            // Preserve Number rounding and the exact JS iteration order.
            for (let i = 0; i < 4; i++)
                a.vaddsd(sum, sum, scratchAt(8 * (k.descending ? 3 - i : i)));
            if (!spare) store(a);
        });
    } else {
        // Snapshot all lanes before the first write. Multi-output guards
        // require disjoint descriptors, and planning rejects read-after-write.
        for (const [i, { result }] of k.outputs.entries()) {
            if (!pack(result, 0)) return retry();
            if (k.outputs.length > 1)
                ops.push((a) => a.vmovdqu(scratchAt(32 * i), "ymm0"));
        }
        for (const [i, { store }] of k.outputs.entries())
            ops.push((a) => {
                if (k.outputs.length > 1) a.vmovdqu("ymm0", scratchAt(32 * i));
                a.vmovdqu(address(a, store), "ymm0");
            });
    }
    return { ops, setup, finish };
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

/** Rejoin the scalar copy at the first unprocessed lane. Only the counter
 * and the optional ordered sum have changed in the frame. */
export function emitPackedPrefix(
    a: Assembler,
    fragments: NamedFragment[],
    loop: RegisterLoop,
    k: Kernel,
    payload: (n: number) => Mem,
    scratchAt: (offset: number) => Mem,
    pushCold: (emit: () => void) => void,
) {
    const variants = [];
    for (const mode of ["word", "double", "convert"] as const) {
        const word = mode === "word",
            convert = mode === "convert";
        if (!word && loop.integerViews.size) continue;
        if (
            convert &&
            (k.selection ||
                !k.streams.some((s) => s.read) ||
                k.streams.some((s) => s.read && s.written))
        )
            continue;
        const plan = schedule(k, word, convert, scratchAt, payload);
        if (plan) variants.push({ ...plan, word, convert });
    }
    if (!variants.length) return;
    const scalar = a.unique("scalarTail");
    const outcome = (kind: string) => a.unique(kind + "." + loop.header);
    // Keep admission failures distinguishable from the normal scalar
    // remainder in the linked image. Only rejected paths pay a jump.
    const rejection = (reason: string) => {
        const label = outcome(reason);
        pushCold(() => {
            a.label(label);
            a.jmp(scalar);
        });
        return label;
    };
    const rejected = rejection("packedMiss");
    const layout = rejection("packedLayout");
    const stride = k.streams.some((s) => s.index.strideSlot !== undefined)
        ? rejection("packedStride")
        : undefined;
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
        a.jcc("p", rejected);
        a.jcc("ne", rejected);
    }
    // Keep endpoint adjustments and every update exact, even when an
    // inclusive bound puts the final counter one past the int32 domain.
    for (const reg of ["r8", "r9"] as const) {
        a.movsxd("rax", reg);
        a.cmp("rax", reg);
        a.jcc("ne", rejected);
    }
    if (k.adjustment) a.add("r9", k.adjustment);
    const dir = descending ? -1 : 1;
    dispatch(a, fragments, rejected);
    for (const [
        i,
        { ops, setup, finish, word, convert },
    ] of variants.entries()) {
        const miss =
            i === variants.length - 1 ? layout : a.unique("nextVariant");
        const lanes = word ? 8 : 4;
        for (const { object, index, read } of k.streams) {
            // A strided coefficient becomes contiguous only at unit stride.
            if (index.strideSlot !== undefined) {
                a.movsd("xmm0", payload(index.strideSlot));
                a.cvttsd2si("rax", "xmm0");
                a.cmp("rax", 1);
                a.jcc("ne", stride!);
            }
            a.load("rax", payload(object));
            a.load("rax", { base: "rax", disp: T.elementType });
            if (word && !k.selection) {
                a.sub("rax", 6);
                a.cmp("rax", 1);
                a.jcc("a", miss);
            } else {
                a.cmp("rax", word || (convert && read) ? 7 : 9);
                a.jcc("ne", miss);
            }
        }
        // Compare the leading counter against the last legal full chunk.
        a.sub("r9", dir * (lanes - Number(k.inclusive)));
        a.cmp("r8", "r9");
        a.jcc(descending ? "l" : "g", rejected);
        // Compute row bases once per strip. Spill extra pointers only
        // for large extended guards, which reserve ample argument space.
        for (const stream of [...k.streams].reverse()) {
            const { object, index } = stream,
                base = stream.base ?? "r10";
            a.load("rax", payload(object));
            a.load(base, { base: "rax", disp: T.buffer });
            a.load(base, { base, disp: B.bytes });
            a.addMemory(base, { base: "rax", disp: T.byteOffset });
            const scale = word || (convert && stream.read) ? 2 : 3;
            const offset = (slot: number, sign: number) => {
                a.movsd("xmm0", payload(slot));
                a.cvttsd2si("rax", "xmm0");
                a.shl("rax", scale);
                if (sign === 1) a.add(base, "rax");
                else a.sub(base, "rax");
            };
            if (index.invariant !== undefined && index.factor)
                offset(index.invariant, 1);
            if (index.second !== undefined) offset(index.second, index.sign!);
            a.mov("rax", "r8");
            if (descending) a.sub("rax", lanes - 1);
            a.shl("rax", scale);
            a.add(base, "rax");
            if (!stream.base) a.store(scratchAt(stream.spill), base);
        }
        const next = a.unique("packed");
        for (const emit of setup) emit(a);
        a.label(next);
        for (const emit of ops) emit(a);
        for (const { base, read, spill } of k.streams) {
            if (!base) a.load("rax", scratchAt(spill));
            a.add(base ?? "rax", dir * (convert && read ? 16 : 32));
            if (!base) a.store(scratchAt(spill), "rax");
        }
        a.add("r8", dir * lanes);
        a.cmp("r8", "r9");
        a.jcc(descending ? "ge" : "le", next);
        for (const emit of finish) emit(a);
        // Zero-byte completion sites for the optional native symbol map.
        a.label(
            outcome(
                word ? "packedWord" : convert ? "packedWiden" : "packedDouble",
            ),
        );
        a.vzeroupper();
        a.cvtsi2sd("xmm0", "r8");
        a.storesd(payload(counter), "xmm0");
        if (miss !== layout) {
            a.jmp(scalar);
            a.label(miss);
        }
    }
    a.label(scalar);
}
