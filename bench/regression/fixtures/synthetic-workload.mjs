// Isolated detector validation only. Never imported by ordinary benchmarks.
// Wall-clock waiting intentionally adds latency without burning CPU.
import { setTimeout as sleep } from "node:timers/promises";

const [revision, mode] = process.argv.slice(2);
if (
    !["base", "candidate"].includes(revision) ||
    !["unchanged", "slowdown", "failure"].includes(mode)
)
    throw new Error("Invalid synthetic workload arguments");
if (mode === "failure" && revision === "candidate") {
    console.error("synthetic correctness failure");
    process.exitCode = 7;
} else {
    await sleep(mode === "slowdown" && revision === "candidate" ? 750 : 250);
    console.log(JSON.stringify({ check: 741 }));
}
