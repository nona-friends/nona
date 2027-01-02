import assert from "node:assert/strict";
import type { Target } from "./adapters.js";

export interface Relocation {
    offset: number;
    kind: string;
    target: string;
    addend: number;
}

const kinds: Record<Target, Record<number, string>> = {
    x64: { 2: "R_X86_64_PC32", 4: "R_X86_64_PLT32" },
    arm64: {
        275: "R_AARCH64_ADR_PREL_PG_HI21",
        277: "R_AARCH64_ADD_ABS_LO12_NC",
        282: "R_AARCH64_JUMP26",
    },
};

// Only the little-endian ELF64 RELA subset produced by MC for these inputs.
// No text scraping, linker, disassembler or execution of the object.
export function inspectObject(file: Buffer, target: Target) {
    function slice(start: number, size: number) {
        assert.ok(
            start >= 0 && size >= 0 && start + size <= file.length,
            "truncated ELF",
        );
        return file.subarray(start, start + size);
    }
    function string(table: Buffer, offset: number) {
        const end = table.indexOf(0, offset);
        assert.ok(end >= offset, "invalid ELF string");
        return table.toString("latin1", offset, end);
    }
    assert.equal(
        slice(0, 7).toString("hex"),
        "7f454c46020101",
        "expected ELF64 little endian",
    );
    assert.equal(file.readUInt16LE(16), 1, "expected relocatable ELF");
    assert.equal(
        file.readUInt16LE(18),
        target === "x64" ? 62 : 183,
        "ELF machine",
    );
    assert.equal(file.readUInt32LE(20), 1, "ELF version");
    assert.ok(
        slice(24, 16).every((b) => !b),
        "unexpected entry point or program table",
    );
    assert.equal(file.readUInt16LE(52), 64, "ELF header size");
    assert.equal(file.readUInt16LE(56), 0, "unexpected program headers");
    assert.equal(file.readUInt16LE(58), 64, "section header size");
    const start = Number(file.readBigUInt64LE(40));
    const count = file.readUInt16LE(60);
    assert.equal(start + count * 64, file.length, "ELF section table extent");
    assert.ok(
        start >= 64 && start % 8 === 0 && (count === 4 || count === 5),
        "unexpected ELF section table",
    );
    assert.ok(
        slice(start, 64).every((b) => !b),
        "invalid ELF null section",
    );
    const sections = Array.from({ length: count }, (_, index) => {
        const h = slice(start + index * 64, 64);
        const offset = Number(h.readBigUInt64LE(24));
        const size = Number(h.readBigUInt64LE(32));
        assert.ok(offset + size <= start, "invalid ELF section extent");
        return {
            index,
            offset,
            name: h.readUInt32LE(0),
            type: h.readUInt32LE(4),
            flags: h.readBigUInt64LE(8),
            data: slice(offset, size),
            link: h.readUInt32LE(40),
            info: h.readUInt32LE(44),
            stride: Number(h.readBigUInt64LE(56)),
        };
    });
    let end = 64;
    for (const section of sections
        .slice(1)
        .sort((a, b) => a.offset - b.offset)) {
        assert.ok(
            section.offset >= end && section.data.length,
            "empty or overlapping ELF section",
        );
        end = section.offset + section.data.length;
    }
    const names = sections[file.readUInt16LE(62)];
    assert.ok(
        names &&
            names.type === 3 &&
            names.data[0] === 0 &&
            names.data.at(-1) === 0,
        "missing section names",
    );
    const byName = new Map(
        sections.map((s) => [string(names.data, s.name), s]),
    );
    assert.equal(byName.size, count, "duplicate ELF section");
    for (const name of byName.keys())
        assert.ok(
            ["", ".strtab", ".text", ".rela.text", ".symtab"].includes(name),
            "unexpected ELF section " + name,
        );
    const text = byName.get(".text");
    const symbols = byName.get(".symtab");
    const rela = byName.get(".rela.text");
    assert.equal(byName.get(".strtab"), names, "invalid ELF string table");
    assert.ok(
        text && text.type === 1 && text.flags === 6n && text.data.length,
        "missing ELF text",
    );
    assert.ok(
        symbols &&
            symbols.type === 2 &&
            symbols.link === names.index &&
            symbols.stride === 24 &&
            symbols.data.length >= 24 &&
            symbols.data.subarray(0, 24).every((b) => !b) &&
            symbols.data.length % 24 === 0,
        "invalid ELF symbols",
    );
    const relocations: Relocation[] = [];
    if (rela) {
        assert.ok(
            rela.type === 4 &&
                rela.link === symbols.index &&
                rela.info === text.index &&
                rela.stride === 24 &&
                rela.data.length &&
                rela.data.length % 24 === 0,
            "invalid ELF relocations",
        );
        for (let i = 0; i < rela.data.length; i += 24) {
            const offset: number = Number(rela.data.readBigUInt64LE(i));
            const kind: string | undefined =
                kinds[target][rela.data.readUInt32LE(i + 8)];
            const sym: number = rela.data.readUInt32LE(i + 12) * 24;
            const addend: number = Number(rela.data.readBigInt64LE(i + 16));
            assert.ok(
                kind &&
                    offset + 4 <= text.data.length &&
                    Number.isSafeInteger(addend),
                "invalid ELF relocation",
            );
            assert.ok(
                sym &&
                    sym + 24 <= symbols.data.length &&
                    symbols.data[sym + 4] === 0x10 &&
                    symbols.data.subarray(sym + 5, sym + 24).every((b) => !b),
                "expected external symbol",
            );
            const name = string(names.data, symbols.data.readUInt32LE(sym));
            assert.ok(name, "missing relocation symbol");
            relocations.push({ offset, kind, target: name, addend });
        }
    }
    return { bytes: text.data.toString("hex"), relocations };
}
