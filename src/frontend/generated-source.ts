import type { Span } from "../source.js";
import type * as A from "./ast.js";

// These subtrees are spliced into another program. Keep their own coordinates
// separate from the enclosing program's source, without changing AST shape,
// coverage ranges or Function.prototype.toString.
const generatedSources = new WeakMap<Span, string>();

export function generatedSource(span: Span) {
    return generatedSources.get(span);
}

export function recordGeneratedSource(
    program: A.Program,
    source: string | undefined,
): A.Program {
    if (source === undefined) return program;
    const pending: object[] = [program];
    while (pending.length) {
        const node = pending.pop()!;
        if ("span" in node && node.span)
            generatedSources.set(node.span as Span, source);
        for (const value of Object.values(node))
            if (value && typeof value === "object") pending.push(value);
    }
    return program;
}

/** Preserve function source text for functions compiled from eval code. */
export function attachSourceText(node: unknown, text: string): void {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
        for (const n of node) attachSourceText(n, text);
        return;
    }
    const n = node as A.Node & { sourceText?: string; sourceSpan?: Span };
    if (
        (n.kind === "FunctionExpression" || n.kind === "Function") &&
        n.sourceText === undefined
    ) {
        const span = n.sourceSpan ?? n.span;
        n.sourceText = text.slice(span.start, span.end);
    }
    for (const [key, value] of Object.entries(n))
        if (key !== "span" && key !== "sourceSpan")
            attachSourceText(value, text);
}
