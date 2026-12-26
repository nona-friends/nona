# Assembler instruction catalog

The [catalog](assembler-catalog.json) assigns the 415 x86-64 candidates in
[#818](https://github.com/nona-friends/nona/issues/818) to ten owner issues.
It defines the forms to check in [#819](https://github.com/nona-friends/nona/issues/819).
It makes no claim about how many encoders exist or meet the 400-instruction goal.

Run both checks from the repository root with Node.js 26.

```sh
node scripts/check-assembler-catalog.mjs
node --test --test-concurrency=1 tests/assembler-catalog.test.ts
```

The [validator](../scripts/check-assembler-catalog.mjs) checks the roster,
owners and contracts offline. It imports no compiler code. Call
`validateCatalog(readCatalog())` to get a list of problems. For valid data,
`catalogEntries(data)` resolves shared definitions into one record per ID.
The [mutation tests](../tests/assembler-catalog.test.ts) exercise these checks.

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

| Notation                      | Meaning                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `r:`, `w:`, `rw:`             | Read, write, or both. Include conditional accesses. Address calculation reads base and index.                                                                                               |
| `()`, `lock`, `rep`           | No arguments, a required locked memory form, or a repeat prefix. Only the repeat form uses effects marked `rep:`.                                                                           |
| `rN`, `CL`, `AXn`, `DXn`      | N-bit general register, fixed count register, or the accumulator and high half at the selected 32/64-bit width. A 32-bit write clears the upper half. Exclude high-byte registers with REX. |
| `address`, `mN`, `mNa`        | Effective address alone, N-bit memory operand, or memory aligned to N/8 bytes. Honor extra alignment in the contract.                                                                       |
| `iN`, `uN`, `relN`, `cc`      | N-bit immediate pattern, unsigned selector or count fitting N bits, signed PC-relative displacement, or predicate. Sign-extend i32 on a 64-bit arithmetic operation or PUSH.                |
| `xmm`, `ymm`                  | 128- or 256-bit vector register, indices 0–15. Legacy writes preserve bits above XMM. VEX writes clear bits above the destination vector width.                                             |
| `STi`, `ST0`, `newST0`, `TOP` | Live x87 stack slot 0–7, current top, pushed result and stack pointer. A push requires room. Pop destinations use pre-pop indices.                                                          |

`flags` refers to RFLAGS effects on normal completion. `implicit` lists
additional register and memory effects, including possible status changes
to MXCSR and the x87 status word. Empty means no additional effects.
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
strategy. A proposed fallback still needs tests before a shared operation
can rely on it. Follow the [machine model](intrinsics.md).

## Adding a form or operation

1. Look up the counting key with `canonicalId`. Extend an existing form
   or split a shared contract when only some IDs change. Keep each ID in
   one place. Check the operand order, feature gates, flags, register effects
   and fallback against the reference and the owner issue.
2. For a new counting key or replacement, obtain review of the roadmap
   change and document any omission. Update the independent seed list in
   the validator, group counts, ownership and tests alongside the catalog.
3. Run both structural checks above. For verification, the typed encoder
   must also pass operand rejection and listing tests and the independent
   hosted byte checks in [#820](https://github.com/nona-friends/nona/issues/820).
   Keep evidence separate from the seed definitions.
