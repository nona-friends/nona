# Runtime linking

Decision record for [#182](https://github.com/40oleg/nona/issues/182).

## Context

The runtime has optional parts: the RegExp engine and its Unicode property
tables, the emoji data of the properties of strings (`\p{RGI_Emoji}` and the
other six of the `v` flag, part `unicodeStringProperties`), the Unicode
normalization tables, and JavaScript preludes such as `proxy`, `timers`,
`buffer` or `process` (`src/link.ts`). The compiler links a part only when the
program's sources can reach it. When #182 was decided, the lexer
(`collectSourceUsage` in `src/frontend/lexer.ts`) recorded every identifier,
property name and string or template literal; `preludeTriggers` maps names
to parts, a long trigger name also counted inside a longer string, and
`getOwnPropertyNames`, `getOwnPropertyDescriptors` and `ownKeys` link every
prelude because a program using them could list the built-ins.

The emoji data is
linked only when a regular expression literal or a string names one of the
properties of strings (`Basic_Emoji`, `Emoji_Keycap_Sequence`, `RGI_Emoji…`)
and the RegExp engine is linked: unlike the Unicode property tables, the
`RegExp` name alone does not bring it, so programs that use only `\p{L}` do
not grow. A pattern that names the property only through a computed string
throws an error that asks for `--link unicodeStringProperties` or
`--full-runtime`.

This lexical rule was **superseded by
[#438](https://github.com/40oleg/nona/issues/438)**; see
[Resolved selection](#resolved-selection-438) for the current rules. It over-linked on common words (`at`, `any`, `sort`,
`compile`, `globalThis`), it could not see a name built at run time
(`globalThis["Pro" + "xy"]`), and it coupled the lexer to the runtime's
part list.

## Options

1. Keep the lexical rule and make it explicit: an option to link single
   parts and a report of what was linked and why.
2. Link everything and remove what the lowered program cannot reach
   (reachability over the IR and the runtime's fragments).
3. Materialize preludes lazily at run time.

## Decision

Option 1 now (its lexical trigger rule was later replaced by the resolved
selection of #438; the options and `--link`/`--print-link` stand); option 2 as the direction for the size of executables.

- `--link part,...` (compile option `link`) adds single parts. A program
  that reaches `Proxy` only through a computed name links `proxy` instead of
  the whole runtime with `--full-runtime`. An unknown name is an `E_OPTION`
  diagnostic that lists the valid ones (`runtimePartNames`).
- `--print-link` (compile option `reportLink`, result field `linked`) lists
  the linked parts with the reason for each: the first name that selected it
  and where it was found (in the source, as a key string, or by the dynamic
  property access fallback), `--link`,
  `--full-runtime`, or the part that needs it (`preludeDependencies`). This
  makes over-linking visible: a program that reads the free name `globalThis`
  links `timers`.
- [Intl locale tables](intl.md#build-selection) require both the `intl`
  prelude and explicit `--intl-locales` selection, even with `--full-runtime`.
  The compiler normalizes the selection before generating prelude source.
  That source, the lowered prelude and the base image in memory and on disk
  are cached by the effective locale set, which is empty when Intl is absent.
  [Link and cache tests](../tests/intl-link.test.ts) check the emitted bytes.
- Option 2 is how [#265](https://github.com/40oleg/nona/issues/265)
  continues: the built-ins form a static object graph (the global object's
  property chain, GC root arrays, realm tables), so function-level dead-code
  elimination over the linked image finds almost everything reachable.
  Smaller executables come first from splitting large preludes into parts
  the selection can pick (`binaryData`, `regexpProtocol`), and later
  from making the built-in graph itself prunable.
- Option 3 is rejected. Nona compiles ahead of time and its executables
  carry no compiler or interpreter; materializing a prelude at run time
  would need one, or would keep every prelude in the image anyway.

## Consequences

- The resolved selection of #438 is the default, and `docs/` and the site's
  compatibility guide describe it. A new optional part needs trigger names
  in `preludeTriggers`, its dependencies in `preludeDependencies`, and a
  test that a program using it links it.
- `linkReport` in `src/link.ts` mirrors the dependency resolution of
  `linkedPreludes` and `runtimeRegExpLink`; a change to either must keep
  the report in step (`tests/runtime-link-source.test.ts`).
- Built-in modules are sources too: a name in a module a program imports
  selects parts like a name in the program. `node:fs` therefore uses the
  token-clean `nona:internal/path-core` instead of `node:path`, so a
  filesystem program does not link globbing, the RegExp engine or the
  Unicode tables ([fs-path-dependencies.md](fs-path-dependencies.md),
  #439).

## Pruning of built-in modules

The built-in modules written in JavaScript (`node:fs`, `node:path`, ...) used to contribute all of their code to the lexical usage. Named imports now keep only the reachable top-level declarations before the usage is collected, so one `fs` function no longer selects `regexp`, `timers` or the Unicode tables ([#440](https://github.com/40oleg/nona/issues/440)). See [builtin-module-pruning.md](builtin-module-pruning.md).

## Native part `float16`

`float16` ([#321](https://github.com/40oleg/nona/issues/321)) holds the
half-precision built-ins: the conversion helpers `rt.float16FromDouble` and
`rt.float16ToDouble` (`src/runtime/float16.ts`), `Math.f16round`,
`DataView.prototype.getFloat16`/`setFloat16` and the `Float16Array` typed-array
constructor (element type 12, with its prototype and per-realm intrinsics). The names `Float16Array`,
`f16round`, `getFloat16` and `setFloat16` select it, as free identifiers or property
names (or exact key strings, see below), and so do the enumerating names (`getOwnPropertyNames`, …), because
listing `Math` would observe the method. Without the part the helpers, the
methods and their GC roots are not emitted (`RuntimeRequest.float16`), so a
program that does not name them has the same size as before the feature.
`--link float16` adds it to a program that reaches the methods only through
computed names.

## Resolved selection (#438)

[#438](https://github.com/40oleg/nona/issues/438) replaces the lexical rule of
the context above. The lexer no longer records anything: `parse()` hands each
program it builds to `recordProgramUsage` (`src/frontend/link-usage.ts`), which
walks the AST with its scopes while `collectSourceUsage` is active. Every
source that the compiler parses inside a collection counts as before: the
program, its modules (built-in ones included), CommonJS files, agents, the
compile-time `eval`/`Function` sources and the script prelude.

- **Identifiers.** A free identifier, one that no enclosing declaration
  binds, selects by every trigger list (`preludeTriggers`, the RegExp,
  normalization and float16 names, and the enumerating names, which link
  every prelude). A name bound by a parameter, `var`, `let`, `const`,
  `class`, `function`, `catch`, an import or a named function or class
  expression selects nothing. A script's top-level `var` and function
  declarations stay global, since they may still hold the built-in. A local in
  one function does not hide the global elsewhere. Inside a `with` body and in
  functions with a sloppy direct `eval`, every identifier counts as a possible
  property name and selects. The `with` keyword is syntax and does not select
  `es2021`.
- **Property names.** `a.x`, `a?.x`, `super.x`, destructuring keys
  (`const { normalize: n } = String.prototype`) and import or export
  specifier names select like free identifiers. Keys that object literals and
  class members define select nothing.
- **Strings in key positions** select by exact whole-string match: computed
  member keys (`s["normalize"]`, `globalThis["Proxy"]`), computed
  destructuring keys, the left operand of `in`, the key arguments of
  property reflection (`Reflect.get`/`has`/`getOwnPropertyDescriptor`/
  `defineProperty`, `Object.getOwnPropertyDescriptor`/`hasOwn`/
  `defineProperty`, `hasOwnProperty`, `propertyIsEnumerable`,
  `__lookupGetter__`/`__lookupSetter__`), module specifiers of `import`,
  `export … from`, `import()` and `require()` (`node:stream`), and
  `Symbol.for` keys (the `nona.*` internal triggers of the `node:*`
  modules).
- **Regular-expression data.** A string with a `\p{…}` or `\P{…}` escape
  selects `unicodeProperties`, a name of a property of strings selects
  `unicodeStringProperties`, and a `v` flags string selects `unicodeSets`.
  Because `runtimeRegExpLink` links all three only with the engine, a
  `\p{L}` string that is printed links nothing. `new RegExp("\\p{L}", "u")`
  and `s.match("\\p{L}")` link the engine through `RegExp` and `match`.
- **Every other string is data.** The substring rule, where a long trigger
  matched inside a longer string, is gone. Data strings select only through
  a program-wide fallback. If any source of the collection accesses a
  property with a computed key that is neither a literal nor obviously
  numeric (a numeric literal, coercing arithmetic, an update expression, or a
  lexical `for` counter with the restricted invariant below), or does so through `in` or a reflection
  call, then every string of every source that exactly matches a trigger is
  linked, with the reason `"x" in a string (dynamic property access)`. Nested
  collections pass their strings and the flag to the outermost collection,
  which decides.

Numeric-key suppression is a restricted syntactic proof, not property type
inference. A member named `length`, including a getter or computed
`holder["length"]`, can return a string and is never sufficient proof.
Coercing arithmetic such as `a[a.length - 1]` remains numeric; `+` requires
both operands to be proved non-string.

A `let`/`const` identifier in a `for` initializer can be treated as numeric
only when its initializer is proved numeric without relying on other binding
facts. Before classifying keys, the walker inspects all initializers, the
test, update and body, including nested scopes. Updates, coercing compound
assignments, and assignments or `+=` with an independently numeric right
operand preserve the invariant. Other writes invalidate it, including
destructuring, logical assignments and `for-in`/`for-of` targets. A capture
(even a read), direct `eval` exposure or `with` exposure also prevents this
proof. Bindings are resolved by scope: a write to a shadowing local does not
invalidate the outer counter. `var` counters and uncertain cases use the
existing dynamic-key fallback. This intentionally avoids a general type or
control-flow analysis and accounts for loop backedges and delayed closures.

The selection is by name, not by type. `x.at(0)` links the `at` prelude
whatever `x` is, as the receiver's type is unknown. A `with` body or a sloppy
direct `eval` makes every identifier in scope a possible property name, as
above. Reflection that lists names (`getOwnPropertyNames`,
`getOwnPropertyDescriptors`, `ownKeys`) still links every prelude.

`requireRuntimePrelude`, `requiredSyntaxParts`, `--link`, `--full-runtime`,
`--print-link` and the "not linked" run-time diagnostics are unchanged. A name
built at run time (`globalThis["Pro" + "xy"]`) without any matching string
still needs `--link` or `--full-runtime`.

### Remaining limitations

- Code of built-in modules (`node:*`) counts like program code: importing one
  links what its source names. Pruning modules by what the program imports is
  a separate scope.
- Keys built at run time (`"nor" + "malize"`, `["a", "t"].join("")`) are
  invisible; use `--link` or `--full-runtime`. The dynamic property access
  fallback only recovers strings that are written whole.
- A property name selects whatever the receiver's type; `obj.sort()` on a
  user object still links the stable `sort`.
- A `p{…}` string alone links nothing; the tables come with the engine,
  which a `RegExp`, `match`, `matchAll` or `search` name (or a RegExp
  literal) selects.

## Numeric-key measurements (#612)

Windows x64, Node.js 26.9.0, public `compile()` with `reportLink: true`,
default mode, no GC stress. The baseline is
`6d4c6704b90d225b744bbe44fa844f9824c2c17a` (audited main
`1b414d66ba98c05bac82c722578f100ebbd17f81` plus #620's hosted-runner guard).
The candidate is the #612 implementation on that baseline. Exact programs
are retained in [the public-compile fixture](../tests/runtime-link-numeric.test.ts).

| Fixture ID          | Baseline bytes | Candidate bytes | Change |
| ------------------- | -------------: | --------------: | -----: |
| `numeric-literal`   |      1,325,056 |       1,325,056 |      0 |
| `numeric-counter`   |      1,326,080 |       1,326,080 |      0 |
| `numeric-coercion`  |      1,326,080 |       1,326,080 |      0 |
| `length-data`       |      1,520,640 |       1,530,880 | 10,240 |
| `body-reassignment` |      1,519,616 |       1,530,368 | 10,752 |

The three numeric-index programs contain `"Proxy"` as data but still select
no optional parts. The two retained repros add `proxy` alongside the existing
`timers` selection from `globalThis`; their growth restores the missing
implementation. All five programs were executed locally on Windows x64.
Both repros change from `undefined\n` to `function\n` with exit status zero;
Node, explicit `link: ["proxy"]` and `fullRuntime` controls print `function\n`.
Unknown counters (including captured or `var` bindings) and uncoerced
`length` reads can now grow when whole trigger strings are present, because
they correctly enable the existing fallback. This does not disable selection.

The fixture saves source, compiler HEAD SHA and usage-walker SHA-256, target,
Node version and invocation, mode, selected parts/reasons, image size,
diagnostics, and raw Node/native stdout, stderr, signal, exit status and
process-error properties in `work/runtime-link-numeric/<label>/<target>/`.
Use `NONA_LINK_EVIDENCE=baseline` to retain baseline records separately;
the default label is `candidate`. The new file belongs only to the frontend
suite, covering hosted Linux x64 and the hosted Windows shard. Hosted runs,
GC stress, comparison and other platforms remain pending at this measurement;
these local results establish only Windows x64 behavior.

## Public compile semantic replay (#617)

The dedicated [semantic replay lane](semantic-replay.md) calls public `compile()`
in default/full/explicit modes with exact retained sources and module graphs,
raw Node/native outcomes, link reasons and image/compiler/source hashes.
It preserves all T01/T02 families, an isolated split-string contract, effect
traces and a deterministic manifest sample; candidate dispatch covers all 1,000
manifest IDs. Existing IR/full-runtime helpers retain their purpose.
Native parity, historical omission detection and a measured PR budget remain
pending until complete Windows and Linux hosted reports exist.

## Empty callback checkpoints (#664)

`process.js` may skip an empty tick/Promise drain only when the private
`hasPendingPromiseJobs()` peek reports no jobs, unhandled rejections or late
handlers, and `__nonaRegexpVm.hasCheckpointCleanup` is false/absent. It still
performs the ordinary checkpoint whenever either queue has work.

The linked `weakref.js` wrapper sets `hasCheckpointCleanup` before returning
its drain; the host-backed `finalization-registry.js` wrapper does likewise.
`process.js` relies on that marker to retain ClearKeptObjects and finalization
scans even at empty checkpoints. Future drain wrappers with checkpoint side
effects must also set it. This is a private prelude contract, not a public API;
it does not bypass GC safepoints. See the native kept-object regression in
`tests/weakref.test.ts`, the selective FinalizationRegistry-only regression in
`tests/finalization-registry.test.ts`, and callback/rejection cases in
`tests/process-static.test.ts`.

## Measurements (#438)

Windows x64, `nona build probe.mjs -o probe.exe --target win32-x64
--print-link`, no `--link` and no `--full-runtime`, Node.js 22.23.2. _Before_
is `main` at `16371594` (v0.21.0). _After_ is the `issue-438` branch on top of
it. Every probe also links `moduleRecords`, which `.mjs` entry points need.

| Program                                                 | Before (bytes) | Parts linked before                                                                | After (bytes) | Parts linked after |
| ------------------------------------------------------- | -------------: | ---------------------------------------------------------------------------------- | ------------: | ------------------ |
| `console.log("hello");`                                 |      1,296,384 | —                                                                                  |     1,296,384 | —                  |
| `console.log("normalize");`                             |      1,954,816 | `unicodeNormalization` (`"normalize" inside a string`)                             |     1,296,384 | —                  |
| `console.log("\\p{L}");`                                |      2,985,984 | `regexp`, `unicodeProperties` (`a \p{…} escape inside a string`), `regexpProtocol` |     1,296,384 | —                  |
| `console.log("link");`                                  |      1,357,824 | `annexB` (`"link" in a string`)                                                    |     1,296,384 | —                  |
| `const bold = 1, small = 2; console.log(bold + small);` |      1,357,824 | `annexB` (`"bold" in the source`)                                                  |     1,296,896 | —                  |
