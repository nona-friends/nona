# GC profiling evidence — December 2026

## Release candidate — 2026-12-21

[Hosted run 50814878635](https://github.com/nona-friends/nona/actions/runs/50814878635)
measured [117b3054](https://github.com/nona-friends/nona/commit/117b30542bb4bcd6f2bfc3ac83c4e981b92cf040).
All 33 processes completed without errors, timeouts or aborts.
The measured HTTP runs served 26,215,492 requests with zero failures.

| Workload | Median peak RSS increase | Maximum peak RSS increase |
| -------- | ------------------------ | ------------------------- |
| GC loop  | 7.433%                   | 7.433%                    |
| json-big | 0.209%                   | 0.216%                    |
| HTTP     | 6.221%                   | 6.613%                    |

Each of the three paired observations per workload stayed below the 10%
limit for profiling enabled versus disabled in the same build.
[Raw profiles and comparison report](https://github.com/nona-friends/nona/actions/runs/50814878635/artifacts/17454064225)

## Profiling after string optimization — 2026-12-20

[Hosted run 50662927002](https://github.com/nona-friends/nona/actions/runs/50662927002) measured
[28e8ab36](https://github.com/nona-friends/nona/commit/28e8ab361555172521ef3fe952d63c37c84fa39f) before the #800 frame changes.
All three pairs per workload stayed within the 10% peak RSS limit when
profiling was enabled relative to the same build with profiling disabled.

| Workload | Paired median RSS increase | Maximum RSS increase |
| -------- | -------------------------- | -------------------- |
| GC loop  | 6.930%                     | 6.930%               |
| json-big | 0.213%                     | 0.223%               |
| HTTP     | 6.725%                     | 6.999%               |

The nine measured HTTP processes completed 25,216,577 successful requests
with zero failures. None of the 33 runs timed out or aborted.
[Raw archive 17386233812](https://github.com/nona-friends/nona/actions/runs/50662927002/artifacts/17386233812)

## Earlier call-cost integration — 2026-12-20

[Hosted run 50634138841](https://github.com/nona-friends/nona/actions/runs/50634138841)
completed on exact source
[`72b14713`](https://github.com/nona-friends/nona/commit/72b14713d6e528099f49d8eaec627b25ae2906f2)
after integrating the call-cost changes. All three pairs per workload met
the 10% enabled-to-disabled peak RSS limit:

| Workload | Paired median RSS increase | Maximum RSS increase |
| -------- | -------------------------- | -------------------- |
| GC loop  | 6.683%                     | 6.683%               |
| json-big | 0.184%                     | 0.196%               |
| HTTP     | 5.902%                     | 6.068%               |

All nine measured 900-second HTTP processes completed 24,965,320 requests
with zero failures. No measured process timed out or was aborted. The
[raw archive 17374413821](https://github.com/nona-friends/nona/actions/runs/50634138841/artifacts/17374413821)
was verified at 71,689,787 bytes with SHA-256
`7d0b737619567a53d086e72530db18e2c7c88b9ace6cb7d3537b62e33935c158`.
The earlier results and collector-design limitations below still apply.

## Integrated remeasurement — 2026-12-20

The exact [hosted run 50609086239](https://github.com/nona-friends/nona/actions/runs/50609086239)
completed on Linux x64 (Intel Xeon 6975P-C, four vCPUs, 15.3 GiB RAM,
Node.js v26.9.0), measuring source
[`bac70c9d`](https://github.com/nona-friends/nona/commit/bac70c9ddf4339f976b98a4938761464698f0e29)
against the fixed prechange baseline `1723aaec`.
All three workload comparisons completed with three interleaved measured
runs per arm. Validation passed, and all nine sustained HTTP processes
completed with 26,286,346 requests and zero unexpected failures.

| Workload | Enabled / off elapsed or throughput change | Enabled / off paired peak RSS (median, max) | Disabled / baseline executable size delta |
| -------- | ------------------------------------------ | ------------------------------------------- | ----------------------------------------- |
| GC loop  | +73.41% elapsed                            | +6.68%, +6.68%                              | +4,096 bytes                              |
| json-big | +16.59% elapsed                            | +0.19%, +0.19%                              | 0 bytes                                   |
| HTTP     | −0.26% throughput                          | +5.68%, +6.15%                              | +4,096 bytes                              |

All measured enabled-to-disabled RSS increases were within the 10% limit.
The HTTP median paired p99 change was +1.00%. The disabled JSON arm reduced
peak RSS by 48.36% against the historical baseline, with a 15.91% increase in
elapsed time; the integrated candidate also includes the JSON memory work
from #718. That baseline comparison includes those changes, so it cannot
isolate profiling bookkeeping overhead.

The profiler remains opt-in. The retained HTTP allocation-lifetime prefix
dropped more than 217 million later lifetime samples in each round.
As in the earlier measurement, these bounded observations do not justify a
generational or incremental-sweeping collector change on their own. Obtain
representative steady-state per-epoch sampling and correlated sweep and
tail-latency measurements before selecting a collector experiment.

The [raw hosted artifact 17364462788](https://github.com/nona-friends/nona/actions/runs/50609086239/artifacts/17364462788)
contains the full report, per-arm evidence, and checksum manifest. GitHub
reports SHA-256 `623441ef93136c0f50b83577bc60b77f115b97878b670ac7ca5b9122316f803a`.

## Earlier measurement — 2026-12-18

[Hosted run 50373807568](https://github.com/nona-friends/nona/actions/runs/50373807568)
completed on Ubuntu 24.04 x64 with four logical CPUs (AMD EPYC 9V74),
15.6 GiB of RAM and Node.js 26.9.0. This record covers the measured source
[da2f4586](https://github.com/nona-friends/nona/commit/da2f4586212d2b4c8b0cd7dce807868a43483377)
in [PR #762](https://github.com/nona-friends/nona/pull/762) for
[#722](https://github.com/nona-friends/nona/issues/722).

- With profiling disabled, all three executable sizes matched the fixed
  baseline. The paired median elapsed changes were −1.61% for the GC loop
  and below 0.01% in magnitude for json-big. HTTP throughput changed by −0.21%.
- Enabling profiling added 60.08% elapsed time to the allocation-heavy loop
  and 11.85% to json-big. HTTP median throughput changed by +1.69%, p99
  latency by −15.56% and peak RSS by +5.83% relative to the off arm.
  The three pairs do not establish a repeatable HTTP speedup. Keep profiling
  opt-in and use ordinary builds to report performance.
- All nine 900-second HTTP processes passed the original stability checks
  with 28,926,867 requests and zero unexpected failures. The largest within-run
  RSS increase was 1.35% (limit 10%). The largest p99 increase was 8.27%
  (limit 20%). These head-to-tail checks differ from the paired comparisons.

The [measurement extract](gc-profile-2026-12-18.json) preserves all 27 measured
rows, including per-arm counts, window values, allocation breakdowns, retained
event totals and drop counts. The [raw archive](https://github.com/nona-friends/nona/actions/runs/50373807568/artifacts/17271560208)
has SHA-256 `89c15720b1e433f66c03942a92a30760353d8892168cdc1a374a1f5893c8f2c0`.
The archive and all 165 manifest entries were verified. Its six discarded
warm-ups are separate from the measured rows. Actions retains the raw archive
for 90 days. The extract stays in the repository.

## Collector decision

Defer a generational or incremental-sweeping experiment until sampling covers
the steady state. Marking accounted for 96.0–96.1% of retained GC-loop pauses,
99.5–99.6% for json-big and 98.8–99.0% for HTTP. Across retained collections,
reclaimed bytes divided by the sum of pre-collection bytes were 92.8%, 43.3%
and 69.8% respectively. This measures repeated heap occupancy. It does not
estimate the fraction of newborn objects that die young.

The shared event buffer retained just 34 of 359 collections per GC run, 19 of
41 for JSON and 30 of more than 11,000 for HTTP. Of the first 4,096 allocations,
2,787 HTTP lifetimes were still censored. Over 208 million later HTTP lifetime
samples were dropped in each round. The first 1,024 latency samples cannot tie
delayed sweeping to later HTTP tails. A follow-up should sample across epochs
after warm-up, separate newly allocated and surviving bytes, and pair sweep
work with stalls in the same time windows before selecting a collector design.

## Paired results

The first two rows use elapsed time. The HTTP row uses successful requests
per second. Changes are percentages paired within each round. Size changes
are in bytes.

| Workload | On / off % median (q1–q3) | Off / prechange % median (q1–q3) | Off size delta bytes | On size delta bytes |
| -------- | ------------------------- | -------------------------------- | -------------------- | ------------------- |
| gc       | 60.08 (58.87–62.21)       | -1.61 (-2.30–-1.04)              | 0                    | 782336              |
| json-big | 11.85 (11.67–13.04)       | -0.00 (-0.11–0.13)               | 0                    | 790528              |
| http     | 1.69 (1.55–1.88)          | -0.21 (-0.57–0.00)               | 0                    | 856064              |

These per-arm medians and quartiles include profiler drain for finite workloads.

| Workload | Arm      | Executable bytes | Elapsed seconds     | RSS bytes                             |
| -------- | -------- | ---------------- | ------------------- | ------------------------------------- |
| gc       | baseline | 4878336          | 0.383 (0.381–0.392) | 12 984 320 (12 984 320–12 984 320)    |
| gc       | off      | 4878336          | 0.381 (0.377–0.385) | 12 984 320 (12 984 320–12 984 320)    |
| gc       | on       | 5660672          | 0.613 (0.611–0.613) | 14 077 952 (14 012 416–14 077 952)    |
| json-big | baseline | 5128192          | 2.33 (2.33–2.33)    | 806 576 128 (806 574 080–806 576 128) |
| json-big | off      | 5128192          | 2.33 (2.32–2.34)    | 806 576 128 (806 565 888–806 578 176) |
| json-big | on       | 5918720          | 2.61 (2.60–2.64)    | 807 411 712 (807 378 944–807 413 760) |
| http     | baseline | 9224192          | 909 (909–909)       | 26 525 696 (26 513 408–26 605 568)    |
| http     | off      | 9224192          | 909 (909–909)       | 26 681 344 (26 644 480–26 701 824)    |
| http     | on       | 10080256         | 909 (909–909)       | 28 184 576 (28 172 288–28 301 312)    |

Paired HTTP p99 changed by −15.6% (−16.0 to −13.8) with profiling on versus off and by +1.00% (−0.485 to +4.64) with profiling off versus the baseline.

Phase totals and nearest-rank p99 are in nanoseconds. When events overflow, the figures cover the retained prefix.

| Workload/round | Collections | Pause sum | Root mark sum | Large-block sum | Delayed sweep sum | Pause p99 | Allocation p99 | Event drops | Allocation latency drops |
| -------------- | ----------- | --------- | ------------- | --------------- | ----------------- | --------- | -------------- | ----------- | ------------------------ |
| gc/0           | 359         | 2982683   | 2863746       | 16716           | 5217370           | 160958    | 4787           | 39648       | 15006052                 |
| gc/1           | 359         | 3075706   | 2956487       | 16686           | 5312602           | 147349    | 2294           | 39648       | 15006052                 |
| gc/2           | 359         | 3060190   | 2941853       | 16394           | 5191424           | 136362    | 3295           | 39648       | 15006052                 |
| json-big/0     | 41          | 28011331  | 27891297      | 9805            | 3922690           | 6363734   | 3014           | 38074       | 4355511                  |
| json-big/1     | 41          | 24479413  | 24364335      | 9263            | 3750719           | 3317643   | 4797           | 38074       | 4355511                  |
| json-big/2     | 41          | 33408109  | 33274708      | 10053           | 4234911           | 6001643   | 2353           | 38074       | 4355511                  |
| http/0         | 11497       | 18831666  | 18643545      | 17940           | 11095227          | 808407    | 2964           | 1606468     | 208375802                |
| http/1         | 11485       | 27005716  | 26693783      | 21491           | 12849151          | 1356380   | 2814           | 1604407     | 208139717                |
| http/2         | 11505       | 20339499  | 20136352      | 18221           | 11557862          | 1042305   | 5809           | 1607534     | 208514184                |

Final accounted bytes are occupancy since the last collection. Survival counts describe only the bounded prefix.

| Workload/round | Accounted bytes | Reserved bytes | External bytes | Profiler data bytes | Profile output bytes | Died before mark | Died after mark | Censored | Lifetime drops |
| -------------- | --------------- | -------------- | -------------- | ------------------- | -------------------- | ---------------- | --------------- | -------- | -------------- |
| gc/0           | 5394944         | 11010048       | 0              | 772391              | 771953               | 997              | 0               | 3099     | 15002980       |
| gc/1           | 5394944         | 11010048       | 0              | 772391              | 771953               | 997              | 0               | 3099     | 15002980       |
| gc/2           | 5394944         | 11010048       | 0              | 772391              | 771953               | 997              | 0               | 3099     | 15002980       |
| json-big/0     | 560918800       | 666107904      | 0              | 776946              | 776496               | 1025             | 0               | 3071     | 4352439        |
| json-big/1     | 560918816       | 666107904      | 0              | 776946              | 776496               | 1025             | 0               | 3071     | 4352439        |
| json-big/2     | 560918800       | 666107904      | 0              | 776946              | 776496               | 1025             | 0               | 3071     | 4352439        |
| http/0         | 2245632         | 16449536       | 0              | 837648              | 837206               | 1309             | 0               | 2787     | 208372730      |
| http/1         | 4598944         | 16252928       | 0              | 837648              | 837206               | 1309             | 0               | 2787     | 208136645      |
| http/2         | 6871936         | 16252928       | 0              | 837648              | 837206               | 1309             | 0               | 2787     | 208511112      |

## Sources and execution

The prechange diagnostics-off compiler is pinned to
[`1723aaec`](https://github.com/nona-friends/nona/commit/1723aaec6aeee6afc36de716789e64e094172291),
the exact main revision used for integration. It includes the independent timer-registry retention fix ([#775](https://github.com/nona-friends/nona/issues/775))
and the same RegExp and property-cache changes as the candidate. The original baseline
[`9ec4bf9e`](https://github.com/nona-friends/nona/commit/9ec4bf9e4725680503f4a26b95dee555501843af)
failed the strict HTTP RSS criterion with 80.2% growth in the
[retained baseline run](https://github.com/nona-friends/nona/actions/runs/50119057428).
An independently measured precursor of the timer fix completed the same
15-minute HTTP configuration with 0.6% growth and zero failed requests
([run 50235365820](https://github.com/nona-friends/nona/actions/runs/50235365820)).
All three arms used the fixed timer registry with the original response,
RSS, latency and resource criteria and seeded workload. The current compiler
must be a clean descendant. Each compiler is built with Node.js 26.9.0 and its locked
dependencies. All three arms compile the **same current workload source files**:
`bench/09_gc.js`, `bench/real/json-big.mjs` and `bench/http/soak-server.mjs`.
The baseline differs only in compiler source; diagnostics-off/on share the exact
current source commit. The baseline also receives the benchmark shutdown route.

The [GC profile workflow](../.github/workflows/gc-profile.yml) runs only on
GitHub-hosted machines. Before the PR-triggering push, the harness must add
**both `full-ci` and `gc-stress`** to the PR. The workflow requires those labels
on PR events; manual dispatch is also available after the workflow is published.
The comparison and focused Windows GC-stress tests run independently and
check out the exact pull request head. The standard integrated PR workflow
provides the full check and the `full-ci` native-platform matrix. Manual
dispatch invokes native-platform validation after the dedicated Windows tests.
Retain the successful validation and comparison links when publishing the results.

The HTTP comparison records the measured compiler commit and the image hash
for each arm. The report retains the worker request receipts and the interval
histograms. Its acceptance check reproduces the soak criteria and post-warm-up
latency percentiles from those observations.

The focused [driver](../scripts/gc-profile-bench.mjs) follows the
[benchmark protocol](../bench/README.md), reusing its statistics and workload
checks plus HTTP evidence/health helpers. It does not update release benchmark
figures. Defaults are three sequential rounds at SCALE 1. Arm order rotates
`baseline/off/on`, `off/on/baseline`, `on/baseline/off` on one Ubuntu 24.04 x64
runner. GC and json-big each receive one discarded process warm-up per arm.
Every measured process starts fresh. json-big's generated file and `check`/`bytes`
must agree across every measured arm and round; its files stay inside each run.

Every HTTP process uses the existing soak runner for 15 minutes including a
two-minute warm-up, 32 workers, no pacing, five-second samples, and the existing
eight-route mix (35/28/5/12/10/4/3/3). Each worker owns the same deterministic
LCG32 route/body stream, seeded with 722. Closed-loop, duration-limited load
executes a different-length prefix when throughput differs; it cannot send an
identical number of requests while also measuring capacity over equal durations.
Input generation, route weights, body sizes/bytes, abort thresholds, timeouts,
settle time and comparison windows are identical. Recorded per-worker draw/request
counts and route counts preserve the executed input prefixes.
The existing response-content,
RSS/latency-stability, resource and route-coverage checks remain pass requirements.
This 15-minute comparison does **not** establish the separate three-hour HTTP
acceptance criterion. A failed soak produces failure evidence, never ratios.

## Evidence and accounting

`work/gc-profile/report.json` retains source/baseline commit links, run/attempt
identity, kernel/CPU/memory/governor, runner image, Node binary/version/hash,
TypeScript versions, compiler entry and lock hashes, exact compile commands,
workload/image hashes and executable sizes. Each process receipt records its
command, status/signal, deadline outcome, stdout/stderr and elapsed time.
Compiler runtime caches are disabled in all arms (`NONA_CACHE=0`).
Checksums of raw stdout and the generated JSON input supplement workload checks.
`SHA256SUMS` covers every artifact file except itself.

GC/json-big RSS is GNU time's process high-water RSS, converted from KiB to
bytes. HTTP RSS is the maximum reported server high-water/current RSS across soak
samples; the load generator's RSS is excluded. GC/json-big throughput is loop
iterations/records per total process second, including startup and output.
HTTP throughput uses successful requests in complete post-warm-up intervals;
histogram bins are merged for p50/p95/p99 latency, never averaged percentiles.
Deliberate statuses and slow aborts follow the original soak accounting. Full
sample boundaries and health criteria remain in each `http-soak.json`.
Intentional slow aborts count in throughput but are excluded from response-latency
histograms, as in the original soak runner; their counts remain separately visible.

Enabled executions retain the original binary and complete offline JSON, with
collection count/pauses, marking/weak/large-block/sweep-preparation/finish phases,
allocation latency and delayed sweep components, kinds/sites, survival by epoch,
live/reclaimed/occupied/reserved/external storage and every dropped-record counter.
Profile summaries label phase/sweep totals as **retained-event totals**. Zero
collections produce null pause percentiles. Truncation, missing output, an active
collection or invalid clocks rejects the comparison. Saturation is retained and
labelled as a prefix, not silently presented as full-run percentiles.

The [profiling contract](gc-profiling.md) defines the QPC ABI clock, actual
frequency, units, native buffer bounds and measured boundaries. The driver
preserves those settings, actual frequency, profiler metadata bytes and profile
output size. GC/json-big elapsed includes bookkeeping, storage walks and exit
output. HTTP capacity excludes exit output. After workers drain, the usual settle
and final statistics complete, an opt-in POST requests `process.exit(0)` outside
load intervals. Its receipt records the shutdown duration, including a fixed
50 ms response-flush delay and profiler drain. It is **not** isolated file-write
time; kernel/filesystem caching and profiler code size are not independently
estimated. Off/on image-size and RSS deltas expose additional overhead. The
runtime performs no profile output I/O in measured GC/allocation intervals.
The shutdown route is unavailable unless `NONA_SOAK_CONTROLLED_EXIT=1`.

Builds/finite workloads have ten-minute deadlines and HTTP has a 17-minute
deadline. A signal, deadline or output bound terminates the process group,
escalates and waits for close; the soak also cleans its server on ordinary
failures. Profiles from forced termination are rejected. The workflow uploads
partial failure evidence with `always()` and does not write a successful Markdown
report until all rows validate. Never reuse an output directory or old profile.
