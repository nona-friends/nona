export const depthCheckpoints = [10, 100, 1000, 10000];
export const depthKinds = ["array", "object", "alternating"];

// Validate after saving the complete search, including failed boundary probes.
export function validateCandidateDepths(depths) {
    for (const kind of depthKinds) {
        const row = depths.find(
            (entry) => entry.variant === "after" && entry.kind === kind,
        );
        if (!row) throw new Error("Missing candidate depth probes: " + kind);
        for (const [size, result] of Object.entries(row.probes))
            if (result === "crash")
                throw new Error(`Candidate crash: ${kind} depth ${size}`);
        for (const size of depthCheckpoints) {
            const result = row.probes[size];
            if (result !== "success")
                throw new Error(
                    `Candidate checkpoint failed: ${kind} depth ${size} (${result ?? "missing"})`,
                );
        }
        if (row.storage?.classification !== "success")
            throw new Error(
                `Candidate storage failed: ${kind} depth ${row.maximumSuccessful} (${row.storage?.classification ?? "missing"})`,
            );
    }
}
