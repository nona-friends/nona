import type * as A from "./ast.js";
import {
    aliasIdentifier,
    argumentAt,
    flattenArguments,
    forwardedInvocation,
    nextValue,
    objectWrites,
    storesAlias,
    type BuiltinCalls,
    type Invocation,
    type Operand,
} from "./builtin-calls.js";
import { receiverKeyMethods } from "./link-usage.js";
import { ownsThis, walkModule, type BuiltinScopes } from "./module-scopes.js";

// Follow the builtin getter, reflection objects, mutators and their helpers.
// AST nodes and namespace tables keep their identity across graph passes.
export const processModules = new Set([
    "process",
    "node:process",
    "nona:process",
]);
export const builtinGetter = "process.getBuiltinModule";
export const processDefault = "node:process.default";
const reflectApply = "Reflect.apply";
export type Intrinsic =
    string | IntrinsicExports | ImportPromise | Aggregate | A.FunctionNode;
type ReadIntrinsics = (input: A.Expression) => ReadonlySet<Intrinsic>;
// A non-arrow function owns its implicit this binding.
export type Parameter = A.BindingPattern | A.FunctionNode;
// A script participates in the same graph as modules without a module index.
export interface IntrinsicSource {
    ast: A.Program;
    requests: Map<string, number>;
    dynamicRequests: number[];
    builtinAliases?: string[];
}
export interface ImportPromise {
    namespace: IntrinsicExports;
}
export interface IntrinsicExports {
    bindings: Map<string, Set<Intrinsic>>;
    readers: Set<IntrinsicSource>;
}
export type AggregateSource =
    A.BindingPattern | A.ObjectLiteral | A.ArrayLiteral;
const indexKey = /^(0|[1-9]\d*)$/;
// Bound repeated shifts of each identity independently of the index size.
const maxShiftedPositions = 64;
export interface Aggregate {
    // Unknown computed properties may contribute to any named read.
    slots: Map<string | undefined, Set<Intrinsic>>;
    shifts?: Map<Intrinsic, number>;
    // Each value may occur at any numeric index from its recorded start.
    suffixes?: Map<Intrinsic, number>;
    opaqueFrom: number;
    readers: Set<IntrinsicSource>;
}
export interface IntrinsicLinks {
    record: IntrinsicSource;
    aggregates: Map<AggregateSource, Aggregate>;
    revisit(reader: IntrinsicSource): void;
    source(specifier: string): IntrinsicExports | undefined;
    importPromises(specifier: string | undefined): ImportPromise[];
    publish(name: string, values: Iterable<Intrinsic>): void;
    registerParameter(parameter: Parameter): Set<Intrinsic> | undefined;
    pass(parameter: Parameter, value: Intrinsic): void;
}

export function addIntrinsic<K>(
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
export function namespaceIntrinsics(tables: Set<IntrinsicExports>) {
    const names = new Set<string>();
    for (const table of tables)
        for (const values of table.bindings.values())
            for (const value of values) {
                if (typeof value === "string") names.add(value);
                else if ("bindings" in value) tables.add(value);
            }
    return names;
}

const reflectWrites = ["defineProperty", "set"];
export const mutators = new Set([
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

export function invalidateUnknownMutation(replaced: Set<string>) {
    replaced.add("Object");
    replaced.add("Reflect");
    replaced.add("globalThis");
    replaced.add("Boolean");
}

export function invalidateIntrinsic(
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
    includeOpaque = true,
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
            if (key === undefined || indexKey.test(key)) {
                const index = key === undefined ? Infinity : Number(key);
                if (
                    includeOpaque &&
                    owner.opaqueFrom < Infinity &&
                    index >= owner.opaqueFrom
                )
                    for (const item of unknownArguments) values.add(item);
                for (const [item, start] of owner.suffixes ?? [])
                    if (index >= start) values.add(item);
            }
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

// Resolve a forwarded function, receiver or nested list by following its
// indexed reads. Only the final parameter can receive the opaque fallback.
function operandValues(
    operand: Operand,
    readValues: ReadIntrinsics,
    links?: IntrinsicLinks,
): ReadonlySet<Intrinsic> {
    if (operand.kind !== "ArgumentSlot") return readValues(operand);
    const values = new Set<Intrinsic>();
    for (const owner of operandValues(operand.source, readValues, links))
        readIntrinsic(values, owner, String(operand.index), links, false);
    return values;
}

// A write in any reachable user source can precede a call. Invalidate
// only the affected intrinsic, or its owner for an unresolved key.
// An unknown target from an opaque argument list may be any owner.
export function invalidateWrites(
    scopes: BuiltinScopes,
    callInfo: BuiltinCalls,
    intrinsicValues: ReadIntrinsics,
    replaced: Set<string>,
) {
    const { parents, bindingOf, text } = scopes;
    const { calls, globalReceiver } = callInfo;
    const invalidateProperty = (target: Operand, key?: string) => {
        const object = target.kind === "ArgumentSlot" ? undefined : target;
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
            } else if (target.kind === "ArrayPattern") {
                for (const element of target.elements)
                    if (element) invalidateTarget(element.id);
            } else {
                // Annex B call targets throw before writing a binding.
                return;
            }
            if (target.rest) invalidateTarget(target.rest);
        }
    };
    // A spread can hide either the callable or its nested argument list.
    // A known helper in slot zero alone does not rule out an untracked
    // write to slot two (for example, appending the list with push).
    const opaqueApply = (site: Invocation, target: Operand) => {
        if (site.callee.kind === "ArgumentSlot") return true;
        if (target.kind !== "ArgumentSlot") return false;
        const values = operandValues(target, intrinsicValues);
        if (
            ![...values].some(
                (value) => typeof value === "string" || "kind" in value,
            )
        )
            return true;
        const list = argumentAt(site, 2);
        return !list || !operandValues(list, intrinsicValues).size;
    };
    const invalidateCall = (site: Invocation) => {
        const object = argumentAt(site, 0);
        if (object === null) return;
        const methods = operandValues(site.callee, intrinsicValues);
        if (methods.has(reflectApply) && opaqueApply(site, object))
            invalidateUnknownMutation(replaced);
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
        if (
            node.kind === "Assignment" ||
            node.kind === "ForIn" ||
            node.kind === "ForOf"
        ) {
            const { left } = node as A.Assignment | A.ForIn | A.ForOf;
            if (left.kind !== "Var") invalidateTarget(left);
        }
    }
}

/**
 * Track intrinsic values in one source. The caller follows process and global
 * aliases in the same passes, since either kind of alias can reveal the other.
 */
export function createIntrinsicTracker(
    scopes: BuiltinScopes,
    callInfo: BuiltinCalls,
    links?: IntrinsicLinks,
) {
    const {
        ast,
        parents,
        bindingOf,
        functions,
        parameterCopies,
        text,
        thisOwner,
        defaultTargets,
    } = scopes;
    const {
        calls,
        spreadArray,
        stepsOf,
        intrinsicKey,
        propertyRead,
        globalReceiver,
        localValues,
    } = callInfo;
    const intrinsicAliases = new Map<
        A.Identifier | A.FunctionNode | string,
        Set<Intrinsic>
    >();
    const none = new Set<Intrinsic>();
    const argumentValues = (
        site: Invocation,
        index: number,
        readValues: ReadIntrinsics,
    ) => {
        const argument = index === -1 ? site.receiver : argumentAt(site, index);
        if (!argument) return none;
        const values = operandValues(argument, readValues, links);
        if (argument.kind !== "ArgumentSlot") return values;
        if (!values.size) return unknownArguments;
        // A named helper in a spread-only array can be forwarded without
        // treating it as every mutator. Expressions with unresolved branches
        // still need the fallback even when some identities are known.
        const slot = spreadArray(argument.source)?.elements[argument.index];
        if (
            slot?.kind === "Identifier" &&
            [...values].every(
                (value) => typeof value !== "string" && "kind" in value,
            )
        )
            return values;
        return new Set([...values, ...unknownArguments]);
    };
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
            if (
                value.kind === "Assignment" &&
                value.left.kind === "Member" &&
                storesAlias(value)
            ) {
                // An assignment can also supply a second alias of the list.
                pending.push(value.right);
                if (value.operator !== "=") pending.push(value.left);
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
                // Even an empty literal can acquire intrinsic values through
                // later writes, possibly via an alias in another module.
                values.add(literalMembers(value, readValues));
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
                    const callees = operandValues(
                        site.callee,
                        readValues,
                        links,
                    );
                    if (
                        !objectWrites.some((key) =>
                            callees.has("Object." + key),
                        )
                    )
                        continue;
                    for (const item of argumentValues(site, 0, readValues))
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
    const addSuffix = (target: Aggregate, value: Intrinsic, start: number) => {
        const suffixes = (target.suffixes ??= new Map());
        const previous = suffixes.get(value);
        if (previous !== undefined && start >= previous) return;
        // A cycle that repeatedly drops arguments can reach the first slot.
        suffixes.set(value, previous === undefined ? start : 0);
        revisitReaders(target);
    };
    const shiftSlot = (
        target: Aggregate,
        index: number,
        items: Set<Intrinsic>,
    ) => {
        const key = String(index);
        const shifts = (target.shifts ??= new Map());
        for (const item of items) {
            if (target.slots.get(key)?.has(item)) continue;
            // f(0, ...args) can otherwise create fresh keys on every pass.
            const count = shifts.get(item) ?? 0;
            if (count >= maxShiftedPositions) addSuffix(target, item, index);
            else {
                shifts.set(item, count + 1);
                addSlot(target, key, [item]);
            }
        }
    };
    const copyMembers = (
        target: Aggregate,
        source: Aggregate,
        offset?: number,
        excluded?: Set<string | undefined>,
        uncertain = false,
    ) => {
        if (links) source.readers.add(links.record);
        for (const [key, items] of source.slots) {
            if (offset === undefined) {
                if (key === undefined || !excluded?.has(key))
                    addSlot(target, key, items);
            } else if (key === undefined) {
                // An unknown source index cannot supply a preceding argument.
                for (const item of items)
                    addSuffix(target, item, Math.max(0, -offset));
            } else if (indexKey.test(key)) {
                const index = Number(key) - offset;
                if (uncertain) {
                    for (const item of items)
                        addSuffix(target, item, Math.max(0, index));
                } else if (!offset) addSlot(target, key, items);
                else if (index >= 0) shiftSlot(target, index, items);
            }
        }
        const shift = offset ?? 0;
        for (const [item, start] of source.suffixes ?? [])
            addSuffix(target, item, Math.max(0, start - shift));
        addOpaqueTail(target, Math.max(0, source.opaqueFrom - shift));
    };
    const addElements = (
        aggregate: Aggregate,
        elements: (A.Argument | null)[],
        readValues: ReadIntrinsics,
        offset = 0,
        opaque?: Invocation["opaque"],
        uncertain = false,
    ) => {
        // After a variable-length spread, later elements can move right by
        // an unknown amount. Explicit elements still take a slot.
        const spread = (source: Operand, start: number) => {
            addOpaqueTail(aggregate, Math.max(0, start));
            for (const value of operandValues(source, readValues, links))
                if (typeof value !== "string" && "slots" in value)
                    copyMembers(aggregate, value, -start, undefined, uncertain);
        };
        let index = -offset;
        for (const item of elements) {
            if (item?.kind === "SpreadElement") {
                spread(item.argument, index);
                const length = spreadArray(item.argument)?.elements.length;
                if (length === undefined) uncertain = true;
                else index += length;
                continue;
            }
            if (item && uncertain) {
                for (const value of readValues(item))
                    addSuffix(aggregate, value, Math.max(0, index));
            } else if (item && index >= 0)
                addSlot(aggregate, String(index), readValues(item));
            index++;
        }
        if (opaque) spread(opaque.source, opaque.start - offset);
    };
    const literalMembers = (
        literal: A.ObjectLiteral | A.ArrayLiteral,
        readValues: ReadIntrinsics,
    ) => {
        const aggregate = aggregateFor(literal);
        if (literal.kind === "ArrayLiteral") {
            addElements(
                aggregate,
                flattenArguments(literal.elements),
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
        if (id.kind === "Member") {
            const key = intrinsicKey(id.property);
            for (const owner of intrinsicValues(id.object))
                if (typeof owner !== "string" && "slots" in owner)
                    addSlot(owner, key, [value]);
            return;
        }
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
                offset =
                    id.kind === "ArrayPattern" ? id.elements.length : undefined,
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
    // A member can denote a helper method and also resolve to Reflect.apply
    // on a later pass. Follow each interpretation once.
    const methods = new Set<Invocation>(),
        reflects = new Set<Invocation>();
    const passArguments = (site: Invocation, sites?: Invocation[]) => {
        const callees = operandValues(site.callee, intrinsicValues, links);
        const forward = (reflect: boolean) => {
            const forwarded = reflect ? reflects : methods;
            if (!sites || forwarded.has(site)) return;
            forwarded.add(site);
            const applied = forwardedInvocation(site, reflect, text);
            if (applied) {
                sites.push(applied);
                // A previously resolved result may now alias the target.
                changed = true;
            }
        };
        if (site.callee.kind === "Member") forward(false);
        if (callees.has(reflectApply)) forward(true);
        // A push can run repeatedly. Propagate each argument into the
        // possible suffix of the same aggregate, including through aliases.
        if (
            site.receiver &&
            site.callee.kind === "Member" &&
            text(site.callee.property) === "push"
        ) {
            const start = callInfo.appendStart(site.receiver);
            for (const owner of operandValues(
                site.receiver,
                intrinsicValues,
                links,
            ))
                if (typeof owner !== "string" && "slots" in owner)
                    addElements(
                        owner,
                        site.args,
                        intrinsicValues,
                        -start,
                        site.opaque,
                        true,
                    );
        }
        for (const fn of callees) {
            if (typeof fn === "string" || !("kind" in fn)) continue;
            const pass = (parameter: Parameter, index: number) => {
                for (const value of argumentValues(
                    site,
                    index,
                    intrinsicValues,
                )) {
                    if (parents.has(fn)) bindIntrinsic(parameter, value);
                    else links?.pass(parameter, value);
                }
            };
            if (ownsThis(fn)) pass(fn, -1);
            for (const [index, parameter] of fn.parameters.entries())
                pass(parameter, index);
            if (fn.rest)
                addElements(
                    aggregateFor(fn.rest),
                    site.args,
                    intrinsicValues,
                    fn.parameters.length,
                    site.opaque,
                );
        }
    };
    const markChanged = () => {
        changed = true;
    };
    const propagate = (
        trackTarget: (id: A.BindingPattern, init: A.Expression | null) => void,
    ) => {
        // Reflection aliases can invalidate checks, but only direct calls to
        // intact intrinsics are trusted. Getter aliases carry literal requests.
        for (const name of ["Object", "Reflect", ...receiverKeyMethods])
            addIntrinsic(intrinsicAliases, name, name);
        if (links)
            for (const statement of ast.body) {
                if (
                    statement.kind !== "Import" ||
                    (statement.requireTable &&
                        processModules.has(statement.source))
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
        // Resolve each argument in the caller, but bind patterns and parameter
        // copies in the declaring function's lexical scope.
        for (const fn of functions) {
            if (fn.id) addIntrinsic(intrinsicAliases, fn.id, fn);
            if (links) {
                if (ownsThis(fn))
                    for (const value of links.registerParameter(fn) ?? [])
                        bindIntrinsic(fn, value);
                for (const parameter of fn.parameters)
                    for (const value of links.registerParameter(parameter) ??
                        [])
                        bindIntrinsic(parameter, value);
            }
        }
        while (changed) {
            changed = false;
            resolved.clear();
            for (const fn of functions)
                if (fn.rest) bindIntrinsic(fn.rest, aggregateFor(fn.rest));
            walkModule(ast.body, (node) => {
                const target = defaultTargets.get(node);
                if (target) trackTarget(target, node as A.Expression);
                if (node.kind === "Var") {
                    for (const { id, init } of (node as A.Var).declarations)
                        trackTarget(id, init);
                } else if (node.kind === "Assignment") {
                    const assignment = node as A.Assignment;
                    if (storesAlias(assignment))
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
                    });
                }
            }
        }
    };
    return {
        intrinsicAliases,
        intrinsicValues,
        bindIntrinsic,
        markChanged,
        propagate,
    };
}
