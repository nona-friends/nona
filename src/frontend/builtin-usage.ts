import type * as A from "./ast.js";
import { networkGlobalProviders } from "../global-builtins.js";
import { analyzeCreateRequire, createRequireMatcher } from "./commonjs.js";
import { boundNames } from "./declarations.js";
import {
    aliasIdentifier,
    collectBuiltinCalls,
    nextValue,
    someReceiver,
    type Reflection,
} from "./builtin-calls.js";
import {
    addIntrinsic,
    builtinGetter,
    createIntrinsicTracker,
    invalidateIntrinsic,
    invalidateUnknownMutation,
    invalidateWrites,
    mutators,
    namespaceIntrinsics,
    processDefault,
    processModules,
    type Aggregate,
    type AggregateSource,
    type ImportPromise,
    type Intrinsic,
    type IntrinsicExports,
    type IntrinsicLinks,
    type IntrinsicSource,
    type Parameter,
} from "./builtin-intrinsics.js";
import {
    objectKeyMethods,
    receiverKeyMethods,
    reflectKeyMethods,
    requireRuntimePrelude,
} from "./link-usage.js";
import {
    collectBuiltinScopes,
    walkModule,
    type BuiltinProgram,
} from "./module-scopes.js";

/** Collect one source's requests and the intrinsic checks they depend on. */
export function collectBuiltinUsage(
    ast: BuiltinProgram,
    replaced: Set<string>,
    links?: IntrinsicLinks,
) {
    const literals = new Set<string>(),
        requestedGlobals = new Set<string>(),
        intrinsics = new Set<string>();
    let computed = false,
        dynamicGlobalKey = false,
        lookup = false;
    const scopes = collectBuiltinScopes(ast, replaced);
    const {
        parents,
        bindingIds,
        wrapperBindings,
        constantInitializers,
        bindingOf,
        isReference,
        text,
        aliases,
        globalName,
    } = scopes;
    const callInfo = collectBuiltinCalls(scopes);
    const {
        stepsOf,
        booleanChecks,
        reflectionsByTarget,
        reflectedReads,
        localValues,
        globalAliases,
        globalDescriptorAliases,
        globalProperty,
        globalDescriptor,
        globalReceiver,
        globalObject,
    } = callInfo;
    const processAliases = aliases("process"),
        processNamespaces = aliases(),
        requireAliases = aliases();
    const {
        intrinsicAliases,
        intrinsicValues,
        bindIntrinsic,
        markChanged,
        propagate,
    } = createIntrinsicTracker(scopes, callInfo, replaced, links);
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
                if (requireAliases.add(id)) markChanged();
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
            if (isProcess && processAliases.add(id)) markChanged();
            if (processNamespace(init) && processNamespaces.add(id))
                markChanged();
            if (isGlobal && globalAliases.add(id)) markChanged();
            if (isDescriptor && globalDescriptorAliases.add(id)) markChanged();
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
    propagate(trackTarget);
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
    invalidateWrites(scopes, callInfo, intrinsicValues, replaced);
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
    const memberConsumer = (value: A.Node, consumer = parents.get(value)) => {
        if (consumer?.kind === "OptionalChain")
            consumer = stepsOf(consumer as A.OptionalChain)[0];
        if (
            consumer?.kind === "Member" &&
            (consumer as A.Member).object === value
        )
            return consumer as A.Member;
    };
    // selectMember handles guarded global and process reads, dynamic keys
    // and calls. A namespace default can forward the process object itself.
    const guardedMember = (node: A.Node, value: A.Node) => {
        const member = memberConsumer(value);
        return (
            !!member &&
            !(
                processNamespace(node as A.Expression) &&
                text(member.property) === "default"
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
        for (const item of intrinsicValues(expression)) {
            if (typeof item === "string" || !("bindings" in item)) continue;
            // A guard can pass the namespace on to a named read. Intermediate
            // optional-chain steps have a synthetic parent outside the AST.
            const receiver = escapingValue(value);
            if (!receiver) return;
            const member = memberConsumer(
                receiver,
                receiver === value ? parent : undefined,
            );
            if (member && text(member.property) !== undefined) return;
            escapedNamespaces.add(item);
        }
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
    walkModule(ast.body, (node, parent) => {
        observeDescriptor(node);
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

export type BuiltinUsage = ReturnType<typeof collectBuiltinUsage>;

export function needsBuiltinInventory(
    usage: BuiltinUsage,
    replaced: ReadonlySet<string>,
): boolean {
    const exposed = namespaceIntrinsics(usage.escapedNamespaces);
    // A replaced method can inspect arbitrary globals or invoke the builtin
    // getter on its argument, even when the original key was a literal.
    return (
        usage.computed ||
        exposed.has(builtinGetter) ||
        exposed.has(processDefault) ||
        [...usage.intrinsics].some((key) => replaced.has(key))
    );
}

// Revisit readers of a changed export table and owners of changed parameters.
// Both sets grow only by known intrinsics, namespaces, functions and
// aggregates, even through recursive calls and cyclic re-exports.
export function collectGraphBuiltinUsage<T extends IntrinsicSource>(
    records: T[],
    replaced: Set<string>,
    scriptTargets: Map<string, number>,
    script?: A.Program,
) {
    // One stable fulfillment identity per target keeps aliases finite even
    // when an import promise is itself re-exported around a cycle.
    const imports = new Map<IntrinsicSource, ImportPromise>();
    const importAt = (index: number | undefined) =>
        index === undefined ? undefined : imports.get(records[index]!);
    const users: T[] = [];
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
    const plans = new Map<IntrinsicSource, BuiltinUsage>();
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
    const expose = (indices: Iterable<number>, usage?: BuiltinUsage) => {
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
