#!/usr/bin/env node
// No Test262 checkout is needed: all accounting uses frozen inventories.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
    loadAudit,
    summarize,
    compareAudits,
    compareLegacy,
    atomicJSON,
} from "./test262-audit-reports.mjs";

try {
    const args = process.argv.slice(2),
        directory = args.shift();
    let comparison, annotations, output;
    while (args.length) {
        const flag = args.shift(),
            value = args.shift();
        if (!value) throw Error(`Missing value for ${flag}`);
        if (flag === "--compare") comparison = value;
        else if (flag === "--classifications")
            annotations = JSON.parse(readFileSync(value, "utf8"));
        else if (flag === "--json") output = value;
        else throw Error(`Unknown option: ${flag}`);
    }
    if (!directory)
        throw Error(
            "usage: test262-summary.mjs <directory> [--compare <directory>] [--classifications <file>] [--json <file>]",
        );
    const audit = loadAudit(directory),
        summary = summarize(audit, annotations);
    if (comparison)
        summary.comparison = existsSync(join(comparison, "audit-set.json"))
            ? compareAudits(audit, loadAudit(comparison))
            : compareLegacy(audit, comparison);
    atomicJSON(output || join(directory, "summary.json"), summary);
    for (const [category, counts] of Object.entries(summary.categories))
        console.log(`${category}: ${JSON.stringify(counts)}`);
    console.log(
        `total: ${JSON.stringify(summary.counts)}; missing ${summary.missing}; infrastructure ${summary.infrastructure.length}; complete ${summary.complete}`,
    );
    if (!summary.complete) process.exitCode = 1;
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
