# Host APIs

`nona:gui` includes [asynchronous filtered single-file choice](gui.md#asynchronous-filtered-file-selection):
`Window.chooseFile({title, initialFolder, filters})` resolves an absolute local path
or `null`; `cancelFile()` cancels only file requests. Filters contain a name and
basename `patterns` and/or `mimeTypes`. See the reference for bounds, errors,
modal focus/lifetime guarantees and GTK portal/host chooser limits. Runnable
[media](../site/samples/gui-media.linux.mjs) and [model](../site/samples/gui-model.linux.mjs)
examples target Ubuntu x64 / GTK 4.14.

`nona:gui` also exports `VirtualList`, `createVirtualLog` and `createVirtualTable`
for [bounded rows, stable identity, selection and navigation](gui-virtual.md).

Ubuntu x64 programs can opt into `Window` and `Element` from `nona:gui` for a
retained native GTK scene. See the [window/lifecycle reference](gui.md) and
[element, layout, asset, drawing and native control reference](gui-elements.md).
Buttons, native text/password entry, toggles, deferred input and asynchronous
system folder selection require Ubuntu 24.04 x64/GTK 4.14. Multiline textviews support
[UTF-16 selection snapshots and incremental append/trim](gui-elements.md#selection-and-incremental-output);
[`Window.writeClipboardText`](gui-elements.md#clipboard-writing) writes Unicode
using GDK-owned storage up to 1,048,576 UTF-16 units (3,145,728 UTF-8 payload
bytes), independently of textview/scene limits. Invalid Unicode, NUL, type or
capacity is rejected atomically. External paste requires a servicing window and
event loop; the provider can outlive its writer window. The
[hosted desktop checks](../.github/workflows/gui-desktop.yml) exercise X11 and
Wayland. Unrelated ELF programs keep their dependency baseline.
Password values use the documented application `text`/`input` API; GTK stores
only masks in its accessible editable buffer. See the
[password behavior and confidentiality boundary](gui.md#native-password-entry-693).
The [service-console sample](../site/samples/gui.linux.mjs) covers service/log and
settings screens, local assets, real child stdout, IM composition, folder
selection/cancellation and disposal. See its [build and installation commands](gui.md#acceptance-application)
and [hosted receipt requirements](gui.md#validation-and-acceptance-receipts).
`Window.inspectSurface()` copies actual mapped GDK backend, scale, dimensions and
recent presentation timing for diagnostics; requested environment values are not
substitutes for those observations.

`measureText(text, options)` uses the same Pango font/layout contract as text
elements and returns `{logical, ink, baseline, lineCount}` in logical pixels.
It works before any window opens, with no GTK display initialization or scene
commit. Options include wrapping to a width, ellipsis, `textAlign` and copied
color spans with checked half-open UTF-16 ranges. See the
[complete contract](gui-elements.md#text-measurement-and-layout) and
[runnable text sample](../site/samples/gui-text.linux.mjs).

Windows x64 programs can import `SettingsWindow` from `nona:win32/settings`
for a modeless checkbox/seven-choice settings dialog. Windows belong to the
main JavaScript thread, with native-only synchronous procedures and deferred
I/O-poller delivery. Save returns draft values; Cancel and close discard them.
Open windows keep the process alive; explicit close/dispose leaves background
work running. Other targets, including Windows ARM64, reject the import.
See the [full event, exception, lifetime and progress contract](win32-settings.md)
and [GUI sample](../site/samples/settings.win32.mjs).

The process adapter provides native signal delivery and independently registered
diagnostic reports. Reports contain Nona allocator, OS resource and network
snapshots; fatal output uses static native storage. See [process](process.md).

Process thread CPU accounting uses real Windows thread times, Linux/BSD
RUSAGE_THREAD or Darwin Mach thread_info. POSIX process.execve replaces the
current image through the native kernel syscall using original owned argv/envp
vectors. Windows exposes the function and throws
`ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` before argument validation, matching
Node.js 26. Native probes verify self-reexecution and PID identity.

POSIX process credentials accept numeric IDs and names. Darwin resolves names
through OS libSystem account services and uses native initgroups. Linux/BSD
resolve local /etc/passwd and /etc/group using original scanners and pass actual
IDs to native credential syscalls; remote NSS/LDAP/NIS resolution is absent.

Process memory reporting queries current native resident memory on every target.
Its allocation-free private adapter walks Nona's actual allocator mappings and
buffer owners; the public Node-compatible fields describe Nona allocation
semantics as detailed in [process](process.md), without inventing V8 counters.

Process environment mutation publishes an original owned native UTF-8 envp
vector for native execution adapters. Windows also updates kernel32 environment
state; Darwin updates the authorized OS libSystem environment. Linux/BSD do not
pretend to offer a kernel setenv operation or modify unrelated library state.

Nona programs run without Node.js. The host APIs below are implemented by the
native runtime and small JavaScript preludes compiled into every executable.

See [native platforms](native-platforms.md) for the OS/CPU capability matrix. The [process adapter](process.md), timers, clocks and the shared runtime are available on every enabled target. The optional filesystem adapter requires Windows or Linux.

Process standard streams use native descriptors without external libraries:
UTF-8/byte writes are synchronous, and flowing stdin is polled by the event loop.
The process adapter also provides lifecycle/warning events, OS CPU/resource
queries and native process control; see its documented compatibility boundaries.
Native process file reads support dotenv loading on every target independently
of the optional filesystem module. POSIX numeric credential operations and
native memory availability/limits use the selected OS's actual ABI.

Script functions can shadow built-in and host global names such as `escape`, `unescape`, `process`, timers and `TextEncoder`/`TextDecoder`. Runtime initialization completes first; declarations install writable, enumerable, nonconfigurable global properties.

## Global `fetch`

On Windows x64 and Linux x64, `fetch` is available without imports in scripts,
CommonJS and ES modules. It supports HTTP/HTTPS string or URL inputs, validated
case-insensitive headers, UTF-8 strings and Uint8Array/Buffer upload bytes,
JSON/text/arrayBuffer responses, redirects and AbortSignal cancellation.
Responses resolve at headers, including 401: the application owns reauthentication
and retry. Consume or cancel each response body. The existing native transports
and `Readable.toWeb` provide demand-driven reads with explicit 16 KiB byte
queues; errors, cancellation and completion release their listeners and unread
bytes through one cleanup path. See the [supported subset, ownership and
buffering guarantees with tests](network.md#global-fetch).

## Internationalization (`Intl`)

Nona has its own `Intl` for the `en`/`en-US` locale (`NumberFormat`, `DateTimeFormat`, `Collator`, `PluralRules`, `getCanonicalLocales`, `supportedLocalesOf`) and `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString` and `localeCompare` delegate to it. Other locales fall back to `en-US`; the time zone is UTC. It is linked only when a program names one of these. See [intl](intl.md).

## Paths (`node:path`)

`node:path` and `path` provide Node.js 26 path manipulation without filesystem
access. Import the default object or named functions from ES modules. `posix`
and `win32` expose both flavors on every native target; `node:path/posix`,
`node:path/win32`, `path/posix` and `path/win32` expose a particular flavor.

The API includes `normalize`, `join`, `resolve`, `relative`, `parse`, `format`,
`basename`, `dirname`, `extname`, `isAbsolute`, `toNamespacedPath`, `matchesGlob`,
`sep` and `delimiter`. The target operating system selects the default flavor.
`resolve` and `relative` read the executable's current directory at runtime.
Path reads only the requested working-directory information and does not
initialize the full process object when imported.
See [paths](path.md) for examples and compatibility boundaries.

## Timers and the event loop

Globals: `setTimeout(callback, delay, ...args)`, `setInterval`, `clearTimeout`,
`clearInterval`, `setImmediate(callback, ...args)`, `clearImmediate`,
`queueMicrotask(callback)` and `performance.now()`.

- Immediates run in registration order after the current timer phase, draining
  microtasks between callbacks. An immediate registered by an immediate waits
  for the next iteration. Handles provide `ref()`, `unref()`, `hasRef()` and
  `[Symbol.dispose]()`, including the `process.ref()`/`process.unref()` protocol.
  An unreferenced immediate does not keep the process alive. Cancelled and
  completed handles cannot be reactivated.

- After the top-level program the entry runs an event loop: it drains the
  Promise job queue, then repeatedly waits for the nearest timer deadline, runs
  that callback and drains the job queue again. The process exits when no
  timers remain.
- Timers are ordered by deadline, then by registration order. The delay follows
  Node.js: it is converted with `ToNumber`, and values that are `NaN`, below 1 or
  above 2^31-1 become 1.
- Timer ids are Numbers (Node.js returns `Timeout` objects). `clearTimeout` and
  `clearInterval` accept any id; unknown ids are ignored.
- The event loop owns a private registry of active timers and Immediates.
  Cancellation and one-shot delivery remove entries. When deleted records
  outnumber both 64 and the live entries, the registry copies its live entries
  in insertion order into a fresh Map. This bounds retained registry records
  by current live work plus a small fixed allowance and preserves timer lookup
  and active-resource reporting across rebuilds.
- Waiting uses `Sleep` on Windows and `nanosleep` on Linux, so an idle program
  does not use the CPU. On Windows the resolution is the system timer tick
  (typically 15.6 ms).
- While sockets or servers from [`node:net`/`node:http`](network.md) are open,
  the loop waits for socket readiness (`poll` on Linux, `WSAPoll` on Windows)
  with the nearest timer deadline as the limit, and runs the ready sockets'
  callbacks, draining the job queue after each. The process exits when no
  timers and no referenced sockets or servers remain.
- Native protocol service is distinct from ready-event delivery. The timer loop
  permits a poller's optional `service()` hook at elapsed-time checkpoints after
  polling and between callbacks and their job drains (including due timers and
  immediates). A hook must neither enter JavaScript nor consume/replace a ready
  enumeration. GTK uses it for nonblocking D-Bus/display dispatch on the owning
  thread; queued application events still run in the normal poller order.
  Checkpoints are throttled to 10 ms of elapsed time after a service pass; they
  do not add a timer, keep the process alive or shorten an idle blocking wait.
  A callback, job drain or individual native dispatch is not preemptible, so
  this is no wall-clock response guarantee. Poller snapshots are reused and
  released on success/throw; a nested poll receives separate scratch storage.
  [GUI/child loop regressions](../tests/gui-poll-bookkeeping.test.ts) check
  enumeration, callback/job order, handled exceptions, nested registration,
  overdue timer fairness, idle waits and disposal.
- `performance.now()` uses the monotonic clock (`QueryPerformanceCounter`,
  `clock_gettime(CLOCK_MONOTONIC)`) and counts milliseconds from program start.
  `performance.timeOrigin` is the wall-clock time of program start in
  milliseconds since the epoch. `performance.mark`/`measure` store
  `PerformanceMark`/`PerformanceMeasure` entries that `getEntries`,
  `getEntriesByName`, `getEntriesByType`, `clearMarks` and `clearMeasures`
  query; a `measure` naming a missing mark throws a `SyntaxError` with code
  `ERR_INVALID_PERFORMANCE_MARK`.
- An uncaught exception in a timer callback terminates the process with exit
  code 1, like an uncaught exception in the top-level program. The error's
  `stack` (or `String(value)`) is printed on stderr first, whether or not the
  program uses `process` (#501).
- Realms created by the Test262 host do not install their own timers.

## Long-running programs

- The collector counts committed coroutine stacks (1 MiB per running async
  function or generator, `rt.generatorStackBytes`) towards its threshold, so
  abandoned coroutines, whose stacks only the sweep releases, trigger
  collections like ordinary garbage.
- `tests/stability.test.ts` checks that ten times more timer firings (with
  promise jobs and garbage in every tick) do not raise peak memory, that
  thousands of abandoned coroutines are released, and that a program waiting
  for a two-second timer uses almost no CPU.

## Events

`node:events`, `events` and `nona:events` resolve to the same built-in module.
The default export and named `EventEmitter` export are the same constructor.

- Listener registration: `on`/`addListener`, `once`, `prependListener` and
  `prependOnceListener`. Dispatch is synchronous, preserves registration order,
  binds `this` to the emitter and snapshots listeners before calling them.
  As in Node.js, `once` and `prependOnceListener` register their wrapper
  through `this.on` and `this.prependListener`, so subclass overrides see it.
- Listener removal: `off`/`removeListener` removes the most recently registered
  matching listener; `removeAllListeners` supports one event or every event.
  `newListener` and `removeListener` notifications expose original once listeners.
- Introspection: `listeners`, `rawListeners`, `listenerCount` (including its
  optional listener filter), `eventNames`, `getMaxListeners`, `setMaxListeners`.
  Event names support strings, symbols and other property keys.
- Error dispatch: unhandled `error` events throw; `errorMonitor` observers run
  first. `captureRejections`, constructor options and `captureRejectionSymbol`
  support rejected listener promises and custom rejection handlers.
- Module helpers: `listenerCount`, `getEventListeners`, `getMaxListeners`,
  `setMaxListeners`, Promise-based `once`, and async-iterator `on`. The iterator
  supports buffered events, pending requests, error cleanup, `close` events,
  cancellation, and high/low watermarks for emitters with `pause`/`resume`.
- `EventEmitter.defaultMaxListeners` and `EventEmitter.captureRejections` are
  writable; named exports track their current values.

`once` and `on` accept externally supplied signals with `aborted`, `reason`,
`addEventListener` and `removeEventListener`. `addAbortListener` returns a
subscription disposable under `Symbol.dispose`. The `Symbol.dispose` and
`Symbol.asyncDispose` globals use the distinct symbol identities from Node.js 26.

`structuredClone(value, { transfer })` is a global linked when a program names it.
It follows the HTML structured clone algorithm on one thread: cycles and shared
references are kept, and class instances become plain objects. Functions, symbols,
weak collections and Proxy objects throw a `DOMException` named `DataCloneError`.
The `transfer` option detaches the listed `ArrayBuffer`s.

Serialization snapshots enumerable own string keys, then checks that each key
is still own before reading its value. Earlier getters can delete or replace
later properties; inherited fallbacks and newly added keys are not copied.
This also applies to arrays. Proxy rejection precedes inspecting the object and
does not invoke traps, including for revoked, callable and nested proxies.
`RegExp` clones use intrinsic source and flags, ignore overridden accessors, and
reset `lastIndex` to zero. The reusable Node.js oracle fixtures in
[`tests/helpers/structured-clone.ts`](../tests/helpers/structured-clone.ts)
check these observable behaviors and the buffer graphs below without workers.

Buffer cloning preserves resizable `ArrayBuffer` metadata and the fixed-length
or length-tracking behavior of typed arrays and `DataView`s, including nonzero
offsets. All views and other references to one source buffer use one destination
buffer. An ordinary clone has independent bytes; a `SharedArrayBuffer` clone is a
distinct wrapper sharing bytes and, for growable buffers, the current length.
Detached and out-of-bounds views cannot be serialized.

Transfer consumes and validates the transfer list before reading the graph.
Listed buffers are transferred after serialization, so getters can change the
bytes or resize them before transfer. Serialization failure does not detach
buffers; receiving an invalidated view can fail after detachment. A getter that
detaches an already-validated transfer entry follows Node.js's behavior: the
receiver gets an empty fixed buffer, or fails if its serialized views require
the original extent or resizability. See the [buffer ownership guarantee](runtime-memory.md#buffer-backing-store-ownership).

Nona supplies `Event`, `CustomEvent`, `EventTarget`, `AbortController`,
`AbortSignal` and `DOMException` globals. Event targets support listener objects,
capture matching, once listeners, signal removal, cancellation and dispatch
mutation. `AbortSignal.abort`, `timeout`, `any` and `throwIfAborted` are supported.
`addAbortListener` subscriptions on Nona signals survive `stopImmediatePropagation`.
The cancellation subscriptions used by `once` and `on` have the same protection.
`AbortSignal.any` follows actual source cancellation; synthetic `abort` events do
not cancel composed signals. Replacing `onabort` retains its original listener slot.
`NodeEventTarget` additionally supplies emitter-style registration, single-argument
`emit`, event names, listener counts, removal and limits. Target listeners are
unique by callback and capture flag. Introspection and max-listener module helpers
accept both emitters and targets. Uncaught target listener failures are queued as
uncaught asynchronous errors.

`EventEmitterAsyncResource` runs listeners in its construction context and exposes
`asyncId`, `triggerAsyncId`, `asyncResource` and `emitDestroy`. The independent
`node:async_hooks` / `nona:async_hooks` module provides `AsyncResource`,
`AsyncLocalStorage`, `executionAsyncId`, `triggerAsyncId`,
`executionAsyncResource` and `createHook`. Manual resources support scope entry,
binding, explicit destruction and init/before/after/destroy notifications. Local
storage supports run, enterWith, exit, disable, bind and snapshot; contexts are
captured when Promise reactions, await continuations, timers and microtasks are
registered.

Captured bind, snapshot and resource contexts retain their original stores after
later `enterWith` or `disable` calls, and restore the caller's context on return.
Registration reuses immutable context records rather than copying a Map for
every Promise reaction; scope changes create a new record and store map.
Promise reactions, timers and microtasks retain the record directly and restore
the calling context after success or failure, without creating extra callback wrappers.
Callbacks already in their captured context bypass redundant scope calls.
If a callback changes its store, the calling context is still restored.

Boundaries: hooks describe explicitly created resources; native Promise and timer
resource creation, Promise resolution hooks, GC-triggered destruction and Node's
async resource type catalog are not emitted. Promise scheduling and storage
regressions compare callback traces and stores with Node, without requiring
its automatic `PROMISE` init/before/after/promiseResolve notifications. Internal
allocation diagnostics (`--call-stats`; see the [Promise measurement protocol](../bench/README.md#promise-allocation-and-scheduling-baseline-721))
are not resource hooks and must not create observable async resources.
Timer callbacks preserve captured
context IDs rather than creating Node timer IDs. `AbortSignal.timeout` uses an
unreferenced timer: it can fire while ordinary timers keep the loop active, but
neither the signal nor its abort listeners keep the process alive. Event dispatch
has no DOM hierarchy. Diagnostic wording, private storage and async ID numbers
are implementation details. Listener-limit warnings use `process.emitWarning`
where the process adapter supports it. See the
[Node events reference](https://nodejs.org/api/events.html).

Native CI executes shared cancellation and async-context probes with allocation
stress on all eight targets, including the BSD guests. The Node host jobs also
run the EventEmitter and EventTarget oracle suites; see
[native verification](native-platforms.md#verification) for the coverage.

## Buffer and binary data

The global `Buffer` and the `node:buffer`, `buffer` and `nona:buffer` ES modules use the same constructor on every native target. Buffer storage is a native `Uint8Array`: indexing, iteration, ArrayBuffer views and inherited typed-array methods work without an interpreter or external libraries.

`Buffer.from` copies strings, buffers, arrays, array-like objects and JSON buffer records. An ArrayBuffer or SharedArrayBuffer argument shares its backing store. `slice` and `subarray` return Buffer views that share storage; `Buffer.from(buffer)` makes a copy.

Supported encodings are UTF-8 (`utf8`, `utf-8`), UTF-16 little endian (`utf16le`, `utf-16le`, `ucs2`, `ucs-2`), Latin-1 (`latin1`, `binary`), ASCII, hex, base64 and base64url. UTF-8 decoding preserves a BOM and replaces malformed input; UTF-8/UTF-16 writes do not store incomplete characters. Hex decoding stops at the first invalid byte pair; base64 accepts whitespace and the URL-safe alphabet.

The API includes `alloc`, `allocUnsafe`, `allocUnsafeSlow`, `byteLength`, `isBuffer`, `isEncoding`, `compare`, `concat`, `copyBytesFrom`, `poolSize`; instance conversion, JSON, inspection, equality, comparison, overlapping copy, fill, write, shared slices, swap16/32/64, includes/indexOf/lastIndexOf; signed/unsigned integer reads and writes in both byte orders (fixed widths and one through six bytes), float/double access, 64-bit BigInt access, and Uint spelling aliases. Searches accept the Node 26 exclusive `end` bound. Aligned unsafe allocations accept powers of two through 2 ** 30 and align the actual native backing address.

`atob` and `btoa` are also globals (writable, configurable, non-enumerable). Invalid input throws a `DOMException` named `InvalidCharacterError`.

The module also exports `isAscii`, `isUtf8`, `atob`, `btoa`, `transcode` (UTF-8, UTF-16LE, ASCII and Latin-1), `INSPECT_MAX_BYTES`, `kMaxLength`, `kStringMaxLength` and `constants`. `SlowBuffer` is retained as a legacy compatibility export. The default export is the shared module API object.

Global and module `Blob` and `File` constructors provide immutable copied data, `size`, `type`, `slice`, Promise-returning `text`/`arrayBuffer`/`bytes`, and File `name`/`lastModified` metadata. Blob string parts normalize unpaired surrogates; `endings: 'native'` uses CRLF on Windows and LF elsewhere. Returned bytes and ArrayBuffers are independent copies.

`Blob.stream()` returns a byte `ReadableStream`; `Blob.textStream()` returns a UTF-8 text stream with BOM removal, replacement decoding, and characters retained across part boundaries. Streams support default readers, byte BYOB readers with buffer transfer and minimum reads, `read`, `closed`, reader cancellation/release, locking, stream cancellation, async iteration (`values`), `tee`, `pipeTo` and `pipeThrough`. Each byte chunk is independent of Blob storage. The WritableStream dependency accepts asynchronous underlying sink callbacks, queues writes, and provides writers, close and abort. Piping honors `preventClose`, `preventCancel`, `preventAbort` and an AbortSignal-compatible `signal` (initial or mid-transfer cancellation). The original AbortController supplies native signals; Blob piping protects their cancellation subscriptions against stopImmediatePropagation. External signals can also use the `aborted`/`reason`/`addEventListener`/`removeEventListener` protocol.

`URL.createObjectURL(blob)` registers immutable Blob data under a unique process-local `blob:nodedata:` URL. `resolveObjectURL(url)` returns a fresh Blob wrapper or undefined for an unknown/revoked URL. Query strings and fragments do not change the registry lookup. `URL.revokeObjectURL(url)` releases the registry entry; previously resolved Blobs remain valid. Registered data stays reachable until revocation or process exit.

### URL and Web Streams dependency boundaries

The global `URL` and `URLSearchParams` are described in [URL](#url); `URL.createObjectURL` and `URL.revokeObjectURL` register `blob:nodedata:` object URLs for Blobs. The global ReadableStream and reader prototypes support streams returned by Blob; arbitrary underlying-source construction, configurable queuing strategies and TransformStream construction are not yet provided. These dependency APIs are independently authored and use no external runtime library.

Teeing a cancelled or completed stream preserves its terminal state. A tee branch cancellation waits for the other branch to cancel or consume the source to EOF; branch reasons are combined when cancelling the source. Writable sink initialization rejection and controller errors reject acquired writers' `closed` promises, including writers acquired after the failure.

### Buffer module limitations

- Allocations are independent and zero-filled, including unsafe allocations. `poolSize` is present but no shared slab pool is used. Nona's backing-store and reported maximum lengths are 2 ** 31 - 1 bytes, smaller than Node's platform-specific maxima.
- CommonJS `require('buffer')` is unavailable; use ES imports. Buffer error classes and codes are covered by oracle tests, but diagnostic wording and base64 DOMException prototypes may differ from Node.
- `node:fs` continues to return Uint8Array data. Convert it with `Buffer.from(bytes)` when Buffer methods are needed.

See the [Node 26 Buffer reference](https://nodejs.org/docs/latest-v26.x/api/buffer.html) for the shared API contract and [the runnable Buffer sample](../site/samples/buffer.mjs).

## JSON to UTF-8 bytes

`nona:json` exports `stringifyToBuffer(value, replacer, space)`. It serializes `value` straight into a UTF-8 byte buffer and returns a `Buffer` that is byte-for-byte equal to `Buffer.from(JSON.stringify(value, replacer, space))`, without building the UTF-16 string first. It returns `undefined` where `JSON.stringify` returns `undefined` (a function, a symbol or `undefined`), and throws the same errors: a `TypeError` for a BigInt or a cycle (no partial output), and whatever a `toJSON` method or replacer throws. The replacer, `toJSON`, indentation and property order follow `JSON.stringify`; lone surrogates are written as `\uXXXX` escapes. Use it to write JSON to a file or a socket.

```js
import { stringifyToBuffer } from "nona:json";
import { writeFileSync } from "nona:fs";

writeFileSync(
    "out.json",
    stringifyToBuffer({ ok: true, name: "Nona" }, null, 2),
);
```

`JSON.stringify` itself does not change. The `node:http` server uses the same byte serializer for `res.end(JSON.stringify(value))` and `res.write(JSON.stringify(value))` when `JSON.stringify` is the unmodified intrinsic: the compiler passes the value to the response, which writes the bytes to the socket without the intermediate string, a second UTF-8 encoding or a `byteLength` scan. The observable result is the same as for the plain call.

## Streams

`node:stream`, `stream` and `nona:stream` expose the same original Stream,
Readable, Writable, Duplex, Transform and PassThrough constructors on every
native target. They inherit the canonical EventEmitter used by process.
`node:stream/promises` and `node:stream/consumers` also have bare and nona aliases.
`node:stream/web` (with `stream/web` and `nona:stream/web`) exports the Web stream
classes Nona has, identical to the globals: `ReadableStream`,
`ReadableStreamDefaultReader`, `ReadableStreamBYOBReader`, `WritableStream` and
`WritableStreamDefaultWriter`. `TransformStream` and the other classes Nona lacks
are not exported.
No Node.js source, external interpreter or third-party polyfill is bundled.

Readable queues implement demand, push/unshift/read, object and byte modes,
encoding, flow control, readable/data/end events, pipe/unpipe and backpressure.
Writable queues implement write/end, callbacks, cork/uncork, writev, drain,
final/finish and destruction. Duplex half-open controls and Transform flushing
share these queues. Construction and destruction callbacks retain exact-once
completion; errors and premature closes propagate to observers and pipelines.

The module includes callback and Promise finished/pipeline, compose,
addAbortSignal, high-water-mark configuration, state/brand queries and the
asynchronous iterator/disposal protocol. Readable.from supports synchronous and
asynchronous iterables; iterator cancellation releases the source. Operators
map, filter, flatMap, drop, take, toArray, forEach, some, every, find and reduce
support abort and bounded concurrency where applicable. Consumers provide
buffer, arrayBuffer, text, json and blob.

Readable/Writable/Duplex fromWeb and toWeb retain one reader/writer and propagate
queue pressure, locks, cancellation and terminal errors. Blob streams use their
private original brand bridge. Web adapters returned by stream are supported;
this does not extend the separate global Web Stream constructors to arbitrary
underlying sources. The byte high-water mark defaults to 16 KiB on Windows and
64 KiB on other targets, matching Node 26; object mode defaults to 16 objects.
Native CI runs original pipeline, queue, identity, operator, Web cancellation
and construction/destruction fixtures under GC stress on all eight targets.
The asynchronous-context bridge initializes on the first async-hooks module access. Programs that do not use it allocate no resource/storage maps. Reactions registered before initialization retain root storage when the API is later activated; callback scope changes are restored on success and failure.

The Promise diagnostics and regressions in #721 preserve that context boundary: each
reaction retains its captured record until delivery and still uses the prelude
when context tracking is active. A callback that activates tracking lazily must
restore root storage before the next sibling runs, including after a throw.
Allocation counters remain internal diagnostics. See the
[source-context tests](../tests/async-hooks-source.test.ts) and
[measurement record](promise-performance.md); this partial work adds no Promise hook
events or new scheduling checkpoints.

See the [runnable Stream sample](../site/samples/stream.mjs).
Blob piping retains its startup Promise constructor. Releasing a reader preserves a pending closed Promise and uses one shared release error; a reader that was already closed receives a new rejected closed Promise. This matches Node 26 identity and avoids redundant cleanup allocations under GC stress.

Stream constructors and process standard I/O are initialized on first use. Reading process metadata does not create stream queues or standard-stream instances; direct standard-I/O access and warning output retain the canonical Stream constructors.

Internal stream work reuses the stream's private state object across helper calls
and queued callbacks. Flow, pressure and destruction flags are still read when
used, including after user callbacks; public `read`, `push` and event delivery
retain their normal dispatch. The private lookup invokes the startup-captured
`WeakMap.prototype.get` through the captured `Reflect.apply`, even if application
code replaces those methods. Reentrancy
and ordering coverage lives in
[`tests/stream-source.test.ts`](../tests/stream-source.test.ts); the ordinary
compiled mixed-pipe control in
[`tests/child-process-work.test.ts`](../tests/child-process-work.test.ts) counts
complete allocations through callback, tick, Promise and timer work.

The [same-host Linux fetch comparison for PR #671](https://github.com/40oleg/nona/issues/664#issuecomment-7326738231)
isolated the private own-property/direct WeakMap lookup change in `stream.js`:
RSS growth was 8,764 KiB unchanged (fail), 6,460 KiB restoring only `stream.js`
(pass), 8,676 KiB restoring only readable/writable helpers (fail), and 6,596 KiB
restoring all three (pass), against the unchanged 8,192 KiB allowance. All four
retain-all controls discriminated. The repair restores the exact `stream.js`
blob from `e5d9bcdf0b6699269f763e05d48d7fb0643fa9e1`, including its original
end of file, while preserving readable/writable state threading, initialized
state rules, callback dispatch and the GUI and child-process fixes. The
canonical [hosted fetch acceptance](../tests/fetch.test.ts) remains required;
full forced-GC desktop timing and the other release requirements remain open.

Private Web-stream rejection bookkeeping marks owned Promises handled without constructing discarded species Promises. Piping without an abort signal does not allocate an unused cancellation Promise.

## zlib

`node:zlib`, `zlib` and `nona:zlib` are one module: Nona's own DEFLATE codec
(RFC 1951) with zlib (RFC 1950) and gzip (RFC 1952) framing, Adler-32 and
CRC-32. No zlib library, C code or DLL is bundled. The module exports the
synchronous, callback and stream APIs of Node.js:

- Synchronous: `deflateSync`, `inflateSync`, `gzipSync`, `gunzipSync`,
  `deflateRawSync`, `inflateRawSync` and `unzipSync` take a string, Buffer,
  TypedArray, DataView or ArrayBuffer and return a Buffer. `unzipSync` reads
  either gzip or zlib framing.
- Callback: `deflate`, `inflate`, `gzip`, `gunzip`, `deflateRaw`,
  `inflateRaw` and `unzip` take the same input and call `callback(error,
result)` asynchronously.
- Streams: `createDeflate`, `createInflate`, `createGzip`, `createGunzip`,
  `createDeflateRaw`, `createInflateRaw` and `createUnzip` return Transform
  streams from the [stream module](#streams), and the classes `Deflate`,
  `Inflate`, `Gzip`, `Gunzip`, `DeflateRaw`, `InflateRaw` and `Unzip` are
  exported. They support `pipe`, `pipeline`, `for await`, `flush(kind,
callback)`, `params(level, strategy, callback)`, `reset()`, `close()` and
  `bytesWritten`.
- `crc32(data[, value])` computes CRC-32 of a string or view, continuing from
  `value` when it is given. Adler-32 is used internally and is not exported,
  as in Node.js.

Options, for every function and stream: `chunkSize` (at least 64, default 16384), `windowBits`
(8–15; 0 on inflate reads the window size from the header; gzip rejects 8),
`level` (-1–9), `memLevel` (1–9), `strategy` (`Z_DEFAULT_STRATEGY`,
`Z_FILTERED`, `Z_HUFFMAN_ONLY`, `Z_RLE`, `Z_FIXED`), `dictionary` (for raw
and zlib framing), `flush` and `finishFlush` (`Z_NO_FLUSH` to `Z_BLOCK`),
`maxOutputLength` (inflate raises `ERR_BUFFER_TOO_LARGE` above it) and `info`
(the result is `{ buffer, engine }`). Stream options such as `highWaterMark`
are passed to the stream. Invalid option values raise `ERR_INVALID_ARG_TYPE`
or `ERR_OUT_OF_RANGE` with Node.js's messages.

`constants` has Node.js's names and values for the flush modes, return codes,
levels, strategies, modes and window and memory limits. The `Z_*` names are
also properties of the module, as in Node.js. `codes` maps each return code
to its name and back.

Corrupt or truncated input raises an `Error` with Node.js's message, `errno`
and `code` (`Z_DATA_ERROR`, `Z_BUF_ERROR` or `Z_NEED_DICT`). The same input
produces the same code and message as in Node.js in the tests, which compare
the results with the Node.js oracle; the callback and stream forms emit the
same error, the callback through `callback(error)` and streams through
`'error'`.

Limitations:

- Brotli is not provided: `brotliCompressSync`, `brotliDecompressSync`,
  `brotliCompress`, `brotliDecompress`, `createBrotliCompress` and
  `createBrotliDecompress` throw `ERR_NONA_UNSUPPORTED`. The `BROTLI_*`
  constants exist for compatibility only. Brotli is tracked in a separate
  issue.
- The compressed bytes are valid DEFLATE, zlib and gzip, and the tests check
  that Node.js decodes them, but they are not byte-identical to Node.js's zlib
  output for the same options. Decompressing a stream gives the same bytes
  from either implementation.
- The `http` client does not decompress response bodies, as in Node.js. Pipe
  a `Content-Encoding: gzip` response through `createGunzip()` (or
  `createInflate()` for `deflate`) to decode it.

A [runnable zlib sample](../site/samples/zlib.mjs) compresses and decompresses
data with the sync, callback and stream APIs.

## URL

The global `URL` and `URLSearchParams` (also exported by `node:url`) follow the
[URL Standard](https://url.spec.whatwg.org/): special schemes (`http`, `https`,
`ws`, `wss`, `ftp`, `file`) with default ports, backslashes and dot segments,
relative references against a base, other schemes with an authority or an
opaque path (`mailto:`, `data:`, `blob:`), the standard percent-encoding sets,
IPv4 numbers in any notation and IPv6 addresses. Every component can be read
and set; `searchParams` stays in sync with `search`. `URL.canParse` and
`URL.parse` are provided. Hosts are lowercased but not converted with IDNA:
a URL with a non-ASCII host throws `ERR_INVALID_URL`. The parser is linked
into a program only when its sources mention `URL` or `URLSearchParams`.
Its methods and accessors are installed on `URL.prototype` and
`URLSearchParams.prototype` when the first URL or search parameters object is
created (or `URL.canParse` is called), which keeps the heap of programs that
never parse a URL small.

## Node.js support modules

These modules exist mainly for [npm packages](npm.md), which load them at
startup. Each is available as `node:<name>` and `<name>`.

- `node:os`: `EOL`, `devNull`, `platform`, `arch`, `machine`, `type`,
  `endianness`, `homedir` (`HOME`, or `USERPROFILE` on Windows), `tmpdir`
  (`TMPDIR`/`TMP`/`TEMP`), `hostname` (`HOSTNAME`/`COMPUTERNAME` or
  `localhost`), `userInfo`, `uptime`, `freemem`, `totalmem`, and
  `constants.signals`/`priority`. `release` and `version` are empty strings,
  `cpus()` and `networkInterfaces()` are empty, `loadavg()` is zeros and
  `availableParallelism()` is 1.
- `node:tty`: `isatty(fd)` reports whether standard input, output or error is
  a terminal; `ReadStream` and `WriteStream` are minimal classes for feature
  detection.
- `node:util`: `format` and `formatWithOptions` (`%s %d %i %f %j %o %O %c
%%`), `inspect` (with `inspect.custom`, `depth`, `breakLength`,
  `compact`, `maxArrayLength`, `maxStringLength`, `getters`, `numericSeparator`, `customInspect`), `inherits`, `promisify` (with
  `promisify.custom`), `callbackify`, `deprecate` (warns once per code),
  `debuglog` (`NODE_DEBUG`), `isDeepStrictEqual`, `getSystemErrorName`, `types`, `styleText`,
  `parseArgs` (all options, `tokens` and Node.js's `ERR_PARSE_ARGS_*` errors;
  `args` defaults to `process.argv.slice(1)`, because Nona's `argv` has no
  script path),
  `stripVTControlCharacters`, `TextEncoder`/`TextDecoder` and the legacy
  `is*` predicates. `inspect` approximates Node.js's layout: objects, arrays,
  Maps, Sets, typed arrays, functions, classes, errors, dates, boxed values,
  getters and circular references are shown, but colors, `showHidden`,
  `sorted` are not
  reproduced exactly. `node:util/types` is `util.types`. Both expose
  [`isKeyObject`](#key-lifetime-and-compatibility).
- `node:url`: `URL`, `URLSearchParams`, `fileURLToPath`, `pathToFileURL`
  (Windows drive letters and UNC hosts on Windows), `urlToHttpOptions`,
  `domainToASCII`/`domainToUnicode` (ASCII only), and the legacy `parse`,
  `format` and `resolve`.
- `node:assert` and `node:assert/strict`: `ok`, `equal`, `notEqual`,
  `strictEqual`, `notStrictEqual`, `deepEqual`, `deepStrictEqual` and their
  negations, `throws`, `doesNotThrow`, `rejects`, `doesNotReject`, `match`,
  `doesNotMatch`, `ifError`, `fail` and `AssertionError` (`code`
  `ERR_ASSERTION`). `deepEqual` follows Node.js's loose comparison, including Maps, Sets, Dates, RegExps, boxed primitives, typed arrays and Errors. `assert.strict` and `node:assert/strict` are a separate callable whose `equal`, `notEqual`, `deepEqual` and `notDeepEqual` are the strict functions. Failure messages are shorter than Node.js's diffs.
- `node:crypto`: `randomBytes`, `randomFill`/`randomFillSync`, `randomUUID`
  (version 4), `randomInt`, `getRandomValues` and `webcrypto.getRandomValues`
  read the operating system's random source (`BCryptGenRandom` on Windows,
  `/dev/urandom` elsewhere). `createHash` (`md5`, `sha1`, `sha256`, `sha384`,
  `sha512`, with `update`, `digest` in any Buffer encoding and `copy`),
  `createHmac`, `hash`, `getHashes` and `timingSafeEqual`. `hkdfSync` returns
  the derived key as an `ArrayBuffer` (RFC 5869). `hkdf` delivers it to a callback.
  [Secret keys](#secret-keys) work with HMAC and HKDF.
  [Asymmetric keys](#asymmetric-keys) support [key pair generation](#key-pair-generation),
  import and export in JSON Web
  Key (JWK), PEM and DER formats, [encrypted PKCS#8](#private-key-encryption),
  public key derivation and extraction from PEM certificates.
  [Signatures](#signatures) cover RSA PKCS#1 v1.5, RSA-PSS, P-256 and P-384
  ECDSA, and Ed25519 through `sign`, `verify`, `createSign` and `createVerify`.
  See [key lifetime and compatibility](#key-lifetime-and-compatibility)
  for disposal, provider dependencies and target coverage.
  `X509Certificate` provides a focused subset of
  [Node's certificate inspection API](https://nodejs.org/api/crypto.html#class-x509certificate):
  construction from PEM strings or PEM/DER `Buffer`, `TypedArray` and `DataView`
  inputs; `raw` (DER Buffer), `validFrom`/`validTo` (OpenSSL GMT strings),
  `validFromDate`/`validToDate` (Dates), `fingerprint256` (SHA-256 of the complete
  DER certificate, uppercase hex separated by colons), `subjectAltName` and
  `checkIP(ip)`. It is available through named imports, the default export and
  `require('crypto')`/`require('node:crypto')` on every native target. Construction
  copies only the supplied view's bytes; later input mutation cannot change the
  certificate. DER input is read through the first certificate, excluding any
  trailing bytes from `raw` and the fingerprint. `raw` also returns a copy.
  SAN text uses the TLS certificate formatter (DNS, email, URI and IP names,
  quoting unsafe text); an absent SAN
  returns `undefined`. `checkIP` decodes IPv4/IPv6 literals and compares only
  `iPAddress` SAN bytes, with no CN or DNS fallback. It returns the supplied
  spelling on a match, including equivalent IPv6 spellings, and `undefined`
  otherwise. Non-string IP arguments throw `TypeError` with
  `ERR_INVALID_ARG_TYPE`; invalid literals (including scoped addresses) throw
  `TypeError` with `ERR_INVALID_ARG_VALUE`. Unsupported constructor argument
  types throw `ERR_INVALID_ARG_TYPE`; malformed certificates throw
  `ERR_NONA_DER`. Inspection uses the shared DER/X.509 parser without loading
  networking, a trust store or TLS. It does not validate signatures, trust,
  current validity or an HTTPS peer; the application must apply its trust
  policy to the actual peer certificate before accepting a response; see the
  [executable HTTPS pinning example and trust contract](network.md#https-peer-pinning).
  Other `X509Certificate` methods are not provided. The
  [oracle regressions](../tests/crypto-x509.test.ts) cover this subset and
  compilation on targets without networking.
  General-purpose cipher and PBKDF2 APIs and `crypto.subtle`
  are not provided. The global
  `crypto` is `webcrypto` (`getRandomValues` and `randomUUID`); a program
  that names `crypto` links `node:crypto`, which is evaluated on first access.
- `node:querystring`: `parse`/`decode`, `stringify`/`encode`, `escape`,
  `unescape`.
- `node:timers`: the global timer functions. `node:timers/promises`:
  `setTimeout`, `setImmediate` (both with an `AbortSignal`), `setInterval` as
  an async iterator, and `scheduler.wait`/`yield`.
- `node:perf_hooks`: `performance` (`now()`, `timeOrigin`, `mark`, `measure`
  in the names and options forms, `getEntries`, `getEntriesByName`,
  `getEntriesByType`, `clearMarks`, `clearMeasures`, `toJSON`);
  `PerformanceEntry`, `PerformanceMark` and `PerformanceMeasure` (also
  globals); `PerformanceObserver` and
  `monitorEventLoopDelay` observe nothing.
- `node:module`: `builtinModules` and `isBuiltin`. `createRequire(filename)`
  returns a `require` that resolves only the modules the program contains when
  it is built; any other id throws `MODULE_NOT_FOUND` (see
  [module.createRequire](npm.md#modulecreaterequire)).
- `node:constants` (also `constants`): the target's filesystem constants from
  `fs.constants`, with default and named exports. Both aliases share one instance;
  loading it does not link the filesystem implementation. Target-specific missing
  properties stay absent. Signal, errno and crypto constants are not provided.
  See [filesystem constants](fs.md#filesystem-constants) for the supported subset
  and graceful-fs regression coverage.
- `node:worker_threads`: `isMainThread` is `true`, `parentPort` and
  `workerData` are `null`; `Worker` throws `ERR_NONA_UNSUPPORTED`.
- `node:child_process` (also `child_process` and `nona:child_process`):
  `spawn`, `exec`, `execFile`, `spawnSync`, `execSync`, `execFileSync` and
  `ChildProcess`; `fork` throws `ERR_NONA_UNSUPPORTED`. Details in
  [Child processes](#child-processes) below.
- `node:zlib` compresses and decompresses with synchronous, callback and
  stream APIs (see [zlib](#zlib) for details); Brotli functions throw
  `ERR_NONA_UNSUPPORTED`.
- `node:tls` and `node:https` are TLS 1.3 clients on win32-x64 and linux-x64.
  `node:https` runs the HTTP/1.1 client over TLS sockets; `createServer`
  throws `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`. See [networking](network.md)
  for the TLS client, certificate verification, trust anchors and limitations.
- `node:http2` is constants-only (`http2.constants`); its functions and classes
  throw `ERR_NONA_UNSUPPORTED`.
- `Object.prototype.toString.call(process)` is `[object process]`, as in
  Node.js; libraries use it to detect Node.js.

### Secret keys

All native targets expose the secret-key subset of
[Node.js 26 KeyObject](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#class-keyobject)
through named and default imports and CommonJS, under both `crypto` and
`node:crypto`. Use these factories to create a key. Direct construction throws.

- `createSecretKey(key[, encoding])` accepts strings (UTF-8 by default),
  `ArrayBuffer`, `SharedArrayBuffer`, `Buffer`, typed arrays and `DataView`.
  It copies the supplied byte range, which may be empty.
- `generateKeySync(type, { length })` and `generateKey(type, { length }, callback)`
  use the OS random source above. Lengths are in bits. For `'aes'` choose
  128, 192 or 256. For `'hmac'` use an integer from 8 to 2147483647.
  Any partial byte is discarded. Both factories [reject short entropy reads](../tests/crypto-keys.test.ts)
  before creating a key. Argument errors throw synchronously.
  Nona runs the callback form on the event loop after pending microtasks,
  so an entropy read can block that loop. The callback receives
  `(null, key)` on success or the error on failure.
- `key.type` is `'secret'` and `key.symmetricKeySize` counts bytes.
  `key.equals(otherKeyObject)` compares key bytes. Each `key.export()`
  or `key.export({ format: 'buffer' })` returns a new Buffer.
  `key.export({ format: 'jwk' })` returns a fresh object with `kty: 'oct'`
  and the unpadded base64url key in `k`. Both exports reveal the secret.
  Nona rejects extra options on generation and export, including encryption
  options that Node may ignore for secret keys.
- `createHmac` accepts a secret key as its key argument. `hkdf` and
  `hkdfSync` accept one as `ikm` only. These calls read the stored
  bytes directly and never call a supplied `export` method. The module keeps
  key bytes and HMAC pads in weak maps, outside object inspection. Garbage
  collection reclaims them without a guarantee of immediate erasure.
- `hkdf` snapshots mutable `ikm`, `salt` and `info` bytes before returning.
  Callers may reuse the original buffers immediately. Nona runs the derivation
  and callback on the event loop after pending microtasks. Argument errors
  throw synchronously. For zero-length output, `hkdfSync` throws
  `Error("HKDF derivation failed")` and `hkdf` passes that error alone to
  the callback. See the [key tests](../tests/crypto-keys.test.ts).

### Asymmetric keys

All native targets expose `createPrivateKey` and `createPublicKey` through
the same imports as [secret keys](#secret-keys). Pass PEM directly, specify
`{ key, format: "der", type }` for binary DER or use `{ key, format: "jwk" }`
for a JSON Web Key. To share just the public key, derive a separate
`KeyObject` before exporting it.

```js
import { createPrivateKey, createPublicKey } from "node:crypto";

function publicJwk(privateJwk) {
    const key = createPrivateKey({ key: privateJwk, format: "jwk" });
    return createPublicKey(key).export({ format: "jwk" });
}

function matchesCertificate(privatePem, certificatePem) {
    const key = createPrivateKey(privatePem);
    return createPublicKey(key).equals(createPublicKey(certificatePem));
}
```

#### Key pair generation

All native targets support the RSA, EC and Ed25519 subset of
[Node.js 26 key pair generation](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#cryptogeneratekeypairtype-options-callback).
`generateKeyPairSync(type, options)` returns `{ publicKey, privateKey }`.
Both are `KeyObject` instances by default. To encode just one of them,
specify only the corresponding encoding.

```js
import { generateKeyPairSync } from "node:crypto";

function generateIdentity(passphrase) {
    return generateKeyPairSync("ec", {
        namedCurve: "P-256",
        privateKeyEncoding: {
            type: "pkcs8",
            format: "pem",
            cipher: "aes-256-cbc",
            passphrase,
        },
    });
}
```

- For `"rsa"`, set `modulusLength` in bits (512–16,384). The optional
  `publicExponent` defaults to 65,537 and must be odd, from 3 to
  2,147,483,647. Generation uses two independently sampled probable primes
  and checks the resulting private and public components. Small RSA sizes
  are for compatibility testing only.
- For `"ec"`, set `namedCurve` to `"prime256v1"` or `"P-256"`, or to
  `"secp384r1"` or `"P-384"`. The default `paramEncoding` is `"named"`.
  Use `"explicit"` to include the complete domain parameters in PEM and
  DER. Public derivation preserves this choice. JWK always names the curve.
- For `"ed25519"`, you can omit `options` in either form. Generation uses
  a fresh 32-byte seed. Curve scalars, seeds, RSA candidates and primality
  test bases all use the operating system's random source.
- `publicKeyEncoding` and `privateKeyEncoding` accept the [PEM and DER](#pem-and-der)
  combinations below or `{ format: "jwk" }`. Use [encrypted PKCS#8](#private-key-encryption)
  for password-protected private output. Nona rejects extra options, including
  encryption options on the public key and algorithm-specific options for
  another family.

`generateKeyPair(type, options, callback)` validates arguments and copies
passphrase bytes before returning `undefined`. Invalid argument types,
unsupported curves and invalid encodings throw synchronously. The same
applies to RSA numbers outside the unsigned 32-bit integer range and
modulus lengths above 16,384 bits. A modulus below 512 bits, an invalid
unsigned exponent, or an entropy or provider failure reaches
`callback(error)` on a later turn. Success calls
`callback(null, publicKey, privateKey)` once. Exceptions from the callback
propagate to the event loop. `util.promisify(generateKeyPair)` resolves to
`{ publicKey, privateKey }`. Nona defers the work with `setImmediate` and
performs it on the event loop. RSA generation can block other tasks for
a long time, especially for larger keys.

The [generation tests](../tests/crypto-keys-generation.test.ts) run on
Windows x64 and Linux x64 in CI. Node.js 26.9.0 re-imports the disposable
native outputs, checks RSA factors, signs and verifies messages. The
larger repeated RSA cases run only on GitHub-hosted runners.

#### PEM and DER

Both formats support the following `type` values for import and export.

| Key family           | Private key      | Public key      |
| -------------------- | ---------------- | --------------- |
| RSA                  | `pkcs8`, `pkcs1` | `spki`, `pkcs1` |
| EC (P-256 and P-384) | `pkcs8`, `sec1`  | `spki`          |
| Ed25519              | `pkcs8`          | `spki`          |

- PEM is the default for strings, Buffers, ArrayBuffers, typed arrays and
  DataViews. The factories copy only the supplied byte range. The PEM label
  selects the type. DER requires an explicit type. For strings, the
  `encoding` option defaults to UTF-8. Use canonical input when passing
  hex, base64 or base64url strings.
- `createPublicKey` also accepts any supported private encoding or a PEM
  `CERTIFICATE`. It validates the embedded SubjectPublicKeyInfo (SPKI)
  using the same rules as standalone keys. Matching the keys in the example
  above says nothing about certificate trust, signature or validity.
- Specify both options for export. For example,
  `publicKey.export({ format: "der", type: "spki" })` returns a fresh Buffer.
  PEM export returns a string with 64-column base64 and a final newline.
  When calling `export` with a different receiver, the encoding type must
  be valid for both the method and the key. For example, the public key
  method rejects `pkcs8` even when called on a private key.
- Nona accepts one complete container with canonical DER lengths and integers
  and, for PEM, matching labels and canonical base64. Extra objects, trailing
  DER bytes and malformed key data throw `ERR_NONA_DER`. Certificate
  inspection through `X509Certificate` retains its first-certificate behavior.
- Use PKCS#8 version 0 without attributes, optionally encrypted. RSA private keys
  must have two primes. RSA in PKCS#8 and SPKI requires the `rsaEncryption`
  identifier with NULL parameters. EC uses uncompressed points and accepts
  only named curves or the exact explicit parameters emitted for P-256 and
  P-384, including the seed and cofactor. Standalone SEC1 requires curve
  parameters. Inside PKCS#8 the outer curve suffices and any inner curve
  must agree. Nona derives the EC public point if absent and checks it
  when supplied. Ed25519 uses absent algorithm parameters and a nested
  32-byte seed OCTET STRING in PKCS#8.

The [native interoperability tests](../tests/crypto-keys-encoding.test.ts)
use the [TLS fixtures](../tests/fixtures/tls/README.md) and published P-384
and Ed25519 keys. Windows x64 and Linux x64 CI compare the encoded bytes,
key metadata and canonical SPKI with Node.js 26.9.0. On Windows this Node
build can import an RSA public PKCS#1 key and export its SPKI, but re-export
as PKCS#1 can fail. Nona supports that round trip.

#### Private key encryption

On all native targets, `createPrivateKey` and `createPublicKey` accept an
encrypted PKCS#8 private key. Pass the password on each import. The resulting
`KeyObject` retains no password or encryption settings. Supply both
`cipher` and `passphrase` on each private export that needs encryption.

```js
import { createPrivateKey, createPublicKey } from "node:crypto";

function rewrap(pem, oldPassphrase, newPassphrase) {
    const key = createPrivateKey({ key: pem, passphrase: oldPassphrase });
    const options = { type: "pkcs8", format: "der" };
    const der = key.export({
        ...options,
        cipher: "aes-256-cbc",
        passphrase: newPassphrase,
    });
    const publicKey = createPublicKey({
        ...options,
        key: der,
        passphrase: newPassphrase,
    });
    return { der, publicKey };
}
```

- As in [Node.js 26](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#keyobjectexportoptions),
  `key.export()` returns a Buffer for DER and an `ENCRYPTED PRIVATE KEY`
  string for PEM when encrypting a private key.
  Use `aes-128-cbc`, `aes-192-cbc` or `aes-256-cbc` (case insensitive).
  An `undefined` import passphrase, export cipher or export passphrase
  counts as omitted. This also applies to generation output options.
  Import reads the cipher from the container. Nona rejects a supplied
  import cipher, passphrases on plain keys, and encryption options for
  public keys, JWK, PKCS#1 and SEC1. Legacy PEM encryption is unsupported.
- Use a string (UTF-8 by default) or a Buffer of up to 1,024 bytes. On
  import, `encoding` applies to both string inputs. A Buffer is always raw
  bytes. An explicit empty passphrase works for interoperability. Choose a
  strong, unique passphrase for storage.
- Exports use [PBES2](https://www.rfc-editor.org/rfc/rfc8018#appendix-A.4)
  with PBKDF2-HMAC-SHA256, 2,048 iterations as in Node.js 26.9.0, PKCS#7
  padding and a fresh 16-byte salt and 16-byte IV from the OS. Import accepts
  an 8–64 byte salt, 1–100,000 iterations, the explicit HMAC-SHA256 identifier
  with NULL parameters, and an optional key length matching the AES key size
  in bytes. Ciphertext must contain whole 16-byte blocks, from 16 bytes to
  16 KiB. Nona rejects other algorithms and invalid parameters before
  derivation with `ERR_NONA_DER`.
- Missing passwords give `ERR_MISSING_PASSPHRASE` for either format.
  Node's PEM error can vary. Bad passwords, invalid padding and invalid
  decrypted keys share `ERR_OSSL_BAD_DECRYPT`. CBC provides no authentication.
  Use a trusted source and check the expected public key separately.
- The provider clears its mutable password copies, derived keys, AES
  schedules and temporary plaintext buffers on return or error. This
  cannot guarantee erasure of strings, BigInts or all runtime copies.
  See [implementation provenance](../THIRD_PARTY_NOTICES.md#encrypted-pkcs8).

The [interoperability tests](../tests/crypto-keys-encoding.test.ts) use
[encrypted RFC test keys](../tests/fixtures/crypto-keys-encrypted.ts) and
fresh Node exports. Windows x64 and Linux x64 CI check the recovered keys
in both directions and test the salt and IV independently.

#### JSON Web Keys

| JWK family | Required public fields                | Additional private fields       | `asymmetricKeyType` and `asymmetricKeyDetails`                  |
| ---------- | ------------------------------------- | ------------------------------- | --------------------------------------------------------------- |
| `RSA`      | `n`, `e`                              | `d`, `p`, `q`, `dp`, `dq`, `qi` | `rsa`, with `modulusLength` in bits and BigInt `publicExponent` |
| `EC`       | `crv: "P-256"` or `"P-384"`, `x`, `y` | `d`                             | `ec`, with `namedCurve` equal to `prime256v1` or `secp384r1`    |
| `OKP`      | `crv: "Ed25519"`, `x`                 | `d` (32-byte seed)              | `ed25519`, with an empty details object                         |

The `kty` member selects the family. `createPublicKey` accepts public or
private JWK input. `createPrivateKey` requires a complete private JWK.

#### Ownership and validation

`createPublicKey` also accepts a private `KeyObject` or
`{ key: privateKeyObject }`. It rejects public and secret `KeyObject` inputs.
Asymmetric keys cannot be used as HMAC or HKDF keys.

The factories copy decoded components into module-private records in a weak
map. A public key retains only the validated public components and metadata.
Derivation and `equals` consult those records directly, even when the caller
replaces `export` or shadows `type`. Equality requires the same key type
(`private` or `public`), algorithm and public parameters. Each read of
`asymmetricKeyDetails` and each JWK export returns a fresh object.
**Exporting a private key reveals all its private components.** The garbage
collector reclaims key data without guaranteeing immediate erasure.

Nona applies stricter input checks than
[Node.js 26.9.0](https://nodejs.org/download/release/v26.9.0/docs/api/crypto.html#class-keyobject)
in the following cases.

- In a JWK, use canonical unpadded base64url. RSA JWK integers use minimal unsigned
  big-endian encodings. The modulus must be odd and 512 to 16,384 bits long.
  The public exponent must be odd and between 3 and 2,147,483,647. Nona
  checks the product, private exponent, CRT values and factor separation for
  two-prime private keys. Import does not test primality or assess key strength.
- EC coordinates and scalars occupy exactly 32 or 48 bytes. Nona validates
  points and scalar ranges. Ed25519 requires a canonical 32-byte encoding
  of a nonidentity point in the prime-order subgroup. Both families require
  the supplied public key to match the one computed from the private input.
  Nona also checks private fields when importing a private key for public use.
- Nona rejects mixed families, partial private keys, unsupported curves and
  extra factory or export options. An optional `alg` must match the key.
  RSA accepts `RS` or `PS` with 256, 384 or 512, `RSA1_5`, `RSA-OAEP` and
  its `-256`, `-384` and `-512` variants. EC accepts `ES256` for P-256,
  `ES384` for P-384 and `ECDH-ES` with or without AES key wrap. Ed25519
  accepts `EdDSA` or `Ed25519`. Nona discards metadata including `kid`,
  `alg`, `use` and `key_ops`. Applications must enforce usage policy separately.

The [JWK comparison tests](../tests/crypto-keys-jwk.test.ts) use
[RFC 7517 A.2](https://www.rfc-editor.org/rfc/rfc7517#appendix-A.2),
[RFC 6979 A.2.6](https://www.rfc-editor.org/rfc/rfc6979#appendix-A.2.6)
and [RFC 8037 A.1](https://www.rfc-editor.org/rfc/rfc8037#appendix-A.1).

### Key lifetime and compatibility

**Input views.** When a key comes from a `Buffer`, typed array or `DataView`,
Nona copies the bytes within the view's actual bounds. Properties that
shadow `buffer`, `byteOffset` or `byteLength` cannot redirect the import.
See the [secret key](../tests/crypto-keys.test.ts) and
[DER](../tests/crypto-keys-encoding.test.ts) tests.

**Diagnostic hooks.** When `node:crypto` initializes, it captures the byte
and integer conversions used for [key import, generation and export](../tests/crypto-keys-encoding.test.ts).
Later wrappers around `Buffer.from`, `Buffer.alloc`, `Buffer.concat`,
`Buffer.prototype.toString` and `BigInt.prototype.toString` do not receive
private components or intermediate plaintext. RSA validation, DER and PKCS#8
processing and [partial entropy reads](../tests/crypto-keys-lifetime.test.ts)
use the original `Uint8Array.prototype.subarray` so later wrappers cannot
retain views into private components or generated keys.
[HMAC and HKDF](../tests/crypto-keys.test.ts)
use the original `Uint8Array.prototype.set` so later wrappers cannot retain
or overwrite the secret key's storage.
AES-CBC and the hashes use captured `DataView` methods for 32-bit reads
and writes. They also capture the `Int32Array` methods used to copy and
clear working state. Later wrappers cannot observe private PKCS#8 plaintext,
AES round keys or hash inputs through those methods.
The module also binds its private weak map methods so later overrides of
`WeakMap.prototype.get` and `set` do not see
[key records or HMAC state](../tests/crypto-keys-jwk.test.ts).

**Recognition and comparison.** `util.types.isKeyObject(value)` and the named
`isKeyObject` export from `node:util/types` recognize secret, private and
public keys by their stored records. Copying a key's prototype or wrapping
the key in a proxy does not copy that record. `util.isDeepStrictEqual`,
`assert.deepStrictEqual` and `assert.deepEqual` use the same key comparison
as `key.equals` and also compare enumerable properties. Strict comparisons
require matching enumerable own string and symbol keys, even when their
values are `undefined`. Each Set or Map entry can match only once, including
when distinct key objects contain the same material.
These checks never call a key's own `equals` or `export` override. Nona
rejects a prototype imitation on either side of a comparison with a real
key. Node.js 26.9.0 can accept the imitation when it is the first argument.
See the [Node.js comparison tests](../tests/crypto-keys-jwk.test.ts).

**Structured cloning.** In Node.js 26.9.0, `structuredClone()` returns an
equivalent `KeyObject` for secret, private and public keys.
In Nona, [cloning a key](../tests/crypto-keys-jwk.test.ts) produces a plain
object with the key's own enumerable string properties. The clone has no
key material or key methods.

**Disposal.** Release references to a key when finished. A derived public
key can remain in use after the private key is collected. Each key owns
managed data through a private weak map. There is no native key handle,
explicit close method or guarantee of secure erasure. Input and exported
copies have independent lifetimes. Clear sensitive mutable copies you own
when finished. See [backing storage and lifetime tests](runtime-memory.md#keyobject-lifetime).

**Provider.** Nona compiles the JavaScript key modules into the executable.
The [RSA and curve implementations](../THIRD_PARTY_NOTICES.md#asymmetric-key-import-and-generation)
adapt Go's RSA code (BSD-3-Clause) and `@noble/curves` 1.6.0 (MIT).
[Encrypted PKCS#8](../THIRD_PARTY_NOTICES.md#encrypted-pkcs8) uses PBKDF2
and AES-CBC code adapted from Go. Nona supplies the hashes and shares field
arithmetic and AES with TLS. The ports run in variable time and have no
independent audit or FIPS validation. No TLS client, OpenSSL installation
or helper process is required. The [entropy adapter](../src/selfhost-adapters.ts)
calls the system RNG on Windows without acquiring a handle. On other
targets it closes each successfully opened `/dev/urandom` descriptor
once per request, including on read failure.

**Targets and linking.** All eight native targets support key management.
The [linkage tests](../tests/crypto-keys-linkage.test.ts) compile a standalone
key program for each target. On Linux x64 and Windows x64 they also check
that programs using only Buffer, the utility and assertion checks above,
or a named `createHash` import omit key provider functions and OS entropy
calls. A global `crypto` reference, a transitive import or a dynamic built-in lookup can
select the module even without an explicit import. The
[check workflow](../.github/workflows/check.yml) runs native key fixtures
against Node.js 26.9.0 on Linux x64 and Windows x64.

**Node.js differences.** The [Node.js 26 key APIs](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#class-keyobject)
also cover `raw-public`, `raw-private`, `raw-seed`, Web Crypto conversion
and additional key families. Nona omits those formats, `KeyObject.from`,
`toCryptoKey` and algorithms outside the lists above. Callback generation
runs on the event loop. General-purpose encryption, key agreement and TLS
server identities are outside the key APIs.

### Signatures

`sign(algorithm, data, key)` returns a `Buffer`. `verify(algorithm, data, key,
signature)` returns a boolean. Both accept strings, `ArrayBuffer`,
`SharedArrayBuffer`, `Buffer`, typed arrays and `DataView` for the message.
One-shot verification accepts the same forms for the signature. Strings
are UTF-8, so decode text such as base64url with `Buffer.from` before passing
it as a signature. Views supply exactly their `byteOffset` and `byteLength`
range, including views with elements wider than one byte.

Signing requires a private key. Verification accepts a public or private key
and uses its public components. Both accept a `KeyObject`, a PEM string or
PEM bytes, or an options object with `key`. Use `{ key, format: "der", type }`
for DER or `{ key, format: "jwk" }` for JWK. The supported types and the
optional string `encoding` are the same as for [PEM and DER key imports](#pem-and-der).
Supply `passphrase` for [encrypted PKCS#8](#private-key-encryption).
Verification can extract a public key from a PEM certificate. Certificate
trust and validity checks belong to the application.

**RSA and ECDSA.** Digest names are case-insensitive. Nona accepts `md5`,
`sha1`, `sha256`, `sha384` and `sha512`, with aliases such as `SHA-256`,
`RSA-SHA256`, `SHA2-256` and `sha256WithRSAEncryption`. For one-shot RSA and
ECDSA, `null` or `undefined` selects SHA-256. `createSign` and `createVerify`
require an explicit digest name. The [Node.js 26 signing API](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#cryptosignalgorithm-data-key-callback)
also supports digests and providers outside this list.

- RSA defaults to `constants.RSA_PKCS1_PADDING` (PKCS#1 v1.5). Set
  `padding: constants.RSA_PKCS1_PSS_PADDING` for PSS. MGF1 uses the same
  digest as the message. `saltLength` accepts an exact nonnegative byte
  count, including zero, or `RSA_PSS_SALTLEN_DIGEST` for the digest length.
  The default and `RSA_PSS_SALTLEN_AUTO` (also named `RSA_PSS_SALTLEN_MAX_SIGN`)
  use the maximum fitting length when signing and detect the length when
  verifying. Numeric `-3` requires the maximum length in either direction.
  Numeric `-4` caps the signing salt at the digest length and detects the
  length when verifying. PSS uses ordinary two-prime RSA keys. Keys with
  an `rsassaPss` algorithm identifier and embedded restrictions are outside
  the supported key formats.
- ECDSA supports P-256 and P-384. The default `dsaEncoding: "der"` uses a
  DER sequence of the integers `r` and `s`. `dsaEncoding: "ieee-p1363"`
  uses fixed-width big-endian `r || s`, 64 bytes for P-256 and 96 for P-384.
  Signing draws a fresh nonce from the operating system. PSS signatures
  with a nonzero salt also vary between calls.

**Ed25519.** Use one-shot `sign` and `verify` with `algorithm` set to `null`
or `undefined`. An omitted or empty `context` selects pure Ed25519. A
nonempty `context` selects Ed25519ctx. Both forms use 64-byte signatures.
Pass the same context bytes on both calls as a Buffer, typed array or
DataView of at most 255 bytes.
Nona requires a view for `context`, including when the bytes originate in an
`ArrayBuffer`. Ed25519ph and the streaming Ed25519 forms are unsupported.
Streaming finalizers ignore `context`. One-shot RSA and ECDSA reject a
nonempty context.

**Callbacks.** Pass `callback` as the last argument to a one-shot call to
receive `(null, signature)` or `(null, verified)`, or `(error)` on provider
failure. The call returns `undefined`. Argument validation and key import
happen synchronously and can throw before a callback is queued. Nona takes
snapshots of the selected message, signature and context bytes before
returning, then runs the cryptographic operation and calls back through
`setImmediate`, after pending microtasks. This work can occupy Nona's event
loop. Node.js uses the libuv worker pool for its callback forms. See the
[Node.js 26 verification API](https://nodejs.org/download/release/latest-v26.x/docs/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback).

**Streams and finalization.** `createSign(algorithm[, options])` and
`createVerify(algorithm[, options])` return `Sign` and `Verify` writables
for RSA and ECDSA. `update(data[, encoding])` accepts strings or byte views,
returns the same stream and copies each chunk. Strings default to UTF-8.
`write()` and `end()` also feed the message. All three methods use the view's
actual byte range even if it shadows `buffer`, `byteOffset` or `byteLength`.
Nona buffers the entire message and hashes it at finalization, so memory use
grows with total input size.
Writable completion and `autoDestroy` are independent of cryptographic
finalization.
`signer.sign(key[, outputEncoding])` returns a Buffer by default or a string
in the requested Buffer encoding. `verifier.verify(key, signature[, signatureEncoding])`
accepts encoded strings and returns a boolean. For example, use `base64url`
on both finalizers to exchange a text signature. Key and argument validation
errors before finalization leave the buffered message available for retry.
Once the finalizer takes the message, it consumes it even if the operation
fails. Further valid updates or finalizer calls throw `ERR_CRYPTO_INVALID_STATE`.

**Verification results.** A wrong compatible key, a changed message or a
malformed signature normally returns `false`, including in a successful
callback. A wrong-length ECDSA `ieee-p1363` signature returns `false` in
one-shot verification and throws `ERR_CRYPTO_OPERATION_FAILED` in a stream
before consuming the message. Invalid arguments, invalid key types and
unsupported digests can throw. Unsupported but correctly typed RSA padding
can report a provider error in one-shot verification, while the streaming
verifier can return `false` for padding or salt setup failures. An Ed25519
key passed to a streaming finalizer throws `ERR_CRYPTO_UNSUPPORTED_OPERATION`.

**Provider and coverage.** Signatures use the managed key provider on all
[eight native targets](native-platforms.md). Nona uses its own JavaScript
provider, with stricter [key import rules](#ownership-and-validation) and a
smaller format and algorithm set than Node.js. The omitted algorithms include
DSA, secp256k1 ECDSA and Ed448. The omitted inputs include `CryptoKey` and raw
key formats. The signing ports run in variable time. Upstream reviews do
not establish audit coverage of the Nona ports, which have no independent
audit or FIPS validation. See the
[third-party notices](../THIRD_PARTY_NOTICES.md#asymmetric-key-import-and-generation)
and [signature storage ownership](runtime-memory.md#signature-lifetime).

The [interoperability tests](../tests/crypto-keys-signatures.test.ts) compare
both directions with Node.js, independently verify randomized signatures,
and pin the compact JWS from RFC 8037 Appendix A.4. They also cover exact
views, callback ordering, malformed inputs and finalization. The
[check workflow](../.github/workflows/check.yml) uses Node.js 26.9.0 for
native comparisons on Linux x64 and Windows x64. The
[linkage tests](../tests/crypto-keys-linkage.test.ts) compile standalone
signature imports for all eight targets and check that hash-only programs
omit signature providers. See also the
[lifetime and GC stress tests](../tests/crypto-keys-lifetime.test.ts).

## Child processes

`node:child_process` (issue [#303](https://github.com/40oleg/nona/issues/303))
runs other programs on win32-x64, win32-arm64, linux-x64, linux-arm64,
darwin-x64, darwin-arm64, freebsd-x64 and openbsd-x64. Other targets
link a stub: every function throws `ERR_NONA_UNSUPPORTED`, so that
packages which only mention the module still load.

```js
import { spawn, execFileSync } from "nona:child_process";

const child = spawn("git", ["status", "--short"], { cwd: "." });
child.stdout.on("data", (chunk) => process.stdout.write(chunk));
child.on("close", (code, signal) => console.log("exit", code, signal));
console.log(execFileSync("git", ["--version"], { encoding: "utf8" }));
```

- **Functions.** `spawn`, `exec`, `execFile` (callback `(error, stdout,
stderr)`; `util.promisify` resolves to `{stdout, stderr}`),
  `spawnSync`, `execSync`, `execFileSync`, and the `ChildProcess` class
  (`pid`, `exitCode`, `signalCode`, `killed`, `spawnfile`, `spawnargs`,
  `stdin`, `stdout`, `stderr`, `stdio`, `kill(signal)`, `ref`, `unref`).
- **Options.** `cwd` (a string or `file:` URL), `env` (default
  `process.env`), `argv0`, `stdio` (`'pipe'`, `'inherit'`, `'ignore'`, or an
  array of three of them; `process.stdin`/`stdout`/`stderr` and the numbers
  0, 1, 2 mean `'inherit'`), `shell` (`true` or a path), `detached`,
  `windowsHide`, `windowsVerbatimArguments`, `timeout`, `killSignal`,
  `maxBuffer`, `encoding` and, for the synchronous variants, `input`.
- **Streams.** `child.stdout` and `child.stderr` are `Readable`, `child.stdin`
  is a `Writable` of the [stream module](#streams). The pipe ends are
  non-blocking and watched by the event loop next to sockets and timers, so
  a pending child keeps the program alive and large outputs do not deadlock.
  The shared asynchronous pipe reader dispatches at most one 64 KiB chunk per
  readiness turn, yielding to other I/O pollers and timers between data callbacks.
  This prevents a continuous producer from monopolizing a turn through repeated
  synchronous callbacks; each individual callback still runs to completion.
  See the native and deterministic regressions in
  [`tests/child-process-fairness.test.ts`](../tests/child-process-fairness.test.ts).
  Synchronous variants write `input` and drain stdout and stderr together.
- **Events**, in order: `spawn` (the process started), then, as the child
  ends, `exit` (`code`, `signal`) and, after its stdio streams ended,
  `close` (`code`, `signal`). A child that cannot start emits `error`
  (`ENOENT`, `EACCES`, …; with `code`, `errno`, `syscall: 'spawn <file>'`,
  `path` and `spawnargs`) and then `close` with the negative errno as the
  exit code, as in Node.js, but no `spawn` and no `exit`. A failed `kill()`
  is an `error` event.
  The synchronous variants return or throw as in Node.js (`error`, `status`,
  `signal`, `stdout`, `stderr`; `execSync` and `execFileSync` throw on a
  non-zero status).
- **Low-level spawn status.** `ChildProcess.spawn(options)` returns `0` when
  the native process starts, or the target adapter's negative libuv errno for
  an asynchronous start failure (`ENOENT`: `-2` on Linux, `-4058` on Windows).
  That immediate status does not replace the later `error`/`close` events or
  turn synchronous validation/native exceptions into events. The common wrapper
  maps the native status with the same adapter mapping used for event errors;
  callers of exported `spawn(file, args, options)` still receive a `ChildProcess`.
  The platform Node oracle in
  [`tests/child-process.test.ts`](../tests/child-process.test.ts) checks both
  statuses, synchronous throws, event order and the high-level return values.
- **Signals.** On Linux `kill(signal)` delivers any signal; `exit` reports
  `signal` for a child killed by one. Windows has no signals: `SIGINT`,
  `SIGQUIT`, `SIGKILL` and `SIGTERM` terminate the process (as in libuv),
  signal 0 only checks that it runs, and a terminated child reports exit code
  1 and no `signal`.

### Platform mechanisms

- **Windows (win32-x64, win32-arm64).** `CreateProcessW` with anonymous pipes
  from `CreatePipe`. The command line is quoted as Node.js does
  (`windowsVerbatimArguments` keeps it as given). `shell: true` runs `%ComSpec%`
  (`cmd.exe`) as `cmd.exe /d /s /c "command"`. Anonymous pipes cannot be waited
  for, so the event loop polls them (`PeekNamedPipe`), waiting on the process
  handles for 1 to 16 ms between polls.
- **Linux (linux-x64, linux-arm64).** Raw system calls, no libc: the parent
  resolves the file against `PATH`, builds `argv` and `envp` in anonymous
  memory, creates `O_CLOEXEC` pipes with `pipe2` and an error pipe, blocks
  signals and calls `fork`. The child only runs system calls on preallocated
  buffers (`dup2`, `chdir`, `execve`); on failure it reports the errno through
  the error pipe, which is how `ENOENT` reaches the parent. Readiness uses
  `poll(2)` on the pipes and a `pidfd` (`pidfd_open`); kernels without pidfd
  fall back to polling `wait4` every 10 ms. `shell: true` runs `/bin/sh -c`.
  Writes to a closed child stdin fail with `EPIPE` instead of raising `SIGPIPE`.
  The parent encodes and copies the argument/environment/path payload
  once. Low-level `ChildProcess.spawn()` entries retain the original default-hint
  string coercion, in order of extra paths/cwd, arguments, then environment.
  Coercion and byte-length calculation finish before acquiring native resources;
  the same normalized strings determine both payload bytes and pointer offsets.
  Each item still occupies its own NUL-terminated UTF-8 span, including
  empty items and distinct equal strings. Pointer offsets use encoded byte
  lengths, not JavaScript string lengths; the separate native 64-bit little-endian
  `argv`/`envp` vectors each end with a null pointer. This layout is established
  before `fork` for the syscall-only child and does not change PATH search,
  cwd handling or unmapping on copy failure. The compiled packing control in
  [`tests/child-process-work.test.ts`](../tests/child-process-work.test.ts)
  compares every byte and pointer with an independent encoder; its mock OS
  boundary is separate from the native process probes in
  [`tests/child-process.test.ts`](../tests/child-process.test.ts).
- **macOS (darwin-x64, darwin-arm64).** `posix_spawn` through `libSystem.B.dylib`,
  resolving the file against `PATH`. File actions dup the child's pipe ends,
  open `/dev/null` for `'ignore'`, reset signal dispositions and close unneeded
  descriptors. Readiness uses `poll(2)` on the pipes and `kqueue` with
  `EVFILT_PROC/NOTE_EXIT` for process exit; `kqueue` registration failures
  fall back to polling `waitpid` every 10 ms.
- **BSD (freebsd-x64, openbsd-x64).** Raw system calls like Linux (fork, execve,
  pipe2), with platform-specific syscall numbers and signal handling. Readiness
  uses `poll(2)` on the pipes and `kqueue` with `EVFILT_PROC/NOTE_EXIT` for
  process exit; `kqueue` registration failures fall back to polling `wait4`
  every 10 ms.

### Limitations

- `fork()` and the `'ipc'` stdio (and thus `serialization`, `process.send`)
  throw `ERR_NONA_UNSUPPORTED`; so do `stdio` entries other than `'pipe'`,
  `'inherit'` and `'ignore'` (streams, file descriptors, extra pipes).
- `uid`, `gid` and `signal` (`AbortSignal`) are ignored. `detached` starts
  a new session (Linux and BSD) or a process group without a console (Windows).
  On macOS, `detached` starts a new session.
