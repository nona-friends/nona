import { readFileSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileModuleHost } from "../dist/src/compiler.js";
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

// Realms are compiled in only for tests that create them (each adds a full runtime copy).
export const realmHarness =
    '(function(){var create=typeof __nonaCreateRealm==="function"?__nonaCreateRealm:undefined;delete globalThis.__nonaCreateRealm;' +
    "function wrap(g){var detach=g.ArrayBuffer.__nonaDetachInternal;delete g.ArrayBuffer.__nonaDetachInternal;" +
    'return {global:g,detachArrayBuffer:detach,gc:function(){},createRealm:createRealm,evalScript:function(){throw new g.SyntaxError("evalScript requires dynamic code")}}}' +
    'function createRealm(){if(!create)throw new Error("createRealm is unavailable");return wrap(create())}' +
    "$262.createRealm=createRealm;$262.global=globalThis;$262.gc=function(){}})();\n";
// $262.agent.start(source) arguments must be static strings: each is compiled
// into the image as a separate agent program (AOT has no runtime compilation).
export function agentSources(source, requireComplete = false) {
    // In audit mode let the AST match whitespace, comments and computed
    // literal properties. Keep the filtered runner's fast path unchanged.
    if (!requireComplete && !source.includes("agent.start")) return [];
    if (requireComplete && !source.includes("agent") && !source.includes("\\u"))
        return [];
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
        for (const [key, value] of Object.entries(node))
            if (key !== "span") visit(value);
    };
    visit(ast.body);
    return found;
}
export function agentHarness(sources, unavailable) {
    if (!sources.length) {
        if (!unavailable) return "";
        // Without worker programs codegen installs no native agent bindings.
        // Helpers may still extend the main agent or use its clock.
        return `$262.agent={start:${unavailable("agent.start")},broadcast:${unavailable("agent.broadcast")},getReport:${unavailable("agent.getReport")},sleep:${unavailable("agent.sleep")},monotonicNow:function(){return Date.now()}};\n`;
    }
    const missing = unavailable
        ? `return (${unavailable("agent.start")})()`
        : 'throw new Error("agent source was not compiled")';
    return (
        "var __nonaAgentSources=" +
        JSON.stringify(sources) +
        ";$262.agent={start:function(source){var index=-1;for(var k=0;k<__nonaAgentSources.length;k++)" +
        "if(__nonaAgentSources[k]===source){index=k;__nonaAgentSources[k]=null;break}" +
        "if(index<0)" +
        missing +
        ";__nonaAgentStart(index)},broadcast:function(sab,id){__nonaAgentBroadcast(sab,id)}," +
        "getReport:function(){return __nonaAgentGetReport()},sleep:function(ms){__nonaAgentSleep(ms)},monotonicNow:function(){return Date.now()}};\n"
    );
}
