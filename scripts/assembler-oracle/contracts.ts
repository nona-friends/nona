import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

interface Entry {
    id: string;
    forms: string[];
    cpu: string;
    os: string;
}
interface Method {
    forms?: Record<string, string[]>;
    sequence?: string[];
}
interface Baseline {
    methods: Record<string, Method>;
    exports: Record<string, Record<string, Method>>;
    arm64: { overrides: Record<string, unknown> };
    conditions: string[];
}

// Use the same catalog, alias table and form matcher as #819. The .mjs
// checker lives in the source tree even when this runner is built under dist.
const checker: {
    readCatalog(): { conditions: string[] };
    readBaseline(): Baseline;
    catalogEntries(catalog: unknown): Entry[];
    canonicalId(name: string): string | undefined;
    admits(pattern: string, form: string): boolean;
} = await import(
    pathToFileURL(resolve("scripts/check-assembler-catalog.mjs")).href
);
const baseline = checker.readBaseline();
const catalog = checker.readCatalog();
const entries = new Map(checker.catalogEntries(catalog).map((e) => [e.id, e]));
const encoders = baseline.exports["src/backend/x64/encoder.ts"]!;

function concreteForm(signature: string) {
    const [id, ...operands] = signature.split(" ");
    const form = operands.join(" ");
    const entry = entries.get(id!);
    assert.ok(
        entry && checker.canonicalId(id!) === id,
        "unknown canonical ID " + id,
    );
    assert.ok(
        !form.includes("/") &&
            entry.forms.some((pattern) => checker.admits(pattern, form)),
        "invalid concrete form " + signature,
    );
    return { entry, form };
}

export function checkSignature(
    signature: string | string[],
    target: "x64" | "arm64" | "encoder" | "unsupported",
    method: string | undefined,
    features: [string, string] | null,
): void {
    const methods = target === "encoder" ? encoders : baseline.methods;
    const row = method === undefined ? undefined : methods[method];
    if (target !== "unsupported")
        assert.ok(row, "unknown #819 method " + method);
    if (target === "arm64")
        assert.ok(
            Object.hasOwn(baseline.arm64.overrides, method!),
            "missing ARM64 override",
        );
    const macro = Array.isArray(signature);
    if (macro)
        assert.deepEqual(signature, row?.sequence, "wrong macro sequence");
    for (const part of macro ? signature : [signature]) {
        const { entry, form } = concreteForm(part);
        if (row && !macro)
            assert.ok(
                row.forms?.[entry.id]?.includes(form),
                method + " does not encode " + part,
            );
        if (features === null) continue; // Invalid operands have no legal encoding.
        const required =
            target !== "arm64"
                ? [entry.cpu, entry.os]
                : method === "addsd" || method === "movsd"
                  ? ["A64+FP", "FP-state"]
                  : ["A64", "EL0"];
        assert.deepEqual(
            features,
            required,
            "feature requirements for " + part,
        );
    }
}

// The checked-in Intel examples use a few synonyms, decimal immediates
// and explicit memory sizes. Keep operand order and predicate identity.
function normalize(text: string): string {
    const [mnemonic, ...rest] = text.split(" ");
    let name = mnemonic!;
    if (checker.canonicalId(name) === "Jcc") {
        const index = catalog.conditions.findIndex((group) =>
            group.split("/").includes(name.slice(1).toUpperCase()),
        );
        assert.ok(index >= 0, "unknown predicate " + name);
        name = "j" + baseline.conditions[index];
    } else if (name === "sal") name = "shl";
    return (
        name +
        " " +
        rest.join("").replace(/0x[0-9a-f]+/g, (n) => String(BigInt(n)))
    );
}

export function checkIntel(
    signature: string,
    asm: string,
    listing?: string,
): void {
    const [id] = signature.split(" ");
    assert.equal(
        checker.canonicalId(asm.split(" ")[0]!),
        id,
        "assembly mnemonic",
    );
    // One method can have multiple #819 forms. Check which alternative
    // the independent Intel input actually names.
    assert.equal(
        asm.includes("["),
        /:(m\d+|address)\b/.test(signature),
        "assembly memory operand",
    );
    const immediate = /,\s*(-?(?:0x[0-9a-f]+|\d+))$/.exec(asm)?.[1];
    assert.equal(
        immediate !== undefined,
        /:[iu]\d+$/.test(signature),
        "assembly immediate operand",
    );
    if (id === "MOV")
        assert.equal(
            asm.startsWith("movabs "),
            signature.endsWith(":i64"),
            "MOV immediate width",
        );
    if (immediate && (id === "ADD" || id === "SUB")) {
        const value = Number(immediate);
        assert.equal(
            signature.endsWith(":i8"),
            value >= -128 && value <= 127,
            "shortened immediate width",
        );
    }
    const size = /\b(byte|word|dword|qword|xmmword) ptr /.exec(asm)?.[1];
    if (size) {
        const widths: Record<string, number> = {
            byte: 8,
            word: 16,
            dword: 32,
            qword: 64,
            xmmword: 128,
        };
        assert.ok(
            signature.split(" ").some((op) => op.endsWith(":m" + widths[size])),
            "assembly memory width",
        );
    }
    if (listing) {
        const source = asm.replace(
            /\b(?:byte|word|dword|qword|xmmword) ptr /,
            "",
        );
        const printed = listing.replace(
            /\b(?:byte|word|dword|qword|xmmword) (?=\[)/,
            "",
        );
        assert.equal(
            normalize(source),
            normalize(printed),
            "assembly operands",
        );
    }
}
