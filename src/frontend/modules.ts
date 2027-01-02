import { lowerDynamicFunctions } from "./dynamic-functions.js";
import { lowerLiteralEval } from "./eval-aot.js";
import { boundNames } from "./declarations.js";
import { CompileError } from "../diagnostics.js";
import type * as A from "./ast.js";
import { lex } from "./lexer.js";
import {
    collectSourceUsage,
    requireRuntimePrelude,
    type LinkReasons,
    type SourceUsage,
} from "./link-usage.js";
import { parse } from "./parser.js";
import { walkModule } from "./module-scopes.js";
import {
    collectBuiltinUsage,
    collectGraphBuiltinUsage,
    needsBuiltinInventory,
    type BuiltinUsage,
} from "./builtin-usage.js";

/** A parsed module in the statically known graph. Index 0 is the entry. */
export interface ModuleRecord {
    index: number;
    path: string;
    ast: A.Program;
    /** Parse error of a module loaded for import(); reported when that import runs. */
    loadError?: string;
    /** Specifier text -> index of the resolved module, for static and literal dynamic requests. */
    requests: Map<string, number>;
    /** Modules this one imports statically, in source order (for evaluation). */
    staticRequests: number[];
    /** Exact registry names for an implemented builtin; absent for user modules. */
    builtinAliases?: string[];
    /** Modules reached by a request that is not a static import or export (import(), builtin lookups). */
    dynamicRequests: number[];
    /** A builtin's source usage, kept out of the program's until its unused code is pruned (builtin-pruning.ts). */
    deferredUsage?: { usage: SourceUsage; reasons: LinkReasons };
}

/** Host hooks. Paths are canonical, '/'-separated strings chosen by the host. */
export interface ModuleHost {
    resolve(specifier: string, referrer: string): string | undefined;
    read(path: string): string | undefined;
    /** Specifiers a computed import() in the referrer may name; these modules are compiled in. */
    candidates?(referrer: string): string[];
    builtinAliases?(path: string): string[] | undefined;
    /** Computed lookup excludes opt-in host dependencies unless explicitly requested. */
    builtinCandidates?(includeOptIn?: boolean): string[];
    /** Private providers for lazy globals, excluded from public builtin lookup. */
    builtinGlobalCandidates?(): string[];
    /** A module the host builds as an AST rather than text (a CommonJS factory, src/frontend/commonjs.ts). */
    program?(path: string): A.Program | undefined;
}

function fail(message: string, path: string, node?: A.Node): never {
    throw new CompileError([
        {
            code: "E_MODULE",
            message,
            file: path,
            span: node?.span ?? { start: 0, end: 0 },
        },
    ]);
}

/** Relative specifier resolution over canonical '/'-rooted paths; the runtime mirrors it. */
export function resolveRelative(
    specifier: string,
    referrer: string,
): string | undefined {
    if (
        !specifier.startsWith("./") &&
        !specifier.startsWith("../") &&
        !specifier.startsWith("/")
    )
        return undefined;
    const parts = specifier.startsWith("/")
        ? []
        : referrer.split("/").slice(1, -1);
    for (const segment of specifier.split("/")) {
        if (segment === "" || segment === ".") continue;
        if (segment === "..") parts.pop();
        else parts.push(segment);
    }
    return "/" + parts.join("/");
}

/** Standalone discovery uses the same rules as a graph with one user source. */
export function builtinModuleRequests(
    ast: Pick<A.Program, "body" | "module" | "source">,
    host: ModuleHost,
): string[] {
    const replaced = new Set<string>();
    return selectBuiltinModules(
        collectBuiltinUsage(ast, replaced),
        replaced,
        host,
    );
}

function selectBuiltinModules(
    usage: BuiltinUsage,
    replaced: ReadonlySet<string>,
    host: ModuleHost,
): string[] {
    const { literals, requestedGlobals, lookup } = usage;
    const computed = needsBuiltinInventory(usage, replaced);
    if (lookup || computed) requireRuntimePrelude("process");
    const candidates = host.builtinCandidates?.(true) ?? [],
        globals = host.builtinGlobalCandidates?.() ?? [];
    const requested = candidates.filter((path) =>
        (host.builtinAliases?.(path) ?? []).some((alias) =>
            literals.has(alias),
        ),
    );
    return computed
        ? [
              ...new Set([
                  ...(host.builtinCandidates?.() ?? []),
                  ...requested,
                  ...globals,
              ]),
          ]
        : [
              ...requested,
              ...globals.filter((path) => requestedGlobals.has(path)),
          ];
}

/**
 * Module early errors on top-level names (ECMA-262 16.2.1.1): function and
 * class declarations are lexical in module code, so they may not repeat or
 * collide with var-declared names.
 */
function checkModuleNames(ast: A.Program, path: string): void {
    const lexical = new Map<string, A.Node>(),
        vars = new Map<string, A.Node>();
    const addLexical = (id: A.Identifier) => {
        if (lexical.has(id.name) || vars.has(id.name))
            fail(`Duplicate declaration '${id.name}' in module`, path, id);
        lexical.set(id.name, id);
    };
    const collectVars = (statement: A.Statement | null | undefined): void => {
        if (!statement) return;
        switch (statement.kind) {
            case "Var":
                if (statement.declarationKind === "var")
                    for (const d of statement.declarations)
                        for (const id of boundNames(d.id))
                            vars.set(id.name, id);
                break;
            case "Block":
                statement.body.forEach(collectVars);
                break;
            case "If":
                collectVars(statement.consequent);
                collectVars(statement.alternate);
                break;
            case "While":
            case "DoWhile":
            case "Labeled":
                collectVars(statement.body);
                break;
            case "For":
                if (statement.init?.kind === "Var") collectVars(statement.init);
                collectVars(statement.body);
                break;
            case "ForIn":
            case "ForOf":
                if (statement.left.kind === "Var") collectVars(statement.left);
                collectVars(statement.body);
                break;
            case "Switch":
                for (const c of statement.cases) c.body.forEach(collectVars);
                break;
            case "Try":
                collectVars(statement.body);
                collectVars(statement.handler);
                collectVars(statement.finalizer);
                break;
            case "Export":
                if (statement.declaration) collectVars(statement.declaration);
                break;
        }
    };
    ast.body.forEach(collectVars);
    const exported = new Set<string>();
    const addExport = (name: string, node: A.Node) => {
        if (exported.has(name)) fail(`Duplicate export '${name}'`, path, node);
        exported.add(name);
    };
    for (const statement of ast.body)
        if (statement.kind === "Export") {
            if (statement.isDefault || statement.defaultExpression)
                addExport("default", statement);
            else if (statement.declaration?.kind === "Var")
                for (const d of statement.declaration.declarations)
                    for (const id of boundNames(d.id)) addExport(id.name, id);
            else if (statement.declaration)
                addExport(statement.declaration.id.name, statement.declaration);
            for (const specifier of statement.specifiers ?? [])
                addExport(specifier.exported, statement);
            if (statement.namespace !== undefined)
                addExport(statement.namespace, statement);
        }
    for (const statement of ast.body) {
        const declaration =
            statement.kind === "Export" ? statement.declaration : statement;
        if (!declaration) continue;
        if (declaration.kind === "Function" || declaration.kind === "Class")
            addLexical(declaration.id);
        else if (
            declaration.kind === "Var" &&
            declaration.declarationKind !== "var"
        )
            for (const d of declaration.declarations)
                for (const id of boundNames(d.id)) addLexical(id);
        else if (declaration.kind === "Import")
            for (const specifier of declaration.specifiers)
                addLexical(specifier.local);
    }
}

export function moduleRequests(ast: Pick<A.Program, "body">): {
    static: string[];
    dynamic: string[];
    computed: boolean;
} {
    const statics: string[] = [],
        dynamics: string[] = [];
    let computed = false;
    for (const statement of ast.body) {
        if (statement.kind === "Import") statics.push(statement.source);
        if (statement.kind === "Export" && statement.source !== undefined)
            statics.push(statement.source);
    }
    walkModule(ast.body, (node) => {
        if (node.kind !== "ImportCall") return;
        const argument = (node as A.ImportCall).argument;
        if (argument.kind === "Literal" && typeof argument.value === "string")
            dynamics.push(argument.value);
        else if (
            argument.kind === "Template" &&
            argument.expressions.length === 0
        )
            dynamics.push(argument.quasis[0]!);
        else if (!(
            argument.kind === "Literal" && typeof argument.value === "string"
        ))
            computed = true;
    });
    return { static: statics, dynamic: dynamics, computed };
}

/**
 * Load static and dynamic imports before finalizing builtin lookups. A missing
 * static dependency is a compile error; a missing dynamic one rejects at run time.
 */
export function loadModuleGraph(
    entryPath: string,
    entrySource: string | null,
    host: ModuleHost,
    scriptRequests: string[] = [],
    options: {
        deferBuiltinUsage?: boolean;
        /** Also plan this script's builtins and record its resolved scriptRequests. */
        script?: A.Program;
    } = {},
): ModuleRecord[] {
    const records: ModuleRecord[] = [],
        byPath = new Map<string, ModuleRecord>(),
        scriptTargets = new Map<string, number>();
    const request = (
        specifier: string,
        record?: ModuleRecord,
        isStatic = false,
    ) => {
        const path = record?.path ?? entryPath;
        const resolved = host.resolve(specifier, path);
        if (resolved === undefined) {
            if (isStatic) fail(`Cannot resolve module '${specifier}'`, path);
            return;
        }
        let target = byPath.get(resolved);
        if (!target) {
            const text = host.read(resolved);
            if (text === undefined) {
                if (isStatic)
                    fail(
                        `Cannot read module '${specifier}' (${resolved})`,
                        path,
                    );
                return;
            }
            target = load(resolved, text, !isStatic);
        }
        if (!record) {
            scriptTargets.set(specifier, target.index);
            return;
        }
        record.requests.set(specifier, target.index);
        const indices = isStatic
            ? record.staticRequests
            : record.dynamicRequests;
        if (!indices.includes(target.index)) indices.push(target.index);
    };
    const load = (
        path: string,
        source: string,
        dynamic = false,
    ): ModuleRecord => {
        let ast: A.Program, loadError: string | undefined;
        const builtinAliases = host.builtinAliases?.(path);
        let deferredUsage: ModuleRecord["deferredUsage"];
        try {
            const read = () =>
                host.program?.(path) ??
                lowerLiteralEval(
                    lowerDynamicFunctions(
                        parse(lex(source, { module: true }), { module: true }),
                    ),
                );
            if (builtinAliases && options.deferBuiltinUsage) {
                const collected = collectSourceUsage(read, { detached: true });
                ast = collected.result;
                deferredUsage = collected;
            } else ast = read();
            checkModuleNames(ast, path);
        } catch (error) {
            if (!(error instanceof CompileError)) throw error;
            // A module first reached through import() fails when that import runs.
            if (!dynamic)
                throw new CompileError(
                    error.diagnostics.map((d) => ({
                        ...d,
                        file: d.file || path,
                    })),
                );
            ast = {
                kind: "Program",
                body: [],
                module: true,
                source: "",
                span: { start: 0, end: 0 },
            };
            loadError = error.diagnostics[0]?.message ?? "Invalid module";
        }
        const record: ModuleRecord = {
            index: records.length,
            path,
            ast,
            requests: new Map(),
            staticRequests: [],
            dynamicRequests: [],
            ...(builtinAliases ? { builtinAliases } : {}),
            ...(deferredUsage ? { deferredUsage } : {}),
            ...(loadError === undefined ? {} : { loadError }),
        };
        records.push(record);
        byPath.set(path, record);
        const requests = moduleRequests(ast);
        for (const specifier of requests.static)
            request(specifier, record, true);
        const dynamics = new Set([
            ...requests.dynamic,
            ...(requests.computed ? (host.candidates?.(path) ?? []) : []),
        ]);
        for (const specifier of dynamics) request(specifier, record);
        return record;
    };
    if (entrySource !== null) load(entryPath, entrySource);
    for (const specifier of scriptRequests) request(specifier);

    // Every reachable user source shares the same intrinsics, including
    // scripts and cycles. Trusted providers neither invalidate intrinsics
    // nor recursively request the inventory through their own exports.
    const replaced = new Set<string>();
    const { modules, script } = collectGraphBuiltinUsage(
        records,
        replaced,
        scriptTargets,
        options.script,
    );
    for (const [record, usage] of modules)
        for (const specifier of selectBuiltinModules(usage, replaced, host))
            request(specifier, record);
    if (script && options.script) {
        for (const specifier of selectBuiltinModules(script, replaced, host))
            request(specifier);
        options.script.scriptRequests = [...scriptTargets];
    }
    return records;
}
