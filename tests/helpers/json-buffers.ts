export const jsonBufferStrategies = [
    ["contiguous", "current"],
    ["contiguous", "adaptive"],
    ["segmented", "current"],
    ["segmented", "adaptive"],
] as const;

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
