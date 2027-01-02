import {
    CompileError,
    type Diagnostic,
    resolutionErrorCode,
} from "../diagnostics.js";
import type { ModuleHost, ModuleRecord } from "./modules.js";

/** Fail the entry's static closure at build time. Other graphs fail on load. */
export function deferModuleFailures(
    records: ModuleRecord[],
    failures: Map<ModuleRecord, Diagnostic>,
    hasEntry: boolean,
    host?: ModuleHost,
): void {
    // A later static path can reach a record first discovered lazily.
    // Propagate the original failure through static importers only, even
    // across cycles, before binding can mask it with a missing export.
    const parents: ModuleRecord[][] = records.map(() => []);
    for (const record of records)
        for (const child of record.staticRequests) parents[child]!.push(record);
    // Map iteration also visits each newly added parent once.
    for (const [record, diagnostic] of failures) {
        if (hasEntry && record.index === 0)
            throw new CompileError([diagnostic]);
        for (const parent of parents[record.index]!)
            if (!failures.has(parent) && parent.loadError === undefined)
                failures.set(parent, diagnostic);
        record.ast = { ...record.ast, body: [] };
        record.loadError = diagnostic.message;
        if (diagnostic.resolution) {
            record.loadError =
                host?.formatResolutionError?.(diagnostic) ??
                diagnostic.message + " imported from " + diagnostic.file;
            record.loadErrorCode = resolutionErrorCode(
                diagnostic.resolution.failure,
                "import",
            );
        }
    }
}
