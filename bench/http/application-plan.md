# HTTP application benchmark implementation plan (#728)

The owner authorized advance implementation, review and a local commit only.
The harness already holds the issue claim. Stay on its branch and keep all
measurements sequential. No full local suites or release measurements.

1. Add deterministic 256-event fixtures and independent response expectations.
   Test paired payloads, validation failures and repeated-run statistics first.
2. Add equivalent node:http workloads for static responses, paired JSON paths,
   parsing, transformation, paired identifier extraction, URL parsing, async
   files, concurrent promises and mixed work. Use the pinned pg fixture separately
   so unavailable database dependencies cannot disable other workloads.
3. Add sequential isolated-process measurements, complete pre/post byte checks,
   warm-up exclusion, per-repeat latency, Linux CPU/RSS, server timer delay,
   raw logs, errors and bounded cleanup. Preserve failed and unsupported cells.
4. Integrate hosted release measurements with PostgreSQL and retained artifacts.
   Document protocol, limitations and honest local smoke results in PERFORMANCE.
5. Run only focused tests, short smoke and formatting/link checks; commit locally.

Review focus: truncated responses, child exit during startup/load, missing
runtimes, database setup failures and cleanup failures must remain visible.
Event-loop timer drift is a coarse observation, not a correctness threshold.
Allocation/GC pause data are unavailable unless supplied by separate profiling.

## Hosted failure and corrected-source handoff (2026-12-20)

The coordinator pushed `e6093734205ff1fa3048e6e448ebc8f40db77d99` and dispatched
[run 50647226660](https://github.com/nona-friends/nona/actions/runs/50647226660).
The application tests passed; the matrix and completeness assertion failed.
The [failure receipt](evidence/2026-12-20-hosted-failed/README.md) records all 156
cells and retained raw evidence. This supersedes the earlier missing-push blocker.

All three Nona PostgreSQL cells built but exited before readiness with
`ReferenceError: require is not defined`. The benchmark forced `--module` on its
CommonJS entrypoint, bypassing the wrapper that provides `require`. Removing that
flag lets the CLI select the correct entry format. The new opt-in native
regression reproduced the startup exit before the fix, then passed with complete
HTTP 500/JSON evidence for a deliberately unavailable database. This proves
startup and failure preservation, not a successful PostgreSQL query or throughput.
The full focused test file passed 13 tests with one Linux-only skip on Windows.

The workflow now runs that regression and a short real PostgreSQL route preflight
before measuring the unchanged 156-cell protocol. Both retain their logs and
reports separately, including on failure; smoke samples never enter the matrix.

Coordinator prerequisite (this worker must not push or open a PR):

1. Commit the reviewed changes from this worktree as the repository owner, then
   push this corrected branch and record its full commit. The worker's commit
   attempt could not create `index.lock`: the worktree's Git metadata resides in
   the shared clone outside its writable sandbox. No commit or push was made.
   Preserve the failed
   artifact from run 50647226660; do not rerun its old source as validation of the
   fix. Preserve issue #728's claim protocol and current v0.40.0 milestone.
2. Dispatch `release-benchmark.yml` with `application_only=true` on that branch.
   First verify the native startup/query preflight succeeds, then review all
   156 matrix cells and retained request/lifecycle failures. Any new failure
   remains blocking and requires investigation on its exact source.
3. Match the run head, `source-sha.txt` and report `source` to the pushed commit.
   Record the new artifact URL, ID and digest. Require separate warm-up, five
   measured repeats, complete response validation, all latency percentiles,
   Linux RSS/CPU, timer drift and variability. Do not weaken validation or use
   tail latency as a correctness threshold.
4. Publish the complete measured comparison in PERFORMANCE.md only after the
   corrected run passes; include JSON and slice/RegExp pairs, machine, versions,
   protocol and telemetry limitations. Keep #728 acceptance incomplete until
   this evidence is reviewed and published. Do not merge or prepare a release.
