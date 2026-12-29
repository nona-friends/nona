# Nona documentation

The [assembler catalog](assembler-catalog.md) defines the 415 x86-64
candidate IDs and operand contracts. Its [coverage report instructions](assembler-catalog.md#regenerating-the-report)
show how to reproduce the pinned baseline, find gaps and check the
independent verification threshold.

The [constructor capacity comparison](constructor-capacity.md) records
the #747 outlier measurements, metadata budget and policy decision.

The [string profiling experiment](string-profiling-714.md) defines isolated
Lodash/Marked workloads, independent diagnostic builds, a bounded ASCII casing
candidate and the hosted evidence still required for #714's acceptance.

The [virtual GUI reference](gui-virtual.md) documents bounded lists, log batches,
SQL cells, stable row identity, navigation and validation (#699).

The [Promise overhead measurement record](promise-performance.md) describes
the #721 native delivery candidate, local diagnostic evidence and the
required same-runner hosted comparison and acceptance limits.

The [own-read cache experiment](own-read-cache.md) records #715 diagnostics,
bounded storage choices, measurements and validation limits.

This directory holds the reference documents. Snapshots written for a particular release or session are in [`history/`](history/README.md). A feature that appears in a plan is not necessarily implemented: see [`roadmap.md`](roadmap.md) for the current status, or the [site's Language support page](https://40oleg.github.io/nona/guide/language-support) for language feature details.

The [completeness audit](completeness-audit.md) and [structured inventory](completeness-matrix.json) cover API and target limits, [reproducible package probes](../tests/fixtures/completeness/README.md), versioned alternatives, correctness risks and a ranked roadmap. The report separates native Windows x64 and narrower Windows-built WSL2 Linux x64 execution from historical CI and unverified claims. The frozen v0.18.0 comparison and later v0.19.0 release observation are explicit. The [independent review record](completeness-review.md#step-6-final-independent-review) gives the final verdict, reproduced checks and remaining limitations; the [local PR description](completeness-pr.md) records the publication/CI handoff.

| Document                                                   | Contents                                                                                                                                                                           | Language |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| [architecture.md](architecture.md)                         | Pipeline, source layout, value and heap layouts, calling convention, machine model, runtime linking; [numeric IR guarantee and its boundary](architecture.md#numeric-ir-guarantee) | English  |
| [incremental-cache.md](incremental-cache.md)               | Persistent frontend, IR and x64 emission reuse, CLI statistics, invalidation evidence, deterministic reconstruction and bounded cleanup (#740)                                     | English  |
| [runtime-linking.md](runtime-linking.md)                   | Decision record: lexical linking of optional runtime parts, `--link` and `--print-link` (#182)                                                                                     | English  |
| [semantic-replay.md](semantic-replay.md)                   | Public compile replay inputs, raw evidence, hosted candidate coverage and acceptance requirements (#617)                                                                           | English  |
| [builtin-module-pruning.md](builtin-module-pruning.md)     | Reachability pruning of built-in module exports (`node:fs` named imports), size evidence and limits (#440)                                                                         | English  |
| [fs-path-dependencies.md](fs-path-dependencies.md)         | Which runtime parts `node:fs` and `node:path` link, and the `nona:internal/path-core` split (#439)                                                                                 | English  |
| [intrinsics.md](intrinsics.md)                             | Decision record: the logical-x64 machine model and the `__nonaRegexpVm` intrinsic namespace (#183)                                                                                 | English  |
| [roadmap.md](roadmap.md)                                   | Performance and platform plan derived from the V8 blog, with status                                                                                                                | English  |
| [simd.md](simd.md)                                         | Where the runtime spends its instructions and which routines vector instructions speed up (#253)                                                                                   | English  |
| [perf-cpp.md](perf-cpp.md)                                 | Nona vs optimized C++ on arithmetic, call and UTF-16 string kernels, gap analysis (#401)                                                                                           | English  |
| [perf-cpp-gaps.md](perf-cpp-gaps.md)                       | Ranked gap-to-cause map and Fix A/B results for the C++ gaps (#402)                                                                                                                | English  |
| [completeness-review.md](completeness-review.md)           | Independent review record of the completeness audit (#394): verdict, reproduced checks, limitations                                                                                | English  |
| [completeness-pr.md](completeness-pr.md)                   | **Historical:** prepared PR text of the v0.20.0 completeness audit (#394)                                                                                                          |
| [history/status.md](history/status.md)                     | **Historical:** Final ES2020 audit for 0.17-0.20: full Test262 on Windows, compile-time `eval`, remaining failures                                                                 | Russian  |
| [es2020-contract.md](es2020-contract.md)                   | The ES2020 completion contract: scope, documented exceptions, how completion is judged                                                                                             | English  |
| [history/language-support.md](history/language-support.md) | **Historical:** Language feature matrix (checked for Nona 0.5.0); see [site version](https://40oleg.github.io/nona/guide/language-support) for current details                     | Russian  |
| [test262.md](test262.md)                                   | The Test262 baseline and how it is run                                                                                                                                             | English  |
| [object-model.md](object-model.md)                         | Object header, shapes, slots and property lists, inline caches                                                                                                                     | English  |
| [runtime-memory.md](runtime-memory.md)                     | Allocation, rooting, safepoints and exception rules of the runtime                                                                                                                 | Russian  |
| [host-apis.md](host-apis.md)                               | Host APIs available to programs (timers, `process`, `fs`, FFI and more)                                                                                                            | English  |
| [intl.md](intl.md)                                         | `Intl` for the `en` locale (NumberFormat, DateTimeFormat, Collator, PluralRules), limits, Test262 `intl402` (#300)                                                                 | English  |
| [process.md](process.md)                                   | The `process` API on all targets                                                                                                                                                   | English  |
| [fs.md](fs.md)                                             | `node:fs` and `nona:fs`                                                                                                                                                            | English  |
| [path.md](path.md)                                         | `node:path` and `path`                                                                                                                                                             | English  |
| [network.md](network.md)                                   | `node:http`, `node:net`, `node:tls` and `node:https`                                                                                                                               | English  |
| [npm.md](npm.md)                                           | npm packages: `node_modules` resolution, CommonJS, ES module interop, support modules                                                                                              | English  |
| [ffi.md](ffi.md)                                           | Native functions (`nona:ffi`, `nona:win32`)                                                                                                                                        | English  |
| [win32-settings.md](win32-settings.md)                     | Modeless Windows x64 settings windows (`nona:win32/settings`), events and lifecycle (#649)                                                                                         | English  |
| [gui.md](gui.md)                                           | Experimental Ubuntu x64 GTK GUI (`nona:gui`), API, installation, two-screen application, hosted X11/Wayland and pending native receipts (#664)                                     | English  |
| [gui-elements.md](gui-elements.md)                         | Retained element API, layout/style, local assets, drawing storage and transactional updates (#664)                                                                                 | English  |
| [windows-executables.md](windows-executables.md)           | Windows subsystem, icons, manifests and version information                                                                                                                        | English  |
| [native-platforms.md](native-platforms.md)                 | The eight native targets and their execution evidence                                                                                                                              | English  |
| [self-hosting.md](self-hosting.md)                         | Building the compiler as a native executable                                                                                                                                       | English  |
| [program-corpus.md](program-corpus.md)                     | The combination program regression corpus                                                                                                                                          | English  |
| [AbortSignal timeout](abort-timeout-investigation.md)      | Unresolved timeout liveness investigation, evidence and hosted validation requirements (#632)                                                                                      | English  |
| [ci-runners.md](ci-runners.md)                             | GitHub-hosted CI runners with a self-hosted Windows overflow                                                                                                                       | English  |
| [formal-verification.md](formal-verification.md)           | The Lean proof prototype for IR move rules                                                                                                                                         | English  |
| [matrix-calculator.md](matrix-calculator.md)               | Example program: matrix operations and a standalone EXE                                                                                                                            | Russian  |

The [numeric loop proof diagnosis](numeric-loop-proof-720.md) traces matrix and typed-array loops through IR and x64 assembly, records the baseline and bounds/cell invalidation limits, and scopes step 2 of #720.

The [HTTP keep-alive verification record](issue-601-verification.md) documents the queued socket completion fix, focused regressions, CI repair investigation and pending hosted validation for #601.

The [JSON memory acceptance record](issue-718-json-memory.md) documents the
paired hosted protocol, complete output verification, buffer experiment and
pending scale-1 results for #718, including the workflow activation blocker.

The [HTTP and HTTPS drain verification record](issue-615-verification.md) documents the drain propagation repair, reproduced partial-send failure, focused local evidence and pending hosted acceptance for #615.

The [GC profiling contract](gc-profiling.md) defines opt-in collection events,
phase boundaries, byte accounting, bounded capture and offline pause reports.
The [dated hosted GC comparison record](gc-profile-bench-2026-12-16.md) reports
paired overhead, executable sizes, HTTP stability and sampling limitations.

The [native GC diagnosis record](native-gc-diagnosis-646.md) documents scoped native execution diagnosis, retained failure evidence and a candidate lookup optimization for #646. Full hosted acceptance remains pending; the evidence does not establish a universal cause or a released fix.

The [bounded hosted startup comparison](issue-638-startup-comparison.md) describes the Windows/Linux environment startup protocol, fixed-sentinel native proof and separate parent/Node full-shape checks for #638. Actual native timing, cleanup verification and full hosted CI remain pending; no timing improvement is established.

The [v0.35.0 candidate handoff](release-v0.35.0-candidate.md) records the release scope, verified prerequisite receipts, hosted measurements and remaining validation and publication gates for #634. Release completion remains pending.

The [v0.36.0 verification record](release-v0.36.0-candidate.md) identifies the shipped features, measured source and benchmark artifacts.

The [compiler performance protocol](compiler-performance.md) defines bounded
CommonJS compiler measurements, cache isolation and diagnostic attribution for
#670, with the [completed dated synthetic baseline](../bench/compiler/baselines/2026-11-28-commonjs.md),
the separate public pg observation awaiting hosted results, and the outstanding
original VI Toolkit inputs and timing attribution.

The [object allocation investigation](object-allocation-investigation-717.md)
records surviving scalar-replacement sites, counter calibration, hosted baseline
samples and the remaining application/hosted evidence for #717.

The user documentation is on the site (`site/`); pages that mirror documents from this directory are generated by `site/scripts/sync-docs.mjs`. [`../CHANGELOG.md`](../CHANGELOG.md) lists the changes per release and [`../PERFORMANCE.md`](../PERFORMANCE.md) the measurements.

The [call performance investigation](call-performance.md) records the #716
acceptance baseline, focused call matrix, separate source-site lookup and target
guard traces, hosted protocol and outstanding measurement evidence.
