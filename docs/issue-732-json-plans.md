# JSON key-plan admission and performance evidence (#732)

## Status and decision

Keep **first-use admission** for this candidate. Repeated long keys showed the
clearest benefit in both encodings. Delaying admission until reuse lowered
retained memory on unique streams but did not resolve the short UTF-8 regression.
The review still needs to assess that cost and the final PR checks.

## Shared string writers

Key fragments and the ordinary JSON builder call the same two native routines
for UTF-16 units and bytes. Standalone strings also use the UTF-16 routine.
These routines write into reserved storage without allocating. Cached byte
keys always use UTF-8. The builder passes its current mode after any promotion
from Latin-1, and the standalone path reloads the rooted input after allocation.
This reduces code duplication without changing admission or the size limits.

## Wide objects

The [comparison at 980aea99](https://github.com/nona-friends/nona/actions/runs/52091028265/artifacts/17968139040)
used 14c5e580 as its base. It predates the wide-object change below. For
1,000 objects with 65 keys, UTF-8 serialization took 8.43% longer with
first-use admission and 9.48% longer with admission disabled. Neither case
built a plan. For 1,000 unique shapes, UTF-16 took 4.19% longer with
first-use admission, including four builds with no hits. The long-key case
took 52.22% less time in UTF-16 and 61.00% less in UTF-8.

Above 64 keys the serializer still takes an `Object.keys` snapshot. For
ordinary shaped objects without elements, the keys occur in slot order.
The serializer now reads each value from the corresponding live slot while
the original shape matches. It checks the shape again after user code runs.
Deletion, accessor installation and other shape changes require a fresh
lookup by name. Replacer lists can have a different order and never use
this shortcut. The limits on key plans and stack snapshots stay unchanged.

The [comparison at 6cd773e4](https://github.com/nona-friends/nona/actions/runs/52104040478/artifacts/17979556023)
against `14c5e580` measured 69.35% less time in UTF-16 and 75.31% less in
UTF-8 at 65 keys. Neither case built a key plan. The 1,000 unique shapes
took 2.47% and 3.91% longer, both within the investigation thresholds of
that run.

## Primitive values in objects and arrays

In the same run, serializing 100,000 numbers took 4.98% longer in UTF-16
and 4.07% longer in UTF-8. Both changes exceeded the investigation
thresholds. No plan was built or reused. Disabling admission still left
increases of 3.24% and 3.05%, so these numbers alone cannot isolate the
cost of admission.

The serializer now stores the native plan pointer in an unused word of
the original recursive frame. After reading a member and appending its
prefix, it can send a primitive safe integer directly to the same integer
writer used at the root. This avoids entering a recursive frame with a
64-key snapshot for each such value. Both output encodings use the same
check. Eligibility depends on the current value, never on a previous
value with the same shape.

An object-valued replacer, including a property list, keeps the normal
recursive path. So do boxed numbers, fractions, non-finite numbers and
objects with `toJSON`. Property reads and their side effects still happen
before this decision. Negative zero emits `0`.

The measurements above precede this change. Repeat the hosted comparison
for all three policies and both encodings, including the numeric array,
wide objects, unique shapes and repeated keys, before deciding on admission.

## Earlier admission measurements

The results below predate the shared writers. They compare admission policies
and do not measure the cost of the new calls.

[Hosted run 51118019500](https://github.com/nona-friends/nona/actions/runs/51118019500)
compared `81478097b9b35d86ddb81e0cf407bffdafaa6826` with
`9446dc5ebfe888dfe67a9a26fe319f6454679c32` on Linux x64.
The [comparison archive](https://github.com/nona-friends/nona/actions/runs/51118019500/artifacts/17577198442)
has SHA-256 `1e474029d800b99879b754344c4ef96e4a3a0b7786d92670eb2a9e301c0487b4`.
All 78 JSON regression tests passed with GC stress on each of
[Windows](https://github.com/nona-friends/nona/actions/runs/51118019500/artifacts/17580639673)
and [Linux](https://github.com/nona-friends/nona/actions/runs/51118019500/artifacts/17577719249).
The wider PR checks are separate.

The [complete measurements](../bench/json-plan-evidence/81478097.csv) include
17 fixtures, two encodings and four configurations. Each row lists median
milliseconds per call, coefficient of variation, fractional noise threshold,
median process peak RSS and executable size in bytes, percentage time change
against baseline, the slowdown flag, peak retained plan bytes and diagnostic
counts. Empty baseline counters were unavailable. The audit checked the 24
binary hashes, all 136 native outputs against Node, and 1,496 timing and RSS
receipts against the summary. Diagnostics ran in separate processes.

| Fixture                      | Encoding | Baseline ms | Disabled ms | First ms | Reuse ms |
| ---------------------------- | -------- | ----------: | ----------: | -------: | -------: |
| 1,000 objects with long keys | UTF-16   |      15.619 |      15.631 |    7.765 |    7.598 |
| 1,000 objects with long keys | UTF-8    |      16.045 |      15.960 |    6.186 |    6.219 |
| 100,000 events               | UTF-16   |      66.370 |      66.080 |   64.747 |   65.816 |
| 100,000 events               | UTF-8    |      46.892 |      47.708 |   45.620 |   45.945 |
| 1,000 unique shapes          | UTF-8    |     0.08095 |     0.08139 |  0.08365 |  0.08383 |

First-use admission cut long-key time by 50.3% and 61.4% respectively, with
one extra native allocation. For 1,000, 10,000 and 100,000 events, the first
object took one shape walk and six quotes. Every subsequent object hit.
The 100,000-event time reductions of 2.4% and 2.7% fall inside the measured
noise bands. At that size first-use added one native allocation, left managed
counts unchanged and increased each timing executable by 155,648 bytes versus
baseline. The disabled variant had the same binary size as first-use.

At 63 and 64 properties, first-use hit 999 times per 1,000 objects. At 65
it hit zero times and made 1,000 walks and 65,000 quotes in each encoding.
The disabled variant also ran faster than baseline at 65, so that difference
cannot establish a cache benefit.

For 1,000 through 100,000 unique shapes the first-use peak stayed at 576 bytes
for UTF-16 and 512 bytes for UTF-8. Reuse held 112 bytes in both. All candidate
runs released the builder and plan storage. The 1,000-shape UTF-8 case exceeded
the 3% noise threshold with first-use (+3.3%, about 2.7 µs extra per call).
It made four extra native allocations for plans with no hits. Reuse avoided
those allocations but still took 3.6% longer. The effect did not consistently
exceed the threshold at larger sizes. Recheck short unique streams on an
independent runner before treating the regression as resolved.

## Implementation history

The historical comparison used the unchanged commit
`9446dc5ebfe888dfe67a9a26fe319f6454679c32`. Step 1 is
`1252189e` (bounded serialization-local key plans). Integration resumes the
preserved `e2924ea61ed50c962b1b71c021d3bed6eeb166b6` implementation through
checkpoint `522fe76c1acb90ca37e790a7bc40de0546482913`. The current milestone-only
follow-up preserves that checkpoint's runtime, regression tests and historical
measurements; it does not select a new production admission policy. The
measurement runner records the exact candidate commit, tree, tracked patch,
fixture/tool hashes, Node version, CPU/OS and GitHub run/attempt in `identity.json`.
The workflow checks out both revisions on the **same hosted Ubuntu x64 runner**,
builds them sequentially, and uses the candidate's fixture source for both.
It does not implement or adopt the independent #731 benchmark project.

The retained integration registers `json-plans` in the builtins suite, formats the
interrupted authored files, and protects only the exact historical smoke directory from
Prettier. Runtime review confirms that the invocation's 32/112-byte control
record ends before its cleanup record, that the construction scratch holds all
64 key/length pairs, and that no cache entry outlives its invocation or crosses
output encodings. Per-member shape/slot checks, value conversion and exception
cleanup retain the existing continuation without replaying user effects.

The integration also counts shaped `Object.keys` reconstruction above the
64-property fast-path limit; a zero in that boundary cell would otherwise hide
the generic path's shape walk. Regression fixtures warm the layout twice before
testing conversion-driven mutations, so reuse admission exercises an already
admitted plan. The complete semantics comparison checks the Node exit status.
UTF-16 regression output uses complete scalar-valued text (JSON escapes lone
surrogates in keys/values); UTF-8 additionally uses the native hex encoder for
exact bytes. Constructing a UTF-16 Buffer in JavaScript solely to render hex
caused the original GC-stress test to time out at 180 seconds. Avoiding that
test-only allocation loop preserves coverage; hosted verification still retains
complete UTF-16LE and UTF-8 output files and compares every byte.

## Admission experiments and cache budget

`NONA_JSON_PLAN_ADMISSION=disabled|first|reuse` is a private **compile-time**
selector, included in the compiler's runtime-cache identity. It is not a runtime
environment switch in generated executables. Unset means `first`.

| Policy   | Admission                                                 | Fixed control/tracking bytes | Native plan bound |
| -------- | --------------------------------------------------------- | ---------------------------: | ----------------: |
| disabled | Previous shaped/key-list paths, no plan allocation        |                           32 |                 0 |
| first    | First eligible occurrence                                 |                           32 |            65,504 |
| reuse    | Second occurrence while remembered in an eight-shape FIFO |                          112 |            65,424 |

Every invocation has at most four immutable plans and a **65,536-byte total
requested cache budget**, including the fixed stack control/tracking above.
Reuse admission scans eight pointers, with a bounded cursor; no map or growing
admission history exists. Observations older than eight distinct misses may be
forgotten. Already admitted plans remain pinned until invocation cleanup under
every policy. Admission stops when four plans exist. Oversized keys/plans and
records above 64 properties use uncached keys. The selector changes only
admission. All policies share the same value reads and conversions.

This budget is per invocation. Reentrant invocations own independent caches, so
process-wide diagnostic peaks can exceed one invocation's budget. Existing
serializer frames, fixed construction scratch, output builders and host allocator
bookkeeping are outside it. Diagnostic allocation prefixes are reported
separately. Immutable shapes and their original keys already have process-lifetime
storage; growing total native memory/RSS under unique shapes must not be described
as cached-fragment growth. The cache stores neither values nor object-slot
addresses. See the [cache guarantees](runtime-memory.md#serialization-local-key-plans).

## Counters and output validation

`NONA_MEMORY_DIAGNOSTICS=1` enables private x64 counters; production timing
binaries omit them. Fields extend the existing diagnostic ABI by appending:

- `jsonPlanMisses`: eligible lookup attempts without an existing plan, including
  disabled, deferred and rejected admission.
- `jsonPlanShapeWalks`: key-order reconstruction passes in plan construction or
  the previous shaped-key snapshot path, including shaped `Object.keys` snapshots
  above 64 properties. It excludes `toJSON` eligibility scans, shape
  materialization, dictionary and Proxy enumeration; it counts passes, not
  individual chain nodes.
- `jsonPlanKeyQuotes`: actual key quote writes, both fragment construction and
  uncached keys, including keys later omitted. Value-string quoting is excluded.
- `jsonPlanRetainedCurrent/Peak`: native plan payload plus fixed stack cache
  control/admission tracking, summed across active invocations.

Existing `jsonPlanBuilds/Hits` count successful construction/reuse;
`jsonPlanCurrent/Peak` count native payload bytes only. Native cache allocations
use the existing instrumented `HeapAlloc/HeapFree` boundary and are already in
`nativeAllocations/nativeRequested`; never add subset counters to owning totals.
Reset clears event counts/peaks while preserving current live counts. No new
counter instructions exist in ordinary binaries.

The runner fails if event counters do not demonstrate reuse/avoided quoting,
if native allocation totals exclude successful plans, if a cache remains live
after return, or if unique-shape cache peaks grow between sizes. Targeted tests
also verify cleanup after throws, explicit GC between uses, alternating shapes
and the original side-effect regressions under every admission policy.

Verification processes independently serialize fresh fixtures in Nona and Node.
String output is written as complete little-endian UTF-16 code units; byte output
uses `nona:json` `stringifyToBuffer` and Node's `Buffer.from(JSON.stringify(...))`.
The parent compares **every byte**, retaining the complete outputs and SHA-256
identities. Side-effect fixtures run separately for the two encodings; serializing
one mutable fixture twice would change the observable workload. Existing step-1
coverage for escaped/Unicode keys, omissions, prototype mutations, accessors,
Proxy, dictionary mode, nested conversions and reentry remains in place.

## Hosted protocol and raw artifacts

[PR #794](https://github.com/nona-friends/nona/pull/794) targets v0.40.0 with
`enhancement`, `complex`, `full-ci` and `gc-stress`.

The [JSON plan workflow](../.github/workflows/json-plans.yml) compares each
PR head against the exact base SHA in the same GitHub event. The driver reads
the event independently and rejects a missing or malformed base SHA, a
different checkout or tracked changes in the baseline. Manual dispatch and
local smoke runs use `565271a245af91b4de625ebf91ed5a95129221a0`.

Compare the 65-property fallback in both encodings and the 1,000 unique
shapes in UTF-8 with that base. The disabled policy still uses the candidate
compiler. Keep the earlier measurements separate from this comparison.

```sh
npm ci
npm run build
node --test --test-concurrency=1 bench/json-plans.test.mjs
# Use a separate checkout inside this checkout at the selected base SHA.
npm ci --prefix work/json-plans-before
(cd work/json-plans-before && npm run build)
node bench/json-plans.mjs --before-root work/json-plans-before --out work/json-plans-evidence/comparison
```

Full runs reject local/self-hosted machines. The workload matrix includes the
issue's exact six-field event fixture at 1,000, 10,000 and 100,000 objects;
alternating and 128-shape polymorphic arrays; unique streams at those three sizes;
a unique prefix followed by repeated records; long escaped Unicode keys;
63/64/65-property records; nested objects/arrays; accessor-backed generic JSON;
and unrelated number-array and long-string controls. Both encodings run every
case. Baseline, disabled, first and reuse are adjacent in rotating order over
11 fresh-process repetitions. Each process warms up twice, then times 20 calls
(three for cases with count at least 100,000). Fixture creation, compilation,
I/O, output checking and warmup are outside the timer. Loop overhead is shared.
Managed output allocation and normal GC remain part of production execution.

Production reports retain per-call samples, median, min/max, mean, standard
deviation and coefficient of variation. GNU time records peak RSS separately:
this is the **whole process**, including fixture creation and warmup. Generated
production binary sizes are recorded per policy and encoding. A second process
uses diagnostic binaries to report managed/native allocation counts, native
requested storage and cache current/peak bytes for one serialization. These
diagnostic runs are not timing samples. `sampleProcess` from
`bench/lib/json-memory.mjs` retains sampled RSS and phase markers; sampling is a
lower bound and must not replace the production GNU-time peak.

The workflow uploads `json-plans-<candidate SHA>-<attempt>` for 90 days:

- `comparison/identity.json`, `source.patch`, `binaries.json`, retained sources
  and build logs identify the source/environment/images.
- `comparison/timing.json`, per-process `timing-*.stdout.txt`, `rss-*.txt` and
  `summary.json` retain production evidence and variability.
- `comparison/diagnostics.json` and `diagnostic.raw.json` retain allocation,
  reuse and retention evidence.
- `comparison/verification.json`, Node/native `output.bin` and process statuses
  retain independent full-output comparisons.
- `comparison/report.md` includes timing, RSS, binary size and allocation tables.

The separate `json-plans-regressions-<OS>-<SHA>-<attempt>` artifacts retain full
JSON GC-stress results on Windows and Linux. Full `check` and relevant native
platform validation remain the existing PR workflows enabled by the required
labels. All three kinds of hosted evidence must name the final candidate SHA.

## Milestone follow-up verification (2026-12-20)

The local metadata check evaluates the actual PR gate's rendered string-equality
comparisons for 11 cases. Before correction it rejected v0.40.0 and accepted the
obsolete v0.43.0 target. After correction it accepts v0.40.0 with all required
labels, including when unrelated labels are present; it rejects obsolete, wrong
or missing milestones, each missing required label, and either conflicting type.
The check and results are retained under `work/json-plans-local/verify-gate.mjs`
and `gate-results.json`. MSYS Bash cannot initialize in this sandbox
(`NtCreateDirectoryObject` access denied), so this verifies the gate's metadata
decisions locally, not an executed Actions job.

Fresh verification on Node v26.9.0 passed `npm run build` and all 18 tests in the
targeted command below (0 failures, 0 skips, 122.120 seconds). The run used
`NONA_GC_STRESS_SCOPE=all`, test concurrency 1, affinity mask 3 and BelowNormal
priority. Its log is `work/json-plans-local/milestone-tests.log`; native/oracle
execution evidence is in `work/json-plans-local/milestone-executions/`. This
rechecks complete string/byte output under all three policies and bounded-cache
cleanup; it is not a full suite or a performance comparison. No runtime or
cache-budget guarantees changed; first-use remains provisional until hosted
comparison. A read-only review of this follow-up found no blocking findings.
`npm run format:check` passed for the repository, and `npm run check:doc-links`
checked 2,415 links in 337 documents. Logs are retained as
`work/json-plans-local/milestone-format.log` and `milestone-doc-links.log`.

Staging this follow-up also failed with permission denied creating `index.lock`
in the shared Git directory outside the writable checkout. No commit was created
by this worker. The two-file changes remain on `nona/issue-732` for the coordinator
to commit; `work/json-plans-local/milestone-followup.patch` retains the handoff.
Suggested commit subject: `Align JSON plan admission gate with v0.40.0 (#732)`.

## Local mechanical evidence (2026-12-20)

The resumed integration passed 18 targeted tests on Windows x64 with Node
v26.9.0. All test files ran sequentially with GC stress enabled, affinity mask 3
and BelowNormal priority. The final command was:

```sh
NONA_GC_STRESS_SCOPE=all node --test --test-concurrency=1 --test-name-pattern='JSON .*plan|#732|suite' bench/json-plans.test.mjs dist/tests/suites.test.js dist/tests/json-plans.test.js dist/tests/json-memory.test.js
```

This includes five benchmark-tool checks, five plan memory/cleanup tests, six
admission/complete-output tests and two manifest checks. Both encodings match
Node under disabled, first-use and reuse admission. Mutation fixtures warm the
plan before user code, and the 63/64/65 boundary asserts builds, hits, quoting
and shape-walk counts. Full suites and long measurements were not run locally.
The log and source/output/image identities for each native/oracle execution are
retained locally under `work/json-plans-local/validated-tests.log` and
`work/json-plans-local/validated-executions/`; these are targeted validation,
not hosted acceptance artifacts. `npm run build`, formatting of all authored
changes and `npm run check:doc-links` also pass.

The prior worker could not stage changes because its sandbox denied `index.lock`
in the shared Git directory. That historical blocker did not lose the integration:
the coordinator preserved all 16 files in checkpoint
`522fe76c1acb90ca37e790a7bc40de0546482913`, and this follow-up started from that
clean head. The earlier handoff patch at
`work/json-plans-local/implementation.patch` is historical, not the current
uncommitted state. No PR or hosted run has been created by this worker.

Earlier smoke commands in this checkout:

```sh
npm run build
node --test --test-concurrency=1 bench/json-plans.test.mjs dist/tests/json-plans.test.js
node bench/json-plans.mjs --smoke --out work/json-plans-smoke-1
npm run format
npm run check:doc-links
```

The [retained smoke identity](../bench/json-plan-evidence/2026-12-20-smoke/identity.json)
records Node/Windows/CPU details and the dirty parent commit; the
[compiler patch](../bench/json-plan-evidence/2026-12-20-smoke/source.patch)
records the exact unformatted runtime changes used for that smoke. These are
uncommitted-source smoke measurements, not a final-commit benchmark. Retained
fixture sources accompany the [raw production samples](../bench/json-plan-evidence/2026-12-20-smoke/timing.json),
[diagnostic snapshots](../bench/json-plan-evidence/2026-12-20-smoke/diagnostics.json),
[binary identities/sizes](../bench/json-plan-evidence/2026-12-20-smoke/binaries.json)
and [complete comparison results](../bench/json-plan-evidence/2026-12-20-smoke/verification.json).
The full outputs/build logs remain under `work/json-plans-smoke-1` locally.
The smoke has one timing sample per cell, no unchanged-baseline compiler and no
Windows GNU-time RSS. Its time/RSS/binary figures are not performance acceptance.

For 12 event records in UTF-16:

| Policy   | Builds | Hits | Misses | Key walks | Key quotes | Retained peak bytes | Native allocations |
| -------- | -----: | ---: | -----: | --------: | ---------: | ------------------: | -----------------: |
| disabled |      0 |    0 |     12 |        12 |         72 |                  32 |                  5 |
| first    |      1 |   11 |      1 |         1 |          6 |                 392 |                  6 |
| reuse    |      1 |   10 |      2 |         2 |         12 |                 472 |                  6 |

At both 40 and 400 unique objects, UTF-16 retained peaks were 32 / 576 / 112
bytes for disabled / first / reuse. Both encodings returned current cache bytes
to zero and all 18 full-output comparisons matched Node. Total native allocations
still grow with unrelated serializer/output storage: the cache subset plateaus.

## Remaining validation

Review the short unique-shape result above and require full CI and the
applicable platform checks on the final revision. If runtime or benchmark
code changes, repeat the hosted comparison and JSON stress tests.
