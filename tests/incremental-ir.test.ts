import { test } from "node:test";
import assert from "node:assert/strict";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { compile, compileModuleToIR, compileToIR } from "../src/compiler.js";
import { sourceContentHash } from "../src/incremental-cache-keys.js";
import { fileStageCache } from "../src/incremental-cache-store.js";
import type { StageCache, StageStatistics } from "../src/incremental-cache.js";
import type { FrontendCache } from "../src/frontend/parse-cache.js";
import { cloneFrontendValue } from "../src/frontend/parse-cache.js";
import type { FunctionIR, ModuleIR } from "../src/ir/model.js";
import { validFunctionIR } from "../src/ir/validate-cache.js";
import { cachedLowering, cachedOptimization } from "../src/ir/stage-cache.js";
import { requireHostTarget } from "../src/target.js";

const compiler = { version: "test", build: "incremental-ir-test" };
function fixture(run: (root: string, cache: FrontendCache) => void) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work", "incremental-ir-"));
    try {
        run(root, {
            store: fileStageCache({ directory: join(root, "cache") }),
            compiler,
            hash: sourceContentHash,
        });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const childSource = `
import {compile} from ${JSON.stringify(new URL("../src/compiler.js", import.meta.url).href)};
import {fileStageCache} from ${JSON.stringify(new URL("../src/incremental-cache-store.js", import.meta.url).href)};
import {sourceContentHash} from ${JSON.stringify(new URL("../src/incremental-cache-keys.js", import.meta.url).href)};
import {readFileSync,writeFileSync} from 'node:fs';
const config=JSON.parse(process.argv[1]);
const store=fileStageCache({directory:config.cache,enabled:config.enabled});
const result=compile(readFileSync(config.fileName,'utf8'),{
    fileName:config.fileName, target:config.target, module:true, frontendCache:{store,compiler:${JSON.stringify(compiler)},hash:sourceContentHash},
    optimizationIdentity:{runtimeABI:config.abi??'nona-native-v1',profileIdentity:config.profile??null},
    conditions:config.conditions, gcStress:config.gcStress
});
if(!result.ok) throw Error(JSON.stringify(result));
writeFileSync(config.output,result.image);
console.log(JSON.stringify(store.statistics()));
`;
type BuildOptions = {
    enabled?: boolean;
    profile?: string;
    abi?: string;
    target?: string;
    inline?: boolean;
    pinned?: string;
    conditions?: string[];
    gcStress?: boolean;
};
function build(root: string, options: BuildOptions = {}) {
    const output = join(
        root,
        "image" + (process.platform === "win32" ? ".exe" : ""),
    );
    const result = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            childSource,
            JSON.stringify({
                fileName: join(root, "entry.mjs"),
                output,
                cache: join(root, "cache"),
                target: requireHostTarget(),
                ...options,
            }),
        ],
        {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60_000,
            env: {
                ...process.env,
                NONA_NO_INLINE: options.inline === false ? "1" : "",
                NONA_PINNED_LOCALS: options.pinned ?? "256",
            },
        },
    );
    assert.equal(result.status, 0, result.stderr);
    return {
        image: readFileSync(output),
        output,
        stats: JSON.parse(result.stdout!) as Record<
            "parsing" | "lowering" | "optimization",
            StageStatistics
        >,
    };
}
function execute(output: string) {
    chmodSync(output, 0o755);
    const result = spawnSync(output, [], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 30_000,
    });
    assert.equal(
        result.status,
        0,
        result.stderr || result.error?.message || "native execution failed",
    );
    return result.stdout;
}
function graph(root: string) {
    writeFileSync(
        join(root, "entry.mjs"),
        'import {make} from "./shared.mjs"; import {leaf} from "./leaf.mjs"; import {stable} from "./stable.mjs"; console.log(make()(leaf),stable());',
    );
    writeFileSync(
        join(root, "core.mjs"),
        'console.log("core"); export const core=3;',
    );
    writeFileSync(
        join(root, "shared.mjs"),
        'import {core} from "./core.mjs"; console.log("shared"); export function make(){let captured=core; return x=>captured+x;}',
    );
    writeFileSync(
        join(root, "leaf.mjs"),
        'import {core} from "./core.mjs"; console.log("leaf"); export const leaf=core+1;',
    );
    writeFileSync(
        join(root, "stable.mjs"),
        'console.log("stable"); function tag(s){return s[0];} export function stable(){return tag`stable`;}',
    );
}
function compareClean(root: string, options: BuildOptions = {}) {
    const cached = build(root, options),
        behavior = execute(cached.output);
    const oracle = spawnSync(
        process.execPath,
        [
            ...(options.conditions ?? []).map(
                (condition) => `--conditions=${condition}`,
            ),
            join(root, "entry.mjs"),
        ],
        { encoding: "utf8", windowsHide: true, timeout: 30_000 },
    );
    assert.equal(oracle.status, 0, oracle.stderr);
    assert.equal(behavior, oracle.stdout);
    const clean = build(root, { ...options, enabled: false });
    assert.deepEqual(cached.image, clean.image);
    assert.equal(execute(clean.output), behavior);
    assert.equal(clean.stats.lowering.hits, 0);
    assert.equal(clean.stats.optimization.hits, 0);
    return { ...cached, behavior };
}

test("fresh processes reuse lowering and optimization through leaf, shared, export and layout edits", () =>
    fixture((root) => {
        graph(root);
        const cold = compareClean(root);
        assert.equal(cold.behavior, "core\nshared\nleaf\nstable\n7 stable\n");
        const unchanged = compareClean(root);
        assert.deepEqual(unchanged.image, cold.image);
        assert.ok(unchanged.stats.lowering.hits > 0);
        assert.equal(unchanged.stats.lowering.misses, 0);
        assert.ok(unchanged.stats.optimization.hits > 0);
        assert.equal(unchanged.stats.optimization.misses, 0);
        assert.ok(unchanged.stats.lowering.bytesRead.cache > 0);
        assert.ok(unchanged.stats.optimization.bytesRead.cache > 0);
        assert.equal(
            compareClean(root, { gcStress: true }).behavior,
            cold.behavior,
        );
        writeFileSync(
            join(root, "leaf.mjs"),
            'import {core} from "./core.mjs"; console.log("leaf"); export const leaf=core+2;',
        );
        const leaf = compareClean(root);
        assert.ok(
            leaf.stats.lowering.hits > 0 && leaf.stats.lowering.misses > 0,
        );
        assert.ok(
            leaf.stats.optimization.hits > 0 &&
                leaf.stats.optimization.misses > 0,
        );
        assert.ok(leaf.behavior.endsWith("8 stable\n"));
        writeFileSync(
            join(root, "core.mjs"),
            'console.log("core"); export const core=5;',
        );
        const shared = compareClean(root);
        assert.ok(
            shared.stats.lowering.hits > 0 && shared.stats.lowering.misses > 0,
        );
        assert.ok(
            shared.stats.optimization.hits > 0 &&
                shared.stats.optimization.misses > 0,
        );
        assert.ok(shared.behavior.endsWith("12 stable\n"));
        writeFileSync(
            join(root, "core.mjs"),
            'console.log("core"); export const core=6; export const added=99;',
        );
        const exports = compareClean(root);
        assert.ok(exports.behavior.endsWith("14 stable\n"));
        const entry = readFileSync(join(root, "entry.mjs"), "utf8");
        writeFileSync(
            join(root, "extra.mjs"),
            'console.log("extra"); export function extra(){return 1;}',
        );
        writeFileSync(
            join(root, "entry.mjs"),
            'import "./extra.mjs"; ' + entry,
        );
        const inserted = compareClean(root);
        assert.ok(inserted.behavior.startsWith("extra\ncore\n"));
        assert.equal(compareClean(root).stats.lowering.misses, 0);
        writeFileSync(join(root, "entry.mjs"), entry);
        assert.equal(compareClean(root).behavior, exports.behavior);
    }));

test("lowering reuses unchanged consumers and getters across body edits and condition changes", () =>
    fixture((root, cache) => {
        const write = (name: string, text: string) =>
            writeFileSync(join(root, name), text);
        write(
            "package.json",
            '{"imports":{"#selected":{"alternate":"./leaf.mjs","default":"./shared.mjs"}}}',
        );
        write(
            "a.mjs",
            'import {value as shared} from "./shared.mjs"; import {value as leaf} from "./leaf.mjs"; export function a(){return shared()+leaf();}',
        );
        write(
            "b.mjs",
            'import {value as shared} from "./shared.mjs"; export function b(){return shared()+1;}',
        );
        const source =
            'import {a} from "./a.mjs"; import {b} from "./b.mjs"; import {value} from "#selected"; console.log(a(),b(),value());';
        const build = (conditions?: string[]) => {
            const options = {
                fileName: join(root, "entry.mjs"),
                module: true,
                target: "linux-x64" as const,
                conditions,
            };
            const before = cache.store.statistics().lowering;
            const cached = compile(source, {
                ...options,
                frontendCache: cache,
                emissionCache: cache,
            });
            const clean = compile(source, options);
            assert.ok(cached.ok && clean.ok);
            assert.deepEqual(cached.image, clean.image);
            const after = cache.store.statistics().lowering;
            const misses = after.misses - before.misses;
            assert.equal(after.hits - before.hits + misses, 18);
            return misses;
        };
        const leaf = "export function value(){return 7;}";
        const shared = "export function value(){return 3;}";
        write("leaf.mjs", leaf);
        write("shared.mjs", shared);
        assert.equal(build(), 18);
        assert.equal(build(), 0);
        // A wider literal also changes the span of the generated leaf getter.
        write("leaf.mjs", "export function value(){return 11;}");
        const leafEdit = build();
        write("leaf.mjs", leaf);
        write("shared.mjs", "export function value(){return 5;}");
        const sharedEdit = build();
        write("shared.mjs", shared);
        const conditions = build(["alternate"]);
        // Each exporter has a body, namespace, function and getter. Only
        // the entry's body and namespace see a different resolved import.
        assert.deepEqual(
            { leafEdit, sharedEdit, conditions },
            { leafEdit: 4, sharedEdit: 4, conditions: 2 },
        );
    }));

test("lowering tracks a re-export's slot, initialization check and resolved path", () =>
    fixture((root, cache) => {
        writeFileSync(join(root, "bridge.mjs"), 'export {value} from "#dep";');
        const run = (frontendCache?: FrontendCache) =>
            compileModuleToIR(
                'import {value} from "./bridge.mjs"; import * as ns from "./bridge.mjs"; console.log(read(value),ns.value);',
                join(root, "entry.mjs"),
                undefined,
                "function read(x){return x;}",
                "linux-x64",
                { inline: true },
                frontendCache,
            );
        const edit = (declaration: string, file = "dep.mjs") => {
            writeFileSync(
                join(root, "package.json"),
                JSON.stringify({ imports: { "#dep": "./" + file } }),
            );
            writeFileSync(join(root, file), declaration);
            const before = cache.store.statistics().lowering;
            assert.deepEqual(run(cache), run());
            return cache.store.statistics().lowering.hits - before.hits;
        };
        edit("var x=1,y=2; export {x as value};");
        // The named import and both synthetic getters must follow y.
        // Only the real script function can keep its old lowering.
        assert.equal(edit("var x=1,y=2; export {y as value};"), 1);
        // Keep the slot and require a temporal dead zone check.
        const lexical = "let x=1,y=2; export {y as value};";
        edit(lexical);
        // The direct resolution changes even though the slots stay the
        // same. The script function and the two entry producers still hit.
        assert.equal(edit(lexical, "other.mjs"), 3);
    }));

test("actual inlining, liveness and target assumptions partition optimized IR while parsing and lowering survive", () =>
    fixture((root) => {
        writeFileSync(
            join(root, "entry.mjs"),
            "export function add(a,b){return a+b;} export function work(n){return add(n,3);} console.log(work(4));",
        );
        const normal = compareClean(root);
        const noInline = compareClean(root, { inline: false });
        assert.notDeepEqual(normal.image, noInline.image);
        assert.equal(noInline.stats.parsing.misses, 0);
        assert.equal(noInline.stats.lowering.misses, 0);
        assert.ok(noInline.stats.optimization.misses > 0);
        const pinned = compareClean(root, { pinned: "0" });
        assert.equal(pinned.stats.parsing.misses, 0);
        assert.equal(pinned.stats.lowering.misses, 0);
        assert.ok(pinned.stats.optimization.misses > 0);
        const target =
            requireHostTarget() === "linux-x64" ? "win32-x64" : "linux-x64";
        const cross = build(root, { target });
        assert.deepEqual(
            cross.image,
            build(root, { target, enabled: false }).image,
        );
        assert.equal(cross.stats.parsing.misses, 0);
        assert.equal(cross.stats.lowering.misses, 0);
        assert.ok(cross.stats.optimization.misses > 0);
        const profile = compareClean(root, { profile: "effective-profile-A" });
        assert.equal(profile.stats.parsing.misses, 0);
        assert.equal(profile.stats.lowering.misses, 0);
        assert.ok(profile.stats.optimization.misses > 0);
        assert.equal(
            compareClean(root, { profile: "effective-profile-A" }).stats
                .optimization.misses,
            0,
        );
        const second = compareClean(root, { profile: "effective-profile-B" });
        assert.ok(second.stats.optimization.misses > 0);
        assert.deepEqual(second.image, normal.image);
        const abi = compareClean(root, { abi: "alternate-abi-identity" });
        assert.equal(abi.stats.lowering.misses, 0);
        assert.ok(abi.stats.optimization.misses > 0);
    }));

test("condition changes refresh optimized consumers and retain unrelated stage reuse", () =>
    fixture((root) => {
        const pkg = join(root, "node_modules", "pkg");
        mkdirSync(pkg, { recursive: true });
        writeFileSync(
            join(pkg, "package.json"),
            '{"exports":{"development":"./dev.mjs","default":"./prod.mjs"}}',
        );
        writeFileSync(join(pkg, "dev.mjs"), "export const value=2;");
        writeFileSync(join(pkg, "prod.mjs"), "export const value=1;");
        writeFileSync(
            join(root, "stable.mjs"),
            "export function stable(){return 5;}",
        );
        writeFileSync(
            join(root, "entry.mjs"),
            'import {value} from "pkg"; import {stable} from "./stable.mjs"; console.log(value,stable());',
        );
        assert.equal(compareClean(root).behavior, "1 5\n");
        const dev = compareClean(root, { conditions: ["development"] });
        assert.equal(dev.behavior, "2 5\n");
        assert.ok(
            dev.stats.lowering.hits > 0 && dev.stats.optimization.hits > 0,
        );
    }));

test("IR misses pass live graphs only to the exact synchronous snapshot writer", () =>
    fixture((_root, cache) => {
        assert.equal(cache.store.snapshotWriter, cache.store.set);
        const module = compileToIR("console.log(42)");
        const fn = module.functions[0]!;
        const identity = { target: requireHostTarget(), runtimeABI: "test" };
        const run = (store: StageCache) => {
            const frontend = { ...cache, store };
            cachedLowering(
                frontend,
                "context",
                "binding",
                fn.id,
                module.globalCount,
                { next: module.globalCount, ffi: [] },
                () => fn,
            );
            cachedOptimization(frontend, identity, fn, [], () => fn);
            cachedOptimization(
                frontend,
                identity,
                module,
                new Map(),
                () => module,
            );
        };
        let writes = 0;
        const set: StageCache["set"] = (request, value) => {
            if (request.stage === "lowering")
                assert.equal((value as { fn: FunctionIR }).fn, fn);
            else assert.equal(value, writes === 1 ? fn : module);
            writes++;
            return false;
        };
        const store = { ...cache.store, set, snapshotWriter: set };
        run(store);
        assert.equal(writes, 3);
        const retained: FunctionIR[] = [];
        run({
            ...store,
            set(request, value) {
                const ir = value as FunctionIR | ModuleIR | { fn: FunctionIR };
                retained.push(
                    "fn" in ir ? ir.fn : "id" in ir ? ir : ir.functions[0]!,
                );
                return cache.store.set(request, value);
            },
        });
        fn.blocks.length = 0;
        assert.equal(retained.length, 3);
        assert.ok(retained.every((copy) => copy.blocks.length > 0));
    }));

test("fresh disk IR hits transfer ownership only for the designated reader", () =>
    fixture((_root, cache) => {
        const fn = compileToIR("console.log(42)").functions[0]!;
        let decoded: unknown;
        const store: StageCache = {
            ...cache.store,
            get(request, validate) {
                const found = cache.store.get(request, validate);
                if (found.status === "hit") decoded = found.value;
                return found;
            },
        };
        const run = (reader: StageCache) =>
            cachedOptimization(
                { ...cache, store: reader, freshReader: store.get },
                { target: requireHostTarget(), runtimeABI: "test" },
                fn,
                [],
                () => fn,
            );
        run(store);
        const hit = run(store);
        assert.equal(hit, decoded);
        hit.blocks.length = 0;
        assert.deepEqual(run(store), fn);
        const wrapper: StageCache = { ...store, get: store.get.bind(store) };
        const copied = run(wrapper);
        assert.notEqual(copied, decoded);
        assert.deepEqual(copied, fn);
        let reads = 0;
        const switched = run({
            ...store,
            get get() {
                return reads++ === 0 ? wrapper.get : store.get;
            },
        });
        assert.notEqual(switched, decoded);
        assert.deepEqual(switched, fn);
        assert.equal(reads, 1);
        for (const enumerable of [true, false]) {
            let values = 0;
            const once = run({
                ...store,
                get(request, validate) {
                    const hit = store.get(request, validate);
                    if (hit.status !== "hit") return hit;
                    const result = {
                        status: hit.status,
                        key: hit.key,
                        get value() {
                            assert.equal(++values, 1);
                            return hit.value;
                        },
                    };
                    return Object.defineProperty(result, "status", {
                        enumerable,
                    });
                },
            });
            assert.equal(values, 1);
            assert.notEqual(once, decoded);
            assert.notEqual(once, fn);
            assert.deepEqual(once, fn);
        }
    }));

test("IR payload validation rejects malformed graphs and never shares mutable cache data", () =>
    fixture((root, cache) => {
        const source =
            "function outer(x){let y=x; return ()=>{try{return y+1;}catch(e){return 0;}};} console.log(outer(3)());";
        const run = (frontendCache = cache) =>
            compileToIR(
                source,
                undefined,
                undefined,
                requireHostTarget(),
                { inline: true },
                frontendCache,
            );
        const clean = compileToIR(source);
        const retained: unknown[] = [];
        const store = cache.store;
        const memory = new Map<string, unknown>();
        const sharing: StageCache = {
            ...store,
            get(request, validate) {
                const result = store.get(request, validate);
                if (result.status === "hit") {
                    if (!memory.has(result.key))
                        memory.set(result.key, result.value);
                    return {
                        ...result,
                        value: memory.get(result.key) as never,
                    };
                }
                return result;
            },
            set(request, value) {
                retained.push(value);
                return store.set(request, value);
            },
        };
        const frontendCache = { ...cache, store: sharing };
        assert.deepEqual(run(frontendCache), clean);
        assert.deepEqual(run(frontendCache), clean);
        const snapshot = cloneFrontendValue([...memory.values(), ...retained]);
        const restored = run(frontendCache);
        restored.functions[0]!.blocks[0]!.operations.length = 0;
        assert.deepEqual([...memory.values(), ...retained], snapshot);
        assert.deepEqual(run(frontendCache), clean);
        for (const fn of clean.functions) assert.ok(validFunctionIR(fn), fn.id);
        const malformed = cloneFrontendValue(clean.functions[0]!);
        malformed.blocks[0]!.terminator = { kind: "jump", target: 9999 };
        assert.equal(validFunctionIR(malformed), false);
        const badCache = {
            ...cache,
            store: {
                ...store,
                set(request, value) {
                    if (request.stage === "lowering")
                        (
                            value as { fn: FunctionIR }
                        ).fn.blocks[0]!.operations.push({
                            kind: "copy",
                            dest: 99999,
                            source: 0,
                        });
                    if (request.stage === "optimization") {
                        const p = value as FunctionIR | ModuleIR;
                        ("id" in p ? p : p.functions[0]!).slotCount = -1;
                    }
                    return store.set(request, value);
                },
            } as StageCache,
        };
        // Use a distinct source so writes reach the corrupting adapter.
        const corruptedSource = source + "console.log(5);";
        const build = (frontendCache: FrontendCache | undefined) =>
            compileToIR(
                corruptedSource,
                undefined,
                undefined,
                requireHostTarget(),
                { inline: true },
                frontendCache,
            );
        build(badCache);
        assert.deepEqual(build(cache), build(undefined));
        assert.ok(store.statistics().lowering.reasons["payload-invalid"]! > 0);
        assert.ok(
            store.statistics().optimization.reasons["payload-invalid"]! > 0,
        );
    }));

for (const field of ["parameters", "keys", "loop blocks"] as const)
    test(`IR replay rejects sparse ${field} in a function`, () => {
        const fn = compileToIR(
            field === "loop blocks"
                ? "function f(){let s=0;for(let i=0;i<100;i++)s+=i;return s;}"
                : "function f(n){return {arg:arguments[0]};}",
        ).functions[1]!;
        assert.ok(validFunctionIR(fn));
        const ops = fn.blocks.flatMap((b) => b.operations);
        const entries =
            field === "parameters"
                ? ops.find((op) => op.kind === "newArguments")!.parameters
                : field === "keys"
                  ? ops.find((op) => op.kind === "newObject")!.keys!
                  : fn.representations![0]!.blocks;
        entries.length++;
        assert.equal(validFunctionIR(fn), false);
    });

for (const [stage, field] of [
    ["lowering", "ffi"],
    ["optimization", "functions"],
] as const)
    test(`IR replay rejects sparse ${field} in ${stage}`, () =>
        fixture((root, cache) => {
            const run = (frontendCache?: FrontendCache) =>
                compileModuleToIR(
                    'import {define} from "nona:ffi"; export const tick=define("KERNEL32.dll","GetTickCount","u32()");',
                    join(root, "entry.mjs"),
                    undefined,
                    "",
                    "win32-x64",
                    { inline: true },
                    frontendCache,
                );
            const writer: StageCache = {
                ...cache.store,
                set(request, value) {
                    if (request.stage === stage) {
                        const entries = (value as Partial<ModuleIR>)[field];
                        if (entries?.length) delete entries[0];
                    }
                    return cache.store.set(request, value);
                },
            };
            const clean = run();
            assert.deepEqual(run({ ...cache, store: writer }), clean);
            const rebuilt = run(cache);
            const before = cache.store.statistics()[stage];
            assert.equal(before.reasons["payload-invalid"], 1);
            assert.deepEqual(rebuilt, clean);
            assert.deepEqual(run(cache), clean);
            const after = cache.store.statistics()[stage];
            assert.equal(after.misses, before.misses);
            assert.ok(after.hits > before.hits);
        }));

test("template and FFI allocation replay preserves deterministic assembly", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "ffi.mjs"),
            'import {define} from "nona:ffi"; export const first=define("KERNEL32.dll","GetTickCount","u32()"); export const duplicate=define("kernel32.DLL","GetTickCount","u32()");',
        );
        const fileName = join(root, "entry.mjs");
        let source =
            'import {first,duplicate} from "./ffi.mjs"; function tag(s){return s;} function f(){return tag`a`;} export {f};';
        const run = (frontendCache?: FrontendCache) =>
            compileModuleToIR(
                source,
                fileName,
                undefined,
                "",
                "win32-x64",
                { inline: true },
                frontendCache,
            );
        run(cache);
        assert.deepEqual(run(cache), run());
        source =
            "function tag(s){return s;} tag`new`; " +
            source.replace("function tag(s){return s;}", "");
        const rebuilt = run(cache);
        assert.deepEqual(rebuilt, run());
        assert.deepEqual(run(cache), rebuilt);
        assert.equal(rebuilt.ffi?.length, 1);
        writeFileSync(fileName, source);
        const image = build(root, { target: "win32-x64" });
        assert.deepEqual(
            image.image,
            build(root, { target: "win32-x64", enabled: false }).image,
        );
    }));

test("restored optimized IR retains capture, direct-call, fusion and representation proofs", () =>
    fixture((_root, cache) => {
        const cases = [
            "function outer(x){let y=x;return ()=>y;} console.log(outer(2)());",
            "function outer(x){function get(){return y;} let y=x;return get;} console.log(outer(2)());",
            "function outer(x){let y=x;function get(){return y;} return get;} console.log(outer(2)());",
            "function add(a,b){return a+b;} function work(x){return add(x,1);} console.log(work(2));",
            "function add(a,b){return this.x+a+b;} function work(x){return add(x,1);} console.log(work(2));",
            "function pipeline(a){return a.map(x=>x*2).filter(x=>x%3===0).reduce((a,x)=>a+x,0);} console.log(pipeline([1,2,3]));",
            "let effect=0;function pipeline(a){return a.map(x=>(effect++,x*2)).filter(x=>x%3===0).reduce((a,x)=>a+x,0);} console.log(pipeline([1,2,3]),effect);",
            "function loop(a){let sum=0;for(let i=0;i<a.length;i++)sum+=a[i];return sum;} console.log(loop(new Int32Array([1,2])));",
            "class A{value(){return 3;}} class B extends A{value(){return super.value()+1;}} console.log(new B().value());",
            "function* values(){yield 1;yield 2;} async function f(){return await 3;} console.log(values().next().value);",
        ];
        for (const source of cases) {
            const run = (frontendCache?: FrontendCache) =>
                compileToIR(
                    source,
                    undefined,
                    undefined,
                    requireHostTarget(),
                    { inline: true },
                    frontendCache,
                );
            const clean = run();
            run(cache);
            const before = cache.store.statistics();
            const restored = run(cache);
            assert.deepEqual(restored, clean);
            assert.equal(
                cache.store.statistics().lowering.misses,
                before.lowering.misses,
            );
            assert.equal(
                cache.store.statistics().optimization.misses,
                before.optimization.misses,
            );
            for (const fn of restored.functions)
                assert.ok(validFunctionIR(fn), fn.id + ": " + source);
        }
    }));

test("effective default backend controls produce valid reusable optimized keys", () =>
    fixture((root, cache) => {
        const source = "const value={x:2}; console.log(value.x);";
        const options = {
            fileName: join(root, "entry.mjs"),
            module: true,
            target: requireHostTarget(),
            frontendCache: cache,
        };
        const initial = compile(source, options);
        assert.ok(initial.ok, JSON.stringify(initial));
        const before = cache.store.statistics();
        const explicit = compile(source, {
            ...options,
            propertyCache: { strategy: undefined, diagnostics: undefined },
        });
        assert.ok(explicit.ok, JSON.stringify(explicit));
        assert.deepEqual(explicit.image, initial.image);
        assert.equal(
            cache.store.statistics().lowering.misses,
            before.lowering.misses,
        );
        assert.equal(
            cache.store.statistics().optimization.misses,
            before.optimization.misses,
        );
    }));
