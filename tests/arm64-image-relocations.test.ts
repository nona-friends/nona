import { routeArm64Branches } from "../src/backend/arm64/branches.js";
import { relocateArm64 } from "../src/backend/arm64/relocations.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkElf } from "../src/backend/elf/writer.js";
import { linkMachO } from "../src/backend/macho/writer.js";
import { linkPe } from "../src/backend/pe/writer.js";
import type {
    NamedFragment,
    NativeProgram,
} from "../src/backend/machine/model.js";

function fixture(): NativeProgram {
    const bytes = new Uint8Array(16),
        v = new DataView(bytes.buffer);
    v.setUint32(0, 0x90000001, true);
    v.setUint32(4, 0x91000021, true);
    v.setUint32(8, 0x14000000, true);
    v.setUint32(12, 0xd65f03c0, true);
    return {
        entry: "entry",
        imports: [],
        functions: [],
        fragments: [
            {
                name: "entry",
                section: ".text",
                bytes,
                symbols: { done: 12 },
                fixups: [
                    {
                        offset: 0,
                        kind: "arm64-page21",
                        target: "message",
                        addend: 123,
                    },
                    {
                        offset: 4,
                        kind: "arm64-pageoff12",
                        target: "message",
                        addend: 123,
                    },
                    {
                        offset: 8,
                        kind: "arm64-branch26",
                        target: "done",
                        addend: 0,
                    },
                ],
            },
            {
                name: "message",
                section: ".rdata",
                bytes: new Uint8Array(128),
                fixups: [],
                symbols: {},
            },
        ],
    };
}

test("ELF and Mach-O resolve native ARM64 instructions without absolute code pointers", () => {
    for (const [link, page] of [
        [() => linkElf(fixture(), { machine: "arm64" }), 65536],
        [() => linkMachO(fixture(), { arch: "arm64" }), 16384],
    ] as const) {
        const image = link(),
            v = new DataView(image.buffer);
        // ADRP x1, +16/+4 pages; ADD x1, x1, #123; B +4 bytes.
        assert.equal(
            v.getUint32(page, true),
            page === 65536 ? 0x90000081 : 0x90000021,
        );
        assert.equal(v.getUint32(page + 4, true), 0x9101ec21);
        assert.equal(v.getUint32(page + 8, true), 0x14000001);
    }
});

test("x64 images reject ARM64 instruction fixups", () => {
    assert.throws(() => linkElf(fixture()), /ARM64|architecture/i);
    assert.throws(() => linkMachO(fixture()), /ARM64|architecture/i);
});

test("ARM64 executable writers reject entry points inside an instruction", () => {
    const program = fixture();
    program.entry = "unaligned";
    program.fragments[0]!.symbols.unaligned = 1;
    assert.throws(
        () => linkElf(program, { machine: "arm64" }),
        /entry.*align|align.*entry/i,
    );
    assert.throws(
        () => linkPe(program, { arch: "arm64" }),
        /entry.*align|align.*entry/i,
    );
    assert.throws(
        () => linkMachO(program, { arch: "arm64" }),
        /entry.*align|align.*entry/i,
    );
});

// Share padding storage so the logical image spans hundreds of MiB without
// building or executing a huge binary in an assembler test.
test("ARM64 branch islands preserve forward calls, backward jumps and near labels", () => {
    const padding = new Uint8Array(1024 * 1024);
    const edge = (
        name: string,
        target: string,
        call: boolean,
    ): NamedFragment => ({
        name,
        section: ".text",
        alignment: 4,
        bytes: new Uint8Array([0, 0, 0, call ? 0x94 : 0x14, 0, 0, 0, 0x14]),
        symbols: { [name + ".local"]: 4 },
        fixups: [
            { kind: "arm64-branch26", offset: 0, target, addend: 4 },
            {
                kind: "arm64-branch26",
                offset: 4,
                target: name + ".local",
                addend: 0,
            },
        ],
    });
    const original: NativeProgram = {
        entry: "start",
        imports: [],
        functions: [],
        fragments: [
            edge("start", "end", true),
            ...Array.from({ length: 270 }, (_, i): NamedFragment => ({
                name: "pad" + i,
                section: ".text",
                bytes: padding,
                fixups: [],
                symbols: {},
            })),
            edge("end", "start", false),
        ],
    };
    const prefix = "$nona.arm64.island.";
    original.fragments.push({
        name: prefix + "0",
        section: ".data",
        bytes: new Uint8Array(8),
        symbols: { [prefix + "1"]: 4 },
        fixups: [{ kind: "va64", target: prefix + "2", offset: 0, addend: 0 }],
    });
    const routed = routeArm64Branches(original);
    for (const f of routed.fragments)
        if (f.section === ".text")
            assert.ok(
                ![prefix + "0", prefix + "1", prefix + "2"].includes(f.name),
            );
    assert.equal(original.fragments[0]!.fixups[0]!.target, "end");
    assert.equal(routeArm64Branches(routed), routed);
    const positions = new Map<string, number>();
    const instructions = new Map<
        number,
        { word: number; target: string; addend: number }
    >();
    let offset = 0;
    for (const f of routed.fragments) {
        if (f.section !== ".text") continue;
        const alignment = f.alignment ?? 16;
        offset = Math.ceil(offset / alignment) * alignment;
        positions.set(f.name, offset);
        if (f.fixups.length) {
            const view = new DataView(f.bytes.buffer);
            if (f !== routed.fragments[0] && f.name !== "end")
                assert.equal(view.getUint32(0, true), 0x14000004);
            else assert.equal(f.fixups[1]!.target, f.name + ".local");
            const fix = f.fixups[0]!;
            instructions.set(offset + fix.offset, {
                word: view.getUint32(fix.offset, true),
                target: fix.target,
                addend: fix.addend,
            });
        }
        offset += f.bytes.length;
    }
    for (const [from, to] of [
        ["start", "end"],
        ["end", "start"],
    ] as const) {
        let pc = positions.get(from)!;
        const expected = positions.get(to)! + 4;
        for (let step = 0; step < 10 && pc !== expected; step++) {
            const ins = instructions.get(pc)!;
            const word = relocateArm64(
                "arm64-branch26",
                ins.word,
                pc,
                positions.get(ins.target)! + ins.addend,
            );
            assert.equal(
                word >>> 26,
                step === 0 && from === "start" ? 0x25 : 5,
            );
            pc += ((word << 6) >> 6) * 4;
        }
        assert.equal(pc, expected);
    }
});

test("ARM64 branch limits are signed and small programs retain their exact layout", () => {
    const small = fixture();
    assert.equal(routeArm64Branches(small), small);
    const reach = 2 ** 27;
    assert.equal(
        relocateArm64("arm64-branch26", 0x14000000, reach, 0),
        0x16000000,
    );
    assert.equal(
        relocateArm64("arm64-branch26", 0x14000000, 0, reach - 4),
        0x15ffffff,
    );
    assert.throws(
        () => relocateArm64("arm64-branch26", 0x14000000, reach + 4, 0),
        /range/,
    );
    assert.throws(
        () => relocateArm64("arm64-branch26", 0x14000000, 0, reach),
        /range/,
    );
});
