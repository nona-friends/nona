import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cpus, release } from "node:os";
import { pathToFileURL } from "node:url";
import { modulePath, nodeModuleHost } from "../dist/src/compiler.js";
import { readProfile, topSites } from "../dist/src/profile-reader.js";

export const workloads = {
    lodash: {
        version: "4.17.21",
        library: "vendor/lodash/lodash.js",
        commonjs: true,
        iterations: 50000,
        phases: ["collections", "functional", "strings", "deep"],
    },
    marked: {
        version: "12.0.2",
        library: "vendor/marked/lib/marked.esm.js",
        iterations: 5,
        phases: ["first", "render5"],
    },
    acorn: {
        version: "8.18.0",
        library: "vendor/acorn/dist/acorn.mjs",
        iterations: 10,
        phases: ["first", "parse10"],
    },
};
export const repetitions = 4;
export const settings = {
    scale: 1,
    cache: "disabled",
    inline: true,
    arrayPipelines: true,
    gcStress: false,
    diagnostics: false,
};
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const json = (value) =>
    JSON.stringify(
        value,
        (_, v) => (typeof v === "bigint" ? v.toString() : v),
        2,
    );
const hex = (value, length = 64) =>
    typeof value === "string" &&
    new RegExp(`^[a-f0-9]{${length}}$`).test(value);
export const order = (i) =>
    i % 2 === 0 ? ["ordinary", "profiled"] : ["profiled", "ordinary"];
export const profileName = (name, i) => `${name}-${i}.bin`;
const librarySource = ({ library, commonjs }) =>
    commonjs ? library + "?commonjs" : library;
export const sourceLabels = (name) => {
    const workload = workloads[name];
    return [
        `${name}.mjs`,
        workload.library,
        ...(workload.commonjs ? [librarySource(workload)] : []),
    ];
};
export function workloadLoopStart(name, source) {
    const { iterations } = workloads[name];
    const header = `for (let i = 0; i < S(${iterations}); i++)`;
    // Lodash also builds the input array in a loop with this exact header.
    // Require the measured operation, even if both loops ran 50,000 times.
    const body = {
        lodash: /^\s*\{\s*const u = users\[i\];\s*strings \+= _\.camelCase\(/,
        marked: /^\s*html = marked\.parse\(doc\);/,
        acorn: /^\s*parse\(source, options\);/,
    }[name];
    let start = -1;
    for (
        let pos = source.indexOf(header);
        pos >= 0;
        pos = source.indexOf(header, pos + header.length)
    ) {
        if (!body.test(source.slice(pos + header.length))) continue;
        assert.equal(start, -1, `Ambiguous ${name} workload loop`);
        start = pos;
    }
    assert.ok(start >= 0, `Missing ${name} workload loop`);
    return start;
}
export function inputReceipt(name, cwd) {
    const { version, library, commonjs } = workloads[name];
    const packageFile = `vendor/${name}/package.json`;
    const entry = readFileSync(join(cwd, `${name}.mjs`));
    const loopStart = workloadLoopStart(name, entry.toString("utf8"));
    assert.equal(
        JSON.parse(readFileSync(join(cwd, packageFile), "utf8")).version,
        version,
    );
    // The CommonJS facade and the factory header are generated sources.
    // Pin the wrapper containing the actual library body independently.
    const wrapper = commonjs
        ? nodeModuleHost(`${process.platform}-x64`).program(
              modulePath(join(cwd, library)) + "?commonjs",
          ).source
        : undefined;
    return {
        version,
        loopStart,
        ...(commonjs ? { wrapperSha256: hash(wrapper) } : {}),
        files: {
            [`${name}.mjs`]: hash(entry),
            [library]: hash(readFileSync(join(cwd, library))),
            [packageFile]: hash(readFileSync(join(cwd, packageFile))),
        },
    };
}

// Accept only the known numerical result fields. Timing varies across runtimes.
export function semanticResult(name, output) {
    assert.deepEqual(
        Object.keys(output).sort(),
        [...workloads[name].phases, "check"].sort(),
        "Unexpected workload fields",
    );
    for (const phase of workloads[name].phases)
        assert.ok(
            Number.isFinite(output[phase]) && output[phase] >= 0,
            "Invalid phase timing",
        );
    assert.ok(
        Number.isSafeInteger(output.check) && output.check > 0,
        "Invalid workload checksum",
    );
    return output.check;
}

function measurement(row) {
    assert.equal(row.status, 0, "Failed process");
    assert.ok(
        Number.isFinite(row.wallMs) && row.wallMs > 0,
        "Missing wall time",
    );
    assert.ok(
        Number.isSafeInteger(row.peakRssBytes) && row.peakRssBytes > 0,
        "Missing peak RSS",
    );
}
function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return (sorted[1] + sorted[2]) / 2;
}
function metrics(samples, mode) {
    const rows = samples.map((s) => s[mode]);
    return Object.fromEntries(
        Object.entries({
            wallMs: rows.map((r) => r.run.wallMs),
            peakRssBytes: rows.map((r) => r.run.peakRssBytes),
            compileMs: rows.map((r) => r.build.wallMs),
            compilePeakRssBytes: rows.map((r) => r.build.peakRssBytes),
            executableBytes: rows.map((r) => r.build.bytes),
        }).map(([field, values]) => [field, median(values)]),
    );
}

export function validateEvidence(evidence, readSnapshot, expected) {
    assert.equal(evidence.version, 1);
    assert.deepEqual(evidence.settings, settings);
    const { host } = evidence;
    assert.ok(hex(host.source, 40), "Missing source identity");
    assert.deepEqual(host, expected.host, "Mismatched hosted source or runner");
    assert.ok(
        host.environment === "github-hosted" &&
            host.arch === "x64" &&
            ["linux", "win32"].includes(host.platform),
    );
    assert.equal(host.node, "v26.9.0");
    assert.match(host.run, /^\d+$/);
    assert.match(host.attempt, /^\d+$/);
    assert.deepEqual(
        Object.keys(evidence.workloads).sort(),
        Object.keys(workloads).sort(),
        "Missing or unexpected workloads",
    );
    const results = {},
        rankings = {};
    const buildIds = new Set();
    for (const name of Object.keys(workloads)) {
        const { input, plan, samples } = evidence.workloads[name];
        assert.deepEqual(
            input,
            expected.inputs[name],
            "Mismatched pinned inputs",
        );
        assert.ok(
            hex(plan.buildId) && !buildIds.has(plan.buildId),
            "Missing or reused build ID",
        );
        buildIds.add(plan.buildId);
        assert.equal(
            plan.ordinaryIR,
            plan.profiledIR,
            "Optimizer changed the IR",
        );
        assert.ok(hex(plan.ordinaryIR));
        assert.ok(
            Array.isArray(plan.digests) &&
                plan.digests.length &&
                plan.digests.every((d) => hex(d)),
        );
        assert.ok(
            Array.isArray(plan.sources) &&
                plan.sources.length === plan.digests.length &&
                plan.sources.every(
                    (label) =>
                        label === null || sourceLabels(name).includes(label),
                ),
            "Invalid source labels",
        );
        const entry = plan.sources.indexOf(`${name}.mjs`);
        assert.equal(
            plan.digests[entry],
            input.files[`${name}.mjs`],
            "Profile does not map the pinned entry source",
        );
        const workload = workloads[name];
        const script = plan.sources.indexOf(librarySource(workload));
        const digest = workload.commonjs
            ? input.wrapperSha256
            : input.files[workload.library];
        assert.ok(
            script >= 0 && plan.digests[script] === digest,
            "Profile does not map the pinned library source",
        );
        assert.equal(samples.length, repetitions, "Incomplete measurements");
        const ranked = [];
        let check;
        for (const [i, sample] of samples.entries()) {
            assert.equal(sample.iteration, i);
            assert.deepEqual(sample.order, order(i));
            measurement(sample.node);
            const oracle = semanticResult(name, sample.node.output);
            check ??= oracle;
            assert.equal(oracle, check, "Unstable Node.js checksum");
            for (const mode of order(i)) {
                const { build, run } = sample[mode];
                measurement(build);
                measurement(run);
                assert.ok(
                    Number.isSafeInteger(build.bytes) &&
                        build.bytes > 0 &&
                        hex(build.sha256),
                    "Missing executable identity or size",
                );
                assert.equal(
                    build.profilePayload,
                    mode === "profiled",
                    "Wrong executable instrumentation",
                );
                assert.equal(
                    build.profileBuildId,
                    mode === "profiled" ? plan.buildId : null,
                    "Executable has a mismatched build ID",
                );
                assert.equal(
                    build.inputSha256,
                    input.files[`${name}.mjs`],
                    "Executable has mismatched entry input",
                );
                assert.equal(
                    semanticResult(name, run.output),
                    oracle,
                    "Native checksum differs from Node.js",
                );
                assert.equal(
                    run.profileFiles,
                    mode === "profiled" ? 1 : 0,
                    "Missing or unexpected profile output",
                );
            }
            assert.notEqual(
                sample.ordinary.build.sha256,
                sample.profiled.build.sha256,
            );
            const profile = readSnapshot(
                profileName(name, i),
                plan.buildId,
                sample.profiled.run.profileSha256,
            );
            assert.equal(
                profile.map.buildId,
                plan.buildId,
                "Mismatched profile build",
            );
            assert.equal(profile.map.target, `${host.platform}-x64`);
            assert.deepEqual(profile.map.digests, plan.digests);
            assert.equal(
                profile.capacity,
                Math.min(
                    65536,
                    2 **
                        Math.ceil(
                            Math.log2(
                                Math.max(256, 4 * profile.map.sites.length),
                            ),
                        ),
                ),
            );
            assert.equal(profile.reads, undefined);
            assert.equal(profile.finalEpoch, undefined);
            // The module graph starts in js.main (owner zero). Module body
            // owners follow in script order, before namespace factories.
            for (const owner of [0, entry]) {
                const row = profile.rows.find(
                    ({ site }) =>
                        site.kind === "entry" &&
                        site.owner === owner &&
                        site.script === owner,
                );
                assert.equal(
                    row?.count,
                    1n,
                    `${name} run ${i} requires one ${owner ? "module" : "main"} entry`,
                );
            }
            const rows = profile.rows.filter((r) => r.site.script === script);
            assert.ok(
                rows.some(
                    ({ site }) =>
                        site.kind === "call" || site.kind === "inline",
                ),
                `${name} run ${i} has no observed library call or inline site`,
            );
            let iterations = 0n;
            for (const { site, count } of profile.rows)
                if (
                    site.kind === "backedge" &&
                    site.owner === entry &&
                    site.script === entry &&
                    site.start === input.loopStart &&
                    !site.inline.length
                )
                    iterations += count;
            assert.equal(
                iterations,
                BigInt(workload.iterations),
                `${name} run ${i} has an unexpected workload loop count`,
            );
            ranked.push({
                iteration: i,
                ...topSites(profile, 20),
                librarySites: topSites({ ...profile, rows }, 5).sites,
            });
        }
        const ordinary = metrics(samples, "ordinary"),
            profiled = metrics(samples, "profiled");
        results[name] = {
            check,
            nodeWallMs: median(samples.map((s) => s.node.wallMs)),
            ordinary,
            profiled,
            overhead: Object.fromEntries(
                Object.keys(ordinary).map((field) => [
                    field,
                    {
                        delta: profiled[field] - ordinary[field],
                        ratio: profiled[field] / ordinary[field],
                    },
                ]),
            ),
        };
        rankings[name] = ranked.map((row) => ({
            ...row,
            sources: plan.sources,
        }));
    }
    return { host, settings, measurements: results, rankings };
}

export function readSnapshot(directory, file, buildId, digest) {
    const path = join(directory, file);
    const profile = readProfile(path, buildId);
    assert.ok(
        hex(digest) && hash(readFileSync(path)) === digest,
        "Mismatched profile file digest",
    );
    return profile;
}

function markdown(report) {
    const lines = [
        `# Optimized profile evidence (${report.host.platform})`,
        "",
        `Source ${report.host.source}, run ${report.host.run}, attempt ${report.host.attempt}. Four repetitions, SCALE=1. Medians below.`,
        "",
        "| Workload | Metric | Ordinary | Profiled | Delta | Ratio |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ];
    for (const [name, row] of Object.entries(report.measurements))
        for (const field of Object.keys(row.ordinary))
            lines.push(
                `| ${name} | ${field} | ${row.ordinary[field].toFixed(2)} | ${row.profiled[field].toFixed(2)} | ${row.overhead[field].delta.toFixed(2)} | ${row.overhead[field].ratio.toFixed(3)} |`,
            );
    for (const [name, runs] of Object.entries(report.rankings)) {
        lines.push("", `## ${name}`, "");
        for (const run of runs) {
            lines.push(
                `Repetition ${run.iteration + 1}, recorded ${run.recorded}, dropped ${run.dropped}, omitted ${run.omitted}.`,
                "",
                "| Site | Operation | Module (digest) | UTF-16 span | Count | Target counts | Inline frames (script, span, target) |",
                "| --- | --- | --- | --- | ---: | --- | --- |",
            );
            for (const { site, count, targets } of run.sites.slice(0, 5))
                lines.push(
                    `| ${site.id} | ${site.kind} | ${run.sources[site.script] ?? `script ${site.script}`} (${run.digests[site.script]}) | ${site.start}–${site.end} | ${count} | ${targets.map((t) => `${t.target}: ${t.count}`).join(", ")} | ${site.inline.map((f) => `${run.sources[f.script] ?? `script ${f.script}`} (${run.digests[f.script]}), ${f.start}–${f.end}, ${f.target}`).join("; ")} |`,
                );
            lines.push("");
        }
    }
    return lines.join("\n") + "\n";
}

export function hostReceipt() {
    return {
        source: process.env.NONA_DIAGNOSTIC_SOURCE,
        run: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
        environment: process.env.NONA_RUNNER_ENVIRONMENT,
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        cpu: cpus()[0]?.model ?? null,
        osRelease: release(),
        image: process.env.ImageOS ?? null,
        imageVersion: process.env.ImageVersion ?? null,
    };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const directory = resolve(process.argv[2]);
    const evidence = JSON.parse(
        readFileSync(join(directory, "raw.json"), "utf8"),
    );
    assert.deepEqual(
        readdirSync(directory)
            .filter((f) => f.endsWith(".bin"))
            .sort(),
        Object.keys(workloads)
            .flatMap((name) =>
                Array.from({ length: repetitions }, (_, i) =>
                    profileName(name, i),
                ),
            )
            .sort(),
        "Missing or extra profile files",
    );
    const report = validateEvidence(
        evidence,
        (...args) => readSnapshot(directory, ...args),
        {
            host: hostReceipt(),
            inputs: Object.fromEntries(
                Object.keys(workloads).map((name) => [
                    name,
                    inputReceipt(name, "bench/real"),
                ]),
            ),
        },
    );
    writeFileSync(join(directory, "report.json"), json(report) + "\n");
    writeFileSync(join(directory, "report.md"), markdown(report));
    console.log("Verified all paired profile evidence");
}
