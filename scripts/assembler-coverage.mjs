// Join the validated seed roster and pinned source inventory. Coverage here
// is static and never inferred from a listing or a test call site.
export function summarizeCoverage(catalog, baseline, entries) {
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
        // #820 must supply independent evidence before any row can qualify.
        independentVerification: {
            status: "unavailable",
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
