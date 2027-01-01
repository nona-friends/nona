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
import { boundNames } from "../dist/src/frontend/declarations.js";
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
    const tracked = (name) =>
        name === "$262" || name === "globalThis" || name === "Object";
    const globalName = (node) => {
        if (
            node.kind !== "Identifier" ||
            !tracked(node.name) ||
            bound.withChains.has(node)
        )
            return;
        const binding = bound.bindings.get(node);
        if (
            binding?.kind === "globalProperty" ||
            (binding?.kind === "global" && !binding.lexical && !binding.module)
        )
            return node.name;
    };
    // Keep the bindings paired across joins. A qualified write changes
    // the direct binding only on paths where its base is the global object.
    // Paths are immutable so a branch can share its initial state.
    const globals = {
        paths: [
            {
                globalThis: "root",
                $262: "host",
                Object: "Object",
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
        const slots = [globalThis, $262, path.Object, detached, value, ...saved]
            .map((slot) => {
                if (typeof slot !== "object") return slot;
                if (slot.kind === "Literal") return "literal" + slot.span.start;
                if (slot.kind === "Function") return "fn" + slot.span.start;
                if (!ids.has(slot)) ids.set(slot, ids.size);
                return slot.kind + ids.get(slot);
            })
            .join(",");
        const scope = [];
        for (const [binding, fn] of bindings)
            scope.push(
                fn
                    ? "fn" + fn.span.start
                    : binding.kind + binding.owner + ":" + binding.index,
            );
        return slots + "/" + scope.join(",");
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
        tracked(node.property?.value) &&
        globalName(node.object) === "globalThis"
            ? node.property.value
            : undefined;
    const read = (node, path) => {
        const name = globalName(node);
        if (name) return path[name];
        if (node.kind === "Identifier" && !bound.withChains.has(node))
            return path.bindings.get(bound.bindings.get(node));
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
    const writeBinding = (target, live) => {
        for (const id of boundNames(target)) {
            const name = globalName(id);
            if (name)
                live.paths = live.paths.map((path) =>
                    write(path, name, id === target ? path.value : undefined),
                );
            else initialize(id, live);
        }
    };
    const found = new Map(),
        constants = new Map();
    // Top-level `const NAME = literal` values may appear in agent templates.
    for (const item of ast.body) {
        const statement = item.kind === "Export" ? item.declaration : item;
        if (statement?.kind === "Var" && statement.declarationKind !== "let")
            for (const declaration of statement.declarations)
                if (declaration.id.kind === "Identifier" && declaration.init)
                    constants.set(declaration.id.name, declaration.init);
    }
    const timeouts = { yield: 100, small: 200, long: 1000, huge: 10000 }; // harness/atomicsHelper.js
    // Counting loops (`for (var i = 0; i < N; i++)`) bind their variable to
    // each value in turn so per-agent templates such as `${i}` expand.
    let loopValues = new Map();
    const constant = (node) => {
        if (!node) return undefined;
        if (node.kind === "Identifier" && loopValues.has(node.name))
            return loopValues.get(node.name);
        if (node.kind === "Identifier" && constants.has(node.name))
            return constant(constants.get(node.name));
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
                const value = constant(node.expressions[i]);
                if (value === undefined || node.quasis[i + 1] === undefined)
                    return undefined;
                text += String(value) + node.quasis[i + 1];
            }
            return text;
        }
        if (node.kind === "Literal" && typeof node.value === "string")
            return node.value;
        if (node.kind === "Template" && node.expressions.length === 0)
            return node.quasis[0];
        if (node.kind === "Binary" && ["+", "-", "*"].includes(node.operator)) {
            const left = constant(node.left),
                right = constant(node.right);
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
        "FunctionExpression",
        "ClassExpression",
    ]);
    const resultOf = (node, path, live) => {
        if (node.kind === "This" && live.topLevelThis)
            return moduleEntry
                ? { kind: "Literal", value: undefined, span: node.span }
                : "root";
        if (node.kind === "Literal") return node;
        if (objectResults.has(node.kind)) return { kind: "object" };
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
            visit(node.left, live);
            return evaluate(node.right, live);
        }
        visit(node, live);
        // An actual GetValue in the TDZ cannot complete a pending store.
        // Pattern binding identifiers visited as syntax are not reads.
        if (node.kind === "Identifier" && !bound.withChains.has(node)) {
            const binding = bound.bindings.get(node);
            if (binding?.lexical)
                live.paths = live.paths.filter(
                    (path) => path.bindings.get(binding) !== null,
                );
        }
        if (
            node.kind === "Conditional" ||
            node.kind === "New" ||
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
                saved: saved.slice(0, live.depth),
            })),
        );
    };
    const mayThrow = (live, paths) => leave(live, "Throw", paths);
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
    // Keep only pending lexical initializers (null) and hoisted functions.
    // A direct switch match and a fallthrough can see different TDZs.
    const enter = (node, live, functions = bound.scopeFunctions.get(node)) => {
        const lexical = bound.lexicalScopes.get(node);
        if (!lexical?.length && !functions?.length) return;
        live.paths = live.paths.map((path) => {
            const bindings = new Map(path.bindings);
            for (const binding of lexical ?? []) bindings.set(binding, null);
            for (const { declaration } of functions ?? []) {
                const name = globalName(declaration.id);
                if (name) path = write(path, name, declaration);
                else {
                    const binding = bound.bindings.get(declaration.id);
                    bindings.set(binding, declaration);
                }
            }
            return { ...path, bindings };
        });
    };
    const initialize = (target, live) => {
        for (const id of boundNames(target)) {
            const binding = bound.bindings.get(id);
            live.paths = live.paths.map((path) => {
                if (!path.bindings.has(binding)) return path;
                const bindings = new Map(path.bindings);
                bindings.delete(binding);
                return { ...path, bindings };
            });
        }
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
    // Declarations are installed on scope entry, even in skipped clauses.
    // Inspect their bodies with the bindings at invocation, after arguments.
    // Deferred bodies have their own exits and cannot change the caller.
    const active = new Set();
    const visitFunction = (node, live) => {
        if (active.has(node)) return;
        active.add(node);
        const outer = loopValues;
        loopValues = new Map(outer);
        const body = {
            paths: live.paths,
            topLevelThis: live.topLevelThis && !!node.arrow,
            instance: live.instance,
        };
        visit(node.parameters, body);
        visit(node.defaults, body);
        visit(node.rest, body);
        enter(node.body, body, bound.functionNodes.get(node)?.declarations);
        visit(node.body.body, body);
        loopValues = outer;
        active.delete(node);
    };
    const visitCall = (node, live) => {
        evaluate(node.callee, live);
        save(live, (path) => path.value);
        const construct = node.kind === "New";
        const first = node.arguments[0];
        if (construct && first) {
            evaluate(first, live);
            save(live, (path) => path.value);
            visit(node.arguments.slice(1), live);
            restore(live, (path, value) => ({ ...path, value }));
        } else visit(node.arguments, live);
        const calls = new Map();
        const record = (fn, path) => {
            if (fn?.kind !== "Function") return;
            if (!calls.has(fn)) calls.set(fn, []);
            calls.get(fn).push(path);
        };
        const throwing = [];
        restore(live, (path, callee) => {
            record(callee, path);
            // Keep inspecting declarations passed as callbacks. They can
            // be invoked without a direct call in the entry program.
            if (!construct && callee.kind === "unknown")
                for (const argument of node.arguments)
                    if (argument.kind === "Identifier")
                        record(read(argument, path), path);
            if (callee !== "Object") throwing.push(path);
            if (construct) {
                // Object returns an object argument unchanged. Capture it
                // before later arguments can replace either global.
                if (callee !== "Object" || path.value.kind === "unknown")
                    path.value = { kind: "constructed" };
                else if (!first || path.value.kind === "Literal")
                    path.value = { kind: "object" };
            }
            return path;
        });
        for (const [fn, paths] of calls)
            visitFunction(fn, {
                paths,
                instance: live.instance + "/" + node.span.start,
            });
        mayThrow(live, throwing);
    };
    const visit = (node, live, labels = []) => {
        if (!live.paths.length) return;
        if (Array.isArray(node)) {
            for (const item of node) visit(item, live);
            return;
        }
        if (!node || typeof node !== "object") return;
        if (node.kind === "Block") enter(node, live);
        if (node.kind === "Function") return;
        if (node.kind === "FunctionExpression")
            return visitFunction(node, live);
        if (node.kind === "Switch") return visitSwitch(node, live);
        if (node.kind === "Labeled") {
            const body = frame(live);
            visit(node.body, body, [...labels, node.label.name]);
            merge(body, take(body, "Break " + node.label.name));
            finish(live, body);
            return;
        }
        if (["Throw", "Break", "Continue", "Return"].includes(node.kind)) {
            visit(node.argument, live);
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
                if (node.parameter && node.parameter.kind !== "Identifier")
                    visit(node.parameter, caught);
                if (node.parameter) initialize(node.parameter, caught);
                visit(node.handler, caught);
                merge(body, caught.paths);
            }
            if (!node.finalizer) return finish(live, body);
            // Finally runs once over all completions. A new exit overrides
            // the suspended one, otherwise resume it with the updated state.
            live.paths = body.paths;
            save(live, () => "normal");
            for (const [reason, group] of body.exits) {
                save(group, () => reason);
                merge(live, group.paths);
            }
            visit(node.finalizer, live);
            restore(live, (path, reason) => {
                if (reason === "normal") return path;
                leave(live, reason, [path]);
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
        if (node.kind === "Template") {
            for (const expression of node.expressions) {
                visit(expression, live);
                mayThrow(live); // ToString precedes the next substitution.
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
            if (node.id) initialize(node.id, live);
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
            node.test.left.name === node.init.declarations[0].id.name &&
            node.update?.kind === "Update" &&
            node.update.operator === "++"
        ) {
            const name = node.test.left.name,
                limit = Number(constant(node.test.right));
            if (Number.isInteger(limit) && limit <= 16) {
                const saved = loopValues.get(name);
                const loop = frame(live);
                initialize(node.init.declarations[0].id, loop);
                for (
                    let value = node.init.declarations[0].init.value;
                    value < limit;
                    value++
                ) {
                    loopValues.set(name, value);
                    loop.instance = live.instance + "#" + value;
                    iteration(node, loop, labels);
                }
                if (saved === undefined) loopValues.delete(name);
                else loopValues.set(name, saved);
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
            const seen = new Set();
            const done = { paths: [] };
            while (loop.paths.length) {
                loop.paths = loop.paths.filter((path) => {
                    const key = pathKey({ ...path, value: undefined });
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
                if (!loop.paths.length) break;
                if (iterable) {
                    if (node.kind === "ForOf") mayThrow(loop); // next step
                    merge(done, loop.paths);
                    if (!node.left.annexBInitializer) {
                        enter(node, loop);
                        visit(node.left, loop);
                    }
                } else if (node.test) {
                    evaluate(node.test, loop);
                    const [run, skip] = split(loop, truthy);
                    loop.paths = run.paths;
                    merge(done, skip.paths);
                }
                iteration(node, loop, labels);
                visit(node.update, loop);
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
                const writes = init && node.declarationKind === "var";
                if (writes && globalName(id)) evaluate(init, live);
                else visit(init, live);
                if (id.kind !== "Identifier") visit(id, live);
                if (writes) writeBinding(id, live);
                if (node.declarationKind !== "var") initialize(id, live);
                if (loopValues.size && id.kind === "Identifier") {
                    const value = constant(init);
                    if (value !== undefined) loopValues.set(id.name, value);
                }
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
                evaluate(right, live);
                if (!globalName(left)) mayThrow(live);
                if (left.kind === "Identifier") writeBinding(left, live);
            }
            return;
        }
        if (
            node.kind === "Call" &&
            node.callee?.kind === "Member" &&
            node.callee.property?.value === "start" &&
            node.callee.object?.kind === "Member" &&
            node.callee.object.property?.value === "agent" &&
            live.paths.some(
                (path) => read(node.callee.object.object, path) === "host",
            )
        ) {
            // Reprocessing a loop state must not duplicate a start. Distinct
            // calls and unrolled iterations still need separate programs.
            const value = constant(node.arguments[0]);
            if (typeof value === "string")
                found.set(live.instance + "/" + node.span.start, value);
            else if (requireComplete) {
                const error = new Error(
                    "Agent source is not a statically extractable string",
                );
                error.adapter = true;
                throw error;
            }
        }
        if (node.kind === "Call" || node.kind === "New")
            return visitCall(node, live);
        if (node.kind === "Identifier") {
            const binding = bound.bindings.get(node);
            if (
                bound.withChains.has(node) ||
                !binding ||
                (binding.kind === "globalProperty" && !globalName(node))
            )
                mayThrow(live);
            else if (binding.lexical)
                mayThrow(
                    live,
                    live.paths.filter((p) => p.bindings.get(binding) === null),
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
        // GetValue and coercions can fail after their operands have changed
        // the globals. Sequencing alone introduces no exceptional edge.
        if (
            throwingOperations.has(node.kind) ||
            (node.kind === "Binary" &&
                ![",", "===", "!=="].includes(node.operator)) ||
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
