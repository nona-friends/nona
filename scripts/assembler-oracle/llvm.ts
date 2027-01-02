import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    fragments,
    standalone,
    unsupported,
    type Fragment,
    type Instruction,
    type Standalone,
    type Unsupported,
} from "../../tests/fixtures/assembler-oracle/inventory.js";
import { inspectObject, type Relocation } from "./elf.js";

export const version = "18.1.8";
export const tool = "llvm-mc";
export type Invoke = (
    command: string[],
    input: string,
) => {
    status: number | null;
    stdout: Buffer;
    stderr: Buffer;
    error?: Error;
};
export const invoke: Invoke = ([exe, ...args], input) =>
    spawnSync(exe!, args, { input, timeout: 15000, windowsHide: true });

export function execute(run: Invoke, command: string[], input = "") {
    const result = run(command, input);
    if (result.error) throw result.error;
    assert.ok(
        result.status === 0 &&
            Buffer.isBuffer(result.stderr) &&
            result.stderr.length === 0,
        command.join(" ") + " failed: " + result.stderr,
    );
    assert.ok(
        Buffer.isBuffer(result.stdout) && result.stdout.length,
        "empty LLVM response",
    );
    return result.stdout;
}

export function checkTool(run: Invoke) {
    const command = [tool, "--version"];
    const banner = execute(run, command)
        .toString("utf8")
        .replaceAll("\r\n", "\n");
    const matches = [
        ...banner.matchAll(
            /^[ \t]*(?:[\w.-]+ )?LLVM version (\S+)[ \t]*\r?$/gm,
        ),
    ];
    assert.deepEqual(
        matches.map((m) => m[1]),
        [version],
        "expected LLVM " + version,
    );
    // Default target and host CPU are properties of the machine running
    // MC. Both target triples and all features are explicit in every job.
    const targets = banner.split(/^\s*Registered Targets:\s*$/m);
    assert.equal(targets.length, 2, "invalid LLVM registered targets");
    for (const target of ["x86-64", "aarch64"])
        assert.match(
            targets[1]!,
            new RegExp("^ +" + target + " +-", "m"),
            "missing LLVM target " + target,
        );
    const output = banner.replace(
        /^[ \t]*(?:Default target|Host CPU):.*\n/gm,
        "",
    );
    return { tool, version, command, output };
}

type Step =
    | Instruction
    | ((Standalone | Unsupported) & { offset: number; linked?: never });
type Input = Omit<Fragment, "steps"> & {
    steps: (Step | { label: string; offset: number })[];
};

export function inputs(): Input[] {
    return [
        ...fragments,
        ...standalone.map((item, i): Input => ({
            name: "encoder-" + i,
            target: "x64",
            features: item.features,
            steps: [{ ...item, offset: 0 }],
            fixups: [],
        })),
        ...unsupported.map((item, i): Input => ({
            name: "unsupported-" + i,
            target: "x64",
            features: item.features,
            steps: [{ ...item, offset: 0 }],
            fixups: [],
        })),
    ];
}

const attributes: Record<string, string> = {
    x64: "-avx,-avx2",
    SSE: "+sse,-sse2,-avx",
    SSE2: "+sse2,-avx",
    AVX: "+avx,-avx2",
    "AVX+AVX2": "+avx,+avx2",
    A64: "-fp-armv8,-neon",
    "A64+FP": "+fp-armv8",
};

export function job(f: Input, resolveLabels: boolean) {
    const x64 = f.target === "x64";
    const triple = x64
        ? "x86_64-unknown-linux-gnu"
        : "aarch64-unknown-linux-gnu";
    const features = attributes[f.features[0]];
    assert.ok(features, "missing LLVM feature mapping");
    const command = [
        tool,
        "-triple=" + triple,
        "-mattr=" + features,
        "-filetype=obj",
        "-o",
        "-",
        "-",
    ];
    const lines = x64 ? [".intel_syntax noprefix", ".text"] : [".text"];
    for (const step of f.steps) {
        if ("label" in step) {
            if (resolveLabels) lines.push(step.label + ":");
        } else {
            // Keep the typed near branches at rel32 even for nearby labels.
            const near =
                x64 &&
                typeof step.signature === "string" &&
                step.signature.endsWith(":rel32");
            lines.push((near && resolveLabels ? "{disp32} " : "") + step.asm);
        }
    }
    return { command, input: lines.join("\n") + "\n" };
}

function relocation(f: Input, fix: Fragment["fixups"][number]): Relocation {
    const { offset, target, addend } = fix;
    if (f.target === "x64") {
        assert.equal(fix.kind, "rel32");
        // RELA uses the field address P. Nona already accounts for any
        // trailing immediate, but its rel32 place is P + 4.
        const branch = f.steps.some(
            (s) =>
                "asm" in s &&
                offset === s.offset + s.bytes.length / 2 - 4 &&
                (typeof s.signature === "string"
                    ? s.signature
                    : s.signature.at(-1)
                )?.endsWith(":rel32"),
        );
        return {
            offset,
            kind: branch ? "R_X86_64_PLT32" : "R_X86_64_PC32",
            target,
            addend: addend - 4,
        };
    }
    const kinds: Record<string, string> = {
        "arm64-branch26": "R_AARCH64_JUMP26",
        "arm64-page21": "R_AARCH64_ADR_PREL_PG_HI21",
        "arm64-pageoff12": "R_AARCH64_ADD_ABS_LO12_NC",
    };
    const kind = kinds[fix.kind];
    assert.ok(kind, "unmapped AArch64 relocation");
    return { offset, kind, target, addend };
}

export function compareObject(f: Input, resolveLabels: boolean, file: Buffer) {
    const actual = inspectObject(file, f.target);
    const steps = f.steps.filter((s): s is Step => "asm" in s);
    assert.ok(steps.length, "missing expected instructions");
    let cursor = 0;
    for (const step of steps) {
        assert.match(
            step.bytes,
            /^(?:[0-9a-f]{2})+$/,
            "missing expected bytes",
        );
        assert.equal(step.offset, cursor, "non-contiguous instruction");
        cursor += step.bytes.length / 2;
        if (step.linked !== undefined) {
            assert.match(
                step.linked,
                /^(?:[0-9a-f]{2})+$/,
                "missing linked bytes",
            );
            assert.equal(
                step.linked.length,
                step.bytes.length,
                "linked length",
            );
        }
    }
    const expected = Buffer.from(steps.map((s) => s.bytes).join(""), "hex");
    const linked = Buffer.from(
        steps.map((s) => s.linked ?? s.bytes).join(""),
        "hex",
    );
    const relocations: Relocation[] = [];
    for (const fix of f.fixups) {
        if (
            resolveLabels &&
            f.steps.some((s) => "label" in s && s.label === fix.target)
        ) {
            // MC resolves same-section branches. Compare the complete patched
            // displacement/word, also checking a second object without labels.
            linked.copy(expected, fix.offset, fix.offset, fix.offset + 4);
        } else relocations.push(relocation(f, fix));
    }
    assert.deepEqual(
        actual.relocations,
        relocations,
        f.name + " LLVM relocations",
    );
    assert.equal(
        actual.bytes.length,
        expected.length * 2,
        f.name + " LLVM text size",
    );
    for (const s of steps) {
        const start = s.offset * 2,
            end = start + s.bytes.length;
        const bytes = actual.bytes.slice(start, end);
        // MOV r14,r9 has both a store-direction and a load-direction
        // register encoding. Reverse ModRM fields only for this exact input.
        if (
            f.name === "integer" &&
            f.target === "x64" &&
            s.offset === 0 &&
            s.asm === "mov r14, r9" &&
            s.bytes === "4d89ce" &&
            bytes === "4d8bf1"
        )
            continue;
        assert.equal(
            bytes,
            expected.toString("hex", s.offset, end / 2),
            f.name + " LLVM bytes: " + s.asm,
        );
    }
    return actual;
}
