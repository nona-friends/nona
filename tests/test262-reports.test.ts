import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    existsSync,
    writeFileSync,
    rmSync,
    readdirSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const reports = await import(
    pathToFileURL(resolve("scripts/test262-audit-reports.mjs")).href
);
const helpers = await import(
    pathToFileURL(resolve("scripts/test262-audit-helpers.mjs")).href
);
const { supportedContract } = await import(
    pathToFileURL(resolve("scripts/test262-audit-config.mjs")).href
);
const copy = (value: any) => structuredClone(value);
const { observedResult, tokenFor, writeAttemptFiles } = await import(
    pathToFileURL(resolve("tests/fixtures/test262-audit-evidence.mjs")).href
);
function fixture() {
    const cases = [
        "language/eval.js",
        "language/second.js",
        "annexB/skip.js",
        "built-ins/Atomics/time.js",
        "intl402/crash.js",
        "language/eval.js",
    ].map((path, i) => ({
        id: `${path}#${i === 5 ? "strict" : "sloppy"}`,
        path,
        variant: i === 5 ? "strict" : "sloppy",
        sourceMode: "script",
        category: path.startsWith("built-ins/Atomics/")
            ? "Atomics"
            : path.split("/")[0],
        sourceHash: helpers.sha256(path),
        metadata: {
            flags: [],
            includes: [],
            features: i === 0 ? ["regexp-match-indices"] : [],
        },
        reasons:
            i === 2
                ? [
                      {
                          kind: "feature",
                          value: "unsupported",
                          reason: "not implemented",
                      },
                  ]
                : [],
    }));
    const provenance: any = {
        compiler: {
            revision: "compiler-a",
            inputs: { "src/compiler.ts": helpers.sha256("input") },
            outputs: { "dist/src/compiler.js": helpers.sha256("output") },
        },
        test262: {
            revision: "pin",
            blobs: { "harness/assert.js": "blob" },
            files: {
                "harness/assert.js": helpers.sha256("assert"),
                "harness/sta.js": helpers.sha256("sta"),
                "harness/doneprintHandle.js": helpers.sha256("done"),
                ...Object.fromEntries(
                    cases.map((c) => ["test/" + c.path, c.sourceHash]),
                ),
            },
        },
        tools: { adapter: helpers.sha256("same") },
        config: {
            unsupportedFeatures: ["unsupported"],
            unsupportedPaths: [],
            supportedLaterFeatures: ["regexp-match-indices"],
        },
        filters: {},
        settings: {
            timeout: 1000,
            target: "win32-x64",
            gcStress: false,
            fullRuntime: false,
            unhandledRejections: "ignore",
        },
        node: { version: "test", executableHash: helpers.sha256("node") },
        platform: "win32",
        arch: "x64",
        selectionHash: helpers.identity(cases),
    };
    const manifest: any = {
        header: {
            schema: 2,
            mode: "supported-contract",
            identity: helpers.identity(provenance),
            execution: randomUUID(),
            cases: cases.length,
        },
        provenance,
        cases,
    };
    const events: any[] = [];
    for (const [i, row] of cases.entries()) {
        const start = reports.attemptStart(manifest.header, row.id, 1);
        events.push(
            start,
            reports.attemptFinish(
                start,
                observedResult(
                    manifest,
                    row,
                    ["pass", "fail", "skip", "timeout", "crash", "pass"][i],
                ),
            ),
        );
    }
    return { manifest, events };
}
function reidentify(manifest: any) {
    manifest.provenance.selectionHash = helpers.identity(manifest.cases);
    manifest.header.identity = helpers.identity(manifest.provenance);
    manifest.header.cases = manifest.cases.length;
}
function rebind(manifest: any, events: any[]) {
    return events.map((event) => ({
        ...event,
        attempt: reports.attemptStart(manifest.header, event.id, event.sequence)
            .attempt,
        ...(event.result
            ? {
                  result: observedResult(
                      manifest,
                      manifest.cases.find((row: any) => row.id === event.id),
                      event.result.outcome,
                      event.sequence,
                  ),
              }
            : {}),
    }));
}
function store(directory: string, manifest: any, events: any[]) {
    const name = "t262-supported-contract.json",
        path = join(directory, name);
    mkdirSync(path + ".inputs", { recursive: true });
    reports.atomicJSON(path + ".inputs/manifest.json", manifest);
    writeAttemptFiles(path + ".inputs", manifest, events);
    reports.atomicJSON(path, reports.makeReport(manifest, events));
    writeFileSync(
        path + ".progress",
        [
            JSON.stringify(manifest.header),
            ...events.map((e: any) => JSON.stringify(e)),
            "",
        ].join("\n"),
    );
    reports.atomicJSON(join(directory, "audit-set.json"), {
        schema: 1,
        shards: [{ id: "supported-contract", report: name }],
        cases: manifest.cases.map((c: any) => c.id),
    });
    return reports.loadAudit(directory);
}
function temporary(t: any) {
    const directory = mkdtempSync(resolve("work-test262-reports-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
}

const invalidClaims: Record<string, (result: any) => void> = {
    "absent execution": (r: any) => {
        delete r.compilerProcess;
        delete r.compiled;
        delete r.runtime;
    },
    "contradictory runtime exit": (r: any) => (r.runtime.status = 1),
    "missing native process": (r: any) => delete r.runtime,
    "missing compiler result": (r: any) => delete r.compiled,
    "missing compiler process": (r: any) => delete r.compilerProcess,
    "failed compiler": (r: any) => (r.compilerProcess.status = 1),
    "impossible compiler success": (r: any) =>
        (r.compiled.diagnostics = [{ code: "E_SYNTAX" }]),
    "invalid timeout": (r: any) => (r.runtime.errorCode = "ETIMEDOUT"),
    "missing setup": (r: any) => (r.runtime.stdout = ""),
    "missing harness input": (r: any) => r.compiled.used.pop(),
    "empty instrumented prelude": (r: any) =>
        (r.compiled.preludeHash = helpers.sha256("")),
    "substituted instrumented prelude": (r: any) =>
        (r.compiled.preludeHash = helpers.sha256("another prelude")),
    "substituted instrumented source": (r: any) =>
        (r.compiled.effectiveSourceHash = helpers.sha256("another script")),
    "missing instrumented input binding": (r: any) =>
        delete r.compiled.inputHash,
    "substituted request digest": (r: any) =>
        (r.compiled.requestHash = helpers.sha256("another request")),
    "unexplained strictness in sloppy input": (r: any) =>
        (r.compiled.effectiveStrict = true),
    "wrong completion": (r: any) =>
        (r.completion = { kind: "throw", type: "Error" }),
    "false timeout": (r: any) => (r.outcome = "timeout"),
    "unjustified skip": (r: any) => (r.outcome = "skip"),
    "false crash": (r: any) => (r.outcome = "crash"),
};
for (const [problem, mutate] of Object.entries(invalidClaims))
    test("reconciliation rejects " + problem, () => {
        const { manifest, events } = fixture();
        mutate(events[1].result);
        assert.throws(() => reports.reconcile(manifest, events), /evidence/);
    });

test("retained instrumented results cannot be exchanged between variants of one file", (t) => {
    const { manifest, events } = fixture();
    events[1].result.compiled = copy(events[11].result.compiled);
    assert.throws(() => store(temporary(t), manifest, events), /evidence/);
});

test("instrumented results cannot borrow another case token with matching strictness", () => {
    const { manifest, events } = fixture();
    const other = copy(manifest);
    other.provenance.compiler.revision = "other";
    reidentify(other);
    events[1].result.compiled = rebind(other, events)[1].result.compiled;
    assert.throws(() => reports.reconcile(manifest, events), /evidence/);
});

test("instrumented compiler evidence belongs to a single attempt", () => {
    const { manifest, events } = fixture();
    const retry = reports.attemptStart(manifest.header, events[0].id, 2);
    events.push(retry, reports.attemptFinish(retry, copy(events[1].result)));
    assert.throws(() => reports.reconcile(manifest, events), /evidence/);
    events.at(-1).result = observedResult(
        manifest,
        manifest.cases[0],
        "pass",
        2,
    );
    assert.equal(reports.reconcile(manifest, events).counts.pass, 2);
});

test("attributable parse and typed runtime negatives reconcile only with matching observations", (t) => {
    const { manifest, events } = fixture();
    manifest.cases[0].metadata.negative = {
        phase: "parse",
        type: "SyntaxError",
    };
    const entry = manifest.cases[0];
    entry.parseSourceHash = helpers.sha256("\n" + entry.path);
    manifest.cases[1].metadata.negative = {
        phase: "runtime",
        type: "TypeError",
    };
    manifest.cases[1].metadata.flags.push("async");
    reidentify(manifest);
    const own = rebind(manifest, events);
    const parse = own[1].result;
    delete parse.runtime;
    parse.phase = "parse";
    parse.completion = { kind: "throw", type: "SyntaxError" };
    parse.compiled = {
        ok: false,
        entryFile: parse.compiled.entryFile,
        used: ["test/" + entry.path],
        preludeHash: helpers.sha256(""),
        effectiveSourceHash: entry.parseSourceHash,
        effectiveStrict: false,
        diagnostics: [{ code: "E_SYNTAX", file: parse.compiled.entryFile }],
    };
    const run = own[3].result;
    const token = tokenFor(manifest.header, run);
    run.runtime.stdout = token + ":ready\n" + token + ":throw:TypeError\n";
    Object.assign(run, {
        outcome: "pass",
        completion: { kind: "throw", type: "TypeError" },
        completions: 0,
        asyncFailures: 0,
    });
    assert.equal(
        store(temporary(t), manifest, own).shards[0].state.counts.pass,
        3,
    );
    const strictHash = helpers.sha256('"use strict";\n\n' + entry.path);
    for (const replacement of [
        { used: ["harness/assert.js"] },
        { used: ["test/" + entry.path, "harness/assert.js"] },
        { effectiveStrict: true },
        { preludeHash: helpers.sha256("injected harness") },
        { effectiveSourceHash: helpers.sha256("different source") },
        { effectiveStrict: true, effectiveSourceHash: strictHash },
        { effectiveSourceHash: undefined },
        { used: undefined },
        { preludeHash: undefined },
        { effectiveStrict: undefined },
        { stage: "preparation" },
    ]) {
        const changed = copy(own);
        Object.assign(changed[1].result.compiled, replacement);
        assert.throws(() => reports.reconcile(manifest, changed), /evidence/);
    }
    const exchanged = copy(own);
    Object.assign(exchanged[1].result.compiled, {
        used: ["harness/assert.js"],
        effectiveSourceHash: helpers.sha256("different source"),
        preludeHash: helpers.sha256("injected harness"),
        effectiveStrict: true,
    });
    assert.throws(() => store(temporary(t), manifest, exchanged), /evidence/);
    const ambiguous = copy(own);
    const skip = ambiguous[1].result;
    skip.compiled.diagnostics[0].code = "E_BIND";
    delete skip.completion;
    Object.assign(skip, {
        outcome: "skip",
        phase: "compile",
        reasonKind: "adapter",
        reason: "Compiler diagnostic does not expose an unambiguous ECMAScript phase and exception type",
    });
    assert.equal(reports.reconcile(manifest, ambiguous).counts.skip, 2);
    skip.compiled.effectiveStrict = true;
    assert.throws(() => reports.reconcile(manifest, ambiguous), /evidence/);
    for (const tamper of [
        (e: any) =>
            (e[1].result.compiled.diagnostics[0].file = "dependency.js"),
        (e: any) => delete e[1].result.compiled.entryFile,
        (e: any) => (e[1].result.compiled.diagnostics[0].code = "E_MODULE"),
        (e: any) => (e[3].result.runtime.stdout = token + ":throw:TypeError\n"),
        (e: any) => (e[3].result.runtime.status = 0),
        (e: any) => (e[3].result.completions = 1),
    ]) {
        const changed = copy(own);
        tamper(changed);
        assert.throws(() => reports.reconcile(manifest, changed), /evidence/);
    }
});

test("compiler and runtime adapter limitations remain accountable skips", (t) => {
    const { manifest, events } = fixture();
    const compile = events[1].result;
    delete compile.runtime;
    delete compile.completion;
    compile.compiled = {
        adapter: "Agent source is not a statically extractable string",
    };
    Object.assign(compile, {
        outcome: "skip",
        phase: "compile",
        reasonKind: "adapter",
        reason: compile.compiled.adapter,
    });
    const run = events[3].result;
    delete run.completion;
    run.runtime.stdout +=
        tokenFor(manifest.header, run) + ":adapter:evalScript\n";
    Object.assign(run, {
        outcome: "skip",
        reasonKind: "adapter",
        reason: "Unavailable host capability: evalScript",
    });
    const audit = store(temporary(t), manifest, events);
    assert.equal(audit.complete, true);
    assert.equal(audit.shards[0].state.counts.skip, 3);
    run.reason = "unrelated";
    assert.throws(() => reports.reconcile(manifest, events), /evidence/);
});

test("retained realm limitations after partial stdout invalidate an otherwise matching negative", (t) => {
    const { manifest, events } = fixture();
    manifest.cases[1].metadata.negative = {
        phase: "runtime",
        type: "EvalError",
    };
    reidentify(manifest);
    const attempts = rebind(manifest, events);
    const run = attempts[3].result;
    const token = tokenFor(manifest.header, run);
    const ready = `${token}:ready\nx`;
    const thrown = `${token}:throw:EvalError\n`;
    run.runtime.stdout = ready + "\n" + thrown;
    run.outcome = "pass";
    run.completion = { kind: "throw", type: "EvalError" };
    assert.equal(reports.reconcile(manifest, attempts).counts.pass, 3);

    // Check both a separately framed marker and output from the old adapter.
    for (const separator of ["\n", ""]) {
        const changed = copy(attempts);
        const claim = changed[3].result;
        claim.runtime.stdout =
            ready + separator + token + ":adapter:createRealm\n" + thrown;
        assert.throws(() => reports.reconcile(manifest, changed), /evidence/);
        delete claim.completion;
        Object.assign(claim, {
            outcome: "skip",
            reasonKind: "adapter",
            reason: "Unavailable host capability: createRealm",
        });
        const audit = store(temporary(t), manifest, changed);
        const summary = reports.summarize(audit);
        const classification = summary.classifications.find(
            (row: any) => row.id === claim.id,
        );
        assert.equal(classification.outcome, "skip");
        assert.equal(classification.disposition, "harness-limitation");
        assert.equal(classification.reason, claim.reason);
    }
});

test("compile timeouts and crashes can lack an adapter result file and never require native output", (t) => {
    const { manifest, events } = fixture();
    for (const index of [7, 9]) {
        const r = events[index].result;
        r.phase = "compile";
        if (r.outcome === "crash")
            r.reason = "Compiler returned no result/diagnostics";
        r.compilerProcess = r.compiled = r.runtime;
        delete r.runtime;
    }
    const summary = reports.summarize(store(temporary(t), manifest, events));
    assert.equal(summary.counts.timeout, 1);
    assert.equal(summary.counts.crash, 1);
    assert.equal(summary.complete, true);
});

test("standalone summaries require original requests, results and process output for completed attempts", (t) => {
    const { manifest, events } = fixture(),
        directory = temporary(t);
    store(directory, manifest, events);
    const dir = join(
        directory,
        "t262-supported-contract.json.inputs/attempts",
        events[0].attempt,
    );
    for (const file of [
        "request.json",
        "compiled.json",
        "compile/stdout",
        "compile/stderr",
        "runtime/stdout",
        "runtime/stderr",
    ]) {
        const path = join(dir, file);
        const bytes = readFileSync(path);
        rmSync(path);
        assert.throws(() => reports.loadAudit(directory), /ENOENT|evidence/);
        writeFileSync(path, bytes);
    }
    const path = join(dir, "request.json");
    const requestBytes = readFileSync(path);
    const request = JSON.parse(requestBytes.toString("utf8"));
    for (const change of [
        { options: { ...request.options, target: "linux-x64" } },
        { token: "another token" },
        { result: "/attempts/another/compiled.json" },
        { extra: "not in the original request" },
    ]) {
        reports.atomicJSON(path, { ...request, ...change });
        assert.throws(() => reports.loadAudit(directory), /evidence/);
    }
    writeFileSync(path, requestBytes);
    assert.equal(reports.loadAudit(directory).complete, true);
    writeFileSync(join(dir, "runtime/stdout"), "");
    assert.throws(
        () => reports.loadAudit(directory),
        /Mismatched runtime output evidence/,
    );
});

test("all five outcomes reconcile by variant with Intl separate and later features non-additive", (t) => {
    const { manifest, events } = fixture(),
        directory = temporary(t);
    reports.validateManifest(manifest);
    const audit = store(directory, manifest, events),
        summary = reports.summarize(audit);
    assert.deepEqual(summary.counts, {
        pass: 2,
        fail: 1,
        skip: 1,
        timeout: 1,
        crash: 1,
    });
    assert.equal(summary.coverage.accounted, manifest.cases.length);
    assert.equal(summary.coverage.fullSelection, false);
    assert.equal(summary.categories.intl402.crash, 1);
    assert.equal(summary.categories.Atomics.timeout, 1);
    assert.deepEqual(summary.supportedLaterFeatures.counts, {
        pass: 1,
        fail: 0,
        skip: 0,
        timeout: 0,
        crash: 0,
    });
    assert.equal(summary.supportedLaterFeatures.additive, false);
    assert.equal(summary.complete, true);
    assert.match(
        audit.shards[0].report.attempts[1].result.runtime.stdout,
        /effect:1\neffect:2\n$/,
    );
});

test("Array.fromAsync and hashbang contribute to selected later-feature counts once per variant", (t) => {
    const { manifest, events } = fixture();
    manifest.provenance.config.supportedLaterFeatures =
        supportedContract.supportedLaterFeatures;
    const tags = [
        ["Array.fromAsync", "hashbang"],
        ["hashbang"],
        ["Array.fromAsync"],
    ];
    for (const [i, features] of tags.entries()) {
        manifest.cases[i].metadata.features = features;
        events[i * 2 + 1].result.metadata.features = features;
    }
    reidentify(manifest);
    const own = rebind(manifest, events);
    const summary = reports.summarize(store(temporary(t), manifest, own));
    assert.deepEqual(summary.supportedLaterFeatures.counts, {
        pass: 1,
        fail: 1,
        skip: 0,
        timeout: 0,
        crash: 0,
    });
    assert.deepEqual(summary.counts, {
        pass: 2,
        fail: 1,
        skip: 1,
        timeout: 1,
        crash: 1,
    });
});

test("interrupted and resumed attempts never fall back to older passes", (t) => {
    const { manifest, events } = fixture();
    const start = reports.attemptStart(
        manifest.header,
        manifest.cases[0].id,
        2,
    );
    events.push(start);
    const journal = [
        JSON.stringify(manifest.header),
        ...events.map((e) => JSON.stringify(e)),
        "",
    ].join("\n");
    const resumed = reports.readJournal(manifest, journal);
    assert.equal(resumed.complete, false);
    assert.equal(resumed.counts.pass, 1);
    assert.equal(resumed.infrastructure[0].reason, "interrupted");
    assert.throws(
        () => reports.readJournal(manifest, journal.slice(0, -1)),
        /Truncated/,
    );
    const retry = reports.attemptStart(manifest.header, start.id, 3);
    events.push(
        retry,
        reports.attemptFinish(retry, {
            ...manifest.cases[0],
            outcome: "fail",
            phase: "compile",
            reason: "Unexpected compiler diagnostic or negative phase/type mismatch",
            compilerProcess: events[1].result.compilerProcess,
            compiled: {
                ok: false,
                entryFile: events[1].result.compiled.entryFile,
                diagnostics: [{ code: "E_SYNTAX", message: "all details" }],
            },
        }),
    );
    const audit = store(temporary(t), manifest, events),
        summary = reports.summarize(audit);
    assert.equal(summary.complete, true);
    assert.equal(summary.counts.fail, 2);
    const preparation = events.at(-1).result.compiled;
    preparation.stage = "preparation";
    assert.equal(reports.reconcile(manifest, events).counts.fail, 2);
    preparation.used = ["test/" + start.id.split("#")[0]];
    assert.throws(() => reports.reconcile(manifest, events), /evidence/);
    assert.equal(summary.attemptInfrastructure[0].superseded, true);
    assert.equal(audit.shards[0].state.attempts.length, 8);
    assert.equal(audit.shards[0].state.attempts[0].result.outcome, "pass");
});

test("infrastructure failures stay outside the five mutually exclusive outcomes", (t) => {
    const { manifest, events } = fixture();
    const start = reports.attemptStart(
        manifest.header,
        manifest.cases[0].id,
        2,
    );
    events.push(
        start,
        reports.attemptFinish(start, {
            ...manifest.cases[0],
            outcome: null,
            infrastructure: "spawn ENOENT",
            compilerProcess: {
                status: null,
                signal: null,
                stderr: "all details",
            },
        }),
    );
    const summary = reports.summarize(store(temporary(t), manifest, events));
    assert.equal(summary.complete, false);
    assert.equal(summary.counts.pass, 1);
    assert.equal(summary.infrastructure.length, 1);
    assert.equal(
        summary.coverage.expected,
        summary.coverage.accounted +
            summary.infrastructure.length +
            summary.missing,
    );
    const bad = copy(events);
    bad.at(-1).result.outcome = "crash";
    assert.throws(() => reports.reconcile(manifest, bad), /mixed outcome/);
});

test("unknown/duplicate cases, starts, finishes, missing coverage and mismatched row metadata are rejected", (t) => {
    const { manifest, events } = fixture();
    for (const changed of [
        [...events, events[0]],
        [...events, events[1]],
        [{ ...events[0], id: "missing" }],
        [{ ...events[0], sequence: 2 }],
        [events[1]],
    ])
        assert.throws(() => reports.reconcile(manifest, changed));
    for (const key of [
        "sourceHash",
        "sourceMode",
        "metadata",
        "reasons",
        "variant",
    ]) {
        const changed = copy(events);
        changed[1].result[key] = "changed";
        assert.throws(() => reports.reconcile(manifest, changed), /metadata/);
    }
    const missing = store(temporary(t), manifest, events.slice(0, -2));
    assert.equal(missing.complete, false);
    assert.equal(reports.summarize(missing).missing, 1);
    const duplicate = copy(manifest);
    duplicate.cases.push(duplicate.cases[0]);
    reidentify(duplicate);
    assert.throws(() => reports.validateManifest(duplicate), /Duplicate/);
});

test("existing report counts, complete flags, attempts and provenance are checked before acceptance", () => {
    const { manifest, events } = fixture(),
        report = reports.makeReport(manifest, events);
    for (const mutate of [
        (r: any) => r.counts.pass++,
        (r: any) => (r.complete = false),
        (r: any) => r.results.pop(),
        (r: any) => r.attempts.push(r.attempts[0]),
        (r: any) => (r.execution = randomUUID()),
        (r: any) => (r.provenance.compiler.revision = "other"),
        (r: any) => (r.provenance.test262.revision = "other"),
        (r: any) => (r.provenance.tools.adapter = "other"),
        (r: any) => (r.provenance.filters.group = "other"),
    ]) {
        const changed = copy(report);
        mutate(changed);
        assert.throws(() => reports.validateReport(manifest, changed));
    }
    for (const key of ["compiler", "test262", "tools", "filters"]) {
        const changed = copy(manifest);
        changed.provenance[key] = { incompatible: true };
        reidentify(changed);
        assert.throws(() => reports.validateReport(changed, report));
    }
    const changed = copy(manifest);
    changed.provenance.selectionHash = "wrong";
    assert.throws(() => reports.validateManifest(changed), /selection/);
});

test("shard inventory rejects missing/duplicate/unregistered shards and duplicate or omitted cases", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    store(directory, manifest, events);
    const setPath = join(directory, "audit-set.json"),
        set = JSON.parse(readFileSync(setPath, "utf8"));
    for (const changed of [
        { ...set, shards: [...set.shards, set.shards[0]] },
        { ...set, shards: [{ id: "missing", report: "t262-missing.json" }] },
        { ...set, cases: set.cases.slice(1) },
        { ...set, cases: [...set.cases, set.cases[0]] },
    ]) {
        reports.atomicJSON(setPath, changed);
        assert.throws(() => reports.loadAudit(directory));
    }
    reports.atomicJSON(setPath, set);
    writeFileSync(join(directory, "t262-unregistered.json"), "{}");
    assert.throws(() => reports.loadAudit(directory), /Unregistered/);
});

test("different shards must partition cases and share all execution provenance", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    const left = copy(manifest),
        right = copy(manifest);
    left.cases = left.cases.slice(0, 3);
    right.cases = right.cases.slice(3);
    const writeShard = (name: string, m: any) => {
        reidentify(m);
        const selected = new Set(m.cases.map((c: any) => c.id));
        const own = rebind(
            m,
            events.filter((e) => selected.has(e.id)),
        );
        const path = join(directory, name);
        mkdirSync(path + ".inputs", { recursive: true });
        reports.atomicJSON(path + ".inputs/manifest.json", m);
        writeAttemptFiles(path + ".inputs", m, own);
        reports.atomicJSON(path, reports.makeReport(m, own));
        writeFileSync(
            path + ".progress",
            [
                JSON.stringify(m.header),
                ...own.map((e) => JSON.stringify(e)),
                "",
            ].join("\n"),
        );
    };
    const a = "t262-left.json",
        b = "t262-right.json";
    const set = {
        schema: 1,
        shards: [
            { id: "left", report: a },
            { id: "right", report: b },
        ],
        cases: manifest.cases.map((c: any) => c.id),
    };
    reports.atomicJSON(join(directory, "audit-set.json"), set);
    writeShard(a, left);
    writeShard(b, right);
    const audit = reports.loadAudit(directory);
    assert.equal(audit.complete, true);
    const summary = reports.summarize(audit);
    assert.equal(JSON.stringify(summary).split('"blobs":').length - 1, 1);
    for (const [index, shard] of audit.shards.entries()) {
        const ref = summary.provenance[index];
        assert.equal(
            ref.commonHash,
            helpers.identity(summary.commonProvenance),
        );
        assert.deepEqual(
            { ...summary.commonProvenance, selectionHash: ref.selectionHash },
            shard.manifest.provenance,
        );
        assert.deepEqual(
            JSON.parse(readFileSync(join(directory, ref.manifest), "utf8")),
            shard.manifest,
        );
        assert.equal(
            summary.provenance[index].selectionHash,
            shard.manifest.provenance.selectionHash,
        );
        assert.equal(
            summary.provenance[index].identity,
            shard.manifest.header.identity,
        );
    }
    const otherExecution = copy(right);
    otherExecution.header.execution = randomUUID();
    writeShard(b, otherExecution);
    assert.throws(() => reports.loadAudit(directory), /Mismatched compiler/);
    writeShard(b, right);
    for (const field of ["compiler", "test262", "tools", "filters"]) {
        const changed = copy(right);
        changed.provenance[field].incompatible = helpers.sha256("different");
        writeShard(b, changed);
        assert.throws(
            () => reports.loadAudit(directory),
            /Mismatched compiler/,
        );
    }
    const duplicate = copy(right);
    duplicate.cases.push(left.cases[0]);
    writeShard(b, duplicate);
    assert.throws(
        () => reports.loadAudit(directory),
        /Duplicate case across shards/,
    );
});

test("a journal start cannot borrow a result after a valid snapshot", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    const path = join(directory, "t262-supported-contract.json.progress");
    store(directory, manifest, events.slice(0, -2));
    const prefix = readFileSync(path, "utf8");
    const start = events.at(-2);
    writeAttemptFiles(
        join(directory, "t262-supported-contract.json.inputs"),
        manifest,
        events.slice(-2),
    );
    for (const result of [events[1].result, events.at(-1).result, null]) {
        const record = JSON.stringify({ ...start, result });
        writeFileSync(path, prefix + record + "\n");
        assert.throws(() => reports.loadAudit(directory), /Attempt start/);
    }
    const started = prefix + JSON.stringify(start) + "\n";
    writeFileSync(path, started);
    assert.equal(reports.loadAudit(directory).complete, false);
    writeFileSync(path, started + JSON.stringify(events.at(-1)) + "\n");
    assert.equal(reports.loadAudit(directory).complete, true);
});

test("wrapper resumes a registered first journal without a snapshot and rejects contradictions before launch", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    const report = join(directory, "t262-supported-contract.json");
    const set = join(directory, "audit-set.json");
    const wrapper = resolve("scripts/test262-audit.mjs");
    const launch = join(directory, "launched");
    const run = () =>
        spawnSync(process.execPath, [wrapper, directory, "language"], {
            cwd: directory,
            encoding: "utf8",
            windowsHide: true,
            timeout: 5000,
            env: { ...process.env, JOBS: "1", TAG: "" },
        });
    // Stand in for the child only. Do not consult Git or a Test262 checkout.
    mkdirSync(join(directory, "scripts"));
    writeFileSync(
        join(directory, "scripts/test262-smoke.mjs"),
        `
      import {writeFileSync, copyFileSync, existsSync} from "node:fs";
      writeFileSync("launched", "");
      if (!existsSync("snapshot")) process.exit(1);
      copyFileSync("snapshot", process.env.TEST262_REPORT);
    `,
    );
    writeFileSync(
        join(directory, "scripts/test262-summary.mjs"),
        "import " +
            JSON.stringify(
                pathToFileURL(resolve("scripts/test262-summary.mjs")).href,
            ),
    );
    store(directory, manifest, events.slice(0, 3));
    const inventory = readFileSync(set);
    const snapshot = readFileSync(report);
    rmSync(report);
    rmSync(set);
    assert.match(run().stderr, /before its first snapshot/);
    assert.equal(existsSync(set), false);
    rmSync(launch);
    // Older wrappers could have registered the shard here.
    writeFileSync(set, inventory);
    writeFileSync(join(directory, "snapshot"), snapshot);
    assert.throws(() => reports.loadAudit(directory), /ENOENT/);
    const progress = report + ".progress";
    const journal = readFileSync(progress, "utf8");
    writeFileSync(progress, journal.trimEnd());
    const torn = run();
    assert.match(torn.stderr, /Truncated/);
    assert.equal(existsSync(launch), false);
    writeFileSync(progress, journal);
    const resumed = run();
    assert.equal(existsSync(launch), true, resumed.stderr);
    assert.equal(resumed.status, 1); // the stub preserves the unfinished start
    assert.equal(
        reports.loadAudit(directory).shards[0].state.attempts.length,
        2,
    );
    assert.equal(readFileSync(progress, "utf8"), journal);
    rmSync(launch);
    const changed = JSON.parse(snapshot.toString());
    changed.counts.pass++;
    reports.atomicJSON(report, changed);
    assert.match(run().stderr, /reconciliation/);
    assert.equal(existsSync(launch), false);
});

test("journal evidence overrides a stale complete snapshot and mismatches are rejected", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    store(directory, manifest, events);
    const start = reports.attemptStart(
        manifest.header,
        manifest.cases[0].id,
        2,
    );
    const text = [
        JSON.stringify(manifest.header),
        ...[...events, start].map((e) => JSON.stringify(e)),
        "",
    ].join("\n");
    writeFileSync(
        join(directory, "t262-supported-contract.json.progress"),
        text,
    );
    const summary = reports.summarize(reports.loadAudit(directory));
    assert.equal(summary.complete, false);
    assert.equal(summary.counts.pass, 1);
    const report = reports.makeReport(manifest, events);
    const changed = copy(events);
    changed[1].result.runtime.stderr = "changed";
    const bad = [
        JSON.stringify(manifest.header),
        ...changed.map((e: any) => JSON.stringify(e)),
        "",
    ].join("\n");
    assert.throws(
        () => reports.validateRetainedReport(manifest, report, bad),
        /disagrees/,
    );
    assert.throws(
        () =>
            reports.readJournal(
                manifest,
                text.replace(manifest.header.identity, "other"),
            ),
        /provenance/,
    );
});

test("execution resumption checks retained snapshots before changing any evidence", (t) => {
    const directory = temporary(t),
        evidence = join(directory, "inputs"),
        report = join(directory, "report.json"),
        progress = report + ".progress";
    const bytes = Buffer.from("/*---\n---*/\nvar x = 1;\n");
    const source = {
        revision: "pin",
        blobs: {
            "test/language/a.js": "blob",
            "harness/assert.js": "assert",
            "harness/sta.js": "sta",
        },
        materialize(snapshot: string) {
            mkdirSync(join(snapshot, "test/language"), { recursive: true });
            writeFileSync(join(snapshot, "test/language/a.js"), bytes);
            mkdirSync(join(snapshot, "harness"));
            writeFileSync(join(snapshot, "harness/assert.js"), "assert");
            writeFileSync(join(snapshot, "harness/sta.js"), "sta");
            return {
                "test/language/a.js": helpers.sha256(bytes),
                "harness/assert.js": helpers.sha256("assert"),
                "harness/sta.js": helpers.sha256("sta"),
            };
        },
    };
    const base = {
        ...fixture().manifest.provenance,
        config: {
            roots: ["language"],
            unsupportedFeatures: [],
            unsupportedPaths: [],
            hostFeatures: {},
        },
        test262: { revision: source.revision, blobs: source.blobs },
    };
    delete base.selectionHash;
    const first = helpers.prepareEvidence(
        evidence,
        progress,
        source,
        base,
        {},
        report,
    );
    const freshDirectory = join(directory, "fresh");
    const fresh = helpers.prepareEvidence(
        freshDirectory,
        join(freshDirectory, "progress"),
        source,
        base,
        {},
    );
    assert.equal(fresh.header.identity, first.header.identity);
    assert.notEqual(fresh.header.execution, first.header.execution);
    assert.notEqual(
        reports.attemptStart(fresh.header, fresh.cases[0].id, 1).attempt,
        reports.attemptStart(first.header, first.cases[0].id, 1).attempt,
    );
    const manifest = JSON.parse(
        readFileSync(join(evidence, "manifest.json"), "utf8"),
    );
    const start = reports.attemptStart(first.header, first.cases[0].id, 1);
    const done = reports.attemptFinish(
        start,
        observedResult(manifest, first.cases[0]),
    );
    const events = [start, done];
    writeAttemptFiles(evidence, manifest, events);
    const snapshot = reports.makeReport(manifest, events);
    reports.atomicJSON(report, snapshot);
    const interrupted = reports.attemptStart(first.header, start.id, 2);
    writeFileSync(
        progress,
        [
            JSON.stringify(first.header),
            ...[...events, interrupted].map((e) => JSON.stringify(e)),
            "",
        ].join("\n"),
    );
    const resumed = helpers.prepareEvidence(
        evidence,
        progress,
        source,
        base,
        {},
        report,
    );
    assert.equal(resumed.results.size, 0);
    assert.equal(resumed.attempts.length, 2);
    assert.deepEqual(resumed.header, first.header);
    const changedInventory = copy(manifest);
    changedInventory.cases.pop();
    reports.atomicJSON(join(evidence, "manifest.json"), changedInventory);
    assert.throws(
        () =>
            helpers.prepareEvidence(
                evidence,
                progress,
                source,
                base,
                {},
                report,
            ),
        /inventory/,
    );
    reports.atomicJSON(join(evidence, "manifest.json"), manifest);
    snapshot.counts.pass++;
    reports.atomicJSON(report, snapshot);
    const retained = [
        report,
        progress,
        join(evidence, "manifest.json"),
        join(evidence, "files.json"),
    ].map((path) => readFileSync(path));
    assert.throws(
        () =>
            helpers.prepareEvidence(
                evidence,
                progress,
                source,
                base,
                {},
                report,
            ),
        /reconciliation/,
    );
    [
        report,
        progress,
        join(evidence, "manifest.json"),
        join(evidence, "files.json"),
    ].forEach((path, i) => assert.deepEqual(readFileSync(path), retained[i]));
});

test("classifications require exact attempt provenance and evidence; source names never grant exceptions", (t) => {
    const { manifest, events } = fixture(),
        audit = store(temporary(t), manifest, events);
    assert.equal(
        reports.summarize(audit).classificationCounts["unexpected-failure"],
        3,
    );
    const row = audit.shards[0].state.results.find(
        (r: any) => r.outcome === "fail",
    );
    const entry = {
        id: row.id,
        attempt: row.attempt,
        identity: manifest.header.identity,
        execution: manifest.header.execution,
        disposition: "contract-exception",
        reason: "Focused witness establishes computed runtime source",
        evidence: ["witnesses/dynamic-source.json"],
    };
    assert.equal(
        reports.summarize(audit, { schema: 1, entries: [entry] })
            .classificationCounts["contract-exception"],
        1,
    );
    for (const bad of [
        { ...entry, evidence: [] },
        { ...entry, identity: "wrong" },
        { ...entry, execution: randomUUID() },
        { ...entry, execution: undefined },
        { ...entry, attempt: "unknown" },
        { ...entry, disposition: "intl-data-gap" },
    ])
        assert.throws(() =>
            reports.summarize(audit, { schema: 1, entries: [bad] }),
        );
    assert.throws(() =>
        reports.summarize(audit, { schema: 1, entries: [entry, entry] }),
    );
    const intl = audit.shards[0].state.results.find(
        (r: any) => r.category === "intl402",
    );
    const summary = reports.summarize(audit, {
        schema: 1,
        entries: [
            {
                ...entry,
                id: intl.id,
                attempt: intl.attempt,
                disposition: "intl-data-gap",
                reason: "Missing locale verified against supported locale inventory",
            },
        ],
    });
    assert.equal(summary.classificationCounts["intl-data-gap"], 1);
});

test("identical fresh execution inputs reject earlier Intl classifications for different failure evidence", (t) => {
    const first = fixture(),
        later = fixture();
    assert.equal(
        first.manifest.header.identity,
        later.manifest.header.identity,
    );
    assert.notEqual(
        first.manifest.header.execution,
        later.manifest.header.execution,
    );
    for (const { manifest, events } of [first, later])
        events[9].result = observedResult(manifest, manifest.cases[4], "fail");
    // Keep the same case and outcome; only the observed failure has changed.
    later.events[9].result.runtime.stderr = "different algorithm failure";
    const before = store(temporary(t), first.manifest, first.events);
    const after = store(temporary(t), later.manifest, later.events);
    const entry = reports
        .summarize(before)
        .classifications.find((row: any) => row.id.startsWith("intl402/"));
    entry.disposition = "intl-data-gap";
    entry.reason = "Reviewed missing locale inventory";
    entry.evidence = ["appendix/first-execution.json"];
    const annotations = { schema: 1, entries: [entry] };
    assert.equal(
        reports.summarize(before, annotations).classificationCounts[
            "intl-data-gap"
        ],
        1,
    );
    assert.throws(
        () => reports.summarize(after, annotations),
        /Stale\/unknown/,
    );
    const current = reports
        .summarize(after)
        .classifications.find((row: any) => row.id === entry.id);
    assert.notEqual(current.attempt, entry.attempt);
    // Even substituting the current attempt must not bypass execution validation.
    assert.throws(
        () =>
            reports.summarize(after, {
                schema: 1,
                entries: [{ ...entry, attempt: current.attempt }],
            }),
        /Stale\/unknown/,
    );
    assert.equal(reports.compareAudits(after, before).equivalent.length, 6);
    const legacy = copy(first.manifest);
    delete legacy.header.execution;
    assert.throws(() => reports.validateManifest(legacy), /execution identity/);
});

test("comparison serializes shared inputs once per shard, independently on each side", (t) => {
    const { manifest, events } = fixture();
    const audit = store(temporary(t), manifest, events);
    let reads = 0;
    const files = audit.shards[0].manifest.provenance.test262.files;
    Object.defineProperty(files, "toJSON", {
        value() {
            reads++;
            return { ...files };
        },
    });
    assert.equal(
        reports.compareAudits(audit, audit).equivalent.length,
        manifest.cases.length,
    );
    assert.equal(reads, 2);
});

test("historical comparisons require equivalent variant/source/harness/selection identities", (t) => {
    const a = fixture(),
        b = fixture();
    b.manifest.provenance.compiler.revision = "compiler-b";
    reidentify(b.manifest);
    b.events[1].result.outcome = "fail";
    b.events[3].result.outcome = "pass";
    b.events = rebind(b.manifest, b.events);
    const baseline = store(temporary(t), a.manifest, a.events),
        current = store(temporary(t), b.manifest, b.events);
    const comparison = reports.compareAudits(current, baseline);
    assert.equal(comparison.equivalent.length, 6);
    assert.deepEqual(comparison.regressions, [a.manifest.cases[0].id]);
    assert.deepEqual(comparison.fixes, [a.manifest.cases[1].id]);
    for (const mutate of [
        (m: any) => (m.provenance.tools.adapter = "changed"),
        (m: any) => (m.provenance.filters.group = "language"),
        (m: any) => m.provenance.settings.timeout++,
        (m: any) => (m.provenance.test262.revision = "changed"),
    ]) {
        const changed = copy(current);
        mutate(changed.shards[0].manifest);
        const c = reports.compareAudits(changed, baseline);
        assert.equal(c.equivalent.length, 0);
        assert.equal(c.nonComparable.length, 6);
        assert.deepEqual(c.regressions, []);
    }
    const changed = copy(current);
    changed.shards[0].manifest.cases[0].sourceHash = "other";
    assert.equal(
        reports.compareAudits(changed, baseline).nonComparable.length,
        1,
    );
});

test("recovered v0.8.0 originals reconcile and remain byte-for-byte unchanged and non-comparable", (t) => {
    const directory = resolve("docs/evidence/test262/739/raw/v0.8.0");
    const files = readdirSync(directory, { recursive: true })
        .filter((p) => String(p).endsWith("-report.json"))
        .map((p) => join(directory, String(p)));
    const before = files.map((p) => helpers.sha256(readFileSync(p)));
    const { manifest, events } = fixture(),
        audit = store(temporary(t), manifest, events);
    const comparison = reports.compareLegacy(audit, directory);
    assert.equal(comparison.reports.length, 9);
    assert.equal(
        comparison.reports.reduce(
            (n: number, r: any) => n + r.nonComparable,
            0,
        ),
        3187,
    );
    assert.deepEqual(comparison.regressions, []);
    assert.deepEqual(
        files.map((p) => helpers.sha256(readFileSync(p))),
        before,
    );
});

test("summary CLI returns failure for incomplete execution and writes atomic machine-readable accounting", (t) => {
    const directory = temporary(t),
        { manifest, events } = fixture();
    store(directory, manifest, events.slice(0, -2));
    const run = spawnSync(
        process.execPath,
        ["scripts/test262-summary.mjs", directory],
        { encoding: "utf8" },
    );
    assert.equal(run.status, 1, run.stderr);
    const output = join(directory, "summary.json"),
        bytes = readFileSync(output, "utf8"),
        summary = JSON.parse(bytes);
    assert.equal(summary.complete, false);
    assert.equal(summary.missing, 1);
    const path = join(directory, "t262-supported-contract.json"),
        report = JSON.parse(readFileSync(path, "utf8"));
    report.counts.pass++;
    reports.atomicJSON(path, report);
    const rejected = spawnSync(
        process.execPath,
        ["scripts/test262-summary.mjs", directory],
        { encoding: "utf8" },
    );
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /reconciliation/);
    assert.equal(readFileSync(output, "utf8"), bytes);
    assert.equal(
        readdirSync(directory).some((name) => name.endsWith(".tmp")),
        false,
    );
});

test("audit subprocess output capture preserves complete raw stdout/stderr beyond the old buffer limit", (t) => {
    const directory = temporary(t);
    const run = helpers.boundedProcess(
        process.execPath,
        [
            "-e",
            "process.stdout.write('x'.repeat(4*1024*1024+123));process.stderr.write('diagnostic');",
        ],
        { timeout: 10000, outputDirectory: directory },
    );
    assert.equal(run.status, 0);
    assert.equal(run.stdout.length, 4 * 1024 * 1024 + 123);
    assert.equal(readFileSync(run.outputFiles[0]).length, run.stdout.length);
    assert.equal(readFileSync(run.outputFiles[1], "utf8"), "diagnostic");
});
