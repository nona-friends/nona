# Constructor capacity after wide instances (#747)

Keep first-overflow growth in production. The alternative remains a
[compiler experiment](object-model.md#experimental-constructor-capacity).
Only a build with `NONA_CONSTRUCTOR_CAPACITY=repeated` emits the extra
allocation checks, window updates and budget fallback. The default has no
sampling instructions or extra shape words.

## Decision criteria

Set before running the paired matrix. Require both Windows and Linux x64
on the same clean source revision, with each comparison on one GitHub-hosted
runner. Apply the following rules independently to each OS. Missing or
inconclusive evidence keeps the default.

1. Require the Node oracle tests for both policies with and without GC
   stress. Require matching source hashes within each build pair, distinct
   images, complete samples, expected checksums and equal live counts.
2. Charge the change in live constructor cells and their backing cells,
   plus **all** final shape and transition table bytes, including warm-up.
   Require at least 5% savings in the sum over wide-first, wide-last and
   one-in-1,000 across all three starting orders. This gives each equally
   sized cohort one run and charges more for a larger footprint. Allow at
   most 2% growth in any individual case, including Acorn. Require the
   repeated policy to stay within 2^20 shapes and 232 MiB of metadata.
3. For each workload and order run twelve fresh pairs, alternating which
   policy runs first. Divide repeated throughput by current within each
   pair. Report the median and third through tenth ordered ratios. Require
   the third to reach 0.98 in every case, so at least ten pairs stay within
   a 2% slowdown or improve. This is a conservative noise screen, not a
   claim of statistical independence between neighboring trials. Reject
   more than 5% growth in median Acorn peak RSS as a separate application
   safeguard.

The 5% target requires a saving larger than the 2% per-case tolerance.
RSS also includes unrelated process memory and allocator reserves, so the
application RSS limit allows more variation. Neither faster synthetic
allocation nor a smaller inline area alone qualifies the candidate.

## What changes

The [V8 slack tracking article](https://v8.dev/blog/slack-tracking)
describes starting generously, observing seven constructions, then reducing
instance sizes by the slack common to a map family. Filler records let the
collector traverse the exposed space. A wide descendant can keep the entire
family large. Nona starts at four slots and grows by one for future
allocations. Neither policy resizes an existing cell or revises its shape's
layout. A single wide object can cause only one promotion on its root, even
when its backing list grows several times. Requiring a second overflow can
prevent that promotion but also delays moving common fields inline.

## Hosted reproduction

The [workflow](../.github/workflows/constructor-capacity.yml) checks out
the exact PR head or dispatched SHA with Node 26.9.0. Apply `full-ci` and
`gc-stress` before the validation push. Run the following on each hosted
runner with `NONA_GC_STRESS=on` for the native tests and no shape limit
override. The tests explicitly select both modes.

```sh
npm ci
npm run build
node --test --test-concurrency=1 tests/constructor-comparison.test.mjs
node --test --test-concurrency=1 dist/tests/constructor-capacity.test.js
node bench/real/fetch.mjs
node bench/constructor-capacity.mjs --paired
```

The [protocol](../bench/README.md#constructor-capacity) fixes the adaptive
property cache, warm-ups, retained tail and Acorn 8.18.0 input. Census and
cache counters use separate processes. Production timing has neither hook.
The job summary and `comparison.md` cover all 22 cases per policy.
`comparison.json` includes the spread for both rates and RSS. Keep the
90-day artifacts identified by OS, SHA, run and attempt. They include the
source and image hashes, programs, binaries, raw streams, RSS readings,
live histograms, allocation traffic, per-trial checksums and native tests.
Rerun both variants together after shared layout or cache changes, including
#746 integration. Never combine old and new samples.

## Hosted comparison on December 22, 2026

**Keep first-overflow growth.** Requiring a second overflow saved 35.54%
of the combined footprint of the nine outlier cohorts on each platform.
It missed the throughput criterion in seven of 22 Linux cases and eight
of 22 Windows cases. Neither host exceeded the individual space, metadata
or Acorn RSS limits.

[Run 51124784276](https://github.com/nona-friends/nona/actions/runs/51124784276)
measured the clean revision `e502b19c2ccaa66690f63456faa0cb16e918fa62`
with Node.js 26.9.0 and Acorn 8.18.0. The
[Linux archive](https://github.com/nona-friends/nona/actions/runs/51124784276/artifacts/17582000224)
is from Ubuntu 24.04 on an Intel Xeon 6975P-C. The
[Windows archive](https://github.com/nona-friends/nona/actions/runs/51124784276/artifacts/17586061729)
is from Windows 10.0.26100 on an AMD EPYC 7763. Each contains the original
report, executable images, input sources and native test receipts.
These measurements predate the shaped-object emitter extraction in
`58827595`. Repeat the comparison if the shared layout changes.

Each runner passed all 15 constructor tests, including the normal and
GC-stress comparisons with Node. Recomputing the paired results from 616
rows per host reproduced both the JSON and Markdown summaries. All 12
image and source hashes matched their build records on each runner.
The [combined table](../bench/constructor-capacity-e502b19c.csv) keeps the
platforms separate. It lists the median rate in objects or parses per second,
the median process peak RSS in bytes and the repeated/current rate ratios
in ascending order at ranks three and ten, plus the median ratio.

For a cold start with one wide object per 1,000, repeated growth reduced
bytes per additional live instance from 465.51 to 176.51 on both hosts.
It removed 1,988,210 unused inline slots but raised backing storage from
5,824 to 56,000 bytes. Read misses fell from 43 to 3 over 110,001 reads.
Median paired throughput ratios reached 1.602 on Linux and 1.501 on Windows.

The gains did not carry over to inherited constructors. Cold instances
still took 495.99 bytes each and backing storage doubled to 11,648 bytes.
The third ordered throughput ratios were 0.966 on Linux and 0.931 on
Windows, below the required 0.98. Both platforms also missed that threshold
for narrow cold starts, both warmed wide cases, narrow-then-wide alternating
instances and both warmed inherited cases. Windows also missed it for wide
cold starts.

Acorn retained 108,108 live instances. Repeated growth cut total charged
storage by only 2,144 bytes per host and added 8,976 bytes of metadata
already included in that total. The median paired parse-rate ratios were
1.022 on Linux and 1.008 on Windows. Median peak RSS moved from 77,864,960
to 77,860,864 bytes on Linux and from 75,560,960 to 75,526,144 on Windows.

## Windows smoke measurements

On 2026-12-20 UTC the Windows x64 smoke
run used Windows 10.0.26300, Ryzen 9 9950X3D, Node 26.9.0, the runtime
at `a6b5903ba7b4b2e99d57095de69b2a38cb1d6ba3` and the uncommitted paired
driver (SHA-256
`7354bf0c6731243379ec7c11055b4bec811cbbaa494bb8db8986addda5b4ebf9`).
The Acorn module SHA-256 was
`953573b8fdab71599749ea5f2b33d3e760c2116178f9423ee7458dbe39d59453`.
Reproduce with `node bench/constructor-capacity.mjs --paired --smoke`
after the build and fetch above. All 15 native and option tests passed,
including both Node comparisons in both GC modes. All 132 process results
matched their expected checksums.

- With a single cold wide-first instance, repeated growth saved 1,099
  inline slots and five shapes, or 18,064 bytes in total. For sustained
  cold wide allocation, backing storage doubled to 11,648 bytes.
- Combined outlier storage fell 17.56% at smoke scale. Each synthetic
  cohort has only 1,000 objects plus 100 trailing instances, so rare and
  wide-last coincide. The full run has 100 rare events and a 10,000-object
  tail.
- Acorn retained 108,108 shaped objects. An extra 8,976 metadata bytes
  and 2,912 list bytes offset most of the inline savings. Total accounted
  space fell just 2,144 bytes. Both parses yielded 32,757 nodes. The
  measured rate fell from 2.52 to 2.01 parses/s. One timed parse per policy
  cannot distinguish a regression from host noise.

Each pair below gives **current / repeated**. NW warms with eight narrow
then eight wide instances, WN reverses them. B/live includes lists. Unused
counts inline slots. Lists, metadata and total are bytes. Shapes and
metadata are absolute after collection, including transition tables.

| Workload    | Start |          B/live |          Unused |        Lists |      Shapes |        Metadata |               Total |
| ----------- | ----- | --------------: | --------------: | -----------: | ----------: | --------------: | ------------------: |
| narrow      | cold  | 176.00 / 176.00 |           0 / 0 |        0 / 0 |   332 / 332 |   35976 / 35976 |     229576 / 229576 |
| narrow      | NW    | 304.00 / 240.00 |     8800 / 4400 |        0 / 0 |   532 / 432 |   55176 / 45576 |     389576 / 309576 |
| narrow      | WN    | 304.00 / 240.00 |     8800 / 4400 |        0 / 0 |   532 / 432 |   55176 / 45576 |     389576 / 309576 |
| wide        | cold  | 498.24 / 500.48 |           0 / 0 | 5824 / 11648 |   852 / 852 |   85896 / 85896 |     633960 / 636424 |
| wide        | NW    | 497.02 / 498.56 |           0 / 0 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     632616 / 634312 |
| wide        | WN    | 497.02 / 498.56 |           0 / 0 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     632616 / 634312 |
| wide-first  | cold  | 192.49 / 176.51 |        1099 / 0 |    560 / 560 |   357 / 352 |   38376 / 37896 |     250120 / 232056 |
| wide-first  | NW    | 320.26 / 240.28 |     9891 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     409864 / 311800 |
| wide-first  | WN    | 320.26 / 240.28 |     9891 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     409864 / 311800 |
| wide-last   | cold  | 177.96 / 176.51 |         100 / 0 |    560 / 560 |   357 / 352 |   38376 / 37896 |     234136 / 232056 |
| wide-last   | NW    | 305.73 / 240.28 |     8892 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     393880 / 311800 |
| wide-last   | WN    | 305.73 / 240.28 |     8892 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     393880 / 311800 |
| rare        | cold  | 177.96 / 176.51 |         100 / 0 |    560 / 560 |   357 / 352 |   38376 / 37896 |     234136 / 232056 |
| rare        | NW    | 305.73 / 240.28 |     8892 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     393880 / 311800 |
| rare        | WN    | 305.73 / 240.28 |     8892 / 4396 |    304 / 304 |   557 / 452 |   57576 / 47496 |     393880 / 311800 |
| alternating | cold  | 495.48 / 494.66 |   10810 / 10600 | 5824 / 11648 |   852 / 852 |   85896 / 85896 |     630920 / 630024 |
| alternating | NW    | 496.06 / 494.84 |   10934 / 10744 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     631560 / 630216 |
| alternating | WN    | 496.06 / 494.84 |   10934 / 10744 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     631560 / 630216 |
| inherited   | cold  | 495.48 / 494.66 |   10810 / 10600 | 5824 / 11648 |   852 / 852 |   85896 / 85896 |     630920 / 630024 |
| inherited   | NW    | 496.06 / 494.84 |   10934 / 10744 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     631560 / 630216 |
| inherited   | WN    | 496.06 / 494.84 |   10934 / 10744 |  2368 / 7168 |   852 / 852 |   85896 / 85896 |     631560 / 630216 |
| acorn       | cold  | 204.50 / 204.40 | 278694 / 277859 |   672 / 3584 | 1166 / 1238 | 117072 / 126048 | 22225104 / 22222960 |

Reads match between policies. Misses cover payload sites or all reported
Acorn sites. Rates are millions of instances/s or parses/s for Acorn.
Peak working set is in MiB. Each timing is a single observation.

| Workload    | Start |               Reads |            Misses |        Rate |      Peak MiB |
| ----------- | ----- | ------------------: | ----------------: | ----------: | ------------: |
| narrow      | cold  |         1101 / 1101 |             2 / 2 | 4.94 / 4.69 |   7.80 / 7.80 |
| narrow      | NW    |         1117 / 1117 |            11 / 7 | 4.64 / 5.18 |   7.50 / 7.39 |
| narrow      | WN    |         1117 / 1117 |            11 / 7 | 4.44 / 5.64 |   7.49 / 7.41 |
| wide        | cold  |         1101 / 1101 |           22 / 22 | 2.70 / 2.52 |   7.73 / 7.71 |
| wide        | NW    |         1117 / 1117 |           23 / 23 | 2.53 / 2.18 |   7.73 / 7.72 |
| wide        | WN    |         1117 / 1117 |           23 / 23 | 2.59 / 2.70 |   7.74 / 7.72 |
| wide-first  | cold  |         1101 / 1101 |             3 / 3 | 5.58 / 6.07 |   7.33 / 7.32 |
| wide-first  | NW    |         1117 / 1117 |            12 / 8 | 4.66 / 5.14 |   7.52 / 7.40 |
| wide-first  | WN    |         1117 / 1117 |            12 / 8 | 4.60 / 2.87 |   7.52 / 7.40 |
| wide-last   | cold  |         1101 / 1101 |             4 / 3 | 5.24 / 5.30 |   7.32 / 7.30 |
| wide-last   | NW    |         1117 / 1117 |            13 / 8 | 3.83 / 4.90 |   7.50 / 7.42 |
| wide-last   | WN    |         1117 / 1117 |            13 / 8 | 3.88 / 5.85 |   7.50 / 7.41 |
| rare        | cold  |         1101 / 1101 |             4 / 3 | 4.96 / 5.37 |   7.32 / 7.33 |
| rare        | NW    |         1117 / 1117 |            13 / 8 | 4.71 / 4.95 |   7.50 / 7.39 |
| rare        | WN    |         1117 / 1117 |            13 / 8 | 3.88 / 4.15 |   7.50 / 7.39 |
| alternating | cold  |         1101 / 1101 |           42 / 43 | 2.60 / 2.22 |   7.73 / 7.72 |
| alternating | NW    |         1117 / 1117 |           35 / 40 | 2.73 / 2.52 |   7.72 / 7.71 |
| alternating | WN    |         1117 / 1117 |           35 / 40 | 3.03 / 2.36 |   7.74 / 7.72 |
| inherited   | cold  |         1101 / 1101 |           42 / 43 | 1.83 / 1.73 |   7.80 / 7.77 |
| inherited   | NW    |         1117 / 1117 |           35 / 40 | 1.90 / 2.06 |   7.80 / 7.77 |
| inherited   | WN    |         1117 / 1117 |           35 / 40 | 2.69 / 1.94 |   7.82 / 7.80 |
| acorn       | cold  | 16262696 / 16262696 | 2312800 / 2312509 | 2.52 / 2.01 | 72.96 / 72.91 |
