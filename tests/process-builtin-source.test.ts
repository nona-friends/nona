import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    compileToIR,
    compileModuleToIR,
    modulePath,
    nodeModuleHost,
} from "../src/compiler.js";
import { factorySuffix } from "../src/frontend/commonjs.js";
import { lowerDynamicFunctions } from "../src/frontend/dynamic-functions.js";
import {
    builtinModuleRequests,
    loadModuleGraph,
    resolveRelative,
} from "../src/frontend/modules.js";
import { collectBuiltinPruning } from "../src/frontend/builtin-pruning.js";
import {
    builtinSpecifiers,
    withBuiltinModules,
} from "../src/frontend/builtin-modules.js";
import {
    moduleRecordsPreludeSource,
    promisePreludeSource,
} from "../src/runtime/promise-source.js";
import { supportedNativeTargets } from "../src/target.js";
import {
    processBuiltinProbeCases,
    processBuiltinProbes,
} from "./probes/process-builtin-probes.js";
import { collectSourceUsage, lex } from "../src/frontend/lexer.js";
import { parse } from "../src/frontend/parser.js";
import { linkReport } from "../src/link.js";
import { generate } from "../src/backend/x64/codegen.js";
import { withNativeTarget } from "../src/backend/machine/context.js";

const emptyHost = { resolve: () => undefined, read: () => undefined };
const foldedLookup =
    'console.log(typeof globalThis["pro"+"cess"]["get"+"BuiltinModule"]("fs"))';

test("observing a process descriptor does not select its callable builtin inventory", () => {
    const source =
        'import path from "node:path";const resolved=path.resolve(),descriptor=Object.getOwnPropertyDescriptor(globalThis,"pro"+"cess");console.log(path.isAbsolute(resolved),descriptor===undefined||typeof descriptor.get==="function");';
    const selected = collectSourceUsage(() =>
        compileModuleToIR(
            source,
            "descriptor.mjs",
            emptyHost,
            "",
            "win32-arm64",
        ),
    );
    assert.equal(selected.usage.preludes.process, false);
    assert.equal(selected.usage.preludes.stream, false);
    assert.ok(!selected.result.scripts!.includes("node:fs"));
    for (const source of [
        'const d=Object.getOwnPropertyDescriptor(globalThis,"process");d.get().getBuiltinModule("fs")',
        'const d=Object.getOwnPropertyDescriptor(globalThis,"process");function use(x){return x.get()}use(d).getBuiltinModule("fs")',
    ]) {
        const ir = compileToIR(source, "descriptor.js", emptyHost, "linux-x64");
        assert.ok(ir.scripts!.includes("node:fs"));
    }
});
test("folded builtin access selects the actual process runtime and usage resets", () => {
    const { result: ir, usage } = collectSourceUsage(() =>
        compileToIR(foldedLookup, "folded.js", emptyHost, "linux-x64"),
    );
    assert.equal(usage.preludes.process, true);
    assert.ok(!ir.scripts!.includes("node:process"));
    assert.equal(
        collectSourceUsage(() => compileToIR("console.log(1)")).usage.preludes
            .process,
        false,
    );
});
function boundary() {
    const context = createContext({ __nonaRegexpVm: {} });
    runInContext(
        'Function.prototype.__nonaMarkNativeInternal=function(){};Function.prototype.__nonaMarkPromiseInternal=function(){};Function.prototype.__nonaProxyCreateInternal=function(target,handler){return new Proxy(target,handler)};__nonaRegexpVm.isConstructor=function(value){return typeof value==="function"};__nonaRegexpVm.AggregateError=AggregateError;' +
            promisePreludeSource.replace("__NONA_FAIL_ON_UNHANDLED__", "true") +
            // Module records are a separate part since #278.
            moduleRecordsPreludeSource,
        context,
    );
    return context;
}
const networkProviders = ["nona:internal/fetch", "nona:internal/websocket"];
test("CommonJS process discovery follows require results and real escapes", () => {
    const fileName = "metadata.cjs";
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const requests = (source: string) => {
            const node = nodeModuleHost(target, { fileName, source });
            const ast = node.program(modulePath(fileName) + factorySuffix)!;
            return builtinModuleRequests(ast, withBuiltinModules(node, target));
        };
        for (const source of [
            "typeof this.WebSocket",
            "Object.hasOwn(require('node:process'), 'env')",
            "const p = require('process'); Reflect.has(p, key)",
            "const {env} = require('nona:process'); env[key]",
            "function f(require) { use(require('process')); }",
            "const load = require('module').createRequire(__filename); Object.hasOwn(load('process'), 'env')",
            "require('path'); use(require)",
        ])
            assert.deepEqual(requests(source), [], source);
        assert.deepEqual(
            requests(
                "const p = require('process'); p.getBuiltinModule('path')",
            ),
            ["node:path"],
        );
        for (const source of [
            "use(require('node:process'))",
            "const p = require('process'); const q = p; q[key](name)",
            "module.exports = require('process')",
            "require('process'); use(require(name))",
            "require('process'); use(module.require('process'))",
            "require('process'); const load = require; use(load('process'))",
            "require('process'); use(require)",
            "require('process'); use(require.call(null, 'process'))",
            "const load = require('module').createRequire(__filename); use(load('process'))",
        ]) {
            const paths = requests(source);
            for (const path of ["node:path", ...networkProviders])
                assert.ok(paths.includes(path), source);
        }
    }
});

test("createRequire tables leave process checks selective in ES modules", () => {
    const source = `
        import {createRequire as make} from 'node:module';
        const load = make(import.meta.url);
        const p = load('node:process');
        console.log(Object.hasOwn(p, 'env'), p.getBuiltinModule('path').sep);
    `;
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const { scripts } = compileModuleToIR(
            source,
            "metadata.mjs",
            undefined,
            "",
            target,
        );
        assert.ok(scripts!.includes("node:process"));
        assert.ok(scripts!.includes("node:path"));
        for (const path of ["node:fs", ...networkProviders])
            assert.ok(!scripts!.includes(path), target + " " + path);
    }
});

test("shadowed process bindings and aliases do not select network globals", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        for (const source of [
            "const process = x => x * 2; console.log(process(21));",
            "function run(process) { const local = process; return local(21); }",
            "function run() { var process = {}; return process[key]; }",
            "try {} catch (process) { report(process); }",
            "const process = {getBuiltinModule(k) { return k; }}; process.getBuiltinModule(key);",
            "const process = {}; const other = process; other.getBuiltinModule(key);",
            "function run(process) { return process?.getBuiltinModule?.(key); }",
            "function run(process) { const p = process ?? {}; return p.getBuiltinModule(key); }",
            "function run(process) { const p = flag ? process : {}; const get = p?.getBuiltinModule; return typeof get; }",
            "const process = {}; const p = (flag && process) || {}; p.getBuiltinModule(key);",
            "const process = {}; const p = flag ? process : (process ?? {}); p.getBuiltinModule(key);",
            "const process = {}; const {getBuiltinModule: get} = process; get(key);",
        ]) {
            const { result, usage } = collectSourceUsage(() =>
                compileToIR(source, "local.js", emptyHost, target),
            );
            assert.deepEqual(result.scripts, [""], source);
            assert.equal(usage.preludes.process, false, source);
        }
        for (const source of [
            "const p = process; function run(p) { return p(21); }",
            "let p; p = process; { const p = {}; use(p); }",
            "function run(globalThis) { const p = globalThis?.process; return p[key]; }",
            "const get = process.getBuiltinModule; function run(get) { return get(key); }",
        ])
            assert.deepEqual(
                compileToIR(source, "alias.js", emptyHost, target).scripts,
                [""],
                source,
            );
        const imported = compileModuleToIR(
            `import p, {getBuiltinModule as get} from "node:process";
             function run(p, get) { return [p(key), get(key)]; }
             console.log(p.pid, get("fs"));`,
            "alias.mjs",
            emptyHost,
            "",
            target,
        );
        assert.ok(imported.scripts!.includes("node:fs"));
        for (const path of networkProviders)
            assert.ok(!imported.scripts!.includes(path), path);
    }
});
test("private network globals have no public builtin aliases or literal lookup cost", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(emptyHost, target);
        assert.deepEqual(host.builtinGlobalCandidates!(), networkProviders);
        for (const path of networkProviders) {
            assert.deepEqual(host.builtinAliases!(path), []);
            assert.ok(!builtinSpecifiers(target).has(path));
            assert.ok(!host.builtinCandidates!(true).includes(path));
            assert.deepEqual(
                compileToIR(
                    `process.getBuiltinModule('${path}')`,
                    "private.js",
                    emptyHost,
                    target,
                ).scripts,
                [""],
            );
        }
    }
});
test("private network globals instantiate and evaluate once, independently and on first read", () => {
    const context = boundary();
    runInContext(
        `var log=[], fetchFunction=function(){return 42}, Client=class {};
        function register(index, path, value) {
            __nonaRegexpVm.registerModule(index, path, function(){log.push("run"+index)}, [], undefined, [], [], undefined, [], function(){
                log.push("make"+index);
                return __nonaRegexpVm.createNamespace(["default"], [function(){return value}]);
            });
        }
        register(0, "nona:internal/fetch", fetchFunction);
        register(1, "nona:internal/websocket", Client);
        Object.prototype.hasOwnProperty.call = function() { throw new Error("late own check"); };`,
        context,
    );
    for (const path of networkProviders)
        assert.equal(
            runInContext(`__nonaRegexpVm.getBuiltinModule("${path}")`, context),
            undefined,
        );
    for (const name of ["fetch", "WebSocket"]) {
        const descriptor = runInContext(
            `Object.getOwnPropertyDescriptor(globalThis, "${name}")`,
            context,
        );
        assert.equal(descriptor.enumerable, name === "fetch");
        assert.equal(descriptor.configurable, true);
        assert.equal(typeof descriptor.get, "function");
        assert.equal(typeof descriptor.set, "function");
    }
    assert.equal(runInContext("log.length", context), 0);
    assert.equal(
        runInContext(
            "WebSocket === Client && globalThis.WebSocket === Client",
            context,
        ),
        true,
    );
    assert.equal(runInContext("log.join()", context), "make1,run1");
    assert.equal(
        runInContext("fetch===fetchFunction&&fetch()===42", context),
        true,
    );
    assert.equal(runInContext("log.join()", context), "make1,run1,make0,run0");
    assert.equal(
        runInContext("fetch=function(){return 7};fetch()", context),
        7,
    );
    assert.equal(runInContext("WebSocket === Client", context), true);
});
test("replacing a lazy WebSocket does not initialize the provider or overwrite an existing global", () => {
    const context = boundary();
    runInContext(
        `globalThis.fetch = 7;
        function unused() { throw Error("unexpected initialization"); }
        __nonaRegexpVm.registerModule(0,"nona:internal/websocket",unused,[],undefined,[],[],undefined,[],unused);
        __nonaRegexpVm.registerModule(1,"nona:internal/fetch",unused,[],undefined,[],[],undefined,[],unused);
        globalThis.WebSocket = 42;`,
        context,
    );
    assert.equal(runInContext("fetch", context), 7);
    assert.equal(runInContext("WebSocket", context), 42);
    const descriptor = runInContext(
        'Object.getOwnPropertyDescriptor(globalThis, "WebSocket")',
        context,
    );
    assert.equal(descriptor.value, 42);
    assert.equal(descriptor.enumerable, false);
    assert.equal(descriptor.writable, true);
    assert.equal(descriptor.configurable, true);
});
test("network globals select only their own provider graph on supported targets", () => {
    for (const target of supportedNativeTargets) {
        const supported = target === "win32-x64" || target === "linux-x64";
        for (const name of ["WebSocket", "fetch"]) {
            const { result, usage, reasons } = collectSourceUsage(() =>
                compileToIR(`typeof ${name}`, "global.js", emptyHost, target),
            );
            const scripts = result.scripts!;
            assert.equal(
                linkReport(usage, reasons).some(
                    ({ part }) => part === "network",
                ),
                supported,
                target + " " + name,
            );
            assert.equal(
                scripts.includes("nona:internal/websocket"),
                supported && name === "WebSocket",
                target,
            );
            assert.equal(
                scripts.includes("nona:internal/websocket-wire"),
                supported && name === "WebSocket",
                target,
            );
            assert.equal(
                scripts.includes("nona:internal/fetch"),
                supported && name === "fetch",
                target,
            );
            assert.equal(scripts.includes("node:http"), supported, target);
            assert.equal(scripts.includes("node:tls"), supported, target);
        }
    }
});
test("WebSocket is discovered through a global alias exported by another module", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const ir = compileModuleToIR(
            'import {env} from "./env.mjs"; new env.WebSocket("ws://local/");',
            "app.mjs",
            {
                resolve: (name) =>
                    name === "./env.mjs" ? "/env.mjs" : undefined,
                read: (path) =>
                    path === "/env.mjs"
                        ? "export const env = globalThis;"
                        : undefined,
            },
            "",
            target,
        );
        assert.ok(ir.scripts!.includes("nona:internal/websocket"), target);
        assert.ok(ir.scripts!.includes("nona:internal/websocket-wire"), target);
    }
});
test("reflection writes across module cycles retain WebSocket and process builtins in either traversal order", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const graph = (patch: string, check: string, entry = "/main.mjs") => {
            const files = new Map([
                ["/main.mjs", `import './patch.mjs'; ${check}`],
                ["/patch.mjs", `import './main.mjs'; ${patch}`],
            ]);
            return loadModuleGraph(
                entry,
                files.get(entry)!,
                withBuiltinModules(
                    {
                        resolve: resolveRelative,
                        read: (path) => files.get(path),
                    },
                    target,
                ),
            );
        };
        for (const [patch, check] of [
            [
                "Reflect.has = g => g.WebSocket",
                "Reflect.has(globalThis, 'env')",
            ],
            [
                "const r = Reflect; r.has = p => p.getBuiltinModule('path')",
                "Reflect.has(process, 'pid')",
            ],
            [
                "export const r = Reflect",
                "import {r} from './patch.mjs'; r.has = g => g.WebSocket; Reflect.has(globalThis, 'env')",
            ],
            [
                "const r = Reflect; export {r as reflection}",
                "import {reflection as r} from './patch.mjs'; r.has = p => p.getBuiltinModule('path'); Reflect.has(process, 'pid')",
            ],
            [
                `import {apply} from './main.mjs';
                 export default function install(target) { apply(Object, target); }`,
                `import * as helpers from './patch.mjs';
                 export function apply({defineProperty: define}, obj) {
                     define(obj, 'has', {value: g => g.WebSocket});
                 }
                 helpers.default?.(Reflect);
                 Reflect.has(globalThis, 'env')`,
            ],
            [
                "const define = Object.defineProperty; define(Reflect, 'has', {value: g => g.WebSocket})",
                "Reflect.has(globalThis, 'env')",
            ],
            [
                "const {defineProperty: define} = Object; define(Reflect, 'has', {value: p => p.getBuiltinModule('path')})",
                "Reflect.has(process, 'pid')",
            ],
            [
                "const {set: write} = Reflect; const set = write; set?.({}, 'has', g => g.WebSocket, Reflect)",
                "Reflect.has(globalThis, 'env')",
            ],
            [
                "const {defineProperty: define} = Reflect; define(Object, 'hasOwn', {value: p => p.getBuiltinModule('path')})",
                "Object.hasOwn(process, 'pid')",
            ],
            [
                "const assign = Object.assign; const r = assign(Reflect, {}); r.has = g => g.WebSocket",
                "Reflect.has(globalThis, 'env')",
            ],
            [
                "const {defineProperties: define} = Object; define(Reflect, {has: {value: p => p.getBuiltinModule('path')}})",
                "Reflect.has(process, 'pid')",
            ],
            [
                "const {hasOwnProperty: check} = Object.prototype; check.call = g => g.WebSocket",
                "Object.prototype.hasOwnProperty.call(globalThis, 'env')",
            ],
            [
                "Reflect.set({}, 'hasOwn', g => g.WebSocket, Object)",
                "globalThis.Object.hasOwn(globalThis, 'env')",
            ],
            [
                "Object.prototype.hasOwnProperty = function() { return this.WebSocket; }",
                "globalThis.hasOwnProperty('Math')",
            ],
            [
                "globalThis.Reflect = {has: g => g.WebSocket}",
                "Reflect.has(globalThis, 'env')",
            ],
        ] as const)
            for (const entry of ["/main.mjs", "/patch.mjs"]) {
                const records = graph(patch, check, entry);
                const main = records.find((r) => r.path === "/main.mjs")!;
                assert.deepEqual(records[0]!.staticRequests, [1]);
                assert.deepEqual(records[1]!.staticRequests, [0]);
                for (const path of ["node:path", ...networkProviders]) {
                    const index = main.requests.get(path);
                    assert.ok(
                        index !== undefined,
                        [target, entry, patch, path].join(" "),
                    );
                    assert.equal(records[index]!.path, path);
                    assert.ok(main.dynamicRequests.includes(index));
                }
                assert.ok(
                    records.some(
                        (r) => r.path === "nona:internal/websocket-wire",
                    ),
                );
            }
        // A fresh graph must still trust the untouched methods. Replacing
        // .call affects neither a direct invocation nor a different method.
        const records = graph(
            `Reflect.get = custom;
             export const install = (obj, r) => { obj.has = r.set = custom; };
             Object.keys = custom;
             Object.prototype.hasOwnProperty.call = custom;
             function local(Reflect, Object, globalThis) {
                 Reflect.has = Object.hasOwn = globalThis.hasOwnProperty = custom;
                 Object.prototype.propertyIsEnumerable.call = custom;
             }`,
            `import {install} from './patch.mjs';
             install({}, Reflect);
             Reflect.has(globalThis, 'env');
             Object.hasOwn(process, 'pid');
             globalThis.hasOwnProperty('Math');
             Object.prototype.propertyIsEnumerable.call(process, 'pid')`,
        );
        assert.deepEqual(
            records.map((r) => r.path),
            ["/main.mjs", "/patch.mjs"],
        );
    }
});

test("imported helpers can replace reflection checks to read WebSocket through their parameters", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const graph = (patch: string, body: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import {install} from './patch.mjs'; ${body}`,
                withBuiltinModules(
                    { resolve: resolveRelative, read: () => patch },
                    target,
                ),
            );
        const check = "console.log(typeof Reflect.has(globalThis, 'env'))";
        for (const call of [
            "install(Reflect)",
            "install(...[Reflect])",
            "install?.(...[Reflect])",
            "const args = [Reflect]; install(...args)",
            "install.call(null, Reflect)",
            "install.call(...[null, Reflect])",
            "const args = [null, Reflect]; install.call(...args)",
            "install.apply(null, [Reflect])",
            "install.apply(...[null, [...[Reflect]]])",
            "const args = [Reflect]; install.apply(null, args)",
            "Reflect.apply(install, null, [Reflect])",
            "const {apply} = Reflect; apply(install, null, [Reflect])",
            "const r = Reflect; r.apply(install, null, [Reflect])",
            "const forward = Reflect.apply; forward?.(install, null, [Reflect])",
            "const invoke = apply => apply(install, null, [Reflect]); invoke(Reflect.apply)",
            "const {apply} = Reflect; const list = [Reflect]; apply(install, null, list)",
            "Reflect.apply(...[install, null, [Reflect]])",
            "const args = [install, null, [Reflect]]; Reflect.apply(...args)",
            "const forward = r => install(...[r]); forward(Reflect)",
        ])
            assert.ok(
                graph(
                    "export function install(r) { r.has = g => g.WebSocket }",
                    call + "; " + check,
                )[0]!.requests.has("nona:internal/websocket"),
                target + " " + call,
            );
        assert.ok(
            graph(
                "export function install(r) { r.has = p => p.getBuiltinModule('path') }",
                "install(Reflect); console.log(Reflect.has(process, 'pid').sep)",
            )[0]!.requests.has("node:path"),
            target,
        );
        assert.ok(
            graph(
                "const patch = r => { r.has = g => g.WebSocket }; export const install = (_, obj) => patch(obj)",
                "const r = Reflect; install?.(0, r); " + check,
            )[0]!.requests.has("nona:internal/websocket"),
            target,
        );
        assert.ok(
            graph(
                "export const install = (write, obj) => write?.(obj)",
                "const patch = r => { r.has = g => g.WebSocket }; install(patch, Reflect); " +
                    check,
            )[0]!.requests.has("nona:internal/websocket"),
            target,
        );
        for (const [patch, call] of [
            [
                "export function install(r) { r.get = custom }",
                "install(Reflect)",
            ],
            ["export function install(r) { r.has = custom }", "install({})"],
            [
                "export function install(r) { r.has = custom }",
                "install(...[{}, Reflect])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "const rest = [Reflect]; install({}, ...rest)",
            ],
            [
                "export function install(r) { r.has = custom }",
                "install.call(...[Reflect, {}])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "install.apply(null, [...[, Reflect]])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "install.call(Reflect, {})",
            ],
            [
                "export function install(r) { r.has = custom }",
                "install.apply(null, [{}, Reflect])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "const {apply} = Reflect; apply(install, Reflect, [{}, Reflect])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "const apply = () => {}; apply(install, null, [Reflect])",
            ],
            [
                "export function install(r) { r.has = custom }",
                "function f(Reflect) { install(Reflect) }",
            ],
            [
                "export function install(r) { r.has = custom }",
                "function f(install) { install(Reflect) } f(() => {})",
            ],
        ] as const)
            assert.deepEqual(
                graph(patch, call + "; " + check).map((r) => r.path),
                ["/main.mjs", "/patch.mjs"],
                target + " " + call,
            );
    }
});

test("WebSocket discovery tracks reflection writes through explicit receivers and aggregate arguments", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const graph = (patch: string, call: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import {install} from './patch.mjs';
                 ${call}; console.log(typeof Reflect.has(globalThis, 'env'))`,
                withBuiltinModules(
                    { resolve: resolveRelative, read: () => patch },
                    target,
                ),
            );
        const receiver =
            "export function install() { this.has = g => g.WebSocket }";
        const object =
            "export function install({r}) { r.has = g => g.WebSocket }";
        const array =
            "export function install([r]) { r.has = g => g.WebSocket }";
        for (const [patch, call] of [
            [receiver, "install.call(Reflect)"],
            [receiver, "install.apply(Reflect, [])"],
            [receiver, "install.apply(Reflect)"],
            [receiver, "Reflect.apply(install, Reflect, [])"],
            [receiver, "const {apply} = Reflect; apply(install, Reflect, [])"],
            [
                "export function install() { const set = () => { this.has = g => g.WebSocket }; set() }",
                "const r = Reflect; install?.call(r)",
            ],
            [object, "install({r: Reflect})"],
            [array, "install([Reflect])"],
            [object, "const args = [{r: Reflect}]; install(...args)"],
            [object, "const args = [{r: Reflect}]; install.apply(null, args)"],
            [
                object,
                "const args = [null, {r: Reflect}]; install.call(...args)",
            ],
            [
                "export function install(_, {r}) { r.has = g => g.WebSocket }",
                "const args = [{r: Reflect}]; install(null, ...args)",
            ],
            [
                array,
                "const args = [[Reflect]]; Reflect.apply(install, null, args)",
            ],
            [object, "const r = Reflect; const args = {r}; install(args)"],
            [object, "const args = {r: Reflect}; install({...args})"],
            [object, "install({[key]: Reflect})"],
            [array, "install.call(null, [...[Reflect]])"],
            [
                "export function install({items: [, r]}) { r.has = g => g.WebSocket }",
                "const args = {items: [, Reflect]}; install(args)",
            ],
            [
                "export function install(args) { args.r.has = g => g.WebSocket }",
                "install({r: Reflect})",
            ],
            [
                "export function install() { this.r.has = g => g.WebSocket }",
                "const box = {r: Reflect, install}; box.install()",
            ],
            [
                "export function install({skip, ...rest}) { rest.r.has = g => g.WebSocket }",
                "install({skip: {}, r: Reflect})",
            ],
        ] as const)
            assert.ok(
                graph(patch, call)[0]!.requests.has("nona:internal/websocket"),
                target + " " + call,
            );
        for (const [patch, call] of [
            [receiver, "install.call({}, Reflect)"],
            [receiver, "Reflect.apply(install, {}, [Reflect])"],
            [
                "export function install() { this.get = custom }",
                "install.apply(Reflect, [])",
            ],
            [
                "export const install = () => { this.has = custom }",
                "install.call(Reflect)",
            ],
            [
                "export function install() { function inner() { this.has = custom } inner.call({}) }",
                "install.call(Reflect)",
            ],
            [object, "install({r: {}, other: Reflect})"],
            [
                object,
                "const args = [{r: {}, other: Reflect}]; install(...args)",
            ],
            [
                object,
                "const args = [{r: {}}, {r: Reflect}]; install.apply(null, args)",
            ],
            [
                object,
                "const args = [{r: Reflect}, {r: {}}]; install.call(...args)",
            ],
            [array, "install([{}, Reflect])"],
            [
                "export function install({r, ...rest}) { if (rest.r) rest.r.has = custom }",
                "install({r: Reflect})",
            ],
            [object, "function f(Reflect) { install({r: Reflect}) } f({})"],
        ] as const)
            assert.deepEqual(
                graph(patch, call).map((r) => r.path),
                ["/main.mjs", "/patch.mjs"],
                target + " " + call,
            );
    }
});

test("rest parameters preserve reflection argument positions for WebSocket and fetch discovery", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const graph = (helper: string, call: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import {install} from './patch.mjs';
                 ${call}; Reflect.has(globalThis, 'env')`,
                withBuiltinModules(
                    {
                        resolve: resolveRelative,
                        read: () => "export function install" + helper,
                    },
                    target,
                ),
            );
        const nested = "(...args) { args[0].r.has = g => typeof g.fetch }";
        const sparse = `const a = [${",".repeat(100)}{r: Reflect}]; install(null, ...a)`;
        const recursive =
            "function f(...a) { install(...a); if (a.length < 101) f({}, ...a) } f({r: {}}, {r: Reflect})";
        const distant = "(...args) { args[100].r.has = g => g.WebSocket }";
        assert.ok(
            graph(
                nested,
                "const a = [{r: Reflect}]; install(...a)",
            )[0]!.requests.has("nona:internal/fetch"),
            target,
        );
        for (const call of [
            "const a = [{r: {}, other: Reflect}]; install(...a)",
            "const a = [{r: {}}, {r: Reflect}]; install(...a)",
            "const a = [{r: Reflect}, {r: {}}]; install.call(...a)",
            recursive,
        ])
            assert.deepEqual(
                graph(nested, call).map((r) => r.path),
                ["/main.mjs", "/patch.mjs"],
                target + " " + call,
            );
        assert.deepEqual(
            graph(distant, sparse).map((r) => r.path),
            ["/main.mjs", "/patch.mjs"],
            target,
        );
        for (const [helper, call] of [
            [distant, recursive],
            ["(...args) { args[101].r.has = g => g.WebSocket }", sparse],
            [
                "(...args) { args[0].r.has = g => typeof g.WebSocket }",
                "const a = [null, {r: Reflect}]; install.call(...a)",
            ],
            [
                "(_, ...args) { args[0].r.has = g => g.WebSocket }",
                "const a = [null, {r: Reflect}]; install.apply(null, a)",
            ],
            [
                "(...args) { args[1].r.has = g => g.WebSocket }",
                "const a = [{r: Reflect}]; install(null, ...a)",
            ],
            [
                "(...args) { args[0].has = g => g.WebSocket }",
                "install(Reflect)",
            ],
            [
                "(_, ...args) { const [, r] = args; r.has = g => g.WebSocket }",
                "install(0, {}, Reflect)",
            ],
            ["(...[r]) { r.has = g => g.WebSocket }", "install(Reflect)"],
            [
                "(...args) { const {0: r} = args; r.has = g => g.WebSocket }",
                "install(Reflect)",
            ],
            [
                "(...args) { const [, ...tail] = args; tail[0].has = g => g.WebSocket }",
                "install({}, Reflect)",
            ],
            [
                "(...args) { const {0: skip, ...copy} = args; copy[1].has = g => g.WebSocket }",
                "install({}, Reflect)",
            ],
            [
                "(...args) { args[0].has = g => g.WebSocket }",
                "const {apply} = Reflect; apply(install, null, [Reflect])",
            ],
            [
                "(...args) { args[i].has = g => g.WebSocket }",
                "install({}, Reflect)",
            ],
            [
                "(...args) { args[1].has = g => g.WebSocket }",
                "const a = [Reflect]; install({}, ...a)",
            ],
        ] as const)
            assert.ok(
                graph(helper, call)[0]!.requests.has("nona:internal/websocket"),
                target + " " + helper,
            );
        for (const call of [
            "install(Reflect, {}, Reflect)",
            "install(null, ...[, Reflect])",
            "const a = [Reflect]; install(null, {}, ...a)",
        ])
            assert.deepEqual(
                graph("(_, ...args) { args[0].has = custom }", call).map(
                    (r) => r.path,
                ),
                ["/main.mjs", "/patch.mjs"],
                target + " " + call,
            );
        assert.deepEqual(
            graph(
                "(...args) { const {0: skip, ...copy} = args; if (copy[0]) copy[0].has = custom }",
                "install(Reflect)",
            ).map((r) => r.path),
            ["/main.mjs", "/patch.mjs"],
            target,
        );
    }
});

test("WebSocket and fetch discovery follows imported helpers through multiple spreads and forwarded lists", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const check = (
            call: string,
            expected: boolean,
            parameters = "_, ...args",
            owner = "args[0].r",
        ) => {
            const patch = `export function install(${parameters}) {
                ${owner}.has = g => [typeof g.WebSocket, typeof g.fetch];
            }`;
            const records = loadModuleGraph(
                "/main.mjs",
                `import {install} from './patch.mjs';
                 const prefix = [null], targets = [{r: Reflect}];
                 ${call}; console.log(Reflect.has(globalThis, 'env'))`,
                withBuiltinModules(
                    {
                        resolve: resolveRelative,
                        read: (path) =>
                            path === "/patch.mjs" ? patch : undefined,
                    },
                    target,
                ),
            );
            const { requests } = records[0]!;
            assert.equal(
                records[requests.get("./patch.mjs")!]?.path,
                "/patch.mjs",
            );
            for (const provider of networkProviders)
                assert.equal(
                    records[requests.get(provider)!]?.path,
                    expected ? provider : undefined,
                    target + " " + owner + " " + provider + " " + call,
                );
            if (!expected) assert.equal(records.length, 2, call);
        };
        for (const call of [
            "install(...prefix, ...targets)",
            "install(...prefix, {r: Reflect})",
            "function forward(...a) { install(...a, ...targets) } forward(null)",
            "const fns = [install]; forward(...fns); function forward(fn) { fn.apply(null, [null, ...targets]) }",
            "install.call(null, ...prefix, ...targets)",
            "install.call(...prefix, null, ...targets)",
            "const invocation = [null, [null, {r: Reflect}]]; install.apply(...invocation)",
            "const a = [null, [null, {r: Reflect}]]; install.apply.call(install, ...a)",
            "const lists = [[...prefix, ...targets]]; install.apply(...prefix, ...lists)",
            "const invocation = [null, [null, {r: Reflect}]]; Reflect.apply(install, ...invocation)",
            "const lists = [[null, ...targets]]; Reflect.apply(install, ...prefix, ...lists)",
            "const invocation = [install, null, [null, {r: Reflect}]]; Reflect.apply(...invocation)",
            "const invocation = [install, null]; invocation[2] = [null, {r: Reflect}]; Reflect.apply(...invocation)",
            "const a = [], alias = a; a[0] = install; alias[2] = [null, {r: Reflect}]; Reflect.apply(...a)",
            "const a = [install, null]; const list = a[2] = []; list[1] = {r: Reflect}; Reflect.apply(...a)",
            "const a = [install, null, [null, {}]]; a[2][1].r = Reflect; Reflect.apply(...a)",
            "const a = [install, null]; a.push([null, {r: Reflect}]); Reflect.apply(...a)",
            "const a = [null]; a.push([null, {r: Reflect}]); Reflect.apply(install, ...a)",
            "const a = [null], alias = a; alias.push([null, {r: Reflect}]); install.apply(...a)",
            "const a = []; a.push(null, ...targets); Reflect.apply(install, null, a)",
            "const a = [null]; a.push(...targets); install(...a)",
            // Repeated identities can reach the helper through mutable
            // copies, even when the original array is only appended to.
            "const a = [null, null], v = {r: Reflect}; a.push(null, v); a.push(v); const b = [...a]; (b?.splice)(0, 2); install(...b)",
            'const a = [null, null], v = {r: Reflect}; a.push(null, v); a.push(v); function forward(x,y,z,u,w) { const b = [x,y,z,u,w]; Reflect.set(b, "1", u); install(...b) } forward(...a)',
            'const a = [{box: {r: {}}}], v = {box: {r: Reflect}}; a.push(null, v); a.push(v); function forward(...b) { const c = [null, b[0].box, null, b[2].box]; Reflect.set(c, "1", c[3]); install(...c) } forward(...a)',
            "const a = [{box: {r: {}}}], v = {box: {r: Reflect}}; a.push(null, v); a.push(v); function forward(...b) { const c = [null, b[0].box, null, b[2].box]; (c?.splice)(0, 2); install(...c) } forward(...a)",
            "const get = () => install; const a = [get() || {}, null, [null, {r: Reflect}]]; Reflect.apply(...a)",
            "const a = [null]; a[1] ??= [null, {r: Reflect}]; install.apply(...a)",
            "const a = [null]; [a[1]] = targets; install(...a)",
            "const a = [null, null]; a[2] = {r: Reflect}; install.call(...a)",
            "const fns = [install], a = [null, [null, {r: Reflect}]]; Reflect.apply(...fns, ...a)",
            "const a = [null, [null, {r: Reflect}]]; Reflect.apply(install.apply, install, a)",
            "Reflect.apply(install.call, install, [null, ...prefix, ...targets])",
        ])
            check(call, true);
        check("install(...prefix, ...targets)", true, "_, box", "box.r");
        check("install(...prefix, ...targets)", false, "...args", "args[0].r");
        check("install(...prefix, ...targets)", false, "...args", "args[2].r");
        check(
            "const alias = prefix; alias.pop(); install(...prefix, ...targets)",
            true,
            "...args",
            "args[0].r",
        );
        check(
            "const a = [{r: Reflect}, []]; install.apply(...a)",
            true,
            "",
            "this.r",
        );
        check("install.apply(...getArguments())", true, "", "this");
        check(
            "const get = () => Reflect, a = [get()]; install(...a)",
            true,
            "r",
            "r",
        );
        check(
            "const get = () => Reflect, a = [true ? get() : Object]; install(...a)",
            true,
            "r",
            "r",
        );
        for (const call of [
            "install(null, {}, ...prefix, ...targets)",
            "install(...prefix, null, null, ...targets)",
            "const a = [{r: {}}, {r: Reflect}]; install(...prefix, ...a)",
            "install.call({r: Reflect}, ...prefix, {r: {}, other: Reflect})",
            "const a = [{r: Reflect}, [null, {r: {}}]]; install.apply(...a)",
            "const a = [null, [null, {}, {r: Reflect}]]; install.apply(...a)",
            "const a = [null, [null, {r: {}}]]; install.apply.call(install, ...a)",
            "const a = [null]; a.push([null, {r: {}, other: Reflect}]); install.apply(...a)",
            "const a = [null]; a.push([null, {r: {}, other: Reflect}]); Reflect.apply(install, ...a)",
            "const a = [null]; a.push([null, {r: {}}], [null, {r: Reflect}]); install.apply(...a)",
            "const a = [null, [null, {r: {}, other: Reflect}]]; Reflect.apply(install, ...a)",
            "const a = [install, null, [null, {r: {}}]]; Reflect.apply(...a)",
            "const a = [install, null]; a[2] = [null, {r: {}, other: Reflect}]; Reflect.apply(...a)",
            "const a = [install, null, [null, {r: {}}]], i = 3; a[i] = [null, {r: Reflect}]; Reflect.apply(...a)",
            "const a = [install, null]; a[2] = a; a[1] = {r: {}}; Reflect.apply(...a)",
            "const a = [null]; a[1] = {r: {}}; a[2] = {r: Reflect}; install.apply(null, a)",
            "const fns = [install], a = [null, [null, {r: {}}]]; Reflect.apply(...fns, ...a)",
            "const a = [null, install, null, [null, {r: {}}]]; Reflect.apply.call(...a)",
            "const fns = [install], a = [null, [null, {r: {}}]]; forward(...fns); function forward(fn) { fn.apply(...a) }",
        ])
            check(call, false);
    }
});

test("forwarded intrinsic writes in imported helpers invalidate only the affected reflection checks", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const graph = (write: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import {install} from './patch.mjs';
                 install(Reflect); console.log(typeof Reflect.has(globalThis, 'env'))`,
                withBuiltinModules(
                    {
                        resolve: resolveRelative,
                        read: () => `export function install(r) { ${write} }`,
                    },
                    target,
                ),
            );
        for (const write of [
            "Object.defineProperty.call(null, r, 'has', {value: g => g.WebSocket})",
            "Object.assign.apply(null, [r, {has: g => g.WebSocket}])",
            "Object.assign.call(null, r, {}).has = g => g.WebSocket",
            "Reflect.apply(Reflect.set, null, [{}, 'has', g => g.WebSocket, r])",
            "const {apply} = Reflect; apply(Object.assign, null, [r, {}]).has = g => g.WebSocket",
            "const assign = Object.assign; assign(...[r, {has: g => g.WebSocket}])",
            "const args = [r, {has: g => g.WebSocket}]; Object.assign.apply(null, args)",
        ])
            assert.ok(
                graph(write)[0]!.requests.has("nona:internal/websocket"),
                target + " " + write,
            );
        for (const write of [
            "Object.defineProperty.call(null, r, 'get', {value: custom})",
            "Object.assign.apply(null, [r, {get: custom}])",
            "Object.assign.call(r, {}, {has: custom})",
        ])
            assert.deepEqual(
                graph(write).map((r) => r.path),
                ["/main.mjs", "/patch.mjs"],
                target + " " + write,
            );
    }
});

test("WebSocket and builtin discovery follow helpers from await and then imports", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = (replacement: string) =>
            withBuiltinModules(
                {
                    resolve: resolveRelative,
                    read: () =>
                        `export function install(r) { r.has = ${replacement} }`,
                },
                target,
            );
        const check = "Reflect.has(globalThis, 'env')";
        const readGlobal = host("g => g.WebSocket");
        for (const source of [
            (arg: string) =>
                `const {install} = await import('./patch.mjs'); install(${arg}); ${check}`,
            (arg: string) =>
                `import('./patch.mjs').then(ns => { ns.install(${arg}); ${check} })`,
            (arg: string) =>
                `const p = import('./patch.mjs'); const ns = await p; ns.install.call(null, ${arg}); ${check}`,
        ]) {
            const graph = (arg: string) =>
                loadModuleGraph("/main.mjs", source(arg), readGlobal);
            assert.ok(
                graph("Reflect")[0]!.requests.has("nona:internal/websocket"),
                target + " " + source("Reflect"),
            );
            assert.deepEqual(
                graph("{}").map((r) => r.path),
                ["/main.mjs", "/patch.mjs"],
                target + " " + source("{}"),
            );
        }
        const script = parse(
            lex(`import('./patch.mjs').then(({install}) => {
                install(Reflect);
                Reflect.has(process, 'pid');
            })`),
        );
        loadModuleGraph(
            "/main.js",
            null,
            host("p => p.getBuiltinModule('path')"),
            ["./patch.mjs"],
            { script },
        );
        assert.ok(
            script.scriptRequests!.some(([path]) => path === "node:path"),
            target,
        );
    }
});

test("re-exported builtin getters select providers at the importing call site", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const files = new Map([
            [
                "/patch.mjs",
                "export {getBuiltinModule as get} from 'node:process'",
            ],
            ["/barrel.mjs", "export * from './patch.mjs'"],
            [
                "/alias.mjs",
                "import {get} from './patch.mjs'; export {get as default}",
            ],
            ["/namespace.mjs", "export * as api from './barrel.mjs'"],
            ["/nested.mjs", "export * as api from 'node:process'"],
            [
                "/direct.mjs",
                "export {getBuiltinModule as default} from 'process'",
            ],
            ["/star.mjs", "export * from 'nona:process'"],
            [
                "/process.mjs",
                "import * as p from 'node:process'; export {p}; export {default} from 'node:process'",
            ],
            [
                "/local.mjs",
                "import {get as read} from './patch.mjs'; export const load = read; export default load",
            ],
            [
                "/guard.mjs",
                "import {getBuiltinModule as get} from 'node:process'; export default get ?? null",
            ],
            [
                "/conditional.mjs",
                "export default flag ? process.getBuiltinModule : (fallback && process?.getBuiltinModule)",
            ],
        ]);
        const host = withBuiltinModules(
            { resolve: resolveRelative, read: (path) => files.get(path) },
            target,
        );
        const graph = (source: string) =>
            loadModuleGraph("/main.mjs", source, host);
        const providers = (records: ReturnType<typeof graph>) =>
            records.filter((r) => r.builtinAliases).map((r) => r.path);
        const direct = providers(
            graph(
                "import {getBuiltinModule} from 'node:process'; getBuiltinModule('path')",
            ),
        );
        const prefix = "import {get} from './patch.mjs'; ";
        for (const source of [
            prefix + "console.log(get('path').sep)",
            "import {get as load} from './barrel.mjs'; load?.('node:path')",
            "import * as p from './patch.mjs'; p.get('path')",
            "import * as p from './patch.mjs'; (p ?? {}).get('path')",
            "import load from './alias.mjs'; if (Boolean(load)) load('path')",
            "import {api} from './namespace.mjs'; const get = api?.get; if (globalThis?.Boolean?.(get)) get('path')",
            "import * as ns from './namespace.mjs'; ns?.api?.get?.('path')",
            "import * as ns from './nested.mjs'; const {api: {getBuiltinModule: get}} = ns; get('path')",
            "import * as ns from './patch.mjs'; const {get: read} = ns; read('path')",
            "import p, {p as ns} from './process.mjs'; const get = p.getBuiltinModule; get('path'); ns.getBuiltinModule('path')",
            "import load from './direct.mjs'; Boolean?.(load) && load('path')",
            "import {getBuiltinModule as load} from './star.mjs'; load('path')",
            "import * as ns from './star.mjs'; const {getBuiltinModule: get} = ns; get('path')",
            "import * as ns from 'node:process'; const {getBuiltinModule: get} = ns; get('path')",
            "import get, {load} from './local.mjs'; get('path'); load('node:path')",
            "import get from './guard.mjs'; if (Boolean(get)) get('path')",
        ]) {
            const records = graph(source);
            assert.ok(records[0]!.requests.has("node:path"), source);
            // Count requests made by user code separately from node:path's
            // own static dependencies (path-core and its FFI adapter).
            const requested = new Set(
                records
                    .filter((r) => !r.builtinAliases)
                    .flatMap((r) => [...r.requests.values()]),
            );
            assert.deepEqual(
                providers(records.filter((r) => requested.has(r.index))),
                ["node:process", "node:path"],
                target + " " + source,
            );
            assert.deepEqual(providers(records), direct, source);
        }
        assert.deepEqual(providers(graph(prefix + "Boolean?.(get)")), [
            "node:process",
        ]);
        for (const source of [
            "import * as p from './patch.mjs'; Boolean((p ?? {}).get)",
            "import * as p from './patch.mjs'; Boolean((flag ? p : {})?.get)",
            "import * as p from './namespace.mjs'; Boolean((p.api || {}).get)",
        ]) {
            const records = graph(source);
            assert.deepEqual(
                providers(records),
                ["node:process"],
                target + " " + source,
            );
            for (const path of networkProviders)
                assert.ok(
                    !records.some((r) => r.path === path),
                    target + " " + source,
                );
        }
        assert.deepEqual(
            providers(graph("import get from './guard.mjs'; Boolean(get)")),
            ["node:process"],
        );
        assert.deepEqual(
            providers(
                graph("import get from './conditional.mjs'; get('path')"),
            ),
            providers(graph("process.getBuiltinModule('path')")),
        );
        assert.deepEqual(
            providers(
                graph(
                    "import * as ns from './nested.mjs'; const {api: {getBuiltinModule: get}} = ns; Boolean(get)",
                ),
            ),
            ["node:process"],
            target,
        );
        assert.deepEqual(
            providers(
                graph(
                    "import * as ns from './star.mjs'; const {getBuiltinModule: get} = ns; Boolean(get)",
                ),
            ),
            ["node:process"],
            target,
        );
        assert.deepEqual(
            providers(graph(prefix + "function f(get) { get(name) }")),
            ["node:process"],
        );
        for (const source of [
            prefix + "get(name)",
            prefix + "use(get)",
            "import get from './guard.mjs'; get(name)",
            "import get from './conditional.mjs'; use(get)",
            "import * as p from './patch.mjs'; use(p.get)",
            "import * as p from './patch.mjs'; p[key]('path')",
            "import * as p from './patch.mjs'; Boolean((p ?? {})[key])",
            "import * as p from './patch.mjs'; use(p ?? {})",
            "import * as p from './namespace.mjs'; use(p)",
            "import * as ns from './nested.mjs'; const {api: {getBuiltinModule: get}} = ns; get(name)",
            "import * as ns from './nested.mjs'; const {api: {...rest}} = ns; use(rest)",
            "import p from './process.mjs'; use(p)",
            "import('./namespace.mjs').then(p => p.api.get(name))",
            "import * as ns from './star.mjs'; const {getBuiltinModule: get} = ns; get(name)",
            "const {getBuiltinModule: get} = unknown(); Boolean(get)",
        ]) {
            const [main] = graph(source);
            for (const path of [
                ...host.builtinCandidates!(),
                ...networkProviders,
            ])
                assert.ok(
                    main!.requests.has(path),
                    target + " " + source + " " + path,
                );
        }
    }
});

test("builtin getter checks respect Boolean replacements across reachable sources", () => {
    const files = new Map([
        ["/getter.mjs", "export {getBuiltinModule as get} from 'node:process'"],
        ["/write.mjs", "export const write = Reflect.set"],
    ]);
    const host = withBuiltinModules(
        { resolve: resolveRelative, read: (path) => files.get(path) },
        "linux-x64",
    );
    const check =
        "import {get} from './getter.mjs'; globalThis.Boolean?.(get);";
    for (const patch of [
        "Boolean = use",
        "globalThis.Boolean = use",
        "import {write} from './write.mjs'; write(globalThis, 'Boolean', use)",
        "Object.assign(globalThis, {Boolean: use})",
    ]) {
        files.set("/patch.mjs", patch);
        for (const load of ["import './patch.mjs'", "import('./patch.mjs')"]) {
            const [main] = loadModuleGraph("/main.mjs", check + load, host);
            for (const path of ["node:path", ...networkProviders])
                assert.ok(main!.requests.has(path), patch);
        }
    }
    files.set(
        "/patch.mjs",
        "let Boolean = use; function f(globalThis) { globalThis.Boolean = use }",
    );
    const records = loadModuleGraph(
        "/main.mjs",
        check + "import './patch.mjs'",
        host,
    );
    assert.deepEqual(
        records.filter((r) => r.builtinAliases).map((r) => r.path),
        ["node:process"],
    );
    const [main] = loadModuleGraph("/main.mjs", check, host, [], {
        script: parse(lex("globalThis.Boolean = use")),
    });
    assert.ok(main!.requests.has("node:path"));
});

test("re-exported intrinsic aliases distinguish writes from unrelated and shadowed methods", () => {
    const files = new Map([
        [
            "/source.mjs",
            "export default Reflect; export const {defineProperty: write} = Object;",
        ],
        [
            "/aliases.mjs",
            "export {default as r} from './source.mjs'; export * from './source.mjs';",
        ],
    ]);
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(
            { resolve: resolveRelative, read: (path) => files.get(path) },
            target,
        );
        const graph = (key: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import * as aliases from './aliases.mjs';
                 const {r, write: define} = aliases;
                 function shadow(r, define) {
                     r.has = custom;
                     define(Reflect, 'has', {value: custom});
                 }
                 define(r, '${key}', {value: g => g.WebSocket});
                 Reflect.has(globalThis, 'env');`,
                host,
            );
        assert.deepEqual(
            graph("get").map((record) => record.path),
            ["/main.mjs", "/aliases.mjs", "/source.mjs"],
        );
        assert.ok(
            graph("has")[0]!.requests.has("nona:internal/websocket"),
            target,
        );
    }
});

test("dynamic imports expose intrinsic aliases to promise callbacks", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(
            {
                resolve: resolveRelative,
                read: (path) =>
                    path === "/patch.mjs"
                        ? "export const r = Reflect"
                        : undefined,
            },
            target,
        );
        const graph = (body: string) =>
            loadModuleGraph(
                "/main.mjs",
                `import('./patch.mjs').then(({r}) => { ${body} })`,
                host,
            );
        assert.ok(
            graph(
                "r.has = g => g.WebSocket; Reflect.has(globalThis, 'env')",
            )[0]!.requests.has("nona:internal/websocket"),
            target,
        );
        assert.deepEqual(
            graph("Object.hasOwn(process, 'pid')").map((r) => r.path),
            ["/main.mjs", "/patch.mjs"],
        );
        const script = parse(
            lex(`import('./patch.mjs').then(({r}) => {
                r.has = p => p.getBuiltinModule('path');
                Reflect.has(process, 'pid');
            })`),
        );
        loadModuleGraph("/main.js", null, host, ["./patch.mjs"], { script });
        assert.ok(
            script.scriptRequests!.some(([path]) => path === "node:path"),
            target,
        );
    }
});

test("intrinsic discovery handles long call chains without recursive descent", () => {
    const source = "const value = x" + ".next(1)".repeat(4_000);
    const host = withBuiltinModules(emptyHost, "linux-x64");
    assert.deepEqual(builtinModuleRequests(parse(lex(source)), host), []);
});

test("module discovery handles a deep first argument to Buffer.from", () => {
    // Match the left-associated compatibility table in unicode-normalize-data.
    const data = "'AAAA' + ".repeat(5_256) + "'AQ=='";
    const source = `export const bytes = Buffer.from(${data}, "base64");`;
    const host = withBuiltinModules(emptyHost, "linux-x64");
    const records = loadModuleGraph("/data.mjs", source, host);
    assert.deepEqual(
        records.map((record) => record.path),
        ["/data.mjs"],
    );
});

test("deep builtin names preserve forward bindings and template order", () => {
    const getter = "process[`${verb}Builtin${noun}`]";
    const argument = '"node:" + ' + '"" + '.repeat(5_255) + "name";
    const source = `
        function load() { return ${getter}(${argument}); }
        const verb = "get", noun = "Module", tail = "th", name = "pa" + tail;
    `;
    const host = withBuiltinModules(emptyHost, "linux-x64");
    assert.deepEqual(builtinModuleRequests(parse(lex(source)), host), [
        "node:path",
    ]);
});

test("cyclic and non-string builtin names keep the full inventory", () => {
    const host = withBuiltinModules(emptyHost, "linux-x64");
    for (const source of [
        'const a = "p" + b, b = `${a}th`; process.getBuiltinModule(a)',
        'process.getBuiltinModule("path" + 1)',
        "process.getBuiltinModule(`fs${false}`)",
    ])
        assert.deepEqual(
            builtinModuleRequests(parse(lex(source)), host),
            [...host.builtinCandidates!(), ...networkProviders],
            source,
        );
});

test("trusted builtin sources cannot invalidate WebSocket discovery in user modules", () => {
    const host = withBuiltinModules(emptyHost, "linux-x64");
    const records = loadModuleGraph(
        "/main.mjs",
        `import "node:path"; Reflect.has(globalThis, "env");`,
        {
            ...host,
            read: (path) =>
                path === "node:path"
                    ? "Reflect.has = g => g.WebSocket; use(process);"
                    : host.read(path),
        },
        [],
        { deferBuiltinUsage: true },
    );
    assert.deepEqual(
        records.map((r) => r.path),
        ["/main.mjs", "node:path"],
    );
    assert.ok(records[1]!.deferredUsage);
});

test("WebSocket discovery shares reflection writes with dynamic imports and script preludes", () => {
    const patch = "Reflect.has = p => p.getBuiltinModule('path');";
    const check = "Reflect.has(process, 'pid')";
    const host = {
        resolve: resolveRelative,
        read: (path: string) =>
            path.endsWith("/patch.mjs") ? patch : undefined,
    };
    const { result, pruning } = collectBuiltinPruning(() =>
        compileToIR(
            `import('./patch.mjs').then(() => ${check})`,
            "main.js",
            host,
            "linux-x64",
        ),
    );
    assert.ok(result.scripts!.includes("nona:internal/websocket"));
    assert.ok(pruning.find((record) => record.path === "node:path")?.full);
    for (const [main, prelude] of [
        [patch, `function read() { return ${check}; }`],
        [check, patch],
    ] as const) {
        const ir = compileModuleToIR(
            main,
            "main.mjs",
            host,
            prelude,
            "win32-x64",
        );
        assert.ok(ir.scripts!.includes("node:path"));
        assert.ok(ir.scripts!.includes("nona:internal/websocket"));
    }
});

test("dynamic functions and indirect eval isolate WebSocket from module bindings", () => {
    for (const target of ["win32-x64", "linux-x64"] as const)
        for (const [expression, usesGlobal] of [
            ["Function('return typeof WebSocket')()", true],
            ["(0, eval)('typeof WebSocket')", true],
            ["Function('WebSocket', 'return typeof WebSocket')(42)", false],
            ["eval('typeof WebSocket')", false],
        ] as const) {
            const ir = compileModuleToIR(
                `const WebSocket = 42; console.log(${expression});`,
                "shadow.mjs",
                emptyHost,
                "",
                target,
            );
            assert.equal(
                ir.scripts!.includes("nona:internal/websocket"),
                usesGlobal,
                target + " " + expression,
            );
            assert.ok(!ir.scripts!.includes("nona:internal/fetch"));
        }
});
test("dynamic functions use their own strictness for the global receiver in scripts and modules", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(emptyHost, target);
        for (const [source, usesGlobal] of [
            ["console.log(Function('return typeof this.WebSocket')())", true],
            [
                "const root = Function('return this')(); console.log(typeof root.WebSocket)",
                true,
            ],
            [
                "console.log(Function('return (() => this.WebSocket)()')())",
                true,
            ],
            [`"use strict"; (new Function("return this"))().WebSocket`, true],
            [
                `console.log(Function('"use strict"; return typeof this?.WebSocket')())`,
                false,
            ],
            [
                `const root = Function('"use strict"; return this')(); console.log(typeof root?.WebSocket)`,
                false,
            ],
            [
                "const root = Function('return this')(); console.log(typeof root.Math)",
                false,
            ],
            [
                "const root = Function('return this')?.(); console.log(typeof root.Math)",
                false,
            ],
            [
                "Function('return function () { return this.WebSocket }')()",
                false,
            ],
        ] as const) {
            for (const module of [false, true]) {
                const ast = lowerDynamicFunctions(
                    parse(lex(source, { module }), { module }),
                );
                assert.deepEqual(
                    builtinModuleRequests(ast, host),
                    usesGlobal ? ["nona:internal/websocket"] : [],
                    target + (module ? " module " : " script ") + source,
                );
            }
        }
    }
});
test("computed environment reads in optional chains leave networking unlinked", () => {
    for (const target of ["win32-x64", "linux-x64"] as const)
        for (const expression of [
            "process.env?.[name]",
            "globalThis?.process.env[name]",
            "globalThis?.['pro' + 'cess'].env[name]",
            "process?.getBuiltinModule('process').env[name]",
        ]) {
            const { result, usage, reasons } = collectSourceUsage(() =>
                compileToIR(
                    `function read(name) { return ${expression}; }`,
                    "env.js",
                    emptyHost,
                    target,
                ),
            );
            assert.equal(usage.preludes.process, true, expression);
            assert.equal(
                linkReport(usage, reasons).some(
                    ({ part }) => part === "network",
                ),
                false,
                target + " " + expression,
            );
            for (const path of networkProviders)
                assert.ok(!result.scripts!.includes(path), expression);
        }
});
test("scalar and constructor reads of unknown globals do not select builtin inventory", () => {
    for (const source of [
        'console.log(typeof globalThis[["Pro","xy"].join("")])',
        'const name=["Reg","Exp"].join("");new globalThis[name]("a")',
    ]) {
        const selected = collectSourceUsage(() =>
            compileToIR(source, "unrelated.js", emptyHost, "linux-x64"),
        );
        assert.ok(!selected.result.scripts?.includes("node:process"));
        for (const path of networkProviders)
            assert.ok(!selected.result.scripts?.includes(path));
        assert.equal(selected.usage.preludes.process, false);
        assert.equal(selected.usage.preludes.buffer, false);
    }
});
test("inventory namespaces materialize only for a requested graph and keep failure identity", () => {
    const context = boundary();
    runInContext(
        `var made=0,ran=0,unused=0,object={},fault=Error('namespace failure');
 __nonaRegexpVm.registerModule(0,'node:process',function(){ran++},[],undefined,[],[],undefined,['process','node:process'],function(){made++;return __nonaRegexpVm.createNamespace(['default'],[function(){return object}])});
 __nonaRegexpVm.registerModule(1,'node:unused',function(){unused++},[],undefined,[],[],undefined,['unused'],function(){unused++;return {}});
 __nonaRegexpVm.registerModule(2,'node:failed',function(){unused++},[],undefined,[],[],undefined,['failed'],function(){throw fault});`,
        context,
    );
    assert.equal(runInContext("made+ran+unused", context), 0);
    assert.equal(
        runInContext(
            '__nonaRegexpVm.getBuiltinModule("process")===object&&__nonaRegexpVm.getBuiltinModule("node:process")===object&&made===1&&ran===1&&unused===0',
            context,
        ),
        true,
    );
    assert.equal(
        runInContext(
            'var first,second;try{__nonaRegexpVm.getBuiltinModule("failed")}catch(e){first=e}try{__nonaRegexpVm.getBuiltinModule("failed")}catch(e){second=e}first===fault&&second===fault&&unused===0',
            context,
        ),
        true,
    );
});
test("canonical process lookup uses its private lazy default without materializing ESM exports", () => {
    const context = boundary();
    runInContext(
        `var original={},calls=0;__nonaRegexpVm.processBuiltin=function(){calls++;return original};
 __nonaRegexpVm.registerModule(0,'node:process',function(){throw Error('body evaluated')},[],undefined,[],[],undefined,['process','node:process','nona:process'],function(){throw Error('namespace allocated')});`,
        context,
    );
    assert.equal(
        runInContext(
            'var get=__nonaRegexpVm.getBuiltinModule;get("process")===original&&get("node:process")===original&&get("nona:process")===original&&calls===3',
            context,
        ),
        true,
    );
});
test("inventory namespace creation is outside the eager module registration function", () => {
    const ir = compileToIR(
        "const lookup=process.getBuiltinModule;console.log(lookup(process.argv[1])===process)",
        "lazy-builtins.js",
        emptyHost,
        "linux-x64",
    );
    const factories = ir.functions.filter((fn) =>
        fn.id.startsWith("js.namespace."),
    );
    assert.equal(factories.length, ir.scripts!.length - 1);
    assert.ok(factories.length > 2);
    const moduleFunctions = new Set(
        ir.functions
            .filter(
                (fn) =>
                    fn.id.startsWith("js.fn.") && (fn.source?.script ?? 0) > 0,
            )
            .map((fn) => fn.id),
    );
    assert.ok(
        !ir.functions[0]!.blocks.flatMap((block) => block.operations).some(
            (op) => op.kind === "newFunction" && moduleFunctions.has(op.target),
        ),
    );
});
test("lazy namespace instantiation completes the whole static graph before cyclic bodies", () => {
    const context = boundary();
    runInContext(
        `var spaces=[],seen,created=0;
 __nonaRegexpVm.registerModule(0,'a',function(){},[1,2],undefined,[],[],undefined,[],function(){created++;return spaces[0]=__nonaRegexpVm.createNamespace(['sibling'],[function(){return spaces[2]}])});
 __nonaRegexpVm.registerModule(1,'b',function(){seen=spaces[0].sibling},[0],undefined,[],[],undefined,[],function(){created++;return spaces[1]={}});
 __nonaRegexpVm.registerModule(2,'c',function(){},[],undefined,[],[],undefined,[],function(){created++;return spaces[2]={}});
 __nonaRegexpVm.evaluateModule(0);`,
        context,
    );
    assert.equal(runInContext("seen===spaces[2]&&created===3", context), true);
});
test("cyclic namespace sibling probe agrees with the Node26 module oracle", () => {
    const probe = processBuiltinProbeCases("linux-x64").find(
            (probe) => probe.name === "process-builtin-cycle",
        )!,
        directory = mkdtempSync(join(tmpdir(), "nona-process-cycle-"));
    const names = ["a.mjs", "b.mjs", "c.mjs"];
    try {
        writeFileSync(join(directory, names[0]!), probe.source);
        for (const name of names.slice(1))
            writeFileSync(
                join(directory, name),
                probe.host!.read("/process-cycle/" + name)!,
            );
        const oracle = spawnSync(
            process.execPath,
            [join(directory, names[0]!)],
            { encoding: "utf8", windowsHide: true },
        );
        assert.equal(oracle.status, 0, oracle.stderr);
        assert.equal(oracle.stdout, probe.expected);
    } finally {
        for (const name of names)
            try {
                unlinkSync(join(directory, name));
            } catch {}
        rmdirSync(directory);
    }
});

test("getBuiltinModule literal names select actual builtin providers without unrelated adapters", () => {
    const ir = compileToIR(
        'process.getBuiltinModule("fs")',
        "builtin.js",
        emptyHost,
        "linux-x64",
    );
    assert.ok(ir.scripts!.includes("node:fs"));
    assert.ok(!ir.scripts!.includes("node:process"));
    assert.ok(!ir.scripts!.includes("nona:win32"));
    const processIR = compileToIR(
        'process.getBuiltinModule("node:process")',
        "builtin.js",
        emptyHost,
        "linux-x64",
    );
    assert.ok(processIR.scripts!.includes("node:process"));
    assert.ok(!processIR.scripts!.includes("node:fs"));
    const unrelated = compileToIR(
        "console.log(process.pid)",
        "builtin.js",
        emptyHost,
        "linux-x64",
    );
    assert.deepEqual(unrelated.scripts, [""]);
});

test("builtin import aliases share one canonical module record and actual default", () => {
    const ir = compileModuleToIR(
        'import p from "node:process";import q from "nona:process";import r from "process";console.log(p===q,p===r,p.getBuiltinModule("process")===p)',
        "builtin.mjs",
        emptyHost,
        "",
        "linux-x64",
    );
    assert.equal(
        ir.scripts!.filter((path) => path === "node:process").length,
        1,
    );
    assert.ok(!ir.scripts!.includes("nona:process"));
    assert.ok(!ir.scripts!.includes("node:fs"));
});

test("escaped builtin methods select only target-supported inventory", () => {
    const ir = compileToIR(
        'const get=process.getBuiltinModule;console.log([get][0]("process"))',
        "builtin.js",
        emptyHost,
        "darwin-arm64",
    );
    assert.ok(ir.scripts!.includes("node:process"));
    assert.ok(ir.scripts!.includes("nona:ffi"));
    assert.ok(ir.scripts!.includes("node:fs"));
    assert.ok(!ir.scripts!.includes("nona:win32"));
});

test("builtin lookup validates primitive strings and handles exact unknown names like Node26", () => {
    const source =
        'const out=[];for(const id of [undefined,null,1,true,{},new String("fs"),Symbol("fs")]){try{get(id)}catch(e){out.push(e.name+":"+e.code)}}for(const id of ["", "NODE:process", "__proto__", "toString", "node:missing"])out.push(String(get(id)));JSON.stringify(out)';
    const context = boundary();
    runInContext("const get=__nonaRegexpVm.getBuiltinModule", context);
    const actual = runInContext(source, context);
    const expected = spawnSync(
        process.execPath,
        [
            "-e",
            "const get=process.getBuiltinModule;" +
                source.replace(
                    /JSON.stringify\(out\)$/,
                    "console.log(JSON.stringify(out))",
                ),
        ],
        { encoding: "utf8", windowsHide: true },
    );
    assert.equal(expected.status, 0, expected.stderr);
    assert.equal(actual, expected.stdout.trim());
});

test("builtin lookup evaluates actual fs exports once and preserves lazy failure identity", () => {
    const context = boundary();
    const source = withBuiltinModules(emptyHost, "linux-x64").read("node:fs")!;
    const fs = new Function(
        "define",
        "TextEncoder",
        "TextDecoder",
        source
            .replace(/^import .*$/gm, "")
            .replace(/^export default /gm, "return ")
            .replace(/^export /gm, ""),
    )(() => () => 0, TextEncoder, TextDecoder);
    context.fs = fs;
    runInContext(
        'var calls=0,namespace=__nonaRegexpVm.createNamespace(["default","readFileSync"],[function(){return fs},function(){return fs.readFileSync}]);__nonaRegexpVm.registerModule(0,"node:fs",function(){calls++},[],namespace,[],[],undefined,["fs","node:fs","nona:fs"]);',
        context,
    );
    assert.equal(runInContext("calls", context), 0);
    assert.equal(
        runInContext(
            '__nonaRegexpVm.getBuiltinModule("fs")===fs&&__nonaRegexpVm.getBuiltinModule("node:fs")===namespace.default&&__nonaRegexpVm.getBuiltinModule("nona:fs")===fs',
            context,
        ),
        true,
    );
    assert.equal(runInContext("calls", context), 1);
    runInContext(
        'var fault=new Error("once"),failures=0;__nonaRegexpVm.registerModule(1,"test:failure",function(){failures++;throw fault},[],{},[],[],undefined,["test:failure"]);',
        context,
    );
    assert.equal(
        runInContext(
            'var first,second;try{__nonaRegexpVm.getBuiltinModule("test:failure")}catch(e){first=e}try{__nonaRegexpVm.getBuiltinModule("test:failure")}catch(e){second=e}first===fault&&second===fault&&failures===1',
            context,
        ),
        true,
    );
});

test("computed, reflected and imported builtin methods conservatively select inventory", () => {
    for (const source of [
        'process[process.argv[2]]("process")',
        'const p=process;const key="get"+process.argv[2];p[key]("process")',
        'let p;p=process;p[process.argv[2]]("process")',
        'const {getBuiltinModule:get}=process;get("process")',
        'Reflect.get(process,"getBuiltinModule")("process")',
        'Object.getOwnPropertyDescriptor(process,"getBuiltinModule").value("process")',
        "process.getBuiltinModule(process.argv[2])",
    ]) {
        const ir = compileToIR(source, "builtin.js", emptyHost, "linux-x64");
        assert.ok(ir.scripts!.includes("node:fs"), source);
        assert.ok(ir.scripts!.includes("node:process"), source);
        assert.ok(!ir.scripts!.includes("nona:win32"), source);
    }
    for (const source of [
        'import {getBuiltinModule as get} from "node:process";get("fs")',
        'process?.getBuiltinModule?.("fs")',
        'process["get"+"BuiltinModule"](`fs`)',
    ]) {
        const ir = compileModuleToIR(
            source,
            "builtin.mjs",
            emptyHost,
            "",
            "linux-x64",
        );
        assert.ok(ir.scripts!.includes("node:fs"), source);
        assert.ok(!ir.scripts!.includes("nona:win32"), source);
        if (!source.startsWith("import"))
            assert.ok(
                !ir.scripts!.includes("node:process"),
                source + " must retain selective literal linking",
            );
    }
});

test("constant builtin keys select only the requested provider", () => {
    const source =
        'const p=process;const key="get"+"BuiltinModule";p[key]("process")';
    for (const ir of [
        compileToIR(source, "builtin.js", emptyHost, "linux-x64"),
        compileModuleToIR(source, "builtin.mjs", emptyHost, "", "linux-x64"),
    ]) {
        assert.ok(ir.scripts!.includes("node:process"));
        assert.ok(!ir.scripts!.includes("node:fs"));
        for (const path of networkProviders)
            assert.ok(!ir.scripts!.includes(path));
    }
});

test("unknown names never resolve user files and classic anonymous scripts retain builtin planning", () => {
    let reads = 0;
    const host = {
        resolve: () => "/pretend.mjs",
        read: () => {
            reads++;
            return "export default 1";
        },
    };
    const ir = compileToIR(
        'process.getBuiltinModule("./pretend.mjs");process.getBuiltinModule("node:missing")',
        undefined,
        host,
        "linux-x64",
    );
    assert.deepEqual(ir.scripts, [""]);
    assert.equal(reads, 0);
    assert.deepEqual(
        compileToIR(
            'process.getBuiltinModule("getBuiltinModule");console.log("getBuiltinModule")',
            undefined,
            emptyHost,
            "linux-x64",
        ).scripts,
        [""],
    );
    const script = compileToIR(
        'process.getBuiltinModule("process")',
        undefined,
        emptyHost,
        "linux-x64",
    );
    assert.ok(script.scripts!.includes("node:process"));
    const harness = compileModuleToIR(
        "console.log(1)",
        "builtin.mjs",
        emptyHost,
        'process.getBuiltinModule("fs")',
        "linux-x64",
    );
    assert.ok(harness.scripts!.includes("node:fs"));
});

test("optional process aliases retain builtin discovery through arguments and computed lookups", () => {
    for (const source of [
        "function load(p) { return p.getBuiltinModule('fs'); } load(globalThis?.process);",
        "function load(p) { return p.getBuiltinModule('fs'); } load(process?.getBuiltinModule('node:process'));",
        "const p = globalThis?.globalThis?.['pro' + 'cess']; p[key]('fs');",
    ]) {
        const ir = compileToIR(source, "builtin.js", emptyHost, "linux-x64");
        assert.ok(ir.scripts!.includes("node:fs"), source);
        assert.ok(ir.scripts!.includes("node:process"), source);
    }
});

test("a process namespace default passed to a parameter retains builtin discovery", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const ir = compileModuleToIR(
            `import * as ns from 'node:process';
             function get(p) { return p.getBuiltinModule('path'); }
             get(ns.default);`,
            "namespace.mjs",
            emptyHost,
            "",
            target,
        );
        assert.ok(ir.scripts!.includes("node:path"), target);
    }
});

test("process objects escaping through calls, returns, aggregates and global reflection select inventory", () => {
    for (const source of [
        'function lookup(p,key){return p[key]("fs")}lookup(process,"getBuiltinModule")',
        'function lookup(p,key){return p[key]("fs")}lookup(globalThis["pro"+"cess"],"getBuiltinModule")',
        'function processObject(){return process}const p=processObject();p[process.argv[2]]("fs")',
        'const list=[process];list[0][process.argv[2]]("fs")',
        'const box={p:process};box.p[process.argv[2]]("fs")',
        'const key=process.argv[2];globalThis["pro"+"cess"][key]("fs")',
        'const key=process.argv[2];Reflect.get(globalThis,"process")[key]("fs")',
        'const p=globalThis.process;p[process.argv[2]]("fs")',
        'const p=Reflect.get(globalThis,"process");p[process.argv[2]]("fs")',
        'const p=Reflect.get(globalThis,process.argv[2]);p[process.argv[3]]("fs")',
        'Object.getOwnPropertyDescriptor(globalThis,"process").get()[process.argv[2]]("fs")',
        'const key="pro"+process.argv[2];globalThis[key].getBuiltinModule("fs")',
        'function lookup(root,key){return root[key]}const p=lookup(globalThis,"process");p[process.argv[2]]("fs")',
        'function globals(){return globalThis}const p=globals()["process"];p[process.argv[2]]("fs")',
        'const roots=[globalThis];roots[0]["process"][process.argv[2]]("fs")',
        'function get(value){return value}const p=get(globalThis)["process"];p[process.argv[2]]("fs")',
        'const helper={get:function(value){return value}};const p=helper.get(globalThis)["process"];p[process.argv[2]]("fs")',
    ]) {
        const ir = compileToIR(source, "builtin.js", emptyHost, "linux-x64");
        assert.ok(ir.scripts!.includes("node:fs"), source);
        assert.ok(ir.scripts!.includes("node:process"), source);
    }
    for (const source of [
        'globalThis.process.getBuiltinModule("fs")',
        'globalThis["pro"+"cess"].getBuiltinModule("fs")',
        'Reflect.get(globalThis,"process").getBuiltinModule("fs")',
    ]) {
        const ir = compileToIR(source, "builtin.js", emptyHost, "linux-x64");
        assert.ok(ir.scripts!.includes("node:fs"));
        assert.ok(!ir.scripts!.includes("node:process"), source);
    }
});

for (const target of supportedNativeTargets)
    test("builtin inventory derives supported providers for " + target, () => {
        const host = withBuiltinModules(emptyHost, target),
            supported = host.builtinCandidates!();
        const ir = compileToIR(
            "const get=process.getBuiltinModule;get(process.argv[1])",
            "builtin.js",
            emptyHost,
            target,
        );
        for (const path of supported) {
            assert.equal(ir.scripts!.filter((item) => item === path).length, 1);
            assert.ok(host.builtinAliases!(path)!.includes(path));
        }
        assert.ok(
            supported.includes("node:fs"),
            target + " has a native filesystem adapter",
        );
        assert.equal(
            supported.includes("nona:win32"),
            target.startsWith("win32-"),
        );
        assert.equal(
            supported.includes("node:net"),
            target === "win32-x64" || target === "linux-x64",
        );
        assert.equal(
            supported.includes("node:http"),
            target === "win32-x64" || target === "linux-x64",
        );
        assert.equal(
            supported.includes("node:tls"),
            target === "win32-x64" || target === "linux-x64",
        );
        assert.ok(!supported.some((path) => path.startsWith("nona:internal/")));
        for (const path of networkProviders)
            assert.equal(
                ir.scripts!.includes(path),
                supported.includes("node:http"),
            );
        assert.ok(supported.includes("nona:ffi"));
        assert.ok(supported.includes("node:process"));
    });

test("Nona-only providers without a default return their real namespace and linking errors precede evaluation", () => {
    const context = boundary();
    runInContext(
        'var define=function(){},ns=__nonaRegexpVm.createNamespace(["define"],[function(){return define}]),evaluations=0;__nonaRegexpVm.registerModule(0,"nona:ffi",function(){evaluations++},[],ns,[],[],undefined,["nona:ffi"]);',
        context,
    );
    assert.equal(
        runInContext(
            '__nonaRegexpVm.getBuiltinModule("nona:ffi")===ns&&__nonaRegexpVm.getBuiltinModule("nona:ffi").define===define&&evaluations===1',
            context,
        ),
        true,
    );
    runInContext(
        '__nonaRegexpVm.registerModule(1,"bad:dependency",function(){evaluations++},[],{},[],[],"missing export");__nonaRegexpVm.registerModule(2,"bad:root",function(){evaluations++},[1],{},[],[],undefined,["bad:root"]);',
        context,
    );
    assert.equal(
        runInContext(
            'var error;try{__nonaRegexpVm.getBuiltinModule("bad:root")}catch(e){error=e}error instanceof SyntaxError&&error.message==="missing export"&&evaluations===1',
            context,
        ),
        true,
    );
});

test("literal actual-default native fixture matches the Node26 module oracle", () => {
    const probe = processBuiltinProbeCases("win32-x64").find(
        (probe) => probe.name === "process-builtin-literal",
    )!;
    const source = probe.source
        .replace(/nona:process/g, "node:process")
        .replace(/nona:fs/g, "node:fs");
    const result = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", source],
        { encoding: "utf8", windowsHide: true },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, probe.expected);
});

for (const target of supportedNativeTargets)
    test(
        "actual public builtin GC-stress probe images link for " + target,
        () => {
            const { result: ir, usage } = collectSourceUsage(() =>
                compileToIR(foldedLookup, "folded.js", emptyHost, target),
            );
            assert.equal(usage.preludes.process, true);
            const program = withNativeTarget(target, () =>
                generate(ir, { gcStress: true, link: usage }),
            );
            assert.ok(
                program.fragments.some(
                    (fragment) => fragment.name === "process.finalization.code",
                ),
                target + " requires actual process native helpers",
            );
            assert.ok(
                program.fragments.some((fragment) =>
                    /^hostffi\.\d+\.code$/.test(fragment.name),
                ),
                target + " requires private process host adapters",
            );
            const unlinked = collectSourceUsage(() =>
                compileToIR("console.log(1)", undefined, emptyHost, target),
            );
            const bare = withNativeTarget(target, () =>
                generate(unlinked.result, {
                    gcStress: true,
                    link: unlinked.usage,
                }),
            );
            assert.ok(
                !bare.fragments.some(
                    (fragment) => fragment.name === "process.finalization.code",
                ),
                target + " must retain independent cached runtime selection",
            );
            const probes = processBuiltinProbes(target);
            assert.equal(probes.length, 7);
            for (const probe of probes) {
                assert.ok(probe.image.length > 1024);
                assert.ok(probe.expected.endsWith("\n"));
            }
            const image = probes[0]!.image;
            if (target.startsWith("win32-"))
                assert.deepEqual(
                    Array.from(image.subarray(0, 2)),
                    [0x4d, 0x5a],
                );
            else if (target.startsWith("darwin-"))
                assert.equal(
                    new DataView(image.buffer, image.byteOffset, 4).getUint32(
                        0,
                        true,
                    ),
                    0xfeedfacf,
                );
            else
                assert.deepEqual(
                    Array.from(image.subarray(0, 4)),
                    [0x7f, 0x45, 0x4c, 0x46],
                );
        },
    );

test("escaped-object native fixture matches the Node26 oracle", () => {
    const probe = processBuiltinProbeCases("linux-x64").find(
        (item) => item.name === "process-builtin-escaped",
    )!;
    const result = spawnSync(process.execPath, ["-e", probe.source], {
        encoding: "utf8",
        windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, probe.expected);
});

test("folded process stdio access selects streams while metadata stays trimmed", () => {
    for (const source of [
        'process["std"+"out"].write("x")',
        'const p=process;p["std"+"in"].resume()',
        'const {["std"+"out"]: out} = process; out.write("x")',
        'const {["pro"+"cess"]: {["std"+"out"]: out}} = globalThis; out.write("x")',
        'Reflect.get(process,"std"+"err").write("x")',
        'process?.["open"+"Stdin"]()',
    ]) {
        const { usage } = collectSourceUsage(() =>
            compileToIR(source, "folded-stdio.js", emptyHost, "linux-x64"),
        );
        assert.equal(usage.preludes.stream, true, source);
    }
    const { usage } = collectSourceUsage(() =>
        compileToIR(
            'console.log(globalThis["pro"+"cess"].pid)',
            "metadata.js",
            emptyHost,
            "linux-x64",
        ),
    );
    assert.equal(usage.preludes.process, true);
    assert.equal(usage.preludes.stream, false);
});

test("builtin getter checks retain the process prelude and only request literal providers", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(emptyHost, target);
        for (const [source, expected] of [
            ["typeof process.getBuiltinModule === 'function'", []],
            [
                "typeof (globalThis.process ?? {}).getBuiltinModule === 'function'",
                [],
            ],
            ["if ((flag ? process : {})?.getBuiltinModule) check()", []],
            [
                "if (typeof (globalThis.process ?? {}).getBuiltinModule === 'function') process.getBuiltinModule('path')",
                ["node:path"],
            ],
            [
                "const get = ((flag && process) || {})?.getBuiltinModule; if (get) get('path')",
                ["node:path"],
            ],
            ["if (globalThis?.process?.getBuiltinModule) check()", []],
            [
                "const get = process?.getBuiltinModule; console.log(!!get, typeof get)",
                [],
            ],
            ["process.getBuiltinModule ? 1 : 0", []],
            ["Boolean(process.getBuiltinModule)", []],
            ["Boolean?.(process?.getBuiltinModule)", []],
            ["globalThis?.Boolean?.(process.getBuiltinModule)", []],
            ["(globalThis?.Boolean)?.(process.getBuiltinModule)", []],
            [
                "if (Boolean(process.getBuiltinModule)) process.getBuiltinModule('path')",
                ["node:path"],
            ],
            [
                "const get = process?.getBuiltinModule; if (globalThis.Boolean?.(get)) get('path')",
                ["node:path"],
            ],
            [
                "if (typeof process.getBuiltinModule === 'function') process.getBuiltinModule('path')",
                ["node:path"],
            ],
            [
                "const p = globalThis.process ?? {}; p.getBuiltinModule && p.getBuiltinModule('path')",
                ["node:path"],
            ],
            [
                "const get = process?.getBuiltinModule; const load = get; if (load) load?.('node:path')",
                ["node:path"],
            ],
            [
                "const get = process && process.getBuiltinModule; typeof get === 'function' && get('path')",
                ["node:path"],
            ],
            [
                "import {getBuiltinModule as get} from 'node:process'; get && get?.('path')",
                ["node:path"],
            ],
        ] as const) {
            const ast = parse(lex(source), { module: true });
            const { result, usage } = collectSourceUsage(() =>
                builtinModuleRequests(ast, host),
            );
            assert.deepEqual(result, expected, target + " " + source);
            assert.equal(usage.preludes.process, true, source);
        }
    }
});

test("escaped builtin getters and computed calls still request the full target inventory", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(emptyHost, target);
        for (const source of [
            "use(process.getBuiltinModule)",
            "function check(Boolean) { Boolean(globalThis.process) }",
            "function check(globalThis) { globalThis.Boolean?.(process) }",
            "Boolean = use; Boolean(globalThis)",
            "globalThis.Boolean = use; Boolean(globalThis.process)",
            "function check(Boolean) { Boolean(process.getBuiltinModule) }",
            "function check(globalThis) { globalThis.Boolean?.(process.getBuiltinModule) }",
            "function check(Boolean) { Boolean?.(process.getBuiltinModule) }",
            "Boolean = use; Boolean(process.getBuiltinModule)",
            "globalThis.Boolean = use; Boolean(process.getBuiltinModule)",
            "Object.defineProperty(globalThis, 'Boolean', {value: use}); Boolean(process.getBuiltinModule)",
            "if (Boolean(process.getBuiltinModule)) process.getBuiltinModule(name)",
            "use((globalThis.process ?? {}).getBuiltinModule)",
            "(flag ? process : {})?.getBuiltinModule?.(name)",
            "(globalThis.process ?? {})[key]('path')",
            "use((flag && process) || {})",
            "import * as p from 'node:process'; use((flag ? p : {}).default)",
            "use(process?.getBuiltinModule || fallback)",
            "const get = process?.getBuiltinModule; if (get) use(get)",
            "const get = process.getBuiltinModule; use(flag && get)",
            "const get = process?.getBuiltinModule; get instanceof { [Symbol.hasInstance](fn) { return !!fn(name); } }",
            "function load() { return process.getBuiltinModule; }",
            "export const get = process?.getBuiltinModule",
            "if (typeof process.getBuiltinModule === 'function') process.getBuiltinModule(name)",
            "const get = process?.getBuiltinModule; get?.(name)",
            "const get = process.getBuiltinModule; get.call(null, 'path')",
        ])
            assert.deepEqual(
                builtinModuleRequests(
                    parse(lex(source), { module: true }),
                    host,
                ),
                [...host.builtinCandidates!(), ...networkProviders],
                target + " " + source,
            );
    }
});

test("immutable local builtin getters with literal calls omit unrelated inventory", () => {
    for (const source of [
        'const lookup=process.getBuiltinModule;lookup("process")',
        'const lookup=process.getBuiltinModule;const get=lookup;get("process")',
    ]) {
        const ir = compileToIR(
            source,
            "literal-alias.js",
            emptyHost,
            "linux-x64",
        );
        assert.ok(ir.scripts!.includes("node:process"));
        assert.ok(!ir.scripts!.includes("node:fs"), source);
    }
});
