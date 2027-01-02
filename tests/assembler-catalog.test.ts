import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run against the same data from source and dist/tests, without the compiler.
type Catalog = Record<string, any>;
interface Validator {
    readCatalog(): Catalog;
    readBaseline(): Catalog;
    validateBaseline(data: Catalog, entries: Catalog[]): string[];
    validateCatalog(data: Catalog): string[];
    catalogEntries(data: Catalog): Catalog[];
    canonicalId(name: string): string | undefined;
    coverageReport(
        catalog: Catalog,
        baseline: Catalog,
        evidence?: Catalog | null,
        revision?: string,
    ): Catalog;
}
const {
    readCatalog,
    validateCatalog,
    catalogEntries,
    canonicalId,
    readBaseline,
    validateBaseline,
    coverageReport,
} = (await import(
    pathToFileURL(resolve("scripts/check-assembler-catalog.mjs")).href
)) as Validator;

function pinnedSource(path: string, digest: string): string | undefined {
    const bytes = readFileSync(path);
    const actual = createHash("sha1")
        .update("blob " + bytes.length + "\0")
        .update(bytes)
        .digest("hex");
    if (actual === digest) return bytes.toString("utf8");
}

function contract(data: Catalog, id: string): Catalog {
    for (const group of data.groups)
        for (const row of group.contracts) if (row.ids.includes(id)) return row;
    assert.fail("missing contract for " + id);
}

function reject(change: (data: Catalog) => void, diagnostic: RegExp) {
    const data = readCatalog();
    change(data);
    assert.match(validateCatalog(data).join("\n"), diagnostic);
}

function rejectBaseline(change: (data: Catalog) => void, diagnostic: RegExp) {
    const data = readBaseline();
    change(data);
    assert.match(
        validateBaseline(data, catalogEntries(readCatalog())).join("\n"),
        diagnostic,
    );
}

test("all 415 seeds resolve to one owner and an unaudited contract", () => {
    const data = readCatalog();
    assert.deepEqual(validateCatalog(data), []);
    const entries = catalogEntries(data);
    assert.equal(entries.length, 415);
    assert.equal(new Set(entries.map((e) => e.id)).size, 415);
    const counts = new Map<number, number>();
    for (const entry of entries) {
        counts.set(entry.owner, (counts.get(entry.owner) ?? 0) + 1);
        assert.equal(canonicalId(entry.id), entry.id);
        assert.ok(entry.forms.length && entry.flags && entry.cpu && entry.os);
        assert.ok(Array.isArray(entry.implicit));
        assert.ok(entry.arm64 && (entry.encoderOnly || entry.consumer));
        assert.equal(entry.typedApi.overloads.length, entry.forms.length);
        assert.ok(entry.tests.includes("rejected-operands"));
        assert.ok(entry.tests.includes("independent-bytes"));
        assert.deepEqual(entry.evidence, {
            typedApi: null,
            tests: [],
            oracle: null,
        });
    }
    assert.deepEqual(Object.fromEntries(counts), {
        823: 50,
        824: 20,
        827: 18,
        828: 25,
        829: 63,
        830: 60,
        833: 50,
        834: 58,
        837: 63,
        838: 8,
    });
    data.groups.reverse();
    assert.deepEqual(validateCatalog(data), []);
});

test("reject seed substitutions and swaps that preserve group sizes", () => {
    reject((d) => {
        contract(d, "NOP").ids = ["INT3"];
    }, /unknown seed INT3/);
    reject((d) => {
        contract(d, "NOP").ids = ["UD2"];
    }, /missing seed NOP/);
    reject((d) => {
        const a = contract(d, "NOP");
        const b = contract(d, "PAUSE");
        [a.ids, b.ids] = [b.ids, a.ids];
    }, /NOP: expected group scalar/);
    reject((d) => {
        d.groups[0].owner = 824;
    }, /expected owner #823/);
    reject((d) => d.groups.pop(), /missing group fma3/);
    reject(
        (d) => d.groups.push(structuredClone(d.groups[0])),
        /duplicate group scalar/,
    );
    reject((d) => d.groups[0].contracts.pop(), /expected 50 IDs, found 49/);
});

test("alternate spellings and all condition codes fold only for lookup", () => {
    const data = readCatalog();
    for (const [alias, id] of Object.entries(data.aliases))
        assert.equal(canonicalId(alias), id);
    for (const prefix of ["J", "SET", "CMOV"]) {
        for (const cc of data.conditions)
            for (const suffix of cc.split("/"))
                assert.equal(canonicalId(prefix + suffix), prefix + "cc");
    }
    for (const [id, alias] of [
        ["MOV", "MOVABS"],
        ["SHL", "SAL"],
        ["Jcc", "JZ"],
        ["SETcc", "SETNAE"],
        ["CMOVcc", "CMOVNZ"],
        ["VFMADD132PD", "VFMADD213PD"],
        ["VFMSUB132SS", "VFMSUB231SS"],
    ] as const) {
        reject(
            (d) => contract(d, id).ids.push(alias),
            new RegExp("duplicate canonical ID " + id),
        );
    }
    reject((d) => {
        contract(d, "MOV").ids = ["MOVABS"];
    }, /noncanonical spelling of MOV/);
    reject((d) => {
        d.aliases.JE = "Jcc";
    }, /invalid aliases/);
    reject((d) => {
        d.conditions[0] = d.conditions[1];
    }, /16 conditions/);
    reject((d) => {
        contract(d, "Jcc").form = "jump";
    }, /Jcc: wrong family forms/);
    reject((d) => {
        contract(d, "SETcc").flags = "preserve";
    }, /SETcc: expected flags condition/);
});

test("widths, prefixes, operand forms and FMA permutations never add IDs", () => {
    for (const fake of [
        "MOV64",
        "MOV.r64.m64",
        "REP MOVSB",
        "LOCK XADD",
        "VADDPS.256",
        "VFMADD231PD.ymm",
    ])
        reject((d) => contract(d, "MOV").ids.push(fake), /unknown seed/);
    reject(
        (d) => contract(d, "MOV").ids.push("MOV"),
        /duplicate canonical ID MOV/,
    );
    reject((d) => {
        contract(d, "VFMADD132PD").form = "vPacked";
    }, /wrong family forms/);
    reject((d) => {
        d.forms.repeat.push("rep");
    }, /forms.repeat: duplicate/);
    reject((d) => {
        d.aliases.VADDPD = "ADDPD";
    }, /invalid aliases/);
});

test("scalar MOVSD and legacy, AVX and FMA lane contracts stay distinct", () => {
    const entries = new Map(
        catalogEntries(readCatalog()).map((e) => [e.id, e]),
    );
    assert.deepEqual(entries.get("MOVSD")!.typedApi.overloads, [
        ["xmm", "xmm"],
        ["xmm", "m64"],
        ["m64", "xmm"],
    ]);
    assert.deepEqual(entries.get("CPUID")!.typedApi.overloads, [[]]);
    assert.ok(entries.get("MOVSB")!.implicit.includes("rep:rw:RCX"));
    assert.ok(entries.get("ADDPD")!.forms.includes("rw:xmm r:xmm/m128a"));
    assert.ok(entries.get("VADDPD")!.forms.includes("w:xmm r:xmm r:xmm/m128"));
    assert.ok(
        entries.get("VFMADD132PD")!.forms.includes("rw:xmm r:xmm r:xmm/m128"),
    );
    assert.equal(entries.get("VPTEST")!.cpu, "AVX");
    reject((d) => {
        contract(d, "MOVSD").form = "repeat";
    }, /MOVSD: wrong family forms/);
    reject((d) => {
        contract(d, "VADDPD").form = "packed128";
    }, /VADDPD: .*form/);
    reject((d) => {
        contract(d, "ADDPD").form = "vPacked";
    }, /ADDPD: .*form/);
});

test("XCHG distinguishes register swaps from atomic memory exchanges on ARM64", () => {
    const data = readCatalog();
    assert.equal(contract(data, "XCHG").use, "exchange");
    const xchg = catalogEntries(data).find((entry) => entry.id === "XCHG")!;
    assert.match(xchg.arm64, /registers.*temporary/i);
    assert.match(xchg.arm64, /implicitly locked memory/);
    assert.match(xchg.arm64, /Arm64Assembler\.atomicExchange/);
    assert.match(xchg.arm64, /ordered exclusive retry loop.*barriers/);
});

test("implicit effects require the exact accesses in any order", () => {
    for (const [id, effects] of [
        ["CPUID", ["r:ST0"]],
        ["CMPXCHG16B", ["w:RAX"]],
        ["CPUID", ["rw:EAX", "rw:ECX", "w:EBX", "w:RDX"]],
        ["CMPXCHG16B", ["rw:RAX", "rw:RDX", "r:RBX", "w:RCX"]],
        ["MUL", ["rw:AXn"]],
        ["MOVSB", ["rw:RSI", "rw:RDI", "r:[RSI]8", "w:[RDI]8", "rw:RCX"]],
        ["FLDCW", ["r:FCW"]],
        ["ADDPD", ["rw:FSW"]],
        ["VZEROUPPER", ["w:YMM0-15.hi128", "r:XMM0"]],
    ] as const) {
        reject(
            (d) => (contract(d, id).implicit = effects),
            new RegExp(id + ": .*implicit"),
        );
    }
    const data = readCatalog();
    contract(data, "CPUID").implicit.reverse();
    assert.deepEqual(validateCatalog(data), []);
});

test("shared flag descriptions must match the instruction effects", () => {
    reject((d) => {
        d.flags.arithmetic = d.flags.preserve;
    }, /arithmetic: expected flag effects/);
    reject((d) => {
        d.flags.cfChain = d.flags.ofChain;
    }, /cfChain: expected flag effects/);
    reject((d) => {
        delete d.flags.preserve;
    }, /preserve: flag effects required/);
    reject((d) => {
        d.flags.extra = d.flags.logic;
    }, /flags: unexpected field extra/);
});

test("malformed or missing contracts and feature downgrades fail validation", () => {
    reject((d) => {
        d.forms.alu = [];
    }, /forms.alu: empty/);
    reject((d) => {
        d.forms.alu.push("w:m64 r:m64");
    }, /malformed operand form/);
    reject((d) => {
        d.forms.alu.push("w:r32 r:r64");
    }, /malformed operand form/);
    reject((d) => {
        contract(d, "ADC").form = "invented";
    }, /unknown form/);
    reject((d) => {
        contract(d, "ADD").form = "none";
    }, /ADD: expected form alu/);
    reject((d) => {
        contract(d, "ADOX").flags = "cfChain";
    }, /ADOX: expected flags ofChain/);
    reject((d) => {
        contract(d, "ADC").flags = "invented";
    }, /unknown flags/);
    reject((d) => {
        d.flags.carry = "";
    }, /flag effects required/);
    reject((d) => {
        delete contract(d, "MUL").implicit;
    }, /implicit: expected array/);
    reject((d) => {
        contract(d, "CPUID").implicit = [];
    }, /CPUID: .*implicit/);
    reject((d) => {
        contract(d, "MOV").implicit = ["rw:r99"];
    }, /invalid implicit effect/);
    reject((d) => {
        contract(d, "PMOVSXWD").cpu = "SSE2";
    }, /expected CPU SSE4.1/);
    reject((d) => {
        contract(d, "VFMADD132PD").cpu = "AVX+AVX2";
    }, /expected CPU AVX\+FMA/);
    reject((d) => {
        contract(d, "VADDPD").os = "long-mode";
    }, /expected OS OSXSAVE/);
    reject((d) => {
        delete d.uses.integer.arm64;
    }, /ARM64 fallback/);
    reject((d) => {
        d.uses.fused.consumer = "ordinary JS";
    }, /encoder-only rationale/);
    reject((d) => {
        delete d.uses.fused.encoderOnly;
    }, /encoder-only rationale/);
    reject((d) => {
        contract(d, "FIST").use = "";
    }, /unknown use/);
    reject((d) => {
        d.groups[3].tests = [];
    }, /x87.tests: empty/);
});

test("a plan supplies no API, test or oracle evidence", () => {
    reject((d) => {
        d.plan.typedApi = "bytes";
    }, /typedApi plan/);
    reject((d) => d.plan.tests.pop(), /incomplete test plan/);
    reject(
        (d) => d.groups[0].tests.push("tests/invented.test.ts:1"),
        /expected test obligation/,
    );
    reject(
        (d) => d.plan.evidence.tests.push("tests/assembler-catalog.test.ts"),
        /cannot claim/,
    );
    reject((d) => {
        d.plan.evidence.oracle = "passed";
    }, /cannot claim/);
    reject((d) => {
        contract(d, "MOV").verified = true;
    }, /unexpected field verified/);
    reject((d) => {
        d.verifiedCount = 415;
    }, /unexpected field verifiedCount/);
});

test("pinned inventory reconciles every public method, override and exclusion", () => {
    const data = readBaseline();
    assert.deepEqual(validateBaseline(data, catalogEntries(readCatalog())), []);
    assert.equal(data.revision, "565271a245af91b4de625ebf91ed5a95129221a0");
    assert.equal(Object.keys(data.sourceBlobs).length, 7);
    assert.deepEqual(
        data.pending.map((p: Catalog) => [p.pr, p.base, p.stateAtAudit]),
        [
            [783, data.revision, "open"],
            [796, data.revision, "open"],
        ],
    );

    // An independent check on the pinned classes, including ARM-only methods.
    for (const arch of ["x64", "arm64"]) {
        const path = "src/backend/" + arch + "/assembler.ts";
        const source = pinnedSource(path, data.sourceBlobs[path]);
        if (source === undefined) continue;
        const rows =
            arch === "x64"
                ? data.methods
                : { ...data.arm64.overrides, ...data.arm64.native };
        const declarations = [
            ...source.matchAll(/^    (?:override )?(\w+)\(/gm),
        ].filter((m) => m[1] !== "constructor");
        assert.deepEqual(
            Object.keys(rows).sort(),
            declarations.map((m) => m[1]).sort(),
        );
        for (const match of declarations) {
            const name = match[1]!;
            const row = rows[name];
            assert.equal(
                row.line,
                source.slice(0, match.index).split("\n").length,
            );
            assert.ok(row.signature.includes(name + "("));
            assert.ok(Array.isArray(row.tests));
        }
    }
    const { historical, methods, arm64 } = data;
    assert.equal(historical.publicMethods, 85);
    assert.deepEqual(Object.keys(historical.exclusions).sort(), [
        "countEvent",
        "emit",
        "finish",
        "initializeStack",
        "label",
        "rel32",
        "unique",
    ]);
    const operations = Object.keys(methods).filter(
        (name) => !Object.hasOwn(historical.exclusions, name),
    );
    assert.equal(operations.length, 78);
    assert.equal(operations.length, historical.operationMethods);
    assert.equal(
        operations.filter((name) => methods[name].kind === "direct").length,
        73,
    );
    assert.equal(Object.keys(arm64.overrides).length, 80);
    assert.deepEqual(
        [
            ...Object.keys(arm64.overrides),
            ...Object.keys(arm64.inherited),
        ].sort(),
        Object.keys(methods).sort(),
    );
    assert.match(arm64.inherited.rel32, /rejecting emit/);
    assert.match(arm64.overrides.prefetch.notes, /No-op/);
    assert.match(arm64.overrides.initializeStack.notes, /X28/);
    assert.match(arm64.overrides.vectorBroadcast16.notes, /DUP/);
    assert.equal(methods.tailJump.kind, "helper");
    assert.deepEqual(methods.tailJump.calls, ["countCall", "jmp"]);
    assert.deepEqual(methods.storeByte.calls, ["byteImmediate"]);
    assert.deepEqual(data.internal.byteImmediate.calls, [
        "instruction",
        "emit",
    ]);
    assert.deepEqual(arm64.native.nativeWord.calls, ["super.emit"]);
    assert.equal(methods.emit.kind, "raw");
    assert.equal(methods.rel32.kind, "raw");
    assert.equal(
        data.exports["src/backend/x64/encoder.ts"].encodeSubRsp.kind,
        "standalone",
    );
});

test("observed MOV, byte memory and atomic widths fit existing counting keys", () => {
    const { methods } = readBaseline();
    assert.deepEqual(methods.mov.forms.MOV, [
        "w:r64 r:r64",
        "w:r32 r:i32",
        "w:r64 r:i32",
        "w:r64 r:i64",
    ]);
    assert.match(methods.mov.listing, /movabs/);
    assert.deepEqual(methods.storeByte.forms.MOV, ["w:m8 r:i8"]);
    assert.deepEqual(methods.cmpByte.forms.CMP, ["r:m8 r:i8"]);
    for (const [method, id] of [
        ["atomicExchange", "XCHG"],
        ["atomicXadd", "XADD"],
        ["atomicCompareExchange", "CMPXCHG"],
    ] as const) {
        const forms = methods[method].forms[id];
        assert.equal(forms.length, 4);
        for (const n of [8, 16, 32, 64])
            assert.ok(forms.some((f: string) => f.includes("rw:m" + n + " ")));
    }
    const entries = catalogEntries(readCatalog());
    const mov = entries.find((e) => e.id === "MOV")!;
    mov.forms = mov.forms.filter((s: string) => s !== "w:r64 r:i32");
    assert.match(
        validateBaseline(readBaseline(), entries).join("\n"),
        /mov: unsupported catalog form MOV w:r64 r:i32/,
    );
});

test("reject illegal tuples even with legal register classes and matching widths", () => {
    for (const [family, signature] of [
        ["move", "w:r64 r:i16"],
        ["move", "w:m64 r:i64"],
        ["move", "w:m8 r:i32"],
        ["compare", "r:m8 r:i16"],
        ["alu", "rw:r64 r:i64"],
        ["shift", "rw:r64 r:i32"],
        ["fetchAdd", "lock rw:m16 r:r16"],
        ["compareExchange", "lock rw:m8 r:i8"],
        ["exchange", "lock rw:m8 rw:r8"],
        ["stackPop", "rw:ST0 r:STi"],
        ["permute128", "w:xmm r:xmm/m128a r:u4"],
        ["vPacked", "w:ymm r:xmm r:ymm/m256"],
    ] as const)
        reject(
            (d) => d.forms[family].push(signature),
            /malformed operand form/,
        );
    reject((d) => d.forms.fetchAdd.shift(), /XADD: wrong family forms/);
});

test("macros and listings stay distinct from callable encoders", () => {
    const { methods, conditions, arm64 } = readBaseline();
    assert.deepEqual(
        conditions,
        readCatalog().conditions.map((c: string) =>
            c.split("/")[0]!.toLowerCase(),
        ),
    );
    assert.deepEqual(methods.jcc.forms, { Jcc: ["r:cc r:rel32"] });
    assert.deepEqual(methods.setCondition.sequence, [
        "SETcc r:cc w:r8",
        "MOVZX w:r64 r:r8",
    ]);
    assert.match(methods.setCondition.listing, /movzx rax, al/);
    assert.deepEqual(methods.callUnless.sequence, [
        "Jcc r:cc r:rel8",
        "CALL r:rel32",
    ]);
    const broadcast = methods.vectorBroadcast16;
    assert.equal(broadcast.kind, "macro");
    assert.equal(broadcast.listing, "method name");
    assert.deepEqual(broadcast.sequence, [
        "MOVD w:xmm r:r32",
        "PSHUFLW w:xmm r:xmm r:u8",
        "PSHUFD w:xmm r:xmm r:u8",
    ]);
    assert.deepEqual(broadcast.tests, ["tests/simd.test.ts:28"]);
    assert.deepEqual(arm64.overrides.vectorBroadcast16.tests, [
        "tests/simd.test.ts:54",
    ]);
    for (const method of Object.values(methods) as Catalog[]) {
        if (method.kind !== "direct") assert.equal(method.forms, undefined);
        assert.equal(method.verified, undefined);
    }
});

test("raw x87 sites include alternatives and non-seeds, with separate ARM64 software calls", () => {
    const { machineMath: math, sourceBlobs } = readBaseline();
    const methods = Object.values(math.methods) as Catalog[];
    assert.equal(methods.length, 7);
    const sites = Object.assign({}, ...methods.map((m) => m.emit));
    const path = "src/backend/x64/x87-math.ts";
    const source = pinnedSource(path, sourceBlobs[path]);
    if (source !== undefined)
        assert.deepEqual(
            Object.keys(sites).map(Number),
            source
                .split("\n")
                .flatMap((s, i) => (s.includes("a.emit(") ? [i + 1] : [])),
        );
    const tokens = (Object.values(sites) as string[][])
        .flat()
        .flatMap((s) => s.split("/"));
    assert.deepEqual(
        [...new Set(tokens)].sort(),
        [...Object.keys(math.raw), ...Object.keys(math.nonSeed)].sort(),
    );
    assert.deepEqual(Object.keys(math.nonSeed).sort(), [
        "FADDP",
        "FSCALE",
        "FSUB",
        "FXCH",
    ]);
    assert.deepEqual(sites[218], ["FLDL2E", "fld", "FMULP_ST1"]);
    assert.deepEqual(sites[220], [
        "FLD_ST0",
        "FRNDINT",
        "FXCH",
        "FSUB",
        "F2XM1",
        "FLD1",
        "FADDP",
        "FSCALE",
        "FSTP_ST1",
    ]);
    assert.deepEqual(math.methods.expCore.arm64Fallback, ["rt.armMath.exp"]);
    assert.equal(math.kind, "raw");
    for (const method of methods) {
        assert.ok(method.arm64Fallback.length);
        assert.match(method.behaviorTest, /^tests\/math\.test\.ts:\d+$/);
    }
});

test("reject changed pins, invented sources and unrelated or fabricated test references", () => {
    rejectBaseline((d) => (d.revision = "0".repeat(40)), /baseline.revision/);
    rejectBaseline(
        (d) => (d.sourceBlobs["src/backend/x64/listing.ts"] = "a".repeat(40)),
        /sourceBlobs/,
    );
    rejectBaseline((d) => delete d.methods.add, /methods.add/);
    rejectBaseline((d) => d.methods.mov.line++, /methods.mov.line/);
    rejectBaseline(
        (d) => (d.methods.mov.signature = "mov(): void"),
        /methods.mov.signature/,
    );
    rejectBaseline(
        (d) => d.methods.load.forms.MOV.push("w:r8 r:m8"),
        /methods.load.forms.MOV/,
    );
    rejectBaseline(
        (d) =>
            (d.methods.vectorBroadcast16.tests =
                d.arm64.overrides.vectorBroadcast16.tests),
        /vectorBroadcast16.tests/,
    );
    rejectBaseline(
        (d) => (d.methods.mov.tests = ["tests/x64.test.ts:1"]),
        /methods.mov.tests/,
    );
    rejectBaseline(
        (d) => (d.methods.prefetch.tests = ["tests/invented.test.ts:1"]),
        /methods.prefetch.tests/,
    );
    rejectBaseline(
        (d) =>
            (d.machineMath.methods.log.behaviorTest = "tests/math.test.ts:139"),
        /log.behaviorTest/,
    );
    rejectBaseline(
        (d) => d.methods.vectorBroadcast16.sequence.reverse(),
        /vectorBroadcast16.sequence/,
    );
    rejectBaseline(
        (d) => (d.methods.setCondition.kind = "direct"),
        /setCondition.kind/,
    );
    rejectBaseline(
        (d) => d.machineMath.methods.expCore.emit[220].pop(),
        /expCore.emit.220/,
    );
    rejectBaseline((d) => (d.methods.emit.verified = true), /emit.verified/);
    rejectBaseline(
        (d) => (d.machineMath.verified = true),
        /machineMath.verified/,
    );
    rejectBaseline((d) => (d.pending[0].merged = true), /baseline.pending/);
});

function reportRows(report: Catalog): Map<string, Catalog> {
    return new Map(
        report.groups.flatMap((group: Catalog) =>
            group.entries.map((row: Catalog) => [row.id, row]),
        ),
    );
}

test("coverage report reconciles all IDs and names each group's gaps", () => {
    const catalog = readCatalog();
    const baseline = readBaseline();
    const report = coverageReport(catalog, baseline);
    const rows = reportRows(report);
    assert.equal(report.sourceSha, baseline.revision);
    assert.deepEqual(report.pendingDeltas, baseline.pending);
    assert.equal(rows.size, 415);
    for (const entry of catalogEntries(catalog)) assert.ok(rows.has(entry.id));
    assert.deepEqual(report.counts, {
        candidates: 415,
        directlyEncoded: 59,
        withoutDirectEncoder: 356,
        macroObserved: 9,
        helperObserved: 1,
        rawObserved: 23,
        verified: 0,
    });
    assert.deepEqual(
        report.groups.map(({ group, counts, directEncodingGaps }: Catalog) => [
            group,
            counts.candidates,
            counts.directlyEncoded,
            directEncodingGaps.length,
        ]),
        [
            ["avx", 58, 0, 58],
            ["avx2", 63, 0, 63],
            ["bits", 18, 0, 18],
            ["fma3", 8, 0, 8],
            ["scalar", 50, 31, 19],
            ["sse-fp", 63, 13, 50],
            ["sse2-integer", 60, 8, 52],
            ["sse3-4", 50, 0, 50],
            ["system", 20, 7, 13],
            ["x87", 25, 0, 25],
        ],
    );
    for (const group of report.groups as Catalog[]) {
        assert.equal(group.entries.length, group.counts.candidates);
        assert.deepEqual(
            group.directEncodingGaps,
            group.entries
                .filter((row: Catalog) => !row.directEncoders.length)
                .map((row: Catalog) => row.id),
        );
    }
    assert.equal(report.x64.publicMethods, 85);
    assert.equal(report.x64.logicalApiMethods, 78);
    assert.equal(report.x64.directMethods, 73);
    assert.equal(report.x64.standaloneEncoders, 2);
    assert.equal(report.arm64.implementedLogicalMethods, 75);
    assert.deepEqual(report.arm64.noOpMethods, ["prefetch"]);
    assert.deepEqual(report.arm64.softwareDivideMethods, ["div", "idiv"]);
    assert.equal(report.arm64.mathFallbacks.length, 7);
    assert.equal(report.arm64.fallbackCount, 9);
    assert.deepEqual(report.productionObservations, {
        status: "unavailable",
        count: null,
    });
});

test("direct encoder reports retain operand restrictions from the inventory", () => {
    const rows = reportRows(coverageReport(readCatalog(), readBaseline()));
    const notes = (id: string, method: string) =>
        rows.get(id)?.directEncoders.find((e: Catalog) => e.method === method)
            ?.notes;
    assert.equal(
        notes("PXOR", "vectorZero"),
        "PXOR with identical operands only.",
    );
    assert.equal(
        notes("SUB", "encodeSubRsp"),
        "RSP only. Signed i32, shortened to i8 when possible.",
    );
});

test("report folds aliases, forms and predicates without credit for sequences or raw bytes", () => {
    const report = coverageReport(readCatalog(), readBaseline());
    const rows = reportRows(report);
    for (const [alias, id] of [
        ["MOVABS", "MOV"],
        ["SAL", "SHL"],
    ]) {
        assert.equal(canonicalId(alias!), id);
        assert.equal(rows.has(alias!), false);
    }
    assert.deepEqual(
        rows.get("MOV")?.directEncoders.find((r: Catalog) => r.method === "mov")
            .forms,
        ["w:r64 r:r64", "w:r32 r:i32", "w:r64 r:i32", "w:r64 r:i64"],
    );
    assert.equal(rows.get("SHL")?.directEncoders.length, 1);
    assert.equal(report.conditions.length, 16);
    for (const condition of report.conditions as string[]) {
        for (const spelling of condition.split("/")) {
            assert.equal(canonicalId("J" + spelling), "Jcc");
            assert.equal(rows.has("J" + spelling), false);
        }
    }
    assert.equal(rows.get("Jcc")?.directEncoders.length, 1);
    assert.equal(rows.get("XADD")?.directEncoders[0].forms.length, 4);
    assert.deepEqual(rows.get("MOVSB")?.directEncoders[0].forms, ["rep"]);
    assert.equal(rows.get("JMP")?.helperObservations[0].method, "tailJump");
    for (const [index, id] of ["MOVD", "PSHUFLW", "PSHUFD"].entries()) {
        const row = rows.get(id)!;
        assert.deepEqual(row.directEncoders, []);
        assert.equal(row.macroObservations[0].method, "vectorBroadcast16");
        assert.equal(row.macroObservations[0].index, index);
        assert.equal(row.verified, false);
    }
    const fld = rows.get("FLD")!;
    assert.deepEqual(fld.directEncoders, []);
    assert.ok(fld.rawObservations.some((r: Catalog) => r.token === "FLD_ST0"));
    assert.equal(fld.verified, false);
    assert.equal(rows.has("FXCH"), false);
    assert.deepEqual(report.x64.rawMethods, ["emit", "rel32"]);
    assert.equal(report.x64.x87Sites, 29);
    assert.equal(report.x64.x87Encodings, 30);
    assert.equal(report.x64.x87NonSeedEncodings, 4);
});

test("report rejects inflated IDs, invalid mappings and self-attested verification", () => {
    const baseline = readBaseline();
    for (const [id, extra] of [
        ["MOV", "MOVABS"],
        ["SHL", "SAL"],
        ["Jcc", "JNE"],
        ["XADD", "XADD64"],
        ["MOVSB", "REP MOVSB"],
    ] as const) {
        const catalog = readCatalog();
        contract(catalog, id).ids.push(extra);
        assert.throws(
            () => coverageReport(catalog, baseline),
            /duplicate canonical ID|unknown seed/,
        );
    }
    const catalog = readCatalog();
    catalog.groups.pop();
    assert.throws(() => coverageReport(catalog, baseline), /missing group/);
    const wrongConditions = readCatalog();
    wrongConditions.conditions.reverse();
    assert.throws(
        () => coverageReport(wrongConditions, baseline),
        /conditions and their aliases/,
    );
    const claimedOracle = readCatalog();
    claimedOracle.plan.evidence.oracle = { verifiedIds: 415 };
    assert.throws(
        () => coverageReport(claimedOracle, baseline),
        /cannot claim/,
    );
    for (const [mutate, diagnostic] of [
        [
            (d) => (d.methods.vectorBroadcast16.kind = "direct"),
            /vectorBroadcast16.kind/,
        ],
        [
            (d) => d.methods.atomicXadd.forms.XADD.push("lock rw:m64 rw:r64"),
            /atomicXadd.forms.XADD/,
        ],
        [
            (d) => (d.methods.mov.forms.MOVABS = ["w:r64 r:i64"]),
            /mov.forms.MOVABS/,
        ],
        [(d) => (d.machineMath.raw.fld[1] = "FABS ()"), /machineMath.raw.fld/],
        [(d) => (d.machineMath.verified = true), /machineMath.verified/],
        [
            (d) =>
                (d.independentVerification = {
                    thresholdMet: true,
                    verified: 415,
                }),
            /baseline.independentVerification/,
        ],
    ] as [(data: Catalog) => void, RegExp][]) {
        const changed = readBaseline();
        mutate(changed);
        assert.throws(() => coverageReport(readCatalog(), changed), diagnostic);
    }
});

test("regeneration is byte-stable and the independent threshold fails closed", () => {
    const run = (...args: string[]) =>
        spawnSync(
            process.execPath,
            ["scripts/check-assembler-catalog.mjs", ...args],
            {
                encoding: "utf8",
            },
        );
    const first = run("--report");
    const second = run("--report");
    assert.equal(first.status, 0, first.stderr);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(first.stdout, second.stdout);

    const catalog = readCatalog();
    catalog.groups.reverse();
    for (const group of catalog.groups) {
        group.contracts.reverse();
        for (const contract of group.contracts) contract.ids.reverse();
    }
    const reordered = JSON.parse(
        JSON.stringify(readBaseline(), (_, value) =>
            value && typeof value === "object" && !Array.isArray(value)
                ? Object.fromEntries(Object.entries(value).reverse())
                : value,
        ),
    );
    const report = coverageReport(catalog, reordered);
    assert.equal(first.stdout, JSON.stringify(report, null, 4) + "\n");

    const normal = run();
    assert.equal(normal.status, 0, normal.stderr);
    assert.match(normal.stdout, /356 lack one. Independently verified: 0\/400/);
    const required = run("--report", "--require-threshold");
    assert.equal(required.status, 1);
    assert.equal(required.stdout, first.stdout);
    assert.match(required.stderr, /threshold unmet: 0\/400 verified IDs/);
    assert.deepEqual(report.independentVerification, {
        status: "unavailable",
        issue: 820,
        required: 400,
        missing: 400,
        thresholdMet: false,
    });
});

test("an explicit audit needs both evidence and an independent expected revision", () => {
    const revision = "a".repeat(40);
    const catalog = readCatalog(),
        baseline = readBaseline();
    const report = (evidence?: Catalog | null, sha?: string) =>
        coverageReport(catalog, baseline, evidence, sha);
    assert.throws(() => report(undefined, revision), /missing or invalid/);
    assert.throws(() => report(null, revision), /missing or invalid/);
    assert.throws(
        () => report({ verified: 415 }, revision),
        /missing or invalid/,
    );
    const fake = {
        schemaVersion: 1,
        revision,
        verified: 415,
        fixtures: [],
        rejections: [],
    };
    assert.throws(() => report(fake), /revision/);
    assert.throws(
        () => report(fake, baseline.revision),
        /stale audit revision/,
    );
    assert.throws(() => report(fake, revision), /Invalid assembler evidence/);
    for (const args of [
        ["--revision", revision],
        ["--evidence", "docs/assembler-baseline.json"],
    ]) {
        const result = spawnSync(
            process.execPath,
            ["scripts/check-assembler-catalog.mjs", ...args],
            { encoding: "utf8" },
        );
        assert.equal(result.status, 1);
        assert.match(result.stderr, /--evidence FILE with --revision SHA/);
    }
});

// Keep the source-only #819 regeneration tests usable without a build.
// The built test suite can also replay the complete typed oracle.
if (import.meta.url.endsWith(".js")) {
    const { compare } = await import("../scripts/assembler-oracle/run.js");
    const { captured } =
        await import("./fixtures/assembler-oracle/captured.js");
    const revision = "b".repeat(40);
    const evidence = compare(revision, captured);
    const audited = (artifact: Catalog) =>
        coverageReport(readCatalog(), readBaseline(), artifact, revision);
    test("a replay credits a complete canonical form once, apart from the 400-ID gate", () => {
        const report = audited(evidence);
        assert.deepEqual(audited(JSON.parse(JSON.stringify(evidence))), report);
        const rows = reportRows(report);
        assert.equal(report.sourceSha, readBaseline().revision);
        const audit = report.independentVerification;
        assert.equal(audit.status, "validated");
        assert.equal(audit.revision, revision);
        assert.equal(audit.missing, 399);
        assert.equal(audit.thresholdMet, false);
        assert.equal(report.counts.verified, 1);
        assert.equal(rows.get("LEA")!.verified, true);
        assert.equal(rows.get("LEA")!.independentForms.length, 2);
        assert.equal(rows.get("Jcc")!.independentForms.length, 16);
        assert.ok(
            rows
                .get("Jcc")!
                .independentForms[0].passed.includes("all-16-conditions"),
        );
        assert.ok(
            rows
                .get("Jcc")!
                .independentForms[0].missing.includes(
                    "short-and-near-branches",
                ),
        );
        assert.ok(
            rows
                .get("ADD")!
                .independentForms[0].missing.includes("carry-and-overflow"),
        );
        assert.ok(
            rows
                .get("MOVSD")!
                .independentForms[0].missing.includes("rejected-operands"),
        );
        assert.equal(audit.observations.arm64.length, 12);
        assert.equal(audit.observations.macro.length, 1);
        assert.equal(audit.observations.unsupported.length, 3);
        for (const id of [
            "MOV",
            "Jcc",
            "ADD",
            "CALL",
            "FLD",
            "VADDPD",
            "ADDSD",
            "SUB",
        ])
            assert.equal(rows.get(id)!.verified, false, id);
        assert.equal(report.counts.rawObserved, 23);
        assert.equal(
            coverageReport(readCatalog(), readBaseline()).counts.verified,
            0,
        );
    });

    test("claims cannot substitute a method, rejection, obligation, object or fixture", () => {
        const changes: ((data: Catalog) => void)[] = [
            (d) => d.fixtures.pop(),
            (d) => d.fixtures.push(d.fixtures[0]),
            (d) => d.fixtures[2].forms.pop(),
            (d) => (d.fixtures[2].forms[10] = d.fixtures[2].forms[9]),
            (d) => (d.fixtures[2].forms[9].method = "emit"),
            (d) => d.fixtures[2].forms[9].checks.passed.pop(),
            (d) => (d.fixtures[2].forms[9].listing = "lea r15, [r9]"),
            (d) => (d.fixtures[2].objects = []),
            (d) => d.fixtures[2].objects[0].command.push("-bad"),
            (d) => (d.fixtures[2].objects[0].bytes = "00"),
            (d) =>
                (d.fixtures[2].objects[0].elf = d.fixtures[1].objects[0].elf),
            (d) => (d.fixtures[2].objects[0].inputSha256 = "forged"),
            (d) => (d.fixtures[0].forms[0].checks.missing = []),
            (d) => d.rejections.splice(4, 1),
            (d) => (d.rejections[4] = d.rejections[3]),
            (d) => (d.sources["src/backend/x64/encoder.ts"] = "stale"),
            (d) => (d.oracle.version = "0.0.0"),
            (d) => (d.fixtures.at(-1).forms[0].kind = "direct"),
            (d) => (d.verified = ["MOV"]),
        ];
        for (const change of changes) {
            const data = structuredClone(evidence);
            change(data);
            // Even a recomputed digest cannot replace typed or oracle evidence.
            const { sha256: _, ...payload } = data;
            data.sha256 = createHash("sha256")
                .update(JSON.stringify(payload))
                .digest("hex");
            assert.throws(
                () => audited(data),
                /Invalid assembler evidence/,
                String(change),
            );
        }
        const catalog = readCatalog();
        catalog.groups[0].tests.pop();
        assert.throws(
            () => coverageReport(catalog, readBaseline(), evidence, revision),
            /audited catalog/,
        );
    });
}
