import type { FrontendCache } from "../../frontend/parse-cache.js";
import {
    decodeStageValue,
    encodeStageValue,
} from "../../incremental-cache-codec.js";
import {
    everyDense,
    readStageSnapshot,
    writeStageSnapshot,
    type EffectiveFlags,
    type StageRequest,
} from "../../incremental-cache.js";
import type { FunctionIR } from "../../ir/model.js";
import type { OptimizationIdentity } from "../../ir/stage-cache.js";
import type {
    ApplicationEmission,
    NamedFragment,
    UnwindFunction,
} from "./model.js";
import { assemblerSerial, reserveAssemblerSerial } from "../x64/assembler.js";
import type { EmitContext } from "../x64/operations.js";

export interface EmissionState {
    fragments: NamedFragment[];
    functions: UnwindFunction[];
    literals: Map<string, string>;
    sources: Map<string, string>;
    /** When set, the emitter must use the resolver passed to it for all source reads. */
    readonly sourceRange?: EmitContext["sourceRange"];
    realmCodeTables: Set<string>;
    /** Private to one image while completed fragments are append-only. */
    prefix?: { indexed: number; names: Set<string> };
    allocations?: ReturnType<typeof allocationLog>;
}

// Emission only appends to these private tables. A Map/Set iterator observes
// later appends until next() reports done, so never probe past the known size.
function additions<T>(table: Iterable<T> & { readonly size: number }) {
    const cursor = table[Symbol.iterator]();
    let indexed = 0;
    return () => {
        const entries: T[] = [];
        while (indexed < table.size) {
            const entry = cursor.next();
            if (entry.done)
                throw new Error("Incomplete emission allocation log");
            entries.push(entry.value);
            indexed++;
        }
        return entries;
    };
}

function allocationLog(state: EmissionState) {
    const readLiterals = additions(state.literals),
        readSources = additions(state.sources),
        readRealms = additions(state.realmCodeTables);
    let prefix = "emission-allocations-v3";
    return (cache: FrontendCache) => {
        const literals = readLiterals(),
            sources = readSources(),
            realmCodeTables = readRealms();
        // Keep source allocation order and grouping. With the checked resolver
        // the function key below covers the contents of every possible lookup.
        if (literals.length || sources.length || realmCodeTables.length)
            prefix = cache.hash(
                JSON.stringify([
                    prefix,
                    literals,
                    state.sourceRange
                        ? sources.map(([, name]) => name)
                        : sources,
                    realmCodeTables,
                ]),
            );
        return { prefix, literals, sources, realmCodeTables };
    };
}

// newFunction is the only operation that requests a source range. The full
// optimized IR already keys the texts and spans in traversal order. Pair each
// distinct text with its incoming symbol, including absence (a new record).
function sourceBindings(fn: FunctionIR, sources: ReadonlyMap<string, string>) {
    const bindings = new Map<string, string | null>();
    for (const block of fn.blocks)
        for (const op of block.operations)
            if (op.kind === "newFunction" && op.sourceRange) {
                const { source } = op.sourceRange;
                if (!bindings.has(source))
                    bindings.set(source, sources.get(source) ?? null);
            }
    return bindings;
}

function incomingNames(state: EmissionState): ReadonlySet<string> {
    // Wait for a lookup that needs validation. Misses append ordinary
    // fragments, while hits append fragments only after label relocation.
    // Index both on the next lookup, never during validation of a candidate.
    const prefix = (state.prefix ??= { indexed: 0, names: new Set<string>() });
    while (prefix.indexed < state.fragments.length) {
        const fragment = state.fragments[prefix.indexed]!;
        prefix.names.add(fragment.name);
        for (const name of Object.keys(fragment.symbols))
            prefix.names.add(name);
        prefix.indexed++;
    }
    return prefix.names;
}

const integer = (n: unknown): n is number =>
    Number.isSafeInteger(n) && (n as number) >= 0;
const text = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const copy = <T>(value: T): T => decodeStageValue(encodeStageValue(value)) as T;

/** Only Assembler.unique labels contain two serial components. Map definitions
 * first, then symbolic references, never byte offsets or external symbol names.
 */
function labelName(
    name: string,
    labels: ApplicationEmission["labels"],
    first: number,
): string {
    const match = /^(.*?)\$(\d+)\$(.*)\$(\d+)$/.exec(name);
    if (!match) return name;
    const a = Number(match[2]),
        b = Number(match[4]);
    if (
        a < labels.first ||
        a >= labels.next ||
        b < labels.first ||
        b >= labels.next
    )
        return name;
    const delta = first - labels.first;
    return `${match[1]}$${a + delta}$${match[3]}$${b + delta}`;
}

function validEmission(
    value: unknown,
    state: EmissionState,
    id: string,
    bindings: ReadonlyMap<string, string | null> | undefined,
): value is ApplicationEmission {
    const p = value as ApplicationEmission | null;
    if (
        !p ||
        !integer(p.labels?.first) ||
        !integer(p.labels.next) ||
        p.labels.next <= p.labels.first ||
        !Number.isSafeInteger(
            assemblerSerial() + p.labels.next - p.labels.first,
        ) ||
        !Array.isArray(p.fragments) ||
        !Array.isArray(p.functions) ||
        !Array.isArray(p.realmCodeTables) ||
        !everyDense(p.realmCodeTables, text)
    )
        return false;
    const incoming = incomingNames(state);
    const names = new Set<string>();
    for (const f of p.fragments) {
        if (
            !f ||
            !text(f.name) ||
            incoming.has(f.name) ||
            names.has(f.name) ||
            ![".text", ".data", ".rdata"].includes(f.section) ||
            !(f.bytes instanceof Uint8Array) ||
            !Array.isArray(f.fixups) ||
            !f.symbols ||
            typeof f.symbols !== "object" ||
            (f.alignment !== undefined &&
                (!integer(f.alignment) ||
                    f.alignment < 1 ||
                    f.alignment > 65536 ||
                    (f.alignment & (f.alignment - 1)) !== 0)) ||
            f.listing !== undefined ||
            f.syscalls !== undefined
        )
            return false;
        names.add(f.name);
        for (const [name, offset] of Object.entries(f.symbols)) {
            if (
                !text(name) ||
                !integer(offset) ||
                offset > f.bytes.length ||
                incoming.has(name) ||
                (names.has(name) && name !== f.name)
            )
                return false;
            names.add(name);
        }
        for (const fixup of f.fixups) {
            if (
                !fixup ||
                !["rel32", "rva32", "va64"].includes(fixup.kind) ||
                !integer(fixup.offset) ||
                !Number.isSafeInteger(fixup.addend) ||
                fixup.offset + (fixup.kind === "va64" ? 8 : 4) >
                    f.bytes.length ||
                !text(fixup.target)
            )
                return false;
        }
    }
    if (!names.has(id) || !names.has(id + ".end")) return false;
    const pairs = (entries: unknown, table: Map<string, string>): boolean => {
        if (!Array.isArray(entries)) return false;
        const keys = new Set<string>();
        return everyDense(
            entries,
            (pair) =>
                Array.isArray(pair) &&
                pair.length === 2 &&
                typeof pair[0] === "string" &&
                text(pair[1]) &&
                !table.has(pair[0]) &&
                !keys.has(pair[0]) &&
                !!keys.add(pair[0]) &&
                (names.has(pair[1]) || incoming.has(pair[1])),
        );
    };
    return (
        pairs(p.literals, state.literals) &&
        pairs(p.sources, state.sources) &&
        (!bindings ||
            p.sources.every(
                ([source, name]) =>
                    bindings.get(source) === null && names.has(name),
            )) &&
        p.functions.length > 0 &&
        everyDense(
            p.functions,
            (fn) =>
                fn &&
                names.has(fn.begin) &&
                names.has(fn.end) &&
                integer(fn.prologSize) &&
                fn.prologSize <= 255 &&
                integer(fn.stackAllocation) &&
                (fn.allocationCodeOffset === undefined ||
                    integer(fn.allocationCodeOffset)) &&
                Array.isArray(fn.savedRegisters) &&
                everyDense(
                    fn.savedRegisters,
                    (r) =>
                        r &&
                        integer(r.register) &&
                        r.register < 32 &&
                        integer(r.codeOffset) &&
                        integer(r.stackOffset),
                ) &&
                (fn.pushedRegisters === undefined ||
                    (Array.isArray(fn.pushedRegisters) &&
                        everyDense(
                            fn.pushedRegisters,
                            (r) =>
                                r &&
                                integer(r.register) &&
                                r.register < 16 &&
                                integer(r.codeOffset),
                        ))),
        )
    );
}

/** Conservative allocation precondition: a changed prefix may reduce reuse, but
 * cannot retain stale literal IDs, descriptor numbers, source IDs or GC maps.
 * Label serials alone are relocatable and do not constrain the lookup key.
 */
export function cachedEmission(
    cache: FrontendCache,
    identity: OptimizationIdentity,
    fn: FunctionIR,
    state: EmissionState,
    context: EffectiveFlags,
    emit: (resolveSource?: EmitContext["sourceRange"]) => void,
): void {
    const allocations = (state.allocations ??= allocationLog(state));
    // Includes the initial runtime tables and allocations replayed on hits.
    const { prefix } = allocations(cache);
    const { sourceRange } = state;
    const bindings = sourceRange
        ? sourceBindings(fn, state.sources)
        : undefined;
    const request: StageRequest<"emitted-fragments"> = {
        stage: "emitted-fragments",
        compiler: cache.compiler,
        inputs: {
            optimizationKey: cache.hash(encodeStageValue(fn)),
            target: identity.target,
            runtimeABI: identity.runtimeABI,
            flags: { ...identity.flags, unit: fn.id },
            assumptions: {
                ...identity.assumptions,
                profileIdentity: identity.profileIdentity ?? null,
                context,
                allocation: cache.hash(
                    JSON.stringify([
                        state.fragments.length,
                        prefix,
                        bindings ? [...bindings.values()] : null,
                    ]),
                ),
            },
        },
        dependencies: { version: 1, entries: [] },
    };
    const p = readStageSnapshot(
        cache,
        request,
        (v): v is ApplicationEmission =>
            validEmission(v, state, fn.id, bindings),
        copy,
    );
    if (p) {
        // Relocation mutates labels. Only a private decode can be relocated in place.
        const first = assemblerSerial();
        const labels = new Map(
            p.fragments.flatMap((f) =>
                Object.keys(f.symbols).map(
                    (name) => [name, labelName(name, p.labels, first)] as const,
                ),
            ),
        );
        const rename = (name: string) => labels.get(name) ?? name;
        for (const f of p.fragments) {
            f.symbols = Object.fromEntries(
                Object.entries(f.symbols).map(([name, offset]) => [
                    rename(name),
                    offset,
                ]),
            );
            for (const fixup of f.fixups) fixup.target = rename(fixup.target);
        }
        for (const fn of p.functions) {
            fn.begin = rename(fn.begin);
            fn.end = rename(fn.end);
        }
        state.fragments.push(...p.fragments);
        state.functions.push(...p.functions);
        for (const [key, name] of p.literals) state.literals.set(key, name);
        for (const [key, name] of p.sources) state.sources.set(key, name);
        for (const name of p.realmCodeTables) state.realmCodeTables.add(name);
        reserveAssemblerSerial(first + p.labels.next - p.labels.first);
        return;
    }
    const fragments = state.fragments.length,
        functions = state.functions.length,
        first = assemblerSerial();
    // A future emitter reading a source outside the projection must never
    // publish a transaction with an incomplete key.
    let complete = true;
    if (sourceRange && bindings)
        emit((range) => {
            if (!bindings.has(range.source)) complete = false;
            return sourceRange(range);
        });
    else emit();
    const { literals, sources, realmCodeTables } = allocations(cache);
    if (!complete) return;
    const payload: ApplicationEmission = {
        fragments: state.fragments.slice(fragments),
        functions: state.functions.slice(functions),
        literals,
        sources,
        realmCodeTables,
        labels: { first, next: assemblerSerial() },
    };
    writeStageSnapshot(cache.store, request, payload, copy);
}
