# Compiler profiling handoff — 2026-12-20

**Status: incomplete evidence; no accepted #738 baseline.** This records local
functional validation and the remaining coordinator work. It contains no native
self-hosted build measurements, performance improvement or target claim. Step 2
must wait for successful hosted semantic validation and complete profiles.

## Source and tooling identity

- Repository: `nona-friends/nona`; issue: [#738](https://github.com/nona-friends/nona/issues/738).
- Work branch: `nona/issue-738`; no branch was created, renamed or switched.
- Preserved baseline infrastructure commit: `89ee54515b064dafe97b10044b8074c6a6d8bb0d`.
- Preserved interrupted diagnostics / current HEAD: `b7da9e60ace99003788da540a67bb92a72949abe`.
- Reviewed diagnostic changes remain **uncommitted**. The attempted `git add`
  failed while creating the shared worktree's `index.lock`: permission denied.
  Git metadata is outside the worker's writable checkout; escalation is unavailable.
- A binary-safe tracked-file patch is saved inside the checkout as
  `work/issue-738-diagnostics.patch`, SHA-256
  `4033072c7e767c30cea301adeb74d1d859e1765dfb6ae895b38d3068122ca21d`.
  It covers the twelve implementation, test, workflow and reference files,
  excluding this new handoff. The working files remain the primary deliverable.
- Measured compiler SHA, hosted tooling SHA, run IDs and raw artifact URLs:
  **not available**. The coordinator must first commit and publish these changes,
  then retain the actual exact revisions from the hosted receipts. The current
  HEAD predates the exported memory-counter mode and is not a valid substitute
  for the finished detailed-profiling source revision.

Read-only GitHub checks found no PR with head `nona/issue-738` and no
`compiler-benchmark.yml` runs on that branch. Older workflow successes are
historical evidence, not validation of this implementation. No push, PR creation,
workflow dispatch, merge or release action was performed by this worker.

## Current measurement status

| Workload       | Native cold / warm | Compiler peak RSS | Instrumentation overhead | Cold target        |
| -------------- | ------------------ | ----------------- | ------------------------ | ------------------ |
| hello          | not measured       | not measured      | not measured             | <0.5 s, unassessed |
| filesystem     | not measured       | not measured      | not measured             | <5 s, unassessed   |
| log-processing | not measured       | not measured      | not measured             | <5 s, unassessed   |
| commonjs       | not measured       | not measured      | not measured             | none               |
| esm            | not measured       | not measured      | not measured             | none               |

Node-hosted build timings, per-phase timing/allocation profiles, native bootstrap
results and raw hosted artifact links are also pending. There is no hosted
machine receipt to report. Preserve any failed, timed-out, cancelled or truncated
hosted attempts as incomplete evidence instead of filling these cells with
partial successes or timings from another revision.

## Local functional validation

Local host: Windows x64 `10.0.26300`, AMD Ryzen 9 9950X3D, 32 logical CPUs,
33,406,349,312 bytes RAM, Node `v26.9.0`, npm `11.19.1`. Commands ran serially at
BelowNormal priority with affinity mask 3. Temporary files for final native tests
were redirected inside this checkout. These machine details describe functional
checks only; they are not a comparable Linux performance machine.

- `npm run build`: passed.
- `node --test --test-concurrency=1 dist/tests/compiler-benchmark.test.js`:
  **24 passed, 4 Linux-only skipped**, no failures. This includes real compiler
  executable-byte equality with tracing off/on/capped, a complete default-budget
  trace, preserved exceptions and lexical returns, hand-counted real liveness
  rounds/visits, representation changes, nested preparation/inlining attribution,
  measured-revision memory decoding, diagnostic-only accounting and sink failures.
- `node --test --test-concurrency=1 --test-name-pattern='compiler counter snapshots|JSON memory snapshots|JSON memory diagnostics are absent' dist/tests/json-memory.test.js`:
  **3 passed**. Validated native mode-4 cumulative counters, unchanged census
  fields, no implicit collection, explicit collection-count progress, mode-1
  allocation-counter resets, destination view bounds and disabled builds.
- Prettier checked all twelve changed files; all five compiler benchmark modules
  passed `node --check`; `git diff --check` passed.
- `npm run check:doc-links`: **2,420 links in 337 documents** passed.

An earlier whole-file JSON memory run was interrupted locally because its wider
GC-stress cases belong in hosted validation. Its incomplete attempt is not a
suite pass. A focused run exposed the interrupted commit's stale assumption that
`__nonaGcCount` survives runtime-prelude initialization; the final test instead
checks observable collection progress through the diagnostic protocol and passes.
Read-only review identified and regression tests repaired diagnostic-helper
contamination of ordinary analysis totals, lost truncation-marker completeness,
and unmarked exceptions in preparation spans. No native compiler bootstrap or
long performance measurement ran locally.

## Coordinator continuation

1. Commit these working-tree changes and this handoff on the existing branch as
   `helgus <oleg.merkulov701@gmail.com>`. Preserve both preceding commits. Repair
   the Git metadata write boundary through the coordinator; do not replace the
   checkout's Git metadata or create another worker branch.
2. Create or find the issue PR through the harness. Before its relevant
   CI-triggering push, apply and read back `full-ci` and `gc-stress`, preserving
   unrelated labels. The PR inherits `enhancement`, `complex` and milestone
   `v0.46.0` from the claimed issue. No PR existed for label verification here.
3. With the published tooling ref containing these diagnostics, dispatch
   `compiler-benchmark.yml` with `mode=comparison` and the **same full finished
   source SHA** for `baseline_sha` and `candidate_sha`. Retain all 120 attempts,
   build/execution RSS, semantic outputs, cache inventories/audits and raw logs.
4. Dispatch `mode=profiles` with `profile_sha` equal to that same source SHA.
   Require all 60 builds, 40 valid overhead pairs, expected native/Node memory
   kinds, complete traces and byte-identical executable outputs. Keep bootstraps
   and the whole JSON memory file hosted. A profile cap or failed rejection
   diagnostic keeps evidence incomplete.
5. Follow the [diagnostic protocol](../../../docs/compiler-performance.md#detailed-diagnostic-protocol-738).
   Publish a dated measured report with exact compiler/tooling SHAs, machine,
   run/artifact URLs, cold/warm results, peak RSS, per-phase/function costs,
   repeated preparation/inlining costs and instrumentation overhead. Keep this
   pending receipt and failed attempts as history. Only then select bottlenecks
   for step 2. Bootstrap reproducibility, optimization and release-report
   integration remain later work; do not merge or publish releases here.
