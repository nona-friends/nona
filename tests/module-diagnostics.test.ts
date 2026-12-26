import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compile } from "../src/compiler.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";

// A diagnostic from an imported module names that module and is positioned
// in its text, not the entry's.
const files: Record<string, string> = {
    "/app.mjs": 'import {x} from "./lib.mjs";\nconsole.log(x);\n',
    "/lib.mjs": "export const x = 1;\nclass A {\n  @p = 2;\n}\n",
};
const moduleHost = {
    resolve: (specifier: string) => "/" + specifier.replace(/^\.\//, ""),
    read: (path: string) => files[path],
};

test("compile reports a module error with the module path", () => {
    const result = compile(files["/app.mjs"]!, {
        fileName: "/app.mjs",
        target: "linux-x64",
        module: true,
        moduleHost,
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.diagnostics[0]!.file, "/lib.mjs");
    assert.equal(
        files["/lib.mjs"]!.slice(
            result.diagnostics[0]!.span.start,
            result.diagnostics[0]!.span.end,
        ),
        "@",
    );
});

test("a static path to a deferred graph still reports the original missing dependency", () => {
    const result = compile("import './first.mjs'; import './second.mjs';", {
        fileName: "/app.mjs",
        target: "linux-x64",
        module: true,
        moduleHost: {
            read: (path) =>
                ({
                    "/first.mjs":
                        "function unused() { import('./plugin.mjs'); }",
                    "/second.mjs": "import './plugin.mjs';",
                    "/plugin.mjs": "import 'optional-peer-777';",
                })[path],
            resolve: (id) =>
                id.startsWith("./") ? moduleHost.resolve(id) : undefined,
        },
    });
    if (result.ok) assert.fail("static import should fail");
    const diagnostic = result.diagnostics[0]!;
    assert.equal(diagnostic.code, "E_MODULE");
    assert.equal(diagnostic.file, "/plugin.mjs");
    assert.match(diagnostic.message, /optional-peer-777/);
});

test("the command line positions a module error in the module", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-diagnostics-"));
    try {
        writeFileSync(join(directory, "app.mjs"), files["/app.mjs"]!);
        writeFileSync(join(directory, "lib.mjs"), files["/lib.mjs"]!);
        const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
        const run = spawnSync(
            process.execPath,
            [
                cli,
                "build",
                join(directory, "app.mjs"),
                "-o",
                join(directory, "out"),
                "--target",
                "linux-x64",
            ],
            { encoding: "utf8" },
        );
        assert.equal(run.status, 1);
        assert.equal(
            run.stderr,
            `${join(directory, "lib.mjs")}:3:3 E_LEX: Unsupported character "@"\n  Import chain: ${join(directory, "app.mjs")} -> ${join(directory, "lib.mjs")}\n`,
        );
        // An error in the entry module is reported under the name it was given.
        writeFileSync(join(directory, "bad.mjs"), "let x = 1;\nlet x = 2;\n");
        const entry = spawnSync(
            process.execPath,
            [cli, "build", "bad.mjs", "-o", "out", "--target", "linux-x64"],
            { encoding: "utf8", cwd: directory },
        );
        assert.equal(entry.status, 1);
        assert.match(entry.stderr, /^bad\.mjs:2:5 E_/);
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test("nested resolution failures keep package identity and the original specifier across a cycle", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-chain-"));
    try {
        const put = (name: string, source: string) => {
            const path = join(directory, name);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, source);
            return path;
        };
        const entry = put("app.mjs", "import 'outer';");
        const first = put(
            "node_modules/outer/index.mjs",
            "import './nested.mjs';",
        );
        put(
            "node_modules/outer/package.json",
            JSON.stringify({
                name: "outer",
                version: "1.2.3",
                main: "index.mjs",
            }),
        );
        put(
            "node_modules/dep/package.json",
            JSON.stringify({
                name: "dep",
                version: "2.0.0",
                exports: { "./private": null, ".": "./gone.mjs" },
            }),
        );
        put("node_modules/bad/package.json", "{");
        put("node_modules/outer/addon.node", "@ invalid binary");
        for (const [id, failure, reason] of [
            ["dep/private", "blocked-exports", /dep@2\.0\.0.*exports.*private/],
            ["dep", "missing-entry", /dep@2\.0\.0.*gone\.mjs/],
            [
                "missing-dependency-777",
                "missing-package",
                /installed dependencies/,
            ],
            [
                "bad",
                "invalid-config",
                /Invalid package configuration.*bad\/package.json/,
            ],
            ["nona:win32", "unavailable-builtin", /Unsupported builtin/],
            [
                "nona:win32/settings",
                "unavailable-builtin",
                /requires Windows x64/,
            ],
            ["node:unavailable", "unsupported-builtin", /Unsupported builtin/],
            ["./addon", "native-addon", /Native addon.*addon\.node/],
        ] as const) {
            const source = `import './index.mjs';\nexport * from\n  '${id}';`;
            const nested = put("node_modules/outer/nested.mjs", source);
            const result = compile("import 'outer';", {
                fileName: entry,
                module: true,
                target: "linux-x64",
            });
            if (result.ok) assert.fail(id);
            const d = result.diagnostics[0]!;
            assert.equal(
                d.code,
                id === "nona:win32"
                    ? "E_FFI_TARGET"
                    : failure === "unavailable-builtin"
                      ? "E_HOST_MODULE"
                      : "E_MODULE",
                d.message,
            );
            assert.equal(d.file, nested);
            assert.deepEqual(d.importChain, [entry, first, nested]);
            assert.equal(d.importerPackage?.name, "outer");
            assert.equal(d.importerPackage?.version, "1.2.3");
            assert.equal(d.resolution?.failure, failure);
            assert.match(d.message, reason);
            assert.equal(source.slice(d.span.start, d.span.end), `'${id}'`);
        }
    } finally {
        removeTemporaryDirectory(directory);
    }
});

test("re-exports retain original CommonJS package locations for source and binding errors", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-cjs-error-"));
    try {
        const entry = join(directory, "app.mjs"),
            pkg = join(directory, "node_modules", "broken");
        mkdirSync(pkg, { recursive: true });
        writeFileSync(
            join(pkg, "package.json"),
            JSON.stringify({ name: "broken", version: "3.1.0" }),
        );
        const index = join(pkg, "index.js"),
            leaf = join(pkg, "leaf.cjs");
        for (const [code, source, token] of [
            ["E_LEX", "exports.x = 1;\n  @", "@"],
            ["E_BIND", "'use strict';\nwith ({}) {}", "with"],
        ] as const) {
            // Both lexical and binding errors on a require edge are deferred
            // until the call. A static re-export must still fail at build time.
            writeFileSync(index, "export * from './leaf.cjs';");
            writeFileSync(leaf, source);
            const result = compile("import 'broken';", {
                fileName: entry,
                module: true,
                target: "linux-x64",
            });
            if (result.ok) assert.fail(code);
            const d = result.diagnostics[0]!;
            assert.equal(d.code, code, d.message);
            assert.equal(d.file, leaf);
            assert.deepEqual(d.importChain, [entry, index, leaf]);
            assert.equal(d.importerPackage?.version, "3.1.0");
            assert.equal(d.span.start, source.indexOf(token));
        }
    } finally {
        removeTemporaryDirectory(directory);
    }
});
