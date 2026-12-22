// Reproduce the saved summary from the raw samples at the measured source SHA.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../lib/json-memory.mjs";
import { evidenceDigest, validateReport } from "./compare.mjs";
import { render } from "./markdown.mjs";
import { summarizeRun } from "./report.mjs";

const [directory] = process.argv.slice(2);
assert.ok(directory, "Usage: node bench/json/verify.mjs <report-directory>");
const report = JSON.parse(readFileSync(join(directory, "json.json"), "utf8"));
validateReport(report);
const raw = readFileSync(
    join(directory, report.raw.directory, report.raw.samples),
);
assert.equal(sha256(raw), report.raw.sha256, "Raw sample digest mismatch");
const rebuilt = summarizeRun(JSON.parse(raw), report.raw);
// Offline verification may run on another OS or at a later date. Preserve the
// measurement host's recorded context while checking every derived statistic.
for (const field of ["date", "os", "release", "arch"])
    rebuilt.info[field] = report.info[field];
assert.equal(
    evidenceDigest(rebuilt),
    report.digest,
    "Summary differs from raw samples",
);
assert.equal(render(report), report.md, "Markdown does not match the report");
assert.equal(
    readFileSync(join(directory, "json.md"), "utf8"),
    report.md + "\n",
    "Saved Markdown differs from the rendered report",
);
console.log("Verified JSON report and raw samples: " + report.digest);
