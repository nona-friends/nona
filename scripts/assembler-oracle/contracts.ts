import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Rejection } from "../../tests/fixtures/assembler-oracle/inventory.js";

interface Entry {
    id: string;
    forms: string[];
    cpu: string;
    os: string;
    flags: string;
    implicit: string[];
    tests: string[];
}
interface Method {
    kind: string;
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
    coverageReport(catalog: unknown, baseline: Baseline): unknown;
} = await import(
    pathToFileURL(resolve("scripts/check-assembler-catalog.mjs")).href
);
const baseline = checker.readBaseline();
const catalog = checker.readCatalog();
const entries = new Map(checker.catalogEntries(catalog).map((e) => [e.id, e]));
export const predicates = baseline.conditions;
export function validateInputs() {
    checker.coverageReport(catalog, baseline);
}
const encoders = baseline.exports["src/backend/x64/encoder.ts"]!;

export function observationKind(target: string, method: string | null) {
    if (!method) return "unsupported";
    if (target === "arm64") return "arm64";
    const kind = encoders[method]?.kind ?? baseline.methods[method]?.kind;
    assert.ok(
        kind === "direct" || kind === "standalone" || kind === "macro",
        "unexpected observation " + method,
    );
    return kind;
}

export function concreteForm(signature: string) {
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

function fitsSignedByte(value: number | bigint) {
    return value >= -128 && value <= 127;
}

// Match the overload before testing the production error. Invalid values
// such as "xmm16" and "bad" still occupy register and condition slots.
export function checkRejectionShape({ call, signature, target }: Rejection) {
    const [method, first, second, width = 64] = call;
    const message = `rejection operand shape for ${method} does not match ${signature}`;
    const [, ...operands] = signature.split(" ");
    // RSP is implicit in the encoder API. The optional load/store width
    // selects the memory form without adding an assembly operand.
    const args =
        method === "encodeSubRsp"
            ? ["rsp", first]
            : method === "load" || method === "store"
              ? [first, second]
              : call.slice(1);
    assert.equal(args.length, operands.length, message);
    for (const [i, op] of operands.entries()) {
        const type = op.split(":")[1]!;
        const arg = args[i];
        if (type === "address" || /^m\d+/.test(type)) {
            assert.ok(
                typeof arg === "object" &&
                    arg !== null &&
                    ("base" in arg || "rip" in arg),
                message,
            );
            if (method === "load" || method === "store")
                assert.equal(type, "m" + width, message);
        } else if (/^[iu]\d+$/.test(type)) {
            assert.ok(
                typeof arg === "number" || typeof arg === "bigint",
                message,
            );
            if (method === "add" || method === "encodeSubRsp")
                assert.equal(type, fitsSignedByte(arg) ? "i8" : "i32", message);
        } else if (type === "CL") assert.equal(arg, "cl", message);
        else assert.equal(typeof arg, "string", message);
    }
    if (method === "mov" && typeof second !== "string") {
        // ARM64 materializes a full register. x64 shortens the wrapped value.
        let form = "MOV w:r64 r:i64";
        if (target === "x64") {
            const n = BigInt.asIntN(64, BigInt(second));
            if (n >= 0n && n <= 0xffffffffn) form = "MOV w:r32 r:i32";
            else if (n >= -0x80000000n && n < 0n) form = "MOV w:r64 r:i32";
        }
        assert.equal(signature, form, message);
    }
}

const registers: Record<string, RegExp> = {
    r64: /^r(?:[abcd]x|[sb]p|[sd]i|[89]|1[0-5])$/i,
    r32: /^(?:e(?:[abcd]x|[sb]p|[sd]i)|r(?:[89]|1[0-5])d)$/i,
    r16: /^(?:[abcd]x|[sb]p|[sd]i|r(?:[89]|1[0-5])w)$/i,
    r8: /^(?:[abcd]l|[sb]pl|[sd]il|r(?:[89]|1[0-5])b)$/i,
    xmm: /^xmm(?:\d|1[0-5])$/i,
    ymm: /^ymm(?:\d|1[0-5])$/i,
    CL: /^cl$/i,
};
const widths: Record<string, number> = {
    byte: 8,
    word: 16,
    dword: 32,
    qword: 64,
    xmmword: 128,
    ymmword: 256,
};
const sizePrefix =
    /\b(byte|word|dword|qword|xmmword|ymmword)\s+(?:ptr\s+)?(?=\[)/i;

// The checked-in Intel examples use a few synonyms, decimal immediates
// and explicit memory sizes. Keep operand order and predicate identity.
function normalize(text: string): string {
    const [mnemonic, ...rest] = text.trim().split(/\s+/);
    let name = mnemonic!.toLowerCase();
    const id = checker.canonicalId(name);
    if (id === "Jcc" || id === "SETcc" || id === "CMOVcc") {
        const prefix = id.slice(0, -2).toLowerCase();
        const index = catalog.conditions.findIndex((group) =>
            group.split("/").includes(name.slice(prefix.length).toUpperCase()),
        );
        assert.ok(index >= 0, "unknown predicate " + name);
        name = prefix + baseline.conditions[index];
    } else if (name === "sal") name = "shl";
    return (
        name +
        " " +
        rest
            .join(" ")
            .replace(/\s*([,\[\]+*-])\s*/g, "$1")
            .replace(/\b\w+\b/g, (token) =>
                Object.values(registers).some((pattern) =>
                    pattern.test(token),
                ) || /^rip$/i.test(token)
                    ? token.toLowerCase()
                    : token,
            )
            .replace(/\b0x[0-9a-f]+\b/gi, (n) => String(BigInt(n)))
    );
}

export function checkIntel(
    signature: string,
    asm: string,
    listing?: string,
): void {
    asm = asm.trim().replace(/[ \t]+/g, " ");
    assert.ok(!/[\n\r;]/.test(asm), "expected one Intel instruction");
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
    const immediate = /,\s*(-?(?:0x[0-9a-f]+|\d+))$/i.exec(asm)?.[1];
    assert.equal(
        immediate !== undefined,
        /:[iu]\d+$/.test(signature),
        "assembly immediate operand",
    );
    if (id === "MOV")
        assert.equal(
            /^movabs /i.test(asm),
            signature.endsWith(":i64"),
            "MOV immediate width",
        );
    if (immediate && (id === "ADD" || id === "SUB")) {
        const value =
            Number(immediate.replace(/^-/, "")) *
            (immediate.startsWith("-") ? -1 : 1);
        assert.equal(
            signature.endsWith(":i8"),
            fitsSignedByte(value),
            "shortened immediate width",
        );
    }
    const size = sizePrefix.exec(asm)?.[1]?.toLowerCase();
    const operands = signature
        .split(" ")
        .slice(1)
        .filter((op) => op !== "r:cc");
    const actual = asm.slice(asm.indexOf(" ") + 1).split(/\s*,\s*/);
    assert.equal(actual.length, operands.length, "assembly operand count");
    for (const [i, op] of operands.entries()) {
        const type = op.split(":")[1]!;
        const token = actual[i]!;
        if (/^m\d+/.test(type) || type === "address") {
            assert.ok(token.includes("["), "assembly memory position");
            if (type !== "address") {
                assert.ok(size, "missing assembly memory width");
                assert.equal(
                    type.replace(/a$/, ""),
                    "m" + widths[size],
                    "assembly memory width",
                );
            }
        } else if (Object.hasOwn(registers, type)) {
            assert.match(
                token,
                registers[type]!,
                "assembly register width or class",
            );
        }
    }
    if (listing) {
        const printedSize = sizePrefix.exec(listing)?.[1]?.toLowerCase();
        // A register or the opcode can imply the memory width. MOVZX
        // and memory-immediate operations still need the explicit width.
        if (
            printedSize ||
            (size && (immediate || id === "MOVZX" || id === "MOVSX"))
        )
            assert.equal(printedSize, size, "listing memory width");
        assert.equal(
            normalize(asm.replace(sizePrefix, "")),
            normalize(listing.replace(sizePrefix, "")),
            "assembly operands",
        );
    }
}
