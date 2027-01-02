# Test262 selection and execution plan

Scope: issue #739, step 1 only. The owner's supplied execution plan authorizes
implementation on the existing branch. Full audits, report comparison, hosted
workflows, runtime fixes, pushes and PR creation are deferred.

Design: preserve filtered smoke behavior; dispatch an explicit
`TEST262_MODE=supported-contract` to shared audit helpers and an isolated compiler
process. Parse YAML frontmatter, enumerate case variants before filtering, retain
exclusion reasons, read original pinned Git blobs, and freeze build, tool,
selection and runtime identities. Preserve evidence incrementally and reject
incompatible resumes. Diagnostics only establish negative success when their
phase and exception type are known; otherwise record an adapter limitation.

1. Add failing focused tests in `tests/test262-audit.test.ts` for metadata,
   variants, selection, phase/type checking, async completion, original bytes,
   provenance/resume rejection and compilation/execution timeouts.
2. Implement `scripts/test262-audit-{config,helpers,runner,compile}.mjs`, sharing
   host helpers with the smoke runner; keep default filtered CI unchanged.
3. Stamp builds with source/output hashes and verify that stamp in audit mode.
4. Document the execution contract in `docs/test262.md`, add the changelog entry,
   run the focused test file with concurrency 1, build/type checking, changed-file
   Prettier checks and documentation link checks. Review the diff and commit.

Rulings: use a maintained YAML parser rather than frontmatter regexes. Keep
unattributable compiler diagnostics and resolution errors out of negative passes.
Use sequential child processes so compilation hangs cannot block progress logs.
Retain the old wrappers for step 3's workflow handoff; new mode is explicit.

Execution record:

- Added pinned YAML parsing, inventory/variant/exclusion helpers, original Git
  blob snapshots, build provenance, immutable compiler/tool snapshots, per-case
  input-manifest verification and independent process deadlines.
- Kept the legacy filtered runner in `scripts/test262-filtered.mjs`, dispatched
  by the original entry point, and shared the existing host/agent helpers.
- Independent read-only review found three important issues: supported
  `Promise.withResolvers` was excluded, failed/duplicate async completion could
  be ignored by runtime negatives, and orphaned reports lacked overwrite
  protection. Each was reproduced by a failing focused test and corrected.
- A native regression also reproduced displaced source `use strict` directives;
  the bounded adapter now preserves the source's own strict semantics.
- Ruling: phase/type-ambiguous binder/module diagnostics remain explicit adapter
  skips rather than negative passes. This conservatively reduces executable
  coverage until the compiler exposes a trustworthy diagnostic distinction.
- No minor review findings were deferred. Full pinned-corpus coverage, hosted
  multi-platform behavior, actual candidate measurements and later reporting
  work remain outside this step under the owner's instructions.
- Verification: `npm run build`; all 20 tests in
  `node --test --test-concurrency=1 tests/test262-audit.test.ts`; the retained
  Node/compiler startup and changed-manifest check rerun separately after its
  test was extended to use the frozen snapshot; `npm run check:doc-links`
  (2431 links in 339 documents); changed-file Prettier and `git diff --check`.
