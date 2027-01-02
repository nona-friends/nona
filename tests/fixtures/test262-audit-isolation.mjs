// Exercise production launch sites with tiny synthetic inputs. Source/host
// admission is replaced; the hosted launcher probes its child environment
// without starting an audit. Only witness-results simulates process outcomes.
import assert from "node:assert/strict";
import { mock } from "node:test";
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
    rmSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import * as helpers from "../../scripts/test262-audit-helpers.mjs";
import * as witnesses from "../../scripts/test262-witness-cases.mjs";
import { supportedContract } from "../../scripts/test262-audit-config.mjs";
import * as planTools from "../../scripts/test262-audit-plan.mjs";

const mode = process.argv[2];
const root = mkdtempSync(resolve("work-test262-isolation-"));
const expected = {
    NONA_NO_INLINE: "1",
    NONA_CACHE: "0",
    TZ: "UTC",
    LANG: "C",
    LC_ALL: "C",
};
const keys = [
    ...Object.keys(expected),
    "NONA_GC_STRESS",
    "NONA_FUTURE_SWITCH",
    "NODE_V8_COVERAGE",
    "NODE_OPTIONS",
];
// Inspect the environment actually received by Node, including Windows key
// deduplication, before executing each real compiler/oracle/native subprocess.
const probe = `console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]))))`;
const nativeSource = keys
    .map(
        (key) =>
            `if(process.env[${JSON.stringify(key)}] !== ${JSON.stringify(expected[key]) ?? "undefined"}) throw new Error(${JSON.stringify(key)});`,
    )
    .join("\n");
let launches = [];
try {
    // Set contamination after Node startup so a preload cannot execute in this
    // test parent. Windows process.env itself treats these aliases alike.
    for (const key of Object.keys(process.env))
        if (/^(NONA_|TEST262_|NODE_OPTIONS$|NODE_V8_COVERAGE$)/i.test(key))
            delete process.env[key];
    Object.assign(process.env, {
        nona_no_inline: "1",
        NoNa_Gc_StReSs: "off",
        NONA_GC_STRESS: "off",
        nona_future_switch: "1",
        nona_cache: "1",
        node_v8_coverage: join(root, "coverage"),
        NODE_V8_COVERAGE: join(root, "coverage"),
        tz: "Europe/Moscow",
        lang: "ru_RU",
        lc_all: "ru_RU",
    });
    const files = {
        "test/language/environment.js": `/*---\nflags: [raw]\n---*/\n${nativeSource}`,
        "test/language/unselected.js": "/*---\nflags: [raw]\n---*/\n",
    };
    mock.module("../../scripts/test262-audit-helpers.mjs", {
        namedExports: {
            ...helpers,
            requireCleanAuditSource() {},
            verifyBuild(_root, build) {
                return build;
            },
            gitSources() {
                return {
                    revision: supportedContract.revision,
                    blobs: Object.fromEntries(
                        Object.keys(files).map((p) => [p, "fixture"]),
                    ),
                    materialize(snapshot) {
                        for (const [path, bytes] of Object.entries(files)) {
                            mkdirSync(dirname(join(snapshot, path)), {
                                recursive: true,
                            });
                            writeFileSync(join(snapshot, path), bytes);
                        }
                        return Object.fromEntries(
                            Object.entries(files).map(([p, bytes]) => [
                                p,
                                helpers.sha256(bytes),
                            ]),
                        );
                    },
                };
            },
            boundedProcess(command, args, options) {
                if (mode === "witness-results") {
                    if (args[0] !== "scripts/test262-witness-compile.mjs") {
                        if (command !== process.execPath) {
                            launches.push(command);
                            return { status: 0, stdout: "" };
                        }
                        return helpers.boundedProcess(command, args, options);
                    }
                    const request = JSON.parse(readFileSync(args[1], "utf8"));
                    const id = request.file.split(/[\\/]/).at(-2);
                    const diagnostic = {
                        ok: false,
                        diagnostics: [{ code: "E_SYNTAX", file: request.file }],
                    };
                    const runs = {
                        timeout: {
                            status: null,
                            timedOut: true,
                            error: "timeout",
                            errorCode: "ETIMEDOUT",
                        },
                        crash: { status: null, signal: "SIGTERM" },
                        nonzero: { status: 2 },
                        image: { status: 1 },
                        error: { error: "spawn failed", errorCode: "EIO" },
                    };
                    if (id === "image") writeFileSync(request.image, "unused");
                    if (id !== "missing")
                        writeFileSync(
                            request.result,
                            JSON.stringify(
                                id === "image" ? { ok: true } : diagnostic,
                            ),
                        );
                    return {
                        status: 0,
                        signal: null,
                        timedOut: false,
                        stdout: "",
                        stderr: "",
                        ...runs[id],
                    };
                }
                const result = spawnSync(process.execPath, ["-e", probe], {
                    env: options.env,
                    encoding: "utf8",
                    windowsHide: true,
                });
                assert.equal(result.status, 0, result.stderr);
                assert.deepEqual(JSON.parse(result.stdout), expected);
                launches.push(options.outputDirectory);
                if ((mode === "runner" || mode === "inputs") && args.length) {
                    const request = JSON.parse(readFileSync(args[1], "utf8"));
                    assert.equal(request.options.gcStress, true);
                    if (mode === "inputs")
                        writeFileSync(request.filesPath, "{}");
                }
                return helpers.boundedProcess(command, args, options);
            },
        },
    });
    if (mode === "runner" || mode === "inputs") {
        process.argv = process.argv.slice(0, 2);
        process.env.TEST262_GC_STRESS = "1";
        process.env.TEST262_REPORT = join(root, "report.json");
        const { runAudit } =
            await import("../../scripts/test262-audit-runner.mjs");
        if (mode === "runner") {
            assert.throws(runAudit, /approved frozen selection/);
            process.env.TEST262_PATH_FILTER = ".js";
            assert.throws(runAudit, /exclude at least one runnable/);
            delete process.env.TEST262_PATH_FILTER;
            assert.equal(launches.length, 0);
        }
        process.argv.push("language/environment.js");
        runAudit();
        const report = JSON.parse(
            readFileSync(process.env.TEST262_REPORT, "utf8"),
        );
        assert.equal(report.counts.skip, 1);
        if (mode === "inputs") {
            assert.equal(process.exitCode, 1);
            process.exitCode = 0;
            assert.equal(launches.length, 1);
            assert.equal(report.complete, false);
            assert.equal(report.counts.crash, 0);
            assert.equal(report.infrastructure.length, 1);
            assert.match(
                report.infrastructure[0].reason,
                /Changed audit input manifest/,
            );
            const failed = report.attempts[0].result;
            assert.equal(failed.outcome, null);
            assert.equal(failed.phase, "compile");
            assert.equal(
                failed.compilerProcess.status,
                helpers.inputFailureStatus,
            );
        } else {
            assert.equal(
                report.counts.pass,
                1,
                JSON.stringify({
                    results: report.results,
                    infrastructure: report.infrastructure,
                }),
            );
            assert.equal(report.complete, true);
            assert.equal(launches.length, 2);
            const raw = report.results.find((row) => row.outcome === "pass");
            assert.equal(raw.compiled.effectiveSourceHash, raw.sourceHash);
            assert.equal(raw.compiled.preludeHash, helpers.sha256(""));
            assert.equal(raw.runtime.stdout, "");
            // Resume verifies the original request/result and empty output
            // files without executing this raw case a second time.
            runAudit();
            assert.equal(launches.length, 2);
        }
        const manifest = JSON.parse(
            readFileSync(
                process.env.TEST262_REPORT + ".inputs/manifest.json",
                "utf8",
            ),
        );
        for (const key of keys)
            assert.equal(
                manifest.provenance.settings.environment[key],
                key === "NONA_FUTURE_SWITCH"
                    ? undefined
                    : (expected[key] ?? null),
                key,
            );
    } else if (mode === "witness-results") {
        const syntax = witnesses.witnessCases.find(
            (row) => row.id === "escaped-keyword",
        );
        mock.module("../../scripts/test262-witness-cases.mjs", {
            namedExports: {
                ...witnesses,
                witnessCases: [
                    ...[
                        "timeout",
                        "crash",
                        "nonzero",
                        "error",
                        "missing",
                        "image",
                        "valid",
                    ].map((id) => ({ ...syntax, id })),
                    witnesses.witnessCases.find(
                        (row) => row.id === "module-strict",
                    ),
                ],
            },
        });
        const { runWitnesses } =
            await import("../../scripts/test262-audit-witnesses.mjs");
        const report = runWitnesses(root, resolve("."), {});
        assert.deepEqual(launches, []);
        for (const row of report.cases) {
            const valid = row.id === "valid" || row.id === "module-strict";
            assert.equal(row.equivalent, valid, row.id);
            assert.equal(row.native.phase, valid ? "parse" : "compile");
            assert.equal(row.native.process, undefined);
            if (!valid) {
                assert.equal(row.native.observation, null);
                assert.equal(row.native.compiled, null);
            }
            const request = JSON.parse(
                readFileSync(join(root, row.id, "request.json")),
            );
            assert.equal(request.source, row.source);
            assert.equal(readFileSync(request.file, "utf8"), row.source);
            assert.equal(row.oracle.sourceHash, helpers.sha256(row.source));
            assert.equal(row.native.sourceHash, helpers.sha256(request.source));
            assert.equal(
                row.native.preludeHash,
                helpers.sha256(request.prelude),
            );
        }
    } else if (mode === "witnesses") {
        process.env.node_options = "--require=untrusted.cjs";
        mock.module("../../scripts/test262-witness-cases.mjs", {
            namedExports: {
                ...witnesses,
                witnessCases: [
                    {
                        id: "environment",
                        mode: "script",
                        source: nativeSource,
                        expectedPhase: "runtime",
                        expectedCompletion: { kind: "normal" },
                    },
                ],
            },
        });
        const { runWitnesses } =
            await import("../../scripts/test262-audit-witnesses.mjs");
        const report = runWitnesses(root, resolve("."), {});
        assert.equal(report.cases[0].equivalent, true, JSON.stringify(report));
        const { native, oracle } = report.cases[0];
        const effective = helpers.sha256(
            readFileSync(join(root, "environment/node.mjs")),
        );
        assert.equal(oracle.sourceHash, effective);
        assert.equal(native.sourceHash, effective);
        assert.equal(native.preludeHash, helpers.sha256(""));
        assert.equal(launches.length, 4);
        for (const key of keys)
            assert.equal(
                report.environment[key],
                key === "NONA_FUTURE_SWITCH"
                    ? undefined
                    : (expected[key] ?? null),
                key,
            );
    } else if (mode === "hosted") {
        delete expected.NONA_NO_INLINE;
        Object.assign(process.env, {
            node_options: "--require=untrusted.cjs",
            test262_gc_stress: "1",
            test262_path_filter: "unrecorded-selection",
            NONA_RUNNER_ENVIRONMENT: "fixture-runner",
            GITHUB_RUN_ID: "123",
            GITHUB_RUN_ATTEMPT: "1",
        });
        // Hosted admission is tested separately; exercise the shard launch
        // locally without pretending to be a hosted runner or starting an audit.
        mock.module("../../scripts/test262-audit-plan.mjs", {
            namedExports: { ...planTools, verifyHosted() {} },
        });
        const revision = spawnSync("git", ["rev-parse", "HEAD"], {
            encoding: "utf8",
        }).stdout.trim();
        const plan = {
            schema: 1,
            compiler: revision,
            tooling: revision,
            test262: supportedContract.revision,
            config: supportedContract,
            filters: planTools.emptyFilters,
            execution: planTools.executionSettings,
            shards: planTools.shardCount,
            cases: [{ id: "fixture" }],
        };
        const bytes = JSON.stringify(plan);
        const path = join(root, "selection.json");
        writeFileSync(path, bytes);
        process.env.AUDIT_SELECTION_SHA256 = planTools.digest(bytes);
        mock.module("node:child_process", {
            namedExports: {
                spawnSync(command, args, options) {
                    if (command !== process.execPath)
                        return spawnSync(command, args, options);
                    assert.deepEqual(args, ["scripts/test262-smoke.mjs"]);
                    launches.push("shard");
                    const child = spawnSync(command, ["-e", probe], {
                        env: options.env,
                        encoding: "utf8",
                        windowsHide: true,
                    });
                    assert.equal(child.status, 0, child.stderr);
                    assert.deepEqual(JSON.parse(child.stdout), expected);
                    assert.equal(
                        options.env.NONA_RUNNER_ENVIRONMENT,
                        "fixture-runner",
                    );
                    assert.deepEqual(
                        Object.keys(options.env)
                            .filter((k) => /^TEST262_/i.test(k))
                            .sort(),
                        [
                            "TEST262_COMPILER_ROOT",
                            "TEST262_JOBS",
                            "TEST262_MODE",
                            "TEST262_REPORT",
                            "TEST262_ROOT",
                            "TEST262_SELECTION",
                            "TEST262_SELECTION_SHA256",
                            "TEST262_SHARD",
                        ],
                    );
                    assert.equal(options.env.TEST262_SHARD, "0");
                    assert.equal(
                        options.env.TEST262_SELECTION_SHA256,
                        planTools.digest(bytes),
                    );
                    return child;
                },
            },
        });
        process.argv = [
            process.execPath,
            resolve("scripts/test262-audit-hosted.mjs"),
            "shard",
            root,
            path,
            resolve("."),
            root,
            "0",
        ];
        await import("../../scripts/test262-audit-hosted.mjs");
        assert.deepEqual(launches, ["shard"]);
    } else throw Error("Unknown isolation fixture");
} finally {
    rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
    });
}
