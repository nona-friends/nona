// A standalone receipt-to-report self-test; --hosted also exercises real child
// measurements with an isolated latency fixture. Never alters production inputs.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { summarizeSamples, successful } from "./protocol.mjs";
import { renderComparisonMarkdown } from "./comparison.mjs";
import { measureProcess } from "./process.mjs";

export async function runSynthetic({ out, mode, hosted = false }) {
    if (!out || !["unchanged", "slowdown", "failure"].includes(mode))
        throw new Error(
            "Usage: synthetic.mjs --mode unchanged|slowdown|failure --out NEW_DIRECTORY [--hosted]",
        );
    if (
        hosted &&
        (process.env.GITHUB_ACTIONS !== "true" ||
            process.env.RUNNER_ENVIRONMENT !== "github-hosted")
    )
        throw new Error(
            "Real synthetic measurements require a GitHub-hosted runner",
        );
    out = resolve(out);
    mkdirSync(out); // Fresh artifacts only; a retry must not mix independent runs.
    const fixture = join(
        dirname(fileURLToPath(import.meta.url)),
        "fixtures/synthetic-workload.mjs",
    );
    const samples = [];
    const rawFile = join(out, "samples.jsonl");
    const stream = (sample) => {
        samples.push(sample);
        // Rewrite this tiny fixture file so partial evidence survives failures.
        writeFileSync(
            rawFile,
            samples.map((s) => JSON.stringify(s) + "\n").join(""),
        );
    };
    for (let pair = 0; pair < 9; pair++) {
        const order = pair % 2 ? ["candidate", "base"] : ["base", "candidate"];
        for (const [position, revision] of order.entries()) {
            const failure = mode === "failure" && revision === "candidate";
            const result = hosted
                ? await measureProcess({
                      command: [process.execPath, fixture, revision, mode],
                      cwd: out,
                      env: process.env,
                      directory: join(out, `${pair}-${revision}`),
                      timeoutSeconds: 5,
                  })
                : {
                      status: failure ? 7 : 0,
                      wallMs:
                          mode === "slowdown" && revision === "candidate"
                              ? 150
                              : 100,
                      stdout: failure ? "" : '{"check":741}\n',
                      stderr: failure ? "synthetic correctness failure\n" : "",
                      error: null,
                      signal: null,
                      timedOut: false,
                      cleanupComplete: true,
                  };
            const ok =
                successful(result) && result.stdout.trim() === '{"check":741}';
            stream({
                schemaVersion: 1,
                workload: "synthetic-latency",
                kind: "fresh-process",
                cache: "disabled",
                pair,
                order,
                position,
                revision,
                included: true,
                ...result,
                ok,
            });
            if (result.cleanupComplete === false)
                throw new Error(
                    "Synthetic process cleanup failed; retained partial raw evidence",
                );
        }
    }
    const report = {
        ...summarizeSamples(samples),
        synthetic: true,
        source: hosted ? "measured-child-processes" : "deterministic-receipts",
        revisions: null,
    };
    report.expectedOutcome =
        mode === "slowdown"
            ? "regression"
            : mode === "failure"
              ? "unavailable"
              : "inconclusive";
    report.validationPassed =
        report.comparisons.metrics[0]?.outcome === report.expectedOutcome;
    writeFileSync(
        join(out, "summary.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    writeFileSync(join(out, "summary.md"), renderComparisonMarkdown(report));
    return report;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    try {
        const args = process.argv.slice(2),
            options = {};
        for (let i = 0; i < args.length; i++) {
            const key = args[i];
            if (key === "--hosted" && !options.hosted) options.hosted = true;
            else if (
                ["--out", "--mode"].includes(key) &&
                args[i + 1] &&
                !options[key.slice(2)]
            )
                options[key.slice(2)] = args[++i];
            else
                throw new Error(
                    "Invalid or duplicate synthetic fixture option",
                );
        }
        const report = await runSynthetic(options);
        // A regression is a successful detector exercise, never an exit failure.
        if (!report.complete || !report.validationPassed) process.exitCode = 1;
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    }
}
