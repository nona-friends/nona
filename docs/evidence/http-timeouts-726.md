# HTTP receive deadline validation (#726)

The compatibility reference is Node **v26.9.0**, including its
[HTTP server](https://github.com/nodejs/node/blob/v26.9.0/lib/_http_server.js)
and [parser](https://github.com/nodejs/node/blob/v26.9.0/src/node_http_parser.cc).
The raw loopback conversations in
[`tests/http-timeouts.test.ts`](../../tests/http-timeouts.test.ts) run unchanged
through the Node oracle and the native host helper. Deadline checks use broad
timing phases; terminal counts, completion flags and bookkeeping are asserted
independently of elapsed time. A separate synchronized GC-stress witness enables
expiration after observing a partial body on a reused connection. Source-level
checks execute the production checker with a manual clock and scheduler to
exercise stale callbacks and reentrant listeners deterministically.

## Performance protocol

[`scripts/http-timeouts-benchmark.mjs`](../../scripts/http-timeouts-benchmark.mjs)
uses identical server/client fixtures for baseline and candidate. Each phase
warms one keep-alive connection with 100 requests, then measures serial successful
requests, retaining every latency sample plus p50/p95/p99, throughput and process
memory before/after. After measurement, fixed-length and incomplete chunked
trailer probes report deadline correctness separately. Error/partial-body
observations never enter successful-request latency percentiles. The script
records process exit, cleanup duration, fixture/source hashes and runner identity,
writes partial evidence on failure, and bounds the entire phase to 90 seconds.

The hosted
[comparison workflow](../../.github/workflows/http-timeouts-benchmark.yml)
builds baseline `9446dc5ebfe888dfe67a9a26fe319f6454679c32` and the exact PR head,
then runs 5000 measured requests per phase sequentially on the **same** runner.
Linux and Windows use Node 26.9.0. Artifacts retain raw reports and fixture source
for 30 days. This is a bounded observation, not a latency threshold or a release
benchmark. Hosted results remain required before review completion.

## Local observations (2026-12-20)

Windows x64, Node 26.9.0, DESKTOP-BPQOR38. These short, serial observations ran
on the shared owner's PC; they are not release measurements. The baseline was
built from a `git archive` of the pinned baseline above, inside this checkout.
The candidate was the implementation working tree on that same base commit.
Reports include separate implementation hashes; their `dirty` field describes
the enclosing checkout, which also contains the archived baseline directory.
The [server fixture](http-timeouts-726/server.mjs) is identical in both phases.

| Measured requests | Baseline requests/s | Candidate requests/s | Baseline p50/p95/p99 (ms) | Candidate p50/p95/p99 (ms) |
| ----------------- | ------------------: | -------------------: | ------------------------- | -------------------------- |
| 1000              |              8929.7 |               4585.5 | 0.110 / 0.195 / 0.314     | 0.203 / 0.321 / 0.425      |
| 5000              |             10608.8 |               4223.5 | 0.062 / 0.213 / 0.325     | 0.177 / 0.419 / 0.759      |

**Superseded partial-implementation observations:** candidate throughput
was about 60% lower in the 5000-request observation, with higher latency tails.
Both local probes show a slowdown. The hosted comparison must establish its
magnitude on an isolated runner before performance approval; correctness pass
flags in the reports do not assert performance acceptance.

After the 5000 requests, RSS was 20434944 bytes baseline and 20672512 bytes
candidate; heap used was 7804688 and 7797328 bytes. Cleanup/exit took 8.43 and
5.10 ms respectively. Candidate bookkeeping was empty and its checker cancelled
at exit. Both partial-body probes produced 408 on the candidate; both needed
the 1200 ms client bound on the baseline. These errors are excluded from the
latency table.

Raw samples and memory/error/cleanup observations:
[baseline 1000](http-timeouts-726/baseline-1000.json),
[candidate 1000](http-timeouts-726/candidate-1000.json),
[baseline 5000](http-timeouts-726/baseline-5000.json),
[candidate 5000](http-timeouts-726/candidate-5000.json).

## Continuation validation (2026-12-20)

The continuation fixes a clock ownership bug: HTTP now imports the scheduler's
private monotonic host clock rather than calling the writable public
`performance.now`. The raw TCP oracle fixture replaces `performance.now` with a
constant and still checks every receive lifecycle. This also removes public
property dispatch and the performance wrapper from the request path.

A fresh 1000-request observation on the committed partial implementation
`82985973e72f0d07e8ffb7adfc284fbbb8962ae2` measured 6619.4 requests/s, with
p50/p95/p99 0.117/0.305/0.609 ms. The private-clock working tree measured
8540.0 requests/s, with 0.112/0.217/0.315 ms. These are short observations,
not proof of the size of an optimization.

The final 5000-request pair used the same fixtures, archived baseline and
machine as above, sequentially, with no concurrent test command:

| Version                 | Requests/s | p50/p95/p99 (ms)      | RSS after (bytes) | Heap used after (bytes) | Cleanup/exit (ms) |
| ----------------------- | ---------: | --------------------- | ----------------: | ----------------------: | ----------------: |
| Baseline                |     8959.6 | 0.077 / 0.215 / 0.380 |          20426752 |                 7795616 |              4.86 |
| Private-clock candidate |     8841.3 | 0.076 / 0.251 / 0.468 |          20725760 |                 7820528 |              4.94 |

This pair measured 1.3% lower candidate throughput, with higher p95/p99 latency.
It did not reproduce the earlier 60% throughput drop. Shared-machine variation
and the remaining tail difference still require the hosted paired comparison;
performance acceptance remains pending. Both candidate partial-body probes
returned 408, outside the successful-request latency samples. Cleanup observed
zero active receive records and a cancelled checker, followed by process exit.

Retained raw reports: [partial implementation](http-timeouts-726/continuation-before-1000.json),
[baseline](http-timeouts-726/continuation-baseline-5000.json), and
[final candidate](http-timeouts-726/continuation-candidate-5000.json).
The continuation reports' commit field names the enclosing checkout at
`82985973`; the archived baseline still has implementation hash
`c1bc1c43746c7b1bb69784606ee15c6a7e496bac2f9093422b27cdd890786561`, matching the
original pinned baseline. The candidate's implementation hash identifies the
private-clock working tree. All fixture hashes match the original observations.

Continuation validation passed all five timeout tests (193.9 seconds total),
including constructor and lifecycle GC stress, and 124 Agent/backpressure
source and suite-registration checks, three native keep-alive/backpressure
regressions and four live Agent non-stress controls, plus build, changed-file formatting and
2423 documentation links. Hosted Linux execution, full check, behavioral
comparison and final performance approval remain required.

## Review handoff

Local validation passed: changed-file Prettier, documentation links, build,
all five timeout tests (including constructor/unreferenced exit and the GC
witness), a final rerun of the four lifecycle tests, and 127 selected checks in
HTTP keep-alive, backpressure, backpressure source, Agent source and suite
registration. Full suites and behavioral comparison remain hosted. Live Agent
pooling on both hosted platforms remains required in addition to the local
source-level pooling checks.

Closes #726

Keep the issue and PR at type `bug`, label `complex`, milestone
`v0.40.0` (consolidated from `v0.41.0`). Respect the harness claim protocol.
Before the CI-triggering push, the
harness must add and verify **both `full-ci` and `gc-stress`** on the PR.
Require the hosted full check and behavioral comparison, the Linux/Windows
HTTP timeout/keep-alive/backpressure/Agent selections, and the retained
before/after comparison artifacts. No push, PR creation, merge, release work
or dependent work is performed by this implementation step.

## Continuation commit blocker

Staging failed with `Permission denied` creating the shared worktree's
`index.lock`, which is outside the writable checkout. No continuation commit,
push or PR was created. The complete continuation patch is retained inside
this checkout at `work/issue-726-completion.patch`; tracked edits and raw
reports also remain in place. The harness must commit these changes before
its labeled CI-triggering push. All claim labels and the milestone are preserved.
