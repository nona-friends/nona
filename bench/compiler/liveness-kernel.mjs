// Emit a focused kernel for Node or native execution; this is not a compiler
// cold-build benchmark. Historical algorithms come from an exact source SHA.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import {
    memoryDiagnosticCounterMode,
    memoryDiagnosticFields,
} from "../../dist/src/runtime/memory-diagnostics.js";

const [revision, mode, output, diagnostics] = process.argv.slice(2);
if (
    !(revision === "working-tree" || /^[a-f0-9]{40}$/.test(revision ?? "")) ||
    !["full", "blocks"].includes(mode) ||
    !output ||
    (diagnostics !== undefined && diagnostics !== "--diagnostic")
)
    throw new Error(
        "Usage: node bench/compiler/liveness-kernel.mjs <full-sha|working-tree> <full|blocks> <output.js> [--diagnostic]",
    );
const algorithm =
    revision === "working-tree"
        ? readFileSync("src/ir/liveness.ts", "utf8")
        : execFileSync("git", ["show", `${revision}:src/ir/liveness.ts`], {
              encoding: "utf8",
              windowsHide: true,
          });
const fixture = readFileSync(
    new URL(
        "../../tests/fixtures/selfhost-regexp-run-ir.json",
        import.meta.url,
    ),
    "utf8",
);
const emitted = stripTypeScriptTypes(algorithm)
    .replace(/^import type .*;\r?\n/gm, "")
    .replace(/^export /gm, "");
const counterFields = [
    "managedRequestedTotal",
    "nativeRequestedTotal",
    "managedAllocations",
    "nativeAllocations",
    "gcCollections",
];
const indexes = counterFields.map((name) => {
    const index = memoryDiagnosticFields.indexOf(name);
    if (index < 0) throw new Error(`Missing memory counter ${name}`);
    return index * 2;
});
const source = `(function(){
${emitted}
const fn=JSON.parse(${JSON.stringify(fixture)});
const samples=[],allocations=[];
const diagnostic=${Boolean(diagnostics)};
const startWords=new Uint32Array(${memoryDiagnosticFields.length * 2}),endWords=new Uint32Array(${memoryDiagnosticFields.length * 2});
if(diagnostic&&typeof globalThis.__nonaMemoryDiagnostic!=='function')throw new Error('Enable NONA_MEMORY_DIAGNOSTICS when compiling this diagnostic kernel');
let boundaries='';
for(let repetition=0;repetition<5;repetition++){
 if(diagnostic)globalThis.__nonaMemoryDiagnostic(startWords,${memoryDiagnosticCounterMode});
 const start=Date.now();
 const result=${mode === "full" ? "analyzeLiveness" : "analyzeBlockLiveness"}(fn);
 const elapsed=Date.now()-start;
 if(diagnostic)globalThis.__nonaMemoryDiagnostic(endWords,${memoryDiagnosticCounterMode});
 else samples.push(elapsed);
 if(diagnostic){
  const row={};let at=0;
  for(const index of ${JSON.stringify(indexes)}){
   row[${JSON.stringify(counterFields)}[at++]]=(endWords[index]+endWords[index+1]*4294967296)-(startWords[index]+startWords[index+1]*4294967296);
  }
  allocations.push(row);
 }
 let text='';
 for(const block of fn.blocks){const info=result.get(block.id);text+=block.id+':'+[...info.liveIn].join(',')+';'+[...info.liveOut].join(',')+'\\n';}
 if(repetition>0&&text!==boundaries)throw new Error('unstable boundaries');
 boundaries=text;
}
console.log(JSON.stringify({mode:${JSON.stringify(mode)},diagnostic,id:fn.id,name:fn.name,blocks:fn.blocks.length,operations:fn.blocks.reduce((n,b)=>n+b.operations.length,0),slots:fn.slotCount,samplesMs:samples,allocations}));
console.log(boundaries);
})();`;
writeFileSync(output, source);
const hash = (text) => createHash("sha256").update(text).digest("hex");
console.log(
    JSON.stringify({
        revision,
        mode,
        diagnostic: Boolean(diagnostics),
        output,
        algorithmSha256: hash(algorithm),
        fixtureSha256: hash(fixture),
        sourceSha256: hash(source),
    }),
);
