import { lex } from "../../dist/src/frontend/lexer.js";
import { parse } from "../../dist/src/frontend/parser.js";
import { bind } from "../../dist/src/frontend/binder.js";
import { lower } from "../../dist/src/ir/lower.js";
import { naturalLoops } from "../../dist/src/ir/typed-loops.js";
import { analyzeLiveness } from "../../dist/src/ir/liveness.js";
import { patterns, match } from "./matcher.mjs";

export const tree = (src) => parse(lex(src));
export function frontend(src) {
    const ast = tree(src),
        bound = bind(ast);
    // Recipes describe a single loop nest before native guards clone inner loops.
    const ir = lower(bound, { inline: true, stage: "coalesced" });
    const plans = new Map();
    for (const fn of ir.functions) {
        const def = bound.functions.find((f) => fn.id === "js.fn." + f.index);
        if (!def) continue;
        const byId = new Map(fn.blocks.map((b) => [b.id, b])),
            live = analyzeLiveness(fn);
        const seen = new Set();
        for (const { header } of naturalLoops(fn, byId))
            for (const pat of patterns) {
                const plan = match(pat, header, byId, live);
                if (!plan) continue;
                const { args, r } = plan;
                const iv = args.at(-1).slot;
                if (args.some((a) => a.slot >= fn.localCount)) continue;
                if (!plans.has(def.declaration))
                    plans.set(def.declaration, new Map());
                const map = plans.get(def.declaration);
                if (seen.has(iv) && map.get(iv)?.r.name !== r.name) {
                    map.set(iv, null);
                    continue;
                }
                map.set(iv, plan);
                seen.add(iv);
            }
    }
    return { ast, bound, plans };
}
// A structural matcher for loop-local rewrites. Property names, constants,
// operators and control flow must match. Identifiers may be renamed, but
// no two symbols may alias. Compare only semantic AST fields.
export function pattern(src) {
    const templ = tree(src).body;
    const skip = new Set(["span", "source", "strict", "parenthesizedTarget"]);
    return (body) => {
        const dict = new Map();
        function same(a, b) {
            if (a === b) return true;
            if (
                !a ||
                !b ||
                typeof a !== "object" ||
                typeof b !== "object" ||
                a.kind !== b.kind
            )
                return false;
            if (Array.isArray(a))
                return (
                    Array.isArray(b) &&
                    a.length === b.length &&
                    a.every((v, i) => same(v, b[i]))
                );
            if (a.kind === "Identifier") {
                if (dict.has(a.name)) return dict.get(a.name) === b.name;
                if ([...dict.values()].includes(b.name)) return false;
                dict.set(a.name, b.name);
                return true;
            }
            const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
            for (const k of fields)
                if (!skip.has(k) && !same(a[k], b[k])) return false;
            return true;
        }
        return same(templ, body) ? Object.fromEntries(dict) : null;
    };
}
