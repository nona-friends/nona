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
                        samples.length === config.repetitions &&
                        samples.every((a) => successful(a) && a.validated);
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
        rows,
    };
}

export function renderComparison(summary) {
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
        "\nOnly complete, semantically validated groups have medians or ratios. Targets apply to these new workloads, not the unknown original applications. Raw comparison.json retains baseline and candidate execution times, RSS, cache population and separate untimed cache-read audits. File reads establish observed cache use, not successful cache decoding; accepted cache hits are unavailable without compiler instrumentation.\n",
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
export function summarizeTrace(text) {
    const stack = [],
        phases = {};
    let truncatedTail = false,
        last = -Infinity;
    const lines = text.split("\n");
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
        if (event.event === "begin") {
            if (event.parent !== (stack.at(-1)?.id ?? 0))
                throw new Error("Unbalanced profile trace parent");
            stack.push({ ...event, childMs: 0 });
        } else if (event.event === "end") {
            const begin = stack.pop();
            if (!begin || begin.id !== event.id)
                throw new Error("Unbalanced profile trace end");
            const duration = event.ms - begin.ms;
            const row = (phases[begin.phase] ??= {
                calls: 0,
                inclusiveMs: 0,
                exclusiveMs: 0,
            });
            row.calls++;
            row.inclusiveMs += duration;
            row.exclusiveMs += duration - begin.childMs;
            if (stack.length) stack.at(-1).childMs += duration;
        } else throw new Error("Unknown profile trace event");
    }
    return {
        phases,
        open: stack,
        truncatedTail,
        clock: "Date.now milliseconds, clamped against backward clock changes",
    };
}

export function renderReport(attempts) {
    const rows = [
        "| Compiler | Case | Budget, s | Cache | Attempt | Elapsed, s | Peak RSS, KiB | Outcome |",
        "| --- | --- | ---: | --- | ---: | ---: | ---: | --- |",
    ];
    for (const a of attempts)
        rows.push(
            `| ${a.compiler} | ${a.caseName} | ${a.timeoutSeconds} | ${a.cacheState}${a.cacheState === "retained" && !a.cachePopulatedBefore ? " (empty)" : ""} | ${a.repetition} | ${a.elapsedSeconds.toFixed(3)} | ${a.peakRssKiB} | ${a.timedOut ? "timeout (censored)" : !successful(a) ? `failure ${a.status ?? a.signal ?? a.error}` : a.validated ? "verified" : "unverified output"} |`,
        );
    return (
        rows.join("\n") +
        "\n\nTimeouts are observations at their stated budget, never successful build times. Empty/retained refers to compiler cache only; filesystem cache is uncontrolled. RSS is a per-process high-water maximum, not aggregate tree RSS.\n"
    );
}
