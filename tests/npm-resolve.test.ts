import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../src/compiler.js";
import { requireHostTarget } from "../src/target.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";
import { runNative } from "./helpers/native.js";

function fixture(t: TestContext, source: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "nona-resolve-")));
    t.after(() => removeTemporaryDirectory(dir));
    const entry = join(dir, "app.mjs"),
        pkg = join(dir, "node_modules", "pkg"),
        inline = join(pkg, "inline.cjs"),
        assigned = join(pkg, "assigned.cjs");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(entry, source);
    writeFileSync(
        join(pkg, "package.json"),
        JSON.stringify({
            exports: {
                ".": { require: "./inline.cjs", import: "./missing.mjs" },
                "./assigned": "./assigned.cjs",
                "./private": null,
            },
        }),
    );
    // Resolution needs only the filename, even for an invalid module.
    for (const path of [inline, assigned]) writeFileSync(path, "@");
    return { entry, inline, assigned };
}

test("inline and assigned createRequire resolve distinct package exports without reading them", (t) => {
    const source = `import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
console.log(createRequire(import.meta.url).resolve('pkg'));
console.log(req.resolve('pkg/assigned'));
try { createRequire(import.meta.url).resolve('pkg/private'); }
catch (error) { console.log(error.code); }
const id = 'pkg';
try { req(id); } catch (error) { console.log(error.code); }
`;
    const { entry, inline, assigned } = fixture(t, source);
    const reads = new Set<string>(),
        protectedFiles = new Set<string>();
    const result = compile(source, {
        fileName: entry,
        target: requireHostTarget(),
        module: true,
        onReadFile: (path) => reads.add(resolve(path)),
        onResolvedFile: (path) => protectedFiles.add(resolve(path)),
    });
    if (!result.ok) assert.fail(JSON.stringify(result.diagnostics));
    assert.deepEqual(protectedFiles, new Set([inline, assigned]));
    for (const path of protectedFiles) assert.equal(reads.has(path), false);
    const native = runNative(result.image);
    assert.equal(native.status, 0, native.stderr.toString());
    assert.equal(
        native.stdout.toString(),
        `${inline}\n${assigned}\nERR_PACKAGE_PATH_NOT_EXPORTED\nMODULE_NOT_FOUND\n`,
    );
});

test("CLI protects an installed file referenced only by inline createRequire.resolve", (t) => {
    const { entry, inline } = fixture(
        t,
        `import { createRequire } from 'node:module';
createRequire(import.meta.url).resolve('pkg');`,
    );
    const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const run = spawnSync(
        process.execPath,
        [cli, "build", entry, "-o", inline, "--target", "linux-x64"],
        { encoding: "utf8", windowsHide: true },
    );
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /must not overwrite compilation input/);
    assert.ok(run.stderr.includes(inline), run.stderr);
    assert.equal(readFileSync(inline, "utf8"), "@");
});
