import type * as A from "./ast.js";
import { boundNames } from "./declarations.js";

/** Visit module syntax in source order without recursing down long expressions. */
export function walkModule(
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

export type BuiltinProgram = Pick<A.Program, "body" | "module" | "source">;
export type BuiltinScopes = ReturnType<typeof collectBuiltinScopes>;

export const ownsThis = (fn: A.FunctionNode) =>
    fn.kind === "Function" || !fn.arrow;

// Discovery precedes binding. Resolve global references, aliases and
// constant keys through the same lexical scopes.
export function collectBuiltinScopes(
    ast: BuiltinProgram,
    replaced: Set<string>,
) {
    const parents = new Map<A.Node, A.Node | undefined>();
    walkModule(ast.body, (node, parent) => parents.set(node, parent));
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
    walkModule(ast.body, (node) => {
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
    type TextStep =
        | A.Expression
        | string
        | { kind: "Cache"; binding: A.Identifier; parts: string[] };
    const joinParts = (parts: string[]) =>
        parts.length === 1 ? parts[0]! : parts.join("");
    const text = (expression: A.Expression): string | undefined => {
        if (expression.kind === "Literal")
            return typeof expression.value === "string"
                ? expression.value
                : undefined;
        // Generated tables have thousands of left-nested additions. Collect
        // fragments in source order without copying every intermediate prefix.
        const pending: TextStep[] = [expression];
        let parts: string[] = [];
        while (pending.length) {
            const step = pending.pop()!;
            if (typeof step === "string") parts.push(step);
            else if (step.kind === "Literal" && typeof step.value === "string")
                parts.push(step.value);
            else if (step.kind === "Binary" && step.operator === "+")
                pending.push(step.right, step.left);
            else if (step.kind === "Template") {
                for (let i = step.expressions.length - 1; i >= 0; i--)
                    pending.push(step.quasis[i + 1]!, step.expressions[i]!);
                parts.push(step.quasis[0]!);
            } else if (step.kind === "Identifier") {
                const binding = bindingOf(step);
                if (!binding) return undefined;
                const init = constantInitializers.get(binding);
                if (!init) return undefined;
                if (constantStrings.has(binding)) {
                    const value = constantStrings.get(binding);
                    if (value === undefined) return undefined;
                    parts.push(value);
                } else {
                    // Leave the sentinel in place if any part is unknown.
                    constantStrings.set(binding, undefined);
                    pending.push({ kind: "Cache", binding, parts }, init);
                    parts = [];
                }
            } else if (step.kind === "Cache") {
                const value = joinParts(parts);
                constantStrings.set(step.binding, value);
                parts = step.parts;
                parts.push(value);
            } else return undefined;
        }
        return joinParts(parts);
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
    return {
        ast,
        parents,
        functions,
        bindingIds,
        defaultTargets,
        parameterCopies,
        wrapperBindings,
        constantInitializers,
        bindingOf,
        isReference,
        text,
        aliases,
        globalName,
        thisOwner,
    };
}
