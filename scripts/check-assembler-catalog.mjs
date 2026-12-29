// The default check is structural. Explicit audit replay never executes machine code.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { legalForms } from "./assembler-forms.mjs";
import { readBaseline, validateBaseline } from "./assembler-baseline.mjs";
import { summarizeCoverage } from "./assembler-coverage.mjs";

export { readBaseline, validateBaseline };
export { admits } from "./assembler-baseline.mjs";

const catalogPath = new URL("../docs/assembler-catalog.json", import.meta.url);
export function readCatalog(path = catalogPath) {
    return JSON.parse(readFileSync(path, "utf8"));
}

// Closed seed list from #818, cross-checked against each owner's candidate
// inventory. Keep this independent of the editable contracts and their order.
// Index by feature and operand contract so a reference to another legal
// contract (e.g. assigning ADDPD's two operands to VADDPD) also fails.
const seeds = {
    scalar: {
        owner: 823,
        count: 50,
        byCPU: {
            x64: {
                alu: "ADD ADC SUB SBB AND OR XOR",
                unary: "NEG INC DEC NOT",
                compare: "CMP",
                test: "TEST",
                shift: "SHL SHR SAR ROL ROR RCL RCR",
                doubleShift: "SHLD SHRD",
                factor: "MUL DIV IDIV",
                multiply: "IMUL",
                none: "CQO RET NOP UD2",
                swapBytes: "BSWAP",
                bitTest: "BT",
                bitUpdate: "BTS BTR BTC",
                fromGpr: "BSF BSR",
                move: "MOV",
                extend: "MOVZX MOVSX",
                signExtend32: "MOVSXD",
                address: "LEA",
                exchange: "XCHG",
                push: "PUSH",
                pop: "POP",
                call: "CALL",
                jump: "JMP",
                branchIf: "Jcc",
                setIf: "SETcc",
                moveIf: "CMOVcc",
            },
        },
    },
    system: {
        owner: 824,
        count: 20,
        byCPU: {
            x64: {
                compareExchange: "CMPXCHG",
                fetchAdd: "XADD",
                none: "PAUSE CLD",
                repeat: "MOVSB STOSQ",
            },
            CX16: {
                wideExchange: "CMPXCHG16B",
            },
            SSE2: {
                none: "MFENCE LFENCE",
                streamStore: "MOVNTI",
            },
            SSE: {
                none: "SFENCE",
                hint: "PREFETCHNTA PREFETCHT0 PREFETCHT1 PREFETCHT2",
            },
            CPUID: {
                none: "CPUID",
            },
            XSAVE: {
                none: "XGETBV",
            },
            TSC: {
                none: "RDTSC",
            },
            RDTSCP: {
                none: "RDTSCP",
            },
            SYSCALL: {
                none: "SYSCALL",
            },
        },
    },
    bits: {
        owner: 827,
        count: 18,
        byCPU: {
            BMI1: {
                gprThirdSource: "ANDN",
                fromGpr: "TZCNT BLSI BLSMSK BLSR",
                gprControl: "BEXTR",
            },
            POPCNT: {
                fromGpr: "POPCNT",
            },
            LZCNT: {
                fromGpr: "LZCNT",
            },
            BMI2: {
                gprControl: "BZHI SARX SHLX SHRX",
                wideProduct: "MULX",
                gprThirdSource: "PDEP PEXT",
                rotateImmediate: "RORX",
            },
            ADX: {
                carry: "ADCX ADOX",
            },
        },
    },
    x87: {
        owner: 828,
        count: 25,
        byCPU: {
            x87: {
                loadReal: "FLD",
                storeReal: "FSTP",
                storeInteger: "FIST",
                none: `FLD1 FLDZ FLDL2E FLDLN2 FLDLG2 FABS FCHS FRNDINT
                    F2XM1 FYL2X FYL2XP1 FSIN FCOS FPTAN FPATAN`,
                stackArithmetic: "FADD FMUL",
                stackPop: "FSUBP FMULP FDIVRP",
                loadControl: "FLDCW",
                saveControl: "FNSTCW",
            },
        },
    },
    "sse-fp": {
        owner: 829,
        count: 63,
        byCPU: {
            SSE: {
                scalarMove32: "MOVSS",
                aligned128: "MOVAPS",
                move128: "MOVUPS",
                mask128: "MOVMSKPS",
                packed128: `ADDPS SUBPS MULPS DIVPS MAXPS MINPS ANDPS ANDNPS
                    ORPS XORPS UNPCKLPS`,
                scalar32: "ADDSS SUBSS MULSS DIVSS",
                unary128: "SQRTPS",
                compare32: "UCOMISS",
                predicate128: "CMPPS",
                control8: "SHUFPS",
                integerToScalar: "CVTSI2SS",
                scalarToInteger32: "CVTSS2SI CVTTSS2SI",
            },
            SSE2: {
                scalarMove64: "MOVSD",
                aligned128: "MOVAPD",
                move128: "MOVUPD",
                mask128: "MOVMSKPD",
                packed128: `ADDPD SUBPD MULPD DIVPD MAXPD MINPD ANDPD ANDNPD
                    ORPD XORPD UNPCKLPD`,
                scalar64: "ADDSD SUBSD MULSD DIVSD SQRTSD CVTSD2SS",
                unary128: `SQRTPD CVTDQ2PS CVTPS2DQ CVTTPS2DQ CVTPD2DQ CVTTPD2DQ CVTPD2PS`,
                compare64: "UCOMISD",
                predicate128: "CMPPD",
                control2: "SHUFPD",
                scalar32: "CVTSS2SD",
                integerToScalar: "CVTSI2SD",
                scalarToInteger64: "CVTSD2SI CVTTSD2SI",
                low64: "CVTDQ2PD CVTPS2PD",
            },
        },
    },
    "sse2-integer": {
        owner: 830,
        count: 60,
        byCPU: {
            SSE2: {
                transfer32: "MOVD",
                transfer64: "MOVQ",
                aligned128: "MOVDQA",
                move128: "MOVDQU",
                mask128: "PMOVMSKB",
                insertWord: "PINSRW",
                extractWord: "PEXTRW",
                packed128: `PADDB PADDW PADDD PADDQ PADDSB PADDSW PADDUSB PADDUSW
                    PSUBB PSUBW PSUBD PSUBQ PSUBSB PSUBSW PSUBUSB PSUBUSW
                    PMULLW PMAXUB PMINUB PCMPEQB PCMPEQW PCMPEQD PCMPGTB PCMPGTW
                    PCMPGTD PAND PANDN POR PXOR PACKSSWB PACKSSDW PACKUSWB
                    PUNPCKHBW PUNPCKHWD PUNPCKHDQ PUNPCKHQDQ PUNPCKLBW PUNPCKLWD PUNPCKLDQ PUNPCKLQDQ`,
                packedShift: "PSLLW PSLLD PSLLQ PSRLW PSRLD PSRLQ PSRAW PSRAD",
                byteShift: "PSLLDQ PSRLDQ",
                permute128: "PSHUFD PSHUFLW PSHUFHW",
            },
        },
    },
    "sse3-4": {
        owner: 833,
        count: 50,
        byCPU: {
            SSE3: {
                low64: "MOVDDUP",
                unary128: "MOVSLDUP MOVSHDUP",
            },
            SSSE3: {
                unary128: "PABSB PABSW PABSD",
                control8: "PALIGNR",
                packed128: "PMADDUBSW PSHUFB",
            },
            "SSE4.1": {
                blendPS: "BLENDPS",
                control2: "BLENDPD",
                packed128: `BLENDVPS BLENDVPD PACKUSDW PBLENDVB PCMPEQQ PMAXSB PMAXSD PMAXUW
                    PMAXUD PMINSB PMINSD PMINUW PMINUD PMULDQ PMULLD`,
                extract32: "EXTRACTPS PEXTRD",
                insertPS: "INSERTPS",
                control8: "PBLENDW",
                extract8: "PEXTRB",
                extract64: "PEXTRQ",
                insert8: "PINSRB",
                insert32: "PINSRD",
                insert64: "PINSRQ",
                low64: "PMOVSXBW PMOVSXWD PMOVSXDQ PMOVZXBW PMOVZXWD PMOVZXDQ",
                low32: "PMOVSXBD PMOVZXBD PMOVZXWQ",
                test128: "PTEST",
                round128: "ROUNDPD ROUNDPS",
                round64: "ROUNDSD",
                round32: "ROUNDSS",
            },
            "SSE4.2": {
                packed128: "PCMPGTQ",
            },
        },
    },
    avx: {
        owner: 834,
        count: 58,
        byCPU: {
            AVX: {
                vMove: "VMOVUPS VMOVUPD VMOVDQU",
                vMask: "VMOVMSKPS VMOVMSKPD",
                vAligned: "VMOVDQA",
                transfer32: "VMOVD",
                transfer64: "VMOVQ",
                vPacked: `VADDPS VADDPD VSUBPS VSUBPD VMULPS VMULPD VDIVPS VDIVPD
                    VMINPD VMINPS VMAXPD VMAXPS VANDPS VANDPD VANDNPS VANDNPD
                    VORPS VORPD VXORPS VXORPD VUNPCKLPD VUNPCKLPS`,
                vScalar32: "VADDSS VSUBSS VMULSS VDIVSS",
                vScalar64: "VADDSD VSUBSD VMULSD VDIVSD",
                vUnary: "VSQRTPS VSQRTPD VCVTDQ2PS VCVTTPS2DQ",
                vCompare: "VCMPPS VCMPPD",
                vBlend: "VBLENDVPS VBLENDVPD",
                broadcastSingle: "VBROADCASTSS",
                broadcastDouble: "VBROADCASTSD",
                vControl: "VPERM2F128",
                vExtract: "VEXTRACTF128",
                vInsert: "VINSERTF128",
                vShufflePS: "VSHUFPS",
                vShufflePD: "VSHUFPD",
                vWiden: "VCVTDQ2PD VCVTPS2PD",
                vNarrow: "VCVTPD2PS VCVTTPD2DQ",
                none: "VZEROUPPER",
            },
        },
    },
    avx2: {
        owner: 837,
        count: 63,
        byCPU: {
            "AVX+AVX2": {
                broadcast8: "VPBROADCASTB",
                broadcast16: "VPBROADCASTW",
                broadcast32: "VPBROADCASTD",
                broadcast64: "VPBROADCASTQ",
                vInsert: "VINSERTI128",
                vExtract: "VEXTRACTI128",
                vControl: "VPERM2I128 VPBLENDW VPBLENDD VPALIGNR",
                binary256: `VPERMD VPERMPS VPADDB VPADDW VPADDD VPADDQ VPSUBB VPSUBW
                    VPSUBD VPSUBQ VPMULLD VPMULLW VPAND VPANDN VPOR VPXOR
                    VPCMPEQB VPCMPEQW VPCMPEQD VPCMPEQQ VPCMPGTB VPCMPGTW VPCMPGTD VPCMPGTQ
                    VPSHUFB VPSLLVD VPSLLVQ VPSRLVD VPSRLVQ VPSRAVD VPACKUSWB VPACKUSDW
                    VPMINUB VPMAXUB VPMINSD VPMAXSD`,
                permute256: "VPERMQ VPERMPD VPSHUFD",
                mask256: "VPMOVMSKB",
                blend256: "VPBLENDVB",
                shift256: "VPSLLD VPSLLQ VPSRLD VPSRLQ VPSRAD",
                widen128: "VPMOVZXBW VPMOVZXWD VPMOVSXBW VPMOVSXWD",
                widen64: "VPMOVZXBD VPMOVSXBD",
            },
            AVX: {
                test256: "VPTEST",
            },
        },
    },
    fma3: {
        owner: 838,
        count: 8,
        byCPU: {
            "AVX+FMA": {
                fusedPacked: "VFMADD132PD VFMADD132PS VFMSUB132PD VFMSUB132PS",
                fusedDouble: "VFMADD132SD VFMSUB132SD",
                fusedSingle: "VFMADD132SS VFMSUB132SS",
            },
        },
    },
};

const expected = new Map();
for (const [group, { byCPU }] of Object.entries(seeds)) {
    for (const [cpu, forms] of Object.entries(byCPU)) {
        for (const [form, names] of Object.entries(forms)) {
            for (const id of names.split(/\s+/)) {
                if (expected.has(id)) throw new Error("duplicate seed " + id);
                expected.set(id, {
                    group,
                    cpu,
                    form,
                    flags: "preserve",
                    implicit: usesMXCSR(id, group) ? ["rw:MXCSR"] : [],
                });
            }
        }
    }
}

// RFLAGS are preserved unless an instruction belongs to one of these
// families. In particular, ADCX and ADOX operate on separate carry chains.
const flagFamilies = {
    arithmetic: "ADD SUB NEG CMP CMPXCHG XADD",
    carry: "ADC SBB",
    increment: "INC DEC",
    logic: "TEST AND OR XOR",
    shift: "SHL SHR SAR SHLD SHRD",
    rotate: "ROL ROR",
    rotateCarry: "RCL RCR",
    multiply: "MUL IMUL",
    divide: "DIV IDIV",
    bit: "BT BTS BTR BTC",
    scan: "BSF BSR",
    condition: "Jcc SETcc CMOVcc",
    equal: "CMPXCHG16B",
    direction: "MOVSB STOSQ",
    forward: "CLD",
    syscall: "SYSCALL",
    andNot: "ANDN",
    population: "POPCNT",
    count: "LZCNT TZCNT",
    extract: "BEXTR",
    isolate: "BLSI",
    mask: "BLSMSK",
    reset: "BLSR",
    zeroHigh: "BZHI",
    cfChain: "ADCX",
    ofChain: "ADOX",
    compareFP: "UCOMISS UCOMISD",
    testVector: "PTEST VPTEST",
};
for (const [flags, ids] of Object.entries(flagFamilies)) {
    for (const id of ids.split(" ")) expected.get(id).flags = flags;
}

// A family name alone cannot detect a changed description shared by many
// instructions. Keep the expected wording independent of the catalog input.
const flagEffects = {
    preserve: "Preserve RFLAGS.",
    arithmetic: "Write OF SF ZF AF PF CF.",
    carry: "Read CF. Write OF SF ZF AF PF CF.",
    increment: "Write OF SF ZF AF PF. Preserve CF.",
    logic: "Write SF ZF PF. Clear OF CF. AF undefined.",
    shift: "Masked count zero preserves flags. Otherwise write CF SF ZF PF. AF undefined. OF defined only for count one.",
    rotate: "Masked count zero preserves flags. Otherwise write CF. OF defined only for count one.",
    rotateCarry:
        "Read CF. Masked count zero preserves flags. Otherwise write CF. OF defined only for count one.",
    multiply: "Write OF CF. SF ZF AF PF undefined.",
    divide: "OF SF ZF AF PF CF undefined.",
    bit: "Write CF. Preserve ZF. OF SF AF PF undefined.",
    scan: "Write ZF. OF SF AF PF CF undefined. Zero input leaves destination undefined.",
    condition:
        "Preserve RFLAGS. O/NO read OF, B/AE read CF, E/NE read ZF, BE/A read CF and ZF, S/NS read SF, P/NP read PF, L/GE read SF and OF, LE/G read ZF, SF and OF.",
    equal: "Write ZF only.",
    direction: "Read DF. Preserve RFLAGS.",
    forward: "Clear DF.",
    syscall:
        "Save RFLAGS in R11 subject to architectural RF handling. Mask flags on entry. Returned flags depend on the OS ABI.",
    andNot: "Write SF ZF. Clear OF CF. AF PF undefined.",
    population: "Set ZF for zero input. Clear OF SF AF PF CF.",
    count: "CF indicates zero input. ZF indicates zero result. OF SF AF PF undefined.",
    extract: "Write ZF. Clear OF CF. SF AF PF undefined.",
    isolate:
        "CF indicates nonzero input. Write SF ZF. Clear OF. AF PF undefined.",
    mask: "CF indicates zero input. Write SF. Clear OF ZF. AF PF undefined.",
    reset: "CF indicates zero input. Write SF ZF. Clear OF. AF PF undefined.",
    zeroHigh:
        "CF indicates an out-of-range low index byte. Write SF ZF. Clear OF. AF PF undefined.",
    cfChain: "Read and write only CF.",
    ofChain: "Read and write only OF.",
    compareFP:
        "Write ZF PF CF including unordered. Clear OF SF AF on normal completion.",
    testVector: "Write ZF CF. Clear OF SF AF PF.",
};

// Each family specifies the complete set of access-qualified effects.
// A register name alone cannot distinguish inputs, outputs and clobbers.
const implicitFamilies = {
    "rw:AXn w:DXn": "MUL",
    "rw:AXn rw:DXn": "DIV IDIV",
    "r:RAX w:RDX": "CQO",
    "rw:RSP w:stack64": "PUSH",
    "rw:RSP r:stack64": "POP",
    "rw:RIP rw:RSP w:stack64": "CALL",
    "w:RIP rw:RSP r:stack64": "RET",
    "rw:RIP": "JMP Jcc",
    "rw:AXn": "CMPXCHG",
    "rw:RAX rw:RDX r:RBX r:RCX": "CMPXCHG16B",
    "rw:RSI rw:RDI r:[RSI]8 w:[RDI]8 rep:rw:RCX": "MOVSB",
    "r:RAX rw:RDI w:[RDI]64 rep:rw:RCX": "STOSQ",
    "rw:EAX rw:ECX w:EBX w:EDX": "CPUID",
    "r:ECX r:XCR0 w:EAX w:EDX": "XGETBV",
    "r:TSC w:EAX w:EDX": "RDTSC",
    "r:TSC r:TSC_AUX w:EAX w:EDX w:ECX": "RDTSCP",
    "rw:RIP w:RCX w:R11 rw:CS rw:SS": "SYSCALL",
    "r:DXn": "MULX",
    "rw:TOP w:newST0 r:FCW rw:FSW": "FLD FLD1 FLDZ FLDL2E FLDLN2 FLDLG2",
    "r:ST0 rw:TOP r:FCW rw:FSW": "FSTP",
    "r:ST0 r:FCW rw:FSW": "FIST",
    "r:FCW rw:FSW": "FADD FMUL",
    "rw:TOP r:FCW rw:FSW": "FSUBP FMULP FDIVRP",
    "rw:ST0 r:FCW rw:FSW": "FABS FCHS FRNDINT F2XM1 FSIN FCOS",
    "r:ST0 rw:ST1 rw:TOP r:FCW rw:FSW": "FYL2X FYL2XP1 FPATAN",
    "rw:ST0 rw:TOP w:newST0 r:FCW rw:FSW": "FPTAN",
    "w:FCW": "FLDCW",
    "r:FCW": "FNSTCW",
    "r:XMM0": "BLENDVPS BLENDVPD PBLENDVB",
    "w:YMM0-15.hi128": "VZEROUPPER",
};
for (const [effects, ids] of Object.entries(implicitFamilies)) {
    for (const id of ids.split(" "))
        expected.get(id).implicit = effects.split(" ");
}

const aliases = { MOVABS: "MOV", SAL: "SHL" };
for (const [id, info] of expected) {
    if (info.group === "fma3") {
        for (const order of ["213", "231"])
            aliases[id.replace("132", order)] = id;
    }
}
const conditions =
    "O NO B/C/NAE AE/NB/NC E/Z NE/NZ BE/NA A/NBE S NS P/PE NP/PO L/NGE GE/NL LE/NG G/NLE".split(
        " ",
    );
const spellings = new Map(Object.entries(aliases));
for (const id of expected.keys()) spellings.set(id.toUpperCase(), id);
for (const prefix of ["J", "SET", "CMOV"]) {
    for (const synonyms of conditions) {
        for (const cc of synonyms.split("/"))
            spellings.set(prefix + cc, prefix + "cc");
    }
}

// Only canonical spellings can own entries. In particular, never strip a
// leading V or silently admit a width/prefix suffix as a new operation.
export function canonicalId(name) {
    return typeof name === "string"
        ? spellings.get(name.toUpperCase())
        : undefined;
}

function requiredOS({ group, cpu }) {
    if (cpu.startsWith("AVX")) return "OSXSAVE+XCR0.XMM+YMM";
    if (group.startsWith("sse")) return "XMM-state";
    return (
        {
            x87: "x87-state",
            XSAVE: "OSXSAVE",
            CPUID: "user-CPUID",
            TSC: "user-TSC",
            RDTSCP: "user-TSC",
            SYSCALL: "syscall-ABI",
        }[cpu] ?? "long-mode"
    );
}

const requiredTests = [
    "legal-operands",
    "rejected-operands",
    "feature-gates",
    "register-and-flag-effects",
    "listing",
    "independent-bytes",
];
const noEvidence = { typedApi: null, tests: [], oracle: null };

function usesMXCSR(id, group) {
    if (group === "fma3") return true;
    if (group === "sse3-4") return id.startsWith("ROUND");
    if (group !== "sse-fp" && group !== "avx") return false;
    // Floating-point arithmetic can update MXCSR. Signed dword to
    // binary64 conversion is exact even at the extremes.
    return (
        /^V?(?:ADD|SUB|MUL|DIV|MIN|MAX|SQRT|CMP|UCOMI|CVT)/.test(id) &&
        !id.endsWith("CVTDQ2PD")
    );
}

function sameMembers(actual, required) {
    return (
        Array.isArray(actual) &&
        actual.length === required.length &&
        required.every((item) => actual.includes(item))
    );
}

function operandTypesFor(signature) {
    if (signature === "()") return [];
    return signature
        .split(" ")
        .map((operand) => operand.replace(/^(?:r|w|rw):/, ""));
}

/** Expand a validated catalog once per ID, never once per form or alias. */
export function catalogEntries(catalog) {
    return catalog.groups.flatMap((group) =>
        group.contracts.flatMap((contract) => {
            const { ids, form, flags, use, ...effects } = contract;
            return ids.map((id) => ({
                id,
                group: group.id,
                owner: group.owner,
                ...effects,
                flags: catalog.flags[flags],
                forms: catalog.forms[form],
                ...catalog.uses[use],
                typedApi: {
                    name: "encode",
                    id,
                    overloads: catalog.forms[form].map(operandTypesFor),
                },
                tests: [...catalog.plan.tests, ...group.tests],
                evidence: catalog.plan.evidence,
            }));
        }),
    );
}

const object = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) =>
    typeof value === "string" && value.trim().length > 0;

/** Validate only the seed contract. Evidence belongs to the audit and oracle. */
export function validateCatalog(catalog) {
    const problems = [];
    const check = (condition, message) => {
        if (!condition) problems.push(message);
    };
    function record(value, label, fields) {
        if (!object(value)) {
            problems.push(label + ": expected object");
            return {};
        }
        if (fields)
            for (const key of Object.keys(value))
                check(
                    fields.includes(key),
                    label + ": unexpected field " + key,
                );
        return value;
    }
    function array(value, label, allowEmpty = false) {
        if (!Array.isArray(value)) {
            problems.push(label + ": expected array");
            return [];
        }
        check(allowEmpty || value.length > 0, label + ": empty");
        check(new Set(value).size === value.length, label + ": duplicate");
        return value;
    }
    function strings(value, label, allowEmpty = false) {
        return array(value, label, allowEmpty).filter((item) => {
            check(nonempty(item), label + ": expected nonempty string");
            return nonempty(item);
        });
    }
    const data = record(catalog, "catalog", [
        "schemaVersion",
        "sourceIssue",
        "aliases",
        "conditions",
        "plan",
        "forms",
        "flags",
        "uses",
        "groups",
    ]);
    check(
        data.schemaVersion === 1 && data.sourceIssue === 818,
        "expected schemaVersion 1 and sourceIssue 818",
    );
    check(
        isDeepStrictEqual(data.aliases, aliases),
        "invalid aliases or FMA permutations",
    );
    check(
        isDeepStrictEqual(data.conditions, conditions),
        "expected all 16 conditions and their aliases in encoding order",
    );
    const plan = record(data.plan, "plan", ["typedApi", "tests", "evidence"]);
    check(plan.typedApi === "encode(id, ...form)", "invalid typedApi plan");
    check(isDeepStrictEqual(plan.tests, requiredTests), "incomplete test plan");
    check(
        isDeepStrictEqual(plan.evidence, noEvidence),
        "seed catalog cannot claim implementation or verification evidence",
    );
    const forms = record(data.forms, "forms");
    for (const [name, signatures] of Object.entries(forms)) {
        if (!Object.hasOwn(legalForms, name)) {
            problems.push("unknown form " + name);
            continue;
        }
        for (const signature of strings(signatures, "forms." + name))
            check(
                legalForms[name].includes(signature),
                name + ": malformed operand form " + signature,
            );
    }
    const flags = record(data.flags, "flags", Object.keys(flagEffects));
    for (const [name, effects] of Object.entries(flagEffects)) {
        if (!nonempty(flags[name]))
            problems.push(name + ": flag effects required");
        else
            check(
                flags[name] === effects,
                name + ": expected flag effects " + effects,
            );
    }
    const uses = record(data.uses, "uses");
    for (const [name, value] of Object.entries(uses)) {
        const use = record(value, name, ["consumer", "encoderOnly", "arm64"]);
        check(
            Object.hasOwn(use, "consumer") !==
                Object.hasOwn(use, "encoderOnly") &&
                nonempty(use.consumer ?? use.encoderOnly),
            name + ": expected consumer or encoder-only rationale",
        );
        check(nonempty(use.arm64), name + ": ARM64 fallback required");
    }

    const groups = new Set();
    const seen = new Set();
    for (const value of array(data.groups, "groups")) {
        const group = record(value, "group", [
            "id",
            "owner",
            "tests",
            "contracts",
        ]);
        const name = group.id;
        if (!nonempty(name) || !Object.hasOwn(seeds, name)) {
            problems.push("unknown group");
            continue;
        }
        const seed = seeds[name];
        check(!groups.has(name), "duplicate group " + name);
        groups.add(name);
        check(
            group.owner === seed.owner,
            name + ": expected owner #" + seed.owner,
        );
        for (const obligation of strings(group.tests, name + ".tests"))
            check(
                /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(obligation),
                name + ".tests: expected test obligation name",
            );
        let count = 0;
        for (const [i, raw] of array(
            group.contracts,
            name + ".contracts",
        ).entries()) {
            const label = `${name}.contracts[${i}]`;
            const row = record(raw, label, [
                "ids",
                "form",
                "cpu",
                "os",
                "flags",
                "implicit",
                "use",
                "detail",
            ]);
            for (const [field, registry] of Object.entries({
                form: forms,
                flags,
                use: uses,
            }))
                check(
                    nonempty(row[field]) && Object.hasOwn(registry, row[field]),
                    label + ": unknown " + field,
                );
            const implicit = strings(row.implicit, label + ".implicit", true);
            if (Object.hasOwn(row, "detail"))
                check(nonempty(row.detail), label + ": empty detail");
            const signatures = nonempty(row.form) ? forms[row.form] : undefined;
            for (const id of strings(row.ids, label + ".ids")) {
                count++;
                const key = canonicalId(id);
                if (!key) {
                    problems.push("unknown seed " + id);
                    continue;
                }
                check(id === key, id + ": noncanonical spelling of " + key);
                check(!seen.has(key), "duplicate canonical ID " + key);
                seen.add(key);
                const info = expected.get(key);
                check(
                    info.group === name,
                    key + ": expected group " + info.group,
                );
                check(info.cpu === row.cpu, key + ": expected CPU " + info.cpu);
                check(
                    info.form === row.form,
                    key + ": expected form " + info.form,
                );
                check(
                    info.flags === row.flags,
                    key + ": expected flags " + info.flags,
                );
                check(
                    requiredOS(info) === row.os,
                    key + ": expected OS " + requiredOS(info),
                );
                check(
                    sameMembers(implicit, info.implicit),
                    `${key}: invalid implicit effects, expected ${info.implicit.join(" ") || "none"}`,
                );
                check(
                    sameMembers(signatures, legalForms[info.form]),
                    key + ": wrong family forms",
                );
            }
        }
        check(
            count === seed.count,
            `${name}: expected ${seed.count} IDs, found ${count}`,
        );
    }
    for (const name of Object.keys(seeds))
        check(groups.has(name), "missing group " + name);
    for (const id of expected.keys()) check(seen.has(id), "missing seed " + id);
    check(seen.size === 415, "expected 415 distinct seed IDs");
    return problems;
}

export function coverageReport(catalog, baseline, evidence, revision) {
    const catalogProblems = validateCatalog(catalog);
    if (catalogProblems.length) throw Error(catalogProblems.join("\n"));
    const entries = catalogEntries(catalog);
    const baselineProblems = validateBaseline(baseline, entries);
    if (baselineProblems.length) throw Error(baselineProblems.join("\n"));
    if (
        evidence !== undefined &&
        (!isDeepStrictEqual(catalog, readCatalog()) ||
            !isDeepStrictEqual(baseline, readBaseline()))
    )
        throw Error(
            "Assembler evidence requires the audited catalog and baseline",
        );
    return summarizeCoverage(catalog, baseline, entries, evidence, revision);
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    try {
        const { values, positionals } = parseArgs({
            options: {
                report: { type: "boolean" },
                evidence: { type: "string" },
                revision: { type: "string" },
                "require-threshold": { type: "boolean" },
            },
            allowPositionals: true,
        });
        if (positionals.length > 2)
            throw Error("Expected at most a catalog path and a baseline path");
        if ((values.evidence === undefined) !== (values.revision === undefined))
            throw Error("Use --evidence FILE with --revision SHA");
        const report = coverageReport(
            readCatalog(positionals[0]),
            readBaseline(positionals[1]),
            values.evidence === undefined
                ? undefined
                : JSON.parse(readFileSync(values.evidence, "utf8")),
            values.revision,
        );
        const { counts, independentVerification: verification } = report;
        if (values.report) console.log(JSON.stringify(report, null, 4));
        else
            console.log(
                `Validated ${counts.candidates} candidate IDs in ${report.groups.length} groups at ${report.sourceSha}. ${counts.directlyEncoded} have a direct encoder, ${counts.withoutDirectEncoder} lack one. Independently verified: ${counts.verified}/${verification.required} required.`,
            );
        if (!values.report && verification.status === "validated")
            console.log(
                `Replayed ${verification.tool} ${verification.version} evidence for ${verification.revision}.`,
            );
        if (values["require-threshold"] && !verification.thresholdMet)
            throw Error(
                `Independent verification threshold unmet: ${counts.verified}/${verification.required} verified IDs. Evidence from #${verification.issue} is ${verification.status}.`,
            );
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
