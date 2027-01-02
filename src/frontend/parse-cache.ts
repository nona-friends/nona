import type * as A from "./ast.js";
import { lex } from "./lexer.js";
import { parse } from "./parser.js";
import { computedMembers, recordKeptUsage } from "./link-usage.js";
import {
    everyDense,
    type CompilerFingerprint,
    type StageCache,
    type StageRequest,
} from "../incremental-cache.js";

/** Supplied by the embedding host; independent of runtime-base caching. */
export interface FrontendCache {
    store: StageCache;
    /** Only this exact reader returns an independently decoded graph on every hit. */
    freshReader?: StageCache["get"];
    compiler: CompilerFingerprint;
    /** Stable content hash, supplied by the host (sourceContentHash on Node). */
    hash(source: string): string;
}

interface ParsedSource {
    program: A.Program;
    /** References into program, preserved by the stage graph codec. */
    computed: A.Member[];
}

/** Iterative data-only clone for frontend ASTs, binding maps and source analysis. Unlike a
 * JSON round trip it preserves aliases, undefined, BigInt and negative zero.
 * It also works on browser/self-hosted compilers without structuredClone.
 */
export function cloneFrontendValue<T>(value: T): T {
    const seen = new Map<object, object>(),
        pending: [object, object][] = [];
    const copy = (item: unknown): unknown => {
        if (!item || typeof item !== "object") return item;
        let result = seen.get(item);
        if (!result) {
            result =
                item instanceof Map
                    ? new Map()
                    : item instanceof Set
                      ? new Set()
                      : Array.isArray(item)
                        ? new Array(item.length)
                        : {};
            seen.set(item, result);
            pending.push([item, result]);
        }
        return result;
    };
    const result = copy(value);
    for (let index = 0; index < pending.length; index++) {
        const [original, target] = pending[index]!;
        if (original instanceof Map) {
            for (const [key, child] of original)
                (target as Map<unknown, unknown>).set(copy(key), copy(child));
        } else if (original instanceof Set) {
            for (const child of original)
                (target as Set<unknown>).add(copy(child));
        }
        for (const [key, child] of Object.entries(original))
            Object.defineProperty(target, key, {
                value: copy(child),
                enumerable: true,
                writable: true,
                configurable: true,
            });
    }
    return result as T;
}

export function computedSyntax(program: A.Program): A.Member[] {
    const result: A.Member[] = [],
        pending: unknown[] = [program];
    const seen = new Set<object>();
    while (pending.length) {
        const value = pending.pop();
        if (!value || typeof value !== "object" || seen.has(value)) continue;
        seen.add(value);
        if (
            (value as A.Node).kind === "Member" &&
            computedMembers.has(value as A.Member)
        )
            result.push(value as A.Member);
        for (const child of Object.values(value)) pending.push(child);
    }
    return result;
}

/** Clone together with external parser metadata, before any lowering or binding. */
export function cloneParsedProgram(program: A.Program): A.Program {
    const copy = cloneFrontendValue({
        program,
        computed: computedSyntax(program),
    });
    for (const member of copy.computed) computedMembers.add(member);
    return copy.program;
}

export function parsingRequest(
    cache: FrontendCache,
    source: string,
    language: string,
): StageRequest<"parsing"> {
    return {
        stage: "parsing",
        compiler: cache.compiler,
        inputs: { sourceHash: cache.hash(source), language, flags: {} },
        dependencies: { version: 1, entries: [] },
    };
}

/** Top-level statements are dense even when array literals contain elisions. */
export function denseProgramBody(body: A.Statement[]): boolean {
    return (
        Array.isArray(body) &&
        everyDense(body, (statement) => typeof statement?.kind === "string")
    );
}

/** Replaying the AST walk also restores cross-source strings/dynamic-key state.
 * Usage booleans alone lose those interactions and detached builtin semantics.
 */
export function parseSource(
    source: string,
    module = false,
    cache?: FrontendCache,
): A.Program {
    if (!cache || cache.store.enabled === false) {
        cache?.store.bypass?.("parsing", "disabled");
        return parse(lex(source, { module }), { module });
    }
    const request = parsingRequest(cache, source, module ? "module" : "script");
    const found = cache.store.get<ParsedSource>(
        request,
        (value): value is ParsedSource => {
            const item = value as ParsedSource | null;
            return (
                !!item &&
                item.program?.kind === "Program" &&
                item.program.source === source &&
                denseProgramBody(item.program.body) &&
                !!item.program.module === module &&
                Array.isArray(item.computed) &&
                everyDense(item.computed, (member) => member?.kind === "Member")
            );
        },
    );
    if (found.status === "hit") {
        // Stores may return shared in-memory values, so always reconstruct.
        const copy = cloneFrontendValue(found.value);
        for (const member of copy.computed) computedMembers.add(member);
        recordKeptUsage(copy.program);
        return copy.program;
    }
    const program = parse(lex(source, { module }), { module });
    cache.store.set(
        request,
        cloneFrontendValue({ program, computed: computedSyntax(program) }),
    );
    return program;
}

/** Source-only analysis. Never use for facades, host inventories or bound ASTs. */
export function sourceAnalysis<T>(
    source: string,
    language: string,
    cache: FrontendCache | undefined,
    analyze: () => T,
    validate: (value: unknown) => value is T,
): T {
    if (!cache || cache.store.enabled === false) {
        cache?.store.bypass?.("parsing", "disabled");
        return analyze();
    }
    const request = parsingRequest(cache, source, language);
    const found = cache.store.get(request, validate);
    if (found.status === "hit") return cloneFrontendValue(found.value);
    const value = analyze();
    cache.store.set(request, cloneFrontendValue(value));
    return value;
}

export function stringLists(value: unknown, names: readonly string[]): boolean {
    return (
        !!value &&
        typeof value === "object" &&
        names.every((name) => {
            const list = (value as Record<string, unknown>)[name];
            return (
                Array.isArray(list) &&
                everyDense(list, (item) => typeof item === "string")
            );
        })
    );
}
