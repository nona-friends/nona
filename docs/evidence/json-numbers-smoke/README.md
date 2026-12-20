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
copies. Full hosted evidence remains **pending**: the local-only task forbids
pushing this workflow. The prepared `json-number-formatting-evidence` workflow
must complete after the harness pushes the branch; retain its exact-commit
artifact and report before accepting the performance portion of #733.
