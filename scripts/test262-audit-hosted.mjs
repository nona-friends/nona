// Hosted handoff only. Pure admission/reconciliation helpers remain unit-testable.
import { spawnSync } from "node:child_process";
import {
    createReadStream,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
    copyFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual as equal } from "node:util";
import {
    digest,
    exactSHA,
    emptyFilters,
    frozenPlan,
    planBytes,
    shardCount,
    validatePlan,
    verifyShardProvenance,
    verifyHosted,
    hostedExecution,
} from "./test262-audit-plan.mjs";
import { supportedContract } from "./test262-audit-config.mjs";
import {
    gitSources,
    selectCases,
    verifyBuild,
} from "./test262-audit-helpers.mjs";
import {
    atomicJSON,
    validateManifest,
    validateRetainedReport,
    validateAttemptFiles,
    coverageVerifier,
    counts,
    summarize,
} from "./test262-audit-reports.mjs";
import { runWitnesses } from "./test262-audit-witnesses.mjs";
import { auditEnvironment } from "./test262-audit-runner.mjs";

export function checkedPlan(bytes, expectedHash) {
    if (
        !/^[a-f0-9]{64}$/.test(expectedHash ?? "") ||
        digest(bytes) !== expectedHash
    )
        throw Error("Frozen selection SHA-256 required and must match");
    return validatePlan(JSON.parse(bytes));
}
function revision(root) {
    const run = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
    });
    if (run.status !== 0) throw Error("Cannot identify source revision");
    return exactSHA(run.stdout.trim());
}
export function verifyShardArtifacts(artifacts, run, attempt) {
    const names = [
        "test262-freeze",
        "test262-selection",
        ...["shard", "coverage"].flatMap((kind) =>
            ["linux", "win32"].flatMap((platform) =>
                Array.from(
                    { length: shardCount },
                    (_, index) => `test262-${kind}-${platform}-${index}`,
                ),
            ),
        ),
    ];
    for (const prefix of names) {
        const rows = artifacts.filter(
            (row) => row.name === `${prefix}-${run}-${attempt}`,
        );
        if (
            rows.length !== 1 ||
            rows[0].expired ||
            !Number.isSafeInteger(rows[0].size_in_bytes) ||
            rows[0].size_in_bytes < 1 ||
            typeof rows[0].digest !== "string" ||
            !/^sha256:[a-f0-9]{64}$/.test(rows[0].digest ?? "")
        )
            throw Error(`Missing/invalid raw or coverage artifact: ${prefix}`);
    }
}
export function reconcileHosted(root, plan, execution = hostedExecution()) {
    validatePlan(plan);
    const summaries = {};
    const problems = [];
    const planHash = digest(planBytes(plan));
    const addCounts = (into, from) => {
        for (const [key, value] of Object.entries(from))
            into[key] = (into[key] ?? 0) + value;
    };
    let sharedInputs;
    for (const platform of ["linux", "win32"]) {
        const directory = join(root, platform);
        mkdirSync(directory, { recursive: true });
        const entries = Array.from({ length: plan.shards }, (_, index) => ({
            id: String(index),
            report: `t262-${index}.json`,
        }));
        const summary = {
            schema: 1,
            format: "hosted-shard-summary",
            complete: true,
            coverage: {
                fullSelection: false,
                expected: plan.cases.length,
                accounted: 0,
            },
            counts: counts(),
            categories: {},
            infrastructure: [],
            attemptInfrastructure: [],
            missing: 0,
            classificationCounts: {},
            classifications: [],
            supportedLaterFeatures: {
                additive: false,
                counts: counts(),
                featureTags: plan.config.supportedLaterFeatures,
            },
            reviewedDispositions: [],
            provenance: [],
            errors: [],
        };
        let commonHash;
        for (let index = 0; index < plan.shards; index++) {
            const expected = plan.cases.filter(
                (_, position) => position % plan.shards === index,
            );
            const name = `t262-${index}.json`;
            const shard = join(directory, `shard-${index}`);
            // Keep original trees (and path-bearing requests) intact. Only the
            // report, manifest and journal are copied into the aggregate view.
            const source = join(shard, name);
            const destination = join(directory, name);
            try {
                if (
                    readdirSync(shard).some(
                        (file) => /^t262-.*\.json$/.test(file) && file !== name,
                    )
                )
                    throw Error("Unregistered shard report");
                const verify = coverageVerifier(shard);
                mkdirSync(destination + ".inputs", { recursive: true });
                for (const suffix of [
                    "",
                    ".progress",
                    ".inputs/manifest.json",
                ]) {
                    verify(name + suffix, readFileSync(source + suffix));
                    copyFileSync(source + suffix, destination + suffix);
                }
                // Reconcile one shard at a time: the full pinned source hash maps
                // are large and must not be retained/serialized 32 times together.
                const manifest = validateManifest(
                    JSON.parse(
                        readFileSync(source + ".inputs/manifest.json", "utf8"),
                    ),
                );
                const report = JSON.parse(readFileSync(source, "utf8"));
                const state = validateRetainedReport(
                    manifest,
                    report,
                    readFileSync(source + ".progress", "utf8"),
                );
                validateAttemptFiles(
                    source + ".inputs",
                    manifest,
                    state,
                    (path, bytes) => verify(name + ".inputs/" + path, bytes),
                );
                const provenance = manifest.provenance;
                verifyShardProvenance(provenance, plan, planHash);
                if (
                    !equal(expected, manifest.cases) ||
                    provenance.platform !== platform ||
                    manifest.header.execution !== execution
                )
                    throw Error(
                        "Incompatible hosted shard provenance/selection/execution",
                    );
                const { selectionHash, ...common } = provenance;
                const currentHash = digest(JSON.stringify(common));
                if (commonHash && commonHash !== currentHash)
                    throw Error(
                        "Incompatible compiler/source/harness/host across shards",
                    );
                // Native executables, build outputs and Node components can
                // differ by host. Compare the inputs once per platform.
                if (!commonHash) {
                    const { target, ...settings } = provenance.settings;
                    const inputs = {
                        compiler: provenance.compiler.inputs,
                        test262: provenance.test262,
                        tools: provenance.tools,
                        settings,
                        execArgv: provenance.node.execArgv,
                    };
                    sharedInputs ??= inputs;
                    if (!equal(sharedInputs, inputs))
                        throw Error(
                            "Incompatible compiler/source/harness/tooling across platforms",
                        );
                }
                commonHash = currentHash;
                const part = summarize({
                    set: { cases: expected.map((row) => row.id) },
                    shards: [{ id: String(index), manifest, report, state }],
                    complete: state.complete,
                });
                summary.complete &&= part.complete;
                summary.coverage.accounted += part.coverage.accounted;
                summary.missing += part.missing;
                addCounts(summary.counts, part.counts);
                for (const [category, values] of Object.entries(
                    part.categories,
                ))
                    addCounts(
                        (summary.categories[category] ??= counts()),
                        values,
                    );
                addCounts(
                    summary.classificationCounts,
                    part.classificationCounts,
                );
                addCounts(
                    summary.supportedLaterFeatures.counts,
                    part.supportedLaterFeatures.counts,
                );
                for (const key of [
                    "infrastructure",
                    "attemptInfrastructure",
                    "classifications",
                ])
                    summary[key].push(...part[key]);
                summary.provenance.push({
                    shard: String(index),
                    identity: manifest.header.identity,
                    execution: manifest.header.execution,
                    commonHash,
                    manifest: `shard-${index}/${name}.inputs/manifest.json`,
                });
            } catch (error) {
                summary.complete = false;
                summary.missing += expected.length;
                summary.errors.push({ shard: index, error: String(error) });
            }
        }
        atomicJSON(join(directory, "audit-set.json"), {
            schema: 1,
            shards: entries,
            cases: plan.cases.map((row) => row.id),
        });
        if (
            readdirSync(directory).some(
                (name) =>
                    /^shard-/.test(name) &&
                    !Array.from(
                        { length: plan.shards },
                        (_, i) => `shard-${i}`,
                    ).includes(name),
            )
        ) {
            summary.complete = false;
            summary.errors.push({ error: "Unregistered shard directory" });
        }
        if (
            readdirSync(directory).some(
                (name) =>
                    /^t262-.*\.json$/.test(name) &&
                    !entries.some((entry) => entry.report === name),
            )
        ) {
            summary.complete = false;
            summary.errors.push({ error: "Unregistered shard report" });
        }
        summary.coverage.fullSelection =
            summary.provenance.length === plan.shards && !summary.errors.length;
        atomicJSON(join(directory, "summary.json"), summary);
        const intl402 = summary.complete
            ? (summary.categories.intl402 ?? counts())
            : null;
        const core = summary.complete
            ? Object.fromEntries(
                  Object.keys(summary.counts).map((key) => [
                      key,
                      summary.counts[key] - intl402[key],
                  ]),
              )
            : null;
        atomicJSON(join(directory, "core.json"), {
            complete: summary.complete,
            counts: core,
            excludes: "intl402",
        });
        atomicJSON(join(directory, "intl402.json"), {
            complete: summary.complete,
            outsideCoreTotals: true,
            counts: intl402,
            classifications: summary.classifications.filter((row) =>
                row.id.startsWith("intl402/"),
            ),
        });
        summaries[platform] = {
            counts: summary.counts,
            core,
            intl402,
            coverage: summary.coverage,
            complete: summary.complete,
        };
        if (!summary.complete)
            problems.push(
                `Incomplete ${platform} coverage: cancellation/missing/incompatible/infrastructure evidence; see summary.json`,
            );
    }
    if (problems.length) throw Error(problems.join("; "));
    return {
        schema: 1,
        compiler: plan.compiler,
        tooling: plan.tooling,
        test262: plan.test262,
        execution,
        complete: true,
        casesPerPlatform: plan.cases.length,
        platforms: summaries,
    };
}
export async function seal(directory) {
    const entries = [];
    const walk = (folder) => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (entry.isFile() && path !== join(directory, "SHA256SUMS"))
                entries.push(path);
            else if (!entry.isFile()) throw Error("Non-file evidence entry");
        }
    };
    walk(directory);
    const lines = [];
    for (const path of entries.sort()) {
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(path)) hash.update(chunk);
        lines.push(
            hash.digest("hex") +
                "  " +
                relative(directory, path).replaceAll("\\", "/"),
        );
    }
    writeFileSync(join(directory, "SHA256SUMS"), lines.join("\n") + "\n");
}

async function main() {
    const [command, outArg, ...args] = process.argv.slice(2);
    const out = resolve(outArg || "../evidence");
    mkdirSync(out, { recursive: true });
    if (command === "seal") return seal(out);
    verifyHosted();
    if (command === "freeze") {
        const [compiler, corpus] = args.map((path) => resolve(path));
        const compilerSHA = exactSHA(process.env.AUDIT_COMPILER_SHA);
        const tooling = revision(".");
        if (
            revision(compiler) !== compilerSHA ||
            process.env.AUDIT_TEST262_SHA !== supportedContract.revision
        )
            throw Error("Compiler or Test262 pin mismatch");
        const source = gitSources(corpus, supportedContract.revision);
        const snapshot = join(out, "frozen-sources");
        const files = source.materialize(snapshot);
        const cases = selectCases(
            Object.keys(files)
                .filter((path) =>
                    supportedContract.roots.some((root) =>
                        path.startsWith(`test/${root}/`),
                    ),
                )
                .map((path) => path.slice(5)),
            (path) => readFileSync(join(snapshot, "test", path)),
            emptyFilters,
        );
        const plan = frozenPlan(compilerSHA, tooling, cases);
        const bytes = planBytes(plan);
        writeFileSync(join(out, "selection.json"), bytes);
        writeFileSync(join(out, "selection.sha256"), digest(bytes) + "\n");
        if (process.env.AUDIT_EXECUTE === "true")
            checkedPlan(Buffer.from(bytes), process.env.AUDIT_SELECTION_SHA256);
    } else if (command === "shard") {
        const [planPath, compilerPath, corpusPath, indexText] = args;
        const bytes = readFileSync(planPath),
            plan = checkedPlan(bytes, process.env.AUDIT_SELECTION_SHA256);
        const compiler = resolve(compilerPath);
        const index = Number(indexText);
        if (
            !Number.isInteger(index) ||
            index < 0 ||
            index >= plan.shards ||
            revision(compiler) !== plan.compiler ||
            revision(".") !== plan.tooling
        )
            throw Error("Incompatible shard inputs");
        const build = verifyBuild(
            compiler,
            JSON.parse(
                readFileSync(join(compiler, "dist/test262-build.json"), "utf8"),
            ),
        );
        atomicJSON(join(out, "host.json"), {
            compiler: build.revision,
            tooling: plan.tooling,
            test262: plan.test262,
            selectionSHA256: digest(bytes),
            execution: hostedExecution(),
            index,
            platform: process.platform,
            arch: process.arch,
            node: process.version,
            run: process.env.GITHUB_RUN_ID,
            attempt: process.env.GITHUB_RUN_ATTEMPT,
            runnerEnvironment: process.env.NONA_RUNNER_ENVIRONMENT,
            image: process.env.ImageOS,
            imageVersion: process.env.ImageVersion,
        });
        const env = auditEnvironment(
            Object.fromEntries(
                Object.entries(process.env).filter(
                    ([key]) => !/^(TEST262_|NONA_)/i.test(key),
                ),
            ),
        );
        const run = spawnSync(process.execPath, ["scripts/test262-smoke.mjs"], {
            windowsHide: true,
            stdio: "inherit",
            env: {
                ...env,
                NONA_RUNNER_ENVIRONMENT: process.env.NONA_RUNNER_ENVIRONMENT,
                TEST262_MODE: "supported-contract",
                TEST262_ROOT: resolve(corpusPath),
                TEST262_COMPILER_ROOT: compiler,
                TEST262_SELECTION: resolve(planPath),
                TEST262_SELECTION_SHA256: digest(bytes),
                TEST262_SHARD: String(index),
                TEST262_JOBS: "1",
                TEST262_REPORT: join(out, `t262-${index}.json`),
            },
        });
        if (run.error || run.status !== 0) process.exitCode = 1;
    } else if (command === "witnesses") {
        const compiler = resolve(args[0]);
        verifyBuild(
            compiler,
            JSON.parse(
                readFileSync(join(compiler, "dist/test262-build.json"), "utf8"),
            ),
        );
        runWitnesses(out, compiler, {
            compiler: revision(compiler),
            tooling: revision("."),
        });
    } else if (command === "reconcile") {
        try {
            const plan = checkedPlan(
                readFileSync(args[0]),
                process.env.AUDIT_SELECTION_SHA256,
            );
            const pages = JSON.parse(readFileSync(args[1], "utf8"));
            verifyShardArtifacts(
                pages.flatMap((page) => page.artifacts),
                process.env.GITHUB_RUN_ID,
                process.env.GITHUB_RUN_ATTEMPT,
            );
            atomicJSON(join(out, "coverage.json"), reconcileHosted(out, plan));
        } catch (error) {
            atomicJSON(join(out, "coverage.json"), {
                complete: false,
                error: String(error),
            });
            throw error;
        }
    } else throw Error("Expected freeze, shard, witnesses, reconcile or seal");
}
if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
    main().catch((error) => {
        console.error(error.stack || error);
        process.exitCode = 1;
    });
