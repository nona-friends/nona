// Report a candidate independently for each native runner. Keep dense and
// Unicode controls visible for review before applying a cutoff to production.
export function scannerSummary(report) {
    const { target, smoke, setup, scanners, sizes } = report;
    const row = (...values) => "| " + values.join(" | ") + " |";
    const summary = [
        "# JSON quoting on " +
            target +
            " at " +
            report.commit +
            (report.status ? " (working tree changes)" : ""),
        smoke
            ? "Local smoke. Shared-host timings are indicative only."
            : "Native hosted run.",
        "",
        "## Identical serializer driver",
        "| Build | Bytes | Delta from adaptive SWAR |",
        "| --- | ---: | ---: |",
        ...Object.entries(report.binaries).map(([name, b]) =>
            row(name, b.bytes, b.deltaFromSwar ?? "—"),
        ),
        "",
        "## Isolated writers",
        "Median ns per call, UTF-16 / UTF-8. The setup control only broadcasts the constants.",
        "",
    ];
    function pair(rows, scanner) {
        const values = rows.filter((r) => r.scanner === scanner);
        return (
            values.map((r) => r.statsNs.median.toFixed(2)).join(" / ") || "—"
        );
    }
    summary.push(
        "Empty call " +
            pair(setup, "empty") +
            ". Setup call " +
            pair(setup, "setup") +
            ".",
        "",
    );
    const columns = [...scanners];
    if (report.avx2Supported && columns.includes("simd")) columns.push("avx2");
    summary.push(
        "| Input | Units | Requested escapes | " + columns.join(" | ") + " |",
        "| --- | ---: | ---: |" + " ---: |".repeat(columns.length),
    );
    const safe = new Map();
    for (const w of report.writers) {
        const density = w.requestedEscapeDensity;
        if (w.alphabet === "ascii" && density === 0)
            safe.set(w.inputUnits, w.rows);
        else if (w.inputUnits !== 64 || ![0, 0.5].includes(density)) continue;
        summary.push(
            row(
                w.alphabet,
                w.inputUnits,
                100 * density + "%",
                ...columns.map((name) => pair(w.rows, name)),
            ),
        );
    }
    function wins(n) {
        return ["units", "bytes"].every((form) => {
            const median = (name) =>
                safe.get(n)?.find((r) => r.scanner === name && r.form === form)
                    ?.statsNs.median;
            return median("simd") < median("swar");
        });
    }
    const candidate = [8, 16, 32].find((n) => wins(n) && wins(n + 1));
    summary.push(
        "",
        "First sampled ASCII crossover at N and N+1 in both writers (forced SIMD vs SWAR) in units | Configured cutoff",
        "--- | ---",
        (candidate ?? "inconclusive") +
            " | " +
            (report.simdMinUnits ?? "auto omitted"),
    );
    if (scanners.includes("auto")) {
        summary.push(
            "",
            "## Reservation control",
            "Warm automatic serializer medians in ns per call at " +
                sizes.at(-1) +
                " input bytes.",
            "",
            "| Input | Requested escapes | Reservation | UTF-16 | UTF-8 |",
            "| --- | ---: | --- | ---: | ---: |",
        );
        for (const r of report.rows)
            if (
                r.scanner.startsWith("auto") &&
                r.inputUtf16Bytes === sizes.at(-1) &&
                [0, 0.5].includes(r.requestedEscapeDensity)
            )
                summary.push(
                    row(
                        r.alphabet,
                        100 * r.requestedEscapeDensity + "%",
                        r.reservation,
                        r.statsNs.units.median.toFixed(2),
                        r.statsNs.bytes.median.toFixed(2),
                    ),
                );
    }
    return summary.join("\n") + "\n";
}
