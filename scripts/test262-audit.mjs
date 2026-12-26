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
    if (existsSync(join(directory, "audit-set.json"))) loadAudit(directory);
    const report = join(directory, "t262-supported-contract.json");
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
    const manifest = validateManifest(
        JSON.parse(readFileSync(report + ".inputs/manifest.json", "utf8")),
    );
    const set = {
        schema: 1,
        shards: [
            {
                id: "supported-contract",
                report: "t262-supported-contract.json",
            },
        ],
        cases: manifest.cases.map((row) => row.id),
    };
    const setPath = join(directory, "audit-set.json");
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
    if (
        run.error ||
        run.status !== 0 ||
        !audit.complete ||
        summary.status !== 0
    )
        process.exitCode = 1;
} catch (error) {
    console.error(error.stack || error);
    process.exitCode = 1;
}
