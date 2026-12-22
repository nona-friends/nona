# GC attribution implementation plan

**Goal:** Implement step 2 of #722: allocation, survival, storage and latency attribution.

**Architecture:** Keep profiling opt-in and independent of collector counters. Finalize
the preceding allocation's kind before the next allocation, collection or exit;
producers must assign their final heap kind before those boundaries. Wrap physical
allocator entries once, including raw fast/slow paths. Store bounded samples in
unmanaged image data and resolve names in the offline reporter.

**Constraints:** Stay on this branch; no push/PR; targeted Windows tests with
concurrency 1; no full suites or hosted workload measurements (step 3).

## Tasks

- [x] Add failing native assertions for exact kinds/bytes, survival and latency.
- [x] Implement allocator wrappers, final-kind accounting, bounded lifetime and
      latency capture, site IDs and offline function/source mapping.
- [x] Snapshot occupied/accounted/reachable bytes independently of rt.liveBytes;
      expose mappings/cache, side tables, stacks, metadata and buffer ownership.
- [x] Extend native tests for specialized marking, reuse, deferred sweeping,
      buffer aliases/resize/detach/shared lifetime and sample saturation.
- [x] Update the profiling contract/overhead documentation and changelog.
- [x] Build, format changed files, run targeted tests and doc-link checks; review
      disabled emission.
- [ ] Commit as the owner without pushing: blocked by read-only shared Git metadata.

## Review focus

- Typed headers are initialized before finalization; raw slow delegation counts once.
- No profiler pointer becomes a GC root; stale sample pointers are never dereferenced.
- Delayed dead cells and cached mappings are not reachable survivors or OS release.
- Multiple views and inline storage never duplicate physical backing allocations.
- Saturation preserves counters, program output/status and collector correctness.

## Execution notes

The preceding release is verified complete. Issue #722 is claimed by this harness.
The owner's detailed execution request authorizes inline implementation; no branch
changes, extra approval handoff, full suite or later-step benchmark work is needed.

Validation: build; 26 profiler tests; 6 focused GC tests; 5 focused buffer tests;
1 Windows stack test; changed-file Prettier and 2,289 documentation links.
The final parser range guard was rechecked with three profiler tests. All tests
ran serially. No full suite, hosted benchmark, push or PR was run.

Commit blocker: git add and git commit both failed creating the worktree
index.lock in the shared clone outside the writable checkout. Changes remain
uncommitted; no permissions or repository metadata were altered.
