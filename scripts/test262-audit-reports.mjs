// Coverage accounting shared by execution, resumption and publication.
import { createHash, randomUUID } from "node:crypto";
import {
    readFileSync,
    writeFileSync,
    renameSync,
    rmSync,
    readdirSync,
} from "node:fs";
import { join, resolve, relative } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
    caseToken,
    compilerOptions,
    returnedResult,
    verifyOutcome,
} from "./test262-audit-outcomes.mjs";
import {
    digest,
    frozenPlan,
    planBytes,
    shardCount,
    validToolchain,
    verifyShardProvenance,
} from "./test262-audit-plan.mjs";

const hash = (value) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const outcomes = ["pass", "fail", "skip", "timeout", "crash"];
export const finalPolicy =
    "latest-started-attempt; unfinished/infrastructure attempts never fall back";
export const counts = () => Object.fromEntries(outcomes.map((key) => [key, 0]));
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const ensure = (condition, message) => {
    if (!condition) throw Error(message);
};

export function atomicJSON(path, value) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {
            flag: "wx",
        });
        renameSync(temporary, path);
    } finally {
        rmSync(temporary, { force: true });
    }
}

export function validateExecution(execution) {
    ensure(
        typeof execution === "string" &&
            /^(?:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|github:[1-9][0-9]*:[1-9][0-9]*)$/.test(
                execution,
            ),
        "Missing/invalid audit execution identity; retain legacy evidence separately",
    );
    return execution;
}

export function validateManifest(manifest) {
    const { header, provenance, cases } = manifest;
    ensure(
        header?.schema === 2 && header.mode === "supported-contract",
        "Unsupported audit schema/mode; retain legacy evidence separately",
    );
    validateExecution(header.execution);
    ensure(
        Array.isArray(cases) && cases.length === header.cases,
        "Missing inventory cases",
    );
    ensure(
        provenance?.selectionHash === hash(cases) &&
            header.identity === hash(provenance),
        "Mismatched selection/provenance identity",
    );
    ensure(
        provenance.compiler?.revision &&
            validToolchain(provenance) &&
            provenance.test262?.revision &&
            provenance.test262.files &&
            provenance.test262.blobs &&
            provenance.filters &&
            provenance.settings &&
            provenance.config,
        "Missing compiler/source/harness/selection provenance",
    );
    const ids = new Set();
    for (const row of cases) {
        ensure(!ids.has(row.id), `Duplicate inventory case: ${row.id}`);
        ids.add(row.id);
        ensure(
            row.id === `${row.path}#${row.variant}` &&
                ["sloppy", "strict", "module", "raw"].includes(row.variant) &&
                row.sourceMode ===
                    (row.variant === "module" ? "module" : "script"),
            `Invalid case identity: ${row.id}`,
        );
        ensure(
            provenance.test262.files[`test/${row.path}`] === row.sourceHash &&
                Array.isArray(row.reasons) &&
                Array.isArray(row.metadata?.features),
            `Mismatched case source/metadata: ${row.id}`,
        );
    }
    return manifest;
}

export function reconcile(manifest, events) {
    const inventory = new Map(manifest.cases.map((row) => [row.id, row]));
    ensure(
        inventory.size === manifest.cases.length,
        "Duplicate inventory cases",
    );
    const attempts = new Map(),
        latest = new Map();
    for (const event of events) {
        ensure(inventory.has(event.id), `Unknown case: ${event.id}`);
        ensure(
            event.attempt ===
                attemptIdentity(manifest.header, event.id, event.sequence) &&
                Number.isSafeInteger(event.sequence) &&
                event.sequence > 0,
            "Invalid attempt identity",
        );
        if (event.event === "start") {
            ensure(
                !Object.hasOwn(event, "result") &&
                    !Object.hasOwn(event, "finished"),
                "Attempt start cannot contain a result or finish time",
            );
            ensure(
                !attempts.has(event.attempt) &&
                    event.sequence ===
                        (latest.get(event.id)?.sequence ?? 0) + 1,
                "Duplicate/out-of-order attempt",
            );
            const attempt = { ...event };
            attempts.set(event.attempt, attempt);
            latest.set(event.id, attempt);
        } else {
            const attempt = attempts.get(event.attempt);
            ensure(
                event.event === "finish" &&
                    attempt &&
                    !attempt.result &&
                    latest.get(event.id) === attempt,
                "Duplicate/orphaned attempt completion",
            );
            const row = event.result;
            ensure(
                row &&
                    Object.entries(inventory.get(event.id)).every(
                        ([key, value]) => equal(row[key], value),
                    ),
                `Mismatched case metadata: ${event.id}`,
            );
            ensure(
                (outcomes.includes(row.outcome) && !row.infrastructure) ||
                    (row.outcome === null &&
                        typeof row.infrastructure === "string" &&
                        row.infrastructure.length > 0),
                "Invalid/mixed outcome and infrastructure status",
            );
            ensure(
                !row.reasons.length || row.outcome === "skip",
                "Excluded case must remain a skip",
            );
            if (row.outcome !== null)
                verifyOutcome(
                    manifest,
                    inventory.get(event.id),
                    row,
                    event.attempt,
                );
            attempt.result = row;
            attempt.finished = event.time;
        }
    }
    const totals = counts(),
        results = [],
        infrastructure = [];
    let missing = 0;
    for (const row of manifest.cases) {
        const attempt = latest.get(row.id);
        if (!attempt) {
            missing++;
            continue;
        }
        if (!attempt.result || attempt.result.infrastructure) {
            infrastructure.push({
                id: row.id,
                attempt: attempt.attempt,
                reason: attempt.result?.infrastructure ?? "interrupted",
            });
        } else {
            totals[attempt.result.outcome]++;
            results.push({ ...attempt.result, attempt: attempt.attempt });
        }
    }
    return {
        policy: finalPolicy,
        complete: missing === 0 && infrastructure.length === 0,
        expected: inventory.size,
        missing,
        counts: totals,
        infrastructure,
        attempts: [...attempts.values()],
        results,
    };
}

const attemptIdentity = (header, id, sequence) =>
    hash([validateExecution(header.execution), header.identity, id, sequence]);
export const attemptStart = (header, id, sequence) => ({
    event: "start",
    id,
    sequence,
    attempt: attemptIdentity(header, id, sequence),
    time: new Date().toISOString(),
});
export const attemptFinish = (start, result) => ({
    ...start,
    event: "finish",
    time: new Date().toISOString(),
    result,
});

export function readJournal(manifest, text) {
    // A torn final JSONL record is rejected, never silently discarded. Retain
    // the original journal and repair it explicitly before resuming.
    ensure(
        text.endsWith("\n"),
        "Truncated audit journal; retain and repair the original before resuming",
    );
    const lines = text
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));
    ensure(
        equal(lines.shift(), manifest.header),
        "Incompatible audit resume provenance",
    );
    const state = reconcile(manifest, lines);
    return { events: lines, ...state };
}

export function makeReport(manifest, events, extra = {}) {
    return {
        ...extra,
        ...manifest.header,
        provenance: manifest.provenance,
        date: new Date().toISOString(),
        ...reconcile(manifest, events),
    };
}

export function validateReport(manifest, report) {
    validateManifest(manifest);
    if (manifest.provenance.selection || Object.hasOwn(report, "target"))
        ensure(
            report.target === manifest.provenance.settings.target,
            "Mismatched report target",
        );
    ensure(
        Object.entries(manifest.header).every(([key, value]) =>
            equal(report[key], value),
        ) && equal(report.provenance, manifest.provenance),
        "Incompatible report provenance",
    );
    ensure(Array.isArray(report.attempts), "Missing attempts");
    const events = report.attempts.flatMap((attempt) => {
        const { result, finished, ...start } = attempt;
        return result
            ? [start, { ...start, event: "finish", time: finished, result }]
            : [start];
    });
    const checked = reconcile(manifest, events);
    for (const key of [
        "policy",
        "complete",
        "expected",
        "missing",
        "counts",
        "infrastructure",
        "results",
    ])
        ensure(
            equal(report[key], checked[key]),
            `Report reconciliation mismatch: ${key}`,
        );
    return checked;
}

export function validateRetainedReport(manifest, report, journalText) {
    const checked = validateReport(manifest, report),
        journal = readJournal(manifest, journalText);
    const eventCount = checked.attempts.reduce(
        (n, a) => n + 1 + (a.result ? 1 : 0),
        0,
    );
    const prefix = reconcile(manifest, journal.events.slice(0, eventCount));
    ensure(
        equal(checked.attempts, prefix.attempts),
        "Existing report disagrees with audit progress",
    );
    // Progress may be newer than an atomically written final snapshot. In
    // particular, a newly started rerun invalidates an old complete snapshot.
    return journal;
}

export function coverageVerifier(shard) {
    const lines = readFileSync(join(shard, "SHA256SUMS"), "utf8").split(
        /\r?\n/,
    );
    const checksums = new Map();
    for (const line of lines) {
        if (!line) continue;
        const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
        if (!match || checksums.has(match[2]))
            throw Error("Invalid or duplicate coverage checksum");
        checksums.set(match[2], match[1]);
    }
    return (file, bytes) => {
        if (checksums.get(file) !== digest(bytes))
            throw Error("Coverage checksum mismatch/missing checksum: " + file);
    };
}

// Resolve only locally derived names. Absolute paths recorded by a worker
// are evidence about its invocation, never paths to open during recovery.
export function validateAttemptFiles(directory, manifest, state, verify) {
    const { header, provenance, cases } = manifest;
    const rows = new Map(cases.map((row) => [row.id, row]));
    const filesHash = digest(JSON.stringify(provenance.test262.files) + "\n");
    const options = compilerOptions(provenance.settings);
    for (const { id, attempt, result } of state.attempts) {
        if (!result || result.infrastructure || result.phase === "selection")
            continue;
        const row = rows.get(id);
        const load = (file) => {
            const name = "attempts/" + attempt + "/" + file;
            const bytes = readFileSync(join(directory, name));
            verify?.(name, bytes);
            return bytes;
        };
        const requestBytes = load("request.json");
        const request = JSON.parse(requestBytes.toString("utf8"));
        const snapshot = request.snapshot.replaceAll("\\", "/");
        const base = snapshot.slice(0, -"/sources".length);
        const scratch = base + "/attempts/" + attempt;
        ensure(
            equal(request.row, row) &&
                request.filesHash === filesHash &&
                request.token === caseToken(header, row) &&
                equal(request.options, options) &&
                snapshot.endsWith("/sources") &&
                request.filesPath.replaceAll("\\", "/") ===
                    base + "/files.json" &&
                request.result.replaceAll("\\", "/") ===
                    scratch + "/compiled.json" &&
                request.image.replaceAll("\\", "/") ===
                    scratch +
                        (provenance.platform === "win32"
                            ? "/case.exe"
                            : "/case"),
            "Mismatched request evidence: " + id,
        );
        const { compilerProcess, compiled, runtime } = result;
        if (returnedResult(compilerProcess)) {
            ensure(
                equal(
                    JSON.parse(load("compiled.json").toString("utf8")),
                    compiled,
                ) &&
                    (compiled.requestHash === undefined ||
                        (request.attempt === attempt &&
                            compiled.requestHash === digest(requestBytes))) &&
                    (!compiled.entryFile ||
                        compiled.entryFile.replaceAll("\\", "/") ===
                            snapshot + "/test/" + row.path),
                "Mismatched compiler evidence: " + id,
            );
        }
        for (const [phase, run] of [
            ["compile", compilerProcess],
            ["runtime", runtime],
        ]) {
            if (!run) continue;
            for (const stream of ["stdout", "stderr"])
                ensure(
                    load(phase + "/" + stream).toString("utf8") === run[stream],
                    "Mismatched " + phase + " output evidence: " + id,
                );
        }
    }
}

function verifySelection(shards, caseCount, { execution, provenance }) {
    if (!Object.hasOwn(provenance, "selection")) {
        ensure(!execution.startsWith("github:"), "Missing frozen selection");
        return false;
    }
    ensure(
        execution.startsWith("github:") &&
            ["linux", "win32"].includes(provenance.platform) &&
            provenance.selection?.shards === shardCount &&
            shards.length === shardCount,
        "Incomplete or incompatible frozen shard inventory",
    );
    // Reverse the round-robin partition using the unique shard IDs, independent
    // of registration order. A matching audit-set.json alone proves nothing
    // about cases omitted from both the set and the retained reports.
    const cases = new Array(caseCount);
    for (const { id, manifest } of shards) {
        const index = Number(id);
        ensure(
            Number.isInteger(index) &&
                String(index) === id &&
                index >= 0 &&
                index < shardCount,
            "Invalid frozen shard index",
        );
        for (const [offset, row] of manifest.cases.entries()) {
            const position = offset * shardCount + index;
            ensure(position < caseCount, "Missing frozen selection cases");
            cases[position] = row;
        }
    }
    const plan = frozenPlan(
        provenance.compiler.revision,
        provenance.toolingRevision,
        cases,
    );
    verifyShardProvenance(provenance, plan, digest(planBytes(plan)));
    return true;
}

export function loadAudit(directory, { resumeShard } = {}) {
    const root = resolve(directory),
        set = read(join(root, "audit-set.json"));
    ensure(
        set.schema === 1 && Array.isArray(set.shards) && set.shards.length > 0,
        "Missing shard inventory",
    );
    if (resumeShard)
        ensure(
            equal(set.shards, [resumeShard]),
            "Incompatible retained shard inventory",
        );
    const ids = new Set(),
        reports = new Set(),
        caseIds = new Set(),
        shards = [];
    let common;
    for (const shard of set.shards) {
        ensure(
            typeof shard.report === "string" &&
                /^t262-[A-Za-z0-9_-]+\.json$/.test(shard.report),
            "Invalid shard path",
        );
        ensure(
            typeof shard.id === "string" &&
                shard.id.length > 0 &&
                !ids.has(shard.id) &&
                !reports.has(shard.report),
            "Duplicate shard",
        );
        ids.add(shard.id);
        reports.add(shard.report);
        const path = join(root, shard.report);
        const manifest = validateManifest(read(path + ".inputs/manifest.json"));
        let report;
        try {
            report = read(path);
        } catch (error) {
            // Only a local wrapper preflight can resume before the first
            // snapshot. Summaries and frozen shards still require the file.
            if (
                !resumeShard ||
                error.code !== "ENOENT" ||
                manifest.provenance.selection ||
                manifest.header.execution.startsWith("github:")
            )
                throw error;
        }
        const journal = readFileSync(path + ".progress", "utf8");
        const state =
            report === undefined
                ? readJournal(manifest, journal)
                : validateRetainedReport(manifest, report, journal);
        // An audit set is one immutable selection and execution environment.
        // Shards partition its inventory, rather than changing filters.
        const { selectionHash, ...provenance } = manifest.provenance;
        if (common) {
            ensure(
                equal(common, {
                    execution: manifest.header.execution,
                    provenance,
                }),
                "Mismatched compiler/source/harness/selection/execution metadata across shards",
            );
            // Intern only after independently validating this shard. Object
            // equality ignores key order, but the request's filesHash does not.
            for (const key of ["files", "blobs"]) {
                const prior = common.provenance.test262[key];
                if (
                    equal(
                        Object.keys(prior),
                        Object.keys(provenance.test262[key]),
                    )
                )
                    provenance.test262[key] = prior;
            }
        } else common = { execution: manifest.header.execution, provenance };
        if (report) report.provenance = manifest.provenance;
        for (const row of manifest.cases) {
            ensure(
                !caseIds.has(row.id),
                `Duplicate case across shards: ${row.id}`,
            );
            caseIds.add(row.id);
        }
        shards.push({ id: shard.id, manifest, report, state });
    }
    // Reject unregistered reports rather than allowing filename ordering to
    // decide which run counts. Missing registered shards fail at read time.
    for (const name of readdirSync(root))
        ensure(
            !/^r\d+$/.test(name) &&
                (!/^t262-.*\.json$/.test(name) || reports.has(name)),
            `Unregistered shard/legacy rerun: ${name}`,
        );
    ensure(
        Array.isArray(set.cases) &&
            new Set(set.cases).size === set.cases.length &&
            equal([...caseIds].sort(), [...set.cases].sort()),
        "Audit set has missing/duplicate cases",
    );
    const fullSelection = verifySelection(shards, caseIds.size, common);
    for (const [index, { id, manifest, state }] of shards.entries()) {
        const name = set.shards[index].report;
        const directory = fullSelection ? join(root, "shard-" + id) : root;
        const verify = fullSelection ? coverageVerifier(directory) : undefined;
        if (verify)
            for (const suffix of ["", ".progress", ".inputs/manifest.json"])
                verify(name + suffix, readFileSync(join(root, name + suffix)));
        validateAttemptFiles(
            join(directory, name + ".inputs"),
            manifest,
            state,
            (path, bytes) => verify?.(name + ".inputs/" + path, bytes),
        );
    }
    return {
        set,
        shards,
        fullSelection,
        complete: shards.every((s) => s.state.complete),
    };
}

const dispositions = [
    "contract-exception",
    "unsupported-feature",
    "harness-limitation",
    "unexpected-failure",
    "intl-data-gap",
];
export function summarize(audit, annotations = { schema: 1, entries: [] }) {
    ensure(
        annotations.schema === 1 && Array.isArray(annotations.entries),
        "Invalid classification document",
    );
    const evidence = new Map();
    for (const entry of annotations.entries) {
        ensure(
            !evidence.has(entry.attempt) &&
                dispositions.includes(entry.disposition) &&
                typeof entry.reason === "string" &&
                entry.reason.length > 0 &&
                Array.isArray(entry.evidence) &&
                entry.evidence.length > 0 &&
                entry.evidence.every(
                    (e) => typeof e === "string" && e.length > 0,
                ),
            "Missing evidence or duplicate disposition",
        );
        evidence.set(entry.attempt, entry);
    }
    const total = counts(),
        categories = {},
        classificationCounts = {},
        classifications = [],
        later = counts();
    const allAttempts = new Map(
        audit.shards.flatMap((s) =>
            s.state.attempts.map((a) => [
                a.attempt,
                {
                    ...a,
                    provenance: s.manifest.header.identity,
                    execution: s.manifest.header.execution,
                },
            ]),
        ),
    );
    for (const [attempt, entry] of evidence) {
        const actual = allAttempts.get(attempt);
        ensure(
            actual?.id === entry.id &&
                actual.provenance === entry.identity &&
                actual.execution === entry.execution &&
                actual.result &&
                actual.result.outcome !== "pass" &&
                actual.result.outcome !== null,
            "Stale/unknown classification provenance",
        );
        ensure(
            entry.disposition !== "intl-data-gap" ||
                actual.result.category === "intl402",
            "Intl data gap outside Intl",
        );
    }
    for (const shard of audit.shards)
        for (const row of shard.state.results) {
            total[row.outcome]++;
            (categories[row.category] ??= counts())[row.outcome]++;
            const features = row.metadata.features.filter((f) =>
                shard.manifest.provenance.config.supportedLaterFeatures?.includes(
                    f,
                ),
            );
            if (features.length && !row.reasons.length) later[row.outcome]++;
            if (row.outcome === "pass") continue;
            const reviewed = evidence.get(row.attempt);
            let disposition = reviewed?.disposition;
            if (!disposition) {
                const config = shard.manifest.provenance.config;
                const unsupported = row.reasons.some(
                    (r) =>
                        (r.kind === "feature" &&
                            config.unsupportedFeatures.includes(r.value)) ||
                        (r.kind === "path" &&
                            config.unsupportedPaths.some(
                                (p) => p.path === r.value,
                            )),
                );
                disposition = unsupported
                    ? "unsupported-feature"
                    : row.outcome === "skip"
                      ? row.phase === "selection" &&
                        row.reasons.some(
                            (r) => r.kind === "path" || r.kind === "feature",
                        )
                          ? "selection-filter"
                          : "harness-limitation"
                      : "unexpected-failure";
            }
            classificationCounts[disposition] =
                (classificationCounts[disposition] ?? 0) + 1;
            classifications.push({
                id: row.id,
                attempt: row.attempt,
                identity: shard.manifest.header.identity,
                execution: shard.manifest.header.execution,
                outcome: row.outcome,
                disposition,
                reviewed: !!reviewed,
                reason: reviewed?.reason ?? row.reason ?? row.reasons,
                evidence: reviewed?.evidence ?? [],
                phase: row.phase,
                completion: row.completion,
                sourceMode: row.sourceMode,
                sourceHash: row.sourceHash,
                revision: shard.manifest.provenance.test262.revision,
            });
        }
    // Keep the single-shard summary format. loadAudit has checked all
    // shared fields independently before a multi-shard summary can use them.
    const shared = audit.shards.length > 1;
    const { selectionHash, ...commonProvenance } =
        audit.shards[0].manifest.provenance;
    const commonHash = shared ? hash(commonProvenance) : undefined;
    return {
        schema: 1,
        complete: audit.complete,
        coverage: {
            fullSelection: audit.fullSelection === true,
            expected: audit.set.cases.length,
            accounted: Object.values(total).reduce((a, b) => a + b, 0),
        },
        counts: total,
        categories,
        infrastructure: audit.shards.flatMap((s) => s.state.infrastructure),
        attemptInfrastructure: audit.shards.flatMap((s) =>
            s.state.attempts
                .filter((a) => !a.result || a.result.infrastructure)
                .map((a) => ({
                    id: a.id,
                    attempt: a.attempt,
                    reason: a.result?.infrastructure ?? "interrupted",
                    superseded: !s.state.infrastructure.some(
                        (i) => i.attempt === a.attempt,
                    ),
                })),
        ),
        missing: audit.shards.reduce((n, s) => n + s.state.missing, 0),
        supportedLaterFeatures: {
            additive: false,
            counts: later,
            featureTags:
                audit.shards[0].manifest.provenance.config
                    .supportedLaterFeatures ?? [],
        },
        classificationCounts,
        classifications,
        reviewedDispositions: annotations.entries,
        ...(shared ? { commonProvenance } : {}),
        provenance: audit.shards.map((s, index) => ({
            shard: s.id,
            identity: s.manifest.header.identity,
            execution: s.manifest.header.execution,
            ...(shared
                ? {
                      commonHash,
                      selectionHash: s.manifest.provenance.selectionHash,
                      manifest:
                          audit.set.shards[index].report +
                          ".inputs/manifest.json",
                  }
                : s.manifest.provenance),
        })),
    };
}

function comparisonInputs(provenance) {
    // Compiler deliberately omitted: this is a compiler regression comparison.
    // Everything that defines the test/host/harness selection must be equal.
    return hash({
        test262: provenance.test262,
        tools: provenance.tools,
        config: provenance.config,
        filters: provenance.filters,
        settings: provenance.settings,
        platform: provenance.platform,
        arch: provenance.arch,
        node: provenance.node,
    });
}

export function compareAudits(current, baseline) {
    const index = (audit) =>
        new Map(
            audit.shards.flatMap((s) => {
                const inputs = comparisonInputs(s.manifest.provenance);
                const results = new Map(s.state.results.map((r) => [r.id, r]));
                return s.manifest.cases.map((row) => [
                    row.id,
                    {
                        key: hash([inputs, row]),
                        result: results.get(row.id),
                    },
                ]);
            }),
        );
    const before = index(baseline),
        after = index(current);
    const equivalent = [],
        nonComparable = [],
        regressions = [],
        fixes = [];
    for (const id of new Set([...before.keys(), ...after.keys()])) {
        const a = before.get(id),
            b = after.get(id);
        if (!a || !b || a.key !== b.key || !a.result || !b.result) {
            nonComparable.push({
                id,
                reason:
                    !a || !b
                        ? "selection-only"
                        : a.key !== b.key
                          ? "source/mode/harness/host/selection mismatch"
                          : "incomplete execution",
            });
            continue;
        }
        equivalent.push(id);
        if (
            a.result.outcome === "pass" &&
            ["fail", "timeout", "crash"].includes(b.result.outcome)
        )
            regressions.push(id);
        if (
            ["fail", "timeout", "crash"].includes(a.result.outcome) &&
            b.result.outcome === "pass"
        )
            fixes.push(id);
    }
    return { equivalent, nonComparable, regressions, fixes };
}

export function compareLegacy(current, directory) {
    // Originals are read only. Path-only legacy results cannot establish mode,
    // source or harness equivalence; never manufacture regression claims.
    const reports = [];
    const visit = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) visit(path);
            else if (entry.name.endsWith("-report.json")) {
                const report = read(path),
                    totals = { pass: 0, fail: 0, skip: 0 },
                    seen = new Set();
                ensure(
                    Array.isArray(report.results),
                    "Invalid historical results",
                );
                for (const row of report.results) {
                    ensure(
                        typeof row.path === "string" &&
                            !seen.has(row.path) &&
                            Object.hasOwn(totals, row.outcome),
                        "Duplicate/invalid historical result",
                    );
                    seen.add(row.path);
                    totals[row.outcome]++;
                }
                for (const key of Object.keys(totals))
                    ensure(
                        totals[key] === report.counts[key],
                        "Historical count reconciliation failed",
                    );
                const { results, ...metadata } = report;
                reports.push({
                    path: relative(directory, path),
                    counts: totals,
                    metadata,
                    revision: report.revision,
                    comparable: 0,
                    nonComparable: report.results.length,
                    reason: "Legacy path-only identities lack source mode, source bytes and complete harness provenance",
                });
            }
        }
    };
    visit(directory);
    ensure(reports.length, "No historical reports found");
    return {
        kind: "legacy",
        equivalent: [],
        regressions: [],
        fixes: [],
        reports,
        currentNonComparable: current.set.cases.length,
    };
}
