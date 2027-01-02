# Nona

**Nona is an ahead-of-time compiler that turns JavaScript (ES2020, with documented exceptions) into small standalone native executables for Windows, Linux, macOS, FreeBSD and OpenBSD.**

[Documentation](https://nona-friends.github.io/nona/) · [Playground](https://nona-friends.github.io/nona/playground) · [Releases](https://github.com/nona-friends/nona/releases) · [Русская версия](README.ru.md) · [Language support](https://nona-friends.github.io/nona/guide/language-support) · [Performance](PERFORMANCE.md) · [Changelog](CHANGELOG.md) · [All docs](docs/README.md)

```sh
$ nona build hello.js -o hello
$ ./hello
Hello, from Nona!
```

The executable contains your program's machine code and Nona's runtime, and nothing else. It does not embed Node.js, V8 or an interpreter, and building it needs no C/C++ toolchain or LLVM.

> **Status:** version `0.39.0`, experimental. The last full Test262 audit (v0.8.0; later releases have not repeated it) passed on the pinned suite (ES2020 features and the supported later ones, such as ES2022 class elements) passes **22436/22492** language, **15868/15933** built-in, **268/268** Atomics and **996/1016** Annex B tests on Windows x64. Every remaining failure is classified on the [status page](https://nona-friends.github.io/nona/guide/status). Nona is not a drop-in replacement for Node.js and has not had a security audit.

## Why Nona

- **Small and fast to start.** In the v0.39.0 Linux x64 measurement (2026-12-21), hello world is 1.23 MiB, starts in 0.437 ms and uses 1.28 MiB peak RSS. Node.js took 18.3 ms and used 47.6 MiB. Deno took 13.0 ms and Bun took 2.08 ms. Only reachable runtime parts are linked, including the RegExp engine, Unicode tables and built-in modules ([pruning](docs/builtin-module-pruning.md), [filesystem dependencies](docs/fs-path-dependencies.md)). [Measurement](PERFORMANCE.md#current-release-v0390-against-nodejs-deno-and-bun).
- **No dependencies at run time.** Windows executables import system DLLs required by their selected services. Default Linux/BSD output uses direct kernel calls without libc; macOS may use the system dyld and libSystem. Explicit shared-library FFI adds loader/library dependencies.
- **Eight targets from any host.** Cross-compile with `--target`; one Linux binary per CPU runs on Mint, Ubuntu, Debian, Fedora and Alpine.
- **Self-hosting.** The compiler compiles itself. The released `nona` is a native executable built by Nona, with no Node.js inside. On Windows and Linux x64 it rebuilds itself into a byte-identical second stage ([bootstrap](docs/self-hosting.md)).
- **Real programs.** Besides the language and its standard library: `process`, `fs`, `path`, `Buffer`, events, streams, timers, HTTP servers and clients, TCP sockets and FFI (DLLs on Windows, shared libraries on Linux and macOS).

## Install

Download the build for your system from the [latest release](https://github.com/nona-friends/nona/releases/latest), extract it and run `nona --help` (`./nona --help` on Linux, macOS and BSD). The archive contains the executable (`nona.exe` on Windows, `nona` elsewhere), `LICENSE`, `VERSION`, `README.txt` and `THIRD_PARTY_NOTICES.md`; nothing else needs to be installed. In the archive names below, `<version>` is the release version.

| OS                          | Release build                                                            | Target name                  | Output format |
| --------------------------- | ------------------------------------------------------------------------ | ---------------------------- | ------------- |
| Windows x64 / ARM64         | `nona-<version>-win32-x64.zip`, `nona-<version>-win32-arm64.zip`         | `win32-x64`, `win32-arm64`   | PE32+         |
| Linux x64 / ARM64           | `nona-<version>-linux-x64.tar.gz`, `nona-<version>-linux-arm64.tar.gz`   | `linux-x64`, `linux-arm64`   | ELF64         |
| macOS Intel / Apple Silicon | `nona-<version>-darwin-x64.tar.gz`, `nona-<version>-darwin-arm64.tar.gz` | `darwin-x64`, `darwin-arm64` | Mach-O64      |
| FreeBSD / OpenBSD x64       | `nona-<version>-freebsd-x64.tar.gz`, `nona-<version>-openbsd-x64.tar.gz` | `freebsd-x64`, `openbsd-x64` | ELF64         |

On POSIX systems, run `chmod +x nona` if your archive tool drops the permission. The [browser playground](https://nona-friends.github.io/nona/playground) compiles and downloads programs for all eight targets without installing anything.

To build from source instead, you need Node.js 26 or newer and npm:

```sh
git clone https://github.com/40oleg/nona.git
cd nona
npm ci
npm run build
node dist/cli.js --help
```

## Quick start

```js
// hello.js
function greet(name) {
    return `Hello, ${name}!`;
}

setTimeout(() => console.log(greet("from Nona")), 10);
```

```sh
nona build hello.js -o hello.exe                        # for the host system
nona build hello.js -o hello --target linux-x64         # cross-compile for Linux
nona build hello.js -o hello --target darwin-arm64      # cross-compile for Apple Silicon
```

A small HTTP server:

```js
// server.mjs
import http from "nona:http";

http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ path: req.url, time: Date.now() }));
}).listen(8080, () => console.log("listening on http://localhost:8080"));
```

```sh
nona build server.mjs -o server
```

Command line:

```text
nona build <input.js|package directory> -o <output> [--target <target>] [--module]
           [--conditions name]... [--full-runtime] [--link part,...] [--print-link]
           [--cache-stats] [--cache-cleanup]
           [--call-stats] [--coverage dir] [--gc-profile path] [--print-asm]
           [--subsystem console|windows] [--icon app.ico] [--manifest app.manifest]
           [--version-info version.json]
nona --help | --version
```

`--gc-profile path` records opt-in native collection, allocation-kind, survival,
storage and allocation-latency diagnostics for the
[offline GC profile reporter](docs/gc-profiling.md).
The [hosted GC comparison](docs/gc-profile-bench-2026-12-16.md) reproduces paired
off/on overhead and prechange disabled-size checks; measured results are pending.

`.mjs` inputs (or `--module`) are compiled as ES modules, together with the modules they import. A CommonJS input is compiled with everything it `require`s, and a package directory builds its `"bin"` command or `"main"` module. `--full-runtime` links every runtime part instead of only the reachable ones; `--link part,...` adds single parts and `--print-link` shows what was linked and why. `--print-asm` prints the x86-64 assembly generated for the program's own functions (`-o` may then be omitted). The [CLI reference](https://nona-friends.github.io/nona/reference/cli) describes every option, and the `examples` directory has more programs, including a [matrix calculator](docs/matrix-calculator.md).

The output cannot replace any file successfully read for compilation or package resolution, including imported or required sources, JSON modules, `package.json` files and explicit icon, manifest or version information files. Canonical paths and hard-link identity protect aliases too; a refused build preserves the existing files and removes temporary output.

## What is supported

**Language: ES2020.** Classes and `super`, generators, async functions and async generators, `for await`, destructuring, spread, optional chaining, `??`, BigInt, Symbols, iterators, proper tail calls, sloppy-mode `with` and Annex B web-compatibility semantics. ES modules with cycles, live bindings, `import.meta` and dynamic `import()` of modules known at compile time. Later additions that are supported: resizable ArrayBuffer and growable SharedArrayBuffer (ES2024), class fields, private methods and static blocks and top-level `await` in ES modules (ES2022), the RegExp `d` flag with match indices (ES2022), numeric separators, logical assignment, `Promise.any`/`AggregateError`, `Promise.try`, `Promise.withResolvers`, iterator helpers (`Iterator`, `Iterator.from`, `map`/`filter`/`take`/`drop`/`flatMap`/`toArray`, …), `Array.fromAsync`, `.at()`, `findLast`/`findLastIndex`, TypedArray `toSorted`/`toReversed`/`with` (ES2023), `Object.hasOwn`, `Object.groupBy`/`Map.groupBy`, `String.prototype.replaceAll`, `String.prototype.isWellFormed`/`toWellFormed` (ES2024), Error `cause`, symbols as WeakMap keys and WeakSet values (ES2023), `WeakRef`, `FinalizationRegistry`, the RegExp `v` flag (ES2024), duplicate named capture groups in different alternatives, `RegExp.escape` (ES2025), RegExp pattern modifiers (`(?i:…)`, ES2025), the ES2025 Set methods (`union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`), and the ES2023 change-by-copy array methods `toSorted`, `toReversed`, `toSpliced` and `with`, and half-precision floats (`Float16Array`, `Math.f16round`, `DataView` `getFloat16`/`setFloat16`).

**Standard library: ES2020.** Object, Function, Array, String, Number, Math, Date, JSON, RegExp (named groups, lookbehind, `s`, `u` and `v` flags, Unicode property escapes, properties of strings), Map, Set, WeakMap, WeakSet, ArrayBuffer, DataView and all typed arrays, SharedArrayBuffer and Atomics (with worker agents), Proxy, Reflect, and Promise.

Capturing `RegExp.exec` specializes patterns such as `/took (\d+)ms/g`, avoiding intermediate capture-bound arrays. Other patterns use the general matcher. See [eligibility and result ownership](docs/runtime-memory.md#regexp-capture-result-ownership); hosted performance measurements are pending.

**`eval` and `Function`** work when their source text is known at compile time: a string literal, a concatenation of literals, or a variable only ever given such constants. That source is compiled ahead of time with full direct and indirect `eval` semantics. Source computed at run time throws `EvalError`; this is the one deliberate exception ([contract](docs/es2020-contract.md)).

**Node.js-compatible APIs.** These are written for Nona, not taken from Node.js, and cover the subsets described in the linked pages. HTTP, HTTPS and TCP producers should stop on a false `write()` and resume on `drain`, with terminal error/close handling; see the [buffering limits](docs/network.md#write-backpressure).

HTTP servers enforce configurable header and request reception deadlines;
see [timeout timing and error ownership](docs/network.md#server-receive-deadlines).

HTTPS applications can inspect the live peer with `X509Certificate` and add
IP SAN and SHA-256 certificate pinning while preserving TLS verification; see
the [pinning example and trust contract](docs/network.md#https-peer-pinning).

On all eight native targets, `node:crypto` can generate [AES and HMAC keys](docs/host-apis.md#secret-keys)
and [RSA, P-256, P-384 and Ed25519 key pairs](docs/host-apis.md#asymmetric-keys).
A derived public key keeps only public data. The collector reclaims unused
key buffers without guaranteeing secure erasure. See
[key lifetime and Node.js limits](docs/host-apis.md#key-lifetime-and-compatibility).

| Module or global                                                                                                | What it covers                                                                                                                                                                                                                                                     | Docs                                                         |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `process`, `node:process`                                                                                       | `argv`, `env`, `cwd`/`chdir`, `exit`, `nextTick`, standard I/O streams, `hrtime`, `cpuUsage`, `memoryUsage`, signals, `kill`, `abort`, `execve` (POSIX), `title`, credentials and groups, diagnostic reports, `getBuiltinModule`, `loadEnvFile`; all eight targets | [process](docs/process.md)                                   |
| timers                                                                                                          | `setTimeout`, `setInterval`, `setImmediate` and their `clear*`, `queueMicrotask`, `performance.now()`                                                                                                                                                              | [host APIs](docs/host-apis.md)                               |
| `node:events`                                                                                                   | EventEmitter, EventTarget, `AbortController`/`AbortSignal`, asynchronous context helpers                                                                                                                                                                           | [events](docs/host-apis.md#events)                           |
| `node:async_hooks`                                                                                              | `AsyncLocalStorage` and `AsyncResource`, carried through promises, timers and microtasks                                                                                                                                                                           | [host APIs](docs/host-apis.md)                               |
| `node:stream`                                                                                                   | Readable, Writable, Duplex, Transform, pipelines, backpressure, async iteration, Web stream adapters                                                                                                                                                               | [streams](docs/host-apis.md#streams)                         |
| `node:zlib`, `zlib`, `nona:zlib`                                                                                | deflate, inflate, gzip, gunzip and raw DEFLATE: sync, callback and stream APIs, `crc32`; Brotli is not provided                                                                                                                                                    | [zlib](docs/host-apis.md#zlib)                               |
| `node:perf_hooks`, `node:module`, `node:worker_threads`                                                         | `performance` (`now`, `mark`, `measure`, `timeOrigin`); `builtinModules`, `isBuiltin`, `createRequire`; `isMainThread` only (`Worker` throws `ERR_NONA_UNSUPPORTED`)                                                                                               | [support modules](docs/host-apis.md#nodejs-support-modules)  |
| `structuredClone`, `atob`, `btoa`                                                                               | globals; `structuredClone` copies plain data, collections, dates, RegExp and buffer/view graphs; preserves resizable buffers and shared storage, rejects proxies and ignores RegExp flag overrides                                                                 | [host APIs](docs/host-apis.md)                               |
| `nona:json`                                                                                                     | `stringifyToBuffer(value, replacer, space)`: `JSON.stringify` straight into a UTF-8 Buffer, without the intermediate string                                                                                                                                        | [JSON to bytes](docs/host-apis.md#json-to-utf-8-bytes)       |
| `constants`, `node:constants`                                                                                   | target-specific filesystem constants, default and named exports; both aliases share one instance (no signal, errno or crypto constants)                                                                                                                            | [filesystem constants](docs/fs.md#filesystem-constants)      |
| `node:fs`, `node:fs/promises`                                                                                   | file and directory operations on all eight targets, with callbacks and promises over synchronous I/O. Binary `fs.promises.readFile()` returns a `Buffer`.                                                                                                          | [file system](docs/fs.md)                                    |
| `node:path`                                                                                                     | POSIX and Windows variants, parsing, resolution, glob matching                                                                                                                                                                                                     | [paths](docs/path.md)                                        |
| `Buffer`, `Blob`, `File`, `node:buffer`                                                                         | byte storage, standard encodings, numeric access; `TextEncoder`/`TextDecoder`                                                                                                                                                                                      | [binary data](docs/host-apis.md#buffer-and-binary-data)      |
| `node:http`, `node:net`, `node:tls`, `node:https`, `node:string_decoder`                                        | HTTP/1.1 servers, clients and keep-alive agents; TCP sockets and servers; TLS 1.3 client sockets and the https client (Linux and Windows x64; no TLS 1.2, no TLS or https server)                                                                                  | [networking](docs/network.md)                                |
| Global `fetch`                                                                                                  | HTTP/HTTPS JSON and binary uploads, readable error responses, redirects, cancellation and incremental response streams (Windows/Linux x64; consume or cancel each body)                                                                                            | [Fetch subset and byte bounds](docs/network.md#global-fetch) |
| `node:dns`, `dns`                                                                                               | Callback `lookup` on Linux/Windows x64; synchronous IPv4 hostname resolver, IPv6 literals, local rejection of reserved `.invalid` names                                                                                                                            | [DNS and PostgreSQL evidence](docs/network.md#nodedns)       |
| `node:child_process`                                                                                            | `spawn`, `exec`, `execFile` and the sync variants, piped stdio as streams, `kill`, `cwd`/`env`/`shell` (all eight targets; no `fork`)                                                                                                                              | [child processes](docs/host-apis.md#child-processes)         |
| `URL`, `URLSearchParams`, `node:url`                                                                            | URL Standard parsing and serialization, `fileURLToPath`, `pathToFileURL`                                                                                                                                                                                           | [URL](docs/host-apis.md#url)                                 |
| `node:os`, `node:tty`, `node:util`, `node:assert`, `node:crypto`, `node:querystring`, `node:timers/promises`, … | `util.format`/`inspect`/`inherits`/`promisify`/`types.isKeyObject`, `os.EOL`/`homedir`, `tty.isatty`, assertions, RNG, global `crypto`, hashes, HMAC, HKDF, `KeyObject`, RSA/EC/Ed25519 key pair generation, JWK, PEM, DER, encrypted PKCS#8 and `X509Certificate` | [support modules](docs/host-apis.md#nodejs-support-modules)  |
| `nona:ffi`, `nona:win32`                                                                                        | calls to any DLL export on Windows, shared library (`.so`, `.dylib`) function on Linux and macOS, portable declarations keyed by OS                                                                                                                                | [FFI](docs/ffi.md)                                           |

**npm packages.** Install packages with npm as usual and build: Nona resolves `node_modules` at compile time as Node.js does (`package.json` `exports`, `imports`, conditions, `main`, `type`, symbolic links) and compiles CommonJS modules, ES modules and JSON into the executable, with `require`, `module.exports`, `require.cache`, cycles and ES module interop working as in Node.js. lodash, chalk, commander, yargs, dayjs, date-fns, marked, js-yaml, semver, uuid, zod and more are tested against Node.js ([npm packages](docs/npm.md)).

**Windows executables** can be GUI programs without a console (`--subsystem windows`) and can embed an icon, a manifest and version information ([Windows executables](docs/windows-executables.md)).

The `win32-x64` target also supports a [modeless settings window](docs/win32-settings.md)
with a checkbox, seven choices and Save/Cancel. The [GUI sample](site/samples/settings.win32.mjs)
keeps a background timer running, discards cancelled drafts and reopens safely.

Ubuntu x64 also has an experimental [native GTK GUI](docs/gui.md) with retained
rows, columns and stacks, styled text/PNG images, clipping, scrolling and custom
drawing, native buttons/text entry/toggles and asynchronous folder selection.
Asynchronous [filtered file selection](docs/gui.md#asynchronous-filtered-file-selection)
returns a local path or `null`; try the [media](site/samples/gui-media.linux.mjs)
and [model](site/samples/gui-model.linux.mjs) samples. GTK may use a desktop portal
or its host chooser, with platform-dependent filter presentation.
Safe [modal confirmation](docs/gui.md#asynchronous-modal-confirmation) returns
explicit accept/cancel results, with Cancel as the default action.
Windows support runtime titles, themed icon names, minimum logical sizes and
deferred top-level activation; see the [metadata sample](site/samples/gui-metadata.linux.mjs)
and [desktop limitations](docs/gui.md#metadata-and-top-level-activity).

Scene elements support opt-in pointer events and drag capture; `Window.hide()`
unmaps a window while retaining its session.
Buttons can combine an image and text in one native focusable control with an
explicit accessible name ([example](site/samples/gui-composite.linux.mjs)).
Committed passive text and supported scene roles, names and option selection
are exposed through AT-SPI without adding focus stops; see the
[accessibility contract](docs/gui-elements.md#scene-accessibility).

The multiline [`textview`](docs/gui-elements.md#multiline-textview) supports
editable or selectable read-only text up to 65,535 UTF-16 units, selection
snapshots and incremental append/trim. Unicode clipboard writing independently
accepts 1,048,576 UTF-16 units with atomic validation; its hosted
desktop acceptance is pending.
The runnable [multiline/output example](site/samples/gui-multiline.linux.mjs)
shows Ctrl+Enter submission, selectable logs/SQL/diffs/cells, batched append,
head trimming, explicit follow-to-end and whole-log clipboard export from a
1,500-line data model with only a bounded excerpt rendered. See its
[build command and hosted acceptance protocol](docs/gui.md#multiline-desktop-acceptance-692).

Native `password` entries expose committed values through the application
`text`/`input` API while GTK accessibility and clipboard queries see only masks
or empty text ([password reference](docs/gui.md#native-password-entry-693)).

Scroll containers support two-axis wheel/touchpad input, draggable scrollbars,
keyboard scrolling and [viewport notifications](docs/gui-elements.md#scroll-geometry-and-viewport-notifications).
`Window.inspectControl` reads actual GTK control borders and clipping viewports
independently of retained layout.
`measureText` returns Pango bounds and baselines in logical pixels; text elements
share wrapping, ellipsis, alignment and Unicode color spans. The
[text sample](site/samples/gui-text.linux.mjs) measures labels and wraps values.

[`VirtualList`, log and SQL adapters](docs/gui-virtual.md) keep long views bounded
by the viewport with stable keyed focus/selection and row/cell navigation;
the [runnable sample](site/samples/gui-virtual.linux.mjs) includes 99 cards.
The baseline is Ubuntu 24.04 x64 with GTK 4.14; GUI libraries are opt-in.
[Dropdown and visible list controls](docs/gui-elements.md#dropdown-and-visible-list-selection)
use stable item IDs for dependent selectors; see the [selection sample](site/samples/gui-selection.linux.mjs).
The [service-console example](site/samples/gui.linux.mjs) includes service/log and
settings screens, local assets, native input and a real stdout child. Its log
retains the latest 28 logical lines; identical-font setup is shared within each
recording (see the [rendering reference](docs/gui-elements.md#text-images-and-assets)). See the
[exact ELF build command](docs/gui.md#acceptance-application). Hosted X11/Xvfb and
Wayland/Weston acceptance at scales 1/2, live scale change and Ubuntu 20.04's
unsupported stock-library outcome are configured; native receipts remain pending.

The [language support matrix](https://nona-friends.github.io/nona/guide/language-support) lists exact behaviour and test coverage. Unsupported syntax is rejected at compile time.

## Performance

Named own-property reads now use bounded adaptive polymorphic caches; see
the [cache measurements and validation limits](docs/own-read-cache.md).

Nona's strengths are startup time, executable size and memory use. Inside the program, computation is still typically several times to tens of times slower than V8's JIT, and closing that gap is the main line of the [roadmap](docs/roadmap.md).

The table gives geometric mean Nona / Node.js time ratios from the v0.39.0 measurement on 2026-12-21. The same GitHub-hosted Linux x64 machine ran Node.js 26.9.0, Deno 2.9.9 and Bun 1.5.0. Ratios below 1 indicate a shorter time for Nona. Startup includes ten complete corpus programs. [Full tables and method](PERFORMANCE.md#current-release-v0390-against-nodejs-deno-and-bun).

| Category                                        | Cases | Nona / Node |
| ----------------------------------------------- | ----- | ----------- |
| Start-up (hello world, lodash, corpus programs) | 12    | ×0.1        |
| Compute (calls, numbers, typed arrays)          | 17    | ×2.1        |
| Allocation, objects and collections             | 11    | ≈×1.4       |
| Strings, RegExp and JSON                        | 26    | ×2.6        |
| I/O and the event loop                          | 5     | ×2.4        |
| Real programs                                   | 11    | ×7.7        |
| Are-We-Fast-Yet (steady state)                  | 14    | ×13         |
| Benchmarks Game (whole process)                 | 9     | ×8.9        |

Node.js v26.9.0 and Nona v0.39.0 ran the same HTTP program on the same machine on 2026-12-21. The table shows median throughput from five three-second wrk runs after warm-up, with 32 connections and separate CPUs for the server and generator. [All scenarios and raw measurements](PERFORMANCE.md#release-http-server-v0390).

| Case                       | Node.js req/s | Nona req/s | Nona / Node | RSS Node.js / Nona, MiB |
| -------------------------- | ------------- | ---------- | ----------- | ----------------------- |
| hello (keep-alive)         | 114.0k        | 156.5k     | ×1.37       | 99 / 19                 |
| JSON response              | 109.9k        | 125.2k     | ×1.14       | 98 / 19                 |
| ten headers read, five set | 89.0k         | 109.9k     | ×1.23       | 92 / 25                 |
| new connection per request | 44.3k         | 43.5k      | ×0.98       | 149 / 19                |
| 16 KiB request body        | 73.8k         | 83.0k      | ×1.12       | 114 / 19                |
| 64 KiB response            | 40.6k         | 63.7k      | ×1.57       | 141 / 19                |

[PERFORMANCE.md](PERFORMANCE.md) retains the complete comparison and documented limitations, including Deno's lodash import failure. The [optimized C++ comparison](docs/perf-cpp.md) is a separate historical measurement from 2026-10-20.

## How it works

```text
JavaScript source (script or module graph)
      │
      ▼
 lexer → parser → early errors and scope binding → compile-time eval/Function
                                                         │
                                                         ▼
                                     IR lowering → x86-64/AArch64 code generation
                                                         │
                                                         ▼
                       runtime (native code + JS preludes) → PE32+/ELF64/Mach-O64 linker
```

The compiler is written in TypeScript. It is developed and bootstrapped on Node.js, and the released compiler is that same code compiled by Nona. The runtime is written in an assembler DSL plus JavaScript preludes: values and objects with inline caches, a precise non-moving mark-and-sweep garbage collector with lazy sweeping, UTF-16 strings, exceptions with a catchable `RangeError` on stack overflow, the job queue, an event loop that waits on timers and sockets, and the host APIs.

The Node CLI persistently reuses parsing, validated resolution, module-local binding,
IR and safe x64 machine fragments by default, separately from runtime images.
`--cache-stats` reports stage hits, misses, invalidation reasons and bytes read.
`NONA_CACHE=0` disables disk caching; `NONA_CACHE_DIR` sets its location.
Entries default to a 64 MiB limit. `--cache-cleanup` performs a bounded sweep
(512 entries examined, 64 removed; seven-day age and 256 MiB scanned-batch budget),
not a global disk quota. Graph linking and whole-program correctness checks still
run; edits may conservatively invalidate consumers. Embedders opt in through
`CompileOptions.frontendCache` and `CompileOptions.emissionCache`.
See [controls, supported modes and guarantees](docs/incremental-cache.md) and the
[10/100/256/1,000-module benchmark protocol](bench/README.md#incremental-compiler-matrix-740).
The [local smoke measurements](bench/compiler/baselines/2026-12-20-incremental.md)
are limited evidence; full hosted acceptance remains pending.

## Limitations

- `eval`, `Function`, `GeneratorFunction` and `AsyncFunction` need source text known at compile time.
- Later additions are supported individually; the list above is not a claim of complete newer ECMAScript editions.
- Node.js modules outside the table above (`dgram`, `readline`, `vm`, …), `worker_threads` workers, Brotli and `fork()` (`node:http2` loads, but its functions throw), npm packages that need them, native add-ons and browser APIs are not available. `Intl` is Nona's own and knows only the `en`/`en-US` locale ([docs/intl.md](docs/intl.md)). Networking runs on Linux and Windows; TLS and https are client-only and TLS 1.3-only, see [networking](docs/network.md#security-limitations).
- Plain computation is much slower than in a JIT.
- Broader npm and platform readiness is not established; see the [completeness audit](docs/completeness-audit.md) (v0.20.0) and its [independent review](docs/completeness-review.md#step-6-final-independent-review).

## Development

```sh
npm run check            # build and run the unit suite
npm run format           # format the sources with Prettier (CI checks it)
npm run check:programs   # compare 1,000 standalone programs with Node.js
npm run compare          # compile the compatibility examples and compare with Node.js
```

The tests compile and run real executables, many of them under GC stress (a collection at every allocation), and compare their output with Node.js. CI runs them on all eight targets, including FreeBSD and OpenBSD guests, and checks that the native compiler rebuilds itself. Test262 audits use `scripts/test262-audit.ps1` (Windows) and `scripts/test262-audit.sh` (Linux); see [Test262](docs/test262.md). The [program corpus](programs/README.md) holds 1,000 small applications with recorded results.

A [Lean proof prototype](docs/formal-verification.md) checks selected IR move rules and a modeled dead-move optimizer. Run `npm run check:proofs` with Lean/elan installed. This proves the specified pure IR fragment; the production compiler is not yet formally verified. The policy documents future production correspondence and numeric coverage; it does not add those proofs.

```text
src/frontend       lexer, parser, early errors, scope binding, compile-time eval/Function, built-in modules
src/ir             intermediate representation, lowering and liveness
src/backend        x86-64 and AArch64 code generation; PE32+, ELF64 and Mach-O64 linkers; OS adapters
src/runtime        native runtime; TypeScript side of the JavaScript preludes
src/lib            JavaScript emitted into executables: runtime preludes and node:* module bodies (.js)
tests              unit, integration, native-execution and compatibility tests
programs           the 1,000-program corpus
examples           sample programs
```

Contribution rules for people and agents are in [AGENTS.md](AGENTS.md).

## Security

Nona has not had a security audit. Do not compile untrusted source code, and do not treat generated executables as a sandbox: they run with the same permissions as any other native program, and FFI can call any DLL or shared library.

## License

[MIT](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Include both files when distributing programs generated by Nona: the shared runtime includes nondecimal numeric formatting and cube-root support covered by these notices, RegExp and Intl support imports generated Unicode data, and ARM64 output also uses the software logarithm and exponential helpers.

I want this to be used someday in a mission to Mars.
