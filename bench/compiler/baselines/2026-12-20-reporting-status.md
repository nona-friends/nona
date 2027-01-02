# Compiler reporting integration — 2026-12-20

Follow-up: the [liveness optimization receipt](2026-12-20-liveness-optimization.md)
records the production step added after review, focused correctness checks and
local native allocation/time evidence. The status below describes the earlier
reporting-only commit; hosted end-to-end acceptance is still pending.

Status: reporting support implemented; **before/after performance and hosted
acceptance evidence unavailable**. This is a dated status receipt, not a measured
improvement report. No release metadata, version, tag or publication was changed.

The checkout started at `724089241c9f5e7c0a85e475f381273bda720488` on the existing
issue branch. Its [preceding handoff](2026-12-20-profiling-pending.md) explicitly
states that no accepted #738 baseline or optimization evidence exists. The
committed history contains measurement and diagnostic infrastructure, but no
identified production optimization for step 2. The owner assigned step 3 and
authorized advance implementation; this change supplies reporting support only.

## Available before/after evidence

| New pinned workload | Node before/after cold/warm | Native before/after cold/warm | Compiler peak RSS | Native cold target |
| ------------------- | --------------------------- | ----------------------------- | ----------------- | ------------------ |
| hello               | unavailable                 | unavailable                   | unavailable       | <0.5 s, unassessed |
| filesystem          | unavailable                 | unavailable                   | unavailable       | <5 s, unassessed   |
| log-processing      | unavailable                 | unavailable                   | unavailable       | <5 s, unassessed   |
| commonjs            | unavailable                 | unavailable                   | unavailable       | none               |
| esm                 | unavailable                 | unavailable                   | unavailable       | none               |

The preliminary `af78a57` figures (hello 4.08/0.77 s, filesystem 49.15/6.48 s,
log processing 44.18/3.02 s, empty/retained) identify neither application inputs
nor a controlled machine. They are not baseline measurements of the newly pinned
inputs and cannot supply the missing before column. The older v0.36.0 synthetic
and public-pg hosted artifacts in PERFORMANCE.md are historical evidence only.

Read-only GitHub queries on this date found issue #738 open, claimed by the
existing harness (`blocked`, `nona-agent:wip`), with `enhancement`, `complex`,
`nona-agent` and milestone `v0.46.0`. No resolving PR or workflow run was found
for its `nona/issue-738` branch. No hosted result validates this unpublished
candidate. This task explicitly prohibits pushing or opening a PR, so final
candidate workflows and measured artifacts require coordinator continuation.

## Reporting guarantees added

- Deterministic executable hashes are required within each revision across
  repetitions, cold/warm caches and Node/native compilers. A different candidate
  revision may legitimately emit different bytes from the older baseline.
- The future release workflow builds the same source revision's two compilers
  and records 60 serial build/execution attempts over all five pinned workloads.
  Reports retain timings, cache state, compiler peak RSS, input/compiler hashes,
  exact revision and strict cold-target progress, without mixing runtime ratios.
- Hosted Linux/Windows x64 self-hosting verification retains stage-1/stage-2
  equality plus CommonJS/ES module graph byte/execution receipts for Node and
  both native stages, using the existing bootstrap and verification scripts.

## Local verification

Windows x64, Node v26.9.0. Build and focused tests ran serially at BelowNormal
priority with affinity mask 3; native bootstrap and long suites stayed hosted.

- `npm run build`: passed.
- Focused `dist/tests/compiler-benchmark.test.js` selection with
  `node --test --test-concurrency=1`: **12 passed, 1 Linux-only skipped**. This
  covers build receipts/release manifests, pinned workload semantics, cache
  isolation, within-revision byte drift in every sample slot, duplicate/missing
  samples, cross-revision code generation differences, report RSS/targets,
  historical pg classification and real CommonJS/ES module executable results.
  The skipped Linux supervisor integration test also requires byte drift to
  fail completion even when every executable passes its Node oracle.
- Prettier checks the thirteen changed source/workflow/document files; Node
  syntax checks cover all five changed `.mjs` files. Both workflow YAML files
  are parsed by Prettier. Optional Python YAML parsing was unavailable because
  PyYAML is not installed; no dependency was installed for it.
- `npm run check:doc-links`: **2,425 links in 337 documents** passed.
- These are local functional checks. They provide no native compiler timing,
  stage-2 bootstrap or final-candidate hosted CI result.

The requested commit was attempted, but `git add` could not create
`clone/.git/worktrees/issue-738/index.lock` (permission denied). The shared Git
metadata is outside this worker's writable checkout and escalation is unavailable.
All changes remain in the working tree. A binary-safe patch, including this new
status file, is saved at `work/issue-738-reporting.patch` for the coordinator;
the worker did not replace Git metadata or create a branch.

## Coordinator continuation

1. Have the coordinator commit these changes as
   `helgus <oleg.merkulov701@gmail.com>` after repairing the Git metadata write
   boundary. Have the harness publish that commit on its existing branch and create its
   issue PR. Before the relevant CI-triggering push, add/read back `full-ci` and
   `gc-stress`, preserving other labels and the issue's type/milestone.
2. Obtain final-candidate hosted check, corpus, formal-verification, platform
   and self-hosting successes. Retain Linux and Windows `verification.json`,
   exact source SHA, workflow URLs, job IDs and raw artifact URLs/hashes. A
   missing, failed or partial receipt remains incomplete evidence.
3. Obtain accepted profiling and identify the actual production optimization
   before selecting the measured baseline/candidate SHAs. Dispatch the matched
   comparison with those exact SHAs and this tooling revision. Require all 120
   attempts, semantic correctness, within-revision byte checks and RSS receipts.
4. Publish a dated measured before/after report linked from PERFORMANCE.md and
   docs/compiler-performance.md. Retain machine and compiler/input provenance,
   raw artifacts, cold/warm separation, peak RSS and target status. Do not replace
   missing evidence with preliminary timings or local functional-test durations.

No merge, release preparation or dependent implementation is authorized here.
