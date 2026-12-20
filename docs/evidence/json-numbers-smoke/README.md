# JSON numeric smoke receipt

This Windows x64 run used Node 26.9.0 and 100 input elements per workload.
It validates the paired measurement tooling, not performance acceptance.
`identity.json` identifies the parent commit and dirty working tree;
`source.patch` records the runtime changes at measurement time. The benchmark
and shared corpus are in `bench/json-numbers.mjs` and
`tests/helpers/json-number-patterns.ts` in the containing revision.

Command: `node bench/json-numbers.mjs --smoke --out work/json-number-smoke`.

`rows.json` retains all 24 raw measurement rows. `report.md` reports the
before/after execution times, allocations, selection/emission costs and copies
for integer arrays, float arrays and mixed objects in both sinks. Each timing
is a single smoke sample, so no speedup or digit-selection bottleneck is claimed.

The 100-element float array changes from 100 temporary numeric strings to zero
in both sinks. Integer controls have zero selections and numeric temporary
copies. Full hosted evidence remains **pending**: the local-only task forbids
pushing this workflow. The prepared `json-number-formatting-evidence` workflow
must complete after the harness pushes the branch; retain its exact-commit
artifact and report before accepting the performance portion of #733.

## Review follow-up: hosted evidence is still blocking

The latest review check on 2026-12-20 used source commit
`60f76daae35a0617acd5b8217d0225814e5ef2b0`. The exact-SHA Actions API query
returned `{"total_count":0,"workflow_runs":[]}`; the remote branch lookup
returned no branch, and the all-state PR lookup for `nona/issue-733` returned
`[]`. All three queries succeeded against `nona-friends/nona`. The issue remains
open with milestone `v0.43.0` and labels `enhancement`, `blocked`, `nona-agent`
and `nona-agent:wip`; this follow-up continues the existing harness claim.
There is no final-source hosted evidence to download. The requested workflow
run requires the harness to push this branch first; the owner's no-push limit
prevents completing that prerequisite in this task. The blocking finding remains
unresolved. The documentation commit recording this check does not change the
runtime or substitute for a successful hosted run of the final pushed SHA.

On 2026-12-20, the reviewed source commit was
`91eed4c2a705db217706da5a2b01237f1547ddb1`. GitHub's Actions API returned zero
runs for that exact SHA in `nona-friends/nona`, and `git ls-remote origin
refs/heads/nona/issue-733` returned no branch. The owner prohibits pushing from
this task, so a hosted run of this source cannot be dispatched here. No hosted
results or performance acceptance are claimed. The blocking review finding
remains unresolved.

A subsequent review check on 2026-12-20 examined the full current source SHA
`cf45eaa24a1ed7b8cb6fb725549ef1a65716c21d` with:

```powershell
git ls-remote origin refs/heads/nona/issue-733
gh api 'repos/nona-friends/nona/actions/runs?head_sha=cf45eaa24a1ed7b8cb6fb725549ef1a65716c21d' --jq '{total_count,workflow_runs: [.workflow_runs[] | {id,name,head_sha,status,conclusion,html_url}]}'
```

Both commands succeeded. The first returned no branch; the second returned
`{"total_count":0,"workflow_runs":[]}`. No PR exists for this branch either.
Consequently there is still no hosted run URL or artifact to retain. Dispatching
the workflow on another ref would not validate this source SHA. The explicit
no-push instruction remains in force; this evidence update does not resolve
the blocking finding or establish any of the pending acceptance results.

After the harness pushes the final branch commit, use the workflow file
`.github/workflows/json-numbers.yml` (display name
`json-number-formatting-evidence`). Its PR trigger excludes Markdown-only
updates, so explicitly dispatch it if no run exists for the final SHA:

```powershell
gh workflow run json-numbers.yml --repo nona-friends/nona --ref nona/issue-733
gh run list --repo nona-friends/nona --workflow json-numbers.yml --branch nona/issue-733
gh run view RUN_ID --repo nona-friends/nona --json headSha,status,conclusion,url
gh run download RUN_ID --repo nona-friends/nona --dir work/json-number-hosted-RUN_ID
```

Require `headSha` to equal the final pushed branch SHA and the run to complete
successfully. Retain the run URL and the entire `json-numbers-SHA-ATTEMPT`
artifact before its 90-day expiry, including `identity.json`, `rows.json`,
`report.md`, build logs, differential execution receipts and the test log.
Check that the identity records the same SHA, a clean source tree and
`smoke: false`. The tests must pass both 100,000-pattern sink/growth cases,
numeric diagnostics and ordinary Number formatting. Report all before/after
timing, allocation, selection, emission and copy columns for each workload
and sink from the retained report; the integer rows remain the control.
Only then can the performance finding be resolved. This handoff does not
authorize merging, release work or dependent work.

Local follow-up validation: `npm run build` passed, and
`node --test --test-concurrency=1 dist/tests/json-number-diagnostics.test.js`
passed its single test. These checks verify the diagnostic path, not the
hosted performance or full differential acceptance criteria.
