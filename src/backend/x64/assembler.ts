import {
    checkedRel32,
    little,
    regCode,
    vexPrefix,
    packedOpcodes,
    type Ymm,
    type Reg,
    type Xmm,
    type Mem,
    type Condition,
} from "./encoder.js";
import type { CodeFragment, Fixup } from "../machine/model.js";
import { formatInstruction, type ListingEntry } from "./listing.js";
/**
 * Argument kinds of a native (C ABI) call: an integer or pointer in a general
 * register slot, a float, or an integer of 1, 2 or 4 bytes (passed like `gp`
 * but packed by size where the ABI packs stack arguments, as Apple ARM64 does).
 */
export type NativeArgumentKind = "gp" | "f32" | "f64" | "i8" | "i16" | "i32";
export const isFloatArgument = (kind: NativeArgumentKind): boolean =>
    kind === "f32" || kind === "f64";
export type { Reg, Xmm, Mem, Condition } from "./encoder.js";
export type { CodeFragment, Fixup } from "../machine/model.js";
let serial = 0;
const conditionCodes: Record<Condition, number> = {
    o: 0,
    no: 1,
    b: 2,
    ae: 3,
    e: 4,
    ne: 5,
    be: 6,
    a: 7,
    s: 8,
    ns: 9,
    p: 10,
    np: 11,
    l: 12,
    ge: 13,
    le: 14,
    g: 15,
};
/** The next label serial; a restored code image reserves the serials it used. */
export function assemblerSerial(): number {
    return serial;
}
export function reserveAssemblerSerial(next: number): void {
    if (serial < next) serial = next;
}
/**
 * Call statistics: when set, every call is preceded by an increment of the
 * 64-bit counter symbol the hook returns for its target (none: not counted).
 */
let callCounter: ((target: string) => string | undefined) | undefined;
export function setCallCounter(
    hook: ((target: string) => string | undefined) | undefined,
): void {
    callCounter = hook;
}
/**
 * Assembly listing (nona build --print-asm): assemblers created while it is
 * on record the text of every top-level instruction call. Off, an assembler
 * is untouched (one flag test in the constructor).
 */
let assemblyListing = false;
export function setAssemblyListing(on: boolean): void {
    assemblyListing = on;
}
/** Methods that are not instructions (or only build other instructions). */
const unlisted = new Set([
    "constructor",
    "finish",
    "unique",
    "countCall",
    "listInstructions",
]);
export class Assembler {
    readonly scaledIndex: boolean = true;
    /** Diagnostic-only producer ID; absent in ordinary builds. */
    allocationProfileSite?: () => number;
    private bytes: number[] = [];
    private listing: ListingEntry[] | undefined;
    private fixups: Fixup[] = [];
    private syscalls: { offset: number; number: number }[] = [];
    private symbols: Record<string, number> = Object.create(null) as Record<
        string,
        number
    >;
    private id = serial++;
    constructor(readonly name = "") {
        if (assemblyListing) this.listInstructions();
    }
    /** Wraps every instruction method of this instance to record its calls. */
    private listInstructions(): void {
        const listing: ListingEntry[] = (this.listing = []);
        let depth = 0;
        const names = new Set<string>();
        for (
            let p = Object.getPrototypeOf(this) as object | null;
            p && p !== Object.prototype;
            p = Object.getPrototypeOf(p) as object | null
        )
            for (const name of Object.getOwnPropertyNames(p)) {
                const d = Object.getOwnPropertyDescriptor(p, name);
                if (d && typeof d.value === "function" && !unlisted.has(name))
                    names.add(name);
            }
        const self = this as unknown as Record<
            string,
            (...args: unknown[]) => unknown
        >;
        for (const name of names) {
            const method = self[name]!;
            self[name] = function (
                this: Assembler,
                ...args: unknown[]
            ): unknown {
                const start = this.offset;
                depth++;
                let result: unknown;
                try {
                    result = method.apply(this, args);
                } finally {
                    depth--;
                }
                if (depth === 0 && (name === "label" || this.offset !== start))
                    listing.push({
                        offset: start,
                        text: formatInstruction(name, args),
                    });
                return result;
            };
        }
    }
    get offset(): number {
        return this.bytes.length;
    }
    unique(prefix: string): string {
        return `${this.name || "asm"}$${this.id}$${prefix}$${serial++}`;
    }
    label(name: string): void {
        if (Object.hasOwn(this.symbols, name))
            throw Error(`Duplicate label ${name}`);
        this.symbols[name] = this.offset;
    }
    emit(bytes: number[] | Uint8Array): void {
        for (const b of bytes) {
            if (!Number.isInteger(b) || b < 0 || b > 255)
                throw Error("Invalid byte");
            this.bytes.push(b);
        }
    }
    finish(): CodeFragment {
        return {
            bytes: Uint8Array.from(this.bytes),
            fixups: this.fixups.map((x) => ({ ...x })),
            symbols: { ...this.symbols },
            ...(this.syscalls.length
                ? { syscalls: this.syscalls.map((call) => ({ ...call })) }
                : {}),
            ...(this.listing
                ? { listing: this.listing.map((entry) => ({ ...entry })) }
                : {}),
        };
    }
    /** Emit a raw native syscall number; OS service adapters choose its ABI. */
    syscall(number: number): void {
        if (!Number.isInteger(number) || number < 0 || number > 0xffffffff)
            throw new RangeError("Invalid syscall number");
        this.mov("rax", number);
        this.syscalls.push({ offset: this.offset, number });
        this.emit([0x0f, 0x05]);
    }
    signExtendRax(): void {
        this.emit([0x48, 0x99]);
    }
    timestamp(): void {
        this.emit([0x0f, 0x31]);
    }
    /** Platform entry bridges initialize the runtime stack on architectures that need it. */
    initializeStack(): void {}
    setCondition(condition: Condition): void {
        this.emit([
            0x0f,
            0x90 + conditionCodes[condition],
            0xc0,
            0x48,
            0x0f,
            0xb6,
            0xc0,
        ]);
    }
    rel32(opcode: number[] | number, target: string, addend = 0): void {
        this.emit(typeof opcode === "number" ? [opcode] : opcode);
        this.fixups.push({
            offset: this.offset,
            target,
            addend,
            kind: "rel32",
        });
        this.emit([0, 0, 0, 0]);
    }
    private instruction(
        op: number[],
        r: number,
        rm: Reg | Xmm | Ymm | Mem,
        w = true,
        prefix: number[] = [],
        forceRex = false,
        vex?: {
            map: number;
            left?: Xmm | Ymm;
            prefix?: number;
            width?: 128 | 256;
        },
    ): void {
        let b = 0;
        let tail: number[] = [];
        let rip: { rip: string; addend?: number } | undefined;
        if (typeof rm === "string") {
            b = regCode(rm);
            tail = [0xc0 | ((r & 7) << 3) | (b & 7)];
        } else if ("rip" in rm) {
            tail = [((r & 7) << 3) | 5, 0, 0, 0, 0];
            rip = rm;
        } else {
            b = regCode(rm.base);
            const d = rm.disp ?? 0;
            checkedRel32(d);
            const mod =
                d === 0 && (b & 7) !== 5 ? 0 : d >= -128 && d <= 127 ? 1 : 2;
            const scale = rm.raxScale;
            tail = [(mod << 6) | ((r & 7) << 3) | (scale ? 4 : b & 7)];
            if (scale) {
                // SIB index 000 selects RAX. REX.B extends the base.
                const shift =
                    scale === 8 ? 3 : scale === 4 ? 2 : scale === 2 ? 1 : 0;
                tail.push((shift << 6) | (b & 7));
            } else if ((b & 7) === 4) tail.push(0x24);
            if (mod === 1) tail.push(...little(d, 1));
            if (mod === 2) tail.push(...little(d, 4));
        }
        this.emit(prefix);
        const rex = 0x40 | (w ? 8 : 0) | ((r >> 3) << 2) | (b >> 3);
        if (vex)
            this.emit(
                vexPrefix(
                    vex.map,
                    r,
                    b,
                    vex.left ? regCode(vex.left) : 0,
                    vex.prefix,
                    vex.width,
                ),
            );
        else if (rex !== 0x40 || forceRex) this.emit([rex]);
        this.emit(op);
        const start = this.offset;
        this.emit(tail);
        if (rip)
            this.fixups.push({
                offset: start + 1,
                target: rip.rip,
                addend: rip.addend ?? 0,
                kind: "rel32",
            });
    }
    mov(dst: Reg, src: Reg | number | bigint): void {
        const d = regCode(dst);
        if (typeof src === "string")
            this.instruction([0x89], regCode(src), dst);
        else {
            // The shortest form that leaves the flags alone: a 32-bit move
            // (zero-extended) for 0..2^32-1, a sign-extended 32-bit immediate for
            // small negatives, the 10-byte movabs otherwise.
            const value = BigInt.asIntN(64, BigInt(src));
            if (value >= 0n && value <= 0xffffffffn) {
                if (d >= 8) this.emit([0x41]);
                this.emit([0xb8 + (d & 7), ...little(Number(value), 4)]);
            } else if (value >= -0x80000000n && value < 0n) {
                this.emit([
                    0x48 | (d >> 3),
                    0xc7,
                    0xc0 | (d & 7),
                    ...little(Number(value), 4),
                ]);
            } else
                this.emit([0x48 | (d >> 3), 0xb8 + (d & 7), ...little(src, 8)]);
        }
    }
    load(dst: Reg, src: Mem, width: 8 | 16 | 32 | 64 = 64): void {
        this.instruction(
            width === 8 ? [0x0f, 0xb6] : width === 16 ? [0x0f, 0xb7] : [0x8b],
            regCode(dst),
            src,
            width === 64,
        );
    }
    /** movsxd: a signed 32-bit load into a 64-bit register. */
    loadSigned32(dst: Reg, src: Mem): void {
        this.instruction([0x63], regCode(dst), src, true);
    }
    store(dst: Mem, src: Reg, width: 8 | 16 | 32 | 64 = 64): void {
        // A bare REX is required for SPL/BPL/SIL/DIL byte stores.
        if (
            width === 8 &&
            regCode(src) >= 4 &&
            regCode(src) < 8 &&
            ("rip" in dst || regCode(dst.base) < 8)
        )
            this.emit([0x40]);
        this.instruction(
            [width === 8 ? 0x88 : 0x89],
            regCode(src),
            dst,
            width === 64,
            width === 16 ? [0x66] : [],
        );
    }
    /** XCHG with a memory operand is implicitly locked on x64. */
    atomicExchange(dst: Mem, src: Reg, width: 8 | 16 | 32 | 64): void {
        const code = regCode(src);
        this.instruction(
            [width === 8 ? 0x86 : 0x87],
            code,
            dst,
            width === 64,
            width === 16 ? [0x66] : [],
            width === 8 && code >= 4 && code < 8,
        );
    }
    atomicXadd(dst: Mem, src: Reg, width: 8 | 16 | 32 | 64): void {
        const code = regCode(src);
        this.instruction(
            [0x0f, width === 8 ? 0xc0 : 0xc1],
            code,
            dst,
            width === 64,
            width === 16 ? [0xf0, 0x66] : [0xf0],
            width === 8 && code >= 4 && code < 8,
        );
    }
    /** RAX/AL/AX/EAX contains the expected value; the old value is returned there. */
    atomicCompareExchange(dst: Mem, src: Reg, width: 8 | 16 | 32 | 64): void {
        const code = regCode(src);
        this.instruction(
            [0x0f, width === 8 ? 0xb0 : 0xb1],
            code,
            dst,
            width === 64,
            width === 16 ? [0xf0, 0x66] : [0xf0],
            width === 8 && code >= 4 && code < 8,
        );
    }
    mfence(): void {
        this.emit([0x0f, 0xae, 0xf0]);
    }
    lea(dst: Reg, src: Mem): void {
        this.instruction([0x8d], regCode(dst), src);
    }
    /** prefetcht0: asks for the cache line at SRC without waiting for it. */
    prefetch(src: Mem): void {
        this.instruction([0x0f, 0x18], 1, src, false);
    }
    private binary(
        dst: Reg,
        src: Reg | number,
        opcode: number,
        group: number,
    ): void {
        if (typeof src === "string")
            this.instruction([opcode], regCode(src), dst);
        else {
            checkedRel32(src);
            const small = src >= -128 && src <= 127;
            this.instruction([small ? 0x83 : 0x81], group, dst);
            this.emit(little(src, small ? 1 : 4));
        }
    }
    add(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x01, 0);
    }
    or(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x09, 1);
    }
    and(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x21, 4);
    }
    sub(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x29, 5);
    }
    xor(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x31, 6);
    }
    cmp(d: Reg, s: Reg | number): void {
        this.binary(d, s, 0x39, 7);
    }
    test(l: Reg, r: Reg): void {
        this.instruction([0x85], regCode(r), l);
    }
    /** add/sub/cmp with a 64-bit memory operand on the right: dst op= [src]. */
    addMemory(dst: Reg, src: Mem): void {
        this.instruction([0x03], regCode(dst), src);
    }
    subMemory(dst: Reg, src: Mem): void {
        this.instruction([0x2b], regCode(dst), src);
    }
    cmpMemory(dst: Reg, src: Mem): void {
        this.instruction([0x3b], regCode(dst), src);
    }
    /** cmp byte [m], imm8: flags only, no register. */
    cmpByte(m: Mem, value: number): void {
        this.byteImmediate([0x80], 7, m, value);
    }
    /** mov byte [m], imm8: no register. */
    storeByte(m: Mem, value: number): void {
        this.byteImmediate([0xc6], 0, m, value);
    }
    private byteImmediate(
        op: number[],
        r: number,
        m: Mem,
        value: number,
    ): void {
        if (!Number.isInteger(value) || value < 0 || value > 255)
            throw Error("Invalid byte");
        // A RIP-relative displacement counts from the end of the instruction,
        // one byte past the displacement because of the immediate.
        this.instruction(
            op,
            r,
            "rip" in m ? { rip: m.rip, addend: (m.addend ?? 0) - 1 } : m,
            false,
        );
        this.emit([value]);
    }
    /** Calls `s` unless the condition holds: a short jump over the call. */
    callUnless(c: Condition, s: string): void {
        // Test the caller's flags before the optional counter increment, which
        // clobbers them. A skipped call must not be counted either.
        const branch = this.offset;
        this.emit([0x70 + conditionCodes[c], 0]);
        this.call(s);
        // Five bytes normally, twelve with the RIP-relative counter increment.
        this.bytes[branch + 1] = this.offset - branch - 2;
    }
    private shift(d: Reg, c: number | "cl", g: number): void {
        if (c !== "cl" && (!Number.isInteger(c) || c < 0 || c > 63))
            throw Error("Invalid shift count");
        this.instruction([c === "cl" ? 0xd3 : 0xc1], g, d);
        if (c !== "cl") this.emit([c]);
    }
    shl(d: Reg, c: number | "cl"): void {
        this.shift(d, c, 4);
    }
    shr(d: Reg, c: number | "cl"): void {
        this.shift(d, c, 5);
    }
    sar(d: Reg, c: number | "cl"): void {
        this.shift(d, c, 7);
    }
    imul(d: Reg, s: Reg): void {
        this.instruction([0x0f, 0xaf], regCode(d), s);
    }
    mul(s: Reg): void {
        this.instruction([0xf7], 4, s);
    }
    div(s: Reg): void {
        this.instruction([0xf7], 6, s);
    }
    idiv(s: Reg): void {
        this.instruction([0xf7], 7, s);
    }
    neg(r: Reg): void {
        this.instruction([0xf7], 3, r);
    }
    not(r: Reg): void {
        this.instruction([0xf7], 2, r);
    }
    push(r: Reg): void {
        const n = regCode(r);
        this.emit([...(n >= 8 ? [0x41] : []), 0x50 + (n & 7)]);
    }
    pop(r: Reg): void {
        const n = regCode(r);
        this.emit([...(n >= 8 ? [0x41] : []), 0x58 + (n & 7)]);
    }
    ret(): void {
        this.emit([0xc3]);
    }
    jmp(s: string): void {
        this.rel32(0xe9, s);
    }
    /** inc qword [m]: counts without touching a register (flags only). */
    incrementMemory(m: Mem): void {
        this.instruction([0xff], 0, m);
    }
    call(s: string): void {
        this.countCall(s);
        this.rel32(0xe8, s);
    }
    /** A tail jump to `s`, counted like a call in call-statistics builds. */
    tailJump(s: string): void {
        this.countCall(s);
        this.jmp(s);
    }
    protected countCall(s: string): void {
        if (
            this.allocationProfileSite &&
            (s === "rt.alloc" || s === "rt.allocRaw")
        ) {
            // R10 is volatile and is not an allocator argument.
            this.mov("r10", this.allocationProfileSite());
            this.store({ rip: "rt.gcProfileSite" }, "r10");
        }
        const counter = callCounter?.(s);
        // inc qword [rip+counter]: no register changes.
        if (counter !== undefined) this.incrementMemory({ rip: counter });
    }
    /** Diagnostic event in --call-stats builds only. Clobbers flags, no registers. */
    countEvent(name: string): void {
        this.countCall("event." + name);
    }
    jumpRegister(register: Reg): void {
        this.instruction([0xff], 4, register, false);
    }
    loadXmm128(d: Xmm, s: Mem): void {
        this.instruction([0x0f, 0x10], regCode(d), s, false);
    }
    storeXmm128(d: Mem, s: Xmm): void {
        this.instruction([0x0f, 0x11], regCode(s), d, false);
    }
    callRegister(register: Reg): void {
        this.instruction([0xff], 2, register, false);
    }
    callImport(s: string, _parameters?: readonly NativeArgumentKind[]): void {
        this.rel32([0xff, 0x15], s);
    }
    jcc(c: Condition, s: string): void {
        this.rel32([0x0f, 0x80 + conditionCodes[c]], s);
    }
    private sse(d: Xmm, s: Xmm | Mem, op: number, prefix = 0xf2): void {
        this.instruction([0x0f, op], regCode(d), s, false, [prefix]);
    }
    movsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x10);
    }
    storesd(d: Mem, s: Xmm): void {
        this.instruction([0x0f, 0x11], regCode(s), d, false, [0xf2]);
    }
    addsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x58);
    }
    subsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x5c);
    }
    mulsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x59);
    }
    divsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x5e);
    }
    sqrtsd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x51);
    }
    cvtsd2ss(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x5a);
    }
    cvtss2sd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x5a, 0xf3);
    }
    ucomisd(d: Xmm, s: Xmm | Mem): void {
        this.sse(d, s, 0x2e, 0x66);
    }
    cvtsi2sd(d: Xmm, s: Reg): void {
        this.instruction([0x0f, 0x2a], regCode(d), s, true, [0xf2]);
    }
    /** cvtsi2sd of the low 32 bits of `s`, a signed int32. */
    cvtsi2sd32(d: Xmm, s: Reg): void {
        this.instruction([0x0f, 0x2a], regCode(d), s, false, [0xf2]);
    }
    /** movsxd: `d` <- the low 32 bits of `s`, sign-extended. */
    movsxd(d: Reg, s: Reg): void {
        this.instruction([0x63], regCode(d), s, true);
    }
    cvttsd2si(d: Reg, s: Xmm): void {
        this.instruction([0x0f, 0x2c], regCode(d), s, true, [0xf2]);
    }
    /** Converts with the current rounding mode (round to nearest even by default). */
    cvtsd2si(d: Reg, s: Xmm): void {
        this.instruction([0x0f, 0x2d], regCode(d), s, true, [0xf2]);
    }
    movqToXmm(d: Xmm, s: Reg): void {
        this.instruction([0x0f, 0x6e], regCode(d), s, true, [0x66]);
    }
    movqFromXmm(d: Reg, s: Xmm): void {
        this.instruction([0x0f, 0x7e], regCode(s), d, true, [0x66]);
    }
    cpuid(): void {
        this.emit([0x0f, 0xa2]);
    }
    xgetbv(): void {
        this.emit([0x0f, 0x01, 0xd0]);
    }
    vzeroupper(): void {
        this.emit([0xc5, 0xf8, 0x77]);
    }
    vmovsd(dst: Xmm, src: Mem): void;
    vmovsd(dst: Mem, src: Xmm): void;
    vmovsd(dst: Xmm | Mem, src: Xmm | Mem): void {
        const vex = { map: 1, prefix: 3, width: 128 } as const;
        if (typeof dst === "string" && typeof src !== "string")
            this.instruction([0x10], regCode(dst), src, false, [], false, vex);
        else if (typeof src === "string" && typeof dst !== "string")
            this.instruction([0x11], regCode(src), dst, false, [], false, vex);
        else throw Error("Expected one scalar register and one memory operand");
    }
    vaddsd(dst: Xmm, left: Xmm, right: Mem): void {
        this.instruction([0x58], regCode(dst), right, false, [], false, {
            map: 1,
            prefix: 3,
            width: 128,
            left,
        });
    }
    vcvtdq2pd(dst: Ymm, src: Mem): void {
        this.instruction([0xe6], regCode(dst), src, false, [], false, {
            map: 1,
            prefix: 2,
        });
    }
    vmovdqu(dst: Ymm | Mem, src: Ymm | Mem): void {
        if (typeof dst === "string" && typeof src !== "string")
            this.instruction([0x6f], regCode(dst), src, false, [], false, {
                map: 1,
                prefix: 2,
            });
        else if (typeof dst !== "string" && typeof src === "string")
            this.instruction([0x7f], regCode(src), dst, false, [], false, {
                map: 1,
                prefix: 2,
            });
        else throw Error("Expected one vector and one memory operand");
    }
    // VEX.128.66.0F.W1 6E /r, always from RAX.
    vmovq(dst: Xmm, src: "rax"): void {
        const d = regCode(dst);
        this.emit([
            0xc4,
            d < 8 ? 0xe1 : 0x61,
            0xf9,
            0x6e,
            0xc0 | ((d & 7) << 3) | regCode(src),
        ]);
    }
    vpbroadcastd(dst: Ymm, src: Xmm): void {
        this.instruction([0x58], regCode(dst), src, false, [], false, {
            map: 2,
        });
    }
    vpbroadcastq(dst: Ymm, src: Xmm): void {
        this.instruction([0x59], regCode(dst), src, false, [], false, {
            map: 2,
        });
    }
    packed(
        op: keyof typeof packedOpcodes,
        dst: Ymm,
        left: Ymm,
        right: Ymm,
    ): void {
        const [map, code] = packedOpcodes[op];
        this.instruction([code], regCode(dst), right, false, [], false, {
            map,
            left,
        });
    }
    vcmppd(dst: Ymm, left: Ymm, right: Ymm, predicate: 17 | 18): void {
        this.instruction([0xc2], regCode(dst), right, false, [], false, {
            map: 1,
            left,
        });
        this.emit([predicate]);
    }
    vpblendvb(dst: Ymm, left: Ymm, right: Ymm, mask: Ymm): void {
        this.instruction([0x4c], regCode(dst), right, false, [], false, {
            map: 3,
            left,
        });
        this.emit([regCode(mask) << 4]);
    }
    // 128-bit vector operations (SSE2, the x86-64 baseline; NEON on ARM64,
    // see Arm64Assembler). They are defined by their effect, not by one x64
    // instruction, so that the runtime can use them on both machines:
    // vectorMask's bit layout differs (vectorMaskBitsPerByte) and
    // bitScanForward sets no flags that callers may rely on.
    /** Lanes of 16 bits: each lane of d becomes all ones where d and s are equal, zero elsewhere (pcmpeqw). */
    vectorEqual16(d: Xmm, s: Xmm): void {
        this.instruction([0x0f, 0x75], regCode(d), s, false, [0x66]);
    }
    /** Lanes of 32 bits: all ones where d and s are equal, zero elsewhere (pcmpeqd). */
    vectorEqual32(d: Xmm, s: Xmm): void {
        this.instruction([0x0f, 0x76], regCode(d), s, false, [0x66]);
    }
    /** Lanes of 8 bits: all ones where d and s are equal, zero elsewhere (pcmpeqb). */
    vectorEqual8(d: Xmm, s: Xmm): void {
        this.instruction([0x0f, 0x74], regCode(d), s, false, [0x66]);
    }
    /** d |= s, all 128 bits (por). */
    vectorOr(d: Xmm, s: Xmm): void {
        this.instruction([0x0f, 0xeb], regCode(d), s, false, [0x66]);
    }
    /** d = 0, all 128 bits (pxor d, d). */
    vectorZero(d: Xmm): void {
        this.instruction([0x0f, 0xef], regCode(d), d, false, [0x66]);
    }
    /** d &= s, all 128 bits (pand). */
    vectorAnd(d: Xmm, s: Xmm): void {
        this.instruction([0x0f, 0xdb], regCode(d), s, false, [0x66]);
    }
    /** Every 16-bit lane of d becomes the low 16 bits of s (movd, pshuflw, pshufd). */
    vectorBroadcast16(d: Xmm, s: Reg): void {
        this.instruction([0x0f, 0x6e], regCode(d), s, false, [0x66]);
        this.instruction([0x0f, 0x70], regCode(d), d, false, [0xf2]);
        this.emit([0x00]);
        this.instruction([0x0f, 0x70], regCode(d), d, false, [0x66]);
        this.emit([0x00]);
    }
    /**
     * A mask of the bytes of s whose top bit is set (pmovmskb): byte i of s
     * gives vectorMaskBitsPerByte bits starting at bit i * vectorMaskBitsPerByte,
     * and a vector of all-ones bytes gives vectorMaskAll.
     */
    vectorMask(d: Reg, s: Xmm): void {
        this.instruction([0x0f, 0xd7], regCode(d), s, false, [0x66]);
    }
    readonly vectorMaskBitsPerByte: number = 1;
    readonly vectorMaskAll: bigint = 0xffffn;
    /** Eight proven ASCII u16 lanes to one unsigned lexical key, first
     * character most significant. Clobbers the source vector. */
    packAscii8(dst: Reg, src: Xmm): void {
        this.instruction([0x0f, 0x67], regCode(src), src, false, [0x66]); // packuswb
        this.movqFromXmm(dst, src);
        const d = regCode(dst);
        this.emit([0x48 | (d >> 3), 0x0f, 0xc8 + (d & 7)]); // bswap
    }
    /** d = the index of the lowest set bit of s, which must not be zero (bsf; flags are undefined). */
    bitScanForward(d: Reg, s: Reg): void {
        this.instruction([0x0f, 0xbc], regCode(d), s, true);
    }
    /** d = the index of the highest set bit of s, which must not be zero (bsr; flags are undefined). */
    bitScanReverse(d: Reg, s: Reg): void {
        this.instruction([0x0f, 0xbd], regCode(d), s, true);
    }
    /** Copies RCX bytes from [RSI] to [RDI], advancing both. */
    repMovsb(): void {
        this.emit([0xf3, 0xa4]);
    }
    /** Stores RAX to RCX quadwords at [RDI], advancing it. */
    repStosq(): void {
        this.emit([0xf3, 0x48, 0xab]);
    }
}
