import assert from "node:assert/strict";
import { test } from "node:test";
import {
    Assembler,
    setAssemblyListing,
    setCallCounter,
} from "../src/backend/x64/assembler.js";
import type { Arm64Assembler } from "../src/backend/arm64/assembler.js";
import {
    checkFragment,
    checkRejection,
    compare,
    replayEvidence,
    runOffline,
} from "../scripts/assembler-oracle/run.js";
import { assemble } from "../scripts/assembler-oracle/adapters.js";
import {
    checkIntel,
    checkSignature,
} from "../scripts/assembler-oracle/contracts.js";
import { checkFloor } from "../scripts/assembler-oracle/audit.js";
import {
    inputs,
    job,
    compareObject,
    type Invoke,
} from "../scripts/assembler-oracle/llvm.js";
import { captured } from "./fixtures/assembler-oracle/captured.js";
import {
    fragments,
    rejections,
    type Instruction,
} from "./fixtures/assembler-oracle/inventory.js";

// Compile-time restrictions only. tsc rejects unused @ts-expect-error
// directives if the production signatures stop enforcing these classes.
function typeRestrictions(x: Assembler, arm: Arm64Assembler) {
    // @ts-expect-error a vector register is not an integer destination
    x.mov("xmm2", "r9");
    // @ts-expect-error SSE sources must be XMM or memory
    x.addsd("xmm1", "rax");
    // @ts-expect-error a predicate cannot be a general register
    x.jcc("rdi", "done");
    // @ts-expect-error an integer load cannot use an XMM base
    arm.load("r15", { base: "xmm1" });
    // @ts-expect-error no scaled index in the current typed memory literal
    x.load("rax", { base: "r8", index: "r9", scale: 4 });
}

for (const f of fragments)
    test("offline assembler: " + f.name, () => checkFragment(f));
for (const r of rejections)
    test("reject " + r.target + " " + JSON.stringify(r.call), () =>
        checkRejection(r),
    );

function fixture(name: string) {
    return structuredClone(fragments.find((f) => f.name === name)!);
}
function first(name: string) {
    const f = fixture(name);
    return { f, step: f.steps.find((s): s is Instruction => "call" in s)! };
}

test("offline report is deterministic and separates unavailable typed APIs", () => {
    const report = runOffline();
    assert.deepEqual(runOffline(), report);
    assert.deepEqual(
        report.fragments.map((f) => [f.name, f.calls]),
        [
            ["integer", 10],
            ["move-immediates", 5],
            ["addressing", 11],
            ["rip-imm8", 2],
            ["sse", 1],
            ["sse2", 6],
            ["predicates", 17],
            ["counted-call", 1],
            ["a64-integer", 5],
            ["a64-fp", 2],
            ["a64-predicates", 2],
            ["a64-relocations", 3],
        ],
    );
    assert.equal(report.standalone, 3);
    assert.equal(report.runtimeRejections, 14);
    assert.deepEqual(
        report.unsupported.map((item) => item.signature),
        [
            "MOV w:r64 r:m64",
            "VADDPD w:ymm r:ymm r:ymm",
            "VPADDD w:ymm r:ymm r:ymm",
        ],
    );
    assert.deepEqual(
        fixture("predicates").steps.flatMap((s) =>
            "call" in s && s.call[0] === "jcc" ? [s.call[1]] : [],
        ),
        "o no b ae e ne be a s ns p np l ge le g".split(" "),
    );
});

test("assembler mutations: wrong opcode, register, input operand or stale listing", () => {
    const opcode = first("integer");
    opcode.step.bytes = "4d01ce";
    assert.throws(() => checkFragment(opcode.f), /encoded bytes/);
    const register = first("sse2");
    register.step.call = ["movsd", "xmm2", "xmm15"];
    assert.throws(() => checkFragment(register.f), /encoded bytes/);
    const operand = first("addressing");
    operand.step.asm = "mov r10, qword ptr [rsp]";
    assert.throws(() => checkFragment(operand.f), /assembly operands/);
    const stale = first("counted-call");
    stale.step.listing = "jne $+7 ; call child";
    assert.throws(() => checkFragment(stale.f), /listing entries/);
    const listing = first("sse2");
    listing.step.offset = 1;
    assert.throws(() => checkFragment(listing.f), /offset/);
});

test("assembler mutations: bad fixup, branch displacement or A64 page", () => {
    const rip = fixture("rip-imm8");
    rip.fixups[0]!.addend++;
    assert.throws(() => checkFragment(rip), /fixups/);
    const branch = first("predicates");
    branch.step.linked = "0f805b000000";
    assert.throws(() => checkFragment(branch.f), /relocated bytes/);
    const arm = fixture("a64-relocations");
    arm.fixups[1]!.offset += 4;
    assert.throws(() => checkFragment(arm), /fixups/);
    const page = fixture("a64-relocations");
    page.external!.cell! += 4096;
    assert.throws(() => checkFragment(page), /relocated bytes/);
});

test("assembler mutations: illegal form, wrong feature or spurious rejection", () => {
    const wrong = first("integer");
    wrong.step.signature = "MOV w:r64 r:m64";
    assert.throws(() => checkFragment(wrong.f), /does not encode/);
    wrong.step.signature = "MOV w:r64 r:i32";
    assert.throws(() => checkFragment(wrong.f), /immediate operand/);
    const feature = fixture("sse2");
    feature.features = ["SSE", "XMM-state"];
    assert.throws(() => checkFragment(feature), /feature requirements/);
    assert.throws(
        () =>
            checkSignature(
                "VPADDD w:ymm r:ymm r:ymm",
                "unsupported",
                undefined,
                ["AVX+AVX2", "XMM-state"],
            ),
        /feature requirements/,
    );
    assert.throws(
        () =>
            checkRejection({
                target: "x64",
                call: ["shl", "rcx", 63],
                signature: "SHL rw:r64 r:u8",
                error: "Invalid shift count",
            }),
        /Missing expected exception/,
    );
});

for (const [method, from, signature] of [
    ["add", "ADD rw:r64 r:i32", "ADD rw:r64 r:r64"],
    ["add", "ADD rw:r64 r:i32", "ADD rw:r64 r:i8"],
    ["addsd", "ADDSD rw:xmm r:xmm", "ADDSD rw:xmm r:m64"],
    ["movsd", "MOVSD rw:xmm r:xmm", "MOVSD w:xmm r:m64"],
    ["mov", "MOV w:r64 r:i64", "MOV w:r64 r:r64"],
    ["load", "MOV w:r64 r:m64", "MOVZX w:r32 r:m8"],
    ["shl", "SHL rw:r64 r:u8", "SHL rw:r64 r:CL"],
    ["encodeSubRsp", "SUB rw:r64 r:i32", "SUB rw:r64 r:i8"],
] as const) {
    test(`a rejected ${method} call cannot cover ${signature}`, () => {
        const original = rejections.find(
            (r) => r.call[0] === method && r.signature === from,
        );
        assert.ok(original);
        assert.throws(
            () => checkRejection({ ...original, signature }),
            /rejection operand shape/,
        );
    });
}

test("a rejected x64 MOV still selects its immediate width", () => {
    for (const [value, signature] of [
        [0xffffffff, "MOV w:r32 r:i32"],
        [-1, "MOV w:r64 r:i32"],
        [0x100000000n, "MOV w:r64 r:i64"],
    ] as const) {
        const reject = (form: string) =>
            checkRejection({
                target: "x64",
                // @ts-expect-error r16 is outside the legacy register file.
                call: ["mov", "r16", value],
                signature: form,
                error: "Invalid register",
            });
        reject(signature);
        const wrong = value === -1 ? "MOV w:r32 r:i32" : "MOV w:r64 r:i32";
        assert.throws(() => reject(wrong), /rejection operand shape/);
    }
});

test("listing and counter settings survive successful and throwing adapters", () => {
    const listing = setAssemblyListing(true);
    const counter = setCallCounter(() => "outer");
    try {
        checkFragment(fixture("counted-call"));
        assert.throws(
            () => assemble("x64", false, (a) => a.shl("rax", 64)),
            /Invalid shift/,
        );
        const a = new Assembler();
        a.call("child");
        const result = a.finish();
        assert.deepEqual(result.listing, [{ offset: 0, text: "call child" }]);
        assert.equal(result.fixups[0]!.target, "outer");
    } finally {
        setCallCounter(counter);
        setAssemblyListing(listing);
    }
});

const revision = "c".repeat(40);
function object(name: string, resolved = false) {
    const f = fixture(name);
    const { command, input } = job(f, resolved);
    const file = captured(command, input).stdout;
    const sections = Number(file.readBigUInt64LE(40));
    function section(type: number) {
        for (let off = sections; off < file.length; off += 64)
            if (file.readUInt32LE(off + 4) === type)
                return Number(file.readBigUInt64LE(off + 24));
        assert.fail("missing ELF section");
    }
    return { f, file, section, check: () => compareObject(f, resolved, file) };
}

test("pinned LLVM captures cover every job and replay without executing the tool", () => {
    const evidence = compare(revision, captured);
    const roundtrip = JSON.parse(JSON.stringify(evidence));
    assert.deepEqual(roundtrip, compare(revision, captured));
    assert.equal(replayEvidence(roundtrip, revision), evidence.sha256);
    assert.equal(evidence.oracle.version, "18.1.8");
    assert.equal(evidence.fixtures.flatMap((f) => f.objects).length, 21);
    assert.equal(evidence.rejections.length, rejections.length);
    assert.deepEqual(object("rip-imm8").check().relocations, [
        { offset: 2, kind: "R_X86_64_PC32", target: "cell", addend: 4 },
        { offset: 9, kind: "R_X86_64_PC32", target: "cell", addend: -37 },
    ]);
    assert.equal(object("predicates").check().relocations.length, 17);
    assert.deepEqual(object("predicates", true).check().relocations, []);
    assert.equal(
        object("counted-call").check().relocations[1]!.kind,
        "R_X86_64_PLT32",
    );
    assert.deepEqual(object("a64-relocations", true).check().relocations, [
        {
            offset: 4,
            kind: "R_AARCH64_ADR_PREL_PG_HI21",
            target: "cell",
            addend: 7,
        },
        {
            offset: 8,
            kind: "R_AARCH64_ADD_ABS_LO12_NC",
            target: "cell",
            addend: 7,
        },
    ]);
    assert.throws(() => compare("HEAD", captured), /commit SHA/);
    assert.throws(() => replayEvidence(evidence, "d".repeat(40)), /stale/);
});

test("the coverage floor rejects deletions and equal-size substitutions", () => {
    checkFloor(inputs());
    assert.throws(() => checkFloor(inputs().slice(1)), /floor fixtures/);
    const duplicate = inputs();
    duplicate[1] = duplicate[0]!;
    assert.throws(() => checkFloor(duplicate), /duplicate fixture/);
    const reduced = structuredClone(inputs());
    reduced[0]!.steps.pop();
    assert.throws(() => checkFloor(reduced), /floor forms/);
    const swapped = structuredClone(inputs());
    const pred = swapped.find((f) => f.name === "predicates")!;
    const step = pred.steps[1] as Instruction;
    step.asm = "jno ahead";
    assert.throws(() => checkFloor(swapped), /floor inputs/);
    assert.throws(
        () => checkFloor(inputs(), rejections.slice(1)),
        /floor rejection/,
    );
    const bad = structuredClone(rejections);
    bad[1] = bad[0]!;
    assert.throws(() => checkFloor(inputs(), bad), /floor rejection/);
});

test("LLVM absence, diagnostics, unpinned versions and malformed responses fail closed", () => {
    const fail =
        (replace: Partial<ReturnType<Invoke>>, version = true) =>
        () =>
            compare(revision, (args, input) => {
                const r = captured(args, input);
                return (args[1] === "--version") === version
                    ? { ...r, ...replace }
                    : r;
            });
    assert.throws(fail({ error: Error("ENOENT") }), /ENOENT/);
    assert.throws(fail({ status: null }), /failed/);
    assert.throws(fail({ status: 1 }, false), /failed/);
    assert.throws(fail({ stderr: Buffer.from("warning") }, false), /warning/);
    assert.throws(fail({ stdout: Buffer.alloc(0) }, false), /empty LLVM/);
    assert.throws(
        fail({ stdout: Buffer.from("unexpected output") }, false),
        /ELF64/,
    );
    const banner = captured(["llvm-mc", "--version"], "").stdout.toString();
    for (const output of [
        banner.replace("18.1.8", "18.1.80"),
        banner + banner,
        "unknown",
    ])
        assert.throws(fail({ stdout: Buffer.from(output) }), /expected LLVM/);
    assert.throws(
        fail({ stdout: Buffer.from(banner.replace("aarch64 ", "wrong ")) }),
        /target/,
    );
    const { file, f } = object("integer");
    assert.throws(
        () => compareObject(f, false, file.subarray(0, 100)),
        /extent/,
    );
    file.writeUInt16LE(183, 18);
    assert.throws(() => compareObject(f, false, file), /machine/);
    const overlapping = object("rip-imm8");
    const table = Number(overlapping.file.readBigUInt64LE(40));
    overlapping.file.writeBigUInt64LE(64n, table + 64 + 24);
    assert.throws(overlapping.check, /overlapping ELF/);
    const absent = object("sse");
    (absent.f.steps[0] as Instruction).bytes = "";
    assert.throws(absent.check, /missing expected bytes/);
});

test("LLVM relocation kind, offset, target and signed addend are all significant", () => {
    for (const name of [
        "rip-imm8",
        "predicates",
        "a64-relocations",
        "a64-predicates",
    ]) {
        for (const field of [0, 8, 12, 16]) {
            const { file, section, check } = object(name);
            const offset = section(4) + field;
            file[offset] = file[offset]! ^ 1;
            assert.throws(check, /relocation|symbol/);
        }
        const { file, check } = object(name);
        const symbol = name === "rip-imm8" ? "cell" : "ahead";
        const pos = file.indexOf(symbol);
        assert.ok(pos > 0);
        file[pos] = 88;
        assert.throws(check, /relocations/);
    }
    for (const [name, at] of [
        ["predicates", 2],
        ["a64-relocations", 0],
        ["a64-predicates", 16],
    ] as const) {
        const { file, section, check } = object(name, true);
        const pos = section(1) + at;
        file[pos] = file[pos]! ^ 1;
        assert.throws(check, /LLVM bytes/);
    }
});

test("the MOV direction alternate is scoped to its exact fixture and operands", () => {
    const { f, file, section, check } = object("integer");
    const start = section(1);
    file.write("4d8bf1", start, "hex");
    check();
    f.name = "different";
    assert.throws(check, /LLVM bytes/);
    f.name = "integer";
    file.write("4d8bce", start, "hex"); // reversed registers
    assert.throws(check, /LLVM bytes/);
    file.write("4d89ce4d03ce", start, "hex"); // equivalent ADD not approved
    assert.throws(check, /LLVM bytes/);
});

test("normalization preserves operand order, widths, predicates and vector classes", () => {
    checkIntel("SHL rw:r64 r:u8", "sal r15, 63", "shl r15, 0x3f");
    checkIntel("Jcc r:cc r:rel32", "jnc ahead", "jae ahead");
    checkIntel(
        "MOVZX w:r32 r:m8",
        "MOVZX R8D, BYTE PTR [RBP]",
        "movzx r8d, byte [rbp]",
    );
    assert.throws(
        () =>
            checkIntel(
                "MOVZX w:r32 r:m8",
                "movzx r8d, byte ptr [rbp]",
                "movzx r8d, [rbp]",
            ),
        /listing memory width/,
    );
    assert.throws(
        () => checkIntel("Jcc r:cc r:rel32", "je ahead", "jne ahead"),
        /operands/,
    );
    assert.throws(
        () => checkIntel("MOV w:r64 r:r64", "mov r9, r8", "mov r8, r9"),
        /operands/,
    );
    assert.throws(
        () => checkIntel("MOV w:r32 r:i32", "mov r9, 1"),
        /register width/,
    );
    assert.throws(
        () =>
            checkIntel(
                "MOVZX w:r32 r:m8",
                "movzx r8d, byte ptr [rbp]",
                "movzx r8d, word [rbp]",
            ),
        /listing memory width/,
    );
    assert.throws(
        () =>
            checkIntel("VPADDD w:ymm r:ymm r:ymm", "vpaddd ymm9, xmm10, ymm11"),
        /register width/,
    );
});
