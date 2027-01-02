# Native Nona and experimental Fast 6 on 50 mixed workloads

The acceptance gate in [issue #782](https://github.com/nona-friends/nona/issues/782)
measures the checkout's ordinary native Nona CLI against optimized Rust and
C++ on Linux x64. The independent Fast 6 research compiler emits C++20 and
links C kernels. Its results cannot satisfy the native gate.

## Reproduce

The Fast 6 comparison workflow uses a GitHub-hosted Ubuntu 24.04 x64 runner
with AVX2, Node.js 26.9.0, Rust 1.85.1, GCC/G++ 13, Python 3.12, Git,
binutils and GDB with permission to trace its own child. From a clean
checkout with those tools installed, run

```sh
npm ci
npm run build
(cd bench/fast6 && python3 -m unittest -v test_gate && python3 check6.py)
node --test --test-concurrency=1 --test-name-pattern='^782:' \
    dist/tests/{typed-array-bce,typed-array-inline,scaled-index,guarded-scalars,mixed-kernels,register-loops}.test.js
python3 bench/fast6/compare.py
(cd bench/fast6 && python3 -c 'import compare, sys; compare.verify_report(compare.OUT, sys.argv[1])' "$(git rev-parse HEAD)")
```

The last command verifies the saved comparison. The native gate has no
subset or backend selection. For each suite it removes old output, disables
the on-disk runtime cache and invokes
`node dist/cli.js build <suite.js> --target linux-x64 -o <binary>`.
It checks for an executable x86-64 ELF with an entry in an executable
segment and no dynamic loader or dynamic section. The timed command is
`<binary> <suite.js> <algorithm>`. Native Nona exposes the executable at
`process.argv[0]`, so the source path occupies the same slot as in
`node <suite.js> <algorithm>`. Rust and C++ take the algorithm at argv[1].

For the experimental comparison only, use the same setup and run
`python3 bench/fast6/experimental.py`. Its reports, generated C++, optimization
traces and vectorization diagnostics go to `work/fast6-experimental/`.
The hosted job checks the research regression probes separately.

## Numeric loop regression check

The independent [numeric loop run](https://github.com/nona-friends/nona/actions/runs/51133972501)
failed on `95044747c512e9c97c5ea293bbaea4f31b18018c`. The ten retained
`matmul200` samples ranged from 151.39 to 156.91 ms versus 116.50 to
130.64 ms at the pinned baseline. The median rose from 117.63 to 152.89 ms.
The nested ordinary arrays in that case took the runtime fallback for
every checked indexed read. The observations do not isolate the cause
of the slowdown.

The x64 candidate now checks dense own elements after the typed-array
kind check misses. An exact numeric index, an ordinary receiver, an
in-bounds table slot and a non-hole value are required. The fast path
copies the tag and payload without a call or allocation. A miss still
goes through `rt.elementGet`, preserving prototype and accessor lookups.
The added out-of-line code costs space per checked site. Recheck the
paired medians with the original thresholds and inspect code sizes on
the new commit before drawing a performance conclusion.

## Production evidence

The job summary and `work/fast6/summary.md` show the native table.
`work/fast6/report.json` records the commit, versions, flags, build and run
commands, source and executable hashes, per-round outputs, exit status and
raw nanoseconds. CI uploads the suite sources (including their generators),
host details, logs and reports even on failure. A failed group leaves its
rows in the table and the comparison continues with subsequent groups.
An incomplete run cannot pass. CI rechecks the saved results, commands,
hashes and commit before accepting them. On a PR the commit is GitHub's
tested merge revision. Download `fast6-native-<sha>-<attempt>` from the
[workflow runs](https://github.com/nona-friends/nona/actions/workflows/fast6-comparison.yml).

The job starts without `dist/`. The gate clears compiler overrides and Node
preloads for both builds and hashes the compiled JS modules. For each CLI
ELF, [evidence.mjs](evidence.mjs) independently calls the checkout's
`compile` with listings enabled and requires byte-for-byte equality.
It saves the user assembly and separately lowers the same script with the
default inlining and array pipeline options. It checks guard counts by
function against the listing and requires guarded AVX2 emission in every
suite. For a slow or incorrect row, find its group and samples in
`report.json`, look up function names and IDs in the group's
`Nona.emission.sites`, then inspect `<group>-js.ir.json` and
`<group>-js.asm` alongside the retained `<group>-js` executable.
The report counts static guard calls and packed paths ending in
`vzeroupper`. They cannot show which paths a particular input took.

The untimed [probe](probe.js) goes through the same build and image check.
The verifier checks the induction step, product interval, integer view
guard, checked and unchecked versions, distinct access descriptors,
`selectNumber` and packed integer and double instructions. The job
compares stdout with Node for empty, whole and partial vectors, wrapping
arithmetic, fractional bounds, short views, shifted overlap and signed
zero. The focused tests also exercise the runtime guard directly and
run with GC stress and AVX2 disabled. See the [loop contracts](../../docs/architecture.md#affine-typed-array-loops-782)
and [supported lanes and scalar fallbacks](../../docs/simd.md#automatic-vectorization-of-typed-loops).

The gate also runs that same probe ELF under GDB. The diagnostic build
exports `probe.map.json` via `NONA_ELF_MAP`. The verifier uses linked
function addresses and listing offsets to break immediately after each
packed store. It watches the shared `.entered` label reached by both
ordinary and direct calls and the scalar load blocks in both loop versions.
The exact event sequence per call in
[`PROBE_CALLS`](compare.py) distinguishes eight-word and four-double chunks,
register tails, boxed execution after failed register checks and the
original loop after range or alias rejection. For example, the 17-word
call must execute two packed stores and one scalar iteration. Clipping
from Int32Array into Float64Array must execute all 11 iterations as scalars.
Missing, extra or reordered events fail the gate even if stdout matches.

CI retains `probe.gdb.txt` and the raw GDB command, output and exit status
under `probe.trace` in `report.json`. Map the recorded `NONA_PC` addresses
through `probe.emission.breakpoints`.

The hosted job also runs the same CLI-built probe in QEMU user mode
with AVX2 masked at runtime (`-cpu max,-avx2`). Its output must match
Node byte for byte. The artifact retains both outputs and the SHA-256
of the executable. The emulated run contributes no timing samples.

Every algorithm also gets an untimed GDB run of the exact CLI executable
with its measured arguments. Each packed site is keyed by function, checked
IR loop header and outcome. Persistent breakpoints count completed prefixes
and expected admission failures. Each packed site's `.register` counter
must match the exact number of scalar iterations, including zero. For
example, the matrix products must have no tail, while the 2,046 interior
rows of the integer convolution must leave six elements each. An extra
scalar vector fails even when the prefix and output match.
Separate rejection addresses distinguish
outer guard, register entry, endpoint or CPU, layout and stride failures
from the scalar remainder after a successful prefix. A single hit suffices
to reject a forbidden path or confirm a non-packed body or record operation.
The debugger gets five minutes above 10,000 expected stops, fifteen minutes
above 500,000 and 45 minutes above 1,500,000. Timed samples keep their
30-second timeout and run without GDB. The entire comparison still has 90 minutes.
The [hosted run on ab06b949](https://github.com/nona-friends/nona/actions/runs/51148357247)
recorded 49 verified dispatch traces. FFT timed out after 900 seconds with
3,670,019 expected stops. None of the 50 measured rows met both 1.5× limits.
A complete trace alone cannot correct that performance failure.
Each row retains the command, required events, expected counts, output and
exit code in `trace`. Replay checks them against the suite map,
`<algorithm>.gdb.txt` and [`compare.py`](compare.py).

`PACKED` requires specific word, double or widening paths on 16 rows.
For example, `matrix` must complete 384² widening and 128² double dot
products plus two input conversions. Each FFT packs its final unit-stride
strip and declines the preceding nonunit strides. The initial copies in
`endGame` and `sparseMin` pack once and reject the byte layout once.
The second suite's `real` must widen Int32 loads for Float64 output.
`SCALAR_ONLY` explicitly lists the other 34 rows. These include record
sorting and traversal, dependent updates and control-heavy loops.

`SCALAR` specifies exact admission and rejection counts for non-packed
guards across both sets of rows. The Linux x64 trace reads the Boolean
result in `r10` at the branch matching both IR successors, once per
decision. Counting header visits would also count loop backedges.
Each `.decision` pair lists admissions first. After admission, the register
stub can still reject a bound or view. The verifier watches the first body
block of the register copy (`.register`) and the boxed copy (`.boxed`)
separately. A `.fallback` hit identifies the original loop after an outer
guard rejection. Any unexpected decision or boxed execution fails the row.

By default each admitted site must execute in registers. Both sieve loops
must do so, including the byte input. The word-only digest in `digestReal`
receives Float64 and must use the boxed copy in `matrix`, `floyd` and
`conv`. The digest in `prefix` receives Int32 and Float64. The inlined
digests in `insertion`, `heapSort`, `shellSort` and `countingSort` receive
Int32 and Uint8. Each of these five mixed sites must hit both copies.

Conditional updates that read earlier results through the same view
must execute in scalar order. The guard must admit all 10,398 reverse
shifts at `insertion.10`, both inlined digest calls at `insertion.18`,
4,096 rows at `levenshtein.25`, 1,300 at `bag.16` and 5,500 at
`commonSubstring.13`. For `palSubsequence.13` it must admit 6,398 nonempty
spans and reject the two empty ones. A hit in the digest alone cannot
satisfy the checks on the algorithm itself.

In rows without an eligible kernel, a function-body hit checks dispatch.
Unexpected packed paths, missing required hits or a rejected packed guard
fail the comparison even when the separate probe and all outputs pass.

To reproduce the untimed checks alone after building, run

```sh
mkdir -p work/fast6-probe
(cd bench/fast6 && python3 -c 'import compare, json; log = {}; compare.run_probe(compare.OUT.with_name("fast6-probe"), log); print(json.dumps(log, indent=2))')
```

## Observations

After the pushed-record and numerical loop changes, the Windows x64
cross-build check reproduced the Linux CLI images with 30, 8 and 34
guards and 24, 4 and 10 packed paths respectively. These are static counts.
They include alternative lane types at the same source loop.

With compiler revision `0cb0dcdd6fe2193b04caff2494a9ab1f12184db0` on
Windows x64 (Node 22.22.3), the Linux x64 cross-builds reproduced all
three CLI images. The first, second and third suites emitted 27, 7 and 34
typed loop guards and 13, 3 and 8 packed paths respectively. For example,
the second group's packed paths occur only in `real` and `unionFind`.
The Windows x64 probe matched Node. These are local compiler and
correctness checks only.

[Run 50635645784](https://github.com/nona-friends/nona/actions/runs/50635645784)
tested PR head `7b80e4c210cd88323a9a3ddc84d796d9d8915415` in merge
revision `f672746`. It failed before measurement because the experimental driver's
`-fno-exceptions` flag reached the C++ baseline's BFS check. The historical
17 wins in 22 cases refer to the experimental backend. Neither observation
establishes a native speed ratio. Native hosted results are pending.

## Protocol

- `GROUPS` in `compare.py` counts each algorithm once. The original 11 + 11
  cases in `first` and `second` retain their input lengths, seeds and masks.
  They use xorshift32 with shifts 13, 17 and 5, signed 32-bit views, exact
  quarter steps, ASCII strings and records. Hashes wrap modulo 2³² with
  multipliers 31 and 33 respectively. Sorting checks include payload IDs.
- Each of the 28 additions in `third` fills both arrays in a single pass
  from seed 712367. Each xorshift32 word supplies both `1 + (s & 63)`
  and `65 + ((s >>> 8) & 31)`. Each row prints both results. Array digests
  mask to 24 bits after each multiply-add. The two inputs share a length
  across all three languages. The gate tests compare dispatch names and
  the 28 length declarations against each other.
- Each suite is compiled once per engine. The C++ baseline uses C++20,
  `-O3 -mavx2 -ffp-contract=off` and keeps exceptions enabled. Rust uses
  optimization level 3, one codegen unit, panic abort and AVX2. No engine
  uses fast math. Compilation is excluded.
- Node supplies the oracle. Every warmup and timed sample must match all
  integer values exactly. Only FFT uses floating-point tolerance, with
  relative error 2e-8 or absolute error 1e-5 for each of its 18 values.
  These checksums and selected values cannot establish full equivalence.
- Each engine warms up once. All six orderings then run twice, sequentially.
  Each timed process includes startup, input construction, computation and
  output. Short cases are sensitive to runner noise.
- The two middle nanosecond timings sum to twice the median. Every row
  must satisfy both `2 × Nona <= 3 × Rust` and `2 × Nona <= 3 × C++`.
  Equality passes. Only the displayed table rounds. Missing, repeated,
  malformed, failed, incorrect or timed-out samples fail the comparison.

## Research compiler scope

The numerical recipes and C kernels come from the Fast 4 experiments.
`frontend.mjs`, `matcher.mjs` and `rules.mjs` recognize IR and expression shapes.
The matcher requests [coalesced IR](../../docs/architecture.md#affine-typed-array-loops-782)
before native guards duplicate inner loops. The gate tests check the
experimental compiler's emission trace for matrix products, min-plus
updates, edit-distance rows and FFT butterflies in the first suite.
The Fast 5 specializations cover fixed views, nested integer and floating-point
loops, packed eight-byte ASCII, immutable records, projection, heaps, tiled
kernels and streaming reductions. `optimize.mjs` carries the six Fast 6 passes
for ranges and induction, versioned bounds, if-conversion, alias guards,
automatic vectorization and guarded integer narrowing. Scalar versions handle
tails and cases where optimized loop preconditions fail.

This backend assumes trusted, closed, single-shot scripts in a restricted
subset. It is unsuitable for arbitrary JavaScript. The standalone driver can
re-enter a stock build before output is committed when a guard fails.
`experimental.py` builds without a fallback binary and sets
`NONA6_REQUIRE_FAST=1`. The regression probes exercise both paths, including
aliasing, partial and empty vectors, both traversal directions, overflow and
alternate inputs. Only the production comparison checks the shipping
compiler's output against its assembly and IR evidence.
