// Preserve the historical filtered CI runner; full supported-contract selection
// and faithful variant execution are an explicit, independently pinned mode.
const mode = process.env.TEST262_MODE || "filtered";
if (mode === "supported-contract") {
    const { runAudit } = await import("./test262-audit-runner.mjs");
    runAudit();
} else if (mode === "filtered") {
    await import("./test262-filtered.mjs");
} else {
    throw Error(`Unknown Test262 mode: ${mode}`);
}
