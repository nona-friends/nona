# Test262 baseline

The runner uses the upstream Test262 revision
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`. It intentionally does not
vendor Test262 into this repository. On Windows x64:

```powershell
git clone --depth 1 --filter=blob:none --sparse https://github.com/tc39/test262.git work/test262
git -C work/test262 sparse-checkout set harness test/language/expressions/coalesce test/language/expressions/arrow-function test/language/expressions/array test/language/expressions/call test/language/expressions/new test/language/expressions/template-literal test/language/rest-parameters test/language/statements/function test/language/statements/for-in test/language/statements/for-of test/built-ins/Symbol test/built-ins/Array/prototype/includes test/built-ins/Array/prototype/pop test/built-ins/Math/pow test/built-ins/Math/min test/built-ins/Math/max test/built-ins/Math/abs test/built-ins/Math/sign test/built-ins/Math/sqrt test/built-ins/Math/trunc test/built-ins/Math/floor test/built-ins/Math/ceil test/built-ins/Math/round test/built-ins/String/prototype/includes test/built-ins/Number/isFinite test/built-ins/Number/isInteger test/built-ins/Number/isNaN test/built-ins/Number/isSafeInteger
git -C work/test262 rev-parse HEAD
git -C work/test262 sparse-checkout add test/built-ins/Math/imul test/built-ins/Math/clz32
# optional: Intl (see docs/intl.md); intl402 tests also need the harness testIntl.js
git -C work/test262 sparse-checkout add test/intl402
npm ci
npm run test262:smoke
node scripts/test262-smoke.mjs language/expressions/coalesce
```

The same runner also works on Linux x64: it then compiles `linux-x64` ELF
images instead of PE files and retries the transient `ETXTBSY` exec race that
worker threads can cause on Linux. Set `TEST262_DELETE_BINARIES=1` to remove
each compiled test image after it runs; large catalogs otherwise leave several
gigabytes in `work/test262-smoke`.

Tests are compiled like any program: the RegExp engine and the Unicode tables
are linked only when a test can reach them ([#62](https://github.com/40oleg/nona/issues/62)).
Set `TEST262_FULL_RUNTIME=1` to link the whole runtime into every test.
Locale tables require a separate opt-in. `TEST262_INTL_LOCALES` takes the
same comma-separated list as `--intl-locales` and records the normalized
selection in the report. The [focused Intl cases](intl.md#focused-test262-and-cldr-checks)
use `en,ru` without the `post-es2020` filter to include `Intl.Locale-info`.

The checkout must be at the pinned revision. If upstream HEAD has advanced,
fetch/check out that exact commit before running. `TEST262_ROOT` selects a
different checkout and `TEST262_REPORT` selects a different JSON report path.
`TEST262_JOBS` runs up to eight worker threads in parallel (the default is one)
and preserves the report order. For example, set `TEST262_JOBS=4` before a
large catalog run.
`TEST262_PATH_FILTER` includes matching paths; `TEST262_EXCLUDE_PATH_FILTER`
omits matching paths. Both are literal substring filters.
The no-argument command runs the reviewed manifest in
`tests/test262-smoke.json`; a relative directory argument runs every `.js`
file beneath that Test262 group. Reports distinguish compile failures, runtime
failures, and skips.

## Full audits

`scripts/test262-audit.ps1` (Windows) and `scripts/test262-audit.sh` (Linux)
run every Test262 directory under `language/`, `annexB/` and `built-ins/` with
`TEST262_EXCLUDE_FEATURES=post-es2020`, one report per directory in
`work/test262-audit` (resumable). `-Dirs 'a,b' -Tag r1` (PowerShell) or
`TAG=r1 scripts/test262-audit.sh <out> a b` reruns selected directories into a
subdirectory whose results override the full run. Summarize and classify:

```
node scripts/test262-summary.mjs work/test262-audit --others work/others.txt
node scripts/test262-summary.mjs work/test262-audit --compare work/previous-audit
```

The summary classifies each failure as `eval` (the test uses eval; with
compile-time eval sources these are mostly run-time sources, `$262.evalScript`
or other realms; run-time sources are the intentional exception of
[`es2020-contract.md`](es2020-contract.md), [#11](https://github.com/40oleg/nona/issues/11)), `post` (post-ES2020 semantics under an older or missing
feature tag) or `other`, and lists `other` files (`--evals <file>` lists the
eval ones). `TEST262_FILE_LIST=<file>` restricts a run of
`scripts/test262-smoke.mjs <group>` to the listed paths, for example to rerun
such a list. A checkout without git
metadata (for example one copied to another machine) is accepted when
`work/test262/.nona-test262-revision` contains the pinned commit hash; line
terminator tests then read the files directly.

## Array change-by-copy methods

The `change-array-by-copy` tests are excluded by `post-es2020`, so the full
audit does not run them. The `Array` methods `toSorted`, `toReversed`,
`toSpliced` and `with` (and their `Symbol.unscopables` entries) are checked by
running their directories explicitly against the pinned revision (Windows x64,
#308; `TEST262_EXCLUDE_FEATURES` unset):

```
node scripts/test262-smoke.mjs built-ins/Array/prototype/toSorted
node scripts/test262-smoke.mjs built-ins/Array/prototype/toReversed
node scripts/test262-smoke.mjs built-ins/Array/prototype/toSpliced
node scripts/test262-smoke.mjs built-ins/Array/prototype/with
node scripts/test262-smoke.mjs built-ins/Array/prototype/Symbol.unscopables
```

| Directory                                      | Passed / applicable | Remaining failures |
| ---------------------------------------------- | ------------------- | ------------------ |
| `built-ins/Array/prototype/toSorted`           | 21 / 21             | none               |
| `built-ins/Array/prototype/toReversed`         | 17 / 17             | none               |
| `built-ins/Array/prototype/toSpliced`          | 30 / 30             | none               |
| `built-ins/Array/prototype/with`               | 21 / 21             | none               |
| `built-ins/Array/prototype/Symbol.unscopables` | 5 / 5               | none               |

The `%TypedArray%.prototype` variants (`toReversed`, `toSorted`, `with`) are not
implemented; their tests stay excluded by `post-es2020`.

## Semantics newer than ES2020 in the pinned Test262

The pinned Test262 (2026) sometimes asserts behaviour introduced after ES2020
without a post-ES2020 feature tag. Policy (issue #17): where a later edition
only removed an observable ES2020 quirk that programs do not depend on, Nona
follows the pinned Test262; everything else stays ES2020 and is classified
`post` by `scripts/test262-summary.mjs` or listed as a known deviation.
Following Test262:

- TypedArray `[[Set]]`, `[[GetOwnProperty]]` and `[[DefineOwnProperty]]`
  (ES2021/ES2022): the value is converted first; an invalid index or a detached
  buffer then ignores the write and reports success; a detached buffer has no
  own elements; with a Receiver other than the TypedArray, an invalid index has
  no effect and a valid one is OrdinarySet on the Receiver.
- `String.prototype.{replace,split,match,matchAll,search}` do not look up
  Symbol-keyed methods on primitive arguments (ES2025).
- RegExp duplicate named groups in different alternatives (ES2025, #319). Of
  the 19 tests with the `regexp-duplicate-named-groups` feature tag, 16 pass;
  the three that also need match indices (`regexp-match-indices`, the `d`
  flag, not implemented) are classified `post`:
  `built-ins/RegExp/named-groups/duplicate-names-match-indices.js`,
  `built-ins/RegExp/prototype/exec/duplicate-named-indices-groups-properties.js`
  and `built-ins/String/prototype/match/duplicate-named-indices-groups-properties.js`.
- Annex B call-expression assignment targets throw ReferenceError at run time
  in sloppy code and are early errors in strict code (ES2022 web reality).

Kept at ES2020 (failures classified `post`): `Error.prototype.stack`,
and the other features in `postEs2020Features`. Remaining known
deviations are listed per catalog in `docs/history/pr5-es2020-remaining-work.md` and
the release status. RegExp match indices (`d` flag, ES2022) are supported; see below.

## RegExp match indices (ES2022, #307)

The `d` flag, `RegExp.prototype.hasIndices` and the `indices` array of `exec`,
`match` and `matchAll` results are implemented. The pinned Test262 directories
pass as follows (runner: `TEST262_JOBS=2 node scripts/test262-smoke.mjs <dir>`
on Windows x64; the table lists every failure in these directories):

| Directory                                                                      | Result | Remaining failures                                               |
| ------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------- |
| `built-ins/RegExp/match-indices`                                               | 14/14  | none                                                             |
| `built-ins/RegExp/prototype/hasIndices`                                        | 8/8    | none                                                             |
| `built-ins/RegExp/prototype/flags`                                             | 15/16  | `this-val-regexp.js`: `/./v` (`regexp-v-flag`, `post`)           |
| `built-ins/RegExp/duplicate-flags.js`                                          | 1/1    | none                                                             |
| `built-ins/RegExp/named-groups/duplicate-names-match-indices.js`               | 0/1    | duplicate named groups (`regexp-duplicate-named-groups`, `post`) |
| `built-ins/RegExp/prototype/exec/duplicate-named-indices-groups-properties.js` | 0/1    | duplicate named groups (`regexp-duplicate-named-groups`, `post`) |

Those three fail at compile time (`E_LEX`: the flag or the pattern is
rejected). Both features are in `postEs2020Features`, so
`TEST262_EXCLUDE_FEATURES=post-es2020` skips them and `test262-summary.mjs`
classifies them `post`.

Top-level await (ES2022, [#306](https://github.com/40oleg/nona/issues/306)) is
implemented and no longer classified `post`. With `TEST262_RUN_ASYNC=1`,
`language/module-code/top-level-await` passes 244 of 251 tests:

- `fulfillment-order.js`, `rejection-order.js` and
  `unobservable-global-async-evaluation-count-reset.js` use
  `Promise.withResolvers` (ES2024, feature `promise-with-resolvers`). With a
  local replacement for it they produce the order Test262 expects (Node.js 22
  differs in the last two).
- `await-dynamic-import-rejection.js`, `module-import-rejection.js`,
  `module-import-rejection-body.js` and `module-import-rejection-tick.js` are
  runtime-negative tests, which the adapter skips. Imported with `import()`
  they reject with the expected error type.

`language/expressions/dynamic-import` and the rest of `language/module-code`
fail only tests of later proposals (`import-defer`, `source-phase-imports`,
the `import()` options argument and duplicate keys of `import-attributes`).

The RegExp `v` flag (`unicodeSets`, #314) is supported. Every test with
`features: [regexp-v-flag]` (187 files, `built-ins/RegExp/unicodeSets`,
`property-escapes/generated/strings`, `prototype/unicodeSets` and the
String and `flags` tests) passes except two (185/187):
`prototype/flags/this-val-regexp.js` and
`prototype/unicodeSets/this-val-regexp.js` also use the `d` flag, so they stay
classified `post`.

Iterator helpers (ES2025, #322) are implemented, so `iterator-helpers` is no
longer in `postEs2020Features` (`iterator-sequencing`, `joint-iteration`,
`iterator-chunking`, `iterator-includes` and `Iterator.prototype.join` still
are). On the pinned revision (Windows x64, 2026-10-16) with
`TEST262_EXCLUDE_FEATURES=post-es2020`:

- `built-ins/Iterator`: 394 pass, 0 fail.
- The other files tagged `iterator-helpers`:
  `built-ins/Object/prototype/toString` 4 pass; `staging/sm/Iterator` 172
  pass, 2 fail. Both failures (`from/wrap-functions-on-other-global.js`,
  `prototype/iterator-helpers-from-other-global.js`) call one realm's helper
  methods on another realm's Iterator Helper or wrapper object. The internal
  slots live in a per-realm table, so the brand check throws a TypeError;
  sharing them across realms would need a native hook like the one the Promise
  job queue uses.

RegExp pattern modifiers (ES2025, `regexp-modifiers`, issue #320) are supported
and no longer in `postEs2020Features`: `built-ins/RegExp/regexp-modifiers`, the
modifier early errors in `built-ins/RegExp` and `language/literals/regexp` run
and pass (result recorded in commit `58ac9c40`; the full-directory counts are
not in the tables above yet).

Runner features added for the ES2020 gate (2026-09):

- `TEST262_TARGET=linux-x64` (default on Linux) links ELF images; module tests
  (`flags: [module]`) compile as a module graph with the harness as a classic
  script prelude; resolution-negative module tests expect a compile error.
- `TEST262_EXCLUDE_FEATURES=post-es2020` expands to the list of feature tags
  introduced after ES2020 (see `postEs2020Features` in the script), plus
  `error-stack-accessor` and the non-standard `caller` extension.
- `$262.createRealm` is compiled in when the test mentions it (up to three
  realms). Functions made with `other.Function("literal source")` run in
  `other`'s realm (realm-local code cloned per realm, see
  `src/frontend/dynamic-functions.ts`), and so do `other.eval("literal source")`
  (`src/frontend/eval-aot.ts`, including the `Function(...)` and nested evals
  in that source) and `Reflect.construct(C, [literals], newTarget)` with `C` a
  variable holding another realm's dynamic function constructor; `$262.agent` programs are extracted from static templates (loop
  counters, top-level constants and `$262.agent.timeouts` are folded) and
  compiled into the image as agent threads. `CanBlockIsFalse` tests are skipped
  because the main agent can block.
- Computed `import()` specifiers may load the test's `_FIXTURE.js` files named
  in its source (`ModuleHost.candidates`).
- A compiler exception is reported as that file's failure
  (`phase: compiler-crash`) instead of stopping the run.

This is a **baseline adapter**, not the full Test262 harness: raw and
runtime-negative tests are currently skipped with reasons. Parse-negative
tests pass when Nona rejects source with a compiler diagnostic; the adapter does
not yet check diagnostic type equivalence. It runs positive
script tests with the standard `sta.js`/`assert.js` harness and declared
`includes`. Before a conformance claim, the adapter must support all applicable
metadata modes and both strict/sloppy variants, then run all applicable groups.
The repository's ordinary native tests still provide the primary regression
gate during this phase. Run tests and the oracle with Node 26 as required by
`package.json`; Node 22 differs in observable function metadata and may fail
when a test seals its global object.

The 2026-09-26 positive runtime smoke manifest includes default parameter
and spread cases; its current counts are recorded in the development log.
Broader raw groups on the pinned revision have 72 pass / 26 fail for
`built-ins/Symbol`, 85 pass / 34 fail for `language/statements/for-in`, and
142 pass / 607 fail / 2 skip for `language/statements/for-of`. These groups
include cases outside the implemented subset and cases added after ES2020;
the raw counts are diagnostic, not ES2020 conformance percentages.
`built-ins/Array/prototype/includes` has 27 pass / 3 fail / 0 skip; the
three failing cases include `resizableArrayBufferUtils.js`, which builds its
typed array subclasses with `new Function` (the documented `eval` exception),
and pass with that helper replaced by class expressions.
`built-ins/Math/pow` has 28 pass / 0 fail / 0 skip after adding the
ES2020 Math constants.
`built-ins/Math/min` and `built-ins/Math/max` each have 10 pass / 0 fail /
0 skip, including conversion of every argument and signed zero ordering.
`built-ins/String/prototype/includes` has 25 pass / 2 fail / 0 skip;
the failing cases contain RegExp literals, which are not yet supported.
`built-ins/String/prototype/padStart` and `padEnd` each have 13 pass /
0 fail / 0 skip, including conversion order and descriptor checks.
`built-ins/String/prototype/indexOf` has 44 pass / 3 fail / 0 skip; the
remaining cases depend on `eval` or BigInt.
`built-ins/String/prototype/lastIndexOf` has 25 pass / 0 fail / 0 skip.
`built-ins/String/fromCharCode` has 16 pass / 1 fail / 0 skip;
the remaining case requires BigInt.
`built-ins/Array/prototype/indexOf` has 197 pass / 4 fail / 0 skip, and
`lastIndexOf` has 195 pass / 3 fail / 0 skip. Every remaining case includes
`resizableArrayBufferUtils.js` (the `eval` exception above); with the helper
replaced by class expressions both directories pass completely.
Global `isFinite` has 15 pass / 0 fail / 0 skip. Global `isNaN` has 14 pass /
1 fail / 0 skip; the remaining case uses `Array.prototype.forEach` in its
test harness body.
`built-ins/Array/prototype/pop` has 23 pass / 0 fail / 0 skip after adding
the ES2020 Number constants.
The four `Number.isFinite/isInteger/isNaN/isSafeInteger` groups have
8/9/7/10 pass respectively, with no failures or skips.
`language/rest-parameters` has 11 pass / 0 fail / 0 skip after destructuring
parameters and class methods.
After default parameter support, `language/expressions/arrow-function` has
147 pass / 196 fail / 0 skip; all 9 `dflt-params` cases in that group pass.
With array and object literal spread, `language/expressions/array` has
50 pass / 2 fail / 0 skip. The two remaining cases require generators.
With call and construction spread, `language/expressions/call` has 72 pass /
20 fail / 0 skip and `language/expressions/new` has 54 pass / 5 fail /
0 skip. Among the `spread-*` cases, only two in each group fail to compile
because they require generators. Other group failures involve unrelated
unsupported features, including `eval`.
The `Math.abs/sign/sqrt/trunc/floor/ceil/round` groups pass 8/5/10/12/11/11/11
tests respectively, with no failures or skips.
The `Math.imul` and `Math.clz32` groups pass 5/5 and 10/10 respectively.
After array and object binding patterns, the three declaration groups
`language/statements/variable/dstr`, `let/dstr`, and `const/dstr` pass
79/97, 77/93, and 77/93 cases respectively. Every remaining case fails to
compile because it uses generators or classes. These are selected Test262
groups, not an ES2020 conformance percentage.
`language/destructuring/binding/syntax` has 12 pass / 2 fail; both remaining
cases require generator and async syntax. `language/expressions/assignment/dstr`
has 323 pass / 45 compile failures / 0 runtime failures; those compile
failures require generators or classes.
The selected class groups `language/statements/class/method` and
`method-static` each pass 20/20. `language/statements/class/definition` has
46 pass / 17 compile failures / 2 skips; the remaining cases require syntax
outside the current class subset, including generators and async methods.

On 2026-09-25 the `language/expressions/coalesce` group produced 21 pass,
3 fail, 0 skip. One failure requires the missing `Symbol` type; two exercise
proper tail calls in strict code and overflow the native stack. Four
parse-negative cases passed via compiler rejection. These are tracked
missing capabilities, not evidence that `??` itself is generally broken.

On 2026-09-26 the complete pinned `built-ins/parseInt` and
`built-ins/parseFloat` groups passed 55/55 and 54/54. The initial full
`built-ins/Array` run had 2632 pass, 360 fail, 90 skip out of 3082;
all 90 skips are `Array.fromAsync` tests (an API after ES2020);
it exposed an iterator completion bug and five sparse-array timeouts,
which have since been fixed. The repeat full Array run has 2640 pass,
352 fail, 90 skip. Each remaining failure has a recorded prerequisite in
[the v0.4 deferral list](history/v0.4-array-deferred.json): 150 post-ES2020 API
cases, 72 resizable-buffer cases, and 130 other future dependencies or
the documented `eval` exception. The positive manifest passes 100/100.
Since [#315](https://github.com/40oleg/nona/issues/315) the 82
`resizable-arraybuffer` tests in `built-ins/Array` pass 11/82; the other 71
include `resizableArrayBufferUtils.js` and are classified `eval` (they pass
with the helper replaced by class expressions).

After v0.4.0, the complete `built-ins/String/fromCodePoint` group passes
11/11. One case is retained in the pinned smoke manifest; the manifest
passed 101/101 at that checkpoint.

The complete `built-ins/String/raw` group passes 30/30. Its tagged-template
case is included in the pinned positive smoke manifest.
The updated manifest passes 102/102; Windows and Linux compatible examples
pass 54/54 each.

The complete `built-ins/String/prototype/concat` group passes 22/22.
One case is included in the positive smoke manifest.
The updated manifest passes 103/103; Windows and Linux compatible examples
pass 55/55 each.

The `built-ins/String/prototype/toUpperCase` group has 24 pass / 2 fail /
0 skip. The two failures require `RegExp` and direct `eval`, both tracked
outside v0.5. The Unicode special-casing case is in the positive smoke
manifest, now 104/104. Windows and Linux compatible examples pass 56/56 each.

The `built-ins/String/prototype/toLowerCase` group has 28 pass / 2 fail /
0 skip. Its two failures also require `RegExp` and direct `eval`.
Final Sigma conditional mapping, including `Case_Ignorable` characters,
passes. The positive smoke manifest is 105/105; compatible examples are
57/57 on Windows and Linux.

The complete `built-ins/Number/prototype/toFixed` group has 15 pass /
1 fail / 0 skip. The failing case uses BigInt, scheduled for v0.8.
The exactness case is in the positive smoke manifest, now 106/106;
compatible examples pass 58/58 on Windows and Linux.

The complete `built-ins/Number/prototype/toExponential` and
`built-ins/Number/prototype/toPrecision` groups pass 15/15 and 17/17.
Their regular-value cases are in the positive smoke manifest, now 108/108.
Compatible examples pass 59/59 on Windows and Linux.

An initial full `built-ins/Math` run before the trigonometric additions
had 176 pass / 151 fail out of 327. Most failures are missing ES2020
transcendental functions; `f16round` and `sumPrecise` are later APIs.
The complete `Math.sin`, `Math.cos`, and `Math.tan` groups now pass
8/8, 9/9, and 9/9. Positive smoke is 111/111; compatible examples
pass 60/60 on Windows and Linux.

The complete `Math.log`, `Math.log2`, and `Math.log10` groups pass
9/9, 5/5, and 5/5. Positive smoke is 114/114; compatible examples
pass 61/61 on Windows and Linux.

The complete `Math.exp` and `Math.expm1` groups pass 9/9 and 5/5.
Positive smoke is 116/116; compatible examples pass 62/62 on Windows
and Linux.

The complete `Math.atan` and `Math.atan2` groups pass 7/7 and 11/11.
Positive smoke is 118/118; compatible examples pass 63/63 on Windows
and Linux.

The complete `Math.log1p` group passes 5/5. Positive smoke is 119/119;
compatible examples pass 64/64 on Windows and Linux.

The complete `Math.cbrt` group passes 5/5. Positive smoke is 120/120;
compatible examples pass 65/65 on Windows and Linux.

The complete `Math.asin` and `Math.acos` groups pass 9/9 and 8/8.
Positive smoke is 122/122; compatible examples pass 66/66 on Windows
and Linux.

The complete `encodeURI` and `encodeURIComponent` groups pass 31/31
each. Positive smoke is 124/124; compatible examples pass 67/67
on Windows and Linux.

The complete `decodeURI` and `decodeURIComponent` groups pass 55/55
and 56/56. Positive smoke is 126/126; compatible examples pass
68/68 on Windows and Linux.

The complete `Math.atanh` group passes 5/5. Positive smoke is 127/127;
compatible examples pass 69/69 on Windows and Linux. The full native
test run after URI work had 1632 passes, 27 skips, and zero failures.

The complete `Math.asinh` and `Math.acosh` groups pass 5/5 and 7/7.
Positive smoke is 129/129; compatible examples pass 70/70 on Windows
and Linux.

The complete `Math.sinh`, `Math.cosh`, and `Math.tanh` groups pass
5/5 each. Positive smoke is 132/132; compatible examples pass 71/71
on Windows and Linux.

A full `built-ins/Math` run now has 312 passes and 15 failures out of 327. All 15 failures concern `Math.f16round` and `Math.sumPrecise`,
which were later than ES2020 at the time; `Math.f16round` is implemented now (see below). This does not measure transcendental accuracy for arbitrary finite
inputs. Large-angle reduction for `sin`, `cos`, and `tan` was added
after this run and verified against Node.js 26 across binary exponents.

`String.prototype.toLocaleLowerCase` and `toLocaleUpperCase` pass
26/28 and 24/26. The four remaining tests require RegExp or eval.
Positive smoke is 134/134; compatible examples pass 72/72 on
Windows and Linux. Locale-specific mappings beyond the default Unicode
mapping remain to be evaluated.

`String.prototype.split` passes 86/120 Test262 cases. The remaining
34 require RegExp, BigInt, or eval. String-only separators, limits,
primitive separators, and custom `Symbol.split` hooks are checked.
Positive smoke is 137/137; compatible examples pass 73/73 on
Windows and Linux.

Large-angle `Math.sin`, `Math.cos`, and `Math.tan` now use a 1152-bit
fixed-point table of `2/pi`. Native tests pass 48/48, including 80
deterministic finite values across exponents 63–1022. Compatible
examples pass 74/74 on Windows and Linux.

`String.prototype.replace` passes 24/55 Test262 cases. The remaining
31 require RegExp, BigInt, or dynamic function construction. String
search, functional replacement, replacement patterns, and custom
`Symbol.replace` are covered. Positive smoke is 140/140; compatible
examples pass 75/75 on Windows and Linux.

Resizable and transferable ArrayBuffers and growable SharedArrayBuffers
([#315](https://github.com/40oleg/nona/issues/315)) are supported, so
`resizable-arraybuffer` and `arraybuffer-transfer` are no longer in
`postEs2020Features`. With `TEST262_EXCLUDE_FEATURES=post-es2020`,
`built-ins/ArrayBuffer` passes 192/192, `built-ins/SharedArrayBuffer` 104/104,
`built-ins/DataView` 506/506 and `built-ins/Atomics` 272/272 (2 skips). The
whole `built-ins/TypedArray` directory, without exclusions, passed 1304/1453 before the change-by-copy methods landed:
98 tests include
`resizableArrayBufferUtils.js`, whose `subClass` helper creates
`MyUint8Array`, `MyFloat32Array` and `MyBigInt64Array` with `new Function` from a
string built at run time (the documented dynamic function exception;
`scripts/test262-summary.mjs` classifies them `eval`). With that helper
replaced by class expressions, all 304 tests that use the feature in
`built-ins/Array`, `built-ins/TypedArray` and `built-ins/TypedArrayConstructors`
pass except the 10 `TypedArray.prototype.with` tests. The Array
`includes`, `indexOf`, `lastIndexOf`, `sort` and `toLocaleString` cases
attributed to resizable buffers above are among them.

Symbols as WeakMap keys and WeakSet values (ES2023, [#310](https://github.com/40oleg/nona/issues/310)):
the `symbols-as-weakmap-keys` tag is no longer in `postEs2020Features`.
On 2026-10-16 (Windows x64, `TEST262_EXCLUDE_FEATURES=post-es2020`)
`built-ins/WeakMap` passes 102/102 and `built-ins/WeakSet` 85/85, with no
failures or skips. `WeakRef` and `FinalizationRegistry` remain excluded
because those globals do not exist.

## Half-precision floats ([#321](https://github.com/40oleg/nona/issues/321))

The `Float16Array` feature tag is no longer excluded by `post-es2020`, and the
harness includes `Float16Array` in every `testWithTypedArrayConstructors` run.
At the pinned revision on Windows x64 (`TEST262_EXCLUDE_FEATURES=post-es2020`):
`built-ins/Math/f16round` 5/5, `built-ins/DataView/prototype/getFloat16` 20/20,
`setFloat16` 22/22, `built-ins/DataView` 520/520,
`built-ins/TypedArrayConstructors` 728/728 and `built-ins/TypedArray` 1192/1192,
with no failures to classify. Tests that need resizable or immutable
ArrayBuffers are not part of these counts: those features stay excluded.
