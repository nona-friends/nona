# Issue #739 execution evidence

**Candidate execution is deferred; infrastructure steps 1–3 are implemented.**
The original [status.json](status.json), retrieval metadata and raw bytes record
the earlier blocked-before-dispatch inspection on 2026-12-20. They are historical
evidence, not a statement that the infrastructure is still absent. The current
[handoff.json](handoff.json) separates implementation readiness from pending hosted
validation and candidate execution. There is no current release-candidate
conformance measurement or new regression claim.

## Partial delivery and pull request scope

Part of #739

This branch delivers reproducible selection/execution, accountable reports,
gated hosted workflow and bounded witness infrastructure, plus historical
evidence preservation and the deferred execution procedure. It does not
complete #739. The harness-generated pull request must use the standalone issue
reference above and leave #739 open when merged; it must not use a closing keyword.
There is no existing pull request for this branch as of this review correction.
The issue remains open. The owner subsequently consolidated its v0.46.0
planning milestone into v0.40.0. The earlier claim and milestone recorded below
are historical evidence. The approved v0.40.0 candidate must include the other
required compiler changes in the consolidated release scope before the audit.

The remaining work is hosted validation after the harness push, approved
candidate pinning, complete Linux/Windows audits with separate Intl
results, equivalent historical comparison, regression investigations, confirmed
defect follow-ups, the candidate Node/native witness appendix and final measured
publication. The current checklist is in [the gated handoff](../../../test262.md#deferred-execution-checklist);
`status.json` preserves the earlier inspection's checklist.
Candidate execution must follow the owner's instruction below. This partial
delivery does not authorize dependent issue work or release publication.

## Prerequisite checks and retained evidence

The inspected checkout is `efde1bc0bc163b0a9415a40b385638f5e59c4cc4`
(`nona/issue-739`, package version `0.38.0`). The retained Test262 pin is
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`. No release-candidate compiler SHA
has been frozen.

At that historical inspection, execution could not proceed:

- The preceding #739 infrastructure implementation is absent. The legacy audit
  wrappers omit `intl402`; the runner still excludes documented supported features,
  and the summary merges reruns by path and classifies failures using source-text
  searches. These tools do not meet the requested coverage and classification
  requirements. The inspected local history and registered workflow inventory
  contain no dedicated complete Test262 audit workflow.
- The [owner's candidate instruction](https://github.com/nona-friends/nona/issues/739#issuecomment-7888242065)
  requires the actual v0.46.0 candidate after preceding changes land, and says not
  to compete with v0.39.0 validation by running a full audit now. The issue's
  milestone was v0.46.0 at inspection; this checkout is not an identified
  candidate. The later consolidation changes the target candidate to v0.40.0,
  while the preceding-change and no-competing-audit requirements still apply.
- This session cannot publish missing workflow code because pushing is explicitly
  prohibited. No hosted audit was dispatched and no local audit was substituted.

The initial evidence session could not stage the files because `git add` was
denied when creating `clone/.git/worktrees/issue-739/index.lock` in the shared Git
metadata outside the writable checkout. The harness subsequently committed the
evidence in `92ec12d4d3b556799e8988ae124cf10f5609ab5a` and the documentation
in `0b499c1c3d9af72b80b37d7a6d185ef720cf4e0b`. That initial staging failure is
historical, not a current uncommitted-file status. No permission or branch state
was changed in the evidence session to bypass the restriction.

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

The outstanding historical work in `status.json` includes both full hosted platform runs,
historical comparison, regression investigation and the separate bounded
Node/native witness appendix. That appendix must retain phase/completion,
ordered effects and identity assertions for the script/module, async-arrow/call,
escaped-identifier, newline/parenthesis, receiver, sparse `findLast` and named
RegExp-indices examples. Reference [#742](https://github.com/nona-friends/nona/issues/742)
without implementing it or making it an audit prerequisite. Keep missing Intl
locale/time-zone/calendar data separate from algorithm failures. Only confirmed
unresolved defects warrant deduplicated follow-up issues. Publication of measured
results remains pending; this partial branch publishes prerequisite status only.

## Current infrastructure handoff

The [workflow](../../../../.github/workflows/test262-audit.yml) defaults to bounded
validation. `freeze-selection` inventories the pinned sources without running
cases; only `execute-candidate` runs the full audit after checking the reviewed
selection checksum and exact compiler/tooling identities. No full run was
dispatched here. Literal hosted runners, 32 serial shards per platform, final
coverage reconciliation, separate Intl reports and always-attempted raw uploads
are described in [the procedure](../../../test262.md#hosted-workflow-and-gated-handoff).
An interrupted/missing artifact remains an incomplete audit.

The 17 Node/native witness pairs live outside Test262 totals and retain source
modes, phases, completion kinds, ordered effects and identity assertions. Bounded
PR validation will measure its own compiler; the actual v0.40.0 candidate appendix
remains pending. Known #742 is linked for investigation without implementing it.

Preserve the original `raw/` bytes and `status.json`. Future measured evidence
must add its run/attempt identities, original archive metadata/checksums and
verified durable storage locations using the
[retrieval procedure](../../../test262.md#raw-artifacts-cancellation-and-durable-retrieval).
The existing archives are filtered v0.8.0 evidence; they are never promoted to
a complete historical baseline by this workflow.
