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
    const tracked = new Set(["$262", "globalThis", "Object", "Promise"]);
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
    const closure = (node, path) => {
        const captures = new Map();
        for (const binding of bound.functionNodes.get(node)?.captures ?? [])
            captures.set(binding, bindingKey(path, binding));
        return { kind: "closure", node, captures };
    };
    const callable = (value) => value?.kind === "closure";
    const constructible = (node) =>
        !node.arrow &&
        !node.async &&
        !node.generator &&
        (!node.method || !!node.classConstructor);
    // Only fresh inputs have known contents. Once a value is bound as an
    // object, its properties can be mutated through aliases.
    const contents = (value) => value?.items ?? value?.fields?.values();
    // Retain cells reachable from active frames, suspended arguments and
    // escaping closures. A retained closure can itself capture a closure.
    const compact = (path, maxDepth = Infinity) => {
        const keep = new Map();
        const retain = (value, depth = 0) => {
            for (const item of contents(value) ?? []) retain(item, depth);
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
        for (const { fn } of path.callbacks?.values() ?? []) retain(fn);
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
                Object: "Object",
                Promise: "Promise",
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
            if (slot.items) return ["items", slot.items.map(key)];
            if (slot.fields)
                return [
                    "fields",
                    [...slot.fields].map(([name, value]) => [name, key(value)]),
                ];
            if (callable(slot))
                return [
                    "fn",
                    identity(slot),
                    slot.node.span.start,
                    [...slot.captures.values()].map(cellKey),
                ];
            if (slot.kind === "Literal")
                return ["literal", typeof slot.value, String(slot.value)];
            return slot.kind + identity(slot);
        };
        // Anchor identities to the suspended caller. Two otherwise identical
        // exits may differ in whether a pending store still targets globalThis.
        for (let caller = path.caller; caller; caller = caller.caller) {
            for (const cell of caller.cells.values()) identity(cell);
            for (const value of caller.saved) key(value);
        }
        const slots = [
            globalThis,
            $262,
            path.Object,
            path.Promise,
            detached,
            value,
            ...saved,
        ].map(key);
        slots.push([...path.cells.values()].map(cellKey));
        for (const [binding, contents] of bindings)
            slots.push([cellKey(binding), key(contents)]);
        if (path.callbacks)
            for (const [id, { fn, reads }] of path.callbacks)
                slots.push([id, key(fn), [...reads].map(cellKey)]);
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
    const read = (node, path) => {
        const name = globalName(node);
        if (name) return path[name];
        if (node.kind === "Identifier" && !bound.withChains.has(node)) {
            const binding = bound.bindings.get(node);
            if (globalUndefined(binding)) return undefinedValue;
            if (binding) return load(path, binding);
        }
        const key = qualifiedName(node);
        if (!key) return;
        if (path.globalThis === "root") return path[key];
        if (key === "$262") return path.detached;
    };
    // A replacement receiver can itself be given the host. Its $262 is
    // independent of the direct binding until globalThis changes again.
    const write = (path, name, value = { kind: "unknown" }) => {
        if (name === "globalThis" && value !== path.globalThis)
            return {
                ...path,
                globalThis: value,
                detached: undefined,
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
        const known =
            callable(value) ||
            value?.kind === "Literal" ||
            value?.kind === "object" ||
            value?.kind === "constructed" ||
            value === "Object" ||
            value === "Promise";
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
    const timeouts = { yield: 100, small: 200, long: 1000, huge: 10000 }; // harness/atomicsHelper.js
    const constant = (node, path) => {
        if (!node) return undefined;
        if (node.kind === "Identifier") {
            const value = read(node, path);
            if (value?.kind === "Literal") return constant(value, path);
            return undefined;
        }
        if (
            node.kind === "Member" &&
            !node.computed &&
            node.object?.kind === "Member" &&
            node.object.property?.value === "timeouts" &&
            Object.hasOwn(timeouts, node.property?.value)
        )
            return timeouts[node.property.value];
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
        if (node.kind === "FunctionExpression") return closure(node, path);
        if (objectResults.has(node.kind)) return { kind: "object" };
        if (node.kind !== "Identifier") {
            const value = constant(node, path);
            if (value !== undefined)
                return {
                    kind: "Literal",
                    value,
                    span: node.span,
                    folded: true,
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
    const evaluate = (node, live) => {
        if (node.kind === "Binary" && node.operator === ",") {
            evaluate(node.left, live);
            return evaluate(node.right, live);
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
                    (path) => load(path, binding) !== null,
                );
        }
        if (
            node.kind === "Conditional" ||
            node.kind === "New" ||
            (node.kind === "Binary" && node.operator === "+") ||
            logical(node) ||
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
                // An explicit callable return replaces the new receiver.
                value:
                    live.construct && reason === "Return" && callable(value)
                        ? value
                        : undefined,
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
                path = store(path, binding, closure(declaration, path));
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
                return key === value;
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
    const loopHead = () => {
        const seen = new Set();
        const constants = new Map();
        const widen = (binding, value) => {
            if (!value?.folded) return value;
            const slot = binding.binding ?? binding;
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
                const head = compact(
                    { ...path, value: undefined },
                    Math.max(loopBudget, bound.functions.length),
                );
                for (const name of tracked)
                    head[name] = widen(name, head[name]);
                head.detached = widen("detached", head.detached);
                for (const [binding, value] of head.bindings)
                    head.bindings.set(binding, widen(binding, value));
                const key = pathKey(head);
                if (seen.has(key)) continue;
                seen.add(key);
                fresh.push(head);
            }
            return fresh;
        };
    };
    const unknownSpread = { kind: "spread" };
    const sequence = (items) => ({
        kind: "object",
        items,
        spread: items.indexOf(unknownSpread),
    });
    // When the consumer can access untracked properties, keep the same
    // callback coverage as for ordinary array and object literals.
    const forgetContents = (path, instance) => {
        if (!contents(path.value)) return path;
        path = escape(path, path.value, instance);
        return { ...path, value: { kind: "object" } };
    };
    const prepareIterable = (live) => {
        live.paths = live.paths.map((path) => {
            const { value } = path;
            if (value.fields) return forgetContents(path, live.instance);
            if (value.kind !== "Literal" || typeof value.value !== "string")
                return path;
            const items = Array.from(value.value, (value) => ({
                kind: "Literal",
                value,
            }));
            return { ...path, value: sequence(items) };
        });
        mayThrow(
            live,
            live.paths.filter((path) => !path.value.items),
        );
        live.paths = live.paths.filter(({ value }) => value.kind !== "Literal");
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
    // Keep one temporary per expression until the whole list is evaluated.
    // Spread lengths can differ by path. Never evaluate an element twice.
    const evaluateList = (nodes, live) => {
        for (const node of nodes) {
            if (!node) {
                save(live, () => undefinedValue);
                continue;
            }
            if (node.kind === "SpreadElement") {
                evaluateInput(node.argument, live);
                prepareIterable(live);
            } else evaluateInput(node, live);
            save(live, (path) => path.value);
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
                    fields.set(p.key.value, path.value.items[i]);
                return { ...path, value: { kind: "object", fields } };
            });
            return;
        }
        evaluate(node, live);
    };
    const bindParameter = (body, parameter, select, init) => {
        if (!body.paths.length) return;
        body.paths = body.paths.map((path) => ({
            ...path,
            value: select(path),
        }));
        if (init) {
            body.parameterExpressions = true;
            const [supplied, fallback] = split(body, ({ value }) => {
                if (value.kind === "unknown") return;
                return value.kind !== "Literal" || value.value !== undefined;
            });
            evaluateInput(init, fallback);
            body.paths = supplied.paths;
            merge(body, fallback.paths);
        }
        if (parameter.kind === "Identifier") {
            body.paths = body.paths.map((path) =>
                forgetContents(path, body.instance),
            );
            writeBinding(parameter, body);
            return;
        }
        // A nested default may call another function or fork the path.
        // Suspend the input while binding each leaf, in specification order.
        const depth = body.paths[0]?.saved.length;
        const input = (path) => path.saved[depth];
        if (parameter.kind === "ArrayPattern") {
            prepareIterable(body);
            body.paths = body.paths.map((path) =>
                escapeSuffix(path, path.value, body.instance),
            );
            save(body, (path) => path.value);
            for (const [i, element] of parameter.elements.entries())
                if (element)
                    bindParameter(
                        body,
                        element.id,
                        (path) => itemAt(input(path), i),
                        element.init,
                    );
            if (parameter.rest)
                bindParameter(body, parameter.rest, (path) =>
                    restFrom(input(path), parameter.elements.length),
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
                if (parameter.rest) save(body, name);
                bindParameter(
                    body,
                    value.id,
                    (path) => {
                        const property = name(path);
                        const { fields } = input(path);
                        if (!fields || property.kind !== "Literal")
                            return { kind: "unknown" };
                        return (
                            fields.get(String(property.value)) ?? undefinedValue
                        );
                    },
                    value.init,
                );
            }
            if (parameter.rest)
                bindParameter(body, parameter.rest, (path) => {
                    const fields = new Map(input(path).fields);
                    for (const key of path.saved.slice(depth + 1))
                        if (key.kind === "Literal")
                            fields.delete(String(key.value));
                    return { kind: "object", fields };
                });
        }
        body.paths = body.paths.map((path) => ({
            ...path,
            saved: path.saved.slice(0, depth),
        }));
    };
    // Arguments have already been evaluated. The callee uses its closure's
    // cells and a private stack of temporaries and abrupt completions.
    const active = new Set();
    const visitFunction = (
        target,
        caller,
        instance,
        args = sequence([unknownSpread]),
        construct = false,
    ) => {
        const { node, captures } = target;
        const opaque = { normal: [caller], thrown: [caller] };
        const fn = bound.functionNodes.get(node);
        if (!fn || active.has(node)) return opaque;
        active.add(node);
        const deferred = node.async || node.generator;
        let receiver = fn;
        while (receiver?.declaration.arrow) receiver = receiver.parent;
        let path = activate(
            {
                ...caller,
                caller,
                cells: captures,
                callbacks: deferred ? undefined : caller.callbacks,
                // All actuals are roots, including those not yet bound. A
                // nested call in a default can compact the current path.
                saved: args.items,
                value: undefined,
            },
            fn.locals.filter((binding) => !binding.lexical),
        );
        if (fn.self) path = store(path, fn.self, target);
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
        });
        for (const [i, parameter] of node.parameters.entries())
            bindParameter(
                body,
                parameter,
                () => itemAt(args, i),
                node.defaults?.[i],
            );
        if (node.rest)
            bindParameter(body, node.rest, () =>
                restFrom(args, node.parameters.length),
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
        active.delete(node);
        // Inspect deferred bodies for sources, without committing their
        // speculative writes as synchronous effects.
        if (deferred) return opaque;
        const resume = (result, value) =>
            compact({
                ...result,
                caller: caller.caller,
                cells: caller.cells,
                saved: caller.saved,
                value,
            });
        return {
            normal: [
                ...body.paths.map((path) => resume(path)),
                ...take(body, "Return").map((path) => resume(path, path.value)),
            ],
            thrown: take(body, "Throw").map((path) => resume(path)),
        };
    };
    // Unknown code may call a callback now or after a captured binding
    // changes. Remember which bindings the callback actually read, including
    // reads stopped by the TDZ. A retry is still the same potential call.
    let observing;
    const escape = (path, fn, instance) => {
        for (const item of contents(fn) ?? [])
            path = escape(path, item, instance);
        if (!callable(fn)) return path;
        const outer = observing;
        const reads = new Set();
        observing = { bindings: path.bindings, reads };
        visitFunction(fn, { ...path, callbacks: undefined }, instance);
        observing = outer;
        const id = instance + ":" + fn.node.span.start;
        if (!reads.size && !path.callbacks?.has(id)) return path;
        const callbacks = new Map(path.callbacks);
        if (reads.size) callbacks.set(id, { fn, instance, reads });
        else callbacks.delete(id);
        return { ...path, callbacks };
    };
    const revisitCallbacks = (path, binding) => {
        if (!path.callbacks) return path;
        const key = bindingKey(path, binding);
        for (const { fn, instance, reads } of path.callbacks.values())
            if (reads.has(key)) path = escape(path, fn, instance);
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
    const recordSource = (instance, argument) => {
        if (
            argument?.kind === "Literal" &&
            typeof argument.value === "string"
        ) {
            // A loop back edge or deferred callback may revisit this call.
            // Distinct invocations and distinct possible sources both count.
            const key = JSON.stringify([instance, argument.value]);
            found.set(key, argument.value);
        } else if (requireComplete) {
            const error = new Error(
                "Agent source is not a statically extractable string",
            );
            error.adapter = true;
            throw error;
        }
    };
    const visitCall = (node, live) => {
        evaluate(node.callee, live);
        const construct = node.kind === "New";
        const { callee } = node;
        const start =
            !construct &&
            callee.kind === "Member" &&
            callee.property?.value === "start" &&
            callee.object.kind === "Member" &&
            callee.object.property?.value === "agent";
        save(live, (path) =>
            start && read(callee.object.object, path) === "host"
                ? "start"
                : path.value,
        );
        // Save each argument as evaluated. A later argument can replace
        // the executor's binding, the constructor or the host itself.
        evaluateList(node.arguments, live);
        const instance = live.instance + "/" + node.span.start;
        const throwing = [];
        live.paths = live.paths.flatMap(({ saved, value: args, ...path }) => {
            const target = saved.at(-1);
            path.saved = saved.slice(0, -1);
            const first = itemAt(args, 0);
            let normal;
            if (callable(target)) {
                // Check the saved target only after evaluating all arguments.
                if (construct && !constructible(target.node)) {
                    throwing.push(path);
                    return [];
                }
                path = escapeSuffix(path, args, instance);
                const call = visitFunction(
                    target,
                    path,
                    instance,
                    args,
                    construct,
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
                if (target === "start") recordSource(instance, first);
                else if (
                    target.kind === "constructed" ||
                    (target.kind === "unknown" &&
                        (!construct || args.spread >= 0))
                )
                    path = escape(path, args, instance);
                else if (construct && target === "Promise" && args.spread === 0)
                    path = escapeSuffix(path, args, instance);
                else
                    for (const arg of args.items)
                        if (contents(arg)) path = escape(path, arg, instance);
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
                else if (first.kind === "Literal" || contents(first))
                    value = { kind: "object" };
                else value = first;
                return { ...result, value };
            });
        });
        mayThrow(live, throwing);
        if (live.paths.length > 1) merge(live, []);
    };
    const visit = (node, live, labels = []) => {
        if (!live.paths.length) return;
        if (Array.isArray(node)) {
            for (const item of node) visit(item, live);
            return;
        }
        if (!node || typeof node !== "object") return;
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
                escape(path, closure(node, path), live.instance),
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
            if (node.kind === "Return" && live.construct)
                evaluate(node.argument ?? undefinedValue, live);
            else if (node.kind === "Return") visitEscaping(node.argument, live);
            else visit(node.argument, live);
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
                // Only a constructor return can carry a callable through
                // the finalizer. It must stay rooted until we resume it.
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
            visit(node.methods, live);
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
            const next = loopHead();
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
                    if (target.kind !== "Identifier") visit(target, loop);
                    if (target.kind !== "Call")
                        writeBinding(target, loop, false);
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
                if (init) evaluate(init, live);
                else if (node.declarationKind === "var") continue;
                else
                    evaluate(
                        { kind: "Literal", value: undefined, span: id.span },
                        live,
                    );
                if (id.kind !== "Identifier") visit(id, live);
                writeBinding(id, live);
            }
            return;
        }
        if (node.kind === "Assignment" && node.operator === "=") {
            const { left, right } = node;
            const name = qualifiedName(left);
            if (left.kind === "ArrayPattern" || left.kind === "ObjectPattern") {
                evaluate(right, live);
                save(live, (path) => path.value);
                visit(left, live);
                writeBinding(left, live);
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
                restore(live, (path, receiver) => {
                    if (receiver === "root")
                        return write(path, name, path.value);
                    if (name === "$262" && receiver === path.globalThis)
                        path.detached = path.value;
                    return path;
                });
            } else {
                if (left.kind === "Member") {
                    visit(left.object, live);
                    visit(left.property, live);
                } else if (left.kind !== "Identifier") visit(left, live);
                if (left.kind === "Identifier") evaluate(right, live);
                else visitEscaping(right, live);
                if (left.kind === "Identifier") {
                    const binding = bound.bindings.get(left);
                    if (bound.withChains.has(left)) mayThrow(live);
                    else if (hasTDZ(binding)) {
                        const writable = (path) =>
                            binding.mutable !== false &&
                            load(path, binding) !== null;
                        mayThrow(
                            live,
                            live.paths.filter((p) => !writable(p)),
                        );
                        live.paths = live.paths.filter(writable);
                    } else if (
                        !binding ||
                        binding.mutable === false ||
                        (binding.kind === "globalProperty" && !globalName(left))
                    )
                        mayThrow(live);
                    writeBinding(left, live);
                } else mayThrow(live);
            }
            return;
        }
        if (node.kind === "Call" || node.kind === "New")
            return visitCall(node, live);
        if (node.kind === "Identifier") {
            const binding = bound.bindings.get(node);
            if (observing && binding)
                for (const path of live.paths) {
                    const key = bindingKey(path, binding);
                    if (
                        observing.bindings.has(key) &&
                        (binding.mutable !== false ||
                            observing.bindings.get(key) === null)
                    )
                        observing.reads.add(key);
                }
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
        for (const [key, value] of Object.entries(node)) {
            if (key === "span") continue;
            visit(value, live);
            if (key === "spread" || (key === "key" && node.computed))
                mayThrow(live);
        }
        // Do not retain a stale literal or callable across an unmodelled write.
        if (node.kind === "Update" || node.kind === "Assignment") {
            const target = node.argument ?? node.left;
            if (target.kind === "Identifier") writeBinding(target, live, false);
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
