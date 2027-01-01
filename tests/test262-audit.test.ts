import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    readFileSync,
    rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const audit = await import(
    pathToFileURL(resolve("scripts/test262-audit-helpers.mjs")).href
);
const runner = await import(
    pathToFileURL(resolve("scripts/test262-audit-runner.mjs")).href
);
const { validAdapterResult } = await import(
    pathToFileURL(resolve("scripts/test262-audit-outcomes.mjs")).href
);
const metadata = (text = "") => audit.parseMetadata(`/*---\n${text}\n---*/\n`);

test("audit children cannot inherit unrecorded compiler switches or disable requested GC stress", () => {
    const env = runner.auditEnvironment({
        ...process.env,
        NONA_PINNED_LOCALS: "0",
        NONA_REGISTER_LOOPS: "off",
        NONA_GC_STRESS: "off",
        NONA_MEMORY_DIAGNOSTICS: "1",
        NONA_JSON_BUFFER: "segmented",
        NONA_FUTURE_SWITCH: "1",
        nona_future_switch: "1",
        NONA_NO_INLINE: "1",
        NONA_CACHE: "1",
        NODE_V8_COVERAGE: "external-coverage",
        TZ: "Europe/Moscow",
        LANG: "ru_RU",
        LC_ALL: "ru_RU",
        TEST262_GC_STRESS: "1",
    });
    const child = spawnSync(
        process.execPath,
        [
            "-e",
            `console.log(JSON.stringify({
                switches: Object.fromEntries(Object.entries(process.env).filter(([key]) => /^NONA_/i.test(key))),
                coverage: process.env.NODE_V8_COVERAGE ?? null,
                timeZone: process.env.TZ,
                locale: process.env.LANG,
                allLocales: process.env.LC_ALL,
                gcStress: process.env.TEST262_GC_STRESS
            }))`,
        ],
        { env, encoding: "utf8", windowsHide: true },
    );
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), {
        switches: { NONA_NO_INLINE: "1", NONA_CACHE: "0" },
        coverage: null,
        timeZone: "UTC",
        locale: "C",
        allLocales: "C",
        gcStress: "1",
    });
});

test("audit environment canonicalizes Windows aliases without mutating the parent", () => {
    const parent = {
        Path: process.env.Path ?? process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        nona_no_inline: "1",
        NoNa_Gc_StReSs: "off",
        nona_cache: "1",
        node_options: "--require=untrusted.cjs",
        node_v8_coverage: "coverage",
        tz: "Europe/Moscow",
        lang: "ru_RU",
        lc_all: "ru_RU",
    };
    const before = { ...parent };
    const env = runner.auditEnvironment(parent);
    assert.deepEqual(env, {
        Path: parent.Path,
        SystemRoot: parent.SystemRoot,
        NODE_V8_COVERAGE: undefined,
        NONA_NO_INLINE: "1",
        NONA_CACHE: "0",
        TZ: "UTC",
        LANG: "C",
        LC_ALL: "C",
    });
    assert.deepEqual(parent, before);
    assert.throws(
        () =>
            runner.auditEnvironment({
                NONA_NO_INLINE: "1",
                nona_no_inline: "0",
            }),
        /conflicting/i,
    );
});

test("production audit compiler and native children use the recorded isolated environment", () => {
    const child = spawnSync(
        process.execPath,
        [
            "--experimental-test-module-mocks",
            "tests/fixtures/test262-audit-isolation.mjs",
            "runner",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 120000 },
    );
    assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("a changed manifest leaves the runner incomplete without a compiler crash", () => {
    const child = spawnSync(
        process.execPath,
        [
            "--experimental-test-module-mocks",
            "tests/fixtures/test262-audit-isolation.mjs",
            "inputs",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 30000 },
    );
    assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("unplanned audits require a scope that excludes runnable cases", () => {
    const paths = ["language/a.js", "intl402/b.js", "language/excluded.js"];
    const read = (path: string) =>
        Buffer.from(
            path.endsWith("excluded.js")
                ? "/*---\nfeatures: [Temporal]\n---*/"
                : "/*---\nflags: [raw]\n---*/",
        );
    for (const filters of [
        {},
        { directOnly: true },
        { excludeFeatures: ["Temporal"] },
        { excludePathFilters: ["missing"] },
    ])
        assert.throws(
            () => runner.auditSelection(filters, {}),
            /approved frozen selection/,
        );
    for (const filters of [
        { pathFilter: ".js" },
        { fileList: paths.slice(0, 2) },
    ])
        assert.throws(
            () => audit.selectCases(paths, read, filters, undefined, true),
            /exclude at least one runnable/,
        );
    for (const filters of [
        { group: "language" },
        { pathFilter: "a.js" },
        { fileList: ["language/a.js"] },
    ]) {
        assert.equal(runner.auditSelection(filters, {}), undefined);
        const rows = audit.selectCases(paths, read, filters, undefined, true);
        assert.deepEqual(
            rows.filter((r: any) => !r.reasons.length).map((r: any) => r.id),
            ["language/a.js#raw"],
        );
        assert.throws(() =>
            runner.auditSelection(filters, { TEST262_SHARD: "0" }),
        );
    }
});

test("frontmatter handles YAML block/flow lists, comments and reordered negatives", () => {
    const m = metadata(
        `description: >\n  flags: [raw] is prose\nfeatures:\n  - 'regexp-match-indices' # supported\nincludes: [\"assert.js\",\n  propertyHelper.js]\nnegative: {type: SyntaxError, phase: parse}\nflags:\n  - onlyStrict`,
    );
    assert.deepEqual(m.features, ["regexp-match-indices"]);
    assert.deepEqual(m.includes, ["assert.js", "propertyHelper.js"]);
    assert.deepEqual(m.negative, { type: "SyntaxError", phase: "parse" });
    assert.deepEqual(audit.variants(m), ["strict"]);
    assert.deepEqual(audit.variants(metadata("flags: [module, onlyStrict]")), [
        "module",
    ]);
});

test("invalid frontmatter fails closed rather than silently losing selection metadata", () => {
    for (const text of [
        "flags: [module\n",
        "flags: [raw]\nflags: [module]",
        "negative: {phase: parse}",
        "negative: null",
        "flags: [onlyStrict, noStrict]",
        "includes: [../escape.js]",
        "flags: [futureFlag]",
    ])
        assert.throws(() => metadata(text));
    assert.throws(() => audit.parseMetadata("var x = 1;"));
});

test("all required source variants are enumerated", () => {
    for (const [flags, expected] of [
        [[], ["sloppy", "strict"]],
        [["noStrict"], ["sloppy"]],
        [["onlyStrict"], ["strict"]],
        [["module"], ["module"]],
        [["raw"], ["raw"]],
        [["async"], ["sloppy", "strict"]],
    ])
        assert.deepEqual(audit.variants({ flags }), expected);
});

test("supported additions stay selected and every filtered variant retains its reasons", () => {
    const paths = [
        "language/root.js",
        "built-ins/root.js",
        "built-ins/Atomics/a.js",
        "annexB/root.js",
        "intl402/root.js",
    ];
    const source = Buffer.from(
        "/*---\nfeatures: [WeakRef, regexp-match-indices, regexp-v-flag, well-formed-unicode-strings, String.prototype.replaceAll, change-array-by-copy, Array.fromAsync, arbitrary-module-namespace-names, promise-with-resolvers]\n---*/\n",
    );
    const rows = audit.selectCases(paths, () => source, {});
    assert.equal(rows.length, 10);
    assert.ok(rows.every((row: any) => row.reasons.length === 0));
    assert.equal(
        rows.find((row: any) => row.path.startsWith("intl402/")).category,
        "intl402",
    );
    assert.equal(
        rows.find((row: any) => row.path.includes("Atomics/")).category,
        "Atomics",
    );
    const excluded = audit.selectCases(
        ["language/root.js"],
        () =>
            Buffer.from(
                "/*---\nfeatures: [Temporal, IsHTMLDDA]\nflags: [CanBlockIsFalse]\n---*/",
            ),
        { pathFilter: "other", excludePathFilters: ["root.js"] },
    );
    assert.deepEqual(
        excluded[0].reasons.map((r: any) => r.kind),
        ["path", "path", "feature", "host", "host"],
    );
});

test("raw and strict sources retain the original source bytes", () => {
    const bytes = Buffer.from(
        '\ufeff/*---\nflags: [raw]\n---*/\r\n// x\rvar text = "\u2028";\r\n',
    );
    assert.deepEqual(audit.prepareSource(bytes, "raw", "IGNORED"), bytes);
    const strict = audit.prepareSource(bytes, "strict", "var harness = 1;");
    assert.ok(strict.subarray(-bytes.length).equals(bytes));
    assert.ok(strict.toString().startsWith('"use strict";\n'));
});

test("parse-negative script variants bind diagnostics to their exact harness-free inputs", () => {
    const bytes = Buffer.from(
        "/*---\nnegative: {phase: parse, type: SyntaxError}\n---*/\nlet = ;\r\n",
    );
    const [sloppy, strict] = audit.selectCases(
        ["language/a.js"],
        () => bytes,
        {},
    );
    assert.equal(sloppy.parseSourceHash, audit.sha256("\n" + bytes));
    assert.equal(
        strict.parseSourceHash,
        audit.sha256('"use strict";\n\n' + bytes),
    );
    const compiled = {
        ok: false,
        entryFile: "/test/language/a.js",
        diagnostics: [{ code: "E_SYNTAX", file: "/test/language/a.js" }],
        used: ["test/language/a.js"],
        preludeHash: audit.sha256(""),
        effectiveSourceHash: strict.parseSourceHash,
        effectiveStrict: true,
    };
    const negative = strict.metadata.negative;
    assert.equal(
        audit.compileOutcome(negative, compiled, strict).outcome,
        "pass",
    );
    assert.notEqual(
        audit.compileOutcome(negative, compiled, sloppy).outcome,
        "pass",
    );
});

test("negative parse success requires attributable syntax diagnostics and input proof", () => {
    const expected = { phase: "parse", type: "SyntaxError" };
    assert.notEqual(
        audit.compileOutcome(expected, {
            ok: false,
            diagnostics: [{ code: "E_SYNTAX" }],
        }).outcome,
        "pass",
    );
    for (const code of ["E_INTERNAL", "E_MODULE", "E_FFI_STATIC", "E_BIND"])
        assert.notEqual(
            audit.compileOutcome(expected, {
                ok: false,
                diagnostics: [{ code }],
            }).outcome,
            "pass",
        );
    assert.equal(
        audit.compileOutcome(expected, {
            ok: false,
            diagnostics: [{ code: "E_LEX" }, { code: "E_INTERNAL" }],
        }).outcome,
        "crash",
    );
    assert.equal(audit.compileOutcome(expected, { ok: true }).outcome, "fail");
    assert.notEqual(
        audit.compileOutcome(
            { phase: "runtime", type: "SyntaxError" },
            { ok: false, diagnostics: [{ code: "E_SYNTAX" }] },
        ).outcome,
        "pass",
    );
    assert.notEqual(
        audit.compileOutcome(
            { phase: "parse", type: "ReferenceError" },
            { ok: false, diagnostics: [{ code: "E_SYNTAX" }] },
        ).outcome,
        "pass",
    );
    assert.notEqual(
        audit.compileOutcome(expected, {
            ok: false,
            entryFile: "entry.js",
            diagnostics: [{ code: "E_SYNTAX", file: "dependency.js" }],
        }).outcome,
        "pass",
    );
});

test("runtime results require typed uncaught completion rather than text resembling an error", () => {
    const expected = { phase: "runtime", type: "TypeError" };
    const run = { status: 1, stdout: "", stderr: "TypeError: something" };
    assert.equal(
        audit.runtimeOutcome(expected, false, run, "token").outcome,
        "fail",
    );
    assert.equal(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, stdout: "token:throw:TypeError\n" },
            "token",
        ).outcome,
        "fail",
    );
    assert.equal(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, stdout: "token:ready\ntoken:throw:TypeError\n" },
            "token",
        ).outcome,
        "pass",
    );
    assert.notEqual(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, stdout: "token:throw:TypeError\ntoken:ready\n" },
            "token",
        ).outcome,
        "pass",
    );
    assert.equal(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, stdout: "token:throw:RangeError\n" },
            "token",
        ).outcome,
        "fail",
    );
    assert.notEqual(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, status: 0, stdout: "token:throw:TypeError\n" },
            "token",
        ).outcome,
        "pass",
    );
    assert.equal(
        audit.runtimeOutcome(
            expected,
            false,
            { ...run, status: 0xc0000005, stdout: "token:throw:TypeError\n" },
            "token",
        ).outcome,
        "crash",
    );
});

test("only raw positives can pass without the case's setup marker", () => {
    const outcome = (stdout: string, variant = "sloppy", status = 0) =>
        audit.runtimeOutcome(undefined, false, { status, stdout }, "t", variant)
            .outcome;
    assert.equal(outcome(""), "fail");
    assert.equal(outcome("other:ready\n", "module"), "fail");
    assert.equal(outcome("t:ready\nt:ready\n", "strict"), "fail");
    assert.equal(outcome("t:ready\n"), "pass");
    assert.equal(outcome("", "raw"), "pass");
    assert.equal(outcome("", "raw", 1), "fail");
});

test("async success requires exactly one successful completion after setup and successful process exit", () => {
    const result = (stdout: string, status = 0) =>
        audit.runtimeOutcome(
            undefined,
            true,
            { stdout, stderr: "", status },
            "t",
        ).outcome;
    assert.equal(result("t:ready\nt:done\n"), "pass");
    for (const output of [
        "",
        "t:done\n",
        "t:ready\n",
        "t:done\nt:ready\n",
        "t:ready\nt:ready\nt:done\n",
        "t:ready\nt:done\nt:done\n",
        "t:ready\nt:done\nt:async-failure:TypeError\n",
        "t:ready\nprefix t:done suffix\n",
    ])
        assert.equal(result(output), "fail");
    assert.equal(result("t:ready\nt:done\n", 1), "fail");
    assert.equal(
        audit.runtimeOutcome(
            { phase: "runtime", type: "TypeError" },
            true,
            { status: 1, stdout: "t:ready\nt:throw:TypeError\n" },
            "t",
        ).outcome,
        "pass",
    );
    for (const stdout of [
        "t:done\nt:ready\nt:throw:TypeError\n",
        "t:ready\nt:async-failure:Error\nt:throw:TypeError\n",
        "t:ready\nt:done\nt:done\nt:throw:TypeError\n",
    ])
        assert.equal(
            audit.runtimeOutcome(
                { phase: "runtime", type: "TypeError" },
                true,
                { status: 1, stdout },
                "t",
            ).outcome,
            "fail",
        );
});

test("an actually invoked unavailable host capability cannot become a negative pass", () => {
    const run = {
        status: 1,
        stdout: "t:ready\nt:adapter:evalScript\nt:throw:EvalError\n",
        stderr: "",
    };
    const result = audit.runtimeOutcome(
        { phase: "runtime", type: "EvalError" },
        false,
        run,
        "t",
    );
    assert.equal(result.outcome, "skip");
    assert.equal(result.reasonKind, "adapter");
});

test("a joined capability marker still forces a skip after a caught error", () => {
    const result = (stdout: string, variant = "sloppy") =>
        audit.runtimeOutcome(
            undefined,
            false,
            { status: 0, stdout },
            "t",
            variant,
        );
    for (const name of ["createRealm", "gc", "evalScript", "agent.start"]) {
        const actual = result(`t:ready\r\nxt:adapter:${name}\r\n`);
        assert.equal(actual.outcome, "skip");
        assert.equal(actual.reason, "Unavailable host capability: " + name);
    }
    assert.equal(result("xt:ready\n").outcome, "fail");
    assert.equal(result("t:ready\nxother:adapter:gc\n").outcome, "pass");
    assert.equal(result("t:ready\nxt:adapter:gc suffix\n").outcome, "pass");
    assert.equal(result("xt:adapter:gc\n", "raw").outcome, "pass");
});

test("output capture limits are explicit adapter limitations rather than negative passes or crashes", () => {
    const run = {
        status: null,
        signal: "SIGTERM",
        error: "output limit",
        errorCode: "ENOBUFS",
        stdout: "partial",
    };
    for (const result of [
        audit.compileOutcome({ phase: "parse", type: "SyntaxError" }, run),
        audit.runtimeOutcome(
            { phase: "runtime", type: "TypeError" },
            false,
            run,
            "t",
        ),
    ]) {
        assert.equal(result.outcome, "skip");
        assert.equal(result.reasonKind, "adapter");
    }
});

test("compilation and execution processes are separately bounded and retain partial output", () => {
    for (const phase of ["compile", "runtime"]) {
        const run = audit.boundedProcess(
            process.execPath,
            ["-e", "console.log('started');setInterval(()=>{},1000)"],
            { timeout: 2000 },
        );
        assert.equal(run.timedOut, true);
        assert.match(run.stdout, /started/);
        const outcome =
            phase === "compile"
                ? audit.compileOutcome(undefined, run)
                : audit.runtimeOutcome(undefined, false, run, "t");
        assert.equal(outcome.outcome, "timeout");
        assert.equal(outcome.phase, phase);
    }
});

test("resume rejects different provenance, unknown cases and duplicate results", () => {
    const header = { schema: 1, identity: "frozen" };
    const cases = [{ id: "language/a.js#strict" }];
    assert.equal(
        audit.resumeResults(
            header,
            cases,
            JSON.stringify(header) +
                '\n{"id":"language/a.js#strict","outcome":"pass"}\n',
        ).size,
        1,
    );
    for (const log of [
        JSON.stringify({ ...header, identity: "other" }) + "\n",
        JSON.stringify(header) + '\n{"id":"unknown","outcome":"pass"}\n',
        JSON.stringify(header) +
            '\n{"id":"language/a.js#strict","outcome":"pass"}\n{"id":"language/a.js#strict","outcome":"pass"}\n',
    ])
        assert.throws(() => audit.resumeResults(header, cases, log));
});

test("frozen evidence rejects changed inputs or settings before replacing retained files", () => {
    const dir = mkdtempSync(resolve("work-test262-evidence-"));
    try {
        const config = {
            roots: ["language"],
            unsupportedPaths: [],
            unsupportedFeatures: [],
            hostFeatures: {},
        };
        const bytes = Buffer.from("/*---\n---*/\nvar x=1;\r\n");
        const source = {
            revision: "pin",
            blobs: { "test/language/root.js": "oid" },
            materialize(snapshot: string) {
                mkdirSync(join(snapshot, "test/language"), { recursive: true });
                writeFileSync(join(snapshot, "test/language/root.js"), bytes);
                return { "test/language/root.js": audit.sha256(bytes) };
            },
        };
        const base = {
            config,
            test262: { revision: source.revision, blobs: source.blobs },
            settings: { runtimeTimeout: 1000 },
        };
        const progress = join(dir, "progress");
        const first = audit.prepareEvidence(dir, progress, source, base, {});
        assert.equal(first.cases.length, 2);
        const manifest = readFileSync(join(dir, "manifest.json"));
        assert.equal(
            audit.prepareEvidence(dir, progress, source, base, {}).header
                .identity,
            first.header.identity,
        );
        assert.throws(() =>
            audit.prepareEvidence(
                dir,
                progress,
                source,
                { ...base, settings: { runtimeTimeout: 2000 } },
                {},
            ),
        );
        assert.deepEqual(readFileSync(join(dir, "manifest.json")), manifest);
        writeFileSync(join(dir, "sources/test/language/root.js"), "changed");
        assert.throws(() =>
            audit.prepareEvidence(dir, progress, source, base, {}),
        );
        assert.equal(
            readFileSync(join(dir, "sources/test/language/root.js"), "utf8"),
            "changed",
        );
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("orphaned and incompatible reports are rejected before replacing retained evidence", () => {
    const dir = mkdtempSync(resolve("work-test262-report-"));
    try {
        const report = join(dir, "report.json"),
            evidence = join(dir, "inputs"),
            progress = join(dir, "progress");
        const retained =
            '{"identity":"previous","results":[{"outcome":"pass"}]}\n';
        writeFileSync(report, retained);
        assert.throws(
            () =>
                audit.prepareEvidence(
                    evidence,
                    progress,
                    { blobs: {} },
                    {},
                    {},
                    report,
                ),
            /report/,
        );
        assert.equal(readFileSync(report, "utf8"), retained);
        mkdirSync(evidence, { recursive: true });
        writeFileSync(
            join(evidence, "manifest.json"),
            JSON.stringify({ header: { identity: "different" } }),
        );
        writeFileSync(progress, "{}");
        assert.throws(
            () =>
                audit.prepareEvidence(
                    evidence,
                    progress,
                    { blobs: {} },
                    {},
                    {},
                    report,
                ),
            /report/,
        );
        assert.equal(readFileSync(report, "utf8"), retained);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("toolchain snapshots keep verified compiler bytes stable across later local rebuilds", () => {
    const dir = mkdtempSync(resolve("work-test262-toolchain-"));
    try {
        const source = join(dir, "source"),
            frozen = join(dir, "frozen");
        mkdirSync(join(source, "dist/src"), { recursive: true });
        writeFileSync(
            join(source, "dist/src/compiler.js"),
            "verified compiler",
        );
        const hashes = {
            "dist/src/compiler.js": audit.sha256("verified compiler"),
        };
        audit.freezeToolchain(source, frozen, hashes);
        writeFileSync(join(source, "dist/src/compiler.js"), "rebuilt compiler");
        audit.freezeToolchain(source, frozen, hashes);
        assert.equal(
            readFileSync(join(frozen, "dist/src/compiler.js"), "utf8"),
            "verified compiler",
        );
        assert.throws(() =>
            audit.freezeToolchain(source, join(dir, "new"), hashes),
        );
        writeFileSync(
            join(frozen, "dist/src/compiler.js"),
            "changed frozen compiler",
        );
        assert.throws(() => audit.freezeToolchain(source, frozen, hashes));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("pinned Git sources use original blobs despite working-tree newline conversion", () => {
    const dir = mkdtempSync(resolve("work-test262-source-"));
    const git = (...args: string[]) => {
        const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.trim();
    };
    try {
        git("init", "-q");
        git("config", "core.autocrlf", "false");
        mkdirSync(join(dir, "test/language"), { recursive: true });
        mkdirSync(join(dir, "harness"));
        const bytes = Buffer.from("/*---\n---*/\nvar x=1;\r// exact\r\n");
        writeFileSync(join(dir, "test/language/root.js"), bytes);
        writeFileSync(join(dir, "harness/sta.js"), "// harness\n");
        git("add", ".");
        git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "fixture",
        );
        const pin = git("rev-parse", "HEAD");
        const source = audit.gitSources(dir, pin);
        assert.deepEqual(source.read("test/language/root.js"), bytes);
        const snapshot = join(dir, "snapshot");
        const hashes = source.materialize(snapshot);
        assert.deepEqual(
            readFileSync(join(snapshot, "test/language/root.js")),
            bytes,
        );
        assert.equal(hashes["test/language/root.js"], audit.sha256(bytes));
        writeFileSync(join(dir, "test/language/root.js"), "unverified");
        assert.deepEqual(source.read("test/language/root.js"), bytes);
        assert.throws(() => audit.gitSources(dir, pin));
        assert.throws(() => source.read("test/missing.js"));
        assert.ok(
            readFileSync(join(dir, "test/language/root.js")).equals(
                Buffer.from("unverified"),
            ),
        );
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("compiler build verification rejects changed sources and emitted code", () => {
    const dir = mkdtempSync(resolve("work-test262-build-"));
    try {
        mkdirSync(join(dir, "src"));
        mkdirSync(join(dir, "scripts"));
        mkdirSync(join(dir, "dist/src"), { recursive: true });
        for (const path of [
            "src/compiler.ts",
            "dist/src/compiler.js",
            "package.json",
            "package-lock.json",
            "tsconfig.json",
            "scripts/build.mjs",
            "scripts/lib-sources.mjs",
        ])
            writeFileSync(join(dir, path), "original");
        const stamp = audit.buildProvenance(dir);
        // Non-Git builds are permitted for normal builds but not audit evidence.
        assert.equal(stamp.revision, null);
        assert.throws(() => audit.verifyBuild(dir, stamp));
        const git = (...args: string[]) => {
            const run = spawnSync("git", ["-C", dir, ...args], {
                encoding: "utf8",
            });
            assert.equal(run.status, 0, run.stderr);
        };
        git("init", "-q");
        git("add", ".");
        git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "fixture",
        );
        const verified = audit.buildProvenance(dir);
        audit.verifyBuild(dir, verified);
        writeFileSync(join(dir, "src/compiler.ts"), "changed");
        assert.throws(() => audit.verifyBuild(dir, verified));
        writeFileSync(join(dir, "src/compiler.ts"), "original");
        writeFileSync(join(dir, "dist/src/compiler.js"), "changed");
        assert.throws(() => audit.verifyBuild(dir, verified));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("AOT agent extraction refuses partial programs while preserving filtered mode", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source =
        '$262.agent.start("static"); $262.agent.start(String("dynamic"));';
    assert.deepEqual(host.agentSources(source), ["static"]);
    assert.throws(() => host.agentSources(source, true), /statically/);
    assert.deepEqual(host.agentSources('$262.agent.start("static");', true), [
        "static",
    ]);
    assert.deepEqual(
        host.agentSources('$262.agent /*gap*/ .start("static");', true),
        ["static"],
    );
    assert.throws(
        () => host.agentSources('$262.agent .start(String("dynamic"));', true),
        /statically/,
    );
});

test("AOT extraction ignores ordinary receivers and keeps computed host calls", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        local.agent .start("let = ;");
        local["agent"]["start"](String("dynamic"));
        local.$262.agent.start("nested");
        function call($262) { $262.agent.start("shadowed"); }
        $262 ["agent"] /*gap*/ ["start"] ("worker");
        globalThis["$262"].agent ["start"]("other");
    `;
    assert.deepEqual(host.agentSources(source, true), ["worker", "other"]);
    assert.deepEqual(host.agentSources('local.agent.start("ordinary")'), []);
});

test("a bare script var $262 preserves the installed agent in either declaration order", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const entry = { fileName: "case.js", moduleHost: host.moduleHost };
    const call = '$262.agent.start("$262.agent.leaving();");';
    for (const source of [`var $262; ${call}`, `${call} var $262;`]) {
        for (const auditMode of [false, true]) {
            assert.deepEqual(host.agentSources(source, auditMode), [
                "$262.agent.leaving();",
            ]);
            assert.deepEqual(host.agentSources(source, auditMode, entry), []);
        }
    }
    const paired = `
        var $262 = { agent: { start(value) {} } };
        $262.agent.start("let = ;");
        globalThis.$262.agent.start("host");
    `;
    assert.deepEqual(host.agentSources(paired, true), []);
    assert.deepEqual(host.agentSources(paired, true, entry), ["host"]);
    assert.throws(
        () =>
            host.agentSources('var $262; $262.agent.start(String("x"));', true),
        { adapter: true, message: /statically/ },
    );
});

test("a script globalThis initializer replaces only the qualified receiver, after evaluation", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        globalThis["$262"]["agent"]["start"]("before");
        var globalThis = {
            started: globalThis.$262.agent.start("during"),
            $262: { agent: { start(value) {} } }
        }, result = globalThis["$262"]["agent"]["start"]("let = ;");
        var globalThis;
        globalThis.$262.agent.start(String("data"));
        $262.agent.start("direct");
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "before",
            "during",
            "direct",
        ]);
    assert.throws(
        () =>
            host.agentSources(
                'globalThis.$262.agent.start(String("x")); var globalThis = {};',
                true,
            ),
        { adapter: true, message: /statically/ },
    );
});

test("script writes to $262 affect both spellings without hiding earlier calls", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    for (const target of ["var $262", "$262", 'globalThis["$262"]']) {
        const source = `
            $262.agent.start("before");
            ${target} = { agent: { start(value) {} } };
            var $262;
            $262.agent.start("let = ;");
            globalThis["$262"].agent.start(String("data"));
        `;
        assert.deepEqual(host.agentSources(source), ["before"]);
        assert.deepEqual(host.agentSources(source, true), ["before"]);
    }
});

test("AOT extraction keeps normal and caught paths separate until finally", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        try {} catch (e) { $262 = {}; }
        $262.agent.start("normal");
        try { mayThrow(); $262 = {}; }
        catch { globalThis.$262.agent.start("caught"); }
        finally { $262.agent.start("finally"); }
        $262.agent.start("after");
        try {} catch ($262) { $262.agent.start(String("local")); }
        finally { globalThis.$262 = { agent: { start(value) {} } }; }
        $262.agent.start(String("data"));
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "normal",
            "caught",
            "finally",
            "after",
        ]);
    assert.throws(
        () =>
            host.agentSources(
                'try {} catch { $262 = {}; } $262.agent.start(String("x"));',
                true,
            ),
        { adapter: true, message: /statically/ },
    );
});

test("AOT extraction catches throws after a receiver change but before the store", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const worker = "$262.agent.leaving();";
    for (const body of [
        "globalThis = {}; $262 = null.x;",
        "$262 = (function () { throw 0; })(globalThis = {});",
        "try { $262 = null.x; } finally { globalThis = {}; }",
    ]) {
        const prefix = `try { ${body} } catch {} globalThis.$262 = {};`;
        const source = `${prefix} $262.agent.start("${worker}");`;
        for (const auditMode of [false, true])
            assert.deepEqual(host.agentSources(source, auditMode), [worker]);
        const dynamic = `${prefix} $262.agent.start(String("dynamic"));`;
        assert.deepEqual(host.agentSources(dynamic), []);
        assert.throws(() => host.agentSources(dynamic, true), {
            adapter: true,
            message: /statically/,
        });
    }
    for (const target of ["$262", "globalThis.$262"]) {
        const source = `
            $262.agent.start("before");
            try {
                ${target} = (globalThis = {}, {
                    agent: { start(v) { return v; } }
                });
            } catch {}
            globalThis.$262 = {};
            $262.agent.start(String("data"));
            $262.agent.start("let = ;");
        `;
        for (const auditMode of [false, true])
            assert.deepEqual(host.agentSources(source, auditMode), ["before"]);
    }
});

// Each snippet has one candidate call. An earlier host call also makes a
// parse/bind failure or a discarded program visible in the negative cases.
async function checkAgentCalls(workers: string[], ordinary: string[]) {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const worker = "$262.agent.leaving();";
    for (const snippet of workers) {
        const source = snippet.replace("ARG", JSON.stringify(worker));
        for (const auditMode of [false, true])
            assert.deepEqual(
                host.agentSources(source, auditMode),
                [worker],
                source,
            );
        const dynamic = snippet.replace("ARG", 'String("dynamic")');
        assert.deepEqual(host.agentSources(dynamic), [], dynamic);
        assert.throws(
            () => host.agentSources(dynamic, true),
            { adapter: true, message: /statically/ },
            dynamic,
        );
    }
    for (const snippet of ordinary) {
        for (const argument of ['String("data")', '"let = ;"']) {
            const source =
                '$262.agent.start("before"); ' +
                snippet.replace("ARG", argument);
            for (const auditMode of [false, true])
                assert.deepEqual(
                    host.agentSources(source, auditMode),
                    ["before"],
                    source,
                );
        }
    }
}

test("AOT extraction separates switch matches, fallthrough and exits", async () => {
    const call = "$262.agent.start(ARG);";
    const ordinary = "$262 = { agent: { start(v) { return v; } } };";
    await checkAgentCalls(
        [
            `switch (1) { case 1: break; default: throw 0; } ${call}`,
            `switch (choice) { case 1: throw 0; case 2: break; default: ${ordinary} } ${call}`,
            `switch (choice) { case 1: ${ordinary} break; case 2: throw 0; } ${call}`,
            `switch (2) { default: throw 0; case 2: case 3: ${call} }`,
            `switch (1) { case 1: try { break; } finally {} default: throw 0; } ${call}`,
        ],
        [
            `switch (1) { case 1: ${ordinary} break; default: break; } ${call}`,
            `switch (1) { case 1: case 2: ${ordinary} } ${call}`,
            `switch (choice) { case 1: throw 0; default: ${ordinary} } ${call}`,
            `switch (1) { case 1: try { break; } finally { ${ordinary} } } ${call}`,
            `try { switch (1) { case 1: break; case fail(): throw 0; } ${ordinary} } catch {} ${call}`,
        ],
    );
});

test("AOT extraction resolves hoisted declarations at the call site", async () => {
    const call = "$262.agent.start(ARG);";
    const ordinary = "{ agent: { start(v) { return v; } } }";
    const launch = `function launch() { ${call} }`;
    const deferred = `function launch() {
        try { $262 = ordinary; } catch { ${call} }
    }`;
    const init = `const ordinary = ${ordinary};`;
    await checkAgentCalls(
        [
            `"use strict"; switch (0) { case 0: launch(); break; case 1: ${launch} }`,
            `launch(); ${init} ${deferred}`,
            `{ launch(); ${init} ${deferred} }`,
            `launch(); ${init} launch(); ${deferred}`,
            `${launch} Promise.resolve().then(launch);`,
        ],
        [
            `switch (0) { case 0: $262 = ${ordinary}; launch(); break; case 1: ${launch} }`,
            `switch (0) { case 0: { function launch() {} launch(); } break; case 1: ${launch} }`,
            `${deferred} ${init} launch();`,
            `${init} launch(); ${deferred}`,
            `launch(); ${init} function launch() { try { globalThis = ordinary; ${call} } catch {} }`,
            `${launch} $262 = ${ordinary}; launch();`,
            `${launch} launch($262 = ${ordinary});`,
        ],
    );
});

test("AOT extraction uses the lexical state at invocation for function expressions", async () => {
    const call = "$262.agent.start(ARG);";
    const body = `{ if (ready) ${call} }`;
    const arrow = `const launch = () => ${body};`;
    const init = "const ready = true;";
    const ordinary = "{ agent: { start(v) { return v; } } }";
    const caught = `const launch = function run() {
        try { $262 = replacement; } catch { ${call} }
    };`;
    await checkAgentCalls(
        [
            `${arrow} ${init} launch();`,
            `let launch; launch = () => ${body}; ${init} launch();`,
            `var launch = function run() ${body}; ${init} launch();`,
            `${arrow} const run = launch; ${init} run();`,
            `${caught} launch(); const replacement = ${ordinary};`,
            `${arrow} Promise.resolve().then(launch); ${init}`,
            `register(function run() ${body}); ${init}`,
            `${arrow} register({ launch }); ${init}`,
            `${arrow} callbacks.run = launch; ${init}`,
            `${arrow} let ready = false; register(launch); ready = true;`,
            `let launch; launch = function run() ${body}; ${init} launch();`,
            `function invoke(fn) { fn(); } ${arrow} ${init} invoke(launch);`,
        ],
        [
            `${arrow} launch(); ${init}`,
            `${arrow} const ready = false; launch();`,
            `${arrow} let ready; launch();`,
            `${arrow} register(launch); const ready = false;`,
            `${arrow} register(launch); $262 = ${ordinary}; ${init}`,
            `${arrow} ${init} if (false) launch();`,
            `let launch = () => ${body}; ${init} launch = () => {}; launch();`,
            `${caught} const replacement = ${ordinary}; launch();`,
            `${arrow} ${init} launch($262 = ${ordinary});`,
            `const launch = () => { ${call} }; $262 = ${ordinary}; launch();`,
        ],
    );
});

test("AOT extraction copies only reached Annex B block bindings", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    const block = `switch (0) { case 0: ${launch} }`;
    await checkAgentCalls(
        [
            `${block} launch();`,
            `switch (0) { case 0: case 1: ${launch} } launch();`,
            `function outer() { { ${launch} } launch(); } outer();`,
            `${block} new Promise(launch);`,
        ],
        [
            `switch (0) { case 0: break; case 1: ${launch} } launch();`,
            `switch (0) { case 0: launch = () => {}; ${launch} } launch();`,
            `function outer() { "use strict"; ${block} launch(); } outer();`,
            `function outer(launch) { ${block} launch(); } outer(() => {});`,
            `const launch = () => {}; ${block} launch();`,
            `${block} $262 = { agent: { start(v) {} } }; launch();`,
        ],
    );
});

test("AOT extraction invokes the captured built-in Promise executor after arguments", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    const other = "function Other() {}";
    await checkAgentCalls(
        [
            `${launch} new Promise(launch);`,
            `${launch} new globalThis["Promise"](launch);`,
            `${launch} new Promise(launch, launch = function () {});`,
            `${launch} new Promise((Promise = function () {}, launch));`,
            `${launch} const P = Promise; Promise = null; new P(launch);`,
        ],
        [
            `${launch} new Promise(launch, $262 = { agent: { start(v) {} } });`,
            `${launch} new Promise(() => {}, launch);`,
            `${launch} let f = () => {}; new Promise(f, f = launch);`,
            `${launch} { function Promise() {} new Promise(launch); }`,
            `${launch} ${other} globalThis.Promise = Other; new Promise(launch);`,
            `${launch} ${other} Promise = Other; new globalThis.Promise(launch);`,
            `${launch} ${other} new Other(launch);`,
            `${launch} new Object(launch);`,
            `${launch} Promise(launch);`,
            `function launch() { if (ready) $262.agent.start(ARG); }
             new Promise(launch); const ready = true;`,
        ],
    );
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        const launch = () => $262.agent.start("executor");
        new Promise(launch, $262.agent.start("argument"));
        launch();
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "argument",
            "executor",
            "executor",
        ]);
});

test("AOT extraction retains constructor result identity across argument effects", async () => {
    const call = "$262.agent.start(ARG);";
    await checkAgentCalls(
        [
            `switch ($262) { case new Object($262): ${call} }`,
            `$262 = new Object($262, $262 = {}); ${call}`,
            `function C() { return $262; } switch ($262) { case new C(): ${call} }`,
        ],
        [
            `switch ($262) { case new Object($262): break; default: ${call} }`,
            `switch ($262) { case new Object({}): ${call} }`,
            `$262 = new Object({ agent: { start(v) { return v; } } }); ${call}`,
            `try { $262 = new Object({}); } catch {} ${call}`,
            `{ function Object() {} $262 = new Object($262); ${call} }`,
            `function C() {} switch (0) { case new C(): ${call} }`,
            `function C() {} $262 = new C() || $262; ${call}`,
        ],
    );
});

async function checkAgentSources(cases: [string, string[]][]) {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    for (const [source, expected] of cases)
        for (const auditMode of [false, true])
            assert.deepEqual(
                host.agentSources(source, auditMode),
                expected,
                source,
            );
}

test("AOT extraction resumes callers with synchronous writes and their saved arguments", async () => {
    const start = 'if (ready) $262.agent.start("void 0;");';
    await checkAgentSources([
        [
            `let ready = false; new Promise(() => { ready = true; }); ${start}`,
            ["void 0;"],
        ],
        [
            `function run() {
                let ready = false;
                function set() { ready = true; return; }
                set(); ${start}
            } run();`,
            ["void 0;"],
        ],
        [
            `let source = "before";
             function change() { source = "after"; }
             $262.agent.start(source, change());
             $262.agent.start(source);`,
            ["before", "after"],
        ],
        [
            `let ready = false;
             function fail() { ready = true; throw 0; }
             try { fail(); $262.agent.start("dead"); } catch { ${start} }`,
            ["void 0;"],
        ],
        [
            `let ready = false;
             try { new Promise(() => { ready = true; throw 0; }); }
             catch { $262.agent.start("dead"); }
             if (ready) $262.agent.start("yes"); else $262.agent.start("no");`,
            ["yes"],
        ],
    ]);
    await checkAgentCalls(
        [
            `let ready = false; function set() { ready = true; }
             register(() => { if (ready) $262.agent.start(ARG); }); set();`,
            `function choose() { if (keep) return; globalThis = {}; return; }
             globalThis = {};
             globalThis.$262 = (choose(), $262);
             $262 = {};
             globalThis.$262.agent.start(ARG);`,
        ],
        [
            `let ready = false; new Promise(() => { let ready = true; });
             if (ready) $262.agent.start(ARG);`,
            `let ready = false; register(() => { ready = true; });
             if (ready) $262.agent.start(ARG);`,
            `function replace() { $262 = {}; }
             replace(); $262.agent.start(ARG);`,
            `function replace() { globalThis = {}; }
             globalThis = {};
             globalThis.$262 = (replace(), $262);
             $262 = {};
             globalThis.$262.agent.start(ARG);`,
        ],
    );
});

test("AOT extraction distinguishes primitive addition from executor rejection", async () => {
    await checkAgentSources([
        [
            `var src = 'var x=1';
             new Promise(() => { src = 'var x='; src = src + 1; });
             $262.agent.start(src);`,
            ["var x=1"],
        ],
        [
            `let src = "void ";
             new Promise(() => {
                 src = src + (src = "discarded", true + null);
                 src = src + (1n + 2n);
             });
             $262.agent.start(src);`,
            ["void 13"],
        ],
        [
            `let src = "before";
             try {
                 new Promise(() => { src = "rejected"; 1n + 1; src = "dead"; });
             } catch { $262.agent.start("escaped"); }
             $262.agent.start(src);`,
            ["rejected"],
        ],
        [
            `function fail() { throw 0; }
             let src = "before";
             new Promise(() => { src = "rejected"; src = src + fail(); });
             $262.agent.start(src);`,
            ["rejected"],
        ],
        [
            `const value = input();
             let src = "before";
             new Promise(() => { src = "coercion"; value + 1; src = "after"; });
             $262.agent.start(src);`,
            ["after", "coercion"],
        ],
    ]);
});

test("AOT extraction initializes parameters in order from saved arguments", async () => {
    await checkAgentSources([
        [
            `var src = 'void 0';
             function run(x = (src = 'void 1')) {}
             run(1); $262.agent.start(src);`,
            ["void 0"],
        ],
        [
            `let src = "void 0";
             function run(x = (src = "void 1")) {}
             function pass(undefined) { run(undefined); }
             const supplied = {};
             run(null); run(0); run(false); run(""); run(supplied); pass(1);
             $262.agent.start(src);`,
            ["void 0"],
        ],
        [
            `let src = "before", arg;
             function run(x = src + "1", y = x + "2") {
                 var src = "local";
                 $262.agent.start(y);
             }
             run(arg, void (arg = 1), src = "void ");
             run(undefined);
             run();`,
            ["void 12", "void 12", "void 12"],
        ],
        [
            `function run(x = y, y) { $262.agent.start("dead"); }
             try { run(undefined, 1); } catch { $262.agent.start("caught"); }`,
            ["caught"],
        ],
        [
            `let src = "supplied";
             function run(x = (src = "defaulted")) {}
             run(input()); $262.agent.start(src);`,
            ["supplied", "defaulted"],
        ],
        [
            `let src = "supplied";
             function run(x, y = (src = "defaulted")) {}
             run(...input()); $262.agent.start(src);`,
            ["supplied", "defaulted"],
        ],
        [
            `let src = "supplied";
             register((x = (src = "defaulted")) => $262.agent.start(src));`,
            ["supplied", "defaulted"],
        ],
        [
            `let src = "void ";
             new Promise((resolve = (src = "bad"), reject = (src = "bad"),
                          extra = src + "0") => $262.agent.start(extra));`,
            ["void 0"],
        ],
    ]);
});

test("AOT extraction binds pattern leaves before later keys and defaults", async () => {
    for (const call of ["F", "new F"])
        await checkAgentSources([
            [
                `function F([x, y = x + 1]) { $262.agent.start("void 0"); }
                 ${call}([1]);`,
                ["void 0"],
            ],
            [
                `function F({key, [key]: [x, , y = x + "1"]}, z = y + "2") {
                     $262.agent.start(z);
                 }
                 ${call}({key: "items", items: ["void "]});`,
                ["void 12"],
            ],
            [
                `function F([x = $262.agent.start("skipped"),
                             y = ($262.agent.start(x), x + "1")]) {
                     $262.agent.start(y);
                 }
                 ${call}(["void ", undefined], $262.agent.start("argument"));`,
                ["argument", "void ", "void 1"],
            ],
            [
                `function F([x = y, y]) { $262.agent.start("dead"); }
                 try { ${call}([, 1]); } catch { $262.agent.start("caught"); }`,
                ["caught"],
            ],
            [
                `function F({key, [key]: run, ...rest}, ...[x, y = x + "0"]) {
                     run(y);
                 }
                 ${call}({key: "cb", cb: s => $262.agent.start(s)}, "void ");`,
                ["void 0"],
            ],
        ]);
});

test("AOT pattern reads preserve allocation identity and allow inherited properties", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    const match = "switch (x) { case y: launch(); }";
    await checkAgentCalls(
        [
            `${launch} function F({a: x, a: y}) { ${match} } F({a: []});`,
            `${launch} function F({a: x, ["a"]: y}) { ${match} } F({a: {}});`,
            `${launch} function F({toString}) { if (toString) launch(); } F({});`,
            `${launch} function F({other}) { if (other) launch(); } F({});`,
            `${launch} function F({a = launch()}) {} F({a: undefined});`,
            `${launch} function F({other}) {} try { F({}); } catch { launch(); }`,
        ],
        [
            `${launch} function F({x, y}) { ${match} } F({x: [], y: []});`,
            `${launch} function F({a: x, a: y}) {
                switch (x) { case y: break; default: launch(); }
             } F({a: {}});`,
            `${launch} function F({toString}) { if (toString) launch(); }
             F({toString: false});`,
            `${launch} function F({a = launch()}) {}
             try { F({a: null}); } catch { launch(); }`,
        ],
    );
});

test("AOT defaults keep unbound arguments and their captured cells alive", async () => {
    const setup = `let cb;
        function save(k) { cb = () => k(); }
        save(() => $262.agent.start("void 0"));
        function noop() {}`;
    for (const call of ["F", "new F"])
        await checkAgentSources([
            [
                `${setup}
                 function F(a = noop(), b) { b(); }
                 ${call}(undefined, cb, cb = null);`,
                ["void 0"],
            ],
            [
                `${setup}
                 function nested() { noop(); }
                 function F([a = nested(), b]) { b(); b(); }
                 ${call}([undefined, cb], cb = null);`,
                ["void 0", "void 0"],
            ],
            [
                `${setup}
                 function F(a = noop(), b) { if (b) b(); }
                 ${call}(undefined, cb = null, cb);
                 $262.agent.start("after");`,
                ["after"],
            ],
        ]);
});

test("AOT default closures retain parameters across body var declarations", async () => {
    for (const call of ["F", "new F"])
        await checkAgentSources([
            [
                `function F(x, g = () => { if (x) $262.agent.start("void 0"); }) {
                     var x = 0;
                     g();
                 }
                 ${call}(1);`,
                ["void 0"],
            ],
            [
                `function F(x, g = () => { $262.agent.start(x); x = "changed"; }) {
                     var x;
                     function read() { $262.agent.start(x); }
                     read(); x = "body"; g(); read(); g();
                 }
                 ${call}("parameter");`,
                ["parameter", "parameter", "body", "changed"],
            ],
            [
                `function F(x, g = () => $262.agent.start(x)) {
                     x = "shared"; g();
                 }
                 ${call}("parameter");`,
                ["shared"],
            ],
        ]);
});

test("AOT extraction preserves spread positions and inspects uncertain callbacks", async () => {
    for (const call of ["F", "new F"])
        await checkAgentSources([
            [
                `function F(x, run) { run(); }
                 ${call}(...[0], () => $262.agent.start("void 0"));`,
                ["void 0"],
            ],
            [
                `function F(x, run) { run(x); run(x); }
                 ${call}(...[], ...["void 0", s => $262.agent.start(s)],
                         $262.agent.start("argument"));`,
                ["argument", "void 0", "void 0"],
            ],
            [
                `function F(x, run) { run(); }
                 ${call}(...[0, () => {}], () => $262.agent.start("unused"));
                 $262.agent.start("after");`,
                ["after"],
            ],
            [
                `function F(x, run) { run(); }
                 ${call}(...input(), () => $262.agent.start("possible"));`,
                ["possible"],
            ],
            [
                `function F([x, run]) { run(); }
                 ${call}([...input(), () => $262.agent.start("possible")]);`,
                ["possible"],
            ],
        ]);
});

test("AOT spread callbacks survive indexed arguments and opaque consumers", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    await checkAgentCalls(
        [
            `${launch} function F() { arguments[0](); } F(...[launch]);`,
            `${launch} function F() { arguments[index](); } new F(...[launch]);`,
            `${launch} function F(...fs) { fs.forEach(f => f()); } F(...[launch]);`,
            `${launch} new Unknown(...[launch]);`,
        ],
        [
            `${launch} function F() { arguments[1](); } F(...[launch, () => {}]);`,
            `${launch} function F() { return arguments.length; } F(...[launch]);`,
            `${launch} function F(arguments) { arguments(); } F(...[() => {}, launch]);`,
        ],
    );
    await checkAgentSources([
        [
            `function F() { arguments[1]("one"); arguments[1]("two"); }
             F(...[0, s => $262.agent.start(s)], $262.agent.start("argument"));`,
            ["argument", "one", "two"],
        ],
        [
            `let source = "before";
             function F() { arguments[(source = "key", 0)](source); }
             F(...[s => $262.agent.start(s)]);`,
            ["key"],
        ],
        [
            `function F(run) { run = () => $262.agent.start("mapped"); arguments[0](); }
             function G(run) { "use strict"; run = () => {}; arguments[0](); }
             F(...[() => {}]); G(...[() => $262.agent.start("original")]);`,
            ["mapped", "original"],
        ],
        [
            `function F(cb) {
                 if (!arguments.length) return;
                 cb("from arguments");
             }
             F(...[]);
             F(...[s => $262.agent.start(s)]);`,
            ["from arguments"],
        ],
        [
            `function F(cb) {
                 if (!arguments.length) return;
                 cb();
             }
             F(...[() => $262.agent.start("once")]);`,
            ["once"],
        ],
        [
            `const config = { timeouts: { small: 0 } };
             if (!config.timeouts.small) $262.agent.start("ordinary property");`,
            ["ordinary property"],
        ],
        [
            `!(value => $262.agent.start(value));
             try { !later; const later = 0; $262.agent.start("dead"); }
             catch { $262.agent.start("caught"); }`,
            ["caught"],
        ],
        [
            `const [first, second = !first] = [1];
             class C { static { !C; $262.agent.start("static block"); } }
             function* run() { if (!ready) return; $262.agent.start("resumed"); }
             const iterator = run();
             const ready = true;
             iterator.next();`,
            ["static block", "resumed"],
        ],
        [
            `try { const [x = !(x === 0)] = []; $262.agent.start("dead pattern"); }
             catch { $262.agent.start("pattern TDZ"); }
             try { class C { [!(C === 0)]() {} } $262.agent.start("dead class"); }
             catch { $262.agent.start("class TDZ"); }
             for (const [x, y = !x] of [[1]]) $262.agent.start("loop binding");`,
            ["pattern TDZ", "class TDZ", "loop binding"],
        ],
        [
            `function* run() {
                 (() => { !(x === 0); $262.agent.start("dead helper"); })();
                 let x;
             }
             try { run().next(); } catch { $262.agent.start("helper TDZ"); }`,
            ["helper TDZ"],
        ],
        [
            `var globalThis = { $262: null };
             globalThis.$262 = $262;
             globalThis.$262.agent.start("qualified write");`,
            ["qualified write"],
        ],
        [
            `const state = { ready: false };
             Promise.resolve().then(() => {
                 if (state.ready) $262.agent.start("updated field");
             });
             state.ready = true;`,
            ["updated field"],
        ],
        [
            `class C {
                 [Promise.resolve().then(() => {
                     if (!C) return;
                     $262.agent.start("initialized class");
                 })]() {}
             }`,
            ["initialized class"],
        ],
        [
            `Array.prototype[0] = true;
             const [ready] = [,];
             delete Array.prototype[0];
             if (ready) $262.agent.start("inherited slot");`,
            ["inherited slot"],
        ],
        [
            `var globalThis = { source: "normal field", $262: null };
             globalThis.$262 = $262;
             globalThis.$262.agent.start(globalThis.source);`,
            ["normal field"],
        ],
        [
            `const state = { source: "retained source" };
             Promise.resolve().then(() => $262.agent.start(state.source));
             assert.sameValue(typeof state.source, "string");`,
            ["retained source"],
        ],
        [
            `Array.prototype[1] = true;
             function F([x = y, y]) { $262.agent.start("dead"); }
             try { F([, 1]); } catch { $262.agent.start("parameter TDZ"); }
             delete Array.prototype[1];`,
            ["parameter TDZ"],
        ],
        [
            `var [...globalThis] = [true];
             if (globalThis[0]) $262.agent.start("global rest element");`,
            ["global rest element"],
        ],
        [
            `if (1 === 1) Array.prototype[0] = true;
             else Array.prototype[1] = true;
             const [ready] = [,];
             if (ready) $262.agent.start("branch index");`,
            ["branch index"],
        ],
        [
            `const state = { ready: false };
             [state.ready] = [true];
             if (state.ready) $262.agent.start("destructuring write");`,
            ["destructuring write"],
        ],
        [
            `const state = { ready: false };
             for (state.ready of [true]) {}
             if (state.ready) $262.agent.start("for-of write");`,
            ["for-of write"],
        ],
        [
            `const state = { ready: false };
             for (state.ready in { key: 0 }) {}
             if (state.ready) $262.agent.start("for-in write");`,
            ["for-in write"],
        ],
        [
            `var Array = { ready: false };
             Promise.resolve().then(() => {
                 if (globalThis.Array.ready) $262.agent.start("new global receiver");
             });
             globalThis = { Array: { ready: true } };`,
            ["new global receiver"],
        ],
        [
            `function* run() {
                 const obj = {};
                 obj[key] = 1;
                 $262.agent.start("deferred write key");
             }
             const iterator = run();
             const key = "x";
             iterator.next();`,
            ["deferred write key"],
        ],
        [
            `const state = { source: "old member" };
             [state.source = $262.agent.start(state.source)] = [];
             function fail() { throw 0; }
             let x;
             [[x = $262.agent.start("nested default")] = fail()] = [[]];`,
            ["old member", "nested default"],
        ],
        [
            `function* run() {
                 [value] = [1];
                 $262.agent.start("deferred assignment");
             }
             const iterator = run();
             let value;
             iterator.next();`,
            ["deferred assignment"],
        ],
        [
            `function* run() {
                 try { [value] = [1]; }
                 catch { $262.agent.start("deferred exception"); }
             }
             run().next();
             let value;`,
            ["deferred exception"],
        ],
        [
            `let value;
             const list = ([value] = [0, () => $262.agent.start("remaining slot")]);
             list[1]();
             ([value] = [0, source => $262.agent.start(source)])[1]("direct result");`,
            ["remaining slot", "direct result"],
        ],
        [
            `let value;
             const list = ([value] = [0, false]);
             Promise.resolve().then(() => {
                 if (list[1]) $262.agent.start("mutated array");
             });
             list[1] = true;`,
            ["mutated array"],
        ],
        [
            `let value;
             const list = ([value] = [0, false]);
             if (list[(list[1] = true, 1)]) $262.agent.start("computed mutation");`,
            ["computed mutation"],
        ],
        [
            `let value;
             const list = ([value] = [0, false]);
             function change() { list[1] = true; }
             function nested() { change(); }
             if (list[(nested(), 1)]) $262.agent.start("nested mutation");`,
            ["nested mutation"],
        ],
        [
            `let list, value;
             [$262] = [...(list = ([value] = [$262])), list[0] = null];
             $262.agent.start("copied spread");`,
            ["copied spread"],
        ],
        [
            `let list, first;
             const [[ready]] = [
                 ...(list = ([first] = [[false]])),
                 list[0][0] = true
             ];
             if (ready) $262.agent.start("nested spread reference");`,
            ["nested spread reference"],
        ],
        [
            `const [...list] = [$262];
             function inspect() { void list; }
             $262 = list[(inspect(), 0)];
             $262.agent.start("read-only helper");`,
            ["read-only helper"],
        ],
        [
            `const [...list] = [false, true];
             function change() { void list; list.reverse(); }
             if (list[(change(), 0)]) $262.agent.start("method receiver");`,
            ["method receiver"],
        ],
        [
            `let list, first;
             const [[source]] = [
                 ...(list = ([first] = [["preserved source", 0]])),
                 list[0][1] = 1
             ];
             $262.agent.start(source);`,
            ["preserved source"],
        ],
        [
            `let list, first;
             Array(list = ([first] = ["intrinsic Array"]));
             $262.agent.start(list[0]);`,
            ["intrinsic Array"],
        ],
        [
            `function run(value) {
                 arguments[0] = "written through arguments";
                 $262.agent.start(value);
                 value = "written through parameter";
                 $262.agent.start(arguments[0]);
             }
             run(false);`,
            ["written through arguments", "written through parameter"],
        ],
        [
            `var globalThis = { Array: false };
             Promise.resolve().then(() => {
                 if (globalThis.Array) $262.agent.start("updated global property");
             });
             globalThis.Array = true;`,
            ["updated global property"],
        ],
        [
            `let value;
             String(value = ({} = {
                 ready: false,
                 toString() { this.ready = true; return ""; }
             }));
             if (value.ready) $262.agent.start("coercive String");`,
            ["coercive String"],
        ],
        [
            `let value;
             Symbol(value = ({} = {
                 ready: false,
                 toString() { this.ready = true; return ""; }
             }));
             if (value.ready) $262.agent.start("coercive Symbol");`,
            ["coercive Symbol"],
        ],
        [
            `const [...list] = [null, false];
             list[0] = function () { this[1] = true; };
             list[0]();
             if (list[1]) $262.agent.start("written through this");`,
            ["written through this"],
        ],
        [
            `function run(value) {
                 value = function () { value = this; };
                 arguments[0]();
                 void arguments;
             }
             run(1);
             $262.agent.start("after mapped receiver cycle");`,
            ["after mapped receiver cycle"],
        ],
        [
            `function run(value) {
                 arguments[0] = 0;
                 arguments[0]++;
                 if (value) $262.agent.start("mapped update");
             }
             run(1);`,
            ["mapped update"],
        ],
        [
            `function run(value) {
                 arguments[1]();
                 if (value) $262.agent.start("mapped receiver write");
             }
             run(0, function () { this[0] = 1; });`,
            ["mapped receiver write"],
        ],
        [
            `function run(...args) { args[0](); }
             run(function () {
                 const [, callback] = this;
                 callback();
             }, () => $262.agent.start("receiver callable"));`,
            ["receiver callable"],
        ],
        [
            `function run(callback) {
                 arguments[0] ??= () => {};
                 arguments[0]();
             }
             run(() => $262.agent.start("retained mapped callable"));`,
            ["retained mapped callable"],
        ],
        [
            `function run(value) {
                 arguments[0] ||= 1;
                 if (value) $262.agent.start("taken logical assignment");
             }
             run(0);`,
            ["taken logical assignment"],
        ],
        [
            `let ready = false;
             function run(value) {
                 arguments[0] ??= 1;
                 arguments[1]();
             }
             run(0, () => { ready = true; });
             if (ready) $262.agent.start("skipped logical assignment");`,
            ["skipped logical assignment"],
        ],
        [
            `const state = { ready: false };
             queueMicrotask(() => {
                 state.ready &&= $262.agent.start("deferred logical write");
             });
             state.ready = true;`,
            ["deferred logical write"],
        ],
        [
            `function run() {
                 let source = "(";
                 arguments.length &&= (source = "0");
                 $262.agent.start(source);
             }
             run(1);`,
            ["0"],
        ],
        [
            `function launch(source) { $262.agent.start(source); }
             const box = { callback: null };
             box.callback ||= launch;
             launch("known stored callback");`,
            ["known stored callback"],
        ],
        [
            `const box = { callbacks: [null] };
             box.callbacks[0] ||= (source) => $262.agent.start(source);
             const [run] = box.callbacks;
             run("destructured callback");`,
            ["destructured callback"],
        ],
        [
            `const box = { run: null };
             queueMicrotask(() => {
                 const { run } = box;
                 run();
             });
             box.run ||= () => $262.agent.start("deferred destructured callback");`,
            ["deferred destructured callback"],
        ],
        [
            `const box = { ready: false };
             function* run() {
                 const { ready } = box;
                 if (ready) $262.agent.start("generator receiver update");
             }
             const iterator = run();
             box.ready = true;
             iterator.next();`,
            ["generator receiver update"],
        ],
        [
            `const box = { run: null };
             box.run ||= source => $262.agent.start(source);
             const { run } = box;
             run?.("optional destructured callback");`,
            ["optional destructured callback"],
        ],
        [
            `const box = { values: [,] };
             queueMicrotask(() => {
                 const [ready] = box.values;
                 if (ready) $262.agent.start("inherited value after scheduling");
             });
             Array.prototype[0] = true;`,
            ["inherited value after scheduling"],
        ],
        [
            `var source = "0";
             function* run() {
                 const box = { bad: false };
                 const { bad } = box;
                 if (bad) source = "(";
                 $262.agent.start(source);
             }
             run().next();`,
            ["0"],
        ],
        [
            `let ready = false;
             function* run(callback) { callback(); }
             const iterator = run?.(() => {
                 if (ready) $262.agent.start("optional generator callback");
             });
             ready = true;
             iterator.next();`,
            ["optional generator callback"],
        ],
        [
            `function* run() {
                 $262.agent.start("optional generator body");
             }
             const iterator = run?.();
             iterator.next();`,
            ["optional generator body"],
        ],
        [
            `async function run() {
                 await 0;
                 $262.agent.start("optional async body");
             }
             run?.();`,
            ["optional async body"],
        ],
        [
            `function* run() {
                 const box = { values: [false] };
                 yield box.values;
                 const [ready] = box.values;
                 if (ready) $262.agent.start("updated yielded array");
             }
             const iterator = run();
             iterator.next().value[0] = true;
             iterator.next();`,
            ["updated yielded array"],
        ],
        [
            `function* run() {
                 yield ready;
                 $262.agent.start("resumed after initialization");
             }
             const iterator = run();
             const ready = true;
             iterator.next();
             iterator.next();`,
            ["resumed after initialization"],
        ],
        [
            `var source = "0";
             function launch(bad) {
                 if (bad) source = "(";
                 $262.agent.start(source);
             }
             async function later(callback, enabled) {
                 await 0;
                 if (enabled) callback(false);
             }
             later?.(launch, false);
             launch(false);`,
            ["0"],
        ],
        [
            `let ready = false;
             async function later(callback) { await 0; callback("0"); }
             later?.(source => {
                 if (ready) $262.agent.start(source);
             });
             ready = true;`,
            ["0"],
        ],
        [
            `var source = "0";
             async function run() {
                 $262.agent.start(source);
                 await 0;
             }
             run?.();
             source = "(";`,
            ["0"],
        ],
        [
            `let ready = false;
             async function later(callback) {
                 await 0;
                 queueMicrotask(callback);
             }
             later?.(() => {
                 if (ready) $262.agent.start("nested deferred callback");
             });
             ready = true;`,
            ["nested deferred callback"],
        ],
        [
            `let ready = false;
             async function later(callback) {
                 await 0;
                 if (ready) callback(true);
             }
             later?.(ok => {
                 if (ready && ok) $262.agent.start("resumed callback guard");
             });
             ready = true;`,
            ["resumed callback guard"],
        ],
        [
            `let ready = false;
             async function later(callback) { await 0; callback(ready); }
             later?.(ok => {
                 if (ready && ok) $262.agent.start("resumed callback argument");
             });
             ready = true;`,
            ["resumed callback argument"],
        ],
        [
            `let ready = 0;
             async function later(callback) { await 0; callback(); }
             later?.(() => {
                 if (ready) $262.agent.start("resumed unknown update");
             });
             ready++;`,
            ["resumed unknown update"],
        ],
        [
            `var source = "0", launch;
             function install(bad) {
                 launch = () => {
                     if (bad) source = "(";
                     $262.agent.start(source);
                 };
             }
             install(false);
             async function run() { launch(); await 0; }
             run?.();`,
            ["0"],
        ],
        [
            `let first = true, ready = false;
             function launch() {
                 if (ready) $262.agent.start("pending earlier invocation");
             }
             async function later(callback) {
                 if (first) { await 0; callback(); }
             }
             while (true) {
                 later?.(launch);
                 if (first) first = false;
                 else break;
             }
             ready = true;`,
            ["pending earlier invocation"],
        ],
        [
            `let first = true, ready = false, other = false;
             function launch() {
                 if (ready) $262.agent.start("distinct pending invocation");
             }
             async function later(callback) {
                 if (first) { await 0; callback(); }
                 else { await 0; if (other) callback(); }
             }
             while (true) {
                 later?.(launch);
                 if (first) first = false;
                 else break;
             }
             ready = true;`,
            ["distinct pending invocation"],
        ],
        [
            `function outer() {
                 var launch;
                 async function later() {
                     launch = () => $262.agent.start("assignment before await");
                     await 0;
                     launch();
                 }
                 later?.();
             }
             outer();`,
            ["assignment before await"],
        ],
        [
            `var source = "0";
             function* run() {
                 const box = { bad: false };
                 yield () => box.bad;
                 if (box.bad) source = "(";
                 $262.agent.start(source);
             }
             const iterator = run();
             iterator.next().value();
             iterator.next();`,
            ["0"],
        ],
        [
            `function* run() {
                 const [...values] = [{}, false];
                 yield () => { values[1] = true; };
                 yield* values;
                 if (values[1]) $262.agent.start("yielded external writer");
             }
             const iterator = run();
             const enable = iterator.next().value;
             iterator.next();
             enable();
             iterator.next();
             iterator.next();`,
            ["yielded external writer"],
        ],
        [
            `function run() {
                 let chain = null, pending = null;
                 async function later() {
                     await 0;
                     if (pending) $262.agent.start("pending from bounded loop");
                 }
                 for (const item of [0]) {
                     const previous = chain;
                     chain = () => previous;
                     pending = pending ? null : chain;
                     later?.();
                 }
             }
             run();`,
            ["pending from bounded loop"],
        ],
        [
            `function* run() {
                 const box = { ready: false };
                 let armed = false;
                 yield () => {
                     if (armed) box.ready = true;
                     armed = true;
                 };
                 if (box.ready) $262.agent.start("second yielded invocation");
             }
             const iterator = run();
             const enable = iterator.next().value;
             enable();
             enable();
             iterator.next();`,
            ["second yielded invocation"],
        ],
        [
            `let ready = false;
             async function later(callback) {
                 try { await Promise.reject(0); }
                 catch { callback(); }
             }
             later?.(() => {
                 if (ready) $262.agent.start("after rejected await");
             });
             ready = true;`,
            ["after rejected await"],
        ],
        [
            `let ready = false;
             async function later(callback) {
                 await 0;
                 let first = true;
                 while (true) {
                     callback(first);
                     if (first) first = false;
                     else break;
                 }
             }
             later?.(first => {
                 if (ready && first) $262.agent.start("first callback arguments");
             });
             ready = true;`,
            ["first callback arguments"],
        ],
        [
            `var source = "0";
             async function later(...args) {
                 await 0;
                 args[0]();
             }
             later?.(function () {
                 const [, bad] = this;
                 if (bad) source = "(";
                 $262.agent.start(source);
             }, false);`,
            ["0"],
        ],
        [
            `var source = "0";
             function* run() {
                 const [...values] = [{}, false];
                 yield* values;
                 if (values[1]) source = "(";
                 $262.agent.start(source);
             }
             const iterator = run();
             iterator.next();
             iterator.next();
             iterator.next();`,
            ["0"],
        ],
        [
            `let ready = false, count = 2;
             async function later(callback) { await 0; callback(); }
             while (count) {
                 count = count - 1;
                 later?.(count ? () => {
                     if (ready) $262.agent.start("first pending callback");
                 } : () => {});
             }
             ready = true;`,
            ["first pending callback"],
        ],
        [
            `function* run() {
                 const [...values] = [() => { values[1] = true; }, false];
                 yield* values;
                 if (values[1]) $262.agent.start("delegated callback mutation");
             }
             const iterator = run();
             iterator.next().value();
             iterator.next();
             iterator.next();`,
            ["delegated callback mutation"],
        ],
        [
            `var source = "0";
             function* run() {
                 const box = { values: [false] };
                 yield* box.values;
                 const [bad] = box.values;
                 if (bad) source = "(";
                 $262.agent.start(source);
             }
             const iterator = run();
             iterator.next();
             iterator.next();`,
            ["0"],
        ],
        [
            `let ready = false;
             function run() {
                 const [value] = [,];
                 if (ready && value) $262.agent.start("recursive callback");
                 else Array.prototype[0] = true;
             }
             queueMicrotask(run);
             run();
             ready = true;`,
            ["recursive callback"],
        ],
        [
            `function run(...args) { args[0](); }
             run(function () {
                 queueMicrotask(() => {
                     const [, ready] = this;
                     if (ready) $262.agent.start("updated receiver");
                 });
                 this[1] = true;
             }, false);`,
            ["updated receiver"],
        ],
        [
            `function run() { arguments[0](); }
             run(function () {
                 Array.prototype[Symbol.iterator] = null;
                 const [callback] = this;
                 $262.agent.start("arguments iterator");
             });`,
            ["arguments iterator"],
        ],
        [
            `function run(value) { arguments[1](); }
             run(undefined, function () {
                 const [source = $262.agent.start("mapped receiver default")] = this;
             });`,
            ["mapped receiver default"],
        ],
        [
            `var globalThis = { Array: null, ready: false };
             globalThis.Array = function () {
                 queueMicrotask(() => {
                     if (this.ready) $262.agent.start("deferred receiver");
                 });
             };
             globalThis.Array();
             globalThis.ready = true;`,
            ["deferred receiver"],
        ],
        [
            `var globalThis = { Array: null, $262: null };
             globalThis.$262 = $262;
             globalThis.Array = function () {
                 if (this.$262) $262.agent.start("replacement host receiver");
             };
             globalThis.Array();`,
            ["replacement host receiver"],
        ],
        [
            `const xs = [0, true];
             let value;
             if (([value] = [...xs, false])[1]) $262.agent.start("unknown spread");`,
            ["unknown spread"],
        ],
        [
            `const ordinary = { agent: { start(value) { return value; } } };
             [$262, globalThis.$262] = [$262, ordinary];
             $262.agent.start("let = ;");`,
            [],
        ],
        [
            `globalThis = {};
             [globalThis.Promise] = [() => $262.agent.start("replacement callback")];
             globalThis.Promise();`,
            ["replacement callback"],
        ],
        [
            `var globalThis = { Array: null };
             [globalThis.Array] = [[() => $262.agent.start("nested callback")]];
             globalThis.Array[0]();`,
            ["nested callback"],
        ],
        [
            `globalThis = {};
             globalThis.Promise = () => $262.agent.start("assigned callback");
             globalThis.Promise();`,
            ["assigned callback"],
        ],
        [
            `var globalThis = { Array: null };
             globalThis.Array = Array.prototype;
             [$262] = [$262];
             $262.agent.start("retained iterator");`,
            ["retained iterator"],
        ],
        [
            `var globalThis = { Array: null };
             globalThis.Array = Array.prototype;
             globalThis.Array[Symbol.iterator] = null;
             try { const [x] = [1]; }
             catch { $262.agent.start("known prototype write"); }`,
            ["known prototype write"],
        ],
        [
            `let i = 0;
             Array.prototype[i] ??= (i = 1);
             const [ready] = [,];
             if (ready) $262.agent.start("captured index");`,
            ["captured index"],
        ],
        [
            `var Array = { ready: false };
             globalThis.Array.ready = true;
             if (Array.ready) $262.agent.start("qualified global write");`,
            ["qualified global write"],
        ],
        [
            `const [first = (Array.prototype[1] = true), ready] = [undefined, ,];
             delete Array.prototype[1];
             if (ready) $262.agent.start("inherited later slot");`,
            ["inherited later slot"],
        ],
    ]);
});

test("AOT extraction retains prefix writes and separate pending worker slots", async () => {
    await checkAgentSources([
        [
            `const box = { ready: false };
             let go = false;
             async function later() {
                 box.ready = true;
                 await 0;
                 if (go && box.ready) $262.agent.start("0");
             }
             later?.();
             go = true;`,
            ["0"],
        ],
        [
            `const source = "0";
             let ready = false;
             async function send() { $262.agent.start(source); }
             async function later() {
                 send?.();
                 await 0;
                 if (ready) $262.agent.start("1");
             }
             later?.();
             ready = true;`,
            ["0", "1"],
        ],
        [
            `let n = 2, ready = false;
             async function later() {
                 if (n) {
                     await 0;
                     if (ready) $262.agent.start("0");
                 }
             }
             while (n) {
                 later?.();
                 n = n - 1;
             }
             ready = true;`,
            ["0", "0"],
        ],
    ]);
});

test("AOT extraction bounds yielded effect analysis without adding workers", async () => {
    await checkAgentSources([
        [
            `var source = "0";
             function* run() {
                 const box = { enabled: true };
                 yield () => {
                     if (box.enabled) $262.agent.start(source);
                     source = "(";
                 };
             }
             run().next().value();`,
            ["0"],
        ],
    ]);
    const source = `function* run() {
        const box = { enabled: true };
        let s = "a";
        yield () => { if (box.enabled) s = s + s + s + s; };
        $262.agent.start("0");
    }
    const it = run();
    it.next().value();
    it.next();`;
    const url = pathToFileURL(resolve("scripts/test262-host.mjs")).href;
    const child = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "--eval",
            "const { agentSources } = await import(process.argv[1]);" +
                "console.log(JSON.stringify(agentSources(process.argv[2], true)));",
            url,
            source,
        ],
        { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), ["0"]);
});

test("AOT iterator acquisition precedes later arguments and parameter binding", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    const disable = "Array.prototype[Symbol.iterator] = null;";
    await checkAgentCalls(
        [
            `${launch} ${disable} function F() {} try { F(...[]); } catch { launch(); }`,
            `${launch} const proto = String.prototype, key = Symbol.iterator;
             proto[key] = undefined; function F() {}
             try { F(...""); } catch { launch(); }`,
            `${launch} ${disable} function F([]) {} try { new F([]); } catch { launch(); }`,
            `${launch} Array.prototype[Symbol.iterator] = replacement;
             function F(x = launch()) {} F(...[1]);`,
            `${launch} Object.defineProperty(Array.prototype, Symbol.iterator, {value: null});
             function F() {} try { F(...[]); } catch { launch(); }`,
        ],
        [
            `${launch} function F() {} try { F(...[]); } catch { launch(); }`,
            `${launch} if (false) { ${disable} }
             function F(x = launch()) {} F(...[1]);`,
            `${launch} function change(Array) { ${disable} }
             change({prototype: {}});
             function F() {} try { F(...[]); } catch { launch(); }`,
            `${launch} ${disable} function F() { launch(); }
             try { F(...[launch], launch()); } catch {}`,
        ],
    );
    await checkAgentSources([
        [
            `let src = "before";
             function F() { src = "body"; }
             ${disable}
             try { F(...[src = "operand"], src = "later"); }
             catch { $262.agent.start(src); }`,
            ["operand"],
        ],
        [
            `let result;
             function F(x) { result = x; }
             if (choice) { ${disable} }
             try { F(...["intact"]); } catch { result = "caught"; }
             $262.agent.start(result);`,
            ["intact", "caught"],
        ],
    ]);
});

test("AOT extraction follows callable constructor results at invocation", async () => {
    await checkAgentSources([
        [
            `function C() { return f => f(); }
             const invoke = new C();
             invoke(() => $262.agent.start("void 0"));`,
            ["void 0"],
        ],
        [
            `function noop() {}
             function C(src) {
                 try { return f => { f(src); f(src); }; } finally { noop(); }
             }
             const invoke = new C("void 0");
             $262.agent.start("before");
             invoke(s => $262.agent.start(s));`,
            ["before", "void 0", "void 0"],
        ],
        [
            `function C() { return function (run) { run(); }; }
             const Invoke = new C();
             new Invoke(() => $262.agent.start("constructed"));`,
            ["constructed"],
        ],
        [
            `function C() { return input(); }
             const invoke = new C();
             invoke(() => $262.agent.start("possible"));`,
            ["possible"],
        ],
        [
            `function C() { return f => {}; }
             const invoke = new C();
             invoke(() => $262.agent.start("unused"));
             $262.agent.start("after");`,
            ["after"],
        ],
    ]);
});

test("AOT callable constructor results retain their invocation and activation", async () => {
    const launch = "function launch() { $262.agent.start(ARG); }";
    const ctor = "function C() { return launch; }";
    await checkAgentCalls(
        [
            `${launch} ${ctor} const f = new C(); f.call(null);`,
            `${launch} ${ctor} const f = new C(); f.apply(null, []);`,
        ],
        [
            `${launch} ${ctor} const f = new C();`,
            `${launch} ${ctor} let f = new C(); f = () => {}; f.call(null);`,
            `${launch} ${ctor} const f = new C(); f.call(null, $262 = {});`,
            `${launch} ${ctor} const f = new C(); f.apply(null, [], $262 = {});`,
        ],
    );
    await checkAgentSources([
        [
            `function C() { return s => $262.agent.start(s); }
             let f = new C();
             f.apply(f = null, ["forwarded"], $262.agent.start("argument"));`,
            ["argument", "forwarded"],
        ],
        [
            `function C() { return function (source) { this(source); }; }
             new C().call(s => $262.agent.start(s), "call");
             new C().apply(s => $262.agent.start(s), ["apply"]);`,
            ["call", "apply"],
        ],
        [
            `function C() {
                 return function () {
                     const run = () => this();
                     run.call(() => $262.agent.start("ignored"));
                 };
             }
             new C().apply(() => $262.agent.start("lexical receiver"), []);`,
            ["lexical receiver"],
        ],
        [
            `function C() {
                 return function (cb) {
                     if (cb) cb();
                     else this(() => $262.agent.start("second closure"));
                 };
             }
             new C().call(new C());`,
            ["second closure"],
        ],
        [
            `function C() {
                 return function (next) {
                     next.apply(source => $262.agent.start(source), 0);
                 };
             }
             const a = new C(), b = new C();
             try { a(b); } catch { $262.agent.start("invalid list"); }`,
            ["invalid list"],
        ],
        [
            `function C() {
                 return function (next) {
                     if (next) next.apply(null, [], source => $262.agent.start(source));
                 };
             }
             new C()(new C());
             $262.agent.start("after");`,
            ["after"],
        ],
        [
            `const config = { timeouts: { small: [] } };
             function run(again) {
                 if (again)
                     run.apply(...[() => $262.agent.start("valid list"), config.timeouts.small]);
                 else this();
             }
             run(true);`,
            ["valid list"],
        ],
        [
            `const config = { timeouts: { small: 0 } };
             try { (() => $262.agent.start("dead apply")).apply(null, config.timeouts.small); }
             catch { $262.agent.start("invalid property"); }`,
            ["invalid property"],
        ],
        [
            `function F() { try { return this; } finally { throw 0; } }
             try { F.call(s => $262.agent.start(s)); }
             catch { $262.agent.start("caught"); }`,
            ["caught"],
        ],
        [
            `function C() { return (s = "default") => $262.agent.start(s); }
             new C().apply(null);`,
            ["default"],
        ],
        [
            `function C() { return () => $262.agent.start("body"); }
             try { new C().apply(null, "not an object"); }
             catch { $262.agent.start("caught"); }`,
            ["caught"],
        ],
        [
            `function C() { return s => $262.agent.start(s); }
             let f = new C();
             f["call"](f = null, ...["forwarded"], $262.agent.start("argument"));`,
            ["argument", "forwarded"],
        ],
        [
            `function C() { return () => { throw 0; }; }
             try { new C().call(null); $262.agent.start("dead"); }
             catch { $262.agent.start("caught"); }`,
            ["caught"],
        ],
        [
            `function launch() { $262.agent.start("void 0"); }
             function C() { return () => launch(); }
             function F(...fs) { fs[0](); fs[1](); }
             F(new C(), new C());`,
            ["void 0", "void 0"],
        ],
        [
            `function C(s) { return () => $262.agent.start(s); }
             function F(...fs) { fs[1](); fs[0](); fs[1](); }
             F(new C("first"), new C("second"), new C("unused"));`,
            ["second", "first", "second"],
        ],
        [
            `function C() { return () => $262.agent.start(source); }
             register(new C(), new C());
             const source = "later";`,
            ["later", "later"],
        ],
    ]);
});

test("AOT extraction checks constructibility after evaluating arguments", async () => {
    await checkAgentSources([
        [
            `const F = () => {};
             try { new F(); } catch { $262.agent.start('void 0'); }`,
            ["void 0"],
        ],
        [
            `let src = "before", F = () => $262.agent.start("body");
             try {
                 new (src = "void ", F)(F = function () {}, src = src + "1");
                 $262.agent.start("dead");
             } catch { $262.agent.start(src); }`,
            ["void 1"],
        ],
        [
            `let src = "before", F = function (value) { src = value; };
             try { new F("constructed", F = () => $262.agent.start("called")); }
             catch { $262.agent.start("unexpected"); }
             $262.agent.start(src); F();`,
            ["constructed", "called"],
        ],
    ]);
    const kinds = ["async function", "function*", "async function*"];
    for (const declaration of kinds)
        await checkAgentSources([
            [
                `${declaration} F() { $262.agent.start("body"); }
                 try { new F(); } catch { $262.agent.start("caught"); }`,
                ["caught"],
            ],
        ]);
});

test("AOT callbacks retain each iteration's cells and share later outer writes", async () => {
    const schedule =
        "Promise.resolve().then(() => $262.agent.start(prefix + i));";
    const init = 'const prefix = "void ";';
    await checkAgentSources([
        [
            `for (let i = 0; i < 2; i++) ${schedule} ${init}`,
            ["void 0", "void 1"],
        ],
        [
            `for (var i = 0; i < 2; i++) ${schedule} ${init}`,
            ["void 2", "void 2"],
        ],
        [
            `for (let n = 0; n < 2; n++) {
                let i = n;
                ${schedule}
                i = i + 1;
            } ${init}`,
            ["void 1", "void 2"],
        ],
    ]);
});

test("AOT extraction retains pending registrations from distinct activations", async () => {
    await checkAgentSources([
        [
            `function schedule() {
                Promise.resolve().then(() => $262.agent.start(source));
             }
             schedule(); const source = "void 0;";`,
            ["void 0;"],
        ],
        [
            `function schedule(index) {
                const suffix = index + ";";
                Promise.resolve().then(() => $262.agent.start(prefix + suffix));
                return;
             }
             const suffix = "caller";
             schedule(0); schedule(1); schedule(0);
             const prefix = "void ";
             $262.agent.start(suffix);`,
            ["void 0;", "void 1;", "void 0;", "caller"],
        ],
        [
            `function schedule(set) {
                let local;
                if (set) local = true;
                register(() => {
                    if (ready && local) $262.agent.start("worker");
                });
             }
             schedule(true); schedule(false); const ready = true;`,
            ["worker"],
        ],
    ]);
});

test("AOT loop convergence preserves concrete countdowns and possible exits", async () => {
    const start = '$262.agent.start("void 0;");';
    await checkAgentSources([
        [`let n = 2; while (n) n = n - 1; ${start}`, ["void 0;"]],
        [`let n = 40; while (n) n = n - 1; ${start}`, ["void 0;"]],
        [
            `for (const i of [0]) [globalThis.Promise] = [[globalThis.Promise]];
             ${start}`,
            ["void 0;"],
        ],
        [
            `globalThis.Promise = "";
             for (const i of [0]) [globalThis.Promise] = [[...globalThis.Promise, 0]];
             ${start}`,
            ["void 0;"],
        ],
        [
            `let once = true, list;
             while (once) {
                 [...list] = [$262, ..."0123456789abcdef"];
                 once = false;
             }
             $262 = list[0];
             ${start}`,
            ["void 0;"],
        ],
        [
            `let fn = () => {};
             while (again) { const previous = fn; fn = () => previous(); }
             ${start}`,
            ["void 0;"],
        ],
        [
            `let n = 3;
             while (n) { $262.agent.start("void " + n); n = n - 1; }
             ${start}`,
            ["void 3", "void 2", "void 1", "void 0;"],
        ],
    ]);
    await checkAgentCalls(
        ["let n = 2; while (n) n = n - 1; $262.agent.start(ARG);"],
        ["let n = 2; while (true) n = n - 1; $262.agent.start(ARG);"],
    );
});

test("AOT extraction follows loop back edges and separates loop exits", async () => {
    const call = "$262.agent.start(ARG);";
    const ordinary = "$262 = { agent: { start(v) { return v; } } };";
    await checkAgentCalls(
        [
            `while (true) { if (globalThis) { globalThis = null; continue; } ${call} break; }`,
            `while (true) {
                switch (globalThis) {
                    case null: globalThis = 0; continue;
                    case 0: ${call} break;
                    default: globalThis = null; continue;
                }
                break;
            }`,
            `outer: for (; true; globalThis = null) { if (globalThis) continue outer; ${call} break; }`,
            `do { if (globalThis) globalThis = null; else { ${call} break; } } while (true);`,
            `while (condition) { ${call} globalThis = null; }`,
        ],
        [
            `while (true) { if (globalThis) { globalThis = null; ${ordinary} continue; } ${call} break; }`,
            `while (globalThis) { globalThis = null; continue; } if (globalThis) { ${call} }`,
            `do { if (globalThis) { globalThis = null; continue; } ${call} } while (false);`,
            `while (true) { if (globalThis) continue; ${call} break; }`,
            `while (true) { continue; } ${call}`,
        ],
    );
});

test("AOT extraction keeps separate starts in counted iterations and calls", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        function launch() { $262.agent.start("same"); }
        for (let i = 0; i < 2; i++) launch();
        launch();
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "same",
            "same",
            "same",
        ]);
});

test("AOT agent templates use captured bindings across shadowing loops and calls", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const start = "$262.agent.start(`void ${i};`);";
    const launch = `function launch() { ${start} }`;
    const loop = "for (let i = 0; i < 2; i++)";
    for (const auditMode of [false, true]) {
        assert.deepEqual(
            host.agentSources(
                `const launch = () => { ${start} }; register(launch); const i = 7;`,
                auditMode,
            ),
            ["void 7;"],
        );
        assert.deepEqual(
            host.agentSources(
                `const i = 7; ${launch} for (let i = 0; i < 1; i++) launch();`,
                auditMode,
            ),
            ["void 7;"],
        );
        assert.deepEqual(
            host.agentSources(
                `const i = 7; ${launch} ${loop} {
                    const local = () => { ${start} };
                    launch(); local();
                }`,
                auditMode,
            ),
            ["void 7;", "void 0;", "void 7;", "void 1;"],
        );
        assert.deepEqual(
            host.agentSources(
                `${loop} {
                    const source = \`void \${i + 2};\`;
                    const launch = () => $262.agent.start(source);
                    { const source = "data"; launch(); }
                }`,
                auditMode,
            ),
            ["void 2;", "void 3;"],
        );
    }
    for (const source of [
        `const i = 7; function launch(i) { ${start} } ${loop} launch(input());`,
        `const i = input(); ${launch} ${loop} launch();`,
        `const i = 7; { const i = input(); ${start} }`,
        `let i = 7; for (i of input()) { ${start} }`,
    ]) {
        assert.deepEqual(host.agentSources(source), [], source);
        assert.throws(
            () => host.agentSources(source, true),
            { adapter: true, message: /statically/ },
            source,
        );
    }
});

test("AOT extraction catches implicit throws at heritage and iterator acquisition", async () => {
    const call = "$262.agent.start(ARG);";
    await checkAgentCalls(
        [
            `try { $262 = class extends 0 {}; } catch {} ${call}`,
            `try { for (const x of null) {} } catch { ${call} }`,
            `try { class C extends (globalThis = {}, 0) {} } catch { globalThis.$262 = {}; ${call} }`,
            `try { for (const x of (globalThis = {}, null)) {} } catch { globalThis.$262 = {}; ${call} }`,
        ],
        [
            `try { $262 = class extends null {}; } catch { ${call} }`,
            `try { false && (class extends 0 {}); } catch { ${call} }`,
            `try { if (false) for (const x of null) {} } catch { ${call} }`,
        ],
    );
});

test("AOT extraction forwards short-circuit values and only taken RHS effects", async () => {
    const stored = (value: string) => `
        globalThis = {};
        globalThis.$262 = (globalThis = ${value}, $262);
        globalThis.$262.agent.start(ARG);
    `;
    const call = "$262.agent.start(ARG);";
    const ordinary = "{ agent: { start(v) { return v; } } }";
    await checkAgentCalls(
        [
            stored("globalThis ?? {}"),
            stored("globalThis || {}"),
            stored("true && globalThis"),
            stored("null ?? globalThis"),
            stored("condition && globalThis"),
            `$262 = $262 || ${ordinary}; ${call}`,
            `globalThis = {}; condition && (globalThis.$262 = $262); globalThis.$262.agent.start(ARG);`,
            `try { $262 = condition && unknown(); } catch { ${call} }`,
        ],
        [
            stored(`globalThis && { $262: ${ordinary} }`),
            `$262 = $262 && ${ordinary}; ${call}`,
            `false || ($262 = ${ordinary}); ${call}`,
            `try { globalThis ?? unknown(); $262 = ${ordinary}; } catch {} ${call}`,
        ],
    );
});

test("AOT extraction distinguishes initialized bindings from reads that may throw", async () => {
    const call = "$262.agent.start(ARG);";
    const declaration =
        "const ordinary = { agent: { start(v) { return v; } } };";
    const use = `try { globalThis = {}; $262 = ordinary; } catch {}
        globalThis.$262 = {}; ${call}`;
    await checkAgentCalls(
        [
            `${use} ${declaration}`,
            `${declaration} { ${use} ${declaration} }`,
            `try { globalThis = {}; $262 = missing; } catch {} globalThis.$262 = {}; ${call}`,
            `${declaration} try { globalThis = {}; $262 = ordinary.value; } catch {} globalThis.$262 = {}; ${call}`,
        ],
        [`${declaration} ${use}`, `{ ${declaration} ${use} }`],
    );
});

test("AOT extraction distinguishes direct and qualified writes after branches join", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    for (const branch of [
        "try { mayThrow(); } catch { globalThis = {}; }",
        "if (condition) globalThis = {};",
        "globalThis = condition ? {} : this;",
    ]) {
        const direct = `
            ${branch}
            globalThis.$262 = { agent: { start(value) {} } };
            globalThis.$262.agent.start(String("data"));
            globalThis["$262"].agent.start("let = ;");
            $262.agent.start("direct");
        `;
        const qualified = `
            ${branch}
            globalThis.$262 = $262;
            $262 = { agent: { start(value) {} } };
            $262.agent.start(String("data"));
            globalThis.$262.agent.start("qualified");
        `;
        for (const auditMode of [false, true]) {
            assert.deepEqual(host.agentSources(direct, auditMode), ["direct"]);
            assert.deepEqual(host.agentSources(qualified, auditMode), [
                "qualified",
            ]);
        }
        const dynamic = `${direct} $262.agent.start(String("dynamic"));`;
        assert.throws(() => host.agentSources(dynamic, true), {
            adapter: true,
            message: /statically/,
        });
    }
});

test("AOT extraction resolves the assignment receiver before evaluating the RHS", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        var globalThis = {};
        globalThis.$262 = globalThis = this;
        $262.agent.start("direct");
        globalThis.$262.agent.start("restored");
        globalThis["$262"] = globalThis = {
            started: $262.agent.start("during"),
            agent: { start(value) {} }
        };
        $262.agent.start("let = ;");
        $262.agent.start(String("data"));
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "direct",
            "restored",
            "during",
        ]);
});

test("an outer write stays on its original replacement receiver", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        globalThis = {};
        globalThis.$262 = (
            globalThis = { $262: { agent: { start(v) { return v; } } } },
            $262
        );
        globalThis.$262.agent.start(String("data"));
        globalThis.$262.agent.start("let = ;");
        $262.agent.start("direct");
        globalThis.$262 = (globalThis = globalThis, $262);
        $262 = {};
        globalThis.$262.agent.start("qualified");
    `;
    for (const auditMode of [false, true])
        assert.deepEqual(host.agentSources(source, auditMode), [
            "direct",
            "qualified",
        ]);
});

test("pattern defaults and computed keys preserve the evaluated assignment result", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    for (const pattern of [
        "{ x = (globalThis = $262) }",
        "{ [(globalThis = $262, 'x')]: x }",
        "{ x = ([y = (globalThis = $262)] = []) }",
    ]) {
        const source = `
            let x, y;
            $262.agent.start("before");
            $262 = (${pattern} = { agent: { start(v) { return v; } } });
            $262.agent.start(String("data"));
            $262.agent.start("let = ;");
        `;
        for (const auditMode of [false, true])
            assert.deepEqual(host.agentSources(source, auditMode), ["before"]);
    }
});

test("chained assignments return the host read before replacing globalThis", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const worker = "$262.agent.leaving();";
    for (const assignment of [
        "globalThis.$262 = globalThis = $262;",
        'globalThis["$262"] = globalThis = globalThis.$262;',
        "var $262 = globalThis = globalThis.$262;",
        "let x, y; globalThis.$262 = ({ x = ([y = (globalThis = {})] = []) } = $262);",
    ]) {
        const source = `${assignment} $262.agent.start("${worker}");`;
        for (const auditMode of [false, true])
            assert.deepEqual(host.agentSources(source, auditMode), [worker]);
        const dynamic = `${assignment} $262.agent.start(String("dynamic"));`;
        assert.throws(() => host.agentSources(dynamic, true), {
            adapter: true,
            message: /statically/,
        });
    }
});

test("AOT extraction respects local and hoisted bindings and preserves unchanged globals", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const source = `
        function local() {
            $262.agent.start("local");
            var $262, globalThis;
            globalThis.$262.agent.start("local");
        }
        function later() { globalThis = {}; }
        const ordinary = { agent: { start(value) {} } };
        { let $262 = ordinary; $262.agent.start("lexical"); }
        with ({ $262: ordinary }) { $262.agent.start("with"); }
        if (false) { var $262 = {}; }
        while (false) { var globalThis = {}; }
        globalThis.$262.agent.start("preserved");
        var globalThis = this, $262 = globalThis.$262;
        globalThis.$262.agent.start("qualified");
        if (true) globalThis = { $262: ordinary };
        globalThis.$262.agent.start("let = ;");
        $262.agent.start("direct");
    `;
    assert.deepEqual(host.agentSources(source, true), [
        "preserved",
        "qualified",
        "direct",
    ]);
    assert.deepEqual(
        host.agentSources(
            'globalThis.$262.agent.start("ordinary"); function globalThis() {} $262.agent.start("direct");',
            true,
        ),
        ["direct"],
    );
});

test("AOT extraction distinguishes module bindings from script globals and unshadowed host calls", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const entry = { fileName: "case.js", moduleHost: host.moduleHost };
    const source = `
        var globalThis;
        globalThis["$262"]["agent"]["start"]("global");
        $262["agent"]["start"]("direct");
    `;
    assert.deepEqual(host.agentSources(source), []);
    assert.deepEqual(host.agentSources(source, true), ["global", "direct"]);
    assert.deepEqual(host.agentSources(source, true, entry), ["direct"]);
    const receiver = `
        $262 = (this && $262) || { agent: { start(v) { return v; } } };
        $262.agent.start(String("data"));
    `;
    // The runner supplies an entry object. Keep an earlier start visible
    // so a failure to load or bind the module cannot satisfy this check.
    const moduleSource = '$262.agent.start("before");' + receiver;
    assert.deepEqual(host.agentSources(moduleSource, true, entry), ["before"]);
    assert.throws(() => host.agentSources(receiver, true), { adapter: true });
    assert.deepEqual(
        host.agentSources(
            'export const worker = "static"; globalThis["$262"].agent.start(worker);',
            true,
            entry,
        ),
        ["static"],
    );
    assert.throws(
        () =>
            host.agentSources(
                'globalThis["$262"]["agent"]["start"](String("dynamic"));',
                true,
                entry,
            ),
        /statically/,
    );
});

test("isolated compiler rejects a changed input manifest before compiling", () => {
    const dir = mkdtempSync(resolve("work-test262-manifest-"));
    try {
        // Start the retained executable and modules, not the live checkout.
        const frozen = join(dir, "toolchain");
        const nodeName = process.platform === "win32" ? "node.exe" : "node";
        const outputs = JSON.parse(
            readFileSync(resolve("dist/test262-build.json"), "utf8"),
        ).outputs;
        const hashes = {
            ...outputs,
            ...audit.treeHashes(resolve("."), "node_modules/yaml"),
            "package.json": audit.sha256(readFileSync(resolve("package.json"))),
            [nodeName]: audit.sha256(readFileSync(process.execPath)),
        };
        for (const name of [
            "test262-audit-compile.mjs",
            "test262-audit-helpers.mjs",
            "test262-audit-outcomes.mjs",
            "test262-audit-reports.mjs",
            "test262-audit-plan.mjs",
            "test262-audit-config.mjs",
            "test262-host.mjs",
        ])
            hashes["scripts/" + name] = audit.sha256(
                readFileSync(resolve("scripts", name)),
            );
        audit.freezeToolchain(resolve("."), frozen, hashes, {
            [nodeName]: process.execPath,
        });
        writeFileSync(join(dir, "files.json"), "{}");
        writeFileSync(
            join(dir, "request.json"),
            JSON.stringify({
                filesPath: join(dir, "files.json"),
                filesHash: audit.sha256("different"),
            }),
        );
        const run = audit.boundedProcess(
            join(frozen, nodeName),
            [
                join(frozen, "scripts/test262-audit-compile.mjs"),
                join(dir, "request.json"),
            ],
            { timeout: 10000 },
        );
        assert.equal(run.status, audit.inputFailureStatus);
        assert.match(run.stderr, /Changed audit input manifest/);
        const outcome = audit.compileOutcome(undefined, run);
        assert.equal(outcome.outcome, null);
        assert.equal(outcome.infrastructure, run.stderr);
        assert.equal(
            audit.compileOutcome(undefined, { ...run, status: 1 }).outcome,
            "crash",
        );
    } finally {
        rmSync(dir, {
            recursive: true,
            force: true,
            maxRetries: 10,
            retryDelay: 100,
        });
    }
});

test("isolated adapter installs the agent before Atomics helpers extend it", () => {
    runAdapterFixtures([
        {
            text: 'assert($262.agent.timeouts.small === 200); $262.agent.start("$262.agent.leaving();");',
            includes: ["atomicsHelper.js"],
            outcome: "pass",
        },
        {
            text: 'assert($262.agent.timeouts.small === 200); $262.agent .start("$262.agent.leaving();");',
            includes: ["atomicsHelper.js"],
            outcome: "pass",
        },
    ]);
});

test("AOT extraction uses the selected strictness for Annex B block functions", async () => {
    const host = await import(
        pathToFileURL(resolve("scripts/test262-host.mjs")).href
    );
    const body = `function launch() { $262.agent.start("void 0;"); }
        { function launch() {} } launch();`;
    const onlyStrict = `/*---\nflags: [onlyStrict]\n---*/\n${body}`;
    const directive = `"other"; "use strict"; ${body}`;
    const entry = { fileName: "case.js", moduleHost: host.moduleHost };
    const filtered = (source: string, flags: string[]) =>
        host.agentSources(
            host.filteredScriptPrefix(source, flags) + source,
            false,
            flags.includes("module") ? entry : undefined,
        );
    assert.deepEqual(filtered(body, []), []);
    assert.deepEqual(filtered(onlyStrict, ["onlyStrict"]), ["void 0;"]);
    assert.deepEqual(filtered(body, ["module"]), ["void 0;"]);
    assert.equal(host.filteredScriptPrefix(directive, []), '"use strict";\n');
    assert.deepEqual(filtered(directive, []), ["void 0;"]);
    assert.deepEqual(filtered(`void 0; "use strict"; ${body}`, []), []);
    for (const variant of audit.variants(metadata())) {
        const source = audit.prepareSource(Buffer.from(body), variant, "");
        assert.deepEqual(
            host.agentSources(source.toString(), true),
            variant === "strict" ? ["void 0;"] : [],
        );
    }
    runAdapterFixtures([
        {
            text: onlyStrict,
            flags: ["onlyStrict"],
            variant: "strict",
            outcome: "pass",
        },
        { text: body, variant: "strict", outcome: "pass" },
        { text: body, variant: "sloppy", outcome: "pass" },
        {
            text: directive,
            variant: "sloppy",
            ownStrict: true,
            outcome: "pass",
        },
        { text: body, variant: "module", outcome: "pass" },
    ]);
});

test("the script adapter preserves a bare $262 and leaves replacement receiver data alone", () => {
    runAdapterFixtures([
        {
            text: 'var $262; $262.agent.start("$262.agent.leaving();");',
            outcome: "pass",
        },
        {
            text: `
                var globalThis = {
                    $262: { agent: { start(value) { assert(value === "let = ;"); } } }
                };
                globalThis["$262"]["agent"]["start"]("let = ;");
            `,
            outcome: "pass",
        },
    ]);
});

test("the audit prelude starts workers after optional writes, receiver changes and hoisting", () => {
    const start = '$262.agent.start("$262.agent.leaving();");';
    runAdapterFixtures([
        {
            text: `try {} catch (e) { $262 = {}; } ${start}`,
            outcome: "pass",
        },
        {
            text: `globalThis.$262 = globalThis = $262; ${start}`,
            outcome: "pass",
        },
        {
            text: `
                try {} catch { globalThis = {}; }
                globalThis.$262 = { agent: { start(value) { return value; } } };
                assert(globalThis.$262.agent.start(String("data")) === "data");
                assert(globalThis.$262.agent.start("let = ;") === "let = ;");
            `,
            outcome: "pass",
        },
        {
            text: `
                var globalThis = {};
                var receiver = globalThis;
                globalThis.$262 = globalThis = this;
                assert(receiver.$262 === this);
                ${start}
            `,
            outcome: "pass",
        },
        {
            text: `
                function globalThis() {}
                assert(typeof globalThis === "function");
                assert(globalThis.$262 === undefined && globalThis.print === undefined);
                assert(this.$262 === $262 && $262.global === this);
                ${start}
                print("started");
            `,
            variant: "strict",
            outcome: "pass",
            runtime: { status: 0, lines: ["fixture:ready", "started"] },
        },
    ]);
});

test("Atomics helpers can extend the main agent without an extracted worker", () => {
    runAdapterFixtures([
        {
            text: "assert($262.agent.timeouts.small === 200); assert(typeof $262.agent.monotonicNow() === 'number');",
            includes: ["atomicsHelper.js"],
            outcome: "pass",
        },
    ]);
});

test("unavailable agent methods cannot satisfy a runtime negative", () => {
    runAdapterFixtures([
        {
            text: "var agent = $262.agent; process.stdout.write('x'); agent.start('');",
            negative: { phase: "runtime", type: "EvalError" },
            outcome: "skip",
            limitation: "agent.start",
        },
    ]);
});

test("ordinary agent methods can receive strings that are invalid programs", () => {
    runAdapterFixtures([
        {
            text: 'var local = {agent: {start: function(value){assert(value === "let = ;")}}}; local.agent .start("let = ;");',
            outcome: "pass",
        },
    ]);
});

test("module-local globalThis leaves computed agent arguments as ordinary data", () => {
    runAdapterFixtures([
        {
            text: `
                var globalThis = {
                    $262: { agent: { start(value) { assert(value === "data"); } } }
                };
                globalThis["$262"]["agent"]["start"](String("data"));
            `,
            variant: "module",
            flags: ["module"],
            outcome: "pass",
        },
    ]);
});

test("a module with imports can start a worker through the computed global host", () => {
    runAdapterFixtures([
        {
            text: `
                import { value } from "./value_FIXTURE.js";
                assert(typeof value === "object");
                globalThis["$262"]["agent"]["start"]("$262.agent.leaving();");
            `,
            variant: "module",
            flags: ["module"],
            outcome: "pass",
        },
    ]);
});

test("realm exhaustion cannot satisfy a RangeError negative", () => {
    runAdapterFixtures([
        {
            text: "for (var i = 0; i < 2; i++) $262.createRealm();",
            negative: { phase: "runtime", type: "RangeError" },
            outcome: "skip",
            limitation: "createRealm",
        },
    ]);
});

test("an unavailable realm cannot satisfy an Error negative", () => {
    runAdapterFixtures([
        {
            text: "$262.createRealm ();",
            negative: { phase: "runtime", type: "Error" },
            outcome: "skip",
            limitation: "createRealm",
        },
    ]);
});

test("unavailable and exhausted realms report a limitation after partial stdout even for an EvalError negative", () => {
    const expected = (partial: string) => ({
        negative: { phase: "runtime", type: "EvalError" },
        outcome: "skip",
        limitation: "createRealm",
        runtime: {
            status: 1,
            lines: [
                "fixture:ready",
                partial,
                "fixture:adapter:createRealm",
                "fixture:throw:EvalError",
            ],
        },
    });
    runAdapterFixtures([
        {
            text: 'process.stdout.write("x"); $262.createRealm ();',
            ...expected("x"),
        },
        {
            text: `
                for (var i = 0; i < 2; i++) {
                    process.stdout.write("x");
                    $262.createRealm();
                }
            `,
            ...expected("xx"),
        },
    ]);
});

test("a real RangeError after successful realm creation still satisfies a negative", () => {
    runAdapterFixtures([
        {
            text: 'assert($262.createRealm().global !== globalThis); process.stdout.write("x"); throw new RangeError("expected");',
            negative: { phase: "runtime", type: "RangeError" },
            outcome: "pass",
        },
    ]);
});

test("partial output from includes and async tests keeps setup and completion markers separate", () => {
    runAdapterFixtures([
        {
            text: 'process.stdout.write("x"); $DONE();',
            includes: ["partial.js"],
            flags: ["async"],
            outcome: "pass",
        },
        {
            text: 'process.stdout.write("x"); $DONE("error"); $DONE();',
            flags: ["async"],
            outcome: "fail",
            runtime: {
                status: 0,
                lines: [
                    "fixture:ready",
                    "x",
                    "fixture:async-failure:Test262:AsyncTestFailure:error",
                    "fixture:done",
                ],
            },
        },
    ]);
});

test("isolated adapter separates preparation failures from parse diagnostics in each mode", () => {
    const text = "let = ;";
    runAdapterFixtures([
        { text, outcome: "fail", stage: "preparation" },
        ...["sloppy", "strict", "raw", "module"].map((variant) => ({
            text,
            variant,
            negative: { phase: "parse", type: "SyntaxError" },
            outcome: "pass",
        })),
    ]);
});

function runAdapterFixtures(
    fixtures: {
        text: string;
        variant?: string;
        ownStrict?: boolean;
        flags?: string[];
        includes?: string[];
        negative?: { phase: string; type: string };
        limitation?: string;
        runtime?: { status: number; lines: string[] };
        stage?: string;
        outcome: string;
    }[],
) {
    const dir = mkdtempSync(resolve("work-test262-worker-"));
    try {
        mkdirSync(join(dir, "test/language"), { recursive: true });
        mkdirSync(join(dir, "harness"));
        const files: Record<string, string> = {};
        const put = (path: string, text: string) => {
            writeFileSync(join(dir, path), text);
            files[path] = audit.sha256(text);
        };
        put(
            "harness/assert.js",
            "function assert(value){if(!value)throw new Error('assertion failed')}\n",
        );
        put("harness/sta.js", "// synthetic harness\n");
        put("harness/partial.js", 'process.stdout.write("before");\n');
        put(
            "harness/atomicsHelper.js",
            "$262.agent.timeouts = {small: 200};\n",
        );
        put(
            "harness/doneprintHandle.js",
            "function $DONE(error){print(error?'Test262:AsyncTestFailure:'+error:'Test262:AsyncTestComplete')}\n",
        );
        put("test/language/value_FIXTURE.js", "export const value = {};\n");
        for (const [i, f] of fixtures.entries()) {
            put("test/language/case.js", f.text);
            writeFileSync(join(dir, "files.json"), JSON.stringify(files));
            const image = join(
                dir,
                process.platform === "win32" ? "case.exe" : "case",
            );
            const result = join(dir, "compiled.json");
            const request = join(dir, "request.json");
            const attempt = audit.sha256("attempt " + i);
            const row = {
                path: "language/case.js",
                variant: f.variant ?? "sloppy",
                sourceHash: audit.sha256(f.text),
                ...(f.negative?.phase === "parse" &&
                f.variant !== "raw" &&
                f.variant !== "module"
                    ? {
                          parseSourceHash: audit.sha256(
                              audit.prepareSource(
                                  Buffer.from(f.text),
                                  f.variant ?? "sloppy",
                                  "",
                              ),
                          ),
                      }
                    : {}),
                metadata: {
                    flags: f.flags ?? [],
                    includes: f.includes ?? [],
                    negative: f.negative,
                },
            };
            writeFileSync(
                request,
                JSON.stringify({
                    row,
                    attempt,
                    snapshot: dir,
                    filesPath: join(dir, "files.json"),
                    filesHash: audit.sha256(
                        readFileSync(join(dir, "files.json")),
                    ),
                    options: {
                        target:
                            process.platform === "win32"
                                ? "win32-x64"
                                : "linux-x64",
                        unhandledRejections: "ignore",
                    },
                    token: "fixture",
                    image,
                    result,
                }),
            );
            const compilation = audit.boundedProcess(
                process.execPath,
                [resolve("scripts/test262-audit-compile.mjs"), request],
                { timeout: 120000 },
            );
            assert.equal(compilation.status, 0, JSON.stringify(compilation));
            const compiled = JSON.parse(readFileSync(result, "utf8"));
            assert.equal(compiled.stage, f.stage);
            assert.ok(
                validAdapterResult(row, compiled, files, "fixture", attempt),
                JSON.stringify(compiled),
            );
            if (
                compiled.ok &&
                row.variant !== "raw" &&
                f.negative?.phase !== "parse"
            ) {
                assert.equal(compiled.ownStrict, f.ownStrict ?? false);
                assert.equal(
                    compiled.requestHash,
                    audit.sha256(readFileSync(request)),
                );
                assert.equal(
                    validAdapterResult(row, compiled, files, "other", attempt),
                    false,
                );
            }
            if (f.variant === "raw") {
                assert.equal(
                    compiled.effectiveSourceHash,
                    audit.sha256(f.text),
                );
                assert.equal(compiled.preludeHash, audit.sha256(""));
            }
            let actual = audit.compileOutcome(f.negative, compiled, row);
            if (f.runtime)
                assert.equal(actual, undefined, JSON.stringify(compiled));
            if (!actual) {
                const run = audit.boundedProcess(image, [], { timeout: 5000 });
                if (f.runtime) {
                    assert.equal(run.status, f.runtime.status, run.stderr);
                    assert.deepEqual(
                        run.stdout.split(/\r?\n/).filter(Boolean),
                        f.runtime.lines,
                    );
                }
                actual = audit.runtimeOutcome(
                    f.negative,
                    (f.flags ?? []).includes("async"),
                    run,
                    "fixture",
                    row.variant,
                );
                assert.equal(
                    actual.outcome,
                    f.outcome,
                    `fixture ${i}: ${JSON.stringify({ compiled, run, actual })}`,
                );
            } else
                assert.equal(
                    actual.outcome,
                    f.outcome,
                    `fixture ${i}: ${JSON.stringify(compiled)}`,
                );
            if (f.limitation) {
                assert.equal(actual.phase, "runtime");
                assert.equal(actual.reasonKind, "adapter");
                assert.equal(
                    actual.reason,
                    "Unavailable host capability: " + f.limitation,
                );
            }
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test("instrumented sloppy input retains its own strict directive and matching evidence", () => {
    runAdapterFixtures([
        {
            text: '"directive"; "use strict";assert((function(){return this})()===undefined);',
            variant: "sloppy",
            ownStrict: true,
            outcome: "pass",
        },
    ]);
});

test("isolated adapter executes scripts, modules, raw bytes, async and typed negatives", () => {
    runAdapterFixtures([
        {
            text: "assert((function(){return this})()===globalThis);",
            variant: "sloppy",
            outcome: "pass",
        },
        {
            text: "assert((function(){return this})()===undefined);",
            variant: "strict",
            outcome: "pass",
        },
        {
            text: "Promise.resolve().then(function(){$DONE()});",
            flags: ["async"],
            outcome: "pass",
        },
        {
            text: "throw new TypeError('expected');",
            negative: { phase: "runtime", type: "TypeError" },
            outcome: "pass",
        },
        {
            text: "#! raw source\n/*---\nflags: [raw]\n---*/\nvar x = 1;\r\n",
            variant: "raw",
            outcome: "pass",
        },
        {
            text: "import {value} from './value_FIXTURE.js';import {value as other} from './value_FIXTURE.js';assert(value===other);assert((function(){return this})()===undefined);",
            variant: "module",
            outcome: "pass",
        },
    ]);
});
