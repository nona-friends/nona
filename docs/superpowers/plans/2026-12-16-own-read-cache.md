# Own-read cache implementation plan

**Goal:** Address #715 with attributed diagnostics, bounded capacity, reproducible measurements and invalidation checks.

**Architecture:** Compare fixed 2/4/8 entries with two inline entries plus a lazily allocated six-entry extension. Select from measured misses, time and storage. Diagnostic counters and bounded distinct-shape tracking exist only in diagnostic images; the existing exit statistics printer reports them by source/site.

**Constraints:** Stay on this branch, single command/test concurrency, targeted tests only, no push or PR. Preserve the harness claim. v0.38.0 completion verified; #715 belongs to current v0.39.0. Native extension storage contains immutable shape IDs and slot metadata only, never managed receiver/value/node pointers.

## Steps

- [x] Add native regression tests; observe missing diagnostics fail.
- [x] Add diagnostic configuration, source attribution and fixed-capacity controls; measure baseline.
- [x] Implement adaptive bounded extension and validate capacity/eviction plus mutation, prototype, accessor, receiver, out-of-line and GC cases.
- [x] Run serial shape/history/isolated benchmarks and a small Richards sample; retain raw results and report executable/static/dynamic costs.
- [ ] Document invalidation guarantees in object-model reference; add changelog; format touched files, build, run targeted checks, review and commit.

## Review focus

Extension pointers must never be confused with miss counters. Layouts must agree between runtime and code generation, including method/length/super sites and cached base images. Allocation must not collect. Getter reentrancy must not publish stale receiver/node pointers. Own hits must survive GC while inherited hits continue to check epoch and prototype.

## Verification record

The initial diagnostic test failed on the unchanged branch (empty stderr). Native capacity/eviction, source attribution, mutation/GC, layout and overflow tests now pass. Twelve relevant existing cache regressions pass on Windows. The independent read-only review found no critical/important issues; its additional-realm metadata finding was reproduced by a failing generated-program test, fixed, and verified green. No review findings were deferred.

Linux execution and non-x64 execution remain hosted validation, and local short Richards timing is not statistically conclusive. All commands ran with test concurrency 1; one briefly overlapping measurement was discarded and replaced by the final serial archive. No push or PR is authorized.

Commit blocker: `git add` failed before staging with permission denied creating the linked worktree index lock under the shared clone `.git/worktrees/issue-715`. That path is outside the permitted writable checkout. No Git metadata was relocated or permissions changed. The implementation, review, 23 targeted tests, formatting, doc links, and final serial measurement fingerprints/checksums passed; the harness must create the requested commit. Suggested subject: `Improve own-property reads with bounded adaptive caches (#715)`.

## Blocking review follow-up: hosted execution

The review requires real hosted Linux execution, rather than ELF linking.
The existing branch has no workflow for this experiment. The current session
may commit locally but may not push or open a PR; WSL is unavailable.

Use the existing portable regressions and benchmark driver in a dedicated
GitHub-hosted Linux/Windows workflow with matrix parallelism 1. Retain the
exact source identity, native regression TAP and execution evidence, all
shape/history/isolated and paired timing reports, diagnostic reports, Richards
checks, native images and process streams. Validate report completeness before
summarizing timings. Keep Linux acceptance explicitly open until the harness
pushes and the hosted evidence is inspected.

- [x] Write report-validation tests for missing phases, bad checksums,
      mismatched source/platform, absent diagnostics and invalid Richards runs;
      observe failure before implementing the validator.
- [x] Add the focused serial workflow and retain benchmark process streams and
      image/workload hashes alongside the existing source fingerprint.
- [x] Run the validator tests, build, focused Windows native regressions,
      formatting and document-link checks.
- [ ] Commit without pushing (blocked by the shared Git index permissions).
- [ ] Run and inspect hosted Linux/Windows evidence after the harness push;
      update the measurement reference before claiming #715 complete.

The follow-up's independent read-only review found an invalid job-level
`runner.environment` reference; it was moved to step-level environment and
persisted for subsequent steps. Its minor missing-provenance checks were
covered by a failing fixture and fixed: reports must retain image/workload
hashes, a Richards revision and consistent GitHub-hosted run identity.

Ruling: keep the original hosted-execution finding open until a real run is
available. The no-push instruction precludes publishing the new workflow in
this session; treating the new pipeline as completed Linux validation would
give reviewers unsupported runtime and performance claims.

Follow-up verification: build succeeded; six evidence-validator tests and
18 focused Windows native tests passed, including explicit GC modes. A serial
Windows diagnostic replay verified all 28 processes and 56 shape checksums,
raw stdout/stderr and exit records, and image/workload hashes. Touched-file
Prettier checks and all 2,276 document links passed. The actionlint download
stalled and was interrupted; no workflow execution is claimed.

The follow-up `git add` attempt failed creating
`clone/.git/worktrees/issue-715/index.lock` with permission denied. The linked
Git metadata remains outside the writable checkout. Changes are unstaged;
no commit, push or PR was created. The harness must commit and push the changes,
then collect and review the hosted evidence. Suggested commit subject:
`Add serial hosted own-read cache validation (#715)`.
