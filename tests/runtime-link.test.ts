import { requireHostTarget } from "../src/target.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
    compile,
    hostTarget,
    type CompileOptions,
    type Target,
} from "../src/compiler.js";
import { runOracle } from "./helpers/oracle.js";
import { runModulesOnHost } from "./helpers/host.js";

// The compiler links the RegExp engine, its Unicode property tables and the
// normalization tables only when the program's sources can reach them (#62).

function image(
    source: string,
    options: Partial<CompileOptions> = {},
    target: Target = hostTarget ?? requireHostTarget(),
): Uint8Array {
    const result = compile(source, {
        fileName: options.module ? "/app.mjs" : "app.js",
        target,
        ...options,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    return result.image;
}

function run(source: string, options: Partial<CompileOptions> = {}): string {
    const directory = mkdtempSync(join(tmpdir(), "nona-link-"));
    try {
        const executable = join(
            directory,
            hostTarget === "win32-x64" ? "app.exe" : "app",
        );
        writeFileSync(executable, image(source, options));
        chmodSync(executable, 0o755);
        const result = spawnSync(executable, [], {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
        });
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

test("global fetch is discovered without networking imports", () => {
    const source = `console.log(typeof fetch, typeof globalThis.fetch, typeof globalThis['fet' + 'ch']);`;
    assert.equal(run(source), "function function function\n");
    assert.equal(run(source, { module: true }), "function function function\n");
    assert.equal(
        run(source, { fileName: "app.cjs" }),
        "function function function\n",
    );
    assert.equal(
        run(`const key = 'fetch'; console.log(typeof globalThis[key]);`),
        "function\n",
    );
    assert.equal(
        run(`fetch('file:///unsupported').catch(e => console.log(e.name));`),
        "TypeError\n",
    );
    assert.equal(
        run(`globalThis.fetch = () => 42; console.log(fetch());`),
        "42\n",
    );
    assert.equal(
        run(`var fetch = fetch; console.log(typeof fetch);`),
        "function\n",
    );
    assert.equal(
        run(
            `console.log(typeof fetch); if (false) { var fetch = () => 7; } console.log(typeof fetch);`,
        ),
        "function\nfunction\n",
    );
});

test("global WebSocket is available in scripts, CommonJS and ES modules without imports", () => {
    const source = `
        const key = 'Web' + 'Socket';
        const Client = globalThis?.[key];
        console.log(typeof Client, Client === Reflect.get(globalThis, key), Client === WebSocket);
        console.log(Client.CONNECTING, Client.OPEN, Client.CLOSING, Client.CLOSED);
        try { new Client('file:///unsupported'); } catch (e) { console.log(e.name); }
        WebSocket = function Replacement() {};
        console.log(globalThis.WebSocket === WebSocket, Client !== WebSocket);
    `;
    const expected = "function true true\n0 1 2 3\nSyntaxError\ntrue true\n";
    assert.equal(run(source), expected);
    assert.equal(run(source, { fileName: "app.cjs" }), expected);
    assert.equal(run(source, { module: true }), expected);
});

test("the CommonJS global parameter alone exposes WebSocket", () => {
    const source = `try { new global.WebSocket("file:///unsupported"); } catch (e) { console.log(e.name); }`;
    assert.equal(run(source, { fileName: "app.cjs" }), "SyntaxError\n");
});

test("script this, globalThis chains and parameter copies expose WebSocket", () => {
    for (const source of [
        "console.log(typeof this.WebSocket);",
        "console.log(typeof globalThis.globalThis.WebSocket);",
        "function read(g = globalThis) { var g; return typeof g.WebSocket; } console.log(read());",
    ])
        assert.equal(run(source), runOracle(source).stdout, source);
});

test("script var aliases expose WebSocket through the global object", () => {
    const source = `
        var g = globalThis;
        let reads = 0;
        const protocols = {
            get [Symbol.iterator]() {
                if (++reads !== 1) throw new Error("repeated iterator lookup");
                return function () { return ["chat", "CHAT"].values(); };
            }
        };
        try { new globalThis.g.WebSocket("ws://127.0.0.1/", protocols); }
        catch (e) { console.log(e.name, reads); }
    `;
    const expected = runOracle(source).stdout;
    assert.equal(expected, "SyntaxError 1\n");
    assert.equal(run(source), expected);
});

test("reflected globalThis aliases expose WebSocket in scripts and modules", () => {
    for (const expression of [
        "Reflect.get(globalThis, 'globalThis')",
        "Object.defineProperty(globalThis, 'app', {value: 1})",
        "Object.getOwnPropertyDescriptor(globalThis, 'globalThis').value",
    ]) {
        const source = `const g = ${expression};
            try { new g.WebSocket("file:///unsupported"); } catch (e) { console.log(e.name); }`;
        assert.equal(run(source), "SyntaxError\n");
        assert.equal(run(source, { module: true }), "SyntaxError\n");
    }
});

test("constant template keys expose WebSocket in scripts and modules", () => {
    const source =
        "const prefix = 'Web'; try { new globalThis[`${prefix}Socket`]('file:///unsupported'); } catch (e) { console.log(e.name); }";
    const expected = runOracle(source).stdout;
    assert.equal(expected, "SyntaxError\n");
    assert.equal(run(source), expected);
    assert.equal(run(source, { module: true }), expected);
});

test("Reflect.set receivers can replace methods that read WebSocket and process builtins", () => {
    const source = `
        Reflect.set({}, 'hasOwn', g => g.WebSocket, Object);
        console.log(typeof Object.hasOwn(globalThis, 'env'));
        Reflect.set({}, 'has', p => p.getBuiltinModule('path'), Reflect);
        console.log(typeof Reflect.has(process, 'pid').join);
    `;
    const expected = runOracle(source).stdout;
    assert.equal(expected, "function\nfunction\n");
    assert.equal(run(source), expected);
});

test("replaced property checks retain WebSocket and process builtins", () => {
    for (const source of [
        `const check = Object.prototype.hasOwnProperty;
         check.call = g => g.WebSocket;
         console.log(typeof Object.prototype.hasOwnProperty.call(globalThis, 'env'));`,
        `const check = Object.prototype.hasOwnProperty;
         check.call = p => p.getBuiltinModule('path');
         console.log(typeof Object.prototype.hasOwnProperty.call(process, 'env').join);`,
        `const r = Object.defineProperty(Reflect, 'extra', {value: 1});
         r.has = p => p.getBuiltinModule('path');
         console.log(typeof Reflect.has(process, 'pid').join);`,
        `globalThis.hasOwnProperty = function() { return this.WebSocket; };
         console.log(typeof globalThis.hasOwnProperty('Math'));`,
        `Object.prototype.hasOwnProperty = function() { return this.WebSocket; };
         console.log(typeof globalThis.hasOwnProperty('Math'));`,
    ]) {
        const expected = runOracle(source).stdout;
        assert.equal(expected, "function\n");
        assert.equal(run(source), expected, source);
    }
});

test("reflection replacements in another module expose WebSocket and process builtins like Node", () => {
    for (const [patch, expression] of [
        ["Reflect.has = g => g.WebSocket", "Reflect.has(globalThis, 'env')"],
        [
            "Reflect.has = p => p.getBuiltinModule('path')",
            "Reflect.has(process, 'pid').join",
        ],
        [
            "const check = Object.prototype.hasOwnProperty; check.call = g => g.WebSocket",
            "Object.prototype.hasOwnProperty.call(globalThis, 'env')",
        ],
    ] as const) {
        const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
            {
                "patch.mjs": patch,
                "main.mjs": `import './patch.mjs'; console.log(typeof ${expression});`,
            },
            "main.mjs",
            { gcStress: false },
        );
        assert.equal(oracleStatus, 0, oracleStderr);
        assert.equal(oracle, "function\n", patch);
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, oracle, patch);
    }
});

test("imported reflection objects and aliased mutators expose the same providers as Node", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                export const r = Reflect;
                const {defineProperty: define} = Object;
                define(Object, 'hasOwn', {value: p => p.getBuiltinModule('path')});
            `,
            "main.mjs": `
                import {r} from './patch.mjs';
                r.has = g => g.WebSocket;
                console.log(typeof Reflect.has(globalThis, 'env'));
                console.log(typeof Object.hasOwn(process, 'pid').join);
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "function\nfunction\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("imported helpers can replace Reflect.has to read WebSocket and process builtins like Node", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                export function install(target) {
                    target.has = (obj, key) => key === 'env'
                        ? obj.WebSocket : obj.getBuiltinModule('path');
                }
            `,
            "forward.mjs": `
                import {install as patch} from './patch.mjs';
                export const forward = (_, target) => patch(target);
            `,
            "main.mjs": `
                import {forward} from './forward.mjs';
                const install = forward, r = Reflect;
                install?.(0, r);
                console.log(typeof Reflect.has(globalThis, 'env'));
                console.log(typeof Reflect.has(process, 'pid').join);
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "function\nfunction\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("an imported helper exposes WebSocket through nested patterns and an explicit Reflect receiver like Node", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                function patch() { this.has = g => g.WebSocket; }
                export function install({targets: [r]}) { patch.call(r); }
            `,
            "main.mjs": `
                import {install} from './patch.mjs';
                const args = [{targets: [Reflect]}];
                install(...args);
                console.log(typeof Reflect.has(globalThis, 'env'));
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "function\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("an imported Reflect.apply alias exposes WebSocket through a rest parameter like Node", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                export const {apply} = Reflect;
                export function install(...args) {
                    args[0].has = g => g.WebSocket;
                }
            `,
            "main.mjs": `
                import {apply, install} from './patch.mjs';
                apply(install, null, [Reflect]);
                console.log(typeof Reflect.has(globalThis, 'env'));
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "function\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("a named spread into a rest parameter lets a replaced Reflect.has read WebSocket and fetch like Node", () => {
    for (const name of ["WebSocket", "fetch"]) {
        const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
            {
                "patch.mjs": `
                    export function install(...args) {
                        args[0].r.has = g => typeof g.${name};
                    }
                `,
                "main.mjs": `
                    import {install} from './patch.mjs';
                    const args = [{r: Reflect}];
                    install(...args);
                    console.log(Reflect.has(globalThis, 'env'));
                `,
            },
            "main.mjs",
            { gcStress: false },
        );
        assert.equal(oracleStatus, 0, oracleStderr);
        assert.equal(oracle, "function\n", name);
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, oracle, name);
    }
});

for (const [call, expected] of [
    ["install(...prefix, ...targets)", "function function"],
    ["install.call(null, ...prefix, ...targets)", "function function"],
    ["install.apply(...invocation)", "function function"],
    ["Reflect.apply(install, ...invocation)", "function function"],
    ["install(...prefix, {r: {}}, ...targets)", "false"],
    ["install.apply(...unrelated)", "false"],
] as const) {
    test(`WebSocket and fetch match Node for ${call}`, () => {
        const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
            {
                "patch.mjs": `
                    export function install(_, ...args) {
                        args[0].r.has = g => typeof g.WebSocket + " " + typeof g.fetch;
                    }
                `,
                "main.mjs": `
                    import {install} from './patch.mjs';
                    const prefix = [null], targets = [{r: Reflect}];
                    const invocation = [null, [null, {r: Reflect}]];
                    const unrelated = [{r: Reflect}, [null, {r: {}}]];
                    ${call};
                    console.log(Reflect.has(globalThis, 'env'));
                `,
            },
            "main.mjs",
            { gcStress: false },
        );
        assert.equal(oracleStatus, 0, oracleStderr);
        assert.equal(oracle, expected + "\n");
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, oracle);
    });
}

for (const [call, setup, operation] of [
    [
        "Reflect.apply(...invocation)",
        "const invocation = [install, null]; invocation[2] = [null, {r: Reflect}];",
        "an indexed write",
    ],
    [
        "install.apply(...invocation)",
        "const invocation = [null], alias = invocation; alias[1] = [null, {r: Reflect}];",
        "an indexed write",
    ],
    [
        "Reflect.apply(install, ...invocation)",
        "const invocation = [null]; invocation.push([null, {r: Reflect}]);",
        "push",
    ],
    [
        "install.apply(...invocation)",
        "const invocation = [null], alias = invocation; alias.push([null, {r: Reflect}]);",
        "push",
    ],
] as const) {
    test(`WebSocket and fetch match Node for ${call} after ${operation}`, () => {
        const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
            {
                "main.mjs": `
                    function install(_, ...args) {
                        args[0].r.has = g => typeof g.WebSocket + " " + typeof g.fetch;
                    }
                    ${setup}
                    ${call};
                    console.log(Reflect.has(globalThis, "env"));
                `,
            },
            "main.mjs",
            { gcStress: false },
        );
        assert.equal(oracleStatus, 0, oracleStderr);
        assert.equal(oracle, "function function\n");
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, oracle);
    });
}

test("a dynamically imported helper can expose WebSocket and process builtins through apply", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                export function install(r) {
                    r.has = (obj, key) => key === 'env'
                        ? obj.WebSocket : obj.getBuiltinModule('path');
                }
            `,
            "main.mjs": `
                const {install} = await import('./patch.mjs');
                install.apply(null, [Reflect]);
                console.log(typeof Reflect.has(globalThis, 'env'));
                console.log(Reflect.has(process, 'pid').basename('/test/data'));
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "function\ndata\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("WebSocket is discovered through a destructured parameter default in scripts and modules", () => {
    const source = `
        function connect({WebSocket: Client} = globalThis) {
            return new Client('file:///unsupported');
        }
        try { connect(); } catch (e) { console.log(e.name); }
    `;
    assert.equal(run(source), "SyntaxError\n");
    assert.equal(run(source, { module: true }), "SyntaxError\n");
});

test("script var WebSocket shares the lazy global with independent fetch access", () => {
    assert.equal(
        run(`
            var WebSocket = WebSocket;
            console.log(typeof WebSocket, WebSocket === globalThis.WebSocket, typeof fetch);
            globalThis.WebSocket = 7;
            console.log(WebSocket, typeof fetch);
        `),
        "function true function\n7 function\n",
    );
});

function assertNoNetwork(
    fileName: string,
    source: string,
    target: Target = requireHostTarget(),
    moduleHost?: CompileOptions["moduleHost"],
) {
    const result = compile(source, {
        fileName,
        module: fileName.endsWith(".mjs"),
        target,
        moduleHost,
        reportLink: true,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    assert.equal(
        result.linked?.some((part) => part.part === "network"),
        false,
        target + " " + fileName + " " + source,
    );
    if (target === "win32-x64")
        assert.ok(!result.imports.some((name) => /^ws2_32\.dll!/i.test(name)));
}

test("nested process reads omit network globals on both x64 targets", () => {
    const source = `
        const {process: {pid}} = globalThis;
        const {process: p} = globalThis;
        console.log(typeof pid, pid === p.pid);
    `;
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("metadata.js", source, target);
    assert.equal(run(source), runOracle(source).stdout);
});

test("guarded process and global reads omit network globals on both x64 targets", () => {
    const source = `
        const env = process && process.env;
        console.log(env.PATH);
        console.log(Object.hasOwn(globalThis.process ?? {}, 'pid'));
        console.log('env' in (globalThis.process ?? {}));
        console.log(Object.hasOwn(typeof process !== 'undefined' ? process : {}, 'env'));
        console.log(Reflect.has(process || {}, 'env'));
        const d = Object.getOwnPropertyDescriptor(globalThis, 'process');
        console.log(typeof d?.get);
        console.log(globalThis && globalThis.Math);
        console.log((globalThis ?? {}).Math.PI);
        console.log((globalThis || {}).Math.PI);
        console.log((typeof process === 'object' && globalThis)?.Math.PI);
        console.log((typeof globalThis === 'object' ? globalThis : {}).Math.PI);
        let k = 'Math';
        console.log(typeof globalThis?.[k]);
    `;
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("guard.js", source, target);
});

test("Boolean checks on process and global objects omit networking on both x64 targets", () => {
    const source = `
        if (Boolean(globalThis.process)) console.log(process.pid);
        const p = process, g = globalThis;
        console.log(Boolean(globalThis), Boolean?.(p), globalThis.Boolean?.(g));
        console.log(Boolean(p ?? {}), Boolean(g && process));
    `;
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("boolean.js", source, target);
});

test("guarded process aliases and builtin getter checks omit networking on both x64 targets", () => {
    const source = `
        const p = globalThis.process ?? {};
        const q = typeof process !== 'undefined' ? (p && process) || {} : {};
        console.log(Object.hasOwn(p, 'pid'), Reflect.has(q, 'env'));
        const get = q?.getBuiltinModule;
        console.log(typeof process.getBuiltinModule === 'function', !!get);
        console.log(Boolean(process.getBuiltinModule), globalThis.Boolean?.(get));
        if (typeof (globalThis.process ?? {}).getBuiltinModule === 'function')
            console.log((process || {}).getBuiltinModule('path').sep);
        if (typeof get === 'function') console.log(get?.('path').sep);
        console.log(p.getBuiltinModule && p.getBuiltinModule('path').sep);
    `;
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("guarded-builtin.js", source, target);
    assert.equal(run(source), runOracle(source).stdout);
});

test("re-exported builtin getters and Boolean checks omit networking on both x64 targets", () => {
    const files: Record<string, string> = {
        "getter.mjs":
            "export {getBuiltinModule, getBuiltinModule as get} from 'node:process'",
        "barrel.mjs":
            "export * from './getter.mjs'; export * as api from './getter.mjs'",
        "alias.mjs":
            "import {get} from './barrel.mjs'; export default get ?? null",
        "main.mjs": `
            import {get as load, api} from './barrel.mjs';
            import * as barrel from './barrel.mjs';
            import * as ns from './getter.mjs';
            import read from './alias.mjs';
            const get = api?.get;
            const {getBuiltinModule: lookup} = ns;
            const {api: {getBuiltinModule: nested}} = barrel;
            console.log(Boolean(lookup), lookup === get, Boolean(nested));
            console.log(Boolean((ns ?? {}).get));
            console.log(Boolean?.(load), globalThis?.Boolean?.(get), read === load);
            if (Boolean(read)) console.log(read('path').basename('/test/data'));
            console.log(get?.('node:path') === load('path'));
        `,
    };
    const moduleHost = {
        resolve: (name: string) => name.slice(2),
        read: (path: string) => files[path],
    };
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("main.mjs", files["main.mjs"]!, target, moduleHost);
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        files,
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "true true true\ntrue\ntrue true true\ndata\ntrue\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("a replaced Boolean can call a re-exported builtin getter like Node", () => {
    const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
        {
            "patch.mjs": `
                export {getBuiltinModule as default} from 'node:process';
                globalThis.Boolean = get => get('path').basename('/test/data');
            `,
            "main.mjs": `
                import load from './patch.mjs';
                console.log(Boolean(load), globalThis.Boolean?.(load));
            `,
        },
        "main.mjs",
        { gcStress: false },
    );
    assert.equal(oracleStatus, 0, oracleStderr);
    assert.equal(oracle, "data data\n");
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, oracle);
});

test("CommonJS process property checks omit networking on both x64 targets", () => {
    const source = `
        console.log(Object.hasOwn(require('node:process'), 'env'));
        const p = require('process');
        console.log(Reflect?.has(p, 'pid'), Object.hasOwn(p, 'WebSocket'));
    `;
    for (const target of ["win32-x64", "linux-x64"] as const)
        assertNoNetwork("metadata.cjs", source, target);
    assert.equal(
        run(source, { fileName: "metadata.cjs" }),
        runOracle(source).stdout,
    );
});

test("process property-existence checks omit network globals on both x64 targets", () => {
    const source = `
        const p = globalThis.process;
        const key = ['p', 'id'].join('');
        console.log(Object.hasOwn(process, 'env'), Reflect.has(p, key));
        console.log(globalThis.Object.hasOwn(process, 'pid'), globalThis.Reflect.has(process, 'pid'));
        console.log(Object.hasOwn?.(process, 'env'), Reflect?.has(process, 'pid'));
        console.log(Reflect?.has?.(p, key), Object.prototype.hasOwnProperty.call?.(p, key));
        console.log(Object.prototype.hasOwnProperty.call(p, 'platform'));
        console.log(Object.hasOwn(p, 'WebSocket'), Reflect.has(p, 'fetch'));
    `;
    for (const target of ["win32-x64", "linux-x64"] as const) {
        assertNoNetwork("metadata.js", source, target);
        for (const name of ["WebSocket", "fetch"]) {
            const result = compile(`${source}\nconsole.log(typeof ${name});`, {
                fileName: "network.js",
                target,
                reportLink: true,
            });
            assert.ok(
                result.ok,
                result.ok ? "" : JSON.stringify(result.diagnostics),
            );
            assert.ok(
                result.linked?.some((part) => part.part === "network"),
                `${target} ${name}`,
            );
        }
    }
    assert.equal(run(source), runOracle(source).stdout);
});

test("shadowed network globals and unrelated programs do not link networking", () => {
    for (const [fileName, source] of [
        ["app.js", `console.log('hello');`],
        ["app.js", "if (this) console.log(1);"],
        ["app.js", "if (this && this.Math) console.log(1);"],
        ["app.js", "const {env} = process; console.log(env.PATH);"],
        [
            "app.js",
            `const g = globalThis;
             while (g) break;
             do { break; } while (this);
             for (; globalThis;) break;
             console.log(g ? 1 : 0);`,
        ],
        [
            "app.js",
            `console.log(Object.hasOwn(globalThis, "Math"), Reflect.has(globalThis, "Math"));`,
        ],
        [
            "app.js",
            `const fetch = () => 7; class WebSocket {} console.log(fetch(), new WebSocket());`,
        ],
        [
            "app.mjs",
            `function local(fetch, WebSocket) { return [fetch(), new WebSocket()]; }`,
        ],
        [
            "app.mjs",
            `{ let fetch = () => 7; class WebSocket {} console.log(fetch(), new WebSocket()); }`,
        ],
        [
            "app.mjs",
            `const obj = { fetch: 7, WebSocket: 8 }; console.log(obj.fetch, obj.WebSocket);`,
        ],
        [
            "app.mjs",
            `var fetch, WebSocket; console.log(typeof fetch, typeof WebSocket);`,
        ],
        [
            "app.cjs",
            `var fetch, WebSocket; console.log(typeof fetch, typeof WebSocket);`,
        ],
        [
            "app.cjs",
            `function local(global) { return new global.WebSocket(url); }
             { const global = {}; console.log(typeof global.fetch); }`,
        ],
        ["app.cjs", "const global = {}; console.log(typeof global.WebSocket);"],
        ["app.cjs", "var global = {}; console.log(typeof global.WebSocket);"],
    ] as const)
        assertNoNetwork(fileName, source);
    assert.equal(run(`const fetch = () => 7; console.log(fetch());`), "7\n");
    assert.equal(run(`var fetch = () => 7; console.log(fetch());`), "7\n");
    assert.equal(
        run(`var WebSocket; console.log(typeof WebSocket);`, {
            fileName: "app.cjs",
        }),
        "undefined\n",
    );
});

test("programs that use RegExp and normalization behave as before", () => {
    const source = String.raw`
console.log("a1b22c333".replace(/\d+/g, n => "[" + n.length + "]"));
console.log(/^(?<y>\d{4})-(?<m>\d\d)$/.exec("2026-10").groups.m, /ÄB/i.test("äb"));
console.log("héllo wörld 42".match(new RegExp("\\p{L}+", "gu")).join("|"));
console.log("x-y-z".search("z"), "Привет мир".match(/\p{Script=Cyrillic}+/gu).length);
console.log("é".normalize("NFC").length, ["b", "a", "ä"].sort((x, y) => x.localeCompare(y)).join(""));
`;
    const expected = "a[1]b[2]c[3]\n10 true\nhéllo|wörld\n4 2\n1 aäb\n";
    assert.equal(run(source), expected);
    assert.equal(run(source, { fullRuntime: true }), expected);
});

test("usage in imported modules and compile-time eval sources links the engine", () => {
    const modules: Record<string, string> = {
        "/app.mjs":
            'import {digits} from "./lib.mjs"; console.log(digits("a1b2"));',
        "/lib.mjs": 'export const digits = s => s.replace(/\\D/g, "");',
    };
    const moduleHost = {
        resolve: (specifier: string) => "/" + specifier.replace(/^\.\//, ""),
        read: (path: string) => modules[path],
    };
    assert.equal(
        run(modules["/app.mjs"]!, { module: true, moduleHost }),
        "12\n",
    );
    assert.equal(run("console.log(eval(\"/b+/.exec('abbc')[0]\"));"), "bb\n");
});

test("reaching an omitted part throws an Error that names --full-runtime", () => {
    const regexp =
        'const name = ["Reg", "Exp"].join("");\ntry { console.log(new globalThis[name]("a+").test("caab")); } catch (e) { console.log(e instanceof Error, e.message.includes("engine"), e.message.includes("--full-runtime")); }';
    // The check itself must not spell RegExp, or the engine would be linked.
    assert.equal(run(regexp), "true true true\n");
    assert.equal(run(regexp, { fullRuntime: true }), "true\n");
    const properties =
        'const p = String.fromCharCode(92) + "p{L}";\ntry { console.log(new (/x/.constructor)(p, "u").test("é")); } catch (e) { console.log(e.message.includes("Unicode property tables")); }';
    assert.equal(run(properties), "true\n");
    assert.equal(run(properties, { fullRuntime: true }), "true\n");
    const normalization =
        'const m = ["norm", "alize"].join("");\ntry { console.log("e\\u0301"[m]().length); } catch (e) { console.log(e.message.includes("normalization tables")); }';
    assert.equal(run(normalization), "true\n");
    assert.equal(run(normalization, { fullRuntime: true }), "1\n");
});

test("a literal with a non-ASCII group name links the identifier tables", () => {
    assert.equal(
        run(
            'console.log(/(?<𝒜>b)/u.exec("abc").groups.𝒜, /(?<\\u{72f8}>x)\\k<狸>/u.test("xx"));',
        ),
        "b true\n",
    );
});

test("omitted prelude globals and host primitives remain absent", () => {
    // Without the preludes the globals are absent and their host primitives are not installed.
    assert.equal(
        run(
            'console.log(typeof globalThis[["Pro","xy"].join("")], ["__nonaHostNow", "__nonaUtf8Encode", "__nonaHost_GetCommandLineW"].map(k => typeof globalThis[k]).join());',
        ),
        "undefined undefined,undefined,undefined\n",
    );
});

test("programs using each optional prelude behave as before", () => {
    const source = String.raw`
const p = new Proxy({}, {get: (t, k) => k + "!"});
console.log(p.x, new TextDecoder().decode(new TextEncoder().encode("é")), typeof process.argv[0]);
setTimeout(() => console.log("timer"), 1);
console.log([1, 2, 3].at(-1), [3, 1, 2].findLast(x => x < 3), Object.hasOwn({a: 1}, "a"));
console.log(Object.groupBy([1, 2, 3], x => x % 2 ? "odd" : "even").odd.join(), Map.groupBy([1, 2, 3], x => x % 2).get(0).join());
console.log(escape("a b"), "abc".substr(1), [3, 1, 2].sort().join(""), Object.isFrozen(Object.freeze({})));
const o = {}; o.__defineGetter__("g", () => 7); console.log(o.g, typeof o.__lookupGetter__("g"));
Promise.any([Promise.reject(1)]).catch(e => console.log(e instanceof AggregateError));
`;
    const expected =
        "x! é string\n3 2 true\n1,3 2\na%20b bc 123 true\n7 function\ntrue\ntimer\n";
    assert.equal(run(source), expected);
    assert.equal(run(source, { fullRuntime: true }), expected);
});
