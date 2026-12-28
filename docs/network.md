# Networking (`fetch`, `WebSocket`, `node:dns`, `node:http`, `node:net`, `node:tls`, `node:https`)

Nona compiles HTTP/1.1 servers and clients, plain TCP sockets and TLS 1.3
clients into the executable. The modules follow the Node.js APIs and wire behaviour closely
enough that the tests run the same programs under Node.js and compare the
output byte for byte. Like [`node:fs`](fs.md), they are JavaScript compiled
into programs that import them, over a small platform layer: raw system calls
on Linux, Winsock (`ws2_32.dll`) through [`nona:ffi`](ffi.md) on Windows.

```js
import http from "nona:http";

const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/plain");
    res.end(`Hello from ${req.method} ${req.url}\n`);
});
server.listen(8080, () => console.log("listening on", server.address().port));
```

HTTP, net, TLS and HTTPS also have `nona:` aliases. Use `node:` imports in
module code, or literal CommonJS calls such as `require("net")` and
`require("dns")`; dependencies are resolved at compile time.

## Global `fetch`

`fetch(input, init)` and `globalThis.fetch` use the existing native HTTP/HTTPS
clients on **win32-x64 and linux-x64** ([#666](https://github.com/40oleg/nona/issues/666)).
No networking import is required in scripts, CommonJS or ES modules. The compiler
discovers global references, literal/computed property access and immutable
string keys by lexical binding, including `typeof` reads; names declared in
unrelated scopes do not affect constant keys. The provider evaluates lazily on
first access. Local declarations still shadow fetch, and unrelated programs do
not link networking. A script's top-level `var fetch` shares the global property
and can read the native function
before assigning its replacement; module and function vars shadow it. Unknown
computed callable global access conservatively selects the builtin inventory.
The compiler also recognizes property-existence checks on `process`,
`globalThis.process` and tracked process aliases. The recognized checks include
the `in` operator, unshadowed `Object.hasOwn` and `Reflect.has`, and the
`Object.prototype` methods `hasOwnProperty` and `propertyIsEnumerable`
invoked through `.call`. These checks
leave the builtin inventory and private network providers unselected, even for
computed keys or keys named `fetch` and `WebSocket`. This also holds for
guarded operands such as `"env" in (globalThis.process ?? {})` and
`Object.hasOwn(typeof process !== "undefined" ? process : {}, "env")`.
An inline check such as `typeof (globalThis.process ?? {}).getBuiltinModule`
also leaves networking out. Storing the guarded value in a local binding
preserves this behavior.
For example, after `const p = globalThis.process ?? {}`, both
`Object.hasOwn(p, "pid")` and `typeof p.getBuiltinModule === "function"`
leave fetch, WebSocket and the network runtime out of the executable.
A guarded literal call such as `p.getBuiltinModule && p.getBuiltinModule("path")`
still requests only `node:path`.
This also applies to [statically re-exported getters](process.md#process-api).
For example, `if (globalThis.Boolean?.(get)) get("path")` leaves networking
out when `get` is the imported getter and `Boolean` is the original global.
If a module re-exports the getter as `get` and `p` is its namespace,
`Boolean((p ?? {}).get)` also leaves networking out.
The same rule applies to `Boolean(globalThis.process)` and `Boolean(globalThis)`.
A shadowed or replaced `Boolean` can inspect the object or call the getter
with any module name, so the compiler includes the inventory and both
networking providers.
If a branch can supply the global object, the key still selects its provider.
For example, `const p = flag ? process : globalThis` followed by
`Reflect.has(p, "WebSocket")` selects WebSocket alone.
Passing the process object or its builtin getter to an unknown function or
making a computed builtin lookup selects the inventory and both providers.
The module host supplies the private fetch provider separately from public
builtin candidates. Module registration installs its global accessor by record
index, so lazy fetch discovery does not expose `nona:internal/fetch` through
`process.getBuiltinModule`. This private bridge is limited to Windows/Linux x64;
it is not a public module API. The lazy registration and lookup boundary is
covered in `tests/process-builtin-source.test.ts`.

Supported request inputs are absolute HTTP(S) strings and `URL` objects without
embedded credentials. `init` supports `method`, `headers`, `body`, `signal` and
`redirect`. Methods are validated HTTP tokens and normalized to uppercase by the
HTTP transport; CONNECT, TRACE and TRACK are rejected. Headers accept a record
or iterable of name/value pairs (including a Headers-like iterable), validate
names/byte values, compare names without case, and join duplicates with `, `.
Bodies are UTF-8 strings or copied `Uint8Array`/`Buffer` bytes, including JPEG
data. GET/HEAD bodies and unsupported body forms reject with `TypeError` before
opening a connection. Content-Length must match the bytes; the transport owns
transfer framing. Strings default to `text/plain;charset=UTF-8`.

Fetch resolves **at response headers**, also for 401 and other error statuses.
The response exposes `status`, `statusText`, `ok`, immutable case-insensitive
`headers` (`get`, `has`, iterators and `forEach`), `url`, `redirected`, `body`,
`bodyUsed`, `json()`, `text()` and `arrayBuffer()`. JSON/text decoding preserves
UTF-8 sequences split between chunks. HEAD and 204/205/304 have a null body.
Locking a body prevents convenience consumption; reading/cancelling disturbs it,
and subsequent consumption rejects with `TypeError`. Authentication and retry
belong to the application: consume or cancel a 401 response, obtain new
credentials and make a new request.

HTTP 101 protocol upgrades reject with `TypeError`: fetch closes the upgraded
socket and releases its abort subscription instead of exposing an upgraded
connection. The regressions in [`tests/fetch-source.test.ts`](../tests/fetch-source.test.ts)
and [`tests/fetch.test.ts`](../tests/fetch.test.ts) check rejection, cleanup and
successful subsequent requests through the native HTTP parser.

Redirects default to `follow`; `manual` exposes the actual response status,
headers and body as Node fetch does, and `error` rejects any redirect status.
Following uses relative Location resolution and at most 20 hops. POST becomes
GET for 301/302; 303 rewrites methods other than GET/HEAD to GET. Rewriting drops
the body, its content headers and framing headers; 307/308 replay the original
copied bytes and method. Crossing origins strips Authorization, Cookie and
Proxy-Authorization and recomputes Host. Redirect URLs containing credentials
or non-HTTP(S) schemes reject. Intermediate responses are destroyed without
collecting or waiting for their bodies. See the
[Fetch redirect algorithm](https://fetch.spec.whatwg.org/#http-redirect-fetch).

### Response ownership and byte bounds

The fetch provider owns one request/response at a time, bridges the compact
network readable to `node:stream.Readable`, and exposes it through the existing
`Readable.toWeb` adapter. Both the bridge and web queue have an explicit **16 KiB
byte high-water mark**; the web strategy counts `chunk.byteLength`, not chunks.
The compact HTTP response queue also has a 16 KiB high-water mark. Each may
overshoot by one incoming chunk `C`, bounded by the transport's read/record
size (plain TCP reads are at most 65,432 bytes). Reads stop when downstream
demand stops. Queued bytes and their backing storage are bounded independently
of total response size; one chunk may additionally be in delivery. This excludes
OS/TLS transport state, fixed HTTP header storage and bytes retained by callers.
`text()`, `json()` and `arrayBuffer()` intentionally collect the consumed result;
use a body reader and discard chunks for bounded-memory processing.

The hosted Linux x64 [native memory witness](../tests/fetch.test.ts) compares
8 MiB and 30 MiB responses (each plus 37 bytes), so the smaller run exercises
the allocator's initial growth. Medians of three fresh processes must stay within
8 MiB of growth for both peak RSS and backing storage. A matched retain-all
control must exceed half the 22 MiB response-size difference for both metrics.
These are workload checks, not exact live-heap limits.

The caller must **consume or cancel each body**, including error responses.
One idempotent cleanup path handles EOF, transport errors, reader cancellation
and AbortSignal cancellation. It unsubscribes the protected native signal
listener, detaches response delivery and clears unread network, bridge and web
queues. Successful consumption returns the socket to the existing Agent;
unfinished, failed and intermediate responses close their connection. Abort
rejects promptly before headers, including in an Agent queue. After headers it
errors pending reads and already queued web data, even after HTTP EOF; stopping
public abort-event propagation cannot suppress cleanup. Premature disconnects
error the body rather than report successful EOF.

The web adapter preserves abort reasons, including `null`, `false`, `0` and an
empty string, for pending reads and a reader's `closed` promise, also when the
reader is acquired after abort. Cancelling an errored body rejects with its
original failure and marks the body used; it does not convert failure into EOF.
The falsy-reason provider regression in `tests/fetch-source.test.ts` checks these
terminal states and subsequent request recovery.

`ClientRequest._release()` establishes the Agent handoff by setting `_released`
and detaching the completed response socket. Fetch checks that ownership flag
before destroying its request: an abort after HTTP EOF still errors queued web
bytes, but cannot close a socket now serving another request. The native
after-EOF/reused-socket regression in `tests/fetch.test.ts` covers that boundary.

[`tests/fetch.test.ts`](../tests/fetch.test.ts) compares native output with Node
using the self-contained [server fixture](../tests/fixtures/fetch-server.mjs),
including JSON/header bytes, Cyrillic, 401 retry, JPEG, redirect replay and
credential stripping, abort/cancel/disconnect recovery, incremental discard,
metrics and test-scoped HTTPS trust. It also checks actual native Agent queue
cancellation and normal selective linking in all three source formats.
[`tests/fetch-source.test.ts`](../tests/fetch-source.test.ts) drives the real
provider, compact readable and web adapter with a backpressure-aware producer.
Stalled/slow reads compare growing totals and chunk sizes, count all three
queues and retained backing buffers against `3 * (16 KiB + C) + C`, and verify
empty terminal queues, listener disposal and single connection release across
repeated cancellation/metrics cycles. Larger RSS measurements and long stress
validation belong on hosted runners; hosted `npm run check` and `npm run compare`
remain required with `full-ci` and `gc-stress` set before the CI-triggering push.

This is a Fetch subset: no browser Request/Response/Headers constructors,
FormData, Blob/ArrayBuffer/URLSearchParams request bodies, upload streams,
cloning, formData()/blob(), cookie jar, CORS/cache enforcement or automatic
content decompression. Other RequestInit fields have no effect. Fetch requests
identity encoding by default; explicitly requested compressed bodies remain
encoded. HTTPS retains the existing TLS certificate verification and TLS 1.3
limits; no fetch option disables verification.

## Global `WebSocket`

On **win32-x64 and linux-x64**, `new WebSocket(url[, protocols])` opens a
client connection from a script, CommonJS module or ES module. The
[Node.js 26 global WebSocket](https://nodejs.org/download/release/latest-v26.x/docs/api/globals.html#class-websocket)
is the compatibility reference.

The compiler selects the private provider for recognized global references,
including `typeof WebSocket`, `globalThis.WebSocket` and chains such as
`globalThis.globalThis.WebSocket`. In a classic script, top-level `this`
and arrows that inherit it also refer to the global object. This rule stops
at ordinary functions and does not apply to module-level `this`.
In both scripts and modules, a plain call to a function created with
`Function` uses that function's own strictness. The compiler recognizes
`Function("return typeof this.WebSocket")()` and follows the global object
returned by `const root = Function("return this")()` to reads such as
`root.WebSocket`. A `"use strict"` directive in the function body makes
`this` undefined on a plain call.
In a script, a top-level `var g = globalThis` makes both
`g.WebSocket` and `globalThis.g.WebSocket` refer to the same constructor.
Top-level `let` and `const` bindings and module variables do not create
global properties. In CommonJS, the loader supplies `global` as an alias of
`globalThis` unless the file declares its own `global`. Inner bindings
still shadow the alias.
The compiler follows aliases obtained from `Reflect.get(globalThis, "globalThis")`,
`Object.getOwnPropertyDescriptor(globalThis, "globalThis").value` and
assignments such as `g ??= globalThis`, `g ||= globalThis` and `g &&= globalThis`.
It also follows the target returned by `Object.defineProperty`. For example,
after `const g = Object.defineProperty(globalThis, "app", {value: 1})`,
`typeof g.WebSocket` selects the WebSocket provider.
A catch parameter default such as
`catch ({g = globalThis})` makes the same alias available to later defaults
and the handler. A condition such as `if (this && this.Math)` or
`globalThis ? 1 : 0` selects no networking provider. The same holds for
guarded reads such as `const env = process && process.env` and
`console.log((globalThis ?? {}).Math.PI)`. A conditional or logical
expression can also supply the receiver directly. For example,
`(flag ? globalThis : {})?.WebSocket` selects only the WebSocket provider.

The compiler follows known keys in nested patterns and tracks renamed
bindings. Both
`const {process: {pid}} = globalThis` and `const {process: p} = globalThis`
followed by `p.pid` leave networking out. So do `const {env} = process`,
`Reflect.get(process, "env")` and `process.env?.[name]`. In the last example
the key applies to the environment. A dynamic key on `process` itself
or a rest pattern can expose `getBuiltinModule`, so the compiler keeps the
builtin inventory in those cases.

The compiler follows immutable string keys by lexical binding, even when a
function appears before the outer constant it uses. It resolves concatenations
and template literals when every operand or substitution is a constant string.
For example, after `const prefix = "Web"`, ``globalThis[`${prefix}Socket`]``
selects only the WebSocket provider. If the compiler cannot
resolve the key in `new globalThis[k](url)`, `typeof globalThis[k]`,
`typeof globalThis?.[k]` or `k in globalThis`,
it selects networking providers whose names occur as string values or
constant string expressions in that source. A name supplied entirely at run time
can be missed. Use an explicit reference in that case.

Parameter defaults can alias or destructure the global object. Both
`function connect(g = globalThis) { var g; return g.WebSocket; }` and
`function connect({WebSocket: Client} = globalThis) {}` select only the
WebSocket provider. Property checks such as
`globalThis.hasOwnProperty("WebSocket")` select the named provider.
Checking `Math` with `Object.hasOwn` or `Reflect.has` selects neither networking
provider. The same holds for checks on `process`, including optional calls
such as `Object.hasOwn?.(process, "env")` and `Reflect?.has(process, "pid")`,
and calls through `globalThis.Object` or `globalThis.Reflect`.
The compiler tracks the process object returned by CommonJS `require` and
by loaders made with `createRequire`. The generated table alone does not
expose the object to user code. Checking
`Object.hasOwn(require("node:process"), "env")` leaves networking out.

The compiler checks for replacements across the entry script, any script
prelude and all reachable user modules, including dynamic import targets
and cycles. It excludes trusted builtin sources. A call that relies on a
replaced global binding or property-check method keeps the builtin inventory
and both networking providers. For example,
if `patch.mjs` assigns `Reflect.has = g => g.WebSocket`, then
`Reflect.has(globalThis, "env")` in its importer can read the constructor.
A replacement that receives `process` can call `process.getBuiltinModule`.
Writing to `Reflect.get` or to a locally shadowed `Reflect` leaves the
intrinsic `Reflect.has` check selective.

The compiler tracks writes to the global object, `Object`, `Reflect` and
`Object.prototype`, including writes through the fourth argument of
`Reflect.set` and aliases returned by `Object.assign`, `Object.defineProperty`
and `Object.defineProperties`. It follows aliases of these mutators and
`Reflect.defineProperty`, including destructured bindings. For example,
after `const {defineProperty: define} = Object`, a call to
`define(Reflect, "has", descriptor)` affects checks in other modules.
Static imports and re-exports preserve these identities. If a module
exports `const r = Reflect`, an importer that writes to `r.has` can change
`Reflect.has` throughout the graph. Reading `r` or writing to `r.get` alone
leaves `Reflect.has` checks selective. The compiler also tracks writes
through `.call`, `.apply` and aliases of `Reflect.apply`. For example,
`Object.assign.apply(null, [r, {has: custom}])` replaces the same check
as `Object.assign(r, {has: custom})`.

The compiler also follows arguments into statically resolved helper
functions, including imported declarations, arrows, aliases and optional
calls. Given `export function install(r) { r.has = g => g.WebSocket; }`,
each of `install(Reflect)`, `install(...[Reflect])`, `install.call(null, Reflect)` and
`install.apply(null, [Reflect])` can change what
`Reflect.has(globalThis, "env")` returns. This holds when another helper
forwards the argument, even across a module cycle. Calling `install({})`
alone leaves the check selective. The analysis combines possible values
for each parameter across calls. It matches array literals by position
for spreads and `apply`. Rest parameters keep the positions after the
fixed parameters. For example, in `function install(_, ...args)`, both
`args[0]` and `const [r] = args` identify the second argument. An opaque
argument list can supply any shared reflection object or mutator from
the first unknown position onward.

Discovery keeps arguments after a named spread, including later spreads.
With `const prefix = [null]` and `const targets = [{r: Reflect}]`,
`install(...prefix, ...targets)` passes the object to `args[0]` in
`install(_, ...args)`. The compiler uses the length of a local constant
array literal without spreads when its only uses are spreads. If a spread
can change length, later values can reach any position from their earliest
possible index. The same argument tracking follows a receiver and a nested
list through `install.apply(...invocation)` and
`Reflect.apply(install, ...invocation)`.

Discovery follows writes through aliases of array and object literals,
including initially empty ones. With `const invocation = [install, null]`,
the assignment `invocation[2] = [null, {r: Reflect}]` supplies the argument
list for `Reflect.apply(...invocation)`. Inside `install(_, ...args)`, a
write to `args[0].r.has` can then replace `Reflect.has`. The compiler combines
possible values for each slot across writes, keeping unrelated indices
separate. If discovery cannot resolve the target or list in
`Reflect.apply(...invocation)`, it conservatively retains the builtin
inventory for checks that the call could affect.

Calls to `push` can also supply a nested argument list. For example,
`const a = [null]; a.push([null, {r: Reflect}]); install.apply(...a)`
passes the same object to `args[0]`. For a local array literal without
spreads used only in direct `push` calls and spreads, appended arguments
cannot precede the initial elements. If an alias could shorten the array,
the compiler considers earlier positions too.

The compiler also tracks explicit receivers passed by `.call`, `.apply`
and `Reflect.apply`. For example, `install.call(Reflect)` can replace
`Reflect.has` when `install` writes to `this.has`. An arrow inherits the
enclosing receiver. For object and array literal arguments, the compiler
follows named properties and array positions through nested parameter
patterns. Passing `{r: Reflect}` to `function install({r})` lets a write
to `r.has` change the check. With `const args = [{r: Reflect}]`, both
`install(...args)` and `install.apply(null, args)` pass that same object
to the pattern. Passing `{r: {}, other: Reflect}` leaves the check
selective. The [discovery tests](../tests/process-builtin-source.test.ts)
cover these cases across modules.

The compiler follows helper exports through `await import("./patch.mjs")`
and the first parameter of an import promise's `.then()` callback.
For example, `import("./patch.mjs").then(({install}) => install(Reflect))`
can replace the same check. The namespace can also reach arbitrary callbacks.
The compiler treats exported intrinsic objects as potentially modified
and exported mutators as able to modify any of the shared objects.
It also tracks writes to `.call` through aliases of property-check methods.
For example, after `const check = Object.prototype.hasOwnProperty`, assigning
to `check.call` affects `Object.prototype.hasOwnProperty.call` in other modules
but leaves direct calls to `globalThis.hasOwnProperty` intact. The module
loader captures its own property check before user code runs so these writes
cannot redirect lookups of lazy globals or builtins.

The provider evaluates on first read. Lexical declarations
can shadow the global, and a script's top-level `var WebSocket` shares the
global property. A module's local `WebSocket` binding does not shadow the
global constructor inside `Function` or indirect `eval` code.
Computed global calls with unknown keys and exported aliases
such as `export const env = globalThis` can expose arbitrary properties.
The compiler conservatively includes the builtin inventory and both networking
providers in those cases. With selective linking, programs without networking
references or such escapes omit the network runtime. Fetch and WebSocket have
independent lazy accessors.
The linker supplies the provider and wire codec as private module records.
`process.getBuiltinModule` only exposes public builtins.

### Upgrade and event delivery

- Use an absolute `ws:` or `wss:` URL as a string or `URL` object. The
  constructor normalizes `http:` to `ws:` and `https:` to `wss:` and rejects
  fragments. Both `url` and the upgrade request use `/` for an empty path,
  so `ws://localhost?token=abc` becomes `ws://localhost/?token=abc`.
  The client strips URL credentials from the upgrade request.
- The client checks the port against Node.js 26.9.0's restricted port list
  before creating an HTTP or HTTPS request. For example, `ws://localhost:25/`
  and `wss://localhost:22/` asynchronously emit `error` followed by `close`
  with code `1006`.
- A subprotocol offer can be a string, an iterable of protocol names or the
  `protocols` field of an options object. The constructor reads an iterable's
  `Symbol.iterator` method once and throws `TypeError` if it is not callable.
  Names must be HTTP tokens and unique under case-insensitive comparison.
  With an offer, the server must select exactly one offered name, matched
  case-sensitively. With no offer, `protocol` is the empty string and a
  server selection fails the upgrade.
- The client uses an HTTP/1.1 upgrade over the native HTTP or HTTPS transport
  with a dedicated socket. It requires status 101, single `Connection: Upgrade`
  and `Upgrade: websocket` fields and a valid `Sec-WebSocket-Accept`. Duplicate
  singleton fields, response body framing and extension headers fail validation.
  Redirect responses also fail the upgrade.
  A 101 response to [`fetch`](#global-fetch) rejects with `TypeError` and closes
  the upgraded socket.
- `wss:` uses the native TLS 1.3 client with certificate chain and hostname or
  IP address checks. An untrusted certificate or a name mismatch fails before
  `open`. See [trust anchors](#certificate-verification) and
  [TLS limitations](#security-limitations).
- A WebSocket is an `EventTarget`. Listen for `open`, `message`, `error` and
  `close` with `addEventListener` or the corresponding `on*` properties.
  `readyState` starts at `CONNECTING` (0) and changes to `OPEN` (1) before
  `open`. The client keeps the socket paused until microtasks from `open`
  have run. Code awaiting `open` can install a `message` listener and set
  `binaryType` before the first message, even when the server sent it with
  the upgrade response. The client processes those bytes before resuming
  socket reads. If TLS `close_notify` arrives in the same read as the
  upgrade, the client delivers complete messages before reporting the
  disconnect. Each complete text message yields a string in `event.data`.
  Reassembly precedes strict UTF-8 decoding, so a character can span fragments.
  The decoder strips one leading UTF-8 byte order mark from each text
  message and close reason. It preserves interior U+FEFF characters.
  Binary data arrives as a `Blob` by default or an `ArrayBuffer` when
  `binaryType` is `"arraybuffer"` at delivery. `event.origin` is the socket
  URL's origin.

### Sends, backpressure and closing

- `send` accepts strings, `Blob`, `ArrayBuffer` and views over ordinary
  `ArrayBuffer` storage, including typed arrays and `DataView`. It throws
  `InvalidStateError` in `CONNECTING` and discards sends in `CLOSING` or
  `CLOSED`. The client masks outbound frames, snapshots views when queued and
  preserves message order across asynchronous Blob reads.
- `bufferedAmount` counts outstanding application payload bytes, including
  UTF-8 bytes for strings and writes awaiting transport callbacks. Callbacks
  release bytes when the local write completes. A backpressured write also
  blocks further writes until `drain`. The send budget is **16 MiB total and
  1,024 pending application messages per connection**, including empty
  messages. Exceeding either budget fails the connection. Control frames,
  framing and transport overhead are outside these budgets.
- A received message is bounded to **16 MiB and 4,096 data frames**, counting
  even empty fragments. Control frames may interleave with fragments. The
  client answers pings until it receives the peer's close frame, even after
  sending its own close frame. At most one pong can await a write callback.
  While that write is outstanding or the socket is blocked, the client keeps
  only the latest ping payload for the next pong. Invalid framing or UTF-8
  fails the connection.
- `close([code[, reason]])` accepts an omitted code, `1000` or `3000` through
  `4999`. The reason can occupy at most 123 UTF-8 bytes. Providing a nonempty
  reason with the code omitted sends `1000`. A local close changes
  `readyState` to `CLOSING` (2) and sends the close frame after queued sends.
  A peer-initiated close discards unsent data and replies with the peer's code
  or an empty close frame. On clean completion, `close` reports the peer's
  `code` and `reason` with `wasClean: true`. A peer close without a code is
  reported as `1005`.
- Setup and stalled sends each have a 30 s deadline. The send deadline
  remains active while queued messages drain in `CLOSING`. After each
  application write the client records `bytesWritten + writableLength`.
  On both TCP and established TLS sockets these counters describe the same
  TCP byte stream, including any TLS record overhead. Partial writes up to
  that position renew the deadline even before a callback or `drain` fires.
  When only pongs are pending on an open socket, write callbacks and
  `drain` renew the deadline. The first application send queued behind a
  pong gets a full 30 s interval, including time spent reading a Blob.
  Queueing more sends or exchanging pings and pongs cannot prolong a
  stalled send. Completing the close write starts a fresh 30 s deadline
  for the closing handshake, independent of ping traffic. An idle open
  socket has no WebSocket deadline.
  Teardown releases the request or socket, timers and queued data and resets
  `bufferedAmount`.
  Failure, abrupt disconnect and cancellation during setup emit `error`
  followed by one `close` with code `1006`, an empty reason and
  `wasClean: false`. Normal close and failure handlers see `CLOSED` (3).
  Closing during `CONNECTING` dispatches those failure events synchronously
  and exposes `CLOSING` on return, matching the pinned Node.js 26.9.0 trace.
  Before socket assignment, `ClientRequest` holds the offer in `_offeredSocket`.
  Because the upgrade uses a dedicated agent, cancellation can destroy that
  socket immediately and handle any pending lookup error. Shared HTTP agents
  retain control of their own offers.

### Differences from Node.js

WebSocket URLs require an ASCII hostname. Nona's URL parser does not perform
IDNA conversion. Supply the Punycode form of an internationalized hostname,
for example `ws://xn--mnich-kva.de/` for `ws://münich.de/`.
Nona also rejects explicit port zero before dispatch because its HTTP client
would otherwise substitute the default port.

The constructor options only read `protocols`. Node's custom `headers` and
`dispatcher` and extensions such as `permessage-deflate` are unsupported.
`extensions` is always empty. TLS uses the operating system's trust roots
and is limited to TLS 1.3. The byte, frame and time limits above are Nona
policies. The message, error and close events are provider-local subclasses
of `Event`. Error events expose a generic `TypeError`.

### WebSocket validation

- The [wire tests](../tests/websocket-wire.test.ts) cover masking, fragmented
  messages, malformed frames, UTF-8 and the byte and fragment bounds. The
  [lifecycle tests](../tests/websocket-source.test.ts) control the upgrade,
  transport callbacks and timers to check backpressure and cleanup.
- The [native suite](../tests/websocket.test.ts) starts a
  [loopback peer](../tests/fixtures/websocket-server.mjs) and compares native
  traces and peer counters with Node.js 26.9.0. Cases cover subprotocols,
  text, Blob and ArrayBuffer delivery, failed upgrades, untrusted and
  wrong-host TLS certificates, abrupt EOF and closing during setup. The
  successful TLS case adds only the fixture's CA in the test process and
  keeps identity checks enabled.
- The [discovery tests](../tests/fetch-source.test.ts) check global references
  and shadowing on both targets. The
  [linking tests](../tests/runtime-link.test.ts) check availability in all
  three source formats and verify that programs using only getter checks
  and literal path lookups omit the network runtime on both x64 targets
  and `ws2_32.dll` imports on Windows. The
  [builtin registry tests](../tests/process-builtin-source.test.ts) check
  target gating and the private provider boundary.

Use the [`check` workflow](../.github/workflows/check.yml) on the PR's tested
commit. The `windows` shards exercise native Windows x64. The `linux-native`
job runs the WebSocket and linking tests on native Linux x64. Both use Node.js
26.9.0. Use these commands from the checked-out repository on either
GitHub-hosted x64 runner.

```sh
node --version
npm ci
npm run build
node --test --test-concurrency=1 dist/tests/websocket-wire.test.js dist/tests/websocket-source.test.js dist/tests/websocket.test.js
node --test --test-concurrency=1 --test-name-pattern="WebSocket|network globals|builtin getter" dist/tests/runtime-link.test.js dist/tests/process-builtin-source.test.js
```

The workflow passes the actual `RUNNER_ENVIRONMENT` to the tests. The hosted
cases require `GITHUB_ACTIONS=true` and `RUNNER_ENVIRONMENT=github-hosted`.
Keep GC stress enabled for the hosted ownership case. Run full validation and
`npm run compare` on hosted CI.

Retain the test log together with the tested commit, runner target and exact
Node version. The slow-reader case keeps the peer paused until a native socket
write returns `false`, then resumes it over a separate HTTP connection. It
checks for `drain` on that socket, ordered delivery, the 16 MiB overflow
failure and peer counters. The short-cycle case runs
six connections with two 16 KiB messages each, bracketed by warm-up and
retry connections. It compares discard and retain-all runs, checks backing
storage after collection, and requires zero active sockets and timers at exit.

The sustained case runs only on GitHub-hosted Linux x64. It uses one native
receiver image in fresh processes for three rounds of 8 MiB discard, 30 MiB
discard and 30 MiB retain-all. It records sampled
`process.memoryUsage().arrayBuffers` and the receiver's own peak RSS
(`VmHWM` from `/proc/self/status`). Against the 8 MiB discard median, the
30 MiB discard median may grow by at most 8 MiB and the retain-all median
must grow by at least 11 MiB for each metric. Keep the per-round JSON
diagnostics alongside the Windows and Linux compatibility and GC stress
results.

## `node:dns`

`dns` and `node:dns` expose the same default object and named `lookup` function
on linux-x64 and win32-x64. Supported forms are
`lookup(hostname, callback)`, `lookup(hostname, family, callback)` and
`lookup(hostname, { family, all }, callback)`, with `family` 0, 4 or 6 and a
boolean `all`. The callback receives `(null, address, family)`, or with
`all: true`, `(null, [{ address, family }, ...])`. IPv4 and IPv6 literals
bypass the family filter. Validation throws synchronously; results arrive on
the net deferred queue, after the calling stack and queued microtasks. A
callback exception propagates once and is never retried as a resolver error.
These contracts are checked in [dns.test.ts](../tests/dns.test.ts).

The public module delegates to net's resolver. The shared resolver rejects
`invalid` and every `.invalid` subdomain locally, including mixed case and an
optional final dot, as specified by
[RFC 6761 section 6.4](https://www.rfc-editor.org/rfc/rfc6761#section-6.4).
Neither DNS callbacks nor socket connections consult the platform for those
names; both report `ENOTFOUND` without waiting for OS DNS retries. The direct
native DNS test and the real pg negative probe require normal exit within a
10-second parent-process deadline. This guarantee does not apply to ordinary
hostnames, whose resolution remains synchronous.

Hostname resolution returns
IPv4 addresses only; requesting family 6 for a hostname fails. Linux reads
`/etc/hosts` and sends UDP A queries to the first IPv4 nameserver in
`/etc/resolv.conf`, with two attempts of up to 2.5 seconds each. Search
suffixes, TCP fallback and a DNS cache are not implemented. Windows calls
Winsock `getaddrinfo`. Resolution itself is synchronous and blocks the event loop:
an in-process JavaScript timer cannot interrupt it. Windows OS resolver
timeouts can exceed 10 seconds. Resolver failure reports an `Error` with
`code: 'ENOTFOUND'`, `errno: -3008`, `syscall: 'getaddrinfo'` and `hostname`.
No `resolve*`, reverse lookup, promises API, custom servers, hints or
address-order options are supported. Unknown options are rejected.

The pinned [pg 8.16.3 DNS call](https://github.com/brianc/node-postgres/blob/pg%408.16.3/packages/pg/lib/connection-parameters.js)
loads `dns` eagerly and uses `lookup(host, callback)` only in
`getLibpqConnectionString`. The regular JavaScript Client connects through
`net`; it does not use libpq. The callback implementation is unchanged by the
real-package verification.

### PostgreSQL integration evidence (#665)

[The redistributable fixture](../tests/fixtures/postgres/README.md) pins actual
`pg@8.16.3` and `pg-copy-streams@7.0.0`, with an integrity-checked transitive
lockfile separate from compiler dependencies. The required hosted Linux job
uses PostgreSQL 17.6 with explicit non-TLS TCP and disposable trust
authentication. Positive stages run Node and the compiled ELF independently.
The unknown `.invalid` connection checks Nona's deterministic rejection with
a 10-second parent deadline; a kill or missing observed connection error
fails. Node's OS-controlled negative lookup is not used as a deadline oracle.
The job maps `nona-postgres.test` to loopback in `/etc/hosts`: public
`dns.lookup` and pg connections must resolve this name through the platform,
and required ELF integration rejects `localhost` and IP-literal hostname
configurations. Missing dependencies or service also fail. JSON records,
executables and server/test logs are retained.

On 2026-11-28, compiler revision `df09199901394f8d7cc3244ee92fdca8d7a9727a`
with the new fixture passed these Windows x64 and Node 26.9.0 controls against
PostgreSQL 17.6 (MSVC 19.44.35213):

| Stage                                                                        | Node            | Native Windows  | Linux ELF       |
| ---------------------------------------------------------------------------- | --------------- | --------------- | --------------- |
| Load actual `dns`, `pg.Client`, `pg-copy-streams.from`                       | passed          | passed          | not run locally |
| Actual pinned pg DNS callback                                                | passed          | passed          | not run locally |
| Hostname and IPv4 connection/query                                           | passed          | passed          | not run locally |
| Cyrillic `SELECT $1::text`, visible insert and ROLLBACK to zero rows         | passed          | passed          | not run locally |
| Multi-chunk COPY, false/drain, exact bytea and row count, query after finish | passed          | passed          | not run locally |
| Unknown `.invalid` host within 10 seconds                                    | failed deadline | failed deadline | not run locally |

The Node negative control reported `timeout expired` before its process
exceeded the deadline; native Windows exceeded it without output. Neither
is counted as success. Windows has no WSL/Docker here, so the issue's ELF
acceptance criteria remain **incomplete pending hosted Linux evidence**.
This is bounded fixture coverage, not a general pg/TLS/authentication claim.

A review followup on the same date, based on `8227c9ff` with the reserved-name
fix, passed all **33 focused DNS/net tests** and all **22 PostgreSQL tests**
on Windows, without skips. The native pg negative probe exited normally with
`ENOTFOUND` below the 10-second deadline. Positive public DNS/pg connections
used the machine's real hostname through Winsock as well as an IPv4 literal;
the Node/native Cyrillic, rollback and COPY controls also passed. The temporary
server was stopped. Node's live negative lookup had independently exceeded
10 seconds, so the final negative tests check the fixed reserved-name result
directly. The earlier failures above remain the historical baseline; Linux
ELF execution still awaits hosted evidence.

## `node:http`

| Export                                                                                                                              | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createServer([options][, listener])`, `Server`                                                                                     | Events `request`, `connection`, `listening`, `close`, `error`, `clientError`, `checkContinue`, `checkExpectation`, `upgrade`, `connect`, `timeout`, `dropRequest`. `listen`, `close` (also closes idle keep-alive connections), `closeAllConnections`, `closeIdleConnections`, `address`, `setTimeout`, `keepAliveTimeout` (5 s), `maxRequestsPerSocket`, `requireHostHeader`, `joinDuplicateHeaders`, `maxHeaderSize`, `IncomingMessage`/`ServerResponse` options.                                                                          |
| `IncomingMessage`                                                                                                                   | `method`, `url`, `httpVersion`, `headers` (merged with the Node.js rules for duplicates, `cookie` and `set-cookie`), `headersDistinct`, `rawHeaders`, `trailers`, `rawTrailers`, `statusCode`, `statusMessage`, `complete`, `aborted`, `socket`. Readable: `data`, `end`, `close`, `pause`, `resume`, `setEncoding`, `read`, `pipe`, `for await`.                                                                                                                                                                                            |
| `ServerResponse`                                                                                                                    | `statusCode`, `statusMessage`, `writeHead` (object or flat array headers), `setHeader`, `appendHeader`, `getHeader`, `getHeaders`, `getHeaderNames`, `hasHeader`, `removeHeader`, `setHeaders`, `headersSent`, `write`, `end`, `flushHeaders`, `addTrailers`, `writeContinue`, `writeProcessing`, `writeEarlyHints`, `sendDate`, `finish` and `close` events.                                                                                                                                                                                |
| `request(url[, options][, callback])`, `get(...)`, `ClientRequest`                                                                  | `url` is a string or an object with `href`/`hostname` (no global `URL` yet). Options: `host`, `hostname`, `port`, `path`, `method`, `headers` (object or array), `auth`, `agent`, `timeout`, `setHost`, `defaultPort`, `createConnection`, `joinDuplicateHeaders`, `maxHeaderSize`, `signal`. Events `response`, `socket`, `continue`, `information`, `timeout`, `finish`, `close`, `error`. `write`, `end`, `setHeader` and the other header methods, `destroy`, `abort`, `setTimeout`, `setNoDelay`, `setSocketKeepAlive`, `reusedSocket`. |
| `Agent`, `globalAgent`                                                                                                              | Keep-alive connection pooling as in Node.js: `keepAlive`, `maxSockets`, `maxFreeSockets`, `maxTotalSockets`, `scheduling`, `timeout`; free sockets do not keep the program alive. `globalAgent` keeps connections alive with a 5 s idle timeout. `agent: false` uses a new connection with `Connection: close`.                                                                                                                                                                                                                              |
| `METHODS`, `STATUS_CODES`, `maxHeaderSize`, `validateHeaderName`, `validateHeaderValue`, `OutgoingMessage`, `setMaxIdleHTTPParsers` |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Wire format: requests and responses use `Content-Length` when the body is known
at `end()` and chunked transfer encoding otherwise; keep-alive, `Connection`,
`Keep-Alive: timeout=5`, `Date`, `HEAD`, `204`/`304`, HTTP/1.0 clients,
pipelined requests, `Expect: 100-continue`, chunked trailers and responses
delimited by the end of the connection behave as in Node.js. Malformed requests
are answered with `400 Bad Request` (`431` for headers over 16 KiB) unless the
server has a `clientError` listener; parse errors carry the llhttp codes
(`HPE_INVALID_METHOD`, `HPE_HEADER_OVERFLOW`, …).

`https:` requests are made with [`node:https`](#nodehttps), which runs this client over TLS.

### Server receive deadlines

HTTP/1.1 servers enforce `requestTimeout` (default 300000 ms) for reception of
the complete request and `headersTimeout` (default `min(60000, requestTimeout)`)
for reception of its headers. Each zero disables that deadline independently;
setting only `requestTimeout: 0` also makes the default `headersTimeout` zero.
Constructor values must be nonnegative safe integers, and a nonzero
`headersTimeout` must not exceed a nonzero `requestTimeout`. The behavior follows
[Node 26.9.0's server](https://github.com/nodejs/node/blob/v26.9.0/lib/_http_server.js)
and [parser lifecycle](https://github.com/nodejs/node/blob/v26.9.0/src/node_http_parser.cc).

The server checks active receptions every `connectionsCheckingInterval`
(default 30000 ms), so expiration can lag the configured deadline by a checker
turn and event-loop delay. The interval is captured when listening starts;
changing it takes effect on the next listen. Changes to `headersTimeout` and
`requestTimeout` affect active receptions at subsequent checks. As in Node 26,
invalid nonfinite, negative or nonnumeric property assignments disable that
deadline; the parser consumes finite milliseconds as unsigned 32-bit integers.

An initial silent connection starts its deadline at acceptance. Its first data
starts a new reception timestamp. Subsequent sequential or pipelined requests
start when their first bytes are parsed; an idle keep-alive connection has no
receive deadline. Incoming bytes do not extend an active reception deadline.
Reception timestamps use the scheduler's private monotonic clock; replacing
`performance.now` does not change deadline enforcement.
Header completion disables only the header deadline. The last Content-Length
byte, a bodyless request, or the complete chunked terminator including trailers
removes reception tracking immediately. Finishing an early response does not
cancel an unread body's deadline; a complete request waiting for a response
cannot expire. Socket inactivity and keep-alive timeouts remain independent.

Expiration reports an error with code `ERR_HTTP_REQUEST_TIMEOUT` and message
`Request timeout` through `clientError`. Without a listener, the server writes
`408 Request Timeout` with `Connection: close` when the current response has
not started, then destroys the connection. Earlier keep-alive responses do not
prevent the 408; a response already in flight prevents writing a second status.
A `clientError` listener owns writing and closing the socket. The expired
reception is removed before calling it and cannot report a second timeout.
If that listener keeps the connection open, the partial request can finish;
subsequent messages receive fresh deadlines.

The HTTP parser owns deadline tracking; callers need no per-request timers.
One unreferenced checker per listening server cannot keep the process alive.
Completion, parse failure, EOF, socket error/destruction and Upgrade/CONNECT
handoff remove active tracking. Closing the server cancels the checker; failed
listen does not start one, and listen after close creates a fresh checker.
[Timeout fixtures](../tests/http-timeouts.test.ts) compare Node/native event
order and completion flags, assert single terminal events and bounded exit,
and inspect private native bookkeeping (public resource inventories omit
unreferenced timers). The hosted
[HTTP workflow](../.github/workflows/http-keepalive.yml) also runs keep-alive,
backpressure and Agent regressions on Linux and Windows.

Agent limits count both active and idle keep-alive connections: `maxSockets`
applies to each origin (including TLS options for HTTPS), and `maxTotalSockets`
applies across origins. When a socket closes or is detached for CONNECT/Upgrade,
the Agent prefers eligible work for that origin, then scans other queued origins,
skipping those at their per-origin limit. Requests within an origin remain FIFO;
`scheduling: 'fifo'` or `'lifo'` selects among its free sockets. Idle sockets still
consume capacity until they close, and remain unreferenced with their idle timeout.
Cancelling a queued request discards its unsent data, callbacks and connection
options without opening a socket. Its terminal error/close notification waits
for a capacity opportunity, as in Node.js; `abort` retains its separate event.
After socket assignment, destroying or aborting a request completes its corked write
callbacks with the destruction error before `close`. Encoded output still held by the
request is discarded without calling its unsent write callbacks, including when
cancellation happens in the `socket` listener before output handoff. Writes already
handed to the socket retain their transport completion. Synchronous connection creation errors
remove the failed request from the queue, so later valid requests can proceed.
`Agent.destroy()` destroys current pooled sockets; the Agent can subsequently be
used again, and eligible queued requests can receive new sockets.

The [#616 idle-timeout witness](../tests/helpers/http-agent-cases.ts) disables
the server's independent keep-alive expiry before listening, so it tests the
client's 200 ms idle timeout without requiring that deadline to precede a server
deadline already overdue under forced GC. Both the normal Node oracle and staged
native program retain their complete output and replacement-connection assertions.
This fixture does not validate default-server expiry. Existing HTTP witnesses,
including server keep-alive configuration in
[`tests/http.test.ts`](../tests/http.test.ts), remain unchanged.

The [preserved diagnostic protocol](https://github.com/40oleg/nona/blob/1619e503d9c65f9eeab845a177e92a870dc61428/docs/http-agent-idle-diagnostic.md)
and [Linux run 41417655809](https://github.com/40oleg/nona/actions/runs/41417655809/job/125185336895)
retain the failed original/scalar/trace cases and the successful uninstrumented
server-expiry isolation. The isolated stressed input is exactly the original
2240-byte input plus `server.keepAliveTimeout = 0;` and its newline: 2269 bytes,
SHA-256 `39b252fd7cad09b0b578c4be1e1e144009a558b4fb867753d05d627a90ef9fbc`.
Its matching Node control uses identical bytes. The trace captures both response
finishes and an overdue 6000 ms peer deadline before the client deadline; the
separate Node baseline/delayed pair establishes timing sufficiency. The original
uninstrumented native phase remains unobserved, and no production Agent, runtime
or compiler cause or fix is proved. The diagnostic job failed its original-case
comparison; it is not a green full-suite result. Windows isolation was still
queued at the last reviewed snapshot. All 32 stressed native witnesses, four
normal controls and required current-head CI on both hosts after main integration
remain mandatory before PR #631 is ready, merged or #616 closed. T07 requirements
remain unchanged.

### Write backpressure

TCP sockets and HTTP outgoing messages use a 16 KiB write high-water mark.
Stop producing when `write()` returns `false`, then resume on `drain`; also
handle terminal `error`/`close` events. HTTP counts corked chunks, encoded
output waiting for socket assignment, and its active socket's queued bytes.
`writableNeedDrain` records an outstanding false write until drain or terminal
cleanup, even when a partial send leaves fewer than 16 KiB queued. Auto-cork
flushes on a later microtask and cannot let a synchronous producer keep
appending while returning `true`. Explicit corks must eventually be uncorked
by the caller. A destroyed message never emits a later drain.

For HTTPS, the TLS socket carries this obligation from pending plaintext
through encrypted records on its raw TCP socket. A raw write can return
`true` for a partial tail below 16 KiB while HTTP still owes a drain from
its larger corked write. TLS arms the raw transport's notification and
forwards it only after both queues empty; HTTP waits for that obligation
to clear. Successful queued completions precede this drain. An immediate
send can notify drain before its deferred callback, as before.

The high-water mark is a flow-control threshold, not a hard memory cap. For
`N` concurrent producers that stop at the first false write, maximum encoded
write size `C`, and bounded HTTP header/framing overhead `F` per producer,
the logical pending-byte envelope is conservatively `N * (16384 + C + F)`.
If each producer additionally holds at most one in-flight request/body of
size `R`, include `N * R` in its application-owned storage. Declare these
limits together: unlimited requests, oversized writes, retained backing
buffers or ignoring false invalidate that envelope. Kernel buffers, read
arenas, object/callback overhead, temporary encoding/copy storage and the
reusable output arena are additional memory; RSS alone cannot measure the
write queues or establish that their owners were released.

For TLS application records, add 22 bytes per record of at most 16 KiB
plaintext (five-byte header, content type, sixteen-byte authentication tag).
For a bounded batch of plaintext `B`, this adds `22 * ceil(B / 16384)`;
separately account for handshake/certificate input and any key-update records.
The plaintext waiting for the handshake obeys the same producer limit;
unlimited pre-handshake writes still invalidate it.

The focused regression uses one 1 MiB data response at a time (three
sequential requests on a keep-alive connection), one independent probe, 4 KiB
writes and at most 256 bytes of response framing/header allowance. It checks
the data producer's pending bytes against `16384 + 4096 + 256`, exact body
bytes, false/drain transitions, completion counts, and empty queues after
production stops. Scripted syscall tests separately cover partial sends,
EAGAIN/EINTR, queued completions, nested corking, socket assignment and
terminal cleanup. A small compiled adapter retains a queued completion owner
under forced GC, separately from ordinary native HTTP allocation tests.

The HTTPS fixture uses two sequential 160 KiB uploads on one keep-alive
connection, 20 KiB writes, at most 1 KiB HTTP framing/header allowance and
one independent probe. It checks exact content and status, completions,
finish/close counts, progress, reuse and empty message/TLS/raw queues. Nona
keeps the one-chunk allowance above. Node 26.9.0's cork can accept an
oversized first chunk and return false on the next: the observed queue
was 41,074 bytes at a 16 KiB HWM. The shared oracle therefore checks Node
against `HWM + 2*C + F`, plus TLS record expansion, while retaining Nona's
stricter `HWM + C + F` assertion. These are declared fixture envelopes,
not universal memory caps. See the [verification record](issue-615-verification.md)
for the deterministic failure and pending hosted native/GC evidence.

Performance: the server parses request heads, copies bodies, folds header
names and writes responses with native helpers (`src/runtime/http-native.ts`);
a request creates its `IncomingMessage` and `ServerResponse` as base-class
objects (no `super()` chain), the `Date` header and keep-alive deadlines use
the event loop's time, and the response head of the common case is composed
from cached lines and sent with the body in one `write`. Measured against
Node.js 22.23 with `bench/http/run.sh` (Linux x64 in WSL2 on a 16-CPU
laptop-class machine, server and client pinned to different CPUs, five runs of
3 s per cell; the method and every table are in
[`PERFORMANCE.md`](../PERFORMANCE.md#http-server)): a keep-alive hello costs
about 30k instructions per request (88k before #403) and runs at ×1.3–1.6 of
Node's throughput with 32 or more connections (`wrk`: 63.6k against 46.5k
requests/s at 32, 67.6k against 42.7k at 256), JSON ×1.3–1.6, ten request
headers read and five set ×1.4–1.5, a new connection per request ×1.3–1.5, a
64 KiB response ×1.5–1.7, and a 16 KiB upload ×0.9–1.2. No case reaches the
×2 that #403 asks for on this machine; the kernel's `read`, `sendto` and
`epoll_wait` and the loopback are a share of every request that both runtimes
pay, and what remains in user space is spread over property reads and calls
with no routine above 15%. With a single connection every request is a round
trip between client and server CPUs and the two runtimes are within ×1.1–1.3.
The server's RSS is 18–26 MB against Node's 68–140 MB. The p99 latency at
saturation is 0.6–0.9 of Node's. Windows x64 has not been measured (no load
generator is available there). `bench/http/profile.sh CASE` counts a case's
instructions per request under QEMU.

Not supported: HTTP/2, `insecureHTTPParser`,
`maxHeadersCount`, Unix domain sockets (`socketPath`).

## `node:net`

| Export                                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createServer([options][, listener])`, `Server`   | `listen(port[, host][, backlog][, callback])` or `listen({port, host, backlog, ipv6Only})`, `close`, `address`, `getConnections`, `ref`, `unref`, `maxConnections`, `listening`. Without a host the server listens on `::` in dual-stack mode, or `0.0.0.0` when IPv6 is unavailable, like Node.js.                                                                                                                                                                              |
| `connect(...)`, `createConnection(...)`, `Socket` | `connect(port[, host][, listener])` or `connect({port, host, timeout, noDelay})`. Events `connect`, `ready`, `lookup`, `data`, `end`, `drain`, `timeout`, `error`, `close(hadError)`. `write`, `end`, `destroy`, `destroySoon`, `pause`, `resume`, `setEncoding`, `setTimeout`, `setNoDelay`, `setKeepAlive`, `ref`, `unref`, `address`, `remoteAddress`, `remotePort`, `remoteFamily`, `localAddress`, `localPort`, `bytesRead`, `bytesWritten`, `readyState`, `allowHalfOpen`. |
| `isIP`, `isIPv4`, `isIPv6`                        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Errors are `Error` objects with the Node.js `code`, `errno`, `syscall`,
`address` and `port`, and the same messages (`connect ECONNREFUSED
127.0.0.1:1`, `listen EADDRINUSE: address already in use 127.0.0.1:8080`).
Host names are resolved synchronously: `localhost` is `127.0.0.1`; reserved
`.invalid` names are rejected locally, as described under [DNS](#nodedns). On Linux the
module reads `/etc/hosts` and then asks the first `nameserver` of
`/etc/resolv.conf` (IPv4 `A` records over UDP); on Windows it calls
`getaddrinfo`. A failed lookup is `ENOTFOUND` with `syscall: 'getaddrinfo'`.
Not supported: IPC paths, `autoSelectFamily` (a host name connects
to its first IPv4 address).

## `node:tls`

A TLS 1.3 client ([RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)) written
for Nona in JavaScript over `node:net`, with the cryptography of
`nona:internal/tls-crypto`; no TLS library is linked into the executable
([#301](https://github.com/40oleg/nona/issues/301)). The module is built for
win32-x64 and linux-x64 only; macOS, the BSDs and arm64 are not supported yet.

| Export                                                                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connect(options[, callback])`, `connect(port[, host][, options][, callback])`                                               | Options: `host`, `port`, `servername` (SNI; none for IP addresses), `socket` (an existing `net.Socket` to secure), `ALPNProtocols`, `ca`, `rejectUnauthorized` (default `true`), `checkServerIdentity`, `timeout`, `allowHalfOpen`. Returns a `TLSSocket`.                                                                                                                                                                                                                            |
| `TLSSocket`                                                                                                                  | A `net.Socket`: events `connect`, `secureConnect`, `data`, `end`, `drain`, `timeout`, `error`, `close`; `write`, `end` (sends `close_notify`, then half-closes), `destroy`, `setTimeout`, `setNoDelay`, `setKeepAlive`, `ref`, `unref`, `address`, `remoteAddress`, `remotePort`. `authorized`, `authorizationError`, `alpnProtocol`, `encrypted`, `getPeerCertificate([detailed])`, `getProtocol()` (`'TLSv1.3'`), `getCipher()`, `getEphemeralKeyInfo()`, `exportKeyingMaterial()`. |
| `checkServerIdentity`, `getCiphers`, `createSecureContext`, `DEFAULT_MIN_VERSION`, `DEFAULT_MAX_VERSION`, `rootCertificates` | `rootCertificates` (on the default export, read on first use) lists the operating system's root certificates as PEM strings. `createServer` throws `ERR_METHOD_NOT_IMPLEMENTED`.                                                                                                                                                                                                                                                                                                      |

The client offers the cipher suites TLS_AES_128_GCM_SHA256,
TLS_AES_256_GCM_SHA384 and TLS_CHACHA20_POLY1305_SHA256, an X25519 key share
(P-256 after a HelloRetryRequest), and accepts ECDSA (P-256, P-384) and
RSA-PSS handshake signatures. It handles HelloRetryRequest, KeyUpdate and
`close_notify`, splits application data into 16 KiB records and ignores
session tickets. Failures are errors with Node-style codes (`ERR_SSL_…`,
`ERR_TLS_CERT_ALTNAME_INVALID`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, …), and
the client sends the matching alert.

The limitations of the client, and of the `https` module built on it, are
listed in [Security limitations](#security-limitations).

### Certificate verification

`nona:internal/x509` parses the server's X.509 certificates and verifies the
chain the way Node.js does through OpenSSL, with the same error codes and
messages:

- **Chain building**: issuers are looked up among the trust anchors first,
  then among the certificates the server sent (in any order; extra
  certificates are ignored), then among the operating system's intermediate
  CAs (Windows). Issuers are matched by name (case-insensitive, whitespace
  folded) and authority/subject key identifier. As in OpenSSL, the chain must
  end in a self-signed trust anchor.
- **Checks**, per certificate: unknown critical extensions; `basicConstraints`
  CA:TRUE for intermediate CAs and `pathLenConstraint`; the TLS server purpose
  (`extKeyUsage` must allow `serverAuth` when present, on CAs too; the leaf's
  `keyUsage` must allow `digitalSignature`, `keyEncipherment` or
  `keyAgreement`); RSA keys of at least 1024 bits; no MD5 or SHA-1 signatures
  below the anchor; signatures (RSA PKCS#1 v1.5 and RSA-PSS with SHA-256/384/512,
  ECDSA P-256/P-384); validity periods against the current time, anchor
  included; name constraints (DNS, IP, directory name and email subtrees).
  Like Node.js, the reported error is the last one OpenSSL would report.
- **Host name** (`tls.checkServerIdentity`, as in Node.js, RFC 6125): DNS
  subject alternative names with at most one wildcard in the left-most label
  (never `*.tld`, never in a Punycode label), IP address names for IP
  literals, and the subject CN only when the certificate has no DNS name.
  Non-ASCII host names are compared in Punycode. `options.checkServerIdentity`
  replaces the check.
- Error codes: `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, `UNABLE_TO_GET_ISSUER_CERT`,
  `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `DEPTH_ZERO_SELF_SIGNED_CERT`,
  `SELF_SIGNED_CERT_IN_CHAIN`, `CERT_HAS_EXPIRED`, `CERT_NOT_YET_VALID`,
  `CERT_SIGNATURE_FAILURE`, `INVALID_CA`, `INVALID_PURPOSE`,
  `PATH_LENGTH_EXCEEDED`, `ERR_TLS_CERT_ALTNAME_INVALID`, and `UNSPECIFIED`
  (for example "unhandled critical extension") where Node.js has no name
  either. With `rejectUnauthorized: false` the connection proceeds and
  `authorized`/`authorizationError` report the result.

**Trust anchors.** The `ca` option (PEM text or DER, alone or in an array)
replaces the defaults, as in Node.js. Otherwise the operating system's store
is read once, on first use:

- **Linux**: the first PEM bundle that exists among
  `/etc/ssl/certs/ca-certificates.crt`, `/etc/pki/tls/certs/ca-bundle.crt`,
  `/etc/ssl/ca-bundle.pem`,
  `/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem` and `/etc/ssl/cert.pem`,
  or the file named by `SSL_CERT_FILE`. Certificate directories
  (`SSL_CERT_DIR`) are not read.
- **Windows**: the certificates of the `ROOT` system store are the anchors,
  and those of the `CA` store help complete chains; they are enumerated
  through `crypt32.dll` (`CertOpenSystemStoreW`, `CertEnumCertificatesInStore`)
  with `nona:ffi` and verified by the same JavaScript code as on Linux.
  `CertGetCertificateChain` is not used, so Windows' automatic root update
  does not run: a root that Windows would download on demand is unknown
  until the store holds it. Distrusted certificates (the `Disallowed` store)
  are not consulted.

Node.js verifies against its bundled Mozilla roots by default, so a
certificate that chains to a root only one of the two stores holds is
accepted by one and refused by the other.

## `node:https`

`https`, `node:https` and `nona:https` run the HTTP/1.1 client of
[`node:http`](#nodehttp) over TLS sockets of [`node:tls`](#nodetls), with the
same requests, responses, keep-alive and errors. Only the client is
implemented. HTTPS URLs can use `https.request`, `https.get` or the
[global fetch subset](#global-fetch).

| Export                                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request(url[, options][, callback])`, `get(...)` | `url` is a string or an object with `href`/`hostname`. The default port is 443 and the default agent is `globalAgent`. The options are those of `http.request` plus the TLS options `ca`, `rejectUnauthorized`, `servername`, `checkServerIdentity`, `ALPNProtocols` and `maxVersion` (only `'TLSv1.3'`). `ciphers` and `minVersion` are accepted but have no effect; client certificates (`cert`, `key`, `pfx`) are not supported. |
| `Agent`, `globalAgent`                            | Pools TLS connections as `http.Agent` pools TCP ones: `keepAlive`, `maxSockets`, `maxFreeSockets`, `timeout`, `scheduling`. `globalAgent` keeps connections alive with a 5 s idle timeout. Pool keys include the TLS options, so requests with different `ca` or `rejectUnauthorized` never share a connection. `maxCachedSessions` is accepted; sessions are not resumed.                                                          |
| `createServer`, `Server`                          | Throw `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`: an https server is not implemented yet.                                                                                                                                                                                                                                                                                                                                                |

Certificate checks, trust anchors and host name checks are those of `node:tls`
(see [Certificate verification](#certificate-verification)). A failed check is
an `error` event on the request with the Node.js code, for example
`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`.

### HTTPS peer pinning

`crypto.X509Certificate` reads PEM or DER and exposes validity dates,
`fingerprint256` (SHA-256 of the complete leaf DER) and `checkIP` (IP SAN
matching). Parsing a certificate establishes no trust: it does not verify its
signature, its issuer, its current validity or ownership of the private key.
The application must bind its policy to the certificate of the live connection,
not just inspect a certificate file before making an unrelated request.

This executable client augments the existing identity check with an IP SAN and
certificate pin. Save it as `pin-client.mjs`, alongside separately provisioned
`lan-ca.pem` and `trusted-leaf.pem`. The latter supplies the expected pin; it
must come from a trusted provisioning channel, never from the response being
authenticated. Set `PIN_PORT` for a port other than 8443 and replace the example
loopback IP for a real deployment.

```js
import https from "node:https";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";

const expectedIP = "127.0.0.1";
const expectedPin = new X509Certificate(readFileSync("trusted-leaf.pem"))
    .fingerprint256;
const ca = readFileSync("lan-ca.pem");

function reject(code, reason) {
    const error = new Error(reason);
    error.code = code;
    error.reason = reason;
    return error;
}

function checkPinnedPeer(hostname, peer) {
    // Inspect the actual leaf supplied to this connection's identity callback.
    const cert = new X509Certificate(peer.raw);
    const now = Date.now();
    if (now < Date.parse(cert.validFrom) || now > Date.parse(cert.validTo)) {
        return reject(
            "ERR_TLS_PIN_VALIDITY",
            "peer certificate is outside its validity period",
        );
    }
    if (cert.checkIP(expectedIP) !== expectedIP) {
        return reject(
            "ERR_TLS_PIN_IP",
            "peer certificate does not contain the expected IP SAN",
        );
    }
    const identityError = tls.checkServerIdentity(hostname, peer);
    if (identityError) return identityError;
    if (cert.fingerprint256 !== expectedPin) {
        return reject(
            "ERR_TLS_PIN_SHA256",
            "peer certificate SHA-256 fingerprint does not match the pin",
        );
    }
    return undefined;
}

const request = https.get(
    {
        host: expectedIP,
        port: Number(process.env.PIN_PORT || "8443"),
        ca,
        rejectUnauthorized: true,
        checkServerIdentity: checkPinnedPeer,
        agent: false,
    },
    (response) => response.on("data", (chunk) => process.stdout.write(chunk)),
);
request.on("error", (error) => {
    console.error(error.code, error.reason || error.message);
    process.exitCode = 1;
});
```

For a local demonstration, copy `tests/fixtures/tls/ca.pem` to `lan-ca.pem` and
`tests/fixtures/tls/ec-cert.pem` to `trusted-leaf.pem`. From the repository root,
start this Node.js server in another terminal, then run `node pin-client.mjs`
(or compile the client with Nona and run it). Stop the server after the demo.
No certificate generation or external service is needed; these public test keys
are only for the demonstration.

```sh
node -e "const fs = require('node:fs'); require('node:https').createServer({ key: fs.readFileSync('tests/fixtures/tls/ec-key.pem'), cert: fs.readFileSync('tests/fixtures/tls/ec-cert.pem'), minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3' }, (req, res) => res.end('trusted body')).listen(8443, '127.0.0.1');"
```

The TLS client verifies the CA chain, signatures and validity before calling
`checkServerIdentity`, as in
[Node's callback contract](https://nodejs.org/api/tls.html#tlscheckserveridentityhostname-cert).
The callback replaces the default identity check, so the example explicitly
calls `tls.checkServerIdentity` to preserve it. Return `undefined` to accept or
an `Error` to reject. With `rejectUnauthorized: true`, a rejection destroys the
connection and delivers that error on the HTTPS request before any `response`
event or body data. Application errors retain their `code`, `reason` and
message. Chain failures such as `CERT_HAS_EXPIRED`, `SELF_SIGNED_CERT_IN_CHAIN`
or `CERT_SIGNATURE_FAILURE` skip the callback; read `error.message` when there
is no `reason`. A matching pin never overrides these failures. The explicit
validity check documents the application policy but normally cannot see an
expired peer because TLS has already rejected it.

An HTTPS keep-alive socket is authorized when its handshake completes, not on
each response. Nona's `https.Agent` separates pools by `checkServerIdentity`
function identity: distinct callbacks cannot borrow a socket authorized by
another callback, even when their source text is identical. Reusing the same
callback permits reuse without calling it again. Keep captured policy values
immutable; when rotating a pin or changing policy, create a new callback and
destroy the old Agent. For portable Node.js applications, use one Agent per
policy, with that callback in the Agent options, or use `agent: false` as above.
This does not recheck a certificate's dates on every response of an already
authorized socket.

[`tests/https-pinning.test.ts`](../tests/https-pinning.test.ts) runs the example
and native/Node controls against loopback TLS 1.3 servers using checked-in
certificates. It checks the callback's leaf DER against the live socket's DER,
successful body delivery, and zero response/body delivery for a different valid
certificate for the same IP, an expired peer with its expected IP and pin, a
valid wrong-IP peer with its own pin, an untrusted chain, a bad signature and
an identity mismatch. It also covers keep-alive policy isolation. This is a
transport trust contract only; manifest verification and package installation
remain the application's responsibility.

## Security limitations

Stated plainly, for the TLS client and the `https` module:

- **Only TLS 1.3.** There is no TLS 1.2 fallback: a server that supports only
  TLS 1.2 or older fails the connection with `ERR_SSL_UNSUPPORTED_PROTOCOL`, and
  `maxVersion` below `'TLSv1.3'` throws.
- **No revocation checks** (CRL, OCSP), no fetching of missing intermediate
  certificates (AIA), and certificate policies are not processed.
- **No session resumption and no 0-RTT data.** Client certificates are not
  supported: a `CertificateRequest` is answered with an empty certificate.
- **Not audited and not constant-time.** The cryptography is written in
  JavaScript and has not been audited. The AES, P-256/P-384 and RSA code does
  not run in constant time (X25519, Poly1305 and the tag checks do), so do not
  rely on it where local timing attacks matter.
- **Trust comes from the operating system**: the Linux bundle or the Windows
  ROOT store, not the Mozilla roots bundled with Node.js. `rejectUnauthorized: false`
  allows unauthorized peers; replacing `checkServerIdentity` replaces the identity
  check and must explicitly compose with it when adding pinning.
- **Client only.** `tls.createServer` and `https.createServer` throw. HTTPS
  fetch and `wss:` use the same client and certificate-verification rules.
- **Platforms.** win32-x64 and linux-x64 only.

## Soak test

The [`scripts/http-soak.mjs`](../scripts/http-soak.mjs) test runs a compiled
Nona HTTP server for hours under steady load and checks that it stays healthy
(#516). It compiles `bench/http/soak-server.mjs` (or runs it under Node.js if
set with `NONA_SOAK_SERVER`), applies steady load with 32 concurrent connections
(configurable with `NONA_SOAK_CONNECTIONS`), and samples memory, handles and
latency every minute (configurable). The routes exercise the server: small text
responses, JSON, 1 MB chunked bodies, echoed request bodies (POST), slow clients
that disconnect mid-response, keep-alive and close requests, and error routes:
a 404, and `/throw`, which throws from a queued microtask so that the process
`uncaughtException` listener answers with a 500. The load mix is: 35% text, 28% JSON, 5% big, 12% echo, 10% close,
4% slow, 3% missing (404), 3% throw (500); `NONA_SOAK_MIX=route=weight,...`
isolates a route.

The run completes when the load window expires, or crashes. A smoke mode
(`--smoke`) runs for 5 minutes; a full run is 180
minutes by default (configurable with `NONA_SOAK_MINUTES`). The warm-up is 10
minutes (1 with `--smoke`, customizable with `NONA_SOAK_WARMUP_MINUTES`); the
pass criteria compare the last 30 minutes of load against the first 30 minutes
after warm-up (or a quarter of the load window if shorter).

**Metrics sampled every minute:**

- RSS: resident set size (Linux `/proc`; from stats on other platforms) and
  the peak RSS from `process.resourceUsage()`
- Heap: used, total, external (from `process.memoryUsage()`). There are no GC
  statistics: Nona has no `node:v8` module and its `PerformanceObserver`
  records no `gc` entries, so collections are not counted.
- Open handles: sockets, file descriptors, active resources
- Throughput: requests per second
- Latency: p50, p99 (1%-wide histogram buckets from 1 µs to minutes)
- Errors: crashed, failed requests (other than deliberate 404/500), socket errors

RSS includes resident code, allocator retention and caches; it is not a live-heap
measurement. Heap and external-memory figures are reported separately using the
server runtime's own counters, without interpreting Nona counters as V8 GC
statistics. Unsupported counters remain `null`. Shared-runner timing and cache
noise can fail a short control's RSS/p99 criteria; the report retains that failure
without relaxing the budgets. Explicit `--smoke` mode treats only p99 as a
non-gating smoke observation, retaining its measured values and original criterion
verdict. RSS, correctness, crash, resource, complete-sample and route-coverage
criteria still gate smoke correctness. A short run without `--smoke` keeps p99
gating ([#642](https://github.com/40oleg/nona/issues/642)).

The quiescent baseline is sampled one second after readiness, before load.
After workers finish, their keep-alive agents are destroyed and the server settles
for eight seconds before the post-load sample. Both statistics requests briefly
occupy a socket/resource; the fixed handle slack below accounts for that sampling
overhead. Available counters are compared individually; no supported handle
counter means the handle criterion cannot pass.

**Pass criteria:**

- No crash or early exit
- No failed requests (deliberate 404/500 and aborted slow clients excluded)
- RSS growth after warm-up < 10%
- Handles return to the baseline within slack (2 extra sockets, 4 fds, 2
  resources)
- p99 latency in the last 30 min ≤ 1.2 times the first 30 min after warm-up,
  with no additive allowance
- Complete load duration, at least two nonempty samples per comparison window
  and at least the configured number of samples covering each window; every
  configured route must have a successful request

Load snapshots identify each observation as `complete` or `terminal-partial`.
The deadline can clip the last sampling interval; that partial snapshot stays
in the raw report with all requests, deliberate aborts and failures, but is
excluded from RSS and latency comparisons regardless of whether it has latency
observations. The last complete comparison window ends at the preceding complete
boundary, recorded as `summary.comparisonEndSeconds`; its coverage must still
reach the actual load end within the existing sampling tolerance. Sample-count
minimums and performance limits are unchanged; explicit interval boundaries must
be contiguous. Empty complete comparison intervals, missing snapshots, gaps,
early exits and crashes fail. Older evidence
without the new marker remains eligible only for genuinely complete intervals;
old reports did not record the new metadata
([#640](https://github.com/40oleg/nona/issues/640)).

The test writes `soak-report/http-soak.{json,md}` (pass/fail, raw samples, all
failures and their reasons); the server executable is built into
`bench/results/`. When the server crashes, failed requests of the last 2
seconds before its exit are listed separately as consequences of the crash and
do not count as failed requests. The crash itself always fails the run. Startup,
build and catchable interruption failures also write failure receipts with the
original error/code, child logs and any partial samples. In-progress reports are
explicitly incomplete until final criteria have been evaluated.

Premature response aborts, errors and closes settle each request once as a
failure; `/slow` counts as a deliberate successful abort only after the client
has received its configured byte threshold. An interrupted statistics response
returns no statistics. This lets workers drain and child cleanup finish before
the final JSON/Markdown criteria are written, retaining the server's original
exit code (including an unexpected zero) and stderr. A failed configured run
returns a nonzero driver status ([#636](https://github.com/40oleg/nona/issues/636)).

`summary.pass` describes only the configured run. `summary.acceptancePass` also
requires a native server with a known measured source commit and image hash,
at least 180 minutes, the 10-minute warm-up, 30-minute comparison windows,
sampling at least once per minute and successful coverage of all eight routes.
A short Node control, smoke, incomplete run or workload excluding `/big` cannot
satisfy native three-hour acceptance.

For explicit smoke, `summary.originalPass` records the verdict of all original
criteria, including p99, while `summary.pass` and the driver exit status describe
smoke correctness. The p99 criterion keeps its actual `pass` value and is marked
`gating: false` with an observation in JSON, Markdown and console output. Native
three-hour acceptance still requires the strict p99 20% ratio with no additive
allowance, RSS growth below 10%, all eight routes and the existing provenance.

The pinned legacy driver used by `scripts/http-soak-check.mjs` keeps its original
JSON, Markdown, process exits and events. The wrapper records a separate
`verification.json` smoke correctness decision for its exact five-minute,
`big=1`, one-connection smoke. An original exit 1 qualifies only for a proven
sole p99 failure after validating the final reports, full criterion output,
completion receipt and original JavaScript/process exits. Missing, malformed or
contradictory evidence, unknown or duplicate criteria, other failures, exceptions
and incomplete execution fail. Final native-child cleanup remains in force.
This policy does not change historical failed reports or demonstrate a native
performance improvement; mandatory three-hour native acceptance remains pending.

For completed legacy smoke, the wrapper classifies only exact Node
`TimeoutNegativeWarning` timer-clamp blocks whose PID matches `harness.spawn`.
The delay must be a canonical finite negative number; Node clamps it to 1 ms
([Node 26.9.0 timers](https://nodejs.org/download/release/v26.9.0/docs/api/timers.html#settimeoutcallback-delay-args)).
The pinned sampling loop can cross its next deadline between its clock check and
sleep calculation. Parsed warnings appear as `correctnessSmoke.warningObservations`
in the separate decision, with their name, PID, delay and clamped delay. Raw stderr
bytes, reports and original exits remain intact. Empty stderr retains its existing
behavior; unknown, malformed, mixed or trailing diagnostics and missing or wrong
warning PIDs fail. Recognized warnings still require every completion, exit,
exception-ledger, request, memory, resource, coverage, p99-observation and cleanup
check to succeed. Historical failed runs keep their original status
([#644](https://github.com/40oleg/nona/issues/644)).

### Running locally

On the owner's PC, run only the cheap Node decision/source checks below, with
test concurrency 1 and inherited below-normal priority. Native compilation,
HTTP control integration and all load/soak runs belong on GitHub-hosted runners.
The following load commands are for hosted runners or other explicitly permitted
development machines:

```sh
npm run build
npm run soak:http -- --smoke                              # 5 minutes
npm run soak:http                                          # 3 hours
NONA_SOAK_MINUTES=30 npm run soak:http                     # 30 minutes
NONA_SOAK_CONNECTIONS=256 npm run soak:http -- --smoke    # 256 connections
NONA_SOAK_MIX=json=1 npm run soak:http -- --smoke          # JSON only
```

The server is built for the host platform (win32-x64 or linux-x64).
`NONA_SOAK_SERVER` selects another server instead: a prebuilt executable, or a
`.mjs` file, which runs under Node.js as the reference (oracle) for the
figures:

```sh
NONA_SOAK_SERVER=bench/http/soak-server.mjs npm run soak:http -- --smoke
```

Reports identify `server.kind` (`node` or `native`), absolute server/source paths,
SHA-256 hashes of the source or native image, Node executable/runtime identity,
checkout commit/dirty state and machine details. Node controls have no native
target. A prebuilt external image's source commit is unknown unless supplied as
`NONA_SOAK_SOURCE_COMMIT`; that assertion is explicitly labelled unverified and
does not qualify the external image for native acceptance.
The built-in build records the measured checkout commit, workload source hash
and compiler entry-point hash. A custom duration must exceed its warm-up: setting
`NONA_SOAK_MINUTES=5` alone is invalid with the default 10-minute warm-up; use
`--smoke` instead.

Cheap checks (no server, native compiler or load):

```sh
node --test --test-concurrency=1 scripts/http-soak.test.mjs scripts/http-soak-completion.test.mjs scripts/http-soak-smoke-policy.test.mjs
```

The separate `http-soak-control.yml` workflow runs these checks and short real
Node controls/failure fixtures on GitHub-hosted Windows and Linux for relevant
PR changes, including draft PRs. It checks out the exact PR head, uses read-only
permissions and cancels obsolete runs per PR. JSON/Markdown reports and driver
logs are retained for 30 days even on failure. The end-to-end fixture suite
skips outside GitHub-hosted Actions; it does not compile Nona or establish native
acceptance. Run its hosted entry point with:

```sh
node --test --test-concurrency=1 scripts/http-soak-hosted.test.mjs
```

### Latest result

**The compiled Nona server has not passed the smoke run yet.** On win32-x64
(Windows 11, i7-13620H, commit 4d75a9d9, 2026-10-27) the test finds two
defects, both in the 1 MiB chunked `/big` route:

- [#601](https://github.com/40oleg/nona/issues/601): after a chunked response
  larger than about 320 KiB, the next request on the same keep-alive connection
  is never answered. With the default mix all 32 load connections stall within
  seconds and every later request on them times out.
- [#602](https://github.com/40oleg/nona/issues/602): with 32 connections on
  `/big` (`NONA_SOAK_MIX=big=1`) the server exits with an access violation
  (`0xc0000005`) about 5 seconds into the load.

Without `/big`
(`NONA_SOAK_MIX=text=1,json=1,echo=1,close=1,missing=1,throw=1`, and
separately `slow=1,text=3`) short runs with 32 connections have no crash, no
failed requests, and sockets back to the baseline; the first mix ran at about
11,000 req/s with a p99 of 7 ms and an RSS of 23 MB. These runs were 30
seconds long, so they say nothing yet about leaks or slowdown over hours.

No full native three-hour baseline is retained. The first full-mix hosted run
still waits for #601, #602 and #615; the infrastructure follow-up remains
Part of #516. New Windows/Linux control workflow evidence is pending publication
and hosted execution by the parent harness.

**Oracle baseline (Node.js server, not Nona):** a 5-minute smoke run of
`NONA_SOAK_SERVER=bench/http/soak-server.mjs` on the same machine, 32
connections: 1,005,647 requests at 3,349.7 req/s, RSS 51.3 MB at the baseline
and 93.4 MB at the end (2.4% growth after warm-up), p99 latency 15.55 ms in the
first minute after warm-up and 14.65 ms in the last minute, handles back to the
baseline. This historical control used the former p99 allowance; it is not
native acceptance or validation of the revised infrastructure.

### Workflow

A GitHub Actions workflow (`.github/workflows/http-soak.yml`) runs the soak test
on demand (`workflow_dispatch`):

```
gh workflow run http-soak.yml -f minutes=180 -f connections=32
```

Inputs: `minutes` (duration, default 180), `connections` (optional). The workflow
runs on `ubuntu-latest` with a job timeout of `minutes` + 30 (210 minutes by
default; GitHub-hosted runners stop any job at 360 minutes, so `minutes` can be
at most 330), uploads the report artifact (the two report files), and appends
the Markdown summary to the job summary.

## Event loop

Sockets are non-blocking. While any socket or server is open, the event loop
waits for readiness with `poll` (Linux) or `WSAPoll` (Windows) instead of
sleeping until the next timer, so socket callbacks and timers interleave as in
Node.js. Open servers and sockets keep the program running; `unref()` releases
them, and free keep-alive sockets of an agent are unreferenced. Socket
inactivity timeouts (`setTimeout`) do not keep the program alive, and they
fire in timer order: a timer set before `socket.setTimeout` with the same
delay runs first, as in Node.js. The poller discards a queued inactivity timeout
if the socket's deadline is renewed or the timeout is disabled before delivery.
Events that Node.js defers with `process.nextTick` are deferred with microtasks.

## Supporting modules

| Module                | Contents                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node:events`         | `EventEmitter` (`on`, `once`, `off`, `prependListener`, `prependOnceListener`, `emit`, `removeAllListeners`, `listeners`, `rawListeners`, `listenerCount`, `eventNames`, `setMaxListeners`, the `newListener`/`removeListener` events, `error` without listeners throws), `once(emitter, name)` returning a promise, `errorMonitor`, `defaultMaxListeners`. The default export is `EventEmitter`. |
| `node:buffer`         | The global `Buffer`, `Blob` and `File`; see [binary data](host-apis.md#buffer-and-binary-data).                                                                                                                                                                                                                                                                                                   |
| `node:string_decoder` | `StringDecoder` with `write` and `end`; multi-byte characters split across chunks are kept for the next chunk.                                                                                                                                                                                                                                                                                    |

Request and response bodies, and socket data, are `Buffer`s.
