// Shared sequential entry point for the hosted shell/PowerShell wrappers.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import {
    atomicJSON,
    validateManifest,
    loadAudit,
} from "./test262-audit-reports.mjs";

try {
    const [output = "work/test262-audit", group, ...extra] =
        process.argv.slice(2);
    if (
        extra.length ||
        process.env.TAG ||
        (process.env.JOBS && process.env.JOBS !== "1")
    )
        throw Error(
            "Use one immutable inventory with concurrency 1; rerun explicit TEST262_RERUN_IDS, not TAG/path overwrites",
        );
    const directory = resolve(output);
    mkdirSync(directory, { recursive: true });
    const setPath = join(directory, "audit-set.json");
    const shard = {
        id: "supported-contract",
        report: "t262-supported-contract.json",
    };
    if (existsSync(setPath)) loadAudit(directory, { resumeShard: shard });
    const report = join(directory, shard.report);
    const run = spawnSync(
        process.execPath,
        ["scripts/test262-smoke.mjs", ...(group ? [group] : [])],
        {
            stdio: "inherit",
            windowsHide: true,
            env: {
                ...process.env,
                TEST262_MODE: "supported-contract",
                TEST262_JOBS: "1",
                TEST262_REPORT: report,
                TEST262_PROGRESS_LOG: report + ".progress",
            },
        },
    );
    if (run.error) throw run.error;
    if (!existsSync(report))
        throw Error(
            "Audit stopped before its first snapshot. Retain the manifest and journal for resumption.",
        );
    const manifest = validateManifest(
        JSON.parse(readFileSync(report + ".inputs/manifest.json", "utf8")),
    );
    const set = {
        schema: 1,
        shards: [shard],
        cases: manifest.cases.map((row) => row.id),
    };
    if (existsSync(setPath)) {
        if (!isDeepStrictEqual(JSON.parse(readFileSync(setPath, "utf8")), set))
            throw Error("Incompatible retained shard inventory");
    } else atomicJSON(setPath, set);
    const audit = loadAudit(directory);
    const summary = spawnSync(
        process.execPath,
        ["scripts/test262-summary.mjs", directory],
        { stdio: "inherit", windowsHide: true },
    );
    if (run.status !== 0 || !audit.complete || summary.status !== 0)
        process.exitCode = 1;
} catch (error) {
    console.error(error.stack || error);
    process.exitCode = 1;
}
