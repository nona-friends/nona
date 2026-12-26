// Independently reproduce the shipping CLI image with listings enabled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { compile, compileToIR } from "../../dist/src/compiler.js";

const [fileName, binary, mode] = process.argv.slice(2);
const target = "linux-x64";
const source = readFileSync(fileName, "utf8");
const mapFile = binary + ".map.json";
process.env.NONA_ELF_MAP = mapFile;
const result = compile(source, { fileName, target, printAsm: true });
if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
const { assembly, image } = result;
writeFileSync(binary + ".asm", assembly);
const digest = createHash("sha256").update(image).digest("hex");
assert.ok(
    Buffer.from(image).equals(readFileSync(binary)),
    "CLI image mismatch",
);

// Mirror compile()'s default script lowering. Keep the IR (including
// functions without optimized loops) for investigation of slow rows.
const { functions } = compileToIR(source, fileName, undefined, target, {
    inline: true,
    arrayPipelines: true,
});
writeFileSync(
    binary + ".ir.json",
    JSON.stringify(
        functions,
        (_, v) => (typeof v === "bigint" ? String(v) + "n" : v),
        2,
    ),
);
const listing = new Map();
for (const part of assembly.split(/(?=^js\.(?:main|fn\.\d+):$)/m)) {
    listing.set(part.split(":", 1)[0], part);
}
const guards = (f) =>
    f.blocks.filter((b) =>
        b.operations.some(
            (op) => op.kind === "call" && op.target === "rt.typedLoopGuard",
        ),
    );
const sites = functions.map((f) => {
    const code = listing.get(f.id);
    assert.ok(code, f.id);
    const calls = code.match(/call rt\.typedLoopGuard\b/g)?.length ?? 0;
    assert.equal(calls, guards(f).length, f.id);
    const packed = code.match(/\bvzeroupper\b/g)?.length ?? 0;
    if (packed) {
        assert.match(
            code,
            /call rt\.typedLoopGuard[\s\S]*cpuid[\s\S]*xgetbv[\s\S]*cpuid[\s\S]*vmovdqu \[r(?:\d+|bp[^\]]*|[acd]x)\], ymm0[\s\S]*vzeroupper/,
        );
    }
    return { id: f.id, name: f.name, guards: calls, packed };
});
assert.ok(
    sites.some((s) => s.packed),
    "missing guarded AVX2 emission",
);

// Use the linked addresses of this exact image. Observe scalar iterations
// at the load block of each version, and packed chunks immediately after
// their store, before either the backedge or the tail can run.
const breakpoints = {};
function watch(address, event) {
    assert.ok(Number.isSafeInteger(address) && address > 0, event);
    assert.ok(!(address in breakpoints), event);
    breakpoints[address] = event;
}

function checkVersions(name, symbols) {
    const f = functions.find((f) => f.name === name);
    // The ordinary and direct prologues join here before the first block.
    watch(symbols[f.id + ".entered"], name);
    const code = listing.get(f.id);
    const stores = [
        ...code.matchAll(/vmovdqu \[r\d+\], ymm0\n +([0-9a-f]+) /g),
    ];
    assert.equal(stores.length, name === "clip" ? 2 : 1);
    let start = 0;
    for (const match of stores) {
        const body = code.slice(start, match.index);
        const double = body.includes("vcmppd ");
        assert.notEqual(double, /\b(vpmulld|vpcmpgtd) /.test(body));
        watch(
            symbols[f.id] + parseInt(match[1], 16),
            double ? "double" : "word",
        );
        start = match.index;
    }
    const [guard] = guards(f);
    const edge = guard.terminator;
    assert.equal(edge.kind, "branch");
    const version = (header, event) => {
        const loop = f.representations.find((l) => l.header === header);
        const blocks = f.blocks.filter((b) => loop.blocks.includes(b.id));
        const body = blocks.find((b) =>
            b.operations.some((op) => op.kind === "property"),
        );
        const label = f.id + ".block." + body.id;
        watch(symbols[label + ".r"], event);
        if (label + ".generic" in symbols)
            watch(
                symbols[label + ".generic"],
                event === "scalar" ? "boxed" : event,
            );
        const ops = blocks.flatMap((b) => b.operations);
        const accesses = ops.filter((op) =>
            ["property", "setProperty"].includes(op.kind),
        );
        assert.equal(accesses.length, 2);
        return { loop, ops, accesses };
    };
    const fast = version(edge.yes, "scalar");
    const fallback = version(edge.no, "fallback");
    assert.ok(fast.accesses.every((op) => op.unchecked && op.typedAccess));
    assert.ok(
        fallback.accesses.every((op) => !op.unchecked && !op.typedAccess),
    );
    assert.equal(fast.loop.induction[0].step, 1);
    return { ...fast, code };
}

const symbols = JSON.parse(readFileSync(mapFile, "utf8"));
if (mode === "--probe") {
    const words = checkVersions("remap", symbols);
    assert.deepEqual(words.loop.integerViews, [0]);
    const product = words.ops.find(
        (op) => op.kind === "binary" && op.operator === "*",
    );
    const range = words.loop.unboxed.find(
        (x) => x.slot === product.dest,
    ).integerRange;
    assert.deepEqual(range, { min: -(2 ** 31) * 5, max: (2 ** 32 - 1) * 5 });
    assert.match(
        words.code,
        /vpmulld [\s\S]*vpaddd [\s\S]*vzeroupper[\s\S]*imul r\d+, r\d+/,
    );
    const clip = checkVersions("clip", symbols);
    assert.equal(clip.loop.induction[0].operator, ">=");
    assert.equal(
        new Set(clip.accesses.map((op) => op.typedAccess.descriptor)).size,
        2,
    );
    const select = clip.ops.find((op) => op.kind === "selectNumber");
    assert.equal(
        clip.accesses.find((op) => op.kind === "setProperty").source,
        select.dest,
    );
    assert.match(clip.code, /vpcmpgtd [\s\S]*vpblendvb/);
    assert.match(clip.code, /vcmppd [\s\S]*vpblendvb/);
} else {
    // Observe completed prefixes, not entry stubs that may branch to a
    // tail. Record sites are past the append/shape checks. The block after
    // a successful header comparison proves a nonempty guarded scalar loop.
    for (const f of functions) {
        const expected = sites.find((s) => s.id === f.id).packed;
        if (!f.name || f.id === "js.main") {
            assert.equal(expected, 0, "untracked packed loop in " + f.id);
            assert.equal(guards(f).length, 0, "untracked guard in " + f.id);
            continue;
        }
        const code = listing.get(f.id);
        const event = (label, kind) =>
            watch(symbols[label], f.name + "." + kind);
        event(f.id + ".block." + f.blocks[0].id, "entry");
        for (const [, label, kind] of code.matchAll(
            /^(\S+\$(recordAppend|recordProject)\$\d+):$/gm,
        )) {
            event(label, kind);
        }
        // Associate completions and cold rejection jumps with the same
        // checked IR header, independent of assembler serial numbers.
        const outcomes = new Map();
        let packed = 0;
        for (const [, label, kind, header] of code.matchAll(
            /^(\S+\$(packedWord|packedDouble|packedWiden|packedMiss|packedLayout|packedStride)\.(\d+)\$\d+):$/gm,
        )) {
            const id = Number(header);
            if (!outcomes.has(id)) outcomes.set(id, new Set());
            const kinds = outcomes.get(id);
            assert.ok(!kinds.has(kind));
            kinds.add(kind);
            event(label, header + "." + kind);
            if (["packedWord", "packedDouble", "packedWiden"].includes(kind))
                packed++;
        }
        assert.equal(packed, expected);
        // The Boolean branch tests the guard result in r10 exactly once.
        // Headers themselves may also receive backedges. Match both targets
        // so that a changed lowering cannot silently count a different test.
        const decisions = [
            ...code.matchAll(
                /^(\S+\$branchTest\$\d+):\n.* test r10, r10\n.* (je|jne) (\S+)\n(?:.* jmp (\S+)|(\S+):)$/gm,
            ),
        ];
        for (const block of guards(f)) {
            const edge = block.terminator;
            assert.equal(edge.kind, "branch");
            let header = f.blocks.find((b) => b.id === edge.yes);
            if (header.terminator.kind === "jump") {
                assert.equal(header.operations.length, 1);
                assert.equal(header.operations[0].kind, "binary");
                assert.equal(header.operations[0].operator, "-");
                const target = header.terminator.target;
                header = f.blocks.find((b) => b.id === target);
            }
            assert.equal(header.terminator.kind, "branch");
            const body = f.id + ".block." + header.terminator.yes;
            const entry = f.id + ".block." + edge.yes;
            const fallback = f.id + ".block." + edge.no;
            // The outer guard proves the span, not the register stub's
            // separate integer-view and bound checks. Require a register
            // copy and distinguish its first iteration from the boxed copy.
            event(body + ".r", edge.yes + ".register");
            if (f.id + ".block." + header.id + ".generic" in symbols)
                event(body + ".generic", edge.yes + ".boxed");
            const kinds = outcomes.get(edge.yes);
            if (!kinds) {
                const matches = decisions.filter(
                    ([, , jump, target, next, fallthrough]) =>
                        jump === "je"
                            ? target === fallback && fallthrough === entry
                            : target === entry && next === fallback,
                );
                assert.equal(matches.length, 1, entry);
                event(matches[0][1], edge.yes + ".decision");
                event(fallback, edge.yes + ".fallback");
                continue;
            }
            assert.ok(kinds.has("packedMiss") && kinds.has("packedLayout"));
            outcomes.delete(edge.yes);
            // Neither rejection PC is on the normal scalar remainder.
            event(fallback, edge.yes + ".packedGuard");
            if (entry + ".generic" in symbols)
                event(entry + ".generic", edge.yes + ".packedRegister");
        }
        assert.equal(outcomes.size, 0, "missing packed guard in " + f.id);
    }
}
console.log(JSON.stringify({ sha256: digest, sites, breakpoints }));
