# Paired performance measurements

The reporting driver for [#741](https://github.com/nona-friends/nona/issues/741)
is `bench/regression/run.mjs`. It establishes the process/compiler measurement
contract, including paired HTTP workloads and isolated allocation diagnostics.
`bench/regression/comparison.mjs` consumes that raw contract and adds independent
process-pair confidence decisions. The dedicated
[performance-regression workflow](../.github/workflows/performance-regression.yml)
publishes same-runner comparisons and identical-revision calibration evidence.
Performance findings are reporting-only; thresholds remain provisional.

## Hosted workflow and revision identity

Each profile uses one GitHub-hosted Ubuntu 24.04 Linux x64 runner, Node.js
26.9.0 and sequential process trees. No self-hosted fallback, privileged
`pull_request_target` event, sudo, secrets or persisted checkout credentials are
used. Permissions are `contents: read`; reports use Actions summaries and
artifacts without posting PR comments. Dependency caches are neither restored
nor shared between checkouts.

| Event                                                              | Compared revisions                                                              | Profile and limit                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Ready, non-draft PR opened, synchronized, reopened or marked ready | Event's exact base SHA and head SHA, without measuring the synthetic merge      | `pr`: 15-minute measurement budget, 17-minute step, 55-minute job                                   |
| Weekly Monday 04:23 UTC schedule                                   | Scheduled default-branch commit's first parent versus that commit               | `full`: 120-minute comparison plus 120-minute calibration budgets, 122-minute steps, 300-minute job |
| Manual dispatch                                                    | Required `base_sha` and `candidate_sha`, each a full lowercase 40-character SHA | Same comprehensive `full` profile and limits as schedule                                            |

Before manual dispatch is available on the default branch, the same-repository
draft from `nona/issue-741` runs both profiles in sequence. Each job uses the
same event base and head SHAs on its own runner. The full job includes the
identical-revision calibration. Other drafts remain excluded.

The PR path filter includes compiler/runtime sources, regression/compiler
drivers and common libraries, the original log-scan input, build/bootstrap/HTTP
support scripts, focused tests, package/lock/TypeScript settings and this workflow.
Markdown-only edits do not start it. GitHub path-filter limits still apply; this
report must not be a required merge check during calibration. There is one global
concurrency group: at most one active run and one pending run. Active runs are
not superseded; a newer pending run can replace an older pending run. This bounds
queue use across PRs and scheduled/manual runs. It does not reserve a runner or
bound GitHub's wait for one.

`bench/regression/hosted.mjs plan` records the hosted run ID, attempt, profile
and immutable base, candidate, driver and workflow-source SHAs before installing
or measuring. PRs use the head's driver. Manual and scheduled runs use the
selected workflow commit's driver, which can differ
from both measured revisions. Manual refs such as `main`, tags, abbreviations and
shell expressions are rejected. The scheduled first-parent baseline is explicit,
not a rolling release or previous-week baseline; use manual dispatch for another
comparison. All reports link the full compared SHAs and the driver separately.

Each revision is checked out into its own directory, verified against the planned
SHA, installed with its **own** lockfile using `npm ci --ignore-scripts`, and built
using its own `npm run build`. Lock hashes, dependency graphs, build/install logs
and source diffs survive failures. These TypeScript builds are preparation;
the Node-hosted/native compiler throughput measurements below remain separate.
An independently installed/built third checkout at the candidate SHA supplies
the calibration counterpart. Package installation and input downloads finish
before any measured block. The single shared Acorn input is fetched as
`acorn@8.18.0`, extracted at one common path and checked against the module hash
below; the archive and fetch receipt are retained. Neither revision's dependency
graph supplies the benchmark input.

Comparison, calibration and synthetic validation run in separate steps.
Each measurement step runs only if earlier steps succeeded. A failed supervisor
or unverified cleanup stops further measurements on that runner. Correctness,
request/body, memory/resource, coverage, timeout and cleanup errors keep the job
failed. A performance regression or improvement alone does not change exit status.
Publication and artifact upload use `always()` and separate 2/10-minute limits;
measurement step limits leave room within the job deadline for partial evidence.
Forced runner termination or cancellation can still prevent publication; missing
artifacts never mean success. See
[GitHub's workflow permissions, concurrency and timeout rules](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).

## Summaries, calibration and evidence status

The `performance-regression-<run-id>-<attempt>-<profile>` artifact retains the aggregate
`summary.md`, `publication.json`, `steps.json`, `plan.json`, all preparation logs,
the pinned input and each measurement directory described below for 90 days.
The Actions summary includes medians/IQR, paired sample counts and changes,
confidence intervals and reasons, controls, improvements/regressions,
diagnostic availability and original failure descriptions. Raw receipts retain
full output and errors. First invocations and instrumented diagnostics remain
separate from final timing inference. An incomplete summary is explicitly
incomplete, even when its successful subset contains an improvement.

Every full run also compares the candidate against its independently built
identical revision on this same runner, using the full profile and alternating
order. `calibration.json` records per-metric base/candidate distributions
(median, quartiles, min/max), paired percentage-change distributions, order
strata, sample counts, confidence and outcomes. Its `observed` flag requires
complete data, the identical planned candidate SHAs and the recorded driver;
synthetic receipts cannot establish observed native variance.

Observed evidence at integration time (2026-12-20):

| Evidence                                                       | Observation                                                                              | Interpretation                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Deterministic unchanged receipt self-test                      | Paired changes are exactly 0%; independent-pair interval includes 0                      | Tests detector/report wiring; no measured variance                     |
| Deterministic slowdown receipt self-test                       | Candidate 150 ms versus base 100 ms, paired change +50%; regression reported with exit 0 | Synthetic detector validation; no native performance claim             |
| Hosted identical-revision native calibration for this workflow | Unavailable before the harness pushes and runs this workflow                             | Native variance, false-positive rate and stability are not established |

The existing [call-cost investigation](../bench/README.md#focused-call-cost-matrix-716)
observed unchanged Node controls crossing thresholds with about 18 minutes between
revision starts in [run 50374658261](https://github.com/nona-friends/nona/actions/runs/50374658261).
That motivates alternating order; it is not calibration of this workflow.

Keep runtime/startup 10%, compiler 15%, RSS 10%, size 5%, throughput 10% and p99
15% **provisional**. Before proposing mandatory performance checks, retain several
complete identical-revision runs across dates and runner instances, record exact
run/artifact/driver/source identities here, inspect ranges/IQR and order drift,
and count spurious regressions and improvements. Do not select only successful
or low-noise metrics/runs. One calibration cannot establish a false-positive rate;
the small PR sample counts cannot confirm a change, and HTTP smoke p99 remains
observational. Sufficient full-profile sample counts alone do not establish
measurement stability. No automatic threshold promotion or variance-based retry
is implemented.

Validate both profiles at the same explicit SHAs. Confirm actual sequential attempts, alternating
orders, complete checksums/health/cleanup, excluded warm-ups, correct driver/source
links, identical calibration identities and hosted unchanged/slowdown self-tests.
Download and inspect both artifacts. Record the measured SHAs and the
outcome of each job separately, including any incomplete measurements.

## Bounded local checks and offline reproduction

On a shared development machine, keep verification small and serial:

```sh
node --test --test-concurrency=1 tests/performance-regression-hosted.test.ts tests/performance-regression-comparison.test.ts tests/performance-regression-runner.test.ts tests/performance-regression-http.test.ts
node bench/regression/synthetic.mjs --mode unchanged --out work/local-synthetic-unchanged
node bench/regression/synthetic.mjs --mode slowdown --out work/local-synthetic-slowdown
```

Each synthetic output directory must be new. These use deterministic receipts,
not native benchmarks. Do not set hosted environment variables locally, bootstrap
the native compiler or run the full profile on the owner's PC.

To reproduce report generation offline, download an artifact into a new directory
(replace `RUN_ID` and the artifact name with the actual recorded values):

```sh
gh run download RUN_ID --repo nona-friends/nona --name performance-regression-RUN_ID-1-full --dir work/downloaded-performance
node bench/regression/hosted.mjs publish work/downloaded-performance
```

This performs no installation, build, fetch or benchmark. It re-renders the
comparison/calibration/synthetic reports with the current helper; use the
artifact's recorded **driver SHA** checkout for exact rendering reproduction.
It writes only aggregate publication files; raw evidence is never rewritten.
Omit `GITHUB_STEP_SUMMARY` outside Actions. Without `STEP_OUTCOMES` the original
`steps.json` is reused. Missing or malformed reports, unavailable planned
calibration, failed detector validation, identity mismatches or execution
failures produce a nonzero publication exit. Complete performance findings stay
non-gating. If interrupted before `summary.json` or after an incomplete checkpoint,
complete JSONL records are recovered for descriptive reporting while retaining
the checkpoint's failures. Publication rebuilds metrics and diagnostics from raw
receipts and rejects a complete summary if either differs from the raw data.
Comparison and calibration must match the saved plan's
profile, hosted run and attempt across the environment, summary and receipts.
The publisher checks the ordered plan, counts, oracles and first launches.
It excludes records with missing or conflicting driver or revision SHAs from
inference. The common Node oracle requires only the driver SHA. Missing provenance
or malformed records prevent complete publication while other verified evidence
remains visible.

For new full measurements, dispatch the hosted workflow from a revision that
contains it (the workflow must first be available on the default branch):

```sh
gh workflow run performance-regression.yml --repo nona-friends/nona --ref DRIVER_REF -f base_sha=BASE_40_CHARACTER_SHA -f candidate_sha=CANDIDATE_40_CHARACTER_SHA
```

`DRIVER_REF` selects workflow/driver source; the two required inputs select
immutable measured sources. Add and read back required PR `full-ci`/`gc-stress`
labels before a CI-triggering push when the PR's changes meet the repository's
label rules. This reporting workflow does not alter those labels, replace full
functional validation or authorize merging later milestones.

## Inputs and execution

Supply two separately built checkouts and one **new** output directory. The
driver never installs packages, builds TypeScript, changes revisions or modifies
existing benchmark experiments. The caller must build each checkout from its
recorded revision before invoking it. Source and emitted compiler hashes, dirty
status and source diffs are preserved; emitted compiler hashes are not a proof
that an external build used the recorded sources.

Substantial measurements, including native bootstrap, are restricted to Linux
x64 GitHub-hosted runners (`GITHUB_ACTIONS=true`,
`RUNNER_ENVIRONMENT=github-hosted`). A self-hosted runner is insufficient. The
measurement entry point, for use on that runner, is:

```sh
node bench/regression/run.mjs --base /checkouts/base --candidate /checkouts/candidate --profile pr --out /results/new-run --acorn /fixtures/acorn/dist/acorn.mjs
```

The Acorn file must be the exact `dist/acorn.mjs` from npm `acorn@8.18.0` (also
pinned by `bench/real/fetch.mjs`), SHA-256
`953573b8fdab71599749ea5f2b33d3e760c2116178f9423ee7458dbe39d59453`.
The runner copies and verifies it rather than fetching dependencies during
measurement. Without `--acorn`, it uses the driver's existing
`bench/real/vendor/acorn/dist/acorn.mjs`. Missing workloads, modified inputs and
reused output directories are rejected.

| Setting                                     | `pr`        | `full`                   |
| ------------------------------------------- | ----------- | ------------------------ |
| Fresh-process measured samples              | 3           | 9                        |
| Compilation samples per cache condition     | 1           | 6                        |
| Independent repeated-process samples        | 1           | 6                        |
| RSS samples per workload/compiler/cache     | 1           | 6                        |
| Excluded process/build warm-ups             | 1           | 2                        |
| Measured iterations in one repeated process | 3           | 9                        |
| Excluded iterations inside that process     | 1           | 2                        |
| Log-scan `SCALE`                            | 0.01        | 1                        |
| Monomorphic loop iterations                 | 20,000      | 1,000,000                |
| Ordinary attempt timeout                    | 60 seconds  | 180 seconds              |
| Native CLI bootstrap timeout                | Not run     | 900 seconds per revision |
| Overall measurement budget                  | 900 seconds | 7,200 seconds            |

Timeouts are capped by the remaining overall budget. Cleanup has its own bounded
grace period. All attempts are sequential. Adjacent revision pairs reverse order
after every pair, including warm-ups, cache seeds and RSS attempts. A build's
first executable launch is validated immediately and recorded as an excluded
child observation with the same parent pair/order. Keeping it inside the build
attempt preserves alternating compiler order across build samples.

## Workloads and metric boundaries

- `hello` supplies startup and executable-size controls. Whole-process time is
  spawn-to-exit elapsed time from `process.hrtime.bigint()`, including loader,
  runtime startup and output. It is not an estimate of just the loader's time.
- `log-scan` copies `bench/real/log-scan.js` byte for byte. Its original capture
  loop (`execLoop`) remains paired with its plain-string `replaceAll` phase.
  All other original phases and the checksum remain in the raw output.
- `acorn` parses the pinned parser's own source and walks its property-heavy
  AST. Its paired `monomorphic` control reads one fixed-shape record in a
  checksum-checked loop. The control has an independent arithmetic result.

Each workload runs under Node first. Native output must match that oracle's
checksum (and independent expected values for hello and the monomorphic loop).
Every generated image is executed and checked, including warm-up builds and
images from native CLI compilation. Repeated-process drivers embed the same
workload body inside a function, retain every iteration and validate every
checksum. Their wall intervals include setup and result serialization; original
phase timers remain separate. The first inner iteration is explicitly marked.
The actual first launch of each generated image, fresh-process samples, and
repeated in-process intervals are separate observations. Warm-ups never enter
medians or quartiles. The repeated driver's whole-process time includes its
warm-ups and is retained only as raw evidence, excluded from summary statistics.

Node-hosted compilation means a fresh Node process running the revision's
`dist/cli.js build`, with identical driver-owned input paths and
`--target linux-x64`. It is never named native compilation or TypeScript build
time. The `full` profile additionally runs **each revision's own**
`scripts/bootstrap-selfhost.mjs linux-x64 <output> --cli`, retains the generated
CLI's hash, then measures that executable's `build` command separately. Bootstrap
time is preparation, not a compiler-throughput sample.

Compiler caches are separate for each revision, workload and compiler host.
`disabled` sets `NONA_CACHE=0`; `retained` sets `NONA_CACHE=1` and begins in an
empty directory. Excluded builds seed the retained cache. Cache file hashes
before/after attempts describe actual contents; "retained" does not assert a
cache hit. Fresh-process timing and runtime RSS use the validated disabled-cache
Node-hosted build. Retained-cache builds keep their own first launches.
Each revision also has a separate HOME and temporary directory. The
environment is allowlisted, excluding inherited diagnostic, GC stress, inlining,
Node options and profiling switches. Exact per-attempt environments are retained.

**OS caches are uncontrolled:** file/page caches are not flushed; CPU frequency,
thermal state and scheduling are not controlled. A first invocation is not a
cold-OS-cache measurement. Interleaving exposes order effects but cannot remove
all shared-runner noise.

Ordinary executable/compilation wall times are measured without instrumentation.
Peak RSS is a separate attempt for each workload and compiler/cache condition,
using the bounded Linux process-group/subreaper supervisor from
`bench/compiler/measure.py`. Its polling/cleanup elapsed time never enters
ordinary timing summaries. RSS is the maximum individual process high-water
mark in bytes, **not** simultaneous or summed process-tree RSS. Unsupported RSS
is explicitly unavailable (`null`), never zero.

For ordinary Linux timings, that same supervisor encloses a small Node timing
child. The child measures only the real command's spawn-to-exit interval; the
outer supervisor verifies and reaps descendants, including processes that leave
the original process group. The wrapper's elapsed time and RSS are retained as
supervision evidence and excluded from ordinary metrics. Its cleanup must succeed.

## HTTP and diagnostic boundaries

The driver also compiles two materializations of the same HTTP fixture for each
revision with `--target linux-x64 --module` and disabled caches. `http-json`
serializes a document and creates its response Buffer per request; `http-bytes`
sends precomputed equivalent bytes. Every response must match the existing soak
JSON oracle, exact body bytes, status and Content-Type, Content-Length,
Connection and fixed Date headers. Both revisions use the same input paths,
compiler flags and connection counts. Builds are excluded preparation, with
image size and hash retained in raw records.

HTTP pairs continue the process plan's alternating revision order. A dedicated
first-invocation block sends one validated request without load. Every subsequent
block also retains its first request separately, then runs an excluded warm-up
before measuring repeated requests. `pr` uses three measured blocks per revision
and workload, four connections, a 1-second warm-up and 4-second measurement;
`full` uses nine blocks, sixteen connections, a 3-second warm-up and 12-second
measurement. Neither first requests nor warm-ups enter the measured histogram or
throughput. In `samples.jsonl`, the plan's `warmup` remains a boolean and the HTTP
phase receipt is preserved as `httpWarmup`.

The timed HTTP blocks perform no health polling. A separate excluded diagnostic
pass samples RSS/resources and checks coverage, post-warm-up memory growth,
resource return and server errors. Crashes, request/body errors, timeouts,
interruptions and incomplete cleanup are failures in either pass. Linux's
subreaper validates complete process-tree cleanup. Short-block p99 is an
observation, marked `gating: false` in raw data and listed in the summary's
`observationalMetrics`; it cannot supply a confirmed regression verdict.

Allocation diagnostics build separate instrumented images under each attempt,
using the compared revision's compiler/runtime modules. Ordinary timing images
are untouched. The completed-call counter covers successful `rt.alloc` and
`rt.allocRaw` calls from startup through the exit report, counting the raw slow
fallback once. It does not count bytes, live blocks, failed calls or OS
allocations. It adds call/load/increment/store overhead that has not been
quantified; **all diagnostic timings and images are excluded from comparisons**.
Each image has a separate path, hash, input hash and instrumentation description.

Before collecting a workload's process-total allocation count, the adapter builds
and executes its exact four-call allocator probe both ordinarily and with GC
stress. Both must report delta four and a valid cumulative count. Missing
historical modules/exports or an incompatible runtime layout are explicitly
`unavailable`, with null counts and a reason. Import, supported compiler/build,
probe, count-parse and runtime failures remain `failed`, with original
stdout/stderr and process receipts retained. These failures cannot be downgraded
to missing capabilities. GC pause telemetry remains `unavailable` until a
compatible adapter is validated; RSS or heap/block counts do not substitute for
pause measurements.

## Artifact contract (schema version 1)

The orchestrator supplies these artifacts to hosted and offline reporting:

- `environment.json`: schema/profile/budget, full base/candidate/driver commit
  SHAs and links, source/tool/Node binary hashes, dirty status, machine and hosted
  run identity, compiler flags, input hashes and effective environment.
- `samples.jsonl`: append-only versioned attempt records, revision and driver
  identity, pair/order/position, included/warm-up flags, commands, environment,
  cache states/hashes, output hashes, complete stdout/stderr, errors, timeouts,
  validation and cleanup receipts. First-image observations have `pair: null`
  and `parentPair`/`parentKind` identifying their build. Repeated iteration
  records are nested and retain their excluded warm-ups.
- `summary.json`: expected/recorded plan counts, completeness, failures and
  paired medians/min/max/quartiles. A pair contributes only when both revisions
  succeeded. Missing telemetry remains null. The legacy descriptive `groups`
  retain their unassessed confidence/verdict fields for compatibility; the new
  `comparisons.metrics` block supplies the per-metric decisions described below.
- Per-attempt directories: `started.json`, `result.json`, complete `stdout.txt`
  and `stderr.txt`; RSS attempts retain the existing supervisor's configuration,
  status/signal, interrupted/error/timeout fields and descendant cleanup receipts.
  Revision diffs, common materialized inputs and generated images are retained.
- HTTP attempts also retain server stdout/stderr, raw request/response errors,
  configuration, first response bytes/hash/headers, separate warm-up/measured
  histograms and the supervisor receipt. Allocation attempts retain each probe
  and workload's build configuration, capability receipt, instrumented image,
  complete subprocess receipts and validation modes.

Timeouts, crashes, invalid checksums, spawn errors and missing images mark the
run incomplete and produce a nonzero CLI exit. Other independent ordinary
attempts continue to preserve partial evidence. Interrupted measurements,
unverified cleanup (including a rejected supervisor promise) or a required
native bootstrap failure stop the run. The report retains these failures.

Local verification stays small and serial, with no native bootstrap:

```sh
node --test --test-concurrency=1 tests/performance-regression-hosted.test.ts tests/performance-regression-comparison.test.ts tests/performance-regression-runner.test.ts tests/performance-regression-http.test.ts
```

These tests exercise small Node subprocesses and deterministic adapters for
complete orchestration, alternating extensions, equivalent HTTP bytes/headers,
excluded phases, historical capabilities and fatal failures. They do not
establish native workload performance or hosted measurement stability.

The existing Linux `check` job runs the same focused files serially after building
the compiler. Hosted-only tests execute the native allocation probe in both GC
modes and compile/run both native HTTP controls, including a separate health
pass. These tests require Linux x64, `GITHUB_ACTIONS=true` and
`RUNNER_ENVIRONMENT=github-hosted`; local runs skip them. Native images and raw
receipts remain under `work/regression-native-*` and are uploaded as
`regression-native-validation-<commit>`. This validates the adapter, without
establishing measurement stability or calibrated gates. The dedicated reporting
workflow above supplies scheduled comparisons separately.

## Confidence-aware reporting contract

`compareSamples(samples, plan)` (also exported by `protocol.mjs`) returns reporting
configuration, `metrics`, `controls`, separate raw `diagnostics` and separate
`firstInvocations`. `summarizeSamples` adds it as `comparisons` in `summary.json`.
Each metric records paired base/candidate medians, quartiles, min/max, independent
sample counts, per-pair percentage changes, excluded pairs with original receipts,
order-stratified changes, confidence interval, reasons and one of `regression`,
`improvement`, `inconclusive` or `unavailable`. An unavailable outcome means no
usable paired metric; `failed` and excluded receipts distinguish execution
failure from unsupported telemetry. Neither is an improvement.

The runner and publisher pass the planned events to `summarizeSamples` and
`compareSamples`. Counts separate planned, attempted and usable pairs. If only
six of nine pairs arrive, the report shows `6/9` and keeps the measured changes
inconclusive even when both revision orders are balanced. A metric with no
usable pairs is unavailable. Without a plan, standalone comparisons can count
only the pairs present in the input.

Grouping preserves workload, measurement kind and cache condition. Changes are
`100 * (candidate / base - 1)`, so positive changes indicate slower runtime,
larger images or higher RSS; negative throughput changes indicate regressions.
Provisional thresholds are runtime/startup 10%, compiler 15%, RSS 10%, size 5%,
throughput 10% and HTTP p99 15%. Improvements require the same magnitude in the
opposite direction. HTTP p50/p95 have no configured threshold; they and short
HTTP p99 always remain observational and cannot confirm performance findings.

The comparator uses a deterministic, distribution-free binomial order-statistic
interval for the median paired percentage change with at least 95% coverage.
Its independence assumption concerns process pairs, not requests, phase timers
or inner iterations. Repeated inner iterations are reduced to one median per
process before pairing; their counts are disclosed separately. Warm-ups and
instrumented diagnostics never contribute. At least six independent pairs are
needed for a finite interval, with at least three pairs in each revision order.
The PR profile keeps three fresh-process/HTTP pairs and one build, RSS and
repeated-process pair, so its measurements remain descriptive/inconclusive.
The full profile collects six independent build, RSS and repeated-process pairs
per workload and applicable compiler/cache condition, with three pairs in each
revision order; fresh-process and HTTP measurements retain nine pairs. Each
repeated-process sample starts a separate process with its own excluded inner
warm-ups. RSS attempts remain separate from final timings. These full-profile
counts permit findings when all confidence and health guards pass; the overall
7,200-second budget still applies, and exhausted budgets remain failures.
The deterministic plan-to-comparator test in
[`tests/performance-regression-comparison.test.ts`](../tests/performance-regression-comparison.test.ts)
checks doubled, halved and unchanged metrics across both compiler drivers and
cache conditions without running native workloads or claiming measured stability.

The entire confidence interval must exceed the provisional threshold to confirm
a change. Timing endpoints are widened by `resolutionMs` on each receipt, with
a conservative 1 ms default for outer and phase timers. Zero baselines and
intervals below timer resolution cannot establish a relative change. Unknown or
inconsistent pair/order metadata, missing/duplicate/failed metric pairs, fewer
than three pairs per order, or order-stratum median changes differing by more
than the threshold force an inconclusive outcome even if other pairs look good.
An absent metric is unavailable; it is never substituted with zero. These guards
do not establish shared-runner stability. Intervals are per metric, unadjusted
for multiple comparisons, and do not establish experiment-wide confidence or
causality. Reporting thresholds and the order-effect guard need hosted calibration.

Controls expose absolute log-scan capture/replaceAll changes, Acorn/monomorphic
changes, HTTP JSON/precomputed-byte changes, startup and executable size. Missing
control coverage stays visible. No normalized score can conceal a slowdown
shared by sensitive and control workloads. First launches remain separate raw
observations identified by their parent build; they are never pooled with
fresh-process or repeated-process inference. Instrumented allocations and
unavailable GC pauses stay in the separate diagnostic receipts.

`renderComparisonMarkdown(report)` accepts a complete `summary.json` or the
comparison block. It renders medians/IQR, counts, paired changes, intervals,
thresholds, explicit outcomes/reasons and controls. A full report includes links
to the exact revision SHAs. It does not write to GitHub or change exit status;
the runner's existing correctness, health, coverage and cleanup checks still own
nonzero exits. The hosted publisher adds complete/incomplete status, step outcomes,
driver identity, failures and calibration, then publishes through always-run steps.

## Isolated synthetic validation

The deterministic receipt fixture exercises comparison, report rendering, raw
evidence and non-gating exits locally without running native workloads:

```sh
node bench/regression/synthetic.mjs --mode slowdown --out work/synthetic-slowdown
node bench/regression/synthetic.mjs --mode unchanged --out work/synthetic-unchanged
node bench/regression/synthetic.mjs --mode failure --out work/synthetic-failure
```

Every command requires a new directory and preserves `samples.jsonl`,
`summary.json` and `summary.md`. The first two exit zero, including a detected
regression. `failure` retains a synthetic correctness error and exits nonzero.
Deterministic fixture receipts are labelled `source: deterministic-receipts`;
they are detector tests, not measured performance evidence.

On a GitHub-hosted runner only, append `--hosted` to exercise actual supervised
child processes. The isolated `fixtures/synthetic-workload.mjs` waits 250 ms
normally and 750 ms for candidate slowdown, preserving the same checksum. Nine
independent pairs reverse revision order. No ordinary benchmark, compiler flag
or production input is modified, and no CPU-intensive spin is used. Actual
process receipts/stdout/stderr/cleanup evidence are retained and labelled
`source: measured-child-processes`. Publication verifies the fixture scenario,
measurement source, profile, hosted run and attempt. It recomputes the outcome
from nine usable pairs. Unchanged must be inconclusive and slowdown must report
a regression. A failed detector self-test or correctness/cleanup failure exits
nonzero. This fixture assertion is not a production performance
gate. The dedicated workflow runs hosted unchanged and slowdown fixtures and
retains their evidence alongside ordinary measurements without pooling them.
