# Paired performance measurements

The reporting driver for [#741](https://github.com/nona-friends/nona/issues/741)
is `bench/regression/run.mjs`. It establishes the process/compiler measurement
contract, including paired HTTP workloads and isolated allocation diagnostics.
`bench/regression/comparison.mjs` consumes that raw contract and adds independent
process-pair confidence decisions. Hosted workflow integration and calibration
remain separate work. Performance findings are reporting-only.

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
| Compilation samples per cache condition     | 1           | 3                        |
| Excluded process/build warm-ups             | 1           | 2                        |
| Measured iterations in one repeated process | 3           | 9                        |
| Excluded iterations inside that process     | 1           | 2                        |
| Log-scan `SCALE`                            | 0.01        | 1                        |
| Monomorphic loop iterations                 | 20,000      | 1,000,000                |
| Ordinary attempt timeout                    | 60 seconds  | 180 seconds              |
| Native CLI bootstrap timeout                | Not run     | 900 seconds per revision |
| Overall measurement budget                  | 900 seconds | 5,400 seconds            |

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
cache hit. Each revision also has a separate HOME and temporary directory. The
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

The orchestrator supplies these artifacts to future comparisons/reporting:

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
incomplete cleanup or a required native bootstrap failure stop the run. Such
failures cannot turn into an improvement by disappearing from a ratio.

Local verification stays small and serial, with no native bootstrap:

```sh
node --test --test-concurrency=1 tests/performance-regression-comparison.test.ts tests/performance-regression-runner.test.ts tests/performance-regression-http.test.ts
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
introducing scheduled comparisons or calibrated gates.

## Confidence-aware reporting contract

`compareSamples(samples)` (also exported by `protocol.mjs`) returns reporting
configuration, `metrics`, `controls`, separate raw `diagnostics` and separate
`firstInvocations`. `summarizeSamples` adds it as `comparisons` in `summary.json`.
Each metric records paired base/candidate medians, quartiles, min/max, independent
sample counts, per-pair percentage changes, excluded pairs with original receipts,
order-stratified changes, confidence interval, reasons and one of `regression`,
`improvement`, `inconclusive` or `unavailable`. An unavailable outcome means no
usable paired metric; `failed` and excluded receipts distinguish execution
failure from unsupported telemetry. Neither is an improvement.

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
The existing PR profile has only three runtime/HTTP pairs, and even the full
profile has only three build pairs and one RSS/repeated-process pair: those
measurements remain descriptive/inconclusive. This step does not increase runs.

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
nonzero exits. Workflow summary publication and artifact upload are later work.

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
`source: measured-child-processes`. The fixture checks its expected detection
outcome (`validationPassed`); a failed detector self-test or correctness/cleanup
failure exits nonzero. This fixture assertion is not a production performance
gate. Hosted invocation and evidence upload are reserved for the next step.
