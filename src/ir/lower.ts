import type * as A from "../frontend/ast.js";
import type { BoundProgram } from "../frontend/bound.js";
import type {
    FfiDeclarationIR,
    FunctionIR,
    ModuleIR,
    Operation,
} from "./model.js";
import { internalError } from "../diagnostics.js";
import { annotateDirectCalls } from "./calls.js";
import { inlineDirectCalls } from "./inline.js";
import { fuseArrayPipelines } from "./array-pipelines.js";
import { optimizeFunction } from "./optimize.js";
import { initializedCaptures } from "./initialization.js";
import { EntryLowerer } from "./lower/entry.js";
import {
    cachedLowering,
    cachedOptimization,
    indexLoweringInputs,
    loweringContext,
    type OptimizationIdentity,
} from "./stage-cache.js";
import type { FrontendCache } from "../frontend/parse-cache.js";
import { pinnedLocalThreshold } from "./liveness.js";
export { importMetaFields } from "./lower/expressions.js";

export interface LowerOptions {
    cache?: FrontendCache;
    optimizationIdentity?: OptimizationIdentity;
    /** Inline small known callees (src/ir/inline.ts); off for coverage and call statistics, which count calls. */
    inline?: boolean;
    /** Fuse proven numeric array pipelines; disabled when calls are observed. */
    arrayPipelines?: boolean;
}

/** Keep a module's private immutable bindings in its evaluation frame when
 * every use is in that frame. An exported binding's namespace getter or a
 * closure that uses it requires persistent storage. */
function localizePrivateModuleConstants(
    bound: BoundProgram,
    functions: FunctionIR[],
): void {
    const owners = new Map<number, number>();
    for (const { record } of bound.modules ?? []) {
        if (record.ast.topLevelAwait) continue;
        for (const binding of bound.lexicalScopes.get(record.ast) ?? [])
            if (
                binding.kind === "global" &&
                binding.module &&
                binding.lexical &&
                binding.mutable === false
            )
                owners.set(binding.index, record.index);
    }
    if (!owners.size) return;

    for (const fn of functions)
        for (const block of fn.blocks) {
            const uninitialized = new Set<number>();
            for (const op of block.operations) {
                if (op.kind === "uninitialized") uninitialized.add(op.dest);
                if (
                    (op.kind !== "loadGlobal" && op.kind !== "storeGlobal") ||
                    op.prelude
                )
                    continue;
                const owner = owners.get(op.index);
                if (owner === undefined || fn.id === `js.module.${owner}`)
                    continue;
                // Instantiation sets a dead-zone marker before evaluation.
                // That marker can stay in the unused persistent slot.
                if (
                    fn.id === `js.namespace.${owner}` &&
                    op.kind === "storeGlobal" &&
                    uninitialized.has(op.source)
                )
                    continue;
                owners.delete(op.index);
            }
        }

    for (const fn of functions) {
        if (!fn.id.startsWith("js.module.")) continue;
        const owner = Number(fn.id.slice("js.module.".length));
        const locals = new Map<number, number>();
        for (const block of fn.blocks)
            block.operations = block.operations.map((op): Operation => {
                if (
                    (op.kind !== "loadGlobal" && op.kind !== "storeGlobal") ||
                    op.prelude ||
                    owners.get(op.index) !== owner
                )
                    return op;
                let slot = locals.get(op.index);
                if (slot === undefined) {
                    slot = fn.slotCount++;
                    locals.set(op.index, slot);
                }
                return op.kind === "loadGlobal"
                    ? { kind: "copy", dest: op.dest, source: slot }
                    : { kind: "copy", dest: slot, source: op.source };
            });
        if (locals.size)
            fn.blocks[0]!.operations.unshift(
                ...[...locals.values()].map((dest): Operation => ({
                    kind: "uninitialized",
                    dest,
                })),
            );
    }
}

export function lower(
    bound: BoundProgram,
    options: LowerOptions = {},
): ModuleIR {
    const templateCaches = {
        next: bound.globals.length,
        ffi: [] as FfiDeclarationIR[],
    };
    const contexts = new Map<number | undefined, string>();
    const inputs =
        options.cache && options.cache.store.enabled !== false
            ? indexLoweringInputs(bound)
            : undefined;
    const produce = (
        owner: number | undefined,
        id: string,
        run: (allocation: typeof templateCaches) => FunctionIR,
    ) => {
        if (options.cache?.store.enabled === false)
            options.cache.store.bypass?.("lowering", "disabled");
        else if (options.cache && !contexts.has(owner)) {
            contexts.set(
                owner,
                loweringContext(bound, owner, options.cache, inputs),
            );
        }
        return cachedLowering(
            options.cache,
            contexts.get(owner),
            // The context covers freshly linked imports and re-exports.
            // Dependency bodies enter whole-program optimization separately.
            owner === undefined
                ? undefined
                : bound.modules![owner]!.binding?.localIdentity,
            id,
            bound.globals.length,
            templateCaches,
            run,
        );
    };
    const functions = [
        // Registration and evaluation order are program assembly, never a
        // module-local payload. It must see the current graph on every build.
        bound.modules
            ? new Lowerer(bound, null, templateCaches, -1).run(bound.ast.body)
            : produce(undefined, "js.main", (allocation) =>
                  new Lowerer(bound, null, allocation).run(bound.ast.body),
              ),
    ];
    for (const module of bound.modules ?? [])
        functions.push(
            produce(
                module.record.index,
                `js.module.${module.record.index}`,
                (allocation) =>
                    new Lowerer(
                        bound,
                        null,
                        allocation,
                        module.record.index,
                    ).run(module.record.ast.body),
            ),
        );
    for (const module of bound.modules ?? [])
        functions.push(
            produce(
                module.record.index,
                `js.namespace.${module.record.index}`,
                (allocation) =>
                    new Lowerer(
                        bound,
                        null,
                        allocation,
                        module.record.index,
                    ).namespaceFunction(),
            ),
        );
    // Source ranges for coverage (V8 reports the script itself as an unnamed function).
    if (!bound.modules)
        functions[0] = {
            ...functions[0]!,
            source: { script: 0, name: "", start: 0, end: bound.ast.span.end },
        };
    (bound.modules ?? []).forEach((module, i) => {
        functions[i + 1] = {
            ...functions[i + 1]!,
            source: {
                script: module.record.index + 1,
                name: "",
                start: 0,
                end: module.record.ast.span.end,
            },
        };
    });
    for (const f of bound.functions) {
        const lowered = produce(
            inputs?.ownerOf(f),
            `${f.realmLocal ? "js.rfn" : "js.fn"}.${f.index}`,
            (allocation) =>
                new Lowerer(bound, f, allocation).run(f.declaration.body.body),
        );
        functions.push({
            ...lowered,
            source: {
                script: f.module === undefined ? 0 : f.module + 1,
                name: lowered.name.startsWith("<") ? "" : lowered.name,
                start: f.declaration.span.start,
                end: f.declaration.span.end,
            },
        });
    }
    localizePrivateModuleConstants(bound, functions);
    // Keep member source attribution on operations before cross-function inlining.
    for (const fn of functions)
        for (const block of fn.blocks)
            for (const op of block.operations)
                if (op.kind === "property" || op.kind === "superGet")
                    op.sourceScript = fn.source?.script ?? 0;
    // Names as V8 reports them: the name given where the function is created
    // (declarations, `const f = () => …`, classes), a method's literal key, and
    // a get/set prefix for accessors.
    const names = new Map<string, string>();
    for (const fn of functions)
        for (const block of fn.blocks) {
            const constants = new Map<number, string>(),
                created = new Map<number, string>();
            for (const op of block.operations) {
                if (op.kind === "constant" && typeof op.value === "string")
                    constants.set(op.dest, op.value);
                else if (
                    (op.kind === "copy" ||
                        (op.kind === "unary" &&
                            op.operator === "propertyKey")) &&
                    constants.has(op.kind === "copy" ? op.source : op.argument)
                )
                    constants.set(
                        op.dest,
                        constants.get(
                            op.kind === "copy" ? op.source : op.argument,
                        )!,
                    );
                if (op.kind === "newFunction") {
                    const name =
                        op.name !== undefined && op.name !== ""
                            ? op.name
                            : op.nameSlot !== undefined
                              ? constants.get(op.nameSlot)
                              : undefined;
                    if (name !== undefined && !names.has(op.target))
                        names.set(op.target, name);
                    created.set(op.dest, op.target);
                }
                if (op.kind === "defineAccessor" && created.has(op.source)) {
                    const target = created.get(op.source)!,
                        name = names.get(target);
                    if (name !== undefined)
                        names.set(target, (op.setter ? "set " : "get ") + name);
                }
            }
        }
    for (const [i, fn] of functions.entries())
        if (fn.source && fn.source.name === "" && names.has(fn.id))
            functions[i] = {
                ...fn,
                source: { ...fn.source, name: names.get(fn.id)! },
            };
    const captures = initializedCaptures(functions);
    const identity = options.optimizationIdentity && {
        ...options.optimizationIdentity,
        flags: {
            ...options.optimizationIdentity.flags,
            inline: !!options.inline,
            arrayPipelines: options.arrayPipelines !== false,
        },
        assumptions: {
            ...options.optimizationIdentity.assumptions,
            // Non-finite overrides also have precise semantics in liveFloor.
            pinnedLocalThreshold: String(pinnedLocalThreshold),
        },
    };
    const module: ModuleIR = {
        ...(templateCaches.ffi.length ? { ffi: templateCaches.ffi } : {}),
        scripts: [
            "",
            ...(bound.modules ?? []).map((module) => module.record.path),
        ],
        globalCount: templateCaches.next,
        functions: functions.map((fn) =>
            cachedOptimization(
                options.cache,
                identity,
                fn,
                captures.get(fn.id) ?? new Set(),
                () => optimizeFunction(fn, captures),
            ),
        ),
        globalProperties: bound.globals
            .filter((b) => !b.lexical && !b.module)
            .map(({ name, index }) => ({ name, index })),
    };
    return cachedOptimization(options.cache, identity, module, captures, () => {
        const annotated = annotateDirectCalls(module);
        const inlined = options.inline
            ? inlineDirectCalls(annotated, { captures })
            : annotated;
        return options.arrayPipelines === false
            ? inlined
            : fuseArrayPipelines(inlined);
    });
}

/** Expression dispatch; the final class of the lowering chain. */
class Lowerer extends EntryLowerer {
    protected expression(
        e: A.Expression,
        inferredName?: string | number,
    ): number {
        switch (e.kind) {
            case "NewTarget":
                return this.lowerNewTarget(e);
            case "Super":
                throw internalError("lower", "Bare super", e.span);
            case "This":
                return this.lowerThis(e);
            case "ImportMeta":
                return this.lowerImportMeta(e);
            case "ImportCall":
                return this.lowerImportCall(e);
            case "Literal":
                return this.constant(e.value);
            case "RegExpLiteral":
                return this.lowerRegExpLiteral(e);
            case "Yield":
                return this.lowerYield(e);
            case "Await":
                return this.lowerAwait(e);
            case "TaggedTemplate":
                return this.lowerTaggedTemplate(e);
            case "Template":
                return this.lowerTemplate(e);
            case "Identifier":
                return this.read(e);
            case "ClassExpression":
                return this.classValue(e, inferredName);
            case "PrivateName":
                throw internalError("lower", "Unexpected private name", e.span);
            case "ClassFieldDefinition":
                return this.classFieldDefinition(e);
            case "FunctionExpression":
                return this.closure(
                    this.bound.functionNodes.get(e)!,
                    inferredName,
                );
            case "Member":
                return this.getReference(this.reference(e));
            case "OptionalChain":
                return this.optionalChain(e, "value");
            case "ObjectLiteral":
            case "ArrayLiteral":
                return this.lowerObjectOrArrayLiteral(e);
            case "Unary":
                return this.lowerUnary(e);
            case "Update":
                return this.lowerUpdate(e);
            case "Assignment":
                return this.lowerAssignment(e);
            case "New":
                return this.lowerNew(e);
            case "Call":
                return this.lowerCall(e);
            case "Binary":
                return this.lowerBinary(e);
            case "Conditional":
                return this.lowerConditional(e);
        }
    }
}
