# Incremental compiler smoke — 2026-12-20

This is bounded local correctness evidence for #740, not the full hosted matrix
or a release performance comparison. The historical pinned compiler benchmarks
are unchanged. Full hosted Linux x64 and Windows x64 acceptance remains pending
until the harness pushes this branch. No hosted run/artifact is claimed here.

Machine: Windows x64, Node 26.9.0, Windows affinity mask 3, BelowNormal priority,
one process at a time. Filesystem caches were not flushed. Compiler source:
`44504223` plus the uncommitted benchmark/documentation additions; no compiler
source changes. The raw record contains the full compiler build fingerprint,
source file hashes, protocol hashes, machine CPU/RAM/OS, dirty status and exact
commands. All fixtures contain exactly ten reachable modules.

| Assumptions           | Scenario                                     | Compiler wall time (ms) |
| --------------------- | -------------------------------------------- | ----------------------: |
| default               | full, both caches disabled                   |                 1829.53 |
| default               | cold, both caches empty                      |                 5758.91 |
| default               | runtime image warm, application stages empty |                 2414.07 |
| default               | unchanged                                    |                 1186.53 |
| default               | leaf edit                                    |                 1609.77 |
| default               | shared dependency edit                       |                 1607.26 |
| default               | resolution conditions changed                |                 1537.96 |
| no-inline             | unchanged                                    |                 1038.96 |
| no-inline             | resolution conditions changed                |                 1169.56 |
| default, final driver | unchanged                                    |                  720.04 |

One sample was retained per row across four serial invocations. The final-driver
row verifies the final runner after formatting, report aggregation and malformed
statistics handling changes; earlier rows retain their original driver hashes.
These invocations are separate smoke checks, not pooled repetitions. With one sample,
min/median/p90/p95/max are the same observation; there is no distribution estimate
or statistical performance claim. In particular the cold and runtime-only warm
builds were slower than the disabled-cache build, showing why application reuse,
runtime warming and publication overhead must be recorded separately. The complete
hosted matrix is needed to assess whether regressions persist at larger sizes.

Every row passed complete executable byte comparison against its matching
uncached build and native stdout/stderr/status comparison with Node. All unchanged
eligible stages hit without misses; cold/runtime-only warm application stages
had zero hits. The raw record includes per-stage invalidation reasons, physical
source/metadata/cache read bytes, diagnostic history reads, cache footprints,
input manifests, seed/reference results and all process output. No failed samples
are omitted from these four invocations.

Two earlier driver bring-up invocations failed argument validation before compiling
any executable (missing `build`, then missing `-o`). The driver command was fixed
before the retained measurements. The bounded protocol tests also deliberately
exercise nonzero exit, timeout, byte/output mismatch and missing reuse/statistics.

[Retained raw JSON](2026-12-20-incremental-smoke.json) includes commands and process
results; the local `work/incremental-smoke-3`, `work/incremental-edit-smoke` and
`work/incremental-no-inline-smoke` and `work/incremental-final-smoke` directories also retain both executable images
and individual process logs. Disposable cache entries were removed after each
sample. The hosted workflow retains both images and raw logs as downloadable
90-day artifacts, including incomplete runs.

Reproduction and interpretation:
[incremental protocol](../../README.md#incremental-compiler-matrix-740),
[cache guarantees](../../../docs/incremental-cache.md#benchmark-protocol-and-acceptance-evidence).
