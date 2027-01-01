import { readFileSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileModuleHost, modulePath } from "../dist/src/compiler.js";
// Computed import() specifiers in Test262 name the test's own fixtures; the
// host declares those files as the modules such imports may load.
export const moduleHost = {
    ...fileModuleHost,
    candidates: (referrer) => {
        try {
            // Canonical module paths are '/'-rooted; on Windows they read '/C:/...'.
            if (/^\/[A-Za-z]:\//.test(referrer)) referrer = referrer.slice(1);
            const text = readFileSync(referrer, "utf8");
            return readdirSync(dirname(referrer))
                .filter(
                    (name) =>
                        name.endsWith("_FIXTURE.js") && text.includes(name),
                )
                .map((name) => "./" + name);
        } catch {
            return [];
        }
    },
};
import { lex } from "../dist/src/frontend/lexer.js";
import { parse } from "../dist/src/frontend/parser.js";
import { bind } from "../dist/src/frontend/binder.js";
import {
    boundNames,
    collectDeclarations,
} from "../dist/src/frontend/declarations.js";
import { loadModuleGraph } from "../dist/src/frontend/modules.js";

// Realms are compiled in only for tests that create them (each adds a full runtime copy).
export function makeRealmHarness(realms, unavailable) {
    const gc = unavailable ? unavailable("gc") : "function(){}";
    const evaluate = unavailable
        ? unavailable("evalScript")
        : 'function(){throw new g.SyntaxError("evalScript requires dynamic code")}';
    // The audit host shares one budget across all wrappers. Guard the native
    // call itself so genuine exceptions during creation or use propagate.
    const budget = unavailable
        ? `var remaining=${realms},missing=${unavailable("createRealm")};`
        : "";
    const guard = unavailable
        ? "if(!create||remaining===0)return missing();remaining--;"
        : 'if(!create)throw new Error("createRealm is unavailable");';
    return (
        '(function(root){var host=root.$262,create=typeof root.__nonaCreateRealm==="function"?root.__nonaCreateRealm:undefined;delete root.__nonaCreateRealm;' +
        budget +
        "function wrap(g){var detach=g.ArrayBuffer.__nonaDetachInternal;delete g.ArrayBuffer.__nonaDetachInternal;" +
        `return {global:g,detachArrayBuffer:detach,gc:${gc},createRealm:createRealm,evalScript:${evaluate}}}` +
        `function createRealm(){${guard}return wrap(create())}` +
        `host.createRealm=createRealm;host.global=root;host.gc=${gc}})(this);\n`
    );
}
export const realmHarness = makeRealmHarness();

// The filtered prelude displaces the test's directive prologue. Preserve it
// in the same prefix used for both extraction and compilation.
export function filteredScriptPrefix(source, flags) {
    if (flags.includes("module")) return "";
    const strict = '"use strict";\n';
    if (flags.includes("onlyStrict")) return strict;
    if (source.includes("use strict")) {
        try {
            if (parse(lex(source)).strict) return strict;
        } catch {
            // Leave diagnostics for unsupported input to the compiler.
        }
    }
    return "";
}

// $262.agent.start(source) arguments must be static strings: each is compiled
// into the image as a separate agent program (AOT has no runtime compilation).
export function agentSources(source, requireComplete = false, moduleEntry) {
    // In audit mode let the AST match whitespace, comments and computed
    // literal properties. Keep the filtered runner's fast path unchanged.
    if (!requireComplete && !source.includes("agent.start")) return [];
    if (requireComplete && !source.includes("agent") && !source.includes("\\u"))
        return [];
    let ast, bound;
    try {
        if (moduleEntry) {
            // Only module records get a module environment in the binder.
            // Bind imports through the runner's host and visit only the entry.
            const records = loadModuleGraph(
                modulePath(moduleEntry.fileName),
                source,
                moduleEntry.moduleHost,
            );
            ast = records[0].ast;
            bound = bind({ ...parse(lex("")), module: true }, records);
        } else {
            ast = parse(lex(source));
            bound = bind(ast);
        }
    } catch {
        return [];
    }
    // Nonlexical script globals alias properties of the global object. A
    // script var $262 uses a slot, while var globalThis reuses a built-in.
    const iteratorBuiltins = new Set(["Array", "String", "Symbol"]);
    const builtins = ["Object", "Promise", ...iteratorBuiltins];
    const tracked = new Set(["$262", "globalThis", ...builtins]);
    const globalSlot = (binding) => {
        if (!tracked.has(binding?.name)) return;
        if (
            binding.kind === "globalProperty" ||
            (binding.kind === "global" && !binding.lexical && !binding.module)
        )
            return binding.name;
    };
    const globalName = (node) =>
        node.kind === "Identifier" && !bound.withChains.has(node)
            ? globalSlot(bound.bindings.get(node))
            : undefined;
    const globalUndefined = (binding) =>
        binding?.kind === "globalProperty" && binding.name === "undefined";
    const undefinedValue = { kind: "Literal", value: undefined };
    // Explicit callable receivers share the same lifetime as lexical cells.
    const receiverBinding = {
        kind: "this",
        owner: 0,
        index: 0,
        mutable: false,
    };
    const hasTDZ = (binding) =>
        binding?.lexical || binding?.kind === "parameter";
    // Each activation gets fresh cells for the same binder slots.
    // Closures share cell identities, while each path owns its cell values.
    // Global properties have a fresh binder record per use of the same name.
    const bindingKey = (path, binding) =>
        binding.kind === "globalProperty"
            ? binding.name
            : (path.cells.get(binding) ?? binding);
    const load = (path, binding) =>
        path.bindings.get(bindingKey(path, binding));
    const activate = (path, locals, copy = false) => {
        const cells = new Map(path.cells);
        const bindings = new Map(path.bindings);
        for (const binding of locals) {
            if (binding.kind === "global") continue;
            const cell = { binding };
            cells.set(binding, cell);
            if (copy) bindings.set(cell, load(path, binding));
        }
        return { ...path, cells, bindings };
    };
    // One creation site can supply several callbacks to the same opaque
    // consumer. Use the bounded invocation path, also on callback retries.
    const origins = new Map();
    const closure = (node, path, instance) => {
        const captures = new Map();
        for (const binding of bound.functionNodes.get(node)?.captures ?? [])
            captures.set(binding, bindingKey(path, binding));
        if (node.arrow && path.cells.has(receiverBinding))
            captures.set(receiverBinding, bindingKey(path, receiverBinding));
        if (!origins.has(instance)) origins.set(instance, origins.size);
        const origin = origins.get(instance);
        return { kind: "closure", node, captures, origin };
    };
    const callable = (value) => value?.kind === "closure";
    const constructible = (node) =>
        !node.arrow &&
        !node.async &&
        !node.generator &&
        (!node.method || !!node.classConstructor);
    // A fresh input can be read more than once. Forgetting its contents
    // on escape must give every alias the same opaque object.
    const aggregate = (data) => ({
        kind: "object",
        ref: { kind: "object" },
        ...data,
    });
    const reference = (value) => value?.ref ?? value;
    const contents = (value) => value?.items ?? value?.fields?.values();
    // Retain cells reachable from active frames, suspended arguments and
    // escaping closures. A retained closure can itself capture a closure.
    const compact = (path, maxDepth = Infinity) => {
        const keep = new Map();
        const retain = (value, depth = 0) => {
            for (const item of contents(value) ?? []) retain(item, depth);
            if (value?.kind === "mapped" && !keep.has(value.cell))
                keep.set(value.cell, depth);
            if (callable(value))
                for (const cell of value.captures.values())
                    if (!keep.has(cell)) keep.set(cell, depth);
        };
        for (let frame = path; frame; frame = frame.caller) {
            for (const cell of frame.cells.values()) keep.set(cell, 0);
            for (const value of frame.saved) retain(value);
        }
        for (const name of tracked) retain(path[name]);
        retain(path.detached);
        retain(path.value);
        for (const { fn, args, prefix } of path.callbacks?.values() ?? []) {
            retain(fn);
            retain(args);
            if (prefix) {
                for (const [cell, value] of prefix.bindings) {
                    keep.set(cell, 0);
                    retain(value);
                }
                for (const value of Object.values(prefix.slots)) retain(value);
            }
        }
        for (const key of path.bindings.keys())
            if (!key.binding) keep.set(key, 0);
        const bindings = new Map();
        // Map iteration also visits newly retained cells, in breadth-first
        // order. A loop can build an unbounded chain of previous closures.
        for (const [key, depth] of keep) {
            if (!path.bindings.has(key)) continue;
            const value = path.bindings.get(key);
            if (depth >= maxDepth && callable(value))
                bindings.set(key, { kind: "unknown" });
            else if (depth >= maxDepth && contents(value))
                bindings.set(key, reference(value));
            else {
                bindings.set(key, value);
                retain(value, depth + 1);
            }
        }
        return { ...path, bindings };
    };
    const bindingId = (binding) =>
        typeof binding === "string"
            ? binding
            : binding.kind + binding.owner + ":" + binding.index;
    // Keep the bindings paired across joins. A qualified write changes
    // the direct binding only on paths where its base is the global object.
    // Paths are immutable so a branch can share its initial state.
    const globals = {
        paths: [
            {
                globalThis: "root",
                $262: "host",
                ...Object.fromEntries(builtins.map((name) => [name, name])),
                cells: new Map(),
                bindings: new Map(),
                saved: [],
            },
        ],
        topLevelThis: true,
        instance: "",
    };
    // Keep literals for branch tests. Fresh objects are always truthy, but
    // an unknown result could also be falsy or nullish. Number identities
    // by first use so repeated replacements do not keep making new paths.
    const pathKey = (path) => {
        const { globalThis, $262, detached, value, saved, bindings } = path;
        const ids = new Map();
        const identity = (slot) => {
            if (!ids.has(slot)) ids.set(slot, ids.size);
            return ids.get(slot);
        };
        const cellKey = (cell) =>
            cell.binding
                ? [bindingId(cell.binding), identity(cell)]
                : bindingId(cell);
        const key = (slot) => {
            if (!slot || typeof slot !== "object") return slot;
            if (slot.kind === "mapped") return ["mapped", cellKey(slot.cell)];
            if (slot.items)
                return [
                    slot.argumentsObject ? "arguments" : "items",
                    identity(slot.ref),
                    slot.items.map(key),
                ];
            if (slot.fields)
                return [
                    "fields",
                    identity(slot.ref),
                    [...slot.fields].map(([name, value]) => [name, key(value)]),
                ];
            if (callable(slot))
                return [
                    "fn",
                    identity(slot),
                    slot.node.span.start,
                    slot.origin,
                    [...slot.captures.values()].map(cellKey),
                ];
            if (slot.kind === "Literal")
                return [
                    "literal",
                    typeof slot.value,
                    String(slot.value),
                    !!slot.estimated,
                ];
            return slot.kind + identity(slot);
        };
        // Anchor identities to the suspended caller. Two otherwise identical
        // exits may differ in whether a pending store still targets globalThis.
        const suspended = [];
        for (let caller = path.caller; caller; caller = caller.caller) {
            for (const cell of caller.cells.values()) identity(cell);
            suspended.push(caller.saved.map(key));
        }
        const slots = [
            globalThis,
            $262,
            ...builtins.map((name) => path[name]),
            path.arrayIterator,
            path.stringIterator,
            detached,
            value,
            ...saved,
        ].map(key);
        slots.push(suspended);
        slots.push(path.asyncInvocation?.suspended);
        slots.push(
            path.arrayIndexes instanceof Set
                ? [...path.arrayIndexes].sort()
                : path.arrayIndexes,
        );
        slots.push([...path.cells.values()].map(cellKey));
        for (const [binding, contents] of bindings)
            slots.push([cellKey(binding), key(contents)]);
        if (path.callbacks)
            for (const [id, { fn, args, prefix, reads }] of path.callbacks)
                slots.push([
                    id,
                    key(fn),
                    key(args),
                    prefix && [
                        Object.entries(prefix.slots).map(([name, value]) =>
                            name === "arrayIndexes" && value instanceof Set
                                ? [...value].sort()
                                : key(value),
                        ),
                        [...prefix.bindings].map(([cell, value]) => [
                            cellKey(cell),
                            key(value),
                        ]),
                    ],
                    [...reads].map(cellKey),
                ]);
        return JSON.stringify(slots);
    };
    const merge = (live, paths) => {
        const unique = new Map();
        for (const path of [...live.paths, ...paths])
            unique.set(pathKey(path), path);
        live.paths = [...unique.values()];
    };
    // An unknown test admits both outcomes, with the operand effects and
    // value on each path still paired.
    const split = (live, test) => {
        const yes = [],
            no = [];
        for (const path of live.paths) {
            const result = test(path);
            if (result !== false) yes.push(path);
            if (result !== true) no.push(path);
        }
        return [
            { ...live, paths: yes },
            { ...live, paths: no },
        ];
    };
    // Nested evaluation can fork a path. Keep its suspended values with
    // that path until the enclosing operation consumes them.
    const save = (live, select) => {
        live.paths = live.paths.map((path) => ({
            ...path,
            saved: [...path.saved, select(path)],
        }));
    };
    const restore = (live, finish) => {
        live.paths = live.paths.map(({ saved, ...path }) => {
            path.saved = saved.slice(0, -1);
            return finish(path, saved.at(-1));
        });
    };
    const qualifiedName = (node) =>
        node.kind === "Member" &&
        tracked.has(node.property?.value) &&
        globalName(node.object) === "globalThis"
            ? node.property.value
            : undefined;
    const qualifiedReceiverName = (node) => {
        while (node.kind === "Member") {
            const name = qualifiedName(node);
            if (name) return name;
            node = node.object;
        }
    };
    const dataOwner = (node) => {
        const name = qualifiedReceiverName(node);
        let root = node;
        while (root.kind === "Member") root = root.object;
        const rootBinding =
            root.kind === "This" ? receiverBinding : bound.bindings.get(root);
        return {
            qualified: !!name,
            binding: name ? { kind: "globalProperty", name } : rootBinding,
            rootBinding,
        };
    };
    const prototypeSlots = new Map([
        ["Array.prototype", "arrayIterator"],
        ["String.prototype", "stringIterator"],
        ["Object.prototype", "objectPrototype"],
    ]);
    const ownDataMember = (node, path) =>
        node.kind === "Member" &&
        node.property.kind === "Literal" &&
        !qualifiedName(node)
            ? read(node.object, path)?.fields?.get(String(node.property.value))
            : undefined;
    const read = (node, path) => {
        if (node.kind === "This" && path.cells.has(receiverBinding))
            return load(path, receiverBinding);
        const name = globalName(node);
        if (name) return path[name];
        const qualified = qualifiedName(node);
        if (qualified) {
            if (path.globalThis === "root") return path[qualified];
            if (qualified === "$262" && path.detached !== undefined)
                return path.detached;
            return path.globalThis?.fields?.get(qualified);
        }
        if (node.kind === "Identifier" && !bound.withChains.has(node)) {
            const binding = bound.bindings.get(node);
            if (globalUndefined(binding)) return undefinedValue;
            if (binding) return load(path, binding);
        }
        if (node.kind === "Member" && node.property.kind === "Literal") {
            const own = ownDataMember(node, path);
            if (own) return own;
            const key = node.property.value;
            if (key === "prototype" || key === "iterator") {
                const base = read(node.object, path);
                if (key === "iterator" && base === "Symbol")
                    return "Symbol.iterator";
                if (
                    key === "prototype" &&
                    (base === "Array" || base === "String" || base === "Object")
                )
                    return base + ".prototype";
            }
        }
    };
    // A replacement receiver can itself be given the host. Its $262 is
    // independent of the direct binding until globalThis changes again.
    const write = (path, name, value = { kind: "unknown" }) => {
        if (name === "globalThis" && value !== path.globalThis)
            return {
                ...path,
                globalThis: value,
                detached:
                    reference(value) === reference(path.globalThis)
                        ? path.detached
                        : undefined,
            };
        return { ...path, [name]: value };
    };
    // Keep callable identities and static values in the same environment as
    // pending lexical initializers. Host recognition stays limited to the
    // installed global slots, even if a local happens to be named $262.
    const store = (path, binding, value) => {
        const name = globalSlot(binding);
        if (name) return write(path, name, value);
        const key = bindingKey(path, binding);
        observePrefixWrite(path, key);
        const known =
            callable(value) ||
            value?.kind === "Literal" ||
            value?.kind === "object" ||
            value?.kind === "constructed" ||
            builtins.includes(value) ||
            prototypeSlots.has(value) ||
            value === "Symbol.iterator";
        if (!known && !path.bindings.has(key)) return path;
        const bindings = new Map(path.bindings);
        if (known) bindings.set(key, value);
        else bindings.delete(key);
        return { ...path, bindings };
    };
    const writeBinding = (target, live, initialized = true) => {
        for (const id of boundNames(target)) {
            const binding = bound.bindings.get(id);
            if (!binding || bound.withChains.has(id)) continue;
            live.paths = live.paths.map((path) => {
                const updated = store(
                    path,
                    binding,
                    initialized && id === target ? path.value : undefined,
                );
                return revisitCallbacks(updated, binding);
            });
        }
    };
    const found = new Map();
    let recordInvocation;
    let inspectingYieldEffects = false;
    const timeouts = { yield: 100, small: 200, long: 1000, huge: 10000 }; // harness/atomicsHelper.js
    const timeoutEstimate = (node, path) =>
        node.kind === "Member" &&
        !node.computed &&
        node.object?.kind === "Member" &&
        node.object.property?.value === "timeouts" &&
        node.object.object?.kind === "Member" &&
        node.object.object.property?.value === "agent" &&
        read(node.object.object.object, path) === "host" &&
        Object.hasOwn(timeouts, node.property?.value)
            ? timeouts[node.property.value]
            : undefined;
    const constant = (node, path) => {
        if (!node) return undefined;
        if (node.kind === "Identifier") {
            const value = read(node, path);
            if (value?.kind === "Literal") return constant(value, path);
            return undefined;
        }
        const estimate = timeoutEstimate(node, path);
        if (estimate !== undefined) return estimate;
        if (node.kind === "Literal" && typeof node.value === "number")
            return node.value;
        if (node.kind === "Template") {
            let text = node.quasis[0];
            for (let i = 0; i < node.expressions.length; i++) {
                const value = constant(node.expressions[i], path);
                if (value === undefined || node.quasis[i + 1] === undefined)
                    return undefined;
                text += String(value) + node.quasis[i + 1];
            }
            return text;
        }
        if (node.kind === "Literal" && typeof node.value === "string")
            return node.value;
        if (node.kind === "Binary" && ["+", "-", "*"].includes(node.operator)) {
            const left = constant(node.left, path),
                right = constant(node.right, path);
            return left === undefined || right === undefined
                ? undefined
                : node.operator === "+"
                  ? left + right
                  : node.operator === "-"
                    ? left - right
                    : left * right;
        }
        return undefined;
    };
    const objectResults = new Set([
        "ObjectLiteral",
        "ArrayLiteral",
        "RegExpLiteral",
        "ClassExpression",
    ]);
    const resultOf = (node, path, live) => {
        if (node.kind === "Unary" && node.operator === "void")
            return undefinedValue;
        if (node.kind === "This" && live.topLevelThis)
            return moduleEntry
                ? { kind: "Literal", value: undefined, span: node.span }
                : "root";
        if (node.kind === "Literal") return node;
        if (node.kind === "FunctionExpression")
            return closure(node, path, live.instance);
        if (objectResults.has(node.kind)) return { kind: "object" };
        if (node.kind !== "Identifier") {
            const value = constant(node, path);
            if (value !== undefined)
                return {
                    kind: "Literal",
                    value,
                    span: node.span,
                    folded: true,
                    estimated: timeoutEstimate(node, path) !== undefined,
                };
        }
        return read(node, path) ?? { kind: "unknown" };
    };
    const truthy = ({ value }) => {
        if (value.kind === "unknown") return;
        return value.kind !== "Literal" || !!value.value;
    };
    // An assignment or branch yields the value already evaluated on each
    // path. Reading its operands again could observe a different globalThis.
    const logical = (node) =>
        node.kind === "Binary" && ["&&", "||", "??"].includes(node.operator);
    const logicalMemberAssignment = (node) =>
        node.kind === "Assignment" &&
        node.left.kind === "Member" &&
        !qualifiedName(node.left) &&
        ["&&=", "||=", "??="].includes(node.operator);
    const negation = (node) => node.kind === "Unary" && node.operator === "!";
    const patternAssignment = (node) =>
        node.kind === "Assignment" &&
        node.operator === "=" &&
        (node.left.kind === "ArrayPattern" ||
            node.left.kind === "ObjectPattern");
    const canResumeRead = (path, binding) =>
        path.deferredReads?.has(bindingKey(path, binding));
    const indexedInput = (node, path) =>
        node.kind === "Member" &&
        node.object.kind === "Identifier" &&
        !!read(node.object, path)?.items;
    const visitOwnData = (node, live, otherwise) => {
        if (node.kind !== "Member" || node.property.kind !== "Literal")
            return false;
        const [data, other] = split(live, (path) => {
            const value = ownDataMember(node, path);
            return value?.kind === "Literal" || !!value?.items;
        });
        if (!data.paths.length) return false;
        const { binding, qualified, rootBinding } = dataOwner(node.object);
        data.paths = data.paths.map((path) => {
            if (binding) observe(path, binding, undefined, true);
            if (qualified && rootBinding)
                observe(path, rootBinding, undefined, true);
            // An array leaf stays an object, but its slots may escape.
            return { ...path, value: reference(ownDataMember(node, path)) };
        });
        if (other.paths.length) otherwise(node, other);
        live.paths = data.paths;
        merge(live, other.paths);
        return true;
    };
    const evaluate = (node, live) => {
        if (node.kind === "Binary" && node.operator === ",") {
            evaluate(node.left, live);
            return evaluate(node.right, live);
        }
        if (visitOwnData(node, live, evaluate)) return;
        if (node.kind === "Member" && patternAssignment(node.object)) {
            evaluate(node.object, live);
            const [indexed, other] = split(live, (path) => !!path.value?.items);
            if (indexed.paths.length) readIndex(node, indexed, true);
            if (other.paths.length) {
                save(other, (path) => path.value);
                evaluate(node.property, other);
                restore(other, (path, input) => {
                    const value =
                        path.value?.kind === "Literal"
                            ? input?.fields?.get(String(path.value.value))
                            : undefined;
                    if (value) return { ...path, value: reference(value) };
                    return {
                        ...escape(path, input, live.instance),
                        value: { kind: "unknown" },
                    };
                });
                mayThrow(other);
            }
            live.paths = indexed.paths;
            merge(live, other.paths);
            return;
        }
        if (node.kind === "Member" && node.object.kind === "Identifier") {
            const [indexed, other] = split(live, (path) =>
                indexedInput(node, path),
            );
            if (indexed.paths.length) {
                readIndex(node, indexed);
                if (other.paths.length) evaluate(node, other);
                live.paths = indexed.paths;
                merge(live, other.paths);
                return;
            }
        }
        // Function creation produces a value. Its defaults and body run
        // only after the caller has finished evaluating the arguments.
        if (node.kind !== "FunctionExpression") visit(node, live);
        // An actual GetValue in the TDZ cannot complete a pending store.
        // Pattern binding identifiers visited as syntax are not reads.
        if (node.kind === "Identifier" && !bound.withChains.has(node)) {
            const binding = bound.bindings.get(node);
            if (hasTDZ(binding))
                live.paths = live.paths.filter(
                    (path) =>
                        load(path, binding) !== null ||
                        (live.allowUncertainRead &&
                            canResumeRead(path, binding)),
                );
        }
        if (
            node.kind === "Conditional" ||
            node.kind === "New" ||
            (node.kind === "Binary" && node.operator === "+") ||
            negation(node) ||
            logical(node) ||
            logicalMemberAssignment(node) ||
            (node.kind === "Assignment" && node.operator === "=")
        )
            return;
        live.paths = live.paths.map((path) => ({
            ...path,
            value: resultOf(node, path, live),
        }));
    };
    // Keep abrupt completions out of the next statement. Each construct
    // consumes its own exits and forwards the rest, unwinding temporaries
    // (including pending stores) to the depth at which it was entered.
    const frame = (live) => ({
        ...live,
        exits: new Map(),
        depth: live.paths[0]?.saved.length,
    });
    const leave = (live, reason, paths = live.paths) => {
        if (!live.exits || !paths.length) return;
        if (!live.exits.has(reason)) live.exits.set(reason, { paths: [] });
        merge(
            live.exits.get(reason),
            paths.map(({ value, saved, ...path }) => ({
                ...path,
                // Keep a callable return alive until finalizers complete.
                value:
                    reason === "Return" && callable(value) ? value : undefined,
                saved: saved.slice(0, live.depth),
            })),
        );
    };
    const mayThrow = (live, paths) => leave(live, "Throw", paths);
    const visitAddition = (node, live) => {
        evaluate(node.left, live);
        save(live, (path) => path.value);
        evaluate(node.right, live);
        const throwing = [];
        restore(live, (path, left) => {
            const right = path.value;
            if (left.kind !== "Literal" || right.kind !== "Literal") {
                // ToPrimitive can run user code or yield a Symbol.
                throwing.push(path);
                return { ...path, value: { kind: "unknown" } };
            }
            // String concatenation accepts BigInt. Numeric addition must
            // have two BigInts or two operands that convert to Number.
            const a = left.value;
            const b = right.value;
            if (
                typeof a !== "string" &&
                typeof b !== "string" &&
                (typeof a === "bigint") !== (typeof b === "bigint")
            ) {
                throwing.push(path);
                return;
            }
            return {
                ...path,
                value: { kind: "Literal", value: a + b, folded: true },
            };
        });
        live.paths = live.paths.filter(Boolean);
        mayThrow(live, throwing);
    };
    const take = (inner, reason) => {
        const paths = inner.exits.get(reason)?.paths ?? [];
        inner.exits.delete(reason);
        return paths;
    };
    const finish = (live, inner) => {
        live.paths = inner.paths;
        for (const [reason, group] of inner.exits)
            leave(live, reason, group.paths);
    };
    const throwingOperations = new Set([
        "Member",
        "property", // individual optional chain links
        "call",
        "TaggedTemplate",
        "SpreadElement",
        "Await",
        "Update",
        "Assignment",
    ]);
    // Mark pending lexical initializers (null) and install hoisted functions.
    // A direct switch match and a fallthrough can see different TDZs.
    const enter = (node, live, functions = bound.scopeFunctions.get(node)) => {
        const lexical = bound.lexicalScopes.get(node);
        if (!lexical?.length && !functions?.length) return;
        live.paths = live.paths.map((path) => {
            path = activate(path, lexical ?? []);
            for (const binding of lexical ?? [])
                path.bindings.set(bindingKey(path, binding), null);
            for (const { declaration } of functions ?? []) {
                const binding = bound.bindings.get(declaration.id);
                path = store(
                    path,
                    binding,
                    closure(declaration, path, live.instance),
                );
            }
            return path;
        });
    };
    const visitSwitch = (node, live) => {
        evaluate(node.discriminant, live);
        enter(node, live);
        // Only unmatched paths evaluate the next test. Default is a
        // fallback even if there are more tests after it.
        let unmatched = { ...live };
        save(unmatched, (path) => path.value);
        const entries = new Map();
        let fallback;
        for (const clause of node.cases) {
            if (!clause.test) {
                fallback = clause;
                continue;
            }
            evaluate(clause.test, unmatched);
            const [match, miss] = split(unmatched, ({ saved, value }) => {
                const key = saved.at(-1);
                if (key.kind === "Literal" && value.kind === "Literal")
                    return key.value === value.value;
                if (key.kind === "unknown" || value.kind === "unknown") return;
                // A constructor can return an existing object. Its result
                // is still truthy and cannot match a primitive.
                if (
                    key !== value &&
                    key.kind !== "Literal" &&
                    value.kind !== "Literal" &&
                    (key.kind === "constructed" || value.kind === "constructed")
                )
                    return;
                return reference(key) === reference(value);
            });
            entries.set(clause, match);
            unmatched = miss;
        }
        entries.set(fallback, unmatched);
        for (const entry of entries.values()) restore(entry, (path) => path);

        // Visit each body once, joining direct matches with fallthrough.
        const body = frame(live);
        body.paths = [];
        for (const clause of node.cases) {
            const { paths } = entries.get(clause);
            merge(body, paths);
            visit(clause.body, body);
        }
        if (!fallback) merge(body, unmatched.paths);
        merge(body, take(body, "Break"));
        finish(live, body);
    };
    const iteration = (node, loop, labels) => {
        visit(node.body, loop);
        merge(loop, take(loop, "Continue"));
        for (const label of labels)
            merge(loop, take(loop, "Continue " + label));
    };
    // Keep small concrete loops exact. For an unbounded sequence of folded
    // results, run the test again with an unknown value so both a further
    // iteration and an exit remain possible. A stable true test stays true.
    const loopBudget = 16;
    const maxYieldEffectStringLength = 4096;
    const loopHead = (instance) => {
        const seen = new Set();
        const constants = new Map();
        const initialWidths = new Map();
        let firstHead = true;
        const widen = (binding, value, forgotten, depth = 0) => {
            // A retained arguments object or rest array can carry the
            // changing folded value around the back edge.
            const slot = binding.binding ?? binding;
            if (contents(value)) {
                const width = value.items?.length ?? value.fields.size;
                const widths = initialWidths.get(slot) ?? [];
                if (firstHead || widths[depth] === undefined) {
                    widths[depth] = Math.max(widths[depth] ?? 0, width);
                    initialWidths.set(slot, widths);
                }
                if (
                    depth >= loopBudget ||
                    width > Math.max(loopBudget, widths[depth] ?? 0)
                ) {
                    forgotten.add(value);
                    return reference(value);
                }
            }
            const nested = (item) => widen(binding, item, forgotten, depth + 1);
            if (value?.items)
                return { ...value, items: value.items.map(nested) };
            if (value?.fields) {
                const fields = new Map();
                for (const [key, item] of value.fields)
                    fields.set(key, nested(item));
                return { ...value, fields };
            }
            if (!value?.folded) return value;
            if (
                inspectingYieldEffects &&
                typeof value.value === "string" &&
                value.value.length > maxYieldEffectStringLength
            )
                return { kind: "unknown" };
            if (!constants.has(slot)) constants.set(slot, new Set());
            const values = constants.get(slot);
            if (values.size >= loopBudget && !values.has(value.value))
                return { kind: "unknown" };
            values.add(value.value);
            return value;
        };
        return (paths) => {
            const fresh = [];
            for (const path of paths) {
                let head = compact(
                    { ...path, value: undefined },
                    Math.max(loopBudget, bound.functions.length),
                );
                const forgotten = new Set();
                for (const name of tracked)
                    head[name] = widen(name, head[name], forgotten);
                head.detached = widen("detached", head.detached, forgotten);
                for (const [binding, value] of head.bindings)
                    head.bindings.set(
                        binding,
                        widen(binding, value, forgotten),
                    );
                for (const value of forgotten)
                    head = escape(head, value, instance);
                const key = pathKey(head);
                if (seen.has(key)) continue;
                seen.add(key);
                fresh.push(head);
            }
            firstHead = false;
            return fresh;
        };
    };
    const unknownSpread = { kind: "spread" };
    const arrayHole = { kind: "hole" };
    const resolveHole = (path, value, index) => {
        if (value !== arrayHole) return value;
        observing?.reads.add("arrayIndexes");
        return path.arrayIndexes === "unknown" ||
            path.arrayIndexes?.has(String(index))
            ? { kind: "unknown" }
            : undefinedValue;
    };
    const sequence = (items) =>
        aggregate({ items, spread: items.indexOf(unknownSpread) });
    // When the consumer can access untracked properties, keep the same
    // callback coverage as for ordinary array and object literals.
    const forgetContents = (path, instance) => {
        if (!contents(path.value)) return path;
        path = escape(path, path.value, instance);
        return { ...path, value: reference(path.value) };
    };
    const readInput = (path, binding) => {
        const slot = globalSlot(binding);
        return slot ? path[slot] : load(path, binding);
    };
    const updateOwnShape = (value, opaque, edit) => {
        if (!edit) return opaque;
        if (
            value?.items &&
            value.spread < 0 &&
            /^(0|[1-9]\d*)$/.test(edit.name) &&
            Object.hasOwn(value.items, edit.name) &&
            value.items[edit.name] !== arrayHole
        ) {
            // A mapped arguments slot writes the parameter cell instead.
            if (
                value.items[edit.name]?.kind === "mapped" ||
                value.items[edit.name] === edit.value
            )
                return value;
            const items = value.items.slice();
            items[edit.name] = edit.value;
            return { ...value, items };
        }
        if (value?.fields?.has(edit.name)) {
            if (value.fields.get(edit.name) === edit.value) return value;
            const fields = new Map(value.fields);
            fields.set(edit.name, edit.value);
            return { ...value, fields };
        }
        return opaque;
    };
    const invalidateShape = (value, opaque, edit) => {
        if (reference(value) === opaque)
            return updateOwnShape(value, opaque, edit);
        if (value?.items) {
            const items = value.items.map((item) =>
                invalidateShape(item, opaque, edit),
            );
            if (items.some((item, index) => item !== value.items[index]))
                return { ...value, items };
        }
        if (value?.fields) {
            const fields = new Map();
            let changed = false;
            for (const [name, item] of value.fields) {
                const next = invalidateShape(item, opaque, edit);
                fields.set(name, next);
                changed ||= next !== item;
            }
            if (changed) return { ...value, fields };
        }
        return value;
    };
    const invalidateSavedReceivers = (path, opaque, edit) => ({
        ...path,
        saved: path.saved.map((value) => invalidateShape(value, opaque, edit)),
        caller:
            path.caller && invalidateSavedReceivers(path.caller, opaque, edit),
    });
    const invalidateMutation = (path, receiver, instance, edit) => {
        const opaque = reference(receiver);
        if (opaque?.kind !== "object" && opaque?.kind !== "constructed")
            return path;
        const mapped = edit && receiver.items?.[edit.name];
        if (mapped?.kind === "mapped") {
            const bindings = new Map(path.bindings);
            bindings.set(mapped.cell, edit.value);
            observePrefixWrite(path, mapped.cell);
            return revisitCallbacks(
                { ...path, bindings },
                undefined,
                mapped.cell,
            );
        }
        if (
            contents(receiver) &&
            !contents(updateOwnShape(receiver, opaque, edit))
        )
            path = escape(path, receiver, instance, false);
        const changed = new Set();
        const next = invalidateSavedReceivers(path, opaque, edit);
        for (const name of [...tracked, "detached"]) {
            next[name] = invalidateShape(path[name], opaque, edit);
            if (next[name] !== path[name])
                changed.add(name === "detached" ? "globalThis" : name);
        }
        next.value = invalidateShape(path.value, opaque, edit);
        next.bindings = new Map();
        for (const [cell, value] of path.bindings) {
            const replacement = invalidateShape(value, opaque, edit);
            next.bindings.set(cell, replacement);
            if (replacement !== value) {
                changed.add(cell);
                observePrefixWrite(path, cell);
            }
        }
        path = next;
        for (const key of changed)
            path = revisitCallbacks(path, undefined, key);
        return path;
    };
    const exposeList = (path, binding, input, instance, mayMutate = false) => {
        path = escape(path, input, instance);
        const opaque = reference(input);
        const stillBound = readInput(path, binding) === input;
        if (stillBound) path = store(path, binding, opaque);
        // A computed property may have saved this receiver before the write.
        if (mayMutate) path = invalidateSavedReceivers(path, opaque);
        return stillBound ? revisitCallbacks(path, binding) : path;
    };
    const iteratorWrite = (path, slot, key, value) => {
        if (!slot) return path;
        const previousIndexes = path.arrayIndexes;
        // Either prototype may supply an inherited value for an array hole.
        const literal = key?.kind === "Literal";
        if (slot !== "stringIterator" && key !== "Symbol.iterator") {
            if (!literal) path = { ...path, arrayIndexes: "unknown" };
            else if (
                path.arrayIndexes !== "unknown" &&
                /^(0|[1-9]\d*)$/.test(String(key.value))
            )
                path = {
                    ...path,
                    arrayIndexes: new Set([
                        ...(path.arrayIndexes ?? []),
                        String(key.value),
                    ]),
                };
        }
        if (path.arrayIndexes !== previousIndexes)
            path = revisitCallbacks(path, undefined, "arrayIndexes");
        if (slot === "objectPrototype" || literal) return path;
        // A computed key may alias @@iterator. A definite store of a
        // primitive to that key makes acquisition fail, even for [].
        const invalid = key === "Symbol.iterator" && value?.kind === "Literal";
        return { ...path, [slot]: invalid ? "invalid" : "unknown" };
    };
    // GetIterator runs after evaluating the operand but before any later
    // argument or binding. Only flatten an intact intrinsic iterator.
    const prepareIterable = (live, consume = true) => {
        const throwing = [];
        live.paths = live.paths.flatMap((path) => {
            const { value } = path;
            const string =
                value.kind === "Literal" && typeof value.value === "string";
            const iterator = value.items
                ? value.argumentsObject
                    ? undefined
                    : path.arrayIterator
                : string
                  ? path.stringIterator
                  : "unknown";
            if (iterator) {
                throwing.push(path);
                if (
                    iterator === "invalid" ||
                    (value.kind === "Literal" && !string)
                )
                    return [];
                if (string) return { ...path, value: { kind: "unknown" } };
                return forgetContents(path, live.instance);
            }
            if (value.items) {
                if (!consume || !value.items.includes(arrayHole)) return path;
                return {
                    ...path,
                    value: {
                        ...value,
                        items: value.items.map((item, index) =>
                            resolveHole(path, item, index),
                        ),
                    },
                };
            }
            const items = Array.from(value.value, (value) => ({
                kind: "Literal",
                value,
            }));
            return { ...path, value: sequence(items) };
        });
        mayThrow(live, throwing);
    };
    const itemAt = (input, i) =>
        !input.items || (input.spread >= 0 && i >= input.spread)
            ? { kind: "unknown" }
            : (input.items[i] ?? undefinedValue);
    const restFrom = (input, i) => {
        if (!input.items) return sequence([unknownSpread]);
        if (input.spread < 0) return sequence(input.items.slice(i));
        // The uncertain suffix has already been inspected for callbacks.
        return sequence([...input.items.slice(i, input.spread), unknownSpread]);
    };
    const argumentsObject = (fn, path, args) => {
        const input = restFrom(args, 0);
        const node = fn.declaration;
        // Only simple sloppy parameters alias supplied argument slots.
        // As in the binder, the last duplicate name owns the mapping.
        if (
            !fn.strict &&
            !node.rest &&
            !node.defaults?.some(Boolean) &&
            node.parameters.every((p) => p.kind === "Identifier")
        ) {
            const last = new Map(fn.parameters.map((p) => [p.name, p]));
            for (const parameter of last.values()) {
                const i = parameter.index;
                if (i < input.items.length && input.items[i] !== unknownSpread)
                    input.items[i] = {
                        kind: "mapped",
                        cell: bindingKey(path, parameter),
                    };
            }
        }
        return { ...input, argumentsObject: true };
    };
    const resolveItem = (path, value, index) => {
        if (value?.kind !== "mapped") return resolveHole(path, value, index);
        observe(path, value.cell.binding, value.cell);
        return path.bindings.get(value.cell) ?? { kind: "unknown" };
    };
    const listLength = (input) =>
        input.spread < 0
            ? { kind: "Literal", value: input.items.length }
            : { kind: "unknown" };
    // The arguments object and a rest array start private to their binding.
    // Read own slots at the point of use, so calls retain their arguments,
    // order and multiplicity. A general use of the binding loses this view.
    const readIndex = (node, live, evaluatedReceiver = false) => {
        const throwing = [];
        const binding = evaluatedReceiver
            ? undefined
            : bound.bindings.get(node.object);
        save(live, (path) => {
            if (!binding) return path.value;
            observe(path, binding, undefined, true);
            return readInput(path, binding);
        });
        evaluate(node.property, live);
        restore(live, (path, input) => {
            if (!input?.items) {
                throwing.push(path);
                return { ...path, value: { kind: "unknown" } };
            }
            const name =
                path.value.kind === "Literal" ? String(path.value.value) : null;
            if (name === "length") {
                return { ...path, value: listLength(input) };
            }
            // An untracked method receives the entire list as its receiver.
            if (name === null || !/^(0|[1-9]\d*)$/.test(name)) {
                throwing.push(path);
                path = binding
                    ? exposeList(path, binding, input, live.instance, true)
                    : escape(path, input, live.instance);
                return { ...path, value: { kind: "unknown" } };
            }
            if (
                (input.spread >= 0 && Number(name) >= input.spread) ||
                !Object.hasOwn(input.items, name) ||
                input.items[name] === unknownSpread
            ) {
                throwing.push(path);
                return { ...path, value: { kind: "unknown" } };
            }
            const value = resolveItem(path, input.items[name], name);
            return forgetContents({ ...path, value }, live.instance);
        });
        mayThrow(live, throwing);
    };
    // Keep one temporary per expression until the whole list is evaluated.
    // Spread lengths can differ by path. Never evaluate an element twice.
    const evaluateList = (nodes, live) => {
        for (const node of nodes) {
            if (!node) {
                save(live, () => arrayHole);
                continue;
            }
            if (node.kind === "SpreadElement") {
                evaluateInput(node.argument, live);
                prepareIterable(live);
                // Record the values already obtained from the iterator, not
                // a pending reference to the source array.
                save(live, (path) => {
                    const { value } = path;
                    return value.items
                        ? sequence(
                              value.items.map((item, index) =>
                                  resolveItem(path, item, index),
                              ),
                          )
                        : value;
                });
            } else {
                evaluateInput(node, live);
                save(live, (path) => path.value);
            }
        }
        live.paths = live.paths.map(({ saved, ...path }) => {
            const start = saved.length - nodes.length;
            const items = saved
                .slice(start)
                .flatMap((value, i) =>
                    nodes[i]?.kind === "SpreadElement"
                        ? (value.items ?? [unknownSpread])
                        : [value],
                );
            return {
                ...path,
                saved: saved.slice(0, start),
                value: sequence(items),
            };
        });
    };
    // Only data without callbacks or unknown property definitions can be
    // retained in a local binding. An opaque read discards its shape.
    const simpleData = (node) => {
        if (node.kind === "Literal") return true;
        if (node.kind === "ArrayLiteral")
            return node.elements.every((item) => !item || simpleData(item));
        return (
            node.kind === "ObjectLiteral" &&
            node.properties.every(
                (p) =>
                    !p.spread &&
                    !p.computed &&
                    !p.prototype &&
                    !p.accessor &&
                    simpleData(p.value),
            )
        );
    };
    const evaluateInput = (node, live) => {
        if (node.kind === "ArrayLiteral")
            return evaluateList(node.elements, live);
        if (
            node.kind === "ObjectLiteral" &&
            node.properties.every(
                (p) => !p.spread && !p.computed && !p.prototype && !p.accessor,
            )
        ) {
            evaluateList(
                node.properties.map((p) => p.value),
                live,
            );
            live.paths = live.paths.map((path) => {
                const fields = new Map();
                for (const [i, p] of node.properties.entries())
                    fields.set(String(p.key.value), path.value.items[i]);
                return { ...path, value: aggregate({ fields }) };
            });
            return;
        }
        evaluate(node, live);
    };
    const evaluateDestructuringInput = (node, live) => {
        if (node.kind !== "Identifier" && node.kind !== "Member")
            return evaluateInput(node, live);
        const select = node.kind === "Identifier" ? read : ownDataMember;
        const { binding, qualified, rootBinding } = dataOwner(node);
        const local =
            rootBinding?.kind === "local" &&
            rootBinding.owner === live.functionIndex;
        const [known, other] = split(
            live,
            (path) =>
                (!path.deferredReads || !!observing || local) &&
                !!contents(select(node, path)),
        );
        if (!known.paths.length) return evaluateInput(node, live);
        // Destructuring reads particular slots. Keep their contents and
        // revisit deferred reads when a retained slot is later changed.
        known.paths = known.paths.map((path) => {
            if (binding) observe(path, binding, undefined, true);
            if (qualified && rootBinding)
                observe(path, rootBinding, undefined, true);
            return { ...path, value: select(node, path) };
        });
        if (other.paths.length) evaluateInput(node, other);
        live.paths = known.paths;
        merge(live, other.paths);
    };
    const bindPattern = (body, parameter, select, init, rest = false) => {
        if (!body.paths.length) return;
        const member = parameter.kind === "Member";
        const incoming = body.paths[0].saved.length;
        if (member) {
            save(body, select);
            captureMemberWrite(parameter, body, true);
        }
        body.paths = body.paths.map((path) => ({
            ...path,
            value: member ? path.saved[incoming] : select(path),
        }));
        if (init) {
            body.parameterExpressions = true;
            const [supplied, fallback] = split(body, ({ value }) => {
                if (value.kind === "unknown") return;
                return value.kind !== "Literal" || value.value !== undefined;
            });
            if (
                parameter.kind === "ArrayPattern" ||
                parameter.kind === "ObjectPattern"
            )
                evaluateDestructuringInput(init, fallback);
            else evaluateInput(init, fallback);
            body.paths = supplied.paths;
            merge(body, fallback.paths);
        }
        if (member) {
            if (!qualifiedName(parameter))
                body.paths = body.paths.map((path) =>
                    escape(path, path.value, body.instance),
                );
            mayThrow(body);
            commitMemberWrite(parameter, body, "assign");
            restore(body, (path) => path);
            return;
        }
        if (parameter.kind === "Identifier") {
            if (!rest)
                body.paths = body.paths.map((path) =>
                    forgetContents(path, body.instance),
                );
            if (body.assignmentPattern) assignIdentifier(parameter, body);
            else writeBinding(parameter, body);
            return;
        }
        // A nested default may call another function or fork the path.
        // Suspend the input while binding each leaf, in specification order.
        const depth = body.paths[0]?.saved.length;
        const input = (path) => path.saved[depth];
        if (parameter.kind === "ArrayPattern") {
            prepareIterable(body, false);
            body.paths = body.paths.map((path) =>
                escapeSuffix(path, path.value, body.instance),
            );
            save(body, (path) => path.value);
            for (const [i, element] of parameter.elements.entries())
                if (element)
                    bindPattern(
                        body,
                        element.id,
                        (path) => resolveItem(path, itemAt(input(path), i), i),
                        element.init,
                    );
            if (parameter.rest)
                bindPattern(
                    body,
                    parameter.rest,
                    (path) => {
                        const start = parameter.elements.length;
                        const rest = restFrom(input(path), start);
                        return {
                            ...rest,
                            items: rest.items.map((item, index) =>
                                resolveItem(path, item, start + index),
                            ),
                        };
                    },
                    undefined,
                    true,
                );
        } else {
            mayThrow(
                body,
                body.paths.filter((p) => !p.value.fields),
            );
            body.paths = body.paths.filter(
                ({ value }) => value.kind !== "Literal" || value.value != null,
            );
            body.paths = body.paths.map((path) =>
                path.value.items ? forgetContents(path, body.instance) : path,
            );
            save(body, (path) => path.value);
            for (const { key, computed, value } of parameter.properties) {
                if (computed) {
                    body.parameterExpressions = true;
                    evaluate(key, body);
                    mayThrow(
                        body,
                        body.paths.filter((p) => p.value.kind !== "Literal"),
                    );
                    body.paths = body.paths.map((path) =>
                        path.value.kind === "Literal"
                            ? path
                            : escape(path, input(path), body.instance),
                    );
                }
                // Rest excludes the actual keys, even if later defaults
                // change the bindings used to compute them.
                const name = (path) => (computed ? path.value : key);
                // Only own data properties are known. An inherited read
                // can supply a value or invoke a throwing getter.
                const own = (path) => {
                    const property = name(path);
                    if (property.kind === "Literal")
                        return input(path).fields?.get(String(property.value));
                };
                mayThrow(
                    body,
                    body.paths.filter((path) => !own(path)),
                );
                if (parameter.rest) save(body, name);
                bindPattern(
                    body,
                    value.id,
                    (path) => own(path) ?? { kind: "unknown" },
                    value.init,
                );
            }
            if (parameter.rest)
                bindPattern(body, parameter.rest, (path) => {
                    const fields = new Map(input(path).fields);
                    for (const key of path.saved.slice(depth + 1))
                        if (key.kind === "Literal")
                            fields.delete(String(key.value));
                    return aggregate({ fields });
                });
        }
        body.paths = body.paths.map((path) => ({
            ...path,
            saved: path.saved.slice(0, depth),
        }));
    };
    // Arguments have already been evaluated. The callee uses its closure's
    // cells and a private stack of temporaries and abrupt completions.
    const active = new Map();
    const visitFunction = (
        target,
        caller,
        instance,
        args = sequence([unknownSpread]),
        construct = false,
        thisValue,
    ) => {
        const { node, captures } = target;
        const opaque = { normal: [caller], thrown: [caller] };
        const fn = bound.functionNodes.get(node);
        if (!fn || active.has(node)) return opaque;
        active.set(node, target);
        const deferred = node.async || node.generator;
        let deferredReads = caller.deferredReads;
        if (deferred) {
            deferredReads = new Set(deferredReads);
            for (const [cell, value] of caller.bindings)
                if (value === null) deferredReads.add(cell);
        }
        let receiver = fn;
        while (receiver?.declaration.arrow) receiver = receiver.parent;
        let path = activate(
            {
                ...caller,
                caller,
                cells: captures,
                callbacks: deferred ? undefined : caller.callbacks,
                deferredReads,
                // All actuals are roots, including those not yet bound. A
                // nested call in a default can compact the current path.
                saved: args.items,
                value: undefined,
            },
            fn.locals.filter((binding) => !binding.lexical),
        );
        if (!node.arrow && thisValue)
            path = store(
                activate(path, [receiverBinding]),
                receiverBinding,
                thisValue,
            );
        if (fn.self) path = store(path, fn.self, target);
        if (fn.argumentsBinding)
            path = store(
                path,
                fn.argumentsBinding,
                argumentsObject(fn, path, args),
            );
        // Initializers can read earlier parameters. Later parameters are
        // still in the temporal dead zone even if an argument was supplied.
        for (const binding of fn.locals)
            if (binding.kind === "parameter")
                path.bindings.set(bindingKey(path, binding), null);
        const body = frame({
            paths: [path],
            topLevelThis: !receiver,
            instance,
            construct,
            functionIndex: fn.index,
        });
        for (const [i, parameter] of node.parameters.entries())
            bindPattern(
                body,
                parameter,
                () => itemAt(args, i),
                node.defaults?.[i],
            );
        if (node.rest)
            bindPattern(
                body,
                node.rest,
                () => restFrom(args, node.parameters.length),
                undefined,
                true,
            );
        if (body.parameterExpressions) {
            // The binder reuses parameter slots for var-scoped declarations.
            // Copy just those slots before hoisting. Closures created during
            // initialization retain the original parameter cells.
            const { vars, bodyFunctions } = collectDeclarations(
                node.body.body,
                "var",
            );
            const names = new Set(vars.map((id) => id.name));
            for (const declaration of bodyFunctions)
                names.add(declaration.id.name);
            const reused = fn.locals.filter(
                (binding) =>
                    binding.kind === "parameter" && names.has(binding.name),
            );
            if (reused.length)
                body.paths = body.paths.map((path) =>
                    activate(path, reused, true),
                );
        }
        enter(node.body, body, fn.declarations);
        visit(node.body.body, body);
        const returned = take(body, "Return");
        const completed = construct
            ? returned
            : returned.map((path) => escape(path, path.value, instance));
        active.delete(node);
        // Inspect deferred bodies for sources, without committing their
        // speculative writes as synchronous effects.
        if (deferred) return opaque;
        const resume = (result, value) =>
            compact({
                ...result,
                caller: result.caller.caller,
                cells: result.caller.cells,
                saved: result.caller.saved,
                deferredReads: result.caller.deferredReads,
                value,
            });
        return {
            normal: [
                ...body.paths.map((path) => resume(path)),
                ...completed.map((path) =>
                    resume(path, construct ? path.value : undefined),
                ),
            ],
            thrown: take(body, "Throw").map((path) => resume(path)),
        };
    };
    // Unknown code may call a callback now or after a captured binding
    // changes. Remember which bindings the callback actually read, including
    // reads stopped by the TDZ. A retry is still the same potential call.
    let observing;
    const observePrefixWrite = (path, cell) => {
        if (!path.asyncInvocation?.suspended && observing?.bindings.has(cell))
            observing.prefixReads?.add(cell);
    };
    const observe = (path, binding, cell, mutableContents = false) => {
        if (!observing) return;
        const slot = globalSlot(binding);
        const key = slot ?? cell ?? bindingKey(path, binding);
        if (observing.prefixReads && !path.asyncInvocation?.suspended) {
            if (observing.bindings.has(key)) observing.prefixReads.add(key);
            return;
        }
        if (mutableContents && slot) {
            observing.reads.add(key);
            return;
        }
        if (
            observing.bindings.has(key) &&
            (mutableContents ||
                binding.mutable !== false ||
                observing.bindings.get(key) === null)
        )
            observing.reads.add(key);
    };
    const escape = (
        path,
        fn,
        instance,
        mayChangePrototype = true,
        ancestors,
        inspect,
    ) => {
        // Unknown code with access to a prototype can replace its iterator.
        if (prototypeSlots.has(fn))
            return mayChangePrototype
                ? iteratorWrite(path, prototypeSlots.get(fn))
                : path;
        const children = contents(fn);
        if (children) {
            // A mapped arguments cell can point back into its container.
            ancestors ??= new Set();
            if (ancestors.has(fn)) return path;
            ancestors.add(fn);
            for (const item of children)
                path = escape(
                    path,
                    resolveItem(path, item),
                    instance,
                    mayChangePrototype,
                    ancestors,
                    inspect,
                );
            ancestors.delete(fn);
        }
        return observeInvocation(
            path,
            fn,
            instance,
            undefined,
            undefined,
            false,
            inspect,
        );
    };
    const asyncSlots = [
        ...tracked,
        "detached",
        "arrayIterator",
        "stringIterator",
        "arrayIndexes",
    ];
    const asyncGlobals = new WeakMap();
    const referencedGlobals = (node) => {
        if (!asyncGlobals.has(node)) {
            const bindings = new Set();
            const visit = (part) => {
                if (!part || typeof part !== "object") return;
                const binding = bound.bindings.get(part);
                if (
                    binding?.kind === "global" ||
                    binding?.kind === "globalProperty"
                )
                    bindings.add(binding);
                for (const [name, child] of Object.entries(part))
                    if (name !== "span") visit(child);
            };
            visit(node);
            asyncGlobals.set(node, bindings);
        }
        return asyncGlobals.get(node);
    };
    const captureAsyncPrefix = (path, fn, args) => {
        const bindings = new Map();
        const visited = new Set();
        const retain = (value) => {
            if (!value || visited.has(value)) return;
            visited.add(value);
            if (callable(value)) {
                const cells = [
                    ...value.captures.values(),
                    ...[...referencedGlobals(value.node)].map((binding) =>
                        bindingKey(path, binding),
                    ),
                ];
                for (const cell of cells) {
                    if (!path.bindings.has(cell)) continue;
                    const captured = path.bindings.get(cell);
                    bindings.set(cell, captured);
                    retain(captured);
                }
            }
            for (const item of contents(value) ?? []) retain(item);
        };
        retain(fn);
        retain(args);
        for (const name of asyncSlots) retain(path[name]);
        return {
            bindings,
            slots: Object.fromEntries(
                asyncSlots.map((name) => [name, path[name]]),
            ),
        };
    };
    const resumeAsync = (path) => {
        const invocation = path.asyncInvocation;
        if (!invocation || invocation.suspended) return path;
        const { prefix, latest } = invocation;
        const bindings = new Map(path.bindings);
        for (const cell of prefix.bindings.keys())
            if (!latest.bindings.has(cell)) bindings.delete(cell);
        for (const [cell, value] of latest.bindings)
            if (value !== prefix.bindings.get(cell) || !bindings.has(cell))
                bindings.set(cell, value);
        const resumed = {
            ...path,
            bindings,
            asyncInvocation: { ...invocation, suspended: true },
        };
        for (const name of asyncSlots)
            if (latest[name] !== prefix.slots[name])
                resumed[name] = latest[name];
        return resumed;
    };
    const mayExposeCallable = (path, value, visited) => {
        if (!value || value.kind === "Literal" || visited.has(value))
            return false;
        const children = contents(value);
        if (!children) return true;
        visited.add(value);
        for (const child of children)
            if (mayExposeCallable(path, resolveItem(path, child), visited))
                return true;
        return false;
    };
    const yieldedEffects = (path, fn, instance, completion) => {
        const cells = [...fn.captures.values()].filter((cell) =>
            contents(path.bindings.get(cell)),
        );
        const captured = cells.map((cell) =>
            reference(path.bindings.get(cell)),
        );
        if (!cells.length || !completion || fn.node.async || fn.node.generator)
            return captured;
        const affected = new Set();
        const next = loopHead(instance);
        next([{ ...path, callbacks: undefined }]);
        const ends = ({ normal, thrown }) => [...normal, ...thrown];
        const inspect = (before, after) => {
            cells.forEach((cell, index) => {
                if (
                    after.some(
                        (result) =>
                            result.bindings.get(cell) !==
                            before.bindings.get(cell),
                    )
                )
                    affected.add(captured[index]);
            });
        };
        let results = ends(completion);
        inspect(path, results);
        const outer = inspectingYieldEffects;
        inspectingYieldEffects = true;
        try {
            while (results.length && affected.size < captured.length) {
                const current = next(results);
                results = current.flatMap((state) => {
                    const after = ends(
                        visitFunction(fn, state, invocationId(fn, instance)),
                    );
                    inspect(state, after);
                    return after;
                });
            }
        } finally {
            inspectingYieldEffects = outer;
        }
        return affected;
    };
    const observeInvocation = (
        path,
        fn,
        instance,
        args,
        prefix,
        retry = false,
        inspect,
    ) => {
        // A recursive retry cannot collect fresh reads. Keep its existing
        // callback registration until the next independent notification.
        if (!callable(fn)) return path;
        if (active.has(fn.node)) {
            inspect?.(fn);
            return path;
        }
        const outer = observing;
        const outerRecord = recordInvocation;
        const reads = new Set();
        const prefixReads = prefix ? new Set() : undefined;
        const workers = prefix ? [] : undefined;
        observing = { bindings: path.bindings, reads, prefixReads };
        if (workers)
            recordInvocation = (site, source) => workers.push([site, source]);
        const invocation = invocationId(fn, instance, args);
        const input = prefix
            ? {
                  ...path,
                  ...prefix.slots,
                  bindings: prefix.bindings,
                  asyncInvocation: { prefix, latest: path },
              }
            : resumeAsync(path);
        const completion = visitFunction(
            fn,
            { ...input, callbacks: undefined },
            invocation,
            args,
        );
        observing = outer;
        recordInvocation = outerRecord;
        inspect?.(fn, completion);
        if (outer?.prefixReads && !path.asyncInvocation?.suspended)
            for (const cell of prefixReads ?? [])
                if (outer.bindings.has(cell)) outer.prefixReads.add(cell);
        if (outer)
            for (const read of reads)
                if (typeof read === "string" || outer.bindings.has(read)) {
                    outer.reads.add(read);
                    if (outer.prefixReads && !path.asyncInvocation?.suspended)
                        outer.prefixReads.add(read);
                }
        if (prefix && !retry)
            prefix = {
                ...prefix,
                bindings: new Map(
                    [...prefix.bindings].filter(([cell]) =>
                        prefixReads.has(cell),
                    ),
                ),
            };
        const id = invocationId(fn, instance, args, prefix);
        // Keep the evaluation identity bounded. Distinguish worker slots
        // using the prefix needed by this pending invocation.
        if (workers)
            for (const [site, source] of workers)
                retainSource([id, site], source);
        if (!reads.size && (!retry || !path.callbacks?.has(id))) return path;
        const callbacks = new Map(path.callbacks);
        if (reads.size)
            callbacks.set(id, { fn, instance, args, prefix, reads });
        else callbacks.delete(id);
        return { ...path, callbacks };
    };
    const invocationId = (fn, instance, args, prefix) => {
        const id = instance + "@" + fn.origin + ":" + fn.node.span.start;
        if (!args) return id;
        return (
            id +
            ":" +
            pathKey({
                cells: new Map(),
                saved: [],
                ...prefix?.slots,
                bindings: prefix?.bindings ?? new Map(),
                value: args,
            })
        );
    };
    const revisitCallbacks = (path, binding, observedKey) => {
        if (!path.callbacks) return path;
        const key =
            observedKey ?? globalSlot(binding) ?? bindingKey(path, binding);
        for (const {
            fn,
            instance,
            args,
            prefix,
            reads,
        } of path.callbacks.values())
            if (reads.has(key))
                path = observeInvocation(
                    path,
                    fn,
                    instance,
                    args,
                    prefix,
                    true,
                );
        return path;
    };
    // An unknown-length spread leaves every later position uncertain.
    // Don't lose callbacks by replacing that suffix with unknown values.
    const escapeSuffix = (path, input, instance) => {
        if (input.spread >= 0)
            for (const arg of input.items.slice(input.spread + 1))
                path = escape(path, arg, instance);
        return path;
    };
    // The extractor does not model arbitrary object properties or ordinary
    // call results. A callable passed out this way can still be invoked later.
    const visitEscaping = (node, live) => {
        if (!node) return;
        evaluate(node, live);
        live.paths = live.paths.map((path) =>
            escape(path, path.value, live.instance),
        );
    };
    const retainSource = (instance, source) => {
        if (recordInvocation) recordInvocation(instance, source);
        else found.set(JSON.stringify([instance, source]), source);
    };
    const recordSource = (instance, argument) => {
        // Replaying a yielded callback discovers writes only. Its caller
        // may invoke it once, so additional sources may be unreachable.
        if (inspectingYieldEffects) return;
        if (
            argument?.kind === "Literal" &&
            typeof argument.value === "string"
        ) {
            // A loop back edge or deferred callback may revisit this call.
            // Distinct invocations and distinct possible sources both count.
            retainSource(instance, argument.value);
        } else if (requireComplete) {
            const error = new Error(
                "Agent source is not a statically extractable string",
            );
            error.adapter = true;
            throw error;
        }
    };
    const visitCall = (node, live, optional = false) => {
        const construct = node.kind === "New";
        const { callee } = node;
        const forwarding =
            !construct &&
            callee.kind === "Member" &&
            (callee.property?.value === "call" ||
                callee.property?.value === "apply")
                ? callee.property.value
                : undefined;
        const method = !construct && !forwarding && callee.kind === "Member";
        if (method) save(live, (path) => read(callee.object, path));
        // Capture the receiver before evaluating thisArg or forwarded arguments.
        evaluate(forwarding ? callee.object : callee, live);
        if (forwarding)
            mayThrow(
                live,
                live.paths.filter((path) => !callable(path.value)),
            );
        const start =
            !construct &&
            callee.kind === "Member" &&
            callee.property?.value === "start" &&
            callee.object.kind === "Member" &&
            callee.object.property?.value === "agent";
        save(live, (path) =>
            start && read(callee.object.object, path) === "host"
                ? "start"
                : forwarding && !callable(path.value)
                  ? { kind: "unknown" }
                  : path.value,
        );
        // Save each argument as evaluated. A later argument can replace
        // the executor's binding, the constructor or the host itself.
        const spread = node.arguments.some((a) => a.kind === "SpreadElement");
        evaluateList(node.arguments, live);
        const instance = live.instance + "/" + node.span.start;
        const throwing = [];
        live.paths = live.paths.flatMap(({ saved, value: args, ...path }) => {
            const target = saved.at(-1);
            const receiver = method ? saved.at(-2) : undefined;
            path.saved = saved.slice(0, method ? -2 : -1);
            const first = itemAt(args, 0);
            let normal;
            if (callable(target)) {
                // Check the saved target only after evaluating all arguments.
                if (construct && !constructible(target.node)) {
                    throwing.push(path);
                    return [];
                }
                // At a recursion cutoff, preserve callbacks from a spread or
                // from an opaque invocation of another closure at this site.
                const current = active.get(target.node);
                const opaqueCall = current && (spread || current !== target);
                let supplied = forwarding === "call" ? restFrom(args, 1) : args;
                if (forwarding === "apply") {
                    const array = itemAt(args, 1);
                    const primitive =
                        array.kind === "Literal" && !array.estimated;
                    if (primitive && array.value != null) {
                        throwing.push(path);
                        return [];
                    }
                    // Only the receiver and the list can be consumed. When
                    // a spread hides their positions, keep the possible inputs.
                    if (args.spread >= 0 && args.spread < 2) {
                        let earliestIndex = args.spread;
                        for (const argument of args.items.slice(
                            args.spread + 1,
                        )) {
                            if (earliestIndex === 2) break;
                            if (argument === unknownSpread) continue;
                            path = escape(path, argument, instance);
                            earliestIndex++;
                        }
                    }
                    if (array.items) {
                        supplied = sequence(
                            array.items.map((item, index) =>
                                resolveItem(path, item, index),
                            ),
                        );
                        path = current
                            ? escape(path, supplied, instance)
                            : escapeSuffix(path, supplied, instance);
                    } else if (primitive) {
                        supplied = sequence([]);
                    } else {
                        // Reading an opaque array-like argument may throw.
                        throwing.push(path);
                        path = escape(path, array, instance);
                        supplied = sequence([unknownSpread]);
                    }
                    if (opaqueCall && !target.node.arrow)
                        path = escape(path, first, instance);
                } else
                    path = opaqueCall
                        ? escape(path, args, instance)
                        : escapeSuffix(path, args, instance);
                if (optional && (target.node.async || target.node.generator)) {
                    const prefix =
                        target.node.async && !target.node.generator
                            ? captureAsyncPrefix(path, target, supplied)
                            : undefined;
                    path = observeInvocation(
                        path,
                        target,
                        instance,
                        supplied,
                        prefix,
                    );
                    throwing.push(path);
                    return [path];
                }
                // Array slots support destructuring and mapped arguments.
                // For other objects keep the write identity without making
                // speculative reads of receiver fields precise.
                const thisValue = forwarding
                    ? first
                    : receiver?.items
                      ? receiver
                      : reference(receiver);
                const knownReceiver =
                    callable(thisValue) ||
                    (!forwarding &&
                        (thisValue?.kind === "object" ||
                            thisValue?.kind === "constructed"));
                const call = visitFunction(
                    target,
                    path,
                    instance,
                    supplied,
                    construct,
                    knownReceiver ? thisValue : undefined,
                );
                normal = call.normal;
                throwing.push(...call.thrown);
            } else if (construct && target === "Promise" && callable(first)) {
                // Both resolving functions are present and distinct.
                const call = visitFunction(
                    first,
                    path,
                    instance,
                    sequence([{ kind: "object" }, { kind: "object" }]),
                );
                // Executor exceptions reject the promise. Effects up to
                // either completion are visible after construction.
                normal = [...call.normal, ...call.thrown];
            } else {
                const opaque =
                    target.kind === "unknown" || iteratorBuiltins.has(target);
                if (target === "start") recordSource(instance, first);
                else if (
                    target.kind === "constructed" ||
                    (opaque && (!construct || spread))
                )
                    path = escape(path, args, instance);
                else if (construct && target === "Promise" && args.spread === 0)
                    path = escapeSuffix(path, args, instance);
                else
                    for (const arg of args.items)
                        if (contents(arg)) path = escape(path, arg, instance);
                if (
                    target.kind === "unknown" ||
                    target.kind === "constructed"
                ) {
                    path = invalidateMutation(path, receiver, instance);
                    for (const argument of args.items)
                        path = invalidateMutation(path, argument, instance);
                } else if (
                    target === "String" ||
                    (target === "Symbol" && !construct)
                ) {
                    // These builtins can invoke user code while coercing the
                    // first argument. Array does not coerce its elements.
                    path = invalidateMutation(path, first, instance);
                }
                if (target !== "Object") throwing.push(path);
                normal = [path];
            }
            if (!construct) return normal;
            // Object returns an object argument unchanged. Capture it
            // before later arguments can replace either global.
            return normal.map((result) => {
                let value;
                if (callable(result.value)) return result;
                if (target !== "Object" || first.kind === "unknown")
                    value = { kind: "constructed" };
                else if (first.kind === "Literal") value = { kind: "object" };
                else value = reference(first);
                return { ...result, value };
            });
        });
        mayThrow(live, throwing);
        if (live.paths.length > 1) merge(live, []);
    };
    const evaluateReferenceInput = (node, live) => {
        const reading = { ...live, allowUncertainRead: true };
        evaluate(node, reading);
        live.paths = reading.paths;
    };
    const writeQualified = (path, name, receiver, instance) => {
        if (receiver === "root")
            return revisitCallbacks(write(path, name, path.value), {
                kind: "globalProperty",
                name,
            });
        if (reference(receiver) === reference(path.globalThis)) {
            if (name === "$262")
                return revisitCallbacks(
                    { ...path, detached: path.value },
                    undefined,
                    "globalThis",
                );
            const current = path.globalThis;
            if (receiver?.fields?.has(name) && current.fields?.has(name)) {
                // The stored identity is still useful after an aggregate
                // escapes. Inspect any callables before discarding its shape.
                if (contents(path.value))
                    path = escape(path, path.value, instance, false);
                return invalidateMutation(path, current, instance, {
                    name,
                    value: reference(path.value),
                });
            }
        }
        return instance === undefined
            ? path
            : escape(path, path.value, instance, !receiver?.fields?.has(name));
    };
    const captureMemberWrite = (target, live, qualifiedAssignment = false) => {
        if (qualifiedAssignment && qualifiedName(target)) {
            save(live, (path) => path.globalThis);
            save(live, () => undefined);
            save(live, () => target.property);
            return;
        }
        // A known data receiver remains intact until the write. Its computed
        // key, the right side and a pattern default can still read old slots.
        const [borrowed, other] = split(
            live,
            (path) => !!contents(read(target.object, path)),
        );
        borrowed.paths = borrowed.paths.map((path) => ({
            ...path,
            value: read(target.object, path),
        }));
        if (other.paths.length) evaluateReferenceInput(target.object, other);
        live.paths = borrowed.paths;
        merge(live, other.paths);
        const { binding, qualified } = dataOwner(target.object);
        save(live, (path) =>
            binding &&
            (!qualified || path.globalThis === "root") &&
            path.value?.kind !== "Literal"
                ? readInput(path, binding)
                : undefined,
        );
        save(live, (path) => path.value);
        evaluateReferenceInput(target.property, live);
        save(live, (path) => path.value);
    };
    const commitMemberWrite = (target, live, operation) => {
        const assigned = operation === "assign";
        const deleting = operation === "delete";
        const { binding } = dataOwner(target.object);
        const name = assigned ? qualifiedName(target) : undefined;
        restore(live, (path, key) => {
            const [input, receiver] = path.saved.slice(-2);
            path.saved = path.saved.slice(0, -2);
            if (name) return writeQualified(path, name, input, live.instance);
            if (!deleting || key?.kind !== "Literal")
                path = iteratorWrite(
                    path,
                    prototypeSlots.get(receiver),
                    key,
                    assigned ? path.value : undefined,
                );
            if (
                receiver?.kind === "object" ||
                receiver?.kind === "constructed"
            ) {
                const name =
                    key?.kind === "Literal" ? String(key.value) : undefined;
                const mappedUpdate =
                    operation === "update" &&
                    receiver.items?.[name]?.kind === "mapped";
                const edit =
                    name !== undefined && (assigned || mappedUpdate)
                        ? {
                              name,
                              value: assigned
                                  ? reference(path.value)
                                  : { kind: "unknown" },
                          }
                        : undefined;
                return invalidateMutation(path, receiver, live.instance, edit);
            }
            return binding && contents(input)
                ? exposeList(path, binding, input, live.instance, true)
                : path;
        });
    };
    const capturedDataSlot = (path) => {
        const [receiver, key] = path.saved.slice(-2);
        if (key?.kind !== "Literal") return {};
        const name = String(key.value);
        let item = receiver?.fields?.get(name);
        if (
            receiver?.items &&
            /^(0|[1-9]\d*)$/.test(name) &&
            (receiver.spread < 0 || Number(name) < receiver.spread) &&
            Object.hasOwn(receiver.items, name) &&
            receiver.items[name] !== arrayHole
        )
            item = receiver.items[name];
        return { receiver, name, item };
    };
    const visitLogicalMemberAssignment = ({ left, right, operator }, live) => {
        captureMemberWrite(left, live);
        mayThrow(live);
        const { binding, qualified, rootBinding } = dataOwner(left.object);
        live.paths = live.paths.map((path) => {
            if (binding) observe(path, binding, undefined, true);
            if (qualified && rootBinding)
                observe(path, rootBinding, undefined, true);
            const { receiver, name, item } = capturedDataSlot(path);
            const value =
                receiver?.items && name === "length"
                    ? listLength(receiver)
                    : resolveItem(path, item, name);
            return { ...path, value: value ?? { kind: "unknown" } };
        });
        const [assign, skip] = split(live, (path) => {
            if (path.value.kind === "unknown") return;
            if (operator === "??=")
                return (
                    path.value.kind === "Literal" && path.value.value == null
                );
            return operator === "&&=" ? truthy(path) : !truthy(path);
        });
        evaluate(right, assign);
        assign.paths = assign.paths.map((path) => {
            const { receiver, item } = capturedDataSlot(path);
            return item !== undefined &&
                (!receiver.items || receiver.spread < 0)
                ? path
                : escape(path, path.value, live.instance);
        });
        mayThrow(assign);
        commitMemberWrite(left, assign, "assign");
        restore(skip, (path) => ({ ...path, saved: path.saved.slice(0, -2) }));
        live.paths = skip.paths;
        merge(live, assign.paths);
    };
    const assignIdentifier = (target, live) => {
        const binding = bound.bindings.get(target);
        if (bound.withChains.has(target)) mayThrow(live);
        else if (hasTDZ(binding)) {
            const writable = (path) =>
                binding.mutable !== false &&
                (load(path, binding) !== null || canResumeRead(path, binding));
            mayThrow(
                live,
                live.paths.filter(
                    (path) =>
                        binding.mutable === false ||
                        load(path, binding) === null,
                ),
            );
            live.paths = live.paths.filter(writable);
        } else if (
            !binding ||
            binding.mutable === false ||
            (binding.kind === "globalProperty" && !globalName(target))
        )
            mayThrow(live);
        writeBinding(target, live);
    };
    const bindAssignedPattern = (target, live, select) => {
        const assignment = { ...live, assignmentPattern: true };
        bindPattern(assignment, target, select);
        live.paths = assignment.paths;
    };
    const visit = (node, live, labels = []) => {
        if (!live.paths.length) return;
        if (Array.isArray(node)) {
            for (const item of node) visit(item, live);
            return;
        }
        if (!node || typeof node !== "object") return;
        if (node.kind === "This" && observing) {
            for (const path of live.paths)
                if (path.cells.has(receiverBinding))
                    observe(path, receiverBinding, undefined, true);
            return;
        }
        if (node.kind === "Member" && patternAssignment(node.object))
            return evaluate(node, live);
        if (visitOwnData(node, live, visit)) return;
        const qualified = qualifiedName(node);
        if (qualified) {
            observing?.reads.add("globalThis");
            if (
                observing &&
                live.paths.some((path) => path.globalThis === "root")
            )
                observing.reads.add(qualified);
            mayThrow(live);
            return;
        }
        if (node.kind === "Block") enter(node, live);
        if (node.kind === "Function") {
            // Annex B copies the current block binding only when execution
            // reaches this declaration, even in a switch with fallthrough.
            const target = bound.annexBFunctions.get(node);
            if (target)
                live.paths = live.paths.map((path) =>
                    revisitCallbacks(
                        store(path, target, read(node.id, path)),
                        target,
                    ),
                );
            return;
        }
        if (node.kind === "FunctionExpression") {
            // Method bodies and other callbacks stored in untracked objects.
            live.paths = live.paths.map((path) =>
                escape(path, closure(node, path, live.instance), live.instance),
            );
            return;
        }
        if (node.kind === "Switch") return visitSwitch(node, live);
        if (node.kind === "Labeled") {
            const body = frame(live);
            visit(node.body, body, [...labels, node.label.name]);
            merge(body, take(body, "Break " + node.label.name));
            finish(live, body);
            return;
        }
        if (["Throw", "Break", "Continue", "Return"].includes(node.kind)) {
            if (node.kind === "Return") {
                evaluate(node.argument ?? undefinedValue, live);
                if (!live.construct)
                    live.paths = live.paths.map((path) =>
                        callable(path.value)
                            ? path
                            : escape(path, path.value, live.instance),
                    );
            } else visit(node.argument, live);
            leave(live, node.kind + (node.label ? " " + node.label.name : ""));
            live.paths = [];
            return;
        }
        if (node.kind === "If" || node.kind === "Conditional") {
            evaluate(node.test, live);
            const [consequent, alternate] = split(live, truthy);
            const arm = node.kind === "Conditional" ? evaluate : visit;
            arm(node.consequent, consequent);
            arm(node.alternate, alternate);
            live.paths = consequent.paths;
            merge(live, alternate.paths);
            return;
        }
        if (node.kind === "Try") {
            const body = frame(live);
            visit(node.body, body);
            if (node.handler) {
                const caught = { ...body, paths: take(body, "Throw") };
                if (node.parameter) {
                    const locals = boundNames(node.parameter).map((id) =>
                        bound.bindings.get(id),
                    );
                    caught.paths = caught.paths.map((path) =>
                        activate(path, locals),
                    );
                    if (node.parameter.kind !== "Identifier")
                        visit(node.parameter, caught);
                    writeBinding(node.parameter, caught, false);
                }
                visit(node.handler, caught);
                merge(body, caught.paths);
            }
            if (!node.finalizer) return finish(live, body);
            // Finally runs once over all completions. A new exit overrides
            // the suspended one, otherwise resume it with the updated state.
            live.paths = body.paths;
            save(live, () => "normal");
            for (const [reason, group] of body.exits) {
                // A pending callable return is rooted through the finalizer.
                save(group, (path) => path.value ?? reason);
                merge(live, group.paths);
            }
            visit(node.finalizer, live);
            restore(live, (path, reason) => {
                if (reason === "normal") return path;
                if (callable(reason))
                    leave(live, "Return", [{ ...path, value: reason }]);
                else leave(live, reason, [{ ...path, value: undefined }]);
            });
            live.paths = live.paths.filter(Boolean);
            return;
        }
        if (logical(node)) {
            evaluate(node.left, live);
            const [right, short] = split(live, (path) => {
                const { value } = path;
                if (value.kind === "unknown") return;
                if (node.operator === "??")
                    return value.kind === "Literal" && value.value == null;
                return node.operator === "&&" ? truthy(path) : !truthy(path);
            });
            evaluate(node.right, right);
            live.paths = short.paths;
            merge(live, right.paths);
            return;
        }
        if (node.kind === "Binary" && node.operator === "+")
            return visitAddition(node, live);
        if (node.kind === "Unary" && node.operator === "void")
            return evaluate(node.argument, live);
        if (negation(node)) {
            // Keep the conservative branch split for arbitrary expressions.
            // Timeout estimates for worker sources are not branch facts.
            const [indexed, other] = split(live, (path) =>
                indexedInput(node.argument, path),
            );
            if (indexed.paths.length) readIndex(node.argument, indexed);
            other.allowUncertainRead = true;
            evaluate(node.argument, other);
            live.paths = indexed.paths.map((path) => {
                const value = path.value.estimated ? undefined : truthy(path);
                return {
                    ...path,
                    value:
                        value === undefined
                            ? { kind: "unknown" }
                            : { kind: "Literal", value: !value },
                };
            });
            merge(
                live,
                other.paths.map((path) => ({
                    ...path,
                    value: { kind: "unknown" },
                })),
            );
            return;
        }
        if (node.kind === "Binary") {
            evaluate(node.left, live);
            evaluate(node.right, live);
            if (![",", "===", "!=="].includes(node.operator)) mayThrow(live);
            return;
        }
        if (node.kind === "Template") {
            for (const expression of node.expressions) {
                evaluate(expression, live);
                mayThrow(live); // ToString precedes the next substitution.
            }
            return;
        }
        if (node.kind === "ArrayLiteral") {
            for (const element of node.elements) visitEscaping(element, live);
            return;
        }
        if (node.kind === "ObjectLiteral") {
            for (const property of node.properties) {
                if (property.spread) {
                    evaluate(property.spread, live);
                    mayThrow(live);
                } else {
                    if (property.computed) {
                        evaluate(property.key, live);
                        mayThrow(live);
                    }
                    visitEscaping(property.value, live);
                }
            }
            return;
        }
        if (node.kind === "Class" || node.kind === "ClassExpression") {
            enter(node, live);
            if (node.superClass) {
                // Validate heritage before any computed keys or outer store.
                // null is valid, every other primitive literal must throw.
                evaluate(node.superClass, live);
                const validNull = ({ value }) =>
                    value.kind === "Literal" && value.value === null;
                mayThrow(
                    live,
                    live.paths.filter((path) => !validNull(path)),
                );
                live.paths = live.paths.filter(
                    (path) => validNull(path) || path.value.kind !== "Literal",
                );
            }
            for (const method of node.methods) {
                if (!method.computed) continue;
                evaluate(method.key, live);
                mayThrow(live);
            }
            const classBinding = bound.lexicalScopes.get(node)?.[0];
            if (classBinding && node.id && node.id.name !== "*default*")
                live.paths = live.paths.map((path) =>
                    revisitCallbacks(
                        store(path, classBinding, { kind: "object" }),
                        classBinding,
                    ),
                );
            for (const method of node.methods) visit(method.value, live);
            visit(node.constructorMethod, live);
            visit(node.instanceInitializer, live);
            if (node.id) writeBinding(node.id, live, false);
            return;
        }
        if (
            node.kind === "For" &&
            node.init?.kind === "Var" &&
            node.init.declarations.length === 1 &&
            node.init.declarations[0].id.kind === "Identifier" &&
            node.init.declarations[0].init?.kind === "Literal" &&
            typeof node.init.declarations[0].init.value === "number" &&
            node.test?.kind === "Binary" &&
            node.test.operator === "<" &&
            node.test.left.kind === "Identifier" &&
            node.update?.kind === "Update" &&
            node.update.operator === "++" &&
            node.update.argument.kind === "Identifier" &&
            !bound.withChains.has(node.test.left) &&
            !bound.withChains.has(node.update.argument)
        ) {
            const { id, init } = node.init.declarations[0];
            const binding = bound.bindings.get(id);
            const limits = new Set(
                live.paths.map((path) =>
                    Number(constant(node.test.right, path)),
                ),
            );
            const [limit] = limits;
            if (
                binding === bound.bindings.get(node.test.left) &&
                binding === bound.bindings.get(node.update.argument) &&
                limits.size === 1 &&
                Number.isInteger(limit) &&
                limit <= loopBudget
            ) {
                // A caller's counter must not replace a different binding
                // captured by a function, even when both are named i.
                const loop = frame(live);
                const setCounter = (value) => {
                    const counter = { ...init, value, folded: true };
                    loop.paths = loop.paths.map((path) =>
                        store(
                            binding.lexical ? activate(path, [binding]) : path,
                            binding,
                            counter,
                        ),
                    );
                };
                let value = init.value;
                for (; value < limit; value++) {
                    setCounter(value);
                    loop.instance = live.instance + "#" + value;
                    iteration(node, loop, labels);
                }
                // Only var updates the cell shared with the loop body.
                if (node.init.declarationKind === "var") setCounter(value);
                merge(loop, take(loop, "Break"));
                finish(live, loop);
                return;
            }
        }
        if (["For", "ForIn", "ForOf", "While", "DoWhile"].includes(node.kind)) {
            enter(node, live);
            const loop = frame(live);
            const iterable = node.kind === "ForOf" || node.kind === "ForIn";
            if (iterable) {
                if (node.left.annexBInitializer) visit(node.left, loop);
                evaluate(node.right, loop);
                if (node.kind === "ForOf") {
                    // GetIterator precedes even the first target binding.
                    mayThrow(loop);
                    loop.paths = loop.paths.filter(
                        ({ value }) =>
                            value.kind !== "Literal" || value.value != null,
                    );
                }
            } else if (node.kind === "DoWhile") iteration(node, loop, labels);
            else visit(node.init, loop);

            // Only new states at the loop head need another pass. The
            // previous expression result is dead here, unlike saved values.
            const next = loopHead(loop.instance);
            const perIteration =
                node.kind === "For" && node.init?.declarationKind === "let"
                    ? bound.lexicalScopes.get(node)
                    : undefined;
            const copyIteration = () => {
                if (perIteration?.length)
                    loop.paths = loop.paths.map((path) =>
                        activate(path, perIteration, true),
                    );
            };
            copyIteration();
            const done = { paths: [] };
            loop.paths = next(loop.paths);
            while (loop.paths.length) {
                if (iterable) {
                    if (node.kind === "ForOf") mayThrow(loop); // next step
                    merge(done, loop.paths);
                    // The next element supplies an unknown value even for
                    // a declaration with no explicit initializer.
                    enter(node, loop);
                    const target =
                        node.left.kind === "Var"
                            ? node.left.declarations[0].id
                            : node.left;
                    const nextValue = () => ({ kind: "unknown" });
                    if (node.left.kind === "Var")
                        bindPattern(loop, target, nextValue);
                    else if (target.kind === "Call") visit(target, loop);
                    else bindAssignedPattern(target, loop, nextValue);
                } else if (node.test) {
                    evaluate(node.test, loop);
                    const [run, skip] = split(loop, truthy);
                    loop.paths = run.paths;
                    merge(done, skip.paths);
                }
                iteration(node, loop, labels);
                copyIteration();
                visit(node.update, loop);
                loop.paths = next(loop.paths);
            }
            loop.paths = done.paths;
            merge(loop, take(loop, "Break"));
            finish(live, loop);
            return;
        }
        if (node.kind === "Var") {
            // Each initializer can still use the old value, and the next
            // declarator in the same statement observes the write.
            for (const { id, init } of node.declarations) {
                if (id.kind !== "Identifier" && init) {
                    evaluateDestructuringInput(init, live);
                    bindPattern(live, id, ({ value }) => value);
                    continue;
                }
                if (init?.kind === "ObjectLiteral" && simpleData(init))
                    evaluateInput(init, live);
                else if (init) evaluate(init, live);
                else if (node.declarationKind === "var") continue;
                else
                    evaluate(
                        { kind: "Literal", value: undefined, span: id.span },
                        live,
                    );
                writeBinding(id, live);
            }
            return;
        }
        if (logicalMemberAssignment(node))
            return visitLogicalMemberAssignment(node, live);
        if (node.kind === "Assignment" && node.operator === "=") {
            const { left, right } = node;
            const name = qualifiedName(left);
            if (patternAssignment(node)) {
                evaluateDestructuringInput(right, live);
                save(live, (path) => path.value);
                bindAssignedPattern(left, live, (path) => path.saved.at(-1));
                restore(live, (path, value) => ({ ...path, value }));
            } else if (name) {
                // Each nested assignment keeps its own receiver, even if
                // evaluating the RHS changes globalThis or forks a path.
                save(live, (path) => path.globalThis);
                evaluate(right, live);
                // The root write is the same store as a direct assignment.
                // A replacement may instead invoke a throwing setter.
                if (live.exits)
                    mayThrow(
                        live,
                        live.paths.filter((p) => p.saved.at(-1) !== "root"),
                    );
                restore(live, (path, receiver) =>
                    writeQualified(path, name, receiver, live.instance),
                );
            } else {
                if (left.kind === "Member") captureMemberWrite(left, live);
                else if (left.kind !== "Identifier") visit(left, live);
                if (left.kind === "Identifier") evaluate(right, live);
                else visitEscaping(right, live);
                if (left.kind === "Identifier") assignIdentifier(left, live);
                else {
                    mayThrow(live);
                    if (left.kind === "Member")
                        commitMemberWrite(left, live, "assign");
                }
            }
            return;
        }
        if (node.kind === "Call" || node.kind === "New")
            return visitCall(node, live);
        if (
            node.kind === "Await" &&
            live.paths.some((path) => path.asyncInvocation)
        ) {
            visit(node.argument, live);
            live.paths = live.paths.map(resumeAsync);
            mayThrow(live);
            return;
        }
        if (node.kind === "Yield") {
            if (node.argument) {
                const operand = { ...live, allowUncertainRead: true };
                evaluateDestructuringInput(node.argument, operand);
                live.paths = operand.paths.map((path) => {
                    const value = path.value;
                    const delegateItems =
                        node.delegate &&
                        value.items &&
                        (value.argumentsObject || !path.arrayIterator)
                            ? value.items.map((item, index) =>
                                  resolveItem(path, item, index),
                              )
                            : undefined;
                    for (const item of delegateItems ?? [value]) {
                        const affected = new Set();
                        const inspect = (fn, completion) => {
                            for (const capture of yieldedEffects(
                                path,
                                fn,
                                live.instance,
                                completion,
                            ))
                                affected.add(capture);
                        };
                        path = escape(
                            path,
                            item,
                            live.instance,
                            true,
                            undefined,
                            inspect,
                        );
                        for (const capture of affected)
                            path = invalidateMutation(
                                path,
                                capture,
                                live.instance,
                            );
                        path = invalidateMutation(
                            path,
                            reference(item),
                            live.instance,
                        );
                    }
                    if (
                        delegateItems?.some((item) =>
                            mayExposeCallable(path, item, new Set()),
                        )
                    )
                        path = invalidateMutation(
                            path,
                            reference(value),
                            live.instance,
                        );
                    return path;
                });
            }
            return;
        }
        if (
            node.kind === "OptionalChain" &&
            node.base.kind === "Identifier" &&
            node.links.length === 1 &&
            node.links[0].kind === "call"
        ) {
            // A known callable cannot short-circuit. Keep the generic
            // visitor for paths with an uncertain target.
            const [call, other] = split(live, (path) =>
                callable(read(node.base, path)),
            );
            if (call.paths.length) {
                visitCall(
                    {
                        kind: "Call",
                        callee: node.base,
                        arguments: node.links[0].arguments,
                        span: node.span,
                    },
                    call,
                    true,
                );
                if (other.paths.length) visit(node, other);
                live.paths = call.paths;
                merge(live, other.paths);
                return;
            }
        }
        if (node.kind === "Identifier") {
            const binding = bound.bindings.get(node);
            if (binding)
                live.paths = live.paths.map((path) => {
                    observe(path, binding);
                    const input = readInput(path, binding);
                    if (!contents(input)) return path;
                    return exposeList(path, binding, input, live.instance);
                });
            if (
                bound.withChains.has(node) ||
                !binding ||
                (binding.kind === "globalProperty" &&
                    !globalUndefined(binding) &&
                    !globalName(node))
            )
                mayThrow(live);
            else if (hasTDZ(binding))
                mayThrow(
                    live,
                    live.paths.filter((p) => load(p, binding) === null),
                );
            return;
        }
        if (node.kind === "ArrayPattern" || node.kind === "ObjectPattern")
            mayThrow(live);
        const mutation =
            node.kind === "Update" ||
            node.kind === "Assignment" ||
            (node.kind === "Unary" && node.operator === "delete");
        const target = mutation ? (node.argument ?? node.left) : undefined;
        for (const [key, value] of Object.entries(node)) {
            if (key === "span") continue;
            if (value === target && target?.kind === "Member") {
                captureMemberWrite(target, live);
                mayThrow(live);
            } else visit(value, live);
            if (key === "spread" || (key === "key" && node.computed))
                mayThrow(live);
        }
        // Do not retain a stale literal or callable across an unmodelled write.
        if (target) {
            if (node.kind !== "Unary" && target.kind === "Identifier")
                writeBinding(target, live, false);
            if (target.kind === "Member") {
                const operation =
                    node.kind === "Unary"
                        ? "delete"
                        : ["&&=", "||=", "??="].includes(node.operator)
                          ? "conditional"
                          : "update";
                commitMemberWrite(target, live, operation);
            }
        }
        // GetValue and coercions can fail after their operands have changed
        // the globals. Sequencing alone introduces no exceptional edge.
        if (
            throwingOperations.has(node.kind) ||
            (node.kind === "Unary" &&
                ["+", "-", "~", "delete"].includes(node.operator))
        )
            mayThrow(live);
    };
    enter(
        ast,
        globals,
        bound.declarations.filter(
            (fn) => fn.module === (moduleEntry ? 0 : undefined),
        ),
    );
    visit(ast.body, globals);
    return [...found.values()];
}
export function agentHarness(sources, unavailable) {
    if (!sources.length) {
        if (!unavailable) return "";
        // Without worker programs codegen installs no native agent bindings.
        // Helpers may still extend the main agent or use its clock.
        return `this.$262.agent={start:${unavailable("agent.start")},broadcast:${unavailable("agent.broadcast")},getReport:${unavailable("agent.getReport")},sleep:${unavailable("agent.sleep")},monotonicNow:function(){return Date.now()}};\n`;
    }
    const missing = unavailable
        ? `return (${unavailable("agent.start")})()`
        : 'throw new Error("agent source was not compiled")';
    return (
        "var __nonaAgentSources=" +
        JSON.stringify(sources) +
        ";this.$262.agent={start:function(source){var index=-1;for(var k=0;k<__nonaAgentSources.length;k++)" +
        "if(__nonaAgentSources[k]===source){index=k;__nonaAgentSources[k]=null;break}" +
        "if(index<0)" +
        missing +
        ";__nonaAgentStart(index)},broadcast:function(sab,id){__nonaAgentBroadcast(sab,id)}," +
        "getReport:function(){return __nonaAgentGetReport()},sleep:function(ms){__nonaAgentSleep(ms)},monotonicNow:function(){return Date.now()}};\n"
    );
}
