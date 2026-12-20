import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, compileToIR, hostTarget } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { runNative } from "./helpers/native.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

function withMode<T>(mode: string, body: () => T): T {
    const previous = process.env.NONA_JSON_SPECIALIZATION;
    process.env.NONA_JSON_SPECIALIZATION = mode;
    try {
        return body();
    } finally {
        if (previous === undefined) delete process.env.NONA_JSON_SPECIALIZATION;
        else process.env.NONA_JSON_SPECIALIZATION = previous;
    }
}

test("ordered UTF-16 layouts share escaped keys and retain every argument object", () => {
    const source = String.raw`
JSON.stringify({"a\"\n\\\ud800":1,x:2});
JSON.stringify({"a\"\n\\\ud800":3,x:4});
JSON.stringify({x:5,"a\"\n\\\ud800":6});
`;
    const ir = withMode("retained-template", () => compileToIR(source));
    const report = ir.jsonSpecialization!;
    assert.equal(report.sites, 3);
    assert.equal(report.templates.length, 2);
    assert.deepEqual(report.templates[0], {
        encoding: "utf16",
        fragments: [String.raw`"a\"\n\\\ud800":`, '"x":'],
    });
    const indexes: number[] = [];
    for (const fn of ir.functions)
        for (const block of fn.blocks)
            block.operations.forEach((op, i) => {
                if (op.kind !== "invoke" || op.jsonTemplate === undefined)
                    return;
                indexes.push(op.jsonTemplate);
                const object = block.operations[i - 1];
                assert.ok(object?.kind === "newObject" && object.literal);
                assert.deepEqual(op.arguments, [object.dest]);
            });
    assert.deepEqual(indexes, [0, 0, 1]);
    const generic = withMode("generic", () => compileToIR(source));
    assert.equal(generic.jsonSpecialization?.sites, 0);
    // Generate in reverse mode order in the same process using the base cache.
    const emitted = (module: typeof ir) =>
        generate(module)
            .fragments.filter(
                (f) =>
                    f.name === "rt.jsonTemplate" ||
                    f.name.startsWith("json.template."),
            )
            .map((f) => f.name);
    assert.deepEqual(emitted(generic), []);
    assert.deepEqual(emitted(ir), [
        "rt.jsonTemplate",
        "json.template.0",
        "json.template.1",
    ]);
    assert.deepEqual(emitted(generic), []);
    assert.throws(
        () => withMode("unknown", () => compileToIR(source)),
        /Invalid JSON specialization/,
    );
});

test("unsupported syntax, shadowed bindings and excessive costs stay generic", () => {
    const sites = (source: string) =>
        withMode(
            "retained-template",
            () => compileToIR(source).jsonSpecialization?.sites ?? 0,
        );
    const unsupported = `
function shadow(JSON){return JSON.stringify({x:1})}
{ const JSON={stringify:x=>x}; JSON.stringify({x:1}); }
with({JSON}) JSON.stringify({x:1});
JSON.stringify({["x"]:1});
JSON.stringify({...{x:1}});
JSON.stringify({get x(){return 1}});
JSON.stringify({x(){}});
JSON.stringify({__proto__:null,x:1});
JSON.stringify({toJSON:1});
JSON.stringify({0:1});
JSON.stringify({"":1});
JSON.stringify({x:1},null);
JSON.stringify(...[{x:1}]);
JSON["stringify"]({x:1});
JSON.stringify?.({x:1});
const obj={x:1};JSON.stringify(obj);
const alias=JSON.stringify;alias({x:1});
new JSON.stringify({x:1});
`;
    assert.equal(sites(unsupported), 0);
    assert.equal(
        sites(
            "JSON.stringify({" +
                Array.from({ length: 17 }, (_, i) => "x" + i + ":1").join(",") +
                "})",
        ),
        0,
    );
    const large = "JSON.stringify({" + "x".repeat(300) + ":1});";
    assert.equal(sites(large), 0);
    assert.equal(sites(large.repeat(2)), 2);
    assert.equal(sites("JSON.stringify({a:1});".repeat(200)), 0);
});

const program = String.raw`
const events=[];
function effect(x){events.push(x);return x}
function show(x){console.log(x,events.join("|"));events.length=0}
function text(a,b,c){"use strict";return JSON.stringify({a,b,c})}
show(text(undefined,1,undefined));
show(text(undefined,undefined,Symbol()));
show(text("a",undefined,true));
show(text(null,Symbol(),-123456));
show(text(1.25,NaN,Infinity));
show(text(-0,false,"😀\n\ud800"));
show(JSON.stringify({"a\"\n\\\ud800":1,"é中😀":"\\\t","k\u0000":true}));
show(JSON.stringify({a:effect(1),b:effect(2),a:effect(3)}));
show(JSON.stringify({[effect("computed")]:effect("value"),...{b:effect("spread")},get c(){return effect("getter")}}));
const original=JSON.stringify;
JSON.stringify=0;
try{JSON.stringify({a:effect("before TypeError")})}catch(e){show(e.name)}
JSON.stringify=original;
function replace(){JSON.stringify=function(o){events.push(this===JSON,o.a,o.b);return "replacement"};return effect("replace")}
show(JSON.stringify({a:replace(),b:effect("second")}));
show(JSON.stringify({a:effect("third"),b:(JSON.stringify=original,effect("fourth"))}));
const saved=JSON;
globalThis.JSON={get stringify(){effect("lookup");return function(o){events.push(this===saved,o.a);return "other"}}};
show(JSON.stringify({a:(globalThis.JSON=saved,effect("init"))}));
function install(){
    Object.prototype.toJSON=function(k){events.push("proto",k,this.a,this.b);return "from prototype"};
    return effect(1);
}
show(JSON.stringify({a:install(),b:effect(2)}));
delete Object.prototype.toJSON;
show(JSON.stringify({a:1,b:2}));
Object.defineProperty(Object.prototype,"toJSON",{configurable:true,get(){effect("get hook");return undefined}});
show(JSON.stringify({a:effect(3)}));
delete Object.prototype.toJSON;
const nested={toJSON(k){effect("nested "+k);return undefined}};
show(JSON.stringify({a:nested,b:effect("after"),c:()=>0}));
function fail(){throw effect("failed")}
try{JSON.stringify({a:effect("first"),b:nested,c:fail(),d:effect("never")})}catch(e){show(e)}
try{JSON.stringify({a:nested,b:1n,c:effect("last")})}catch(e){show(e.name)}
const response={end(t){effect("override");return typeof t+" "+t}};
show(response.end(JSON.stringify({a:effect(1)})));
function shadow(JSON){return JSON.stringify({a:effect(2)})}
show(shadow({stringify(o){return o.a}}));
`;

for (const gcStress of [false, true])
    test(
        "retained JSON matches Node including lookup, exceptions and fallback effects, gcStress=" +
            gcStress,
        () => {
            const expected = runOracle(program).stdout;
            const result = withMode("retained-template", () =>
                runOnHost(program, { gcStress }),
            );
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout, expected);
        },
    );

test("native diagnostics distinguish successful serialization and guard misses", () => {
    const source = `
JSON.stringify({x:1});
JSON.stringify({x:undefined});
JSON.stringify({x:{}});
Object.prototype.toJSON=function(){return 1};
JSON.stringify({x:2});
delete Object.prototype.toJSON;
JSON.stringify({x:3});
const saved=JSON;
globalThis.JSON={stringify:saved.stringify};
JSON.stringify({x:4});
globalThis.JSON=saved;
JSON.stringify=()=>42;
JSON.stringify({x:5});
`;
    const result = withMode("retained-template", () =>
        compile(source, {
            fileName: "/app.js",
            target: hostTarget,
            callStats: true,
        }),
    );
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const run = runNative(result.image);
    const report = run.stderr.toString();
    assert.equal(run.status, 0, report);
    assert.match(report, /^\s*7  event\.jsonTemplate\.attempt\r?$/m);
    assert.match(report, /^\s*3  event\.jsonTemplate\.hit\r?$/m);
    assert.match(report, /^\s*4  event\.jsonTemplate\.fallback\r?$/m);
});
