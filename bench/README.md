# Benchmarks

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

`node scripts/profile-runtime.mjs <script> [--scale s] [--group]` runs a script compiled for Linux x64 under QEMU's execution trace and prints how many instructions each runtime routine and compiled function executed (Linux x64 host; needs `qemu-user` and `binutils`). The trace takes about 20 bytes per instruction, so keep profiled runs to a few hundred million instructions. [docs/simd.md](../docs/simd.md) describes the method and shows results.

## Known limitations

- `12_fs.mjs` writes to `/tmp` and fails on Windows.
- `01_hello.js` is measured by the startup table (`report.mjs --suite startup`, hyperfine), not by `run.mjs`.
- Peak RSS is only available on Linux, where it is read from `/usr/bin/time` (GNU time).
- Nona executables cannot run under valgrind (the frame prologue probes the pages of a large frame before moving RSP); `profile` uses QEMU for Nona and callgrind for Node.js.
- Deno cannot import lodash's CommonJS `lodash.js` (no default export without a `"type"` in its package.json): the lodash rows have no Deno column.

## HTTP application workloads (#728)

For a hosted application-only run, dispatch `release-benchmark` on the measured
branch with `application_only=true`. The default remains the complete release
protocol. Both modes retain raw evidence even when a workload fails. Application
mode uses PostgreSQL, all four runtimes and 13 routes at concurrency 1/16/64,
with a separate two-second warm-up and five three-second measured repeats.
The artifact is named `release-benchmark-<commit>-<attempt>` (90-day retention).
Record its run URL and exact source commit when publishing results; do not
substitute local smoke measurements for hosted evidence.

For #728, hosted validation and results publication remain blocking review
requirements. The [first hosted attempt](http/evidence/2026-12-20-hosted-failed/README.md)
retains three Nona PostgreSQL startup failures. The coordinator must push the
corrected selected branch, then dispatch the workflow on that branch (this does
not prepare or publish a release):

```sh
gh workflow run release-benchmark.yml --repo nona-friends/nona --ref nona/issue-728 -f application_only=true
```

Record the pushed commit before dispatch and verify the completed run's `headSha`
and the artifact's `source-sha.txt` and application report `source` all match it.
Download the retained artifact and review `http-application/report.json`,
`http-application/report.md`, raw samples and process logs. Account for all 156
cells, including errors, unsupported workloads, incomplete responses and cleanup
failures; a successful dispatch alone is not completed validation. Publish the
measured table, exact runtime versions, source SHA and durable run/artifact link
in `PERFORMANCE.md`. Keep #728 unresolved until that evidence is reviewed and
published. If the run fails, retain its evidence and fix the cause before
repeating on the new pushed commit; do not present smoke timings as a substitute.

The Nona build command leaves entry format detection to the CLI: `.mjs` is an ES
module and `.cjs` receives the CommonJS wrapper. Do not force `--module` on the
PostgreSQL entry. After building and installing the pinned driver, hosted runs
enable `NONA_HTTP_APPLICATION_NATIVE=1` for the focused native startup regression
in `tests/http-application.test.mjs`. That test deliberately uses an unavailable
database and retains the complete HTTP 500 response. A separate PostgreSQL query
preflight then validates the real route with one short warm-up and one short
sample before the full matrix. Its report and logs are retained separately under
`http-application-postgres-preflight`; they are smoke evidence, never part of
the five measured repeats. A preflight failure prevents the full matrix, fails
validation and still uploads the regression/preflight evidence.

Timer drift reads include an overdue interval even before its callback executes,
then reset both the maximum and time boundary. A stall belongs to the interval
being read, rather than leaking into the next measurement. This coarse metric
does not provide allocation counts or GC pause attribution.

The application suite is separate from the existing protocol microbenchmarks:

```sh
npm run build
npm ci --ignore-scripts --prefix tests/fixtures/postgres
# Use a disposable PostgreSQL 17.6 instance on 127.0.0.1:5432:
# database/user nona, password nona-test-only, SSL disabled.
APP_POSTGRES=1 APP_OUT=work/http-application-release node bench/http/application-run.mjs
```

Run from the repository root. Outputs must use a fresh directory: reusing a
report directory is rejected so raw runs cannot silently accumulate. The release
workflow provisions PostgreSQL and runs all four runtimes sequentially, with the
server and client pinned to different CPUs. It records five measured repeats of
three seconds after a two-second warm-up for each runtime/workload/concurrency
cell (1, 16, 64). A fresh server process starts per cell. PostgreSQL uses a bounded
four-connection pool and the same pinned `pg` driver on every runtime, with a
constant typed query returning one row; it measures driver/query overhead, not
storage throughput or a realistic database dataset. All non-database routes use
identical `node:http` implementations. No alternate runtime-specific fast server
API is substituted.

There are 256 deterministic camera events, half active, with Unicode labels.
`precomputed`, `serialize` and `generic` return identical JSON bytes. `serialize`
keeps `res.end(JSON.stringify(events))` adjacent to exercise Nona's intrinsic
UTF-8 lowering; `generic` materializes the string in a separate statement.
`parse` reparses and filters; `transform` allocates new objects. `slice` and
capturing `regexp` extract identical identifiers from the same paths. `url`
parses a fixed query. `file` asynchronously reads the entire fixture on each
request; `promises` reads it twice concurrently with `Promise.all`. `mixed`
combines a file read, parse/filter, RegExp extraction, allocation and serialization.
File reads are warm-cache OS reads; there is no cache eviction or disk-I/O claim.

The driver validates status, JSON content type and complete response bytes before
and after every warm-up and measured repeat, outside timing. It drains complete
bodies during timing and counts status errors, truncated responses and timeouts.
A failed preflight prevents measurement; a failed postflight invalidates the
repeat. Successful requests' latencies are retained individually, including
P50/P95/P99/P99.9; errors are counted separately, with the first 20 error details
per repeat. RPS counts complete successful responses over actual elapsed time,
including the drain of in-flight requests. This is a closed-loop Node HTTP client;
coordinated omission and client saturation limit interpretation, especially at low
concurrency. Tail values are observations, never correctness thresholds.

`report.json` retains all cells, runtime versions, build logs, source identity,
dirty state, SHA-256 source/expected-response hashes, response validation results,
process exit and cleanup failures. `samples.jsonl` additionally retains every
successful request latency and mismatched pre/post response bytes as base64.
Child stdout/stderr are separate logs. Failures and unavailable runtimes/workloads
remain visible; any unsuccessful or unsupported cell makes the command exit 1.
`report.md` shows median, min–max and IQR across successful measured repeats only,
with successful/expected counts so partial results cannot masquerade as complete.
Warm-up samples remain in raw evidence but never enter these summaries.

Linux server CPU is measured from `/proc/PID/stat` user+system time, as a percentage
of one CPU during the request sample. RSS is `/proc/PID/status` lifetime `VmHWM`,
including startup and warm-up; it is not a per-repeat allocation count. Other OSes
mark both unavailable. Event-loop delay is coarse maximum drift of a 20ms server
timer, reset before each repeat and read after it. It is not an event-loop
histogram. Allocation/GC pause data are currently unavailable; do not infer a GC
cause from throughput or timer drift alone. Correlate with separately collected
allocation/pause profiles when available, preserving their configuration and raw
evidence alongside these artifacts.

For a short correctness smoke (not performance evidence):

```sh
APP_RUNTIMES=node APP_ROUTES=static,serialize,generic,slice,regexp,file \
APP_CONCURRENCY=1 APP_RUNS=1 APP_SECONDS=0.05 APP_WARMUP=0.03 \
APP_OUT=work/http-application-smoke node bench/http/application-run.mjs
node --test --test-concurrency=1 tests/http-application.test.mjs
```

Supported configuration variables: `APP_RUNTIMES`, `APP_ROUTES`,
`APP_CONCURRENCY` (comma-separated), `APP_RUNS`, `APP_SECONDS`, `APP_WARMUP`,
`APP_OUT`, `APP_POSTGRES=1`, and optional Linux `SERVER_CPU`.
Full release runs stay hosted. Publish their generated table in PERFORMANCE.md
with the exact measured commit, versions, host description and workflow artifact
link; preserve failed cells rather than substituting smoke numbers.
