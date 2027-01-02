/** Host-independent contracts. Frontend/IR code must not import the disk store. */
export const stageSchemas = {
    "runtime-base": 1,
    parsing: 1,
    resolution: 1,
    binding: 2,
    lowering: 3,
    optimization: 3,
    "emitted-fragments": 3,
} as const;
export type CacheStage = keyof typeof stageSchemas;
export type KeyValue =
    | null
    | boolean
    | number
    | string
    | readonly KeyValue[]
    | { readonly [key: string]: KeyValue };
export type EffectiveFlags = Readonly<Record<string, KeyValue>>;

export interface CompilerFingerprint {
    version: string;
    /** Content fingerprint of the compiler build, not just its release number. */
    build: string;
}

export interface DependencyManifest {
    version: 1;
    /** Include negative resolution probes as well as successful resolutions. */
    entries: readonly {
        kind:
            | "source"
            | "exports"
            | "resolution"
            | "package"
            | "transitive"
            | "stage";
        identity: string;
        /** Content hash / upstream stage key, or null for a validated absence. */
        hash: string | null;
    }[];
}

interface MachineInputs {
    target: string;
    runtimeABI: string;
    flags: EffectiveFlags;
    /** All effective code-generation / whole-program assumptions. */
    assumptions: EffectiveFlags;
}
export interface StageInputs {
    "runtime-base": MachineInputs;
    parsing: { sourceHash: string; language: string; flags: EffectiveFlags };
    resolution: {
        requester: string;
        specifier: string;
        conditions: readonly string[];
        flags: EffectiveFlags;
    };
    binding: {
        parsingKey: string;
        resolutionKey: string;
        flags: EffectiveFlags;
    };
    lowering: { bindingKey: string; flags: EffectiveFlags };
    optimization: MachineInputs & {
        loweringKey: string;
        /** Reserved for a later profile consumer. null means no effective profile. */
        profileIdentity: string | null;
    };
    "emitted-fragments": MachineInputs & { optimizationKey: string };
}
export type StageRequest<S extends CacheStage = CacheStage> = {
    [K in S]: {
        stage: K;
        compiler: CompilerFingerprint;
        inputs: StageInputs[K];
        dependencies: DependencyManifest;
    };
}[S];

export type InvalidationReason =
    | "missing"
    | "inaccessible"
    | "corrupt"
    | "incompatible"
    | "payload-invalid"
    | "oversized"
    | "disabled"
    | "instrumentation"
    | "unsupported-target"
    | "unsupported-host"
    | "agent-program"
    | "schema-changed"
    | "compiler-changed"
    | "source-changed"
    | "dependencies-changed"
    | "resolution-changed"
    | "target-changed"
    | "runtime-abi-changed"
    | "flags-changed"
    | "assumptions-changed"
    | "profile-changed"
    | "inputs-changed";

export interface StageStatistics {
    hits: number;
    misses: number;
    bypasses: number;
    reasons: Partial<Record<InvalidationReason, number>>;
    bytesRead: { source: number; metadata: number; cache: number };
}
export type CacheLookup<T> =
    | { status: "hit"; key: string; value: T }
    | { status: "miss" | "bypass"; key: string; reason: InvalidationReason };

export interface StageCache {
    /** Explicitly disabled stores can skip constructing stage keys altogether. */
    readonly enabled?: boolean;
    /** Only this exact setter consumes its input synchronously without mutation or retention. */
    readonly snapshotWriter?: StageCache["set"];
    /** Optional diagnostics for configurations whose side effects cannot be replayed. */
    bypass?(stage: CacheStage, reason: InvalidationReason): void;
    get<T>(
        request: StageRequest,
        validate: (value: unknown) => value is T,
        previous?: StageRequest,
        /** A receipt can be well formed but disagree with current host facts. */
        validationFailure?: "payload-invalid" | "resolution-changed",
    ): CacheLookup<T>;
    set(request: StageRequest, value: unknown): boolean;
    /** Producers account for actual input reads; the store counts only its own reads. */
    recordRead(
        stage: CacheStage,
        kind: "source" | "metadata",
        bytes: number,
    ): void;
    statistics(): Record<CacheStage, StageStatistics>;
}

/** The codec preserves holes, but replay tables require every index.
 * Array.prototype.every skips missing entries. */
export function everyDense<T>(
    items: readonly T[],
    valid: (item: T, index: number) => boolean,
): boolean {
    for (let i = 0; i < items.length; i++)
        if (!Object.hasOwn(items, i) || !valid(items[i]!, i)) return false;
    return true;
}

/** Decide ownership using the reader that actually produced the value. A
 * getter can supply a different callback on every access. */
export function readStageSnapshot<T extends object>(
    cache: { store: StageCache; freshReader?: StageCache["get"] },
    request: StageRequest,
    validate: (value: unknown) => value is T,
    copy: (value: T) => T,
): T | undefined {
    const store = cache.store;
    const read = store.get<T>;
    const found = Reflect.apply(read, store, [request, validate]);
    if (found.status !== "hit") return undefined;
    return read === cache.freshReader ? found.value : copy(found.value);
}

/** Callers keep mutating IR and machine fragments after publication. A wrapper
 * can inherit the disk store's settings but retain or mutate its arguments.
 * Check the very same setter we call, including for accessor-backed stores.
 */
export function writeStageSnapshot<T>(
    store: StageCache,
    request: StageRequest,
    value: T,
    copy: (value: T) => T,
): void {
    const write = store.set;
    const snapshot = write === store.snapshotWriter ? value : copy(value);
    Reflect.apply(write, store, [request, snapshot]);
}
