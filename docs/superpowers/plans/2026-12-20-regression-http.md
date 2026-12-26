# Paired HTTP and isolated diagnostics implementation plan

**Goal:** Implement step 2 of #741, extending the committed process runner.

**Architecture:** Compile the same dedicated HTTP fixture for both revisions,
with dynamic serialization and a precomputed-byte control. Run sequential,
alternating blocks with body validation and excluded warm-up. Run HTTP health
sampling and completed-allocation instrumentation separately from ordinary
timings. Preserve unsupported capabilities separately from supported failures.

**Constraints:** Stay on the harness branch. No push, PR, merge or release work.
Only cheap serial adapter tests and bounded Node smoke locally; native load,
RSS and diagnostic validation require hosted Linux. No confidence decisions or
hosted workflow/reporting integration in this step.

- [ ] Write failing adapter tests for equivalence, phase accounting, independent
      fatal failures, process-tree cleanup and diagnostic capability states.
- [ ] Implement `bench/regression/http.mjs` and dedicated fixture, reusing soak
      response validation/histograms and existing process supervision.
- [ ] Implement `bench/regression/diagnostic.mjs`, completed-call instrumentation
      and known allocator probes; keep GC telemetry unavailable without an adapter.
- [ ] Extend the paired runner, provenance and raw sample recording; verify that
      diagnostics never enter timing summaries. Document diagnostic scope.
- [ ] Run relevant serial tests, formatting and link checks; review and commit.

Review focus: request/body errors, missing observations, process-tree cleanup on
startup/timeout/interruption, unsupported historical compilers, and instrumented
data accidentally included in timing comparisons.
