# Machine model and intrinsic namespace

Decision record for [#183](https://github.com/40oleg/nona/issues/183). The
architecture is described in [architecture.md](architecture.md); this file
records two implicit contracts and what to do about them.

## The logical-x64 machine model

The runtime and the code generator emit code through one assembler API with
x86-64 mnemonics and register names. On ARM64 targets
`createAssembler` returns `Arm64Assembler`, a subclass that re-encodes each
operation as A64 and maps `rax`…`r15` and `rsp` onto `x0`…`x22` and `x28`.
A few bridges (`backend/arm64/windows.ts`, `backend/darwin/arm64.ts`) write
A64 words by hand. Machine-specific steps that do not translate one to one
go behind an interface chosen in `backend/machine/context.ts` (for example
`machineMath()`: x87 on x86-64, software routines on ARM64).

**Decision.** Keep the model for x86-64 and ARM64: it runs eight targets
from one runtime, and both architectures have the registers and addressing
modes the x64 names assume. A third architecture (RISC-V, WebAssembly) does
not get another override subclass. It starts with a machine-independent
layer for the built-ins: the runtime's routines expressed as operations of
`backend/machine/` (loads, stores, calls, compares, vector steps) that each
architecture lowers, so that a port implements that layer rather than
hundreds of x86-64 mnemonics. Until such a port is planned, new runtime code
follows the existing rule: no raw x86-64 bytes outside an x64-only branch,
and a machine-specific step goes behind a `backend/machine/` interface.

## The intrinsic namespace

JavaScript preludes (`src/lib/runtime/*.js`, wrapped by
`src/runtime/*-source.ts`) and native code share helpers through members of
one prelude global, `__nonaRegexpVm`. Preludes may add no other top-level
bindings: the runtime has exactly two prelude globals. Members are defined
by preludes (`vm.name = …` through a local alias, or `defineProperty`), read
by other preludes, and called from native code through the `rt.prelude.NAME`
stubs (`preludeHelpers` in `src/runtime/async.ts`) or by name.

**Decision.** Keep the name. It dates from the RegExp engine, but renaming
it to a neutral `__nonaIntrinsics` touches over five hundred references and
every open branch without changing behaviour; the documentation calls it the
intrinsic namespace. Make the contract checked instead:
`tests/intrinsics.test.ts` builds a manifest of the members the sources
define and read, and fails when a prelude or the runtime reads a member that
nothing defines, or when an `rt.prelude` stub names a helper no prelude
installs.

## Consequences

- A new helper shared between preludes, or between a prelude and native
  code, is a member of `__nonaRegexpVm`, defined through `vm.name =` or
  `defineProperty(vm, "name", …)` so the manifest sees it.
- The manifest is lexical: a member read through a computed name, or through
  an alias the scan does not recognize, is not checked.

## String casing and RegExp replacement

The native upper/lower built-ins establish an ASCII shortcut only after coercing
the receiver and checking every input UTF-16 unit is below `0x80`. An unchanged
ASCII result can share its input; changed results use an exact-length buffer and
the shared `rt.copyUnits` helper for the unchanged prefix. The coerced source is
a `rootedFn` local across allocation. Non-ASCII input uses the Unicode mapper,
which retains expansions, contextual final sigma and surrogate handling. Callers
and the prelude can rely on the same string values under GC stress; buffer sharing
is an implementation detail. The [string built-in regressions](../tests/string-builtins.test.ts)
exercise the ASCII boundary, long prefixes and the Unicode fallback.

The RegExp replacement prelude collects exec results before invoking replacement
callbacks. Each result's length is read before its match, index and captures during
replacement. Intrinsic results keep independently owned captures, so subsequent
exec calls and reentrant callbacks do not overwrite earlier captures. Custom exec
results retain their ordinary observable getters and reference semantics. Callback
return values undergo string coercion, including throwing for primitive Symbols.
The [RegExp replacement regressions](../tests/regexp-replace.test.ts) compare
getter order, prototype changes, proxies, unmatched/named captures, zero-length
matches and reentrant coercion against Node under GC stress. The
[plain replacement](../tests/string-replace.test.ts) and
[replaceAll regressions](../tests/string-replace-all.test.ts) check the corresponding
callback conversions. These guarantees guide future compact-range experiments;
the current candidate retains public match arrays and generic exec handling.

### RegExp compile cache and receiver checks

Repeated patterns use the original source string as a key. Each pattern has
a private null-prototype table keyed by the exact flags, including the empty
string. The compiler counts **pattern and flags pairs** toward the limit of
256, even when multiple variants share the same source. The default policy
discards all entries on the next successful miss at capacity. A syntax
error leaves the cache and its shortcuts intact.

The [benchmark alternative](../bench/regexp-cache/README.md) retains up to
16 reused pairs within that same limit. Both policies check the most recent
pair before looking in the map. The global match shortcut relies on the VM
keeping its compiled expression and the protocol's `collectPattern` in sync.
Evicting the exact `g` pair invalidates both, even if another flags variant
of the same source survives.

The intrinsic global match loop checks the receiver with the captured
`RegExp.prototype.global` getter after excluding `RegExp.prototype` itself.
The getter checks the internal RegExp brand without inspecting the receiver's
own properties or escaping its source. Its boolean result is ignored. The
ordinary flags and execution checks still apply. [Regression tests](../tests/regexp-match-fast.test.ts)
cover cache eviction, flag changes, custom accessors and proxies.

### ASCII character classes

When a case-sensitive, non-Unicode character class contains only points,
ranges and `\d`, the RegExp compiler records its membership for the first
128 code units in four words. Negation complements those words. Both matchers
use the mask only for ASCII input with case folding disabled. Other code units
and unsupported classes keep the existing class matcher.

For a single class followed immediately by the end of the program, a scan
can return the first ASCII hit without entering the backtracker. The scan
resumes ordinary matching at the first non-ASCII unit and leaves small
first-unit sets to the native scan. Sticky searches examine only their start.
The [class regressions](../tests/regexp-scan.test.ts) check these boundaries,
the resulting captures and indices, and the number of VM candidates.

For an entire single class whose four ASCII words are zero, the engine may
reject a subject before preparing the VM. This requires a positive answer
from the private ASCII predicate, a zero start and a non-sticky search.
Small first-unit sets keep their native scan. A missing or inconclusive
predicate and every non-ASCII subject use the regular search. The existing
exec and global match paths still perform the required `lastIndex` writes.

A top-level alternative made entirely of simple classes can use a table
with one bit per arm. Each column filters the candidates for that input
position. A shorter arm accepts every remaining column, including the end
of the subject. The lowest surviving bit selects the first arm in source
order at the earliest position. A non-ASCII unit resumes the ordinary VM at
the **same candidate**, since an earlier arm could still win.

This table applies after four uses to at most eight nonempty alternatives
of one to four classes each, counting exact positive repetitions. It excludes
Unicode, ignore-case and modifier patterns, captures and variable widths.
The table holds up to 516 bytes of membership data and no subject references.
[RegExp scan tests](../tests/regexp-scan.test.ts) compare sticky starts,
indices, end-of-input priority and replacement callbacks with Node.js.

### Mandatory literal pairs in alternatives

The backtracking compiler can skip a top-level alternative that starts with
an unbounded repeat if the rest requires a literal pair absent from the
entire subject. For a mandatory group of alternatives immediately following
the repeat, each arm must contain an uninterrupted pair. Every such pair
must be absent to skip the branch. Assertions and optional atoms supply no
evidence. A present pair leaves the original choice order in place.

This check covers at most eight branches with up to eight pairs each on
subjects of at most 128 UTF-16 code units. Unicode, ignore-case and modifier
patterns keep the ordinary matcher. Before a search, the engine recomputes
the excluded branches for the current subject. A global offset hit can
avoid the search only after verifying the guard conditions below.
The [RegExp tests](../tests/regexp-scan.test.ts)
compare captures, indices, sticky starts, getter order and replacement
callbacks with Node.js across inputs sharing the same compiled pattern.

The private `choice` helper can scan the same fixed-width class table for
non-sticky searches starting at zero on subjects up to 128 units long.
It validates the fixed, attached byte array and its one to four columns
of 129 entries. Each column reserves entry 128 for the end of the input.
The low byte of a hit identifies all matching alternatives at the first
position, encoded in the higher bits. The matcher chooses the lowest
set bit to preserve source order. A result of `-1` proves a miss. The
helper returns `-2` on unsupported layouts or non-ASCII lookahead so the
matcher repeats the search from the original position. The scan allocates
no memory and calls no user code.

### Reusing global match offsets

After collecting a global match in the VM with exactly the `g` flag, the
protocol can reuse that one compiled pattern for subsequent calls. It
clears the reference when the compiler clears its cache. After coercing the
subject, the [native predicate](../src/runtime/regexp-ascii.ts) verifies a
genuine RegExp with the same internal pattern pointer, exactly the global
flag, a single writable positive-zero `lastIndex` property and unchanged
prototype flag accessors and `exec` method. Only then can the protocol go
straight to the same VM collector. It still creates a fresh result and
checks the current subject. Any uncertainty takes the ordinary protocol,
including [mutation during coercion](../tests/regexp-match-fast.test.ts).

For frequently used global alternatives, the RegExp compiler can classify
ASCII digits, uppercase letters and lowercase letters independently. A range
is interchangeable only if each active literal and simple character class has
constant membership across it. Dot, word boundaries, anchors and the standard
character escapes already treat each of these ranges uniformly. Other units
retain distinct symbols. An alternative guarded by mandatory literal pairs
can be omitted from this proof only when all guarded alternatives are
excluded for the current input. Otherwise the matcher bypasses the cache.

Only the existing intrinsic global match loop can reuse offsets. It starts at
zero and accepts case-sensitive, non-sticky, non-Unicode alternatives without
captures, backreferences, modifier groups or indices. The cache requires at
least 64 program entries and four eligible calls. It covers ASCII subjects
of 4–32 units. Unsupported expressions and inputs use ordinary matching.

The engine captures two further private leaf functions on the first-unit scanner.
`ascii` accepts only primitive strings whose UTF-16 units are all below 128.
`matchSlot` checks the entire fixed, attached 1,632-byte Uint8Array layout
before writing to its scratch prefix. It accepts the compiler's mask for
digits and upper- and lowercase letters, then hashes each classified unit
modulo 16. A positive offset indicates a miss. A negative offset of magnitude
at least 32 certifies equality of both length and all symbols. The sentinel
`-1` requests ordinary matching, including when any unit is non-ASCII.
Neither helper coerces arguments, calls user code or allocates. The standalone
JavaScript matcher uses the same classification and verification rules.

Each compiled pattern can own one 1,632-byte buffer. A hash selects one of 16
slots. The input length and every classified symbol must match before reuse.
The cache stores numeric symbols and up to 33 offset pairs per slot, including
a possible empty match at the end. It retains no subject or result references.

Before recording offsets the matcher verifies the absence of every guarded
pair in the original input. Bit 6 in the count byte marks a key for further
analysis on its first reuse. A pair unchanged by classification
stays absent on every verified hit. If either symbol changes, the matcher
checks whether the projected pair occurs in the key. If any pair could occur,
bit 7 of the slot's count byte requires a fresh literal check on **every**
hit. A present pair forces ordinary matching and prevents storing those
offsets. A non-ASCII pair cannot occur in an eligible ASCII subject.

Only verified hits can skip register setup. The current start, sticky mode,
subject length and public Unicode mode are still checked on every call.
Every hit creates a fresh array and slices the **current** subject. The
existing protocol still checks custom execution and updates `lastIndex`.
[Global match tests](../tests/regexp-match-fast.test.ts) cover collisions,
reused patterns, modified built-ins, custom getters and GC stress.

### Builtin RegExp tests

`RegExp.prototype.test` first converts its argument to a string and reads
`exec` once. Only a genuine RegExp and an exact reference to the original
builtin `exec` can use the internal test mode. All other calls keep ordinary
dispatch with the actual receiver and the converted string.

The public `exec` entry always requests full results, even with extra
arguments. Native test dispatch passes its private mode in R9 to the
rooted execution core, which saves it in its own frame before converting
`lastIndex`. The VM receives the same mode as a private seventh argument.
Reentrant calls select their own mode. After performing the required
`lastIndex` writes, a successful builtin test returns the receiver to the
native caller as a private success marker. The caller produces a boolean.
The plain matcher, digit helper and VM can therefore skip constructing the
public result array, captured strings, named groups and index pairs. Internal
matching state and backreferences still follow the original expression.

[RegExp tests](../tests/regexp-construction.test.ts) cover nested execution,
coercion order, accessors, proxies, frozen indices and GC stress.
