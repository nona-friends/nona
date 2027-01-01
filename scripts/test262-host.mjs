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
    const tracked = (name) => name === "$262" || name === "globalThis";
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
    // Keep the two bindings paired across joins. A qualified write changes
    // the direct binding only on paths where its base is the global object.
    // Paths are immutable so a branch can share its initial state.
    const globals = {
        paths: [{ globalThis: "root", $262: "host", saved: [] }],
        scriptThis: !moduleEntry,
    };
    // Ordinary values have fresh identities. Only aliasing between live
    // slots matters, so number them by first use at a join. The state space
    // depends on nesting depth, not the number of preceding replacements.
    const pathKey = ({ globalThis, $262, detached, value, saved }) => {
        const ids = new Map();
        return [globalThis, $262, detached, value, ...saved]
            .map((slot) => {
                if (typeof slot !== "symbol") return slot;
                if (!ids.has(slot)) ids.set(slot, ids.size);
                return ids.get(slot);
            })
            .join(",");
    };
    const merge = (live, paths) => {
        const unique = new Map();
        for (const path of [...live.paths, ...paths])
            unique.set(pathKey(path), path);
        live.paths = [...unique.values()];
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
        const key = qualifiedName(node);
        if (!key) return;
        if (path.globalThis === "root") return path[key];
        if (key === "$262") return path.detached;
    };
    // A replacement receiver can itself be given the host. Its $262 is
    // independent of the direct binding until globalThis changes again.
    const write = (path, name, value = Symbol()) => {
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
        }
    };
    // Body functions are instantiated before the first statement.
    for (const fn of bound.declarations)
        if (fn.module === undefined) writeBinding(fn.declaration.id, globals);
    const found = [],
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
    const loopValues = new Map();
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
    // An assignment yields the value already evaluated on each path. Reading
    // its RHS again after the write could observe a different globalThis.
    const evaluate = (node, live) => {
        if (node.kind === "Binary" && node.operator === ",") {
            visit(node.left, live);
            return evaluate(node.right, live);
        }
        visit(node, live);
        if (
            node.kind === "Conditional" ||
            (node.kind === "Assignment" && node.operator === "=")
        )
            return;
        live.paths = live.paths.map((path) => ({
            ...path,
            value:
                node.kind === "This" && live.scriptThis
                    ? "root"
                    : (read(node, path) ?? Symbol()),
        }));
    };
    // Snapshot completed operand effects before committing a pending write.
    // Unwind expression temporaries to the enclosing try.
    const mayThrow = (live, paths = live.paths) => {
        const { thrown } = live;
        if (!thrown || !paths.length) return;
        merge(
            thrown,
            paths.map(({ globalThis, $262, detached, saved }) => ({
                globalThis,
                $262,
                detached,
                saved: saved.slice(0, thrown.depth),
            })),
        );
    };
    const throwingOperations = new Set([
        "Throw",
        "Call",
        "New",
        "Member",
        "property", // individual optional chain links
        "call",
        "TaggedTemplate",
        "SpreadElement",
        "Await",
        "Update",
        "Assignment",
    ]);
    const visit = (node, live) => {
        if (Array.isArray(node)) {
            for (const item of node) visit(item, live);
            return;
        }
        if (!node || typeof node !== "object") return;
        // A deferred body or a skipped branch must not hide a later host call.
        if (node.kind === "Function" || node.kind === "FunctionExpression")
            live = {
                paths: live.paths,
                scriptThis: live.scriptThis && !!node.arrow,
            };
        if (node.kind === "If" || node.kind === "Conditional") {
            visit(node.test, live);
            // Inspect both arms for workers. Only reachable arms contribute
            // normal or exceptional states to the enclosing statement.
            const known = node.test.kind === "Literal";
            const consequent = { ...live },
                alternate = { ...live };
            if (known) {
                const skipped = node.test.value ? alternate : consequent;
                skipped.thrown = undefined;
            }
            const arm = node.kind === "Conditional" ? evaluate : visit;
            arm(node.consequent, consequent);
            arm(node.alternate, alternate);
            live.paths =
                known && !node.test.value ? alternate.paths : consequent.paths;
            if (!known) merge(live, alternate.paths);
            return;
        }
        if (node.kind === "Try") {
            const thrown = { paths: [], depth: live.paths[0]?.saved.length };
            const body = { ...live, thrown };
            visit(node.body, body);
            live.paths = body.paths;
            if (node.handler) {
                const caught = { ...live, paths: thrown.paths, thrown };
                thrown.paths = [];
                if (node.parameter?.kind !== "Identifier")
                    visit(node.parameter, caught);
                visit(node.handler, caught);
                merge(live, caught.paths);
            }
            // Visit finally once, even when an exception is still in flight.
            // Only normal completions continue beyond this statement.
            if (node.finalizer && thrown.paths.length) {
                save(live, () => false);
                save(thrown, () => true);
                merge(live, thrown.paths);
                visit(node.finalizer, live);
                const pending = (path) => path.saved.at(-1);
                thrown.paths = live.paths.filter(pending);
                live.paths = live.paths.filter((path) => !pending(path));
                restore(live, (path) => path);
            } else visit(node.finalizer, live);
            mayThrow(live, thrown.paths);
            return;
        }
        if (
            node.kind === "Binary" &&
            ["&&", "||", "??"].includes(node.operator)
        ) {
            visit(node.left, live);
            visit(node.right, { ...live });
            return;
        }
        if (node.kind === "Template") {
            for (const expression of node.expressions) {
                visit(expression, live);
                mayThrow(live); // ToString precedes the next substitution.
            }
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
                for (
                    let value = node.init.declarations[0].init.value;
                    value < limit;
                    value++
                ) {
                    loopValues.set(name, value);
                    visit(node.body, live);
                }
                if (saved === undefined) loopValues.delete(name);
                else loopValues.set(name, saved);
                return;
            }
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
                if (live.thrown)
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
            const value = constant(node.arguments[0]);
            if (typeof value === "string")
                found.push(value); // one program per started agent
            else if (requireComplete) {
                const error = new Error(
                    "Agent source is not a statically extractable string",
                );
                error.adapter = true;
                throw error;
            }
        }
        if (node.kind === "ArrayPattern" || node.kind === "ObjectPattern")
            mayThrow(live);
        // Outside the counting-loop case, the body and update may never run.
        const loop = ["For", "ForIn", "ForOf", "While"].includes(node.kind);
        for (const [key, value] of Object.entries(node)) {
            if (key === "span") continue;
            const optional = loop && (key === "body" || key === "update");
            visit(value, optional ? { ...live } : live);
            if (key === "spread" || (key === "key" && node.computed))
                mayThrow(live);
        }
        // GetValue, calls and coercions can fail after their operands have
        // changed the globals. Simple writes to the two installed bindings
        // and sequencing by themselves introduce no exceptional edge.
        if (
            throwingOperations.has(node.kind) ||
            (node.kind === "Identifier" && !globalName(node)) ||
            (node.kind === "Binary" &&
                ![",", "===", "!=="].includes(node.operator)) ||
            (node.kind === "Unary" &&
                ["+", "-", "~", "delete"].includes(node.operator))
        )
            mayThrow(live);
        if (node.kind === "Throw") live.paths = [];
    };
    visit(ast.body, globals);
    return found;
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
