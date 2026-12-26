export type Reg =
    | "rax"
    | "rcx"
    | "rdx"
    | "rbx"
    | "rsp"
    | "rbp"
    | "rsi"
    | "rdi"
    | "r8"
    | "r9"
    | "r10"
    | "r11"
    | "r12"
    | "r13"
    | "r14"
    | "r15";
export type Xmm =
    `xmm${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`;
/** Only volatile vector registers are available to packed JS loops. */
export type Ymm = `ymm${0 | 1 | 2 | 3 | 4 | 5}`;
/** Three-byte VEX with W=0 and no extended index. Scalar instructions require L=0. */
export function vexPrefix(
    map: number,
    reg: number,
    base: number,
    left = 0,
    prefix = 1,
    width: 128 | 256 = 256,
): number[] {
    return [
        0xc4,
        (0xe0 ^ ((reg & 8) << 4) ^ ((base & 8) << 2)) | map,
        ((15 ^ left) << 3) | (width === 256 ? 4 : 0) | prefix,
    ];
}
export const packedOpcodes = {
    vpsravd: [2, 0x46],
    vpaddd: [1, 0xfe],
    vpsubd: [1, 0xfa],
    vpmulld: [2, 0x40],
    vpand: [1, 0xdb],
    vpor: [1, 0xeb],
    vpxor: [1, 0xef],
    vpcmpgtd: [1, 0x66],
    vaddpd: [1, 0x58],
    vsubpd: [1, 0x5c],
    vmulpd: [1, 0x59],
    vdivpd: [1, 0x5e],
} as const;
export type Mem =
    | { base: Reg; disp?: number; raxScale?: 1 | 2 | 4 | 8 }
    | { rip: string; addend?: number };
export type Condition =
    | "e"
    | "ne"
    | "l"
    | "le"
    | "g"
    | "ge"
    | "b"
    | "be"
    | "a"
    | "ae"
    | "p"
    | "np"
    | "s"
    | "ns"
    | "o"
    | "no";
const regs: Reg[] = [
    "rax",
    "rcx",
    "rdx",
    "rbx",
    "rsp",
    "rbp",
    "rsi",
    "rdi",
    "r8",
    "r9",
    "r10",
    "r11",
    "r12",
    "r13",
    "r14",
    "r15",
];
export function regCode(reg: Reg | Xmm | Ymm): number {
    const n =
        reg.startsWith("xmm") || reg.startsWith("ymm")
            ? Number(reg.slice(3))
            : regs.indexOf(reg as Reg);
    if (n < 0 || n > 15 || !Number.isInteger(n))
        throw Error("Invalid register");
    return n;
}
export function checkedRel32(n: number): number {
    if (!Number.isInteger(n) || n < -0x80000000 || n > 0x7fffffff)
        throw Error("rel32 range exceeded");
    return n;
}
export function little(n: number | bigint, size: number): number[] {
    const value = BigInt.asUintN(size * 8, BigInt(n));
    return Array.from({ length: size }, (_, i) =>
        Number((value >> BigInt(i * 8)) & 255n),
    );
}
export function encodeMovRegImm32(reg: string, n: number): Uint8Array {
    const names = ["eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi"];
    const r = names.indexOf(reg);
    if (r < 0) throw Error("Invalid 32-bit register");
    return Uint8Array.from([0xb8 + r, ...little(n, 4)]);
}
export function encodeSubRsp(n: number): Uint8Array {
    checkedRel32(n);
    return Uint8Array.from(
        n >= -128 && n <= 127
            ? [0x48, 0x83, 0xec, ...little(n, 1)]
            : [0x48, 0x81, 0xec, ...little(n, 4)],
    );
}
