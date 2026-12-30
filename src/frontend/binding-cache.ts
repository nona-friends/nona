import type * as A from "./ast.js";
import type {
    Binding,
    BoundFunction,
    BoundModule,
    LocalModuleBinding,
    StorageBinding,
} from "./bound.js";
import type { ModuleRecord } from "./modules.js";
import {
    everyDense,
    type DependencyManifest,
    type StageRequest,
} from "../incremental-cache.js";
import { encodeStageValue } from "../incremental-cache-codec.js";
import {
    cloneFrontendValue,
    computedSyntax,
    denseProgramBody,
    type FrontendCache,
} from "./parse-cache.js";
import { computedMembers } from "./link-usage.js";

/** Validate ownership before rebasing any persisted local indices. */
function validLocal(value: unknown): value is LocalModuleBinding {
    const p = value as LocalModuleBinding | null;
    if (
        !p ||
        p.ast?.kind !== "Program" ||
        !denseProgramBody(p.ast.body) ||
        ![
            p.globals,
            p.mainLocals,
            p.functions,
            p.declarations,
            p.imports,
            p.computed,
        ].every(Array.isArray) ||
        ![
            p.names,
            p.externals,
            p.functionNodes,
            p.bindings,
            p.withChains,
            p.lexicalScopes,
            p.scopeFunctions,
            p.annexBFunctions,
        ].every((m) => m instanceof Map) ||
        p.modules !== undefined
    )
        return false;
    const node = (n: A.Node) =>
        !!n &&
        typeof n.kind === "string" &&
        Number.isInteger(n.span?.start) &&
        Number.isInteger(n.span?.end);
    const storage = new Set<StorageBinding>();
    const add = (
        list: StorageBinding[],
        kind: StorageBinding["kind"] | null,
        owner: number,
    ) => {
        if (!Array.isArray(list)) return false;
        return everyDense(list, (b, index) => {
            if (
                !b ||
                (kind
                    ? b.kind !== kind
                    : b.kind !== "local" && b.kind !== "parameter") ||
                b.index !== index ||
                b.owner !== owner ||
                typeof b.name !== "string" ||
                storage.has(b)
            )
                return false;
            storage.add(b);
            return true;
        });
    };
    if (!add(p.globals, "global", -1) || !add(p.mainLocals, "local", -1))
        return false;
    for (const [index, fn] of p.functions.entries()) {
        if (
            !fn ||
            fn.index !== index ||
            fn.module !== 0 ||
            typeof fn.strict !== "boolean" ||
            !node(fn.declaration) ||
            !["Function", "FunctionExpression"].includes(fn.declaration.kind) ||
            (fn.parent !== null &&
                !p.functions.slice(0, index).includes(fn.parent)) ||
            ![fn.parameters, fn.captures, fn.declarations].every(
                Array.isArray,
            ) ||
            !add(fn.locals, null, index) ||
            p.functionNodes.get(fn.declaration) !== fn
        )
            return false;
    }
    for (const entry of p.imports) {
        const b = entry?.binding;
        if (
            !b ||
            b.kind !== "global" ||
            b.index !== -1 ||
            b.owner !== -1 ||
            typeof entry.source !== "string" ||
            (entry.imported !== null && typeof entry.imported !== "string") ||
            !node(entry.node) ||
            storage.has(b) ||
            p.names.get(b.name) !== b
        )
            return false;
        storage.add(b);
    }
    const external = new Set<Binding>();
    for (const [name, b] of p.externals) {
        if (
            !b ||
            name !== b.name ||
            (b.kind !== "globalProperty" &&
                (b.kind !== "global" || b.index !== -1 || b.owner !== -1))
        )
            return false;
        external.add(b);
    }
    const binding = (b: Binding) =>
        !!b &&
        (storage.has(b as StorageBinding) ||
            external.has(b) ||
            (b.kind === "globalProperty" && typeof b.name === "string"));
    const fn = (f: BoundFunction) => !!f && p.functions[f.index] === f;
    for (const b of storage)
        if (b.knownFunction !== undefined && !fn(b.knownFunction)) return false;
    for (const f of p.functions) {
        if (
            !everyDense(f.parameters, (b) => f.locals.includes(b)) ||
            !everyDense(f.captures, binding) ||
            !everyDense(f.declarations, fn) ||
            [f.self, f.restParameter, f.argumentsBinding].some(
                (b) => b !== undefined && !f.locals.includes(b),
            )
        )
            return false;
    }
    return (
        everyDense(p.declarations, fn) &&
        everyDense(p.computed, (n) => node(n) && n.kind === "Member") &&
        [...p.names].every(
            ([name, b]) => typeof name === "string" && binding(b),
        ) &&
        [...p.bindings, ...p.annexBFunctions!].every(
            ([n, b]) => node(n) && binding(b),
        ) &&
        [...p.functionNodes].every(([n, f]) => n === f.declaration && fn(f)) &&
        [...p.withChains, ...p.lexicalScopes].every(
            ([n, list]) =>
                node(n) && Array.isArray(list) && everyDense(list, binding),
        ) &&
        [...p.scopeFunctions].every(
            ([n, list]) =>
                node(n) && Array.isArray(list) && everyDense(list, fn),
        )
    );
}

/** The local key deliberately excludes dependency contents and graph indices.
 * Linking is reconstructed from current exports; downstream keys use metadata.
 */
export function reuseModuleBinding(
    record: ModuleRecord,
    scriptNames: Map<string, Binding>,
    cache: FrontendCache | undefined,
    analyze: (externals: Map<string, Binding>) => LocalModuleBinding,
): { local: LocalModuleBinding; identity: string } {
    // Classic script globals are symbolic inputs, never graph-owned storage.
    const externals = new Map(
        [...scriptNames].map(([name, b]): [string, Binding] => [
            name,
            b.kind === "globalProperty" ? { ...b } : { ...b, index: -1 },
        ]),
    );
    if (!cache || cache.store.enabled === false) {
        cache?.store.bypass?.("binding", "disabled");
        return { local: analyze(externals), identity: "" };
    }
    const syntax = cache.hash(
        encodeStageValue({
            ast: record.ast,
            computed: computedSyntax(record.ast),
        }),
    );
    const scope = cache.hash(encodeStageValue(externals));
    const request: StageRequest<"binding"> = {
        stage: "binding",
        compiler: cache.compiler,
        inputs: {
            parsingKey: syntax,
            resolutionKey: "module-local",
            flags: { scope },
        },
        dependencies: {
            version: 1,
            entries: [{ kind: "source", identity: record.path, hash: syntax }],
        },
    };
    const found = cache.store.get(request, validLocal);
    // Carry the store's complete stage key, including its schema, downstream.
    const identity = found.key;
    if (found.status === "hit") {
        const local = cloneFrontendValue(found.value);
        for (const member of local.computed) computedMembers.add(member);
        return { local, identity };
    }
    const local = analyze(externals);
    cache.store.set(request, cloneFrontendValue(local));
    return { local, identity };
}

/** Dependency closures use paths and symbolic export owners, never slot/function
 * numbers. A sorted closure handles cycles and invalidates transitive consumers
 * without evicting their independent scope analysis.
 */
export function bindingMetadata(
    modules: BoundModule[],
    locals: string[],
    cache: FrontendCache,
): void {
    if (cache.store.enabled === false) return;
    const sources = modules.map((m) => cache.hash(m.record.ast.source ?? ""));
    const own = modules.map((m, index): DependencyManifest["entries"] => [
        { kind: "source", identity: m.record.path, hash: sources[index]! },
        { kind: "stage", identity: m.record.path, hash: locals[index]! },
        {
            kind: "exports",
            identity: m.record.path,
            hash: cache.hash(
                encodeStageValue({
                    names: m.exportNames,
                    // The local key contains import/export declarations and their aliases.
                    local: locals[index],
                    edges: [...m.record.requests].map(([specifier, next]) => [
                        specifier,
                        modules[next]!.record.path,
                    ]),
                    error: m.linkError,
                }),
            ),
        },
        ...(m.record.bindingDependencies?.().entries ?? []),
    ]);
    for (const [index, module] of modules.entries()) {
        const visited = new Set<number>(),
            pending = [index];
        const entries = new Map<
            string,
            DependencyManifest["entries"][number]
        >();
        while (pending.length) {
            const next = pending.pop()!;
            if (visited.has(next)) continue;
            visited.add(next);
            for (const entry of own[next]!)
                entries.set(entry.kind + "\0" + entry.identity, entry);
            for (const target of modules[next]!.record.requests.values())
                pending.push(target);
            entries.set("transitive\0" + modules[next]!.record.path, {
                kind: "transitive",
                identity: modules[next]!.record.path,
                hash: locals[next]!,
            });
        }
        const dependencies: DependencyManifest = {
            version: 1,
            entries: [...entries.values()].sort((a, b) => {
                const left = a.kind + "\0" + a.identity,
                    right = b.kind + "\0" + b.identity;
                return left < right ? -1 : left > right ? 1 : 0;
            }),
        };
        module.binding = {
            localIdentity: locals[index]!,
            dependencies,
            identity: cache.hash(
                encodeStageValue({ compiler: cache.compiler, dependencies }),
            ),
        };
    }
}
