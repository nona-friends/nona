# Capturing RegExp cost profile (#713)

Ordinary executables specialize a literal prefix, one greedy ASCII digit
capture and a literal suffix. The candidate avoids the intermediate typed
capture-bound array in public `exec` while keeping independently owned private
`execute` results.

## Hosted comparison

[Run 49821244206, attempt 1](https://github.com/40oleg/nona/actions/runs/49821244206)
measured the preserved diagnostic baseline
`97c7af75fc80585e3d1574fbbeb2fe886ce172bf` and candidate and driver
`61f84276aa1125836cf201a45e25b8c648c09cd0`. The original log-scan fixture ran
at `SCALE=1` on one hosted Ubuntu 24.04 x64 runner with Node.js 26.9.0.
All ten recorded runs per variant returned checksum **124766569**.

| Variant               | Median execLoop (ms) |    Q1–Q3 (ms) |    Range (ms) | Allocations in the focused capture loop |
| --------------------- | -------------------: | ------------: | ------------: | --------------------------------------: |
| Node.js               |                20.20 |   18.17–37.62 |   16.73–49.09 |                             Unavailable |
| Baseline              |               604.83 | 603.97–611.03 | 599.11–620.88 |                               2,400,005 |
| Scalar capture bounds |               269.36 | 267.73–273.79 | 266.33–276.73 |                               1,400,005 |

The scalar-bounds candidate reduced the median by 55.5%. At 13.34× the
Node.js median, it fell short of the 5× target. The diagnostic build saved
200,000 capture buffers over the same number of matches. Public result
materialization and `lastIndex` work accounted for the largest exclusive
diagnostic phase, with a median of 1,316.53 ms under instrumentation.
Substring work was measured separately at 317.36 ms. The phase instrumentation
does not estimate the percentage of uninstrumented runtime.

The non-capturing control changed from 494.82 to 497.11 ms with overlapping
ranges and 1,400,005 allocations in both cases. The end-to-end executable
grew from 5,627,904 to 5,660,672 bytes, with one serial build per variant
at 3.019 and 3.054 seconds. The Pike witnesses agreed with Node and the
forced fallback in all eligible cases, including the exercised switch.

The raw artifact `regexp-capture-49821244206-1` (ID `17013148902`, SHA-256
`f584f2567257000b365a7e04626f0178f740eac0fa8779ea874f5f94112c8bdd`)
contains the exact commit pins, samples, allocator totals, phase distributions,
Pike witnesses and every build receipt. The Linux and Windows RegExp jobs
passed on that scalar-bounds revision.

### Native search and materialization

[Run 49831096866, attempt 1](https://github.com/40oleg/nona/actions/runs/49831096866)
measured native materialization at candidate and driver
`462a9564cd00b59c9b2cae97ab802d2c1373fa28` against the same diagnostic
baseline. It used one hosted Ubuntu x64 runner, Node.js 26.9.0 and ten
`SCALE=1` samples per variant. Every sample returned **124766569**.

| Variant       | Median execLoop (ms) |    Q1–Q3 (ms) |    Range (ms) | Allocations in the focused capture loop |
| ------------- | -------------------: | ------------: | ------------: | --------------------------------------: |
| Node.js       |                16.35 |   15.96–16.65 |   15.68–47.76 |                             Unavailable |
| Baseline      |               589.95 | 588.80–590.45 | 587.69–592.89 |                               2,400,005 |
| Native result |                82.69 |   82.55–83.76 |   82.03–86.88 |                               1,200,005 |

The native candidate reduced the median by 86.0% and was 5.057× Node.js.
It exceeded the 5× target by 0.93 ms. The non-capturing control medians
were 482.79 and 482.09 ms with overlapping ranges. The executable grew
from 5,627,904 to 5,664,768 bytes and single serialized builds took 3.095 and
2.994 seconds. The raw artifact `regexp-capture-49831096866-1` (ID
`17021820816`, SHA-256
`5a4edb4387537644a5bb4806e2d172f2a156f78802d7515d7408139a69e318b7`)
retains the diagnostics, phase and allocator distributions and source pins.
The guarded `lastIndex` write is a subsequent revision that requires its
own timing and cross-platform regression results.

## Capture and result ownership

Eligibility requires a mandatory literal prefix, one greedy captured `\d+`
and a nonempty literal suffix starting with a non-digit. After a rejected run,
search resumes at the first prefix whose capture could start past the run.
This bounds repeated scans while preserving overlapping prefixes that can
reach a different suffix.

Public `exec` consumes the bounds without preparing VM registers. The native
path for unnamed captures without indices creates a fresh match array and
its own data properties. Named captures, indices and unsupported shapes retain
the corresponding VM paths. Private `execute` returns fresh capture bounds.
The allocation ownership rules are in the
[runtime reference](../../docs/runtime-memory.md#regexp-capture-result-ownership).

The [public native oracles](../../tests/regexp-exec-captures.test.ts) explicitly
enable GC stress. They cover digit matches, near misses, overlapping prefixes,
unsupported shapes and flags, optional/named/unmatched groups, empty matches,
Unicode, sticky starts, `lastIndex` coercion/reset/read-only failures, retained
public results, reentrant coercion and prototype hooks. Ordinary-source VM
tests independently compare the specialized path with Node and forced general
execution, check eligibility, and assert that eligible public calls need no
VM program or capture-bound buffer.

The hosted regression selects all compiled RegExp test files on both hosts.
`NONA_GC_STRESS=on` prevents inheriting the ordinary PR shard's `off` override.
Legacy controls with explicit `gcStress: false` retain that mode, including
large Unicode/property workloads and timing controls.

## Reproduce and retain evidence

The **RegExp capture cost profile**
([workflow source](../../.github/workflows/regexp-capture-profile.yml)) runs before
merge on a same-repository PR from **`nona/issue-713` to `main`**. Opening, reopening,
marking ready or synchronizing that PR triggers profiling only when the workflow,
probe/measurement sources, log scan, compiler/runtime, RegExp tests or package files
change. Forks and other branches do not run this experiment. The workflow keeps
`contents: read` and `persist-credentials: false` on every checkout.

The PR run defaults to **10 measured samples at SCALE=1** with the preserved
`97c7af75` diagnostic baseline. Both candidate and driver are the **exact PR head
SHA**, never the synthetic merge commit in `github.sha`. One resolution job
validates all three full commit IDs and the 10–100 sample limit; both profile and
Linux/Windows regression jobs consume those outputs and verify their checkouts
before building. The driver's smoke programs are built with the selected
candidate, including when a manual run pins an older candidate. Both measured
compilers must contain the diagnostic export; historical revisions without it
fail explicitly.

After the harness pushes/opens the PR (no merge or label toggle is required), find
and download its evidence with:

```sh
gh run list --repo nona-friends/nona --branch nona/issue-713 --event pull_request \
  --workflow regexp-capture-profile.yml
gh run view <run-id> --repo nona-friends/nona
gh run download <run-id> --repo nona-friends/nona \
  --name regexp-capture-<run-id>-<attempt> --dir bench/results/regexp-capture-hosted
```

Manual dispatch remains available **after the workflow exists on the default
branch**, even when `--ref` selects another branch; see
[GitHub's dispatch requirement](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
Baseline defaults to `97c7af75`; an omitted candidate uses the selected workflow
commit, which also supplies the driver. To repeat the initial baseline against
itself with the current driver, explicitly pin `candidate` to the baseline:

```sh
gh workflow run regexp-capture-profile.yml --repo nona-friends/nona \
  --ref <profiling-workflow-ref> \
  -f candidate=97c7af75fc80585e3d1574fbbeb2fe886ce172bf -f runs=10
```

The workflow builds both pinned compilers sequentially, then runs all variants
on **one GitHub-hosted Ubuntu 24.04 x64 runner**, Node.js **26.9.0**, `SCALE=1`.
The scoped PR trigger supplies the first pre-merge comparison; an ordinary push
without that PR does not dispatch it. The hosted equivalent
after checking out/building both revisions is:

```sh
SCALE=1 node bench/regexp-capture/run.mjs baseline candidate \
  bench/results/regexp-capture 10
```

The driver requires `GITHUB_ACTIONS=true` and `RUNNER_ENVIRONMENT=github-hosted`.
It refuses long local runs, dirty tracked sources (including the driver), fewer than ten runs,
different log-scan sources, checksum mismatches, missing native allocator counts
and a Pike corpus without a witnessed switch. It uses
[`measure.mjs`](../lib/measure.mjs) and [`stats.mjs`](../lib/stats.mjs).
Each variant gets an excluded process warm-up. End-to-end and focused programs
also execute an untimed warm-up **inside each measured process**. Processes run
serially with their order rotated on every pass. Wall/RSS include warm-up and
startup; compare the second invocation's `execLoop`, not process wall time.

The original [`log-scan.js`](../real/log-scan.js) is unchanged. Its exact body is
wrapped in a function called twice; the first JSON line is excluded and the last
must have **check=124766569** on every run. Subject generation for focused probes
is extracted from the same source, before `let check = log.length`. Every focused
mode must find 200,000 matches, sum **99480900** and reset `lastIndex` to zero.
The non-capturing control uses `/took \d+ms/g` on the identical subject, summing
the digits sliced from the full match.

Download the `regexp-capture-<run>-<attempt>` artifact. It contains:

- `metadata.json`: full source and driver commits, package/runtime versions,
  machine/kernel/CPU/governor, event, hosted runner receipt, run URL/attempt, scale
  and original-source SHA256.
- `raw.json`: stdout and the measurement helper's stderr tails, statuses, wall/RSS, excluded warm-ups and measured
  samples, including complete Pike evidence. Written after every process, before
  validation; partial runs retain their failure evidence.
- Generated probe sources, native executables, per-build receipts and
  `builds.json` with serial compiler process wall time, peak RSS and image bytes.
  Build time includes compiler startup. Sizes are the corresponding probe image,
  not an application-wide or stripped-text estimate.
- `summary.json` and `report.md`: n, median, Q1/Q3, IQR and min/max for every
  measured metric; candidate/Node and baseline/Node `execLoop` ratios against the
  issue's 5× target, non-capturing controls, native allocations, diagnostic phases
  and the largest measured diagnostic phase. No percentile is inferred from a
  single sample. Link the hosted run and artifact in the follow-up result report.

## Counting and attribution boundaries

There are three separate builds per focused native experiment:

1. **Uninstrumented**: public `RegExp.exec` timings, including the failed terminal
   call, numeric accumulation and checksum validation outside the timed loop.
2. **Allocation-only**: the same public loop, with post-return wrappers for
   `rt.alloc` and `rt.allocRaw`, following
   [`gui-allocation-counter.ts`](../../tests/helpers/gui-allocation-counter.ts).
   Calls from `rt.allocRawSlow` to `rt.alloc` are excluded: the outer wrapper
   counts that completed allocation once. Wrappers preserve RAX and introduce no
   safepoint or allocation. This is cumulative completed calls, independent of GC
   resetting `rt.blocks`, not live objects, bytes or malloc calls.
3. **VM diagnostics**: a separate source export with nested exclusive phase timers
   and counters. Its timings and allocations never enter performance ratios.

The allocation snapshot begins immediately before the timer/scan call and ends
immediately after the end timer. It excludes subject generation, runtime startup,
warm-up and reporting/JSON serialization; includes RegExp construction inside
`scan`, every successful and terminal failed exec, accumulation, timer calls and
the returned checksum record. The getter itself is an allocation-free native leaf.
Instrumentation is applied after code generation only to the allocation image.
Node runs have **null allocations**: V8's internal allocations are not exposed by
this probe. Heap deltas, GC events and semantic result counts are not substitutes
for completed allocator calls, so no Nona/Node allocation ratio is reported.

The diagnostic VM wraps `compile`, `prepare`, `search`, `run`, `exec`, `indices`,
`pikeCompile` and `pikeSearch`. Nested elapsed time is subtracted from the parent;
separate timers cover prefix/first-unit search, capture-bound copying and string
slicing. `exec`'s residual is public materialization plus lastIndex/property work;
`search`'s residual includes register reset, candidate filtering and match-record
allocation. `run` is matching, including backtracking. `prepare` includes assembly
and pool growth when cold; the measured warm loop normally reuses them. Compile
cache hits are included. `substring` counts every VM slice, including parsing or
matching slices if any occur, not only captured strings. Named groups can request
an additional slice. `substringUnits` counts requested UTF-16 units, not copied
bytes: engines may share storage. Phase timer dispatch and diagnostic record
allocations bias these numbers; the report calls the largest phase an instrumented
estimate, not an uninstrumented percentage.

Direct diagnostic cores run outside the prelude's private scope. Their image
builder installs diagnostic-only aliases that tail-jump to the existing
`rt.regexpScan.code` and `rt.arrayAppendInternal.fn.code` helpers. Thus search and
result appending in the VM probe use the native operations. The separate
digit-capture builtin is used by the public uninstrumented and allocation-only
images. The direct VM probe measures its JavaScript counterpart. The driver requires both
native-helper receipts; it rejects a scalar/generic substitute. Other captured
intrinsics are the pristine built-ins at probe startup. The native public exec
dispatcher/coercion path is covered by uninstrumented timings, outside the direct
core's phase attribution. Snapshots copy counters/timings so later warm-ups cannot
mutate earlier records.

`candidatePositions` counts positions actually presented to the literal filter
or matcher after prefix/first-unit scanning, including rejected positions. It
does not count SIMD lanes or skipped input units. `captureCopies` counts successful
match-bound buffers, and `captureBounds` the assigned capture slots (two per
group, including unmatched sentinels; unused slots 0/1 excluded). Pike per-thread
array copies and copied slots have separate counters. `publicResults` counts
successful public match arrays, not internal match records or auxiliary objects;
`indexPairs` counts actual allocated pairs: one for the full match and one
for each participating capture when `d` is enabled. Named entries reuse their
numbered pair (#742), including the scalar digit-capture path. Unmatched captures
and results without `d` allocate no capture index pairs. Cache churn (#744)
remains separate work.

The candidate also records `digitSearches`, `digitHits` and
`captureBuffersSaved`. Eligible public calls increment the last counter instead
of `captureCopies`/`captureBounds`; private `execute` still counts its fresh bounds
array. The old diagnostic `digits` experiment and forced `first-unit` control
continue to allocate bounds. `digitRun` is included in the matching phase of the
report; both production search implementations contribute to `search`.

Every diagnostic statement in the runtime template has `@@DIAGNOSTICS` markers.
`vmCore` strips these regions for ordinary compiler validation and native
preludes; no environment variable or runtime branch enables them. The explicit
`regexpVmDiagnosticSource` and `regexpVmDiagnosticPrelude` exports retain them.
Tests assert this
exclusion and compare ordinary, diagnostic and Node results, including native
GC-stress execution. This is a bench/test contract, not a public RegExp API.

## Search and fallback experiments

All three diagnostic capture modes run the identical subject and public result
materialization:

- `production`: the selected compiler's ordinary path. The baseline uses the
  general matcher; the candidate specializes eligible captures without an
  intermediate capture-bound array.
- `first-unit`: scan for the literal prefix's first unit, then use the same
  general matcher/filter, bypassing the production specialization. Native runs use the actual allocation-free first-unit scanner
  in [`regexp-scan.ts`](../../src/runtime/regexp-scan.ts); a scalar host substitute
  exists for direct test cores without diagnostic aliases. The benchmark requires
  `nativeFirstUnit` and `nativeAppend` to be true.
- `digits`: benchmark-only literal-prefix search plus a mandatory captured greedy
  `\d+` and a literal suffix beginning with a non-digit. Eligibility requires
  exactly one capture, nonempty literal prefix/suffix, and no `i/m/s/u/v` flags,
  lookarounds, alternatives, optional groups or backreferences. Unsupported shapes
  throw, never silently take an experimental path. Sticky starts are respected.

The Pike corpus separately includes ordinary success, pathological failure,
ambiguous success and ineligible backreferences/lookaround/nullable repeats/Unicode.
It records ordinary-budget and zero-budget results, eligibility, actual `pikeEntries`, actual `pikeSwitches`, backtracks at
the last switch, active-state samples/total/peak, register-copy counts and result
bounds. Every eligible case is also run through **explicit `forcePike`**, after
prepare and eligibility compilation, independently of any backtrack budget. Its
full bounds must equal both results and the generated Node `d`-indices oracle. Setting the budget to zero alone does
not establish fallback entry; an ordinary successful digit match can have zero
entries. Active states are consuming/MATCH threads at each input position, not
epsilon visits. This separates pathological fallback cost from capture success.

Hosted regression jobs run all RegExp test files on Linux and Windows with
concurrency 1; diagnostic and new public capture cases explicitly enable GC stress.
See the acceptance status above for remaining mixed-mode coverage limits and
pending optimization acceptance.

For a small local correctness check after `npm run build` (three matches, no
performance conclusion), run:

```sh
node --test --test-concurrency=1 bench/regexp-capture/smoke.test.mjs
node --test --test-concurrency=1 bench/regexp-capture/revisions.test.mjs
```

This checks generated public/diagnostic/Pike programs against Node, allocator
snapshots, capture/substrings/result counts and both native helper aliases.
Distractor prefixes verify the candidate-position difference between first-unit
and prefix search. The Pike failure subject is reduced **before** constructing
the Node oracle; replacing only the generated source still evaluated the full
28-character pathological expression during a supposedly tiny local check.
The diagnostic native probe uses GC stress.
It writes only ignored files under `bench/results/regexp-capture-smoke`.
