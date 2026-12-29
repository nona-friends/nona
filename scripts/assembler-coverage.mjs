import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The ordinary inventory stays build-free. Only the explicit evidence path
// needs a build. Replay in a fresh process so the same compiled runner checks
// the entire artifact, including the actual production calls, without LLVM.
function validateEvidence(evidence, revision) {
    assert.ok(
        evidence && evidence.schemaVersion === 1,
        "missing or invalid assembler evidence",
    );
    assert.match(revision, /^[0-9a-f]{40}$/, "expected audited revision");
    assert.equal(evidence.revision, revision, "stale audit revision");
    const data = JSON.stringify(evidence);
    assert.deepEqual(JSON.parse(data), evidence, "expected JSON evidence");
    const runner = fileURLToPath(
        new URL("../dist/scripts/assembler-oracle/run.js", import.meta.url),
    );
    const result = spawnSync(
        process.execPath,
        [runner, "--replay", "--revision", revision],
        {
            input: data,
            encoding: "utf8",
            windowsHide: true,
            timeout: 30000,
        },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
        throw Error(
            "Invalid assembler evidence: " + result.stderr.slice(0, 500),
        );
    assert.match(
        evidence.sha256,
        /^[0-9a-f]{64}$/,
        "missing audit fingerprint",
    );
    assert.equal(
        result.stdout.trim(),
        evidence.sha256,
        "missing replay confirmation",
    );
}

function applyEvidence(rows, entries, evidence) {
    const contracts = new Map(entries.map((e) => [e.id, e]));
    const observations = { arm64: [], macro: [], unsupported: [] };
    for (const { name, forms } of evidence.fixtures) {
        for (const {
            offset,
            kind,
            method,
            signature,
            checks,
            reason,
        } of forms) {
            const ref = { fixture: name, offset, method, signature };
            if (Object.hasOwn(observations, kind)) {
                observations[kind].push({ ...ref, ...(reason && { reason }) });
                continue;
            }
            const [id, ...operands] = signature.split(" ");
            const row = rows.get(id);
            assert.ok(
                row?.directEncoders.some(
                    (e) =>
                        e.method === method &&
                        e.forms.includes(operands.join(" ")),
                ),
                "missing typed encoder for " + signature,
            );
            const entry = contracts.get(id);
            const missing = entry.tests.filter(
                (test) =>
                    !checks.passed.includes(test) &&
                    !checks.inapplicable.includes(test),
            );
            assert.deepEqual(
                missing,
                checks.missing,
                "stale test obligations for " + id,
            );
            (row.independentForms ??= []).push({ ...ref, ...checks });
            if (!missing.length) {
                assert.ok(
                    checks.passed.includes("independent-bytes") &&
                        checks.passed.includes("rejected-operands") &&
                        evidence.rejections.some(
                            (r) =>
                                r.method === method &&
                                r.signature === signature &&
                                r.target ===
                                    (kind === "standalone" ? "encoder" : "x64"),
                        ),
                    "incomplete evidence for " + signature,
                );
                row.verified = true;
            }
        }
    }
    // A change to the obligation checks must not silently remove previously
    // credited forms even when the total is unchanged.
    for (const [id, fixture, offset] of [
        ["LEA", "addressing", 48],
        ["LEA", "addressing", 55],
    ])
        assert.ok(
            rows
                .get(id)
                ?.independentForms?.some(
                    (f) =>
                        f.fixture === fixture &&
                        f.offset === offset &&
                        !f.missing.length,
                ),
            "verified coverage floor: " + id + " " + fixture + "+" + offset,
        );
    return {
        revision: evidence.revision,
        sha256: evidence.sha256,
        tool: evidence.oracle.tool,
        version: evidence.oracle.version,
        observations,
    };
}

// Join the validated seed roster and pinned source inventory. A listing or
// static test reference never earns independent verification credit.
export function summarizeCoverage(
    catalog,
    baseline,
    entries,
    evidence,
    revision,
) {
    const groups = new Map(
        catalog.groups.map(({ id, owner }) => [id, { owner, entries: [] }]),
    );
    const byId = new Map(entries.map(({ id, group }) => [id, group]));
    const rows = new Map();
    for (const id of [...byId.keys()].sort()) {
        const row = {
            id,
            directEncoders: [],
            macroObservations: [],
            helperObservations: [],
            rawObservations: [],
            verified: false,
        };
        rows.set(id, row);
        groups.get(byId.get(id)).entries.push(row);
    }

    const assembler = "src/backend/x64/assembler.ts";
    const encoder = "src/backend/x64/encoder.ts";
    const methods = baseline.methods;
    const standalone = baseline.exports[encoder];
    const operationMethods = Object.keys(methods)
        .filter((name) => !Object.hasOwn(baseline.historical.exclusions, name))
        .sort();
    const macroMethods = [];
    const helperMethods = [];
    const rawMethods = [];
    let directMethods = 0;
    let standaloneEncoders = 0;
    for (const [source, declarations] of [
        [assembler, methods],
        [encoder, standalone],
    ]) {
        for (const method of Object.keys(declarations).sort()) {
            const { kind, forms, sequence, line, notes } = declarations[method];
            const ref = { source, method, line };
            switch (kind) {
                case "direct":
                case "standalone":
                    if (kind === "direct") directMethods++;
                    else standaloneEncoders++;
                    for (const [id, operands] of Object.entries(forms))
                        rows.get(id).directEncoders.push({
                            ...ref,
                            forms: operands,
                            ...(notes && { notes }),
                        });
                    break;
                case "macro":
                case "helper":
                    if (!sequence) break; // Non-encoding module helper
                    if (kind === "macro") macroMethods.push(method);
                    else helperMethods.push(method);
                    for (const [index, instruction] of sequence.entries()) {
                        const space = instruction.indexOf(" ");
                        const id = instruction.slice(0, space);
                        const form = instruction.slice(space + 1);
                        const row = rows.get(id);
                        const observations =
                            kind === "macro"
                                ? row.macroObservations
                                : row.helperObservations;
                        observations.push({ ...ref, index, form });
                    }
                    break;
                case "raw":
                    rawMethods.push(method);
                    break;
            }
        }
    }

    const math = baseline.machineMath;
    let x87Sites = 0;
    const x87Encodings = new Set();
    const mathFallbacks = [];
    for (const method of Object.keys(math.methods).sort()) {
        const { emit, arm64Fallback, softwareLine } = math.methods[method];
        mathFallbacks.push({ method, softwareLine, routines: arm64Fallback });
        for (const [line, instructions] of Object.entries(emit)) {
            x87Sites++;
            for (const [index, instruction] of instructions.entries()) {
                for (const token of instruction.split("/")) {
                    x87Encodings.add(token);
                    if (!Object.hasOwn(math.raw, token)) continue;
                    const [, signature] = math.raw[token];
                    const space = signature.indexOf(" ");
                    rows.get(signature.slice(0, space)).rawObservations.push({
                        method,
                        line: Number(line),
                        index,
                        token,
                        form: signature.slice(space + 1),
                    });
                }
            }
        }
    }

    const arm64 = baseline.arm64;
    // These two overrides use software division loops. Count fallbacks by
    // logical method, since a lowering can have different ARM64 semantics
    // or cover several component instructions on x64.
    const softwareDivideMethods = ["div", "idiv"];
    const noOpMethods = ["prefetch"];
    const arm64Implementations = operationMethods.filter(
        (method) =>
            !softwareDivideMethods.includes(method) &&
            !noOpMethods.includes(method),
    );
    let audit;
    if (evidence !== undefined || revision !== undefined) {
        validateEvidence(evidence, revision);
        audit = applyEvidence(rows, entries, evidence);
    }
    const groupReports = [...groups.keys()].sort().map((group) => {
        const { owner, entries } = groups.get(group);
        const counts = countCandidates(entries);
        const directEncodingGaps = entries
            .filter((row) => row.directEncoders.length === 0)
            .map((row) => row.id);
        return { group, owner, counts, directEncodingGaps, entries };
    });
    const counts = countCandidates([...rows.values()]);
    const required = 400;

    return {
        schemaVersion: 1,
        sourceIssue: catalog.sourceIssue,
        sourceSha: baseline.revision,
        pendingDeltas: baseline.pending.map(
            ({ pr, stateAtAudit, base, head, scope }) => ({
                pr,
                stateAtAudit,
                base,
                head,
                scope,
            }),
        ),
        conditions: catalog.conditions,
        counts,
        x64: {
            publicMethods: baseline.historical.publicMethods,
            logicalApiMethods: operationMethods.length,
            directMethods,
            standaloneEncoders,
            macroMethods,
            helperMethods,
            rawMethods,
            x87Sites,
            x87Encodings: x87Encodings.size,
            x87NonSeedEncodings: Object.keys(math.nonSeed).length,
        },
        arm64: {
            implementedLogicalMethods: arm64Implementations.length,
            overrides: Object.keys(arm64.overrides).length,
            inheritedMethods: Object.keys(arm64.inherited).length,
            targetOnlyMethods: Object.keys(arm64.native).sort(),
            noOpMethods,
            fallbackCount: softwareDivideMethods.length + mathFallbacks.length,
            softwareDivideMethods,
            mathFallbacks,
        },
        independentVerification: {
            status: audit ? "validated" : "unavailable",
            ...audit,
            issue: 820,
            required,
            missing: Math.max(0, required - counts.verified),
            thresholdMet: counts.verified >= required,
        },
        productionObservations: { status: "unavailable", count: null },
        groups: groupReports,
    };
}

function countCandidates(rows) {
    const directlyEncoded = rows.filter(
        (row) => row.directEncoders.length,
    ).length;
    return {
        candidates: rows.length,
        directlyEncoded,
        withoutDirectEncoder: rows.length - directlyEncoded,
        macroObserved: rows.filter((row) => row.macroObservations.length)
            .length,
        helperObserved: rows.filter((row) => row.helperObservations.length)
            .length,
        rawObserved: rows.filter((row) => row.rawObservations.length).length,
        verified: rows.filter((row) => row.verified).length,
    };
}
