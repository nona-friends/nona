import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { measure, machine, exe } from "../lib/measure.mjs";
import { lastJson, summarize, fmtSpread, mdTable } from "../lib/stats.mjs";
import {
    endToEndSource,
    expectedCheck,
    focusedSource,
    pikeSource,
} from "./workload.mjs";
import { verifyCheckout } from "./revisions.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const [baselineArg, candidateArg, outputArg, runsArg = "10"] =
    process.argv.slice(2);
if (!baselineArg || !candidateArg || !outputArg)
    throw new Error(
        "Usage: run.mjs BASELINE_CHECKOUT CANDIDATE_CHECKOUT OUTPUT [RUNS>=10]",
    );
const runs = Number(runsArg);
if (
    !Number.isInteger(runs) ||
    runs < 10 ||
    runs > 100 ||
    process.env.SCALE !== "1"
)
    throw new Error("Require SCALE=1 and 10 to 100 measured runs");
if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted"
)
    throw new Error("Long measurements must run on hosted Linux x64");
const output = resolve(outputArg);
mkdirSync(output, { recursive: true });
const driverCommit = verifyCheckout(
    resolve(here, "../.."),
    process.env.REGEXP_CAPTURE_DRIVER_SHA,
);
const variants = [];
for (const [name, directory] of [
    ["baseline", baselineArg],
    ["candidate", candidateArg],
]) {
    const checkout = resolve(directory);
    const commit = verifyCheckout(
        checkout,
        process.env[`REGEXP_CAPTURE_${name.toUpperCase()}_SHA`],
    );
    const pkg = JSON.parse(
        readFileSync(join(checkout, "package.json"), "utf8"),
    );
    const module = await import(
        pathToFileURL(join(checkout, "dist/src/runtime/regexp-vm-source.js"))
    );
    if (typeof module.regexpVmDiagnosticSource !== "string")
        throw new Error(
            name +
                " must include step 1's diagnostic hooks; pin the profiling commit before optimizing",
        );
    variants.push({
        name,
        checkout,
        commit,
        version: pkg.version,
        vm: module.regexpVmDiagnosticSource,
    });
}
const original = readFileSync(
    join(variants[0].checkout, "bench/real/log-scan.js"),
    "utf8",
);
if (
    original !==
    readFileSync(join(variants[1].checkout, "bench/real/log-scan.js"), "utf8")
)
    throw new Error("The original log-scan workload changed between refs");
const metadata = {
    date: new Date().toISOString(),
    machine: machine(),
    node: process.version,
    nodeVersions: process.versions,
    scale: 1,
    runs,
    check: expectedCheck,
    driverCommit,
    logScanSha256: createHash("sha256").update(original).digest("hex"),
    variants: variants.map(({ name, commit, version }) => ({
        name,
        commit,
        version,
    })),
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    event: process.env.GITHUB_EVENT_NAME,
    runnerEnvironment: process.env.RUNNER_ENVIRONMENT,
    runUrl: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
};
writeFileSync(join(output, "metadata.json"), JSON.stringify(metadata, null, 2));
const tasks = [],
    builds = [],
    samples = [];
function sourceFile(name, source) {
    const path = join(output, name + ".js");
    writeFileSync(path, source);
    return path;
}
const endToEnd = sourceFile("end-to-end", endToEndSource(original));
const focused = sourceFile("focused", focusedSource(original));
tasks.push({
    variant: "node",
    kind: "end-to-end",
    cmd: process.execPath,
    args: [endToEnd],
});
tasks.push({
    variant: "node",
    kind: "focused",
    cmd: process.execPath,
    args: [focused],
});
for (const variant of variants) {
    for (const [kind, source, counted] of [
        ["end-to-end", endToEnd, false],
        ["focused", focused, false],
        ["allocations", focused, true],
        [
            "diagnostics",
            sourceFile(
                variant.name + "-diagnostics",
                focusedSource(original, variant.vm),
            ),
            false,
        ],
        [
            "pike",
            sourceFile(variant.name + "-pike", pikeSource(variant.vm)),
            false,
        ],
    ]) {
        const binary = join(output, variant.name + "-" + kind + exe);
        const build = measure(process.execPath, [
            join(here, "build.mjs"),
            variant.checkout,
            source,
            binary,
            counted
                ? "counted"
                : kind === "diagnostics" || kind === "pike"
                  ? "scanner"
                  : "plain",
        ]);
        writeFileSync(binary + ".build.json", JSON.stringify(build, null, 2));
        if (build.rc !== 0)
            throw new Error("Build failed: " + binary + " " + build.stderr);
        builds.push({
            variant: variant.name,
            kind,
            seconds: build.wall,
            bytes: statSync(binary).size,
            rssMB: build.rss,
        });
        tasks.push({ variant: variant.name, kind, cmd: binary, args: [] });
    }
}
writeFileSync(join(output, "builds.json"), JSON.stringify(builds, null, 2));
// Interleave variants, rotating their order on each pass. Never run in parallel.
for (let run = -1; run < runs; run++) {
    const offset = (run + 1) % tasks.length;
    for (let i = 0; i < tasks.length; i++) {
        const task = tasks[(i + offset) % tasks.length];
        const result = measure(task.cmd, task.args, { env: { SCALE: "1" } });
        const metrics = lastJson(result.stdout);
        const sample = {
            variant: task.variant,
            kind: task.kind,
            run,
            warmup: run < 0,
            ...result,
            metrics,
        };
        samples.push(sample);
        // Persist before checking, including failures and the excluded process warm-up.
        writeFileSync(
            join(output, "raw.json"),
            JSON.stringify(samples, null, 2),
        );
        if (result.rc !== 0 || !metrics)
            throw new Error("Failed run: " + JSON.stringify(sample));
        if (task.kind === "end-to-end" && metrics.check !== expectedCheck)
            throw new Error(
                "End-to-end checksum mismatch: " + JSON.stringify(sample),
            );
        if (
            task.kind === "allocations" &&
            metrics.records.some(
                (r) =>
                    !Number.isSafeInteger(r.allocations) || r.allocations <= 0,
            )
        )
            throw new Error("Missing completed native allocations");
        if (
            (task.kind === "diagnostics" || task.kind === "pike") &&
            (metrics.nativeFirstUnit !== true || metrics.nativeAppend !== true)
        )
            throw new Error(
                "Native diagnostic build did not capture the existing scanner and append helpers",
            );
        if (
            task.kind === "pike" &&
            !metrics.pike.some(
                (r) =>
                    r.switched.counts.pikeSwitches > 0 &&
                    r.switched.counts.pikeEntries > 0,
            )
        )
            throw new Error("No witnessed Pike fallback entry");
    }
}
const measured = samples.filter((s) => !s.warmup);
const summary = {};
function add(key, values) {
    const stats = summarize(values);
    if (stats.n !== runs)
        throw new Error("Missing measured samples for " + key);
    summary[key] = { ...stats, iqr: stats.q3 - stats.q1 };
}
for (const task of tasks) {
    const group = measured.filter(
        (s) => s.variant === task.variant && s.kind === task.kind,
    );
    const key = task.variant + "/" + task.kind;
    if (task.kind === "end-to-end") {
        for (const name of Object.keys(group[0].metrics).filter(
            (k) => k !== "check",
        ))
            add(
                key + "/" + name,
                group.map((s) => s.metrics[name]),
            );
    } else if (task.kind === "pike") {
        for (let index = 0; index < group[0].metrics.pike.length; index++) {
            for (const section of [
                "ordinaryProfile",
                "switched",
                "forcedProfile",
            ]) {
                const records = group.map(
                    (s) => s.metrics.pike[index][section],
                );
                if (records[0] === null) continue;
                for (const metric of ["counts", "exclusiveMs"])
                    for (const name of Object.keys(records[0][metric]))
                        add(
                            `${key}/${index}/${section}/${metric}/${name}`,
                            records.map((r) => r[metric][name] || 0),
                        );
            }
        }
    } else {
        for (const record of group[0].metrics.records) {
            const records = group.map((s) =>
                s.metrics.records.find((r) => r.mode === record.mode),
            );
            add(
                key + "/" + record.mode + "/elapsedMs",
                records.map((r) => r.elapsedMs),
            );
            if (record.allocations !== null)
                add(
                    key + "/" + record.mode + "/allocations",
                    records.map((r) => r.allocations),
                );
            if (record.profile)
                for (const section of ["counts", "exclusiveMs", "calls"])
                    for (const name of Object.keys(record.profile[section]))
                        add(
                            key +
                                "/" +
                                record.mode +
                                "/" +
                                section +
                                "/" +
                                name,
                            records.map((r) => r.profile[section][name] || 0),
                        );
        }
    }
}
writeFileSync(join(output, "summary.json"), JSON.stringify(summary, null, 2));
const rows = Object.entries(summary).map(([key, s]) => [
    key,
    s.n,
    fmtSpread(s),
    fmtSpread(s, "range"),
    s.iqr.toFixed(4),
]);
const nodeMedian = summary["node/end-to-end/execLoop"].median;
const ratios = variants.map(
    (v) =>
        `${v.name}/Node execLoop: ${(summary[v.name + "/end-to-end/execLoop"].median / nodeMedian).toFixed(3)}× (target ≤5×).`,
);
const bottlenecks = variants.map((v) => {
    const prefix = v.name + "/diagnostics/production/exclusiveMs/";
    const phase = (name) => summary[prefix + name]?.median || 0;
    const groups = {
        compile: phase("compile") + phase("compileUncached"),
        prepare: phase("prepare") + phase("assemble"),
        search:
            phase("search") + phase("prefixSearch") + phase("firstUnitSearch"),
        matching: phase("execute") + phase("run") + phase("digitRun"),
        copying: phase("captureCopy"),
        substrings: phase("substring"),
        materialization:
            phase("exec") + phase("resultMaterialization") + phase("indices"),
        nativeDigitExec: phase("nativeDigitExec"),
    };
    const largest = Object.entries(groups).sort((a, b) => b[1] - a[1])[0];
    return `${v.name}: largest diagnostic exclusive phase is **${largest[0]}** (${largest[1].toFixed(3)} ms). Instrumentation overhead prevents treating this as an uninstrumented percentage. Phase medians: ${JSON.stringify(groups)}.`;
});
const pikeRows = measured
    .filter((s) => s.kind === "pike" && s.run === 0)
    .flatMap((s) =>
        s.metrics.pike.map((r) => [
            s.variant,
            `/${r.pattern}/${r.flags}`.replaceAll("|", "\\|"),
            r.eligible,
            r.ordinaryProfile.counts.pikeEntries,
            r.switched.counts.pikeEntries,
            r.switched.counts.switchBacktracks,
            r.forcedProfile?.counts.pikeEntries ?? "ineligible",
            r.agreement ?? "ineligible",
            r.oracleAgreement,
        ]),
    );
writeFileSync(
    join(output, "report.md"),
    [
        "# RegExp capture profile (#713)",
        "",
        "```json",
        JSON.stringify(metadata, null, 2),
        "```",
        "",
        ...ratios,
        "",
        ...bottlenecks,
        "",
        "Timings in ms; allocation-only and VM diagnostic rows are excluded from performance ratios. Node allocation counts are unavailable. All raw process output, excluded warm-ups, Pike eligibility/switch/forced agreement records, build costs and generated sources accompany this report.",
        "",
        mdTable(
            ["Metric", "n", "Median (Q1–Q3)", "Median (min–max)", "IQR"],
            rows,
        ),
        "",
        "## Native builds",
        "",
        mdTable(
            ["Variant", "Kind", "Build seconds", "Bytes", "Build RSS MB"],
            builds.map((b) => [b.variant, b.kind, b.seconds, b.bytes, b.rssMB]),
        ),
        "",
        "## Pike witnesses (first measured run; distributions above)",
        "",
        mdTable(
            [
                "Variant",
                "Pattern",
                "Eligible",
                "Ordinary entries",
                "Budget-0 entries",
                "Switch backtracks",
                "Forced entries",
                "Agreement",
                "Node agreement",
            ],
            pikeRows,
        ),
        "",
    ].join("\n"),
);
console.log(join(output, "report.md"));
