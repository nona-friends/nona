import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { compile, compileModuleToIR } from "../src/compiler.js";

const cases: [string, Record<string, string>][] = [
    [
        "live bindings, defaults, namespaces and dynamic import",
        {
            "main.mjs":
                "import def, {counter, inc, Cls as C} from './lib.mjs';\nimport * as ns from './lib.mjs';\nexport {counter as reexported} from './lib.mjs';\nconsole.log(def(), counter); inc(); console.log(counter, ns.counter, Object.keys(ns).join(), Object.prototype.toString.call(ns));\nconsole.log(typeof this, new C().x, import.meta !== null && typeof import.meta);\nimport('./lazy.mjs').then(m => console.log('lazy', m.value, m.default));\nconsole.log('main end');\ntry { counter = 5 } catch (e) { console.log(e instanceof TypeError); }\n",
            "lib.mjs":
                "export let counter = 1;\nexport function inc(){ counter++; }\nexport default function(){ return 'default fn ' + typeof inc; }\nexport class Cls { constructor(){ this.x = 'cls'; } }\nconsole.log('lib evaluated');\n",
            "lazy.mjs":
                "console.log('lazy evaluated');\nexport const value = 42;\nexport default 'lazy default';\n",
        },
    ],
    [
        "cycles, hoisted functions and TDZ",
        {
            "main.mjs":
                "import {a, callB} from './a.mjs';\nconsole.log(a, callB());\n",
            "a.mjs":
                "import {b, hoisted} from './b.mjs';\nexport const a = 'a';\nexport function callB(){ return b + hoisted(); }\nconsole.log('a runs', hoisted());\n",
            "b.mjs":
                "import {a} from './a.mjs';\nexport let b = 'b';\nexport function hoisted(){ return '!'; }\ntry { a; } catch (e) { console.log('tdz', e instanceof ReferenceError); }\n",
        },
    ],
    [
        "star exports, renaming and export * as",
        {
            "main.mjs":
                "import {x, renamed, ns2} from './re.mjs';\nimport * as all from './re.mjs';\nconsole.log(x, renamed, ns2.y, Object.keys(all).join(), 'default' in all);\n",
            "re.mjs":
                "export * from './one.mjs';\nexport {y as renamed} from './two.mjs';\nexport * as ns2 from './two.mjs';\n",
            "one.mjs": "export const x = 1; export default 'd1';\n",
            "two.mjs": "export var y = 2;\n",
        },
    ],
    [
        "namespace object semantics",
        {
            "main.mjs":
                "import * as ns from './m.mjs';\nconst r=[];\nr.push(Object.isExtensible(ns), Object.getPrototypeOf(ns), ns[Symbol.toStringTag], Reflect.set(ns,'v',1), Reflect.deleteProperty(ns,'v'), Reflect.deleteProperty(ns,'nope'));\nconst d=Object.getOwnPropertyDescriptor(ns,'v');r.push(d.writable,d.enumerable,d.configurable,Reflect.ownKeys(ns).map(String).join('|'));\ntry{ns.v=2}catch(e){r.push(e instanceof TypeError)}\nconsole.log(r.join());\n",
            "m.mjs": "export let v = 1; export const b = 2, a = 3;\n",
        },
    ],
    [
        "private constants keep the dead zone, exports and closure references",
        {
            "main.mjs": `
                import { shared, getCaptured } from "./private.mjs";
                console.log(shared[0], getCaptured()[0]);
                Promise.resolve().then(() => console.log(shared[0], getCaptured()[0]));
            `,
            "private.mjs": `
                try { console.log(onlyHere[0]); }
                catch (error) { console.log(error instanceof ReferenceError); }
                const onlyHere = [3];
                console.log(onlyHere[0]);
                const evalOnly = [11];
                console.log(eval("evalOnly[0]"), (0, eval)("typeof evalOnly"));
                export const shared = [5];
                const captured = [7];
                export function getCaptured() { return captured; }
            `,
        },
    ],
    [
        "module code is strict with undefined this",
        {
            "main.mjs":
                "console.log(this, (function(){ return this; })());\ntry { undeclared = 1; } catch (e) { console.log(e instanceof ReferenceError); }\nvar local = 1; console.log(globalThis.local);\n",
        },
    ],
    [
        "a mixed cycle rejects require of the evaluating ESM but permits a later load",
        {
            "main.mjs": `
import { token } from './root.mjs';
import bridge from './bridge.cjs';
console.log('ready', bridge.read() === token);
`,
            "root.mjs": `
import './bridge.cjs';
console.log('root');
export const token = {};
`,
            "bridge.cjs": `
exports.read = () => require('./root.mjs').token;
try { exports.read(); } catch (e) { console.log('cycle', e.code); }
`,
        },
    ],
    [
        "a mixed cycle rejects ESM import of an initializing CommonJS module",
        {
            "main.mjs": `
import start from './loader.cjs';
start();
`,
            "loader.cjs":
                "module.exports = () => console.log('done', require('./a.cjs').phase);",
            "a.cjs": `
exports.phase = 'starting';
try { require('./back.mjs'); } catch (e) { console.log('cycle', e.code); }
exports.phase = 'ready';
`,
            "back.mjs":
                "import a from './a.cjs'; console.log('back', a.phase);",
        },
    ],
    [
        "require(esm) rejects a mixed cycle before evaluating an earlier sibling",
        {
            "main.mjs": "import './entry.cjs';",
            "entry.cjs": "console.log('done', require('./start.cjs').phase);",
            "start.cjs": `
exports.phase = 'starting';
try { require('./b.mjs'); } catch (e) { console.log('cycle', e.code); }
exports.phase = 'ready';
`,
            "b.mjs": `
import './side.mjs';
import start from './start.cjs';
console.log('body', start.phase);
`,
            "side.mjs": "console.log('side');",
        },
    ],
    [
        "a mixed cycle through an evaluating CommonJS facade rejects before the ESM body",
        {
            "main.mjs": "import './a.cjs';",
            "a.cjs": `
try { require('./back.mjs'); } catch (e) { console.log('facade', e.code); }
`,
            "back.mjs": "import './a.cjs'; console.log('unreachable');",
        },
    ],
    [
        "a delayed ESM back edge shares partial CommonJS exports and named snapshots",
        {
            "main.mjs": `
import a, { phase } from './a.cjs';
console.log('main', phase, a === a.peer);
a.phase = 'changed';
a.back().then(ns => console.log('back', ns.default === a, ns.phase, ns.default.phase));
`,
            "a.cjs": `
exports.phase = 'starting';
exports.peer = require('./b.cjs');
exports.phase = 'ready';
exports.back = () => import('./a.cjs');
`,
            "b.cjs": `
const partial = require('./a.cjs');
console.log('partial', partial.phase);
module.exports = partial;
`,
        },
    ],
    [
        "dynamic import errors and caching",
        {
            "main.mjs":
                "import('./missing.mjs').catch(e => console.log('missing', e instanceof Error));\nimport('./boom.mjs').catch(e => console.log('boom', e.message));\nimport('./boom.mjs').catch(e => console.log('boom again', e.message));\nPromise.all([import('./once.mjs'), import('./once.mjs')]).then(([a,b]) => console.log(a === b));\n",
            "boom.mjs": "throw new Error('eval failed');\n",
            "once.mjs": "console.log('once');\n",
        },
    ],
    [
        "import() of a module that fails to link or parse rejects with SyntaxError",
        {
            "main.mjs":
                "import('./bad-link.mjs').catch(e => console.log('link', e.name))\n .then(() => import('./bad-parse.mjs')).catch(e => console.log('parse', e.name))\n .then(() => import('./dup.mjs')).catch(e => console.log('dup', e.name));\n",
            "bad-link.mjs":
                "import {nope} from './ok.mjs';\nconsole.log('never');\n",
            "ok.mjs": "console.log('never either');\nexport const yes = 1;\n",
            "bad-parse.mjs": "export default 1 +;\n",
            "dup.mjs": "var smoosh; function smoosh() {}\n",
        },
    ],
];
for (const [name, files] of cases)
    test("modules: " + name, () => {
        const { native, oracle, oracleStatus, oracleStderr } = runModulesOnHost(
            files,
            "main.mjs",
        );
        assert.equal(oracleStatus, 0, oracleStderr);
        assert.equal(native.error, undefined);
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, oracle);
    });
const host = (files: Record<string, string>) => ({
    resolve: (s: string) => "/" + s.replace("./", ""),
    read: (p: string) => files[p.slice(1)],
});
test("unshared private module constants use evaluation-frame storage", () => {
    const source = "const local = [1, 2]; console.log(local[0]);";
    const ir = compileModuleToIR(
        source,
        "/main.mjs",
        host({ "main.mjs": source }),
        "",
        "linux-x64",
    );
    const body = ir.functions.find((fn) => fn.id === "js.module.0");
    assert.ok(body);
    assert.ok(
        body.blocks.every((block) =>
            block.operations.every(
                (op) => op.kind !== "loadGlobal" && op.kind !== "storeGlobal",
            ),
        ),
    );
});

for (const [name, files] of [
    [
        "unresolvable import",
        {
            "main.mjs": "import {nope} from './m.mjs';",
            "m.mjs": "export const yes=1;",
        },
    ],
    [
        "ambiguous star export",
        {
            "main.mjs": "import {x} from './r.mjs';",
            "r.mjs": "export * from './a.mjs';export * from './b.mjs';",
            "a.mjs": "export const x=1;",
            "b.mjs": "export const x=2;",
        },
    ],
    [
        "duplicate export binding",
        { "main.mjs": "import {x} from './m.mjs';var x;" },
    ],
    [
        "assignment to import is a runtime error but import in declaration conflicts",
        {
            "main.mjs": "import {x} from './m.mjs';let x;",
            "m.mjs": "export const x=1;",
        },
    ],
    ["missing module", { "main.mjs": "import './nope.mjs';" }],
    ["await identifier in module", { "main.mjs": "var await;" }],
    ["function and var with one name", { "main.mjs": "var f; function f(){}" }],
    [
        "duplicate exported name",
        { "main.mjs": "var x, y; export {x as z}; export {y as z};" },
    ],
    [
        "duplicate default export",
        { "main.mjs": "var x; export default x; export {x as default};" },
    ],
] as [string, Record<string, string>][])
    test("module link error: " + name, () => {
        assert.equal(
            compile(files["main.mjs"]!, {
                fileName: "/main.mjs",
                target: "linux-x64",
                module: true,
                moduleHost: host(files),
            }).ok,
            false,
        );
    });
