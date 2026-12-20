import { requireHostTarget } from "../../src/target.js";

export const jsonBufferStrategies = [
    ["contiguous", "current"],
    ["contiguous", "adaptive"],
    ["segmented", "current"],
    ["segmented", "adaptive"],
] as const;

// The closing quote of head ends at byte 4092 (UTF-16) or 4094 (UTF-8).
// Rollback must discard the long key and its comma across a segment boundary.
export const jsonRollbackSource = `
function rollbackValue(n) {
    const value = {head:'a'.repeat(n)};
    value['😀'.repeat(3000)] = undefined;
    value.tail = ['é中😀', 42];
    return value;
}
`;

// Other targets still run the same serializers and exception paths.
const target = requireHostTarget();
export const diagnostics = target === "win32-x64" || target === "linux-x64";
export function configureDiagnostics(): void {
    if (diagnostics) process.env.NONA_MEMORY_DIAGNOSTICS = "1";
    else delete process.env.NONA_MEMORY_DIAGNOSTICS;
}

export function withJsonBuffers<T>(
    growth: string,
    reservation: string,
    body: () => T,
): T {
    const changes = {
        NONA_JSON_BUFFER: growth,
        NONA_JSON_RESERVATION: reservation,
        NONA_JSON_SEGMENT_BYTES: "4096",
    };
    const previous = Object.fromEntries(
        Object.keys(changes).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, changes);
    try {
        return body();
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}
