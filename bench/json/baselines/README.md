# JSON benchmark baselines

The initial extended baseline for [#731](https://github.com/nona-friends/nona/issues/731)
is pending a successful GitHub-hosted Linux x64 measurement with Node.js, Bun
and a native Nona compiler built from the measured commit.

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
