export const successful = (r) =>
    r?.status === 0 &&
    !r.signal &&
    !r.timedOut &&
    !r.error &&
    r.cleanupComplete !== false &&
    !r.interrupted?.length;
export const compareResults = (a, b) =>
    successful(a) &&
    successful(b) &&
    a.stdout === b.stdout &&
    a.stderr === b.stderr &&
    a.stdoutSha256 === b.stdoutSha256 &&
    a.stderrSha256 === b.stderrSha256;
export const overhead = (plain, diagnostic) =>
    plain > 0 && diagnostic > 0 ? diagnostic / plain : null;

// Executable identity is a within-revision contract. A legitimate codegen change
// may change every byte between baseline and candidate without violating it.
export function summarizeDeterminism(attempts, config) {
    const groups = [];
    const plain = (config.compilers ?? []).filter(
        (c) => !c.patch && !c.profile,
    );
    for (const revision of new Set(plain.map((c) => c.revision)))
        for (const input of config.cases) {
            const names = plain
                .filter((c) => c.revision === revision)
                .map((c) => c.name);
            const samples = attempts.filter(
                (a) => names.includes(a.compiler) && a.caseName === input.name,
            );
            const expected = names.flatMap((compiler) =>
                (config.budgets ?? [90]).flatMap((timeoutSeconds) =>
                    Array.from({ length: config.repetitions ?? 2 }, (_, i) =>
                        ["empty", "retained"].map((cacheState) => ({
                            compiler,
                            timeoutSeconds,
                            repetition: i + 1,
                            cacheState,
                        })),
                    ).flat(),
                ),
            );
            const complete =
                samples.length === expected.length &&
                expected.every(
                    (e) =>
                        samples.filter((a) =>
                            Object.entries(e).every(
                                ([key, value]) => a[key] === value,
                            ),
                        ).length === 1,
                );
            const hashes = [
                ...new Set(
                    samples
                        .filter(
                            (a) =>
                                successful(a) &&
                                /^[0-9a-f]{64}$/.test(a.outputSha256 ?? ""),
                        )
                        .map((a) => a.outputSha256),
                ),
            ];
            const valid =
                Boolean(revision) &&
                complete &&
                hashes.length === 1 &&
                samples.every(
                    (a) =>
                        successful(a) &&
                        a.validated &&
                        a.outputSha256 === hashes[0],
                );
            groups.push({
                revision,
                caseName: input.name,
                compilers: names,
                expected: expected.length,
                recorded: samples.length,
                complete,
                hashes,
                mismatch: hashes.length > 1,
                valid,
            });
        }
    return {
        scope: "Uninstrumented executable bytes within each revision across hosts, repetitions and empty/retained cache attempts, never across revisions",
        ok: groups.length > 0 && groups.every((g) => g.valid),
        groups,
    };
}

export function renderDeterminism(summary) {
    return [
        "\n## Deterministic executable output\n",
        summary.scope,
        "\n| Revision | Case | Recorded / expected | Byte identity |",
        "| --- | --- | ---: | --- |",
        ...summary.groups.map(
            (g) =>
                `| ${g.revision} | ${g.caseName} | ${g.recorded} / ${g.expected} | ${g.mismatch ? "FAILED: different hashes" : g.valid ? "verified" : "unestablished (incomplete or invalid)"} |`,
        ),
        "\nRaw hashes are retained in determinism.json. Semantic correctness and bootstrap stage equality require their own receipts.\n",
    ].join("\n");
}

// Each build and its executed program need their own usable receipts.
export function hasCompilerMeasurements(attempt) {
    const positive = (n) => Number.isFinite(n) && n > 0;
    return [attempt, attempt?.execution].every(
        (sample) =>
            successful(sample) &&
            positive(sample.elapsedSeconds) &&
            positive(sample.peakRssKiB),
    );
}

// A retained directory may contain only temporary files or empty entries.
function retainedEntries(attempt) {
    const files = attempt.cacheBefore?.files;
    if (attempt.cachePopulatedBefore !== true || !Array.isArray(files))
        return [];
    return files.filter(
        (file) =>
            typeof file?.path === "string" &&
            file.path.endsWith(".bin") &&
            Number.isSafeInteger(file.bytes) &&
            file.bytes > 0,
    );
}

export function hasComparisonCacheEvidence(attempt) {
    if (attempt.cacheState === "empty") return true;
    const audit = attempt.cacheAudit;
    const after = attempt.cacheAfter?.files;
    // The later probe could read a file created or replaced by the timed
    // build. Match at least one read to the same entry in both inventories.
    return (
        attempt.cacheState === "retained" &&
        audit?.successful === true &&
        audit.cacheUnchanged === true &&
        Array.isArray(audit.cacheReadFiles) &&
        Array.isArray(after) &&
        retainedEntries(attempt).some(
            (entry) =>
                audit.cacheReadFiles.includes(entry.path) &&
                /^[0-9a-f]{64}$/.test(entry.sha256) &&
                after.some(
                    (file) =>
                        file?.path === entry.path &&
                        file.bytes === entry.bytes &&
                        file.sha256 === entry.sha256,
                ),
        )
    );
}

export function summarizeRelease(attempts, config, identities) {
    const determinism = summarizeDeterminism(attempts, config);
    const rows = config.cases.flatMap((input) =>
        config.compilers.flatMap((compiler) =>
            ["empty", "retained"].map((cacheState) => {
                const samples = attempts.filter(
                    (a) =>
                        a.compiler === compiler.name &&
                        a.caseName === input.name &&
                        a.cacheState === cacheState,
                );
                const valid =
                    samples.length > 0 &&
                    samples.length === config.repetitions &&
                    determinism.groups.some(
                        (g) =>
                            g.revision === compiler.revision &&
                            g.caseName === input.name &&
                            g.compilers.includes(compiler.name) &&
                            g.valid,
                    ) &&
                    samples.every(hasCompilerMeasurements) &&
                    (cacheState === "empty" ||
                        samples.every((a) => retainedEntries(a).length > 0));
                const times = samples
                    .map((a) => a.elapsedSeconds)
                    .sort((a, b) => a - b);
                const buildMedianSeconds = valid
                    ? (times[Math.floor(times.length / 2)] +
                          times[Math.floor((times.length - 1) / 2)]) /
                      2
                    : null;
                const targetSeconds =
                    compiler.host === "native" && cacheState === "empty"
                        ? (input.targetSeconds ?? null)
                        : null;
                return {
                    caseName: input.name,
                    compiler: compiler.name,
                    host: compiler.host,
                    revision: compiler.revision,
                    cacheState,
                    valid,
                    buildMedianSeconds,
                    peakRssKiB: valid
                        ? Math.max(...samples.map((a) => a.peakRssKiB))
                        : null,
                    targetSeconds,
                    targetMet:
                        targetSeconds !== null && valid
                            ? buildMedianSeconds < targetSeconds
                            : null,
                    targetRatio:
                        targetSeconds !== null && valid
                            ? buildMedianSeconds / targetSeconds
                            : null,
                };
            }),
        ),
    );
    return {
        revision: config.release.revision,
        provenance: config.provenance,
        identities,
        rssScope:
            "Maximum individual process high-water mark (wait4), not simultaneous tree RSS; maximum across repetitions",
        determinism,
        rows,
        ok: determinism.ok && rows.every((r) => r.valid),
    };
}

export function renderRelease(summary) {
    if (!summary?.ok)
        return "\nRelease compiler targets withheld until all attempts and final identity checks pass.\n";
    return [
        "\n## Native and Node-hosted compiler build performance\n",
        `Measured revision: ${summary.revision}. ${summary.provenance.scope}\n`,
        "| Case | Host | Cache | Build median, s | Peak RSS, KiB | Cold target, s | Time / target |",
        "| --- | --- | --- | ---: | ---: | --- | ---: |",
        ...summary.rows.map(
            (r) =>
                `| ${r.caseName} | ${r.host} | ${r.cacheState} | ${r.buildMedianSeconds?.toFixed(3) ?? "—"} | ${r.peakRssKiB ?? "—"} | ${r.targetSeconds === null ? "—" : `${r.targetSeconds} (${r.targetMet === null ? "unassessed" : r.targetMet ? "met" : "missed"})`} | ${r.targetRatio?.toFixed(3) ?? "—"} |`,
        ),
        "\nEach retained build started with a nonempty .bin cache entry. Release runs do not audit reads or establish cache hits. Filesystem caches are uncontrolled. Peak RSS is the maximum individual build process high-water mark (wait4) across repetitions, not simultaneous tree RSS or executable RSS. Targets apply to the new pinned inputs, not the unidentified original applications. Compiler/input hashes, commands and raw samples remain in compiler-raw/.\n",
    ].join("\n");
}

// Timing fields are deliberately excluded from semantic equality, but must be
// present, finite and nonnegative. No extra output, keys or stderr are ignored.
export function validateWorkload(result, validation) {
    if (!successful(result) || result.stderr !== "") return false;
    if (validation.stdout !== undefined)
        return result.stdout === validation.stdout;
    try {
        const value = JSON.parse(result.stdout);
        const keys = ["check", ...validation.timingFields].sort();
        return (
            JSON.stringify(Object.keys(value).sort()) ===
                JSON.stringify(keys) &&
            value.check === validation.check &&
            validation.timingFields.every(
                (key) =>
                    typeof value[key] === "number" &&
                    Number.isFinite(value[key]) &&
                    value[key] >= 0,
            )
        );
    } catch {
        return false;
    }
}

export function summarizeComparison(attempts, config) {
    const determinism = summarizeDeterminism(attempts, config);
    const rows = [];
    const median = (values) => {
        const sorted = [...values].sort((a, b) => a - b);
        const n = sorted.length;
        return n
            ? (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2
            : null;
    };
    for (const input of config.cases)
        for (const host of ["source", "native"])
            for (const cacheState of ["empty", "retained"]) {
                const results = {};
                for (const role of ["baseline", "candidate"]) {
                    const samples = attempts.filter(
                        (a) =>
                            a.compiler === `${role}-${host}` &&
                            a.caseName === input.name &&
                            a.cacheState === cacheState,
                    );
                    const valid =
                        samples.length > 0 &&
                        samples.length === config.repetitions &&
                        samples.every(
                            (a) =>
                                a.validated &&
                                hasCompilerMeasurements(a) &&
                                hasComparisonCacheEvidence(a),
                        ) &&
                        determinism.groups.some(
                            (g) =>
                                g.revision === config.comparison[role] &&
                                g.caseName === input.name &&
                                g.valid,
                        );
                    results[role] = {
                        valid,
                        recorded: samples.length,
                        buildMedianSeconds: valid
                            ? median(samples.map((a) => a.elapsedSeconds))
                            : null,
                        executionMedianSeconds: valid
                            ? median(
                                  samples.map(
                                      (a) => a.execution.elapsedSeconds,
                                  ),
                              )
                            : null,
                        peakRssKiB: samples.length
                            ? Math.max(...samples.map((a) => a.peakRssKiB))
                            : null,
                        populated: samples.map((a) => a.cachePopulatedBefore),
                        cacheReads: samples.map(
                            (a) => a.cacheAudit?.cacheReadFiles ?? null,
                        ),
                    };
                }
                const targetSeconds =
                    host === "native" && cacheState === "empty"
                        ? (input.targetSeconds ?? null)
                        : null;
                rows.push({
                    caseName: input.name,
                    host,
                    cacheState,
                    ...results,
                    candidateOverBaseline:
                        results.baseline.valid && results.candidate.valid
                            ? overhead(
                                  results.baseline.buildMedianSeconds,
                                  results.candidate.buildMedianSeconds,
                              )
                            : null,
                    targetSeconds,
                    targetMet:
                        targetSeconds !== null && results.candidate.valid
                            ? results.candidate.buildMedianSeconds <
                              targetSeconds
                            : null,
                });
            }
    for (const row of rows) {
        const source = rows.find(
            (r) =>
                r.caseName === row.caseName &&
                r.cacheState === row.cacheState &&
                r.host === "source",
        );
        for (const role of ["baseline", "candidate"])
            row[role].nativeOverSourceBuildMedian =
                row.host === "native" && row[role].valid && source[role].valid
                    ? overhead(
                          source[role].buildMedianSeconds,
                          row[role].buildMedianSeconds,
                      )
                    : null;
    }
    return {
        scope: config.provenance.scope,
        baseline: config.comparison.baseline,
        candidate: config.comparison.candidate,
        determinism,
        rows,
    };
}

export function renderComparison(summary) {
    if (!summary)
        return "\nMatched revision ratios withheld until all attempts and final identity checks pass.\n";
    const lines = [
        "\n## Matched revision comparison\n",
        summary.scope,
        `\nBaseline: ${summary.baseline}; candidate: ${summary.candidate}.\n`,
        "| Case | Host | Cache | Baseline build median, s | Candidate build median, s | Candidate/baseline | Candidate execution median, s | Candidate peak RSS, KiB | Cold native target, s |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ];
    const number = (n) => (n == null ? "—" : n.toFixed(3));
    for (const r of summary.rows)
        lines.push(
            `| ${r.caseName} | ${r.host} | ${r.cacheState} | ${number(r.baseline.buildMedianSeconds)} | ${number(r.candidate.buildMedianSeconds)} | ${number(r.candidateOverBaseline)} | ${number(r.candidate.executionMedianSeconds)} | ${r.candidate.peakRssKiB ?? "—"} | ${r.targetSeconds === null ? "—" : `${r.targetSeconds} (${r.targetMet === null ? "unassessed" : r.targetMet ? "met" : "missed"})`} |`,
        );
    lines.push(
        "\nOnly complete, semantically validated groups have medians or ratios. Targets apply to these new workloads, not the unknown original applications. Raw comparison.json retains baseline and candidate execution times, RSS, cache population and read evidence. Retained medians require a separate untimed probe to read a nonempty .bin entry present before and after each build. These reads cannot establish a read by the timed build or an accepted cache hit.\n",
    );
    return lines.join("\n");
}

// A cleanly supervised timeout is publishable as a censored observation.
// Incomplete cleanup/cancellation is an invalid run even on the final attempt.
export function acceptableAttempt(r) {
    return (
        !r.error &&
        !r.interrupted?.length &&
        r.cleanupComplete !== false &&
        !r.execution?.interrupted?.length &&
        r.execution?.cleanupComplete !== false &&
        (r.timedOut || (successful(r) && r.validated))
    );
}

// Observation equality includes nonzero normal exits. It never establishes
// Node equivalence: compareResults above deliberately still requires success.
export function sameObservedResult(a, b) {
    const finished = (r) =>
        Number.isInteger(r?.status) &&
        r.status >= 0 &&
        !r.signal &&
        !r.timedOut &&
        !r.error &&
        r.cleanupComplete !== false &&
        !r.interrupted?.length;
    return (
        finished(a) &&
        finished(b) &&
        a.status === b.status &&
        a.stdout === b.stdout &&
        a.stderr === b.stderr &&
        a.stdoutSha256 === b.stdoutSha256 &&
        a.stderrSha256 === b.stderrSha256
    );
}

export function pgOutcome(attempt) {
    if (attempt.timedOut && acceptableAttempt(attempt))
        return "build-timeout (censored)";
    if (!successful(attempt)) return "unexpected build failure";
    if (!attempt.outputExists || !attempt.execution)
        return "unexpected missing output/execution";
    if (attempt.validated) return "Node-equivalent";
    const execution = attempt.execution;
    if (
        sameObservedResult(execution, execution) &&
        execution.status === 1 &&
        execution.stdout === "" &&
        /^(?:Uncaught )?Error: Cannot find module 'dns'(?:\nRequire stack:(?:\n- [^\n]+)+)?(?:\n {4}at [^\n]+)*\n?$/.test(
            execution.stderr,
        )
    )
        return "historical v0.36.0 missing dns; diverges from Node";
    return "unexpected execution result; diverges from Node";
}

export function summarizePgObservation(attempts, compilerPairs) {
    const pairs = [];
    for (const [nativeName, sourceName] of compilerPairs)
        for (const native of attempts.filter(
            (a) => a.compiler === nativeName,
        )) {
            const source = attempts.find(
                (a) =>
                    a.compiler === sourceName &&
                    a.caseName === native.caseName &&
                    a.timeoutSeconds === native.timeoutSeconds &&
                    a.repetition === native.repetition &&
                    a.cacheState === native.cacheState,
            );
            const outputsAgree = Boolean(
                successful(native) &&
                source &&
                successful(source) &&
                sameObservedResult(native.execution, source.execution),
            );
            const outcomes = [native, source].filter(Boolean).map(pgOutcome);
            const classification = !source
                ? "pending peer"
                : outcomes.some((s) => s.startsWith("unexpected"))
                  ? "unexpected result"
                  : outcomes.some((s) => s.startsWith("build-timeout"))
                    ? "censored build comparison; output agreement unestablished"
                    : !outputsAgree
                      ? "unexpected native/source output discrepancy"
                      : native.validated && source.validated
                        ? "Node-equivalent outputs"
                        : "same observed historical missing dns; both diverge from Node";
            pairs.push({
                native: nativeName,
                source: sourceName,
                caseName: native.caseName,
                timeoutSeconds: native.timeoutSeconds,
                repetition: native.repetition,
                cacheState: native.cacheState,
                outputsAgree,
                nodeEquivalent: Boolean(native.validated && source?.validated),
                classification,
                // This is compiler elapsed time, even for an incompatible ELF.
                // No runtime performance ratio or successful-port verdict follows.
                nativeOverSourceBuildElapsed:
                    successful(native) &&
                    successful(source) &&
                    native.outputExists &&
                    source.outputExists
                        ? overhead(source.elapsedSeconds, native.elapsedSeconds)
                        : null,
            });
        }
    return {
        scope: "Historical v0.36.0 pg full-load comparison; not a current product or port verdict",
        evidenceOk:
            attempts.length > 0 &&
            attempts.every((a) => !pgOutcome(a).startsWith("unexpected")) &&
            pairs.length > 0 &&
            pairs.every(
                (p) =>
                    !p.classification.startsWith("unexpected") &&
                    p.classification !== "pending peer",
            ),
        nodeEquivalent:
            attempts.length > 0 && attempts.every((a) => a.validated),
        pairs,
    };
}

export function renderPgObservation(attempts, oracles, observation) {
    const lines = [
        "\n## Public pg full-load historical observation\n",
        observation.scope,
        ...(observation.planned !== undefined
            ? [
                  `\nRecorded ${observation.recorded}/${observation.planned} attempts; complete: ${observation.complete}.\n`,
              ]
            : []),
        `\nEvidence accepted: ${observation.evidenceOk}. Node equivalence: ${observation.nodeEquivalent}. These are separate results.\n`,
        "| Native / source | Budget, s | Cache | Repetition | Native/source build elapsed | Observed output agreement | Classification |",
        "| --- | ---: | --- | ---: | ---: | --- | --- |",
    ];
    for (const p of observation.pairs)
        lines.push(
            `| ${p.native} / ${p.source} | ${p.timeoutSeconds} | ${p.cacheState} | ${p.repetition} | ${p.nativeOverSourceBuildElapsed?.toFixed(3) ?? "—"} | ${p.outputsAgree} | ${p.classification} |`,
        );
    lines.push(
        "\nBuild elapsed ratios describe completed compiler invocations only, including those producing historically incompatible ELF outputs. Timeout rows have no ratio. Raw byte hashes and unmodified stdout/stderr remain in the artifact.\n",
    );
    for (const [label, r] of [
        ...Object.entries(oracles).map(([name, r]) => [
            `Node oracle ${name}`,
            r,
        ]),
        ...attempts.map((a) => [
            `${a.compiler}, ${a.cacheState}, ${a.timeoutSeconds}s, repetition ${a.repetition}: ${pgOutcome(a)}`,
            a.execution,
        ]),
    ]) {
        lines.push(`\n${label}\n`, "```json");
        lines.push(
            JSON.stringify(
                r
                    ? {
                          status: r.status,
                          signal: r.signal,
                          timedOut: r.timedOut,
                          stdout: r.stdout,
                          stderr: r.stderr,
                          stdoutSha256: r.stdoutSha256,
                          stderrSha256: r.stderrSha256,
                      }
                    : { execution: "not run; inspect build receipt" },
                null,
                2,
            ),
            "```",
        );
    }
    return lines.join("\n");
}

// Only closed intervals have timing totals. Open spans retain their begin time;
// killing a process must never fabricate an end event or a completed duration.
// Completed spans remain observations even when a later span is open/truncated.
// Inclusive values must never be summed across the tree. Exclusive counters use
// cumulative snapshot deltas; signed gauges are net changes, not allocation.
export function summarizeTrace(text) {
    const phases = {},
        categories = {},
        functions = {},
        spans = [],
        stack = [];
    const seen = new Set();
    let last = -Infinity,
        truncatedTail = false,
        dropped = 0;
    const lines = text.split("\n");
    const add = (to, from) => {
        for (const [key, value] of Object.entries(from ?? {}))
            to[key] = (to[key] ?? 0) + value;
    };
    function delta(a, b, counters) {
        if (!a && !b) return null;
        if (!a || !b || a.kind !== b.kind)
            throw new Error("Profile memory kind mismatch");
        const result = {};
        for (const [key, start] of Object.entries(
            a[counters ? "counters" : "gauges"],
        )) {
            const end = b[counters ? "counters" : "gauges"][key];
            if (
                !Number.isFinite(start) ||
                !Number.isFinite(end) ||
                (counters && end < start)
            )
                throw new Error("Invalid cumulative profile memory snapshot");
            result[key] = end - start;
        }
        return result;
    }
    function account(row, span) {
        row.calls++;
        row.inclusiveMs += span.inclusiveMs;
        row.exclusiveMs += span.exclusiveMs;
        if (span.memory) {
            row.memory ??= {
                kind: span.memory.kind,
                inclusive: {},
                exclusive: {},
                gaugeDelta: {},
            };
            if (row.memory.kind !== span.memory.kind)
                throw new Error("Mixed profile memory kinds");
            add(row.memory.inclusive, span.memory.inclusive);
            add(row.memory.exclusive, span.memory.exclusive);
            add(row.memory.gaugeDelta, span.memory.gaugeDelta);
        }
    }
    const empty = () => ({ calls: 0, inclusiveMs: 0, exclusiveMs: 0 });
    for (let i = 0; i < lines.length; i++) {
        if (!lines[i]) continue;
        let event;
        try {
            event = JSON.parse(lines[i]);
        } catch {
            if (i === lines.length - 1) {
                truncatedTail = true;
                break;
            }
            throw new Error("Malformed profile trace at line " + (i + 1));
        }
        if (!Number.isFinite(event.ms) || event.ms < last)
            throw new Error("Non-monotonic profile trace");
        last = event.ms;
        if (event.event === "truncated") {
            if (
                stack.length ||
                !Number.isInteger(event.dropped) ||
                event.dropped <= 0
            )
                throw new Error("Invalid profile truncation");
            dropped += event.dropped;
        } else if (event.event === "begin") {
            if (
                !Number.isInteger(event.id) ||
                event.id <= 0 ||
                seen.has(event.id) ||
                typeof event.phase !== "string"
            )
                throw new Error("Invalid profile span identity");
            seen.add(event.id);
            if (event.parent !== (stack.at(-1)?.id ?? 0))
                throw new Error("Unbalanced profile trace parent");
            stack.push({ ...event, childMs: 0, childCounters: {} });
        } else if (event.event === "end") {
            const begin = stack.pop();
            if (!begin || begin.id !== event.id)
                throw new Error("Unbalanced profile trace end");
            const inclusiveMs = event.ms - begin.ms;
            const inclusive = delta(begin.memory, event.memory, true);
            const exclusive = inclusive && { ...inclusive };
            if (exclusive)
                for (const [key, value] of Object.entries(
                    begin.childCounters,
                )) {
                    exclusive[key] -= value;
                    if (exclusive[key] < 0)
                        throw new Error("Negative exclusive profile counter");
                }
            const span = {
                id: begin.id,
                parent: begin.parent,
                phase: begin.phase,
                callerPhase: stack.at(-1)?.phase ?? null,
                category: begin.category,
                identity: begin.identity,
                inclusiveMs,
                exclusiveMs: inclusiveMs - begin.childMs,
                input: begin.input,
                output: event.output,
                status: event.status,
                outcome: event.outcome,
                counters: event.counters,
                reasons: event.reasons,
                detail: event.detail,
                memory: inclusive && {
                    kind: begin.memory.kind,
                    inclusive,
                    exclusive,
                    gaugeStart: begin.memory.gauges,
                    gaugeEnd: event.memory.gauges,
                    gaugeDelta: delta(begin.memory, event.memory, false),
                },
                representationDelta:
                    begin.input && event.output
                        ? Object.fromEntries(
                              [
                                  "numeric",
                                  "int32",
                                  "uint32",
                                  "representations",
                                  "unboxed",
                              ].map((key) => [
                                  key,
                                  event.output[key] - begin.input[key],
                              ]),
                          )
                        : null,
            };
            spans.push(span);
            account((phases[begin.phase] ??= empty()), span);
            if (begin.category)
                account((categories[begin.category] ??= empty()), span);
            if (begin.identity) {
                const key = JSON.stringify(begin.identity);
                const fn = (functions[key] ??= {
                    ...empty(),
                    identity: begin.identity,
                    visits: [],
                    phases: {},
                    categories: {},
                });
                account(fn, span);
                account((fn.phases[begin.phase] ??= empty()), span);
                if (begin.category)
                    account((fn.categories[begin.category] ??= empty()), span);
                fn.visits.push(begin.id);
            }
            if (stack.length) {
                stack.at(-1).childMs += inclusiveMs;
                add(stack.at(-1).childCounters, inclusive);
            }
        } else throw new Error("Unknown profile trace event");
    }
    const diagnosticFailures = spans.reduce(
        (n, s) => n + (s.reasons?.["diagnostic-failed"] ?? 0),
        0,
    );
    return {
        phases,
        categories,
        diagnosticFailures,
        functions: Object.values(functions)
            .map((fn) => ({
                ...fn,
                diagnosticMs:
                    fn.categories["diagnostic-analysis"]?.exclusiveMs ?? 0,
                productionMs:
                    fn.exclusiveMs -
                    (fn.categories["diagnostic-analysis"]?.exclusiveMs ?? 0),
            }))
            .sort((a, b) => b.productionMs - a.productionMs),
        spans: spans.sort((a, b) => a.id - b.id),
        open: stack,
        truncatedTail,
        dropped,
        complete:
            spans.length > 0 &&
            !stack.length &&
            !truncatedTail &&
            !dropped &&
            !diagnosticFailures,
        clock: "Date.now milliseconds, clamped against backward clock changes",
        accounting:
            "Boundary metadata, snapshot and counter overhead can appear in enclosing spans; file serialization/writes occur after outer spans. Node gauges are net memory changes, never allocated bytes; GC/allocation counters are unavailable on Node.",
    };
}

export function renderProfile(profile, count = 20) {
    const cell = (text) =>
        String(text)
            .replaceAll("|", "&#124;")
            .replaceAll("\n", " ")
            .replaceAll("`", "&#96;");
    const lines = [
        "\n## Diagnostic attribution\n",
        `Trace ${profile.complete ? "complete" : "INCOMPLETE"}; ${profile.spans.length} completed spans, ${profile.open.length} open, ${profile.dropped} omitted, ${profile.diagnosticFailures} failed diagnostics.`,
        "\n| Phase | Calls | Inclusive ms | Exclusive ms | Managed requested bytes | Native requested bytes | Collections |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ];
    for (const [name, row] of Object.entries(profile.phases).sort(
        (a, b) => b[1].exclusiveMs - a[1].exclusiveMs,
    )) {
        const m = row.memory?.exclusive;
        lines.push(
            `| ${name} | ${row.calls} | ${row.inclusiveMs} | ${row.exclusiveMs} | ${m?.managedRequestedBytes ?? "unavailable"} | ${m?.nativeRequestedBytes ?? "unavailable"} | ${m?.gcCollections ?? "unavailable"} |`,
        );
    }
    lines.push(
        "\n| Function (source:start, id) | Span visits | Exclusive compiler ms | Analysis ms | Preparation ms | Rewriting ms | Diagnostic-only ms |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const fn of profile.functions.slice(0, count)) {
        const f = fn.identity;
        const label = `${f.name} (${f.script}:${f.start}, ${f.id})`
            .replaceAll("|", "&#124;")
            .replaceAll("\n", " ");
        const time = (category) => fn.categories[category]?.exclusiveMs ?? 0;
        lines.push(
            `| ${label} | ${fn.calls} | ${fn.productionMs} | ${time("analysis")} | ${time("preparation")} | ${time("rewrite")} | ${fn.diagnosticMs} |`,
        );
    }
    for (const fn of profile.functions.slice(0, count)) {
        const f = fn.identity;
        lines.push(
            `\n### ${cell(f.name)} (${cell(f.script)}:${f.start}, ${cell(f.id)})\n`,
            "| Pass / caller | Blocks / operations in → out | Inclusive / exclusive ms | Managed / native bytes; collections (exclusive) | Executed sites | Representation delta | Return / rejection sites |",
            "| --- | --- | ---: | --- | --- | --- | --- |",
        );
        for (const span of profile.spans.filter(
            (s) =>
                s.identity && JSON.stringify(s.identity) === JSON.stringify(f),
        )) {
            const shape = (s) => (s ? `${s.blocks}/${s.operations}` : "—");
            const sites = (s) =>
                Object.entries(s ?? {})
                    .map(([key, n]) => `${cell(key)}=${n}`)
                    .join(", ") || "—";
            const memory = span.memory?.exclusive;
            lines.push(
                `| ${cell(span.phase)} / ${cell(span.callerPhase ?? "root")} | ${shape(span.input)} → ${shape(span.output)} | ${span.inclusiveMs} / ${span.exclusiveMs} | ${memory?.managedRequestedBytes ?? "unavailable"} / ${memory?.nativeRequestedBytes ?? "unavailable"}; ${memory?.gcCollections ?? "unavailable"} | ${sites(span.counters)} | ${sites(span.representationDelta)} | ${sites(span.reasons)} |`,
            );
            if (span.detail)
                lines.push(
                    `\nScalar diagnostic for span ${span.id}: ${cell(JSON.stringify(span.detail))}\n`,
                );
        }
    }
    lines.push(
        "\nFunction totals sum exclusive spans only. Ordered spans in profile.json retain each invocation, parent, block/operation counts, actual visit/round counters, representation deltas, return/skip sites and scalar rejection detail. diagnostic-patch.json maps counters/reasons to exact source, guards and budgets. A new IR identity is not proof of a semantic change. Trace caps or killed processes do not establish complete attribution.\n",
        profile.accounting,
    );
    return lines.join("\n");
}

function* pairedAttempts(attempts, compilers) {
    for (const diagnostic of attempts) {
        const compiler = compilers.find((c) => c.name === diagnostic.compiler);
        if (!compiler?.baseline) continue;
        const baseline = attempts.find(
            (a) =>
                a.compiler === compiler.baseline &&
                a.caseName === diagnostic.caseName &&
                a.cacheState === diagnostic.cacheState &&
                a.repetition === diagnostic.repetition &&
                a.timeoutSeconds === diagnostic.timeoutSeconds,
        );
        const key = {
            compiler: diagnostic.compiler,
            baseline: compiler.baseline,
            caseName: diagnostic.caseName,
            cacheState: diagnostic.cacheState,
            repetition: diagnostic.repetition,
            timeoutSeconds: diagnostic.timeoutSeconds,
        };
        yield { key, compiler, baseline, diagnostic };
    }
}

export function diagnosticPairs(attempts, compilers) {
    const rows = [];
    for (const { key, compiler, baseline, diagnostic } of pairedAttempts(
        attempts,
        compilers,
    )) {
        const outputEqual = Boolean(
            successful(baseline) &&
            successful(diagnostic) &&
            diagnostic.outputSha256 &&
            diagnostic.outputSha256 === baseline.outputSha256,
        );
        const traceComplete =
            !compiler.profile ||
            Boolean(
                diagnostic.profile?.complete &&
                !diagnostic.profileError &&
                diagnostic.profile.memoryKinds?.includes(
                    compiler.host === "native"
                        ? "native-cumulative"
                        : "node-memory-usage",
                ),
            );
        const valid = Boolean(
            baseline?.validated &&
            diagnostic.validated &&
            outputEqual &&
            traceComplete,
        );
        rows.push({
            ...key,
            outputEqual,
            traceComplete,
            valid,
            elapsedRatio: valid
                ? overhead(baseline.elapsedSeconds, diagnostic.elapsedSeconds)
                : null,
            peakRssRatio: valid
                ? overhead(baseline.peakRssKiB, diagnostic.peakRssKiB)
                : null,
        });
    }
    return rows;
}

export function overheadReports(attempts, config) {
    if (config.diagnostics) {
        const diagnostics = diagnosticPairs(attempts, config.compilers);
        const overheads = diagnostics.map((p) => ({
            compiler: p.compiler,
            baseline: p.baseline,
            caseName: p.caseName,
            cacheState: p.cacheState,
            repetition: p.repetition,
            timeoutSeconds: p.timeoutSeconds,
            ratio: p.elapsedRatio,
        }));
        return { overheads, diagnostics };
    }
    // Historical synthetic and pg runs use their original output agreement rules.
    const overheads = [];
    for (const { key, baseline, diagnostic } of pairedAttempts(
        attempts,
        config.compilers,
    )) {
        const validated = baseline?.validated && diagnostic.validated;
        const observed =
            config.observation &&
            successful(baseline) &&
            successful(diagnostic) &&
            !pgOutcome(baseline).startsWith("unexpected") &&
            !pgOutcome(diagnostic).startsWith("unexpected") &&
            sameObservedResult(baseline.execution, diagnostic.execution);
        overheads.push({
            ...key,
            ratio:
                validated || observed
                    ? overhead(
                          baseline.elapsedSeconds,
                          diagnostic.elapsedSeconds,
                      )
                    : null,
            ...(config.observation
                ? {
                      basis: validated
                          ? "Node-equivalent outputs"
                          : "observed output agreement required; historical compatibility is separate",
                  }
                : {}),
        });
    }
    return { overheads };
}

export function renderDiagnostics(rows) {
    return [
        "\n## Diagnostic overhead (descriptive paired attempts)\n",
        "| Compiler / baseline | Case | Cache | Executable bytes equal | Trace complete | Elapsed ratio | Peak RSS ratio |",
        "| --- | --- | --- | --- | --- | ---: | ---: |",
        ...rows.map(
            (r) =>
                `| ${r.compiler} / ${r.baseline} | ${r.caseName} | ${r.cacheState} | ${r.outputEqual} | ${r.traceComplete} | ${r.elapsedRatio?.toFixed(3) ?? "—"} | ${r.peakRssRatio?.toFixed(3) ?? "—"} |`,
        ),
        "\nOff/untouched includes code-shape overhead and native memory counters; on/off includes tracing, count/shape scans, scalar rejection diagnostics, buffering, serialization and file I/O. One pair is not a speed claim. Detailed phase/function profiles are retained per attempt as profile.json and profile.md. Uninstrumented speed and release conclusions require the separate matched comparison.\n",
    ].join("\n");
}

export function renderReport(attempts, config = {}) {
    const rows = [
        "| Compiler | Case | Budget, s | Cache | Attempt | Elapsed, s | Peak RSS, KiB | Outcome |",
        "| --- | --- | ---: | --- | ---: | ---: | ---: | --- |",
    ];
    for (const a of attempts) {
        let cache = a.cacheState;
        if (cache === "retained") {
            if (!a.cachePopulatedBefore) cache += " (empty)";
            else if (
                (config.comparison || config.release) &&
                !retainedEntries(a).length
            )
                cache += " (no cache data)";
            else if (config.comparison && successful(a)) {
                if (!a.cacheAudit) cache += " (audit unavailable)";
                else if (!hasComparisonCacheEvidence(a))
                    cache += " (audit failed)";
            }
        }
        const time =
            Number.isFinite(a.elapsedSeconds) && a.elapsedSeconds > 0
                ? a.elapsedSeconds.toFixed(3)
                : "—";
        const rss =
            Number.isFinite(a.peakRssKiB) && a.peakRssKiB > 0
                ? a.peakRssKiB
                : "—";
        rows.push(
            `| ${a.compiler} | ${a.caseName} | ${a.timeoutSeconds} | ${cache} | ${a.repetition} | ${time} | ${rss} | ${a.timedOut ? "timeout (censored)" : !successful(a) ? `failure ${a.status ?? a.signal ?? a.error}` : time === "—" || rss === "—" ? "invalid measurement" : a.validated ? "verified" : "unverified output"} |`,
        );
    }
    return (
        rows.join("\n") +
        "\n\nTimeouts are observations at their stated budget, never successful build times. Empty/retained refers to compiler cache only; filesystem cache is uncontrolled. RSS is a per-process high-water maximum, not aggregate tree RSS.\n"
    );
}
