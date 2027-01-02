# npm packages

Nona compiles programs that use packages from `node_modules`. Install them with
npm (or pnpm, Yarn, Bun) as for Node.js, then build the program: the compiler
reads `node_modules` at build time and compiles every module the program can
load into the executable. Nothing is read from `node_modules` when the program
runs, and the executable does not need Node.js or npm.

```sh
npm install lodash
nona build app.js -o app
```

```js
// app.js
const _ = require("lodash");
console.log(JSON.stringify(_.chunk([1, 2, 3, 4, 5], 2)));
```

Nona does not run the npm command line itself and does not run package
install scripts (`preinstall`, `postinstall`, native add-on builds). Your package
manager selects versions and handles peer and optional dependencies. Nona
uses the resulting directory layout.

## Resolution

The [resolver tests](../tests/npm.test.ts) compare package lookups with
Node.js 26.9.0 in CI. Nona resolves specifiers at build time.

- **Relative and absolute paths** with the CommonJS file probing: `./x` loads
  `./x`, `./x.js`, `./x.json`, `./x.node`, then checks `./x/package.json`
  `"main"` and directory index files. Nona tries extra `.mjs` and `.cjs`
  extensions only after those candidates. A native addon's path can be
  resolved, but loading it is unsupported. ES modules get the same probing, so Nona
  accepts imports that Node.js would reject for a missing extension.
- **Bare specifiers** (`pkg`, `pkg/sub/path`, `@scope/pkg`) are looked up in
  `node_modules` from the importing file up to the root. A transitive
  dependency can load a different installed version from the application.
  Both compiler builds reserve the bare builtin names from Node.js 26.9.0.
  A request for an unsupported builtin fails even when a package with that
  name is installed. Names that require the `node:` prefix, such as
  `node:test`, leave the bare package name available.
- **Package entry points** follow `"exports"` when present. An absent or
  top-level `null` field allows legacy lookup through `"main"` or `index.js`
  and direct access to subpaths. Both Node and Nona ignore the bundler
  convention `"module"` by default. The proposed opt-in extension for that
  field is deferred. Use conditional `"exports"` for separate import and
  require entry points. Building a package directory directly with
  `nona build` still selects its command from `"bin"`, then falls back to
  `"main"` or an index file.
- **Conditions** match in package key order. Array-index keys such as `"0"`
  invalidate a condition object, even if it has a matching default.
  Both loaders recognize `"node"`, `"module-sync"` and `"default"`, plus
  `"import"` for `import` and `import()`
  or `"require"` for `require()`. Nona additionally matches `"nona"` and
  leaves `"node-addons"` inactive by default. `--conditions <name>` (or
  `-C <name>`, repeatable) adds conditions without changing key order.
  The compiler option is `conditions`.
- **`"imports"`** (`#name` specifiers) of the nearest `package.json`, which may
  map to files of the package or to other packages. For builtins, prefer
  direct specifiers such as `node:path`. An alias mapped to bare `path`
  works with ESM import. On Node 26.9.0 and Nona, `require()` and
  `require.resolve()` reject the resulting `node:path` URL with
  `ERR_INVALID_URL_SCHEME`.
  An installed package cannot shadow a builtin through an alias, even
  when Nona lacks an implementation of that builtin.
- **Self-reference**: a package that has `"exports"` can import itself by name.
- **Symbolic links and junctions** resolve to their target, so a package
  linked from several places (pnpm's `node_modules/.pnpm` store, `npm link`,
  workspaces) is one module. Its dependencies are resolved from the real path.

In both `"exports"` and `"imports"`, an exact key takes precedence over the
most specific matching `*` pattern. A `null` entry blocks that request even
when a broader pattern would expose it. A nested condition with no matching
keys lets the next condition run. A matching `null` or empty array stops it.

An array can skip an invalid target such as `"../outside.js"`, a `null`
entry or an unmatched condition. An `"imports"` array can also skip an
invalid `"exports"` target in another package.

**Selection precedes file lookup.** For example, `["./missing.js", "./ok.js"]`
fails when the first file is absent. The same rule applies to a missing
package selected by `"imports"`. Local targets name exact files, without
extension or directory probing.

An unresolved ES import reachable from the entry through static imports or
re-exports produces a compile error (`E_MODULE`) naming the importing file.
If an ES module is reachable only through `require()` or `import()`, a missing
static dependency in its graph throws from `require()` or rejects `import()`
with `ERR_MODULE_NOT_FOUND` before evaluation. A guarded load can therefore
handle an installed plugin with a missing peer. Parsing a CommonJS file to
discover its named exports follows the same boundary. ES module binding
errors, such as duplicate local declarations or exports of undeclared names,
also throw a `SyntaxError` from `require()` or reject `import()` before the
graph runs. An unused load has no effect. A static path from the entry to
the same module still makes the build fail.

A missing CommonJS dependency throws when its `require()` runs. Malformed
JSON and syntax errors in CommonJS files, including duplicate lexical
declarations, throw a catchable `SyntaxError` at that call. This applies to
transitive loads too. A static import of the malformed file fails at build time.
A malformed package scope in an ES module's
dependency throws `ERR_INVALID_PACKAGE_CONFIG` when `require()` loads the graph.
This error takes precedence over `ERR_REQUIRE_ASYNC_MODULE` even if another
dependency uses top-level `await`.

`require.resolve()` looks up the file name without reading its contents or
inspecting its dependencies. It can return the path of an existing `.node`
file even though loading the addon is unsupported. If the host finds a file
but cannot read its contents, `require.resolve()` still returns the filename
and `require()` throws `ERR_MODULE_NOT_FOUND` when called. The CLI protects
resolved files from being overwritten by the executable.

Computed requests can use targets already compiled into the program.
For example, a literal `require("pkg")` in a file makes that name available
to `require(name)` in the same file even if the literal call never runs.
An unknown name throws `MODULE_NOT_FOUND`. See also
[`module.createRequire`](#modulecreaterequire).

A literal `import("pkg")` also makes the specifier available to a computed
`import(name)` in that module. Relative paths can name files already in the
module graph. Unlike Node, Nona never searches the installed packages at
run time. A missing target rejects `import()` with `ERR_MODULE_NOT_FOUND`.
Literal `import()`, `require()` and `require.resolve()` preserve the resolver's
specific codes for blocked exports (`ERR_PACKAGE_PATH_NOT_EXPORTED`),
undefined package imports (`ERR_PACKAGE_IMPORT_NOT_DEFINED`), invalid targets
(`ERR_INVALID_PACKAGE_TARGET`) and invalid configuration
(`ERR_INVALID_PACKAGE_CONFIG`), including mixed subpath and condition keys.
Error messages and stack traces can differ from Node.

## Embedded resources

Use a static ES import or re-export to include one data file in the executable.
These prefixes are Nona extensions. They work in application and package code
with the default compiler host. Each resource has only a default export.

```js
import greeting from "nona:text:./messages/hello.txt";
import logo from "nona:bytes:theme/logo.png";
console.log(greeting, logo.length);
```

- `nona:text:` exports a string decoded as strict UTF-8 at build time. It
  preserves an initial BOM, line endings and embedded NULs.
- `nona:bytes:` exports a mutable `Buffer` with the original bytes, including
  zeros and invalid UTF-8. Nona compiles a base64 string constant and decodes
  it once when the module runs. Imports of the same kind and real path share
  one value. Copy the buffer before making private changes.

Use slash-separated paths. A path starting with `./` or `../` names an exact
file relative to the importing module. A package subpath such as
`theme/logo.png` follows [package resolution](#resolution) with the active
import conditions and the package's `exports` restrictions. Without an
exports map the subpath must name an exact file. Nona does no extension or
directory probing for resources. Package roots, absolute paths, `#` aliases,
queries and globs are unsupported.

Only static declarations opt in. An ordinary `require()`, `import()` or
filesystem call cannot add resources. A dynamic import rejects even when
the same module statically imports that resource. JSON imports with `with` or `assert`
and `require("./config.json")` still share parsed JSON. Import attributes
alone never select a resource loader. Use `nona:text:./config.json` to read
the original text separately.

The compiler reports missing, unreadable, blocked or invalid text inputs as
`E_MODULE` at the import, including the request and cause. Successful reads
go through `onReadFile`, appear in the [dependency report](#inspecting-a-build)
and are protected against output replacement. Rebuild after changing a file.
The executable needs no source tree or runtime package lookup. The
[resource tests](../tests/npm-resources.test.ts) delete the application and
its dependencies before running the native program.

This feature uses ordinary module constants on both ELF and PE. It leaves
Windows icons, manifests and version resources unchanged. Directory embedding,
automatic capture of filesystem reads and dynamic resource discovery are
unimplemented. Native addons remain unsupported. Embedding bytes provides
neither Wasm execution nor FFI integration.

## Inspecting a build

```sh
nona build app.mjs -C development --trace-resolution -o app
nona build app.mjs -C development --dependency-report > dependencies.json
```

Use `--trace-resolution` to see the importing file, line and column, request
kind, selected target or reason for failure, and package name and version
when available. The trace goes to stderr. Static import errors also show
the first import chain from the entry without requiring a flag. Source
errors keep their original diagnostic codes and positions, including in
wrapped CommonJS files. An expression cut off at the end of a CommonJS
file points to the end of the original source.

`--dependency-report` prints one JSON object to stdout. It runs the same
compilation, with an optional `-o` for the executable. It can accompany a
trace but cannot share stdout with `--print-asm` or `--print-link`.

- `entry`, `target`, `conditions` and `ok` describe the compilation. The
  request kind adds either `import` or `require` to the listed conditions.
  A compilation error includes `diagnostics`, returns a failing exit status
  and can leave a partial graph. Argument and input errors can occur before
  compilation starts.
- `inputs` lists distinct native paths successfully read by the build,
  including package manifests, resolution-only reads and CLI resources.
  Failed probes, builtins and generated records are excluded. A file named
  only by `require.resolve()` appears in `requests` and stays out of `inputs`
  unless the compiler reads it. The default Node host reports these filenames
  through `onResolvedFile` separately from `onReadFile`.
- `requests` describes source lookups in graph discovery order. Each has
  an `importer`, `importChain`, `kind`, `specifier` and zero-based UTF-16
  `span`. Positions use one-based lines and columns. Graph paths use
  slashes, including `/C:/` on Windows. A lookup can include a resolved
  `path`, `package`, `importerPackage` or a `failure` and `reason`.
  Repeated literal lookups can share one entry. The compiler API exposes
  these decisions via `onResolution` on the default Node host.

A computed request has a null specifier. Its value is known only at run
time. Use a literal request in the same file to include a possible target.
A failed `require`, `require.resolve` or `import()` lookup in the report
does not by itself fail the build. For example, a guarded native addon load
can choose a JavaScript fallback. Nona never loads a `.node` binary.

## CommonJS and ES modules

A file is CommonJS or an ES module by these rules, in order:

1. `.cjs` is CommonJS and `.mjs` an ES module; `.json` is a JSON module.
2. Inside a package (a `package.json` above the file, up to `node_modules`),
   `"type": "module"` makes `.js` files ES modules and `"type": "commonjs"`
   makes them CommonJS.
3. Otherwise the syntax decides: `import`/`export` declarations or
   `import.meta` make an ES module; free uses of `require`, `module` or
   `exports` make a CommonJS module; anything else is an ES module (the
   program's own files keep working as before).

The program's entry file follows rule 1 and 3 only. A program built with
`--module` is always an ES module.

CommonJS modules work as in Node.js:

- the module wrapper `(exports, require, module, __filename, __dirname)` with
  the real file names, `module.exports`, `module.id`, `module.loaded`,
  `module.children`, `module.parent` and `require.main`;
- code is sloppy unless the file starts with `'use strict'`, and top-level
  declarations stay local to the module;
- `require` runs a module once and caches it by file name in `require.cache`;
  deleting the entry runs the module again, and a module that throws is
  forgotten so that a later `require` retries it;
- cycles see the partially filled `module.exports`, as in Node.js;
- `require.resolve(id)` returns the resolved file name (`node:path` for a
  builtin); `require.resolve.paths` returns `null`;
- `require('./data.json')` returns the parsed file.

Between the two systems:

- `import x from './file.cjs'` gives `module.exports`; named imports
  (`import {a} from 'pkg'`) work for the names a static scan finds, as
  Node.js's `cjs-module-lexer` does: `exports.a = …`, `module.exports.a = …`,
  `Object.defineProperty(exports, 'a', …)`, `module.exports = {a, b: …}`,
  re-exports through `module.exports = require(…)` and TypeScript's
  `__exportStar(require(…))`. `__esModule` is exported too, and, as in
  Node.js 23 and later, `module.exports` itself under the name
  `"module.exports"`. Named exports are snapshots. Later mutations of the
  exported object remain visible through the default import.
- `require()` of an ES module returns its namespace object, as `require(esm)`
  does in Node.js 22 and later. An ES module graph with top-level `await` cannot be
  required: `require()` throws `ERR_REQUIRE_ASYNC_MODULE`, as in Node.js.
- JSON can be imported with `import data from './x.json' with {type: 'json'}`;
  import attributes (`with`, and the older `assert`) are accepted.
- `import.meta.url`, `import.meta.filename` and `import.meta.dirname` work in ES
  modules; `__filename` and `__dirname` in CommonJS modules.

A CommonJS module is compiled once with the rest of the program; its code runs
when it is first required or imported, not before.

For synchronous ES modules, the compiler records the target selected by the
`require` condition in the require table. The loader evaluates it at the
first call and shares that evaluation with static imports and `import()`
of the same file. An immediate cycle through `require(esm)` throws
`ERR_REQUIRE_CYCLE_MODULE`. Delay the back edge until initialization finishes,
for example by moving the call into a function. Ordinary CommonJS cycles
still expose partial exports. The [module tests](../tests/modules.test.ts)
and [top-level await tests](../tests/top-level-await.test.ts) compare the
order of side effects and error codes with Node.js.

## module.createRequire

`createRequire(filename)` from `node:module` (or `module`) returns a `require`
for a file, as in Node.js. Modules are resolved when the program is compiled,
so the function finds only what the program contains: the literal
`require('x')` calls of the file that makes the `require` function (for
example `createRequire(import.meta.url)` or `createRequire(__filename)`, also
through a destructured `{ createRequire }` or `module.createRequire`), the
program's CommonJS files and the modules that other files of the program
require with a literal string. Any other id, including one computed at run
time, throws `MODULE_NOT_FOUND`, as `require(variable)` does. A relative or
non-absolute `filename` throws a `TypeError`.

Calling `createRequire(import.meta.url).resolve("./dep.cjs")` leaves that
file available to a computed require if the program already imports it.
Resolving a filename alone does not compile the file.

## Built-in modules

`require('fs')`, `require('node:fs')` and `import fs from 'fs'` load Nona's
own built-in modules. Besides the modules described in [host APIs](host-apis.md),
[file system](fs.md), [process](process.md) and [networking](network.md),
these modules exist mainly for packages (see
[Node.js support modules](host-apis.md#nodejs-support-modules)):

| Module                                | What it provides                                                                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node:os`                             | `EOL`, `platform`, `arch`, `type`, `homedir`, `tmpdir`, `hostname`, `userInfo`, `endianness`, `constants`; `cpus()` and `networkInterfaces()` are empty                                                                                 |
| `node:tty`                            | `isatty`, `ReadStream`, `WriteStream`                                                                                                                                                                                                   |
| `node:util`                           | `format`, `inspect`, `inherits`, `promisify`, `callbackify`, `deprecate`, `debuglog`, `isDeepStrictEqual`, `types` (including `isKeyObject`), `stripVTControlCharacters`, `styleText`                                                   |
| `node:url`                            | `URL`, `URLSearchParams`, `fileURLToPath`, `pathToFileURL`, the legacy `parse`, `format` and `resolve`                                                                                                                                  |
| `node:assert`                         | `ok`, `equal`, `strictEqual`, `deepStrictEqual`, `throws`, `rejects`, `match` and their negations, `AssertionError`                                                                                                                     |
| `node:crypto`                         | `randomBytes`, `randomFillSync`, `randomUUID`, `randomInt`, `getRandomValues`, `createHash`/`createHmac` (MD5, SHA-1/256/384/512), `KeyObject`, `timingSafeEqual`, `hkdf`/`hkdfSync`, global `crypto` (`getRandomValues`, `randomUUID`) |
| `node:querystring`                    | `parse`, `stringify`, `escape`, `unescape`                                                                                                                                                                                              |
| `node:timers`, `node:timers/promises` | the timer functions; promise `setTimeout`, `setImmediate`, `setInterval`                                                                                                                                                                |
| `node:perf_hooks`                     | `performance`                                                                                                                                                                                                                           |
| `node:module`                         | `builtinModules`, `isBuiltin`; `createRequire` (resolves only what the program contains, see [module.createRequire](#modulecreaterequire))                                                                                              |
| `node:worker_threads`                 | `isMainThread` (always `true`)                                                                                                                                                                                                          |
| `node:child_process`                  | `spawn`, `exec`, `execFile` and the sync variants (Linux and Windows); `fork` throws                                                                                                                                                    |
| `node:dns`, `dns`                     | Callback `lookup` with `family` and `all` on Linux/Windows x64; see [DNS limits and PostgreSQL evidence](network.md#nodedns)                                                                                                            |
| `node:https`, `node:tls`              | TLS 1.3 client: `https.request`, `get`, `Agent`, `tls.connect`; no server side (see [networking](network.md#security-limitations))                                                                                                      |
| `node:http2`                          | exist so that packages mentioning them load: the constants of Node.js (`http2.constants`); every function and class throws `ERR_NONA_UNSUPPORTED`                                                                                       |
| `node:zlib`                           | deflate, inflate, gzip and raw DEFLATE (sync, callback and stream APIs), `crc32`; Brotli functions throw `ERR_NONA_UNSUPPORTED` (see [host-apis](host-apis.md#zlib))                                                                    |

Packages can use `require("crypto")` and `import` from `node:crypto` interchangeably
on all eight native targets. [Secret keys](host-apis.md#secret-keys) work
with HMAC and HKDF. [RSA, P-256, P-384 and Ed25519 keys](host-apis.md#asymmetric-keys)
support generation, public derivation, JWK, PEM and DER, including encrypted
PKCS#8 for private keys. Packages that also require signing, cipher APIs,
Web Crypto key conversion or TLS servers still need those capabilities.
See [provider, disposal and compatibility limits](host-apis.md#key-lifetime-and-compatibility).

A package that loads a module Nona does not provide (`dgram`, `cluster`, …) fails to compile with `E_MODULE: Cannot resolve module`.
`dns`/`node:dns` provide callback `lookup` on Linux and Windows x64; see the
[supported surface, resolver limits and PostgreSQL integration evidence](network.md#nodedns).

## Automated compatibility reports

The `npm compatibility` jobs of [check.yml](../.github/workflows/check.yml)
run the [locked fixture](../tests/fixtures/npm-compat/package-lock.json) on
GitHub-hosted Linux x64 and Windows x64, with Node.js **26.9.0**. The same
jobs run for admitted pull requests and pushes to `main`. The
[runner](../scripts/npm-compat.mjs) copies the fixture into a fresh directory
under the runner's temporary directory outside the compiler checkout,
installs it using `npm ci --ignore-scripts --no-bin-links --install-links`,
verifies every installed version by path, and compares each probe with the
separate Node oracle. It builds using the normal `nona build` CLI, without
a bundler. Before running the native images it checks ELF64 or PE32+ x86-64
headers, deletes the project including `node_modules`, and restricts each
executable's `PATH` to its own directory. It rejects ancestor `node_modules`
directories before compilation and native execution. The conditions probe
also fails if either loader can resolve TypeScript, an optional Vue peer
present in the compiler checkout and absent from the lockfile. These probes
declare no runtime data.

The required expectations are fixed for both targets:

| Tier | Exact packages and probe scope                                                | Expected                            |
| ---- | ----------------------------------------------------------------------------- | ----------------------------------- |
| 1    | lodash 4.18.1 (CJS), lodash-es 4.18.1 (ESM)                                   | Pass                                |
| 1    | dayjs 1.11.19, semver 7.7.3, minimist 1.2.8, eventemitter3 5.0.1, zod 3.25.76 | Pass                                |
| 1    | is-odd 3.0.1 with nested is-number 6.0.0 alongside root is-number 7.0.0       | Pass                                |
| 1    | nona-dual 1.0.0 (local fixture with distinct `import` and `require` exports)  | Pass                                |
| 2    | uuid 11.1.1, @vue/reactivity 3.5.22, vue 3.5.22                               | Pass                                |
| 2    | axios 1.15.2, express 5.2.1, rxjs 7.8.2                                       | Pass                                |
| 2    | fastify 5.8.3 (load and route registration)                                   | Unsupported runtime code generation |

Pass means a successful compile and native run with exit status, stdout and
stderr matching a successful, nonempty oracle. Fastify is an explicit known
limitation observed on Windows x64 during fixture development. The same
route registration failure is expected on Linux x64. The pinned find-my-way
9.10.2 calls `new Function` in `compilePrefixMatch`. Hosted confirmation is pending.
Fastify must compile successfully, then reproduce the exact AOT EvalError
at runtime with exit 1 and empty stdout. A different error, oracle failure,
timeout, missing row, regression or unexpected pass fails the job. Both tiers
are always attempted. The Fastify compatibility follow-up
[#806](https://github.com/nona-friends/nona/issues/806) waits outside the
runnable harness queue for the initial hosted evidence and merged runner.

The `node:diagnostics_channel` provider supports named channels, subscribers,
bound stores, tracing phase channels and synchronous tracing. Promise and
callback tracing wrappers and automatic runtime instrumentation remain outside
this implementation. The channel registry retains names for the process lifetime.

The [resolver and interop tests](../tests/npm.test.ts)
and [resource tests](../tests/npm-resources.test.ts) complement the real-package
probes with negative cases and initialization semantics.

Download `npm-compatibility-linux-x64` and `npm-compatibility-win32-x64`
from the corresponding [check workflow run](https://github.com/nona-friends/nona/actions/workflows/check.yml).
Each artifact contains `report-v1.json` (schema version 1, acceptance result,
source commit, compiler version, fixture lock SHA-256, target, runner, Node version, installed
versions by path, per-probe expectation, outcome, raw oracle/compile/run
results and failure reason) and `report-v1.md` (human-readable matrix).
Reports are uploaded on failure too, including fixture setup errors. A failure
before checkout or Node execution can prevent report creation and fails CI.

The runner records elapsed wall-clock milliseconds for each fresh compiler
process with `NONA_CACHE=0`, and executable byte size before staging. Retain
the first complete hosted reports for the exact source commit as cold
baselines before changing optimizations. Compare future measurements on the
same target, runner image, Node version, fixture lockfile and flags. A single
measurement is a baseline observation. It has no performance threshold.
Keep module initialization and side effects intact. Any future use of
`sideEffects` metadata requires its own correctness tests and measured evidence.

During report integration on 2026-12-21, a targeted local Windows x64 run
(Windows 10.0.26300, Node 26.9.0, Nona 0.38.0 compiler at `44b50501`)
produced the following cold observations. All three probes matched the oracle
after the fixture was deleted. Hosted measurements use their own runner image.

| Probe      | Cold compile (ms) | PE image (bytes) |
| ---------- | ----------------: | ---------------: |
| conditions |           1,171.4 |        1,721,856 |
| transitive |           2,704.0 |        1,767,424 |
| minimist   |           3,625.9 |        3,748,352 |

The matrix above specifies the CI contract. Until both hosted reports exist
for the submitted commit, complete hosted compatibility and baseline evidence
remain pending. These small probes exercise particular APIs and package
entry points. Full Vue and Angular native application and GUI acceptance is
tracked separately in [#772](https://github.com/nona-friends/nona/issues/772).

## Remaining cache acceptance

[#777](https://github.com/nona-friends/nona/issues/777) remains open until
the Linux and Windows x64 compatibility reports have both been verified
and executable tests cover npm cache reuse and invalidation with
[#740](https://github.com/nona-friends/nona/issues/740). Use
the persistent cache from #740 after it merges. For each case below, compare
the warm build's outputs, diagnostics, dependency decisions and native behavior
with a fresh cache-disabled build and the pinned Node oracle where applicable.
Record cache hit/miss or invalidation evidence alongside time and image size.

| Change between builds                                                      | Required result                                    |
| -------------------------------------------------------------------------- | -------------------------------------------------- |
| None                                                                       | Warm reuse of unchanged work and equivalent output |
| Application or transitive source, JSON or embedded resource                | Invalidate affected code/data and dependencies     |
| Lockfile or installed versions                                             | Correct package selection and cache invalidation   |
| Install layout, nested versions, symlink/workspace realpath                | Re-resolve and invalidate affected graph entries   |
| `package.json` metadata (`exports`, `imports`, `type`, `main`, conditions) | Re-resolve entries, preserve initialization order  |
| Active `--conditions`                                                      | Use the newly selected entry points                |
| Compiler version, target or compilation flags                              | No reuse of incompatible outputs                   |

Include edits that add or remove a previously missing dependency, and changes
that restore the original inputs. Exercise both ELF and PE. Independently
shippable compatibility fixes and optimizer work should be tracked as linked
issues under #777. Cache implementation and native application acceptance
remain with their respective linked issues.

## Tested packages

The following historical manual checks also compiled a small program and
compared its output with Node.js. Their versions and API coverage vary. The
automated report above supplies the current pinned regression evidence:

acorn, ansi-styles, axios (HTTP requests to `http:` URLs), big.js, bignumber.js, chalk, classnames, commander,
date-fns, dayjs, debug, decimal.js, deepmerge, diff, escape-html, express
(5.3.0: routing, params, `express.json()`/`urlencoded()`, `Router`, redirects,
error middleware, served over `node:http`), fast-deep-equal, immer, js-yaml, kleur, lodash, marked, minimist, ms,
mustache, nanoid, picocolors, qs, ramda, semver, strip-ansi, underscore, uuid,
validator, yargs, zod.

yargs (18.2, with `yargs-parser` 22) was checked from its ESM and CommonJS
entries with options and their types, aliases, defaults, `demandOption`,
commands with positional arguments and a handler, `.strict()`, `.parse()` of
fixed argument arrays, `--help`, `--version` and the errors for unknown and
missing options, both through `.fail()` and on the real command line. Two
differences follow from Nona's design:

- `process.version` is Nona's version and `process.versions` has no `node`, so
  `yargs-parser` stops at import with its "minimum Node.js version" check
  unless the environment sets `YARGS_MIN_NODE_VERSION=0`.
- `process.argv` has no script path (see [process](process.md)), so
  `hideBin(process.argv)` drops the first real argument; use
  `process.argv.slice(1)` instead.

## Limitations

- **Code generated at run time.** Packages that compile code with `new
Function` or `eval` from strings built at run time fail when they do so:
  `ajv` (schema compilation), `lodash.template` and `_.template`, `ejs`,
  `handlebars.compile`. See [eval and Function](es2020-contract.md).
- **Stack traces.** `Error.captureStackTrace`, `Error.stackTraceLimit` and
  `Error.prepareStackTrace` exist, but Nona does not walk the stack: the call
  sites passed to `prepareStackTrace` are placeholders with unknown file,
  line and function (`depd` and similar packages load, and report no real
  locations), and `Error` instances have no `stack` property.
- **`Intl`** provides `NumberFormat`, `DateTimeFormat`, `Collator`, `PluralRules`
  and `Segmenter` for the `en` locale only, with UTC time zone; see
  [`intl.md`](intl.md). Nona's grapheme-only `Segmenter` (UAX #29 extended
  grapheme clusters) is used by `string-width` and `cliui` for terminal columns.
  Packages that need other locales, named time zones, `RelativeTimeFormat`,
  `ListFormat`, `DisplayNames`, or word/sentence segmentation (`luxon` with named
  zones, `Intl`-based `date-fns-tz`) fail when they use those features.
- **Version checks.** `process.version` is Nona's version and Nona does not
  report a Node.js version (see [process](process.md)). Packages that refuse
  to run below a Node.js version (`yargs-parser` 22) stop with their own error,
  unless they have a way to turn the check off (see [yargs](#tested-packages)).
- **Brotli and TLS servers.** The Brotli functions of `node:zlib` throw
  `ERR_NONA_UNSUPPORTED`; `tls.createServer` throws `ERR_METHOD_NOT_IMPLEMENTED`
  and `https.createServer` `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`; the TLS
  client is TLS 1.3 only.
- **Native add-ons** (`.node` files, `node-gyp`, N-API) cannot be loaded.
- **Dynamic `require`.** `require(variable)` only finds modules that the same
  file also requires with a literal string; `require.extensions` and
  `Module._load` hooks do nothing. `module.createRequire` resolves only the
  modules the program contains (see [module.createRequire](#modulecreaterequire)).
- **`console.log` of objects** prints `String(value)` rather than Node.js's
  `util.inspect` format; use `util.inspect` or `JSON.stringify`.
- Nona ignores the `"browser"` field. The `"browser"` condition is inactive
  unless enabled with `--conditions browser`.
