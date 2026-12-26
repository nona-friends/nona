# Opt-in GC allocation and collection profiling

Compile with `CompileOptions.gcProfile: path` or `--gc-profile <path>`:

```sh
node dist/cli.js build bench/09_gc.js -o work/gc.exe --gc-profile work/gc.bin
# Run the native executable, then:
node scripts/gc-profile-report.mjs work/gc.bin > work/gc-report.json
```

The parent directory must exist. The CLI embeds an absolute path; API paths may
be relative to the executable's working directory. Each execution replaces the
file at exit. Use separate paths for concurrent processes. Empty paths and NULs
are rejected. UTF-16 output paths support non-ASCII names.

The compiler, allocator and collector establish this contract; the offline
reporter and profile consumers rely on it. [Native tests](../tests/gc-profile.test.ts)
cover final kinds, exact bytes, specialized property marking, survival, address
reuse, side-table destruction, stacks, cached/released mappings, real buffer
constructors/views, resize/transfer/detach, saturation, output/status, clocks,
caches and linking every native target. Local execution verifies Windows x64;
hosted `full-ci` and `gc-stress` must verify the other targets before merging.

## Scope and successful allocations

Version 2 extends collection profiling with attribution. It covers the main
agent's heap and all its realms. Test262 worker agents have their own heaps and
are excluded. Counters and scratch records are agent-local, single-threaded;
foreign threads must not call this agent's managed allocator. Shared-store totals
cover live stores allocated by this agent, including stores retained by aliases
after the original wrapper dies. The final owner updates the creator's counters
atomically, even from another agent. Borrowed stores created by another agent
are excluded.

Each successful `rt.alloc` or `rt.allocRaw` counts one physical managed block,
including recycled cells and reused large mappings. This is an allocation count,
not a count of OS mapping calls. The raw fast path is included; `rt.allocRawSlow`
delegates to the uninstrumented allocator implementation and never counts twice.

The producer must assign the final `H.kind` before another managed allocation or
collection/safepoint. The profiler finalizes the preceding allocation at the next
allocation, collection or exit boundary, after that assignment. The audited
producers include `objects.ts`, `object-header.ts`, `named-properties.ts`,
`environments.ts`, `functions.ts`, bound functions, array literals/elements,
map/weak entries, strings, symbols, value lists and buffer/view constructors.
Raw blocks remain raw. Headers may not change kind after that boundary. A future
producer that cannot meet this rule must explicitly finalize after initialization
before it allocates again. A fatal exit before a producer finishes initialization
cannot establish its intended final kind.

`allocations.byKind` contains all eleven final `HeapKind`s, including zero rows:
count, requested payload, 40-byte headers, alignment padding, aligned bytes,
accounted bytes and class slack. For small blocks, accounted bytes are the actual
size class; for large blocks they are aligned requested bytes. Large mapping
reservations are separate `largeReservationCharges` (cumulative charges per
allocation, including cache reuse), `largeCount` and 64-byte `largeHeaderBytes`.
Mapping/page rounding is never called class slack.

Static intrinsic objects/literals, stack records and optimized-away objects do
not call the managed allocator and do not count. Inline property slots/element
storage count inside their owning allocation, not as another block. Scratch
buffers made with the managed allocator count as raw even if short-lived. Host
heap scratch allocations outside the named side-table/metadata categories are
unmeasured; these fields are not total process RSS or the host heap's real size.
Counters continue exactly when sample buffers fill; they use unsigned 64-bit
words, without saturation detection beyond that range.

## Occupancy, survivors and storage ownership

`align16(requested payload + 40)` defines the comparable managed byte unit.
`beforeBytes` includes previous survivors plus subsequent allocations, excluding
cells already logically dead in an earlier epoch. `afterBytes` is reachable
survivor bytes from marking. `reclaimedBytes = beforeBytes - afterBytes` is
logical reclamation. It is neither an RSS decrease nor bytes physically released.
Do not subtract the allocator's `rt.liveBytes` from marking's count: allocation
charges size classes, whereas marking sums aligned requests.

`storage.collections` retains before/after snapshots for the first 256 collections;
`storage.final` is captured at exit. Their fields distinguish:

| Fields                                                                                             | Definition                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `occupiedPayloadBytes`, `occupiedHeaderBytes`, `occupiedAlignedBytes`, `occupiedAccountedBytes`    | Every carved, non-free cell and active large block, including earlier dead cells awaiting sweep. Accounted bytes use class size for cells and aligned request size for large blocks.                                                                             |
| `accountedPayloadBytes`, `accountedAlignedBytes`, `accountedCellBytes`                             | Current-epoch blocks only. Before GC: previously surviving/new blocks; after GC: reachable survivors. The final snapshot is accounted occupancy since the last GC, not a fresh reachability analysis.                                                            |
| `pendingSweepAlignedBytes`                                                                         | Physically present blocks whose marks belong to an earlier epoch; already logically reclaimed.                                                                                                                                                                   |
| `chunkReservedBytes`, `activeLargeReservedBytes`, `cachedLargeReservedBytes`                       | Full allocator mappings, including headers, slack and unused space; cached large mappings remain reserved after logical death.                                                                                                                                   |
| `generatorLiveBytes`, `generatorPooledBytes`                                                       | Whole 1 MiB guarded stack mappings owned by generators or held in the reuse pool. Pool bytes are reserved but not live generator bytes.                                                                                                                          |
| `propertyTableBytes`, `elementTableBytes`, `mapTableBytes`                                         | Successful host-heap requested bytes currently held by side tables, including table headers/capacity. Includes static owners; excludes inline tables. Decrements only after successful host free. Dead owners can retain these bytes until deferred destruction. |
| `allocatorMetadataBytes`                                                                           | Allocator static state and the current page-map table's requested bytes; host allocator overhead is unknown.                                                                                                                                                     |
| `collectorMetadataBytes`, `collectorMetadataPeakBytes`                                             | Collector static data plus current/peak pending ephemeron-table requested bytes. The peak includes old and replacement tables during growth.                                                                                                                     |
| `profilerMetadataBytes`                                                                            | Exact emitted mutable/read-only profiler data, including fixed sample arrays, scratch state, output path and source-name records; excludes machine code.                                                                                                         |
| `ordinaryBufferLogicalBytes`, `ordinaryBufferCapacityBytes`, `ordinaryBufferDetachedCapacityBytes` | Sum of logical byte lengths and backing requested capacity of current-epoch ordinary ArrayBuffer owners, with detached retained capacity identified separately. Views add no backing-store count.                                                                |
| `sharedCapacityBytes`, `sharedAllocationBytes`                                                     | Live externally owned shared backing capacity and host allocation requested bytes, respectively. The latter includes the 32-byte ownership header for every store. The last wrapper releases both counts; shared stores never enter managed reclaimed bytes.     |
| `releasedMappingBytes`                                                                             | Cumulative successful `rt.unmapPages` requests returned/decommitted through the platform adapter. Cached mappings, chunk cells reused by sweep and side-table frees are not OS mapping releases. Generator stack releases are outside this counter.              |

Ordinary buffer backing stores are managed raw blocks and count once across any
number of TypedArray/DataView views. Resizable buffers reserve their maximum
requested capacity up front; resize changes logical length without reallocating.
Ordinary transfer creates another store and structured-clone transfer moves
the existing pointer. Detachment clears the source's ownership, so the
detached-capacity field is zero for these operations. A backing store remains
part of managed reachability while its owner retains it. Shared stores have no
GC header; reserved capacity is counted once regardless of logical length or
the number of wrappers, until the final owner is released. See the
[backing-store ownership contract](runtime-memory.md#buffer-backing-store-ownership).

`reservedBytes` sums chunk, active/cached large and live/pooled stack mappings.
It excludes host allocations, shared stores and image data. `externallyOwnedBytes`
is `sharedAllocationBytes`, not OS-reserved shared pages or a subset of managed
survivors. The storage categories overlap deliberately (for example payload lies
inside a mapping); never add every field to estimate RSS.

Snapshots walk the heap without allocating or marking. Before-collection scans
run before the first pause clock; after scans and survival accounting run after
the final pause clock. Their overhead and cache effects still affect total
program time. They do not change collector thresholds or `rt.liveBytes`.

## Survival, allocation sites and latency

The first 4,096 successful allocations retain 64-byte lifetime records:
allocation ID, birth epoch, final kind, requested bytes, bounded site ID,
number of collections that marked the block, and logical death epoch (null if
not observed dead). Address lookup is validated before reading a sampled block;
dead records are terminal. Reusing an address creates another allocation ID and
cannot revive the old record. Sample pointers live outside precise roots and do
not keep objects alive. Survival accounting reads the completed collector marks,
including the specialized property-chain marker, after the last pause clock.

`survival.byEpoch` classifies sampled first/repeated marks and deaths with/without
prior survival for retained storage epochs. Lifetimes provide the corresponding
bytes and sites. `survival.droppedSamples` counts all later allocations omitted
from this prefix; this is not a statistically representative sample. An allocation
still alive at exit has an incomplete lifetime. Prefix data can be dominated by
startup and cannot alone support conclusions about an entire sustained workload.

Site 0 is unknown, counted in `allocations.unknownSiteCount`. IDs 1–2047 identify
runtime allocation producer functions; 2048–4095 identify compiler functions
that directly emit allocation calls. Additional sites fall back to 0. Runtime
helpers are attributed to their producer, not to an inferred JavaScript caller
or stack trace. Compiler metadata supplies script paths, function names and
UTF-16 start/end offsets where available; synthetic/prelude sources may be null.
The embedded maps are resolved offline in `allocationSites`; the timed path does
not resolve names or walk source data. IDs are local to this executable, not
stable across builds. These are function-level sites, not expression-level sites.

The first 1,024 successful allocations retain 64-byte latency samples with
allocation ID, GC epoch, site ID, raw/zeroed entry, request size, start/end ticks
and delayed chunk-sweep ticks. Both raw fast/slow and zeroed paths are covered.
`allocationLatency` gives sample/drop counts, raw samples and nearest-rank
p50/p95/p99/max statistics for inclusive allocation and its sweep component.
After saturation, later allocations increment drop counts without allocation
clock calls; exact kind/byte counters still continue.

The inclusive interval starts after previous-kind finalization and ends just
after the physical allocator returns. It includes zeroing, mapping, free-list
work, all `rt.sweepClass`/`rt.sweepChunk` calls, clocks and delayed-sweep event
bookkeeping. Class attribution, current allocation sample copying and kind
finalization are outside it. `sweepNs` sums the enclosed delayed chunk intervals;
class-list dispatch and event-copy overhead remain in inclusive latency. It is a
component, not another interval to add to allocation time. Delayed events carry
the same allocation ID and GC epoch; a standalone sweep has a null allocation ID.

## Clock and collection boundaries

The runtime uses `QueryPerformanceCounter` and `QueryPerformanceFrequency`
through existing platform adapters. Windows uses QPC; POSIX adapters supply their
monotonic clock through that ABI. Frequency is queried once at `rt.init`. Events
retain integer ticks; the reporter converts differences to nanoseconds. Wall time
includes OS descheduling. Failed clocks/frequency are counted; invalid or
non-monotonic timing becomes null, not a plausible duration.

Six collection clocks delimit five disjoint phases:

| Field                | Interval                                                                   |
| -------------------- | -------------------------------------------------------------------------- |
| `rootMarkNs`         | Epoch/count setup, root discovery, strong and ephemeron-triggered marking. |
| `weakProcessingNs`   | Pending ephemeron-table release and pruning dead weak entries.             |
| `largeBlockNs`       | Large-block destruction and release/cache processing.                      |
| `sweepPreparationNs` | Free-hook/unswept-list setup and eager generator/GC-stress sweeping.       |
| `finishNs`           | Installing live counts, invalidating caches and updating thresholds.       |

`durationNs` spans all phases, ending before survival/snapshot/copy bookkeeping.
Timestamp overhead is included; no subtraction is attempted. Delayed chunk
sweeps outside collection have separate counts/percentiles; eager sweeps stay in
`sweepPreparationNs`. Neither delayed sweeps nor allocation samples enter pause
percentiles. Nearest rank uses `ceil(p*N)` (one-based). Empty distributions have
null p50/p95/p99/max. Invalid events are counted and excluded from statistics.

## Bounds, overhead and exit behavior

Native storage is fixed: 4,096 collection/sweep events (80 bytes each), a 328,704
byte attribution block (including 4,096 lifetimes and 1,024 latency records), and
256 pairs of storage snapshots (424 bytes each), plus header/scratch/counters and
bounded function/source records. Buffers never grow. Each category has independent
sample/drop counts. Collection/sweep counts continue after their shared event
prefix fills. `percentileAccuracy` distinguishes `exact-recorded-ticks`,
`retained-prefix-only`, `incomplete-output`, `interrupted-collection` and
`invalid-clock`; allocation latency has its own accuracy field. “Exact” refers
to the recorded ticks/rank calculation, not physical nanosecond accuracy.

Enabled overhead includes allocator wrappers, producer-ID stores, exact counter
updates, up to two clocks per sampled allocation, six per collection, two per
delayed chunk, pre/post heap walks, bounded survival lookups and record copying.
Pending ephemeron/side-table accounting adds bookkeeping inside collector work;
that enabled overhead is included in phase times. All name resolution, sorting,
percentiles and JSON formatting run offline. No file I/O occurs in measured
regions. Disabled builds emit no profiler wrappers, instructions, data, name
records, exit adapter or profiler-only imports. Runtime/image caches distinguish
configuration and output paths.

The [hosted comparison protocol and evidence record](gc-profile-bench-2026-12-16.md)
uses `bench/09_gc.js`, json-big and sustained HTTP, with a prechange off baseline
and interleaved current off/on builds. It preserves raw profiles, paired overhead,
disabled-size comparisons and sampling limitations. The measured overhead supports
keeping diagnostics opt-in. Representative lifetime and sweep sampling is needed
before selecting a collector experiment for [#722](https://github.com/nona-friends/nona/issues/722).

The writer composes with `rt.exitHook` and coverage, once before disposal on
normal return, `process.exit`, `process.exitCode`, reported errors and `rt.fail`.
Explicit status is preserved; stdout is unchanged. Open/write/short-write/close
errors produce a best-effort stderr warning and preserve application status;
there are no retries or calls to `rt.fail`. Raw FFI termination, OS signals and
forced termination do not guarantee output. Exit during collection marks the
interruption and omits an unfinished collection. Final attribution may then be
partial; do not interpret it as a completed heap census.

## Binary format and offline compatibility

All numeric words are uint64 little-endian. Version 2 is `NONAGCP2`, an 80-byte
header, retained 80-byte collection/sweep records, attribution, storage snapshots,
two length-prefixed UTF-8 JSON site maps and footer `GCPEND02`. The footer means
writes were accepted, not fsync/durable storage. The reporter also reads the
preceding `NONAGCP1` format (same header/events, then `GCPEND01`, no attribution).

Header offsets: 8 frequency, 16 completed collections, 24 delayed sweeps, 32
retained events, 40 dropped events, 48 clock failures, 56 capacity (4096), 64
record bytes (80), 72 active/interrupted collection (0/1). Event offsets: 0 kind
(1 collection, 2 delayed sweep), 8 epoch, 16/24 before/after aligned bytes for
collections; offset 16 instead holds the allocating ID (0 standalone) for v2
sweeps. Clocks are at 32,40,48,56,64,72; sweeps use only 32 and 72.

The 328,704-byte attribution block starts `GCPATTR2` and its size at offset 8.
Offsets 16/24/32/40 are total allocations and pending pointer/class charge/site;
48/56 lifetime sample/drop counts; 64/72 latency sample/drop counts; 80 cumulative
sweep ticks; 88/96 storage sample/drop counts; 104 pending lifetime index;
112 released mapping bytes; 120 unknown-site allocation count. Pending scratch
fields are implementation state, not additional allocations or roots.

At offset 128 are eleven 48-byte kind rows in `HeapKind` numeric order: count,
requested payload, aligned bytes, accounted bytes, large reservation charges,
large count. At 672 is the final 26-word storage snapshot in the order listed by
`gcStorageNames` in `src/runtime/gc-profile-storage.ts`. Lifetimes start at 1024
(4096 × 64): raw pointer, ID, birth, death (0 alive), marks, kind, request, site.
Latency starts at 263168 (1024 × 64): ID, epoch, site, start, end, sweep ticks,
entry (0 zeroed/1 raw), request. The raw pointers are not exposed by the reporter.

Next are 256 fixed 424-byte storage records: epoch, 26 before words, 26 after
words. The runtime and compiler maps each have an eight-byte UTF-8 byte length
followed by JSON. Readers must check layout, lengths, counts, completion and
clock validity. JSON integers outside the safe exact range are rejected. Intact
headers with truncated output retain available whole events and set
`outputComplete:false`; the CLI exits 1. Invalid formats/counts are errors.
Overflow alone does not fail the CLI: inspect each category's drop/accuracy data.
