import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run against the same data from source and dist/tests, without the compiler.
type Catalog = Record<string, any>;
interface Validator {
    readCatalog(): Catalog;
    validateCatalog(data: Catalog): string[];
    catalogEntries(data: Catalog): Catalog[];
    canonicalId(name: string): string | undefined;
}
const { readCatalog, validateCatalog, catalogEntries, canonicalId } =
    (await import(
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
