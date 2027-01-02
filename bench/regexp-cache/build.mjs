// One compiler process per image. Only diagnostic fixtures intercept the
// pinned compiler's prelude factory. No edits to either checkout or fixture.
import { readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { replaceOnce } from "../../scripts/string-profile-instrument.mjs";
import { memoryFooter, syntheticSource } from "./probe.mjs";

const [dist, input, output, policy, pass] = process.argv.slice(2);
if (
    !["clear", "protect"].includes(policy) ||
    !["timing", "counts", "memory"].includes(pass)
)
    throw new Error("Unknown cache image");
const moduleUrl = (file) => pathToFileURL(resolve(dist, "src", file)).href;
const vm = moduleUrl("runtime/regexp-vm-source.js");
const synthetic = input === "synthetic";
const diagnostic = pass !== "timing";
if (pass === "memory") process.env.NONA_MEMORY_DIAGNOSTICS = "1";
if (!synthetic && diagnostic) {
    registerHooks({
        load(url, context, next) {
            const result = next(url, context);
            if (url !== vm) return result;
            let source = replaceOnce(
                result.source.toString(),
                "return vmPrelude(link, false);",
                `return vmPrelude(link, ${pass === "counts"}) + "\\nglobalThis.__cacheProbeCore=function(){return __nonaRegexpVm.core};";`,
            );
            if (pass === "memory")
                source = replaceOnce(
                    source,
                    "vmCore(link, diagnostics)",
                    "vmCore(link, false, true)",
                );
            return { ...result, source };
        },
    });
}
const { compile, hostTarget } = await import(moduleUrl("compiler.js"));
const engine = await import(vm);
let source;
if (synthetic) {
    const core =
        pass === "timing" && policy === "clear"
            ? engine.regexpVmSource
            : engine.regexpVmCacheSource(policy, pass);
    source = syntheticSource(core, pass);
} else {
    source = readFileSync(input, "utf8");
    if (diagnostic) {
        source +=
            "\n;" +
            (pass === "counts"
                ? "console.log(JSON.stringify(globalThis.__cacheProbeCore().diagnostics.snapshot()));"
                : memoryFooter(
                      "globalThis.__cacheProbeCore()",
                      "process.argv[1]",
                  ));
    }
}
const result = compile(source, {
    fileName: synthetic ? "boundary.js" : input,
    module: input.endsWith(".mjs"),
    target: hostTarget,
    ...(policy === "protect" ? { regexpCache: policy } : {}),
});
if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
writeFileSync(output, result.image, { mode: 0o700 });
