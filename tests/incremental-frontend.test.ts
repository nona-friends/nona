import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
    readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { compile, modulePath, nodeModuleHost } from "../src/compiler.js";
import { fileStageCache } from "../src/incremental-cache-store.js";
import { sourceContentHash } from "../src/incremental-cache-keys.js";
import {
    NodeResolver,
    type NodeFileSystem,
    type ResolutionProbe,
} from "../src/frontend/node-resolution.js";
import {
    computedSyntax,
    parseSource,
    type FrontendCache,
} from "../src/frontend/parse-cache.js";
import {
    collectSourceUsage,
    computedMembers,
} from "../src/frontend/link-usage.js";
import { loadModuleGraph } from "../src/frontend/modules.js";
import { withBuiltinModules } from "../src/frontend/builtin-modules.js";
import { pruneBuiltinModules } from "../src/frontend/builtin-pruning.js";
import { bind } from "../src/frontend/binder.js";
import type {
    BoundProgram,
    LocalModuleBinding,
} from "../src/frontend/bound.js";
import { lower } from "../src/ir/lower.js";
import { indexLoweringInputs, loweringContext } from "../src/ir/stage-cache.js";
import { decodeStageValue } from "../src/incremental-cache-codec.js";

const compiler = { version: "test", build: "frontend-test-build" };

function fixture(run: (root: string, cache: FrontendCache) => void) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work", "frontend-"));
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

function image(
    source: string,
    fileName: string,
    frontendCache?: FrontendCache,
    conditions?: string[],
) {
    const result = compile(source, {
        fileName,
        target: "linux-x64",
        frontendCache,
        conditions,
        reportLink: true,
    });
    assert.ok(result.ok, JSON.stringify(result));
    return result;
}

test("unchanged frontend builds reuse parsing and resolution with identical images", () => {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work", "frontend-"));
    try {
        const fileName = join(root, "entry.mjs");
        const source =
            'import { value } from "./leaf.mjs"; console.log(value);';
        writeFileSync(join(root, "leaf.mjs"), "export const value = 42;");
        const build = (enabled = true) => {
            const store = fileStageCache({
                directory: join(root, "cache"),
                enabled,
            });
            const cache = {
                store,
                compiler,
                hash(text: string) {
                    assert.ok(
                        enabled,
                        "disabled stages must not construct keys",
                    );
                    return sourceContentHash(text);
                },
            };
            const options = {
                fileName,
                target: "linux-x64" as const,
                module: true,
                frontendCache: cache,
                emissionCache: cache,
            };
            const result = compile(source, options);
            assert.ok(result.ok, JSON.stringify(result));
            return { image: result.image, stats: store.statistics() };
        };
        const cold = build();
        const warm = build();
        assert.ok(warm.stats.parsing.hits > 0);
        assert.equal(warm.stats.parsing.misses, 0);
        assert.ok(warm.stats.resolution.hits > 0);
        assert.equal(warm.stats.binding.hits, 2);
        assert.equal(warm.stats.binding.misses, 0);
        assert.deepEqual(warm.image, cold.image);
        const disabled = build(false);
        assert.deepEqual(disabled.image, cold.image);
        assert.equal(disabled.stats.binding.hits, 0);
        assert.equal(disabled.stats.binding.bypasses, 2);
        for (const stage of [
            "parsing",
            "resolution",
            "binding",
            "lowering",
            "optimization",
            "emitted-fragments",
        ] as const) {
            assert.ok(disabled.stats[stage].reasons.disabled, stage);
            assert.equal(disabled.stats[stage].bytesRead.cache, 0, stage);
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("fresh compiler processes reuse persisted syntax, requests and resolutions", () =>
    fixture((root) => {
        writeFileSync(join(root, "leaf.mjs"), "export default 7;");
        const source = 'import value from "./leaf.mjs"; console.log(value);';
        const script = `
        import {compile} from ${JSON.stringify(new URL("../src/compiler.js", import.meta.url).href)};
        import {fileStageCache} from ${JSON.stringify(new URL("../src/incremental-cache-store.js", import.meta.url).href)};
        import {sourceContentHash} from ${JSON.stringify(new URL("../src/incremental-cache-keys.js", import.meta.url).href)};
        import {writeFileSync} from 'node:fs';
        const store = fileStageCache({directory: ${JSON.stringify(join(root, "cache"))}});
        const result = compile(${JSON.stringify(source)}, {fileName: ${JSON.stringify(join(root, "entry.mjs"))}, target:'linux-x64', frontendCache:{store, compiler:${JSON.stringify(compiler)}, hash:sourceContentHash}});
        if (!result.ok) throw Error(JSON.stringify(result));
        writeFileSync(process.argv[1], result.image);
        console.log(JSON.stringify(store.statistics()));
    `;
        const run = (name: string) => {
            const output = join(root, name);
            const child = spawnSync(
                process.execPath,
                ["--input-type=module", "-e", script, output],
                { encoding: "utf8" },
            );
            assert.equal(child.status, 0, child.stderr);
            return {
                stats: JSON.parse(child.stdout),
                image: readFileSync(output),
            };
        };
        const cold = run("cold"),
            warm = run("warm");
        assert.ok(cold.stats.parsing.misses > 0);
        assert.ok(warm.stats.parsing.hits > 0);
        assert.equal(warm.stats.parsing.misses, 0);
        assert.ok(warm.stats.resolution.hits > 0);
        assert.equal(warm.stats.binding.hits, 2);
        assert.equal(warm.stats.binding.misses, 0);
        assert.ok(warm.stats.parsing.bytesRead.source > 0);
        assert.ok(warm.stats.parsing.bytesRead.cache > 0);
        assert.deepEqual(warm.image, cold.image);
    }));

test("condition changes reuse direct paths but reselect package imports and self-references", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "package.json"),
            JSON.stringify({
                name: "app",
                exports: { debug: "./b.mjs", default: "./a.mjs" },
                imports: { "#mode": { debug: "./a.mjs", default: "./b.mjs" } },
            }),
        );
        writeFileSync(join(root, "a.mjs"), "export default 1;");
        writeFileSync(join(root, "b.mjs"), "export default 2;");
        const file = join(root, "entry.mjs");
        const source = `import a from "./a.mjs"; import b from "./b.mjs";
            import external from "app"; import internal from "#mode";
            console.log(a, b, external, internal);`;
        const cold = image(source, file, cache);
        const before = cache.store.statistics().resolution;
        const changed = image(source, file, cache, ["debug"]);
        const after = cache.store.statistics().resolution;
        assert.equal(after.hits - before.hits, 2);
        assert.equal(after.misses - before.misses, 2);
        assert.notDeepEqual(changed.image, cold.image);
        assert.deepEqual(
            changed.image,
            image(source, file, undefined, ["debug"]).image,
        );
    }));

test("condition and package edits preserve raw parsing while refreshing graph edges", () =>
    fixture((root, cache) => {
        const pkg = join(root, "node_modules", "pkg");
        mkdirSync(pkg, { recursive: true });
        const metadata = join(pkg, "package.json");
        writeFileSync(
            metadata,
            JSON.stringify({
                exports: { development: "./dev.mjs", default: "./prod.mjs" },
            }),
        );
        writeFileSync(join(pkg, "dev.mjs"), "export default 1;");
        writeFileSync(join(pkg, "prod.mjs"), "export default 1;");
        const file = join(root, "entry.mjs"),
            source = 'import value from "pkg"; console.log(value);';
        image(source, file, cache);
        const before = cache.store.statistics();
        assert.deepEqual(
            image(source, file, cache, ["development"]).image,
            image(source, file, undefined, ["development"]).image,
        );
        assert.equal(
            cache.store.statistics().parsing.misses,
            before.parsing.misses,
        );
        const graph = () =>
            loadModuleGraph(
                modulePath(file),
                source,
                nodeModuleHost(
                    "linux-x64",
                    { fileName: file, source },
                    undefined,
                    undefined,
                    cache,
                ),
            );
        assert.ok(graph()[1]!.path.endsWith("/prod.mjs"));
        writeFileSync(metadata, JSON.stringify({ exports: "./dev.mjs" }));
        assert.ok(graph()[1]!.path.endsWith("/dev.mjs"));
        assert.ok(
            cache.store.statistics().resolution.reasons["resolution-changed"]! >
                0,
        );
        const misses = cache.store.statistics().resolution.misses;
        graph();
        assert.equal(
            cache.store.statistics().resolution.misses,
            misses,
            "stale receipts are replaced",
        );
    }));

test("leaf edits parse only the changed source and retain unaffected ordered edges", () =>
    fixture((root, cache) => {
        const file = join(root, "entry.mjs");
        const source =
            'import {leaf} from "./leaf.mjs"; import {other} from "./other.mjs"; console.log(leaf,other);';
        writeFileSync(join(root, "leaf.mjs"), "export const leaf=1;");
        writeFileSync(join(root, "other.mjs"), "export const other=2;");
        image(source, file, cache);
        const before = cache.store.statistics();
        writeFileSync(join(root, "leaf.mjs"), "export const leaf=3;");
        assert.deepEqual(
            image(source, file, cache).image,
            image(source, file).image,
        );
        assert.equal(
            cache.store.statistics().parsing.misses - before.parsing.misses,
            2,
            "one syntax payload and one ordered request analysis",
        );
        assert.equal(
            cache.store.statistics().resolution.misses,
            before.resolution.misses,
        );
        assert.equal(
            cache.store.statistics().binding.hits - before.binding.hits,
            2,
        );
        assert.equal(
            cache.store.statistics().binding.misses - before.binding.misses,
            1,
        );
    }));

/** Compare the complete binding graph (including aliases), omitting only
 * downstream manifests and current-host callbacks, which clean builds lack. */
function bindingShape(bound: BoundProgram) {
    return {
        ...bound,
        modules: bound.modules?.map(
            ({ binding: _binding, record, ...module }) => ({
                ...module,
                record: { ...record, bindingDependencies: undefined },
            }),
        ),
    };
}

function boundGraph(
    root: string,
    source: string,
    cache?: FrontendCache,
    conditions?: string[],
    prelude = "",
) {
    const file = join(root, "entry.mjs");
    const host = withBuiltinModules(
        nodeModuleHost(
            "linux-x64",
            { fileName: file, source },
            conditions,
            undefined,
            cache,
        ),
        "linux-x64",
    );
    const records = loadModuleGraph(modulePath(file), source, host);
    return bind({ ...parseSource(prelude), module: true }, records, cache);
}

function identities(bound: BoundProgram) {
    return Object.fromEntries(
        bound.modules!.map((module) => [
            module.record.path.split("/").pop()!,
            module.binding!.identity,
        ]),
    );
}

test("lowering scans shared binding maps at most once per build on misses and hits", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "leaf.mjs"),
            "export function make(x){const n=x+1;return k=>n+k;}",
        );
        writeFileSync(
            join(root, "bridge.mjs"),
            'export {make as factory} from "./leaf.mjs";',
        );
        const source =
            'import {factory} from "./bridge.mjs"; console.log(helper(factory(2)(3)));';
        const graph = () =>
            boundGraph(
                root,
                source,
                cache,
                [],
                "function helper(x){return x+1;}",
            );
        const expected = lower(graph());
        for (const pass of ["cold", "warm"]) {
            const bound = graph();
            const table = bound.bindings;
            assert.ok(table.size > 0);
            let visits = 0;
            const entries = table.entries.bind(table);
            Object.defineProperty(table, Symbol.iterator, {
                value: function* () {
                    for (const row of entries()) {
                        visits++;
                        yield row;
                    }
                },
            });
            const before = cache.store.statistics().lowering;
            assert.deepEqual(lower(bound, { cache }), expected);
            const after = cache.store.statistics().lowering;
            if (pass === "cold") assert.ok(after.misses > before.misses);
            else {
                assert.equal(after.misses, before.misses);
                assert.ok(after.hits > before.hits);
            }
            assert.ok(
                visits <= table.size,
                `${pass} visited ${visits} entries for ${table.size} bindings`,
            );
        }
    }));

test("lowering keys retain binder order and include shared nodes for each owner", () =>
    fixture((root, cache) => {
        writeFileSync(join(root, "other.mjs"), "export const x=1;");
        const bound = boundGraph(root, 'import "./other.mjs";', cache);
        assert.equal(bound.modules!.length, 2);
        // The stack visits the last statement first. A shared statement
        // must occur in both projections, in binder insertion order.
        const body = parseSource("a; b; c;").body;
        bound.modules![0]!.record.ast.body = [body[0]!, body[2]!];
        bound.modules![1]!.record.ast.body = [body[1]!, body[2]!];
        bound.bindings = new Map();
        for (const [i, node] of body.entries())
            bound.bindings.set(node, {
                kind: "globalProperty",
                name: "item" + i,
            });
        const index = indexLoweringInputs(bound);
        for (const { record } of bound.modules!) {
            const key = loweringContext(
                bound,
                record.index,
                { ...cache, hash: (s) => s },
                index,
            );
            const data = decodeStageValue(key) as {
                ast: { body: object[] };
                bindings: [object, { name: string }][];
            };
            const reachable = new Set<object>(record.ast.body);
            const previous = [...bound.bindings].filter(([node]) =>
                reachable.has(node),
            );
            assert.deepEqual(data.bindings, previous);
            assert.equal(data.bindings[1]![0], data.ast.body[1]);
        }
    }));

test("binding analysis survives shared and leaf edits while consumer manifests invalidate transitively", () =>
    fixture((root, cache) => {
        const files = {
            "a.mjs":
                'import {value} from "./shared.mjs"; export function a(){return value;}',
            "b.mjs": 'export {value as b} from "./shared.mjs";',
            "shared.mjs": "export let value=1;",
            "other.mjs":
                "export default function other(){let x=2; return ()=>x;}",
        };
        for (const [name, text] of Object.entries(files))
            writeFileSync(join(root, name), text);
        const source =
            'import {a} from "./a.mjs"; import {b} from "./b.mjs"; import other from "./other.mjs"; console.log(a(),b,other()());';
        const cold = boundGraph(root, source, cache);
        const first = identities(cold);
        assert.deepEqual(
            bindingShape(cold),
            bindingShape(boundGraph(root, source)),
        );
        const before = cache.store.statistics().binding;
        const warm = boundGraph(root, source, cache);
        assert.deepEqual(identities(warm), first);
        assert.equal(cache.store.statistics().binding.hits - before.hits, 5);
        assert.equal(cache.store.statistics().binding.misses, before.misses);
        writeFileSync(join(root, "shared.mjs"), "export let value=3;");
        const edited = boundGraph(root, source, cache),
            second = identities(edited);
        assert.deepEqual(
            bindingShape(edited),
            bindingShape(boundGraph(root, source)),
        );
        for (const name of ["entry.mjs", "a.mjs", "b.mjs", "shared.mjs"])
            assert.notEqual(second[name], first[name], name);
        assert.equal(second["other.mjs"], first["other.mjs"]);
        assert.equal(cache.store.statistics().binding.hits - before.hits, 9);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            1,
        );
        const stats = cache.store.statistics().binding;
        writeFileSync(
            join(root, "other.mjs"),
            "export default function other(){let x=4; return ()=>x;}",
        );
        const leaf = boundGraph(root, source, cache),
            third = identities(leaf);
        assert.deepEqual(
            bindingShape(leaf),
            bindingShape(boundGraph(root, source)),
        );
        for (const name of ["a.mjs", "b.mjs", "shared.mjs"])
            assert.equal(third[name], second[name], name);
        assert.notEqual(third["entry.mjs"], second["entry.mjs"]);
        assert.notEqual(third["other.mjs"], second["other.mjs"]);
        assert.equal(cache.store.statistics().binding.hits - stats.hits, 4);
        assert.equal(cache.store.statistics().binding.misses - stats.misses, 1);
    }));

test("graph insertion and removal reconstruct slots, function identities and AST aliases", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "dep.mjs"),
            `export default 7;
            export function outer(a=1){ function f(){return a;} return ()=>f(); }
            export class Base{ get(){return 2;} }
            export class Derived extends Base { #x=3; constructor(){ (()=>super())(); } get(){return this.#x+super.get();} }`,
        );
        writeFileSync(
            join(root, "extra.mjs"),
            "export default 9; export function extra(){return 10;}",
        );
        const source =
            'import value, {outer,Derived} from "./dep.mjs"; export default value; console.log(outer()(), new Derived().get());';
        const clean = boundGraph(root, source);
        const first = boundGraph(root, source, cache);
        assert.deepEqual(bindingShape(first), bindingShape(clean));
        const before = cache.store.statistics().binding;
        const insertedSource = 'import "./extra.mjs";\n' + source;
        const inserted = boundGraph(root, insertedSource, cache);
        assert.deepEqual(
            bindingShape(inserted),
            bindingShape(boundGraph(root, insertedSource)),
        );
        assert.equal(cache.store.statistics().binding.hits - before.hits, 1);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            2,
        );
        const removed = boundGraph(root, source, cache);
        assert.deepEqual(bindingShape(removed), bindingShape(clean));
        assert.equal(cache.store.statistics().binding.hits - before.hits, 3);
        // A returned graph belongs to this build, even for an in-memory store.
        removed.functions[0]!.locals.length = 0;
        removed.modules![1]!.record.ast.body.length = 0;
        assert.deepEqual(
            bindingShape(boundGraph(root, source, cache)),
            bindingShape(clean),
        );
        assert.deepEqual(
            image(insertedSource, join(root, "entry.mjs"), cache).image,
            image(insertedSource, join(root, "entry.mjs")).image,
        );
    }));

test("anonymous default declarations allocate their own slots on cold and warm builds", () =>
    fixture((root, cache) => {
        const source = 'import value from "./dep.mjs"; console.log(value);';
        for (const declaration of [
            "export default function(){return 1;}",
            "export default class { method(){return 2;} }",
        ]) {
            writeFileSync(join(root, "dep.mjs"), declaration);
            const clean = boundGraph(root, source);
            const cold = boundGraph(root, source, cache),
                before = cache.store.statistics().binding;
            const warm = boundGraph(root, source, cache);
            assert.deepEqual(bindingShape(cold), bindingShape(clean));
            assert.deepEqual(bindingShape(warm), bindingShape(clean));
            assert.equal(
                cache.store.statistics().binding.hits - before.hits,
                2,
            );
            assert.equal(
                cache.store.statistics().binding.misses,
                before.misses,
            );
        }
    }));

test("changed exports and ambiguous star reexports relink reused consumers", () =>
    fixture((root, cache) => {
        writeFileSync(join(root, "one.mjs"), "export const x=1;");
        writeFileSync(join(root, "two.mjs"), "export const y=2;");
        writeFileSync(
            join(root, "barrel.mjs"),
            'export * from "./one.mjs"; export * from "./two.mjs";',
        );
        const source =
            'import * as ns from "./barrel.mjs"; console.log(Object.keys(ns));';
        const cold = boundGraph(root, source, cache),
            before = cache.store.statistics().binding;
        assert.deepEqual(cold.modules![1]!.exportNames, ["x", "y"]);
        writeFileSync(join(root, "two.mjs"), "export const x=2;");
        const ambiguous = boundGraph(root, source, cache);
        assert.deepEqual(ambiguous.modules![1]!.exportNames, []);
        assert.deepEqual(
            bindingShape(ambiguous),
            bindingShape(boundGraph(root, source)),
        );
        assert.equal(cache.store.statistics().binding.hits - before.hits, 3);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            1,
        );
        const named = 'import {x} from "./barrel.mjs"; console.log(x);';
        const build = (frontendCache?: FrontendCache) =>
            compile(named, {
                fileName: join(root, "entry.mjs"),
                target: "linux-x64",
                frontendCache,
            });
        const failed = build(cache);
        assert.equal(failed.ok, false);
        assert.deepEqual(build(cache), build());
        writeFileSync(join(root, "two.mjs"), "export const y=3;");
        assert.deepEqual(
            image(named, join(root, "entry.mjs"), cache).image,
            image(named, join(root, "entry.mjs")).image,
        );
    }));

test("cyclic binding manifests terminate and invalidate the reachable component deterministically", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "a.mjs"),
            'export {b} from "./b.mjs"; export const a=1;',
        );
        writeFileSync(
            join(root, "b.mjs"),
            'import {a} from "./a.mjs"; export function b(){return a;}',
        );
        writeFileSync(join(root, "other.mjs"), "export const other=1;");
        const source =
            'import {b} from "./a.mjs"; import {other} from "./other.mjs"; console.log(b(),other);';
        const cold = boundGraph(root, source, cache),
            first = identities(cold);
        assert.deepEqual(identities(boundGraph(root, source, cache)), first);
        const before = cache.store.statistics().binding;
        writeFileSync(
            join(root, "b.mjs"),
            'import {a} from "./a.mjs"; export function b(){return a+1;}',
        );
        const edited = boundGraph(root, source, cache),
            second = identities(edited);
        assert.deepEqual(
            bindingShape(edited),
            bindingShape(boundGraph(root, source)),
        );
        for (const name of ["entry.mjs", "a.mjs", "b.mjs"])
            assert.notEqual(second[name], first[name]);
        assert.equal(second["other.mjs"], first["other.mjs"]);
        assert.equal(cache.store.statistics().binding.hits - before.hits, 3);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            1,
        );
        assert.deepEqual(identities(boundGraph(root, source, cache)), second);
    }));

test("resolution conditions and package metadata change manifests without discarding local analysis", () =>
    fixture((root, cache) => {
        const pkg = join(root, "node_modules", "pkg");
        mkdirSync(pkg, { recursive: true });
        const metadata = join(pkg, "package.json");
        writeFileSync(
            metadata,
            '{"exports":{"development":"./dep.mjs","default":"./dep.mjs"}}',
        );
        writeFileSync(join(pkg, "dep.mjs"), "export const value=1;");
        const source = 'import {value} from "pkg"; console.log(value);';
        const cold = boundGraph(root, source, cache),
            first = identities(cold),
            before = cache.store.statistics().binding;
        const conditions = ["development"];
        const changed = boundGraph(root, source, cache, conditions),
            second = identities(changed);
        assert.deepEqual(
            bindingShape(changed),
            bindingShape(boundGraph(root, source, undefined, conditions)),
        );
        assert.notEqual(first["entry.mjs"], second["entry.mjs"]);
        assert.equal(cache.store.statistics().binding.hits - before.hits, 2);
        assert.equal(cache.store.statistics().binding.misses, before.misses);
        writeFileSync(
            metadata,
            '{"exports":"./dep.mjs","description":"edited"}',
        );
        const edited = boundGraph(root, source, cache, conditions),
            third = identities(edited);
        assert.notEqual(third["entry.mjs"], second["entry.mjs"]);
        assert.deepEqual(
            bindingShape(edited),
            bindingShape(boundGraph(root, source, undefined, conditions)),
        );
        assert.equal(cache.store.statistics().binding.hits - before.hits, 4);
        assert.equal(cache.store.statistics().binding.misses, before.misses);
        const manifest = edited.modules![0]!.binding!.dependencies;
        assert.ok(
            manifest.entries.some((entry) => entry.kind === "resolution"),
        );
        assert.ok(
            manifest.entries.some(
                (entry) =>
                    entry.kind === "package" &&
                    entry.identity.endsWith("/pkg/package.json"),
            ),
        );
    }));

test("classic script globals are rebound by name and preserve module writes", () =>
    fixture((root, cache) => {
        writeFileSync(join(root, "dep.mjs"), "export const d=1;");
        const source =
            'import {d} from "./dep.mjs"; shared+=d; export function read(){return shared+lexical;}';
        for (const prelude of [
            "var shared=2; let lexical=3;",
            "var added=0; var shared=2; let lexical=3;",
        ]) {
            boundGraph(root, source, cache, undefined, prelude);
            const warm = boundGraph(root, source, cache, undefined, prelude);
            assert.deepEqual(
                bindingShape(warm),
                bindingShape(
                    boundGraph(root, source, undefined, undefined, prelude),
                ),
            );
            assert.equal(
                warm.globals.find((b) => b.name === "shared")!.assigned,
                true,
            );
        }
    }));

test("binding payloads with invalid local function indices are discarded", () =>
    fixture((root, cache) => {
        writeFileSync(
            join(root, "dep.mjs"),
            "export function value(){return 1;}",
        );
        const source = 'import {value} from "./dep.mjs"; console.log(value());';
        const store = cache.store;
        const corrupt: FrontendCache = {
            ...cache,
            store: {
                ...store,
                set(request, value) {
                    if (request.stage === "binding") {
                        const local =
                            value as import("../src/frontend/bound.js").LocalModuleBinding;
                        if (local.functions.length)
                            local.functions[0]!.index = 9999;
                    }
                    return store.set(request, value);
                },
            },
        };
        boundGraph(root, source, corrupt);
        const before = store.statistics().binding;
        const rebuilt = boundGraph(root, source, cache);
        assert.deepEqual(
            bindingShape(rebuilt),
            bindingShape(boundGraph(root, source)),
        );
        assert.equal(store.statistics().binding.reasons["payload-invalid"], 1);
        assert.equal(store.statistics().binding.hits - before.hits, 1);
        assert.equal(store.statistics().binding.misses - before.misses, 1);
    }));

function testSparseTables<T>(
    stage: "parsing" | "binding",
    tables: Record<string, (payload: T) => unknown>,
) {
    for (const [field, table] of Object.entries(tables))
        test(`frontend replay rejects sparse ${stage} ${field}`, () =>
            fixture((root, cache) => {
                const source =
                    "export function read(key){return [,42][key];} { function f(){} }";
                const run = (frontendCache?: FrontendCache) =>
                    boundGraph(root, source, frontendCache);
                const writer: FrontendCache = {
                    ...cache,
                    store: {
                        ...cache.store,
                        set(request, value) {
                            if (request.stage === stage) {
                                const list = table(value as T);
                                // A trailing hole leaves all existing aliases valid.
                                if (Array.isArray(list)) list.length++;
                            }
                            return cache.store.set(request, value);
                        },
                    },
                };
                const clean = bindingShape(run());
                run(writer);
                const rebuilt = run(cache);
                const before = cache.store.statistics()[stage];
                assert.equal(before.reasons["payload-invalid"], 1);
                const warm = run(cache);
                for (const result of [rebuilt, warm]) {
                    assert.deepEqual(bindingShape(result), clean);
                    assert.equal(
                        computedSyntax(result.modules![0]!.record.ast).length,
                        1,
                    );
                }
                const after = cache.store.statistics()[stage];
                assert.equal(after.misses, before.misses);
                assert.ok(after.hits > before.hits);
            }));
}

testSparseTables<{
    program?: { body: unknown[] };
    computed: unknown[] | boolean;
    static?: string[];
}>("parsing", {
    computed: (item) => item.computed,
    body: (item) => item.program?.body,
    static: (item) => item.static,
});

testSparseTables<LocalModuleBinding>("binding", {
    computed: (local) => local.computed,
    body: (local) => local.ast.body,
    globals: (local) => local.globals,
    mainLocals: (local) => local.mainLocals,
    locals: (local) => local.functions[0]!.locals,
    parameters: (local) => local.functions[0]!.parameters,
    captures: (local) => local.functions[0]!.captures,
    declarations: (local) => local.declarations,
    functionDeclarations: (local) => local.functions[0]!.declarations,
    lexicalScopes: (local) => local.lexicalScopes.get(local.ast)!,
    scopeFunctions: (local) => local.scopeFunctions.values().next().value!,
});

test("custom program and resolver hooks refresh before reusing local bindings", () =>
    fixture((_root, cache) => {
        let selected = "/one.mjs",
            value = 1,
            programs = 0,
            resolutions = 0;
        const source = 'import {value} from "virtual"; export default value;';
        const run = (frontendCache?: FrontendCache) => {
            const host = {
                frontendCache,
                resolve: () => {
                    resolutions++;
                    return selected;
                },
                read: () => "unchanged synthetic source",
                program: (path: string) => {
                    programs++;
                    return path === "/entry.mjs"
                        ? undefined
                        : parseSource(`export const value=${value};`, true);
                },
            };
            return bind(
                { ...parseSource(""), module: true },
                loadModuleGraph("/entry.mjs", source, host),
                frontendCache,
            );
        };
        run(cache);
        let before = cache.store.statistics().binding;
        assert.deepEqual(bindingShape(run(cache)), bindingShape(run()));
        assert.equal(cache.store.statistics().binding.hits - before.hits, 2);
        before = cache.store.statistics().binding;
        value = 2;
        const edited = run(cache);
        assert.deepEqual(bindingShape(edited), bindingShape(run()));
        assert.equal(cache.store.statistics().binding.hits - before.hits, 1);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            1,
        );
        selected = "/two.mjs";
        const resolved = run(cache);
        assert.deepEqual(bindingShape(resolved), bindingShape(run()));
        assert.notEqual(
            identities(resolved)["entry.mjs"],
            identities(edited)["entry.mjs"],
        );
        assert.ok(programs >= 12);
        assert.ok(resolutions >= 6);
    }));

test("builtin demand changes the effective binding key after pruning", () =>
    fixture((_root, cache) => {
        const run = (both: boolean, frontendCache?: FrontendCache) => {
            const source = `import {${both ? "kept,unused" : "kept"}} from "fixture:builtin"; console.log(kept());`;
            return collectSourceUsage(() => {
                const records = loadModuleGraph(
                    "/entry.mjs",
                    source,
                    {
                        frontendCache,
                        resolve: (name) => name,
                        read: () =>
                            'export function kept(){return "x".normalize();} export function unused(){return /x/.test("x");}',
                        builtinAliases: (path) =>
                            path === "fixture:builtin" ? [path] : undefined,
                    },
                    [],
                    { deferBuiltinUsage: true },
                );
                pruneBuiltinModules(records);
                return bind(
                    { ...parseSource(""), module: true },
                    records,
                    frontendCache,
                );
            });
        };
        run(false, cache);
        const warm = run(false, cache),
            clean = run(false);
        assert.deepEqual(bindingShape(warm.result), bindingShape(clean.result));
        assert.deepEqual(warm.usage, clean.usage);
        assert.equal(warm.usage.regexp, false);
        const before = cache.store.statistics().binding;
        const demanded = run(true, cache),
            demandedClean = run(true);
        assert.deepEqual(
            bindingShape(demanded.result),
            bindingShape(demandedClean.result),
        );
        assert.deepEqual(demanded.usage, demandedClean.usage);
        assert.equal(demanded.usage.regexp, true);
        assert.equal(
            cache.store.statistics().binding.misses - before.misses,
            2,
        );
        assert.notEqual(
            warm.result.modules![1]!.binding!.localIdentity,
            demanded.result.modules![1]!.binding!.localIdentity,
        );
        assert.deepEqual(
            bindingShape(run(false, cache).result),
            bindingShape(clean.result),
        );
    }));

test("package type edits rebuild CommonJS facades with unchanged source bytes", () =>
    fixture((root, cache) => {
        const file = join(root, "entry.mjs"),
            source = 'import value from "./dep.js"; console.log(value);';
        writeFileSync(join(root, "dep.js"), "module.exports=1;");
        writeFileSync(join(root, "package.json"), '{"type":"commonjs"}');
        image(source, file, cache);
        writeFileSync(join(root, "package.json"), '{"type":"module"}');
        const cached = compile(source, {
            fileName: file,
            target: "linux-x64",
            frontendCache: cache,
        });
        const clean = compile(source, { fileName: file, target: "linux-x64" });
        assert.equal(cached.ok, false);
        assert.deepEqual(cached, clean);
    }));

test("frontend replay rejects sparse resolution probes before observing paths", () =>
    fixture((_root, cache) => {
        const files = new Set(["/dep.json"]);
        const checks: string[] = [];
        const fs: NodeFileSystem = {
            cacheIdentity: "sparse-probes",
            read: () => undefined,
            isFile(path) {
                checks.push(path);
                return files.has(path);
            },
            isDirectory: () => false,
            realpath: (path) => path,
        };
        const writer: FrontendCache = {
            ...cache,
            store: {
                ...cache.store,
                set(request, value) {
                    const receipt = value as { probes: ResolutionProbe[] };
                    const probes = receipt.probes.slice();
                    const index = probes.findIndex((p) => p.path === "/dep.js");
                    assert.ok(index >= 0);
                    delete probes[index];
                    return cache.store.set(request, { ...receipt, probes });
                },
            },
        };
        const resolve = (resolver: NodeResolver) =>
            resolver.resolve("./dep", "/entry.mjs", "import");
        assert.equal(resolve(new NodeResolver(fs, [], writer)), "/dep.json");
        files.add("/dep.js");
        checks.length = 0;
        const rebuilt = new NodeResolver(fs, [], cache);
        assert.equal(resolve(rebuilt), "/dep.js");
        assert.deepEqual(checks, ["/dep", "/dep.js"]);
        const before = cache.store.statistics().resolution;
        assert.equal(before.reasons["resolution-changed"], 1);
        const warm = new NodeResolver(fs, [], cache);
        assert.equal(resolve(warm), "/dep.js");
        assert.deepEqual(warm.receipts, rebuilt.receipts);
        assert.equal(cache.store.statistics().resolution.hits, before.hits + 1);
    }));

test("resolution receipts validate absence, directory metadata, removal and realpaths", () =>
    fixture((_root, cache) => {
        const files = new Map<string, string>([["/app/dep.json", "{}"]]);
        let real = "/app/dep.json";
        const fs: NodeFileSystem = {
            cacheIdentity: "virtual-probe-test",
            read: (path) => files.get(path),
            isFile: (path) => files.has(path),
            isDirectory: (path) =>
                [...files.keys()].some((file) => file.startsWith(path + "/")),
            realpath: (path) => (path === "/app/dep.json" ? real : path),
        };
        const request = (
            specifier = "./dep",
            kind: "import" | "require" = "import",
            conditions: string[] = [],
        ) =>
            new NodeResolver(fs, conditions, cache).resolve(
                specifier,
                "/app/main.mjs",
                kind,
            );
        const debugRequest = () => request("./dep", "import", ["debug"]);
        const initial = new NodeResolver(fs, [], cache);
        const debug = new NodeResolver(fs, ["debug"], cache);
        for (const resolver of [initial, debug])
            assert.equal(
                resolver.resolve("./dep", "/app/main.mjs", "import"),
                "/app/dep.json",
            );
        assert.equal(cache.store.statistics().resolution.hits, 1);
        // Sharing a lookup must not substitute the previous build's evidence.
        assert.deepEqual(debug.receipts[0]!.conditions, [
            "debug",
            ...initial.receipts[0]!.conditions,
        ]);
        assert.notEqual(
            debug.receipts[0]!.identity,
            initial.receipts[0]!.identity,
        );
        files.set("/app/dep.js", "export default 1;");
        assert.equal(request(), "/app/dep.js", "new higher-priority extension");
        files.delete("/app/dep.js");
        assert.equal(request(), "/app/dep.json");
        real = "/store/moved.json";
        assert.equal(debugRequest(), real, "symlink target changed");
        files.delete("/app/dep.json");
        assert.equal(request(), undefined);
        const negative = cache.store.statistics().resolution;
        assert.equal(debugRequest(), undefined);
        assert.equal(
            cache.store.statistics().resolution.hits,
            negative.hits + 1,
        );
        files.set("/app/dep/package.json", '{"main":"index.cjs"}');
        files.set("/app/dep/index.cjs", "module.exports=1;");
        assert.equal(
            request(),
            "/app/dep/index.cjs",
            "new directory after absent probes",
        );
        files.set("/app/dep/package.json", '{"main":"other.cjs"}');
        files.set("/app/dep/other.cjs", "module.exports=2;");
        const beforeEdit = cache.store.statistics().resolution;
        assert.equal(debugRequest(), "/app/dep/other.cjs");
        assert.equal(
            cache.store.statistics().resolution.reasons["resolution-changed"],
            (beforeEdit.reasons["resolution-changed"] ?? 0) + 1,
        );
        files.set(
            "/app/node_modules/pkg/package.json",
            JSON.stringify({
                exports: {
                    import: "./esm.mjs",
                    require: "./cjs.cjs",
                    a: "./a.mjs",
                    b: "./b.mjs",
                },
            }),
        );
        for (const name of ["esm.mjs", "cjs.cjs", "a.mjs", "b.mjs"])
            files.set("/app/node_modules/pkg/" + name, "");
        assert.equal(request("pkg"), "/app/node_modules/pkg/esm.mjs");
        assert.equal(
            request("pkg", "require"),
            "/app/node_modules/pkg/cjs.cjs",
        );
        request("pkg", "import", ["a", "b"]);
        const misses = cache.store.statistics().resolution.misses;
        request("pkg", "import", ["b", "a"]);
        assert.equal(
            cache.store.statistics().resolution.misses,
            misses + 1,
            "ordered conditions are part of the key",
        );
        const uncached = { ...fs, cacheIdentity: undefined };
        const stats = cache.store.statistics().resolution;
        new NodeResolver(uncached, [], cache).resolve(
            "./dep",
            "/app/main.mjs",
            "import",
        );
        const after = cache.store.statistics().resolution;
        assert.equal(after.hits, stats.hits);
        assert.equal(after.misses, stats.misses);
        assert.equal(after.bytesRead.cache, stats.bytesRead.cache);
        assert.ok(after.bytesRead.metadata > stats.bytesRead.metadata);
        const failure = new Error("observer failed");
        const observerFs = {
            ...fs,
            read: (_path: string): string | undefined => {
                throw failure;
            },
        };
        assert.throws(
            () =>
                new NodeResolver(observerFs, [], cache).resolve(
                    "pkg",
                    "/app/main.mjs",
                    "import",
                ),
            (error) => error === failure,
        );
    }));

test("cached builtins retain deferred usage until pruning", () =>
    fixture((_root, cache) => {
        const source =
            'import {kept} from "fixture:builtin"; console.log(kept());';
        const host = {
            frontendCache: cache,
            resolve: (specifier: string) => specifier,
            read: () =>
                'export function kept(){return "x".normalize();} export function unused(){return /x/.test("x");}',
            builtinAliases: (path: string) =>
                path === "fixture:builtin" ? [path] : undefined,
        };
        const run = () =>
            collectSourceUsage(() => {
                const graph = loadModuleGraph("/entry.mjs", source, host, [], {
                    deferBuiltinUsage: true,
                });
                pruneBuiltinModules(graph);
            });
        const cold = run(),
            warm = run();
        assert.equal(cold.usage.regexp, false);
        assert.equal(cold.usage.unicodeNormalization, true);
        assert.deepEqual(warm.usage, cold.usage);
        assert.deepEqual(warm.reasons, cold.reasons);
    }));

test("cross-module computed linking produces identical cached and clean images", () =>
    fixture((root, cache) => {
        writeFileSync(join(root, "key.mjs"), 'export const key="normalize";');
        const source =
            'import {key} from "./key.mjs"; console.log("x"[key]());';
        const file = join(root, "entry.mjs");
        const cold = image(source, file, cache),
            warm = image(source, file, cache),
            clean = image(source, file);
        assert.deepEqual(warm.image, cold.image);
        assert.deepEqual(warm.image, clean.image);
        assert.deepEqual(warm.linked, clean.linked);
    }));

test("cached syntax reconstructs computed metadata and cross-source linking inputs", () =>
    fixture((_root, cache) => {
        const keySource = 'const name = "normalize";';
        const useSource =
            "const obj={}; function read(key) { return obj[key]; }";
        const run = () =>
            collectSourceUsage(() => {
                parseSource(keySource, false, cache);
                return parseSource(useSource, false, cache);
            });
        const cold = run(),
            warm = run();
        assert.equal(cold.usage.unicodeNormalization, true);
        assert.deepEqual(warm.usage, cold.usage);
        assert.deepEqual(warm.reasons, cold.reasons);
        const fn = warm.result.body[1];
        assert.equal(fn?.kind, "Function");
        if (fn?.kind === "Function") {
            const ret = fn.body.body[0];
            if (ret?.kind === "Return" && ret.argument?.kind === "Member")
                assert.ok(computedMembers.has(ret.argument));
            else assert.fail("expected computed member");
        }
        warm.result.body.length = 0;
        assert.equal(
            run().result.body.length,
            2,
            "binding/pruning cannot mutate persisted syntax",
        );
    }));

test("ESM and CommonJS cycles, JSON, dynamic imports and createRequire match clean output", () =>
    fixture((root, cache) => {
        const files: Record<string, string> = {
            "a.mjs":
                'import { b } from "./b.mjs"; export function a(){ return b; }',
            "b.mjs":
                'import { a } from "./a.mjs"; export const b = 7; export const call = a;',
            "a.cjs":
                'exports.a=1; exports.b=require("./b.cjs").b; exports.data=require("./data.json");',
            "b.cjs": 'exports.b=2; exports.a=require("./a.cjs").a;',
            "data.json": '{"answer":42}',
            "lazy.mjs": 'export default Function("return 9")() + eval("1");',
        };
        for (const [name, source] of Object.entries(files))
            writeFileSync(join(root, name), source);
        const source = `import {a} from './a.mjs'; import cjs from './a.cjs';
        import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);
        console.log(a(), cjs.a, require('./data.json').answer);
        import('./lazy.mjs').then(m=>console.log(m.default));`;
        const file = join(root, "entry.mjs");
        const cold = image(source, file, cache),
            warm = image(source, file, cache),
            clean = image(source, file);
        assert.deepEqual(warm.image, cold.image);
        assert.deepEqual(warm.image, clean.image);
        assert.deepEqual(warm.linked, clean.linked);
        const host = nodeModuleHost(
            "linux-x64",
            { fileName: file, source },
            undefined,
            undefined,
            cache,
        );
        const graphHost = withBuiltinModules(host, "linux-x64");
        const first = loadModuleGraph(
            modulePath(file),
            host.moduleSource(modulePath(file), source),
            graphHost,
        );
        const factory = first.find((record) =>
            record.path.endsWith("a.cjs?commonjs"),
        )!;
        factory.ast.body.length = 0;
        const second = loadModuleGraph(
            modulePath(file),
            host.moduleSource(modulePath(file), source),
            graphHost,
        );
        assert.ok(
            second.find((record) => record.path === factory.path)!.ast.body
                .length > 0,
        );
        writeFileSync(join(root, "data.json"), '{"answer":43}');
        assert.deepEqual(
            image(source, file, cache).image,
            image(source, file).image,
        );
    }));

test("cached and clean diagnostics agree for missing exports, invalid syntax and JSON", () =>
    fixture((root, cache) => {
        const file = join(root, "entry.mjs");
        for (const [name, body, source] of [
            [
                "dep.mjs",
                "export const other=1;",
                'import {missing} from "./dep.mjs"; console.log(missing);',
            ],
            ["dep.mjs", "export const =", 'import "./dep.mjs";'],
            [
                "dep.json",
                "{invalid}",
                'import data from "./dep.json"; console.log(data);',
            ],
        ]) {
            writeFileSync(join(root, name!), body!);
            const build = (frontendCache?: FrontendCache) =>
                compile(source!, {
                    fileName: file,
                    target: "linux-x64",
                    frontendCache,
                });
            const cold = build(cache),
                warm = build(cache),
                clean = build();
            assert.equal(cold.ok, false);
            assert.deepEqual(warm, clean);
            assert.deepEqual(cold, clean);
        }
    }));
