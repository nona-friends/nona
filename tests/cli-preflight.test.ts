import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    linkSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

function project(t: TestContext) {
    const root = resolve("work");
    mkdirSync(root, { recursive: true });
    const dir = mkdtempSync(join(realpathSync(root), "cli-preflight-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const entry = join(dir, "entry.mjs"),
        leaf = join(dir, "leaf.mjs"),
        output = join(dir, "out");
    writeFileSync(entry, 'import "./leaf.mjs";');
    writeFileSync(leaf, "export const value = 42;");
    writeFileSync(output, "previous");
    function run(
        path: string,
        args: string[],
        failPhase = "",
        preload?: string,
    ) {
        const files = readdirSync(dir);
        const contents = () =>
            files.map((name) => readFileSync(join(dir, name)));
        const before = contents();
        const result = spawnSync(
            process.execPath,
            [
                ...(preload ? ["--require", preload] : []),
                "dist/cli.js",
                "build",
                entry,
                "-o",
                path,
                "--target",
                ...args,
            ],
            {
                encoding: "utf8",
                windowsHide: true,
                env: {
                    ...process.env,
                    NONA_CACHE: "0",
                    // Fail at phase entry independently of the runtime cache.
                    NONA_DEBUG_FAIL_PHASE: failPhase,
                },
            },
        );
        assert.equal(result.status, 1, result.stderr);
        assert.deepEqual(readdirSync(dir), files);
        assert.deepEqual(contents(), before);
        return result;
    }
    function diagnostic(path: string, ...args: string[]) {
        const result = run(path, args, "codegen");
        assert.equal(result.stdout, "");
        return result.stderr;
    }
    return { dir, entry, leaf, output, diagnostic, run };
}

test("CLI refuses a discovered input before codegen but reaches it for unrelated outputs", (t) => {
    const { entry, leaf, output, diagnostic } = project(t);
    for (const path of [output, output + ".new"])
        assert.equal(
            diagnostic(path, "linux-arm64"),
            `${entry}:1:1 E_INTERNAL: Internal compiler error in codegen: Injected failure (NONA_DEBUG_FAIL_PHASE)\n`,
        );
    assert.equal(
        diagnostic(leaf, "linux-arm64"),
        `nona: Output must not overwrite compilation input ${leaf}\n`,
    );
});

test("CLI still prints requested reports before refusing the write", (t) => {
    const { leaf, run } = project(t);
    const result = run(leaf, ["linux-x64", "--print-asm", "--print-link"]);
    assert.match(result.stdout, /js\.module\./);
    assert.match(result.stdout, /Linked runtime parts:/);
    assert.equal(
        result.stderr,
        `nona: Output must not overwrite compilation input ${leaf}\n`,
    );
});

test("CLI confirms a canonical alias again before refusing it", (t) => {
    const { dir, output, leaf, run } = project(t);
    const preload = join(dir, "canonical.cjs");
    for (const stable of [true, false]) {
        writeFileSync(
            preload,
            `
            const fs = require("node:fs");
            const real = fs.realpathSync;
            let first = true;
            fs.realpathSync = (path, ...args) => {
                if (path === ${JSON.stringify(output)} && (first || ${stable})) {
                    first = false;
                    return ${JSON.stringify(leaf)};
                }
                return real(path, ...args);
            };
            require("node:module").syncBuiltinESMExports();
        `,
        );
        const result = run(output, ["linux-x64"], "codegen", preload);
        if (stable)
            assert.equal(
                result.stderr,
                `nona: Output must not overwrite compilation input ${leaf}\n`,
            );
        else
            assert.match(
                result.stderr,
                /E_INTERNAL: Internal compiler error in codegen: Injected failure/,
            );
    }
});

test("CLI checks live file identities before temporary creation and again before rename", (t) => {
    const { dir, leaf, output, run } = project(t);
    const preload = join(dir, "identity.cjs");
    // Even hosts without link privileges can model the identity changing.
    // A normal single-link output should have just the original three checks.
    for (const aliasAt of [1, 2, 3]) {
        writeFileSync(
            preload,
            `
            const fs = require("node:fs");
            const { statSync, writeFileSync } = fs;
            let checks = 0;
            fs.statSync = (path, options) => {
                if (path === ${JSON.stringify(output)} && options?.bigint && ++checks >= ${aliasAt}) {
                    const source = statSync(${JSON.stringify(leaf)}, options);
                    source.nlink = 2n;
                    return source;
                }
                return statSync(path, options);
            };
            fs.writeFileSync = (path, ...args) => {
                const result = writeFileSync(path, ...args);
                if (String(path).endsWith(".tmp")) process.stdout.write("temporary");
                return result;
            };
            require("node:module").syncBuiltinESMExports();
        `,
        );
        const result = run(
            output,
            ["linux-x64"],
            aliasAt === 1 ? "codegen" : "",
            preload,
        );
        assert.equal(
            result.stderr,
            `nona: Output is an alias of compilation input ${leaf}\n`,
        );
        assert.equal(result.stdout, aliasAt === 3 ? "temporary" : "");
    }
});

for (const kind of ["hardlink", "symlink"] as const)
    test(`CLI refuses a ${kind} to a discovered input before codegen`, (t) => {
        const { dir, leaf, diagnostic } = project(t);
        const alias = join(dir, "alias");
        try {
            if (kind === "hardlink") linkSync(leaf, alias);
            else symlinkSync(leaf, alias, "file");
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (
                ![
                    "EPERM",
                    "EACCES",
                    "ENOTSUP",
                    "EOPNOTSUPP",
                    "ENOSYS",
                    "EXDEV",
                ].includes(code ?? "")
            )
                throw error;
            t.skip(`${kind} unavailable: ${code}`);
            return;
        }
        assert.equal(
            diagnostic(alias, "linux-x64"),
            kind === "hardlink"
                ? `nona: Output is an alias of compilation input ${leaf}\n`
                : `nona: Output must not overwrite compilation input ${leaf}\n`,
        );
    });

test("CLI checks resources before refusing their paths and before codegen", (t) => {
    const { dir, entry, diagnostic } = project(t);
    const version = join(dir, "version.json");
    const args = ["win32-x64", "--version-info", version];
    writeFileSync(version, '{"FileVersion":"1.2.3"}');
    assert.equal(
        diagnostic(version, ...args),
        `nona: Output must not overwrite compilation input ${version}\n`,
    );
    writeFileSync(version, '{"FileVersion":"bad"}');
    assert.equal(
        diagnostic(version, ...args),
        `${entry}:1:1 E_RESOURCE: Invalid version 'bad': expected up to four numbers 0-65535\n`,
    );
    assert.match(
        diagnostic(version, "linux-x64", "--version-info", version),
        /E_RESOURCE: .*require --target win32-x64/,
    );
    assert.match(
        diagnostic(version, "win32-x64", "--icon", version),
        /E_RESOURCE: Invalid \.ico file/,
    );
});

test("CLI retains input and option diagnostics ahead of discovered output conflicts", (t) => {
    const { entry, leaf, diagnostic } = project(t);
    assert.match(
        diagnostic(leaf, "linux-x64", "--link", "unknown"),
        /E_OPTION: Unknown runtime part/,
    );
    assert.match(
        diagnostic(leaf, "linux-arm64", "--print-asm"),
        /E_TARGET: Assembly listings/,
    );
    writeFileSync(leaf, "__nonaWin32Settings(undefined);");
    assert.equal(
        diagnostic(leaf, "linux-x64"),
        "nona:win32/settings E_HOST_MODULE: Win32 settings requires the main Windows x64 JavaScript thread\n",
    );
    writeFileSync(
        leaf,
        'import {define} from "nona:ffi"; define("syscall", "1", "i64()");',
    );
    assert.match(
        diagnostic(leaf, "win32-x64"),
        /E_FFI_TARGET: System call declaration/,
    );
    writeFileSync(leaf, "\n)");
    assert.ok(
        diagnostic(leaf, "linux-x64").startsWith(`${leaf}:2:1 E_SYNTAX:`),
    );
    writeFileSync(entry, ")");
    assert.equal(
        diagnostic(entry, "linux-x64"),
        `nona: Output must not overwrite compilation input ${entry}\n`,
    );
});
