# Память и GC

> Раскладки менялись после написания части этого документа: размеры и смещения в других разделах могут быть устаревшими. Актуальные значения — в [architecture.md](architecture.md), там их проверяет тест.

Текущая модель объектов (заголовок, shapes, слоты и списки свойств) описана в [object-model.md](object-model.md) (англ.); разделы ниже — история её развития.

Текущий runtime использует точный немещающий mark/sweep. Tagged Value имеет
16 байт: tag и payload. Только String/Object payload считается pointer root;
числа с похожими битами не удерживают память. Адреса живых объектов не меняются.

The opt-in collection/allocation timing, survival and storage-ownership contract is documented in
[GC profiling](gc-profiling.md) (English).

## Buffer backing-store ownership

The native buffer constructors establish the ownership used by structured clone,
views, the collector and `process.memoryUsage()`. An ordinary `ArrayBuffer` owns
managed raw storage. GC traces its data pointer and every typed-array/DataView
buffer edge; transferring moves the pointer and metadata to the destination and
clears the source pointer. Detachment drops that pointer too. These managed
allocations are reclaimed by GC, never manually passed to `HeapFree`.

Every fixed or growable `SharedArrayBuffer` has one unmanaged backing-store
record with an atomic owner count, reserved capacity, shared current length and
the address of its creator's allocation counter. The constructor allocates and
roots the managed wrapper before allocating the record, so a managed allocation
failure cannot leak a raw store. Clone and the existing Test262 agent receipt
path retain one reference per wrapper before publishing it. Views root their
wrapper and do not independently retain the record. Repeated graph references
reuse one cloned wrapper; different clones have distinct wrappers over the same
record. Shared bytes are never treated as managed allocation headers.
`SharedArrayBuffer.slice()` compares storage identity, so a species constructor
returning a cloned wrapper over the source store is rejected before copying.

Wrapper destruction releases exactly one reference. GC sweeps the buffer size
class at collection, and runtime teardown also releases surviving wrappers.
The final owner decrements the creator's reserved-byte counter once and frees
the record and data once. Thus growable storage is counted at reserved capacity,
independent of its current length and wrapper/view aliases; zero-capacity stores
still own a record. This counter contributes to `external` and `arrayBuffers`;
it is allocation accounting, not the sum of wrapper lengths. Existing Test262
agents can share a record across runtime heaps in the same executable, whose
counter addresses remain valid for that executable's lifetime. This does not
define a worker messaging or cross-process ownership protocol.

[Structured clone oracle fixtures](../tests/helpers/structured-clone.ts) check
graph identity, isolation/sharing, resize/grow and transfer ordering. The
[native lifetime probes](../tests/gc.test.ts) retain only a cloned wrapper or
view across collections, drop aliases in either order and check final accounting
under ordinary and stress GC, with source-selected and full runtime linking.
[Process probes](../tests/process-static.test.ts) check the snapshot and native
retain/release wiring.

The [allocation-failure probe](../tests/gc.test.ts) rejects only the constructor's
raw backing-store allocation. Before the fatal failure path exits, it verifies
that accounting remains zero and that collection and teardown tolerate the
partially initialized wrapper. The record is counted and attached only after
allocation succeeds; a failed allocation establishes no backing-store ownership.

## KeyObject lifetime

The [crypto factories](../src/lib/modules/crypto.js) associate each
`KeyObject` with a record in a module-private `WeakMap`. The collector
traces that record while its key is reachable. Secret bytes and asymmetric
components use ordinary managed typed arrays. Import copies the selected
range even for shared input. Export creates independent output that the
caller can retain after the key dies.

A private key and its derived public key can share public components.
The public record must have no edge to the private record or to a buffer
containing private bytes. In particular the [DER decoder](../src/lib/modules/crypto-key-der.js)
copies public RSA magnitudes out of the input before the caller clears it.
Dropping the private key therefore lets GC reclaim its private components
while the public key remains usable. No key owns a native handle or needs
a finalizer. Collection makes storage reusable without guaranteeing erasure
or a reduction in process memory.

The [lifetime tests](../tests/crypto-keys-lifetime.test.ts) add a test-only
collection hook and read the backing-store count from the native heap
snapshot. They check the live byte totals against the decoded key components,
wait for the [WeakRef retention period](#weakref-и-keepduringjob) to end,
and check recovery to the original count. Separate entropy probes check
that a collection during an OS read cannot cause an extra close.

## Returning empty chunks to the operating system

After marking a collection entered with at least 32 MiB of accounted managed
storage, the allocator checks retired 64 KiB size-class chunks for marked
cells. It keeps the current carve chunk of each class and every chunk
containing a survivor. For a wholly dead retired chunk, the ordinary sweep
releases owned native side tables. The allocator removes the chunk's page-map
entry after the operating system releases its mapping. A failed release
keeps that mapping registered and its cells available for reuse. The allocator
builds the lazy-sweep lists from the remaining chunks. The page-map removal lets
interior-pointer lookup reject addresses in mappings that no longer belong to
the heap. [Allocator tests](../tests/gc.test.ts) cover the live, retired and
current-chunk cases across a collection and the next allocation.

## Private constructor diagnostics

The [constructor capacity benchmark](../bench/README.md#constructor-capacity)
uses mode 6 of the private memory hook on Windows and Linux x64. It runs a
normal full collection. All realms on the same heap share the counters
and active histogram because any realm can mark an instance first.
On first mark the collector counts each shaped object
with a private constructor root and charges its current value list once to
its owner. The caller keeps the destination view rooted across this collection.
The object and list sizes follow the allocator's chunk classes, including
headers. A materialized dictionary no longer has a shape and leaves this
census. Its previous allocations remain in the cumulative counters.

The generic and cached constructor paths both enter `rt.newShapedObject`.
Diagnostic builds record allocation traffic there and at list creation in
`rt.shapeAddProperty`. Only installing a successor in `rt.shapeGrowRoot`
counts as a promotion. The mode 6 histogram and counters have a
[separate layout](../src/runtime/constructor-diagnostics.ts) from the JSON
snapshots. [Accounting tests](../tests/constructor-capacity.test.ts) cover
sharing, overflow, collection, class rounding and transition table replacement.
The [capacity comparison](constructor-capacity.md) combines managed cell
deltas with final process-wide shape and table sizes. This keeps warm-up
metadata in the cost even after the warm-up instances die. Peak RSS comes
from separate runs with both diagnostics disabled.

## Finite numeric output buffers

`src/runtime/numeric/format.ts` establishes the internal
`rt.formatFiniteBuffer` contract for numeric output consumers. Its native Win64
arguments are a finite double in XMM0, a caller-owned destination in RCX, and
an output unit width in RDX: 1 for ASCII bytes (also valid UTF-8), or 2 for
UTF-16 code units. RAX returns the number of characters written, independent
of width. Both positive and negative zero produce `0`. The routine writes only
that span, without a string header or terminator. Non-finite inputs and other
widths are outside this interface; callers must handle them first.

Callers reserve `FORMAT_FINITE_CAPACITY` (25) units, or 25/50 bytes. The bound
includes the sign: small fixed notation needs at most sign + `0.` + five
leading zeroes + 17 significant digits (25); large fixed notation needs at
most sign + 21 digits (22), or sign + 17 digits + decimal point (19);
scientific notation needs at most sign + 17 digits + decimal point + `e` +
exponent sign + three exponent digits (24). The value
`-0.0000012345678901234567` attains the 25-unit bound. Capacity is a caller
precondition, with no runtime bounds check.

The destination stays owned by the caller and may be stack storage or reserved
output storage. The routine neither allocates managed objects nor calls a
collector or allocator. Its only text scratch is up to 17 reversed digit
bytes in its native stack frame, reused for exponent digits. It preserves
nonvolatile registers through `Native` and uses an aligned Win64 frame on all
translated targets. It retains no destination pointer after returning.

`emitShortestDigits` selects the Schubfach significand and decimal scale before
notation layout or width-dependent emission; rounding and ties-to-even do not
depend on the destination. Diagnostic builds time selection separately from
digit extraction and emission, and count emitted bytes and managed numeric
staging/copies; production builds contain none of these calls. The private
`NONA_JSON_NUMBER_OUTPUT=managed` compiler experiment restores managed staging
for the [paired numeric benchmark](../bench/README.md#json-number-formatting-733).
It is included in the runtime cache identity. With segmented output, the
managed path passes the formatted string to `rt.jsonBuilderAppend`. In UTF-8
mode this reserves three bytes per UTF-16 unit, so `rt.builderAppendUtf8`
can append the number without growing the segment and copying its prefix.

`rt.formatNumber` shares this finite formatter, stages UTF-16
in its own frame, then allocates and copies an exact-length managed result.
Its direct integer path below 2^53 is preserved. Ordinary Number conversion
still produces `NaN`, `Infinity`, and `-Infinity` in the managed wrapper;
JSON's non-finite-to-`null` policy belongs to JSON callers.

JSON's direct `builderAppendNumber` path preserves finite double bits in a
native stack slot, reserves 25 contiguous units before acquiring the destination
pointer, then adds the returned character count to the active length. UTF-16
uses width 2; UTF-8 and Latin-1 use width 1 because numeric output is ASCII.
The segmented wrapper reserves an entire append before calling the shared
operation, so rollover cannot split a number. Later Latin-1 promotion widens
these digits with the prefix. JSON retains its integer append and handles
non-finite values as `null` before this operation. [JSON allocation
tests](../tests/json-memory.test.ts) check that increasing floating-point element
counts does not add managed allocations.

[Native buffer tests](../tests/runtime-link-numeric.test.ts) check both widths,
the maximum-length witness, untouched guard bytes, returned lengths,
nonvolatile registers and an allocator trap. [Number conversion
tests](../tests/number-to-string.test.ts) compare notation boundaries,
subnormals, ties and general conversion behavior with Node.js.
[JSON pattern tests](../tests/json-number-patterns.test.ts) compare 100,000
deterministic double bit patterns plus decimal boundaries and tie cases with
Node in both sinks and both storage strategies. Each scalar and array compares
the sinks exactly; block lengths and digests are compared with Node to bound
subprocess output. [Diagnostic tests](../tests/json-number-diagnostics.test.ts)
check phase reset, temporary numeric copies, managed UTF-8 rollover without
prefix copies and the integer control.

## Private JSON memory diagnostics

The [JSON attribution protocol](../bench/README.md#json-memory-attribution-718-opt-in)
defines the private, disabled-by-default `NONA_MEMORY_DIAGNOSTICS=1` build.
The benchmark runner relies on allocation-event accounting inside synchronous
calls and a reversible mark-only traversal of ordinary JSON graphs. The latter
restores the GC epoch, per-block marks/grey links and mark accounting; it neither
sweeps nor changes collection thresholds. This guarantee applies only to the
trusted diagnostic hook and supported JSON graph kinds, not arbitrary host
objects or weak collections. The collector and optimized property-chain marker
must both save original metadata before changing it in this mode.

The snapshot hook validates the destination typed array and its current bounds
before writing the report. The view needs enough bytes for every 64-bit field.
A short view raises a range error and a detached or out-of-bounds view raises
a type error. The focused tests verify writes through a nonzero view offset.

For the [parser regressions](../tests/json-memory.test.ts) and layout benchmark
(#736), mode 4 writes a separate bank of unsigned 64-bit counters at the start
of the same size view, in `jsonParseDiagnosticFields` order. Modes 0–3 keep
the original `memoryDiagnosticFields` order. Mode 1 resets both sets of phase
counters and disarms the collection probe. Mode 5 requests one full collection
at the next array comma, including in a nested array. The request persists until
that separator or a reset. At the separator the array already owns the previous
element and the parser's rooted frame protects the live values. The probe leaves
cache validation to the parser. Keep it out of timing runs.

Key hits and misses count actual probes of the 64-entry key cache. Escapes
and invalid scans that go straight to the decoder count as bypasses. Short
string values never contribute. An ordinary transition advances the object's
shape through the normal property setter, even if the shape tree already
contains the edge. Overwriting a property or switching to a dictionary does
not count. A prediction starts when a nonempty object selects a populated
layout. Each fully validated key counts as a match. The first divergent or
extra key, or closing early, counts as one mismatch. A reused transition
counts only after storing the parsed value. The diagnostic fields and probe
flag are fixed-size native integers and retain no keys, objects or source text.
Production builds omit the probe, counters and their update instructions.

`liveBytes` and `heapUsed` describe allocator accounting, not graph reachability.
Diagnostic graph totals deduplicate allocation identities, exclude globally
owned shapes/static strings, and include inline elements in their owning cell.
Native side tables and string/output subsets must not be counted twice. Explicit
full-root collection probes run in a separate process from allocation/RSS probes;
their scheduling and overhead are not production measurements.
[The focused GC-stress regression](../tests/json-memory.test.ts) checks repeated
censuses, sharing, cycles and unchanged JSON behavior. The protocol documents
units, unsupported graphs, host allocator residuals and current hosted evidence.

## Module evaluation roots

Lowering gives an immutable private module binding a frame slot when all its
uses occur in the same synchronous module evaluation. The slot starts in
the dead zone. The backend roots it through its last live use, so a large
object or string can become collectible during the rest of evaluation.
An export getter, closure or another module that accesses the binding
requires its persistent slot. Modules using top-level `await` keep their
persistent slots. [Module tests](../tests/modules.test.ts) cover the frame
storage, dead-zone checks and later access through exports and closures.

## JSON parsing and input retention

Each `JSON.parse` call starts with empty layout predictions. The
[parser](../src/runtime/json-parser.ts) reserves two vectors at each of the
first four object depths. Arrays do not consume a level. The eight vectors
hold up to 16 shape pointers and a null terminator each (1,088 stack bytes
in total), plus one shared eight-byte depth offset. The low bit of the sum
of the two UTF-16 units after the first opening quote selects a vector.
Collisions only affect prediction accuracy. Deeper objects use ordinary
parsing, so recursion cannot overwrite an active parent vector.

At a nonempty object's closing brace, the parser can learn its layout if
it still has a shape and the shape count equals the number of members
read, at most 16. This excludes dictionaries and duplicate keys. The parser
walks immutable parent links backwards to record the child shape for each
slot. [Shapes](../src/runtime/shapes.ts) live outside the collected heap
and `rt.gcMarkShapes` marks their keys on every collection. The vectors
hold no separate managed pointers, values or source slices and disappear
on return or unwind. They require no prior serialization.

For each prediction, the current shape must be the child's parent. The
parser checks the source bounds, unescaped key units and closing quote
before advancing. At the first mismatch it resumes the ordinary key decoder
and own-property definition path at the opening quote for the remaining
members. The rooted parser frame protects the object and parsed value
through recursive calls and slot growth. `rt.shapeApplyTransition` writes
the inline or out-of-line slot before publishing its shape. Only initialized
prefixes are visible to the collector and subsequent definitions. The
[reviver](../src/runtime/json-reviver.ts) still runs after the complete parse.
See the [layout and syntax regressions](../tests/json.test.ts) and
[forced collection checks](../tests/json-memory.test.ts).

Large JSON inputs use a separate 256-entry cache for unescaped string values
of up to eight UTF-16 code units. A hit shares the immutable string record.
Longer or escaped values go through the ordinary decoder. The parser keeps
the value cache on its stack beside the 64-entry unescaped key cache. Each
cache holds one collection count and one unrooted pointer per entry for the
duration of a single parse. Both caches check `rt.gcCount` and clear stale
entries before reusing a record, since a collection can reclaim
records held only by the cache. [JSON memory tests](../tests/json-memory.test.ts)
cover colliding values, escaped strings and revivers under GC stress.

After parsing an input of at least 4,194,304 UTF-16 code units, the
parser requests collection at the next existing safepoint. The caller's
normal root map protects both the result and any input that is still in use.
This lets later work reuse storage for a large input whose last use was the
parse call. [JSON memory tests](../tests/json-memory.test.ts) exercise the
reclamation path with ordinary collection scheduling. Across realms, at least
one further collection separates parse requests for collection. Repeated parses
of a retained large input still follow the allocator's ordinary threshold
between requests.

## JSON output ownership and reservation

`JSON.stringify` and `nona:json` byte serialization share `rt.jsonStringify`.
Each invocation owns its native buffers through a stack record that holds
the builder mode. It publishes a cleanup-chain entry before any user callback.
An ordinary cleanup entry `[next, object, flags mask]` applies its saved mask
to the object's flags. A JSON owner entry `[next, null, builder, stack...]`
releases native buffers and traversal blocks. `rt.throw` processes entries up to the
selected handler's saved boundary. A nested callback that catches its own
exception therefore keeps the outer serializer's storage and guards intact.
Disposal does not allocate managed objects, call JS or reach a safepoint.

Byte output always uses UTF-8. Nested calls select their own output mode.
For strings, the contiguous builder can use one byte per Latin-1 code unit when
pretty printing large arrays with a nonempty ASCII gap. In that mode plain
appends are ASCII punctuation, indentation or number text. Quote checks
each input string and promotes the builder to UTF-16 before emitting a
non-Latin-1 code unit. Promotion preserves every logical output position,
including rollback positions for omitted properties. Other gaps and
segmented pretty printing use UTF-16 from the start. A Latin-1 result widens
directly into the managed UTF-16 string. During promotion, the old one-byte
buffer and the new wide buffer overlap until the prefix has been widened.
The diagnostic `builderCopied` counter counts bytes read from the old prefix.
`finalCopied` counts bytes written into the managed result.
The [JSON memory regressions](../tests/json-memory.test.ts) cover both growth
modes, rollback, Unicode output and cleanup on throw.
The exception transfer preserves the selected handler and its saved nonvolatile
register state across native disposal; the
[register regression](../tests/exception-registers.test.ts) throws from a
replacer after output storage has been allocated.
Normal completion, omitted roots and exceptions release the output storage;
this does not claim to free managed intermediate values before the next GC or
return the host allocator's cached pages to the OS.

Production output remains contiguous. Quoted appends retain the inexpensive
worst-case reservation when it already fits; otherwise `rt.jsonQuotedLength`
measures the actual escaped size before reserving. The count matches UTF-16
output units or direct UTF-8 output bytes, including paired/lone surrogates.
It reads the rooted source without callbacks or safepoints. The managed final
copy remains necessary. Parsing already decodes strings into exact-sized
records and caches repeated keys; this change does not add another parser
buffer, source slice or cache. These buffers cannot reduce the storage of the
reachable parsed graph measured by the diagnostic census.

The compiler-only `NONA_JSON_BUFFER=segmented` experiment extends the JSON
record's 32-byte active builder with `first`, `last` and `completed` at offsets
32, 40 and 48 (56 bytes total). Completed native segments own their buffers;
logical length is completed length plus active length. JSON append wrappers
reserve one contiguous append in the active segment. Large quoted values may
occupy a dedicated large segment; they are not streamed across fixed chunks.
Marks use logical offsets, and rollback frees later segments and restores the
segment containing the mark. Final string/byte output copies segments directly
to the exact-sized managed destination once; it never consolidates to an
intermediate native buffer. Checked reservation arithmetic bounds doubling,
byte multiplication and the final string header within native address sizes.
The serializer's stack state keeps its three rooted Values at offsets 0–47,
with the builder at 48; its owner frame reserves the complete extended record
and cleanup entry. The shared `BuilderLayout` and other builder users retain
their layout and growth policy. Runtime base-image cache keys include both
diagnostic enablement and all JSON buffer options, so switching build strategies
within one compiler process or on disk cannot reuse another strategy's runtime.
[JSON tests](../tests/json.test.ts),
[byte-output tests](../tests/json-bytes.test.ts) and
[native cleanup accounting](../tests/json-memory.test.ts) exercise all four
growth/reservation combinations, GC stress, cross-segment omission and
reentrant throwing callbacks against Node where applicable. Boundary cases
include long control-only strings, every UTF-8 width and lone surrogates, so
exact reservation is checked for escape-heavy output as well as ASCII. In a
diagnostic build the byte-output tests also require zero outstanding builder
capacity after each repeated callback/cycle/BigInt failure and omitted root.

## Iterative JSON traversal

Both string and byte serialization select `rt.jsonStringifyIterative` when
the normalized replacer is null or undefined and the normalized gap is empty.
The loop writes null, booleans, numbers and strings using the shared primitive
writer. Undefined and symbols are omitted from objects and become null in
arrays. BigInt goes through the generic serializer, which checks `toJSON`
before raising a possible TypeError. Functions and other exotic objects also
use generic serialization.

The direct container path requires ordinary objects or arrays with the
standard object or array prototype and a proven absence of `toJSON`. Shapes
cache the absence of an own `toJSON` key, and the prototype proof is invalidated
by the shape epoch. An object must have a shape and no indexed elements.
Its shape's ordinary enumerable string keys are snapshotted in insertion
order. An array snapshots its length and reads present dense elements. A
missing element, materialized or changed shape, or cell-backed property uses
the ordinary property lookup. Dictionary objects, proxies, custom prototypes
and uncertain `toJSON` lookup enter the generic value serializer. Replacer
functions, property lists and nonempty indentation use that serializer from
the root.

When a nested value requires generic handling, the loop calls
`rt.jsonStringifyValue` for that value with its original holder and key, before
performing any observable `toJSON` lookup on it. The parent retains its key or
length snapshot, next index, active ancestor and logical output mark. After
the call returns, the loop resumes using that state and reloads the actual
shape or element table for every later member. A getter or `toJSON` can mutate
later members, delete keys or trigger a nested serialization. The loop must
preserve the original enumeration snapshot and observe the current values,
without redoing a lookup or callback for a member. On omission, object output
rolls back to the mark before its comma and quoted key, using logical offsets
for both contiguous and segmented builders. Arrays emit null instead.

`rt.jsonPush` stores a frame of 112 bytes plus eight bytes per captured shape
key in a 512-byte inline area, then in nonmoving 16 KiB overflow blocks (16-byte
block headers). An array frame has no trailing keys. Blocks are reused on
sibling visits and kept until the owning serialization exits. Each frame
publishes a precise GC root for its container before a safepoint. Shape keys
remain traced through the global immutable shape list, and the current key and
value use rooted locals. Therefore even a callback that detaches an active
branch from the original input leaves its remaining values reachable. Native
call depth stays bounded for direct traversal, while overflow storage grows
with maximum active frame and key storage. The recursive generic subtree still
consumes native stack and can hit `rt.stackLimit`.

Only active ancestors in the current JSON invocation are cycles. JSON traversal
uses `ObjectFlags.stringifying`, and `Array.prototype.join` uses the independent
`ObjectFlags.joining` guard. A callback can join an active JSON array or stringify
an array during join. Each operation clears only its owned flag through its
saved mask on normal completion or exception. The join cleanup record also
owns its contiguous builder. If an element throws during coercion, `rt.throw`
frees that buffer before resuming the handler, leaving any suspended JSON
builder intact. On a JSON mark collision the runtime
checks the current generic JSON cleanup records and iterative parent chain, so a
reentrant serializer can borrow an outer invocation's mark without clearing it.
Repeated siblings remain valid. Normal completion unlinks each frame root and
disposes overflow blocks, including omitted roots. On exception, the selected
handler restores its root boundary before disposing the abandoned owners;
disposal clears their owned marks and releases all traversal blocks and output
storage without a managed allocation or callback. A callback catching its own
exception retains the suspended outer traversal.

The [JSON tests](../tests/json.test.ts), [byte-output tests](../tests/json-bytes.test.ts)
and [memory regressions](../tests/json-memory.test.ts) exercise these contracts,
including shared branches, genuine cycles, mutations during fallback, GC stress,
throw recovery and rollback across a segment boundary. The
[paired evidence record](issue-735-json-traversal.md) reports a Windows smoke
boundary of 6,369 containers for the recursive baseline and at least 10,000
for the iterative serializer on the same machine. Those limits depend on
the graph, execution context and available memory. Shallow graphs avoid native
overflow allocation, but wide and mixed graphs incur per-frame push/pop and
key-snapshot work. The hosted benchmark measures those tradeoffs separately
from builder allocations and peak process RSS.

## Аллокации и обход графа

Header перед payload: next, payload bytes, kind, marked, greyNext (40 байт).
Kind raw не содержит ссылок; object указывает на properties/prototype; property
указывает на next/key и содержит tagged Value. Numeric scratch и UTF8 output
buffers — raw, не сканируются как произвольная память.

Object payload сейчас 72 bytes (`ObjectLayout.size`, см. [architecture.md](architecture.md)): kind/properties/length/prototype/shape
на offsets 0/8/16/24/32, flags at 40. Flags не содержат pointers;
bit 1 — nonExtensible (подготовлен для следующих APIs), bit 2 — array length
readonly. Zero означает extensible + writable length. Все allocators и static
payloads инициализируют flags; function/box поля сдвинуты относительно O.size.

Property payload теперь 72 байта: next(0), key(8), Value(16), attributes(32),
getter Value(40), setter Value(56). GC трассирует все три Value; неиспользуемые
getter/setter fields обнуляются при allocation/data conversion/deletion.
Bits attributes: writable=1, enumerable=2, configurable=4, accessor=8. Обычные свойства
получают 7; function.prototype — 1, prototype.constructor — 5, name/length — 4. Публичный
Object.defineProperty/getOwnPropertyDescriptor реализованы. Native accessor dispatch
проверен через public API и test-only PE installation; getter/setter roots сохраняют
методы после удаления самого свойства.
Attributes не содержат heap edges.

Dictionary property links have a narrower provenance than arbitrary Value
payloads: current property allocators produce exact, separate managed payloads,
while builtin emitters may link static nodes. The collector uses that guarantee
to mark and trace managed chains without repeating interior-pointer division
for every successor. It still traces keys and all three tagged fields, performs
the same survivor accounting, and lets object/symbol edges wake pending weak
entries. It does not change collection thresholds or safepoints. Static nodes
still require explicit realm roots; arbitrary/interior pointers, including typed
storage, retain the general lookup. See [property tracing](object-model.md#property-tracing)
and the explicit-collection weak-key/storage checks in [GC tests](../tests/gc.test.ts).

The Promise diagnostics in #721 retain the existing allocation and delivery
paths. The native runner initializes its exception record, including the
nonvolatile-register snapshot, outer handler, current roots and cleanup chain,
before each native callback. The snapshot is not a replacement for Value roots.
GC continues tracing all nine Promise slots with the existing layout, including
queued sources and capabilities. Native delivery clears handlers, context and source; prelude
delivery releases slots 5 through 9 before invoking user code. List removal
clears the link, and settlement clears pending-list endpoints. No queue roots,
collection safepoints or finalization checkpoints change. The bounded
[reaction reuse and ordering tests](../tests/promise-reactions.test.ts) exercise
these paths under GC stress; [performance evidence](promise-performance.md)
records the rejected optimization attempts and remaining acceptance gates.
Production reaction allocation still uses `rt.alloc`.

Tagged Object (5) and Symbol (6) Values also contain exact payload starts, or
static image addresses. Object/function/box/view allocators publish the payload
returned by the managed allocator; Symbol creation publishes its separately
allocated descriptor. Extending an object with inline slots or element storage
does not move that object pointer into its allocation. The collector relies on
this producer guarantee to use `rt.exactHeader` for those two tagged kinds in
roots and property Values, avoiding small-cell division. It proves current
page-map membership before subtracting `HeapLayout.size`, rejects free headers,
and reads the current mark, size and kind for ordinary accounting and weak-key
wakeups. There is no cached mapping, header or assumption that metadata remains
unchanged between allocations or collections. Static nodes still need their
explicit realm tracing. Strings, BigInts, internal Cell-tag storage, raw object
fields and runtime ranges retain general interior-pointer lookup; the exact
entry is not an arbitrary-pointer validator. New producers must preserve this
guarantee or change the dispatch. The tag-boundary, mixed interior-alias,
free/reuse, mapping-growth and weak-key checks are in the same GC test file.

Callable object использует тот же object prefix и trace kind; адрес нативного
кода не является heap edge. Поле environment указывает на массив выбранных
captured cells; каждая cell содержит один tagged Value. Callee остаётся tagged
Value в caller root slots на всё время косвенного вызова.
Поле constructable отделяет обычные source functions от callable, но
неконструируемого Function.prototype. Native code/environment/constructable идут первыми после object prefix (offsets 72/80/88); полный function payload — 200 bytes (`FunctionLayout.size`), все смещения — в [architecture.md](architecture.md). GC трассирует оба лексических Value.
Стрелка хранит receiver и new.target при создании, а при вызове игнорирует
переданный thisArg. HomeObject наследуется от окружающего метода/стрелки.
ConstructCode — static code pointer, не managed edge. Ноль означает обычный
source-function construct через invoke. Ненулевой entry получает builtin ABI
out/argc/argv/callee и prepared receiver пятым аргументом. Bound wrappers хранят
ноль и передают construction дальше target-у; режим не определяется по thisArg.
SourceText всегда указывает на immutable static string в PE, поэтому не является
managed heap edge. Source functions используют точный substring исходника,
native/bound functions — static native representation. Имена свойств можно
менять/удалять независимо от этих данных. Manual IR без sourceText получает
native fallback. Если когда-либо появятся динамические source descriptors,
их потребуется добавить в GC tracing (динамические функции исключены из цели).
Raw builtin this не нормализуется invoke. BoxKind=4 содержит tagged primitive
в offset 48 (полный box payload 64 bytes), GC отдельно трассирует его String
payload. Static Number/Boolean/String prototypes используют тот же layout.
Object/Array/Boolean/Number/String/Function constructor objects и их static nodes
прослеживаются отдельно; global property и prototype.constructor links mutable.
Intrinsic prototype property самого constructor nonwritable/nonconfigurable.
Number/String constructor callbacks root-ят argv, primitive temporary и output
container. Primitive construct entries возвращают новый Box; Array возвращает
новый Array-kind object, Object сохраняет object argument identity либо boxing.
Подготовленный обычный instance может быть заменён object result конструктора.
Cell roots в compiler slots имеют внутренний tag 254, не видимый JavaScript.
Mapped argument properties также хранят Cell Value с tag 254: get возвращает
содержимое, write изменяет cell, delete снимает связь. DefineProperty с accessor
отсоединяет mapping; readonly data descriptor сперва обновляет параметр, затем
сохраняет его текущее значение как обычный Value и отсоединяет mapping. Обычный property tracer
удерживает эти cells и их значения даже после возврата из source function.
Arguments object использует общий object prefix с kind=3; length/callee —
обычные writable/configurable properties. Отдельного массива параметров в heap
не требуется: metadata передаётся в stack scratch только на время создания.
При повторяющихся formal names только последняя позиция содержит Cell Value
в metadata; ранние позиции содержат undefined marker и копируются из actual
argv как независимые значения. Отсутствующий последний actual аргумент не
меняет этот выбор mapping. Лишние physical parameter slots не становятся
долгоживущими bindings и очищаются обычным liveness.
GC трассирует environment→cells и cell→Value, включая циклы. Parser/binder и
lowering source closures подключены: захватываются только необходимые bindings,
а транзитивные captures передаются через промежуточные функции.

Каждая ordinary function создаёт собственный prototype object с обратной
constructor ссылкой; этот цикл доступен через обычные property edges и собирается
при потере корней. `new` lowering состоит из prepare-instance, invoke и выбора
return object/instance. Instance и constructor живут в compiler root slots между
этими операциями; runtime helper не хранит временные raw pointers через вызов JS.

Строковый descriptor может находиться внутри allocation: числовой форматтер
использует смещение 2400 в рабочем блоке. Поэтому membership проверяет диапазон
payload. Перед каждой сборкой создаётся индекс адресов блоков, сортируется heapsort;
маркировка находит содержащий блок двоичным поиском. Индекс выделяется напрямую
через HeapAlloc и освобождается после сборки, не входит в managed allocations.
Сложность индекса O(B log B), обхода O(E log B), sweep O(B). Пользовательский граф
обходится итеративно через grey list, глубина цепочки не расходует стек сборщика.

## Numeric array pipeline storage and roots

The [numeric pipeline pass](architecture.md#numeric-array-pipelines) (#719)
relies on the existing dense element invariant from
[`src/runtime/array-elements.ts`](../src/runtime/array-elements.ts): capacity
covers length, count equals length, indexed descriptor-node count is zero,
and every slot below length has the Number tag (which excludes `HoleTag`).
The admission helper checks all these conditions before reading any element
for a callback. It also rejects own named descriptors and modified prototype
chains. A late non-Number or hole fails before any callback can execute.

The guard, length and element helpers in
[`src/runtime/array-pipelines.ts`](../src/runtime/array-pipelines.ts) make no
calls, allocate nothing and invoke no user code. They retain no raw pointer
between calls; each element read reloads the source's current table from its
compiler-rooted Value. The admitted callback IR cannot allocate or mutate that
table, its length or relevant prototypes. Source/callback Values live in the
ordinary compiler frame and stack maps; the generic fallback keeps its existing
rooted builtin implementations. This adds no layout, collector or rooting ABI.
Future allocating helpers retaining Values must use `rootedFn`.

[`tests/helpers/array-pipeline-counters.ts`](../tests/helpers/array-pipeline-counters.ts)
instruments only generated test executables. It counts completed `rt.newObject`
array creations and `rt.elementsAlloc` backing allocations, including growth,
with requested backing bytes (`24 + capacity * 16`). Counts bracket only the
pipeline, excluding source construction and console/prelude setup. The generic
intermediates use these out-of-line paths; source inline literals are outside
the interval. These are cumulative completed calls, independent of GC live heap
size. Timed benchmark images contain no counter wrappers.

## Корни и safepoints

Корни: global Value array, static global object/Object/Array/Function prototypes и цепочка активных
кадров. Root frame содержит previous, Value array, count (24 байта). Все slots
инициализируются до регистрации. У кадра JS-функции count отрицательный: какие
slots сканировать, определяет stack map функции (`src/runtime/stack-maps.ts`) —
для адреса возврата каждого вызова, который делает функция, битовая карта живых
locations (backward liveness плюс destinations операции). Сборщик (`rt.gcMarkFrame`)
читает адрес возврата под root frame, находит запись и сканирует только
перечисленные locations и slots this/new.target/super receiver. Мёртвые slots
не очищаются; только destination, мёртвый до операции, получает tag undefined
(один байт), так как runtime может держать в нём результат через вложенный вызов.
Пролог общий: функция начинается с
`lea r10,[descriptor]; call rt.enterFrame` (`src/runtime/prologue.ts`), и stub
по статическому дескриптору (размер кадра, число slots и параметров, число
slots, которые начинаются с undefined) проверяет лимит стека, строит кадр под
адресом возврата функции, копирует this, new.target и аргументы, регистрирует
root frame и возвращается в функцию. Undefined получают только параметры и
locations, живые на входе в функцию (переменная, читаемая до присваивания);
остальные записываются раньше, чем их перечислит stack map. Функция с кадром
меньше страницы, у которой это только параметры (не больше восьми),
использует `rt.enterFrame0`…`rt.enterFrame8`: они копируют параметры без
цикла, если caller передал их все.
Safepoint в начале блока — проверка одного байта `rt.gcNeeded`: аллокатор
поднимает флаг, когда managed bytes (liveBytes + generator stacks) достигают
`rt.gcThreshold`, `rt.collect` сбрасывает его вместе с новым порогом. Аргументы остаются в caller slots до копирования
в callee. Результат копируется в caller до снятия callee root frame.

Receiver передаётся пятым аргументом Windows x64 ABI (caller stack+32).

Каждый JS frame копирует его до первой safepoint в дополнительный tagged Value
после обычных slots. Этот this root живёт до return и не очищается liveness.

For guarded method inlining (#716), `src/ir/inline.ts` replaces `currentThis`
with the evaluated receiver slot and gives each candidate fresh caller slots.
There is no separate callee frame on a guard hit. `src/ir/liveness.ts` and
`src/runtime/stack-maps.ts` establish the roots consumed by the collector:
receiver, saved callee, arguments and intermediate/result Values stay live
where either the inline body or original fallback needs them across a safepoint.
The result is written into the original call destination before the join.
These are ordinary precise caller roots, not an extra permanently live `this`
root. Fallback calls keep the ordinary ABI and receiver root. Inlined throwing
blocks inherit the call site's handler; no callee root record needs unwinding.
The allocation and catch/finally cases in `tests/call-overhead.test.ts` exercise
both paths with the hosted GC matrix. This does not cover captured state,
`arguments`, rest/default parameter setup, `new.target`, `super` or coroutines;
such method bodies retain their own frame.

Script var/function properties глобального объекта ссылаются на те же global
Values через static key/Value* table; lexical globals в неё не входят.
Два статических property nodes Function.prototype (name/length) трассируются
явно: managed heap index не содержит их адреса. Динамические свойства прототипа
идут через обычные property edges. Dynamic inferred name остаётся String root
в compiler slot до newFunction; внутри этой IR operation GC не запускается.
Также явно трассируются static call function, её metadata, mutable call property
и primitive prototypes. Удаление property после unlink обнуляет edges в node:
иначе static root table удерживала бы бывшее значение удалённого свойства.

Function.prototype.call регистрирует два runtime ranges: target Value и весь
incoming argv. Они сохраняются через reentrant JS safepoints и снимаются после
return. Box, создаваемый invoke для sloppy receiver, копируется в this root
callee до первой safepoint; после возвращения invoke этот временный box не читает.

Function.prototype.apply дополнительно создаёт managed raw buffer из скопированных
аргументов. Третий runtime range удерживает сам буфер и заполненные Values; count
увеличивается после записи каждого элемента. MarkRange отмечает allocation,
содержащую адрес values, до обхода элементов: иначе элементы были бы живы, а буфер
мог бы освобождаться. Stack/static ranges не совпадают с managed heap и безопасно
игнорируются на этом шаге. После return все три ranges снимаются; следующий GC
освобождает буфер. Вложенные apply и освобождение проверены в stress tests.
Static apply function и её property nodes также входят в явные корни.

Bound function сохраняет nullable FunctionLayout.bound pointer. HeapKind.boundData
содержит count, затем target, receiver и bound arguments как contiguous Values.
GC отмечает этот блок из callable object и обходит count+2 Values. Поэтому
сохранённые closures, receiver, аргументы и циклы имеют обычное время жизни.
Normal bound invoke объединяет bound/incoming args в managed raw buffer с тремя
runtime ranges: callee, incoming argv и combined argv. Constructor invoke
сохраняет instance, созданный и укоренённый IR, вместо bound receiver. После
возврата ranges снимаются; unreachable bound cycles/buffers освобождает GC.
Static bind function/properties включены в явную таблицу корней.

Материализованные Object/Array methods и их static property/metadata nodes также
трассируются явно. Array.prototype.toString регистрирует два contiguous Values
(boxed receiver и join callable) до Get/Invoke, сохраняя их через JS safepoints.
Callback может удалить собственный метод, очистить внешнюю ссылку или вызвать
вложенный toString. После return native helper снимает root scope. Array.join
body пока leaf-only: separator/item ToString и property Get не вызывают JS;
общий coercion этап обязан укоренить accumulator, keys/items и receiver перед
разрешением callbacks. Cycle guard включается после separator conversion.

Boolean/Number/String methods и metadata имеют такие же явные static roots.
Branded valueOf возвращает primitive payload, сохраняя signed zero и string
descriptor. Nondecimal radix formatter использует managed raw buffer 4416 bytes;
выдаёт interior string descriptor с UTF-16 данными. GC удерживает allocation по
interior pointer результата; внутренние scratch числа не являются roots.
Formatter leaf-only, использует SSE2/собственный remainder, без CRT/V8 runtime.
Number.toString radix conversion защищена input/output/local roots для user callbacks.

Bind metadata root-ит fresh bound Value, target и name/length temporaries через
getter callbacks. Аллокация bound data до metadata пока leaf-only; будущий
GetPrototypeOf proxy trap потребует отдельного аудита этого участка.

Apply root-ит length/key/number temporaries и initialized portion argv buffer.
Чтение length/indices и ToNumber могут вызывать native accessor/coercion callbacks.

Только script-level var/lexical/function bindings живут в global array. Вложенные
block/for/switch lexicals в main — локальные slots кадра; они не становятся
вечными глобальными корнями после выхода из области видимости.

Проверка порога выполняется перед IR operations. Начальный порог — 1 MiB managed
bytes; после сборки — max(1 MiB, 2 × live bytes). Leaf runtime helpers сами
не вызывают GC. Это сохраняет их временные raw pointers без регистрации
каждого внутреннего буфера. Reentrant call helper отдельно регистрирует ranges,
поскольку вызываемый JS входит в safepoints. Одна большая leaf операция может
временно превысить порог.
Итоговая уборка оставшихся allocations выполняется при завершении EXE.

## Контракт для следующих этапов

DefineProperty проверяет Object target до key coercion и ToPropertyDescriptor,
затем raw GetOwnDescriptor читает текущее состояние. ValidateDescriptor проверяет
configurable/enumerable/kind/writable/SameValue и меняет только local merged
record при успехе; отказ до commit не меняет target или mapped cell. Existing
properties сохраняют поля, отсутствующие в partial descriptor. String own keys
проходят compatible-descriptor validation; global var/function aliases остаются
nonconfigurable, но writable можно сбросить. Global alias table теперь содержит
24-byte entries (key, Value pointer, attributes) в .data; runtime property stores
и compiler storeGlobal проверяют один writable bit.

Array length value проходит два преобразования с roots: ToUint32, затем ToNumber
исходного Value. После callbacks читается актуальный length descriptor. Нативный
commit сначала определяет самый высокий nonconfigurable index, затем удаляет
indices выше него и восстанавливает length=barrier+1 при отказе; если barrier нет,
применяется requested length. Delete не вызывает JS, поэтому два прохода
эквивалентны descending deletion без перебора всех holes. Requested readonly
применяется и при отказе сокращения. Sloppy assignment игнорирует Boolean failure;
Object.defineProperty преобразует его в перехватываемый TypeError.
Некорректная длина выбрасывает RangeError. Запись readonly length не преобразует RHS.

Descriptor record — 104 bytes: enumerable/configurable/value/writable/get/set
Values (offsets 0/16/32/48/64/80), presence mask at 96. Presence bits 1/2/4/8/16/32
отделяют отсутствующее поле от explicit undefined. Mask -1 обозначает missing
own property; data/accessor complete masks — 15/51. GC сканирует только 6 Values,
не mask. ToPropertyDescriptor инициализирует output record до callbacks и root-ит
его range, input object и key/has temporaries. Has/Get выполняются поочерёдно
enumerable/configurable/value/writable/get/set; callable validation немедленная,
проверка mixed data/accessor — после чтения всех полей. Complete заполняет
отсутствующие поля независимо от прежнего содержимого initialized storage.
From создаёт свежий обычный объект с own data properties, обходя inherited setters.

GetOwnPropertyDescriptor box-ит target до key coercion, сохраняет boxed target
и key через callbacks, читает accessor functions напрямую, не вызывая getter.
Mapped arguments возвращают current cell Value. **proto** материализован как
настоящий static accessor node со стабильными native getter/setter functions;
node, functions и metadata properties добавлены в static GC roots. Старый virtual
fallback отключён. Тестовый roundTrip не экспортируется в production globals.

Object inspection methods получают rooted native frame с копией raw receiver,
argv range, converted key и boxed receiver. Own attribute lookup после coercion
остаётся leaf-only; учитывает data nodes и специальные array/string/global keys.
ToLocaleString root-ит lookup result и receiver через invoke callback. Общий
prependFunctionBuiltin сохраняет предыдущую цепочку свойств static owner;
методы и property nodes добавлены в явные static GC roots.

GlobalThis — static property node глобального объекта, отдельно прослеживаемый
GC (включая heap Value после переназначения). Удаление очищает node как прочие
static properties; новое присваивание создаёт обычный managed property node.
Known mutable global names читаются через runtime global object, без постоянного
снимка builtin value в compiler global slots. Лексические и локальные shadowing
bindings используют обычные slots/cells. Script function declarations используют
неудаляемые aliases; bare var builtin сохраняет configurable property.

`rootedFn` создаёт precise runtime scopes с сохранением исходных offsets locals.
Входной Value сохраняется снимком вместе с typed pointer на его контейнер;
output root удерживает только контейнер и не читает ещё не записанный результат.
Range удерживает свой heap buffer и Value elements. Local ranges обнуляются
до регистрации. Raw managed pointer представляется внутренней ссылкой, которая
не видна JavaScript. Scope сохраняет RAX/XMM0 при снятии и передаёт увеличенный
frame size emitter-у для корректного доступа к stack arguments.

Scopes подключены к преобразованиям числа/строки, арифметике, сравнениям,
битовым операциям и console.log. Property read/has/delete, array length, join, apply и number radix также
защищены scopes. Четыре native tests в runtime-roots.test.ts
проверяют живые байты после GC, изменение исходного Value, nested scopes,
освобождение после возврата, return registers и пятый argument. OrdinaryToPrimitive включён; coercion-hooks.test.ts проверяет callbacks и
мутации при сборке перед каждой операцией. Getter dispatch и дополнительные roots
bind metadata/newInstance/instanceOf проверены в accessor-runtime.test.ts;
Object.getOwnPropertyDescriptor и internal To/From/CompletePropertyDescriptor
проверены в property-descriptors/descriptor-conversion tests. DefineProperty и
exotic write invariants проверены в define-property/failure-state tests;
accessor syntax проверен в object-literal-methods.test.ts.

Source binding/capture analysis создаёт только необходимые cells и загружает
их из окружения. Captured for/let cells копируются до первого condition и
после body перед update; block cells создаются заново при каждом входе.
При добавлении других вызовов
пользовательского JS из runtime (getters, coercion hooks, callbacks) нужны явные
runtime root scopes либо проверяемое запрещение GC на время helper: текущего
межоперационного правила для reentrant вызовов недостаточно.
Исключения обязаны снимать root frames при unwind. Promise jobs/modules добавят
долгоживущие runtime roots. WeakMap требует ephemeron processing отдельно.

## WeakRef и KeepDuringJob

`WeakRef` (#304) живёт в отдельной prelude-части `weakRef`, которая линкуется
только при упоминании `WeakRef` в исходнике. Цель хранится единственным ключом
приватного WeakSet: сборщик не маркирует ключи WeakSet и вычищает мёртвые,
поэтому ему не нужен код для WeakRef; `__nonaWeakRefTarget` читает ключ
обратно. После сборки `deref()` возвращает `undefined`. Конструктор и `deref()`
добавляют цель в множество kept (KeepDuringJob); prelude оборачивает проход
микрозадач и очищает множество до и после каждого checkpoint (ClearKeptObjects),
так что основной скрипт и каждый callback таймера считаются заданиями. Символы
как цели отклоняются, WeakRef клонированных realm держат цель сильно.

## FinalizationRegistry

`FinalizationRegistry` (#305) — отдельная prelude-часть `finalizationRegistry`,
линкуется только при упоминании `FinalizationRegistry` в исходнике. Каждая
регистрация хранит цель единственным ключом приватного WeakSet, как WeakRef, и
читает её через `__nonaWeakRefTarget`; в сборщике кода для реестров нет.
Счётчик сборок отдаёт `__nonaGcCount`. Callback очистки запускается отдельным
заданием хоста: после checkpoint, на котором замечена новая сборка, prelude
переносит ячейки с мёртвой целью в список ожидания реестра и ставит несвязанный
(unref) таймер. Callback никогда не выполняется внутри сборщика или checkpoint,
а ожидающая очистка не удерживает процесс живым. `unregister` убирает и ячейки,
ожидающие очистки. Исключение в callback сообщается как исключение callback
таймера, остальные ячейки ждут следующего задания.

Ограничения: реестр с живыми ячейками удерживается сильно; символы как цели и
токены отклоняются; в клонированных realm цели держатся сильно, очистка не
запускается; в программе без таймеров нет следующего витка цикла событий, в
котором мог бы выполниться callback.

## Проверка

`tests/gc.test.ts` запускает реальные EXE: освобождение блоков/циклов, interior
strings, static prototypes, отсутствие false roots от чисел, сборка перед каждой
операцией, рекурсия, shared objects, давление памяти, истёкшие lexical scopes и
цепочка из 40 000 объектов. Test-only wrappers проверяют нативные gcCount,
gcRoots/liveBytes; нестандартный JavaScript builtin не добавляется.
`examples/compat/memory.js` сравнивает программу с циклами аллокаций с обычным Node.

## Own-key snapshots и bulk descriptors

HeapKind.valueList=6: count at 0, initialized tagged Values from offset 8.
GC traces every slot. OwnKeys snapshots строковые keys без callbacks; индексы
сортируются heapsort, остальные keys сохраняют creation order. Snapshot удерживает
динамические строки даже после удаления property nodes во время getter.
Enumeration methods root source, snapshot, result и промежуточную пару/descriptor.
DefineProperties сначала собирает все descriptors в typed ValueList: каждый record
занимает восемь Values — key, шесть полей и presence mask как Number Value. Только
после успешной коллекции начинается последовательный DefineOwnProperty. Native
mask восстанавливается из tagged Number; GC никогда не читает raw bitmask как tag.
Незаполненные slots нулевые до первой возможности повторного входа в JS.

## Integrity levels

Object flags bit1 используется preventExtensions; seal/freeze сначала устанавливают
его, затем применяют partial descriptors через DefineOwnProperty. Keys и target
удерживаются runtime roots. Descriptor fields инициализированы, raw presence mask
находится вне Value range. Accessor bodies не вызываются при integrity queries
или seal/freeze. Freeze mapped arguments проходит общий descriptor path и
отключает mapping, сохраняя текущее значение. SetPrototype сравнивает identity
до проверки nonExtensible: тот же prototype допустим, другой вызывает error.

## Literal methods/accessors

IR defineAccessor удерживает object/key/function в liveness set; native helper
rootedFn удерживает их и шесть initialized descriptor Values. Literal definition
обходит изменяемый public Object.defineProperty, но использует общий внутренний
DefineOwnProperty. Partial get/set descriptor сохраняет вторую половину пары.
NewMethod создаёт fresh function через leaf newFunction, затем удаляет private
prototype node и constructable flag до публикации/GC safepoint. Временный prototype
и его constructor node собираются при следующем GC. Metadata helper допускает
отсутствие prototype; методы получают length/name в правильном порядке.

## Super property references

Function.homeObject raw pointer удерживает исходный object literal; GC обходит
его, поэтому borrowed/bound method сохраняет связь даже после удаления внешних
ссылок. NewFunction/bound allocators инициализируют поле нулём, static payloads
расширены через FunctionLayout.size. Lowering хранит receiver и raw key.
На Get/Put заново читает текущий home prototype до key coercion; compound
операция преобразует raw key отдельно для Get и Put. Этот порядок проверен против
Node 26.9.0, в том числе mutation внутри key/RHS/getter; старые редакции
спецификации нельзя использовать как доказательство этого порядка.

Native superDescriptor проходит own descriptors по цепочке без вызова getters.
SuperGet вызывает найденный getter с исходным receiver. SuperSet вызывает setter
или делает ordinary data write на receiver через DefineOwnProperty; собственный
accessor receiver блокирует data write. Frame roots удерживают base/key/receiver/
value, complete и partial descriptors. Delete super вычисляет только expression
ключа без ToPropertyKey и выбрасывает ReferenceError.

## new.target ABI

Source functions получают шестой stack argument: pointer на new.target Value.
Обычный rt.invoke передаёт rt.undefinedValue (стрелке — её lexical new.target);
rt.invokeConstruct вызывает code source-конструктора напрямую и передаёт
new.target caller'а или сам callee. invokeConstruct по-прежнему отдельно
диспетчеризует native constructCode; native builtin ABI не изменён.
Source prologue копирует this и new.target в два последовательных rooted Values
после IR slots; root count=slotCount+2, argv scratch начинается после них.
Main entry передаёт undefined. Outgoing +40 в invoke переиспользует сохранённый
out pointer лишь после загрузки в RCX, когда старое значение больше не нужно.
Вложенные calls получают собственный new.target, без глобального mutable state.

## Explicit exception transfer

Source-frame handler records (272 bytes) сохраняют previous handler, RSP, catch
PC, gcRoots, pointer на rooted exception Value и cleanup snapshot. Полностью
сохраняются RBX/RBP/RSI/RDI/R12–R15 и все128 bits XMM6–XMM15. Handler area
располагается после argv scratch и не сканируется как Values. Catch destination
и живые catch locals входят в source roots через exceptional CFG liveness.

rt.throw копирует Value в catch frame, снимает runtime cleanup records до
snapshot, удаляет выбранный handler, восстанавливает roots/registers/RSP и
переходит в catch. В этой передаче нет callbacks или GC. Array.join регистрирует
cleanup record для joining guard; nested catch сохраняет внешний guard.
Return/break/continue снимают покидаемые handlers, catch captures получают
свежие cells. Это не OS exception handler; rt.fail остаётся fatal.
Ошибки языковых операций вызывают rt.throwTypeError/ReferenceError/RangeError.

## Finally completion routing

Try/finally использует внешний handler вокруг try/catch для pending throw.
Normal и exception paths исполняют отдельные IR copies finalizer; return и
break/continue также направляются через нужные finalizers при выходе из scope.
Lowering временно восстанавливает outer handler/finalizer stacks и snapshot
control targets, чтобы finalizer не видел циклы внутри своего try. Handler
снимается до выполнения finalizer, поэтому новый throw идёт наружу.

Pending return/throw Values остаются в отдельных IR slots, liveness удерживает
их через callbacks и GC. Новый abrupt completion из finalizer заменяет прежний;
обычное завершение восстанавливает его. Внутренний break в цикле finalizer не
теряет pending completion. Scope initialization каждой исполняемой копии
создаёт свежие captured lexical cells. Цена inline lowering — рост IR/code
при большом числе вложенных abrupt paths; общего completion dispatcher пока нет.

## Error objects and runtime failures

Error instances используют обычный O.size header с kind5 (Error tag), без
дополнительных managed полей. Семь prototypes — ordinary objects; NativeError
constructors наследуют Error, их prototypes наследуют Error.prototype.
Constructor(message) создаёт own writable/nonenumerable/configurable message
после ToString, undefined не создаёт свойства. Error.prototype.toString читает
и преобразует name прежде message, roots удерживают receiver и промежуточные
Values через getters/conversion callbacks. Static prototypes/functions/property
nodes явно включены в GC tracing, даже после удаления глобальных ссылок.

rt.throwTypeError/ReferenceError/RangeError конструируют intrinsic error со
статическим message, без JS callbacks и GC safepoints, и передают rt.throw.
Глобальная подмена конструктора не влияет на internal errors; own define
обходит inherited setters/readonly message. failIf принимает optional target,
по умолчанию сохраняет rt.fail для allocation/IO/internal invariant failures.
TDZ/missing mutable global/delete super — ReferenceError; const, callable,
receiver, descriptor, coercion и prototype checks — TypeError; invalid array
length/radix/argument limits — RangeError. Uncaught throw пока использует
общий fatal reporter, без stack trace. Runtime message: Invalid operation;
текст не претендует на совпадение с V8. Исключение — чтение и запись свойства
undefined/null (`rt.throwNullishGet`/`rt.throwNullishSet`, #503): сообщение как
в Node.js, `Cannot read properties of undefined (reading 'x')` и `Cannot set
properties of null (setting 'x')`; ключ-объект не преобразуется (это мог бы быть
пользовательский код), и тогда часть с ключом опускается. Деструктуризация
объектного паттерна от undefined/null (`rt.throwNullishDestructure`, #503):
`Cannot destructure property 'a' of 'null' as it is null.`, а для пустого
паттерна или вычисляемого первого ключа `Cannot destructure 'null' as it is
null.` V8 `Error.captureStackTrace` реализован
с placeholder-кадрами (prelude `errorStack`); ES2022 cause поддерживается (ошибки
конструируются с опцией `{cause: value}`).

## Symbol и Iterator GC roots

Symbol Value tag 6 содержит указатель на 16-байтный descriptor: sentinel `-1`
в первом слове, указатель на UTF-16 description во втором. Обычные property
keys и Symbol keys разделяют поле `P.key`; сравнение символов основано на
identity descriptor. Управляемые дескрипторы имеют `HeapKind.symbol`; GC
трассирует description. Статические well-known symbols находятся в data-секции.

Глобальный Symbol registry хранит связанный список `[next,key,symbol]`.
`rt.collect` удерживает каждый record, key и symbol. Iterator objects имеют
`O.kind=8`, payload: source Value и числовой index Value. GC трассирует source,
а source/iterator/next/result Values в вызовах пользовательских методов имеют
точные временные корни. Lowering хранит iterator и next в отдельных IR slots;
выход из тела цикла закрывает итератор, а исключение из next не закрывает его.

## RegExp replacement miss checks

For a pattern with only the global flag, the [RegExp compiler](../src/lib/runtime/regexp-vm-prelude.js)
can return a string of possible first units. It returns an empty string for
a single class that excludes ASCII and no string when no proof is available.
The native constructor roots the result across allocation, stores the optional
string pointer in the RegExp and marks it during collection. Recompilation
copies the pointer together with the new pattern and flags, including a null
pointer when the old proof no longer applies.

After input and replacement coercion, the replacement protocol may return
an unchanged ASCII string of at most 128 units when none of its units can
start a match. The [native guard](../src/runtime/regexp-ascii.ts) requires
an ordinary RegExp whose only own property is a writable, positive-zero
`lastIndex`, the original prototype, all original flag getters and the original
data property for `exec`. An unrecognized layout, possible match or other
input uses the regular protocol. It reads global and Unicode mode from the
observed flags string, avoiding a second observable read of `global`.
The [replacement tests](../tests/regexp-replace.test.ts)
cover reentrant coercion, recompilation, getters and frozen receivers under GC stress.

## RegExp capture result ownership

The [RegExp VM](../src/lib/runtime/regexp-vm.js) reuses private matching registers
between searches. Its `execute(compiled, subject, start, sticky)` API returns
successful capture bounds in an independently owned `Uint32Array`. The general
matcher copies registers; the digit-capture specialization writes its scalar
bounds directly into a fresh array. Internal consumers may retain that result
across another successful or failed `execute` call; the new search must not
overwrite its bounds. Slots 0/1 are unused, and `4294967295` marks a group that
did not participate. This guarantee
concerns results with captures, not identity of the shared empty capture buffer.

The public `RegExp.exec` consumer materializes strings and, for `d`, index arrays
from those bounds. For a mandatory literal prefix, one greedy captured `\d+`
and a nonempty literal suffix starting with a non-digit, compilation records a
specialized search shape. It excludes modifiers, `i/m/s/u/v`, alternatives,
lookarounds, backreferences, lazy/bounded/optional captures and missing literals.
The non-digit suffix makes backing up through digits unnecessary. After a rejected
run, search skips prefix starts whose captures would reach the same suffix or start
at the non-digit boundary. Prefixes that cross the boundary into a later run remain
eligible. The specialized public path consumes per-call scalar bounds without
an intermediate capture array or VM register preparation. The
[native implementation](../src/runtime/regexp-digit-exec.ts) handles unnamed
captures without `d`. It updates `lastIndex` before copying either string.
The constructor installs `lastIndex` as the first own writable property node;
its direct write checks that node and its attributes. A different node or a
read-only property uses the ordinary strict setter. The native path creates
every match property as an own data property, even when a prototype defines a
setter. The subject, receiver, copied strings and result are rooted
across allocation. Named captures and `d` use the VM's result materialization.
Unsupported patterns retain the general matcher and its Pike fallback.

Retained public results must remain stable across later calls,
collection and input/`lastIndex` coercion that reenters `exec`. Private buffer reuse
must preserve these independently observable values. For `d`, VM result
materialization allocates one fresh pair for the whole match and each
participating capture. `indices.groups[name]` references that capture's numbered
pair, so mutations through either property are visible through the other.
Distinct captures have independent pairs even when their bounds coincide, and
later matches allocate fresh pairs. Unmatched named captures have an own property
with value `undefined`. If a name is repeated in disjoint alternatives, its
property refers to the participating capture's pair, or is `undefined` when
neither participates. The same ownership rules apply to the scalar digit-capture
path and matches yielded by `matchAll`.
The native GC-stress [capture oracles](../tests/regexp-exec-captures.test.ts) and
[indices oracles](../tests/regexp-match-indices.test.ts) check these guarantees
on the host target (#742).
The [ordinary-source VM checks](../tests/regexp-vm.test.ts) also compare specialized
execution with Node and a forced general matcher, and verify that eligible public
calls avoid VM preparation and capture-bound buffers. Hosted performance acceptance
is tracked in the [capture report](../bench/regexp-capture/README.md).
