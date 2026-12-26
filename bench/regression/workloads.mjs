import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { profiles } from "./protocol.mjs";

export const driverRoot = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../..",
);
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// npm acorn@8.18.0, package/dist/acorn.mjs. Existing fetch.mjs pins this version.
export const pinnedAcornSha256 =
    "953573b8fdab71599749ea5f2b33d3e760c2116178f9423ee7458dbe39d59453";
export const requiredWorkloads = ["hello", "log-scan", "acorn", "monomorphic"];
export const requiredHttpWorkloads = ["http-json", "http-bytes"];

export const controlExpected = (n) => (n * (n - 1)) / 2 + 3 * n;
export function controlSource(n) {
    return `const item={value:3};let check=0;const t=performance.now();for(let i=0;i<${n};i++)check+=item.value+i;console.log(JSON.stringify({execute:performance.now()-t,check}));\n`;
}

// Capture a workload's ordinary result without rewriting its timed body.
// Every invocation retains a checksum and its phase timings, including warm-ups.
export function repeatedSource(body, imports, profile) {
    return `${imports}
function invoke(){let output;const console={log(value){output=value;}};
${body}
return JSON.parse(output);}
const iterations=[];let check;
for(let i=0;i<${profile.innerWarmups + profile.iterations};i++){
 const t=performance.now();const result=invoke();const wallMs=performance.now()-t;
 check=result.check;iterations.push({index:i,first:i===0,warmup:i<${profile.innerWarmups},wallMs,result});
}
console.log(JSON.stringify({check,iterations}));\n`;
}

export function workloadSources(name) {
    const profile = profiles[name];
    if (!profile) throw new Error("Unknown profile");
    const log = readFileSync(join(driverRoot, "bench/real/log-scan.js"));
    const acornImports =
        'import {parse} from "./acorn.mjs";\nimport {readFileSync} from "node:fs";\n';
    const acornBody = `const source=readFileSync("acorn.mjs","utf8");
function count(node){let n=1;for(const key in node){const value=node[key];if(Array.isArray(value)){for(const item of value)if(item&&typeof item.type==="string")n+=count(item);}else if(value&&typeof value.type==="string"&&key!=="loc")n+=count(value);}return n;}
const t=performance.now();const tree=parse(source,{ecmaVersion:2022,sourceType:"module",locations:true});const check=count(tree);console.log(JSON.stringify({parse:performance.now()-t,check}));\n`;
    return [
        {
            id: "hello",
            body: "console.log(JSON.stringify({check:5}));\n",
            expectedCheck: 5,
            phases: [],
        },
        {
            id: "log-scan",
            body: log.toString("utf8"),
            bytes: log,
            phases: [
                "match",
                "replaceAll",
                "execLoop",
                "splitFilter",
                "sort",
                "group",
            ],
            sensitive: "execLoop",
            control: "replaceAll",
        },
        {
            id: "acorn",
            body: acornBody,
            imports: acornImports,
            phases: ["parse"],
            sensitive: "parse",
            control: "monomorphic",
        },
        {
            id: "monomorphic",
            body: controlSource(profile.controlIterations),
            expectedCheck: controlExpected(profile.controlIterations),
            phases: ["execute"],
            control: true,
        },
    ];
}

export function prepareWorkloads(directory, { profile: name, acorn }) {
    const definitions = workloadSources(name);
    const profile = profiles[name];
    const parser = readFileSync(
        acorn ?? join(driverRoot, "bench/real/vendor/acorn/dist/acorn.mjs"),
    );
    if (hash(parser) !== pinnedAcornSha256)
        throw new Error(
            "Pinned Acorn input hash mismatch (requires acorn@8.18.0 dist/acorn.mjs)",
        );
    mkdirSync(directory);
    writeFileSync(join(directory, "acorn.mjs"), parser);
    for (const workload of definitions) {
        const extension = workload.imports ? ".mjs" : ".cjs";
        // acorn.mjs is the pinned parser and the source being parsed.
        const entry = workload.id === "acorn" ? "acorn-driver" : workload.id;
        workload.entry = join(directory, entry + extension);
        workload.repeatedEntry = join(
            directory,
            workload.id + "-repeated" + extension,
        );
        writeFileSync(
            workload.entry,
            workload.bytes ?? (workload.imports ?? "") + workload.body,
        );
        writeFileSync(
            workload.repeatedEntry,
            repeatedSource(workload.body, workload.imports ?? "", profile),
        );
        workload.inputHashes = Object.fromEntries(
            [
                workload.entry,
                workload.repeatedEntry,
                ...(workload.id === "acorn"
                    ? [join(directory, "acorn.mjs")]
                    : []),
            ].map((file) => [file, hash(readFileSync(file))]),
        );
        delete workload.body;
        delete workload.bytes;
        delete workload.imports;
    }
    return definitions;
}

export function verifyInputs(workloads) {
    if (
        workloads.length !== requiredWorkloads.length ||
        requiredWorkloads.some((id) => !workloads.some((w) => w.id === id))
    )
        throw new Error("Missing required workloads");
    for (const workload of workloads)
        for (const [file, expected] of Object.entries(workload.inputHashes))
            if (hash(readFileSync(file)) !== expected)
                throw new Error(`Mismatched inputs: ${file}`);
}
