// Single classification policy for the live runner and retained attempts.
import { digest } from "./test262-audit-plan.mjs";
import { isDeepStrictEqual as equal } from "node:util";

export const caseToken = (header, row) =>
    "NONA_TEST262_" + digest(JSON.stringify([header.identity, row.id]));

export const compilerOptions = ({
    target,
    gcStress,
    fullRuntime,
    unhandledRejections,
}) => ({ target, gcStress, fullRuntime, unhandledRejections });

export function auditHarness({ variant, metadata }) {
    if (variant === "raw" || metadata.negative?.phase === "parse") return [];
    return [
        "assert.js",
        "sta.js",
        ...(metadata.flags.includes("async") ? ["doneprintHandle.js"] : []),
        ...metadata.includes,
    ];
}

// Reserved by the one-shot compiler adapter for failed frozen input reads.
export const inputFailureStatus = 66;

// E_BIND and E_MODULE currently conflate early errors, linker restrictions and
// unsupported operations. They cannot by themselves attest phase + error type.
export function compileOutcome(negative, compiled, row) {
    if (compiled.timedOut) return { outcome: "timeout", phase: "compile" };
    if (compiled.adapter)
        return {
            outcome: "skip",
            phase: "compile",
            reasonKind: "adapter",
            reason: compiled.adapter,
        };
    if (compiled.status === inputFailureStatus)
        return {
            outcome: null,
            phase: "compile",
            infrastructure:
                compiled.stderr || "Audit input verification failed",
        };
    if (compiled.errorCode === "ENOBUFS")
        return {
            outcome: "skip",
            phase: "compile",
            reasonKind: "adapter",
            reason: "Compiler output exceeded the capture limit; partial output retained",
        };
    if (
        compiled.error ||
        compiled.signal ||
        compiled.diagnostics?.some((d) => d.code === "E_INTERNAL")
    )
        return { outcome: "crash", phase: "compile" };
    if (compiled.ok)
        return negative && negative.phase !== "runtime"
            ? {
                  outcome: "fail",
                  phase: "compile",
                  reason: "Expected negative was accepted",
              }
            : undefined;
    const diagnostics = compiled.diagnostics ?? [];
    if (!diagnostics.length)
        return {
            outcome: "crash",
            phase: "compile",
            reason: "Compiler returned no result/diagnostics",
        };
    if (
        negative?.phase === "parse" &&
        negative.type === "SyntaxError" &&
        compiled.ok === false &&
        message(compiled.entryFile) &&
        diagnostics.every(
            (d) =>
                ["E_LEX", "E_SYNTAX"].includes(d.code) &&
                d.file === compiled.entryFile,
        )
    ) {
        if (!matchingParseInput(row, compiled) || compiled.used.length !== 1)
            return {
                outcome: null,
                phase: "compile",
                infrastructure: "Missing or inconsistent parse input evidence",
            };
        return {
            outcome: "pass",
            phase: "parse",
            completion: { kind: "throw", type: "SyntaxError" },
        };
    }
    if (
        negative &&
        negative.phase !== "runtime" &&
        diagnostics.every((d) => ["E_BIND", "E_MODULE"].includes(d.code))
    )
        return {
            outcome: "skip",
            phase: "compile",
            reasonKind: "adapter",
            reason: "Compiler diagnostic does not expose an unambiguous ECMAScript phase and exception type",
        };
    return {
        outcome: "fail",
        phase: "compile",
        reason: "Unexpected compiler diagnostic or negative phase/type mismatch",
    };
}

// Older adapters could append these markers to an unfinished stdout line.
// Recover only an exact capability suffix, never positive evidence of setup,
// async completion or an expected throw.
const legacyCapabilities = new Set([
    "createRealm",
    "evalScript",
    "gc",
    "agent.start",
    "agent.broadcast",
    "agent.getReport",
    "agent.sleep",
]);

export function runtimeOutcome(negative, asyncCase, run, token, variant) {
    if (run.timedOut) return { outcome: "timeout", phase: "runtime" };
    if (run.errorCode === "ENOBUFS")
        return {
            outcome: "skip",
            phase: "runtime",
            reasonKind: "adapter",
            reason: "Runtime output exceeded the capture limit; partial output retained",
        };
    if (
        run.signal ||
        (run.status !== null && (run.status < 0 || run.status > 255))
    )
        return { outcome: "crash", phase: "runtime" };
    const lines = (run.stdout ?? "").split(/\r?\n/);
    const adapter = token + ":adapter:";
    for (const line of lines) {
        const start = line.lastIndexOf(adapter);
        if (start < 0) continue;
        const capability = line.slice(start + adapter.length);
        if (
            start > 0 &&
            (variant === "raw" || !legacyCapabilities.has(capability))
        )
            continue;
        return {
            outcome: "skip",
            phase: "runtime",
            reasonKind: "adapter",
            reason: "Unavailable host capability: " + capability,
        };
    }
    const throws = lines
        .filter((line) => line.startsWith(token + ":throw:"))
        .map((line) => line.slice(token.length + 7));
    const completions = lines.filter((line) => line === token + ":done").length;
    const asyncFailures = lines.filter((line) =>
        line.startsWith(token + ":async-failure:"),
    ).length;
    const ready = lines.indexOf(token + ":ready");
    const setup =
        ready >= 0 &&
        ready === lines.lastIndexOf(token + ":ready") &&
        (!completions || lines.indexOf(token + ":done") > ready);
    const completion =
        throws.length === 1
            ? { kind: "throw", type: throws[0] }
            : {
                  kind:
                      run.status === 0 && !run.error && !throws.length
                          ? "normal"
                          : "unknown",
              };
    const negativeOK =
        negative?.phase === "runtime" &&
        run.status === 1 &&
        throws.length === 1 &&
        throws[0] === negative.type &&
        (!asyncCase || (!asyncFailures && completions <= 1)) &&
        setup &&
        lines.findIndex((line) => line.startsWith(token + ":throw:")) > ready;
    const positiveOK =
        !negative &&
        (variant === "raw" ? !asyncCase : setup) &&
        run.status === 0 &&
        throws.length === 0 &&
        (!asyncCase || (completions === 1 && !asyncFailures));
    return {
        outcome: !run.error && (negativeOK || positiveOK) ? "pass" : "fail",
        phase: "runtime",
        completion,
        ...(asyncCase ? { completions, asyncFailures } : {}),
    };
}

const message = (value) => typeof value === "string" && value.length > 0;
const sha256 = (value) =>
    typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function matchingParseInput(row, compiled) {
    if (row?.metadata?.negative?.phase !== "parse") return false;
    const { variant, path } = row;
    const expected =
        variant === "raw" || variant === "module"
            ? row.sourceHash
            : row.parseSourceHash;
    return (
        compiled.stage === undefined &&
        compiled.entryFile.replaceAll("\\", "/").endsWith("/test/" + path) &&
        Array.isArray(compiled.used) &&
        compiled.used[0] === "test/" + path &&
        compiled.used.every(
            (file) => typeof file === "string" && file.startsWith("test/"),
        ) &&
        compiled.preludeHash === digest("") &&
        sha256(expected) &&
        compiled.effectiveSourceHash === expected &&
        compiled.effectiveStrict ===
            (variant === "raw" ? null : variant !== "sloppy")
    );
}
export const returnedResult = (run) =>
    run.status === 0 &&
    run.signal === null &&
    run.timedOut === false &&
    run.error === undefined &&
    run.errorCode === undefined;

// Spawn failures are infrastructure. A deadline can also produce an exit
// status or signal, so retain ETIMEDOUT precedence on both platforms.
function validProcess(run) {
    return (
        run &&
        (run.status === null || Number.isSafeInteger(run.status)) &&
        (run.signal === null || (run.status === null && message(run.signal))) &&
        typeof run.stdout === "string" &&
        typeof run.stderr === "string" &&
        (run.timedOut === true
            ? run.errorCode === "ETIMEDOUT" && message(run.error)
            : run.timedOut === false &&
              run.error === undefined &&
              run.errorCode === undefined &&
              (run.status !== null || run.signal !== null))
    );
}

// Coverage archives omit the frozen source tree. Bind the adapter's prepared
// inputs to the original request bytes and the independently derived case
// token and attempt, without serializing the shared file map per result.
export function instrumentedInputHash(token, attempt, compiled) {
    return digest(
        JSON.stringify([
            token,
            attempt,
            compiled.requestHash,
            compiled.ownStrict,
            compiled.effectiveStrict,
            compiled.effectiveSourceHash,
            compiled.preludeHash,
            compiled.used,
        ]),
    );
}

export function validAdapterResult(row, compiled, files, token, attempt) {
    if (message(compiled?.adapter))
        return equal(compiled, { adapter: compiled.adapter });
    if (message(compiled?.error))
        return equal(compiled, { error: compiled.error });
    if (
        !message(compiled?.entryFile) ||
        !compiled.entryFile
            .replaceAll("\\", "/")
            .endsWith("/test/" + row.path) ||
        [
            "adapter",
            "error",
            "infrastructure",
            "status",
            "signal",
            "timedOut",
            "errorCode",
        ].some((key) => Object.hasOwn(compiled, key))
    )
        return false;
    if (compiled.ok === false) {
        const { stage, entryFile, diagnostics } = compiled;
        if (
            !Array.isArray(diagnostics) ||
            !diagnostics.every((d) => message(d?.code))
        )
            return false;
        // The directive scan can fail before the adapter builds a program.
        // Older such failures had no stage. Neither form can prove a parse negative.
        if (compiled.used === undefined)
            return (
                ["strict", "sloppy"].includes(row.variant) &&
                row.metadata.negative?.phase !== "parse" &&
                diagnostics.length > 0 &&
                diagnostics.every((d) =>
                    ["E_LEX", "E_SYNTAX"].includes(d.code),
                ) &&
                equal(compiled, {
                    ok: false,
                    entryFile,
                    diagnostics,
                    ...(stage === undefined ? {} : { stage: "preparation" }),
                })
            );
    } else if (compiled.ok !== true || compiled.diagnostics !== undefined)
        return false;
    // An accepted module or ambiguous linker diagnostic can involve other
    // test files. Only an entry-only syntax error can prove a negative pass.
    if (row.metadata.negative?.phase === "parse")
        return (
            matchingParseInput(row, compiled) &&
            compiled.used.every((path) => sha256(files[path]))
        );
    if (
        compiled.stage !== undefined ||
        !Array.isArray(compiled.used) ||
        compiled.used[0] !== "test/" + row.path ||
        !compiled.used.every((path) => sha256(files[path])) ||
        !sha256(compiled.effectiveSourceHash)
    )
        return false;
    if (row.variant === "raw")
        return (
            compiled.preludeHash === digest("") &&
            compiled.effectiveSourceHash === row.sourceHash &&
            compiled.effectiveStrict === null
        );
    return (
        auditHarness(row).every((name) =>
            compiled.used.includes("harness/" + name),
        ) &&
        sha256(compiled.preludeHash) &&
        compiled.preludeHash !== digest("") &&
        (row.variant !== "module" ||
            (!compiled.ownStrict &&
                compiled.effectiveSourceHash === row.sourceHash)) &&
        typeof compiled.ownStrict === "boolean" &&
        compiled.effectiveStrict ===
            (row.variant !== "sloppy" || compiled.ownStrict) &&
        message(token) &&
        sha256(attempt) &&
        sha256(compiled.requestHash) &&
        compiled.inputHash === instrumentedInputHash(token, attempt, compiled)
    );
}

// Recompute the whole disposition, including the phase, observed completion,
// async counts and skip reasons. A compiler terminal result precludes a run.
export function verifyOutcome({ header, provenance }, row, result, attempt) {
    const check = (ok) => {
        if (!ok)
            throw Error(
                "Missing or inconsistent execution evidence: " + row.id,
            );
    };
    if (row.reasons.length) {
        check(equal(result, { ...row, outcome: "skip", phase: "selection" }));
        return;
    }
    const { compilerProcess, compiled, runtime, ...reported } = result;
    check(validProcess(compilerProcess));
    const returned = returnedResult(compilerProcess);
    const token = caseToken(header, row);
    check(
        returned
            ? validAdapterResult(
                  row,
                  compiled,
                  provenance.test262.files,
                  token,
                  attempt,
              )
            : equal(compiled, compilerProcess),
    );
    const { negative, flags } = row.metadata;
    // A terminated compiler has no adapter verdict. Only its process
    // observations can explain a crash, timeout or failed input check.
    let expected = compileOutcome(
        negative,
        returned
            ? compiled
            : {
                  status: compilerProcess.status,
                  signal: compilerProcess.signal,
                  timedOut: compilerProcess.timedOut,
              },
        row,
    );
    if (expected) check(!expected.infrastructure && runtime === undefined);
    else {
        check(validProcess(runtime));
        expected = runtimeOutcome(
            negative,
            flags.includes("async"),
            runtime,
            token,
            row.variant,
        );
    }
    check(equal(reported, { ...row, ...expected }));
}
