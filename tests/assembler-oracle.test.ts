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
    runOffline,
} from "../scripts/assembler-oracle/run.js";
import { assemble } from "../scripts/assembler-oracle/adapters.js";
import { checkSignature } from "../scripts/assembler-oracle/contracts.js";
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
