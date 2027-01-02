// One bounded subprocess per case. Never execute the resulting program here:
// compilation and native execution have separate deadlines and evidence.
import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { resolve, relative, dirname, join } from "node:path";
import { compile, fileModuleHost } from "../dist/src/compiler.js";
import {
    agentSources,
    agentHarness,
    makeRealmHarness,
} from "./test262-host.mjs";
import { lex } from "../dist/src/frontend/lexer.js";
import { parse } from "../dist/src/frontend/parser.js";
import {
    auditHarness,
    instrumentedInputHash,
} from "./test262-audit-outcomes.mjs";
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

const requestBytes = verifiedInput(() => readFileSync(process.argv[2]));
const request = verifiedInput(() => JSON.parse(requestBytes.toString("utf8")));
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
let prepared = false;
try {
    const raw = row.variant === "raw";
    const isModule = row.variant === "module";
    const parseNegative = row.metadata.negative?.phase === "parse";
    // Harness injection must not displace the source's own directive prologue.
    const ownStrict =
        !raw && !parseNegative && !isModule && parse(lex(text)).strict === true;
    const entry = isModule ? { fileName, moduleHost } : undefined;
    // The selected variant can be strict even without an onlyStrict flag.
    // Use the runner's actual script prefix, without the host declarations.
    const agents = parseNegative
        ? []
        : agentSources(
              prepareSource(source, row.variant, "", ownStrict).toString(),
              true,
              entry,
          );
    // A test or include may leave stdout mid-line. console.log supplies only
    // the trailing newline, so start every audit record on its own line.
    const marker = (suffix) => JSON.stringify("\n" + token + ":" + suffix);
    // Even for modules the prelude is a classic script. Its top-level this
    // still names the global object if a hoisted declaration replaced globalThis.
    const print = `Object.defineProperty(this,"print",{configurable:true,writable:true,value:function(message){message=String(message);console.log(message==="Test262:AsyncTestComplete"?${marker("done")}:message.indexOf("Test262:AsyncTestFailure:")===0?${marker("async-failure:")}+message:message)}});\n`;
    // Preserve global script/module evaluation: a try/catch around the
    // source would change declaration instantiation and lexical scope.
    const observer =
        row.metadata.negative?.phase === "runtime"
            ? `(function(proc,write,exit){proc.setUncaughtExceptionCaptureCallback(function(error){var type;try{type=error.constructor.name}catch(ignored){type="<unknown>"}write(${marker("throw:")}+type);exit(1)})})(process,console.log,process.exit);\n`
            : "";
    const unavailable = (name) =>
        `(function(write){return function(){write(${marker("adapter:" + name)});throw new EvalError("Unavailable audit host capability")}})(console.log)`;
    const harness = auditHarness(row).map((name) =>
        readText("harness/" + name),
    );
    const realms = [text, ...harness].reduce(
        (n, part) => n + (part.match(/createRealm\(/g) || []).length,
        0,
    );
    if (realms > 4)
        throw Object.assign(
            new Error("Adapter can preallocate at most four realms"),
            { adapter: true },
        );
    // A script var $262 already owns a writable, nonconfigurable property
    // when the combined prelude and test start executing.
    const host =
        print +
        "Object.defineProperty(this,'$262',{configurable:!('$262' in this),writable:true,value:{detachArrayBuffer:ArrayBuffer.__nonaDetachInternal,evalScript:" +
        unavailable("evalScript") +
        "}});delete ArrayBuffer.__nonaDetachInternal;\n" +
        makeRealmHarness(realms, unavailable) +
        observer;
    const prelude =
        raw || parseNegative
            ? ""
            : host +
              agentHarness(agents, unavailable) +
              harness.join("\n") +
              `\nconsole.log(${marker("ready")});\n`;
    const program = prepareSource(source, row.variant, prelude, ownStrict);
    prepared = true;
    const compiled = compile(program.toString("utf8"), {
        ...options,
        fileName,
        module: isModule,
        scriptPrelude: isModule ? prelude : "",
        moduleHost,
        agents,
        realms,
    });
    if (compiled.ok) writeFileSync(image, compiled.image, { mode: 0o755 });
    const evidence = {
        ...(compiled.ok ? { ok: true } : compiled),
        entryFile: fileName,
        used: [...used],
        effectiveSourceHash: sha256(program),
        preludeHash: sha256(prelude),
        effectiveStrict: raw
            ? null
            : ownStrict || row.variant === "strict" || isModule,
    };
    if (!raw && !parseNegative) {
        evidence.ownStrict = ownStrict;
        evidence.requestHash = sha256(requestBytes);
        evidence.inputHash = instrumentedInputHash(
            token,
            request.attempt,
            evidence,
        );
    }
    writeFileSync(result, JSON.stringify(evidence));
} catch (error) {
    writeFileSync(
        result,
        JSON.stringify(
            error.adapter
                ? { adapter: error.message }
                : !prepared && error.diagnostics
                  ? {
                        ok: false,
                        stage: "preparation",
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
