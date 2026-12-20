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

## Review follow-up: hosted evidence remains blocked (2026-12-20)

The blocking review finding is still unresolved. The checked implementation is
commit `72d1059346464d8fc10ad0e82c215fd2f436ce29`. Read-only checks against
`nona-friends/nona` found no remote `refs/heads/nona/issue-728` and no
`release-benchmark.yml` runs for that branch. Consequently there is no measured
four-runtime Linux/PostgreSQL report or artifact to publish. The owner explicitly
prohibits this worker from pushing or opening a PR; dispatching another source
revision would not validate this implementation.

The coordinator must push the implementation before the following handoff can
complete (this worker has not performed these steps):

1. Dispatch `release-benchmark.yml` on the pushed implementation branch with
   `application_only=true`; verify the run's head SHA matches the pushed source.
2. Inspect the application tests, benchmark and evidence-validation outcomes.
   Investigate every failed or unsupported cell; retain the original failures
   and rerun corrected source where needed. A dispatch alone is not acceptance.
3. Retain the uploaded artifact and record its URL, ID and digest. Publish the
   generated application table in `PERFORMANCE.md`, with the exact measured
   source, machine, runtime versions, protocol and remaining limitations.
4. Keep #728 unresolved until that evidence has been reviewed. Local Windows
   smoke and focused tests do not satisfy hosted performance acceptance.

Focused verification of this source: `node --test --test-concurrency=1
tests/http-application.test.mjs` passed 12 tests; the Linux process-metrics test
was skipped on Windows. The intentionally failed lifecycle fixture remained in
its report, and the suite completed successfully.

Rechecked after review at source `30285702de22a04650aecf403d176e489e11fa04`
(2026-12-20):
`git ls-remote origin refs/heads/nona/issue-728` returned no branch, and
`gh run list --repo nona-friends/nona --workflow release-benchmark.yml --branch
nona/issue-728` returned no runs. The recent successful
[run 50610378954](https://github.com/nona-friends/nona/actions/runs/50610378954)
measured `923fd489ccfe78db7bef4a39c63a67b2d086bef6`; its job steps contain
the existing HTTP protocol measurements, but no HTTP application workload step.
It cannot supply the missing 156-cell application evidence. The focused test
command above again passed 12 tests with one Windows skip. No hosted dispatch
was attempted against a substitute revision, and the blocking finding remains
open until the coordinator pushes this branch and obtains the required results.
