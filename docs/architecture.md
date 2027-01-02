# Nona architecture

How the compiler and the runtime fit together. The numbers in the layout tables are asserted against the source by `tests/architecture-doc.test.ts`, so this page fails CI when a layout changes and is not updated. Older, per-release descriptions are in [`history/`](history/README.md); the current status is in [`status.md`](history/status.md) and the plan in [`roadmap.md`](roadmap.md).

## Overview

Nona compiles ES2020 JavaScript ahead of time into a native executable. There is no interpreter, no JIT and no libc: the executable contains the program, the runtime and the JavaScript parts of the built-ins, and talks to the operating system with direct system calls (Linux, macOS, FreeBSD, OpenBSD) or with imports from system DLLs (Windows).

| Target                       | OS               | Architecture | Format |
| ---------------------------- | ---------------- | ------------ | ------ |
| `win32-x64`, `win32-arm64`   | Windows          | x64, ARM64   | PE     |
| `linux-x64`, `linux-arm64`   | Linux            | x64, ARM64   | ELF    |
| `darwin-x64`, `darwin-arm64` | macOS            | x64, ARM64   | Mach-O |
| `freebsd-x64`, `openbsd-x64` | FreeBSD, OpenBSD | x64          | ELF    |

The target table is `src/target.ts`. `compile()` in `src/compiler.ts` is the single entry point used by the CLI (`src/cli.ts`), the tests, the playground and the self-hosted compiler.

```
source text
  -> lex           src/frontend/lexer.ts      tokens; records which runtime parts the source can reach
  -> parse         src/frontend/parser.ts     AST (src/frontend/ast.ts)
  -> eval/Function src/frontend/eval-aot.ts, dynamic-functions.ts   literal sources compiled in
  -> bind          src/frontend/binder.ts     scopes, modules, early errors
  -> lower         src/ir/lower.ts            ModuleIR (src/ir/model.ts), liveness and number inference
  -> generate      src/backend/x64/codegen.ts machine code for the whole image (program + runtime + preludes; operations.ts per function)
  -> link          src/backend/{pe,linux,darwin,bsd}/   PE, ELF or Mach-O file
```

`eval` and `Function` are compiled ahead of time when their source text is a compile-time constant; other sources throw `EvalError` (a permanent documented exception, [issue #11](https://github.com/40oleg/nona/issues/11), [ES2020 contract](es2020-contract.md)).

## Source layout

| Path                                                    | Contents                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/frontend/`                                         | Lexer, parser, binder, module graph loading, compile-time `eval`/`Function`, and the JavaScript implementations of the `node:*` modules                                                                                                                                                                                                 |
| `src/ir/`                                               | Lowering to the IR (`lower.ts`: the `lower()` driver and the final `Lowerer` class; `lower/`: the shared state and references, classes, calls, patterns, statements, expressions, operators, assignments and calls, and the entry points, as one class chain), liveness, location assignment and the IR optimization passes (see below) |
| `src/runtime/`                                          | The runtime: native routines emitted with `RuntimeBuilder`, the memory layouts, the GC, and the TypeScript side of the JavaScript preludes (`*-source.ts`)                                                                                                                                                                              |
| `src/lib/`                                              | The JavaScript compiled into executables: the runtime preludes (`runtime/*.js`) and the `node:*` module bodies (`modules/*.js`); `scripts/build.mjs` turns them into `src/lib/sources.generated.ts`                                                                                                                                     |
| `src/backend/x64/`                                      | The assembler and the code generator: `codegen.ts` assembles the image (runtime, base-image cache, host globals, entry code), `operations.ts` emits each IR function, `preludes.ts` selects and lowers the JavaScript preludes, `base-image.ts` caches the compiled runtime                                                             |
| `src/backend/arm64/`                                    | The ARM64 assembler and the Windows ARM64 bridge                                                                                                                                                                                                                                                                                        |
| `src/backend/machine/`                                  | The machine model the runtime emits code against: the target context (which assembler a compilation uses), the fragment/fixup/program model (`model.ts`) and the floating-point steps without an SSE2 instruction (`math.ts`)                                                                                                           |
| `src/backend/{pe,elf,macho}/`                           | File format writers                                                                                                                                                                                                                                                                                                                     |
| `src/backend/{linux,darwin,bsd}/`                       | Operating system adapters: entry code, system-call shims, linking                                                                                                                                                                                                                                                                       |
| `src/*.ts`                                              | The compiler driver (`compiler.ts`, `cli.ts`), targets, diagnostics, and data shared by the layers: the optional runtime parts and their triggers (`link.ts`), object model limits (`shape-limits.ts`), the lexer's RegExp literal validator (`regexp-validator.ts`)                                                                    |
| `tests/`                                                | Unit and integration tests; probe programs are in `tests/probes/`                                                                                                                                                                                                                                                                       |
| `scripts/`, `bench/`, `site/`, `programs/`, `examples/` | Build and audit scripts, benchmarks, the documentation site, the program corpus and examples                                                                                                                                                                                                                                            |

Source files stay below 60 KiB and lines below 200 characters (`tests/source-budget.test.ts`); files that were larger when the budget was introduced are listed in `tests/source-budget.json` and may only shrink.

Layer direction: `src/frontend/` and `src/ir/` import nothing from `src/runtime/` or `src/backend/`, `src/runtime/` imports nothing from `src/frontend/`, and value imports form no cycles (`tests/module-boundaries.test.ts`). The backend compiles the JavaScript preludes with the frontend.

## Values and memory

A `Value` is 16 bytes: a tag and a payload. Numbers are unboxed doubles in the payload; strings and objects are pointers. Only String and Object payloads are GC roots.

A string record is its length word followed by UTF-16 code units. A long `+` result is a _rope_ (`src/runtime/strings.ts`): a record of heap kind `HeapKind.rope` whose length word carries bit 62 (`ropeTag`) and which points at its two halves instead of holding units. Ropes are confined to compiled code: a frame slot or a script-level global may hold one and pass it to `+`, a copy, `typeof`, `!` or a `.length` read; before any other operation reads a slot the code generator flattens it in place (`rt.flattenValue`), so the runtime, the preludes and the host only ever see flat records. The flat copy replaces the rope's left half (right becomes 0), so a rope shared by several slots is copied once.

| Tag                      | Value |
| ------------------------ | ----- |
| `ValueTag.Undefined`     | 0     |
| `ValueTag.Null`          | 1     |
| `ValueTag.Boolean`       | 2     |
| `ValueTag.Number`        | 3     |
| `ValueTag.String`        | 4     |
| `ValueTag.Object`        | 5     |
| `ValueTag.Symbol`        | 6     |
| `ValueTag.BigInt`        | 7     |
| `ValueTag.Uninitialized` | 255   |

The collector is a precise, non-moving mark and sweep (`src/runtime/gc.ts`). Every heap block starts with a header; the payload follows it.

| Heap header           | Offset |
| --------------------- | ------ |
| `HeapLayout.next`     | 0      |
| `HeapLayout.bytes`    | 8      |
| `HeapLayout.kind`     | 16     |
| `HeapLayout.marked`   | 24     |
| `HeapLayout.greyNext` | 32     |
| `HeapLayout.size`     | 40     |

| Block kind             | Value |
| ---------------------- | ----- |
| `HeapKind.raw`         | 0     |
| `HeapKind.object`      | 1     |
| `HeapKind.property`    | 2     |
| `HeapKind.cell`        | 3     |
| `HeapKind.environment` | 4     |
| `HeapKind.boundData`   | 5     |
| `HeapKind.valueList`   | 6     |
| `HeapKind.symbol`      | 7     |
| `HeapKind.mapEntry`    | 8     |
| `HeapKind.weakEntry`   | 9     |
| `HeapKind.rope`        | 10    |

Objects (`src/runtime/object-layout.ts`) come in two representations ([`object-model.md`](object-model.md)): plain objects made by literals, ordinary constructors and `JSON.parse` keep their named properties in 16-byte slots described by a shared shape (`shape`; the slots follow the header, the rest are in a value list in `keys`), and every other object keeps a linked list of property nodes with an optional index, an element table and a key filter. Property and element storage is the subject of issues #13, #36 and #114.

| Object payload            | Offset |
| ------------------------- | ------ |
| `ObjectLayout.kind`       | 0      |
| `ObjectLayout.properties` | 8      |
| `ObjectLayout.length`     | 16     |
| `ObjectLayout.prototype`  | 24     |
| `ObjectLayout.shape`      | 32     |
| `ObjectLayout.flags`      | 40     |
| `ObjectLayout.index`      | 48     |
| `ObjectLayout.elements`   | 56     |
| `ObjectLayout.keys`       | 64     |
| `ObjectLayout.size`       | 72     |

| Property node               | Offset |
| --------------------------- | ------ |
| `PropertyLayout.next`       | 0      |
| `PropertyLayout.key`        | 8      |
| `PropertyLayout.value`      | 16     |
| `PropertyLayout.attributes` | 32     |
| `PropertyLayout.getter`     | 40     |
| `PropertyLayout.setter`     | 56     |
| `PropertyLayout.size`       | 72     |

A function object is an object followed by the fields below (`src/runtime/functions.ts`); the offsets are measured from the start of the payload, so they begin at `ObjectLayout.size`.

| Function payload                  | Offset |
| --------------------------------- | ------ |
| `FunctionLayout.code`             | 72     |
| `FunctionLayout.environment`      | 80     |
| `FunctionLayout.constructable`    | 88     |
| `FunctionLayout.rawThis`          | 96     |
| `FunctionLayout.bound`            | 104    |
| `FunctionLayout.sourceText`       | 112    |
| `FunctionLayout.constructCode`    | 120    |
| `FunctionLayout.homeObject`       | 128    |
| `FunctionLayout.arrow`            | 136    |
| `FunctionLayout.lexicalThis`      | 144    |
| `FunctionLayout.lexicalNewTarget` | 160    |
| `FunctionLayout.generator`        | 176    |
| `FunctionLayout.realm`            | 184    |
| `FunctionLayout.instanceShape`    | 192    |
| `FunctionLayout.size`             | 200    |

[`runtime-memory.md`](runtime-memory.md) (Russian) describes the allocation, rooting and exception rules in detail; where its byte numbers differ from the tables above, the tables are right.

## IR optimization

The [Lean proof scope and acceptance criteria](formal-verification.md) distinguish
the checked pure, straight-line move-rule model from planned production-guard
correspondence and int32 remainder, mask and switch-dispatch proofs. When a
covered rule changes, review its assumptions, matching production tests and Lean
statement in the same PR. Model verification does not replace tests of the
production compiler or Node/native and OS integration checks.

`optimizeFunction()` in `src/ir/lower.ts` runs these passes on every function after lowering, in this order; `annotateDirectCalls()` then runs once over the module, followed by `inlineDirectCalls()`, which optimizes every caller it changes again, and the module-level `fuseArrayPipelines()`. Each pass keeps ECMAScript semantics exactly: it only uses facts that hold on every path, and an operation that could run user code (a conversion of an object, a getter, a Proxy trap) or throw is never assumed to be pure. The catalogue of further transformations and their correctness conditions is [#146](https://github.com/40oleg/nona/issues/146).

| Pass               | File                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dead-zone checks   | `initialization.ts`     | Drops `checkInitialized` of slots and globals that are definitely initialized (forward must-analysis over the CFG).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Constants          | `constants.ts`          | Forward must-analysis of slots holding a known primitive, over feasible edges only: folds unary and binary operations on known primitives (no BigInt; `**` only to exact integers; Number-to-String only for integers; strings up to 4096 units), turns copies of known slots into constants, turns branches on known conditions into jumps and removes blocks that become unreachable. Skips functions with an `arguments` object and the error slots of exception handlers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Control flow       | `control-flow.ts`       | A branch on `!x` branches on `x` with its targets swapped; an edge to an empty block that only jumps, or that branches on a value whose truthiness the edge already knows (the second test of a short-circuit condition), goes straight to the final target; unreachable blocks are removed and a block is merged into its only predecessor when that predecessor jumps to it (not across exception handlers).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Copies             | `copies.ts`             | Block-local copy forwarding; drops moves and pure operations (`!`, `typeof`, nullish and `typeof` tests, strict equality, operations on proven Numbers) whose result is dead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Scalar replacement | `scalar-replacement.ts` | Replaces an object literal with static keys ([#194](https://github.com/40oleg/nona/issues/194)) or an array literal with its element table by one slot per property when the object never escapes the function: every use is a read of a constant own data key (an array index below its length, or `length`) or a definition by the literal itself. A forward analysis proves each read sees the most recent object of the literal, so literals in loops and `let` bindings qualify. Property initializers still run in source order. A call, return, store, capture, comparison, `for-in`, spread, `delete` or alias mutation disqualifies the literal, as does a read of a missing key or index (it would read the prototype chain, where `Object.prototype` or `Array.prototype` may have a getter), direct `eval`/`with` (the function reaches its locals through cells and calls) and a mapped `arguments` object. Runs after the first copy-forwarding round, for up to three rounds, so a literal stored only into a replaced one goes too ([#236](https://github.com/40oleg/nona/issues/236)). Sinking the allocation of an escaping literal to the only path that uses it (item 21 of #146) is a follow-up. |
| Numbers            | `numbers.ts`            | Marks arithmetic and comparisons whose operands are proven Numbers (`numeric`), which the code generator emits without tag checks or runtime fallback. Numbers come from Number constants, operations on Numbers, operators that produce a Number or throw (unary `+` and `>>>` always; `- * / % ** & \| ^ << >>` and `~` with a Number operand, since a BigInt mixed with a Number throws) and the edge of a branch on `typeof x === 'number'` where the test holds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Moves              | `copies.ts`             | `t = op; x = t` with `t` dead becomes `x = op` for constants and Number operations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Direct calls       | `calls.ts`              | Annotates calls of known function declarations (a global every store fills with one declaration, or a captured declaration the binder knows nothing else writes: `readCell.function`); the code generator checks the callee and calls its code directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Inlining           | `inline.ts`             | Guarded inlining of small known callees (#235): a direct call of a plain program function, or a strict method candidate (#716), of at most `maxInlineCalleeSize` (30) operations, with no handler, closure, capture, `arguments`, `new.target`, `super` or self-call, becomes `isFunctionCode g, callee, code; branch g ? body : call` and both paths join. The body gets fresh slots and blocks (the call block's exception target), parameters copied from the arguments (missing ones undefined), locals undefined, `this` the evaluated strict receiver (or the global object/undefined for bare calls), `return` a copy into the call's destination. The caller is folded again, so `square(12)` becomes 144 on the inlined path. Bodies are inlined as they were before inlining (depth 1); budgets per caller (600 operations), per module (a quarter of its size, at least 2000) and a caller size limit bound the growth. Off with coverage and call statistics.                                                                                                                                                                                                                                             |

A temporary defined once by a constant has no frame location: the code generator keeps its Value in read-only data. Blocks are emitted in IR order, and a jump or the last conditional jump of a branch to the block emitted next is left out. A strict equality with an `undefined`, `null`, Boolean or Number constant operand is an inline tag test (with `ucomisd` for Numbers) instead of a call to `rt.strictEquals`; when the result only decides the block's branch, the test jumps to the branch targets directly. `switch` cases with such constants benefit the same way.

### Numeric array pipelines

[`src/ir/array-pipelines.ts`](../src/ir/array-pipelines.ts) owns the callback
and ordering proof for contiguous `map` → `reduce` chains with an optional
intermediate `filter`
([#719](https://github.com/nona-friends/nona/issues/719)). It reads the optimized
`FunctionIR` bodies across the module. The first implementation requires inline,
capture-free plain callback definitions within one block, a literal Number
initial accumulator, and no `thisArg`. Intermediate results must have exactly
their two expected uses as the next method's lookup receiver and call receiver.
They cannot escape through a binding, callback argument, handler or later block.

Each callback is one returning block with at most 32 operations and 128 slots.
For scalar callbacks only constants, copies, Number `+ - * / %`, unary
`+ -`, and Number comparisons
`< <= > >= === !==` qualify. Map and reduce return Numbers; filter returns a
Number or Boolean. The proof tracks operand types at every operation, including
parameter reassignment. It rejects heap/property reads, captures, unknown calls,
allocation, `arguments`, rest inspection, observable `this`, third map/filter
arguments, fourth reduce arguments, handlers and unsupported control flow.
The resulting expressions terminate and cannot invoke coercion hooks or throw
under the admitted inputs. No arithmetic is reassociated: NaN, signed zero and
the left-to-right accumulator sequence retain the existing Number semantics.

The mapper can also build homogeneous records
([#782](https://github.com/nona-friends/nona/issues/782)).
[`recordProjection`](../src/ir/scalar-replacement.ts) requires a final,
directly returned literal with distinct static keys and fully evaluated
own fields. The mapper proof requires Number fields. The optional filter
and the reducer may read them by static name, including repeated projections.
Those reads become copies from private mapper slots. The compiler skips
the record and intermediate array allocations
on the admitted edge. The reducer sees the compacted index after filtering
and the original index otherwise. A missing key, dynamic read, alias
of the record, mutation, identity test, use of the
intermediate array or effectful callback retains ordinary evaluation.

For explicit `rows.push({ key, id })` loops, [record sites](../src/backend/x64/record-sites.ts)
share one immutable layout descriptor per ordered key sequence, including
inlined producers. The literal allocator reserves exactly the inline fields
and keeps a normal GC-managed object for each row. After argument evaluation,
the emitter checks the intrinsic push function, array kind and resolved
shape, then asks `rt.arraySetFast` to append at the current length. A miss
uses the original call. Sorting and escaping references retain identity.
Named reads in other functions can project a whole tagged Value at a fixed
offset after a shape check. A same-shape mutation is visible on the next
load. Other shapes, accessors and deleted fields use the property cache.
This path never assumes immutable field values or elides an escaping object.

No callback/type facts cross block boundaries. A callback established on only
one branch, an intervening unknown call, a prototype write, or a species lookup
cannot establish eligibility. Chains inside loops are admitted anew on every
iteration. Analysis is bounded to 64 operations per candidate, eight sites per
original block, 128 sites per module, and callers of at most 512 blocks/20,000
operations. There is no speculative fact cache to invalidate across calls.

[`src/runtime/array-pipelines.ts`](../src/runtime/array-pipelines.ts) owns
admission. It checks an ordinary non-proxy array with no own named properties,
complete dense Number-tagged storage, no holes/indexed descriptor nodes, the
exact local Array/Object prototype chain, and no recorded indexed prototype
properties. It scans internal descriptor lists for the still-linked intrinsic
map/filter/reduce methods, Array prototype constructor, Array constructor
prototype, and default species getter. Their descriptor kinds and Values must
match. Deleted/recreated descriptors, shaped intrinsics, other realms, proxy
chains and custom species conservatively fall back. Scans are bounded to 256
nodes. Checks read memory without getters, proxy traps, materialization or
allocation. Callback code identities are validated with `isFunctionCode` and
checked by admission; names and arities alone never authorize fusion.
The guard takes the source, initial Number and two or three code-identity
results. Both variants conservatively check all three method descriptors.

All admission checks, including a full element-tag scan, precede the first
callback. The fast loop clones the proven expressions into fresh slots/blocks,
using source indices for map/filter and compacted indices for reduce. This
interleaving is allowed only because the callback proof excludes observable
effects, exceptions and intermediate identity. On any proof failure the stages
are retained; on any admission failure the original property lookups, argument
evaluation and calls execute in their original order with the original exception
target. Pure constants and capture-free closure creation may run speculatively;
no observable argument work is duplicated and no executed stage is replayed.
The ordinary fallback never inherits fast-path numeric assumptions.

`NONA_NO_ARRAY_PIPELINES=1` disables fusion in the compiler for comparisons;
`LowerOptions.arrayPipelines: false` does the same for IR clients. Coverage and
call statistics disable fusion, following the inlining convention. Transformed
callers drop stale loop representation annotations. The pass uses existing IR
and arithmetic operations; it changes no move/numeric backend rule. The
[Lean proof scope](formal-verification.md) does not establish fusion correctness.

[`tests/array-pipelines.test.ts`](../tests/array-pipelines.test.ts) checks
eligibility, original fallback structure, observable stage/index order, late
throws, intermediate mutations, prototype/callback facts at joins and loops,
and Node/native behavior with GC stress. Post-generation test instrumentation
counts fast admissions and completed array/backing allocations independently
of elapsed time; see the [benchmark protocol](../bench/README.md#numeric-array-pipelines).

### Guarded record scalar replacement (#717)

[`scalar-replacement.ts`](../src/ir/scalar-replacement.ts) also handles the
measured case of a small record-returning helper inlined into local own-key
reads. Its producer is the guarded inliner; its consumers are the ordinary
copy/liveness passes and every native backend. The fallback `invoke` and the
original callable helper retain materialization. See the
[investigation and measurement protocol](object-allocation-investigation-717.md).

The additional preconditions are deliberately narrow:

- The allocation has static own data keys and a combined `literal` value table;
  its initializers have already run in source order. Arrays and incremental
  literal construction use only the existing scalar-replacement rules.
- The copy-closed alias set has exactly one additional definition: an `invoke`
  in the false successor of its matching `isFunctionCode` guard. The true
  successor reaches the allocation without passing through that fallback.
  Other allocations, constants, arbitrary calls and conflicting joins reject it.
- Every object use is a constant own-key get, literal initialization, copy or
  TDZ check. At most eight property reads qualify, bounding added CFG growth.
  Escape, capture, identity observation, alias mutation, missing/inherited keys
  and dynamic keys retain materialization. Getter literals never qualify.
- The containing function has no handlers, exceptional successors or generator
  suspension. The original scalar pass can still optimize proven local literals
  inside a try; this extension excludes even apparently harmless handlers.

The forward analysis distinguishes current virtual objects, stale generations,
materialized fallback results, uninitialized bindings and other definitions.
At each allocation it invalidates aliases of the previous virtual generation;
every read must contain only current/fallback states. Copies snapshot both the
Value and a fresh Boolean provenance slot. Field slots are refreshed at each
allocation, after its initializer expressions. Virtual reads copy the matching
field; materialized reads execute the **original property operation at its
original point**, behind a provenance branch. Thus fallback getters, proxies,
external mutation, repeated reads and throws are never eagerly projected at a
join. A fallback result may be a primitive or undefined; its original get still
throws or boxes normally. No object is materialized from virtual fields later.

The inliner previews small consumers of literal-returning helpers. When their
own inlining/cleanup removes an allocation, it retains calls to those consumers
rather than copying their older body into a caller. This keeps inline depth one
and existing growth budgets: otherwise `main` could execute an old consumer
snapshot that still calls the allocating helper, despite a removed allocation
in the separately optimized consumer. Allocation-count regressions check that
the optimized path actually executes.

[`tests/scalar-replacement.test.ts`](../tests/scalar-replacement.test.ts),
[`tests/inlining.test.ts`](../tests/inlining.test.ts) and the
[completed-allocation tests](../tests/object-allocation-counter.test.ts) check
IR removal, retained materialization and Node agreement in ordinary/GC-stress
modes. These are production tests, **not a Lean proof of escape analysis**.
[`ProductionMoves.lean`](../verification/Nona/ProductionMoves.lean) covers the
unchanged downstream copy/liveness contracts; it does not model the heap,
provenance CFG fixed point, allocation elimination or operational exceptions.

### Numeric IR guarantee

The binary operation's optional `numeric` annotation in
[`src/ir/model.ts`](../src/ir/model.ts) guarantees that **both operands are
Numbers at that operation on every incoming path**. The producer is
[`src/ir/numbers.ts`](../src/ir/numbers.ts): `numberStates()` computes a forward
must-analysis, intersecting Number facts at control-flow joins, and
`markNumericOperations()` checks the facts at each operation before annotating
supported binary operators. A `typeof x === "number"` guard establishes a fact
only on the edge where it holds. Assignments update or invalidate that fact.
An exception handler receives only facts that hold throughout the protected
code, including operations in the block that installs the handler. The thrown
value replaces any previous fact about the handler's error slot.

The [array pipeline pass](#numeric-array-pipelines) is a second producer: it
annotates only the cloned expressions and induction updates dominated by its
full admission check. It proves Number operands from the guarded source and
initial accumulator, numeric callback inputs and its bounded expression proof.
No such annotation is added to the original generic stages.

The consumer is [`src/backend/x64/operations.ts`](../src/backend/x64/operations.ts).
For annotated addition, it uses `emitKnownNumberBinary()` to emit arithmetic
without operand tag checks or the generic runtime fallback. An unproven addition
must retain generic JavaScript behavior, including string concatenation.

The [numeric loop diagnosis for #720](numeric-loop-proof-720.md) records the
earlier boundary. After [typed loop versioning](#affine-typed-array-loops-782),
the optimizer repeats Number inference. The successful guard now excludes
BigInt views. It proves that an intrinsic length read and an in-bounds element
load carrying both `unchecked` and `typedAccess` return Numbers. Ordinary
properties, cells, global loads and the original loop retain their existing
rules. A join keeps only facts true on every incoming path.

```js
function guarded(x) {
    if (typeof x !== "number") return 0;
    return x * 2 + 1;
}

function reassigned(x) {
    if (typeof x === "number") {
        x = String(x);
    }
    return x + 1;
}
```

In `guarded`, both operands of `x * 2` are proven Numbers, as are its result and
the literal `1` used by the addition. Both operations qualify for `numeric`.
In `reassigned`, the guard's fact no longer holds after `x = String(x)`, and the
other incoming path provides no Number proof either. The final `x + 1` must stay
unannotated: `reassigned(3)` returns `"31"`.

[`tests/ir-number-facts.test.ts`](../tests/ir-number-facts.test.ts) confirms the
intended behavior: "operations on guarded and Number-producing values are inline
Number operations" asserts the guarded multiplication and addition annotations;
"values that may be strings, BigInts or reassigned are not Numbers" asserts the
absence of `numeric` on the reassigned addition. Its semantic test also compares
these functions with Node.js under GC stress.

### Register-resident Numbers (#424)

The last pass, `src/ir/representations.ts` (header comment: the proofs), annotates the IR; `src/backend/x64/register-loops.ts` (header comment: the code shape) and `operations.ts` use it. It changes no operation.

- **Eligible slots.** Inside a natural loop, a slot is unboxed when every definition in the loop produces a Number (`numbers.ts`) or copies an eligible slot, and it holds a Number on every entry. Int32 induction variables (`i++`, `i--`, `i += c`, compared with a bound in the direction of the step) and integer temporaries (`& | ^ << >>` results) live in GPRs R12–R15; the other written doubles in XMM2–XMM4. Loops that push or are entered by an exception handler, suspend (generators, `await`), have slots live into a handler, or belong to functions with a mapped `arguments` object or very large functions are not planned.
- **No deopt guards.** The int32 range of a counter is proven by induction from the loop test (`i < bound`, `bound <= 2^31 - step`). When it depends on a bound that is not a constant, a single test on loop entry (the bound is an integral Number within the limit) selects the register copy or the unchanged loop; nothing is checked or deoptimized inside the loop, and the loop is emitted twice (executables grow by about 2%). Doubles keep their IEEE operations, so NaN, the infinities and -0 behave as before; an int32 slot never holds -0.
- **GC and exceptions.** Numbers are not roots (the collector scans only String and Object payloads), so a register needs no stack map entry. Before every call the loop makes (runtime calls, safepoint polls, gcStress collections, slow paths, throws), before an operation without a register form, on every loop exit and before a return, each live register slot is written back as a boxed Number into its frame slot, so stack maps, the runtime and handlers outside the loop see ordinary Values; the GPRs are saved on entry and restored on exits, and an exception leaving the loop restores them from the handler record.
- Tests: `tests/unboxed-numbers.test.ts`, `tests/register-loops.test.ts`; measurements: [docs/perf-cpp-gaps.md](perf-cpp-gaps.md#register-resident-numbers-and-int32-counters-424).

### Constant-bound typed loops (#720)

[`src/ir/typed-loops.ts`](../src/ir/typed-loops.ts) also recognizes a Number
constant defined exactly once inside the loop, in its header before `i < bound`,
whose temporary is not live on entry. It materializes that exact constant in a
fresh guard slot; reading the header temporary before its first definition
would be incorrect. The original header and renamed copy retain their own
definitions. This permits, for example, the unchanged `i < 4096` loops in
`bench/17_typed_arrays.js` to use the existing guarded element path.

### Affine typed array loops (#782)

The [Fast 6 research matcher](../bench/fast6/frontend.mjs) requests
`stage: "coalesced"` from `lower()` to inspect single loop nests after
copy propagation and move coalescing. The inliner uses this same stage
for previews and rewritten callers. This IR omits native loop versioning,
if-conversion, representation analysis and array pipeline fusion.
The native compiler uses the full pipeline by default.

The native optimizer shares [counter matching](../src/ir/loop-analysis.ts)
between versioning and representation analysis. It matches IR bindings and
back edges, including swapped comparisons, and tracks where the true edge of
the header still describes the counter. A second update or an access after
the update loses that proof. Each update must have the same nonzero int32
constant step in the comparison direction for an affine walk.
Inner loops are considered first.
For example, in `a[row * 4 + i]` the inner guard checks the current row
on each entry. The proof expires when that invocation ends.

Within a block, copies, addition, subtraction and multiplication by constants
can establish `slope * i + factor * invariant + offset`. Up to twelve
descriptors can also include a second invariant with sign ±1, as in
`row + i - width`. Row origins such as `row * width + i` can use a product
of two invariant slots. The guard verifies both Number operands, rejects
signed multiplication overflow, and requires the product to lie within
±2^52 before adding the constant offset. Dynamic strides such as
`i * stride + column` require an integral stride from 1 through 2^17 and
an independently checked affine offset. These combinations use the checked
scalar copy. The simpler `i * stride` also supports packed paths when the
kernel and layout meet the packed planner's requirements.
For compound element assignments the checked clone can bypass the
nullish-receiver branch and key conversion only for a proven fixed view
and an integral key covered by the same guard. A zero slope is
allowed only for reads, for example `weights[base]` alongside `data[i]`
in a tile. The guard checks the coefficient's single-element span against
the same byte and alias bounds as the varying accesses. The inner counter
may start at the current base and advance through a local ToNumeric,
increment and copy sequence. The original end test handles partial tiles.
Interval transfer rejects unsafe integer intermediates even when later terms
would cancel. For conditional stores, a block may inherit the index computed
by its sole predecessor if the tested counter is unchanged. A receiver or
index saved before a ternary can reuse the original binding only when
neither arm nor the rest of the head changes either slot. The invariant
must be a slot unchanged by the loop.
The [entry guard](../src/runtime/typed-loop-guard.ts) requires integral Numbers of
magnitude at most 2^34 for start, base bound and invariant. A literal bound
adjustment of magnitude at most 2^30 and the strict-test adjustment leave
the tested counter within ±2^35. The guard measures the distance in the
direction of travel, subtracting one for a strict comparison. Negative
distances take the original edge. Both directions use the same rounding
to a whole number of steps. Unit steps need no division. Applying the
direction to the rounded distance gives the last visited counter relative
to the start. The simpler single-view
`i < bound` path with direct keys still accepts a fractional Number bound
up to the view length and requires a nonnegative integral start.

Every receiver must have an intrinsic length getter, a supported element
kind and a fixed view over an attached, fixed, nonshared ArrayBuffer. The
extended guard tests both index endpoints, then scales by the element width
and adds the view byte offset in 64 bits. It checks the exclusive byte end
against the backing size. On the same backing buffer, intersecting byte
intervals involving a write require identical element type, slope and low
byte in the general case. With common counter endpoints this means identical addresses for each
iteration. With multiple written descriptors even identical overlapping
spans involving a write are rejected. Read-only overlaps are allowed. Interleaved but disjoint elements
whose enclosing spans intersect can conservatively fall back. This test
does not authorize reordering effects within an iteration.

A conditional loop with a single write descriptor can read a different
index of the same view in the checked scalar copy. For example, a running
maximum can read the result of the previous iteration. The compiler sets
bit 19 of the guard header and marks the accesses `scalarOnly` so the packed
planner declines them even if a later pass removes the branch. This rule
requires narrow descriptors and excludes heap walks. The guard compares
the receiver identities before allowing the overlap. Distinct subarrays
still need the ordinary span proof, even if they share a buffer.
The compiler inspects the normalized loop body. A compound assignment
reduced to a single block and a comparison that can become a packed
selection retain the ordinary span check and AVX2 dispatch.

When building the call to `rt.typedLoopGuard`, versioning records the
argument positions whose Number tags the runtime checks in
`typedNumberArguments`. These include the starting counter, an explicit
bound, a dynamic subtrahend and the invariant inputs of affine descriptors
(including the second base and dynamic stride). For a length bound,
argument 2 holds the receiver and supplies no Number fact. Positions
survive slot renaming during inlining. [Number inference](#numeric-ir-guarantee)
reads the current argument slots only on the successful branch and drops
facts on redefinition or a join with an unproved path. This proves no
integer range. The direct bound can still be fractional.

The analysis follows a local ToNumeric, decrement and copy back to the
tested counter just as it does for increment. It still rejects a second
update after the same test. The fallback keeps the original conversions
for strings, objects and BigInts.

The compiler retains the original loop for failed checks, unstable sources,
unproved keys, mapped arguments, calls and other possible user effects.
Primitive checks cover coercions, including stores. The clone carries
`typedAccess` descriptors and `numericKey` on proven accesses. Only the clone
can skip element checks. The bound and the key can still require their own
arithmetic, and the proof does not imply int32 induction. Versioning permits
up to twelve distinct access descriptors in addition to the base budget of
16 guard arguments. The packed planner separately limits a kernel to six
independent address streams. Several displacements can share one stream.
The guard allocates no collected storage and invokes no JS.
[Native and IR regressions](../tests/typed-array-bce.test.ts) check guard
decisions separately from Node differential execution under GC stress.

The consumers in `element-sites.ts`, `register-loops.ts` and `operations.ts`
receive `unchecked` with its access descriptor and final representation facts.
Their write-back, GC stack-map, exception and suspension contracts are unchanged.
When an inline element access takes its index from a register, the emitter
can skip writing that slot back only if no other operand needs the frame
value. In particular, [a store such as `a[k] = k`](../tests/register-loops.test.ts)
must materialize the Number when its source is read from the frame.
BigInt views take the original loop, including mixed Number/BigInt exceptions.

For scalar typed accesses on x64, R11 already includes the view byte offset.
The memory operand adds RAX scaled by the element width (1, 4 or 8 bytes).
Integer stores compare the converted value with the overflow sentinel in
RCX so the original index survives until the store. The same addressing
applies to guarded 32-bit register loads and stores. ARM64 computes the
address explicitly. The [encoding tests](../tests/scaled-index.test.ts)
and [subarray tests](../tests/typed-array-inline.test.ts) cover the
instruction bytes, conversion fallback and writes at nonzero offsets.

Versioning skips functions over 4,000 blocks and regions over 64 blocks or 600
operations, and stops adding guards when eight are present, counting existing guards.
Reoptimization recognizes both guard successors and does not clone either
version again. See [the diagnostic report](numeric-loop-proof-720.md#implemented-extension-step-2)
for positive/negative regressions, arithmetic statements and validation limits.

### Heap paths and fixed-width string keys (#782)

A separate induction proof accepts a heap rise with `i > 0` and updates
to `(i - 1) >> 1` or `(i - 1) >>> 1`. The compiler tracks the tested slot,
literal one, subtraction and shifted parent through copies and at most one
unambiguous incoming edge. Only child and parent indices qualify. Bit 3
of the guard header requires a nonnegative int32 start. Each positive child
has a strictly smaller nonnegative parent, so checking the entire inclusive
span from zero through the start covers every dereference. The
`typedAccess.heapPath` descriptor denotes this envelope. It grants no
iteration independence. Overlaps between different receiver descriptors
with a write fail even for equal spans. The original comparisons, tie
breaks and stores stay ordered. Sift-down and arbitrary index updates do
not qualify for this proof.

[`rt.compareStrings`](../src/runtime/strings.ts) can compare two flat
eight-unit ASCII strings as unsigned 64-bit words. Both lengths and all
bits above bit 6 in every unit are checked before packing. The first byte
is most significant, so the first different unit decides the result,
including embedded zeros. For comparisons such as `s < "abcdefgh"` the
[native emitter](../src/backend/x64/primitive-ops.ts) can prepack the static
operand and check the dynamic operand inline. Other lengths, non-ASCII
units, objects and coercions keep the regular comparison paths. The
machine implementations use baseline SSE2 and ARM64 NEON.

[Mixed kernel tests](../tests/mixed-kernels.test.ts) check the optimized IR,
assembly, guard decisions, allocation counts and Node results under GC
stress. [Encoding tests](../tests/simd.test.ts) cover both architectures.

### Guarded scalar arithmetic and selection (#782)

An invariant slot used directly with a typed element load in `+`, `-`,
`*` or `/` can get a noncoercing `typeof` test once per loop entry.
The compiler looks for a single element definition with no incoming value
and skips the extra test if the view guard checks the scalar's Number tag
or [Number inference](#numeric-ir-guarantee) proves it at the original loop
header. For example, after `if (typeof v !== "number") return`, the loop
can use `a[i] + v` without testing `v` again. The element still needs the
view guard. A reassignment on even one incoming path, including an outer
loop's back edge, requires a new test unless the new value is also a Number.

Versioning shares one liveness analysis and computes Number facts on demand
once for the original graph. It considers disjoint loops innermost first.
Each loop uses its own header facts, so a preceding loop's successful guard
cannot justify a later omission on a path through the fallback.
The [admission tests](../tests/guarded-scalars.test.ts) also check that the
guard skips the weaker primitive check for these scalar inputs. Other
primitive arguments can still be strings or BigInts.
If the scalar test fails, control enters the original loop before the first
iteration. On success the view guard still checks bounds and aliases.
For example, in the [descending update probe](../tests/register-loops.test.ts)
the checked bound makes `j >= d` and `j - d` numeric. Checking the addend
also lets `a[j - d] + v` feed an ordered comparison directly. The store
stays conditional and each access still uses the view's actual byte offset.

For a typed loop entered directly from the successful view guard,
[`representations.ts`](../src/ir/representations.ts) can request
`entryCheck.checkStart` when the counter starts at a dynamic value and
has a variable bound. A numeric increment or decrement can read an
immediately preceding copy of the tested counter. The same direction,
single-step and final-step limits apply. The register copy checks that
the start round-trips bit for bit through a signed int32, excluding −0.
Failure enters the boxed copy before the first iteration. The additional
check supplies no int32 fact to other loops or the fallback.

For a checked key such as `i - distance` or `i + gap`, the register planner
can reuse the bound register or put an invariant offset in a spare one.
The key needs a single numeric definition and no incoming value. Both
operands must be proven or checked signed int32 values. Their sum or
difference is exact in 64 bits, even when it exceeds the signed int32
range. The view guard still checks both endpoints and byte spans.

After the view and alias guard succeeds, the register planner may add an
entry check for invariant views read by a loop with bitwise operations.
Each such receiver must be an Int32Array or Uint32Array. Failure enters the
boxed Number copy before any iteration. The original generic loop handles
a failed outer guard. An inner loop repeats admission for each enclosing
iteration. A slow individual conversion completes at its original site,
so an earlier store is never replayed.

For scalar loops without packed or word specialization, the
[register planner](../src/backend/x64/register-loops.ts) can also check an
exact element kind once per entry. It looks for repeated checked accesses
to a live receiver defined in one block outside the loop. It predicts
the layout from a local construction of `Uint8Array`, `Uint32Array`,
`Int32Array`, `Float32Array` or `Float64Array`. JavaScript can replace the constructor,
so only a match against the actual view's element type authorizes direct
loads and stores. A mismatch enters the boxed copy with per-site dispatch.
The [element emitter](../src/backend/x64/element-sites.ts) can reuse a
guarded, offset-adjusted backing address between accesses to the same
invariant view within one x64 register-loop block. Other sites compute
their own addresses. An interleaved slow read reconstructs the cached
address from the rooted receiver after returning from the runtime. The
cache ends at block boundaries and before operations that can invalidate
it, and is disabled under GC stress. Arithmetic keeps its original
representation and stores still check conversions. The
[nested stencil test](../tests/register-loops.test.ts) covers overlapping
views, nonzero offsets, replaced constructors and conversion overflow.

[`representations.ts`](../src/ir/representations.ts) bounds each word load
between −2^31 and 2^32−1. It combines all definitions of a slot, requiring an
independent int32 proof for a live incoming value. Each addition, subtraction
and multiplication needs safe integer endpoints. Multiplication also rejects
a possible zero paired with a negative operand. Constants exclude −0.
Unknown ranges, cyclic arithmetic without a proof and unsafe intermediates
retain binary64 arithmetic even if a later shift discards high bits.
The shared emitter sign-extends signed loads, zero-extends unsigned loads,
uses 64-bit arithmetic for exact intermediates and takes low bits only for
the specified conversions and stores. Float64 and Float32 accesses can feed
double registers directly. Accesses without a layout proof retain per-site
dispatch and runtime fallback. Calls and safepoints retain the
[register write-back rules](#register-resident-numbers-424).

[`if-conversion.ts`](../src/ir/if-conversion.ts) matches two single-entry
arms of up to eight operations each with the same continuation and exception
context. Only Number constants, copies and proven nonthrowing arithmetic
can execute speculatively in fresh slots. Both arms must define the same
result or end in a guarded store to the same receiver and index with the
same strictness. In the latter case one store follows the selection.
`selectNumber` tests an ordered comparison and selects all 64 payload bits.
The emitter consumes the comparison operands and both payloads before
writing the result, with no intervening call. The result can therefore
reuse a register whose input dies at the selection. Inputs live past
the selection retain separate storage.
An unordered comparison chooses the false arm. This preserves signed zeros
and prevents an unchosen NaN from contaminating the result. Calls, getters, coercions and
other side effects keep their original branches.

[IR and oracle cases](../tests/guarded-scalars.test.ts), [assembly probes](../tests/register-loops.test.ts)
and [nested GC-stress cases](../tests/unboxed-numbers.test.ts) cover the
production path. These scalar optimizations require no new instruction set
or external library.

### Packed loop prefixes (#782)

On x64 the register planner passes the successful edge of
`rt.typedLoopGuard` and its induction slot to
[`packed-loops.ts`](../src/backend/x64/packed-loops.ts). The planner
matches the header and a single unit update by binding, follows a straight
chain of blocks back to that header and rejects handlers. It strip-mines
the innermost loop into full vector chunks and a scalar remainder. Adjacent
stencil taps share row pointers. A dynamic coefficient stride must be one
for packed execution. Larger checked strides use scalar loads.
Up to four independent outputs are staged before writing any of them.
Alternatively a single loop-carried Number sum can consume four packed
contributions in original iteration order, including descending traversal.
The planner rejects other carried values and reads after a write to the
same descriptor. It can omit affine arithmetic only when independently
safe or used to compute a validated access key. A primitive check alone
allows BigInt and Symbol operands that can throw before the first store.
The [affine guard](#affine-typed-array-loops-782) establishes complete spans
and independence before entry. Identical lane aliases are safe because
every chunk reads all operands before its store.

The prefix checks integral int32 endpoints and element kinds. It uses the
same exact interval operations as scalar narrowing, with signed zero
discarded only where word semantics permit it. A bounded expression tree
may contain `selectNumber`. A failed proof, excessive register demand or
more than six independent address streams leaves the scalar implementation in place. The
[SIMD reference](simd.md#automatic-vectorization-of-typed-loops) lists
supported operations and CPU dispatch checks.

The frame is current at dispatch. The probe saves RBX across CPUID and
restores it on both outcomes. Raw pointers and volatile YMM0–YMM5 live
only in a call-free, allocation-free region. The outgoing guard argument
area doubles as scratch for staged results and extra stream pointers.
The prefix writes only the counter and optional sum back to live slots.
After the final `vzeroupper` the normal register entry
reloads it and handles the tail, exit, polls and GC stress. A failed
feature or lane check reaches that entry without advancing the counter.
The outer guard still selects the generic loop on unsupported data.

The [native comparison verifier](../bench/fast6/evidence.mjs) checks the
shipping CLI image against a second compilation with listings enabled.
It matches the per-function guard calls to a separate lowering of the same
script and checks the [probe](../bench/fast6/probe.js) for induction and
range facts, guarded access descriptors, generic accesses, numeric selection,
scalar integer multiplication and packed code. This evidence depends on
deterministic Linux x64 image generation with identical filenames and
compiler defaults. Static sites count emitted paths, including alternatives
for different element kinds. They give no execution frequency or speed
guarantee. On hosted AVX2 Linux the [gate](../bench/fast6/compare.py) also
uses the ELF symbol map and listing offsets to trace the untimed probe.
It checks the ordered packed stores and scalar iterations for each call.
Each suite ELF also runs once per algorithm. The [gate](../bench/fast6/compare.py)
counts prefixes and permitted rejections by function, checked loop header
and outcome. Cold rejection jumps keep failed packed admission distinct
from the scalar remainder after a completed prefix. One-shot breakpoints
detect forbidden edges and confirm selected scalar and record operations.
The [timed suites](../bench/fast6/README.md#protocol) run without a debugger.

### Inlining budgets and measured effect

The inliner is bounded by these constants in `src/ir/inline.ts`:

| Budget                  | Value                                         | Meaning                                                                           |
| ----------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| `maxInlineCalleeSize`   | 30                                            | Operations plus terminators of a callee's optimized IR, per call site.            |
| `maxInlineCallerGrowth` | 600                                           | Operations inlining may add to one caller.                                        |
| `maxInlineCallerSize`   | 20 000                                        | Larger callers are not re-optimized, which bounds the compile time of one caller. |
| `maxInlineModuleGrowth` | 25 % of the module, at least 2 000 operations | Total growth of a module.                                                         |
| `inlineDepthLimit`      | 1                                             | Calls inside an inlined body are not inlined again.                               |

Method candidates use static property spellings recorded by lowering on named
class/object methods and by `calls.ts` on paired reads/invokes. These are discovery
hints, never facts about a receiver shape, prototype or property identity. Only
small strict bodies with simple parameter setup and no captures pass the existing
operation exclusions; recursive same-name lookups are conservatively excluded.
At most `maxInlineMethodTargets` (4) distinct eligible bodies are considered per
spelling, in source discovery order, within the existing growth/depth budgets.
Additional targets and all unsupported callables take the original method path.

`NONA_NO_INLINE=1` in the environment disables the inliner in `nona build` (as coverage and call-statistics builds do); it exists to measure the effect below.

Measured on 2026-10-20 at commit `cecf377e` (plus the switch above), Windows 11, Intel Core i7-13620H, 16 GB, Node.js 22.23.2, win32-x64 executables, `SCALE=0.1`; median of 3 builds and 3 runs on a shared machine, so differences below about 10 % are noise. `ops` is the module's IR size (operations plus terminators) from `compileToIR`; "guards" is the number of inlined call sites.

| Program                                          | Executable off → on              | Compile off → on                            | Run off → on        | IR ops off → on            | Guards |
| ------------------------------------------------ | -------------------------------- | ------------------------------------------- | ------------------- | -------------------------- | ------ |
| `bench/14_calls.js`                              | 3 880 448 → 3 880 448            | 0.57 s → 0.57 s                             | 0.118 s → 0.116 s   | 210 → 216                  | 1      |
| `bench/08_numeric.js` (fib)                      | 3 940 352 → 3 940 352            | 0.60 s → 0.62 s                             | 0.184 s → 0.180 s   | 257 → 257                  | 0      |
| `bench/real/acorn.mjs`                           | 8 659 456 → 8 753 152 (+1.1 %)   | 2.15 s → 2.19 s                             | 0.862 s → 0.860 s   | 129 087 → 137 014 (+6.1 %) | 429    |
| `bench/real/marked.mjs`                          | 5 552 640 → 5 568 000 (+0.3 %)   | 1.39 s → 1.40 s                             | 0.969 s → 0.997 s   | not measured               |        |
| lodash 4.17.21 (`lodash.js` + one `console.log`) | 17 067 008 → 17 441 792 (+2.2 %) | 6.0 s → 6.6 s (+10 %, 7.1 s in another run) | not run (see below) | not measured               |        |

- `fib` is recursive, so nothing is inlined (the table shows the budget rules, not a missed case). In `14_calls.js` the single hot call `add(s, i)` is inlined, but its loop variables are globals of the script, so the loop is dominated by their loads and stores and the run time does not change. Run-time differences in the table are within noise; the inliner's gain is the folding of constant arguments (`square(12)`), not the removal of the call itself.
- Size growth is bounded by the module budget (25 % of the IR) and, in the measured real programs, stayed at 0.3 % to 2.2 % of the executable (6 % of the IR of acorn, the largest relative growth); the executable grows less than the IR because the runtime and data are fixed. Lodash compile time grows by about 10 %, the cost of re-optimizing the callers that received a body.
- The lodash executable built from `lodash.js` alone exits with `ReferenceError: Invalid operation` at start-up with and without the inliner, so its run time is not compared here; its test suite is described in `examples/lodash/README.md`.

## Code generation and calling convention

Runtime routines are written once, against the register set and operations of the x64 `Assembler` (`src/backend/x64/assembler.ts`), with `RuntimeBuilder.fn(name, frameSize, body)` (`src/runtime/abi.ts`). The register names are _logical roles_: `rax`, `rcx`, `rdx`, `rbx`, `rbp`, `rsi`, `rdi`, `r8`-`r15`, `rsp`. A routine that produces a value writes it to the out pointer it receives in `rcx`; the builtin entry convention passes `out`, `argc`, `argv` and `callee`, and native construct entries get the prepared receiver as a fifth argument.

Compiled JavaScript functions (`emitFunction()` in `src/backend/x64/operations.ts`, called by `generate()` in `codegen.ts`) keep every local and temporary in a 16-byte stack slot. A function's frame holds a root frame (previous frame, the Value array and the count), the locations of its locals and the `this`, `new.target` and `super` receivers; the layout is fixed (`src/runtime/frame-layout.ts`). A function starts with `lea r10,[descriptor]; call rt.enterFrame`: the shared stub (`src/runtime/prologue.ts`) reads the function's static descriptor (frame size, slot count, parameter count, the number of slots that start as undefined), checks the stack limit, builds the frame below the function's return address, copies the arguments and links the root frame, then returns into the function. Only the parameters and the locations live at the function's entry (a variable read before it is assigned) start as undefined; every other location is written before a stack map lists it. A function with a frame below a page whose only such slots are its (at most eight) parameters uses `rt.enterFrame0`…`rt.enterFrame8`, which copy the parameters without a loop when the caller passed them all. A function that reads neither `this` nor `new.target` (no arrow inside either, `usesFrameThis` in `src/ir/calls.ts`) uses the lean variants `rt.enterFrameLean*`, which clear the three receiver slots instead of copying them; callers still pass valid pointers. A function that some direct call enters with exactly its parameter count also has a second entry `<id>.direct`: for a frame below a page with few parameters and live slots, it is the stub's work inline with the descriptor's values as constants (`emitDirectEntry`), placed after the function's body and jumping to its first block; a stack overflow there falls back to the ordinary entry. The collector runs only at safepoints, and every live Value is in a rooted slot at that point. A safepoint is one byte test: `rt.gcNeeded`, raised by the allocator when the managed bytes reach the threshold and cleared by `rt.collect`. Which slots the collector scans is decided by the function's stack map table (`src/runtime/stack-maps.ts`): for every call the function makes, a bitmap of the locations live at that return address. A JS frame's root record has a negative count; `rt.gcMarkFrame` reads the return address below the record, finds its entry and marks the listed locations plus `this`, `new.target` and the super receiver. Dead slots are therefore never cleared; only a destination that was dead before an operation gets its tag reset, because the runtime may keep its result there across a nested call. Exceptions use handler records and `rt.throw` unwinds them.

Guarded method inlining (#716) preserves this ABI. Lowering evaluates the receiver,
property lookup and arguments once in JavaScript order. `calls.ts` pairs a lookup
and invoke only while their callee/receiver slots remain unchanged. `inline.ts`
then tests the already-read callee's object kind and code address against bounded
candidates. A hit copies parameters from evaluated argument slots (missing
arguments become undefined; extra argument expressions still run), maps
`currentThis` to the original strict receiver and uses fresh caller slots. A miss
invokes the same saved callee with that receiver and arguments, even if argument
evaluation replaced/deleted the method or changed the receiver variable. Getters
and proxies still run at lookup. Bound functions, arrows, noncallables and methods
requiring their own frame retain ordinary dispatch. The caller's liveness/stack
maps root the inline body's Values across allocation; cloned blocks inherit its
exception handler. See the [GC guarantees](runtime-memory.md) and the optimized-IR,
Node-oracle and unwind regressions in `inlining`, `method-calls`, `direct-calls`,
`call-overhead` and `prologue-stub`. No runtime prologue, two-half parameter copy,
receiver ABI or tail-call staging contract changes.

Closure creation and general calls are described by static site descriptors (`src/runtime/call-sites.ts`). A function literal is `lea rcx,[dest]; lea rdx,[rip+closure.N]; call rt.newClosure`; the descriptor holds the code address, the kind flags (arrow, generator, async, class constructor, strict, no prototype), the parameter count for `length`, the name, the source text and one entry per captured cell, home object or computed name. A call whose callee is not known at compile time is `lea rcx,[dest]; lea rdx,[rip+site.N]; call rt.invokeSite` (`rt.constructSite` for `new`, `rt.tailCallSite` for a strict tail call); the descriptor names the callee, the receiver, the TypeError message of a callee that is not callable (`o.foo is not a function`, from the callee's source text, #504), new.target, the argument area and each argument, and the stub copies the arguments and calls `rt.invoke` (`rt.invokeFromSite` for a call, which also takes the descriptor in R11 and throws the site's message when the callee is neither a function nor a callable proxy). An operand entry is a signed 32-bit value: an even one is the RBP displacement of a frame slot, an odd one a rel32 fixup (addend 1) to a constant Value in `.rdata`. The stubs read the creating or calling frame through RBP, which the runtime preserves. The call stubs have no frame: they store the receiver and new.target into the caller's outgoing argument slots and jump to `rt.invoke`, which returns straight to the call site; sites with up to four arguments use a stub for their count (`rt.invokeSite0`…`rt.invokeSite4`). `rt.invoke` runs an ordinary function object (not bound, not a generator, async function or class constructor) from a small frame of its own: an arrow gets its lexical this and new.target, a strict function the receiver as is, a sloppy one an object receiver or its realm's global object; everything else (proxies, bound functions, primitive receivers that need boxing) goes to `rt.invokeGeneral`. `rt.invokeConstruct` calls a compiled constructor's code directly. A `new` site has a record (`NewCacheLayout`) that remembers the constructor and the node of its `prototype` property at the shape epoch, so that `rt.newInstanceCached` creates the instance without looking `prototype` up. Arrows and plain functions have their own closure entries (`rt.newArrowClosure`, `rt.newPlainClosure`). Known direct calls keep their inline fast path and use the same stub for their out-of-line general case. A `Math.imul(a, b)` call (`invoke.intrinsic`, #426) is still evaluated as a call (the callee is read as usual), but tests inline that the callee is `rt.Math.imul.fn` and both arguments are Numbers whose `cvttsd2si` truncation is valid (not NaN, an infinity or |x| >= 2^63); then the low 32 bits of each are ToInt32 and the product is a 32-bit `imul`. Anything else takes the same stub out of line. ARM64 targets share this path through `Arm64Assembler`, whose `cvttsd2si` gives the same invalid result.

For a bare call with zero through four arguments and a frame-local callee,
the generator selects `rt.invokeSite0Bare` through `rt.invokeSite4Bare`
(#716, #800). For these calls the generator stages arguments in the normal caller area
before entry, using the known slot or constant addresses. The descriptor
still records every argument. The stub must not copy them a second time.
Calls above four arguments and non-nullary calls in the runtime prelude
keep descriptor-based staging to bound the size of the linked image.
The stub reads the signed callee and
argument-area displacements directly and passes the implicit undefined
receiver. It forwards the original descriptor in R11 to `rt.invokeFromSite`,
which still checks callability, handles receiver conversion and reports
site-specific errors. Constant callees, explicit receivers, constructors and
tail calls keep their existing stubs. See [call-site tests](../tests/call-sites.test.ts).

## Machine model

The code generator and the runtime are not duplicated per architecture. `src/backend/machine/context.ts` keeps the active native target (`withNativeTarget`) and `createAssembler(name)` returns an `Arm64Assembler` for ARM64 targets and the x64 `Assembler` otherwise. `Arm64Assembler` is a subclass: it keeps the logical x64 register names and re-encodes each operation as A64, mapping `rax`...`r15` and `rsp` onto `x0`...`x22` and `x28`, and it throws when raw x64 bytes are emitted. Code that emits raw bytes must therefore be guarded by an x64-only branch.

ARM64 direct branches have a signed 26-bit displacement measured in words.
Before laying out a large text section, the PE, ELF and Mach-O writers use
[branch islands](../src/backend/arm64/branches.ts) to split a distant transfer
into reachable hops at fragment boundaries. An island uses a direct `B` and
leaves registers, flags and the logical return stack intact. Only the original
`BL` sets the link register. Fall-through skips the island. The writers recompute
distances after insertion and still validate each relocation. A single indivisible
fragment without a suitable intermediate boundary can still exceed the range.
[Image relocation tests](../tests/arm64-image-relocations.test.ts) cover forward
calls, backward jumps, near targets and both signed limits.

Vector operations are part of the same model. `vectorEqual32`, `vectorEqual16`, `vectorEqual8`, `vectorOr`, `vectorAnd`, `vectorZero`, `vectorBroadcast16`, `vectorMask`, `bitScanForward` and `bitScanReverse` work on 128-bit registers (`xmm0`...`xmm15`, which are `v0`...`v15` on ARM64) and are defined by their effect: SSE2 on x64 and NEON on ARM64. The one difference is the width of the mask: one bit per byte on x64 and four on ARM64, given by `vectorMaskBitsPerByte` and `vectorMaskAll`. See [simd.md](simd.md).

The runtime (`src/runtime/`) imports from the backend only `src/backend/machine/*` (checked by `tests/module-boundaries.test.ts`). `context.ts` re-exports the assembler classes and operand types (`Assembler`, `Arm64Assembler`, `Reg`, `Xmm`, `Mem`, `Condition`) and chooses the per-machine pieces: `machineMath()` returns the `MachineMath` implementation for the transcendental steps of `Math` (sin, cos, tan, log, atan, atan2, and the exp/expm1/log1p cores) — `x87Math` (`backend/x64/x87-math.ts`, the x87 unit) on x86-64 and `softwareMath` (calls of the `rt.armMath.*` routines of `runtime/numeric/software-math.ts`) on ARM64. New machine-specific code goes behind such an interface instead of an inline `if (arm64)` in the runtime.

The operating system adapters supply what differs per OS: the entry code, the system-call or DLL-import bridge and the file writer (`pe/writer.ts`, `linux/`, `darwin/`, `bsd/`, `arm64/windows.ts`). The fragment, fixup and program model they share (`NamedFragment`, `Fixup`, `NativeProgram`, `UnwindFunction`, …) lives in `src/backend/machine/model.ts`. A machine-independent builtins layer is roadmap item 25; the design questions around the logical-x64 model are recorded in #183.

## JavaScript preludes and linking

Large parts of the built-ins are JavaScript: the RegExp engine, Promise machinery, Proxy, Reflect, timers, Buffer, `process`, streams and the `node:*` modules (`src/lib/runtime/*.js` and `src/lib/modules/*.js`, used by `src/runtime/*-source.ts` and `src/frontend/*-module.ts`). They are compiled by the same pipeline as the program and share its runtime. They talk to native code through the `__nonaRegexpVm` intrinsic object; [intrinsics.md](intrinsics.md) records its contract and the machine-model decision (#183).

Promises are split the same way (#44). The semantics live in `src/lib/runtime/promise.js`. A promise is a native object kind, though (`PromiseKind`, `src/runtime/promise-layout.ts`) whose state, value and pending reaction list sit in the object. A reaction is a promise object too: `then` allocates one object that is both the derived promise and the reaction carrying the handlers, the async context and the source. The job queue and the lists of rejections to report are agent-wide linked lists shared by every realm. `src/runtime/promise-native.ts` implements the hot path natively. `then` on a promise whose species constructor is the unmodified `%Promise%` builds the reaction without running JavaScript. Settling splices the pending list into the queue. The job runner calls each handler directly and settles the derived promise for a primitive result or a thrown error. Everything else goes back to the prelude: thenable results, foreign or subclass capabilities, jobs such as `queueMicrotask`, and async context tracking.

A direct `then` method site uses the already evaluated callee and arguments.
It enters native reaction construction only when the callee matches the
realm's original `then`, that realm has no async context tracker, and the
receiver, constructor and species pass the existing intrinsic guards. A
declined guard preserves the original operands for ordinary invocation, as
checked by the [reaction regressions](../tests/promise-reactions.test.ts).
An immediate internal result still enters the shared deferred queue.
Thenable assimilation has its own job. Native locals remain rooted across
allocating calls, and the runner initializes its exception record before each
native callback. See the [Promise measurement record](promise-performance.md).

Optional runtime parts are linked only when the program can reach them. While a program is parsed (`collectSourceUsage`), `recordProgramUsage` (`src/frontend/link-usage.ts`) walks the AST with its scopes and records free identifiers, property names and the strings in key positions, and `src/link.ts` maps trigger names to preludes; `--full-runtime` links everything. A local binding or an ordinary string selects nothing (#438). The rules are documented in the site's compatibility guide; [runtime-linking.md](runtime-linking.md) records the decision (#182, superseded in part by #438), with `--link` and `--print-link`. The compiled runtime and prelude image is cached on disk (`BaseImageCache`, `src/cache.ts`), so a build only compiles the program.

The disk cache uses a private versioned format. In `NONABAS2`, each fragment stores relocation records as groups of four numbers (offset, target index, addend and kind index). Targets share one string table per image. Changing the kind order requires a new format version. A different version or an invalid relocation table causes a cache miss. [Cache tests](../tests/base-cache.test.ts) check the format and byte-identical builds across processes.

## Tests and verification

Tests are in `tests/*.test.ts` and run with `node --test` after `npm run build`. Most of them compile real programs and run the native executables on the host target, comparing the output with Node.js (`tests/helpers/oracle.ts`) and under `gcStress`, which forces a collection at every allocation. Other checks: the pinned Test262 audit ([`test262.md`](test262.md)), the program corpus ([`program-corpus.md`](program-corpus.md)), the byte-identical self-hosting stages ([`self-hosting.md`](self-hosting.md)) and the benchmarks (`bench/README.md`).
