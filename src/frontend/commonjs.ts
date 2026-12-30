import type * as A from "./ast.js";
import { bind } from "./binder.js";
import { lex } from "./lexer.js";
import { parse } from "./parser.js";
import { lowerDynamicFunctions } from "./dynamic-functions.js";
import { lowerLiteralEval } from "./eval-aot.js";
import { position, type Span } from "../source.js";
import {
    CompileError,
    type Diagnostic,
    type ResolutionEvent,
    resolutionErrorCode,
    resolutionMessage,
    packageLabel,
} from "../diagnostics.js";
import {
    NodeResolver,
    PackageConfigError,
    normalizePath,
    resourceKind,
    type Resolution,
    type PackageIdentity,
    type NodeFileSystem,
} from "./node-resolution.js";
import type { ModuleHost, ModuleRecord } from "./modules.js";

/**
 * CommonJS modules and npm packages (issue #249).
 *
 * Every module of the graph is an ES module record; a CommonJS file takes two
 * records, both built here from its text:
 *
 * - the *factory* record (`<path>?commonjs`) wraps the file in Node's module
 *   wrapper `function (exports, require, module, __filename, __dirname)`
 *   and exports what `define` of `nona:internal/commonjs` makes of it: the
 *   function, the module's file names and its `require` table. The table
 *   lists every `require('literal')` of the file, resolved now: a CommonJS
 *   dependency is the default export of its own factory record, a builtin
 *   its namespace and an ES module a lazy graph edge evaluated by the getter.
 *   The graph of factories (cycles included) can be linked eagerly because
 *   evaluating a factory record runs no code of the file. A module runs
 *   when first required and a cycle sees the partial `module.exports`.
 * - the *facade* record (`<path>`) is what an `import` of the file sees: it
 *   runs the module (once, through the same cache as `require`) and exports
 *   `module.exports` as the default export, plus the names a static scan of
 *   the file finds assigned to `exports` (as Node's cjs-module-lexer does).
 *
 * The wrapper function is sloppy unless the file says "use strict", and it is
 * compiled in global scope: like code from `Function`, its free names are
 * globals, never the factory record's own imports.
 *
 * A `require` without a matching table entry throws MODULE_NOT_FOUND when
 * it runs, so `try { require('optional') }` keeps working. A `.json` file is
 * a CommonJS module whose exports are the parsed JSON.
 *
 * An ES module that calls `module.createRequire` gets a require table too:
 * the literal `require('x')` calls through the functions it makes (see
 * analyzeCreateRequire) are resolved from the module's own file into the
 * record `<path>?require`, which the module imports for its side effect of
 * registering the table under the module's file name.
 */

export type ModuleFormat = "module" | "commonjs" | "json";

/** The suffix of a CommonJS file's factory record. */
export const factorySuffix = "?commonjs";
/** The suffix of the record that holds an ES module's createRequire table. */
const requireSuffix = "?require";
const synthesized = (path: string): boolean =>
    path.endsWith(factorySuffix) || path.endsWith(requireSuffix);

const physicalPath = (path: string) =>
    synthesized(path) || path.endsWith("?main")
        ? path.slice(0, path.lastIndexOf("?"))
        : path;

const commonJsNames = [
    "require",
    "module",
    "exports",
    "__filename",
    "__dirname",
];
const wrapperParameters =
    "exports, require, module, __filename, __dirname, global";

function walk(
    node: unknown,
    visit: (node: A.Node, parent: A.Node | undefined) => void,
    parent?: A.Node,
): void {
    const pending: [unknown, A.Node | undefined][] = [[node, parent]];
    while (pending.length) {
        const [value, outer] = pending.pop()!;
        if (Array.isArray(value)) {
            for (let index = value.length - 1; index >= 0; index--)
                pending.push([value[index], outer]);
            continue;
        }
        if (!value || typeof value !== "object") continue;
        const record = value as Record<string, unknown>;
        const current =
            typeof record.kind === "string" && typeof record.span === "object"
                ? (record as unknown as A.Node)
                : outer;
        if (current !== outer) visit(current!, outer);
        const entries = Object.entries(record);
        for (let index = entries.length - 1; index >= 0; index--) {
            const [key, child] = entries[index]!;
            if (key !== "span" && key !== "source" && key !== "sourceSpan")
                pending.push([child, current]);
        }
    }
}

const stringOf = (node: A.Node | undefined): string | undefined => {
    if (!node) return undefined;
    if (
        node.kind === "Literal" &&
        typeof (node as A.Literal).value === "string"
    )
        return (node as A.Literal).value as string;
    if (
        node.kind === "Template" &&
        (node as A.Template).expressions.length === 0
    )
        return (node as A.Template).quasis[0];
    return undefined;
};

/** Whether a program uses import/export declarations or import.meta: ES module syntax. */
export function hasModuleSyntax(program: A.Program): boolean {
    if (
        program.body.some(
            (statement) =>
                statement.kind === "Import" || statement.kind === "Export",
        )
    )
        return true;
    let found = false;
    walk(program.body, (node) => {
        if (node.kind === "ImportMeta") found = true;
    });
    return found;
}

/** Whether a script refers to CommonJS names (require, module, exports, ...) it does not declare at its top level. */
export function usesCommonJs(program: A.Program): boolean {
    const declared = new Set<string>();
    for (const statement of program.body) {
        if (statement.kind === "Var")
            for (const declaration of statement.declarations)
                if (declaration.id.kind === "Identifier")
                    declared.add(declaration.id.name);
        if (
            (statement.kind === "Function" || statement.kind === "Class") &&
            statement.id
        )
            declared.add(statement.id.name);
    }
    let found = false;
    walk(program.body, (node) => {
        if (
            !found &&
            node.kind === "Identifier" &&
            commonJsNames.includes((node as A.Identifier).name) &&
            !declared.has((node as A.Identifier).name)
        )
            found = true;
    });
    return found;
}

/**
 * The format of a file: by extension (.mjs, .cjs, .json), else by the nearest
 * package.json "type", else by syntax, as Node does for files without a type:
 * ES module syntax makes an ES module, a reference to require, module or
 * exports a CommonJS module, and anything else stays an ES module (Nona's
 * behaviour for such files before CommonJS existed).
 */
export function moduleFormat(
    path: string,
    text: string,
    resolver: NodeResolver,
): ModuleFormat {
    if (path.endsWith(".json")) return "json";
    if (path.endsWith(".mjs")) return "module";
    if (path.endsWith(".cjs")) return "commonjs";
    const type = resolver.packageScope(path)?.type;
    if (type === "module") return "module";
    if (type === "commonjs") return "commonjs";
    return detectFormat(text);
}

/** The format of source text by its syntax alone. */
export function detectFormat(text: string): "module" | "commonjs" {
    if (/\b(import|export)\b/.test(text)) {
        try {
            if (
                hasModuleSyntax(
                    parse(lex(text, { module: true }), { module: true }),
                )
            )
                return "module";
        } catch {
            /* Not valid module code: decided below. */
        }
    }
    if (!/\b(require|module|exports|__filename|__dirname)\b/.test(text))
        return "module";
    try {
        return usesCommonJs(parse(lex(text))) ? "commonjs" : "module";
    } catch {
        return "commonjs";
    }
}

interface RequireSite {
    kind: "require" | "require.resolve";
    specifier: string | null;
    span: Span;
}
interface RequireTarget {
    path: string;
    native: string;
    kind: 0 | 1 | 2;
    syntaxError?: string;
}
type RequireFailure = [
    detail: string,
    getter: null,
    kind: 4,
    code: string,
    addon?: string,
];
interface RequireDecision {
    base?: Resolution["packageBase"];
    addonPath?: string;
    entry: RequireTarget | RequireFailure;
}

// Each field is prefixed by its UTF-16 length. Paths, specifiers and error
// messages may contain delimiters, including the NUL in a lookup key.
function packTable(
    table: ReadonlyMap<string, string | number | RequireFailure>,
): string {
    const fields: string[] = [];
    const write = (value: string) => fields.push(value.length + ":", value);
    for (const [key, value] of table) {
        write(key);
        if (Array.isArray(value)) {
            write(value[0]);
            write(value[3]);
            write(value[4] ?? "");
        } else {
            write(String(value));
            // Supply the other spelling without calling string methods in
            // the loader. Only compiled builtin entries have numeric kind 2.
            if (value === 2)
                write(key.startsWith("node:") ? key.slice(5) : "node:" + key);
        }
    }
    return fields.join("");
}

type RequireAnalysis = Pick<
    CommonJsAnalysis,
    "requires" | "resolves" | "sites"
>;

export interface CommonJsAnalysis {
    sites: RequireSite[];
    /** Literal `require('x')` specifiers, in source order. */
    requires: string[];
    /** Literal `require.resolve('x')` specifiers. */
    resolves: string[];
    /** Names assigned to exports / module.exports.name, or keys of a module.exports object literal. */
    exportNames: string[];
    /** `module.exports = require('x')` and `__exportStar(require('x'), exports)`: their names are exported too. */
    reexports: string[];
}

const isExports = (node: A.Node): boolean =>
    (node.kind === "Identifier" && (node as A.Identifier).name === "exports") ||
    (node.kind === "Member" &&
        (node as A.Member).object.kind === "Identifier" &&
        ((node as A.Member).object as A.Identifier).name === "module" &&
        stringOf((node as A.Member).property) === "exports");
const isModuleExports = (node: A.Node): boolean => {
    if (node.kind !== "Member") return false;
    const { object, property } = node as A.Member;
    return (
        object.kind === "Identifier" &&
        (object as A.Identifier).name === "module" &&
        stringOf(property) === "exports"
    );
};
const requireCall = (node: A.Node | undefined): string | undefined => {
    if (node?.kind !== "Call") return undefined;
    const call = node as A.Call;
    return call.callee.kind === "Identifier" &&
        call.callee.name === "require" &&
        call.arguments.length >= 1
        ? stringOf(call.arguments[0] as A.Node)
        : undefined;
};

/** The requires and exports of a CommonJS file. */
export function analyzeCommonJs(program: A.Program): CommonJsAnalysis {
    const names: string[] = [],
        reexports: string[] = [];
    const add = (list: string[], value: string | undefined) => {
        if (value !== undefined && !list.includes(value)) list.push(value);
    };
    walk(program.body, (node) => {
        if (node.kind === "Call") {
            const call = node as A.Call;
            const method = (object: string, name: string) =>
                call.callee.kind === "Member" &&
                call.callee.object.kind === "Identifier" &&
                call.callee.object.name === object &&
                stringOf(call.callee.property) === name;
            // Object.defineProperty(exports, 'name', ...): TypeScript's re-exports and getters.
            if (
                method("Object", "defineProperty") &&
                call.arguments[0] &&
                isExports(call.arguments[0] as A.Node)
            )
                add(names, stringOf(call.arguments[1] as A.Node));
            // __exportStar(require('x'), exports) and __export(require('x')).
            if (
                call.callee.kind === "Identifier" &&
                /^__export(Star)?$/.test(call.callee.name)
            )
                add(reexports, requireCall(call.arguments[0] as A.Node));
            if (
                call.callee.kind === "Member" &&
                /^__export(Star)?$/.test(stringOf(call.callee.property) ?? "")
            )
                add(reexports, requireCall(call.arguments[0] as A.Node));
        }
        if (
            node.kind === "Assignment" &&
            (node as A.Assignment).operator === "="
        ) {
            const assignment = node as A.Assignment,
                left = assignment.left as A.Node;
            if (left.kind === "Member" && isExports((left as A.Member).object))
                add(names, stringOf((left as A.Member).property));
            if (isModuleExports(left)) {
                const right = assignment.right;
                add(reexports, requireCall(right));
                if (right.kind === "ObjectLiteral")
                    for (const property of right.properties) {
                        if (
                            "spread" in property ||
                            !("key" in property) ||
                            property.computed
                        )
                            continue;
                        add(names, stringOf(property.key));
                    }
            }
        }
    });
    return {
        ...analyzeCreateRequire(program, true),
        exportNames: names.filter((name) => name !== "default"),
        reexports,
    };
}

/**
 * The literal `require('x')` and `require.resolve('x')` calls of a module
 * through the functions `module.createRequire` makes: `const require =
 * createRequire(import.meta.url)` (also through `module.createRequire`, an
 * imported alias or `const { createRequire: alias } = require('module')`) and
 * inline calls such as `createRequire(...)('x')` or
 * `createRequire(...).resolve('x')`.
 */
export function analyzeCreateRequire(
    program: A.Program,
    commonjs = false,
): RequireAnalysis {
    const factories = new Set(["createRequire"]);
    for (const statement of program.body)
        if (
            statement.kind === "Import" &&
            /^(node:)?module$/.test(statement.source)
        )
            for (const specifier of statement.specifiers)
                if (
                    specifier.kind === "named" &&
                    specifier.imported === "createRequire"
                )
                    factories.add(specifier.local.name);
    const makesRequire = (node: A.Node | null | undefined): boolean => {
        if (node?.kind !== "Call") return false;
        const callee = (node as A.Call).callee;
        return (
            (callee.kind === "Identifier" && factories.has(callee.name)) ||
            (callee.kind === "Member" &&
                stringOf(callee.property) === "createRequire")
        );
    };
    walk(program.body, (node) => {
        if (node.kind !== "Var") return;
        for (const { id, init } of (node as A.Var).declarations) {
            if (
                id.kind !== "ObjectPattern" ||
                !/^(node:)?module$/.test(requireCall(init ?? undefined) ?? "")
            )
                continue;
            for (const property of id.properties)
                if (
                    !property.computed &&
                    stringOf(property.key) === "createRequire" &&
                    property.value.id.kind === "Identifier"
                )
                    factories.add(property.value.id.name);
        }
    });
    const names = new Set<string>();
    if (commonjs) names.add("require");
    const sites: RequireSite[] = [];
    walk(program.body, (node) => {
        if (node.kind === "Var")
            for (const declaration of (node as A.Var).declarations)
                if (
                    declaration.id.kind === "Identifier" &&
                    makesRequire(declaration.init)
                )
                    names.add(declaration.id.name);
        if (node.kind === "Assignment") {
            const { left, right } = node as A.Assignment;
            if (left.kind === "Identifier" && makesRequire(right))
                names.add(left.name);
        }
    });
    const requires: string[] = [],
        resolves: string[] = [];
    const isRequire = (node: A.Expression): boolean =>
        (node.kind === "Identifier" && names.has(node.name)) ||
        makesRequire(node);
    const add = (list: string[], value: string | undefined) => {
        if (value !== undefined && !list.includes(value)) list.push(value);
    };
    walk(program.body, (node) => {
        if (node.kind !== "Call") return;
        const { callee, arguments: args } = node as A.Call;
        const specifier = stringOf(args[0] as A.Node | undefined);
        if (isRequire(callee)) {
            sites.push({
                kind: "require",
                specifier: specifier ?? null,
                span: args[0]?.span ?? node.span,
            });
            add(requires, specifier);
        }
        if (
            callee.kind === "Member" &&
            isRequire(callee.object) &&
            stringOf(callee.property) === "resolve"
        ) {
            sites.push({
                kind: "require.resolve",
                specifier: specifier ?? null,
                span: args[0]?.span ?? node.span,
            });
            add(resolves, specifier);
        }
    });
    return { requires, resolves, sites };
}

const reserved = new Set(
    (
        "await break case catch class const continue debugger default delete do else enum export extends false finally for " +
        "function if implements import in instanceof interface let new null package private protected public return static super switch this throw " +
        "true try typeof var void while with yield eval arguments"
    ).split(" "),
);
const exportable = (name: string): boolean =>
    /^[A-Za-z_$][\w$]*$/.test(name) &&
    !reserved.has(name) &&
    !name.startsWith("__nona");

/** A host path as the running program names it: `C:\x\y.js` for a drive path, `/x/y.js` otherwise. */
export function nativePath(path: string): string {
    return /^\/[A-Za-z]:\//.test(path)
        ? path.slice(1).split("/").join("\\")
        : path;
}
const nativeDirectory = (path: string): string =>
    nativePath(/^\/[A-Za-z]:$/.test(path) ? path + "/" : path);
const dirname = (path: string): string => {
    const at = path.lastIndexOf("/");
    return at <= 0 ? "/" : path.slice(0, at);
};
const nativeDirname = (path: string): string => nativeDirectory(dirname(path));

/** Only errors from validating the file contents become SyntaxError on require.
 * Keep the original diagnostic code for entry points and static imports. */
class WrapperSyntaxError extends CompileError {
    constructor(
        readonly source: string,
        diagnostics: Diagnostic[],
    ) {
        super(diagnostics);
    }
}

function fail(message: string, path: string, resolution?: Resolution): never {
    throw new CompileError([
        {
            code: "E_MODULE",
            message,
            file: path,
            span: { start: 0, end: 0 },
            resolution,
        },
    ]);
}

/** The real file system in canonical paths. */
export interface NodeFs {
    readFileSync(path: string, encoding: "utf8"): string;
    readBytes?(path: string): Uint8Array;
    statSync(
        path: string,
        options?: { throwIfNoEntry: boolean },
    ): { isFile(): boolean; isDirectory(): boolean } | undefined;
    realpathSync(path: string): string;
}
/** Notified after a successful physical read, with its native file name only. */
export type FileReadObserver = (path: string) => void;
export function hostFileSystem(
    fs: NodeFs,
    onReadFile?: FileReadObserver,
): NodeFileSystem {
    const native = (path: string) =>
        /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
    const canonical = (path: string) => {
        const slashed = path.split("\\").join("/");
        return slashed.startsWith("/") ? slashed : "/" + slashed;
    };
    const stat = (path: string) => {
        try {
            return fs.statSync(native(path), { throwIfNoEntry: false });
        } catch {
            return undefined;
        }
    };
    const read = <T>(path: string, load: (file: string) => T) => {
        const file = native(path);
        let contents: T;
        try {
            contents = load(file);
        } catch {
            return undefined;
        }
        // Observer failures are not missing files; keep them outside the catch.
        onReadFile?.(file);
        return contents;
    };
    const readBytes = fs.readBytes;
    return {
        read: (path) => read(path, (file) => fs.readFileSync(file, "utf8")),
        readBytes: readBytes ? (path) => read(path, readBytes) : undefined,
        isFile: (path) => stat(path)?.isFile() ?? false,
        isDirectory: (path) => stat(path)?.isDirectory() ?? false,
        realpath: (path) => canonical(fs.realpathSync(native(path))),
    };
}

export interface NodeHostOptions {
    onResolution?(event: ResolutionEvent): void;
    /** Protect resolved physical files even when a load skips or fails a read. */
    onResolvedFile?(path: string): void;
    /** Whether a specifier names a builtin module this target provides (`fs`, `node:path`, ...). */
    isBuiltin?(specifier: string): boolean;
    /** Text of files that need not exist on disk (the entry of a compile from source). */
    overrides?: Map<string, string>;
    /** Extra active package conditions. Package key order determines priority. */
    conditions?: readonly string[];
}

/**
 * A module host that resolves like Node.js and compiles CommonJS files and
 * JSON (see the comment at the top of this file).
 */
export class NodeModuleHost implements ModuleHost {
    readonly resolver: NodeResolver;
    private formats = new Map<string, ModuleFormat | PackageConfigError>();
    private analyses = new Map<string, CommonJsAnalysis>();
    private resources = new Map<string, string>();
    constructor(
        readonly fs: NodeFileSystem,
        readonly options: NodeHostOptions = {},
    ) {
        this.resolver = new NodeResolver(
            fs,
            options.conditions,
            options.isBuiltin,
        );
    }

    // A first-discovery tree, independent of the graph's generated records.
    private sources = new Map<string, string>();
    private parents = new Map<string, string>();
    private packages = new Map<string, PackageIdentity>();
    private chain(path: string): string[] {
        const seen = new Set<string>();
        for (
            let current: string | undefined = path;
            current && !seen.has(current);
            current = this.parents.get(current)
        )
            seen.add(current);
        return [...seen].reverse();
    }

    private originalSpan(path: string, span: Span): Span {
        const prefix = this.wrapperCache.get(path)?.prefix ?? 0;
        return {
            start: Math.max(0, span.start - prefix),
            end: Math.max(0, span.end - prefix),
        };
    }

    diagnostic(d: Diagnostic): Diagnostic {
        const file = physicalPath(d.file);
        if (!file.startsWith("/")) return d;
        const chain = this.chain(file);
        return {
            ...d,
            file,
            span: d.file.endsWith(factorySuffix)
                ? this.originalSpan(file, d.span)
                : d.span,
            ...(chain.length > 1 ? { importChain: chain } : {}),
            importerPackage: this.packages.get(file),
        };
    }

    formatResolutionError(diagnostic: Diagnostic): string {
        const d = this.diagnostic(diagnostic);
        let message = d.message + " imported from " + nativePath(d.file);
        if (d.importerPackage)
            message += "\n  Package: " + packageLabel(d.importerPackage);
        if (d.importChain)
            message +=
                "\n  Import chain: " +
                d.importChain.map(nativePath).join(" -> ");
        return message;
    }

    /** One ordinary ES module per resource type and real file. Keep the
     * payload in a string constant, even for large binary inputs. */
    private resource(prefix: string, result: Resolution): Resolution {
        if (!result.path) return result;
        const path = result.path;
        const id = prefix + path;
        if (this.resources.has(id)) return result;
        const invalid = (reason: string): Resolution => ({
            failure: "invalid-resource",
            package: result.package,
            reason,
        });
        if (!this.fs.readBytes)
            return invalid("Resource imports require a host with byte reads");
        const bytes = this.fs.readBytes(path);
        if (!bytes) return invalid(`Cannot read resource file ${path}`);
        let value: string;
        if (prefix === "nona:text:") {
            let text: string;
            try {
                text = new TextDecoder("utf-8", {
                    fatal: true,
                    ignoreBOM: true,
                }).decode(bytes);
            } catch {
                return invalid(`Resource file ${path} is not valid UTF-8`);
            }
            value = JSON.stringify(text);
        } else {
            const data = Buffer.from(
                bytes.buffer,
                bytes.byteOffset,
                bytes.byteLength,
            ).toString("base64");
            value = `Buffer.from("${data}", "base64")`;
        }
        this.resources.set(id, `export default ${value};\n`);
        return result;
    }

    request(
        specifier: string | null,
        referrer: string,
        kind: ResolutionEvent["kind"],
        span: Span,
        builtin?: Resolution,
    ): Resolution {
        const importer = physicalPath(referrer);
        const resourcePrefix = specifier && resourceKind(specifier);
        if (
            specifier !== null &&
            !resourcePrefix &&
            (synthesized(specifier) ||
                specifier.startsWith("nona:internal/") ||
                (kind === "import" && synthesized(referrer)))
        )
            return builtin ?? { path: this.resolve(specifier, referrer) };
        if (referrer.endsWith(factorySuffix))
            span = this.originalSpan(importer, span);
        let result: Resolution;
        if (specifier === null)
            result = {
                reason: "Computed specifier. Only targets compiled into this program are available",
            };
        else if (resourcePrefix)
            result =
                kind === "import"
                    ? this.resolver.resolveRequest(
                          specifier.slice(resourcePrefix.length),
                          importer,
                          "resource",
                      )
                    : {
                          failure: "invalid-resource",
                          reason: "Use a static import to embed a resource",
                      };
        else if (builtin || this.options.isBuiltin?.(specifier))
            result = builtin ?? { path: specifier };
        else if (specifier.startsWith("node:") || specifier.startsWith("nona:"))
            result = {
                failure: "unsupported-builtin",
                reason: `Unsupported builtin '${specifier}' for this target`,
            };
        else if (
            specifier.startsWith("/") &&
            this.options.overrides?.has(specifier)
        )
            result = { path: specifier };
        else
            result = this.resolver.resolveRequest(
                specifier,
                importer,
                kind === "import()" ? "import" : kind,
            );
        // A selected file remains an input even when a lazy load fails,
        // require.resolve skips the read or an addon cannot be loaded.
        const file = result.addonPath ?? result.path;
        if (
            file?.startsWith("/") &&
            (resourcePrefix || !this.options.overrides?.has(file))
        )
            this.options.onResolvedFile?.(nativePath(file));
        // A failed byte read or decode loses the path in the diagnostic.
        if (resourcePrefix) result = this.resource(resourcePrefix, result);
        else if (result.path?.startsWith("/") && kind !== "require.resolve")
            this.remember(importer, result.path, result.package);
        if (this.options.onResolution) {
            const { packageBase, ...resolution } = result;
            this.options.onResolution({
                ...resolution,
                importer,
                kind,
                specifier,
                span,
                position: this.location(importer, span),
                importChain: this.chain(importer),
                importerPackage: this.packages.get(importer),
            });
        }
        // Observers see the physical file. Only the graph uses a typed key,
        // so importing the same file as JSON or source stays independent.
        return resourcePrefix && result.path
            ? { ...result, path: resourcePrefix + result.path }
            : result;
    }

    private location(path: string, span: Span) {
        const wrapper = this.wrapperCache.get(path);
        const source =
            this.options.overrides?.get(path) ??
            this.sources.get(path) ??
            wrapper?.program.source?.slice(wrapper.prefix);
        return source !== undefined && span.start <= source.length
            ? position(source, span.start)
            : undefined;
    }

    private remember(
        importer: string,
        path: string,
        pkg?: PackageIdentity,
    ): void {
        if (
            this.options.overrides?.has(path) ||
            this.parents.has(path) ||
            importer === path
        )
            return;
        this.parents.set(path, importer);
        const parent = this.packages.get(importer);
        if (
            !pkg &&
            parent &&
            path.startsWith(parent.path.slice(0, -"package.json".length))
        )
            pkg = parent;
        if (pkg) this.packages.set(path, pkg);
    }

    private text(path: string): string | undefined {
        const text = this.options.overrides?.get(path) ?? this.fs.read(path);
        if (text !== undefined && this.options.onResolution)
            this.sources.set(path, text);
        return text;
    }

    // Speculative re-export scans must leave configuration
    // failures to the graph loader, which knows whether the edge is lazy.
    private probeFormat(path: string): ModuleFormat | PackageConfigError {
        let format = this.formats.get(path);
        if (format === undefined) {
            const text = this.text(path);
            try {
                format =
                    text === undefined
                        ? "module"
                        : moduleFormat(path, text, this.resolver);
            } catch (error) {
                if (!(error instanceof PackageConfigError)) throw error;
                format = error;
            }
            this.formats.set(path, format);
        }
        return format;
    }

    format(path: string): ModuleFormat {
        const format = this.probeFormat(path);
        if (format instanceof PackageConfigError)
            fail(format.message, path, {
                failure: "invalid-config",
                reason: format.message,
            });
        return format;
    }

    resolve(specifier: string, referrer: string): string | undefined {
        // Resource imports are leaves. Only a source request can embed one.
        if (resourceKind(specifier)) return undefined;
        if (synthesized(specifier)) return specifier;
        const from = synthesized(referrer)
            ? referrer.slice(0, referrer.lastIndexOf("?"))
            : referrer;
        if (this.options.overrides?.has(specifier) && specifier.startsWith("/"))
            return specifier;
        return this.resolver.resolve(specifier, from, "import");
    }

    read(path: string): string | undefined {
        const resource = this.resources.get(path);
        if (resource !== undefined) return resource;
        if (synthesized(path)) return "";
        const text = this.text(path);
        if (text === undefined) return undefined;
        const format = this.format(path);
        if (format === "module") return this.moduleSource(path, text);
        return this.facadeSource(path);
    }

    /** The AST of a synthesized record: a factory or require table record. Facades and ES modules are parsed from text. */
    program(path: string): A.Program | undefined {
        if (this.resources.has(path)) return undefined;
        if (path.endsWith(requireSuffix))
            return this.requireTableProgram(
                path.slice(0, -requireSuffix.length),
            );
        if (!path.endsWith(factorySuffix)) return undefined;
        return this.factoryProgram(path.slice(0, -factorySuffix.length));
    }

    private moduleRequires = new Map<string, RequireAnalysis>();
    /**
     * The text of an ES module, with an import of its require table record
     * when it requires modules through module.createRequire. The import goes
     * at the end, so the positions of the file's own text do not move.
     */
    moduleSource(path: string, text: string): string {
        if (!/\bcreateRequire\b/.test(text)) return text;
        let analysis = this.moduleRequires.get(path);
        if (!analysis) {
            try {
                analysis = analyzeCreateRequire(
                    parse(lex(text, { module: true }), { module: true }),
                );
            } catch {
                // A syntax error is reported when the module itself is parsed.
                return text;
            }
            this.moduleRequires.set(path, analysis);
        }
        if (!analysis.requires.length && !analysis.resolves.length) {
            for (const site of analysis.sites)
                this.request(null, path, site.kind, site.span);
            return text;
        }
        this.sources.set(path, text);
        return text + `\nimport ${JSON.stringify(path + requireSuffix)};\n`;
    }

    /** The module text a script entry stands for when it is CommonJS: run it as the main module. */
    mainSource(path: string): string {
        return `import __nona_cjs_record from ${JSON.stringify(path + factorySuffix)};\nimport {runMain as __nona_cjs_main} from 'nona:internal/commonjs';\n__nona_cjs_main(__nona_cjs_record);\n`;
    }

    /** The requires and exports of a CommonJS file (cached). */
    analysis(path: string): CommonJsAnalysis {
        let analysis = this.analyses.get(path);
        if (!analysis) {
            analysis =
                this.format(path) === "json"
                    ? {
                          sites: [],
                          requires: [],
                          resolves: [],
                          exportNames: [],
                          reexports: [],
                      }
                    : analyzeCommonJs(this.wrapper(path).program);
            this.analyses.set(path, analysis);
        }
        return analysis;
    }

    private wrapperCache = new Map<
        string,
        { program: A.Program; prefix: number }
    >();
    /** The file inside Node's module wrapper, parsed as sloppy script code. */
    private wrapper(path: string): { program: A.Program; prefix: number } {
        let cached = this.wrapperCache.get(path);
        if (cached) return cached;
        const text = this.text(path);
        if (text === undefined) fail(`Cannot read module ${path}`, path);
        let body = text!;
        const json = this.format(path) === "json";
        if (json) {
            try {
                JSON.parse(body);
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                throw new WrapperSyntaxError(text, [
                    {
                        code: "E_MODULE",
                        message: `Invalid JSON in ${path}: ${error.message}`,
                        file: path,
                        span: { start: 0, end: 0 },
                    },
                ]);
            }
            body = `module.exports = JSON.parse(${JSON.stringify(body)});`;
        }
        // A shebang line is allowed at the start of a CommonJS file.
        if (body.startsWith("#!")) body = "//" + body.slice(2);
        const prefix = `(function (${wrapperParameters}) {`;
        const source = prefix + body + "\n})";
        let program: A.Program;
        try {
            program = parse(lex(source));
            // Catch early errors such as duplicate lexical declarations
            // before an eager factory import commits the whole graph to them.
            if (!json) bind(program);
        } catch (error) {
            if (!(error instanceof CompileError)) throw error;
            // An incomplete expression can point at the wrapper's closing
            // brace. Both ends of that diagnostic belong at the file's EOF.
            const offset = (value: number) =>
                Math.min(text.length, Math.max(0, value - prefix.length));
            throw new WrapperSyntaxError(
                text,
                error.diagnostics.map((d) => ({
                    ...d,
                    file: path,
                    span: {
                        start: offset(d.span.start),
                        end: offset(d.span.end),
                    },
                })),
            );
        }
        cached = { program, prefix: prefix.length };
        this.wrapperCache.set(path, cached);
        return cached;
    }

    /** Valid factories can be registered eagerly. For a malformed required
     * file keep the error on the getter, so even require.resolve still works.
     * Entry points and static facades parse through wrapper() directly. */
    private requiredSyntaxError(path: string): string | undefined {
        try {
            this.wrapper(path);
        } catch (error) {
            if (!(error instanceof WrapperSyntaxError)) throw error;
            const d = error.diagnostics[0]!;
            const where = position(error.source, d.span.start);
            return `${nativePath(path)}:${where.line}:${where.column}: ${d.message}`;
        }
        return undefined;
    }

    /** Names a facade exports besides default: the file's own and those of the modules it re-exports. */
    private exportNames(path: string, seen = new Set<string>()): string[] {
        if (seen.has(path) || seen.size > 16) return [];
        seen.add(path);
        const analysis = this.analysis(path),
            names = [...analysis.exportNames];
        for (const specifier of analysis.reexports) {
            if (this.options.isBuiltin?.(specifier)) continue;
            const resolution = this.resolver.resolveRequest(
                    specifier,
                    path,
                    "require",
                ),
                target = resolution.path;
            if (target === undefined) continue;
            this.remember(path, target, resolution.package);
            const format = this.probeFormat(target);
            // A re-export scan must not execute a guarded require's failure.
            if (format === "commonjs" && !this.requiredSyntaxError(target))
                for (const name of this.exportNames(target, seen))
                    if (!names.includes(name)) names.push(name);
        }
        return names.filter(exportable);
    }

    private facadeSource(path: string): string {
        const lines = [
            `import __nona_cjs_record from ${JSON.stringify(path + factorySuffix)};`,
            `import {importDefault as __nona_cjs_load} from 'nona:internal/commonjs';`,
            `const __nona_cjs_exports = __nona_cjs_load(__nona_cjs_record);`,
            `export default __nona_cjs_exports;`,
        ];
        const json = this.format(path) === "json",
            names = json ? [] : this.exportNames(path);
        // Node.js 23 and later also export module.exports itself under the name "module.exports".
        if (!json)
            lines.push(`export {__nona_cjs_exports as "module.exports"};`);
        names.forEach((name, index) =>
            lines.push(
                `const __nona_cjs_${index} = __nona_cjs_exports == null ? undefined : __nona_cjs_exports[${JSON.stringify(name)}];`,
                `export {__nona_cjs_${index} as ${name}};`,
            ),
        );
        return lines.join("\n") + "\n";
    }

    // Keep the decisions made while building each table. A generated import
    // loses aliases and directory lookups, and failed requests have no edge.
    private requireTargets = new Map<string, Map<string, RequireDecision>>();

    /**
     * The imports and the `require` table entries of a file. Each entry tells
     * how the required file is reached: its own factory (0), as an ES module
     * namespace (1) or as a builtin (2). A failed lookup (4)
     * keeps its explanation and error code. An optional fifth field gives
     * require.resolve() the filename of an unsupported addon.
     */
    private requireTable(
        path: string,
        analysis: RequireAnalysis,
    ): { imports: string[]; entries: string[] } {
        const imports: string[] = [],
            entries: string[] = [];
        const sites = new Map<string, Span>();
        for (const site of analysis.sites) {
            const span = this.originalSpan(path, site.span);
            if (site.specifier === null)
                this.request(null, path, site.kind, span);
            else if (
                !sites.has(site.specifier) &&
                (site.kind === "require" ||
                    !analysis.requires.includes(site.specifier))
            )
                sites.set(site.specifier, span);
        }
        const targets = new Map<string, RequireDecision>();
        this.requireTargets.set(path, targets);
        const target = (
            specifier: string,
            kind: RequireSite["kind"],
        ): RequireTarget | undefined => {
            const span = sites.get(specifier)!;
            const result = this.request(specifier, path, kind, span);
            const resolved = result.path;
            if (resolved === undefined) {
                // Failed lookups remain catchable. Never import an unsupported target.
                const where = this.location(path, span);
                const detail = [
                    where &&
                        `${nativePath(path)}:${where.line}:${where.column}`,
                    packageLabel(this.packages.get(path)),
                    resolutionMessage(result),
                ]
                    .filter(Boolean)
                    .join(": ");
                const code = resolutionErrorCode(result.failure, "require");
                // require and require.resolve share a table entry. A rejected
                // addon load still has a valid filename for the latter.
                const failure: RequireFailure = [detail, null, 4, code];
                if (result.addonPath)
                    failure.push(nativePath(result.addonPath));
                entries.push(JSON.stringify([specifier, failure]));
                targets.set(specifier, {
                    base: result.packageBase,
                    addonPath: result.addonPath,
                    entry: failure,
                });
                return undefined;
            }
            const entry: RequireTarget = {
                path: resolved,
                native: nativePath(resolved),
                kind: 0,
            };
            if (this.options.isBuiltin?.(specifier)) entry.kind = 2;
            else if (kind === "require") {
                // Resolution alone needs no format probe or source read.
                const format = this.probeFormat(resolved);
                if (format === "module" || format instanceof PackageConfigError)
                    entry.kind = 1;
                else {
                    entry.path += factorySuffix;
                    entry.syntaxError = this.requiredSyntaxError(resolved);
                }
            }
            targets.set(specifier, {
                base: result.packageBase,
                addonPath: resolved.endsWith(".node") ? resolved : undefined,
                entry,
            });
            return entry;
        };
        analysis.requires.forEach((specifier, index) => {
            const found = target(specifier, "require");
            if (!found) return;
            // Use the already selected require target, not the package's import
            // condition. A static namespace import would run it before the call.
            if (found.kind === 1) {
                entries.push(
                    `[${JSON.stringify(specifier)}, [${JSON.stringify(found.native)}, () => import(${JSON.stringify(found.path)}), 1]]`,
                );
                return;
            }
            if (found.syntaxError !== undefined) {
                entries.push(
                    `[${JSON.stringify(specifier)}, [${JSON.stringify(found.native)}, () => { throw new SyntaxError(${JSON.stringify(found.syntaxError)}); }, 0]]`,
                );
                return;
            }
            const local = `__nona_cjs_d${index}`;
            imports.push(
                found.kind === 0
                    ? `import ${local} from ${JSON.stringify(found.path)};`
                    : `import * as ${local} from ${JSON.stringify(found.path)};`,
            );
            entries.push(
                `[${JSON.stringify(specifier)}, [${JSON.stringify(found.native)}, () => ${local}, ${found.kind}]]`,
            );
        });
        for (const specifier of analysis.resolves) {
            if (analysis.requires.includes(specifier)) continue;
            const found = target(specifier, "require.resolve");
            if (found)
                entries.push(
                    `[${JSON.stringify(specifier)}, [${JSON.stringify(found.native)}, undefined, ${found.kind}]]`,
                );
        }
        return { imports, entries };
    }

    /** Give createRequire lazy getters for already compiled targets. These
     * lookups must not extend any module's static evaluation graph. */
    linkCreateRequire(records: ModuleRecord[]): void {
        const moduleBuiltin = records.find(
            (record) => record.path === "node:module",
        );
        if (!moduleBuiltin) return;
        const loader = records.find(
            (record) => record.path === "nona:internal/commonjs",
        );
        if (!loader) return;
        // A filename has one lazy getter (or one deferred syntax error).
        // Known addons (3) participate in file probing but have no loader.
        // Requests refer to it by name, never by evaluating their importer.
        const entries = new Map<string, RequireTarget["kind"] | 3 | string>();
        const failures = new Map<string, RequireFailure>();
        const requests = new Map<string, string>();
        const resolvedBuiltins = new Map<string, string>();
        const packages = new Map<string, string>();
        const scoped = new Map<string, string>();
        const scopeRoots = new Set<string>();
        const directories = new Set<string>();
        const add = (
            name: string,
            index: number,
            kind: RequireTarget["kind"],
        ) => {
            loader.runtimeRequests.set(name, index);
            entries.set(name, kind);
        };
        // createRequire can request its own builtin by a computed name even
        // when only the named ESM export was imported. Keep the namespace
        // available without adding a static import cycle through the loader.
        add(moduleBuiltin.path, moduleBuiltin.index, 2);
        if (!loader.dynamicRequests.includes(moduleBuiltin.index))
            loader.dynamicRequests.push(moduleBuiltin.index);
        for (const record of records) {
            if (record.path.startsWith("/"))
                directories.add(dirname(record.path));
            if (
                !synthesized(record.path) ||
                record.loadError !== undefined ||
                !record.requests.has("nona:internal/commonjs")
            )
                continue;
            const path = physicalPath(record.path);
            if (record.path.endsWith(factorySuffix))
                add(nativePath(path), record.index, 0);
            const targets = this.requireTargets.get(path);
            if (!targets) continue;
            const prefix = path.slice(0, path.lastIndexOf("/") + 1);
            for (const [specifier, { base, entry, addonPath }] of targets) {
                let lookup: string;
                if (addonPath) {
                    directories.add(dirname(addonPath));
                    entries.set(nativePath(addonPath), 3);
                }
                if (Array.isArray(entry)) {
                    // Failures include the importing file's source location.
                    lookup = nativePath(path) + "\0" + specifier;
                    failures.set(lookup, entry);
                    if (!base) {
                        // A bad manifest may leave no compiled file inside the
                        // directory. Index that path so equivalent requests see
                        // the error without sharing this importer's location.
                        if (
                            entry[3] === "ERR_INVALID_PACKAGE_CONFIG" &&
                            (specifier.startsWith(".") ||
                                specifier.startsWith("/"))
                        ) {
                            const target = specifier.startsWith("/")
                                ? specifier
                                : prefix + specifier;
                            directories.add(normalizePath(target));
                        }
                        // Ordinary misses and addon load failures stay local.
                        if (!entry[4]) continue;
                        lookup = entry[4];
                    }
                } else {
                    lookup = entry.native;
                    const index = record.runtimeRequests.get(entry.path);
                    if (entry.syntaxError !== undefined) {
                        directories.add(dirname(entry.path));
                        entries.set(entry.native, entry.syntaxError);
                    } else if (index !== undefined && entry.kind !== 0)
                        add(entry.native, index, entry.kind);
                    // Exact file names and builtins already have a direct key.
                    if (
                        index !== undefined &&
                        (entry.kind === 2 ||
                            (specifier.startsWith("./") &&
                                prefix + specifier.slice(2) ===
                                    physicalPath(entry.path)))
                    )
                        continue;
                }
                const directory = base
                    ? nativeDirectory(base.directory)
                    : nativeDirname(path);
                const key = directory + "\0" + specifier;
                // A resolve-only builtin has no getter. Keep its explicit
                // classification even when its importer never executes.
                if (!base && !Array.isArray(entry) && entry.kind === 2) {
                    resolvedBuiltins.set(key, lookup);
                    continue;
                }
                if (base?.scoped) scopeRoots.add(directory);
                const table = !base
                    ? requests
                    : base.scoped
                      ? scoped
                      : packages;
                // A failed addon load also carries its resolve-only filename.
                if (Array.isArray(entry) || !table.has(key))
                    table.set(key, lookup);
            }
        }
        // Explicit extensions do not need a format lookup. Resolve their scope
        // here too, stopping at the nearest manifest or node_modules boundary.
        const scopes = new Map<string, string>();
        const directoryEntries = new Map<string, string>();
        const siblingOverrides = new Map<string, string>();
        let hasInvalidScopes = false;
        // A file probe or a manifest can name a link. Both must reach
        // the canonical getter, without introducing any uncompiled files.
        const aliases = new Map<string, string>();
        for (const [link, target] of this.resolver.knownFileLinks()) {
            const name = nativePath(target);
            if (!entries.has(name)) continue;
            aliases.set(nativePath(link), name);
            directories.add(dirname(link));
        }
        const linkedName = (path: string) => {
            const name = nativePath(path);
            return aliases.get(name) ?? name;
        };
        const files = {
            isFile: (path: string) => entries.has(linkedName(path)),
        };
        const invalidConfig = (key: string, error: unknown) => {
            if (!(error instanceof PackageConfigError)) throw error;
            failures.set(key, [
                error.message,
                null,
                4,
                "ERR_INVALID_PACKAGE_CONFIG",
            ]);
        };
        // The selected main can live in another package. Reuse the manifests
        // found by resolution and probe only files already linked above.
        for (const path of this.resolver.knownMainDirectories())
            directories.add(path);
        for (const path of directories) {
            const directory = nativeDirectory(path);
            try {
                const scope = this.resolver.scopeAt(path);
                if (scope) {
                    const root = nativeDirname(scope.path);
                    if (scope.main) directories.add(dirname(scope.path));
                    if (root !== directory && scopeRoots.has(root))
                        scopes.set(directory, root);
                }
            } catch (error) {
                // Defer this error until a non-builtin request from this scope.
                invalidConfig(directory, error);
                hasInvalidScopes = true;
            }
            try {
                // A trailing separator requires a directory decision. A
                // sibling selected as an explicit package main is still valid.
                const entry = this.resolver.directoryEntry(path, false, files);
                if (!entry) continue;
                directoryEntries.set(directory, linkedName(entry));
                // The plain request may prefer an extension fallback to a
                // nonstandard directory index. Store only differing choices.
                if (
                    files.isFile(path + ".mjs") ||
                    files.isFile(path + ".cjs")
                ) {
                    const plain = this.resolver.directoryEntry(
                        path,
                        true,
                        files,
                    );
                    if (plain && plain !== entry)
                        siblingOverrides.set(directory, linkedName(plain));
                }
            } catch (error) {
                const key = "\0" + directory;
                invalidConfig(key, error);
                directoryEntries.set(directory, key);
            }
        }
        // parseTable marks this one getter synchronous. Its argument always
        // comes from the index, never directly from a computed specifier.
        // Keep a constant number of string literals. Even the loader's first
        // evaluation can follow user code that has already replaced JSON.parse.
        const data = JSON.stringify({
            entries: packTable(entries),
            aliases: packTable(aliases),
            failures: packTable(failures),
            requests: packTable(requests),
            resolvedBuiltins: packTable(resolvedBuiltins),
            packages: packTable(packages),
            scoped: packTable(scoped),
            scopes: packTable(scopes),
            directories: packTable(directoryEntries),
            siblingOverrides: packTable(siblingOverrides),
        });
        const source = `hasInvalidScopes = ${hasInvalidScopes};
        discover = () => ({
            data: ${data},
            get: name => import(name)
        });`;
        loader.ast.body.push(...this.parseTable(source).body);
    }

    // Mark the generated getters before inserting any user code. They use
    // import()'s graph discovery but never enqueue a job or return a promise.
    private parseTable(source: string): A.Program {
        const program = parse(lex(source, { module: true }), { module: true });
        walk(program.body, (node) => {
            if (node.kind === "ImportCall")
                (node as A.ImportCall).requireSync = true;
        });
        return program;
    }

    /** The record that registers an ES module's createRequire table. */
    private requireTableProgram(path: string): A.Program {
        const analysis = this.moduleRequires.get(path) ?? {
            sites: [],
            requires: [],
            resolves: [],
        };
        const { imports, entries } = this.requireTable(path, analysis);
        const source =
            `import {defineRequire as __nona_cjs_define_require} from 'nona:internal/commonjs';\n` +
            imports.join("\n") +
            `\n__nona_cjs_define_require(${JSON.stringify(nativePath(path))}, new Map([${entries.join(", ")}]));\n`;
        return this.parseTable(source);
    }

    private factoryProgram(path: string): A.Program {
        const wrapper = this.wrapper(path),
            analysis = this.analysis(path);
        const { imports, entries } = this.requireTable(path, analysis);
        imports.unshift(
            `import {define as __nona_cjs_define} from 'nona:internal/commonjs';`,
        );
        const header =
            imports.join("\n") +
            `\nexport default __nona_cjs_define(${JSON.stringify(nativePath(path))}, ${JSON.stringify(nativeDirname(path))}, null, new Map([${entries.join(", ")}]));\n`;
        const program = this.parseTable(header);
        // The wrapper's own Function(...) and eval(...) are compiled ahead of time
        // in its scope; their hoisted helpers move into the wrapper's body.
        const lowered = lowerLiteralEval(
            lowerDynamicFunctions(wrapper.program),
        );
        const statement = lowered.body.find(
            (s) =>
                s.kind === "ExpressionStatement" &&
                (s as A.ExpressionStatement).expression.kind ===
                    "FunctionExpression",
        ) as A.ExpressionStatement | undefined;
        if (!statement) fail(`Cannot compile CommonJS module ${path}`, path);
        const fn = statement!.expression as A.FunctionExpression;
        const hoisted = lowered.body.filter((s) => s !== statement);
        if (hoisted.length)
            fn.body = { ...fn.body, body: [...hoisted, ...fn.body.body] };
        fn.dynamic = true;
        const exported = program.body[
            program.body.length - 1
        ] as A.ExportDeclaration;
        (exported.defaultExpression as A.Call).arguments[2] = fn;
        // Function source text (toString, coverage) comes from the wrapper's text.
        return { ...program, source: wrapper.program.source };
    }
}
