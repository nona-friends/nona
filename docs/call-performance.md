# Call cost investigation and guarded methods (#716)

This records the baseline, measurement tools and guarded method inlining for
[#716](https://github.com/40oleg/nona/issues/716).
`bench/14_calls.js` and `bench/15_classes.js` remain unchanged.

## Integrated calls and GC profiling — 2026-12-21

[Run 50814878357](https://github.com/nona-friends/nona/actions/runs/50814878357)
compared [117b3054](https://github.com/nona-friends/nona/commit/117b30542bb4bcd6f2bfc3ac83c4e981b92cf040)
with `05872ef80771172f4718b19b01c900ec89f21d6f` on both hosts.
Each revision retained 30 runs per workload and 12 builds per cache
condition. Both reports contain 350 comparisons and no regression flags.

| Median Nona elapsed time vs baseline              | [Linux x64](https://github.com/nona-friends/nona/actions/runs/50814878357/artifacts/17462310661) | [Windows x64](https://github.com/nona-friends/nona/actions/runs/50814878357/artifacts/17451042079) |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Five rotating prototypes                          | −35.48%                                                                                          | −34.26%                                                                                            |
| Indirect call, four arguments and four parameters | +2.19%                                                                                           | +1.99%                                                                                             |
| Direct call, eight arguments and seven parameters | −2.47%                                                                                           | +1.26%                                                                                             |
| Direct call, eight arguments and nine parameters  | −0.11%                                                                                           | +0.30%                                                                                             |

Negative values mean shorter execution. Small differences can reflect
host variation. The [first Linux run](https://github.com/nona-friends/nona/actions/runs/50814878357/artifacts/17449722421) flagged a regression of 11.39% on 14_calls/calls10M. Only Linux was repeated on the same revision. The table uses Linux attempt 2 and Windows attempt 1.

## Earlier paired hosted measurements — 2026-12-20

[Exact hosted run 50609080527](https://github.com/nona-friends/nona/actions/runs/50609080527)
completed both correctness and measurement jobs on Linux and Windows x64.
The measured candidate was
[`69fc85da`](https://github.com/nona-friends/nona/commit/69fc85da6ae4aa928fc7050091af7c0a33d78151);
the baseline was `05872ef80771172f4718b19b01c900ec89f21d6f`. Linux also
completed the paired, bounded source-site trace matrix and its completeness
check. Both comparison reports record complete data, ten statistically
separated inherited/polymorphic improvements, and zero flagged regressions.

| Unchanged workload and metric      | Linux paired change | Windows paired change |
| ---------------------------------- | ------------------- | --------------------- |
| 14_calls whole-process time        | +1.23%              | +0.45%                |
| 14_calls direct calls              | +9.86%              | −0.85%                |
| 15_classes whole-process time      | −14.16%             | −18.51%               |
| 15_classes inherited method loop   | −12.69%             | −22.80%               |
| 15_classes polymorphic method loop | −30.72%             | −23.72%               |

Positive time changes are slower. Across the reported cases, median warm
compile-time changes were +3.31% on Linux and +1.17% on Windows.
The uninstrumented executable sizes for the two original programs were:

| Host        | 14_calls before / after bytes | 15_classes before / after bytes |
| ----------- | ----------------------------- | ------------------------------- |
| Linux x64   | 4,820,992 / 4,890,624         | 4,833,280 / 4,911,104           |
| Windows x64 | 4,891,648 / 4,965,376         | 4,903,424 / 4,980,736           |

The [Linux raw artifact](https://github.com/nona-friends/nona/actions/runs/50609080527/artifacts/17361974914)
is 348,166,573 bytes, SHA-256
`7d140546855b150b57c94ea4caa09bba18e2f890403d4c380afaff6e634b6a78`.
The [Windows raw artifact](https://github.com/nona-friends/nona/actions/runs/50609080527/artifacts/17364181870)
is 303,489,891 bytes, SHA-256
`ba226078554dbefdfda273d918188ee27946a262d71edda4c3f0b883263b552c`.
Both retain the per-sample distributions, compiler sizes, checksums and
comparison reports. The Linux archive also retains the completed source-site
trace matrix. This resolves the older measurement gate; integration validation
is tracked in [PR #756](https://github.com/nona-friends/nona/pull/756).

## Earlier evidence and measurement gate — 2026-12-16

The paired hosted Linux measurements below demonstrate lower inherited and
polymorphic method overhead, including both unchanged acceptance programs. Hosted
correctness validation passed on both x64 hosts with and without GC stress.
At this earlier point, the blocking review finding was open: Windows measurement was running, and
the Linux trace pass stopped on its first baseline case because the reader
rejected QEMU's byte-only output. The repaired reader recovers that retained case,
but the other baseline cases and all candidate traces were never collected.
Resolution required the remaining receipts and investigation documented in the
latest measurement above. The harness published the reader/workflow repair at
`b2ee42b5a483ade0b71104b81424d0067f5b3c5b` and started
[run 49826919380](https://github.com/40oleg/nona/actions/runs/49826919380).
That run is pending behind the original run's Windows measurements; its synthetic
tests and the single real-trace replay do not replace a complete hosted per-site
matrix.

The release gate was checked on 2026-12-16 before implementation: v0.38.0 is a
published non-draft release, its eight native archives and `SHA256SUMS` are
nonempty, its milestone is closed with no open issues, and
[release run 49733587336](https://github.com/40oleg/nona/actions/runs/49733587336)
succeeded on its tag commit `f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c`.
#716 is claimed by the existing harness for v0.39.0; no state labels were reset.

## Hosted correctness validation

[Run 49813518706](https://github.com/40oleg/nona/actions/runs/49813518706)
validated candidate `6bece93ce03f29e4c0acca21fbd83111c78fd04a` on 2026-12-16
with Node v26.9.0. Both hosts passed all 56 tests in `inlining`, `method-calls`,
`direct-calls`, `call-overhead` and `prologue-stub`, serially, in each mode:

| Host / job                                                                              | GC stress enabled   | GC stress disabled  |
| --------------------------------------------------------------------------------------- | ------------------- | ------------------- |
| [Linux x64](https://github.com/40oleg/nona/actions/runs/49813518706/job/153476611217)   | 56 passed, 0 failed | 56 passed, 0 failed |
| [Windows x64](https://github.com/40oleg/nona/actions/runs/49813518706/job/153476610490) | 56 passed, 0 failed | 56 passed, 0 failed |

The native Node-oracle cases include allocation across inline hits and fallback
calls, saved callee/receiver/argument rooting, catch/finally unwinding, recursive
stack overflow and subsequent recovery, method mutation and getters, arities
0/1/2/4/8 and the 15/16/17-argument wrapper boundary. Both jobs also passed the
documentation link check. These successful correctness runs do not establish a
performance improvement; the separate measurement receipts below supply that
evidence when complete.

## Paired hosted Linux measurements (2026-12-16)

[Measurement job](https://github.com/40oleg/nona/actions/runs/49813518706/job/153487159055)
completed both uninstrumented timing passes. Both summaries say `complete: true`,
with all 57 workloads, identical input hashes/checksums and protocol, and one
shared hosted machine. Before: `05872ef80771172f4718b19b01c900ec89f21d6f`.
After: `6bece93ce03f29e4c0acca21fbd83111c78fd04a`. This follow-up changes measurement tools and
documentation; the candidate compiler sources remain identical to that measured
commit. Machine: Ubuntu 24.04, Linux 7.0.0-1018-aws x64, Intel Xeon 6975P-C,
4 vCPUs, 15.3 GiB RAM; Node v26.9.0. Frequency/governor and OS file caches are
uncontrolled.

Raw [artifact 17011652711](https://github.com/40oleg/nona/actions/runs/49813518706/artifacts/17011652711)
is 300,511,722 bytes, with verified ZIP SHA-256
`9004579568b0ea6b161a7def77f09e08a9a85e25f3137554bbee1839c0b4f22e`.
It contains every sample, environment, input/hash, command and executable.
The trace failure skipped the original comparison step; running the unchanged
`compare.mjs` on those retained receipts recovered the
[full paired report](../bench/calls/results/49813518706-linux-x64.md) without
rerunning benchmarks locally. That report retains all Node/Nona wall and loop
metrics, exact/missing/extra arities, compile costs, sizes and regression flags.

Values below are milliseconds, median (Q1–Q3), ten retained fresh-process
samples after one discarded pair. Focused loops use one million iterations;
the unchanged acceptance programs use `SCALE=0.1`. The Node and Nona rows use
the same inputs and agree on every checksum. Acceptance input SHA-256:

- `14_calls`: `375bbf3ef89af856392e5eefcfdcc71e1fc94909c9bee3b8399b154f247ec310`.
- `15_classes`: `41f81c260f76f20bec4e34ac59892e5a27b01a4004ded962bddb009dda91a5fb`.

| Acceptance phase       | Nona before            | Nona after             | Change | Node before            | Node after             |
| ---------------------- | ---------------------- | ---------------------- | ------ | ---------------------- | ---------------------- |
| `14_calls/calls10M`    | 19.260 (19.121–19.361) | 19.250 (18.985–19.325) | -0.1%  | 5.570 (5.404–5.673)    | 5.411 (5.386–5.455)    |
| `14_calls/closures1M`  | 37.880 (37.355–38.114) | 34.813 (32.326–35.576) | -8.1%  | 15.615 (15.359–15.961) | 14.618 (14.459–14.914) |
| `14_calls/callApply4M` | 32.018 (31.869–32.236) | 30.196 (29.668–30.956) | -5.7%  | 5.886 (5.787–6.850)    | 5.871 (5.423–6.451)    |
| `15_classes/mono5M`    | 19.057 (18.973–19.108) | 16.982 (16.890–17.065) | -10.9% | 1.473 (1.444–1.524)    | 1.442 (1.410–1.613)    |
| `15_classes/poly5M`    | 28.238 (28.105–28.481) | 27.766 (27.649–28.062) | -1.7%  | 2.939 (2.887–3.370)    | 2.917 (2.809–3.278)    |
| `15_classes/new1M`     | 21.900 (21.699–21.997) | 18.650 (18.316–19.741) | -14.8% | 10.629 (10.482–10.808) | 8.993 (8.893–9.295)    |

All eight isolated shared/nested cases also improve with separated IQRs:

| Focused case | Nona before            | Nona after             | Change |
| ------------ | ---------------------- | ---------------------- | ------ |
| `shared-1`   | 18.473 (18.377–18.565) | 15.220 (15.116–15.268) | -17.6% |
| `nested-1`   | 27.683 (27.641–27.898) | 23.363 (23.258–23.590) | -15.6% |
| `shared-2`   | 19.500 (19.461–19.538) | 16.554 (16.505–16.622) | -15.1% |
| `nested-2`   | 30.078 (30.009–30.185) | 26.369 (26.303–26.456) | -12.3% |
| `shared-3`   | 28.007 (27.717–28.138) | 25.977 (25.871–26.019) | -7.2%  |
| `nested-3`   | 39.405 (39.348–39.517) | 35.043 (34.969–35.206) | -11.1% |
| `shared-5`   | 55.435 (55.242–55.992) | 53.283 (52.872–53.770) | -3.9%  |
| `nested-5`   | 77.336 (77.119–77.471) | 74.808 (74.477–74.924) | -3.3%  |

The shared cases have one body and no inner dispatch, with one/two/three/five
receiver classes. The nested cases have one outer body and that many inner
targets. Their joint lookup/guard/frame costs improve; these timings alone do
not attribute the improvement to individual instructions or supply miss counts.
The five-target cases retain the general fallback beyond three inline targets.

Direct calls with matching supplied/declared arity retain overlapping IQRs and
byte-identical executables at all five arities:

| Supplied/declared arguments | Nona before            | Nona after             | Change |
| --------------------------- | ---------------------- | ---------------------- | ------ |
| 0                           | 4.826 (4.808–4.871)    | 4.816 (4.801–4.846)    | -0.2%  |
| 1                           | 6.507 (6.455–6.547)    | 6.502 (6.464–6.537)    | -0.1%  |
| 2                           | 6.615 (6.607–6.618)    | 6.608 (6.602–6.627)    | -0.1%  |
| 4                           | 13.527 (13.471–13.565) | 13.565 (13.502–13.605) | 0.3%   |
| 8                           | 20.914 (20.882–20.941) | 20.934 (20.912–20.964) | 0.1%   |

`14_calls` is also byte-identical before/after (SHA-256
`54877e60cf9c0e559efb12c671b3650491ca2f9bc0163b5a7d7473e988eaf80b`).
Its closure and call/apply timing differences therefore cannot be credited to
this optimization. Compile measurements use five retained fresh-process builds
per cache condition after one discarded build: disabled Nona disk cache, or a
separately preseeded per-case cache. OS caches remain uncontrolled; these are
whole compiler-process medians, not isolated inliner times.

| Workload                 | Disk cache | Compile before, ms           | Compile after, ms            | Change |
| ------------------------ | ---------- | ---------------------------- | ---------------------------- | ------ |
| `14_calls`               | disabled   | 2854.200 (2848.600–2862.900) | 2689.000 (2688.700–2723.700) | -5.8%  |
| `14_calls`               | warm       | 576.600 (572.600–584.900)    | 548.200 (546.000–550.500)    | -4.9%  |
| `15_classes`             | disabled   | 2876.200 (2846.600–2877.200) | 2734.100 (2708.500–2748.900) | -4.9%  |
| `15_classes`             | warm       | 587.500 (586.600–604.400)    | 570.100 (562.700–576.900)    | -3.0%  |
| `shared-1`               | disabled   | 878.000 (874.100–886.600)    | 900.600 (900.500–906.700)    | 2.6%   |
| `shared-1`               | warm       | 322.100 (319.000–323.900)    | 342.600 (336.100–343.300)    | 6.4%   |
| `nested-3`               | disabled   | 928.800 (928.600–937.000)    | 883.400 (863.700–891.400)    | -4.9%  |
| `nested-3`               | warm       | 361.900 (361.100–365.300)    | 344.300 (343.800–345.200)    | -4.9%  |
| `direct-args-2-params-2` | disabled   | 2778.200 (2762.000–2788.200) | 2726.700 (2724.900–2752.800) | -1.9%  |
| `direct-args-2-params-2` | warm       | 546.100 (538.300–546.200)    | 537.500 (534.800–561.900)    | -1.6%  |

| Workload                 | Executable before/after, bytes | Executable PT_LOAD before/after, bytes |
| ------------------------ | ------------------------------ | -------------------------------------- |
| `shared-1`               | 1515520 / 1519616              | 908866 / 909762                        |
| `nested-3`               | 1523712 / 1523712              | 913730 / 915330                        |
| `direct-args-2-params-2` | 4804608 / 4804608              | 2924498 / 2924498                      |
| `14_calls`               | 4820992 / 4820992              | 2934050 / 2934050                      |
| `15_classes`             | 4833280 / 4837376              | 2941586 / 2943586                      |

`15_classes` adds 2,000 executable-segment bytes and 4,096 file bytes. The full
report lists the sizes and compile distributions for every workload. No Nona
runtime or compile metric exceeds the report's 10% regression threshold with
separated IQRs. The comparison still returns exit status 1 for two unchanged
Node controls: `shared-1/node/elapsedMs` (+11.6%, 2.036 to 2.273 ms), and
`shared-2/node/wallMs` (+12.5%, 23.550 to 26.500 ms). Both invoke identical
JavaScript directly under the same Node binary, independently of Nona. These
are control variation in the sequential pair, not generated-code regressions;
the flags remain visible. They limit attribution of small timing differences,
including the 1.7% acceptance polymorphic gain. Do not infer a universal speedup
or relax the comparison gate from this single runner allocation.

## Hosted trace failure and reader repair (2026-12-16)

Ubuntu's QEMU 8.2.2 emitted `0xADDRESS:` plus consecutive `OBJD-T` hex-byte
payloads rather than instruction disassembly. The old reader rejected the first
block of the first baseline case. This is QEMU's
[documented-in-source byte fallback](https://github.com/qemu/qemu/blob/v8.2.2/disas/disas.c),
also consumed by its
[objdump adapter](https://github.com/qemu/qemu/blob/v8.2.2/scripts/disas-objdump.pl).
The repaired reader maps zero-byte labels in each block's half-open address
range, in address order, without estimating instruction lengths. It still rejects
missing blocks and empty/malformed/mixed payloads. The two new regression tests
failed against the old reader and now pass alongside the seven existing tests.

Replaying the retained real `shared-1` log and map succeeds: 402,318 translation
block executions, program exit 0, checksum 258 for 30 iterations, no time/size
limit reached. The [recovered per-site receipt](../bench/calls/results/49813518706-shared-1-recovered.json)
records the input-build commit, log/map/reader digests and all user-program sites;
prelude sites are excluded from that view. The loop's method lookup
`js.main$14049$callbench.lookup.shared$14155` has 30 entries, 30 method-cache
entries, one cache-fill miss, 29 bypasses to `icGet`, and one slow lookup.
Its method eligibility site `js.main$14049$14158` has 30 fast dispatches and
zero fallbacks. The separate `w` data-property site
`js.fn.0$14199$callbench.lookup.w$14202` has 30 entries and one slow lookup.
Setup lookups, including `scaled`, remain separate rows. The unused inner
`area` site has zero entries. This baseline has no new code-identity guards.
Do not generalize these counts to other receiver/target populations or frames.

The workflow repair compares completed timings before tracing, runs both trace
passes independently of comparison/trace failures, and uses the repaired reader
and trace runner for both compilers. Compiler sources and emitted instructions
are unchanged; new trace summaries record the reader hash. It still fails on
regressions or diagnostic errors and retains the raw artifacts.

The rest of the baseline matrix and the entire candidate trace matrix do not
exist in this artifact. The harness has published the repair and queued
run 49826919380, while Windows measurement in the original run has no completed
receipt yet. Neither incomplete evidence nor this workflow repair resolves #716.

`bench/calls/report-traces.mjs` now checks the retained pair for complete coverage,
matching input hashes, iterations, machine, Node/QEMU versions and reader digest,
and valid eligibility/identity event totals. It emits Markdown and JSON with
each build's user sites, including setup and unexecuted sites, without joining
build-local IDs. Lookup cache-fill misses, bypasses and slow lookups remain
separate from method eligibility fallbacks and code-identity misses. The workflow
retains this report beside timing comparisons. Eleven serial benchmark-tool tests
pass locally, including rejection of partial/mismatched matrices. This report
tool does not create measurements that were absent from the original artifact.

## Published acceptance baseline

[Hosted run 49651390669](https://github.com/40oleg/nona/actions/runs/49651390669)
measured source `3e7e241763ff2467c4f87fc3302d918ff642fc21` on 2026-12-15:
GitHub-hosted Ubuntu, Linux `7.0.0-1018-aws`, Intel Xeon 6975P-C, four vCPUs,
15.3 GiB RAM, Node v26.9.0, Deno 2.9.9, Bun 1.4.5. The compiler's package version
was still 0.37.0 before the release bump. Between this source and the v0.38.0 tag,
the only `src/` change is the version literal; both acceptance inputs are identical.

These are internal loop times in milliseconds, median (Q1–Q3), ten fresh-process
samples after one discarded process, `SCALE=0.1`, ordinary optimized builds with
no call statistics or coverage. A discarded process does not warm Node's JIT in
the next process. Inputs are one million direct calls, 100,000 closure
allocations/calls, 400,000 call/apply calls, and 500,000 calls per method loop.

| Workload / metric          | Nona, ms               | Node, ms               |
| -------------------------- | ---------------------- | ---------------------- |
| `14_calls` / `calls10M`    | 19.144 (18.940–19.361) | 5.465 (5.381–5.529)    |
| `14_calls` / `closures1M`  | 34.985 (34.275–35.740) | 15.470 (15.278–15.639) |
| `14_calls` / `callApply4M` | 31.023 (30.750–31.579) | 6.169 (5.606–7.027)    |
| `15_classes` / `mono5M`    | 18.730 (18.601–18.811) | 1.433 (1.356–1.462)    |
| `15_classes` / `poly5M`    | 28.039 (27.941–28.203) | 3.031 (2.951–3.376)    |
| `15_classes` / `new1M`     | 20.029 (18.644–21.474) | 10.281 (9.907–10.732)  |

Every retained Node and Nona checksum agrees: `544999950000` for calls and
`14833341` for classes. Executable sizes were 4,820,992 and 4,833,280 bytes;
the report's single compile observations were 0.57 and 0.58 seconds. These are
**not repeated compile medians**; text size and precise disk-cache conditions are
unavailable in that historical micro report. The new runner supplies those fields.
The paired Linux results above supply the after-optimization comparison; this
historical run is context from a different runner allocation.

Raw records, including Deno and Bun, are retained in
[`release-v0.38.0.json`](../bench/calls/baselines/release-v0.38.0.json), selected
without changing records from the hosted `micro.json`. The original report artifact
is ID `16934833451`, SHA-256
`43d1316c305b80cb39c767c0cc26ae14fe6150fca69990f14aabb22bfe19a93b`.
The complete archive is ID `16936137731`, SHA-256
`c488a18c9271f48a89c12a21f6fc14627bde26cfeb063c9d6f27ff1b7341c2ea`.
Both are downloadable from that run's Artifacts list; see also
[`PERFORMANCE.md`](../PERFORMANCE.md).

## Focused comparisons

See the [execution protocol](../bench/README.md#focused-call-cost-matrix-716).
Each matrix entry is a separate generated program and timed loop. The method
families vary receiver prototypes independently of the shared outer body:

| Family                              | What is measured / control                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared-{1,2,3,5}`                  | One inherited strict body using `this.w`, no nested call, over the named number of receiver classes                                                                    |
| `nested-{1,2,3,5}`                  | One inherited `scaled` body; its `this.area(x)` site sees one, two, three or five distinct bodies                                                                      |
| `lookup-{1,2,3,5}`                  | Read `receiver.scaled` and consume its identity in the checksum; never invoke it                                                                                       |
| `preread-{1,2,3,5}`                 | Read `scaled` before timing, invoke the saved function using `.call(receiver, x)`; nested `area` dispatch remains                                                      |
| `getter-{lookup,call}`              | Observable getter returns one body and counts reads; exactly one read per iteration                                                                                    |
| `{direct,indirect}-args-N-params-P` | Supplied arity 0/1/2/4/8, exact, one missing and (where possible) one extra; all declared parameters are consumed                                                      |
| `receiver-*`                        | Unused versus used `this`, object `.call`, strict/sloppy primitive `.call`, bound functions, a bound method fallback, bare strict calls and an arithmetic loop control |

Indirect functions are selected from two bodies using `CALL_TARGET` before the
loop. Both selections have the same result and are checked under Node. Direct
calls retain ordinary optimization, including inlining. The eight-argument row
also crosses the descriptor stub's four-argument unrolling threshold. No
tail-call staging changes are made; 15/16/17-argument tail-boundary validation
belongs to step 2 if it changes that path.

## Attribution from the implementation

| Layer                                                                 | Establishes / consumes                                                                                                  | Cost and limit of inference                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lookup (`src/runtime/property-cache.ts`)                              | `rt.icMethod` consumes each property's method cache, filled through `rt.icGet`; four shape/prototype/node/epoch entries | Outer `scaled` has one body even with five receiver prototypes. Inner `area` has distinct bodies. A method-cache miss can still hit `rt.icGet`; only its slow path goes to `rt.getPropertyCached`. Epoch changes, accessors and receiver representation affect hits. Receiver count alone is not a miss measurement.                                                               |
| Method dispatch (`src/backend/x64/method-sites.ts`)                   | Consumes the already-read callee and evaluated argument slots                                                           | Checks object/function kind and bound/generator/arrow/class flags. Ordinary object receivers pass directly; primitive receivers require raw strict `this`. Calls the loaded code pointer; this is a plain-function eligibility guard, **not** a monomorphic code-identity cache. Varying `area` targets need not cause eligibility misses.                                         |
| Target identity (`src/backend/x64/operations.ts`, `src/ir/inline.ts`) | `isFunctionCode` compares an already-read callee's kind and code against an IR target                                   | Step 1 supports bare direct-call inlining. Step 2 adds strict method candidates with at most four code guards. Count their failed guards separately from method eligibility fallback; a baseline method site with no identity guard means “not present”, not an observed zero-miss identity cache.                                                                                 |
| Argument staging (`src/runtime/call-sites.ts`)                        | Descriptors resolve caller operands into a contiguous argument area consumed by `rt.invoke`                             | Copies each supplied 16-byte Value, unrolled for 0..4 arguments, loop otherwise. Method fast paths copy their supplied operands inline. This is distinct from the callee's parameter copy.                                                                                                                                                                                         |
| Frame entry (`src/runtime/prologue.ts`)                               | Caller supplies argc/argv/callee/receiver; prologue establishes parameter slots and precise GC roots                    | General entry copies `min(argc, parameters)` Values in two eight-byte halves, clears remaining live-entry slots and links roots. Fixed stubs cover eligible 0..4-parameter frames; exact direct entries cover eligible frames with up to eight parameters. Missing arguments can select a different path. Lean frames clear receiver slots instead of copying `this`/`new.target`. |
| Return (`src/backend/x64/operations.ts`)                              | Caller consumes the result; callee restores the enclosing root/frame                                                    | Copies result, unlinks roots, restores RBP/RSP and returns. Removing a call also removes entry/return work, so wall-time differences are not pure dispatch costs.                                                                                                                                                                                                                  |

The diagnostic adds only zero-byte assembler labels. Exporting `NONA_ELF_MAP`
and `NONA_FN_NAMES` lets a bounded external QEMU trace join events to one
build's function/source offset and property name. It changes neither call ABI
nor machine instructions, inserts no counters, and does not use `callStats`.
Local before/after compilation of the same three-class probe produced identical
whole Linux x64 and Windows x64 images. This does not replace native Linux tests.
Calling convention, rooting and Lean proof assumptions are unchanged; the
[calling convention reference](architecture.md#code-generation-and-calling-convention)
continues to apply.

For each lookup source site, the trace reports entries, method-cache entries,
cache-fill misses, bypasses and slow `icGet` lookups. Bypasses include unshaped or
primitive receivers and own-property paths delegated to `icGet`; they are not
cache-fill misses. A method-cache hit count is `methodEntries - methodMisses -
methodBypasses`. Ordinary lookup-only sites have zero `methodEntries`. For each method invocation it reports entries,
fast-path entries and eligibility fallbacks. For each existing code-identity
guard it reports entries, hits and misses. An event inside a nested lookup is
assigned to that nested source site. The reader rejects unknown translation
blocks and incomplete method guard accounting. It is deliberately restricted to
these synchronous fixtures; it is not a general stack-aware profiler or #743's
persistent source/inline-chain profile. Keep the raw trace, symbol map, function
names, generated source and assembly together. IDs are meaningful only within
that build. Startup/setup sites remain separate rows; trace runs include cold
cache fills, and their iteration count is not comparable with baseline timings.

## Step-2 implementation and limits

The candidate adds strict method inlining to `calls.ts` and `inline.ts` using
static property spellings from class/object lowering. These spellings select
candidates; they never prove function identity or immutable prototypes. Each site
tests at most four small strict bodies without captures or complex parameter
setup, under the existing operation, growth and depth limits. Recursion through
the same property spelling is excluded. The general method invoke remains as
one shared cold fallback. `currentThis` is copied from the evaluated receiver;
arguments and return Values use ordinary fresh caller slots. Both shared outer
`scaled` and its polymorphic inner `area` site can be optimized in their original
functions, but a cloned body's nested calls are not inlined again (depth 1).

This removes a frame on guard hits without changing method lookup, the native
dispatch code, argument staging, the ABI or the prologue's deliberate two-half
parameter copies. The large historical inherited-call gap motivates evaluation;
it does not prove frame entry dominates. If focused hosted lookup/miss results
or timing regressions contradict this choice, revise the candidate before merging.

The method cache shares the read cache's packed shape entries (#715).
Both the own-property bypass and the fill after `rt.icGet` read the slot as a
signed 32-bit field. The adjacent 32-bit inline offset is zero for inherited
methods. Combining the two fields would treat the negative slot as an own
property and prevent the method cache from learning a prototype. A null
prototype must bypass learning because it matches an empty prototype entry. The
[method cache regression test](../tests/polymorphic-read-cache.test.ts)
checks that two prototypes sharing a shape need only two initial reads through
`rt.icGet` in a loop without epoch changes.

For a plain dictionary object's own accessor, `rt.icGet` can retain the
property node in the site's existing own entry. The receiver is marked
`cachedPrototype`. Deletion, redefinition and collection invalidate the entry
through the shape epoch. A hit checks the receiver and epoch before reading the
node, then reloads the getter and invokes it with the original receiver. A
missing getter yields `undefined`. The cache never retains the getter's return
value. The [accessor tests](../tests/polymorphic-read-cache.test.ts) cover
read counts, replacement, deletion, exceptions and collection.

Keep the property read before argument evaluation. A failed target guard must
invoke that saved callee with the original receiver and evaluated arguments,
even when an argument mutates the method. Preserve getter read counts. Step 2
must exercise overrides, accessors, missing/extra arguments, `this`, `arguments`,
rest, exceptions, recursion, GC roots and unwinding on both x64 hosts; update the
calling convention reference and covered proofs if assumptions change.

Differences between paired loops are evidence of combined costs, not additive
nanosecond estimates: Node may inline/devirtualize or eliminate computations;
`.call` has builtin guards; receiver selection includes indexing/modulo; caches
warm within each process; GC may advance epochs; frame layouts differ with live
slots and arity. Repeated compile times include process startup, frontend,
optimization, runtime generation/linking and output writes. OS file caches are
uncontrolled. Report these limits alongside wins and losses, code size and
compile time. Do not subtract unrelated aggregate `--call-stats` totals: that
option disables inlining in `src/compiler.ts`.

## Hosted receipt checklist

- Before the harness's CI-triggering push, add and read back `gc-stress` and
  `full-ci` on the single #716 PR. This step creates no PR and does not push.
- Run `call-benchmark` on the pushed commit; retain both hosted x64 artifacts.
- Confirm every `summary.json` and `trace-summary.json` says `complete: true`.
- Record run URLs, artifact IDs and SHA-256 digests, source commit, input hashes,
  machine/runtime versions and effective options.
- Add medians/IQR for the focused pairs and list lookup/guard counts per site,
  separating outer `scaled`, inner `area` and setup sites.
- Compare the unchanged acceptance workloads at the same scale on the same
  machine before/after step 2, with executable/text sizes and repeated compile
  medians for both cache conditions. A historical run on another runner is
  context, not a paired improvement measurement.

The workflow now explicitly runs all five affected regression files serially
on hosted Windows and Linux x64 with GC stress on and off, including allocation,
stack overflow and catch/finally cases. The wrapper regression crosses 15/16/17
arguments even though tail-call staging is unchanged. Documentation links run
hosted; the repository's required full validation, comparison and Lean workflows
remain necessary. The [proof scope review](formal-verification.md) records why
the existing Lean statements and assumptions are unchanged.

The same hosted measurement job builds the unmodified step-1 compiler at
`05872ef80771172f4718b19b01c900ec89f21d6f` in a separate directory, then this
candidate. Both run all focused cases and both acceptance programs with ten
retained uninstrumented process samples, five retained builds per cache condition,
one million focused iterations and `SCALE=0.1`. Both Linux builds also get bounded
per-site QEMU traces. `bench/calls/compare.mjs` rejects incomplete receipts,
different inputs/protocols/machines and smoke runs. It emits every Node/Nona phase,
compile medians and IQRs, executable/text sizes, and changes in a Markdown/JSON
report. Required inherited/polymorphic cases must improve with separated IQRs;
a slowdown over 10% with separated IQRs fails the job when at least 75% of
adjacent pairs also exceed 10%. The comparison validates the pairs and checks
the summaries against them. It reports shifts with weaker paired evidence
alongside confirmed regressions.

The paired Linux results and raw artifact reference are recorded above. Windows
timings and the complete per-site trace matrix remain pending. The artifact's
`comparison.md` contains, when the comparison step is reached,
the six acceptance phases (`calls10M`, `closures1M`, `callApply4M`, `mono5M`,
`poly5M`, `new1M`) and every isolated method/direct-call row; the step summary
records its raw archive URL and SHA-256. Record the outstanding Windows receipt and
source-site miss counts here, investigate regressions, and only then complete
#716. Historical numbers and local semantic smoke runs cannot supply that evidence.

## Review follow-up: hosted startup blocker (2026-12-16)

At the review check, the published branch `nona/issue-716` pointed to candidate
commit
`d8fbf2cc151692af114098521296a239f9c19111`, but has no PR or Actions runs.
GitHub does not yet list `call-benchmark.yml` as a registered workflow.
An attempt to run
`gh workflow run call-benchmark.yml --repo 40oleg/nona --ref nona/issue-716`
failed with `HTTP 404: workflow call-benchmark.yml not found on the default branch`.
Publishing a branch alone did not start this PR/manual-only workflow.

The review instructions prohibit pushing or opening a PR. This follow-up adds a
push trigger restricted to the existing harness branch and relevant paths, so the
harness's next push of this workflow can start hosted validation and measurement
without waiting for a PR or default-branch workflow registration. The measurement
matrix also keeps the second host running when the first reports a regression.
This is a startup fix, not performance evidence: after that push, collect both
artifacts, record the measured tables and per-site traces above, and investigate
every reported regression before completing #716. This was the startup state at
the first follow-up; the subsequent hosted run and recovered Linux results are
recorded above.

Local follow-up validation used Windows x64 and Node v26.9.0, with every command
and test file run serially:

- `node node_modules/typescript/bin/tsc -p tsconfig.json --singleThreaded` passed.
- All seven `bench/calls/calls.test.mjs` tests passed with concurrency 1.
- All twelve tests selected by `--test-name-pattern='#716'` in the five affected
  native/IR files passed with concurrency 1. These include GC rooting, unwind,
  override/getter mutation, receiver/arity and 15/16/17-argument checks.
  `TMP` and `TEMP` pointed inside `work/review-716-tmp`, avoiding the previous
  sandbox failure creating temporary directories outside this checkout.
- Targeted Prettier, documentation links and `git diff --check` passed.

These local checks supply no Linux execution, QEMU counts or hosted timings.

## Step-1 local validation on 2026-12-16

- `npm run build` passed on Windows x64, Node v26.9.0.
- Six serial `bench/calls/calls.test.mjs` tests passed, including all 55 focused
  programs against independent checks in Node with both indirect target selections,
  separate nested/bypass/identity trace accounting, malformed trace rejection and
  PE/ELF text-size definitions.
- Sixteen selected serial native smoke cases agreed with Node, including one- and
  five-class shared methods, three- and five-target nested methods, lookup and
  pre-read controls, both getter controls, direct and indirect arity paths through
  eight supplied/nine declared parameters, bound-method fallback and both unchanged
  acceptance programs. Local raw receipts are under `work/calls-smoke` and
  `work/calls-final-smoke`; these short runs are not timing evidence.
- All five existing `method-calls.test.js` tests passed serially. Native semantic
  cases use the existing helper's GC-stress mode; the IR-only case checks method
  annotations. Linux execution and real QEMU traces remain hosted work.
- The pre-label and final-label three-class probe images were byte-identical:
  Linux x64 SHA-256 `0e27bb83355249b2918e4039adf14be5155ab4e9942be766eb081089767dc118`,
  Windows x64 SHA-256 `62474cebce9f3b498f511cd6ecebf63af0e2cffe75bcf20a39570fe0367ece7c`.
- Targeted Prettier and `npm run check:doc-links` passed. No full suite or long
  local measurements were run.

## Step-2 local validation on 2026-12-16

- `npm run build` passed on Windows x64, Node v26.9.0.
- All 55 tests in the five affected files passed with concurrency 1. A subsequent
  ten-test #716 run passed after strengthening the allocation/inline-path and
  bound-known-callee/Proxy cases and adding an explicit object-method throw/handler
  IR assertion. Native oracle cases exercise GC stress, with ordinary allocation
  and stack-overflow cases as well. The generated-code assertion checks the
  emitted code-identity guard; the IR assertions check receiver remapping,
  bounded target selection, preserved lookup/fallback and conservative exclusions.
- All seven serial benchmark matrix/reader/paired-report tests passed. Synthetic
  report tests verify rejection of incomplete, smoke and mismatched input receipts;
  they provide no timing evidence.
- Nine serial native smoke workloads matched Node: `shared-1`, `shared-5`,
  `nested-1`, `nested-3`, `nested-5`, `getter-call`, `direct-args-2-params-2`,
  `14_calls` and `15_classes`. Local receipts are in `work/calls-step2-smoke`,
  with 30 focused iterations and `SCALE=0.00003`. Timings and one-sample compile
  observations from these short runs are not acceptance measurements.
- Targeted Prettier and `git diff --check` passed. Full validation, comparison,
  documentation links, proofs, native Linux execution and real traces stay hosted.

The unchanged acceptance source hashes match step 1's `work/calls-final-smoke`
receipts. The deterministic Windows images give the following size check:

| Workload     | Executable before/after, bytes | PE .text virtual before/after, bytes |
| ------------ | ------------------------------ | ------------------------------------ |
| `14_calls`   | 4,891,648 / 4,891,648          | 2,932,673 / 2,932,673                |
| `15_classes` | 4,903,424 / 4,907,008          | 2,940,209 / 2,942,209                |

`14_calls` is byte-identical (SHA-256
`a17d66175d55a54ffcd3cb26c785a53892d17bc1fb5bd40c0cf5198b29823fa5`).
`15_classes` adds 2,000 text bytes and 3,584 whole-file bytes. These local images
are separate from the historical release build above; compare their sizes only
with this local pair. Repeated compile medians and after-optimization phase
medians/IQRs are now recorded for the paired hosted Linux build above; Windows
timings remain pending.
