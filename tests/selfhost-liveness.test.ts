import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runOnHost } from "./helpers/host.js";
import { spawnSync } from "node:child_process";

// This fixture is Nona's own lowered RegExp VM function, captured while
// bootstrapping the compiler. No external implementation is embedded here.
const fixture = readFileSync(
    new URL(
        "../../tests/fixtures/selfhost-regexp-run-ir.json",
        import.meta.url,
    ),
    "utf8",
);
const algorithms = ["liveness", "copies"]
    .map((name) =>
        readFileSync(new URL(`../src/ir/${name}.js`, import.meta.url), "utf8")
            .replace(/^import .*;\r?\n/gm, "")
            .replace(/^export /gm, ""),
    )
    .join("\n");
const source = `(function(){
${algorithms}
const fn=JSON.parse(${JSON.stringify(fixture)});
const sets=analyzeLiveness(fn);
const boundaries=analyzeBlockLiveness(fn);
for(const block of fn.blocks){
 const info=sets.get(block.id);
 const boundary=boundaries.get(block.id);
 if([...info.liveIn].join(',')!==[...boundary.liveIn].join(',')||[...info.liveOut].join(',')!==[...boundary.liveOut].join(','))throw new Error('boundary mismatch '+block.id);
 console.log(block.id,[...info.liveIn].sort((a,b)=>a-b).join(','),[...info.liveOut].sort((a,b)=>a-b).join(','));
}
const optimized=propagateCopies(fn);
const block=optimized.blocks.find(block=>block.id===171);
console.log('copy32',block.operations.some(op=>op.kind==='copy'&&op.dest===32&&op.source===709));
})();`;

test("collection index growth preserves delete and reinsert semantics", () => {
    const program = `
 for(const collection of [new Set(),new Map()]){
  for(let value=0;value<70;value++){
   if(collection instanceof Map)collection.set(value,value);else collection.add(value);
  }
  for(let value=0;value<70;value++){
   if(!collection.delete(value)||collection.has(value))throw new Error('stale key '+value);
   if(collection instanceof Map)collection.set(value,value+1);else collection.add(value);
   if(!collection.has(value)||collection.size!==70)throw new Error('missing key '+value);
  }
  console.log(collection.size,[...collection.keys()].join(','));
 }`;
    const oracle = spawnSync(process.execPath, ["-"], {
        input: program,
        encoding: "utf8",
        timeout: 10_000,
        windowsHide: true,
    });
    assert.equal(oracle.status, 0, oracle.stderr);
    const native = runOnHost(program);
    assert.equal(native.status, 0, String(native.error ?? native.stderr));
    assert.equal(native.stdout, oracle.stdout);
});

test("self-hosted liveness agrees with Node on the RegExp VM control-flow graph", () => {
    // Feed the captured graph over stdin: it exceeds Windows' command-line limit.
    const oracle = spawnSync(process.execPath, ["-"], {
        input: source,
        encoding: "utf8",
        timeout: 10_000,
        windowsHide: true,
    });
    assert.equal(oracle.status, 0, String(oracle.error ?? oracle.stderr));
    assert.match(oracle.stdout, /copy32 true\n$/);
    // The bootstrap uses the normal collector; stressing this complete fixed
    // point creates many work sets and exceeds the host helper timeout.
    const native = runOnHost(source, { gcStress: false });
    assert.equal(native.status, 0, String(native.error ?? native.stderr));
    const actual = native.stdout.split("\n"),
        expected = oracle.stdout.split("\n");
    assert.equal(actual.length, expected.length);
    const differences = expected.flatMap((line, index) =>
        actual[index] === line
            ? []
            : [`Row ${index}\nNative ${actual[index]}\nNode ${line}`],
    );
    assert.equal(differences.join("\n"), "");
});
