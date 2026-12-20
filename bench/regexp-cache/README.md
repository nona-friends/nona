# RegExp compile cache boundary workloads (#744)

`boundaryWorkloads()` in `workload.mjs` yields the cross product of 1, 32,
255, 256, 257 and 512 source/flag pairs, three deterministic access traces,
and two source layouts (distinct sources or groups of four with different
flags). Cyclic traces repeat the entire set three times. Skewed traces also
repeat a small hot set between accesses. Hot-plus-one-off traces revisit the
hot set while touching each remaining pair only once.

`workloadSource(workload, vmSource, mode)` generates a standalone program
using a fresh VM core. Use `regexpVmSource` or `regexpVmDiagnosticSource`
from the built compiler. `compile` mode performs only lookups and compilation;
`exec` mode additionally matches and materializes a capture on every request.
Both report requests, checksum, elapsed time and the opt-in profile. Each
core lookup is attributable to exactly one trace entry. The generator is for
the synthetic boundary investigation; native protocol workloads also need to
account for constructor validation and verified global collection.

The diagnostic counts have the following meanings.

- `lastPatternHits`, `mapHits` and `cacheMisses` partition calls to `compile`.
  `verifiedGlobalBypasses` counts the separate fast path that uses a verified
  recent global pattern without calling `compile`.
- `firstCompilations`, `recompilations` and `failedCompilations` partition
  misses by successful first compilation of an exact pair, successful repeat
  compilation of that pair, or a throwing compilation attempt, respectively.
- `cacheClears` counts whole-map clears. `cacheEvictions` counts the pairs
  removed by those clears. A failed miss at capacity triggers neither.
- `residentPairs` and `peakResidentPairs` count map entries by exact pairs.
  The last-pattern and recent-global shortcuts may alias entries, and other
  VM references may keep objects alive. These gauges measure map occupancy.

Reset starts a new measurement interval with zero event counts and the current
resident count as both gauges. It preserves the cache, lazy programs and
successful-pair history, so recompiling a pair first seen before reset is
still classified as recompilation. Use a fresh core for an independent cold
run. History retains the original source and flag strings for successful pairs
only, independently of the production 256-pair map; it can grow beyond the
cache bound and must be accounted for in memory measurements. The history and
hooks are stripped from ordinary compiler and prelude sources.

The existing exclusive timings now distinguish `compile` (lookup/insert and
diagnostic accounting), `compileUncached` (parsing and analysis), `assemble`
(lazy bytecode), `prepare`, `execute`, `search`, and `run`. Capture copying,
result construction (`resultMaterialization`), indices and result substrings
have separate phases; parser substrings are included in compilation time.
The `matchStrings` phase covers global collection overhead. The fused native
digit-exec path, when available, has an opaque `nativeDigitExec` phase. A
diagnostic profile includes the instrumentation overhead; use an ordinary
build to measure elapsed time and retained heap bytes independently.

Run the focused generator checks after building:

```sh
node --test --test-concurrency=1 bench/regexp-cache/workload.test.mjs
```
