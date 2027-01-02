# Performance: Nona vs Node.js, Deno and Bun

The [#718 JSON memory comparison](docs/issue-718-json-memory.md) measured
a drop in median peak RSS from 769.211 to 397.246 MiB, meeting the 400 MiB
target. Median whole-process time increased from 1,504.679 to 1,861.650 ms
on the same fixture. These measurements cover the #760 candidate.

## Current release (v0.39.0) against Node.js, Deno and Bun

Measured on 2026-12-21 with 4 vCPUs on Intel(R) Xeon(R) 6975P-C, 15.3 GiB of RAM and linux 7.0.0-1018-aws x64. Built from the feature-complete source before the release version bump. [Measured source 117b305](https://github.com/nona-friends/nona/commit/117b30542bb4bcd6f2bfc3ac83c4e981b92cf040) · [Hosted benchmark](https://github.com/nona-friends/nona/actions/runs/50814863286)

Node.js v26.9.0, Deno 2.9.9, Bun 1.5.0, hyperfine 1.18.0 and Valgrind 3.22.0.

The benchmark uses ten fresh-process runs for corpus, micro, real programs and the Benchmarks Game after warm-up. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona builds. Are-We-Fast-Yet uses ten in-process iterations. The profiling suite records QEMU instruction counts and Node.js Callgrind measurements. Timing tables show the median and IQR. [Benchmark protocol](bench/README.md)

The full artifact retains the suite reports, raw timing samples, both HTTP generator traces and all 432 HTTP sample records. The hosted validator recorded Deno's documented lodash default-import limitation. Sign in to GitHub and select `release-benchmark-117b30542bb4bcd6f2bfc3ac83c4e981b92cf040-1` in the hosted run's Artifacts list. Artifact ID `17447517043`, SHA-256 `4a0211d107794b61082e83d769a4361fad4fcda497c20dd74661bbb0034e6205`.

### Summary

Ratios below 1 indicate a shorter time for Nona than for Node.js.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.1                | 3                   | 3            | 11                  |
| Allocation, objects and collections    | 11    | ≈×1.4               | 3                   | 2            | 6                   |
| Strings, RegExp and JSON               | 26    | ×2.6                | 1                   | 6            | 19                  |
| I/O and the event loop                 | 5     | ×2.4                | 0                   | 1            | 4                   |
| Real programs                          | 11    | ×7.7                | 0                   | 2            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×13                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×8.9                | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.437 (0.427–0.444) | 1.23           | 0.280    | 1.28         |
| Bun, `bun build --compile` | 1.89 (1.80–2.12)    | 154            | 0.0515   | 11.2         |
| Bun, `bun x.js`            | 2.08 (1.97–2.34)    | (the runtime)  | —        | 13.8         |
| Deno, `deno run x.js`      | 13.0 (12.0–14.2)    | (the runtime)  | —        | 35.8         |
| Node, `node x.js`          | 18.3 (17.0–19.0)    | (the runtime)  | —        | 47.6         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 6.84 (6.81–6.87)                                                                        | 9.50           | 2.79     | 15.3         |
| Bun, `bun build --compile` | 9.52 (9.03–11.2)                                                                        | 154            | 0.0614   | 27.9         |
| Bun, `bun x.js`            | 12.0 (11.5–13.0)                                                                        | (the runtime)  | —        | 33.3         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 30.6 (29.6–32.2)                                                                        | (the runtime)  | —        | 54.8         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 20.3 (19.7–20.9) | 14.3 (13.2–15.8) | 3.65 (3.40–3.90) | 1.80 (1.80–1.90) | 47.6         | 34.6         | 15.5        | 1.34         | ×0.1        |
| `002-binary-search`       | 21.9 (20.5–23.2) | 14.1 (13.8–15.8) | 3.70 (3.32–3.77) | 1.90 (1.90–1.98) | 47.7         | 33.4         | 15.5        | 1.34         | ×0.1        |
| `003-prime-sieve`         | 21.1 (20.7–21.3) | 14.6 (13.9–16.0) | 3.60 (3.50–3.70) | 1.90 (1.90–1.98) | 47.7         | 34.3         | 15.7        | 1.29         | ×0.1        |
| `004-closure-accounts`    | 21.6 (21.3–22.2) | 14.8 (14.0–15.7) | 3.85 (3.50–3.90) | 1.90 (1.90–2.00) | 48.5         | 33.2         | 16.2        | 1.40         | ×0.1        |
| `005-expression-parser`   | 21.6 (21.2–22.3) | 15.3 (14.5–15.8) | 3.65 (3.40–4.00) | 1.90 (1.90–2.00) | 48.5         | 34.4         | 15.9        | 1.34         | ×0.1        |
| `006-tree-traversal`      | 20.6 (20.2–21.6) | 14.8 (13.7–15.8) | 4.65 (4.50–5.00) | 1.90 (1.90–1.98) | 47.7         | 34.0         | 17.3        | 1.29         | ×0.1        |
| `007-shortest-path`       | 20.4 (20.1–21.6) | 14.3 (13.8–15.1) | 3.45 (3.32–3.75) | 1.90 (1.90–2.00) | 47.7         | 34.0         | 15.6        | 1.43         | ×0.1        |
| `008-matrix-multiply`     | 20.1 (19.4–20.6) | 14.7 (13.6–15.8) | 3.50 (3.50–4.05) | 2.05 (2.00–2.18) | 47.7         | 33.6         | 15.8        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 21.2 (20.6–21.6) | 14.5 (13.3–15.8) | 3.35 (3.23–3.50) | 1.90 (1.90–1.90) | 48.6         | 34.7         | 15.9        | 1.43         | ×0.1        |
| `010-exception-cleanup`   | 21.3 (20.6–22.1) | 14.0 (13.4–14.7) | 3.85 (3.52–4.33) | 1.90 (1.90–1.98) | 48.5         | 33.3         | 16.0        | 1.34         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                 | Bun                    | Nona                | Nona / Node |
| ---------------------------------------------------- | ---------------------- | -------------------- | ---------------------- | ------------------- | ----------- |
| `push` × N                                           | 5.19 (5.12–5.35)       | 3.42 (3.31–3.76)     | 1.49 (1.42–1.56)       | 2.85 (2.76–2.91)    | ×0.5        |
| `Array.from({length: N})`                            | 3.18 (3.11–3.19)       | 3.46 (3.38–3.90)     | 1.46 (1.40–1.80)       | 18.4 (18.0–18.5)    | ×5.8        |
| `new Array(N)` + fill                                | 0.866 (0.863–0.884)    | 0.758 (0.676–0.789)  | 0.740 (0.721–0.837)    | 1.94 (1.92–1.98)    | ×2.2        |
| Sum with a `for` loop                                | 0.983 (0.970–1.05)     | 1.14 (0.780–1.24)    | 0.462 (0.444–0.569)    | 0.649 (0.634–0.653) | ×0.7        |
| `map` → `filter` → `reduce`                          | 2.51 (2.31–2.57)       | 2.56 (2.33–2.84)     | 2.89 (2.76–2.94)       | 0.691 (0.686–0.694) | ×0.3        |
| `sort` N numbers with a comparator                   | 24.2 (24.0–24.3)       | 29.1 (28.5–29.6)     | 19.3 (17.7–24.1)       | 61.3 (61.1–61.4)    | ×2.5        |
| Create N objects `{id, x, y, name}`                  | 9.36 (9.14–9.65)       | 10.8 (10.3–11.0)     | 2.76 (2.62–2.96)       | 12.9 (12.4–13.6)    | ≈×1.4       |
| Read 3 properties × N                                | 4.47 (4.26–4.65)       | 1.89 (1.80–4.50)     | 0.993 (0.948–1.03)     | 1.47 (1.42–1.51)    | ×0.3        |
| `Map.set` × N                                        | 8.23 (8.09–8.53)       | 8.65 (5.97–10.7)     | 7.99 (6.60–9.95)       | 11.6 (11.4–12.1)    | ≈×1.4       |
| `Map.get` × N                                        | 3.19 (3.12–3.59)       | 3.55 (3.07–4.21)     | 3.32 (2.99–3.56)       | 4.86 (4.84–5.02)    | ×1.5        |
| `Set.add` + `Set.has` × N                            | 7.39 (7.10–7.58)       | 6.56 (6.39–6.89)     | 8.00 (6.20–10.3)       | 21.8 (21.1–22.2)    | ×2.9        |
| `s += "abc" + i` × 20 000                            | 5.09 (5.00–5.39)       | 2.72 (2.48–2.91)     | 2.22 (2.20–2.28)       | 2.48 (2.46–2.52)    | ×0.5        |
| `split("1")` + `join("-")`                           | 1.06 (1.05–1.27)       | 1.44 (1.37–1.53)     | 1.78 (1.53–1.84)       | 3.16 (3.13–3.25)    | ×3.0        |
| `indexOf` in a loop                                  | 0.174 (0.171–0.179)    | 0.172 (0.161–0.182)  | 0.0717 (0.0527–0.0797) | 0.130 (0.130–0.133) | ≈×0.7       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.274 (0.261–0.291)    | 0.136 (0.131–0.150)  | 0.185 (0.177–0.201)    | 18.0 (18.0–18.0)    | ×66         |
| `fib(32)` recursive                                  | 16.9 (16.8–17.0)       | 16.6 (16.5–16.7)     | 13.8 (13.3–17.8)       | 42.3 (42.2–42.4)    | ×2.5        |
| 200×200 matrix multiply                              | 22.8 (22.5–22.8)       | 21.9 (21.4–22.5)     | 20.7 (20.5–22.1)       | 157 (156–157)       | ×6.9        |
| BigInt factorial 3000!                               | 0.103 (0.0996–0.115)   | 0.109 (0.0992–0.123) | 0.132 (0.127–0.137)    | 0.686 (0.668–0.703) | ×6.6        |
| 5M short-lived objects                               | 11.8 (9.03–12.2)       | 8.98 (8.66–9.66)     | 11.2 (10.8–12.0)       | 37.1 (37.1–37.2)    | ×3.1        |
| Promise chain, `.then` × 100 000                     | 19.9 (19.7–20.7)       | 32.0 (30.8–34.0)     | 5.10 (4.87–5.21)       | 53.1 (52.2–53.6)    | ×2.7        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 069 (1 067–1 070)    | 2 102 (2 098–2 106)  | 1 064 (1 063–1 066)    | 1 074 (1 073–1 074) | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 6.39 (6.24–6.58)       | 7.28 (7.04–8.66)     | 5.33 (4.50–6.15)       | 17.0 (16.9–17.2)    | ×2.7        |
| `JSON.parse`, 2.9 MB                                 | 19.2 (19.0–19.4)       | 15.4 (15.1–16.7)     | 10.8 (10.1–11.7)       | 23.5 (23.4–23.8)    | ≈×1.2       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 3.57 (3.45–3.69)       | 7.26 (6.45–8.18)     | 1.96 (1.81–2.07)       | 14.8 (14.7–15.0)    | ×4.1        |
| `readFileSync` of the same file                      | 7.28 (6.90–7.52)       | 17.5 (16.8–18.9)     | 3.91 (3.72–4.14)       | 20.2 (20.0–21.2)    | ×2.8        |
| `Float64Array`: fill, sum, map, 1M                   | 10.8 (10.1–11.5)       | 10.9 (10.5–11.4)     | 11.5 (10.9–11.7)       | 16.4 (16.4–16.6)    | ×1.5        |
| Call `add(a, b)` × 10N                               | 5.38 (5.35–5.48)       | 4.28 (3.72–4.69)     | 5.32 (4.74–5.51)       | 21.6 (21.3–21.9)    | ×4.0        |
| Create and call N closures                           | 15.4 (15.3–15.6)       | 13.9 (13.3–14.8)     | 9.86 (9.34–11.1)       | 33.5 (32.0–38.2)    | ×2.2        |
| `call` + `apply` × 4N                                | 5.83 (5.52–7.20)       | 7.13 (6.67–7.56)     | 4.13 (3.88–4.84)       | 31.2 (29.7–33.1)    | ×5.4        |
| Method through an inheritance chain                  | 1.44 (1.41–1.62)       | 2.23 (2.10–2.38)     | 3.60 (3.35–4.69)       | 15.6 (15.5–15.7)    | ×11         |
| Polymorphic call, 3 classes                          | 3.18 (2.84–3.24)       | 4.27 (2.92–5.72)     | 7.41 (7.06–8.28)       | 20.6 (20.5–20.6)    | ×6.5        |
| `new Square(i)` × N                                  | 9.59 (9.19–9.94)       | 5.77 (4.80–6.73)     | 3.90 (3.65–4.35)       | 19.3 (18.3–20.8)    | ×2.0        |
| Long-string equality                                 | 0.693 (0.678–2.82)     | 0.248 (0.223–0.267)  | 0.433 (0.416–0.458)    | 0.549 (0.544–0.559) | ≈×0.8       |
| Substring search                                     | 0.0849 (0.0842–0.0951) | 0.101 (0.0920–0.112) | 0.0657 (0.0637–0.0707) | 0.191 (0.191–0.194) | ×2.3        |
| `split`/`replaceAll`                                 | 0.232 (0.231–0.233)    | 0.213 (0.210–0.219)  | 0.193 (0.184–0.210)    | 0.296 (0.292–0.313) | ≈×1.3       |
| Long `Map` keys                                      | 2.54 (2.39–2.63)       | 2.27 (2.19–2.50)     | 2.61 (2.52–2.99)       | 5.32 (5.29–5.44)    | ×2.1        |
| Global `match` with alternations over a log          | 0.420 (0.378–0.527)    | 2.23 (2.08–2.74)     | 0.303 (0.292–0.332)    | 3.08 (3.07–3.09)    | ×7.3        |
| `replaceAll`/`replace`/`split` with many matches     | 8.27 (7.94–8.58)       | 8.12 (6.86–8.85)     | 8.44 (7.83–9.13)       | 86.3 (85.9–86.8)    | ×10         |
| Typed array `fill`                                   | 0.535 (0.519–0.541)    | 0.600 (0.594–0.606)  | 0.603 (0.556–0.696)    | 0.529 (0.522–0.535) | ≈×1.0       |
| Typed array `copyWithin`/`set`                       | 1.64 (1.62–1.65)       | 1.70 (1.66–1.74)     | 1.92 (1.65–2.11)       | 1.96 (1.89–1.98)    | ≈×1.2       |
| Typed array searches                                 | 2.66 (2.64–2.69)       | 2.86 (2.78–3.01)     | 1.29 (1.03–1.49)       | 2.87 (2.85–2.89)    | ≈×1.1       |
| Typed array loops                                    | 5.76 (5.43–5.92)       | 1.91 (1.85–2.38)     | 2.23 (2.13–2.40)       | 1.20 (1.19–1.21)    | ×0.2        |
| `sort()` of N log lines                              | 2.34 (2.33–2.36)       | 2.08 (1.81–2.43)     | 1.39 (1.33–1.55)       | 2.83 (2.83–2.85)    | ≈×1.2       |
| `sort` of N log lines with a comparator              | 1.59 (1.59–1.68)       | 1.73 (1.70–1.88)     | 1.52 (1.48–1.79)       | 3.17 (3.14–3.18)    | ×2.0        |
| `toSorted()` of N log lines                          | 1.27 (1.26–1.27)       | 1.43 (1.38–1.66)     | 0.902 (0.883–0.932)    | 4.77 (4.72–4.82)    | ×3.8        |
| `sort()` of N numbers (as strings)                   | 0.791 (0.783–0.794)    | 0.874 (0.830–1.16)   | 0.353 (0.339–0.373)    | 3.70 (3.69–3.72)    | ×4.7        |
| `sort((a, b) => a - b)` of N numbers                 | 0.619 (0.602–0.664)    | 0.767 (0.756–0.949)  | 0.526 (0.523–0.544)    | 2.05 (2.04–2.06)    | ×3.3        |
| Index-sensitive `map` → `filter` → `reduce`          | 2.64 (2.58–2.75)       | 2.76 (2.45–3.12)     | 3.10 (2.74–3.33)       | 0.920 (0.911–0.940) | ×0.3        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script              | Node, s                | Deno, s                | Bun, s                    | Nona, s                   | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------- | ---------------------- | ---------------------- | ------------------------- | ------------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`          | 0.0585 (0.0575–0.0599) | 0.0676 (0.0647–0.0712) | 0.0324 (0.0302–0.0370)    | 0.0912 (0.0905–0.0918)    | 64.6         | 59.9         | 35.3        | 32.8         | ×1.6        |
| `06_objects`        | 0.0567 (0.0547–0.0582) | 0.0563 (0.0552–0.0581) | 0.0285 (0.0267–0.0296)    | 0.0599 (0.0580–0.0613)    | 81.7         | 72.6         | 44.0        | 49.4         | ≈×1.1       |
| `07_strings`        | 0.0293 (0.0280–0.0301) | 0.0292 (0.0281–0.0299) | 0.00880 (0.00815–0.00958) | 0.0277 (0.0275–0.0279)    | 58.4         | 50.1         | 30.8        | 13.8         | ≈×0.9       |
| `08_numeric`        | 0.0632 (0.0616–0.0641) | 0.0627 (0.0625–0.0641) | 0.0400 (0.0390–0.0437)    | 0.206 (0.206–0.207)       | 58.1         | 51.6         | 33.0        | 10.5         | ×3.3        |
| `09_gc`             | 0.0329 (0.0320–0.0345) | 0.0335 (0.0321–0.0346) | 0.0166 (0.0158–0.0169)    | 0.0413 (0.0413–0.0414)    | 56.4         | 50.2         | 37.6        | 12.5         | ≈×1.3       |
| `10_async`          | 1.12 (1.11–1.12)       | 2.16 (2.16–2.17)       | 1.08 (1.07–1.08)          | 1.14 (1.14–1.14)          | 74.3         | 79.8         | 35.8        | 77.7         | ≈×1.0       |
| `11_json`           | 0.0580 (0.0572–0.0592) | 0.0558 (0.0546–0.0572) | 0.0261 (0.0251–0.0269)    | 0.0593 (0.0591–0.0601)    | 80.4         | 69.7         | 46.3        | 50.8         | ≈×1.0       |
| `12_fs`             | 0.0331 (0.0327–0.0337) | 0.0595 (0.0557–0.0617) | 0.0123 (0.0117–0.0127)    | 0.0407 (0.0404–0.0420)    | 70.5         | 79.7         | 36.8        | 53.6         | ≈×1.2       |
| `13_typed`          | 0.0335 (0.0325–0.0350) | 0.0348 (0.0338–0.0359) | 0.0164 (0.0161–0.0166)    | 0.0200 (0.0199–0.0204)    | 71.0         | 64.5         | 44.6        | 20.4         | ×0.6        |
| `14_calls`          | 0.0495 (0.0490–0.0507) | 0.0503 (0.0492–0.0525) | 0.0243 (0.0233–0.0257)    | 0.0984 (0.0945–0.105)     | 76.5         | 68.8         | 40.5        | 103          | ×2.0        |
| `15_classes`        | 0.0348 (0.0333–0.0362) | 0.0372 (0.0369–0.0393) | 0.0207 (0.0193–0.0232)    | 0.0604 (0.0592–0.0623)    | 63.9         | 54.6         | 38.4        | 26.5         | ×1.7        |
| `16_string_scan`    | 0.0456 (0.0447–0.0475) | 0.0445 (0.0436–0.0461) | 0.0227 (0.0225–0.0233)    | 0.114 (0.113–0.115)       | 75.1         | 67.0         | 44.3        | 51.5         | ×2.5        |
| `17_typed_arrays`   | 0.0338 (0.0331–0.0365) | 0.0336 (0.0326–0.0347) | 0.0127 (0.0116–0.0136)    | 0.0110 (0.0108–0.0111)    | 59.2         | 52.6         | 29.0        | 7.88         | ×0.3        |
| `18_sort`           | 0.0319 (0.0297–0.0328) | 0.0374 (0.0332–0.0386) | 0.0106 (0.0102–0.0108)    | 0.0219 (0.0219–0.0221)    | 56.9         | 48.1         | 26.1        | 12.7         | ≈×0.7       |
| `19_array_pipeline` | 0.0285 (0.0257–0.0302) | 0.0326 (0.0312–0.0339) | 0.00875 (0.00813–0.0102)  | 0.00705 (0.00692–0.00717) | 58.3         | 51.5         | 26.1        | 8.42         | ×0.2        |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node                      | Deno                      | Bun                       | Nona                      | Nona / Node |
| ----------------------------------------------------- | ------------------------- | ------------------------- | ------------------------- | ------------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 53.9 (53.5–54.8)          | 52.9 (52.3–53.7)          | 61.0 (59.1–61.9)          | 430 (427–437)             | ×8.0        |
| acorn: 10 more parses                                 | 158 (157–159)             | 136 (135–139)             | 176 (173–178)             | 2 982 (2 970–2 991)       | ×19         |
| JSON: `stringify` 100 000 records (20 MB)             | 125 (105–148)             | 106 (106–107)             | 49.3 (48.9–50.4)          | 210 (206–214)             | ×1.7        |
| JSON: read the 20 MB file                             | 31.7 (31.6–32.0)          | 61.8 (61.1–62.4)          | 15.7 (15.6–16.1)          | 74.3 (71.8–75.8)          | ×2.3        |
| JSON: `parse` 20 MB                                   | 134 (132–136)             | 116 (115–117)             | 53.5 (53.1–67.0)          | 218 (216–219)             | ×1.6        |
| JSON: `stringify(…, null, 2)`                         | 131 (131–132)             | 139 (137–140)             | 55.0 (54.3–55.9)          | 229 (228–231)             | ×1.7        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 46.7 (46.3–47.5)          | —                         | 53.6 (52.7–55.0)          | 274 (273–275)             | ×5.9        |
| lodash: chunk/sumBy/countBy/pick                      | 46.3 (45.7–46.6)          | —                         | 36.4 (35.8–37.0)          | 942 (939–943)             | ×20         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 62.5 (61.2–63.3)          | —                         | 73.3 (73.0–73.9)          | 587 (584–589)             | ×9.4        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 48.4 (46.8–49.3)          | —                         | 63.1 (59.2–64.9)          | 416 (410–417)             | ×8.6        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 3.92 (3.88–3.93)          | 5.09 (4.55–5.15)          | 5.84 (5.62–6.17)          | 41.6 (41.1–42.2)          | ×11         |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 18.0 (17.7–18.3)          | 8.85 (8.72–9.34)          | 17.2 (16.5–17.4)          | 15.0 (14.9–15.2)          | ≈×0.8       |
| log-scan: capturing `exec` loop over 200 000 lines    | 31.5 (30.5–32.0)          | 17.7 (17.1–17.7)          | 15.9 (15.7–16.4)          | 151 (150–152)             | ×4.8        |
| log-scan: `split` + `indexOf`/`includes` filters      | 20.0 (19.5–20.8)          | 28.1 (27.8–28.2)          | 20.9 (20.2–21.8)          | 44.3 (43.5–44.9)          | ×2.2        |
| log-scan: default `sort` of 50 000 strings (#388)     | 23.0 (22.6–23.2)          | 22.7 (22.7–23.0)          | 20.3 (19.9–20.7)          | 39.5 (39.4–39.8)          | ×1.7        |
| log-scan: `slice` keys into a `Map`                   | 22.0 (21.0–22.9)          | 15.0 (15.0–15.7)          | 12.6 (12.4–13.1)          | 34.4 (34.4–34.4)          | ×1.6        |
| marked 12.0.2: first render                           | 28.0 (27.8–28.4)          | 17.3 (16.9–20.1)          | 15.6 (14.7–16.0)          | 295 (294–295)             | ×11         |
| marked: 5 more renders                                | 26.1 (26.0–26.2)          | 28.1 (27.2–29.6)          | 30.5 (29.7–31.1)          | 1 428 (1 426–1 430)       | ×55         |
| Prettier 3.6.2: first format of 2 000 lines           | 186 (186–191)             | 177 (175–180)             | 247 (246–249)             | 930 (909–942)             | ×5.0        |
| Prettier: 3 more formats                              | 312 (308–315)             | 292 (287–296)             | 332 (325–333)             | 2 790 (2 761–2 820)       | ×8.9        |
| sales-summary: ms                                     | 27.9 (25.5–28.3)          | 28.5 (28.3–29.4)          | 18.9 (17.4–21.0)          | 38.9 (38.8–38.9)          | ≈×1.4       |
| sales-summary: rows                                   | 200 000 (200 000–200 000) | 200 000 (200 000–200 000) | 200 000 (200 000–200 000) | 200 000 (200 000–200 000) | ≈×1.0       |

Whole scripts, wall time (s) and peak RSS (MB):

| Script          | Node, s                | Deno, s                | Bun, s                 | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| --------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`         | 0.249 (0.248–0.250)    | 0.233 (0.231–0.241)    | 0.251 (0.248–0.257)    | 3.45 (3.43–3.46)       | 129          | 126          | 98.1        | 74.2         | ×14         |
| `json-big`      | 0.605 (0.600–0.610)    | 0.617 (0.615–0.621)    | 0.271 (0.267–0.280)    | 1.83 (1.80–1.86)       | 446          | 406          | 306         | 397          | ×3.0        |
| `lodash`        | 0.277 (0.275–0.280)    | —                      | 0.271 (0.268–0.276)    | 2.31 (2.31–2.32)       | 139          | —            | 132         | 146          | ×8.4        |
| `log-scan`      | 0.270 (0.266–0.270)    | 0.286 (0.283–0.288)    | 0.167 (0.165–0.171)    | 0.588 (0.584–0.592)    | 233          | 212          | 153         | 193          | ×2.2        |
| `marked`        | 0.0840 (0.0833–0.0842) | 0.0787 (0.0766–0.0805) | 0.0551 (0.0542–0.0561) | 1.74 (1.74–1.75)       | 71.2         | 63.5         | 52.6        | 39.5         | ×21         |
| `prettier`      | 0.560 (0.553–0.564)    | 0.520 (0.513–0.528)    | 0.603 (0.597–0.617)    | 3.74 (3.71–3.75)       | 206          | 185          | 141         | 137          | ×6.7        |
| `sales-summary` | 0.0512 (0.0503–0.0537) | 0.0573 (0.0550–0.0607) | 0.0267 (0.0246–0.0273) | 0.0438 (0.0437–0.0439) | 56.4         | 50.3         | 37.2        | 15.7         | ≈×0.9       |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 69.3           | 63.9           | 84.8          | 327            | 25.3            | 19.0            | 32.4           | 336             | ×13                | ×4.7              |
| Richards (100)               | 91.8           | 105            | 93.2          | 1 496          | 79.5            | 84.3            | 79.7           | 1 476           | ×19                | ×16               |
| Json (100)                   | 49.9           | 48.8           | 65.2          | 435            | 33.3            | 32.6            | 24.3           | 432             | ×13                | ×8.7              |
| CD (250)                     | 102            | 100            | 102           | 638            | 59.3            | 58.3            | 59.0           | 638             | ×11                | ×6.2              |
| Havlak (1500)                | 151            | 148            | 191           | 2 878          | 77.5            | 77.0            | 135            | 2 759           | ×36                | ×19               |
| Bounce (1500)                | 39.0           | 37.2           | 34.4          | 578            | 30.5            | 30.3            | 27.1           | 574             | ×19                | ×15               |
| List (1500)                  | 38.0           | 37.0           | 44.8          | 226            | 32.3            | 31.7            | 32.2           | 225             | ×7.0               | ×5.9              |
| Mandelbrot (500)             | 35.9           | 32.6           | 33.1          | 81.6           | 30.9            | 30.9            | 31.0           | 81.5            | ×2.6               | ×2.3              |
| NBody (250000)               | 22.4           | 20.5           | 36.0          | 798            | 15.1            | 15.6            | 22.2           | 487             | ×32                | ×36               |
| Permute (1000)               | 31.5           | 32.9           | 39.9          | 406            | 29.5            | 29.3            | 32.0           | 408             | ×14                | ×13               |
| Queens (1000)                | 28.3           | 34.0           | 28.0          | 298            | 25.0            | 24.9            | 20.8           | 271             | ×11                | ×11               |
| Sieve (3000)                 | 59.8           | 65.6           | 52.8          | 571            | 45.5            | 45.3            | 47.8           | 563             | ×12                | ×9.5              |
| Storage (1000)               | 72.4           | 66.2           | 74.9          | 890            | 48.7            | 50.0            | 64.8           | 888             | ×18                | ×12               |
| Towers (600)                 | 36.5           | 38.4           | 36.8          | 336            | 34.5            | 34.3            | 22.8           | 333             | ×9.6               | ×9.2              |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 69.3   | 37.8   | 31.9   | 35.6   | 25.3   | 16.9   | 327    | 319    | 319    | 337    | 329    | 336    |
| Richards  | 91.8   | 80.1   | 79.6   | 79.7   | 79.0   | 79.8   | 1 496  | 1 486  | 1 485  | 1 486  | 1 480  | 1 476  |
| Json      | 49.9   | 35.0   | 34.3   | 36.8   | 33.3   | 33.3   | 435    | 431    | 430    | 432    | 431    | 432    |
| Havlak    | 151    | 83.4   | 83.3   | 82.2   | 76.5   | 80.7   | 2 878  | 2 833  | 2 976  | 2 764  | 2 694  | 2 945  |
| NBody     | 22.4   | 15.1   | 15.5   | 15.0   | 15.2   | 15.4   | 798    | 489    | 487    | 488    | 486    | 487    |

The suite compiles to one 10.1 MB executable in 6.00 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.260 (0.259–0.263)    | 0.250 (0.248–0.253)    | 0.165 (0.161–0.168)    | 1.94 (1.93–1.98)    | 329          | 138          | 69.3        | 92.9         | ×7.5        |
| fannkuch-redux (N=10)                    | 0.319 (0.318–0.320)    | 0.319 (0.318–0.321)    | 0.236 (0.234–0.237)    | 1.66 (1.66–1.66)    | 53.8         | 50.8         | 31.2        | 5.52         | ×5.2        |
| fasta (N=1000000)                        | 0.287 (0.283–0.288)    | 0.305 (0.298–0.308)    | 0.276 (0.273–0.279)    | 0.700 (0.698–0.701) | 87.6         | 84.8         | 60.1        | 29.7         | ×2.4        |
| k-nucleotide (INPUT=fasta 250 000)       | 0.809 (0.806–0.813)    | 0.843 (0.837–0.847)    | 0.598 (0.596–0.600)    | 10.1 (9.86–10.1)    | 125          | 117          | 104         | 92.1         | ×12         |
| mandelbrot (N=2000)                      | 0.249 (0.247–0.250)    | 0.255 (0.253–0.260)    | 0.244 (0.244–0.245)    | 0.977 (0.977–0.977) | 56.0         | 54.4         | 33.8        | 8.76         | ×3.9        |
| n-body (N=1000000)                       | 0.0909 (0.0900–0.0926) | 0.0987 (0.0975–0.105)  | 0.0965 (0.0963–0.0976) | 3.16 (3.16–3.16)    | 56.1         | 54.0         | 30.7        | 12.8         | ×35         |
| spectral-norm (N=2000)                   | 0.956 (0.953–0.960)    | 0.906 (0.900–0.911)    | 0.297 (0.296–0.300)    | 2.95 (2.94–2.95)    | 55.6         | 54.2         | 28.7        | 5.55         | ×3.1        |
| reverse-complement (INPUT=fasta 250 000) | 0.0562 (0.0548–0.0577) | 0.0730 (0.0695–0.0755) | 0.0415 (0.0399–0.0435) | 0.891 (0.888–0.895) | 76.6         | 74.7         | 53.9        | 205          | ×16         |
| regex-redux (INPUT=fasta 250 000)        | 0.140 (0.140–0.142)    | 0.131 (0.130–0.132)    | 0.0471 (0.0466–0.0484) | 6.36 (6.35–6.38)    | 103          | 98.6         | 47.2        | 293          | ×45         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                       | Nona: top routines                                                                                                  |
| --------------------------------- | -------------- | -------------- | ---------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `01_hello` (SCALE 0.01)           | 116            | 1.15           | ×0.0                         | property access 36%, other runtime 42%, strings: hash 6%, allocation 5%              | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.findOwnProperty` 6%, `rt.propKeyHash` 5%      |
| `07_strings` (SCALE 0.01)         | 112            | 30.8           | ×-7.1                        | RegExp engine (JS) 29%, other runtime 33%, string builtins (other) 6%, allocation 3% | `js.regexpVm.fn.50` 11%, `js.regexpVm.fn.47` 9%, `rt.elementGet` 8%, `rt.readPropertyCached` 4%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 243            | 48.4           | ×0.4                         | compiled program 27%, allocation 13%, other runtime 37%, gc: sweep 8%                | `js.main` 27%, `rt.allocRaw` 8%, `rt.readPropertyCached` 8%, `rt.sweepChunk` 7%, `rt.icGet` 7%                      |
| `14_calls` (SCALE 0.01)           | 295            | 83.5           | ×0.5                         | compiled program 30%, other runtime 44%, property access 7%, allocation 5%           | `js.main` 28%, `rt.readPropertyCached` 15%, `rt.Math.round.fn.code` 9%, `rt.propIndexProbe` 4%, `rt.alloc` 4%       |
| `15_classes` (SCALE 0.01)         | 292            | 82.7           | ×0.5                         | compiled program 39%, other runtime 47%, property access 6%, allocation 2%           | `js.main` 32%, `rt.readPropertyCached` 10%, `rt.icMethod` 10%, `rt.Math.round.fn.code` 7%, `rt.icGet` 6%            |
| `awfy/awfy NBody` (SCALE 0.01)    | 299            | 113            | ×0.6                         | compiled program 21%, other runtime 58%, strings: compare 6%, property access 11%    | `js.fn.433` 19%, `rt.icGet` 15%, `rt.shapeLookup` 11%, `rt.namedSetFast` 6%, `rt.compareStrings` 6%                 |
| `awfy/awfy Richards` (SCALE 0.01) | 491            | 231            | ×0.6                         | other runtime 48%, compiled program 31%, calls 13%, string builtins (other) 2%       | `rt.icGet` 24%, `js.fn.506` 8%, `rt.shapeLookup` 6%, `rt.icMethod` 6%, `rt.icSet` 5%                                |
| `game/n-body N=1000` (SCALE 1)    | 170            | 47.0           | ≈×0.8                        | compiled program 20%, other runtime 56%, strings: compare 6%, property access 12%    | `js.fn.2` 20%, `rt.icGet` 13%, `rt.shapeLookup` 11%, `rt.compareStrings` 6%, `rt.namedSetFast` 6%                   |

### Release HTTP server (v0.39.0)

Each generator verified equivalent workloads before measuring throughput. A warm-up preceded five three-second runs per cell. Server and client occupied separate pinned vCPUs. The results include median throughput, min–max spread, p99 latency and peak RSS.

#### load

machine: Linux 7.0.0-1018-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: 117b305; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 75.7k (73.1k–76.8k)             | 84.0k (82.2k–85.8k)          | ×1.11       | 0.027 / 0.022       | 92 / 19             |
| json      | 72.3k (71.9k–73.4k)             | 77.6k (76.8k–77.9k)          | ×1.07       | 0.029 / 0.023       | 92 / 19             |
| headers   | 65.9k (65.3k–66.0k)             | 71.6k (70.8k–72.2k)          | ×1.09       | 0.030 / 0.026       | 81 / 25             |
| close     | 14.4k (14.4k–14.4k)             | 14.3k (14.3k–14.3k)          | ×0.99       | 0.038 / 0.050       | 147 / 19            |
| upload16k | 49.8k (48.7k–50.4k)             | 50.0k (50.0k–50.3k)          | ×1.00       | 0.036 / 0.037       | 95 / 19             |
| big64k    | 28.1k (27.6k–28.8k)             | 34.3k (32.7k–34.8k)          | ×1.22       | 0.117 / 0.051       | 95 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 121.8k (120.4k–122.0k)          | 159.7k (159.3k–160.2k)       | ×1.31       | 0.393 / 0.390       | 95 / 19             |
| json      | 117.2k (116.5k–118.1k)          | 132.9k (132.4k–133.1k)       | ×1.13       | 0.405 / 0.563       | 97 / 19             |
| headers   | 94.3k (93.3k–94.8k)             | 121.4k (120.5k–121.8k)       | ×1.29       | 0.465 / 0.615       | 94 / 25             |
| close     | 48.5k (48.2k–48.5k)             | 48.7k (48.3k–49.2k)          | ×1.00       | 0.786 / 0.716       | 154 / 19            |
| upload16k | 84.8k (79.9k–92.2k)             | 85.6k (76.9k–87.9k)          | ×1.01       | 0.777 / 0.757       | 112 / 19            |
| big64k    | 40.9k (37.4k–42.2k)             | 64.4k (64.3k–64.7k)          | ×1.57       | 0.975 / 0.972       | 143 / 19            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 118.0k (115.4k–118.9k)          | 160.5k (159.9k–161.8k)       | ×1.36       | 2.484 / 2.096       | 140 / 20            |
| json      | 111.5k (107.9k–114.0k)          | 134.5k (134.1k–136.0k)       | ×1.21       | 2.627 / 2.353       | 135 / 20            |
| headers   | 88.7k (87.2k–89.2k)             | 119.5k (118.1k–119.8k)       | ×1.35       | 3.200 / 2.611       | 137 / 27            |
| close     | 50.2k (50.0k–50.7k)             | 50.4k (50.3k–51.2k)          | ×1.00       | 4.140 / 3.122       | 157 / 20            |
| upload16k | 69.0k (60.5k–71.5k)             | 75.7k (74.4k–78.5k)          | ×1.10       | 10.345 / 3.570      | 197 / 20            |
| big64k    | 40.2k (38.7k–41.4k)             | 63.4k (63.3k–65.4k)          | ×1.58       | 7.184 / 4.722       | 164 / 20            |

#### wrk

machine: Linux 7.0.0-1018-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: 117b305; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 24.9k (23.8k–25.0k)             | 25.7k (25.6k–25.8k)          | ×1.03       | 0.068 / 0.052       | 92 / 19             |
| json      | 24.7k (23.9k–24.9k)             | 24.9k (24.9k–24.9k)          | ×1.01       | 0.062 / 0.053       | 86 / 19             |
| headers   | 23.3k (22.7k–23.3k)             | 24.1k (24.1k–24.9k)          | ×1.04       | 0.092 / 0.063       | 84 / 25             |
| close     | 17.4k (17.2k–17.4k)             | 17.0k (16.8k–17.0k)          | ×0.98       | 0.067 / 0.249       | 149 / 19            |
| upload16k | 20.7k (20.2k–20.9k)             | 20.3k (20.2k–20.3k)          | ×0.98       | 0.082 / 0.273       | 86 / 19             |
| big64k    | 13.1k (12.7k–13.3k)             | 14.5k (14.5k–14.6k)          | ×1.11       | 0.162 / 0.085       | 90 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 114.0k (111.2k–114.2k)          | 156.5k (155.4k–157.1k)       | ×1.37       | 0.437 / 0.519       | 99 / 19             |
| json      | 109.9k (106.8k–110.3k)          | 125.2k (123.5k–126.4k)       | ×1.14       | 0.462 / 0.668       | 98 / 19             |
| headers   | 89.0k (88.1k–89.4k)             | 109.9k (109.3k–110.0k)       | ×1.23       | 0.525 / 0.816       | 92 / 25             |
| close     | 44.3k (43.6k–44.7k)             | 43.5k (43.3k–43.9k)          | ×0.98       | 0.698 / 0.86        | 149 / 19            |
| upload16k | 73.8k (70.5k–89.4k)             | 83.0k (82.9k–83.2k)          | ×1.12       | 0.95 / 0.74         | 114 / 19            |
| big64k    | 40.6k (38.9k–41.7k)             | 63.7k (63.4k–63.8k)          | ×1.57       | 1.56 / 0.97         | 141 / 19            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 108.2k (104.7k–109.1k)          | 158.4k (157.8k–158.9k)       | ×1.46       | 2.73 / 2.13         | 120 / 20            |
| json      | 103.8k (100.9k–108.3k)          | 124.4k (124.2k–126.9k)       | ×1.20       | 2.95 / 2.55         | 116 / 20            |
| headers   | 83.8k (81.2k–84.4k)             | 110.5k (109.4k–112.5k)       | ×1.32       | 3.49 / 2.89         | 112 / 27            |
| close     | 46.9k (46.3k–47.0k)             | 45.8k (45.2k–46.9k)          | ×0.98       | 4.50 / 4.91         | 156 / 20            |
| upload16k | 69.9k (65.6k–76.3k)             | 82.4k (80.4k–82.4k)          | ×1.18       | 10.26 / 3.29        | 196 / 20            |
| big64k    | 38.8k (38.0k–40.3k)             | 63.0k (62.6k–63.1k)          | ×1.62       | 8.17 / 4.73         | 160 / 20            |

## HTTP application benchmarks after deferred validation (2026-12-30)

The [hosted run](https://github.com/nona-friends/nona/actions/runs/52761746583/job/163328963928)
on [a6fab215](https://github.com/nona-friends/nona/commit/a6fab2157983818eb37c1f8aae5f0c528a7e3457)
passed all 156 combinations of 13 routes, four runtimes and three concurrency
levels. The client recorded 16,915,516 responses in 780 measured intervals
and 2,053,941 in 156 warm-ups. No interval reported a request error, payload
mismatch or retention overflow. All 156 servers signalled readiness and
exited on SIGTERM. The separate native PostgreSQL preflight passed.

### Throughput and tail latency

At concurrency 64, Nona served 8,209.14 requests/s with precomputed JSON.
Serializing each response gave 6,262.86 requests/s with direct UTF-8 output
and 6,267.58 with an intermediate string. The difference was under 0.1%
of the latter median. These five repeats establish no clear advantage for
either serialization path.

Extracting camera IDs with `slice` yielded 9,249.55 requests/s on Nona at
concurrency 64. The capturing regular expression yielded 690.33 requests/s
for the same result. The median of the five p99 latencies rose from
23.03 ms to 180.97 ms, and the median maximum timer drift rose from 6 ms
to 77 ms. The run lacks allocation and GC pause measurements, so the cause
of the delay remains open.

The PostgreSQL route at concurrency 64 served 3,564.06 requests/s on Nona,
12,463.91 on Node.js, 12,413.36 on Bun and 10,130.86 on Deno. All clients
used the runner's local PostgreSQL service. The file and promises routes
served 5,398.90 and 2,297.00 requests/s on Nona. Nona currently
[reads synchronously inside the promise executor](docs/fs.md#callbacks-and-promises).
The results include the cost of blocking the event loop.

### Timing and reproducibility

The GitHub-hosted Ubuntu x64 runner used an AMD EPYC 9V74 and Linux
7.0.0-1020-azure. Nona reported package version 0.39.0. The other runtimes
were Node.js 26.9.0, Bun 1.5.0 and Deno 2.9.10. A release candidate still
requires measurement on its exact revision.

The [driver](bench/README.md#http-application-workloads-728) recorded a
two-second warm-up and five three-second intervals for each combination.
Latency includes body assembly. Elapsed time includes buffering and draining
outstanding requests. The driver sampled server CPU, RSS and timer drift
before checking status, media type and the exact bytes of HTTP 200 bodies.
An unsuccessful status invalidates the interval without a body comparison.

Across all intervals the largest retained request count was 47,262. The
maximum body and Content-Type counts were 1,041,104,089 and 1,323,336 bytes
respectively. These separate maxima describe logical data. The client also
needs memory for objects and temporary buffers. Client pressure and the
closed-loop request schedule can affect throughput and latency. The earlier
runs below used different timing protocols and cannot establish a speedup.

The [raw archive](https://github.com/nona-friends/nona/actions/runs/52761746583/artifacts/18255201014)
contains `work/release-benchmark/http-application/samples.jsonl`, reports,
source hashes, logs and machine details. It is 111,431,326 bytes with
SHA-256 `19a84febbca6e10dd058443a3e3547ebc9826b18bd5f4a5e1216f3a6d518ded9`.

### Results by runtime

Each cell gives the median, minimum and maximum in brackets, and
interquartile range over five measured intervals. Latencies are per-interval
percentiles in milliseconds. Peak RSS is the Linux server process high-water
mark in KiB, including startup and warm-up. CPU is a percentage of one CPU.
Drift measures the maximum delay of a 20 ms timer. Tail latency remains
an observation.

<details>
<summary>Nona · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                    | p50                            | p95                            | p99                               | p99.9                             | Peak RSS                                   | CPU %                            | Max drift (ms)                 |
| ----------- | ----------- | -------- | ---------------------------------------- | ------------------------------ | ------------------------------ | --------------------------------- | --------------------------------- | ------------------------------------------ | -------------------------------- | ------------------------------ |
| static      | 1           | ok (5/5) | 7759.79 [7115.31–7839.61] · IQR 164.55   | 0.12 [0.12–0.13] · IQR 0.00    | 0.14 [0.14–0.15] · IQR 0.00    | 0.15 [0.15–0.22] · IQR 0.01       | 0.96 [0.94–2.36] · IQR 0.02       | 18780.00 [18720.00–18812.00] · IQR 56.00   | 43.66 [41.00–44.00] · IQR 1.00   | 1.00 [1.00–1.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 11876.36 [11767.84–11938.42] · IQR 40.23 | 1.25 [1.24–1.26] · IQR 0.00    | 2.49 [2.48–2.50] · IQR 0.01    | 2.54 [2.53–2.58] · IQR 0.01       | 4.07 [2.89–5.04] · IQR 1.48       | 18852.00 [18796.00–18884.00] · IQR 36.00   | 64.99 [64.32–65.32] · IQR 0.33   | 1.00 [1.00–1.00] · IQR 0.00    |
| static      | 64          | ok (5/5) | 11816.55 [11767.47–11869.55] · IQR 49.89 | 5.28 [5.27–5.29] · IQR 0.01    | 6.79 [6.75–6.85] · IQR 0.03    | 10.57 [10.53–10.59] · IQR 0.02    | 16.40 [15.49–18.73] · IQR 1.29    | 18984.00 [18904.00–19068.00] · IQR 64.00   | 64.62 [64.30–64.97] · IQR 0.01   | 1.00 [1.00–2.00] · IQR 0.00    |
| precomputed | 1           | ok (5/5) | 5943.39 [5575.35–6078.69] · IQR 72.61    | 0.14 [0.13–0.15] · IQR 0.00    | 0.16 [0.16–0.18] · IQR 0.00    | 0.30 [0.28–0.31] · IQR 0.01       | 6.81 [6.46–7.99] · IQR 0.39       | 18760.00 [18704.00–18796.00] · IQR 56.00   | 36.67 [34.66–37.66] · IQR 0.33   | 1.00 [1.00–2.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 7517.68 [7274.25–8108.87] · IQR 361.04   | 1.46 [1.44–1.62] · IQR 0.07    | 5.81 [5.04–6.85] · IQR 1.39    | 11.28 [10.52–11.66] · IQR 0.31    | 16.54 [16.13–17.07] · IQR 0.55    | 18820.00 [18764.00–18852.00] · IQR 36.00   | 47.99 [46.66–51.65] · IQR 2.33   | 1.00 [1.00–2.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 8209.14 [8164.80–8365.33] · IQR 185.56   | 6.06 [6.01–6.25] · IQR 0.06    | 17.24 [16.56–17.52] · IQR 0.67 | 20.24 [20.14–20.87] · IQR 0.30    | 26.37 [25.97–27.64] · IQR 0.53    | 18976.00 [18900.00–19060.00] · IQR 68.00   | 51.96 [51.63–52.63] · IQR 0.26   | 1.00 [1.00–1.00] · IQR 0.00    |
| serialize   | 1           | ok (5/5) | 4402.64 [4278.77–4467.21] · IQR 98.23    | 0.19 [0.19–0.20] · IQR 0.00    | 0.22 [0.22–0.23] · IQR 0.00    | 0.76 [0.71–0.77] · IQR 0.04       | 6.74 [6.31–7.37] · IQR 0.80       | 18660.00 [18612.00–18696.00] · IQR 56.00   | 53.66 [52.00–54.00] · IQR 0.67   | 1.00 [1.00–2.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 5803.07 [5666.99–5843.19] · IQR 59.79    | 2.17 [2.14–2.21] · IQR 0.01    | 6.37 [5.94–6.91] · IQR 0.36    | 11.55 [11.08–12.46] · IQR 0.66    | 16.21 [14.72–16.55] · IQR 0.26    | 18744.00 [18696.00–18776.00] · IQR 40.00   | 85.28 [84.27–86.60] · IQR 1.00   | 3.00 [2.00–3.00] · IQR 0.00    |
| serialize   | 64          | ok (5/5) | 6262.86 [6162.50–6290.94] · IQR 61.47    | 9.08 [9.04–9.42] · IQR 0.34    | 22.17 [21.69–22.65] · IQR 0.53 | 27.59 [26.58–29.33] · IQR 0.31    | 32.42 [31.69–35.38] · IQR 1.43    | 18956.00 [18884.00–19036.00] · IQR 72.00   | 91.39 [91.06–91.72] · IQR 0.08   | 9.00 [9.00–10.00] · IQR 0.00   |
| generic     | 1           | ok (5/5) | 4395.14 [4344.92–4455.70] · IQR 67.43    | 0.19 [0.19–0.20] · IQR 0.00    | 0.22 [0.22–0.23] · IQR 0.01    | 0.64 [0.63–0.65] · IQR 0.01       | 7.08 [6.58–7.54] · IQR 0.37       | 17256.00 [17196.00–17288.00] · IQR 56.00   | 54.66 [53.66–55.00] · IQR 1.01   | 1.00 [1.00–1.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 5750.12 [5694.06–5981.99] · IQR 69.28    | 2.09 [2.09–2.13] · IQR 0.01    | 6.92 [5.45–7.20] · IQR 0.58    | 11.60 [11.11–12.70] · IQR 0.66    | 15.74 [15.08–16.08] · IQR 0.16    | 17372.00 [17308.00–17404.00] · IQR 40.00   | 83.94 [83.61–87.61] · IQR 0.01   | 3.00 [3.00–3.00] · IQR 0.00    |
| generic     | 64          | ok (5/5) | 6267.58 [6197.56–6377.01] · IQR 122.92   | 9.21 [9.14–9.26] · IQR 0.07    | 21.89 [21.50–22.54] · IQR 0.65 | 28.81 [27.65–30.58] · IQR 1.70    | 33.55 [30.98–36.15] · IQR 1.52    | 17528.00 [17444.00–17680.00] · IQR 128.00  | 90.68 [90.40–92.05] · IQR 1.33   | 9.00 [9.00–10.00] · IQR 1.00   |
| parse       | 1           | ok (5/5) | 3596.86 [3526.09–3683.70] · IQR 93.46    | 0.25 [0.24–0.25] · IQR 0.00    | 0.28 [0.27–0.29] · IQR 0.01    | 0.68 [0.67–0.70] · IQR 0.01       | 6.43 [6.12–6.98] · IQR 0.31       | 19428.00 [19364.00–19468.00] · IQR 60.00   | 64.66 [63.66–65.99] · IQR 1.25   | 1.00 [1.00–1.00] · IQR 0.00    |
| parse       | 16          | ok (5/5) | 4389.08 [4312.25–4465.69] · IQR 69.67    | 3.03 [3.02–3.06] · IQR 0.01    | 6.51 [6.47–6.82] · IQR 0.03    | 11.86 [10.78–12.47] · IQR 0.43    | 14.33 [13.83–15.55] · IQR 0.75    | 19636.00 [19396.00–19668.00] · IQR 60.00   | 94.23 [92.57–95.19] · IQR 1.02   | 4.00 [3.00–5.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 4577.03 [4568.20–4611.52] · IQR 26.39    | 13.23 [13.19–13.41] · IQR 0.05 | 23.17 [22.66–23.91] · IQR 0.60 | 27.34 [26.77–28.54] · IQR 1.04    | 35.00 [32.45–36.27] · IQR 1.13    | 19732.00 [19636.00–20088.00] · IQR 344.00  | 99.90 [99.58–99.92] · IQR 0.33   | 13.00 [11.00–14.00] · IQR 2.00 |
| transform   | 1           | ok (5/5) | 4591.62 [4442.55–4639.72] · IQR 74.18    | 0.19 [0.19–0.19] · IQR 0.00    | 0.22 [0.22–0.22] · IQR 0.00    | 0.63 [0.62–0.64] · IQR 0.00       | 6.21 [6.09–7.98] · IQR 0.09       | 19620.00 [19548.00–19652.00] · IQR 56.00   | 56.66 [55.00–57.33] · IQR 1.00   | 1.00 [1.00–1.00] · IQR 0.00    |
| transform   | 16          | ok (5/5) | 6221.48 [6119.90–6269.78] · IQR 86.66    | 2.09 [2.09–2.13] · IQR 0.00    | 4.67 [4.60–5.20] · IQR 0.20    | 10.62 [10.18–11.02] · IQR 0.43    | 14.82 [12.37–16.31] · IQR 1.07    | 19772.00 [19676.00–19812.00] · IQR 44.00   | 89.94 [88.58–91.92] · IQR 1.34   | 3.00 [2.00–3.00] · IQR 1.00    |
| transform   | 64          | ok (5/5) | 6463.26 [6425.66–6483.50] · IQR 13.13    | 9.17 [9.14–9.18] · IQR 0.02    | 20.47 [19.96–20.86] · IQR 0.60 | 26.71 [25.50–27.71] · IQR 1.71    | 30.93 [30.21–32.85] · IQR 1.01    | 20060.00 [19840.00–20148.00] · IQR 164.00  | 93.15 [92.65–93.78] · IQR 0.70   | 9.00 [8.00–9.00] · IQR 0.00    |
| slice       | 1           | ok (5/5) | 5516.65 [5515.39–5581.41] · IQR 32.13    | 0.16 [0.16–0.16] · IQR 0.00    | 0.18 [0.18–0.19] · IQR 0.00    | 0.30 [0.28–0.33] · IQR 0.02       | 3.63 [3.51–4.51] · IQR 0.35       | 21024.00 [20972.00–21060.00] · IQR 60.00   | 53.66 [53.31–54.00] · IQR 0.33   | 1.00 [1.00–1.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 9106.71 [9059.42–9117.08] · IQR 47.89    | 1.48 [1.48–1.48] · IQR 0.00    | 2.98 [2.97–2.98] · IQR 0.00    | 7.94 [7.69–8.02] · IQR 0.29       | 13.46 [12.72–14.17] · IQR 0.60    | 21128.00 [21076.00–21160.00] · IQR 36.00   | 91.95 [91.28–92.28] · IQR 0.32   | 2.00 [2.00–3.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 9249.55 [9233.62–9364.40] · IQR 60.70    | 6.23 [6.22–6.24] · IQR 0.01    | 12.44 [12.33–12.82] · IQR 0.39 | 23.03 [20.45–23.71] · IQR 2.93    | 28.12 [27.53–30.87] · IQR 0.56    | 21312.00 [21244.00–21404.00] · IQR 72.00   | 93.11 [92.79–93.86] · IQR 1.00   | 6.00 [6.00–7.00] · IQR 0.00    |
| regexp      | 1           | ok (5/5) | 663.41 [658.44–664.17] · IQR 4.80        | 1.45 [1.45–1.45] · IQR 0.00    | 1.92 [1.91–1.93] · IQR 0.00    | 1.97 [1.95–2.24] · IQR 0.06       | 6.00 [4.54–7.28] · IQR 0.30       | 18096.00 [18032.00–18132.00] · IQR 56.00   | 93.97 [93.62–93.98] · IQR 0.01   | 2.00 [2.00–2.00] · IQR 0.00    |
| regexp      | 16          | ok (5/5) | 694.90 [693.18–695.87] · IQR 1.91        | 21.33 [21.32–21.35] · IQR 0.01 | 42.81 [42.67–42.90] · IQR 0.04 | 43.14 [43.07–43.15] · IQR 0.01    | 48.74 [46.66–49.06] · IQR 0.29    | 18160.00 [18100.00–18188.00] · IQR 36.00   | 99.93 [99.92–100.07] · IQR 0.01  | 8.00 [6.00–10.00] · IQR 1.00   |
| regexp      | 64          | ok (5/5) | 690.33 [689.18–692.50] · IQR 2.98        | 90.54 [90.35–90.59] · IQR 0.12 | 96.40 [96.34–96.88] · IQR 0.41 | 180.97 [180.54–181.05] · IQR 0.20 | 186.71 [186.31–187.50] · IQR 0.80 | 18348.00 [18224.00–18432.00] · IQR 108.00  | 99.96 [99.66–99.97] · IQR 0.29   | 77.00 [77.00–86.00] · IQR 5.00 |
| url         | 1           | ok (5/5) | 4904.91 [4886.25–4934.49] · IQR 22.23    | 0.19 [0.19–0.19] · IQR 0.00    | 0.21 [0.21–0.22] · IQR 0.00    | 0.26 [0.24–0.38] · IQR 0.05       | 0.96 [0.96–1.01] · IQR 0.05       | 18668.00 [18604.00–18700.00] · IQR 56.00   | 62.33 [61.66–62.33] · IQR 0.34   | 1.00 [1.00–1.00] · IQR 0.00    |
| url         | 16          | ok (5/5) | 7186.89 [7176.36–7197.83] · IQR 6.87     | 2.00 [2.00–2.00] · IQR 0.00    | 3.99 [3.99–3.99] · IQR 0.00    | 4.72 [4.70–4.73] · IQR 0.01       | 5.97 [5.67–7.91] · IQR 0.90       | 18760.00 [18700.00–18792.00] · IQR 40.00   | 99.27 [99.26–99.60] · IQR 0.00   | 2.00 [2.00–3.00] · IQR 0.00    |
| url         | 64          | ok (5/5) | 7207.64 [7202.04–7226.22] · IQR 10.25    | 8.45 [8.44–8.45] · IQR 0.00    | 9.27 [9.25–9.38] · IQR 0.02    | 17.50 [17.48–17.52] · IQR 0.01    | 24.53 [17.66–27.67] · IQR 8.15    | 18940.00 [18860.00–19028.00] · IQR 64.00   | 99.71 [99.40–100.07] · IQR 0.02  | 8.00 [7.00–9.00] · IQR 2.00    |
| file        | 1           | ok (5/5) | 3687.18 [3665.82–3801.63] · IQR 54.24    | 0.23 [0.23–0.23] · IQR 0.00    | 0.27 [0.26–0.27] · IQR 0.00    | 0.65 [0.63–0.66] · IQR 0.01       | 7.35 [6.73–7.68] · IQR 0.29       | 17880.00 [17820.00–17912.00] · IQR 52.00   | 57.66 [57.00–58.99] · IQR 1.01   | 1.00 [1.00–2.00] · IQR 0.00    |
| file        | 16          | ok (5/5) | 4909.18 [4874.01–5041.35] · IQR 40.29    | 2.55 [2.50–2.57] · IQR 0.04    | 7.98 [6.87–8.01] · IQR 0.07    | 11.79 [11.58–12.20] · IQR 0.14    | 15.52 [15.30–16.12] · IQR 0.22    | 17916.00 [17860.00–17948.00] · IQR 36.00   | 86.58 [85.91–88.25] · IQR 0.35   | 3.00 [3.00–3.00] · IQR 0.00    |
| file        | 64          | ok (5/5) | 5398.90 [5341.10–5416.72] · IQR 16.71    | 11.10 [11.09–11.16] · IQR 0.01 | 24.52 [24.14–24.62] · IQR 0.15 | 30.50 [30.13–30.89] · IQR 0.22    | 35.80 [34.79–36.42] · IQR 1.31    | 18156.00 [18104.00–18244.00] · IQR 64.00   | 94.46 [93.65–94.64] · IQR 0.47   | 11.00 [10.00–11.00] · IQR 0.00 |
| promises    | 1           | ok (5/5) | 1917.02 [1850.74–1934.48] · IQR 26.38    | 0.44 [0.44–0.44] · IQR 0.00    | 0.80 [0.80–0.81] · IQR 0.00    | 3.09 [2.16–3.32] · IQR 0.30       | 8.12 [7.25–8.99] · IQR 0.80       | 17856.00 [17796.00–17892.00] · IQR 60.00   | 70.99 [69.32–72.33] · IQR 0.67   | 1.00 [1.00–2.00] · IQR 1.00    |
| promises    | 16          | ok (5/5) | 2271.62 [2204.07–2274.08] · IQR 17.53    | 6.06 [6.02–6.11] · IQR 0.05    | 13.21 [12.62–13.96] · IQR 0.42 | 17.85 [17.73–18.24] · IQR 0.47    | 22.90 [22.43–23.61] · IQR 0.68    | 18104.00 [18004.00–18116.00] · IQR 44.00   | 97.80 [97.43–98.14] · IQR 0.21   | 7.00 [6.00–7.00] · IQR 0.00    |
| promises    | 64          | ok (5/5) | 2297.00 [2278.65–2340.90] · IQR 4.37     | 25.40 [25.35–25.66] · IQR 0.21 | 37.21 [36.51–38.96] · IQR 0.83 | 53.34 [50.79–54.86] · IQR 0.97    | 61.35 [59.63–66.63] · IQR 1.57    | 18268.00 [18176.00–18344.00] · IQR 76.00   | 99.83 [99.67–100.17] · IQR 0.35  | 28.00 [24.00–30.00] · IQR 2.00 |
| mixed       | 1           | ok (5/5) | 959.06 [951.82–965.96] · IQR 1.64        | 0.98 [0.98–0.99] · IQR 0.00    | 1.40 [1.40–1.41] · IQR 0.00    | 1.45 [1.42–1.50] · IQR 0.03       | 6.29 [5.13–8.68] · IQR 2.11       | 18232.00 [18140.00–18240.00] · IQR 60.00   | 90.32 [89.65–90.66] · IQR 0.65   | 2.00 [1.00–2.00] · IQR 1.00    |
| mixed       | 16          | ok (5/5) | 1028.85 [1028.77–1032.13] · IQR 2.41     | 14.33 [14.32–14.35] · IQR 0.01 | 28.87 [28.86–28.88] · IQR 0.01 | 29.03 [29.01–29.03] · IQR 0.00    | 34.77 [30.43–36.41] · IQR 3.83    | 18300.00 [18224.00–18332.00] · IQR 36.00   | 100.16 [99.84–100.19] · IQR 0.30 | 15.00 [14.00–21.00] · IQR 0.00 |
| mixed       | 64          | ok (5/5) | 1028.93 [1024.03–1031.70] · IQR 1.59     | 60.56 [60.51–60.60] · IQR 0.04 | 67.06 [66.51–67.23] · IQR 0.21 | 121.05 [120.93–121.13] · IQR 0.09 | 127.56 [127.12–127.75] · IQR 0.40 | 18512.00 [18372.00–18612.00] · IQR 124.00  | 99.98 [99.64–99.99] · IQR 0.33   | 50.00 [47.00–53.00] · IQR 2.00 |
| postgres    | 1           | ok (5/5) | 2429.73 [2416.86–2447.03] · IQR 14.77    | 0.39 [0.39–0.39] · IQR 0.00    | 0.43 [0.43–0.44] · IQR 0.00    | 1.58 [1.56–1.60] · IQR 0.02       | 1.81 [1.77–1.90] · IQR 0.06       | 30940.00 [30868.00–30968.00] · IQR 60.00   | 63.33 [62.99–63.66] · IQR 0.33   | 2.00 [1.00–2.00] · IQR 0.00    |
| postgres    | 16          | ok (5/5) | 4363.82 [4346.65–4377.22] · IQR 24.71    | 3.54 [3.54–3.54] · IQR 0.00    | 5.33 [5.15–5.41] · IQR 0.08    | 5.59 [5.56–5.66] · IQR 0.03       | 6.83 [6.07–12.55] · IQR 4.84      | 48288.00 [45312.00–48340.00] · IQR 2960.00 | 99.89 [99.23–100.23] · IQR 0.01  | 2.00 [2.00–3.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 3564.06 [3542.37–3587.21] · IQR 18.96    | 17.10 [17.09–17.20] · IQR 0.01 | 31.26 [19.97–31.46] · IQR 1.82 | 33.02 [32.78–33.30] · IQR 0.16    | 33.53 [33.34–34.18] · IQR 0.36    | 100792.00 [96800.00–100792.00] · IQR 0.00  | 99.82 [99.51–100.14] · IQR 0.01  | 15.00 [12.00–17.00] · IQR 2.00 |

</details>

<details>
<summary>Node.js · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                     | p50                            | p95                            | p99                            | p99.9                          | Peak RSS                                      | CPU %                          | Max drift (ms)                 |
| ----------- | ----------- | -------- | ----------------------------------------- | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ | --------------------------------------------- | ------------------------------ | ------------------------------ |
| static      | 1           | ok (5/5) | 8531.00 [7923.93–8569.63] · IQR 42.70     | 0.11 [0.11–0.12] · IQR 0.00    | 0.13 [0.13–0.14] · IQR 0.00    | 0.14 [0.14–0.24] · IQR 0.00    | 0.67 [0.41–1.50] · IQR 0.23    | 84280.00 [83312.00–85500.00] · IQR 1184.00    | 43.33 [42.66–47.66] · IQR 0.67 | 1.00 [1.00–2.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 13067.37 [12863.46–13110.81] · IQR 21.38  | 1.13 [1.13–1.14] · IQR 0.00    | 2.26 [2.25–2.27] · IQR 0.01    | 2.34 [2.32–2.50] · IQR 0.05    | 4.69 [3.02–6.43] · IQR 0.79    | 90020.00 [88092.00–90200.00] · IQR 988.00     | 64.32 [63.66–66.32] · IQR 0.33 | 1.00 [1.00–4.00] · IQR 1.00    |
| static      | 64          | ok (5/5) | 12954.98 [12897.16–13006.12] · IQR 37.42  | 4.76 [4.76–4.80] · IQR 0.02    | 6.13 [5.92–6.27] · IQR 0.16    | 9.56 [9.54–9.65] · IQR 0.01    | 17.92 [17.00–18.88] · IQR 1.28 | 89700.00 [87900.00–89952.00] · IQR 776.00     | 62.96 [62.29–65.61] · IQR 0.36 | 1.00 [1.00–6.00] · IQR 1.00    |
| precomputed | 1           | ok (5/5) | 6155.06 [5505.03–6272.30] · IQR 266.56    | 0.13 [0.13–0.14] · IQR 0.00    | 0.16 [0.16–0.22] · IQR 0.01    | 0.29 [0.27–0.51] · IQR 0.09    | 6.97 [6.01–7.15] · IQR 0.85    | 85552.00 [81484.00–86460.00] · IQR 3644.00    | 38.33 [37.67–41.33] · IQR 0.65 | 1.00 [1.00–2.00] · IQR 1.00    |
| precomputed | 16          | ok (5/5) | 7993.88 [7605.74–8498.05] · IQR 564.29    | 1.36 [1.34–1.40] · IQR 0.02    | 5.88 [5.38–6.67] · IQR 0.84    | 11.10 [11.04–11.42] · IQR 0.25 | 15.92 [15.67–20.66] · IQR 0.41 | 88220.00 [87636.00–90704.00] · IQR 1240.00    | 52.32 [49.27–53.32] · IQR 3.23 | 1.00 [1.00–9.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 8691.69 [7868.02–8813.55] · IQR 320.78    | 5.63 [5.59–6.32] · IQR 0.02    | 17.59 [17.04–18.95] · IQR 0.61 | 21.57 [20.91–21.95] · IQR 0.52 | 27.81 [26.83–29.17] · IQR 0.85 | 89352.00 [88216.00–96956.00] · IQR 8020.00    | 54.86 [53.53–55.30] · IQR 0.57 | 1.00 [1.00–15.00] · IQR 1.00   |
| serialize   | 1           | ok (5/5) | 5398.03 [5003.06–5505.14] · IQR 58.49     | 0.15 [0.15–0.16] · IQR 0.00    | 0.18 [0.18–0.24] · IQR 0.01    | 0.32 [0.30–0.42] · IQR 0.06    | 6.63 [6.44–7.20] · IQR 0.46    | 87892.00 [84024.00–88728.00] · IQR 992.00     | 46.00 [45.33–48.66] · IQR 2.33 | 1.00 [1.00–2.00] · IQR 1.00    |
| serialize   | 16          | ok (5/5) | 9764.33 [8417.89–10210.57] · IQR 687.14   | 1.17 [1.12–1.38] · IQR 0.04    | 4.77 [3.11–5.79] · IQR 1.13    | 11.46 [11.13–12.03] · IQR 0.23 | 16.15 [14.89–16.59] · IQR 0.44 | 96264.00 [89200.00–98000.00] · IQR 988.00     | 74.94 [73.23–77.98] · IQR 3.67 | 2.00 [1.00–9.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 9943.10 [8469.87–10061.92] · IQR 312.83   | 4.45 [4.42–6.31] · IQR 0.27    | 16.83 [16.52–20.07] · IQR 0.51 | 25.42 [25.02–26.95] · IQR 0.43 | 32.08 [29.62–32.22] · IQR 0.96 | 98800.00 [98700.00–100564.00] · IQR 988.00    | 77.44 [75.59–77.93] · IQR 0.86 | 3.00 [1.00–5.00] · IQR 3.00    |
| generic     | 1           | ok (5/5) | 5434.38 [5049.47–5545.11] · IQR 247.04    | 0.15 [0.15–0.16] · IQR 0.00    | 0.18 [0.18–0.24] · IQR 0.01    | 0.31 [0.30–0.51] · IQR 0.10    | 6.71 [6.24–7.17] · IQR 0.21    | 86668.00 [82412.00–87504.00] · IQR 1148.00    | 46.33 [45.66–49.00] · IQR 1.00 | 1.00 [1.00–3.00] · IQR 1.00    |
| generic     | 16          | ok (5/5) | 9457.77 [8547.98–9802.38] · IQR 923.95    | 1.16 [1.16–1.46] · IQR 0.27    | 5.05 [4.33–5.24] · IQR 0.67    | 12.11 [11.86–12.30] · IQR 0.18 | 16.92 [15.88–17.56] · IQR 0.34 | 96016.00 [95996.00–97472.00] · IQR 728.00     | 75.65 [71.77–75.98] · IQR 2.34 | 1.00 [1.00–4.00] · IQR 1.00    |
| generic     | 64          | ok (5/5) | 9827.73 [8563.65–10068.41] · IQR 1231.62  | 4.67 [4.43–6.26] · IQR 1.71    | 16.97 [16.58–19.66] · IQR 1.03 | 25.04 [24.46–26.41] · IQR 0.92 | 31.42 [30.17–41.52] · IQR 1.06 | 93640.00 [92904.00–95412.00] · IQR 1172.00    | 76.93 [73.30–77.93] · IQR 2.54 | 2.00 [1.00–18.00] · IQR 0.00   |
| parse       | 1           | ok (5/5) | 4557.01 [4229.07–4717.09] · IQR 259.78    | 0.19 [0.19–0.20] · IQR 0.00    | 0.22 [0.22–0.28] · IQR 0.05    | 0.33 [0.33–0.45] · IQR 0.07    | 7.25 [5.98–7.66] · IQR 0.88    | 85524.00 [81364.00–86272.00] · IQR 784.00     | 58.64 [57.22–60.00] · IQR 1.00 | 2.00 [1.00–2.00] · IQR 1.00    |
| parse       | 16          | ok (5/5) | 6385.26 [6066.07–6486.79] · IQR 126.70    | 2.11 [2.10–2.20] · IQR 0.02    | 4.53 [4.42–4.86] · IQR 0.14    | 10.26 [9.41–11.41] · IQR 0.62  | 14.88 [13.94–15.34] · IQR 0.32 | 98248.00 [98248.00–98248.00] · IQR 0.00       | 91.26 [89.92–92.60] · IQR 1.00 | 2.00 [2.00–5.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 6630.86 [6202.23–6742.42] · IQR 81.83     | 8.87 [8.83–9.36] · IQR 0.07    | 18.97 [18.42–21.23] · IQR 1.53 | 26.05 [24.99–28.09] · IQR 2.81 | 31.26 [30.36–35.98] · IQR 3.20 | 116344.00 [116220.00–116344.00] · IQR 124.00  | 94.05 [93.03–95.05] · IQR 0.46 | 9.00 [8.00–21.00] · IQR 4.00   |
| transform   | 1           | ok (5/5) | 5818.48 [5519.21–5952.87] · IQR 242.53    | 0.15 [0.15–0.16] · IQR 0.00    | 0.17 [0.17–0.19] · IQR 0.01    | 0.28 [0.28–0.34] · IQR 0.01    | 6.25 [5.69–6.74] · IQR 0.47    | 87488.00 [84016.00–88364.00] · IQR 936.00     | 46.33 [45.66–51.33] · IQR 1.00 | 2.00 [1.00–3.00] · IQR 2.00    |
| transform   | 16          | ok (5/5) | 10833.58 [9937.37–11112.47] · IQR 330.87  | 1.05 [1.04–1.20] · IQR 0.03    | 3.09 [2.49–4.49] · IQR 1.57    | 10.33 [9.91–10.72] · IQR 0.67  | 15.23 [14.87–15.95] · IQR 0.81 | 90072.00 [88828.00–97436.00] · IQR 1024.00    | 76.63 [74.57–77.32] · IQR 1.16 | 1.00 [1.00–3.00] · IQR 0.00    |
| transform   | 64          | ok (5/5) | 11035.36 [9899.69–11430.17] · IQR 470.65  | 4.31 [4.21–5.28] · IQR 0.10    | 15.60 [15.19–16.76] · IQR 0.03 | 21.03 [21.01–23.57] · IQR 0.70 | 28.65 [26.30–31.39] · IQR 0.83 | 97816.00 [97080.00–99780.00] · IQR 1720.00    | 78.44 [77.60–80.60] · IQR 1.35 | 2.00 [1.00–5.00] · IQR 1.00    |
| slice       | 1           | ok (5/5) | 7165.91 [6511.63–7368.91] · IQR 147.21    | 0.12 [0.12–0.13] · IQR 0.00    | 0.15 [0.15–0.16] · IQR 0.00    | 0.24 [0.22–0.27] · IQR 0.03    | 3.99 [2.43–5.72] · IQR 0.73    | 87192.00 [82976.00–88252.00] · IQR 4332.00    | 43.67 [43.33–48.00] · IQR 1.33 | 1.00 [1.00–2.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 11409.55 [11172.86–11988.68] · IQR 123.67 | 1.19 [1.18–1.19] · IQR 0.00    | 2.38 [2.37–2.40] · IQR 0.01    | 7.09 [4.05–7.75] · IQR 0.46    | 13.52 [12.42–14.79] · IQR 1.01 | 86760.00 [85068.00–86760.00] · IQR 1040.00    | 70.99 [69.96–73.61] · IQR 2.33 | 1.00 [1.00–2.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 11720.29 [11363.01–12121.04] · IQR 492.99 | 5.02 [5.02–5.03] · IQR 0.01    | 7.81 [7.00–10.41] · IQR 2.76   | 16.94 [10.97–18.31] · IQR 6.02 | 20.91 [19.83–29.47] · IQR 0.50 | 91988.00 [86120.00–92508.00] · IQR 5876.00    | 74.29 [71.63–75.62] · IQR 2.02 | 1.00 [1.00–12.00] · IQR 2.00   |
| regexp      | 1           | ok (5/5) | 6649.76 [6018.48–6708.63] · IQR 21.46     | 0.13 [0.13–0.14] · IQR 0.00    | 0.16 [0.16–0.22] · IQR 0.00    | 0.26 [0.26–0.32] · IQR 0.01    | 4.35 [3.93–5.28] · IQR 0.56    | 85672.00 [82048.00–86804.00] · IQR 1112.00    | 48.33 [47.66–53.33] · IQR 0.33 | 1.00 [1.00–2.00] · IQR 1.00    |
| regexp      | 16          | ok (5/5) | 15290.27 [12715.01–15750.33] · IQR 296.68 | 0.98 [0.95–1.02] · IQR 0.03    | 1.57 [1.49–1.98] · IQR 0.06    | 2.91 [2.59–8.42] · IQR 0.25    | 12.02 [8.76–14.59] · IQR 0.67  | 96144.00 [95176.00–98548.00] · IQR 1760.00    | 94.32 [86.32–96.64] · IQR 1.67 | 2.00 [1.00–7.00] · IQR 1.00    |
| regexp      | 64          | ok (5/5) | 14974.18 [12795.98–15272.23] · IQR 37.52  | 3.70 [3.61–4.13] · IQR 0.23    | 7.15 [6.98–9.91] · IQR 0.19    | 14.05 [8.46–20.11] · IQR 1.99  | 24.98 [19.82–26.66] · IQR 4.25 | 98516.00 [97404.00–115452.00] · IQR 2364.00   | 94.26 [88.61–96.94] · IQR 0.66 | 2.00 [1.00–7.00] · IQR 4.00    |
| url         | 1           | ok (5/5) | 7893.05 [7295.19–7960.69] · IQR 91.95     | 0.12 [0.12–0.13] · IQR 0.00    | 0.14 [0.14–0.15] · IQR 0.00    | 0.15 [0.15–0.25] · IQR 0.00    | 0.73 [0.62–1.57] · IQR 0.30    | 84372.00 [84204.00–88660.00] · IQR 736.00     | 46.66 [46.00–50.67] · IQR 1.00 | 1.00 [0.00–2.00] · IQR 1.00    |
| url         | 16          | ok (5/5) | 12626.39 [12567.20–12639.32] · IQR 56.65  | 1.18 [1.17–1.18] · IQR 0.00    | 2.35 [2.34–2.35] · IQR 0.00    | 2.40 [2.39–2.47] · IQR 0.07    | 3.83 [3.12–4.83] · IQR 0.62    | 88644.00 [87384.00–88872.00] · IQR 1324.00    | 73.65 [73.32–75.99] · IQR 0.67 | 1.00 [1.00–3.00] · IQR 0.00    |
| url         | 64          | ok (5/5) | 12484.82 [12025.01–12558.74] · IQR 31.89  | 4.99 [4.98–5.01] · IQR 0.02    | 6.45 [5.87–6.97] · IQR 0.59    | 9.96 [9.93–9.99] · IQR 0.02    | 11.93 [10.48–16.52] · IQR 1.94 | 92888.00 [91700.00–93140.00] · IQR 692.00     | 72.29 [69.29–74.63] · IQR 0.02 | 1.00 [1.00–10.00] · IQR 2.00   |
| file        | 1           | ok (5/5) | 4391.84 [4094.09–4404.41] · IQR 102.61    | 0.20 [0.20–0.21] · IQR 0.00    | 0.22 [0.22–0.24] · IQR 0.01    | 0.53 [0.52–0.62] · IQR 0.03    | 7.14 [6.87–8.03] · IQR 0.34    | 96380.00 [95072.00–97004.00] · IQR 684.00     | 53.66 [53.26–57.33] · IQR 1.67 | 2.00 [1.00–3.00] · IQR 1.00    |
| file        | 16          | ok (5/5) | 8246.03 [7714.81–8414.57] · IQR 444.62    | 1.45 [1.42–1.50] · IQR 0.05    | 5.95 [5.19–6.21] · IQR 0.90    | 12.29 [11.77–13.02] · IQR 0.90 | 17.12 [15.98–19.18] · IQR 0.66 | 100104.00 [99160.00–112656.00] · IQR 13152.00 | 78.31 [74.64–78.97] · IQR 1.35 | 1.00 [1.00–5.00] · IQR 2.00    |
| file        | 64          | ok (5/5) | 9001.72 [8088.68–9106.43] · IQR 471.14    | 5.51 [5.48–5.76] · IQR 0.01    | 19.19 [18.72–20.63] · IQR 1.24 | 24.47 [23.96–26.42] · IQR 0.56 | 30.01 [28.41–31.17] · IQR 0.80 | 127476.00 [127476.00–127476.00] · IQR 0.00    | 81.56 [78.25–82.48] · IQR 0.96 | 3.00 [3.00–9.00] · IQR 5.00    |
| promises    | 1           | ok (5/5) | 2772.42 [2633.88–2887.47] · IQR 180.78    | 0.29 [0.29–0.31] · IQR 0.01    | 0.40 [0.35–0.42] · IQR 0.05    | 2.42 [0.78–3.23] · IQR 0.14    | 9.03 [8.72–9.46] · IQR 0.35    | 96084.00 [94720.00–96084.00] · IQR 0.00       | 59.66 [58.66–60.66] · IQR 1.00 | 3.00 [1.00–4.00] · IQR 2.00    |
| promises    | 16          | ok (5/5) | 3720.90 [3538.54–3768.40] · IQR 140.21    | 3.28 [3.26–3.41] · IQR 0.04    | 10.71 [10.47–11.19] · IQR 0.23 | 14.61 [13.73–14.82] · IQR 0.40 | 16.84 [15.93–23.70] · IQR 1.30 | 118780.00 [118780.00–118780.00] · IQR 0.00    | 78.99 [77.93–80.21] · IQR 1.66 | 3.00 [2.00–3.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 4499.19 [4257.71–4550.23] · IQR 116.12    | 12.74 [12.70–13.18] · IQR 0.19 | 28.56 [27.93–29.48] · IQR 0.90 | 33.21 [31.96–35.58] · IQR 1.25 | 36.41 [35.37–41.80] · IQR 1.88 | 164836.00 [163152.00–164836.00] · IQR 0.00    | 92.30 [91.30–92.94] · IQR 0.88 | 11.00 [10.00–20.00] · IQR 0.00 |
| mixed       | 1           | ok (5/5) | 3719.20 [3426.51–3804.36] · IQR 149.24    | 0.24 [0.24–0.26] · IQR 0.01    | 0.27 [0.27–0.30] · IQR 0.01    | 0.41 [0.40–0.53] · IQR 0.05    | 5.97 [5.00–6.34] · IQR 1.12    | 96244.00 [94604.00–96244.00] · IQR 0.00       | 65.67 [64.33–67.65] · IQR 1.55 | 1.00 [1.00–8.00] · IQR 2.00    |
| mixed       | 16          | ok (5/5) | 5546.94 [5162.96–5736.25] · IQR 206.71    | 2.64 [2.63–2.76] · IQR 0.01    | 2.97 [2.89–5.01] · IQR 1.74    | 10.79 [8.25–11.37] · IQR 2.41  | 14.90 [12.32–15.75] · IQR 1.67 | 102068.00 [100804.00–103096.00] · IQR 444.00  | 93.59 [92.59–96.25] · IQR 2.16 | 2.00 [2.00–5.00] · IQR 0.00    |
| mixed       | 64          | ok (5/5) | 5690.22 [5268.76–5736.62] · IQR 59.85     | 10.89 [10.87–11.39] · IQR 0.01 | 17.32 [14.01–21.84] · IQR 2.01 | 26.92 [26.38–28.56] · IQR 0.69 | 29.61 [28.78–41.25] · IQR 0.54 | 124976.00 [123648.00–126056.00] · IQR 1808.00 | 97.02 [96.86–97.56] · IQR 0.61 | 9.00 [7.00–15.00] · IQR 1.00   |
| postgres    | 1           | ok (5/5) | 3717.90 [3394.44–3797.18] · IQR 120.89    | 0.27 [0.26–0.28] · IQR 0.01    | 0.29 [0.29–0.32] · IQR 0.00    | 0.31 [0.30–0.65] · IQR 0.03    | 1.04 [1.02–3.21] · IQR 1.59    | 142760.00 [136264.00–142760.00] · IQR 0.00    | 40.67 [39.67–46.99] · IQR 2.66 | 2.00 [0.00–4.00] · IQR 1.00    |
| postgres    | 16          | ok (5/5) | 12502.60 [12127.63–12599.35] · IQR 334.38 | 1.21 [1.21–1.23] · IQR 0.00    | 1.84 [1.69–1.98] · IQR 0.13    | 2.56 [2.36–3.34] · IQR 0.17    | 6.04 [4.24–7.70] · IQR 2.56    | 146324.00 [144512.00–148204.00] · IQR 1996.00 | 90.29 [88.30–91.29] · IQR 0.34 | 1.00 [1.00–2.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 12463.91 [12333.47–12654.26] · IQR 146.72 | 4.94 [4.88–4.96] · IQR 0.07    | 6.81 [6.50–6.94] · IQR 0.29    | 8.34 [7.38–9.37] · IQR 0.61    | 18.49 [8.66–22.91] · IQR 1.44  | 146176.00 [144160.00–148352.00] · IQR 2156.00 | 91.17 [90.18–93.84] · IQR 1.33 | 1.00 [1.00–2.00] · IQR 0.00    |

</details>

<details>
<summary>Bun · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                     | p50                         | p95                            | p99                            | p99.9                          | Peak RSS                                   | CPU %                          | Max drift (ms)                |
| ----------- | ----------- | -------- | ----------------------------------------- | --------------------------- | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------------------ | ------------------------------ | ----------------------------- |
| static      | 1           | ok (5/5) | 9589.19 [9355.34–9676.80] · IQR 80.12     | 0.10 [0.10–0.10] · IQR 0.00 | 0.12 [0.12–0.12] · IQR 0.00    | 0.13 [0.12–0.19] · IQR 0.00    | 0.59 [0.38–0.99] · IQR 0.21    | 62124.00 [62124.00–62124.00] · IQR 0.00    | 36.00 [36.00–39.33] · IQR 0.00 | 1.00 [1.00–1.00] · IQR 0.00   |
| static      | 16          | ok (5/5) | 13440.55 [13304.58–13525.11] · IQR 93.90  | 1.11 [1.10–1.11] · IQR 0.01 | 2.21 [2.19–2.22] · IQR 0.02    | 2.27 [2.25–2.54] · IQR 0.06    | 3.79 [3.09–5.13] · IQR 0.72    | 69212.00 [68336.00–69212.00] · IQR 876.00  | 48.99 [48.31–52.99] · IQR 1.33 | 1.00 [1.00–1.00] · IQR 0.00   |
| static      | 64          | ok (5/5) | 13268.47 [13134.02–13383.44] · IQR 195.04 | 4.69 [4.68–4.70] · IQR 0.01 | 6.16 [6.09–6.35] · IQR 0.03    | 9.40 [9.36–9.43] · IQR 0.04    | 18.49 [17.68–19.53] · IQR 1.52 | 70676.00 [66496.00–70676.00] · IQR 0.00    | 50.31 [47.98–51.31] · IQR 2.34 | 1.00 [1.00–3.00] · IQR 0.00   |
| precomputed | 1           | ok (5/5) | 6684.92 [6224.67–6828.25] · IQR 339.49    | 0.12 [0.12–0.13] · IQR 0.00 | 0.14 [0.14–0.16] · IQR 0.00    | 0.29 [0.28–0.50] · IQR 0.03    | 7.05 [6.67–7.24] · IQR 0.37    | 60340.00 [60340.00–60340.00] · IQR 0.00    | 31.67 [30.33–34.33] · IQR 1.00 | 1.00 [1.00–2.00] · IQR 1.00   |
| precomputed | 16          | ok (5/5) | 8500.98 [8182.08–8651.32] · IQR 152.01    | 1.33 [1.32–1.39] · IQR 0.00 | 5.56 [5.01–6.00] · IQR 0.21    | 11.23 [10.86–11.40] · IQR 0.31 | 15.44 [15.21–17.27] · IQR 0.54 | 63476.00 [62276.00–63476.00] · IQR 1200.00 | 40.99 [40.66–44.98] · IQR 1.00 | 1.00 [1.00–3.00] · IQR 0.00   |
| precomputed | 64          | ok (5/5) | 8420.18 [8358.08–8759.60] · IQR 132.82    | 5.60 [5.57–5.94] · IQR 0.09 | 17.98 [17.33–18.14] · IQR 0.29 | 21.16 [20.57–22.51] · IQR 0.74 | 27.14 [26.67–29.41] · IQR 0.55 | 65080.00 [64532.00–65080.00] · IQR 548.00  | 41.95 [40.60–45.96] · IQR 1.11 | 1.00 [1.00–4.00] · IQR 1.00   |
| serialize   | 1           | ok (5/5) | 5997.69 [5691.72–6285.02] · IQR 278.56    | 0.13 [0.13–0.14] · IQR 0.00 | 0.16 [0.16–0.18] · IQR 0.00    | 0.33 [0.29–0.53] · IQR 0.05    | 7.33 [7.08–7.89] · IQR 0.36    | 67140.00 [67140.00–67140.00] · IQR 0.00    | 36.00 [35.00–39.66] · IQR 2.00 | 1.00 [1.00–1.00] · IQR 0.00   |
| serialize   | 16          | ok (5/5) | 8455.66 [7738.76–8463.06] · IQR 294.61    | 1.37 [1.36–1.42] · IQR 0.01 | 5.42 [5.18–6.06] · IQR 0.36    | 10.87 [10.52–12.43] · IQR 0.98 | 16.42 [15.02–17.10] · IQR 0.77 | 73420.00 [72208.00–73420.00] · IQR 1212.00 | 52.99 [50.27–53.66] · IQR 0.33 | 1.00 [1.00–3.00] · IQR 0.00   |
| serialize   | 64          | ok (5/5) | 8405.11 [8126.13–8487.29] · IQR 82.36     | 5.82 [5.77–6.04] · IQR 0.03 | 17.90 [17.77–18.36] · IQR 0.15 | 21.34 [21.16–23.71] · IQR 1.05 | 27.38 [27.28–32.51] · IQR 0.94 | 78624.00 [73556.00–79140.00] · IQR 5068.00 | 53.77 [52.46–56.11] · IQR 3.02 | 2.00 [1.00–4.00] · IQR 1.00   |
| generic     | 1           | ok (5/5) | 6150.92 [5691.15–6325.48] · IQR 426.59    | 0.13 [0.13–0.14] · IQR 0.00 | 0.16 [0.15–0.18] · IQR 0.01    | 0.32 [0.28–0.56] · IQR 0.02    | 7.24 [6.82–8.44] · IQR 0.21    | 68296.00 [68296.00–68296.00] · IQR 0.00    | 36.66 [34.66–40.00] · IQR 1.23 | 1.00 [1.00–1.00] · IQR 0.00   |
| generic     | 16          | ok (5/5) | 8071.81 [7935.08–8258.34] · IQR 128.94    | 1.39 [1.36–1.44] · IQR 0.03 | 6.01 [5.28–6.43] · IQR 0.49    | 11.44 [11.23–12.43] · IQR 0.16 | 15.33 [15.12–17.84] · IQR 1.54 | 75844.00 [71448.00–75844.00] · IQR 4396.00 | 50.99 [50.46–54.59] · IQR 1.00 | 1.00 [1.00–3.00] · IQR 0.00   |
| generic     | 64          | ok (5/5) | 8282.27 [7951.22–8506.75] · IQR 188.57    | 5.82 [5.77–6.08] · IQR 0.07 | 18.53 [17.54–19.09] · IQR 0.45 | 21.82 [21.24–24.58] · IQR 0.66 | 30.15 [26.91–34.52] · IQR 1.87 | 80804.00 [77072.00–80804.00] · IQR 3732.00 | 53.29 [52.59–54.50] · IQR 0.86 | 1.00 [1.00–5.00] · IQR 1.00   |
| parse       | 1           | ok (5/5) | 5017.11 [4674.66–5106.69] · IQR 28.78     | 0.17 [0.17–0.18] · IQR 0.00 | 0.20 [0.20–0.23] · IQR 0.00    | 0.37 [0.32–0.60] · IQR 0.04    | 7.18 [7.07–8.36] · IQR 0.35    | 67800.00 [67012.00–69808.00] · IQR 2008.00 | 51.66 [50.67–53.00] · IQR 1.00 | 1.00 [1.00–2.00] · IQR 0.00   |
| parse       | 16          | ok (5/5) | 7624.78 [7545.57–7956.95] · IQR 187.23    | 1.65 [1.64–1.66] · IQR 0.01 | 4.65 [3.53–5.21] · IQR 0.82    | 9.95 [8.78–11.53] · IQR 0.72   | 14.49 [13.11–17.44] · IQR 1.07 | 83808.00 [74188.00–83808.00] · IQR 9620.00 | 86.90 [84.97–88.61] · IQR 1.67 | 2.00 [2.00–5.00] · IQR 2.00   |
| parse       | 64          | ok (5/5) | 8072.93 [7715.09–8180.59] · IQR 295.36    | 6.93 [6.86–6.98] · IQR 0.01 | 18.52 [17.83–19.16] · IQR 0.85 | 25.31 [23.27–26.33] · IQR 1.39 | 30.21 [28.96–32.53] · IQR 1.22 | 87788.00 [80716.00–87788.00] · IQR 4896.00 | 88.11 [87.58–90.11] · IQR 1.38 | 7.00 [5.00–11.00] · IQR 4.00  |
| transform   | 1           | ok (5/5) | 6822.90 [6618.76–6899.32] · IQR 78.75     | 0.12 [0.12–0.13] · IQR 0.00 | 0.15 [0.15–0.16] · IQR 0.00    | 0.30 [0.25–0.38] · IQR 0.03    | 6.11 [5.69–6.44] · IQR 0.08    | 65176.00 [65176.00–67224.00] · IQR 2048.00 | 37.00 [36.00–41.67] · IQR 0.97 | 1.00 [1.00–1.00] · IQR 0.00   |
| transform   | 16          | ok (5/5) | 9117.75 [8795.10–9529.09] · IQR 176.75    | 1.31 [1.30–1.34] · IQR 0.01 | 4.46 [2.72–4.73] · IQR 0.37    | 10.31 [9.84–11.44] · IQR 0.92  | 15.37 [14.77–16.59] · IQR 0.68 | 74824.00 [69464.00–79048.00] · IQR 4224.00 | 52.51 [51.99–54.66] · IQR 2.00 | 1.00 [1.00–3.00] · IQR 2.00   |
| transform   | 64          | ok (5/5) | 9234.59 [8963.81–9320.19] · IQR 212.02    | 5.55 [5.51–5.63] · IQR 0.03 | 16.93 [16.46–17.95] · IQR 0.36 | 20.49 [20.19–22.93] · IQR 0.27 | 26.52 [25.27–28.73] · IQR 0.65 | 79928.00 [74684.00–79928.00] · IQR 376.00  | 52.63 [50.91–54.96] · IQR 2.99 | 1.00 [1.00–2.00] · IQR 1.00   |
| slice       | 1           | ok (5/5) | 7862.22 [7060.42–7938.38] · IQR 37.95     | 0.11 [0.11–0.11] · IQR 0.00 | 0.13 [0.13–0.23] · IQR 0.00    | 0.23 [0.18–0.43] · IQR 0.01    | 3.87 [3.46–4.99] · IQR 1.21    | 65148.00 [65148.00–66772.00] · IQR 1624.00 | 36.67 [36.66–39.67] · IQR 1.00 | 1.00 [1.00–1.00] · IQR 0.00   |
| slice       | 16          | ok (5/5) | 11624.55 [10917.64–11896.49] · IQR 92.17  | 1.20 [1.19–1.22] · IQR 0.00 | 2.40 [2.38–2.46] · IQR 0.00    | 5.32 [3.74–7.91] · IQR 1.27    | 13.68 [12.86–14.06] · IQR 0.38 | 72604.00 [70592.00–72604.00] · IQR 2012.00 | 56.30 [54.66–57.99] · IQR 1.24 | 1.00 [1.00–3.00] · IQR 0.00   |
| slice       | 64          | ok (5/5) | 11544.96 [11085.47–12081.35] · IQR 498.00 | 5.10 [5.07–5.13] · IQR 0.03 | 8.78 [7.00–10.88] · IQR 3.14   | 17.41 [10.39–19.31] · IQR 1.90 | 22.42 [21.06–25.94] · IQR 2.29 | 73296.00 [72120.00–73296.00] · IQR 1176.00 | 57.93 [55.57–58.64] · IQR 2.34 | 2.00 [1.00–5.00] · IQR 2.00   |
| regexp      | 1           | ok (5/5) | 7220.94 [6781.64–7393.55] · IQR 324.02    | 0.12 [0.12–0.12] · IQR 0.00 | 0.15 [0.14–0.22] · IQR 0.01    | 0.31 [0.23–0.41] · IQR 0.08    | 4.87 [4.18–5.81] · IQR 0.32    | 65104.00 [65104.00–65104.00] · IQR 0.00    | 40.33 [38.00–43.66] · IQR 0.64 | 1.00 [1.00–3.00] · IQR 1.00   |
| regexp      | 16          | ok (5/5) | 11069.30 [10770.40–11404.38] · IQR 196.95 | 1.22 [1.21–1.23] · IQR 0.00 | 2.45 [2.43–2.50] · IQR 0.01    | 7.58 [6.24–7.81] · IQR 0.89    | 13.97 [12.53–15.31] · IQR 0.79 | 70228.00 [68976.00–70948.00] · IQR 1264.00 | 68.65 [66.91–70.32] · IQR 0.67 | 1.00 [1.00–2.00] · IQR 0.00   |
| regexp      | 64          | ok (5/5) | 11001.79 [10922.19–11212.75] · IQR 188.52 | 5.10 [5.08–5.19] · IQR 0.05 | 10.90 [10.38–11.36] · IQR 0.80 | 19.06 [18.50–19.28] · IQR 0.09 | 22.86 [22.37–26.45] · IQR 3.39 | 89108.00 [80236.00–89108.00] · IQR 8872.00 | 69.61 [68.61–71.59] · IQR 1.33 | 3.00 [1.00–5.00] · IQR 3.00   |
| url         | 1           | ok (5/5) | 8920.62 [8676.38–9045.03] · IQR 132.28    | 0.11 [0.11–0.11] · IQR 0.00 | 0.13 [0.12–0.13] · IQR 0.00    | 0.14 [0.13–0.25] · IQR 0.01    | 0.99 [0.68–1.01] · IQR 0.29    | 67128.00 [67128.00–67128.00] · IQR 0.00    | 37.33 [37.33–42.00] · IQR 1.67 | 1.00 [1.00–1.00] · IQR 0.00   |
| url         | 16          | ok (5/5) | 12919.53 [12708.86–12943.68] · IQR 39.65  | 1.15 [1.15–1.16] · IQR 0.01 | 2.29 [2.28–2.31] · IQR 0.01    | 2.38 [2.34–2.51] · IQR 0.10    | 3.87 [2.71–4.80] · IQR 0.49    | 70156.00 [70156.00–70156.00] · IQR 0.00    | 52.66 [51.66–58.32] · IQR 1.67 | 1.00 [1.00–1.00] · IQR 0.00   |
| url         | 64          | ok (5/5) | 12800.62 [12635.04–12871.23] · IQR 130.47 | 4.87 [4.84–4.90] · IQR 0.04 | 6.31 [6.25–6.34] · IQR 0.04    | 9.79 [9.71–9.82] · IQR 0.07    | 19.22 [17.77–19.71] · IQR 1.31 | 73040.00 [66420.00–73040.00] · IQR 0.00    | 54.64 [52.30–55.64] · IQR 2.01 | 1.00 [1.00–3.00] · IQR 2.00   |
| file        | 1           | ok (5/5) | 4836.65 [4635.83–5004.55] · IQR 77.51     | 0.17 [0.17–0.18] · IQR 0.00 | 0.20 [0.19–0.21] · IQR 0.01    | 0.44 [0.39–0.77] · IQR 0.05    | 7.59 [6.63–8.34] · IQR 0.18    | 66856.00 [65224.00–69392.00] · IQR 2536.00 | 45.00 [43.33–47.66] · IQR 2.00 | 1.00 [1.00–2.00] · IQR 0.00   |
| file        | 16          | ok (5/5) | 8014.96 [7613.65–8444.26] · IQR 332.31    | 1.33 [1.31–1.46] · IQR 0.02 | 5.91 [5.46–6.35] · IQR 0.28    | 12.41 [11.86–12.67] · IQR 0.61 | 17.31 [16.65–18.85] · IQR 1.08 | 82728.00 [74824.00–82728.00] · IQR 7904.00 | 72.65 [70.65–73.98] · IQR 1.00 | 1.00 [1.00–3.00] · IQR 0.00   |
| file        | 64          | ok (5/5) | 8539.02 [8046.18–8670.79] · IQR 219.89    | 5.66 [5.65–6.46] · IQR 0.03 | 18.53 [18.10–19.74] · IQR 0.57 | 22.78 [22.57–25.14] · IQR 0.45 | 29.19 [28.37–33.38] · IQR 1.90 | 80912.00 [80912.00–80912.00] · IQR 0.00    | 75.91 [74.59–77.53] · IQR 1.17 | 1.00 [1.00–4.00] · IQR 1.00   |
| promises    | 1           | ok (5/5) | 3567.14 [3412.24–3654.85] · IQR 72.88     | 0.21 [0.21–0.22] · IQR 0.00 | 0.29 [0.29–0.37] · IQR 0.02    | 2.81 [2.48–2.89] · IQR 0.19    | 8.84 [8.09–8.90] · IQR 0.41    | 82340.00 [82340.00–82340.00] · IQR 0.00    | 46.33 [44.65–50.33] · IQR 2.00 | 1.00 [1.00–2.00] · IQR 0.00   |
| promises    | 16          | ok (5/5) | 6004.80 [5505.68–6106.87] · IQR 184.24    | 1.57 [1.54–1.75] · IQR 0.04 | 9.74 [9.28–10.19] · IQR 0.78   | 15.01 [14.53–15.23] · IQR 0.34 | 18.02 [17.60–19.52] · IQR 1.03 | 84000.00 [84000.00–84168.00] · IQR 0.00    | 63.15 [62.29–66.25] · IQR 0.93 | 2.00 [1.00–3.00] · IQR 1.00   |
| promises    | 64          | ok (5/5) | 6956.11 [6354.08–7074.46] · IQR 213.34    | 6.07 [6.03–6.90] · IQR 0.27 | 23.73 [23.32–25.89] · IQR 0.89 | 30.91 [29.76–33.57] · IQR 0.61 | 35.43 [34.30–44.63] · IQR 2.37 | 81432.00 [81432.00–81432.00] · IQR 0.00    | 72.96 [72.92–74.55] · IQR 0.25 | 8.00 [6.00–10.00] · IQR 1.00  |
| mixed       | 1           | ok (5/5) | 4134.67 [3936.98–4195.22] · IQR 106.91    | 0.22 [0.22–0.22] · IQR 0.00 | 0.25 [0.25–0.26] · IQR 0.00    | 0.41 [0.41–0.61] · IQR 0.05    | 6.11 [4.56–6.57] · IQR 0.05    | 75256.00 [65936.00–75256.00] · IQR 0.00    | 60.66 [60.33–62.66] · IQR 0.33 | 1.00 [1.00–2.00] · IQR 0.00   |
| mixed       | 16          | ok (5/5) | 6729.28 [6418.01–6806.71] · IQR 75.29     | 1.99 [1.98–2.01] · IQR 0.01 | 4.25 [4.12–5.14] · IQR 0.21    | 10.59 [10.27–11.17] · IQR 0.46 | 14.58 [13.77–15.92] · IQR 1.90 | 82836.00 [79184.00–82836.00] · IQR 3652.00 | 90.78 [90.61–90.94] · IQR 0.32 | 3.00 [3.00–4.00] · IQR 0.00   |
| mixed       | 64          | ok (5/5) | 6951.09 [6917.52–7310.92] · IQR 217.51    | 8.40 [8.36–8.43] · IQR 0.02 | 16.34 [13.92–18.49] · IQR 3.27 | 24.53 [21.03–26.37] · IQR 3.19 | 30.50 [28.45–33.20] · IQR 0.85 | 77460.00 [77460.00–77460.00] · IQR 0.00    | 97.44 [93.77–98.41] · IQR 3.56 | 10.00 [8.00–13.00] · IQR 3.00 |
| postgres    | 1           | ok (5/5) | 4113.39 [3986.75–4198.70] · IQR 108.50    | 0.23 [0.23–0.24] · IQR 0.00 | 0.27 [0.27–0.27] · IQR 0.00    | 0.34 [0.31–0.97] · IQR 0.05    | 1.52 [1.00–2.01] · IQR 0.65    | 68564.00 [68564.00–68564.00] · IQR 0.00    | 35.67 [35.33–41.66] · IQR 0.33 | 1.00 [1.00–1.00] · IQR 0.00   |
| postgres    | 16          | ok (5/5) | 12359.88 [12091.77–12487.44] · IQR 201.79 | 1.12 [1.12–1.14] · IQR 0.01 | 2.24 [2.22–2.27] · IQR 0.03    | 2.56 [2.42–3.31] · IQR 0.11    | 4.89 [3.88–6.54] · IQR 1.23    | 72352.00 [72352.00–72352.00] · IQR 0.00    | 85.65 [84.97–87.32] · IQR 0.98 | 1.00 [1.00–2.00] · IQR 0.00   |
| postgres    | 64          | ok (5/5) | 12413.36 [12305.64–12606.69] · IQR 58.39  | 4.91 [4.84–4.93] · IQR 0.02 | 8.11 [7.79–8.56] · IQR 0.36    | 10.05 [9.95–10.23] · IQR 0.18  | 20.15 [17.08–21.82] · IQR 1.88 | 77404.00 [77404.00–77404.00] · IQR 0.00    | 84.94 [84.29–87.29] · IQR 1.23 | 1.00 [1.00–2.00] · IQR 1.00   |

</details>

<details>
<summary>Deno · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                     | p50                            | p95                            | p99                            | p99.9                           | Peak RSS                                       | CPU %                          | Max drift (ms)                 |
| ----------- | ----------- | -------- | ----------------------------------------- | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------- | ---------------------------------------------- | ------------------------------ | ------------------------------ |
| static      | 1           | ok (5/5) | 7407.71 [7146.79–7490.97] · IQR 95.45     | 0.13 [0.13–0.13] · IQR 0.00    | 0.15 [0.15–0.15] · IQR 0.00    | 0.17 [0.15–0.19] · IQR 0.03    | 1.00 [0.58–1.04] · IQR 0.24     | 78208.00 [75928.00–80444.00] · IQR 2232.00     | 49.66 [49.66–52.67] · IQR 0.67 | 1.00 [1.00–1.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 10932.88 [10906.80–10944.21] · IQR 21.39  | 1.36 [1.35–1.36] · IQR 0.00    | 2.70 [2.70–2.72] · IQR 0.00    | 2.74 [2.73–2.76] · IQR 0.01    | 4.39 [4.25–4.69] · IQR 0.18     | 79960.00 [76060.00–83892.00] · IQR 3888.00     | 71.32 [70.99–72.99] · IQR 0.33 | 1.00 [1.00–2.00] · IQR 1.00    |
| static      | 64          | ok (5/5) | 10892.91 [10814.67–11001.78] · IQR 59.03  | 5.72 [5.71–5.73] · IQR 0.01    | 7.10 [6.69–7.16] · IQR 0.10    | 11.44 [11.42–11.45] · IQR 0.02 | 19.32 [16.99–20.49] · IQR 1.77  | 89056.00 [78868.00–93212.00] · IQR 4184.00     | 71.63 [70.61–73.50] · IQR 0.67 | 2.00 [1.00–2.00] · IQR 1.00    |
| precomputed | 1           | ok (5/5) | 5140.71 [4826.38–5208.47] · IQR 56.67     | 0.16 [0.16–0.17] · IQR 0.00    | 0.18 [0.18–0.20] · IQR 0.00    | 0.32 [0.30–0.53] · IQR 0.04    | 7.12 [6.87–7.31] · IQR 0.27     | 74848.00 [71472.00–77648.00] · IQR 2824.00     | 49.33 [48.66–50.66] · IQR 1.33 | 2.00 [2.00–2.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 8675.90 [7877.13–8913.50] · IQR 376.16    | 1.31 [1.31–1.48] · IQR 0.01    | 5.98 [5.17–6.21] · IQR 0.85    | 12.22 [11.52–12.47] · IQR 0.67 | 16.94 [16.33–17.37] · IQR 0.62  | 81904.00 [76760.00–93968.00] · IQR 11892.00    | 75.22 [73.19–75.98] · IQR 1.33 | 2.00 [2.00–3.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 8657.22 [8130.90–9058.88] · IQR 164.87    | 5.38 [5.29–6.28] · IQR 0.26    | 18.26 [17.78–20.08] · IQR 0.73 | 23.05 [22.80–24.85] · IQR 0.97 | 30.94 [29.76–32.75] · IQR 0.46  | 88468.00 [83056.00–102208.00] · IQR 15512.00   | 77.85 [76.77–79.61] · IQR 1.32 | 4.00 [2.00–7.00] · IQR 2.00    |
| serialize   | 1           | ok (5/5) | 4696.41 [4294.17–4711.25] · IQR 33.11     | 0.18 [0.18–0.19] · IQR 0.00    | 0.20 [0.20–0.22] · IQR 0.00    | 0.36 [0.32–0.55] · IQR 0.07    | 7.54 [6.95–8.74] · IQR 0.58     | 70912.00 [67888.00–76724.00] · IQR 5808.00     | 53.33 [52.66–54.66] · IQR 0.33 | 2.00 [1.00–3.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 6845.84 [6661.19–7160.82] · IQR 100.59    | 1.85 [1.85–1.86] · IQR 0.01    | 6.44 [5.48–7.49] · IQR 1.68    | 11.79 [11.08–13.24] · IQR 1.38 | 17.12 [15.92–17.65] · IQR 1.18  | 89220.00 [78088.00–93616.00] · IQR 4584.00     | 79.95 [77.46–82.62] · IQR 3.44 | 2.00 [2.00–4.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 7293.00 [7005.58–7478.07] · IQR 215.01    | 7.39 [7.35–7.54] · IQR 0.07    | 21.37 [20.60–22.18] · IQR 0.48 | 27.87 [25.60–28.56] · IQR 1.84 | 33.39 [31.99–34.28] · IQR 0.67  | 108748.00 [107800.00–136568.00] · IQR 23820.00 | 84.45 [83.58–86.09] · IQR 0.38 | 8.00 [7.00–12.00] · IQR 3.00   |
| generic     | 1           | ok (5/5) | 4679.08 [4408.34–4741.67] · IQR 170.59    | 0.18 [0.18–0.19] · IQR 0.00    | 0.20 [0.20–0.22] · IQR 0.00    | 0.34 [0.32–0.99] · IQR 0.11    | 7.36 [7.05–8.02] · IQR 0.67     | 71328.00 [68440.00–77148.00] · IQR 5808.00     | 53.33 [52.00–55.67] · IQR 0.00 | 2.00 [2.00–3.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 6907.99 [6615.76–7113.52] · IQR 133.82    | 1.83 [1.82–1.84] · IQR 0.00    | 6.91 [5.69–7.45] · IQR 1.13    | 12.47 [11.58–12.62] · IQR 0.98 | 16.49 [16.04–18.08] · IQR 0.92  | 87984.00 [76844.00–92356.00] · IQR 4624.00     | 79.95 [78.95–81.30] · IQR 1.93 | 2.00 [2.00–3.00] · IQR 1.00    |
| generic     | 64          | ok (5/5) | 7460.32 [7167.27–7615.76] · IQR 136.26    | 7.36 [7.27–7.38] · IQR 0.01    | 20.69 [20.12–21.47] · IQR 0.59 | 27.71 [25.58–27.79] · IQR 1.08 | 32.66 [30.99–33.58] · IQR 2.29  | 106308.00 [101476.00–135752.00] · IQR 25488.00 | 83.80 [83.70–85.44] · IQR 1.25 | 8.00 [7.00–14.00] · IQR 1.00   |
| parse       | 1           | ok (5/5) | 4442.29 [4253.64–4491.37] · IQR 184.31    | 0.20 [0.20–0.21] · IQR 0.00    | 0.22 [0.22–0.23] · IQR 0.00    | 0.37 [0.33–0.40] · IQR 0.05    | 6.55 [6.50–8.64] · IQR 1.34     | 72216.00 [67428.00–73660.00] · IQR 4700.00     | 59.00 [56.00–60.99] · IQR 1.73 | 2.00 [2.00–3.00] · IQR 0.00    |
| parse       | 16          | ok (5/5) | 6425.91 [6058.29–6503.69] · IQR 45.46     | 2.15 [2.14–2.23] · IQR 0.00    | 5.05 [4.13–5.58] · IQR 0.33    | 11.06 [10.85–11.43] · IQR 0.15 | 15.41 [14.66–17.17] · IQR 0.83  | 89376.00 [83712.00–95012.00] · IQR 5580.00     | 87.27 [86.92–87.94] · IQR 0.67 | 2.00 [2.00–4.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 6644.22 [6404.15–6767.80] · IQR 160.22    | 8.67 [8.60–8.87] · IQR 0.16    | 21.23 [20.15–22.01] · IQR 0.93 | 28.22 [25.92–28.61] · IQR 0.37 | 32.31 [30.13–32.81] · IQR 2.27  | 144648.00 [134820.00–144652.00] · IQR 424.00   | 92.08 [90.42–92.12] · IQR 0.50 | 14.00 [9.00–23.00] · IQR 13.00 |
| transform   | 1           | ok (5/5) | 5128.30 [4900.40–5363.65] · IQR 119.15    | 0.17 [0.17–0.17] · IQR 0.00    | 0.19 [0.19–0.24] · IQR 0.01    | 0.30 [0.26–0.50] · IQR 0.03    | 7.01 [6.42–8.36] · IQR 1.31     | 72496.00 [70676.00–77412.00] · IQR 4880.00     | 51.33 [50.33–54.33] · IQR 1.67 | 2.00 [2.00–2.00] · IQR 0.00    |
| transform   | 16          | ok (5/5) | 9159.90 [8898.97–9706.99] · IQR 208.45    | 1.32 [1.32–1.37] · IQR 0.02    | 4.54 [2.02–5.33] · IQR 0.44    | 11.05 [10.34–11.65] · IQR 0.31 | 15.67 [15.52–16.62] · IQR 0.35  | 93244.00 [78836.00–110628.00] · IQR 8052.00    | 80.65 [77.30–82.06] · IQR 2.44 | 3.00 [2.00–4.00] · IQR 0.00    |
| transform   | 64          | ok (5/5) | 9816.92 [9283.60–10046.84] · IQR 605.82   | 5.21 [5.11–5.27] · IQR 0.05    | 18.34 [17.56–18.96] · IQR 0.57 | 24.15 [23.57–25.81] · IQR 1.66 | 30.29 [27.29–32.89] · IQR 2.94  | 136516.00 [99460.00–145052.00] · IQR 41824.00  | 84.41 [83.25–85.33] · IQR 0.53 | 6.00 [5.00–9.00] · IQR 2.00    |
| slice       | 1           | ok (5/5) | 6368.07 [5934.81–6384.70] · IQR 16.71     | 0.14 [0.14–0.15] · IQR 0.00    | 0.16 [0.16–0.17] · IQR 0.00    | 0.19 [0.18–0.40] · IQR 0.00    | 5.63 [4.96–5.83] · IQR 0.29     | 71416.00 [69400.00–73368.00] · IQR 1964.00     | 49.00 [48.66–51.67] · IQR 0.33 | 2.00 [1.00–2.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 9649.48 [9486.57–9748.11] · IQR 128.56    | 1.40 [1.40–1.41] · IQR 0.00    | 2.82 [2.80–2.83] · IQR 0.01    | 7.68 [7.24–8.53] · IQR 0.30    | 14.59 [13.64–16.38] · IQR 0.85  | 78980.00 [75520.00–88592.00] · IQR 9544.00     | 75.32 [72.99–76.06] · IQR 0.67 | 2.00 [2.00–2.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 9542.42 [9427.94–9689.09] · IQR 165.78    | 5.92 [5.86–5.94] · IQR 0.01    | 12.31 [11.90–12.54] · IQR 0.32 | 20.35 [19.46–20.99] · IQR 0.35 | 25.02 [24.03–28.16] · IQR 0.88  | 86764.00 [82972.00–101600.00] · IQR 3776.00    | 74.01 [73.61–76.95] · IQR 1.33 | 2.00 [2.00–3.00] · IQR 0.00    |
| regexp      | 1           | ok (5/5) | 5992.09 [5648.84–5997.28] · IQR 8.25      | 0.15 [0.15–0.16] · IQR 0.00    | 0.17 [0.17–0.18] · IQR 0.00    | 0.20 [0.19–0.34] · IQR 0.02    | 5.99 [4.80–6.23] · IQR 0.59     | 74268.00 [69140.00–76136.00] · IQR 5100.00     | 52.00 [51.33–55.33] · IQR 1.00 | 2.00 [2.00–3.00] · IQR 1.00    |
| regexp      | 16          | ok (5/5) | 11729.92 [11309.97–11849.25] · IQR 76.80  | 1.04 [1.03–1.15] · IQR 0.00    | 2.09 [2.08–2.28] · IQR 0.01    | 7.52 [7.05–8.27] · IQR 0.48    | 15.34 [14.36–16.61] · IQR 1.63  | 88828.00 [84716.00–93000.00] · IQR 4128.00     | 87.98 [86.32–88.65] · IQR 1.17 | 2.00 [2.00–3.00] · IQR 0.00    |
| regexp      | 64          | ok (5/5) | 11587.62 [11429.38–11727.80] · IQR 110.56 | 4.65 [4.63–4.69] · IQR 0.03    | 10.79 [9.67–11.33] · IQR 0.79  | 19.99 [19.16–20.71] · IQR 0.48 | 26.85 [22.24–28.43] · IQR 1.41  | 145044.00 [132076.00–145044.00] · IQR 5776.00  | 89.61 [87.48–90.61] · IQR 1.34 | 7.00 [2.00–9.00] · IQR 2.00    |
| url         | 1           | ok (5/5) | 6698.26 [6424.24–6783.52] · IQR 42.12     | 0.14 [0.14–0.15] · IQR 0.00    | 0.16 [0.16–0.17] · IQR 0.00    | 0.18 [0.17–0.21] · IQR 0.01    | 1.00 [0.57–1.17] · IQR 0.18     | 74652.00 [72536.00–76652.00] · IQR 2052.00     | 53.00 [52.33–55.66] · IQR 0.34 | 1.00 [1.00–2.00] · IQR 0.00    |
| url         | 16          | ok (5/5) | 10675.95 [10631.74–10703.45] · IQR 50.69  | 1.39 [1.39–1.39] · IQR 0.00    | 2.75 [2.75–2.76] · IQR 0.00    | 2.83 [2.82–2.86] · IQR 0.02    | 5.38 [5.00–8.41] · IQR 0.86     | 81808.00 [77984.00–85612.00] · IQR 3816.00     | 83.32 [82.65–83.99] · IQR 0.02 | 1.00 [1.00–1.00] · IQR 0.00    |
| url         | 64          | ok (5/5) | 10555.28 [10529.62–10745.13] · IQR 63.47  | 5.89 [5.86–5.92] · IQR 0.02    | 7.23 [6.61–7.28] · IQR 0.20    | 11.79 [11.73–11.84] · IQR 0.02 | 20.05 [12.25–21.51] · IQR 1.55  | 89292.00 [79532.00–93272.00] · IQR 4000.00     | 82.27 [81.62–83.57] · IQR 0.33 | 2.00 [1.00–4.00] · IQR 1.00    |
| file        | 1           | ok (5/5) | 3446.12 [3267.36–3506.98] · IQR 114.71    | 0.25 [0.25–0.26] · IQR 0.00    | 0.28 [0.28–0.31] · IQR 0.01    | 0.54 [0.42–1.01] · IQR 0.44    | 8.45 [6.82–9.16] · IQR 0.73     | 87000.00 [80256.00–92760.00] · IQR 6140.00     | 61.99 [60.66–63.66] · IQR 1.33 | 2.00 [1.00–3.00] · IQR 0.00    |
| file        | 16          | ok (5/5) | 6170.21 [6013.83–6351.45] · IQR 227.43    | 1.83 [1.80–1.91] · IQR 0.05    | 7.78 [7.71–8.34] · IQR 0.30    | 13.43 [12.84–13.68] · IQR 0.33 | 17.39 [15.98–18.08] · IQR 0.84  | 143312.00 [93384.00–143884.00] · IQR 7132.00   | 81.60 [78.63–82.62] · IQR 1.34 | 2.00 [2.00–4.00] · IQR 0.00    |
| file        | 64          | ok (5/5) | 7104.54 [6997.49–7211.13] · IQR 155.96    | 6.82 [6.80–7.22] · IQR 0.13    | 22.06 [21.61–22.42] · IQR 0.12 | 27.38 [25.48–27.61] · IQR 0.51 | 32.55 [30.10–34.02] · IQR 1.57  | 161100.00 [147224.00–161100.00] · IQR 4624.00  | 86.49 [86.18–90.16] · IQR 0.57 | 6.00 [5.00–12.00] · IQR 3.00   |
| promises    | 1           | ok (5/5) | 2123.37 [2049.69–2184.53] · IQR 105.50    | 0.40 [0.40–0.41] · IQR 0.00    | 0.46 [0.44–0.50] · IQR 0.04    | 2.75 [2.69–3.55] · IQR 0.61    | 9.38 [9.07–9.56] · IQR 0.23     | 81400.00 [76712.00–85944.00] · IQR 4652.00     | 68.66 [68.32–69.66] · IQR 0.32 | 2.00 [2.00–2.00] · IQR 0.00    |
| promises    | 16          | ok (5/5) | 2843.02 [2793.44–3008.77] · IQR 82.35     | 4.27 [4.19–4.42] · IQR 0.10    | 12.63 [11.30–12.81] · IQR 0.47 | 15.93 [15.56–16.47] · IQR 0.49 | 20.66 [17.74–24.33] · IQR 2.67  | 135636.00 [106248.00–144476.00] · IQR 12044.00 | 85.53 [84.24–88.24] · IQR 2.35 | 6.00 [5.00–9.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 3335.51 [3187.63–3432.45] · IQR 26.68     | 17.47 [16.92–17.63] · IQR 0.21 | 33.26 [32.06–33.90] · IQR 1.01 | 37.92 [37.79–41.31] · IQR 0.35 | 43.26 [40.47–66.59] · IQR 11.66 | 158468.00 [153584.00–158468.00] · IQR 1544.00  | 99.24 [98.76–99.66] · IQR 0.33 | 15.00 [14.00–18.00] · IQR 2.00 |
| mixed       | 1           | ok (5/5) | 3296.38 [3195.79–3346.58] · IQR 126.76    | 0.28 [0.28–0.29] · IQR 0.00    | 0.31 [0.30–0.32] · IQR 0.01    | 0.44 [0.35–0.84] · IQR 0.06    | 6.69 [6.21–7.45] · IQR 0.84     | 85264.00 [76132.00–90028.00] · IQR 4800.00     | 67.66 [66.99–70.62] · IQR 2.67 | 2.00 [2.00–2.00] · IQR 0.00    |
| mixed       | 16          | ok (5/5) | 5555.74 [5382.29–5838.46] · IQR 343.36    | 2.55 [2.43–2.56] · IQR 0.12    | 4.64 [3.91–5.24] · IQR 0.74    | 11.63 [11.03–11.79] · IQR 0.57 | 15.86 [14.68–16.30] · IQR 0.78  | 112436.00 [95456.00–135752.00] · IQR 34272.00  | 93.26 [92.26–94.93] · IQR 0.99 | 3.00 [3.00–7.00] · IQR 4.00    |
| mixed       | 64          | ok (5/5) | 5704.06 [5468.51–5919.22] · IQR 154.03    | 10.13 [9.88–10.37] · IQR 0.23  | 20.21 [18.91–22.82] · IQR 1.65 | 28.29 [26.51–30.73] · IQR 1.19 | 33.37 [31.75–43.55] · IQR 2.31  | 157768.00 [150824.00–158300.00] · IQR 5168.00  | 95.81 [94.43–96.10] · IQR 0.54 | 13.00 [8.00–13.00] · IQR 5.00  |
| postgres    | 1           | ok (5/5) | 3411.16 [3277.87–3535.82] · IQR 145.46    | 0.29 [0.27–0.30] · IQR 0.00    | 0.32 [0.31–0.33] · IQR 0.00    | 0.41 [0.34–0.90] · IQR 0.07    | 1.81 [1.04–2.55] · IQR 0.90     | 84252.00 [83580.00–84300.00] · IQR 84.00       | 46.66 [46.00–48.66] · IQR 1.34 | 2.00 [1.00–3.00] · IQR 1.00    |
| postgres    | 16          | ok (5/5) | 10561.19 [10246.70–10657.36] · IQR 84.21  | 1.47 [1.47–1.48] · IQR 0.00    | 1.72 [1.71–1.89] · IQR 0.04    | 2.58 [2.32–3.62] · IQR 0.42    | 6.35 [3.75–7.53] · IQR 1.89     | 105424.00 [92028.00–105672.00] · IQR 13388.00  | 97.30 [96.63–97.96] · IQR 1.02 | 1.00 [1.00–2.00] · IQR 0.00    |
| postgres    | 64          | ok (5/5) | 10130.86 [10057.02–10160.23] · IQR 45.06  | 6.03 [6.01–6.06] · IQR 0.01    | 8.34 [8.21–8.67] · IQR 0.30    | 11.93 [10.07–12.80] · IQR 1.93 | 23.14 [21.02–27.13] · IQR 4.26  | 152808.00 [101896.00–152900.00] · IQR 16160.00 | 97.80 [97.50–99.17] · IQR 0.97 | 2.00 [2.00–4.00] · IQR 0.00    |

</details>

## HTTP application benchmarks (2026-12-30)

The [hosted run](https://github.com/nona-friends/nona/actions/runs/52720465529/job/163182013132)
on [ebf48eb0](https://github.com/nona-friends/nona/commit/ebf48eb02bfce3fb3a640badd21974c1ed6af23a)
checked every response for HTTP 200, JSON media type and exact body bytes.
All 156 combinations passed. The driver counted 31,011,910 valid responses
across 780 measured intervals and another 3,782,967 during 156 warm-ups.
No workload failed or was unsupported. The native PostgreSQL preflight passed.
All servers reported readiness and exited on SIGTERM.

### What changes the cost of a request?

At concurrency 64, Nona served 12,939.56 requests/s with the precomputed
JSON body. Serializing the same events on each request gave 9,072.79
requests/s with direct UTF-8 output and 8,706.10 with an intermediate
string. The direct path was about 4% faster than the intermediate string
on this run. Both spent more time per request than the precomputed route.

The largest gap between paired routes came from extracting camera IDs.
Nona served 15,054.66 requests/s using `slice` and 1,045.44 using a
capturing regular expression. Median p99 latency rose from 12.57 ms to
69.32 ms and median maximum timer drift rose from 5 ms to 50 ms.
The run did not record individual allocations or GC pauses, so it cannot
attribute these delays to collection.

The PostgreSQL route served 4,290.12 requests/s on Nona, 22,394.24 on
Node.js, 21,968.95 on Bun and 18,074.51 on Deno at concurrency 64.
All four used the local PostgreSQL 17.6 service on loopback without TLS.
The file routes used the same promise API on all four runtimes. Nona
[reads synchronously in the promise executor](docs/fs.md#callbacks-and-promises),
so its two `Promise.all` reads ran sequentially and blocked the event loop.
The warm-cache measurements cannot establish disk throughput.

### Protocol and evidence

The GitHub-hosted Ubuntu runner exposed four virtual CPUs on an AMD EPYC
9V45 and ran Linux 7.0.0-1020-azure x64. The environment report recorded
15.6 GiB of memory. Nona reported package version 0.39.0. The comparison
used Node.js 26.9.0, Bun 1.5.0 and Deno 2.9.10. These observations apply
only to the measured source. A release candidate needs its own run.

The [driver](bench/README.md#http-application-workloads-728) ran each
combination separately at concurrency 1, 16 or 64. Each two-second warm-up
preceded five three-second measurements. Each response had a five-second
deadline and a 256 KiB body limit. Latency ends after the client assembles
the body. Validation follows that reading and contributes to elapsed time
for throughput. The closed-loop client can limit throughput, delay other
in-flight requests and omit arrivals during stalls. The December 27 run
sampled responses under load and used different hardware. Its timings
are not directly comparable.

The [raw archive](https://github.com/nona-friends/nona/actions/runs/52720465529/artifacts/18235258685)
contains per-request latencies in `work/release-benchmark/http-application/samples.jsonl`,
reports, logs, source hashes and machine details. Its size is 165,948,382 bytes.
SHA-256 is `d0e61b1d518b7f955f6a3e606b5d619fdc0e962e5c978ea620c77b4a0a568d6b`.

### Measurements with full response validation

Each cell gives the median, the minimum and maximum in brackets, and the
interquartile range across five measured repeats. Latencies are per-repeat
percentiles in milliseconds. Peak RSS is the Linux process high-water mark
in KiB including startup and warm-up. CPU covers the server process.
Drift measures the maximum delay of a 20 ms timer. Tail latency is an
observation and does not determine correctness.

<details>
<summary>Nona · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                            | p95                             | p99                            | p99.9                             | Peak RSS                                     | CPU %                           | Max drift (ms)                  |
| ----------- | ----------- | -------- | ------------------------------------------ | ------------------------------ | ------------------------------- | ------------------------------ | --------------------------------- | -------------------------------------------- | ------------------------------- | ------------------------------- |
| static      | 1           | ok (5/5) | 17431.30 [16224.23–17584.79] · IQR 288.07  | 0.05 [0.05–0.06] · IQR 0.00    | 0.07 [0.07–0.07] · IQR 0.00     | 0.08 [0.08–0.11] · IQR 0.01    | 0.51 [0.45–0.93] · IQR 0.04       | 18780.00 [18720.00–18812.00] · IQR 56.00     | 49.67 [47.66–50.00] · IQR 0.67  | 1.00 [1.00–1.00] · IQR 0.00     |
| static      | 16          | ok (5/5) | 25598.41 [25388.02–25989.72] · IQR 406.97  | 0.57 [0.56–0.57] · IQR 0.00    | 1.13 [1.12–1.13] · IQR 0.01     | 1.30 [1.18–1.40] · IQR 0.12    | 2.21 [1.82–2.61] · IQR 0.27       | 18856.00 [18800.00–18884.00] · IQR 36.00     | 72.32 [72.30–72.66] · IQR 0.01  | 1.00 [1.00–1.00] · IQR 0.00     |
| static      | 64          | ok (5/5) | 25778.90 [25442.95–26118.28] · IQR 445.39  | 2.40 [2.40–2.44] · IQR 0.03    | 3.40 [3.29–3.51] · IQR 0.18     | 4.86 [4.80–4.94] · IQR 0.10    | 7.90 [7.51–8.80] · IQR 0.40       | 18988.00 [18912.00–19072.00] · IQR 68.00     | 72.28 [71.96–72.62] · IQR 0.33  | 1.00 [1.00–2.00] · IQR 0.00     |
| precomputed | 1           | ok (5/5) | 10969.54 [9889.30–11686.28] · IQR 655.21   | 0.06 [0.06–0.06] · IQR 0.00    | 0.10 [0.10–0.10] · IQR 0.00     | 0.25 [0.21–0.33] · IQR 0.04    | 6.28 [4.47–6.83] · IQR 0.41       | 18760.00 [18704.00–18796.00] · IQR 56.00     | 37.67 [33.33–40.00] · IQR 2.33  | 1.00 [1.00–2.00] · IQR 0.00     |
| precomputed | 16          | ok (5/5) | 12411.24 [11569.91–13916.45] · IQR 91.58   | 0.69 [0.67–0.71] · IQR 0.01    | 4.88 [4.00–5.57] · IQR 0.32     | 9.29 [8.55–10.24] · IQR 0.35   | 13.02 [11.89–13.11] · IQR 0.43    | 18828.00 [18772.00–18860.00] · IQR 36.00     | 42.33 [40.56–46.99] · IQR 1.32  | 1.00 [1.00–1.00] · IQR 0.00     |
| precomputed | 64          | ok (5/5) | 12939.56 [12802.23–13281.08] · IQR 245.61  | 3.15 [3.11–3.18] · IQR 0.00    | 13.26 [12.87–13.33] · IQR 0.08  | 15.92 [15.70–16.72] · IQR 0.18 | 20.47 [20.15–20.94] · IQR 0.34    | 18980.00 [18904.00–19064.00] · IQR 64.00     | 46.26 [45.29–47.61] · IQR 0.81  | 2.00 [1.00–5.00] · IQR 1.00     |
| serialize   | 1           | ok (5/5) | 7096.72 [6711.84–7562.27] · IQR 393.38     | 0.11 [0.11–0.11] · IQR 0.00    | 0.15 [0.14–0.16] · IQR 0.00     | 0.42 [0.40–0.80] · IQR 0.09    | 6.30 [5.20–6.97] · IQR 1.00       | 18656.00 [18600.00–18692.00] · IQR 60.00     | 57.00 [54.26–60.66] · IQR 2.33  | 1.00 [1.00–1.00] · IQR 0.00     |
| serialize   | 16          | ok (5/5) | 8671.69 [8112.30–9251.45] · IQR 426.69     | 1.31 [1.30–1.35] · IQR 0.04    | 4.55 [3.43–5.76] · IQR 0.24     | 10.08 [10.03–10.78] · IQR 0.48 | 13.13 [12.49–13.94] · IQR 1.29    | 18740.00 [18692.00–18772.00] · IQR 36.00     | 82.95 [78.64–87.96] · IQR 1.76  | 2.00 [2.00–3.00] · IQR 1.00     |
| serialize   | 64          | ok (5/5) | 9072.79 [8461.21–9282.31] · IQR 209.04     | 5.80 [5.67–6.41] · IQR 0.25    | 16.18 [15.61–17.21] · IQR 0.52  | 21.00 [20.65–22.90] · IQR 0.80 | 24.66 [24.09–26.66] · IQR 1.45    | 18964.00 [18892.00–19048.00] · IQR 60.00     | 89.13 [86.49–91.79] · IQR 1.66  | 7.00 [6.00–10.00] · IQR 0.00    |
| generic     | 1           | ok (5/5) | 6891.13 [6510.44–7248.32] · IQR 249.30     | 0.11 [0.10–0.11] · IQR 0.00    | 0.16 [0.15–0.16] · IQR 0.00     | 0.82 [0.78–0.83] · IQR 0.03    | 6.02 [5.72–7.13] · IQR 0.54       | 17248.00 [17188.00–17280.00] · IQR 56.00     | 58.00 [54.66–60.33] · IQR 2.33  | 1.00 [1.00–2.00] · IQR 0.00     |
| generic     | 16          | ok (5/5) | 8706.76 [8342.25–9093.73] · IQR 427.28     | 1.29 [1.29–1.31] · IQR 0.01    | 3.56 [3.25–5.06] · IQR 1.06     | 10.53 [10.24–10.88] · IQR 0.28 | 12.93 [12.57–13.65] · IQR 0.72    | 17376.00 [17312.00–17408.00] · IQR 40.00     | 86.96 [81.96–87.94] · IQR 4.00  | 2.00 [2.00–3.00] · IQR 0.00     |
| generic     | 64          | ok (5/5) | 8706.10 [8401.35–9010.94] · IQR 335.16     | 6.17 [6.07–6.27] · IQR 0.15    | 16.46 [15.76–17.11] · IQR 0.89  | 21.57 [20.78–22.69] · IQR 0.56 | 25.36 [24.27–33.25] · IQR 2.35    | 17600.00 [17512.00–17684.00] · IQR 68.00     | 89.78 [85.81–89.82] · IQR 2.37  | 7.00 [7.00–8.00] · IQR 0.00     |
| parse       | 1           | ok (5/5) | 5311.92 [5295.56–5594.38] · IQR 197.23     | 0.15 [0.15–0.15] · IQR 0.00    | 0.20 [0.19–0.20] · IQR 0.00     | 0.88 [0.85–0.90] · IQR 0.02    | 6.50 [4.59–6.76] · IQR 1.41       | 19440.00 [19376.00–19476.00] · IQR 60.00     | 69.66 [68.33–72.33] · IQR 2.34  | 1.00 [1.00–3.00] · IQR 2.00     |
| parse       | 16          | ok (5/5) | 6595.35 [6394.67–6803.12] · IQR 147.43     | 1.96 [1.91–1.98] · IQR 0.01    | 4.46 [4.34–4.68] · IQR 0.07     | 9.20 [8.03–10.41] · IQR 0.29   | 13.37 [11.64–15.37] · IQR 1.03    | 19628.00 [19528.00–19660.00] · IQR 40.00     | 94.90 [92.60–95.25] · IQR 0.96  | 3.00 [3.00–5.00] · IQR 0.00     |
| parse       | 64          | ok (5/5) | 6664.99 [6340.50–6802.25] · IQR 194.59     | 8.82 [8.47–8.83] · IQR 0.12    | 18.82 [16.83–19.94] · IQR 0.93  | 22.50 [21.62–23.66] · IQR 0.90 | 27.86 [25.13–46.19] · IQR 1.75    | 20044.00 [19948.00–20128.00] · IQR 72.00     | 99.02 [98.32–99.69] · IQR 1.02  | 10.00 [9.00–11.00] · IQR 0.00   |
| transform   | 1           | ok (5/5) | 7806.34 [7615.01–8538.61] · IQR 163.08     | 0.10 [0.10–0.10] · IQR 0.00    | 0.14 [0.12–0.14] · IQR 0.00     | 0.67 [0.52–0.75] · IQR 0.05    | 4.83 [3.99–6.26] · IQR 1.78       | 19616.00 [19552.00–19648.00] · IQR 52.00     | 61.66 [59.64–63.66] · IQR 2.00  | 1.00 [1.00–1.00] · IQR 0.00     |
| transform   | 16          | ok (5/5) | 10309.99 [9463.22–10738.26] · IQR 932.23   | 1.24 [1.17–1.29] · IQR 0.05    | 2.76 [2.64–4.01] · IQR 1.18     | 8.96 [7.81–9.71] · IQR 1.09    | 12.29 [11.38–13.90] · IQR 0.70    | 19744.00 [19680.00–19776.00] · IQR 36.00     | 89.63 [84.96–91.63] · IQR 5.99  | 2.00 [2.00–3.00] · IQR 0.00     |
| transform   | 64          | ok (5/5) | 9765.72 [9541.46–11203.21] · IQR 472.12    | 5.63 [5.24–5.72] · IQR 0.07    | 14.15 [10.23–14.83] · IQR 0.41  | 19.52 [14.91–19.84] · IQR 1.32 | 23.61 [20.49–37.87] · IQR 0.60    | 20156.00 [19972.00–20248.00] · IQR 148.00    | 90.82 [87.49–95.15] · IQR 0.71  | 6.00 [5.00–9.00] · IQR 3.00     |
| slice       | 1           | ok (5/5) | 10517.51 [10211.93–10927.90] · IQR 294.43  | 0.08 [0.08–0.08] · IQR 0.00    | 0.10 [0.10–0.10] · IQR 0.00     | 0.24 [0.22–0.25] · IQR 0.01    | 3.44 [3.02–3.67] · IQR 0.41       | 21032.00 [20980.00–21068.00] · IQR 60.00     | 61.00 [60.00–61.57] · IQR 0.33  | 1.00 [1.00–1.00] · IQR 0.00     |
| slice       | 16          | ok (5/5) | 14371.02 [13719.43–15131.59] · IQR 1017.09 | 0.93 [0.92–0.93] · IQR 0.01    | 1.87 [1.85–1.88] · IQR 0.00     | 4.09 [2.42–6.06] · IQR 3.13    | 9.81 [3.06–11.22] · IQR 6.11      | 21116.00 [21064.00–21148.00] · IQR 36.00     | 93.97 [89.97–99.63] · IQR 9.35  | 2.00 [1.00–3.00] · IQR 0.00     |
| slice       | 64          | ok (5/5) | 15054.66 [14752.25–15601.42] · IQR 412.91  | 3.85 [3.79–3.93] · IQR 0.01    | 6.92 [5.13–7.72] · IQR 1.60     | 12.57 [8.06–13.58] · IQR 0.34  | 17.34 [11.09–18.47] · IQR 2.84    | 21344.00 [21268.00–21432.00] · IQR 56.00     | 96.21 [94.21–100.17] · IQR 1.99 | 5.00 [4.00–9.00] · IQR 3.00     |
| regexp      | 1           | ok (5/5) | 1036.21 [1016.24–1039.25] · IQR 11.76      | 0.90 [0.90–0.93] · IQR 0.03    | 1.41 [1.39–1.44] · IQR 0.02     | 1.61 [1.53–1.69] · IQR 0.12    | 2.40 [2.28–2.75] · IQR 0.39       | 18100.00 [18032.00–18136.00] · IQR 56.00     | 95.33 [95.32–95.65] · IQR 0.32  | 2.00 [1.00–4.00] · IQR 0.00     |
| regexp      | 16          | ok (5/5) | 1044.52 [1035.17–1089.64] · IQR 26.08      | 14.24 [13.74–14.34] · IQR 0.32 | 28.00 [27.10–28.29] · IQR 0.64  | 29.36 [28.11–29.61] · IQR 0.75 | 30.42 [28.67–40.87] · IQR 2.06    | 18168.00 [18108.00–18196.00] · IQR 36.00     | 99.86 [99.84–100.17] · IQR 0.02 | 13.00 [11.00–19.00] · IQR 2.00  |
| regexp      | 64          | ok (5/5) | 1045.44 [1026.65–1067.73] · IQR 23.76      | 60.86 [59.60–61.60] · IQR 0.76 | 65.22 [61.67–66.35] · IQR 2.58  | 69.32 [62.05–83.04] · IQR 7.87 | 120.84 [117.82–123.02] · IQR 2.35 | 18352.00 [18260.00–18432.00] · IQR 68.00     | 99.74 [99.71–99.95] · IQR 0.20  | 50.00 [42.00–58.00] · IQR 5.00  |
| url         | 1           | ok (5/5) | 8925.61 [8483.15–9319.47] · IQR 274.91     | 0.10 [0.10–0.10] · IQR 0.00    | 0.13 [0.12–0.13] · IQR 0.00     | 0.24 [0.17–0.47] · IQR 0.22    | 1.15 [0.97–1.20] · IQR 0.12       | 18668.00 [18604.00–18700.00] · IQR 56.00     | 67.32 [67.00–68.33] · IQR 0.67  | 1.00 [1.00–1.00] · IQR 0.00     |
| url         | 16          | ok (5/5) | 12424.68 [12212.43–12526.11] · IQR 113.42  | 1.13 [1.12–1.13] · IQR 0.02    | 2.24 [2.20–2.24] · IQR 0.03     | 2.88 [2.83–3.19] · IQR 0.05    | 3.51 [3.27–4.07] · IQR 0.17       | 18756.00 [18696.00–18788.00] · IQR 36.00     | 99.62 [99.29–99.96] · IQR 0.33  | 2.00 [2.00–4.00] · IQR 0.00     |
| url         | 64          | ok (5/5) | 12170.84 [12096.21–12298.05] · IQR 150.44  | 5.00 [4.97–5.06] · IQR 0.05    | 6.23 [6.07–6.27] · IQR 0.06     | 10.22 [10.06–10.25] · IQR 0.18 | 11.22 [11.03–16.91] · IQR 5.20    | 18964.00 [18864.00–19076.00] · IQR 100.00    | 99.83 [99.46–100.16] · IQR 0.34 | 6.00 [5.00–6.00] · IQR 0.00     |
| file        | 1           | ok (5/5) | 5571.08 [5348.16–6079.68] · IQR 639.51     | 0.13 [0.13–0.13] · IQR 0.00    | 0.22 [0.18–0.29] · IQR 0.04     | 0.73 [0.60–0.88] · IQR 0.12    | 7.37 [6.03–7.86] · IQR 1.23       | 17876.00 [17816.00–17908.00] · IQR 52.00     | 59.00 [55.66–61.00] · IQR 5.01  | 1.00 [1.00–3.00] · IQR 1.00     |
| file        | 16          | ok (5/5) | 7616.08 [6654.72–8199.10] · IQR 613.84     | 1.61 [1.58–1.65] · IQR 0.05    | 5.16 [3.91–7.19] · IQR 2.18     | 10.43 [9.83–11.58] · IQR 0.76  | 14.10 [12.77–14.98] · IQR 1.48    | 17920.00 [17864.00–17952.00] · IQR 32.00     | 84.29 [78.95–88.28] · IQR 4.17  | 2.00 [2.00–3.00] · IQR 0.00     |
| file        | 64          | ok (5/5) | 8151.98 [7656.01–8186.78] · IQR 187.31     | 7.02 [6.85–7.24] · IQR 0.18    | 16.99 [16.14–17.51] · IQR 0.69  | 22.02 [21.37–22.54] · IQR 0.27 | 25.53 [24.30–27.78] · IQR 0.66    | 18156.00 [18104.00–18232.00] · IQR 64.00     | 91.80 [90.79–93.12] · IQR 0.93  | 7.00 [7.00–13.00] · IQR 1.00    |
| promises    | 1           | ok (5/5) | 2663.71 [2571.72–2809.15] · IQR 89.74      | 0.29 [0.28–0.30] · IQR 0.01    | 0.73 [0.67–0.77] · IQR 0.06     | 1.27 [1.03–2.02] · IQR 0.21    | 8.33 [8.00–9.27] · IQR 0.41       | 17856.00 [17796.00–17892.00] · IQR 60.00     | 69.33 [66.99–74.33] · IQR 5.05  | 2.00 [1.00–2.00] · IQR 1.00     |
| promises    | 16          | ok (5/5) | 3242.69 [2965.79–3402.97] · IQR 264.87     | 4.14 [4.02–4.47] · IQR 0.17    | 10.01 [8.74–11.62] · IQR 2.31   | 14.27 [13.49–15.60] · IQR 1.10 | 18.81 [18.21–20.39] · IQR 1.44    | 18104.00 [18004.00–18116.00] · IQR 44.00     | 94.53 [91.20–95.54] · IQR 2.33  | 5.00 [4.00–11.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 3432.86 [3183.96–3508.26] · IQR 118.44     | 17.45 [16.72–18.64] · IQR 0.66 | 29.50 [29.22–32.39] · IQR 1.44  | 35.82 [33.85–43.05] · IQR 4.41 | 46.85 [42.73–49.76] · IQR 6.50    | 18232.00 [18128.00–18296.00] · IQR 48.00     | 99.79 [99.51–100.15] · IQR 0.05 | 23.00 [21.00–41.00] · IQR 2.00  |
| mixed       | 1           | ok (5/5) | 1402.54 [1374.85–1426.38] · IQR 27.16      | 0.65 [0.63–0.65] · IQR 0.01    | 1.18 [1.05–1.27] · IQR 0.15     | 1.46 [1.33–1.56] · IQR 0.10    | 5.91 [4.95–6.62] · IQR 0.71       | 18232.00 [18136.00–18232.00] · IQR 60.00     | 90.65 [89.98–90.99] · IQR 0.33  | 2.00 [1.00–3.00] · IQR 2.00     |
| mixed       | 16          | ok (5/5) | 1498.54 [1456.00–1527.07] · IQR 25.67      | 9.86 [9.70–10.06] · IQR 0.17   | 19.39 [19.18–19.99] · IQR 0.26  | 20.60 [20.11–21.10] · IQR 0.63 | 25.58 [24.95–28.54] · IQR 1.15    | 18280.00 [18224.00–18360.00] · IQR 36.00     | 99.68 [99.66–100.33] · IQR 0.35 | 11.00 [10.00–16.00] · IQR 3.00  |
| mixed       | 64          | ok (5/5) | 1476.43 [1415.37–1509.16] · IQR 63.28      | 41.74 [41.16–44.15] · IQR 1.28 | 51.09 [47.86–51.75] · IQR 2.25  | 82.57 [81.16–87.60] · IQR 3.63 | 91.78 [88.83–118.69] · IQR 1.10   | 18520.00 [18400.00–18604.00] · IQR 64.00     | 99.91 [99.55–100.23] · IQR 0.15 | 33.00 [29.00–56.00] · IQR 16.00 |
| postgres    | 1           | ok (5/5) | 3135.22 [3099.27–3219.49] · IQR 102.82     | 0.29 [0.28–0.30] · IQR 0.01    | 0.34 [0.33–0.35] · IQR 0.01     | 2.05 [2.01–2.10] · IQR 0.05    | 2.25 [2.23–2.35] · IQR 0.10       | 30932.00 [30872.00–30972.00] · IQR 60.00     | 62.00 [61.66–63.33] · IQR 1.34  | 2.00 [1.00–2.00] · IQR 0.00     |
| postgres    | 16          | ok (5/5) | 6356.62 [6289.45–6470.22] · IQR 62.65      | 2.37 [2.35–2.38] · IQR 0.03    | 4.38 [4.12–4.49] · IQR 0.24     | 4.69 [4.63–5.23] · IQR 0.09    | 5.97 [5.12–9.01] · IQR 1.15       | 49996.00 [47600.00–51936.00] · IQR 4272.00   | 99.60 [99.57–99.93] · IQR 0.33  | 2.00 [2.00–3.00] · IQR 1.00     |
| postgres    | 64          | ok (5/5) | 4290.12 [4282.35–4378.52] · IQR 80.66      | 13.95 [13.88–14.24] · IQR 0.15 | 27.98 [17.27–28.80] · IQR 10.16 | 30.67 [29.91–31.14] · IQR 0.70 | 31.88 [31.05–37.57] · IQR 1.44    | 101940.00 [97640.00–101944.00] · IQR 4096.00 | 99.88 [99.58–99.90] · IQR 0.29  | 15.00 [7.00–16.00] · IQR 2.00   |

</details>

<details>
<summary>Node.js · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                         | p95                            | p99                            | p99.9                           | Peak RSS                                       | CPU %                           | Max drift (ms)               |
| ----------- | ----------- | -------- | ------------------------------------------ | --------------------------- | ------------------------------ | ------------------------------ | ------------------------------- | ---------------------------------------------- | ------------------------------- | ---------------------------- |
| static      | 1           | ok (5/5) | 20486.25 [19348.73–20958.66] · IQR 838.20  | 0.05 [0.05–0.05] · IQR 0.00 | 0.06 [0.05–0.06] · IQR 0.00    | 0.08 [0.06–0.08] · IQR 0.01    | 0.41 [0.30–0.88] · IQR 0.16     | 90512.00 [85472.00–90752.00] · IQR 3540.00     | 46.66 [46.33–49.66] · IQR 0.33  | 1.00 [0.00–1.00] · IQR 0.00  |
| static      | 16          | ok (5/5) | 29594.99 [29092.06–30009.56] · IQR 387.31  | 0.50 [0.49–0.50] · IQR 0.00 | 0.98 [0.97–0.99] · IQR 0.01    | 1.08 [1.05–1.46] · IQR 0.18    | 1.99 [1.85–3.09] · IQR 1.06     | 92548.00 [91656.00–96168.00] · IQR 2928.00     | 63.33 [62.99–64.66] · IQR 0.00  | 1.00 [0.00–1.00] · IQR 1.00  |
| static      | 64          | ok (5/5) | 28313.83 [27599.18–28952.95] · IQR 878.98  | 2.19 [2.12–2.23] · IQR 0.02 | 2.98 [2.71–3.41] · IQR 0.20    | 4.35 [4.26–4.59] · IQR 0.10    | 7.26 [5.21–10.58] · IQR 1.61    | 89832.00 [88700.00–96256.00] · IQR 7128.00     | 61.97 [61.31–62.97] · IQR 1.00  | 1.00 [0.00–4.00] · IQR 0.00  |
| precomputed | 1           | ok (5/5) | 11242.95 [10032.19–12193.60] · IQR 1375.25 | 0.06 [0.06–0.06] · IQR 0.00 | 0.10 [0.09–0.10] · IQR 0.01    | 0.26 [0.25–0.33] · IQR 0.00    | 6.21 [5.78–7.81] · IQR 0.77     | 88208.00 [83384.00–88404.00] · IQR 712.00      | 36.67 [31.00–39.29] · IQR 4.67  | 1.00 [1.00–2.00] · IQR 1.00  |
| precomputed | 16          | ok (5/5) | 13687.93 [12886.67–14474.96] · IQR 899.20  | 0.64 [0.64–0.66] · IQR 0.00 | 4.70 [3.60–5.22] · IQR 0.83    | 10.19 [9.34–10.26] · IQR 0.33  | 13.32 [12.73–15.24] · IQR 0.59  | 91288.00 [88252.00–97304.00] · IQR 2816.00     | 41.66 [39.33–44.58] · IQR 2.34  | 1.00 [1.00–2.00] · IQR 0.00  |
| precomputed | 64          | ok (5/5) | 13852.60 [13643.91–14438.35] · IQR 143.96  | 2.88 [2.84–2.93] · IQR 0.02 | 13.60 [12.88–14.12] · IQR 0.75 | 16.96 [15.98–17.52] · IQR 0.78 | 21.66 [20.46–26.99] · IQR 0.73  | 96836.00 [88456.00–97376.00] · IQR 480.00      | 46.11 [43.97–47.20] · IQR 1.67  | 1.00 [1.00–5.00] · IQR 3.00  |
| serialize   | 1           | ok (5/5) | 9977.92 [9431.35–10275.06] · IQR 327.42    | 0.07 [0.07–0.07] · IQR 0.00 | 0.11 [0.11–0.12] · IQR 0.00    | 0.26 [0.25–0.28] · IQR 0.02    | 6.11 [5.68–6.48] · IQR 0.37     | 88656.00 [87084.00–88656.00] · IQR 720.00      | 45.33 [43.22–51.00] · IQR 3.02  | 1.00 [1.00–2.00] · IQR 1.00  |
| serialize   | 16          | ok (5/5) | 14109.36 [11935.35–17071.19] · IQR 306.34  | 0.62 [0.60–0.65] · IQR 0.03 | 4.17 [1.84–5.92] · IQR 1.00    | 10.02 [9.06–10.61] · IQR 0.60  | 12.58 [11.42–14.51] · IQR 2.16  | 96560.00 [95164.00–98888.00] · IQR 2404.00     | 61.63 [54.98–71.31] · IQR 5.41  | 1.00 [1.00–6.00] · IQR 1.00  |
| serialize   | 64          | ok (5/5) | 14584.00 [13878.39–14909.09] · IQR 691.07  | 2.93 [2.81–3.21] · IQR 0.19 | 13.34 [13.19–14.05] · IQR 0.53 | 18.45 [17.83–19.08] · IQR 0.62 | 21.62 [20.90–27.25] · IQR 0.49  | 96488.00 [95072.00–113128.00] · IQR 2412.00    | 64.87 [64.45–65.93] · IQR 1.01  | 2.00 [1.00–4.00] · IQR 0.00  |
| generic     | 1           | ok (5/5) | 10182.93 [9981.95–10810.04] · IQR 141.08   | 0.07 [0.07–0.07] · IQR 0.00 | 0.11 [0.10–0.14] · IQR 0.00    | 0.24 [0.23–0.28] · IQR 0.02    | 5.85 [5.71–6.52] · IQR 0.15     | 86220.00 [84428.00–86252.00] · IQR 752.00      | 45.29 [43.67–49.66] · IQR 2.33  | 1.00 [1.00–2.00] · IQR 0.00  |
| generic     | 16          | ok (5/5) | 14490.81 [13147.16–15150.06] · IQR 768.73  | 0.63 [0.61–0.64] · IQR 0.01 | 4.11 [2.20–4.55] · IQR 0.53    | 9.74 [8.87–9.93] · IQR 0.35    | 12.43 [12.16–13.89] · IQR 0.58  | 96704.00 [95532.00–98860.00] · IQR 2252.00     | 62.91 [60.99–66.98] · IQR 1.11  | 1.00 [1.00–5.00] · IQR 0.00  |
| generic     | 64          | ok (5/5) | 14417.22 [13858.85–15045.46] · IQR 692.68  | 2.92 [2.67–3.65] · IQR 0.21 | 13.44 [13.25–13.77] · IQR 0.13 | 17.94 [16.74–18.98] · IQR 0.27 | 21.62 [21.29–23.69] · IQR 0.52  | 96988.00 [95096.00–113436.00] · IQR 17444.00   | 64.63 [63.24–67.08] · IQR 1.90  | 1.00 [1.00–4.00] · IQR 1.00  |
| parse       | 1           | ok (5/5) | 8166.03 [7441.31–8490.43] · IQR 735.55     | 0.10 [0.10–0.10] · IQR 0.00 | 0.14 [0.12–0.18] · IQR 0.02    | 0.30 [0.27–0.41] · IQR 0.02    | 6.47 [4.59–7.25] · IQR 1.02     | 87988.00 [86620.00–89272.00] · IQR 1420.00     | 60.66 [57.67–62.00] · IQR 2.00  | 1.00 [1.00–3.00] · IQR 1.00  |
| parse       | 16          | ok (5/5) | 9972.23 [9901.56–10183.88] · IQR 238.02    | 1.25 [1.23–1.26] · IQR 0.01 | 2.90 [2.75–3.34] · IQR 0.10    | 9.77 [8.69–10.24] · IQR 1.09   | 13.31 [12.28–13.77] · IQR 0.89  | 97848.00 [97848.00–99212.00] · IQR 604.00      | 85.31 [84.63–85.96] · IQR 0.66  | 1.00 [1.00–3.00] · IQR 0.00  |
| parse       | 64          | ok (5/5) | 10345.52 [9592.04–10586.15] · IQR 283.51   | 5.37 [5.28–5.67] · IQR 0.11 | 14.53 [13.51–14.86] · IQR 0.87 | 19.40 [17.91–20.46] · IQR 2.25 | 23.87 [22.53–24.22] · IQR 0.67  | 114748.00 [114572.00–116556.00] · IQR 1040.00  | 90.09 [89.16–91.16] · IQR 1.40  | 5.00 [5.00–11.00] · IQR 0.00 |
| transform   | 1           | ok (5/5) | 10940.03 [9398.31–11638.28] · IQR 753.16   | 0.07 [0.07–0.07] · IQR 0.00 | 0.09 [0.09–0.15] · IQR 0.01    | 0.26 [0.25–0.32] · IQR 0.01    | 6.14 [5.17–7.23] · IQR 1.85     | 89284.00 [87396.00–89284.00] · IQR 884.00      | 45.66 [44.67–48.64] · IQR 2.33  | 1.00 [1.00–3.00] · IQR 0.00  |
| transform   | 16          | ok (5/5) | 15737.13 [14305.59–17718.72] · IQR 670.99  | 0.64 [0.54–0.66] · IQR 0.07 | 3.47 [1.67–4.42] · IQR 0.50    | 9.51 [9.46–9.91] · IQR 0.24    | 13.14 [11.96–13.69] · IQR 0.26  | 92620.00 [85000.00–95176.00] · IQR 1340.00     | 63.99 [62.86–69.65] · IQR 1.22  | 1.00 [1.00–4.00] · IQR 1.00  |
| transform   | 64          | ok (5/5) | 17208.00 [16551.69–17747.50] · IQR 798.66  | 2.80 [2.65–2.97] · IQR 0.07 | 10.86 [9.75–12.49] · IQR 0.86  | 15.54 [14.66–16.09] · IQR 0.95 | 20.63 [19.22–21.37] · IQR 0.44  | 97872.00 [95192.00–114024.00] · IQR 17444.00   | 70.62 [68.03–71.29] · IQR 0.65  | 2.00 [1.00–10.00] · IQR 4.00 |
| slice       | 1           | ok (5/5) | 17937.73 [16650.53–18010.40] · IQR 1121.49 | 0.05 [0.05–0.05] · IQR 0.00 | 0.06 [0.06–0.07] · IQR 0.00    | 0.08 [0.08–0.17] · IQR 0.09    | 0.28 [0.28–1.05] · IQR 0.75     | 86808.00 [85876.00–88052.00] · IQR 64.00       | 51.00 [46.59–53.33] · IQR 0.67  | 1.00 [0.00–2.00] · IQR 0.00  |
| slice       | 16          | ok (5/5) | 28260.72 [26330.00–28452.60] · IQR 109.68  | 0.52 [0.52–0.55] · IQR 0.01 | 1.03 [1.01–1.08] · IQR 0.03    | 1.22 [1.13–1.53] · IQR 0.35    | 2.14 [1.75–7.00] · IQR 1.69     | 91640.00 [90456.00–98156.00] · IQR 2996.00     | 81.99 [78.66–83.66] · IQR 0.33  | 1.00 [0.00–1.00] · IQR 0.00  |
| slice       | 64          | ok (5/5) | 25959.26 [23497.00–26926.18] · IQR 609.91  | 2.29 [2.25–2.31] · IQR 0.05 | 3.60 [3.40–4.98] · IQR 0.70    | 6.88 [4.68–12.29] · IQR 3.09   | 12.75 [6.17–15.47] · IQR 0.70   | 95232.00 [93812.00–96112.00] · IQR 1304.00     | 77.97 [71.63–79.30] · IQR 2.67  | 1.00 [0.00–3.00] · IQR 1.00  |
| regexp      | 1           | ok (5/5) | 15424.15 [13875.61–15522.60] · IQR 475.28  | 0.06 [0.06–0.06] · IQR 0.00 | 0.08 [0.08–0.08] · IQR 0.00    | 0.17 [0.17–0.19] · IQR 0.01    | 0.31 [0.25–1.98] · IQR 0.77     | 87784.00 [86700.00–88224.00] · IQR 124.00      | 55.66 [51.67–58.33] · IQR 0.67  | 0.00 [0.00–1.00] · IQR 1.00  |
| regexp      | 16          | ok (5/5) | 28217.67 [25419.98–28872.60] · IQR 2455.12 | 0.48 [0.47–0.50] · IQR 0.01 | 0.93 [0.93–0.99] · IQR 0.05    | 1.73 [1.21–4.27] · IQR 0.94    | 7.29 [2.14–10.68] · IQR 5.34    | 102808.00 [98576.00–104664.00] · IQR 3772.00   | 95.98 [87.31–98.64] · IQR 5.01  | 1.00 [1.00–3.00] · IQR 0.00  |
| regexp      | 64          | ok (5/5) | 28548.61 [28014.45–29797.74] · IQR 1094.86 | 2.10 [2.06–2.17] · IQR 0.04 | 3.68 [3.50–3.85] · IQR 0.20    | 5.38 [4.64–6.02] · IQR 0.79    | 10.83 [6.16–17.88] · IQR 4.60   | 115944.00 [97632.00–120032.00] · IQR 3808.00   | 99.62 [96.28–99.91] · IQR 2.34  | 2.00 [1.00–9.00] · IQR 1.00  |
| url         | 1           | ok (5/5) | 19069.13 [18240.83–19481.54] · IQR 482.67  | 0.05 [0.05–0.05] · IQR 0.00 | 0.06 [0.06–0.06] · IQR 0.00    | 0.09 [0.07–0.12] · IQR 0.04    | 0.40 [0.34–0.95] · IQR 0.12     | 88012.00 [83832.00–88412.00] · IQR 92.00       | 47.33 [47.00–50.33] · IQR 0.67  | 1.00 [0.00–2.00] · IQR 1.00  |
| url         | 16          | ok (5/5) | 28450.72 [28339.16–28944.71] · IQR 396.84  | 0.51 [0.51–0.52] · IQR 0.00 | 1.01 [1.00–1.02] · IQR 0.01    | 1.27 [1.12–1.49] · IQR 0.20    | 2.48 [1.90–3.61] · IQR 0.83     | 86084.00 [85344.00–89916.00] · IQR 2804.00     | 68.33 [67.66–69.99] · IQR 1.33  | 0.00 [0.00–1.00] · IQR 1.00  |
| url         | 64          | ok (5/5) | 27414.25 [26778.06–28080.28] · IQR 603.09  | 2.20 [2.19–2.25] · IQR 0.06 | 3.10 [3.02–3.41] · IQR 0.18    | 4.52 [4.35–4.94] · IQR 0.20    | 7.64 [5.68–9.93] · IQR 2.45     | 92632.00 [91740.00–99136.00] · IQR 7140.00     | 66.30 [65.96–66.64] · IQR 0.66  | 0.00 [0.00–3.00] · IQR 1.00  |
| file        | 1           | ok (5/5) | 7530.72 [7211.98–8519.15] · IQR 142.79     | 0.10 [0.10–0.10] · IQR 0.00 | 0.14 [0.13–0.15] · IQR 0.01    | 0.46 [0.41–0.50] · IQR 0.03    | 6.26 [4.32–6.78] · IQR 0.80     | 96464.00 [95324.00–97372.00] · IQR 1224.00     | 51.67 [50.66–58.00] · IQR 5.33  | 1.00 [1.00–2.00] · IQR 0.00  |
| file        | 16          | ok (5/5) | 11710.86 [11115.43–12695.54] · IQR 225.10  | 0.88 [0.87–0.90] · IQR 0.01 | 4.74 [3.25–5.22] · IQR 0.38    | 9.99 [9.61–10.64] · IQR 0.15   | 13.72 [12.13–14.57] · IQR 1.98  | 116304.00 [104612.00–117376.00] · IQR 12764.00 | 70.31 [68.27–76.98] · IQR 2.66  | 1.00 [1.00–3.00] · IQR 1.00  |
| file        | 64          | ok (5/5) | 12978.84 [12487.05–13140.52] · IQR 187.11  | 3.44 [3.34–3.52] · IQR 0.06 | 13.99 [13.86–14.33] · IQR 0.36 | 16.99 [16.48–18.31] · IQR 0.53 | 23.10 [22.17–23.63] · IQR 1.43  | 158516.00 [127896.00–158516.00] · IQR 30620.00 | 74.54 [71.83–77.92] · IQR 2.05  | 4.00 [2.00–9.00] · IQR 2.00  |
| promises    | 1           | ok (5/5) | 4700.96 [4525.85–4740.78] · IQR 21.75      | 0.16 [0.16–0.17] · IQR 0.00 | 0.25 [0.24–0.28] · IQR 0.02    | 0.59 [0.51–0.73] · IQR 0.18    | 7.30 [6.86–8.50] · IQR 0.80     | 97984.00 [96948.00–97984.00] · IQR 0.00        | 59.00 [57.66–64.99] · IQR 2.67  | 1.00 [1.00–2.00] · IQR 0.00  |
| promises    | 16          | ok (5/5) | 5241.89 [4927.05–6237.71] · IQR 620.87     | 2.18 [2.10–2.20] · IQR 0.05 | 9.09 [5.72–9.94] · IQR 2.85    | 12.54 [11.24–12.75] · IQR 0.39 | 14.61 [12.81–16.63] · IQR 1.39  | 120396.00 [119856.00–120620.00] · IQR 76.00    | 75.50 [71.61–85.59] · IQR 10.16 | 3.00 [1.00–6.00] · IQR 3.00  |
| promises    | 64          | ok (5/5) | 6074.72 [5983.56–6175.97] · IQR 123.79     | 9.02 [8.83–9.29] · IQR 0.22 | 22.13 [21.48–22.42] · IQR 0.92 | 25.19 [24.36–26.16] · IQR 0.65 | 28.92 [26.14–40.53] · IQR 2.29  | 162272.00 [161844.00–162272.00] · IQR 428.00   | 90.13 [89.60–92.16] · IQR 1.40  | 7.00 [6.00–17.00] · IQR 1.00 |
| mixed       | 1           | ok (5/5) | 6662.29 [6453.44–6925.07] · IQR 108.11     | 0.13 [0.13–0.14] · IQR 0.00 | 0.16 [0.15–0.18] · IQR 0.01    | 0.36 [0.32–0.44] · IQR 0.05    | 3.72 [2.40–4.21] · IQR 0.32     | 95692.00 [95692.00–95692.00] · IQR 0.00        | 70.66 [70.00–76.33] · IQR 0.33  | 1.00 [1.00–2.00] · IQR 0.00  |
| mixed       | 16          | ok (5/5) | 8731.39 [8698.40–8943.76] · IQR 159.60     | 1.64 [1.63–1.74] · IQR 0.05 | 2.10 [1.99–2.46] · IQR 0.23    | 7.57 [3.63–8.76] · IQR 2.22    | 12.12 [4.79–12.80] · IQR 0.69   | 98036.00 [97700.00–107952.00] · IQR 9884.00    | 94.29 [91.29–99.61] · IQR 1.99  | 1.00 [1.00–3.00] · IQR 1.00  |
| mixed       | 64          | ok (5/5) | 8780.87 [8301.68–9058.10] · IQR 315.37     | 7.06 [6.93–7.27] · IQR 0.21 | 8.25 [7.82–12.82] · IQR 2.23   | 13.93 [8.94–18.51] · IQR 6.85  | 18.97 [15.32–37.57] · IQR 14.40 | 160300.00 [121544.00–161676.00] · IQR 1276.00  | 99.78 [96.48–100.13] · IQR 1.05 | 6.00 [5.00–10.00] · IQR 3.00 |
| postgres    | 1           | ok (5/5) | 7187.70 [6548.59–7269.99] · IQR 145.78     | 0.14 [0.13–0.14] · IQR 0.00 | 0.16 [0.16–0.18] · IQR 0.00    | 0.19 [0.17–0.44] · IQR 0.09    | 0.87 [0.80–2.19] · IQR 0.08     | 143804.00 [142912.00–144708.00] · IQR 380.00   | 37.33 [36.32–43.00] · IQR 1.00  | 1.00 [0.00–1.00] · IQR 1.00  |
| postgres    | 16          | ok (5/5) | 22556.78 [22410.37–23441.31] · IQR 616.67  | 0.66 [0.65–0.67] · IQR 0.01 | 1.02 [0.96–1.06] · IQR 0.07    | 1.51 [1.37–1.78] · IQR 0.06    | 2.34 [1.83–4.33] · IQR 2.19     | 149796.00 [146636.00–152056.00] · IQR 3444.00  | 85.99 [84.65–86.31] · IQR 1.00  | 0.00 [0.00–2.00] · IQR 2.00  |
| postgres    | 64          | ok (5/5) | 22394.24 [22193.69–22678.73] · IQR 283.42  | 2.72 [2.69–2.73] · IQR 0.01 | 3.85 [3.71–3.91] · IQR 0.16    | 4.71 [4.25–5.34] · IQR 0.26    | 7.09 [5.45–8.65] · IQR 2.21     | 146544.00 [142776.00–148140.00] · IQR 3508.00  | 85.92 [85.23–86.58] · IQR 0.68  | 1.00 [0.00–2.00] · IQR 1.00  |

</details>

<details>
<summary>Bun · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                         | p95                            | p99                            | p99.9                          | Peak RSS                                    | CPU %                          | Max drift (ms)                 |
| ----------- | ----------- | -------- | ------------------------------------------ | --------------------------- | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------------------- | ------------------------------ | ------------------------------ |
| static      | 1           | ok (5/5) | 21309.89 [21149.49–21747.72] · IQR 175.33  | 0.04 [0.04–0.04] · IQR 0.00 | 0.05 [0.05–0.05] · IQR 0.00    | 0.07 [0.06–0.09] · IQR 0.02    | 0.33 [0.27–0.53] · IQR 0.01    | 64032.00 [64032.00–64032.00] · IQR 0.00     | 43.00 [42.67–45.33] · IQR 0.33 | 1.00 [1.00–3.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 30038.18 [29124.34–30173.52] · IQR 206.28  | 0.49 [0.48–0.49] · IQR 0.00 | 0.96 [0.96–0.98] · IQR 0.00    | 1.11 [1.03–1.37] · IQR 0.18    | 2.37 [1.69–6.00] · IQR 0.86    | 66020.00 [66020.00–66020.00] · IQR 0.00     | 54.33 [53.66–56.66] · IQR 0.67 | 1.00 [1.00–2.00] · IQR 0.00    |
| static      | 64          | ok (5/5) | 29773.11 [29396.79–30046.61] · IQR 253.36  | 2.06 [2.04–2.09] · IQR 0.01 | 2.91 [2.59–2.99] · IQR 0.29    | 4.15 [4.08–4.18] · IQR 0.04    | 6.28 [4.41–8.41] · IQR 1.34    | 74444.00 [67164.00–75160.00] · IQR 2784.00  | 56.64 [54.65–57.64] · IQR 1.67 | 1.00 [1.00–1.00] · IQR 0.00    |
| precomputed | 1           | ok (5/5) | 13044.24 [11309.98–13562.67] · IQR 1425.41 | 0.06 [0.05–0.06] · IQR 0.00 | 0.08 [0.08–0.09] · IQR 0.00    | 0.22 [0.19–0.26] · IQR 0.04    | 5.70 [4.66–6.62] · IQR 1.29    | 63340.00 [63340.00–63340.00] · IQR 0.00     | 33.33 [28.67–36.67] · IQR 3.68 | 1.00 [1.00–1.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 14199.73 [12802.99–14734.93] · IQR 680.44  | 0.63 [0.62–0.68] · IQR 0.03 | 4.25 [3.97–4.65] · IQR 0.21    | 9.07 [8.69–9.14] · IQR 0.14    | 12.12 [11.76–12.65] · IQR 0.39 | 69716.00 [67920.00–69716.00] · IQR 1796.00  | 36.66 [32.66–39.33] · IQR 2.64 | 1.00 [1.00–2.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 14767.08 [13957.01–15936.13] · IQR 983.48  | 2.76 [2.67–2.84] · IQR 0.07 | 12.63 [11.83–12.94] · IQR 0.56 | 15.60 [14.59–19.28] · IQR 0.87 | 19.75 [17.94–32.77] · IQR 3.23 | 69796.00 [69796.00–69796.00] · IQR 0.00     | 41.31 [38.98–42.64] · IQR 2.28 | 1.00 [1.00–4.00] · IQR 1.00    |
| serialize   | 1           | ok (5/5) | 11793.88 [10187.74–13474.64] · IQR 909.33  | 0.06 [0.06–0.06] · IQR 0.00 | 0.09 [0.08–0.11] · IQR 0.01    | 0.33 [0.24–0.38] · IQR 0.09    | 5.53 [3.36–7.04] · IQR 0.65    | 78452.00 [71300.00–78452.00] · IQR 7152.00  | 39.00 [34.00–42.00] · IQR 4.07 | 1.00 [1.00–3.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 14045.48 [13902.54–16121.20] · IQR 528.61  | 0.65 [0.63–0.68] · IQR 0.01 | 3.75 [2.55–3.86] · IQR 0.06    | 8.35 [7.88–8.48] · IQR 0.07    | 11.38 [10.78–13.00] · IQR 0.28 | 85748.00 [77976.00–85748.00] · IQR 7772.00  | 50.66 [47.97–56.99] · IQR 3.64 | 1.00 [1.00–2.00] · IQR 0.00    |
| serialize   | 64          | ok (5/5) | 14950.32 [14683.42–15788.10] · IQR 459.77  | 2.77 [2.71–2.82] · IQR 0.03 | 11.24 [10.63–11.67] · IQR 0.43 | 13.82 [13.06–14.39] · IQR 0.11 | 18.41 [17.11–19.43] · IQR 1.10 | 98272.00 [84724.00–98272.00] · IQR 12452.00 | 54.54 [51.79–55.97] · IQR 2.55 | 1.00 [1.00–5.00] · IQR 1.00    |
| generic     | 1           | ok (5/5) | 11523.25 [11028.94–11977.74] · IQR 446.31  | 0.06 [0.06–0.06] · IQR 0.00 | 0.09 [0.09–0.10] · IQR 0.00    | 0.27 [0.26–0.33] · IQR 0.02    | 6.06 [5.73–6.33] · IQR 0.31    | 71396.00 [71396.00–71396.00] · IQR 0.00     | 37.33 [35.33–40.00] · IQR 1.04 | 1.00 [1.00–1.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 14556.02 [14029.92–16221.37] · IQR 1024.75 | 0.64 [0.62–0.65] · IQR 0.02 | 3.51 [2.96–4.10] · IQR 0.50    | 8.33 [7.81–8.69] · IQR 0.39    | 11.42 [9.89–11.69] · IQR 0.32  | 80080.00 [77968.00–82664.00] · IQR 4696.00  | 53.89 [48.27–55.97] · IQR 3.67 | 1.00 [1.00–2.00] · IQR 0.00    |
| generic     | 64          | ok (5/5) | 14360.26 [14220.96–14494.73] · IQR 15.83   | 2.84 [2.82–2.85] · IQR 0.02 | 12.15 [11.91–12.31] · IQR 0.19 | 15.05 [14.21–16.43] · IQR 0.78 | 20.55 [17.67–25.48] · IQR 3.56 | 96800.00 [83736.00–96800.00] · IQR 12972.00 | 52.58 [50.59–54.64] · IQR 2.20 | 2.00 [1.00–3.00] · IQR 2.00    |
| parse       | 1           | ok (5/5) | 9667.35 [8919.93–9888.48] · IQR 390.10     | 0.09 [0.09–0.09] · IQR 0.00 | 0.11 [0.11–0.12] · IQR 0.00    | 0.25 [0.24–0.31] · IQR 0.01    | 3.60 [2.99–5.46] · IQR 1.00    | 71608.00 [69996.00–71852.00] · IQR 1652.00  | 60.00 [56.33–60.67] · IQR 3.67 | 1.00 [1.00–1.00] · IQR 0.00    |
| parse       | 16          | ok (5/5) | 11040.30 [10370.80–11684.56] · IQR 789.96  | 1.05 [1.04–1.07] · IQR 0.02 | 3.70 [2.38–4.51] · IQR 1.06    | 9.04 [7.88–9.59] · IQR 1.29    | 11.75 [11.59–12.78] · IQR 0.91 | 88344.00 [78012.00–90036.00] · IQR 0.00     | 81.97 [77.97–86.96] · IQR 3.61 | 2.00 [2.00–4.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 11887.01 [11587.31–12305.21] · IQR 433.13  | 4.61 [4.51–4.76] · IQR 0.13 | 12.91 [11.89–12.99] · IQR 0.74 | 16.54 [15.45–17.30] · IQR 0.82 | 22.15 [20.08–22.56] · IQR 1.92 | 88232.00 [87232.00–88232.00] · IQR 1000.00  | 89.85 [87.52–90.17] · IQR 0.44 | 5.00 [4.00–10.00] · IQR 3.00   |
| transform   | 1           | ok (5/5) | 11664.55 [11018.09–13898.94] · IQR 1682.91 | 0.06 [0.06–0.06] · IQR 0.00 | 0.09 [0.08–0.09] · IQR 0.00    | 0.29 [0.21–0.34] · IQR 0.01    | 5.98 [3.87–6.93] · IQR 2.33    | 76680.00 [70852.00–76680.00] · IQR 0.00     | 39.67 [36.60–45.00] · IQR 7.67 | 1.00 [1.00–3.00] · IQR 0.00    |
| transform   | 16          | ok (5/5) | 15940.05 [15807.76–18907.99] · IQR 1675.42 | 0.62 [0.60–0.65] · IQR 0.03 | 1.89 [1.23–3.55] · IQR 0.60    | 8.24 [6.96–9.12] · IQR 1.22    | 12.35 [11.76–13.17] · IQR 0.71 | 84220.00 [75940.00–84220.00] · IQR 8280.00  | 58.65 [56.66–60.66] · IQR 1.69 | 1.00 [1.00–2.00] · IQR 1.00    |
| transform   | 64          | ok (5/5) | 15633.56 [14717.59–17360.05] · IQR 1283.81 | 2.69 [2.60–2.92] · IQR 0.17 | 12.38 [11.21–13.31] · IQR 0.79 | 15.36 [14.57–17.47] · IQR 1.72 | 21.40 [18.80–23.95] · IQR 3.13 | 89980.00 [76336.00–91592.00] · IQR 1612.00  | 57.97 [52.62–58.23] · IQR 1.63 | 2.00 [2.00–4.00] · IQR 1.00    |
| slice       | 1           | ok (5/5) | 17449.08 [17094.31–17973.42] · IQR 651.66  | 0.05 [0.05–0.05] · IQR 0.00 | 0.07 [0.07–0.07] · IQR 0.00    | 0.17 [0.08–0.17] · IQR 0.08    | 0.35 [0.32–0.80] · IQR 0.06    | 67076.00 [67076.00–67076.00] · IQR 0.00     | 47.67 [47.33–50.33] · IQR 0.33 | 1.00 [1.00–2.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 25340.20 [24713.43–26526.56] · IQR 996.55  | 0.56 [0.56–0.56] · IQR 0.00 | 1.11 [1.11–1.12] · IQR 0.01    | 1.71 [1.18–2.00] · IQR 0.33    | 6.29 [1.84–9.42] · IQR 5.05    | 75988.00 [71028.00–80240.00] · IQR 0.00     | 69.32 [66.32–69.99] · IQR 0.67 | 1.00 [1.00–2.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 25602.97 [23135.68–26377.88] · IQR 1021.57 | 2.35 [2.30–2.37] · IQR 0.03 | 3.73 [3.45–5.13] · IQR 0.70    | 4.85 [4.81–11.40] · IQR 5.48   | 6.28 [5.96–14.25] · IQR 7.43   | 78252.00 [71060.00–79228.00] · IQR 7172.00  | 67.97 [62.91–71.96] · IQR 3.28 | 1.00 [1.00–4.00] · IQR 2.00    |
| regexp      | 1           | ok (5/5) | 14452.95 [13856.21–15237.69] · IQR 268.28  | 0.06 [0.06–0.06] · IQR 0.00 | 0.07 [0.07–0.08] · IQR 0.00    | 0.20 [0.19–0.26] · IQR 0.03    | 3.62 [2.98–3.81] · IQR 0.05    | 67604.00 [67604.00–67604.00] · IQR 0.00     | 47.67 [47.30–49.33] · IQR 0.00 | 1.00 [1.00–1.00] · IQR 0.00    |
| regexp      | 16          | ok (5/5) | 28398.35 [27199.42–28713.56] · IQR 468.57  | 0.50 [0.49–0.51] · IQR 0.01 | 0.99 [0.97–1.01] · IQR 0.02    | 1.56 [1.40–2.56] · IQR 0.23    | 5.00 [3.59–9.76] · IQR 2.01    | 73344.00 [72088.00–74136.00] · IQR 72.00    | 90.32 [84.99–92.65] · IQR 2.00 | 1.00 [1.00–1.00] · IQR 0.00    |
| regexp      | 64          | ok (5/5) | 26373.18 [25551.03–28513.45] · IQR 1194.64 | 2.12 [2.06–2.14] · IQR 0.05 | 4.15 [3.45–4.95] · IQR 0.17    | 10.32 [4.31–12.00] · IQR 2.31  | 15.05 [5.62–16.13] · IQR 1.30  | 92500.00 [84292.00–92500.00] · IQR 0.00     | 87.30 [84.30–92.96] · IQR 2.00 | 3.00 [1.00–5.00] · IQR 2.00    |
| url         | 1           | ok (5/5) | 20271.61 [19735.10–20512.52] · IQR 636.38  | 0.05 [0.05–0.05] · IQR 0.00 | 0.06 [0.06–0.06] · IQR 0.00    | 0.08 [0.07–0.15] · IQR 0.05    | 0.39 [0.35–0.59] · IQR 0.09    | 66144.00 [66144.00–66144.00] · IQR 0.00     | 44.67 [42.67–47.00] · IQR 1.33 | 1.00 [1.00–1.00] · IQR 0.00    |
| url         | 16          | ok (5/5) | 28241.11 [27556.74–28866.50] · IQR 459.79  | 0.52 [0.51–0.52] · IQR 0.01 | 1.04 [1.01–1.04] · IQR 0.01    | 1.10 [1.06–1.54] · IQR 0.03    | 1.89 [1.79–3.20] · IQR 0.19    | 70448.00 [69028.00–71888.00] · IQR 0.00     | 59.66 [57.66–62.66] · IQR 0.33 | 1.00 [1.00–3.00] · IQR 0.00    |
| url         | 64          | ok (5/5) | 27544.86 [27324.65–28029.37] · IQR 524.15  | 2.22 [2.20–2.24] · IQR 0.02 | 2.99 [2.91–3.21] · IQR 0.18    | 4.48 [4.41–4.69] · IQR 0.04    | 6.69 [5.12–8.65] · IQR 3.28    | 75060.00 [68428.00–75060.00] · IQR 2200.00  | 58.64 [58.31–59.64] · IQR 0.73 | 2.00 [1.00–4.00] · IQR 1.00    |
| file        | 1           | ok (5/5) | 8719.13 [8602.19–9268.33] · IQR 562.22     | 0.09 [0.08–0.09] · IQR 0.00 | 0.12 [0.12–0.13] · IQR 0.01    | 0.32 [0.31–0.36] · IQR 0.01    | 5.89 [5.56–6.85] · IQR 0.62    | 68492.00 [68492.00–69404.00] · IQR 0.00     | 49.33 [46.33–51.00] · IQR 2.05 | 1.00 [1.00–1.00] · IQR 0.00    |
| file        | 16          | ok (5/5) | 12964.31 [11692.04–14416.54] · IQR 951.76  | 0.79 [0.63–1.01] · IQR 0.12 | 4.73 [4.42–5.00] · IQR 0.29    | 9.70 [9.65–10.05] · IQR 0.26   | 12.67 [12.45–13.32] · IQR 0.38 | 80704.00 [80704.00–80704.00] · IQR 0.00     | 62.32 [57.32–63.98] · IQR 2.33 | 1.00 [1.00–1.00] · IQR 0.00    |
| file        | 64          | ok (5/5) | 14186.74 [12741.29–15096.73] · IQR 739.41  | 2.73 [2.66–2.96] · IQR 0.18 | 12.80 [12.48–14.58] · IQR 0.22 | 17.12 [16.71–19.09] · IQR 0.73 | 22.64 [21.63–27.40] · IQR 0.94 | 75128.00 [75128.00–75640.00] · IQR 0.00     | 68.61 [64.17–72.90] · IQR 2.00 | 2.00 [1.00–3.00] · IQR 2.00    |
| promises    | 1           | ok (5/5) | 5493.90 [5105.48–5978.84] · IQR 303.77     | 0.12 [0.12–0.13] · IQR 0.00 | 0.22 [0.20–0.27] · IQR 0.01    | 0.52 [0.47–1.03] · IQR 0.04    | 7.91 [6.92–8.93] · IQR 0.34    | 77316.00 [77316.00–81428.00] · IQR 0.00     | 49.33 [48.64–53.00] · IQR 1.00 | 1.00 [1.00–4.00] · IQR 0.00    |
| promises    | 16          | ok (5/5) | 8114.00 [7044.26–8875.42] · IQR 683.89     | 1.20 [1.14–1.44] · IQR 0.22 | 7.59 [5.89–8.15] · IQR 0.15    | 12.07 [11.87–12.87] · IQR 0.16 | 15.63 [14.03–18.05] · IQR 1.09 | 84560.00 [84560.00–85296.00] · IQR 0.00     | 63.97 [61.57–68.95] · IQR 2.41 | 3.00 [2.00–5.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 8153.04 [7772.83–8627.13] · IQR 471.87     | 5.82 [5.43–5.93] · IQR 0.38 | 19.34 [18.18–20.23] · IQR 0.78 | 25.67 [25.05–26.12] · IQR 0.49 | 32.22 [28.90–37.10] · IQR 3.45 | 86928.00 [86928.00–86928.00] · IQR 0.00     | 72.27 [69.78–76.82] · IQR 0.53 | 6.00 [6.00–13.00] · IQR 5.00   |
| mixed       | 1           | ok (5/5) | 7178.57 [6865.27–7324.40] · IQR 256.89     | 0.13 [0.13–0.13] · IQR 0.00 | 0.16 [0.16–0.18] · IQR 0.01    | 0.40 [0.39–0.47] · IQR 0.04    | 0.82 [0.46–1.16] · IQR 0.37    | 78380.00 [78380.00–78380.00] · IQR 0.00     | 72.33 [72.00–73.65] · IQR 0.33 | 1.00 [1.00–2.00] · IQR 0.00    |
| mixed       | 16          | ok (5/5) | 10062.06 [9745.04–10258.53] · IQR 272.79   | 1.41 [1.39–1.44] · IQR 0.01 | 2.82 [2.74–2.95] · IQR 0.07    | 4.53 [3.34–5.76] · IQR 0.62    | 10.93 [5.03–11.69] · IQR 5.79  | 82520.00 [79268.00–82520.00] · IQR 0.00     | 98.61 [96.27–99.62] · IQR 3.33 | 3.00 [3.00–3.00] · IQR 0.00    |
| mixed       | 64          | ok (5/5) | 8695.95 [7616.69–8931.15] · IQR 267.53     | 6.75 [6.63–6.95] · IQR 0.27 | 12.24 [11.07–18.28] · IQR 1.12 | 18.21 [14.91–25.78] · IQR 4.52 | 24.87 [22.98–40.91] · IQR 2.28 | 77512.00 [77512.00–77512.00] · IQR 0.00     | 97.45 [93.75–99.81] · IQR 3.95 | 10.00 [10.00–15.00] · IQR 3.00 |
| postgres    | 1           | ok (5/5) | 6820.35 [6629.81–7073.70] · IQR 127.15     | 0.14 [0.14–0.14] · IQR 0.00 | 0.17 [0.16–0.17] · IQR 0.00    | 0.36 [0.21–0.42] · IQR 0.08    | 1.11 [0.77–1.27] · IQR 0.10    | 73324.00 [70724.00–73324.00] · IQR 0.00     | 37.00 [36.00–39.00] · IQR 1.00 | 1.00 [1.00–1.00] · IQR 0.00    |
| postgres    | 16          | ok (5/5) | 22816.54 [22000.95–23152.02] · IQR 225.89  | 0.64 [0.64–0.65] · IQR 0.00 | 1.13 [1.07–1.16] · IQR 0.07    | 1.72 [1.64–1.94] · IQR 0.06    | 3.10 [2.07–3.71] · IQR 1.01    | 77016.00 [74324.00–77016.00] · IQR 0.00     | 82.65 [82.32–83.31] · IQR 0.67 | 1.00 [1.00–3.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 21968.95 [21814.43–22358.57] · IQR 227.88  | 2.70 [2.67–2.74] · IQR 0.04 | 4.22 [3.96–4.43] · IQR 0.25    | 5.35 [4.96–6.02] · IQR 0.64    | 9.80 [7.46–10.62] · IQR 1.83   | 81556.00 [81556.00–81556.00] · IQR 0.00     | 83.58 [83.24–84.58] · IQR 0.04 | 2.00 [1.00–2.00] · IQR 1.00    |

</details>

<details>
<summary>Deno · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                            | p95                            | p99                             | p99.9                          | Peak RSS                                       | CPU %                           | Max drift (ms)                 |
| ----------- | ----------- | -------- | ------------------------------------------ | ------------------------------ | ------------------------------ | ------------------------------- | ------------------------------ | ---------------------------------------------- | ------------------------------- | ------------------------------ |
| static      | 1           | ok (5/5) | 16945.91 [16693.14–17031.82] · IQR 76.85   | 0.06 [0.05–0.06] · IQR 0.00    | 0.07 [0.07–0.07] · IQR 0.00    | 0.08 [0.08–0.11] · IQR 0.00     | 0.35 [0.25–0.99] · IQR 0.15    | 84228.00 [79072.00–89296.00] · IQR 5072.00     | 53.33 [53.00–54.00] · IQR 0.33  | 1.00 [1.00–1.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 24602.38 [24480.23–25028.70] · IQR 189.83  | 0.60 [0.59–0.60] · IQR 0.01    | 1.18 [1.17–1.19] · IQR 0.01    | 1.28 [1.25–1.55] · IQR 0.13     | 2.25 [2.07–3.02] · IQR 0.07    | 89232.00 [80588.00–95612.00] · IQR 8816.00     | 72.99 [72.32–73.66] · IQR 0.33  | 1.00 [1.00–2.00] · IQR 1.00    |
| static      | 64          | ok (5/5) | 24013.89 [23554.99–24161.87] · IQR 415.00  | 2.59 [2.53–2.59] · IQR 0.03    | 3.62 [3.54–3.74] · IQR 0.13    | 5.12 [5.10–5.35] · IQR 0.11     | 9.09 [5.75–11.47] · IQR 1.51   | 97212.00 [88672.00–105680.00] · IQR 6056.00    | 72.28 [71.30–74.97] · IQR 1.33  | 2.00 [1.00–3.00] · IQR 0.00    |
| precomputed | 1           | ok (5/5) | 7940.98 [7728.97–9546.64] · IQR 1055.95    | 0.08 [0.08–0.08] · IQR 0.00    | 0.12 [0.12–0.15] · IQR 0.00    | 0.32 [0.21–0.41] · IQR 0.09     | 8.54 [6.15–8.98] · IQR 2.43    | 78892.00 [70572.00–83160.00] · IQR 7944.00     | 47.00 [42.66–51.66] · IQR 5.00  | 2.00 [2.00–2.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 11278.37 [11084.38–14373.22] · IQR 329.21  | 0.75 [0.74–0.76] · IQR 0.00    | 6.05 [2.20–6.50] · IQR 0.85    | 11.33 [10.55–11.56] · IQR 0.20  | 14.42 [13.34–14.69] · IQR 0.15 | 90168.00 [76768.00–96980.00] · IQR 13448.00    | 57.94 [56.98–72.31] · IQR 5.00  | 2.00 [2.00–3.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 13040.91 [12303.47–13433.35] · IQR 255.62  | 3.01 [2.97–3.23] · IQR 0.08    | 15.02 [14.90–16.02] · IQR 0.20 | 19.59 [17.87–20.39] · IQR 1.36  | 23.78 [23.40–31.18] · IQR 1.84 | 104432.00 [86104.00–106448.00] · IQR 2440.00   | 69.89 [66.92–71.27] · IQR 1.46  | 4.00 [3.00–6.00] · IQR 1.00    |
| serialize   | 1           | ok (5/5) | 7970.35 [7243.05–8322.10] · IQR 362.80     | 0.09 [0.09–0.09] · IQR 0.00    | 0.14 [0.13–0.16] · IQR 0.01    | 0.26 [0.24–0.37] · IQR 0.09     | 6.55 [6.11–8.69] · IQR 0.53    | 77524.00 [70068.00–82388.00] · IQR 4308.00     | 54.00 [48.59–56.66] · IQR 1.67  | 2.00 [2.00–2.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 9955.71 [8996.62–11865.88] · IQR 1552.94   | 1.08 [1.07–1.11] · IQR 0.02    | 5.46 [1.43–7.13] · IQR 1.73    | 11.34 [10.90–11.63] · IQR 0.42  | 13.39 [13.06–15.32] · IQR 0.52 | 89440.00 [83416.00–96320.00] · IQR 6548.00     | 71.32 [63.59–82.21] · IQR 6.33  | 2.00 [2.00–4.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 11188.68 [10923.39–11396.59] · IQR 215.12  | 4.40 [4.33–4.43] · IQR 0.06    | 15.52 [15.41–15.69] · IQR 0.12 | 19.50 [18.33–20.40] · IQR 1.45  | 25.96 [23.30–29.99] · IQR 3.04 | 134252.00 [105932.00–136416.00] · IQR 10068.00 | 81.86 [76.59–83.83] · IQR 5.39  | 7.00 [5.00–11.00] · IQR 1.00   |
| generic     | 1           | ok (5/5) | 8492.83 [7812.83–8772.41] · IQR 381.00     | 0.09 [0.09–0.09] · IQR 0.00    | 0.13 [0.13–0.15] · IQR 0.00    | 0.23 [0.21–0.40] · IQR 0.08     | 6.03 [5.65–6.25] · IQR 0.35    | 79296.00 [71164.00–83928.00] · IQR 4604.00     | 56.90 [54.67–57.00] · IQR 2.04  | 2.00 [2.00–3.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 10964.89 [9796.87–12728.68] · IQR 749.61   | 1.05 [1.02–1.08] · IQR 0.02    | 4.80 [1.24–6.67] · IQR 0.83    | 10.16 [9.90–10.50] · IQR 0.25   | 12.85 [12.08–14.70] · IQR 0.19 | 90988.00 [76588.00–97328.00] · IQR 7292.00     | 74.97 [66.64–83.30] · IQR 3.80  | 2.00 [2.00–3.00] · IQR 1.00    |
| generic     | 64          | ok (5/5) | 11004.55 [10865.95–11336.00] · IQR 263.70  | 4.45 [4.45–4.55] · IQR 0.08    | 15.14 [14.89–15.89] · IQR 0.36 | 19.48 [19.41–21.91] · IQR 0.67  | 24.03 [23.45–26.92] · IQR 0.73 | 129136.00 [100376.00–136132.00] · IQR 32116.00 | 78.87 [77.54–81.69] · IQR 2.65  | 5.00 [5.00–9.00] · IQR 0.00    |
| parse       | 1           | ok (5/5) | 8167.15 [7650.74–8475.83] · IQR 155.30     | 0.10 [0.10–0.11] · IQR 0.00    | 0.14 [0.13–0.15] · IQR 0.01    | 0.25 [0.21–0.32] · IQR 0.06     | 5.62 [3.85–6.36] · IQR 0.35    | 77652.00 [71864.00–80152.00] · IQR 2528.00     | 62.33 [61.67–64.00] · IQR 1.65  | 2.00 [2.00–2.00] · IQR 0.00    |
| parse       | 16          | ok (5/5) | 9470.16 [8378.26–10616.28] · IQR 1329.14   | 1.29 [1.27–1.34] · IQR 0.02    | 5.04 [1.74–6.67] · IQR 3.27    | 10.58 [8.81–11.93] · IQR 1.96   | 13.41 [12.77–14.89] · IQR 0.78 | 91640.00 [83428.00–126232.00] · IQR 10412.00   | 77.64 [74.63–89.97] · IQR 12.84 | 3.00 [2.00–5.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 10148.11 [9796.99–10554.00] · IQR 432.62   | 5.39 [5.35–5.52] · IQR 0.06    | 13.85 [11.27–15.74] · IQR 3.97 | 20.24 [18.11–20.89] · IQR 1.44  | 27.02 [24.75–28.95] · IQR 0.98 | 160412.00 [153908.00–160412.00] · IQR 192.00   | 91.85 [88.84–93.14] · IQR 2.98  | 9.00 [6.00–10.00] · IQR 2.00   |
| transform   | 1           | ok (5/5) | 9693.91 [9475.09–10367.07] · IQR 688.24    | 0.08 [0.08–0.08] · IQR 0.00    | 0.11 [0.10–0.12] · IQR 0.01    | 0.23 [0.21–0.24] · IQR 0.01     | 6.00 [5.43–6.40] · IQR 0.23    | 76352.00 [69864.00–79292.00] · IQR 3080.00     | 55.66 [52.00–57.00] · IQR 3.33  | 2.00 [2.00–2.00] · IQR 0.00    |
| transform   | 16          | ok (5/5) | 13378.35 [12521.38–14131.25] · IQR 369.39  | 0.85 [0.82–0.89] · IQR 0.03    | 2.39 [2.01–4.16] · IQR 1.11    | 9.80 [8.33–9.93] · IQR 0.41     | 13.19 [12.52–15.05] · IQR 0.32 | 99288.00 [88796.00–142780.00] · IQR 39412.00   | 74.64 [73.32–78.31] · IQR 4.29  | 2.00 [2.00–3.00] · IQR 1.00    |
| transform   | 64          | ok (5/5) | 14418.76 [14271.44–14690.43] · IQR 256.49  | 3.32 [3.28–3.50] · IQR 0.08    | 13.07 [12.15–14.34] · IQR 0.93 | 17.01 [15.95–17.24] · IQR 0.10  | 22.40 [21.32–24.91] · IQR 1.31 | 151368.00 [104332.00–151980.00] · IQR 788.00   | 80.56 [77.93–82.41] · IQR 1.54  | 5.00 [5.00–9.00] · IQR 1.00    |
| slice       | 1           | ok (5/5) | 13306.18 [12350.79–13844.90] · IQR 178.25  | 0.06 [0.06–0.06] · IQR 0.00    | 0.08 [0.08–0.10] · IQR 0.00    | 0.18 [0.16–0.21] · IQR 0.02     | 4.15 [3.84–4.40] · IQR 0.13    | 78376.00 [71032.00–82460.00] · IQR 7304.00     | 50.33 [49.96–51.66] · IQR 0.02  | 2.00 [2.00–2.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 22547.08 [20447.41–24816.24] · IQR 1078.80 | 0.59 [0.58–0.60] · IQR 0.01    | 1.17 [1.16–1.22] · IQR 0.02    | 3.70 [1.74–6.45] · IQR 1.70     | 11.21 [4.69–13.96] · IQR 0.95  | 96040.00 [81500.00–102376.00] · IQR 7076.00    | 83.32 [73.99–86.32] · IQR 5.00  | 2.00 [2.00–3.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 23459.51 [20959.36–23572.87] · IQR 394.20  | 2.62 [2.59–2.79] · IQR 0.02    | 4.07 [3.78–4.54] · IQR 0.44    | 5.28 [5.20–9.52] · IQR 0.39     | 9.47 [5.91–17.37] · IQR 2.65   | 123984.00 [83644.00–140372.00] · IQR 42536.00  | 86.62 [79.61–88.29] · IQR 0.99  | 3.00 [1.00–5.00] · IQR 1.00    |
| regexp      | 1           | ok (5/5) | 11868.12 [11332.93–12184.28] · IQR 346.84  | 0.07 [0.07–0.07] · IQR 0.00    | 0.09 [0.09–0.10] · IQR 0.00    | 0.17 [0.16–0.19] · IQR 0.01     | 4.37 [3.85–4.74] · IQR 0.50    | 80352.00 [76556.00–83900.00] · IQR 3632.00     | 54.00 [54.00–56.66] · IQR 1.00  | 2.00 [2.00–2.00] · IQR 0.00    |
| regexp      | 16          | ok (5/5) | 23616.94 [22884.10–23793.26] · IQR 124.28  | 0.62 [0.61–0.62] · IQR 0.00    | 1.17 [0.78–1.24] · IQR 0.04    | 2.12 [2.06–2.21] · IQR 0.07     | 5.55 [4.17–6.81] · IQR 2.30    | 144096.00 [99152.00–145388.00] · IQR 1016.00   | 98.64 [96.64–98.97] · IQR 0.66  | 3.00 [3.00–4.00] · IQR 1.00    |
| regexp      | 64          | ok (5/5) | 22970.52 [22474.28–24107.28] · IQR 419.77  | 2.51 [2.47–2.52] · IQR 0.02    | 4.66 [3.68–4.80] · IQR 0.19    | 6.70 [5.15–9.40] · IQR 0.20     | 13.30 [13.00–20.35] · IQR 3.91 | 148792.00 [145164.00–148900.00] · IQR 184.00   | 99.56 [97.56–99.90] · IQR 1.98  | 4.00 [4.00–10.00] · IQR 1.00   |
| url         | 1           | ok (5/5) | 15264.88 [14986.33–15320.90] · IQR 293.99  | 0.06 [0.06–0.06] · IQR 0.00    | 0.08 [0.08–0.08] · IQR 0.00    | 0.15 [0.13–0.18] · IQR 0.03     | 0.50 [0.40–0.99] · IQR 0.06    | 79524.00 [74916.00–84104.00] · IQR 4600.00     | 54.67 [54.67–56.33] · IQR 0.33  | 1.00 [1.00–1.00] · IQR 0.00    |
| url         | 16          | ok (5/5) | 23969.89 [22992.50–24483.18] · IQR 73.08   | 0.61 [0.60–0.62] · IQR 0.00    | 1.21 [1.19–1.23] · IQR 0.01    | 1.41 [1.36–1.83] · IQR 0.30     | 2.29 [2.13–4.07] · IQR 0.40    | 89484.00 [81056.00–94840.00] · IQR 8972.00     | 81.99 [80.66–82.32] · IQR 1.33  | 1.00 [1.00–3.00] · IQR 2.00    |
| url         | 64          | ok (5/5) | 22199.73 [22060.83–23191.02] · IQR 373.33  | 2.76 [2.61–2.79] · IQR 0.04    | 3.78 [3.64–3.95] · IQR 0.15    | 5.52 [5.40–5.55] · IQR 0.12     | 10.84 [6.79–11.90] · IQR 2.86  | 94016.00 [85968.00–101208.00] · IQR 6684.00    | 79.96 [78.62–81.30] · IQR 1.67  | 1.00 [1.00–4.00] · IQR 2.00    |
| file        | 1           | ok (5/5) | 5220.14 [4921.86–5420.35] · IQR 140.27     | 0.16 [0.16–0.17] · IQR 0.00    | 0.21 [0.20–0.23] · IQR 0.01    | 0.44 [0.34–0.55] · IQR 0.09     | 6.84 [6.47–7.17] · IQR 0.14    | 92480.00 [82920.00–99240.00] · IQR 8716.00     | 63.33 [61.00–64.33] · IQR 1.67  | 2.00 [2.00–2.00] · IQR 0.00    |
| file        | 16          | ok (5/5) | 7725.17 [7498.34–8627.87] · IQR 935.56     | 1.28 [1.25–1.32] · IQR 0.02    | 7.43 [5.68–7.70] · IQR 1.95    | 11.61 [11.34–12.04] · IQR 0.57  | 14.66 [13.61–15.71] · IQR 0.44 | 147188.00 [135644.00–148024.00] · IQR 916.00   | 77.31 [70.78–79.63] · IQR 6.00  | 4.00 [2.00–5.00] · IQR 1.00    |
| file        | 64          | ok (5/5) | 8799.61 [8398.97–9025.99] · IQR 122.21     | 5.65 [5.52–5.86] · IQR 0.17    | 17.85 [17.70–18.69] · IQR 0.52 | 22.69 [22.48–26.08] · IQR 0.16  | 34.20 [28.05–40.25] · IQR 2.57 | 152124.00 [149396.00–152124.00] · IQR 0.00     | 86.82 [85.76–88.27] · IQR 1.71  | 6.00 [5.00–14.00] · IQR 2.00   |
| promises    | 1           | ok (5/5) | 2958.90 [2894.27–3055.70] · IQR 105.29     | 0.27 [0.26–0.28] · IQR 0.01    | 0.39 [0.37–0.42] · IQR 0.03    | 0.82 [0.70–1.77] · IQR 0.41     | 9.35 [8.91–9.59] · IQR 0.56    | 85232.00 [78460.00–98876.00] · IQR 6432.00     | 67.53 [65.99–71.00] · IQR 1.67  | 2.00 [2.00–2.00] · IQR 0.00    |
| promises    | 16          | ok (5/5) | 3639.28 [3454.99–4050.72] · IQR 378.04     | 3.20 [3.14–3.49] · IQR 0.05    | 10.88 [9.09–11.40] · IQR 0.81  | 14.62 [14.40–15.16] · IQR 0.64  | 18.82 [17.37–22.36] · IQR 1.77 | 147492.00 [111120.00–147536.00] · IQR 4444.00  | 83.55 [82.23–89.60] · IQR 5.96  | 6.00 [4.00–9.00] · IQR 2.00    |
| promises    | 64          | ok (5/5) | 4295.43 [4093.74–4575.47] · IQR 320.68     | 13.19 [12.56–13.80] · IQR 0.83 | 27.89 [26.30–28.73] · IQR 1.76 | 33.11 [29.73–35.56] · IQR 2.95  | 39.16 [36.22–44.97] · IQR 6.04 | 167928.00 [163780.00–167928.00] · IQR 0.00     | 98.27 [97.77–98.91] · IQR 0.69  | 14.00 [11.00–19.00] · IQR 5.00 |
| mixed       | 1           | ok (5/5) | 5232.12 [4841.48–5387.10] · IQR 127.91     | 0.17 [0.17–0.19] · IQR 0.00    | 0.22 [0.21–0.23] · IQR 0.01    | 0.29 [0.26–0.37] · IQR 0.04     | 4.45 [3.78–5.33] · IQR 0.34    | 85604.00 [77496.00–93328.00] · IQR 7712.00     | 71.27 [70.00–73.33] · IQR 0.33  | 2.00 [2.00–2.00] · IQR 0.00    |
| mixed       | 16          | ok (5/5) | 8103.15 [7342.21–8362.16] · IQR 164.46     | 1.72 [1.68–1.77] · IQR 0.02    | 2.61 [2.48–4.67] · IQR 0.16    | 9.70 [9.49–10.64] · IQR 0.20    | 13.54 [13.16–14.04] · IQR 0.46 | 137272.00 [94400.00–144008.00] · IQR 37980.00  | 93.96 [88.61–94.28] · IQR 2.33  | 5.00 [3.00–7.00] · IQR 0.00    |
| mixed       | 64          | ok (5/5) | 8323.54 [7614.14–8629.16] · IQR 743.71     | 7.21 [7.10–7.44] · IQR 0.23    | 10.10 [8.71–16.55] · IQR 6.65  | 22.66 [12.02–23.39] · IQR 10.63 | 29.58 [23.12–42.09] · IQR 7.70 | 174640.00 [170720.00–174696.00] · IQR 188.00   | 98.11 [94.48–100.15] · IQR 3.99 | 11.00 [7.00–15.00] · IQR 5.00  |
| postgres    | 1           | ok (5/5) | 5651.31 [5310.41–5795.63] · IQR 154.41     | 0.17 [0.17–0.18] · IQR 0.00    | 0.21 [0.20–0.22] · IQR 0.01    | 0.27 [0.23–0.36] · IQR 0.03     | 0.98 [0.67–1.92] · IQR 0.84    | 83100.00 [82836.00–83168.00] · IQR 80.00       | 43.00 [42.33–46.00] · IQR 1.00  | 1.00 [1.00–1.00] · IQR 0.00    |
| postgres    | 16          | ok (5/5) | 19473.84 [18522.08–20024.06] · IQR 289.57  | 0.79 [0.77–0.81] · IQR 0.01    | 0.99 [0.99–1.15] · IQR 0.05    | 1.53 [1.42–1.94] · IQR 0.10     | 2.18 [2.14–3.87] · IQR 0.15    | 101812.00 [101372.00–102156.00] · IQR 380.00   | 95.64 [95.31–95.98] · IQR 0.66  | 1.00 [1.00–2.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 18074.51 [15528.99–18609.81] · IQR 462.75  | 3.28 [3.24–3.41] · IQR 0.04    | 5.84 [4.50–7.59] · IQR 0.73    | 7.37 [6.62–13.41] · IQR 1.01    | 17.58 [16.04–23.50] · IQR 1.08 | 153816.00 [142940.00–153904.00] · IQR 408.00   | 95.88 [94.90–96.57] · IQR 0.98  | 3.00 [2.00–4.00] · IQR 1.00    |

</details>

## HTTP application benchmarks (2026-12-27)

The [hosted comparison](https://github.com/nona-friends/nona/actions/runs/51975662564/job/160868158818)
completed all 156 combinations of 13 workloads, four runtimes and three concurrency
levels. All 780 measured intervals and 156 warm-ups passed. The measured intervals
served 21,051,488 responses. The separate native PostgreSQL preflight also passed.

- [Measured source](https://github.com/nona-friends/nona/commit/32cd71f750ca4b8bf22f3cb95569d09a5e6a42d3)
  `32cd71f750ca4b8bf22f3cb95569d09a5e6a42d3` predates the next merge of main.
  These measurements describe that revision only. They do not validate a
  later release candidate.
- The Ubuntu runner had four virtual CPUs on an Intel Xeon Platinum 8573C,
  15 GiB of RAM and Linux 7.0.0-1020-azure x86-64. The Nona package reported
  0.39.0. The other runtimes were Node.js 26.9.0, Bun 1.5.0 and Deno 2.9.10.
  The disposable PostgreSQL 17.6 service used loopback without TLS.
- The measured driver ran each combination sequentially at concurrency 1, 16
  or 64. A two-second warm-up preceded five three-second samples. It checked
  status, content type and the entire body before and after each interval.
  During load it checked status and completion, then validated only the first
  fresh and first reused HTTP 200 payloads after timing. Later incorrect
  HTTP 200 responses could have counted toward throughput and latency.
  The [current protocol](bench/README.md#http-application-workloads-728)
  validates every payload after reading its latency. This changes client
  work and timing boundaries, so the timings are not directly comparable.
- The [retained artifact](https://github.com/nona-friends/nona/actions/runs/51975662564/artifacts/17949888876)
  contains the machine and version records, raw latencies in
  `http-application/samples.jsonl`, process logs and the JSON and Markdown
  reports under `work/release-benchmark/`. The archive is 155,867,843 bytes.
  Its SHA-256 is `13654497ffd748f4bfeb45f12556f126c948e44858e929e2c8de56be162808cc`.

### Paired routes at concurrency 64

Nona served 9,937.54 requests/s for a precomputed response, 6,127.67 for direct
serialization and 6,192.86 for the equivalent generic result. Median p99 latency
was 19.85, 28.64 and 28.15 ms respectively. The close serialization results
do not establish a benefit for direct UTF-8 output on this payload.

The same camera event reached 10,093.39 requests/s with slicing and 612.55
with capturing RegExp on Nona. The corresponding p99 values were 11.88 and
203.65 ms. Median maximum timer drift rose from 6 to 92 ms. On the RegExp
route Node.js reached 15,657.19 requests/s, Bun 17,938.45 and Deno 13,673.19.
The file route reached 4,823.52 requests/s on Nona with p99 of 31.66 ms and
13 ms timer drift. The mixed route reached 848.32 with p99 of 146.61 ms and
62 ms drift. Allocation and GC pause data were unavailable.

On `file`, `promises` and `mixed`, Nona's
[promise-based file reads](docs/fs.md#callbacks-and-promises) ran
`readFileSync` inside the promise executor and blocked the event loop.
The two reads passed to `Promise.all` ran sequentially. The figures compare
the same warm-cache workload source across runtimes and cannot establish
overlapping file I/O or disk throughput.

### Full results

Each value gives the median, the range in brackets and the interquartile
range (IQR) across five successful repeats. Latency columns are medians of
per-repeat percentiles in milliseconds. RSS is the Linux process lifetime
high-water mark in KiB including startup and warm-up. CPU covers the server
only. Drift is the maximum delay of a 20 ms timer per interval. The closed-loop
Node.js client can cap throughput and omit arrivals during stalls. Latency
observations do not determine correctness. No rows failed or were unsupported
in this run.

<details>
<summary>Nona · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                     | p50                               | p95                               | p99                               | p99.9                             | Peak RSS                                  | CPU %                            | Max drift (ms)                   |
| ----------- | ----------- | -------- | ----------------------------------------- | --------------------------------- | --------------------------------- | --------------------------------- | --------------------------------- | ----------------------------------------- | -------------------------------- | -------------------------------- |
| static      | 1           | ok (5/5) | 11461.77 [10338.61–11552.24] · IQR 263.69 | 0.08 [0.08–0.09] · IQR 0.00       | 0.11 [0.10–0.12] · IQR 0.00       | 0.13 [0.13–0.34] · IQR 0.03       | 1.02 [0.63–1.77] · IQR 0.34       | 18880.00 [18784.00–18880.00] · IQR 64.00  | 40.00 [37.33–40.00] · IQR 1.00   | 1.00 [1.00–2.00] · IQR 0.00      |
| static      | 16          | ok (5/5) | 19253.12 [18993.62–19397.78] · IQR 313.86 | 0.76 [0.76–0.76] · IQR 0.00       | 1.51 [1.50–1.52] · IQR 0.01       | 1.73 [1.60–1.76] · IQR 0.10       | 2.85 [2.22–4.44] · IQR 1.15       | 18912.00 [18880.00–18940.00] · IQR 36.00  | 57.32 [56.99–57.99] · IQR 0.66   | 1.00 [1.00–3.00] · IQR 1.00      |
| static      | 64          | ok (5/5) | 18808.62 [18663.84–19020.78] · IQR 166.17 | 3.29 [3.26–3.31] · IQR 0.02       | 4.72 [4.61–4.80] · IQR 0.09       | 6.55 [6.50–6.60] · IQR 0.05       | 7.90 [7.16–18.11] · IQR 1.13      | 19052.00 [18972.00–19136.00] · IQR 64.00  | 56.95 [56.29–57.95] · IQR 0.33   | 1.00 [1.00–2.00] · IQR 0.00      |
| precomputed | 1           | ok (5/5) | 8064.99 [7254.92–8438.37] · IQR 533.87    | 0.10 [0.10–0.10] · IQR 0.00       | 0.14 [0.13–0.14] · IQR 0.00       | 0.29 [0.26–0.41] · IQR 0.05       | 6.22 [5.82–7.65] · IQR 0.55       | 18816.00 [18760.00–18880.00] · IQR 92.00  | 33.33 [30.63–35.00] · IQR 1.74   | 1.00 [1.00–3.00] · IQR 1.00      |
| precomputed | 16          | ok (5/5) | 9825.84 [9253.30–9962.94] · IQR 437.88    | 1.10 [1.09–1.15] · IQR 0.02       | 5.35 [3.39–6.58] · IQR 1.73       | 11.19 [10.91–11.30] · IQR 0.11    | 14.33 [13.84–15.71] · IQR 0.34    | 18888.00 [18832.00–18916.00] · IQR 20.00  | 44.32 [41.97–44.65] · IQR 1.71   | 1.00 [1.00–2.00] · IQR 0.00      |
| precomputed | 64          | ok (5/5) | 9937.54 [9732.35–9991.85] · IQR 177.22    | 4.57 [4.51–4.62] · IQR 0.05       | 15.55 [15.34–15.66] · IQR 0.25    | 19.85 [18.84–20.31] · IQR 0.50    | 23.29 [21.25–30.98] · IQR 4.61    | 19040.00 [19008.00–19124.00] · IQR 68.00  | 44.96 [44.86–45.28] · IQR 0.31   | 1.00 [1.00–2.00] · IQR 1.00      |
| serialize   | 1           | ok (5/5) | 4816.87 [4660.50–5047.40] · IQR 117.65    | 0.17 [0.16–0.18] · IQR 0.01       | 0.22 [0.22–0.23] · IQR 0.00       | 0.74 [0.56–1.01] · IQR 0.07       | 7.26 [6.54–7.85] · IQR 1.01       | 18752.00 [18668.00–18760.00] · IQR 60.00  | 56.67 [55.33–59.24] · IQR 1.67   | 1.00 [1.00–1.00] · IQR 0.00      |
| serialize   | 16          | ok (5/5) | 5645.19 [5209.92–6382.12] · IQR 434.63    | 2.02 [1.97–2.18] · IQR 0.01       | 8.32 [5.13–9.52] · IQR 2.20       | 13.40 [11.62–13.70] · IQR 0.57    | 15.74 [14.12–20.46] · IQR 0.92    | 18800.00 [18752.00–18832.00] · IQR 40.00  | 81.61 [75.95–88.61] · IQR 7.01   | 3.00 [3.00–3.00] · IQR 0.00      |
| serialize   | 64          | ok (5/5) | 6127.67 [6111.93–6255.82] · IQR 81.18     | 9.25 [9.15–9.28] · IQR 0.01       | 21.19 [20.87–21.80] · IQR 0.65    | 28.64 [27.84–28.88] · IQR 0.30    | 33.08 [32.30–33.86] · IQR 1.11    | 19028.00 [18956.00–19112.00] · IQR 64.00  | 90.16 [89.73–92.09] · IQR 0.60   | 10.00 [9.00–11.00] · IQR 1.00    |
| generic     | 1           | ok (5/5) | 4771.95 [4580.53–4866.81] · IQR 143.57    | 0.17 [0.16–0.17] · IQR 0.00       | 0.24 [0.23–0.25] · IQR 0.00       | 1.04 [1.02–1.05] · IQR 0.02       | 6.88 [6.58–7.58] · IQR 0.32       | 17344.00 [17260.00–17352.00] · IQR 56.00  | 57.66 [55.55–59.00] · IQR 1.67   | 1.00 [1.00–2.00] · IQR 0.00      |
| generic     | 16          | ok (5/5) | 6026.58 [5642.65–6117.46] · IQR 390.88    | 2.03 [1.98–2.16] · IQR 0.17       | 5.25 [5.10–7.19] · IQR 1.14       | 12.02 [11.88–13.35] · IQR 0.54    | 15.40 [14.47–18.15] · IQR 0.68    | 17472.00 [17368.00–17472.00] · IQR 68.00  | 88.98 [85.28–90.28] · IQR 3.33   | 3.00 [2.00–3.00] · IQR 0.00      |
| generic     | 64          | ok (5/5) | 6192.86 [5916.67–6406.65] · IQR 252.37    | 9.24 [9.23–9.44] · IQR 0.00       | 20.75 [20.10–22.52] · IQR 0.31    | 28.15 [27.50–29.35] · IQR 0.37    | 31.92 [31.13–35.07] · IQR 1.09    | 17648.00 [17600.00–17732.00] · IQR 68.00  | 93.03 [91.15–94.71] · IQR 2.09   | 10.00 [9.00–10.00] · IQR 1.00    |
| parse       | 1           | ok (5/5) | 3147.23 [3090.05–3177.52] · IQR 18.32     | 0.27 [0.26–0.27] · IQR 0.00       | 0.37 [0.37–0.38] · IQR 0.01       | 1.18 [1.17–1.20] · IQR 0.00       | 7.65 [7.05–9.30] · IQR 0.09       | 19520.00 [19396.00–19524.00] · IQR 72.00  | 69.33 [68.33–69.66] · IQR 0.15   | 1.00 [1.00–3.00] · IQR 1.00      |
| parse       | 16          | ok (5/5) | 4085.31 [3993.76–4099.99] · IQR 15.19     | 3.31 [3.28–3.31] · IQR 0.01       | 7.28 [7.23–7.45] · IQR 0.04       | 10.94 [10.03–11.89] · IQR 0.68    | 14.84 [13.67–15.05] · IQR 0.27    | 19672.00 [19600.00–19728.00] · IQR 40.00  | 97.21 [95.53–97.52] · IQR 0.33   | 4.00 [4.00–4.00] · IQR 0.00      |
| parse       | 64          | ok (5/5) | 4134.48 [4071.44–4153.13] · IQR 19.47     | 14.88 [14.46–14.94] · IQR 0.11    | 24.54 [24.03–26.85] · IQR 2.25    | 30.10 [30.00–30.66] · IQR 0.38    | 36.53 [32.98–38.01] · IQR 2.11    | 20032.00 [19920.00–20148.00] · IQR 64.00  | 99.85 [99.83–99.89] · IQR 0.02   | 15.00 [13.00–15.00] · IQR 1.00   |
| transform   | 1           | ok (5/5) | 4779.96 [4737.45–4903.79] · IQR 129.88    | 0.18 [0.17–0.18] · IQR 0.00       | 0.23 [0.22–0.23] · IQR 0.01       | 1.04 [1.03–1.09] · IQR 0.03       | 6.40 [5.75–7.00] · IQR 0.53       | 19688.00 [19624.00–19720.00] · IQR 52.00  | 62.33 [62.30–64.31] · IQR 1.34   | 1.00 [1.00–1.00] · IQR 0.00      |
| transform   | 16          | ok (5/5) | 6286.42 [5794.66–6484.35] · IQR 56.45     | 2.07 [1.97–2.09] · IQR 0.02       | 4.84 [4.58–6.98] · IQR 0.02       | 11.14 [10.10–12.37] · IQR 1.01    | 15.42 [13.30–16.33] · IQR 1.29    | 19828.00 [19740.00–19868.00] · IQR 44.00  | 91.94 [85.93–93.88] · IQR 0.67   | 3.00 [3.00–3.00] · IQR 0.00      |
| transform   | 64          | ok (5/5) | 6255.38 [6139.94–6491.34] · IQR 178.34    | 9.37 [9.32–9.45] · IQR 0.04       | 19.79 [17.82–21.21] · IQR 2.12    | 27.48 [27.19–27.76] · IQR 0.32    | 31.59 [30.70–32.27] · IQR 0.85    | 20192.00 [20096.00–20272.00] · IQR 64.00  | 94.70 [92.72–96.04] · IQR 1.66   | 10.00 [10.00–14.00] · IQR 0.00   |
| slice       | 1           | ok (5/5) | 7402.38 [7373.68–7439.85] · IQR 22.43     | 0.12 [0.12–0.12] · IQR 0.00       | 0.14 [0.14–0.14] · IQR 0.00       | 0.32 [0.29–0.34] · IQR 0.02       | 4.48 [4.28–5.36] · IQR 0.87       | 21096.00 [21056.00–21132.00] · IQR 60.00  | 59.00 [58.33–59.33] · IQR 0.67   | 1.00 [1.00–1.00] · IQR 0.00      |
| slice       | 16          | ok (5/5) | 10221.47 [9432.05–10342.51] · IQR 188.85  | 1.37 [1.37–1.37] · IQR 0.00       | 2.73 [2.73–2.76] · IQR 0.00       | 3.73 [3.67–7.55] · IQR 0.08       | 7.47 [3.85–12.91] · IQR 5.75      | 21184.00 [21132.00–21212.00] · IQR 8.00   | 97.95 [91.62–99.62] · IQR 2.33   | 2.00 [2.00–2.00] · IQR 0.00      |
| slice       | 64          | ok (5/5) | 10093.39 [9508.05–10097.77] · IQR 479.32  | 5.98 [5.97–6.01] · IQR 0.01       | 7.14 [7.13–11.75] · IQR 3.47      | 11.88 [11.86–23.25] · IQR 5.37    | 13.07 [13.04–26.30] · IQR 13.08   | 21440.00 [21332.00–21488.00] · IQR 60.00  | 99.77 [94.45–100.14] · IQR 4.40  | 6.00 [6.00–7.00] · IQR 1.00      |
| regexp      | 1           | ok (5/5) | 587.94 [586.04–589.08] · IQR 2.36         | 1.59 [1.59–1.59] · IQR 0.00       | 2.56 [2.54–2.56] · IQR 0.02       | 2.60 [2.59–2.62] · IQR 0.02       | 5.89 [5.25–6.94] · IQR 0.19       | 18164.00 [18112.00–18240.00] · IQR 104.00 | 93.65 [93.63–93.95] · IQR 0.01   | 3.00 [2.00–3.00] · IQR 1.00      |
| regexp      | 16          | ok (5/5) | 615.74 [610.12–617.42] · IQR 1.98         | 23.98 [23.95–24.04] · IQR 0.08    | 48.23 [48.14–48.42] · IQR 0.10    | 48.90 [48.89–49.08] · IQR 0.16    | 56.75 [55.17–60.39] · IQR 1.04    | 18240.00 [18176.00–18268.00] · IQR 12.00  | 99.87 [99.81–100.20] · IQR 0.28  | 13.00 [11.00–17.00] · IQR 1.00   |
| regexp      | 64          | ok (5/5) | 612.55 [606.73–614.48] · IQR 5.30         | 101.99 [101.84–102.21] · IQR 0.19 | 110.24 [105.54–118.36] · IQR 5.39 | 203.65 [203.48–204.33] · IQR 0.20 | 213.33 [209.81–225.17] · IQR 1.51 | 18424.00 [18304.00–18508.00] · IQR 96.00  | 99.78 [99.62–99.96] · IQR 0.28   | 92.00 [88.00–111.00] · IQR 12.00 |
| url         | 1           | ok (5/5) | 5539.45 [5510.50–5955.77] · IQR 392.01    | 0.16 [0.15–0.16] · IQR 0.01       | 0.21 [0.20–0.22] · IQR 0.01       | 0.34 [0.33–0.35] · IQR 0.01       | 1.52 [1.50–1.54] · IQR 0.01       | 18736.00 [18672.00–18768.00] · IQR 56.00  | 66.00 [65.66–67.00] · IQR 0.33   | 1.00 [1.00–2.00] · IQR 1.00      |
| url         | 16          | ok (5/5) | 8374.20 [8345.25–8446.00] · IQR 36.09     | 1.62 [1.62–1.63] · IQR 0.00       | 3.21 [3.19–3.22] · IQR 0.01       | 4.75 [4.70–4.77] · IQR 0.02       | 4.97 [4.86–6.30] · IQR 0.77       | 18820.00 [18764.00–18852.00] · IQR 36.00  | 99.92 [99.30–99.94] · IQR 0.33   | 3.00 [3.00–3.00] · IQR 0.00      |
| url         | 64          | ok (5/5) | 8180.40 [8138.81–8247.94] · IQR 61.36     | 7.15 [7.08–7.17] · IQR 0.05       | 8.79 [8.72–8.82] · IQR 0.06       | 15.35 [15.27–15.47] · IQR 0.08    | 15.82 [15.68–25.69] · IQR 0.18    | 19016.00 [18932.00–19096.00] · IQR 64.00  | 99.78 [99.44–100.11] · IQR 0.38  | 6.00 [5.00–8.00] · IQR 2.00      |
| file        | 1           | ok (5/5) | 3443.99 [3398.12–3511.10] · IQR 85.82     | 0.24 [0.23–0.24] · IQR 0.01       | 0.37 [0.36–0.38] · IQR 0.00       | 1.09 [1.06–1.11] · IQR 0.03       | 8.02 [6.86–8.80] · IQR 0.21       | 17936.00 [17876.00–17968.00] · IQR 52.00  | 62.66 [61.33–63.00] · IQR 1.00   | 1.00 [1.00–2.00] · IQR 1.00      |
| file        | 16          | ok (5/5) | 4657.24 [4451.83–4801.86] · IQR 170.88    | 2.70 [2.69–2.73] · IQR 0.02       | 7.28 [6.07–8.75] · IQR 1.73       | 12.59 [12.53–13.37] · IQR 0.26    | 16.22 [15.41–16.52] · IQR 0.57    | 17984.00 [17928.00–18016.00] · IQR 40.00  | 89.90 [87.59–92.59] · IQR 2.97   | 4.00 [3.00–4.00] · IQR 0.00      |
| file        | 64          | ok (5/5) | 4823.52 [4807.45–4917.37] · IQR 39.80     | 12.33 [12.18–12.39] · IQR 0.07    | 26.40 [25.26–27.45] · IQR 1.80    | 31.66 [30.83–31.74] · IQR 0.90    | 38.76 [37.14–40.01] · IQR 1.99    | 18220.00 [18140.00–18304.00] · IQR 68.00  | 95.32 [95.29–96.33] · IQR 0.84   | 13.00 [11.00–13.00] · IQR 1.00   |
| promises    | 1           | ok (5/5) | 1291.43 [1254.75–1353.59] · IQR 30.11     | 0.63 [0.63–0.64] · IQR 0.00       | 1.44 [1.40–1.46] · IQR 0.02       | 4.62 [1.54–6.22] · IQR 2.32       | 10.20 [9.67–10.61] · IQR 0.20     | 17924.00 [17864.00–17960.00] · IQR 60.00  | 72.32 [71.32–75.00] · IQR 1.34   | 2.00 [1.00–2.00] · IQR 0.00      |
| promises    | 16          | ok (5/5) | 1719.43 [1711.84–1736.50] · IQR 2.75      | 8.47 [8.41–8.50] · IQR 0.05       | 16.95 [16.86–16.99] · IQR 0.12    | 22.07 [21.30–22.44] · IQR 1.07    | 28.48 [28.41–29.05] · IQR 0.30    | 18152.00 [18072.00–18184.00] · IQR 36.00  | 99.07 [98.39–99.38] · IQR 0.17   | 8.00 [7.00–9.00] · IQR 1.00      |
| promises    | 64          | ok (5/5) | 1711.81 [1697.65–1735.36] · IQR 25.96     | 35.40 [35.32–35.76] · IQR 0.20    | 48.02 [47.26–49.55] · IQR 0.22    | 71.30 [70.39–72.21] · IQR 0.15    | 78.20 [77.30–83.15] · IQR 2.90    | 18328.00 [18248.00–18412.00] · IQR 56.00  | 99.85 [99.84–100.19] · IQR 0.21  | 22.00 [21.00–22.00] · IQR 1.00   |
| mixed       | 1           | ok (5/5) | 773.89 [768.18–779.20] · IQR 4.39         | 1.18 [1.18–1.19] · IQR 0.00       | 2.05 [2.04–2.05] · IQR 0.01       | 2.11 [2.10–2.12] · IQR 0.01       | 6.45 [4.74–11.69] · IQR 3.68      | 18268.00 [18208.00–18304.00] · IQR 56.00  | 89.33 [88.98–89.98] · IQR 0.33   | 2.00 [2.00–2.00] · IQR 0.00      |
| mixed       | 16          | ok (5/5) | 855.30 [852.97–859.95] · IQR 1.34         | 17.24 [17.19–17.28] · IQR 0.03    | 34.63 [34.58–34.77] · IQR 0.12    | 35.26 [35.12–35.32] · IQR 0.09    | 41.09 [38.00–42.06] · IQR 0.52    | 18364.00 [18300.00–18396.00] · IQR 36.00  | 99.75 [99.71–100.04] · IQR 0.30  | 21.00 [18.00–22.00] · IQR 1.00   |
| mixed       | 64          | ok (5/5) | 848.32 [842.75–856.04] · IQR 6.89         | 73.41 [73.20–73.55] · IQR 0.12    | 81.61 [75.42–82.22] · IQR 2.92    | 146.61 [146.15–146.89] · IQR 0.52 | 155.32 [149.04–156.14] · IQR 3.26 | 18584.00 [18500.00–18668.00] · IQR 68.00  | 99.89 [99.63–99.94] · IQR 0.05   | 62.00 [61.00–70.00] · IQR 2.00   |
| postgres    | 1           | ok (5/5) | 1807.50 [1777.22–1859.64] · IQR 48.04     | 0.53 [0.51–0.55] · IQR 0.02       | 0.61 [0.60–0.62] · IQR 0.00       | 2.33 [2.26–2.38] · IQR 0.03       | 2.59 [2.57–2.79] · IQR 0.02       | 30928.00 [30852.00–30964.00] · IQR 60.00  | 60.33 [59.28–61.32] · IQR 1.32   | 2.00 [1.00–2.00] · IQR 0.00      |
| postgres    | 16          | ok (5/5) | 3543.46 [3515.23–3555.65] · IQR 11.78     | 4.33 [4.31–4.38] · IQR 0.02       | 6.28 [6.02–6.48] · IQR 0.18       | 7.04 [7.02–7.08] · IQR 0.02       | 7.84 [7.62–11.95] · IQR 0.24      | 47600.00 [44464.00–47740.00] · IQR 24.00  | 99.89 [99.55–99.89] · IQR 0.34   | 3.00 [3.00–3.00] · IQR 0.00      |
| postgres    | 64          | ok (5/5) | 2907.81 [2896.02–2916.51] · IQR 7.46      | 21.28 [21.26–21.40] · IQR 0.06    | 36.94 [36.26–37.16] · IQR 0.36    | 39.24 [39.14–40.77] · IQR 0.12    | 40.02 [39.76–50.09] · IQR 0.19    | 97696.00 [97696.00–97696.00] · IQR 0.00   | 100.00 [99.72–100.04] · IQR 0.29 | 18.00 [13.00–18.00] · IQR 2.00   |

</details>

<details>
<summary>Node.js · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                            | p95                            | p99                            | p99.9                          | Peak RSS                                       | CPU %                           | Max drift (ms)                 |
| ----------- | ----------- | -------- | ------------------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ | ---------------------------------------------- | ------------------------------- | ------------------------------ |
| static      | 1           | ok (5/5) | 13750.25 [11970.96–14125.25] · IQR 980.65  | 0.07 [0.07–0.08] · IQR 0.00    | 0.08 [0.08–0.10] · IQR 0.00    | 0.10 [0.09–0.16] · IQR 0.02    | 0.43 [0.37–1.17] · IQR 0.15    | 83868.00 [81940.00–87372.00] · IQR 4204.00     | 43.33 [41.66–47.66] · IQR 0.67  | 1.00 [0.00–5.00] · IQR 1.00    |
| static      | 16          | ok (5/5) | 19864.40 [19504.30–20063.89] · IQR 135.11  | 0.74 [0.73–0.75] · IQR 0.00    | 1.48 [1.46–1.49] · IQR 0.00    | 1.60 [1.54–2.03] · IQR 0.04    | 3.31 [2.17–3.67] · IQR 0.81    | 87832.00 [86920.00–89324.00] · IQR 32.00       | 56.99 [56.33–59.66] · IQR 0.67  | 1.00 [0.00–1.00] · IQR 0.00    |
| static      | 64          | ok (5/5) | 18649.99 [18625.36–19080.32] · IQR 322.61  | 3.29 [3.22–3.30] · IQR 0.03    | 4.60 [4.26–4.79] · IQR 0.18    | 6.59 [6.46–6.60] · IQR 0.09    | 14.72 [7.50–17.00] · IQR 5.46  | 91248.00 [90396.00–94804.00] · IQR 196.00      | 57.30 [56.97–59.64] · IQR 0.00  | 1.00 [1.00–10.00] · IQR 3.00   |
| precomputed | 1           | ok (5/5) | 7758.92 [6844.25–8046.77] · IQR 436.39     | 0.10 [0.10–0.10] · IQR 0.00    | 0.14 [0.13–0.15] · IQR 0.01    | 0.34 [0.32–0.55] · IQR 0.05    | 6.73 [6.36–9.88] · IQR 0.29    | 86568.00 [82040.00–87404.00] · IQR 1236.00     | 36.67 [34.31–43.90] · IQR 1.33  | 1.00 [1.00–2.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 9488.73 [8385.81–11003.22] · IQR 1840.77   | 1.13 [1.01–1.18] · IQR 0.15    | 6.07 [2.80–7.29] · IQR 2.44    | 11.53 [10.41–12.11] · IQR 1.23 | 15.35 [13.35–16.45] · IQR 1.43 | 89624.00 [87788.00–90612.00] · IQR 1856.00     | 48.91 [44.99–53.90] · IQR 4.43  | 1.00 [1.00–3.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 9718.64 [9327.79–10114.64] · IQR 529.40    | 4.58 [4.54–4.70] · IQR 0.15    | 16.09 [15.49–16.87] · IQR 0.91 | 20.90 [18.19–21.24] · IQR 1.10 | 26.57 [25.42–27.26] · IQR 0.49 | 97476.00 [90736.00–99088.00] · IQR 7708.00     | 52.52 [48.53–52.98] · IQR 0.70  | 4.00 [1.00–6.00] · IQR 1.00    |
| serialize   | 1           | ok (5/5) | 6904.97 [6267.07–7487.59] · IQR 457.43     | 0.11 [0.11–0.12] · IQR 0.00    | 0.16 [0.14–0.22] · IQR 0.01    | 0.36 [0.34–0.58] · IQR 0.01    | 7.28 [6.17–7.47] · IQR 0.42    | 86136.00 [82104.00–87124.00] · IQR 1088.00     | 49.00 [46.95–53.57] · IQR 4.00  | 1.00 [1.00–3.00] · IQR 1.00    |
| serialize   | 16          | ok (5/5) | 9955.43 [9246.92–10404.61] · IQR 694.94    | 1.07 [1.07–1.08] · IQR 0.01    | 4.83 [3.09–6.62] · IQR 2.11    | 11.43 [10.95–11.81] · IQR 0.16 | 14.26 [13.70–16.53] · IQR 0.92 | 98704.00 [97496.00–100152.00] · IQR 1528.00    | 73.97 [68.30–80.31] · IQR 5.76  | 1.00 [1.00–7.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 9641.36 [9007.07–9962.65] · IQR 275.69     | 4.59 [4.57–5.00] · IQR 0.05    | 17.60 [17.24–18.00] · IQR 0.23 | 23.37 [21.96–25.78] · IQR 2.34 | 27.22 [26.32–38.98] · IQR 2.61 | 99268.00 [98280.00–116208.00] · IQR 1716.00    | 74.17 [71.60–75.24] · IQR 1.97  | 4.00 [4.00–12.00] · IQR 0.00   |
| generic     | 1           | ok (5/5) | 6402.95 [6105.94–7156.89] · IQR 405.48     | 0.11 [0.11–0.12] · IQR 0.00    | 0.16 [0.15–0.25] · IQR 0.01    | 0.38 [0.35–0.67] · IQR 0.03    | 7.87 [6.63–10.00] · IQR 1.78   | 87992.00 [83756.00–89160.00] · IQR 1100.00     | 45.33 [43.66–52.66] · IQR 3.68  | 1.00 [1.00–2.00] · IQR 1.00    |
| generic     | 16          | ok (5/5) | 8560.20 [8154.10–9577.98] · IQR 608.70     | 1.07 [1.07–1.09] · IQR 0.02    | 7.84 [6.29–8.28] · IQR 1.23    | 12.05 [11.68–12.56] · IQR 0.43 | 14.90 [14.50–15.82] · IQR 0.31 | 97536.00 [96632.00–98856.00] · IQR 1300.00     | 63.57 [61.13–74.31] · IQR 7.98  | 1.00 [1.00–6.00] · IQR 0.00    |
| generic     | 64          | ok (5/5) | 9652.43 [9337.32–10529.05] · IQR 253.05    | 4.64 [4.59–5.03] · IQR 0.10    | 17.41 [17.07–17.85] · IQR 0.35 | 22.65 [19.29–25.30] · IQR 4.03 | 28.84 [26.90–29.94] · IQR 1.15 | 93428.00 [92960.00–95124.00] · IQR 1328.00     | 74.27 [71.86–80.26] · IQR 3.33  | 4.00 [4.00–11.00] · IQR 1.00   |
| parse       | 1           | ok (5/5) | 5468.98 [4967.79–5593.99] · IQR 128.79     | 0.16 [0.15–0.17] · IQR 0.00    | 0.20 [0.19–0.31] · IQR 0.01    | 0.41 [0.40–0.47] · IQR 0.01    | 6.58 [5.31–6.86] · IQR 0.74    | 87668.00 [83476.00–88504.00] · IQR 684.00      | 65.00 [62.25–66.99] · IQR 3.62  | 1.00 [1.00–3.00] · IQR 1.00    |
| parse       | 16          | ok (5/5) | 6749.48 [6140.39–7009.02] · IQR 213.02     | 1.94 [1.93–2.05] · IQR 0.03    | 4.11 [3.86–5.38] · IQR 0.37    | 10.80 [10.02–11.11] · IQR 0.80 | 14.41 [13.56–15.81] · IQR 0.39 | 94808.00 [94808.00–95312.00] · IQR 0.00        | 91.27 [90.27–93.27] · IQR 1.65  | 2.00 [2.00–7.00] · IQR 1.00    |
| parse       | 64          | ok (5/5) | 6674.49 [6084.54–6987.07] · IQR 233.03     | 8.47 [8.43–9.12] · IQR 0.05    | 19.90 [16.91–20.97] · IQR 0.98 | 27.02 [23.72–27.97] · IQR 0.86 | 30.97 [28.98–42.46] · IQR 1.77 | 111888.00 [111888.00–111888.00] · IQR 0.00     | 94.00 [91.43–96.39] · IQR 1.67  | 8.00 [7.00–22.00] · IQR 0.00   |
| transform   | 1           | ok (5/5) | 6918.59 [6532.32–7595.33] · IQR 611.73     | 0.11 [0.10–0.11] · IQR 0.00    | 0.15 [0.14–0.21] · IQR 0.01    | 0.36 [0.35–0.47] · IQR 0.03    | 7.51 [6.19–10.13] · IQR 1.77   | 85328.00 [82400.00–86568.00] · IQR 572.00      | 47.66 [44.00–55.00] · IQR 2.67  | 1.00 [1.00–3.00] · IQR 1.00    |
| transform   | 16          | ok (5/5) | 12091.83 [11795.50–13650.01] · IQR 965.04  | 0.92 [0.90–1.00] · IQR 0.01    | 2.27 [1.81–2.46] · IQR 0.45    | 10.10 [9.07–10.54] · IQR 0.32  | 14.04 [13.42–14.94] · IQR 0.19 | 95916.00 [88268.00–97552.00] · IQR 640.00      | 81.63 [76.64–84.30] · IQR 4.66  | 1.00 [1.00–4.00] · IQR 0.00    |
| transform   | 64          | ok (5/5) | 12382.24 [11440.50–12692.70] · IQR 428.98  | 3.95 [3.90–4.25] · IQR 0.07    | 16.01 [15.41–16.34] · IQR 0.12 | 19.64 [17.12–20.73] · IQR 2.44 | 23.06 [20.97–25.02] · IQR 0.71 | 114668.00 [97892.00–115448.00] · IQR 16856.00  | 79.57 [77.94–82.01] · IQR 1.71  | 5.00 [4.00–9.00] · IQR 1.00    |
| slice       | 1           | ok (5/5) | 10062.35 [9618.54–10524.53] · IQR 817.62   | 0.09 [0.08–0.09] · IQR 0.01    | 0.11 [0.10–0.11] · IQR 0.01    | 0.29 [0.27–0.30] · IQR 0.01    | 4.34 [1.85–4.58] · IQR 0.52    | 87280.00 [82932.00–87280.00] · IQR 604.00      | 43.66 [43.00–53.00] · IQR 1.33  | 1.00 [1.00–3.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 15276.47 [15157.74–15684.61] · IQR 362.73  | 0.83 [0.83–0.83] · IQR 0.00    | 1.67 [1.66–1.67] · IQR 0.01    | 7.60 [7.21–7.74] · IQR 0.32    | 13.19 [12.64–14.92] · IQR 1.76 | 89456.00 [87896.00–89680.00] · IQR 600.00      | 66.99 [64.62–68.99] · IQR 2.00  | 2.00 [1.00–11.00] · IQR 3.00   |
| slice       | 64          | ok (5/5) | 16828.86 [15393.79–17197.73] · IQR 491.19  | 3.62 [3.61–3.63] · IQR 0.00    | 5.64 [5.41–7.34] · IQR 0.11    | 7.57 [7.15–15.13] · IQR 2.46   | 15.62 [8.74–24.53] · IQR 6.94  | 95600.00 [87752.00–97448.00] · IQR 2108.00     | 73.62 [72.59–75.29] · IQR 1.69  | 3.00 [0.00–9.00] · IQR 2.00    |
| regexp      | 1           | ok (5/5) | 9702.85 [8691.74–9751.49] · IQR 116.00     | 0.10 [0.09–0.10] · IQR 0.00    | 0.12 [0.12–0.16] · IQR 0.00    | 0.29 [0.29–0.30] · IQR 0.01    | 0.43 [0.36–2.30] · IQR 0.22    | 87404.00 [85832.00–87816.00] · IQR 1164.00     | 58.00 [57.33–61.66] · IQR 0.33  | 0.00 [0.00–2.00] · IQR 1.00    |
| regexp      | 16          | ok (5/5) | 15209.37 [14369.41–16838.10] · IQR 1719.16 | 0.87 [0.86–0.91] · IQR 0.01    | 1.73 [1.70–1.94] · IQR 0.04    | 5.78 [2.08–6.31] · IQR 3.51    | 11.46 [3.15–12.49] · IQR 7.86  | 97976.00 [97684.00–112120.00] · IQR 14316.00   | 93.30 [90.97–98.63] · IQR 7.66  | 1.00 [1.00–11.00] · IQR 0.00   |
| regexp      | 64          | ok (5/5) | 15657.19 [14755.42–16367.86] · IQR 761.04  | 3.86 [3.77–4.08] · IQR 0.14    | 6.57 [5.57–8.06] · IQR 0.73    | 8.88 [7.89–16.56] · IQR 7.93   | 17.32 [9.16–19.94] · IQR 3.98  | 113984.00 [97892.00–115548.00] · IQR 16376.00  | 99.19 [91.27–100.26] · IQR 5.33 | 4.00 [4.00–8.00] · IQR 0.00    |
| url         | 1           | ok (5/5) | 12172.58 [11278.78–13176.14] · IQR 1129.32 | 0.08 [0.07–0.09] · IQR 0.01    | 0.10 [0.09–0.10] · IQR 0.01    | 0.12 [0.10–0.24] · IQR 0.01    | 0.66 [0.61–1.24] · IQR 0.06    | 87776.00 [82908.00–88016.00] · IQR 4116.00     | 45.33 [43.33–49.66] · IQR 1.33  | 1.00 [0.00–2.00] · IQR 2.00    |
| url         | 16          | ok (5/5) | 18771.92 [18661.88–19028.34] · IQR 139.96  | 0.78 [0.77–0.79] · IQR 0.00    | 1.55 [1.54–1.57] · IQR 0.01    | 1.79 [1.62–2.08] · IQR 0.09    | 3.06 [2.51–4.05] · IQR 0.11    | 91484.00 [90368.00–92468.00] · IQR 92.00       | 63.66 [63.32–65.99] · IQR 0.34  | 1.00 [0.00–4.00] · IQR 1.00    |
| url         | 64          | ok (5/5) | 17874.16 [17845.85–18142.12] · IQR 206.55  | 3.44 [3.39–3.45] · IQR 0.02    | 4.76 [4.44–5.01] · IQR 0.09    | 6.89 [6.77–6.89] · IQR 0.08    | 11.89 [7.76–14.29] · IQR 4.78  | 90464.00 [90076.00–96636.00] · IQR 36.00       | 62.60 [61.97–64.63] · IQR 0.65  | 1.00 [0.00–8.00] · IQR 5.00    |
| file        | 1           | ok (5/5) | 5557.09 [5150.67–5828.89] · IQR 226.35     | 0.14 [0.14–0.15] · IQR 0.00    | 0.19 [0.19–0.22] · IQR 0.01    | 0.62 [0.60–0.77] · IQR 0.04    | 7.39 [7.31–8.92] · IQR 0.21    | 97064.00 [96260.00–97864.00] · IQR 916.00      | 51.66 [50.33–55.00] · IQR 2.00  | 1.00 [1.00–2.00] · IQR 1.00    |
| file        | 16          | ok (5/5) | 8866.33 [8502.05–9998.06] · IQR 333.01     | 1.25 [1.22–1.26] · IQR 0.02    | 6.77 [2.15–7.06] · IQR 1.13    | 11.76 [11.60–11.98] · IQR 0.07 | 15.13 [14.19–15.94] · IQR 1.13 | 118940.00 [101576.00–119652.00] · IQR 17372.00 | 76.50 [72.69–81.97] · IQR 3.33  | 1.00 [1.00–8.00] · IQR 0.00    |
| file        | 64          | ok (5/5) | 9295.15 [8689.03–9400.30] · IQR 181.37     | 4.87 [4.76–5.06] · IQR 0.03    | 18.18 [18.02–18.70] · IQR 0.51 | 24.41 [22.89–26.31] · IQR 0.34 | 29.05 [28.09–31.19] · IQR 1.03 | 126724.00 [124556.00–155128.00] · IQR 908.00   | 77.55 [75.02–82.15] · IQR 4.32  | 4.00 [3.00–10.00] · IQR 7.00   |
| promises    | 1           | ok (5/5) | 3058.98 [2849.63–3288.88] · IQR 140.07     | 0.26 [0.25–0.27] · IQR 0.01    | 0.38 [0.37–0.51] · IQR 0.07    | 1.11 [0.80–2.67] · IQR 0.27    | 9.08 [7.99–9.80] · IQR 0.99    | 97100.00 [95632.00–97100.00] · IQR 0.00        | 59.66 [55.99–61.99] · IQR 4.00  | 1.00 [1.00–4.00] · IQR 1.00    |
| promises    | 16          | ok (5/5) | 4218.77 [3872.12–4376.48] · IQR 130.76     | 3.16 [3.10–3.32] · IQR 0.09    | 8.61 [7.72–9.62] · IQR 0.31    | 14.59 [14.09–15.03] · IQR 0.25 | 16.46 [15.70–21.04] · IQR 1.07 | 119064.00 [118680.00–119700.00] · IQR 328.00   | 87.59 [86.82–88.58] · IQR 0.66  | 2.00 [2.00–4.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 4366.65 [3974.42–4414.15] · IQR 47.94      | 12.75 [12.70–13.46] · IQR 0.08 | 31.18 [30.77–32.85] · IQR 0.47 | 34.71 [33.62–37.49] · IQR 0.62 | 38.93 [37.81–55.32] · IQR 3.17 | 167272.00 [162572.00–169388.00] · IQR 2464.00  | 91.63 [91.28–92.93] · IQR 0.70  | 10.00 [10.00–17.00] · IQR 2.00 |
| mixed       | 1           | ok (5/5) | 4286.14 [3687.48–4365.14] · IQR 206.68     | 0.21 [0.21–0.23] · IQR 0.01    | 0.27 [0.25–0.34] · IQR 0.02    | 0.51 [0.50–0.78] · IQR 0.06    | 5.21 [4.56–6.81] · IQR 1.04    | 97436.00 [96040.00–97436.00] · IQR 0.00        | 69.66 [69.00–71.00] · IQR 1.33  | 1.00 [1.00–6.00] · IQR 1.00    |
| mixed       | 16          | ok (5/5) | 5573.56 [5102.45–5890.26] · IQR 115.81     | 2.53 [2.51–2.71] · IQR 0.01    | 3.43 [3.02–5.73] · IQR 0.48    | 11.39 [9.10–12.15] · IQR 0.82  | 14.83 [14.50–18.00] · IQR 0.23 | 98448.00 [97076.00–99448.00] · IQR 504.00      | 93.26 [91.60–95.60] · IQR 2.77  | 2.00 [2.00–5.00] · IQR 2.00    |
| mixed       | 64          | ok (5/5) | 5690.64 [5267.11–5878.86] · IQR 66.21      | 10.71 [10.57–11.23] · IQR 0.48 | 14.59 [11.74–20.78] · IQR 4.30 | 25.97 [21.01–29.12] · IQR 4.44 | 29.92 [26.76–46.28] · IQR 1.71 | 149272.00 [119248.00–156120.00] · IQR 33100.00 | 98.67 [98.27–100.00] · IQR 0.36 | 9.00 [7.00–45.00] · IQR 3.00   |
| postgres    | 1           | ok (5/5) | 4434.82 [3604.86–4809.04] · IQR 216.45     | 0.21 [0.20–0.25] · IQR 0.01    | 0.27 [0.25–0.34] · IQR 0.01    | 0.36 [0.29–0.94] · IQR 0.13    | 1.14 [1.09–4.00] · IQR 0.92    | 143256.00 [139032.00–143284.00] · IQR 0.00     | 36.00 [35.33–46.00] · IQR 2.33  | 0.00 [0.00–6.00] · IQR 2.00    |
| postgres    | 16          | ok (5/5) | 16839.65 [16262.95–17028.84] · IQR 153.48  | 0.91 [0.90–0.92] · IQR 0.00    | 1.33 [1.26–1.43] · IQR 0.07    | 1.99 [1.85–2.47] · IQR 0.15    | 2.70 [2.60–4.52] · IQR 0.32    | 150132.00 [147584.00–152620.00] · IQR 2512.00  | 89.64 [89.31–90.31] · IQR 0.00  | 0.00 [0.00–2.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 16773.37 [16426.24–17003.73] · IQR 299.75  | 3.69 [3.66–3.71] · IQR 0.01    | 4.99 [4.87–5.74] · IQR 0.18    | 6.44 [5.73–8.34] · IQR 0.57    | 12.42 [6.86–18.80] · IQR 8.56  | 146224.00 [143324.00–148520.00] · IQR 2948.00  | 91.19 [90.22–92.54] · IQR 0.33  | 1.00 [0.00–5.00] · IQR 3.00    |

</details>

<details>
<summary>Bun · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                      | p50                         | p95                            | p99                            | p99.9                           | Peak RSS                                    | CPU %                           | Max drift (ms)                 |
| ----------- | ----------- | -------- | ------------------------------------------ | --------------------------- | ------------------------------ | ------------------------------ | ------------------------------- | ------------------------------------------- | ------------------------------- | ------------------------------ |
| static      | 1           | ok (5/5) | 13551.44 [13431.93–14786.80] · IQR 540.46  | 0.07 [0.06–0.07] · IQR 0.01 | 0.09 [0.08–0.09] · IQR 0.00    | 0.11 [0.11–0.14] · IQR 0.01    | 0.50 [0.42–0.98] · IQR 0.35     | 65420.00 [65420.00–65420.00] · IQR 0.00     | 34.33 [33.33–38.66] · IQR 2.33  | 1.00 [1.00–1.00] · IQR 0.00    |
| static      | 16          | ok (5/5) | 21463.21 [21239.17–21562.66] · IQR 140.48  | 0.68 [0.68–0.68] · IQR 0.00 | 1.35 [1.35–1.35] · IQR 0.00    | 1.57 [1.50–1.83] · IQR 0.16    | 2.88 [2.25–3.27] · IQR 0.49     | 65788.00 [65788.00–67140.00] · IQR 1352.00  | 43.66 [42.99–48.33] · IQR 2.00  | 1.00 [1.00–2.00] · IQR 0.00    |
| static      | 64          | ok (5/5) | 20583.36 [18527.83–21019.07] · IQR 1032.59 | 3.02 [2.98–3.50] · IQR 0.04 | 3.80 [3.49–4.07] · IQR 0.25    | 5.24 [4.61–5.31] · IQR 0.32    | 7.00 [5.84–13.57] · IQR 1.21    | 72656.00 [66996.00–72656.00] · IQR 956.00   | 45.64 [41.30–48.29] · IQR 4.66  | 1.00 [1.00–5.00] · IQR 0.00    |
| precomputed | 1           | ok (5/5) | 8793.28 [8210.39–9130.35] · IQR 136.40     | 0.09 [0.09–0.09] · IQR 0.00 | 0.12 [0.12–0.12] · IQR 0.00    | 0.32 [0.24–0.43] · IQR 0.04    | 6.80 [6.57–8.15] · IQR 0.69     | 63100.00 [63100.00–63968.00] · IQR 868.00   | 28.67 [27.00–35.33] · IQR 1.33  | 1.00 [1.00–1.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 10462.66 [10333.91–11633.44] · IQR 340.60  | 1.05 [0.94–1.06] · IQR 0.03 | 4.45 [2.18–4.79] · IQR 0.18    | 11.30 [10.97–11.47] · IQR 0.14 | 15.09 [14.67–15.55] · IQR 0.65  | 65992.00 [65352.00–69264.00] · IQR 0.00     | 41.62 [38.58–47.66] · IQR 1.67  | 1.00 [1.00–3.00] · IQR 0.00    |
| precomputed | 64          | ok (5/5) | 10279.76 [9940.27–10589.39] · IQR 81.33    | 4.25 [4.18–4.74] · IQR 0.08 | 15.72 [15.61–15.95] · IQR 0.07 | 18.33 [17.92–19.80] · IQR 0.88 | 22.89 [20.68–25.73] · IQR 4.18  | 66172.00 [65836.00–66172.00] · IQR 0.00     | 39.97 [39.17–46.22] · IQR 3.68  | 1.00 [1.00–5.00] · IQR 0.00    |
| serialize   | 1           | ok (5/5) | 7443.63 [6408.81–7838.82] · IQR 194.11     | 0.10 [0.10–0.10] · IQR 0.00 | 0.15 [0.14–0.15] · IQR 0.01    | 0.48 [0.37–0.56] · IQR 0.12    | 7.36 [6.19–9.20] · IQR 0.89     | 69292.00 [69292.00–69292.00] · IQR 0.00     | 36.66 [32.00–42.33] · IQR 1.35  | 1.00 [1.00–1.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 10724.68 [9852.29–11601.84] · IQR 792.35   | 0.99 [0.98–1.00] · IQR 0.01 | 4.28 [2.64–6.24] · IQR 2.28    | 11.31 [10.87–11.78] · IQR 0.35 | 14.83 [14.03–17.35] · IQR 1.00  | 81656.00 [75936.00–87168.00] · IQR 0.00     | 63.65 [60.21–64.98] · IQR 2.66  | 1.00 [1.00–2.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 10058.74 [9801.00–10562.58] · IQR 149.14   | 4.42 [4.35–4.47] · IQR 0.09 | 16.04 [15.65–16.13] · IQR 0.11 | 19.92 [18.38–21.30] · IQR 1.22 | 27.03 [25.41–27.41] · IQR 0.72  | 84280.00 [77620.00–84280.00] · IQR 0.00     | 62.28 [59.61–63.60] · IQR 2.21  | 3.00 [1.00–5.00] · IQR 4.00    |
| generic     | 1           | ok (5/5) | 7293.97 [6926.61–7718.77] · IQR 399.41     | 0.10 [0.10–0.10] · IQR 0.00 | 0.14 [0.14–0.17] · IQR 0.01    | 0.43 [0.33–0.63] · IQR 0.09    | 7.38 [6.74–7.61] · IQR 0.65     | 69576.00 [69576.00–70372.00] · IQR 796.00   | 37.66 [36.33–41.66] · IQR 0.72  | 1.00 [1.00–1.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 9835.56 [9209.15–10331.38] · IQR 648.74    | 0.99 [0.99–0.99] · IQR 0.00 | 6.81 [5.11–7.18] · IQR 1.65    | 11.79 [11.34–12.84] · IQR 0.04 | 16.27 [14.59–17.05] · IQR 1.34  | 80756.00 [74832.00–82324.00] · IQR 1568.00  | 57.32 [54.65–63.91] · IQR 3.65  | 2.00 [1.00–2.00] · IQR 1.00    |
| generic     | 64          | ok (5/5) | 10156.92 [9700.98–10592.81] · IQR 54.34    | 4.43 [4.33–4.49] · IQR 0.10 | 16.01 [15.69–16.27] · IQR 0.41 | 20.80 [18.44–23.12] · IQR 1.98 | 26.84 [26.61–31.13] · IQR 3.28  | 86244.00 [78680.00–86244.00] · IQR 2216.00  | 62.11 [60.29–63.28] · IQR 2.54  | 1.00 [1.00–8.00] · IQR 4.00    |
| parse       | 1           | ok (5/5) | 5735.32 [5445.88–6042.64] · IQR 481.01     | 0.14 [0.14–0.14] · IQR 0.00 | 0.19 [0.19–0.24] · IQR 0.01    | 0.56 [0.52–0.70] · IQR 0.08    | 6.90 [5.93–9.01] · IQR 0.48     | 71440.00 [71436.00–72504.00] · IQR 1064.00  | 57.33 [52.94–59.66] · IQR 2.67  | 1.00 [1.00–1.00] · IQR 0.00    |
| parse       | 16          | ok (5/5) | 7471.53 [6835.16–7842.67] · IQR 326.95     | 1.66 [1.66–1.69] · IQR 0.01 | 4.87 [3.42–6.78] · IQR 0.95    | 10.49 [8.56–11.93] · IQR 1.17  | 15.07 [14.20–17.13] · IQR 1.63  | 84404.00 [75128.00–84404.00] · IQR 9276.00  | 87.95 [82.95–92.95] · IQR 6.16  | 3.00 [2.00–6.00] · IQR 3.00    |
| parse       | 64          | ok (5/5) | 7343.36 [7182.43–7640.82] · IQR 196.44     | 7.54 [7.49–7.65] · IQR 0.04 | 18.80 [18.59–19.14] · IQR 0.23 | 26.23 [25.50–26.63] · IQR 0.36 | 30.12 [29.64–33.53] · IQR 0.37  | 87584.00 [79972.00–87584.00] · IQR 5056.00  | 91.11 [88.79–94.10] · IQR 2.02  | 11.00 [6.00–19.00] · IQR 6.00  |
| transform   | 1           | ok (5/5) | 8296.46 [7765.67–8596.66] · IQR 595.32     | 0.10 [0.10–0.10] · IQR 0.00 | 0.13 [0.13–0.14] · IQR 0.01    | 0.39 [0.33–0.53] · IQR 0.14    | 6.41 [5.64–8.43] · IQR 1.10     | 68860.00 [68860.00–73364.00] · IQR 4504.00  | 38.33 [35.67–44.67] · IQR 1.43  | 2.00 [1.00–3.00] · IQR 1.00    |
| transform   | 16          | ok (5/5) | 11815.65 [10056.45–12994.30] · IQR 890.70  | 0.92 [0.91–0.93] · IQR 0.01 | 3.16 [1.86–6.76] · IQR 2.81    | 11.02 [10.18–11.96] · IQR 0.20 | 15.35 [15.14–16.68] · IQR 1.37  | 75780.00 [70380.00–81316.00] · IQR 5536.00  | 59.32 [55.99–65.65] · IQR 4.72  | 1.00 [1.00–3.00] · IQR 1.00    |
| transform   | 64          | ok (5/5) | 11872.84 [11430.89–12247.19] · IQR 531.32  | 3.97 [3.89–4.01] · IQR 0.05 | 15.30 [14.46–15.39] · IQR 0.85 | 19.04 [17.30–20.71] · IQR 1.24 | 26.37 [25.24–28.17] · IQR 1.10  | 91672.00 [75788.00–91672.00] · IQR 13996.00 | 62.29 [60.54–63.29] · IQR 0.67  | 3.00 [1.00–5.00] · IQR 1.00    |
| slice       | 1           | ok (5/5) | 10392.47 [10163.51–10634.54] · IQR 268.21  | 0.08 [0.08–0.08] · IQR 0.00 | 0.11 [0.10–0.11] · IQR 0.00    | 0.22 [0.15–0.39] · IQR 0.03    | 4.89 [4.36–5.29] · IQR 0.51     | 67484.00 [66352.00–67484.00] · IQR 1132.00  | 37.00 [36.99–42.33] · IQR 1.33  | 1.00 [1.00–3.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 18653.85 [15128.57–18769.77] · IQR 74.64   | 0.79 [0.79–0.80] · IQR 0.00 | 1.57 [1.56–1.62] · IQR 0.01    | 2.12 [1.76–8.45] · IQR 0.19    | 3.58 [3.00–13.78] · IQR 0.52    | 67100.00 [67100.00–73996.00] · IQR 6896.00  | 65.32 [58.31–67.66] · IQR 0.67  | 2.00 [1.00–4.00] · IQR 1.00    |
| slice       | 64          | ok (5/5) | 17987.24 [17802.79–18272.97] · IQR 24.79   | 3.44 [3.40–3.47] · IQR 0.02 | 5.52 [5.25–5.63] · IQR 0.03    | 6.84 [6.71–6.94] · IQR 0.06    | 7.17 [7.06–8.79] · IQR 1.53     | 83144.00 [69764.00–83696.00] · IQR 6816.00  | 66.95 [65.30–68.30] · IQR 1.33  | 4.00 [2.00–4.00] · IQR 2.00    |
| regexp      | 1           | ok (5/5) | 9352.41 [8937.33–9532.27] · IQR 524.18     | 0.09 [0.09–0.10] · IQR 0.00 | 0.12 [0.11–0.13] · IQR 0.01    | 0.31 [0.27–0.53] · IQR 0.06    | 4.56 [4.10–4.81] · IQR 0.15     | 73876.00 [67908.00–73876.00] · IQR 5968.00  | 49.62 [46.28–52.66] · IQR 1.34  | 1.00 [1.00–1.00] · IQR 0.00    |
| regexp      | 16          | ok (5/5) | 17565.58 [16796.99–18241.74] · IQR 735.25  | 0.73 [0.72–0.77] · IQR 0.04 | 1.50 [1.46–1.55] · IQR 0.06    | 3.67 [2.10–6.89] · IQR 2.17    | 11.35 [3.31–13.05] · IQR 8.28   | 72988.00 [70068.00–73884.00] · IQR 1760.00  | 93.30 [87.97–98.64] · IQR 9.00  | 1.00 [1.00–3.00] · IQR 2.00    |
| regexp      | 64          | ok (5/5) | 17938.45 [17493.82–19373.87] · IQR 565.38  | 3.26 [3.08–3.38] · IQR 0.06 | 6.01 [5.71–6.38] · IQR 0.19    | 8.18 [6.58–10.72] · IQR 2.32   | 12.76 [8.78–17.47] · IQR 4.32   | 93044.00 [80040.00–93204.00] · IQR 0.00     | 99.60 [96.87–99.89] · IQR 0.33  | 6.00 [4.00–10.00] · IQR 2.00   |
| url         | 1           | ok (5/5) | 12846.97 [12716.88–13853.85] · IQR 79.82   | 0.08 [0.06–0.08] · IQR 0.00 | 0.09 [0.08–0.10] · IQR 0.00    | 0.12 [0.11–0.22] · IQR 0.00    | 0.60 [0.53–1.01] · IQR 0.13     | 64640.00 [64640.00–64640.00] · IQR 0.00     | 34.99 [34.67–42.33] · IQR 1.33  | 1.00 [1.00–3.00] · IQR 0.00    |
| url         | 16          | ok (5/5) | 20709.12 [20278.56–20868.64] · IQR 138.17  | 0.71 [0.70–0.71] · IQR 0.00 | 1.40 [1.40–1.41] · IQR 0.00    | 1.62 [1.57–2.08] · IQR 0.12    | 2.60 [2.35–3.99] · IQR 0.36     | 70272.00 [68536.00–70272.00] · IQR 1736.00  | 47.65 [46.99–55.33] · IQR 2.67  | 1.00 [1.00–1.00] · IQR 0.00    |
| url         | 64          | ok (5/5) | 19806.16 [19702.15–19947.25] · IQR 179.17  | 3.13 [3.13–3.17] · IQR 0.01 | 3.96 [3.87–4.05] · IQR 0.09    | 5.33 [5.20–5.58] · IQR 0.21    | 6.59 [6.26–14.79] · IQR 0.47    | 73600.00 [67756.00–73600.00] · IQR 1328.00  | 50.31 [47.62–52.31] · IQR 2.34  | 2.00 [1.00–3.00] · IQR 2.00    |
| file        | 1           | ok (5/5) | 6211.08 [5681.33–6484.94] · IQR 213.00     | 0.12 [0.12–0.13] · IQR 0.00 | 0.17 [0.17–0.25] · IQR 0.00    | 0.45 [0.43–0.96] · IQR 0.04    | 7.80 [7.27–8.68] · IQR 0.81     | 71204.00 [71204.00–72284.00] · IQR 1080.00  | 41.00 [39.33–46.00] · IQR 2.67  | 1.00 [1.00–2.00] · IQR 1.00    |
| file        | 16          | ok (5/5) | 9525.81 [7895.64–9995.77] · IQR 936.86     | 1.10 [1.08–1.11] · IQR 0.02 | 6.70 [3.90–8.22] · IQR 1.78    | 11.87 [11.72–12.98] · IQR 0.34 | 15.84 [15.33–17.77] · IQR 1.76  | 84204.00 [74324.00–86004.00] · IQR 1800.00  | 62.48 [59.61–67.19] · IQR 3.43  | 1.00 [1.00–2.00] · IQR 0.00    |
| file        | 64          | ok (5/5) | 9771.50 [9471.01–10078.56] · IQR 218.40    | 4.77 [4.70–4.84] · IQR 0.06 | 16.46 [16.19–16.96] · IQR 0.29 | 20.39 [19.50–23.80] · IQR 0.56 | 27.40 [26.34–30.47] · IQR 0.84  | 81244.00 [81244.00–81244.00] · IQR 0.00     | 65.86 [63.91–70.28] · IQR 4.59  | 1.00 [1.00–5.00] · IQR 2.00    |
| promises    | 1           | ok (5/5) | 4380.74 [3856.85–4409.04] · IQR 216.54     | 0.17 [0.17–0.18] · IQR 0.00 | 0.30 [0.29–0.45] · IQR 0.04    | 0.71 [0.68–1.18] · IQR 0.13    | 7.75 [7.47–9.02] · IQR 0.35     | 78204.00 [78204.00–78204.00] · IQR 0.00     | 47.00 [46.33–50.33] · IQR 1.33  | 1.00 [1.00–1.00] · IQR 0.00    |
| promises    | 16          | ok (5/5) | 6704.46 [5608.84–6826.11] · IQR 632.70     | 1.66 [1.65–1.82] · IQR 0.13 | 8.08 [7.85–10.95] · IQR 0.46   | 13.75 [13.46–14.75] · IQR 0.36 | 16.51 [16.38–21.29] · IQR 3.59  | 81600.00 [81600.00–81600.00] · IQR 0.00     | 73.30 [65.64–75.55] · IQR 1.34  | 3.00 [2.00–4.00] · IQR 1.00    |
| promises    | 64          | ok (5/5) | 6203.45 [5886.89–6542.09] · IQR 229.46     | 7.31 [6.94–7.84] · IQR 0.48 | 24.57 [23.88–26.03] · IQR 0.41 | 32.05 [31.48–33.43] · IQR 0.92 | 37.90 [36.64–38.60] · IQR 0.85  | 84424.00 [84424.00–84424.00] · IQR 0.00     | 75.23 [71.91–78.73] · IQR 1.60  | 9.00 [6.00–12.00] · IQR 4.00   |
| mixed       | 1           | ok (5/5) | 4740.17 [4484.65–5093.73] · IQR 398.95     | 0.20 [0.18–0.20] · IQR 0.01 | 0.26 [0.23–0.31] · IQR 0.05    | 0.61 [0.56–0.67] · IQR 0.06    | 1.29 [1.02–2.67] · IQR 0.74     | 77788.00 [67280.00–77788.00] · IQR 0.00     | 67.66 [66.33–69.33] · IQR 0.67  | 1.00 [1.00–1.00] · IQR 0.00    |
| mixed       | 16          | ok (5/5) | 6680.69 [6170.59–6750.23] · IQR 175.18     | 2.01 [1.99–2.05] · IQR 0.00 | 4.30 [4.23–5.47] · IQR 0.22    | 9.14 [8.71–10.26] · IQR 1.17   | 14.68 [14.27–14.86] · IQR 0.13  | 80648.00 [78432.00–80648.00] · IQR 2216.00  | 94.59 [93.82–95.27] · IQR 0.33  | 6.00 [4.00–7.00] · IQR 2.00    |
| mixed       | 64          | ok (5/5) | 6790.67 [6216.63–7040.82] · IQR 291.37     | 8.75 [8.66–8.87] · IQR 0.14 | 14.61 [12.81–20.03] · IQR 1.26 | 21.42 [17.17–31.16] · IQR 6.01 | 31.15 [20.94–43.58] · IQR 12.00 | 78120.00 [78120.00–78120.00] · IQR 0.00     | 99.07 [97.75–100.07] · IQR 0.70 | 14.00 [11.00–16.00] · IQR 3.00 |
| postgres    | 1           | ok (5/5) | 4877.45 [4478.85–5133.05] · IQR 237.78     | 0.20 [0.19–0.20] · IQR 0.00 | 0.25 [0.23–0.28] · IQR 0.01    | 0.39 [0.29–1.06] · IQR 0.10    | 1.34 [1.02–2.02] · IQR 0.17     | 70832.00 [68676.00–70832.00] · IQR 0.00     | 33.00 [32.00–41.67] · IQR 1.67  | 1.00 [1.00–3.00] · IQR 0.00    |
| postgres    | 16          | ok (5/5) | 19459.31 [18715.51–19783.99] · IQR 345.84  | 0.76 [0.76–0.77] · IQR 0.01 | 1.32 [1.20–1.46] · IQR 0.08    | 2.13 [1.89–3.04] · IQR 0.18    | 3.51 [2.47–3.91] · IQR 0.53     | 75744.00 [73588.00–86952.00] · IQR 13364.00 | 81.65 [80.99–82.65] · IQR 1.33  | 2.00 [1.00–3.00] · IQR 1.00    |
| postgres    | 64          | ok (5/5) | 19168.10 [18350.45–19573.81] · IQR 338.74  | 3.07 [3.01–3.08] · IQR 0.01 | 4.98 [4.63–5.80] · IQR 0.40    | 6.57 [5.99–8.39] · IQR 1.11    | 10.63 [8.83–16.96] · IQR 2.54   | 82196.00 [82196.00–82196.00] · IQR 0.00     | 82.62 [82.29–83.90] · IQR 0.64  | 2.00 [1.00–2.00] · IQR 1.00    |

</details>

<details>
<summary>Deno · 39 combinations</summary>

| Workload    | Concurrency | Status   | Req/s                                     | p50                            | p95                            | p99                            | p99.9                           | Peak RSS                                       | CPU %                            | Max drift (ms)                 |
| ----------- | ----------- | -------- | ----------------------------------------- | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------- | ---------------------------------------------- | -------------------------------- | ------------------------------ |
| static      | 1           | ok (5/5) | 12393.85 [11826.32–12626.20] · IQR 63.70  | 0.08 [0.08–0.08] · IQR 0.00    | 0.09 [0.09–0.10] · IQR 0.00    | 0.13 [0.11–0.19] · IQR 0.01    | 0.53 [0.28–1.03] · IQR 0.15     | 81704.00 [77928.00–85448.00] · IQR 3724.00     | 50.66 [50.33–53.00] · IQR 0.67   | 1.00 [1.00–3.00] · IQR 1.00    |
| static      | 16          | ok (5/5) | 17692.71 [17584.11–17854.68] · IQR 59.16  | 0.83 [0.83–0.84] · IQR 0.01    | 1.66 [1.65–1.67] · IQR 0.01    | 1.79 [1.71–2.00] · IQR 0.04    | 2.97 [2.42–3.53] · IQR 0.27     | 82256.00 [76028.00–88492.00] · IQR 6172.00     | 65.66 [65.32–67.32] · IQR 0.33   | 1.00 [1.00–2.00] · IQR 0.00    |
| static      | 64          | ok (5/5) | 17109.56 [16912.95–17168.77] · IQR 133.92 | 3.63 [3.62–3.64] · IQR 0.02    | 4.86 [4.72–5.00] · IQR 0.19    | 7.24 [7.18–7.29] · IQR 0.06    | 14.94 [7.49–16.70] · IQR 7.28   | 92380.00 [80040.00–98596.00] · IQR 6392.00     | 64.63 [63.62–66.94] · IQR 0.34   | 1.00 [1.00–3.00] · IQR 2.00    |
| precomputed | 1           | ok (5/5) | 6720.80 [6569.04–6812.72] · IQR 181.31    | 0.12 [0.12–0.12] · IQR 0.00    | 0.17 [0.16–0.17] · IQR 0.00    | 0.34 [0.31–0.55] · IQR 0.03    | 7.47 [5.99–8.18] · IQR 1.33     | 73724.00 [70040.00–80532.00] · IQR 3632.00     | 51.66 [51.00–59.00] · IQR 1.67   | 2.00 [2.00–2.00] · IQR 0.00    |
| precomputed | 16          | ok (5/5) | 8921.94 [8231.36–9199.88] · IQR 556.75    | 1.35 [1.34–1.36] · IQR 0.01    | 4.67 [3.30–7.75] · IQR 3.25    | 12.02 [11.78–12.11] · IQR 0.06 | 14.79 [13.98–15.08] · IQR 0.32  | 89620.00 [77616.00–94704.00] · IQR 11896.00    | 77.30 [70.24–83.30] · IQR 6.66   | 3.00 [2.00–4.00] · IQR 1.00    |
| precomputed | 64          | ok (5/5) | 9179.08 [8859.16–9491.75] · IQR 109.06    | 5.56 [5.50–5.58] · IQR 0.04    | 18.28 [17.88–18.33] · IQR 0.23 | 22.67 [21.39–25.04] · IQR 1.67 | 29.71 [29.41–30.03] · IQR 0.40  | 100716.00 [80624.00–100820.00] · IQR 2748.00   | 78.93 [76.61–83.17] · IQR 3.66   | 7.00 [6.00–8.00] · IQR 1.00    |
| serialize   | 1           | ok (5/5) | 5478.63 [5109.30–5810.28] · IQR 270.84    | 0.14 [0.14–0.15] · IQR 0.00    | 0.21 [0.19–0.24] · IQR 0.04    | 0.40 [0.31–0.62] · IQR 0.19    | 7.41 [6.61–7.69] · IQR 0.32     | 72124.00 [68616.00–78252.00] · IQR 6296.00     | 56.33 [55.00–60.33] · IQR 2.33   | 2.00 [2.00–3.00] · IQR 0.00    |
| serialize   | 16          | ok (5/5) | 7145.58 [6266.39–7502.57] · IQR 967.98    | 1.76 [1.75–1.79] · IQR 0.01    | 5.71 [3.12–9.22] · IQR 3.43    | 12.86 [12.44–12.98] · IQR 0.47 | 15.27 [14.44–15.99] · IQR 0.83  | 90240.00 [78528.00–93992.00] · IQR 4136.00     | 82.29 [71.63–86.28] · IQR 12.32  | 2.00 [2.00–4.00] · IQR 1.00    |
| serialize   | 64          | ok (5/5) | 7423.43 [7092.98–7646.14] · IQR 249.62    | 7.21 [7.19–7.25] · IQR 0.03    | 20.00 [19.63–20.96] · IQR 0.22 | 27.71 [27.17–28.46] · IQR 0.80 | 30.24 [29.97–30.83] · IQR 0.57  | 105160.00 [100440.00–138096.00] · IQR 31712.00 | 87.12 [85.04–88.77] · IQR 2.56   | 8.00 [7.00–15.00] · IQR 1.00   |
| generic     | 1           | ok (5/5) | 5123.07 [5034.12–5569.79] · IQR 371.80    | 0.15 [0.14–0.15] · IQR 0.00    | 0.24 [0.20–0.24] · IQR 0.03    | 0.50 [0.37–0.65] · IQR 0.18    | 7.57 [7.22–8.16] · IQR 0.64     | 72260.00 [68932.00–78480.00] · IQR 6088.00     | 55.98 [53.33–58.33] · IQR 0.67   | 2.00 [2.00–3.00] · IQR 0.00    |
| generic     | 16          | ok (5/5) | 6836.73 [6348.53–7859.33] · IQR 1351.24   | 1.76 [1.74–1.80] · IQR 0.02    | 5.64 [1.99–8.72] · IQR 5.66    | 12.52 [12.30–12.96] · IQR 0.39 | 14.98 [14.39–15.46] · IQR 0.11  | 87236.00 [75796.00–91596.00] · IQR 4988.00     | 83.95 [72.44–87.61] · IQR 13.66  | 2.00 [2.00–4.00] · IQR 1.00    |
| generic     | 64          | ok (5/5) | 7685.81 [6860.77–7962.60] · IQR 230.56    | 7.16 [7.11–7.30] · IQR 0.05    | 19.86 [19.24–20.36] · IQR 0.39 | 27.57 [22.56–28.53] · IQR 5.03 | 30.21 [29.42–31.41] · IQR 0.97  | 133020.00 [100320.00–135996.00] · IQR 32260.00 | 87.55 [85.40–90.14] · IQR 1.25   | 7.00 [7.00–15.00] · IQR 0.00   |
| parse       | 1           | ok (5/5) | 5180.28 [5088.00–5475.63] · IQR 91.79     | 0.16 [0.16–0.17] · IQR 0.00    | 0.22 [0.20–0.24] · IQR 0.04    | 0.38 [0.31–0.44] · IQR 0.09    | 6.27 [5.82–6.73] · IQR 0.60     | 73504.00 [68344.00–75160.00] · IQR 4840.00     | 65.66 [63.00–68.33] · IQR 2.67   | 2.00 [1.00–3.00] · IQR 1.00    |
| parse       | 16          | ok (5/5) | 6822.40 [5989.14–6931.78] · IQR 511.60    | 2.09 [2.08–2.15] · IQR 0.02    | 2.57 [2.41–7.21] · IQR 2.81    | 9.54 [9.45–13.46] · IQR 0.06   | 15.10 [13.62–15.35] · IQR 1.07  | 92788.00 [86816.00–99304.00] · IQR 6440.00     | 91.94 [81.93–93.27] · IQR 1.36   | 3.00 [2.00–8.00] · IQR 0.00    |
| parse       | 64          | ok (5/5) | 6440.28 [6332.89–6848.70] · IQR 229.04    | 8.74 [8.51–8.82] · IQR 0.22    | 19.56 [18.52–22.00] · IQR 0.56 | 27.24 [24.98–28.00] · IQR 0.64 | 31.02 [28.91–32.15] · IQR 0.99  | 144576.00 [132872.00–144628.00] · IQR 8896.00  | 95.07 [93.07–96.38] · IQR 1.13   | 23.00 [8.00–26.00] · IQR 8.00  |
| transform   | 1           | ok (5/5) | 6799.37 [6148.50–6874.00] · IQR 218.39    | 0.12 [0.12–0.13] · IQR 0.00    | 0.17 [0.16–0.21] · IQR 0.01    | 0.28 [0.25–0.52] · IQR 0.05    | 6.38 [5.69–7.40] · IQR 0.56     | 74200.00 [68792.00–76360.00] · IQR 5464.00     | 57.66 [54.66–60.33] · IQR 2.00   | 2.00 [2.00–2.00] · IQR 0.00    |
| transform   | 16          | ok (5/5) | 8528.37 [7944.80–9881.25] · IQR 1326.04   | 1.44 [1.43–1.48] · IQR 0.02    | 5.10 [1.64–6.98] · IQR 4.46    | 11.47 [9.89–11.89] · IQR 1.10  | 14.79 [13.18–15.97] · IQR 0.25  | 94168.00 [78784.00–128860.00] · IQR 10204.00   | 80.30 [77.50–89.62] · IQR 7.99   | 4.00 [2.00–4.00] · IQR 1.00    |
| transform   | 64          | ok (5/5) | 9528.36 [8648.86–9566.36] · IQR 22.54     | 5.94 [5.86–6.04] · IQR 0.06    | 15.46 [13.06–17.96] · IQR 1.27 | 20.10 [19.12–23.30] · IQR 1.74 | 29.58 [27.89–32.52] · IQR 0.84  | 143792.00 [138176.00–145168.00] · IQR 5940.00  | 89.82 [89.16–91.16] · IQR 0.30   | 6.00 [5.00–12.00] · IQR 0.00   |
| slice       | 1           | ok (5/5) | 9662.41 [8965.71–9866.65] · IQR 56.24     | 0.09 [0.09–0.09] · IQR 0.00    | 0.11 [0.11–0.12] · IQR 0.00    | 0.22 [0.21–0.28] · IQR 0.01    | 4.54 [4.42–4.90] · IQR 0.29     | 72324.00 [69316.00–78520.00] · IQR 6192.00     | 50.66 [50.00–53.66] · IQR 0.33   | 2.00 [2.00–2.00] · IQR 0.00    |
| slice       | 16          | ok (5/5) | 15341.83 [15004.51–16005.74] · IQR 370.13 | 0.91 [0.90–0.91] · IQR 0.01    | 1.82 [1.79–1.83] · IQR 0.02    | 5.03 [2.76–6.39] · IQR 3.44    | 13.77 [11.46–14.04] · IQR 0.49  | 90720.00 [79044.00–96104.00] · IQR 11492.00    | 77.65 [75.65–79.99] · IQR 4.00   | 2.00 [2.00–2.00] · IQR 0.00    |
| slice       | 64          | ok (5/5) | 15918.40 [15095.93–16010.33] · IQR 707.18 | 3.92 [3.90–3.93] · IQR 0.02    | 6.03 [5.75–6.23] · IQR 0.32    | 7.90 [7.76–14.36] · IQR 6.20   | 12.73 [10.35–27.28] · IQR 9.42  | 102852.00 [88828.00–131432.00] · IQR 12920.00  | 82.95 [78.95–84.62] · IQR 0.67   | 2.00 [1.00–5.00] · IQR 1.00    |
| regexp      | 1           | ok (5/5) | 8965.72 [8179.74–8992.21] · IQR 95.41     | 0.10 [0.10–0.11] · IQR 0.00    | 0.13 [0.13–0.16] · IQR 0.00    | 0.21 [0.21–0.23] · IQR 0.00    | 0.60 [0.43–1.69] · IQR 0.19     | 77820.00 [71800.00–80548.00] · IQR 2792.00     | 61.33 [61.00–64.33] · IQR 1.33   | 1.00 [1.00–1.00] · IQR 0.00    |
| regexp      | 16          | ok (5/5) | 13668.11 [12956.28–13961.72] · IQR 630.44 | 1.09 [1.07–1.10] · IQR 0.01    | 1.62 [1.28–1.92] · IQR 0.53    | 3.20 [3.02–4.31] · IQR 1.11    | 10.14 [5.21–13.52] · IQR 1.04   | 128052.00 [88444.00–135164.00] · IQR 39632.00  | 98.96 [94.30–98.96] · IQR 1.67   | 4.00 [2.00–6.00] · IQR 1.00    |
| regexp      | 64          | ok (5/5) | 13673.19 [12692.67–13937.84] · IQR 392.03 | 4.46 [4.46–4.72] · IQR 0.02    | 6.11 [5.55–7.33] · IQR 0.66    | 11.18 [7.21–16.65] · IQR 4.00  | 16.61 [15.34–24.02] · IQR 2.83  | 144808.00 [144088.00–148324.00] · IQR 2096.00  | 99.84 [96.18–100.43] · IQR 0.62  | 7.00 [5.00–11.00] · IQR 4.00   |
| url         | 1           | ok (5/5) | 10848.85 [10307.70–11031.45] · IQR 66.08  | 0.09 [0.09–0.09] · IQR 0.00    | 0.11 [0.11–0.11] · IQR 0.00    | 0.15 [0.13–0.23] · IQR 0.00    | 0.72 [0.42–1.09] · IQR 0.10     | 73656.00 [70308.00–76912.00] · IQR 3316.00     | 54.00 [53.00–56.33] · IQR 0.33   | 1.00 [1.00–2.00] · IQR 1.00    |
| url         | 16          | ok (5/5) | 16633.92 [16526.48–16704.38] · IQR 118.29 | 0.89 [0.89–0.89] · IQR 0.00    | 1.77 [1.77–1.78] · IQR 0.00    | 1.89 [1.83–2.22] · IQR 0.10    | 3.11 [2.51–3.53] · IQR 0.75     | 85632.00 [79764.00–91556.00] · IQR 5856.00     | 75.66 [74.98–77.65] · IQR 0.33   | 1.00 [1.00–3.00] · IQR 1.00    |
| url         | 64          | ok (5/5) | 15908.65 [15875.92–16081.93] · IQR 134.12 | 3.88 [3.87–3.94] · IQR 0.02    | 5.06 [4.81–5.30] · IQR 0.06    | 7.74 [7.68–7.79] · IQR 0.08    | 8.31 [8.11–16.11] · IQR 0.38    | 95148.00 [85560.00–101352.00] · IQR 5768.00    | 74.63 [73.96–76.63] · IQR 0.67   | 2.00 [1.00–3.00] · IQR 1.00    |
| file        | 1           | ok (5/5) | 3632.14 [3383.76–3700.37] · IQR 183.12    | 0.24 [0.24–0.26] · IQR 0.00    | 0.31 [0.30–0.37] · IQR 0.05    | 0.50 [0.47–1.01] · IQR 0.17    | 7.43 [6.80–8.44] · IQR 0.81     | 87188.00 [80232.00–93288.00] · IQR 6152.00     | 62.66 [61.33–65.66] · IQR 3.66   | 2.00 [2.00–2.00] · IQR 0.00    |
| file        | 16          | ok (5/5) | 6562.95 [6073.46–6630.98] · IQR 461.77    | 1.83 [1.82–1.90] · IQR 0.04    | 6.37 [5.33–7.26] · IQR 1.12    | 13.43 [13.37–13.68] · IQR 0.14 | 16.89 [15.43–17.21] · IQR 0.77  | 147740.00 [110996.00–149500.00] · IQR 4340.00  | 85.61 [84.94–88.29] · IQR 1.65   | 4.00 [2.00–6.00] · IQR 3.00    |
| file        | 64          | ok (5/5) | 6853.69 [6269.75–6976.86] · IQR 374.16    | 7.49 [7.42–7.70] · IQR 0.23    | 21.23 [20.79–23.40] · IQR 1.52 | 29.03 [27.16–32.71] · IQR 1.03 | 34.45 [30.98–44.89] · IQR 4.68  | 148544.00 [146484.00–159796.00] · IQR 6224.00  | 91.19 [90.46–91.80] · IQR 0.20   | 7.00 [6.00–18.00] · IQR 7.00   |
| promises    | 1           | ok (5/5) | 1880.40 [1828.32–1945.27] · IQR 39.94     | 0.46 [0.44–0.47] · IQR 0.02    | 0.58 [0.56–0.61] · IQR 0.02    | 2.22 [1.19–2.56] · IQR 1.03    | 9.73 [9.07–11.35] · IQR 0.60    | 77868.00 [73308.00–81880.00] · IQR 4532.00     | 67.66 [65.33–70.65] · IQR 2.34   | 2.00 [1.00–3.00] · IQR 0.00    |
| promises    | 16          | ok (5/5) | 3072.60 [2934.88–3122.31] · IQR 93.50     | 4.45 [4.39–4.56] · IQR 0.03    | 10.15 [9.41–11.02] · IQR 1.30  | 16.82 [16.67–17.52] · IQR 0.14 | 22.03 [21.43–23.16] · IQR 1.30  | 155304.00 [138040.00–155304.00] · IQR 4560.00  | 93.23 [92.22–93.53] · IQR 0.61   | 5.00 [4.00–11.00] · IQR 0.00   |
| promises    | 64          | ok (5/5) | 3027.26 [2942.01–3071.24] · IQR 51.22     | 18.93 [18.64–19.03] · IQR 0.16 | 36.37 [35.99–37.46] · IQR 0.32 | 44.65 [42.84–53.58] · IQR 2.74 | 60.55 [46.57–83.99] · IQR 26.49 | 156560.00 [153620.00–157244.00] · IQR 1760.00  | 99.69 [99.38–99.84] · IQR 0.03   | 21.00 [18.00–21.00] · IQR 1.00 |
| mixed       | 1           | ok (5/5) | 3367.70 [2997.50–3402.92] · IQR 369.55    | 0.28 [0.27–0.31] · IQR 0.02    | 0.34 [0.33–0.40] · IQR 0.05    | 0.43 [0.43–1.04] · IQR 0.15    | 6.09 [5.04–6.37] · IQR 0.54     | 84844.00 [75748.00–89716.00] · IQR 4876.00     | 70.33 [70.32–72.66] · IQR 2.00   | 2.00 [2.00–3.00] · IQR 0.00    |
| mixed       | 16          | ok (5/5) | 5285.09 [5076.99–5493.07] · IQR 108.93    | 2.67 [2.63–2.74] · IQR 0.08    | 4.18 [3.95–5.48] · IQR 0.17    | 11.26 [10.31–12.12] · IQR 0.67 | 16.09 [15.36–18.67] · IQR 1.72  | 103780.00 [92160.00–133936.00] · IQR 35596.00  | 94.94 [94.59–96.27] · IQR 0.67   | 4.00 [3.00–5.00] · IQR 1.00    |
| mixed       | 64          | ok (5/5) | 5565.13 [5165.00–5601.58] · IQR 296.95    | 11.16 [11.07–11.41] · IQR 0.33 | 13.70 [13.33–17.00] · IQR 2.08 | 21.55 [18.37–28.57] · IQR 4.93 | 30.25 [23.30–39.95] · IQR 9.24  | 152488.00 [145136.00–165392.00] · IQR 2284.00  | 100.00 [99.98–100.28] · IQR 0.24 | 11.00 [8.00–16.00] · IQR 3.00  |
| postgres    | 1           | ok (5/5) | 3694.46 [3081.09–3855.31] · IQR 520.24    | 0.27 [0.26–0.32] · IQR 0.03    | 0.33 [0.32–0.39] · IQR 0.04    | 0.45 [0.38–0.99] · IQR 0.14    | 1.37 [0.67–2.08] · IQR 1.13     | 85428.00 [84804.00–85476.00] · IQR 84.00       | 41.33 [41.33–45.33] · IQR 3.67   | 1.00 [1.00–2.00] · IQR 1.00    |
| postgres    | 16          | ok (5/5) | 13002.22 [12595.89–13140.12] · IQR 40.75  | 1.19 [1.18–1.20] · IQR 0.01    | 1.58 [1.49–1.74] · IQR 0.04    | 2.16 [2.10–3.07] · IQR 0.19    | 3.10 [2.90–4.74] · IQR 0.20     | 105124.00 [91688.00–105420.00] · IQR 304.00    | 96.30 [95.97–96.64] · IQR 0.66   | 1.00 [1.00–3.00] · IQR 0.00    |
| postgres    | 64          | ok (5/5) | 11885.90 [11658.73–12065.15] · IQR 109.80 | 5.07 [5.05–5.10] · IQR 0.03    | 8.37 [6.56–8.51] · IQR 1.62    | 11.14 [10.49–11.50] · IQR 0.62 | 22.85 [16.22–29.16] · IQR 2.72  | 154424.00 [103448.00–154424.00] · IQR 2220.00  | 96.91 [96.86–98.19] · IQR 0.98   | 4.00 [3.00–5.00] · IQR 1.00    |

</details>

## HTTP application suite: implementation smoke (2026-12-20)

Issue [#728](https://github.com/nona-friends/nona/issues/728) adds the
[application protocol](bench/README.md#http-application-workloads-728).
The first Linux/PostgreSQL comparison was incomplete. Hosted
[run 50647226660](https://github.com/nona-friends/nona/actions/runs/50647226660)
measured `e6093734205ff1fa3048e6e448ebc8f40db77d99`: 153 of 156 cells completed,
but all three Nona PostgreSQL cells exited before readiness. The
[failure receipt and retained artifact](bench/http/evidence/2026-12-20-hosted-failed/README.md)
record the source, versions, protocol and review. The benchmark's forced module
flag bypassed its CommonJS entry wrapper; the corrected invocation passes the
native startup regression locally. A [later query preflight](https://github.com/nona-friends/nona/actions/runs/51940373119)
reached the server but returned HTTP 500 during authentication. The
[older driver run](https://github.com/nona-friends/nona/actions/runs/51970853384)
used different validation. The [completed comparison](#http-application-benchmarks-2026-12-27)
above reports the corrected driver separately.

A short Windows x64 correctness smoke on the shared owner's machine used Node.js
v26.9.0 and Nona 0.38.0 from base `9446dc5ebfe888dfe67a9a26fe319f6454679c32`
plus the uncommitted benchmark implementation (exact source hashes and dirty state
are retained in the report). CPU: AMD Ryzen 9 9950X3D 16-Core Processor .
All 12 non-database workloads passed byte/status/content-type checks at concurrency
1 and 2, with one 30ms warm-up and two 50ms measured repeats per cell (48 cells).
The same [synchronous read limitation](docs/fs.md#callbacks-and-promises)
applies to Nona's `file`, `promises` and `mixed` routes in this smoke test.
The two reads in `Promise.all` ran sequentially.
Median req/s at concurrency 1, shown only to demonstrate the reporting pipeline:

| Workload    | Node.js |  Nona |
| ----------- | ------: | ----: |
| precomputed |    4792 | 10701 |
| serialize   |    7367 |  7759 |
| generic     |    7422 |  7154 |
| parse       |    6022 |  6311 |
| slice       |   12821 | 10873 |
| regexp      |    8798 |  1003 |
| file        |    2728 |  2602 |
| mixed       |    2829 |  1321 |

These intervals are too short to assess throughput rankings, variability or tail
latency. Windows RSS/CPU are unavailable; Bun, Deno and PostgreSQL were not run.
All per-repeat percentiles, variability, coarse timer drift and individual request
latencies remain in the compressed [report](bench/http/evidence/2026-12-20-windows-smoke/report.json.gz)
and [raw samples](bench/http/evidence/2026-12-20-windows-smoke/samples.jsonl.gz).

## Current release (v0.38.0) against Node.js, Deno and Bun

_Superseded by [the v0.39.0 measurements](#current-release-v0390-against-nodejs-deno-and-bun)._

Measured on 2026-12-15 with 4 vCPUs on an Intel(R) Xeon(R) 6975P-C, 15.3 GiB of RAM and linux 7.0.0-1018-aws x64. Built from the feature-complete source before the release version bump. [Measured source 3e7e241](https://github.com/40oleg/nona/commit/3e7e241763ff2467c4f87fc3302d918ff642fc21) · [Hosted benchmark](https://github.com/40oleg/nona/actions/runs/49651390669)

Node.js v26.9.0, Deno 2.9.9, Bun 1.4.5, hyperfine 1.18.0 and Valgrind 3.22.0.

The benchmark uses ten fresh-process runs for corpus, micro, real programs and the Benchmarks Game after warm-up. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona builds. Are-We-Fast-Yet uses ten in-process iterations. The profiling suite records QEMU instruction counts and Node.js Callgrind measurements. Timing tables show the median and IQR. [Benchmark protocol](bench/README.md)

The full artifact retains the suite reports, raw timing samples, both HTTP generator traces and all 432 HTTP sample records. The hosted validator recorded Deno’s documented lodash default-import limitation. Sign in to GitHub and select `release-benchmark-3e7e241763ff2467c4f87fc3302d918ff642fc21-1` in the hosted run's Artifacts list. Artifact ID `16936137731`, SHA-256 `c488a18c9271f48a89c12a21f6fc14627bde26cfeb063c9d6f27ff1b7341c2ea`.

### Summary

Ratios below 1 indicate a shorter time for Nona than for Node.js.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.1                | 3                   | 3            | 11                  |
| Allocation, objects and collections    | 10    | ×2.0                | 1                   | 3            | 6                   |
| Strings, RegExp and JSON               | 26    | ×3.1                | 1                   | 8            | 17                  |
| I/O and the event loop                 | 5     | ×2.4                | 0                   | 1            | 4                   |
| Real programs                          | 9     | ×12                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×14                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×8.5                | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.468 (0.454–0.484) | 1.24           | 0.280    | 1.32         |
| Bun, `bun build --compile` | 2.34 (2.19–2.60)    | 104            | 0.138    | 23.5         |
| Bun, `bun x.js`            | 2.44 (2.35–2.87)    | (the runtime)  | —        | 25.1         |
| Deno, `deno run x.js`      | 14.0 (13.1–15.2)    | (the runtime)  | —        | 36.0         |
| Node, `node x.js`          | 18.9 (18.2–19.9)    | (the runtime)  | —        | 47.5         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 6.85 (6.82–6.87)                                                                        | 9.24           | 3.02     | 14.8         |
| Bun, `bun build --compile` | 10.5 (10.1–11.0)                                                                        | 104            | 0.150    | 38.7         |
| Bun, `bun x.js`            | 13.0 (12.8–13.7)                                                                        | (the runtime)  | —        | 42.6         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 30.9 (29.1–32.6)                                                                        | (the runtime)  | —        | 54.9         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 20.3 (20.1–21.2) | 15.1 (14.4–15.6) | 3.95 (3.82–4.10) | 1.80 (1.80–1.90) | 47.6         | 34.6         | 26.6        | 1.33         | ×0.1        |
| `002-binary-search`       | 20.9 (20.6–22.0) | 14.0 (13.4–15.3) | 4.20 (3.80–4.70) | 1.90 (1.90–1.98) | 47.7         | 34.9         | 27.4        | 1.48         | ×0.1        |
| `003-prime-sieve`         | 21.3 (20.4–21.9) | 14.7 (14.3–16.2) | 4.25 (3.63–4.50) | 1.85 (1.80–1.90) | 47.7         | 34.3         | 27.0        | 1.33         | ×0.1        |
| `004-closure-accounts`    | 21.0 (20.2–21.5) | 14.4 (14.1–15.2) | 4.40 (4.00–4.98) | 1.90 (1.82–1.90) | 48.5         | 33.5         | 27.3        | 1.42         | ×0.1        |
| `005-expression-parser`   | 21.4 (20.0–22.1) | 15.0 (13.6–15.4) | 4.25 (3.75–4.75) | 1.90 (1.80–1.98) | 48.5         | 34.7         | 27.5        | 1.40         | ×0.1        |
| `006-tree-traversal`      | 20.6 (20.0–21.1) | 15.1 (14.2–15.6) | 4.60 (4.30–4.75) | 1.90 (1.90–1.90) | 47.7         | 34.3         | 29.9        | 1.45         | ×0.1        |
| `007-shortest-path`       | 20.6 (20.1–21.9) | 14.3 (14.1–14.7) | 4.30 (4.05–4.50) | 1.90 (1.90–2.00) | 47.7         | 36.6         | 27.6        | 1.40         | ×0.1        |
| `008-matrix-multiply`     | 20.5 (19.7–21.4) | 14.3 (13.1–15.4) | 3.95 (3.73–4.80) | 2.00 (2.00–2.10) | 47.7         | 33.8         | 27.5        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 20.8 (19.8–21.6) | 15.1 (14.0–16.6) | 4.25 (4.05–4.38) | 1.90 (1.82–1.90) | 48.6         | 35.6         | 28.1        | 1.40         | ×0.1        |
| `010-exception-cleanup`   | 20.5 (19.9–21.6) | 14.6 (13.9–15.1) | 4.40 (4.05–4.47) | 1.90 (1.90–2.00) | 48.5         | 33.0         | 28.3        | 1.45         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                 | Bun                    | Nona                | Nona / Node |
| ---------------------------------------------------- | ---------------------- | -------------------- | ---------------------- | ------------------- | ----------- |
| `push` × N                                           | 5.29 (3.13–5.44)       | 3.31 (3.10–3.39)     | 2.07 (1.98–2.11)       | 2.70 (2.63–2.76)    | ×0.5        |
| `Array.from({length: N})`                            | 3.13 (3.10–3.20)       | 4.17 (3.36–5.66)     | 1.45 (1.36–1.51)       | 19.6 (19.3–19.7)    | ×6.3        |
| `new Array(N)` + fill                                | 0.901 (0.859–0.908)    | 0.778 (0.740–0.816)  | 0.759 (0.753–0.783)    | 1.90 (1.88–1.97)    | ×2.1        |
| Sum with a `for` loop                                | 1.01 (0.979–1.03)      | 1.22 (1.19–1.24)     | 0.533 (0.517–0.548)    | 0.656 (0.648–0.666) | ×0.6        |
| `map` → `filter` → `reduce`                          | 2.35 (2.27–2.49)       | 3.23 (2.41–3.53)     | 2.66 (2.56–2.83)       | 6.80 (6.76–6.92)    | ×2.9        |
| `sort` N numbers with a comparator                   | 24.2 (24.2–24.3)       | 29.2 (28.8–30.0)     | 23.2 (23.0–23.3)       | 59.0 (58.9–59.2)    | ×2.4        |
| Create N objects `{id, x, y, name}`                  | 9.40 (9.19–9.54)       | 10.9 (10.1–11.2)     | 2.70 (2.60–2.88)       | 13.1 (11.6–13.3)    | ≈×1.4       |
| Read 3 properties × N                                | 4.51 (4.39–4.64)       | 2.95 (1.92–4.80)     | 1.03 (1.00–1.05)       | 1.55 (1.34–1.67)    | ×0.3        |
| `Map.set` × N                                        | 8.29 (7.95–8.39)       | 7.93 (6.12–9.48)     | 9.18 (8.79–9.42)       | 11.6 (11.0–11.7)    | ≈×1.4       |
| `Map.get` × N                                        | 3.25 (3.12–3.35)       | 3.35 (3.05–3.76)     | 2.59 (2.51–2.79)       | 4.73 (4.60–4.80)    | ≈×1.5       |
| `Set.add` + `Set.has` × N                            | 7.18 (6.92–7.41)       | 6.52 (6.28–7.39)     | 11.0 (10.7–11.7)       | 21.0 (20.1–21.3)    | ×2.9        |
| `s += "abc" + i` × 20 000                            | 5.30 (5.11–5.47)       | 2.74 (2.55–3.10)     | 2.13 (2.04–2.35)       | 2.43 (2.41–2.54)    | ×0.5        |
| `split("1")` + `join("-")`                           | 1.03 (1.01–1.20)       | 1.42 (1.36–1.45)     | 2.10 (1.88–2.22)       | 3.18 (3.17–3.26)    | ×3.1        |
| `indexOf` in a loop                                  | 0.163 (0.155–0.174)    | 0.180 (0.170–0.186)  | 0.0643 (0.0538–0.0711) | 0.130 (0.129–0.142) | ≈×0.8       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.273 (0.256–0.285)    | 0.131 (0.129–0.148)  | 0.198 (0.186–0.202)    | 17.3 (17.3–17.4)    | ×64         |
| `fib(32)` recursive                                  | 16.8 (16.7–16.9)       | 17.0 (16.6–18.5)     | 13.3 (13.2–16.5)       | 42.3 (42.2–42.4)    | ×2.5        |
| 200×200 matrix multiply                              | 22.7 (22.4–23.0)       | 20.8 (20.6–21.1)     | 22.1 (21.7–22.3)       | 121 (121–122)       | ×5.3        |
| BigInt factorial 3000!                               | 0.109 (0.101–0.121)    | 0.116 (0.0985–0.126) | 0.171 (0.159–0.188)    | 0.673 (0.658–0.678) | ×6.2        |
| 5M short-lived objects                               | 11.6 (8.93–12.0)       | 8.55 (8.36–9.68)     | 11.2 (10.2–12.2)       | 36.6 (36.5–36.7)    | ×3.2        |
| Promise chain, `.then` × 100 000                     | 19.8 (19.6–20.4)       | 31.9 (30.4–32.7)     | 5.50 (5.22–5.93)       | 54.6 (54.3–54.9)    | ×2.8        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 081 (1 075–1 085)    | 2 106 (2 099–2 108)  | 1 065 (1 064–1 066)    | 1 071 (1 070–1 073) | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 6.50 (6.48–6.52)       | 7.19 (7.15–7.32)     | 6.23 (5.82–7.91)       | 19.0 (18.8–19.4)    | ×2.9        |
| `JSON.parse`, 2.9 MB                                 | 19.6 (19.4–19.7)       | 15.1 (15.0–15.3)     | 11.7 (10.5–12.6)       | 22.1 (22.0–22.3)    | ≈×1.1       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 3.97 (3.79–4.03)       | 7.34 (7.25–7.60)     | 2.11 (2.04–2.33)       | 17.1 (16.8–17.5)    | ×4.3        |
| `readFileSync` of the same file                      | 8.16 (7.83–8.37)       | 16.8 (16.6–17.0)     | 3.61 (3.55–4.00)       | 24.2 (24.0–24.4)    | ×3.0        |
| `Float64Array`: fill, sum, map, 1M                   | 11.2 (11.0–13.8)       | 13.1 (11.6–14.5)     | 13.2 (12.8–13.7)       | 17.8 (17.7–18.2)    | ×1.6        |
| Call `add(a, b)` × 10N                               | 5.46 (5.38–5.53)       | 4.29 (3.66–4.60)     | 4.85 (4.70–4.97)       | 19.1 (18.9–19.4)    | ×3.5        |
| Create and call N closures                           | 15.5 (15.3–15.6)       | 16.2 (15.4–16.5)     | 10.2 (9.84–10.6)       | 35.0 (34.3–35.7)    | ×2.3        |
| `call` + `apply` × 4N                                | 6.17 (5.61–7.03)       | 6.62 (6.13–7.64)     | 4.22 (4.17–4.52)       | 31.0 (30.8–31.6)    | ×5.0        |
| Method through an inheritance chain                  | 1.43 (1.36–1.46)       | 2.32 (2.22–2.37)     | 3.33 (3.28–3.42)       | 18.7 (18.6–18.8)    | ×13         |
| Polymorphic call, 3 classes                          | 3.03 (2.95–3.38)       | 3.52 (3.23–3.97)     | 7.57 (7.29–7.73)       | 28.0 (27.9–28.2)    | ×9.3        |
| `new Square(i)` × N                                  | 10.3 (9.91–10.7)       | 7.39 (6.97–7.73)     | 4.62 (4.22–5.15)       | 20.0 (18.6–21.5)    | ×1.9        |
| Long-string equality                                 | 0.705 (0.694–0.726)    | 0.263 (0.250–0.269)  | 0.454 (0.363–0.488)    | 0.578 (0.554–0.606) | ≈×0.8       |
| Substring search                                     | 0.0835 (0.0832–0.0844) | 0.118 (0.111–0.127)  | 0.0640 (0.0491–0.0680) | 0.195 (0.192–0.200) | ×2.3        |
| `split`/`replaceAll`                                 | 0.242 (0.232–0.249)    | 0.236 (0.228–0.271)  | 0.196 (0.182–0.213)    | 0.322 (0.313–0.333) | ≈×1.3       |
| Long `Map` keys                                      | 2.60 (2.53–2.65)       | 2.29 (2.19–2.92)     | 3.21 (2.95–3.59)       | 5.49 (5.28–5.71)    | ×2.1        |
| Global `match` with alternations over a log          | 0.433 (0.396–0.582)    | 2.33 (2.14–2.51)     | 0.323 (0.309–0.358)    | 2.89 (2.88–2.91)    | ×6.7        |
| `replaceAll`/`replace`/`split` with many matches     | 8.57 (8.51–8.90)       | 9.23 (8.10–10.2)     | 7.95 (7.30–8.82)       | 89.8 (88.8–90.7)    | ×10         |
| Typed array `fill`                                   | 0.533 (0.526–0.544)    | 0.610 (0.536–0.646)  | 0.611 (0.578–0.643)    | 0.529 (0.525–0.534) | ≈×1.0       |
| Typed array `copyWithin`/`set`                       | 1.64 (1.62–1.66)       | 1.75 (1.68–2.12)     | 1.73 (1.60–1.87)       | 1.90 (1.87–1.97)    | ≈×1.2       |
| Typed array searches                                 | 2.67 (2.65–2.68)       | 2.80 (2.70–3.07)     | 1.04 (1.01–1.06)       | 2.78 (2.76–2.79)    | ≈×1.0       |
| Typed array loops                                    | 5.70 (5.07–6.01)       | 1.91 (1.85–2.05)     | 2.19 (2.19–2.26)       | 1.46 (1.45–1.48)    | ×0.3        |
| `sort()` of N log lines                              | 2.32 (2.30–2.38)       | 1.78 (1.77–2.32)     | 1.47 (1.42–1.84)       | 2.68 (2.67–2.71)    | ≈×1.2       |
| `sort` of N log lines with a comparator              | 1.64 (1.60–1.68)       | 1.73 (1.66–2.08)     | 1.60 (1.49–1.93)       | 3.16 (3.15–3.18)    | ×1.9        |
| `toSorted()` of N log lines                          | 1.27 (1.26–1.28)       | 1.65 (1.45–1.75)     | 1.06 (0.924–1.17)      | 4.71 (4.69–4.73)    | ×3.7        |
| `sort()` of N numbers (as strings)                   | 0.800 (0.791–0.804)    | 1.03 (0.852–1.24)    | 0.470 (0.371–0.503)    | 3.54 (3.51–3.56)    | ×4.4        |
| `sort((a, b) => a - b)` of N numbers                 | 0.610 (0.604–0.676)    | 0.799 (0.761–0.961)  | 0.667 (0.551–0.702)    | 2.05 (2.01–2.06)    | ×3.4        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script            | Node, s                | Deno, s                | Bun, s                    | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ------------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.0604 (0.0589–0.0624) | 0.0689 (0.0646–0.0736) | 0.0367 (0.0359–0.0379)    | 0.0959 (0.0954–0.0960) | 64.6         | 59.6         | 48.1        | 35.6         | ×1.6        |
| `06_objects`      | 0.0565 (0.0554–0.0575) | 0.0590 (0.0570–0.0600) | 0.0342 (0.0326–0.0364)    | 0.0595 (0.0559–0.0600) | 81.1         | 71.6         | 61.8        | 49.1         | ≈×1.1       |
| `07_strings`      | 0.0290 (0.0276–0.0300) | 0.0297 (0.0283–0.0313) | 0.00960 (0.00932–0.00995) | 0.0269 (0.0268–0.0272) | 58.3         | 49.6         | 42.9        | 13.6         | ≈×0.9       |
| `08_numeric`      | 0.0635 (0.0627–0.0639) | 0.0652 (0.0622–0.0711) | 0.0421 (0.0414–0.0452)    | 0.171 (0.171–0.172)    | 57.8         | 51.6         | 43.2        | 10.2         | ×2.7        |
| `09_gc`           | 0.0329 (0.0313–0.0335) | 0.0343 (0.0335–0.0356) | 0.0163 (0.0154–0.0171)    | 0.0407 (0.0405–0.0410) | 56.5         | 50.0         | 48.0        | 12.4         | ≈×1.2       |
| `10_async`        | 1.13 (1.12–1.13)       | 2.17 (2.16–2.17)       | 1.08 (1.08–1.08)          | 1.14 (1.14–1.14)       | 74.4         | 79.8         | 45.4        | 76.9         | ≈×1.0       |
| `11_json`         | 0.0600 (0.0593–0.0604) | 0.0597 (0.0581–0.0618) | 0.0297 (0.0278–0.0311)    | 0.0609 (0.0601–0.0615) | 80.3         | 70.3         | 57.1        | 58.3         | ≈×1.0       |
| `12_fs`           | 0.0360 (0.0356–0.0368) | 0.0565 (0.0559–0.0613) | 0.0135 (0.0128–0.0139)    | 0.0479 (0.0472–0.0483) | 70.5         | 79.9         | 47.0        | 53.0         | ≈×1.3       |
| `13_typed`        | 0.0362 (0.0349–0.0382) | 0.0403 (0.0383–0.0446) | 0.0184 (0.0178–0.0190)    | 0.0217 (0.0214–0.0221) | 71.1         | 64.8         | 54.4        | 20.2         | ×0.6        |
| `14_calls`        | 0.0505 (0.0490–0.0525) | 0.0530 (0.0522–0.0555) | 0.0263 (0.0255–0.0274)    | 0.0983 (0.0962–0.0995) | 76.5         | 69.2         | 49.9        | 103          | ×1.9        |
| `15_classes`      | 0.0388 (0.0387–0.0397) | 0.0387 (0.0383–0.0398) | 0.0209 (0.0204–0.0215)    | 0.0723 (0.0708–0.0735) | 63.9         | 55.7         | 47.7        | 26.2         | ×1.9        |
| `16_string_scan`  | 0.0461 (0.0439–0.0481) | 0.0481 (0.0461–0.0507) | 0.0258 (0.0248–0.0265)    | 0.119 (0.118–0.120)    | 75.1         | 67.5         | 54.5        | 51.4         | ×2.6        |
| `17_typed_arrays` | 0.0357 (0.0351–0.0362) | 0.0352 (0.0338–0.0392) | 0.0133 (0.0125–0.0137)    | 0.0110 (0.0108–0.0111) | 59.2         | 52.4         | 39.5        | 7.74         | ×0.3        |
| `18_sort`         | 0.0321 (0.0299–0.0349) | 0.0353 (0.0336–0.0384) | 0.0120 (0.0111–0.0133)    | 0.0218 (0.0215–0.0219) | 56.9         | 48.1         | 38.7        | 12.3         | ≈×0.7       |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 53.3 (51.4–54.4) | 53.4 (51.5–54.8) | 59.0 (58.6–60.0) | 410 (410–411)          | ×7.7        |
| acorn: 10 more parses                                 | 161 (158–162)    | 134 (132–138)    | 181 (175–183)    | 2 936 (2 931–2 938)    | ×18         |
| JSON: `stringify` 100 000 records (20 MB)             | 145 (105–147)    | 106 (106–107)    | 64.6 (63.9–64.9) | 207 (205–208)          | ≈×1.4       |
| JSON: read the 20 MB file                             | 31.6 (31.3–32.4) | 62.9 (61.6–64.2) | 15.0 (14.9–15.1) | 71.6 (70.8–72.7)       | ×2.3        |
| JSON: `parse` 20 MB                                   | 134 (133–137)    | 116 (116–119)    | 81.1 (80.1–82.9) | 245 (243–246)          | ×1.8        |
| JSON: `stringify(…, null, 2)`                         | 132 (131–133)    | 139 (138–140)    | 79.4 (79.2–80.1) | 250 (248–251)          | ×1.9        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 47.1 (46.8–48.1) | —                | 54.9 (54.2–56.9) | 246 (245–256)          | ×5.2        |
| lodash: chunk/sumBy/countBy/pick                      | 46.4 (46.1–46.7) | —                | 38.3 (36.8–39.4) | 1 110 (1 103–1 169)    | ×24         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 61.8 (61.7–62.8) | —                | 73.6 (72.9–74.4) | 21 999 (21 892–22 167) | ×356        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 47.9 (47.7–48.2) | —                | 65.2 (61.5–68.8) | 333 (332–338)          | ×7.0        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 3.76 (3.72–3.78) | 5.04 (5.01–5.07) | 4.88 (4.77–5.00) | 34.6 (34.5–34.7)       | ×9.2        |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 17.2 (16.9–17.9) | 8.41 (8.36–8.49) | 13.4 (13.2–13.8) | 13.8 (13.6–13.9)       | ≈×0.8       |
| log-scan: capturing `exec` loop over 200 000 lines    | 30.5 (30.3–30.8) | 17.4 (17.1–17.6) | 16.9 (16.3–17.6) | 611 (609–612)          | ×20         |
| log-scan: `split` + `indexOf`/`includes` filters      | 18.0 (17.9–18.3) | 27.0 (26.3–27.6) | 22.3 (22.2–22.5) | 52.5 (52.2–53.1)       | ×2.9        |
| log-scan: default `sort` of 50 000 strings (#388)     | 22.2 (22.0–22.5) | 22.0 (21.8–22.1) | 19.7 (19.5–20.0) | 36.2 (36.1–36.5)       | ×1.6        |
| log-scan: `slice` keys into a `Map`                   | 21.0 (20.9–21.5) | 15.6 (15.2–16.0) | 19.2 (19.1–19.3) | 31.4 (31.3–31.5)       | ≈×1.5       |
| marked 12.0.2: first render                           | 27.7 (27.4–28.0) | 16.8 (16.6–17.0) | 15.5 (14.9–16.0) | 454 (453–454)          | ×16         |
| marked: 5 more renders                                | 25.4 (24.8–25.5) | 26.4 (25.2–27.6) | 34.6 (33.0–35.0) | 2 220 (2 218–2 224)    | ×88         |
| Prettier 3.6.2: first format of 2 000 lines           | 183 (181–185)    | 168 (167–170)    | 242 (236–247)    | 834 (831–838)          | ×4.6        |
| Prettier: 3 more formats                              | 297 (289–299)    | 269 (259–274)    | 320 (316–328)    | 2 373 (2 360–2 389)    | ×8.0        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.251 (0.249–0.253)    | 0.233 (0.230–0.234)    | 0.255 (0.249–0.259)    | 3.38 (3.38–3.39)    | 129          | 127          | 104         | 96.3         | ×13         |
| `json-big` | 0.603 (0.599–0.604)    | 0.619 (0.617–0.621)    | 0.351 (0.350–0.354)    | 1.54 (1.53–1.55)    | 446          | 406          | 382         | 769          | ×2.6        |
| `lodash`   | 0.277 (0.276–0.280)    | —                      | 0.283 (0.280–0.289)    | 23.8 (23.7–24.0)    | 139          | —            | 141         | 217          | ×86         |
| `log-scan` | 0.253 (0.251–0.254)    | 0.275 (0.273–0.284)    | 0.169 (0.167–0.169)    | 0.992 (0.989–0.995) | 233          | 213          | 162         | 245          | ×3.9        |
| `marked`   | 0.0804 (0.0800–0.0814) | 0.0701 (0.0676–0.0719) | 0.0582 (0.0563–0.0592) | 2.69 (2.69–2.70)    | 71.3         | 63.0         | 63.1        | 38.8         | ×33         |
| `prettier` | 0.533 (0.528–0.538)    | 0.482 (0.477–0.487)    | 0.590 (0.583–0.597)    | 3.23 (3.22–3.25)    | 205          | 187          | 151         | 180          | ×6.1        |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 66.6           | 74.2           | 81.3          | 314            | 24.8            | 17.6            | 30.2           | 311             | ×13                | ×4.7              |
| Richards (100)               | 88.6           | 98.3           | 90.1          | 1 568          | 81.5            | 83.5            | 74.4           | 1 555           | ×19                | ×18               |
| Json (100)                   | 47.3           | 45.5           | 57.5          | 441            | 33.0            | 32.8            | 24.8           | 437             | ×13                | ×9.3              |
| CD (250)                     | 104            | 95.3           | 103           | 724            | 58.2            | 56.0            | 59.9           | 719             | ×12                | ×7.0              |
| Havlak (1500)                | 146            | 141            | 195           | 2 057          | 74.0            | 73.8            | 136            | 2 065           | ×28                | ×14               |
| Bounce (1500)                | 37.8           | 32.4           | 34.0          | 598            | 30.2            | 29.9            | 26.7           | 593             | ×20                | ×16               |
| List (1500)                  | 37.9           | 36.4           | 41.2          | 266            | 32.2            | 31.6            | 30.6           | 266             | ×8.2               | ×7.0              |
| Mandelbrot (500)             | 37.7           | 32.7           | 34.0          | 81.8           | 31.0            | 30.8            | 31.0           | 81.7            | ×2.6               | ×2.2              |
| NBody (250000)               | 21.2           | 20.1           | 29.7          | 964            | 15.3            | 15.6            | 22.3           | 492             | ×32                | ×45               |
| Permute (1000)               | 31.2           | 32.5           | 35.1          | 460            | 29.4            | 29.4            | 32.5           | 460             | ×16                | ×15               |
| Queens (1000)                | 32.4           | 29.8           | 27.4          | 303            | 25.0            | 24.8            | 20.8           | 295             | ×12                | ×9.3              |
| Sieve (3000)                 | 57.5           | 56.0           | 57.7          | 578            | 45.1            | 45.5            | 47.4           | 574             | ×13                | ×10               |
| Storage (1000)               | 71.4           | 66.2           | 76.3          | 930            | 46.5            | 47.0            | 66.7           | 927             | ×20                | ×13               |
| Towers (600)                 | 36.3           | 37.3           | 32.9          | 387            | 34.4            | 34.1            | 24.8           | 385             | ×11                | ×11               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 66.6   | 37.0   | 32.6   | 34.6   | 24.8   | 16.5   | 314    | 299    | 304    | 317    | 311    | 307    |
| Richards  | 88.6   | 84.7   | 81.2   | 81.7   | 81.4   | 82.0   | 1 568  | 1 555  | 1 555  | 1 555  | 1 554  | 1 553  |
| Json      | 47.3   | 34.2   | 33.6   | 36.3   | 33.0   | 33.0   | 441    | 436    | 436    | 436    | 437    | 437    |
| Havlak    | 146    | 78.9   | 78.5   | 77.8   | 74.0   | 75.1   | 2 057  | 2 057  | 2 061  | 2 065  | 2 063  | 2 073  |
| NBody     | 21.2   | 15.1   | 15.3   | 15.3   | 15.1   | 15.9   | 964    | 493    | 492    | 492    | 492    | 494    |

The suite compiles to one 9.58 MB executable in 5.40 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.249 (0.248–0.253)    | 0.216 (0.214–0.219)    | 0.157 (0.156–0.160)    | 0.890 (0.880–0.902) | 351          | 138          | 77.4        | 91.2         | ×3.6        |
| fannkuch-redux (N=10)                    | 0.319 (0.318–0.320)    | 0.320 (0.319–0.329)    | 0.244 (0.243–0.244)    | 1.58 (1.57–1.58)    | 53.8         | 50.6         | 41.6        | 5.27         | ×4.9        |
| fasta (N=1000000)                        | 0.281 (0.278–0.283)    | 0.297 (0.294–0.299)    | 0.265 (0.263–0.266)    | 0.689 (0.686–0.690) | 87.5         | 84.8         | 70.3        | 29.6         | ×2.5        |
| k-nucleotide (INPUT=fasta 250 000)       | 0.798 (0.793–0.804)    | 0.835 (0.833–0.836)    | 0.624 (0.622–0.626)    | 7.16 (7.04–7.24)    | 125          | 117          | 111         | 120          | ×9.0        |
| mandelbrot (N=2000)                      | 0.242 (0.241–0.244)    | 0.251 (0.249–0.255)    | 0.244 (0.243–0.246)    | 0.981 (0.979–0.981) | 55.9         | 54.7         | 44.5        | 8.75         | ×4.0        |
| n-body (N=1000000)                       | 0.0889 (0.0870–0.0900) | 0.0950 (0.0943–0.0967) | 0.101 (0.0989–0.102)   | 3.87 (3.87–3.88)    | 56.0         | 54.2         | 40.3        | 12.7         | ×44         |
| spectral-norm (N=2000)                   | 0.948 (0.946–0.951)    | 0.896 (0.893–0.897)    | 0.297 (0.295–0.299)    | 3.06 (3.06–3.07)    | 55.5         | 54.3         | 38.3        | 5.27         | ×3.2        |
| reverse-complement (INPUT=fasta 250 000) | 0.0519 (0.0505–0.0531) | 0.0650 (0.0641–0.0664) | 0.0403 (0.0392–0.0419) | 0.770 (0.769–0.773) | 75.9         | 74.5         | 66.2        | 228          | ×15         |
| regex-redux (INPUT=fasta 250 000)        | 0.135 (0.132–0.138)    | 0.126 (0.124–0.128)    | 0.0483 (0.0467–0.0501) | 9.08 (9.07–9.08)    | 103          | 98.6         | 60.4        | 298          | ×67         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                             | Nona: top routines                                                                                                 |
| --------------------------------- | -------------- | -------------- | ---------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `01_hello` (SCALE 0.01)           | 106            | 1.17           | ×0.0                         | property access 38%, other runtime 41%, strings: hash 7%, allocation 5%                    | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.propIndexProbe` 6%, `rt.findOwnProperty` 6%  |
| `07_strings` (SCALE 0.01)         | 110            | 30.7           | ×6.1                         | RegExp engine (JS) 29%, other runtime 30%, property access 14%, string builtins (other) 6% | `js.regexpVm.fn.43` 11%, `js.regexpVm.fn.40` 8%, `rt.elementGet` 8%, `rt.getPropertyCached` 3%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 241            | 47.9           | ×0.3                         | compiled program 28%, allocation 14%, gc: sweep 8%, other runtime 29%                      | `js.main` 28%, `rt.allocRaw` 8%, `rt.sweepChunk` 7%, `rt.icGet` 7%, `rt.getPropertyCached` 7%                      |
| `14_calls` (SCALE 0.01)           | 282            | 82.2           | ×0.5                         | compiled program 31%, property access 21%, other runtime 29%, allocation 5%                | `js.main` 30%, `rt.getPropertyCached` 14%, `rt.Math.round.fn.code` 9%, `rt.propIndexProbe` 4%, `rt.alloc` 4%       |
| `15_classes` (SCALE 0.01)         | 299            | 101            | ×0.5                         | compiled program 35%, property access 19%, other runtime 39%, calls 4%                     | `js.main` 22%, `rt.getPropertyCached` 14%, `rt.icGet` 11%, `rt.icMethod` 8%, `js.fn.2` 7%                          |
| `awfy/awfy NBody` (SCALE 0.01)    | 284            | 140            | ≈×0.8                        | other runtime 52%, compiled program 17%, property access 19%, strings: compare 9%          | `rt.shapeLookup` 19%, `js.fn.433` 15%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 9%           |
| `awfy/awfy Richards` (SCALE 0.01) | 498            | 333            | ≈×0.8                        | other runtime 52%, property access 13%, compiled program 21%, strings: compare 2%          | `rt.shapeLookup` 24%, `rt.icGet` 15%, `rt.getPropertyCached` 10%, `js.fn.506` 6%, `rt.icMethod` 4%                 |
| `game/n-body N=1000` (SCALE 1)    | 167            | 57.8           | ≈×0.9                        | other runtime 51%, compiled program 17%, property access 19%, strings: compare 9%          | `rt.shapeLookup` 19%, `js.fn.2` 17%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 7%             |

### Release HTTP server (v0.38.0)

Each generator verified equivalent workloads before measuring throughput. A warm-up preceded five three-second runs per cell. Server and client occupied separate pinned vCPUs. The results include median throughput, min–max spread, p99 latency and peak RSS.

#### load

machine: Linux 7.0.0-1018-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: 3e7e241; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 76.6k (74.9k–78.2k)             | 86.8k (86.6k–87.3k)          | ×1.13       | 0.027 / 0.022       | 88 / 18             |
| json      | 72.8k (71.1k–74.3k)             | 79.5k (78.5k–80.4k)          | ×1.09       | 0.029 / 0.022       | 90 / 18             |
| headers   | 66.5k (65.8k–67.2k)             | 75.4k (74.9k–75.8k)          | ×1.13       | 0.033 / 0.023       | 82 / 24             |
| close     | 14.4k (14.4k–14.4k)             | 14.3k (14.3k–14.3k)          | ×0.99       | 0.036 / 0.049       | 147 / 18            |
| upload16k | 52.1k (52.1k–52.5k)             | 51.2k (50.9k–51.3k)          | ×0.98       | 0.035 / 0.037       | 93 / 18             |
| big64k    | 30.7k (30.2k–30.9k)             | 37.6k (37.3k–37.9k)          | ×1.22       | 0.111 / 0.044       | 94 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 125.5k (123.6k–126.1k)          | 161.4k (160.9k–161.6k)       | ×1.29       | 0.379 / 0.383       | 99 / 18             |
| json      | 120.9k (119.3k–121.3k)          | 135.4k (134.7k–136.0k)       | ×1.12       | 0.388 / 0.540       | 98 / 18             |
| headers   | 95.3k (94.5k–95.6k)             | 123.2k (122.8k–123.4k)       | ×1.29       | 0.459 / 0.588       | 93 / 24             |
| close     | 44.0k (43.7k–44.4k)             | 49.8k (49.5k–50.0k)          | ×1.13       | 3.919 / 0.697       | 148 / 18            |
| upload16k | 86.9k (79.0k–95.0k)             | 81.9k (77.5k–86.9k)          | ×0.94       | 0.702 / 0.711       | 112 / 18            |
| big64k    | 43.8k (43.1k–44.1k)             | 64.7k (64.5k–64.9k)          | ×1.48       | 0.900 / 0.958       | 147 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 118.5k (116.9k–120.7k)          | 162.2k (160.2k–162.4k)       | ×1.37       | 2.465 / 2.035       | 140 / 19            |
| json      | 116.1k (114.0k–117.2k)          | 138.2k (137.8k–138.7k)       | ×1.19       | 2.447 / 2.261       | 139 / 19            |
| headers   | 91.4k (89.1k–92.2k)             | 121.9k (120.7k–122.9k)       | ×1.33       | 3.057 / 2.546       | 140 / 26            |
| close     | 50.4k (50.2k–50.6k)             | 53.7k (51.3k–55.2k)          | ×1.07       | 3.917 / 3.040       | 157 / 19            |
| upload16k | 70.0k (65.8k–92.5k)             | 79.5k (77.5k–81.1k)          | ×1.14       | 9.421 / 3.465       | 198 / 19            |
| big64k    | 42.5k (41.7k–43.1k)             | 67.1k (65.5k–68.7k)          | ×1.58       | 6.406 / 4.422       | 177 / 19            |

#### wrk

machine: Linux 7.0.0-1018-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: 3e7e241; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 25.0k (24.3k–25.1k)             | 25.6k (25.4k–26.1k)          | ×1.02       | 0.061 / 0.052       | 86 / 18             |
| json      | 24.7k (23.8k–24.9k)             | 24.7k (24.6k–24.8k)          | ×1.00       | 0.062 / 0.055       | 88 / 18             |
| headers   | 23.2k (22.6k–23.4k)             | 23.9k (23.8k–24.0k)          | ×1.03       | 0.098 / 0.063       | 85 / 24             |
| close     | 17.6k (17.3k–17.6k)             | 17.3k (17.2k–17.3k)          | ×0.98       | 0.063 / 0.09        | 149 / 18            |
| upload16k | 20.9k (20.2k–21.0k)             | 20.4k (20.3k–20.4k)          | ×0.98       | 0.075 / 0.259       | 88 / 18             |
| big64k    | 13.5k (13.0k–13.7k)             | 14.7k (14.6k–14.8k)          | ×1.09       | 0.156 / 0.083       | 92 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 116.8k (113.9k–117.1k)          | 159.3k (157.9k–160.1k)       | ×1.36       | 0.499 / 0.379       | 101 / 18            |
| json      | 111.9k (108.7k–112.2k)          | 131.1k (130.4k–131.6k)       | ×1.17       | 0.448 / 0.548       | 101 / 18            |
| headers   | 91.9k (90.4k–92.6k)             | 114.3k (113.6k–114.5k)       | ×1.24       | 0.487 / 0.627       | 92 / 24             |
| close     | 45.7k (45.4k–46.2k)             | 45.2k (44.9k–45.6k)          | ×0.99       | 0.67 / 0.748        | 154 / 18            |
| upload16k | 67.8k (66.0k–70.5k)             | 84.4k (84.2k–84.5k)          | ×1.24       | 0.99 / 0.708        | 117 / 18            |
| big64k    | 42.7k (41.2k–42.8k)             | 64.3k (64.2k–64.4k)          | ×1.50       | 1.51 / 0.96         | 145 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 115.4k (106.9k–115.6k)          | 160.0k (159.7k–160.5k)       | ×1.39       | 2.54 / 2.01         | 115 / 20            |
| json      | 110.2k (105.5k–111.3k)          | 129.8k (129.6k–130.8k)       | ×1.18       | 2.72 / 2.38         | 122 / 19            |
| headers   | 87.7k (82.1k–88.1k)             | 114.9k (114.7k–115.2k)       | ×1.31       | 3.22 / 2.65         | 115 / 26            |
| close     | 48.2k (46.9k–48.5k)             | 49.1k (49.0k–49.2k)          | ×1.02       | 4.49 / 4.59         | 156 / 20            |
| upload16k | 83.3k (73.8k–84.2k)             | 86.2k (86.0k–86.7k)          | ×1.03       | 8.75 / 3.14         | 195 / 19            |
| big64k    | 43.1k (41.2k–44.1k)             | 65.9k (65.5k–66.3k)          | ×1.53       | 6.88 / 4.34         | 160 / 19            |

## Current release (v0.37.0) against Node.js, Deno and Bun

_Superseded by [the v0.38.0 measurements](#current-release-v0380-against-nodejs-deno-and-bun)._

Measured on 2026-12-03 at [`a0def6b`](https://github.com/40oleg/nona/commit/a0def6b58e8fd56a8bbe34d31076795541a024b1) in the [hosted release benchmark](https://github.com/40oleg/nona/actions/runs/47040776159). The runner had 4 vCPUs on an AMD EPYC 7763 64-Core Processor, 15.6 GiB of RAM and linux 7.0.0-1020-azure x64.

The compiler was built from the measured source before the release version bump. The runner recorded Node.js v26.9.0, Deno 2.9.8, Bun 1.4.5, hyperfine 1.18.0 and Valgrind 3.22.0.

The [benchmark protocol](bench/README.md) uses ten fresh-process runs for corpus, micro, real programs and the Benchmarks Game after warm-up. The micro scale is 0.1, the real-program scale is 1, and the game sizes are defined per case. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona builds. Are-We-Fast-Yet uses ten in-process iterations and reports the first iteration and the median of iterations 4–10. The profiling suite records QEMU instruction counts and Node.js Callgrind measurements. Timing tables show median and IQR. Executable and memory columns labelled MB use MiB.

The report checkpoint is `15691245658` (SHA-256 `987cbe6348828761461cb008f654d5333f60ac36f4fd9da06a5caebbdba2a9fb`). The complete archive `15692236777` (SHA-256 `9a872dd94af7f49c5a95c6cea9bf33cdd133cc712174894c847de73ba6a4ad39`) retains all seven report suites, both HTTP generator traces and all 432 HTTP sample records from the same runner. The validator documented Deno's lodash default-import failures and reported no other problems.

### Summary

Ratios below 1 indicate a shorter time for Nona than for Node.js.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.4                | 4                   | 1            | 12                  |
| Allocation, objects and collections    | 10    | ×2.1                | 0                   | 4            | 6                   |
| Strings, RegExp and JSON               | 26    | ×3.5                | 1                   | 6            | 19                  |
| I/O and the event loop                 | 5     | ×2.5                | 0                   | 1            | 4                   |
| Real programs                          | 9     | ×13                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×16                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×10.0               | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.868 (0.845–0.887) | 1.24           | 0.420    | 1.32         |
| Bun, `bun build --compile` | 4.19 (3.96–4.74)    | 104            | 0.180    | 23.7         |
| Bun, `bun x.js`            | 4.62 (4.10–5.08)    | (the runtime)  | —        | 25.3         |
| Deno, `deno run x.js`      | 19.7 (17.8–21.3)    | (the runtime)  | —        | 31.3         |
| Node, `node x.js`          | 25.6 (25.0–26.3)    | (the runtime)  | —        | 47.4         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 11.7 (11.7–11.8)                                                                        | 9.24           | 3.69     | 14.8         |
| Bun, `bun build --compile` | 16.4 (15.4–17.2)                                                                        | 104            | 0.193    | 38.8         |
| Bun, `bun x.js`            | 20.9 (19.7–21.8)                                                                        | (the runtime)  | —        | 42.6         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 44.1 (42.1–45.2)                                                                        | (the runtime)  | —        | 54.7         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 27.9 (27.7–28.5) | 22.1 (21.3–23.9) | 6.95 (6.40–7.47) | 2.70 (2.70–2.77) | 47.5         | 33.3         | 26.8        | 1.33         | ×0.1        |
| `002-binary-search`       | 29.3 (29.1–29.6) | 21.7 (20.3–24.2) | 6.90 (6.45–7.50) | 2.70 (2.63–2.70) | 47.6         | 32.8         | 27.6        | 1.48         | ×0.1        |
| `003-prime-sieve`         | 29.3 (28.8–29.5) | 21.3 (20.0–22.5) | 6.55 (6.40–7.53) | 2.60 (2.60–2.68) | 47.5         | 33.3         | 27.3        | 1.33         | ×0.1        |
| `004-closure-accounts`    | 28.8 (28.6–29.2) | 22.0 (21.2–23.1) | 6.85 (6.70–7.73) | 2.70 (2.70–2.70) | 48.3         | 32.8         | 27.5        | 1.42         | ×0.1        |
| `005-expression-parser`   | 29.6 (28.8–30.0) | 21.1 (20.0–24.6) | 6.75 (6.55–7.78) | 2.60 (2.60–2.68) | 48.3         | 34.1         | 27.7        | 1.40         | ×0.1        |
| `006-tree-traversal`      | 29.5 (29.2–30.2) | 22.9 (20.7–23.2) | 8.30 (7.67–9.28) | 2.70 (2.70–2.80) | 47.6         | 33.7         | 30.1        | 1.45         | ×0.1        |
| `007-shortest-path`       | 28.5 (28.0–30.4) | 23.1 (21.6–23.7) | 7.75 (7.22–7.95) | 2.80 (2.70–2.80) | 47.6         | 33.4         | 27.8        | 1.40         | ×0.1        |
| `008-matrix-multiply`     | 29.9 (28.8–32.3) | 22.1 (21.5–23.0) | 7.25 (7.03–7.92) | 2.90 (2.90–2.98) | 47.6         | 32.9         | 27.7        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 29.9 (29.3–30.7) | 21.6 (21.1–22.6) | 6.90 (6.63–7.93) | 2.75 (2.70–2.80) | 48.5         | 34.2         | 28.3        | 1.40         | ×0.1        |
| `010-exception-cleanup`   | 28.8 (27.9–29.6) | 20.9 (20.3–22.1) | 7.85 (7.07–8.68) | 2.80 (2.70–2.88) | 48.4         | 32.7         | 28.5        | 1.45         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                  | Bun                    | Nona                | Nona / Node |
| ---------------------------------------------------- | ---------------------- | --------------------- | ---------------------- | ------------------- | ----------- |
| `push` × N                                           | 6.35 (3.28–6.51)       | 4.11 (3.94–4.25)      | 3.13 (3.05–3.42)       | 4.67 (4.62–4.69)    | ≈×0.7       |
| `Array.from({length: N})`                            | 5.03 (4.96–5.12)       | 6.39 (6.13–6.65)      | 2.55 (2.29–2.63)       | 32.2 (32.1–32.3)    | ×6.4        |
| `new Array(N)` + fill                                | 1.28 (1.24–1.34)       | 1.01 (1.01–1.30)      | 1.24 (1.21–1.37)       | 2.94 (2.92–2.95)    | ×2.3        |
| Sum with a `for` loop                                | 1.98 (1.87–2.26)       | 1.73 (1.35–2.26)      | 0.725 (0.701–0.919)    | 0.901 (0.892–0.907) | ×0.5        |
| `map` → `filter` → `reduce`                          | 3.51 (3.45–3.59)       | 4.20 (3.97–4.43)      | 4.03 (3.84–4.24)       | 10.6 (10.6–10.7)    | ×3.0        |
| `sort` N numbers with a comparator                   | 34.7 (33.9–37.0)       | 40.6 (40.2–45.4)      | 32.4 (29.5–32.9)       | 85.6 (85.5–86.1)    | ×2.5        |
| Create N objects `{id, x, y, name}`                  | 14.3 (13.5–14.5)       | 10.8 (9.94–11.4)      | 4.06 (3.89–4.30)       | 18.5 (18.4–18.7)    | ≈×1.3       |
| Read 3 properties × N                                | 6.22 (6.05–6.56)       | 8.20 (7.64–8.55)      | 1.52 (1.51–1.56)       | 1.90 (1.87–1.93)    | ×0.3        |
| `Map.set` × N                                        | 12.5 (12.1–12.8)       | 14.0 (13.5–15.1)      | 9.91 (9.79–10.2)       | 15.5 (15.3–15.7)    | ≈×1.2       |
| `Map.get` × N                                        | 4.58 (4.45–4.76)       | 5.05 (4.62–5.27)      | 2.87 (2.76–3.28)       | 6.09 (5.98–6.16)    | ≈×1.3       |
| `Set.add` + `Set.has` × N                            | 10.4 (10.2–10.5)       | 9.41 (8.97–10.0)      | 14.5 (14.3–16.4)       | 29.0 (28.0–29.3)    | ×2.8        |
| `s += "abc" + i` × 20 000                            | 6.81 (6.76–7.10)       | 3.23 (2.73–3.49)      | 3.82 (3.55–3.99)       | 4.49 (4.46–4.51)    | ×0.7        |
| `split("1")` + `join("-")`                           | 1.52 (1.51–1.53)       | 2.38 (2.22–2.89)      | 3.57 (3.04–4.40)       | 5.31 (5.21–5.39)    | ×3.5        |
| `indexOf` in a loop                                  | 0.212 (0.202–0.275)    | 0.249 (0.215–0.284)   | 0.0594 (0.0571–0.0951) | 0.169 (0.169–0.170) | ≈×0.8       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.270 (0.250–0.464)    | 0.324 (0.202–0.418)   | 0.238 (0.235–0.270)    | 30.2 (30.0–30.4)    | ×112        |
| `fib(32)` recursive                                  | 24.7 (24.7–25.0)       | 26.1 (25.6–28.9)      | 17.7 (17.7–17.9)       | 81.6 (81.5–82.1)    | ×3.3        |
| 200×200 matrix multiply                              | 28.1 (27.2–29.6)       | 30.6 (29.8–31.7)      | 33.5 (32.2–34.8)       | 204 (204–205)       | ×7.3        |
| BigInt factorial 3000!                               | 0.159 (0.135–0.187)    | 0.390 (0.369–0.432)   | 0.252 (0.240–0.264)    | 0.913 (0.909–0.932) | ×5.7        |
| 5M short-lived objects                               | 14.2 (12.1–14.5)       | 9.65 (9.11–10.7)      | 16.3 (14.9–17.6)       | 49.7 (49.4–50.0)    | ×3.5        |
| Promise chain, `.then` × 100 000                     | 25.9 (25.4–26.3)       | 44.1 (42.5–47.1)      | 8.14 (7.45–9.11)       | 78.0 (77.5–78.5)    | ×3.0        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 068 (1 065–1 070)    | 2 075 (2 074–2 076)   | 1 064 (1 063–1 064)    | 1 076 (1 075–1 076) | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 9.77 (9.70–9.78)       | 11.8 (11.2–12.7)      | 8.84 (8.70–13.5)       | 28.7 (28.5–28.8)    | ×2.9        |
| `JSON.parse`, 2.9 MB                                 | 30.3 (30.0–30.7)       | 25.9 (25.5–26.9)      | 15.8 (15.5–16.4)       | 33.8 (33.7–33.9)    | ≈×1.1       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 5.63 (5.60–5.69)       | 10.9 (10.2–11.2)      | 3.81 (3.49–3.97)       | 30.1 (30.0–30.2)    | ×5.3        |
| `readFileSync` of the same file                      | 14.3 (14.3–14.4)       | 27.7 (27.4–28.1)      | 6.21 (5.98–6.62)       | 38.1 (37.8–38.5)    | ×2.7        |
| `Float64Array`: fill, sum, map, 1M                   | 12.1 (11.7–12.2)       | 16.2 (14.7–17.9)      | 19.0 (18.9–19.6)       | 33.9 (33.8–34.0)    | ×2.8        |
| Call `add(a, b)` × 10N                               | 7.04 (6.96–7.07)       | 5.45 (3.86–6.06)      | 6.77 (6.75–6.85)       | 31.4 (31.3–31.5)    | ×4.5        |
| Create and call N closures                           | 20.0 (19.6–20.5)       | 20.9 (18.7–21.4)      | 13.1 (12.5–13.3)       | 57.7 (57.4–58.1)    | ×2.9        |
| `call` + `apply` × 4N                                | 9.03 (6.99–9.64)       | 10.8 (9.29–11.7)      | 6.11 (6.04–8.54)       | 50.1 (49.9–50.4)    | ×5.5        |
| Method through an inheritance chain                  | 2.03 (2.03–2.23)       | 2.89 (2.79–3.11)      | 5.46 (5.28–6.51)       | 37.7 (37.5–38.0)    | ×19         |
| Polymorphic call, 3 classes                          | 3.78 (3.57–4.55)       | 5.53 (4.92–5.75)      | 12.2 (11.2–12.7)       | 54.1 (54.0–54.3)    | ×14         |
| `new Square(i)` × N                                  | 13.7 (13.4–13.9)       | 7.01 (5.99–7.42)      | 7.56 (7.09–7.69)       | 31.6 (31.6–31.9)    | ×2.3        |
| Long-string equality                                 | 0.991 (0.970–3.28)     | 0.434 (0.265–0.462)   | 0.484 (0.444–0.716)    | 1.08 (1.07–1.10)    | ≈×1.1       |
| Substring search                                     | 0.0839 (0.0834–0.0840) | 0.0946 (0.0924–0.138) | 0.0707 (0.0696–0.0922) | 0.244 (0.242–0.244) | ×2.9        |
| `split`/`replaceAll`                                 | 0.311 (0.296–0.326)    | 0.300 (0.279–0.368)   | 0.318 (0.309–0.327)    | 0.476 (0.460–0.496) | ×1.5        |
| Long `Map` keys                                      | 3.54 (3.51–3.56)       | 3.85 (3.34–5.00)      | 4.47 (4.35–4.68)       | 7.82 (7.76–7.87)    | ×2.2        |
| Global `match` with alternations over a log          | 0.579 (0.569–0.639)    | 3.26 (2.90–3.75)      | 0.463 (0.440–0.536)    | 4.71 (4.70–4.74)    | ×8.1        |
| `replaceAll`/`replace`/`split` with many matches     | 14.0 (12.7–15.5)       | 12.8 (11.4–13.4)      | 10.2 (9.86–11.5)       | 132 (131–133)       | ×9.4        |
| Typed array `fill`                                   | 0.632 (0.613–0.656)    | 0.686 (0.622–0.695)   | 0.743 (0.695–0.795)    | 0.966 (0.959–0.970) | ×1.5        |
| Typed array `copyWithin`/`set`                       | 4.77 (4.70–4.79)       | 1.58 (1.55–1.66)      | 1.54 (1.48–1.71)       | 2.48 (2.47–2.57)    | ×0.5        |
| Typed array searches                                 | 3.04 (2.93–3.05)       | 4.03 (3.20–4.41)      | 1.12 (1.11–1.96)       | 4.11 (4.08–4.14)    | ≈×1.4       |
| Typed array loops                                    | 7.46 (6.62–8.41)       | 4.92 (4.70–4.98)      | 3.12 (3.08–3.52)       | 2.49 (2.47–2.52)    | ×0.3        |
| `sort()` of N log lines                              | 3.00 (2.95–3.02)       | 2.66 (2.44–3.43)      | 1.95 (1.79–2.27)       | 4.28 (4.27–4.30)    | ≈×1.4       |
| `sort` of N log lines with a comparator              | 2.06 (1.95–2.16)       | 2.76 (2.41–3.04)      | 2.24 (2.17–2.66)       | 4.89 (4.86–4.89)    | ×2.4        |
| `toSorted()` of N log lines                          | 1.41 (1.40–1.42)       | 1.83 (1.59–2.20)      | 0.973 (0.961–1.01)     | 7.20 (7.18–7.21)    | ×5.1        |
| `sort()` of N numbers (as strings)                   | 1.10 (1.09–1.10)       | 1.40 (1.29–2.05)      | 0.497 (0.485–0.518)    | 5.52 (5.43–5.57)    | ×5.0        |
| `sort((a, b) => a - b)` of N numbers                 | 0.848 (0.834–0.883)    | 1.18 (1.00–1.45)      | 0.828 (0.823–1.01)     | 3.14 (3.12–3.16)    | ×3.7        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script            | Node, s                | Deno, s                | Bun, s                 | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.0842 (0.0841–0.0850) | 0.101 (0.0954–0.102)   | 0.0524 (0.0519–0.0544) | 0.147 (0.147–0.148)    | 65.0         | 58.5         | 48.3        | 35.6         | ×1.7        |
| `06_objects`      | 0.0820 (0.0808–0.0826) | 0.0911 (0.0871–0.0926) | 0.0444 (0.0435–0.0464) | 0.0834 (0.0827–0.0840) | 81.1         | 70.8         | 62.0        | 49.1         | ≈×1.0       |
| `07_strings`      | 0.0406 (0.0402–0.0410) | 0.0450 (0.0434–0.0481) | 0.0169 (0.0158–0.0181) | 0.0467 (0.0464–0.0470) | 58.3         | 49.0         | 43.0        | 13.6         | ≈×1.2       |
| `08_numeric`      | 0.0853 (0.0843–0.0873) | 0.0958 (0.0948–0.103)  | 0.0612 (0.0590–0.0622) | 0.296 (0.295–0.296)    | 57.9         | 50.4         | 43.4        | 10.2         | ×3.5        |
| `09_gc`           | 0.0452 (0.0435–0.0460) | 0.0500 (0.0482–0.0513) | 0.0272 (0.0252–0.0281) | 0.0568 (0.0565–0.0571) | 56.3         | 49.3         | 48.0        | 12.4         | ≈×1.3       |
| `10_async`        | 1.13 (1.12–1.13)       | 2.16 (2.16–2.16)       | 1.08 (1.08–1.08)       | 1.17 (1.17–1.17)       | 74.1         | 78.2         | 45.5        | 76.9         | ≈×1.0       |
| `11_json`         | 0.0864 (0.0857–0.0875) | 0.0960 (0.0912–0.0976) | 0.0442 (0.0413–0.0478) | 0.0970 (0.0964–0.0979) | 80.2         | 70.0         | 57.5        | 58.3         | ≈×1.1       |
| `12_fs`           | 0.0529 (0.0526–0.0537) | 0.0893 (0.0880–0.0908) | 0.0226 (0.0224–0.0230) | 0.0789 (0.0784–0.0794) | 70.5         | 78.3         | 47.2        | 53.0         | ≈×1.5       |
| `13_typed`        | 0.0451 (0.0444–0.0461) | 0.0604 (0.0545–0.0655) | 0.0295 (0.0286–0.0304) | 0.0411 (0.0410–0.0412) | 70.5         | 64.1         | 54.7        | 20.2         | ≈×0.9       |
| `14_calls`        | 0.0701 (0.0693–0.0708) | 0.0855 (0.0766–0.0883) | 0.0368 (0.0362–0.0407) | 0.161 (0.161–0.162)    | 75.8         | 67.7         | 49.9        | 103          | ×2.3        |
| `15_classes`      | 0.0522 (0.0512–0.0527) | 0.0549 (0.0523–0.0564) | 0.0336 (0.0315–0.0357) | 0.133 (0.132–0.134)    | 63.7         | 52.9         | 48.2        | 26.2         | ×2.6        |
| `16_string_scan`  | 0.0665 (0.0653–0.0674) | 0.0769 (0.0729–0.0861) | 0.0381 (0.0365–0.0396) | 0.177 (0.177–0.178)    | 74.9         | 66.6         | 54.9        | 51.4         | ×2.7        |
| `17_typed_arrays` | 0.0499 (0.0489–0.0505) | 0.0549 (0.0527–0.0573) | 0.0189 (0.0186–0.0205) | 0.0171 (0.0169–0.0172) | 59.0         | 51.8         | 39.7        | 7.74         | ×0.3        |
| `18_sort`         | 0.0440 (0.0434–0.0445) | 0.0514 (0.0510–0.0545) | 0.0189 (0.0178–0.0196) | 0.0348 (0.0348–0.0350) | 56.6         | 47.3         | 39.1        | 12.5         | ≈×0.8       |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 84.6 (83.9–85.7) | 86.6 (83.8–87.9) | 89.5 (87.3–91.5) | 710 (708–713)          | ×8.4        |
| acorn: 10 more parses                                 | 269 (267–273)    | 222 (220–231)    | 286 (278–299)    | 5 121 (5 113–5 133)    | ×19         |
| JSON: `stringify` 100 000 records (20 MB)             | 236 (232–242)    | 175 (174–176)    | 88.3 (87.1–88.8) | 316 (313–320)          | ≈×1.3       |
| JSON: read the 20 MB file                             | 46.0 (45.9–46.2) | 90.7 (90.0–92.8) | 21.2 (21.0–21.5) | 105 (104–105)          | ×2.3        |
| JSON: `parse` 20 MB                                   | 203 (202–205)    | 196 (195–198)    | 107 (104–109)    | 356 (354–357)          | ×1.8        |
| JSON: `stringify(…, null, 2)`                         | 233 (231–235)    | 235 (233–236)    | 109 (108–110)    | 367 (364–368)          | ×1.6        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 67.0 (64.6–68.6) | —                | 75.5 (73.2–77.4) | 549 (526–558)          | ×8.2        |
| lodash: chunk/sumBy/countBy/pick                      | 68.4 (67.3–69.9) | —                | 55.4 (54.1–57.0) | 1 929 (1 926–1 933)    | ×28         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 101 (100–102)    | —                | 113 (108–114)    | 34 631 (34 616–34 652) | ×344        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 80.5 (79.0–82.2) | —                | 105 (102–106)    | 553 (552–556)          | ×6.9        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 4.07 (4.04–4.11) | 6.73 (6.18–6.77) | 5.98 (5.88–6.41) | 58.1 (57.8–58.3)       | ×14         |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 23.2 (22.9–23.5) | 7.35 (7.26–7.98) | 15.7 (15.5–15.8) | 18.8 (18.7–18.8)       | ≈×0.8       |
| log-scan: capturing `exec` loop over 200 000 lines    | 43.9 (43.7–44.4) | 25.3 (25.2–25.7) | 25.2 (24.5–26.3) | 1 009 (1 008–1 012)    | ×23         |
| log-scan: `split` + `indexOf`/`includes` filters      | 23.8 (22.4–24.5) | 38.2 (36.9–38.6) | 27.8 (26.8–28.9) | 73.6 (72.8–74.0)       | ×3.1        |
| log-scan: default `sort` of 50 000 strings (#388)     | 25.5 (24.9–26.7) | 26.6 (26.1–27.4) | 20.7 (20.2–21.4) | 54.2 (53.2–55.1)       | ×2.1        |
| log-scan: `slice` keys into a `Map`                   | 31.1 (30.8–32.2) | 23.0 (22.9–24.4) | 28.7 (28.5–28.9) | 47.9 (47.7–48.4)       | ×1.5        |
| marked 12.0.2: first render                           | 39.4 (39.0–40.4) | 37.9 (36.1–40.1) | 26.8 (26.1–27.8) | 717 (711–720)          | ×18         |
| marked: 5 more renders                                | 44.7 (43.8–45.7) | 44.1 (41.9–45.6) | 55.0 (52.3–56.8) | 3 458 (3 455–3 466)    | ×77         |
| Prettier 3.6.2: first format of 2 000 lines           | 310 (308–315)    | 314 (310–337)    | 386 (379–395)    | 1 486 (1 478–1 497)    | ×4.8        |
| Prettier: 3 more formats                              | 500 (496–507)    | 516 (505–541)    | 598 (583–615)    | 4 190 (4 183–4 208)    | ×8.4        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s             | Deno, s             | Bun, s                 | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ------------------- | ------------------- | ---------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.406 (0.405–0.409) | 0.380 (0.372–0.390) | 0.399 (0.390–0.408)    | 5.89 (5.88–5.90) | 129          | 124          | 105         | 95.7         | ×15         |
| `json-big` | 0.949 (0.938–0.958) | 0.969 (0.965–0.973) | 0.473 (0.470–0.485)    | 2.45 (2.43–2.46) | 445          | 407          | 368         | 769          | ×2.6        |
| `lodash`   | 0.422 (0.420–0.424) | —                   | 0.423 (0.416–0.430)    | 37.8 (37.8–37.9) | 138          | —            | 141         | 216          | ×90         |
| `log-scan` | 0.358 (0.356–0.361) | 0.410 (0.408–0.414) | 0.222 (0.219–0.223)    | 1.64 (1.63–1.64) | 232          | 214          | 157         | 245          | ×4.6        |
| `marked`   | 0.124 (0.123–0.126) | 0.128 (0.126–0.129) | 0.0958 (0.0937–0.0987) | 4.21 (4.20–4.21) | 71.7         | 61.4         | 63.2        | 38.8         | ×34         |
| `prettier` | 0.894 (0.886–0.902) | 0.914 (0.885–0.935) | 1.04 (1.01–1.05)       | 5.73 (5.71–5.75) | 206          | 199          | 177         | 180          | ×6.4        |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 100            | 108            | 113           | 566            | 24.7            | 24.5            | 50.4           | 543             | ×22                | ×5.6              |
| Richards (100)               | 134            | 133            | 124           | 2 765          | 108             | 108             | 100            | 2 755           | ×25                | ×21               |
| Json (100)                   | 68.3           | 76.7           | 105           | 752            | 45.8            | 46.9            | 34.3           | 749             | ×16                | ×11               |
| CD (250)                     | 145            | 145            | 139           | 1 219          | 82.3            | 81.4            | 87.5           | 1 200           | ×15                | ×8.4              |
| Havlak (1500)                | 206            | 200            | 254           | 4 289          | 97.8            | 95.4            | 163            | 4 282           | ×44                | ×21               |
| Bounce (1500)                | 43.7           | 44.1           | 43.5          | 940            | 33.6            | 33.2            | 29.9           | 934             | ×28                | ×22               |
| List (1500)                  | 55.5           | 54.2           | 53.7          | 383            | 46.6            | 46.2            | 37.2           | 377             | ×8.1               | ×6.9              |
| Mandelbrot (500)             | 50.6           | 49.7           | 47.0          | 127            | 42.9            | 42.9            | 42.8           | 127             | ×3.0               | ×2.5              |
| NBody (250000)               | 33.3           | 32.2           | 47.9          | 1 394          | 25.1            | 25.2            | 35.4           | 754             | ×30                | ×42               |
| Permute (1000)               | 50.5           | 58.3           | 55.1          | 723            | 52.6            | 48.5            | 44.1           | 719             | ×14                | ×14               |
| Queens (1000)                | 40.1           | 46.3           | 44.0          | 543            | 33.1            | 32.8            | 29.9           | 538             | ×16                | ×14               |
| Sieve (3000)                 | 74.9           | 73.4           | 72.3          | 685            | 63.3            | 58.9            | 60.4           | 670             | ×11                | ×9.1              |
| Storage (1000)               | 94.8           | 106            | 99.0          | 1 417          | 57.8            | 58.9            | 92.1           | 1 425           | ×25                | ×15               |
| Towers (600)                 | 54.0           | 66.9           | 52.9          | 697            | 51.6            | 51.6            | 40.6           | 691             | ×13                | ×13               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 100    | 55.8   | 48.2   | 36.5   | 24.7   | 21.5   | 566    | 563    | 548    | 522    | 582    | 583    |
| Richards  | 134    | 109    | 108    | 110    | 108    | 108    | 2 765  | 2 745  | 2 753  | 2 765  | 2 751  | 2 755  |
| Json      | 68.3   | 48.3   | 47.3   | 51.4   | 45.8   | 45.9   | 752    | 747    | 750    | 749    | 751    | 749    |
| Havlak    | 206    | 108    | 104    | 106    | 100    | 97.4   | 4 289  | 4 265  | 4 356  | 4 396  | 4 318  | 4 327  |
| NBody     | 33.3   | 25.1   | 25.1   | 25.1   | 25.2   | 25.1   | 1 394  | 755    | 752    | 759    | 754    | 754    |

The suite compiles to one 9.58 MB executable in 8.14 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s             | Bun, s                 | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ------------------- | ---------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.387 (0.382–0.389)    | 0.333 (0.328–0.338) | 0.227 (0.222–0.228)    | 1.62 (1.59–1.63) | 354          | 135          | 79.7        | 92.0         | ×4.2        |
| fannkuch-redux (N=10)                    | 0.340 (0.339–0.342)    | 0.359 (0.358–0.361) | 0.259 (0.257–0.262)    | 2.27 (2.25–2.27) | 53.6         | 50.5         | 41.6        | 5.27         | ×6.7        |
| fasta (N=1000000)                        | 0.318 (0.316–0.321)    | 0.343 (0.337–0.347) | 0.318 (0.315–0.322)    | 1.01 (1.00–1.02) | 87.4         | 83.7         | 70.7        | 29.6         | ×3.2        |
| k-nucleotide (INPUT=fasta 250 000)       | 1.08 (1.07–1.09)       | 1.07 (1.03–1.11)    | 0.805 (0.801–0.819)    | 11.6 (11.5–11.6) | 125          | 125          | 112         | 120          | ×11         |
| mandelbrot (N=2000)                      | 0.329 (0.328–0.331)    | 0.350 (0.346–0.353) | 0.326 (0.325–0.327)    | 1.25 (1.24–1.25) | 56.0         | 54.5         | 44.6        | 8.75         | ×3.8        |
| n-body (N=1000000)                       | 0.152 (0.151–0.153)    | 0.171 (0.169–0.175) | 0.162 (0.162–0.164)    | 5.54 (5.52–5.56) | 55.8         | 53.6         | 40.3        | 12.7         | ×36         |
| spectral-norm (N=2000)                   | 1.39 (1.39–1.39)       | 1.33 (1.33–1.34)    | 0.380 (0.379–0.382)    | 8.09 (8.09–8.09) | 55.5         | 53.6         | 38.6        | 5.27         | ×5.8        |
| reverse-complement (INPUT=fasta 250 000) | 0.0763 (0.0744–0.0773) | 0.105 (0.104–0.108) | 0.0624 (0.0618–0.0642) | 1.15 (1.15–1.15) | 75.8         | 74.1         | 66.7        | 228          | ×15         |
| regex-redux (INPUT=fasta 250 000)        | 0.178 (0.177–0.179)    | 0.187 (0.183–0.191) | 0.0699 (0.0666–0.0722) | 14.9 (14.9–14.9) | 103          | 96.6         | 60.7        | 298          | ×84         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                             | Nona: top routines                                                                                                 |
| --------------------------------- | -------------- | -------------- | ---------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `01_hello` (SCALE 0.01)           | 106            | 1.16           | ×0.0                         | property access 37%, other runtime 41%, strings: hash 7%, allocation 5%                    | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.findOwnProperty` 6%, `rt.propKeyHash` 6%     |
| `07_strings` (SCALE 0.01)         | 127            | 30.7           | ≈×1.4                        | RegExp engine (JS) 29%, other runtime 30%, property access 14%, string builtins (other) 6% | `js.regexpVm.fn.43` 11%, `js.regexpVm.fn.40` 8%, `rt.elementGet` 8%, `rt.getPropertyCached` 3%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 232            | 47.9           | ×0.4                         | compiled program 28%, allocation 14%, gc: sweep 8%, other runtime 29%                      | `js.main` 28%, `rt.allocRaw` 8%, `rt.sweepChunk` 7%, `rt.icGet` 7%, `rt.getPropertyCached` 7%                      |
| `14_calls` (SCALE 0.01)           | 282            | 82.2           | ×0.5                         | compiled program 31%, property access 21%, other runtime 29%, allocation 5%                | `js.main` 29%, `rt.getPropertyCached` 14%, `rt.Math.round.fn.code` 9%, `rt.propIndexProbe` 4%, `rt.alloc` 4%       |
| `15_classes` (SCALE 0.01)         | 297            | 101            | ×0.5                         | compiled program 35%, property access 19%, other runtime 39%, calls 4%                     | `js.main` 22%, `rt.getPropertyCached` 14%, `rt.icGet` 11%, `rt.icMethod` 8%, `js.fn.2` 7%                          |
| `awfy/awfy NBody` (SCALE 0.01)    | 286            | 140            | ≈×0.8                        | other runtime 52%, compiled program 17%, property access 19%, strings: compare 9%          | `rt.shapeLookup` 19%, `js.fn.433` 15%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 9%           |
| `awfy/awfy Richards` (SCALE 0.01) | 498            | 333            | ≈×0.8                        | other runtime 52%, property access 13%, compiled program 21%, strings: compare 2%          | `rt.shapeLookup` 24%, `rt.icGet` 15%, `rt.getPropertyCached` 10%, `js.fn.506` 6%, `rt.icMethod` 4%                 |
| `game/n-body N=1000` (SCALE 1)    | 175            | 57.8           | ≈×0.8                        | other runtime 51%, compiled program 17%, property access 19%, strings: compare 9%          | `rt.shapeLookup` 19%, `js.fn.2` 17%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 7%             |

### Release HTTP server (v0.37.0)

Each generator verified the equivalent Node.js and Nona workloads before measuring throughput. Warm-up preceded five three-second samples per cell. Server and client ran on separate pinned vCPUs. The tables show median throughput, min–max spread, p99 latency and peak RSS.

#### load

machine: Linux 7.0.0-1020-azure x86_64, 4 CPUs, AMD EPYC 7763 64-Core Processor, governor n/a
node: v26.9.0; nona: a0def6b; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 30.1k (28.9k–30.1k)             | 31.5k (31.1k–32.2k)          | ×1.05       | 0.059 / 0.054       | 87 / 18             |
| json      | 27.8k (27.2k–28.3k)             | 28.6k (28.2k–28.8k)          | ×1.03       | 0.062 / 0.059       | 87 / 18             |
| headers   | 23.8k (23.7k–24.3k)             | 24.8k (24.4k–25.2k)          | ×1.04       | 0.072 / 0.074       | 82 / 24             |
| close     | 7.4k (7.3k–7.4k)                | 7.7k (7.7k–7.7k)             | ×1.05       | 0.100 / 0.124       | 145 / 18            |
| upload16k | 13.2k (12.4k–14.0k)             | 15.5k (15.4k–15.6k)          | ×1.17       | 0.102 / 0.093       | 89 / 18             |
| big64k    | 12.5k (11.7k–13.1k)             | 18.9k (18.8k–18.9k)          | ×1.51       | 0.326 / 0.074       | 96 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 29.9k (29.2k–30.6k)             | 46.4k (45.9k–47.3k)          | ×1.55       | 1.441 / 1.362       | 91 / 18             |
| json      | 28.2k (27.9k–28.7k)             | 38.1k (37.6k–38.3k)          | ×1.35       | 1.448 / 1.639       | 91 / 18             |
| headers   | 25.8k (25.4k–26.3k)             | 35.3k (35.1k–35.5k)          | ×1.37       | 1.563 / 1.792       | 84 / 24             |
| close     | 8.0k (7.7k–8.1k)                | 10.3k (10.2k–10.3k)          | ×1.28       | 4.206 / 2.536       | 143 / 18            |
| upload16k | 21.4k (21.1k–25.0k)             | 23.1k (22.5k–23.9k)          | ×1.08       | 2.856 / 2.592       | 96 / 18             |
| big64k    | 13.1k (12.9k–13.4k)             | 22.5k (22.4k–22.6k)          | ×1.72       | 4.680 / 2.758       | 109 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 30.6k (30.1k–31.0k)             | 46.0k (45.9k–47.0k)          | ×1.50       | 9.090 / 10.716      | 112 / 19            |
| json      | 28.5k (27.7k–28.6k)             | 37.6k (37.2k–38.0k)          | ×1.32       | 12.853 / 8.082      | 112 / 19            |
| headers   | 25.9k (25.2k–26.1k)             | 35.9k (35.5k–36.0k)          | ×1.39       | 10.565 / 8.396      | 112 / 26            |
| close     | 9.0k (8.7k–9.0k)                | 10.4k (10.3k–10.4k)          | ×1.15       | 28.232 / 14.781     | 144 / 19            |
| upload16k | 19.4k (18.8k–20.6k)             | 22.8k (22.6k–23.1k)          | ×1.17       | 27.427 / 21.752     | 189 / 19            |
| big64k    | 13.9k (13.5k–14.1k)             | 22.9k (22.8k–23.0k)          | ×1.65       | 18.918 / 12.465     | 158 / 19            |

#### wrk

machine: Linux 7.0.0-1020-azure x86_64, 4 CPUs, AMD EPYC 7763 64-Core Processor, governor n/a
node: v26.9.0; nona: a0def6b; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 12.7k (11.9k–12.8k)             | 14.8k (14.7k–14.8k)          | ×1.17       | 0.139 / 0.09        | 86 / 18             |
| json      | 12.4k (11.7k–12.5k)             | 13.6k (13.5k–13.6k)          | ×1.10       | 0.127 / 0.097       | 84 / 18             |
| headers   | 12.1k (11.5k–12.2k)             | 13.4k (13.3k–13.5k)          | ×1.11       | 0.206 / 0.098       | 80 / 24             |
| close     | 6.2k (5.6k–6.2k)                | 5.6k (5.6k–5.7k)             | ×0.91       | 0.111 / 0.12        | 142 / 18            |
| upload16k | 11.3k (10.7k–11.3k)             | 11.4k (11.4k–11.5k)          | ×1.01       | 0.229 / 0.26        | 88 / 18             |
| big64k    | 7.9k (7.4k–8.1k)                | 9.8k (9.7k–9.8k)             | ×1.23       | 0.283 / 0.125       | 89 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 18.7k (18.1k–18.8k)             | 38.0k (37.4k–38.4k)          | ×2.03       | 3.30 / 1.64         | 88 / 18             |
| json      | 17.9k (17.3k–18.0k)             | 27.1k (27.0k–27.5k)          | ×1.51       | 3.45 / 2.30         | 86 / 18             |
| headers   | 17.3k (16.6k–17.3k)             | 25.0k (24.5k–25.3k)          | ×1.45       | 3.56 / 2.49         | 84 / 25             |
| close     | 6.7k (6.0k–6.8k)                | 9.4k (9.4k–9.4k)             | ×1.41       | 10.01 / 3.06        | 150 / 18            |
| upload16k | 17.1k (16.3k–17.2k)             | 18.4k (18.3k–18.7k)          | ×1.08       | 3.61 / 3.32         | 93 / 18             |
| big64k    | 11.2k (10.6k–11.2k)             | 22.8k (22.7k–22.9k)          | ×2.03       | 5.61 / 2.17         | 110 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 18.4k (17.7k–18.7k)             | 39.3k (39.2k–39.4k)          | ×2.14       | 15.05 / 7.28        | 94 / 19             |
| json      | 17.8k (17.1k–17.9k)             | 27.3k (27.0k–27.6k)          | ×1.53       | 16.00 / 10.44       | 97 / 19             |
| headers   | 16.9k (16.2k–17.1k)             | 25.2k (24.9k–25.4k)          | ×1.49       | 17.38 / 11.31       | 113 / 26            |
| close     | 9.1k (6.1k–9.2k)                | 9.4k (9.4k–9.4k)             | ×1.03       | 24.40 / 23.93       | 143 / 20            |
| upload16k | 15.5k (15.1k–16.5k)             | 18.3k (17.9k–18.5k)          | ×1.19       | 27.25 / 15.18       | 192 / 19            |
| big64k    | 11.0k (10.4k–11.1k)             | 22.5k (22.3k–22.6k)          | ×2.05       | 27.83 / 17.65       | 152 / 19            |

## Compiler performance investigation — 2026-11-29 public pg observation

The [#670 port report](https://github.com/40oleg/nona/issues/670) says the v0.36.0
native Linux x64 CLI exceeded a 90-second deadline on `pg`, `submodules` and
VI Toolkit main, while the Node-hosted CLI completed. These observations have
unknown cache state, memory and exit status; they are not measured build times
or attribution. The [raw intake receipt](bench/compiler/baselines/2026-11-28-intake.json)
pins the release and preserves the missing evidence.

The [dated measured baseline](bench/compiler/baselines/2026-11-28-commonjs.md)
records **96/96** completed builds in the
[hosted run](https://github.com/40oleg/nona/actions/runs/46173399322), with verified archive `15277220718`.
The official v0.36.0 native and same-tag Node-hosted compilers built the same
8- and 256-package synthetic CommonJS graphs on Ubuntu x64. For 256 packages,
native empty-cache builds took 58.45–60.52 s versus 4.44–4.56 s for Node-hosted;
retained-cache ranges were 48.79–50.13 s and 3.37–3.54 s. Every generated executable
produced the expected output. Lowering and code generation accounted for
80.45–82.92% of native traced wall time; enabled/disabled diagnostic-native elapsed
ratios ranged from 0.96 to 1.01. The dated report retains exact hashes, machine
details, measured ranges and provenance supplied by the coordinator.

The separate [2026-11-29 public pg observation](bench/compiler/baselines/2026-11-29-public-pg.md)
records **48/48 attempts** on the unchanged #672 `pg@8.16.3` /
`pg-copy-streams@7.0.0` fixture in the
[hosted run](https://github.com/40oleg/nona/actions/runs/46204679101), with verified archive `15291444705`.
All 12 native attempts at 90 s timed out, including retained caches left empty
by timed-out seeds. All 36 other builds completed. Untouched release-native
300 s builds took 162.98–163.18 s empty and 55.90–58.95 s retained, versus
9.25–9.32 s and 4.96–5.04 s for Node-hosted. All 36 fresh ELF programs exited 1
with identical missing-`dns` stderr and empty stdout; Node exited 0 with the
expected PASS line. All 12 completed native/source pairs agreed with each other
and diverged from Node. Complete public pg native traces attribute 77.12–79.56%
of elapsed to lowering plus exclusive code generation; four interrupted traces
remain separate. The report retains RSS by budget/state, exact hashes, cache
provenance and observed diagnostic overhead. See the
[compiler protocol](docs/compiler-performance.md) for the acceptance distinctions.

The [acceptance evidence mapping](docs/compiler-performance.md#acceptance-evidence-checklist)
links the public pg baseline and hosted receipts that satisfy #670's performance
criteria. The private VI Toolkit checkout was not exercised; its revision,
lockfile, probe sources, full flags and original raw artifacts remain unavailable.
The private reproduction recipe is separate from acceptance. The public and
synthetic measurements do not establish the cause of its reported timeouts or a
successful port. Earlier failed-dispatch evidence stays in the intake receipt.
No performance improvement is claimed; existing runtime measurements below retain
their original scope.

## Current release (v0.36.0) against Node.js, Deno and Bun

_Superseded by [the v0.37.0 measurements](#current-release-v0370-against-nodejs-deno-and-bun). The original v0.36.0 results remain below._

Measured on 2026-11-23 at [15b7f4b397dc](https://github.com/40oleg/nona/commit/15b7f4b397dc3d20644beb2b0ec8e71e4ffd0e13) in the [hosted benchmark](https://github.com/40oleg/nona/actions/runs/45120442439). The seven suites and both HTTP generators ran on one GitHub-hosted Ubuntu runner with AMD EPYC 9V45 96-Core Processor, 4 vCPUs and 15.6 GiB of RAM (linux 7.0.0-1017-azure x64).

The runner used Nona 0.36.0, Node.js v26.9.0, Deno 2.9.8, Bun 1.4.5, hyperfine 1.18.0 and Valgrind 3.22.0. The [benchmark receipt](docs/release-v0.36.0-candidate.md#hosted-benchmark-receipt) identifies the raw artifacts and records the validator findings.

Protocol: [bench/README.md](bench/README.md), all seven bench/report.mjs suites. Corpus, micro, real programs and Benchmarks Game use 10 fresh-process runs after one warm-up; scale 0.1 applies to micro-benchmarks, real programs use their default scale 1, and game sizes are fixed per case. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona compiler builds (Bun compilation is measured once). Are-We-Fast-Yet uses 10 verified in-process iterations, showing the first iteration and the median of iterations 4–10. Profiles use one QEMU instruction-count run and one Node.js Callgrind measurement per case at the small scales shown in their table. Tables show median and IQR except HTTP, which shows median and min–max. The ≈ marker denotes the repository's ×1.5 comparison band, not a statistical confidence interval. Executable and memory columns labelled MB by the scripts use MiB (2²⁰ bytes).

### Summary

Ratios below 1 indicate a shorter time for Nona than for Node.js.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.3                | 2                   | 3            | 12                  |
| Allocation, objects and collections    | 10    | ×2.1                | 1                   | 1            | 8                   |
| Strings, RegExp and JSON               | 26    | ×3.6                | 1                   | 5            | 20                  |
| I/O and the event loop                 | 5     | ×2.5                | 0                   | 1            | 4                   |
| Real programs                          | 9     | ×13                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×17                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×8.8                | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.565 (0.557–0.576) | 1.24           | 0.250    | 1.32         |
| Bun, `bun build --compile` | 2.98 (2.84–3.38)    | 104            | 0.136    | 23.6         |
| Bun, `bun x.js`            | 3.26 (3.08–3.47)    | (the runtime)  | —        | 25.3         |
| Deno, `deno run x.js`      | 13.5 (12.6–14.3)    | (the runtime)  | —        | 35.6         |
| Node, `node x.js`          | 18.6 (18.1–19.1)    | (the runtime)  | —        | 47.6         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 7.98 (7.96–8.08)                                                                        | 9.21           | 2.37     | 15.2         |
| Bun, `bun build --compile` | 11.5 (10.7–12.1)                                                                        | 104            | 0.141    | 38.8         |
| Bun, `bun x.js`            | 14.5 (14.0–15.0)                                                                        | (the runtime)  | —        | 42.6         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 31.9 (30.9–32.5)                                                                        | (the runtime)  | —        | 54.8         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 21.9 (21.3–22.2) | 16.9 (16.1–17.4) | 5.65 (5.40–6.13) | 2.00 (2.00–2.08) | 47.7         | 35.8         | 26.8        | 1.33         | ×0.1        |
| `002-binary-search`       | 21.9 (21.5–22.4) | 15.9 (15.8–16.2) | 5.50 (5.20–5.97) | 2.00 (2.00–2.10) | 47.8         | 36.2         | 27.6        | 1.48         | ×0.1        |
| `003-prime-sieve`         | 22.1 (21.4–22.3) | 16.4 (15.8–16.8) | 5.35 (5.13–5.72) | 2.00 (2.00–2.10) | 47.7         | 35.2         | 27.2        | 1.33         | ×0.1        |
| `004-closure-accounts`    | 21.9 (21.4–23.0) | 16.4 (15.0–17.1) | 5.65 (5.43–6.42) | 2.00 (2.00–2.08) | 48.4         | 36.2         | 27.5        | 1.42         | ×0.1        |
| `005-expression-parser`   | 21.9 (21.6–22.2) | 15.7 (15.3–16.4) | 5.25 (5.13–5.55) | 1.90 (1.90–2.08) | 48.4         | 36.5         | 27.6        | 1.40         | ×0.1        |
| `006-tree-traversal`      | 20.5 (20.1–21.3) | 15.9 (15.4–16.7) | 6.05 (5.80–6.47) | 2.10 (2.00–2.18) | 47.8         | 36.3         | 30.2        | 1.45         | ×0.1        |
| `007-shortest-path`       | 21.4 (20.7–21.6) | 15.8 (15.1–16.4) | 5.95 (5.65–6.18) | 2.10 (2.10–2.27) | 47.7         | 36.2         | 27.8        | 1.40         | ×0.1        |
| `008-matrix-multiply`     | 22.3 (21.9–22.7) | 16.6 (15.2–17.8) | 5.30 (5.00–5.78) | 2.15 (2.10–2.20) | 47.7         | 36.5         | 27.7        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 21.4 (20.7–21.9) | 17.2 (15.9–17.5) | 5.55 (5.40–6.08) | 2.10 (2.00–2.20) | 48.6         | 37.0         | 28.3        | 1.40         | ×0.1        |
| `010-exception-cleanup`   | 21.7 (20.9–21.9) | 15.1 (14.8–15.6) | 5.40 (5.20–5.67) | 2.15 (2.10–2.20) | 48.4         | 36.1         | 28.4        | 1.45         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                   | Bun                    | Nona                  | Nona / Node |
| ---------------------------------------------------- | ---------------------- | ---------------------- | ---------------------- | --------------------- | ----------- |
| `push` × N                                           | 5.38 (3.12–5.43)       | 2.69 (2.41–2.82)       | 2.26 (2.13–2.29)       | 2.85 (2.80–2.90)      | ×0.5        |
| `Array.from({length: N})`                            | 2.73 (2.71–2.75)       | 3.32 (3.00–4.49)       | 1.57 (1.44–1.59)       | 18.2 (17.6–18.3)      | ×6.7        |
| `new Array(N)` + fill                                | 0.796 (0.781–0.808)    | 0.747 (0.646–0.788)    | 0.738 (0.703–0.755)    | 1.85 (1.82–1.89)      | ×2.3        |
| Sum with a `for` loop                                | 0.915 (0.879–0.946)    | 1.34 (0.906–1.41)      | 0.492 (0.429–0.502)    | 0.673 (0.655–0.677)   | ≈×0.7       |
| `map` → `filter` → `reduce`                          | 1.98 (1.90–2.15)       | 2.25 (2.09–2.33)       | 2.44 (2.38–2.60)       | 6.19 (6.02–6.31)      | ×3.1        |
| `sort` N numbers with a comparator                   | 21.6 (21.3–22.0)       | 25.2 (24.6–26.1)       | 22.3 (20.9–22.9)       | 50.8 (49.7–51.2)      | ×2.3        |
| Create N objects `{id, x, y, name}`                  | 9.77 (9.62–9.87)       | 7.66 (6.96–8.00)       | 2.75 (2.66–2.81)       | 12.9 (12.7–13.0)      | ≈×1.3       |
| Read 3 properties × N                                | 3.54 (3.30–4.06)       | 5.21 (5.04–5.48)       | 0.877 (0.849–0.926)    | 1.02 (1.00–1.05)      | ×0.3        |
| `Map.set` × N                                        | 7.63 (7.51–8.05)       | 8.74 (8.20–9.74)       | 8.75 (8.45–8.96)       | 15.6 (15.4–16.0)      | ×2.0        |
| `Map.get` × N                                        | 2.63 (2.52–2.69)       | 2.60 (2.54–2.95)       | 2.42 (2.10–2.69)       | 5.30 (4.97–5.56)      | ×2.0        |
| `Set.add` + `Set.has` × N                            | 6.21 (6.15–6.42)       | 5.28 (5.22–6.02)       | 9.61 (9.39–10.4)       | 14.1 (13.7–14.3)      | ×2.3        |
| `s += "abc" + i` × 20 000                            | 5.45 (5.35–5.50)       | 2.10 (2.04–2.23)       | 2.11 (2.01–2.28)       | 2.78 (2.73–2.85)      | ×0.5        |
| `split("1")` + `join("-")`                           | 0.902 (0.880–1.12)     | 1.56 (1.53–1.61)       | 2.42 (2.21–2.64)       | 3.82 (3.78–3.95)      | ×4.2        |
| `indexOf` in a loop                                  | 0.135 (0.133–0.140)    | 0.150 (0.145–0.162)    | 0.0489 (0.0460–0.0612) | 0.0972 (0.0966–0.101) | ≈×0.7       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.151 (0.148–0.166)    | 0.202 (0.143–0.224)    | 0.177 (0.173–0.194)    | 13.8 (13.7–14.2)      | ×92         |
| `fib(32)` recursive                                  | 13.7 (13.6–13.9)       | 14.4 (13.9–19.5)       | 12.1 (11.6–13.3)       | 42.1 (40.9–42.2)      | ×3.1        |
| 200×200 matrix multiply                              | 18.0 (17.9–18.4)       | 16.5 (16.3–17.8)       | 16.7 (16.4–17.2)       | 92.7 (91.2–92.8)      | ×5.2        |
| BigInt factorial 3000!                               | 0.124 (0.112–0.126)    | 0.310 (0.281–0.338)    | 0.221 (0.208–0.229)    | 0.657 (0.634–0.666)   | ×5.3        |
| 5M short-lived objects                               | 9.48 (9.40–9.96)       | 6.14 (5.72–6.73)       | 9.70 (9.41–10.6)       | 27.2 (26.9–27.4)      | ×2.9        |
| Promise chain, `.then` × 100 000                     | 18.1 (17.8–18.4)       | 27.5 (26.3–30.1)       | 5.35 (4.83–5.52)       | 65.3 (65.0–65.7)      | ×3.6        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 061 (1 061–1 063)    | 2 064 (2 063–2 065)    | 1 061 (1 060–1 061)    | 1 065 (1 065–1 065)   | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 6.11 (6.08–6.15)       | 6.91 (6.68–8.63)       | 5.81 (5.68–7.99)       | 22.8 (22.6–23.0)      | ×3.7        |
| `JSON.parse`, 2.9 MB                                 | 18.8 (18.6–19.0)       | 16.6 (16.0–19.0)       | 10.6 (10.1–11.6)       | 22.7 (22.6–23.4)      | ≈×1.2       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 4.20 (4.17–4.25)       | 8.59 (8.30–9.40)       | 2.82 (2.78–2.92)       | 18.7 (18.3–19.2)      | ×4.5        |
| `readFileSync` of the same file                      | 8.64 (8.50–8.83)       | 17.9 (17.4–18.6)       | 4.30 (4.24–4.66)       | 26.3 (25.9–26.6)      | ×3.0        |
| `Float64Array`: fill, sum, map, 1M                   | 11.1 (9.62–12.7)       | 11.6 (10.9–12.2)       | 13.6 (13.4–14.4)       | 18.4 (18.3–18.6)      | ×1.7        |
| Call `add(a, b)` × 10N                               | 5.22 (5.14–5.31)       | 3.49 (3.22–3.83)       | 5.09 (4.94–5.24)       | 15.9 (15.7–16.1)      | ×3.0        |
| Create and call N closures                           | 15.2 (15.0–15.5)       | 13.4 (12.9–14.6)       | 9.49 (8.77–10.2)       | 54.3 (54.1–55.1)      | ×3.6        |
| `call` + `apply` × 4N                                | 5.42 (5.23–5.70)       | 7.69 (6.41–8.23)       | 3.58 (3.12–4.99)       | 28.0 (27.7–28.3)      | ×5.2        |
| Method through an inheritance chain                  | 1.34 (1.32–1.35)       | 1.90 (1.89–2.12)       | 3.72 (3.47–4.36)       | 20.3 (20.3–20.5)      | ×15         |
| Polymorphic call, 3 classes                          | 2.70 (2.66–2.77)       | 4.16 (3.91–5.98)       | 6.87 (6.27–7.66)       | 27.7 (27.4–27.9)      | ×10         |
| `new Square(i)` × N                                  | 10.2 (10.1–10.4)       | 5.51 (4.93–6.47)       | 4.81 (4.05–5.21)       | 22.1 (21.8–22.3)      | ×2.2        |
| Long-string equality                                 | 0.724 (0.699–0.733)    | 0.228 (0.186–0.242)    | 0.381 (0.352–0.498)    | 0.727 (0.716–0.734)   | ≈×1.0       |
| Substring search                                     | 0.0703 (0.0696–0.0746) | 0.0873 (0.0735–0.0913) | 0.0453 (0.0445–0.0684) | 0.158 (0.156–0.158)   | ×2.2        |
| `split`/`replaceAll`                                 | 0.214 (0.211–0.222)    | 0.225 (0.169–0.237)    | 0.221 (0.214–0.233)    | 0.329 (0.323–0.341)   | ×1.5        |
| Long `Map` keys                                      | 2.38 (2.34–2.42)       | 2.83 (2.56–3.04)       | 2.81 (2.70–2.85)       | 5.77 (5.74–5.83)      | ×2.4        |
| Global `match` with alternations over a log          | 0.407 (0.396–0.574)    | 2.21 (2.05–2.30)       | 0.326 (0.279–0.337)    | 3.42 (3.38–3.46)      | ×8.4        |
| `replaceAll`/`replace`/`split` with many matches     | 7.86 (7.75–8.03)       | 7.36 (7.01–8.04)       | 7.35 (6.93–7.96)       | 87.2 (86.8–87.4)      | ×11         |
| Typed array `fill`                                   | 0.272 (0.253–0.337)    | 0.347 (0.319–0.369)    | 0.430 (0.401–0.486)    | 0.384 (0.375–0.392)   | ≈×1.4       |
| Typed array `copyWithin`/`set`                       | 0.872 (0.861–0.882)    | 0.971 (0.908–1.10)     | 0.867 (0.849–0.979)    | 1.48 (1.42–1.55)      | ×1.7        |
| Typed array searches                                 | 1.97 (1.95–1.97)       | 2.31 (2.25–2.49)       | 0.722 (0.692–0.771)    | 2.13 (2.11–2.14)      | ≈×1.1       |
| Typed array loops                                    | 4.72 (2.23–6.91)       | 2.34 (2.21–2.56)       | 1.94 (1.89–1.94)       | 1.32 (1.30–1.33)      | ×0.3        |
| `sort()` of N log lines                              | 2.08 (2.06–2.08)       | 1.65 (1.59–2.05)       | 1.33 (1.27–1.60)       | 2.47 (2.46–2.49)      | ≈×1.2       |
| `sort` of N log lines with a comparator              | 1.47 (1.46–1.63)       | 1.79 (1.74–2.07)       | 1.59 (1.52–1.84)       | 2.75 (2.75–2.80)      | ×1.9        |
| `toSorted()` of N log lines                          | 1.02 (1.01–1.02)       | 1.12 (1.10–1.40)       | 0.680 (0.658–0.950)    | 4.20 (4.19–4.21)      | ×4.1        |
| `sort()` of N numbers (as strings)                   | 0.655 (0.650–0.660)    | 0.810 (0.802–1.10)     | 0.371 (0.353–0.484)    | 3.28 (3.24–3.30)      | ×5.0        |
| `sort((a, b) => a - b)` of N numbers                 | 0.518 (0.495–0.592)    | 0.748 (0.737–0.881)    | 0.541 (0.533–0.582)    | 1.75 (1.74–1.76)      | ×3.4        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script            | Node, s                | Deno, s                | Bun, s                 | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.0565 (0.0551–0.0578) | 0.0621 (0.0591–0.0629) | 0.0381 (0.0366–0.0395) | 0.0888 (0.0866–0.0899) | 64.9         | 58.5         | 48.4        | 35.7         | ×1.6        |
| `06_objects`      | 0.0556 (0.0552–0.0569) | 0.0585 (0.0553–0.0603) | 0.0334 (0.0328–0.0348) | 0.0596 (0.0588–0.0604) | 81.1         | 70.9         | 61.9        | 49.3         | ≈×1.1       |
| `07_strings`      | 0.0296 (0.0288–0.0300) | 0.0296 (0.0280–0.0302) | 0.0124 (0.0118–0.0129) | 0.0262 (0.0258–0.0269) | 58.3         | 48.8         | 43.2        | 13.6         | ≈×0.9       |
| `08_numeric`      | 0.0543 (0.0541–0.0557) | 0.0584 (0.0560–0.0647) | 0.0362 (0.0353–0.0378) | 0.142 (0.140–0.143)    | 57.9         | 50.4         | 43.4        | 10.4         | ×2.6        |
| `09_gc`           | 0.0328 (0.0315–0.0331) | 0.0316 (0.0301–0.0332) | 0.0183 (0.0180–0.0186) | 0.0328 (0.0325–0.0330) | 56.4         | 49.5         | 48.1        | 12.6         | ≈×1.0       |
| `10_async`        | 1.10 (1.10–1.11)       | 2.12 (2.12–2.13)       | 1.07 (1.07–1.07)       | 1.15 (1.15–1.15)       | 74.3         | 78.1         | 45.3        | 77.0         | ≈×1.0       |
| `11_json`         | 0.0606 (0.0597–0.0619) | 0.0639 (0.0612–0.0669) | 0.0294 (0.0291–0.0335) | 0.0768 (0.0756–0.0789) | 80.3         | 70.1         | 58.3        | 58.3         | ≈×1.3       |
| `12_fs`           | 0.0401 (0.0394–0.0403) | 0.0685 (0.0628–0.0834) | 0.0185 (0.0177–0.0191) | 0.0542 (0.0528–0.0546) | 70.6         | 78.5         | 47.2        | 53.1         | ≈×1.4       |
| `13_typed`        | 0.0377 (0.0358–0.0386) | 0.0419 (0.0403–0.0432) | 0.0231 (0.0224–0.0241) | 0.0250 (0.0248–0.0251) | 71.3         | 64.5         | 54.6        | 20.6         | ×0.7        |
| `14_calls`        | 0.0536 (0.0524–0.0548) | 0.0561 (0.0508–0.0574) | 0.0280 (0.0262–0.0293) | 0.117 (0.117–0.118)    | 76.2         | 68.1         | 50.2        | 104          | ×2.2        |
| `15_classes`      | 0.0414 (0.0403–0.0421) | 0.0432 (0.0427–0.0434) | 0.0248 (0.0233–0.0260) | 0.0785 (0.0781–0.0793) | 64.2         | 53.3         | 48.2        | 26.3         | ×1.9        |
| `16_string_scan`  | 0.0494 (0.0475–0.0503) | 0.0543 (0.0500–0.0579) | 0.0277 (0.0262–0.0290) | 0.121 (0.121–0.123)    | 74.8         | 66.4         | 54.7        | 52.3         | ×2.5        |
| `17_typed_arrays` | 0.0359 (0.0340–0.0372) | 0.0382 (0.0369–0.0393) | 0.0153 (0.0148–0.0159) | 0.0118 (0.0117–0.0120) | 59.2         | 51.6         | 40.1        | 7.85         | ×0.3        |
| `18_sort`         | 0.0375 (0.0354–0.0384) | 0.0367 (0.0363–0.0427) | 0.0152 (0.0149–0.0161) | 0.0228 (0.0227–0.0229) | 56.9         | 47.1         | 39.5        | 12.6         | ×0.6        |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 55.2 (54.4–56.5) | 53.6 (52.8–54.3) | 55.6 (53.8–57.7) | 421 (409–429)          | ×7.6        |
| acorn: 10 more parses                                 | 175 (169–178)    | 150 (147–151)    | 195 (193–196)    | 2 751 (2 677–2 765)    | ×16         |
| JSON: `stringify` 100 000 records (20 MB)             | 97.4 (97.0–137)  | 102 (101–104)    | 59.9 (59.5–61.6) | 283 (275–288)          | ×2.9        |
| JSON: read the 20 MB file                             | 33.8 (32.3–35.5) | 62.4 (61.4–62.8) | 14.1 (13.9–14.4) | 71.6 (69.2–73.4)       | ×2.1        |
| JSON: `parse` 20 MB                                   | 120 (118–123)    | 122 (120–125)    | 68.1 (67.7–72.6) | 283 (281–292)          | ×2.4        |
| JSON: `stringify(…, null, 2)`                         | 138 (137–139)    | 146 (145–151)    | 68.0 (67.8–69.8) | 254 (252–257)          | ×1.8        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 42.0 (40.5–44.1) | —                | 47.5 (46.8–49.0) | 472 (369–559)          | ×11         |
| lodash: chunk/sumBy/countBy/pick                      | 40.9 (39.5–41.1) | —                | 34.9 (33.3–35.4) | 1 234 (1 220–1 254)    | ×30         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 59.6 (58.4–60.5) | —                | 67.4 (66.2–69.3) | 19 126 (19 005–19 285) | ×321        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 51.7 (50.7–52.1) | —                | 65.6 (64.1–66.8) | 406 (399–411)          | ×7.9        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 2.74 (2.69–2.80) | 4.16 (4.14–4.19) | 4.65 (4.06–5.11) | 36.9 (36.6–38.1)       | ×13         |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 16.0 (15.8–16.2) | 4.93 (4.83–5.11) | 11.7 (11.4–11.8) | 14.1 (14.0–14.6)       | ≈×0.9       |
| log-scan: capturing `exec` loop over 200 000 lines    | 27.8 (27.6–28.0) | 15.9 (15.7–16.1) | 16.5 (16.1–16.8) | 624 (614–628)          | ×22         |
| log-scan: `split` + `indexOf`/`includes` filters      | 16.8 (15.7–17.1) | 27.1 (26.0–27.6) | 20.4 (20.1–21.0) | 59.7 (58.6–60.1)       | ×3.5        |
| log-scan: default `sort` of 50 000 strings (#388)     | 20.4 (19.6–21.2) | 19.2 (18.9–19.9) | 15.8 (15.6–16.6) | 39.2 (38.6–40.3)       | ×1.9        |
| log-scan: `slice` keys into a `Map`                   | 20.0 (19.8–20.4) | 14.1 (14.0–14.2) | 17.3 (17.1–17.5) | 31.5 (31.4–31.8)       | ×1.6        |
| marked 12.0.2: first render                           | 26.9 (26.8–27.2) | 23.4 (22.8–23.9) | 14.9 (14.2–16.0) | 410 (401–416)          | ×15         |
| marked: 5 more renders                                | 26.7 (26.2–27.4) | 27.6 (27.3–28.3) | 31.7 (31.3–33.9) | 1 974 (1 892–2 005)    | ×74         |
| Prettier 3.6.2: first format of 2 000 lines           | 188 (183–195)    | 191 (188–193)    | 237 (228–240)    | 915 (906–932)          | ×4.9        |
| Prettier: 3 more formats                              | 337 (326–342)    | 326 (319–337)    | 375 (368–385)    | 2 518 (2 484–2 551)    | ×7.5        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s                | Deno, s                | Bun, s                 | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ---------------------- | ---------------------- | ---------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.273 (0.271–0.278)    | 0.255 (0.250–0.259)    | 0.271 (0.268–0.275)    | 3.21 (3.13–3.24) | 129          | 125          | 113         | 95.8         | ×12         |
| `json-big` | 0.700 (0.675–0.728)    | 0.713 (0.696–0.721)    | 0.332 (0.326–0.338)    | 2.22 (2.21–2.26) | 445          | 408          | 386         | 769          | ×3.2        |
| `lodash`   | 0.272 (0.268–0.277)    | —                      | 0.272 (0.268–0.277)    | 21.4 (21.2–21.6) | 139          | —            | 142         | 221          | ×78         |
| `log-scan` | 0.268 (0.263–0.268)    | 0.294 (0.291–0.309)    | 0.160 (0.157–0.161)    | 1.11 (1.11–1.13) | 233          | 214          | 160         | 245          | ×4.2        |
| `marked`   | 0.0857 (0.0842–0.0866) | 0.0837 (0.0808–0.0859) | 0.0615 (0.0582–0.0623) | 2.41 (2.34–2.44) | 71.7         | 62.2         | 63.3        | 39.0         | ×28         |
| `prettier` | 0.593 (0.573–0.602)    | 0.572 (0.568–0.585)    | 0.650 (0.641–0.662)    | 3.49 (3.44–3.54) | 206          | 199          | 179         | 178          | ×5.9        |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 60.7           | 66.3           | 65.3          | 325            | 13.2            | 12.9            | 27.9           | 301             | ×23                | ×5.4              |
| Richards (100)               | 67.0           | 72.4           | 70.3          | 1 335          | 62.1            | 58.1            | 56.7           | 1 306           | ×21                | ×20               |
| Json (100)                   | 35.9           | 38.6           | 56.0          | 416            | 22.4            | 22.5            | 18.5           | 382             | ×17                | ×12               |
| CD (250)                     | 78.9           | 71.8           | 79.5          | 606            | 40.8            | 39.6            | 46.9           | 604             | ×15                | ×7.7              |
| Havlak (1500)                | 132            | 124            | 163           | 3 025          | 60.5            | 59.0            | 112            | 3 231           | ×53                | ×23               |
| Bounce (1500)                | 25.8           | 26.4           | 21.7          | 514            | 14.7            | 14.4            | 15.2           | 507             | ×35                | ×20               |
| List (1500)                  | 26.9           | 26.7           | 26.9          | 231            | 20.5            | 21.2            | 19.5           | 231             | ×11                | ×8.6              |
| Mandelbrot (500)             | 31.3           | 30.9           | 30.0          | 89.9           | 27.7            | 27.9            | 27.1           | 87.7            | ×3.2               | ×2.9              |
| NBody (250000)               | 19.0           | 16.4           | 27.9          | 671            | 12.3            | 12.8            | 18.4           | 392             | ×32                | ×35               |
| Permute (1000)               | 30.3           | 31.5           | 32.3          | 381            | 28.9            | 29.5            | 25.7           | 381             | ×13                | ×13               |
| Queens (1000)                | 26.4           | 25.4           | 21.2          | 293            | 19.6            | 18.3            | 13.7           | 290             | ×15                | ×11               |
| Sieve (3000)                 | 47.2           | 42.8           | 37.5          | 380            | 38.2            | 33.2            | 29.2           | 363             | ×9.5               | ×8.0              |
| Storage (1000)               | 53.9           | 46.2           | 56.2          | 722            | 33.8            | 33.7            | 48.7           | 738             | ×22                | ×13               |
| Towers (600)                 | 29.0           | 30.2           | 30.7          | 369            | 26.3            | 26.4            | 19.1           | 365             | ×14                | ×13               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 60.7   | 35.4   | 25.1   | 20.0   | 13.2   | 11.8   | 325    | 296    | 331    | 305    | 284    | 293    |
| Richards  | 67.0   | 60.2   | 59.1   | 59.2   | 59.2   | 62.1   | 1 335  | 1 320  | 1 324  | 1 302  | 1 307  | 1 306  |
| Json      | 35.9   | 23.4   | 23.3   | 27.2   | 22.6   | 22.6   | 416    | 375    | 376    | 382    | 384    | 378    |
| Havlak    | 132    | 64.5   | 65.7   | 63.2   | 60.4   | 63.1   | 3 025  | 3 061  | 2 940  | 3 231  | 3 424  | 3 044  |
| NBody     | 19.0   | 12.3   | 12.3   | 12.4   | 12.3   | 12.2   | 671    | 386    | 391    | 385    | 380    | 386    |

The suite compiles to one 9.55 MB executable in 4.88 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.245 (0.241–0.250)    | 0.212 (0.206–0.219)    | 0.143 (0.140–0.145)    | 1.06 (1.05–1.07)    | 329          | 138          | 80.6        | 87.8         | ×4.3        |
| fannkuch-redux (N=10)                    | 0.220 (0.219–0.222)    | 0.235 (0.233–0.238)    | 0.187 (0.186–0.188)    | 1.26 (1.25–1.29)    | 53.7         | 50.3         | 41.6        | 5.42         | ×5.7        |
| fasta (N=1000000)                        | 0.224 (0.220–0.228)    | 0.247 (0.243–0.249)    | 0.226 (0.223–0.230)    | 0.593 (0.583–0.609) | 87.6         | 83.5         | 70.9        | 29.7         | ×2.7        |
| k-nucleotide (INPUT=fasta 250 000)       | 0.657 (0.644–0.667)    | 0.731 (0.693–0.777)    | 0.524 (0.511–0.537)    | 7.44 (6.82–7.74)    | 125          | 125          | 112         | 119          | ×11         |
| mandelbrot (N=2000)                      | 0.227 (0.225–0.228)    | 0.235 (0.231–0.235)    | 0.226 (0.224–0.226)    | 0.718 (0.716–0.723) | 55.9         | 54.4         | 44.6        | 8.84         | ×3.2        |
| n-body (N=1000000)                       | 0.0820 (0.0800–0.0827) | 0.0905 (0.0861–0.0932) | 0.0901 (0.0877–0.0930) | 2.77 (2.75–2.80)    | 55.9         | 53.3         | 40.4        | 12.8         | ×34         |
| spectral-norm (N=2000)                   | 0.711 (0.710–0.719)    | 0.668 (0.662–0.672)    | 0.207 (0.205–0.213)    | 3.37 (3.34–3.42)    | 55.5         | 53.5         | 38.7        | 5.54         | ×4.7        |
| reverse-complement (INPUT=fasta 250 000) | 0.0488 (0.0476–0.0506) | 0.0699 (0.0663–0.0709) | 0.0405 (0.0400–0.0414) | 0.696 (0.692–0.708) | 75.9         | 73.9         | 66.7        | 227          | ×14         |
| regex-redux (INPUT=fasta 250 000)        | 0.127 (0.124–0.129)    | 0.128 (0.125–0.130)    | 0.0428 (0.0420–0.0435) | 7.64 (7.60–7.64)    | 103          | 96.2         | 60.6        | 298          | ×60         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                    | Nona: top routines                                                                                                 |
| --------------------------------- | -------------- | -------------- | ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `01_hello` (SCALE 0.01)           | 104            | 1.15           | ×0.0                         | property access 36%, other runtime 41%, strings: hash 7%, allocation 5%           | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.findOwnProperty` 6%, `rt.propKeyHash` 6%     |
| `07_strings` (SCALE 0.01)         | 123            | 33.9           | ×1.7                         | RegExp engine (JS) 28%, other runtime 30%, property access 16%, allocation 3%     | `js.regexpVm.fn.43` 10%, `rt.elementGet` 9%, `js.regexpVm.fn.40` 8%, `rt.getPropertyCached` 3%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 238            | 52.1           | ×0.4                         | compiled program 26%, allocation 13%, other runtime 31%, gc: sweep 8%             | `js.main` 26%, `rt.allocRaw` 8%, `rt.icGet` 7%, `rt.sweepChunk` 7%, `rt.getPropertyCached` 6%                      |
| `14_calls` (SCALE 0.01)           | 303            | 87.8           | ×0.4                         | compiled program 29%, property access 21%, other runtime 31%, allocation 5%       | `js.main` 27%, `rt.getPropertyCached` 13%, `rt.Math.round.fn.code` 10%, `rt.propIndexProbe` 4%, `rt.alloc` 4%      |
| `15_classes` (SCALE 0.01)         | 298            | 105            | ×0.5                         | compiled program 34%, property access 19%, other runtime 39%, calls 4%            | `js.main` 21%, `rt.getPropertyCached` 13%, `rt.icGet` 10%, `rt.icMethod` 8%, `js.fn.2` 7%                          |
| `awfy/awfy NBody` (SCALE 0.01)    | 165            | 144            | ×2.4                         | other runtime 51%, compiled program 17%, property access 19%, strings: compare 9% | `rt.shapeLookup` 19%, `js.fn.433` 15%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 9%           |
| `awfy/awfy Richards` (SCALE 0.01) | 491            | 336            | ≈×0.9                        | other runtime 52%, property access 13%, compiled program 21%, strings: compare 2% | `rt.shapeLookup` 24%, `rt.icGet` 15%, `rt.getPropertyCached` 10%, `js.fn.506` 6%, `rt.icMethod` 4%                 |
| `game/n-body N=1000` (SCALE 1)    | 167            | 61.1           | ≈×1.0                        | other runtime 50%, compiled program 16%, property access 20%, strings: compare 9% | `rt.shapeLookup` 18%, `js.fn.2` 16%, `rt.getPropertyCached` 9%, `rt.compareStrings` 9%, `rt.icGet` 7%              |

### Release HTTP server

Both generators measured six workloads with 1, 32 and 256 connections. Each cell has one two-second warm-up and five three-second measurements. Server and generator ran on different pinned CPUs.

#### Dependency-free load generator

machine: Linux 7.0.0-1017-azure x86_64, 4 CPUs, AMD EPYC 9V45 96-Core Processor, governor n/a
node: v26.9.0; nona: 15b7f4b; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 51.0k (50.0k–51.6k)             | 52.2k (51.2k–52.6k)          | ×1.02       | 0.029 / 0.028       | 93 / 18             |
| json      | 49.8k (49.4k–50.7k)             | 48.7k (48.2k–49.1k)          | ×0.98       | 0.030 / 0.030       | 91 / 18             |
| headers   | 43.8k (43.3k–44.5k)             | 44.4k (43.7k–44.9k)          | ×1.01       | 0.033 / 0.036       | 83 / 24             |
| close     | 14.0k (13.7k–14.0k)             | 13.6k (13.4k–13.7k)          | ×0.97       | 0.063 / 0.095       | 146 / 18            |
| upload16k | 33.0k (32.6k–33.5k)             | 29.0k (28.2k–29.9k)          | ×0.88       | 0.043 / 0.050       | 91 / 18             |
| big64k    | 32.1k (31.4k–33.1k)             | 39.4k (38.0k–39.5k)          | ×1.23       | 0.175 / 0.036       | 94 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 76.5k (76.0k–77.0k)             | 89.4k (89.0k–92.0k)          | ×1.17       | 0.793 / 0.696       | 100 / 19            |
| json      | 76.0k (75.3k–76.2k)             | 78.0k (77.5k–80.1k)          | ×1.03       | 0.802 / 1.396       | 101 / 18            |
| headers   | 63.9k (63.7k–64.1k)             | 72.3k (72.0k–73.5k)          | ×1.13       | 0.941 / 1.591       | 93 / 25             |
| close     | 17.8k (17.4k–17.9k)             | 18.9k (18.6k–19.1k)          | ×1.06       | 6.706 / 1.766       | 150 / 18            |
| upload16k | 52.8k (50.7k–56.2k)             | 56.9k (55.1k–57.9k)          | ×1.08       | 1.159 / 1.225       | 114 / 18            |
| big64k    | 36.4k (36.1k–37.2k)             | 46.1k (45.4k–47.8k)          | ×1.26       | 1.673 / 1.406       | 143 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 76.6k (74.6k–78.2k)             | 90.1k (88.7k–90.7k)          | ×1.18       | 6.101 / 5.414       | 117 / 20            |
| json      | 73.9k (72.8k–75.6k)             | 78.2k (76.0k–80.3k)          | ×1.06       | 4.559 / 4.573       | 122 / 19            |
| headers   | 63.6k (63.2k–64.5k)             | 70.2k (69.6k–70.9k)          | ×1.10       | 4.505 / 5.230       | 112 / 26            |
| close     | 19.3k (19.2k–19.5k)             | 18.6k (18.3k–18.9k)          | ×0.96       | 7.982 / 8.286       | 152 / 20            |
| upload16k | 44.7k (39.1k–49.4k)             | 53.4k (47.7k–57.4k)          | ×1.19       | 17.013 / 9.653      | 197 / 19            |
| big64k    | 29.9k (27.4k–31.0k)             | 42.1k (41.7k–43.5k)          | ×1.41       | 12.742 / 7.647      | 182 / 19            |

#### wrk

machine: Linux 7.0.0-1017-azure x86_64, 4 CPUs, AMD EPYC 9V45 96-Core Processor, governor n/a
node: v26.9.0; nona: 15b7f4b; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 32.4k (31.5k–33.1k)             | 33.4k (33.2k–33.6k)          | ×1.03       | 0.122 / 0.043       | 87 / 18             |
| json      | 32.3k (31.8k–32.4k)             | 32.1k (31.4k–32.6k)          | ×1.00       | 0.128 / 0.151       | 91 / 18             |
| headers   | 30.5k (29.5k–30.7k)             | 30.3k (30.2k–30.9k)          | ×0.99       | 0.118 / 0.203       | 83 / 24             |
| close     | 12.4k (12.1k–12.6k)             | 11.4k (11.3k–11.5k)          | ×0.92       | 0.072 / 0.263       | 142 / 18            |
| upload16k | 27.8k (26.7k–28.3k)             | 27.6k (26.2k–28.0k)          | ×0.99       | 0.89 / 0.411        | 95 / 18             |
| big64k    | 17.9k (17.4k–18.2k)             | 20.1k (19.8k–20.2k)          | ×1.13       | 0.166 / 0.117       | 91 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 73.5k (72.3k–74.5k)             | 93.5k (92.5k–96.1k)          | ×1.27       | 0.843 / 0.86        | 96 / 19             |
| json      | 72.9k (70.9k–74.3k)             | 77.4k (75.4k–79.4k)          | ×1.06       | 0.88 / 1.17         | 99 / 18             |
| headers   | 58.7k (58.1k–60.1k)             | 75.6k (71.4k–77.7k)          | ×1.29       | 1.06 / 0.86         | 93 / 25             |
| close     | 19.2k (18.7k–19.3k)             | 19.1k (18.7k–19.4k)          | ×1.00       | 1.24 / 1.45         | 145 / 18            |
| upload16k | 63.4k (63.0k–66.8k)             | 58.3k (57.4k–58.9k)          | ×0.92       | 0.97 / 1.04         | 113 / 18            |
| big64k    | 36.7k (36.2k–37.9k)             | 39.5k (38.6k–39.5k)          | ×1.08       | 1.68 / 0.92         | 119 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 76.1k (74.0k–78.2k)             | 99.1k (97.2k–100.3k)         | ×1.30       | 4.86 / 3.03         | 113 / 20            |
| json      | 75.8k (75.1k–77.4k)             | 83.6k (82.4k–84.6k)          | ×1.10       | 4.30 / 3.73         | 117 / 19            |
| headers   | 60.2k (59.2k–61.2k)             | 71.2k (69.4k–73.8k)          | ×1.18       | 5.14 / 4.68         | 112 / 26            |
| close     | 18.5k (17.9k–18.9k)             | 18.8k (18.7k–19.4k)          | ×1.02       | 10.03 / 10.69       | 137 / 20            |
| upload16k | 51.8k (46.2k–55.5k)             | 54.8k (52.1k–56.5k)          | ×1.06       | 12.84 / 5.99        | 195 / 20            |
| big64k    | 37.0k (36.7k–37.1k)             | 39.9k (38.2k–40.5k)          | ×1.08       | 11.67 / 6.60        | 152 / 19            |

## Current release (v0.35.0) against Node.js, Deno and Bun

_Superseded by [the v0.36.0 measurements](#current-release-v0360-against-nodejs-deno-and-bun). The tables below retain the v0.35.0 data._

Measured on 2026-11-17 at [b57979de3ab8](https://github.com/40oleg/nona/commit/b57979de3ab82fc85e4c3bcf752e80895e30871b) by [the hosted release workflow](https://github.com/40oleg/nona/actions/runs/44182184617). All suites and both HTTP generators ran sequentially on one GitHub-hosted Ubuntu 24.04 machine: Intel(R) Xeon(R) 6975P-C, 4 vCPUs, 15.3 GiB RAM, linux 7.0.0-1014-aws x64; CPU governor not exposed. Host contention is unknown. These results measure Linux x64; other native targets were not benchmarked.

Runtime/tool versions: Node.js v26.9.0, Deno 2.9.8, Bun 1.4.4, hyperfine 1.18.0, valgrind 3.22.0. [The benchmark receipt](docs/release-v0.35.0-candidate.md#hosted-benchmark-receipt) records source provenance and raw artifact SHA-256 hashes. Workflow artifacts retain exact OS/affinity/QEMU/compiler/package versions, pinned vendor revisions, raw samples and reports for 90 days.

Protocol: [bench/README.md](bench/README.md), all seven bench/report.mjs suites. Corpus, micro, real programs and Benchmarks Game use 10 fresh-process runs after one warm-up; scale 0.1 applies to micro-benchmarks, real programs use their default scale 1, and game sizes are fixed per case. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona compiler builds (Bun compilation is measured once). Are-We-Fast-Yet uses 10 verified in-process iterations, showing the first iteration and the median of iterations 4–10. Profiles use one QEMU instruction-count run and one Node.js Callgrind measurement per case at the small scales shown in their table. Tables show median and IQR except HTTP, which shows median and min–max. The ≈ marker denotes the repository's ×1.5 comparison band, not a statistical confidence interval. Executable and memory columns labelled MB by the scripts use MiB (2²⁰ bytes).

Deno cannot load the pinned lodash CommonJS file as a default ES-module export in the startup and real-program cases. Those failures remain visible and are the only documented runtime limitation accepted by the validator. Other workload failures, incorrect results, missing samples or HTTP errors prevent a complete report.

The workflow checked out the exact committed 0.35.0 candidate above and did not patch compiler or benchmark inputs. Its recorded benchmark-source and package-lock SHA-256 hashes were independently checked against the committed Git blobs. The subsequent documentation changes leave compiler, package and benchmark inputs unchanged; input changes require fresh measurements.

The older comparisons used different source commits, runtime versions and machines. Changes in ratios between sections are not a controlled release-to-release regression test.

### Summary

Time ratios below 1 favor Nona. Categories group operation timings; startup also includes the ten complete corpus programs.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.1                | 3                   | 3            | 11                  |
| Allocation, objects and collections    | 10    | ×2.2                | 0                   | 3            | 7                   |
| Strings, RegExp and JSON               | 26    | ×3.1                | 1                   | 6            | 19                  |
| I/O and the event loop                 | 5     | ×2.4                | 0                   | 1            | 4                   |
| Real programs                          | 9     | ×13                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×14                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×8.4                | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.451 (0.443–0.463) | 1.24           | 0.270    | 1.32         |
| Bun, `bun build --compile` | 2.00 (1.96–2.26)    | 104            | 0.136    | 12.2         |
| Bun, `bun x.js`            | 2.25 (2.13–2.42)    | (the runtime)  | —        | 13.9         |
| Deno, `deno run x.js`      | 10.6 (9.70–11.4)    | (the runtime)  | —        | 35.5         |
| Node, `node x.js`          | 18.0 (16.9–18.6)    | (the runtime)  | —        | 47.6         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 7.23 (7.21–7.28)                                                                        | 9.21           | 2.48     | 15.2         |
| Bun, `bun build --compile` | 9.96 (9.38–10.7)                                                                        | 104            | 0.144    | 29.4         |
| Bun, `bun x.js`            | 12.3 (12.0–14.0)                                                                        | (the runtime)  | —        | 33.4         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 30.8 (29.2–32.2)                                                                        | (the runtime)  | —        | 54.8         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 19.7 (18.9–21.3) | 12.1 (11.5–12.4) | 3.80 (3.55–4.18) | 1.90 (1.82–2.00) | 47.6         | 33.2         | 16.3        | 1.33         | ×0.1        |
| `002-binary-search`       | 20.6 (20.3–22.1) | 12.1 (11.3–12.7) | 3.85 (3.70–4.20) | 1.90 (1.82–1.98) | 47.7         | 33.0         | 16.4        | 1.48         | ×0.1        |
| `003-prime-sieve`         | 20.7 (20.2–21.3) | 12.6 (11.9–14.4) | 3.65 (3.60–3.80) | 1.90 (1.82–1.90) | 47.7         | 33.5         | 16.5        | 1.33         | ×0.1        |
| `004-closure-accounts`    | 21.3 (20.5–21.8) | 11.3 (11.1–12.5) | 3.65 (3.60–3.80) | 1.90 (1.90–2.00) | 48.4         | 33.6         | 17.1        | 1.42         | ×0.1        |
| `005-expression-parser`   | 21.1 (20.2–22.8) | 11.9 (11.2–12.3) | 3.80 (3.52–4.08) | 1.80 (1.80–1.90) | 48.4         | 33.7         | 17.6        | 1.40         | ×0.1        |
| `006-tree-traversal`      | 20.0 (19.7–20.9) | 12.6 (11.8–13.0) | 4.10 (3.92–4.50) | 1.90 (1.90–1.90) | 47.7         | 34.9         | 19.0        | 1.45         | ×0.1        |
| `007-shortest-path`       | 20.9 (20.3–21.6) | 12.4 (11.7–12.7) | 4.00 (3.80–4.22) | 1.90 (1.90–1.98) | 47.7         | 33.8         | 16.6        | 1.40         | ×0.1        |
| `008-matrix-multiply`     | 20.8 (19.8–22.1) | 11.7 (11.1–12.3) | 3.75 (3.52–4.08) | 2.00 (2.00–2.18) | 47.7         | 33.0         | 17.0        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 20.4 (19.8–20.7) | 12.4 (11.6–13.8) | 3.70 (3.60–3.88) | 1.90 (1.90–1.90) | 48.5         | 34.3         | 17.1        | 1.40         | ×0.1        |
| `010-exception-cleanup`   | 21.3 (20.7–21.9) | 13.0 (12.1–13.5) | 3.55 (3.50–4.17) | 1.90 (1.90–2.00) | 48.5         | 32.7         | 18.0        | 1.45         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                 | Bun                    | Nona                | Nona / Node |
| ---------------------------------------------------- | ---------------------- | -------------------- | ---------------------- | ------------------- | ----------- |
| `push` × N                                           | 2.55 (2.30–5.34)       | 2.78 (2.48–3.19)     | 2.10 (2.07–2.13)       | 2.75 (2.72–2.83)    | ≈×1.1       |
| `Array.from({length: N})`                            | 3.10 (3.08–3.12)       | 3.65 (3.47–5.83)     | 1.57 (1.40–1.75)       | 19.4 (19.2–19.5)    | ×6.3        |
| `new Array(N)` + fill                                | 0.888 (0.843–0.910)    | 0.753 (0.704–0.888)  | 0.761 (0.746–0.792)    | 1.95 (1.94–1.97)    | ×2.2        |
| Sum with a `for` loop                                | 0.990 (0.972–1.25)     | 1.49 (1.13–1.57)     | 0.534 (0.489–0.536)    | 0.649 (0.646–0.658) | ×0.7        |
| `map` → `filter` → `reduce`                          | 2.30 (2.24–2.51)       | 3.41 (2.65–3.75)     | 2.61 (2.54–2.67)       | 6.88 (6.85–6.98)    | ×3.0        |
| `sort` N numbers with a comparator                   | 24.3 (24.2–27.3)       | 33.2 (29.5–35.1)     | 23.9 (23.6–24.1)       | 59.2 (58.9–59.5)    | ×2.4        |
| Create N objects `{id, x, y, name}`                  | 9.19 (8.87–9.62)       | 7.39 (6.66–7.76)     | 2.69 (2.58–2.79)       | 11.1 (10.9–13.0)    | ≈×1.2       |
| Read 3 properties × N                                | 4.37 (4.26–4.47)       | 4.98 (4.79–5.66)     | 1.04 (1.01–1.32)       | 1.23 (1.22–1.49)    | ×0.3        |
| `Map.set` × N                                        | 8.11 (8.00–8.19)       | 10.4 (8.90–11.0)     | 9.32 (8.85–9.52)       | 15.0 (14.6–16.7)    | ×1.9        |
| `Map.get` × N                                        | 3.25 (3.12–3.34)       | 4.40 (3.27–4.77)     | 2.60 (2.32–4.09)       | 4.60 (4.57–4.61)    | ≈×1.4       |
| `Set.add` + `Set.has` × N                            | 7.22 (7.13–7.25)       | 7.60 (6.41–8.74)     | 11.5 (11.0–11.9)       | 15.2 (14.9–16.1)    | ×2.1        |
| `s += "abc" + i` × 20 000                            | 5.18 (5.00–5.45)       | 1.83 (1.77–1.95)     | 2.30 (2.04–2.57)       | 2.42 (2.40–2.52)    | ×0.5        |
| `split("1")` + `join("-")`                           | 1.04 (1.02–1.27)       | 1.51 (1.45–1.70)     | 1.76 (1.66–1.98)       | 3.46 (3.39–3.74)    | ×3.3        |
| `indexOf` in a loop                                  | 0.172 (0.171–0.184)    | 0.194 (0.179–0.202)  | 0.0529 (0.0510–0.0598) | 0.142 (0.129–0.150) | ≈×0.8       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.263 (0.235–0.274)    | 0.208 (0.163–0.264)  | 0.185 (0.173–0.200)    | 16.7 (16.7–16.7)    | ×64         |
| `fib(32)` recursive                                  | 16.7 (16.7–16.8)       | 16.7 (16.5–18.3)     | 13.4 (13.3–13.6)       | 42.3 (42.1–42.4)    | ×2.5        |
| 200×200 matrix multiply                              | 22.5 (22.3–22.7)       | 20.6 (20.3–22.8)     | 21.2 (21.2–23.1)       | 121 (121–121)       | ×5.4        |
| BigInt factorial 3000!                               | 0.104 (0.0953–0.112)   | 0.290 (0.278–0.328)  | 0.142 (0.133–0.155)    | 0.648 (0.639–0.673) | ×6.3        |
| 5M short-lived objects                               | 8.81 (8.71–11.4)       | 8.16 (7.52–8.72)     | 11.2 (10.9–11.5)       | 37.2 (37.2–37.3)    | ×4.2        |
| Promise chain, `.then` × 100 000                     | 20.0 (19.7–20.4)       | 30.1 (29.3–30.5)     | 5.80 (5.18–6.22)       | 57.5 (56.6–58.5)    | ×2.9        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 080 (1 076–1 084)    | 2 100 (2 096–2 103)  | 1 065 (1 064–1 066)    | 1 074 (1 070–1 077) | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 6.40 (6.36–6.52)       | 6.94 (6.89–7.97)     | 6.41 (6.25–8.38)       | 19.7 (18.8–20.2)    | ×3.1        |
| `JSON.parse`, 2.9 MB                                 | 19.4 (19.2–19.6)       | 16.3 (16.1–20.7)     | 11.1 (10.7–13.2)       | 22.1 (21.9–22.2)    | ≈×1.1       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 3.83 (3.78–3.87)       | 7.80 (7.62–8.09)     | 1.86 (1.81–1.94)       | 16.9 (16.6–17.3)    | ×4.4        |
| `readFileSync` of the same file                      | 8.18 (8.07–8.45)       | 16.6 (16.0–17.1)     | 3.42 (3.32–3.83)       | 24.2 (23.5–24.7)    | ×3.0        |
| `Float64Array`: fill, sum, map, 1M                   | 10.7 (10.4–11.0)       | 12.4 (11.9–14.1)     | 13.9 (13.5–14.4)       | 17.3 (17.2–17.5)    | ×1.6        |
| Call `add(a, b)` × 10N                               | 5.37 (5.32–5.38)       | 3.34 (2.90–4.26)     | 4.76 (4.61–4.95)       | 19.3 (19.2–19.4)    | ×3.6        |
| Create and call N closures                           | 15.7 (15.3–16.1)       | 13.5 (12.1–14.0)     | 9.70 (9.42–10.2)       | 48.0 (47.6–49.0)    | ×3.1        |
| `call` + `apply` × 4N                                | 6.93 (5.97–7.12)       | 8.66 (8.10–9.40)     | 4.06 (4.03–4.10)       | 25.4 (25.2–25.6)    | ×3.7        |
| Method through an inheritance chain                  | 1.45 (1.43–1.54)       | 1.80 (1.71–2.17)     | 3.26 (3.21–3.44)       | 18.8 (18.7–18.9)    | ×13         |
| Polymorphic call, 3 classes                          | 3.22 (2.97–3.25)       | 3.99 (3.84–4.09)     | 7.86 (7.09–8.42)       | 28.1 (28.0–28.3)    | ×8.7        |
| `new Square(i)` × N                                  | 10.2 (9.85–10.3)       | 5.26 (4.56–5.83)     | 4.58 (4.15–4.75)       | 22.1 (22.1–22.4)    | ×2.2        |
| Long-string equality                                 | 0.741 (0.710–2.81)     | 0.261 (0.225–0.280)  | 0.300 (0.297–0.322)    | 0.572 (0.558–0.591) | ≈×0.8       |
| Substring search                                     | 0.0849 (0.0845–0.0851) | 0.110 (0.0862–0.121) | 0.0457 (0.0448–0.0606) | 0.193 (0.191–0.206) | ×2.3        |
| `split`/`replaceAll`                                 | 0.236 (0.234–0.238)    | 0.227 (0.216–0.258)  | 0.195 (0.185–0.211)    | 0.314 (0.308–0.324) | ≈×1.3       |
| Long `Map` keys                                      | 2.70 (2.61–2.76)       | 2.45 (2.42–2.64)     | 3.19 (3.11–3.46)       | 5.46 (5.26–5.85)    | ×2.0        |
| Global `match` with alternations over a log          | 0.581 (0.527–0.590)    | 2.60 (2.25–2.67)     | 0.350 (0.326–0.366)    | 3.37 (3.36–3.38)    | ×5.8        |
| `replaceAll`/`replace`/`split` with many matches     | 8.92 (8.60–9.00)       | 7.55 (7.26–8.60)     | 7.33 (6.81–8.06)       | 90.6 (90.0–91.4)    | ×10         |
| Typed array `fill`                                   | 0.517 (0.507–0.525)    | 0.559 (0.500–0.599)  | 0.570 (0.554–0.592)    | 0.534 (0.523–0.538) | ≈×1.0       |
| Typed array `copyWithin`/`set`                       | 1.64 (1.61–1.67)       | 1.73 (1.67–1.82)     | 1.67 (1.63–1.93)       | 1.86 (1.84–1.87)    | ≈×1.1       |
| Typed array searches                                 | 2.64 (2.64–2.67)       | 2.65 (2.65–2.94)     | 1.04 (1.02–1.24)       | 2.77 (2.75–2.79)    | ≈×1.0       |
| Typed array loops                                    | 5.69 (5.64–5.80)       | 3.22 (2.42–3.30)     | 2.20 (2.18–2.31)       | 1.45 (1.45–1.46)    | ×0.3        |
| `sort()` of N log lines                              | 2.31 (2.30–2.34)       | 1.82 (1.82–1.84)     | 1.45 (1.40–1.60)       | 2.65 (2.63–2.68)    | ≈×1.1       |
| `sort` of N log lines with a comparator              | 1.61 (1.58–1.67)       | 1.69 (1.63–1.82)     | 1.51 (1.47–1.68)       | 3.08 (3.04–3.10)    | ×1.9        |
| `toSorted()` of N log lines                          | 1.26 (1.26–1.27)       | 1.37 (1.35–1.45)     | 0.919 (0.904–1.02)     | 4.65 (4.63–4.69)    | ×3.7        |
| `sort()` of N numbers (as strings)                   | 0.794 (0.789–0.805)    | 0.869 (0.865–0.900)  | 0.356 (0.346–0.419)    | 3.49 (3.47–3.55)    | ×4.4        |
| `sort((a, b) => a - b)` of N numbers                 | 0.639 (0.591–0.687)    | 0.732 (0.679–0.985)  | 0.540 (0.520–0.623)    | 1.98 (1.98–2.00)    | ×3.1        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script            | Node, s                | Deno, s                | Bun, s                    | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ------------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.0600 (0.0586–0.0610) | 0.0691 (0.0661–0.0767) | 0.0369 (0.0364–0.0373)    | 0.0965 (0.0960–0.0970) | 64.7         | 58.6         | 36.2        | 35.7         | ×1.6        |
| `06_objects`      | 0.0562 (0.0559–0.0567) | 0.0607 (0.0577–0.0617) | 0.0333 (0.0326–0.0350)    | 0.0543 (0.0533–0.0600) | 81.5         | 70.7         | 51.2        | 49.3         | ≈×1.0       |
| `07_strings`      | 0.0289 (0.0270–0.0293) | 0.0272 (0.0255–0.0309) | 0.00880 (0.00845–0.00978) | 0.0270 (0.0267–0.0276) | 58.4         | 49.2         | 30.5        | 13.6         | ≈×0.9       |
| `08_numeric`      | 0.0611 (0.0605–0.0612) | 0.0628 (0.0592–0.0657) | 0.0397 (0.0392–0.0424)    | 0.171 (0.171–0.171)    | 58.0         | 50.4         | 32.5        | 10.4         | ×2.8        |
| `09_gc`           | 0.0311 (0.0302–0.0318) | 0.0312 (0.0307–0.0365) | 0.0160 (0.0158–0.0170)    | 0.0416 (0.0414–0.0418) | 56.5         | 49.6         | 36.6        | 12.6         | ≈×1.3       |
| `10_async`        | 1.13 (1.12–1.13)       | 2.16 (2.15–2.16)       | 1.08 (1.08–1.08)          | 1.14 (1.14–1.15)       | 74.2         | 78.1         | 33.2        | 77.0         | ≈×1.0       |
| `11_json`         | 0.0578 (0.0565–0.0581) | 0.0595 (0.0566–0.0637) | 0.0297 (0.0271–0.0312)    | 0.0628 (0.0605–0.0641) | 80.3         | 69.1         | 45.3        | 58.4         | ≈×1.1       |
| `12_fs`           | 0.0348 (0.0343–0.0357) | 0.0576 (0.0564–0.0588) | 0.0122 (0.0121–0.0122)    | 0.0480 (0.0471–0.0488) | 70.5         | 78.4         | 33.6        | 53.1         | ≈×1.4       |
| `13_typed`        | 0.0345 (0.0335–0.0354) | 0.0381 (0.0360–0.0418) | 0.0193 (0.0188–0.0204)    | 0.0214 (0.0213–0.0217) | 70.5         | 64.5         | 42.5        | 20.6         | ×0.6        |
| `14_calls`        | 0.0510 (0.0498–0.0527) | 0.0532 (0.0503–0.0573) | 0.0249 (0.0248–0.0263)    | 0.105 (0.105–0.107)    | 76.7         | 68.4         | 39.0        | 104          | ×2.1        |
| `15_classes`      | 0.0372 (0.0363–0.0383) | 0.0363 (0.0349–0.0385) | 0.0215 (0.0207–0.0222)    | 0.0757 (0.0754–0.0760) | 63.8         | 53.3         | 36.6        | 26.3         | ×2.0        |
| `16_string_scan`  | 0.0490 (0.0476–0.0510) | 0.0501 (0.0480–0.0522) | 0.0246 (0.0243–0.0261)    | 0.120 (0.119–0.122)    | 75.0         | 66.7         | 43.7        | 52.3         | ×2.5        |
| `17_typed_arrays` | 0.0338 (0.0331–0.0350) | 0.0336 (0.0325–0.0361) | 0.0124 (0.0123–0.0128)    | 0.0111 (0.0111–0.0113) | 59.3         | 52.0         | 29.2        | 7.85         | ×0.3        |
| `18_sort`         | 0.0311 (0.0305–0.0323) | 0.0341 (0.0315–0.0350) | 0.0112 (0.0106–0.0116)    | 0.0218 (0.0217–0.0220) | 56.9         | 47.3         | 26.4        | 12.6         | ≈×0.7       |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 53.1 (52.3–54.0) | 53.4 (52.0–54.3) | 57.5 (55.9–59.2) | 411 (408–413)          | ×7.7        |
| acorn: 10 more parses                                 | 158 (157–160)    | 135 (131–138)    | 185 (180–188)    | 2 914 (2 905–2 919)    | ×18         |
| JSON: `stringify` 100 000 records (20 MB)             | 104 (103–104)    | 111 (110–111)    | 64.8 (64.4–65.4) | 212 (209–214)          | ×2.0        |
| JSON: read the 20 MB file                             | 32.8 (32.4–33.1) | 62.0 (60.0–62.7) | 15.0 (15.0–15.2) | 73.1 (71.8–74.2)       | ×2.2        |
| JSON: `parse` 20 MB                                   | 132 (131–134)    | 127 (126–127)    | 82.0 (80.7–82.6) | 248 (247–250)          | ×1.9        |
| JSON: `stringify(…, null, 2)`                         | 132 (132–133)    | 142 (142–144)    | 79.8 (79.7–80.2) | 252 (249–254)          | ×1.9        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 47.1 (46.6–47.2) | —                | 53.4 (52.7–54.6) | 266 (259–270)          | ×5.7        |
| lodash: chunk/sumBy/countBy/pick                      | 46.1 (44.9–46.4) | —                | 37.9 (37.3–38.5) | 1 149 (1 126–1 174)    | ×25         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 62.5 (61.6–63.1) | —                | 71.9 (70.7–74.7) | 22 050 (22 011–22 164) | ×353        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 47.9 (47.2–49.1) | —                | 66.8 (64.2–68.2) | 357 (349–364)          | ×7.5        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 3.81 (3.76–3.85) | 5.18 (5.12–5.20) | 5.10 (4.97–5.36) | 35.7 (35.6–35.9)       | ×9.4        |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 17.6 (17.2–18.0) | 8.54 (8.17–8.90) | 14.8 (14.2–15.5) | 14.6 (14.4–14.9)       | ≈×0.8       |
| log-scan: capturing `exec` loop over 200 000 lines    | 30.6 (30.2–31.4) | 18.0 (17.8–18.1) | 17.7 (16.9–17.9) | 624 (622–625)          | ×20         |
| log-scan: `split` + `indexOf`/`includes` filters      | 18.2 (18.0–18.9) | 27.5 (26.9–27.7) | 21.8 (21.4–23.3) | 57.0 (56.5–57.9)       | ×3.1        |
| log-scan: default `sort` of 50 000 strings (#388)     | 22.4 (22.4–22.5) | 22.4 (22.1–22.5) | 19.9 (18.2–20.5) | 36.6 (36.3–36.8)       | ×1.6        |
| log-scan: `slice` keys into a `Map`                   | 21.0 (20.6–21.5) | 15.1 (14.9–15.1) | 18.9 (18.9–19.1) | 32.2 (32.0–32.3)       | ×1.5        |
| marked 12.0.2: first render                           | 28.2 (27.7–28.5) | 22.0 (21.8–22.8) | 14.8 (14.5–14.9) | 457 (456–458)          | ×16         |
| marked: 5 more renders                                | 26.2 (25.9–26.6) | 26.3 (25.5–27.1) | 32.1 (31.4–33.5) | 2 238 (2 236–2 239)    | ×85         |
| Prettier 3.6.2: first format of 2 000 lines           | 179 (177–184)    | 180 (177–183)    | 238 (234–243)    | 925 (903–942)          | ×5.2        |
| Prettier: 3 more formats                              | 288 (286–289)    | 296 (289–299)    | 325 (322–333)    | 2 595 (2 567–2 647)    | ×9.0        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s                | Deno, s                | Bun, s                 | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ---------------------- | ---------------------- | ---------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.250 (0.248–0.251)    | 0.233 (0.228–0.237)    | 0.259 (0.251–0.261)    | 3.36 (3.35–3.37) | 129          | 124          | 102         | 95.0         | ×13         |
| `json-big` | 0.603 (0.600–0.607)    | 0.637 (0.635–0.640)    | 0.351 (0.349–0.352)    | 1.58 (1.56–1.59) | 446          | 407          | 369         | 769          | ×2.6        |
| `lodash`   | 0.276 (0.274–0.278)    | —                      | 0.281 (0.278–0.284)    | 24.0 (23.9–24.0) | 139          | —            | 133         | 221          | ×87         |
| `log-scan` | 0.258 (0.255–0.260)    | 0.283 (0.274–0.286)    | 0.172 (0.169–0.173)    | 1.01 (1.01–1.02) | 233          | 214          | 151         | 245          | ×3.9        |
| `marked`   | 0.0843 (0.0835–0.0854) | 0.0780 (0.0755–0.0800) | 0.0561 (0.0553–0.0574) | 2.71 (2.71–2.72) | 71.5         | 62.1         | 52.6        | 38.9         | ×32         |
| `prettier` | 0.523 (0.522–0.531)    | 0.519 (0.515–0.527)    | 0.595 (0.587–0.603)    | 3.56 (3.52–3.59) | 206          | 197          | 171         | 178          | ×6.8        |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 67.6           | 72.2           | 76.4          | 334            | 21.8            | 21.5            | 31.1           | 334             | ×15                | ×4.9              |
| Richards (100)               | 92.6           | 88.5           | 94.1          | 1 552          | 81.7            | 78.0            | 78.6           | 1 543           | ×19                | ×17               |
| Json (100)                   | 47.5           | 48.0           | 65.2          | 442            | 32.6            | 32.4            | 25.0           | 438             | ×13                | ×9.3              |
| CD (250)                     | 101            | 99.0           | 97.6          | 726            | 58.1            | 57.3            | 60.5           | 723             | ×12                | ×7.2              |
| Havlak (1500)                | 144            | 139            | 179           | 2 334          | 73.8            | 72.4            | 132            | 2 367           | ×32                | ×16               |
| Bounce (1500)                | 38.9           | 36.3           | 42.2          | 605            | 30.2            | 30.3            | 26.6           | 602             | ×20                | ×16               |
| List (1500)                  | 37.7           | 35.6           | 46.7          | 271            | 32.1            | 32.1            | 31.6           | 271             | ×8.4               | ×7.2              |
| Mandelbrot (500)             | 37.6           | 34.3           | 33.1          | 81.8           | 30.9            | 30.9            | 30.8           | 81.5            | ×2.6               | ×2.2              |
| NBody (250000)               | 20.0           | 19.0           | 30.0          | 967            | 15.2            | 15.2            | 22.4           | 486             | ×32                | ×48               |
| Permute (1000)               | 31.2           | 32.2           | 35.8          | 453            | 29.5            | 29.2            | 32.5           | 454             | ×15                | ×15               |
| Queens (1000)                | 32.7           | 29.7           | 31.5          | 304            | 24.9            | 24.9            | 25.2           | 296             | ×12                | ×9.3              |
| Sieve (3000)                 | 58.3           | 53.4           | 57.4          | 576            | 46.0            | 42.6            | 53.6           | 569             | ×12                | ×9.9              |
| Storage (1000)               | 71.4           | 65.8           | 67.9          | 948            | 46.5            | 46.7            | 64.9           | 944             | ×20                | ×13               |
| Towers (600)                 | 36.6           | 37.6           | 33.6          | 388            | 34.2            | 34.2            | 24.2           | 386             | ×11                | ×11               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 67.6   | 44.7   | 39.7   | 27.1   | 26.8   | 21.8   | 334    | 320    | 334    | 328    | 332    | 342    |
| Richards  | 92.6   | 81.3   | 81.0   | 81.2   | 80.2   | 81.7   | 1 552  | 1 541  | 1 541  | 1 541  | 1 545  | 1 543  |
| Json      | 47.5   | 34.2   | 33.6   | 36.2   | 32.8   | 33.1   | 442    | 437    | 437    | 438    | 438    | 440    |
| Havlak    | 144    | 78.0   | 78.7   | 77.4   | 73.8   | 72.5   | 2 334  | 2 394  | 2 371  | 2 345  | 2 354  | 2 367  |
| NBody     | 20.0   | 15.1   | 15.3   | 15.4   | 15.0   | 15.1   | 967    | 487    | 487    | 487    | 486    | 486    |

The suite compiles to one 9.55 MB executable in 5.60 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.254 (0.252–0.257)    | 0.222 (0.220–0.228)    | 0.159 (0.157–0.163)    | 0.914 (0.906–0.920) | 343          | 139          | 68.6        | 89.8         | ×3.6        |
| fannkuch-redux (N=10)                    | 0.317 (0.316–0.318)    | 0.326 (0.325–0.327)    | 0.240 (0.240–0.242)    | 1.52 (1.52–1.52)    | 53.7         | 50.2         | 30.5        | 5.32         | ×4.8        |
| fasta (N=1000000)                        | 0.279 (0.278–0.281)    | 0.291 (0.288–0.298)    | 0.268 (0.264–0.271)    | 0.689 (0.689–0.690) | 87.5         | 83.6         | 59.5        | 29.7         | ×2.5        |
| k-nucleotide (INPUT=fasta 250 000)       | 0.799 (0.795–0.805)    | 0.841 (0.837–0.848)    | 0.622 (0.621–0.625)    | 7.35 (7.26–7.39)    | 125          | 125          | 100         | 120          | ×9.2        |
| mandelbrot (N=2000)                      | 0.246 (0.244–0.248)    | 0.253 (0.249–0.254)    | 0.244 (0.243–0.245)    | 0.976 (0.975–0.977) | 56.0         | 54.5         | 32.1        | 8.84         | ×4.0        |
| n-body (N=1000000)                       | 0.0907 (0.0897–0.0917) | 0.0946 (0.0927–0.0961) | 0.102 (0.0973–0.108)   | 3.88 (3.88–3.89)    | 56.1         | 53.2         | 29.7        | 12.8         | ×43         |
| spectral-norm (N=2000)                   | 0.952 (0.950–0.966)    | 0.901 (0.894–0.908)    | 0.293 (0.293–0.296)    | 3.10 (3.10–3.11)    | 55.7         | 53.5         | 26.8        | 5.33         | ×3.3        |
| reverse-complement (INPUT=fasta 250 000) | 0.0539 (0.0492–0.0551) | 0.0711 (0.0669–0.0747) | 0.0394 (0.0382–0.0410) | 0.824 (0.821–0.832) | 76.3         | 74.6         | 53.4        | 227          | ×15         |
| regex-redux (INPUT=fasta 250 000)        | 0.144 (0.142–0.145)    | 0.140 (0.137–0.145)    | 0.0517 (0.0502–0.0549) | 9.21 (9.20–9.22)    | 103          | 96.7         | 48.4        | 298          | ×64         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                    | Nona: top routines                                                                                                 |
| --------------------------------- | -------------- | -------------- | ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `01_hello` (SCALE 0.01)           | 103            | 1.15           | ×0.0                         | property access 36%, other runtime 41%, strings: hash 7%, allocation 5%           | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.findOwnProperty` 6%, `rt.propKeyHash` 6%     |
| `07_strings` (SCALE 0.01)         | 111            | 33.9           | ×4.1                         | RegExp engine (JS) 28%, other runtime 30%, property access 16%, allocation 3%     | `js.regexpVm.fn.43` 10%, `rt.elementGet` 9%, `js.regexpVm.fn.40` 8%, `rt.getPropertyCached` 3%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 239            | 52.1           | ×0.4                         | compiled program 26%, allocation 13%, other runtime 31%, gc: sweep 8%             | `js.main` 26%, `rt.allocRaw` 8%, `rt.icGet` 7%, `rt.sweepChunk` 7%, `rt.getPropertyCached` 6%                      |
| `14_calls` (SCALE 0.01)           | 292            | 87.9           | ×0.5                         | compiled program 29%, property access 21%, other runtime 31%, allocation 5%       | `js.main` 27%, `rt.getPropertyCached` 13%, `rt.Math.round.fn.code` 10%, `rt.propIndexProbe` 4%, `rt.alloc` 4%      |
| `15_classes` (SCALE 0.01)         | 297            | 105            | ×0.5                         | compiled program 34%, property access 19%, other runtime 39%, calls 4%            | `js.main` 22%, `rt.getPropertyCached` 13%, `rt.icGet` 10%, `rt.icMethod` 8%, `js.fn.2` 7%                          |
| `awfy/awfy NBody` (SCALE 0.01)    | 292            | 144            | ≈×0.8                        | other runtime 51%, compiled program 17%, property access 19%, strings: compare 9% | `rt.shapeLookup` 19%, `js.fn.433` 15%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 9%           |
| `awfy/awfy Richards` (SCALE 0.01) | 498            | 336            | ≈×0.8                        | other runtime 52%, property access 13%, compiled program 21%, strings: compare 2% | `rt.shapeLookup` 24%, `rt.icGet` 15%, `rt.getPropertyCached` 10%, `js.fn.506` 6%, `rt.icMethod` 4%                 |
| `game/n-body N=1000` (SCALE 1)    | 175            | 61.0           | ≈×0.8                        | other runtime 50%, compiled program 16%, property access 20%, strings: compare 9% | `rt.shapeLookup` 18%, `js.fn.2` 16%, `rt.getPropertyCached` 9%, `rt.compareStrings` 9%, `rt.icGet` 7%              |

### Release HTTP server

Both generators use the same six cases, 1/32/256 connections, one two-second warm-up and five three-second measured runs per runtime and cell. Server and generator use different pinned CPUs. Raw output, errors and response preflights are retained; every cell must complete its protocol.

#### Dependency-free load generator

machine: Linux 7.0.0-1014-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: b57979d; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 77.0k (76.0k–78.0k)             | 87.0k (85.6k–87.9k)          | ×1.13       | 0.026 / 0.020       | 89 / 18             |
| json      | 73.5k (73.3k–74.3k)             | 78.9k (78.8k–79.4k)          | ×1.07       | 0.028 / 0.023       | 89 / 18             |
| headers   | 67.4k (65.8k–67.7k)             | 74.5k (73.5k–74.8k)          | ×1.11       | 0.029 / 0.024       | 85 / 24             |
| close     | 14.4k (14.4k–14.4k)             | 14.3k (14.2k–14.3k)          | ×0.99       | 0.036 / 0.048       | 144 / 18            |
| upload16k | 50.9k (50.3k–51.6k)             | 50.8k (50.8k–51.0k)          | ×1.00       | 0.036 / 0.036       | 92 / 18             |
| big64k    | 29.6k (29.2k–29.9k)             | 35.9k (35.4k–37.2k)          | ×1.21       | 0.116 / 0.048       | 94 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 123.4k (123.2k–124.4k)          | 162.0k (162.0k–162.6k)       | ×1.31       | 0.383 / 0.387       | 100 / 19            |
| json      | 119.7k (117.7k–120.5k)          | 133.8k (132.9k–135.0k)       | ×1.12       | 0.393 / 0.643       | 96 / 18             |
| headers   | 95.4k (94.3k–96.0k)             | 121.1k (119.1k–121.8k)       | ×1.27       | 0.460 / 0.684       | 96 / 24             |
| close     | 44.4k (44.0k–44.4k)             | 49.8k (49.1k–50.1k)          | ×1.12       | 4.468 / 0.758       | 152 / 18            |
| upload16k | 89.2k (78.4k–95.4k)             | 86.8k (80.7k–88.5k)          | ×0.97       | 0.792 / 0.726       | 111 / 18            |
| big64k    | 40.6k (39.6k–44.2k)             | 65.9k (65.7k–66.2k)          | ×1.62       | 0.961 / 0.968       | 148 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 120.1k (116.1k–120.9k)          | 164.6k (164.1k–165.3k)       | ×1.37       | 2.421 / 2.102       | 138 / 19            |
| json      | 116.4k (115.1k–116.8k)          | 137.8k (137.4k–138.6k)       | ×1.18       | 2.482 / 2.350       | 141 / 19            |
| headers   | 93.0k (90.2k–93.4k)             | 122.8k (122.4k–123.2k)       | ×1.32       | 2.981 / 2.574       | 143 / 26            |
| close     | 51.2k (50.8k–51.4k)             | 53.2k (53.0k–53.5k)          | ×1.04       | 4.197 / 3.038       | 156 / 19            |
| upload16k | 66.7k (65.3k–86.3k)             | 77.7k (75.6k–80.4k)          | ×1.17       | 10.211 / 3.536      | 201 / 19            |
| big64k    | 42.8k (42.1k–43.2k)             | 67.6k (66.1k–67.9k)          | ×1.58       | 6.373 / 4.423       | 178 / 19            |

#### wrk

machine: Linux 7.0.0-1014-aws x86_64, 4 CPUs, Intel(R) Xeon(R) 6975P-C, governor n/a
node: v26.9.0; nona: b57979d; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 26.2k (25.2k–26.3k)             | 26.9k (26.8k–27.0k)          | ×1.03       | 0.051 / 0.047       | 92 / 18             |
| json      | 25.9k (25.0k–26.0k)             | 26.1k (26.1k–28.9k)          | ×1.01       | 0.058 / 0.049       | 84 / 18             |
| headers   | 24.4k (23.7k–24.6k)             | 25.3k (25.3k–25.5k)          | ×1.04       | 0.072 / 0.051       | 86 / 24             |
| close     | 18.7k (18.4k–18.8k)             | 18.3k (18.2k–18.3k)          | ×0.98       | 0.056 / 0.083       | 147 / 18            |
| upload16k | 22.0k (21.4k–22.1k)             | 21.2k (21.2k–21.3k)          | ×0.96       | 0.087 / 0.295       | 87 / 18             |
| big64k    | 13.7k (13.3k–14.0k)             | 15.1k (15.0k–15.3k)          | ×1.10       | 0.142 / 0.079       | 89 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 118.0k (115.0k–118.4k)          | 163.6k (163.1k–165.0k)       | ×1.39       | 0.496 / 0.39        | 101 / 19            |
| json      | 116.1k (112.5k–116.3k)          | 132.3k (132.1k–132.7k)       | ×1.14       | 0.452 / 0.598       | 99 / 18             |
| headers   | 93.0k (91.5k–94.0k)             | 117.1k (116.7k–117.3k)       | ×1.26       | 0.479 / 0.668       | 94 / 25             |
| close     | 48.7k (48.1k–48.8k)             | 47.4k (47.3k–47.5k)          | ×0.97       | 0.627 / 0.79        | 154 / 18            |
| upload16k | 90.7k (87.5k–91.0k)             | 83.4k (83.0k–83.5k)          | ×0.92       | 0.704 / 0.786       | 113 / 18            |
| big64k    | 44.0k (41.6k–44.4k)             | 66.1k (66.0k–66.2k)          | ×1.50       | 1.48 / 0.93         | 151 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 115.7k (110.9k–117.5k)          | 162.7k (162.0k–163.2k)       | ×1.41       | 2.47 / 2.04         | 113 / 20            |
| json      | 111.1k (107.4k–111.9k)          | 130.8k (130.4k–131.4k)       | ×1.18       | 2.59 / 2.42         | 117 / 19            |
| headers   | 91.2k (86.1k–91.3k)             | 118.6k (118.4k–119.0k)       | ×1.30       | 3.05 / 2.63         | 110 / 26            |
| close     | 48.8k (48.2k–49.0k)             | 49.5k (49.4k–49.6k)          | ×1.01       | 4.20 / 4.58         | 155 / 19            |
| upload16k | 82.2k (77.5k–88.7k)             | 85.8k (85.5k–86.0k)          | ×1.04       | 8.84 / 3.11         | 195 / 19            |
| big64k    | 43.3k (41.0k–43.7k)             | 67.1k (66.6k–67.3k)          | ×1.55       | 6.28 / 4.32         | 159 / 19            |

## Current release (v0.34.0) against Node.js, Deno and Bun

_Superseded by [the v0.35.0 measurement](#current-release-v0350-against-nodejs-deno-and-bun); the original source, dates and results below are historical._

Measured on 2026-10-31 at [a14e50d4ac5f](https://github.com/40oleg/nona/commit/a14e50d4ac5f0921ddd237148c4ea527edb754c6) by [the hosted release workflow](https://github.com/40oleg/nona/actions/runs/41207589631). All suites and both HTTP generators ran sequentially on one GitHub-hosted Ubuntu 24.04 machine: AMD EPYC 9V45 96-Core Processor, 4 vCPUs, 15.6 GiB RAM, linux 7.0.0-1017-azure x64; CPU governor not exposed. Host contention is unknown. These results measure Linux x64; other native targets were not benchmarked.

Runtime/tool versions: Node.js v26.9.0, Deno 2.9.8, Bun 1.4.4, hyperfine 1.18.0, valgrind 3.22.0. Workflow artifacts retain exact OS/affinity/QEMU/compiler/package versions, pinned vendor revisions, source hashes, raw samples and reports for 90 days.

Protocol: [bench/README.md](bench/README.md), all seven bench/report.mjs suites. Corpus, micro, real programs and Benchmarks Game use 10 fresh-process runs after one warm-up; scale 0.1 applies to micro-benchmarks, real programs use their default scale 1, and game sizes are fixed per case. Startup uses 30 samples after five warm-ups, five RSS samples and three Nona compiler builds (Bun compilation is measured once). Are-We-Fast-Yet uses 10 verified in-process iterations, showing the first iteration and the median of iterations 4–10. Profiles use one QEMU instruction-count run and one Node.js Callgrind measurement per case at the small scales shown in their table. Tables show median and IQR except HTTP, which shows median and min–max. The ≈ marker denotes the repository's ×1.5 comparison band, not a statistical confidence interval. Executable and memory columns labelled MB by the scripts use MiB (2²⁰ bytes).

Deno cannot load the pinned lodash CommonJS file as a default ES-module export in the startup and real-program cases. Those failures remain visible and are the only documented runtime limitation accepted by the validator. Other workload failures, incorrect results, missing samples or HTTP errors prevent a complete report.

The measured source commit is recorded above. Later release-report and CI-only edits do not change the compiler or benchmark implementations.

The older v0.18.0 comparison used a different machine and Node.js 22. Changes in the ratios between those tables and these results are not a controlled release-to-release regression test.

### Summary

Time ratios below 1 favor Nona. Categories group operation timings; startup also includes the ten complete corpus programs.

| Category                               | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| -------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up (hello world, lodash loaded)  | 12    | ×0.1                | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays) | 17    | ×2.5                | 1                   | 4            | 12                  |
| Allocation, objects and collections    | 10    | ×1.9                | 1                   | 3            | 6                   |
| Strings, RegExp and JSON               | 26    | ×3.6                | 1                   | 6            | 19                  |
| I/O and the event loop                 | 5     | ×2.6                | 0                   | 1            | 4                   |
| Real programs                          | 9     | ×13                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet (steady state)         | 14    | ×16                 | 0                   | 0            | 14                  |
| Benchmarks Game (whole process)        | 9     | ×8.6                | 0                   | 0            | 9                   |

### Start-up, executable size, build time, memory

**Hello world**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms        | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 0.556 (0.543–0.564) | 1.24           | 0.230    | 1.32         |
| Bun, `bun build --compile` | 2.46 (2.40–2.61)    | 104            | 0.129    | 12.3         |
| Bun, `bun x.js`            | 2.62 (2.54–2.67)    | (the runtime)  | —        | 14.1         |
| Deno, `deno run x.js`      | 12.7 (11.8–13.6)    | (the runtime)  | —        | 33.6         |
| Node, `node x.js`          | 15.8 (15.4–16.2)    | (the runtime)  | —        | 47.6         |

**lodash 4.17.21 loaded, one call (`bench/startup/lodash-hello.mjs`)**, start-up: median (IQR) of 30 runs after 5 warm-ups with hyperfine; peak RSS: median of 5 runs.

| How the program runs       | Start-up, ms                                                                            | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | --------------------------------------------------------------------------------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 7.81 (7.78–7.84)                                                                        | 9.21           | 2.17     | 15.2         |
| Bun, `bun build --compile` | 10.1 (9.77–10.9)                                                                        | 104            | 0.134    | 29.4         |
| Bun, `bun x.js`            | 13.2 (12.4–13.5)                                                                        | (the runtime)  | —        | 33.5         |
| Deno, `deno run x.js`      | fails: error: Uncaught SyntaxError: The requested module '../real/vendor/lodash/lodash. | (the runtime)  | —        | —            |
| Node, `node x.js`          | 29.6 (28.8–30.0)                                                                        | (the runtime)  | —        | 54.8         |

### Program corpus sample

`node bench/report.mjs --suite corpus --runs 10 --runtimes node,deno,bun,nona`: the first ten programs of the [program corpus](programs/README.md), whole-process wall time, median (IQR) of 10 runs, ms, and peak RSS, MB; stdout compared between runtimes.

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 18.4 (18.1–19.3) | 14.6 (13.6–15.8) | 4.65 (4.35–4.78) | 1.90 (1.90–2.00) | 47.7         | 35.8         | 16.6        | 1.33         | ×0.1        |
| `002-binary-search`       | 19.1 (18.7–19.4) | 21.1 (14.3–30.0) | 4.75 (4.35–4.80) | 2.00 (1.90–2.00) | 47.7         | 35.8         | 16.6        | 1.48         | ×0.1        |
| `003-prime-sieve`         | 19.7 (18.9–20.3) | 39.8 (14.1–161)  | 4.90 (4.63–5.00) | 1.90 (1.90–1.90) | 47.7         | 36.3         | 16.7        | 1.33         | ×0.1        |
| `004-closure-accounts`    | 19.3 (19.1–19.5) | 74.9 (23.2–117)  | 4.70 (4.60–5.10) | 2.00 (2.00–2.00) | 48.4         | 36.4         | 17.3        | 1.42         | ×0.1        |
| `005-expression-parser`   | 19.5 (19.2–20.1) | 14.8 (14.2–15.5) | 4.70 (4.55–5.08) | 1.90 (1.90–1.98) | 48.4         | 35.4         | 17.8        | 1.40         | ×0.1        |
| `006-tree-traversal`      | 19.1 (18.7–19.8) | 14.8 (14.5–15.2) | 5.50 (5.50–5.70) | 2.00 (2.00–2.10) | 47.8         | 36.2         | 19.4        | 1.45         | ×0.1        |
| `007-shortest-path`       | 18.8 (17.9–19.0) | 15.1 (14.0–15.6) | 4.90 (4.55–5.08) | 2.00 (1.92–2.00) | 47.7         | 36.2         | 17.0        | 1.40         | ×0.1        |
| `008-matrix-multiply`     | 19.4 (19.1–19.7) | 15.5 (14.8–15.9) | 4.75 (4.55–5.20) | 2.20 (2.10–2.42) | 47.8         | 36.3         | 17.3        | 1.76         | ×0.1        |
| `009-run-length-encoding` | 19.3 (18.8–19.9) | 14.9 (13.8–15.3) | 4.75 (4.63–5.10) | 1.95 (1.90–2.08) | 48.5         | 36.8         | 17.4        | 1.40         | ×0.1        |
| `010-exception-cleanup`   | 19.7 (19.1–20.1) | 15.9 (15.3–16.4) | 4.75 (4.70–5.20) | 2.00 (2.00–2.00) | 48.4         | 36.0         | 18.3        | 1.45         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10 --runtimes node,deno,bun,nona`: median (interquartile range) of 10 runs, ms, one process per run after a warm-up run. `--scale 0.1` is N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                   | Deno                   | Bun                    | Nona                   | Nona / Node |
| ---------------------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- | ----------- |
| `push` × N                                           | 5.35 (5.25–5.37)       | 2.76 (2.62–2.86)       | 2.07 (2.06–2.11)       | 2.70 (2.68–2.74)       | ×0.5        |
| `Array.from({length: N})`                            | 2.66 (2.61–2.68)       | 3.16 (2.94–4.66)       | 1.49 (1.35–1.60)       | 17.0 (16.9–17.1)       | ×6.4        |
| `new Array(N)` + fill                                | 0.743 (0.725–0.779)    | 0.720 (0.620–0.818)    | 0.640 (0.514–0.653)    | 1.76 (1.74–1.79)       | ×2.4        |
| Sum with a `for` loop                                | 0.858 (0.831–0.908)    | 1.33 (0.743–1.35)      | 0.406 (0.253–0.420)    | 0.641 (0.640–0.644)    | ≈×0.7       |
| `map` → `filter` → `reduce`                          | 1.93 (1.91–2.01)       | 2.63 (2.29–2.69)       | 2.19 (2.15–2.28)       | 5.86 (5.83–5.87)       | ×3.0        |
| `sort` N numbers with a comparator                   | 20.9 (20.8–21.5)       | 26.1 (24.8–28.4)       | 20.9 (20.6–21.0)       | 48.5 (48.4–48.6)       | ×2.3        |
| Create N objects `{id, x, y, name}`                  | 9.32 (9.21–9.55)       | 7.18 (6.66–7.75)       | 2.49 (2.48–2.55)       | 12.2 (12.1–12.2)       | ≈×1.3       |
| Read 3 properties × N                                | 1.28 (1.26–1.32)       | 4.62 (4.17–5.05)       | 0.765 (0.757–0.808)    | 0.918 (0.910–0.926)    | ≈×0.7       |
| `Map.set` × N                                        | 9.55 (9.29–9.95)       | 8.44 (7.55–9.31)       | 7.33 (7.14–7.48)       | 14.2 (14.1–14.3)       | ≈×1.5       |
| `Map.get` × N                                        | 2.41 (2.33–2.50)       | 2.78 (2.51–3.27)       | 1.53 (1.49–1.78)       | 3.37 (3.34–3.47)       | ≈×1.4       |
| `Set.add` + `Set.has` × N                            | 6.03 (5.90–6.28)       | 6.36 (5.95–6.46)       | 8.69 (8.62–9.30)       | 12.9 (12.7–13.0)       | ×2.1        |
| `s += "abc" + i` × 20 000                            | 5.36 (5.33–5.41)       | 1.96 (1.92–2.05)       | 2.03 (1.94–2.10)       | 2.65 (2.62–2.69)       | ×0.5        |
| `split("1")` + `join("-")`                           | 0.862 (0.858–0.879)    | 1.47 (1.34–1.48)       | 2.36 (2.08–2.60)       | 3.41 (3.40–3.55)       | ×4.0        |
| `indexOf` in a loop                                  | 0.116 (0.115–0.135)    | 0.140 (0.131–0.147)    | 0.0525 (0.0415–0.0589) | 0.0958 (0.0953–0.0964) | ≈×0.8       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.160 (0.148–0.187)    | 0.131 (0.105–0.177)    | 0.167 (0.159–0.176)    | 13.3 (13.2–13.3)       | ×83         |
| `fib(32)` recursive                                  | 13.3 (13.2–13.4)       | 13.3 (13.0–14.1)       | 11.4 (11.4–13.7)       | 40.3 (40.2–40.4)       | ×3.0        |
| 200×200 matrix multiply                              | 17.3 (16.9–17.6)       | 16.5 (15.7–18.8)       | 16.3 (15.5–16.5)       | 87.8 (87.5–87.9)       | ×5.1        |
| BigInt factorial 3000!                               | 0.0856 (0.0820–0.0985) | 0.248 (0.135–0.267)    | 0.179 (0.168–0.181)    | 0.561 (0.560–0.566)    | ×6.6        |
| 5M short-lived objects                               | 9.14 (6.98–9.40)       | 5.66 (5.53–5.94)       | 8.55 (8.39–8.74)       | 26.2 (26.0–26.3)       | ×2.9        |
| Promise chain, `.then` × 100 000                     | 16.9 (16.8–17.1)       | 27.5 (26.3–28.0)       | 4.83 (4.37–5.02)       | 58.0 (57.7–58.2)       | ×3.4        |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 060 (1 059–1 061)    | 2 064 (2 062–2 065)    | 1 059 (1 059–1 060)    | 1 063 (1 063–1 064)    | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 5.60 (5.59–5.62)       | 6.05 (5.96–7.30)       | 5.55 (5.39–7.26)       | 18.0 (17.8–18.1)       | ×3.2        |
| `JSON.parse`, 2.9 MB                                 | 16.6 (16.5–16.7)       | 14.5 (14.2–15.4)       | 9.22 (8.91–9.53)       | 20.7 (20.3–20.9)       | ≈×1.3       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 3.70 (3.68–3.72)       | 7.06 (6.97–7.48)       | 2.51 (2.43–2.81)       | 18.9 (18.9–19.1)       | ×5.1        |
| `readFileSync` of the same file                      | 7.81 (7.63–7.87)       | 15.8 (15.3–17.4)       | 3.86 (3.73–4.54)       | 24.3 (24.2–24.6)       | ×3.1        |
| `Float64Array`: fill, sum, map, 1M                   | 8.09 (8.05–11.3)       | 9.68 (9.21–9.90)       | 11.8 (11.6–12.2)       | 16.4 (16.4–16.6)       | ×2.0        |
| Call `add(a, b)` × 10N                               | 4.74 (4.64–4.77)       | 3.50 (3.02–4.20)       | 4.45 (4.35–4.53)       | 14.3 (14.3–14.4)       | ×3.0        |
| Create and call N closures                           | 13.9 (13.6–14.1)       | 12.0 (10.9–12.4)       | 8.35 (8.23–8.90)       | 46.9 (46.7–47.0)       | ×3.4        |
| `call` + `apply` × 4N                                | 4.53 (4.20–4.81)       | 7.30 (6.47–7.74)       | 3.17 (3.11–3.47)       | 25.8 (25.6–25.9)       | ×5.7        |
| Method through an inheritance chain                  | 1.17 (1.16–1.31)       | 1.70 (1.54–1.85)       | 3.53 (3.22–4.08)       | 19.0 (19.0–19.3)       | ×16         |
| Polymorphic call, 3 classes                          | 2.34 (2.29–2.42)       | 4.16 (3.46–5.57)       | 6.35 (6.18–6.89)       | 25.3 (25.3–25.5)       | ×11         |
| `new Square(i)` × N                                  | 9.60 (9.49–9.92)       | 5.24 (4.46–5.61)       | 4.70 (4.07–4.83)       | 18.0 (17.9–18.0)       | ×1.9        |
| Long-string equality                                 | 0.616 (0.609–3.65)     | 0.206 (0.198–0.210)    | 0.308 (0.285–0.332)    | 0.664 (0.655–0.675)    | ≈×1.1       |
| Substring search                                     | 0.0632 (0.0630–0.0637) | 0.0821 (0.0783–0.0867) | 0.0365 (0.0360–0.0485) | 0.143 (0.143–0.143)    | ×2.3        |
| `split`/`replaceAll`                                 | 0.198 (0.195–0.204)    | 0.207 (0.200–0.221)    | 0.174 (0.171–0.182)    | 0.295 (0.292–0.301)    | ≈×1.5       |
| Long `Map` keys                                      | 1.98 (1.97–2.05)       | 2.09 (2.01–2.30)       | 2.51 (2.48–2.53)       | 5.06 (5.03–5.07)       | ×2.5        |
| Global `match` with alternations over a log          | 0.343 (0.337–0.350)    | 2.04 (1.82–2.28)       | 0.289 (0.277–0.315)    | 2.69 (2.68–2.72)       | ×7.8        |
| `replaceAll`/`replace`/`split` with many matches     | 7.58 (7.20–7.69)       | 7.01 (6.67–7.91)       | 6.29 (6.15–6.54)       | 70.6 (70.6–70.8)       | ×9.3        |
| Typed array `fill`                                   | 0.239 (0.237–0.242)    | 0.235 (0.234–0.236)    | 0.336 (0.332–0.390)    | 0.338 (0.337–0.348)    | ≈×1.4       |
| Typed array `copyWithin`/`set`                       | 0.774 (0.761–0.795)    | 0.805 (0.783–0.904)    | 0.853 (0.804–0.938)    | 1.22 (1.22–1.23)       | ×1.6        |
| Typed array searches                                 | 1.80 (1.79–1.82)       | 2.09 (2.01–2.31)       | 0.690 (0.676–0.858)    | 1.90 (1.85–1.98)       | ≈×1.1       |
| Typed array loops                                    | 5.07 (5.04–5.29)       | 2.85 (1.86–3.43)       | 1.85 (1.75–1.91)       | 1.19 (1.18–1.20)       | ×0.2        |
| `sort()` of N log lines                              | 1.79 (1.77–1.81)       | 1.46 (1.43–1.95)       | 1.13 (1.12–1.32)       | 2.22 (2.22–2.23)       | ≈×1.2       |
| `sort` of N log lines with a comparator              | 1.29 (1.26–1.37)       | 1.64 (1.51–1.89)       | 1.36 (1.32–1.66)       | 2.54 (2.54–2.58)       | ×2.0        |
| `toSorted()` of N log lines                          | 0.916 (0.903–0.929)    | 1.17 (1.02–1.36)       | 0.615 (0.607–0.752)    | 3.87 (3.86–3.90)       | ×4.2        |
| `sort()` of N numbers (as strings)                   | 0.595 (0.590–0.599)    | 0.727 (0.706–1.04)     | 0.314 (0.297–0.327)    | 2.96 (2.95–2.97)       | ×5.0        |
| `sort((a, b) => a - b)` of N numbers                 | 0.460 (0.438–0.539)    | 0.654 (0.631–0.716)    | 0.464 (0.453–0.484)    | 1.63 (1.62–1.64)       | ×3.5        |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS (median, MB):

| Script            | Node, s                | Deno, s                | Bun, s                 | Nona, s                   | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ---------------------- | ------------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.0544 (0.0539–0.0550) | 0.0617 (0.0591–0.0671) | 0.0344 (0.0339–0.0349) | 0.0834 (0.0833–0.0838)    | 64.7         | 58.3         | 36.5        | 35.7         | ×1.5        |
| `06_objects`      | 0.0530 (0.0526–0.0542) | 0.0573 (0.0563–0.0591) | 0.0290 (0.0285–0.0297) | 0.0537 (0.0536–0.0539)    | 81.2         | 71.0         | 51.2        | 49.3         | ≈×1.0       |
| `07_strings`      | 0.0268 (0.0267–0.0270) | 0.0274 (0.0270–0.0288) | 0.0110 (0.0104–0.0117) | 0.0244 (0.0241–0.0245)    | 58.2         | 48.9         | 30.9        | 13.6         | ≈×0.9       |
| `08_numeric`      | 0.0515 (0.0509–0.0517) | 0.0561 (0.0533–0.0596) | 0.0353 (0.0336–0.0367) | 0.134 (0.134–0.134)       | 57.8         | 50.2         | 32.8        | 10.4         | ×2.6        |
| `09_gc`           | 0.0296 (0.0277–0.0299) | 0.0294 (0.0288–0.0311) | 0.0158 (0.0155–0.0162) | 0.0309 (0.0307–0.0311)    | 56.4         | 49.4         | 36.7        | 12.6         | ≈×1.0       |
| `10_async`        | 1.10 (1.10–1.10)       | 2.12 (2.12–2.12)       | 1.07 (1.07–1.07)       | 1.14 (1.14–1.14)          | 74.3         | 78.2         | 33.7        | 77.0         | ≈×1.0       |
| `11_json`         | 0.0542 (0.0539–0.0546) | 0.0556 (0.0534–0.0581) | 0.0266 (0.0261–0.0280) | 0.0631 (0.0620–0.0637)    | 80.3         | 68.7         | 46.2        | 58.4         | ≈×1.2       |
| `12_fs`           | 0.0352 (0.0350–0.0356) | 0.0545 (0.0536–0.0567) | 0.0156 (0.0153–0.0172) | 0.0513 (0.0510–0.0514)    | 70.6         | 78.2         | 33.7        | 53.1         | ≈×1.5       |
| `13_typed`        | 0.0328 (0.0310–0.0331) | 0.0341 (0.0333–0.0351) | 0.0195 (0.0187–0.0201) | 0.0215 (0.0215–0.0217)    | 70.8         | 64.5         | 42.6        | 20.6         | ×0.7        |
| `14_calls`        | 0.0471 (0.0467–0.0481) | 0.0498 (0.0490–0.0516) | 0.0241 (0.0230–0.0261) | 0.104 (0.104–0.105)       | 76.5         | 68.7         | 39.3        | 104          | ×2.2        |
| `15_classes`      | 0.0359 (0.0349–0.0363) | 0.0363 (0.0357–0.0373) | 0.0219 (0.0206–0.0231) | 0.0690 (0.0688–0.0695)    | 64.0         | 53.0         | 37.4        | 26.3         | ×1.9        |
| `16_string_scan`  | 0.0436 (0.0418–0.0441) | 0.0464 (0.0452–0.0476) | 0.0231 (0.0224–0.0237) | 0.0999 (0.0997–0.100)     | 74.9         | 66.5         | 43.7        | 52.3         | ×2.3        |
| `17_typed_arrays` | 0.0299 (0.0294–0.0305) | 0.0331 (0.0313–0.0343) | 0.0122 (0.0118–0.0127) | 0.00970 (0.00960–0.00977) | 59.1         | 52.1         | 29.5        | 7.84         | ×0.3        |
| `18_sort`         | 0.0294 (0.0277–0.0296) | 0.0340 (0.0315–0.0341) | 0.0118 (0.0115–0.0125) | 0.0199 (0.0199–0.0200)    | 56.8         | 47.3         | 26.6        | 12.6         | ≈×0.7       |

### Real programs

`node bench/report.mjs --suite real --runs 10 --runtimes node,deno,bun,nona`: median (IQR) of 10 runs, ms (libraries from `node bench/real/fetch.mjs`).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 45.0 (44.4–45.7) | 45.2 (44.8–46.5) | 47.0 (46.6–47.9) | 354 (353–356)          | ×7.9        |
| acorn: 10 more parses                                 | 147 (145–148)    | 125 (123–126)    | 156 (153–163)    | 2 397 (2 393–2 400)    | ×16         |
| JSON: `stringify` 100 000 records (20 MB)             | 88.4 (87.8–88.7) | 93.2 (92.7–93.5) | 54.6 (54.3–55.4) | 244 (243–248)          | ×2.8        |
| JSON: read the 20 MB file                             | 30.0 (29.7–30.4) | 56.7 (56.1–57.3) | 12.7 (12.6–12.9) | 68.4 (66.5–68.6)       | ×2.3        |
| JSON: `parse` 20 MB                                   | 108 (107–110)    | 110 (107–111)    | 59.3 (58.0–63.9) | 258 (256–259)          | ×2.4        |
| JSON: `stringify(…, null, 2)`                         | 127 (126–128)    | 133 (133–135)    | 67.3 (66.6–68.1) | 230 (227–231)          | ×1.8        |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 35.5 (35.1–35.9) | —                | 40.8 (39.4–42.1) | 294 (290–296)          | ×8.3        |
| lodash: chunk/sumBy/countBy/pick                      | 36.2 (36.0–36.4) | —                | 30.6 (30.3–31.1) | 1 084 (1 082–1 093)    | ×30         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 54.2 (53.2–54.8) | —                | 59.4 (57.4–60.3) | 17 260 (17 213–17 430) | ×318        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 45.4 (45.3–45.9) | —                | 57.0 (56.4–58.1) | 366 (363–369)          | ×8.1        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 2.36 (2.33–2.40) | 3.67 (3.65–3.70) | 3.79 (3.63–3.98) | 34.0 (33.9–34.4)       | ×14         |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 13.3 (13.2–13.4) | 4.23 (4.20–4.26) | 10.5 (10.4–10.8) | 12.2 (12.0–12.2)       | ≈×0.9       |
| log-scan: capturing `exec` loop over 200 000 lines    | 24.0 (24.0–24.1) | 14.2 (13.8–14.3) | 15.0 (14.6–15.4) | 538 (537–539)          | ×22         |
| log-scan: `split` + `indexOf`/`includes` filters      | 13.8 (13.5–14.4) | 23.8 (23.2–24.3) | 16.8 (16.1–17.4) | 53.4 (53.2–53.6)       | ×3.9        |
| log-scan: default `sort` of 50 000 strings (#388)     | 16.3 (16.1–16.4) | 16.6 (16.5–16.9) | 13.8 (13.7–13.9) | 31.2 (30.9–31.6)       | ×1.9        |
| log-scan: `slice` keys into a `Map`                   | 17.8 (17.2–17.9) | 12.3 (12.3–12.5) | 15.0 (15.0–15.2) | 28.1 (27.9–28.7)       | ×1.6        |
| marked 12.0.2: first render                           | 24.0 (23.6–24.4) | 20.5 (19.7–21.7) | 13.6 (12.8–14.3) | 344 (343–345)          | ×14         |
| marked: 5 more renders                                | 23.7 (23.0–24.1) | 23.2 (22.8–23.6) | 28.4 (27.3–29.0) | 1 658 (1 649–1 672)    | ×70         |
| Prettier 3.6.2: first format of 2 000 lines           | 161 (161–167)    | 165 (162–167)    | 201 (199–239)    | 814 (809–817)          | ×5.0        |
| Prettier: 3 more formats                              | 280 (276–288)    | 292 (285–295)    | 325 (323–384)    | 2 237 (2 222–2 313)    | ×8.0        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.230 (0.226–0.231)    | 0.212 (0.210–0.217)    | 0.219 (0.216–0.226)    | 2.79 (2.78–2.79)    | 129          | 124          | 96.8        | 95.7         | ×12         |
| `json-big` | 0.635 (0.611–0.648)    | 0.656 (0.633–0.665)    | 0.299 (0.297–0.303)    | 1.97 (1.95–1.98)    | 446          | 408          | 369         | 769          | ×3.1        |
| `lodash`   | 0.241 (0.240–0.243)    | —                      | 0.236 (0.234–0.239)    | 19.1 (19.1–19.3)    | 139          | —            | 133         | 221          | ×79         |
| `log-scan` | 0.226 (0.225–0.229)    | 0.257 (0.255–0.260)    | 0.139 (0.137–0.140)    | 0.947 (0.946–0.950) | 232          | 214          | 149         | 245          | ×4.2        |
| `marked`   | 0.0745 (0.0736–0.0756) | 0.0720 (0.0716–0.0732) | 0.0519 (0.0512–0.0530) | 2.02 (2.01–2.04)    | 71.7         | 62.5         | 52.7        | 38.9         | ×27         |
| `prettier` | 0.498 (0.492–0.514)    | 0.509 (0.496–0.516)    | 0.560 (0.555–0.657)    | 3.10 (3.07–3.16)    | 208          | 198          | 171         | 178          | ×6.2        |

**Failures:**

- lodash on deno: 1 run(s) failed: error: Uncaught SyntaxError: The requested module './vendor/lodash/lodash.js' does not provide an export named 'default'

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10 --runtimes node,deno,bun,nona`: the 14 benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) (revision in `bench/awfy/fetch.mjs`) with the suite's standard inner-iteration counts, 10 timed iterations in one process per runtime. "First" is iteration 1 (cold: a JIT is still compiling), "steady" the median of iterations 4–10. Every iteration verified its result.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 56.1           | 57.6           | 64.5          | 285            | 13.0            | 12.5            | 23.2           | 280             | ×22                | ×5.1              |
| Richards (100)               | 65.3           | 72.2           | 69.3          | 1 265          | 56.6            | 56.1            | 53.1           | 1 249           | ×22                | ×19               |
| Json (100)                   | 35.7           | 39.8           | 55.2          | 369            | 22.6            | 23.0            | 18.2           | 365             | ×16                | ×10               |
| CD (250)                     | 71.7           | 74.1           | 79.1          | 582            | 38.1            | 37.9            | 45.6           | 579             | ×15                | ×8.1              |
| Havlak (1500)                | 122            | 115            | 152           | 2 586          | 59.1            | 57.7            | 98.9           | 2 594           | ×44                | ×21               |
| Bounce (1500)                | 26.6           | 22.8           | 23.6          | 503            | 14.5            | 14.3            | 15.1           | 499             | ×35                | ×19               |
| List (1500)                  | 25.6           | 24.4           | 23.3          | 227            | 20.3            | 20.3            | 17.4           | 224             | ×11                | ×8.9              |
| Mandelbrot (500)             | 32.9           | 30.3           | 29.3          | 87.2           | 26.6            | 26.6            | 26.7           | 87.1            | ×3.3               | ×2.6              |
| NBody (250000)               | 18.9           | 16.3           | 27.7          | 639            | 12.2            | 12.2            | 18.0           | 368             | ×30                | ×34               |
| Permute (1000)               | 30.3           | 34.1           | 29.6          | 372            | 28.5            | 28.4            | 25.5           | 372             | ×13                | ×12               |
| Queens (1000)                | 24.3           | 30.2           | 19.5          | 303            | 18.3            | 18.3            | 12.7           | 296             | ×16                | ×12               |
| Sieve (3000)                 | 47.1           | 40.0           | 37.3          | 367            | 38.4            | 32.3            | 28.3           | 365             | ×9.5               | ×7.8              |
| Storage (1000)               | 51.5           | 46.7           | 55.4          | 709            | 33.4            | 32.7            | 48.4           | 706             | ×21                | ×14               |
| Towers (600)                 | 27.9           | 29.3           | 30.7          | 348            | 26.2            | 26.2            | 19.3           | 343             | ×13                | ×12               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona):

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 56.1   | 31.0   | 27.7   | 21.4   | 11.4   | 14.0   | 285    | 281    | 283    | 280    | 272    | 282    |
| Richards  | 65.3   | 56.9   | 56.7   | 56.6   | 56.8   | 56.8   | 1 265  | 1 242  | 1 240  | 1 302  | 1 243  | 1 246  |
| Json      | 35.7   | 23.8   | 23.3   | 26.9   | 22.6   | 22.7   | 369    | 364    | 364    | 365    | 365    | 365    |
| Havlak    | 122    | 65.4   | 63.4   | 64.9   | 60.1   | 59.1   | 2 586  | 2 580  | 2 633  | 2 599  | 2 574  | 2 569  |
| NBody     | 18.9   | 13.6   | 12.4   | 12.7   | 12.1   | 12.2   | 639    | 368    | 380    | 367    | 379    | 368    |

The suite compiles to one 9.55 MB executable in 4.58 s.

### Benchmarks Game

`node bench/report.mjs --suite game --runs 10 --runtimes node,deno,bun,nona`: the nine programs in `bench/game/`, written after the problem descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/) (single-threaded; sizes reduced from the game's), whole-process wall time including start-up as the game reports it, median (IQR) of 10 runs, s, and peak RSS, MB. The outputs of all runtimes were compared byte for byte.

| Program (size)                           | Node, s                | Deno, s                | Bun, s                 | Nona, s             | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.244 (0.240–0.246)    | 0.201 (0.199–0.210)    | 0.133 (0.132–0.135)    | 0.902 (0.899–0.908) | 343          | 138          | 66.8        | 87.8         | ×3.7        |
| fannkuch-redux (N=10)                    | 0.215 (0.215–0.215)    | 0.229 (0.228–0.231)    | 0.186 (0.185–0.186)    | 1.24 (1.23–1.25)    | 53.7         | 50.3         | 30.5        | 5.32         | ×5.7        |
| fasta (N=1000000)                        | 0.214 (0.211–0.215)    | 0.223 (0.220–0.228)    | 0.206 (0.205–0.208)    | 0.565 (0.562–0.568) | 87.6         | 83.4         | 59.7        | 29.7         | ×2.6        |
| k-nucleotide (INPUT=fasta 250 000)       | 0.578 (0.576–0.583)    | 0.601 (0.600–0.602)    | 0.440 (0.435–0.441)    | 6.00 (5.95–6.02)    | 125          | 125          | 100         | 119          | ×10         |
| mandelbrot (N=2000)                      | 0.212 (0.211–0.212)    | 0.223 (0.218–0.224)    | 0.210 (0.210–0.211)    | 0.674 (0.674–0.680) | 55.9         | 54.3         | 32.9        | 8.84         | ×3.2        |
| n-body (N=1000000)                       | 0.0749 (0.0745–0.0765) | 0.0860 (0.0840–0.0903) | 0.0825 (0.0811–0.0867) | 2.63 (2.62–2.65)    | 56.0         | 53.2         | 29.8        | 12.9         | ×35         |
| spectral-norm (N=2000)                   | 0.700 (0.696–0.705)    | 0.644 (0.642–0.646)    | 0.203 (0.201–0.203)    | 3.14 (3.13–3.15)    | 55.5         | 53.4         | 27.1        | 5.54         | ×4.5        |
| reverse-complement (INPUT=fasta 250 000) | 0.0493 (0.0481–0.0510) | 0.0650 (0.0646–0.0689) | 0.0396 (0.0375–0.0398) | 0.677 (0.674–0.679) | 76.3         | 75.5         | 53.7        | 227          | ×14         |
| regex-redux (INPUT=fasta 250 000)        | 0.121 (0.120–0.122)    | 0.123 (0.120–0.125)    | 0.0406 (0.0404–0.0454) | 7.40 (7.35–7.41)    | 103          | 96.6         | 48.5        | 298          | ×61         |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions. Nona: exact counts from QEMU's execution trace (`scripts/profile-runtime.mjs`), with the routine families and single routines that executed most of them; Node.js: `valgrind --tool=callgrind` of the whole process. The ratio subtracts each runtime's hello-world start-up (first row). Small scales keep the traces bounded, so Node.js is still mostly in its interpreter and baseline compiler here; the ratios are upper bounds for its optimized code.

| Case                              | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: families                                                                    | Nona: top routines                                                                                                 |
| --------------------------------- | -------------- | -------------- | ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `01_hello` (SCALE 0.01)           | 114            | 1.15           | ×0.0                         | property access 36%, other runtime 41%, strings: hash 7%, allocation 5%           | `rt.hasProperty` 7%, `rt.lookupProperty` 7%, `rt.shapeLookup` 6%, `rt.findOwnProperty` 6%, `rt.propKeyHash` 6%     |
| `07_strings` (SCALE 0.01)         | 114            | 33.9           | ×61                          | RegExp engine (JS) 28%, other runtime 30%, property access 16%, allocation 3%     | `js.regexpVm.fn.43` 10%, `rt.elementGet` 9%, `js.regexpVm.fn.40` 8%, `rt.getPropertyCached` 3%, `rt.elementSet` 3% |
| `09_gc` (SCALE 0.01)              | 235            | 52.3           | ×0.4                         | compiled program 25%, allocation 13%, other runtime 31%, gc: sweep 8%             | `js.main` 25%, `rt.allocRaw` 7%, `rt.icGet` 7%, `rt.sweepChunk` 7%, `rt.getPropertyCached` 6%                      |
| `14_calls` (SCALE 0.01)           | 281            | 88.3           | ×0.5                         | compiled program 29%, property access 21%, other runtime 32%, allocation 5%       | `js.main` 27%, `rt.getPropertyCached` 13%, `rt.Math.round.fn.code` 10%, `rt.propIndexProbe` 4%, `rt.alloc` 4%      |
| `15_classes` (SCALE 0.01)         | 295            | 105            | ×0.6                         | compiled program 34%, property access 19%, other runtime 39%, calls 4%            | `js.main` 22%, `rt.getPropertyCached` 13%, `rt.icGet` 10%, `rt.icMethod` 8%, `js.fn.2` 7%                          |
| `awfy/awfy NBody` (SCALE 0.01)    | 284            | 144            | ≈×0.8                        | other runtime 51%, compiled program 17%, property access 19%, strings: compare 9% | `rt.shapeLookup` 19%, `js.fn.433` 15%, `rt.getPropertyCached` 10%, `rt.compareStrings` 9%, `rt.icGet` 9%           |
| `awfy/awfy Richards` (SCALE 0.01) | 487            | 336            | ≈×0.9                        | other runtime 52%, property access 13%, compiled program 21%, strings: compare 2% | `rt.shapeLookup` 24%, `rt.icGet` 15%, `rt.getPropertyCached` 10%, `js.fn.506` 6%, `rt.icMethod` 4%                 |
| `game/n-body N=1000` (SCALE 1)    | 159            | 61.1           | ≈×1.3                        | other runtime 50%, compiled program 16%, property access 20%, strings: compare 9% | `rt.shapeLookup` 18%, `js.fn.2` 16%, `rt.getPropertyCached` 9%, `rt.compareStrings` 9%, `rt.icGet` 7%              |

### Release HTTP server

Both generators use the same six cases, 1/32/256 connections, one two-second warm-up and five three-second measured runs per runtime and cell. Server and generator use different pinned CPUs. Raw output, errors and response preflights are retained; every cell must complete its protocol.

#### Dependency-free load generator

machine: Linux 7.0.0-1017-azure x86_64, 4 CPUs, AMD EPYC 9V45 96-Core Processor, governor n/a
node: v26.9.0; nona: a14e50d; generator: load; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 54.6k (54.2k–55.3k)             | 57.2k (55.4k–57.4k)          | ×1.05       | 0.027 / 0.025       | 90 / 18             |
| json      | 54.4k (53.8k–55.1k)             | 53.2k (52.8k–53.7k)          | ×0.98       | 0.027 / 0.026       | 93 / 18             |
| headers   | 47.6k (46.7k–47.9k)             | 50.9k (50.8k–51.1k)          | ×1.07       | 0.030 / 0.028       | 84 / 24             |
| close     | 14.1k (14.0k–14.1k)             | 14.1k (14.1k–14.1k)          | ×1.00       | 0.040 / 0.049       | 143 / 18            |
| upload16k | 38.0k (37.3k–39.3k)             | 35.7k (35.5k–36.0k)          | ×0.94       | 0.039 / 0.038       | 94 / 18             |
| big64k    | 34.8k (34.5k–35.0k)             | 43.4k (43.1k–43.6k)          | ×1.25       | 0.157 / 0.032       | 100 / 18            |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 85.6k (85.0k–86.0k)             | 102.9k (101.9k–103.0k)       | ×1.20       | 0.714 / 0.607       | 98 / 18             |
| json      | 82.5k (82.0k–82.9k)             | 90.2k (89.9k–90.5k)          | ×1.09       | 0.740 / 0.702       | 95 / 18             |
| headers   | 69.1k (68.9k–69.5k)             | 83.1k (82.6k–84.0k)          | ×1.20       | 0.877 / 0.768       | 91 / 24             |
| close     | 19.5k (19.3k–19.5k)             | 20.7k (20.6k–20.8k)          | ×1.06       | 5.587 / 1.043       | 150 / 18            |
| upload16k | 57.6k (56.7k–63.4k)             | 62.7k (62.6k–63.0k)          | ×1.09       | 1.065 / 0.887       | 112 / 18            |
| big64k    | 39.3k (38.9k–39.8k)             | 49.8k (49.1k–50.6k)          | ×1.26       | 1.518 / 1.267       | 147 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 82.5k (81.7k–83.3k)             | 101.4k (100.8k–101.7k)       | ×1.23       | 5.993 / 4.873       | 117 / 19            |
| json      | 82.0k (81.7k–82.1k)             | 88.6k (86.4k–89.3k)          | ×1.08       | 6.061 / 5.570       | 118 / 19            |
| headers   | 68.5k (68.1k–68.6k)             | 84.3k (84.0k–84.5k)          | ×1.23       | 3.964 / 5.874       | 113 / 26            |
| close     | 21.0k (20.7k–21.4k)             | 21.1k (21.1k–21.1k)          | ×1.01       | 7.045 / 7.055       | 154 / 19            |
| upload16k | 48.9k (47.4k–63.3k)             | 57.4k (56.6k–60.3k)          | ×1.17       | 14.228 / 8.468      | 195 / 19            |
| big64k    | 36.7k (35.5k–36.8k)             | 50.3k (49.8k–51.6k)          | ×1.37       | 7.252 / 9.796       | 166 / 19            |

#### wrk

machine: Linux 7.0.0-1017-azure x86_64, 4 CPUs, AMD EPYC 9V45 96-Core Processor, governor n/a
node: v26.9.0; nona: a14e50d; generator: wrk; server on CPU 0, client on CPU 1; 5 runs of 3 s per cell

##### 1 connection

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 35.5k (34.5k–35.8k)             | 36.1k (35.9k–36.1k)          | ×1.02       | 0.077 / 0.037       | 86 / 18             |
| json      | 35.2k (34.3k–35.4k)             | 34.8k (33.3k–35.0k)          | ×0.99       | 0.076 / 0.039       | 89 / 18             |
| headers   | 32.5k (31.3k–33.3k)             | 34.1k (34.1k–34.1k)          | ×1.05       | 0.073 / 0.04        | 82 / 24             |
| close     | 13.3k (13.0k–13.3k)             | 12.6k (12.5k–12.6k)          | ×0.95       | 0.052 / 0.059       | 140 / 18            |
| upload16k | 30.3k (27.7k–30.4k)             | 30.9k (30.8k–31.0k)          | ×1.02       | 0.161 / 0.201       | 89 / 18             |
| big64k    | 19.3k (18.9k–19.7k)             | 22.0k (21.7k–22.0k)          | ×1.14       | 0.152 / 0.056       | 92 / 18             |

##### 32 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 81.1k (79.6k–81.9k)             | 101.0k (98.3k–101.4k)        | ×1.24       | 0.754 / 0.613       | 96 / 18             |
| json      | 78.3k (77.5k–78.7k)             | 83.6k (83.2k–84.2k)          | ×1.07       | 0.784 / 0.738       | 98 / 18             |
| headers   | 62.5k (61.8k–62.9k)             | 78.8k (78.6k–79.2k)          | ×1.26       | 0.98 / 0.784        | 92 / 24             |
| close     | 18.6k (18.6k–18.7k)             | 19.5k (19.4k–19.5k)          | ×1.04       | 4.23 / 1.25         | 151 / 18            |
| upload16k | 65.0k (64.0k–66.9k)             | 60.4k (60.1k–60.5k)          | ×0.93       | 0.95 / 0.98         | 110 / 18            |
| big64k    | 39.1k (38.2k–39.2k)             | 41.3k (41.2k–41.4k)          | ×1.06       | 0.93 / 0.795        | 147 / 18            |

##### 256 connections

| Case      | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 77.9k (76.9k–78.1k)             | 100.6k (99.0k–100.9k)        | ×1.29       | 4.15 / 2.85         | 114 / 19            |
| json      | 77.4k (76.2k–77.7k)             | 82.6k (81.6k–83.0k)          | ×1.07       | 3.57 / 3.47         | 115 / 19            |
| headers   | 61.5k (61.0k–61.8k)             | 77.7k (77.7k–78.5k)          | ×1.26       | 4.80 / 3.74         | 112 / 26            |
| close     | 19.3k (18.9k–19.4k)             | 19.4k (19.2k–19.5k)          | ×1.01       | 9.59 / 9.91         | 149 / 19            |
| upload16k | 54.5k (51.4k–55.8k)             | 59.0k (57.0k–59.6k)          | ×1.08       | 12.30 / 4.60        | 194 / 19            |
| big64k    | 38.3k (37.6k–38.5k)             | 41.3k (41.2k–41.5k)          | ×1.08       | 10.08 / 6.16        | 160 / 19            |

## Current release (v0.18.0) against Node.js, Deno and Bun

_Superseded by [the v0.34.0 measurement](#current-release-v0340-against-nodejs-deno-and-bun); the original dates and results below are historical._

Measured on 2026-10-18/19 at `main` 453418c1 (v0.18.0 plus the merged #356, #357
and #361 work) on a Linux x86-64 cloud VM (Intel Xeon 2.80 GHz, 2 vCPU, 7.8 GB
RAM, kernel 6.18, no cpufreq governor exposed) with Node.js 22.22.0, Deno 2.9.6,
Bun 1.4.2, hyperfine 1.19.0, valgrind 3.22.0 and QEMU 8.2.2. The VM was shared
with other jobs: differences of about ×1.5 or less are within its noise and are
marked ≈ in the tables; every table shows the median and the interquartile
range (IQR) of its runs so that the spread is visible. Every case printed the
same result on all four runtimes (the `check` values and, for whole programs,
the md5 of stdout); no mismatch was found. `node bench/report.mjs` regenerates
every table ([method](#method) below, options in [`bench/README.md`](bench/README.md)).
Only Linux x64 could be measured here: Windows x64, arm64 and macOS numbers
are still to be taken on the owner's machines.

### Summary

The geometric mean of the Nona/Node ratio of the median times, per category
(a ratio below 1 is a Nona win; cases within ×1.5 either way count as noise):

| Category                                                              | Cases | Geomean Nona / Node | Nona faster (>×1.5) | Within noise | Node faster (>×1.5) |
| --------------------------------------------------------------------- | ----- | ------------------- | ------------------- | ------------ | ------------------- |
| Start-up and memory (hello world, lodash loaded, ten corpus programs) | 12    | **×0.1**            | 12                  | 0            | 0                   |
| Compute (calls, numbers, typed arrays)                                | 16    | ×2.1                | 2                   | 4            | 10                  |
| Allocation, objects and collections                                   | 10    | ×2.4                | 0                   | 1            | 9                   |
| Strings, RegExp and JSON                                              | 20    | ×4.5                | 0                   | 6            | 14                  |
| I/O and the event loop                                                | 5     | ×2.8                | 0                   | 2            | 3                   |
| Real programs (acorn, marked, lodash, Prettier)                       | 9     | ×11                 | 0                   | 0            | 9                   |
| Are-We-Fast-Yet, steady state (14 benchmarks)                         | 14    | ×13                 | 0                   | 0            | 14                  |
| Benchmarks Game, whole process (9 programs)                           | 9     | ×11                 | 0                   | 0            | 9                   |

Over the 83 timed cases that are not start-up, the geometric mean is ×5.1.
Peak memory is 1–15 MB for Nona's small programs against 45–60 MB for Node.js,
but allocation-heavy programs (`json-big`, `reverse-complement`,
`regex-redux`) use 1.5–3× more memory under Nona than under Node.js. HTTP
throughput is at Node's level (below).

In one sentence: Nona wins by an order of magnitude wherever a program is
short — start-up, memory, size — and loses by ×2–×4 on simple loops and
collections, by ×10–×30 on the object-oriented workloads of Are-We-Fast-Yet
and on real libraries, and by ×60–×350 wherever the RegExp engine is on the
hot path. The [analysis](#where-nona-stands) names the causes.

### Start-up, executable size, build time, memory

Hello world: start-up is the median (IQR) of 30 runs after 5 warm-ups with
hyperfine (`-N`, no shell); peak RSS from GNU time, median of 5 runs; build
time with the on-disk runtime cache warm (a cold build also compiles the
runtime and preludes once, about 3 s).

| How the program runs       | Start-up, ms     | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ---------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 1.31 (1.19–1.36) | 1.07           | 0.530    | 1.05         |
| Bun, `bun build --compile` | 4.74 (4.61–5.01) | 77.5           | 0.199    | 14.5         |
| Bun, `bun x.js`            | 5.31 (4.83–6.19) | (the runtime)  | —        | 13.8         |
| Deno, `deno run x.js`      | 17.5 (17.0–18.9) | (the runtime)  | —        | 28.5         |
| Node, `node x.js`          | 38.0 (36.0–45.1) | (the runtime)  | —        | 44.6         |

A mid-size program: lodash 4.17.21 (17 000 lines) loaded and one function
called ([`bench/startup/lodash-hello.mjs`](bench/startup/lodash-hello.mjs)).
Nona links everything lodash can reach, so the executable grows to 16 MB and
the build takes 11 s; Deno fails because it does not give a default export to a
CommonJS `.js` file without a `"type"` in its package.json.

| How the program runs       | Start-up, ms     | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ---------------- | -------------- | -------- | ------------ |
| Nona, compiled ELF         | 15.3 (14.7–16.3) | 15.9           | 11.1     | 18.9         |
| Bun, `bun build --compile` | 19.9 (17.2–25.2) | 77.7           | 0.207    | 32.5         |
| Bun, `bun x.js`            | 23.6 (21.9–26.0) | (the runtime)  | —        | 35.7         |
| Deno, `deno run x.js`      | fails (see note) | (the runtime)  | —        | —            |
| Node, `node x.js`          | 79.9 (76.6–86.1) | (the runtime)  | —        | 56.9         |

`deno compile` and Node SEA were not measured (the v0.7.0 table below has
both: 104 MB and 124 MB).

Ten programs of the [program corpus](programs/README.md) (complete small
applications), whole-process wall time, median (IQR) of 10 runs, ms; stdout
compared between runtimes:

| Program                   | Node, ms         | Deno, ms         | Bun, ms          | Nona, ms         | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `001-insertion-sort`      | 45.8 (44.4–51.5) | 22.6 (22.0–26.4) | 9.30 (9.10–9.52) | 4.25 (4.13–4.70) | 44.6         | 29.0         | 16.1        | 1.11         | ×0.1        |
| `002-binary-search`       | 51.5 (46.6–59.5) | 24.6 (22.2–26.5) | 12.4 (12.0–12.7) | 4.90 (4.35–5.33) | 44.6         | 29.1         | 16.0        | 1.11         | ×0.1        |
| `003-prime-sieve`         | 55.5 (49.1–61.0) | 27.9 (23.3–31.0) | 10.6 (9.82–11.8) | 4.30 (3.85–4.67) | 44.6         | 29.8         | 16.1        | 1.11         | ×0.1        |
| `004-closure-accounts`    | 45.3 (44.5–47.1) | 24.8 (23.0–26.1) | 9.05 (8.80–9.27) | 3.75 (3.60–3.88) | 44.6         | 29.3         | 17.4        | 1.19         | ×0.1        |
| `005-expression-parser`   | 43.7 (41.7–46.7) | 24.8 (21.9–27.4) | 9.60 (9.20–12.1) | 5.30 (4.88–5.50) | 44.6         | 30.0         | 17.6        | 1.18         | ×0.1        |
| `006-tree-traversal`      | 48.3 (45.2–52.2) | 25.7 (23.8–29.9) | 12.3 (11.3–13.4) | 5.05 (5.00–5.40) | 44.6         | 29.6         | 19.6        | 1.30         | ×0.1        |
| `007-shortest-path`       | 47.4 (46.4–48.3) | 23.4 (22.7–25.0) | 10.7 (10.1–11.4) | 5.50 (5.13–5.78) | 44.6         | 29.7         | 17.1        | 1.30         | ×0.1        |
| `008-matrix-multiply`     | 50.5 (46.4–57.8) | 23.4 (23.2–26.3) | 10.1 (9.90–10.4) | 4.90 (4.25–5.40) | 44.6         | 29.6         | 17.5        | 1.59         | ×0.1        |
| `009-run-length-encoding` | 48.2 (46.5–50.7) | 27.7 (24.8–30.8) | 9.95 (9.68–10.7) | 4.80 (4.53–5.65) | 44.6         | 30.3         | 18.5        | 1.30         | ×0.1        |
| `010-exception-cleanup`   | 58.8 (56.6–61.1) | 30.8 (30.1–31.1) | 11.1 (11.0–12.0) | 5.30 (4.67–6.05) | 44.6         | 29.4         | 17.6        | 1.23         | ×0.1        |

### Micro-benchmarks

`node bench/report.mjs --suite micro --scale 0.1 --runs 10`: median (IQR) of
10 runs, ms, one process per run after one untimed warm-up run. `--scale 0.1`
is the N = 100 000 of the array, object, call and class rows.

| Operation                                            | Node                | Deno                | Bun                    | Nona                | Nona / Node |
| ---------------------------------------------------- | ------------------- | ------------------- | ---------------------- | ------------------- | ----------- |
| `push` × N                                           | 4.63 (4.47–5.44)    | 4.43 (3.85–4.95)    | 3.12 (3.00–3.81)       | 4.56 (4.47–4.65)    | ≈×1.0       |
| `Array.from({length: N})`                            | 6.13 (5.67–8.55)    | 5.98 (5.76–7.68)    | 3.09 (2.94–3.36)       | 31.4 (31.0–31.6)    | ×5.1        |
| `new Array(N)` + fill                                | 1.85 (1.62–2.41)    | 1.20 (1.04–1.27)    | 1.54 (1.30–1.90)       | 2.79 (2.75–2.84)    | ×1.5        |
| Sum with a `for` loop                                | 2.15 (1.64–2.38)    | 1.44 (1.30–1.75)    | 0.680 (0.671–0.698)    | 0.861 (0.844–0.884) | ×0.4        |
| `map` → `filter` → `reduce`                          | 4.45 (4.29–5.42)    | 4.35 (3.86–4.81)    | 3.86 (3.54–4.09)       | 10.6 (10.5–11.0)    | ×2.4        |
| `sort` N numbers with a comparator                   | 58.3 (58.2–59.3)    | 47.0 (44.2–57.9)    | 34.2 (33.6–35.7)       | 104 (101–120)       | ×1.8        |
| Create N objects `{id, x, y, name}`                  | 13.8 (13.1–14.6)    | 11.9 (10.4–14.1)    | 9.51 (8.83–12.2)       | 23.3 (21.7–26.8)    | ×1.7        |
| Read 3 properties × N                                | 7.35 (6.37–8.09)    | 7.72 (6.95–8.88)    | 1.31 (1.16–1.77)       | 3.03 (2.79–3.72)    | ×0.4        |
| `Map.set` × N                                        | 14.3 (14.1–14.9)    | 14.5 (12.3–16.7)    | 17.7 (15.3–19.5)       | 35.3 (32.2–43.0)    | ×2.5        |
| `Map.get` × N                                        | 5.27 (5.03–5.56)    | 6.65 (4.73–7.14)    | 4.52 (3.88–8.79)       | 17.2 (14.7–19.2)    | ×3.3        |
| `Set.add` + `Set.has` × N                            | 12.5 (12.2–13.1)    | 11.1 (10.5–13.1)    | 13.7 (13.3–16.6)       | 35.8 (33.3–38.0)    | ×2.9        |
| `s += "abc" + i` × 20 000                            | 6.69 (5.56–8.05)    | 3.93 (3.76–5.48)    | 5.02 (4.44–5.55)       | 4.83 (4.71–5.49)    | ≈×0.7       |
| `split("1")` + `join("-")`                           | 2.17 (1.80–2.29)    | 2.84 (2.56–3.76)    | 3.89 (3.44–5.35)       | 6.54 (6.23–6.98)    | ×3.0        |
| `indexOf` in a loop                                  | 0.193 (0.189–0.215) | 0.248 (0.205–0.321) | 0.106 (0.0951–0.138)   | 0.226 (0.222–0.282) | ≈×1.2       |
| `/abc(\d{3})-/g.exec` in a loop                      | 0.285 (0.268–0.331) | 0.324 (0.274–0.435) | 0.277 (0.243–0.326)    | 33.2 (31.9–40.0)    | ×117        |
| `fib(32)` recursive                                  | 45.0 (27.8–56.7)    | 26.6 (25.8–27.9)    | 19.3 (18.4–24.1)       | 89.6 (88.2–106)     | ×2.0        |
| 200×200 matrix multiply                              | 46.1 (35.8–53.3)    | 38.1 (31.9–42.2)    | 39.1 (35.1–44.9)       | 176 (166–210)       | ×3.8        |
| BigInt factorial 3000!                               | 0.242 (0.200–0.252) | 0.322 (0.203–0.402) | 0.502 (0.369–0.584)    | 0.888 (0.887–0.955) | ×3.7        |
| 5M short-lived objects                               | 16.1 (15.5–17.9)    | 14.0 (13.4–14.9)    | 21.0 (19.4–22.5)       | 68.3 (67.3–79.1)    | ×4.2        |
| Promise chain, `.then` × 100 000                     | 32.2 (30.2–41.1)    | 40.6 (38.5–41.6)    | 18.2 (16.5–19.7)       | 322 (309–348)       | ×10.0       |
| 10 000 sequential `setTimeout(fn, 0)`                | 1 125 (1 120–1 128) | 2 155 (2 149–2 158) | 1 130 (1 128–1 137)    | 1 145 (1 142–1 147) | ≈×1.0       |
| `JSON.stringify`, 30 000 objects                     | 21.4 (18.6–32.9)    | 11.0 (10.3–16.6)    | 10.8 (10.4–12.6)       | 31.7 (31.1–32.2)    | ≈×1.5       |
| `JSON.parse`, 2.9 MB                                 | 39.4 (34.3–58.9)    | 32.0 (31.0–47.6)    | 23.9 (22.6–26.3)       | 32.9 (32.6–35.3)    | ≈×0.8       |
| `writeFileSync` × 10 of 1 MB chunks (SCALE × 100 MB) | 5.93 (5.77–6.08)    | 10.5 (10.3–10.7)    | 3.80 (3.47–4.14)       | 45.4 (44.4–47.6)    | ×7.6        |
| `readFileSync` of the same file                      | 23.9 (23.3–24.4)    | 23.9 (23.3–24.5)    | 6.73 (6.37–7.88)       | 48.5 (48.1–49.9)    | ×2.0        |
| `Float64Array`: fill, sum, map, 1M                   | 19.5 (17.5–23.1)    | 19.0 (14.9–22.5)    | 19.4 (18.5–20.0)       | 46.9 (45.6–49.2)    | ×2.4        |
| Call `add(a, b)` × 10N                               | 5.81 (4.92–7.06)    | 8.01 (5.93–10.2)    | 7.04 (6.74–7.77)       | 47.3 (46.5–51.0)    | ×8.1        |
| Create and call N closures                           | 24.6 (23.8–26.4)    | 19.9 (18.0–24.7)    | 23.4 (21.9–27.0)       | 78.9 (77.7–90.9)    | ×3.2        |
| `call` + `apply` × 4N                                | 11.8 (10.8–12.1)    | 12.3 (10.5–13.8)    | 6.71 (6.18–8.56)       | 75.9 (74.1–80.1)    | ×6.4        |
| Method through an inheritance chain                  | 5.51 (5.07–6.06)    | 4.85 (4.02–5.97)    | 5.41 (4.81–5.96)       | 34.6 (34.2–35.5)    | ×6.3        |
| Polymorphic call, 3 classes                          | 6.40 (5.69–7.34)    | 9.46 (7.27–11.7)    | 15.8 (15.2–18.5)       | 47.3 (46.5–48.1)    | ×7.4        |
| `new Square(i)` × N                                  | 16.1 (15.2–21.4)    | 9.56 (7.94–9.85)    | 15.5 (14.3–17.0)       | 35.6 (35.1–36.5)    | ×2.2        |
| Long-string equality                                 | 0.392 (0.361–0.542) | 0.549 (0.406–0.950) | 0.500 (0.472–0.520)    | 0.939 (0.909–0.969) | ×2.4        |
| Substring search                                     | 0.107 (0.102–0.137) | 0.125 (0.107–0.154) | 0.0775 (0.0765–0.0818) | 0.340 (0.312–0.350) | ×3.2        |
| `split`/`replaceAll`                                 | 0.307 (0.300–0.332) | 0.374 (0.332–0.479) | 0.257 (0.246–0.273)    | 0.599 (0.540–0.673) | ×2.0        |
| Long `Map` keys                                      | 4.53 (4.35–4.97)    | 4.66 (3.91–6.20)    | 4.95 (4.75–5.07)       | 14.7 (14.4–15.1)    | ×3.2        |
| Typed array `fill`                                   | 0.770 (0.713–0.999) | 0.673 (0.647–0.772) | 0.838 (0.783–0.977)    | 0.766 (0.747–0.783) | ≈×1.0       |
| Typed array `copyWithin`/`set`                       | 2.13 (2.01–2.95)    | 2.20 (2.15–2.41)    | 3.10 (2.95–3.93)       | 2.82 (2.80–2.84)    | ≈×1.3       |
| Typed array searches                                 | 5.24 (5.18–10.5)    | 3.70 (3.65–3.84)    | 2.76 (2.64–4.63)       | 4.23 (4.20–4.30)    | ≈×0.8       |
| Typed array loops                                    | 5.82 (5.05–6.96)    | 2.95 (2.79–3.08)    | 3.29 (3.01–4.05)       | 5.96 (5.88–6.01)    | ≈×1.0       |

Whole scripts, wall time including start-up (median and IQR, s) and peak RSS
(median, MB). The short scripts favour Nona, whose executables start in about
1 ms against 18–40 ms for Deno and Node.

| Script            | Node, s                | Deno, s                | Bun, s                 | Nona, s                | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ----------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `05_array`        | 0.126 (0.123–0.145)    | 0.108 (0.103–0.123)    | 0.0611 (0.0585–0.0683) | 0.171 (0.163–0.182)    | 62.8         | 52.2         | 40.2        | 33.7         | ≈×1.4       |
| `06_objects`      | 0.105 (0.103–0.106)    | 0.0963 (0.0885–0.110)  | 0.0653 (0.0572–0.0746) | 0.130 (0.127–0.144)    | 74.2         | 66.2         | 52.3        | 49.2         | ≈×1.2       |
| `07_strings`      | 0.0592 (0.0564–0.0717) | 0.0470 (0.0460–0.0639) | 0.0217 (0.0193–0.0285) | 0.0580 (0.0545–0.0641) | 53.4         | 43.3         | 36.2        | 12.8         | ≈×1.0       |
| `08_numeric`      | 0.150 (0.130–0.170)    | 0.105 (0.0996–0.112)   | 0.0695 (0.0651–0.0808) | 0.289 (0.269–0.333)    | 53.2         | 43.9         | 35.2        | 10.2         | ×1.9        |
| `09_gc`           | 0.0654 (0.0609–0.0725) | 0.0515 (0.0498–0.0538) | 0.0314 (0.0306–0.0333) | 0.0776 (0.0763–0.0895) | 51.8         | 44.0         | 32.6        | 12.4         | ≈×1.2       |
| `10_async`        | 1.22 (1.21–1.24)       | 2.24 (2.24–2.25)       | 1.16 (1.16–1.17)       | 1.50 (1.49–1.52)       | 68.8         | 73.3         | 37.0        | 121          | ≈×1.2       |
| `11_json`         | 0.159 (0.129–0.169)    | 0.119 (0.104–0.132)    | 0.0599 (0.0570–0.0617) | 0.104 (0.102–0.109)    | 71.5         | 62.2         | 51.5        | 57.8         | ×0.7        |
| `12_fs`           | 0.0813 (0.0791–0.0828) | 0.0852 (0.0834–0.0938) | 0.0282 (0.0267–0.0297) | 0.108 (0.106–0.110)    | 69.6         | 71.2         | 33.9        | 53.0         | ≈×1.3       |
| `13_typed`        | 0.0757 (0.0687–0.0822) | 0.0612 (0.0566–0.0643) | 0.0320 (0.0316–0.0326) | 0.0566 (0.0557–0.0595) | 66.9         | 59.7         | 47.2        | 20.4         | ≈×0.7       |
| `14_calls`        | 0.0977 (0.0909–0.111)  | 0.0856 (0.0779–0.0994) | 0.0498 (0.0473–0.0553) | 0.238 (0.227–0.252)    | 71.5         | 62.8         | 41.7        | 112          | ×2.4        |
| `15_classes`      | 0.0811 (0.0784–0.0909) | 0.0673 (0.0621–0.0734) | 0.0491 (0.0457–0.0512) | 0.130 (0.129–0.131)    | 58.8         | 47.6         | 40.8        | 26.1         | ×1.6        |
| `16_string_scan`  | 0.0557 (0.0549–0.0580) | 0.0585 (0.0537–0.0629) | 0.0207 (0.0203–0.0219) | 0.0299 (0.0295–0.0338) | 52.6         | 42.7         | 35.1        | 12.3         | ×0.5        |
| `17_typed_arrays` | 0.0750 (0.0691–0.0940) | 0.0530 (0.0523–0.0559) | 0.0269 (0.0257–0.0295) | 0.0268 (0.0266–0.0271) | 53.8         | 46.1         | 31.5        | 7.83         | ×0.4        |

### Real programs

`node bench/report.mjs --suite real --runs 5`: median (IQR) of 5 runs, ms
(libraries fetched by `node bench/real/fetch.mjs`, versions pinned there).
`log-scan` is the string/RegExp case of #387–#389 (a generated 11 MB log of
200 000 lines); `json-big` writes and reads a generated 20 MB JSON file. Deno
cannot import lodash's CommonJS file (see above).

| Operation                                             | Node             | Deno             | Bun              | Nona                   | Nona / Node |
| ----------------------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------------- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB           | 168 (162–172)    | 85.1 (83.2–87.7) | 111 (107–127)    | 796 (793–815)          | ×4.7        |
| acorn: 10 more parses                                 | 338 (321–344)    | 272 (262–279)    | 339 (331–362)    | 6 152 (6 026–6 302)    | ×18         |
| marked 12.0.2: first render                           | 32.7 (31.1–35.4) | 34.4 (33.5–38.7) | 28.8 (27.1–29.9) | 874 (811–895)          | ×27         |
| marked: 5 more renders                                | 96.8 (90.6–98.0) | 47.6 (45.1–47.7) | 59.9 (53.5–62.1) | 4 306 (4 128–4 308)    | ×45         |
| lodash 4.17.21: groupBy/sortBy/uniqBy, 50 000 records | 105 (101–106)    | —                | 108 (103–114)    | 771 (712–799)          | ×7.4        |
| lodash: chunk/sumBy/countBy/pick                      | 99.7 (99.6–110)  | —                | 70.3 (69.9–73.0) | 3 868 (3 850–4 048)    | ×39         |
| lodash: camelCase/kebabCase/capitalize × 150 000      | 135 (128–164)    | —                | 130 (125–134)    | 47 851 (47 418–48 734) | ×355        |
| lodash: cloneDeep/isEqual/merge, 10 000 records       | 156 (149–167)    | —                | 112 (108–126)    | 686 (681–709)          | ×4.4        |
| Prettier 3.6.2: first format of 2 000 lines           | 508 (470–514)    | 349 (326–364)    | 602 (535–602)    | 1 770 (1 690–1 859)    | ×3.5        |
| Prettier: 3 more formats                              | 851 (837–869)    | 573 (497–584)    | 782 (774–782)    | 5 067 (4 936–5 289)    | ×6.0        |
| log-scan: `match` with an alternation, 11 MB (#389)   | 6.72 (6.71–6.76) | 9.14 (8.90–9.52) | 5.29 (5.13–5.63) | 654 (653–656)          | ×97         |
| log-scan: `replaceAll`, 200 000 matches (#387)        | 176 (173–192)    | 13.1 (9.43–13.7) | 15.1 (15.0–20.9) | 612 (612–612)          | ×3.5        |
| log-scan: capturing `exec` loop over 200 000 lines    | 30.9 (29.8–31.0) | 30.3 (28.9–57.8) | 22.9 (22.7–25.4) | 1 969 (1 903–2 033)    | ×64         |
| log-scan: `split` + `indexOf`/`includes` filters      | 25.9 (25.3–26.3) | 44.5 (40.4–45.9) | 28.6 (28.3–28.7) | 71.8 (71.7–88.9)       | ×2.8        |
| log-scan: default `sort` of 50 000 strings (#388)     | 41.3 (41.0–41.4) | 35.9 (35.6–36.8) | 28.4 (28.0–28.4) | 329 (326–334)          | ×8.0        |
| log-scan: `slice` keys into a `Map`                   | 53.0 (52.3–53.5) | 26.3 (26.0–26.5) | 34.8 (34.6–35.9) | 60.8 (60.4–61.0)       | ≈×1.1       |
| JSON: `stringify` 100 000 records (20 MB)             | 177 (170–211)    | 200 (170–207)    | 104 (101–106)    | 349 (328–353)          | ×2.0        |
| JSON: read the 20 MB file                             | 131 (131–135)    | 99.5 (97.1–102)  | 30.9 (30.8–32.7) | 145 (138–150)          | ≈×1.1       |
| JSON: `parse` 20 MB                                   | 384 (254–386)    | 252 (239–258)    | 237 (220–239)    | 353 (352–366)          | ≈×0.9       |
| JSON: `stringify(…, null, 2)`                         | 228 (218–250)    | 229 (224–232)    | 124 (116–130)    | 378 (359–403)          | ×1.7        |

Whole scripts, wall time (s) and peak RSS (MB):

| Script     | Node, s             | Deno, s             | Bun, s               | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------- | ------------------- | ------------------- | -------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| `acorn`    | 0.565 (0.562–0.589) | 0.426 (0.413–0.436) | 0.488 (0.464–0.522)  | 7.00 (6.90–7.15) | 109          | 119          | 78.6        | 92.5         | ×12         |
| `marked`   | 0.183 (0.181–0.184) | 0.128 (0.127–0.136) | 0.104 (0.0979–0.106) | 5.15 (5.00–5.22) | 66.3         | 57.4         | 48.4        | 38.1         | ×28         |
| `lodash`   | 0.681 (0.631–0.730) | —                   | 0.523 (0.507–0.562)  | 53.3 (52.9–54.4) | 121          | —            | 131         | 222          | ×78         |
| `prettier` | 1.45 (1.41–1.47)    | 0.985 (0.892–1.02)  | 1.42 (1.37–1.43)     | 6.84 (6.78–7.07) | 157          | 194          | 139         | 170          | ×4.7        |
| `log-scan` | 0.642 (0.632–0.671) | 0.513 (0.484–0.519) | 0.284 (0.277–0.296)  | 4.24 (4.16–4.25) | 205          | 207          | 138         | 288          | ×6.6        |
| `json-big` | 1.25 (1.25–1.26)    | 1.11 (1.11–1.11)    | 0.707 (0.702–0.714)  | 2.70 (2.69–2.73) | 384          | 406          | 348         | 770          | ×2.2        |

### Are-We-Fast-Yet

`node bench/report.mjs --suite awfy --iterations 10`: the 14 JavaScript
benchmarks of [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet)
(Marr, Daloze, Mössenböck, DLS 2016; revision `74306fe`, fetched by
`node bench/awfy/fetch.mjs`), unchanged, with the suite's standard
inner-iteration counts, 10 timed iterations in one process per runtime, as
the suite's own harness does. "First" is iteration 1 (cold: a JIT is still
compiling), "steady" the median of iterations 4–10. Every iteration verified
its result. The suite compiles to one 15.4 MB executable in 9.4 s.

| Benchmark (inner iterations) | Node first, ms | Deno first, ms | Bun first, ms | Nona first, ms | Node steady, ms | Deno steady, ms | Bun steady, ms | Nona steady, ms | Nona / Node steady | Nona / Node first |
| ---------------------------- | -------------- | -------------- | ------------- | -------------- | --------------- | --------------- | -------------- | --------------- | ------------------ | ----------------- |
| DeltaBlue (12000)            | 222            | 128            | 200           | 719            | 46.3            | 48.6            | 79.1           | 772             | ×17                | ×3.2              |
| Richards (100)               | 173            | 173            | 142           | 2 662          | 142             | 131             | 121            | 2 543           | ×18                | ×15               |
| Json (100)                   | 129            | 80.7           | 162           | 871            | 59.1            | 56.7            | 72.4           | 865             | ×15                | ×6.8              |
| CD (250)                     | 229            | 153            | 239           | 1 319          | 128             | 102             | 146            | 1 351           | ×11                | ×5.8              |
| Havlak (1500)                | 295            | 288            | 393           | 5 347          | 196             | 164             | 339            | 5 573           | ×28                | ×18               |
| Bounce (1500)                | 46.9           | 44.3           | 52.9          | 1 086          | 29.6            | 36.1            | 35.7           | 966             | ×33                | ×23               |
| List (1500)                  | 51.5           | 47.4           | 48.5          | 511            | 48.8            | 46.1            | 43.8           | 472             | ×9.7               | ×9.9              |
| Mandelbrot (500)             | 67.7           | 67.6           | 57.0          | 154            | 60.2            | 58.0            | 56.8           | 151             | ×2.5               | ×2.3              |
| NBody (250000)               | 38.4           | 52.3           | 44.7          | 1 501          | 25.7            | 25.8            | 34.5           | 854             | ×33                | ×39               |
| Permute (1000)               | 49.2           | 64.5           | 53.2          | 678            | 48.6            | 49.0            | 50.5           | 708             | ×15                | ×14               |
| Queens (1000)                | 55.6           | 66.1           | 46.5          | 479            | 39.7            | 38.9            | 45.7           | 481             | ×12                | ×8.6              |
| Sieve (3000)                 | 95.3           | 93.3           | 105           | 694            | 90.5            | 63.9            | 94.2           | 617             | ×6.8               | ×7.3              |
| Storage (1000)               | 162            | 105            | 342           | 1 838          | 139             | 103             | 350            | 1 705           | ×12                | ×11               |
| Towers (600)                 | 55.7           | 52.7           | 59.4          | 673            | 52.6            | 50.2            | 37.6           | 627             | ×12                | ×12               |

Warm-up curve, iterations 1–6, ms (Node.js then Nona). Node's first iteration
is 1.3–5× slower than its steady state (DeltaBlue: 222 → 43 ms); Nona has no
JIT and runs iteration 1 at the speed of iteration 10, except where the first
iteration grows the heap (NBody: 1 501 → 800 ms, see the analysis).

| Benchmark | Node 1 | Node 2 | Node 3 | Node 4 | Node 5 | Node 6 | Nona 1 | Nona 2 | Nona 3 | Nona 4 | Nona 5 | Nona 6 |
| --------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| DeltaBlue | 222    | 109    | 64.0   | 42.7   | 38.0   | 53.1   | 719    | 656    | 736    | 786    | 837    | 715    |
| Richards  | 173    | 155    | 146    | 139    | 142    | 134    | 2 662  | 2 573  | 2 765  | 2 546  | 2 658  | 2 448  |
| Json      | 129    | 60.1   | 57.8   | 61.6   | 60.1   | 59.2   | 871    | 860    | 799    | 925    | 866    | 781    |
| Havlak    | 295    | 253    | 201    | 202    | 242    | 196    | 5 347  | 6 037  | 5 771  | 6 015  | 5 779  | 5 543  |
| NBody     | 38.4   | 25.2   | 25.4   | 25.7   | 27.1   | 26.3   | 1 501  | 798    | 815    | 861    | 1 020  | 836    |

### Benchmarks Game

`node bench/report.mjs --suite game --runs 5`: nine programs in
[`bench/game/`](bench/game/) written for this repository after the problem
descriptions of the [Computer Language Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/)
(single-threaded, sizes reduced from the game's so that a run takes seconds;
the game's own programs are hosted on salsa.debian.org, which the reference VM
cannot reach, and its fastest JavaScript entries use worker threads). As in
the game, the time is the whole process including start-up, median (IQR) of
5 runs, s, with peak RSS in MB. The outputs of all four runtimes were compared
byte for byte (k-nucleotide, reverse-complement and regex-redux read the output
of fasta for N = 250 000, 2.5 MB).

| Program (size)                           | Node, s             | Deno, s             | Bun, s                 | Nona, s          | Node RSS, MB | Deno RSS, MB | Bun RSS, MB | Nona RSS, MB | Nona / Node |
| ---------------------------------------- | ------------------- | ------------------- | ---------------------- | ---------------- | ------------ | ------------ | ----------- | ------------ | ----------- |
| binary-trees (N=16)                      | 0.314 (0.307–0.325) | 0.412 (0.405–0.453) | 0.285 (0.281–0.324)    | 2.41 (2.33–2.44) | 96.1         | 152          | 66.8        | 97.0         | ×7.7        |
| fannkuch-redux (N=10)                    | 0.431 (0.419–0.434) | 0.434 (0.429–0.463) | 0.289 (0.282–0.292)    | 2.24 (2.13–2.27) | 48.8         | 44.0         | 30.9        | 13.6         | ×5.2        |
| fasta (N=1000000)                        | 0.507 (0.486–0.510) | 0.457 (0.444–0.467) | 0.594 (0.562–0.610)    | 1.49 (1.45–1.55) | 82.7         | 76.9         | 49.3        | 35.1         | ×2.9        |
| k-nucleotide (INPUT=fasta 250 000)       | 1.21 (1.18–1.31)    | 1.81 (1.76–1.81)    | 1.16 (1.12–1.26)       | 15.4 (15.3–16.1) | 111          | 117          | 102         | 129          | ×13         |
| mandelbrot (N=2000)                      | 0.459 (0.459–0.463) | 0.460 (0.450–0.464) | 0.442 (0.441–0.447)    | 1.18 (1.08–1.29) | 50.9         | 47.9         | 33.9        | 14.3         | ×2.6        |
| n-body (N=1000000)                       | 0.174 (0.170–0.214) | 0.156 (0.156–0.166) | 0.164 (0.162–0.178)    | 6.51 (6.50–6.73) | 50.8         | 46.6         | 32.7        | 20.1         | ×37         |
| spectral-norm (N=2000)                   | 0.426 (0.426–0.524) | 1.48 (1.45–1.55)    | 0.514 (0.494–0.520)    | 6.01 (5.68–6.16) | 51.2         | 47.3         | 29.7        | 13.4         | ×14         |
| reverse-complement (INPUT=fasta 250 000) | 0.108 (0.107–0.110) | 0.107 (0.105–0.107) | 0.0742 (0.0712–0.0822) | 1.57 (1.51–1.59) | 69.1         | 66.8         | 55.8        | 229          | ×15         |
| regex-redux (INPUT=fasta 250 000)        | 0.241 (0.234–0.242) | 0.205 (0.192–0.215) | 0.0737 (0.0695–0.0775) | 24.7 (24.5–25.0) | 102          | 88.4         | 47.0        | 337          | ×102        |

### HTTP server

Superseded for the HTTP cases by [the 2026-10-22 measurement](#2026-10-22-403-commit-93e6d9e3) (#403).

[`bench/http/run.sh`](bench/http/run.sh) (`SECS=4`), the same `node:http`
server compiled by Nona and run by Node.js, 50 keep-alive or one-shot
connections, two runs on this VM (server on CPU 0, load generator on CPU 1,
both shared with other jobs, so the absolute numbers are about half of the
v0.9.0 measurement on an idle machine):

| Case                       | Node.js req/s | Nona req/s     | p99 latency, Node / Nona | RSS, Node / Nona |
| -------------------------- | ------------- | -------------- | ------------------------ | ---------------- |
| hello (keep-alive)         | 40.6–41.4k    | 38.7–39.4k     | 3.2 / 2.9–3.2 ms         | 73 / 17 MB       |
| JSON response              | 39.6–41.3k    | 35.7–40.0k     | 2.7–3.2 / 2.4–3.4 ms     | 75 / 16 MB       |
| new connection per request | 12.1–12.6k    | 12.9–13.3k     | 11.6–12.1 / 6.8–7.7 ms   | 70 / 23 MB       |
| 64 KiB response            | 13.0–14.8k    | **23.2–26.7k** | 9.0–10.3 / 3.6–4.7 ms    | 78 / 17 MB       |
| 16 KiB request body        | 38.3–38.4k    | 19.6–21.9k     | 2.7–2.8 / 4.5–4.8 ms     | 79 / 19 MB       |

### Instruction counts and profiles

`node bench/report.mjs --suite profile`: instructions executed, millions.
Nona's counts come from QEMU's execution trace ([`scripts/profile-runtime.mjs`](scripts/profile-runtime.mjs),
exact, with the routine families and single routines that executed most of
them); Node's from `valgrind --tool=callgrind` of the whole process, minus
its hello-world start-up (149 M instructions; Nona's is 1.15 M). The scales
are small to keep the traces bounded (about 20 bytes per instruction), which
means Node.js is still in its interpreter and baseline compiler here, so these
ratios are upper bounds for its optimized code and say nothing about the
wall-time ratios above; they are listed for what they show about Nona.

| Case                                  | Node, M instr. | Nona, M instr. | Nona / Node (minus start-up) | Nona: routine families                                                          | Nona: top routines                                                                                          |
| ------------------------------------- | -------------- | -------------- | ---------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `01_hello`                            | 149            | 1.15           | —                            | property access 41%, allocation 5%                                              | `rt.findOwnProperty` 15%, `rt.hasProperty` 7%, `rt.lookupProperty` 7%                                       |
| `07_strings` (SCALE 0.01)             | 161            | 45.8           | ×3.7                         | RegExp engine (JS) 21%, property access 17%, calls 15%                          | `rt.elementGet` 8%, `js.regexpVm.fn.41` 7%, `rt.invoke` 5%, `js.regexpVm.fn.38` 5%, `rt.elementSet` 4%      |
| `09_gc` (SCALE 0.01)                  | 198            | 74.8           | ≈×1.5                        | compiled program 18%, allocation 13%, calls 11%                                 | `js.main` 15%, `rt.icGet` 6%, `rt.newShapedObject` 6%, `rt.invoke` 6%, `rt.allocRaw` 5%                     |
| `14_calls` (SCALE 0.01)               | 258            | 128            | ≈×1.2                        | calls 23%, property access 19%, compiled program 18%                            | `rt.invoke` 12%, `js.main` 9%, `rt.getPropertyCached` 9%, `rt.Math.round.fn.code` 6%, `rt.invokeSite1` 6%   |
| `15_classes` (SCALE 0.01)             | 263            | 123            | ≈×1.1                        | calls 26%, compiled program 21%, property access 18%                            | `rt.invoke` 14%, `rt.getPropertyCached` 11%, `rt.icGet` 10%, `js.main` 9%                                   |
| Are-We-Fast-Yet NBody (SCALE 0.01)    | 285            | 165            | ≈×1.2                        | other runtime 49%, property access 22%, compiled program 14%, string compare 9% | `rt.shapeLookup` 18%, `js.fn.1800` 12%, `rt.getPropertyCached` 11%, `rt.compareStrings` 9%, `rt.icGet` 8%   |
| Are-We-Fast-Yet Richards (SCALE 0.01) | 422            | 408            | ≈×1.5                        | other runtime 44%, property access 22%, calls 14%, compiled program 15%         | `rt.shapeLookup` 23%, `rt.getPropertyCached` 16%, `rt.icGet` 12%, `rt.invoke` 4%, `rt.setPropertyCached` 4% |
| Benchmarks Game n-body (N = 1000)     | 188            | 77.7           | ×2.0                         | other runtime 47%, property access 24%, compiled program 12%, string compare 8% | `rt.shapeLookup` 16%, `js.fn.2` 11%, `rt.getPropertyCached` 9%, `rt.compareStrings` 8%, `rt.icGet` 6%       |

Nona executables cannot run under valgrind: `rt.enterFrame` touches the pages
of a frame of 4 KiB or more (the `process.env` initializer has one) before
moving RSP, which valgrind treats as an access below the stack pointer and
kills the program. QEMU does not mind.

### Where Nona stands

**Wins.**

- **Start-up, memory and size: an order of magnitude ahead of all three.**
  Hello world starts in 1.3 ms with 1.05 MB of peak memory and a 1.07 MB
  executable, against 5.3 ms / 14 MB (Bun), 17.5 ms / 28 MB (Deno) and
  38 ms / 45 MB (Node.js); the ten corpus programs run start to finish in
  4–6 ms against 44–59 ms. A program that loads lodash still starts in
  15 ms against 80 ms for Node.js.
- **Scans over memory**: a `for` loop over an array (×0.4), reading
  properties through inline caches (×0.4), typed-array kernels (×0.8–×1.3),
  string building with ropes (×0.7) and `JSON.parse` (×0.9) are at Node's
  level or better, as in the v0.12.0 measurement.
- **HTTP**: throughput at Node's level on keep-alive hello/JSON and new
  connections, ×1.7 ahead on 64 KiB responses, with a quarter of the memory;
  behind by ×1.8 on 16 KiB request bodies.

**Losses, by cause**, from the profiles above and the per-metric tables:

1. **The RegExp engine** (a bytecode VM written in JavaScript, `js.regexpVm.*`)
   is the largest gap and it reaches real programs: ×117 on the `exec` loop
   micro-benchmark, ×64–×97 on the `match`/`exec` steps of log-scan (#389),
   ×102 on regex-redux, ×27–×45 on marked, ×355 on lodash's `camelCase`/
   `kebabCase` (which run Unicode-class RegExps over every word). The
   vectorized first-unit scan (#258) does not help once a candidate position
   is found: in `07_strings` the VM's own bytecode loop is 21% of all
   instructions and the generic element reads, property reads and calls it
   makes (`rt.elementGet`, `rt.invoke`) are most of the rest.
2. **Property lookups that miss the inline cache** dominate the
   object-oriented suites: `rt.shapeLookup` + `rt.getPropertyCached` +
   `rt.icGet` are 40–50% of Richards and NBody, and `rt.compareStrings`
   (8–9%) shows that the slow path compares property names as strings. In
   NBody every `body.vx` read of the inner loop goes through
   `rt.shapeLookup`; this is the ×33 (Are-We-Fast-Yet) and ×37 (Benchmarks
   Game) of n-body, where V8 keeps the fields in registers. Richards (×18),
   DeltaBlue (×17), Havlak (×28), CD (×11) and acorn (×18 on repeated parses)
   have the same profile.
3. **Calls**: `rt.invoke`/`rt.invokeSite1`/`rt.enterFrame` cost 100–200
   instructions per call and nothing is inlined: ×8 on `add(a, b)`, ×6 on
   `call`/`apply`, ×6–×7 on monomorphic and polymorphic method calls, ×2 on
   `fib(32)`. The micro-benchmarks also call `S()` (a closure around
   `Math.round`) in every loop condition, which V8 hoists and Nona pays for
   (6% of `14_calls`); the ratio on a plain call is nearer ×5.
4. **Allocation and GC**: ×4.2 on 5M short-lived objects, ×7.7 on
   binary-trees, ×2–×3 on `Map`/`Set` and object creation; `09_gc` spends
   13% in `rt.allocRaw`/`rt.newShapedObject` and much of the rest in the
   collector. Nona's RSS is also 1.5–3× Node's on the allocation-heavy
   programs (770 MB on json-big, 337 MB on regex-redux), so the heap grows
   instead of being collected; NBody's slow first iteration (1 501 ms against
   800 ms) is the heap growing to its working size.
5. **Promises** (×10 on a `.then` chain, #44) and **file writes** (×7.6 on
   1 MB `writeFileSync` chunks, ×2 on the read back) are the remaining
   library-level gaps; `setTimeout` and `JSON.parse` are at parity.
6. **String sorting and building**: the default `sort` of 50 000 strings is
   ×8 (#388), `replaceAll` on 11 MB ×3.5 (#387), `split`+`join` ×3,
   long-string equality and substring search ×2.4–×3.2 despite the SIMD
   kernels: the per-call overhead around the kernel, not the scan, is what
   remains.

The numbers are honest about where an AOT compiler without a JIT stands
against V8 on long-running computation; the follow-up issues proposed with this
report address causes 1–4 in that order.

### Method

How JavaScript engines and AOT compilers are compared publicly, and what this
report takes from each:

- **JetStream 2** ([WebKit](https://webkit.org/?p=8685), [in-depth](https://browserbench.org/JetStream2.0/in-depth.html))
  scores each benchmark by a geometric mean of its first iteration ("startup"),
  worst case and average, and the suite by the geometric mean of the
  benchmarks: this report uses geometric means per category and reports first
  and steady-state iterations separately. **Octane** (retired by the V8 team
  in 2017) and **Speedometer** measure browser workloads and are not applicable
  to a command-line compiler.
- **Are-We-Fast-Yet** ([Marr, Daloze, Mössenböck, DLS 2016](https://stefan-marr.de/papers/dls-marr-et-al-cross-language-compiler-benchmarking-are-we-fast-yet/),
  [repository](https://github.com/smarr/are-we-fast-yet)) is designed for
  comparing language implementations: the same objects-closures-arrays
  programs in every language, run as in-process iterations with a fixed
  "inner iterations" count per benchmark and a verified result. The suite's
  JavaScript directory runs unchanged on Nona (one `require`-based driver,
  `bench/awfy/awfy.js`, because Nona's `process.argv` has no script path).
- **The Computer Language Benchmarks Game** ([site](https://benchmarksgame-team.pages.debian.net/benchmarksgame/))
  measures whole processes (elapsed and CPU seconds, peak memory) on fixed
  problem sizes with byte-exact expected output: this report takes the
  whole-process timing, the output comparison and the problem set.
- **"Virtual Machine Warmup Blows Hot and Cold"** ([Barrett, Bolz-Tereick,
  Killick, Mount, Tratt, OOPSLA 2017](https://arxiv.org/abs/1602.00602))
  shows that JIT warm-up is often not the clean curve one expects and that
  per-iteration data must be looked at, not summarized away: the
  warm-up table above prints the first six iterations of both runtimes.
- **Bun/Deno/Node comparisons** (for example [Deno's AWS Lambda cold-start
  benchmarks](https://deno.com/blog/aws-lambda-coldstart-benchmarks),
  [Platformatic on Bun and latency](https://blog.platformatic.dev/bun-is-fast-until-latency-matters-for-nextjs-workloads))
  measure start-up and HTTP throughput with latency percentiles and memory,
  and are criticized when they report a single run: this report uses
  [hyperfine](https://github.com/sharkdp/hyperfine) (30 runs after 5
  warm-ups, median and IQR) for start-up and prints p99 and RSS for HTTP.
- **AOT JavaScript write-ups**: Static Hermes ([React Native EU 2023
  announcement](https://speakerdeck.com/tmikov2023/static-hermes-react-native-eu-2023-announcement))
  compares against the Hermes interpreter and QuickJS on micro-benchmarks and
  reports start-up; [Porffor](https://github.com/CanadaHonk/porffor/wiki)
  reports Test262 conformance alongside speed; Serrano's [Of JavaScript AOT
  Compilation Performance](https://icfp21.sigplan.org/details/icfp-2021-papers/9/Of-JavaScript-AOT-Compilation-Performance)
  (Hopc, ICFP 2021) compares an AOT compiler with V8 and JavaScriptCore on
  JetStream-style benchmarks and finds AOT competitive on some and far behind
  on others, with property-access and call overheads as the usual causes.
  This report follows that pattern: standard suites, per-benchmark tables and
  an analysis of causes from profiles rather than a single score.

Protocol chosen here: one process per run and ≥10 runs (5 for the real
programs and the Benchmarks Game, where a Nona run takes up to a minute) after
one untimed warm-up run; medians with the IQR; the Are-We-Fast-Yet iterations
in-process as the suite prescribes; peak RSS from GNU time; executable sizes
on disk; build times with a warm cache; ratios within ×1.5 marked as noise
because the VM is shared (no CPU pinning was possible for the single-process
benchmarks; the HTTP benchmark pins server and load generator to separate
CPUs); instruction counts from QEMU and callgrind where wall time is short;
every case's output compared between runtimes before it is counted.

## Nona vs optimized C++ (2026-10-20, #401)

A separate comparison with optimized C++ on matched arithmetic, call and
UTF-16 string kernels: [docs/perf-cpp.md](docs/perf-cpp.md), with sources
and the runner in [`bench/cpp/`](bench/cpp/README.md) and raw samples in
[`bench/cpp/results/`](bench/cpp/results/). Measured on `main` after v0.20.0
(commit `36737352`) in WSL2 Ubuntu 22.04 on an Intel Core i7-13620H, g++ 11.4
`-O3`, 11 alternating runs; it does not replace the Node.js sections below.

| 10,000,000 operations, N = 1e7 | Nona ms | C++ `-O3` ms | Nona/C++ |
| ------------------------------ | ------- | ------------ | -------- |
| double `s + x`, inline         | 119     | 5.45         | x21.9    |
| double, `add(s, x)` calls      | 183     | 5.62         | x32.5    |
| double `p * x`, inline         | 122     | 10.9         | x11.2    |
| double, `multiply(p, x)` calls | 176     | 11.1         | x15.8    |
| `(s + x) >>> 0`, inline        | 442     | 2.93         | x151     |
| `Math.imul(p, x) >>> 0`        | 367     | 8.06         | x45.5    |

Strings on medium and large inputs are at or ahead of `std::u16string`
(`indexOf` x0.73–x1.23, `===`/`<` x0.22–x0.36); per-code-unit and
short-string work is 7–690 times slower. The report ranks the measured
causes (int32 coercion fast paths, frame-resident values, out-of-line
typed-array access, call overhead, `charCodeAt` as a method call, number
parsing) for [#402](https://github.com/40oleg/nona/issues/402).

## Literal sites written in one pass (#48)

Measured 2026-10-20 on a shared Windows 11 machine with Node.js 22.23.2: "before" is `main` 50280f42, "after" the #48 branch on top of it (object literals with known keys and array literals of up to eight elements evaluated first and written in one pass). `node bench/run.mjs --only 09 --runs 3 --runtimes node,nona`, medians of `alloc5M` (`bench/09_gc.js`):

| Scale | Node.js | Nona before | Nona after | After / Node.js |
| ----- | ------- | ----------- | ---------- | --------------- |
| 0.1   | 14.0 ms | 53.2 ms     | 44.0 ms    | x3.1            |
| 1     | 84.8 ms | 488.4 ms    | 407.2 ms   | x4.8            |

The literal itself is now cheap; the remaining gap at full scale is the collection of 2 GB/s of garbage (lazy sweep of every dead cell), which generational collection would address. Popping the free list inline at the literal site instead of calling `rt.allocRaw` was tried and gave no measurable difference (400–438 ms), so it was not kept.

## HTTP `/json` with the UTF-8 JSON serializer (#155)

Measured 2026-10-19 on a shared Windows 11 machine, with the Linux x64 servers running in WSL2 (16 logical CPUs, 7.8 GB). Both servers are `bench/http/server.mjs` built with `--target linux-x64 --module`: "before" from `3fbc0ad2` (the base of the #155 branch), "after" from the #155 branch (`res.end(JSON.stringify(x))` through the byte serializer). The load generator is `bench/http/load.c` (50 keep-alive connections, 4 s per case; server on CPU 0, load on CPU 1), three alternating rounds; `run.sh` itself was not used because there is no Node.js in WSL, so the Node.js column is not measured here.

| Case    | Before, req/s (3 rounds) | After, req/s (3 rounds)  |
| ------- | ------------------------ | ------------------------ |
| `hello` | 39 488 / 40 141 / 37 960 | 37 855 / 40 386 / 39 158 |
| `/json` | 38 096 / 34 858 / 37 548 | 35 900 / 37 740 / 34 820 |

The medians are 37 548 req/s before and 35 900 req/s after for `/json`: no difference beyond the round-to-round noise of about 10 % on this shared machine. The saving (one UTF-16 buffer, one finished string, one `byteLength` scan and one UTF-8 copy per response) is small next to the per-request cost of the HTTP stack at the payload size of this case, so this measurement does not show a throughput gain; a quiet reference VM and the Node.js comparison are still to be run. Absolute numbers are lower than the sections below (different machine and WSL2 networking), so only the before/after pair is comparable.

## Promise reactions on a native promise kind (#44)

Measured 2026-10-20 on the shared Windows 11 x64 machine with Node.js 22.23.2, three runs each. A promise is a native object kind, a `.then` allocates one object that is both the derived promise and its reaction, and for a plain `%Promise%` receiver `then`, settling and the job runner are native (see [architecture.md](docs/architecture.md#javascript-preludes-and-linking)).

| Case                                               | `main` (c6ccad0e) | #44, ms      | Node.js, ms  |
| -------------------------------------------------- | ----------------- | ------------ | ------------ |
| `bench/10_async.js --scale 0.1`, `promise1M`       | 175 / 146 / 146   | 39 / 39 / 40 | 14 / 14 / 14 |
| chain of 100 000 `.then` after the `await`s below  | 111 / 109 / 110   | 41 / 41 / 45 | 15 / 16 / 14 |
| 100 000 sequential `await i` in one async function | 41 / 39 / 37      | 33 / 36 / 31 | 7 / 7 / 6    |

The chain is now ×2.8 of Node.js, about 0.4 µs per reaction (closure creation and `then` included), inside the issue's target of 1 µs and ×5. `await` gains less: each step still resumes a generator coroutine through the prelude's async driver, which is now the larger part of its cost.

## Current release (v0.13.0) against Node.js, Deno and Bun (superseded)

_Superseded by [the v0.18.0 section](#current-release-v0180-against-nodejs-deno-and-bun)._

**These are not new measurements.** The v0.13.0 release commit (2026-10-16) was
prepared on a shared Windows 11 machine with Node.js 22.23.2 only: Deno and Bun
are not installed there, and the ELF benchmarks need Linux. Rather than mix
platforms, the figures below are the 2026-10-14 measurement, reused unchanged.
The work merged since v0.12.0 was not benchmarked, so the figures say nothing
about it; re-run `node bench/run.mjs` on the reference VM to refresh them.

Original measurement: 2026-10-14 at `main` b58f0bc (v0.12.0 plus the merged
#253–#281 work) on a Linux x86-64 cloud VM (Intel Xeon 2.10 GHz, 2 vCPU, 7 GB RAM) with
Node.js 22.22.0, Deno 2.9.6 and Bun 1.4.3. The VM was shared with other jobs,
so differences of about ×1.5 or less are noise. Every script printed the same
checksum on all four runtimes.

### Startup, executable size, build time, memory

Hello world, median of 30 runs after 5 warm-ups; peak RSS from `/usr/bin/time`.

| How the program runs       | Start-up, ms | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------ | -------------- | -------- | ------------ |
| Nona, compiled ELF         | **2.7**      | **1.1**        | 0.68     | **1.0**      |
| Bun, `bun build --compile` | 7.4          | 90.8           | **0.25** | 11.6         |
| Bun, `bun x.js`            | 5.7          | (the runtime)  | —        | 13.1         |
| Deno, `deno run x.js`      | 41.0         | (the runtime)  | —        | 26.4         |
| Node, `node x.js`          | 46.7         | (the runtime)  | —        | 43.6         |

`deno compile` could not download its runtime in this sandbox and Node SEA was
not rebuilt; the v0.7.0 table below has both (104 MB and 124 MB). Nona's build
time is with the on-disk runtime cache (`NONA_CACHE`) warm; a cold build
compiles the runtime and preludes once (about 3 s).

### Micro-benchmarks

`node bench/run.mjs --scale 0.1 --runs 3 --runtimes node,deno,bun,nona --only
05,06,07,08,09,10,11,13,14,15,16,17`, median of 3 runs, ms. `--scale 0.1` is the
N = 100 000 of the array, object, call and class rows.

| Operation                             | Node  | Deno  | Bun   | Nona  | Nona / Node |
| ------------------------------------- | ----- | ----- | ----- | ----- | ----------- |
| `push` × N                            | 5.86  | 4.62  | 4.04  | 4.12  | ×0.7        |
| `Array.from({length: N})`             | 7.33  | 9.23  | 6.72  | 31.0  | ×4.2        |
| `new Array(N)` + fill                 | 2.50  | 1.22  | 2.21  | 2.91  | ×1.2        |
| Sum with a `for` loop                 | 2.45  | 2.54  | 1.80  | 0.91  | ×0.4        |
| `map` → `filter` → `reduce`           | 7.21  | 5.61  | 17.1  | 9.86  | ×1.4        |
| `sort` N numbers with a comparator    | 56.2  | 50.2  | 34.7  | 105   | ×1.9        |
| Create N objects `{id, x, y, name}`   | 21.1  | 11.8  | 11.5  | 22.9  | ×1.1        |
| Read 3 properties × N                 | 8.21  | 8.87  | 1.17  | 2.68  | ×0.3        |
| `Map.set` × N                         | 14.2  | 13.4  | 16.9  | 34.6  | ×2.4        |
| `Map.get` × N                         | 5.75  | 6.70  | 3.58  | 8.05  | ×1.4        |
| `Set.add` + `Set.has` × N             | 12.9  | 12.1  | 16.2  | 35.4  | ×2.7        |
| `s += "abc" + i` × 20 000             | 7.77  | 4.07  | 5.93  | 5.48  | ×0.7        |
| `split("1")` + `join("-")`            | 2.71  | 4.83  | 3.19  | 8.58  | ×3.2        |
| `indexOf` in a loop                   | 0.28  | 0.35  | 0.07  | 0.25  | ×0.9        |
| `/abc(\d{3})-/g.exec` in a loop       | 0.35  | 0.28  | 0.25  | 34.6  | ×98         |
| `fib(32)` recursive                   | 30.3  | 29.7  | 26.2  | 87.2  | ×2.9        |
| 200×200 matrix multiply               | 41.5  | 41.5  | 54.6  | 197   | ×4.7        |
| BigInt factorial 3000!                | 0.14  | 0.53  | 0.59  | 1.15  | ×8.4        |
| 5M short-lived objects (`09_gc`)      | 20.4  | 17.6  | 25.6  | 72.6  | ×3.6        |
| Promise chain, `.then` × 100 000      | 31.4  | 44.8  | 20.5  | 365   | ×12         |
| 10 000 sequential `setTimeout(fn, 0)` | 1 210 | 2 280 | 1 180 | 1 240 | ×1.0        |
| `JSON.stringify`, 30 000 objects      | 23.2  | 10.0  | 11.4  | 34.5  | ×1.5        |
| `JSON.parse`, 2.9 MB                  | 36.4  | 28.2  | 22.3  | 38.8  | ×1.1        |
| `Float64Array`: fill, sum, map, 1M    | 19.3  | 42.0  | 32.8  | 54.3  | ×2.8        |
| Call `add(a, b)` × 10N                | 7.56  | 12.5  | 12.2  | 55.7  | ×7.4        |
| Create and call N closures            | 29.6  | 33.7  | 39.3  | 97.5  | ×3.3        |
| `call` + `apply` × 4N                 | 9.56  | 25.7  | 7.42  | 99.4  | ×10         |
| Method through an inheritance chain   | 8.84  | 3.93  | 13.5  | 47.4  | ×5.4        |
| Polymorphic call, 3 classes           | 8.85  | 8.52  | 23.5  | 53.9  | ×6.1        |
| `new Square(i)` × N                   | 19.2  | 11.5  | 24.6  | 37.1  | ×1.9        |
| Long-string equality (`16`)           | 1.14  | 1.40  | 0.52  | 0.92  | ×0.8        |
| Substring search (`16`)               | 0.12  | 0.15  | 0.11  | 0.29  | ×2.5        |
| `split`/`replaceAll` (`16`)           | 0.33  | 0.46  | 0.27  | 0.53  | ×1.6        |
| Long `Map` keys (`16`)                | 6.18  | 6.50  | 5.96  | 16.6  | ×2.7        |
| Typed array `fill` (`17`)             | 1.19  | 4.00  | 1.18  | 0.92  | ×0.8        |
| Typed array `copyWithin`/`set` (`17`) | 2.20  | 1.55  | 2.58  | 3.79  | ×1.7        |
| Typed array searches (`17`)           | 8.73  | 4.64  | 2.70  | 5.40  | ×0.6        |
| Typed array loops (`17`)              | 8.65  | 3.65  | 3.59  | 7.50  | ×0.9        |

Whole scripts, wall time including start-up (ms): the short ones favour Nona,
whose executables start in 3 ms against 40–50 ms for Node and Deno.

| Script            | Node | Deno | Bun | Nona |
| ----------------- | ---- | ---- | --- | ---- |
| `05_array`        | 158  | 136  | 84  | 165  |
| `06_objects`      | 104  | 91   | 59  | 114  |
| `07_strings`      | 76   | 70   | 20  | 61   |
| `08_numeric`      | 128  | 127  | 90  | 289  |
| `11_json`         | 142  | 99   | 56  | 122  |
| `14_calls`        | 96   | 119  | 76  | 297  |
| `15_classes`      | 89   | 68   | 73  | 149  |
| `16_string_scan`  | 65   | 64   | 30  | 31   |
| `17_typed_arrays` | 95   | 68   | 23  | 30   |

### Real-world code

`node bench/run.mjs --real --runs 3 --runtimes node,deno,bun,nona`, median of 3
runs, ms (libraries from `node bench/real/fetch.mjs`).

| Program                                     | Node | Deno | Bun | Nona  | Nona / Node |
| ------------------------------------------- | ---- | ---- | --- | ----- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB | 231  | 145  | 204 | 807   | ×3.5        |
| acorn: 10 more parses                       | 497  | 404  | 578 | 6 330 | ×13         |
| marked 12.0.2: first render                 | 43   | 63   | 66  | 982   | ×23         |
| marked: 5 more renders                      | 141  | 68   | 116 | 4 330 | ×31         |

### Where Nona stands

- **Start-up, size and memory:** an order of magnitude ahead of all three: 2.7 ms and 1.1 MB for hello world against 6–47 ms and 91 MB (`bun --compile`).
- **Loops over numbers, arrays and typed arrays, property reads, string building and searching:** at Node's level or faster (×0.3–×1.4): shapes and inline caches (#114), dense elements, ropes (#46), SIMD scans (#253) and typed-array kernels.
- **Calls, closures, `apply` and polymorphic methods:** ×3–×10 slower, the cost of a call without a JIT that inlines (#47, #235, #239).
- **Promise chains (×12), allocation-heavy code (×3.6) and the RegExp engine (×98 on the scan-heavy micro-benchmark, ×13–×31 in acorn and marked):** the largest remaining gaps. The RegExp engine is a bytecode VM written in JavaScript; a native matcher and a native promise kind (#44) are the next steps (the promise kind has landed since: [the #44 note](#promise-reactions-on-a-native-promise-kind-44)).

## The 2026-10-14 comparison (v0.12.0, superseded)

_Superseded by [the v0.13.0 section](#current-release-v0130-against-nodejs-deno-and-bun-superseded), which reuses these figures (see there why)._

Measured on 2026-10-14 at `main` b58f0bc (v0.12.0 plus the merged #253–#281
work) on a Linux x86-64 cloud VM (Intel Xeon 2.10 GHz, 2 vCPU, 7 GB RAM) with
Node.js 22.22.0, Deno 2.9.6 and Bun 1.4.3. The VM was shared with other jobs,
so differences of about ×1.5 or less are noise. Every script printed the same
checksum on all four runtimes.

### Startup, executable size, build time, memory

Hello world, median of 30 runs after 5 warm-ups; peak RSS from `/usr/bin/time`.

| How the program runs       | Start-up, ms | Executable, MB | Build, s | Peak RSS, MB |
| -------------------------- | ------------ | -------------- | -------- | ------------ |
| Nona, compiled ELF         | **2.7**      | **1.1**        | 0.68     | **1.0**      |
| Bun, `bun build --compile` | 7.4          | 90.8           | **0.25** | 11.6         |
| Bun, `bun x.js`            | 5.7          | (the runtime)  | —        | 13.1         |
| Deno, `deno run x.js`      | 41.0         | (the runtime)  | —        | 26.4         |
| Node, `node x.js`          | 46.7         | (the runtime)  | —        | 43.6         |

`deno compile` could not download its runtime in this sandbox and Node SEA was
not rebuilt; the v0.7.0 table below has both (104 MB and 124 MB). Nona's build
time is with the on-disk runtime cache (`NONA_CACHE`) warm; a cold build
compiles the runtime and preludes once (about 3 s).

### Micro-benchmarks

`node bench/run.mjs --scale 0.1 --runs 3 --runtimes node,deno,bun,nona --only
05,06,07,08,09,10,11,13,14,15,16,17`, median of 3 runs, ms. `--scale 0.1` is the
N = 100 000 of the array, object, call and class rows.

| Operation                             | Node  | Deno  | Bun   | Nona  | Nona / Node |
| ------------------------------------- | ----- | ----- | ----- | ----- | ----------- |
| `push` × N                            | 5.86  | 4.62  | 4.04  | 4.12  | ×0.7        |
| `Array.from({length: N})`             | 7.33  | 9.23  | 6.72  | 31.0  | ×4.2        |
| `new Array(N)` + fill                 | 2.50  | 1.22  | 2.21  | 2.91  | ×1.2        |
| Sum with a `for` loop                 | 2.45  | 2.54  | 1.80  | 0.91  | ×0.4        |
| `map` → `filter` → `reduce`           | 7.21  | 5.61  | 17.1  | 9.86  | ×1.4        |
| `sort` N numbers with a comparator    | 56.2  | 50.2  | 34.7  | 105   | ×1.9        |
| Create N objects `{id, x, y, name}`   | 21.1  | 11.8  | 11.5  | 22.9  | ×1.1        |
| Read 3 properties × N                 | 8.21  | 8.87  | 1.17  | 2.68  | ×0.3        |
| `Map.set` × N                         | 14.2  | 13.4  | 16.9  | 34.6  | ×2.4        |
| `Map.get` × N                         | 5.75  | 6.70  | 3.58  | 8.05  | ×1.4        |
| `Set.add` + `Set.has` × N             | 12.9  | 12.1  | 16.2  | 35.4  | ×2.7        |
| `s += "abc" + i` × 20 000             | 7.77  | 4.07  | 5.93  | 5.48  | ×0.7        |
| `split("1")` + `join("-")`            | 2.71  | 4.83  | 3.19  | 8.58  | ×3.2        |
| `indexOf` in a loop                   | 0.28  | 0.35  | 0.07  | 0.25  | ×0.9        |
| `/abc(\d{3})-/g.exec` in a loop       | 0.35  | 0.28  | 0.25  | 34.6  | ×98         |
| `fib(32)` recursive                   | 30.3  | 29.7  | 26.2  | 87.2  | ×2.9        |
| 200×200 matrix multiply               | 41.5  | 41.5  | 54.6  | 197   | ×4.7        |
| BigInt factorial 3000!                | 0.14  | 0.53  | 0.59  | 1.15  | ×8.4        |
| 5M short-lived objects (`09_gc`)      | 20.4  | 17.6  | 25.6  | 72.6  | ×3.6        |
| Promise chain, `.then` × 100 000      | 31.4  | 44.8  | 20.5  | 365   | ×12         |
| 10 000 sequential `setTimeout(fn, 0)` | 1 210 | 2 280 | 1 180 | 1 240 | ×1.0        |
| `JSON.stringify`, 30 000 objects      | 23.2  | 10.0  | 11.4  | 34.5  | ×1.5        |
| `JSON.parse`, 2.9 MB                  | 36.4  | 28.2  | 22.3  | 38.8  | ×1.1        |
| `Float64Array`: fill, sum, map, 1M    | 19.3  | 42.0  | 32.8  | 54.3  | ×2.8        |
| Call `add(a, b)` × 10N                | 7.56  | 12.5  | 12.2  | 55.7  | ×7.4        |
| Create and call N closures            | 29.6  | 33.7  | 39.3  | 97.5  | ×3.3        |
| `call` + `apply` × 4N                 | 9.56  | 25.7  | 7.42  | 99.4  | ×10         |
| Method through an inheritance chain   | 8.84  | 3.93  | 13.5  | 47.4  | ×5.4        |
| Polymorphic call, 3 classes           | 8.85  | 8.52  | 23.5  | 53.9  | ×6.1        |
| `new Square(i)` × N                   | 19.2  | 11.5  | 24.6  | 37.1  | ×1.9        |
| Long-string equality (`16`)           | 1.14  | 1.40  | 0.52  | 0.92  | ×0.8        |
| Substring search (`16`)               | 0.12  | 0.15  | 0.11  | 0.29  | ×2.5        |
| `split`/`replaceAll` (`16`)           | 0.33  | 0.46  | 0.27  | 0.53  | ×1.6        |
| Long `Map` keys (`16`)                | 6.18  | 6.50  | 5.96  | 16.6  | ×2.7        |
| Typed array `fill` (`17`)             | 1.19  | 4.00  | 1.18  | 0.92  | ×0.8        |
| Typed array `copyWithin`/`set` (`17`) | 2.20  | 1.55  | 2.58  | 3.79  | ×1.7        |
| Typed array searches (`17`)           | 8.73  | 4.64  | 2.70  | 5.40  | ×0.6        |
| Typed array loops (`17`)              | 8.65  | 3.65  | 3.59  | 7.50  | ×0.9        |

Whole scripts, wall time including start-up (ms): the short ones favour Nona,
whose executables start in 3 ms against 40–50 ms for Node and Deno.

| Script            | Node | Deno | Bun | Nona |
| ----------------- | ---- | ---- | --- | ---- |
| `05_array`        | 158  | 136  | 84  | 165  |
| `06_objects`      | 104  | 91   | 59  | 114  |
| `07_strings`      | 76   | 70   | 20  | 61   |
| `08_numeric`      | 128  | 127  | 90  | 289  |
| `11_json`         | 142  | 99   | 56  | 122  |
| `14_calls`        | 96   | 119  | 76  | 297  |
| `15_classes`      | 89   | 68   | 73  | 149  |
| `16_string_scan`  | 65   | 64   | 30  | 31   |
| `17_typed_arrays` | 95   | 68   | 23  | 30   |

### Real-world code

`node bench/run.mjs --real --runs 3 --runtimes node,deno,bun,nona`, median of 3
runs, ms (libraries from `node bench/real/fetch.mjs`).

| Program                                     | Node | Deno | Bun | Nona  | Nona / Node |
| ------------------------------------------- | ---- | ---- | --- | ----- | ----------- |
| acorn 8.18.0: first parse of its own 230 KB | 231  | 145  | 204 | 807   | ×3.5        |
| acorn: 10 more parses                       | 497  | 404  | 578 | 6 330 | ×13         |
| marked 12.0.2: first render                 | 43   | 63   | 66  | 982   | ×23         |
| marked: 5 more renders                      | 141  | 68   | 116 | 4 330 | ×31         |

### Where Nona stands

- **Start-up, size and memory:** an order of magnitude ahead of all three: 2.7 ms and 1.1 MB for hello world against 6–47 ms and 91 MB (`bun --compile`).
- **Loops over numbers, arrays and typed arrays, property reads, string building and searching:** at Node's level or faster (×0.3–×1.4): shapes and inline caches (#114), dense elements, ropes (#46), SIMD scans (#253) and typed-array kernels.
- **Calls, closures, `apply` and polymorphic methods:** ×3–×10 slower, the cost of a call without a JIT that inlines (#47, #235, #239).
- **Promise chains (×12), allocation-heavy code (×3.6) and the RegExp engine (×98 on the scan-heavy micro-benchmark, ×13–×31 in acorn and marked):** the largest remaining gaps. The RegExp engine is a bytecode VM written in JavaScript; a native matcher and a native promise kind (#44) are the next steps.

## Update: current release against Node

_v0.10.0 against Node.js, superseded by [the 2026-10-14 comparison](#the-2026-10-14-comparison-v0120-superseded)._

Measured on 2026-10-08 at `main` 6c4b396 (v0.10.0 plus the Lean proofs PR) on
Windows x64 with Node.js 22.23.2: `node bench/run.mjs --scale 0.1 --runs 3
--runtimes node,nona --only 05,06,07,08,09,10,11,13,14,15`, median of 3 runs.
`--scale 0.1` is a tenth of the nominal size in each script, which is the
N = 100 000 of sections 5–7 and 14–15. Deno and Bun are not installed on the
measuring machine, so only Node is compared. The machine was a desktop in
normal use with other Node processes running: treat differences of about ×1.5
or less as noise. `12_fs.mjs` is not re-measured because it writes to `/tmp`,
which does not exist on Windows.

| Operation                                | Node, ms | Nona, ms | Nona / Node | v0.7.0                  |
| ---------------------------------------- | -------- | -------- | ----------- | ----------------------- |
| `push` × N                               | 5.75     | 4.84     | ×0.8        | ×37                     |
| `Array.from({length: N})`                | 7.83     | 31.6     | ×4.0        | ×36                     |
| `new Array(N)` + fill                    | 2.13     | 2.63     | ×1.2        | ×143                    |
| Sum with a `for` loop                    | 2.46     | 1.02     | ×0.4        | ×18                     |
| `map` → `filter` → `reduce`              | 4.52     | 10.7     | ×2.4        | ×27                     |
| `sort` N numbers with a comparator       | 47.7     | 179      | ×3.8        | ×523                    |
| Create N objects `{id, x, y, name}`      | 18.5     | 39.5     | ×2.1        | ×33                     |
| Read 3 properties × N                    | 8.85     | 4.72     | ×0.5        | ×9                      |
| `Map.set` × N                            | 16.2     | 17.5     | ×1.1        | ×6 700                  |
| `Map.get` × N                            | 5.92     | 14.0     | ×2.4        | ×18 000                 |
| `Set.add` + `Set.has` × N                | 14.8     | 41.6     | ×2.8        | ×15 000                 |
| `s += "abc" + i` × 20 000                | 4.50     | 1 070    | ×237        | ×156 (2 000 iterations) |
| `split("1")` + `join("-")`               | 2.06     | 4.25     | ×2.1        | ×470 (N = 10 000)       |
| `indexOf` in a loop                      | 0.21     | 0.31     | ×1.5        | ×3                      |
| `/abc(\d{3})-/g.exec` in a loop          | 0.26     | 59.4     | ×227        | ×13 000                 |
| `fib(32)` recursive                      | 29.2     | 82.8     | ×2.8        | ×25                     |
| 200×200 matrix multiply                  | 35.4     | 284      | ×8.0        | ×857                    |
| BigInt factorial 3000!                   | 0.17     | 1.12     | ×6.4        | > 10 min                |
| 500k short-lived `{a, b: [..], c: {..}}` | 23.5     | 315      | ×13         | ×93                     |
| Promise chain, `.then` × 100 000         | 32.1     | 1 256    | ×39         | ×53 000 (10 000)        |
| 1 000 sequential `setTimeout(fn, 0)`     | 15 242   | 15 654   | ×1.0        | ×1.0                    |
| `JSON.stringify`, 30 000 objects, 2.9 MB | 23.8     | 33.5     | ×1.4        | ×900 (3 000 objects)    |
| `JSON.parse`, 2.9 MB                     | 37.6     | 51.3     | ×1.4        | ×45 (280 KB)            |
| `Float64Array`: fill, sum, map, 1M       | 14.5     | 48.2     | ×3.3        | ×17                     |
| Call `add(a, b)` × 10N                   | 3.66     | 44.0     | ×12         | ×71                     |
| Create and call N closures               | 13.96    | 70.5     | ×5.1        | ×41                     |
| `call` + `apply` × 4N                    | 8.49     | 69.5     | ×8.2        | ×72                     |
| Method through an inheritance chain × 5N | 6.32     | 66.0     | ×10         | ×67                     |
| Polymorphic call, 3 classes × 5N         | 7.33     | 75.8     | ×10         | ×96                     |
| `new Square(i)` × N                      | 14.97    | 69.9     | ×4.7        | ×52                     |

The checksums printed by every script were identical on both runtimes.

What changed since v0.7.0: the quadratic cases are gone. `Map`/`Set` use a hash
index and arrays have dense elements (#41), number arithmetic and branches are
inline (#41, #94),
the RegExp engine is a bytecode VM with a literal-prefix search (#14, #107),
and JSON is parsed and written iteratively (#41, #88). What remains is mostly
the cost of the generic path and of copying strings:

- `s += …` was quadratic (×237 at 20 000 iterations) until ropes (#46, #83): 20 000 appends now take 5 ms (Node.js 4.3 ms) and 200 000 take 80 ms (Node.js 33 ms) on the machine of the 2026-10-05 HTTP measurement.
- RegExp is ×227 on this scan-heavy case.
- Calls, closures and classes are ×4–12, and short-lived objects ×13: call-site caches (#47), inline slots for short-lived objects (#48) and shapes (#114).
- `JSON.stringify` still builds a UTF-16 string first: a byte-output mode would save about 0.3 µs of a 38 µs `res.end(JSON.stringify(...))` request, so #155 sped up `Buffer.from(string)` (1.93 µs to 0.89 µs for 95 characters) and `Buffer.byteLength(string)` (2.5 µs to 0.28 µs) instead. Since #45 it reads plain data (shaped objects, dense arrays) directly: 30 000 objects take 30 ms instead of 72 ms on the machine of the 2026-10-05 HTTP measurement (Node.js: 17 ms).
- The Promise chain (×39) keeps one record per `.then` and a linked job queue since #44: on a Linux x64 VM the 100 000-reaction chain went from 1 450 ms to 460 ms (Node.js 31 ms) and 100 000 sequential `await`s from 1 070 ms to 230 ms. A second pass (literal records, an inline `then`, `await` of a primitive without a hidden promise, `typeof` tests compiled to tag checks) brought the chain from 739 ms to 575 ms and the `await`s from 450 ms to 142 ms on a busier VM (20 000 reactions: 376 M to 210 M instructions). Promises are still ordinary objects whose state lives in a WeakMap; about a third of the remaining instructions are allocation and collection of the promise, its state record, the reaction and the WeakMap entry. A dedicated native promise kind was the remaining step; it has landed since, see [the #44 note](#promise-reactions-on-a-native-promise-kind-44).

Sections 1–4 (startup, size, build time, memory), the executable size, the
real-world code and the HTTP server tables are not covered by this update and
keep the date and version they state.

## Summary (v0.7.0, superseded)

_Measured against v0.7.0. The operations in the table below are re-measured in [the v0.10.0 update](#update-current-release-against-node): in that re-measurement the Map/Set, sort, Promise and JSON rows are no longer quadratic and string concatenation still is; `readFileSync` was not re-measured._

Nona wins on everything that happens before and around the program: a
compiled hello world starts in **1.8 ms** (Bun 4.5, Deno 15, Node 28), the
executable is **7 MB** (3 MB since #62, see [below](#executable-size-since-62); 81–124 MB for `bun --compile`, `deno compile` and
Node SEA) and it peaks at **11 MB** of RSS where Node needs 45 MB.

Inside the program the picture reverses. Plain computation — function calls,
closures, classes, typed arrays, allocation — runs **20–100× slower** than
V8/JavaScriptCore, which is the expected gap between an AOT compiler without
inline caches or type feedback and a JIT. Several core operations are not just
slower but **super-linear in the size of the data**, and that is what makes
real programs fail rather than merely lag:

| Operation                   | Nona at 10k       | Nona at 100k | Growth            | Node at 100k |
| --------------------------- | ----------------- | ------------ | ----------------- | ------------ |
| `Map.set` × N               | 0.83 s            | 92.7 s       | ×111 (quadratic)  | 14 ms        |
| `Set.add` + `Set.has` × N   | 1.7 s             | 182 s        | ×107 (quadratic)  | 12 ms        |
| `sort()` of N numbers       | 1.3 s             | 20.4 s       | ×16 (quadratic)   | 39 ms        |
| Promise chain of N `.then`  | 363 s             | > 10 min     | ×145 for 1k → 10k | 7 ms         |
| `JSON.stringify`, N objects | 1.4 s, 1.7 GB RSS | > 10 min     | —                 | 1.6 ms       |
| `s += "abc" + i` × N        | 0.88 s (10k)      | —            | ×20 for 2k → 10k  | 0.3 ms       |
| `readFileSync(..., "utf8")` | 0.37 s (1 MB)     | 25 s (10 MB) | ×68 for ×10       | 25 ms        |

The author documents the root cause for the first group: property, element
and `Map` storage is a linear scan (issue #36). Strings are immutable UTF-16
buffers copied on every concatenation, and `Array.prototype.join`,
`JSON.stringify` and the promise job queue are built on those two primitives.

## Environment and method

| Participant | Version | Command                                                           |
| ----------- | ------- | ----------------------------------------------------------------- |
| Nona        | 0.7.0   | `node dist/cli.js build x.js -o x --target linux-x64`, then `./x` |
| Node.js     | 22.22.0 | `node x.js`                                                       |
| Deno        | 2.9.6   | `deno run -A x.js`                                                |
| Bun         | 1.4.2   | `bun x.js`                                                        |

Linux x86-64, Intel Xeon 2.10 GHz, 2 vCPUs, 7 GB RAM (cloud sandbox). The same
source file is run by all four. Each script times its phases with
`performance.now()` and prints them as JSON; wall time and peak RSS come from
the harness. Numbers are medians of 5 runs (runtimes) or 3–5 runs (Nona);
Nona's variance between runs is under 5 %. Every script reads `SCALE` from the
environment, so "N = 100k" means `SCALE=0.1` of the nominal 1M. Startup is
measured with `hyperfine` (30 runs, 5 warm-up). Nona only compiles ES2020 with
a synchronous `fs` subset and no npm, so the scripts stay inside that subset
(`import fs from "node:fs"` instead of `require`).

Where Nona did not finish a size within 10 minutes the cell says so; the
runtime columns at that size are still real measurements.

## 1–4. Startup, executable size, build time, memory

| How the program runs       | Startup, hello world (ms, median of 30) | Executable (MB)            | Build hello world into an exe (s) | Peak RSS, hello world (MB) |
| -------------------------- | --------------------------------------- | -------------------------- | --------------------------------- | -------------------------- |
| Nona, compiled ELF         | **1.8**                                 | **7.3**                    | 2.7                               | **11.5**                   |
| Bun, `bun build --compile` | 3.2                                     | 81.3                       | **0.25**                          | 14.5                       |
| Bun, `bun x.js`            | 4.5                                     | 79.5 (the runtime itself)  | —                                 | 13.1                       |
| Deno, `deno compile`       | 12.1                                    | 104.3                      | 0.70                              | 33.0                       |
| Deno, `deno run x.js`      | 15.0                                    | 95.6 (the runtime itself)  | —                                 | 28.3                       |
| Node, SEA via postject     | 24.9                                    | 123.5                      | 7.7                               | 58.3                       |
| Node, `node x.js`          | 27.6                                    | 123.4 (the runtime itself) | —                                 | 45.5                       |

Nona's build time barely depends on the program (2.7 s for hello world,
3.0 s for the matrix/BigInt test): most of it is compiling the runtime and
the JavaScript preludes that go into every executable.

Peak RSS under load, full-size scripts (MB):

| Script                                | Node | Deno | Bun | Nona   |
| ------------------------------------- | ---- | ---- | --- | ------ |
| 09 — 5M short-lived objects           | 53   | 44   | 29  | **11** |
| 13 — `Float64Array` 10M               | 204  | 198  | 181 | 157    |
| 15 — classes, 1M `new Square`         | 129  | 124  | 77  | 777    |
| 14 — calls, 1M closures               | 188  | 214  | 120 | 1 993  |
| 11 — JSON, 3k objects (N = 10k scale) | 74   | 63   | 48  | 1 732  |

The mark-and-sweep collector keeps garbage-only workloads tiny, but any
workload that keeps a million live closures or objects, or builds strings,
inflates far beyond the JIT runtimes.

### Executable size since #62

Since [#62](https://github.com/40oleg/nona/issues/62) the RegExp engine, its
Unicode property tables and the Unicode normalization tables are linked only
when the program can reach them. Measured on 2026-10-02 at the merge commit of
#62, in bytes:

| Program                                                       | linux-x64 | win32-x64 |
| ------------------------------------------------------------- | --------- | --------- |
| `console.log("hi")`                                           | 3 067 904 | 3 092 992 |
| `console.log(/a+/.test("caab"))` (engine, no property tables) | 4 096 000 | 4 123 136 |
| A program that names `match`, `RegExp` or uses `\p{…}`        | 6 299 648 | 6 327 296 |
| `console.log("hi")` with `--full-runtime` (the v0.7.0 layout) | 6 955 008 | 6 980 608 |

Startup time and peak RSS do not change: the omitted parts were never
touched by a program that does not use them.

## 5–7. Arrays, objects and Map/Set, strings and RegExp (v0.7.0, superseded)

_v0.7.0 numbers, superseded by [the v0.10.0 update](#update-current-release-against-node) (all rows except where it says otherwise)._

N = 100 000, median, ms:

| Operation                           | Node | Deno | Bun  | Nona    | Nona / Node |
| ----------------------------------- | ---- | ---- | ---- | ------- | ----------- |
| `push` × N                          | 5.2  | 6.0  | 3.4  | 192     | ×37         |
| `Array.from({length: N})`           | 5.1  | 4.9  | 3.1  | 183     | ×36         |
| `new Array(N)` + fill               | 1.9  | 1.3  | 1.5  | 276     | ×143        |
| Sum with a `for` loop               | 1.5  | 1.9  | 0.6  | 27      | ×18         |
| `map` → `filter` → `reduce`         | 4.4  | 4.2  | 4.0  | 119     | ×27         |
| `sort` N numbers with a comparator  | 39   | 40   | 31   | 20 400  | ×523        |
| Create N objects `{id, x, y, name}` | 14.1 | 11.9 | 9.7  | 468     | ×33         |
| Read 3 properties × N               | 6.8  | 7.4  | 1.2  | 62      | ×9          |
| `Map.set` × N                       | 13.8 | 14.4 | 18.4 | 92 700  | ×6 700      |
| `Map.get` × N                       | 5.1  | 5.3  | 5.1  | 90 700  | ×18 000     |
| `Set.add` + `Set.has` × N           | 12.2 | 9.7  | 15.2 | 182 500 | ×15 000     |

At the nominal N = 1M, Node/Deno/Bun run the whole array script in
0.4–0.9 s and the object script in 0.5–0.6 s. Nona sorted 1M numbers in
278 s in a first run; the full object script did not finish in 10 minutes.

Strings are measured at N = 10 000 because at 100 000 the Nona binary was
killed by the kernel after 30 s at 6 GB RSS: `Array.prototype.join` over 20k
parts builds intermediate strings and its memory grows quadratically (4k parts
→ 450 MB). `s += …` is quadratic in time (2k iterations → 43 ms, 10k →
881 ms); the RegExp engine is linear but spends about 0.5 ms per character.

| Operation (N = 10 000)          | Node | Deno | Bun  | Nona | Nona / Node |
| ------------------------------- | ---- | ---- | ---- | ---- | ----------- |
| `s += "abc" + i` × 2 000        | 0.29 | 0.49 | 0.89 | 45   | ×156        |
| `split("1")` + `join("-")`      | 0.12 | 0.14 | 0.29 | 56   | ×470        |
| `indexOf` in a loop             | 0.02 | 0.02 | 0.02 | 0.06 | ×3          |
| `/abc(\d{3})-/g.exec` in a loop | 0.06 | 0.07 | 0.10 | 794  | ×13 000     |

At such small N the Node/Deno/Bun figures are mostly JIT warm-up, so the
ratios in this table are, if anything, understated.

## 8–10. Numeric work, GC pressure, async (v0.7.0, superseded)

_v0.7.0 numbers, superseded by [the v0.10.0 update](#update-current-release-against-node) (all rows except where it says otherwise)._

| Operation                                | Size | Node | Deno | Bun  | Nona     | Nona / Node |
| ---------------------------------------- | ---- | ---- | ---- | ---- | -------- | ----------- |
| `fib(32)` recursive                      | —    | 23   | 24.5 | 18.3 | 568      | ×25         |
| 200×200 matrix multiply, nested arrays   | —    | 30   | 35.6 | 36.6 | 25 700   | ×857        |
| BigInt factorial 30!                     | 30   | 0.17 | 0.11 | 0.22 | 0.25     | ×1.5        |
| BigInt factorial 300!                    | 300  | 0.20 | 0.28 | 0.37 | 2 340    | ×11 700     |
| BigInt factorial 3000!                   | 3000 | 3.8  | 3.1  | 3.8  | > 10 min | —           |
| 500k short-lived `{a, b: [..], c: {..}}` | 500k | 19.7 | 15.6 | 27.2 | 1 840    | ×93         |
| 5M short-lived objects                   | 5M   | 94.6 | 98.1 | 156  | 20 100   | ×213        |
| Promise chain, `.then` × 10 000          | 10k  | 6.8  | 4.1  | 2.9  | 363 000  | ×53 000     |
| `setTimeout(fn, 0)` × 100, sequential    | 100  | 117  | 221  | 114  | 123      | ×1.0        |

Recursive `fib(32)` is Nona's best computational result (×25), roughly where
a non-JIT interpreter lands. The matrix multiply reads `A[i][k]` 8 million
times through the linear element store. BigInt multiplication degrades with
the operand size: 30! matches Node, 300! is 2.3 s, 3000! did not finish.

The promise chain is the second cliff after collections: 1 000 `.then` take
2.6 s, 4 000 take 40 s, 10 000 take 363 s — worse than quadratic, consistent
with the job queue being rescanned from the start on every job. Timers are
fine: `setTimeout(fn, 0)` costs about 1.2 ms everywhere because every runtime
clamps the delay to 1 ms.

## 11–13. JSON, file I/O, typed arrays (v0.7.0, superseded)

_v0.7.0 numbers, superseded by [the v0.10.0 update](#update-current-release-against-node) (all rows except where it says otherwise)._

| Operation                      | Size                  | Node | Deno | Bun  | Nona   | Nona / Node |
| ------------------------------ | --------------------- | ---- | ---- | ---- | ------ | ----------- |
| `JSON.stringify`               | 3 000 objects, 280 KB | 1.6  | 1.1  | 1.1  | 1 400  | ×900        |
| `JSON.parse`                   | 280 KB                | 3.8  | 2.1  | 3.7  | 173    | ×45         |
| `appendFileSync` × 10          | 10 MB                 | 5.9  | 12.0 | 3.3  | 4 530  | ×770        |
| `readFileSync(path, "utf8")`   | 10 MB                 | 25.2 | 26.8 | 6.0  | 25 200 | ×1 000      |
| `Float64Array`: fill, sum, map | 1M                    | 21.1 | 17.1 | 16.2 | 360    | ×17         |
| `Float64Array`: fill, sum, map | 10M                   | 159  | 132  | 115  | 3 240  | ×20         |

Typed arrays are the only data test where Nona stays within one order of
magnitude and scales linearly. JSON and files hit the same quadratic string
building: `JSON.stringify` of 3 000 objects takes 1.4 s and 1.7 GB; the full
300k-object / 30 MB scenario and the 100 MB file did not finish in 10
minutes, where Node, Deno and Bun take 0.1–0.7 s.

## 14–15. Function calls, closures, classes (v0.7.0, superseded)

_v0.7.0 numbers, superseded by [the v0.10.0 update](#update-current-release-against-node) (all rows except where it says otherwise)._

| Operation                                | N = 100k |      |      |      |             | N = 1M |        |
| ---------------------------------------- | -------- | ---- | ---- | ---- | ----------- | ------ | ------ |
|                                          | Node     | Deno | Bun  | Nona | Nona / Node | Node   | Nona   |
| Call `add(a, b)` × 10N                   | 5.3      | 7.6  | 6.1  | 375  | ×71         | 10.9   | 3 590  |
| Create and call N closures               | 21.3     | 18.1 | 20.6 | 872  | ×41         | 256    | 12 000 |
| `call` + `apply` × 4N                    | 9.1      | 10.8 | 5.2  | 656  | ×72         | 32.6   | 12 000 |
| Method through an inheritance chain × 5N | 5.3      | 3.7  | 5.8  | 354  | ×67         | 7.6    | 3 710  |
| Polymorphic call, 3 classes × 5N         | 5.5      | 8.6  | 15.5 | 532  | ×96         | 21.5   | 5 830  |
| `new Square(i)` × N                      | 14.9     | 9.0  | 13.7 | 774  | ×52         | 112    | 10 560 |

These scale linearly, so the gap here is the pure cost of a call without a
JIT: V8 and JavaScriptCore inline `add(s, i)` and cache the method lookup at
the call site, while Nona takes the generic path with a prototype-chain
lookup every time. `apply` with a fresh array per call is the exception that
grows faster than linear (×72 at 100k, ×369 at 1M), as does `new` with a
million live instances (777 MB RSS).

## Real-world code

The scripts above are micro-benchmarks written for Nona. [`bench/real/`](bench/real/)
runs unmodified libraries instead: `node bench/real/fetch.mjs` downloads
pinned versions from npm into a git-ignored `vendor` directory, and
`node bench/run.mjs --real` builds and runs them (measured 2026-10-03, Node.js
22.22.2, same machine, best of 3).

| Benchmark                                                       | Node | Nona   | Nona / Node |
| --------------------------------------------------------------- | ---- | ------ | ----------- |
| acorn 8.18.0 parses its own 233 KB source, first parse (ms)     | 117  | 1 604  | ×14         |
| … then 10 more parses (ms)                                      | 247  | 12 855 | ×52         |
| Whole program, wall time (s)                                    | 0.43 | 14.6   | ×34         |
| marked 12.0.2 renders a 200-section document, first render (ms) | 24   | 1 587  | ×66         |
| … then 5 more renders (ms)                                      | 53   | 7 716  | ×146        |

Both produce the same tree (32 757 nodes, `locations: true`). The first
parse is the closest to a real one-shot use: V8 has not optimized acorn yet,
so the gap is ×14; with the JIT warm it grows to ×52, about the ratio of the
call and closure benchmarks above.

marked compiles since class fields (#106). Its lexer matches anchored regular
expressions against the rest of the document, which was quadratic before #107
(162 s for the five renders). Before #114 the remaining gap, as for acorn,
was led by property lookup in linked property nodes; see the next section for
what shapes changed and what leads the profile now.

### Shapes and inline caches (#114)

Plain objects now keep their named properties in slots described by shared
hidden classes, and every `object.name` site has an inline cache keyed by
shape ([docs/object-model.md](docs/object-model.md)). Measured on 2026-10-07
on the same benchmarks, `main` (`ea6934b`) against the branch, interleaved,
best of 3 (2-core shared machine, so differences under ~5% are noise):

| Benchmark                                        | main              | #114   | Change |
| ------------------------------------------------ | ----------------- | ------ | ------ |
| acorn, first parse (ms)                          | 1 111             | 970    | −13%   |
| acorn, 10 more parses (ms)                       | 8 718             | 8 227  | −6%    |
| acorn, peak RSS (MB)                             | 229               | 99     | −57%   |
| marked, first render (ms)                        | 1 345             | 1 291  | −4%    |
| marked, 5 more renders (ms)                      | 6 940             | 6 747  | −3%    |
| marked, peak RSS (MB)                            | 53                | 43     | −19%   |
| self-hosted compiler, stage 1 → stage 2 peak RSS | > 5.8 GB (killed) | 3.6 GB |        |

A plain object with five properties is now one 192-byte block (40-byte heap
header, 72-byte object header, five 16-byte slots) instead of a header plus
five 72-byte property nodes; a million such objects take 209 MB of RSS
instead of 514 MB (Node.js: 93 MB). Executables grow by 2–4% (the cache
records and the shape runtime).

The issue asked for acorn and marked to run twice as fast; they do not.
Property lookup in plain objects is no longer what leads the profile; what
remains is outside the object model of plain objects:

- receivers that are still dictionary objects: function objects (62% of the
  dictionary-receiver cache lookups in acorn) and typed arrays (`.length`,
  28%);
- element access `a[i]`, which still goes through `rt.getProperty` and
  `rt.setProperty` and dominates the RegExp VM that marked spends its time in;
- variable cells (`readCell`), calls and the collector, which account for
  most of the rest, as in the call and closure benchmarks.

## HTTP server

Nona's own HTTP/1.1 implementation behind `node:http` (#115) against Node.js
22 on the same server program, [`bench/http/server.mjs`](bench/http/server.mjs):
`hello` (`res.end("Hello, World!")`, keep-alive), `json` (`JSON.stringify` of
a small object), `headers` (ten request headers read, five response headers
set), `close` (`Connection: close`, a new connection per request),
`upload16k` (a 16 KiB request body read with `data` events) and `big64k`
(a 64 KiB response). [`bench/http/run.sh`](bench/http/run.sh) builds the
server, runs it pinned to one CPU and drives it from another with
[`bench/http/load.c`](bench/http/load.c) (no dependencies), `wrk` or
`autocannon`, at 1, 32 and 256 connections, five runs of 3 s per cell after a
warm-up run, and prints the tables below (median of the runs, min–max, the
median p99 latency, and the servers' RSS). The per-request instruction counts
come from [`bench/http/profile.sh`](bench/http/profile.sh), which counts the
compiled server under QEMU answering 500 requests more (exact, independent
of the machine's noise).

### 2026-10-22 (#403, commit 93e6d9e3)

**Result: no cell reaches ×2.0 of Node.js 22 on this machine.** The best
ratios are ×1.67 (`big64k`, `load.c`, 256 connections) and ×1.64 (`json`);
a keep-alive `hello` is ×1.33–1.58 and the 16 KiB upload ×0.9–1.2. The
issue stays open; the table below says where each case stands and why.

Machine: Windows 11 host, 13th Gen Intel Core i7-13620H (16 logical CPUs),
the servers and the load generators running in WSL2 (Ubuntu, kernel
6.18.54.1-microsoft-standard-WSL2; no CPU governor is exposed), shared with a
person working on it (the spread of a cell's five runs is 5–25%). Node.js
v22.23.2 (the Linux x64 release binary, in the same WSL2 instance; there is no
newer Node.js on this machine), Nona 0.23.0 at commit 93e6d9e3, the server
built with `--target linux-x64 --module`. `bench/http/run.sh` with the server
on CPU 4 and the client on CPU 5, five runs of 3 s per cell after a 2 s
warm-up, `wrk` built from `wg/wrk` master (one thread), `load.c` compiled with
`gcc -O2`. `oha`, `bombardier` and `autocannon` are not installed here
(`GEN=autocannon` is supported; it runs in Node.js and saturates a CPU at a
few tens of thousands of requests per second, so it would measure itself).
Windows x64 (the native PE server) was not measured: the machine has no C
compiler or `wrk` for Windows, and the Node.js client of `client.mjs` is
slower than the servers (see "Windows" in [`bench/README.md`](bench/README.md)).

#### Instructions per request (QEMU, `bench/http/profile.sh`)

Exact and independent of machine noise. The "2026-10-19" column is the
counter of the superseded section below; since then `scripts/profile-runtime.mjs`
counts every instruction of a QEMU that prints one line per block (earlier
counts made with such a QEMU were too low), so the two columns are not on the
same scale: the `main`-to-now change of this branch is in the changelog.

| Case      | Before #403 | 2026-10-19 | Now (93e6d9e3) |
| --------- | ----------- | ---------- | -------------- |
| hello     | 88.5k       | 32.3k      | 30.3k          |
| json      | 93.7k       | 37.1k      | 42.0k          |
| headers   | 185.1k      | 74.9k      | 51.9k          |
| close     | 208.8k      | 70.1k      | 73.2k          |
| upload16k | 174.1k      | 83.8k      | 67.6k          |
| big64k    | 154.2k      | 99.2k      | 97.2k          |

(`json` and `close` rose against the 2026-10-19 column because of the
corrected counting, not a regression: on the same counter `main` before this
branch had 48.0k and 79.8k.) The remaining cost is flat: property reads that hit
(`rt.icGet`, 144–257 per request at about 30 instructions), calls
(`rt.invoke` and frame setup, 20–60 per request), the JavaScript of
`ServerResponse.end` and `ServerConnection.request`, and for `upload16k` the
collections that 16 KiB of body per request bring (about 12k instructions per
request); no single routine is above 15%.

#### Throughput and latency, `wrk` (1, 32 and 256 connections)

| Case      | Connections | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ----------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 1           | 5.5k (5.2k–5.6k)                | 6.4k (6.0k–6.6k)             | ×1.16       | 0.557 / 0.47        | 70 / 18             |
| json      | 1           | 5.8k (5.2k–6.5k)                | 6.2k (5.7k–6.4k)             | ×1.07       | 0.505 / 0.493       | 70 / 18             |
| headers   | 1           | 4.8k (3.2k–5.9k)                | 6.3k (6.0k–8.0k)             | ×1.32       | 0.94 / 0.607        | 69 / 24             |
| close     | 1           | 2.2k (2.1k–2.2k)                | 2.6k (2.4k–2.6k)             | ×1.16       | 0.479 / 0.501       | 68 / 18             |
| upload16k | 1           | 5.1k (4.6k–5.5k)                | 6.3k (5.9k–6.5k)             | ×1.24       | 0.446 / 0.498       | 70 / 18             |
| big64k    | 1           | 3.4k (3.0k–3.9k)                | 4.0k (3.9k–4.1k)             | ×1.17       | 0.632 / 0.484       | 73 / 18             |
| hello     | 32          | 46.5k (45.1k–51.0k)             | 63.6k (61.8k–65.7k)          | ×1.37       | 1.48 / 1.19         | 94 / 18             |
| json      | 32          | 45.6k (44.6k–47.0k)             | 57.9k (55.7k–59.9k)          | ×1.27       | 1.53 / 1.40         | 94 / 18             |
| headers   | 32          | 38.5k (37.2k–39.7k)             | 54.4k (51.6k–55.9k)          | ×1.41       | 1.89 / 1.40         | 79 / 24             |
| close     | 32          | 10.8k (10.6k–11.4k)             | 13.7k (13.2k–14.6k)          | ×1.27       | 3.81 / 3.06         | 74 / 18             |
| upload16k | 32          | 28.1k (26.0k–28.9k)             | 25.0k (24.4k–28.8k)          | ×0.89       | 2.51 / 3.21         | 97 / 18             |
| big64k    | 32          | 14.6k (14.2k–15.3k)             | 22.5k (21.8k–22.9k)          | ×1.54       | 4.47 / 2.56         | 102 / 18            |
| hello     | 256         | 42.7k (42.0k–43.6k)             | 67.6k (62.3k–68.5k)          | ×1.58       | 11.99 / 7.81        | 120 / 19            |
| json      | 256         | 39.8k (37.3k–41.6k)             | 60.3k (58.1k–61.5k)          | ×1.52       | 12.79 / 8.42        | 117 / 19            |
| headers   | 256         | 36.8k (36.7k–38.3k)             | 51.7k (48.9k–54.6k)          | ×1.41       | 13.56 / 9.99        | 103 / 25            |
| close     | 256         | 9.7k (9.4k–10.0k)               | 14.6k (14.3k–15.0k)          | ×1.51       | 31.59 / 21.22       | 81 / 19             |
| upload16k | 256         | 27.2k (26.3k–27.6k)             | 30.0k (28.5k–31.2k)          | ×1.10       | 18.54 / 16.60       | 140 / 20            |
| big64k    | 256         | 13.3k (12.9k–13.4k)             | 21.7k (20.9k–22.4k)          | ×1.63       | 36.89 / 22.50       | 122 / 19            |

#### Throughput and latency, `load.c` (1, 32 and 256 connections)

| Case      | Connections | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ----------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 1           | 7.3k (6.4k–7.8k)                | 8.2k (7.9k–9.7k)             | ×1.13       | 0.368 / 0.362       | 71 / 18             |
| json      | 1           | 6.8k (6.0k–7.5k)                | 7.5k (7.0k–8.4k)             | ×1.11       | 0.373 / 0.399       | 71 / 18             |
| headers   | 1           | 6.3k (6.1k–6.8k)                | 7.4k (6.8k–8.6k)             | ×1.18       | 0.428 / 0.488       | 68 / 24             |
| close     | 1           | 2.4k (2.4k–2.5k)                | 2.7k (2.6k–2.7k)             | ×1.10       | 0.534 / 0.469       | 68 / 18             |
| upload16k | 1           | 5.1k (4.9k–6.4k)                | 6.2k (5.5k–6.7k)             | ×1.22       | 0.506 / 0.577       | 72 / 18             |
| big64k    | 1           | 3.4k (3.3k–3.7k)                | 4.2k (3.1k–4.5k)             | ×1.22       | 0.561 / 0.593       | 73 / 18             |
| hello     | 32          | 50.8k (47.4k–51.6k)             | 67.5k (65.4k–70.4k)          | ×1.33       | 1.355 / 1.069       | 100 / 18            |
| json      | 32          | 49.0k (48.4k–49.9k)             | 64.2k (61.0k–65.6k)          | ×1.31       | 1.385 / 1.246       | 99 / 18             |
| headers   | 32          | 40.1k (39.6k–42.4k)             | 59.0k (56.6k–60.9k)          | ×1.47       | 1.729 / 1.290       | 80 / 24             |
| close     | 32          | 11.5k (10.9k–11.9k)             | 15.1k (14.8k–15.2k)          | ×1.31       | 3.605 / 2.790       | 80 / 18             |
| upload16k | 32          | 26.4k (25.7k–28.2k)             | 28.8k (28.2k–29.4k)          | ×1.09       | 2.545 / 2.565       | 95 / 18             |
| big64k    | 32          | 15.3k (15.1k–15.4k)             | 24.4k (24.0k–25.5k)          | ×1.60       | 4.267 / 2.410       | 100 / 18            |
| hello     | 256         | 45.2k (43.4k–46.4k)             | 70.6k (66.9k–76.3k)          | ×1.56       | 11.467 / 7.700      | 119 / 19            |
| json      | 256         | 37.5k (31.4k–41.6k)             | 61.5k (59.9k–62.4k)          | ×1.64       | 13.533 / 8.883      | 119 / 19            |
| headers   | 256         | 37.8k (34.9k–39.0k)             | 56.1k (53.1k–57.4k)          | ×1.48       | 13.456 / 9.539      | 103 / 26            |
| close     | 256         | 10.2k (9.8k–10.8k)              | 14.9k (14.4k–15.2k)          | ×1.46       | 31.705 / 21.180     | 74 / 19             |
| upload16k | 256         | 22.6k (21.4k–22.8k)             | 25.9k (25.8k–26.8k)          | ×1.15       | 22.437 / 19.825     | 139 / 20            |
| big64k    | 256         | 13.4k (13.1k–13.8k)             | 22.4k (22.0k–22.8k)          | ×1.67       | 36.279 / 22.960     | 116 / 19            |

#### Reading the tables

- **Cells at ×2.0 or more: none** (36 cells, 18 per generator). Highest per
  case at 32 or 256 connections: `hello` ×1.58 (wrk) / ×1.56 (load.c),
  `json` ×1.64 / ×1.52, `headers` ×1.41–1.48, `close` ×1.51 / ×1.46,
  `big64k` ×1.67 / ×1.63, `upload16k` ×1.10–1.15 (×0.89 at 32 connections with
  `wrk`, within its spread).
- **One connection** is ×1.07–1.32: every request is a round trip between two
  CPUs through the (virtualized) loopback, which costs both runtimes the same
  and dominates a request that takes 15–25 µs of user time.
- **Why the 2026-10-19 ratios (×2.1–3.3 with `wrk`) are not reproduced.** They
  were measured on a 2-vCPU cloud VM where Node.js served 12–14k req/s; on this
  machine Node.js serves 3–4 times as much (hello 43–51k) while Nona's gain in
  instructions is the same, so the fixed cost the two runtimes share — the
  kernel's `read`, `sendto` and `epoll_wait` (about 9 µs of system time per
  `hello` request on the cloud VM, more under WSL2's virtualized network
  stack) and the load generator on the other CPU — is a larger fraction of
  Nona's request, and a runtime that has cut its user-space time to a third
  cannot go beyond the kernel's share. Not measured separately on this
  machine (no `perf` here); the argument rests on the earlier system-time
  figure and on the ratios rising with the connection count, where one
  `epoll_wait` serves more requests.
- **Closest to the target:** `big64k` (the kernel copies 64 KiB per
  response for both) and `hello`/`json` at 256 connections. `close` is
  limited by connection setup in the kernel (about 14–15k connections per
  second for Nona, 10–11k for Node.js on this machine).
- **p99 latency** at these loads is 0.6–0.9 of Node's in most cells at 32 and
  256 connections (hello 256: 7.7 vs 12.0 ms with `wrk`), not the ½ of the
  target; with one connection and for `upload16k` it is within noise of
  Node's. The loads are saturating, not a fixed rate, so this is the queueing
  time at the saturation point; a fixed-rate measurement (wrk2) was not run.
- **RSS** after the runs: Nona 18–26 MB, Node.js 68–140 MB, so memory stays
  well below Node's (about a quarter or less).
- What would be needed for ×2.0 on `hello`/`json`/`headers`/`close`: roughly
  another halving of the user-space instructions (the profile has no single
  routine above 15%, so it means cheaper property reads and calls in general,
  or batching several requests per `epoll_wait`), and a fix for the upload
  path's per-request garbage.

### Superseded: 2026-10-19 (#403, first part)

Measured on 2026-10-19 at #403 (commit e382471a and the two commits after
it) on the Linux x86-64 cloud VM of the other tables (Intel Xeon 2.80 GHz,
2 vCPUs, 7 GB, kernel 6.18, no CPU governor exposed, shared with other
jobs: the spread of five runs is often 20% and single cells are sometimes
disturbed), Node.js 22.22.0.

#### Instructions per request (QEMU, `bench/http/profile.sh`)

| Case      | Before #403 | After #403 | Ratio |
| --------- | ----------- | ---------- | ----- |
| hello     | 88.5k       | 32.3k      | ×2.7  |
| json      | 93.7k       | 37.1k      | ×2.5  |
| headers   | 185.1k      | 74.9k      | ×2.5  |
| close     | 208.8k      | 70.1k      | ×3.0  |
| upload16k | 174.1k      | 83.8k      | ×2.1  |
| big64k    | 154.2k      | 99.2k      | ×1.6  |

QEMU counts every iteration of `rep movsb` as an instruction, so the
upload16k and big64k figures include about 16k and 65k for the body copy
that takes a few hundred cycles on the processor; without it they are about
68k and 34k. The kernel's share is the same for both runtimes: a hello
request costs the server process about 9 µs of system time (one `read`,
one `sendto`, a share of `epoll_wait`) and, after #403, about 10 µs of user
time (Node.js 22: 25 µs).

#### Throughput and latency, `wrk` (`GEN=wrk`, 32 and 256 connections)

| Case      | Connections | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ----------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 32          | 14.0k (13.0k–14.2k)             | 30.9k (28.1k–37.3k)          | **×2.20**   | 5.35 / 3.88         | 73 / 17             |
| json      | 32          | 13.0k (9.7k–14.5k)              | 29.5k (28.3k–32.0k)          | **×2.27**   | 6.44 / 3.59         | 73 / 17             |
| headers   | 32          | 12.4k (11.3k–13.3k)             | 17.2k (16.5k–19.4k)          | ×1.39       | 7.37 / 5.26         | 79 / 19             |
| close     | 32          | 6.6k (6.2k–6.7k)                | 13.9k (13.3k–14.0k)          | **×2.11**   | 10.10 / 6.05        | 72 / 17             |
| upload16k | 32          | 12.1k (11.8k–13.0k)             | 14.7k (13.7k–16.0k)          | ×1.22       | 6.69 / 5.60         | 77 / 17             |
| big64k    | 32          | 6.3k (5.7k–7.0k)                | 19.1k (16.1k–20.5k)          | **×3.02**   | 10.42 / 7.67        | 94 / 17             |
| hello     | 256         | 13.7k (11.7k–14.3k)             | 29.5k (23.8k–31.4k)          | **×2.16**   | 34.24 / 16.39       | 103 / 18            |
| json      | 256         | 12.9k (11.2k–13.5k)             | 28.0k (25.2k–29.0k)          | **×2.17**   | 29.74 / 18.45       | 103 / 18            |
| headers   | 256         | 12.4k (11.5k–13.3k)             | 17.6k (15.9k–18.9k)          | ×1.41       | 36.39 / 23.19       | 100 / 20            |
| close     | 256         | 7.2k (5.4k–7.7k)                | 15.6k (14.8k–17.3k)          | **×2.17**   | 60.11 / 36.34       | 78 / 17             |
| upload16k | 256         | 12.0k (10.7k–12.6k)             | 15.9k (15.0k–16.9k)          | ×1.33       | 43.12 / 25.11       | 137 / 18            |
| big64k    | 256         | 6.3k (5.7k–6.8k)                | 21.0k (18.2k–24.6k)          | **×3.32**   | 57.39 / 24.16       | 104 / 18            |

#### Throughput and latency, `load.c` (`GEN=load`, 1, 32 and 256 connections)

`load.c` keeps one request in flight per connection and costs the client
CPU less than `wrk`, so both servers reach higher rates with it; with one
connection every request is a round trip between the two CPUs, which costs
both runtimes about the same.

| Case      | Connections | Node.js req/s (median, min–max) | Nona req/s (median, min–max) | Nona / Node | p99 Node / Nona, ms | RSS Node / Nona, MB |
| --------- | ----------- | ------------------------------- | ---------------------------- | ----------- | ------------------- | ------------------- |
| hello     | 1           | 24.8k (24.5k–26.1k)             | 25.8k (22.6k–28.8k)          | ×1.04       | 0.151 / 0.124       | 75 / 17             |
| json      | 1           | 23.4k (20.8k–24.7k)             | 22.6k (20.6k–26.3k)          | ×0.97       | 0.141 / 0.134       | 74 / 17             |
| headers   | 1           | 17.3k (16.2k–19.0k)             | 17.4k (14.1k–20.2k)          | ×1.01       | 0.211 / 0.154       | 68 / 19             |
| close     | 1           | 7.2k (6.8k–7.9k)                | 8.1k (7.7k–9.0k)             | ×1.12       | 0.404 / 0.299       | 72 / 17             |
| upload16k | 1           | 12.8k (11.0k–15.0k)             | 15.9k (12.7k–17.0k)          | ×1.25       | 0.262 / 0.209       | 76 / 16             |
| big64k    | 1           | 6.3k (6.0k–6.5k)                | 10.2k (5.5k–11.0k)           | ×1.61       | 0.625 / 0.220       | 73 / 17             |
| hello     | 32          | 23.0k (22.3k–26.6k)             | 49.0k (44.6k–51.5k)          | **×2.13**   | 3.078 / 2.281       | 84 / 17             |
| json      | 32          | 22.4k (19.3k–24.5k)             | 39.5k (35.5k–42.0k)          | ×1.77       | 3.751 / 2.930       | 83 / 17             |
| headers   | 32          | 20.8k (17.2k–22.0k)             | 24.8k (22.8k–29.4k)          | ×1.19       | 3.508 / 3.795       | 77 / 19             |
| close     | 32          | 8.1k (6.2k–8.5k)                | 14.4k (13.6k–16.8k)          | ×1.78       | 9.466 / 5.812       | 71 / 17             |
| upload16k | 32          | 19.2k (17.8k–20.6k)             | 20.5k (16.7k–21.0k)          | ×1.07       | 4.332 / 4.303       | 93 / 17             |
| big64k    | 32          | 8.2k (7.0k–9.9k)                | 22.9k (19.8k–23.3k)          | **×2.78**   | 8.112 / 3.969       | 95 / 17             |
| hello     | 256         | 23.5k (19.1k–24.3k)             | 37.7k (35.3k–45.2k)          | ×1.61       | 23.653 / 13.760     | 106 / 18            |
| json      | 256         | 23.0k (20.3k–24.0k)             | 41.3k (36.3k–42.3k)          | ×1.80       | 22.768 / 13.223     | 110 / 18            |
| headers   | 256         | 20.9k (18.7k–21.9k)             | 28.1k (26.0k–29.3k)          | ×1.34       | 20.708 / 19.157     | 100 / 20            |
| close     | 256         | 10.1k (9.5k–11.2k)              | 15.8k (14.1k–16.8k)          | ×1.57       | 43.281 / 23.992     | 73 / 17             |
| upload16k | 256         | 17.8k (16.4k–19.2k)             | 18.5k (17.1k–19.5k)          | ×1.04       | 28.777 / 27.371     | 130 / 17            |
| big64k    | 256         | 8.1k (7.2k–8.9k)                | 20.6k (18.9k–21.7k)          | **×2.55**   | 46.071 / 24.553     | 105 / 18            |

(The 32-connection rows were re-measured after a first run was disturbed by
other jobs on the VM.)

A hello request on Node.js 22 cost about the same number of instructions
as on Nona before #403 (72k and 68k by callgrind at v0.9.0, 88k by QEMU on
the program above); after #403 Nona executes about a third of what it did.
Where a request's instructions go after #403
(hello, two connections under QEMU): `ServerConnection.request` (parsing
the head's results, the two message objects and the `request` event) 5.3k,
`ServerResponse.end` (composing and writing the head and body) 5.2k, the
event loop's poll, dispatch and microtask checkpoint 4k, the request's
completion 1.4k, `setHeader` 1.1k, the socket's read and write 1.7k; the
rest is spread over the stream and emitter methods. Property reads
(`rt.icGet`, 160 per request) and calls (`rt.invoke` and the frame setup,
60 per request) are a third of the total: the remaining distance to Node.js
on a single request is the cost of those operations, not of the HTTP code.
What #403 changed and what remains is in its pull request.

### Superseded: 2026-10-05 (v0.9.0)

| Case                                      | Node.js req/s | Nona req/s | p99 Node.js / Nona       | RSS Node.js / Nona |
| ----------------------------------------- | ------------- | ---------- | ------------------------ | ------------------ |
| hello (keep-alive, 13-byte body)          | 71–72k        | 61–70k     | 1.4–1.6 / 1.7–2.2 ms     | 80 / 16 MB         |
| json (`JSON.stringify` of a small object) | 66–68k        | 55–61k     | 1.6 / 2.0–2.2 ms         | 79 / 16 MB         |
| close (new connection per request)        | 25–27k        | 22–26k     | 4.3–4.6 / 4.1–4.6 ms     | 70 / 18 MB         |
| big64k (64 KiB response)                  | 20–21k        | **33–38k** | 4.5–5.2 / **2.7–3.0 ms** | 91 / 16 MB         |
| upload16k (16 KiB request body)           | 49–54k        | 41k        | 1.8–2.1 / 2.5–2.9 ms     | 78 / 16 MB         |

(50 connections, 4 s per case, an idle machine about twice as fast as the
VM above.) How the server and the runtime got there is described in the
pull request of #115 and the commits it lists.

## Where the time goes (v0.7.0 analysis)

_This is the v0.7.0 analysis. Causes 1 and 3 were fixed and 4 largely (see [the update](#update-current-release-against-node)); string copying, call overhead and allocation remain._

Grouping the ratios against Node by their cause:

1. **Linear property/element/Map storage** (issue #36): `Map`/`Set` ×7 000–18 000,
   `sort` ×523, matrix multiply ×857, `new Array(N)` ×143. Fixing the data
   structures turns these into the ~×30 of the surrounding code.
2. **Copying strings**: concatenation ×156, `join` ×470 with quadratic
   memory, `JSON.stringify` ×900, `readFileSync` utf8 ×1 000, `appendFileSync`
   ×770. A rope or builder representation, and bulk UTF-8/UTF-16 transcoding,
   address all of these at once.
3. **Promise job queue** ×53 000 and **BigInt multiplication** ×11 700 at 300
   digits: both are algorithmic, independent of code generation.
4. **RegExp VM** ×13 000: a bytecode interpreter written in JavaScript and
   itself compiled by Nona, so it pays the ×30 call overhead per instruction.
5. **No JIT**: calls ×70, closures ×41, classes ×50–100, allocation ×93–213,
   `fib` ×25, typed arrays ×17–20, array traversal ×18–37. Shape-based
   property access with inline caches (#114, [above](#shapes-and-inline-caches-114))
   covers plain objects; unboxed number arithmetic is the other usual answer
   in an AOT setting.
