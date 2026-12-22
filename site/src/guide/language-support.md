# Language support

Nona targets the ECMA-262 11th edition (ES2020) with documented exceptions. This page summarises what is supported in **v0.39.0**. The Test262 numbers come from the last full audit (v0.8.0) of the pinned revision described on the [Test262](/reference/test262) page.

**Supported** means implemented and covered by unit tests and Test262 within the limits in the Notes column. An older per-feature matrix with test names, last checked for v0.5.0, is archived in [`docs/history/language-support.md`](https://github.com/40oleg/nona/blob/main/docs/history/language-support.md) (Russian).

## Language

| Area                         | Status    | Notes                                                                                                                                                                                                                                                                                               |
| ---------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lexical grammar and literals | Supported | Decimal, hex, binary, octal and BigInt literals, Unicode escapes in identifiers and strings, template literals. Annex B legacy octal and HTML-like comments in sloppy scripts.                                                                                                                      |
| `var`, `let`, `const`, TDZ   | Supported | Hoisting, block scope, per-iteration bindings, declaration conflicts as early errors.                                                                                                                                                                                                               |
| Functions                    | Supported | Declarations and expressions, closures, `arguments` (mapped and unmapped), default and rest parameters, destructuring parameters, `this`, `new.target`, `Function.prototype.toString` with exact source text.                                                                                       |
| Arrow functions              | Supported | Lexical `this`, `arguments`, `new.target` and `super`; `async` arrows.                                                                                                                                                                                                                              |
| Classes                      | Supported | Declarations and expressions, constructors, instance and static methods and accessors, computed names, inheritance including built-ins and `extends null`, `super()` and `super.x`. ES2022 class elements: public and private fields, private methods and accessors, static blocks and `#x in obj`. |
| Destructuring, spread        | Supported | Declarations, assignments, parameters, `for-in`/`for-of` targets; array, object, call and `new` spread.                                                                                                                                                                                             |
| Iterators and generators     | Supported | The iterator protocol, `for-of`, generator functions and methods, `yield*`, `return`/`throw` and the ES2025 iterator helpers (`Iterator`, `Iterator.from`, `map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`, `every`, `find`).                                    |
| Async functions              | Supported | Async functions, arrows and methods, `await`, async generators and `for await`, with the ES2020 job order.                                                                                                                                                                                          |
| Operators                    | Supported | Including `**`, optional chaining, `??`, `delete`, `in`, `instanceof` with `Symbol.hasInstance`, BigInt arithmetic and comparisons.                                                                                                                                                                 |
| Control flow                 | Supported | All statements, labels, `try`/`catch`/`finally` with completion values, `switch`, `debugger` (no-op).                                                                                                                                                                                               |
| Strict mode                  | Supported | Directive prologues, strict `this`, early errors and run-time restrictions.                                                                                                                                                                                                                         |
| `with`                       | Supported | Sloppy scripts only, with `Symbol.unscopables`.                                                                                                                                                                                                                                                     |
| Proper tail calls            | Supported | In strict code.                                                                                                                                                                                                                                                                                     |
| Modules                      | Supported | `import`/`export` in all forms, cycles, live bindings, namespace objects, `import.meta`, `import()` of modules known at compile time. Top-level `await` (ES2022) works in ES modules, and `import()` waits for it; scripts and CommonJS files still reject it.                                      |
| `eval`, `Function`           | Partial   | Source known at compile time is compiled ahead of time with full direct and indirect `eval` semantics; source computed at run time throws `EvalError`. See [Compatibility](/guide/compatibility#eval-and-function).                                                                                 |
| Annex B                      | Supported | Web-compatibility semantics for functions in blocks, `__proto__`, legacy RegExp syntax, `escape`/`unescape`, String HTML methods and more.                                                                                                                                                          |

## Built-ins

| Area                                     | Status    | Notes                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Object, Function, Boolean, Symbol, Error | Supported | Including property descriptors, integrity operations and the global and well-known symbols.                                                                                                                                                                                                                                                          |
| Number, Math, URI functions              | Supported | Shortest round-trip number formatting, `toFixed`/`toExponential`/`toPrecision`, all ES2020 `Math` functions.                                                                                                                                                                                                                                         |
| String                                   | Supported | ES2020 methods, Unicode normalization, `localeCompare` without ECMA-402 locale data.                                                                                                                                                                                                                                                                 |
| RegExp                                   | Supported | Named groups (the same name may repeat in different alternatives, ES2025), lookbehind, `s`, `u`, `v`, `y` and `g` flags, Unicode property escapes, `matchAll`, pattern modifiers `(?i:…)` (ES2025). The engine is a backtracking VM written as a prelude, with a linear-time fallback for patterns that backtrack excessively; it is slower than V8. |
| Array                                    | Supported | All ES2020 methods, species, holes and very large lengths.                                                                                                                                                                                                                                                                                           |
| Date, JSON                               | Supported | Date parsing and formatting in UTC and local time, `JSON.parse` with revivers, `JSON.stringify` with replacers and indentation.                                                                                                                                                                                                                      |
| Map, Set, WeakMap, WeakSet               | Supported | Ephemeron semantics for weak collections.                                                                                                                                                                                                                                                                                                            |
| ArrayBuffer, DataView, typed arrays      | Supported | All 11 typed array types including BigInt arrays, detachment, species, resizable ArrayBuffer and transfer, growable SharedArrayBuffer, length-tracking typed arrays and DataViews.                                                                                                                                                                   |
| SharedArrayBuffer, Atomics               | Supported | Including `Atomics.wait`/`notify` with worker agents (used by Test262).                                                                                                                                                                                                                                                                              |
| Proxy, Reflect                           | Supported | All traps and invariants.                                                                                                                                                                                                                                                                                                                            |
| Promise                                  | Supported | `all`, `allSettled`, `race`, `withResolvers`, `finally`, thenables and unhandled rejection reporting.                                                                                                                                                                                                                                                |
| `globalThis`, `console.log`              | Supported | `console.log` writes UTF-8 to standard output. `console.info` and `console.debug` do the same; `console.error` and `console.warn` write to standard error.                                                                                                                                                                                           |

## Beyond ES2020

Most features from later editions are not supported. Supported additions:

- ES2021: numeric separators, logical assignment (`&&=`, `||=`, `??=`), `Promise.any` and `AggregateError`, `String.prototype.replaceAll`, symbols as `WeakMap` keys and `WeakSet` values (non-registered symbols only), `WeakRef`, `FinalizationRegistry`, `Promise.try` (ES2025).
- ES2022: class fields, private methods and accessors, static blocks, `#x in obj`, `.at()`, `Object.hasOwn`, Error `cause`, and the RegExp `d` flag with match indices.
- ES2022: top-level `await` in ES modules, including the evaluation order of async modules, cycles and rejection propagation.
- ES2023: `findLast` and `findLastIndex`, and the change-by-copy methods `toSorted`, `toReversed`, `toSpliced` and `with` of `Array` (and the `%TypedArray%` variants of `toSorted`, `toReversed` and `with`).
- ES2024: `String.prototype.isWellFormed` and `toWellFormed`.
- ES2024: the RegExp `v` flag (`unicodeSets`): set operations `--` and `&&`, nested classes, `q{...}` and properties of strings such as `p{RGI_Emoji}`.
- ES2024: `Object.groupBy` and `Map.groupBy`.
- ES2024: resizable ArrayBuffer and transfer, growable SharedArrayBuffer, length-tracking typed arrays and DataViews.
- ES2025: `RegExp.escape`.
- ES2025: duplicate named capture groups in different alternatives of a pattern.
- ES2025: `Set.prototype.union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf` and `isDisjointFrom`.
- ES2025: RegExp pattern modifiers `(?i:…)`, `(?-i:…)` and `(?ims-ims:…)`, with the spec's early errors (a SyntaxError for a repeated or conflicting flag, `(?-:` or a missing colon).
- ES2025: `Float16Array`, `Math.f16round`, `DataView.prototype.getFloat16` and `setFloat16` (software round-to-nearest-even conversion).

Where the pinned Test262 revision already checks newer semantics for ES2020 features, Nona follows Test262; the [Test262](/reference/test262#semantics-newer-than-es2020-in-the-pinned-test262) page lists these cases.

Host APIs that are not part of ECMAScript — timers, `process`, `node:fs`, `TextEncoder`/`TextDecoder` and FFI — are described in the [Reference](/reference/modules).

## Test262 results

Last full pinned Test262 run, on Windows x64 for v0.8.0 (features from ES2020 and earlier, plus the supported later ones):

| Directory                    | Passed / applicable | Remaining failures                      |
| ---------------------------- | ------------------- | --------------------------------------- |
| `language/`                  | 22436 / 22492       | 44 `eval`, 1 newer semantics, 11 other  |
| `built-ins/`                 | 15868 / 15933       | 16 `eval`, 12 newer semantics, 37 other |
| `built-ins/Atomics` (agents) | 268 / 268           | —                                       |
| `annexB/`                    | 996 / 1016          | 20 `eval`                               |

"`eval`" failures use source text computed at run time, `$262.evalScript` or other realms; "newer semantics" tests check behaviour from later editions under an old or missing feature tag. The [status page](/guide/status) lists the remaining failures.

Script functions can shadow built-in and host global names such as `escape`, `unescape`, `process`, timers and `TextEncoder`/`TextDecoder`. Runtime initialization completes first; declarations install writable, enumerable, nonconfigurable global properties.
