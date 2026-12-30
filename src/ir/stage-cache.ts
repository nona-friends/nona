import type * as A from "../frontend/ast.js";
import type {
    Binding,
    BoundFunction,
    BoundProgram,
} from "../frontend/bound.js";
import {
    cloneFrontendValue,
    computedSyntax,
    type FrontendCache,
} from "../frontend/parse-cache.js";
import { encodeStageValue } from "../incremental-cache-codec.js";
import {
    writeStageSnapshot,
    type EffectiveFlags,
    type StageRequest,
} from "../incremental-cache.js";
import type { FfiDeclarationIR, FunctionIR, ModuleIR } from "./model.js";
import { validFunctionIR } from "./validate-cache.js";

/** No profile is consumed today; its identity partitions optimized results only. */
export interface OptimizationIdentity {
    target: string;
    runtimeABI: string;
    flags?: EffectiveFlags;
    assumptions?: EffectiveFlags;
    profileIdentity?: string | null;
}
export interface AllocationState {
    next: number;
    ffi: FfiDeclarationIR[];
}
interface Lowered {
    fn: FunctionIR;
    templates: number;
    ffi: FfiDeclarationIR[];
}

/** Template slots are local relocations, disjoint from binding-owned globals. */
const templateBase = -0x100000000;

function byOwner(
    functions: BoundFunction[],
    ownerOf: (fn: BoundFunction) => number | undefined,
) {
    const groups = new Map<number | undefined, BoundFunction[]>();
    for (const fn of functions) {
        const owner = ownerOf(fn);
        const group = groups.get(owner);
        if (group) group.push(fn);
        else groups.set(owner, [fn]);
    }
    return groups;
}

/** Keep binder insertion order in the serialized key. Reachability is local
 * to each unit, so a shared node can still participate in several keys. */
function byNode<T>(map: Map<A.Node, T> | undefined) {
    type Row = { node: A.Node; value: T; order: number };
    const index = new Map<object, Row>();
    for (const [node, value] of map ?? [])
        index.set(node, { node, value, order: index.size });
    return (nodes: Set<object>, project: (value: T) => unknown) => {
        if (!index.size) return [];
        const rows: Row[] = [];
        for (const node of nodes) {
            const row = index.get(node);
            if (row) rows.push(row);
        }
        rows.sort((a, b) => a.order - b.order);
        return rows.map(({ node, value }) => [node, project(value)]);
    };
}

/** Build once for the current linked program, never across compilations. */
export function indexLoweringInputs(bound: BoundProgram) {
    // Generated getters have script source attribution. Group them with the
    // exporting module for caching only, so its projection visits the getter's
    // synthetic #export reference and includes the current resolved binding.
    const getterOwners = new Map<BoundFunction, number>();
    for (const module of bound.modules ?? [])
        for (const getter of module.getters)
            getterOwners.set(getter, module.record.index);
    const ownerOf = (fn: BoundFunction) => fn.module ?? getterOwners.get(fn);
    return {
        ownerOf,
        functions: byOwner(bound.functions, ownerOf),
        declarations: byOwner(bound.declarations, ownerOf),
        bindings: byNode(bound.bindings),
        functionNodes: byNode(bound.functionNodes),
        withChains: byNode(bound.withChains),
        lexicalScopes: byNode(bound.lexicalScopes),
        scopeFunctions: byNode(bound.scopeFunctions),
        annexBFunctions: byNode(bound.annexBFunctions),
    };
}

/** Project exactly the binding data lowering can consume for this source unit.
 * Resolved storage and function indices intentionally participate: a layout
 * change rebuilds affected lowering rather than trusting stale graph identities.
 * No unrelated module body or graph-wide optimization fact enters this key.
 */
export function loweringContext(
    bound: BoundProgram,
    owner: number | undefined,
    cache: FrontendCache,
    index = indexLoweringInputs(bound),
): string {
    const module = owner === undefined ? undefined : bound.modules![owner]!;
    const ast = module?.record.ast ?? bound.ast;
    const functions = index.functions.get(owner) ?? [];
    const nodes = new Set<object>();
    const pending: unknown[] = [ast, ...functions.map((fn) => fn.declaration)];
    while (pending.length) {
        const value = pending.pop();
        if (!value || typeof value !== "object" || nodes.has(value)) continue;
        nodes.add(value);
        pending.push(...Object.values(value));
    }
    const label = (fn: BoundFunction) => ({
        index: fn.index,
        realmLocal: fn.realmLocal,
    });
    const binding = (b: Binding): unknown =>
        b.kind === "globalProperty"
            ? b
            : {
                  ...b,
                  knownFunction: b.knownFunction && label(b.knownFunction),
                  // capturedByValue reads the owning function's parameter syntax.
                  parameterOwner:
                      b.kind === "parameter"
                          ? bound.functions[b.owner]?.declaration
                          : undefined,
              };
    const fn = (f: BoundFunction): unknown => ({
        ...f,
        parent: f.parent && label(f.parent),
        parameters: f.parameters.map(binding),
        locals: f.locals.map(binding),
        captures: f.captures.map(binding),
        declarations: f.declarations.map(label),
        restParameter: f.restParameter && binding(f.restParameter),
        self: f.self && binding(f.self),
        argumentsBinding: f.argumentsBinding && binding(f.argumentsBinding),
    });
    return cache.hash(
        encodeStageValue({
            ast,
            computed: computedSyntax(ast),
            functions: functions.map(fn),
            declarations: (index.declarations.get(owner) ?? []).map(label),
            // Module evaluation frames share the main frame's layout and prologue.
            mainLocals: bound.mainLocals.map(binding),
            script: {
                strict: bound.ast.strict,
                source: bound.ast.source,
                module: bound.ast.module,
            },
            bindings: index.bindings(nodes, binding),
            functionNodes: index.functionNodes(nodes, fn),
            withChains: index.withChains(nodes, (list) => list.map(binding)),
            lexicalScopes: index.lexicalScopes(nodes, (list) =>
                list.map(binding),
            ),
            scopeFunctions: index.scopeFunctions(nodes, (list) => list.map(fn)),
            annexBFunctions: index.annexBFunctions(nodes, binding),
            module: module && {
                index: module.record.index,
                path: module.record.path,
                // A different resolution can occupy the same global slots.
                requests: [...module.record.requests].map(([name, target]) => [
                    name,
                    bound.modules![target]!.record.path,
                ]),
                namespace: binding(module.namespace),
                meta: binding(module.meta),
                exportNames: module.exportNames,
                getters: module.getters.map(label),
            },
        }),
    );
}

/** Lower producers use private allocation tables; assembly replays allocation in
 * the original body/namespace/function order, including FFI deduplication.
 */
export function cachedLowering(
    cache: FrontendCache | undefined,
    context: string | undefined,
    bindingKey: string | undefined,
    id: string,
    globalCount: number,
    shared: AllocationState,
    produce: (allocation: AllocationState) => FunctionIR,
): FunctionIR {
    const request: StageRequest<"lowering"> | undefined =
        cache && context
            ? {
                  stage: "lowering",
                  compiler: cache.compiler,
                  inputs: {
                      bindingKey: bindingKey || context,
                      flags: { context, id },
                  },
                  dependencies: { version: 1, entries: [] },
              }
            : undefined;
    const validate = (value: unknown): value is Lowered => {
        const p = value as Lowered | null;
        return (
            !!p &&
            Number.isSafeInteger(p.templates) &&
            p.templates >= 0 &&
            Array.isArray(p.ffi) &&
            p.ffi.every(
                (f) =>
                    !!f &&
                    typeof f.dll === "string" &&
                    typeof f.name === "string" &&
                    typeof f.signature === "string" &&
                    Number.isSafeInteger(f.span?.start) &&
                    Number.isSafeInteger(f.span?.end) &&
                    (f.libraries === undefined ||
                        Object.entries(f.libraries).every(
                            ([k, v]) =>
                                ["win32", "linux", "darwin"].includes(k) &&
                                typeof v === "string",
                        )),
            ) &&
            validFunctionIR(p.fn) &&
            p.fn.id === id &&
            p.templates <=
                p.fn.blocks.reduce((n, b) => n + b.operations.length, 0) &&
            p.ffi.length <=
                p.fn.blocks.reduce((n, b) => n + b.operations.length, 0) &&
            p.fn.blocks.every((b) =>
                b.operations.every(
                    (op) =>
                        ((op.kind !== "loadGlobal" &&
                            op.kind !== "storeGlobal") ||
                            op.prelude ||
                            (op.index >= 0 && op.index < globalCount) ||
                            (op.index >= templateBase &&
                                op.index < templateBase + p.templates)) &&
                        (op.kind !== "call" ||
                            !op.target.startsWith("ffi.") ||
                            (/^ffi\.\d+\.get$/.test(op.target) &&
                                Number(op.target.split(".")[1]) <
                                    p.ffi.length)),
                ),
            )
        );
    };
    const found = request && cache!.store.get(request, validate);
    let value: Lowered;
    if (found?.status === "hit") value = ownedIR(cache!, found.value);
    else {
        const allocation: AllocationState = { next: templateBase, ffi: [] };
        value = {
            fn: produce(allocation),
            templates: allocation.next - templateBase,
            ffi: allocation.ffi,
        };
        if (request)
            writeStageSnapshot(
                cache!.store,
                request,
                value,
                cloneFrontendValue,
            );
    }
    const ffi = value.ffi.map((declaration) => {
        let index = shared.ffi.findIndex(
            (d) =>
                d.dll.toLowerCase() === declaration.dll.toLowerCase() &&
                d.name === declaration.name &&
                d.signature.replace(/\s+/g, "") ===
                    declaration.signature.replace(/\s+/g, ""),
        );
        if (index < 0) {
            index = shared.ffi.length;
            shared.ffi.push(declaration);
        }
        return index;
    });
    for (const block of value.fn.blocks)
        for (const op of block.operations) {
            if (
                (op.kind === "loadGlobal" || op.kind === "storeGlobal") &&
                !op.prelude &&
                op.index < 0
            )
                op.index = shared.next + op.index - templateBase;
            if (op.kind === "call" && op.target.startsWith("ffi."))
                op.target = `ffi.${ffi[Number(op.target.split(".")[1])]!}.get`;
        }
    shared.next += value.templates;
    return value.fn;
}

// Decoding a disk entry already made a private graph. A wrapper replacing get
// may retain shared references, even if it copied the rest of the configuration.
function ownedIR<T>(cache: FrontendCache, value: T): T {
    return cache.freshReader === cache.store.get
        ? value
        : cloneFrontendValue(value);
}

/** Local entries depend on the actual localized function and its capture facts.
 * Graph entries depend on ordered IR and all captures: inlining and fusion spend
 * shared budgets, and candidate discovery can inspect every function.
 */
export function cachedOptimization<T extends FunctionIR | ModuleIR>(
    cache: FrontendCache | undefined,
    identity: OptimizationIdentity | undefined,
    input: T,
    facts: unknown,
    produce: () => T,
): T {
    if (!cache || !identity) return produce();
    if (cache.store.enabled === false) {
        cache.store.bypass?.("optimization", "disabled");
        return produce();
    }
    const request: StageRequest<"optimization"> = {
        stage: "optimization",
        compiler: cache.compiler,
        inputs: {
            loweringKey: cache.hash(encodeStageValue({ input, facts })),
            target: identity.target,
            runtimeABI: identity.runtimeABI,
            flags: {
                ...identity.flags,
                unit: "id" in input ? input.id : "graph",
            },
            assumptions: identity.assumptions ?? {},
            profileIdentity: identity.profileIdentity ?? null,
        },
        dependencies: { version: 1, entries: [] },
    };
    const validate = (value: unknown): value is T => {
        const sameSource = (fn: FunctionIR, before: FunctionIR) =>
            fn.id === before.id &&
            fn.name === before.name &&
            encodeStageValue([fn.source, fn.origin]) ===
                encodeStageValue([before.source, before.origin]);
        if ("id" in input) {
            if (!validFunctionIR(value) || !sameSource(value, input))
                return false;
            const globals = new Set(
                input.blocks.flatMap((b) =>
                    b.operations.flatMap((op) =>
                        (op.kind === "loadGlobal" ||
                            op.kind === "storeGlobal") &&
                        !op.prelude
                            ? [op.index]
                            : [],
                    ),
                ),
            );
            return value.blocks.every((b) =>
                b.operations.every(
                    (op) =>
                        (op.kind !== "loadGlobal" &&
                            op.kind !== "storeGlobal") ||
                        op.prelude ||
                        globals.has(op.index),
                ),
            );
        }
        const p = value as ModuleIR | null;
        return (
            !!p &&
            p.globalCount === input.globalCount &&
            Array.isArray(p.functions) &&
            p.functions.length === input.functions.length &&
            p.functions.every(
                (fn, i) =>
                    validFunctionIR(fn) &&
                    sameSource(fn, input.functions[i]!) &&
                    fn.blocks.every((b) =>
                        b.operations.every(
                            (op) =>
                                (op.kind !== "loadGlobal" &&
                                    op.kind !== "storeGlobal") ||
                                op.prelude ||
                                (op.index >= 0 && op.index < input.globalCount),
                        ),
                    ),
            ) &&
            encodeStageValue({ ...p, functions: [] }) ===
                encodeStageValue({ ...input, functions: [] })
        );
    };
    const found = cache.store.get(request, validate);
    if (found.status === "hit") return ownedIR(cache, found.value);
    const result = produce();
    writeStageSnapshot(cache.store, request, result, cloneFrontendValue);
    return result;
}
