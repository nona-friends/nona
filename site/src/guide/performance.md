---
editLink: false
---

::: info GC profiling (#722)
The [hosted GC comparison protocol and dated evidence record](https://github.com/40oleg/nona/blob/main/docs/gc-profile-bench-2026-12-16.md) (English) describes paired diagnostics off/on overhead and a prechange disabled-size baseline. Hosted measurements and the collector-design conclusion are recorded.
:::

::: info Source
This page is [`PERFORMANCE.md`](https://github.com/40oleg/nona/blob/main/PERFORMANCE.md) from the repository. The current v0.39.0 measurements (2026-12-21) include the measured source, protocol and raw artifact hashes; `node bench/report.mjs` reproduces the report suites.
:::

## Incremental compilation

The Node CLI reuses application stages separately from runtime images. The independent 10/100/256/1,000-module protocol checks deterministic executable bytes, Node output, stage reuse and invalidation. Local smoke measurements are available; complete hosted acceptance remains pending.

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).

<!--@include: ../../generated/performance.md-->
