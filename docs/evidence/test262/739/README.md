# Issue #739 execution evidence

**Step 2 is incomplete: blocked before dispatch.** This index records prerequisite
checks and historical evidence recovery on 2026-12-20. It contains no current
release-candidate conformance measurement and establishes no regression claims.

The inspected checkout is `efde1bc0bc163b0a9415a40b385638f5e59c4cc4`
(`nona/issue-739`, package version `0.38.0`). The retained Test262 pin is
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`. No release-candidate compiler SHA
has been frozen.

Execution cannot proceed from this checkout:

- The preceding #739 infrastructure implementation is absent. The legacy audit
  wrappers omit `intl402`; the runner still excludes documented supported features,
  and the summary merges reruns by path and classifies failures using source-text
  searches. These tools do not meet the requested coverage and classification
  requirements. The inspected local history and registered workflow inventory
  contain no dedicated complete Test262 audit workflow.
- The [owner's candidate instruction](https://github.com/nona-friends/nona/issues/739#issuecomment-7888242065)
  requires the actual v0.46.0 candidate after preceding changes land, and says not
  to compete with v0.39.0 validation by running a full audit now. The issue's
  milestone is v0.46.0; this checkout is not an identified candidate.
- This session cannot publish missing workflow code because pushing is explicitly
  prohibited. No hosted audit was dispatched and no local audit was substituted.

The evidence could not be committed in this session: `git add` was denied when
creating `clone/.git/worktrees/issue-739/index.lock` in the shared Git metadata
outside the writable checkout. The files remain uncommitted. No permission or
branch state was changed to bypass this filesystem restriction.

The existing harness claim (`blocked`, `nona-agent:wip`), `enhancement` type,
`complex`, `nona-agent` queue label and milestone were read back and preserved.
No worker state was reset. The missing inputs were requested from the operator.

For both requested platforms, pass, fail, skip, timeout and crash totals are
**unmeasured**, represented as `null` in [status.json](status.json). They are not
zero. Coverage is unverified; there are no current attempts or reruns to reconcile.
No defects or newly failing equivalent cases have been confirmed by this work.

Historical recovery:

- The exact v0.8.0 tag compiler commit is
  `156192eb98a4c80851cdb89633f900c53b77c641`. Its published non-draft
  [release](https://github.com/nona-friends/nona/releases/tag/v0.8.0) has no assets.
- The successful [check run at that exact commit](https://github.com/nona-friends/nona/actions/runs/37238334238)
  still had nine downloadable report artifacts. All nine original ZIP archives
  and their extracted reports are retained under `raw/v0.8.0/`. Every downloaded
  archive matched the SHA-256 digest in GitHub's artifact metadata. Each report's
  Test262 revision matches the pin above; its stored counts reconcile to its
  unique path results. There are 3,187 retained path results across these reports.
- These are **filtered check.yml reports**, not the historical full audit.
  `status.json` records every report's original feature exclusions, path filters,
  target and harness settings. They cannot substitute for the requested complete
  Linux and Windows audit. Their legacy pass/fail/skip counts are retained without
  inventing a five-way classification.
- Original Git blobs for the tag's runner, wrappers, summary, workflow, smoke
  manifest, README and Test262 documentation are retained as `.txt` files under
  `raw/historical-source/`. The README's published aggregate claims are archival
  claims, not a case-level baseline recovered or revalidated here.
- Recovery was bounded to the exact-tag runs, release assets and tracked source;
  this does not establish that the full historical audit reports are unavailable
  everywhere. Recover those originals or perform the requested compatible hosted
  historical rerun before making an overall regression comparison.
- Legacy reports lack complete mode/source identities. Compare equivalent
  path/mode/source selections only after reconstructing those identities; report
  harness and selection changes separately. Aggregate differences do not establish
  regressions. Source-text searches for `eval` or feature names are not defect
  dispositions.

Evidence files:

- [status.json](status.json): incomplete status, blockers, recovered selections,
  reconciled historical counts and outstanding step-2 work.
- [retrieval.json](retrieval.json): original API URLs, archive identities and
  verified GitHub digests, plus historical source paths and Git blob IDs.
- [local-provenance.json](local-provenance.json): inspected checkout, tracked tool
  blobs, workflow paths and local history relevant to the missing prerequisite.
- [SHA256SUMS](SHA256SUMS): byte checksums for all evidence files except this
  checksum list itself. Preserve `raw/` bytes when extending the index; originals
  are excluded from Prettier.
- `raw/`: original API response bytes, downloaded archives, extracted reports and
  historical source blobs. These are retained evidence, not executable tooling.

The outstanding work in `status.json` includes both full hosted platform runs,
historical comparison, regression investigation and the separate bounded
Node/native witness appendix. That appendix must retain phase/completion,
ordered effects and identity assertions for the script/module, async-arrow/call,
escaped-identifier, newline/parenthesis, receiver, sparse `findLast` and named
RegExp-indices examples. Reference [#742](https://github.com/nona-friends/nona/issues/742)
without implementing it or making it an audit prerequisite. Keep missing Intl
locale/time-zone/calendar data separate from algorithm failures. Only confirmed
unresolved defects warrant deduplicated follow-up issues. Step 3's publication of
measured status remains pending.
