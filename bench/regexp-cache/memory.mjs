// Run one boundary case per invocation. All controls for one policy use
// the same executable in fresh processes, with equal-length arguments.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, hostTarget } from "../../dist/src/compiler.js";
import { memoryDiagnosticFields as fields } from "../../dist/src/runtime/memory-diagnostics.js";
import { regexpVmCacheSource } from "../../dist/src/runtime/regexp-vm-source.js";
import { accessPatterns, boundaryWorkload, pairCounts } from "./workload.mjs";

const [sizeArg, access, layout] = process.argv.slice(2);
if (process.argv.length !== 5 || !["distinct", "shared"].includes(layout))
    throw new Error(
        "Usage: node bench/regexp-cache/memory.mjs 257 skewed shared",
    );
const size = Number(sizeArg),
    shared = layout === "shared";
const workload = boundaryWorkload(size, access, shared);
if (hostTarget !== "win32-x64" && hostTarget !== "linux-x64")
    throw new Error("Memory probes require Windows x64 or Linux x64");

// Generate the inputs dynamically inside a returning frame. Embedding a
// JSON literal for the pairs would make all the source strings static.
function program(policy) {
    return `
const vm=${regexpVmCacheSource(policy, "memory")};
const pairCounts=${JSON.stringify(pairCounts)},accessPatterns=${JSON.stringify(accessPatterns)};
${boundaryWorkload.toString()}
function populate(exec) {
    const {pairs,trace}=boundaryWorkload(${size},${JSON.stringify(access)},${shared});
    const re={lastIndex:0};
    let check=0;
    for (const index of trace) {
        const p=pairs[index];
        if (exec) {
            re.lastIndex=0;
            const m=vm.exec(re,p.subject,0,false,p.source,p.flags);
            if (!m || m[1]!=="abc") throw new Error("capture mismatch");
            check+=m.index+m[0].length+m[1].length;
        } else check+=vm.compile(p.source,p.flags).groups;
    }
    return check;
}
const out=new Uint32Array(${fields.length * 2});
const check=populate(process.argv[1]==="1");
const control=process.argv[2];
const residentPairs=vm.finishCacheProbe(control!=="0",control==="2");
globalThis.__nonaMemoryDiagnostic(out,3);
// Keep the same core alive even in the released control.
if (!vm.compile) throw new Error("missing core");
console.log(JSON.stringify({control,check,residentPairs,words:Array.from(out)}));
`;
}

function sample(image, exec, control, expected) {
    const result = JSON.parse(
        execFileSync(image, [exec ? "1" : "0", control], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60000,
        }),
    );
    assert.equal(result.control, control);
    assert.equal(result.check, expected);
    assert.equal(result.words.length, fields.length * 2);
    const values = Object.fromEntries(
        fields.map((field, i) => [
            field,
            result.words[i * 2] + result.words[i * 2 + 1] * 2 ** 32,
        ]),
    );
    assert.ok(values.allocatedRounded > 0);
    return { residentPairs: result.residentPairs, values };
}

function difference(a, b) {
    assert.equal(a.residentPairs, b.residentPairs);
    const managed = a.values.allocatedRounded - b.values.allocatedRounded;
    const native = a.values.nativeRequested - b.values.nativeRequested;
    return { managed, native, total: managed + native };
}

const work = fileURLToPath(new URL("../../work/", import.meta.url));
mkdirSync(work, { recursive: true });
const dir = mkdtempSync(join(work, "regexp-cache-"));
process.env.NONA_MEMORY_DIAGNOSTICS = "1";
try {
    for (const policy of ["clear", "protect"]) {
        const image = join(
            dir,
            policy + (process.platform === "win32" ? ".exe" : ""),
        );
        const build = compile(program(policy), {
            fileName: "probe.js",
            target: hostTarget,
        });
        if (!build.ok) throw new Error(JSON.stringify(build.diagnostics));
        writeFileSync(image, build.image, { mode: 0o700 });
        for (const exec of [false, true]) {
            const expected = exec
                ? workload.trace.reduce((sum, index) => {
                      const { source, flags, subject } = workload.pairs[index];
                      const m = new RegExp(source, flags).exec(subject);
                      return sum + m.index + m[0].length + m[1].length;
                  }, 0)
                : workload.trace.length;
            const populated = sample(image, exec, "0", expected);
            const released = sample(image, exec, "1", expected);
            const detached = exec
                ? sample(image, exec, "2", expected)
                : released;
            assert.ok(
                populated.residentPairs > 0 && populated.residentPairs <= 256,
            );
            console.log(
                JSON.stringify({
                    policy,
                    size,
                    access,
                    layout,
                    mode: exec ? "exec" : "compile",
                    check: expected,
                    populated,
                    released,
                    detached: exec ? detached : undefined,
                    cacheOnly: difference(populated, released),
                    sharedSearch: difference(released, detached),
                    includingSearch: difference(populated, detached),
                }),
            );
        }
    }
} finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
