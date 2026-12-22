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

## Hosted Linux comparison, 2026-12-22 UTC

[Run 51131862520](https://github.com/nona-friends/nona/actions/runs/51131862520)
compared the recursive baseline above with
`c7790cb80bb9ae49994ea68db67f55c891779702` on one Linux x64 Intel Xeon
Platinum 8370C runner with Node.js 26.9.0. The [paired archive](https://github.com/nona-friends/nona/actions/runs/51131862520/artifacts/17580648452)
contains the build identities, fixture, raw outputs, counter snapshots
and summaries. The separate GC-stress jobs passed on
[Linux](https://github.com/nona-friends/nona/actions/runs/51131862520/job/157904405409)
and [Windows](https://github.com/nona-friends/nona/actions/runs/51131862520/job/157904405075).

The table shows recursive → iterative medians over ten fresh processes
after two excluded warm-ups per variant. Elapsed time covers all calls
in one process. RSS covers the entire process. Overflow bytes come from
a separate diagnostic serialization and exclude the inline frame area.

| Workload |  Size | Calls |     Elapsed ms | Peak RSS (MiB) | Iterative overflow bytes |
| -------- | ----: | ----: | -------------: | -------------: | -----------------------: |
| shallow  |     1 |  2000 |  1.508 → 1.349 |  5.750 → 5.828 |                        0 |
| wide     | 20000 |    10 |  9.552 → 5.393 |  8.359 → 8.434 |                        0 |
| array    |  1000 |    20 |  1.834 → 0.530 |  6.625 → 5.828 |                   114688 |
| mixed    |  1000 |    10 | 11.865 → 9.408 |  9.775 → 9.852 |                        0 |
| fallback |   100 |   100 |  0.707 → 0.313 |  5.500 → 5.453 |                    16384 |
| generic  |    30 |   100 |  0.757 → 0.759 |  6.000 → 6.078 |                        0 |

The largest reduction occurred in the nested array case. The generic
control changed by less than 1%. Peak RSS increased in some workloads
and decreased in others. The diagnostic fallback recorded one fallback
in one call. All six workloads matched the Node output.

| Chain         | Last recursive success | First recursive RangeError | Iterative depth tested | Iterative overflow bytes at ceiling |
| ------------- | ---------------------: | -------------------------: | ---------------------: | ----------------------------------: |
| Array         |                  6,369 |                      6,370 |                 65,536 |                           7,356,416 |
| Shaped object |                  6,369 |                      6,370 |                 65,536 |                           7,897,088 |
| Alternating   |                  6,369 |                      6,370 |                 65,536 |                           7,618,560 |

Each iterative chain matched the independently generated string at depths
10, 100, 1,000, 10,000 and 65,536. The last depth is a lower bound on the
maximum. The raw receipts contain 294 verified outputs and 27 recursive
RangeErrors from the boundary search and depth probes. No candidate process
crashed. All iterative diagnostic runs ended with zero live builder and
traversal overflow bytes. The recursive implementation has no traversal
overflow counters.
