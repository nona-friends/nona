import type * as A from "./ast.js";
import { objectKeyMethods, reflectKeyMethods } from "./link-usage.js";
import type { BuiltinScopes } from "./module-scopes.js";

export const objectWrites = ["assign", "defineProperty", "defineProperties"];

// Keep array holes as positional arguments. After an opaque spread, any
// remaining parameter can receive a shared intrinsic, even past the last
// syntactic argument.
export interface ArgumentList {
    args: (A.Expression | null)[];
    // The length can be unknown even when we can read individual slots.
    // start is -1 when .call consumes the first slot as the receiver.
    opaque?: { source: A.Expression | undefined; start: number };
}
export interface Invocation extends ArgumentList {
    callee: A.Expression;
    receiver: A.Expression | null | undefined;
}
export function normalizeArguments(list: (A.Argument | null)[]): ArgumentList {
    if (list.every((item) => item?.kind !== "SpreadElement"))
        return { args: list };
    const args: (A.Expression | null)[] = [];
    const pending = list.slice().reverse();
    while (pending.length) {
        const item = pending.pop() ?? null;
        if (item?.kind !== "SpreadElement") args.push(item);
        else if (item.argument.kind === "ArrayLiteral") {
            const { elements } = item.argument;
            for (let i = elements.length - 1; i >= 0; i--)
                pending.push(elements[i]!);
        } else
            return {
                args,
                opaque: { source: item.argument, start: args.length },
            };
    }
    return { args };
}

// null denotes a hole or missing argument, undefined an unknown value.
export function argumentAt(site: Invocation, index: number) {
    if (site.opaque && index >= site.args.length) return undefined;
    return site.args[index] ?? null;
}

export function appliedInvocation(
    site: Invocation,
    fn: A.Expression,
    index: 1 | 2,
): Invocation | undefined {
    const list = argumentAt(site, index);
    // Function.prototype.apply accepts a missing or null argument list.
    const empty =
        list === null || (list?.kind === "Literal" && list.value === null);
    if (empty && index === 2) return;
    return {
        callee: fn,
        receiver: argumentAt(site, index - 1),
        ...(empty
            ? { args: [] }
            : list?.kind === "ArrayLiteral"
              ? normalizeArguments(list.elements)
              : { args: [], opaque: { source: list, start: 0 } }),
    };
}

// Enumerate the operands that can supply a truthy object or function.
// A conditional test and the left operand of && only act as guards.
export const nextValue = (pending: A.Expression[]) => {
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
export const someReceiver = (
    expression: A.Expression,
    matches: (value: A.Expression) => boolean,
) => {
    if (expression.kind !== "Conditional" && expression.kind !== "Binary")
        return matches(expression);
    const pending: A.Expression[] = [expression];
    while (pending.length) if (matches(nextValue(pending))) return true;
    return false;
};

// Simple and logical assignments can both store and return the alias.
// Arithmetic compound assignments coerce their operands instead.
export const aliasIdentifier = (expression: A.Expression) => {
    if (expression.kind === "Identifier") return expression;
    if (
        expression.kind === "Assignment" &&
        expression.left.kind === "Identifier" &&
        ["=", "??=", "||=", "&&="].includes(expression.operator)
    )
        return expression.left;
};

export type Reflection = {
    call: A.Call;
    owner: A.Expression;
    method: string;
    object: A.Expression;
    key: string | undefined;
};
export type BuiltinCalls = ReturnType<typeof collectBuiltinCalls>;

/**
 * Index syntactic calls and global receivers once. Resolution can add
 * forwarded invocations and global aliases as bindings become known.
 */
export function collectBuiltinCalls(scopes: BuiltinScopes) {
    const { parents, aliases, bindingOf, text, globalName, thisOwner } = scopes;
    const globalAliases = aliases("globalThis"),
        globalDescriptorAliases = aliases();
    // Decode ordinary and optional calls alike. Index the first argument
    // for escape analysis and the result for tracking reflected aliases.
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
                    opaque: opaque && { ...opaque, start: opaque.start - 1 },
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
            : !scopes.ast.module;
    };
    return {
        calls,
        stepsOf,
        booleanChecks,
        reflectionsByTarget,
        reflectedReads,
        intrinsicKey,
        propertyRead,
        localValues,
        globalAliases,
        globalDescriptorAliases,
        globalProperty,
        globalDescriptor,
        globalReceiver,
        globalObject,
    };
}
