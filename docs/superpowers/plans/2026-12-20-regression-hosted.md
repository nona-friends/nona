# Hosted performance reporting implementation plan

> **For agentic workers:** Use superpowers:executing-plans for this authorized final step of #741.

**Goal:** Integrate the existing paired driver into bounded, reporting-only hosted CI.

**Architecture:** One read-only Linux x64 job prepares immutable checkouts and a pinned common Acorn input, then measures sequentially. A small hosted helper resolves event identities and publishes complete or partial reports offline. Full runs add an independently built identical-revision calibration and actual synthetic child-process validation.

**Tech stack:** GitHub Actions, Node.js 26, existing benchmark protocol and comparison modules.

**Spec:** Issue #741 step 3 and [the measurement contract](../../performance-regression.md).

## Constraints and review focus

- Keep the current branch, claim and milestone; commit without pushing or opening a PR.
- Only serial focused local tests; full native measurements remain hosted.
- No privileged PR event, persisted checkout credentials, shared dependency caches or secrets.
- Reject mutable dispatch refs; distinguish driver, base and candidate identities.
- Preserve failed preparation, malformed/truncated raw measurements and diagnostic failures.
- Never call missing evidence an improvement or treat one calibration as stability.
- Publication must run after failed measurements, with time reserved before the job deadline.

## Task 1: Hosted integration and reproduction

- [x] Add failing focused tests for event identity, incomplete publication and calibration.
- [x] Implement `bench/regression/hosted.mjs` and `.github/workflows/performance-regression.yml`.
- [x] Update performance, benchmark and CI references plus the changelog.
- [x] Run focused performance tests serially, formatting and documentation links.
- [x] Review workflow security, limits and evidence.
- [ ] Commit the result (blocked by filesystem permissions on the external Git metadata directory).

## Verification record

- Serial four-file performance suite: 70 tests, 64 passed, 6 hosted/Linux-only skips, no failures.
- `npm run build` and the emitted hosted-reporting test file: passed (10/10).
- Prettier on changed files, `git diff --check`, actionlint v1.7.12 and `npm run check:doc-links`: passed (2,418 links).
- Independent read-only review found two Important partial-publication bugs. Invalid record/environment shapes are now isolated per report, and incomplete checkpoints recover later raw samples while preserving failure/identity receipts. Both new tests failed before the fixes and passed afterward.
- Missing plan identities cannot establish identical-revision calibration; the focused regression test failed before the guard and passed afterward.
- No push, PR, merge, release action, dependent work or issue-label/milestone mutation is part of this step.
- Staging and commit were attempted as `helgus <oleg.merkulov701@gmail.com>` but Git could not create `clone/.git/worktrees/issue-741/index.lock`: permission denied. That metadata directory is outside this checkout's writable root; changes remain uncommitted for the harness.

Hosted end-to-end execution of this commit requires the harness push. Do not dispatch an older revision as evidence for these changes.
