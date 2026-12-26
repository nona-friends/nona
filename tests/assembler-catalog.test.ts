import { test } from "node:test";
import assert from "node:assert/strict";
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
}
const {
    readCatalog,
    validateCatalog,
    catalogEntries,
    canonicalId,
    readBaseline,
    validateBaseline,
} = (await import(
    pathToFileURL(resolve("scripts/check-assembler-catalog.mjs")).href
)) as Validator;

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
        const source = readFileSync(
            "src/backend/" + arch + "/assembler.ts",
            "utf8",
        );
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
    const { machineMath: math } = readBaseline();
    const methods = Object.values(math.methods) as Catalog[];
    assert.equal(methods.length, 7);
    const sites = Object.assign({}, ...methods.map((m) => m.emit));
    const lines = readFileSync("src/backend/x64/x87-math.ts", "utf8").split(
        "\n",
    );
    assert.deepEqual(
        Object.keys(sites).map(Number),
        lines.flatMap((s, i) => (s.includes("a.emit(") ? [i + 1] : [])),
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
