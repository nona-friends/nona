import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const request = JSON.parse(readFileSync(process.argv[2], "utf8"));
const { compile } = await import(
    pathToFileURL(join(request.compiler, "dist/src/compiler.js"))
);
try {
    const result = compile(request.source, {
        fileName: request.file,
        module: request.mode === "module",
        scriptPrelude: request.prelude,
        target: process.platform === "win32" ? "win32-x64" : "linux-x64",
    });
    if (result.ok) writeFileSync(request.image, result.image, { mode: 0o755 });
    writeFileSync(
        request.result,
        JSON.stringify(result.ok ? { ok: true } : result),
    );
} catch (error) {
    writeFileSync(
        request.result,
        JSON.stringify({
            ok: false,
            diagnostics: error.diagnostics,
            error: String(error),
        }),
    );
}
