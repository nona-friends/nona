# Hosted JSON numeric output evidence (#733)

The [successful hosted run](https://github.com/nona-friends/nona/actions/runs/50647385262)
measured clean source `8be709bc907f3a6ecf9eee1ffb04bd597f2b71e0` on 2026-12-20.
This supersedes the pending hosted-evidence statements in the
[Windows smoke record](../json-numbers-smoke/README.md). The implementation is
unchanged by this evidence integration.

## Durable archive and provenance

The complete [artifact ZIP](artifact-17375195803.zip) is retained in this
repository, including generated inputs, production/diagnostic binaries, cache,
build logs, all raw samples, execution receipts and test output. It contains
447 entries (402,978,891 uncompressed bytes); the archive is 88,166,061 bytes.
Its SHA-256, independently computed after download, matches both the requested
digest and [GitHub's artifact metadata](artifact.json):

```text
ce71cd9d8f62dc3a64e0ddfe630eeafd0348c74639247f00a65ad5e3fb508a37
```

The [remote artifact](https://github.com/nona-friends/nona/actions/runs/50647385262/artifacts/17375195803)
is named `json-numbers-8be709bc907f3a6ecf9eee1ffb04bd597f2b71e0-1` and expires
on 2027-03-20. The committed ZIP preserves the complete archive beyond that
expiry. [archive-contents.json](archive-contents.json) lists every member.
Extracted [identity.json](identity.json), [rows.json](rows.json),
[report.md](report.md) and [test-output.txt](test-output.txt) preserve their
exact archive bytes; the test log was renamed from `json-number-tests.log`.
The API snapshots and workflow are also retained without reformatting.

The diagnostic workflow's head and measured checkout are different:

| Evidence                                                                                                                                                                                      | Verified identity                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Run metadata](run.json)                                                                                                                                                                      | `workflow_dispatch`, attempt 1, completed successfully; head `0cb9a7b3e56ffde2edef2574041e77e876aedf5e` on `issue-733-json-number-evidence-preview`                  |
| [Workflow at that head](https://github.com/nona-friends/nona/blob/0cb9a7b3e56ffde2edef2574041e77e876aedf5e/.github/workflows/release-benchmark.yml), retained as [workflow.yml](workflow.yml) | Display name `json-number-formatting-evidence-preview`; explicitly checks out `8be709bc907f3a6ecf9eee1ffb04bd597f2b71e0`                                             |
| [Checkout/job log](job-log.txt)                                                                                                                                                               | Checkout `ref`, fetch, detached HEAD and `git log -1 --format=%H` identify the pinned source; then `npm ci`, build, serial targeted tests and full numeric benchmark |
| [Measured identity](identity.json)                                                                                                                                                            | `commit` equals that source; `status` is empty, `smoke` is `false`, Node is `v26.9.0`, run `50647385262`, attempt `1`; archived `source.patch` is empty              |
| [Jobs/steps](jobs.json)                                                                                                                                                                       | Job `156280967065` (`comparison`) and all validation, measurement and upload steps succeeded                                                                         |
| [Execution summary](test-summary.json)                                                                                                                                                        | 18 native executions plus 18 Node-oracle receipts; 90 image/stdout/stderr SHA-256 sidecars independently verified against archive contents                           |

Although its dispatch path is `release-benchmark.yml`, the retained workflow
only builds, tests, measures and uploads diagnostic evidence. It performs no
release preparation or publication. It runs the same test/benchmark commands
as the candidate's [numeric evidence workflow](../../../.github/workflows/json-numbers.yml).
Requiring the diagnostic run's `head_sha` to equal the measured source would
discard this explicit checkout provenance. The execution receipts' `source`
fields are null: they do not independently attest the commit. Source identity
comes from the workflow, checkout log, clean measured identity and empty patch
together; the receipts establish actual native/Node execution and output.

## Results and interpretation

The [complete report](report.md) provides all 12 before/after rows, including
production medians, managed allocations, numeric temporary strings, selections,
selection/emission milliseconds, emitted bytes, temporary and builder numeric
copy bytes, growth copies and final copies. [Raw rows](rows.json) retain all
84 production samples and 12 separate diagnostic samples. Each workload has
100,000 elements, on GitHub-hosted Ubuntu 24.04 x64, Intel Xeon 6973P-C,
Node 26.9.0. The baseline is the same compiler and Schubfach algorithm with
`NONA_JSON_NUMBER_OUTPUT=managed`; direct output is the production default.
Both use contiguous/adaptive buffers, providing the #731-equivalent comparison.

| Workload      | Output | Managed median ms | Direct median ms | Managed allocations, before → after | Numeric temporary strings, before → after |
| ------------- | ------ | ----------------: | ---------------: | ----------------------------------: | ----------------------------------------: |
| Integers      | UTF-16 |             3.910 |            3.926 |                               1 → 1 |                                     0 → 0 |
| Integers      | UTF-8  |             3.185 |            3.079 |                               5 → 5 |                                     0 → 0 |
| Floats        | UTF-16 |            22.367 |           15.994 |                          99,842 → 1 |                                99,841 → 0 |
| Floats        | UTF-8  |            20.494 |           11.780 |                          99,846 → 5 |                                99,841 → 0 |
| Mixed objects | UTF-16 |            60.026 |           44.945 |                         198,350 → 1 |                               198,349 → 0 |
| Mixed objects | UTF-8  |            54.926 |           34.579 |                         198,354 → 5 |                               198,349 → 0 |

Direct numeric staging copies and numeric builder copies are zero in every
row. Managed floats copy 4,481,302 temporary bytes, then 4,481,302/2,240,651
numeric bytes into the UTF-16/UTF-8 builders; mixed objects copy 7,756,892
temporary bytes, then 7,756,892/3,878,446 builder bytes. Final copies remain
4,685,332/2,342,666 bytes for floats and 12,965,158/6,482,579 for mixed objects.
These final result allocations and builder growth copies still exist; the
optimization removes numeric staging. Integer controls have zero shortest-digit
selections and numeric staging copies in both modes. Their small timing
differences do not establish an integer performance change.

Diagnostic selection counts remain 99,841 for floats and 198,349 for mixed
objects. Selection/emission totals for each mode and encoding are in the
complete report. Selection ends before trailing-zero stripping, reversed-digit
extraction and notation layout. The managed UTF-8 baseline emits UTF-16 staging
text, whereas direct UTF-8 emission uses one byte per character; emitted-byte
counts describe that difference rather than missing output.

Production medians use seven fresh processes per variant; diagnostic counters
come from one separate process per variant. Samples are consecutive within a
mode, with mode order reversed between sinks, without interleaving or a separate
warm-up phase. Temporal drift and runner noise remain possible; these medians
are observations on one hosted machine. Diagnostic timings include timer-call
overhead, are upper bounds rather than cycle-accurate attribution, and cannot
be subtracted from production elapsed time or summed to infer its breakdown.
The evidence supports eliminating temporary allocations/copies and lower
float/mixed medians here. It does not establish shortest-digit selection as the
remaining bottleneck or justify replacing Schubfach with Dragonbox.

## Correctness and final review

[test-output.txt](test-output.txt) records 17 passed, zero failed and zero
skipped tests. The derived [test summary](test-summary.json) identifies all
tests and execution receipts. Both contiguous and segmented tests exercised
the same 100,000 deterministic bit patterns, both output sinks, scalar/array
sink equality, and Node block-length/digest equality. Each native receipt has
101 output rows (boundary cases plus 100 blocks); both native outputs and both
Node outputs were independently compared byte for byte during integration.
This is block differential coverage, with exact equality between sinks, rather
than a retained exhaustive transcript of every scalar against Node.

The shared corpus includes positive/negative zero, NaN/infinities, subnormals,
MIN_VALUE/MAX_VALUE, notation boundary neighbours, safe-integer edges and tie
cases. Ordinary Number conversion passed all 14 tests, including three seeds
of 100,000 finite double patterns, 50,000 fractions/products, integer controls,
notation boundaries, radices and GC-stress cases. The 14 native/Node output
pairs were independently matched from the retained receipts.

All 18 native receipts and the 16 relevant Node oracles exit zero. The two
additional diagnostic Node module receipts exit 1 with
`ERR_UNSUPPORTED_ESM_URL_SCHEME` for `nona:json`; this native-only counter test
intentionally does not compare its Node output. This does not affect the
passing differential or ordinary Number tests and is not hidden as a passing
oracle result.

Final source review confirmed that JSON handles non-finite values before the
finite formatter and retains the integer fast path; caller reservation precedes
destination acquisition, including segmented rollover. Both widths share
Schubfach selection and the ordinary managed Number wrapper. No production
code changed during integration, so fresh hosted execution is unnecessary for
this documentation/evidence commit. This diagnostic run does not replace the
PR's required CI/platform/GC-stress checks.

Local integration validation passed `npm run format:check`,
`npm run check:doc-links` (2,425 links in 340 documents),
archive SHA-256/CRC and receipt-hash verification, raw-row/report recomputation,
and native/Node receipt output comparisons. These checks ran sequentially.
Native differential suites and repeated measurements ran on hosted runners.

`git diff --check 7504ec7a...059b375f` reported 16 trailing-whitespace
lines in this directory's `job-log.txt` and one in
`docs/evidence/json-numbers-smoke/source.patch`. Excluding only those two
raw files, the check passed. Both files retain their original bytes.

The existing harness claim is preserved. The issue readback showed
`enhancement`, `blocked`, `nona-agent`, `nona-agent:wip`, and milestone `v0.43.0`;
`complex` was missing and no implementation PR existed at review time. Before
any relevant CI-triggering push, the coordinator must add/verify `complex`,
verify exactly one type label (`enhancement`) and `v0.43.0` on the issue/PR,
and apply/read back `full-ci` and `gc-stress` on the PR. This handoff authorizes
no push, PR creation, merge, release work or dependent work by this worker.

The owner subsequently consolidated the release plan. The current issue and PR
milestone is `v0.40.0`; the earlier readback and its tag of the planned
milestone are preserved as historical evidence. Verify current repository labels
and the PR's required hosted checks before subsequent relevant pushes.
