# Assembler instruction catalog

The [catalog](assembler-catalog.json) assigns the 415 x86-64 candidates in
[#818](https://github.com/nona-friends/nona/issues/818) to ten owner issues.
The [source inventory](assembler-baseline.json) records the audited emitters
for [#819](https://github.com/nona-friends/nona/issues/819). At the pinned
revision, 59 IDs have a direct encoder for at least one form and 356 lack
one. All 415 await independent verification.

## Regenerating the report

Run from the repository root with Node.js 26.

```sh
node scripts/check-assembler-catalog.mjs
node scripts/check-assembler-catalog.mjs --report
node --test --test-concurrency=1 tests/assembler-catalog.test.ts
node scripts/check-assembler-catalog.mjs --require-threshold
```

The [checker](../scripts/check-assembler-catalog.mjs) validates the roster,
owners, contracts and source inventory offline. `--report` writes
deterministic JSON to standard output. Each group has one row per seed ID,
counts by evidence category and a named list of gaps in `directEncodingGaps`.
An ID can have a direct encoder for one form and additional macro
observations for other forms. Source paths and one-based lines identify
the emitters. The mutation and regeneration tests run without importing
the compiler. [Test source](../tests/assembler-catalog.test.ts)

The ordinary check passes with planned entries. `--require-threshold` exits
with status 1 until 400 distinct IDs have independently checked evidence.
It currently reports 0 of 400. Both the independent evidence and the
production observation count are marked unavailable in the JSON.

## Pinned source inventory

The audit uses main at
[`565271a245af91b4de625ebf91ed5a95129221a0`](https://github.com/nona-friends/nona/commit/565271a245af91b4de625ebf91ed5a95129221a0).
Both [Fast 6](https://github.com/nona-friends/nona/pull/783) and the
[JSON scanner](https://github.com/nona-friends/nona/pull/796) had that base
and were open at the audit. Their heads appear only in `pending`. Recheck
merge status when updating the pin and audit merged changes in main.

The [audit script](../scripts/assembler-baseline.mjs) covers the x64 assembler,
encoder, listing and x87 math, the ARM64 assembler, machine context and math,
and the test files named by `testBlobs`. Regeneration checks each Git blob ID
against the pin using the blob header and exact bytes, including LF line
endings. The script extracts declarations, call sites and listing cases
and combines them with reviewed instruction mappings. The scans depend on
the layout at that revision.

To regenerate the inventory with the pinned inputs and lockfile dependencies,
run `node scripts/assembler-baseline.mjs --write`. During a deliberate repin,
review changed mappings, site references and pending deltas, then update
the audit fingerprint in the script to match the regenerated output. The
ordinary checker authenticates the frozen inventory and checks the mapped
forms against the catalog, so later source changes can leave the historical
report reproducible.

### Reconciling the 78 methods

The [x64 class](../src/backend/x64/assembler.ts) declares 85 public methods.
This excludes the constructor, the offset getter, fields, private methods and
the protected `countCall`. One way to reproduce the 78 in #818 is to remove
seven more methods. `unique`, `label` and `finish` manage the fragment,
`emit` and `rel32` accept caller-supplied bytes, `countEvent` instruments
diagnostics and `initializeStack` emits nothing on x64. The remaining 78
comprise 73 direct methods, four macros and the `tailJump` helper.

- `methods` keys are the old public names. Lines are one-based in the
  corresponding source. `forms` maps canonical IDs to concrete operand
  alternatives. For example, `load` selects MOVZX or MOV, and `mov` can
  select a zero-extended i32, a sign-extended i32 or an i64 under MOV.
  Each `directEncoders` entry retains the inventory's `notes` when present.
  Read them alongside the forms. For example, `vectorZero` needs identical
  PXOR operands and `encodeSubRsp` only targets RSP.
  `calls` lists distinct source-level callees in order of appearance.
  A typed operation like `ret` fixes its own opcode even when it calls `emit`.
  The two standalone encoders in `exports` also map to existing IDs.
- Macro `sequence` items give an ID and a concrete form in emission order.
  `vectorBroadcast16` uses MOVD, PSHUFLW and PSHUFD. `setCondition` writes
  AL with SETcc then uses MOVZX. `syscall` loads the service number before
  SYSCALL. `callUnless` uses a short Jcc over CALL. Optional instrumentation
  is recorded separately.
- With listing enabled, the wrapper records labels and top-level calls
  that emitted bytes. `listing` points to a formatter case or identifies
  the default method-name display. Nested calls share the outer entry.
  For example, the vector broadcast appears under its logical name.
  At the pin, `callUnless` always displayed `$+7`. The current listing uses
  the emitted length, including optional call counting.
- `arm64` separates 80 overrides, five inherited methods and three
  target-only methods. Inherited `rel32` reaches the rejecting `emit`
  override. The prefetch override is a no-op. Neither supplies an ARM64
  instruction. `machineMath` pairs each interface method with its x87
  implementation and a separate ARM64 software fallback in
  [machine/math.ts](../src/backend/machine/math.ts).
- Each `machineMath.methods.*.emit` key identifies a raw emission site in
  [x87-math.ts](../src/backend/x64/x87-math.ts). These are static sites,
  including loops and alternate paths. Split slash-separated alternatives
  before looking up each token in `raw` (hex bytes and catalog form) or
  `nonSeed` (excluded bytes). In particular, FXCH, FSUB, FADDP and FSCALE
  in `expCore` have no seed IDs.
- `tests` points to representative calls in the audited test and probe
  files. An empty list means the scan found no call there. The math tests
  exercise program behavior or the presence of software routines. None of
  these references establishes complete form coverage, production frequency
  or independently checked bytes.

### Reading the totals

- The direct total counts each canonical ID once across the 73 direct
  methods and two standalone encoders. The report lists every contributing
  method and its concrete forms. The four macros observe nine IDs. The
  `tailJump` helper observes JMP in its own category.
- The raw x87 trace contains 29 static emission sites and 30 distinct
  encoding tokens, including four outside the catalog. Those sites
  observe 23 of the 25 x87 IDs. FLDZ and FABS have no audited raw sites.
  All 25 lack direct encoders.
- ARM64 counts logical method implementations and software fallbacks.
  The 75 implementations include inherited `tailJump`. The nine fallbacks
  comprise the `div` and `idiv` software loops and seven machine math
  interface methods. The report lists the no-op prefetch and the
  target-only methods separately. These totals describe the audited
  logical surface. The forms and architectural effects on each target
  still need their own tests.
- Verification requires a typed encoder, its test obligations and bytes
  checked by the independent oracle. Working tree metadata, pinned
  test call sites, macro components and raw emission sites supply no
  credit toward the threshold. Production use and frequency require
  separate runtime measurements.

The [offline fixtures](../tests/fixtures/assembler-oracle/inventory.ts)
use the method and form names from the audit. The x64 listing records the
operands, instruction offsets and bytes before relocation. Both assemblers
reject an unknown branch predicate before writing the instruction. The
[fixture tests](../tests/assembler-oracle.test.ts) distinguish runtime
rejections from TypeScript restrictions. Unsupported examples and these
offline checks carry no independent verification credit.

## What counts

- Each ID in a group's `contracts[].ids` inherits that group's owner and
  test plan. Multiple IDs can share a contract when their operand access,
  features and effects match. Each still needs its own evidence.
- Count MOVABS under MOV and SAL under SHL. Count widths, immediate values,
  addressing modes, prefixes and vector lengths under the same ID. For
  example, REP MOVSB and MOVSB share one entry. MOVSD is the scalar
  double-precision move.
- Jcc, SETcc and CMOVcc each have one ID. The `conditions` array indexes all
  16 predicates in encoding order. Slash-separated names select the same
  predicate. Test every predicate for each family.
- ADDPD reads its destination. VADDPD has two independent sources. Their
  distinct architectural contracts can earn separate credit. The FMA3
  representatives use order 132. The 213 and 231 spellings map to the same
  counting keys, but their operand positions differ. Never rewrite operands
  using the alias table.
- `plan.typedApi` describes a proposed encoder signature for each ID and
  operand tuple. The common and group `tests` list obligations. Null API
  and oracle references and an empty test list in `plan.evidence` mean
  unaudited, including for existing methods. A seed, macro expansion, raw
  byte sequence or production observation earns no verification credit.
  Keep verified encoders, public methods, observed instructions and ARM64
  implementations or fallbacks in separate totals.

## Reading a contract

The forms select a bounded subset of the
[Intel instruction reference, volume 2](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html).
For example, `rw:r64 r:r64/m64` reads and replaces a 64-bit register and
reads a register or eight bytes of memory. The API arguments are the two
operand types in that order. The access markers describe effects.

| Notation                      | Meaning                                                                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `r:`, `w:`, `rw:`             | Read, write, or both. Include conditional accesses. Address calculation reads base and index.                                                                                          |
| `()`, `lock`, `rep`           | No arguments, a required locked memory form, or a repeat prefix. Only the repeat form uses effects marked `rep:`.                                                                      |
| `rN`, `CL`, `AXn`, `DXn`      | N-bit register, fixed count register, accumulator or high half. AXn includes AL and AX for narrow CMPXCHG. A 32-bit write clears the upper half. Exclude high-byte registers with REX. |
| `address`, `mN`, `mNa`        | Effective address alone, N-bit memory operand, or memory aligned to N/8 bytes. Honor extra alignment in the contract.                                                                  |
| `iN`, `uN`, `relN`, `cc`      | N-bit immediate pattern, unsigned selector or count, signed PC-relative displacement, or predicate. Sign-extend shorter immediates in 64-bit ALU operations, CMP, MOV and PUSH.        |
| `xmm`, `ymm`                  | 128- or 256-bit vector register, indices 0–15. Legacy writes preserve bits above XMM. VEX writes clear bits above the destination vector width.                                        |
| `STi`, `ST0`, `newST0`, `TOP` | Live x87 stack slot 0–7, current top, pushed result and stack pointer. A push requires room. Pop destinations use pre-pop indices.                                                     |

`flags` refers to RFLAGS effects on normal completion. The checker validates
each instruction's family and the exact description shared by that family.
Review any wording change together with the checker's `flagEffects` table.
`implicit` lists additional register and memory effects, including possible
changes to MXCSR and the x87 status word. The checker compares the complete set
of effects for each ID, including access modes and `rep:` qualifiers.
Order is immaterial. An empty list means no additional effects.
Ordinary instruction fetch, sequential RIP updates, exception delivery and
callee-specific clobbers are outside this model.

All forms assume x86-64 long mode. `cpu` adds required features and `os`
states the execution precondition. A plus joins requirements. XMM and x87
state must be enabled and preserved by the OS. AVX forms require OSXSAVE
and XCR0 bits 1 and 2. Check OSXSAVE before XGETBV. Check the individual
feature bits even when the roadmap groups instructions together. For example,
the YMM form of VPTEST in the AVX2 group requires AVX. User probes, counters
and system calls require permission and the appropriate OS ABI.

`use` selects an intended consumer or an encoder-only rationale and an ARM64
strategy. For example, XCHG can swap two registers through a temporary.
A memory XCHG is implicitly locked and requires an atomic read-modify-write.
For naturally aligned memory, [Arm64Assembler.atomicExchange](../src/backend/arm64/assembler.ts)
uses an exclusive retry loop with barriers. A proposed fallback still needs
tests before a shared operation can rely on it. Follow the
[machine model](intrinsics.md).

## Adding a form or operation

1. Look up the counting key with `canonicalId`. Extend an existing form
   or split a shared contract when only some IDs change. Keep each ID in
   one place. Update the [legal tuples](../scripts/assembler-forms.mjs).
   Check the operand order, feature gates, flags, register effects
   and fallback against the reference and the owner issue. Keep the
   checker's `implicitFamilies` and `usesMXCSR` rules in sync with any
   changes to implicit effects.
2. For a new counting key or replacement, obtain review of the roadmap
   change and document any omission. Update the independent seed list in
   the validator, group counts, ownership and tests alongside the catalog.
3. Run the ordinary checker and focused tests above. Regenerate the report
   and review the named gaps and the mapping from historical methods.
   Keep the pinned inventory intact until the next deliberate audit.
4. Keep evidence separate from the seed definitions. For verification,
   the typed encoder must pass the catalog's operand, feature, effect and
   listing obligations as well as the independent hosted byte checks.
   [Oracle work in #820](https://github.com/nona-friends/nona/issues/820)
