# Profiling optimized native code

Use a profile to find hot callers, inlined bodies and loop latches. Counts
measure execution frequency. To measure elapsed time, run a separate build
without instrumentation. Both builds use the same optimizer settings.

## Collect and rank

From a checkout built with `npm run build`, create a writable directory
and compile for the host. For example, on Linux run

```sh
mkdir profiles
node dist/cli.js build app.js -o app --profile profiles
./app
node scripts/profile-report.mjs profiles/profile-123-456.bin --top 10
```

On Windows use `-o app.exe` and run `.\app.exe`. Substitute the actual file
name on either platform. The CLI resolves the directory at build time.
Add `--profile-cache` and/or `--profile-epochs` to the build for optional
diagnostics. Each requires `--profile dir`. Profiling supports one agent.
It cannot be combined with `--coverage` or `--call-stats`, which still
disable inlining and array pipeline fusion. Without profiling the compiler
skips indexing generated source spans and the native program contains no
profile map, counters or profile writer.

The native exit hook attempts a write on normal completion, runtime error
or `process.exit()`. The program keeps its exit code and output. A missing
directory, long path, failed write or abrupt termination can leave a missing
or truncated file. Keep the process status and file together for each run.
The file contains no indication of successful application termination.

The Node report command accepts one file and an optional
`--build-id <64 lowercase hex digits>` to pin a known map. It writes JSON
to stdout. Exit status 0 indicates a full snapshot, 1 indicates invalid
input with a diagnostic on stderr and no report, and 2 indicates a partial
snapshot with `complete: false`. Check `dropped` (events) and `omitted`
(cache records) before using a ranking. Increasing capacity may help.
Counters and epochs are decimal strings, including values above 2⁵³.

`sites` contains up to `--top N` observed sites (default 20), ordered by
total count descending then numeric site ID ascending. Each site's
`targets` uses the same order by count then target ID. `recorded` sums
all retained counts before filtering. Different operations can count
the same execution, for example a guard miss and the subsequent call.
`reads` ranks cache records grouped by site separately, by the sum of
their `reads` counters. Unavailable `reads` and `finalEpoch` are JSON null.

## Compiler and reader APIs

```js
import { compile } from "./dist/src/compiler.js";
import { readProfile, topSites } from "./dist/src/profile-reader.js";

const result = compile("console.log(1)", {
    fileName: "app.js",
    target: "linux-x64",
    profile: { directory: "profiles", capacity: 4096, epochs: true },
    propertyCache: { diagnostics: true },
});

// After saving and running result.image, supply that run's file.
function summarize(file, expectedBuildId) {
    const profile = readProfile(file, expectedBuildId);
    if (!profile.complete) throw new Error("Partial profile");
    return topSites(profile, 10);
}
```

`decodeProfile(bytes, expectedBuildId?)` accepts a Uint8Array. Both readers
return the map, individual rows, totals and optional diagnostics with
`bigint` counts. They throw on malformed data, mismatched identity or files
over 64 MiB. The compiler rejects layouts that exceed this limit, including
the header, map, counters and optional sections. Use the reader from the
producing compiler version. Save `result.profileBuildId` from a successful
profiled `compile` call to pin the linked build. The IR planner's
`ModuleIR.profile.buildId` is an intermediate ID.

## Version 1 format

All integers are unsigned little-endian. The file has no padding. There is
no end marker. Exact length, including every declared optional section,
establishes write completion. A version 1 file without diagnostics ends
after the counter table.

| Field           | Encoding                                                             |
| --------------- | -------------------------------------------------------------------- |
| Header          | ASCII `NONAPRF1`, u32 UTF-8 map byte length, u32 capacity            |
| Map             | UTF-8 JSON, version 1                                                |
| Loss            | u64 dropped count, u64 flag equal to 1 iff dropped is nonzero        |
| Counters        | Exactly capacity rows of u32 target, u32 site ID plus one, u64 count |
| Optional epochs | One u64 per counter slot in table order, then u64 exit epoch         |
| Optional cache  | One vector per `diagnostics.cache.sites` element, in order           |

The map contains `version`, native `target`, ordered `digests`, `sites`,
`nativeTargets` and `buildId`. Each script digest hashes the frontend
source as UTF-8 with SHA-256. Script zero is the entry script or module prelude. Modules
follow in graph order. Extra sources, including literal eval and Function
wrappers and CommonJS factory headers, follow the modules in order of
first use during lowering. Identical generated texts share an index.
Resolve `script` against `digests` and slice the
matching local source by UTF-16 offsets `[start,end)`. Generated wrappers
use frontend coordinates. Inline frames give the caller span and entered
function index, innermost first. The map excludes source text, paths,
keys, labels and addresses. Digests can still identify known sources.

`sites[id]` identifies an operation in physical function `owner`, IR
`block`, and, where applicable, operation index `before` or successor
block `to`. The [planner](../src/ir/profile.ts) computes the lowercase
SHA-256 IR ID from compact JSON in compiler field order over
`{nonaVersion, options, version, target, digests, sites}`. The reader tries
the eight combinations of `inline`, `arrayPipelines` and `module` because
v1 stores these booleans only in the hash. The native writer hashes the
runtime link selection, base image configuration and ordered symbol/target
ID pairs into `nativeTargets`. The configuration includes the effective
property-cache strategy and diagnostics, GC stress, register-loop policy
(`NONA_REGISTER_LOOPS=off` disables register loops), rejection policy,
realms, memory diagnostics and JSON buffer settings. An omitted cache
strategy and explicit `adaptive` select the same build. The final build ID
hashes compact JSON
`{irId, nativeTargets}` with SHA-256. The reader recomputes this ID and
rejects maps without the native digest, including earlier prototypes.
The ID does not authenticate the file or identify an individual execution.

- `entry` counts physical entries with target equal to the owner.
- `inline` counts selected guard successes and fused callbacks with the
  mapped target. Inlined code retains the original source and caller chain.
- `call` counts attempts before dispatch, including throws. `expected` is
  a prediction. At guarded `f.call` and `f.apply` sites, a builtin identity
  match counts `f` once, even if argument handling takes the slow path.
  A failed identity check counts the method actually loaded.
  Bound functions resolve to underlying code. Closures can
  share a target. Function indices identify entries. Realm-local copies
  of a function share its original target ID. High-bit IDs are
  opaque builtin or prelude targets valid only in the same linked image.
  The reader can validate their namespace but has no native symbol table.
- `fallback` counts generic transfers marked by explicit guards in the
  optimized IR. Backend-only checks, including `Math.imul` operand checks
  and non-inlined direct-call misses, emit no fallback event. A zero count
  therefore does not rule out execution of generic code.
- `backedge` counts taken loop latches, excluding initial entry. Spread
  loops point to the spread element and array destructuring rest loops
  point to the rest target. Latches retain their own loop
  spans and inline frames when optimization rotates a short-circuit test
  into multiple latches or gives nested loops a shared destination.
  Skipping an inner loop preserves the outer latch's origin.
  Both `fallback` and `backedge` use target `0xffffffff`,
  also used by calls with unresolved or non-callable targets.
- `read` identifies cache diagnostics only. It never occupies a counter slot.

All-zero slots are empty. Occupied pairs are unique, with positive counts.
The table uses a power of two from 1 to 65,536, defaulting to four times
the site count rounded up and clamped to 256–65,536. After at most 16
probes or when a count saturates, the event is dropped. The sticky flag
and saturating u64 dropped total expose this loss. At the u64 maximum the
total is a lower bound. Counts for missing pairs may be lost.

## Optional correlations

The map extension `diagnostics` has `version: 1`, boolean `epochs` and
optional `cache`. Its `layoutId` hashes the compact JSON fields
`{buildId, capacity, version, epochs, cache}` with SHA-256 to check the
physical cache order and declared sizes against the build. Without the
extension neither section is present.

**Property caches (#715).** `cache` contains `version: 1`, an ordered list
of numeric read site IDs in `sites`, and `omitted`. The writer snapshots
the first `capacity` user caches in emission order, skipping runtime preludes.
Realm copies share the original read site ID. Each physical cache consumes
one slot or adds one to `omitted` when full. Each vector contains 23 u64
counters in [layout order](../src/runtime/read-cache-layout.ts), from
`reads` through `generic` then `hit0` through `hit7`. The existing
[cache event semantics](own-read-cache.md) apply, including independent
shape counters per physical cache. Summed distinct counts can include
the same shape more than once. These native diagnostic increments may
wrap. The writer copies only counters, never pointers, keys, shape history
or the standalone stderr labels. A missing vector cannot be inferred from
a zero counter. The bounded snapshot does not reduce per-cache runtime
diagnostic storage.

**GC epochs (#722).** With `epochs: true` the last retained event for
each pair samples `rt.gcEpoch`. Zero denotes an empty slot. Samples must
be between 1 and the exit epoch inclusive. Epoch 1 precedes the first
collection. Each new marking pass advances the epoch. The cache event
`epochChanges` tracks shape invalidation separately.

For future GC diagnostics, retain a unique run ID alongside both outputs
in the collecting harness. Require matching run ID, build ID and the same
agent's GC epoch convention. Join a pair's `lastEpoch` to the interval
starting at that epoch, with epoch 1 representing startup. Reject cross-run
or incompatible data. Leave unavailable intervals unmatched. Never assign
the entire pair count to the last epoch or infer pause time from it. The
profile requires no GC diagnostics file or external consumer.

See the [reader tests](../tests/profile-reader.test.ts) and
[native fixtures](../tests/profile.test.ts) for Node comparisons, GC
stress, exit behavior and invalid input cases.

## Hosted workload evidence

The [Optimized profile validation workflow](../.github/workflows/optimized-profile.yml)
checks the exact pull-request head or dispatched commit independently on hosted
Linux x64 and Windows x64, with Node.js 26.9.0. It runs the focused IR and native
fixtures with GC stress disabled, then separately repeats the selected caller,
fallback, cache and epoch fixtures with GC stress enabled. The production timing
builds have GC stress disabled.

The workflow fetches the pinned Lodash 4.17.21, Marked 12.0.2 and Acorn 8.18.0
packages using [`bench/real/fetch.mjs`](../bench/real/fetch.mjs). The collector
runs the original `lodash.mjs`, `marked.mjs` and `acorn.mjs` from `bench/real`
with `SCALE=1`, records the input file SHA-256 digests and checks package versions.
It compares the complete optimized module IR before instrumentation, removing
only profiling metadata. The independent map supplies the expected build ID
for each snapshot. Both native builds use the same default optimizer settings,
explicit host target and `NONA_CACHE=0`, in fresh compiler processes. Only the
profiled build gets `--profile` (default bounded capacity, without optional
cache or epoch diagnostics).

Each runner makes four pairs per workload, alternating which mode builds and
runs first. Node.js runs the same workload before each pair. All three output
checksums must match, and the known phase timings are retained as numeric
measurements. Each build and execution has a separate process wall time and peak
RSS measurement. On Linux the helper uses `getrusage` for the reaped child; on
Windows it uses the child's retained process handle and `PeakWorkingSetSize`.
RSS and executable sizes are in bytes, wall and compilation times in milliseconds.
Profiled wall time includes the exit snapshot write. The repeated raw samples
in `raw.json` retain each build and run, while `report.json` summarizes median
ordinary and profiled values, absolute deltas and profiled/ordinary ratios.
Use the ordinary wall time for uninstrumented performance comparisons.

The [evidence validator](../scripts/verify-optimized-profile.mjs) checks host and
source identity, input digests, complete pairs, checksums, measurements, off-mode
payload absence and every snapshot against the independently planned build ID.
It uses the profile reader to reject malformed counters or incomplete files.
Each snapshot must show one main entry, one entry into the workload module
and a call or inline event from the pinned library source (the hashed
CommonJS wrapper for Lodash). The validator sums backedges at the measured
loop in the entry source. It requires 50,000 string-processing iterations
for Lodash, five renders for Marked and ten parses for Acorn. Lodash's
separate 50,000-iteration input setup cannot satisfy this check.
Bounded counter loss is retained explicitly and rankings with loss describe
only retained events. Optional diagnostics are disabled for the timing comparison.

After validation, the workflow uploads `raw.json`, all digest-checked binary
snapshots, `report.json` and `report.md`. The latter is also the job summary,
with the five highest-count sites from each repetition for all three workloads,
including module digest, UTF-16 span, target counts, inline chains and loss totals.
The JSON report retains the twenty highest-count sites per run and up to
five top sites from the library itself in `librarySites`. The module
labels refer only to the known benchmark files, with `?commonjs` indicating
Lodash's generated factory wrapper. Other scripts use their digest and index.
No executable, unfiltered program output, compiler log or absolute host path
is included in the uploaded evidence.

Measured top sites and overhead are generated by the first successful hosted
run of this workflow. This implementation checkout has no hosted measurements
yet. To reproduce or update the measured tables, use the artifacts for the exact
source commit and runner attempt, and retain the Linux and Windows results
independently.
