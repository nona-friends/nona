// Opt-in #721 baseline. All builds and child processes run sequentially.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
    buildNona,
    command,
    exe,
    machine,
    measure,
    root,
    versions,
} from "./lib/measure.mjs";

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const option = (name, fallback) => {
    const at = args.indexOf(name);
    return at < 0 ? fallback : args[at + 1];
};
if (!smoke && (process.env.CI !== "true" || process.platform !== "linux"))
    throw new Error(
        "Long baselines and RSS require hosted Linux; use --smoke locally.",
    );
const samples = Number(option("--samples", smoke ? "1" : "5"));
if (!Number.isSafeInteger(samples) || samples < 1 || samples > (smoke ? 2 : 20))
    throw new Error("Invalid --samples (smoke: 1..2, hosted: 1..20)");
const output = resolve(option("--out", `work/promise-${Date.now()}`));
mkdirSync(dirname(output), { recursive: true });
mkdirSync(output); // Do not mix runs or silently overwrite evidence.
// Keep compiler caches and subprocess temporary files inside this run.
// Build time is diagnostic only; the benchmark measures the emitted program.
process.env.NONA_CACHE = "0";
const temporary = join(output, "tmp");
mkdirSync(temporary);
for (const key of ["TMPDIR", "TMP", "TEMP"]) process.env[key] = temporary;
const save = (name, value) =>
    writeFileSync(
        join(output, name),
        typeof value === "string"
            ? value
            : JSON.stringify(value, null, 2) + "\n",
    );
const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const hash = (text) => createHash("sha256").update(text).digest("hex");
const scale = smoke ? 0.000008 : 0.1;
const length = smoke ? 8 : 100000;
const probes = smoke ? 4 : 64;
const report = {
    schema: 1,
    date: new Date().toISOString(),
    smoke,
    samples,
    scale,
    source: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain", "--untracked-files=no"),
    machine: machine(),
    versions: versions(),
    compilerHash: hash(readFileSync(join(root, "dist/src/compiler.js"))),
    preludeHash: hash(
        readFileSync(join(root, "dist/src/lib/sources.generated.js")),
    ),
    lockHash: hash(readFileSync(join(root, "package-lock.json"))),
    hosted: {
        run: process.env.GITHUB_RUN_ID ?? null,
        sha: process.env.GITHUB_SHA ?? null,
    },
    rss:
        process.platform === "linux"
            ? "GNU time peak process RSS, MiB"
            : "unavailable; null is not zero",
    results: [],
};
save(
    "source.patch",
    git("diff", "HEAD", "--", "src", "bench", "scripts", "package-lock.json") +
        "\n",
);
save("protocol.md", readFileSync(join(root, "bench/README.md"), "utf8"));
save("driver.mjs", readFileSync(new URL(import.meta.url), "utf8"));
const finish = `function done(value){if(value!==expected)throw Error('check '+value+' expected '+expected);console.log(JSON.stringify({promiseMs:performance.now()-start,check:value}))}`;
const cases = [
    {
        name: "original",
        source: readFileSync(join(root, "bench/10_async.js"), "utf8"),
        module: false,
        expected:
            Math.round(1000000 * scale) +
            Math.max(1, Math.round(10000 * scale)),
        original: true,
    },
];
for (const tracking of [false, true]) {
    const header = tracking
        ? `import {AsyncLocalStorage} from 'node:async_hooks';const storage=new AsyncLocalStorage();storage.enterWith('promise-bench');`
        : "";
    const context = tracking
        ? `if(storage.getStore()!=='promise-bench')throw Error('lost context');`
        : "";
    const workloads = [
        [
            "await",
            length,
            `async function loop(){var sum=0;for(var i=0;i<expected;i++){sum+=await 1;${context}}return sum}loop().then(done);`,
        ],
        [
            "rejection",
            length,
            `var p=Promise.reject(0);for(var i=0;i<expected;i++)p=p.then(undefined,function(e){${context}throw e+1});p.catch(done);`,
        ],
        [
            "settled",
            probes,
            `var sum=0,p=Promise.resolve(1),last;for(var i=0;i<expected;i++)last=p.then(function(v){${context}sum+=v});last.then(function(){done(sum)});`,
        ],
        [
            "pending",
            probes,
            `var sum=0,resolve,p=new Promise(function(r){resolve=r}),last;for(var i=0;i<expected;i++)last=p.then(function(v){${context}sum+=v});resolve(1);last.then(function(){done(sum)});`,
        ],
        [
            "throw-getter",
            probes,
            `var sum=0,last,t={get then(){throw 'getter'}};for(var i=0;i<expected;i++)last=Promise.resolve(t).catch(function(e){${context}if(e!=='getter')throw Error('reason');sum++});last.then(function(){done(sum)});`,
        ],
        [
            "throw-body",
            probes,
            `var sum=0,last,t={then:function(){throw 'body'}};for(var i=0;i<expected;i++)last=Promise.resolve(t).catch(function(e){${context}if(e!=='body')throw Error('reason');sum++});last.then(function(){done(sum)});`,
        ],
        [
            "foreign",
            probes,
            `var sum=0;function Foreign(executor){executor(function(v){sum+=v;if(sum===expected)done(sum)},function(e){throw e})}var p=Promise.resolve(1);p.constructor={[Symbol.species]:Foreign};for(var i=0;i<expected;i++)p.then(function(v){${context}return v});`,
        ],
    ];
    for (const [name, expected, body] of workloads)
        cases.push({
            name: name + (tracking ? "-context" : "-plain"),
            source:
                header +
                `const expected=${expected};const start=performance.now();` +
                finish +
                body,
            module: true,
            expected,
        });
}
const selected = option("--cases", "").split(",").filter(Boolean);
if (selected.some((name) => !cases.some((c) => c.name === name)))
    throw new Error("Unknown --cases");
function checked(run, workload) {
    if (run.rc !== 0 || run.signal || run.timedOut)
        throw new Error(`Child failed: ${JSON.stringify(run)}`);
    const value = JSON.parse(run.stdout.trim());
    if (value.check !== workload.expected)
        throw new Error(`Wrong check: ${run.stdout}`);
    const promiseMs = workload.original ? value.promise1M : value.promiseMs;
    if (!Number.isFinite(promiseMs) || promiseMs < 0)
        throw new Error("Missing Promise phase timing");
    if (
        workload.original &&
        (!Number.isFinite(value.timeout10k) || value.timeout10k < 0)
    )
        throw new Error("Missing timer phase timing");
    if (!smoke && !(run.rss > 0)) throw new Error("Missing hosted peak RSS");
    return { ...value, promiseMs };
}
try {
    for (const workload of cases.filter(
        (c) => !selected.length || selected.includes(c.name),
    )) {
        console.log(`Promise baseline: ${workload.name}`);
        const fileName = workload.name + (workload.module ? ".mjs" : ".js");
        const script = join(output, fileName);
        save(fileName, workload.source);
        const result = {
            name: workload.name,
            sourceHash: hash(workload.source),
            expected: workload.expected,
            builds: [],
            runs: [],
            diagnostics: null,
        };
        report.results.push(result);
        const binary = join(output, workload.name + exe);
        const build = buildNona(script, binary, { module: workload.module });
        result.builds.push({ mode: "normal", ...build });
        if (!build.ok) throw new Error(build.error);
        result.binaryHash = hash(readFileSync(binary));
        // Sample -1 is the retained warmup, excluded from measured samples.
        for (const rt of ["node", "nona"]) {
            const [cmd, argv] = command(rt, script, binary);
            for (let sample = -1; sample < samples; sample++) {
                const run = measure(cmd, argv, {
                    cwd: root,
                    env: { SCALE: String(scale) },
                    timeout: 120000,
                    stderrLimit: Infinity,
                });
                save(
                    `${workload.name}-${rt}-${sample < 0 ? "warmup" : sample}.json`,
                    run,
                );
                const values = checked(run, workload);
                if (run.stderr)
                    throw new Error(`Unexpected stderr: ${run.stderr}`);
                result.runs.push({ runtime: rt, sample, ...run, values });
            }
        }
        const diagnostic = join(output, workload.name + "-counts" + exe);
        const counted = buildNona(script, diagnostic, {
            module: workload.module,
            extra: ["--call-stats"],
        });
        result.builds.push({ mode: "call-stats", ...counted });
        if (!counted.ok) throw new Error(counted.error);
        result.diagnosticBinaryHash = hash(readFileSync(diagnostic));
        const counts = measure(diagnostic, [], {
            cwd: root,
            env: { SCALE: String(scale) },
            timeout: 120000,
            stderrLimit: Infinity,
        });
        save(workload.name + "-counts.stderr", counts.stderr + "\n");
        save(workload.name + "-counts.json", counts);
        checked(counts, workload);
        const entries = Object.fromEntries(
            counts.stderr
                .split(/\r?\n/)
                .filter(Boolean)
                .map((line) => {
                    const match = /^\s*(\d+)  (\S+)$/.exec(line);
                    if (!match) throw new Error("Invalid count line: " + line);
                    return [match[2], Number(match[1])];
                }),
        );
        const count = (name) => entries["event.promise." + name] ?? 0;
        const derived = count("allocation.derivedReaction"),
            total = count("allocation.reactionTotal");
        const dequeue = count("queue.dequeue"),
            native = count("delivery.native"),
            handoffs = count("handoff.prelude"),
            resumed = count("handoff.objectResult");
        if (
            !total ||
            total < derived ||
            dequeue !== native + handoffs - resumed
        )
            throw new Error("Promise diagnostic accounting mismatch");
        result.diagnostics = {
            entries,
            standalonePromises: count("allocation.standalone"),
            derivedReactions: derived,
            hiddenReactions: total - derived,
            capabilityRecords: count("capability.record"),
            resolvingFunctions: count("resolving.function"),
            resolvingCells: count("resolving.cell"),
            resolvingArrays: count("resolving.array"),
            continuationFunctions: count("continuation.function"),
            continuationCells: count("continuation.cell"),
            dequeue,
            native,
            handoffs,
            objectResultHandoffs: resumed,
        };
        // Instrumented elapsed/RSS are retained above, never pooled with normal samples.
        save("report.json", report);
    }
} catch (error) {
    report.error = String(error);
    throw error;
} finally {
    save("report.json", report);
}
console.log(output);
