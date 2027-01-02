import type { ReadCacheOptions } from "./runtime/read-cache-layout.js";
import type { Diagnostic } from "./diagnostics.js";
import { lowerDynamicFunctions } from "./frontend/dynamic-functions.js";
import { lowerLiteralEval } from "./frontend/eval-aot.js";
import { CompileError, inPhase, internalError } from "./diagnostics.js";
import { parseSource, type FrontendCache } from "./frontend/parse-cache.js";
import { bind } from "./frontend/binder.js";
import { lower, type LowerOptions } from "./ir/lower.js";
import type { OptimizationIdentity } from "./ir/stage-cache.js";
import type { FfiDeclarationIR, ModuleIR } from "./ir/model.js";
import { checkFfiNames } from "./ffi.js";
import type { Program } from "./frontend/ast.js";
import { generate } from "./backend/x64/codegen.js";
import type {
    BaseImageEvent,
    BaseImageCache,
} from "./backend/x64/base-image.js";
import { linkPe } from "./backend/pe/writer.js";
import {
    iconResources,
    manifestResource,
    versionResource,
    defaultManifest,
    type VersionInfo,
    type PeResource,
} from "./backend/pe/resources.js";
import { linkWindowsArm64 } from "./backend/arm64/windows.js";
import { linkDarwin } from "./backend/darwin/index.js";
import { linkLinux } from "./backend/linux/index.js";
import { linkBsd } from "./backend/bsd/index.js";
import {
    loadModuleGraph,
    moduleRequests,
    builtinModuleRequests,
    resolveRelative,
    type ModuleHost,
    type ModuleRecord,
} from "./frontend/modules.js";
import { readFileSync, statSync, realpathSync } from "node:fs";
import {
    NodeModuleHost,
    hostFileSystem,
    hasModuleSyntax,
    type FileReadObserver,
} from "./frontend/commonjs.js";
import {
    withBuiltinModules,
    builtinSpecifiers,
} from "./frontend/builtin-modules.js";
import { resolve as resolvePath } from "node:path";
import { pruneBuiltinModules } from "./frontend/builtin-pruning.js";
import { collectSourceUsage, setRegExpValidator } from "./frontend/lexer.js";
import { validateRegExp } from "./regexp-validator.js";
import {
    fullRuntimeLink,
    linkReport,
    requestLink,
    requiredSyntaxParts,
    runtimePartNames,
    type LinkedPart,
} from "./link.js";
import {
    detectHostTarget,
    getTarget,
    supportedNativeTargets,
    requireHostTarget,
    type Target,
    type TargetDescriptor,
} from "./target.js";
import { withNativeTarget } from "./backend/machine/context.js";
// RegExp literals are checked with the runtime's pattern compiler.
setRegExpValidator(validateRegExp);
/** A module path as a coverage URL: absolute paths become file:// URLs, others are kept (built-in modules). */
function scriptUrl(path: string): string | undefined {
    if (path.startsWith("/")) return "file://" + encodeURI(path);
    if (/^[A-Za-z]:[\\/]/.test(path))
        return "file:///" + encodeURI(path.replace(/\\/g, "/"));
    return undefined;
}

export type { Target } from "./target.js";
/** The native target of the machine running the compiler (used by tests that compile to IR only). */
export const hostTarget = detectHostTarget();
export interface CompileOptions {
    /** Effective additional assumptions for optimized IR. Implements no PGO. */
    optimizationIdentity?: Omit<OptimizationIdentity, "target">;
    /** Opt-in persistent frontend/IR stages; supplied separately from the runtime base cache. */
    frontendCache?: FrontendCache;
    /** Opt-in application fragments; no implicit disk dependency for embedders. */
    emissionCache?: FrontendCache;
    onBaseImage?: (event: BaseImageEvent) => void;
    /** Own-read cache diagnostics and capacity controls (#715). */ propertyCache?: ReadCacheOptions;
    fileName: string;
    target: Target | undefined;
    /** PE subsystem (win32-x64 only). */ subsystem?: "console" | "windows";
    /** Win32 resources (win32-x64 only): .ico bytes, manifest XML, version information. */ icon?: Uint8Array;
    manifest?: string;
    versionInfo?: VersionInfo;
    unhandledRejections?: "throw" | "ignore";
    module?: boolean;
    moduleHost?: ModuleHost;
    /** Observe successful disk reads by the default Node host (native paths, excluding virtual modules and entry overrides). */
    onReadFile?: FileReadObserver;
    scriptPrelude?: string;
    realms?: number;
    agents?: string[];
    /** Link the whole runtime, including parts the program does not appear to use (the RegExp engine, Unicode tables). */ fullRuntime?: boolean;
    /** Also link these optional parts (names from runtimePartNames in src/link.ts), for a program that reaches them only through names built at run time. */ link?: readonly string[];
    /** Return the linked optional parts and why each was linked as `linked`. */ reportLink?: boolean;
    /** A store that keeps the compiled runtime and preludes between processes (see fileBaseImageCache in src/cache.ts). */ baseCache?: BaseImageCache;
    /** Count every call by target and print the counts to stderr when the program ends. */ callStats?: boolean;
    /** Write opt-in native GC events to this path at process exit. */ gcProfile?: string;
    /** Tests: collect garbage on every allocation and poison freed cells, so a missing GC root fails at once. */ gcStress?: boolean;
    /** Write V8-format per-function coverage to `directory` when the program ends; `url` names the program's script (file:// URL). */ coverage?: {
        directory: string;
        url: string;
    };
    /** Return the x86-64 assembly of the program's own functions (not the runtime) as `assembly`; x86-64 targets only. */ printAsm?: boolean;
    /** Extra package.json `exports`/`imports` conditions, tried before Nona's own ("nona", "node", "import"/"require", "default"). */
    conditions?: readonly string[];
}
/** $262 inside an agent thread (Test262 host API subset). */
const agentHarness =
    "var $262={agent:{receiveBroadcast:function(callback){__nonaAgentReceiveBroadcast(callback)},report:function(value){__nonaAgentReport(String(value))},leaving:function(){},sleep:function(ms){__nonaAgentSleep(ms)},monotonicNow:function(){return Date.now()}}};\n";
/** Canonical '/'-rooted module path for a host file name. */
export function modulePath(fileName: string): string {
    const absolute = resolvePath(fileName).replaceAll("\\", "/");
    return absolute.startsWith("/") ? absolute : "/" + absolute;
}
/** Whether script source uses import/export declarations or import.meta (then it is compiled as an ES module). */
function entryHasModuleSyntax(source: string, cache?: FrontendCache): boolean {
    if (!/\b(import|export)\b/.test(source)) return false;
    try {
        return hasModuleSyntax(parseSource(source, true, cache));
    } catch {
        return false;
    }
}
/** A host with relative specifiers only: files next to the referrer, read as ES modules. */
export const fileModuleHost: ModuleHost = {
    resolve: (specifier, referrer) => resolveRelative(specifier, referrer),
    read: (path) => {
        try {
            return readFileSync(
                /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path,
                "utf8",
            );
        } catch {
            return undefined;
        }
    },
};
/**
 * The default host: Node.js resolution over the real file system (node_modules,
 * package.json exports/imports/main/type), CommonJS and JSON modules
 * (src/frontend/commonjs.ts). The entry's own text may differ from the file
 * on disk (or the file may not exist), so it is passed in.
 */
export function nodeModuleHost(
    target: Target,
    entry?: { fileName: string; source: string },
    conditions?: readonly string[],
    onReadFile?: FileReadObserver,
    frontendCache?: FrontendCache,
): NodeModuleHost {
    const builtins = builtinSpecifiers(target);
    return new NodeModuleHost(
        hostFileSystem({ readFileSync, statSync, realpathSync }, onReadFile),
        {
            frontendCache,
            isBuiltin: (specifier) => builtins.has(specifier),
            ...(entry
                ? {
                      overrides: new Map([
                          [modulePath(entry.fileName), entry.source],
                      ]),
                  }
                : {}),
            ...(conditions?.length ? { conditions } : {}),
        },
    );
}
/**
 * Prunes the built-in modules of a loaded graph (src/frontend/builtin-pruning.ts);
 * the modules at `requested` paths are requested by the script and kept whole.
 * NONA_NO_BUILTIN_PRUNING=1 keeps every built-in whole, to measure the effect.
 */
function prunedModuleGraph(
    records: ModuleRecord[],
    requested: (string | undefined)[],
): ModuleRecord[] {
    pruneBuiltinModules(records, {
        fullDemand: records
            .filter((record) => requested.includes(record.path))
            .map((record) => record.index),
        disabled: !!process.env.NONA_NO_BUILTIN_PRUNING,
    });
    return records;
}
/** Frontend and lowering for a module graph rooted at the entry source. */
export function compileModuleToIR(
    source: string,
    fileName: string,
    host?: ModuleHost,
    scriptPrelude = "",
    target: Target = requireHostTarget(),
    lowering: LowerOptions = { inline: true },
    frontendCache: FrontendCache | undefined = host?.frontendCache,
): ModuleIR {
    lowering = irLoweringOptions(lowering, target, frontendCache);
    host ??= nodeModuleHost(
        target,
        { fileName, source },
        undefined,
        undefined,
        frontendCache,
    );
    // The entry's createRequire table, as for the modules it imports.
    if (host instanceof NodeModuleHost)
        source = host.moduleSource(modulePath(fileName), source);
    host = withBuiltinModules(host, target, frontendCache);
    // An optional classic script (such as a test harness) runs before the graph.
    const script = inPhase("dynamic-functions", () =>
        lowerDynamicFunctions(
            inPhase("parse", () =>
                parseSource(scriptPrelude, false, frontendCache),
            ),
        ),
    );
    const entry = modulePath(fileName),
        scriptRequests = builtinModuleRequests(script, host);
    const records = inPhase("module-graph", () =>
        prunedModuleGraph(
            loadModuleGraph(entry, source, host, scriptRequests, {
                deferBuiltinUsage: true,
            }),
            scriptRequests.map((specifier) => host.resolve(specifier, entry)),
        ),
    );
    const main: Program = { ...script, module: true, source: scriptPrelude };
    const bound = inPhase("bind", () => bind(main, records, frontendCache));
    return {
        ...inPhase("lower", () => lower(bound, lowering)),
        runtimePrelude: true,
    };
}
export type CompileResult =
    | {
          ok: true;
          image: Uint8Array;
          imports: string[];
          /** With printAsm: the program's functions as assembly text. */ assembly?: string;
          /** With reportLink: the linked optional runtime parts and why. */ linked?: LinkedPart[];
      }
    | { ok: false; diagnostics: Diagnostic[] };
/** Target-independent ECMAScript frontend and IR lowering. Native targets share this path. */
export function compileToIR(
    source: string,
    fileName?: string,
    host?: ModuleHost,
    target: Target = requireHostTarget(),
    lowering: LowerOptions = { inline: true },
    frontendCache: FrontendCache | undefined = host?.frontendCache,
): ModuleIR {
    lowering = irLoweringOptions(lowering, target, frontendCache);
    // A script entry that is CommonJS (or an ES module by its syntax) is
    // compiled as the module graph it starts.
    if (
        fileName !== undefined &&
        (host === undefined || host instanceof NodeModuleHost)
    ) {
        const node =
                host ??
                nodeModuleHost(
                    target,
                    { fileName, source },
                    undefined,
                    undefined,
                    frontendCache,
                ),
            path = modulePath(fileName);
        const format = node.format(path);
        if (format === "commonjs" || format === "json")
            return compileModuleToIR(
                node.mainSource(path),
                fileName,
                node,
                "",
                target,
                lowering,
                frontendCache,
            );
        if (
            format === "module" &&
            (fileName.endsWith(".mjs") ||
                entryHasModuleSyntax(source, frontendCache))
        )
            return compileModuleToIR(
                source,
                fileName,
                node,
                "",
                target,
                lowering,
                frontendCache,
            );
        host = node;
    }
    host = withBuiltinModules(host ?? fileModuleHost, target, frontendCache);
    const parsed = inPhase("parse", () =>
        parseSource(source, false, frontendCache),
    );
    const script = inPhase("eval", () =>
        lowerLiteralEval(
            inPhase("dynamic-functions", () => lowerDynamicFunctions(parsed)),
        ),
    );
    const requests =
        fileName === undefined
            ? undefined
            : inPhase("module-requests", () => moduleRequests(script));
    const dynamic = [
        ...(requests === undefined
            ? []
            : [
                  ...requests.dynamic,
                  ...(requests.computed
                      ? (host.candidates?.(modulePath(fileName!)) ?? [])
                      : []),
              ]),
        ...builtinModuleRequests(script, host),
    ].filter((s, i, all) => all.indexOf(s) === i);
    if (!dynamic.length) {
        const bound = inPhase("bind", () => bind(script));
        return {
            ...inPhase("lower", () => lower(bound, lowering)),
            runtimePrelude: true,
        };
    }
    // Scripts may import() modules; the statically named targets are compiled in.
    const path = modulePath(fileName ?? "builtin-script.js"),
        records = inPhase("module-graph", () =>
            prunedModuleGraph(
                loadModuleGraph(path, null, host, dynamic, {
                    deferBuiltinUsage: true,
                }),
                dynamic.map((specifier) => host.resolve(specifier, path)),
            ),
        );
    const scriptRequests = dynamic.flatMap((specifier) => {
        const resolved = host.resolve(specifier, path),
            index = records.findIndex((record) => record.path === resolved);
        return index < 0 ? [] : [[specifier, index] as [string, number]];
    });
    const bound = inPhase("bind", () =>
        bind(
            { ...script, scriptPath: path, scriptRequests },
            records,
            frontendCache,
        ),
    );
    return {
        ...inPhase("lower", () => lower(bound, lowering)),
        runtimePrelude: true,
    };
}
/** Lowering is target independent. Optimized entries reserve the effective
 * backend/ABI identity; compiler build fingerprints cover ABI implementation.
 */
function irLoweringOptions(
    options: LowerOptions,
    target: Target,
    cache?: FrontendCache,
): LowerOptions {
    return {
        ...options,
        cache: cache ?? options.cache,
        optimizationIdentity: {
            ...options.optimizationIdentity,
            target,
            runtimeABI:
                options.optimizationIdentity?.runtimeABI ?? "nona-native-v1",
        },
    };
}
/** PE resources from compile options; a GUI program gets a default manifest. */
/**
 * Select each declaration's library for the target and check that the target
 * can call it: Windows images import DLLs, Linux and macOS images link shared
 * libraries, and every non-Windows target has raw system calls (BSD only those).
 */
function resolveFfiTargets(
    declarations: readonly FfiDeclarationIR[],
    descriptor: TargetDescriptor,
    fileName: string,
): FfiDeclarationIR[] {
    const diagnostics: Diagnostic[] = [];
    const resolved = declarations.map((d) => {
        const fail = (code: "E_FFI_TARGET" | "E_FFI_STATIC", message: string) =>
            diagnostics.push({ code, file: fileName, span: d.span, message });
        if (d.dll === "syscall") {
            if (descriptor.os === "win32")
                fail(
                    "E_FFI_TARGET",
                    `System call declaration ${d.name} requires a Linux, Darwin or BSD target`,
                );
            return d;
        }
        let dll = d.dll;
        if (d.libraries) {
            const key = descriptor.os as keyof typeof d.libraries,
                selected = d.libraries[key];
            if (selected === undefined) {
                fail(
                    "E_FFI_TARGET",
                    `FFI declaration ${d.name} names no library for ${descriptor.os} (keys: ${Object.keys(d.libraries).join(", ")})`,
                );
                return d;
            }
            dll = selected;
        }
        if (descriptor.os === "freebsd" || descriptor.os === "openbsd")
            fail(
                "E_FFI_TARGET",
                `FFI declaration ${dll}!${d.name}: ${descriptor.os} targets support define('syscall', ...) only`,
            );
        else if (
            descriptor.os === "win32" &&
            /\.(so(\.\d+)*|dylib)$/i.test(dll)
        )
            fail(
                "E_FFI_TARGET",
                `FFI declaration ${dll}!${d.name} names a shared library; Windows targets import DLLs (use an object literal keyed by OS)`,
            );
        else if (descriptor.os !== "win32" && /\.dll$/i.test(dll))
            fail(
                "E_FFI_TARGET",
                `FFI declaration ${dll}!${d.name} names a Windows DLL; ${descriptor.os} targets link shared libraries (use an object literal keyed by OS)`,
            );
        else if (descriptor.os === "linux" && /\.dylib$/i.test(dll))
            fail(
                "E_FFI_TARGET",
                `FFI declaration ${dll}!${d.name} names a macOS dylib; Linux targets link shared objects (use an object literal keyed by OS)`,
            );
        else if (descriptor.os === "darwin" && /\.so(\.\d+)*$/i.test(dll))
            fail(
                "E_FFI_TARGET",
                `FFI declaration ${dll}!${d.name} names a Linux shared object; macOS targets link dylibs (use an object literal keyed by OS)`,
            );
        else
            try {
                checkFfiNames(dll, d.name, descriptor.os);
            } catch (error) {
                fail("E_FFI_STATIC", (error as Error).message);
            }
        return { ...d, dll };
    });
    if (diagnostics.length) throw new CompileError(diagnostics);
    return resolved;
}
function peResources(options: CompileOptions): PeResource[] {
    const fail = (message: string): never => {
        throw new CompileError([
            {
                code: "E_RESOURCE",
                file: options.fileName,
                span: { start: 0, end: 0 },
                message,
            },
        ]);
    };
    const wanted =
        options.icon !== undefined ||
        options.manifest !== undefined ||
        options.versionInfo !== undefined;
    if (wanted && options.target !== "win32-x64")
        fail(
            "Icons, manifests and version information require --target win32-x64",
        );
    if (options.target !== "win32-x64") return [];
    const resources: PeResource[] = [];
    try {
        if (options.icon !== undefined)
            resources.push(...iconResources(options.icon));
        const manifest =
            options.manifest ??
            (options.subsystem === "windows" ? defaultManifest : undefined);
        if (manifest !== undefined) resources.push(manifestResource(manifest));
        if (options.versionInfo !== undefined)
            resources.push(versionResource(options.versionInfo));
    } catch (error) {
        fail((error as Error).message);
    }
    return resources;
}
export function compile(
    source: string,
    options: CompileOptions,
): CompileResult {
    return options.target && getTarget(options.target)
        ? withNativeTarget(options.target, () =>
              compileOnTarget(source, options),
          )
        : compileOnTarget(source, options);
}
function compileOnTarget(
    source: string,
    options: CompileOptions,
): CompileResult {
    try {
        if (
            options.gcProfile !== undefined &&
            (!options.gcProfile || options.gcProfile.includes("\0"))
        )
            throw new CompileError([
                {
                    code: "E_OPTION",
                    file: options.fileName,
                    span: { start: 0, end: 0 },
                    message:
                        "GC profile path must be nonempty and contain no NUL characters",
                },
            ]);
        if (
            options.target === undefined ||
            !getTarget(options.target) ||
            !supportedNativeTargets.includes(options.target)
        )
            throw new CompileError([
                {
                    code: "E_TARGET",
                    file: options.fileName,
                    span: { start: 0, end: 0 },
                    message: "Unsupported native target",
                },
            ]);
        const descriptor = getTarget(options.target)!;
        if (
            options.subsystem !== undefined &&
            ((options.subsystem !== "console" &&
                options.subsystem !== "windows") ||
                options.target !== "win32-x64")
        )
            throw new CompileError([
                {
                    code: "E_TARGET",
                    file: options.fileName,
                    span: { start: 0, end: 0 },
                    message:
                        "The subsystem option requires --target win32-x64 and is console or windows",
                },
            ]);
        // Test262 agents: each source becomes its own thread program in the image.
        // Every source lexed by the frontend (the program, its modules, agents and
        // compile-time eval/Function sources) decides which optional runtime
        // parts are linked; agents share one runtime with the main program.
        const moduleHost =
            options.moduleHost ??
            nodeModuleHost(
                options.target,
                { fileName: options.fileName, source },
                options.conditions,
                options.onReadFile,
                options.frontendCache,
            );
        // Coverage and call statistics count every call: no call is inlined.
        // NONA_NO_INLINE=1 disables the inliner (#235) to measure its effect.
        const lowering: LowerOptions = {
            optimizationIdentity: {
                ...options.optimizationIdentity,
                target: options.target,
                runtimeABI:
                    options.optimizationIdentity?.runtimeABI ??
                    "nona-native-v1",
                flags: {
                    ...options.optimizationIdentity?.flags,
                    coverage: !!options.coverage,
                    callStats: !!options.callStats,
                    gcStress: !!options.gcStress,
                    realms: options.realms ?? 1,
                    unhandledRejections: options.unhandledRejections ?? "throw",
                    propertyCache: {
                        strategy: options.propertyCache?.strategy ?? "adaptive",
                        diagnostics: !!options.propertyCache?.diagnostics,
                    },
                },
            },
            arrayPipelines:
                !options.coverage &&
                !options.callStats &&
                !process.env.NONA_NO_ARRAY_PIPELINES,
            inline:
                !options.coverage &&
                !options.callStats &&
                !process.env.NONA_NO_INLINE,
        };
        const {
            result: { ir: loweredIR, agentIRs },
            usage,
            reasons,
        } = collectSourceUsage(() => ({
            agentIRs: (options.agents ?? []).map((agent) =>
                compileToIR(
                    agentHarness + agent,
                    undefined,
                    undefined,
                    options.target,
                    lowering,
                    options.frontendCache,
                ),
            ),
            ir: options.module
                ? compileModuleToIR(
                      source,
                      options.fileName,
                      moduleHost,
                      options.scriptPrelude,
                      options.target,
                      lowering,
                      options.frontendCache,
                  )
                : compileToIR(
                      source,
                      options.fileName,
                      moduleHost,
                      options.target,
                      lowering,
                      options.frontendCache,
                  ),
        }));
        const unknownParts = (options.link ?? []).filter(
            (part) => !runtimePartNames.includes(part),
        );
        if (unknownParts.length)
            throw new CompileError([
                {
                    code: "E_OPTION",
                    file: options.fileName,
                    span: { start: 0, end: 0 },
                    message: `Unknown runtime part ${unknownParts.map((part) => JSON.stringify(part)).join(", ")} (--link takes ${runtimePartNames.join(", ")})`,
                },
            ]);
        // Syntax helpers (with, eval, class elements, modules) are selected by
        // the calls of the lowered program and its agents (#278).
        for (const part of requiredSyntaxParts([loweredIR, ...agentIRs])) {
            usage.preludes[part] = true;
            reasons[part] ??= "a helper the compiled program calls";
        }
        const link = options.fullRuntime
            ? fullRuntimeLink
            : requestLink(usage, options.link ?? []);
        const agentPrograms = agentIRs.map((agentIR) =>
            inPhase("codegen", () =>
                generate(agentIR, {
                    agent: true,
                    emissionCache: options.emissionCache,
                    emissionIdentity: lowering.optimizationIdentity,
                    onBaseImage: options.onBaseImage,
                    propertyCache: options.propertyCache,
                    unhandledRejections: options.unhandledRejections,
                    link,
                    ...(options.baseCache
                        ? { baseCache: options.baseCache }
                        : {}),
                }),
            ),
        );
        // FFI declarations: the target's library of a portable declaration,
        // and the libraries the target can link (E_FFI_TARGET).
        const ir: ModuleIR = loweredIR.ffi?.length
            ? {
                  ...loweredIR,
                  ffi: resolveFfiTargets(
                      loweredIR.ffi,
                      descriptor,
                      options.fileName,
                  ),
              }
            : loweredIR;
        const resources = peResources(options);
        if (options.printAsm && descriptor.arch !== "x64")
            throw new CompileError([
                {
                    code: "E_TARGET",
                    file: options.fileName,
                    span: { start: 0, end: 0 },
                    message:
                        "Assembly listings (--print-asm) require an x86-64 target",
                },
            ]);
        const program = inPhase("codegen", () =>
            generate(ir, {
                emissionCache: options.emissionCache,
                emissionIdentity: lowering.optimizationIdentity,
                onBaseImage: options.onBaseImage,
                propertyCache: options.propertyCache,
                sourceName: options.fileName,
                unhandledRejections: options.unhandledRejections,
                realms: options.realms,
                agentPrograms,
                link,
                ...(options.callStats ? { callStats: true } : {}),
                ...(options.gcStress ? { gcStress: true } : {}),
                ...(options.gcProfile !== undefined
                    ? {
                          gcProfile: options.gcProfile,
                          gcProfileSource: options.fileName,
                      }
                    : {}),
                ...(options.printAsm ? { listing: true } : {}),
                ...(options.coverage
                    ? {
                          coverage: {
                              directory: options.coverage.directory,
                              urls: [
                                  options.coverage.url,
                                  ...(ir.scripts ?? []).slice(1).map(scriptUrl),
                              ],
                          },
                      }
                    : {}),
                ...(options.baseCache ? { baseCache: options.baseCache } : {}),
            }),
        );
        const image = inPhase("link", () =>
            descriptor.os === "freebsd" || descriptor.os === "openbsd"
                ? linkBsd(program, descriptor.os)
                : descriptor.os === "linux"
                  ? linkLinux(program, descriptor.arch)
                  : descriptor.os === "darwin"
                    ? linkDarwin(program, descriptor.arch)
                    : options.target === "win32-arm64"
                      ? linkWindowsArm64(program, {
                            subsystem: options.subsystem,
                            resources,
                        })
                      : linkPe(program, {
                            subsystem: options.subsystem,
                            resources,
                        }),
        );
        return {
            ok: true,
            image,
            imports:
                descriptor.format === "pe"
                    ? program.imports
                          .filter((i) => i.dll !== "syscall")
                          .map((i) => i.dll + "!" + i.name)
                    : [],
            ...(program.assembly !== undefined
                ? { assembly: program.assembly }
                : {}),
            ...(options.reportLink
                ? {
                      linked: linkReport(
                          link,
                          reasons,
                          options.fullRuntime ? [] : (options.link ?? []),
                          options.fullRuntime === true,
                      ),
                  }
                : {}),
        };
    } catch (caught) {
        // A failure outside the named phases is a compiler bug too (E_INTERNAL).
        const error =
            caught instanceof CompileError
                ? caught
                : internalError(
                      "compile",
                      caught instanceof Error ? caught.message : String(caught),
                  );
        // A diagnostic from an imported module keeps that module's path: the
        // file name as given for the entry, a host path for the default host
        // (canonical '/C:/x' is C:\x on Windows), the host's own path otherwise.
        const entry = options.module ? modulePath(options.fileName) : undefined;
        const file = (path: string) =>
            !path || path === entry
                ? options.fileName
                : !options.moduleHost && /^\/[A-Za-z]:\//.test(path)
                  ? path.slice(1).replaceAll("/", "\\")
                  : path;
        return {
            ok: false,
            diagnostics: error.diagnostics.map((d) => ({
                ...d,
                file: file(d.file),
            })),
        };
    }
}
