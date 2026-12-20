import { createHash } from "node:crypto";
import {
    stageSchemas,
    type InvalidationReason,
    type StageRequest,
} from "./incremental-cache.js";

/** Hash the actual bytes read, never timestamps or file sizes. */
export function sourceContentHash(source: string | Uint8Array): string {
    return createHash("sha256").update(source).digest("hex");
}

/** Canonical JSON for key inputs only. Graph payloads use the separate codec. */
function canonical(value: unknown): string {
    if (
        value === null ||
        typeof value === "boolean" ||
        typeof value === "string"
    )
        return JSON.stringify(value);
    if (typeof value === "number" && Number.isFinite(value))
        return Object.is(value, -0) ? "-0" : JSON.stringify(value);
    if (Array.isArray(value)) {
        if (
            Object.getPrototypeOf(value) !== Array.prototype ||
            Object.getOwnPropertySymbols(value).length ||
            Object.getOwnPropertyNames(value).length !== value.length + 1
        )
            throw new Error("Invalid key array");
        for (let i = 0; i < value.length; i++) {
            const descriptor = Object.getOwnPropertyDescriptor(
                value,
                String(i),
            );
            if (
                !descriptor ||
                !("value" in descriptor) ||
                !descriptor.enumerable
            )
                throw new Error("Invalid key array element");
        }
        return "[" + value.map(canonical).join(",") + "]";
    }
    if (
        typeof value !== "object" ||
        !value ||
        Object.getPrototypeOf(value) !== Object.prototype ||
        Object.getOwnPropertySymbols(value).length
    )
        throw new Error("Invalid cache key value");
    return (
        "{" +
        Object.getOwnPropertyNames(value)
            .sort()
            .map((key) => {
                const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
                if (!("value" in descriptor) || !descriptor.enumerable)
                    throw new Error("Invalid key property");
                return JSON.stringify(key) + ":" + canonical(descriptor.value);
            })
            .join(",") +
        "}"
    );
}

const fields = {
    "runtime-base": {
        target: "string",
        runtimeABI: "string",
        flags: "flags",
        assumptions: "flags",
    },
    parsing: { sourceHash: "string", language: "string", flags: "flags" },
    resolution: {
        requester: "string",
        specifier: "string",
        conditions: "strings",
        flags: "flags",
    },
    binding: { parsingKey: "string", resolutionKey: "string", flags: "flags" },
    lowering: { bindingKey: "string", flags: "flags" },
    optimization: {
        loweringKey: "string",
        target: "string",
        runtimeABI: "string",
        flags: "flags",
        assumptions: "flags",
        profileIdentity: "nullable-string",
    },
    "emitted-fragments": {
        optimizationKey: "string",
        target: "string",
        runtimeABI: "string",
        flags: "flags",
        assumptions: "flags",
    },
} as const;

function exact(value: object, keys: readonly string[]): void {
    if (Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0"))
        throw new Error("Invalid cache contract fields");
}

/** Reject unknown stage inputs rather than silently forgetting a new assumption. */
export function stageDescriptor(request: StageRequest): string {
    exact(request, ["stage", "compiler", "inputs", "dependencies"]);
    if (!Object.hasOwn(stageSchemas, request.stage))
        throw new Error("Unknown cache stage");
    exact(request.compiler, ["version", "build"]);
    if (
        !request.compiler.version ||
        typeof request.compiler.version !== "string" ||
        !request.compiler.build ||
        typeof request.compiler.build !== "string"
    )
        throw new Error("Missing compiler fingerprint");
    const schema = fields[request.stage];
    exact(request.inputs, Object.keys(schema));
    for (const [key, kind] of Object.entries(schema)) {
        const value = (request.inputs as unknown as Record<string, unknown>)[
            key
        ];
        const valid =
            kind === "string"
                ? typeof value === "string" && value.length > 0
                : kind === "nullable-string"
                  ? value === null ||
                    (typeof value === "string" && value.length > 0)
                  : kind === "strings"
                    ? Array.isArray(value) &&
                      value.every((v) => typeof v === "string")
                    : value !== null &&
                      typeof value === "object" &&
                      !Array.isArray(value);
        if (!valid) throw new Error("Invalid cache stage input: " + key);
    }
    exact(request.dependencies, ["version", "entries"]);
    if (
        request.dependencies.version !== 1 ||
        !Array.isArray(request.dependencies.entries)
    )
        throw new Error("Invalid dependency manifest");
    const identities = new Set<string>();
    const entries = request.dependencies.entries
        .map((entry) => {
            exact(entry, ["kind", "identity", "hash"]);
            if (
                ![
                    "source",
                    "exports",
                    "resolution",
                    "package",
                    "transitive",
                    "stage",
                ].includes(entry.kind) ||
                typeof entry.identity !== "string" ||
                !entry.identity ||
                !(
                    entry.hash === null ||
                    (typeof entry.hash === "string" && entry.hash.length > 0)
                )
            )
                throw new Error("Invalid cache dependency");
            const identity = canonical([entry.kind, entry.identity]);
            if (identities.has(identity))
                throw new Error("Duplicate cache dependency");
            identities.add(identity);
            return entry;
        })
        .sort((a, b) =>
            canonical(a) < canonical(b)
                ? -1
                : canonical(a) > canonical(b)
                  ? 1
                  : 0,
        );
    return canonical({
        ...request,
        schema: stageSchemas[request.stage],
        dependencies: { version: 1, entries },
    });
}

export function stageCacheKey(request: StageRequest): string {
    return sourceContentHash(stageDescriptor(request));
}

/** Callers retaining the previous manifest can explain a content-addressed miss. */
export function stageInvalidations(
    previous: StageRequest,
    next: StageRequest,
): InvalidationReason[] {
    const a = JSON.parse(stageDescriptor(previous)),
        b = JSON.parse(stageDescriptor(next));
    const reasons: InvalidationReason[] = [];
    if (a.stage !== b.stage || a.schema !== b.schema)
        reasons.push("schema-changed");
    if (canonical(a.compiler) !== canonical(b.compiler))
        reasons.push("compiler-changed");
    if (canonical(a.dependencies) !== canonical(b.dependencies))
        reasons.push("dependencies-changed");
    const changes: Record<string, InvalidationReason> = {
        sourceHash: "source-changed",
        parsingKey: "source-changed",
        resolutionKey: "resolution-changed",
        requester: "resolution-changed",
        specifier: "resolution-changed",
        conditions: "resolution-changed",
        target: "target-changed",
        runtimeABI: "runtime-abi-changed",
        flags: "flags-changed",
        assumptions: "assumptions-changed",
        profileIdentity: "profile-changed",
    };
    for (const key of new Set([
        ...Object.keys(a.inputs),
        ...Object.keys(b.inputs),
    ])) {
        if (
            (Object.hasOwn(a.inputs, key)
                ? canonical(a.inputs[key])
                : undefined) !==
            (Object.hasOwn(b.inputs, key)
                ? canonical(b.inputs[key])
                : undefined)
        )
            reasons.push(changes[key] ?? "inputs-changed");
    }
    return [...new Set(reasons)];
}
