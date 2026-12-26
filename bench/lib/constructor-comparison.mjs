import assert from "node:assert/strict";

export const pairs = 12;
export const policies = ["current", "repeated"];

export function configureBuild(env, mode, policy) {
    // Any nonempty value enables shape counters, including "0". Their
    // registrations persist across compilations in the driver process.
    delete env.NONA_SHAPE_STATS;
    env.NONA_MEMORY_DIAGNOSTICS = mode === "census" ? "1" : "0";
    env.NONA_CONSTRUCTOR_CAPACITY = policy;
}

const outliers = ["wide-first", "wide-last", "rare"];
export const cases = ["narrow", "wide", ...outliers, "alternating", "inherited"]
    .flatMap((scenario) =>
        ["cold", "narrow-wide", "wide-narrow"].map((order) => ({
            scenario,
            order,
        })),
    )
    .concat({ scenario: "acorn", order: "cold" });

function distribution(values) {
    assert.ok(
        values.every((x) => Number.isFinite(x) && x > 0),
        "Invalid measurement",
    );
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return {
        median:
            sorted.length % 2
                ? sorted[mid]
                : (sorted[mid - 1] + sorted[mid]) / 2,
        low: sorted.at(values.length === pairs ? 2 : 0),
        high: sorted.at(values.length === pairs ? -3 : -1),
    };
}

function summarize(rows, policy) {
    const {
        storage: { delta, after, bytesPerAdditionalInstance },
    } = rows[0];
    const { cache } = rows[1];
    const timing = rows.slice(2);
    assert.ok(
        delta.liveInstances > 0 && bytesPerAdditionalInstance > 0,
        "Empty cohort",
    );
    assert.equal(
        bytesPerAdditionalInstance,
        (delta.objectBytes + delta.backingBytes) / delta.liveInstances,
    );
    assert.ok(
        cache.reads > 0 && cache.misses >= 0 && cache.misses <= cache.reads,
    );
    const metadata = after.shapeBytes + after.transitionTableBytes;
    assert.equal(after.shapeBytes, after.shapes * 96, "Recheck shape layout");
    if (policy === "repeated") {
        assert.ok(
            after.shapes <= 2 ** 20 && metadata <= 232 * 2 ** 20,
            "Over metadata budget",
        );
    }
    return {
        policy,
        live: delta.liveInstances,
        bytesPerAdditionalInstance,
        unused: delta.unusedInlineSlots,
        backing: delta.backingBytes,
        unusedBacking: delta.unusedBackingSlots,
        shapes: after.shapes,
        tables: after.transitionTableBytes,
        metadata,
        total: delta.objectBytes + delta.backingBytes + metadata,
        ...cache,
        throughput: distribution(timing.map((x) => x.unitsPerSecond)),
        rss: distribution(timing.map((x) => x.peakRssBytes)),
    };
}

// Compare only adjacent runs of one workload on this host. Never pool OSes.
export function compare(report) {
    const { runs, builds, smoke, repetitions } = report;
    assert.equal(repetitions, smoke ? 1 : pairs);
    assert.equal(report.size, smoke ? 1000 : 100000);
    assert.equal(report.tail, report.size / 10);
    assert.equal(report.scale, smoke ? "0.1" : "1");
    assert.equal(report.propertyCache, "adaptive");
    assert.equal(report.acorn.version, "8.18.0");
    assert.equal(builds.length, 12);
    for (const name of ["synthetic", "acorn"]) {
        for (const mode of ["census", "cache", "production"]) {
            const both = builds.filter(
                (b) => b.name === name && b.mode === mode,
            );
            assert.deepEqual(
                both.map((b) => b.policy),
                policies,
            );
            assert.deepEqual(
                both.map((b) => b.shapeLimit),
                [2 ** 20, 2 ** 20 - 65],
            );
            assert.equal(
                both[0].sourceSha256,
                both[1].sourceSha256,
                "Different source",
            );
            assert.notEqual(
                both[0].imageSha256,
                both[1].imageSha256,
                "Identical images",
            );
        }
    }
    const modes = ["census", "cache", ...Array(repetitions).fill("production")];
    assert.equal(
        runs.length,
        cases.length * modes.length * 2,
        "Incomplete matrix",
    );
    const reasons = [];
    let baseline = 0,
        candidate = 0;
    const results = cases.map(({ scenario, order }) => {
        const key = scenario + "/" + order;
        const rows = runs.filter(
            (r) => r.scenario === scenario && r.order === order,
        );
        assert.equal(rows.length, modes.length * 2, key);
        const byPolicy = { current: [], repeated: [] };
        for (const [i, mode] of modes.entries()) {
            const trial = Math.max(i - 2, 0);
            for (let j = 0; j < 2; ++j) {
                const r = rows[2 * i + j];
                assert.equal(r.mode, mode, key);
                assert.equal(r.trial, trial, key);
                assert.equal(
                    r.policy,
                    policies[(trial + j) % 2],
                    "Wrong pair order " + key,
                );
                assert.equal(
                    r.check,
                    rows[0].check,
                    "Checksum mismatch " + key,
                );
                byPolicy[r.policy].push(r);
            }
        }
        const current = summarize(byPolicy.current, "current");
        const repeated = summarize(byPolicy.repeated, "repeated");
        assert.equal(
            current.live,
            repeated.live,
            "Changed live population " + key,
        );
        if (scenario !== "acorn")
            assert.equal(current.live, report.size + report.tail);
        const throughputRatio = distribution(
            byPolicy.repeated
                .slice(2)
                .map(
                    (r, i) =>
                        r.unitsPerSecond /
                        byPolicy.current[i + 2].unitsPerSecond,
                ),
        );
        if (throughputRatio.low < 0.98) reasons.push(key + " throughput");
        if (repeated.total > current.total * 1.02) reasons.push(key + " space");
        if (
            scenario === "acorn" &&
            repeated.rss.median > current.rss.median * 1.05
        )
            reasons.push("Acorn RSS");
        if (outliers.includes(scenario)) {
            baseline += current.total;
            candidate += repeated.total;
        }
        return {
            scenario,
            order,
            check: rows[0].check,
            current,
            repeated,
            throughputRatio,
        };
    });
    const savings = 1 - candidate / baseline;
    if (candidate > baseline * 0.95)
        reasons.push("Insufficient outlier savings");
    const outcome = smoke
        ? "Smoke only"
        : reasons.length
          ? "Retain current"
          : "Meets criteria on this host";
    return { outcome, savings, reasons: smoke ? [] : reasons, results };
}

export function markdown(report, comparison) {
    const lines = [
        "## Constructor capacity on " +
            report.target +
            " · " +
            comparison.outcome,
        "",
        [
            report.commit + (report.dirty ? " (dirty)" : ""),
            report.date,
            report.cpu,
            report.os,
            report.node,
        ].join(" · "),
        "",
        "Outlier savings " +
            (comparison.savings * 100).toFixed(2) +
            "%. " +
            comparison.reasons.join(", "),
        "",
        "Storage in bytes. Slots are unused inline and unused backing slots. Metadata includes tables. Median rates are objects/s or Acorn parses/s. The repeated rows give paired rate ratios as median [3rd, 10th] over 12 pairs (single observations for smoke).",
        "",
        "| Case | Warm-up | Policy | Live | B/live | Slots | Lists | Shapes | Tables | Metadata | Total | Misses/reads | Rate | Peak RSS | Ratio |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ];
    for (const {
        scenario,
        order,
        current,
        repeated,
        throughputRatio: r,
    } of comparison.results) {
        for (const m of [current, repeated]) {
            const ratio =
                m === current
                    ? ""
                    : r.median.toFixed(3) +
                      " [" +
                      r.low.toFixed(3) +
                      ", " +
                      r.high.toFixed(3) +
                      "]";
            lines.push(
                "| " +
                    [
                        scenario,
                        order,
                        m.policy,
                        m.live,
                        m.bytesPerAdditionalInstance.toFixed(2),
                        m.unused + "/" + m.unusedBacking,
                        m.backing,
                        m.shapes,
                        m.tables,
                        m.metadata,
                        m.total,
                        m.misses + "/" + m.reads,
                        m.throughput.median.toFixed(2),
                        m.rss.median,
                        ratio,
                    ].join(" | ") +
                    " |",
            );
        }
    }
    return lines.join("\n") + "\n";
}
