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
    const globalName = (node) => {
        if (node.kind !== "Identifier" || bound.withChains.has(node)) return;
        const binding = bound.bindings.get(node);
        if (
            binding?.kind === "globalProperty" ||
            (binding?.kind === "global" && !binding.lexical && !binding.module)
        )
            return node.name;
    };
    // If paths disagree on globalThis, a qualified call may reach the host,
    // but a qualified write cannot rule out a later direct call.
    const merge = (live, other) => {
        if (live.globalThis !== other.globalThis) live.globalThis = null;
        live.$262 ||= other.$262;
    };
    const globalProperty = (node, live, forWrite = false) =>
        node.kind === "Member" &&
        (forWrite ? live.globalThis : live.globalThis !== false) &&
        globalName(node.object) === "globalThis"
            ? node.property?.value
            : globalName(node);
    // Replacing globalThis only affects qualified calls. A write to $262
    // through either spelling affects both. A bare var writes nothing.
    const write = (name, value, live) => {
        if (name !== "$262" && name !== "globalThis") return;
        if (value && globalProperty(value, live) === name) return;
        live[name] =
            name === "globalThis" && live.scriptThis && value?.kind === "This";
    };
    const writeBinding = (target, value, live) => {
        for (const id of boundNames(target))
            write(globalName(id), id === target ? value : null, live);
    };
    const globals = { globalThis: true, $262: true, scriptThis: !moduleEntry };
    // Body functions are instantiated before the first statement.
    for (const fn of bound.declarations)
        if (fn.module === undefined)
            write(globalName(fn.declaration.id), null, globals);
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
    const visit = (node, live) => {
        if (Array.isArray(node)) {
            for (const item of node) visit(item, live);
            return;
        }
        if (!node || typeof node !== "object") return;
        // A deferred body or a skipped branch must not hide a later host call.
        if (node.kind === "Function" || node.kind === "FunctionExpression")
            live = { ...live, scriptThis: live.scriptThis && !!node.arrow };
        if (node.kind === "If" || node.kind === "Conditional") {
            visit(node.test, live);
            const alternate = { ...live };
            visit(node.consequent, live);
            visit(node.alternate, alternate);
            // Inspect both arms for workers. After an unknown test, retain
            // a host reference if either arm could have preserved it.
            if (node.test.kind !== "Literal") merge(live, alternate);
            else if (!node.test.value) Object.assign(live, alternate);
            return;
        }
        if (node.kind === "Try") {
            // A throw may precede a write in the try body. Inspect the catch
            // on its own path, then run finally on the joined state.
            const caught = { ...live };
            visit(node.body, live);
            if (node.handler) {
                merge(caught, live);
                visit(node.parameter, caught);
                visit(node.handler, caught);
                merge(live, caught);
            }
            visit(node.finalizer, live);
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
                visit(init, live);
                visit(id, live);
                if (init && node.declarationKind === "var")
                    writeBinding(id, init, live);
                if (loopValues.size && id.kind === "Identifier") {
                    const value = constant(init);
                    if (value !== undefined) loopValues.set(id.name, value);
                }
            }
            return;
        }
        if (node.kind === "Assignment" && node.operator === "=") {
            const { left, right } = node;
            if (left.kind === "ArrayPattern" || left.kind === "ObjectPattern") {
                visit(right, live);
                visit(left, live);
                writeBinding(left, null, live);
            } else {
                // Resolve the reference before the RHS can replace its base.
                visit(left, live);
                const name = globalProperty(left, live, true);
                visit(right, live);
                write(name, right, live);
            }
            return;
        }
        if (
            node.kind === "Call" &&
            node.callee?.kind === "Member" &&
            node.callee.property?.value === "start" &&
            node.callee.object?.kind === "Member" &&
            node.callee.object.property?.value === "agent" &&
            live.$262 &&
            globalProperty(node.callee.object.object, live) === "$262"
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
        // Outside the counting-loop case, the body and update may never run.
        const loop = ["For", "ForIn", "ForOf", "While"].includes(node.kind);
        for (const [key, value] of Object.entries(node)) {
            if (key === "span") continue;
            const optional = loop && (key === "body" || key === "update");
            visit(value, optional ? { ...live } : live);
        }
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
