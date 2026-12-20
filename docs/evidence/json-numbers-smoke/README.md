# JSON numeric smoke receipt

This Windows x64 run used Node 26.9.0 and 100 input elements per workload.
It validates the paired measurement tooling, not performance acceptance.
`identity.json` identifies the parent commit and dirty working tree;
`source.patch` records the runtime changes at measurement time. The benchmark
and shared corpus are in `bench/json-numbers.mjs` and
`tests/helpers/json-number-patterns.ts` in the containing revision.

Command: `node bench/json-numbers.mjs --smoke --out work/json-number-smoke`.

`rows.json` retains all 24 raw measurement rows. `report.md` reports the
before/after execution times, allocations, selection/emission costs and copies
for integer arrays, float arrays and mixed objects in both sinks. Each timing
is a single smoke sample, so no speedup or digit-selection bottleneck is claimed.

The 100-element float array changes from 100 temporary numeric strings to zero
in both sinks. Integer controls have zero selections and numeric temporary
copies.

## Hosted evidence supersedes the pending review statements

The [retained hosted evidence](../json-numbers-hosted-50647385262/README.md)
resolves the former pending hosted-performance finding. Run `50647385262`
successfully measured clean source `8be709bc907f3a6ecf9eee1ffb04bd597f2b71e0`
with `smoke=false`. The complete artifact `17375195803` is committed alongside
the report, identity, raw rows, test output and provenance records, with verified
SHA-256 `ce71cd9d8f62dc3a64e0ddfe630eeafd0348c74639247f00a65ad5e3fb508a37`.
Both 100,000-pattern storage-strategy tests and ordinary Number conversion
passed; all integer, float and mixed workload rows for both encodings are
reported there with sampling and timer-overhead limitations.

Earlier no-run queries described the state before this diagnostic dispatch.
The dispatch head `0cb9a7b3e56ffde2edef2574041e77e876aedf5e` differs from the
explicitly pinned source checkout. Accept the measured identity only together
with the retained workflow, checkout log and execution receipts; equality with
the dispatch head is not required for this pinned-source diagnostic run.
Fresh hosted validation is needed if production code changes; this evidence
integration preserves it. Required PR CI and coordinator label/milestone checks
remain in force. No merge, release or dependent work is authorized.
