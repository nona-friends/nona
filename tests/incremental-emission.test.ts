import {
    assemblerSerial,
    setCallCounter,
} from "../src/backend/x64/assembler.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { compile, compileToIR, type CompileOptions } from "../src/compiler.js";
import {
    cachedEmission,
    type EmissionState,
} from "../src/backend/machine/emission-cache.js";
import { baseImages } from "../src/backend/x64/base-image.js";
import type { ApplicationEmission } from "../src/backend/machine/model.js";
import { fileStageCache } from "../src/incremental-cache-store.js";
import { sourceContentHash } from "../src/incremental-cache-keys.js";
import {
    decodeStageValue,
    encodeStageValue,
} from "../src/incremental-cache-codec.js";
import type {
    CacheStage,
    StageCache,
    StageStatistics,
} from "../src/incremental-cache.js";

function fixture(run: (root: string) => void) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work", "incremental-emission-"));
    try {
        run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}
const source = `function make(x){return function add(y){try{if(y<0)throw y;let o={x:x+y};return o.x;}catch(e){return String(e);}}}
const f=make(3); console.log(f(4),f(-1),make.toString().includes('function make'),String(123n),Object.is(-0,-0));`;
const compiler = { version: "test", build: "emission-test" };
function cacheAt(root: string) {
    return {
        store: fileStageCache({ directory: join(root, "stages") }),
        compiler,
        hash: sourceContentHash,
    };
}
function image(text: string, options: Partial<CompileOptions> = {}) {
    const result = compile(text, {
        fileName: "/app.js",
        target: "win32-x64",
        ...options,
    });
    assert.ok(result.ok, JSON.stringify(result));
    return result.image;
}

test("application fragments restore labels, literals, sources, caches, GC maps and unwind on PE/ELF", () =>
    fixture((root) => {
        for (const target of ["win32-x64", "linux-x64"] as const) {
            baseImages.clear();
            const cache = cacheAt(join(root, target)),
                events: string[] = [];
            const options = {
                target,
                gcStress: true,
                frontendCache: cache,
                emissionCache: cache,
                onBaseImage: (event: string) => events.push(event),
            };
            const cold = image(source, options);
            const before = cache.store.statistics()["emitted-fragments"];
            // Relocation replaces each symbol table. Watch the original
            // fragments so a byte-identical output cannot hide aliasing.
            const relocated: Array<() => boolean> = [];
            const reader: StageCache = {
                ...cache.store,
                get(request, validate) {
                    const found = cache.store.get(request, validate);
                    if (
                        request.stage === "emitted-fragments" &&
                        found.status === "hit"
                    ) {
                        const { fragments } =
                            found.value as ApplicationEmission;
                        for (const fragment of fragments) {
                            const original = fragment.symbols;
                            relocated.push(() => fragment.symbols !== original);
                        }
                    }
                    return found;
                },
            };
            const warm = image(source, {
                ...options,
                emissionCache: {
                    ...cache,
                    store: reader,
                    freshReader: cache.store.get,
                },
            });
            assert.ok(
                relocated.length > 0 &&
                    relocated.every((changed) => !changed()),
                "a replacement reader retains its fragments",
            );
            relocated.length = 0;
            const after = cache.store.statistics()["emitted-fragments"];
            assert.ok(after.hits > before.hits);
            assert.equal(
                after.misses,
                before.misses,
                "same-process labels must be relocatable",
            );
            assert.deepEqual(warm, cold);
            assert.deepEqual(warm, image(source, { target, gcStress: true }));
            assert.deepEqual(events, ["miss", "memory"]);
            const replay = image(source, {
                ...options,
                frontendCache: { ...cache, freshReader: cache.store.get },
                emissionCache: {
                    ...cache,
                    store: reader,
                    freshReader: reader.get,
                },
            });
            assert.deepEqual(replay, cold);
            assert.ok(
                relocated.length > 0 && relocated.every((changed) => changed()),
                "the designated reader transfers private fragments to relocation",
            );
            relocated.length = 0;
            let reads = 0;
            const switching = {
                ...reader,
                get get() {
                    return reads++ === 0 ? reader.get : cache.store.get;
                },
            };
            const switched = image(source, {
                ...options,
                emissionCache: {
                    ...cache,
                    store: switching,
                    freshReader: cache.store.get,
                },
            });
            assert.deepEqual(switched, cold);
            assert.ok(relocated.length > 0);
            assert.ok(relocated.every((changed) => !changed()));
            assert.ok(
                cache.store.statistics()["emitted-fragments"].hits > after.hits,
            );
            if (
                (process.platform === "win32" && target === "win32-x64") ||
                (process.platform === "linux" && target === "linux-x64")
            ) {
                const output = join(
                    root,
                    target === "win32-x64" ? "app.exe" : "app",
                );
                writeFileSync(output, warm, { mode: 0o755 });
                const native = spawnSync(output, [], {
                    encoding: "utf8",
                    windowsHide: true,
                    timeout: 30_000,
                });
                const oracle = spawnSync(process.execPath, ["-e", source], {
                    encoding: "utf8",
                    windowsHide: true,
                });
                assert.equal(native.status, 0, native.stderr);
                assert.equal(native.stdout, oracle.stdout);
            }
        }
    }));

test("warm fragment validation indexes each relocated symbol table at most once per image", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const cold = image(source, { emissionCache: cache });
        const reads: number[] = [];
        let validating = false;
        const reader: StageCache = {
            ...cache.store,
            get(request, validate) {
                validating = true;
                const found = cache.store.get(request, validate);
                validating = false;
                if (
                    request.stage === "emitted-fragments" &&
                    found.status === "hit"
                ) {
                    for (const fragment of (found.value as ApplicationEmission)
                        .fragments) {
                        const index = reads.push(0) - 1;
                        let symbols = fragment.symbols;
                        Object.defineProperty(fragment, "symbols", {
                            configurable: true,
                            enumerable: true,
                            get() {
                                if (validating)
                                    reads[index] = reads[index]! + 1;
                                return symbols;
                            },
                            set(value) {
                                symbols = value;
                            },
                        });
                    }
                }
                return found;
            },
        };
        const warm = image(source, {
            emissionCache: { ...cache, store: reader, freshReader: reader.get },
        });
        assert.deepEqual(warm, cold);
        assert.ok(cache.store.statistics()["emitted-fragments"].hits >= 3);
        assert.ok(
            reads.some((n) => n > 0),
            "new symbols must be indexed",
        );
        assert.ok(
            reads.every((n) => n <= 1),
            `repeated scans: ${Math.max(...reads)}`,
        );
    }));

test("fragment allocation keys consume new entries once and preserve their contents", () =>
    fixture((root) => {
        const fn = compileToIR("console.log(1)").functions[0]!;
        const run = (replacement: string) => {
            const cache = cacheAt(root);
            const state: EmissionState = {
                fragments: [],
                functions: [],
                sources: new Map(),
                literals: new Map([["initial-sentinel", "literal.0"]]),
                realmCodeTables: new Set(),
            };
            const keys: string[] = [];
            let reads = 0;
            let visits = 0;
            for (const table of [
                state.literals,
                state.sources,
                state.realmCodeTables,
            ]) {
                const entries = table[Symbol.iterator].bind(table);
                Object.defineProperty(table, Symbol.iterator, {
                    value: function* () {
                        for (const row of entries()) {
                            visits++;
                            yield row;
                        }
                    },
                });
            }
            const store: StageCache = {
                ...cache.store,
                get(request, validate) {
                    keys.push(cache.store.entryPath(request));
                    return cache.store.get(request, validate);
                },
                set: () => false,
            };
            for (let i = 0; i < 8; i++) {
                cachedEmission(
                    {
                        ...cache,
                        store,
                        hash(input) {
                            if (input.includes("initial-sentinel")) reads++;
                            return sourceContentHash(input);
                        },
                    },
                    { target: "win32-x64", runtimeABI: "test" },
                    fn,
                    state,
                    {},
                    () => {
                        if (i === 1) state.sources.set(replacement, "source.0");
                        if (i === 4) state.realmCodeTables.add("realm.0");
                        if (i === 5) state.literals.set("next", "literal.1");
                    },
                );
            }
            assert.equal(reads, 1, "previous entries were hashed again");
            assert.equal(visits, 4, "each allocation must be consumed once");
            assert.equal(new Set(keys).size, 4);
            return keys;
        };
        const a = run("first");
        assert.deepEqual(run("first"), a);
        const b = run("other");
        assert.deepEqual(a.slice(0, 2), b.slice(0, 2));
        assert.ok(a.slice(2).every((key, i) => key !== b[i + 2]));
    }));

function tracedProject(root: string) {
    const cache = cacheAt(root);
    const fileName = join(root, "entry.mjs");
    return (
        target: "win32-x64" | "linux-x64" = "win32-x64",
        propertyCache?: CompileOptions["propertyCache"],
    ) => {
        const units = new Map<string, { ir: string; status: string }>();
        const store: StageCache = {
            ...cache.store,
            get(request, validate) {
                const found = cache.store.get(request, validate);
                if (request.stage === "emitted-fragments")
                    units.set(String(request.inputs.flags.unit), {
                        ir: request.inputs.optimizationKey,
                        status: found.status,
                    });
                return found;
            },
        };
        const entry = readFileSync(fileName, "utf8");
        const options = { fileName, target, propertyCache };
        const bytes = image(entry, {
            ...options,
            frontendCache: cache,
            emissionCache: { ...cache, store, freshReader: store.get },
        });
        assert.deepEqual(bytes, image(entry, options));
        return units;
    };
}

for (const [before, after] of [
    ["+NaN", "-NaN"],
    ["-NaN", "+NaN"],
] as const)
    test(`folded ${before} to ${after} matches clean PE and ELF emission`, () =>
        fixture((root) => {
            const build = tracedProject(root);
            for (const target of ["win32-x64", "linux-x64"] as const) {
                const edit = (value: string) => {
                    // f embeds an immediate. The unchanged function reuses
                    // optimized IR with a NaN in the read-only constant pool.
                    writeFileSync(
                        join(root, "entry.mjs"),
                        `function f(x){if(x)x=${value};return x}` +
                            "function stable(){return -NaN}",
                    );
                    return build(target);
                };
                const cold = edit(before);
                const edited = edit(after);
                const f = edited.get("js.fn.0")!;
                assert.notEqual(f.ir, cold.get("js.fn.0")!.ir);
                assert.equal(f.status, "miss");
                assert.equal(edited.get("js.fn.1")!.status, "hit");
                for (const unit of build(target).values())
                    assert.equal(unit.status, "hit");
            }
        }));

test("warm optimization restores NaN immediates and read-only constants without emission caching", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const text =
            "function f(x){if(x)x=-NaN;return x}function g(){return -NaN}";
        const clean = image(text);
        const frontendCache = { ...cache, freshReader: cache.store.get };
        const build = () => image(text, { frontendCache });
        assert.deepEqual(build(), clean);
        const cold = cache.store.statistics();
        assert.deepEqual(build(), clean);
        const warm = cache.store.statistics();
        for (const stage of ["lowering", "optimization"] as const) {
            assert.ok(warm[stage].hits > cold[stage].hits);
            assert.equal(warm[stage].misses, cold[stage].misses);
        }
    }));

test("a leaf edit reuses unrelated later namespaces and functions on PE and ELF", () =>
    fixture((root) => {
        const write = (name: string, text: string) =>
            writeFileSync(join(root, name + ".mjs"), text);
        const names = ["a", "b", "c", "d", "e"];
        write(
            "entry",
            names.map((n) => `import {${n}} from './${n}.mjs';`).join("\n") +
                "\nconsole.log(" +
                names.map((n) => n + "()").join("+") +
                ");",
        );
        write("shared", "export function shared(){return 3;}");
        for (const [i, n] of names.entries())
            write(
                n,
                "import {shared} from './shared.mjs';\n" +
                    (i ? "" : "import {leaf} from './leaf.mjs';\n") +
                    `export function ${n}(){return shared()+${i}${i ? "" : "+leaf()"};}`,
            );
        const build = tracedProject(root);
        for (const target of ["win32-x64", "linux-x64"] as const) {
            write("leaf", "export function leaf(){return 7;}");
            const cold = build(target);
            for (const unit of cold.values()) assert.equal(unit.status, "miss");
            for (const unit of build(target).values())
                assert.equal(unit.status, "hit");
            write("leaf", "export function leaf(){return 11;}");
            const edited = build(target);
            assert.equal(edited.get("js.namespace.3")?.status, "miss");
            assert.equal(edited.get("js.namespace.4")?.status, "hit");
            assert.equal(edited.get("js.fn.3")?.status, "hit");
            for (const [id, unit] of edited)
                assert.equal(
                    unit.status,
                    cold.get(id)?.ir === unit.ir ? "hit" : "miss",
                    id,
                );
        }
    }));

test("source deduplication tracks the actual symbol, absence and subsequent numbering", () =>
    fixture((root) => {
        const names = ["a", "b", "c", "d"];
        writeFileSync(
            join(root, "entry.mjs"),
            names
                .map((n) => `import {value as ${n}} from './${n}.mjs';`)
                .join("\n") + "\nconsole.log(a(), b(), c(), d());",
        );
        const build = tracedProject(root);
        const edit = (a: string, b: string) => {
            for (const [i, value] of [a, b, "7", "5"].entries())
                writeFileSync(
                    join(root, names[i] + ".mjs"),
                    `export function value(){return ${value};}`,
                );
            return build();
        };
        const first = edit("7", "8");
        // c shares a's text. Swapping a and b preserves the allocation
        // counts and names, but c must now reference b's source symbol.
        const swapped = edit("8", "7");
        const unique = edit("8", "9");
        for (const units of [swapped, unique]) {
            const c = units.get("js.namespace.3")!;
            assert.equal(c.ir, first.get("js.namespace.3")!.ir);
            assert.equal(c.status, "miss");
        }
        assert.equal(swapped.get("js.namespace.4")!.status, "hit");
        // c now needs its own text record, shifting d's descriptors.
        assert.equal(unique.get("js.namespace.4")!.status, "miss");
    }));

test("literal order, contents, source offsets and codegen settings still invalidate emission", () =>
    fixture((root) => {
        const build = tracedProject(root);
        const edit = (a: string, b: string, gap = "") => {
            writeFileSync(
                join(root, "entry.mjs"),
                `export function early(){return ["unique${a}740","unique${b}740"];}` +
                    gap +
                    'export function stable(){return "uniqueA740";}',
            );
            return build().get("js.fn.1")!;
        };
        const first = edit("A", "B");
        // Same number of incoming records. A moves to a different literal
        // slot, then disappears and must be allocated by stable itself.
        for (const next of [edit("B", "A"), edit("B", "C")]) {
            assert.equal(next.ir, first.ir);
            assert.equal(next.status, "miss");
        }
        const shifted = edit("B", "C", " ");
        assert.notEqual(shifted.ir, first.ir);
        assert.equal(shifted.status, "miss");
        for (const unit of build("win32-x64", { strategy: 2 }).values())
            assert.equal(unit.status, "miss");
    }));

test("emission misses share live bytes only with the designated snapshot writer", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const fn = compileToIR("console.log(1)").functions[0]!;
        const bytes = new Uint8Array([0x90, 0xc3]);
        const run = (store: StageCache) => {
            const state: EmissionState = {
                fragments: [],
                functions: [],
                sources: new Map(),
                literals: new Map(),
                realmCodeTables: new Set(),
            };
            cachedEmission(
                { ...cache, store },
                { target: "win32-x64", runtimeABI: "test" },
                fn,
                state,
                {},
                () => {
                    state.fragments.push({
                        name: fn.id,
                        section: ".text",
                        bytes,
                        symbols: { [fn.id]: 0 },
                        fixups: [],
                    });
                },
            );
        };
        let writes = 0;
        const set: StageCache["set"] = (_request, value) => {
            const fragment = (value as ApplicationEmission).fragments[0]!;
            if (writes++ === 0) assert.equal(fragment.bytes, bytes);
            else fragment.bytes.fill(0);
            return false;
        };
        const store = { ...cache.store, set, snapshotWriter: set };
        Object.defineProperty(set, "call", {
            value: () => assert.fail("wrong snapshot callback"),
        });
        run(store);
        run({ ...store, set: set.bind(store) });
        assert.equal(writes, 2);
        assert.deepEqual([...bytes], [0x90, 0xc3]);
    }));

test("an undeclared source lookup cannot publish a projected fragment", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        let writes = 0;
        const store: StageCache = {
            ...cache.store,
            set() {
                writes++;
                return false;
            },
        };
        cachedEmission(
            { ...cache, store },
            { target: "win32-x64", runtimeABI: "test" },
            compileToIR("console.log(1)").functions[0]!,
            {
                fragments: [],
                functions: [],
                sources: new Map(),
                literals: new Map(),
                realmCodeTables: new Set(),
                sourceRange: () => "sourceRange.1",
            },
            {},
            (resolveSource) => {
                assert.equal(
                    resolveSource!({ source: "other", start: 0, end: 5 }),
                    "sourceRange.1",
                );
            },
        );
        assert.equal(writes, 0);
    }));

test("replay rejects foreign source contributions, colliding symbols and empty label intervals", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const writer: StageCache = {
            ...cache.store,
            set(request, value) {
                // Store malformed transactions with valid envelope hashes.
                const p = value as ApplicationEmission;
                if (p.sources.length) p.sources[0]![0] += "foreign";
                else if (p.functions[0]!.begin === "js.fn.0")
                    p.fragments[0]!.symbols["js.globals"] = 0;
                else p.labels.next = p.labels.first;
                return cache.store.set(request, p);
            },
        };
        const clean = image(source);
        assert.deepEqual(
            image(source, { emissionCache: { ...cache, store: writer } }),
            clean,
        );
        assert.deepEqual(image(source, { emissionCache: cache }), clean);
        const stats = () => cache.store.statistics()["emitted-fragments"];
        assert.equal(stats().reasons["payload-invalid"], 3);
        assert.deepEqual(image(source, { emissionCache: cache }), clean);
        assert.equal(stats().hits, 3);
    }));

for (const field of [
    "functions",
    "savedRegisters",
    "pushedRegisters",
    "literals",
    "sources",
    "realmCodeTables",
] as const)
    test(`emission replay rejects sparse ${field}`, () =>
        fixture((root) => {
            const cache = cacheAt(root);
            const writer: StageCache = {
                ...cache.store,
                set(request, value) {
                    const p = value as ApplicationEmission;
                    const fn = p.functions[0]!;
                    if (field === "functions") delete p.functions[0];
                    else if (field === "savedRegisters")
                        fn.savedRegisters.length++;
                    else if (field === "pushedRegisters")
                        (fn.pushedRegisters ??= []).length++;
                    else p[field].length++;
                    return cache.store.set(request, p);
                },
            };
            const run = (store: StageCache = cache.store) =>
                image('console.log("test")', {
                    emissionCache: { ...cache, store },
                });
            const cold = run(writer);
            const stats = () => cache.store.statistics()["emitted-fragments"];
            const rebuilt = run();
            assert.equal(stats().reasons["payload-invalid"], 1);
            assert.equal(stats().hits, 0);
            assert.deepEqual(rebuilt, cold);
            assert.deepEqual(run(), cold);
            assert.equal(stats().hits, 1);
        }));

test("a relocated fragment followed by a miss preserves the next allocation key", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const name = "replayOnlyMarker740";
        const program = source.replace(
            "function add(",
            "function " + name + "(",
        );
        const cold = image(program, { emissionCache: cache });
        const empty = cacheAt(join(root, "empty"));
        const events: string[] = [];
        const added: string[] = [];
        let relocated = false;
        const reader: StageCache = {
            ...cache.store,
            get(request, validate) {
                // Force just the second lookup to miss. Later hits must
                // still match the allocation prefix of the original image.
                const store = events.length === 1 ? empty.store : cache.store;
                const found = store.get(request, validate);
                if (!events.length && found.status === "hit") {
                    const first = found.value as ApplicationEmission;
                    relocated =
                        first.labels.first !== assemblerSerial() &&
                        first.literals.length > 0;
                }
                events.push(found.status);
                return found;
            },
            set(_request, payload) {
                const { literals } = payload as ApplicationEmission;
                added.push(...literals.map(([key]) => key));
                return false;
            },
        };
        const mixed = image(program, {
            emissionCache: { ...cache, store: reader, freshReader: reader.get },
        });
        assert.ok(relocated, "first hit must relocate and replay allocations");
        assert.deepEqual(events, ["hit", "miss", "hit"]);
        assert.deepEqual(
            added,
            [name],
            "only the miss contributes its new literal",
        );
        assert.deepEqual(mixed, cold);
    }));

test("fragment keys bound shared context size and partition source names", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const longName = "/" + "context".repeat(1024) + ".js";
        const build = (fileName: string) =>
            image(source, { emissionCache: cache, fileName });
        const stats = () => cache.store.statistics()["emitted-fragments"];
        const first = build(longName);
        assert.deepEqual(build(longName), first);
        const warm = stats();
        assert.ok(warm.hits > 1);
        const before = warm.bytesRead.cache;
        const changed = build("/other.js");
        assert.equal(stats().hits, warm.hits);
        assert.deepEqual(changed, image(source, { fileName: "/other.js" }));
        const start = stats().bytesRead.cache;
        assert.deepEqual(build("/other.js"), changed);
        const short = stats().bytesRead.cache - start;
        assert.ok(
            before <= short + 1024,
            `fragment reads grew from ${short} to ${before}`,
        );
    }));

test("effective machine, ABI and profile identities partition fragments without reparsing", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const build = (
            identity: NonNullable<CompileOptions["optimizationIdentity"]>,
        ) =>
            image(source, {
                frontendCache: cache,
                emissionCache: cache,
                optimizationIdentity: identity,
            });
        const first = build({
            runtimeABI: "abi-a",
            profileIdentity: "profile-a",
            assumptions: { mode: "a" },
        });
        const before = cache.store.statistics();
        const second = build({
            runtimeABI: "abi-b",
            profileIdentity: "profile-b",
            assumptions: { mode: "b" },
        });
        const after = cache.store.statistics();
        assert.equal(after.parsing.misses, before.parsing.misses);
        assert.ok(after.parsing.hits > before.parsing.hits);
        assert.ok(
            after["emitted-fragments"].misses >
                before["emitted-fragments"].misses,
        );
        assert.deepEqual(second, first);
        assert.deepEqual(
            build({
                runtimeABI: "abi-b",
                profileIdentity: "profile-b",
                assumptions: { mode: "b" },
            }),
            second,
        );
    }));

test("effective GC and property-cache machine settings never reuse incompatible fragments", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        let previous: Uint8Array | undefined;
        for (const gcStress of [false, true]) {
            const propertyCache = {
                strategy: gcStress ? (8 as const) : (2 as const),
            };
            const options = {
                gcStress,
                propertyCache,
                frontendCache: cache,
                emissionCache: cache,
            };
            const compiled = image(source, options);
            assert.deepEqual(
                compiled,
                image(source, { gcStress, propertyCache }),
            );
            assert.deepEqual(image(source, options), compiled);
            if (previous) assert.notDeepEqual(compiled, previous);
            previous = compiled;
        }
        assert.ok(cache.store.statistics()["emitted-fragments"].hits > 0);
    }));

test("direct assembler hooks bypass base and application reuse without suppressing observer effects", () =>
    fixture((root) => {
        const cache = cacheAt(root),
            events: string[] = [];
        const options = {
            emissionCache: cache,
            onBaseImage: (event: string) => events.push(event),
        };
        const clean = image(source, options);
        const before = cache.store.statistics()["emitted-fragments"];
        let calls = 0;
        setCallCounter(() => {
            calls++;
            return undefined;
        });
        try {
            assert.deepEqual(image(source, options), clean);
        } finally {
            setCallCounter(undefined);
        }
        const after = cache.store.statistics()["emitted-fragments"];
        assert.ok(calls > 0);
        assert.equal(after.hits, before.hits);
        assert.ok(after.reasons.instrumentation);
        assert.equal(events.at(-1), "bypass");
    }));

test("emission explicitly bypasses instrumentation, agents and targets without a replay contract", () =>
    fixture((root) => {
        for (const options of [
            { printAsm: true },
            { callStats: true },
            { coverage: { directory: root, url: "file:///app.js" } },
            { target: "linux-arm64" as const },
            { target: "darwin-x64" as const },
            { agents: ["console.log(1)"] },
        ]) {
            const cache = cacheAt(root);
            image("console.log(1)", { ...options, emissionCache: cache });
            const stats = cache.store.statistics()["emitted-fragments"];
            assert.ok(stats.bypasses > 0);
            assert.equal(stats.hits + stats.misses, 0);
            assert.ok(
                Object.keys(stats.reasons).some((reason) =>
                    [
                        "instrumentation",
                        "unsupported-target",
                        "agent-program",
                    ].includes(reason),
                ),
            );
        }
    }));

test("GC profiling bypasses application fragment reuse and preserves unprofiled hits", () =>
    fixture((root) => {
        const cache = cacheAt(root);
        const options = {
            fileName: join(root, "app.js"),
            emissionCache: cache,
        };
        const plain = image(source, options);
        const before = cache.store.statistics()["emitted-fragments"];
        const gcProfile = join(root, "profile.bin");
        const profiled = image(source, { ...options, gcProfile });
        assert.deepEqual(
            profiled,
            image(source, { fileName: options.fileName, gcProfile }),
        );
        const after = cache.store.statistics()["emitted-fragments"];
        assert.equal(after.hits, before.hits);
        assert.equal(after.misses, before.misses);
        assert.ok(after.reasons.instrumentation);
        assert.notDeepEqual(profiled, plain);
        assert.deepEqual(image(source, options), plain);
        assert.ok(
            cache.store.statistics()["emitted-fragments"].hits > after.hits,
        );
    }));

interface Report {
    kind: string;
    version: number;
    stages: Record<
        CacheStage,
        StageStatistics & { memoryHits?: number; diskHits?: number }
    >;
    evidenceBytesRead: number;
    cleanup?: { scanned: number; removed: number };
}
function cli(
    root: string,
    target = "win32-x64",
    env: Record<string, string> = {},
    extra: string[] = [],
) {
    const output = join(root, "app.image");
    const child = spawnSync(
        process.execPath,
        [
            "dist/cli.js",
            "build",
            join(root, "entry.mjs"),
            "-o",
            output,
            "--target",
            target,
            "--cache-stats",
            ...extra,
        ],
        {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60_000,
            env: {
                ...process.env,
                NONA_CACHE_DIR: join(root, "cache"),
                NONA_NO_INLINE: "1",
                ...env,
            },
        },
    );
    assert.equal(child.status, 0, child.stderr);
    const report = JSON.parse(child.stderr.trim()) as Report;
    assert.equal(report.kind, "nona-cache-statistics");
    assert.equal(report.version, 1);
    return { report, bytes: readFileSync(output) };
}
function project(root: string) {
    writeFileSync(
        join(root, "entry.mjs"),
        'import {stable} from "./stable.mjs";import {leaf} from "./leaf.mjs";console.log(stable(2),leaf());',
    );
    writeFileSync(
        join(root, "stable.mjs"),
        "export function stable(x){return x+3;}",
    );
    writeFileSync(join(root, "leaf.mjs"), "export function leaf(){return 1;}");
}

test("CLI persists all stages, separates actual disk-base reuse, and keeps mixed rebuilds deterministic", () =>
    fixture((root) => {
        project(root);
        for (const target of ["win32-x64", "linux-x64"]) {
            const cold = cli(root, target),
                warm = cli(root, target);
            assert.deepEqual(warm.bytes, cold.bytes);
            for (const stage of [
                "parsing",
                "binding",
                "lowering",
                "optimization",
                "emitted-fragments",
            ] as const) {
                assert.ok(warm.report.stages[stage].hits > 0, stage);
                assert.equal(warm.report.stages[stage].misses, 0, stage);
            }
            assert.equal(warm.report.stages["runtime-base"].diskHits, 1);
            assert.equal(warm.report.stages["runtime-base"].memoryHits, 0);
            assert.ok(warm.report.stages["runtime-base"].bytesRead.cache > 0);
            assert.ok(warm.report.evidenceBytesRead > 0);
            writeFileSync(
                join(root, "leaf.mjs"),
                "export function leaf(){return 2;}",
            );
            const edited = cli(root, target),
                fragments = edited.report.stages["emitted-fragments"];
            assert.ok(
                fragments.hits > 0 && fragments.misses > 0,
                JSON.stringify(fragments),
            );
            if (target === "win32-x64")
                assert.ok(
                    edited.report.stages.parsing.reasons["source-changed"],
                );
            const clean = cli(root, target, { NONA_CACHE: "0" });
            assert.deepEqual(edited.bytes, clean.bytes);
            writeFileSync(
                join(root, "leaf.mjs"),
                "export function leaf(){return 1;}",
            );
        }
    }));

test("fresh processes partition actual register-loop and liveness assumptions in base and application images", () =>
    fixture((root) => {
        project(root);
        writeFileSync(
            join(root, "leaf.mjs"),
            "export function leaf(){let n=0;for(let i=0;i<20;i++)n+=i;return n;}",
        );
        const normal = cli(root, "linux-x64", {
            NONA_PINNED_LOCALS: "256",
            NONA_REGISTER_LOOPS: "on",
        });
        const settings = {
            NONA_PINNED_LOCALS: "0",
            NONA_REGISTER_LOOPS: "off",
        };
        const changed = cli(root, "linux-x64", settings);
        assert.equal(changed.report.stages["runtime-base"].diskHits, 0);
        assert.equal(changed.report.stages["emitted-fragments"].hits, 0);
        assert.ok(changed.report.stages.parsing.hits > 0);
        assert.ok(
            changed.report.stages["emitted-fragments"].reasons[
                "assumptions-changed"
            ],
        );
        assert.deepEqual(
            changed.bytes,
            cli(root, "linux-x64", { ...settings, NONA_CACHE: "0" }).bytes,
        );
        assert.deepEqual(changed.bytes, cli(root, "linux-x64", settings).bytes);
        assert.notDeepEqual(changed.bytes, normal.bytes);
    }));

test("CLI disabled or unwritable storage is harmless and cleanup/stats are opt-in", () =>
    fixture((root) => {
        project(root);
        const disabled = cli(root, "linux-x64", { NONA_CACHE: "0" }, [
            "--cache-cleanup",
        ]);
        assert.equal(disabled.report.stages["emitted-fragments"].hits, 0);
        assert.ok(disabled.report.stages["emitted-fragments"].reasons.disabled);
        assert.equal(disabled.report.cleanup?.scanned, 0);
        assert.ok(!readdirSync(root).includes("cache"));
        const blocked = join(root, "blocked");
        writeFileSync(blocked, "a file");
        const inaccessible = cli(root, "linux-x64", {
            NONA_CACHE_DIR: blocked,
        });
        assert.deepEqual(inaccessible.bytes, disabled.bytes);
        assert.ok(inaccessible.report.stages.parsing.reasons.inaccessible);
        const warm = cli(root, "linux-x64", {}, ["--cache-cleanup"]);
        assert.ok(warm.report.cleanup!.scanned <= 512);
        assert.ok(warm.report.cleanup!.removed <= 64);
        const quiet = spawnSync(
            process.execPath,
            [
                "dist/cli.js",
                "build",
                join(root, "entry.mjs"),
                "-o",
                join(root, "quiet"),
                "--target",
                "linux-x64",
            ],
            {
                encoding: "utf8",
                windowsHide: true,
                env: { ...process.env, NONA_CACHE: "0" },
            },
        );
        assert.equal(quiet.status, 0, quiet.stderr);
        assert.equal(quiet.stderr, "");
    }));

test("CLI rejects corrupt envelopes, incompatible schemas and invalid stage payloads, then repairs them", () =>
    fixture((root) => {
        project(root);
        const clean = cli(root).bytes;
        const stages = [
            "parsing",
            "resolution",
            "binding",
            "lowering",
            "optimization",
            "emitted-fragments",
        ] as const;
        for (const mode of [
            "corrupt",
            "incompatible",
            "payload-invalid",
        ] as const) {
            for (const stage of stages) {
                const directory = join(root, "cache", "stages-v1", stage);
                for (const name of readdirSync(directory).filter((name) =>
                    name.endsWith(".entry"),
                )) {
                    const entry = join(directory, name, "entry.json");
                    const envelope = JSON.parse(readFileSync(entry, "utf8"));
                    if (envelope.magic !== "NONASTAGE") continue; // Diagnostic history is independent.
                    if (mode === "corrupt") writeFileSync(entry, "{");
                    else {
                        if (mode === "incompatible") envelope.schema = -1;
                        else {
                            let value: unknown = null;
                            if (stage === "emitted-fragments") {
                                const emission = decodeStageValue(
                                    envelope.payload,
                                ) as { functions: unknown[] };
                                emission.functions = [{ begin: "invalid" }];
                                value = emission;
                            }
                            envelope.payload = encodeStageValue(value);
                            envelope.digest = sourceContentHash(
                                envelope.payload,
                            );
                        }
                        writeFileSync(entry, JSON.stringify(envelope));
                    }
                }
            }
            const rebuilt = cli(root);
            assert.deepEqual(rebuilt.bytes, clean);
            for (const stage of stages) {
                const stats = rebuilt.report.stages[stage];
                assert.ok(
                    stats.reasons[mode] ||
                        (stage === "resolution" &&
                            stats.reasons["resolution-changed"]),
                    stage + ":" + mode,
                );
            }
            const repaired = cli(root);
            for (const stage of stages)
                assert.equal(repaired.report.stages[stage].misses, 0, stage);
        }
    }));

// The owner's machine runs one compiler at a time. Hosted CI exercises actual
// process races; the fixtures are intentionally small and use only two writers.
test(
    "concurrent CLI processes publish complete deterministic stage entries",
    { skip: !process.env.CI },
    async () => {
        mkdirSync("work", { recursive: true });
        const root = mkdtempSync(resolve("work", "incremental-emission-race-"));
        const children: ReturnType<typeof spawn>[] = [];
        try {
            project(root);
            const run = (name: string) =>
                new Promise<void>((resolveRun, reject) => {
                    const child = spawn(
                        process.execPath,
                        [
                            "dist/cli.js",
                            "build",
                            join(root, "entry.mjs"),
                            "-o",
                            join(root, name),
                            "--target",
                            "linux-x64",
                        ],
                        {
                            windowsHide: true,
                            env: {
                                ...process.env,
                                NONA_CACHE_DIR: join(root, "cache"),
                                NONA_NO_INLINE: "1",
                            },
                            stdio: ["ignore", "ignore", "pipe"],
                            timeout: 60_000,
                        },
                    );
                    children.push(child);
                    let error = "";
                    child.stderr!.on("data", (data) => {
                        error += data;
                    });
                    child.on("error", reject);
                    child.on("close", (code) =>
                        code === 0
                            ? resolveRun()
                            : reject(Error(error || String(code))),
                    );
                });
            await Promise.all([run("a"), run("b")]);
            assert.deepEqual(
                readFileSync(join(root, "a")),
                readFileSync(join(root, "b")),
            );
            const warm = cli(root, "linux-x64");
            assert.ok(warm.report.stages["emitted-fragments"].hits > 0);
            assert.deepEqual(warm.bytes, readFileSync(join(root, "a")));
        } finally {
            await Promise.allSettled(
                children.map((child) => {
                    if (child.exitCode !== null || child.signalCode !== null)
                        return Promise.resolve();
                    return new Promise<void>((resolveExit) => {
                        child.once("close", () => resolveExit());
                        child.kill();
                    });
                }),
            );
            rmSync(root, { recursive: true, force: true });
        }
    },
);
