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
} from "../src/frontend/node-resolution.js";
import {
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
            const options = {
                fileName,
                target: "linux-x64" as const,
                module: true,
                frontendCache: { store, compiler, hash: sourceContentHash },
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
        assert.deepEqual(warm.image, cold.image);
        assert.deepEqual(build(false).image, cold.image);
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
        assert.ok(warm.stats.parsing.bytesRead.source > 0);
        assert.ok(warm.stats.parsing.bytesRead.cache > 0);
        assert.deepEqual(warm.image, cold.image);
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
        assert.equal(request(), "/app/dep.json");
        assert.equal(request(), "/app/dep.json");
        files.set("/app/dep.js", "export default 1;");
        assert.equal(request(), "/app/dep.js", "new higher-priority extension");
        files.delete("/app/dep.js");
        assert.equal(request(), "/app/dep.json");
        real = "/store/moved.json";
        assert.equal(request(), real, "symlink target changed");
        files.delete("/app/dep.json");
        assert.equal(request(), undefined);
        assert.equal(request(), undefined);
        files.set("/app/dep/package.json", '{"main":"index.cjs"}');
        files.set("/app/dep/index.cjs", "module.exports=1;");
        assert.equal(
            request(),
            "/app/dep/index.cjs",
            "new directory after absent probes",
        );
        files.set("/app/dep/package.json", '{"main":"other.cjs"}');
        files.set("/app/dep/other.cjs", "module.exports=2;");
        assert.equal(request(), "/app/dep/other.cjs");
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
        assert.deepEqual(
            cache.store.statistics().resolution,
            stats,
            "uncontracted virtual FS bypasses persistence",
        );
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
