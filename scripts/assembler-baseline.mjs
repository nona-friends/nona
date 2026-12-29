// Rebuild the historical inventory from the audited files only. This reads
// source as text, never imports the backend and needs neither git nor a build.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const baselinePath = new URL(
    "../docs/assembler-baseline.json",
    import.meta.url,
);
export function readBaseline(path = baselinePath) {
    return JSON.parse(readFileSync(path, "utf8"));
}

const revision = "565271a245af91b4de625ebf91ed5a95129221a0";
const auditDigest =
    "039ccd73d47d0762fdf5032d605b958d6ea4be8d7936eac6914629ab35bdc859";
const pending = [
    {
        pr: 783,
        stateAtAudit: "open",
        base: revision,
        head: "5efb497fb843c2c6d13e0d2f010a4a72d9d444ac",
        scope: "Fast 6 scaled RAX addressing, CPUID/XGETBV, guarded packed AVX/AVX2 paths and packAscii8.",
    },
    {
        pr: 796,
        stateAtAudit: "open",
        base: revision,
        head: "c13b79411fc790e00ddd65a62558cd4c56dfd844",
        scope: "JSON scanner vectorMove, vectorShiftRight16, vectorGreaterSigned16 and vectorNarrowAscii (SSE2/NEON). Experimental raw AVX2 path.",
    },
];

// Git blob IDs from the main revision, independent of the inventory being
// checked. Never read a path supplied by a baseline or a test reference.
const sourceBlobs = {
    "src/backend/x64/assembler.ts": "89e4eb9b37b6f820a64ae94af2b3f2ad94beba81",
    "src/backend/x64/encoder.ts": "9b42c5ff8366ab83e5df5293d8be0bc26b901b6f",
    "src/backend/x64/listing.ts": "b46dddc57dc1b613edf8b3a47c1bd08a67eef5a5",
    "src/backend/x64/x87-math.ts": "651ffada539e928a488ebf49df4d81be4b816264",
    "src/backend/arm64/assembler.ts":
        "ce47734c9a0268bea2a4fa530a7baa509d485547",
    "src/backend/machine/context.ts":
        "e6ffb511578666cc662f5cf4d1a3035403de9c79",
    "src/backend/machine/math.ts": "a4bc41e234a12188a5c918c6437efa0de00c433c",
};
const testBlobs = {
    "tests/x64.test.ts": "66ac4c7f0b61c0bd09c6b3ccc349237c2b5e9734",
    "tests/atomic-assembler.test.ts":
        "7ab1f0b17dfe78dc36a59864921e7af33d140397",
    "tests/machine-operations.test.ts":
        "b99b472005e606b620fe45c0ba17f836c2d24dcf",
    "tests/simd.test.ts": "6c8ee7d20e60fd36fa853d5b0076562c0e71ba9b",
    "tests/print-asm.test.ts": "00a542370e53a154bef9ee7bd5ebff873b8e3fae",
    "tests/call-stats-conditional.test.ts":
        "de6ac5f3be2184c759994b02916854b3727e5d7c",
    "tests/arm64-assembler.test.ts": "37c365f27a22ef61b2cd6f35aa241824eb7b1301",
    "tests/machine-context.test.ts": "17fb3ee428be467254e8075ac188816a8e9ba6f6",
    "tests/arm64-math.test.ts": "e1f0a8b57953e51fc62445d0dc78de3707f32844",
    "tests/math.test.ts": "dc0c318c89470c9b76588678e9443ffc6f996e79",
    "tests/probes/arm64-cpu-probe.ts":
        "912db0790d090481ef59731b740e021b8729de2f",
};

function pinnedFiles() {
    const files = {};
    for (const [path, expected] of Object.entries({
        ...sourceBlobs,
        ...testBlobs,
    })) {
        const bytes = readFileSync(new URL("../" + path, import.meta.url));
        const actual = createHash("sha1")
            .update("blob " + bytes.length + "\0")
            .update(bytes)
            .digest("hex");
        if (actual !== expected)
            throw Error(
                path +
                    ": expected Git blob " +
                    expected +
                    " at " +
                    revision +
                    ", found " +
                    actual,
            );
        files[path] = bytes.toString("utf8");
    }
    return files;
}

const exclusions = {
    unique: "Generate a label name.",
    label: "Bind a symbol at the current offset.",
    finish: "Return the assembled fragment.",
    emit: "Append arbitrary bytes.",
    rel32: "Append caller-supplied opcode bytes and a relocation.",
    countEvent: "Optional diagnostic counter only.",
    initializeStack: "No bytes on x64.",
};

// These are concrete alternatives selected by the implementation. In
// particular a register alternative does not imply memory support.
const widths = [8, 16, 32, 64];
const binary = (access) =>
    ["r64", "i8", "i32"].map((src) => access + ":r64 r:" + src);
const direct = {
    signExtendRax: { CQO: ["()"] },
    timestamp: { RDTSC: ["()"] },
    mov: { MOV: ["w:r64 r:r64", "w:r32 r:i32", "w:r64 r:i32", "w:r64 r:i64"] },
    load: {
        MOVZX: ["w:r32 r:m8", "w:r32 r:m16"],
        MOV: ["w:r32 r:m32", "w:r64 r:m64"],
    },
    loadSigned32: { MOVSXD: ["w:r64 r:m32"] },
    store: { MOV: widths.map((n) => "w:m" + n + " r:r" + n) },
    atomicExchange: { XCHG: widths.map((n) => "rw:m" + n + " rw:r" + n) },
    atomicXadd: { XADD: widths.map((n) => "lock rw:m" + n + " rw:r" + n) },
    atomicCompareExchange: {
        CMPXCHG: widths.map((n) => "lock rw:m" + n + " r:r" + n),
    },
    mfence: { MFENCE: ["()"] },
    lea: { LEA: ["w:r64 r:address"] },
    prefetch: { PREFETCHT0: ["r:address"] },
    cmp: { CMP: binary("r") },
    test: { TEST: ["r:r64 r:r64"] },
    addMemory: { ADD: ["rw:r64 r:m64"] },
    subMemory: { SUB: ["rw:r64 r:m64"] },
    cmpMemory: { CMP: ["r:r64 r:m64"] },
    cmpByte: { CMP: ["r:m8 r:i8"] },
    storeByte: { MOV: ["w:m8 r:i8"] },
    imul: { IMUL: ["rw:r64 r:r64"] },
    mul: { MUL: ["r:r64"] },
    div: { DIV: ["r:r64"] },
    idiv: { IDIV: ["r:r64"] },
    neg: { NEG: ["rw:r64"] },
    not: { NOT: ["rw:r64"] },
    push: { PUSH: ["r:r64"] },
    pop: { POP: ["w:r64"] },
    ret: { RET: ["()"] },
    jmp: { JMP: ["r:rel32"] },
    incrementMemory: { INC: ["rw:m64"] },
    call: { CALL: ["r:rel32"] },
    jumpRegister: { JMP: ["r:r64"] },
    loadXmm128: { MOVUPS: ["w:xmm r:m128"] },
    storeXmm128: { MOVUPS: ["w:m128 r:xmm"] },
    callRegister: { CALL: ["r:r64"] },
    callImport: { CALL: ["r:m64"] },
    jcc: { Jcc: ["r:cc r:rel32"] },
    movsd: { MOVSD: ["rw:xmm r:xmm", "w:xmm r:m64"] },
    storesd: { MOVSD: ["w:m64 r:xmm"] },
    cvtss2sd: { CVTSS2SD: ["rw:xmm r:xmm", "rw:xmm r:m32"] },
    ucomisd: { UCOMISD: ["r:xmm r:xmm", "r:xmm r:m64"] },
    cvtsi2sd: { CVTSI2SD: ["rw:xmm r:r64"] },
    cvtsi2sd32: { CVTSI2SD: ["rw:xmm r:r32"] },
    movsxd: { MOVSXD: ["w:r64 r:r32"] },
    cvttsd2si: { CVTTSD2SI: ["w:r64 r:xmm"] },
    cvtsd2si: { CVTSD2SI: ["w:r64 r:xmm"] },
    movqToXmm: { MOVQ: ["w:xmm r:r64"] },
    movqFromXmm: { MOVQ: ["w:r64 r:xmm"] },
    vectorMask: { PMOVMSKB: ["w:r32 r:xmm"] },
    bitScanForward: { BSF: ["w:r64 r:r64"] },
    bitScanReverse: { BSR: ["w:r64 r:r64"] },
    repMovsb: { MOVSB: ["rep"] },
    repStosq: { STOSQ: ["rep"] },
};
for (const name of ["add", "or", "and", "sub", "xor"])
    direct[name] = { [name.toUpperCase()]: binary("rw") };
for (const name of ["shl", "shr", "sar"])
    direct[name] = { [name.toUpperCase()]: ["rw:r64 r:CL", "rw:r64 r:u8"] };
for (const name of ["addsd", "subsd", "mulsd", "divsd", "sqrtsd", "cvtsd2ss"])
    direct[name] = { [name.toUpperCase()]: ["rw:xmm r:xmm", "rw:xmm r:m64"] };
for (const [name, id] of Object.entries({
    vectorEqual16: "PCMPEQW",
    vectorEqual32: "PCMPEQD",
    vectorEqual8: "PCMPEQB",
    vectorOr: "POR",
    vectorZero: "PXOR",
    vectorAnd: "PAND",
}))
    direct[name] = { [id]: ["rw:xmm r:xmm"] };

const macros = {
    syscall: ["MOV w:r32 r:i32", "SYSCALL ()"],
    setCondition: ["SETcc r:cc w:r8", "MOVZX w:r64 r:r8"],
    callUnless: ["Jcc r:cc r:rel8", "CALL r:rel32"],
    vectorBroadcast16: [
        "MOVD w:xmm r:r32",
        "PSHUFLW w:xmm r:xmm r:u8",
        "PSHUFD w:xmm r:xmm r:u8",
    ],
};
const notes = {
    mov: "Register copy or immediate selection after wrapping to 64 bits. Use r32 for 0..2^32-1, sign-extend i32 for -2^31..-1, otherwise use i64.",
    syscall:
        "Load EAX with the unsigned service number, then record the trap offset.",
    setCondition: "Write AL then zero-extend AL into RAX.",
    cmpByte: "0..255. Adjust RIP fixup by -1 for the trailing immediate.",
    storeByte: "0..255. Adjust RIP fixup by -1 for the trailing immediate.",
    callUnless:
        "Short skip around call including optional countCall instrumentation. Listing always shows $+7.",
    call: "Optional countCall instrumentation precedes CALL.",
    callImport: "Indirect through a RIP-relative import slot.",
    vectorZero: "PXOR with identical operands only.",
    vectorBroadcast16:
        "Both shuffles use the destination as source and immediate zero.",
    vectorMask: "One bit per byte, all set = 0xffff.",
    bitScanForward: "Nonzero input. No portable flag guarantee.",
    bitScanReverse: "Nonzero input. No portable flag guarantee.",
};
for (const name of ["shl", "shr", "sar"])
    notes[name] = "Immediate restricted to 0..63 or CL.";

const armNotes = {
    emit: "Rejects raw x64 bytes.",
    finish: "Merge A64 fixups and native syscall records.",
    initializeStack: "Copy SP into the software stack pointer X28.",
    syscall: "Linux and Darwin SVC bridges. Reject on Windows.",
    timestamp: "ISB and CNTVCT_EL0 split into two halves.",
    jcc: "Translate saved flags including parity. Inverted short skip over B.",
    setCondition: "CSET into X0 after condition translation.",
    callUnless: "Conditional branch around the call.",
    div: "Unsigned divide128 software loop.",
    idiv: "Signed divide128 software loop.",
    call: "Push a return slot on X28 then branch.",
    callImport: "Logical call or OS-specific native import bridge.",
    vectorBroadcast16: "NEON DUP into eight halfwords.",
    vectorMask:
        "SHRN and FMOV, four bits per byte, all set = 0xffffffffffffffff.",
    bitScanForward: "RBIT then CLZ.",
    bitScanReverse: "CLZ then XOR with 63.",
    prefetch: "No-op hint.",
    mfence: "DMB ISH.",
    repMovsb: "Forward vector loop with scalar overlap and tail handling.",
    repStosq: "Scalar store loop.",
    nativeWord: "Raw little-endian A64 word.",
    nativeImmediate: "MOVZ and optional MOVK parts.",
    nativeMove: "Register move via ORR.",
};
for (const name of ["atomicExchange", "atomicXadd", "atomicCompareExchange"])
    armNotes[name] =
        "Exclusive retry loop with barriers and partial-width result.";

const inherited = {
    unique: "Shared serial generator.",
    label: "Shared symbol table.",
    rel32: "Unusable. Calls the rejecting emit override.",
    tailJump: "Shared countCall then A64 jmp.",
    countEvent: "Shared countCall using A64 incrementMemory.",
};

// The declarations below are intentionally scoped to the formatting and
// syntax of these exact blobs, not a general TypeScript parser.
function declarations(text, pattern) {
    const result = {};
    for (const match of text.matchAll(pattern)) {
        const signature = match[0]
            .trim()
            .replace(/\s+/g, " ")
            .replace(/\( /g, "(")
            .replace(/, \)/g, ")");
        result[match[1]] = {
            line: text.slice(0, match.index).split("\n").length,
            signature,
        };
    }
    return result;
}

// Record the emission path even for fixed encoders that call emit directly.
// Like the declaration scan, the ends of method bodies use the pinned indent.
function methodCalls(text, ref) {
    const lines = text.split("\n");
    const calls = new Set();
    for (const line of lines.slice(ref.line - 1)) {
        for (const [, receiver, name] of line.matchAll(
            /\b(this|super)\.(\w+)\(/g,
        ))
            calls.add(receiver === "super" ? "super." + name : name);
        if (line.startsWith("    }") || line.endsWith("{}")) break;
    }
    return [...calls];
}
const publicMethod = /^    (?:override )?(\w+)\([^)]*\): \w+(?= \{)/gm;
const exportedFunction =
    /^export function (\w+)(?:<T>)?\([^{]*?\): [^{]+?(?= \{)/gm;

// Record a representative call site per focused file, not a claim that
// every overload, condition or byte has an assertion. In the two shared
// files the ARM64 test follows the x64 test and reuses its variable name.
function testCalls(files, arch) {
    const paths =
        arch === "x64"
            ? [
                  "tests/x64.test.ts",
                  "tests/atomic-assembler.test.ts",
                  "tests/machine-operations.test.ts",
                  "tests/call-stats-conditional.test.ts",
                  "tests/print-asm.test.ts",
              ]
            : [
                  "tests/arm64-assembler.test.ts",
                  "tests/probes/arm64-cpu-probe.ts",
              ];
    const refs = {};
    for (const path of [
        ...paths,
        "tests/simd.test.ts",
        "tests/machine-context.test.ts",
    ]) {
        const seen = new Set();
        const lines = files[path].split("\n");
        const split = paths.includes(path)
            ? -1
            : lines.findIndex((s) => s.startsWith('test("ARM64 '));
        for (const [i, line] of lines.entries()) {
            if (split >= 0 && (i < split ? "x64" : "arm64") !== arch) continue;
            for (const [, name] of line.matchAll(/\b[ab]\.(\w+)!?\(/g)) {
                if (seen.has(name)) continue;
                seen.add(name);
                (refs[name] ??= []).push(path + ":" + (i + 1));
            }
        }
    }
    return refs;
}

// Dedicated formatter cases that cannot be described just by lowercasing
// the single encoded mnemonic.
const listingText = {
    label: "symbol:",
    emit: "db",
    rel32: "db + rel32",
    mov: "mov or movabs",
    load: "movzx or mov",
    atomicXadd: "lock xadd",
    atomicCompareExchange: "lock cmpxchg",
    jcc: "j<cc>",
    callUnless: "j<cc> $+7 ; call",
    tailJump: "jmp",
    setCondition: "set<cc> al ; movzx rax, al",
    syscall: "mov eax, number ; syscall",
    repMovsb: "rep movsb",
    repStosq: "rep stosq",
};

function listingFor(name, cases) {
    if (["finish", "unique", "initializeStack"].includes(name)) return "none";
    if (!cases[name]) return "method name";
    const text =
        listingText[name] ?? Object.keys(direct[name])[0].toLowerCase();
    return text + " (listing.ts:" + cases[name].line + ")";
}

function operation(name) {
    if (direct[name]) return { kind: "direct", forms: direct[name] };
    if (macros[name]) return { kind: "macro", sequence: macros[name] };
    if (name === "tailJump")
        return { kind: "helper", sequence: ["JMP r:rel32"] };
    if (!Object.hasOwn(exclusions, name))
        throw Error("Unmapped method " + name);
    if (name === "emit" || name === "rel32") return { kind: "raw" };
    if (name === "countEvent") return { kind: "diagnostic" };
    return { kind: name === "initializeStack" ? "noop" : "bookkeeping" };
}

function assembler(files) {
    const x64 = files["src/backend/x64/assembler.ts"];
    const arm = files["src/backend/arm64/assembler.ts"];
    const listing = files["src/backend/x64/listing.ts"];
    const cases = declarations(listing, /^        case "(\w+)":/gm);
    const methods = declarations(x64, publicMethod);
    const internal = declarations(
        x64,
        /^    (?:private|protected) (\w+)\([^{]*?\): void(?= \{)/gm,
    );
    for (const ref of Object.values(internal))
        ref.calls = methodCalls(x64, ref);
    const x64Tests = testCalls(files, "x64");
    const armTests = testCalls(files, "arm64");
    const overrides = {},
        native = {};
    for (const [name, ref] of Object.entries(declarations(arm, publicMethod))) {
        const table = ref.signature.startsWith("override ")
            ? overrides
            : native;
        table[name] = {
            ...ref,
            calls: methodCalls(arm, ref),
            ...(armNotes[name] && { notes: armNotes[name] }),
            tests: armTests[name] ?? [],
        };
    }
    for (const [name, ref] of Object.entries(methods)) {
        methods[name] = {
            ...ref,
            ...operation(name),
            calls: methodCalls(x64, ref),
            ...(notes[name] && { notes: notes[name] }),
            listing: listingFor(name, cases),
            tests: x64Tests[name] ?? [],
        };
        if (!overrides[name] && !inherited[name])
            throw Error("Missing ARM64 mapping for " + name);
    }
    const conditions = [...x64.matchAll(/^    (\w+): (\d+),$/gm)].map(
        ([, name, code], index) => {
            if (Number(code) !== index)
                throw Error("Unexpected condition " + name);
            return name;
        },
    );
    return {
        historical: {
            issue: 818,
            publicMethods: Object.keys(methods).length,
            operationMethods: Object.keys(methods).filter(
                (name) => !Object.hasOwn(exclusions, name),
            ).length,
            exclusions,
        },
        conditions,
        operands: {
            Reg: "16 GPRs. Narrow encodings select low parts, never high bytes.",
            Xmm: "xmm0..xmm15",
            Mem: "Base with signed disp32 (shortened when possible), or RIP symbol with optional addend. No scaled index.",
            binary: "Signed i32, shortened to sign-extended i8 for -128..127.",
        },
        methods,
        internal,
        instrumentation: {
            countCall:
                "Optional MOV to R10 and MOV to rt.gcProfileSite for allocations, then optional INC of a RIP-relative counter.",
            countEvent:
                "Only the optional INC. Listed by method name when it emits bytes.",
        },
        arm64: { overrides, inherited, native },
    };
}

const functions = {
    "x64/assembler": {
        isFloatArgument: "Classify native arguments.",
        assemblerSerial: "Read label serial.",
        reserveAssemblerSerial: "Reserve label serials.",
        setCallCounter: "Install diagnostic hook.",
        setAssemblyListing: "Enable listing for new instances.",
    },
    "x64/encoder": {
        regCode: "Register index 0..15.",
        checkedRel32: "Check signed 32-bit range.",
        little: "Truncate to the selected little-endian width.",
        encodeMovRegImm32: "Low eight 32-bit GPRs only. Truncate immediate.",
        encodeSubRsp: "RSP only. Signed i32, shortened to i8 when possible.",
    },
    "x64/listing": {
        formatInstruction:
            "Format one logical call. Default uses the method name.",
        renderListing: "Group bytes by listed offsets. Labels have no bytes.",
    },
    "machine/context": {
        currentNativeTarget: "Read active target.",
        withNativeTarget: "Scope selection and restore in finally.",
        createAssembler:
            "Arm64Assembler for Linux, Darwin and Windows ARM64. Assembler for x64.",
        machineMath: "softwareMath on ARM64, otherwise x87Math.",
    },
};

function exportsByFile(files) {
    const result = {};
    for (const [module, descriptions] of Object.entries(functions)) {
        const path = "src/backend/" + module + ".ts";
        const rows = declarations(files[path], exportedFunction);
        if (module === "x64/assembler")
            Object.assign(
                rows,
                declarations(
                    files[path],
                    /^export const (isFloatArgument) = \(.*\): boolean/gm,
                ),
            );
        for (const [name, row] of Object.entries(rows)) {
            const encoder =
                name === "encodeMovRegImm32" || name === "encodeSubRsp";
            row.kind = encoder ? "standalone" : "helper";
            row.notes = descriptions[name];
            if (encoder) {
                row.forms =
                    name === "encodeMovRegImm32"
                        ? { MOV: ["w:r32 r:i32"] }
                        : { SUB: ["rw:r64 r:i8", "rw:r64 r:i32"] };
                row.listing = "none";
            }
            row.tests = [];
            for (const test of [
                "x64",
                "print-asm",
                "call-stats-conditional",
                "machine-context",
            ]) {
                const file = "tests/" + test + ".test.ts";
                const line = files[file]
                    .split("\n")
                    .findIndex((s) => s.includes(name + "("));
                if (line >= 0) row.tests.push(file + ":" + (line + 1));
            }
        }
        result[path] = rows;
    }
    return result;
}

// Names identify encodings within the raw trace, never counting keys.
// The four unnamed instructions in expCore are outside the seed list.
const raw = {
    fld: ["dd 44 24 disp8", "FLD r:m64"],
    fstp: ["dd 5c 24 disp8", "FSTP w:m64"],
    faddFrom: ["dc 44 24 disp8", "FADD rw:ST0 r:m64"],
    fmul: ["dc 4c 24 disp8", "FMUL rw:ST0 r:m64"],
    fist32: ["db 54 24 disp8", "FIST w:m32"],
    fnstcw: ["d9 7c 24 disp8", "FNSTCW w:m16"],
    fldcw: ["d9 6c 24 disp8", "FLDCW r:m16"],
    FMULP_ST1: ["de c9", "FMULP rw:STi r:ST0"],
    FLDLN2: ["d9 ed", "FLDLN2 ()"],
    FLDLG2: ["d9 ec", "FLDLG2 ()"],
    FLD1: ["d9 e8", "FLD1 ()"],
    FLDL2E: ["d9 ea", "FLDL2E ()"],
    FSIN: ["d9 fe", "FSIN ()"],
    FCOS: ["d9 ff", "FCOS ()"],
    FPTAN: ["d9 f2", "FPTAN ()"],
    FPATAN: ["d9 f3", "FPATAN ()"],
    FYL2X: ["d9 f1", "FYL2X ()"],
    FYL2XP1: ["d9 f9", "FYL2XP1 ()"],
    F2XM1: ["d9 f0", "F2XM1 ()"],
    FSTP_ST0: ["dd d8", "FSTP w:STi"],
    FLD_ST0: ["d9 c0", "FLD r:STi"],
    FSUBP_ST2: ["de ea", "FSUBP rw:STi r:ST0"],
    FDIVRP_ST1: ["de f1", "FDIVRP rw:STi r:ST0"],
    FRNDINT: ["d9 fc", "FRNDINT ()"],
    FCHS: ["d9 e0", "FCHS ()"],
    FSTP_ST1: ["dd d9", "FSTP w:STi"],
};
const nonSeed = {
    FXCH: "d9 c9",
    FSUB: "d8 e1",
    FADDP: "de c1",
    FSCALE: "d9 fd",
};

// All a.emit sites, in source order (including branches, loops and the
// nested extended() helper). A slash chooses one operation at that site.
const rawSites = {
    64: "fld",
    65: "FSIN/FCOS/FPTAN",
    66: "FSTP_ST0",
    67: "fstp",
    79: "fnstcw",
    83: "fldcw",
    94: "fld fld fld FMULP_ST1 FRNDINT",
    95: "fist32",
    103: "FLD_ST0 fmul FSUBP_ST2",
    105: "FSTP_ST0",
    113: "fld",
    115: "faddFrom",
    120: "FPTAN FSTP_ST0",
    124: "FLD1 FDIVRP_ST1 FCHS",
    126: "fstp",
    133: "FCOS",
    136: "FSIN",
    138: "fstp",
    157: "fldcw",
    174: "FLDLN2/FLDLG2/FLD1 fld FYL2X fstp",
    182: "fld FLD1 FPATAN fstp",
    185: "fld fld FPATAN fstp",
    197: "FLDLN2 fld FYL2XP1",
    200: "FLDLN2 FLD1 faddFrom FYL2X",
    202: "fstp",
    218: "FLDL2E fld FMULP_ST1",
    220: "FLD_ST0 FRNDINT FXCH FSUB F2XM1 FLD1 FADDP FSCALE FSTP_ST1",
    238: "fstp",
    276: "FLDL2E fld FMULP_ST1 F2XM1 fstp",
};

function testReference(files, path, title) {
    const line = files[path]
        .split("\n")
        .findIndex((s) => s.startsWith('test("' + title));
    if (line < 0) throw Error(path + ": missing test " + title);
    return path + ":" + (line + 1);
}

function machineMath(files) {
    const x87 = files["src/backend/x64/x87-math.ts"];
    const math = files["src/backend/machine/math.ts"];
    const impl = /^    (\w+)\(.*\)(?= \{)/gm;
    const x87Math = declarations(x87, impl);
    const softwareMath = declarations(math, impl);
    const methods = declarations(math, /^    (\w+)\([^)]*\): void;/gm);
    const routines = {
        trig: ["sin", "cos", "tan"],
        log: ["log", "log2", "log10"],
        atan: ["atan"],
        atan2: ["atan2"],
        log1pCore: ["log1p"],
        expCore: ["exp"],
        expm1Core: ["expm1"],
    };
    const tests = {
        trig: "sin cos tan stay within one ulp",
        log: "logarithms track finite",
        atan: "atan and atan2 quadrants",
        atan2: "atan and atan2 quadrants",
        log1pCore: "log1p small values",
        expCore: "exp finite values",
        expm1Core: "expm1 near zero",
    };
    const lines = x87.split("\n");
    for (const [name, row] of Object.entries(methods)) {
        row.x87Line = x87Math[name].line;
        row.emit = {};
        row.softwareLine = softwareMath[name].line;
        row.arm64Fallback = routines[name].map((r) => "rt.armMath." + r);
        row.behaviorTest = testReference(
            files,
            "tests/math.test.ts",
            "Math: " + tests[name],
        );
    }
    let current;
    for (const [i, line] of lines.entries()) {
        const start = /^    (\w+)\(.*\) \{/.exec(line);
        if (start) current = methods[start[1]];
        if (!line.includes("a.emit(")) continue;
        const sequence = rawSites[i + 1];
        if (!sequence) throw Error("Unmapped x87 emission at " + (i + 1));
        current.emit[i + 1] = sequence.split(" ");
    }
    return {
        kind: "raw",
        listing: "db per emit",
        addressing:
            "Stack slots [rsp+disp8] at offsets 0..127. fmulFrom expands to fld and FMULP_ST1.",
        raw,
        nonSeed,
        methods,
        softwareTest: testReference(
            files,
            "tests/arm64-math.test.ts",
            "ARM64 logarithm and exponential helpers",
        ),
    };
}

function inventory() {
    const files = pinnedFiles();
    return {
        schemaVersion: 1,
        revision,
        sourceBlobs,
        testBlobs,
        pending,
        ...assembler(files),
        exports: exportsByFile(files),
        machineMath: machineMath(files),
    };
}

// Match concrete operands to alternatives in a contract without broadening
// the audited method's repertoire (e.g. a register-only multiply).
export function admits(signature, actual) {
    const operands = actual.split(" ");
    const contract = signature.split(" ");
    return (
        operands.length === contract.length &&
        contract.every((op, i) => {
            if (op === operands[i]) return true;
            if (!op.includes("/")) return false;
            const [access, choices] = op.split(":");
            return choices
                .split("/")
                .some((c) => access + ":" + c === operands[i]);
        })
    );
}

function mappingProblems(data, entries) {
    const problems = [];
    const contracts = new Map(entries.map((e) => [e.id, e.forms]));
    function check(name, id, form) {
        if (!contracts.get(id)?.some((s) => admits(s, form)))
            problems.push(
                name + ": unsupported catalog form " + id + " " + form,
            );
    }
    function instruction(name, text) {
        const [id, ...operands] = text.split(" ");
        check(name, id, operands.join(" "));
    }
    for (const rows of [
        data.methods,
        data.exports["src/backend/x64/encoder.ts"],
    ]) {
        for (const [name, row] of Object.entries(rows)) {
            for (const [id, forms] of Object.entries(row.forms ?? {}))
                for (const form of forms) check(name, id, form);
            for (const item of row.sequence ?? []) instruction(name, item);
        }
    }
    for (const [name, [, form]] of Object.entries(data.machineMath.raw))
        instruction(name, form);
    return problems;
}

// Compare all fields, including empty test lists and absent evidence.
// Locate changed rows without accepting arbitrary extra annotations.
function compare(actual, expected, path, problems) {
    if (isDeepStrictEqual(actual, expected)) return;
    if (
        actual &&
        expected &&
        typeof actual === "object" &&
        typeof expected === "object" &&
        !Array.isArray(actual) &&
        !Array.isArray(expected)
    ) {
        for (const key of new Set([
            ...Object.keys(expected),
            ...Object.keys(actual),
        ])) {
            const field = path + "." + key;
            if (Object.hasOwn(actual, key) !== Object.hasOwn(expected, key))
                problems.push(field + ": differs from pinned audit");
            else compare(actual[key], expected[key], field, problems);
        }
    } else {
        problems.push(path + ": differs from pinned audit");
    }
}

function inventoryDigest(data) {
    const json = JSON.stringify(data, (_, value) => {
        if (!value || typeof value !== "object" || Array.isArray(value))
            return value;
        const keys = Object.keys(value).sort();
        return Object.fromEntries(keys.map((key) => [key, value[key]]));
    });
    return createHash("sha256").update(json).digest("hex");
}

export function validateBaseline(data, entries) {
    try {
        // Authenticate the frozen inventory even after the working sources
        // have moved on. Only an authenticated copy can explain field diffs.
        if (inventoryDigest(data) === auditDigest)
            return mappingProblems(data, entries);
        const expected = readBaseline();
        if (inventoryDigest(expected) !== auditDigest)
            return ["baseline: differs from pinned audit"];
        const problems = [];
        compare(data, expected, "baseline", problems);
        return problems.length
            ? problems
            : ["baseline: differs from pinned audit"];
    } catch (error) {
        return [error.message];
    }
}

if (import.meta.main && process.argv[2] === "--write") {
    const { format } = await import("prettier");
    const data = inventory();
    writeFileSync(
        baselinePath,
        await format(JSON.stringify(data), { parser: "json", tabWidth: 4 }),
    );
    console.log("Pinned inventory SHA-256: " + inventoryDigest(data));
}
