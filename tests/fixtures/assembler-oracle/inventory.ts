import type { Fixup } from "../../../src/backend/machine/model.js";
import type {
    Call,
    EncoderCall,
    Target,
} from "../../../scripts/assembler-oracle/adapters.js";

// Hand-authored ISA examples. The assembly (Intel syntax or A64), bytes,
// offsets and listing are inputs, never captured from the assembler. Each
// signature uses the canonical ID and concrete access tuple from #819.
// ARM64 signatures describe the logical operation, not x64 encoding credit.
export interface Instruction {
    offset: number;
    call: Call;
    signature: string | string[];
    asm: string;
    bytes: string;
    listing?: string;
    linked?: string;
}
function ins(
    offset: number,
    call: Call,
    signature: string | string[],
    asm: string,
    bytes: string,
    listing?: string,
    linked?: string,
): Instruction {
    return { offset, call, signature, asm, bytes, listing, linked };
}
export interface Fragment {
    name: string;
    target: Target;
    features: [cpu: string, os: string];
    steps: (Instruction | { offset: number; label: string })[];
    fixups: Fixup[];
    // Absolute addresses for external symbols. Local labels are relative to pc.
    pc?: number;
    external?: Record<string, number>;
    counter?: string;
}

const scalar: [string, string] = ["x64", "long-mode"];
const sse2: [string, string] = ["SSE2", "XMM-state"];
const a64: [string, string] = ["A64", "EL0"];

// prettier-ignore
export const fragments: Fragment[] = [
    {
        name: "integer",
        target: "x64",
        features: scalar,
        fixups: [],
        steps: [
            ins(0, ["mov", "r14", "r9"], "MOV w:r64 r:r64", "mov r14, r9", "4d89ce", "mov r14, r9"),
            ins(3, ["add", "r9", "r14"], "ADD rw:r64 r:r64", "add r9, r14", "4d01f1", "add r9, r14"),
            ins(6, ["add", "r9", -129], "ADD rw:r64 r:i32", "add r9, -129", "4981c17fffffff", "add r9, -0x81"),
            ins(13, ["add", "r9", -128], "ADD rw:r64 r:i8", "add r9, -128", "4983c180", "add r9, -0x80"),
            ins(17, ["add", "r9", 127], "ADD rw:r64 r:i8", "add r9, 127", "4983c17f", "add r9, 0x7f"),
            ins(21, ["add", "r9", 128], "ADD rw:r64 r:i32", "add r9, 128", "4981c180000000", "add r9, 0x80"),
            ins(28, ["add", "r9", -2147483648], "ADD rw:r64 r:i32", "add r9, -2147483648", "4981c100000080", "add r9, -0x80000000"),
            ins(35, ["add", "r9", 2147483647], "ADD rw:r64 r:i32", "add r9, 2147483647", "4981c1ffffff7f", "add r9, 0x7fffffff"),
            ins(42, ["shl", "r15", 63], "SHL rw:r64 r:u8", "sal r15, 63", "49c1e73f", "shl r15, 0x3f"),
            ins(46, ["shl", "r8", "cl"], "SHL rw:r64 r:CL", "shl r8, cl", "49d3e0", "shl r8, cl"),
        ],
    },
    {
        name: "move-immediates",
        target: "x64",
        features: scalar,
        fixups: [],
        steps: [
            ins(0, ["mov", "r10", 0xffffffff], "MOV w:r32 r:i32", "mov r10d, 4294967295", "41baffffffff", "mov r10d, 0xffffffff"),
            ins(6, ["mov", "r10", 0x100000000n], "MOV w:r64 r:i64", "movabs r10, 4294967296", "49ba0000000001000000", "movabs r10, 0x100000000"),
            ins(16, ["mov", "r10", -2147483648], "MOV w:r64 r:i32", "mov r10, -2147483648", "49c7c200000080", "mov r10, -0x80000000"),
            ins(23, ["mov", "r10", -2147483649n], "MOV w:r64 r:i64", "movabs r10, -2147483649", "49baffffff7fffffffff", "movabs r10, -0x80000001"),
            ins(33, ["mov", "r15", 0x123456789abcdef0n], "MOV w:r64 r:i64", "movabs r15, 0x123456789abcdef0", "49bff0debc9a78563412", "movabs r15, 0x123456789abcdef0"),
        ],
    },
    {
        name: "addressing",
        target: "x64",
        features: scalar,
        fixups: [],
        steps: [
            ins(0, ["load", "r11", { base: "rsp" }], "MOV w:r64 r:m64", "mov r11, qword ptr [rsp]", "4c8b1c24", "mov r11, [rsp]"),
            ins(4, ["store", { base: "r12" }, "r8"], "MOV w:m64 r:r64", "mov qword ptr [r12], r8", "4d890424", "mov [r12], r8"),
            ins(8, ["load", "r8", { base: "rbp" }, 8], "MOVZX w:r32 r:m8", "movzx r8d, byte ptr [rbp]", "440fb64500", "movzx r8d, byte [rbp]"),
            ins(13, ["load", "r9", { base: "r13" }, 16], "MOVZX w:r32 r:m16", "movzx r9d, word ptr [r13]", "450fb74d00", "movzx r9d, word [r13]"),
            ins(18, ["store", { base: "rsp" }, "rsi", 8], "MOV w:m8 r:r8", "mov byte ptr [rsp], sil", "40883424", "mov [rsp], sil"),
            ins(22, ["addMemory", "r10", { base: "r12", disp: -129 }], "ADD rw:r64 r:m64", "add r10, qword ptr [r12 - 129]", "4d0394247fffffff", "add r10, [r12-0x81]"),
            ins(30, ["addMemory", "r10", { base: "r12", disp: -128 }], "ADD rw:r64 r:m64", "add r10, qword ptr [r12 - 128]", "4d03542480", "add r10, [r12-0x80]"),
            ins(35, ["addMemory", "r10", { base: "r12", disp: 127 }], "ADD rw:r64 r:m64", "add r10, qword ptr [r12 + 127]", "4d0354247f", "add r10, [r12+0x7f]"),
            ins(40, ["addMemory", "r10", { base: "r12", disp: 128 }], "ADD rw:r64 r:m64", "add r10, qword ptr [r12 + 128]", "4d03942480000000", "add r10, [r12+0x80]"),
            ins(48, ["lea", "r14", { base: "r9", disp: -2147483648 }], "LEA w:r64 r:address", "lea r14, [r9 - 2147483648]", "4d8db100000080", "lea r14, [r9-0x80000000]"),
            ins(55, ["lea", "r14", { base: "r9", disp: 2147483647 }], "LEA w:r64 r:address", "lea r14, [r9 + 2147483647]", "4d8db1ffffff7f", "lea r14, [r9+0x7fffffff]"),
        ],
    },
    {
        name: "rip-imm8",
        target: "x64",
        features: scalar,
        pc: 0x1000,
        external: { cell: 0x1020 },
        steps: [
            ins(
                0,
                ["cmpByte", { rip: "cell", addend: 9 }, 255],
                "CMP r:m8 r:i8",
                "cmp byte ptr [rip + cell + 9], 255",
                "803d00000000ff",
                "cmp byte [rip+cell+9], 0xff",
                "803d22000000ff",
            ),
            ins(
                7,
                ["storeByte", { rip: "cell", addend: -32 }, 0],
                "MOV w:m8 r:i8",
                "mov byte ptr [rip + cell - 32], 0",
                "c6050000000000",
                "mov byte [rip+cell-0x20], 0",
                "c605f2ffffff00",
            ),
        ],
        fixups: [
            { offset: 2, kind: "rel32", target: "cell", addend: 8 },
            { offset: 9, kind: "rel32", target: "cell", addend: -33 },
        ],
    },
    {
        name: "sse",
        target: "x64",
        features: ["SSE", "XMM-state"],
        fixups: [],
        steps: [
            ins(
                0,
                ["loadXmm128", "xmm14", { base: "r12", disp: 16 }],
                "MOVUPS w:xmm r:m128",
                "movups xmm14, xmmword ptr [r12 + 16]",
                "450f10742410",
                "movups xmm14, xmmword [r12+0x10]",
            ),
        ],
    },
    {
        name: "sse2",
        target: "x64",
        features: sse2,
        fixups: [],
        steps: [
            ins(0, ["movsd", "xmm15", "xmm2"], "MOVSD rw:xmm r:xmm", "movsd xmm15, xmm2", "f2440f10fa", "movsd xmm15, xmm2"),
            ins(5, ["movsd", "xmm9", { base: "r13" }], "MOVSD w:xmm r:m64", "movsd xmm9, qword ptr [r13]", "f2450f104d00", "movsd xmm9, [r13]"),
            ins(
                11,
                ["storesd", { base: "r12", disp: 8 }, "xmm14"],
                "MOVSD w:m64 r:xmm",
                "movsd qword ptr [r12 + 8], xmm14",
                "f2450f11742408",
                "movsd qword [r12+8], xmm14",
            ),
            ins(18, ["addsd", "xmm8", "xmm15"], "ADDSD rw:xmm r:xmm", "addsd xmm8, xmm15", "f2450f58c7", "addsd xmm8, xmm15"),
            ins(
                23,
                ["addsd", "xmm3", { base: "r12", disp: -128 }],
                "ADDSD rw:xmm r:m64",
                "addsd xmm3, qword ptr [r12 - 128]",
                "f2410f585c2480",
                "addsd xmm3, [r12-0x80]",
            ),
            ins(30, ["cvtsi2sd32", "xmm11", "r15"], "CVTSI2SD rw:xmm r:r32", "cvtsi2sd xmm11, r15d", "f2450f2adf", "cvtsi2sd xmm11, r15d"),
        ],
    },
    {
        name: "predicates",
        target: "x64",
        features: scalar,
        pc: 0x1000,
        steps: [
            { offset: 0, label: "back" },
            ins(0, ["jcc", "o", "ahead"], "Jcc r:cc r:rel32", "jo ahead", "0f8000000000", "jo ahead", "0f805a000000"),
            ins(6, ["jcc", "no", "ahead"], "Jcc r:cc r:rel32", "jno ahead", "0f8100000000", "jno ahead", "0f8154000000"),
            ins(12, ["jcc", "b", "ahead"], "Jcc r:cc r:rel32", "jc ahead", "0f8200000000", "jb ahead", "0f824e000000"),
            ins(18, ["jcc", "ae", "ahead"], "Jcc r:cc r:rel32", "jnc ahead", "0f8300000000", "jae ahead", "0f8348000000"),
            ins(24, ["jcc", "e", "ahead"], "Jcc r:cc r:rel32", "jz ahead", "0f8400000000", "je ahead", "0f8442000000"),
            ins(30, ["jcc", "ne", "ahead"], "Jcc r:cc r:rel32", "jnz ahead", "0f8500000000", "jne ahead", "0f853c000000"),
            ins(36, ["jcc", "be", "ahead"], "Jcc r:cc r:rel32", "jbe ahead", "0f8600000000", "jbe ahead", "0f8636000000"),
            ins(42, ["jcc", "a", "ahead"], "Jcc r:cc r:rel32", "ja ahead", "0f8700000000", "ja ahead", "0f8730000000"),
            ins(48, ["jcc", "s", "back"], "Jcc r:cc r:rel32", "js back", "0f8800000000", "js back", "0f88caffffff"),
            ins(54, ["jcc", "ns", "back"], "Jcc r:cc r:rel32", "jns back", "0f8900000000", "jns back", "0f89c4ffffff"),
            ins(60, ["jcc", "p", "back"], "Jcc r:cc r:rel32", "jpe back", "0f8a00000000", "jp back", "0f8abeffffff"),
            ins(66, ["jcc", "np", "back"], "Jcc r:cc r:rel32", "jpo back", "0f8b00000000", "jnp back", "0f8bb8ffffff"),
            ins(72, ["jcc", "l", "back"], "Jcc r:cc r:rel32", "jl back", "0f8c00000000", "jl back", "0f8cb2ffffff"),
            ins(78, ["jcc", "ge", "back"], "Jcc r:cc r:rel32", "jge back", "0f8d00000000", "jge back", "0f8dacffffff"),
            ins(84, ["jcc", "le", "back"], "Jcc r:cc r:rel32", "jle back", "0f8e00000000", "jle back", "0f8ea6ffffff"),
            ins(90, ["jcc", "g", "back"], "Jcc r:cc r:rel32", "jg back", "0f8f00000000", "jg back", "0f8fa0ffffff"),
            { offset: 96, label: "ahead" },
            ins(96, ["jmp", "back"], "JMP r:rel32", "jmp back", "e900000000", "jmp back", "e99bffffff"),
        ],
        fixups: [
            { offset: 2, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 8, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 14, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 20, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 26, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 32, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 38, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 44, kind: "rel32", target: "ahead", addend: 0 },
            { offset: 50, kind: "rel32", target: "back", addend: 0 },
            { offset: 56, kind: "rel32", target: "back", addend: 0 },
            { offset: 62, kind: "rel32", target: "back", addend: 0 },
            { offset: 68, kind: "rel32", target: "back", addend: 0 },
            { offset: 74, kind: "rel32", target: "back", addend: 0 },
            { offset: 80, kind: "rel32", target: "back", addend: 0 },
            { offset: 86, kind: "rel32", target: "back", addend: 0 },
            { offset: 92, kind: "rel32", target: "back", addend: 0 },
            { offset: 97, kind: "rel32", target: "back", addend: 0 },
        ],
    },
    {
        name: "counted-call",
        target: "x64",
        features: scalar,
        counter: "hits",
        pc: 0x2000,
        external: { hits: 0x2020, child: 0x1ff0 },
        steps: [
            ins(
                0,
                ["callUnless", "ne", "child"],
                ["Jcc r:cc r:rel8", "CALL r:rel32"],
                "jne skip\ninc qword ptr [rip + hits]\ncall child\nskip:",
                "750c48ff0500000000e800000000",
                "jne $+14 ; call child",
                "750c48ff0517000000e8e2ffffff",
            ),
        ],
        fixups: [
            { offset: 5, kind: "rel32", target: "hits", addend: 0 },
            { offset: 10, kind: "rel32", target: "child", addend: 0 },
        ],
    },
    {
        name: "a64-integer",
        target: "arm64",
        features: a64,
        fixups: [],
        steps: [
            ins(0, ["mov", "r15", "r12"], "MOV w:r64 r:r64", "mov x22, x19", "f60313aa"),
            ins(4, ["mov", "r9", 0x123400005678n], "MOV w:r64 r:i64", "movz x8, #0x5678\nmovk x8, #0x1234, lsl #32", "08cf8ad28846c2f2"),
            ins(12, ["load", "r15", { base: "r12", disp: 32760 }], "MOV w:r64 r:m64", "ldr x22, [x19, #32760]", "76fe7ff9"),
            ins(16, ["store", { base: "rsp", disp: -256 }, "r13"], "MOV w:m64 r:r64", "stur x20, [x28, #-256]", "940310f8"),
            ins(20, ["load", "rcx", { base: "rdx", disp: 255 }], "MOV w:r64 r:m64", "ldur x1, [x2, #255]", "41f04ff8"),
        ],
    },
    {
        name: "a64-fp",
        target: "arm64",
        features: ["A64+FP", "FP-state"],
        fixups: [],
        steps: [
            ins(0, ["addsd", "xmm11", "xmm15"], "ADDSD rw:xmm r:xmm", "fadd d11, d11, d15", "6b296f1e"),
            ins(4, ["movsd", "xmm9", { base: "r13", disp: 24 }], "MOVSD w:xmm r:m64", "ldr d9, [x20, #24]", "890e40fd"),
        ],
    },
    {
        name: "a64-predicates",
        target: "arm64",
        features: a64,
        pc: 0x1000,
        steps: [
            { offset: 0, label: "back" },
            ins(
                0,
                ["jcc", "e", "ahead"],
                "Jcc r:cc r:rel32",
                "movz x13, #0x2000, lsl #16\neor x13, x23, x13\nmsr nzcv, x13\nb.ne .+8\nb ahead",
                "0d00a4d2ed020dca0d421bd54100005400000014",
                undefined,
                "0d00a4d2ed020dca0d421bd54100005404000014",
            ),
            ins(20, ["jcc", "p", "back"], "Jcc r:cc r:rel32", "tst x24, x24\nb.eq .+8\nb back", "1f0318ea4000005400000014", undefined, "1f0318ea40000054f9ffff17"),
            { offset: 32, label: "ahead" },
        ],
        fixups: [
            { offset: 16, kind: "arm64-branch26", target: "ahead", addend: 0 },
            { offset: 28, kind: "arm64-branch26", target: "back", addend: 0 },
        ],
    },
    {
        name: "a64-relocations",
        target: "arm64",
        features: a64,
        pc: 0x2ffc,
        external: { cell: 0x5100 },
        steps: [
            { offset: 0, label: "back" },
            ins(0, ["jmp", "ahead"], "JMP r:rel32", "b ahead", "00000014", undefined, "03000014"),
            ins(
                4,
                ["lea", "r12", { rip: "cell", addend: 7 }],
                "LEA w:r64 r:address",
                "adrp x19, cell+7\nadd x19, x19, :lo12:cell+7",
                "1300009073020091",
                undefined,
                "130000d0731e0491",
            ),
            { offset: 12, label: "ahead" },
            ins(12, ["jmp", "back"], "JMP r:rel32", "b back", "00000014", undefined, "fdffff17"),
        ],
        fixups: [
            { offset: 0, kind: "arm64-branch26", target: "ahead", addend: 0 },
            { offset: 4, kind: "arm64-page21", target: "cell", addend: 7 },
            { offset: 8, kind: "arm64-pageoff12", target: "cell", addend: 7 },
            { offset: 12, kind: "arm64-branch26", target: "back", addend: 0 },
        ],
    },
];

export interface Standalone {
    call: EncoderCall;
    signature: string;
    asm: string;
    bytes: string;
    features: [string, string];
}

// encodeMovRegImm32 deliberately takes the low 32 bits (#819).

export const standalone: Standalone[] = [
    {
        call: ["encodeMovRegImm32", "edi", 0x100000001],
        signature: "MOV w:r32 r:i32",
        asm: "mov edi, 1",
        bytes: "bf01000000",
        features: scalar,
    },
    {
        call: ["encodeSubRsp", 127],
        signature: "SUB rw:r64 r:i8",
        asm: "sub rsp, 127",
        bytes: "4883ec7f",
        features: scalar,
    },
    {
        call: ["encodeSubRsp", 128],
        signature: "SUB rw:r64 r:i32",
        asm: "sub rsp, 128",
        bytes: "4881ec80000000",
        features: scalar,
    },
];

export interface Unsupported {
    status: "unsupported";
    reason: string;
    signature: string;
    asm: string;
    bytes: string;
    features: [string, string];
}

// Independent assembler inputs only. There is no production call for these.
export const unsupported: Unsupported[] = [
    {
        status: "unsupported",
        reason: "Mem has no scaled index",
        signature: "MOV w:r64 r:m64",
        asm: "mov r10, qword ptr [r12 + r9*4 + 127]",
        bytes: "4f8b548c7f",
        features: scalar,
    },
    {
        status: "unsupported",
        reason: "No VEX.128/256 floating-point encoder",
        signature: "VADDPD w:ymm r:ymm r:ymm",
        asm: "vaddpd ymm1, ymm2, ymm3",
        bytes: "c5ed58cb",
        features: ["AVX", "OSXSAVE+XCR0.XMM+YMM"],
    },
    {
        status: "unsupported",
        reason: "No VEX.256 integer encoder",
        signature: "VPADDD w:ymm r:ymm r:ymm",
        asm: "vpaddd ymm9, ymm10, ymm11",
        bytes: "c4412dfecb",
        features: ["AVX+AVX2", "OSXSAVE+XCR0.XMM+YMM"],
    },
];

export type Rejection = (
    { target: Target; call: Call } | { target: "encoder"; call: EncoderCall }
) & { signature: string; error: string };

// The signature names the intended form. Pass the offending argument to the
// real method, including malformed inputs that also fail static checking.

// prettier-ignore
export const rejections: Rejection[] = [
    { target: "encoder", call: ["encodeMovRegImm32", "xmm1", 1], signature: "MOV w:r32 r:i32", error: "Invalid 32-bit register" },
    { target: "encoder", call: ["encodeSubRsp", -2147483649], signature: "SUB rw:r64 r:i32", error: "rel32 range exceeded" },
    { target: "x64", call: ["add", "r8", 2147483648], signature: "ADD rw:r64 r:i32", error: "rel32 range exceeded" },
    { target: "x64", call: ["load", "rax", { base: "rbp", disp: -2147483649 }], signature: "MOV w:r64 r:m64", error: "rel32 range exceeded" },
    { target: "x64", call: ["lea", "r8", { base: "rax", disp: 2147483648 }], signature: "LEA w:r64 r:address", error: "rel32 range exceeded" },
    { target: "x64", call: ["shl", "rcx", 64], signature: "SHL rw:r64 r:u8", error: "Invalid shift count" },
    { target: "x64", call: ["cmpByte", { rip: "cell" }, 256], signature: "CMP r:m8 r:i8", error: "Invalid byte" },
    { target: "x64", call: ["storeByte", { base: "r12" }, -1], signature: "MOV w:m8 r:i8", error: "Invalid byte" },
    // @ts-expect-error xmm16 is outside the legacy register file.
    { target: "x64", call: ["addsd", "xmm7", "xmm16"], signature: "ADDSD rw:xmm r:xmm", error: "Invalid register" },
    // @ts-expect-error "bad" is not a predicate.
    { target: "x64", call: ["jcc", "bad", "ahead"], signature: "Jcc r:cc r:rel32", error: "Invalid condition" },
    // @ts-expect-error "bad" is not a predicate.
    { target: "arm64", call: ["jcc", "bad", "ahead"], signature: "Jcc r:cc r:rel32", error: "Invalid condition" },
    // @ts-expect-error logical XMM registers end at xmm15 on both targets.
    { target: "arm64", call: ["movsd", "xmm16", "xmm1"], signature: "MOVSD rw:xmm r:xmm", error: "Invalid FP register" },
    { target: "arm64", call: ["mov", "r9", 2 ** 53], signature: "MOV w:r64 r:i64", error: "ARM64 immediate must be exact" },
    { target: "arm64", call: ["load", "rax", { base: "rbp", disp: 1.5 }], signature: "MOV w:r64 r:m64", error: "ARM64 memory displacement out of range" },
];
