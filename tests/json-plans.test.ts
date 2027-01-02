import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost, runModulesOnHost } from "./helpers/host.js";
import { jsonKeyPlanSource } from "./helpers/json-key-plans.js";
import { requireHostTarget } from "../src/target.js";
import { memoryDiagnosticFields as fields } from "../src/runtime/memory-diagnostics.js";
import { emitRuntime } from "../src/runtime/index.js";

test("732: key fragments, builders and standalone strings share the native quote writers", () => {
    const code = emitRuntime().fragments.filter((f) => f.section === ".text");
    for (const [writer, users] of [
        [
            "rt.jsonWriteQuotedUnits",
            [
                "rt.jsonWriteKeyFragment",
                "rt.builderAppendQuoted",
                "rt.jsonQuote",
            ],
        ],
        [
            "rt.jsonWriteQuotedBytes",
            ["rt.jsonWriteKeyFragment", "rt.builderAppendQuoted"],
        ],
    ] as const) {
        const bodies = code.filter((f) => f.name === writer);
        assert.equal(bodies.length, 1, writer);
        for (const caller of users) {
            const f = code.find((f) => f.name === caller)!;
            assert.ok(
                f.fixups.some((x) => x.target === writer),
                caller,
            );
        }
    }
});

const diagnosticHost = ["win32-x64", "linux-x64"].includes(requireHostTarget());
for (const policy of ["disabled", "first", "reuse"])
    test(
        `JSON plan admission ${policy} counts reuse, bounds tracking and cleans throws`,
        { skip: !diagnosticHost },
        () => {
            const previous = [
                process.env.NONA_JSON_PLAN_ADMISSION,
                process.env.NONA_MEMORY_DIAGNOSTICS,
            ];
            process.env.NONA_JSON_PLAN_ADMISSION = policy;
            process.env.NONA_MEMORY_DIAGNOSTICS = "1";
            const field = (name: string) => {
                const i = (fields as readonly string[]).indexOf(name);
                assert.ok(i >= 0, `missing ${name}`);
                return i * 2;
            };
            try {
                const source = `
const out=new Uint32Array(${fields.length * 2}), snap=globalThis.__nonaMemoryDiagnostic;
function read(){snap(out,0)}
function clean(){read();if(out[${field("jsonPlanCurrent")}]!==0||out[${field("jsonPlanRetainedCurrent")}]!==0||out[${field("builderCurrent")}]!==0)throw new Error('leak')}
const rows=[];for(let i=0;i<12;i++)rows.push({first:i,middle:undefined,last:i});
snap(out,1);const text=JSON.stringify(rows);read();
console.log(text.length>0,out[${field("jsonPlanBuilds")}]===${policy === "disabled" ? 0 : 1},out[${field("jsonPlanHits")}]===${policy === "disabled" ? 0 : policy === "first" ? 11 : 10},out[${field("jsonPlanMisses")}]===${policy === "disabled" ? 12 : policy === "first" ? 1 : 2});
console.log(out[${field("jsonPlanShapeWalks")}]===${policy === "disabled" ? 12 : policy === "first" ? 1 : 2},out[${field("jsonPlanKeyQuotes")}]===${policy === "disabled" ? 36 : policy === "first" ? 3 : 6});clean();
const alternating=[];for(let i=0;i<24;i++)alternating.push(i%2?{a:i,b:i}:{c:i,d:i});
snap(out,1);JSON.stringify(alternating);read();
console.log(out[${field("jsonPlanBuilds")}]===${policy === "disabled" ? 0 : 2},out[${field("jsonPlanHits")}]===${policy === "disabled" ? 0 : policy === "first" ? 22 : 20});clean();
for(const width of [63,64,65]){
 const wide=[];for(let n=0;n<3;n++){const o={};for(let k=0;k<width;k++)o['key'+k]=n+k;wide.push(o)}
 snap(out,1);JSON.stringify(wide);read();
 const eligible=width<=64, enabled=${policy !== "disabled"}, first=${policy === "first"};
 console.log(out[${field("jsonPlanBuilds")}] === (eligible&&enabled?1:0),
  out[${field("jsonPlanHits")}] === (eligible&&enabled?(first?2:1):0),
  out[${field("jsonPlanKeyQuotes")}] === width*(eligible&&enabled?(first?1:2):3),
  out[${field("jsonPlanShapeWalks")}] === (eligible&&enabled?(first?1:2):3));clean();
}
// Observe a plateau inside one invocation, after the cache saturates.
let plateau;
for(const n of [40,400]){
 const unique=[];for(let i=0;i<n;i++){const o={};o['unique'+i]=i;unique.push(o)}
 snap(out,1);JSON.stringify(unique);read();
 const peak=out[${field("jsonPlanRetainedPeak")}];
 if(plateau!==undefined&&peak!==plateau)throw new Error('cache did not plateau');plateau=peak;
 console.log(out[${field("jsonPlanBuilds")}]===${policy === "first" ? 4 : 0},peak<=65536);clean();
}
const x={first:1,middle:2,last:3};
const gc={collect:{toJSON(){snap(out,3);return 1}}};
console.log(JSON.stringify([x,x,gc,x])==='[{"first":1,"middle":2,"last":3},{"first":1,"middle":2,"last":3},{"collect":1},{"first":1,"middle":2,"last":3}]');clean();
const stop=new Error('stop'), bad={first:1,middle:{toJSON(){throw stop}},last:3};
for(let i=0;i<3;i++){try{JSON.stringify([x,x,bad])}catch(e){if(e!==stop)throw e}clean()}
console.log('clean');
`;
                const run = runOnHost(source, {
                    gcStress: process.env.NONA_GC_STRESS_SCOPE === "all",
                });
                assert.equal(run.status, 0, run.stderr);
                assert.equal(
                    run.stdout,
                    "true true true true\ntrue true\ntrue true\n" +
                        "true true true true\n".repeat(3) +
                        "true true\ntrue true\ntrue\nclean\n",
                );
            } finally {
                for (const [i, key] of [
                    "NONA_JSON_PLAN_ADMISSION",
                    "NONA_MEMORY_DIAGNOSTICS",
                ].entries()) {
                    if (previous[i] === undefined) delete process.env[key];
                    else process.env[key] = previous[i];
                }
            }
        },
    );

for (const policy of ["disabled", "first", "reuse"])
    test(`JSON plan admission ${policy} preserves complete string and byte semantics`, () => {
        const previous = process.env.NONA_JSON_PLAN_ADMISSION;
        process.env.NONA_JSON_PLAN_ADMISSION = policy;
        try {
            for (const encoding of ["utf16", "utf8"]) {
                const body =
                    `
const serialize=(...args)=>{
 const output=${encoding === "utf16" ? "JSON.stringify(...args)" : "toBytes(...args)"};
 if(output===undefined)return output;
 const text=${encoding === "utf16" ? "output" : "output.toString()"};
 ${encoding === "utf8" ? "console.log(output.toString('hex'));" : ""}
 // JSON escapes lone surrogates in keys/values; this fixture's indentation
 // contains only Unicode scalar values. Compare complete text without the
 // allocation-heavy UTF-16 Buffer.from loop under GC stress. The UTF-8
 // branch also prints the native hex encoding for an exact byte comparison.
 console.log(text);
 return text;
};
` + jsonKeyPlanSource;
                const imports = "import {Buffer} from 'node:buffer';\n";
                const { native, oracle, oracleStatus, oracleStderr } =
                    runModulesOnHost(
                        {
                            "main.mjs":
                                imports +
                                "import {stringifyToBuffer as toBytes} from 'nona:json';\n" +
                                body,
                        },
                        "main.mjs",
                        {
                            gcStress:
                                process.env.NONA_GC_STRESS_SCOPE === "all",
                            oracleSource:
                                imports +
                                "const toBytes=(v,r,s)=>{const t=JSON.stringify(v,r,s);return t===undefined?undefined:Buffer.from(t)};\n" +
                                body,
                        },
                    );
                assert.equal(oracleStatus, 0, oracleStderr);
                assert.equal(native.status, 0, native.stderr);
                assert.equal(native.stdout, oracle);
            }
        } finally {
            if (previous === undefined)
                delete process.env.NONA_JSON_PLAN_ADMISSION;
            else process.env.NONA_JSON_PLAN_ADMISSION = previous;
        }
    });
