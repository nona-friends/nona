# Compiler liveness allocation implementation plan

**Goal:** Address #738's missing production optimization by avoiding operation
snapshots in analyses that consume only block boundaries.

**Design:** Retain the existing backward fixed-point algorithm and operation
transfer semantics. Extract its boundary result as `analyzeBlockLiveness(fn)`;
`analyzeLiveness(fn)` adds the existing independent operation snapshots. Switch
initialization, numeric, nullish and typed-loop analyses to the boundary API.
No results are cached across IR revisions. Code generation, root maps and passes
that read operation snapshots retain the full API.

**Constraints:** Existing branch and claim; no push, PR, merge or release action.
Serial focused tests only, BelowNormal priority and affinity 3. Full compiler
bootstrap and end-to-end performance validation remain hosted.

## Task 1: Boundary analysis and production consumers

- [x] Add failing hand-counted boundary tests covering loops, exception edges,
      overwritten handler inputs, multiple destinations, pinned locals, malformed
      CFGs and snapshot independence. Compare the captured self-hosted RegExp graph
      against full analysis, including Set iteration order.
- [x] Extract `BlockLiveSets` and `analyzeBlockLiveness` in `src/ir/liveness.ts`;
      update the four boundary-only consumers, without changing the solver.
- [x] Instrument both APIs and update the hand-counted diagnostic test to
      distinguish solving from snapshot materialization.
- [x] Run relevant liveness, optimizer and diagnostic tests serially; add native
      agreement for the boundary path to `tests/selfhost-liveness.test.ts`.

## Task 2: Evidence and reporting

- [x] Measure the focused captured-graph analysis with uninstrumented Node and
      native code, retaining raw serial samples and identifying the scope precisely.
- [x] Document the boundary API contract in `docs/architecture.md` and link a
      dated optimization receipt from the existing reporting status. Update changelog.
- [x] Run changed-file formatting, document-link checks and `git diff --check`.
- [ ] Review the diff, commit as the repository owner, and report remaining
      hosted evidence requirements without claiming the cold-build targets are met.

## Verification record

- The five new boundary tests first failed because the block-only API was absent;
  after extraction, 36 focused liveness and optimizer tests passed.
- Native captured-graph agreement and real compiler diagnostics each passed.
  The latter checks all four consumers avoid full snapshots and verifies
  instrumented/uninstrumented executable equality and nested visit counts.
- `npm run build` and `npm run check:doc-links` passed (2,430 links, 338 documents).
- Independent read-only review found no blocking or correctness issues. Hosted
  compiler performance, peak RSS, bootstrap and cold targets were explicitly
  outside that local review and remain required before claiming issue completion.
- Commit blocked: `git add` could not create the shared worktree metadata's
  `index.lock` (permission denied). No index, HEAD, branch or remote was changed.
  The completed working files remain available for the coordinator to commit;
  a complete patch is retained in `work/issue738-review/review-fix.patch`.
