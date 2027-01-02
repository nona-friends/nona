import { median, summarize, fmtSpread, fmt, mdTable } from "../lib/stats.mjs";

// Provisional reporting policy, not CI gates. Startup uses the runtime policy.
export const thresholds = Object.freeze({
    runtime: 10,
    compiler: 15,
    rss: 10,
    size: 5,
    throughput: 10,
    p99: 15,
});
const confidenceLevel = 0.95;
const finite = (v) => Number.isFinite(v) && v >= 0;
const stats = (values) => (values.length ? summarize(values) : null);
export const healthy = (s) =>
    (s.ok === true ||
        (s.availability === "unavailable" && s.cleanupComplete === true)) &&
    !s.error &&
    !s.setupError &&
    !s.signal &&
    !s.timedOut &&
    !s.interrupted?.length &&
    s.cleanupComplete !== false &&
    (s.status == null || s.status === 0) &&
    s.availability !== "failed";

// Distribution-free two-sided CI for a population median. Select the narrowest
// order-statistic interval with binomial coverage >= 95%; no bootstrap RNG and
// no normality assumption. Independence of PROCESS pairs is still an assumption.
function medianInterval(lows, highs) {
    const n = lows.length;
    let probability = 2 ** -n,
        tail = 0,
        selected = null;
    for (let k = 1; k <= Math.floor(n / 2); k++) {
        tail += probability;
        const coverage = 1 - 2 * tail;
        if (coverage < confidenceLevel) break;
        selected = { index: k - 1, coverage };
        probability *= (n - k + 1) / k;
    }
    if (!selected)
        return {
            level: confidenceLevel,
            coverage: null,
            low: null,
            high: null,
        };
    return {
        level: confidenceLevel,
        coverage: selected.coverage,
        low: [...lows].sort((a, b) => a - b)[selected.index],
        high: [...highs].sort((a, b) => a - b)[n - 1 - selected.index],
    };
}

function definitions(group) {
    const { kind, records } = group;
    const metric = (name, threshold, options = {}) => ({
        name,
        threshold,
        direction: "lower",
        unit: "ms",
        ...options,
    });
    if (kind === "rss" || kind.endsWith("-rss"))
        return [metric("peakRssBytes", thresholds.rss, { unit: "bytes" })];
    if (kind === "compile-node" || kind === "compile-native")
        return [
            metric("wallMs", thresholds.compiler),
            metric("executableBytes", thresholds.size, { unit: "bytes" }),
        ];
    if (kind === "http-timing")
        return [
            metric("throughput", thresholds.throughput, {
                direction: "higher",
                unit: "requests/s",
            }),
            metric("p50Ms", null, { observational: true }),
            metric("p95Ms", null, { observational: true }),
            metric("p99Ms", thresholds.p99, { observational: true }),
        ];
    const repeated = kind === "in-process";
    const phases = new Set(
        records.flatMap((s) =>
            repeated
                ? (s.iterations ?? []).flatMap((i) =>
                      Object.keys(i.result ?? {}),
                  )
                : Object.keys(s.phases ?? {}),
        ),
    );
    phases.delete("check");
    return [
        metric(repeated ? "repeatedMs" : "wallMs", thresholds.runtime),
        ...[...phases]
            .sort()
            .map((phase) =>
                metric(
                    `${repeated ? "repeatedPhases" : "phases"}.${phase}`,
                    thresholds.runtime,
                ),
            ),
    ];
}

function value(sample, name) {
    if (name === "repeatedMs" || name.startsWith("repeatedPhases.")) {
        const iterations = (sample.iterations ?? []).filter((i) => !i.warmup);
        const values = iterations.map((i) =>
            name === "repeatedMs" ? i.wallMs : i.result?.[name.split(".")[1]],
        );
        return values.length && values.every(finite) ? median(values) : null;
    }
    return name.startsWith("phases.")
        ? sample.phases?.[name.split(".")[1]]
        : sample[name];
}

function compareMetric(group, definition) {
    const {
        name,
        threshold,
        unit,
        direction,
        observational = false,
    } = definition;
    const pairs = new Map();
    for (const pair of group.planned ?? []) pairs.set(pair, []);
    for (const s of group.records) {
        const records = pairs.get(s.pair) ?? [];
        records.push(s);
        pairs.set(s.pair, records);
    }
    const valid = [],
        excludedPairs = [];
    let failed = false;
    for (const [pair, records] of pairs) {
        const base = records.find((s) => s.revision === "base");
        const candidate = records.find((s) => s.revision === "candidate");
        let reason;
        if (!records.length) reason = "missing planned pair";
        else if (group.planned && !group.planned.has(pair))
            reason = "unexpected pair";
        else if (
            !Number.isInteger(pair) ||
            pair < 0 ||
            records.length !== 2 ||
            !base ||
            !candidate
        )
            reason = "missing, duplicate or malformed revision pair";
        else if (!records.every(healthy)) reason = "failed measurement";
        else if (
            !records.every(
                (s) =>
                    s.availability !== "unavailable" && finite(value(s, name)),
            )
        )
            reason = "metric unavailable or invalid";
        if (reason) {
            failed ||= records.some((s) => {
                const v = value(s, name);
                return !healthy(s) || (v != null && !finite(v));
            });
            excludedPairs.push({ pair, reason, records });
            continue;
        }
        const b = value(base, name),
            c = value(candidate, name);
        const change = b > 0 ? 100 * (c / b - 1) : null;
        const orderValid =
            records.every(
                (s) =>
                    Array.isArray(s.order) &&
                    s.order.length === 2 &&
                    s.order[0] !== s.order[1] &&
                    [0, 1].includes(s.position) &&
                    s.order[s.position] === s.revision &&
                    s.order.every((r, i) => r === base.order?.[i]),
            ) && base.position !== candidate.position;
        // A whole timer tick on each endpoint is deliberately conservative.
        // Original native phase clocks may be coarser than Node's outer clock.
        const resolution = (s) =>
            unit === "ms" ? (finite(s.resolutionMs) ? s.resolutionMs : 1) : 0;
        const qb = resolution(base),
            qc = resolution(candidate);
        const low = b > qb ? 100 * (Math.max(0, c - qc) / (b + qb) - 1) : null;
        const high = b > qb ? 100 * ((c + qc) / (b - qb) - 1) : null;
        valid.push({
            pair,
            base: b,
            candidate: c,
            changePercent: change,
            low,
            high,
            order: orderValid
                ? base.position === 0
                    ? "base-first"
                    : "candidate-first"
                : "unknown",
            baseInner: (base.iterations ?? []).filter((i) => !i.warmup).length,
            candidateInner: (candidate.iterations ?? []).filter(
                (i) => !i.warmup,
            ).length,
        });
    }
    const changes = valid.map((p) => p.changePercent).filter(Number.isFinite);
    const bounded = valid.every(
        (p) => Number.isFinite(p.low) && Number.isFinite(p.high),
    );
    const confidence = medianInterval(
        bounded ? valid.map((p) => p.low) : [],
        bounded ? valid.map((p) => p.high) : [],
    );
    const order = Object.fromEntries(
        ["base-first", "candidate-first", "unknown"].map((key) => [
            key,
            stats(
                valid
                    .filter((p) => p.order === key)
                    .map((p) => p.changePercent)
                    .filter(Number.isFinite),
            ),
        ]),
    );
    const reasons = [];
    if (excludedPairs.length)
        reasons.push(
            "Missing, failed or unavailable metric pairs; incomplete coverage",
        );
    if (confidence.low === null)
        reasons.push(
            "Insufficient independent process pairs or timer resolution",
        );
    if (
        (order["base-first"]?.n ?? 0) < 3 ||
        (order["candidate-first"]?.n ?? 0) < 3 ||
        order.unknown
    )
        reasons.push("Insufficient balanced revision order coverage");
    else if (
        Math.abs(order["base-first"].median - order["candidate-first"].median) >
        (threshold ?? 10)
    )
        reasons.push("Revision order effects exceed the provisional threshold");
    if (observational)
        reasons.push("Observational metric; no confirmed performance finding");
    const sign = direction === "higher" ? -1 : 1;
    const degradationLow = sign === 1 ? confidence.low : -confidence.high;
    const degradationHigh = sign === 1 ? confidence.high : -confidence.low;
    let outcome = valid.length ? "inconclusive" : "unavailable";
    if (!reasons.length && threshold !== null) {
        // A ratio such as 105/100 can round just above an exact 5% boundary.
        const roundoff = 64 * Number.EPSILON * Math.max(100, threshold);
        if (degradationLow > threshold + roundoff) outcome = "regression";
        else if (degradationHigh < -threshold - roundoff)
            outcome = "improvement";
        else
            reasons.push(
                "Confidence interval overlaps the provisional noise/threshold band",
            );
    }
    return {
        workload: group.workload,
        kind: group.kind,
        cache: group.cache,
        metric: name,
        unit,
        direction,
        thresholdPercent: threshold,
        observational,
        base: stats(valid.map((p) => p.base)),
        candidate: stats(valid.map((p) => p.candidate)),
        pairedChange: stats(changes),
        pairedSamples: valid,
        excludedPairs,
        counts: {
            planned: group.planned?.size,
            attempted: [...pairs.values()].filter((r) => r.length).length,
            paired: valid.length,
            excluded: excludedPairs.length,
            baseInnerIterations: valid.reduce((n, p) => n + p.baseInner, 0),
            candidateInnerIterations: valid.reduce(
                (n, p) => n + p.candidateInner,
                0,
            ),
        },
        confidence: {
            ...confidence,
            method: "exact-binomial-median",
            assumptions:
                "independent process pairs; unadjusted per-metric interval",
        },
        order,
        outcome,
        reasons,
        failed,
    };
}

export function compareSamples(samples, plan) {
    const groups = new Map();
    const group = (s) => {
        const key = JSON.stringify([s.workload, s.kind, s.cache]);
        if (!groups.has(key))
            groups.set(key, {
                workload: s.workload,
                kind: s.kind,
                cache: s.cache,
                planned: plan ? new Set() : null,
                records: [],
            });
        return groups.get(key);
    };
    for (const s of plan ?? [])
        if (s.included && !s.warmup && !s.diagnostic)
            group(s).planned.add(s.pair);
    for (const s of samples)
        if (s.included && !s.warmup && !s.diagnostic) group(s).records.push(s);
    const metrics = [...groups.values()].flatMap((g) =>
        definitions(g).map((d) => compareMetric(g, d)),
    );
    // Present controls side by side, never divide away a broad regression.
    const controls = [];
    for (const kind of ["fresh-process", "in-process"]) {
        const prefix = kind === "in-process" ? "repeatedPhases" : "phases";
        const find = (workload, metric) =>
            metrics.find(
                (m) =>
                    m.workload === workload &&
                    m.kind === kind &&
                    m.metric === metric,
            ) ?? null;
        for (const [name, sensitive, control] of [
            [
                "log-scan capture / replaceAll",
                find("log-scan", `${prefix}.execLoop`),
                find("log-scan", `${prefix}.replaceAll`),
            ],
            [
                "Acorn / monomorphic",
                find("acorn", `${prefix}.parse`),
                find("monomorphic", `${prefix}.execute`),
            ],
        ])
            controls.push({
                name,
                kind,
                sensitive,
                control,
                coverage:
                    sensitive?.counts.paired && control?.counts.paired
                        ? "available"
                        : "unavailable",
            });
    }
    for (const metric of ["throughput", "p99Ms"]) {
        const find = (workload) =>
            metrics.find(
                (m) =>
                    m.workload === workload &&
                    m.kind === "http-timing" &&
                    m.metric === metric,
            ) ?? null;
        const sensitive = find("http-json"),
            control = find("http-bytes");
        controls.push({
            name: "HTTP JSON / bytes",
            metric,
            sensitive,
            control,
            coverage:
                sensitive?.counts.paired && control?.counts.paired
                    ? "available"
                    : "unavailable",
        });
    }
    for (const [name, metric, kind] of [
        ["startup", "wallMs", "fresh-process"],
        ["size", "executableBytes", "compile-node"],
    ]) {
        const sensitive =
            metrics.find(
                (m) =>
                    m.workload === "hello" &&
                    m.metric === metric &&
                    m.kind === kind &&
                    m.cache === "disabled",
            ) ?? null;
        controls.push({
            name,
            sensitive,
            control: null,
            coverage: sensitive?.counts.paired ? "available" : "unavailable",
        });
    }
    return {
        mode: "reporting",
        thresholds,
        metrics,
        controls,
        diagnostics: samples.filter((s) => s.diagnostic),
        firstInvocations: samples.filter(
            (s) => s.kind === "first-invocation" || s.kind === "http-first",
        ),
    };
}

export function renderComparisonMarkdown(report) {
    const comparison = report.comparisons ?? report;
    const escape = (text) =>
        String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
    const revision = (name) => {
        const r = report.revisions?.[name];
        return r?.sha
            ? `[${r.sha}](https://github.com/nona-friends/nona/commit/${r.sha})`
            : "unavailable";
    };
    return [
        "# Performance comparison",
        "",
        "Reporting only; performance findings are non-gating. Correctness/infrastructure failures remain fatal.",
        `Base: ${revision("base")} · Candidate: ${revision("candidate")}`,
        "",
        "Medians (IQR); changes are candidate/base − 1 in percent. Independent process pairs supply confidence; inner iterations do not. Positive change is worse for lower-is-better metrics, better for throughput. Intervals are unadjusted per metric, not experiment-wide confidence.",
        "",
        mdTable(
            [
                "Workload / kind / cache / metric (unit)",
                "Base median (IQR)",
                "Candidate median (IQR)",
                "Paired change % (IQR)",
                comparison.metrics[0]?.counts.planned == null
                    ? "Pairs used / attempted"
                    : "Pairs used / planned",
                "95% median CI %",
                "Threshold %",
                "Outcome / reason",
            ],
            comparison.metrics.map((m) => [
                escape(
                    `${m.workload} / ${m.kind} / ${m.cache} / ${m.metric} (${m.unit})`,
                ),
                fmtSpread(m.base),
                fmtSpread(m.candidate),
                fmtSpread(m.pairedChange),
                `${m.counts.paired}/${m.counts.planned ?? m.counts.attempted}`,
                m.confidence.low === null
                    ? "unavailable"
                    : `${fmt(m.confidence.low)}–${fmt(m.confidence.high)}`,
                m.thresholdPercent ?? "unconfigured",
                escape(`${m.outcome}: ${m.reasons.join("; ")}`),
            ]),
        ),
        "",
        "## Controls (absolute changes; no normalization)",
        "",
        mdTable(
            ["Control pair", "Context", "Sensitive", "Control", "Coverage"],
            comparison.controls.map((c) => [
                c.name,
                c.kind ?? c.metric ?? "",
                c.sensitive?.outcome ?? "unavailable",
                c.control?.outcome ?? "unavailable",
                c.coverage,
            ]),
        ),
        "",
        `First invocations: ${comparison.firstInvocations.length} separate raw observations; excluded from repeated timing inference.`,
        `Diagnostics: ${comparison.diagnostics.length} separate raw observations; excluded from final timings. Short HTTP p99 remains observational.`,
        "",
        mdTable(
            [
                "Diagnostic / workload / revision",
                "Availability",
                "Allocation count",
                "Reason / error",
            ],
            comparison.diagnostics.map((s) => [
                escape(`${s.kind} / ${s.workload} / ${s.revision}`),
                healthy(s) ? (s.availability ?? "available") : "failed",
                Number.isFinite(s.allocations) ? s.allocations : "unavailable",
                escape(s.reason ?? (s.error ? JSON.stringify(s.error) : "")),
            ]),
        ),
        "",
    ].join("\n");
}
