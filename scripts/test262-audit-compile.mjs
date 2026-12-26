// One bounded subprocess per case. Never execute the resulting program here:
// compilation and native execution have separate deadlines and evidence.
import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { resolve, relative, dirname, join } from "node:path";
import { compile, fileModuleHost } from "../dist/src/compiler.js";
import { agentSources, agentHarness, realmHarness } from "./test262-host.mjs";
import { lex } from "../dist/src/frontend/lexer.js";
import { parse } from "../dist/src/frontend/parser.js";
import {
    inputFailureStatus,
    prepareSource,
    sha256,
} from "./test262-audit-helpers.mjs";

function verifiedInput(load) {
    try {
        return load();
    } catch (error) {
        // A thrown module-host error can become an E_INTERNAL diagnostic.
        // Stop this isolated adapter before the compiler can classify it.
        writeSync(2, String(error?.stack || error) + "\n");
        process.exit(inputFailureStatus);
    }
}

const request = verifiedInput(() =>
    JSON.parse(readFileSync(process.argv[2], "utf8")),
);
const { row, snapshot, filesPath, filesHash, options, token, image, result } =
    request;
const files = verifiedInput(() => {
    const fileManifest = readFileSync(filesPath);
    if (sha256(fileManifest) !== filesHash)
        throw Error("Changed audit input manifest");
    return JSON.parse(fileManifest.toString("utf8"));
});
const read = (path) =>
    verifiedInput(() => {
        const bytes = readFileSync(join(snapshot, path));
        if (sha256(bytes) !== files[path])
            throw Error(`Changed audit input ${path}`);
        return bytes;
    });
const source = read("test/" + row.path);
const text = source.toString("utf8");
const fileName = resolve(snapshot, "test", row.path);
const localPath = (path) => {
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    const local = relative(snapshot, path).replaceAll("\\", "/");
    if (local.startsWith("../") || !Object.hasOwn(files, local))
        return undefined;
    return local;
};
const used = new Set(["test/" + row.path]);
const readText = (path) => {
    used.add(path);
    return read(path).toString("utf8");
};
const moduleHost = {
    ...fileModuleHost,
    read(path) {
        const local = localPath(path);
        return local ? readText(local) : undefined;
    },
    candidates(referrer) {
        const local = localPath(referrer);
        if (!local) return [];
        const source = readText(local),
            directory = dirname(local).replaceAll("\\", "/");
        return Object.keys(files)
            .filter(
                (path) =>
                    path.startsWith(directory + "/") &&
                    dirname(path).replaceAll("\\", "/") === directory &&
                    path.endsWith("_FIXTURE.js") &&
                    source.includes(path.slice(directory.length + 1)),
            )
            .map((path) => "./" + path.slice(directory.length + 1));
    },
};
try {
    const raw = row.variant === "raw";
    const asyncCase = row.metadata.flags.includes("async");
    const parseNegative = row.metadata.negative?.phase === "parse";
    // Harness injection must not displace the source's own directive prologue.
    const ownStrict =
        !raw &&
        !parseNegative &&
        row.variant !== "module" &&
        parse(lex(text)).strict === true;
    const agents = parseNegative ? [] : agentSources(text, true);
    const print = `Object.defineProperty(globalThis,"print",{configurable:true,writable:true,value:function(message){message=String(message);console.log(message==="Test262:AsyncTestComplete"?${JSON.stringify(token + ":done")}:message.indexOf("Test262:AsyncTestFailure:")===0?${JSON.stringify(token + ":async-failure:")}+message:message)}});\n`;
    // Preserve global script/module evaluation: a try/catch around the
    // source would change declaration instantiation and lexical scope.
    const observer =
        row.metadata.negative?.phase === "runtime"
            ? `(function(proc,write,exit){proc.setUncaughtExceptionCaptureCallback(function(error){var type;try{type=error.constructor.name}catch(ignored){type="<unknown>"}write(${JSON.stringify(token + ":throw:")}+type);exit(1)})})(process,console.log,process.exit);\n`
            : "";
    const unavailable = (name) =>
        `(function(write){return function(){write(${JSON.stringify(token + ":adapter:" + name)});throw new EvalError("Unavailable audit host capability")}})(console.log)`;
    const realmHost = realmHarness
        .replace(
            'evalScript:function(){throw new g.SyntaxError("evalScript requires dynamic code")}',
            "evalScript:" + unavailable("evalScript"),
        )
        .replace("gc:function(){}", "gc:" + unavailable("gc"))
        .replace("$262.gc=function(){}", "$262.gc=" + unavailable("gc"));
    const host =
        print +
        "Object.defineProperty(globalThis,'$262',{configurable:true,writable:true,value:{detachArrayBuffer:ArrayBuffer.__nonaDetachInternal,evalScript:" +
        unavailable("evalScript") +
        "}});delete ArrayBuffer.__nonaDetachInternal;\n" +
        realmHost +
        observer;
    const harnessNames =
        raw || parseNegative
            ? []
            : [
                  "assert.js",
                  "sta.js",
                  ...(asyncCase ? ["doneprintHandle.js"] : []),
                  ...row.metadata.includes,
              ];
    const prelude =
        raw || parseNegative
            ? ""
            : host +
              harnessNames
                  .map((name) => readText("harness/" + name))
                  .join("\n") +
              "\n" +
              agentHarness(agents) +
              `\nconsole.log(${JSON.stringify(token + ":ready")});\n`;
    const requestedRealms =
        (text.match(/createRealm\(/g) || []).length +
        harnessNames.reduce(
            (n, name) =>
                n +
                (readText("harness/" + name).match(/createRealm\(/g) || [])
                    .length,
            0,
        );
    if (requestedRealms > 4)
        throw Object.assign(
            new Error("Adapter can preallocate at most four realms"),
            { adapter: true },
        );
    const realms = Math.min(4, requestedRealms);
    const program = prepareSource(source, row.variant, prelude, ownStrict);
    const compiled = compile(program.toString("utf8"), {
        ...options,
        fileName,
        module: row.variant === "module",
        scriptPrelude: row.variant === "module" ? prelude : "",
        moduleHost,
        agents,
        realms: Math.max(0, realms),
    });
    if (compiled.ok) writeFileSync(image, compiled.image, { mode: 0o755 });
    writeFileSync(
        result,
        JSON.stringify({
            ...(compiled.ok ? { ok: true } : compiled),
            entryFile: fileName,
            used: [...used],
            effectiveSourceHash: sha256(program),
            preludeHash: sha256(prelude),
            effectiveStrict: raw
                ? null
                : ownStrict ||
                  row.variant === "strict" ||
                  row.variant === "module",
        }),
    );
} catch (error) {
    writeFileSync(
        result,
        JSON.stringify(
            error.adapter
                ? { adapter: error.message }
                : error.diagnostics
                  ? {
                        ok: false,
                        entryFile: fileName,
                        diagnostics: error.diagnostics.map((d) => ({
                            ...d,
                            file: d.file || fileName,
                        })),
                    }
                  : { error: String(error?.stack || error) },
        ),
    );
}
