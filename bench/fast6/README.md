# Native Nona and experimental Fast 6 on 50 mixed workloads

The acceptance gate in [issue #782](https://github.com/nona-friends/nona/issues/782)
measures the checkout's ordinary native Nona CLI against optimized Rust and
C++ on Linux x64. The independent Fast 6 research compiler emits C++20 and
links C kernels. Its results cannot satisfy the native gate.

## Reproduce

The Fast 6 comparison workflow uses a GitHub-hosted Ubuntu 24.04 x64 runner
with AVX2, Node.js 26.9.0, Rust 1.85.1, GCC/G++ 13, Python 3.12, Git and
binutils. From a clean checkout with those tools installed, run

```sh
npm ci
npm run build
(cd bench/fast6 && python3 -m unittest -v test_gate && python3 check6.py)
python3 bench/fast6/compare.py
```

The last command runs the complete native comparison. There is no subset
or backend selection. For each suite it removes any old output, disables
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

## Evidence

The job summary and `work/fast6/summary.md` show the native table.
`work/fast6/report.json` records the commit, versions, flags, build and run
commands, source and executable hashes, per-round outputs, exit status and
raw nanoseconds. CI uploads the suite sources (including their generators),
host details, logs and reports even on failure. A failed group leaves its
rows in the table and the comparison continues with subsequent groups.
An incomplete run cannot pass. CI rechecks the saved results, commands,
hashes and commit before accepting them.

[Run 50635645784](https://github.com/nona-friends/nona/actions/runs/50635645784)
failed before measurement because the experimental driver's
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
alternate inputs. The native gate measures the optimizations already in the
shipping compiler. It does not establish which compiler passes ran.
