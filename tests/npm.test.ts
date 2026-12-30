import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    chmodSync,
    symlinkSync,
    readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { compile, modulePath, nodeModuleHost } from "../src/compiler.js";
import { resolutionErrorCode } from "../src/diagnostics.js";
import { requireHostTarget, type Target } from "../src/target.js";
import { withBuiltinModules } from "../src/frontend/builtin-modules.js";
import { loadModuleGraph } from "../src/frontend/modules.js";
import {
    NodeResolver,
    parsePackageSpecifier,
    type NodeFileSystem,
} from "../src/frontend/node-resolution.js";
import {
    analyzeCommonJs,
    detectFormat,
    factorySuffix,
    NodeModuleHost,
} from "../src/frontend/commonjs.js";
import { lex } from "../src/frontend/lexer.js";
import { parse } from "../src/frontend/parser.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";
import { runNative } from "./helpers/native.js";

// npm packages (#249): node_modules resolution, package.json exports and
// imports, CommonJS modules and their interplay with ES modules. Every
// program runs natively and on Node.js, which must print the same.

function writeTree(directory: string, files: Record<string, string>): void {
    for (const [name, text] of Object.entries(files)) {
        const path = join(directory, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
    }
}

function runProject(
    files: Record<string, string>,
    entry: string,
    setup?: (directory: string) => void,
): { native: string; oracle: string } {
    const directory = mkdtempSync(join(tmpdir(), "nona-npm-"));
    try {
        writeTree(directory, files);
        setup?.(directory);
        const entryPath = join(directory, entry);
        const result = compile(readFileSync(entryPath, "utf8"), {
            fileName: entryPath,
            target: requireHostTarget(),
            module: entry.endsWith(".mjs"),
        });
        if (!result.ok)
            assert.fail(
                result.diagnostics
                    .map((d) => `${d.file}: ${d.code} ${d.message}`)
                    .join("\n"),
            );
        const executable = join(
            directory,
            process.platform === "win32" ? "program.exe" : "program",
        );
        writeFileSync(executable, result.image);
        chmodSync(executable, 0o755);
        const native = spawnSync(executable, [], {
            cwd: directory,
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
        });
        assert.equal(native.error, undefined);
        assert.equal(native.status, 0, native.stderr);
        const oracle = spawnSync(process.execPath, [entryPath], {
            cwd: directory,
            encoding: "utf8",
            timeout: 20_000,
            windowsHide: true,
        });
        assert.equal(oracle.status, 0, oracle.stderr);
        return {
            native: native.stdout.replaceAll(directory, "<dir>"),
            oracle: oracle.stdout.replaceAll(directory, "<dir>"),
        };
    } finally {
        removeTemporaryDirectory(directory);
    }
}

const agree = (
    files: Record<string, string>,
    entry: string,
    setup?: (directory: string) => void,
) => {
    const { native, oracle } = runProject(files, entry, setup);
    assert.ok(oracle.length > 0);
    assert.equal(native, oracle);
};

/** A virtual file tree for the resolver (canonical paths). */
function virtualFs(
    files: Record<string, string>,
    links: Record<string, string> = {},
): NodeFileSystem {
    const real = (path: string) => {
        for (const [from, to] of Object.entries(links))
            if (path === from || path.startsWith(from + "/"))
                return to + path.slice(from.length);
        return path;
    };
    const directories = new Set<string>();
    for (const name of Object.keys(files)) {
        let at = name;
        while ((at = at.slice(0, at.lastIndexOf("/"))) !== "")
            directories.add(at);
    }
    return {
        read: (path) => files[real(path)],
        isFile: (path) => Object.hasOwn(files, real(path)),
        isDirectory: (path) => directories.has(real(path)),
        realpath: (path) => real(path),
    };
}

test("package specifiers split into a name and a subpath", () => {
    assert.deepEqual(parsePackageSpecifier("lodash"), {
        name: "lodash",
        subpath: ".",
    });
    assert.deepEqual(parsePackageSpecifier("lodash/fp/map"), {
        name: "lodash",
        subpath: "./fp/map",
    });
    assert.deepEqual(parsePackageSpecifier("@babel/core"), {
        name: "@babel/core",
        subpath: ".",
    });
    assert.deepEqual(parsePackageSpecifier("@babel/core/lib/x.js"), {
        name: "@babel/core",
        subpath: "./lib/x.js",
    });
    for (const invalid of ["./x", "/x", "#x", "@scope", "a/../b", "a\\b"])
        assert.equal(parsePackageSpecifier(invalid), undefined, invalid);
});

test("the resolver follows Node: files, directories, node_modules, exports, imports, self-reference and links", () => {
    const fs = virtualFs(
        {
            "/app/package.json": JSON.stringify({
                name: "app",
                imports: {
                    "#util": "./src/util.js",
                    "#dep": "dep",
                    "#internal/*": "./src/internal/*.js",
                },
                exports: {
                    ".": "./src/index.js",
                    "./feature": "./src/feature.js",
                },
            }),
            "/app/src/index.js": "",
            "/app/src/util.js": "",
            "/app/src/feature.js": "",
            "/app/src/internal/a.js": "",
            "/app/src/dir/index.js": "",
            "/app/src/data.json": "",
            "/app/node_modules/plain/package.json": JSON.stringify({
                main: "lib/main",
            }),
            "/app/node_modules/plain/lib/main.js": "",
            "/app/node_modules/plain/extra.js": "",
            "/app/node_modules/noindex/index.js": "",
            "/app/node_modules/dep/package.json": JSON.stringify({
                exports: {
                    node: { import: "./esm.mjs", require: "./cjs.cjs" },
                    default: "./browser.js",
                },
            }),
            "/app/node_modules/dep/esm.mjs": "",
            "/app/node_modules/dep/cjs.cjs": "",
            "/app/node_modules/dep/browser.js": "",
            "/app/node_modules/patterns/package.json": JSON.stringify({
                exports: {
                    "./*": "./lib/*.js",
                    "./sub/*": "./sub/*.js",
                    "./sub/private/*": null,
                    "./list": ["./missing.js", "./present.js"],
                },
            }),
            "/app/node_modules/patterns/lib/a.js": "",
            "/app/node_modules/patterns/sub/b.js": "",
            "/app/node_modules/patterns/sub/private/c.js": "",
            "/app/node_modules/patterns/present.js": "",
            "/app/node_modules/@scope/pkg/package.json": JSON.stringify({
                exports: "./entry.js",
            }),
            "/app/node_modules/@scope/pkg/entry.js": "",
            "/app/node_modules/@scope/pkg/hidden.js": "",
            "/store/linked@1/node_modules/linked/package.json": JSON.stringify({
                main: "index.js",
            }),
            "/store/linked@1/node_modules/linked/index.js": "",
            "/node_modules/hoisted/index.js": "",
        },
        { "/app/node_modules/linked": "/store/linked@1/node_modules/linked" },
    );
    const resolver = new NodeResolver(fs),
        from = "/app/src/index.js";
    const r = (specifier: string, kind: "import" | "require" = "require") =>
        resolver.resolve(specifier, from, kind);
    assert.equal(r("./util"), "/app/src/util.js");
    assert.equal(r("./util.js"), "/app/src/util.js");
    assert.equal(r("./dir"), "/app/src/dir/index.js");
    assert.equal(r("./data"), "/app/src/data.json");
    assert.equal(r("../package.json"), "/app/package.json");
    assert.equal(r("./missing"), undefined);
    assert.equal(r("plain"), "/app/node_modules/plain/lib/main.js");
    assert.equal(r("plain/extra"), "/app/node_modules/plain/extra.js");
    assert.equal(r("noindex"), "/app/node_modules/noindex/index.js");
    assert.equal(r("dep", "require"), "/app/node_modules/dep/cjs.cjs");
    assert.equal(r("dep", "import"), "/app/node_modules/dep/esm.mjs");
    assert.equal(r("dep/esm.mjs"), undefined, "not exported");
    assert.equal(r("patterns/a"), "/app/node_modules/patterns/lib/a.js");
    assert.equal(
        r("patterns/sub/b"),
        "/app/node_modules/patterns/sub/b.js",
        "the longest pattern wins",
    );
    assert.equal(
        r("patterns/sub/private/c"),
        undefined,
        "a null target excludes",
    );
    assert.equal(r("patterns/list"), undefined, "the first target is missing");
    assert.equal(r("@scope/pkg"), "/app/node_modules/@scope/pkg/entry.js");
    assert.equal(r("@scope/pkg/hidden.js"), undefined);
    assert.equal(
        r("linked"),
        "/store/linked@1/node_modules/linked/index.js",
        "symbolic links resolve to the real path",
    );
    assert.equal(
        r("hoisted"),
        "/node_modules/hoisted/index.js",
        "node_modules of every ancestor",
    );
    assert.equal(r("#util"), "/app/src/util.js");
    assert.equal(r("#internal/a"), "/app/src/internal/a.js");
    assert.equal(
        r("#dep", "import"),
        "/app/node_modules/dep/esm.mjs",
        "imports may name packages",
    );
    assert.equal(r("#missing"), undefined);
    assert.equal(r("app"), "/app/src/index.js", "self-reference");
    assert.equal(r("app/feature"), "/app/src/feature.js");
    assert.equal(
        r("app/src/util.js"),
        undefined,
        "self-reference goes through exports",
    );
    assert.equal(
        new NodeResolver(fs, ["browser"]).resolve(
            "dep",
            "/app/x.js",
            "require",
        ),
        "/app/node_modules/dep/cjs.cjs",
        "node comes first in the package",
    );
});

test("package targets match Node for import and require, including rejected requests", () => {
    const ok = "./ok.cjs";
    const files: Record<string, string> = {
        "package.json": JSON.stringify({
            name: "app",
            exports: { "./public": ok, "./private": null },
            imports: {
                "#dep/*": "dep/*",
                "#self": "app/public",
                "#blocked": { node: null, default: ok },
                "#invalid": "../outside.cjs",
                "#fallback": ["dep/invalid", ok],
                "#missing": ["dep/missing", ok],
                "#external": ["nona-absent-fixture-777", ok],
                "#file/*": "./lib/*.cjs",
                "#encoded/*": "./lib/*%20%2520.cjs",
            },
        }),
        "node_modules/dep/package.json": JSON.stringify({
            exports: {
                ".": {
                    node: { import: "./esm.cjs", require: ok },
                    default: null,
                },
                "./nested": { node: { browser: null }, default: ok },
                "./numeric": { "0": null, default: ok },
                "./nonindex": { "01": null, "4294967295": null, default: ok },
                "./sync": { "module-sync": ok, default: null },
                "./blocked": { node: null, default: ok },
                "./empty": { node: [], default: ok },
                "./unmatched": { node: [{ browser: null }], default: ok },
                "./invalid": { node: "../outside.cjs", default: ok },
                "./invalid-array": [null, "../outside.cjs", { browser: ok }],
                "./blocked-array": ["../outside.cjs", null],
                "./invalid-type": 42,
                "./invalid-path": "./lib/../ok.cjs",
                "./encoded-space": "./my%20entry.mjs",
                "./encoded-dot": "./%2e%2e/ok.cjs",
                "./encoded-modules": "./%6eode_modules/ok.cjs",
                "./encoded-separator": "./lib%2fok.cjs",
                "./missing": { node: "./absent.cjs", default: ok },
                "./array": ["./absent.cjs", ok],
                "./fallback": ["../outside.cjs", null, { browser: null }, ok],
                "./exact": "./ok",
                "./lib/*": "./lib/*.cjs",
                "./lib/*.js": "./*.cjs",
                "./lib/private/*": null,
                "./lib/hidden": null,
            },
        }),
        "node_modules/dep/my entry.mjs": "export default import.meta.filename;",
        "node_modules/legacy/package.json": JSON.stringify({
            exports: null,
            main: ok,
            module: "./other.cjs",
        }),
        "node_modules/mixed/package.json": JSON.stringify({
            exports: { ".": ok, default: ok },
        }),
    };
    for (const file of [
        "ok.cjs",
        "lib/a.cjs",
        "lib/a %20.cjs",
        "node_modules/app/private.js",
        "node_modules/dep/ok.cjs",
        "node_modules/dep/esm.cjs",
        "node_modules/dep/lib/ok.js.cjs",
        "node_modules/dep/lib/.js.cjs",
        "node_modules/dep/lib/hidden.cjs",
        "node_modules/dep/lib/private/a.cjs",
        "node_modules/dep/lib/node_modules/a.cjs",
        "node_modules/legacy/ok.cjs",
        "node_modules/legacy/other.cjs",
        "node_modules/mixed/ok.cjs",
    ])
        files[file] = "module.exports = __filename;";

    // Use real loads: import.meta.resolve alone also returns URLs for missing files.
    // The check workflow pins process.execPath to Node 26.9.0.
    const requests = [
        "dep",
        "dep/nested",
        "dep/numeric",
        "dep/nonindex",
        "dep/sync",
        "dep/blocked",
        "dep/empty",
        "dep/unmatched",
        "dep/invalid",
        "dep/invalid-array",
        "dep/blocked-array",
        "dep/invalid-type",
        "dep/invalid-path",
        "dep/encoded-space",
        "dep/encoded-dot",
        "dep/encoded-modules",
        "dep/encoded-separator",
        "dep/missing",
        "dep/array",
        "dep/fallback",
        "dep/exact",
        "dep/lib/ok.js",
        "dep/lib/.js",
        "dep/lib/private/a",
        "dep/lib/hidden",
        "dep/lib/node_modules/a",
        "#dep/nested",
        "#self",
        "app/private",
        "#blocked",
        "#invalid",
        "#fallback",
        "#missing",
        "#external",
        "#file/a",
        "#file/../ok",
        "#encoded/a",
        "legacy",
        "mixed",
    ];
    files["oracle.mjs"] = `
import {createRequire} from "node:module";
import {relative, sep} from "node:path";
const require = createRequire(import.meta.url);
for (const id of ${JSON.stringify(requests)}) {
    for (const kind of ["import", "require"]) {
        try {
            const loaded = kind === "import" ? await import(id) : require(id);
            const file = loaded.default ?? loaded;
            console.log("/app/" + relative(process.cwd(), file).split(sep).join("/"));
        } catch (error) {
            if (!error.code) throw error;
            console.log(error.code);
        }
    }
}`;
    const resolver = new NodeResolver(
        virtualFs(
            Object.fromEntries(
                Object.entries(files).map(([path, text]) => [
                    "/app/" + path,
                    text,
                ]),
            ),
        ),
    );
    const directory = mkdtempSync(join(tmpdir(), "nona-npm-map-"));
    try {
        writeTree(directory, files);
        const oracle = spawnSync(process.execPath, ["oracle.mjs"], {
            cwd: directory,
            encoding: "utf8",
            windowsHide: true,
            timeout: 20_000,
        });
        assert.equal(oracle.status, 0, oracle.stderr);
        const expected = oracle.stdout.trim().split(/\r?\n/);
        assert.equal(expected.length, 2 * requests.length);
        for (const id of requests) {
            for (const kind of ["import", "require"] as const) {
                const result = resolver.resolveRequest(
                    id,
                    "/app/oracle.mjs",
                    kind,
                );
                assert.equal(
                    result.path ?? resolutionErrorCode(result.failure, kind),
                    expected.shift(),
                    `${kind} ${id}`,
                );
            }
        }
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test("imports arrays retain the selected package after invalid external targets", () => {
    const resolver = new NodeResolver(
        virtualFs({
            "/app/package.json": JSON.stringify({
                name: "app",
                imports: {
                    "#x": ["dep/invalid", "./ok.cjs"],
                    "#missing": [
                        { node: ["dep/invalid"] },
                        "dep/missing",
                        "./ok.cjs",
                    ],
                    "#invalid": [null, "dep/invalid"],
                    "#blocked": ["dep/invalid", null],
                },
            }),
            "/app/ok.cjs": "",
            "/app/node_modules/dep/package.json": JSON.stringify({
                name: "dep",
                exports: {
                    "./invalid": "../outside.cjs",
                    "./missing": "./absent.cjs",
                },
            }),
        }),
    );
    for (const kind of ["import", "require", "require.resolve"] as const) {
        const lookup = (id: string) =>
            resolver.resolveRequest(id, "/app/main.cjs", kind);
        const local = lookup("#x");
        assert.equal(local.path, "/app/ok.cjs");
        assert.equal(local.package?.name, "app");
        const missing = lookup("#missing");
        assert.equal(missing.failure, "missing-entry");
        assert.equal(missing.package?.name, "dep");
        assert.match(missing.reason!, /absent\.cjs/);
        const invalid = lookup("#invalid");
        assert.equal(invalid.failure, "invalid-target");
        assert.equal(invalid.package?.name, "dep");
        assert.match(invalid.reason!, /exports.*outside\.cjs/);
        const blocked = lookup("#blocked");
        assert.equal(blocked.failure, "undefined-import");
        assert.equal(blocked.package?.name, "app");
    }
});

test("package targets reject malformed escapes and traversal after substitution", () => {
    const resolver = new NodeResolver(
        virtualFs({
            "/app/package.json": JSON.stringify({
                imports: {
                    "#bad": "./bad%ZZ.cjs",
                    "#null": "./bad%00.cjs",
                    "#separator": "./lib%5Cok.cjs",
                    "#pattern/*": "./%2e%2*/outside.cjs",
                },
            }),
            "/app/bad%ZZ.cjs": "",
            "/app/lib/ok.cjs": "",
            "/outside.cjs": "",
        }),
    );
    for (const id of ["#bad", "#null", "#separator", "#pattern/e"]) {
        const result = resolver.resolveRequest(id, "/app/main.cjs", "require");
        assert.equal(result.failure, "invalid-specifier", id);
        assert.equal(result.path, undefined, id);
    }
});

test("files are CommonJS or ES modules by their syntax when no type says", () => {
    assert.equal(detectFormat('import x from "y"; x();'), "module");
    assert.equal(detectFormat("export const a = 1;"), "module");
    assert.equal(detectFormat("console.log(import.meta.url)"), "module");
    assert.equal(
        detectFormat('const fs = require("fs"); module.exports = fs;'),
        "commonjs",
    );
    assert.equal(detectFormat("exports.a = 1;"), "commonjs");
    assert.equal(detectFormat("console.log(1)"), "module");
    assert.equal(
        detectFormat("var module = {}; module.x = 1;"),
        "module",
        "a declared name is not CommonJS",
    );
    assert.equal(
        detectFormat("with (a) { exports.b = 1 }"),
        "commonjs",
        "sloppy code",
    );
    assert.equal(
        detectFormat('const s = "import x from y"; require("z")'),
        "commonjs",
    );
});

test("the static scan finds requires and exported names as cjs-module-lexer does", () => {
    const program = (text: string) =>
        parse(lex(`(function (exports, require, module) {${text}\n})`));
    const analysis = analyzeCommonJs(
        program(`
  'use strict';
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.b = exports.a = void 0;
  const x = require('./x'), y = require(\`./y\`);
  if (z) require('optional');
  require(name);
  exports.a = 1; exports.b = 2; module.exports.c = 3;
  Object.defineProperty(exports, 'd', { enumerable: true, get: function () { return x.d; } });
  __exportStar(require("./star"), exports);
  tslib.__exportStar(require("./star2"), exports);
  require.resolve('./resolved');
 `),
    );
    assert.deepEqual(analysis.requires, [
        "./x",
        "./y",
        "optional",
        "./star",
        "./star2",
    ]);
    assert.deepEqual(analysis.resolves, ["./resolved"]);
    assert.deepEqual(analysis.exportNames, ["__esModule", "b", "a", "c", "d"]);
    assert.deepEqual(analysis.reexports, ["./star", "./star2"]);
    const literal = analyzeCommonJs(
        program(
            `module.exports = { one, two: 2, 'three': 3, four() {}, ...rest, [computed]: 5 };`,
        ),
    );
    assert.deepEqual(literal.exportNames, ["one", "two", "three", "four"]);
    assert.deepEqual(
        analyzeCommonJs(program(`module.exports = require('./other');`))
            .reexports,
        ["./other"],
    );
});

test("a CommonJS program requires packages, JSON and builtins as Node does", () =>
    agree(
        {
            "package.json": JSON.stringify({ name: "app", version: "1.0.0" }),
            "index.js": String.raw`
'use strict';
const lib = require('lib');
const {name, version} = require('./package.json');
const path = require('node:path'), events = require('events'), fs = require('fs');
console.log(lib.greet('npm'), lib.count(), lib.count(), name, version);
console.log(path.basename('/a/b/c.txt'), typeof events, typeof events.EventEmitter, fs === require('node:fs'));
console.log(require('lib') === lib, require.main === module, module.id, typeof module.exports, this === module.exports);
console.log(typeof __filename, __filename.endsWith('index.js'), __dirname.length > 0, typeof require.resolve('lib'));
console.log(require.resolve('node:path'), require.resolve('lib').endsWith('main.js'));
for (const bad of ['missing-package', './missing', ['computed'][0]]) {
  try { require(bad); console.log('loaded', bad); } catch (error) { console.log(error.code, error.message.split('\n')[0]); }
}
try { require(42); } catch (error) { console.log(error.name, error.code); }
`,
            "node_modules/lib/package.json": JSON.stringify({
                name: "lib",
                main: "./src/main",
            }),
            "node_modules/lib/src/main.js": String.raw`
let counter = 0;
const helper = require('./helper');
module.exports = { greet: name => helper.prefix + name, count: () => ++counter };
`,
            "node_modules/lib/src/helper.js": `exports.prefix = 'hello, ';`,
        },
        "index.js",
    ));

test("constants aliases share an instance and match Node filesystem values and presence", () =>
    agree(
        {
            "main.cjs": String.raw`
const constants = require('constants'), prefixed = require('node:constants');
const {isBuiltin, builtinModules} = require('node:module');
const fs = require('fs');
console.log(constants === prefixed, isBuiltin('constants'), isBuiltin('node:constants'), builtinModules.includes('constants'));
// O_WRONLY and the presence of O_SYMLINK are used by graceful-fs/polyfills.js.
// Include flags absent on this host to catch fabricated undefined properties.
const names = Array.from(new Set(Object.keys(fs.constants).concat(['O_WRONLY', 'O_SYMLINK', 'O_NOATIME', 'O_DIRECT', 'S_IFBLK', 'S_IFSOCK', 'S_IXUSR']))).sort();
for (const name of names) {
    console.log(name, constants.hasOwnProperty(name), typeof constants[name], constants[name]);
}
`,
        },
        "main.cjs",
    ));

test("guarded and deferred failures retain causes without changing computed loads", () => {
    const { native } = runProject(
        {
            "app.cjs": `
function deferred(){require("never-called-777");}
const name="./ok.cjs";
if(false) require("./ok.cjs");
console.log(require(name));
try { require("blocked/private"); } catch (e) { console.log(e.code,e.message.includes("blocked@1.0.0"),e.message.includes("exports")); }
try { require.resolve("broken"); } catch (e) { console.log(e.message.includes("Invalid package configuration")); }
try { require("./addon.node"); } catch (e) { console.log(e.message.includes("Native addon")); }
try { require("node:missing"); } catch (e) { console.log(e.message.includes("Unsupported builtin")); }
try { require(["unknown"][0]); } catch (e) { console.log(e.code,e.message.includes("literal require")); }
import("broken").catch(e=>console.log(e.code, e.message.includes("Invalid package configuration")));
import("blocked/private").catch(e=>console.log(e.code,e.message.includes("blocked@1.0.0"),e.message.includes("exports")));
`,
            "ok.cjs": "module.exports=42;",
            "node_modules/blocked/package.json": JSON.stringify({
                name: "blocked",
                version: "1.0.0",
                exports: { "./private": null },
            }),
            "node_modules/broken/package.json": "{",
            "addon.node": "@",
        },
        "app.cjs",
    );
    assert.equal(
        native,
        "42\nERR_PACKAGE_PATH_NOT_EXPORTED true true\ntrue\ntrue\ntrue\nMODULE_NOT_FOUND true\nERR_INVALID_PACKAGE_CONFIG true\nERR_PACKAGE_PATH_NOT_EXPORTED true true\n",
    );
});

test("package errors match Node for require, require.resolve, direct and nested import()", () => {
    const files: Record<string, string> = {
        "package.json": JSON.stringify({ name: "app", imports: {} }),
        "node_modules/pkg/package.json": JSON.stringify({
            name: "pkg",
            exports: { "./hidden": null, "./invalid": "../outside.js" },
        }),
        "node_modules/mixed/package.json": JSON.stringify({
            exports: { ".": "./index.js", default: "./index.js" },
        }),
        "node_modules/broken/package.json": "{",
    };
    const cases = [
        ["pkg/hidden", "ERR_PACKAGE_PATH_NOT_EXPORTED"],
        ["pkg/invalid", "ERR_INVALID_PACKAGE_TARGET"],
        ["mixed", "ERR_INVALID_PACKAGE_CONFIG"],
        ["#undefined", "ERR_PACKAGE_IMPORT_NOT_DEFINED"],
        ["broken", "ERR_INVALID_PACKAGE_CONFIG"],
    ] as const;
    files["app.cjs"] =
        "(async () => {\n" +
        cases
            .map(([id], i) => {
                files[`lazy${i}.mjs`] = `import "${id}";`;
                return `
try { require("${id}"); } catch (e) { console.log(e.code); }
try { require.resolve("${id}"); } catch (e) { console.log(e.code); }
try { await import("${id}"); } catch (e) { console.log(e.code); }
try { await import("./lazy${i}.mjs"); } catch (e) { console.log(e.code); }
`;
            })
            .join("") +
        "})();";
    const { native, oracle } = runProject(files, "app.cjs");
    assert.equal(
        oracle,
        cases.map(([, code]) => (code + "\n").repeat(4)).join(""),
    );
    assert.equal(native, oracle);
});

test("guarded and unused CommonJS loads defer syntax errors to require()", () =>
    agree(
        {
            "app.cjs": `
function unused() { return require("./unused.cjs"); }
console.log(require.resolve("./bad.cjs").endsWith("bad.cjs"));
try { require("./bad.cjs"); } catch (e) { console.log("direct", e.name); }
try { require("plugin"); } catch (e) { console.log("transitive", e.name); }
console.log(require("./guarded.cjs"));
`,
            "unused.cjs": "const = ;",
            "bad.cjs": "const = ;",
            "node_modules/plugin/index.js":
                "module.exports = require('./peer.cjs');",
            "node_modules/plugin/peer.cjs": "exports.a = @;",
            "guarded.cjs":
                "try { module.exports = require('./bad.cjs'); } catch (e) { module.exports = e.name; }",
        },
        "app.cjs",
    ));

test("incomplete CommonJS assignments report syntax errors at the original EOF", () => {
    const source = "module.exports =";
    const { native, oracle } = runProject(
        {
            "app.cjs": `
function unused() { require("./unused.cjs"); }
try { require("./bad.cjs"); } catch (e) { console.log(e.name, e.message); }
`,
            "unused.cjs": source,
            "bad.cjs": source,
        },
        "app.cjs",
    );
    assert.match(oracle, /^SyntaxError /);
    assert.match(native, /^SyntaxError .*bad\.cjs:1:17: /);

    const result = compile("import './bad.cjs';", {
        fileName: resolve("app.mjs"),
        module: true,
        target: "linux-x64",
        moduleHost: new NodeModuleHost(
            virtualFs({ [modulePath("bad.cjs")]: source }),
        ),
    });
    if (result.ok) assert.fail("static import should fail");
    const diagnostic = result.diagnostics[0]!;
    assert.equal(diagnostic.code, "E_SYNTAX");
    assert.equal(diagnostic.file, modulePath("bad.cjs"));
    assert.deepEqual(diagnostic.span, {
        start: source.length,
        end: source.length,
    });
});

test("JSON and binding errors are catchable only when the require runs", () => {
    const { native, oracle } = runProject(
        {
            "app.cjs": `
function unused() { require("./unused.cjs"); require("./unused.json"); }
console.log(require.resolve("./bad.json").endsWith("bad.json"));
try { require("./bad.json"); } catch (e) { console.log(e.name); }
try { require("./bad.cjs"); } catch (e) { console.log(e.name); }
try { require("./plugin.cjs"); } catch (e) { console.log(e.name); }
try { require("./plugin.mjs"); } catch (e) { console.log(e.name); }
try { require("./data.mjs"); } catch (e) { console.log(e.name); }
`,
            "unused.cjs": "let x; let x;",
            "unused.json": "{",
            "bad.json": "[1,",
            "bad.cjs": "const x = 1; const x = 2;",
            "plugin.cjs": "module.exports = require('./bad.json');",
            "plugin.mjs": "import './bad.cjs';",
            "data.mjs": "import data from './bad.json' with { type: 'json' };",
        },
        "app.cjs",
    );
    assert.equal(oracle, "true\n" + "SyntaxError\n".repeat(5));
    assert.equal(native, oracle);
});

test("lazy ES module binding errors throw or reject before evaluation", () => {
    const { native, oracle } = runProject(
        {
            "app.cjs": `
function unused() { require("./unused.mjs"); import("./unused-import.mjs"); }
try { require("./duplicate.mjs"); } catch (e) { console.log("direct", e.name); }
try { require("./plugin.mjs"); } catch (e) { console.log("nested", e.name); }
import("./bad-export.mjs").catch(e => console.log("rejected", e.name));
console.log("continued");
`,
            "unused.mjs": "export {unbound};",
            "unused-import.mjs": "function f(){ let x; let x; }",
            "duplicate.mjs": "function f(){ let x; let x; }",
            "plugin.mjs":
                "import './effect.mjs'; export * from './nested.mjs';",
            "effect.mjs": "console.log('unexpected side effect');",
            "nested.mjs": "export {unbound};",
            "bad-export.mjs": "export {unbound};",
        },
        "app.cjs",
    );
    assert.equal(
        oracle,
        "direct SyntaxError\nnested SyntaxError\ncontinued\nrejected SyntaxError\n",
    );
    assert.equal(native, oracle);
});

test("top-level await self-require before and after suspension", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './sync.mjs';
const req = createRequire(import.meta.url);
function probe(phase) {
    try { req('./main.mjs'); } catch (e) { console.log(phase, e.code); }
}
probe('before');
await 0;
probe('after');
`,
            "sync.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
try { req('./sync.mjs'); } catch (e) { console.log('sync', e.code); }
`,
        },
        "main.mjs",
    ));

test("require checks early and linking errors before rejecting top-level await", () =>
    agree(
        {
            "main.cjs": `
try { require("./direct.mjs"); } catch (e) { console.log("direct", e.name); }
try { require("./outer.mjs"); } catch (e) { console.log("nested", e.name); }
try { require("./link.mjs"); } catch (e) { console.log("link", e.name); }
try { require("./missing.mjs"); } catch (e) { console.log("missing", e.code); }
function probe() {
    try { require("./valid.mjs"); } catch (e) { console.log("valid", e.code); }
}
probe();
console.log("import");
import("./valid.mjs").then(probe);
`,
            "direct.mjs": "let x; let x; await 0;",
            "outer.mjs": "import './effect.mjs'; import './nested.mjs';",
            "nested.mjs": "function f() { let x; let x; } await 0;",
            "link.mjs":
                "import './valid.mjs'; import { absent } from './effect.mjs';",
            "missing.mjs": "await 0; import './absent.mjs';",
            "valid.mjs": "import './effect.mjs'; import './async.mjs';",
            "async.mjs": "console.log('async'); await 0;",
            "effect.mjs": "console.log('effect');",
        },
        "main.cjs",
    ));

test("deferred import errors identify the physical CommonJS package and chain", () => {
    const { native } = runProject(
        {
            "app.cjs": "require('plugin');",
            "node_modules/plugin/package.json":
                '{"name":"plugin","version":"1.2.3","main":"index.cjs"}',
            "node_modules/plugin/index.cjs":
                "import('missing-peer-777').catch(e => console.log(e.message));",
        },
        "app.cjs",
    );
    assert.match(native, /missing-peer-777/);
    assert.match(native, /plugin@1\.2\.3/);
    assert.match(native, /Import chain: .*app\.cjs -> .*index\.cjs/);
    assert.doesNotMatch(native, /\?commonjs/);
});

test("require.resolve returns addon paths even alongside unsupported loads", () => {
    const { native, oracle } = runProject(
        {
            "app.cjs": `
console.log(require.resolve("./only.node").endsWith("only.node"));
try { require("./addon.node"); } catch { console.log("rejected"); }
console.log(require.resolve("./addon.node").endsWith("addon.node"));
console.log(require.resolve("./addon").endsWith("addon.node"));
console.log(require.resolve("./folder").endsWith("index.node"));
console.log(require("./entry"), require("./with-main"));
try { require("./folder"); } catch { console.log("rejected"); }
`,
            "only.node": "@",
            "addon.node": "@",
            "addon.cjs": "module.exports = 1;",
            "folder/index.node": "@",
            "folder/index.mjs": "export default 2;",
            "folder.cjs": "module.exports = 3;",
            "entry.mjs": "export default 4;",
            "entry/index.js": "module.exports = 5;",
            "with-main.cjs": "module.exports = 6;",
            "with-main/package.json": '{"main":"./value.js"}',
            "with-main/value.js": "module.exports = 7;",
        },
        "app.cjs",
    );
    assert.equal(oracle, "true\nrejected\ntrue\ntrue\ntrue\n5 7\nrejected\n");
    assert.equal(native, oracle);
});

test("require.resolve alone never reads the plugin source", () => {
    const fs = virtualFs({
        "/app.cjs": "module.exports = require.resolve('plugin');",
        "/node_modules/plugin/package.json": '{"main":"index.mjs"}',
        "/node_modules/plugin/index.mjs": "import './nested/file.js';",
    });
    const resolved: string[] = [];
    const host = new NodeModuleHost(
        {
            ...fs,
            read(path) {
                assert.notEqual(path, "/node_modules/plugin/index.mjs");
                return fs.read(path);
            },
        },
        { onResolvedFile: (path) => resolved.push(path) },
    );
    assert.ok(host.program("/app.cjs" + factorySuffix));
    assert.deepEqual(resolved, ["/node_modules/plugin/index.mjs"]);
});

test("dynamic imports protect resolved source files even if reading fails", () => {
    const resolved: string[] = [];
    const host = new NodeModuleHost(
        {
            ...virtualFs({ "/plugin.mjs": "" }),
            read: () => undefined,
        },
        { onResolvedFile: (path) => resolved.push(path) },
    );
    loadModuleGraph(
        "/app.mjs",
        'import("./plugin.mjs"); import("./missing.mjs");',
        host,
    );
    assert.deepEqual(resolved, ["/plugin.mjs"]);
});

test("lazy imports protect resolved resources before a failed byte read", () => {
    const events: string[] = [];
    const host = new NodeModuleHost(
        {
            ...virtualFs(
                {
                    "/lazy.mjs": "import data from 'nona:bytes:./asset.bin';",
                    "/real.bin": "",
                },
                { "/asset.bin": "/real.bin" },
            ),
            readBytes(path) {
                events.push("read " + path);
                return undefined;
            },
        },
        { onResolvedFile: (path) => events.push("protect " + path) },
    );
    const records = loadModuleGraph("/app.mjs", 'import("./lazy.mjs");', host);
    assert.deepEqual(events, [
        "protect /lazy.mjs",
        "protect /real.bin",
        "read /real.bin",
    ]);
    const lazy = records.find((record) => record.path === "/lazy.mjs");
    assert.match(
        lazy?.loadError ?? "",
        /Cannot read resource file \/real\.bin/,
    );
});

test("require.resolve protects a filename even when a shared load cannot read it", () => {
    const source = `
console.log(require.resolve("./plugin.cjs"));
try { require("./plugin.cjs"); } catch (e) { console.log(e.name, e.code, e.message); }
console.log("continued");
`;
    const plugin = modulePath("plugin.cjs");
    const fs = virtualFs({
        [modulePath("app.cjs")]: source,
        [plugin]: "module.exports = 42;",
    });
    const protectedFiles: string[] = [];
    const requests: string[] = [];
    const host = new NodeModuleHost(
        {
            ...fs,
            read(path) {
                return path === plugin ? undefined : fs.read(path);
            },
        },
        {
            onResolvedFile: (path) => protectedFiles.push(path),
            onResolution: (event) => requests.push(event.kind),
        },
    );
    const result = compile(source, {
        fileName: resolve("app.cjs"),
        moduleHost: host,
        target: requireHostTarget(),
    });
    if (!result.ok) assert.fail(JSON.stringify(result.diagnostics));
    assert.deepEqual(protectedFiles, [resolve("plugin.cjs")]);
    assert.deepEqual(requests, ["require"]);
    const native = runNative(result.image);
    assert.equal(native.status, 0, native.stderr.toString());
    const output = native.stdout.toString();
    assert.equal(output.split("\n")[0], resolve("plugin.cjs"));
    assert.match(
        output,
        /Error ERR_MODULE_NOT_FOUND Cannot read module .*plugin\.cjs/,
    );
    assert.ok(output.includes("imported from " + resolve("app.cjs")));
    assert.doesNotMatch(output, /\?commonjs|nona:internal/);
    assert.match(output, /\ncontinued\n$/);
});

test("require.resolve skips plugin dependencies and require defers invalid package scopes", () => {
    const { native, oracle } = runProject(
        {
            "app.cjs": `
console.log(require.resolve("./resolve-only.mjs").endsWith("resolve-only.mjs"));
console.log(require.resolve("./plugin.mjs").endsWith("plugin.mjs"));
try { require("./plugin.mjs"); } catch (e) { console.log(e.code); }
try { require("./nested/file.js"); } catch (e) { console.log(e.code); }
try { require("./async.mjs"); } catch (e) { console.log(e.code); }
try { require("./siblings.mjs"); } catch (e) { console.log(e.code); }
`,
            "resolve-only.mjs": "import './nested/file.js';",
            "plugin.mjs": "import './effect.mjs'; import './nested/file.js';",
            "async.mjs": "import './nested/file.js'; await 0;",
            "siblings.mjs": "import './await.mjs'; import './nested/file.js';",
            "await.mjs": "console.log('unexpected side effect'); await 0;",
            "effect.mjs": "console.log('unexpected side effect');",
            "nested/file.js": "export const value = 1;",
            "nested/package.json": "{",
        },
        "app.cjs",
    );
    assert.equal(
        oracle,
        "true\ntrue\n" + "ERR_INVALID_PACKAGE_CONFIG\n".repeat(4),
    );
    assert.equal(native, oracle);
});

test("a static facade can re-export a guarded CommonJS fallback", () =>
    agree(
        {
            "app.mjs":
                "import result from './plugin.cjs'; console.log(result);",
            "plugin.cjs":
                "try { module.exports = require('./bad.cjs'); } catch (e) { module.exports = e.name; }",
            "bad.cjs": "const = ;",
        },
        "app.mjs",
    ));

test("malformed CommonJS facades fail only when their deferred graph loads", () =>
    agree(
        {
            "app.cjs": `
function unused() { return import("./unused.cjs"); }
try { require("./plugin.mjs"); } catch (e) { console.log("guarded", e.name); }
console.log("continued");
import("./direct.cjs").catch(e => console.log("direct", e.name));
`,
            "plugin.mjs": "import './bad.cjs';",
            "unused.cjs": "const = ;",
            "bad.cjs": "const = ;",
            "direct.cjs": "const = ;",
        },
        "app.cjs",
    ));

test("classic scripts defer facade errors and preserve package import failures", () =>
    agree(
        {
            "package.json": JSON.stringify({ name: "app", imports: {} }),
            "app.js": `
function unused() { return import("./bad.cjs"); }
import("#missing").catch(e => console.log(e.code));
`,
            "bad.cjs": "const = ;",
        },
        "app.js",
    ));

test("static imports still reject malformed modules discovered lazily", () => {
    for (const [file, source, code] of [
        ["bad.cjs", "const = ;", "E_SYNTAX"],
        ["bad.cjs", "let x; let x;", "E_BIND"],
        ["bad.mjs", "function f(){ let x; let x; }", "E_BIND"],
        ["bad.mjs", "export {unbound};", "E_BIND"],
        ["bad.json", "{", "E_MODULE"],
        ["nested/file.js", "export {};", "E_MODULE"],
    ] as const) {
        const result = compile(`import './first.mjs'; import './${file}';`, {
            fileName: resolve("app.mjs"),
            module: true,
            target: "linux-x64",
            moduleHost: new NodeModuleHost(
                virtualFs({
                    [modulePath("first.mjs")]:
                        `function unused() { import('./${file}'); }`,
                    [modulePath(file)]: source,
                    [modulePath("nested/package.json")]: "{",
                }),
            ),
        });
        if (result.ok) assert.fail("static import should fail");
        assert.equal(result.diagnostics[0]!.file, modulePath(file));
        assert.equal(result.diagnostics[0]!.code, code);
    }
});

test("guarded and unused ES module graphs defer missing peers until require or import", () => {
    const { native, oracle } = runProject(
        {
            "app.cjs": `
function unused() { require("./unused.mjs"); import("./unused.mjs"); }
try { require("plugin"); } catch (e) { console.log("fallback", e.code, e.message.includes("optional-peer-777")); }
import("./lazy.mjs").catch(e => console.log("rejected", e.code, e.message.includes("optional-peer-777")));
console.log("continued");
`,
            "node_modules/plugin/package.json": JSON.stringify({
                main: "index.mjs",
            }),
            "node_modules/plugin/index.mjs":
                "import 'optional-peer-777'; export const value = 1;",
            "unused.mjs": "import 'unused-peer-777';",
            "lazy.mjs":
                "import './effect.mjs'; export {value} from './nested.mjs';",
            "effect.mjs": "console.log('unexpected side effect');",
            "nested.mjs":
                "import './lazy.mjs'; import 'optional-peer-777'; export const value = 2;",
        },
        "app.cjs",
    );
    assert.equal(
        oracle,
        "fallback ERR_MODULE_NOT_FOUND true\ncontinued\nrejected ERR_MODULE_NOT_FOUND true\n",
    );
    assert.equal(native, oracle);
});

test("constants supports default and named ES module imports with CommonJS identity", () =>
    agree(
        {
            "main.mjs": String.raw`
import constants, {O_WRONLY, O_CREAT, S_IFMT, COPYFILE_EXCL} from 'node:constants';
import bare from 'constants';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
console.log(constants === bare, constants === require('constants'), bare === require('node:constants'));
console.log(O_WRONLY, O_CREAT, S_IFMT, COPYFILE_EXCL, constants.O_WRONLY === O_WRONLY);
`,
        },
        "main.mjs",
    ));

test("constants cross-compilation selects target flags and omits absent exports", async () => {
    const cases: [
        Target,
        number,
        number | undefined,
        number | undefined,
        number | undefined,
    ][] = [
        ["linux-x64", 64, 65536, 16384, undefined],
        ["linux-arm64", 64, 16384, 65536, undefined],
        ["win32-x64", 256, undefined, 33554432, undefined],
        ["win32-arm64", 256, undefined, 33554432, undefined],
        ["darwin-x64", 512, 1048576, undefined, 2097152],
        ["darwin-arm64", 512, 1048576, undefined, 2097152],
        ["freebsd-x64", 512, 131072, 65536, undefined],
        ["openbsd-x64", 512, 131072, undefined, undefined],
    ];
    for (const [target, create, directory, direct, symlink] of cases) {
        const host = withBuiltinModules(
            { resolve: () => undefined, read: () => undefined },
            target,
        );
        assert.equal(host.resolve("constants", "main.cjs"), "node:constants");
        const source = host.read("node:constants");
        assert.ok(source, target);
        const ns = await import(
            "data:text/javascript," + encodeURIComponent(source)
        );
        for (const [name, expected] of Object.entries({
            O_WRONLY: 1,
            O_CREAT: create,
            O_DIRECTORY: directory,
            O_DIRECT: direct,
            O_SYMLINK: symlink,
        })) {
            assert.equal(ns.default[name], expected, target + " " + name);
            assert.equal(
                Object.hasOwn(ns.default, name),
                expected !== undefined,
                target + " " + name,
            );
            assert.equal(
                Object.hasOwn(ns, name),
                expected !== undefined,
                target + " export " + name,
            );
            assert.equal(ns[name], expected, target + " named " + name);
        }
    }
});

test("builtin request and resolve agree on KeyObject module visibility", () => {
    const host = withBuiltinModules(
        {
            resolve: () => undefined,
            read: () => undefined,
            request: (_specifier, _referrer, _kind, _span, builtin) =>
                builtin ?? {},
        },
        "win32-x64",
    );
    const provider = "nona:internal/key-object";
    for (const referrer of ["main.mjs", "node:crypto", "node:util"]) {
        const expected = referrer === "main.mjs" ? undefined : provider;
        assert.equal(host.resolve(provider, referrer), expected);
        for (const kind of ["import", "import()"] as const) {
            const result = host.request!(provider, referrer, kind, {
                start: 0,
                end: 1,
            });
            assert.equal(result.path, expected);
        }
    }
});

test("graceful-fs loads its constants polyfills and reads files through callbacks", () => {
    const files: Record<string, string> = {
        "main.cjs": String.raw`
const fs = require('graceful-fs');
console.log('graceful-fs loaded', typeof fs.gracefulify, typeof fs.readFile);
let callbacks = 0;
fs.readFile('existing.txt', 'utf8', function (error, text) {
    if (error) throw error;
    console.log('read', text);
    callbacks++;
    fs.readFile('missing.txt', 'utf8', function (missing, data) {
        if (!missing || missing.code !== 'ENOENT') throw new Error('expected ENOENT');
        console.log('missing', missing.code, missing.path.endsWith('missing.txt'), data === undefined);
        callbacks++;
    });
});
process.on('exit', function () { console.log('callbacks', callbacks); });
`,
        "existing.txt": "graceful fixture",
    };
    for (const name of [
        "package.json",
        "graceful-fs.js",
        "polyfills.js",
        "legacy-streams.js",
        "clone.js",
    ])
        files["node_modules/graceful-fs/" + name] = readFileSync(
            join("tests", "fixtures", "graceful-fs", name),
            "utf8",
        );
    const { native, oracle } = runProject(files, "main.cjs");
    assert.equal(
        oracle,
        "graceful-fs loaded function function\nread graceful fixture\nmissing ENOENT true true\ncallbacks 2\n",
    );
    assert.equal(native, oracle);
});

// Preserve the coordinator's public comparison input, including line endings.
function verifyUpdaterLoadFixture(directory: string): void {
    for (const [name, hash] of Object.entries({
        "package-lock.json":
            "366fd616dc7b29d018c204fa21e2e485d82b9f3324438bc1eaa83830f8d6cf2f",
        "package.json":
            "15b137fc4a0f3e284aa3c9f64cfcdfc3ede40087ad321ccd35c40576bbb976d7",
        "probe.cjs":
            "8b1e1b35d187e589b1af871443adea3c99b06cded5398665dc562b30553273f3",
    }))
        assert.equal(
            createHash("sha256")
                .update(readFileSync(join(directory, name)))
                .digest("hex"),
            hash,
            name + " must retain the public comparison bytes",
        );
}

test("electron-updater public fixture retains the exact comparison inputs", () => {
    verifyUpdaterLoadFixture(join("tests", "fixtures", "updater-load"));
});

test(
    "electron-updater public load-only probe passes on Linux after the constants fix",
    { skip: process.env.NONA_UPDATER_LOAD_INTEGRATION !== "1" },
    (t) => {
        assert.equal(process.platform, "linux");
        assert.equal(process.arch, "x64");
        assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
        const baselineCli = process.env.NONA_UPDATER_BASELINE_CLI;
        assert.ok(baselineCli, "the untouched v0.36.0 source CLI is required");
        const candidateCli = resolve("dist/cli.js");
        const baseline = resolve(baselineCli);
        const directory = mkdtempSync(join(tmpdir(), "nona-updater-load-"));
        try {
            const fixture = join("tests", "fixtures", "updater-load");
            verifyUpdaterLoadFixture(fixture);
            for (const name of [
                "package.json",
                "package-lock.json",
                "probe.cjs",
            ])
                writeFileSync(
                    join(directory, name),
                    readFileSync(join(fixture, name)),
                );
            const run = (
                command: string,
                args: string[],
                timeout = 120_000,
            ) => {
                const result = spawnSync(command, args, {
                    cwd: directory,
                    encoding: "utf8",
                    timeout,
                    maxBuffer: 8 * 1024 * 1024,
                    env: { ...process.env, NONA_CACHE: "0", NODE_PATH: "" },
                });
                assert.ifError(result.error);
                assert.equal(result.signal, null, result.stderr);
                return result;
            };
            const succeeded = (result: ReturnType<typeof run>) =>
                assert.equal(result.status, 0, result.stdout + result.stderr);
            succeeded(
                run("npm", [
                    "ci",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ]),
            );
            verifyUpdaterLoadFixture(directory);
            const lock = JSON.parse(
                readFileSync(join(directory, "package-lock.json"), "utf8"),
            );
            for (const [name, version] of Object.entries({
                "electron-updater": "6.6.2",
                "graceful-fs": "4.2.11",
                "fs-extra": "10.1.0",
            })) {
                assert.equal(
                    lock.packages["node_modules/" + name].version,
                    version,
                );
                const installed = JSON.parse(
                    readFileSync(
                        join(directory, "node_modules", name, "package.json"),
                        "utf8",
                    ),
                );
                assert.equal(installed.version, version, name);
                t.diagnostic(name + " " + version);
            }
            for (const [name, cli] of [
                ["v0.36.0", baseline],
                ["candidate", candidateCli],
            ] as const) {
                const executable = join(directory, name);
                succeeded(
                    run(process.execPath, [
                        cli,
                        "build",
                        "probe.cjs",
                        "--target",
                        "linux-x64",
                        "-o",
                        executable,
                    ]),
                );
                const image = readFileSync(executable);
                assert.deepEqual(
                    image.subarray(0, 5),
                    Buffer.from([0x7f, 69, 76, 70, 2]),
                );
                assert.equal(image.readUInt16LE(18), 62, "ELF x86-64");
                const result = run(executable, [], 30_000);
                if (name === "candidate") {
                    succeeded(result);
                    assert.equal(result.stdout, "AppUpdater function\n");
                    assert.equal(result.stderr, "");
                } else {
                    assert.equal(
                        result.status,
                        1,
                        result.stdout + result.stderr,
                    );
                    assert.equal(result.stdout, "");
                    assert.match(
                        result.stderr.replaceAll(directory, "<fixture>"),
                        /^Error: Cannot find module 'constants'\nRequire stack:\n- <fixture>\/node_modules\/graceful-fs\/polyfills\.js\n(?:- <fixture>\/node_modules\/[^\n]+\n)*- <fixture>\/probe\.cjs\n$/,
                    );
                }
                t.diagnostic(
                    name +
                        ": " +
                        result.status +
                        "\n" +
                        result.stdout +
                        result.stderr,
                );
                verifyUpdaterLoadFixture(directory);
            }
            verifyUpdaterLoadFixture(fixture);
        } finally {
            removeTemporaryDirectory(directory);
        }
    },
);

test("CommonJS cycles see partial exports; require.cache controls reloading; a module that throws is loaded again", () =>
    agree(
        {
            "main.js": String.raw`
const a = require('./a');
console.log('main', a.done, a.fromB);
const first = require('./counted');
delete require.cache[require.resolve('./counted')];
const second = require('./counted');
console.log(first === second, first.id, second.id, Object.keys(require.cache).length > 0);
for (let attempt = 0; attempt < 2; attempt++) {
  try { console.log('flaky', require('./flaky').ok); } catch (error) { console.log('flaky threw', error.message); }
}
console.log(module.children.length, module.children[0].exports === a, a.parentIsMain);
`,
            "a.js": String.raw`
exports.done = false;
const b = require('./b');
exports.fromB = b.sawPartial;
exports.done = true;
exports.parentIsMain = module.parent === require.main;
`,
            "b.js": String.raw`
const a = require('./a');
exports.sawPartial = 'a.done=' + a.done;
`,
            "counted.js": `globalThis.loads = (globalThis.loads || 0) + 1; exports.id = globalThis.loads;`,
            "flaky.js": `globalThis.flakyRuns = (globalThis.flakyRuns || 0) + 1; if (globalThis.flakyRuns === 1) throw new Error('first time'); exports.ok = 'second time';`,
        },
        "main.js",
    ));

test("conditional loads share one CommonJS instance across import(), require and createRequire", () =>
    agree(
        {
            "main.mjs": `
import { createRequire as makeRequire } from 'node:module';
import * as imported from 'dual';
import load from './load.cjs';
const req = makeRequire(import.meta.url);
console.log('entry', imported.kind);
const id = ['du', 'al'].join('');
const required = req(id);
console.log(required.kind, required === req('dual'), required.shared === imported.shared);
console.log(load(id) === required, req('path') === req('node:path'));
const sync = req('dual/sync');
console.log('sync', sync.shared === imported.shared, sync === req('dual/sync'));
const again = await import('dual');
console.log(again === imported, await import(id) === again);
`,
            "load.cjs": `
module.exports = id => {
    try { require('@nona-fixture/missing-optional'); } catch (e) { console.log('optional', e.code); }
    const value = require(id);
    console.log(value === require('dual'));
    return value;
};
`,
            "node_modules/dual/package.json": JSON.stringify({
                name: "dual",
                exports: {
                    ".": { import: "./import.mjs", require: "./require.cjs" },
                    "./sync": { import: "./import.mjs", require: "./sync.mjs" },
                },
            }),
            "node_modules/dual/import.mjs": `
import shared from './shared.cjs';
console.log('import branch');
export { shared };
export const kind = 'import';
`,
            "node_modules/dual/require.cjs": `
console.log('require branch');
exports.shared = require('./shared.cjs');
exports.kind = 'require';
`,
            "node_modules/dual/sync.mjs":
                "console.log('sync branch'); export { default as shared } from './shared.cjs';",
            "node_modules/dual/shared.cjs":
                "console.log('shared'); module.exports = {};",
        },
        "main.mjs",
    ));

test("a delayed import back to the CommonJS entry shares its completed exports", () =>
    agree(
        {
            "main.cjs": `
console.log('entry');
exports.phase = 'starting';
import('./back.mjs').then(ns => console.log('same', ns.entry === module.exports));
exports.phase = 'ready';
`,
            "back.mjs": `
import entry, { phase } from './main.cjs';
console.log('back', phase);
export { entry };
`,
        },
        "main.cjs",
    ));

test("failed synchronous ESM cycles reject later imports of completed members", () =>
    agree(
        {
            "main.cjs": `
let failure;
try { require('./a.mjs'); } catch (e) { failure = e; console.log(e.message); }
console.log('leaf', require('./leaf.mjs').value);
import('./b.mjs').then(
    () => console.log('unexpected'),
    e => console.log(e.message, e === failure)
);
`,
            "a.mjs": "import './b.mjs'; throw new Error('boom');",
            "b.mjs":
                "import './a.mjs'; import './leaf.mjs'; export const value = 1;",
            "leaf.mjs": "console.log('once'); export const value = 42;",
        },
        "main.cjs",
    ));

test("require(esm) runs at the call site and shares evaluation with import()", () =>
    agree(
        {
            "main.cjs": `
console.log('before');
if (false) require('./unused.mjs');
const first = require('./dep.mjs');
console.log('after', first === require('./dep.mjs'));
import('./dep.mjs').then(ns => console.log('import', ns.default === first.default));
`,
            "unused.mjs": "console.log('unused');",
            "dep.mjs": "console.log('dep'); export default {};",
        },
        "main.cjs",
    ));

test("CommonJS code is sloppy unless it says use strict, and its free names are globals", () =>
    agree(
        {
            "main.js": String.raw`
const sloppy = require('./sloppy'), strict = require('./strict');
console.log(sloppy.thisInFunction, sloppy.withValue, typeof leaked, leaked, sloppy.octal);
console.log(strict.thisInFunction, strict.assignError);
console.log(typeof global, global === globalThis, typeof process, typeof setTimeout);
`,
            "sloppy.js": String.raw`
function f() { return this === globalThis; }
var o = { v: 'with' };
with (o) { exports.withValue = v; }
leaked = 'implicit global';
exports.thisInFunction = f();
exports.octal = 010;
`,
            "strict.js": String.raw`
'use strict';
function f() { return this; }
exports.thisInFunction = String(f());
try { undeclaredInStrict = 1; } catch (error) { exports.assignError = error.name; }
`,
        },
        "main.js",
    ));

test("ES modules import CommonJS packages with named exports, and CommonJS requires ES modules", () =>
    agree(
        {
            "main.mjs": String.raw`
import lib, {alpha, beta, gamma, fromStar, fromReexport} from 'cjs-lib';
import * as namespace from 'cjs-lib';
import json from './data.json' with { type: 'json' };
import plain from 'plain-object';
import dual from 'dual';
import {createRequire} from './loader.cjs';
console.log(alpha, beta, gamma, fromStar, fromReexport, typeof lib, lib.alpha === alpha);
// Node.js 23 and later add a 'module.exports' export (Nona does too); Node.js 22 does not.
console.log(Object.keys(namespace).filter(k => k !== 'module.exports').sort().join(), namespace.default === lib, (namespace['module.exports'] ?? lib) === lib);
console.log(json.items.length, plain.x, plain.y, dual);
console.log(createRequire().kind, createRequire().value);
`,
            "data.json": JSON.stringify({ items: [1, 2, 3] }),
            "loader.cjs": String.raw`
const esm = require('./esm-dep.mjs');
exports.createRequire = () => ({ kind: typeof esm, value: esm.value });
`,
            "esm-dep.mjs": `export const value = 'from esm';`,
            "node_modules/cjs-lib/package.json": JSON.stringify({
                name: "cjs-lib",
            }),
            "node_modules/cjs-lib/index.js": String.raw`
'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.alpha = 'a';
module.exports.beta = 'b';
Object.defineProperty(exports, 'gamma', { enumerable: true, value: 'g' });
function __exportStar(m, e) { for (const k in m) if (k !== 'default' && !(k in e)) e[k] = m[k]; }
__exportStar(require('./star'), exports);
`,
            "node_modules/cjs-lib/star.js": String.raw`
exports.fromStar = 'star';
exports.fromReexport = require('./again').fromReexport;
`,
            "node_modules/cjs-lib/again.js": `module.exports = { fromReexport: 'again' };`,
            "node_modules/plain-object/package.json": JSON.stringify({
                name: "plain-object",
                main: "lib.js",
            }),
            "node_modules/plain-object/lib.js": `module.exports = { x: 1, y: 2 };`,
            "node_modules/dual/package.json": JSON.stringify({
                name: "dual",
                exports: { import: "./index.mjs", require: "./index.cjs" },
            }),
            "node_modules/dual/index.mjs": `export default 'dual esm';`,
            "node_modules/dual/index.cjs": `module.exports = 'dual cjs';`,
        },
        "main.mjs",
    ));

test("packages use exports patterns, imports, self-reference and type module", () =>
    agree(
        {
            "package.json": JSON.stringify({
                name: "app",
                type: "module",
                imports: { "#config": "./config.js", "#lib/*": "./lib/*.js" },
                exports: { ".": "./main.js", "./tools": "./lib/tools.js" },
            }),
            "main.js": String.raw`
import config from '#config';
import {tool} from '#lib/tools';
import {tool as again} from 'app/tools';
import feature from 'patterns/features/one';
import {required} from 'patterns/cjs';
console.log(config.mode, tool(), again === tool, feature, required);
`,
            "config.js": `export default { mode: 'module' };`,
            "lib/tools.js": `export function tool() { return 'tool'; }`,
            "node_modules/patterns/package.json": JSON.stringify({
                name: "patterns",
                exports: {
                    "./features/*": "./src/features/*.mjs",
                    "./cjs": { require: "./src/c.cjs", import: "./src/c.mjs" },
                },
            }),
            "node_modules/patterns/src/features/one.mjs": `export default 'feature one';`,
            "node_modules/patterns/src/c.mjs": `export const required = 'import condition';`,
            "node_modules/patterns/src/c.cjs": `exports.required = 'require condition';`,
        },
        "main.js",
    ));

const workspaceFiles = {
    "package.json": JSON.stringify({ imports: { "#path": "path" } }),
    "node_modules/path/index.js": "throw Error('shadowed builtin');",
    "node_modules/consumer/index.js":
        "module.exports = require('@demo/widget');",
    "packages/widget/package.json": JSON.stringify({
        name: "@demo/widget",
        exports: { ".": "./index.cjs", "./name": "./name.cjs" },
    }),
    "packages/widget/index.cjs": `
exports.version = require('@demo/version');
exports.name = require('@demo/widget/name');
`,
    "packages/widget/name.cjs":
        "module.exports = require('path').basename('/dir/widget');",
    "node_modules/@demo/version/package.json": '{"version":"1.0.0"}',
    "packages/node_modules/@demo/version/package.json": '{"version":"2.0.0"}',
    "node_modules/@demo/version/index.js":
        "module.exports = require('./package.json').version;",
    "packages/node_modules/@demo/version/index.js":
        "module.exports = require('./package.json').version;",
};
const workspaceLinks = [
    "node_modules/@demo/widget",
    "node_modules/consumer/node_modules/@demo/widget",
];

test("scoped transitive versions, builtin precedence and guarded optional loads match Node", () =>
    agree(
        {
            ...workspaceFiles,
            "main.mjs": `
import widget from './packages/widget/index.cjs';
import root from '@demo/version';
import path from '#path';
import builtin from 'node:path';
import guarded from './guarded.cjs';
console.log(widget.version, root, path === builtin, widget.name, guarded);
`,
            "guarded.cjs": `
try { require('#path'); } catch { exports.alias = 'rejected'; }
try { require('optional'); } catch { exports.optional = 'absent'; }
module.exports = exports.alias + '/' + exports.optional;
`,
            "node_modules/optional/package.json": JSON.stringify({
                exports: ["./missing.js", "./fallback.js"],
            }),
            "node_modules/optional/fallback.js":
                "module.exports = 'unexpected';",
        },
        "main.mjs",
    ));

test("the resolver reserves bare builtins without a host inventory", () => {
    const resolver = new NodeResolver(
        virtualFs({
            "/app/package.json": JSON.stringify({
                imports: { "#inspect": "inspector" },
            }),
            "/app/node_modules/inspector/index.js": "",
            "/app/node_modules/test/index.js": "",
        }),
    );
    for (const id of ["inspector", "#inspect"]) {
        for (const kind of ["import", "require"] as const) {
            const result = resolver.resolveRequest(id, "/app/main.js", kind);
            assert.equal(result.failure, "unsupported-builtin");
            assert.equal(result.path, undefined);
        }
    }
    // node:test requires the prefix. The bare name is an ordinary package.
    assert.equal(
        resolver.resolve("test", "/app/main.js", "import"),
        "/app/node_modules/test/index.js",
    );
});

test("require reports the rejected builtin URL for a matched imports alias", () => {
    const { native, oracle } = runProject(
        {
            "package.json": JSON.stringify({ imports: { "#path": "path" } }),
            "app.cjs": `
try { require("#path"); } catch (e) { console.log(e.name, e.code); }
try { require.resolve("#path"); } catch (e) { console.log(e.name, e.code); }
`,
        },
        "app.cjs",
    );
    assert.equal(oracle, "TypeError ERR_INVALID_URL_SCHEME\n".repeat(2));
    assert.equal(native, oracle);
});

test("imports aliases cannot load packages shadowing supported or unsupported builtins", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-npm-alias-"));
    try {
        writeTree(directory, {
            "package.json": JSON.stringify({
                imports: { "#path": "path", "#inspect": "inspector" },
            }),
            "node_modules/path/index.js": "throw Error('shadowed path');",
            "node_modules/inspector/index.js":
                "throw Error('shadowed inspector');",
        });
        const fileName = join(directory, "app.mjs");
        const entry = modulePath(fileName);
        const target = requireHostTarget();
        const resolver = nodeModuleHost(target).resolver;
        assert.equal(resolver.resolve("#path", entry, "import"), "node:path");
        const rejected = resolver.resolveRequest("#path", entry, "require");
        assert.equal(rejected.path, undefined);
        assert.equal(rejected.failure, "invalid-url-scheme");
        assert.match(rejected.reason!, /node:path/);
        for (const kind of ["import", "require"] as const) {
            const result = resolver.resolveRequest("#inspect", entry, kind);
            assert.equal(result.path, undefined);
            assert.equal(result.failure, "unsupported-builtin");
            assert.match(result.reason!, /Unsupported builtin 'inspector'/);
        }
        for (const name of ["inspector", "#inspect"]) {
            const result = compile(`import "${name}";`, {
                fileName,
                module: true,
                target,
            });
            if (result.ok) assert.fail(`${name} loaded the shadow package`);
            assert.equal(
                result.diagnostics[0]!.resolution?.failure,
                "unsupported-builtin",
            );
        }
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test("diagnostics channels share subscriptions and trace synchronous results", () =>
    agree(
        {
            "node_modules/diagnostics_channel/index.js":
                "throw Error('shadowed');",
            "main.cjs": `
const dc = require("node:diagnostics_channel");
const ch = require("diagnostics_channel").channel("sample");
const { builtinModules, isBuiltin } = require("node:module");
console.log(builtinModules.includes("diagnostics_channel"),
    isBuiltin("diagnostics_channel"), isBuiltin("node:diagnostics_channel"));
function receive(data, name) { console.log(name, data); }
dc.subscribe("sample", receive);
console.log(ch.hasSubscribers, ch === dc.channel("sample"));
ch.publish(42);
console.log(ch.unsubscribe(receive), dc.hasSubscribers("sample"));
const {AsyncLocalStorage} = require("node:async_hooks");
const store = new AsyncLocalStorage();
ch.bindStore(store, x => x + 1);
console.log(ch.runStores(5, function(x) {return store.getStore() + this.n + x;}, {n: 2}, 1));
console.log(ch.unbindStore(store), store.getStore());
const trace = dc.tracingChannel("op");
const handlers = {start: ctx => console.log(ctx.id), end: ctx => console.log(ctx.result)};
trace.subscribe(handlers);
console.log(trace.traceSync(n => n + 1, {id: "call"}, null, 7));
trace.unsubscribe(handlers);
console.log(trace.hasSubscribers);
trace.error.subscribe(ctx => console.log("error", ctx.error.message));
try {trace.traceSync(() => {throw Error("test");});} catch (err) {console.log(err.message);}
`,
        },
        "main.cjs",
    ));

test("virtual workspace links preserve canonical Windows paths for nested lookup", () => {
    const resolver = new NodeResolver(
        virtualFs(
            Object.fromEntries(
                Object.entries(workspaceFiles).map(([path, text]) => [
                    "/C:/app/" + path,
                    text,
                ]),
            ),
            Object.fromEntries(
                workspaceLinks.map((path) => [
                    "/C:/app/" + path,
                    "/C:/app/packages/widget",
                ]),
            ),
        ),
    );
    const main = "/C:/app/main.mjs";
    const widget = resolver.resolve("@demo/widget", main, "import");
    assert.equal(widget, "/C:/app/packages/widget/index.cjs");
    assert.equal(
        resolver.resolve(
            "@demo/widget",
            "/C:/app/node_modules/consumer/index.js",
            "require",
        ),
        widget,
    );
    assert.equal(
        resolver.resolve("@demo/version", widget, "require"),
        "/C:/app/packages/node_modules/@demo/version/index.js",
    );
    assert.equal(
        resolver.resolve("@demo/version", main, "import"),
        "/C:/app/node_modules/@demo/version/index.js",
    );
});

test("workspace junctions preserve realpath identity and scoped transitive versions", () =>
    agree(
        {
            ...workspaceFiles,
            "main.mjs": `
import widget from '@demo/widget';
import direct from './packages/widget/index.cjs';
import other from 'consumer';
import root from '@demo/version';
console.log(widget === direct, widget === other, widget.version, root, widget.name);
`,
        },
        "main.mjs",
        (directory) => {
            for (const link of workspaceLinks) {
                const path = join(directory, link);
                mkdirSync(dirname(path), { recursive: true });
                symlinkSync(
                    join(directory, "packages/widget"),
                    path,
                    "junction",
                );
            }
        },
    ));

test("pnpm-style linked packages are one module", () =>
    agree(
        {
            "index.js": String.raw`
const direct = require('linked');
const viaOther = require('other');
console.log(direct === viaOther.linked, direct.instance);
`,
            ".pnpm/linked@1.0.0/node_modules/linked/package.json":
                JSON.stringify({ name: "linked" }),
            ".pnpm/linked@1.0.0/node_modules/linked/index.js": `globalThis.instances = (globalThis.instances || 0) + 1; exports.instance = globalThis.instances;`,
            ".pnpm/other@1.0.0/node_modules/other/package.json": JSON.stringify(
                { name: "other" },
            ),
            ".pnpm/other@1.0.0/node_modules/other/index.js": `exports.linked = require('linked');`,
        },
        "index.js",
        (directory) => {
            const link = (target: string, path: string) => {
                mkdirSync(dirname(path), { recursive: true });
                symlinkSync(target, path, "junction");
            };
            link(
                join(directory, ".pnpm/linked@1.0.0/node_modules/linked"),
                join(directory, "node_modules/linked"),
            );
            link(
                join(directory, ".pnpm/other@1.0.0/node_modules/other"),
                join(directory, "node_modules/other"),
            );
            link(
                join(directory, ".pnpm/linked@1.0.0/node_modules/linked"),
                join(directory, ".pnpm/other@1.0.0/node_modules/linked"),
            );
        },
    ));

test("compile errors in packages name the file and the line", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-npm-"));
    try {
        writeTree(directory, {
            "index.mjs": `import 'broken';`,
            "node_modules/broken/index.js": `exports.a = 1;\nexports.b = ;\n`,
        });
        const entry = join(directory, "index.mjs");
        const result = compile(readFileSync(entry, "utf8"), {
            fileName: entry,
            module: true,
            target: requireHostTarget(),
        });
        assert.equal(result.ok, false);
        if (result.ok) return;
        const diagnostic = result.diagnostics[0]!;
        assert.match(
            diagnostic.file.replaceAll("\\", "/"),
            /node_modules\/broken\/index\.js$/,
        );
        const text = readFileSync(
            join(directory, "node_modules/broken/index.js"),
            "utf8",
        );
        assert.equal(
            text.slice(0, diagnostic.span.start).split("\n").length,
            2,
            "the error is on line 2",
        );
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test("a RegExp literal may follow export default (uuid), a division may follow a property named default", () => {
    const program = parse(
        lex("export default /^[0-9a-f]{8}$/i;", { module: true }),
        { module: true },
    );
    assert.equal(program.body[0]!.kind, "Export");
    const division = parse(
        lex("var x = a.default / 2 / 1, y = a?.extends / 3;"),
    );
    assert.equal(division.body.length, 1);
});

test("packages load the os, tty, util, url, assert, querystring and timers modules", () =>
    agree(
        {
            "main.js": String.raw`
const util = require('util'), os = require('node:os'), tty = require('tty'), url = require('url'), assert = require('assert'), qs = require('querystring');
console.log(util.format('%s=%d %i %j %%', 'a', 42.5, '7px', {x: [1, 2]}), util.format('x', 1, 'y'), util.format(1, {a: 1}));
console.log(util.inspect({a: 1, b: 's', c: [1, 2, {d: null}], e: new Map([[1, 2]]), f: function foo() {}, g: undefined}));
console.log(util.inspect({a: {b: {c: {d: {}}}}}), util.inspect("it's"), util.inspect([, 1]), util.inspect(new Set(['x'])), util.inspect(Object.create(null)));
class Custom { [util.inspect.custom]() { return 'custom!'; } }
console.log(util.inspect(new Custom()), util.inspect(-0), util.inspect(10n), util.inspect(Symbol('s')));
function A() {} function B() {} util.inherits(B, A);
console.log(new B() instanceof A, B.super_ === A, util.isDeepStrictEqual({a: [1, new Set([2])]}, {a: [1, new Set([2])]}), util.types.isDate(new Date()));
console.log(typeof os.EOL, os.EOL.length === (process.platform === 'win32' ? 2 : 1), typeof os.homedir(), os.platform() === process.platform, os.endianness(), tty.isatty(99));
console.log(url.pathToFileURL('/a b#c?d%e[f]^g|h~i{j};k,l@m&n=o+p$q!r').href, url.pathToFileURL('rel/../x/').href === url.pathToFileURL(process.cwd()).href + '/x/', url.fileURLToPath(url.pathToFileURL(__filename)) === __filename, url.parse('http://u@h:8/p?q=1#f').port, url.format({protocol: 'https', host: 'x.org', pathname: '/a'}));
assert.strictEqual(1, 1); assert.deepStrictEqual({a: [1]}, {a: [1]}); assert(true);
try { assert.strictEqual(1, 2); } catch (e) { console.log(e.name, e.code, e instanceof assert.AssertionError); }
assert.throws(() => { throw new TypeError('x'); }, TypeError);
assert.throws(() => { throw new Error('boom'); }, /boom/);
console.log(qs.stringify({a: [1, 2], b: 'x y'}), JSON.stringify(qs.parse('a=1&a=2&b=x+y&c')));
util.promisify((x, cb) => cb(null, x * 2))(21).then(v => console.log('promisify', v));
util.callbackify(async x => x + 1)(1, (e, v) => console.log('callbackify', e, v));
require('timers/promises').setTimeout(1, 'later').then(v => console.log(v));
`,
        },
        "main.js",
    ));

test("HTTP clients load https, tls, http2 and zlib and detect process (issue #292)", () =>
    agree(
        {
            "main.js": String.raw`
const http = require('http'), https = require('https'), tls = require('tls'), http2 = require('http2'), zlib = require('zlib');
const { isBuiltin } = require('module');
console.log(Object.prototype.toString.call(process), process[Symbol.toStringTag], JSON.stringify(Object.getOwnPropertyDescriptor(process, Symbol.toStringTag)));
console.log(typeof https.request, typeof https.get, typeof https.createServer, https.globalAgent instanceof https.Agent, https.globalAgent instanceof http.Agent);
const agent = new https.Agent({ keepAlive: true });
console.log(agent.defaultPort, agent.protocol, agent.keepAlive, new http.Agent().defaultPort);
console.log(typeof tls.connect, typeof tls.TLSSocket, tls.DEFAULT_MAX_VERSION);
console.log(typeof http2.connect, http2.constants.HTTP2_HEADER_STATUS, http2.constants.HTTP2_HEADER_CONTENT_TYPE, http2.constants.HTTP2_METHOD_GET);
console.log(zlib.constants.Z_SYNC_FLUSH, zlib.constants.BROTLI_OPERATION_FLUSH, zlib.constants.ZSTD_e_flush, zlib.constants.Z_MAX_CHUNK, zlib.codes.Z_DATA_ERROR, zlib.codes[-3]);
console.log(typeof zlib.createGunzip, typeof zlib.createUnzip, typeof zlib.createBrotliDecompress, typeof zlib.gunzipSync);
console.log(['https', 'node:tls', 'http2', 'zlib'].map(isBuiltin).join());
`,
        },
        "main.js",
    ));

test("URL and URLSearchParams follow the URL Standard", () =>
    agree(
        {
            "main.js": String.raw`
const cases = [['https://user:pa ss@EXAMPLE.com:443/a/./b/../c?x=1 2#frag ment'], ['http://example.com:8080'], ['HTTP://a.b/%7Efoo/'], ['../d?q', 'http://h/a/b/c'],
 ['//other/p', 'https://h/x'], ['?y', 'http://h/a?b#c'], ['#z', 'http://h/a?b'], ['file:///C:/x/../y'], ['file:///tmp/a b'], ['mailto:me@x.org?subject=hi'],
 ['data:text/plain,hello world'], ['http://[::1]:3000/'], ['http://[2001:db8:0:0:1:0:0:1]/'], ['http://192.168.0.1.'], ['http://0x7f.1/'], ['http://a\\b\\c'],
 ['foo://host/p/../q'], ['urn:isbn:123'], ['http://ex.com/\u00e4?\u00fc#\u00f6'], ['blob:https://a.com/uuid'], ['http://'], ['nonsense'], ['http://a:99999/'], ['/abs', 'file:///C:/dir/f']];
for (const [input, base] of cases) {
  try { const u = new URL(input, base); console.log(JSON.stringify([u.href, u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash])); }
  catch (e) { console.log('error', input, e.name, e.code); }
}
const u = new URL('http://h/p?a=1&b=2&a=3');
u.searchParams.append('c', 'x y&z'); u.searchParams.delete('b');
console.log(u.href, JSON.stringify(u.searchParams.getAll('a')), u.searchParams.size);
u.search = '?k=v'; console.log(u.searchParams.get('k'));
u.hash = 'h'; u.pathname = '/n m'; u.port = '81'; u.hostname = 'Z.COM'; console.log(u.href, String(u), JSON.stringify({u}));
const p = new URLSearchParams({b: '2', a: '1'}); p.sort();
console.log(p.toString(), JSON.stringify([...p]), JSON.stringify([...p.keys()]), new URLSearchParams('?a=%20b+c&d').toString(), String(new URLSearchParams([['x', '1'], ['y', '\u00e9']])));
console.log(URL.canParse('x:'), URL.canParse('nope'), URL.canParse('a', 'http://b/'));
`,
        },
        "main.js",
    ));

test("node:crypto hashes, HMACs and random values", () =>
    agree(
        {
            "main.js": String.raw`
const crypto = require('crypto');
for (const algorithm of ['md5', 'sha1', 'sha256', 'sha384', 'sha512'])
  for (const text of ['', 'abc', 'x'.repeat(200)])
    console.log(algorithm, crypto.createHash(algorithm).update(text).digest('hex'), crypto.createHmac(algorithm, 'key'.repeat(algorithm === 'md5' ? 1 : 50)).update(text).digest('base64'));
const hash = crypto.createHash('sha256').update('a');
console.log(hash.copy().update('b').digest('hex'), hash.update(Buffer.from('b')).digest('hex'));
console.log(crypto.randomBytes(8).length, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(crypto.randomUUID()));
const n = crypto.randomInt(3, 9); console.log(n >= 3 && n < 9, crypto.timingSafeEqual(Buffer.from('ab'), Buffer.from('ab')), crypto.getRandomValues(new Uint32Array(4)).length);
try { crypto.createHash('nope'); } catch (e) { console.log(e.message); }
`,
        },
        "main.js",
    ));

test("packages require the zlib module", () =>
    agree(
        {
            "main.js": String.raw`
const zlib = require('zlib'), node = require('node:zlib');
console.log(zlib === node, typeof zlib.deflateSync, zlib.constants.Z_BEST_COMPRESSION, zlib.Z_SYNC_FLUSH, zlib.codes.Z_DATA_ERROR);
console.log(zlib.inflateSync(zlib.deflateSync('compressed by Nona')).toString(), zlib.gunzipSync(zlib.gzipSync(Buffer.from('gzip'))).toString(), zlib.crc32('abc'));
try { zlib.gunzipSync(Buffer.from('plain')); } catch (e) { console.log(e.code, e.errno, e.message); }
`,
        },
        "main.js",
    ));

// Packages such as uuid read random bytes from the Web Crypto global without importing node:crypto (#296).
test("the global crypto is node:crypto's webcrypto in ES modules and CommonJS", () => {
    const uses = String.raw`
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const bytes = crypto.getRandomValues(new Uint8Array(16));
export const report = [typeof crypto, typeof globalThis.crypto, bytes.length, bytes.constructor.name,
  crypto.getRandomValues(new Uint8Array(16)) !== bytes, uuid.test(crypto.randomUUID()),
  crypto.randomUUID() !== crypto.randomUUID()].join(' ');
`;
    agree(
        {
            "rng.mjs": uses,
            "rng.cjs": uses.replace("export const report", "exports.report"),
            "main.mjs": String.raw`
import {webcrypto} from 'node:crypto';
import {report} from './rng.mjs';
import cjs from './rng.cjs';
console.log(report);
console.log(cjs.report);
const d = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
console.log(typeof d.get, d.get.name, d.enumerable, d.configurable, globalThis.crypto === webcrypto, Object.keys(globalThis).includes('crypto'));
`,
        },
        "main.mjs",
    );
    agree(
        {
            "main.js":
                "console.log(typeof crypto, crypto.getRandomValues(new Uint32Array(3)).length, crypto.randomUUID().length);",
        },
        "main.js",
    );
});

test("nona build <package directory> builds its command; --conditions selects exports", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-npm-cli-"));
    try {
        writeTree(directory, {
            "package.json": JSON.stringify({
                name: "@me/tool",
                bin: { tool: "bin/tool.js" },
            }),
            "bin/tool.js":
                "const dep = require('dep'); console.log('tool', dep);",
            "node_modules/dep/package.json": JSON.stringify({
                name: "dep",
                exports: { custom: "./custom.js", default: "./plain.js" },
            }),
            "node_modules/dep/custom.js": "module.exports = 'custom';",
            "node_modules/dep/plain.js": "module.exports = 'plain';",
            "multi/package.json": JSON.stringify({
                name: "multi",
                bin: { a: "a.js", b: "b.js" },
            }),
        });
        const executable = (name: string) =>
            join(
                directory,
                process.platform === "win32" ? name + ".exe" : name,
            );
        const build = (...args: string[]) =>
            spawnSync(process.execPath, ["dist/cli.js", "build", ...args], {
                encoding: "utf8",
                windowsHide: true,
            });
        const run = (name: string) =>
            spawnSync(executable(name), [], {
                encoding: "utf8",
                windowsHide: true,
            }).stdout;
        let result = build(directory, "-o", executable("plain"));
        assert.equal(result.status, 0, result.stderr);
        assert.equal(run("plain"), "tool plain\n");
        result = build(
            directory,
            "-o",
            executable("custom"),
            "--conditions",
            "custom",
        );
        assert.equal(result.status, 0, result.stderr);
        assert.equal(run("custom"), "tool custom\n");
        result = build(join(directory, "multi"), "-o", executable("multi"));
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /several commands in "bin" \(a, b\)/);
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test('the namespace of a CommonJS module has a "module.exports" export, as in Node.js 23 and later', () => {
    const { native } = runProject(
        {
            "main.mjs":
                "import * as ns from './lib.cjs';\nconsole.log(Object.keys(ns).join(), ns['module.exports'] === ns.default);\n",
            "lib.cjs": "exports.a = 1;",
        },
        "main.mjs",
    );
    assert.equal(native, "a,default,module.exports true\n");
});

test("import.meta has the url, filename and dirname of the module file", () =>
    agree(
        {
            "dir with space~[x]/main.mjs":
                "import {fileURLToPath} from 'node:url';\nimport {meta} from './lib.mjs';\nconsole.log(import.meta.url, import.meta.filename, import.meta.dirname, fileURLToPath(import.meta.url) === import.meta.filename, meta.filename);\n",
            "dir with space~[x]/lib.mjs":
                "export const meta = {filename: import.meta.filename};\n",
        },
        "dir with space~[x]/main.mjs",
    ));

test("computed createRequire selects the package nearest each importer across lazy factories", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './optional.mjs';
import './root.cjs';
import { nested } from './sub/reader.mjs';
const req = createRequire(import.meta.url);
const id = 'pkg';
console.log(req(id), nested(id), req(id));
`,
            "optional.mjs": "if (false) import('./sub/lazy.cjs');",
            "root.cjs": "module.exports = () => require('pkg');",
            "sub/lazy.cjs": "module.exports = () => require('pkg');",
            "sub/reader.mjs": `
import { createRequire } from 'node:module';
export const nested = createRequire(import.meta.url);
`,
            "node_modules/pkg/index.js": "module.exports = 'root';",
            "sub/node_modules/pkg/index.js": "module.exports = 'nested';",
        },
        "main.mjs",
    ));

test("computed createRequire separates self-references from packages installed alongside them", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './seed.cjs';
if (false) import('./other/seed.cjs');
const req = createRequire(import.meta.url);
const other = createRequire(req.resolve('./other/seed.cjs'));
const id = 'pkg';
console.log(req(id), other(id), req.resolve(id) === other.resolve(id));
`,
            "package.json": '{"name":"pkg","exports":"./self.cjs"}',
            "self.cjs": "module.exports = 'self';",
            "seed.cjs": "module.exports = () => require('pkg');",
            "other/package.json": '{"name":"other"}',
            "other/seed.cjs": "module.exports = () => require('pkg');",
            "node_modules/pkg/index.js": "module.exports = 'installed';",
        },
        "main.mjs",
    ));

test("computed createRequire keeps blocked exports and directory mains of an unevaluated factory", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './seed.cjs';
if (false) import('./sub/lazy.cjs');
const root = createRequire(import.meta.url);
const filename = root.resolve('./sub/lazy.cjs');
const req = createRequire(filename);
for (const id of ['pkg/private', './dir']) {
    try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
    try { console.log(req(id)); } catch (e) { console.log(e.code); }
}
console.log(req.cache[filename] === undefined);
`,
            "seed.cjs": "module.exports = () => require('pkg/private');",
            "node_modules/pkg/private.js": "module.exports = 'root';",
            "sub/lazy.cjs":
                "module.exports = () => [require('pkg/private'), require('./dir')];",
            "sub/node_modules/pkg/package.json":
                '{"exports":{"./private":null}}',
            "sub/dir/package.json": '{"main":"actual.cjs"}',
            "sub/dir/actual.cjs": "module.exports = 'directory';",
        },
        "main.mjs",
    ));

test("computed createRequire shares scoped aliases and deferred syntax errors from lazy factories", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
if (false) import('./lazy.cjs');
if (false) import('./other/lib/lazy.cjs');
const req = createRequire(import.meta.url);
const other = createRequire(req.resolve('./other/lib/lazy.cjs'));
for (const id of ['#dep', './bad.cjs']) {
    try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
    try { console.log(req(id)); } catch (e) { console.log(e.name, e.code); }
}
const alias = '#dep';
try { console.log(other(alias)); } catch (e) { console.log(e.code); }
`,
            "package.json": '{"imports":{"#dep":"./dep.cjs"}}',
            "lazy.cjs":
                "module.exports = () => [require('#dep'), require('./bad.cjs')];",
            "dep.cjs": "module.exports = 'dep';",
            "bad.cjs": "const = ;",
            "other/package.json": '{"imports":{"#dep":"external"}}',
            "other/lib/lazy.cjs": "module.exports = () => require('#dep');",
            "node_modules/external/index.js": "module.exports = 'external';",
        },
        "main.mjs",
    ));

test("computed createRequire discovery ignores JSON.parse replacements before and after node:module", () =>
    agree(
        {
            "setup.mjs": `
export let reads = 0;
const parse = JSON.parse;
JSON.parse = text => { reads++; return parse(text); };
`,
            "main.mjs": `
import { reads } from './setup.mjs';
import { createRequire } from 'node:module';
if (false) import('./lazy.cjs');
const req = createRequire(import.meta.url);
const id = './lazy.cjs';
const parse = JSON.parse;
let calls = 0;
JSON.parse = text => { calls++; return parse(text); };
const filename = req.resolve(id);
console.log(req.cache[filename] === undefined);
const first = req(id);
console.log(first.value, reads, calls);
delete req.cache[filename];
console.log(req(id) !== first, reads, calls);
`,
            "lazy.cjs": "module.exports = { value: 'lazy' };",
        },
        "main.mjs",
    ));

test("computed createRequire discovery ignores replaced string methods", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './dep.cjs';
const req = createRequire(import.meta.url);
const original = String.prototype.indexOf;
const slice = String.prototype.slice;
String.prototype.indexOf = function (needle, start) {
    if (needle === ':') throw Error('unexpected discovery');
    return original.call(this, needle, start);
};
String.prototype.slice = function () { throw Error('unexpected slice'); };
const filename = req.resolve('./dep.cjs');
const builtin = 'node:module';
const resolved = req.resolve(builtin);
String.prototype.indexOf = original;
String.prototype.slice = slice;
console.log(filename, resolved);
`,
            "dep.cjs": "module.exports = require('module');",
        },
        "main.mjs",
    ));

test("computed createRequire inherits self and imports only within the reader's package scope", () => {
    const reader = `
import { createRequire } from 'node:module';
export default createRequire(import.meta.url);
`;
    agree(
        {
            "main.mjs": `
import './seed.cjs';
import nested from './sub/deep/reader.mjs';
import other from './sub/other/reader.mjs';
import installed from './node_modules/child/reader.mjs';
if (false) import('./node_modules/seed/index.cjs');
for (const req of [nested, other, installed]) {
    for (const id of ['pkg', '#dep']) {
        try { console.log(req.resolve(id), req(id)); } catch (e) { console.log(e.code); }
    }
}
`,
            "package.json":
                '{"name":"pkg","exports":"./self.cjs","imports":{"#dep":"./self.cjs"}}',
            "seed.cjs":
                "module.exports = () => [require('pkg'), require('#dep')];",
            "self.cjs": "module.exports = 'self';",
            "sub/deep/reader.mjs": reader,
            "sub/other/package.json": '{"name":"other"}',
            "sub/other/reader.mjs": reader,
            "node_modules/seed/index.cjs":
                "module.exports = () => require('pkg');",
            "node_modules/child/reader.mjs": reader,
            "node_modules/pkg/index.cjs": "module.exports = 'installed';",
            "node_modules/pkg/package.json": '{"main":"index.cjs"}',
        },
        "main.mjs",
    );
});

test("computed createRequire defers invalid package boundaries until a non-builtin lookup", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './seed.cjs';
if (false) import('./broken/lib/reader.mjs');
const root = createRequire(import.meta.url);
const req = createRequire(root.resolve('./broken/lib/reader.mjs'));
const builtin = 'node:module';
console.log(req.resolve(builtin), req(builtin).createRequire === createRequire);
for (const id of ['../../self.cjs', '#dep', 'pkg', root.resolve('./self.cjs'), './missing']) {
    try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
    try { console.log(req(id)); } catch (e) { console.log(e.code); }
}
`,
            "package.json":
                '{"name":"pkg","exports":"./self.cjs","imports":{"#dep":"./self.cjs"}}',
            "seed.cjs":
                "module.exports = () => [require('pkg'), require('#dep')];",
            "self.cjs": "module.exports = 'self';",
            "broken/package.json": "{",
            "broken/lib/reader.mjs": "export {};",
        },
        "main.mjs",
    ));

test("computed createRequire resolves a lazy factory's builtin before an invalid importer scope", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
if (false) import('./broken/lib/reader.cjs');
const root = createRequire(import.meta.url);
const req = createRequire(root.resolve('./broken/lib/reader.cjs'));
const id = 'node:path';
console.log(req.resolve(id));
`,
            "broken/package.json": "{",
            "broken/lib/reader.cjs":
                "module.exports = () => require.resolve('node:path');",
        },
        "main.mjs",
    ));

test("computed createRequire keeps an invalid directory manifest ahead of a compiled sibling", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
if (false) import('./lazy.cjs');
if (false) import('./broken.cjs');
const req = createRequire(import.meta.url);
const id = './broken';
try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
try { console.log(req(id)); } catch (e) { console.log(e.code); }
`,
            "lazy.cjs": "module.exports = () => require('./broken');",
            "broken/package.json": "{",
            "broken.cjs": "module.exports = 42;",
        },
        "main.mjs",
    ));

test("computed createRequire retains a directory main outside its package", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const first = req('./pkg');
const second = req('./other');
for (const id of ['./pkg/', './sub/../pkg/', './other/']) {
    console.log(req.resolve(id), req(id) === (id === './other/' ? second : first));
}
`,
            "pkg/package.json": '{"main":"../pkg.cjs"}',
            "pkg.cjs": "module.exports = {};",
            "other/package.json": '{"main":"../lib/start.cjs"}',
            "lib/start.cjs": "module.exports = {};",
        },
        "main.mjs",
    ));

test("computed createRequire preserves the real path of a linked directory main", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const first = req('./lib/pkg');
if (false) req('./lib/pkg/index.cjs');
for (const id of ['./lib/pkg/', './lib/sub/../pkg/']) {
    console.log(req.resolve(id), req(id) === first);
}
`,
            "lib/pkg/package.json": JSON.stringify({
                main:
                    process.platform === "win32"
                        ? "../../alias/pkg.cjs"
                        : "entry.cjs",
            }),
            "lib/pkg.cjs": "module.exports = {};",
            "lib/pkg/index.cjs":
                "console.log('unexpected initialization'); module.exports = {};",
        },
        "main.mjs",
        (directory) => {
            const lib = join(directory, "lib");
            if (process.platform === "win32")
                symlinkSync(lib, join(directory, "alias"), "junction");
            else symlinkSync("../pkg.cjs", join(lib, "pkg/entry.cjs"));
        },
    ));

test("computed createRequire chooses a linked file before a linked directory main", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const first = req('./alias/pkg.js');
if (false) req('./alias/pkg/entry.cjs');
for (const id of ['./alias/pkg', './alias/./pkg.js', './alias/pkg/']) {
    console.log(req.resolve(id), req(id) === first);
}
`,
            [process.platform === "win32"
                ? "lib/pkg/package.json"
                : "alias/pkg/package.json"]: '{"main":"entry.cjs"}',
            ...(process.platform === "win32"
                ? {
                      "lib/pkg.js": "module.exports = {};",
                      "lib/pkg/entry.cjs":
                          "console.log('directory initialized'); module.exports = {};",
                  }
                : {
                      "alias/pkg/index.js": "module.exports = {};",
                      "alias/other.cjs":
                          "console.log('directory initialized'); module.exports = {};",
                  }),
        },
        "main.mjs",
        (directory) => {
            const alias = join(directory, "alias");
            if (process.platform === "win32")
                symlinkSync(join(directory, "lib"), alias, "junction");
            else {
                symlinkSync("pkg/index.js", join(alias, "pkg.js"));
                symlinkSync("../other.cjs", join(alias, "pkg/entry.cjs"));
            }
        },
    ));

test("computed createRequire treats terminal dot segments as directory requests", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
if (false) {
    req('./alias/pkg.js');
    req('./alias/pkg/index.js');
}
for (const id of ['./alias/pkg/.', './alias/pkg/nested/..', './alias/pkg/']) {
    console.log(req.resolve(id), req(id));
}
console.log(req('./alias/pkg//.'), req('./alias/pkg/child/..'));
console.log('plain');
const id = './alias/pkg';
console.log(req.resolve(id), req(id));
`,
            "lib/pkg/index.js": "module.exports = 'directory';",
            "lib/pkg.js":
                "console.log('file initialized'); module.exports = 'file';",
        },
        "main.mjs",
        (directory) =>
            symlinkSync(
                join(directory, "lib"),
                join(directory, "alias"),
                "junction",
            ),
    ));

test("computed createRequire never substitutes a sibling for a missing directory main", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
if (false) req('./pkg');
for (const id of ['./pkg/', './unused/../pkg/']) {
    try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
    try { console.log(req(id)); } catch (e) { console.log(e.code); }
}
console.log('explicit load');
const file = './pkg.cjs';
console.log(req(file));
`,
            "pkg/package.json": '{"main":"missing.js"}',
            "pkg.cjs": "console.log('initialized'); module.exports = 42;",
        },
        "main.mjs",
    ));

test("computed createRequire distinguishes resolve-only builtins from relative module keys", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
if (false) import('./broken/lib/reader.cjs');
const root = createRequire(import.meta.url);
const req = createRequire(root.resolve('./broken/lib/reader.cjs'));
for (const id of ['node:path', './dep?commonjs', './dep?require']) {
    try { console.log(req.resolve(id)); } catch (e) { console.log(e.code); }
}
`,
            "broken/package.json": "{",
            "broken/lib/reader.cjs":
                "module.exports = () => [require.resolve('node:path'), require.resolve('./dep?commonjs'), require.resolve('./dep?require')];",
        },
        "main.mjs",
    ));

test("computed createRequire with a trailing slash skips a sibling native addon", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './addon/index.js';
if (false) import('./lazy.cjs');
const req = createRequire(import.meta.url);
const directory = './addon/';
console.log(req.resolve(directory), req(directory));
`,
            "lazy.cjs": "module.exports = () => require('./addon.node');",
            "addon.node": "@",
            "addon/index.js": "module.exports = 'index';",
        },
        "main.mjs",
    ));

test("computed createRequire probes files and directory entries before deferred syntax errors in siblings", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from 'node:module';
import './x/index.js';
import './y/index.js';
import './y/main.cjs';
import './z.js';
import './z/index.js';
import './addon/index.js';
if (false) import('./lazy.cjs');
const req = createRequire(import.meta.url);
for (const id of ['./x', './y', './z', './x.cjs']) {
    console.log(req.resolve(id));
    try { console.log(req(id)); } catch (e) { console.log(e.name); }
}
const addon = './addon';
console.log(req.resolve(addon));
`,
            "lazy.cjs":
                "module.exports = () => [require('./x.cjs'), require('./y.cjs'), require('./addon.node')];",
            "x.cjs": "const = ;",
            "x/index.js": "module.exports = 42;",
            "y.cjs": "const = ;",
            "y/package.json": '{"main":"main.cjs"}',
            "y/main.cjs": "module.exports = 'main';",
            "y/index.js": "module.exports = 'index';",
            "z.js": "module.exports = 'file';",
            "z/index.js": "module.exports = 'index';",
            "addon.node": "@",
            "addon/index.js": "module.exports = 'index';",
        },
        "main.mjs",
    ));

test(
    "a failed literal in another factory cannot shadow a computed Windows path",
    { skip: process.platform !== "win32" },
    () =>
        agree(
            {
                "main.mjs": String.raw`
import { createRequire } from 'node:module';
import './dep.cjs';
if (false) import('./lazy.cjs');
const req = createRequire(import.meta.url);
const id = '.\\dep.cjs';
console.log(req.resolve(id), req(id));
`,
                "lazy.cjs": String.raw`module.exports = () => require('.\\dep.cjs');`,
                "dep.cjs": "module.exports = 42;",
            },
            "main.mjs",
        ),
);

test("CommonJS builtin getters ignore a classic script's hoisted Symbol for an unused import", () =>
    agree(
        {
            "main.js": `
function Symbol() {}
if (false) import('node:buffer');
console.log('ok');
`,
        },
        "main.js",
    ));

test("CommonJS builtin getters retain timers when a classic script shadows globalThis", () =>
    agree(
        {
            "main.js": `
function globalThis() {}
globalThis = this;
import('node:timers').then(m => console.log(typeof m.setTimeout));
`,
        },
        "main.js",
    ));

test("CommonJS builtin getters retain original timers and process after global replacement", () =>
    agree(
        {
            "main.cjs": `
const names = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'];
const originals = names.map(name => globalThis[name]);
const proc = globalThis.process;
for (const name of names) globalThis[name] = () => {};
globalThis.process = {};
const timers = require('node:timers');
const loadedProcess = require('node:process');
console.log(globalThis.process !== proc, globalThis.setTimeout !== originals[0]);
globalThis.process = proc;
names.forEach((name, i) => { globalThis[name] = originals[i]; });
console.log(names.every((name, i) => timers[name] === originals[i]), loadedProcess === proc);
console.log(require('timers') === timers, require('process') === loadedProcess);
`,
        },
        "main.cjs",
    ));

test("CommonJS builtin getters share the host constructors even after replacement", () =>
    agree(
        {
            "main.cjs": `
const names = ['Buffer', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder',
    'MessageChannel', 'MessagePort', 'BroadcastChannel', 'performance',
    'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure'];
const saved = names.map(name => globalThis[name]);
for (const name of names) globalThis[name] = {};
const url = require('node:url');
const util = require('node:util');
const worker = require('node:worker_threads');
const perf = require('node:perf_hooks');
const buffer = require('node:buffer');
names.forEach((name, i) => { globalThis[name] = saved[i]; });
const providers = [buffer, url, url, util, util, worker, worker, worker, perf, perf, perf, perf];
for (let i = 0; i < names.length; ++i) console.log(names[i], providers[i][names[i]] === saved[i]);
`,
        },
        "main.cjs",
    ));

test("computed createRequire leaves builtins behind unused literal directory loads lazy", () =>
    agree(
        {
            "main.mjs": `
import { reads, restore } from './setup.mjs';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
if (false) import('./pkg/index.js');
if (false) req('./pkg/.');
console.log(reads);
restore();
const pkg = './pkg/';
const timers = req(pkg);
console.log(typeof timers.setTimeout, timers === req('./pkg/.'), reads);
`,
            "setup.mjs": `
export let reads = 0;
const timer = globalThis.setTimeout;
globalThis.__defineGetter__('setTimeout', () => { reads++; return timer; });
export function restore() {
    Object.defineProperty(globalThis, 'setTimeout', { value: timer, writable: true });
}
`,
            "pkg.js": "module.exports = 42;",
            "pkg/index.js": "module.exports = require('node:timers');",
        },
        "main.mjs",
    ));

test("factory discovery skips builtin initializers of unused CommonJS files", () =>
    agree(
        {
            "main.mjs": `
import { reads } from './setup.mjs';
import { isBuiltin, createRequire } from 'node:module';
if (false) import('./unused.cjs');
if (false) import('./used.cjs');
const req = createRequire(import.meta.url);
const id = './used.cjs';
const unused = './unused.cjs';
console.log(req.cache[req.resolve(unused)] === undefined, reads);
console.log(isBuiltin('fs'), reads, req(id), reads);
`,
            "setup.mjs": `
export let reads = 0;
const timer = globalThis.setTimeout;
globalThis.__defineGetter__('setTimeout', () => { reads++; return timer; });
`,
            "unused.cjs": "require('node:timers');",
            "used.cjs": "module.exports = 'used';",
        },
        "main.mjs",
    ));

test("createRequire finds compiled CommonJS factories before their lazy ESM importer runs", () =>
    agree(
        {
            "main.mjs": `
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const filename = req.resolve("./dep.cjs");
console.log("before", req.cache[filename] === undefined);
const id = "./dep.cjs";
const dep = req(id);
console.log("loaded", dep.value, req.cache[filename].exports === dep);
const other = "./other.cjs";
console.log("computed", req(other));
console.log("shared", req("./lazy.mjs").default === dep);
if (false) import("./unused.mjs");
`,
            "lazy.mjs":
                "import dep from './dep.cjs'; console.log('lazy'); export default dep;",
            "dep.cjs": "console.log('dep'); module.exports = { value: 42 };",
            "unused.mjs":
                "import './other.cjs'; import './unused.cjs'; throw Error('unused');",
            "other.cjs": "module.exports = 7;",
            "unused.cjs": "throw Error('unused');",
        },
        "main.mjs",
    ));

test("inline createRequire.resolve preserves computed loads of compiled targets", () =>
    agree(
        {
            "app.mjs": `
import { createRequire } from "node:module";
import dep from "./dep.cjs";
import root from "pkg";
import nested from "./nested/loader.cjs";
const filename = createRequire(import.meta.url).resolve("./dep.cjs");
const id = "./dep.cjs";
console.log(createRequire(import.meta.url)(id) === dep);
console.log(createRequire(import.meta.url).cache[filename].exports === dep);
const builtin = "path";
console.log(createRequire(import.meta.url).resolve("path"), createRequire(import.meta.url)(builtin) === dep.path);
const name = "pkg";
const req = createRequire(import.meta.url);
console.log(req.resolve("pkg") === root, req(name) === root, req(name) !== nested);
`,
            "dep.cjs": "exports.path = require('node:path');",
            "node_modules/pkg/index.js": "module.exports = __filename;",
            "nested/loader.cjs": "module.exports = require('pkg');",
            "nested/node_modules/pkg/index.js": "module.exports = __filename;",
        },
        "app.mjs",
    ));

test("module.createRequire requires files, JSON, packages and builtins from ES modules and CommonJS", () =>
    agree(
        {
            "main.mjs": String.raw`
import { createRequire } from 'node:module';
import module from 'module';
import { fromCjs } from './lib/loader.cjs';
const require = createRequire(import.meta.url);
const dep = require('./lib/dep.cjs'), data = require('./data.json'), pkg = require('pkg'), path = require('node:path'), events = require('events');
console.log(dep.name, data.items.join(), pkg.version, path.basename('/a/b.txt'), typeof events, require('./lib/dep.cjs') === dep);
console.log(require.resolve('./lib/dep.cjs') === fromCjs.resolved, require.resolve('node:fs'), require.resolve('fs'));
console.log(fromCjs.dep === dep, fromCjs.json, fromCjs.pkg === pkg);
console.log(module.createRequire === createRequire, module.createRequire(import.meta.url)('./data.json') === data);
for (const id of ['./missing.cjs', 'missing-package']) {
    try { require(id); console.log('found'); } catch (e) { console.log(e.code, e.message.split('\n')[0].includes(id)); }
}
try { createRequire('relative/path.js'); } catch (e) { console.log(e.code); }
`,
            "data.json": JSON.stringify({ items: [1, 2, 3] }),
            "lib/dep.cjs": "exports.name = 'dep';",
            "lib/inner.json": JSON.stringify({ inner: true }),
            "lib/only-created.cjs": "module.exports = 'only-created';",
            "lib/loader.cjs": String.raw`
const { createRequire } = require('module'), { createRequire: makeRequire } = require('node:module');
const req = createRequire(__filename);
exports.fromCjs = { dep: req('./dep.cjs'), json: JSON.stringify(req('./inner.json')), pkg: req('pkg'), resolved: req.resolve('./dep.cjs') };
console.log(makeRequire(__filename)('./only-created.cjs'), require('module').createRequire(__filename)('./only-created.cjs'));
`,
            "node_modules/pkg/package.json": JSON.stringify({
                name: "pkg",
                version: "1.2.3",
                main: "main.js",
            }),
            "node_modules/pkg/main.js": "exports.version = '1.2.3';",
        },
        "main.mjs",
    ));

test("require() of an ES module returns its module.exports export or its namespace with __esModule", () =>
    agree(
        {
            "main.cjs": String.raw`
const ui = require('./ui.mjs'), plain = require('./plain.mjs'), named = require('./named.mjs');
console.log(typeof ui, ui(2), ui.name);
console.log(Object.keys(plain).join(), plain.__esModule, plain.default(), plain.x, Object.prototype.toString.call(plain));
console.log(Object.keys(named).join(), '__esModule' in named);
`,
            "ui.mjs":
                "export default function ui(n) { return n + 1; }\nexport { ui as 'module.exports' };\n",
            "plain.mjs":
                "export default function f() { return 'f'; }\nexport const x = 1;\n",
            "named.mjs": "export const a = 1, b = 2;\n",
        },
        "main.cjs",
    ));
