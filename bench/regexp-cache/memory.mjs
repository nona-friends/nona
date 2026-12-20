// Single-case smoke probe. The hosted driver reuses the same generator.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, hostTarget } from "../../dist/src/compiler.js";
import { regexpVmCacheSource } from "./experiment.mjs";
import { boundaryWorkload } from "./workload.mjs";
import { retained, syntheticSource } from "./probe.mjs";

const args = process.argv.slice(2);
const [sizeArg, access, layout] = args;
if (args.length !== 3 || !["distinct", "shared"].includes(layout))
    throw new Error(
        "Usage: node bench/regexp-cache/memory.mjs 257 skewed shared",
    );
const size = Number(sizeArg);
const workload = boundaryWorkload(size, access, layout === "shared");
if (hostTarget !== "win32-x64" && hostTarget !== "linux-x64")
    throw new Error("Memory probes require Windows x64 or Linux x64");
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
        const build = compile(
            syntheticSource(regexpVmCacheSource(policy, "memory"), "memory"),
            { fileName: "probe.js", target: hostTarget },
        );
        if (!build.ok) throw new Error(JSON.stringify(build.diagnostics));
        writeFileSync(image, build.image, { mode: 0o700 });
        for (const mode of ["compile", "exec"]) {
            const check =
                mode === "exec"
                    ? workload.trace.reduce((sum, index) => {
                          const { source, flags, subject } =
                              workload.pairs[index];
                          const m = new RegExp(source, flags).exec(subject);
                          return sum + m.index + m[0].length + m[1].length;
                      }, 0)
                    : workload.trace.length;
            const memory = retained((control) => {
                const [receipt, data] = execFileSync(
                    image,
                    [...args, mode, control],
                    { encoding: "utf8", windowsHide: true, timeout: 60000 },
                )
                    .trim()
                    .split(/\r?\n/)
                    .map((line) => JSON.parse(line));
                assert.equal(receipt.check, check);
                return data;
            }, mode === "exec");
            console.log(
                JSON.stringify({
                    policy,
                    size,
                    access,
                    layout,
                    mode,
                    check,
                    ...memory,
                }),
            );
        }
    }
} finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
