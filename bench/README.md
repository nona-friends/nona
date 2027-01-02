# Benchmarks

## JSON number formatting (#733)

Run `node bench/json-numbers.mjs --smoke --out work/json-number-smoke` after
`npm run build` for a small, sequential tooling check. Full measurements require
a GitHub-hosted Linux x64 runner; omit `--smoke`. The
[hosted workflow](../.github/workflows/json-numbers.yml) runs the same protocol
on issue-733 PR updates and retains raw samples, generated sources, binaries,
build logs, source identity/patch and the Markdown report for 90 days. It also
retains independent differential and Number conversion test evidence. The
[retained hosted comparison](../docs/evidence/json-numbers-hosted-50647385262/README.md)
now supplies the complete archive, verified SHA-256, source/dispatch provenance,
all measurement rows and the 17-test passing summary for clean source
`8be709bc907f3a6ecf9eee1ffb04bd597f2b71e0` (`smoke=false`). The diagnostic
dispatch head differs from its explicitly pinned checkout; the retained
workflow and checkout log establish which source was measured. This supersedes
the earlier pending-hosted statements in the local smoke record.

The equivalent baseline uses the same compiler source with
`NONA_JSON_NUMBER_OUTPUT=managed`, restoring numeric temporary-string allocation
and copying into the builder. `direct` is the default. This isolates output
staging from algorithm changes, preserves integer dispatch and avoids depending
on the unfinished #731 suite. Both variants use contiguous/adaptive buffers;
this benchmark does not claim comparative segmented-buffer performance.

Integer arrays, deterministic floating-point arrays and mixed numeric objects
run through both UTF-16 `JSON.stringify` and UTF-8 `stringifyToBuffer`. Each
production binary runs in seven fresh processes; report the median. The
variants use matched inputs, with consecutive samples per mode and mode order
reversed between sinks. This is not interleaved sampling; account for temporal
drift when interpreting the results. Separate
diagnostic binaries run once with `NONA_MEMORY_DIAGNOSTICS=1`, reset counters
after input construction and snapshot immediately after serialization. Report
managed allocations, temporary numeric strings, shortest-digit selections,
selection/emission ticks converted using the host counter frequency, emitted
bytes, numeric temporary/builder copy bytes, growth copies and final copies.
Selection ends before trailing-zero stripping, reversed-digit extraction and
notation layout. Timings include timer-call overhead; treat them as upper
bounds rather than subtracting them from uninstrumented elapsed time. The
integer control should have zero selections and zero numeric staging copies.
JSON handles non-finite values before the formatter; ordinary Number semantics
remain covered separately. A zero frequency means no timed formatter call.

Both variants and sinks must agree on output length and digest. The fixtures
share their generator with the 100,000-pattern differential test. Mixed objects
include both neighbours of notation boundaries, safe-integer/subnormal edges
and known tie cases. Smoke results are tooling evidence only; complete hosted
results are required before making performance or bottleneck claims. The
[full hosted report](../docs/evidence/json-numbers-hosted-50647385262/report.md)
records all integer, float and mixed rows for both encodings, including
allocation, selection/emission and copy columns. Float medians changed from
22.367 to 15.994 ms (UTF-16) and 20.494 to 11.780 ms (UTF-8); mixed objects
changed from 60.026 to 44.945 ms and 54.926 to 34.579 ms. Direct numeric
temporary strings/copies are zero; integer controls retain zero selections
and numeric staging copies. These are seven-sample, single-machine production
medians with separate one-sample diagnostic costs, not evidence that selection
is the remaining bottleneck. The complete archive is committed beyond its
remote expiration. Production code is unchanged by evidence integration;
fresh hosted execution is required if it changes. The coordinator must verify
`enhancement`, milestone `v0.40.0`, and PR `full-ci`/`gc-stress`
before relevant CI-triggering pushes, respecting the harness claim protocol.

[`regexp-capture/`](regexp-capture/README.md) provides the opt-in hosted Linux x64
capture-cost profile for #713: pinned baseline/candidate/Node comparisons, the
unchanged log-scan loop, isolated diagnostic phases and native allocation counts.

Micro-benchmarks (`05_*` ... `18_*`), the real-world corpus (`real/`), the Are-We-Fast-Yet suite (`awfy/`), the Benchmarks Game programs (`game/`), the start-up cases (`01_hello.js`, `startup/`) and the HTTP server cases (`http/`) behind [`PERFORMANCE.md`](../PERFORMANCE.md).

[`cpp/`](cpp/README.md) holds the separate comparison of Nona with optimized C++ (#401): matched arithmetic, call and UTF-16 string kernels, its own build, assembly check and runner. The current results are in [docs/perf-cpp.md](../docs/perf-cpp.md) (2026-10-20).

[`compiler/`](compiler/) holds the opt-in CommonJS compiler comparison (#670).
It measures untouched native and Node-hosted release CLIs, isolated cold/repeated
compiler caches, bounded attempts and separately labelled diagnostic builds.
See [compiler performance](../docs/compiler-performance.md) for guarantees,
historical input provenance, hosted execution, raw artifacts and evidence gaps.
The [2026-11-28 measured baseline](compiler/baselines/2026-11-28-commonjs.md)
records 96/96 completed synthetic builds with run and raw artifact links.
The separate [2026-11-29 public pg observation](compiler/baselines/2026-11-29-public-pg.md)
records 48/48 attempts using the unchanged #672 fixture and lock:
12 native 90 s timeouts and 36 completed builds. Every fresh ELF exited 1 with
the same missing-`dns` error; completed native/source pairs agreed with each other
and diverged from the successful Node oracle. The report links the
[hosted run](https://github.com/40oleg/nona/actions/runs/46204679101) with archive `15291444705`,
and separates compiler elapsed/RSS, cache states, complete/incomplete phase traces
and diagnostic overhead from compatibility. The locked public graph reproduces
the release-native 90 s timeout and supplies the
[performance acceptance evidence](../docs/compiler-performance.md#acceptance-evidence-checklist).
The private VI Toolkit checkout was not exercised; its separate reproduction
recipe is not an acceptance requirement, and no private timing attribution or
compatibility pass is implied.
The original synthetic graph has an eight-package smoke size (29 files, 3,830
bytes) and a provisional 256-package scaling size (773 files, 116,700 bytes).
It exercises package exports/self-reference, shared JSON, subpath imports,
optional resolution misses and a CommonJS cycle; it has no third-party dependency.
The larger size is not yet calibrated against VI Toolkit's unavailable graph.

## Public class field definition baseline (#746)

[`class-fields.mjs`](class-fields.mjs) measures public field definition
path on Windows and Linux x64. Each case has its own executable and construction
site. The driver runs all builds and executions serially, with a 60-second
timeout per execution. Build the checkout with Node 26 before measuring:

```sh
npm ci
npm run build
# Short smoke, suitable for the owner's PC:
node bench/class-fields.mjs --smoke --out=bench/results/fields-smoke
node bench/class-fields.mjs --smoke --diagnostics --out=bench/results/fields-smoke-counted
# Full candidate on a hosted runner:
node bench/class-fields.mjs --out=bench/results/fields-candidate
node bench/class-fields.mjs --diagnostics --out=bench/results/fields-candidate-counted
```

Use a new output directory for every invocation. Select a subset with
`--only=stable,stable-empty,mixed,mixed-empty`. The default is 10,000
instances per batch, one excluded warm-up and seven retained batches per case
(32 instances and two retained batches for smoke). A fresh set of receivers
and result slots is prepared outside the measured interval for every batch.
All result objects remain live until the checksum is checked after the loop.

| Case       | Construction                                                                            | Matched control |
| ---------- | --------------------------------------------------------------------------------------- | --------------- |
| stable     | Four named public fields on preallocated replacement objects with `x,y` insertion order | stable-empty    |
| mixed      | Same field site and inputs, alternating `x,y` and `y,x` insertion order                 | mixed-empty     |
| computed   | Computed string and symbol field keys on stable replacement objects                     | stable-empty    |
| private    | Four private fields on stable replacement objects                                       | stable-empty    |
| proxy      | Same named public fields on preallocated forwarding proxies                             | proxy-empty     |
| fresh      | Four named public fields on newly allocated instances                                   | fresh-empty     |
| allocation | Fresh empty object literals                                                             | —               |

The replacement classes return their preallocated receiver from `super()`.
Subtract the appropriate empty-constructor measurement to estimate incremental
field initialization cost, including initializer calls and definition work.
Both fresh and fresh-empty include object allocation, while allocation versus
fresh-empty estimates constructor cost for empty objects. The loop and result
array stores are common to the controls. Shape setup, proxy creation, class
evaluation, checksum reads and reporting occur outside the measured interval.
GC during the loop remains part of the elapsed cost. Control subtraction is an
estimate because the field, allocation and dispatch paths may interact.

Timing uses ordinary uninstrumented native code generated by
`compileToIR`/`generate` with usage-based linking and GC stress disabled.
The separate diagnostic build wraps completed `rt.alloc` and `rt.allocRaw`
calls using the test allocation counter (the slow raw fallback is counted only
once), with a native nonallocating getter around the same loop. Its single
retained batch reports completed runtime allocations, including constructor
and loop work, and emits no elapsed time. Diagnostic executable sizes are
reported separately. Compare the ordinary executable sizes for code growth.
Allocation counts do not represent live heap size or allocated bytes.

Each output directory contains the generated input, executable, process status,
stdout/stderr and `report.json` with raw samples, checksums, per-instance
medians, executable bytes and hashes, source commit and compiler/driver hashes,
platform, CPU, Node version and hosted run ID when available. All sample
checksums and exit statuses must pass and `complete` must be true for the
selected case list. Keep timing and diagnostic receipts
together when comparing a candidate to this baseline, and run
both revisions on the same hosted OS/runner configuration.

At the baseline every public instance field went through `rt.defineField`
and the generic own-property descriptor path. The candidate uses
[guarded transitions](../docs/object-model.md#public-instance-field-definitions)
for eligible sites. Diagnostic builds collect per-site field counters through
`propertyCache.diagnostics` and retain stderr. Transition totals include both
the warm-up and counted batch. The driver checks the precise number of cold
misses, hits and proxy bypasses. Computed and private fields have no sites.
Code size uses PE `.text` virtual bytes or ELF executable segment file bytes.
Cache bytes sum only field records, including counter words in diagnostic builds.

The [class field workflow](../.github/workflows/class-fields.yml) runs the
class and shape tests on hosted Ubuntu and Windows with normal execution
and GC stress. It builds the baseline compiler pinned below, copies the
candidate driver into that checkout and passes `--baseline` for its two runs.
It retains both compilers' timing and diagnostic directories as artifacts.
Compare the same host's complete reports with matching generated input hashes.

The semantic fixtures in `tests/class-fields.test.ts` and `tests/shapes.test.ts`
check warmed sites against Node with and without GC stress. In particular, an
initializer can change the receiver, define its current or a later property,
prevent extensions, throw or reenter construction. Each transition guard
must validate the actual post-initializer receiver/shape, extensibility and
the own-property attributes before defining a field, and fall back with the
already evaluated value. Inherited setters must be bypassed. Dictionary
conversion, out-of-line slots and receivers used as prototypes must preserve
own-property order, descriptors and subsequent cached prototype reads.
Static blocks and private brands retain their existing ordering.

### Hosted field definitions (2026-12-22 UTC)

[Run 51119021713](https://github.com/nona-friends/nona/actions/runs/51119021713)
compared `4fdcedcce9a754920ad0d3e57cdf78fd38fe359e` with
`497d49ca5cf069f85e98516c4415c103d1fd05cc` on Node.js 26.9.0 and AMD EPYC
9V74 runners. The [Linux](https://github.com/nona-friends/nona/actions/runs/51119021713/artifacts/17578490893)
and [Windows](https://github.com/nona-friends/nona/actions/runs/51119021713/artifacts/17578842972)
archives include raw samples and diagnostic runs. The baseline checkout
reported local changes after the workflow copied in the driver. Both compiler
input hashes matched the respective Git revisions, and the driver hash and
generated case inputs matched across builds. Both platforms passed the class
and shape tests in normal and GC-stress modes.

Arrows show baseline → candidate. Times are medians of seven batches of
10,000, excluding warm-up. Allocation counts come from separate diagnostic
batches. Ordinary field cache bytes and allocations per instance agreed on
both platforms. Text and image columns give byte increases in Linux / Windows
order. These sizes include linked runtime changes shared by the cases.

| Case         |   Linux ns/instance | Windows ns/instance | Allocations/instance | Cache bytes | Text increase | Image increase |
| ------------ | ------------------: | ------------------: | -------------------: | ----------: | ------------: | -------------: |
| stable       |     518.34 → 177.29 |     565.21 → 182.12 |                8 → 3 |         128 |   4576 / 4368 |    4096 / 4096 |
| stable-empty |       86.07 → 83.10 |       81.61 → 88.82 |                2 → 2 |           0 |   4560 / 4352 |    4096 / 5632 |
| mixed        |     517.36 → 172.63 |     537.47 → 175.02 |                8 → 3 |         128 |   4576 / 4368 |    4096 / 4608 |
| mixed-empty  |       79.92 → 85.27 |       82.65 → 82.46 |                2 → 2 |           0 |   4560 / 4352 |    8192 / 6144 |
| computed     |     515.81 → 513.02 |     538.85 → 513.27 |                8 → 8 |           0 |   4592 / 4384 |    4096 / 4608 |
| private      |   2199.67 → 2493.43 |   1920.84 → 1902.81 |                6 → 6 |           0 |   4560 / 4352 |    4096 / 5120 |
| proxy        | 12113.83 → 11113.63 | 12319.80 → 12920.01 |              52 → 52 |         128 |   4576 / 4368 |    4096 / 5120 |
| proxy-empty  |       54.70 → 50.51 |       52.95 → 52.61 |                2 → 2 |           0 |   4560 / 4352 |    4096 / 4608 |
| fresh        |     352.10 → 160.85 |     352.75 → 136.97 |                5 → 1 |         128 |   4528 / 4320 |    4096 / 5632 |
| fresh-empty  |       29.83 → 26.02 |       25.32 → 25.84 |                1 → 1 |           0 |   4512 / 4304 |    4096 / 5120 |
| allocation   |       15.96 → 15.76 |       15.13 → 15.18 |                1 → 1 |           0 |   4528 / 4320 |    4096 / 6656 |

Subtracting the matched empty constructor estimates the cost of four stable
fields at 432.27 → 94.19 ns on Linux and 483.60 → 93.30 ns on Windows.
For mixed order the corresponding estimates are 437.44 → 87.36 ns and
454.82 → 92.56 ns. In both cases the extra allocations fell from six to
one per instance. The fresh-object case also includes constructing the object.

On each platform stable and fresh sites recorded 79,996 hits and four
cold misses each. Mixed shapes recorded 79,992 hits and eight misses.
All 80,000 proxy operations took the exotic receiver fallback. Computed
and private fields recorded no transitions. The private case took about
13% longer on Linux, and the proxy case about 5% longer on Windows.
Neither increase repeated on the other platform. A single ordered comparison
cannot isolate those timing differences from runner variation.

### Local smoke baseline (2026-12-20 UTC)

Compiler revision `4fdcedcce9a754920ad0d3e57cdf78fd38fe359e`,
compiler source SHA-256
`213677de5ec7841c896e1084999d1f8f6bd61660c0596106f4735f428c33cc64`.
Benchmark driver SHA-256
`636f54e7c788de059237f5cdaa4a7ff3d2793868fdcc7ceb45d24aa26ee021cc`.
Windows x64 (10.0.26300), AMD Ryzen 9 9950X3D, Node v26.9.0.
The checkout contained the benchmark and test changes; compiler sources were
unchanged. Both smoke modes passed all 11 cases. These are 32-instance
microsecond-scale batches on a shared PC, suitable for validating the protocol.
The hosted comparison above uses the full batch sizes.
Timing samples below exclude the warm-up; allocation counts are from one
separate counted batch.

| Case         | Retained ns/instance | Median ns/instance | Allocations/instance | Plain executable bytes | Batch checksum |
| ------------ | -------------------: | -----------------: | -------------------: | ---------------------: | -------------: |
| stable       |        746.9, 1215.6 |              981.2 |                    8 |                1552896 |            832 |
| stable-empty |         178.1, 231.2 |              204.7 |                    2 |                1550336 |             64 |
| mixed        |         840.6, 890.6 |              865.6 |                    8 |                1554944 |            832 |
| mixed-empty  |         156.3, 250.0 |              203.1 |                    2 |                1552384 |             64 |
| computed     |         784.4, 740.6 |              762.5 |                    8 |                1553920 |            832 |
| private      |       1300.0, 1584.4 |             1442.2 |                    6 |                1587712 |            832 |
| proxy        |     12428.1, 12093.7 |            12260.9 |                   52 |                1563648 |            832 |
| proxy-empty  |         146.9, 118.8 |              132.8 |                    2 |                1562624 |             64 |
| fresh        |         693.8, 556.2 |              625.0 |                    5 |                1543680 |            832 |
| fresh-empty  |          81.2, 118.8 |              100.0 |                    1 |                1542144 |              0 |
| allocation   |           62.5, 59.4 |               60.9 |                    1 |                1540096 |              0 |

### Guarded field transitions, local smoke (2026-12-20 UTC)

The Windows host, Node version and batch sizes match the baseline above.
The candidate was measured over `9642d846` with the implementation in the
working tree. Compiler source SHA-256
`de8cfb102555cb7e080704f8aad836abcd8631c6e6b4b3354586e294dccbe7f9`,
driver SHA-256
`a749ba660bfb99023ba932c9712cb97404b9027826ccabc250ebf162df13f9dc`.
All four reports completed with matching generated input hashes and passing
checksums. Times are median ns/instance, allocations are per instance and
sizes are uninstrumented candidate bytes. Text deltas use the original
baseline executables. The two short timing samples per case on a shared
machine cannot establish a reliable speedup or regression.

| Case         | Baseline ns | Candidate ns |   Δ ns | Allocations |  PE .text (Δ) | PE file | Field caches |
| ------------ | ----------: | -----------: | -----: | ----------: | ------------: | ------: | -----------: |
| stable       |       981.2 |        285.9 | -695.3 |       8 → 3 | 917749 (+640) | 1553408 |          128 |
| stable-empty |       204.7 |        217.2 |   12.5 |       2 → 2 | 916933 (+624) | 1551360 |            0 |
| mixed        |       865.6 |        290.6 | -575.0 |       8 → 3 | 919253 (+640) | 1555456 |          128 |
| mixed-empty  |       203.1 |        156.2 |  -46.9 |       2 → 2 | 918437 (+624) | 1553408 |            0 |
| computed     |       762.5 |        781.3 |   18.8 |       8 → 8 | 919173 (+624) | 1554432 |            0 |
| private      |      1442.2 |       1007.8 | -434.4 |       6 → 6 | 938533 (+624) | 1588736 |            0 |
| proxy        |     12260.9 |      12632.8 |  371.9 |     52 → 52 | 923605 (+640) | 1564672 |          128 |
| proxy-empty  |       132.8 |        165.6 |   32.8 |       2 → 2 | 922789 (+624) | 1563136 |            0 |
| fresh        |       625.0 |        160.9 | -464.1 |       5 → 1 | 912533 (+640) | 1544192 |          128 |
| fresh-empty  |       100.0 |         79.7 |  -20.3 |       1 → 1 | 911621 (+624) | 1542656 |            0 |
| allocation   |        60.9 |         62.5 |    1.6 |       1 → 1 | 910773 (+624) | 1540608 |            0 |

Subtracting matched empty constructors estimates four-field initialization
at 776.6 → 68.7 ns for stable order, 662.5 → 134.4 ns for mixed order and
525.0 → 81.3 ns for fresh instances. Empty constructor cost above literal
allocation was 39.1 → 17.2 ns. Replacement receivers need one extra
allocation for out-of-line slots. Fresh instances fit all four fields inline.

Across 64 constructions per diagnostic case, stable and fresh each recorded
252 hits and four misses. Mixed recorded 248 hits and eight misses. Each
site learned both incoming shapes. There were no other misses or fallbacks
except 256 exotic receiver bypasses for proxies. Those sites still pay the
guard and four 32-byte records. Computed and private cases paid only the
shared 624-byte text increase, with no field records or probes. All three
ineligible cases kept their allocation counts. Diagnostic builds enlarged
the four records from 128 to 384 bytes in total.

## Focused call-cost matrix (#716)

[`calls/`](calls/) generates independent, checksum-checked programs to separate
inherited lookup, nested method dispatch, caller argument staging, receiver setup
and frame costs. The [investigation record](../docs/call-performance.md) explains
the matrix, baseline and attribution limits. The acceptance workloads
`14_calls.js` and `15_classes.js` are reused without modification.

```sh
npm ci
npm run build
node --test --test-concurrency=1 bench/calls/calls.test.mjs bench/calls/measurement-plan.test.mjs bench/calls/trace-report.test.mjs
# Small local correctness check; no performance claim:
node bench/calls/run.mjs --smoke --only shared-1,nested-3,getter-call --out work/calls-smoke
# Substantial measurements belong on a GitHub-hosted runner:
node bench/calls/run.mjs --out work/calls-baseline --runs 10 --builds 5 --iterations 1000000 --scale 0.1
# Separate Linux-only diagnostic pass; requires qemu-x86_64:
node bench/calls/trace.mjs --out work/calls-trace --iterations 30
```

Use a new output directory each time. The timing runner accepts `--only` with
comma-separated matrix IDs (or `14_calls,15_classes`) and `--node-only` for an
oracle-only run. `--iterations` controls focused cases; `--scale` controls only
the unchanged acceptance workloads. `--smoke` uses 30 focused iterations,
`SCALE=0.00003`, one retained run and one retained build per cache condition.
It still compiles ordinary executables; select only a few cases on the owner's PC.
Every process and build runs sequentially, with no harness worker pool.

The hosted comparison uses one runner per OS. Running an entire revision first
left about 18 minutes between the starts of the two Linux measurements in run 50374658261. Even unchanged Node controls crossed the regression threshold.
To reduce sensitivity to drift, the candidate driver now accepts
`--before <built-checkout> --before-out <baseline-directory>` alongside
`--out <candidate-directory>`. It runs each build or runtime sample on both
revisions consecutively. Within each case the first pair runs baseline then
candidate, the next runs candidate then baseline, and the order keeps alternating
through both cache conditions, warm-ups and timed runs. Each runtime goes first
on each revision for five of its ten retained pairs. No measurements are retried
or selected by timing. Frequency, thermal state and OS caches remain uncontrolled.

Each checkout supplies its own CLI, compiler, working directory and acceptance
scripts. The driver generates identical focused inputs and checks input hashes
before running either side. Build outputs and disk caches stay separate.
Each receipt identifies its own revision, package and compiler, plus the shared
driver commit and file hashes. In paired runs each raw sample records a zero-based
`pair` within its case and `position` within that pair.

The default protocol takes ten samples per runtime after a discarded pair,
alternating the Node/Nona order between pairs. It checks every exit status,
numeric checksum and observable getter count against Node and an independent
expected value. It retains all loop metrics plus whole-process wall time and RSS
where supported by `bench/lib/measure.mjs`, using `bench/lib/stats.mjs` for
medians and interpolated quartiles. Each new process has a fresh JIT; this is a
fresh-process loop measurement, not a warmed long-lived Node server.

Compile measurements use five fresh Node processes per cache condition after an
excluded build. `disabled` sets `NONA_CACHE=0` (runtime generation included);
`warm` uses a fresh per-case `NONA_CACHE_DIR`, seeded by its excluded build.
Every build includes Node startup, compilation, linking and writing the binary.
There is no source/optimized-module cache here. OS page caches are uncontrolled;
“disabled” does not mean a cold disk or reboot. Compiler options are only
`--target <host-x64>`; the runner clears `NONA_NO_INLINE`, diagnostic map variables
and `NODE_OPTIONS`, and never enables call statistics, coverage or GC stress for
timings. Runtime `CALL_TARGET` is fixed to the primary indirect body; the unit
oracle also checks the alternate selection.

`environment.json`, `samples.jsonl` and `summary.json` retain the full source
commit, dirty status/diff, machine/runtime versions, compiler/source checksums,
effective protocol, each raw run/build sample including discarded warm-ups,
per-input SHA-256 and repeated compile summaries. Each case retains its generated
input (or a copy of the acceptance input) and executable with size and SHA-256.
Text size means executable `PT_LOAD` file bytes on ELF; on PE the report gives
`.text` virtual bytes and padded file bytes separately. Compare like definitions
within each host. A failed or interrupted run must not be reported as complete.

`trace.mjs` uses separate, cache-disabled builds with zero-byte map labels and
ordinary inlining, never `--call-stats`. It records lookup misses and bypasses, method
eligibility fallbacks and existing code-identity guard misses **per source site**,
with raw QEMU logs, executable/input/map hashes, source-function offsets,
assembly, commands, versions and results. The default selection includes nested
dispatch at one/two/three/five targets, a shared-body control, getter controls and
a bound-method fallback. `--only` selects other matrix cases. Both QEMU runs use
only `PATH=/usr/bin:/bin`, `LC_ALL=C` and the empty `CALL_TARGET`. This bounds
unrelated work when the arity fixtures initialize `process.env`. The trace
summary and each run record the environment. Ordinary timed runs retain their
existing protocol.

For arity diagnostics on QEMU 8.2, importing the process API alone can exhaust
the log budget before the first user call. The runner uses `-dfilter` on both
builds. It includes every mapped event and every possible translation block
start up to 7,680 bytes before it. QEMU filters [disassembly](https://github.com/qemu/qemu/blob/v8.2.2/accel/tcg/translator.c)
and [execution](https://github.com/qemu/qemu/blob/v8.2.2/accel/tcg/cpu-exec.c)
by block start. The [512-instruction bound](https://github.com/qemu/qemu/blob/v8.2.2/include/tcg/tcg.h)
and 15-byte x86 instruction limit cover events inside a block. The recorded
command retains the merged ranges. Execution counts describe logged blocks
only. Per-site counts retain all lookup, method and guard events. Other QEMU
versions and non-arity fixtures use the full trace.

Each run is limited
to 30 seconds and approximately 64 MiB of trace (checked every 100 ms); iteration
count is restricted to 1..300. QEMU wall time is never a baseline metric. This
reader accepts instruction disassembly and QEMU's `OBJD-T` byte fallback. The
fallback supplies the consecutive bytes of each translation block; the reader
counts mapped instruction-boundary labels within its half-open address range in
execution order. Missing blocks, empty/malformed byte payloads and mixed formats
fail explicitly. Trace summaries record the reader's SHA-256. A replay can recover
counts from an already retained byte trace without running the program again.
It is a bounded fixture diagnostic, independent of profiler #743.

To report a retained before/after trace pair without rerunning programs:

```sh
node bench/calls/report-traces.mjs work/calls-trace-before work/calls-trace-after work/calls-comparison
```

This requires complete matrices with matching inputs, iterations, machine, Node,
QEMU and reader digest. `traces.json` and `traces.md` preserve each build's user
sites separately, including setup and zero-entry sites. Lookup cache-fill misses,
bypasses, slow lookups, method eligibility fallbacks and code-identity misses have
separate columns. Site IDs are local to a build; numeric suffixes must not be used
to join sites across compilers. Partial receipts fail instead of producing a report.

The [`call-benchmark` workflow](../.github/workflows/call-benchmark.yml) runs the
matrix concurrently on separate GitHub-hosted Ubuntu x64 and Windows x64 runners with
Node 26.9.0. Each host retains 30 fresh-process runs and 12 builds per cache
condition for each revision and case. Both sample counts balance which revision
runs first. Measurements on each host remain serial. All cases, including Node
controls, use the same regression criteria as before.
Linux additionally collects traces using the current reader and trace
runner for both compilers, leaving baseline compiler sources unchanged. Timing
comparison runs before tracing, and both diagnostic passes run independently even
when the comparison or the other pass fails. It uploads raw evidence for
90 days even on failure. The harness's next relevant push to `nona/issue-716`
starts this workflow, including before a PR exists. PR triggers remain enabled;
manual dispatch requires the workflow to be registered on the default branch.
Retain the run URL and artifact digest in the investigation record. Preparing
the workflow locally does not supply a hosted receipt; see the recorded
[startup blocker](../docs/call-performance.md#review-follow-up-hosted-startup-blocker-2026-12-16).

## Promise allocation and scheduling baseline (#721)

`promise.mjs` is opt-in and runs each build/process sequentially. Build the
compiler first. A bounded local smoke checks the driver and accounting; its
numbers are not the 100,000-link baseline:

```sh
npm run build
node bench/promise.mjs --smoke --out work/promise-smoke
# Optionally select a subset; exact scenario names appear in report.json:
node bench/promise.mjs --smoke --cases settled-plain,pending-plain,await-context --out work/promise-probes
```

[promise-validation](../.github/workflows/promise-validation.yml) runs on the
implementation PR or by manual dispatch for hosted Windows/Linux GC-stress
validation. This branch is partial diagnostic work; the paired Linux performance
gate runs only on manual dispatch with `compare_candidate=true`, once a future
optimization is ready. Before a CI-triggering push, the coordinator must apply
and read back `gc-stress` and `full-ci` on the implementation PR; this step's
worker does not push or open a PR. The serial release gate still applies.
The individual baseline command on hosted Linux is:

```sh
node bench/promise.mjs --samples 5 --out work/promise-baseline
```

When explicitly requested, the comparison job builds the diagnostic baseline at
`770c677174723c28bfd04390463c7b1f4b1d30ff` and the exact candidate head. It runs
the baseline with only the identical x64 conditional-counter repair applied;
the retained `instrumentation.patch` and `source.patch` must match exactly.
Previously, `callUnless` instrumentation clobbered condition flags before the
branch, forcing extra collections. Those earlier diagnostic counts cannot
establish allocator or GC costs. Normal binaries were unaffected.
The corrected job runs
all workloads in order A B B A on **one** GitHub-hosted Linux runner, with five
normal samples per runtime/workload/block plus retained warmups and separate
instrumented runs. No GC stress is enabled for performance measurements.
`node bench/promise-compare.mjs work/promise-comparison` verifies identical
drivers, workloads, versions, lockfiles and sample counts;
it writes `comparison.json` (median/min/max, RSS and separate timer phases)
and `comparison.md`, including regressions and before/after/difference values
for allocation and dispatch counters. Missing counter entries mean zero calls.
Counters may change as internal allocations or dispatch are optimized; the
Node-oracle semantic tests enforce observable identity, ordering and settlement.
It fails unless the original
100,000-link chain improves in both blocks. Both Node control runs and all raw
outputs, diagnostic counts, source patches and metadata remain in the
`promise-comparison-linux` artifact. Smoke reports can exercise the comparator
but cannot produce a performance conclusion. See the
[scoped report](../docs/promise-performance.md) for current evidence and limits.
The retained local reports describe earlier experiments. The report also records
the paired results for the current method-site candidate and the dedicated
Windows and Linux checks. #721 closes after the integrated checks pass and the
pull request merges.

The full driver requires `CI=true` on Linux with GNU `/usr/bin/time`. It runs
the **unchanged** `10_async.js` at `SCALE=0.1`: 100,000 `.then()` links followed
by 1,000 timers, with expected `check=101000`. `promise1M` retains the historical
field name but measures the 100,000-link Promise phase here. `timeout10k` is
the separate timer phase; never attribute whole-process wall time or timer
time to Promise throughput. Process RSS covers both phases and startup.

The await loop and rejection chain each have 100,000 iterations, without timers.
The 64-reaction probes compare settled/pending promises, throwing `then`
getters/bodies and foreign species capabilities. Each generated workload runs with context tracking inactive and
with `AsyncLocalStorage.enterWith` active; callbacks verify their store.
Startup/module initialization and context setup precede the Promise phase clock.
Both generated variants compile as modules; the unchanged original chain stays
context-free and compiles as a script. Local smoke sizes are 8 loop
iterations and 4 probes (the original's timer count rounds to zero, but it still
executes its first timer). Do not compare these smoke timings with full runs.

Each workload runs under Node and Nona on the same machine, with one retained
warmup per runtime, then every elapsed sample and GNU time peak RSS in MiB.
`report.json` records machine/OS/CPU/memory, runtime versions, full source SHA,
dirty status, workload and executable SHA-256, checked output, compiler results,
and hosted run identity. Per-process JSON files retain stdout/stderr, return
code/signal, wall time and RSS. An unavailable RSS is `null`, never zero.
`source.patch`, generated workloads and `protocol.md` retain local modifications
and protocol; published comparisons must use clean, exact source commits.
The workflow uploads the entire directory, including binaries and raw counts,
even after failure. A failed build/check/accounting identity fails the driver;
inspect `report.error` and retained samples before using any result.
Compiler disk caching is disabled and subprocess temporary files stay in the
output directory. Compiler build times are diagnostic, separate from execution.

Normal builds supply elapsed/RSS samples. A separate `--call-stats` build runs
once per workload and retains the **complete** stderr table. Its timing/RSS are
diagnostic overhead and never pooled with the normal samples. Existing `rt.*`
counts describe allocator/generator/property/dispatch calls. New `event.promise.*`
counters distinguish sites that call counts alone cannot classify:

| Counter                                                      | Interpretation                                                                                                                                            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allocation.standalone`                                      | Native Promise objects created outside reaction allocation                                                                                                |
| `allocation.reactionTotal`                                   | Every reaction carrier allocation, visible or hidden                                                                                                      |
| `allocation.derivedReaction`                                 | Carriers that are themselves observable derived promises                                                                                                  |
| `resolving.function`, `.cell`, `.array`                      | Two resolving closures, their shared already-resolved cell, and their argument array per successful resolving-pair construction                           |
| `capability.record`, `.function`, `.cell`                    | Capability record, executor closure and captured resolve/reject cells; includes combinators using the native constructor and species/foreign constructors |
| `continuation.function`, `.cell`                             | Async-function step closure, lazily created resume callbacks and captured bookkeeping cells; not the coroutine or its result objects                      |
| `awaitValue`, `runCapturedUnary`                             | Await registrations and context scope dispatches; neither is an allocation count                                                                          |
| `queue.pendingAppend`, `.readyAppend`, `.splice`, `.dequeue` | Pending-list insertions, direct ready insertions, batch moves on settlement, and actual ready removals                                                    |
| `delivery.native`                                            | Reactions whose handler/pass-through ran natively, including an object result handed back for assimilation                                                |
| `handoff.prelude`, `.objectResult`                           | All returns of a job to the prelude, and the subset whose native handler already ran                                                                      |

Hidden carriers are `reactionTotal - derivedReaction`; do not add derived
promises to the total again. Capability records are separate from their
Promise/hidden carrier allocations. For the foreign-species regression one
capability record and one hidden reaction are counted separately. Total heap
allocation calls include these events, so do not sum `rt.alloc` and site counts.
Bookkeeping counters count logical allocation sites, not allocator backing
blocks, closure environments, coroutine objects or bytes; retain the full
runtime table for those costs. These diagnostics do not assert an ECMAScript
allocation guarantee. Queue splices count batches, not jobs; a node can enter a
pending list and later move ready without a second carrier allocation.
For these workloads `dequeue = native + preludeHandoffs - objectResultHandoffs`:
the subtraction prevents counting a native handler and its assimilation handoff
as two deliveries. Counts cover the whole process, not only the phase clock.

Only `--call-stats` emits event counter instructions/data; normal builds create
no diagnostic objects, functions or prelude globals. The native event sites are
in `src/runtime/promise-native.ts`; prelude allocation-site classification is in
`src/backend/x64/operations.ts` and must be reviewed if these helpers change.
`tests/call-stats.test.ts` checks the categories and uninstrumented output.

For a bounded instruction attribution on hosted Linux with QEMU/binutils:

```sh
node scripts/profile-runtime.mjs bench/10_async.js --scale 0.000008 --group --json work/promise-profile.json
```

Retain that JSON and tool versions alongside the baseline, label it diagnostic,
and never compare QEMU elapsed time with native measurements. It profiles the
whole process including timers. Use a generated context-free await/rejection
workload for Promise-only instruction attribution; keep it small since traces
are large. Profiling is optional and runs separately from timing.

The hosted validation job runs focused tests sequentially with GC stress enabled
and skips the existing unbounded 100,000/200,000-chain tests and long-chain test.
It runs the pinned Promise Test262 directory with the existing `check.yml`
exclusions verbatim, then `built-ins/Promise/any` separately (retaining the
constructor/realm exclusions). Keyed combinators, `try` and `withResolvers`
remain excluded from this gate. Async/raw/negative harness limitations still
appear as skips in reports. `TEST262_GC_STRESS=1` opts script **and** module
compilation into GC stress and records it in report/progress metadata; default
is off. No full groups or long baselines run on the owner's PC.

The bounded Node-oracle traces cover immediate results versus deferred reaction
delivery, nested thenables and repeated settlement, rejection/finally/species,
Promise identity, nextTick/nested microtasks/timers and asynchronous storage.
The storage trace starts in a timer callback so Node's ESM evaluation microtask
does not change the entry boundary; ESM startup ordering itself is not claimed.
Promise.any rejects inputs out of order while checking input-ordered errors.
The finalization trace checks that cleanup cannot interrupt synchronous JS and
makes no assertion about cleanup by a deadline. Hook comparisons use the
[documented host boundaries](../docs/host-apis.md): automatic Node Promise
resource hooks are outside Nona's contract. A timing improvement claim requires
successful paired same-machine baseline/candidate measurements and hosted
artifact links; local smoke results establish accounting only.

## The report (`report.mjs`)

The opt-in [string profiling experiment](../docs/string-profiling-714.md) (#714)
separates Lodash helpers and Marked lexing/prebuilt-token rendering, retains the
unchanged originals and plain-string `replaceAll`, and compares complete values
with Node. Its [scoped branch-push workflow](../.github/workflows/string-profile.yml) runs
the pinned baseline, candidate and Node 26.9.0 on one hosted Linux x64 runner at `SCALE=1`,
with one process warm-up and ten samples. Artifacts retain medians/spread, RSS,
checksums, full receipts, separate native/source counters and QEMU profiles for
both compilers. The comparison records RSS/allocation deltas and tests the 10×
target against the unchanged original Lodash strings phase.
Hosted measurements and measured priorities await publication of the push trigger; the
focused report documents the evidence gap, source/library pins and raw links.

```sh
# Hosted only, after building the pinned baseline in ../baseline:
node bench/real/fetch.mjs
node scripts/string-profile.mjs --baseline-root ../baseline --out work/string-profile --runs 10
# Targeted local validation, after npm run build:
node --test --test-concurrency=1 dist/tests/string-profile.test.js dist/tests/suites.test.js
```

```
npm run build
node bench/real/fetch.mjs      # acorn, marked, lodash, prettier (pinned versions)
node bench/awfy/fetch.mjs      # Are-We-Fast-Yet JavaScript benchmarks (pinned commit)
node bench/report.mjs [--suite startup,corpus,micro,real,awfy,game,profile] [--runs 10] [--scale 0.1] [--runtimes node,deno,bun,nona] [--only 05,06] [--out bench/results]
```

`report.mjs` regenerates every table of the current `PERFORMANCE.md` section: it builds each program with `dist/cli.js`, runs it `--runs` times per runtime after one untimed warm-up run, and prints Markdown tables with the median and the interquartile range, the Nona/Node ratio (≈ marks ratios within ×1.5, the noise of a shared machine) and a summary with the geometric mean per category. Raw runs go to `bench/results/<suite>.json` (git-ignored), the tables to `bench/results/<suite>.md`.

- `startup`: hello world and `startup/lodash-hello.mjs` with [hyperfine](https://github.com/sharkdp/hyperfine) when installed (30 runs after 5 warm-ups, `--startup-runs`), executable size, build time (median of 3 builds) and peak RSS; `bun build --compile` when Bun is installed.
- `corpus`: ten programs of [`programs/`](../programs/), whole-process time.
- `micro`: the `05_*`–`18_*` scripts (per-phase timings from the scripts' JSON lines; labels and categories in `lib/metrics.mjs`).
- `real`: `real/*.mjs|js` (acorn, marked, lodash, Prettier, the `log-scan` case of #387–#389 and a 20 MB JSON file); `--real-scale` sets their SCALE (default 1).
- `awfy`: the 14 Are-We-Fast-Yet benchmarks through `awfy/awfy.js`, `--iterations` (default 10) timed iterations per process with the suite's standard inner-iteration counts; first iteration and steady state (median of iterations 4–n) are reported, with the per-iteration warm-up curve.
- `game`: the nine programs of `game/` with their sizes in `report.mjs`, whole-process time and md5 of stdout compared between runtimes; `fasta` output (N = 250 000) is generated once into `build/`.
- `profile`: instruction counts and routine profiles of selected cases, Nona under QEMU (`scripts/profile-runtime.mjs`) and Node.js under callgrind (Linux x64; needs `qemu-x86_64`, `objdump` and `valgrind`).
- `compiler` (opt-in): `node bench/report.mjs --suite compiler --compiler-config work/compiler/config.json --out work/compiler/report`. Prepare matching compilers and inputs with [the dedicated hosted workflow](../.github/workflows/compiler-benchmark.yml); the runner rejects reused result directories. This suite reports every build attempt and execution check separately, contributes no runtime ratios, and is excluded from the seven default suites.

Every program prints or produces something that is compared between runtimes (the `check` value of the scripts' JSON line, the verified result of the Are-We-Fast-Yet harness, the md5 of stdout for whole programs); a mismatch or a program Nona cannot build is listed under the table, never dropped.

Third-party code is not kept in the repository: `real/fetch.mjs` unpacks pinned npm packages into `real/vendor/`, `awfy/fetch.mjs` makes a sparse, shallow clone of [smarr/are-we-fast-yet](https://github.com/smarr/are-we-fast-yet) at a pinned commit into `awfy/vendor/` together with its `LICENSE.md` (MIT for the SOM-derived benchmarks, Sun's terms for Richards and DeltaBlue, Apache 2.0 for Havlak). The `game/` programs were written for this repository after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) and are MIT like the rest of Nona; their outputs match the game's expected outputs for the sizes it publishes (n-body 1000, fannkuch-redux 7, spectral-norm 100, binary-trees 10, k-nucleotide and regex-redux on fasta 1000). N and INPUT come from the environment because Nona's `process.argv` has no script path.

## Constructor capacity

Use [constructor-capacity.mjs](constructor-capacity.mjs) for
[#747](https://github.com/nona-friends/nona/issues/747). Run from the root on
Linux x64 with GNU time or Windows x64 with CPython 3 on PATH as `python`.

```sh
npm run build
node bench/real/fetch.mjs
node bench/constructor-capacity.mjs --smoke
node bench/constructor-capacity.mjs --paired --smoke
node bench/constructor-capacity.mjs --paired # full comparison on hosted runners only
```

Use `--synthetic` to skip Acorn and the fetch step, or `--acorn` to run only
the application. Each invocation prints a fresh directory under `bench/results`.
Keep `report.json`, the emitted sources, binaries, raw streams and RSS files
together. Compare clean builds at recorded commits with the same target,
driver, pinned module, adaptive read cache and other layout options. Repeat
both measurements if the shared shape layout changes.

Set `NONA_CONSTRUCTOR_CAPACITY` to `current` (default) or `repeated` before
invoking the runner. The report records the compiler policy and shape
threshold under `constructorCapacity`. Leave `NONA_CONSTRUCTOR_SHAPE_LIMIT`
unset for comparisons. See the [growth and metadata limits](../docs/object-model.md#experimental-constructor-capacity).
In paired mode the driver sets the policy per build, records both options
under `builds` and requires the complete matrix. It writes `comparison.md`
and `comparison.json` alongside the raw report. Smoke uses one pair.

Each case runs serially in a fresh process per build and trial. Synthetic
cases retain 100,000 instances plus a 10,000-instance tail. The two widths
are 4 and 24 named fields. Fixed-width and alternating sequences continue
through the tail. The inherited case alternates on a derived class whose
base constructor sets the first two fields. Single outliers occur at position
1 or 100,000. The rare case widens every thousandth instance through 100,000.
All three outlier cases end with a narrow tail. Each sequence starts cold,
after eight narrow then eight wide allocations, and in the opposite warm-up
order. The warm-up objects fall out of scope. A checksum reads every retained
object's payload and last optional field after timing.

Three builds separate the measurements. The driver clears `NONA_SHAPE_STATS`
before every compilation so shape counters cannot accumulate across builds
or affect timed binaries.

- **Census.** With `NONA_MEMORY_DIAGNOSTICS=1`, mode 6 of
  `__nonaMemoryDiagnostic` collects before and after the cohort. The report
  keeps both snapshots, including counts by inline capacity and property
  count, and the changes in scalar counters. Only reachable private-root
  shaped instances and their current lists enter the managed storage total.
  Literals, materialized dictionaries, the retaining array and field referents
  are outside that total. Divide the change in object plus list bytes by the
  change in live instances. These are actual allocator classes including
  the 40-byte heap header and the 72-byte object or 8-byte list header.
  Unused slots (16 bytes each) are already included. Allocation traffic
  includes dead objects and replaced lists. Reallocations exclude initial
  lists. Promotions count successor installations. Report process-wide
  shape and current transition table requests separately, including roots
  and literal shapes but excluding freed tables, key strings, instrumentation
  prefixes and OS heap overhead. Include warm-up metadata from the absolute
  snapshots when comparing total footprints.
- **Cache.** Enable only `propertyCache.diagnostics`. Sum the existing
  `reads` and `misses` exit counters across payload sites for the synthetic
  program (including warm-up and the final liveness read) and across all
  reported sites for Acorn. Keep this run free of census collections.
- **Production.** Both diagnostics are off. Record seven fresh trials for
  a single policy or twelve pairs in alternating order for a comparison.
  Use medians of instances per second (including the loop and array push)
  or parses per second, and whole-process peak resident bytes from GNU time
  or the Windows peak working set. Report the individual samples as well.

[Acorn 8.18.0](real/acorn.mjs) parses its own source. The census retains the
first tree and measures it before enumeration can materialize properties.
The change includes all other surviving constructor objects from that parse.
Cache and production use the unmodified fixture. Node counts 32,757 nodes.
Throughput covers the following ten parses and peak memory covers the entire
process.

### Unchanged-policy smoke baseline

Measured 2026-12-20 UTC on Windows x64 10.0.26300, Ryzen 9 9950X3D, Node
26.9.0, base `4fdcedcc` with this instrumentation. Smoke uses 1,000 plus
100 instances, one production trial and one timed Acorn parse. The rare
and wide-last sequences therefore coincide. These short timings verify the
protocol only. Policy selection needs repeated hosted measurements.

Cold results below give managed bytes per additional instance, total unused
inline slots, retained list bytes, new shapes, payload misses out of 1,101
reads, millions of instances per second and peak working set in MiB.

| Case        | B/instance | Unused | List B | Shapes | Misses |  M/s |  MiB |
| ----------- | ---------: | -----: | -----: | -----: | -----: | ---: | ---: |
| Narrow      |     176.00 |      0 |      0 |      5 |      2 | 5.68 | 7.80 |
| Wide        |     498.24 |      0 |   5824 |    525 |     22 | 2.41 | 7.73 |
| Wide first  |     192.49 |   1099 |    560 |     30 |      3 | 5.26 | 7.36 |
| Wide last   |     177.96 |    100 |    560 |     30 |      4 | 5.69 | 7.33 |
| Rare        |     177.96 |    100 |    560 |     30 |      4 | 5.33 | 7.32 |
| Alternating |     495.48 |  10810 |   5824 |    525 |     42 | 2.63 | 7.71 |
| Inherited   |     495.48 |  10810 |   5824 |    525 |     42 | 1.98 | 7.78 |

One cold outlier promoted the root from four to five slots. Its four list
allocations totaled 1,152 bytes, with three replacements and 12 unused
slots in the surviving list. Its 30 shapes cost 2,880 bytes. Either warm-up
order left the fixed narrow cohort at 304 bytes per instance with eight
unused slots each. The narrow-first order created four additional shapes
during measurement and the wide-first order created zero.

Acorn added 108,108 live shaped instances at 204.50 bytes each, 278,694
unused inline slots, 672 list bytes (11 unused slots), 264 shapes (25,344
bytes) and 1,032 transition table bytes. It allocated 158,673 instances and
14 lists, replaced five lists and promoted nine roots. The cache run saw
2,312,799 misses in 16,262,689 reads. Production measured 2.82 parses/s
and 72.87 MiB peak working set.

## JSON.parse repeated layouts (#736, opt-in)

Use the #718 runner's `--parse-layouts` mode. The comparison baseline is the
**step 1 commit** adding the parser diagnostics and this runner, before any
sequence reuse. Its parent `4fdcedcce9a754920ad0d3e57cdf78fd38fe359e` has the
same production parser and 64-entry key cache but lacks the parser counters.
Retain the step 1 SHA and its raw artifacts before measuring step 2. Build both
clean revisions with `npm ci` and `npm run build` in their own checkouts.
Use one tooling revision for both runs and put the baseline checkout under
`work/layout-before` on the hosted runner.

```sh
# Local correctness only, one sample per build and layout
node --test --test-concurrency=1 bench/json-memory.test.mjs
node bench/json-memory.mjs --parse-layouts --smoke --out work/layout-smoke

# GitHub-hosted Linux x64 only, sequentially on the same machine
node bench/json-memory.mjs --parse-layouts --compiler-root work/layout-before --out work/layout-baseline
node bench/json-memory.mjs --parse-layouts --out work/layout-candidate
node bench/json-parse-layout-report.mjs work/layout-baseline work/layout-candidate
```

The [JSON memory workflow](../.github/workflows/json-memory.yml) runs this
pair on pull requests from the issue-736 branch. It checks out the step 1
baseline `2aef697f7ab0bcde2d1e6bb0bea98dd311172288`, retains both sets of raw
measurements in the `json-layouts` artifact and writes the comparison to the
job summary. The report checks the runner, tooling and fixture identities
and rejects either directory if it contains `failure.json`. In both directories
it checks `samples.json` for the expected count and order by fixture, build
mode and run. Throughput, peak RSS and all diagnostic counter medians in
`summary.json` must match those samples.

The workflow also compares production against the PR's exact base commit.
This separates the branch changes from unrelated changes since step 1.
Build the clean PR base in `work/layout-base` with the same Node version,
`npm ci` and `npm run build`. Append `--layout-base "$LAYOUT_BASE_SHA"`
to the candidate measurement and pass the same full SHA as the third
argument to the report. The base compiles the candidate's uninstrumented
program with a separate cache. It does not need the step 1 parser counters.

Each fixture starts with the base, then the candidate. The order reverses
for each successive pair of cold processes. Both builds must match Node
and pass separate untimed round trips. The report reuses the candidate's
production samples, checks them against `base-pairs.json` and shows both
the ratio of throughput medians and the median of the ten paired ratios.
`base-binary.json` records both commits and the program and base binary
hashes. A local `--smoke` run uses one pair per layout for correctness only.

### Layout comparison on Linux x64 (2026-12-22 UTC)

[Run 51115932381](https://github.com/nona-friends/nona/actions/runs/51115932381)
compared `2aef697f7ab0bcde2d1e6bb0bea98dd311172288` with
`fb7aea5203d459311b900cd53171667dc8c816a2` on the same hosted Intel Xeon
6975P-C runner. The [raw artifact](https://github.com/nona-friends/nona/actions/runs/51115932381/artifacts/17572342203)
contains both clean source identities, matching driver and fixture hashes,
the Node references and 480 measured cold processes. Separate verification
runs are excluded. Each median uses ten samples. Sizes are decimal MB targets.
Arrows show baseline → candidate, with candidate/baseline ratios in parentheses.

**Production.** Parsing throughput rose by 46–63% on one repeated layout
and 44–57% on two alternating layouts. With 1,024 layouts it fell by 2–4%.
At 100 MB the polymorphic ranges did not overlap. Every prediction missed
in that workload, leaving the ordinary transition count unchanged.
The measurements include the cost of failed predictions but do not
isolate it from other compiler changes.
The whole-process peak RSS medians provide no evidence of a memory saving.

| Layout and MB   |                     MB/s |           Peak RSS (MiB) |      Min–max MB/s |
| --------------- | -----------------------: | -----------------------: | ----------------: |
| homogeneous 1   | 192.02 → 313.24 (1.631×) |   12.52 → 12.53 (1.001×) | 178–195 → 294–316 |
| homogeneous 10  | 159.92 → 235.40 (1.472×) |   52.75 → 52.77 (1.000×) | 153–162 → 228–245 |
| homogeneous 20  | 156.96 → 230.45 (1.468×) |   99.72 → 99.73 (1.000×) | 156–159 → 226–236 |
| homogeneous 100 | 154.76 → 225.80 (1.459×) | 472.59 → 472.60 (1.000×) | 154–156 → 225–227 |
| alternating 1   | 189.53 → 297.20 (1.568×) |   12.39 → 12.53 (1.011×) | 184–193 → 281–306 |
| alternating 10  | 155.88 → 236.86 (1.520×) |   52.75 → 52.77 (1.000×) | 141–158 → 232–239 |
| alternating 20  | 154.80 → 225.14 (1.454×) |   99.72 → 99.73 (1.000×) | 154–157 → 223–229 |
| alternating 100 | 153.04 → 220.47 (1.441×) | 472.59 → 472.60 (1.000×) | 152–154 → 219–222 |
| polymorphic 1   | 156.22 → 151.94 (0.973×) |   13.14 → 13.16 (1.001×) | 146–159 → 147–155 |
| polymorphic 10  | 138.35 → 135.43 (0.979×) |   53.42 → 53.44 (1.000×) | 137–139 → 133–138 |
| polymorphic 20  | 136.08 → 133.62 (0.982×) | 100.39 → 100.41 (1.000×) | 134–138 → 133–134 |
| polymorphic 100 | 135.61 → 129.85 (0.958×) | 473.26 → 473.27 (1.000×) | 134–136 → 129–131 |

**Diagnostic builds.** These times include instrumentation. Native allocation
counts matched between revisions in every pair. At 100 MB both repeating
layouts saved eight managed allocations and 96 requested bytes each.
The throughput gains coincide with avoided key and shape work, with little
change to the allocation totals.

| Layout and MB   |                     MB/s |           Peak RSS (MiB) | Managed allocations | Native allocations |         Managed bytes |
| --------------- | -----------------------: | -----------------------: | ------------------: | -----------------: | --------------------: |
| homogeneous 1   | 202.38 → 321.66 (1.589×) |   12.54 → 12.54 (1.001×) |       18875 → 18875 |                 24 |     1962232 → 1962232 |
| homogeneous 10  | 165.40 → 244.37 (1.477×) |   52.77 → 52.78 (1.000×) |     188695 → 188687 |                 29 |   19622776 → 19622680 |
| homogeneous 20  | 162.48 → 235.39 (1.449×) |   99.74 → 99.75 (1.000×) |     377375 → 377367 |                 30 |   39245496 → 39245400 |
| homogeneous 100 | 159.57 → 231.69 (1.452×) | 472.61 → 472.61 (1.000×) |   1886809 → 1886801 |                 33 | 196226632 → 196226536 |
| alternating 1   | 194.50 → 315.70 (1.623×) |   12.54 → 12.54 (1.001×) |       18875 → 18875 |                 32 |     1962232 → 1962232 |
| alternating 10  | 160.20 → 250.31 (1.563×) |   52.77 → 52.78 (1.000×) |     188695 → 188687 |                 37 |   19622776 → 19622680 |
| alternating 20  | 157.56 → 239.88 (1.522×) |   99.74 → 99.74 (1.000×) |     377375 → 377367 |                 38 |   39245496 → 39245400 |
| alternating 100 | 156.72 → 230.94 (1.474×) | 472.61 → 472.61 (1.000×) |   1886809 → 1886801 |                 41 | 196226632 → 196226536 |
| polymorphic 1   | 156.30 → 158.98 (1.017×) |   13.16 → 13.17 (1.001×) |       18875 → 18875 |               5536 |     1962232 → 1962232 |
| polymorphic 10  | 138.87 → 141.73 (1.021×) |   53.44 → 53.45 (1.000×) |     188695 → 188695 |               5541 |   19622776 → 19622776 |
| polymorphic 20  | 136.71 → 136.65 (1.000×) | 100.41 → 100.42 (1.000×) |     377375 → 377375 |               5542 |   39245496 → 39245496 |
| polymorphic 100 | 136.40 → 135.93 (0.997×) | 473.28 → 473.29 (1.000×) |   1886809 → 1886809 |               5545 | 196226632 → 196226632 |

The baseline recorded zero predictions, matched keys, mismatches and reused
transitions. Neither build bypassed the key cache for an ordinary key lookup.
A predicted key avoids that lookup entirely. The middle column counts
candidate sequence predictions, individual keys matched and sequence
mismatches, in that order. No forced collection was requested during these
timings. GC-stress and Test262 checks remain separate.

| Layout and MB   |         Cache hits / misses | Predictions / keys / mismatches | Baseline ordinary → candidate ordinary / reused |
| --------------- | --------------------------: | ------------------------------: | ----------------------------------------------: |
| homogeneous 1   |           75456 / 8 → 0 / 8 |                9432 / 75456 / 0 |                               75464 → 8 / 75456 |
| homogeneous 10  |         754696 / 16 → 0 / 8 |              94338 / 754704 / 0 |                             754712 → 8 / 754704 |
| homogeneous 20  |        1509416 / 16 → 0 / 8 |            188678 / 1509424 / 0 |                           1509432 → 8 / 1509424 |
| homogeneous 100 |        7547152 / 16 → 0 / 8 |            943395 / 7547160 / 0 |                           7547168 → 8 / 7547160 |
| alternating 1   |           75456 / 8 → 8 / 8 |                9431 / 75448 / 0 |                              75464 → 16 / 75448 |
| alternating 10  |         754696 / 16 → 8 / 8 |              94337 / 754696 / 0 |                            754712 → 16 / 754696 |
| alternating 20  |        1509416 / 16 → 8 / 8 |            188677 / 1509416 / 0 |                          1509432 → 16 / 1509416 |
| alternating 100 |        7547152 / 16 → 8 / 8 |            943394 / 7547152 / 0 |                          7547168 → 16 / 7547152 |
| polymorphic 1   |       75456 / 8 → 75456 / 8 |                 9431 / 0 / 9431 |                               75464 → 75464 / 0 |
| polymorphic 10  |   754696 / 16 → 754696 / 16 |               94337 / 0 / 94337 |                             754712 → 754712 / 0 |
| polymorphic 20  | 1509416 / 16 → 1509416 / 16 |             188677 / 0 / 188677 |                           1509432 → 1509432 / 0 |
| polymorphic 100 | 7547152 / 16 → 7547152 / 16 |             943394 / 0 / 943394 |                           7547168 → 7547168 / 0 |

### Reading the layout reports

Each input is a compact ASCII array just under 1, 10, 20 or 100 decimal MB
(16 KiB in smoke). Every row contributes 106 bytes including its separator.
The eight fixed keys `k0` through `k7` have distinct key-cache indices and the
same seven-digit integer values per row in all three fixtures. Homogeneous
arrays use one order, alternating arrays swap the first two keys every other
row, and highly polymorphic arrays cycle through 1,024 permutations. This
varies sequence predictability independently of individual key locality.
Smoke uses only the first 154 rows.

Each sample starts a fresh process, reads the file, and times one parse with
`performance.now()`. There is no prior stringify, warm-up or forced collection.
Every sample checks length and a sparse checksum against Node. Separate Node
and native verification processes also require exact reserialization of the
entire input, including key order. Verification runs are excluded from medians.
Compare `fixtures.json` hashes, `identity.json` compiler commits, tooling hashes,
machine details and clean status before pairing results. Retain both output
directories, including generated sources, binaries, build logs and raw runs.

For each size and layout, compare the medians of ten samples in `summary.json`
and inspect `samples.json` for outliers. Report production parse throughput
(input bytes per second) and whole-process peak RSS (GNU time maximum RSS in
KiB converted to bytes, including startup, file read and checksum). Windows
smoke reports null RSS. Production has no allocation counters. Compare managed
and native allocation counts and requested managed bytes in the separate
diagnostic runs, which bracket the timed parse and timer calls with snapshots.
Keep diagnostic throughput and RSS separate because instrumentation changes
both. Report candidate/baseline ratios within each mode and the raw
[parser counters](../docs/runtime-memory.md#private-json-memory-diagnostics).
The baseline should have zero predictions, matched keys, mismatches and reused
transitions. Ordinary transitions still include following existing shape edges.

## JSON memory attribution (#718, opt-in)

The [focused acceptance record](../docs/issue-718-json-memory.md) identifies
the before/after revisions, source identities, local checks and outstanding
hosted evidence. The 400 MiB target has not been demonstrated.

The workflow now runs on #718 PR events as well as manual dispatch. A new
workflow cannot be manually dispatched before it exists on the default branch;
the 2026-12-16 attempt returned HTTP 404 and started no job. After the harness
opens the PR, both compiler revisions run **sequentially in one hosted job**.
The before compiler is pinned to `ef9583026ca2e8d3a7711ebc92959e4f84ad934b`,
with diagnostics compiled out of production. The after compiler is the exact PR
head, using its production defaults. Both use the current measurement tooling.
The runner accepts only the current diagnostic layout or the exact 29 fields
in the [recorded baseline](../docs/evidence/json-buffers-step2-smoke.json),
in order. Each pass sizes and decodes snapshots using that compiler's fields,
so the baseline omits the eight newer number counters.

```
# Hosted workflow: work/json-before is an independent checkout of the pinned SHA.
node bench/json-memory.mjs --compiler-root work/json-before --out work/json-acceptance/before
node bench/json-memory.mjs --out work/json-acceptance/after
node bench/json-buffers.mjs --out work/json-acceptance/buffers
node bench/json-memory-report.mjs --before work/json-acceptance/before --after work/json-acceptance/after --buffers work/json-acceptance/buffers --out work/json-acceptance/report
```

The paired reducer rejects mismatched hosts, fixtures, tooling, runtime versions,
dirty compilers, missing/duplicate samples and differing outputs. CPU usage
counters/current MHz may change between sequential passes. Output paths must be
fresh and inside this checkout. The compiler root must itself be a Git checkout;
an unversioned copy must not inherit the parent checkout's commit identity.

There are ten separate event passes per revision to report median generation
and file-write throughput; label these **diagnostic**, while the unchanged
fixture's stringify/read/parse/pretty timings come from the ten production
passes. `11_json.mjs` runs at scale 0.1. A separate tiny-document control runs
50,000 stringify and parse operations per fresh process. Smoke uses one process,
ten records and ten tiny-document operations and cannot establish throughput.

The verification pass writes full generated/parsed/compact/read/pretty outputs,
compares every byte with Node and retains UTF-8 lengths and SHA-256 in
`verification.json`; it no longer relies solely on 32-bit hashes for full-value
comparison. Verification is separate from timing/RSS. Child status, raw
stdout/stderr, partial RSS/markers, build logs and already-completed samples
survive subsequent failures. The buffer runner retains each run's RSS file.

Artifacts are `json-acceptance-linux-<head-sha>-<attempt>` and the sequential
`json-regressions-<os>-<head-sha>-<attempt>` uploads. Their reports do not imply
that hosted regressions or the separate required full PR checks passed. Add and
verify `full-ci`/`gc-stress` labels before the relevant CI-triggering push.

```sh
npm run build
node --test --test-concurrency=1 bench/json-memory.test.mjs dist/tests/json-memory.test.js
node bench/json-memory.mjs --smoke --out work/json-memory-smoke
# GitHub-hosted Linux x64 only, at SCALE=1:
node bench/json-memory.mjs --out work/json-memory-baseline
```

The [json-memory workflow](../.github/workflows/json-memory.yml) retains paired
baseline and diagnostic evidence as an artifact for 90 days. It runs commands
sequentially, then JSON regressions on hosted Linux and Windows. A non-Markdown
push to `nona/issue-718` starts it before a PR exists; PR updates also activate it,
and both events share a branch concurrency group. Manual dispatch is available
only once the workflow exists on the default branch. Verify the run's exact head
SHA after the harness publishes; a successful publication alone is not evidence.
The local smoke uses ten records (`SCALE=0.0001`), one production process per
installed runtime, and is a correctness check only. Full runs are refused on the
owner's PC. Output directories must be new and inside the checkout.

The runner first compiles the **unchanged** `real/json-big.mjs` with diagnostics
disabled. It runs ten fresh processes per installed runtime, without warm-ups,
at `SCALE=1`, before running any diagnostic variant. Nona and Node are required;
the paired hosted workflow installs Node and records any other runtimes present.
GNU time records each process's whole-process peak RSS in KiB, converted to bytes
in `baseline.json`; the summary
uses the mean of the middle two peaks for ten runs. `stdout.txt` retains the
fixture's original stringify/read/parse/pretty timings and checksum. Every run
must match Node's checksum, UTF-16 text length and SHA-256 of the UTF-8 file.
The fixture itself is hashed before and after the experiment. No fixture edits
or independent-process high-water-mark subtraction are used for attribution.

`identity.json` records the source commit, dirty status, relevant source hashes,
fixture hash, OS/kernel, CPU list, RAM and actual installed runtime versions.
The artifact includes the production binary and its hash, compiler logs,
derived sources, source patch, protocol, individual RSS peaks, raw diagnostic
stderr/markers, RSS samples and summary JSON. A dirty smoke checkout is never a
published performance baseline. Preserve the artifact URL and measured commit
in the issue before a later optimization; download the evidence before expiry.

The runner derives variants by inserting checked phase markers, leaving every
fixture statement and declaration intact. It adds no wrapper scope, assignments
to fixture bindings, forced references after their original last use, or fixture
cleanup. Generation, stringify, file write, file read, parse and pretty printing
have begin/end markers and elapsed times. Root arguments occur only immediately
after the corresponding result is created, before its next original use. The
events variant passes no graph references. Markers and counter snapshots have
overhead and introduce safepoints: **only the untouched production passes are
production RSS/throughput measurements**. Diagnostic timing is reported separately.
Generation and write timings are diagnostic-only; the original fixture does not
time them. Do not present them as uninstrumented throughput. Divide file bytes by
the corresponding elapsed seconds for file throughput; do not treat UTF-16
`text.length` as UTF-8 byte length.

Four separate passes keep perturbations visible:

| Pass      | Evidence                                                                                                                                                       | Perturbation                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `events`  | Current RSS polled externally every 5 ms, same-process phase timestamps, allocation-event peaks inside synchronous calls, builder growth/copy/overlap counters | Private native counters, allocation prefixes and marker logging                              |
| `census`  | Reversible traversal of each newly created generated/parsed graph or output string                                                                             | Native scratch proportional to allocated block count; excluded from the event pass           |
| `collect` | Full-root reachability at boundaries, newly unreachable requested/rounded managed storage, remaining caches                                                    | Explicit collections change GC scheduling; never use its peaks/timing as production evidence |
| `verify`  | FNV-1a hashes over UTF-16 code units of generated, parsed and output values, compared to Node                                                                  | Additional serialization/hashing; excluded from peak attribution                             |

The `verify` pass serializes generated and parsed graphs in full; their bytes and hashes
must also match the compact string and file-read hashes. Pretty output has its
own cross-runtime hash. The separate JSON regression files cover Unicode,
surrogates, escapes, numeric edges, replacers, revivers, indentation and thrown
errors under GC stress. The fixture's own checksum and UTF-8 SHA-256 remain the
primary unchanged-workload checks. Diagnostic mode does not fix buffer retention
on exception paths.

### Interpreting the storage counters

Compile with `NONA_MEMORY_DIAGNOSTICS=1` **only** for diagnostics. Normal builds
emit no hooks, counters, allocation prefixes or private global. Instrumented
builds expose `__nonaMemoryDiagnostic`; this is an unstable, trusted benchmark
interface for Linux x64 and Windows x64, not a host API. Its binary field order
is defined in `src/runtime/memory-diagnostics.ts`.

- `managedAccounted` is the allocator's `liveBytes`, **not reachability**.
  `managedRequestedTotal` is cumulative requested payload bytes allocated in the
  phase, not current storage. `managedAllocations` counts allocation events.
- `allocatedRequested` and `allocatedRounded` scan current-epoch allocations:
  requested payload bytes, and payload + 40-byte header rounded to 16 bytes.
  These still include allocations whose last reference has died since the last
  GC. `staleUnsweptRequested` counts already unmarked chunk payloads awaiting
  lazy sweep, separate from those current-epoch allocations.
- In the **collection pass**, `unreachableRequested` and `unreachableRounded`
  compare identical accounting units immediately before and after one full-root
  collection in the same native call. No JS allocations intervene. They measure
  newly proven unreachable storage; they are not a difference of RSS peaks.
  The remaining allocated bytes are collector-reachable at that boundary,
  including program roots, globals and runtime roots. They are not all user data.
- In the **graph census pass**, `graphManaged` is rounded managed storage
  reachable from that one root, using the collector's actual tracing and
  allocation identity deduplication. `graphNative` adds exclusively owned dense
  element and property index tables. Inline elements share their object's cell
  and are not added again. `graphStrings` is a **subset** of `graphManaged`:
  managed flat string records reached through string Values and dictionary keys.
  Static image strings and globally retained shape/key tables are outside this
  root-owned lower bound. The census supports ordinary JSON data graphs,
  including cycles/sharing for tests, not weak collections, accessors, proxies,
  generators or arbitrary host objects. It restores epochs, marks, grey links
  and accounting before returning; it does not sweep or alter GC scheduling.
- `nativeRequested` counts outstanding runtime `HeapAlloc` requests (side tables,
  shapes, scratch and builders). The diagnostic allocator prepends 16 bytes per
  outstanding allocation; those prefixes and host allocator metadata are not
  included. `nativeAllocations` is cumulative, so multiplying it by 16 is **not**
  current overhead. OS heap caches after `HeapFree` remain an RSS residual.
  `nativePrefixBytes` records outstanding prefixes and `peakPrefixBytes` their
  size at the accounted peak. Census scratch is reported separately.
- `mapped`/`mappedPeak` count managed page mappings, including unused chunk cells,
  page rounding and cached large mappings; `largeCacheBytes` isolates the latter.
  Mappings overlap managed allocations and must not be added to managed bytes.
  Free/unswept chunk capacity stays mapped. RSS also includes image, stacks,
  committed native heap pages and OS bookkeeping; it need not equal requested
  capacity or mapped virtual memory. The runner makes no claim to partition
  the host allocator's inaccessible metadata/cache residual exactly.
- `builderCurrent` is a **subset** of native storage. `builderGrowths` counts
  native builder allocations (including initial reservations), `builderCopied`
  counts bytes recopied on growth, and `builderOldNewPeak` includes simultaneously
  outstanding old/new buffers across nested builders before freeing old storage.
  `finalCopied` counts output bytes copied into managed storage. The final copy
  is already in managed allocations; `builderFinalOverlapPeak` records coexistence
  of native builder storage and final managed payload. Do not add it again.
- `accountedPeak` records the maximum simultaneous managed accounting + requested
  native storage at allocation events. Its `peakManaged`, `peakNative` and
  `peakBuilder` describe **that same event**. This catches short synchronous
  growth/finish peaks that a 5 ms RSS poll can miss. RSS samples are lower bounds
  and timestamp/pipe/scheduler precision is finite; they are not event-exact RSS.

`fs-common.js` currently encodes strings before file writes; reads allocate a
size-hinted byte array, return a copied slice (or concatenation), then decode a
managed UTF-16 string. The file phases therefore include managed byte backing
stores and conversion outputs as well as native tables. Buffer backing stores
are already managed allocations: neither `memoryUsage().external` nor the file
size should be added to managed storage. JSON serialization uses native builder
capacity and then a managed UTF-16 copy. Parsing creates a separate object graph.

### Evidence and the live-storage limit

The initial Windows ten-record smoke matched Node and Nona: `bytes=2756`,
`check=7174`, UTF-8 SHA-256
`067c5c71d4b0e8e2663ae22cb377e2951326b9deee50cb7370abad686de32cfe`.
It observed six compact-string builder allocations, 7,124 growth-copy bytes and
13,704 simultaneous native/final payload bytes. The parsed root census measured
15,504 rounded managed bytes plus 2,040 owned native bytes, including 4,992 string
bytes already counted in the managed total. This is smoke evidence, not scale-1
attribution, a Linux RSS baseline, or evidence for redesigning a shared builder.

The initial hosted 10-run scale-1 measurement is **pending** until this branch's
manual workflow runs. No dominant scale-1 contributor or 400 MiB result is claimed.
`attribution.json` reports the largest event-accounted phase and per-root storage
lower bounds; review it alongside raw RSS, forced-collection and production data.
At a given marker, `graphManaged + graphNative` is a measured storage lower bound
for that root; strings are included. Do not sum roots measured at different
markers/passes, assume the generated graph survives its last use, or infer phase
ownership by subtracting whole-process peaks. Before step 2 changes the shared
builder, record the hosted dominant contributor and whether the reachable graph
alone leaves room for the 400 MiB target. Changing the shared builder policy or
claiming a scale-1 bottleneck reduction requires that evidence. The step-2 smoke
comparison below supports JSON-local reservation and ownership changes; it does
not establish the largest scale-1 contributor.

### Independent buffer comparison (step 2)

```
npm run build
node bench/json-buffers.mjs --smoke --out work/json-buffers-smoke
# GitHub-hosted Linux x64 only: 10 fresh processes for each combination/workload
node bench/json-buffers.mjs --out work/json-buffers
```

The optional native experiment selects growth and quote reservation independently
at **compile time**. Production defaults to contiguous/adaptive:

| Build variable            | Values                             | Default      |
| ------------------------- | ---------------------------------- | ------------ |
| `NONA_JSON_BUFFER`        | `contiguous`, `segmented`          | `contiguous` |
| `NONA_JSON_RESERVATION`   | `current`, `adaptive`              | `adaptive`   |
| `NONA_JSON_SEGMENT_BYTES` | `4096`, `16384`, `65536`, `262144` | `16384`      |

The runner always builds all four growth/reservation combinations. Set
`NONA_JSON_SEGMENT_BYTES` before invoking it to compare other segment sizes,
using a fresh output directory each time. This is JSON-scoped: other builder
users retain contiguous growth and their existing reservation policy.

The controls serialize one object field holding 20 MiB of ASCII, or exactly the
same string-content bytes in 64-byte object fields. Smoke uses 32 KiB of content.
`contentBytes` excludes keys, quotes and separators; `outputUnits` includes them.
The original `real/json-big.mjs` is copied byte-for-byte for production runs
(scale 1 hosted, 0.0001 smoke). `11_json.mjs` is also unchanged (scale 0.1 hosted,
0.0001 smoke), providing the smaller JSON throughput workload. Node establishes
the controls' parsed values/content checksum/output hash and the fixture's
checksum/file SHA-256; every strategy must match. After the diagnostic phase
markers, each strategy also checks compact, reserialized parsed and pretty
output hashes against Node. This does not extend the generated graph's lifetime
through parsing/pretty printing. The step-1 verify pass additionally checks the
generated root in a separate process.

`comparison.json` retains every uninstrumented fresh-process phase timing and
Linux whole-process RSS, plus a separate allocation-event pass with same-process
phase RSS samples. Raw samples/markers and build logs are retained beside it.
Compare reservation at fixed growth, then growth at fixed reservation. Inspect
`builderOldNewPeak` (maximum simultaneous reserved buffer bytes), `builderCopied`
(growth-copy bytes), `finalCopied`, `builderFinalOverlapPeak`, `accountedPeak`
and its simultaneous managed/native/builder components. Segment descriptors are
native storage outside the builder-capacity subset. Capacity is requested
storage, not resident pages. Use step 1's separate root census and forced-GC
passes to distinguish graph-owned storage from temporary output; do not subtract
peak RSS between processes or sum census roots from different markers. The
measured final managed copy overlaps native storage and is not added again.

Large appends remain contiguous inside one segment, so segmentation alone cannot
remove worst-case reservation for a single long field. Adaptive reservation
counts exact escaped units/bytes only when the worst case would not fit; the
common append path otherwise retains its existing cost. Segmentation avoids
copying the accumulated prefix but can retain slack in completed segments. It
is opt-in pending hosted memory and throughput evidence. Parsing already uses
exact-sized string decoding and a repeated-key cache; neither was replaced.

Only small Windows smoke evidence was available before implementing step 2.
It confirms a reservation saving on a long ASCII value and eliminates growth
copies with segments, but cannot establish the fixture's dominant scale-1 phase,
the reachable-graph limit at that scale, a throughput improvement, or the 400 MiB
acceptance target. The step-3 acceptance record above documents the hosted
activation blocker and remaining evidence. The
production changes are limited to measured quote overreservation and a confirmed
exception leak: per-invocation native output is now released when serializers
throw, while nested caught exceptions preserve the outer invocation's buffers.

The retained [Windows smoke receipt](../docs/evidence/json-buffers-step2-smoke.json)
records Node 26.9.0, source hashes, all phase counters/timings and matching
Node/native fixture hashes. With 32,768 ASCII content bytes and 16 KiB segments:

| Control / measurement         | Contiguous/current | Contiguous/adaptive | Segmented/current | Segmented/adaptive |
| ----------------------------- | ------------------ | ------------------- | ----------------- | ------------------ |
| One field: peak buffer bytes  | 524,544            | 131,328             | 540,672           | 147,456            |
| One field: growth-copy bytes  | 12                 | 12                  | 0                 | 0                  |
| 512 fields: peak buffer bytes | 196,608            | 196,608             | 81,920            | 81,920             |
| 512 fields: growth-copy bytes | 124,872            | 130,442             | 0                 | 0                  |

The final managed copy is 65,554 bytes for one field and 75,558 bytes for 512
fields, in every strategy. For the one-field contiguous control, native/final
overlap falls from 589,842 to 196,626 bytes with adaptive reservation. Segmentation
alone increases that control's capacity; its benefit for many short fields is
independent of reservation. The ten-record fixture has the same contiguous
buffer peak with either reservation (12,288 bytes); adaptive growth copies
7,870 rather than 7,124 bytes. These observations support the localized long-string
reservation improvement, not a claim that it fixes the fixture's largest
scale-1 contributor. Small-workload single-run stringify timings were 0.031 and
0.030 ms for contiguous/current and contiguous/adaptive; parse was 0.020 ms for
both. All smoke timings are sub-millisecond, shared-machine observations and
cannot establish throughput ratios. Step 3 must use the retained hosted ten-run
production measurements for those conclusions.

## Numeric array pipelines

The [#719 fusion contract](../docs/architecture.md#numeric-array-pipelines)
has a dedicated hosted experiment:

```sh
npm ci
npm run build
node bench/array-pipelines.mjs work/array-pipeline-benchmark
```

Run it on a clean committed checkout on a GitHub-hosted runner, through
[`array-pipelines.yml`](../.github/workflows/array-pipelines.yml) (PR trigger or
manual dispatch). It runs serially and refuses local/self-hosted repeated
measurements. It keeps `05_array.js` unchanged and measures its `mfr` phase
at `SCALE=0.1` (100,000 elements), plus `19_array_pipeline.js`'s `mfrIndexed`
phase. The second case uses map/filter source indices and reduce compacted
indices. Both are also available through `report.mjs --suite micro --only 05,19`.

The baseline and optimized compiler use the same source SHA, differing only in
`NONA_NO_ARRAY_PIPELINES=1`. Both uninstrumented Nona images and Node execute
the same source on the same machine, with one untimed warm-up process and ten
sample processes per variant. `receipt.json` retains the exact source SHA,
workflow URL, machine/OS, Nona/Node/V8 versions, script/Node/image SHA256s,
stdout/stderr for every warm-up and raw sample, median, quartiles and IQR.
Timing acceptance requires matching checksums of program results and lower
optimized medians on both cases. Timing assertions are confined to this hosted
experiment; unit tests have no elapsed-time threshold.

Separate post-generation instrumented executions report actual intermediate
array count, completed backing allocation count and requested backing bytes.
Acceptance requires two baseline intermediate arrays and none on the admitted
path, with zero fast-path backing allocations/bytes. These allocation receipts
are independent of timing and live heap size. Rejected inputs retain generic
allocation behavior, asserted in `tests/array-pipelines.test.ts`.

The workflow also runs portable native regressions on hosted Linux and Windows
with normal and GC-stress builds, retaining execution evidence. Add `full-ci`
and `gc-stress` to the implementation PR before its CI-triggering push; the
ordinary required workflows still own full `npm run check`, platform suites
and `npm run compare`. Local work uses only the focused file with
`node --test --test-concurrency=1 dist/tests/array-pipelines.test.js` after build.
Publication of this protocol alone is not performance or hosted acceptance
evidence: review the successful exact-commit runs and retained receipts.

## Running the older scripts (`run.mjs`)

```
npm run build
node bench/run.mjs [--scale 0.1] [--runs 3] [--timeout 600] [--only 05,06] [--runtimes node,nona] [--real]
```

- Every script reads `SCALE` from the environment: the problem size is `SCALE` times the size named in the script (1M elements, 10M calls, ...). `--scale 0.1` gives the N = 100 000 used in the tables for arrays, objects, Map/Set, calls and classes.
- `run.mjs` builds each script with `dist/cli.js`, runs it `--runs` times per runtime and prints one JSON line per run (wall time, the script's own per-phase timings in `metrics`, peak RSS on Linux). Every script prints a `check` value; it must be identical on every runtime.
- `--runtimes` defaults to `node,deno,bun,nona`; runtimes that are not installed are skipped.
- `--real` runs `real/` instead (run `node bench/real/fetch.mjs` first). HTTP cases are described in `http/`.

## Protocol for a release update

1. Build the release commit (`npm ci && npm run build`) and note the commit hash, the OS, the CPU and the Node.js version (`report.mjs` prints them as its first line).
2. Close other programs. If the machine is shared, say so next to the table: differences of about x1.5 or less are noise (the tables mark them ≈).
3. Run `node bench/report.mjs` (all suites, 10 runs; the real programs and the Benchmarks Game with `--runs 5` keep a Nona run under a minute) with Deno and Bun installed when possible; `bench/http/run.sh` for the HTTP table. One full pass takes about 40 minutes on the reference VM.
4. Compare the `check` values and output hashes of the runtimes (the report lists mismatches under each table); a mismatch is a correctness bug, not a performance result.
5. Update `PERFORMANCE.md`: a new dated section at the top with the version, commit, machine and runtime versions, the summary table (`bench/results/summary.md`) and the per-suite tables (`bench/results/<suite>.md`); mark the section it replaces _superseded_. Update the figures in `README.md`, `README.ru.md` and the site's translated performance pages.

## HTTP server (`http/run.sh`)

```
npm run build
bench/http/run.sh                                  # load.c, 1/32/256 connections, 5 runs of 3 s
GEN=wrk WRK=/path/to/wrk RUNS=5 SECS=3 bench/http/run.sh
CONNS="32" SERVER_CPU=4 CLIENT_CPU=5 GEN=load bench/http/run.sh
```

One command reproduces every row of the HTTP tables of `PERFORMANCE.md`: it
builds `http/server.mjs` for `linux-x64`, runs it and the same file under
Node.js pinned to `SERVER_CPU`, drives each of the six cases (hello, json,
headers, close, upload16k, big64k) from `CLIENT_CPU` after a `WARM`-second
warm-up, `RUNS` times for `SECS` seconds, and prints the machine (kernel,
CPU model, governor), the Node.js and Nona versions and one table per
connection count with the median and min–max of the requests per second, the
median p99 latency, the Nona / Node ratio and the servers' RSS. `GEN` selects
the load generator: `load` (`http/load.c`, compiled with `gcc`; the
dependency-free default), `wrk` or `autocannon`. `oha` and `bombardier`
are not wired in. `http/profile.sh CASE` counts instructions per request under
QEMU, which does not depend on the machine's noise.

Windows: the script needs a POSIX shell, `taskset`, `gcc` and the Linux
target, so on Windows run it inside WSL2 (that is how the tables were made: a
Linux Node.js 22 binary and `wrk` built inside the same WSL2 instance). The
native PE server can be driven by `http/client.mjs` (Node.js), which is slower
than the servers, so it is a correctness check, not a throughput
measurement; no Windows load generator is part of the repository.

## HTTP soak test (`scripts/http-soak.mjs`)

Load commands below belong on GitHub-hosted runners under the current owner
constraints. On the owner's PC use only
`node --test --test-concurrency=1 scripts/http-soak.test.mjs` at inherited
below-normal priority. The separate `http-soak-control.yml` workflow runs short
Node integration/failure fixtures on hosted Windows/Linux, with no native build.
Those fixtures skip on local/self-hosted machines and retain failure evidence.
A Node control or short smoke cannot establish native three-hour acceptance;
the full native baseline still waits for #601, #602 and #615.

```
npm run build
npm run soak:http -- --smoke              # 5 minutes
npm run soak:http                          # 3 hours (180 minutes)
NONA_SOAK_MINUTES=60 npm run soak:http    # custom duration
```

Long-duration health test: runs for 3 hours (or less with `NONA_SOAK_MINUTES`)
under steady load with 32 concurrent connections (customizable with
`NONA_SOAK_CONNECTIONS`), sampling memory, handles and latency every minute.
Checks that RSS growth is within 10%, p99 latency is stable, handles return to
baseline, and no crashes or failed requests occur. See `docs/network.md` for
details and the GitHub Actions workflow in `.github/workflows/http-soak.yml`.

## Profiling

The opt-in [hosted GC comparison](../docs/gc-profile-bench-2026-12-16.md) (#722)
uses `scripts/gc-profile-bench.mjs` and the `GC profile evidence` workflow for
`09_gc.js`, json-big and sustained HTTP. Three interleaved arms compare prechange
diagnostics-off, current off and current on builds using identical workload
sources/settings. Raw profiles, process receipts, hashes, paired overhead and
disabled-size deltas are uploaded even on failure; numerical results remain
pending until a successful hosted run is published. Both `full-ci` and `gc-stress`
must be present before the PR-triggering push. The driver refuses local or
self-hosted measurement runs. Local checks use only small fixtures:

```sh
npm run build
node --test --test-concurrency=1 dist/tests/gc-profile-bench.test.js dist/tests/suites.test.js scripts/http-soak.test.mjs scripts/http-soak-completion.test.mjs
```

HTTP profiling reuses the soak's content/health checks and merged post-warm-up
latency histograms. `NONA_SOAK_SEED=722` enables per-worker deterministic route/body
streams; `NONA_SOAK_CONTROLLED_EXIT=1` enables the off-path shutdown endpoint after
load/settle, allowing the exit hook to flush diagnostics before cleanup. These
options apply to all comparison arms. A missing/truncated profile fails the run;
bounded startup sampling is always labelled and cannot establish full-run survival.

`node scripts/profile-runtime.mjs <script> [--scale s] [--group]` runs a script compiled for Linux x64 under QEMU's execution trace and prints how many instructions each runtime routine and compiled function executed (Linux x64 host; needs `qemu-user` and `binutils`). The trace takes about 20 bytes per instruction, so keep profiled runs to a few hundred million instructions. [docs/simd.md](../docs/simd.md) describes the method and shows results.

## Known limitations

- `12_fs.mjs` writes to `/tmp` and fails on Windows.
- `01_hello.js` is measured by the startup table (`report.mjs --suite startup`, hyperfine), not by `run.mjs`.
- The main report reads peak RSS on Linux via `/usr/bin/time` (GNU time). The separate constructor capacity runner also records Windows peak working set.
- Nona executables cannot run under valgrind (the frame prologue probes the pages of a large frame before moving RSP); `profile` uses QEMU for Nona and callgrind for Node.js.
- Deno cannot import lodash's CommonJS `lodash.js` (no default export without a `"type"` in its package.json): the lodash rows have no Deno column.
