# CI runners: GitHub-hosted validation

Full suites and long validation run on GitHub-hosted runners. This applies to
pull requests, pushes to `main` and manual runs, even when hosted jobs queue
and the owner's self-hosted runner is idle. The owner's PC is reserved for at
most seven agents sharing Windows affinity mask 3 and BelowNormal priority,
running small targeted checks with concurrency 1
([#620](https://github.com/40oleg/nona/issues/620)).

Hosted jobs that restrict execution to the Nona repository verify
`nona-friends/nona` and repository ID `1386264067`. Actor checks still
identify the user who submitted or dispatched a run. Retained evidence
may record the repository name at the time of capture.

## Measuring hosted CI

The [CI timing report](../.github/workflows/ci-metrics.yml) reads Actions
metadata on the default branch after check and PR validation finish. It
reports elapsed time, runner time, longest wait, first failure, uneven
Windows shards, repeated failures and recent cancellations. Never sum job
waits to estimate elapsed time. See each Windows shard summary for slow
test files. Treat forecasts as estimates until several comparable runs
finish with the same stress profile.

The timing report retries Actions API HTTP 429, 500, 502, 503 and 504,
request timeouts and temporary transport errors. Each page gets up to four
attempts within 20 seconds, with a 10-second limit per request and 120 seconds
for all metadata requests. Retries use exponential backoff with jitter and
honor `Retry-After` when another request fits within the remaining budget.
The workflow logs each retry's reason, attempt and delay. Authentication
and configuration failures surface immediately.

If collection stops, the step fails with a partial or unavailable summary.
The summary keeps complete timing rows and records the failed request, last
successful job page, collected job count, attempts, elapsed time and a safe
reason. Timing calculations use only complete job lists.
See [#727](https://github.com/40oleg/nona/issues/727).

Keep each successful run's four Windows timing artifacts under a separate
numeric directory. For example, run `gh run download RUN_ID -p 'windows-test-timings-*' -D work/timing-inputs/RUN_ID`
for each run, then `node scripts/ci-weights.mjs work/timing-inputs`.
Use several complete successful runs per profile. The refresh separates
marked stress reports from full stress, applies per-file medians and records
the contributing run IDs. Review changes to `tests/timings.json` in a PR.
The isolated HTTP Agent tail occupies the entire VM while ordinary files
share three execution slots.

## Test262 and native distribution

Test262 filters run before partitioning. Three Windows VMs interleave the
sorted TypedArray inventory. Reassembly checks identical settings, a digest
of the complete selection, per-shard counts, unique paths and original order
before writing the canonical group report. A failing case stays a failure.
Reflect, ArrayBuffer, SharedArrayBuffer and JSON share setup, run in separate
processes even after an earlier failure, and retain individual reports.

The Linux, macOS and Windows ARM64 loaders retain platform probes and the
isolated Windows oracle. Each platform runs its portable builtins inventory
in two independent jobs, weighted by the full-stress profile. Linux and macOS
x64 each run builtins in a separate job on the same runner type as the loader.
The Linux x64 HTTP Agent tests have a dedicated hosted
job and still run serially within it.

The Promise, call, array pipeline and own-read workflows can run their Linux
and Windows rows concurrently. Each comparison still measures both versions
on one machine in its original order. The Promise correctness workflow uses
four Test262 workers per VM and a four-hour timeout per correctness job.
Each OS runs serial focused checks, behavior comparison and Promise.any in one
job and the other filtered Promise cases in three parallel jobs.
A final job per OS checks the shard metadata, ordered path digest and counts,
then writes the combined report even when a focused check fails. It verifies
both Promise reports against the pinned Test262 Git tree and the required
platform and GC-stress settings. A new PR revision supersedes older runs of
these workflows for the same PR. Manual measurements use separate concurrency
groups.

The Linux and Windows x64 self-hosting bootstrap jobs have a 90-minute hosted
job budget for the sequential compiler generations, native regressions, full
CLI cache and output checks, and packaging. Individual verification limits
and acceptance checks remain in force.

## Pull request admission

[PR validation](../.github/workflows/pr.yml) cancels superseded pushes to
the same PR, builds and runs focused checks before requesting a heavy slot.
The quick job also runs a real X11 input and clipboard smoke with GC stress
for desktop changes. Pointer and scene fixture changes also exercise real
Wayland input and remapping at 1×. Keep the original X11 and Wayland matrix
for acceptance.
The quick job doubles as a debounce interval. Edits to the base and additions
of full-ci or gc-stress re-evaluate admission. Other label and description
changes cannot cancel active validation.

A stacked child gets early feedback but fails admission explicitly until
its base is main. Retarget the child before the parent branch is deleted,
then refresh its head on the merged base. The final Integrated check
identifies the base SHA. A new base, head or stress selection invalidates
old results. Never treat the quick job alone as merge evidence.

[Admitted PR suites](../.github/workflows/pr-suites.yml) queues heavy suites separately for each PR using GitHub's
multi-entry concurrency queue. Different PRs can run heavy suites concurrently,
subject to hosted runner limits. Independent jobs
within a PR still run in parallel. Main, release, manual diagnostics and
the separate Pages deployment workflow stay outside this queue.

## Pull request validation filters

The entry workflow and [domain filters](../scripts/ci-pr-paths.json) establish the Markdown-only PR policy from
[#368](https://github.com/40oleg/nona/issues/368). Contributors and the PR
coordinator should expect no automatic validation when every changed path ends
in `.md`, subject to GitHub's path-filter limits below. A non-Markdown change
keeps the following selection:

| Workflows                                                                                                                                                                 | PR path selection                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`, `program-corpus`, `formal-verification`, `native-platforms`, `semantic-replay`, `http-keepalive`, `release-benchmark`, `issue646-profile`, `issue646-gc-witness` | `paths-ignore: ["**/*.md"]`; any non-Markdown change passes this filter.                                                                                                                         |
| `pages`, `gui-bridge`, `gui-desktop`, `self-hosting`, `abort-timeout-investigation`, `http-agent-retained-control`                                                        | Existing domain paths followed by `!**/*.md`; a non-Markdown file must match a positive domain pattern. Keep the exclusion last.                                                                 |
| `http-soak-control`, `process-environment-startup`, `native-gc-diagnosis`                                                                                                 | Only non-Markdown domain paths are included.                                                                                                                                                     |
| `performance-regression`                                                                                                                                                  | Compiler/runtime sources, regression/compiler/common benchmark code and inputs, build/bootstrap/HTTP scripts, focused tests, package/lock/TypeScript settings and its workflow; `!**/*.md` last. |

For example, `README.md` plus `docs/network.md` starts no validation workflow.
Adding `src/runtime/gc.ts` passes broad PR filters and the existing `src/**`
domain filters. Adding only `tests/array-builtins.test.ts` passes broad filters,
but does not start `pages` or `self-hosting`. Event types, job conditions,
`full-ci`/`gc-stress` labels, runner selection and investigation admission rules
still apply; passing a path filter does not authorize every job.

These exclusions apply only to PR validation. Existing `push` triggers and
their path filters on `main`, manual dispatch, reusable workflow calls and tag
publication are unchanged. `cancel-closed` remains subscribed to PR closure
without a path filter so cleanup can cancel obsolete runs, including those
started before a PR became Markdown-only.

[GitHub's path-filter rules](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore)
use an ordered changed-file comparison with platform limits: large or unavailable
diffs can run workflows or omit matching paths. These filters are an optimization,
not a guarantee for oversized diffs. A filtered required check can remain pending;
the coordinator must inspect the repository's current check requirements before
treating absent runs as expected. These YAML filters do not change protection
settings or the existing fail-open Test262 selector.

## Performance regression reporting

The [dedicated workflow](../.github/workflows/performance-regression.yml) runs a
bounded path-filtered non-draft PR profile and full weekly/manual comparisons
sequentially on one hosted Linux x64 runner with read-only contents permissions,
no persisted checkout credentials, privileged event, sudo or secrets. It builds
both immutable revisions from their own lockfiles, records the driver separately
and prepares the same pinned inputs before measurement. A global concurrency
group keeps one active run and at most one pending run; active measurements
are preserved. PR jobs are capped at 55 minutes with a 15-minute measurement
budget. Full jobs are capped at 240 minutes with separate 90-minute comparison
and identical-revision calibration budgets. Long validation never runs locally.

Always-run publication/upload steps retain complete or partial evidence and
readable summaries for 90 days, including source links, confidence, controls,
unavailable telemetry, improvements and original failures. Hosted unchanged and
intentionally slowed child-process fixtures validate the detector separately.
Performance findings remain reporting-only; correctness, health, coverage and
cleanup failures still fail. Do not require this workflow for merging during
calibration, or interpret a filtered/pending/missing run as acceptance. See the
[protocol, evidence status and reproduction commands](performance-regression.md).

## Pages external-link recovery

The [Pages workflow](../.github/workflows/pages.yml) checks the actual built
`site/.vitepress/dist/**/*.html` with `lycheeverse/lychee-action@v2`, pinned to
Lychee **v0.24.2**. The initial action installs the binary; the helper uses that
same binary for recovery. One production argument vector supplies every pass:
the complete HTML glob, existing six exclusions, base URL, accepted
`200..=299,429` statuses, five internal retries, ten-second retry wait and two
requests per host. Every invocation receives the same GitHub token; checkout
and token permissions stay unchanged.

The [helper](../scripts/pages-link-check.mjs) rejects a pre-existing
`.lycheecache` and creates a job-private report directory under `RUNNER_TEMP`.
Never restore or share the cache, including between rerun attempts. The pinned
[Lychee cache](https://github.com/lycheeverse/lychee/blob/lychee-v0.24.2/lychee-bin/src/cache.rs)
discards failures, so each replay makes real HTTP requests for unresolved URLs
and reuses successes verified earlier in this job, including earlier replays.
Accepted 429 responses do not reload as cached successes and are checked again.
The helper never edits, clears or restores the cache. The workflow does not
rebuild or change the site between passes; subprocesses receive argument arrays,
never shell commands or inputs constructed from reported URLs.

The helper validates the first report and every subsequent report: exit code,
nonempty occurrence total, outcome counters and per-source failure maps. Map
entries are sets and can represent multiple failed occurrences; they need not
equal the failure counters. Every replay must report the same full-site
occurrence total as the initial pass.
The pinned outcome counters must account for every occurrence; cached results
are already included in those outcomes, while redirect and remap counts overlap
them ([Lychee's counter implementation](https://github.com/lycheeverse/lychee/blob/lychee-v0.24.2/lychee-bin/src/formatters/stats/response.rs)).

Only valid HTTP **502/503/504** failures without hard failures permit another
full-site pass. There are at most **five recovery passes** after the initial
check (six checks in total), preceded by waits of **30, 60, 120, 120 and 120
seconds**. One **ten-minute monotonic recovery deadline**, starting when the
helper begins validating the initial report, covers all waits and subprocess
execution. Each wait and active checker is bounded by the remaining budget;
the checker is terminated and reaped when that budget expires. The initial
action's check is outside this recovery budget.

Success requires a real Lychee exit 0 and a valid nonempty full-site report in
this same job. Success, permanent/mixed failures, malformed, missing or
contradictory reports, changed occurrence totals, unexpected exits and spawn
errors stop recovery immediately. Exhausting either limit fails validation.
Cancellation interrupts waits and terminates/reaps the active checker before
exiting, with no subsequent pass. Publication stays downstream of successful
validation through normal workflow step failure propagation.

The always-run `pages-link-check-<run>-<attempt>` artifact keeps `first.json` and
uniquely numbered `retry-1.json` through `retry-5.json` for passes performed,
including failed or partial reports when produced. Earlier reports are never
overwritten. Logs and the helper's job summary record attempts (including the
initial check), elapsed recovery time and the final reason.
The [focused tests](../tests/pages-link-check.test.ts) include a real pinned-binary
loopback checks with production flags, more than one transient pass, staggered
recovery retaining earlier successes, persistent 5xx exhausting all five passes,
and hard/mixed 404s. Subprocess fixtures cover later failures, invalid reports,
deadline exhaustion, cancellation and checker errors. Pages enables the real
checks with `PAGES_LINK_CHECK_LYCHEE=lychee`.
Local checks use concurrency 1; full Pages/CI and independent review of the exact
current head remain mandatory before merge (`full-ci` must precede the push).
Verify the retained hosted reports have unchanged full-site occurrence totals
and the final report accompanies an actual successful Lychee verdict. Local
fixtures alone do not establish successful hosted Pages validation.

## Release PR heads and integration

The [release rules](../AGENTS.md#releases) prescribe `[skip ci]` at the end of
the final metadata/documentation release commit's subject. This is a commit
convention, not a release-content detector: a release title or version bump alone
does not skip CI. Functional code, test or workflow changes require their normal
validation before release preparation.

[GitHub's skip instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs)
apply to automatic `push` and `pull_request` runs for the relevant commit/head.
They do not disable manual dispatch or reusable workflows. Obtain required
release measurements through the existing
[`release-benchmark` manual dispatch](../.github/workflows/release-benchmark.yml)
on the intended source revision; retain the measured commit and raw artifacts
under the [benchmark protocol](../bench/README.md#protocol-for-a-release-update).
In the public performance report, link to the workflow run and identify the raw
archive by name, ID and SHA-256. GitHub requires sign-in to download the archive.

Keep all skip directives out of the release PR title and the entire merge commit
message, including copied head-commit text. Use a merge commit rather than
squashing or rebasing the skipped head onto `main`. The existing `main` workflows
then validate the merge commit; tag that exact commit only after required CI
succeeds. The serial-release gate still requires exact-tag workflow success,
published non-draft release assets and completed milestone state.

This checkout contains no external release/PR harness implementation. Its
coordinator must arrange the skipped final head, intentional-absence handling,
hosted benchmark dispatch and merge-message policy before claiming automated
release-PR skipping works. A later head without the directive can start CI again;
manual runs and already-running workflows are not cancelled by adding it.

## Pre-merge RegExp capture profiling

The [capture-profile workflow](../.github/workflows/regexp-capture-profile.yml)
allows the same-repository `nona/issue-713` PR to `main` to establish evidence
before merging the new workflow. Its path filters and revision-selection job
exclude unrelated PRs and forks. Manual dispatch still requires the workflow on
the default branch, even when selecting another ref. All checkouts disable
persisted credentials; workflow permissions remain `contents: read`.

One job validates the baseline, candidate and driver as full commit SHAs. PR
candidate and driver pins use `pull_request.head.sha`, never the synthetic merge
commit; the baseline defaults to preserved diagnostic commit `97c7af75`. The
profile and regression jobs consume those same pins and verify their checkouts.
The current driver's probes run against the pinned compilers, including a manually
selected older candidate. The harness and step 2 rely on these receipts to associate
measurements with the code tested. These rules apply to this diagnostic experiment,
not to other workflows' checkout conventions.

Timing, allocation and diagnostic images remain separate. Ten or more SCALE=1
samples run serially on one hosted Linux x64 runner; native GC-stress probes also
run on Linux and Windows. Raw evidence is uploaded for 90 days, including partial
results on failure. The [protocol and baseline status](../bench/regexp-capture/README.md)
describe invocation and required evidence; the
[revision-selection tests](../bench/regexp-capture/revisions.test.mjs) check head
pinning and input rejection. Local smoke success alone does not establish a
measured bottleneck or authorize step 2's optimization.

The regression job selects all `dist/tests/regexp*.test.js` files serially on
Linux and Windows and retains the TAP transcript as `suite.log` in its regression
artifact. The [public capture cases](../tests/regexp-exec-captures.test.ts) use
`runOnHost(source, { gcStress: true })`, including retained results, coercion,
reentrancy and prototype hooks; this tests the native dispatcher as well as the
VM. Private `execute` results retain independently owned capture bounds across
later success and failure, which callers of that internal API rely on.

The dedicated job sets `NONA_GC_STRESS=on` so the code generator does not suppress
requested stress. This value does not override explicit non-stress builds.
Legacy Unicode/property and timing controls keep their documented modes; running
the full file inventory does not establish forced GC for every legacy case.
The harness must retain the actual hosted transcript and acceptance report before
claiming successful validation or a measured optimization. Adding the pre-merge
trigger to a local branch without publishing its PR creates no run.

## How a Windows job picks its runner

`check.yml` (the `windows` shards and `windows-compare`) and `program-corpus.yml` (the Windows half of
`programs`) first run a small `route` job on `ubuntu-latest`. It runs
[`scripts/pick-runner.mjs`](../scripts/pick-runner.mjs). Both workflows set
`TRUSTED: "false"`, so it returns `windows-latest` without enabling local
overflow. Fork code also remains hosted. The `route` job summary records the
selected runner and reason.

The Test262 matrix jobs (eight short jobs) stay on GitHub-hosted runners: one
self-hosted runner would run them one after another.

## Optional overflow support (disabled)

The decision helper retains its overflow capability for a future owner-approved
policy change. Runner registration and secrets are preserved; neither enables
overflow while the workflows explicitly set `TRUSTED: "false"`.

1. Register the runner for this repository (Settings → Actions → Runners → New
   self-hosted runner, Windows x64) with the default labels `self-hosted`,
   `Windows`, `X64`.
2. Create a fine-grained personal access token for `40oleg/nona` with the
   repository permission **Administration: Read-only** (listing runners needs
   it; the run's own `GITHUB_TOKEN` cannot) and store it as the repository
   secret `RUNNER_STATUS_TOKEN` (Settings → Secrets and variables → Actions).
   Without the secret every job stays on GitHub-hosted runners.
3. Keep "Require approval for all external contributors" (Settings → Actions →
   General) enabled.

## What the machine needs

- Git. Node.js is installed per job by `actions/setup-node` (the version in
  the workflow's `NODE_VERSION`).
- Several gigabytes of free disk in the runner's `_work` directory.
- Enough memory for the tests it runs at once. `node --test` would run one
  test file per hardware thread, and every file compiles and runs native
  programs, so on a machine with many threads it runs out of memory.
  `scripts/run-shard.mjs` and `scripts/run-suite.mjs` therefore run 3 files at
  once on a self-hosted runner, as many as on a GitHub-hosted Windows runner
  ([#380](https://github.com/40oleg/nona/issues/380)). Set
  `NONA_TEST_CONCURRENCY` in the runner's environment (its `.env` file) to
  change it; with several runners on one machine, divide what the machine can
  take between them.
- No interactive crash dialogs: the tests deliberately crash child processes.
  Run the runner as a Windows service (`config.cmd --runasservice`), whose
  session shows no Windows Error Reporting dialogs, or set
  `HKCU\Software\Microsoft\Windows\Windows Error Reporting\DontShowUI` to 1
  for the runner's account. The `Record isolated Windows Node abort behavior`
  step, which changes these settings itself, runs only on GitHub-hosted
  runners.

## Closed pull requests

When a pull request is merged or closed, `cancel-closed.yml` cancels its
unfinished workflow runs (queued, waiting or running) so they stop holding
runners ([#373](https://github.com/40oleg/nona/issues/373)). It cancels only
runs started by `pull_request` events of that pull request's branch, never
runs of `main` (which check the merge commit) or of other branches. Pull
requests from forks are skipped: their token cannot cancel runs.

## Windows test shards

`check` runs the Windows test files in four parallel jobs, `windows (1/4)` …
`windows (4/4)` ([#370](https://github.com/40oleg/nona/issues/370)).
[`scripts/run-shard.mjs`](../scripts/run-shard.mjs) splits
`dist/tests/*.test.js` by the seconds per file in `tests/timings.json`, the
longest file first onto the least loaded shard, so every shard computes the
same split and each file runs once. `program-corpus*` is left out: the
`program corpus` workflow runs it on Windows. `windows-compare` runs the
Node.js comparison (`scripts/compare.mjs`) and the Test262 smoke manifest.

Locally, `node scripts/run-shard.mjs --shard 2/4 --list` prints a shard's
files. Each CI shard uploads `windows-test-timings-<n>` with the duration of
its files and prints its slowest ones. When the shards drift apart, download
the four artifacts and run
`node scripts/test-timings.mjs --write test-timings-*.json` to refresh
`tests/timings.json`. A new test file without an entry counts as the mean.

Within its assigned shard, the literal `http-agent` file runs alone after the
other files in its GC cohort ([#616](https://github.com/40oleg/nona/issues/616)).
Its child receives `NONA_TEST_CONCURRENCY=1` and `--test-concurrency=1`; peers
keep Node's default concurrency or the explicit runner override. Shard
assignment, exclusions, `--list` membership and GC selection stay unchanged.
Agent source checks and retained-context controls remain ordinary peers.
Every phase runs even if an earlier phase fails; the shard returns the first
nonzero exit status.

Ordinary phases retain `test-timings-<n>.json` and, in marked mode,
`test-timings-<n>-stress.json`. The isolated phase adds `-http-agent` before
`.json` to its cohort's report name. The existing upload and merge glob
`work/test-timings-<n>*.json` collects them all without overwriting a phase.
This resource policy preserves native fixtures, Node oracles, exact expected
output and the 180000ms execution bound. The historical Windows timeout cause
remains unknown; full hosted native validation is still required.

## Test262 directory jobs on pull requests

The eight `windows-<group>-test262` jobs of `check` run on every push to
`main`. On a pull request the `changes` job
([`scripts/ci-changes.mjs`](../scripts/ci-changes.mjs),
[#371](https://github.com/40oleg/nona/issues/371)) runs them only when the
pull request changes `src/`, the Test262 runner or the build scripts it uses,
`tests/test262*`, `package.json`, `package-lock.json`, `tsconfig.json` or
`check.yml`, or has the `full-ci` label; otherwise they show as skipped. When
the list of changed files cannot be read, they run.

## GC stress on pull requests

Oracle tests build their programs with `gcStress` (a collection on every
allocation), which makes them several times slower: six of the heaviest files
took 818 s under GC stress and 150 s without it on Linux. On a pull request
without the `gc-stress` label ([#372](https://github.com/40oleg/nona/issues/372)):

- the Windows shards run with `NONA_GC_STRESS_SCOPE=marked`: the files of
  `tests/gc-stress.json` (collector, roots, weak references, ropes) run as
  usual, every other file with `NONA_GC_STRESS=off`, which makes the code
  generator ignore `gcStress` (`src/backend/x64/codegen.ts`);
- the program corpus runs each program once, without GC stress.

`main` runs everything under GC stress, so a missing root still fails there
right after the merge. Local `npm run check` is unchanged.

### HTTP Agent lifetime witnesses

The real loopback programs in [http-agent.test.ts](../tests/http-agent.test.ts)
request GC stress. The [fixture policy](../tests/helpers/http-agent-policy.ts)
uses the same effective selection as `generate()`: only the exact environment
value `NONA_GC_STRESS=off` suppresses requested stress. Explicit non-stress
controls remain normal builds. The request passed to the compiler is never
changed to make a stress-labelled witness run normally.

Cleanup watchdogs are distinct from API timing assertions. The original 6000ms
cleanup guard remains in normal native builds and Node 26 oracles. Effective
forced-GC witnesses use the existing **180000ms per-program execution bound**
in [host.ts](../tests/helpers/host.ts), without an earlier cleanup timer. Neither
the host bound nor the dedicated control workflow's wrapper budget is increased.

This follows matched hosted Windows evidence supplied for
[run 41312762448, job 124866420275](https://github.com/40oleg/nona/actions/runs/41312762448/job/124866420275):
GC off passed; GC on reached the 6000ms watchdog in phase `hold`, at elapsed
42250ms, with phase starts `listen1:84,listen2:15858,hold:28606`. No queued
request had been created and no `/hold` request had been observed. Head `51e8`
retained the same fixture as source `fc024e026f6ce2e66f624d37bf6d9d9979886957`.
Exit 13 / unsettled await followed watchdog cleanup. This establishes a
startup/watchdog false positive, not a production GC-root defect; the host helper
already documents very slow initialization when collecting on every allocation.

Each original parameter tuple now runs in its own program: both global limits,
every assigned-write phase/action, every queued/deferred/socket cancellation,
peer close/refusal/Agent destruction, CONNECT and upgrade, retained contexts,
creation failure and idle timeout/unref. This avoids charging multiple real-I/O
scenarios to one forced-GC program bound. All original exact event, value,
status, stdout and stderr comparisons remain. Cross-origin non-stress controls
are retained; idle probes also have explicit non-stress native controls.

The forced-GC idle probes use public request/socket APIs and the Agent's public
`keepSocketAlive` hook, calling the original hook to preserve its pooling and
unref decision. Active requests use `timeout: 0`; the hook pauses the idle timer
until response/close, `setImmediate` and readiness logging finish. They then arm
the original **200ms idle eviction** or **2000ms unref exit** deadline. The fixture
never unreferences the client itself. Normal native controls and the Node oracle
keep the original unstaged fixture. The unref probe's socket timeout follows the
socket's reference state, so a missing Agent unref still fails the exit probe.

[Small Node/source regressions](../tests/http-agent-fixtures.test.ts) check the
actual code-generator selection prefix without native compilation, replay the
measured startup clock, cover each parameter tuple with exact Node transcripts,
run both idle variants, and show that a deliberately referenced real client
socket still reaches the unref watchdog. They supplement native coverage.

The dedicated retained-context controls keep their exact test name, source-head
recording, separate GC-off/on runs on hosted Windows/Linux, retained artifacts
and positive TAP guard (one actual passing witness; no skips/TODO/cancellation).
Fresh native proof for these edits remains pending: run those controls and the
complete Agent witnesses with requested stress on hosted Windows/Linux, followed
by required full CI. Keep PR #631 draft until that actual evidence is reviewed.
On the owner's PC, run only small Node/source/doc checks with concurrency 1;
never run native compilation/execution or a GC campaign for this repair.
