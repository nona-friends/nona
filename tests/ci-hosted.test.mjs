import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createActionsClient,
    measure,
    writeReport,
} from "../scripts/ci-metrics.mjs";
import { median, profile } from "../scripts/ci-weights.mjs";
import {
    assignShards,
    loadTimings,
    windowsWeights,
} from "../scripts/run-shard.mjs";
import { sameRevision, select } from "../scripts/ci-pr.mjs";
import { builtinShards } from "../scripts/native-builtins.mjs";
import { loadSuites, suiteTests, testNames } from "../scripts/run-suite.mjs";
import { partition, combine } from "../scripts/ci-test262.mjs";

test("profile medians ignore missing files and isolated Agent reserves three slots", () => {
    assert.equal(median([1, 5, 7, 2]), 3.5);
    assert.deepEqual(
        profile(
            [1, 3, 300].map((n) => ({ seconds: new Map([["a", n]]) })),
            ["a", "b"],
        ),
        { a: 3 },
    );
    const all = loadTimings(".", "all"),
        marked = loadTimings(".", "marked");
    assert.notEqual(all["http-agent"], marked["http-agent"]);
    assert.equal(windowsWeights(all)["http-agent"], 3 * all["http-agent"]);
    const names = testNames().filter((n) => !n.startsWith("program-corpus"));
    for (const source of [all, marked]) {
        const split = assignShards(names, windowsWeights(source), 4);
        assert.deepEqual(split.flat().sort(), names);
        assert.equal(
            split.filter((batch) => batch.includes("http-agent")).length,
            1,
        );
    }
});

test("timings distinguish a cancelled queue entry, job wait and first failure", () => {
    const time = (n) => new Date(n * 1000).toISOString();
    const run = { created_at: time(0), updated_at: time(200) };
    const jobs = [1, 2, 3, 4].map((n) => ({
        runner_id: 1,
        name: "PR / windows (" + n + "/4)",
        created_at: time(10),
        started_at: time(100),
        completed_at: time(100 + n),
        conclusion: n === 2 ? "failure" : "success",
    }));
    const m = measure(run, [
        ...jobs,
        {
            created_at: time(0),
            started_at: time(0),
            completed_at: time(200),
            conclusion: "cancelled",
            steps: [],
        },
    ]);
    assert.deepEqual(
        [m.wall, m.wait, m.compute, m.first, m.spread],
        [200, 90, 10, 102, 3],
    );
});

const timingRun = {
    id: 123,
    workflow_id: 45,
    event: "push",
    run_attempt: 2,
    conclusion: "success",
    html_url: "https://example.test/runs/123",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:02:00Z",
};

function timingJob(name) {
    return {
        name,
        runner_id: 1,
        created_at: timingRun.created_at,
        started_at: "2026-01-01T00:00:06Z",
        completed_at: "2026-01-01T00:00:18Z",
        conclusion: "success",
    };
}

function mockActions(request, options) {
    let elapsedMs = 0;
    const calls = [];
    const waits = [];
    const diagnostics = [];
    const api = createActionsClient({
        repository: "40oleg/nona",
        token: "fixture-secret",
        random: () => 0.5,
        now: () => elapsedMs,
        logRetry: (line) => diagnostics.push(line),
        wait: async (ms) => {
            waits.push(ms);
            elapsedMs += ms;
        },
        request: (url, init) => {
            const route = new URL(url);
            const page = route.searchParams.get("page");
            calls.push(
                page === null
                    ? "recent"
                    : route.pathname.split("/")[6] + "/" + page,
            );
            return request(route, page, init);
        },
        ...options,
    });
    return {
        api,
        calls,
        waits,
        diagnostics,
        advance: (ms) => (elapsedMs += ms),
    };
}

test("timing report retries the same middle page and counts each successful page once", async () => {
    let middleFailures = 0;
    const date = new Date("2026-01-01T00:00:00Z");
    const { api, calls, waits, diagnostics } = mockActions(
        (route, page) => {
            if (page === null)
                return Response.json({ workflow_runs: [timingRun] });
            assert.match(route.pathname, /runs\/123\/attempts\/2\/jobs$/);
            if (page === "2") {
                if (middleFailures++ === 0)
                    throw new TypeError("fetch failed", {
                        cause: {
                            code: "ECONNRESET",
                            message: "fixture-secret",
                        },
                    });
                if (middleFailures === 2)
                    return new Response("fixture-secret", {
                        status: 429,
                        headers: {
                            "Retry-After": new Date(+date + 2000).toUTCString(),
                        },
                    });
            }
            return Response.json({
                jobs: [timingJob("job " + page)],
                total_count: 3,
            });
        },
        { wallNow: () => +date },
    );
    const summaries = [];
    await writeReport(timingRun, {
        api,
        append: (summary) => summaries.push(summary),
    });
    assert.deepEqual(calls, [
        "recent",
        "123/1",
        "123/2",
        "123/2",
        "123/2",
        "123/3",
    ]);
    assert.deepEqual(waits, [375, 2000]);
    assert.deepEqual(diagnostics, [
        "Actions API temporary transport failure on attempt 1/4. Retrying in 375 ms.",
        "Actions API HTTP 429 on attempt 2/4. Retrying in 2000 ms.",
    ]);
    assert.equal(summaries.length, 1);
    assert.match(
        summaries[0],
        /\[123\].* \| success \| 2\.0 \| 0\.1 \| 0\.6 \| — \| —/,
    );
    assert.equal(
        summaries[0].match(/^job [123] \| 0\.2 \| 0\.1$/gm)?.length,
        3,
    );
    assert.doesNotMatch(summaries[0], /fixture-secret|Partial|Unavailable/);
});

test("timing report records exhausted final-page retries as partial evidence", async () => {
    const older = {
        ...timingRun,
        id: 122,
        html_url: "https://example.test/runs/122",
    };
    const statuses = [500, 502, 503, 504];
    const { api, calls, waits } = mockActions((route, page) => {
        if (page === null) return Response.json({ workflow_runs: [older] });
        if (page === "1")
            return Response.json({
                jobs: [timingJob("completed page")],
                total_count: route.pathname.includes("/123/") ? 1 : 2,
            });
        return new Response("fixture-secret", { status: statuses.shift() });
    });
    const summaries = [];
    await assert.rejects(
        writeReport(timingRun, {
            api,
            append: (summary) => summaries.push(summary),
        }),
        { message: "Actions API: HTTP 504", attempts: 4, elapsedMs: 2625 },
    );
    assert.deepEqual(calls, [
        "recent",
        "123/1",
        "122/1",
        "122/2",
        "122/2",
        "122/2",
        "122/2",
    ]);
    assert.deepEqual(waits, [375, 750, 1500]);
    assert.equal(summaries.length, 1);
    assert.match(summaries[0], /\*\*Partial CI timing evidence\.\*\*/);
    assert.match(
        summaries[0],
        /Run 122 jobs page 2 \(last successful page: 1, jobs collected: 1\): Actions API: HTTP 504 after 4 request attempt\(s\) and 2625 ms/,
    );
    assert.equal(summaries[0].match(/^\[123\]/gm)?.length, 1);
    assert.doesNotMatch(summaries[0], /^\[122\]|fixture-secret/m);
});

test("timing report immediately surfaces authentication and configuration failures", async () => {
    for (const status of [401, 403, 404]) {
        const { api, calls, waits } = mockActions(
            () => new Response("fixture-secret", { status }),
        );
        const summaries = [];
        await assert.rejects(
            writeReport(timingRun, {
                api,
                append: (summary) => summaries.push(summary),
            }),
            {
                message: "Actions API: HTTP " + status,
                attempts: 1,
                elapsedMs: 0,
            },
        );
        assert.deepEqual(calls, ["recent"]);
        assert.deepEqual(waits, []);
        assert.equal(summaries.length, 1);
        assert.match(summaries[0], /\*\*Unavailable CI timing evidence\.\*\*/);
        assert.doesNotMatch(summaries[0], /fixture-secret/);
    }
    const { api, calls } = mockActions(assert.fail, { token: "" });
    await assert.rejects(
        api("unused", () => true),
        {
            message: "Actions API: missing or invalid configuration",
            attempts: 0,
        },
    );
    assert.deepEqual(calls, []);
});

test("timing requests abort stalled response bodies and retry within the page deadline", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const signals = [];
    const { api, waits, advance } = mockActions((_route, _page, { signal }) => {
        signals.push(signal);
        return {
            ok: true,
            json: () =>
                new Promise((_, reject) => {
                    signal.addEventListener("abort", () =>
                        reject(new Error("fixture-secret")),
                    );
                }),
        };
    });
    const pending = api("test", () => true);
    const rejected = assert.rejects(pending, {
        message:
            "Actions API: request timed out (retry delay exceeds remaining budget)",
        attempts: 2,
        elapsedMs: 20_000,
    });
    await Promise.resolve();
    t.mock.timers.tick(9999);
    advance(9999);
    assert.equal(signals[0].aborted, false);
    advance(1);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(signals.length, 2);
    advance(9625);
    t.mock.timers.tick(9625);
    await rejected;
    assert.deepEqual(
        signals.map((signal) => signal.aborted),
        [true, true],
    );
    assert.deepEqual(waits, [375]);
});

test("timing requests honor a Retry-After in seconds only within their time budget", async () => {
    const headers = { "Retry-After": "5" };
    const { api, calls, waits, advance } = mockActions(
        () => new Response(null, { status: 503, headers }),
    );
    await assert.rejects(
        api("test", () => true),
        {
            message: "Actions API: HTTP 503",
            attempts: 4,
            elapsedMs: 15_000,
        },
    );
    assert.deepEqual(waits, [5000, 5000, 5000]);
    headers["Retry-After"] = "20";
    await assert.rejects(
        api("test", () => true),
        {
            message:
                "Actions API: HTTP 503 (retry delay exceeds remaining budget)",
            attempts: 1,
            elapsedMs: 0,
        },
    );
    advance(105_000);
    await assert.rejects(
        api("test", () => true),
        {
            message: "Actions API: report request budget exhausted",
            attempts: 0,
            elapsedMs: 0,
        },
    );
    assert.equal(calls.length, 5);
});

test("domain selectors preserve eligibility and fail open on incomplete inventories", () => {
    const source = select(["src/runtime/gui-pointer.ts"], false);
    assert.equal(source["gui-text-layout"], false);
    assert.equal(source["gui-physical-scroll"], false);
    assert.equal(source["gui-selection"], false);
    const selection = select(["tests/fixtures/gui/selection.py"], false);
    assert.equal(selection["gui-selection"], true);
    assert.equal(selection["gui-desktop"], true);
    const scroll = select(["tests/fixtures/gui/scroll_desktop.py"], false);
    assert.equal(scroll["gui-physical-scroll"], true);
    assert.equal(scroll["gui-desktop"], true);
    const pango = select(["tests/fixtures/gui/text-layout-driver.mjs"], false);
    assert.equal(pango["gui-text-layout"], true);
    assert.equal(pango["gui-desktop"], true);
    assert.equal(select(["src/runtime/gui.ts"], false)["gui-scene"], false);
    assert.ok(
        Object.entries(source)
            .filter(
                ([name]) =>
                    ![
                        "gui-text-layout",
                        "gui-physical-scroll",
                        "gui-selection",
                    ].includes(name),
            )
            .every(([, selected]) => selected),
    );
    assert.ok(Object.values(select(null, false)).every(Boolean));
    assert.ok(
        !Object.values(
            select(["docs/gui.md", "tests/fixtures/gui/data.md"], false),
        ).some(Boolean),
    );
    const ordinary = select(["tests/run-shard.test.ts"], true);
    assert.equal(ordinary.test262, true);
    assert.equal(ordinary["gui-desktop"], false);
    assert.equal(
        select(["tests/fixtures/gui/a.py"], false)["gui-desktop"],
        true,
    );
    assert.equal(
        select(["tests/helpers/host.ts"], false)["http-agent-retained-control"],
        true,
    );
    assert.equal(
        select(["scripts/verify-selfhost.mjs"], false)["self-hosting"],
        true,
    );
});
test("stale bases, heads, closed PRs and changed CI labels cannot reuse admission", () => {
    const pr = {
        state: "open",
        head: { sha: "a" },
        base: { ref: "main", sha: "b" },
        labels: [{ name: "full-ci" }],
    };
    assert.ok(
        sameRevision(pr, {
            ...pr,
            labels: [...pr.labels, { name: "enhancement" }],
        }),
    );
    for (const patch of [
        { state: "closed" },
        { head: { sha: "c" } },
        { base: { ref: "main", sha: "c" } },
        { base: { ref: "new", sha: "b" } },
        { labels: [] },
        { labels: [...pr.labels, { name: "gc-stress" }] },
    ])
        assert.equal(sameRevision(pr, { ...pr, ...patch }), false);
});
test("ARM shards are nonempty and contain the entire portable suite exactly once", () => {
    const shards = builtinShards();
    assert.equal(shards.length, 2);
    assert.ok(shards.every((batch) => batch.length));
    assert.deepEqual(
        shards.flat().sort(),
        suiteTests(loadSuites(), "builtins", testNames()).sort(),
    );
});
test("TypedArray reassembly preserves order, outcomes, metadata and exact post-filter membership", () => {
    const group = "built-ins/TypedArray";
    const paths = Array.from({ length: 17 }, (_, i) => group + "/" + i + ".js");
    const reports = [1, 2, 3].map((n) => {
        const p = partition(paths, n);
        const outcome = ["pass", "fail", "skip"][n - 1];
        return {
            group,
            revision: "pin",
            runtimeTimeout: 600000,
            shard: p.shard,
            results: p.paths.map((path) => ({ path, outcome })),
            counts: { pass: 0, fail: 0, skip: 0, [outcome]: p.paths.length },
        };
    });
    const merged = combine([...reports].reverse());
    assert.deepEqual(
        merged.results.map((r) => r.path),
        paths,
    );
    assert.deepEqual(merged.counts, { pass: 6, fail: 6, skip: 5 });
    assert.equal(merged.runtimeTimeout, 600000);
    assert.throws(() => partition(paths, 4));
    assert.throws(() => combine(reports.slice(0, 2)));
    assert.throws(() => combine([reports[0], reports[0], reports[2]]));
    for (const corrupt of [
        (r) => (r.revision = "other"),
        (r) => (r.runtimeTimeout = 1),
        (r) => r.results.pop(),
        (r) => (r.results[0].path = paths[0]),
        (r) => (r.results[0].path = group + "/extra.js"),
        (r) => (r.counts.fail = 0),
    ]) {
        const bad = structuredClone(reports);
        corrupt(bad[1]);
        assert.throws(() => combine(bad));
    }
});

test("heavy CI concurrency groups are scoped to each pull request", () => {
    const suites = readFileSync(
        new URL("../.github/workflows/pr-suites.yml", import.meta.url),
        "utf8",
    );
    const caller = readFileSync(
        new URL("../.github/workflows/pr.yml", import.meta.url),
        "utf8",
    );
    assert.ok(
        suites.includes(
            "    group: nona-hosted-pr-suites-${{ github.event.pull_request.number || github.run_id }}",
        ),
        "unrelated pull requests must not share a heavy CI group",
    );
    assert.match(suites, /^    queue: max\r?$/m);
    assert.match(caller, /^    cancel-in-progress: true\r?$/m);
});

test("npm compatibility reports are required on both hosted x64 check routes", () => {
    const check = readFileSync(
        new URL("../.github/workflows/check.yml", import.meta.url),
        "utf8",
    );
    const suites = readFileSync(
        new URL("../.github/workflows/pr-suites.yml", import.meta.url),
        "utf8",
    );
    const caller = readFileSync(
        new URL("../.github/workflows/pr.yml", import.meta.url),
        "utf8",
    );
    const job = check.match(
        /^    npm-compatibility:\r?\n([\s\S]*?)(?=^    \w[\w-]*:)/m,
    )?.[1];
    assert.ok(job);
    assert.match(check, /NODE_VERSION: "26\.9\.0"/);
    assert.match(check, /push:\s+branches: \[main\]/);
    assert.match(suites, /check:\s+uses: \.\/\.github\/workflows\/check\.yml/);
    assert.match(caller, /uses: \.\/\.github\/workflows\/pr-suites\.yml/);
    assert.doesNotMatch(job, /^        if:|continue-on-error|self-hosted/m);
    assert.match(job, /^        runs-on: \$\{\{ matrix\.os \}\}$/m);
    assert.match(
        job,
        /^                os: \[ubuntu-latest, windows-latest\]$/m,
    );
    assert.doesNotMatch(job, /^\s+(?:include|exclude):|matrix\.target/m);
    assert.ok(
        job.includes(
            "NONA_NPM_COMPAT_TARGET: ${{ matrix.os == 'ubuntu-latest' && 'linux-x64' || 'win32-x64' }}",
        ),
    );
    assert.ok(
        job.includes(
            "name: npm-compatibility-${{ env.NONA_NPM_COMPAT_TARGET }}",
        ),
    );
    assert.match(job, /test '\$\{\{ runner.environment \}\}' = github-hosted/);
    assert.match(job, /node-version: \$\{\{ env.NODE_VERSION \}\}/);
    assert.match(job, /if: always\(\)\s+run: node scripts\/npm-compat\.mjs\s/);
    assert.match(job, /uses: actions\/upload-artifact@v4\s+if: always\(\)/);
    assert.match(job, /if-no-files-found: error/);
});
