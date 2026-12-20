# Paired process and compiler measurements

The reporting driver for [#741](https://github.com/nona-friends/nona/issues/741)
is `bench/regression/run.mjs`. It establishes the process/compiler measurement
contract for later HTTP, diagnostics, confidence and hosted reporting work. It
does not declare an improvement or a regression. Every group currently reports
`confidence: "not-assessed"` and `verdict: "inconclusive"`.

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
is explicitly unavailable (`null`), never zero. Allocation counts, GC pauses and
HTTP metrics are not collected by this step.

For ordinary Linux timings, that same supervisor encloses a small Node timing
child. The child measures only the real command's spawn-to-exit interval; the
outer supervisor verifies and reaps descendants, including processes that leave
the original process group. The wrapper's elapsed time and RSS are retained as
supervision evidence and excluded from ordinary metrics. Its cleanup must succeed.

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
  succeeded. Missing telemetry remains null. Statistical confidence and
  regression decisions are intentionally deferred.
- Per-attempt directories: `started.json`, `result.json`, complete `stdout.txt`
  and `stderr.txt`; RSS attempts retain the existing supervisor's configuration,
  status/signal, interrupted/error/timeout fields and descendant cleanup receipts.
  Revision diffs, common materialized inputs and generated images are retained.

Timeouts, crashes, invalid checksums, spawn errors and missing images mark the
run incomplete and produce a nonzero CLI exit. Other independent ordinary
attempts continue to preserve partial evidence. Interrupted measurements,
incomplete cleanup or a required native bootstrap failure stop the run. Such
failures cannot turn into an improvement by disappearing from a ratio.

Local verification stays small and serial, with no native bootstrap:

```sh
node --test --test-concurrency=1 tests/performance-regression-runner.test.ts
```

These tests exercise real small subprocesses plus deterministic fake compilers
for full orchestration, failures and native-bootstrap command construction.
They do not establish native workload performance or hosted measurement stability.
