import { lowerDynamicFunctions } from "./dynamic-functions.js";
import { lowerLiteralEval } from "./eval-aot.js";
import { boundNames } from "./declarations.js";
import { analyzeCreateRequire, createRequireMatcher } from "./commonjs.js";
import { CompileError } from "../diagnostics.js";
import { networkGlobalProviders } from "../global-builtins.js";
import type * as A from "./ast.js";
import { lex } from "./lexer.js";
import {
    collectSourceUsage,
    objectKeyMethods,
    receiverKeyMethods,
    reflectKeyMethods,
    requireRuntimePrelude,
    type LinkReasons,
    type SourceUsage,
} from "./link-usage.js";
import { parse } from "./parser.js";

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

function walk(
    node: unknown,
    visit: (node: A.Node, parent?: A.Node) => void,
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
        // Reverse the work stack to preserve the recursive walk's source order.
        const entries = Object.entries(record);
        for (let index = entries.length - 1; index >= 0; index--) {
            const [key, child] = entries[index]!;
            if (key !== "span" && key !== "source")
                pending.push([child, current]);
        }
    }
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

// Follow the builtin getter, reflection objects, mutators and their helpers.
// AST nodes and namespace tables keep their identity across graph passes.
const processModules = new Set(["process", "node:process", "nona:process"]);
const builtinGetter = "process.getBuiltinModule";
const processDefault = "node:process.default";
const reflectApply = "Reflect.apply";
type Intrinsic =
    string | IntrinsicExports | ImportPromise | Aggregate | A.FunctionNode;
type ReadIntrinsics = (input: A.Expression) => ReadonlySet<Intrinsic>;
// A non-arrow function owns its implicit this binding.
type Parameter = A.BindingPattern | A.FunctionNode;
type IntrinsicSource = Pick<
    ModuleRecord,
    "ast" | "requests" | "dynamicRequests"
>;
interface ImportPromise {
    namespace: IntrinsicExports;
}
interface IntrinsicExports {
    bindings: Map<string, Set<Intrinsic>>;
    readers: Set<IntrinsicSource>;
}
type AggregateSource = A.BindingPattern | A.ObjectLiteral | A.ArrayLiteral;
interface Aggregate {
    // Unknown computed properties may contribute to any named read.
    slots: Map<string | undefined, Set<Intrinsic>>;
    opaqueFrom: number;
    readers: Set<IntrinsicSource>;
}
interface IntrinsicLinks {
    record: IntrinsicSource;
    aggregates: Map<AggregateSource, Aggregate>;
    revisit(reader: IntrinsicSource): void;
    source(specifier: string): IntrinsicExports | undefined;
    importPromises(specifier: string | undefined): ImportPromise[];
    publish(name: string, values: Iterable<Intrinsic>): void;
    registerParameter(parameter: Parameter): Set<Intrinsic> | undefined;
    pass(parameter: Parameter, value: Intrinsic): void;
}

function addIntrinsic<K>(
    table: Map<K, Set<Intrinsic>>,
    key: K,
    value: Intrinsic,
): boolean {
    let values = table.get(key);
    if (!values) table.set(key, (values = new Set()));
    if (values.has(value)) return false;
    values.add(value);
    return true;
}

// Inspect namespace escapes after the graph settles. A Set visits nested
// export * as namespaces once even if they refer back to the importer.
function namespaceIntrinsics(tables: Set<IntrinsicExports>) {
    const names = new Set<string>();
    for (const table of tables)
        for (const values of table.bindings.values())
            for (const value of values) {
                if (typeof value === "string") names.add(value);
                else if ("bindings" in value) tables.add(value);
            }
    return names;
}

const objectWrites = ["assign", "defineProperty", "defineProperties"];
const reflectWrites = ["defineProperty", "set"];
const mutators = new Set([
    ...objectWrites.map((key) => "Object." + key),
    ...reflectWrites.map((key) => "Reflect." + key),
]);
// An opaque argument list can pass any of the shared reflection objects or
// their mutators. The helper's writes still determine which checks it affects.
const unknownArguments = new Set<Intrinsic>([
    "Object",
    "Reflect",
    "Object.prototype",
    ...receiverKeyMethods,
    ...mutators,
    reflectApply,
]);

// Keep array holes as positional arguments. After an opaque spread, any
// remaining parameter can receive a shared intrinsic, even past the last
// syntactic argument.
interface ArgumentList {
    args: (A.Expression | null)[];
    opaque: boolean;
}
interface Invocation extends ArgumentList {
    callee: A.Expression;
    receiver: A.Expression | null | undefined;
}
function normalizeArguments(
    list: (A.Argument | null)[] | undefined,
): ArgumentList {
    if (!list) return { args: [], opaque: true };
    if (list.every((item) => item?.kind !== "SpreadElement"))
        return { args: list, opaque: false };
    const args: (A.Expression | null)[] = [];
    const pending = list.slice().reverse();
    while (pending.length) {
        const item = pending.pop() ?? null;
        if (item?.kind !== "SpreadElement") args.push(item);
        else if (item.argument.kind === "ArrayLiteral") {
            const { elements } = item.argument;
            for (let i = elements.length - 1; i >= 0; i--)
                pending.push(elements[i]!);
        } else return { args, opaque: true };
    }
    return { args, opaque: false };
}

// null denotes a hole or missing argument, undefined an unknown value.
function argumentAt(site: Invocation, index: number) {
    if (site.opaque && index >= site.args.length) return undefined;
    return site.args[index] ?? null;
}

function appliedInvocation(site: Invocation, fn: A.Expression, index: 1 | 2) {
    const list = argumentAt(site, index);
    // Function.prototype.apply accepts a missing or null argument list.
    const empty =
        list === null || (list?.kind === "Literal" && list.value === null);
    if (empty && index === 2) return;
    return {
        callee: fn,
        receiver: argumentAt(site, index - 1),
        ...normalizeArguments(
            empty
                ? []
                : list?.kind === "ArrayLiteral"
                  ? list.elements
                  : undefined,
        ),
    };
}

function invalidateUnknownMutation(replaced: Set<string>) {
    replaced.add("Object");
    replaced.add("Reflect");
    replaced.add("globalThis");
    replaced.add("Boolean");
}

function invalidateIntrinsic(
    replaced: Set<string>,
    owner: string,
    key?: string,
) {
    if (
        owner === "Object" ||
        owner === "Reflect" ||
        owner === "Object.prototype"
    )
        replaced.add(key === undefined ? owner : owner + "." + key);
    // Replacing .call leaves direct invocations intact.
    if ((key === "call" || key === undefined) && receiverKeyMethods.has(owner))
        replaced.add(owner + ".call");
}

function readIntrinsic(
    values: Set<Intrinsic>,
    owner: Intrinsic,
    key: string | undefined,
    links?: IntrinsicLinks,
) {
    if (typeof owner !== "string") {
        if ("slots" in owner) {
            if (links) owner.readers.add(links.record);
            // An unknown key can read any slot, including an opaque tail.
            const slots =
                key === undefined
                    ? owner.slots.values()
                    : [owner.slots.get(key), owner.slots.get(undefined)];
            for (const items of slots)
                for (const item of items ?? []) values.add(item);
            if (
                owner.opaqueFrom < Infinity &&
                (key === undefined ||
                    (/^(0|[1-9]\d*)$/.test(key) &&
                        Number(key) >= owner.opaqueFrom))
            )
                for (const item of unknownArguments) values.add(item);
            return;
        }
        if (!("bindings" in owner)) return;
        // A re-exported namespace may be read beyond its direct importers.
        if (links) owner.readers.add(links.record);
        const bindings =
            key === undefined
                ? owner.bindings.values()
                : [owner.bindings.get(key)];
        for (const items of bindings)
            for (const item of items ?? []) values.add(item);
    } else if (owner === "Object.prototype") {
        for (const method of receiverKeyMethods)
            if (key === undefined || key === method) values.add(method);
    } else if (owner === "Object" || owner === "Reflect") {
        if (owner === "Object" && key === "prototype")
            values.add("Object.prototype");
        if (owner === "Reflect" && (key === "apply" || key === undefined))
            values.add(reflectApply);
        const methods = owner === "Object" ? objectWrites : reflectWrites;
        for (const method of methods)
            if (key === undefined || key === method)
                values.add(owner + "." + method);
    }
}

function collectBuiltinUsage(
    ast: Pick<A.Program, "body" | "module" | "source">,
    replaced: Set<string>,
    links?: IntrinsicLinks,
) {
    const literals = new Set<string>(),
        requestedGlobals = new Set<string>(),
        intrinsics = new Set<string>();
    let computed = false,
        dynamicGlobalKey = false,
        lookup = false;
    // Discovery precedes binding. Resolve global references, aliases and
    // constant keys through the same lexical scopes.
    const parents = new Map<A.Node, A.Node | undefined>();
    walk(ast.body, (node, parent) => parents.set(node, parent));
    const bindingIds = new Set<A.Identifier>();
    // Defaults are expressions. Pair each one with its binding pattern even
    // though the AST stores function parameters and defaults separately.
    const defaultTargets = new Map<A.Node, A.BindingPattern>();
    const parameterCopies = new Map<A.Identifier, A.Identifier>();
    const functions: A.FunctionNode[] = [];
    let wrapperBindings: Map<string, A.Identifier> | undefined;
    const constantInitializers = new Map<A.Identifier, A.Expression>();
    const scopeBindings = new Map<
        A.Node | undefined,
        Map<string, A.Identifier>
    >();
    const enclosingScope = (node: A.Node, vars = false) => {
        for (let outer = parents.get(node); outer; outer = parents.get(outer)) {
            if (
                vars &&
                (outer.kind === "Function" ||
                    outer.kind === "FunctionExpression")
            )
                return (outer as A.FunctionNode).body;
            if (
                !vars &&
                ["Block", "For", "ForIn", "ForOf", "Switch"].includes(
                    outer.kind,
                )
            )
                return outer;
        }
        return undefined;
    };
    const remember = (
        pattern: A.BindingPattern | null | undefined,
        scope: A.Node | undefined,
        variable = false,
    ) => {
        if (!pattern) return;
        let bindings = scopeBindings.get(scope);
        if (!bindings) scopeBindings.set(scope, (bindings = new Map()));
        for (const id of boundNames(pattern)) {
            bindingIds.add(id);
            // Script var shares the global property. Its initializer may
            // read the provider first, or never run. Module vars shadow it.
            if (variable && !scope && !ast.module) {
                replaced.add(id.name);
                continue;
            }
            bindings.set(id.name, id);
            if (variable && scope) {
                // Body vars start with the corresponding parameter value.
                // Their own initializers cannot affect earlier defaults.
                const fn = parents.get(scope) as A.FunctionNode;
                const parameter = scopeBindings.get(fn)?.get(id.name);
                if (parameter && parameter !== fn.id)
                    parameterCopies.set(parameter, id);
            }
        }
    };
    walk(ast.body, (node) => {
        if (node.kind === "Var") {
            // Body vars are outside the parameter-default environment.
            const declaration = node as A.Var,
                vars = declaration.declarationKind === "var",
                scope = enclosingScope(node, vars);
            for (const d of declaration.declarations) {
                remember(d.id, scope, vars);
                if (
                    declaration.declarationKind === "const" &&
                    d.id.kind === "Identifier" &&
                    d.init
                )
                    constantInitializers.set(d.id, d.init);
            }
        } else if (
            node.kind === "Function" ||
            node.kind === "FunctionExpression"
        ) {
            const fn = node as A.FunctionNode,
                scope =
                    node.kind === "FunctionExpression"
                        ? node
                        : enclosingScope(node);
            functions.push(fn);
            remember(fn.id, scope);
            // A script function declaration also replaces the global property.
            if (fn.id && !scope && !ast.module) replaced.add(fn.id.name);
            fn.parameters.forEach((parameter, index) => {
                remember(parameter, node);
                const init = fn.defaults?.[index];
                if (init) defaultTargets.set(init, parameter);
            });
            remember(fn.rest, node);
            if (fn.kind === "FunctionExpression" && fn.commonJsWrapper)
                wrapperBindings = scopeBindings.get(fn);
        } else if (node.kind === "ObjectPattern") {
            for (const { value } of (node as A.ObjectPattern).properties)
                if (value.init) defaultTargets.set(value.init, value.id);
        } else if (node.kind === "ArrayPattern") {
            for (const element of (node as A.ArrayPattern).elements)
                if (element?.init) defaultTargets.set(element.init, element.id);
        } else if (node.kind === "Try") {
            const clause = node as A.Try;
            // The parameter pattern and the handler share the catch binding.
            // The handler's own block declarations are invisible to defaults.
            remember(clause.parameter, clause);
        } else if (node.kind === "ClassExpression" || node.kind === "Class") {
            remember(
                (node as A.ClassExpression).id,
                node.kind === "ClassExpression" ? node : enclosingScope(node),
            );
        } else if (node.kind === "Import")
            for (const s of (node as A.ImportDeclaration).specifiers)
                remember(s.local, undefined);
    });
    const bindingOf = (id: A.Identifier): A.Identifier | undefined => {
        for (
            let child: A.Node = id, outer = parents.get(child);
            ;
            child = outer!, outer = parents.get(outer!)
        ) {
            // The discriminant evaluates before the case lexical
            // environment is created; case tests evaluate inside it.
            if (
                outer?.kind === "Switch" &&
                (outer as A.Switch).discriminant === child
            )
                continue;
            if (
                outer?.kind === "Try" &&
                (outer as A.Try).parameter !== child &&
                (outer as A.Try).handler !== child
            )
                continue;
            const binding = scopeBindings.get(outer)?.get(id.name);
            if (binding || !outer) return binding;
            // Like the binder, keep the dynamic function's own bindings but
            // resolve its free names globally, even when created in a module.
            if (
                outer.kind === "FunctionExpression" &&
                (outer as A.FunctionExpression).dynamic
            )
                return undefined;
        }
    };
    const isReference = (node: A.Identifier) => {
        if (bindingIds.has(node)) return false;
        const parent = parents.get(node);
        if (
            parent?.kind === "ObjectLiteral" &&
            (parent as A.ObjectLiteral).properties.some(
                (p) =>
                    "key" in p &&
                    p.key === node &&
                    !p.computed &&
                    p.value !== node,
            )
        )
            return false;
        return (
            !parent ||
            !["Import", "Labeled", "Break", "Continue"].includes(parent.kind)
        );
    };
    // A function may use a key declared later in an enclosing scope. Resolve
    // immutable aliases by binding on demand, caching cycles as unknown.
    const constantStrings = new Map<A.Identifier, string | undefined>();
    const text = (expression: A.Expression): string | undefined => {
        if (expression.kind === "Identifier") {
            const binding = bindingOf(expression);
            if (!binding) return undefined;
            const init = constantInitializers.get(binding);
            if (init && !constantStrings.has(binding)) {
                constantStrings.set(binding, undefined);
                constantStrings.set(binding, text(init));
            }
            return constantStrings.get(binding);
        }
        if (
            expression.kind === "Literal" &&
            typeof expression.value === "string"
        )
            return expression.value;
        if (expression.kind === "Template") {
            let result = expression.quasis[0]!;
            for (const [i, substitution] of expression.expressions.entries()) {
                const value = text(substitution);
                if (value === undefined) return undefined;
                result += value + expression.quasis[i + 1]!;
            }
            return result;
        }
        if (expression.kind === "Binary" && expression.operator === "+") {
            const left = text(expression.left),
                right = text(expression.right);
            if (left !== undefined && right !== undefined) return left + right;
        }
        return undefined;
    };
    // An unbound name denotes a global property. Local aliases, including
    // imports, are identified by their declaration within that name.
    const aliases = (globalName?: string) => {
        const byName = new Map<string, Set<A.Identifier | undefined>>();
        if (globalName) byName.set(globalName, new Set([undefined]));
        return {
            has(id: A.Identifier) {
                return byName.get(id.name)?.has(bindingOf(id)) ?? false;
            },
            // Script vars share the unbound entry with property reads, even
            // when a local of the same name shadows the identifier.
            hasGlobal(key: string | undefined) {
                return (
                    key !== undefined &&
                    byName.get(key)?.has(undefined) === true
                );
            },
            add(id: A.Identifier) {
                let bindings = byName.get(id.name);
                if (!bindings) byName.set(id.name, (bindings = new Set()));
                const binding = bindingOf(id);
                if (bindings.has(binding)) return false;
                bindings.add(binding);
                const copy = binding && parameterCopies.get(binding);
                if (copy) bindings.add(copy);
                return true;
            },
        };
    };
    const globalAliases = aliases("globalThis"),
        globalDescriptorAliases = aliases(),
        processAliases = aliases("process"),
        processNamespaces = aliases(),
        requireAliases = aliases();
    const intrinsicAliases = new Map<
        A.Identifier | A.FunctionNode | string,
        Set<Intrinsic>
    >();
    const commonJsGlobal = wrapperBindings?.get("global"),
        commonJsRequire = wrapperBindings?.get("require"),
        commonJsModule = wrapperBindings?.get("module"),
        makesRequire =
            ast.module && ast.source?.includes("createRequire")
                ? createRequireMatcher(ast)
                : undefined;
    // A factory contains its table imports. An ES module using createRequire
    // registers them in a separate record, so consult its literal requests.
    const processInTable = wrapperBindings
        ? ast.body.some(
              (s) =>
                  s.kind === "Import" &&
                  s.requireTable &&
                  processModules.has(s.source),
          )
        : makesRequire &&
          analyzeCreateRequire(ast, makesRequire).requires.some((name) =>
              processModules.has(name),
          );
    if (commonJsGlobal) globalAliases.add(commonJsGlobal);
    if (commonJsRequire) requireAliases.add(commonJsRequire);
    const requireFunction = (value: A.Expression) =>
        processInTable &&
        ((value.kind === "Identifier" && requireAliases.has(value)) ||
            (commonJsModule &&
                value.kind === "Member" &&
                value.object.kind === "Identifier" &&
                bindingOf(value.object) === commonJsModule &&
                text(value.property) === "require") ||
            makesRequire?.(value));
    // The generated thunk only supplies the loader with a namespace.
    // Track the default export where user code calls require instead.
    for (const statement of ast.body)
        if (
            statement.kind === "Import" &&
            !statement.requireTable &&
            processModules.has(statement.source)
        )
            for (const specifier of statement.specifiers) {
                if (
                    specifier.kind === "named" &&
                    specifier.imported === "getBuiltinModule"
                )
                    addIntrinsic(
                        intrinsicAliases,
                        specifier.local,
                        builtinGetter,
                    );
                else if (
                    specifier.kind === "default" ||
                    specifier.kind === "namespace" ||
                    specifier.imported === "default"
                ) {
                    processAliases.add(specifier.local);
                    if (specifier.kind === "namespace")
                        processNamespaces.add(specifier.local);
                }
            }
    // Enumerate the operands that can supply a truthy object or function.
    // A conditional test and the left operand of && only act as guards.
    const nextValue = (pending: A.Expression[]) => {
        let value = pending.pop()!;
        while (value.kind === "Conditional" || value.kind === "Binary") {
            if (value.kind === "Conditional") {
                pending.push(value.alternate);
                value = value.consequent;
            } else if (value.operator === "??" || value.operator === "||") {
                pending.push(value.right);
                value = value.left;
            } else if (value.operator === "&&") value = value.right;
            else break;
        }
        return value;
    };
    // Resolve guards only at the consuming member. The operands themselves
    // are visited separately for aliases, scalar uses and escapes.
    const someReceiver = (
        expression: A.Expression,
        matches: (value: A.Expression) => boolean,
    ) => {
        if (expression.kind !== "Conditional" && expression.kind !== "Binary")
            return matches(expression);
        const pending: A.Expression[] = [expression];
        while (pending.length) if (matches(nextValue(pending))) return true;
        return false;
    };
    // Keep the conservative method-name fallback for opaque receivers.
    // A parameter can receive process through a tracked default or an
    // argument escape, both handled separately.
    const mayHaveBuiltinGetter = (object: A.Expression) => {
        const pending = [object],
            seen = new Set<A.Identifier>();
        while (pending.length) {
            const value = nextValue(pending);
            if (value.kind !== "Identifier") {
                if (
                    ![
                        "ObjectLiteral",
                        "FunctionExpression",
                        "ClassExpression",
                        "Literal",
                    ].includes(value.kind)
                )
                    return true;
                continue;
            }
            if (processAliases.has(value)) return true;
            const binding = bindingOf(value);
            if (!binding) return true;
            // Both branches can reach the same local initializer.
            if (seen.has(binding)) continue;
            const owner = parents.get(binding);
            if (
                owner?.kind === "Function" ||
                owner?.kind === "FunctionExpression"
            )
                continue;
            const init = constantInitializers.get(binding);
            if (!init) return true;
            seen.add(binding);
            pending.push(init);
        }
        return false;
    };
    // Simple and logical assignments can both store and return the alias.
    // Arithmetic compound assignments coerce their operands instead.
    const aliasIdentifier = (expression: A.Expression) => {
        if (expression.kind === "Identifier") return expression;
        if (
            expression.kind === "Assignment" &&
            expression.left.kind === "Identifier" &&
            ["=", "??=", "||=", "&&="].includes(expression.operator)
        )
            return expression.left;
    };
    // Only direct references can establish an intrinsic call. An alias
    // tracked for possible writes may also hold a user-defined object.
    const globalName = (owner: A.Expression) => {
        const base = owner.kind === "Member" ? owner.object : owner;
        if (base.kind !== "Identifier" || !isReference(base) || bindingOf(base))
            return undefined;
        if (owner.kind === "Member")
            return base.name === "globalThis"
                ? text(owner.property)
                : undefined;
        return base.name;
    };
    // Decode ordinary and optional calls alike. Index the first argument
    // for escape analysis and the result for tracking reflected aliases.
    type Reflection = {
        call: A.Call;
        owner: A.Expression;
        method: string;
        object: A.Expression;
        key: string | undefined;
    };
    const reflectionsByTarget = new Map<A.Node, Reflection>();
    const reflectedReads = new Map<A.Call, Reflection>();
    const objectMutators = new Map<A.Call, Reflection>();
    const calls = new Map<A.Call, Invocation[]>();
    const booleanChecks = new Map<A.Node, A.Expression>();
    const recordCall = (call: A.Call) => {
        recordGlobalResult(call);
        if (!call.arguments.length && call.callee.kind !== "Member") return;
        // Keep the direct call (the method itself may be a user helper).
        // Reflect.apply forwarding depends on the resolved callee below.
        const { callee } = call;
        const direct: Invocation = {
            callee,
            receiver: callee.kind === "Member" ? callee.object : null,
            ...normalizeArguments(call.arguments),
        };
        const sites = [direct];
        calls.set(call, sites);
        if (callee.kind === "Member") {
            const method = text(callee.property);
            const { args, opaque } = direct;
            if (method === "call")
                sites.push({
                    callee: callee.object,
                    receiver: argumentAt(direct, 0),
                    args: args.slice(1),
                    opaque,
                });
            else if (method === "apply") {
                const applied = appliedInvocation(direct, callee.object, 1);
                if (applied) sites.push(applied);
            }
        }
        // Trust only direct arguments for reflection and scalar checks.
        const [object, argument] = call.arguments;
        if (!object || object.kind === "SpreadElement") return;
        const check =
            callee.kind === "OptionalChain" ? stepsOf(callee).at(-1)! : callee;
        if (globalName(check) === "Boolean") booleanChecks.set(object, check);
        if (callee.kind !== "Member") return;
        const method = text(callee.property);
        if (!method) return;
        if (
            method !== "call" &&
            method !== "assign" &&
            method !== "defineProperties" &&
            !objectKeyMethods.has(method) &&
            !reflectKeyMethods.has(method)
        )
            return;
        const key =
            argument && argument.kind !== "SpreadElement"
                ? text(argument)
                : undefined;
        const access = { call, owner: callee.object, method, object, key };
        reflectionsByTarget.set(object, access);
        if (method === "get" || method === "getOwnPropertyDescriptor")
            reflectedReads.set(call, access);
        // These Object methods return their target. Check the owner at the
        // point of use: Reflect.defineProperty returns a boolean instead.
        if (objectWrites.includes(method)) objectMutators.set(call, access);
    };
    const intrinsicKey = (property: A.Expression) =>
        property.kind === "Literal" && typeof property.value === "number"
            ? String(property.value)
            : text(property);
    const propertyRead = (expression: A.Expression) => {
        if (expression.kind === "Member")
            return {
                object: expression.object,
                key: intrinsicKey(expression.property),
            };
        if (expression.kind === "Call") {
            const read = reflectedReads.get(expression);
            if (read?.method === "get") return read;
        }
    };
    const globalProperty = (
        expression: A.Expression,
        names: ReturnType<typeof aliases>,
    ): boolean => {
        const read = propertyRead(expression);
        return (
            !!read && names.hasGlobal(read.key) && globalReceiver(read.object)
        );
    };
    const globalDescriptor = (expression: A.Expression): boolean => {
        if (expression.kind === "OptionalChain")
            expression = stepsOf(expression).at(-1)!;
        const id = aliasIdentifier(expression);
        if (id) return globalDescriptorAliases.has(id);
        if (globalProperty(expression, globalDescriptorAliases)) return true;
        if (expression.kind !== "Call") return false;
        const read = reflectedReads.get(expression);
        return (
            read?.method === "getOwnPropertyDescriptor" &&
            globalAliases.hasGlobal(read.key) &&
            globalReceiver(read.object)
        );
    };
    // Optional chaining only short-circuits on a nullish value. For discovery
    // follow the path that runs, with the same receivers as ordinary accesses.
    const chainSteps = new Map<A.OptionalChain, (A.Member | A.Call)[]>();
    const stepsOf = (chain: A.OptionalChain) => {
        let steps = chainSteps.get(chain);
        if (!steps) {
            steps = [];
            let receiver = chain.base;
            for (const link of chain.links) {
                receiver =
                    link.kind === "property"
                        ? {
                              kind: "Member",
                              object: receiver,
                              property: link.property,
                              span: link.span,
                          }
                        : {
                              kind: "Call",
                              callee: receiver,
                              arguments: link.arguments,
                              span: link.span,
                          };
                steps.push(receiver);
            }
            chainSteps.set(chain, steps);
        }
        return steps;
    };
    // Function("return this")() lowers to a call of a hidden factory,
    // followed by a plain call of the dynamic function it returns. Follow
    // this return at the call site so a named read need not expose all globals.
    const globalResults = new Set<A.Call>();
    const localValues = new Set<A.Node>();
    const dynamicReceiver = (fn: A.FunctionExpression) =>
        fn.dynamic && !fn.commonJsWrapper && (fn.globalCode || !fn.body.strict);
    const recordGlobalResult = (call: A.Call) => {
        const make = call.callee;
        if (make.kind !== "Call" || make.callee.kind !== "Identifier") return;
        const id = bindingOf(make.callee);
        const factory = id && parents.get(id);
        if (factory?.kind !== "Function") return;
        const first = (factory as A.FunctionDeclaration).body.body[0];
        const fn = first?.kind === "Return" && first.argument;
        if (
            !fn ||
            fn.kind !== "FunctionExpression" ||
            !dynamicReceiver(fn) ||
            fn.async ||
            fn.generator
        )
            return;
        for (const statement of fn.body.body)
            if (
                statement.kind === "Return" &&
                statement.argument?.kind === "This"
            ) {
                localValues.add(statement.argument);
                globalResults.add(call);
            }
    };
    for (const node of parents.keys()) {
        if (node.kind === "Call") recordCall(node as A.Call);
        else if (node.kind === "OptionalChain")
            for (const step of stepsOf(node as A.OptionalChain))
                if (step.kind === "Call") recordCall(step);
    }
    const ownsThis = (fn: A.FunctionNode) =>
        fn.kind === "Function" || !fn.arrow;
    const thisOwner = (expression: A.This) => {
        for (
            let outer = parents.get(expression);
            outer;
            outer = parents.get(outer)
        )
            if (
                (outer.kind === "Function" ||
                    outer.kind === "FunctionExpression") &&
                ownsThis(outer as A.FunctionNode)
            )
                return outer as A.FunctionNode;
    };
    const globalReceiver = (expression: A.Expression): boolean =>
        someReceiver(expression, globalObject);
    const globalObject = (expression: A.Expression): boolean => {
        while (
            expression.kind === "Member" ||
            expression.kind === "OptionalChain"
        ) {
            if (expression.kind === "Member") {
                const key = text(expression.property);
                if (key === "value" && globalDescriptor(expression.object))
                    return true;
                if (!globalAliases.hasGlobal(key)) return false;
                expression = expression.object;
                if (
                    expression.kind === "Binary" ||
                    expression.kind === "Conditional"
                )
                    return globalReceiver(expression);
            } else expression = stepsOf(expression).at(-1)!;
        }
        if (expression.kind === "Call") {
            if (globalResults.has(expression)) return true;
            const mutation = objectMutators.get(expression);
            return mutation && globalName(mutation.owner) === "Object"
                ? globalReceiver(mutation.object)
                : globalProperty(expression, globalAliases);
        }
        const id = aliasIdentifier(expression);
        if (id) return globalAliases.has(id);
        if (expression.kind !== "This") return false;
        // Arrows inherit this. Function() has its own strictness even in
        // modules, while the CommonJS wrapper receives exports as this.
        const owner = thisOwner(expression);
        return owner
            ? owner.kind === "FunctionExpression" && !!dynamicReceiver(owner)
            : !ast.module;
    };
    const processNamespace = (expression: A.Expression) => {
        const id = aliasIdentifier(expression);
        return !!id && processNamespaces.has(id);
    };
    const processObject = (expression: A.Expression): boolean => {
        if (expression.kind === "OptionalChain")
            expression = stepsOf(expression).at(-1)!;
        const id = aliasIdentifier(expression);
        if (id)
            return (
                processAliases.has(id) ||
                (!!links && intrinsicValues(id).has(processDefault))
            );
        if (globalProperty(expression, processAliases)) return true;
        if (expression.kind === "Member")
            return (
                (text(expression.property) === "default" &&
                    processNamespace(expression.object)) ||
                (!!links && intrinsicValues(expression).has(processDefault))
            );
        if (expression.kind === "Call") {
            const first = expression.arguments[0],
                name =
                    first && first.kind !== "SpreadElement"
                        ? text(first)
                        : undefined,
                callee = expression.callee;
            if (first && requireFunction(callee))
                return name === undefined || processModules.has(name);
            if (name && processModules.has(name))
                return getterObject(callee, mayHaveBuiltinGetter);
        }
        return false;
    };
    const processReceiver = (expression: A.Expression): boolean =>
        someReceiver(expression, processObject);
    const getterObject = (
        expression: A.Expression,
        matchesReceiver = processReceiver,
    ): boolean => {
        if (expression.kind === "OptionalChain")
            expression = stepsOf(expression).at(-1)!;
        return (
            (expression.kind === "Member" &&
                text(expression.property) === "getBuiltinModule" &&
                matchesReceiver(expression.object)) ||
            ((expression.kind === "Identifier" ||
                (!!links && expression.kind === "Member")) &&
                intrinsicValues(expression).has(builtinGetter))
        );
    };
    // An immutable descriptor inspected only for identity or member types
    // cannot expose the process object or invoke its getter.
    const observedDescriptors = new Set<A.Call>();
    const observeDescriptor = (node: A.Node) => {
        if (node.kind !== "Var" || (node as A.Var).declarationKind !== "const")
            return;
        for (const declaration of (node as A.Var).declarations) {
            if (
                declaration.id.kind !== "Identifier" ||
                declaration.init?.kind !== "Call"
            )
                continue;
            const call = declaration.init,
                callee = call.callee,
                read = reflectedReads.get(call);
            if (
                callee.kind !== "Member" ||
                globalName(callee.object) !== "Object" ||
                read?.method !== "getOwnPropertyDescriptor" ||
                !processAliases.hasGlobal(read.key) ||
                !globalObject(read.object)
            )
                continue;
            let safe = true;
            for (const [use, parent] of parents) {
                if (
                    use.kind !== "Identifier" ||
                    use === declaration.id ||
                    bindingOf(use as A.Identifier) !== declaration.id
                )
                    continue;
                if (
                    parent?.kind === "Unary" &&
                    (parent as A.Unary).operator === "typeof"
                )
                    continue;
                if (parent?.kind === "Binary") {
                    const binary = parent as A.Binary,
                        other =
                            binary.left === use ? binary.right : binary.left;
                    if (
                        ["===", "!==", "==", "!="].includes(binary.operator) &&
                        other.kind === "Identifier" &&
                        other.name === "undefined"
                    )
                        continue;
                }
                if (
                    parent?.kind === "Member" ||
                    parent?.kind === "OptionalChain"
                ) {
                    const member =
                            parent.kind === "OptionalChain"
                                ? stepsOf(parent as A.OptionalChain).at(-1)!
                                : (parent as A.Member),
                        owner = parents.get(parent);
                    if (
                        member.kind === "Member" &&
                        member.object === use &&
                        owner?.kind === "Unary" &&
                        (owner as A.Unary).operator === "typeof"
                    )
                        continue;
                }
                safe = false;
                break;
            }
            if (safe) observedDescriptors.add(call);
        }
    };
    const ioNames = new Set([
        "stdin",
        "stdout",
        "stderr",
        "openStdin",
        "emitWarning",
    ]);
    // Web Crypto uses the public node:crypto record. Network globals use
    // private providers outside the process.getBuiltinModule inventory.
    const selectGlobal = (key: string | undefined) => {
        if (key === "crypto") literals.add("node:crypto");
        const path = key && networkGlobalProviders.get(key);
        if (path) requestedGlobals.add(path);
    };
    // A known key is handled even when it names no provider. Only a dynamic
    // key needs the full inventory.
    const selectReflectedKey = (argument: A.Argument | undefined) => {
        if (!argument) return;
        const key =
            argument.kind === "SpreadElement" ? undefined : text(argument);
        if (key === undefined && argument.kind !== "Literal") computed = true;
        else selectGlobal(key);
    };
    // A global receiver can have an own override or inherit a replacement
    // from Object.prototype. Either can inspect arbitrary properties of this.
    const useGlobalMethod = (key: string) => {
        intrinsics.add("globalThis");
        intrinsics.add("__proto__");
        intrinsics.add(key);
        intrinsics.add("Object.prototype");
        intrinsics.add("Object.prototype." + key);
    };
    const selectProperty = (
        object: A.Expression,
        key: string | undefined,
        args?: A.Argument[],
    ) => {
        if (globalReceiver(object)) {
            selectGlobal(key);
            if (args && key && receiverKeyMethods.has(key)) {
                useGlobalMethod(key);
                selectReflectedKey(args[0]);
            }
        }
        if (key !== undefined && ioNames.has(key) && processReceiver(object))
            requireRuntimePrelude("stream");
    };
    // Return the expression that can pass this object on to its consumer.
    // A guard or scalar use cannot pass the object on.
    const escapingValue = (node: A.Node, isGlobal = false) => {
        let value = node,
            parent = parents.get(node);
        while (parent?.kind === "Binary" || parent?.kind === "Conditional") {
            if (parent.kind === "Conditional") {
                if ((parent as A.Conditional).test === value) return;
            } else {
                const { operator, left, right } = parent as A.Binary;
                // A tracked object is truthy, so && cannot return it from the left.
                if (operator === "&&" && left === value) return;
                // A custom Symbol.hasInstance receives the left operand.
                if (operator === "instanceof" && left === value) return value;
                // 'in' only returns a boolean. Each possible global receiver
                // still needs the provider named by the left operand.
                if (operator === "in" && right === value && isGlobal) {
                    const key = text(left);
                    if (key === undefined && left.kind !== "Literal")
                        dynamicGlobalKey = true;
                    else selectGlobal(key);
                }
                if (operator === ",") return value;
                if (!["&&", "||", "??"].includes(operator)) return;
            }
            value = parent;
            parent = parents.get(value);
        }
        if (
            parent?.kind === "ExpressionStatement" ||
            parent?.kind === "Unary" ||
            (parent && "test" in parent && parent.test === value)
        )
            return;
        // The original Boolean only observes truthiness. A replacement in
        // any reachable source can instead inspect the object or call a getter.
        const check = booleanChecks.get(value);
        if (check) {
            intrinsics.add("Boolean");
            if (check.kind === "Member") intrinsics.add("globalThis");
            return;
        }
        return value;
    };
    // The process namespace's default export is the process object itself.
    const exposesBuiltinGetter = (key: string | undefined) =>
        key === undefined || key === "getBuiltinModule" || key === "default";
    // Reflection aliases can invalidate checks, but only direct calls to
    // intact intrinsics are trusted. Getter aliases carry literal requests.
    for (const name of ["Object", "Reflect", ...receiverKeyMethods])
        addIntrinsic(intrinsicAliases, name, name);
    if (links)
        for (const statement of ast.body) {
            if (
                statement.kind !== "Import" ||
                (statement.requireTable && processModules.has(statement.source))
            )
                continue;
            const source = links.source(statement.source);
            if (!source) continue;
            for (const specifier of statement.specifiers) {
                const { local, imported, kind } = specifier;
                if (kind === "namespace")
                    addIntrinsic(intrinsicAliases, local, source);
                else
                    for (const value of source.bindings.get(
                        imported ?? "default",
                    ) ?? [])
                        addIntrinsic(intrinsicAliases, local, value);
            }
        }
    const resolveIntrinsics = (
        expression: A.Expression,
        readValues: ReadIntrinsics,
    ) => {
        const values = new Set<Intrinsic>(),
            pending = [expression];
        while (pending.length) {
            let value = nextValue(pending);
            if (value.kind === "Binary" && value.operator === ",") {
                pending.push(value.right);
                continue;
            }
            if (value.kind === "OptionalChain") value = stepsOf(value).at(-1)!;
            if (value.kind === "FunctionExpression") {
                values.add(value);
                continue;
            }
            if (
                value.kind === "ObjectLiteral" ||
                value.kind === "ArrayLiteral"
            ) {
                const aggregate = literalMembers(value, readValues);
                if (aggregate.slots.size || aggregate.opaqueFrom < Infinity)
                    values.add(aggregate);
                continue;
            }
            // Keep the promise distinct from its fulfillment value. Either
            // one can be aliased before a helper is read from the namespace.
            if (value.kind === "ImportCall" && links) {
                for (const promise of links.importPromises(
                    text(value.argument),
                ))
                    values.add(promise);
                continue;
            }
            if (value.kind === "Await" && links) {
                for (const item of readValues(value.argument))
                    if (typeof item !== "string" && "namespace" in item)
                        values.add(item.namespace);
                continue;
            }
            const id = aliasIdentifier(value);
            const binding =
                value.kind === "This"
                    ? thisOwner(value)
                    : id && (bindingOf(id) ?? id.name);
            if (binding !== undefined) {
                for (const item of intrinsicAliases.get(binding) ?? [])
                    values.add(item);
                continue;
            }
            if (value.kind === "Call") {
                // Only Object's mutators return the target. In particular
                // Reflect.defineProperty returns a boolean.
                for (const site of calls.get(value) ?? []) {
                    const callees = readValues(site.callee);
                    if (
                        !objectWrites.some((key) =>
                            callees.has("Object." + key),
                        )
                    )
                        continue;
                    const target = argumentAt(site, 0);
                    if (target === null) continue;
                    for (const item of target
                        ? readValues(target)
                        : unknownArguments)
                        values.add(item);
                }
            }
            const read = propertyRead(value);
            if (!read) continue;
            const { object, key } = read;
            if (globalReceiver(object)) {
                if (key === "__proto__") values.add("Object.prototype");
                if (key === undefined) {
                    for (const method of receiverKeyMethods) values.add(method);
                } else
                    for (const item of intrinsicAliases.get(key) ?? [])
                        values.add(item);
            }
            for (const owner of readValues(object))
                readIntrinsic(values, owner, key, links);
        }
        return values;
    };
    // Resolve callees and receivers bottom up, without recursively walking
    // long member/call chains. New bindings can change these results on the
    // next pass, even for references earlier in the file.
    const resolved = new Map<A.Expression, Set<Intrinsic>>();
    const none = new Set<Intrinsic>();
    const intrinsicValues = (expression: A.Expression) => {
        if (expression.kind === "Identifier")
            return (
                intrinsicAliases.get(
                    bindingOf(expression) ?? expression.name,
                ) ?? none
            );
        const pending: A.Expression[] = [expression];
        const readValues = (input: A.Expression) => {
            if (input.kind === "Literal") return none;
            const known = resolved.get(input);
            if (known) return known;
            pending.push(input);
            return none;
        };
        while (pending.length) {
            const node = pending.at(-1)!;
            if (!resolved.has(node)) {
                const values = resolveIntrinsics(node, readValues);
                if (pending.at(-1) !== node) continue;
                resolved.set(node, values);
            }
            pending.pop();
        }
        return resolved.get(expression)!;
    };
    const patternRead = (
        object: A.Expression,
        property: A.Expression,
    ): A.Member => ({
        kind: "Member",
        object,
        property,
        span: property.span,
    });
    const localGetters = new Set<A.Node>();
    const localNamespaces = new Set<A.Node>();
    const namespaceGetters = new Set<A.ObjectPattern>();
    const escapedNamespaces = new Set<IntrinsicExports>();
    // A nested pattern is a sequence of named reads only while each
    // intermediate value is a known namespace. Rest and dynamic keys escape.
    const namespacePattern = (
        pattern: A.ObjectPattern,
        namespace: IntrinsicExports,
    ): boolean => {
        if (pattern.rest) return false;
        for (const { key, value } of pattern.properties) {
            const name = text(key);
            if (name === undefined) return false;
            if (value.id.kind === "Identifier") continue;
            const items = namespace.bindings.get(name);
            if (value.id.kind !== "ObjectPattern" || !items?.size) return false;
            for (const item of items)
                if (
                    typeof item === "string" ||
                    !("bindings" in item) ||
                    !namespacePattern(value.id, item)
                )
                    return false;
        }
        if (namespace.bindings.get("getBuiltinModule")?.has(builtinGetter))
            namespaceGetters.add(pattern);
        return true;
    };
    let changed = true;
    // Keep one identity per literal or rest binding across passes, including
    // recursive calls. Other modules may read members before their aliases settle.
    const aggregates =
        links?.aggregates ?? new Map<AggregateSource, Aggregate>();
    const aggregateFor = (id: AggregateSource): Aggregate => {
        let aggregate = aggregates.get(id);
        if (!aggregate) {
            aggregate = {
                slots: new Map(),
                opaqueFrom: Infinity,
                readers: new Set(),
            };
            aggregates.set(id, aggregate);
        }
        return aggregate;
    };
    const revisitReaders = (aggregate: Aggregate) => {
        changed = true;
        for (const reader of aggregate.readers)
            if (reader !== links?.record) links?.revisit(reader);
    };
    const addSlot = (
        aggregate: Aggregate,
        key: string | undefined,
        values: Iterable<Intrinsic>,
    ) => {
        let grew = false;
        for (const value of values)
            if (addIntrinsic(aggregate.slots, key, value)) grew = true;
        if (grew) revisitReaders(aggregate);
    };
    const addOpaqueTail = (aggregate: Aggregate, index: number) => {
        if (index >= aggregate.opaqueFrom) return;
        aggregate.opaqueFrom = index;
        revisitReaders(aggregate);
    };
    const addElements = (
        aggregate: Aggregate,
        { args, opaque }: ArgumentList,
        offset: number,
        readValues: ReadIntrinsics,
    ) => {
        for (let i = offset; i < args.length; i++) {
            const argument = args[i];
            if (argument)
                addSlot(aggregate, String(i - offset), readValues(argument));
        }
        if (opaque) addOpaqueTail(aggregate, Math.max(0, args.length - offset));
    };
    const copyMembers = (
        target: Aggregate,
        source: Aggregate,
        offset = 0,
        excluded?: Set<string | undefined>,
    ) => {
        if (links) source.readers.add(links.record);
        for (const [key, items] of source.slots) {
            if (key !== undefined && excluded?.has(key)) continue;
            if (!offset || key === undefined) addSlot(target, key, items);
            else if (Number(key) >= offset)
                addSlot(target, String(Number(key) - offset), items);
        }
        addOpaqueTail(target, Math.max(0, source.opaqueFrom - offset));
    };
    const literalMembers = (
        literal: A.ObjectLiteral | A.ArrayLiteral,
        readValues: ReadIntrinsics,
    ) => {
        const aggregate = aggregateFor(literal);
        if (literal.kind === "ArrayLiteral") {
            addElements(
                aggregate,
                normalizeArguments(literal.elements),
                0,
                readValues,
            );
            return aggregate;
        }
        for (const property of literal.properties) {
            if ("key" in property) {
                if (!property.prototype && !property.accessor)
                    addSlot(
                        aggregate,
                        intrinsicKey(property.key),
                        readValues(property.value),
                    );
                continue;
            }
            for (const source of readValues(property.spread)) {
                if (typeof source === "string") continue;
                if ("slots" in source) copyMembers(aggregate, source);
                else if ("bindings" in source) {
                    if (links) source.readers.add(links.record);
                    for (const [key, items] of source.bindings)
                        addSlot(aggregate, key, items);
                }
            }
        }
        return aggregate;
    };
    const bindIntrinsic = (id: Parameter, value: Intrinsic) => {
        if (id.kind === "Function" || id.kind === "FunctionExpression") {
            if (addIntrinsic(intrinsicAliases, id, value)) changed = true;
            return;
        }
        if (id.kind === "Identifier") {
            const binding = bindingOf(id);
            if (addIntrinsic(intrinsicAliases, binding ?? id.name, value))
                changed = true;
            const copy = binding && parameterCopies.get(binding);
            if (copy) addIntrinsic(intrinsicAliases, copy, value);
            return;
        }
        if (id.kind === "Member") return;
        const isAggregate = typeof value !== "string" && "slots" in value;
        if (id.kind === "ObjectPattern") {
            for (const { key, value: target } of id.properties) {
                const items = new Set<Intrinsic>();
                readIntrinsic(items, value, intrinsicKey(key), links);
                for (const item of items) bindIntrinsic(target.id, item);
            }
        } else if (isAggregate) {
            for (const [index, target] of id.elements.entries()) {
                if (!target) continue;
                const items = new Set<Intrinsic>();
                readIntrinsic(items, value, String(index), links);
                for (const item of items) bindIntrinsic(target.id, item);
            }
        }
        if (id.rest && isAggregate) {
            // Array rest renumbers the tail. Object rest keeps the original
            // keys except for the properties picked out by the pattern.
            const tail = aggregateFor(id.rest),
                offset = id.kind === "ArrayPattern" ? id.elements.length : 0,
                excluded =
                    id.kind === "ObjectPattern"
                        ? new Set(
                              id.properties.map(({ key }) => intrinsicKey(key)),
                          )
                        : undefined;
            copyMembers(tail, value, offset, excluded);
            bindIntrinsic(id.rest, tail);
        }
    };
    const trackTarget = (id: A.BindingPattern, init: A.Expression | null) => {
        if (!init) return;
        // Record each contributing operand separately so a different branch
        // can still escape, or give the binding both global and process roles.
        const pending = [init];
        while (pending.length)
            trackValue(id, nextValue(pending), parents.get(init));
    };
    const trackValue = (
        id: A.BindingPattern,
        init: A.Expression,
        parent?: A.Node,
    ) => {
        if (id.kind === "Identifier") {
            // A write in a destructuring assignment is not an escape.
            if (!bindingIds.has(id)) localValues.add(id);
            if (constantInitializers.has(id) && getterObject(init)) {
                localGetters.add(init);
                bindIntrinsic(id, builtinGetter);
            }
            if (requireFunction(init)) {
                localValues.add(init);
                if (requireAliases.add(id)) changed = true;
            }
        }
        if (id.kind !== "Member") {
            for (const value of intrinsicValues(init)) {
                bindIntrinsic(id, value);
                if (typeof value === "string" || !("bindings" in value))
                    continue;
                if (
                    id.kind === "Identifier"
                        ? constantInitializers.has(id)
                        : id.kind === "ObjectPattern" &&
                          parent?.kind === "Var" &&
                          namespacePattern(id, value)
                )
                    localNamespaces.add(init);
            }
        }
        const isProcess = processObject(init),
            isGlobal = globalObject(init),
            isDescriptor = globalDescriptor(init);
        if (!isProcess && !isGlobal && !isDescriptor) return;
        // Synthesized pattern reads are never visited by the AST walk.
        if (parents.has(init)) localValues.add(init);
        if (isProcess) requireRuntimePrelude("process");
        if (id.kind === "Identifier") {
            if (isProcess && processAliases.add(id)) changed = true;
            if (processNamespace(init) && processNamespaces.add(id))
                changed = true;
            if (isGlobal && globalAliases.add(id)) changed = true;
            if (isDescriptor && globalDescriptorAliases.add(id)) changed = true;
            return;
        }
        if (
            id.kind !== "ObjectPattern" ||
            id.rest ||
            isDescriptor ||
            (parent?.kind === "Assignment" && escapingValue(parent))
        ) {
            computed = true;
            return;
        }
        // Model each binding as a property read so that nested patterns and
        // renamed bindings use the same alias rules as ordinary members.
        for (const { key, value } of id.properties) {
            const name = text(key);
            if (name === "getBuiltinModule" && namespaceGetters.has(id))
                continue;
            if (
                name === undefined ||
                (isProcess && exposesBuiltinGetter(name))
            ) {
                computed = true;
                continue;
            }
            selectProperty(init, name);
            trackTarget(value.id, patternRead(init, key));
        }
    };
    // Resolve each argument in the caller, but bind patterns and parameter
    // copies in the declaring function's lexical scope.
    for (const fn of functions) {
        if (fn.id) addIntrinsic(intrinsicAliases, fn.id, fn);
        if (links) {
            if (ownsThis(fn))
                for (const value of links.registerParameter(fn) ?? [])
                    bindIntrinsic(fn, value);
            for (const parameter of fn.parameters)
                for (const value of links.registerParameter(parameter) ?? [])
                    bindIntrinsic(parameter, value);
        }
    }
    const forwarded = new Set<Invocation>();
    const passArguments = (site: Invocation, sites?: Invocation[]) => {
        const callees = intrinsicValues(site.callee);
        if (sites && callees.has(reflectApply) && !forwarded.has(site)) {
            forwarded.add(site);
            const fn = argumentAt(site, 0);
            // Reflect.apply(...args) may hide the mutator itself.
            if (fn === undefined) invalidateUnknownMutation(replaced);
            else if (fn) {
                const applied = appliedInvocation(site, fn, 2);
                if (applied) {
                    sites.push(applied);
                    // A previously resolved result may now alias the target.
                    changed = true;
                }
            }
        }
        for (const fn of callees) {
            if (typeof fn === "string" || !("kind" in fn)) continue;
            const pass = (
                parameter: Parameter,
                argument: A.Expression | null | undefined,
            ) => {
                if (argument === null) return;
                const values = argument
                    ? intrinsicValues(argument)
                    : unknownArguments;
                for (const value of values) {
                    if (parents.has(fn)) bindIntrinsic(parameter, value);
                    else links?.pass(parameter, value);
                }
            };
            if (ownsThis(fn)) pass(fn, site.receiver);
            for (const [index, parameter] of fn.parameters.entries())
                pass(parameter, argumentAt(site, index));
            if (fn.rest)
                addElements(
                    aggregateFor(fn.rest),
                    site,
                    fn.parameters.length,
                    intrinsicValues,
                );
        }
    };
    while (changed) {
        changed = false;
        resolved.clear();
        for (const fn of functions)
            if (fn.rest) bindIntrinsic(fn.rest, aggregateFor(fn.rest));
        walk(ast.body, (node) => {
            const target = defaultTargets.get(node);
            if (target) trackTarget(target, node as A.Expression);
            if (node.kind === "Var") {
                for (const { id, init } of (node as A.Var).declarations)
                    trackTarget(id, init);
            } else if (node.kind === "Assignment") {
                const assignment = node as A.Assignment;
                if (assignment.operator === "=" || aliasIdentifier(assignment))
                    trackTarget(assignment.left, assignment.right);
                else if (assignment.left.kind === "Identifier") {
                    // Arithmetic assignments coerce both operands.
                    localValues.add(assignment.left);
                    localValues.add(assignment.right);
                }
            }
        });
        for (const [call, sites] of calls) {
            for (const site of sites) passArguments(site, sites);
            const { callee } = call;
            const first = sites[0]!.args[0];
            if (
                links &&
                first &&
                callee.kind === "Member" &&
                text(callee.property) === "then"
            ) {
                // The fulfillment callback receives the same namespace as
                // await, including when its first parameter is a pattern.
                passArguments({
                    callee: first,
                    receiver: null,
                    args: [
                        {
                            kind: "Await",
                            argument: callee.object,
                            span: call.span,
                        },
                    ],
                    opaque: false,
                });
            }
        }
    }
    // Export live bindings only after all of their local aliases are known.
    if (links)
        for (const statement of ast.body) {
            if (statement.kind !== "Export") continue;
            if (statement.defaultExpression) {
                // Like a const initializer, the default can forward a getter
                // from either branch. Its uses belong to the importing site.
                const pending = [statement.defaultExpression];
                while (pending.length) {
                    const value = nextValue(pending);
                    links.publish("default", intrinsicValues(value));
                    if (getterObject(value)) {
                        localGetters.add(value);
                        links.publish("default", [builtinGetter]);
                    }
                }
            }
            if (statement.declaration?.kind === "Var")
                for (const { id } of statement.declaration.declarations)
                    for (const binding of boundNames(id))
                        links.publish(binding.name, intrinsicValues(binding));
            if (statement.declaration?.kind === "Function") {
                const { id } = statement.declaration;
                links.publish(
                    statement.isDefault ? "default" : id.name,
                    intrinsicAliases.get(id)!,
                );
            }
            const source =
                statement.source !== undefined
                    ? links.source(statement.source)
                    : undefined;
            for (const { local, localId, exported } of statement.specifiers ??
                []) {
                if (localId) localGetters.add(localId);
                links.publish(
                    exported,
                    localId
                        ? intrinsicValues(localId)
                        : (source?.bindings.get(local) ?? []),
                );
            }
            if (source && statement.star) {
                if (statement.namespace !== undefined)
                    links.publish(statement.namespace, [source]);
                else
                    for (const [name, values] of source.bindings)
                        if (name !== "default") links.publish(name, values);
            }
        }
    // A write in any reachable user source can precede a call. Invalidate
    // only the affected intrinsic, or its owner for an unresolved key.
    // An unknown target from an opaque argument list may be any owner.
    const invalidateProperty = (
        object: A.Expression | undefined,
        key?: string,
    ) => {
        if (!object || globalReceiver(object)) {
            if (key === undefined || key === "globalThis")
                replaced.add("globalThis");
            if (key === undefined || key === "Boolean") replaced.add("Boolean");
            if (key === undefined || key === "Object") replaced.add("Object");
            if (key === undefined || key === "Reflect") replaced.add("Reflect");
            if (key && (key === "__proto__" || receiverKeyMethods.has(key)))
                replaced.add(key);
        }
        for (const owner of object ? intrinsicValues(object) : unknownArguments)
            if (typeof owner === "string")
                invalidateIntrinsic(replaced, owner, key);
    };
    const invalidateTarget = (target: A.BindingPattern) => {
        if (target.kind === "Identifier") {
            if (!bindingOf(target)) replaced.add(target.name);
        } else if (target.kind === "Member")
            invalidateProperty(target.object, text(target.property));
        else {
            if (target.kind === "ObjectPattern") {
                for (const { value } of target.properties)
                    invalidateTarget(value.id);
            } else
                for (const element of target.elements)
                    if (element) invalidateTarget(element.id);
            if (target.rest) invalidateTarget(target.rest);
        }
    };
    const invalidateCall = (site: Invocation) => {
        const object = argumentAt(site, 0);
        if (object === null) return;
        const methods = intrinsicValues(site.callee);
        if (!methods.size) return;
        const argument = site.args[1];
        const key = argument ? text(argument) : undefined;
        if (methods.has("Reflect.set")) {
            invalidateProperty(object, key);
            // Reflect.set can create the property on its explicit receiver.
            const receiver = argumentAt(site, 3);
            if (receiver !== null) invalidateProperty(receiver, key);
        }
        if (
            methods.has("Object.defineProperty") ||
            methods.has("Reflect.defineProperty")
        )
            invalidateProperty(object, key);
        if (
            methods.has("Object.assign") ||
            methods.has("Object.defineProperties")
        ) {
            if (site.opaque) invalidateProperty(object);
            for (const source of site.args.slice(1)) {
                if (!source) continue;
                if (source.kind !== "ObjectLiteral") invalidateProperty(object);
                else
                    for (const property of source.properties)
                        invalidateProperty(
                            object,
                            "key" in property ? text(property.key) : undefined,
                        );
            }
        }
    };
    for (const sites of calls.values())
        for (const site of sites) invalidateCall(site);
    for (const node of parents.keys()) {
        observeDescriptor(node);
        if (
            node.kind === "Assignment" ||
            node.kind === "ForIn" ||
            node.kind === "ForOf"
        ) {
            const { left } = node as A.Assignment | A.ForIn | A.ForOf;
            if (left.kind !== "Var") invalidateTarget(left);
        }
    }
    const useIntrinsic = (
        owner: A.Expression,
        name: string,
        method: string,
    ) => {
        if (owner.kind === "Member") intrinsics.add("globalThis");
        intrinsics.add(name);
        intrinsics.add(name + "." + method);
    };
    const reflectedAccess = (
        { call, owner, method }: Reflection,
        isGlobal: boolean,
        guarded: boolean,
    ) => {
        // Only the global receiver path can select global providers. A
        // process existence check returns a boolean even for an unknown key.
        if (method === "call" && owner.kind === "Member") {
            const receiverMethod = text(owner.property) ?? "",
                receiver = owner.object,
                check =
                    receiverMethod === "hasOwnProperty" ||
                    receiverMethod === "propertyIsEnumerable";
            if (!receiverKeyMethods.has(receiverMethod) || (guarded && !check))
                return false;
            if (
                receiver.kind === "Member" &&
                text(receiver.property) === "prototype" &&
                globalName(receiver.object) === "Object"
            ) {
                useIntrinsic(receiver.object, "Object", "prototype");
                intrinsics.add("Object.prototype." + receiverMethod);
            } else if (isGlobal && globalObject(receiver))
                useGlobalMethod(receiverMethod);
            else return false;
            intrinsics.add(receiverMethod + ".call");
            if (!isGlobal) return check;
        } else {
            const name = globalName(owner);
            if (
                !(name === "Reflect" && reflectKeyMethods.has(method)) &&
                !(name === "Object" && objectKeyMethods.has(method))
            )
                return false;
            useIntrinsic(owner, name, method);
            // Only existence checks return a boolean without exposing the
            // target or a property read through the logical expression.
            const check = method === "has" || method === "hasOwn";
            if (guarded && !check) return false;
            if (!isGlobal) return check || reflectedReads.has(call);
        }
        // Reads also handle process and descriptor escapes below.
        if (method !== "get" && method !== "getOwnPropertyDescriptor")
            selectReflectedKey(call.arguments[1]);
        return true;
    };
    const directCall = (value: A.Node, parent?: A.Node) => {
        if (parent?.kind === "OptionalChain")
            parent = stepsOf(parent as A.OptionalChain)[0];
        if (parent?.kind === "Call" && (parent as A.Call).callee === value)
            return parent as A.Call;
    };
    // selectMember handles guarded global and process reads, dynamic keys
    // and calls. A namespace default can forward the process object itself.
    const guardedMember = (node: A.Node, value: A.Node) => {
        let consumer = parents.get(value);
        if (consumer?.kind === "OptionalChain")
            consumer = stepsOf(consumer as A.OptionalChain)[0];
        if (consumer?.kind !== "Member") return false;
        const { object, property } = consumer as A.Member;
        return (
            object === value &&
            !(
                processNamespace(node as A.Expression) &&
                text(property) === "default"
            )
        );
    };
    const selectGetter = (value: A.Node, call?: A.Call) => {
        lookup = true;
        if (!call) {
            // A feature check needs the getter, but cannot invoke it. Follow
            // immutable copies at their uses and retain unknown consumers.
            if (!localGetters.has(value) && escapingValue(value))
                computed = true;
            return;
        }
        const first = call.arguments[0];
        if (!first) return;
        const literal =
            first.kind === "SpreadElement" ? undefined : text(first);
        if (literal !== undefined) literals.add(literal);
        else if (first.kind !== "Literal") computed = true;
    };
    // A named read is tracked at the member. Passing the whole namespace
    // elsewhere can expose even a getter inside a nested export * as.
    const observeNamespace = (
        expression: A.Identifier | A.Member,
        parent?: A.Node,
        value: A.Node = expression,
    ) => {
        if (!links || localNamespaces.has(value) || parent?.kind === "Export")
            return;
        if (parent?.kind === "OptionalChain")
            parent = stepsOf(parent as A.OptionalChain)[0];
        if (
            parent?.kind === "Member" &&
            (parent as A.Member).object === value &&
            text((parent as A.Member).property) !== undefined
        )
            return;
        for (const item of intrinsicValues(expression))
            if (
                typeof item !== "string" &&
                "bindings" in item &&
                escapingValue(value)
            )
                escapedNamespaces.add(item);
    };
    const selectMember = (
        member: A.Member,
        parent?: A.Node,
        value: A.Node = member,
    ) => {
        const key = text(member.property),
            call = directCall(value, parent);
        observeNamespace(member, parent, value);
        selectProperty(member.object, key, call?.arguments);
        // Indirect invocation can return any entry in the require table.
        if (
            requireFunction(member.object) &&
            (key === undefined ||
                key === "call" ||
                key === "apply" ||
                key === "bind")
        )
            computed = true;
        if (key === "getBuiltinModule" && mayHaveBuiltinGetter(member.object))
            selectGetter(value, call);
        else if (links && intrinsicValues(member).has(builtinGetter)) {
            if (key === undefined) computed = true;
            else selectGetter(value, call);
        } else if (
            key === undefined &&
            (processReceiver(member.object) || globalReceiver(member.object))
        ) {
            // A scalar global read or constructor call cannot use the process object.
            // Keep inventory selection for escaping values and nested API lookups.
            const scalarGlobal =
                globalReceiver(member.object) &&
                !processReceiver(member.object) &&
                (parent?.kind === "Unary" ||
                    (parent?.kind === "New" &&
                        (parent as A.New).callee === value));
            if (!scalarGlobal) computed = true;
            else if (member.property.kind !== "Literal")
                dynamicGlobalKey = true;
        }
    };
    // Forward only process bindings published in the graph's export tables.
    // An arbitrary local process object still escapes when exported.
    const forwardsProcess = (expression: A.Expression) =>
        links &&
        (processNamespace(expression) ||
            intrinsicValues(expression).has(processDefault));
    walk(ast.body, (node, parent) => {
        if (node.kind === "Identifier") {
            const id = node as A.Identifier;
            if (!isReference(id)) return;
            observeNamespace(id, parent);
            if (
                id.name === "crypto" ||
                (networkGlobalProviders.has(id.name) && !bindingOf(id))
            )
                selectGlobal(id.name);
        } else if (node.kind === "Var" && parent?.kind === "Export") {
            // An inline export has no separate identifier reference to visit.
            // An importer can read arbitrary properties of the live binding.
            for (const { id } of (node as A.Var).declarations)
                for (const binding of boundNames(id))
                    if (
                        globalAliases.has(binding) ||
                        globalDescriptorAliases.has(binding) ||
                        (processAliases.has(binding) &&
                            !forwardsProcess(binding)) ||
                        requireFunction(binding) ||
                        (!links && getterObject(binding))
                    )
                        computed = true;
        }
        const isProcess = processObject(node as A.Expression);
        const isGlobal = globalObject(node as A.Expression);
        const isDescriptor = globalDescriptor(node as A.Expression);
        const isRequire = requireFunction(node as A.Expression);
        if (isProcess) requireRuntimePrelude("process");
        if (isProcess || isGlobal || isDescriptor || isRequire) {
            // Simple local aliases are tracked; other object escapes may invoke the API
            // through unknown parameters, returned objects or aggregate contents.
            const value = escapingValue(node, isGlobal);
            const receiver =
                (isRequire &&
                    parent?.kind === "Call" &&
                    (parent as A.Call).callee === node) ||
                (parent?.kind === "Member" &&
                    (parent as A.Member).object === node &&
                    (!isDescriptor ||
                        text((parent as A.Member).property) !== undefined)) ||
                (parent?.kind === "OptionalChain" &&
                    (parent as A.OptionalChain).base === node &&
                    !isDescriptor) ||
                ((isProcess || isGlobal) &&
                    !isDescriptor &&
                    !isRequire &&
                    value &&
                    value !== node &&
                    guardedMember(node, value));
            const local =
                localValues.has(node) ||
                (parent?.kind === "Export" &&
                    isProcess &&
                    forwardsProcess(node as A.Expression));
            const access = value && reflectionsByTarget.get(value);
            const reflected =
                access &&
                (isGlobal || isProcess) &&
                reflectedAccess(access, isGlobal, value !== node);
            if (!receiver && !local && value && !reflected) computed = true;
        }
        if (node.kind === "Member") selectMember(node as A.Member, parent);
        else if (node.kind === "OptionalChain") {
            const steps = stepsOf(node as A.OptionalChain);
            for (const [i, step] of steps.entries()) {
                if (processObject(step)) requireRuntimePrelude("process");
                if (step.kind === "Member") {
                    // The outer consumer sees the whole chain as its operand.
                    const next = steps[i + 1];
                    selectMember(step, next ?? parent, next ? step : node);
                }
            }
        } else if (
            node.kind === "Identifier" &&
            getterObject(node as A.Identifier)
        )
            selectGetter(node, directCall(node, parent));
        else if (node.kind === "ObjectPattern") {
            const pattern = node as A.ObjectPattern;
            if (
                !namespaceGetters.has(pattern) &&
                pattern.properties.some(
                    (property) => text(property.key) === "getBuiltinModule",
                )
            ) {
                const init =
                    parent?.kind === "Var" &&
                    (parent as A.Var).declarations.find((d) => d.id === node)
                        ?.init;
                if (!init || mayHaveBuiltinGetter(init))
                    computed = lookup = true;
            }
        }
    });
    for (const [call, { object, key, method }] of reflectedReads) {
        selectProperty(object, key);
        if (processObject(object) && exposesBuiltinGetter(key)) computed = true;
        if (
            globalObject(object) &&
            (key === undefined ||
                (method === "getOwnPropertyDescriptor" &&
                    processAliases.hasGlobal(key) &&
                    !observedDescriptors.has(call)))
        )
            computed = true;
    }
    // As in link-usage, an unresolved key can name any string in the source.
    // Scalar reads, constructors and 'in' need only matching private providers.
    if (dynamicGlobalKey && !computed)
        for (const [node, parent] of parents) {
            if (!["Literal", "Template", "Binary"].includes(node.kind))
                continue;
            const key = text(node as A.Expression),
                path = key && networkGlobalProviders.get(key);
            if (!path) continue;
            // The parser also represents property names like obj.WebSocket
            // as literals. Those keys are not values passed to a global read.
            if (
                (parent?.kind === "Member" &&
                    (parent as A.Member).property === node) ||
                parent?.kind === "property" ||
                ((parent?.kind === "ObjectLiteral" ||
                    parent?.kind === "ObjectPattern") &&
                    (
                        parent as A.ObjectLiteral | A.ObjectPattern
                    ).properties.some((p) => "key" in p && p.key === node))
            )
                continue;
            requestedGlobals.add(path);
        }
    return {
        literals,
        requestedGlobals,
        intrinsics,
        lookup,
        computed,
        escapedNamespaces,
    };
}

// Revisit readers of a changed export table and owners of changed parameters.
// Both sets grow only by known intrinsics, namespaces, functions and
// aggregates, even through recursive calls and cyclic re-exports.
function collectGraphBuiltinUsage(
    records: ModuleRecord[],
    replaced: Set<string>,
    scriptTargets: Map<string, number>,
    script?: A.Program,
) {
    // One stable fulfillment identity per target keeps aliases finite even
    // when an import promise is itself re-exported around a cycle.
    const imports = new Map<IntrinsicSource, ImportPromise>();
    const importAt = (index: number | undefined) =>
        index === undefined ? undefined : imports.get(records[index]!);
    const users: ModuleRecord[] = [];
    for (const record of records) {
        // Trusted providers skip discovery. Seed the two process exports
        // that give a static or dynamic importer access to the getter.
        const bindings = new Map<string, Set<Intrinsic>>();
        if (!record.builtinAliases) users.push(record);
        else if (record.builtinAliases.includes("node:process")) {
            addIntrinsic(bindings, "getBuiltinModule", builtinGetter);
            addIntrinsic(bindings, "default", processDefault);
        } else continue;
        imports.set(record, { namespace: { bindings, readers: new Set() } });
    }
    const plans = new Map<
        IntrinsicSource,
        ReturnType<typeof collectBuiltinUsage>
    >();
    const pending = new Set<IntrinsicSource>([...users].reverse());
    // A classic script has no module index or exports, but its import()
    // callbacks can pass arguments to helpers and read changing namespaces.
    const entry = script && {
        ast: script,
        requests: scriptTargets,
        dynamicRequests: [...scriptTargets.values()],
    };
    if (entry) pending.add(entry);
    const parameters = new Map<Parameter, Set<Intrinsic>>();
    const owners = new Map<Parameter, IntrinsicSource>();
    const aggregates = new Map<AggregateSource, Aggregate>();
    for (const record of pending) {
        pending.delete(record);
        const table = imports.get(record)?.namespace;
        const usage = collectBuiltinUsage(record.ast, replaced, {
            record,
            aggregates,
            revisit(reader) {
                pending.add(reader);
            },
            registerParameter(parameter) {
                owners.set(parameter, record);
                return parameters.get(parameter);
            },
            pass(parameter, value) {
                if (addIntrinsic(parameters, parameter, value))
                    pending.add(owners.get(parameter)!);
            },
            source(specifier) {
                const source = importAt(
                    record.requests.get(specifier),
                )?.namespace;
                source?.readers.add(record);
                return source;
            },
            importPromises(specifier) {
                if (specifier === undefined)
                    return record.dynamicRequests
                        .map(importAt)
                        .filter((p) => p !== undefined);
                const promise = importAt(record.requests.get(specifier));
                return promise ? [promise] : [];
            },
            publish(name, values) {
                if (!table) return;
                for (const value of values)
                    if (addIntrinsic(table.bindings, name, value))
                        for (const reader of table.readers) pending.add(reader);
            },
        });
        plans.set(record, usage);
    }
    // An import() namespace escapes through a promise. Its consumers need
    // not have local import bindings, so any exposed owner may be written
    // and an exposed mutator may be applied to any of the shared objects.
    const escaped = new Set<IntrinsicExports>();
    const expose = (
        indices: Iterable<number>,
        usage?: ReturnType<typeof collectBuiltinUsage>,
    ) => {
        for (const index of indices) {
            const table = importAt(index)?.namespace;
            if (table) {
                escaped.add(table);
                usage?.escapedNamespaces.add(table);
            }
        }
    };
    const scriptUsage = entry && plans.get(entry);
    expose(scriptTargets.values(), scriptUsage);
    for (const record of users)
        expose(record.dynamicRequests, plans.get(record));
    for (const name of namespaceIntrinsics(escaped)) {
        if (mutators.has(name)) invalidateUnknownMutation(replaced);
        else invalidateIntrinsic(replaced, name);
    }
    return {
        modules: users.map((record) => [record, plans.get(record)!] as const),
        script: scriptUsage,
    };
}

function selectBuiltinModules(
    usage: ReturnType<typeof collectBuiltinUsage>,
    replaced: ReadonlySet<string>,
    host: ModuleHost,
): string[] {
    const { literals, requestedGlobals, intrinsics, lookup } = usage;
    const exposed = namespaceIntrinsics(usage.escapedNamespaces);
    // A replaced method can inspect arbitrary globals or invoke the builtin
    // getter on its argument, even when the original key was a literal.
    const computed =
        usage.computed ||
        exposed.has(builtinGetter) ||
        exposed.has(processDefault) ||
        [...intrinsics].some((key) => replaced.has(key));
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
    walk(ast.body, (node) => {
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
