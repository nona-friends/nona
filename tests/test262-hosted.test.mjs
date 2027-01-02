import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
    rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { supportedContract } from "../scripts/test262-audit-config.mjs";
import {
    exactSHA,
    emptyFilters,
    executionSettings,
    shardCount,
    digest,
    partitionCases,
    verifyHosted,
    hostedExecution,
    verifyShardProvenance,
} from "../scripts/test262-audit-plan.mjs";
import {
    checkedPlan,
    reconcileHosted,
    seal,
    verifyShardArtifacts,
} from "../scripts/test262-audit-hosted.mjs";
import { identity } from "../scripts/test262-audit-helpers.mjs";
import { auditSelection } from "../scripts/test262-audit-runner.mjs";
import {
    atomicJSON,
    attemptStart,
    attemptFinish,
    loadAudit,
    validateManifest,
    makeReport,
    summarize,
} from "../scripts/test262-audit-reports.mjs";
import {
    witnessCases,
    witnessSource,
} from "../scripts/test262-witness-cases.mjs";
import { observation } from "../scripts/test262-audit-witnesses.mjs";
import { artifactInventory } from "../scripts/test262-audit-retrieve.mjs";
import {
    observedResult,
    writeAttemptFiles,
} from "./fixtures/test262-audit-evidence.mjs";

const compiler = "a".repeat(40),
    tooling = "b".repeat(40);

test("witnesses disregard diagnostics and images left by a terminated compiler", () => {
    const child = spawnSync(
        process.execPath,
        [
            "--experimental-test-module-mocks",
            "tests/fixtures/test262-audit-isolation.mjs",
            "witness-results",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 10000 },
    );
    assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("production witnesses isolate Node parsing, oracle, compiler and native execution", () => {
    const child = spawnSync(
        process.execPath,
        [
            "--experimental-test-module-mocks",
            "tests/fixtures/test262-audit-isolation.mjs",
            "witnesses",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 120000 },
    );
    assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("hosted shard launch removes Windows aliases of inherited settings and filters", () => {
    const child = spawnSync(
        process.execPath,
        [
            "--experimental-test-module-mocks",
            "tests/fixtures/test262-audit-isolation.mjs",
            "hosted",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 30000 },
    );
    assert.equal(child.status, 0, child.stdout + child.stderr);
});
const execution = hostedExecution({
    GITHUB_RUN_ID: "123",
    GITHUB_RUN_ATTEMPT: "2",
});
function fixture(runnable = 2) {
    const cases = Array.from({ length: 64 }, (_, i) => ({
        id: `${i < 32 ? "language" : "intl402"}/case-${i}.js#sloppy`,
        path: `${i < 32 ? "language" : "intl402"}/case-${i}.js`,
        variant: "sloppy",
        sourceMode: "script",
        sourceHash: digest(String(i)),
        category: i < 32 ? "language" : "intl402",
        reasons:
            i < runnable
                ? []
                : [
                      {
                          kind: "host",
                          value: "CanBlockIsFalse",
                          reason: "Main agent can block",
                      },
                  ],
        metadata: {
            features: [],
            flags: i < runnable ? [] : ["CanBlockIsFalse"],
            includes: [],
        },
    }));
    return {
        schema: 1,
        compiler,
        tooling,
        test262: supportedContract.revision,
        config: supportedContract,
        filters: emptyFilters,
        execution: executionSettings,
        shards: shardCount,
        cases,
    };
}
function temporary(t) {
    const root = mkdtempSync(resolve("work-test262-hosted-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}
function store(
    root,
    plan,
    {
        cancelled = false,
        incompatible = false,
        missing = false,
        staleExecution = false,
        omitLast = false,
        changeProvenance = () => {},
    } = {},
) {
    const files = Object.fromEntries(
        plan.cases.map((row) => ["test/" + row.path, row.sourceHash]),
    );
    files["harness/assert.js"] = digest("assert");
    files["harness/sta.js"] = digest("sta");
    const blobs = Object.fromEntries(
        Object.keys(files).map((path) => [path, "1".repeat(40)]),
    );
    for (const platform of ["linux", "win32"])
        for (let index = 0; index < plan.shards; index++) {
            if (missing && platform === "win32" && index === 31) continue;
            const cases = partitionCases(plan.cases, plan, index);
            if (omitLast && index === plan.shards - 1) cases.pop();
            const provenance = {
                compiler: {
                    revision: compiler,
                    inputs: { x: digest("source") },
                    outputs: { y: digest(platform) },
                },
                toolingRevision: tooling,
                test262: { revision: plan.test262, files, blobs },
                tools: { runner: digest("runner") },
                config: plan.config,
                filters: plan.filters,
                settings: {
                    target: platform + "-x64",
                    unhandledRejections: "ignore",
                    ...executionSettings,
                },
                platform,
                arch: "x64",
                node: {
                    version: executionSettings.node,
                    executableHash: digest(platform),
                },
                selection: {
                    hash: digest(JSON.stringify(plan, null, 2) + "\n"),
                    shards: plan.shards,
                },
                selectionHash: identity(cases),
            };
            if (incompatible && index === 2)
                provenance.compiler.revision = "c".repeat(40);
            changeProvenance(provenance);
            const header = {
                schema: 2,
                mode: "supported-contract",
                identity: identity(provenance),
                execution:
                    staleExecution && index === 2 ? "github:123:1" : execution,
                cases: cases.length,
            };
            const manifest = { header, provenance, cases },
                events = [];
            for (const row of cases) {
                const start = attemptStart(header, row.id, 1);
                events.push(
                    start,
                    attemptFinish(start, observedResult(manifest, row)),
                );
            }
            if (cancelled && index === 0)
                events.push(attemptStart(header, cases[0].id, 2));
            const path = join(
                root,
                platform,
                `shard-${index}`,
                `t262-${index}.json`,
            );
            mkdirSync(path + ".inputs", { recursive: true });
            const sums = writeAttemptFiles(path + ".inputs", manifest, events);
            atomicJSON(path + ".inputs/manifest.json", manifest);
            atomicJSON(
                path,
                makeReport(manifest, events, {
                    target: provenance.settings.target,
                }),
            );
            writeFileSync(
                path + ".progress",
                [
                    JSON.stringify(header),
                    ...events.map((e) => JSON.stringify(e)),
                    "",
                ].join("\n"),
            );
            writeFileSync(
                join(root, platform, `shard-${index}`, "SHA256SUMS"),
                ["", ".progress", ".inputs/manifest.json"]
                    .map(
                        (suffix) =>
                            digest(readFileSync(path + suffix)) +
                            "  " +
                            `t262-${index}.json` +
                            suffix,
                    )
                    .concat(
                        sums.map(
                            ([file, hash]) =>
                                hash +
                                "  t262-" +
                                index +
                                ".json.inputs/" +
                                file,
                        ),
                    )
                    .join("\n") + "\n",
            );
        }
}
test("hosted gates require full pins, frozen checksum and identical partitions", () => {
    assert.equal(
        hostedExecution({ GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2" }),
        execution,
    );
    assert.notEqual(
        hostedExecution({ GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "3" }),
        execution,
    );
    assert.notEqual(
        hostedExecution({ GITHUB_RUN_ID: "124", GITHUB_RUN_ATTEMPT: "2" }),
        execution,
    );
    for (const env of [
        {},
        { GITHUB_RUN_ID: "123" },
        { GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "0" },
    ])
        assert.throws(() => hostedExecution(env));
    for (const value of [
        "main",
        "v0.40.0",
        "abc",
        compiler.toUpperCase(),
        [compiler],
    ])
        assert.throws(() => exactSHA(value));
    assert.equal(exactSHA(compiler), compiler);
    const plan = fixture(),
        bytes = Buffer.from(JSON.stringify(plan));
    assert.deepEqual(checkedPlan(bytes, digest(bytes)), plan);
    for (const change of [
        { test262: "main" },
        { filters: { ...emptyFilters, group: "language" } },
        { shards: 1000 },
        { config: {} },
        { execution: { ...executionSettings, runtimeTimeout: 1 } },
    ]) {
        const bad = Buffer.from(JSON.stringify({ ...plan, ...change }));
        assert.throws(() => checkedPlan(bad, digest(bad)));
    }
    assert.throws(() => checkedPlan(bytes, "0".repeat(64)));
    const parts = Array.from({ length: plan.shards }, (_, i) =>
        partitionCases(plan.cases, plan, i),
    );
    assert.deepEqual(
        parts
            .flat()
            .map((row) => row.id)
            .sort(),
        plan.cases.map((row) => row.id).sort(),
    );
    assert.throws(() => partitionCases(plan.cases.slice(1), plan, 0));
    assert.throws(() => partitionCases(plan.cases, plan, 32));
    const env = {
        NONA_RUNNER_ENVIRONMENT: "github-hosted",
        RUNNER_ARCH: "X64",
    };
    verifyHosted(env, "linux", "x64");
    verifyHosted(env, "win32", "x64");
    assert.throws(() => verifyHosted(env, "linux", "x64", "v27.0.0"));
    for (const [e, p, a] of [
        [{}, "linux", "x64"],
        [{ ...env, NONA_RUNNER_ENVIRONMENT: "self-hosted" }, "linux", "x64"],
        [env, "darwin", "x64"],
        [env, "linux", "arm64"],
    ])
        assert.throws(() => verifyHosted(e, p, a));
});
test("full audit admission binds the hosted shard to the owner's dispatch inputs", (t) => {
    const root = temporary(t),
        plan = fixture();
    const path = join(root, "selection.json");
    atomicJSON(path, plan);
    const inputs = {
        mode: "execute-candidate",
        compiler_sha: compiler,
        test262_sha: plan.test262,
        selection_sha256: digest(readFileSync(path)),
    };
    const env = {
        NONA_RUNNER_ENVIRONMENT: "github-hosted",
        RUNNER_ARCH: "X64",
        GITHUB_ACTIONS: "true",
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: join(root, "event.json"),
        GITHUB_REPOSITORY: "nona-friends/nona",
        GITHUB_WORKFLOW_REF:
            "nona-friends/nona/.github/workflows/test262-audit.yml@refs/heads/fixture",
        GITHUB_ACTOR: "40oleg",
        GITHUB_TRIGGERING_ACTOR: "40oleg",
        GITHUB_SHA: tooling,
        GITHUB_RUN_ID: "123",
        GITHUB_RUN_ATTEMPT: "2",
        TEST262_SELECTION: path,
        TEST262_SELECTION_SHA256: inputs.selection_sha256,
        TEST262_SHARD: "0",
    };
    atomicJSON(env.GITHUB_EVENT_PATH, { inputs });
    assert.deepEqual(auditSelection(emptyFilters, env), {
        plan,
        index: 0,
        execution,
    });
    for (const change of [
        { NONA_RUNNER_ENVIRONMENT: "self-hosted" },
        { GITHUB_EVENT_NAME: "pull_request" },
        { GITHUB_REPOSITORY: "other/nona" },
        { GITHUB_WORKFLOW_REF: "other" },
        { GITHUB_ACTOR: "other" },
        { GITHUB_TRIGGERING_ACTOR: "other" },
        { GITHUB_SHA: compiler },
        { TEST262_SELECTION_SHA256: "0".repeat(64) },
        { TEST262_SHARD: undefined },
        { TEST262_SHARD: "" },
        { TEST262_SHARD: "32" },
    ])
        assert.throws(() =>
            auditSelection(emptyFilters, { ...env, ...change }),
        );
    assert.throws(() =>
        auditSelection({ ...emptyFilters, group: "language" }, env),
    );
    for (const change of [
        { mode: "freeze-selection" },
        { compiler_sha: tooling },
        { test262_sha: compiler },
        { selection_sha256: "0".repeat(64) },
    ]) {
        atomicJSON(env.GITHUB_EVENT_PATH, { inputs: { ...inputs, ...change } });
        assert.throws(() => auditSelection(emptyFilters, env), /approval/);
    }
});
for (const [field, change] of [
    [
        "harness",
        (p) =>
            (p.test262.files = {
                ...p.test262.files,
                "harness/assert.js": digest(p.platform),
            }),
    ],
    ["compiler source", (p) => (p.compiler.inputs.x = digest(p.platform))],
    ["tooling", (p) => (p.tools.runner = digest(p.platform))],
    [
        "missing harness blob",
        (p) => delete p.test262.blobs["harness/assert.js"],
    ],
    ["target", (p) => (p.settings.target = "linux-x64")],
    [
        "missing executable identities",
        (p) => {
            if (p.platform === "win32") {
                p.compiler.outputs = {};
                delete p.node.executableHash;
            }
        },
    ],
])
    test("hosted input checks reject inconsistent " + field, (t) => {
        const root = temporary(t),
            plan = fixture();
        store(root, plan, { changeProvenance: change });
        assert.throws(
            () => reconcileHosted(root, plan, execution),
            /Incomplete win32/,
        );
    });

test("each platform needs valid input, output, tooling and Node digests", (t) => {
    const root = temporary(t),
        plan = fixture(0);
    store(root, plan);
    const manifest = JSON.parse(
        readFileSync(
            join(root, "win32/shard-0/t262-0.json.inputs/manifest.json"),
        ),
    );
    const check = (p) =>
        verifyShardProvenance(p, plan, manifest.provenance.selection.hash);
    manifest.provenance.tools.yaml = {
        "node_modules/yaml/index.js": digest("yaml"),
    };
    check(manifest.provenance);
    for (const change of [
        (p) => delete p.node.executableHash,
        (p) => (p.node.executableHash = [digest("node")]),
        (p) => (p.compiler.inputs = {}),
        (p) => (p.compiler.inputs.x = "invalid"),
        (p) => (p.compiler.outputs = {}),
        (p) => (p.compiler.outputs.y = "0".repeat(63)),
        (p) => (p.compiler.outputs = [digest("compiler")]),
        (p) => (p.tools.runner = "invalid"),
        (p) => (p.tools.yaml = {}),
        (p) => (p.tools.yaml["node_modules/yaml/index.js"] = ["invalid"]),
    ]) {
        const bad = structuredClone(manifest);
        change(bad.provenance);
        bad.header.identity = identity(bad.provenance);
        assert.throws(() => check(bad.provenance), /provenance/);
        assert.throws(() => validateManifest(bad), /provenance/);
    }
});

test("missing Windows evidence leaves core and Intl explicitly unmeasured", (t) => {
    const root = temporary(t);
    assert.throws(
        () => reconcileHosted(root, fixture(), execution),
        /Incomplete win32/,
    );
    for (const name of ["core", "intl402"]) {
        const category = JSON.parse(
            readFileSync(join(root, "win32", name + ".json")),
        );
        assert.deepEqual([category.complete, category.counts], [false, null]);
    }
});

test("resealed hosted reports and journals cannot turn a nonzero exit into a pass", async (t) => {
    const root = temporary(t),
        plan = fixture();
    store(root, plan);
    const shard = join(root, "linux/shard-0");
    const path = join(shard, "t262-0.json");
    const report = JSON.parse(readFileSync(path));
    const events = readFileSync(path + ".progress", "utf8")
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));
    for (const result of [
        report.results[0],
        report.attempts[0].result,
        events[2].result,
    ])
        result.runtime.status = 1;
    atomicJSON(path, report);
    writeFileSync(
        path + ".progress",
        events.map((event) => JSON.stringify(event) + "\n").join(""),
    );
    await seal(shard);
    assert.throws(
        () => reconcileHosted(root, plan, execution),
        /Incomplete linux/,
    );
    const summary = JSON.parse(readFileSync(join(root, "linux/summary.json")));
    assert.match(summary.errors[0].error, /execution evidence/);
    assert.equal(summary.coverage.accounted, 62);
    assert.equal(
        JSON.parse(readFileSync(join(root, "linux/core.json"))).counts,
        null,
    );
});

test("hosted coverage needs sealed attempt files, including empty logs", (t) => {
    const root = temporary(t),
        plan = fixture();
    store(root, plan);
    const shard = join(root, "linux/shard-0");
    const path = join(shard, "t262-0.json");
    const attempt = JSON.parse(readFileSync(path)).attempts[0].attempt;
    const checksums = join(shard, "SHA256SUMS");
    const sums = readFileSync(checksums, "utf8");
    const file = join(path + ".inputs", "attempts", attempt, "compile/stderr");
    const bytes = readFileSync(file);
    rmSync(file);
    assert.throws(
        () => reconcileHosted(root, plan, execution),
        /Incomplete linux/,
    );
    writeFileSync(file, bytes);
    writeFileSync(
        checksums,
        sums
            .split("\n")
            .filter((line) => !line.endsWith("/request.json"))
            .join("\n"),
    );
    assert.throws(
        () => reconcileHosted(root, plan, execution),
        /Incomplete linux/,
    );
    assert.throws(() => loadAudit(join(root, "linux")), /checksum/);
    writeFileSync(checksums, sums);
    assert.equal(reconcileHosted(root, plan, execution).complete, true);
});

test("both complete platform inventories reconcile, with Intl outside core counts", (t) => {
    const root = temporary(t),
        plan = fixture(64);
    store(root, plan);
    const report = reconcileHosted(root, plan, execution);
    assert.equal(report.complete, true);
    assert.equal(report.execution, execution);
    assert.equal(report.casesPerPlatform, 64);
    assert.equal(report.platforms.linux.coverage.fullSelection, true);
    const intl = JSON.parse(readFileSync(join(root, "linux/intl402.json")));
    assert.equal(intl.complete, true);
    assert.equal(intl.counts.pass, 32);
    const directory = join(root, "linux");
    const setPath = join(directory, "audit-set.json");
    const set = JSON.parse(readFileSync(setPath));
    set.shards.reverse();
    atomicJSON(setPath, set);
    const recovered = summarize(loadAudit(directory));
    assert.equal(recovered.complete, true);
    assert.equal(recovered.coverage.fullSelection, true);
    assert.equal(recovered.coverage.accounted, plan.cases.length);
});
test("standalone summary rejects one registered shard of a frozen selection", (t) => {
    const root = temporary(t),
        plan = fixture();
    store(root, plan);
    const directory = join(root, "linux/shard-0");
    atomicJSON(join(directory, "audit-set.json"), {
        schema: 1,
        shards: [{ id: "0", report: "t262-0.json" }],
        cases: partitionCases(plan.cases, plan, 0).map((row) => row.id),
    });
    assert.throws(() => loadAudit(directory), /frozen shard inventory/);
});
test("standalone summary verifies the frozen case union even with all shards registered", (t) => {
    const root = temporary(t),
        plan = fixture();
    store(root, plan, { omitLast: true });
    assert.throws(() => reconcileHosted(root, plan, execution), /Incomplete/);
    const directory = join(root, "linux");
    const path = join(directory, "audit-set.json");
    const set = JSON.parse(readFileSync(path));
    set.cases.pop();
    atomicJSON(path, set);
    assert.throws(() => loadAudit(directory), /provenance\/selection/);
});
for (const condition of [
    "cancelled",
    "missing",
    "incompatible",
    "staleExecution",
])
    test(`${condition} shard evidence never produces a complete audit`, (t) => {
        const root = temporary(t),
            plan = fixture();
        store(root, plan, { [condition]: true });
        assert.throws(() => reconcileHosted(root, plan, execution));
    });

test("terminating a bounded child leaves its started attempt incomplete instead of restoring an older pass", (t) => {
    const root = temporary(t),
        plan = fixture();
    store(root, plan);
    const path = join(root, "linux/shard-0/t262-0.json");
    const manifest = JSON.parse(readFileSync(path + ".inputs/manifest.json"));
    const start = attemptStart(manifest.header, manifest.cases[0].id, 2);
    const child = spawnSync(
        process.execPath,
        [
            "-e",
            `require('node:fs').appendFileSync(process.argv[1], process.argv[2] + '\\n'); setInterval(function(){}, 1000);`,
            path + ".progress",
            JSON.stringify(start),
        ],
        { timeout: 500, windowsHide: true },
    );
    assert.equal(child.error?.code, "ETIMEDOUT");
    assert.ok(readFileSync(path + ".progress", "utf8").includes(start.attempt));
    // Update only the derivative checksum; retain the complete old report.
    const sums = join(root, "linux/shard-0/SHA256SUMS");
    writeFileSync(
        sums,
        readFileSync(sums, "utf8").replace(
            /^[a-f0-9]{64}(?=  t262-0.json.progress$)/m,
            digest(readFileSync(path + ".progress")),
        ),
    );
    assert.throws(
        () => reconcileHosted(root, plan, execution),
        /Incomplete linux coverage/,
    );
});
test("checksums include hidden files and retain raw bytes without rewriting", async (t) => {
    const root = temporary(t),
        bytes = Buffer.from([0, 255, 13, 10]);
    writeFileSync(join(root, ".raw"), bytes);
    await seal(root);
    assert.equal(
        readFileSync(join(root, "SHA256SUMS"), "utf8"),
        digest(bytes) + "  .raw\n",
    );
    assert.deepEqual(readFileSync(join(root, ".raw")), bytes);
});
test("artifact recovery rejects expired/missing artifacts and never mixes run attempts", () => {
    const row = {
        name: "test262-freeze-123-2",
        expired: false,
        size_in_bytes: 1,
        digest: "sha256:" + "0".repeat(64),
    };
    const result = artifactInventory(
        [row, { ...row, name: "test262-freeze-123-1" }],
        "123",
        "2",
    );
    assert.equal(result.selected.length, 1);
    assert.equal(result.missing.length, 130);
    assert.equal(result.invalid.length, 0);
    assert.equal(
        artifactInventory([{ ...row, expired: true }], "123", "2").invalid
            .length,
        1,
    );
    assert.throws(
        () => verifyShardArtifacts([row], "123", "2"),
        /Missing\/invalid raw or coverage artifact/,
    );
    const all = artifactInventory([], "123", "2").missing.map((name) => ({
        ...row,
        name,
    }));
    verifyShardArtifacts(all, "123", "2");
    for (const change of [
        { size_in_bytes: undefined },
        { digest: [row.digest] },
    ]) {
        const changed = all.map((item, i) =>
            i ? item : { ...item, ...change },
        );
        assert.throws(
            () => verifyShardArtifacts(changed, "123", "2"),
            /Missing\/invalid raw/,
        );
    }
    assert.throws(
        () =>
            verifyShardArtifacts(
                all.filter(
                    (item) => item.name !== "test262-shard-win32-0-123-2",
                ),
                "123",
                "2",
            ),
        /Missing\/invalid raw/,
    );
});
test("validation receipts distinguish checked-out PR heads from workflow event SHAs", () => {
    const { jobs } = parse(
        readFileSync(".github/workflows/test262-audit.yml", "utf8"),
    );
    for (const id of ["validate-linux", "validate-windows"]) {
        const { steps } = jobs[id];
        const checkout = steps.findIndex(
            (step) => step.uses === "actions/checkout@v4",
        );
        assert.match(steps[0].run, /'eventSha'=\$env:GITHUB_SHA/);
        assert.doesNotMatch(steps[0].run, /'tooling'=\$env:GITHUB_SHA/);
        const receipt = steps
            .slice(checkout + 1)
            .find((step) => step.env?.EXPECTED_TOOLING);
        assert.equal(receipt.env.EXPECTED_TOOLING, steps[checkout].with.ref);
        assert.match(receipt.run, /git -C tools rev-parse --verify HEAD/);
        assert.match(receipt.run, /-cne \$env:EXPECTED_TOOLING/);
        assert.match(receipt.run, /\$receipt\.tooling = \$head/);
    }
});

test("candidate jobs require the owner for both dispatch and reruns", () => {
    const { jobs } = parse(
        readFileSync(".github/workflows/test262-audit.yml", "utf8"),
    );
    const gated = ["freeze", "execute-linux", "execute-win32", "reconcile"];
    for (const id of gated) {
        assert.match(jobs[id].if, /github\.actor == '40oleg'/);
        assert.match(jobs[id].if, /github\.triggering_actor == '40oleg'/);
    }
});
test("workflow keeps PR validation bounded and execution explicit on literal hosted runners", () => {
    const workflow = parse(
        readFileSync(".github/workflows/test262-audit.yml", "utf8"),
    );
    assert.equal(workflow.on.workflow_dispatch.inputs.mode.default, "validate");
    assert.equal(workflow.concurrency["cancel-in-progress"], false);
    for (const [id, job] of Object.entries(workflow.jobs)) {
        assert.ok(["ubuntu-24.04", "windows-2025"].includes(job["runs-on"]));
        const uploads = job.steps.filter(
            (step) => step.uses === "actions/upload-artifact@v4",
        );
        assert.ok(
            uploads.some(
                (step) =>
                    step.if === "always()" &&
                    step.with["include-hidden-files"] &&
                    step.with["retention-days"] === 90,
            ),
        );
        assert.ok(
            job.steps.some(
                (step) =>
                    step.env?.NONA_RUNNER_ENVIRONMENT ===
                    "${{ runner.environment }}",
            ),
        );
        if (id.startsWith("execute-")) {
            const coverage = uploads.find((step) =>
                step.with.name.startsWith("test262-coverage-"),
            );
            assert.ok(
                coverage.with.path.includes(
                    "evidence/t262-*.json.inputs/attempts/**",
                ),
            );
            assert.match(job.if, /workflow_dispatch.*execute-candidate/);
            assert.equal(job.strategy["fail-fast"], false);
            assert.equal(job.strategy["max-parallel"], 1);
            assert.equal(job.strategy.matrix.shard.length, 32);
            assert.equal(job.needs, "freeze");
        }
    }
    assert.match(
        workflow.jobs["validate-linux"].steps
            .map((step) => step.run)
            .join("\n"),
        /npm --prefix site run build/,
    );
    assert.match(workflow.jobs.reconcile.if, /always\(\)/);
});
test("bounded Node controls retain script/module phase and ordered identity observations", (t) => {
    const root = temporary(t),
        results = {};
    for (const row of witnessCases) {
        const { prelude, source } = witnessSource(row);
        const file = join(
            root,
            row.id + (row.mode === "module" ? ".mjs" : ".js"),
        );
        writeFileSync(file, prelude + source);
        const result = spawnSync(
            process.execPath,
            row.mode === "module"
                ? [file]
                : [
                      "-e",
                      "require('node:vm').runInThisContext(require('node:fs').readFileSync(process.argv[1],'utf8'));",
                      file,
                  ],
            { encoding: "utf8", timeout: 5000, windowsHide: true },
        );
        if (row.expectedPhase === "parse") {
            assert.match(result.stderr, /SyntaxError/);
            assert.notEqual(result.status, 0);
            continue;
        }
        const actual = observation(result);
        assert.deepEqual(actual.completion, row.expectedCompletion, row.id);
        assert.ok(actual.identity.every(Boolean), row.id);
        results[row.id] = actual;
    }
    assert.deepEqual(results["getter-other-receiver"].effects, ["get:other"]);
    assert.deepEqual(results["findLast-sparse"].effects, [
        "1:undefined:false",
        "0:1:true",
    ]);
    assert.deepEqual(results["findLast-dense"].effects, [
        "1:undefined:true",
        "0:1:true",
    ]);
    assert.deepEqual(results["regexp-indices"].effects, [
        "named=7",
        "numbered=8",
        "next=1",
    ]);
    assert.deepEqual(results["runtime-throw"].effects, ["before"]);
});
