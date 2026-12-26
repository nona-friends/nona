---
editLink: false
---

::: info GC profiling (#722)
The [hosted GC comparison protocol and dated evidence record](https://github.com/40oleg/nona/blob/main/docs/gc-profile-bench-2026-12-16.md) (English) describes paired diagnostics off/on overhead and a prechange disabled-size baseline. Hosted measurements and the collector-design conclusion are recorded.
:::

::: info Source
This page is [`PERFORMANCE.md`](https://github.com/40oleg/nona/blob/main/PERFORMANCE.md) from the repository. The current v0.39.0 measurements (2026-12-21) include the measured source, protocol and raw artifact hashes; `node bench/report.mjs` reproduces the report suites.
:::

The [Linux x64 gate](https://github.com/nona-friends/nona/issues/782) compares native Nona with Rust and C++ on 50 algorithms. Each median must meet both 1.5× limits. Hosted native results are pending.

<!--@include: ../../generated/performance.md-->
