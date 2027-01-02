/** Two immutable shape pairs per literal DefineField site, newest fill first. */
export const FieldCacheLayout = {
    from: 0,
    to: 8,
    entry: 16,
    size: 32,
} as const;
/** Diagnostic builds append one word per event to each field record. */
export const fieldCacheEvents = [
    "hit",
    "miss",
    "nonObject",
    "exotic",
    "nonExtensible",
    "dictionary",
    "own",
    "transitionLimit",
] as const;

/** Experimental fixed capacities are controls for #715; adaptive is production. */
export interface ReadCacheOptions {
    strategy?: 2 | 4 | 8 | "adaptive";
    diagnostics?: boolean;
}

export const extensionEntries = 6;
export const extensionThreshold = 3;
export const diagnosticShapeLimit = 32;
export const readCacheEvents = [
    "reads",
    "misses",
    "shapeLookup",
    "evictions",
    "extensionAllocations",
    "distinct",
    "distinctOverflow",
    "epochChanges",
    "unshaped",
    "primitive",
    "prototypeEpoch",
    "prototypeMiss",
    "accessor",
    "cell",
    "generic",
    ...Array.from({ length: 8 }, (_, i) => `hit${i}`),
] as const;

export function readCacheLayout(options: ReadCacheOptions = {}) {
    const adaptive = (options.strategy ?? "adaptive") === "adaptive";
    const shapeEntries = adaptive ? 2 : (options.strategy as number);
    const ownObject = 88 + 16 * shapeEntries;
    const baseSize = ownObject + 24;
    const diagnostic = baseSize + (adaptive ? 8 : 0);
    const shapes = diagnostic + 8 * (readCacheEvents.length + 1);
    const size = options.diagnostics
        ? shapes + 8 * diagnosticShapeLimit
        : diagnostic;
    return {
        epoch: 0,
        prototype: 8,
        node: 16,
        entry: 16,
        entries: 4,
        hash: 72,
        bit: 80,
        shape: 88,
        slot: 96,
        offset: 100,
        shapeEntry: 16,
        shapeEntries,
        ownObject,
        ownNode: ownObject + 8,
        ownEpoch: ownObject + 16,
        extension: baseSize,
        adaptive,
        diagnostic,
        shapes,
        size,
    };
}
export type ReadCacheLayout = ReturnType<typeof readCacheLayout>;
export function methodCacheLayout(options: ReadCacheOptions = {}) {
    const methods = readCacheLayout(options).size;
    return {
        methods,
        shape: 0,
        prototype: 8,
        node: 16,
        epoch: 24,
        entry: 32,
        entries: 4,
        size: methods + 128,
    };
}
