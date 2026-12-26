// Issue #732 only: identical fixture source for every compiler and policy.
// Manual runs have no PR payload. Keep those comparisons reproducible.
const manualBase = "565271a245af91b4de625ebf91ed5a95129221a0";

export function comparisonBase(eventName, event) {
    if (eventName !== "pull_request") return manualBase;
    const sha = event?.pull_request?.base?.sha;
    if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha))
        throw new Error("Missing or invalid pull request base SHA");
    return sha;
}
export const policies = ["disabled", "first", "reuse"];
export const cases = [
    ...[1000, 10000, 100000].map((count) => ({ name: "events", count })),
    { name: "alternating", count: 10000 },
    { name: "polymorphic", count: 10000 },
    { name: "unique-then-repeated", count: 10000 },
    ...[1000, 10000, 100000].map((count) => ({ name: "unique", count })),
    { name: "long-keys", count: 1000 },
    ...[63, 64, 65].map((width) => ({ name: "width", count: 1000, width })),
    { name: "nested", count: 10000 },
    { name: "generic", count: 1000 },
    { name: "numbers", count: 100000 },
    { name: "string", count: 1000000 },
];

export const fixtureSource = String.raw`
const name=process.env.JP_CASE, count=Number(process.env.JP_COUNT), width=Number(process.env.JP_WIDTH||0);
const records=[];
if(name==='events'){
 for(let i=0;i<count;i++)records.push({
  id:i,cameraId:i%64,timestamp:1700000000000+i,
  type:i%2===0?'motion':'heartbeat',confidence:(i%101)/100,active:i%3===0
 });
}else if(name==='alternating'){
 for(let i=0;i<count;i++)records.push(i%2?{other:i,last:'中'}:{first:i,last:'😀'});
}else if(name==='polymorphic'||name==='unique'){
 for(let i=0;i<count;i++){const o={};o['shape'+(name==='unique'?i:i%128)]=i;o.tail='é';records.push(o)}
}else if(name==='unique-then-repeated'){
 for(let i=0;i<32;i++){const o={};o['oneOff'+i]=i;records.push(o)}
 for(let i=0;i<count;i++)records.push({id:i,label:'repeated',active:true});
}else if(name==='long-keys'){
 const key='long"\\\\\\n中😀'.repeat(256);
 for(let i=0;i<count;i++){const o={};o[key]=i;o[key+'tail']=undefined;o.last=i;records.push(o)}
}else if(name==='width'){
 for(let i=0;i<count;i++){const o={};for(let k=0;k<width;k++)o['key'+k]=i+k;records.push(o)}
}else if(name==='nested'){
 for(let i=0;i<count;i++)records.push({id:i,data:{label:'é中😀',values:[i,null,true]},omitted:undefined});
}else if(name==='generic'){
 for(let i=0;i<count;i++){const o={first:i,middle:undefined,last:'é'};Object.defineProperty(o,'getter',{enumerable:true,get(){return 7}});records.push(o)}
}else if(name==='numbers'){
 for(let i=0;i<count;i++)records.push(i%101);
}else if(name!=='string')throw new Error('unknown fixture');
const value=name==='string'?'ascii'.repeat(count/5):records;
`;

export function summarize(values) {
    if (!values.length || values.some((v) => !Number.isFinite(v) || v < 0))
        throw new Error("invalid samples");
    const sorted = [...values].sort((a, b) => a - b);
    const median =
        (sorted[Math.floor((sorted.length - 1) / 2)] +
            sorted[Math.floor(sorted.length / 2)]) /
        2;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const sd = Math.sqrt(
        values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length,
    );
    return {
        n: values.length,
        median,
        min: sorted[0],
        max: sorted.at(-1),
        mean,
        sd,
        cv: mean ? sd / mean : 0,
    };
}

// Investigation threshold only; does not establish acceptance or significance.
export function compare(before, after) {
    const b = summarize(before),
        a = summarize(after);
    const change = a.median / b.median - 1;
    const noise = Math.max(0.03, 2 * Math.max(b.cv, a.cv));
    return {
        before: b,
        after: a,
        change,
        noise,
        investigate: change > noise,
        improvement: change < -noise,
    };
}

export function validateDiagnostics(rows) {
    for (const row of rows) {
        if (!policies.includes(row.variant)) continue;
        const c = row.metrics.counters;
        if (
            c.jsonPlanCurrent !== 0 ||
            c.jsonPlanRetainedCurrent !== 0 ||
            c.builderCurrent !== 0 ||
            !(c.jsonPlanRetainedPeak >= 0 && c.jsonPlanRetainedPeak <= 65536) ||
            c.nativeAllocations < c.jsonPlanBuilds
        )
            throw new Error(
                "Cache budget, allocation accounting or cleanup failed",
            );
        if (row.name.startsWith("events-")) {
            const n = Number(row.name.slice(7)),
                disabled = row.variant === "disabled",
                first = row.variant === "first";
            if (
                c.jsonPlanBuilds !== (disabled ? 0 : 1) ||
                c.jsonPlanHits !== (disabled ? 0 : n - (first ? 1 : 2)) ||
                c.jsonPlanMisses !== (disabled ? n : first ? 1 : 2) ||
                c.jsonPlanShapeWalks !== (disabled ? n : first ? 1 : 2) ||
                c.jsonPlanKeyQuotes !== (disabled ? n * 6 : first ? 6 : 12)
            )
                throw new Error(
                    "Repeated event metadata was not reused as expected",
                );
        }
        const boundary = /^width-(\d+)-(63|64|65)$/.exec(row.name);
        if (boundary) {
            const [, count, width] = boundary;
            const n = Number(count),
                w = Number(width),
                enabled = row.variant !== "disabled" && w <= 64,
                uses = row.variant === "first" ? 1 : 2;
            if (
                c.jsonPlanBuilds !== (enabled ? 1 : 0) ||
                c.jsonPlanHits !== (enabled ? n - uses : 0) ||
                c.jsonPlanKeyQuotes !== w * (enabled ? uses : n) ||
                c.jsonPlanShapeWalks !== (enabled ? uses : n)
            )
                throw new Error("Unexpected property-boundary plan reuse");
        }
    }
    for (const encoding of ["utf16", "utf8"])
        for (const policy of policies) {
            const stream = rows.filter(
                (r) =>
                    r.encoding === encoding &&
                    r.variant === policy &&
                    /^unique-\d+$/.test(r.name),
            );
            if (
                new Set(
                    stream.map((r) => r.metrics.counters.jsonPlanRetainedPeak),
                ).size > 1
            )
                throw new Error("Unique-shape cache did not plateau");
            if (
                stream.some(
                    (r) =>
                        r.metrics.counters.jsonPlanBuilds !==
                        (policy === "first" ? 4 : 0),
                )
            )
                throw new Error("Unexpected unique-shape admission");
        }
}

export function programSource({ encoding, mode, fields = [], node = false }) {
    if (
        !["utf16", "utf8"].includes(encoding) ||
        !["timing", "verify", "diagnostic"].includes(mode)
    )
        throw new Error("invalid program mode");
    const imports =
        `import {writeFileSync} from 'node:fs';\nimport {Buffer} from 'node:buffer';\n` +
        (encoding === "utf8" && !node
            ? "import {stringifyToBuffer} from 'nona:json';\n"
            : "");
    const serialize =
        encoding === "utf16"
            ? "JSON.stringify(value)"
            : node
              ? "Buffer.from(JSON.stringify(value))"
              : "stringifyToBuffer(value)";
    const diagnostic = `
const native=globalThis.__nonaMemoryDiagnostic;
if(!native)throw new Error('diagnostics missing');
const names=${JSON.stringify(fields)}, words=new Uint32Array(${fields.length * 2});
function snapshot(){native(words,0);const v={};for(let i=0;i<names.length;i++)v[names[i]]=words[i*2]+words[i*2+1]*4294967296;return v}
const before=snapshot();native(words,1);
console.error('@json-memory '+JSON.stringify({event:'begin',phase:'stringify',at:Date.now()}));
native(words,1);
const output=${serialize};
native(words,0);
// Copy counters before emitting, which can itself serialize diagnostic objects.
const counters={};for(let i=0;i<names.length;i++)counters[names[i]]=words[i*2]+words[i*2+1]*4294967296;
console.error('@json-memory '+JSON.stringify({event:'end',phase:'stringify',at:Date.now(),before:counters}));
console.log(JSON.stringify({before,counters,units:output.length}));
`;
    const timing = `
// Fixture creation and warmup are outside serialization timing.
let output;for(let i=0;i<2;i++)output=${serialize};
const iterations=Number(process.env.JP_ITERATIONS||1);
const start=performance.now();
for(let i=0;i<iterations;i++)output=${serialize};
const elapsedMs=performance.now()-start;
console.log(JSON.stringify({elapsedMs,iterations,perCallMs:elapsedMs/iterations,units:output.length}));
`;
    const verify = `const output=${serialize};\nwriteFileSync('output.bin',${encoding === "utf16" ? "Buffer.from(output,'utf16le')" : "output"});\nconsole.log(output.length);\n`;
    return (
        imports +
        fixtureSource +
        (mode === "timing" ? timing : mode === "verify" ? verify : diagnostic)
    );
}
