# RegExp compile cache boundary workloads (#744)

See the [investigation report](investigation.md) for the policy decision,
source pins, acceptance criteria and the hosted workflow.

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
- `cacheClears` counts the baseline's whole-map clears. `cacheEvictions`
  counts discarded pairs under either policy, excluding survivors.
  A failed miss at capacity triggers neither.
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
have separate phases. Only slices made during result construction enter the
`substring` phase. Parsing and matching keep their own slice time, including
case-insensitive comparisons and backreferences. The `substrings` and
`substringUnits` counters cover all phases.
The `matchStrings` phase covers global collection overhead. The fused native
digit-exec path, when available, has an opaque `nativeDigitExec` phase. A
diagnostic profile includes instrumentation overhead. Use separate timing
and retained-memory passes.

## Comparing policies

The default `clear` policy clears all 256 pairs on a successful miss at
capacity. The experimental `protect` policy stages the first 16 distinct
map hits since startup or the last overflow. Consecutive last-pattern hits
and verified global bypasses do no extra work. On overflow the staged map
becomes the active map and staging starts empty. A pair needs another map
hit to survive again. A purely cyclic scan above capacity can still miss
on every request.

The staging map holds references to active entries in separate flag buckets.
The limit is 256 distinct resident pairs total, plus metadata for up to 16
aliases. Promoting only these buckets drops all stale entries at once.
Insertion looks up the source again in the promoted map. The count limit
does not bound bytes, transient compilation allocations or other VM roots.

After building, import `regexpVmCacheSource` from
[`experiment.mjs`](experiment.mjs). Pass its result to `workloadSource`.
Use `regexpVmCacheSource(policy, "counts")` for profiles and
`regexpVmCacheSource(policy)` for elapsed time. The hosted driver checks these
standalone sources against the pinned experiment. Both measured compilers
predate the named-pair identity fix in #742. The [replica check](replica.mjs)
pins both versions of `indices`, including diagnostics, and compares the rest
of each VM in all six policy/pass combinations. Only that historical
compiler selects a policy for native fixtures. Each timing image contains
one policy without counters, history or release hooks. Leave
`NONA_MEMORY_DIAGNOSTICS` unset for timings.

## Retained memory

Run one case on Windows x64 or Linux x64 after building. The arguments are
the pair count, access trace and source layout (`shared` or `distinct`).

```sh
node bench/regexp-cache/memory.mjs 257 skewed shared
```

The probe prints one JSON line per policy and mode. Each policy gets one
executable with [private memory counters](../README.md#interpreting-the-storage-counters)
and a standalone VM without profiling history. Fresh processes replay the
same trace in compile-only and exec modes. Exec assembles lazy programs
and materializes results. Inputs are built at run time and the workload
frame returns before sampling, leaving no fixture array or saved matches.
Each process performs one full-root collection (command 3) after its
terminal cache operation. Compare raw post-collection values as follows.

- `cacheOnly` subtracts `released` from `populated`. The released control
  drops the maps themselves, their backing storage, protection metadata
  and cache shortcuts. Both controls keep the VM and search state alive.
- In exec mode `sharedSearch` subtracts `detached` from `released`.
  Detaching also removes the last search's compiled pattern, bytecode,
  data and search hints. The last pattern is resident on these traces.
  `includingSearch` subtracts `detached` from `populated`, counting shared
  objects once. Compile-only runs have no search overlap.

Differences use rounded managed allocation bytes (`allocatedRounded`,
including managed backing stores) plus outstanding native requests
(`nativeRequested`, including side tables). The raw snapshots include
both and the resident count immediately before release. Compare occupancy
alongside bytes, since the policies can end at different points in a fill.
The deltas estimate marginal storage. Shared globals, VM pools, fixed
closure slots and static image data can remain in both controls. Native
scratch space, lazy sweeping and allocator variation can affect small
differences. These numbers exclude diagnostic prefixes and OS allocator
overhead and cannot predict peak memory or RSS. The standalone core
does not measure native protocol shortcuts or arbitrary fixture graphs.

Run the focused generator checks after building:

```sh
node --test --test-concurrency=1 bench/regexp-cache/*.test.mjs
```
