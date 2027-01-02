import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { compile } from "../src/compiler.js";
import type { ResolutionEvent } from "../src/diagnostics.js";
import { requireHostTarget } from "../src/target.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";

function project(t: TestContext) {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/npm-resources-"));
    t.after(() => removeTemporaryDirectory(dir));
    const app = join(dir, "app");
    const pkg = join(app, "node_modules", "assets");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
        join(pkg, "package.json"),
        JSON.stringify({
            name: "assets",
            version: "1.0.0",
            exports: { ".": "./index.mjs", "./bytes": "./data.bin" },
        }),
    );
    return { dir, app, pkg, entry: join(app, "app.mjs") };
}

test("package resources and JSON survive removal of the entire source tree", (t) => {
    const { dir, app, pkg, entry } = project(t);
    const message = '\uFEFFhé 😃\r\n\0"\\\u2028end';
    const bytes = Buffer.from([...Array(256).keys(), 0]);
    writeFileSync(join(pkg, "message.txt"), message);
    writeFileSync(join(pkg, "data.bin"), bytes);
    writeFileSync(join(pkg, "unused.txt"), "private");
    writeFileSync(join(pkg, "empty.bin"), "");
    writeFileSync(
        join(pkg, "index.mjs"),
        `
        export { default as text } from "nona:text:./message.txt";
        export { default as data } from "nona:bytes:./data.bin";
        export { default as empty } from "nona:bytes:./empty.bin";
        export function undeclared() { return import("nona:text:./unused.txt"); }
    `,
    );
    writeFileSync(join(app, "config.json"), '{"answer":42}');
    writeFileSync(
        join(app, "config.cjs"),
        'module.exports = require("./config.json");',
    );
    writeFileSync(
        entry,
        `
        import { text, data, empty, undeclared } from "assets";
        import bytes from "nona:bytes:assets/bytes";
        import config from "./config.json" with { type: "json" };
        import old from "./config.json" assert { type: "json" };
        import required from "./config.cjs";
        import raw from "nona:text:./config.json";
        function rejected() { return import("nona:text:./config.json"); }
        function computed(name) { return import(name); }
        undeclared().catch(async error => {
            let code, computedCode;
            try { await rejected(); } catch (e) { code = e.code; }
            try { await computed("nona:bytes:assets/bytes"); } catch (e) { computedCode = e.code; }
            console.log(JSON.stringify([text, bytes.toString("hex"), bytes === data,
                empty.length, config.answer, config === old, config === required, raw, error.code, code, computedCode]));
        });
    `,
    );
    const name = process.platform === "win32" ? "run.exe" : "run";
    const executable = join(dir, name);
    const build = spawnSync(
        process.execPath,
        [
            resolve("dist/cli.js"),
            "build",
            entry,
            "--dependency-report",
            "-o",
            executable,
        ],
        {
            env: { ...process.env, NONA_CACHE: "0" },
            encoding: "utf8",
            windowsHide: true,
            timeout: 60_000,
        },
    );
    assert.ifError(build.error);
    assert.equal(build.status, 0, build.stderr);
    const {
        inputs,
        requests,
    }: { inputs: string[]; requests: ResolutionEvent[] } = JSON.parse(
        build.stdout,
    );
    for (const file of ["data.bin", "message.txt", "empty.bin"])
        assert.ok(inputs.includes(join(pkg, file)));
    assert.ok(!inputs.includes(join(pkg, "unused.txt")));
    assert.ok(
        requests.some(
            (r) =>
                r.specifier === "nona:bytes:assets/bytes" &&
                r.path?.endsWith("/assets/data.bin") &&
                r.package?.version === "1.0.0",
        ),
    );

    rmSync(app, { recursive: true });
    assert.deepEqual(readdirSync(dir), [name]);
    const run = spawnSync(executable, [], {
        cwd: dir,
        env: { PATH: "" },
        encoding: "utf8",
        windowsHide: true,
        timeout: 10_000,
    });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [
        message,
        bytes.toString("hex"),
        true,
        0,
        42,
        true,
        true,
        '{"answer":42}',
        "ERR_MODULE_NOT_FOUND",
        "ERR_MODULE_NOT_FOUND",
        "ERR_MODULE_NOT_FOUND",
    ]);
});

test("resource failures point to the package import without probing for code", (t) => {
    const { entry, pkg } = project(t);
    writeFileSync(join(pkg, "missing.js"), "export default 1;");
    writeFileSync(join(pkg, "private.txt"), "private");
    writeFileSync(join(pkg, "bad.txt"), new Uint8Array([0xff]));
    for (const [specifier, reason] of [
        ["nona:text:./missing", /resource.*not found/i],
        ["nona:bytes:./missing.bin", /resource.*not found/i],
        ["nona:text:./bad.txt", /UTF-8/],
        ["nona:bytes:assets/private.txt", /exports do not expose/i],
        ["nona:text:./", /file/i],
        ["nona:text:assets", /file/i],
        ["nona:bytes:./*.txt", /file/i],
    ] as const) {
        const source = `import "${specifier}";`;
        writeFileSync(join(pkg, "index.mjs"), source);
        const result = compile('import "assets";', {
            fileName: entry,
            module: true,
            target: requireHostTarget(),
        });
        assert.equal(result.ok, false, specifier);
        const d = result.diagnostics[0]!;
        assert.equal(d.code, "E_MODULE");
        assert.match(d.file, /index\.mjs$/);
        assert.equal(d.importerPackage?.version, "1.0.0");
        assert.equal(d.importChain?.length, 2);
        assert.equal(
            source.slice(d.span.start, d.span.end),
            JSON.stringify(specifier),
        );
        assert.ok(d.message.includes(specifier));
        assert.match(d.message, reason);
    }
});

test("resources expose only a default export and binding errors point to the importer", (t) => {
    const { entry, pkg } = project(t);
    const source = 'import { length } from "nona:bytes:./data.txt";';
    writeFileSync(join(pkg, "data.txt"), "abc");
    writeFileSync(join(pkg, "index.mjs"), source);
    const result = compile('import "assets";', {
        fileName: entry,
        module: true,
        target: requireHostTarget(),
    });
    assert.equal(result.ok, false);
    const d = result.diagnostics[0]!;
    assert.equal(d.code, "E_BIND");
    assert.match(d.message, /export named 'length'/);
    assert.equal(d.file, join(pkg, "index.mjs"));
    assert.equal(d.span.start, source.indexOf("length"));
});
