# Iterative JSON.stringify evidence (#735)

The [runtime contract](runtime-memory.md#iterative-json-traversal) defines the
eligible container reads, continuation, roots, ancestor ownership and disposal.
The [benchmark protocol](../bench/README.md#iterative-json-traversal-735-opt-in)
compares the recursive compiler at `4fdcedcce9a754920ad0d3e57cdf78fd38fe359e`
with the implementation on one machine. #731 was unavailable in this checkout,
so the comparison uses the #718 diagnostic interface and its own shared fixture.
The shape and builder boundaries remain those of the existing representation.

## Paired local smoke, 2026-12-20

Windows x64 10.0.26300, AMD Ryzen 9 9950X3D, 33,406,349,312 bytes RAM,
Node v26.9.0. Candidate runtime source `7b5bbb714b5808f47eeba723bea7d85f3b44c843`.
The pinned baseline was extracted with `git archive`, its compiler/build inputs
verified against the Git blob hashes, dependencies installed locally and both
compilers built sequentially with the same Node executable. Production builds
used default JSON builder/reservation settings. Diagnostic builds were separate.
The [raw smoke receipt](evidence/json-traversal-735-smoke.json) contains the
source and fixture hashes, build binary hashes, environment, individual process
results, verified output lengths/hashes, counter snapshots and all depth probes.
The complete stdout and stderr are retained in the local runner's `samples.jsonl`.
The committed receipt includes full error output and the verified successful
output hashes to avoid duplicating large strings. Smoke used one fresh-process
warmup and one measured process per workload. Peak RSS is unavailable on this
Windows smoke host.

| Chain type    | Recursive maximum successful depth | Next recursive probe | Iterative depth | Iterative overflow capacity at 10,000 |
| ------------- | ---------------------------------: | -------------------- | --------------: | ------------------------------------: |
| Array         |                              6,369 | 6,370 RangeError     |         ≥10,000 |               1,130,496 B (69 blocks) |
| Shaped object |                              6,369 | 6,370 RangeError     |         ≥10,000 |               1,212,416 B (74 blocks) |
| Alternating   |                              6,369 | 6,370 RangeError     |         ≥10,000 |               1,163,264 B (71 blocks) |

All three iterative cases verified exact output at 10, 100, 1,000 and 10,000.
The recursive cases passed the first three checkpoints and raised RangeError
at 10,000. Each depth used a fresh process. The smoke ceiling is 10,000, so
these iterative results are lower bounds. The separate deep diagnostic runs
confirmed zero live overflow and builder bytes after serialization. The
recursive runtime has no overflow-block counter. Its native stack consumption
is reflected in the depth boundary and, on hosted Linux, process peak RSS.
The [deep correctness regression](../tests/json.test.ts) additionally checks
100,000 alternating containers and the generic path's stack-limit exception.

Tiny workload smoke timings below are elapsed milliseconds for the specified
number of serializations in one process. They establish timing and output
plumbing. Their sub-millisecond durations and single sample preclude a
throughput conclusion.

| Workload                              | Size | Calls | Recursive ms | Iterative ms | Iterative diagnostic frames / fallbacks / overflow bytes (one call) |
| ------------------------------------- | ---: | ----: | -----------: | -----------: | ------------------------------------------------------------------- |
| Shallow                               |    1 |     5 |       0.0201 |       0.0153 | 1 / 0 / 0                                                           |
| Wide                                  |   32 |     2 |       0.0170 |       0.0127 | 1 / 0 / 0                                                           |
| Deep array                            |   10 |     2 |       0.0137 |       0.0153 | 10 / 0 / 16,384                                                     |
| Mixed shared graph                    |    4 |     2 |       0.0235 |       0.0207 | 25 / 0 / 0                                                          |
| Nested `toJSON` omission and mutation |    5 |     2 |       0.0142 |       0.0192 | 8 / 1 / 16,384                                                      |
| Nonempty indentation                  |    5 |     2 |       0.0189 |       0.0227 | 0 / 0 / 0                                                           |

Outputs matched the Node oracle, including the callback counts, mutation of a
later sibling and the omitted property. The mixed graph visited shared children
on both branches, and the diagnostic run reused shallow frame storage. The
indentation control selected the recursive serializer. The explicit stack
exchanges native recursive frames for retained overflow blocks and key snapshots.
Its fixed inline storage avoids a heap allocation for small graphs. Callback
fallback adds a generic call at the suspended iterative member. Production
wall time and RSS are separate from diagnostic accounting.

Local validation passed the compiler build, both benchmark smoke runs, the
five focused native tests (deep string and byte output, late callback
continuation, reentrant ancestor ownership, and GC-stress overflow disposal),
and all four `bench/json-memory.test.mjs` tooling tests. Documentation link
checking passed for the generated site and repository documents.

## Hosted acceptance outstanding

The [json-memory workflow](../.github/workflows/json-memory.yml) now has a
#735-specific paired Linux job and triggers the shared hosted Linux/Windows
GC-stress regression job for the implementation PR. It retains exact head
and baseline SHAs, install/build logs, fixture, counter ABI, raw samples and
summaries in `json-traversal-linux-<head-sha>-<attempt>` artifacts. Full runs
use ten fresh-process samples, peak RSS, larger inputs and an isolated 65,536
container depth ceiling. No hosted run or artifact for #735 was available at
this step. The remote branch was absent and PR searches returned no result.
The work harness is responsible for pushing and opening the single PR. Before
the validation-triggering push it must verify `enhancement`, `complex`,
`full-ci`, `gc-stress` and milestone `v0.40.0`. Its existing claimed issue has
`enhancement`, `complex`, `nona-agent`, `blocked`, `nona-agent:wip` and that
milestone. The workflow also validates the PR event metadata. Hosted results
are required before making a throughput or peak-RSS claim. Later release work
remains subject to the owner's merge gate.
