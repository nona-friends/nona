import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { EventEmitter, addAbortListener, getEventListeners } from "node:events";
import { StringDecoder } from "node:string_decoder";
import { encodingPreludeSource } from "../src/runtime/encoding-source.js";
import { bufferPreludeSource } from "../src/runtime/buffer-source.js";
import { streamPreludeForTarget } from "../src/runtime/stream-source.js";
import {
    modulesFetch,
    modulesNetworkStream,
} from "../src/lib/sources.generated.js";
import { builtinModuleRequests } from "../src/frontend/modules.js";
import { withBuiltinModules } from "../src/frontend/builtin-modules.js";
import { parse } from "../src/frontend/parser.js";
import { lex } from "../src/frontend/lexer.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
test("fetch discovery distinguishes globals from bindings and covers computed/optional/reflected reads", () => {
    const host = withBuiltinModules(
        { resolve: () => undefined, read: () => undefined },
        "win32-x64",
    );
    for (const [source, expected] of [
        ["typeof fetch", true],
        ["typeof globalThis.fetch", true],
        ["const key='fetch'; typeof globalThis[key]", true],
        [
            "const key='fetch'; function unrelated(key) {} console.log(typeof globalThis[key]);",
            true,
        ],
        [
            "const key='fetch'; { const key='other'; typeof globalThis[key]; } typeof globalThis[key];",
            true,
        ],
        [
            "const key='other'; { const key='fetch'; typeof globalThis[key]; }",
            true,
        ],
        [
            "const key='fet'; function unrelated(key) {} const name=key+'ch'; typeof globalThis[name];",
            true,
        ],
        [
            "const key='fetch'; { const key='other'; typeof globalThis[key]; }",
            false,
        ],
        [
            "const key='fetch'; function f() { const key='other'; return typeof globalThis[key]; }",
            false,
        ],
        [
            "const key='fetch'; function f(value=globalThis[key]) { var key; }",
            true,
        ],
        ["globalThis?.['fet' + 'ch']", true],
        ["Reflect.get(globalThis, 'fetch')", true],
        ["function f(fetch) { return fetch(); }", false],
        ["try {} catch (fetch) { fetch(); }", false],
        ["{ let fetch; fetch(); }", false],
        ["function f() { let fetch; } typeof fetch", true],
        ["function f(x=fetch) { var fetch; return x; }", true],
        ["const object = {fetch: 1}; object.fetch", false],
        ["const object = {fetch};", true],
        ["var fetch; typeof fetch;", true],
        ["var fetch = fetch; typeof fetch;", true],
        ["typeof fetch; var fetch = () => 7;", true],
        ["if (false) { var fetch = () => 7; } fetch();", true],
        ["const object = {}; object[fetch];", true],
        ["switch(1) { case 1: let fetch = () => 7; fetch(); }", false],
        ["switch(fetch) { case 1: let fetch; }", true],
    ] as const) {
        assert.equal(
            builtinModuleRequests(parse(lex(source)), host).includes(
                "nona:internal/fetch",
            ),
            expected,
            source,
        );
    }
    assert.ok(
        !builtinModuleRequests(
            parse(lex("var fetch; typeof fetch;"), { module: true }),
            host,
        ).includes("nona:internal/fetch"),
    );
    const scoped =
        "globalThis.key='crypto'; function unused(){const key='fetch';} console.log(globalThis[key]);";
    assert.ok(
        builtinModuleRequests(parse(lex(scoped)), host).includes("node:crypto"),
    );
    const switchScope =
        "globalThis.key='crypto'; switch(globalThis[key]) {case 'none': const key='fetch';}";
    assert.ok(
        builtinModuleRequests(parse(lex(switchScope)), host).includes(
            "node:crypto",
        ),
    );
});

test("WebSocket and fetch discovery follows each binding and property independently", () => {
    const ws = "nona:internal/websocket",
        fetch = "nona:internal/fetch";
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(
            { resolve: () => undefined, read: () => undefined },
            target,
        );
        const open =
            "function open(url) { const k = clientKey; return new globalThis[k](url); }";
        for (const [source, expected] of [
            ["new WebSocket(url)", [ws]],
            ["typeof globalThis.WebSocket", [ws]],
            ["typeof this.WebSocket", [ws]],
            ["if (this && this.Math) console.log(1)", []],
            ["const read = () => this.WebSocket; read()", [ws]],
            ["function read() { return () => this.WebSocket; }", []],
            ["class C { field = this.WebSocket; }", []],
            ["typeof globalThis.globalThis.WebSocket", [ws]],
            ["var g = globalThis; new g.WebSocket(url)", [ws]],
            ["var g = globalThis; new globalThis.g.WebSocket(url)", [ws]],
            ["var g = this; const k = 'g'; this?.[k]?.WebSocket", [ws]],
            ["var g = globalThis; Reflect.get(globalThis, 'g').fetch", [fetch]],
            [
                "var g = globalThis; const {g: root} = this; new root.WebSocket(url)",
                [ws],
            ],
            [
                "var g; g = globalThis; function f(g) { return globalThis.g.WebSocket; }",
                [ws],
            ],
            [
                "var g = this; var d = Object.getOwnPropertyDescriptor(this, 'g'); globalThis.d.value.WebSocket",
                [ws],
            ],
            ["var g = globalThis; typeof globalThis.g.Math", []],
            [
                "var p = process; const d = Object.getOwnPropertyDescriptor(this, 'p'); typeof d.value",
                [],
            ],
            ["const g = globalThis; typeof globalThis.g.WebSocket", []],
            ["function f() { var g = globalThis; } this.g.WebSocket", []],
            ["var g = globalThis; function f(g) { return g.fetch; }", []],
            [
                "const key = 'global' + 'This'; const g = this[key].globalThis; typeof g.WebSocket",
                [ws],
            ],
            ["globalThis?.globalThis?.WebSocket", [ws]],
            ["globalThis?.other.globalThis.WebSocket", []],
            [
                "function f(globalThis) { return globalThis.globalThis.WebSocket; }",
                [],
            ],
            ["const g = globalThis; g?.['Web' + 'Socket']", [ws]],
            ["let g; g ??= globalThis; new g.WebSocket(url)", [ws]],
            ["let g; g ||= globalThis; new g.WebSocket(url)", [ws]],
            ["let g; new (g ??= globalThis).WebSocket(url)", [ws]],
            ["let g = true; g &&= globalThis; typeof g.fetch", [fetch]],
            ["let g; g ??= globalThis; function f(g) { return g.fetch; }", []],
            ["let k = 'WebSocket'; new globalThis[k](url)", [ws]],
            ["let k = 'WebSocket'; typeof globalThis[k]", [ws]],
            ["let k = 'WebSocket'; typeof globalThis?.[k]", [ws]],
            ["let k = 'WebSocket'; new (globalThis?.[k])(url)", [ws]],
            ["let k = 'Math'; typeof globalThis?.[k]", []],
            ["let k = 'Math'; typeof globalThis?.globalThis?.[k]", []],
            ["let k = 'WebSocket'; k in globalThis", [ws]],
            ["let k; k = 'Web' + 'Socket'; typeof globalThis[k]", [ws]],
            ["let k = 'fetch'; k in globalThis", [fetch]],
            [
                "let k = 'fetch'; if (flag) k = 'WebSocket'; typeof globalThis[k]",
                [fetch, ws],
            ],
            ["let k = 'Math'; typeof globalThis[k]; k in globalThis", []],
            [
                "function check(k) { return k in globalThis; } check('WebSocket')",
                [ws],
            ],
            ["let k = 'Math'; obj.WebSocket; typeof globalThis[k]", []],
            [`${open} const clientKey = 'WebSocket'; open(url)`, [ws]],
            [`const clientKey = 'WebSocket'; ${open} open(url)`, [ws]],
            [
                "function f() { const k = prefix + 'ch'; return typeof globalThis[k]; } const prefix = 'fet'; f()",
                [fetch],
            ],
            [
                "const key = 'Web'; const k = key + 'Socket'; typeof globalThis[k]",
                [ws],
            ],
            [
                "const k = 'fetch'; { const k = 'WebSocket'; Reflect.get(globalThis, k); }",
                [ws],
            ],
            [
                "const k = 'WebSocket'; function f(x=globalThis[k]) { var k; }",
                [ws],
            ],
            [
                "const k = 'WebSocket'; { const k = 'fetch'; typeof globalThis[k]; }",
                [fetch],
            ],
            ["Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')", [ws]],
            ["'Web' + 'Socket' in globalThis", [ws]],
            ["Object.hasOwn(globalThis, 'WebSocket')", [ws]],
            ["Reflect.has(globalThis, 'WebSocket')", [ws]],
            ["Reflect.set(globalThis, 'WebSocket', replacement)", [ws]],
            ["globalThis.hasOwnProperty('WebSocket')", [ws]],
            ["const g = globalThis; g.hasOwnProperty('WebSocket')", [ws]],
            ["const g = globalThis; g.propertyIsEnumerable('fetch')", [fetch]],
            ["const g = globalThis; g?.hasOwnProperty('Web' + 'Socket')", [ws]],
            [
                "Object.prototype.hasOwnProperty.call(globalThis, 'fetch')",
                [fetch],
            ],
            ["Object.hasOwn(globalThis, 'Math')", []],
            ["Reflect.has(globalThis, 'Math')", []],
            ["Object.hasOwn(globalThis, 'crypto')", ["node:crypto"]],
            ["const g = globalThis; Reflect.set(g, 'other', value)", []],
            ["globalThis.hasOwnProperty('Math')", []],
            [
                "function f(globalThis) { return globalThis.hasOwnProperty('WebSocket'); }",
                [],
            ],
            ["const {WebSocket: Client} = globalThis; new Client(url)", [ws]],
            ["const {WebSocket, URL} = globalThis;", [ws]],
            ["const {fetch, URL} = globalThis;", [fetch]],
            ["const obj = {WebSocket}; obj[WebSocket]", [ws]],
            ["function f(x=WebSocket) { var WebSocket; return x; }", [ws]],
            ["switch(WebSocket) { case 1: let WebSocket; }", [ws]],
            ["var WebSocket = WebSocket; typeof WebSocket", [ws]],
            ["typeof WebSocket; if (false) { var WebSocket = 1; }", [ws]],
            ["WebSocket = replacement", [ws]],
            ["function f(fetch) { return [fetch, WebSocket]; }", [ws]],
            ["function f(WebSocket) { return [fetch, WebSocket]; }", [fetch]],
            ["let WebSocket; typeof globalThis.WebSocket", [ws]],
            [
                "function f() { let WebSocket; } typeof WebSocket; typeof fetch",
                [fetch, ws],
            ],
            ["const obj = {WebSocket: 1}; obj.WebSocket", []],
            ["WebSocket: { break WebSocket; }", []],
            ["const {WebSocket} = obj; typeof WebSocket", []],
            [
                "function f({WebSocket}, fetch) { return [WebSocket, fetch]; }",
                [],
            ],
            ["function f(globalThis) { return globalThis.WebSocket; }", []],
            ["const g = globalThis; function f(g) { return g.WebSocket; }", []],
            ["try {} catch (WebSocket) { WebSocket(); }", []],
            ["{ class WebSocket {} new WebSocket(); }", []],
            ["const C = class WebSocket { f() { return WebSocket; } }", []],
            ["const f = function WebSocket() { return WebSocket; }", []],
            ["for (let WebSocket of list) { WebSocket(); }", []],
            ["switch(0) { case 0: let WebSocket; case 1: WebSocket(); }", []],
        ] as const) {
            assert.deepEqual(
                builtinModuleRequests(parse(lex(source)), host),
                expected,
                source,
            );
        }
        for (const source of [
            "typeof this.WebSocket",
            "const read = () => this?.WebSocket;",
            "var WebSocket; typeof WebSocket",
            "var g = globalThis; typeof globalThis.g.WebSocket",
            "import {Client as WebSocket} from './client.mjs'; new WebSocket(url)",
            "export function WebSocket() {} WebSocket()",
            "export const {Math} = globalThis;",
        ])
            assert.deepEqual(
                builtinModuleRequests(
                    parse(lex(source), { module: true }),
                    host,
                ),
                [],
                source,
            );
        for (const [source, expected] of [
            [
                "const prefix = 'Web'; new globalThis[`${prefix}Socket`](url)",
                [ws],
            ],
            [
                "const suffix = 'ocke'; const name = `W${'e' + 'b'}S${suffix}t`; typeof globalThis[name]",
                [ws],
            ],
            ["const {env} = process; console.log(env.PATH)", []],
            ["const {process: {pid}} = globalThis; console.log(pid)", []],
            ["const {process: p} = globalThis; console.log(p.pid)", []],
            ["const {process} = globalThis; process.env[name]", []],
            ["let p; ({process: p} = globalThis); p.pid", []],
            [
                "const k = 'pro' + 'cess'; const {globalThis: {[k]: {env: {PATH}}}} = globalThis",
                [],
            ],
            [
                "function read({process: p} = globalThis) { return p.getBuiltinModule('path'); }",
                ["node:path"],
            ],
            [
                "const {globalThis: {WebSocket: Client}, process: {pid}} = globalThis",
                [ws],
            ],
            ["const p = process; const {pid, env: {PATH}} = p", []],
            ["globalThis?.Math[key]", []],
            ["const p = process; p?.env[key]", []],
            ["Reflect.get(process, 'env').PATH", []],
            ["let env; ({env} = process)", []],
            ["const env = process && process.env; console.log(env.PATH)", []],
            ["console.log(globalThis && globalThis.Math)", []],
            ["use(flag && globalThis && globalThis.WebSocket)", [ws]],
            ["if ((globalThis && globalThis.Math) || process) run()", []],
            ["const empty = !(flag ?? (process && process.env))", []],
            ["if (globalThis && globalThis.WebSocket) run()", [ws]],
            [
                "const g = Reflect.get(globalThis, 'globalThis'); new g.WebSocket(url)",
                [ws],
            ],
            [
                "const g = Object.defineProperty(globalThis, 'app', {value: 1}); typeof g.WebSocket",
                [ws],
            ],
            [
                "globalThis.Object.defineProperty(globalThis, 'app', {value: 1}).WebSocket",
                [ws],
            ],
            [
                "Object?.defineProperty(globalThis, 'app', {value: 1}).fetch",
                [fetch],
            ],
            [
                "const g = Object.defineProperty(globalThis, 'app', {value: 1}); typeof g.Math",
                [],
            ],
            [
                "const ok = Reflect.defineProperty(globalThis, 'app', {value: 1}); typeof ok.WebSocket",
                [],
            ],
            [
                "const g = Object.getOwnPropertyDescriptor(globalThis, 'globalThis').value; new g.WebSocket(url)",
                [ws],
            ],
            [
                "const d = Reflect.getOwnPropertyDescriptor(globalThis, 'globalThis'); typeof d.value.fetch",
                [fetch],
            ],
            [
                "const k = 'global' + 'This'; const g = Reflect.get(globalThis, k); typeof g.Math",
                [],
            ],
            [
                "const g = Reflect.get(globalThis, 'globalThis'); const d = Object.getOwnPropertyDescriptor(g, 'process'); typeof d.get",
                [],
            ],
            [
                "function f(globalThis) { return Reflect.get(globalThis, 'globalThis').WebSocket; }",
                [],
            ],
            [
                "function connect({WebSocket: Client} = globalThis) { return new Client(url); }",
                [ws],
            ],
            [
                "const connect = (g = globalThis, {WebSocket: Client} = g) => new Client(url);",
                [ws],
            ],
            [
                "function connect(g = globalThis) { var g; return new g.WebSocket(url); } connect();",
                [ws],
            ],
            [
                "function f({g = globalThis}) { var g; return g.fetch; }",
                [fetch],
            ],
            ["function f(g, x = g.WebSocket) { var g = globalThis; }", []],
            [
                "const root = globalThis; const f = function(g = root) { return g.fetch; };",
                [fetch],
            ],
            [
                "function f({g = globalThis}, [{WebSocket: C} = g]) { return C; }",
                [ws],
            ],
            [
                "const key = 'WebSocket'; function f({[key]: C} = globalThis) { var key; return C; }",
                [ws],
            ],
            ["function f({Math} = globalThis) { return Math; }", []],
            ["function f(globalThis, {WebSocket} = globalThis) {}", []],
            ["function f(g = globalThis) { return g.Math; }", []],
            [
                "try { throw {} } catch ({g = globalThis}) { console.log(typeof g.WebSocket) }",
                [ws],
            ],
            [
                "const g = {}; try {} catch ({g = globalThis, h = g}) { h.fetch; } g.WebSocket;",
                [fetch],
            ],
            [
                "const g = {}; try { g.fetch; } catch ({g = globalThis}) { const globalThis = {}; g.WebSocket; } finally { g.fetch; }",
                [ws],
            ],
        ] as const)
            for (const module of [false, true])
                assert.deepEqual(
                    builtinModuleRequests(parse(lex(source), { module }), host),
                    expected,
                    source,
                );
        for (const source of [
            "globalThis[key]()",
            "globalThis?.globalThis.process[key]('fs')",
            "process?.getBuiltinModule('process')[key]('fs')",
            "use(flag ? globalThis : {})",
            "use(flag && globalThis)",
            "use(process || fallback)",
            "use(globalThis ?? fallback)",
            "use((globalThis ?? {}).process)",
            "use((flag ? globalThis : {})?.globalThis)",
            "(globalThis || {})[key]()",
            "(flag && globalThis).process[key](name)",
            "(globalThis ?? {}).Reflect.has = custom; Reflect.has(globalThis, 'env')",
            "const g = fallback || globalThis; g[key]()",
            "const {getBuiltinModule: get} = process; get(key)",
            "const {[key]: method} = process; method(name)",
            "const {env, ...rest} = process; rest[key]()",
            "const {process: {env, ...rest}} = globalThis; rest[key]()",
            "const {process: {[key]: method}} = globalThis; method(name)",
            "const {process: p} = globalThis; use(p)",
            "let p; ({process: p} = globalThis); p[key](name)",
            "var p = process; globalThis.p[key](name)",
            "var {process: p} = globalThis; Object.getOwnPropertyDescriptor(this, 'p').value[key](name)",
            "var g = globalThis; use(globalThis.g)",
            "let env; use(({env} = process))",
            "Reflect.get(process, key)(name)",
            "Reflect.get(process, 'getBuiltinModule')(name)",
            "function f(Reflect) { return Reflect.get(process, 'env'); }",
            "use(Reflect.get(globalThis, 'globalThis'))",
            "use(Object.defineProperty(globalThis, 'app', {value: 1}))",
            "use(Object.getOwnPropertyDescriptor(globalThis, 'globalThis'))",
            "const p = process; function local(p) { return p(1); } p[key]()",
            "function run(p = process) { var p; return p[key](); }",
            "const p = require('node:process'); const q = p; q.getBuiltinModule(key)",
            "Reflect.get(globalThis, key)",
            "Reflect.has(globalThis, key)",
            "Reflect.has(globalThis, `Web${suffix}`)",
            "function Reflect() {} Reflect.has = g => g.WebSocket; globalThis.Reflect.has(globalThis, 'pid')",
            "globalThis.hasOwnProperty(key)",
            "function f(Object) { return Object.hasOwn(globalThis, 'Math'); }",
            "const obj = {hasOwnProperty() { return this.WebSocket; }}; obj.hasOwnProperty.call(globalThis, 'Math')",
            "const a = b, b = a; Object.hasOwn(globalThis, a)",
            "Object.getOwnPropertyDescriptor(globalThis, key)",
            "const {[key]: value} = globalThis;",
            "function f({[key]: value} = globalThis) {}",
            "function f({...rest} = globalThis) {}",
        ]) {
            const requests = builtinModuleRequests(parse(lex(source)), host);
            for (const path of [fetch, ws, "node:process"])
                assert.ok(requests.includes(path), source);
        }
        for (const [expression, escapes] of [
            ["alias.default?.env[key]", false],
            ["use(alias?.['de' + 'fault'])", true],
            ["alias?.default[key]('path')", true],
        ] as const) {
            const source = `import * as ns from 'node:process'; const alias = ns; ${expression};`;
            const requests = builtinModuleRequests(
                parse(lex(source), { module: true }),
                host,
            );
            assert.equal(requests.includes("node:path"), escapes, source);
            assert.equal(requests.includes(ws), escapes, source);
        }
        const userNamespace =
            "import * as __nona_cjs_d0 from 'node:process'; use(__nona_cjs_d0)";
        assert.ok(
            builtinModuleRequests(
                parse(lex(userNamespace), { module: true }),
                host,
            ).includes(ws),
        );
    }
});

test("process property-existence checks select neither inventory nor network globals", () => {
    const fetch = "nona:internal/fetch",
        ws = "nona:internal/websocket";
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(
            { resolve: () => undefined, read: () => undefined },
            target,
        );
        for (const [source, expected] of [
            ["Object.hasOwn(process, 'env')", []],
            ["Reflect.has(globalThis.process, 'pid')", []],
            ["Object.hasOwn(globalThis.process ?? {}, 'pid')", []],
            ["const p = globalThis.process ?? {}; Object.hasOwn(p, 'pid')", []],
            [
                "const p = typeof process !== 'undefined' ? process : {}; Reflect.has(p, key)",
                [],
            ],
            [
                "const p = (flag && (fallback ?? globalThis?.process)) || {}; const q = other ? {} : p; 'WebSocket' in q",
                [],
            ],
            [
                "let p; p = flag ? process || {} : {}; Object.hasOwn?.(p, 'fetch'); function f(p) { use(p); }",
                [],
            ],
            [
                "function f(process, globalThis) { const p = process ?? globalThis.process; use(p); }",
                [],
            ],
            [
                "const p = flag ? process : globalThis; Reflect.has(p, 'WebSocket')",
                [ws],
            ],
            [
                "const p = (flag && globalThis) || process; 'fetch' in p",
                [fetch],
            ],
            [
                "const p = flag ? globalThis.process : {}; p.getBuiltinModule('path')",
                ["node:path"],
            ],
            ["'env' in (globalThis.process ?? {})", []],
            [
                "Object.hasOwn(typeof process !== 'undefined' ? process : {}, 'env')",
                [],
            ],
            ["const p = process; key in (flag ? {} : p || {})", []],
            ["'WebSocket' in (flag ? process : {})", []],
            ["'WebSocket' in (globalThis ?? {})", [ws]],
            ["console.log((globalThis ?? {}).Math.PI)", []],
            ["console.log((flag ? globalThis : {}).Math)", []],
            ["console.log((flag && globalThis)?.Math)", []],
            ["console.log((globalThis || {}).process.pid)", []],
            ["(globalThis ?? {}).WebSocket", [ws]],
            ["(flag ? globalThis : {})?.globalThis.fetch", [fetch]],
            ["(fallback || globalThis).hasOwnProperty('WebSocket')", [ws]],
            [
                "(flag && globalThis)?.process?.getBuiltinModule('path')",
                ["node:path"],
            ],
            ["'fetch' in (flag ? process : globalThis)", [fetch]],
            ["let k = 'WebSocket'; k in (flag ? globalThis : {})", [ws]],
            ["Reflect.has(flag ? globalThis : process, 'WebSocket')", [ws]],
            ["Reflect?.has(process || {}, key)", []],
            ["const p = process; Object.hasOwn?.(fallback ?? p, 'fetch')", []],
            [
                "Object.prototype.hasOwnProperty.call((flag && process) || {}, 'pid')",
                [],
            ],
            ["Reflect.has(globalThis ?? {}, 'WebSocket')", [ws]],
            ["globalThis.Object.hasOwn(process, 'pid')", []],
            ["globalThis.Reflect.has(process, 'pid')", []],
            ["globalThis?.['Reflect'].has?.(process, key)", []],
            [
                "globalThis.Object.prototype.hasOwnProperty.call(process, 'pid')",
                [],
            ],
            [
                "const d = globalThis.Object.getOwnPropertyDescriptor(globalThis, 'process'); typeof d.get",
                [],
            ],
            [
                "const d = Object.getOwnPropertyDescriptor(globalThis, 'process'); typeof d?.get",
                [],
            ],
            [
                "function check(Object) { return globalThis.Object.hasOwn(process, 'env'); }",
                [],
            ],
            ["globalThis.Object.hasOwn(globalThis, 'WebSocket')", [ws]],
            ["globalThis.Reflect.get(globalThis, 'fetch')", [fetch]],
            [
                "Reflect.set({}, 'keys', replacement, Object); globalThis.Object.hasOwn(process, 'pid')",
                [],
            ],
            ["Object.hasOwn?.(process, 'env')", []],
            ["Reflect?.has(process, 'pid')", []],
            ["const p = process; Reflect?.['has']?.(p, name)", []],
            ["Object.prototype?.hasOwnProperty.call(process, 'pid')", []],
            ["Reflect.get?.(process, 'env').PATH", []],
            ["Reflect?.get(globalThis, 'WebSocket')", [ws]],
            ["Object.hasOwn?.(globalThis, 'fetch')", [fetch]],
            [
                "function local(Reflect) { Reflect.has = custom; } Reflect.has(process, 'pid')",
                [],
            ],
            ["Object.keys = custom; Object.hasOwn(process, 'env')", []],
            [
                "const r = Object.assign(Reflect, {}); r.get = custom; Reflect.has(process, 'pid')",
                [],
            ],
            [
                "const r = Reflect.defineProperty(Reflect, 'extra', {value: 1}); if (typeof r === 'object') r.has = custom; Reflect.has(process, 'pid')",
                [],
            ],
            [
                "Object.prototype.propertyIsEnumerable = custom; globalThis.hasOwnProperty('Math')",
                [],
            ],
            [
                "globalThis.hasOwnProperty.call = custom; globalThis.hasOwnProperty('Math')",
                [],
            ],
            [
                "const check = Object.prototype.hasOwnProperty; check.call = custom; globalThis.hasOwnProperty('Math'); Object.prototype.propertyIsEnumerable.call(process, 'pid')",
                [],
            ],
            [
                "const check = Object.prototype.hasOwnProperty; function f(check) { check.call = custom; } Object.prototype.hasOwnProperty.call(process, 'pid')",
                [],
            ],
            [
                "Object.assign(Reflect, {get: custom}); Reflect.has(process, 'pid')",
                [],
            ],
            ["cache.set(Reflect, value); Reflect.has(process, 'pid')", []],
            ["Object.prototype.hasOwnProperty.call(process, 'platform')", []],
            [
                "const p = globalThis.process; Object.prototype.propertyIsEnumerable.call(p, name)",
                [],
            ],
            [
                "const {process: p} = globalThis; Reflect.has(p, name); Object.hasOwn(p, 'getBuiltinModule')",
                [],
            ],
            [
                "Object.hasOwn(process, 'fetch'); Reflect.has(process, 'WebSocket'); Object.prototype.hasOwnProperty.call(process, 'crypto')",
                [],
            ],
            ["Object.hasOwn(process, 'fetch'); typeof WebSocket", [ws]],
            ["Reflect.has(process, 'WebSocket'); typeof fetch", [fetch]],
        ] as const)
            for (const module of [false, true])
                assert.deepEqual(
                    builtinModuleRequests(parse(lex(source), { module }), host),
                    expected,
                    source,
                );

        for (const source of [
            "function check(Object) { return Object.hasOwn(process, 'env'); }",
            "function check(Reflect) { return Reflect.has(globalThis.process, 'pid'); }",
            "function check(Object) { return Object.prototype.hasOwnProperty.call(process, 'env'); }",
            "function check(Reflect) { return Reflect?.has(process, 'pid'); }",
            "function check(Object) { return Object.hasOwn(process ?? {}, 'pid'); }",
            "function check(Object) { return Object.hasOwn(flag ? process : {}, 'pid'); }",
            "Reflect.get(flag ? process : {}, 'getBuiltinModule')('path')",
            "use(flag ? process : {})",
            "Reflect.get(process || {}, 'getBuiltinModule')('path')",
            "const d = Object.getOwnPropertyDescriptor(globalThis, 'process'); typeof d?.get()",
            "const d = Object.getOwnPropertyDescriptor(globalThis, 'process'); use(d?.get)",
            "var Object = replacement; Object.hasOwn(process, 'env')",
            "Reflect.get?.(process, 'getBuiltinModule')('path')",
            "Reflect?.get(globalThis, 'process')[key](name)",
            "const obj = {hasOwnProperty() { return this.getBuiltinModule(name); }}; obj.hasOwnProperty.call(process, 'env')",
            "const p = process; Object.hasOwn(p, 'env'); use(p)",
            "const p = globalThis.process ?? {}; Object.hasOwn(p, 'pid'); use(p)",
            "const p = (flag && process) || {}; const q = other ? {} : p; q[key](name)",
            "const p = flag ? process : globalThis; typeof p[key]",
            "const p = flag ? process : use(process); Object.hasOwn(p, 'env')",
            "const p = flag ? {} : process; function read() { return p; }",
            "let p; use(p = process ?? {})",
            "box.p = process || {}",
            "Reflect.set(process, name, value)",
            "Reflect.get(process, name)(moduleName)",
            "process.getBuiltinModule(moduleName)",
        ]) {
            const requests = builtinModuleRequests(parse(lex(source)), host);
            for (const path of ["node:path", fetch, ws])
                assert.ok(requests.includes(path), source);
        }
    }
});

test("replaced reflection methods can read globals or load builtins through process", () => {
    for (const target of ["win32-x64", "linux-x64"] as const) {
        const host = withBuiltinModules(
            { resolve: () => undefined, read: () => undefined },
            target,
        );
        for (const source of [
            "Reflect.has = p => !!p.getBuiltinModule('path'); Reflect.has(process, 'pid')",
            "Object = {hasOwn: p => p.getBuiltinModule('path')}; Object.hasOwn(process, 'env')",
            "globalThis.Reflect = replacement; Reflect?.has(process, 'pid')",
            "const k = 'has' + 'Own'; Object[k] = replacement; Object.hasOwn?.(process, 'env')",
            "Reflect[key] = replacement; Reflect.get(process, 'env')",
            "let r = Reflect; r.has = replacement; Reflect.has(process, 'pid')",
            "const r = Object.defineProperty(Reflect, 'extra', {value: 1}); r.has = p => p.getBuiltinModule('path'); console.log(Reflect.has(process, 'pid').sep)",
            "const r = Object.assign(Reflect, {}); r.has = replacement; Reflect.has(process ?? {}, 'pid')",
            "const o = Object.assign(Object, {}); o.hasOwn = replacement; Object.hasOwn(process, 'pid')",
            "const o = Object; const r = o.assign(Reflect, {}); r.has = replacement; Reflect.has(process, 'pid')",
            "Object.defineProperties(Object.prototype, {}).hasOwnProperty = replacement; Object.prototype.hasOwnProperty.call(process, 'pid')",
            "({check: Reflect.has} = methods); Reflect.has(process, 'pid')",
            "Object.defineProperty(Reflect, 'has', {value: replacement}); Reflect.has(process, 'pid')",
            "Reflect.set(Object, 'hasOwn', replacement); Object.hasOwn(process, 'env')",
            "Reflect.set({}, 'hasOwn', g => g.WebSocket, Object); console.log(typeof Object.hasOwn(globalThis, 'env'))",
            "Reflect.set({}, 'has', p => p.getBuiltinModule('path'), Reflect); Reflect.has(process, 'pid')",
            "const owner = globalThis.Object; Reflect.set({}, 'hasOwn', replacement, owner); globalThis.Object.hasOwn(process, 'pid')",
            "Object.hasOwn = replacement; globalThis.Object.hasOwn(process, 'pid')",
            "globalThis.Reflect = replacement; globalThis.Reflect.has(process, 'pid')",
            "globalThis.globalThis = replacement; globalThis.Object.hasOwn(process, 'pid')",
            "function check(globalThis) { return globalThis.Reflect.has(process, 'pid'); }",
            "Object.assign(Reflect, methods); Reflect.has(process, 'pid')",
            "globalThis.hasOwnProperty = function() { return this.WebSocket }; console.log(typeof globalThis.hasOwnProperty('Math'))",
            "const g = globalThis; g.propertyIsEnumerable = replacement; globalThis?.propertyIsEnumerable('Math')",
            "Object.prototype.hasOwnProperty = function() { return this.WebSocket }; globalThis.hasOwnProperty('Math')",
            "globalThis.__proto__.hasOwnProperty = replacement; globalThis.hasOwnProperty('Math')",
            "globalThis.__proto__ = {hasOwnProperty() { return this.WebSocket; }}; globalThis.hasOwnProperty('Math')",
            "globalThis.hasOwnProperty.call = g => g.WebSocket; globalThis.hasOwnProperty.call(globalThis, 'Math')",
            "Object.defineProperty(globalThis, 'hasOwnProperty', {value: replacement}); globalThis.hasOwnProperty.call(globalThis, 'Math')",
            "const proto = Object.prototype; proto[key] = replacement; globalThis.propertyIsEnumerable('Math')",
            "Object.prototype.hasOwnProperty = replacement; Object.prototype.hasOwnProperty.call(process, 'pid')",
            "const proto = Object.prototype; proto.propertyIsEnumerable = replacement; Object.prototype.propertyIsEnumerable.call(process, 'pid')",
            "Object.prototype.hasOwnProperty.call = replacement; Object.prototype.hasOwnProperty.call(process, 'pid')",
            "const check = Object.prototype.hasOwnProperty; check.call = g => g.WebSocket; console.log(typeof Object.prototype.hasOwnProperty.call(globalThis, 'env'))",
            "const check = Object.prototype.hasOwnProperty; check.call = p => p.getBuiltinModule('path'); console.log(typeof Object.prototype.hasOwnProperty.call(process, 'env').join)",
            "const check = globalThis.propertyIsEnumerable; let alias; alias = check; Reflect.set(alias, 'call', replacement); Object.prototype.propertyIsEnumerable.call(process, 'pid')",
            "const {hasOwnProperty: check} = Object.prototype; Object.defineProperty(check, 'call', {value: replacement}); globalThis.hasOwnProperty.call(globalThis, 'Math')",
            "const check = Reflect.get(Object.prototype, 'hasOwnProperty'); check[key] = replacement; Object.prototype.hasOwnProperty.call(process, 'pid')",
            "const check = flag ? Object.prototype.hasOwnProperty : other; const alias = fallback ?? check; alias.call = replacement; Object.prototype.hasOwnProperty.call(globalThis, 'env')",
            "function check() { return Reflect.has(process, 'pid'); } Reflect.has = replacement; check()",
        ])
            for (const module of [false, true]) {
                const requests = builtinModuleRequests(
                    parse(lex(source), { module }),
                    host,
                );
                for (const path of ["node:path", "nona:internal/websocket"])
                    assert.ok(requests.includes(path), source);
            }
    }
});

const strip = (source: string) =>
    source
        .replace(/^import[\s\S]*?;\r?\n/gm, "")
        .replace(/\bexport default /g, "const defaultExport = ")
        .replace(/\bexport /g, "");

// Run the real provider, compact network stream and Node-to-Web adapter in a
// JS realm. Only socket scheduling is scripted. Expose private queue states in
// this test realm to count retained backing storage as well as logical bytes.
function boundary() {
    const signals = {
        isSignal: (signal: unknown) => signal instanceof AbortSignal,
        protect: (signal: AbortSignal, callback: () => void) => {
            const subscription = addAbortListener(signal, callback);
            return () => subscription[Symbol.dispose]();
        },
    };
    const vm: any = {
        eventEmitterModule: EventEmitter,
        events: signals,
        queues: [],
        enqueueNextTick: (callback: Function, args: unknown[] = []) =>
            process.nextTick(() => Reflect.apply(callback, undefined, args)),
    };
    const context = createContext({
        __nonaRegexpVm: vm,
        setImmediate,
        setTimeout,
        queueMicrotask,
        AbortController,
        AbortSignal,
    });
    const source = streamPreludeForTarget("win32-x64")
        .replace(
            "apply(weakSet, webStates, [web, s]);",
            "apply(weakSet, webStates, [web, s]); vm.queues.push(s);",
        )
        .replace(
            "vm.streamModule=Stream;",
            "vm.nodeState=readableState;vm.streamModule=Stream;",
        );
    runInContext(encodingPreludeSource + bufferPreludeSource + source, context);
    const streams = runInContext(
        "Buffer[Symbol.for('nona.stream.module')]",
        context,
    );
    const bytes = runInContext("Buffer", context);
    const u8 = runInContext("Uint8Array", context);
    const { Readable: NetworkReadable } = new Function(
        "EventEmitter",
        "StringDecoder",
        "Buffer",
        strip(modulesNetworkStream) + ";return {Readable};",
    )(EventEmitter, StringDecoder, bytes);
    const requests: any[] = [];
    let handler: ((request: any) => void) | null = null;
    const transport = {
        request(url: string, options: any) {
            const request: any = new EventEmitter();
            request.url = url;
            request.options = options;
            request.destroyCalls = 0;
            request.destroy = () => {
                if (!request.destroyed) {
                    request.destroyed = true;
                    request.destroyCalls++;
                }
            };
            request.end = (body: unknown) => {
                request.body = body;
                if (handler) queueMicrotask(() => handler!(request));
            };
            requests.push(request);
            return request;
        },
    };
    function Target() {}
    Object.defineProperty(Target, Symbol.for("nona.events.internal"), {
        value: signals,
    });
    const fetch = new Function(
        "http",
        "https",
        "Buffer",
        "Readable",
        "finished",
        "addAbortListener",
        "StringDecoder",
        "EventTarget",
        "Uint8Array",
        "ArrayBuffer",
        "URL",
        "DOMException",
        strip(modulesFetch) + ";return fetch;",
    )(
        transport,
        transport,
        bytes,
        streams.Readable,
        streams.finished,
        addAbortListener,
        StringDecoder,
        Target,
        u8,
        runInContext("ArrayBuffer", context),
        URL,
        DOMException,
    );
    function respond(
        request: any,
        total = 0,
        chunkSize = 4096,
        status = 200,
        headers: Record<string, string> = {},
    ) {
        const incoming: any = new NetworkReadable();
        incoming.statusCode = status;
        incoming.statusMessage = "OK";
        incoming.headers = headers;
        incoming.rawHeaders = Object.entries(headers).flat();
        incoming.sent = 0;
        incoming.complete = false;
        incoming._read = () => {
            if (incoming.scheduled || incoming.destroyed) return;
            incoming.scheduled = true;
            setImmediate(() => {
                incoming.scheduled = false;
                while (!incoming.destroyed && incoming.sent < total) {
                    const count = Math.min(chunkSize, total - incoming.sent);
                    incoming.sent += count;
                    if (!incoming.push(bytes.alloc(count, 120))) return;
                }
                if (!incoming.destroyed && incoming.sent === total) {
                    incoming.complete = true;
                    incoming.push(null);
                }
            });
        };
        request.incoming = incoming;
        request.emit("response", incoming);
        return incoming;
    }
    return {
        fetch,
        requests,
        respond,
        vm,
        bytes,
        u8,
        streams,
        setHandler(fn: (req: any) => void) {
            handler = fn;
        },
    };
}

test("fetch provider rejects unsupported bodies, schemes, headers and framing before transport", async () => {
    const b = boundary();
    for (const init of [
        { method: "GET", body: "x" },
        { method: "TRACE" },
        { method: "bad method" },
        { method: "POST", body: {} },
        { method: "POST", body: new ArrayBuffer(1) },
        { headers: { "bad name": "x" } },
        { headers: { good: "a\r\nb" } },
        { headers: { good: "Я" } },
        { method: "POST", body: "я", headers: { "content-length": "1" } },
        { redirect: "unknown" },
        { signal: {} },
    ])
        await assert.rejects(b.fetch("http://local/", init), {
            name: "TypeError",
        });
    for (const url of ["file:///tmp/a", "http://user:pass@local/"])
        await assert.rejects(b.fetch(url), { name: "TypeError" });
    assert.equal(b.requests.length, 0);
});

test("fetch queue cancellation is prompt and protected before a socket/headers exist", async () => {
    const b = boundary();
    for (let i = 0; i < 12; i++) {
        const controller = new AbortController();
        controller.signal.addEventListener(
            "abort",
            (event) => event.stopImmediatePropagation(),
            { once: true },
        );
        const reason = new Error("queued abort");
        const pending = b.fetch("http://local/", { signal: controller.signal });
        const request = b.requests.at(-1);
        assert.equal(getEventListeners(controller.signal, "abort").length, 2);
        controller.abort(reason);
        await assert.rejects(pending, (error: unknown) => error === reason);
        request.emit("error", new Error("late socket error"));
        assert.equal(request.destroyCalls, 1);
        assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    }
});

test("fetch rejects upgrades, closes the detached socket and releases abort protection", async () => {
    const b = boundary();
    const controller = new AbortController();
    const pending = b.fetch("http://local/upgrade", {
        signal: controller.signal,
    });
    let rejection: unknown;
    void pending.catch((error: unknown) => {
        rejection = error;
    });
    const request = b.requests.at(-1);
    let socketCloses = 0;
    const socket = { destroy: () => socketCloses++ };
    request.emit("upgrade", { statusCode: 101 }, socket, b.bytes.alloc(0));
    await tick();
    assert.ok(rejection instanceof TypeError, "fetch must reject the upgrade");
    assert.equal(socketCloses, 1);
    assert.equal(request.destroyCalls, 1);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    controller.abort();
    request.emit("error", new Error("late upgrade error"));
    assert.equal(socketCloses, 1);
    assert.equal(request.destroyCalls, 1);
    b.setHandler((req) => b.respond(req, 8));
    assert.equal(
        (await (await b.fetch("http://local/metrics")).text()).length,
        8,
    );
});

test("fetch redirects release stalled intermediates, enforce 20 hops and preserve cancellation", async () => {
    const b = boundary();
    b.setHandler((request) => {
        if (b.requests.length <= 20)
            b.respond(request, 524288, 4096, 307, { location: "/next" });
        else b.respond(request, 8);
    });
    const response = await b.fetch("http://local/", {
        method: "POST",
        body: "replay",
    });
    assert.equal((await response.arrayBuffer()).byteLength, 8);
    assert.equal(b.requests.length, 21);
    assert.equal(response.redirected, true);
    for (const request of b.requests.slice(0, 20)) {
        assert.equal(request.destroyCalls, 1);
        assert.equal(request.incoming.sent, 0);
        assert.equal(request.incoming.destroyed, true);
        assert.equal(String(request.body), "replay");
    }
    const loop = boundary();
    loop.setHandler((request) =>
        loop.respond(request, 524288, 4096, 302, { location: "/loop" }),
    );
    await assert.rejects(loop.fetch("http://local/"), { name: "TypeError" });
    assert.equal(loop.requests.length, 21);
    assert.ok(loop.requests.every((request) => request.destroyCalls === 1));
    const aborting = boundary();
    const controller = new AbortController();
    aborting.setHandler((request) => {
        aborting.respond(request, 524288, 4096, 303, { location: "/later" });
        controller.abort();
    });
    await assert.rejects(
        aborting.fetch("http://local/", { signal: controller.signal }),
        { name: "AbortError" },
    );
    await tick();
    assert.equal(aborting.requests.length, 1);
    assert.equal(aborting.requests[0].destroyCalls, 1);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("fetch response headers stay immutable through forEach and byte bodies are replay snapshots", async () => {
    const b = boundary();
    const input = new b.u8([255, 216, 255, 217]);
    const pending = b.fetch("http://local/", { method: "POST", body: input });
    input[0] = 0;
    assert.equal(b.requests[0].body[0], 255);
    b.respond(b.requests[0], 8, 4096, 200, { "X-Value": "value" });
    const response = await pending;
    let seen = 0;
    response.headers.forEach((value: string, key: string, headers: any) => {
        assert.equal(headers, response.headers);
        assert.equal(key, "x-value");
        assert.equal(value, "value");
        assert.throws(() => headers.set(key, "other"), { name: "TypeError" });
        seen++;
    });
    assert.equal(seen, 1);
    const reader = response.body.getReader();
    assert.equal(response.bodyUsed, false);
    await assert.rejects(response.text(), { name: "TypeError" });
    reader.releaseLock();
    assert.equal((await response.text()).length, 8);
    await assert.rejects(response.arrayBuffer(), { name: "TypeError" });
});

test("fetch retains abort protection after HTTP EOF and errors queued web bytes", async () => {
    const b = boundary();
    b.setHandler((request) => b.respond(request, 128));
    const controller = new AbortController();
    const response = await b.fetch("http://local/", {
        signal: controller.signal,
    });
    await tick();
    await tick();
    assert.equal(b.requests[0].incoming.complete, true);
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    const reason = new DOMException("aborted after EOF", "AbortError");
    controller.abort(reason);
    await assert.rejects(response.text(), (error: unknown) => error === reason);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.equal(b.vm.queues[0].length, 0);
    assert.equal(b.vm.queues[0].queue.length, 0);
});

test("fetch after-EOF abort cannot destroy a request whose socket was released", async () => {
    const b = boundary();
    b.setHandler((request) => b.respond(request, 128));
    const controller = new AbortController();
    const response = await b.fetch("http://local/", {
        signal: controller.signal,
    });
    await tick();
    await tick();
    b.requests[0]._released = true;
    controller.abort();
    await assert.rejects(response.text(), { name: "AbortError" });
    assert.equal(b.requests[0].destroyCalls, 0);
});

test("fetch body readers preserve falsy abort reasons before and after acquiring a reader", async () => {
    for (const reason of [null, false, 0, ""]) {
        for (const acquireBeforeAbort of [false, true]) {
            const b = boundary();
            b.setHandler((request) =>
                b.respond(
                    request,
                    request.url.endsWith("/metrics") ? 32 : 524288,
                ),
            );
            const controller = new AbortController();
            const response = await b.fetch("http://local/", {
                signal: controller.signal,
            });
            let reader = acquireBeforeAbort ? response.body.getReader() : null;
            controller.abort(reason);
            if (!reader) reader = response.body.getReader();
            let closed = false;
            const closure = reader.closed.catch((failure: unknown) => {
                assert.equal(failure, reason);
                closed = true;
            });
            await tick();
            assert.equal(closed, true, "reader.closed must reject on abort");
            await closure;
            assert.equal(response.bodyUsed, false);
            await assert.rejects(
                reader.cancel(),
                (failure: unknown) => failure === reason,
            );
            assert.equal(response.bodyUsed, true);
            await assert.rejects(
                reader.read(),
                (failure: unknown) => failure === reason,
            );
            reader.releaseLock();
            await assert.rejects(
                response.body.cancel(),
                (failure: unknown) => failure === reason,
            );
            assert.equal(b.requests[0].destroyCalls, 1);
            assert.equal(
                getEventListeners(controller.signal, "abort").length,
                0,
            );
            assert.equal(
                (await (await b.fetch("http://local/metrics")).text()).length,
                32,
            );
        }
    }
});

function storage(b: ReturnType<typeof boundary>, incoming: any) {
    const web = b.vm.queues.at(-1);
    const node = b.vm.nodeState(web.source);
    const chunks = [
        ...web.queue.map((entry: any) => entry.value),
        ...node.queue,
        ...(incoming._queue || []),
    ];
    const buffers = new Set<any>();
    let retained = 0;
    for (const chunk of chunks) {
        if (!buffers.has(chunk.buffer)) {
            buffers.add(chunk.buffer);
            retained += chunk.buffer.byteLength;
        }
    }
    return {
        web: web.length,
        node: node.length,
        network: incoming.readableLength,
        retained,
    };
}
test("fetch byte queues and retained storage stay bounded with a stalled/slow reader as totals grow", async () => {
    // No RSS threshold: deterministic ownership checks, including backing buffers.
    // C is the largest producer chunk. Each of the three queues has a 16 KiB
    // byte HWM and can overshoot by at most C; the web adapter copies a chunk.
    for (const chunk of [1024, 32768]) {
        const bound = 3 * (16384 + chunk) + chunk;
        const peaks: number[] = [];
        for (const total of [131072, 524288]) {
            const b = boundary();
            b.setHandler((request) => b.respond(request, total, chunk));
            const response = await b.fetch("http://local/");
            await tick();
            await tick();
            await tick();
            const incoming = b.requests[0].incoming;
            assert.ok(
                incoming.sent < total,
                "producer must stop for stalled demand",
            );
            const first = incoming.sent;
            await tick();
            await tick();
            assert.equal(
                incoming.sent,
                first,
                "stalled reader must stop the producer",
            );
            let peak = 0;
            const reader = response.body.getReader();
            let received = 0;
            for (;;) {
                const measure = storage(b, incoming);
                assert.ok(measure.web < 16384 + chunk, JSON.stringify(measure));
                assert.ok(
                    measure.node <= 16384 + chunk,
                    JSON.stringify(measure),
                );
                assert.ok(
                    measure.network <= 16384 + chunk,
                    JSON.stringify(measure),
                );
                assert.ok(measure.retained <= bound, JSON.stringify(measure));
                peak = Math.max(peak, measure.retained);
                const step = await reader.read();
                if (step.done) break;
                received += step.value.byteLength;
                await tick();
            }
            reader.releaseLock();
            await tick();
            assert.equal(received, total);
            assert.equal(storage(b, incoming).retained, 0);
            peaks.push(peak);
        }
        assert.ok(peaks[1]! <= bound);
    }
});

test("fetch cancellation and metrics cycles release listeners, queues and connections once", async () => {
    const b = boundary();
    let sequence = 0;
    b.setHandler((request) => b.respond(request, ++sequence % 2 ? 524288 : 32));
    for (let i = 0; i < 12; i++) {
        const controller = new AbortController();
        const response = await b.fetch("http://local/", {
            signal: controller.signal,
        });
        const req = b.requests.at(-1);
        const reader = response.body.getReader();
        await reader.read();
        if (i % 2) controller.abort();
        else await reader.cancel();
        reader.releaseLock();
        await tick();
        assert.equal(getEventListeners(controller.signal, "abort").length, 0);
        assert.equal(storage(b, req.incoming).retained, 0);
        assert.equal(req.destroyCalls, 1);
        assert.equal(req.incoming.listenerCount("data"), 0);
        const metricsController = new AbortController();
        const metrics = await b.fetch("http://local/", {
            signal: metricsController.signal,
        });
        assert.equal((await metrics.arrayBuffer()).byteLength, 32);
        await tick();
        assert.equal(
            getEventListeners(metricsController.signal, "abort").length,
            0,
        );
    }
});
