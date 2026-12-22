import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
    defaultBaseline,
    selectRevisions,
    verifyCheckout,
} from "./revisions.mjs";

const head = "1".repeat(40),
    merge = "2".repeat(40);
const pr = () => ({
    repository: { id: 1386264067, full_name: "nona-friends/nona" },
    pull_request: {
        head: {
            sha: head,
            ref: "nona/issue-713",
            repo: { id: 1386264067, full_name: "nona-friends/nona" },
        },
        base: { ref: "main" },
    },
});

test("PR pins use the exact head for candidate and driver, never the merge SHA", () => {
    assert.deepEqual(selectRevisions("pull_request", pr(), merge), {
        baseline: defaultBaseline,
        candidate: head,
        driver: head,
        runs: "10",
    });
});

test("manual pins default to the diagnostic baseline and selected workflow commit", () => {
    assert.deepEqual(selectRevisions("workflow_dispatch", {}, head), {
        baseline: defaultBaseline,
        candidate: head,
        driver: head,
        runs: "10",
    });
    assert.deepEqual(
        selectRevisions(
            "workflow_dispatch",
            {
                inputs: {
                    baseline: head,
                    candidate: defaultBaseline,
                    runs: "12",
                },
            },
            merge,
        ),
        {
            baseline: head,
            candidate: defaultBaseline,
            driver: merge,
            runs: "12",
        },
    );
});

test("reject forks, unrelated branches and malformed pins or sample counts", () => {
    for (const field of ["repo", "ref", "sha"]) {
        const event = pr();
        event.pull_request.head[field] =
            field === "repo" ? { full_name: "fork/nona" } : "main";
        assert.throws(() => selectRevisions("pull_request", event, merge));
    }
    for (const repo of ["repository", "head"]) {
        const event = pr();
        const identity =
            repo === "repository"
                ? event.repository
                : event.pull_request.head.repo;
        identity.id += 1;
        assert.throws(() => selectRevisions("pull_request", event, merge));
    }
    for (const inputs of [
        { baseline: "97c7af75" },
        { candidate: "main" },
        { runs: "9" },
        { runs: "101" },
        { runs: "10.5" },
        { runs: "1e1" },
    ])
        assert.throws(() =>
            selectRevisions("workflow_dispatch", { inputs }, head),
        );
    assert.throws(() => selectRevisions("push", {}, head));
});

test("checkout verification rejects a different valid commit before building", () => {
    const checkout = fileURLToPath(new URL("../..", import.meta.url));
    const actual = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: checkout,
        encoding: "utf8",
    }).trim();
    // The working driver can be dirty while developing this test. A mismatch
    // must still fail before cleanliness or build checks.
    assert.throws(() => verifyCheckout(checkout, head), /Checkout mismatch/);
    assert.throws(
        () => verifyCheckout(checkout, actual.slice(0, 8)),
        /full lowercase/,
    );
});
