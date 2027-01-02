# Test262 baseline

## Supported-contract execution adapter

Issue #739 step 1 adds an explicit `TEST262_MODE=supported-contract` mode to
`scripts/test262-smoke.mjs`. Default smoke/filtered CI behavior is unchanged.
The shell and PowerShell audit wrappers use this mode for scoped validation.
Supply a group, `TEST262_PATH_FILTER` or `TEST262_FILE_LIST` that leaves at least
one otherwise runnable case outside the scope. Exclusions alone do not qualify.
This adapter has focused execution tests, not current conformance measurements.
The gated hosted handoff below is implemented; candidate execution remains deferred.

The configuration in `scripts/test262-audit-config.mjs` starts with the
[ES2020 contract](es2020-contract.md), adds the implemented features documented
in the language support page and changelog, and records unsupported feature,
path and host exclusions. It does not expand the historical `post-es2020`
macro, which audit mode rejects. Language, built-ins, Atomics and Annex B are
selected recursively, including tests directly below the category roots.
`intl402` is a separate category; its limited locale data is recorded in the
configuration, not silently filtered out or diagnosed as an algorithm defect.

The adapter parses YAML frontmatter and enumerates default non-strict/strict,
`onlyStrict`, `noStrict`, module and raw variants. A case is identified by its
relative path and variant (`path#variant`). Filters retain each excluded variant
with all applicable reasons. Raw sources remain byte-for-byte unchanged;
strict scripts receive the prescribed directive before harness and source.
An existing source directive prologue also retains its strict semantics when
the harness is injected.
Modules use the compiler's separate script prelude so their source mode and
module graph remain intact. Original source and fixture bytes come from pinned
Git blobs, including on Windows with automatic line-ending conversion.

Audit mode requires a clean Git Test262 checkout at the configured revision and
a committed, clean compiler/tool checkout. A revision marker alone is insufficient.
`npm run build` writes `dist/test262-build.json` with the compiler commit, Node
version and hashes of build inputs and emitted compiler/runtime files. Audit
startup rejects missing or changed builds. Normal builds from source archives
can still run, but cannot supply verifiable audit evidence.
The verified emitted compiler, adapter, YAML dependency and Node executable are
copied into the evidence directory and used for every case, so a later local
rebuild cannot change an in-progress audit's compiler bytes.

For a scoped execution on an identified candidate, build first and set
`TEST262_MODE=supported-contract`, `TEST262_ROOT`, `TEST262_REPORT` and optionally
`TEST262_PROGRESS_LOG`, then invoke `node scripts/test262-smoke.mjs <group>`.
The ordinary path/file-list/exclusion filters are recorded. Audit mode runs
sequentially, enables asynchronous cases, fixes `TZ=UTC` and the host locale to
`C`, and records GC stress, full-runtime and unhandled-rejection settings.
`auditEnvironment` supplies the same isolated environment to compiler and native
children. It removes inherited `NONA_*` switches case-insensitively, retaining
only `NONA_NO_ARRAY_PIPELINES`, `NONA_NO_BUILTIN_PRUNING`, `NONA_NO_INLINE`,
`NONA_DEBUG_FAIL_PHASE`, `NONA_SHAPE_STATS` and `NONA_FN_NAMES`. These explicitly
supported diagnostic/optimization overrides are canonicalized and recorded;
conflicting case aliases fail admission. Cache is always disabled (`NONA_CACHE=0`).
In particular, inherited `NONA_GC_STRESS=off` is removed so it cannot defeat
`TEST262_GC_STRESS=1`. Node preloads and coverage injection are absent in children;
an explicit undefined coverage property prevents Node's automatic reinjection
from the parent. Direct audit startup rejects a parent `NODE_OPTIONS` preload.
`settings.environment` describes effective controlled child settings, using
`null` for absent values, without publishing unrelated host variables or secrets.
Ordinary OS environment entries (such as Windows `Path` and `SystemRoot`) survive.

The hosted shard launcher additionally discards all inherited `TEST262_*` and
`NONA_*` overrides, regardless of key case, before supplying its frozen selection.
The witness appendix uses the same isolation for Node parsing, Node execution,
Nona compilation and native execution, and records it as `environment`. It stays
outside Test262 totals. Tests exercise these production launch paths with tiny
synthetic inputs, including actual Windows/native children; they do not supply
candidate measurements. Interrupted `work-test262-*` fixture directories are
ignored by Git and must never be treated as retained audit evidence.

`TEST262_COMPILE_TIMEOUT_MS` and `TEST262_RUNTIME_TIMEOUT_MS` independently bound
compiler and native processes (defaults 60000 and 30000 ms, maximum 600000).
Each audit process writes untruncated stdout/stderr to separate files in its
attempt directory. The report also retains decoded output, status, signal,
spawn errors and timeout status; original bytes remain in those files.
Full audits remain hosted-only work under the owner's release-candidate gate.

The report's `.inputs` directory preserves original test, fixture and harness
bytes, their Git object IDs and SHA-256 hashes, effective configuration and
filters, compiler/tool identities and the complete variant inventory. Progress
records retain compiler diagnostics/process output and native stdout/stderr.
Results distinguish pass, fail, skip, timeout and crash. A per-case marker is
written before compilation and execution, so a hung compiler cannot erase the
identity of the active case. Resumption requires identical provenance and case
selection and rejects unknown cases and duplicate attempt events.

### Accountable reports and attempt policy

The runner establishes schema-2 `.inputs/manifest.json`: complete case variants,
source hashes, harness/tool hashes, compiler build provenance and all selection
settings. Resumption verifies frozen inputs and reconciles an existing report
against the append-only `.progress` journal before accepting it. A final report
is an atomic JSON snapshot; its presence alone never means execution completed.

If a local run stops before its first snapshot, keep the manifest, journal and
attempt files. Correct any invalid rerun IDs and repeat the same scoped wrapper
command with identical provenance. Preflight can resume a registered shard
from that evidence after validation. A conflicting snapshot still blocks
resumption. Standalone summaries and hosted coverage require the snapshot.
Schema-1 execution evidence and legacy path-only reports must be retained as
originals rather than silently upgraded or merged into schema 2.

Every attempt has a start record, monotonically increasing per-case sequence,
and an identity derived from the execution identity, provenance identity, exact
`path#variant` and sequence. The manifest/report header's `identity` remains a
deterministic provenance fingerprint. Its separate `execution` is a fresh UUID
for a new local audit, retained unchanged on resumption. Hosted shards on both
platforms share `github:<run-id>:<run-attempt>`; rerunning a workflow creates a
new execution even with the same frozen selection. Aggregation rejects mixed
executions. Neither execution IDs nor attempt IDs affect comparison fingerprints.
Schema-2 evidence without an execution ID is also legacy evidence: retain it
separately rather than inventing an identity or reusing its classifications.
Only a validated finish supplies a result with case metadata and diagnostics.
A start carrying a result is invalid even after a valid snapshot. Requests,
compiler results and raw output live under `.inputs/attempts/<attempt-id>/`.
The runner and reconciler share the [outcome rules](../scripts/test262-audit-outcomes.mjs).
For each completed attempt they derive the phase and outcome from compiler
and, when required, native process observations. The recorded completion,
async counts and reasons must agree. Only an inventory exclusion can skip
execution entirely. Resume and summary checks also match the request to the
case, frozen file map, target, options and attempt paths. They check the
adapter result and each launched process's stdout and stderr, including
empty files. A compiler timeout or abnormal exit can leave no result file.
A terminal compiler verdict requires no native process.

For instrumented scripts and modules the adapter records the SHA-256 of the
exact `request.json` bytes as `requestHash`. Its `inputHash` binds that digest
to the case token, attempt ID, consumed files, prepared source and prelude
hashes, and both strictness flags. The adapter records the script's own
directive as `ownStrict`, so a sloppy variant can still have
`effectiveStrict: true`. The runner checks this evidence before native
execution. Reconciliation derives the expected token and attempt from the
inventory and journal, and recovery also checks the original request bytes.
Keep older instrumented results without this evidence separate. These checks
detect substitutions within retained evidence. Coverage archives omit the
source tree, so recovery cannot independently regenerate the program.

An interrupted start stays in the journal; ordinary resumption starts another
attempt for each missing or infrastructure-failed case. To repeat completed
cases, set `TEST262_RERUN_IDS` to a UTF-8 file with one exact `path#variant` per
line. Duplicate or unknown IDs fail. Keep the original selection unchanged.
`TAG`, `rN` directory precedence and path-only replacement are no longer accepted.

**Final-result policy:** the latest started attempt determines a case's result.
An unfinished attempt or infrastructure failure cannot fall back to an older
pass. All earlier attempts remain available. Only that final attempt contributes
one of pass, fail, skip, timeout or crash. Infrastructure failures (for example,
failure to spawn or a malformed adapter result) have `outcome: null`, outside
those five totals. The compiler adapter reserves exit status 66 for failed input
checks, including manifest, source, harness and fixture reads. The runner records
these as infrastructure failures. Missing cases and unresolved infrastructure
failures set `complete` to false and cause both execution and summary commands
to exit unsuccessfully.
Conformance failures, timeouts and crashes also make execution exit unsuccessfully.
A torn JSONL tail is rejected; retain the original and explicitly repair a copy
before resuming. No repair or truncated-record removal is automatic.

`audit-set.json` is the explicit shard and case inventory. The local wrappers
produce one shard; the hosted workflow partitions a frozen inventory into 32.
For hosted reports the standalone summary reverses the round-robin partition
using all 32 numbered shards and checks the reconstructed plan against its
frozen SHA-256. Only this verified inventory qualifies for `coverage.fullSelection`.
The summary also checks the exact union of registered case IDs, rejecting
duplicates, extra reports, missing shards, inconsistent counts and incompatible
compiler/source/harness/host/selection metadata.

For multiple shards the standalone summary records shared inputs once in
`commonProvenance`. Each `provenance` entry carries the common hash, shard
selection hash, identity, execution and a manifest path relative to the audit
directory. Single-shard summaries keep the original inline provenance.
Recovery needs no live Test262 checkout. `summary.json` includes disjoint outcome totals,
separate `intl402`, all exclusion settings, current and superseded infrastructure
attempts, and a non-additive supported-later-feature tag view. `complete` describes
execution accounting; `coverage.fullSelection` separately identifies scoped runs.
Neither field claims full ECMAScript conformance. Untagged newer semantics stay
selected but are not inferred into the later-feature view.

Failure dispositions are independent of outcomes. Metadata-backed unsupported
features, explicit selection filters and observed host/harness limitations are
reported separately. Other failures default to **unreviewed unexpected failures**.
The summary never searches sources for `eval` or post-ES2020 syntax to excuse
failures. Reviewed contract exceptions, unsupported features, harness limitations,
unexpected failures and Intl data gaps require an evidence-backed classification:

```json
{
    "schema": 1,
    "entries": [
        {
            "id": "language/example.js#strict",
            "attempt": "EXACT_ATTEMPT_ID",
            "identity": "EXACT_RUN_IDENTITY",
            "execution": "EXACT_EXECUTION_ID",
            "disposition": "contract-exception",
            "reason": "Describe the observed exception and applicable contract rule",
            "evidence": [
                "appendix/focused-witness.json",
                "docs/es2020-contract.md"
            ]
        }
    ]
}
```

Pass this file with `--classifications classifications.json`. Evidence references
are reviewer-supplied, not automatically verified proofs. Retain phase, completion,
ordered effects and identity assertions in the referenced witness appendix,
outside Test262 totals. Intl data gaps need evidence of missing locale/time-zone/
calendar data; they are never inferred from a failing Intl path. Stale, unknown,
duplicate and evidence-free annotations fail validation.
Classifications must match the exact execution as well as provenance, case and
attempt; a fresh execution cannot inherit earlier reviewed dispositions.

`--compare` compares current reports only when case variants, source bytes,
Test262 revision, harness, settings, host and selection metadata are equivalent;
compiler provenance may differ. It reports selection-only cases and incompatible
identities explicitly as non-comparable. A prior pass changing to fail, timeout
or crash is a regression candidate requiring investigation, not an automatic
defect diagnosis. For recovered legacy originals, it reconciles original counts
and reports missing identity evidence instead of inventing regression counts.
Original reports and ZIPs under `docs/evidence/test262/739/raw/` remain unchanged.

Parse negatives require lexical or syntax diagnostics for the entry file,
the expected `SyntaxError` type and evidence that the compiler consumed only
that entry with an empty prelude and the requested strictness. Selection
records the SHA-256 of the prepared script as `parseSourceHash` for each
strict or sloppy parse negative. Modules and raw scripts use the original
source hash. A diagnostic from the adapter's initial directive scan has
`stage: "preparation"` and cannot establish a negative pass. Retain older
evidence lacking the required input proof separately.

Runtime negatives use the public uncaught-exception
capture callback and require the expected constructor name after successful
harness setup, followed by exit code 1; matching diagnostic text is insufficient.
The adapter installs the main agent before helpers can extend it, even when
there are no extracted workers. In that case helpers can use the clock, and
calls requiring unavailable native bindings (`start`, `broadcast`, `getReport`
or `sleep`) produce an adapter skip. The audit extracts direct calls to the
installed host's `$262.agent.start`, including qualified host references and
literal bracket access. It expands short counted loops whose bodies consist
of direct starts and static variable initializers. Multiple starts of the
same source reserve separate slots, each with its own native worker state.
The pinned runnable worker tests use these forms. Calls on ordinary objects
leave their arguments as application data. If an indirect or deferred call
reaches the native host with an unmatched source, the host emits a capability
marker and the report records an adapter limitation.

The adapter estimates realm demand from literal `createRealm(` occurrences in
the test and harness, with a maximum of four. The host shares that budget
across the main and returned realm objects. An unavailable or exhausted
`createRealm` emits an adapter marker before throwing, so a loop or a missed
call site can cause a skip but cannot satisfy a runtime negative. Exceptions
from successful realm use still go through the normal runtime observer.
After the harness and includes finish,
the adapter emits a case-specific readiness marker.
Instrumented positives require exactly one such marker and exit status zero.
Async positives also require exactly one successful `$DONE` after readiness
and no async failure. Raw scripts keep their original bytes, with no prelude
or readiness requirement. Tests execute in fresh native processes without
wrapping script/module bodies in a function or `try` block.

Adapter limitations are reported explicitly: raw modes requiring injected
async/includes or a runtime-negative observer, unavailable host capabilities,
unextractable AOT agent sources, and diagnostics that do not expose a trustworthy
ECMAScript phase/type (notably module resolution). Such cases are not passes.
Runtime-source eval remains the documented contract exception and must not be
inferred solely from serialized error text. Reporting/classification work must
keep these limitations distinct from unsupported features and compiler defects.

## Hosted workflow and gated handoff

[test262-audit.yml](../.github/workflows/test262-audit.yml) uses literal
`ubuntu-24.04` and `windows-2025` GitHub-hosted x64 runners, verifies
`runner.environment` and architecture before installing dependencies, and pins
Node to 26.9.0. There is no self-hosted or local full-suite fallback.
It has three deliberately distinct modes:

| Mode                                | Work performed                                                                                                                                           | Meaning of success                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| PR or dispatch `validate` (default) | Focused fixtures, cancellation/missing/incompatible-evidence controls and 17 bounded Node/native witnesses on both platforms; hosted site build on Linux | Infrastructure validation only; no Test262 audit totals                                              |
| Dispatch `freeze-selection`         | Enumerate original pinned Test262 Git blobs without compiling or executing cases                                                                         | Reviewable complete selection and SHA-256; no conformance result                                     |
| Dispatch `execute-candidate`        | Verify the reviewed selection checksum, build the exact compiler separately from tooling, run both platform inventories, reconcile coverage              | Complete accounting only when every variant has a final outcome; defects still require investigation |

The last two modes require the owner in `nona-friends/nona` as both the original
dispatcher and the actor triggering each attempt, including reruns of single jobs.
They require an exact 40-character compiler SHA and the configured Test262 SHA,
not a branch, package version or revision marker. Select a tooling ref that
resolves to the same exact tooling commit in both dispatches. `selection.json`
contains that tooling SHA, the distinct compiler SHA, Test262 SHA, full effective
configuration/exclusions, empty optional path filters and every source/mode
variant including excluded variants. `selection.sha256` hashes its exact UTF-8
bytes. Each shard runner verifies the hosted environment and matches the plan
to the `execute-candidate` dispatch inputs and workflow commit. A tooling,
contract or candidate change requires another freeze/review, not an override.

The driver passes the candidate build through `TEST262_COMPILER_ROOT`; it does
not copy newer compiler sources over an older compiler. The existing build stamp
must verify against that candidate's inputs and outputs. Incompatible older
compiler APIs/stamps fail visibly; they require a reviewed compatibility adapter
before a historical rerun can count as equivalent evidence.

In bounded validation, `host.json` records the workflow event commit as
`eventSha`. The `tooling` field stays null until the job verifies the checkout
HEAD against the requested PR head or dispatch SHA. This keeps a synthetic
PR merge commit separate from the revision used to build the witnesses.

Both platforms use the same plan. Shard `i` gets sorted inventory positions
`position % 32 == i`; selection exclusions stay unchanged. Each shard runs one
case at a time, with one active shard per platform, independent 60-second compile
and 30-second runtime deadlines, and a 330-minute job deadline. A deadline is an
incomplete audit, not permission to reduce the selection. Shard failures do not
cancel other shards. Conformance failures can make execution jobs red even when
all cases were attempted; reconciliation independently checks coverage.

The always-run reconciliation job requires all 32 shards on **each** platform,
the exact case union, original manifests/journals and compatible provenance.
It compares compiler inputs, the entire Test262 source and harness hash and
Git blob maps, tooling and shared settings across Linux and Windows. The
compiler request and report must target `linux-x64` or `win32-x64` for the
respective platform. Each platform must supply a Node executable SHA-256 and
nonempty SHA-256 maps for compiler inputs, build outputs and tooling, including
the files in any recorded YAML package tree. Build outputs and Node binaries
may differ between platforms and must agree within each platform.
It publishes `coverage.json`, per-platform `summary.json`, `core.json` excluding
Intl, and separate `intl402.json`. For incomplete platforms both category
files carry `complete: false` and `counts: null`. The summary retains partial
accounting and errors. Reconciliation processes one shard at a time;
the hosted summary references each original manifest instead of duplicating its
large pinned-source maps. It also verifies each coverage file's checksum and
requires the API inventory to contain every nonempty raw artifact and its digest.
Supported later-feature counts are a
non-additive view. Missing artifacts, unknown/duplicate cases, incompatible inputs
or the latest attempt remaining unfinished all prevent a complete result. A
green infrastructure job or an earlier pass never substitutes for missing work.

### Raw artifacts, cancellation and durable retrieval

Every job initializes partial evidence before setup and attempts checksum and
artifact upload with `always()`. Raw shard artifacts retain original sources,
frozen compiler/Node/adapter files, manifests, append-only attempts, active-case
markers and untruncated stdout/stderr; build/install/driver logs are retained too.
Hidden source files are explicitly included. Names contain platform, shard, run
ID and run attempt; retries cannot silently overwrite an earlier attempt.
Separate smaller coverage artifacts let reconciliation avoid downloading every
compiler/source snapshot. They include the attempt directories alongside the
report, journal, manifest and shard `SHA256SUMS`. Hosted reconciliation and
standalone recovery of its aggregate require matching checksums for those
three documents and every required attempt file. Keep the original
`shard-<index>/` directories with the aggregate. Raw artifacts remain
authoritative.

Artifacts request 90-day retention; it is **not durable storage**. An abruptly
terminated or never-started job may upload nothing despite `always()`. Reconciliation
must remain incomplete in that case. Preserve failed/cancelled evidence and
GitHub job logs. A compatible rerun must keep compiler, tooling, Node, selection,
timeouts and host settings fixed; retain both run attempts. The workflow does not
automatically splice rerun artifacts together. Reconcile explicit recovered
shards only after checking their identities; changed inputs require a new audit.
See [artifact retention and hidden-file inputs](https://github.com/actions/upload-artifact#inputs).

Before expiration, recover original ZIP bytes and their API metadata, rather
than relying on a later `gh run download` extraction:

```powershell
# Authenticated gh; a fresh directory inside this checkout. No audit is dispatched.
node scripts/test262-audit-retrieve.mjs RUN_ID RUN_ATTEMPT work/audit-recovery-RUN_ID-ATTEMPT
```

The retrieval tool paginates the run's artifacts, separates attempts by name,
verifies each nonempty archive against its GitHub SHA-256 digest, saves original
metadata, downloads the exact attempt's job-log ZIP, and writes `retrieval.json`
and `SHA256SUMS`. It preserves partial recoveries and fails for missing, expired,
duplicate or corrupt artifacts. Retain failed verification bytes for investigation.
Unzip into a **separate** tree, verify the inner checksums, restore executable
permissions only on a working copy, then reconcile manifests/journals; downloading
does not establish coverage. Transfer the complete original bundle to owner-managed
durable evidence storage before expiry. Commit a retrieval index with durable
locations, archive IDs/digests, run/attempt URLs and compiler/tooling/selection
identities under `docs/evidence/test262/739/`; verify a fresh download from that
storage before publishing totals. This step is part of the future execution
handoff and has not been performed for a current candidate.

### Witness appendix outside Test262 totals

[`test262-witness-cases.mjs`](../scripts/test262-witness-cases.mjs) defines 17
bounded controls: script/module strictness, async arrow/call syntax, escaped
identifiers/keywords, arrow line breaks, ambiguous cover parentheses, runtime
throws, inherited getter/default versus alternate receiver, sparse/dense
`findLast`, and named/numbered RegExp index identity with/without `d`.
The latter checks `===`, mutations in **both** directions and fresh arrays on
another `exec` ([#742](https://github.com/nona-friends/nona/issues/742)).
Each pair retains source bytes/hashes, source mode, parse/compile/runtime phase,
completion kind/type, ordered effects and in-process identity assertions before
serialization. Node parsing is checked separately from execution; native
ambiguous compiler errors retain phase `compile` and no inferred completion.
Parse controls give both parsers the original source without instrumentation.
The oracle records the hash of its actual input and, for runtime cases, the
separate parse input hash. Native records hash the exact compiler source and
separate script prelude. Only a successful compiler process can supply a
diagnostic or launch a native image. A timeout, signal or nonzero exit stays
in phase `compile` even if the compiler wrote a result before termination.
Timeouts/missing observations never count as equivalent. `appendix.json` stores
both processes and a comparison, outside all Test262 inventories and totals.
Differences are evidence for review, not infrastructure test failures or
automatically confirmed new defects. The full candidate workflow repeats the
appendix on shard 0 of each platform. Current candidate observations remain
unmeasured; bounded PR observations identify their own compiler revision.

### Deferred execution checklist

1. After the other compiler changes required by the consolidated v0.40.0 scope
   land, obtain the owner's actual **v0.40.0 candidate** SHA. Do not substitute
   this advance implementation branch or a package number.
   Keep current-release validation first. This implementation authorizes neither
   dependent issue work, merging later work into main nor release publication.
2. Have the harness publish this partial branch using **Part of #739**, preserving
   its `enhancement`, `complex` and v0.40.0 milestone. Before the CI-triggering push,
   verify applicable labels (`full-ci`/`gc-stress` if runtime/codegen scope expands).
   This infrastructure-only step changes no collector or native runtime. Obtain
   bounded audit validation, hosted site build and all applicable PR checks at
   that exact head; no current hosted success is asserted by local checks.
3. Dispatch `freeze-selection` on the reviewed tooling ref with `compiler_sha`
   and `test262_sha`. Recover/review its plan, every exclusion and checksum.
   Only after explicit candidate execution authorization, dispatch
   `execute-candidate` on that same tooling commit with those pins and
   `selection_sha256`. No full execution is dispatched by this implementation.
4. Finish **both complete hosted audits**, retaining failed/cancelled attempts,
   raw evidence and separate Intl reports. Repair infrastructure gaps with
   compatible reruns; reconcile all expected variants before interpreting totals.
5. Recover the original complete v0.8.0 baseline or perform a compatible hosted
   rerun at its exact tag commit. Preserve the existing `raw/` bytes. Reconstruct
   equivalent source/mode/phase identities and state all non-comparable selections,
   tooling and host differences; the nine recovered filtered reports are insufficient.
6. Investigate **every** equivalent newly failing case using the retained phase,
   completion, ordered effects and identity evidence. Separate missing Intl locale
   data from algorithm defects. Search existing issues (including #742) first;
   create only deduplicated confirmed unresolved defects, with exactly one type
   label, the planned milestone, `complex` where applicable and `nona-agent` only
   for authorized ready tasks. Read back labels/milestone after creation.
7. Archive and verify durable retrieval, publish reconciled measured results,
   reviewed dispositions and comparison limits in this reference, evidence index,
   both READMEs and site/translations. Leave #739 open until its execution,
   regression investigation and publication criteria are actually met. Never
   describe the supported-contract selection as full ECMAScript conformance.

## Current audit status — unfinished

This branch is **partial work** for the audit:

Part of #739

Its scope includes reproducible execution, accountable reports, the hosted
workflow and bounded witness infrastructure, alongside historical evidence
preservation. It does not complete the issue.
The pull request must retain this non-closing reference and leave #739 open.
The isolation follow-up passed the build and all **52 focused infrastructure
tests** on Windows x64 with Node.js 26.9.0, concurrency 1, affinity mask 3 and
BelowNormal priority on 2026-12-20. The tested files are
`tests/test262-audit.test.ts`, `tests/test262-reports.test.ts` and
`tests/test262-hosted.test.mjs`; these counts are not Test262 measurements.
Documentation links passed locally. Bounded hosted Linux/Windows validation,
the hosted site build and applicable PR checks remain unavailable until the
harness publishes the branch; no PR existed for it at this verification.
The worker cannot push or open a PR, and this checkout's read-only external Git
index also prevents its local commit. The [handoff](evidence/test262/739/handoff.json)
records the verified working-tree scope and the harness's remaining publication
and validation gates, including the pre-push CI-label check.
Candidate pinning, both full platform audits, regression comparison and
investigations, confirmed-defect follow-ups, the candidate witness appendix and
final measured publication remain outstanding. See the
[integration scope](evidence/test262/739/README.md#partial-delivery-and-pull-request-scope)
and the machine-readable `deliveryScope` and `remaining` fields in the status.

As of 2026-12-20, [#739](https://github.com/nona-friends/nona/issues/739)
has **no measured current release-candidate audit**. The preceding execution
record is `blocked-before-dispatch`, not a successful audit. No candidate compiler
commit or supported-contract selection has been frozen. The inspected source was
`efde1bc0bc163b0a9415a40b385638f5e59c4cc4` (package `0.38.0`); the evidence
was subsequently committed in `92ec12d4d3b556799e8988ae124cf10f5609ab5a`.
Neither is an audited candidate. The retained Test262 pin is
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`.

The [machine-readable status](evidence/test262/739/status.json) and
[execution index](evidence/test262/739/README.md) record the blockers:
the required preceding infrastructure was absent from that historical checkout.
Steps 1–3 now provide the infrastructure; its focused checks do not measure
conformance. The actual v0.40.0 candidate has not been identified, and no hosted
audit was dispatched. The [owner's candidate instruction](https://github.com/nona-friends/nona/issues/739#issuecomment-7888242065)
requires preceding changes to land and forbids competing with v0.39.0 validation
by running the full audit now. Advance documentation work does not supply these
missing measurements.

Every cell below is **unmeasured** (`null` in the status), not zero. The category
breakdown is also unavailable; the status has no completed category inventory.

| Platform    | Category                    | Pass       | Fail       | Skip       | Timeout    | Crash      |
| ----------- | --------------------------- | ---------- | ---------- | ---------- | ---------- | ---------- |
| Linux x64   | Language                    | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Linux x64   | Built-ins excluding Atomics | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Linux x64   | Atomics                     | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Linux x64   | Annex B                     | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Linux x64   | Supported later features    | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Linux x64   | Intl (separate)             | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Language                    | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Built-ins excluding Atomics | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Atomics                     | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Annex B                     | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Supported later features    | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |
| Windows x64 | Intl (separate)             | unmeasured | unmeasured | unmeasured | unmeasured | unmeasured |

Supported later features are a coverage view of the language/built-in cases,
not an additional amount to add to their totals. Intl must have its own selection
and totals. A complete **supported-contract audit** measures the
[documented contract](es2020-contract.md) and supported additions; it does not
establish full ECMAScript conformance. Filtered CI groups and focused probes
cannot replace it. Current regressions, five-way failure classifications and
confirmed-defect follow-ups remain unfinished. No new defects were confirmed
by the prerequisite checks. [#742](https://github.com/nona-friends/nona/issues/742)
(RegExp index-pair identity) and [#748](https://github.com/nona-friends/nona/issues/748)
(Intl locale data) are existing related work, not findings of this audit or
prerequisites to implement here.

## Historical v0.8.0 baseline and comparison limits

The exact v0.8.0 tag compiler is
`156192eb98a4c80851cdb89633f900c53b77c641`, with the same retained Test262 pin.
Its [archived README](evidence/test262/739/raw/historical-source/README.md.txt)
reported these Windows x64 aggregate results:

| Historical category | Reported pass / applicable |
| ------------------- | -------------------------- |
| Language            | 22436 / 22492              |
| Built-ins           | 15868 / 15933              |
| Atomics             | 268 / 268                  |
| Annex B             | 996 / 1016                 |

These are **archival claims**, not a recovered case-level full-audit baseline.
Do not infer missing skip/timeout/crash counts, disjointness or current conformance
from these ratios. The complete original audit reports have not been recovered
or rerun in this work. Source-text `eval`/`post` labels are not verified defect
dispositions.

The successful [exact-tag check run](https://github.com/nona-friends/nona/actions/runs/37238334238)
provided the following retained **filtered CI selections only**. Their raw legacy
pass/fail/skip counts reconcile with their unique path results. Timeout and crash
counts are unavailable as separate outcomes for every row. All use the exact tag
compiler and Test262 revision above.

| Target      | Group                         | Pass | Fail | Skip | Feature exclusions                                                             | Literal path filters                                                                                                                                                                                                                                                                                                           |
| ----------- | ----------------------------- | ---- | ---- | ---- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `win32-x64` | `built-ins/Date`              | 583  | 0    | 0    | none                                                                           | include: none (empty string); exclude: `/prototype/toTemporalInstant/`, `proto-from-ctor-realm`                                                                                                                                                                                                                                |
| `win32-x64` | `built-ins/TypedArray`        | 1117 | 0    | 0    | `resizable-arraybuffer`, `immutable-arraybuffer`                               | include: none (empty string); exclude: `/prototype/at/`, `/prototype/findLast/`, `/prototype/findLastIndex/`, `/prototype/toReversed/`, `/prototype/toSorted/`, `/prototype/with/`                                                                                                                                             |
| `win32-x64` | `built-ins/DataView`          | 476  | 0    | 0    | `resizable-arraybuffer`, `immutable-arraybuffer`                               | include: none (empty string); exclude: `/prototype/getFloat16/`, `/prototype/setFloat16/`, `proto-from-ctor-realm`                                                                                                                                                                                                             |
| `win32-x64` | `built-ins/JSON`              | 142  | 0    | 0    | `json-parse-with-source`                                                       | include: none (empty string); exclude: `/isRawJSON/`, `/rawJSON/`, `replacer-array-proxy-revoked-realm.js`, `value-bigint-cross-realm.js`                                                                                                                                                                                      |
| `linux-x64` | `built-ins/Object/prototype`  | 54   | 0    | 0    | none                                                                           | include: `/__`; exclude: `/__proto__/`                                                                                                                                                                                                                                                                                         |
| `win32-x64` | `built-ins/Promise`           | 522  | 0    | 0    | none                                                                           | include: none (empty string); exclude: `built-ins/Promise/any/`, `built-ins/Promise/allKeyed/`, `built-ins/Promise/allSettledKeyed/`, `built-ins/Promise/try/`, `built-ins/Promise/withResolvers/`, `ctx-non-ctor.js`, `proto-from-ctor-realm.js`                                                                              |
| `win32-x64` | `built-ins/SharedArrayBuffer` | 59   | 0    | 0    | `growable-sharedarraybuffer`, `resizable-arraybuffer`, `immutable-arraybuffer` | include: none (empty string); exclude: `/prototype/grow/`, `/prototype/growable/`, `/prototype/maxByteLength/`, `options-maxbytelength-`, `options-non-object.js`, `proto-from-ctor-realm.js`                                                                                                                                  |
| `win32-x64` | `built-ins/Reflect`           | 152  | 0    | 0    | none                                                                           | include: none (empty string); exclude: `arguments-list-is-not-array-like-but-still-valid.js`                                                                                                                                                                                                                                   |
| `win32-x64` | `built-ins/ArrayBuffer`       | 82   | 0    | 0    | `resizable-arraybuffer`, `immutable-arraybuffer`                               | include: none (empty string); exclude: `/prototype/detached/`, `/prototype/immutable/`, `/prototype/maxByteLength/`, `/prototype/resizable/`, `/prototype/resize/`, `/prototype/sliceToImmutable/`, `/prototype/transfer/`, `/prototype/transferToFixedLength/`, `/prototype/transferToImmutable/`, `proto-from-ctor-realm.js` |

An empty include string selects all paths within the group before exclusions.
Across these reports there are 3,187 retained paths; this is not a complete suite
or an overall conformance denominator. Each used four historical workers and
`directOnly=false`; only Promise enabled async. Runtime timeout was 600,000 ms
for TypedArray and 120,000 ms for the other reports. The original reports and
all effective stored filters are indexed in
[status.json](evidence/test262/739/status.json).

A regression comparison requires equivalent Test262 path, source bytes, source
mode, harness and selection. The legacy reports lack complete mode/source
identities. Recover the original full reports or perform a compatible hosted
historical rerun, reconstruct identities, and report selection/harness changes
separately. Neither aggregate subtraction nor the legacy `--compare` output
establishes a regression. Do not combine different compiler SHAs into one audit.

## Full audits

### Freeze and preflight

The operator must identify one approved candidate SHA and review the supported
contract before either platform starts. Record compiler SHA, clean-tree state,
Test262 SHA, Node version, OS/architecture, tool blob IDs, timeout, GC/runtime
settings, source modes, complete selected-case inventory, expanded feature
exclusions and every path/file/shard filter in an immutable run manifest. Both
platforms must use the same compiler and selection. Freeze test sources and
harness bytes too; any adaptation gets its own hash and explanation.

**Use the gated workflow above for full candidate execution.** The commands
below illustrate scoped validation and recovery only.
Freezing the candidate and hosted validation remain prerequisites. Full/long execution belongs on
hosted runners; do not run it on the owner's shared PC. These examples use one
worker and no unit-suite option. Use a fresh hosted checkout for the candidate;
do not switch a harness worker's branch. Replace `APPROVED_COMPILER_SHA` with the
reviewed full SHA, never a moving branch or a newly guessed release tag.

Linux x64 checkout and build (Bash, Node.js 26.9.0):

```bash
set -euo pipefail
git clone https://github.com/nona-friends/nona.git audit-nona
cd audit-nona
git checkout --detach APPROVED_COMPILER_SHA
test -z "$(git status --porcelain)" || exit 1
git rev-parse HEAD
git clone --no-checkout https://github.com/tc39/test262.git work/test262
git -C work/test262 checkout --detach 7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd
git -C work/test262 rev-parse HEAD
npm ci
npm run build
```

Windows x64 checkout and build (PowerShell, Node.js 26.9.0):

```powershell
git clone https://github.com/nona-friends/nona.git audit-nona
Set-Location audit-nona
git checkout --detach APPROVED_COMPILER_SHA
if ($LASTEXITCODE -ne 0) { throw 'Compiler checkout failed' }
if (git status --porcelain) { throw 'Compiler checkout must be clean' }
git rev-parse HEAD
git clone --no-checkout https://github.com/tc39/test262.git work/test262
if ($LASTEXITCODE -ne 0) { throw 'Test262 clone failed' }
git -C work/test262 checkout --detach 7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd
if ($LASTEXITCODE -ne 0) { throw 'Test262 checkout failed' }
git -C work/test262 rev-parse HEAD
npm ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Compiler build failed' }
```

Require a full Test262 checkout, not the sparse smoke selection. Check both
printed SHAs against the manifest and verify Test262 is clean before running.
Use Git metadata, not the legacy `.nona-test262-revision` escape hatch, for a
release audit. Preserve the dependency lockfile and installation/build logs.

### Accountable commands: run, resume, rerun and summarize

Start with no inherited `TEST262_*`, `JOBS` or `TAG` variables. The following
reset is intentional on the dedicated hosted worker. Use a new output directory
for each compiler/selection/platform; the two platforms' directories stay apart.
The wrapper rebuilds the compiler. Prepare `scoped-paths.txt` with a small list
of paths relative to Test262's `test/`, one per line. Keep it fixed on resume.
On Linux, use the following commands.

```bash
for name in ${!TEST262_@}; do unset "$name"; done
unset JOBS TAG
export JOBS=1
export TEST262_FILE_LIST=scoped-paths.txt
bash scripts/test262-audit.sh work/audit-linux-x64
# Resume the same frozen run after verifying its manifest and completed reports:
cp -a work/audit-linux-x64 work/audit-linux-x64-attempt1
bash scripts/test262-audit.sh work/audit-linux-x64
# Write exact case IDs from the inventory to rerun-ids.txt, then append attempts:
TEST262_RERUN_IDS=rerun-ids.txt bash scripts/test262-audit.sh work/audit-linux-x64
node scripts/test262-summary.mjs work/audit-linux-x64 --classifications classifications.json
# Only after establishing an equivalent historical selection:
node scripts/test262-summary.mjs work/audit-linux-x64 --compare work/equivalent-v0.8.0-linux-x64 > work/audit-linux-x64/compare.txt
```

Windows:

```powershell
Get-ChildItem Env:TEST262_* | Remove-Item
Remove-Item Env:JOBS, Env:TAG -ErrorAction SilentlyContinue
$env:TEST262_FILE_LIST = 'scoped-paths.txt'
powershell -NoProfile -File scripts/test262-audit.ps1 -Out work/audit-win32-x64
# Resume the same frozen run after verifying its manifest and completed reports:
Copy-Item -LiteralPath work/audit-win32-x64 -Destination work/audit-win32-x64-attempt1 -Recurse
powershell -NoProfile -File scripts/test262-audit.ps1 -Out work/audit-win32-x64
# Write exact case IDs from the inventory to rerun-ids.txt, then append attempts:
$env:TEST262_RERUN_IDS = 'rerun-ids.txt'
powershell -NoProfile -File scripts/test262-audit.ps1 -Out work/audit-win32-x64
Remove-Item Env:TEST262_RERUN_IDS
node scripts/test262-summary.mjs work/audit-win32-x64 --classifications classifications.json
# Only after establishing an equivalent historical selection:
node scripts/test262-summary.mjs work/audit-win32-x64 --compare work/equivalent-v0.8.0-win32-x64 > work/audit-win32-x64/compare.txt
```

The wrappers enumerate all configured roots recursively in one inventory and
always use concurrency 1. Only listed paths can execute in these examples.
Async cases are enabled. Direct-only, full-runtime linking and GC stress
are off. Default compile/runtime timeouts are 60000/30000 ms. Atomics and Intl
have separate summary categories. Summarization writes `summary.json` atomically;
classification and comparison output do not rewrite raw attempts.

For historical context, the filtered CI runner's `post-es2020` macro expands
to the following list. The supported-contract audit rejects this macro:

```text
Iterator.prototype.join
iterator-chunking
iterator-includes
source-phase-imports-module-source
Array.fromAsync
arbitrary-module-namespace-names
Atomics.pause
Atomics.waitAsync
change-array-by-copy
decorators
Error.isError
explicit-resource-management
hashbang
immutable-arraybuffer
import-assertions
import-attributes
import-defer
import-bytes
import-text
iterator-sequencing
joint-iteration
json-modules
json-parse-with-source
legacy-regexp
Math.sumPrecise
promise-with-resolvers
Promise.allKeyed
regexp-duplicate-named-groups
regexp-match-indices
regexp-v-flag
ShadowRealm
source-phase-imports
String.prototype.replaceAll
Temporal
uint8array-base64
upsert
WeakRef
well-formed-unicode-strings
await-dictionary
Intl.Locale-info
canonical-tz
Intl.DurationFormat
Intl.Era-monthcode
error-stack-accessor
caller
IsHTMLDDA
```

This is a tooling exclusion list, **not a verified list of unsupported language
features**. It excludes documented supported additions, including RegExp match
indices and `v`, duplicate named groups, `Array.fromAsync`, and some Array
change-by-copy methods. The reviewed candidate selection must account for all
supported additions explicitly, including supported Intl, without silently
inheriting this alias. Path/file filters remove cases before reporting; they do
not appear as skips. Publish both omitted cases and executed cases.

The runner's directory command is
`node scripts/test262-smoke.mjs <group>`; `TEST262_ROOT`, `TEST262_REPORT` and
`TEST262_PROGRESS_LOG` select its checkout and outputs. Literal substring
inclusion uses `TEST262_PATH_FILTER`; exclusions use
`TEST262_EXCLUDE_PATH_FILTER` and comma-separated `TEST262_EXCLUDE_PATH_FILTERS`.
`TEST262_FILE_LIST` restricts paths and `TEST262_DIRECT_ONLY=1` removes nested
files. `TEST262_TYPEDARRAY_PART` partitions selected paths. Retain their exact
values, file-list bytes and shard coverage whenever used. A no-argument smoke
run uses `tests/test262-smoke.json`, not the complete suite.

### Resume safety, limitations and completion checks

The legacy wrappers skip any existing report file without validating its
completeness, provenance or selection. They overwrite `status.txt` and build
logs on restart; preserve each attempt before resuming. An interrupted group
has no final report and restarts from its beginning, not its last progress line.
Do not remove an incomplete report until its original bytes are archived.
Only resume after compiler SHA, tool/source hashes and every selection setting
match the frozen manifest; otherwise start a separate audit directory.

The historical summary loaded `t262-*.json` and overlaid `r1`, `r2`, … by path,
without checking compiler revision or source mode. Its `--compare` was path-only
and its `eval`/`post`/`other` categories were source-text heuristics. Retained
historical printed summaries are diagnostic output, not the required
machine-readable five-way classification. Current commands use the accountable
attempt policy above and reject legacy rerun directories.

Other legacy harness limitations:

- It runs one variant per path rather than enumerating all required strict,
  non-strict and module variants with source hashes.
- Parse and module-resolution negatives accept any compiler diagnostic without
  verifying the required exception type or precise phase. Other negatives and
  `raw` tests are skipped. `CanBlockIsFalse` tests are skipped for this host;
  async tests require the async flag to be enabled.
- Compiler crashes, runtime failures and timeouts share the legacy `fail`
  outcome. Captured output is truncated. Missing harness files or harness
  failures must not be silently classified as compiler defects.

Before publication, reconcile the independently enumerated full supported
inventory with exactly one terminal outcome per path/mode/source identity.
Every omission needs a feature/path/host/harness reason. Require all expected
groups and shards, valid final JSON, no missing/duplicate cases and no
unreconciled reruns. Check build success, runner exit status, progress expected
counts and final report counts; `ALL DONE` alone is insufficient. Publish
pass/fail/skip/timeout/crash separately, define them as disjoint terminal outcomes
(fail excludes separately counted timeout/crash), and keep infrastructure
failures outside conformance totals. Independently reconcile categories and both
platforms. No missing evidence is a zero or a pass.

For each unexpected failure, retain original test/harness bytes, mode, parse
versus execution phase, completion kind, ordered side effects, identity
assertions, compiler diagnostics, exit status/signal, timeout and full logs.
Review `eval` against the actual compile-time-source exception in the contract;
a source-text match alone does not establish an allowed exception. Distinguish
unsupported contract exclusions, harness limitations, unexpected failures and
confirmed regressions. Intl missing locale/time-zone/calendar data must be a
different disposition from algorithm defects. Investigate every newly failing
equivalent case. Link a deduplicated issue for each confirmed unresolved defect,
with the repository's type/milestone conventions; do not invent follow-ups from
unmeasured totals or implement dependent work as part of this audit.

### Evidence preservation and hosted validation

Preserve manifests, full case inventories, raw JSON and progress records,
stdout/stderr, build logs, all attempts/reruns, adaptations, classifications,
comparison tables and witness appendix with SHA-256 checksums. Record hosted
run URL/ID/attempt and artifact identities, hashes and retrieval date. Download
artifacts into durable repository evidence or a versioned archive before their
retention expires; an expiring Actions link alone is insufficient. Keep originals
byte-for-byte and write derived classifications separately. Once all files for
an attempt have been written, archive it without resuming or editing it. For
example, on Linux (run from the repository root):

```bash
find work/audit-linux-x64 -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > work/audit-linux-x64/SHA256SUMS
sha256sum -c work/audit-linux-x64/SHA256SUMS
tar -czf work/audit-linux-x64.tar.gz -C work audit-linux-x64
sha256sum work/audit-linux-x64.tar.gz > work/audit-linux-x64.tar.gz.sha256
```

On Windows (PowerShell 7, from the repository root):

```powershell
$auditRoot = (Resolve-Path work/audit-win32-x64).Path
Get-ChildItem -LiteralPath $auditRoot -Recurse -File |
    Where-Object Name -ne 'SHA256SUMS' |
    Sort-Object FullName |
    ForEach-Object {
        $digest = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $relative = [IO.Path]::GetRelativePath($auditRoot, $_.FullName).Replace('\', '/')
        "$digest  $relative"
    } | Set-Content -Encoding utf8 (Join-Path $auditRoot SHA256SUMS)
tar -czf work/audit-win32-x64.tar.gz -C work audit-win32-x64
if ($LASTEXITCODE -ne 0) { throw 'Evidence archive failed' }
Get-FileHash -LiteralPath work/audit-win32-x64.tar.gz -Algorithm SHA256 |
    Format-List | Out-File -Encoding utf8 work/audit-win32-x64.tar.gz.sha256
```

Verify the archive and per-file hashes again after upload/download, and record
the durable archive location in the evidence index. Apply the same preservation
steps to manifests, separate Intl results, comparisons and witness files.

The durable evidence currently available is under
[`docs/evidence/test262/739/`](evidence/test262/739/README.md):
[status.json](evidence/test262/739/status.json),
[handoff.json](evidence/test262/739/handoff.json),
[retrieval.json](evidence/test262/739/retrieval.json),
[local-provenance.json](evidence/test262/739/local-provenance.json),
[SHA256SUMS](evidence/test262/739/SHA256SUMS), and the indexed `raw/` archives,
reports, API responses and original Git blobs. The recovered archive digests
matched GitHub metadata. There are no current-candidate raw reports or failure
classification files to link yet. The evidence index's uncommitted-session note
describes its original recording session; the files now exist in the evidence
commit identified above.

After documentation edits, run `npm run format` and `npm run check:doc-links`.
The site reference includes this source via `site/scripts/sync-docs.mjs`; do not
edit `site/generated/`. Locale reference wrappers must point to the authoritative
source and avoid contradicting its status. Obtain the hosted site build and
applicable PR CI at the actual published head, recording exact SHA/run URLs.
Markdown-only PR validation is filtered out; do not report an excluded check as
a pass. These hosted results remain unavailable for this unpublished step.
Do not use `pages` manual dispatch as a harmless build check: that workflow's
non-PR path also deploys. Publication does not authorize merging this work or
publishing a release.

### Separate Node-witness appendix

The candidate appendix is **pending**; its bounded infrastructure is implemented
in the hosted workflow above. It stays outside Test262 totals and must identify its Node
version, Nona SHA, Test262 revision where applicable, source bytes/hash and mode.
Retain script versus module pairs, async arrow versus call syntax, escaped
identifiers, line breaks and ambiguous parentheses, inherited getters with
another receiver, sparse-array `findLast`, and named/numbered RegExp index-pair
identity ([#742](https://github.com/nona-friends/nona/issues/742)). For each pair
record parse versus execution phase, normal/throw/async completion, ordered
effects and explicit object-identity assertions, not only serialized output.
Keep original Test262 cases unchanged and adaptations separate. No appendix
candidate execution or oracle agreement has been established by this evidence set.

## Historical focused measurements

The sections below retain earlier development measurements and explanations.
They use different compiler revisions and selections, sometimes adapted harness
sources. They are not current #739 measurements, are not added to the tables
above, and do not establish current support or current failure dispositions.
Statements such as “not implemented” describe the time of the recorded probe.
The original full reports for these claims have not been revalidated here.

## Array change-by-copy methods

The `change-array-by-copy` tests are excluded by `post-es2020`, so the full
audit does not run them. The `Array` methods `toSorted`, `toReversed`,
`toSpliced` and `with` (and their `Symbol.unscopables` entries) are checked by
running their directories explicitly against the pinned revision (Windows x64,
#308; `TEST262_EXCLUDE_FEATURES` unset):

```
node scripts/test262-smoke.mjs built-ins/Array/prototype/toSorted
node scripts/test262-smoke.mjs built-ins/Array/prototype/toReversed
node scripts/test262-smoke.mjs built-ins/Array/prototype/toSpliced
node scripts/test262-smoke.mjs built-ins/Array/prototype/with
node scripts/test262-smoke.mjs built-ins/Array/prototype/Symbol.unscopables
```

| Directory                                      | Passed / applicable | Remaining failures |
| ---------------------------------------------- | ------------------- | ------------------ |
| `built-ins/Array/prototype/toSorted`           | 21 / 21             | none               |
| `built-ins/Array/prototype/toReversed`         | 17 / 17             | none               |
| `built-ins/Array/prototype/toSpliced`          | 30 / 30             | none               |
| `built-ins/Array/prototype/with`               | 21 / 21             | none               |
| `built-ins/Array/prototype/Symbol.unscopables` | 5 / 5               | none               |

The `%TypedArray%.prototype` variants (`toReversed`, `toSorted`, `with`) are not
implemented; their tests stay excluded by `post-es2020`.

## Semantics newer than ES2020 in the pinned Test262

The pinned Test262 (2026) sometimes asserts behaviour introduced after ES2020
without a post-ES2020 feature tag. Policy (issue #17): where a later edition
only removed an observable ES2020 quirk that programs do not depend on, Nona
follows the pinned Test262; everything else stays ES2020 and is classified
`post` by the historical summary or listed as a known deviation. The accountable
summary requires reviewed evidence for such a disposition.
Following Test262:

- TypedArray `[[Set]]`, `[[GetOwnProperty]]` and `[[DefineOwnProperty]]`
  (ES2021/ES2022): the value is converted first; an invalid index or a detached
  buffer then ignores the write and reports success; a detached buffer has no
  own elements; with a Receiver other than the TypedArray, an invalid index has
  no effect and a valid one is OrdinarySet on the Receiver.
- `String.prototype.{replace,split,match,matchAll,search}` do not look up
  Symbol-keyed methods on primitive arguments (ES2025).
- RegExp duplicate named groups in different alternatives (ES2025, #319). Of
  the 19 tests with the `regexp-duplicate-named-groups` feature tag, 16 pass;
  the three that also need match indices (`regexp-match-indices`, the `d`
  flag, not implemented) are classified `post`:
  `built-ins/RegExp/named-groups/duplicate-names-match-indices.js`,
  `built-ins/RegExp/prototype/exec/duplicate-named-indices-groups-properties.js`
  and `built-ins/String/prototype/match/duplicate-named-indices-groups-properties.js`.
- Annex B call-expression assignment targets throw ReferenceError at run time
  in sloppy code and are early errors in strict code (ES2022 web reality).

Kept at ES2020 (failures classified `post`): `Error.prototype.stack`,
and the other features in `postEs2020Features`. Remaining known
deviations are listed per catalog in `docs/history/pr5-es2020-remaining-work.md` and
the release status. RegExp match indices (`d` flag, ES2022) are supported; see below.

## RegExp match indices (ES2022, #307)

The `d` flag, `RegExp.prototype.hasIndices` and the `indices` array of `exec`,
`match` and `matchAll` results are implemented. The pinned Test262 directories
pass as follows (runner: `TEST262_JOBS=2 node scripts/test262-smoke.mjs <dir>`
on Windows x64; the table lists every failure in these directories):

| Directory                                                                      | Result | Remaining failures                                               |
| ------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------- |
| `built-ins/RegExp/match-indices`                                               | 14/14  | none                                                             |
| `built-ins/RegExp/prototype/hasIndices`                                        | 8/8    | none                                                             |
| `built-ins/RegExp/prototype/flags`                                             | 15/16  | `this-val-regexp.js`: `/./v` (`regexp-v-flag`, `post`)           |
| `built-ins/RegExp/duplicate-flags.js`                                          | 1/1    | none                                                             |
| `built-ins/RegExp/named-groups/duplicate-names-match-indices.js`               | 0/1    | duplicate named groups (`regexp-duplicate-named-groups`, `post`) |
| `built-ins/RegExp/prototype/exec/duplicate-named-indices-groups-properties.js` | 0/1    | duplicate named groups (`regexp-duplicate-named-groups`, `post`) |

Those three fail at compile time (`E_LEX`: the flag or the pattern is
rejected). Both features are in `postEs2020Features`, so
`TEST262_EXCLUDE_FEATURES=post-es2020` skips them and `test262-summary.mjs`
classifies them `post`.

Top-level await (ES2022, [#306](https://github.com/40oleg/nona/issues/306)) is
implemented and no longer classified `post`. With `TEST262_RUN_ASYNC=1`,
`language/module-code/top-level-await` passes 244 of 251 tests:

- `fulfillment-order.js`, `rejection-order.js` and
  `unobservable-global-async-evaluation-count-reset.js` use
  `Promise.withResolvers` (ES2024, feature `promise-with-resolvers`). With a
  local replacement for it they produce the order Test262 expects (Node.js 22
  differs in the last two).
- `await-dynamic-import-rejection.js`, `module-import-rejection.js`,
  `module-import-rejection-body.js` and `module-import-rejection-tick.js` are
  runtime-negative tests, which the adapter skips. Imported with `import()`
  they reject with the expected error type.

`language/expressions/dynamic-import` and the rest of `language/module-code`
fail only tests of later proposals (`import-defer`, `source-phase-imports`,
the `import()` options argument and duplicate keys of `import-attributes`).

The RegExp `v` flag (`unicodeSets`, #314) is supported. Every test with
`features: [regexp-v-flag]` (187 files, `built-ins/RegExp/unicodeSets`,
`property-escapes/generated/strings`, `prototype/unicodeSets` and the
String and `flags` tests) passes except two (185/187):
`prototype/flags/this-val-regexp.js` and
`prototype/unicodeSets/this-val-regexp.js` also use the `d` flag, so they stay
classified `post`.

Iterator helpers (ES2025, #322) are implemented, so `iterator-helpers` is no
longer in `postEs2020Features` (`iterator-sequencing`, `joint-iteration`,
`iterator-chunking`, `iterator-includes` and `Iterator.prototype.join` still
are). On the pinned revision (Windows x64, 2026-10-16) with
`TEST262_EXCLUDE_FEATURES=post-es2020`:

- `built-ins/Iterator`: 394 pass, 0 fail.
- The other files tagged `iterator-helpers`:
  `built-ins/Object/prototype/toString` 4 pass; `staging/sm/Iterator` 172
  pass, 2 fail. Both failures (`from/wrap-functions-on-other-global.js`,
  `prototype/iterator-helpers-from-other-global.js`) call one realm's helper
  methods on another realm's Iterator Helper or wrapper object. The internal
  slots live in a per-realm table, so the brand check throws a TypeError;
  sharing them across realms would need a native hook like the one the Promise
  job queue uses.

RegExp pattern modifiers (ES2025, `regexp-modifiers`, issue #320) are supported
and no longer in `postEs2020Features`: `built-ins/RegExp/regexp-modifiers`, the
modifier early errors in `built-ins/RegExp` and `language/literals/regexp` run
and pass (result recorded in commit `58ac9c40`; the full-directory counts are
not in the tables above yet).

Runner features added for the ES2020 gate (2026-09):

- `TEST262_TARGET=linux-x64` (default on Linux) links ELF images; module tests
  (`flags: [module]`) compile as a module graph with the harness as a classic
  script prelude; resolution-negative module tests expect a compile error.
- `TEST262_EXCLUDE_FEATURES=post-es2020` expands to the list of feature tags
  introduced after ES2020 (see `postEs2020Features` in the script), plus
  `error-stack-accessor` and the non-standard `caller` extension.
- `$262.createRealm` is compiled in when the test mentions it (up to three
  realms). Functions made with `other.Function("literal source")` run in
  `other`'s realm (realm-local code cloned per realm, see
  `src/frontend/dynamic-functions.ts`), and so do `other.eval("literal source")`
  (`src/frontend/eval-aot.ts`, including the `Function(...)` and nested evals
  in that source) and `Reflect.construct(C, [literals], newTarget)` with `C` a
  variable holding another realm's dynamic function constructor; `$262.agent` programs are extracted from static templates (loop
  counters, top-level constants and `$262.agent.timeouts` are folded) and
  compiled into the image as agent threads. `CanBlockIsFalse` tests are skipped
  because the main agent can block.
- Computed `import()` specifiers may load the test's `_FIXTURE.js` files named
  in its source (`ModuleHost.candidates`).
- A compiler exception is reported as that file's failure
  (`phase: compiler-crash`) instead of stopping the run.

This is a **baseline adapter**, not the full Test262 harness: raw and
runtime-negative tests are currently skipped with reasons. Parse-negative
tests pass when Nona rejects source with a compiler diagnostic; the adapter does
not yet check diagnostic type equivalence. It runs positive
script tests with the standard `sta.js`/`assert.js` harness and declared
`includes`. Before a conformance claim, the adapter must support all applicable
metadata modes and both strict/sloppy variants, then run all applicable groups.
The repository's ordinary native tests still provide the primary regression
gate during this phase. Run tests and the oracle with Node 26 as required by
`package.json`; Node 22 differs in observable function metadata and may fail
when a test seals its global object.

The 2026-09-26 positive runtime smoke manifest includes default parameter
and spread cases; its current counts are recorded in the development log.
Broader raw groups on the pinned revision have 72 pass / 26 fail for
`built-ins/Symbol`, 85 pass / 34 fail for `language/statements/for-in`, and
142 pass / 607 fail / 2 skip for `language/statements/for-of`. These groups
include cases outside the implemented subset and cases added after ES2020;
the raw counts are diagnostic, not ES2020 conformance percentages.
`built-ins/Array/prototype/includes` has 27 pass / 3 fail / 0 skip; the
three failing cases include `resizableArrayBufferUtils.js`, which builds its
typed array subclasses with `new Function` (the documented `eval` exception),
and pass with that helper replaced by class expressions.
`built-ins/Math/pow` has 28 pass / 0 fail / 0 skip after adding the
ES2020 Math constants.
`built-ins/Math/min` and `built-ins/Math/max` each have 10 pass / 0 fail /
0 skip, including conversion of every argument and signed zero ordering.
`built-ins/String/prototype/includes` has 25 pass / 2 fail / 0 skip;
the failing cases contain RegExp literals, which are not yet supported.
`built-ins/String/prototype/padStart` and `padEnd` each have 13 pass /
0 fail / 0 skip, including conversion order and descriptor checks.
`built-ins/String/prototype/indexOf` has 44 pass / 3 fail / 0 skip; the
remaining cases depend on `eval` or BigInt.
`built-ins/String/prototype/lastIndexOf` has 25 pass / 0 fail / 0 skip.
`built-ins/String/fromCharCode` has 16 pass / 1 fail / 0 skip;
the remaining case requires BigInt.
`built-ins/Array/prototype/indexOf` has 197 pass / 4 fail / 0 skip, and
`lastIndexOf` has 195 pass / 3 fail / 0 skip. Every remaining case includes
`resizableArrayBufferUtils.js` (the `eval` exception above); with the helper
replaced by class expressions both directories pass completely.
Global `isFinite` has 15 pass / 0 fail / 0 skip. Global `isNaN` has 14 pass /
1 fail / 0 skip; the remaining case uses `Array.prototype.forEach` in its
test harness body.
`built-ins/Array/prototype/pop` has 23 pass / 0 fail / 0 skip after adding
the ES2020 Number constants.
The four `Number.isFinite/isInteger/isNaN/isSafeInteger` groups have
8/9/7/10 pass respectively, with no failures or skips.
`language/rest-parameters` has 11 pass / 0 fail / 0 skip after destructuring
parameters and class methods.
After default parameter support, `language/expressions/arrow-function` has
147 pass / 196 fail / 0 skip; all 9 `dflt-params` cases in that group pass.
With array and object literal spread, `language/expressions/array` has
50 pass / 2 fail / 0 skip. The two remaining cases require generators.
With call and construction spread, `language/expressions/call` has 72 pass /
20 fail / 0 skip and `language/expressions/new` has 54 pass / 5 fail /
0 skip. Among the `spread-*` cases, only two in each group fail to compile
because they require generators. Other group failures involve unrelated
unsupported features, including `eval`.
The `Math.abs/sign/sqrt/trunc/floor/ceil/round` groups pass 8/5/10/12/11/11/11
tests respectively, with no failures or skips.
The `Math.imul` and `Math.clz32` groups pass 5/5 and 10/10 respectively.
After array and object binding patterns, the three declaration groups
`language/statements/variable/dstr`, `let/dstr`, and `const/dstr` pass
79/97, 77/93, and 77/93 cases respectively. Every remaining case fails to
compile because it uses generators or classes. These are selected Test262
groups, not an ES2020 conformance percentage.
`language/destructuring/binding/syntax` has 12 pass / 2 fail; both remaining
cases require generator and async syntax. `language/expressions/assignment/dstr`
has 323 pass / 45 compile failures / 0 runtime failures; those compile
failures require generators or classes.
The selected class groups `language/statements/class/method` and
`method-static` each pass 20/20. `language/statements/class/definition` has
46 pass / 17 compile failures / 2 skips; the remaining cases require syntax
outside the current class subset, including generators and async methods.

On 2026-09-25 the `language/expressions/coalesce` group produced 21 pass,
3 fail, 0 skip. One failure requires the missing `Symbol` type; two exercise
proper tail calls in strict code and overflow the native stack. Four
parse-negative cases passed via compiler rejection. These are tracked
missing capabilities, not evidence that `??` itself is generally broken.

On 2026-09-26 the complete pinned `built-ins/parseInt` and
`built-ins/parseFloat` groups passed 55/55 and 54/54. The initial full
`built-ins/Array` run had 2632 pass, 360 fail, 90 skip out of 3082;
all 90 skips are `Array.fromAsync` tests (an API after ES2020);
it exposed an iterator completion bug and five sparse-array timeouts,
which have since been fixed. The repeat full Array run has 2640 pass,
352 fail, 90 skip. Each remaining failure has a recorded prerequisite in
[the v0.4 deferral list](history/v0.4-array-deferred.json): 150 post-ES2020 API
cases, 72 resizable-buffer cases, and 130 other future dependencies or
the documented `eval` exception. The positive manifest passes 100/100.
Since [#315](https://github.com/40oleg/nona/issues/315) the 82
`resizable-arraybuffer` tests in `built-ins/Array` pass 11/82; the other 71
include `resizableArrayBufferUtils.js` and are classified `eval` (they pass
with the helper replaced by class expressions).

After v0.4.0, the complete `built-ins/String/fromCodePoint` group passes
11/11. One case is retained in the pinned smoke manifest; the manifest
passed 101/101 at that checkpoint.

The complete `built-ins/String/raw` group passes 30/30. Its tagged-template
case is included in the pinned positive smoke manifest.
The updated manifest passes 102/102; Windows and Linux compatible examples
pass 54/54 each.

The complete `built-ins/String/prototype/concat` group passes 22/22.
One case is included in the positive smoke manifest.
The updated manifest passes 103/103; Windows and Linux compatible examples
pass 55/55 each.

The `built-ins/String/prototype/toUpperCase` group has 24 pass / 2 fail /
0 skip. The two failures require `RegExp` and direct `eval`, both tracked
outside v0.5. The Unicode special-casing case is in the positive smoke
manifest, now 104/104. Windows and Linux compatible examples pass 56/56 each.

The `built-ins/String/prototype/toLowerCase` group has 28 pass / 2 fail /
0 skip. Its two failures also require `RegExp` and direct `eval`.
Final Sigma conditional mapping, including `Case_Ignorable` characters,
passes. The positive smoke manifest is 105/105; compatible examples are
57/57 on Windows and Linux.

The complete `built-ins/Number/prototype/toFixed` group has 15 pass /
1 fail / 0 skip. The failing case uses BigInt, scheduled for v0.8.
The exactness case is in the positive smoke manifest, now 106/106;
compatible examples pass 58/58 on Windows and Linux.

The complete `built-ins/Number/prototype/toExponential` and
`built-ins/Number/prototype/toPrecision` groups pass 15/15 and 17/17.
Their regular-value cases are in the positive smoke manifest, now 108/108.
Compatible examples pass 59/59 on Windows and Linux.

An initial full `built-ins/Math` run before the trigonometric additions
had 176 pass / 151 fail out of 327. Most failures are missing ES2020
transcendental functions; `f16round` and `sumPrecise` are later APIs.
The complete `Math.sin`, `Math.cos`, and `Math.tan` groups now pass
8/8, 9/9, and 9/9. Positive smoke is 111/111; compatible examples
pass 60/60 on Windows and Linux.

The complete `Math.log`, `Math.log2`, and `Math.log10` groups pass
9/9, 5/5, and 5/5. Positive smoke is 114/114; compatible examples
pass 61/61 on Windows and Linux.

The complete `Math.exp` and `Math.expm1` groups pass 9/9 and 5/5.
Positive smoke is 116/116; compatible examples pass 62/62 on Windows
and Linux.

The complete `Math.atan` and `Math.atan2` groups pass 7/7 and 11/11.
Positive smoke is 118/118; compatible examples pass 63/63 on Windows
and Linux.

The complete `Math.log1p` group passes 5/5. Positive smoke is 119/119;
compatible examples pass 64/64 on Windows and Linux.

The complete `Math.cbrt` group passes 5/5. Positive smoke is 120/120;
compatible examples pass 65/65 on Windows and Linux.

The complete `Math.asin` and `Math.acos` groups pass 9/9 and 8/8.
Positive smoke is 122/122; compatible examples pass 66/66 on Windows
and Linux.

The complete `encodeURI` and `encodeURIComponent` groups pass 31/31
each. Positive smoke is 124/124; compatible examples pass 67/67
on Windows and Linux.

The complete `decodeURI` and `decodeURIComponent` groups pass 55/55
and 56/56. Positive smoke is 126/126; compatible examples pass
68/68 on Windows and Linux.

The complete `Math.atanh` group passes 5/5. Positive smoke is 127/127;
compatible examples pass 69/69 on Windows and Linux. The full native
test run after URI work had 1632 passes, 27 skips, and zero failures.

The complete `Math.asinh` and `Math.acosh` groups pass 5/5 and 7/7.
Positive smoke is 129/129; compatible examples pass 70/70 on Windows
and Linux.

The complete `Math.sinh`, `Math.cosh`, and `Math.tanh` groups pass
5/5 each. Positive smoke is 132/132; compatible examples pass 71/71
on Windows and Linux.

A full `built-ins/Math` run now has 312 passes and 15 failures out of 327. All 15 failures concern `Math.f16round` and `Math.sumPrecise`,
which were later than ES2020 at the time; `Math.f16round` is implemented now (see below). This does not measure transcendental accuracy for arbitrary finite
inputs. Large-angle reduction for `sin`, `cos`, and `tan` was added
after this run and verified against Node.js 26 across binary exponents.

`String.prototype.toLocaleLowerCase` and `toLocaleUpperCase` pass
26/28 and 24/26. The four remaining tests require RegExp or eval.
Positive smoke is 134/134; compatible examples pass 72/72 on
Windows and Linux. Locale-specific mappings beyond the default Unicode
mapping remain to be evaluated.

`String.prototype.split` passes 86/120 Test262 cases. The remaining
34 require RegExp, BigInt, or eval. String-only separators, limits,
primitive separators, and custom `Symbol.split` hooks are checked.
Positive smoke is 137/137; compatible examples pass 73/73 on
Windows and Linux.

Large-angle `Math.sin`, `Math.cos`, and `Math.tan` now use a 1152-bit
fixed-point table of `2/pi`. Native tests pass 48/48, including 80
deterministic finite values across exponents 63–1022. Compatible
examples pass 74/74 on Windows and Linux.

`String.prototype.replace` passes 24/55 Test262 cases. The remaining
31 require RegExp, BigInt, or dynamic function construction. String
search, functional replacement, replacement patterns, and custom
`Symbol.replace` are covered. Positive smoke is 140/140; compatible
examples pass 75/75 on Windows and Linux.

Resizable and transferable ArrayBuffers and growable SharedArrayBuffers
([#315](https://github.com/40oleg/nona/issues/315)) are supported, so
`resizable-arraybuffer` and `arraybuffer-transfer` are no longer in
`postEs2020Features`. With `TEST262_EXCLUDE_FEATURES=post-es2020`,
`built-ins/ArrayBuffer` passes 192/192, `built-ins/SharedArrayBuffer` 104/104,
`built-ins/DataView` 506/506 and `built-ins/Atomics` 272/272 (2 skips). The
whole `built-ins/TypedArray` directory, without exclusions, passed 1304/1453 before the change-by-copy methods landed:
98 tests include
`resizableArrayBufferUtils.js`, whose `subClass` helper creates
`MyUint8Array`, `MyFloat32Array` and `MyBigInt64Array` with `new Function` from a
string built at run time (the documented dynamic function exception;
the historical summary classified them `eval`; current classifications require
an exact attempt and reviewed evidence). With that helper
replaced by class expressions, all 304 tests that use the feature in
`built-ins/Array`, `built-ins/TypedArray` and `built-ins/TypedArrayConstructors`
pass except the 10 `TypedArray.prototype.with` tests. The Array
`includes`, `indexOf`, `lastIndexOf`, `sort` and `toLocaleString` cases
attributed to resizable buffers above are among them.

Symbols as WeakMap keys and WeakSet values (ES2023, [#310](https://github.com/40oleg/nona/issues/310)):
the `symbols-as-weakmap-keys` tag is no longer in `postEs2020Features`.
On 2026-10-16 (Windows x64, `TEST262_EXCLUDE_FEATURES=post-es2020`)
`built-ins/WeakMap` passes 102/102 and `built-ins/WeakSet` 85/85, with no
failures or skips. `WeakRef` and `FinalizationRegistry` remain excluded
because those globals do not exist.

## Half-precision floats ([#321](https://github.com/40oleg/nona/issues/321))

The `Float16Array` feature tag is no longer excluded by `post-es2020`, and the
harness includes `Float16Array` in every `testWithTypedArrayConstructors` run.
At the pinned revision on Windows x64 (`TEST262_EXCLUDE_FEATURES=post-es2020`):
`built-ins/Math/f16round` 5/5, `built-ins/DataView/prototype/getFloat16` 20/20,
`setFloat16` 22/22, `built-ins/DataView` 520/520,
`built-ins/TypedArrayConstructors` 728/728 and `built-ins/TypedArray` 1192/1192,
with no failures to classify. Tests that need resizable or immutable
ArrayBuffers are not part of these counts: those features stay excluded.
