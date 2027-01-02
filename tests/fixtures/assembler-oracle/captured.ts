import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Invoke } from "../../../scripts/assembler-oracle/llvm.js";

// Raw stdout from LLVM MC 18.1.8 (conda-forge Windows build h2a44499_3).
// Index each ELF by the exact argv and stdin that produced it. No bytes
// come from a Nona call, the offline byte expectations or the report.
const { version, ...objects } = JSON.parse(
    readFileSync("tests/fixtures/assembler-oracle/llvm-18.json", "utf8"),
);
export const captured: Invoke = (command, input) => {
    let stdout: Buffer;
    if (command[1] === "--version") {
        assert.deepEqual(command, ["llvm-mc", "--version"]);
        stdout = Buffer.from(version);
    } else {
        const hash = createHash("sha256")
            .update(JSON.stringify([command, input]))
            .digest("hex");
        const object = Object.values(
            objects as Record<string, { sha256: string; elf: string }>,
        ).find((o) => o.sha256 === hash);
        assert.ok(object, "missing LLVM capture for " + input);
        stdout = Buffer.from(object.elf, "base64");
    }
    return { status: 0, stdout, stderr: Buffer.alloc(0) };
};
