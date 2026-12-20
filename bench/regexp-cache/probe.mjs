import assert from "node:assert/strict";
import { memoryDiagnosticFields as fields } from "../../dist/src/runtime/memory-diagnostics.js";
import { accessPatterns, boundaryWorkload, pairCounts } from "./workload.mjs";

// The host program must have returned from the workload frame before GC.
export function memoryFooter(core, control) {
    return `
const cacheWords=new Uint32Array(${fields.length * 2});
const cacheControl=${control};
const cacheResident=${core}.finishCacheProbe(cacheControl!=="0",cacheControl==="2");
globalThis.__nonaMemoryDiagnostic(cacheWords,3);
if(!${core}.compile) throw new Error("missing core");
console.log(JSON.stringify({control:cacheControl,residentPairs:cacheResident,words:Array.from(cacheWords)}));
`;
}

export function decode({ control, residentPairs, words }, expected) {
    assert.equal(control, expected);
    assert.equal(words.length, fields.length * 2);
    assert.ok(
        Number.isInteger(residentPairs) &&
            residentPairs > 0 &&
            residentPairs <= 256,
    );
    const values = Object.fromEntries(
        fields.map((field, i) => [
            field,
            words[i * 2] + words[i * 2 + 1] * 2 ** 32,
        ]),
    );
    assert.ok(values.allocatedRounded > 0);
    return { residentPairs, values };
}

function difference(a, b) {
    assert.equal(a.residentPairs, b.residentPairs);
    const managed = a.values.allocatedRounded - b.values.allocatedRounded;
    const native = a.values.nativeRequested - b.values.nativeRequested;
    return { managed, native, total: managed + native };
}

export function retained(sample, search = true) {
    const populated = decode(sample("0"), "0");
    const released = decode(sample("1"), "1");
    const detached = search ? decode(sample("2"), "2") : released;
    return {
        populated,
        released,
        detached: search ? detached : undefined,
        cacheOnly: difference(populated, released),
        sharedSearch: difference(released, detached),
        includingSearch: difference(populated, detached),
    };
}

// All cases use the same executable per pass, in fresh processes. Node's
// constructor can defer compilation. It is a reference, not a VM counter.
export function syntheticSource(core, pass) {
    const native = core !== null;
    return `
${native ? "const vm=" + core + ";" : ""}
const args=process.argv.slice(${native ? 1 : 2});
const pairCounts=${JSON.stringify(pairCounts)},accessPatterns=${JSON.stringify(accessPatterns)};
${boundaryWorkload.toString()}
function populate() {
    const {pairs,trace}=boundaryWorkload(Number(args[0]),args[1],args[2]==="shared");
    const exec=args[3]==="exec",re={lastIndex:0};
    let check=0;
    const start=performance.now();
    for (const index of trace) {
        const p=pairs[index];
        if (exec) {
            re.lastIndex=0;
            const m=${native ? "vm.exec(re,p.subject,0,false,p.source,p.flags)" : "new RegExp(p.source,p.flags).exec(p.subject)"};
            if (!m || m[1]!=="abc") throw new Error("capture mismatch");
            check+=m.index+m[0].length+m[1].length;
        } else check+=${native ? "vm.compile(p.source,p.flags).groups" : "Number(new RegExp(p.source,p.flags).source===p.source)"};
    }
    return {check,elapsedMs:performance.now()-start};
}
console.log(JSON.stringify(populate()));
${pass === "memory" ? memoryFooter("vm", "args[4]") : pass === "counts" ? "console.log(JSON.stringify(vm.diagnostics.snapshot()));" : ""}
`;
}
