# JSON peak-memory acceptance record (#718)

## Current results

The final integrated [JSON comparison and native regressions](https://github.com/nona-friends/nona/actions/runs/50424732646)
on PR head `72f63c9b4256db98e7ced24d333c029dee6abfec` measured ten fresh
scale-1 executions per revision on the same Linux x64 runner. Median production
peak RSS fell from 769.211 to 397.246 MiB (48.357% reduction), meeting the
400 MiB target. Median whole-process time increased from 1,504.679 to
1,861.650 ms (23.7%). The original fixture and byte-for-byte Node.js oracle
checks are retained. The Linux and Windows GC-stress regressions and
[full integrated validation](https://github.com/nona-friends/nona/actions/runs/50424732901)
passed on this head before [PR #760](https://github.com/nona-friends/nona/pull/760)
merged.

[Raw comparison artifact 17283457630](https://github.com/nona-friends/nona/actions/runs/50424732646/artifacts/17283457630),
SHA-256 `a80e4102d2061c5c905b1f4ce2314d1bbc2ee2a80e48e921de1c8364b78a4ee5`.
Earlier measurements below preserve the progression toward that target.

## Earlier measurements

The [paired Linux run](https://github.com/40oleg/nona/actions/runs/49881760391/job/153731331984)
measured ten fresh scale-1 processes per revision on one runner. Production
median peak RSS fell from 769.207 MiB at `ef958302` to 660.789 MiB at
`27562605`, a 14.095% reduction. The result remains 260.789 MiB above the
400 MiB target. Compact, read and pretty outputs matched the Node oracle
byte for byte. The parsed-root census measured 176,495,688 bytes in a separate
instrumented process.

Whole process median time fell from 1,540.080 to 1,521.210 ms. Pretty printing
increased from 245.640 to 292.948 ms. Its candidate event peak accounted for
396.147 MiB of managed storage plus 147.724 MiB of native storage. The latter
includes 128 MiB of builder capacity. The [raw artifact](https://github.com/40oleg/nona/actions/runs/49881760391/artifacts/17043040424)
retains the independent diagnostic and production samples. Its SHA-256 is
`6145e6c46e9f8b97d8e267cedf4474e3b7518df74645dab1b82d085178a0ad97`.

The [compact pretty-array buffer](runtime-memory.md#json-output-ownership-and-reservation)
and shorter module-root lifetimes together reduced production peak RSS from
769.219 to 615.977 MiB in ten fresh runs per revision on a second Linux
runner. This is a 19.922% reduction with 215.977 MiB still above the target.
The fixture and complete Node oracle outputs matched. Whole process median
time fell from 2,180.141 to 2,013.585 ms. Pretty printing took 380.068 ms
versus 312.855 ms. The [dedicated workflow](https://github.com/40oleg/nona/actions/runs/49889766305)
passed Linux and Windows GC-stress regressions at `77e25d5e`. Its
[raw artifact](https://github.com/40oleg/nona/actions/runs/49889766305/artifacts/17047840025)
has SHA-256
`137d3c7c5f28ece608e240df3798efcfe0eafdcd638f3622b5e83d03aaa764cf`.

An instrumented Windows comparison used 4,096 records with 768 code units
per string and equal-length indentation. ASCII payloads used 11.09 MiB
of peak accounted storage with the compact buffer and 15.97 MiB with
the wide buffer. CJK payloads used 26.84 MiB compact and 15.97 MiB wide.
In UTF-8 each CJK code unit in the probe takes three bytes. Large arrays
with such payloads can exceed the wide buffer's storage. Production peak
RSS on this input remains unmeasured.

The follow-up keeps one byte per Latin-1 code unit and promotes the buffer
to UTF-16 before appending other Unicode code units. In the same bounded
probe, ASCII used 11.97 MiB of peak accounted storage with the promoting
builder. CJK used 15.97 MiB in both buffer paths. At `6cf6a72f`, the
[paired hosted run](https://github.com/40oleg/nona/actions/runs/49992155454)
measured 769.201 MiB before and 615.910 MiB after, with ten fresh executions
per revision and matching compact, read and pretty outputs. The
[raw artifact](https://github.com/40oleg/nona/actions/runs/49992155454/artifacts/17087488014)
has SHA-256
`be142567e5176e91e74a72324f5e7af6dd7f4a8a7cff3050630f64eb473d9dfa`.
The target remains 215.910 MiB away from that measurement.

At scale 0.20, a separate Windows diagnostic found 31.6 MiB of wholly empty
managed chunks before pretty printing. This counts mapped capacity whose
cells carry no current-epoch marks. It does not establish their Linux RSS
contribution. The allocator now
[returns retired empty chunks](runtime-memory.md#returning-empty-chunks-to-the-operating-system)
after sufficiently large collections.

At `e9f8d03f`, the [paired Linux measurement](https://github.com/40oleg/nona/actions/runs/50000279843/job/154124988426)
reduced peak RSS from 769.207 to 473.207 MiB, or 38.481%, with ten fresh
executions per revision and byte-for-byte agreement. The whole-process median
rose from 1,503.547 to 1,743.430 ms on that runner. The
[raw artifact](https://github.com/40oleg/nona/actions/runs/50000279843/artifacts/17092438259)
has SHA-256 `59d1a6f932aa8278300638ac281527f9e807ced9aa8a0668f7d25d79f0461e76`.
The result exceeds the target by 73.207 MiB. A bounded scale-0.20 diagnostic
with the allocator change showed that a collection after the last use of
the parse source releases a further 11.7 MB of mapped storage before pretty
printing. The follow-up requests collection at the next existing safepoint
after a large parse, with an intervening collection before another request.
Two bounded Windows runs with the first-request policy sampled 95.85 and
96.35 MB of RSS after pretty printing. Two unmodified controls sampled
107.51 MB, with matching workload checks. The release target still needs
an exact hosted measurement.

The [paired Linux run](https://github.com/40oleg/nona/actions/runs/50006010218/job/154155173208)
at `2bebe728` measured 769.172 to 417.309 MiB peak RSS on the unchanged
fixture, a reduction of 45.746%. The candidate exceeded the target by
17.309 MiB. All ten runs per revision verified identical outputs. The
whole-process medians were 2,392.576 and 2,964.733 ms. The
[raw artifact](https://github.com/40oleg/nona/actions/runs/50006010218/artifacts/17096452483)
has SHA-256 `254f06fc4b6ea290ff072f58bc744a70373cb1adc502968665bf5b8145172e48`.

On the same bounded fixture, an initial 64-entry cache for short string values reduced
sampled RSS after pretty printing from 95.84–95.87 MB to 92.54–93.09 MB.
All four runs returned the same checksum and output length. The phase
timings overlap. The short-value cache keeps its records separate from
property keys and only applies to large inputs. This observation is from a
scale-0.20 Windows diagnostic.

Increasing the value cache to 256 entries on that same Windows fixture
reduced the sampled post-pretty RSS from 92.53–92.59 MB to 91.63–92.15 MB
across two runs per size. These runs returned the same workload checks.

## Initial workflow setup

The [original status receipt](evidence/json-memory-step3-status.json) records
source/fixture identities and bounded local verification. The
[review follow-up receipt](evidence/json-memory-review-status.json) records the
new exact-head queries, dispatch attempt and local checks. Dispatch still returns:

```text
HTTP 404: workflow json-memory.yml not found on the default branch
```

At review follow-up, the published `nona/issue-718` head is
`53fbcc57ca7959a14a577ed626e2bf5af7b05ef4`. The workflow is absent from `main`,
the Actions query for that exact head returns zero runs, and the branch has no
open or closed PR at that time. The review was limited to local verification.

The follow-up adds a push trigger scoped to `nona/issue-718`, so the harness's
next publication can start the paired workflow before opening a PR and without
installing the workflow on `main`. The job condition accepts that push, and
push/PR runs for the same branch share a concurrency group. This is a startup
repair, not a measurement receipt. The blocking review finding remains unresolved
until the hosted results below exist; #718 must remain open. No successful
dispatch, pending job or local smoke is counted as hosted evidence.

The preceding release gate was verified: [v0.38.0 is published](https://github.com/40oleg/nona/releases/tag/v0.38.0),
the [release workflow succeeded](https://github.com/40oleg/nona/actions/runs/49733587336)
at tag commit `f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c`, all eight native
archives and `SHA256SUMS` are uploaded and nonempty, and milestone 33 is closed
with zero open issues. #718 belongs to the current v0.39.0 milestone; this work
does not advance a later release.

## Revisions and measurement protocol

The [acceptance workflow](../.github/workflows/json-memory.yml) checks out:

- **Before:** `ef9583026ca2e8d3a7711ebc92959e4f84ad934b`, after diagnostic tooling
  was added and before either optimization commit. Instrumentation is disabled
  for the production binaries.
- **After:** the exact PR head SHA, with production contiguous/adaptive defaults
  and serializer exception cleanup. Its identity is saved, rather than inferred
  from a moving branch name or the PR merge ref.

Both compilers build in separate directories. The same current measurement
script drives them, using `--compiler-root` for the before checkout. No branch
switch is needed. Their production, diagnostic and oracle processes run
sequentially in one Ubuntu 24.04 x64 job, with Node 26.9.0. Native regressions
run independently on separate hosted Linux and Windows runners, even if the
measurement job fails. Each runner uses test-file concurrency 1. The private
allocation counters require Linux x64 or Windows x64. Portable builds still check
the exception paths, Unicode output and repeated serialization without counters.

For each revision, ten fresh `SCALE=1` production executions of the unchanged
[`json-big.mjs`](../bench/real/json-big.mjs) have no warm-up. `/usr/bin/time -f %M`
wraps only the executable: compilation, Node oracles and diagnostic processes
are outside its RSS scope. The report computes the arithmetic mean of sorted
samples 5 and 6 as the median. All ten stdout/stderr/status/RSS samples remain
available, including earlier successes if a later sample fails.

The fixture's SHA-256 is
`ad12f8aa20a0494ee92b67074c7342c4038dce02cc453f12e2cb98c4965679be`.
The runner checks both revisions' fixture bytes and checks again after the run.
It records source tree/commit, relevant source and lockfile hashes, tooling
hashes, binary hashes, compiler logs, runner name/image/kernel/CPU/RAM, runtime
versions, workflow event and attempt. Paired reduction rejects different
machines, changed tooling/fixtures, dirty production checkouts, missing samples,
missing RSS and changed outputs. CPU usage counters and instantaneous MHz are
recorded but excluded from machine-identity comparison.

Four separate passes serve different purposes:

| Pass             | Evidence and limits                                                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production       | Ten untouched fresh-process RSS samples and the fixture's stringify/read/parse/pretty timings.                                                                                                                                              |
| Events           | Ten separate instrumented passes, including median generation (records/s) and write throughput. External 5 ms RSS sampling and native allocation-event peaks measure inside synchronous phases. The report labels these timings diagnostic. |
| Census / collect | One pass each: per-root rounded managed and exclusively owned native storage; separate forced-collection evidence. Neither supplies production timing/RSS.                                                                                  |
| Verification     | Node and Nona separately serialize every generated and parsed value, write complete compact/read/pretty outputs and compare every byte. SHA-256 and lengths are retained. Verification work cannot contaminate timing.                      |

`bench/11_json.mjs` runs unchanged at scale 0.1, with ten fresh processes per
revision/runtime. A separate fixed, 104-code-unit document repeatedly
serializes and parses 50,000 times per fresh process, reporting ms and
operations/s. Node checks its complete output outside native timing. These
workloads answer different questions: a smaller bulk array and repeated tiny
documents. Smoke reduces their sizes and is never an acceptance measurement.

## Buffer comparison and the production choice

The after revision repeats all four contiguous/segmented × current/adaptive
combinations at 16 KiB segments. Each combination runs ten fresh production
processes for one long ASCII field, equal content split into 64-byte fields,
the original fixture and `11_json.mjs`. Separate diagnostic passes record
native old/new capacity, copied prefix bytes, final managed copies, overlap and
same-process phase RSS. Node checks values, checksums and output hashes.

Compare reservation with growth held fixed, then growth with reservation held
fixed. An individual large append remains contiguous within a segment:
segmentation alone cannot remove its worst-case quote reservation. Adaptive
reservation addresses that case. Segments avoid prefix copies for many fields
but can retain slack. The existing [step-2 smoke receipt](evidence/json-buffers-step2-smoke.json)
shows these mechanisms at small sizes; it does not show which dominates at
scale 1. A matrix row with `current` reservation also retains the after revision's
exception cleanup, so it cannot replace the actual before revision.

The hosted buffer comparison supports contiguous/adaptive growth for the
original fixture. Median peak RSS was 769.12 MiB with that combination and
792.29 MiB with segmented/adaptive growth. Adaptive reservation also increased
the long-ASCII median stringify time on this host.

## Live storage and outstanding results

At each census marker, `graphManaged + graphNative` is a lower bound for that
single root's storage. `graphStrings` is already a subset. The initial
ten-record smoke measured 15,504 rounded managed plus 2,040 owned native bytes
for the parsed graph: **17,544 bytes**, including the 4,992-byte string subset.
This cannot be extrapolated to 100,000 records: sharing, shapes, allocation
rounding, collector scheduling and allocator residency differ.

The [hosted comparison](https://github.com/40oleg/nona/actions/runs/49867123965/job/153671807467)
measured baseline `ef958302` and candidate `cdd2f0e7`. Ten fresh scale-1
processes per revision gave median peak RSS of 769.197 and 769.078 MiB,
respectively. The candidate exceeded the 400 MiB target by 369.078 MiB.
Its parsed-root lower bound was 176,495,688 bytes, leaving 242,934,712
bytes of the target budget for other storage.

Pretty printing had the highest accounted peak in the diagnostic passes.
At that event the candidate accounted for 560,990,032 managed bytes and
165,797,448 native bytes, including 134,217,728 bytes of builder capacity.
The final copy belongs to managed storage. The separate parsed-root
census establishes a lower bound for that root. Attribute phase peaks
using the synchronous allocation counters and the same process's RSS samples.

## Evidence and remaining work

The [paired artifact](https://github.com/40oleg/nona/actions/runs/49867123965/artifacts/17036901442),
SHA-256 `93763d19f9b6ed844214c7c05c0b6e952b94d566797338c1a9997621d6a927c9`,
contains the phase and small-workload medians, both revisions' raw samples,
and the four-way buffer comparison. Complete compact and pretty output
matched Node. This receipt predates the module-root change described in the
[runtime memory reference](runtime-memory.md#module-evaluation-roots).

The workflow uploads `json-acceptance-linux-<head-sha>-<attempt>` even on
failure. Its `report.md` and `report.json` reduce the complete raw before/after
samples, verification outputs and four-way comparison; logs and raw failures
remain beside them. Regression artifacts are named
`json-regressions-<os>-<head-sha>-<attempt>` and retain the test log plus native
execution evidence. Artifacts are retained for 90 days; preserve a durable copy
and SHA-256 before expiry.

The final acceptance run met the 400 MiB target and the PR's full
`full-ci` and `gc-stress` validation passed. The workflow checks out the exact PR
head once per update and retains manual dispatch support.

The shared-builder regression suite runs the portable string tests on both
hosts. The separate `strings.test.ts` file invokes compiled PE images and
runs on the Windows host.

The original local validation covers tooling unit tests, the smoke diagnostic
runner, the four-way smoke controls and two focused native diagnostic checks.
The review follow-up reruns the tooling and native diagnostic test files with
concurrency 1; exact results are in its receipt. Local checks cannot supply hosted
Linux/Windows acceptance. No full/long suite or scale-1 benchmark runs on the
owner's PC.
