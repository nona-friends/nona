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
// Keep the filtered smoke runner's historical bootstrap.
export const realmHarness =
    '(function(){var create=typeof __nonaCreateRealm==="function"?__nonaCreateRealm:undefined;delete globalThis.__nonaCreateRealm;' +
    "function wrap(g){var detach=g.ArrayBuffer.__nonaDetachInternal;delete g.ArrayBuffer.__nonaDetachInternal;" +
    'return {global:g,detachArrayBuffer:detach,gc:function(){},createRealm:createRealm,evalScript:function(){throw new g.SyntaxError("evalScript requires dynamic code")}}}' +
    'function createRealm(){if(!create)throw new Error("createRealm is unavailable");return wrap(create())}' +
    "$262.createRealm=createRealm;$262.global=globalThis;$262.gc=function(){}})();\n";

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
    return requireComplete
        ? auditAgentSources(source, moduleEntry)
        : filteredAgentSources(source);
}

function filteredAgentSources(source) {
    if (!source.includes("agent.start")) return [];
    let ast;
    try {
        ast = parse(lex(source));
    } catch {
        return [];
    }
    const found = [],
        constants = new Map();
    // Top-level `const NAME = literal` values may appear in agent templates.
    for (const statement of ast.body)
        if (statement.kind === "Var" && statement.declarationKind !== "let")
            for (const declaration of statement.declarations)
                if (declaration.id.kind === "Identifier" && declaration.init)
                    constants.set(declaration.id.name, declaration.init);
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
    const visit = (node) => {
        if (Array.isArray(node)) {
            node.forEach(visit);
            return;
        }
        if (!node || typeof node !== "object") return;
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
                    visit(node.body);
                }
                if (saved === undefined) loopValues.delete(name);
                else loopValues.set(name, saved);
                return;
            }
        }
        if (node.kind === "Var" && loopValues.size)
            for (const declaration of node.declarations) {
                const value =
                    declaration.id.kind === "Identifier"
                        ? constant(declaration.init)
                        : undefined;
                if (value !== undefined)
                    loopValues.set(declaration.id.name, value);
            }
        if (
            node.kind === "Call" &&
            node.callee?.kind === "Member" &&
            node.callee.property?.value === "start" &&
            node.callee.object?.kind === "Member" &&
            node.callee.object.property?.value === "agent"
        ) {
            const value = constant(node.arguments[0]);
            if (typeof value === "string") found.push(value); // one program per started agent
        }
        for (const [key, value] of Object.entries(node))
            if (key !== "span") visit(value);
    };
    visit(ast.body);
    return found;
}

// Worker runtimes have separate copies of native state. Preserve the order
// and multiplicity of the statically known starts when allocating slots.
function auditAgentSources(source, moduleEntry) {
    if (!source.includes("agent") && !source.includes("\\u")) return [];

    let ast, bound;
    try {
        if (moduleEntry) {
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
        // Syntax and binding diagnostics belong to the compiler.
        return [];
    }

    const member = (node, name) =>
        node?.kind === "Member" &&
        node.property?.kind === "Literal" &&
        node.property.value === name;
    const bindingOf = (node) =>
        node?.kind === "Identifier" && !bound.withChains.has(node)
            ? bound.bindings.get(node)
            : undefined;
    const globalProperty = (binding) =>
        binding?.kind === "globalProperty" ||
        (binding?.kind === "global" && !binding.lexical && !binding.module);
    const global = (node, name) =>
        node?.name === name && globalProperty(bindingOf(node));
    const keyOf = (node) => {
        const binding = bindingOf(node);
        return globalProperty(binding) ? node.name : binding;
    };

    let directHost = true;
    let rootReceiver = true;
    let hostGlobalRoot = true;
    const root = (node) =>
        (rootReceiver && global(node, "globalThis")) ||
        (!moduleEntry && node?.kind === "This");
    const host = (node) =>
        directHost &&
        (global(node, "$262") || (member(node, "$262") && root(node.object)));
    const agent = (node) => member(node, "agent") && host(node.object);
    const start = (node) =>
        node?.kind === "Call" &&
        member(node.callee, "start") &&
        agent(node.callee.object);

    const values = new Map();
    const aliases = new Map();
    const possibleReceivers = new Map([
        ["root", "possibleRoot"],
        ["host", "possibleHost"],
        ["agent", "possibleAgent"],
    ]);
    const possible = (kind) => possibleReceivers.get(kind) ?? kind;
    const receiver = (node) => {
        if (root(node)) return "root";
        if (host(node)) return "host";
        if (node?.kind !== "Member") return aliases.get(keyOf(node));
        if (node.property?.kind !== "Literal") return undefined;
        const parent = receiver(node.object);
        const name = node.property.value;
        if (parent === "root" || parent === "possibleRoot") {
            const alias =
                name === "$262" && directHost
                    ? "host"
                    : aliases.get(String(name));
            return parent === "root" ? alias : possible(alias);
        }
        if (parent === "host" || parent === "possibleHost") {
            if (name === "agent")
                return parent === "host" ? "agent" : "possibleAgent";
            if (name === "global" && hostGlobalRoot !== false)
                return parent === "host" && hostGlobalRoot
                    ? "root"
                    : "possibleRoot";
        }
        return undefined;
    };
    // Classic-script var bindings alias properties on the original global
    // object. Lexical and module bindings keep their own identities.
    const valueKey = (node) => {
        if (
            node?.kind === "Member" &&
            node.property?.kind === "Literal" &&
            receiver(node.object) === "root"
        )
            return String(node.property.value);
        return keyOf(node);
    };
    const writeKey = (target, kind) =>
        kind === "root" && target.property?.kind === "Literal"
            ? String(target.property.value)
            : keyOf(target);
    const forgetKey = (key, maySkip) => {
        values.delete(key);
        const alias = aliases.get(key);
        if (maySkip && alias) aliases.set(key, possible(alias));
        else aliases.delete(key);
    };
    const invalidate = (target, kind, maySkip = false) => {
        const key = writeKey(target, kind);
        if (key !== undefined) forgetKey(key, maySkip);
        if (global(target, "globalThis")) rootReceiver = false;
        if (global(target, "$262")) directHost = false;
        if (target?.kind === "Member") {
            const name =
                target.property?.kind === "Literal"
                    ? target.property.value
                    : undefined;
            const globalObject = kind === "root" || kind === "possibleRoot";
            const hostObject = kind === "host" || kind === "possibleHost";
            if (globalObject && (name === undefined || name === "globalThis"))
                rootReceiver = false;
            if (hostObject && (name === undefined || name === "global"))
                hostGlobalRoot = undefined;
            if (globalObject && name === undefined) {
                for (const key of values.keys())
                    if (typeof key === "string") values.delete(key);
                for (const key of aliases.keys())
                    if (typeof key === "string")
                        forgetKey(key, maySkip || kind === "possibleRoot");
            }
            if (kind === "possibleRoot" && name !== undefined)
                forgetKey(String(name), true);
            if (
                (globalObject && (name === undefined || name === "$262")) ||
                (hostObject && (name === undefined || name === "agent")) ||
                kind === "agent" ||
                kind === "possibleAgent"
            )
                directHost = false;
        }
    };
    const captureTarget = (target) => {
        if (target?.kind !== "Member") return undefined;
        const kind = receiver(target.object);
        forgetWrites(target.object);
        if (target.computed) forgetWrites(target.property);
        return kind;
    };
    const pattern = (target) =>
        target?.kind === "ArrayPattern" || target?.kind === "ObjectPattern";
    const forgetTarget = (target, initializer) => {
        if (!pattern(target)) {
            // A member reference is captured before evaluating its default.
            const kind = captureTarget(target);
            forgetWrites(initializer);
            // A conservatively visited write can be in a skipped default or
            // branch. An old alias to the global object may still be live.
            invalidate(target, kind, true);
            return;
        }
        forgetWrites(initializer);
        if (target?.kind === "ArrayPattern") {
            for (const element of target.elements) {
                if (!element) continue;
                forgetTarget(element.id, element.init);
            }
        } else {
            for (const property of target.properties) {
                if (property.computed) forgetWrites(property.key);
                forgetTarget(property.value.id, property.value.init);
            }
        }
        if (target.rest) forgetTarget(target.rest);
    };
    const remember = (target, kind, value, alias, initializer) => {
        if (pattern(target)) {
            forgetTarget(target);
            return;
        }
        const key = writeKey(target, kind);
        invalidate(target, kind);
        if (kind === "host" && member(target, "global")) {
            if (alias === "root") hostGlobalRoot = true;
            else if (
                alias === "host" ||
                alias === "agent" ||
                initializer?.kind === "Literal" ||
                initializer?.kind === "ObjectLiteral" ||
                initializer?.kind === "ArrayLiteral"
            )
                hostGlobalRoot = false;
        }
        if (key === undefined) return;
        if (value !== undefined) values.set(key, value);
        if (alias) aliases.set(key, alias);
    };
    const forgetEscapes = (node) => {
        if (node.kind !== "Call" && node.kind !== "New") return;
        // Passing the host object to an unknown consumer can change its
        // methods. Passing the value of an unrelated member is harmless here.
        for (const argument of node.arguments ?? []) {
            const kind = receiver(argument);
            if (kind === "root" || kind === "possibleRoot")
                rootReceiver = false;
            if (kind) directHost = false;
        }
    };

    // The host installation precedes statement execution. A hoisted function
    // binding can still replace a qualified receiver in the script prologue.
    for (const fn of bound.declarations)
        if (fn.module === undefined) invalidate(fn.declaration.id);

    // Conditional, deferred and opaque evaluation can change a binding.
    // Forget such writes without following calls or executing either arm.
    const forgetWrites = (node) => {
        if (!node || typeof node !== "object") return;
        forgetEscapes(node);
        if (node.kind === "Assignment") {
            if (pattern(node.left)) {
                forgetWrites(node.right);
                forgetTarget(node.left);
            } else forgetTarget(node.left, node.right);
            return;
        }
        if (
            node.kind === "Update" ||
            (node.kind === "Unary" && node.operator === "delete")
        ) {
            const operand = node.argument;
            if (operand.kind === "Identifier" || operand.kind === "Member")
                forgetTarget(operand);
            else forgetWrites(operand);
            return;
        }
        if (node.kind === "Var") {
            for (const { id, init } of node.declarations) {
                if (!init && !pattern(id)) continue;
                forgetWrites(init);
                forgetTarget(id);
            }
            return;
        }
        for (const [field, value] of Object.entries(node))
            if (field !== "span") forgetWrites(value);
    };

    // Values supplied by the pinned standard Atomics helper.
    const timeouts = { yield: 100, small: 200, long: 1000, huge: 10000 };
    const sourceLimit = 1024 * 1024;
    const concatenate = (left, right) =>
        left.length + right.length <= sourceLimit ? left + right : undefined;
    const valueOf = (node, environment) => {
        switch (node?.kind) {
            case "Literal":
                if (
                    typeof node.value === "number" ||
                    (typeof node.value === "string" &&
                        node.value.length <= sourceLimit)
                )
                    return node.value;
                return undefined;
            case "Identifier":
                return environment.get(keyOf(node));
            case "Member":
                if (
                    member(node.object, "timeouts") &&
                    agent(node.object.object) &&
                    Object.hasOwn(timeouts, node.property?.value)
                )
                    return timeouts[node.property.value];
                return environment.get(valueKey(node));
            case "Template": {
                let text = node.quasis[0];
                if (typeof text !== "string" || text.length > sourceLimit)
                    return undefined;
                for (const [i, part] of node.expressions.entries()) {
                    const value = valueOf(part, environment);
                    const tail = node.quasis[i + 1];
                    if (value === undefined || typeof tail !== "string")
                        return undefined;
                    text = concatenate(text, String(value));
                    if (text === undefined) return undefined;
                    text = concatenate(text, tail);
                    if (text === undefined) return undefined;
                }
                return text;
            }
            case "Binary": {
                const left = valueOf(node.left, environment);
                const right = valueOf(node.right, environment);
                if (left === undefined || right === undefined) return undefined;
                if (node.operator === "+")
                    return typeof left === "string" || typeof right === "string"
                        ? concatenate(String(left), String(right))
                        : left + right;
                if (node.operator === "-") return left - right;
                if (node.operator === "*") return left * right;
                return undefined;
            }
            default:
                return undefined;
        }
    };

    const found = [];
    const record = (call, environment) => {
        const worker =
            call.arguments.length === 1
                ? valueOf(call.arguments[0], environment)
                : undefined;
        if (typeof worker !== "string")
            throw Object.assign(
                new Error(
                    "Agent source is not a statically extractable string",
                ),
                { adapter: true },
            );
        found.push(worker);
    };

    const assignmentsInLoop = (statement, environment, induction, limit) => {
        if (statement.kind !== "Var") return false;
        for (const { id, init } of statement.declarations) {
            const key = keyOf(id);
            if (
                !key ||
                key === induction ||
                key === limit ||
                global(id, "$262") ||
                global(id, "globalThis")
            )
                return false;
            const value = valueOf(init, environment);
            if (value === undefined) return false;
            environment.set(key, value);
        }
        return true;
    };

    const loop = (node) => {
        if (node.body.kind !== "Block") return;
        const declaration =
            node.init?.kind === "Var" && node.init.declarations.length === 1
                ? node.init.declarations[0]
                : undefined;
        const key = keyOf(declaration?.id);
        const initial = valueOf(declaration?.init, values);
        const end = valueOf(node.test?.right, values);
        const limit = keyOf(node.test?.right);
        if (
            !key ||
            global(declaration.id, "$262") ||
            global(declaration.id, "globalThis") ||
            node.update?.kind !== "Update" ||
            node.update.operator !== "++" ||
            keyOf(node.update.argument) !== key ||
            node.test?.kind !== "Binary" ||
            node.test.operator !== "<" ||
            keyOf(node.test.left) !== key ||
            !["Identifier", "Literal"].includes(node.test.right.kind) ||
            limit === key ||
            !Number.isSafeInteger(initial) ||
            !Number.isSafeInteger(end) ||
            end - initial > 16
        )
            return;
        if (
            !node.body.body.some(
                (s) => s.kind === "ExpressionStatement" && start(s.expression),
            )
        )
            return;
        if (
            !node.body.body.every(
                (s) =>
                    s.kind === "Var" ||
                    (s.kind === "ExpressionStatement" && start(s.expression)),
            )
        )
            return;
        const baseline = new Map(values);
        for (const s of node.body.body)
            if (s.kind === "Var")
                for (const { id } of s.declarations) baseline.delete(keyOf(id));
        const before = found.length;
        for (let i = initial; i < end; i++) {
            const environment = new Map(baseline).set(key, i);
            for (const s of node.body.body) {
                if (s.kind === "ExpressionStatement" && start(s.expression)) {
                    record(s.expression, environment);
                } else if (!assignmentsInLoop(s, environment, key, limit)) {
                    // No partial compilation of a loop with unknown control
                    // flow. A reached unmatched start uses the host marker.
                    found.length = before;
                    return;
                }
            }
        }
    };

    const expression = (node) => {
        if (start(node)) {
            record(node, values);
            return;
        }
        forgetWrites(node);
    };
    for (const item of ast.body) {
        const node = item.kind === "Export" ? item.declaration : item;
        if (node?.kind === "Var") {
            for (const { id, init } of node.declarations) {
                if (!init) continue;
                const value = valueOf(init, values);
                const alias = receiver(init);
                expression(init);
                remember(id, undefined, value, alias, init);
            }
        } else if (node?.kind === "ExpressionStatement") {
            const expr = node.expression;
            if (expr.kind === "Assignment" && expr.operator === "=") {
                const kind = captureTarget(expr.left);
                const value = valueOf(expr.right, values);
                const alias = receiver(expr.right);
                expression(expr.right);
                remember(expr.left, kind, value, alias, expr.right);
            } else {
                expression(expr);
            }
        } else if (node?.kind === "For") {
            loop(node);
            forgetWrites(node);
        } else if (node?.kind === "Throw") {
            break;
        } else {
            forgetWrites(node);
        }
    }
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
        ? unavailable("agent.start")
        : 'function(){throw new Error("agent source was not compiled")}';
    return (
        "(function(root,sources,missing){root.$262.agent={start:function(source){var index=-1;for(var k=0;k<sources.length;k++)" +
        "if(sources[k]===source){index=k;sources[k]=null;break}" +
        "if(index<0)return missing();__nonaAgentStart(index)},broadcast:function(sab,id){__nonaAgentBroadcast(sab,id)}," +
        "getReport:function(){return __nonaAgentGetReport()},sleep:function(ms){__nonaAgentSleep(ms)},monotonicNow:function(){return Date.now()}}})(this," +
        JSON.stringify(sources) +
        "," +
        missing +
        ");\n"
    );
}
