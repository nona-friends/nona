import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, compileToIR, hostTarget } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { specializeJson } from "../src/ir/json-templates.js";
import { assignLocations } from "../src/ir/locations.js";
import { analyzeLiveness, operationUses } from "../src/ir/liveness.js";
import { definitions, propagateCopies } from "../src/ir/copies.js";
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

test("template grouping ignores Array.prototype.toJSON on the compiler host", () => {
    const program = `
        console.log(JSON.stringify({"a,b":0}));
        function print() { return JSON.stringify({a:1,b:1n}) }
        try { console.log(print()) } catch (e) { console.log(e.name) }
    `;
    const expected = runOracle(program).stdout;
    const prior = Object.getOwnPropertyDescriptor(Array.prototype, "toJSON");
    for (const mode of ["retained-template", "elided-template"]) {
        const result = withMode(mode, () => {
            Object.defineProperty(Array.prototype, "toJSON", {
                configurable: true,
                value: Array.prototype.toString,
            });
            try {
                const report = compileToIR(program).jsonSpecialization!;
                return { report, ...runOnHost(program) };
            } finally {
                if (prior)
                    Object.defineProperty(Array.prototype, "toJSON", prior);
                else Reflect.deleteProperty(Array.prototype, "toJSON");
            }
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, expected);
        assert.equal(result.report.templates.length, 2);
    }
});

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

test("tagged constant names survive JSON template hits and materialization byte for byte", () => {
    const source = String.raw`
function f(v) {
    return JSON.stringify({
        "\u0000constant:number:0":0, "😀\u0000x":"😀",
        "constant:number:0":2, "\u0000constant:number:0":v
    });
}
console.log(f(1));
console.log(f({toJSON(key){console.log(JSON.stringify(key));return 1}}));
`;
    const expected = Buffer.from(runOracle(source).stdout);
    for (const mode of ["elided-template", "retained-template", "generic"]) {
        const result = withMode(mode, () =>
            compile(source, {
                fileName: "/app.js",
                target: hostTarget,
                gcStress: true,
                callStats: true,
            }),
        );
        assert.ok(
            result.ok,
            result.ok ? "" : JSON.stringify(result.diagnostics),
        );
        const run = runNative(result.image);
        const report = run.stderr.toString();
        assert.equal(run.status, 0, report);
        assert.deepEqual(run.stdout, expected, mode);
        if (mode !== "generic") {
            assert.match(report, /^\s*1  event\.jsonTemplate\.hit\r?$/m);
            assert.match(report, /^\s*1  event\.jsonTemplate\.fallback\r?$/m);
        }
        if (mode === "elided-template")
            assert.match(
                report,
                /^\s*1  event\.jsonTemplate\.materialize\r?$/m,
            );
    }
});

test("elided templates keep the original literal only as a rooted cold definition", () => {
    const source =
        "function stringify(x,y,z){return JSON.stringify({x:0,y,z,x})}";
    const ir = withMode("elided-template", () => compileToIR(source));
    assert.deepEqual(ir.jsonSpecialization?.templates[0]?.fragments, [
        '"x":',
        '"y":',
        '"z":',
    ]);
    const fn = ir.functions.find((f) => f.name === "stringify")!;
    assert.ok(fn.maxArguments >= 3);
    // Check forwarding into the nested literal and removal of a dead copy.
    const copied = structuredClone(fn);
    const block = copied.blocks[0]!;
    const i = block.operations.findIndex((op) => op.kind === "invoke");
    const invoke = block.operations[i];
    assert.ok(invoke?.kind === "invoke" && invoke.jsonMaterialize?.literal);
    const temp = copied.slotCount++;
    block.operations.splice(i, 0, { kind: "copy", dest: temp, source: 1 });
    invoke.jsonMaterialize.literal.values[1] = temp;
    const forwarded = propagateCopies(copied);
    assert.ok(
        !forwarded.blocks[0]!.operations.some(
            (op) => op.kind === "copy" && op.dest === temp,
        ),
    );
    for (const snapshot of [fn, forwarded]) {
        const operations = snapshot.blocks.flatMap((b) => b.operations);
        assert.ok(!operations.some((o) => o.kind === "newObject"));
        const call = operations.find(
            (o) => o.kind === "invoke" && o.jsonTemplate === 0,
        );
        assert.ok(call?.kind === "invoke" && call.jsonMaterialize?.literal);
        const object = call.jsonMaterialize;
        assert.deepEqual(call.arguments, [object.dest]);
        assert.deepEqual(definitions(call), [call.dest, object.dest]);
        const uses = operationUses(call);
        assert.ok(!uses.includes(object.dest));
        const { location } = assignLocations(
            snapshot,
            analyzeLiveness(snapshot),
        );
        for (const n of [...uses, call.dest])
            assert.notEqual(location[n], location[object.dest]);
        const { keys, values } = object.literal!;
        assert.deepEqual(values, [0, 1, 2]);
        for (const input of [call.callee, call.receiver!, ...keys, ...values])
            assert.ok(uses.includes(input));
    }
});

test("a handler, arguments alias or extra use keeps the allocation", () => {
    for (const source of [
        "try{JSON.stringify({x:1})}catch(e){}",
        "function f(x){return JSON.stringify({x:arguments[0]})}",
    ]) {
        const ir = withMode("elided-template", () => compileToIR(source));
        const ops = ir.functions.flatMap((f) =>
            f.blocks.flatMap((b) => b.operations),
        );
        assert.ok(ops.some((op) => op.kind === "newObject"));
        assert.ok(
            ops.some(
                (op) =>
                    op.kind === "invoke" &&
                    op.jsonTemplate === 0 &&
                    !op.jsonMaterialize,
            ),
        );
    }
    // Reintroduce non-SSA and escape hazards after lowering, before admission.
    for (const hazard of [
        "copy",
        "overwrite",
        "return",
        "receiver",
        "capture",
    ]) {
        const ir = withMode("generic", () =>
            compileToIR("JSON.stringify({x:1})"),
        );
        const fn = ir.functions[0]!,
            block = fn.blocks[0]!;
        const call = block.operations.find((o) => o.kind === "invoke");
        assert.ok(call?.kind === "invoke");
        call.intrinsic = "jsonStringify";
        const slot = call.arguments[0]!;
        if (hazard === "copy")
            block.operations.push({
                kind: "copy",
                source: slot,
                dest: fn.slotCount++,
            });
        if (hazard === "overwrite")
            block.operations.push({ kind: "constant", dest: slot, value: 0 });
        if (hazard === "return")
            block.terminator = { kind: "return", value: slot };
        if (hazard === "receiver") call.receiver = slot;
        if (hazard === "capture")
            block.operations.push({
                kind: "newFunction",
                dest: fn.slotCount++,
                target: "closure",
                captures: [slot],
            });
        const result = specializeJson(ir, "elided-template");
        assert.equal(result.jsonSpecialization?.sites, 1);
        assert.ok(
            result.functions[0]!.blocks[0]!.operations.some(
                (o) => o.kind === "newObject",
            ),
            hazard,
        );
    }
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

test("template admission charges packing, pooled data and whole layout groups", () => {
    const one = (key: string) => "JSON.stringify({" + key + ":1});";
    const wide =
        "JSON.stringify({" +
        [..."abcdefghijklmnop"].map((k) => k + ":1").join(",") +
        "});";
    const largest = "x".repeat(241);
    for (const jsonMode of ["retained-template", "elided-template"] as const) {
        const plan = (source: string) =>
            compileToIR(source, undefined, undefined, hostTarget, { jsonMode })
                .jsonSpecialization!;
        // 512 aligned bytes fit one site. The next UTF-16 record size
        // requires reuse. Even shared keys have a hard length bound.
        assert.equal(plan(one(largest)).sites, 1);
        assert.equal(plan(one(largest + "x")).sites, 0);
        assert.equal(plan(one(largest + "x").repeat(2)).sites, 2);
        assert.equal(plan(one("x".repeat(512)).repeat(3)).sites, 3);
        assert.equal(plan(one("x".repeat(513)).repeat(3)).sites, 0);
        // 3840 instruction units after the shared helper.
        assert.equal(plan(one("x").repeat(83)).sites, 83);
        assert.equal(plan(one("x").repeat(84)).sites, 0);
        assert.equal(plan(wide.repeat(28)).sites, 28);
        assert.equal(plan(wide.repeat(29)).sites, 0);
        // 41 unique 740-byte sites fit after the helper. Reject the
        // next group but keep scanning for a smaller layout.
        const result = plan(
            Array.from({ length: 42 }, (_, i) =>
                one(("x" + i).padEnd(241, "x")),
            ).join("") + one("a"),
        );
        assert.equal(result.candidates, 43);
        assert.equal(result.sites, 42);
        assert.equal(result.estimatedBytes, 2048 + 41 * 740 + 228 + 32);
    }
});

test("template admission budgets both emitted copies of entry-checked loops", () => {
    const loops = (count: number, fields: (i: number) => string) =>
        Array.from(
            { length: count },
            (_, i) =>
                `function f${i}(n){for(let i=0;i<n;i++) JSON.stringify({${fields(i)}})}`,
        ).join("\n");
    const wide = () => [..."abcdefghijklmnop"].map((k) => k + ":i").join(",");
    for (const jsonMode of ["retained-template", "elided-template"] as const) {
        const emit = (source: string) => {
            const ir = compileToIR(source, undefined, undefined, hostTarget, {
                jsonMode,
            });
            const { fragments } = generate({ ...ir, runtimePrelude: false });
            const calls = fragments.reduce(
                (n, f) =>
                    n +
                    f.fixups.filter(
                        (fixup) => fixup.target === "rt.jsonTemplate",
                    ).length,
                0,
            );
            return { ...ir.jsonSpecialization!, calls };
        };
        // Pipeline fusion clears loop facts. Elision rebuilds them and can
        // introduce the second copy. The call outside the loop stays single.
        const mixed = emit(`
            function f(n,a) {
                JSON.stringify({i:0});
                for(let i=0;i<n;i++) JSON.stringify({i});
                return a.map(x=>x*2).filter(x=>x%3===0).reduce((s,x)=>s+x,0);
            }`);
        assert.equal(mixed.estimatedInstructions, 256 + 3 * 46);
        if (jsonMode === "elided-template") assert.equal(mixed.calls, 3);
        const fit = emit(loops(14, wide));
        assert.equal(fit.sites, 14);
        assert.equal(fit.calls, 28);
        assert.equal(fit.estimatedInstructions, 256 + 28 * 136);
        assert.equal(fit.estimatedBytes, 2048 + 28 * 768 + 392);
        // One layout with 56 copies would cost 7,872 units. Reject it whole.
        assert.equal(emit(loops(28, wide)).calls, 0);
        // Distinct 512-byte layouts exhaust bytes before instruction units.
        const big = emit(loops(32, (i) => ("x" + i).padEnd(241, "x") + ":i"));
        assert.equal(big.calls, 62);
        assert.equal(big.estimatedBytes, 2048 + 31 * (512 + 2 * 228));
    }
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
function attempt(f){try{f()}catch(e){show(e.name || e)}}
JSON.stringify=0;
attempt(()=>JSON.stringify({a:effect("before TypeError")}));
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
attempt(()=>JSON.stringify({a:effect("first"),b:nested,c:fail(),d:effect("never")}));
attempt(()=>JSON.stringify({a:nested,b:1n,c:effect("last")}));
const seen=[];
function observe(o){
    events.push(this===JSON,seen.indexOf(o),Object.keys(o).join(","),o.a,o.b);
    seen.push(o);return o;
}
function allocate(i){return ["value",i].join(":")}
for(let i=0;i<4;i++){
    JSON.stringify=i%2 ? observe : original;
    const result=JSON.stringify({a:effect(i),b:allocate(i),a:effect(allocate(i+1)),c:allocate(i+2)});
    show(i%2 ? result===seen[seen.length-1] : result);
}
JSON.stringify=original;
show(original(seen));
show(JSON.stringify({before:allocate(7),inner:JSON.stringify({x:allocate(8)}),after:allocate(9)}));
const response={end(t){effect("override");return typeof t+" "+t}};
show(response.end(JSON.stringify({a:effect(1)})));
function shadow(JSON){return JSON.stringify({a:effect(2)})}
show(shadow({stringify(o){return o.a}}));
`;

for (const mode of ["retained-template", "elided-template"])
    for (const gcStress of [false, true])
        test(
            mode +
                " matches Node including lookup, exceptions and fallback effects, gcStress=" +
                gcStress,
            () => {
                const expected = runOracle(program).stdout;
                const result = withMode(mode, () =>
                    runOnHost(program, { gcStress }),
                );
                assert.equal(result.status, 0, result.stderr);
                assert.equal(result.stdout, expected);
            },
        );

for (const mode of ["retained-template", "elided-template"])
    test(
        mode +
            " native diagnostics distinguish successful serialization and guard misses",
        () => {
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
            const result = withMode(mode, () =>
                compile(source, {
                    fileName: "/app.js",
                    target: hostTarget,
                    callStats: true,
                }),
            );
            assert.ok(
                result.ok,
                result.ok ? "" : JSON.stringify(result.diagnostics),
            );
            const run = runNative(result.image);
            const report = run.stderr.toString();
            assert.equal(run.status, 0, report);
            if (mode === "elided-template")
                assert.match(
                    report,
                    /^\s*4  event\.jsonTemplate\.materialize\r?$/m,
                );
            else
                assert.doesNotMatch(report, /event\.jsonTemplate\.materialize/);
            assert.match(report, /^\s*7  event\.jsonTemplate\.attempt\r?$/m);
            assert.match(report, /^\s*3  event\.jsonTemplate\.hit\r?$/m);
            assert.match(report, /^\s*4  event\.jsonTemplate\.fallback\r?$/m);
        },
    );
