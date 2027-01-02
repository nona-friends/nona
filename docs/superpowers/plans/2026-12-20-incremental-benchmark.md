# Incremental benchmark implementation plan

**Goal:** Complete issue #740's benchmark protocol and acceptance documentation.

**Architecture:** Keep the pinned release compiler comparison unchanged. Add an
independent fresh-process Node CLI runner, exact-size generated ES module graphs,
per-sample cache isolation, retained receipts and deterministic/oracle validation.

**Constraints:** Stay on the supplied branch; no push, PR, merge or release.
All local commands run serially; only small targeted checks run locally. The
full 10/100/256/1,000-module matrix runs hosted on Linux and Windows. New hosted
evidence cannot be obtained until the harness pushes this commit.

1. Add bounded protocol tests for graph sizes, edits, conditions, cache-state
   preparation, failed validation, distributions and completeness. Run them red.
2. Implement `bench/compiler/incremental.mjs` with separate full/cold/runtime-warm/
   unchanged/leaf/shared/conditions cases and default/no-inline assumptions.
   Retain commands, process output, timing, compiler/source hashes, machine,
   statistics, byte comparisons and failure evidence. Run tests green.
3. Add a hosted workflow for the complete matrix with always-uploaded artifacts.
   Assign the new tests to exactly one suite.
4. Replace partial implementation wording in the reference, READMEs, changelog
   and site translations. Describe conservative invalidation, controls, limits,
   cleanup and measured evidence without inventing hosted results.
5. Run a small native smoke, build, suite-manifest, formatting and documentation
   checks. Review the diff, record remaining hosted validation and commit.

**Review focus:** Exact reachable module counts; isolation from inherited NONA
environment; failed or missing samples cannot become passes; unchanged runtime
warming cannot be mistaken for application reuse; every scenario needs its own
matching uncached image and Node oracle. Timeouts must leave no compiler alive.

**Execution record:** Implemented the separate protocol, serial hosted matrix,
bounded tests, acceptance reference and all CLI/performance site translations.
Retained ten local 10-module observations, including one final-driver check.
Independent read-only review found no critical/important issues; its malformed
statistics aggregation finding was reproduced by a failing regression and fixed.
Targeted tests, build, formatting and documentation checks are recorded in the
completion response. Full hosted measurements remain pending under the no-push
constraint; implementation readiness does not imply full acceptance.
