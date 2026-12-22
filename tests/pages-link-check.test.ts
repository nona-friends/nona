import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const helperPath = resolve("scripts/pages-link-check.mjs");
const helper = await import(pathToFileURL(helperPath).href);
const exec = promisify(execFile);
const save = (path: string, value: unknown) =>
    writeFileSync(path, JSON.stringify(value));

function fixture(t: TestContext) {
    const parent = resolve("work/pages-link-check-tests");
    mkdirSync(parent, { recursive: true });
    const root = mkdtempSync(join(parent, "fixture-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const html = join(root, "site/.vitepress/dist/index.html");
    mkdirSync(resolve(html, ".."), { recursive: true });
    writeFileSync(html, '<a href="https://example.com/healthy">healthy</a>');
    const directory = helper.initialize(root, root) as string;
    return { root, html, directory, first: join(directory, "first.json") };
}

// Failure maps are per-source sets, while counters count occurrences.
function report(codes: number[] = [], total = 4) {
    return {
        total,
        unique: total,
        successful: total - codes.length,
        unknown: 0,
        unsupported: 0,
        timeouts: 0,
        redirects: 0,
        remaps: 0,
        excludes: 0,
        errors: codes.length,
        cached: 0,
        success_map: {},
        error_map: codes.length
            ? {
                  "site/index.html": codes.map((code, i) => ({
                      url: `https://example.com/failure-${i}`,
                      status: { code },
                  })),
              }
            : {},
        timeout_map: {},
        suggestion_map: {},
        redirect_map: {},
        excluded_map: {},
        duration: { secs: 0, nanos: 0 },
        detailed_stats: false,
    };
}

test("Pages classifies reports independently of successive retry policy", (t) => {
    const { first } = fixture(t);
    for (const [codes, outcome, exit] of [
        [[], "success", "0"],
        [[502, 503, 504], "temporary", "2"],
        [[404], "failure", "2"],
        [[500], "failure", "2"],
        [[503, 404], "failure", "2"],
    ] as const) {
        save(first, report([...codes]));
        assert.deepEqual(helper.verifyReport(first, exit), {
            total: 4,
            outcome,
        });
    }
    const repeated = report([503]);
    repeated.errors = 3; // One per-source entry represents three occurrences.
    repeated.successful = 1;
    save(first, repeated);
    assert.equal(helper.verifyReport(first, "2").outcome, "temporary");
    for (const failure of [
        { url: "file:///missing", status: { code: 503 } },
        { url: "invalid", status: { code: 502 } },
        { url: "https://example.com", status: { code: "503" } },
        { url: "https://example.com", status: { details: "timeout" } },
    ]) {
        save(first, { ...report([503]), error_map: { source: [failure] } });
        assert.notEqual(helper.verifyReport(first, "2").outcome, "temporary");
    }
    save(first, {
        ...report(),
        successful: 3,
        timeouts: 1,
        timeout_map: { source: [{ url: "https://example.com", status: {} }] },
    });
    assert.equal(helper.verifyReport(first, "2").outcome, "failure");
});

test("Pages rejects missing, invalid, empty and contradictory reports", (t) => {
    const { first } = fixture(t);
    assert.throws(() => helper.verifyReport(first, "0"));
    for (const text of ["", "{broken"]) {
        writeFileSync(first, text);
        assert.throws(() => helper.verifyReport(first, "0"));
    }
    for (const value of [
        null,
        [],
        {},
        { ...report(), total: 0 },
        { ...report([503, 504]), total: 1 },
        { ...report(), errors: undefined },
        { ...report(), errors: "1" },
        { ...report(), error_map: [] },
        { ...report(), timeout_map: undefined },
        { ...report([503]), error_map: {} },
        { ...report([503]), error_map: { source: [] } },
        { ...report(), error_map: { source: [{}] } },
    ]) {
        save(first, value);
        assert.throws(() => helper.verifyReport(first, "0"));
    }
    save(first, report());
    for (const code of [undefined, "", "1", "3", "127", "137", "00"])
        assert.throws(() => helper.verifyReport(first, code), /exit code/);
    assert.throws(() => helper.verifyReport(first, "2"), /disagrees/);
    save(first, report([503]));
    assert.throws(() => helper.verifyReport(first, "0"), /disagrees/);
});

test("Pages rejects truncated or contradictory pinned-format outcome counters", (t) => {
    const { first } = fixture(t);
    for (const value of [
        { ...report(), successful: 999 },
        { ...report(), successful: 3 },
        { ...report(), unique: 0 },
        { ...report(), unique: 5 },
        { ...report(), cached: 5 },
        { ...report(), redirects: 5 },
        { ...report(), remaps: -1 },
        { ...report(), unknown: "0" },
        { ...report(), unsupported: undefined },
        { ...report(), excludes: null },
        { ...report(), success_map: [] },
        { ...report(), duration: { secs: 0, nanos: 1_000_000_000 } },
        { ...report(), detailed_stats: undefined },
    ]) {
        save(first, value);
        assert.throws(() => helper.verifyReport(first, "0"));
    }
    // Cached outcomes are already included in successful; redirects overlap.
    save(first, { ...report(), cached: 3, redirects: 2, remaps: 1 });
    assert.equal(helper.verifyReport(first, "0").outcome, "success");
});

test("Pages uses fresh report directories and refuses pre-existing cache", (t) => {
    const { root, directory } = fixture(t);
    assert.notEqual(helper.initialize(root, root), directory);
    for (const cache of ["", "https://example.com/healthy,200,9999999999\n"]) {
        writeFileSync(join(root, ".lycheecache"), cache);
        assert.throws(() => helper.initialize(root, root), /pre-existing/);
    }
    rmSync(join(root, ".lycheecache"));
    rmSync(join(root, "site"), { recursive: true });
    assert.throws(() => helper.initialize(root, root), /No built HTML/);
});

// Real subprocesses exercise orchestration faults without requiring broken Lychee.
function scripted(t: TestContext, sequence: unknown[]) {
    const f = fixture(t);
    save(f.first, report([503]));
    const script = join(f.root, "checker.mjs");
    writeFileSync(
        script,
        `
        import { writeFileSync } from 'node:fs';
        const args = process.argv.slice(2);
        const path = args[args.indexOf('--output') + 1];
        const n = Number(path.match(/retry-(\\d+)\\.json$/)[1]);
        const entry = ${JSON.stringify(sequence)}[n - 1];
        writeFileSync('started', String(process.pid));
        writeFileSync('args-' + n + '.json', JSON.stringify(args));
        if (entry.hang) setInterval(() => {}, 1000);
        else {
            if (entry.report !== undefined) writeFileSync(path, JSON.stringify(entry.report));
            if (entry.text !== undefined) writeFileSync(path, entry.text);
            process.exitCode = entry.code;
        }
    `,
    );
    const messages: string[] = [];
    const options = {
        root: f.root,
        directory: f.directory,
        firstExitCode: "2",
        binary: process.execPath,
        prefixArgs: [script],
        delays: [1, 1, 1, 1, 1],
        budgetMs: 10_000,
        log: (message: string) => messages.push(message),
    };
    return { ...f, options, messages };
}

test("Pages stops after later hard/mixed, invalid, changed-total or checker-error passes", async (t) => {
    for (const entry of [
        { report: report([404]), code: 2 },
        { report: report([503, 404]), code: 2 },
        { report: report(), code: 3 },
        { report: { ...report(), successful: 999 }, code: 0 },
        { report: { ...report([503]), cached: 5 }, code: 2 },
        { report: report([503]), code: 0 },
        { report: report(), code: 2 },
        { report: report([], 3), code: 0 },
        { report: report([503], 3), code: 2 },
        { text: "{broken", code: 2 },
        { report: {}, code: 0 },
        { code: 2 },
    ]) {
        const { options, directory, messages } = scripted(t, [
            { report: report([503]), code: 2 },
            entry,
        ]);
        const result = await helper.recover(options);
        assert.equal(result.success, false);
        assert.equal(result.attempts, 3);
        assert.deepEqual(
            JSON.parse(readFileSync(join(options.root, "args-1.json"), "utf8")),
            [
                "--mode",
                "task",
                "--format",
                "json",
                "--output",
                join(directory, "retry-1.json"),
                ...helper.PRODUCTION_ARGS,
            ],
        );
        assert.equal(existsSync(join(directory, "retry-3.json")), false);
        assert.match(messages.at(-1)!, /attempts: 3.*elapsed:.*reason:/);
    }
});

test("Pages validates the first pass before starting any recovery", async (t) => {
    const { options, first, root } = scripted(t, []);
    for (const [value, exit] of [
        [report([404]), "2"],
        [report([503, 404]), "2"],
        [{}, "0"],
        [report(), "3"],
    ]) {
        save(first, value);
        const result = await helper.recover({
            ...options,
            firstExitCode: exit,
        });
        assert.equal(result.success, false);
        assert.equal(result.attempts, 1);
        assert.equal(existsSync(join(root, "started")), false);
    }
    save(first, report());
    const result = await helper.recover({ ...options, firstExitCode: "0" });
    assert.equal(result.success, true);
    assert.equal(result.attempts, 1);
});

test("Pages propagates spawn errors without another attempt", async (t) => {
    const { options } = scripted(t, []);
    const result = await helper.recover({
        ...options,
        binary: join(options.root, "absent"),
    });
    assert.equal(result.success, false);
    assert.equal(result.attempts, 2);
    assert.match(result.reason, /ENOENT/);
});

test("Pages production policy delays five passes and stops within ten minutes", async (t) => {
    const { options } = scripted(
        t,
        Array.from({ length: 5 }, () => ({ report: report([503]), code: 2 })),
    );
    const waits: number[] = [];
    let elapsed = 0;
    const policy = {
        ...options,
        delays: undefined,
        budgetMs: undefined,
        now: () => elapsed,
        wait: async (ms: number) => {
            waits.push(ms);
            elapsed += ms;
        },
    };
    const exhausted = await helper.recover(policy);
    assert.equal(exhausted.success, false);
    assert.equal(exhausted.attempts, 6);
    assert.match(exhausted.reason, /attempt limit/i);
    assert.deepEqual(waits, [30_000, 60_000, 120_000, 120_000, 120_000]);
    assert.equal(exhausted.elapsedMs, 450_000);

    elapsed = 590_000;
    // The deadline starts at entry, independently of the clock's absolute value.
    const deadline = await helper.recover({
        ...policy,
        wait: async (ms: number) => {
            elapsed += ms + 600_000;
        },
    });
    assert.equal(deadline.success, false);
    assert.equal(deadline.attempts, 1);
    assert.match(deadline.reason, /deadline/i);
});

test("Pages bounds waits by one monotonic recovery deadline", async (t) => {
    const { options, root } = scripted(t, []);
    const result = await helper.recover({
        ...options,
        delays: [10_000],
        budgetMs: 30,
    });
    assert.equal(result.success, false);
    assert.equal(result.attempts, 1);
    assert.match(result.reason, /deadline/i);
    assert.ok(result.elapsedMs < 2000);
    assert.equal(existsSync(join(root, "started")), false);
});

test("Pages charges elapsed checker time to the same recovery deadline", async (t) => {
    const { options } = scripted(t, [{ report: report([503]), code: 2 }]);
    const times = [0, 0, 1, 1, 10_001];
    const result = await helper.recover({
        ...options,
        now: () => times.shift() ?? 10_001,
    });
    assert.equal(result.success, false);
    assert.match(result.reason, /deadline/i);
    assert.equal(result.attempts, 2);
});

test("Pages cancels waits without launching a checker", async (t) => {
    const { options, root } = scripted(t, []);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30);
    try {
        const result = await helper.recover({
            ...options,
            delays: [10_000],
            signal: controller.signal,
        });
        assert.equal(result.success, false);
        assert.match(result.reason, /cancel/i);
        assert.equal(result.attempts, 1);
        assert.equal(existsSync(join(root, "started")), false);
    } finally {
        clearTimeout(timer);
    }
});

for (const mode of ["cancellation", "deadline"] as const) {
    test(`Pages terminates and reaps an active checker on ${mode}`, async (t) => {
        const { options, root } = scripted(t, [{ hang: true }]);
        const controller = new AbortController();
        const pending = helper.recover({
            ...options,
            budgetMs: mode === "deadline" ? 1500 : 10_000,
            signal: controller.signal,
        });
        t.after(async () => {
            controller.abort();
            await pending;
        });
        for (let i = 0; !existsSync(join(root, "started")) && i < 100; i++)
            await sleep(10);
        assert.ok(existsSync(join(root, "started")), "checker started");
        const pid = Number(readFileSync(join(root, "started"), "utf8"));
        if (mode === "cancellation") controller.abort();
        const result = await pending;
        assert.equal(result.success, false);
        assert.match(
            result.reason,
            mode === "deadline" ? /deadline/i : /cancel/i,
        );
        assert.equal(result.attempts, 2);
        assert.throws(() => process.kill(pid, 0), /ESRCH/);
        assert.equal(existsSync(join(root, "args-2.json")), false);
    });
}

test("Pages CLI shares one argument vector with the initial action and preserves workflow gates", async (t) => {
    const { root } = fixture(t);
    const output = join(root, "init.output");
    await exec(process.execPath, [helperPath, "init"], {
        cwd: root,
        env: { ...process.env, RUNNER_TEMP: root, GITHUB_OUTPUT: output },
    });
    const init = readFileSync(output, "utf8");
    const tokens = (text: string) =>
        text.match(/'[^']*'|\S+/g)!.map((token) => token.replace(/^'|'$/g, ""));
    const expected = tokens(String.raw`
        --no-progress --accept 200..=299,429 --max-retries 5 --retry-wait-time 10
        --host-concurrency 2 --cache --base-url https://nona-friends.github.io/
        --exclude '^https://github\.com/nona-friends/nona/(blob|tree|edit)/'
        --exclude '^https?://localhost' --exclude '^https://nona-friends\.github\.io/'
        --exclude '^https://nodejs\.org/(api|docs)/' --exclude '^https://blog\.platformatic\.dev/'
        --exclude '^https://deno\.com/blog/aws-lambda-coldstart-benchmarks$'
        'site/.vitepress/dist/**/*.html'`);
    assert.deepEqual(tokens(init.match(/^args=(.*)$/m)![1]!), expected);
    assert.deepEqual(helper.PRODUCTION_ARGS, expected);
    const yaml = readFileSync(".github/workflows/pages.yml", "utf8");
    assert.equal(yaml.match(/uses: lycheeverse\/lychee-action@v2/g)?.length, 1);
    assert.equal(yaml.match(/lycheeVersion: v0\.24\.2/g)?.length, 1);
    assert.equal(yaml.match(/fail: false/g)?.length, 1);
    assert.match(yaml, /args: \$\{\{ steps.links-init.outputs.args \}\}/);
    assert.match(yaml, /run: node scripts\/pages-link-check.mjs recover/);
    assert.match(yaml, /GITHUB_TOKEN: \$\{\{ github.token \}\}/);
    assert.match(yaml, /permissions:\n    contents: read/);
    assert.doesNotMatch(
        yaml,
        /continue-on-error|!cancelled\(\)|actions\/cache|run: sleep/,
    );
    assert.match(yaml, /if: always\(\)/);
    assert.match(yaml, /path: \$\{\{ runner.temp \}\}\/pages-link-check-\*\//);
    assert.ok(
        yaml.indexOf("pages-link-check.mjs recover") <
            yaml.indexOf("uses: actions/upload-pages-artifact"),
    );
    const directory = init.match(/^directory=(.*)$/m)![1]!;
    save(join(directory, "first.json"), report());
    const summary = join(root, "summary.md");
    const result = await exec(process.execPath, [helperPath, "recover"], {
        cwd: root,
        env: {
            ...process.env,
            LINK_REPORT_DIR: directory,
            LYCHEE_EXIT_CODE: "0",
            GITHUB_STEP_SUMMARY: summary,
        },
    });
    assert.match(result.stdout, /attempts: 1.*elapsed:.*reason:.*success/i);
    assert.match(readFileSync(summary, "utf8"), /attempts: 1/);
    save(join(directory, "first.json"), report([404]));
    await assert.rejects(
        exec(process.execPath, [helperPath, "recover"], {
            cwd: root,
            env: {
                ...process.env,
                LINK_REPORT_DIR: directory,
                LYCHEE_EXIT_CODE: "2",
            },
        }),
        (error: any) => error.code === 1,
    );
});

const binary = process.env.PAGES_LINK_CHECK_LYCHEE;
for (const mode of [
    "fresh",
    "recovered",
    "staggered",
    "persistent",
    "mixed",
] as const) {
    test(
        `real Lychee v0.24.2: ${mode} production recovery loop`,
        { skip: !binary, timeout: 45_000 },
        async (t) => {
            const { root, html, directory, first } = fixture(t);
            assert.match(
                (await exec(binary!, ["--version"])).stdout,
                /^lychee 0\.24\.2\s*$/,
            );
            const hits: Record<string, number> = {};
            let pass = 0;
            const server = createServer((req, res) => {
                const path = req.url!;
                hits[path] = (hits[path] ?? 0) + 1;
                const code = Number(path.slice(1)) || 200;
                const threshold = mode === "staggered" ? code - 501 : 3;
                res.statusCode =
                    (mode === "recovered" || mode === "staggered") &&
                    code >= 500 &&
                    pass >= threshold
                        ? 200
                        : code;
                res.end("loopback link check");
            });
            await new Promise<void>((resolve) =>
                server.listen(0, "127.0.0.1", resolve),
            );
            t.after(
                () =>
                    new Promise<void>((resolve, reject) => {
                        server.closeAllConnections();
                        server.close((error) =>
                            error ? reject(error) : resolve(),
                        );
                    }),
            );
            const address = server.address();
            assert.ok(address && typeof address === "object");
            const paths = [
                "healthy",
                "429",
                ...(mode === "fresh" ? [] : ["502", "503", "504"]),
                ...(mode === "mixed" ? ["404"] : []),
                "extra",
            ];
            const link = (path: string) =>
                `<a href="http://127.0.0.1:${address.port}/${path}">${path}</a>`;
            writeFileSync(
                html,
                paths.slice(0, -1).map(link).join("\n") +
                    '<a href="https://nona-friends.github.io/excluded">excluded</a>',
            );
            writeFileSync(
                join(root, "site/.vitepress/dist/extra.html"),
                link("extra") + link("healthy").repeat(3),
            );
            const code = await exec(
                binary!,
                [
                    "--mode",
                    "task",
                    "--format",
                    "json",
                    "--output",
                    first,
                    ...helper.PRODUCTION_ARGS,
                ],
                { cwd: root, timeout: 30_000 },
            ).then(
                () => "0",
                (error) => {
                    assert.equal(error.code, 2, error.stderr);
                    return "2";
                },
            );
            const original = readFileSync(first, "utf8");
            const result = await helper.recover({
                root,
                directory,
                firstExitCode: code,
                binary,
                delays: [1, 1, 1, 1, 1],
                budgetMs: 30_000,
                log: (message: string) => {
                    const n = message.match(/Starting recovery pass (\d+)/);
                    if (n) pass = Number(n[1]);
                },
            });
            const attempts =
                mode === "fresh" || mode === "mixed"
                    ? 1
                    : mode === "persistent"
                      ? 6
                      : 4;
            assert.equal(result.attempts, attempts);
            assert.equal(
                result.success,
                mode !== "persistent" && mode !== "mixed",
            );
            if (mode === "persistent")
                assert.match(result.reason, /attempt limit/i);
            const names = [
                "first.json",
                ...Array.from(
                    { length: attempts - 1 },
                    (_, i) => `retry-${i + 1}.json`,
                ),
            ];
            assert.deepEqual(readdirSync(directory).sort(), [...names].sort());
            const reports = names.map((name) =>
                JSON.parse(readFileSync(join(directory, name), "utf8")),
            );
            for (const r of reports) {
                assert.equal(r.total, paths.length + 4);
                assert.equal(r.excludes, 1);
            }
            assert.equal(readFileSync(first, "utf8"), original);
            assert.equal(hits["/healthy"], 1);
            assert.equal(hits["/extra"], 1);
            assert.equal(hits["/429"], attempts); // Accepted 429 is checked again; only successes reload.
            if (attempts > 1) {
                assert.equal(reports[1].cached, 5); // healthy occurrences + extra
                for (const code of [502, 503, 504])
                    assert.equal(
                        hits[`/${code}`],
                        mode === "staggered" ? code - 500 : attempts,
                    );
                const cache = readFileSync(join(root, ".lycheecache"), "utf8");
                assert.match(cache, /\/healthy/);
                if (mode === "persistent")
                    assert.doesNotMatch(cache, /\/(502|503|504)/);
                else {
                    assert.equal(reports.at(-1).errors, 0);
                    assert.equal(reports.at(-1).timeouts, 0);
                }
            }
            t.diagnostic(
                JSON.stringify({
                    mode,
                    attempts,
                    total: reports[0].total,
                    cached: reports.map((r) => r.cached),
                    hits,
                }),
            );
        },
    );
}
