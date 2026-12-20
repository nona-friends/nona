# HTTP application benchmark: failed hosted attempt (2026-12-20)

This is a failure receipt, not completed performance acceptance. The corrected
benchmark source needs another hosted run before publishing the comparison in
[PERFORMANCE.md](../../../../PERFORMANCE.md). The separate Windows implementation
smoke is not a substitute for these Linux measurements.

## Identity and retained evidence

- [Run 50647226660](https://github.com/nona-friends/nona/actions/runs/50647226660),
  attempt 1, `workflow_dispatch` on `nona/issue-728`, `application_only=true`.
- Run head, artifact `source-sha.txt` and report source all match
  `e6093734205ff1fa3048e6e448ebc8f40db77d99`;
  report dirty state is empty. All eight recorded source-file SHA-256 hashes
  match that commit, including the driver, server entries, fixture and lockfiles.
- [Application tests](https://github.com/nona-friends/nona/actions/runs/50647226660/job/156280492228)
  passed; the [benchmark job](https://github.com/nona-friends/nona/actions/runs/50647226660/job/156280605947)
  and application-only completeness assertion failed.
- [Raw artifact 17376203514](https://github.com/nona-friends/nona/actions/runs/50647226660/artifacts/17376203514):
  `release-benchmark-e6093734205ff1fa3048e6e448ebc8f40db77d99-1`, 271,550,523 bytes.
  The downloaded archive's SHA-256 matches GitHub's recorded digest:
  `82b298a266d25113f91cc4fe3879e681139205f67e57aa5baae1513c97d08c32`.
  Retention expires 2027-03-20; preserve this archive when retaining the rerun.
- The archive retains `work/release-benchmark/source-sha.txt`, machine/version
  records, the application `report.json`, `report.md`, `samples.jsonl`, binaries
  and process logs. Do not replace it with the corrected-source artifact.
- [Compressed report](report.json.gz) preserves the original 1,003,115 report
  bytes, whose SHA-256 is
  `24e4f910f7dd95d030288ea8966982dcd23997657de2323e0c320440a40dc1d2`.
  The three native PostgreSQL stderr logs are preserved verbatim as
  [concurrency 1](nona-postgres-1.stderr.txt),
  [concurrency 16](nona-postgres-16.stderr.txt) and
  [concurrency 64](nona-postgres-64.stderr.txt).

## Machine and protocol

One GitHub-hosted Ubuntu 24.04.5 LTS Linux x64 runner: Intel Xeon 6975P-C, four vCPUs,
15.3 GiB RAM, kernel `7.0.0-1018-aws`; CPU governor unavailable and infrastructure
contention unknown. Server CPU 0 and client CPU 1 were pinned separately.
Runtimes were Nona 0.38.0 from the exact source above, Node.js v26.9.0,
Bun 1.5.0 (`1.5.0+9749a871a`) and Deno 2.9.9 (V8 15.8.62.23-rusty, TypeScript 6.0.3).
The workflow provisioned PostgreSQL 17.6 and installed the repository's pinned
public `pg` 8.16.3 driver.

The [application protocol](../../../README.md#http-application-workloads-728)
uses 13 routes, four runtimes and concurrency 1/16/64: 156 cells. Each cell starts
a fresh server and requires a separate two-second warm-up followed by five
three-second measured repeats. Full status/content-type/response-byte checks
occur outside timed loops; timed requests must complete successfully. Warm-up
observations are retained but excluded from medians and variability.

## Review and failure

The complete report accounts for every unique runtime/route/concurrency cell:

| Outcome                                            | Cells | Warm-up samples | Measured samples |
| -------------------------------------------------- | ----: | --------------: | ---------------: |
| Complete, including all non-Nona PostgreSQL routes |   153 |             153 |              765 |
| Nona PostgreSQL startup failure (1, 16, 64)        |     3 |               0 |                0 |
| Unsupported                                        |     0 |               0 |                0 |

Every completed cell has six successful samples, successful pre/post response
validation and zero request errors. All four latency percentiles, throughput,
Linux RSS/CPU and timer drift are finite; latency percentiles are ordered.
Every reported median, min/max and IQR was recomputed from the five measured
repeats, excluding warm-up. The completed cells record normal SIGTERM cleanup
with no cleanup errors. The failed cells remain visible with zero samples;
their zero failed-_sample_ count does not mean success.

The [raw-sample audit](audit.json) matched all 918 JSONL records to their report
entries and checked all 51,586,257 individual latencies for finite, nonnegative,
sorted values and exact P50/P95/P99/P99.9 reconstruction. Every sample's latency
count equals its completed response count. All 13 expected-response hashes and
1,836 recorded pre/post response lengths match the fixture. The original
`samples.jsonl` is 984,777,203 bytes, with SHA-256
`3d31b09158372ddf8920510079c93df77b5bb7ea5a2415730092bb67ee13f1a3`;
retain it in the linked archive rather than committing that large raw file.

Both native server builds succeeded. Each Nona PostgreSQL executable then exited
with code 1 before readiness and wrote `ReferenceError: require is not defined`.
The benchmark passed `--module` for both `.mjs` and `.cjs` entries. Nona's module
mode bypasses CommonJS entry wrapping; automatic format detection, as used by
the existing PostgreSQL regression suite, supplies that wrapper. The benchmark
now omits the forced flag without changing its query, driver, response contract
or any measured workload.

A new opt-in regression reproduced the actual native startup exit before the
fix. Afterward the server reached readiness and returned complete HTTP 500 JSON
for an intentionally unavailable database; the driver retained the failed
preflight and did not begin timed measurements. With
`NONA_HTTP_APPLICATION_NATIVE=1`,
`node --test --test-concurrency=1 tests/http-application.test.mjs` passed 13 tests
on Windows, with only the Linux `/proc` test skipped. This is startup/failure
coverage, not evidence of a successful native PostgreSQL query.

The corrected workflow runs the native regression and a short real PostgreSQL
query preflight before the full matrix, retaining their separate reports/logs
even on failure. The coordinator must push the correction and rerun on its exact
commit. All 156 cells and five measured repeats remain required; validation was
not weakened. See the [handoff](../../application-plan.md#hosted-failure-and-corrected-source-handoff-2026-12-20).

## Interpretation limits

The retained report contains the precomputed/serialized/generic JSON pairings
and slice/capturing-RegExp pair on identical camera events. Their response hashes
match within each pair. Review these paired costs and the separate file-I/O
route in the complete corrected-source comparison; do not combine PostgreSQL
results from a later run with this attempt's other cells as one-machine evidence.

RSS is the process lifetime high-water mark, including startup/warm-up; CPU is
server-only. Timer drift is the maximum drift of a 20ms timer, not an event-loop
histogram. No allocation counts or GC pause profiles were collected, so this
receipt attributes no slowdown or stall to GC. File reads use warm OS caches.
Closed-loop load has coordinated omission and may be client-limited. P99 and
P99.9 remain observations, never correctness thresholds. Publication and #728
acceptance remain incomplete pending the corrected hosted run.
