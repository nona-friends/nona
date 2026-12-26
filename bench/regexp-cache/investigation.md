# RegExp compile cache at 256 pairs

## Decision for [#744](https://github.com/nona-friends/nona/issues/744)

Keep clear-all and the last-pair shortcut. Neither policy recompiled a
pattern on any of the three original fixtures. No fixture reached the
required 5% reduction in median time or eight wins in ten rounds. The
compiler keeps the existing policy. The benchmark preserves the candidate
independently.

## Hosted results

[Run 50679604534](https://github.com/nona-friends/nona/actions/runs/50679604534)
used driver `c7fe2531`, baseline `4fdcedcc` and candidate `305c780e`.
The driver, experiment and VM source files were unchanged at PR revision
`96a94841`. The run measures the pinned compilers. Check the current PR
separately before merging.

Median process time in milliseconds over ten measured rounds per runtime,
excluding one warm-up. Wins count faster protected rounds against baseline.

| Fixture  | Baseline | Protected |   Node | Wins |     Check |
| -------- | -------: | --------: | -----: | ---: | --------: |
| Lodash   |  2672.40 |   2629.45 | 270.00 | 7/10 |   1808687 |
| Marked   |  1477.20 |   1490.20 |  81.25 | 6/10 |     56560 |
| log-scan |   702.90 |    708.25 | 251.95 | 5/10 | 124766569 |

Median peak RSS in MiB and additional bytes retained by the candidate.
The two retention controls produced equal deltas on each fixture. Miss
counts were identical across policies and neither policy cleared the cache.

| Fixture  | RSS baseline | RSS protected | Cache delta | With search delta | Misses |
| -------- | -----------: | ------------: | ----------: | ----------------: | -----: |
| Lodash   |       146.23 |        146.38 |      +26280 |            +26280 |     47 |
| Marked   |        39.63 |         39.57 |       +5584 |             +5584 |    116 |
| log-scan |       193.28 |        193.29 |        +160 |              +160 |      2 |

The [profile archive](https://github.com/nona-friends/nona/actions/runs/50679604534/artifacts/17387538352)
has SHA-256 `05c5ce83a56c4316f337578bce9b83ac667bd27bc7103c0ab23bacb37eeb2759`.
All 2475 timing checksums matched across three original fixtures and 72
synthetic cases. The 150 counter and 378 memory records completed without
timeouts or failed exits. The profile passed 11 tests.
[Linux](https://github.com/nona-friends/nona/actions/runs/50679604534/job/156381932004)
and [Windows](https://github.com/nona-friends/nona/actions/runs/50679604534/job/156381932249)
each passed the four focused tests and 155 regression tests without skips.

## Criteria fixed before the hosted comparison

The [decision code](report.mjs) requires all of the following.

- At least one of Lodash, Marked or log-scan must have at least 5% lower
  median process time, a faster candidate in at least eight of ten paired
  rounds, and fewer recompilations in the separate profile. This ties the
  gain to actual reuse and limits the influence of outlying runs.
- On every original fixture, allow at most 3% higher median process time,
  5% higher median peak RSS and 64 KiB extra retained storage in each
  control comparison (cache alone and cache with search). The byte allowance
  is a review threshold for these fixtures, not a universal bound.
- All receipts must agree, occupancy must stay within 256 pairs, and the
  Node oracles on Linux and Windows under GC stress and required PR checks
  must pass. A performance pass still requires review of those checks.

Missing or incomplete evidence keeps clear-all. Synthetic results can explain
the mechanism but cannot qualify a policy for adoption.

## Local deterministic evidence

These compile-only counts come from the diagnostic cores evaluated on
Windows x64 with Node 26.15.1. Four flags share each source where possible.
Each cell lists clear-all / protected. The
[model check](workload.test.mjs) independently checks both layouts and every
trace, including 1, 32, 255 and 256 pairs where no recompilation occurs.

| Pairs | Access           |   Last hits |    Map hits |      Misses | Whole clears | Recompilations |
| ----: | ---------------- | ----------: | ----------: | ----------: | -----------: | -------------: |
|   257 | Cyclic           |       0 / 0 |       0 / 0 |   771 / 771 |        3 / 0 |      514 / 514 |
|   257 | Skewed           | 2321 / 2321 |   761 / 779 |   773 / 755 |        3 / 0 |      516 / 498 |
|   257 | Hot plus one-off | 2000 / 2000 | 1984 / 1992 |   265 / 257 |        1 / 0 |          8 / 0 |
|   512 | Cyclic           |       0 / 0 |       0 / 0 | 1536 / 1536 |        5 / 0 |    1024 / 1024 |
|   512 | Skewed           | 4616 / 4616 | 1496 / 1544 | 1568 / 1520 |        6 / 0 |    1056 / 1008 |
|   512 | Hot plus one-off | 4040 / 4040 | 4016 / 4032 |   528 / 512 |        2 / 0 |         16 / 0 |

A cyclic scan above capacity has no map hits to protect. Even with zero
explicit clears the candidate discards every entry at each overflow.
Protection saves the eight hot pairs on each hot-plus-one-off overflow.
The [memory reference](../../docs/runtime-memory.md#regexp-compile-cache)
explains why equal occupancy need not imply equal retained bytes.

## Hosted protocol and evidence

The [workflow](../../.github/workflows/regexp-cache.yml) runs on relevant
pushes to `nona/issue-744` by the owner. It checks out three revisions.

- [4fdcedcc](https://github.com/nona-friends/nona/commit/4fdcedcce9a754920ad0d3e57cdf78fd38fe359e)
  integrates #713 and #714 and builds the baseline timing images.
- [305c780e](https://github.com/nona-friends/nona/commit/305c780edb8991ab9264befed8ced23fadf574b5)
  provides the two-policy compiler. Both jobs [update its generated VM](pin-candidate.mjs)
  with the driver's diagnostic slice wrapper and verify the full VM's SHA-256
  before use. The manifest records this pin as `candidateVmSha256`.
  The compiler builds the protected timing images and both policies' diagnostic images.
  The [driver](run.mjs) checks clear-all against the integrated VM after
  accounting for diagnostic removal, whitespace and the last-hit braces.
- The exact triggering commit provides the driver, tests and single shared
  fixture tree. The driver verifies clean checkouts, fixture bytes and library
  versions. [Both compilers](packages.mjs) must have byte-identical package
  and lock files. Only the three root release version fields may differ in
  the driver. The manifest separates the raw driver hashes (`files`) from
  `compilerPackages` and records Lodash 4.17.21, Marked 12.0.2 and native images.
  [Replica verification](replica.mjs) pins the driver's post-#742 `indices`
  and the experiment's earlier function separately (`indicesSha256`), then
  compares both surrounding sections with the existing normalization.
  Neither measured compiler includes the #742 identity change.

One GitHub-hosted Linux x64 runner builds all images with Node 26.9.0.
After `npm ci` and `npm run build` in each checkout, run these commands
from the driver directory.

```sh
node bench/regexp-cache/pin-candidate.mjs ../candidate
node bench/real/fetch.mjs
SCALE=1 node bench/regexp-cache/run.mjs ../baseline ../candidate
```

The driver refuses local full runs.

Each case uses one discarded warm-up per runtime and ten measured rounds.
Fresh baseline, candidate and Node processes rotate first position.
The three original files run unchanged. Their `check` fields are aggregate
checksums. The separate RegExp oracles test contents, indices, exceptions,
flags and `lastIndex` with repeated and interleaved instances. The 36 boundary
traces run in both compile and exec modes. Node uses a fresh RegExp constructor
per request and may defer compilation. Its timings give context only.

Separate [diagnostic builds](build.mjs) instrument the linked fixture VM
from startup through the original output, including imported modules.
They append a terminal probe. Exclusive phase times include instrumentation
overhead. The fused native digit path stays separate because it combines
matching and result construction. The [memory controls](README.md#retained-memory)
use fresh processes without diagnostic history. Fixture deltas leave the
program's own live objects in place. Detaching search state can release a
different pattern from the last compiled pair. Small signed deltas can reflect
allocator variation.

The job summary links the raw artifact and digest. `manifest.json` records
source pins, machine and run URL. `timing.jsonl`, `counts.jsonl`,
`memory.jsonl` and `retained.jsonl` preserve raw receipts and controls.
`summary.json` gives medians, quartiles, extrema, RSS, per-phase timings
and diagnostic counts. `report.md` and `decision.json` present the comparison.
The two platform jobs retain their own regression logs. Review all three
artifacts and the PR checks before changing the policy.
