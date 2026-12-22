# String workload profiling for #714

The [string performance investigation](https://github.com/nona-friends/nona/issues/714)
compares a candidate against the published v0.38.0 compiler at
`f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c`. The comparison keeps that
baseline fixed when incorporating the [RegExp capture optimization](https://github.com/nona-friends/nona/pull/755).

## Latest accepted profile — 2026-12-20

[Integrated hosted run 50635687258](https://github.com/nona-friends/nona/actions/runs/50635687258)
passed the Linux and Windows regressions and the profile on candidate
[`70ee9dcb`](https://github.com/nona-friends/nona/commit/70ee9dcbbfd69c4a9297d9ed5d3db44fc73b9ada).
The unchanged combined Lodash strings phase decreased from 26,428.227 ms to
669.945 ms against 70.510 ms for Node.js on that runner, meeting the 10×
target at 9.501×. The whole-process original Lodash ratio to Node.js was 8.274;
the plain replaceAll control took 20% longer than the baseline while peak RSS
fell by 20,248 KiB. The [raw profile artifact 17371029286](https://github.com/nona-friends/nona/actions/runs/50635687258/artifacts/17371029286)
is 83,958,932 bytes, SHA-256
`8c9be63489754184b2ec553abf28f70cdc7c9477bd4e0139b955e3bcdd75aa9b`.

### Earlier accepted profile on the pre-integration head

[Hosted run 50609129391](https://github.com/nona-friends/nona/actions/runs/50609129391)
completed successfully on exact candidate
[`80ae82e5`](https://github.com/nona-friends/nona/commit/80ae82e5b0032eefc5d49e320133176d61be010b),
including Windows and Linux regression jobs. The unchanged combined Lodash
strings phase decreased from 34,530.191 ms to 989.544 ms, compared with
101.404 ms for Node.js on the same runner. The candidate / Node ratio of
9.758× meets the 10× target.

The whole-process medians below use the original scale-1 inputs and ten
fresh measured processes per row. All workload checks matched.

| Case                     | Baseline ms | Candidate ms | Node.js ms | Candidate RSS delta KiB |
| ------------------------ | ----------- | ------------ | ---------- | ----------------------- |
| camelCase                | 18,550      | 750          | 160        | +2,058                  |
| kebabCase                | 14,885      | 460          | 140        | −6,768                  |
| capitalize               | 930         | 180          | 100        | −32,100                 |
| Original Lodash          | 37,630      | 3,950        | 410        | −71,924                 |
| Original Marked          | 4,200       | 2,885        | 120        | +756                    |
| Plain replaceAll control | 380         | 460          | 230        | −20,248                 |

The original Lodash checksum stayed at 1,808,687; allocation-request counts
decreased by 58,104,550 and diagnostic payload bytes by 1,458,720,441.
These counters describe requests and payloads separately from RSS.
The plain replaceAll control became slower by 21.05% in whole-process
time while peak RSS fell, and the Marked checksum stayed at 56,560.
The hosted [raw profile artifact 17360204987](https://github.com/nona-friends/nona/actions/runs/50609129391/artifacts/17360204987)
is 83,909,385 bytes, SHA-256
`89e738b17b24694eda07fddc87a1df5112c6f94835f4f799b2917ce6133d8894`.
It retains all distributions, counters, test checksums and comparison reports.

## Earlier evidence status

The [first profile](https://github.com/nona-friends/nona/actions/runs/49870364844)
measured `b7f6be5fd13777f45221659da714e4547c27b19c` before the RegExp change.
Ten scale-1 measurements on the same Linux x64 host gave median Lodash strings
times of 18,723.227 ms for the baseline, 19,050.231 ms for the candidate and
59.834 ms for Node.js. The **318.39×** candidate ratio failed the **10×** target.
The checksum stayed at 1,808,687. Managed allocation requests fell by 650,000
across the combined benchmark, but the original workload still entered the
RegExp VM 5,534,807 times. The candidate spent about 10.11 s in `camelCase`
and 8.16 s in `kebabCase`. These results apply to the earlier source only.

[Raw timings, counters and trace evidence](https://github.com/nona-friends/nona/actions/runs/49870364844/artifacts/17038133421)
have SHA-256 `f763ff1c3a5c10900150ceb83479a6a816beaef4a126d6aa87a33a18bbdf454e`.
The [integration PR](https://github.com/nona-friends/nona/pull/763) tracks
subsequent exact-source results. The hosted profile and correctness jobs
independently check repository identity, owner and branch. Each checks out the
same pushed commit. A profile failure leaves the correctness evidence available.

## Reproduction and pins

The [hosted workflow](../.github/workflows/string-profile.yml) admits only the
owner's same-repository `nona/issue-714` branch pushes, or manual dispatch on that branch
once GitHub recognizes the workflow. Its `push` trigger permits the initial experiment before a PR or merge. One
Ubuntu 24.04 Linux x64 runner uses Node **26.9.0**, sequential child processes,
the pinned baseline and a separate checkout of the exact pushed commit. It builds both
compilers and rotates Node, baseline and candidate process order. Permissions
are read-only; partial evidence uploads even on failure.

```sh
cd baseline
npm ci --no-audit --no-fund
npm run build
cd ../candidate
npm ci --no-audit --no-fund
npm run build
node --test --test-concurrency=1 dist/tests/string-profile.test.js dist/tests/suites.test.js
node bench/real/fetch.mjs
node scripts/string-profile.mjs --baseline-root ../baseline --out work/string-profile --runs 10
```

The runner rejects local/self-hosted full experiments, reused output directories,
dirty baseline compiler sources, source-SHA mismatches, floating references and
fewer than ten measured runs. `--baseline-sha` accepts an explicit full SHA for
the later integrated comparison; retain this initial independent baseline.

Lodash **4.17.21** and Marked **12.0.2** are pinned by
[`fetch.mjs`](../bench/real/fetch.mjs). The manifest records entry-file SHA-256
hashes, both commits, workload hashes, runtime/OS/CPU, memory and run settings.
Node and Nona consume identical library/workload files. Original workloads are
checked against their pinned Git source before running.

## Timing and correctness protocol

| Case                | Work at `SCALE=1`                               | Timed boundary                                               |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------ |
| `camelCase`         | 50,000 calls on `u.name + " " + u.city`         | Original argument concatenation, helper and `.length` sum    |
| `kebabCase`         | 50,000 calls on `u.city + "_" + u.id`           | Original argument concatenation, helper and `.length` sum    |
| `capitalize`        | 50,000 calls on `u.name`                        | Helper and `.length` sum                                     |
| `marked-lex`        | Five lexes of the original 200-section document | `marked.lexer(doc)` only                                     |
| `marked-parse`      | Five renders of prebuilt tokens                 | `marked.parser(tokens)` only                                 |
| `replaceAll`        | Original 200,000-line generated log             | One plain `replaceAll("request ", "req#")`                   |
| `lodash-original`   | Unchanged original script                       | Process and all original JSON phases                         |
| `marked-original`   | Unchanged original script                       | Process, first parse and five parses                         |
| `log-scan-original` | Unchanged original script                       | Process and all original JSON phases, including `replaceAll` |

The Lodash generator preserves all six advances of the original floating-point
LCG per record, including scores. `Math.imul` would change inputs. User objects
are built outside the helper interval. Markdown section count does not shrink
with SCALE, matching the original. Token preparation is outside both isolated
intervals. Lexing renders once afterward to retain the HTML-length checksum.

Each runtime/case gets one process warm-up and at least ten measured fresh
processes at `SCALE=1`, rotating Node/baseline/candidate order. These are process
warm-ups, consistent with the release protocol; original call counts are not
extended with in-process warm-up loops. `performance.now()` provides phase
milliseconds; GNU time provides whole-process elapsed time and peak RSS in KiB.
The latter includes setup; its elapsed clock has centisecond precision, so use
phase measurements for short helper comparisons. Reports retain median,
interpolated Q1/Q3, min/max and every sample. All warm-up/sample checksums must
match Node. Instrumented timings never enter these tables.

Separate `VERIFY=1` processes compare **complete values**: all 150,000 original
helper strings, Marked tokens/direct HTML/HTML from prebuilt tokens and the
complete plain-string replacement output. Lengths also validate isolated timing
checksums. Cases cover mixed case, punctuation, Cyrillic, non-BMP letters,
combining marks, empty strings, final sigma, İ, ß, emoji and a lone surrogate.
Replacement receipts cover dollar patterns, callbacks, reentrant callbacks,
zero-length Unicode/ordinary matches, receiver/replacement coercion and custom
`exec`/getters. Observable event order must match Node. The diagnostic compiler
must pass the same full receipts. Existing generic semantics tests remain the
broader production contract.

## Attribution and its limits

[`string-profile-instrument.mjs`](../scripts/string-profile-instrument.mjs)
copies a built compiler to its checkout's ignored `work/` directory and patches
only that copy. Unique exact anchors reject drift. No instrumentation is added
to production runtime sources. Timing executables are built and measured before
creating the diagnostic compiler. Its separate native snapshot helper leaves
the ordinary fixed-size heap snapshot API intact.

| Counters                                                                                                                            | Meaning                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source.searchCalls`, `candidates`, `engineRuns`                                                                                    | RegExp searches, candidate-loop visits and backtracking VM entries. Prefix/first-unit skipping, literal collection and Pike fallback have different paths; these are distinct attempt measures.                    |
| `captureArrays`, `captureSlots`, `resultArrays`, `matchRecords`, `matchStringArrays`                                                | Executions of capture/register, public-result, internal-record and collected-string construction sites. Source operations, not heap allocation totals.                                                             |
| `captureUnits`                                                                                                                      | UTF-16 units of participating public capture substrings, including repeated copies.                                                                                                                                |
| `replacementCollections`, `replacementPieceArrays`, `replacementMatches`, `replacementCaptureArrays`, `callbackArrays`, `callbacks` | Replacement construction sites and actual functional replacement calls. Two-phase matching/replacement order is retained.                                                                                          |
| `caseInputUnits`, `caseCodePoints`                                                                                                  | Input UTF-16 units and Unicode code points in native upper/lower mapping. Expansions and sigma context scans cost additional instructions.                                                                         |
| `copyUnits`, `concatCopyUnits`, `flattenCopyUnits`, `builderCopyUnits`, `builderUnitStores`                                         | Disjoint UTF-16 copy sites: native unit copier, flat concatenation, rope leaves, builder bulk append/finalization and builder inline unit stores. Their sum excludes backing-buffer growth and other inline loops. |
| `copyBytes`                                                                                                                         | Generic copier bytes, including non-string data. Overlaps UTF-16 counters; do not add it to them or blindly divide by two.                                                                                         |
| `concat`, `concatLazy`, `flatten`                                                                                                   | Native routine entries, including returns without copying.                                                                                                                                                         |
| `allocCalls`, `allocPayloadBytes`                                                                                                   | Cumulative native managed allocator requests/requested payload bytes. Raw fast successes count once; raw slow paths count through `rt.alloc` once. Excludes headers, class rounding and OS buffers.                |
| `heapAllocCalls/Bytes`, `heapReAllocCalls/Bytes`, `virtualAllocCalls/Bytes`                                                         | Separate raw OS allocation requests/sizes from runtime routines. Reallocation sizes are not net growth. Virtual pages overlap managed payloads; these totals cannot be summed as unique memory.                    |
| `after.native.survivingBlocks`, `survivingCellBytes`                                                                                | Current allocator block/cell-byte snapshot, not cumulative allocation. Lazy sweep can retain unreachable cells; this is not a post-GC reachable-object count. Deltas can be negative.                              |

Native snapshots use preallocated word arrays without collection or callbacks.
The start source-counter copy precedes the final start snapshot; the end
snapshot precedes formatting. Counter objects initialize outside the interval.
Instrumentation can change GC scheduling, heap shape and time. Allocation counts
are diagnostic observations; RSS acceptance uses production timing processes.

Every timing case gets separate baseline and candidate diagnostic executions,
including all three original scripts. For those scripts the runner generates a
copy of the module body with rebased imports and snapshots before input
construction and before the final result logging. Static library imports finish
before the start snapshot. The originals remain byte-for-byte unchanged and are
still the direct inputs to production timing builds. Original allocation totals
cover input construction and all phases together (`module-body`); isolated
helper/stage totals cover only their existing operation interval
(`timed-operation`). These scopes are recorded with each counter row. Diagnostic
checksums must match the uninstrumented Node, baseline and candidate runs.

`counters.md` includes both compilers' absolute request/payload totals and all
production phase medians; `comparison.md` includes their signed allocation
deltas for every case. Comparison rejects missing, duplicate or invalid native
allocation counters instead of silently publishing absent deltas. These are
collection/reporting guarantees, not evidence that measurements have run.

[`profile-runtime.mjs`](../scripts/profile-runtime.mjs) independently counts
executed **production** instructions by routine/family under QEMU, default
`SCALE=0.00002`. Marked's QEMU-only input uses **one original section**, since
SCALE does not reduce its document and a full parse could exceed the trace cap.
Full timing, allocation counters and receipts still use all 200 sections.
The manifest records this reduced profile shape. Matched zero-operation controls retain library initialization,
input generation and prebuilt tokens. Signed work-minus-control deltas separate
startup; checksum formatting and data-dependent hash paths can leave residuals.
Do not extrapolate one-call counts into full-workload time. Each trace has a
180-second execution deadline and 1 GiB file limit. Incomplete profiles retain
logs/status and fail the experiment after other evidence is saved.

## Artifacts and optimization decision

The workflow uploads `string-profile-<run_id>-<attempt>` and links the actual
artifact URL in its job summary. Contents:

- `manifest.json`, `samples.json`, `summary.json`, `report.md`: both compiler pins, raw samples,
  process/phase/RSS distributions and original checksums.
- `raw/`: build logs, every sample/warm-up stdout/stderr/GNU time record and
  complete Node/Nona receipts.
- `diagnostic/<runtime>/`: hooks/entries, full receipts for the isolated cases and
  `SCALE=1` native/source counters for every case, including the original workloads;
  both interval deltas and cumulative snapshots.
- `counters.json`, `counters.md`: production phase medians beside separate
  diagnostic operation/allocation counts for correlation, with full copy and
  concatenation counters in JSON.
- `comparison.json`, `comparison.md`, `acceptance.json`: candidate/baseline/Node
  ratios, peak RSS and managed request/payload deltas. The acceptance decision
  uses the **unchanged original Lodash `strings` phase**, not the sum of isolated
  helper medians or whole-process startup. A ratio above 10 fails the experiment
  after all evidence is saved; it is never reported as acceptance success.
- `instructions/`, `priorities.md`: both compilers' production/control counts, signed deltas,
  profile status and ranked measured attribution. Inspect routine ranks beside
  construction counters; a family rank alone cannot identify materialization.
- `complete.json`: separate timing/receipt, diagnostic and instruction completion
  flags. Absence or a false flag means incomplete evidence.

## Implementation and local checks

Local validation uses the build, focused profile tests, suite registry,
formatting and document links. The native smoke is a tiny replacement/Unicode
program that verifies outputs and counter wiring. New
`tests/string-profile.test.ts` belongs to exactly one suite. Full workloads and
profiles remain hosted; the implementation handoff records final check results.

Step 1 local results on 2026-12-16: `npm run build` passed; the two focused test files
passed all six tests with `--test-concurrency=1`; changed-file Prettier and
`git diff --check` passed; `npm run check:doc-links` checked 2,271 links.

## Step 2 candidate and bounded local evidence

The native casing routine first proves that every UTF-16 unit is ASCII. An
unchanged ASCII string reuses the coerced input. A changed ASCII string allocates
its exact output size, bulk-copies the unchanged prefix with `rt.copyUnits` and
maps letters directly. Any non-ASCII unit selects the existing Unicode routine,
including expansions, contextual final sigma and surrogate handling. The source
remains rooted across allocation. This avoids changing shared RegExp capture code
while making a directly testable improvement to casing. Whole-workload attribution
was unavailable at implementation time; broader optimization is still pending.

The case table generator in `scripts/generate-unicode-upper.mjs` writes sorted
12-byte records in little-endian order. Each record contains a 32-bit code point,
a 16-bit length and three 16-bit UTF-16 slots. The generator rejects expansions
longer than three units. The binary search and final sigma override in
`src/runtime/string-case.ts` use this layout. The separate Cased and
Case_Ignorable range tables retain their two 32-bit endpoints.

New Node differential cases reproduced two existing replacement defects before
production edits: callback returns of primitive Symbols failed to throw, and
custom result getters observed match/index before length. Both now match Node.
Matching still finishes before replacement callbacks. The generic protocol keeps
custom exec methods, proxies, result getters and prototype changes observable;
intrinsic results retain independent captures across subsequent exec and reentrant
callback/coercion calls. See the [runtime guarantees](intrinsics.md#string-casing-and-regexp-replacement).

A small serial Windows x64 probe on 2026-12-16 used Node 26.9.0, Windows kernel
10.0.26300 and an AMD Ryzen 9 9950X3D. The production baseline was unchanged from
`f7839e01`; the candidate includes this step's ASCII path. Three fresh processes
per variant, without warm-up, executed this loop with `performance.now()` around
only the loop:

```js
const inputs = [
    "already lower 123!?",
    "ALREADY UPPER 123!?",
    "prefix_prefix_AbCXYZ",
    "ΟΣ İ ß 😀",
];
let checksum = 0;
for (let i = 0; i < 2000; i++)
    for (const text of inputs) {
        checksum += text.toLowerCase().length;
        checksum += text.toUpperCase().length;
    }
```

| Probe observation                         |               Baseline |              Candidate |
| ----------------------------------------- | ---------------------: | ---------------------: |
| Production loop samples, ms               | 3.6497, 3.6895, 4.0972 | 1.4177, 1.3468, 1.7458 |
| Median loop time, ms                      |                 3.6895 |                 1.4177 |
| Checksum, every process                   |                 272000 |                 272000 |
| Diagnostic managed allocation requests    |                  18001 |                  14001 |
| Diagnostic requested payload bytes        |                1944136 |                 832136 |
| Diagnostic case input units / code points |        268000 / 264000 |        268000 / 264000 |
| Diagnostic bulk-copied prefix units       |                      0 |                  28000 |

Separate diagnostic builds used `string-profile-instrument.mjs`; their timings
are excluded. Complete upper/lower strings for all four inputs were compared with
Node outside the loop for every production process and both diagnostic processes.
These tiny samples demonstrate the mechanism and allocation reduction, with no
claim about RSS or the Lodash target. They are not substitutes for ten hosted
`SCALE=1` runs, process warm-ups or workload profiles.

The hosted workflow now measures the **candidate as well as the baseline** for
all original helpers, workloads and controls, including diagnostic counters and
bounded instruction profiles for both compilers. Its serial Linux/Windows
regressions run the six focused files, native comparison and relevant pinned
Test262 directories. Normal PR validation supplies the full suite; the harness
must apply `gc-stress` and `full-ci` to the PR **before its triggering push**.

Step 2 local validation on 2026-12-16: `npm run build` passed. The four string
test files, `string-profile.test.js` and `suites.test.js` passed all 93 tests with
`--test-concurrency=1`; the standalone built registry check also passed both
tests. Changed-file Prettier, `git diff --check` and `npm run check:doc-links`
passed (2,276 links). An independent read-only review found no critical or
important code defects.

The review revision removes the original-workload allocation coverage gap:
diagnostics now run for every timing case, and incomplete counter coverage fails
comparison. The hosted focused native oracles request GC stress; Test262 and
`compare` retain their ordinary compiler mode (`NONA_GC_STRESS=on` only prevents
the `off` override). Those runs are not additional GC-stress evidence.

Review revision local validation on 2026-12-16: `npm run build` and all eight
tests in `string-profile.test.js` and `suites.test.js` passed serially, including
the native instrumented smoke for an original-style module without hooks. The
smoke compares its complete output with Node, confirms allocation requests and
payload bytes are present, and excludes an imported module's callback from the
measured body. The entry test also verifies import rebasing, snapshot order,
unchanged source and rejection of a missing logging anchor. Comparison tests
reject missing, duplicate, negative and nonfinite allocation counts. The three
original workload files still match the pinned baseline. Changed-file Prettier,
`git diff --check` and `npm run check:doc-links` passed (2,276 links).
