# Compatibility and limitations

HTTP/1.1 servers enforce `headersTimeout` and `requestTimeout`, with independent zero disabling, keep-alive reception resets and `clientError` ownership. See [server receive deadlines](/reference/network#server-receive-deadlines).

Global `fetch` is available without networking imports on Windows x64 and Linux x64 in scripts, CommonJS and ES modules. It supports JSON/binary uploads, redirects, cancellation and incremental response streams with 16 KiB byte queues. Consume or cancel every response body, including 401 responses; the application controls reauthentication. See the [Fetch subset and ownership guarantees](/reference/network#global-fetch).

Global `WebSocket` is available on Windows x64 and Linux x64. It links on demand, uses TLS 1.3 with certificate and hostname verification for `wss:`, and applies fixed message, queue and timeout limits. See [WebSocket compatibility and limits](/reference/network#global-websocket).

## Scope

Nona targets the normative ECMA-262 11th edition (June 2020) language and built-ins, for scripts and ES modules. ECMA-402 internationalization, browser APIs and Node.js APIs are separate specifications; Nona provides only the host APIs listed in the [Reference](/reference/modules). The completion contract is kept in [`docs/es2020-contract.md`](https://github.com/40oleg/nona/blob/main/docs/es2020-contract.md). Nona's own `Intl` (ECMA-402) knows only the `en`/`en-US` locale; other locales fall back to it, and the time zone is UTC.

A release is described as "ES2020 with documented exceptions", never as fully conformant ES2020.

## `eval` and `Function`

Nona compiles ahead of time, so `eval` and the dynamic function constructors need their source text at compile time:

- **Compiled ahead of time:** a string literal, a concatenation of literals, or a variable that is only ever assigned such constants (the value is compared at run time). Direct `eval` sees the caller's scope, `this`, `arguments`, `new.target` and `super`; indirect forms (`(0, eval)(…)`, `globalThis.eval(…)`, `eval?.(…)`) run in the global scope. `Function`, `GeneratorFunction`, `AsyncFunction` and `AsyncGeneratorFunction` calls whose arguments are all literals are compiled with CreateDynamicFunction semantics.
- **Not supported:** source computed at run time, spread arguments to `eval` and `$262.evalScript`. These throw:

```text
EvalError: Nona compiles ahead of time: eval and Function need source text known at compile time
```

This is a permanent, documented exception ([#11](https://github.com/40oleg/nona/issues/11), [ES2020 contract](https://github.com/40oleg/nona/blob/main/docs/es2020-contract.md)): generated executables contain no interpreter or compiler.

## Differences from Node.js

| Area                                  | Nona                                                                                                                                                | Node.js                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `process.argv`                        | `[execPath, ...arguments]`: `argv[1]` is the first argument                                                                                         | `[node, script, ...arguments]`                                                 |
| `process`                             | Common metadata, environment mutation, clocks/ticks, standard I/O, lifecycle/warnings, CPU/resources and native process control (all eight targets) | Signal handlers, IPC, V8 heap reports, full async streams and terminal control |
| Timer ids                             | Numbers                                                                                                                                             | `Timeout` objects                                                              |
| `readFileSync(path)`                  | Returns a `Uint8Array` (without an encoding)                                                                                                        | Returns a `Buffer`                                                             |
| Encodings                             | `utf8` (fs); UTF-8, UTF-16LE, Latin-1, ASCII, hex, base64/base64url (Buffer) only                                                                   | Many                                                                           |
| Error messages on Windows             | Contain the path as given                                                                                                                           | Contain the absolute path                                                      |
| Modules                               | `nona:*`, the `node:*` modules listed in [Built-in modules](/reference/modules), files and npm packages resolved at build time                      | Everything in `node:*` and npm packages, resolved at run time                  |
| `require`                             | CommonJS modules, with literal specifiers known at build time ([npm packages](/reference/npm))                                                      | Any specifier at run time                                                      |
| `console.log` without standard output | Output is dropped                                                                                                                                   | Output is dropped or an error is raised                                        |

## Performance

- Arrays, objects and `Map`/`Set` use dense and hashed storage with shapes and inline caches, but calls, closures and allocation still run several times slower than in V8; [Performance](/guide/performance) lists the slow spots.
- The RegExp engine is a backtracking VM written in JavaScript. A pattern without backreferences or lookarounds that backtracks excessively (outside the `u` flag) is finished by a linear-time engine instead. For eligible patterns such as `/took (\d+)ms/g`, `exec` uses a specialized search without intermediate capture-bound arrays ([eligibility and ownership](https://github.com/40oleg/nona/blob/main/docs/runtime-memory.md#regexp-capture-result-ownership)).
- On Windows timers wake up on the system tick (typically 15.6 ms).
- There is no JIT: code is compiled once, ahead of time, without profile-guided optimisation.

## Linked runtime parts

Every executable contains the runtime, but its large optional parts are linked only when the program can reach them. The compiler decides from the text of every source it compiles — the program, its modules and compile-time `eval`/`Function` sources:

| Part                                        | Size         | Linked when a source contains                                                                                                            |
| ------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| RegExp engine                               | about 1 MB   | a RegExp literal, or the name `RegExp`, `match`, `matchAll` or `search` (as a free identifier, a property name or a property-key string) |
| Unicode property tables for `\p{…}`/`\P{…}` | about 2 MB   | `\p{` or `\P{` in a RegExp literal or a string together with the engine (a pattern may be built at run time)                             |
| Unicode normalization tables                | about 0.7 MB | the name `normalize` or `localeCompare`                                                                                                  |

A name selects a part when it is a free identifier (a local variable, parameter or import with that name selects nothing), a property name (`s.normalize()`), or a string in a key position (`s["normalize"]`, `"x" in o`, `Reflect.get(o, "x")`, a module specifier). An ordinary string such as `console.log("normalize")` or a local named `small` selects nothing. If the program reads properties with keys the compiler cannot know (`o[name]`), every string that exactly equals a name counts as well. Inside `with` and in functions with a sloppy direct `eval`, every identifier counts. A property name selects its part whatever the receiver is, and the code of the built-in modules you import counts like your own. Keys built at run time (`"nor" + "malize"`) are invisible: use `--link` or `--full-runtime` ([#438](https://github.com/40oleg/nona/issues/438)).

`split`, `replace` and `replaceAll` with string arguments do not need the RegExp engine.

Built-in libraries written in JavaScript that only install globals or methods (about 0.7 MB together) are linked the same way, when a source contains one of their names:

| Part                                                                                                                                                                   | Names                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Proxy`                                                                                                                                                                | `Proxy`                                                                                                                                       |
| `TextEncoder`, `TextDecoder`                                                                                                                                           | `TextEncoder`, `TextDecoder` (also linked with `process`)                                                                                     |
| `process`                                                                                                                                                              | `process`                                                                                                                                     |
| Timers, the event loop, `queueMicrotask` and `performance`                                                                                                             | `setTimeout`, `setInterval`, `setImmediate`, `clearTimeout`, `clearInterval`, `clearImmediate`, `queueMicrotask`, `performance`, `globalThis` |
| `.at()`, `findLast`, `findLastIndex`, `Object.hasOwn`, `Object.groupBy`, `Map.groupBy`, `AggregateError`, `Promise.any`, `toSorted`, `toReversed`, `toSpliced`, `with` | `at`, `findLast`, `findLastIndex`, `hasOwn`, `groupBy`, `AggregateError`, `any`, `unscopables`                                                |
| `String.prototype.isWellFormed` and `toWellFormed`                                                                                                                     | `isWellFormed`, `toWellFormed`                                                                                                                |
| `RegExp.escape`                                                                                                                                                        | `escape`                                                                                                                                      |
| Iterator helpers (`Iterator`, `Iterator.from`, `map`, `take`, `drop`, `flatMap`, `toArray`, …)                                                                         | `Iterator`, `toArray`, `take`, `drop`, `flatMap`                                                                                              |
| Annex B `escape`, `unescape`, `substr`, `setYear`, `toGMTString`, `RegExp.prototype.compile` and the HTML methods of strings (`anchor`, `big`, `link`, …)              | the same names                                                                                                                                |
| Stable merge `Array.prototype.sort`                                                                                                                                    | `sort`                                                                                                                                        |
| Intl (en/en-US only, [docs/intl.md](https://github.com/40oleg/nona/blob/main/docs/intl.md))                                                                            | `Intl`, `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, `localeCompare`                                                         |
| `Object.freeze`, `seal`, `isFrozen`, `isSealed` through Proxy traps (otherwise native versions for ordinary objects)                                                   | the same names                                                                                                                                |
| `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`                                                                                         | the same names                                                                                                                                |
| Binary data methods of `ArrayBuffer`, `SharedArrayBuffer`, `DataView` and the typed arrays (`slice`, `subarray`, `sort`, …)                                            | their constructor names, `Atomics`, `TypedArray` (also linked with `process`, `Buffer` and `TextEncoder`)                                     |
| RegExp and String protocol methods (`Symbol.replace`, `String.prototype.match`, `matchAll`, `search`, `replaceAll`, …)                                                 | with the RegExp engine, or `replaceAll`                                                                                                       |

A program that calls `Object.getOwnPropertyNames`, `Object.getOwnPropertyDescriptors` or `Reflect.ownKeys` links all of them, since it could list the built-ins ([#84](https://github.com/40oleg/nona/issues/84)). A hello world is about 1.1 MB; with every part it is 7 MB.

Helpers that only some syntax needs are linked when the compiled program calls them, not by name: `with` statements, literal `eval`, class fields and private names, and ES modules with `import()` and `import.meta` ([#278](https://github.com/40oleg/nona/issues/278)).

A program can still reach an omitted part through a name computed at run time, for example `globalThis['Reg' + 'Exp']`. For the RegExp engine and the Unicode tables such a call throws an `Error` whose message names the missing part; an omitted global or method is simply absent. Compile with `--link part,...` to add the parts such a program needs, or with `--full-runtime` (or the `link` and `fullRuntime` options of [`compile()`](/reference/api)) to link everything ([#62](https://github.com/40oleg/nona/issues/62)). `--print-link` lists what was linked and which name selected each part ([#182](https://github.com/40oleg/nona/issues/182)).

Named imports of built-in modules are pruned before the parts are chosen: `import { existsSync } from "node:fs"` keeps only the code of `fs` that `existsSync` reaches, so it does not link the RegExp engine, the Unicode tables or timers (1,808,896 bytes instead of 5,017,088 on win32-x64). A namespace or default import, `import()`, `require` and `process.getBuiltinModule` keep the whole module ([design and limits](https://github.com/40oleg/nona/blob/main/docs/builtin-module-pruning.md), [#440](https://github.com/40oleg/nona/issues/440)).

## Realms

`$262.createRealm` is supported for Test262. Functions, classes and eval code created with literal source through another realm's `Function`, `eval` or dynamic function constructors run in that realm, and default prototypes and constructor errors come from the realm ECMA-262 names ([#7](https://github.com/40oleg/nona/issues/7), [#176](https://github.com/40oleg/nona/issues/176)).

## Platforms

- `process` and `node:fs` are available on all eight targets; HTTP, TCP, and the TLS 1.3 client and https client (`node:http`, `node:net`, `node:tls`, `node:https`) on win32-x64 and linux-x64 (macOS, the BSDs and arm64 are not supported yet for networking).
- Windows executables use OS DLLs (including NTDLL for parent process metadata) and declared FFI imports; POSIX executables use native OS services.
- FFI calls DLLs on Windows and shared libraries (`.so`, `.dylib`) on Linux and macOS, with portable declarations keyed by OS; BSD targets have raw system calls only. Raw system calls use the kernel numbers of the selected Linux, Darwin or BSD target. Details: [Native platforms](/reference/native-platforms).

## Buffer

Global `Buffer`, `Blob` and `File`, and `node:buffer` / `buffer` / `nona:buffer` imports are available on every native target. Buffer supports standard byte encodings, shared slices, copying, searching and numeric access. Blob/File support immutable data and metadata. Blob byte/text streams and object URL registration/resolution are available; see [the API contract and limitations](/reference/host-apis#buffer-and-binary-data).
