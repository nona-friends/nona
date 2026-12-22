# Status and roadmap

## Current release

**v0.39.0** — see the [changelog](/changelog). Nona is experimental: it has not had a security audit and is not a drop-in replacement for Node.js.

## Test262 audit

As of 2026-12-20, [#739](https://github.com/nona-friends/nona/issues/739) is
unfinished: no candidate compiler SHA is frozen and no complete Linux x64 or
Windows x64 audit has been dispatched. Pass, fail, skip, timeout and crash counts
are **unmeasured**, not zero, for language, built-ins, Atomics, Annex B and
supported later features on both platforms. Intl is reported separately and is
also unmeasured. A supported-contract audit does not establish full ECMAScript
conformance. Filtered CI results cannot substitute for it.

The v0.8.0 README reported the following Windows x64 aggregates. They remain
archival claims: only nine filtered historical CI reports have been recovered,
not the complete audit behind these numbers.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

The exact historical tag compiler is
`156192eb98a4c80851cdb89633f900c53b77c641`; the retained Test262 revision is
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`. The current-candidate audit has
no compiler revision or raw reports to cite. The retained evidence establishes
no current regression comparison or failure dispositions. Earlier focused
measurements use other selections and compiler revisions and must stay separate.

The [Test262 reference](/reference/test262) contains per-platform/category status,
all recovered filters, raw evidence locations, harness limits, historical
comparison limits, freeze/resume/completion rules and both platforms' commands.
Regression investigation, confirmed-defect follow-ups and the separate
Node-witness appendix remain pending. Existing related work includes
[#742](https://github.com/nona-friends/nona/issues/742) (RegExp index-pair
identity) and [#748](https://github.com/nona-friends/nona/issues/748) (Intl locale
data); they are not new findings of this audit. Missing Intl data must be
classified separately from algorithm failures.

## Open work

Language and library gaps:

- [#44](https://github.com/40oleg/nona/issues/44) — Promise reactions: a dedicated promise kind and one record per `then`.

Performance, the main line of the [roadmap](https://github.com/40oleg/nona/blob/main/docs/roadmap.md):

- Calls and allocation: [#47](https://github.com/40oleg/nona/issues/47) (call overhead), [#48](https://github.com/40oleg/nona/issues/48) (short-lived objects), [#235](https://github.com/40oleg/nona/issues/235) (inlining), [#236](https://github.com/40oleg/nona/issues/236) (scalar replacement).
- Generated code: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (optional chaining, `%`, direct calls, typed-array loops, `switch` jump tables, dead-zone checks).
- Library: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (RegExp start scan), [#262](https://github.com/40oleg/nona/issues/262) (`shift` and `splice` on large arrays).

The full list is on [GitHub](https://github.com/40oleg/nona/issues).

## Detailed reports

- [ES2020 status for 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (Russian)
- [Release history](/changelog) and the [development log](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (Russian)
- [Roadmap: V8-inspired plan and target architectures](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [Release roadmap 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (Russian)
