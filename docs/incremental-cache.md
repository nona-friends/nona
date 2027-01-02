# Incremental compilation and persistent module caching

The Node CLI persistently reuses application parsing, validated module
resolution, module-local binding, lowering, optimization and safe x64 emission
([#740](https://github.com/nona-friends/nona/issues/740)). These stages are enabled
by default and are separate from the existing runtime base-image cache. Graph
discovery, import/export linking, whole-program input analysis and final
executable layout still run. Source and package metadata must still be read and
hashed; caching reduces compiler work, not all filesystem traffic.

```sh
node dist/cli.js build app.mjs -o app --target linux-x64 --cache-stats
# Use --target win32-x64 and -o app.exe on Windows.
```

An unchanged build can reuse all eligible stages. A leaf edit preserves unrelated
parsing and local scope analysis, while transitive binding identities and affected
IR/optimization entries change. Export and resolution changes relink consumers.
Shared frame layouts, whole-program optimization budgets and emission allocation
prefixes can conservatively invalidate additional work. This is not a guarantee
of recompiling exactly one module or of a speedup for every project.

## Frontend producers

An embedding host enables reuse through `CompileOptions.frontendCache`, or
`NodeHostOptions.frontendCache` for an explicitly constructed `NodeModuleHost`:

```ts
import { compile } from "./dist/src/compiler.js";
import { fileStageCache } from "./dist/src/incremental-cache-store.js";
import { sourceContentHash } from "./dist/src/incremental-cache-keys.js";
import { compilerFingerprint } from "./dist/src/cache.js";
import { nonaVersion } from "./dist/src/version.js";

const store = fileStageCache();
const frontendCache = {
    store,
    compiler: { version: nonaVersion, build: compilerFingerprint() },
    hash: sourceContentHash,
};
const result = compile(source, {
    fileName,
    target,
    frontendCache,
    emissionCache: frontendCache,
});
const statistics = store.statistics();
```

The host supplies a stable content hash and complete compiler identity; frontend
code imports neither Node crypto nor the disk store. Parsing keys include source
content and script/module mode, independently of conditions, target and future
profile/code-generation assumptions. Payloads contain pristine, unbound ASTs and
references identifying computed members, whose parser metadata otherwise lives
in a WeakSet. Every consumer gets a fresh mutable graph before eval/Function
lowering, pruning or binding. Replaying the AST usage walk restores candidate
strings and dynamic-key interactions across sources; cached usage booleans would
lose this information. Builtin replay runs inside the existing detached usage
collection so unused exports do not eagerly select runtime parts.

Source-only payloads also retain ordered static/dynamic requests, CommonJS
require/resolve/export/reexport analysis, createRequire analysis and JSON syntax
validation. CommonJS facades, factories and createRequire tables are synthesized
again from the current dependency graph. Their dependency-sensitive ASTs and
request analysis are not reused under raw-source keys. Generated facade text may
reuse parsing under its own complete content hash. Module paths, source text and
CommonJS wrapper span adjustments retain their existing attribution behavior.

The Node resolver keys each ordered receipt by requester, specifier,
import-versus-require kind and filesystem namespace. Bare packages, self-references
and `#` imports also include the ordered conditions because they can select
conditional `exports` or `imports` targets. Direct paths (`.`, `..` and specifiers
starting with `./`, `../` or `/`) only probe files, extensions, directories,
`main` and index files, then resolve the real path on success. Their storage
keys use an empty condition list, so a condition change can reuse both
successful and negative lookups.

Before accepting a hit the resolver replays every file and directory probe,
package-content hash (including absent package files) and realpath result or
failure. This detects package edits, new files and directories, higher-priority
extensions, removed files and changed symlink targets. A mismatch is a
`resolution-changed` miss and the receipt is replaced best effort.
Every request records its own package reads even if earlier requests memoized
the same packages. `NodeResolver.receipts` and the content identities used by
binding manifests retain the current ordered conditions even on a direct path
hit. Consumers must use these validated identities for dependency tracking.
A storage key alone cannot establish that the probes or conditions are unchanged.

`NodeFileSystem.cacheIdentity` opts a custom filesystem into this contract: its
read, isFile, isDirectory and realpath operations must reliably describe the
named namespace, and the identity must change when its semantics change. Without
it, persistent dependency-sensitive resolution is bypassed. Arbitrary
`ModuleHost.resolve`/`program` hooks are always called afresh; source parsing can
still be reused. The physical adapter implements the probe contract. Source
files and package metadata are still read and hashed; read observers run after
successful physical reads, including receipt validation, and their failures
propagate. Entry overrides and synthesized IDs are never physical reads.

[`tests/incremental-frontend.test.ts`](../tests/incremental-frontend.test.ts),
[`tests/compiler-inputs.test.ts`](../tests/compiler-inputs.test.ts) and
[`tests/modules.test.ts`](../tests/modules.test.ts) check fresh-process hits,
condition changes without reparsing unchanged source, cycles, JSON, dynamic
imports, createRequire, metadata/negative probes/realpaths, deferred builtin and
computed-property linking, repeat-build isolation, diagnostic equality and
byte-identical cached/uncached ELF output under the same build conditions.

## Binding ownership and reconstruction

`bind` separates module-local scope analysis from import/export linking. The
binding-stage payload owns one transformed, pruned module AST, its scope maps,
storage bindings, functions, declarations, computed-member metadata and unlinked
import placeholders. Its key includes the compiler fingerprint, the complete
effective AST (including synthesized CommonJS tables and builtin pruning), the
module path and the classic script's symbolic global environment. A change to a
dependency's source, exports or resolution does not evict an unchanged module's
local scope analysis. A change to that module's effective AST does. Target-specific
builtin sources participate through their resulting AST; optimization flags and
future profile identities do not belong to this local key.

The binder establishes the following guarantees for IR lowering and future
dependency-sensitive cache consumers:

- Persisted storage and function indices are relative to the module's own
  arrays. Script references use names and import placeholders have no resolved
  slot. Payload validation checks ownership, index ranges, function references
  and binding maps before reuse. No cached graph-wide slot is trusted.
- Every build gets a fresh mutable graph. Cloning preserves AST aliases,
  `functionNodes`, declaration/known-function identity, capture references,
  lexical scopes, `with` chains, Annex B bindings and computed-member metadata.
  Binder annotations for private names and nested `super()` calls stay attached
  to the same cloned AST nodes. Cache hits do not suppress parsing usage replay,
  host resolution, synthesized-program hooks or source/metadata read observers.
- Reconstruction allocates all namespace/meta slots, all default-expression
  slots, then module storage in current discovery order. Functions and main-frame
  locals are rebased in that order; script globals are rebound by name and module
  writes propagate to the current script bindings. Inserting or removing a
  module therefore cannot retain stale global, frame, owner or function indices.
- Import/export linking always runs on the current graph, after local results
  are reconstructed. It resolves live imports, export aliases, namespace getters,
  ambiguous star reexports and cycles, and restores FFI import annotations.
  Namespace getters are generated afresh in sorted export-name order. Static
  failures remain compile errors; dynamic-only failures remain deferred. Local
  binding diagnostics are attributed to the module path.

Each `BoundModule.binding` exposes the local stage's complete cache key as
`localIdentity`, a dependency manifest and a
complete binding `identity` when caching is configured. The manifest contains
source and local-stage identities, export declarations and resolved edges,
validated receipt **content** identities, consulted package hashes (including
validated absences) and the reachable dependency closure. Entries use module
paths and symbolic declarations rather than global indices. The closure visits
each module once and sorts its entries before hashing; it handles cycles without
recursive hashes. A leaf edit invalidates binding identities of its transitive
consumers while unrelated identities and unchanged local analysis remain reusable.
This is deliberately conservative: dependency body edits can change the complete
identity even if the exported names stay the same.

The Node host supplies resolver and package evidence after graph discovery, so
CommonJS factories and createRequire tables can finish adding receipts first.
Custom hosts may omit `bindingDependencies`; their `resolve`, `read` and `program`
hooks still run, and binding keys use the effective AST they return. Without a
validated resolver contract, manifests describe the observed graph only; they
must not be treated as permission to skip future custom-host discovery.

`statistics().binding` counts local-analysis lookups, including cache bytes read,
misses, disabled bypasses and invalid payloads. It does not claim reuse of graph
linking. A new content-addressed key reports `missing` unless the host supplies
previous-request evidence; the CLI supplies the bounded receipts described below. Source and metadata read bytes remain
attributed to the parsing and resolution producers; no physical reads are charged
again merely for binding or hashing a manifest. The storage limits, cleanup and
`NONA_CACHE=0` behavior below also apply to binding entries.

The focused frontend tests compare complete cached/uncached binding graphs and
deterministic images, including fresh compiler processes, leaf/shared edits,
graph insertion/removal, changed exports, ambiguous reexports, cycles, condition
and package edits, script globals, private fields, nested `super()` calls and
invalid local indices. Emission and project measurements have separate checks
described below.

## Lowering and optimization ownership

`CompileOptions.frontendCache` also enables the IR producers in `src/ir/lower.ts`.
The lowerer caches individual module evaluation bodies, namespace factories and
functions, including generated getters. A classic script without modules can
reuse its entry body too. Registration of the current module graph, static and
dynamic dependency tables, deferred link errors and initial evaluation order
remain deterministic program assembly and always run again.

Module lowering uses the binder's `localIdentity` together with the current
linked context. The binder still computes the full transitive identity and
relinks imports on every build. The context includes direct request specifiers
and resolved paths, plus the actual storage slots, lexical checks and FFI
annotations of reachable bindings, including targets reached through re-exports.
A dependency body edit or a change to resolver evidence alone can therefore
leave consumer lowering reusable. A changed resolution path or a different
linked binding invalidates the affected context. Whole-program optimization
still sees every changed body.

The context also covers the unit's AST, computed syntax, scope maps, declarations,
functions, capture owners, script strictness and source text, namespace/meta
storage and shared main-frame layout. All producers in a module share this
context. An edit can invalidate the whole module, and layout changes can affect
other modules because lowering embeds storage indices and function labels.

Each cached lowering pass groups functions and declarations by owner and
indexes the binder's maps once. Each source unit selects its reachable nodes
in the original map order. Generated namespace getters keep their script
source attribution, but the cache groups each getter and its synthetic
`#export` reference with the exporting module. A change to one getter's span
therefore leaves getters in unrelated modules reusable. These indexes live
for one compilation. A new graph builds its own indexes even when all lowering
entries hit.

Each lower producer uses a private template-slot counter and FFI table, rather
than inheriting earlier producers' allocation state. Cache payloads retain local
template relocations and local FFI declarations. Program assembly replays these
in the existing body/namespace/function order, allocates template globals after
bound globals, and deduplicates FFI declarations using the existing library,
symbol and signature rules. The first declaration retains its span and library
spelling. Module and function source ranges are assigned from the current graph;
property source-script annotations are restored before cross-function inlining.
Both cached and uncached lowering use this same assembly path.

The current graph establishes these optimization inputs on every build:

- `localizePrivateModuleConstants` scans all current global accesses before
  converting eligible private module globals to frame slots. Its resulting
  function IR participates in local optimization keys.
- `initializedCaptures` recomputes its fixed point from all current creators.
  A local `optimizeFunction` entry uses the actual localized function and exactly
  that function's initialized capture set. Changes elsewhere that do not affect
  these inputs leave the entry reusable.
- A separate graph optimization entry covers `annotateDirectCalls`,
  `inlineDirectCalls` and array-pipeline fusion. Its key hashes the complete
  ordered module IR and capture map, so it includes all global stores, callable
  bodies, parameter/this facts, method candidates, callback effects and traversal
  order. The inliner's total-size growth budget and the fusion pass's shared
  128-site budget are functions of this input and the fingerprinted compiler.
  A graph change invalidates this entry without evicting unrelated local entries.

Optimized keys include the effective native target, runtime ABI identity,
inlining/fusion flags, observed-call modes, backend controls and effective
`NONA_PINNED_LOCALS` threshold. The compiler fingerprint covers the implementation
of fixed budgets, ABI and transformation rules. Embedders can supply additional
`optimizationIdentity.flags`, `.assumptions`, `.runtimeABI` and nullable
`.profileIdentity` through `CompileOptions`; `LowerOptions.optimizationIdentity`
offers the same contract to IR-only consumers. The compiler supplies the actual
target and its default `nona-native-v1` ABI identity. Extra identities must describe
effective inputs of the embedding backend; they do not enable a transformation.
There is no profile loading or PGO. Changing profile identity partitions optimized
entries while leaving parsing, binding and lowering reusable.

Lowering and optimization use schema 3 so older IR entries that could lose
NaN bits miss even with a fixed compiler fingerprint. Validation checks
function identity, counts, block identities/edges, required operation fields,
operand bounds, source metadata, representation facts and local template/FFI
relocations. Graph optimization payloads must preserve assembly metadata and
function order. Invalid payloads are discarded and recomputed. Every get and set
isolates mutable graphs, even with an in-memory store that returns shared objects.
The existing byte accounting and `NONA_CACHE=0` behavior apply to these namespaces.
Statistics distinguish local lowering, optimized function and graph entry lookups
from the separate runtime base-image cache; the last two share the `optimization`
namespace. Cache misses without previous-request evidence still report `missing`.

[`tests/incremental-ir.test.ts`](../tests/incremental-ir.test.ts) compares cached
and disabled-cache executable bytes and native behavior in fresh compiler
processes for unchanged builds, leaf/shared dependency edits, changed exports,
graph insertion/removal and resolution conditions. It exercises closures,
initialization order, template/FFI allocation, mutable-store isolation, malformed
payload rejection, two actual inlining/liveness configurations, cross-target
output and independent ABI/profile identities. Each configuration is compared
against its own deterministic clean output. These IR checks establish correctness
and reuse, not benchmark speedups. The emission checks below cover machine code.

## Application emission ownership

The Node CLI enables `CompileOptions.emissionCache` alongside `frontendCache`.
Embedders opt into each separately; neither API opens disk storage implicitly.
The browser keeps its existing in-memory runtime images and does not import the
Node stage store. A browser host may supply its own implementation of the same
host-independent contracts.

`src/backend/machine/emission-cache.ts` and `ApplicationEmission` establish a
complete per-function emission transaction for `codegen.ts`. Payloads retain
machine bytes, symbolic fixups and addends, fragment order, alignment and section,
symbol definitions, stack-map/frame/site descriptors, mutable property-cache
records, string/constant/source-table contributions, per-realm code references,
and unwind records with saved registers. `recordName` runs even on hits.
Codegen replays all contributions in the original function traversal order.
The linker still owns relocation resolution and final deterministic layout.

Keys contain the complete optimized function (including source/capture/storage
facts), compiler build, target, runtime ABI, effective optimization flags,
assumptions and profile identity. Codegen adds the actual runtime-base selection,
GC-stress policy, effective pinned-local threshold, register-loop switch, global property bindings, script names
and source name. The compiler hashes the runtime-base key, global bindings,
script list and source name once per generated image. Each function key stores
that digest to avoid repeating project-sized tables in every cache entry.

Emission schema 3 retains the incoming fragment count and a rolling digest
of ordered literal and constant bindings, realm entries and source symbol
names. Each group of additions extends the digest once, in the same order
for ordinary emission and replay. These tables are append-only. A change in
fragment numbering, literal bindings or allocation order can still invalidate
later functions. Older emission entries miss under the new schema.

The x64 emitter reads module text through the source range resolver for
`newFunction` operations. The optimized function hash covers the full texts,
spans and operation order. For each distinct range text in first occurrence
order, the allocation key includes the existing symbol or an explicit absence.
Two modules with identical text can share a record. If the record moves or
the text becomes unique, a reader must rebuild its descriptor. An unrelated
text change that preserves allocation order and names leaves other readers
reusable. The resolver checks each lookup during emission and suppresses
publication for an undeclared read. Replay checks that new source bindings
belong to the function and name local definitions. Callers without the checked
resolver retain the complete ordered source table in the digest.

The validator indexes completed fragments and their symbols once per
image. Before checking each candidate it adds newly emitted fragments and
relocated cache hits. A rejected candidate never contributes names to this
index. Each image starts with its own index.

Assembler serials are relocatable: the payload records the consumed interval,
and replay renames internal label definitions and symbolic references into a
fresh interval before reserving it. Offset-based bytes and relocations remain
unchanged. Every hit receives independent byte buffers and mutable tables.
Payload validation rejects invalid sections, offsets, relocation kinds,
allocation intervals, contribution names and unwind records before mutation.

The Node CLI designates the disk reader that decodes a private graph on
every hit. Lowering, optimization and machine relocation can take ownership
of those graphs directly. A host that replaces the reader could retain or
share its result. Such hits are copied before mutation, even when the wrapper
inherits the original cache settings.

On misses the file store identifies its synchronous `set` function as
`StageCache.snapshotWriter`. That function must finish reading the value
before returning, without mutating it or retaining references. Lowering,
optimization and emission can then pass their live graphs directly to the
writer. A different setter receives a private copy, even if a wrapper
inherited the original `snapshotWriter`. This guarantee is independent of
reader ownership.

Fragment reuse currently applies only to `win32-x64` and `linux-x64`.
Other targets report `unsupported-target`: their instruction relocations,
syscall registration and loader metadata need their own replay validation.
Shape statistics, call counters, coverage, GC profiling and assembly listings
report `instrumentation`, since they have emission hooks, function-site IDs or
listing state. Directly installed
assembler hooks also bypass both image and fragment reuse, even without CLI
instrumentation options. Agent programs and images
containing agents report `agent-program`, since merged worker images require
separate namespace contracts. These modes still use eligible frontend/IR stages.
No cached machine bytes are trusted for these excluded configurations.

The standalone native CLI reports `unsupported-host` for application stages:
its filesystem adapter lacks descriptor reads, fsync and directory handles
needed by this disk store. Its existing runtime-base disk cache remains enabled.
The bootstrap installs an explicit adapter instead of importing unsupported
filesystem APIs. `scripts/verify-selfhost.mjs` checks native cache statistics and
byte equality on every hosted native CLI platform.

[`tests/incremental-emission.test.ts`](../tests/incremental-emission.test.ts)
checks cached/clean PE and ELF bytes, fresh-process and same-process reuse,
edits between `+NaN` and `-NaN` in both directions, label relocation,
source text, closures, exceptions, GC stress, ABI/profile
separation, mixed hits/misses, disabled/unwritable storage and repair of corrupt,
incompatible and malformed stage entries. It runs two actual compiler writers
only on CI; local runs keep one compiler active.

## CLI diagnostics and previous-build evidence

```sh
node dist/cli.js build app.mjs -o app --target linux-x64 --cache-stats
node dist/cli.js build app.mjs -o app --target linux-x64 --cache-cleanup --cache-stats
```

`--cache-stats` writes one JSON object to stderr after compilation, leaving
assembly/link reports on stdout. It is opt-in and also reports failed compilation
attempts that reached the compiler. The object has
`kind: "nona-cache-statistics"`, `version: 1`, `stages`,
`evidenceBytesRead` and optional `cleanup`.
Each stage reports `hits`, `misses`, `bypasses`, `reasons` and
`bytesRead: {source, metadata, cache}`. Counts describe actual lookups, so one
module can contribute several parsing analyses, IR functions and emission entries.

`stages["runtime-base"]` reports the image actually consumed by codegen,
separately from application stages. Its `memoryHits` and `diskHits` distinguish
process-local reuse from decoded persistent images. Memory hits do not read
disk; `bytesRead.cache` counts the disk image bytes actually read, including
rejected images. Call-statistics and shape-statistics builds bypass runtime-base reuse. Runtime
images also partition effective register-loop and pinned-local settings, since
prelude machine code uses those controls.
`NONA_CACHE=0` preserves existing memory-base reuse while disabling all
persistent reads, writes, history and cleanup. `NONA_CACHE_DIR` relocates both
persistent cache families. With persistence disabled, the Node CLI skips
the compiler directory fingerprint and application stage key construction.
The statistics still count bypasses at the affected stages.

The CLI retains best-effort prior requests under the canonical entry path.
Stable identities include module paths, requester/specifier/kind pairs and
function IDs. Parsing analyses without path identities use ordered language
slots; graph insertions can reduce explanation precision. Missing keys can
therefore report source, dependency, compiler, resolution-condition, target,
flag, runtime-ABI, profile and assumption changes alongside storage causes.
An older valid entry can still hit after a source change; reason counts explain
misses, not every change since the previous build.

History never determines cache validity. It is validated, read with a 4 MiB
limit, and retains at most 4,096 lookup requests within a 4 MiB collection
budget. Later requests lose explanation evidence once either limit is reached.
The CLI skips publication when the serialized history matches the valid
snapshot read at startup. Changed history atomically replaces one diagnostic
file. Concurrent writers can replace each other's evidence without changing
acceptance of entries.
Absent, corrupt, incompatible or inaccessible evidence merely loses explanations.
Its actual reads appear in `evidenceBytesRead`, outside stage input/cache bytes.
Receipts live in cleanup-managed parsing entry directories, with disjoint keys.
[`tests/incremental-history.test.ts`](../tests/incremental-history.test.ts)
checks cross-process reasons, bounds, corruption and independent cache hits.

`--cache-cleanup` explicitly performs one bounded sweep after compilation.
It uses the existing defaults: at most 512 directory entries examined and
64 removed, seven-day age, and a 256 MiB scanned-batch budget. It never scans
automatically at startup, never deletes legacy runtime-base images, and is not
a global disk quota. Combine it with `--cache-stats` to inspect the result.
Repeated sweeps or removing `stages-v1` while idle can reclaim a larger cache.
The programmatic `cleanup(options)` interface below exposes all limits.

## Ownership and key inputs

`src/incremental-cache.ts` is host independent. Frontend and IR consumers depend
on its `StageCache` interface; the Node host supplies `fileStageCache` from
`src/incremental-cache-store.ts`. Neither the contracts nor the codec imports a
backend. `src/cache.ts` retains its existing base-image format, directory layout
and behavior. Its exported `compilerFingerprint()` supplies a content fingerprint
of the installed compiler JavaScript; callers pair it with the compiler version.

Every stage has an explicit schema version in `stageSchemas`. The descriptor
includes that version, compiler version/build, effective inputs and a versioned
dependency manifest. SHA-256 hashes source bytes and complete canonical key
descriptors. Object property order and dependency enumeration order do not affect
keys; array order, including resolution condition order, does. Unknown stage
fields, duplicate dependency identities and unsupported key values are rejected.

| Namespace           | Effective inputs beyond compiler and dependencies                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `runtime-base`      | Target, runtime ABI, flags, code-generation assumptions                                                                                    |
| `parsing`           | Source content hash, language mode, parser flags                                                                                           |
| `resolution`        | Requester, specifier, ordered conditions for packages and `#` imports, resolver flags                                                      |
| `binding`           | Effective module AST identity, module-local mode, symbolic script scope; linked metadata separately includes validated resolution evidence |
| `lowering`          | Local binding key, linked lowering context, producer ID                                                                                    |
| `optimization`      | Lowering key, target, runtime ABI, flags, whole-program/code-generation assumptions, effective profile identity                            |
| `emitted-fragments` | Optimization key, target, runtime ABI, flags, code-generation assumptions                                                                  |

The optimized-stage profile identity is required and nullable: `null` means no
effective profile. It reserves an input for a future profile consumer and
implements no PGO. Changing that identity or code-generation assumptions changes
the optimization key without changing parsing keys. The emitted stage depends
on the resulting optimization key.

Producers must include **all** effective flags and assumptions affecting their
stage, upstream stage keys and relevant dependency evidence. Manifests distinguish
source contents, exported bindings, resolutions, package metadata, transitive
dependencies and upstream stages. A null dependency hash represents a validated
absence, such as a missing package probe. Resolution consumers must revalidate
positive and negative probes. Consumers of binding/IR results must restore
graph-wide identities and frontend side effects, and include whole-program
optimization assumptions. Storage alone does not establish that these conditions
hold. Changing the payload contract requires a stage schema bump.

## Serialization and validation

The data-only graph codec has its own version. It preserves bigint, explicit
undefined, NaN, infinities, negative zero, sparse arrays, plain and null-prototype
objects, Maps, Sets, ArrayBuffers and Uint8Arrays. Object aliases, cycles, Map key
identity and shared byte-view backing buffers survive a round trip. Property and
Map insertion order are retained. Functions, symbols, accessors, custom classes,
other typed arrays and nonenumerable/custom collection properties are rejected
rather than silently lost. Property descriptor flags are not persisted.

Graph keys retain their version 1 encoding without NaNs and version 2 with
NaNs. Version 2 stores all 64 bits of each NaN, including its sign and payload.
The x64 emitter can write those bits directly into an instruction or a
read-only constant. The decoder rejects the ambiguous version 1 NaN tag and
any new NaN record that does not encode a binary64 NaN.

The file store uses the compact graph codec for lowering, optimization and
emitted-fragment payloads. Within one payload, plain objects with the same
ordered field names share a layout. Dense arrays store values in order.
Sparse arrays and arrays with extra properties keep explicit keys. The
decoder checks field uniqueness, layout indices and exact value counts
before reconstructing each object's own properties. References and NaN bits
use the same encoding as version 2. Version 4 stores buffer bytes as base64
when the host supplies the typed-array base64 APIs. It preserves offsets
and shared buffers across views and rejects invalid base64. Payloads without
packed buffers use version 3. Versions 1–3 remain readable. The storage
representation leaves stage schemas, keys and consumer validation unchanged.

Reads validate the envelope, storage/stage schema, exact requested descriptor,
payload checksum and graph structure. A mandatory consumer predicate additionally
validates the stage-specific payload before a hit is returned; a thrown predicate
also yields a miss. Unsupported graph versions are discarded as corrupt graph
payloads. Corrupt, incompatible, invalid-payload and stale-resolution entries are removed best effort so a producer
can repopulate them. Missing, inaccessible, oversized or malformed entries and
failed writes affect reuse only. Cache data must never be needed for correctness.
The default serialized entry limit is 64 MiB, configurable by the Node host.

## Publication, location and cleanup

The new default root is `stages-v1` under the existing cache directory:
`NONA_CACHE_DIR`, otherwise the platform user cache directory documented by
`defaultCacheDirectory()`. Each namespace has its own subdirectory. Existing
runtime base images stay at their old paths. A host can supply a different root.
`NONA_CACHE=0` disables reads and writes by default, without creating directories;
an explicitly supplied `enabled` option overrides the environment. The CLI's
existing base-cache disabling behavior is unchanged.

Writers create a unique staging directory containing an exclusive temporary
`entry.json` file, write and fsync it, close it, then publish through an atomic
directory rename to `<key>.entry`. A nonempty published directory cannot be
replaced by rename on Windows or POSIX; first publication wins. Empty remnants
of interrupted cleanup may be removed before publication. Temporary files and
directories are removed after success or failure. A crash before publication
leaves invisible staging data, while a crash after publication leaves a complete
entry. This is best-effort persistence, not a durability promise across power loss.

Cleanup is an explicit host operation, not a compiler startup scan. Each call
examines at most 512 directory entries and removes at most 64 files by default.
It rotates the starting namespace, considers oldest entries in the scanned batch
first and removes entries older than seven days or exceeding a 256 MiB **batch**
budget. These limits are configurable; they are not a global disk quota. Large
caches may require further scans or host-directed removal of the stage-cache root
while compilation is idle. Cleanup never visits legacy base-image entries or
unrecognized files. Temporary files younger than 24 hours are preserved; abandoned
older temporary files are eligible for removal. An unusually long-stalled writer
whose temporary file is removed may fail publication and recompute next time.

There is no lock shared with readers. A reader gets a complete, validated value
or a miss when cleanup wins. A racing cleaner or corrupt-entry removal can delete
a newly republished entry, costing another miss, without changing compiler output.
Open-file deletion failures on Windows are ignored. Producers must compute the
same semantic payload for the same descriptor; the store does not adjudicate
conflicting producers or cache graph correctness.

## Statistics and checks

`statistics()` returns independent per-stage snapshots of hits, misses, bypasses,
reason counts and bytes actually read. Disk reads count as cache bytes, including
corrupt entries. Producers call `recordRead` for source and metadata bytes; these
are separate from cache reads. In-memory key hashing is not an input read. The
runtime-base namespace is reserved for consumers of the legacy image cache.
The CLI replaces its unused store counters with actual codegen reuse and disk
read events, as described above; `fileStageCache.statistics()` alone does not
instrument that separate cache.

A caller retaining a previous request can pass it to `get`, or call
`stageInvalidations`, to explain source, dependency, resolution, compiler, target,
ABI, flag, assumption and profile changes. Without previous evidence, an absent
content-addressed entry reports `missing`; the store does not guess why. A miss
counts once, while its reason counters may include both the storage cause and
multiple changed inputs. Statistics cover lookups, not writes or cleanup scans.

[`tests/incremental-cache-store.test.ts`](../tests/incremental-cache-store.test.ts)
checks identity-preserving round trips, malformed graphs, canonical keys,
assumption/profile separation, invalidations, counters, corruption, incompatible
schemas, interrupted writes, inaccessible storage, disabling, entry limits,
immutable publication and reader/writer/cleanup races in independent processes.
The existing [`tests/base-cache.test.ts`](../tests/base-cache.test.ts) remains the
check for legacy runtime image behavior. The CLI and emission checks above cover
the integrated stages.

## Benchmark protocol and acceptance evidence

[`bench/compiler/incremental.mjs`](../bench/compiler/incremental.mjs) is independent
of the pinned historical release comparisons. It generates exactly 10, 100, 256
and 1,000 reachable ES modules: an entry, a leaf, a shared dependency and consumers.
The package's conditional self-export selects the shared or leaf module; both
conditions reach the same exact module count. Leaf/shared edits change only the
named file. Each scenario/repetition has its own project and cache directory.

| Scenario       | Initial state and measured operation                                          |
| -------------- | ----------------------------------------------------------------------------- |
| `full`         | Fresh process with `NONA_CACHE=0`; both disk cache families disabled          |
| `cold`         | Fresh process with both caches empty; includes cache publication              |
| `runtime-warm` | Seed the same project, delete only `stages-v1`, retain runtime image; rebuild |
| `unchanged`    | Seed the same project; rebuild without edits in a fresh process               |
| `leaf`         | Seed, edit the leaf's exported function body, rebuild                         |
| `shared`       | Seed, edit the shared exported function body, rebuild                         |
| `conditions`   | Seed with default resolution; rebuild with `--conditions alternate`           |

Every measured build gets a separate deterministic uncached build with identical
input path, target, conditions and effective flags. The runner compares complete
executable bytes and executes the measured executable against Node's stdout,
stderr and successful exit status. It checks zero application hits for cold and
runtime-only warming, runtime disk hits for warm scenarios and full eligible-stage
reuse for unchanged builds. Failed compilation, timeouts, absent statistics,
byte differences and oracle mismatches fail acceptance and remain in evidence.

The complete hosted matrix repeats every case five times for default and
`NONA_NO_INLINE=1` assumptions on Linux x64 and Windows x64 (280 samples per OS).
Each assumption set uses its own uncached comparison. The focused
[`incremental-ir` tests](../tests/incremental-ir.test.ts) additionally prove that
changing the effective profile/ABI/assumption identity partitions optimized keys
without evicting parsing. No profile-guided optimization is implemented.

Raw evidence includes the plan, compiler version/build fingerprint, source commit
and dirty status, source/tooling hashes, target, per-process command/environment,
machine/Node identity, repetitions, stdout/stderr, uncached and cached executables,
input file hashes and sizes, cache footprint before/after, stage counters/reasons
and actual source/metadata/cache bytes read. Diagnostic history reads are separate
in `evidenceBytesRead`. Seed and reference builds are recorded outside the measured
time. Wall times include fresh Node startup, compiler work, disk publication and
statistics; they do not attribute time to individual stages. OS filesystem caches
are not flushed. Cache files are removed after each sample; receipts and images
are retained. Commands are bounded to 300 seconds by default.

`completion.json` records expected/completed/failed samples and per-case min,
median, p90, p95 and maximum times for valid samples. It aggregates stage counters,
invalidation reasons and read bytes, and reports >10% median slowdowns versus the
same size/assumptions' uncached full rebuild as informational regressions. Small
samples and shared-runner contention do not establish statistical significance.
Interrupted/incomplete runs cannot pass. Hosted artifacts are retained for 90 days,
including partial evidence; download them for longer retention.

The [protocol instructions](../bench/README.md#incremental-compiler-matrix-740)
describe reproduction. The separate
[`incremental-benchmark` workflow](../.github/workflows/incremental-benchmark.yml)
runs the complete matrix serially and uploads evidence even on failure.
[`tests/incremental-benchmark.test.ts`](../tests/incremental-benchmark.test.ts)
checks generation, edits, environment isolation, validation failures, timeouts,
summary completeness and a bounded 10-module native acceptance run.

Measured evidence is currently a small local Windows smoke, not the complete
hosted acceptance matrix. The [measurement record](../bench/compiler/baselines/2026-12-20-incremental.md)
records its limits and raw evidence. Hosted validation of this implementation
remains pending until the harness pushes the branch; no project-level speedup
or full matrix acceptance is claimed before both hosted jobs succeed.
