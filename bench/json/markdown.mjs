import { fmt, fmtSpread, mdTable } from "../lib/stats.mjs";

export function render(report) {
    const { schema, info, fixtures, raw, builds, results, rules, comparison } =
        report;
    const { machine, versions, runtimes } = info;
    const runtimesUsed = [...new Set(["node", ...runtimes])].map(
        (rt) => rt + " " + versions[rt],
    );
    const lines = [
        "# JSON benchmark (" + schema + ")",
        `Validation passed. ${info.date} · compiler commit \`${versions.commit}\` · ${info.target}`,
        info.replay
            ? `Verification uses ${info.replay.protocol} with ${info.replay.repetitions} operations per supported fixture phase and runtime.`
            : "Legacy report with unknown replay coverage.",
        `${machine.platform} · ${machine.cpu} · ${machine.cpus} logical CPUs · ${machine.memoryGB} GiB · governor ${machine.governor ?? "unavailable"}`,
        `${runtimesUsed.join(", ")}. Measured ${runtimes.join(", ")} in ${info.mode} mode. Each run starts a fresh process and measures one cold operation before warmup. Diagnostics ${info.diagnostics ? "on" : "off"}.`,
        `\`--runs ${info.runs} --warmups ${info.warmups} --iterations ${info.iterations}\` (discard warmups, retain warmed iterations).`,
        `[Raw samples](${raw.directory}/${raw.samples}) · [Child log](${raw.directory}/${raw.children}). Sequence numbers identify processes. A dash means unavailable or inapplicable.`,
        "## Fixtures",
        mdTable(
            ["Case", "Seed", "UTF-8 bytes", "SHA-256", "Parsed checksum"],
            Object.entries(fixtures)
                .filter(([, f]) => f.spec)
                .map(([id, { spec, expected }]) => [
                    id,
                    spec.seed,
                    expected.inputBytes ?? expected.outputBytes,
                    expected.inputSha256 ?? expected.outputSha256,
                    expected.valueChecksum ?? "—",
                ]),
        ),
        "## Timings",
        `Each process contributes one median to the warmed distribution. p95 requires ${rules.p95Processes} processes. Rates use the warmed median, decimal MB and logical object rows. Ratios divide elapsed time by the reference runtime for the same phase. Direct bytes use stringify-encode as the reference.`,
        "Startup measures whole-process wall time. Control phases keep the original scripts and share a process. Control scales are " +
            Object.entries(fixtures)
                .filter(([, f]) => !f.spec)
                .map(([id, f]) => id + " ×" + f.scale)
                .join(", ") +
            ".",
        mdTable(
            [
                "Case",
                "Phase",
                "Runtime",
                "Metric",
                "Median (Q1–Q3), ms",
                "IQR, ms",
                "p95, ms",
                "MB/s",
                "Objects/s",
                "/ Node",
                "/ Bun",
                "Samples",
            ],
            results.flatMap((row) => {
                const key = [row.id, row.phase, row.rt];
                if (row.unsupported)
                    return [[...key, row.unsupported, ...Array(8).fill("—")]];
                return Object.entries(row.timings).map(([name, s]) => [
                    ...key,
                    name.slice(0, -2),
                    fmtSpread(s),
                    fmt(s.iqr),
                    fmt(s.p95),
                    fmt(name === "warmMs" ? row.utf8MBps : null),
                    fmt(name === "warmMs" ? row.objectsPerSecond : null),
                    fmt(row.ratios.node?.[name]),
                    fmt(row.ratios.bun?.[name]),
                    row.sequences.join(", "),
                ]);
            }),
        ),
        "## Memory",
        "Whole-process peak RSS uses fresh timing processes. Phase RSS is a sampled lower bound from a separate diagnostic process. Separate event probes measure V8 isolate allocation deltas and GC event durations on Node, and managed allocation, copy and capacity counters on Nona. All sizes are bytes.",
        mdTable(
            [
                "Case",
                "Phase",
                "Runtime",
                "Peak RSS (Q1–Q3)",
                "RSS n",
                "Phase RSS",
                "V8 allocated",
                "GC events",
                "GC duration (ms)",
                "Managed allocations",
                "Managed requested",
                "Growth copies",
                "Final copies",
                "Growth peak",
                "Final overlap peak",
            ],
            results
                .filter((row) => !row.unsupported)
                .map((row) => {
                    const e = row.phaseMemory?.events;
                    return [
                        row.id,
                        row.phase,
                        row.rt,
                        fmtSpread(row.peakRssBytes),
                        row.peakRssBytes?.n ?? 0,
                        row.phaseMemory?.sampledPeakRssBytes,
                        e?.totalAllocatedBytes,
                        e?.gcCount,
                        fmt(e?.gcPauseMs),
                        e?.managedAllocations,
                        e?.managedRequestedTotal,
                        e?.builderCopied,
                        e?.finalCopied,
                        e?.builderOldNewPeak,
                        e?.builderFinalOverlapPeak,
                    ].map((v) => v ?? "—");
                }),
        ),
    ];
    if (Object.keys(builds).length)
        lines.push(
            "## Compilation",
            mdTable(
                ["Script", "Seconds", "Executable bytes"],
                Object.entries(builds).map(([name, b]) => [
                    name,
                    b.seconds,
                    b.bytes,
                ]),
            ),
        );
    lines.push(
        "## Advisory regression rules",
        "Compare downloaded summaries offline with `node bench/json/compare.mjs baseline.json current.json [first-candidate.json]`.",
        `Compare matching timing and process RSS medians with at least ${rules.minProcesses} independent samples per side. Skip missing or zero medians and flag either IQR above ${100 * rules.maxRelativeIqr}% of its median as noisy. An increase must reach ${100 * rules.minIncrease}% and exceed ${rules.noiseMultiplier} times the larger IQR. Require the same finding in ${rules.confirmations} independent candidate runs at the same commit against the same baseline. Use \`--baseline previous/json.json\` and add \`--confirm first/json.json\` on the repeat. Findings do not affect validation or exit status.`,
    );
    if (comparison)
        lines.push(
            ...(comparison.legacyReplay?.length
                ? [
                      `Legacy reports with unknown replay coverage include ${comparison.legacyReplay.join(", ")}. Compare timing and RSS only.`,
                  ]
                : []),
            `Baseline commit \`${comparison.baselineCommit}\`, report \`${comparison.baseline}\`.`,
            mdTable(
                [
                    "Case",
                    "Phase",
                    "Runtime",
                    "Metric",
                    "Baseline",
                    "Current",
                    "Ratio",
                    "Prior",
                    "Advisory",
                ],
                comparison.changes.map((c) => [
                    c.id,
                    c.phase,
                    c.rt,
                    c.metric,
                    fmt(c.baseline),
                    fmt(c.current),
                    fmt(c.ratio),
                    c.prior ?? "—",
                    c.status,
                ]),
            ),
        );
    return lines.join("\n\n");
}
