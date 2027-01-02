// Diagnostic builds only: checked edits of emitted JS, never production sources.
import { lex } from "../../dist/src/frontend/lexer.js";
import { parse } from "../../dist/src/frontend/parser.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hashTree } from "./fixture.mjs";

export function instrumentSource(
    source,
    fileName,
    targets,
    runtimeImport,
    { detailed = false } = {},
) {
    const ast = parse(lex(source, { module: true }), { module: true });
    const edits = [],
        found = new Set();
    const sites = [];
    const insert = (at, text, closing = false) =>
        edits.push({ at, text, closing });
    const textOf = (node) => source.slice(node.span.start, node.span.end);
    function site(kind, node, detail) {
        const key = `${fileName}:${node.span.start}:${kind}`;
        sites.push({
            key,
            kind,
            offset: node.span.start,
            line: source.slice(0, node.span.start).split("\n").length,
            detail,
        });
        return JSON.stringify(key);
    }
    function countBody(body, key) {
        if (source[body.span.start] === "{")
            insert(body.span.start + 1, `__profileCount(${key});`);
        else {
            insert(body.span.start, `{__profileCount(${key});`);
            insert(body.span.end, "}", true);
        }
    }
    function visit(node, owner = null, guards = [], parent = null) {
        if (!node || typeof node !== "object") return;
        const fn =
            node.kind === "Function"
                ? node
                : node.value?.kind === "FunctionExpression" && node.value.method
                  ? node.value
                  : null;
        const name = fn === node ? node.id?.name : node.key?.value;
        // Returns belong to their lexical function, including unprofiled callbacks.
        if (node.kind === "Function" || node.kind === "FunctionExpression") {
            if (node.body !== owner?.body) owner = null;
            guards = [];
        }
        if (fn && name && fn.body) {
            const target = targets[name];
            if (target) {
                const spec =
                    typeof target === "string" ? { phase: target } : target;
                if (fn.async || fn.generator)
                    throw new Error(
                        "Synchronous diagnostic hook required: " + name,
                    );
                if (found.has(name))
                    throw new Error(
                        "Ambiguous diagnostic hook: " + fileName + ":" + name,
                    );
                found.add(name);
                owner = { ...spec, body: fn.body };
                const input = spec.input ?? "undefined";
                if (
                    input !== "undefined" &&
                    !fn.parameters.some((p) => p.name === input)
                )
                    throw new Error(
                        "Diagnostic input parameter missing: " +
                            fileName +
                            ":" +
                            name +
                            ":" +
                            input,
                    );
                // Passes such as versionTypedLoops rebind their IR parameter.
                // Compare the return value with the reference seen at entry.
                const original =
                    input === "undefined" ? "undefined" : "__profileInput";
                edits.push({
                    at: fn.body.span.start + 1,
                    text:
                        (input === "undefined"
                            ? ""
                            : `\n    const __profileInput=${input};`) +
                        `\n    const __profileId=__profileEnter(${JSON.stringify(spec.phase)},${JSON.stringify(spec.category ?? "phase")},${original},${spec.context ?? "undefined"});\n    try {\n` +
                        (spec.scalar
                            ? "if(__profileId>0) { try { __profileDetail(__profileId,diagnoseScalarReplacement(fn)); } catch (__profileDiagnosticError) { __profileReason('diagnostic-failed'); } }\n"
                            : ""),
                });
                if (
                    detailed &&
                    ["backend/elf/writer.js", "backend/pe/writer.js"].includes(
                        fileName,
                    )
                ) {
                    const start = fn.body.body.find(
                        (s) =>
                            s.kind === "Var" &&
                            s.declarations[0]?.id.name === "image",
                    );
                    const end = fn.body.body.at(-1);
                    if (!start || end?.kind !== "Return")
                        throw new Error(
                            "Serialization boundary missing: " + fileName,
                        );
                    insert(
                        start.span.start,
                        'const __profileSerializeId=__profileEnter("serialization","serialization");try{',
                    );
                    insert(
                        end.span.end,
                        "}catch(__profileSerializeError){__profileThrow(__profileSerializeId);throw __profileSerializeError;}finally{__profileExit(__profileSerializeId);}",
                        true,
                    );
                }
                // bootstrap-selfhost replaces compilerFingerprint through its
                // unindented closing brace. Keep injected braces indented.
                edits.push({
                    at: fn.body.span.end - 1,
                    text: `\n    } catch (__profileError) { __profileThrow(__profileId); throw __profileError; } finally { __profileExit(__profileId,${original}); }\n`,
                });
            }
        }
        if (
            detailed &&
            node.kind === "Call" &&
            ["cli.js", "compiler.js", "frontend/commonjs.js"].includes(fileName)
        ) {
            const name =
                node.callee.kind === "Identifier"
                    ? node.callee.name
                    : node.callee.kind === "Member"
                      ? node.callee.property.value
                      : null;
            const phase =
                name === "readFileSync"
                    ? "source-loading"
                    : ["statSync", "realpathSync"].includes(name)
                      ? "filesystem-resolution"
                      : ["writeFileSync", "renameSync", "chmodSync"].includes(
                              name,
                          )
                        ? "output-writing"
                        : null;
            if (phase) {
                insert(
                    node.span.start,
                    `__profileIO(${JSON.stringify(phase)},()=> (`,
                );
                insert(node.span.end, "))", true);
            }
        }
        if (
            detailed &&
            fileName === "ir/inline.js" &&
            node.kind === "Call" &&
            node.callee.kind === "Identifier" &&
            node.callee.name === "optimizeFunction"
        ) {
            const input = textOf(node.arguments[0]);
            if (!["preview", "inlined"].includes(input))
                throw new Error("Inlining optimization boundary changed");
            const phase =
                input === "preview"
                    ? "inline-preview-optimization"
                    : "inline-final-optimization";
            site("optimization-call", node, {
                phase,
                expression: textOf(node),
            });
            insert(
                node.span.start,
                `__profileCall(${JSON.stringify(phase)},"optimization-site",()=> (`,
            );
            insert(node.span.end, `),${input})`, true);
        }
        if (owner && node.kind === "Return" && node.argument) {
            const key = detailed
                ? site("return", node, {
                      expression: textOf(node.argument),
                      guards,
                  })
                : '""';
            insert(node.argument.span.start, "__profileReturn(__profileId,(");
            insert(node.argument.span.end, `),${key})`, true);
        }
        if (owner && detailed && node.kind === "Return" && !node.argument) {
            const key = site("return", node, {
                expression: "undefined",
                guards,
            });
            insert(
                node.span.start,
                `{__profileReturn(__profileId,undefined,${key});`,
            );
            insert(node.span.end, "}", true);
        }
        if (
            detailed &&
            ["For", "ForOf", "ForIn", "While", "DoWhile"].includes(node.kind)
        ) {
            const header = source.slice(node.span.start, node.body.span.start);
            const kind =
                /changed|round|for\s*\(\s*;/.test(header) ||
                node.kind === "DoWhile"
                    ? "rounds"
                    : /operations|\bops\b/.test(header)
                      ? "operation-visits"
                      : /blocks/.test(header)
                        ? "block-visits"
                        : "iterations";
            // The emitter's top-level scans prepare tables consumed by emission.
            // Each scan is a distinct span, including the rope fixed point.
            if (
                fileName === "backend/x64/operations.js" &&
                owner?.phase === "machine-code-function" &&
                parent === owner.body &&
                node.span.start < source.indexOf("const flattenSlot")
            ) {
                insert(
                    node.span.start,
                    `{const __profileLoopId=__profileEnter(${JSON.stringify("prepare:" + node.span.start)},"preparation");try{`,
                );
                insert(
                    node.span.end,
                    "}catch(__profileLoopError){__profileThrow(__profileLoopId);throw __profileLoopError;}finally{__profileExit(__profileLoopId);}}",
                    true,
                );
            }
            countBody(node.body, site(kind, node, header));
        }
        if (
            detailed &&
            node.kind === "Call" &&
            node.callee.kind === "Member" &&
            [
                "map",
                "flatMap",
                "forEach",
                "filter",
                "some",
                "every",
                "reduce",
            ].includes(node.callee.property.value)
        ) {
            const callback = node.arguments[0],
                collection = textOf(node.callee.object);
            if (callback?.kind === "FunctionExpression") {
                const kind = /operations|\bops\b/.test(collection)
                    ? "operation-visits"
                    : /blocks/.test(collection)
                      ? "block-visits"
                      : "callback-visits";
                const key = site(kind, callback, textOf(node.callee));
                const expressionBody =
                    callback.arrow &&
                    callback.body.body.length === 1 &&
                    callback.body.body[0].kind === "Return" &&
                    callback.body.body[0].span.start ===
                        callback.body.span.start;
                if (!expressionBody) countBody(callback.body, key);
                else {
                    insert(
                        callback.body.span.start,
                        `(__profileCount(${key}),(`,
                    );
                    insert(callback.body.span.end, "))", true);
                }
            }
        }
        if (detailed && (node.kind === "Continue" || node.kind === "Break")) {
            const key = site(node.kind.toLowerCase(), node, { guards });
            insert(node.span.start, `{__profileReason(${key});`);
            insert(node.span.end, "}", true);
        }
        for (const [key, value] of Object.entries(node)) {
            if (key === "span" || key === "source" || key === "sourceSpan")
                continue;
            const conditions =
                node.kind === "If" && key === "consequent"
                    ? [...guards, textOf(node.test)]
                    : node.kind === "If" && key === "alternate"
                      ? [...guards, "!(" + textOf(node.test) + ")"]
                      : guards;
            if (Array.isArray(value))
                value.forEach((v) => visit(v, owner, conditions, node));
            else visit(value, owner, conditions, node);
        }
    }
    visit(ast);
    for (const name of Object.keys(targets))
        if (!found.has(name))
            throw new Error(
                "Diagnostic hook missing: " + fileName + ":" + name,
            );
    // Shared boundaries close innermost first and open outermost first.
    for (const edit of edits
        .map((e, i) => ({ ...e, order: e.closing ? -i : i }))
        .sort(
            (a, b) =>
                b.at - a.at ||
                Number(a.closing ?? false) - Number(b.closing ?? false) ||
                b.order - a.order,
        ))
        source = source.slice(0, edit.at) + edit.text + source.slice(edit.at);
    return {
        source:
            `import {profileEnter as __profileEnter,profileExit as __profileExit,profileReturn as __profileReturn,profileThrow as __profileThrow,profileCount as __profileCount,profileReason as __profileReason,profileDetail as __profileDetail,profileIO as __profileIO,profileCall as __profileCall} from ${JSON.stringify(runtimeImport)};\n` +
            source,
        hooks: found.size,
        sites,
    };
}

// Explicit boundaries; a graph's residual time is not labelled parsing or
// resolution. Parsing includes lexer time only through nesting, never twice.
const hooks = {
    "cli.js": { main: "cli" },
    "cache.js": {
        compilerFingerprint: "cache-fingerprint",
        encodeBaseImage: "cache-encode",
        decodeBaseImage: "cache-decode",
        get: "cache-read",
        set: "cache-write",
    },
    "compiler.js": {
        compile: "compile",
        compileToIR: "frontend",
        compileModuleToIR: "module-frontend",
        prunedModuleGraph: "pruning",
    },
    "frontend/node-resolution.js": {
        resolve: "resolution",
        packageEntry: "entry-resolution",
        packageScope: "resolution-scope",
        packageAt: "resolution-package",
    },
    "frontend/commonjs.js": {
        mainSource: "commonjs-entry",
        moduleSource: "commonjs-module",
        program: "commonjs-program",
        analysis: "commonjs-analysis",
        wrapper: "commonjs-wrapper",
    },
    "frontend/modules.js": {
        loadModuleGraph: "module-graph",
        moduleRequests: "reachability-requests",
    },
    "frontend/builtin-pruning.js": {
        pruneBuiltinModules: "builtin-reachability",
    },
    "link.js": { requestLink: "runtime-selection" },
    "frontend/lexer.js": { lex: "lexing" },
    "frontend/parser.js": { parse: "parsing" },
    "frontend/binder.js": { bind: "binding" },
    "ir/lower.js": { lower: "lowering" },
    "backend/x64/codegen.js": { generate: "codegen" },
    "backend/linux/index.js": { linkLinux: "linking" },
    "backend/pe/writer.js": { linkPe: "linking" },
};

const pass = (names, category = "rewrite", input = "fn") =>
    Object.fromEntries(
        names
            .split(" ")
            .map((name) => [name, { phase: name, category, input }]),
    );
// This checked manifest is deliberately revision-specific. Historical #670
// diagnostics keep their original boundaries; --detailed requires current hooks.
export const detailedHooks = {
    "ir/optimize.js": pass("optimizeFunction", "optimization"),
    "ir/copies.js": pass("propagateCopies coalesceMoves"),
    "ir/liveness.js": pass("analyzeLiveness analyzeBlockLiveness", "analysis"),
    "ir/locations.js": pass("assignLocations", "preparation"),
    "ir/initialization.js": {
        ...pass("removeRedundantInitializationChecks"),
        ...pass("analyze", "analysis"),
        ...pass("initializedCaptures", "analysis", "undefined"),
    },
    "ir/constants.js": {
        ...pass("foldConstants"),
        ...pass("candidates upwardExposed reachable", "analysis", "undefined"),
    },
    "ir/control-flow.js": pass("simplifyControlFlow mergeBlocks"),
    "ir/nullish.js": pass("foldNullishTests"),
    "ir/numbers.js": {
        ...pass("markNumericOperations"),
        ...pass("numberStates solveForwardMust", "analysis"),
    },
    "ir/representations.js": {
        ...pass("annotateRepresentations", "rewrite", "input"),
        ...pass("strip", "preparation"),
        ...pass("inductionShape unboxedSlots", "analysis", "undefined"),
    },
    "ir/scalar-replacement.js": {
        ...pass("replaceScalars rewrite rewriteGuarded"),
        replaceScalars: {
            ...pass("replaceScalars").replaceScalars,
            scalar: true,
        },
        ...pass("qualifies guardedFallback everyReadSeesCurrent", "analysis"),
        ...pass("diagnoseScalarReplacement", "diagnostic-analysis"),
    },
    "ir/typed-loops.js": {
        ...pass("versionTypedLoops version"),
        ...pass("naturalLoops analyzeLoop", "analysis"),
    },
    "ir/inline.js": {
        ...pass("inlineDirectCalls", "inlining", "undefined"),
        ...pass("inlineInto", "rewrite", "caller"),
        ...pass("siteCallees", "analysis", "undefined"),
    },
    "backend/x64/operations.js": {
        emitFunction: {
            phase: "machine-code-function",
            category: "emission",
            input: "fn",
        },
    },
    "backend/x64/register-loops.js": pass(
        "planRegisterLoops planLoop",
        "preparation",
    ),
    "backend/x64/preludes.js": {
        lowerRuntimePrelude: {
            phase: "runtime-prelude",
            category: "preparation",
            context: '"<runtime-prelude>"',
        },
    },
    "runtime/index.js": { emitRuntime: "runtime-generation" },
    "backend/elf/writer.js": { linkElf: "elf-layout-and-linking" },
};

export async function instrumentBuild(checkout, { detailed = false } = {}) {
    const root = resolve(checkout, "dist/src");
    const before = hashTree(root);
    // Never decode another revision's binary layout using the tooling layout.
    const memoryPath = resolve(root, "runtime/memory-diagnostics.js");
    const memorySource = existsSync(memoryPath)
        ? readFileSync(memoryPath, "utf8")
        : "";
    const memory = memorySource
        ? await import(
              pathToFileURL(memoryPath).href +
                  "?sha=" +
                  createHash("sha256").update(memorySource).digest("hex")
          )
        : {};
    const required = [
        "managedRequestedTotal",
        "nativeRequestedTotal",
        "managedAllocations",
        "nativeAllocations",
        "builderCopied",
        "finalCopied",
        "gcCollections",
        "managedAccounted",
        "nativeRequested",
        "mapped",
    ];
    const counterMode = memory.memoryDiagnosticCounterMode;
    const supported =
        [4, 7].includes(counterMode) &&
        Array.isArray(memory.memoryDiagnosticFields) &&
        new Set(memory.memoryDiagnosticFields).size ===
            memory.memoryDiagnosticFields.length &&
        required.every((name) => memory.memoryDiagnosticFields.includes(name));
    if (detailed && !supported)
        throw new Error(
            "Measured memory counter protocol does not support detailed diagnostics",
        );
    // Historical coarse diagnostics use host memory gauges, never guessed fields
    // or an unknown snapshot mode (which may perform a heap census).
    const memoryDiagnosticFields = supported
        ? memory.memoryDiagnosticFields
        : [];
    const runtime = resolve(
        dirname(fileURLToPath(import.meta.url)),
        "profile-runtime.mjs",
    );
    const destination = resolve(root, "compiler-profile.js");
    if (existsSync(destination))
        throw new Error("Compiler already instrumented");
    const changes = [];
    // Validate all edits before modifying any file.
    const selected = { ...hooks };
    if (detailed) {
        for (const [file, targets] of Object.entries(detailedHooks))
            selected[file] = { ...selected[file], ...targets };
        selected["compiler.js"].compile = {
            phase: "compile",
            context: "options.fileName",
        };
        selected["compiler.js"].compileToIR = {
            phase: "frontend",
            context: "fileName",
        };
        selected["compiler.js"].compileModuleToIR = {
            phase: "module-frontend",
            context: "fileName",
        };
    }
    for (const [file, targets] of Object.entries(selected)) {
        const path = resolve(root, file);
        const original = readFileSync(path, "utf8");
        let imported = relative(dirname(path), destination).replaceAll(
            "\\",
            "/",
        );
        if (!imported.startsWith(".")) imported = "./" + imported;
        const result = instrumentSource(original, file, targets, imported, {
            detailed,
        });
        changes.push({ path, file, original, ...result });
    }
    const runtimeSource = readFileSync(runtime, "utf8")
        .replace(
            "const nativeFields = [];",
            "const nativeFields = " + JSON.stringify(memoryDiagnosticFields) + ";",
        )
        .replace(
            "const nativeCounterMode = null;",
            `const nativeCounterMode = ${supported ? counterMode : null};`,
        );
    writeFileSync(destination, runtimeSource);
    for (const change of changes) writeFileSync(change.path, change.source);
    const sha = (text) => createHash("sha256").update(text).digest("hex");
    const receipt = {
        schemaVersion: 2,
        detailed,
        memoryDiagnosticFields,
        memoryProtocol: {
            counterMode: supported ? counterMode : null,
            sourceSha256: createHash("sha256")
                .update(memorySource)
                .digest("hex"),
        },
        before,
        after: hashTree(root),
        runtimeSha256: sha(runtimeSource),
        changes: changes.map(({ file, original, source, hooks, sites }) => ({
            file,
            hooks,
            sites,
            beforeSha256: sha(original),
            afterSha256: sha(source),
            original,
            patched: source,
        })),
    };
    writeFileSync(
        resolve(checkout, "diagnostic-patch.json"),
        JSON.stringify(receipt, null, 2),
    );
    return receipt;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
    await instrumentBuild(process.argv[2], {
        detailed: process.argv.includes("--detailed"),
    });
