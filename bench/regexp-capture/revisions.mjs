// One revision selection for timing, regression and driver jobs.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const defaultBaseline = "97c7af75fc80585e3d1574fbbeb2fe886ce172bf";
const shaPattern = /^[0-9a-f]{40}$/;

export function selectRevisions(eventName, event, workflowSha) {
    let baseline = defaultBaseline,
        candidate,
        driver = workflowSha,
        runs = "10";
    if (eventName === "pull_request") {
        const pr = event.pull_request;
        if (
            event.repository?.id !== 1386264067 ||
            event.repository.full_name !== "nona-friends/nona" ||
            pr?.head.repo?.id !== event.repository.id ||
            pr.head.repo.full_name !== event.repository.full_name ||
            pr.head.ref !== "nona/issue-713" ||
            pr.base.ref !== "main"
        )
            throw new Error("Only the same-repository #713 PR may profile");
        // GITHUB_SHA is a synthetic merge commit on pull_request events.
        candidate = driver = pr.head.sha;
    } else if (eventName === "workflow_dispatch") {
        baseline = event.inputs?.baseline || baseline;
        candidate = event.inputs?.candidate || driver;
        runs = event.inputs?.runs || runs;
    } else throw new Error("Unsupported profiling event: " + eventName);
    for (const [name, sha] of Object.entries({ baseline, candidate, driver }))
        if (!shaPattern.test(sha))
            throw new Error(name + " must be a full lowercase commit SHA");
    if (!/^\d+$/.test(runs) || Number(runs) < 10 || Number(runs) > 100)
        throw new Error("Require 10 to 100 measured runs");
    return { baseline, candidate, driver, runs: String(Number(runs)) };
}

const git = (checkout, args) =>
    execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();

export function verifyCheckout(checkout, expected) {
    if (expected !== undefined && !shaPattern.test(expected))
        throw new Error("Expected a full lowercase commit SHA");
    const actual = git(checkout, ["rev-parse", "--verify", "HEAD^{commit}"]);
    if (expected !== undefined && actual !== expected)
        throw new Error(
            `Checkout mismatch: ${checkout}: ${actual} != ${expected}`,
        );
    if (git(checkout, ["status", "--porcelain", "--untracked-files=no"]))
        throw new Error("Dirty pinned checkout: " + checkout);
    return actual;
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    const [command, checkout, expected] = process.argv.slice(2);
    if (command === "resolve") {
        const revisions = selectRevisions(
            process.env.GITHUB_EVENT_NAME,
            JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")),
            process.env.GITHUB_SHA,
        );
        verifyCheckout(checkout, revisions.driver);
        // Resolve every pin to a commit once, before either downstream job.
        // The public fetch needs no persisted checkout credential.
        for (const sha of new Set([
            revisions.baseline,
            revisions.candidate,
            revisions.driver,
        ])) {
            git(checkout, ["fetch", "--no-tags", "--depth=1", "origin", sha]);
            if (
                git(checkout, ["rev-parse", "--verify", sha + "^{commit}"]) !==
                sha
            )
                throw new Error(
                    "Pin does not resolve to the exact commit: " + sha,
                );
        }
        appendFileSync(
            process.env.GITHUB_OUTPUT,
            Object.entries(revisions)
                .map(([name, value]) => `${name}=${value}\n`)
                .join(""),
        );
        console.log(JSON.stringify(revisions, null, 2));
    } else if (command === "verify" && checkout && expected)
        console.log(verifyCheckout(checkout, expected));
    else
        throw new Error(
            "Usage: revisions.mjs resolve CHECKOUT | verify CHECKOUT SHA",
        );
}
