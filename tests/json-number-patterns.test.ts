import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { jsonNumberPatterns } from "./helpers/json-number-patterns.js";
import { withJsonBuffers } from "./helpers/json-buffers.js";

for (const growth of ["contiguous", "segmented"])
    test(`JSON both sinks: 100000 deterministic bit patterns and boundaries (${growth})`, () =>
        withJsonBuffers(growth, "adaptive", () => {
            const body =
                jsonNumberPatterns +
                `
function hash(text){let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);return h>>>0}
function check(values){
// Compare the sinks exactly for each value, then compare block digests and
// lengths against Node without exceeding the subprocess output limit.
let text='';for(const v of values){const s=JSON.stringify(v),b=toBytes(v).toString('utf8');
if(s!==b)throw new Error('scalar sink mismatch');text+=s+','}
const s=JSON.stringify(values),b=toBytes(values).toString('utf8');
if(s!==b)throw new Error('array sink mismatch');
console.log(text.length,hash(text),s.length,hash(s),hash(b));
}
check(edges);
for(let base=0;base<100000;base+=1000){const values=[];
for(let i=0;i<1000;i++)values.push(next());check(values)}
`;
            const { native, oracle } = runModulesOnHost(
                {
                    "main.mjs":
                        `import {stringifyToBuffer as toBytes} from 'nona:json';\n` +
                        body,
                },
                "main.mjs",
                {
                    gcStress: false,
                    oracleSource:
                        `const toBytes=v=>Buffer.from(JSON.stringify(v));\n` +
                        body,
                },
            );
            assert.equal(native.status, 0, native.stderr);
            assert.equal(native.stdout, oracle);
        }));
