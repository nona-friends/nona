# Nona Fast 6 on 50 mixed workloads

This is the research backend from [issue #782](https://github.com/nona-friends/nona/issues/782).
It uses this checkout's Nona lexer, parser, binder, IR lowering, loop analysis
and liveness, then emits C++20 and links C kernels. It does not change the
shipping CLI or its native compiler. The numbers measure this experimental
backend on Linux x64 with AVX2. They do not describe other Nona targets.

## Reproduce

Use the Fast 6 comparison workflow on a GitHub-hosted Ubuntu 24.04 runner.
It installs Node.js 26.9.0 and Rust 1.85.1 and uses GCC/G++ 13, Python 3.12
and binutils. From a clean checkout with those tools available, run the following.

```sh
npm ci
npm run build
(cd bench/fast6 && python3 -m unittest -v test_gate && python3 check6.py)
python3 bench/fast6/compare.py
```

The last command runs the full hosted comparison. The workflow retains the
input sources, commit, CPU, tool versions, source hashes, generated C++,
optimization traces and vectorization diagnostics. See the run summary or
`work/fast6/summary.md` for the table and `work/fast6/report.json` for outputs
and timings. A partial report after a failure carries no successful verdict.

## Protocol

The original Fast 5 and Fast 5 new-11 suites in `first` and `second` exercise
integer and floating-point arrays, strings, records and graph edges.
The 28 additions in `third` use two xorshift32 streams from seed 712367
with identical per-case lengths across languages. Each run combines signed
32-bit values from 1 to 64 and byte codes from 65 to 96. Algorithms include
sorting and selection, string matching, dynamic programming, graph traversal,
shortest paths, scheduling and range queries. See `GROUPS` in `compare.py`
for the ordered manifest. Each algorithm has a single row.

- Each suite is compiled once per engine. GCC uses -O3 and AVX2 with contraction
  disabled for both C++ paths. Rust uses optimization level 3, one codegen unit,
  panic abort and AVX2. No engine uses fast math. Compilation is excluded.
- Node supplies the reference output. Every sample must match all integers
  exactly. Only FFT uses floating-point tolerance, with relative error 2e-8
  or absolute error 1e-5. These observable outputs include checksums and
  selected values. They cannot establish full program equivalence.
- Every engine runs once to warm up. Then all six orderings run twice,
  sequentially. Each timed process includes startup, input construction,
  computation and output. Short cases are sensitive to runner noise.
- The two middle nanosecond timings sum to twice the median. The gate compares
  integers before rounding. Each of 50 rows must satisfy both
  `2 × Nona <= 3 × Rust` and `2 × Nona <= 3 × C++`. Errors, timeouts, incomplete
  data and fallback fail the job. The table rounds only for display.

## Scope of the port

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
re-enter a stock build before output is committed when a guard fails. The
comparison builds without a fallback binary and sets `NONA6_REQUIRE_FAST=1`.
The regression probes exercise both paths, including aliasing, partial and
empty vectors, both traversal directions, overflow and alternate inputs.
Production integration still needs a native lowering, portable feature
selection, a semantics review and broader differential tests.
