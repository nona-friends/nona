import { test } from "node:test";
import assert from "node:assert/strict";
import { Assembler } from "../src/backend/x64/assembler.js";

test("782: scaled typed stores encode byte, word and double offsets", () => {
    const a = new Assembler();
    a.store({ base: "r11", raxScale: 1 }, "r10", 8);
    a.store({ base: "r11", raxScale: 4 }, "r10", 32);
    a.storesd({ base: "r11", raxScale: 8 }, "xmm0");
    assert.deepEqual(
        Array.from(a.finish().bytes),
        [
            0x45, 0x88, 0x14, 0x03, 0x45, 0x89, 0x14, 0x83, 0xf2, 0x41, 0x0f,
            0x11, 0x04, 0xc3,
        ],
    );
});

test("782: x64 typed loads use RAX as the scaled index with an extended base", () => {
    const a = new Assembler();
    a.load("rax", { base: "r11", raxScale: 1 }, 8);
    a.loadSigned32("rax", { base: "r11", raxScale: 4 });
    a.cvtss2sd("xmm0", { base: "r11", raxScale: 4 });
    a.movsd("xmm0", { base: "r11", raxScale: 8 });
    a.load("r8", { base: "r13", raxScale: 2 }, 16);
    a.load("rax", { base: "rsp", raxScale: 8, disp: -8 });
    assert.deepEqual(
        Array.from(a.finish().bytes),
        [
            0x41, 0x0f, 0xb6, 0x04, 0x03, 0x49, 0x63, 0x04, 0x83, 0xf3, 0x41,
            0x0f, 0x5a, 0x04, 0x83, 0xf2, 0x41, 0x0f, 0x10, 0x04, 0xc3, 0x45,
            0x0f, 0xb7, 0x44, 0x45, 0x00, 0x48, 0x8b, 0x44, 0xc4, 0xf8,
        ],
    );
});
