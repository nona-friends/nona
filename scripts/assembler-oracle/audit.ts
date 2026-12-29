import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { rejections } from "../../tests/fixtures/assembler-oracle/inventory.js";
import {
    concreteForm,
    observationKind,
    predicates,
    validateInputs,
} from "./contracts.js";
import {
    checkTool,
    compareObject,
    execute,
    inputs,
    job,
    type Invoke,
} from "./llvm.js";

const floorPath = "tests/fixtures/assembler-oracle/floor.json";
const floorHash =
    "03d1ae19c1c9bc38a761ea6047505b8a0bc7199360f041e14ab4a69da5dc0ec8";

function fingerprint(data: unknown) {
    return createHash("sha256")
        .update(
            JSON.stringify(data, (_, value) =>
                typeof value === "bigint" ? { $bigint: String(value) } : value,
            ),
        )
        .digest("hex");
}

// Bind the artifact to the reviewed inputs and the exact JS used by the
// comparison. Never take filenames or commands from a submitted artifact.
function sources() {
    const paths = [
        "src/backend/x64/assembler.ts",
        "src/backend/x64/encoder.ts",
        "src/backend/x64/listing.ts",
        "src/backend/arm64/assembler.ts",
        "src/backend/arm64/relocations.ts",
        "src/backend/machine/model.ts",
        "tests/fixtures/assembler-oracle/inventory.ts",
        "scripts/assembler-oracle/adapters.ts",
        "scripts/assembler-oracle/contracts.ts",
        "scripts/assembler-oracle/run.ts",
        "scripts/assembler-oracle/llvm.ts",
        "scripts/assembler-oracle/elf.ts",
        "scripts/assembler-oracle/audit.ts",
        "scripts/assembler-baseline.mjs",
        "scripts/assembler-forms.mjs",
        "scripts/check-assembler-catalog.mjs",
        "scripts/assembler-coverage.mjs",
        "docs/assembler-baseline.json",
        "docs/assembler-catalog.json",
        floorPath,
    ];
    return Object.fromEntries(
        paths
            .flatMap((path) =>
                path.endsWith(".ts")
                    ? [path, "dist/" + path.slice(0, -3) + ".js"]
                    : [path],
            )
            .map((path) => [
                path,
                createHash("sha256")
                    .update(readFileSync(path, "utf8").replaceAll("\r\n", "\n"))
                    .digest("hex"),
            ]),
    );
}

type Input = ReturnType<typeof inputs>[number];

export function checkFloor(fixtures: Input[], negative = rejections) {
    const floor = JSON.parse(readFileSync(floorPath, "utf8"));
    assert.equal(
        fingerprint(floor),
        floorHash,
        "changed reviewed coverage floor",
    );
    const names = new Set<string>();
    for (const f of fixtures) {
        assert.ok(!names.has(f.name), "duplicate fixture " + f.name);
        names.add(f.name);
        const forms = f.steps.flatMap((s) =>
            "asm" in s
                ? [
                      s.offset +
                          " " +
                          ("call" in s ? s.call[0] : "unsupported") +
                          " " +
                          [s.signature].flat().join("; "),
                  ]
                : [],
        );
        assert.deepEqual(
            forms,
            floor.fixtures[f.name]?.forms,
            f.name + " coverage floor forms",
        );
        assert.equal(
            fingerprint(f),
            floor.fixtures[f.name].sha256,
            f.name + " coverage floor inputs",
        );
    }
    assert.deepEqual(
        names,
        new Set(Object.keys(floor.fixtures)),
        "coverage floor fixtures",
    );
    const rejected = negative.map((r) => [
        [r.target, r.call[0], r.signature].join(" "),
        fingerprint(r),
    ]);
    assert.equal(
        rejected.length,
        Object.keys(floor.rejections).length,
        "coverage floor rejection count",
    );
    assert.deepEqual(
        Object.fromEntries(rejected),
        floor.rejections,
        "coverage floor rejections",
    );
}

// A byte match alone does not test carry, masked shifts, lane effects, etc.
// The initial effect check is deliberately narrow. Decode the REX.W 8D /r
// disp32 examples: the address uses R9, writes R14, does not load memory
// and preserves RFLAGS. None of the scalar subgroup tests applies to LEA.
function leaEffects(signature: string, bytes: string) {
    const { entry, form } = concreteForm(signature);
    const code = Buffer.from(bytes, "hex");
    assert.equal(form, "w:r64 r:address");
    assert.deepEqual(entry.implicit, []);
    assert.equal(entry.flags, "Preserve RFLAGS.");
    assert.deepEqual([entry.cpu, entry.os], ["x64", "long-mode"]);
    assert.equal(code.length, 7);
    const rex = code[0]!,
        modrm = code[2]!;
    assert.equal(rex & 0xfa, 0x48, "REX.W without index");
    assert.equal(code[1], 0x8d, "LEA has no memory or flags effect");
    assert.equal(modrm >> 6, 2, "base + disp32");
    assert.equal(((rex & 4) << 1) | ((modrm >> 3) & 7), 14, "writes R14");
    assert.equal(((rex & 1) << 3) | (modrm & 7), 9, "reads R9");
    assert.ok([-2147483648, 2147483647].includes(code.readInt32LE(3)));
    return [
        "zero-extension",
        "carry-and-overflow",
        "masked-counts",
        "all-16-conditions",
        "short-and-near-branches",
        "REX-byte-registers",
    ];
}

function obligations(
    signature: string,
    method: string,
    bytes: string,
    listed: boolean,
    conditions: Set<string>,
) {
    const { entry } = concreteForm(signature);
    const passed = ["legal-operands", "feature-gates", "independent-bytes"];
    if (listed) passed.push("listing");
    if (
        entry.id === "Jcc" &&
        method === "jcc" &&
        predicates.every((cc) => conditions.has(cc))
    )
        passed.push("all-16-conditions");
    if (
        rejections.some(
            (r) =>
                r.target === (listed ? "x64" : "encoder") &&
                r.call[0] === method &&
                r.signature === signature,
        )
    )
        passed.push("rejected-operands");
    let inapplicable: string[] = [];
    if (method === "lea" && entry.id === "LEA") {
        inapplicable = leaEffects(signature, bytes);
        passed.push("register-and-flag-effects");
    }
    const missing = entry.tests.filter(
        (t) => !passed.includes(t) && !inapplicable.includes(t),
    );
    return { passed, inapplicable, missing };
}

export function audit(revision: string, run: Invoke) {
    assert.match(
        revision,
        /^(?!0{40}$)[0-9a-f]{40}$/,
        "expected full audited commit SHA",
    );
    validateInputs();
    const inventory = inputs();
    const oracle = checkTool(run);
    const fixtures = inventory.map((f) => {
        const modes = f.steps.some((s) => "label" in s)
            ? [false, true]
            : [false];
        const objects = modes.map((resolved) => {
            const { command, input } = job(f, resolved);
            const file = execute(run, command, input);
            const result = compareObject(f, resolved, file);
            return {
                resolved,
                command,
                input,
                inputSha256: createHash("sha256").update(input).digest("hex"),
                elf: file.toString("base64"),
                ...result,
            };
        });
        const conditions = new Set<string>();
        if (f.target === "x64")
            for (const s of f.steps)
                if ("call" in s && s.call[0] === "jcc")
                    conditions.add(s.call[1]);
        const forms = f.steps.flatMap((s) => {
            if (!("asm" in s)) return [];
            const { signature, offset, asm, bytes } = s;
            const method = "call" in s ? s.call[0] : null;
            const kind = observationKind(f.target, method);
            const listing = "listing" in s ? (s.listing ?? null) : null;
            const oracleBytes = objects[0]!.bytes.slice(
                offset * 2,
                offset * 2 + bytes.length,
            );
            const checks =
                method &&
                typeof signature === "string" &&
                (kind === "direct" || kind === "standalone")
                    ? obligations(
                          signature,
                          method,
                          oracleBytes,
                          kind === "direct",
                          conditions,
                      )
                    : null;
            return [
                {
                    offset,
                    kind,
                    signature,
                    method,
                    asm,
                    bytes,
                    oracleBytes,
                    listing,
                    linked: s.linked ?? null,
                    outcome: "matched",
                    checks,
                    ...("reason" in s ? { reason: s.reason } : {}),
                },
            ];
        });
        return {
            name: f.name,
            target: f.target,
            features: f.features,
            sha256: fingerprint(f),
            objects,
            forms,
        };
    });
    const rejected = rejections.map((r) => ({
        target: r.target,
        method: r.call[0],
        signature: r.signature,
        sha256: fingerprint(r),
        error: r.error,
        outcome: "rejected",
    }));
    const result = {
        schemaVersion: 1,
        revision,
        sources: sources(),
        oracle,
        fixtures,
        rejections: rejected,
    };
    return { ...result, sha256: fingerprint(result) };
}

export type Evidence = ReturnType<typeof audit>;
