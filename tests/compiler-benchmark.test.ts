import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    renameSync,
    rmSync,
    readFileSync,
    writeFileSync,
    existsSync,
    mkdirSync,
    chmodSync,
    cpSync,
} from "node:fs";
import { resolve, join, matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const moduleAt = (name: string) =>
    import(pathToFileURL(resolve("bench/compiler", name)).href);
function scratch(t: { after: (fn: () => void) => void }): string {
    mkdirSync(resolve("work"), { recursive: true });
    const dir = mkdtempSync(resolve("work/compiler-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test("comparison receipts bind both CLIs to clean exact revisions and unchanged build bytes", async (t) => {
    const {
        exactRevision,
        recordComparisonBuild,
        comparisonCompilers,
        prepareComparison,
        prepareProfiles,
        profileCompilers,
        prepareRelease,
    } = await moduleAt("prepare.mjs");
    const { validateComparisonPlan, validateObservationPlan } =
        await moduleAt("run.mjs");
    const dir = scratch(t);
    const revisions: string[] = [];
    for (const role of ["baseline", "candidate"]) {
        const root = join(dir, role),
            source = join(root, "source");
        mkdirSync(join(source, "dist/src/runtime"), { recursive: true });
        mkdirSync(join(source, "node_modules"));
        mkdirSync(join(root, "native"));
        const git = (...args: string[]) => {
            const result = spawnSync("git", ["-C", source, ...args], {
                encoding: "utf8",
            });
            assert.equal(result.status, 0, result.stderr);
            return result.stdout.trim();
        };
        writeFileSync(join(source, ".gitignore"), "dist/\nnode_modules/\n");
        writeFileSync(join(source, "compiler.js"), `// ${role}\n`);
        writeFileSync(join(source, "package-lock.json"), "{}\n");
        git("init", "-q");
        git("add", ".");
        git(
            "-c",
            "user.name=helgus",
            "-c",
            "user.email=oleg.merkulov701@gmail.com",
            "commit",
            "-qm",
            "fixture",
        );
        const sha = git("rev-parse", "HEAD");
        revisions.push(sha);
        assert.throws(
            () => exactRevision(source, sha.slice(0, 7)),
            /full revision/,
        );
        assert.throws(
            () => exactRevision(source, "0".repeat(40)),
            /exact revision/,
        );
        assert.throws(
            () => recordComparisonBuild(dir, role, sha),
            /both matching/,
        );
        writeFileSync(join(source, "dist/cli.js"), "// Node identity stub\n");
        writeFileSync(
            join(source, "dist/src/runtime/memory-diagnostics.js"),
            "// measured memory protocol\n",
        );
        writeFileSync(join(root, "native/nona"), "native identity stub\n");
        recordComparisonBuild(dir, role, sha);
        writeFileSync(join(source, "compiler.js"), "// dirty\n");
        assert.throws(() => exactRevision(source, sha), /clean/);
        writeFileSync(join(source, "compiler.js"), `// ${role}\n`);
    }
    const config = prepareComparison(dir, ...revisions);
    assert.equal(config.observation, undefined);
    assert.equal(existsSync(join(dir, "config.json")), false);
    assert.equal(config.compilers.length, 4);
    assert.deepEqual(
        config.compilers.map((c: any) => c.revision),
        [revisions[0], revisions[0], revisions[1], revisions[1]],
    );
    validateComparisonPlan(config);
    const release = prepareRelease(join(dir, ""), revisions[1]);
    validateComparisonPlan(release);
    assert.deepEqual(
        release.compilers.map((c: any) => c.name),
        ["candidate-source", "candidate-native"],
    );
    assert.deepEqual(
        release.cases.map((c: any) => c.name),
        ["hello", "filesystem", "log-processing", "commonjs", "esm"],
    );
    assert.throws(
        () => validateComparisonPlan({ ...release, repetitions: 1 }),
        /release measurement plan/,
    );
    validateObservationPlan(config);
    assert.throws(
        () => validateComparisonPlan({ ...config, observation: {} }),
        /separate/,
    );
    assert.throws(
        () =>
            validateComparisonPlan({
                ...config,
                compilers: config.compilers.map((c: any) => ({
                    ...c,
                    profile: true,
                })),
            }),
        /identity/,
    );
    assert.throws(
        () => comparisonCompilers(dir, revisions[1], revisions[0]),
        /mismatch/,
    );
    const { hashTree } = await moduleAt("fixture.mjs");
    const plain = join(dir, "baseline/source/dist");
    const diagnostic = join(dir, "diagnostic-source");
    cpSync(plain, join(diagnostic, "dist"), { recursive: true });
    mkdirSync(join(dir, "diagnostic-native"));
    writeFileSync(
        join(dir, "diagnostic-native/nona"),
        "diagnostic native identity stub",
    );
    writeFileSync(
        join(diagnostic, "dist/src/compiler-profile.js"),
        "// bound runtime\n",
    );
    const hash = (path: string) =>
        createHash("sha256").update(readFileSync(path)).digest("hex");
    const patch = {
        schemaVersion: 2,
        detailed: true,
        before: hashTree(join(plain, "src")),
        after: hashTree(join(diagnostic, "dist/src")),
        runtimeSha256: hash(join(diagnostic, "dist/src/compiler-profile.js")),
        memoryProtocol: {
            counterMode: 4,
            sourceSha256: hash(
                join(plain, "src/runtime/memory-diagnostics.js"),
            ),
        },
    };
    const patchPath = join(diagnostic, "diagnostic-patch.json");
    writeFileSync(patchPath, JSON.stringify(patch));
    const profiles = prepareProfiles(dir, revisions[0]);
    assert.equal(profiles.compilers.length, 6);
    assert.equal(profiles.comparison, undefined);
    validateComparisonPlan(profiles);
    for (const plan of [config, release, profiles]) {
        writeFileSync(
            plan.cases[0].entry,
            'console.log("hello"); // changed\n',
        );
        assert.throws(
            () => validateComparisonPlan(plan),
            /Pinned workload bytes changed: hello/,
        );
    }
    for (const altered of [
        { runtimeSha256: "foreign" },
        { memoryProtocol: { counterMode: 4, sourceSha256: "foreign" } },
        { memoryProtocol: { counterMode: 0 } },
    ]) {
        writeFileSync(patchPath, JSON.stringify({ ...patch, ...altered }));
        assert.throws(
            () => profileCompilers(dir, revisions[0]),
            /patch identity/,
        );
    }
    writeFileSync(join(dir, "candidate/native/nona"), "foreign binary");
    assert.throws(() => comparisonCompilers(dir, ...revisions), /changed/);
});

test("prepared workloads reject checksum-only sources, graph drift and noncanonical flags", async (t) => {
    const { comparisonWorkloads, verifyComparisonWorkloads, hashTree } =
        await moduleAt("fixture.mjs");
    const { validateWorkload } = await moduleAt("report.mjs");
    const dir = scratch(t);
    const cases = JSON.parse(JSON.stringify(comparisonWorkloads(dir)));
    const verify = (plan = cases) => verifyComparisonWorkloads(dir, plan);
    const [hello, fs, , commonjs, esm] = cases;
    assert.deepEqual(verify().filesystem, hashTree(fs.root));
    assert.throws(() => verify(cases.slice(1)), /complete pinned workload/);
    for (const patch of [
        { flags: ["--target", "linux-x64", "--no-runtime-cache"] },
        { entry: hello.entry },
        { cwd: hello.root },
        { oracle: hello.oracle },
        { executionArgs: ["extra"] },
        { validation: hello.validation },
    ])
        assert.throws(
            () => verify(cases.with(1, { ...fs, ...patch })),
            /Pinned workload plan changed: filesystem/,
        );

    const stdout = '{"write100MB":0,"read100MB":0,"check":104857600}\n';
    const result = { status: 0, stdout, stderr: "" };
    assert.ok(validateWorkload(result, fs.validation));
    const original = readFileSync(fs.entry);
    const stub = `process.stdout.write(${JSON.stringify(stdout)});\n`;
    writeFileSync(fs.entry, stub);
    assert.throws(verify, /Pinned workload bytes changed: filesystem/);
    assert.equal(readFileSync(fs.entry, "utf8"), stub);
    writeFileSync(fs.entry, original);

    const dependency = join(commonjs.root, "node_modules/graph-0/value.js");
    const value = readFileSync(dependency);
    writeFileSync(dependency, "module.exports=1; // same value\n");
    assert.throws(verify, /Pinned workload bytes changed: commonjs/);
    writeFileSync(dependency, value);
    writeFileSync(join(esm.root, "extra.js"), "");
    assert.throws(verify, /Pinned workload files changed: esm/);
});

test(
    "prepared workloads distinguish literal backslashes from path separators",
    { skip: process.platform === "win32" },
    async (t) => {
        const { comparisonWorkloads, verifyComparisonWorkloads } =
            await moduleAt("fixture.mjs");
        const dir = scratch(t);
        const cases = comparisonWorkloads(dir);
        const root = cases.find((c: { name: string }) => c.name === "esm").root;
        verifyComparisonWorkloads(dir, cases);
        renameSync(
            join(root, "node_modules", "esm-graph"),
            join(root, "node_modules\\esm-graph"),
        );
        assert.throws(
            () => verifyComparisonWorkloads(dir, cases),
            /Pinned workload bytes changed: esm/,
        );
    },
);

test("new pinned workloads validate semantic results, timings and both dependency graph kinds", async (t) => {
    const { comparisonWorkloads, hashTree, logScanCheck } =
        await moduleAt("fixture.mjs");
    const { validateWorkload } = await moduleAt("report.mjs");
    const dir = scratch(t);
    const a = comparisonWorkloads(join(dir, "a"));
    const b = comparisonWorkloads(join(dir, "b"));
    assert.equal(a.length, 5);
    for (let i = 0; i < a.length; i++)
        assert.equal(hashTree(a[i].root).sha256, hashTree(b[i].root).sha256);
    const fs = a.find((x: any) => x.name === "filesystem");
    assert.equal(fs.validation.check, 104857600);
    assert.match(readFileSync(fs.entry, "utf8"), /"\.\/bench_io.bin"/);
    assert.match(fs.provenance.classification, /Not reproductions/);
    assert.equal(
        fs.provenance.sourceRevision,
        "af78a57e91340618533d66db665c2099e5769c44",
    );
    const good = {
        status: 0,
        stdout: '{"write100MB":1,"read100MB":2,"check":104857600}\n',
        stderr: "",
    };
    assert.equal(validateWorkload(good, fs.validation), true);
    assert.equal(
        validateWorkload(
            { ...good, stdout: good.stdout.replace('":1,', '":17,') },
            fs.validation,
        ),
        true,
    );
    for (const stdout of [
        good.stdout.replace("104857600", "0"),
        good.stdout.replace('":1,', '":-1,'),
        good.stdout.replace('":1,', '":null,'),
        good.stdout.replace('":1,', '":1e999,'),
        good.stdout.replace(',"read100MB":2', ""),
        good.stdout.replace('"check":', '"extra":0,"check":'),
        good.stdout + "extra\n",
    ])
        assert.equal(
            validateWorkload({ ...good, stdout }, fs.validation),
            false,
            stdout,
        );
    assert.equal(
        validateWorkload({ ...good, stderr: "warning\n" }, fs.validation),
        false,
    );
    assert.equal(
        validateWorkload({ ...good, status: 1 }, fs.validation),
        false,
    );
    assert.equal(
        logScanCheck(),
        a.find((x: any) => x.name === "log-processing").validation.check,
    );
    for (const input of a.filter((x: any) => x.name !== "filesystem")) {
        const result = spawnSync(process.execPath, [input.entry], {
            encoding: "utf8",
            timeout: 10000,
            env: { ...process.env, SCALE: "1" },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
            validateWorkload(result, input.validation),
            true,
            result.stdout,
        );
    }
});

test("comparison pairs isolate all revisions and hosts; cache receipts distinguish reads from assumed hits", async () => {
    const { planAttempts, cacheReadEvidence } = await moduleAt("run.mjs");
    const plan = planAttempts(
        [
            "baseline-source",
            "baseline-native",
            "candidate-source",
            "candidate-native",
        ],
        ["hello", "filesystem", "log-processing", "commonjs", "esm"],
        [300],
        3,
    );
    assert.equal(plan.length, 120);
    assert.equal(new Set(plan.map((a: any) => a.cacheKey)).size, 60);
    for (let i = 0; i < plan.length; i += 2) {
        assert.equal(plan[i].cacheState, "empty");
        assert.deepEqual(plan[i + 1], { ...plan[i], cacheState: "retained" });
    }
    const observed = cacheReadEvidence(
        '1 read(4</cache/pair/a.bin>, ""..., 4096) = 4096\n1 read(4</cache/pair/a.bin>, "", 4096) = 0\n1 read(4</cache/pair/b.bin>, "", 4096) = -1 EIO\n1 read(4</cache/other/c.bin>, "", 4096) = 12\n1 read(4</cache/pair-extra/c.bin>, "", 4096) = 12\n',
        "/cache/pair",
    );
    assert.deepEqual(observed.cacheReadFiles, ["a.bin"]);
    assert.equal(observed.acceptedHits, null);
    assert.deepEqual(cacheReadEvidence("", "/cache/pair").cacheReadFiles, []);
    assert.equal(cacheReadEvidence(null, "/cache/pair").cacheReadFiles, null);
});

const populatedCache = {
    sha256: "c".repeat(64),
    files: [{ path: "base.bin", bytes: 42, sha256: "d".repeat(64) }],
};
const retainedCache = {
    cachePopulatedBefore: true,
    cacheBefore: populatedCache,
    cacheAfter: populatedCache,
};
const auditedCache = {
    ...retainedCache,
    cacheAudit: {
        successful: true,
        cacheUnchanged: true,
        cacheReadFiles: ["base.bin"],
        acceptedHits: null,
    },
};

test("comparison reporting separates build and execution times and rejects partial or invalid speed ratios", async () => {
    const { summarizeComparison, renderComparison } =
        await moduleAt("report.mjs");
    const config = {
        comparison: { baseline: "a", candidate: "b", cacheAudit: true },
        provenance: { scope: "new workloads" },
        cases: [{ name: "hello", targetSeconds: 0.5 }],
        repetitions: 3,
        budgets: [300],
        compilers: ["baseline", "candidate"].map((role) => ({
            name: role + "-native",
            revision: role === "baseline" ? "a" : "b",
        })),
    };
    const attempts = ["baseline", "candidate"].flatMap((role) =>
        [1, 2, 3].flatMap((repetition) =>
            ["empty", "retained"].map((cacheState) => ({
                compiler: role + "-native",
                caseName: "hello",
                cacheState,
                ...(cacheState === "retained" ? auditedCache : {}),
                timeoutSeconds: 300,
                outputSha256: (role === "baseline" ? "a" : "b").repeat(64),
                repetition,
                status: 0,
                validated: true,
                elapsedSeconds:
                    role === "baseline" ? repetition : repetition / 2,
                peakRssKiB: 100,
                execution: { status: 0, elapsedSeconds: 9, peakRssKiB: 80 },
            })),
        ),
    );
    const summary = summarizeComparison(attempts, config);
    const row = summary.rows.find(
        (r: any) => r.host === "native" && r.cacheState === "empty",
    );
    assert.equal(row.candidateOverBaseline, 0.5);
    assert.equal(row.candidate.executionMedianSeconds, 9);
    assert.equal(row.targetSeconds, 0.5);
    assert.equal(row.targetMet, false);
    assert.match(renderComparison(summary), /Baseline: a; candidate: b/);
    assert.match(renderComparison(summary), /untimed probe/);
    const { comparisonForPublication } = await moduleAt("run.mjs");
    const receipt = {
        complete: true,
        ok: true,
        inputsVerified: true,
        recorded: attempts.length,
        planned: attempts.length,
    };
    for (const incomplete of [
        undefined,
        { ...receipt, inputsVerified: false },
        { ...receipt, ok: false },
        { ...receipt, complete: false },
        { ...receipt, planned: attempts.length + 1 },
        { ...receipt, recorded: attempts.length - 1 },
    ]) {
        const withheld = comparisonForPublication(attempts, config, incomplete);
        assert.equal(withheld, null);
        assert.match(renderComparison(withheld), /ratios withheld/i);
        assert.doesNotMatch(
            renderComparison(withheld),
            /Candidate\/baseline|0\.500/,
        );
    }
    const first = attempts[0];
    assert.ok(first);
    for (const invalid of [0, -1, NaN, Infinity, undefined, "10"]) {
        for (const change of [
            { peakRssKiB: invalid },
            { execution: { ...first.execution, peakRssKiB: invalid } },
            { elapsedSeconds: invalid },
            {
                execution: {
                    ...first.execution,
                    elapsedSeconds: invalid,
                },
            },
            { execution: undefined },
        ]) {
            const bad: unknown[] = [
                { ...first, ...change },
                ...attempts.slice(1),
            ];
            assert.equal(comparisonForPublication(bad, config, receipt), null);
        }
    }
    assert.deepEqual(
        comparisonForPublication(attempts, config, receipt),
        summary,
    );
    for (const bad of [
        attempts.slice(1),
        attempts.map((a: any, i: number) =>
            i === 0 ? { ...a, timedOut: true } : a,
        ),
        attempts.map((a: any) => ({ ...a, validated: false })),
    ]) {
        const result = summarizeComparison(bad, config).rows.find(
            (r: any) => r.host === "native" && r.cacheState === "empty",
        );
        assert.equal(result.candidateOverBaseline, null);
    }
});

test("raw reports distinguish retained cache evidence from build and execution outcomes", async () => {
    const { renderReport } = await moduleAt("report.mjs");
    const { attempts, config } = await comparisonSamples();
    const { cacheAudit, ...sample } = attempts.at(-1);
    assert.match(
        renderReport([sample], config),
        /retained \(audit unavailable\)/,
    );
    const noReads = {
        ...sample,
        cacheAudit: { ...cacheAudit, cacheReadFiles: [] },
    };
    assert.match(
        renderReport([noReads], config),
        /retained \(audit failed\).*verified/,
    );
    const noEntry = {
        ...sample,
        cacheBefore: { files: [{ path: "base.bin", bytes: 0 }] },
        status: 7,
        validated: false,
    };
    assert.match(
        renderReport([noEntry], { release: {} }),
        /retained \(no cache data\).*failure 7/,
    );
    const censored = {
        ...sample,
        cachePopulatedBefore: false,
        cacheBefore: { files: [] },
        timedOut: true,
        status: null,
        validated: false,
    };
    assert.match(
        renderReport([censored], { observation: {} }),
        /retained \(empty\).*timeout \(censored\)/,
    );
});

test("incremental reports retain malformed measurement rows without inventing times", async () => {
    const { renderReport } = await moduleAt("report.mjs");
    const sample = {
        compiler: "candidate-native",
        caseName: "hello",
        cacheState: "empty",
        repetition: 1,
        timeoutSeconds: 300,
        status: 0,
        validated: true,
        peakRssKiB: 10,
    };
    for (const elapsedSeconds of [undefined, null, "1", -1, 0, NaN, Infinity]) {
        const md = renderReport([{ ...sample, elapsedSeconds }]);
        assert.match(
            md,
            /candidate-native.*hello.*— \| 10 \| invalid measurement/,
        );
    }
    assert.match(
        renderReport([{ ...sample, elapsedSeconds: 0.125 }]),
        /0\.125 \| 10 \| verified/,
    );
});

async function comparisonSamples() {
    const { planAttempts } = await moduleAt("run.mjs");
    const compilers = ["baseline", "candidate"].flatMap((role) =>
        ["source", "native"].map((host) => ({
            name: `${role}-${host}`,
            revision: role === "baseline" ? "a" : "b",
        })),
    );
    const config = {
        compilers,
        cases: [{ name: "hello" }],
        budgets: [300],
        repetitions: 3,
        comparison: { baseline: "a", candidate: "b", cacheAudit: true },
        provenance: { scope: "test" },
    };
    const attempts = planAttempts(
        compilers.map((c) => c.name),
        ["hello"],
        [300],
        3,
    ).map((a: any) => ({
        ...a,
        ...(a.cacheState === "retained" ? auditedCache : {}),
        status: 0,
        validated: true,
        outputSha256: (a.compiler.startsWith("baseline") ? "a" : "b").repeat(
            64,
        ),
        elapsedSeconds: 1,
        peakRssKiB: 100,
        execution: { status: 0, elapsedSeconds: 1, peakRssKiB: 80 },
    }));
    return { attempts, config };
}

test("retained comparisons require reads of populated cache entries in every untimed probe", async () => {
    const { comparisonForPublication } = await moduleAt("run.mjs");
    const { summarizeComparison } = await moduleAt("report.mjs");
    const { attempts, config } = await comparisonSamples();
    const publish = (samples: any[]) =>
        comparisonForPublication(samples, config, {
            complete: true,
            ok: true,
            inputsVerified: true,
            recorded: samples.length,
            planned: samples.length,
        });
    assert.ok(
        publish(attempts).rows.every((r: any) => r.candidateOverBaseline === 1),
    );
    const audit = auditedCache.cacheAudit;
    for (const change of [
        { cacheAfter: undefined },
        { cacheAfter: { files: [] } },
        {
            cacheAfter: {
                files: [{ ...populatedCache.files[0], sha256: "e".repeat(64) }],
            },
        },
        ...[[], undefined, "base.bin", [""], ["other.bin"]].map(
            (cacheReadFiles) => ({ cacheAudit: { ...audit, cacheReadFiles } }),
        ),
        { cachePopulatedBefore: false },
        { cachePopulatedBefore: undefined },
        { cacheBefore: undefined },
        { cacheBefore: { files: [] } },
        { cacheBefore: { files: [{ path: "base.bin", bytes: 0 }] } },
        { cacheAudit: undefined },
        { cacheAudit: { ...audit, successful: false } },
        { cacheAudit: { ...audit, cacheUnchanged: false } },
    ]) {
        const bad = [...attempts];
        bad[bad.length - 1] = { ...bad.at(-1), ...change };
        const row = summarizeComparison(bad, config).rows.find(
            (r: any) => r.cacheState === "retained" && r.host === "native",
        );
        assert.equal(row.candidate.valid, false);
        assert.equal(row.candidate.buildMedianSeconds, null);
        assert.equal(row.candidate.executionMedianSeconds, null);
        assert.equal(row.candidate.nativeOverSourceBuildMedian, null);
        assert.equal(row.candidateOverBaseline, null);
        assert.equal(publish(bad), null);
    }
    assert.equal(publish([]), null);
    assert.equal(
        publish(attempts.filter((a: any) => a.cacheState === "empty")),
        null,
    );
});

test("deterministic output checks reject host, repetition and cache drift within revisions only", async () => {
    const { summarizeDeterminism, summarizeComparison, renderDeterminism } =
        await moduleAt("report.mjs");
    const { attempts, config } = await comparisonSamples();
    const summarize = (samples: any[]) => summarizeDeterminism(samples, config);
    assert.equal(summarize(attempts).ok, true);
    assert.equal(summarize(attempts).groups.length, 2);
    assert.match(renderDeterminism(summarize(attempts)), /verified/);
    const valid = summarizeComparison(attempts, config);
    assert.equal(valid.rows.length, 4);
    assert.ok(valid.rows.every((r: any) => r.candidateOverBaseline === 1));
    // Every individual slot is covered, including the last retained native run.
    for (let i = 0; i < attempts.length; i++) {
        const changed = attempts.map((a: any, j: number) =>
            j === i ? { ...a, outputSha256: "c".repeat(64) } : a,
        );
        const result = summarize(changed);
        assert.equal(result.ok, false);
        assert.equal(
            result.groups.some((g: any) => g.mismatch),
            true,
        );
        assert.match(renderDeterminism(result), /FAILED/);
        assert.equal(
            summarizeComparison(changed, config).rows.every(
                (r: any) => r.candidateOverBaseline === null,
            ),
            true,
        );
    }
    for (const invalid of [
        attempts.slice(1),
        [...attempts.slice(1), attempts[1]], // Same count, duplicated identity.
        attempts.map((a: any, i: number) =>
            i === 0 ? { ...a, outputSha256: undefined } : a,
        ),
        attempts.map((a: any, i: number) =>
            i === 0 ? { ...a, timedOut: true } : a,
        ),
        attempts.map((a: any, i: number) =>
            i === 0 ? { ...a, validated: false } : a,
        ),
    ]) {
        assert.equal(summarize(invalid).ok, false);
        assert.match(renderDeterminism(summarize(invalid)), /unestablished/);
    }
    assert.equal(summarize([]).ok, false);
});

test(
    "Linux benchmark completion fails byte drift even when every executable agrees with Node",
    { skip: process.platform !== "linux" },
    async (t) => {
        const { runSuite } = await moduleAt("run.mjs");
        const dir = scratch(t);
        const input = join(dir, "input"),
            compilerRoot = join(dir, "compiler");
        mkdirSync(input);
        mkdirSync(compilerRoot);
        const entry = join(input, "main.cjs"),
            driver = join(compilerRoot, "driver.mjs");
        writeFileSync(entry, "console.log('ok');\n");
        writeFileSync(
            driver,
            `import {writeFileSync,chmodSync} from 'node:fs';
        const output=process.argv[process.argv.indexOf('-o')+1];
        writeFileSync(output, '#!/bin/sh\\nprintf "ok\\\\n"\\n# '+process.argv[2]+'\\n');chmodSync(output,0o755);`,
        );
        for (const drift of [false, true]) {
            const out = join(dir, drift ? "drift" : "stable");
            const config = {
                compilers: ["source", "native"].map((host) => ({
                    name: host,
                    revision: "same-revision",
                    kind: "test",
                    hashRoot: compilerRoot,
                    command: [
                        process.execPath,
                        driver,
                        drift ? host : "stable",
                    ],
                })),
                cases: [
                    {
                        name: "hello",
                        root: input,
                        cwd: input,
                        entry,
                        oracle: [process.execPath, entry],
                    },
                ],
                budgets: [5],
                repetitions: 2,
            };
            const result = await runSuite(config, out);
            assert.equal(
                result.attempts.every((a: any) => a.validated),
                true,
            );
            assert.equal(result.ok, !drift);
            const completion = JSON.parse(
                readFileSync(join(out, "completion.json"), "utf8"),
            );
            const identity = JSON.parse(
                readFileSync(join(out, "determinism.json"), "utf8"),
            );
            assert.equal(completion.complete, true);
            assert.equal(completion.deterministicOutput, !drift);
            assert.equal(identity.groups[0].mismatch, drift);
        }
    },
);

async function releaseSamples() {
    const { planAttempts } = await moduleAt("run.mjs");
    const compilers = ["source", "native"].map((host) => ({
        name: `candidate-${host}`,
        host,
        revision: "a",
    }));
    const cases = [
        { name: "hello", targetSeconds: 0.5 },
        { name: "filesystem", targetSeconds: 5 },
        { name: "log-processing", targetSeconds: 5 },
        { name: "commonjs" },
        { name: "esm" },
    ];
    const config = {
        release: { revision: "a" },
        provenance: { scope: "new pinned inputs" },
        compilers,
        cases,
        budgets: [300],
        repetitions: 3,
    };
    const attempts = planAttempts(
        compilers.map((c: any) => c.name),
        cases.map((c: any) => c.name),
        [300],
        3,
    ).map((a: any) => ({
        ...a,
        ...(a.cacheState === "retained" ? retainedCache : {}),
        status: 0,
        validated: true,
        outputSha256: "a".repeat(64),
        elapsedSeconds:
            a.cacheState === "retained"
                ? 0.1
                : a.caseName === "hello"
                  ? 0.5
                  : a.caseName === "filesystem"
                    ? 4
                    : 6,
        peakRssKiB: a.repetition * 100,
        execution: { status: 0, peakRssKiB: 40, elapsedSeconds: 0.001 },
    }));
    const identities = {
        compilerHashes: { test: "compiler" },
        inputHashes: { test: "input" },
    };
    return { attempts, config, identities };
}

test("release compiler reporting retains provenance, RSS, cache separation and strict cold target progress", async () => {
    const { summarizeRelease, renderRelease } = await moduleAt("report.mjs");
    const { attempts, config, identities } = await releaseSamples();
    const report = summarizeRelease(attempts, config, identities);
    assert.equal(report.ok, true);
    assert.equal(attempts.length, 60);
    assert.equal(report.rows.length, 20);
    assert.deepEqual(report.identities, identities);
    const targets = report.rows.filter((r: any) => r.targetSeconds !== null);
    assert.deepEqual(
        targets.map((r: any) => r.targetMet),
        [false, true, false],
    );
    assert.deepEqual(
        targets.map((r: any) => r.targetRatio),
        [1, 0.8, 1.2],
    );
    assert.equal(
        report.rows.every((r: any) => r.peakRssKiB === 300),
        true,
    );
    assert.equal(
        report.rows
            .filter((r: any) => r.cacheState === "retained")
            .every(
                (r: any) =>
                    r.buildMedianSeconds === 0.1 && r.targetSeconds === null,
            ),
        true,
    );
    assert.match(renderRelease(report), /unidentified original applications/);
    assert.match(renderRelease(report), /do not audit reads/);
    assert.match(renderRelease(null), /targets withheld/i);
    assert.doesNotMatch(renderRelease(null), /\bmet\b|\bmissed\b/);
    for (const bad of [
        [],
        attempts.slice(1),
        [...attempts.slice(1), attempts[1]],
        attempts.map((a: any) => ({ ...a, timedOut: true })),
        attempts.map((a: any) => ({ ...a, validated: false })),
        attempts.map((a: any) => ({ ...a, peakRssKiB: 0 })),
        attempts.map((a: any) => ({ ...a, elapsedSeconds: NaN })),
        attempts.map((a: any) => ({ ...a, execution: undefined })),
        attempts.map((a: any) => ({
            ...a,
            execution: { ...a.execution, peakRssKiB: 0 },
        })),
        attempts.map((a: any) => ({
            ...a,
            execution: { ...a.execution, elapsedSeconds: Infinity },
        })),
    ]) {
        const invalid = summarizeRelease(bad, config, identities);
        assert.equal(invalid.ok, false);
        assert.match(renderRelease(invalid), /targets withheld/i);
    }
});

test("release rows require populated retained caches without comparison probes", async () => {
    const { summarizeRelease, renderRelease } = await moduleAt("report.mjs");
    const { attempts, config, identities } = await releaseSamples();
    for (const change of [
        { cachePopulatedBefore: false },
        { cachePopulatedBefore: undefined },
        { cacheBefore: undefined },
        { cacheBefore: { files: [] } },
        { cacheBefore: { files: [{ path: "base.bin", bytes: 0 }] } },
        { cacheBefore: { files: [{ path: "leftover.tmp", bytes: 42 }] } },
        { execution: { ...attempts[1].execution, status: 1 } },
    ]) {
        const bad = [...attempts];
        bad[1] = { ...bad[1], ...change };
        const report = summarizeRelease(bad, config, identities);
        assert.equal(report.ok, false);
        assert.equal(report.rows[1].valid, false);
        assert.equal(report.rows[1].buildMedianSeconds, null);
        assert.equal(report.rows[1].peakRssKiB, null);
        assert.match(renderRelease(report), /targets withheld/i);
    }
});

test("release rows cannot borrow a valid revision group for empty or incomplete samples", async () => {
    const { summarizeRelease } = await moduleAt("report.mjs");
    const { attempts, config, identities } = await releaseSamples();
    const extra = { ...config.compilers[0], name: "profile", profile: true };
    for (const count of [0, 1]) {
        const report = summarizeRelease(
            [
                ...attempts,
                ...attempts.slice(0, count).map((a: any) => ({
                    ...a,
                    compiler: extra.name,
                })),
            ],
            { ...config, compilers: [...config.compilers, extra] },
            identities,
        );
        assert.equal(report.ok, false);
        assert.equal(report.rows[4].buildMedianSeconds, null);
        assert.equal(report.rows[4].peakRssKiB, null);
    }
});

test(
    "Linux cache audit records actual positive reads with the real strace format",
    { skip: process.platform !== "linux" },
    async (t) => {
        if (spawnSync("strace", ["--version"]).status !== 0)
            return t.skip("strace is installed by the hosted comparison job");
        const { measureAttempt, controlledEnvironment, cacheReadEvidence } =
            await moduleAt("run.mjs");
        const { hashTree } = await moduleAt("fixture.mjs");
        const dir = scratch(t),
            cache = join(dir, "cache"),
            trace = join(dir, "reads.strace");
        mkdirSync(cache);
        mkdirSync(join(dir, "home/tmp"), { recursive: true });
        writeFileSync(join(cache, "base.bin"), "cache bytes");
        const before = hashTree(cache).sha256;
        const result = await measureAttempt({
            directory: join(dir, "probe"),
            command: [
                "strace",
                "-f",
                "-yy",
                "-s",
                "0",
                "-e",
                "trace=openat,read,close",
                "-o",
                trace,
                process.execPath,
                "--input-type=module",
                "-e",
                "import {readFileSync} from 'node:fs';readFileSync(process.argv[1]);",
                join(cache, "base.bin"),
            ],
            cwd: dir,
            env: controlledEnvironment(cache, join(dir, "home")),
            timeoutSeconds: 10,
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.cleanupComplete, true);
        assert.deepEqual(
            cacheReadEvidence(readFileSync(trace, "utf8"), cache)
                .cacheReadFiles,
            ["base.bin"],
        );
        assert.equal(hashTree(cache).sha256, before);
    },
);

test("pg fixture preserves the supplied #672 source and lock bytes without installing packages", async (t) => {
    const { copyPgFixture, verifyPgFixture, pgFixtureProvenance } =
        await moduleAt("fixture.mjs");
    const dir = join(scratch(t), "pg-load");
    copyPgFixture(dir);
    verifyPgFixture(dir);
    assert.equal(
        pgFixtureProvenance.sourceRevision,
        "1565680f4c628ab54c974e06fe559683f721234f",
    );
    const lock = JSON.parse(
        readFileSync(join(dir, "package-lock.json"), "utf8"),
    );
    assert.equal(lock.packages["node_modules/pg"].version, "8.16.3");
    assert.equal(
        lock.packages["node_modules/pg-copy-streams"].version,
        "7.0.0",
    );
    for (const name of Object.keys(pgFixtureProvenance.files))
        assert.deepEqual(
            readFileSync(join(dir, name)),
            readFileSync(resolve("bench/compiler/fixtures/pg-load", name)),
        );
    assert.equal(existsSync(join(dir, "node_modules")), false);
    assert.throws(() => copyPgFixture(dir), /fresh/);
    writeFileSync(join(dir, "package-lock.json"), JSON.stringify(lock));
    assert.throws(() => verifyPgFixture(dir), /bytes changed: package-lock/);
});

test("pg plans are separate and bounded while the original 96-attempt synthetic plan stays strict", async (t) => {
    const { prepare } = await moduleAt("prepare.mjs");
    const { planAttempts, validateObservationPlan } = await moduleAt("run.mjs");
    const dir = scratch(t);
    mkdirSync(join(dir, "release-source/dist"), { recursive: true });
    mkdirSync(join(dir, "release-tools"));
    mkdirSync(join(dir, "diagnostic-source"));
    writeFileSync(
        join(dir, "release-source/dist/cli.js"),
        "// identity stub\n",
    );
    writeFileSync(join(dir, "release-tools/nona"), "identity stub");
    writeFileSync(
        join(dir, "diagnostic-source/diagnostic-patch.json"),
        JSON.stringify({
            before: { sha256: "before" },
            after: { sha256: "after" },
        }),
    );
    const synthetic = prepare(dir, { long: true, diagnostics: true });
    const count = (c: any) =>
        planAttempts(
            c.compilers.map((x: any) => x.name),
            c.cases.map((x: any) => x.name),
            c.budgets,
            c.repetitions,
        ).length;
    assert.equal(count(synthetic), 96);
    assert.equal(synthetic.observation, undefined);
    assert.deepEqual(
        synthetic.cases.map((c: any) => c.expectedStdout),
        ["graph 8 95\n", "graph 256 34691\n"],
    );
    const originalPlan = readFileSync(join(dir, "config.json"));
    const pg = prepare(dir, { pgLoad: true, diagnostics: true });
    assert.equal(count(pg), 48);
    assert.deepEqual(readFileSync(join(dir, "config.json")), originalPlan);
    assert.deepEqual(pg.budgets, [90, 300]);
    assert.equal(pg.repetitions, 2);
    assert.equal(pg.cases.length, 1);
    assert.equal(pg.cases[0].entry, join(dir, "inputs/pg-load/load.cjs"));
    assert.deepEqual(pg.cases[0].oracle, [process.execPath, pg.cases[0].entry]);
    assert.deepEqual(pg.cases[0].flags, ["--target", "linux-x64"]);
    assert.equal(
        pg.cases[0].expectedStdout,
        "PASS load dns pg.Client pg-copy-streams.from\n",
    );
    assert.deepEqual(pg.compilers, synthetic.compilers);
    assert.equal(count({ ...pg, compilers: pg.compilers.slice(0, 2) }), 16);
    validateObservationPlan(pg);
    assert.throws(
        () =>
            validateObservationPlan({
                ...synthetic,
                observation: pg.observation,
            }),
        /pinned pg\/release plan/,
    );
    for (const patch of [
        { entry: join(dir, "inputs/pg-load/node_modules/pg/lib/index.js") },
        { oracle: [process.execPath, "-e", "console.log('PASS')"] },
        { flags: ["--target", "linux-x64", "--no-runtime-cache"] },
        { executionArgs: ["adapted-entry"] },
    ])
        assert.throws(
            () =>
                validateObservationPlan({
                    ...pg,
                    cases: [{ ...pg.cases[0], ...patch }],
                }),
            /pinned pg\/release plan/,
        );
    assert.throws(
        () =>
            validateObservationPlan({
                ...pg,
                compilers: pg.compilers.map((c: any) => ({
                    ...c,
                    revision: "current-development",
                })),
            }),
        /pinned pg\/release plan/,
    );
});

test("compiler workflow excludes Markdown last without excluding mixed code changes", () => {
    const workflow = readFileSync(
        resolve(".github/workflows/compiler-benchmark.yml"),
        "utf8",
    );
    const section = workflow.match(
        /        paths:\r?\n([\s\S]*?)    workflow_dispatch:/,
    );
    assert.ok(section);
    const paths = section[1]!
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line.trim().slice(2))) as string[];
    assert.equal(paths.at(-1), "!**/*.md");
    const included = (file: string) =>
        paths.reduce(
            (match, pattern) =>
                matchesGlob(file, pattern.replace(/^!/, ""))
                    ? !pattern.startsWith("!")
                    : match,
            false,
        );
    const pr = (files: string[]) => files.some(included);
    assert.equal(
        pr(["bench/compiler/baselines/2026-11-28-commonjs.md"]),
        false,
    );
    assert.equal(pr(["bench/compiler/fixtures/pg-load/README.md"]), false);
    assert.equal(pr(["docs/compiler-performance.md"]), false);
    assert.equal(
        pr(["bench/compiler/prepare.mjs", "bench/compiler/README.md"]),
        true,
    );
    assert.equal(
        pr(["bench/compiler/fixtures/pg-load/package-lock.json"]),
        true,
    );
    assert.equal(pr([".github/workflows/compiler-benchmark.yml"]), true);
});

test("historical pg error agreement stays distinct from Node equivalence and synthetic acceptance", async () => {
    const {
        compareResults,
        acceptableAttempt,
        sameObservedResult,
        summarizePgObservation,
        renderPgObservation,
        overheadReports,
    } = await moduleAt("report.mjs");
    const execution = {
        status: 1,
        signal: null,
        timedOut: false,
        cleanupComplete: true,
        stdout: "",
        stderr: "Error: Cannot find module 'dns'\nRequire stack:\n- /input/load.cjs\n",
    };
    const base = {
        status: 0,
        signal: null,
        timedOut: false,
        cleanupComplete: true,
        caseName: "pg-load",
        timeoutSeconds: 90,
        repetition: 1,
        cacheState: "empty",
        outputExists: true,
        validated: false,
        execution,
    };
    const native = { ...base, compiler: "release-native", elapsedSeconds: 60 };
    const source = { ...base, compiler: "release-source", elapsedSeconds: 6 };
    const pairs = [["release-native", "release-source"]];
    const summarize = (a: any = native, b: any = source) =>
        summarizePgObservation([a, b], pairs);
    assert.equal(compareResults(execution, execution), false);
    assert.equal(acceptableAttempt(native), false);
    assert.equal(sameObservedResult(execution, execution), true);
    const pgPair = [native, { ...native, compiler: "off", elapsedSeconds: 90 }];
    const compilers = [{ name: "off", baseline: native.compiler }];
    const synthetic = overheadReports(pgPair, { compilers });
    assert.equal(synthetic.overheads[0].ratio, null);
    const observed = overheadReports(pgPair, { compilers, observation: {} });
    assert.equal(observed.overheads[0].ratio, 1.5);
    assert.match(observed.overheads[0].basis, /observed output agreement/);
    const result = summarize();
    assert.equal(result.evidenceOk, true);
    assert.equal(result.nodeEquivalent, false);
    assert.equal(result.pairs[0].outputsAgree, true);
    assert.equal(result.pairs[0].nativeOverSourceBuildElapsed, 10);
    assert.match(result.pairs[0].classification, /both diverge from Node/);
    const md = renderPgObservation(
        [native, source],
        {
            "pg-load": {
                ...execution,
                status: 0,
                stdout: "PASS load dns pg.Client pg-copy-streams.from\n",
                stderr: "",
            },
        },
        result,
    );
    assert.match(md, /Node equivalence: false/);
    assert.match(md, /"status": 1/);
    assert.ok(md.includes(JSON.stringify(execution.stderr)));
    assert.match(md, /Node oracle pg-load/);
    const withFrames = {
        ...execution,
        stderr: execution.stderr + "    at require (/input/load.cjs:2:13)\n",
    };
    assert.equal(
        summarize(
            { ...native, execution: withFrames },
            { ...source, execution: withFrames },
        ).evidenceOk,
        true,
    );
    // No path rewriting, byte normalization, success override or broad error allowlist.
    for (const patch of [
        { stderr: execution.stderr.replace("/input/", "/different/") },
        { stderr: execution.stderr + "Error: unrelated failure\n" },
        { stderrSha256: "different raw bytes" },
        { status: 2 },
        { stdout: "unexpected" },
        { signal: "SIGKILL" },
        { timedOut: true },
        { cleanupComplete: false },
        { interrupted: [15] },
        { error: "supervisor failed" },
    ])
        assert.equal(
            summarize(native, {
                ...source,
                execution: { ...execution, ...patch },
            }).evidenceOk,
            false,
        );
    const other = { ...execution, stderr: "Error: unrelated failure\n" };
    assert.equal(
        summarize(
            { ...native, execution: other },
            { ...source, execution: other },
        ).evidenceOk,
        false,
    );
    assert.equal(summarizePgObservation([native], pairs).evidenceOk, false);
    const timeout = {
        ...source,
        timedOut: true,
        status: null,
        outputExists: false,
        execution: undefined,
    };
    const censored = summarize(native, timeout);
    assert.equal(censored.evidenceOk, true);
    assert.equal(censored.nodeEquivalent, false);
    assert.equal(censored.pairs[0].outputsAgree, false);
    assert.equal(censored.pairs[0].nativeOverSourceBuildElapsed, null);
    assert.equal(
        summarize(native, { ...timeout, cleanupComplete: false }).evidenceOk,
        false,
    );
    const good = {
        ...execution,
        status: 0,
        stdout: "PASS load dns pg.Client pg-copy-streams.from\n",
        stderr: "",
    };
    const equivalent = summarize(
        { ...native, validated: true, execution: good },
        { ...source, validated: true, execution: good },
    );
    assert.equal(equivalent.evidenceOk, true);
    assert.equal(equivalent.nodeEquivalent, true);
});

test("CommonJS graph is location-independent, deterministic, and checks shared modules and cycles", async (t) => {
    const { generateFixture } = await moduleAt("fixture.mjs");
    const dir = scratch(t);
    const a = generateFixture(join(dir, "a"), 4);
    const b = generateFixture(join(dir, "b"), 4);
    assert.equal(a.sha256, b.sha256);
    assert.equal(a.packages, 4);
    const run = spawnSync(process.execPath, [a.entry], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    // Four packages contribute 1+2+3+4, shared value 7 each, cycle value 3.
    assert.equal(run.stdout, "graph 4 41\n");
    writeFileSync(join(dir, "a", "obsolete.js"), "stale");
    assert.throws(() => generateFixture(join(dir, "a"), 4), /empty|exists/);
    assert.throws(() => generateFixture(join(dir, "invalid"), 0), /size/);
});

test("small CommonJS and ES module graph executables agree with the Node oracle", async (t) => {
    const { generateFixture, generateEsmFixture } =
        await moduleAt("fixture.mjs");
    const { compile } = await import(
        pathToFileURL(resolve("dist/src/compiler.js")).href
    );
    const dir = scratch(t);
    const target = `${process.platform === "win32" ? "win32" : "linux"}-x64`;
    if (
        !["win32", "linux"].includes(process.platform) ||
        process.arch !== "x64"
    )
        return t.skip("x64 reference smoke");
    for (const [name, fixture] of [
        ["commonjs", generateFixture(join(dir, "commonjs"), 4)],
        ["esm", generateEsmFixture(join(dir, "esm"))],
    ]) {
        const result = compile(readFileSync(fixture.entry, "utf8"), {
            fileName: fixture.entry,
            target,
            module: name === "esm",
        });
        assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
        // Keep extensionless Linux executables out of the fixture directories.
        const output = join(
            dir,
            name + "-native" + (process.platform === "win32" ? ".exe" : ""),
        );
        writeFileSync(output, result.image);
        chmodSync(output, 0o755);
        const native = spawnSync(output, [], {
            encoding: "utf8",
            timeout: 10000,
        });
        assert.equal(native.status, 0, native.stderr);
        assert.equal(native.stdout, fixture.expectedStdout);
    }
});

test("cache plans retain only one compiler/case/budget's repeated cache and isolate cold attempts", async () => {
    const { planAttempts, controlledEnvironment } = await moduleAt("run.mjs");
    const attempts = planAttempts(
        ["native", "source"],
        ["a", "b"],
        [90, 300],
        2,
    );
    assert.equal(attempts.length, 32);
    assert.throws(() => planAttempts([], ["a"], [90], 1), /plan/);
    assert.throws(() => planAttempts(["native"], [], [90], 1), /plan/);
    assert.throws(() => planAttempts(["native"], ["a"], [90, 90], 1), /plan/);
    const cold = attempts.filter((a: any) => a.cacheState === "empty");
    assert.equal(new Set(cold.map((a: any) => a.cacheKey)).size, 16);
    for (const a of attempts.filter((a: any) => a.cacheState === "retained")) {
        const seed = cold.find((b: any) => b.cacheKey === a.cacheKey);
        assert.ok(seed);
        assert.equal(seed.compiler, a.compiler);
        assert.equal(seed.caseName, a.caseName);
        assert.equal(seed.timeoutSeconds, a.timeoutSeconds);
    }
    const env = controlledEnvironment("cache", "home", {
        PATH: "tools",
        NONA_CACHE: "0",
        NODE_OPTIONS: "--inspect",
        NONA_PROFILE: "leak",
    });
    assert.equal(env.NONA_CACHE_DIR, "cache");
    assert.equal(env.NONA_CACHE, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    assert.equal(env.NONA_PROFILE, undefined);
    assert.equal(env.PATH, "tools");
});

test("reports keep failures/timeouts/mismatches out of successful timing and overhead ratios", async () => {
    const { successful, compareResults, overhead } =
        await moduleAt("report.mjs");
    const good = {
        status: 0,
        signal: null,
        timedOut: false,
        stdout: "ok\n",
        stderr: "",
    };
    assert.equal(successful(good), true);
    for (const patch of [
        { status: 1 },
        { signal: "SIGKILL" },
        { timedOut: true },
        { error: "spawn failed" },
        { cleanupComplete: false },
    ]) {
        assert.equal(successful({ ...good, ...patch }), false);
        assert.equal(compareResults({ ...good, ...patch }, good), false);
    }
    assert.equal(compareResults(good, good), true);
    assert.equal(compareResults({ ...good, stdout: "ok" }, good), false);
    assert.equal(
        compareResults(
            { ...good, stdoutSha256: "invalid-byte-1" },
            { ...good, stdoutSha256: "invalid-byte-2" },
        ),
        false,
    );
    assert.equal(overhead(100, 125), 1.25);
    assert.equal(overhead(0, 125), null);
});

test("a censored final timeout cannot hide incomplete cleanup or interruption", async () => {
    const { acceptableAttempt } = await moduleAt("report.mjs");
    const timeout = {
        timedOut: true,
        status: null,
        signal: "SIGTERM",
        error: null,
        cleanupComplete: true,
        interrupted: [],
        validated: false,
    };
    assert.equal(acceptableAttempt(timeout), true);
    for (const patch of [
        { cleanupComplete: false },
        { error: "cleanup failed" },
        { interrupted: [15] },
        { execution: { interrupted: [15] } },
        { execution: { cleanupComplete: false } },
    ])
        assert.equal(acceptableAttempt({ ...timeout, ...patch }), false);
    assert.equal(acceptableAttempt({ status: 0, validated: true }), true);
    assert.equal(acceptableAttempt({ status: 7, validated: true }), false);
});

test("trace accounting subtracts nested intervals, retains open phases and flags truncated tails", async () => {
    const { summarizeTrace } = await moduleAt("report.mjs");
    const result = summarizeTrace(
        [
            { event: "begin", id: 1, parent: 0, phase: "graph", ms: 0 },
            { event: "begin", id: 2, parent: 1, phase: "parse", ms: 2 },
            { event: "end", id: 2, ms: 5 },
            { event: "end", id: 1, ms: 10 },
            { event: "begin", id: 3, parent: 0, phase: "link", ms: 11 },
        ]
            .map((e) => JSON.stringify(e))
            .join("\n") + '\n{"event":',
    );
    assert.deepEqual(result.phases.graph, {
        calls: 1,
        inclusiveMs: 10,
        exclusiveMs: 7,
    });
    assert.deepEqual(result.phases.parse, {
        calls: 1,
        inclusiveMs: 3,
        exclusiveMs: 3,
    });
    assert.equal(result.open[0].phase, "link");
    assert.equal(result.truncatedTail, true);
    assert.throws(() => summarizeTrace("{bad}\n{}\n"), /trace/);
});

test("diagnostic instrumentation preserves returns and thrown errors, and is opt-in", async (t) => {
    const { instrumentSource } = await moduleAt("instrument.mjs");
    const dir = scratch(t);
    const runtime = pathToFileURL(
        resolve("bench/compiler/profile-runtime.mjs"),
    ).href;
    const original =
        'export function parse(x) { if(x < 0) throw new Error("negative"); return x+1; }';
    const patched = instrumentSource(
        original,
        "sample.js",
        { parse: "parsing" },
        runtime,
    );
    assert.equal(patched.hooks, 1);
    assert.throws(
        () =>
            instrumentSource(
                original,
                "sample.js",
                { missing: "parse" },
                runtime,
            ),
        /missing/,
    );
    writeFileSync(join(dir, "sample.mjs"), patched.source);
    const trace = join(dir, "trace.jsonl");
    const entry = join(dir, "entry.mjs");
    writeFileSync(
        entry,
        'import {parse} from "./sample.mjs"; console.log(parse(4)); try {parse(-1)} catch(e) {console.log(e.message)}',
    );
    for (const enabled of [false, true]) {
        const run = spawnSync(process.execPath, [entry], {
            encoding: "utf8",
            env: { ...process.env, NONA_PROFILE: enabled ? trace : "" },
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, "5\nnegative\n");
        assert.equal(existsSync(trace), enabled);
    }
    const events = readFileSync(trace, "utf8")
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
    assert.deepEqual(
        events.map((e) => e.event),
        ["begin", "end", "begin", "end"],
    );
});

test("instrumented cache fingerprint remains replaceable by the native bootstrap", async (t) => {
    const { instrumentSource } = await moduleAt("instrument.mjs");
    const dir = scratch(t);
    const runtime = pathToFileURL(
        resolve("bench/compiler/profile-runtime.mjs"),
    ).href;
    const original =
        'function compilerFingerprint() {\n    return "source-files";\n}\nconsole.log(compilerFingerprint());';
    const patched = instrumentSource(
        original,
        "cache.js",
        { compilerFingerprint: "cache-fingerprint" },
        runtime,
    );
    // Consumer contract: the matching release bootstrap uses this exact
    // unindented closing-brace boundary when embedding its native fingerprint.
    const prepared = patched.source.replace(
        /function compilerFingerprint\(\) \{[\s\S]*?\r?\n\}/,
        'function compilerFingerprint(){return "embedded";}',
    );
    const path = join(dir, "prepared.mjs");
    writeFileSync(path, prepared);
    const run = spawnSync(process.execPath, [path], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "embedded\n");
});

test(
    "Linux supervisor preserves success, failure, timeout output and reaps a descendant",
    { skip: process.platform !== "linux" },
    async (t) => {
        const { measureAttempt } = await moduleAt("run.mjs");
        const dir = scratch(t);
        for (const [name, script, timeout, status, timedOut] of [
            ["ok", 'console.log("ok")', 5, 0, false],
            ["fail", 'console.error("failure");process.exit(7)', 5, 7, false],
            ["signal", 'process.kill(process.pid,"SIGTERM")', 5, null, false],
            [
                "timeout",
                'console.log("partial");setInterval(()=>{},1000)',
                0.2,
                null,
                true,
            ],
        ] as const) {
            const r = await measureAttempt({
                directory: join(dir, name),
                command: [process.execPath, "-e", script],
                cwd: dir,
                env: process.env,
                timeoutSeconds: timeout,
            });
            assert.equal(r.status, status);
            assert.equal(r.timedOut, timedOut);
            assert.equal(r.cleanupComplete, true);
            assert.ok(r.peakRssKiB > 0);
            assert.ok(r.elapsedSeconds > 0);
            assert.equal(existsSync(join(dir, name, "started.json")), true);
            if (timedOut) assert.equal(r.stdout, "partial\n");
            if (name === "signal") assert.equal(r.signal, "SIGTERM");
        }
        const missing = await measureAttempt({
            directory: join(dir, "missing-command"),
            command: [join(dir, "does-not-exist")],
            cwd: dir,
            env: process.env,
            timeoutSeconds: 1,
        });
        assert.equal(missing.status, null);
        assert.match(missing.error, /FileNotFoundError/);
        assert.equal(missing.timedOut, false);
        const pidFile = join(dir, "child.pid");
        const script = `import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs'; const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setInterval(()=>{},1000);`;
        const r = await measureAttempt({
            directory: join(dir, "tree"),
            command: [process.execPath, "--input-type=module", "-e", script],
            cwd: dir,
            env: process.env,
            timeoutSeconds: 0.5,
        });
        assert.equal(r.timedOut, true);
        const pid = Number(readFileSync(pidFile, "utf8"));
        assert.throws(() => process.kill(pid, 0), /ESRCH/);
        // setsid descendants cannot escape cleanup by leaving the leader's group.
        const detached = script.replace(
            "{stdio:'inherit'}",
            "{stdio:'inherit',detached:true}",
        );
        const detachedRun = await measureAttempt({
            directory: join(dir, "detached"),
            command: [process.execPath, "--input-type=module", "-e", detached],
            cwd: dir,
            env: process.env,
            timeoutSeconds: 0.5,
        });
        assert.equal(detachedRun.timedOut, true);
        assert.equal(detachedRun.cleanupComplete, true);
        const detachedPid = Number(readFileSync(pidFile, "utf8"));
        assert.throws(() => process.kill(detachedPid, 0), /ESRCH/);
    },
);

test(
    "Linux suite isolates real caches and never executes stale output after failure or timeout",
    { skip: process.platform !== "linux" },
    async (t) => {
        const { runSuite } = await moduleAt("run.mjs");
        const dir = scratch(t);
        const compiler = join(dir, "compiler");
        const input = join(dir, "input");
        mkdirSync(compiler);
        mkdirSync(input);
        const entry = join(input, "main.cjs");
        writeFileSync(entry, 'console.log("oracle");\n');
        const script = join(compiler, "cli.mjs");
        writeFileSync(
            script,
            `import {existsSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';import {join} from 'node:path';
const args=process.argv.slice(2),cache=process.env.NONA_CACHE_DIR,marker=join(cache,'marker');
if(existsSync(marker)){if(args[0]==='timeout')setInterval(()=>{},1000);else process.exit(7)}
else {mkdirSync(cache,{recursive:true});writeFileSync(marker,'warm');const out=args[args.indexOf('-o')+1];writeFileSync(out,'#!/usr/bin/env node\\n'+readFileSync(args[args.indexOf('build')+1],'utf8'),{mode:0o755})}`,
        );
        const result = await runSuite(
            {
                compilers: ["failure", "timeout"].map((name) => ({
                    name,
                    command: [process.execPath, script, name],
                    hashRoot: compiler,
                    kind: "test-control",
                })),
                cases: [
                    {
                        name: "input",
                        root: input,
                        cwd: input,
                        entry,
                        oracle: [process.execPath, entry],
                    },
                ],
                budgets: [0.3],
                repetitions: 1,
            },
            join(dir, "results"),
        );
        assert.equal(result.complete, true);
        assert.equal(result.ok, false);
        assert.equal(result.attempts.length, 4);
        const cold = result.attempts.filter(
            (a: any) => a.cacheState === "empty",
        );
        assert.equal(
            cold.every(
                (a: any) =>
                    a.validated &&
                    a.cacheBefore.files.length === 0 &&
                    a.cacheAfter.files.length === 1,
            ),
            true,
        );
        const warm = result.attempts.filter(
            (a: any) => a.cacheState === "retained",
        );
        assert.equal(
            warm.every(
                (a: any) =>
                    !a.validated &&
                    !a.outputExists &&
                    !a.execution &&
                    a.cacheBefore.files.length === 1,
            ),
            true,
        );
        assert.equal(warm.find((a: any) => a.compiler === "failure").status, 7);
        assert.equal(
            warm.find((a: any) => a.compiler === "timeout").timedOut,
            true,
        );
        await assert.rejects(() => runSuite({}, join(dir, "results")), /fresh/);
    },
);

test(
    "Linux suite stops when executable validation is interrupted",
    { skip: process.platform !== "linux" },
    async (t) => {
        const { runSuite } = await moduleAt("run.mjs");
        const dir = scratch(t);
        const compiler = join(dir, "compiler"),
            input = join(dir, "input");
        mkdirSync(compiler);
        mkdirSync(input);
        const entry = join(input, "main.cjs");
        writeFileSync(entry, 'console.log("oracle");\n');
        const script = join(compiler, "cli.mjs");
        writeFileSync(
            script,
            `import {writeFileSync} from 'node:fs';const a=process.argv.slice(2);writeFileSync(a[a.indexOf('-o')+1],'#!/usr/bin/env node\\nprocess.kill(process.ppid,"SIGTERM");setInterval(()=>{},1000)',{mode:0o755});`,
        );
        const result = await runSuite(
            {
                compilers: [
                    {
                        name: "control",
                        command: [process.execPath, script],
                        hashRoot: compiler,
                    },
                ],
                cases: [
                    {
                        name: "input",
                        root: input,
                        cwd: input,
                        entry,
                        oracle: [process.execPath, entry],
                    },
                ],
                budgets: [3],
                repetitions: 1,
            },
            join(dir, "results"),
        );
        assert.equal(result.complete, false);
        assert.equal(result.attempts.length, 1);
        assert.equal(result.attempts[0].execution.interrupted.length, 1);
    },
);

test("diagnostic spans buffer writes and subtract cumulative nested memory without resetting parents", async () => {
    const { createProfiler } = await moduleAt("profile-runtime.mjs");
    const { summarizeTrace, renderProfile } = await moduleAt("report.mjs");
    let ms = 0,
        allocated = 0,
        live = 100,
        collections = 0;
    const chunks: string[] = [];
    const p = createProfiler({
        enabled: () => true,
        clock: () => ms,
        snapshot: () => ({
            kind: "native-cumulative",
            counters: {
                managedRequestedBytes: allocated,
                gcCollections: collections,
            },
            gauges: { managedAccountedBytes: live },
        }),
        write: (chunk: string) => chunks.push(chunk),
    });
    const fn = {
        id: "js.fn.1",
        name: "f",
        origin: { script: "/src/a.js", start: 7 },
        slotCount: 2,
        blocks: [{ id: 0, operations: [{ kind: "constant" }] }],
    };
    const outer = p.enter("optimizeFunction", "optimization", fn);
    ms = 2;
    allocated = 10;
    const inner = p.enter("analyzeLiveness", "analysis", fn);
    p.count("liveness:round");
    p.count("liveness:block");
    p.count("liveness:block");
    ms = 5;
    allocated = 40;
    live = 50;
    collections = 1;
    p.exit(inner, fn);
    assert.equal(chunks.length, 0, "no file writes in enclosing spans");
    ms = 10;
    allocated = 60;
    live = 70;
    assert.equal(p.returned(outer, fn, "no-change"), fn);
    p.exit(outer, fn);
    const profile = summarizeTrace(chunks.join(""));
    assert.equal(profile.complete, true);
    assert.deepEqual(
        profile.spans.map((s: any) => s.phase),
        ["optimizeFunction", "analyzeLiveness"],
    );
    assert.equal(profile.phases.optimizeFunction.exclusiveMs, 7);
    assert.deepEqual(profile.phases.optimizeFunction.memory.exclusive, {
        managedRequestedBytes: 30,
        gcCollections: 0,
    });
    assert.equal(
        profile.phases.optimizeFunction.memory.gaugeDelta.managedAccountedBytes,
        -30,
    );
    assert.equal(profile.spans[0].outcome, "unchanged-identity");
    assert.equal(profile.spans[1].counters["liveness:block"], 2);
    assert.equal(profile.spans[0].input.operations, 1);
    assert.equal(profile.functions.length, 1);
    assert.equal(profile.functions[0].phases.analyzeLiveness.calls, 1);
    assert.equal(profile.functions[0].phases.optimizeFunction.exclusiveMs, 7);
    ms = 11;
    const repeated = p.enter("optimizeFunction", "optimization", { ...fn });
    ms = 12;
    p.exit(repeated, fn);
    const repeatedProfile = summarizeTrace(chunks.join(""));
    assert.equal(repeatedProfile.functions.length, 1);
    assert.equal(repeatedProfile.phases.optimizeFunction.calls, 2);
    assert.match(renderProfile(repeatedProfile), /managed|Managed/);
    assert.match(renderProfile(repeatedProfile), /a.js:7/);
    assert.match(
        renderProfile(repeatedProfile),
        /Analysis.*Preparation.*Rewriting/,
    );
    assert.match(renderProfile(repeatedProfile), /liveness:block/);
});

test("diagnostic caps, failed sinks, disabled sampling and malformed snapshots preserve observable results", async () => {
    const { createProfiler } = await moduleAt("profile-runtime.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    const chunks: string[] = [];
    const p = createProfiler({
        enabled: () => true,
        write: (c: string) => chunks.push(c),
        clock: () => 1,
        snapshot: () => ({
            kind: "node-memory-usage",
            counters: {},
            gauges: { heapUsedBytes: 4 },
        }),
        limit: 1,
    });
    const a = p.enter("root");
    const b = p.enter("first");
    p.exit(b);
    const omitted = p.enter("omitted");
    assert.equal(omitted, -1);
    p.count("ignored");
    p.exit(omitted);
    p.exit(a);
    const summary = summarizeTrace(chunks.join(""));
    assert.equal(summary.dropped, 1);
    assert.equal(summary.complete, false);
    assert.match(summary.spans[0].memory.kind, /node/);
    assert.deepEqual(summary.spans[0].memory.inclusive, {});
    const off = createProfiler({
        enabled: () => false,
        write: () => assert.fail("write"),
        snapshot: () => assert.fail("snapshot"),
    });
    assert.equal(off.enter("disabled"), 0);
    assert.equal(off.returned(0, 42), 42);
    off.exit(0);
    for (const failure of ["write", "snapshot"]) {
        const q = createProfiler({
            enabled: () => true,
            write: () => {
                if (failure === "write") throw 1;
            },
            snapshot: () => {
                if (failure === "snapshot") throw 2;
                return { kind: "test", counters: {}, gauges: {} };
            },
        });
        const id = q.enter("test");
        const error = new Error("original");
        assert.equal(q.returned(id, error), error);
        assert.doesNotThrow(() => {
            q.threw(id);
            q.exit(id);
        });
    }
    const begin = {
        event: "begin",
        id: 1,
        parent: 0,
        phase: "test",
        ms: 0,
        memory: { kind: "native", counters: { bytes: 10 }, gauges: {} },
    };
    assert.throws(
        () =>
            summarizeTrace(
                [
                    begin,
                    {
                        ...begin,
                        event: "end",
                        ms: 1,
                        memory: { ...begin.memory, counters: { bytes: 0 } },
                    },
                ]
                    .map((e) => JSON.stringify(e))
                    .join("\n"),
            ),
        /cumulative/,
    );
    assert.throws(
        () =>
            summarizeTrace(
                [begin, begin].map((e) => JSON.stringify(e)).join("\n"),
            ),
        /identity/,
    );
    const broken: string[] = [];
    const failedDiagnostic = createProfiler({
        enabled: () => true,
        write: (c: string) => broken.push(c),
        snapshot: () => ({
            kind: "node-memory-usage",
            counters: {},
            gauges: {},
        }),
    });
    const diagnosticId = failedDiagnostic.enter("replaceScalars");
    failedDiagnostic.reason("diagnostic-failed");
    failedDiagnostic.exit(diagnosticId);
    assert.equal(
        summarizeTrace(broken.join("")).complete,
        false,
        "missing rejection detail is incomplete evidence",
    );
});

test("diagnostic overhead requires semantic success, byte identity and the expected complete memory profile", async () => {
    const { diagnosticPairs, overheadReports } = await moduleAt("report.mjs");
    const compilers = [
        { name: "plain" },
        { name: "on", baseline: "plain", profile: true, host: "native" },
    ];
    const plain = {
        compiler: "plain",
        caseName: "hello",
        cacheState: "empty",
        repetition: 1,
        timeoutSeconds: 300,
        status: 0,
        validated: true,
        elapsedSeconds: 2,
        peakRssKiB: 100,
        outputSha256: "executable",
    };
    const on = {
        ...plain,
        compiler: "on",
        elapsedSeconds: 4,
        profile: { complete: true, memoryKinds: ["native-cumulative"] },
    };
    const reports = (attempts: any[]) => {
        const { diagnostics, overheads } = overheadReports(attempts, {
            compilers,
            diagnostics: { kind: "current-function-costs" },
        });
        assert.deepEqual(diagnostics, diagnosticPairs(attempts, compilers));
        assert.deepEqual(overheads, [
            {
                compiler: "on",
                baseline: "plain",
                caseName: "hello",
                cacheState: "empty",
                repetition: 1,
                timeoutSeconds: 300,
                ratio: diagnostics[0].elapsedRatio,
            },
        ]);
        return diagnostics[0];
    };
    assert.equal(reports([plain, on]).elapsedRatio, 2);
    for (const patch of [
        { validated: false },
        { outputSha256: "changed" },
        { timedOut: true },
        { profileError: "malformed" },
        { profile: { complete: false, memoryKinds: ["native-cumulative"] } },
        { profile: { complete: true, memoryKinds: ["node-memory-usage"] } },
    ]) {
        const row = reports([plain, { ...on, ...patch }]);
        assert.equal(row.valid, false);
        assert.equal(row.elapsedRatio, null);
        assert.equal(row.peakRssRatio, null);
    }
    assert.equal(reports([on]).valid, false);
});

test("diagnostic-only nested helpers are excluded from production analysis and function rankings", async () => {
    const { createProfiler } = await moduleAt("profile-runtime.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    let ms = 0;
    const chunks: string[] = [];
    const p = createProfiler({
        enabled: () => true,
        clock: () => ms,
        write: (c: string) => chunks.push(c),
        snapshot: () => ({ kind: "test", counters: {}, gauges: {} }),
    });
    const fn = { id: "f", name: "f", slotCount: 0, blocks: [] };
    const root = p.enter("replaceScalars", "rewrite", fn);
    ms = 1;
    const diagnostic = p.enter(
        "diagnoseScalarReplacement",
        "diagnostic-analysis",
        fn,
    );
    ms = 2;
    const child = p.enter("analyzeLiveness", "analysis", fn);
    ms = 6;
    p.exit(child);
    ms = 8;
    p.exit(diagnostic);
    ms = 10;
    p.exit(root);
    const profile = summarizeTrace(chunks.join(""));
    assert.equal(profile.complete, true);
    assert.equal(profile.phases.analyzeLiveness, undefined);
    assert.equal(profile.phases["diagnostic:analyzeLiveness"].inclusiveMs, 4);
    assert.equal(profile.categories.analysis, undefined);
    assert.equal(profile.categories["diagnostic-analysis"].exclusiveMs, 7);
    assert.equal(profile.functions[0].productionMs, 3);
    assert.equal(profile.functions[0].diagnosticMs, 7);
});

test("losing the truncation marker cannot certify a balanced retained prefix as complete", async () => {
    const { createProfiler } = await moduleAt("profile-runtime.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    const chunks: string[] = [];
    const p = createProfiler({
        enabled: () => true,
        limit: 1,
        clock: () => 1,
        snapshot: () => ({ kind: "test", counters: {}, gauges: {} }),
        write: (c: string) => {
            if (c.includes('"event":"truncated"')) throw Error("sink");
            chunks.push(c);
        },
    });
    const root = p.enter("root"),
        child = p.enter("child");
    p.exit(child);
    const dropped = p.enter("omitted");
    p.exit(dropped);
    p.exit(root);
    assert.equal(summarizeTrace(chunks.join("")).complete, false);
});

test("diagnostic identity compares a reassigned pass parameter with the original IR", async (t) => {
    const { instrumentSource, detailedHooks } =
        await moduleAt("instrument.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    const dir = scratch(t);
    const trace = join(dir, "trace.jsonl");
    const file = "ir/typed-loops.js";
    const patch = instrumentSource(
        `function versionTypedLoops(fn, change) {
            if (change) fn = { ...fn };
            return fn;
        }
        const input = { id: "f", name: "f", slotCount: 1, blocks: [] };
        const changed = versionTypedLoops(input, true);
        const same = versionTypedLoops(input, false);
        console.log(changed === input, same === input);`,
        file,
        { versionTypedLoops: detailedHooks[file].versionTypedLoops },
        pathToFileURL(resolve("bench/compiler/profile-runtime.mjs")).href,
        { detailed: true },
    );
    const path = join(dir, "pass.mjs");
    writeFileSync(path, patch.source);
    const run = spawnSync(process.execPath, [path], {
        encoding: "utf8",
        env: { ...process.env, NONA_PROFILE: trace },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "false true\n");
    const profile = summarizeTrace(readFileSync(trace, "utf8"));
    assert.equal(profile.complete, true);
    assert.deepEqual(
        profile.spans.map((s: any) => s.outcome),
        ["returned-new-ir", "unchanged-identity"],
    );
});

test("detailed transforms count executed visits, short circuits, budgets and repeated passes without changing returns or exceptions", async (t) => {
    const { instrumentSource } = await moduleAt("instrument.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    const dir = scratch(t),
        trace = join(dir, "trace.jsonl");
    const runtime = pathToFileURL(
        resolve("bench/compiler/profile-runtime.mjs"),
    ).href;
    const source = `export function pass(fn) {
        if (fn.blocks.length > 3) return fn;
        for (let round=0;round<2;round++) for (const block of fn.blocks) for (const op of block.operations) { if(op.stop) break; }
        const objects=fn.blocks.map(b=>({n:b.operations.length}));
        const has=fn.blocks.some(b=>b.operations.some(op=>op.stop));
        if (has) throw fn.error;
        return fn;
    }`;
    const patch = instrumentSource(
        source,
        "fixture.js",
        { pass: { phase: "pass", category: "rewrite", input: "fn" } },
        runtime,
        { detailed: true },
    );
    assert.ok(
        patch.sites.some(
            (s: any) =>
                s.kind === "return" &&
                s.detail.guards.some((g: string) => g.includes("> 3")),
        ),
    );
    writeFileSync(join(dir, "fixture.mjs"), patch.source);
    writeFileSync(
        join(dir, "run.mjs"),
        `import {pass} from './fixture.mjs';const fn={id:'f',name:'f',slotCount:1,blocks:[{operations:[{}]}]};console.log(pass(fn)===fn,pass(fn)===fn);const error={x:1};try{pass({...fn,error,blocks:[{operations:[{stop:true}]}]})}catch(e){console.log(e===error)};console.log(pass({...fn,blocks:Array(4).fill(fn.blocks[0])}).blocks.length);`,
    );
    for (const enabled of [false, true]) {
        const run = spawnSync(process.execPath, [join(dir, "run.mjs")], {
            encoding: "utf8",
            env: { ...process.env, NONA_PROFILE: enabled ? trace : "" },
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, "true true\ntrue\n4\n");
    }
    const profile = summarizeTrace(readFileSync(trace, "utf8"));
    assert.equal(profile.complete, true);
    assert.equal(profile.phases.pass.calls, 4);
    assert.equal(profile.spans[2].status, "throw");
    const first = profile.spans[0];
    const round = patch.sites.find((s: any) => s.kind === "rounds");
    assert.equal(first.counters[round.key], 2);
    const loopOp = patch.sites.find(
        (s: any) =>
            s.kind === "operation-visits" &&
            typeof s.detail === "string" &&
            s.detail.startsWith("for"),
    );
    assert.equal(first.counters[loopOp.key], 2);
    assert.equal(profile.spans[3].outcome, "unchanged-identity");
});

test("real compiler diagnostics preserve executable bytes and expose nested pass, analysis and emitter preparation costs", async (t) => {
    const { instrumentBuild } = await moduleAt("instrument.mjs");
    const { summarizeTrace } = await moduleAt("report.mjs");
    const dir = scratch(t);
    cpSync(resolve("dist/src"), join(dir, "dist/src"), { recursive: true });
    const receipt = await instrumentBuild(dir, { detailed: true });
    const trace = join(dir, "trace.jsonl");
    const entry = join(dir, "run.mjs");
    writeFileSync(
        entry,
        `
        import assert from 'node:assert/strict';
        import {compile as original} from ${JSON.stringify(pathToFileURL(resolve("dist/src/compiler.js")).href)};
        import {compile} from './dist/src/compiler.js';
        import {emitFunction} from './dist/src/backend/x64/operations.js';
        import {analyzeLiveness} from './dist/src/ir/liveness.js';
        import {emitFunction as plainEmit} from ${JSON.stringify(pathToFileURL(resolve("dist/src/backend/x64/operations.js")).href)};
        const source='function add(x){ return x+1; } function pick(x){ return x?.value ?? 1; } function sum(a){ let s=0; for(let i=0;i<a.length;i++) s+=a[i]; return s; } let n=0; for(let i=0;i<3;i++) n=add(n); console.log(pick({value:n}),sum(new Float64Array(3)));';
        const options={target:'linux-x64',fileName:'diagnostic-real.js'};
        const plain=original(source,options), measured=compile(source,options);
        assert.equal(plain.ok,true); assert.equal(measured.ok,true);
        assert.deepEqual(measured.image,plain.image);
        const minimal={id:'hand-counted-liveness',name:'minimal',slotCount:2,localCount:0,parameterCount:0,
            blocks:[{id:0,operations:[{kind:'constant',dest:0,value:1},{kind:'copy',dest:1,source:0}],terminator:{kind:'return',value:1}}]};
        const live=analyzeLiveness(minimal).get(0);
        assert.deepEqual([...live.liveIn],[]);assert.deepEqual([...live.before[1]],[0]);assert.deepEqual([...live.beforeTerminator],[1]);
        const errors=[];
        for(const emit of [plainEmit,emitFunction]) {
            try {emit({}, {id:'invalid',name:'invalid',slotCount:1,blocks:[{id:0,operations:[{kind:'newObject',dest:0,keys:['x'],array:false}],terminator:{kind:'return',value:0}}]});}
            catch(error){errors.push([error.name,error.message]);}
        }
        assert.equal(errors.length,2);assert.deepEqual(errors[0],errors[1]);
        console.log('identical');
    `,
    );
    const cappedTrace = join(dir, "capped.jsonl");
    for (const mode of ["off", "on", "capped"]) {
        const enabled = mode !== "off",
            output = mode === "capped" ? cappedTrace : trace;
        const run = spawnSync(process.execPath, [entry], {
            encoding: "utf8",
            timeout: 60000,
            env: {
                ...process.env,
                NONA_PROFILE: enabled ? output : "",
                NONA_PROFILE_LIMIT: mode === "capped" ? "1" : "100000",
            },
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, "identical\n");
        assert.equal(existsSync(output), enabled);
    }
    const capped = summarizeTrace(readFileSync(cappedTrace, "utf8"));
    assert.equal(capped.complete, false);
    assert.ok(capped.dropped > 0);
    const profile = summarizeTrace(readFileSync(trace, "utf8"));
    assert.equal(profile.complete, true);
    assert.ok(profile.phases.optimizeFunction.calls > 1);
    assert.ok(profile.phases.analyzeLiveness.calls > 1);
    assert.ok(profile.categories.preparation.calls > 1);
    const versioned = profile.spans.filter(
        (s: any) =>
            s.phase === "versionTypedLoops" &&
            s.output?.blocks > s.input.blocks,
    );
    assert.ok(versioned.length > 0, "the sum loop gets a guarded copy");
    for (const span of versioned) assert.equal(span.outcome, "returned-new-ir");
    assert.ok(
        profile.spans.some(
            (s: any) =>
                s.phase === "machine-code-function" && s.status === "throw",
        ),
    );
    assert.ok(
        profile.spans
            .filter(
                (s: any) =>
                    s.phase === "machine-code-function" && s.status === "ok",
            )
            .every((s: any) => s.outcome === "completed"),
        "callback returns do not complete emitFunction",
    );
    // analyzeLiveness returns a Map, and inlineDirectCalls a module. Returns in
    // their nested callbacks must never masquerade as the outer function's IR.
    for (const phase of ["analyzeLiveness", "inlineDirectCalls"])
        assert.ok(
            profile.spans
                .filter((s: any) => s.phase === phase)
                .every((s: any) => s.output === null),
            phase,
        );
    const spans = new Map<number, any>(
        profile.spans.map((s: any) => [s.id, s]),
    );
    for (const parent of [
        "analyze",
        "solveForwardMust",
        "foldNullishTests",
        "analyzeLoop",
    ]) {
        const analyses = profile.spans.filter(
            (s: any) =>
                ["analyzeLiveness", "analyzeBlockLiveness"].includes(s.phase) &&
                spans.get(s.parent)?.phase === parent,
        );
        assert.ok(analyses.length > 0, `${parent} requests liveness`);
        assert.ok(
            analyses.every((s: any) => s.phase === "analyzeBlockLiveness"),
            `${parent} avoids unused operation snapshots`,
        );
    }
    assert.ok(
        profile.spans.some(
            (s: any) =>
                s.phase === "optimizeFunction" &&
                spans.get(s.parent)?.phase === "inline-final-optimization",
        ),
    );
    assert.ok(
        profile.spans.some(
            (s: any) =>
                s.category === "preparation" &&
                spans.get(s.parent)?.phase === "machine-code-function",
        ),
    );
    assert.ok(
        profile.spans.some((s: any) =>
            Object.values(s.representationDelta ?? {}).some((n) => n !== 0),
        ),
    );
    const sites = receipt.changes.flatMap((c: any) => c.sites);
    const snapshots = profile.spans.find(
        (s: any) =>
            s.phase === "analyzeLiveness" &&
            s.identity?.id === "hand-counted-liveness",
    );
    const minimal = profile.spans.find(
        (s: any) =>
            s.phase === "analyzeBlockLiveness" && s.parent === snapshots.id,
    );
    assert.equal(minimal.input.operations, 2);
    for (const [kind, want] of [
        ["rounds", [1]],
        ["operation-visits", [2]],
        ["block-visits", [1, 1, 1]],
    ] as const) {
        const counts = sites
            .filter(
                (s: any) =>
                    s.key.startsWith("ir/liveness.js:") && s.kind === kind,
            )
            .map((s: any) => minimal.counters[s.key])
            .filter((n: any) => n !== undefined)
            .sort();
        assert.deepEqual(counts, want, kind);
    }
    const snapshotVisits = sites
        .filter(
            (s: any) =>
                s.key.startsWith("ir/liveness.js:") &&
                s.kind === "operation-visits",
        )
        .map((s: any) => snapshots.counters[s.key])
        .filter((n: any) => n !== undefined);
    assert.deepEqual(
        snapshotVisits,
        [2],
        "full analysis adds one snapshot walk",
    );
    assert.ok(
        profile.spans.some(
            (s: any) =>
                s.category === "preparation" &&
                s.status === "throw" &&
                spans.get(s.parent)?.phase === "machine-code-function",
        ),
    );
    for (const kind of [
        "rounds",
        "block-visits",
        "operation-visits",
        "return",
        "continue",
    ]) {
        const keys = new Set(
            sites.filter((s: any) => s.kind === kind).map((s: any) => s.key),
        );
        assert.ok(
            profile.spans.some((s: any) =>
                Object.keys({ ...s.counters, ...s.reasons }).some((key) =>
                    keys.has(key),
                ),
            ),
            kind,
        );
    }
});

test("diagnostic memory decoding follows the measured field order and rejects unsupported detailed protocols before edits", async (t) => {
    const { instrumentBuild } = await moduleAt("instrument.mjs");
    const dir = scratch(t);
    cpSync(resolve("dist/src"), join(dir, "dist/src"), { recursive: true });
    const measured = join(dir, "dist/src/runtime/memory-diagnostics.js");
    const fields = [
        "gcCollections",
        "nativeRequestedTotal",
        "managedRequestedTotal",
        "managedAllocations",
        "nativeAllocations",
        "builderCopied",
        "finalCopied",
        "managedAccounted",
        "nativeRequested",
        "mapped",
    ];
    writeFileSync(
        measured,
        `export const memoryDiagnosticFields=${JSON.stringify(fields)}; export const memoryDiagnosticCounterMode=7;`,
    );
    const receipt = await instrumentBuild(dir, { detailed: true });
    assert.deepEqual(receipt.memoryDiagnosticFields, fields);
    assert.equal(receipt.memoryProtocol.counterMode, 7);
    writeFileSync(
        join(dir, "sample.mjs"),
        `
        globalThis.__nonaMemoryDiagnostic=(words,mode)=>{if(mode!==7)throw Error('mode');for(let i=0;i<${fields.length};i++)words[i*2]=i+1;};
        const {profileEnter,profileExit}=await import('./dist/src/compiler-profile.js');
        const id=profileEnter('sample');profileExit(id);
    `,
    );
    const trace = join(dir, "trace.jsonl");
    const result = spawnSync(process.execPath, [join(dir, "sample.mjs")], {
        encoding: "utf8",
        env: { ...process.env, NONA_PROFILE: trace },
    });
    assert.equal(result.status, 0, result.stderr);
    const begin = JSON.parse(readFileSync(trace, "utf8").split("\n")[0]!);
    assert.equal(begin.memory.counters.gcCollections, 1);
    assert.equal(begin.memory.counters.managedRequestedBytes, 3);
    const unsupported = join(dir, "unsupported");
    cpSync(resolve("dist/src"), join(unsupported, "dist/src"), {
        recursive: true,
    });
    writeFileSync(
        join(unsupported, "dist/src/runtime/memory-diagnostics.js"),
        'export const memoryDiagnosticFields=["managedAccounted"];',
    );
    const before = readFileSync(
        join(unsupported, "dist/src/compiler.js"),
        "utf8",
    );
    await assert.rejects(
        () => instrumentBuild(unsupported, { detailed: true }),
        /memory.*protocol/i,
    );
    assert.equal(
        readFileSync(join(unsupported, "dist/src/compiler.js"), "utf8"),
        before,
    );
    assert.equal(
        existsSync(join(unsupported, "dist/src/compiler-profile.js")),
        false,
    );
});
