import type { NamedFragment, NativeProgram } from "../machine/model.js";

const reach = 2 ** 27;

/** Section-relative positions shared by PE, ELF and Mach-O. */
function layout(text: NamedFragment[]): number[] {
    let size = 0;
    const offsets: number[] = [];
    for (const fragment of text) {
        const alignment = fragment.alignment ?? 16;
        size = Math.ceil(size / alignment) * alignment;
        offsets.push(size);
        size += fragment.bytes.length;
    }
    offsets.push(size);
    return offsets;
}

// Find a fragment boundary near the midpoint. Never split instructions,
// function ranges, local labels or the native syscall metadata of a fragment.
function midpoint(offsets: number[], from: number, to: number): number {
    const center = (from + to) / 2;
    let lo = 0,
        hi = offsets.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (offsets[mid]! < center) lo = mid + 1;
        else hi = mid;
    }
    if (lo && center - offsets[lo - 1]! < offsets[lo]! - center) lo--;
    if (
        lo >= offsets.length - 1 ||
        offsets[lo]! <= Math.min(from, to) ||
        offsets[lo]! >= Math.max(from, to)
    )
        throw new RangeError(
            "ARM64 branch out of range within an indivisible fragment",
        );
    return lo;
}

/**
 * Route out-of-range B/BL relocations through direct B instructions. Only the
 * original BL writes the link register. Normal fall-through skips each island.
 * Recompute positions after insertion, including any newly distant edges.
 */
export function routeArm64Branches(program: NativeProgram): NativeProgram {
    let serial = 0;
    for (let pass = 0; pass < 16; pass++) {
        const text = program.fragments.filter((f) => f.section === ".text");
        const offsets = layout(text);
        if (offsets[text.length]! < reach) return program;

        // Keep unresolved references unresolved. Imports, entry points and
        // data labels share the same namespace as text labels in the writers.
        const prefix = "$nona.arm64.island.";
        const reserved = new Set<string>();
        function reserve(name: string): void {
            if (name.startsWith(prefix)) reserved.add(name);
        }
        reserve(program.entry);
        for (const imp of program.imports) reserve(imp.symbol);
        for (const fn of program.functions) {
            reserve(fn.begin);
            reserve(fn.end);
        }
        // Most fixups are local, including return labels. Avoid a second
        // full copy of the native compiler's symbol table on large images.
        const targets = new Set<string>();
        for (const f of program.fragments) {
            reserve(f.name);
            for (const label of Object.keys(f.symbols)) reserve(label);
            for (const fix of f.fixups) {
                reserve(fix.target);
                if (fix.kind !== "arm64-branch26" || f.section !== ".text")
                    continue;
                if (
                    fix.addend === 0 &&
                    f.bytes.length < reach &&
                    (fix.target === f.name ||
                        typeof f.symbols[fix.target] === "number")
                )
                    continue;
                targets.add(fix.target);
            }
        }
        const addresses = new Map<string, number>();
        for (let i = 0; i < text.length; i++) {
            const f = text[i]!,
                start = offsets[i]!;
            if (targets.has(f.name)) addresses.set(f.name, start);
            for (const label of Object.keys(f.symbols))
                if (targets.has(label))
                    addresses.set(label, start + f.symbols[label]!);
        }
        const islands = new Map<NamedFragment, NamedFragment[]>();
        const replacements = new Map<NamedFragment, NamedFragment>();
        const routes = new Map<string, string>();
        for (let i = 0; i < text.length; i++) {
            const f = text[i]!;
            for (let j = 0; j < f.fixups.length; j++) {
                const fix = f.fixups[j]!;
                if (fix.kind !== "arm64-branch26") continue;
                const base = addresses.get(fix.target);
                if (base === undefined) continue;
                const from = offsets[i]! + fix.offset,
                    to = base + fix.addend;
                if (to - from >= -reach && to - from < reach) continue;
                if (
                    !Number.isSafeInteger(to) ||
                    to < 0 ||
                    to > offsets[text.length]!
                )
                    throw new RangeError(
                        "ARM64 branch target out of text range",
                    );
                if (to % 4)
                    throw new Error("ARM64 branch target alignment is invalid");
                const index = midpoint(offsets, from, to);
                const key = index + ":" + fix.addend + ":" + fix.target;
                let name = routes.get(key);
                if (name === undefined) {
                    do {
                        name = prefix + serial++;
                    } while (reserved.has(name));
                    routes.set(key, name);
                    const next = text[index]!;
                    const group = islands.get(next) ?? [];
                    group.push({
                        name,
                        section: ".text",
                        alignment: 4,
                        // B +16 skips this block. B at +4 continues the transfer.
                        bytes: new Uint8Array([
                            4, 0, 0, 0x14, 0, 0, 0, 0x14, 0, 0, 0, 0, 0, 0, 0,
                            0,
                        ]),
                        symbols: {},
                        fixups: [{ ...fix, offset: 4 }],
                    });
                    islands.set(next, group);
                }
                let updated = replacements.get(f);
                if (!updated) {
                    updated = { ...f, fixups: f.fixups.slice() };
                    replacements.set(f, updated);
                }
                updated.fixups[j] = { ...fix, target: name, addend: 4 };
            }
        }
        if (!islands.size) return program;
        const fragments: NamedFragment[] = [];
        for (const f of program.fragments) {
            const group = islands.get(f);
            if (group) for (const island of group) fragments.push(island);
            fragments.push(replacements.get(f) ?? f);
        }
        program = { ...program, fragments };
    }
    throw new RangeError("ARM64 branch layout did not converge");
}
