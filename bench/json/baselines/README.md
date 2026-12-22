# JSON benchmark baselines

The [initial extended baseline](linux-x64-b4b4f7d11439f5a7b8159d1606b9935966f5c114.json)
for [#731](https://github.com/nona-friends/nona/issues/731) comes from
[run 51128210712](https://github.com/nona-friends/nona/actions/runs/51128210712).
Its original JSON file has SHA-256
`b598a4492aee20fbdc644d39f430f8d0b20e3ada1715e904ffb6e6f8d1d1ff32`.

Use the [benchmark protocol](../../README.md#json-performance-and-memory-suite-731-opt-in)
and its [hosted workflow](../../../.github/workflows/json-benchmark.yml).
After confirming that the workflow succeeded, download its artifact and verify
the full report against the raw samples at the measured source revision. Retain
the unmodified `report/json.json` in this directory as
`linux-x64-<source-sha>.json`. Record the run and artifact link, exact runtime
versions, runner details, representative results and matching verification in
[PERFORMANCE.md](../../../PERFORMANCE.md). Keep the full raw evidence in the
workflow artifact.

Historical release tables and local smoke results are insufficient to establish
this suite's baseline.
