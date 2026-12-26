# Intl

Nona implements a subset of ECMA-402 in a JavaScript prelude compiled into
programs that need it. Formatting, collation, plural rules and segmentation
use English data ([#300](https://github.com/40oleg/nona/issues/300)).
[Opt in at build time](#build-selection) for English or Russian display names
and locale metadata. Neither service needs installed ICU.

## Design

- `NumberFormat`, `DateTimeFormat`, `Collator` and `Segmenter` match `en-US` and `en`
  by prefix. If no request matches, they default to `en-US`. `PluralRules`
  uses `en`. The optional name tables leave these choices unchanged.
- The English formats follow Node.js ICU data. The tests in
  `tests/intl.test.ts` compare en-US output against Node.js through `runOracle`.
- The time zone is UTC: Nona's local time zone is UTC. `timeZone` accepts
  `UTC`, `Etc/UTC`, `GMT` and fixed offsets (`+05:30`); named IANA zones are
  not available (`RangeError`).
- Collation approximates the root collation order (ICU's CLDR root) for the
  `en` locale: primary letters, then accents, then case, with `sensitivity`,
  `numeric`, `caseFirst`, `ignorePunctuation` and `usage`. It uses the Unicode
  normalization tables, so those are linked with `Intl.Collator` and
  `localeCompare`.
- Only the Gregorian calendar and the `latn` numbering system exist.
- **Linking.** The prelude is linked when the source names `Intl`,
  `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, `localeCompare` or
  `Segmenter` (`src/link.ts`, part `intl`); the segmenter lives in
  `src/lib/runtime/intl-segmenter.js` and is bundled with the `Intl` prelude
  (`src/runtime/intl-source.ts`). Other programs do not pay for it
  (`--print-link` shows the reason). Like the other preludes it adds no
  top-level bindings.

## Supported API

| Constructor / function                                                               | Supported                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Intl.NumberFormat`                                                                  | `style` `decimal`, `percent`, `currency` (`currencyDisplay` `symbol`, `narrowSymbol`, `code`, `name`; `currencySign` `accounting`), `notation` `standard`, `scientific`, `engineering`, `compact` (`compactDisplay` `short`, `long`), `signDisplay`, `useGrouping`, `minimumIntegerDigits`, minimum/maximum fraction and significant digits, `roundingMode`, `roundingIncrement`, `roundingPriority`, `trailingZeroDisplay`; `format`, `formatToParts`, `resolvedOptions`, `BigInt` and string arguments |
| `Intl.DateTimeFormat`                                                                | `dateStyle`, `timeStyle`, `weekday`, `era`, `year`, `month`, `day`, `dayPeriod`, `hour`, `minute`, `second`, `fractionalSecondDigits`, `timeZoneName`, `hour12`, `hourCycle`, `timeZone` (UTC and fixed offsets), `calendar: "gregory"`; `format`, `formatToParts`, `formatRange`, `formatRangeToParts`, `resolvedOptions`                                                                                                                                                                               |
| `Intl.Collator`                                                                      | `usage`, `sensitivity`, `ignorePunctuation`, `numeric`, `caseFirst`, `collation` `default`; `compare`, `resolvedOptions`                                                                                                                                                                                                                                                                                                                                                                                 |
| `Intl.PluralRules`                                                                   | `type` `cardinal`, `ordinal` (English rules), `notation`, `compactDisplay`; `select`, `resolvedOptions`                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Intl.Segmenter`                                                                     | `granularity: "grapheme"` only (UAX #29 extended grapheme clusters); `segment`, `resolvedOptions`, `supportedLocalesOf` (`granularity: "word"` and `"sentence"` throw `RangeError`)                                                                                                                                                                                                                                                                                                                      |
| `Intl.getCanonicalLocales`, `Intl.supportedValuesOf`                                 | structurally valid BCP 47 tags are canonicalized; `supportedValuesOf` knows `calendar`, `collation`, `currency`, `numberingSystem`, `timeZone`, `unit`                                                                                                                                                                                                                                                                                                                                                   |
| `Intl.DisplayNames` (opt-in)                                                         | Language, region, script and currency names in the selected languages. `of`, `resolvedOptions`, `supportedLocalesOf`.                                                                                                                                                                                                                                                                                                                                                                                    |
| `Intl.Locale` (opt-in)                                                               | Locale IDs, keyword properties, `maximize`, `minimize` and [selected metadata methods](#locale-identifiers-and-metadata).                                                                                                                                                                                                                                                                                                                                                                                |
| `Intl.*.supportedLocalesOf`                                                          | on service constructors, excluding `Intl.Locale`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Number`/`BigInt`/`Date.prototype.toLocale*String`, `String.prototype.localeCompare` | delegate to the constructors above                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

`Intl.RelativeTimeFormat`, `ListFormat`, `DurationFormat`, word and sentence
segmentation, `NumberFormat` unit style and range formatting remain unsupported.
Selecting Russian names does not add Russian formatting, alternative calendar
or numbering systems, or named time zones.

## Locale data for DisplayNames and Locale

[#748](https://github.com/nona-friends/nona/issues/748) targets
[ECMA-402, 13th edition (June 2026)](https://402.ecma-international.org/13.0/)
with [Unicode CLDR 48.2](https://cldr.unicode.org/downloads/cldr-48)
([CLDR JSON 48.2.0](https://github.com/unicode-org/cldr-json/tree/48.2.0/cldr-json)).
Both constructors and the additional alias data for `Intl.getCanonicalLocales`
require an explicit selection.

### Build selection

Use `--intl-locales=en`, `--intl-locales=ru` or `--intl-locales=en,ru`
(compiler option `intlLocales: ["en", "ru"]`). A space can replace the
equals sign. Specify the option once. The compiler trims entries, ignores
case, removes duplicates and uses a fixed order of `en` then `ru`. An empty
list, an empty entry or any other name, including `en-US`, is invalid.

The option alone leaves Intl unlinked. When source usage, reflection,
`--link intl` or `--full-runtime` selects the Intl prelude, the executable
includes the requested name tables and one copy of the shared metadata.
Without the option all these paths omit the new tables. Existing formatters
keep their current locale support. Use `--print-link` to see the effective
selection beside the reason for linking `intl`.

Build and run the [language picker](../examples/language-picker.js) from
the repository root with the compiler on your path.

```sh
nona build examples/language-picker.js --intl-locales=en,ru -o picker.exe
./picker.exe
```

The picker enumerates supported languages, parses each tag with `Intl.Locale`
and looks up its language and region separately. For `ru-RU`, the English
section prints `ru-RU Russian - Russia` and the Russian section prints
`ru-RU русский - Россия`. Selecting just `ru` prints only the Russian section.

### Display names

The `Intl.DisplayNames` service uses the selected English (`en`) and
Russian (`ru`) name tables. Both locale matchers use prefix lookup, so
`ru-RU` can match `ru` when selected. If no request matches, the constructor
uses `en` when available, otherwise `ru`. `supportedLocalesOf` keeps canonical
requests that match without falling back to the default. `resolvedOptions`
reports the selected locale, type, style and fallback, plus `languageDisplay`
only for languages. Other formatters keep their existing locale sets.

| Required `type` | Input to `of` and data used                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `language`      | Unicode language ID without extensions or private use. Use the canonical language, optional script and region. Variant names are unavailable. |
| `region`        | Two ASCII letters (uppercased) or three digits, including macroregions such as `419`.                                                         |
| `script`        | Four ASCII letters in title case after normalization. Prefer `standaloneScript` for a script on its own, e.g. “Simplified Han”.               |
| `currency`      | Three ASCII letters, uppercased. Use CLDR `displayName`, independent of NumberFormat symbols and plural forms.                                |

- `style` defaults to `long`. `short` overlays the sparse CLDR short forms
  on the main names. `narrow` uses the same lookup as `short`. Currency
  names use one width. Menu, variant and other alternate names are excluded.
- For languages, `languageDisplay: "dialect"` (default) first tries the full
  tag, then language with script, language with region and finally language
  alone. Compose any remaining script and region, in that order, with the
  table's `localeSeparator` and `localePattern`. `"standard"` always starts
  with the base language. Thus English `en-GB` yields “British English” or
  “English (United Kingdom)”. Composition uses the contextual script name.
- An ill-formed code throws `RangeError`. For a well-formed missing name
  (including an unavailable component), `fallback: "code"` (default) returns
  the canonical code and `"none"` returns `undefined`. Coverage varies by
  language. A missing Russian name does not select an English translation.
  The `calendar` and `dateTimeField` categories are outside this subset.
- The 59 currency identifiers in each table come from `currencyRows` in
  `src/lib/runtime/intl.js`, the source of `Intl.supportedValuesOf("currency")`.
  Generation requires a name for each in both languages. Other CLDR currencies
  follow the missing-name rule. This leaves NumberFormat unchanged.

### Locale identifiers and metadata

The shared data targets `Intl.Locale` and canonicalization of Unicode locale
IDs. The subset covers `toString()`, `baseName`, `language`, `script`, `region`,
`variants` and the Unicode keyword properties `calendar` (`ca`), `collation`
(`co`), `firstDayOfWeek` (`fw`), `hourCycle` (`hc`), `caseFirst` (`kf`),
`numeric` (`kn`) and `numberingSystem` (`nu`). Keywords describe requests.
They do not add formatter capabilities.

- Apply structural validation, canonical case, variant and extension
  ordering and Unicode keyword normalization. The alias maps cover single
  language, script, region and variant subtags. Preserve explicit script
  and region when filling in a language replacement such as `sh` → `sr-Latn`.
  Region replacements are space-separated in CLDR preference order. Prefer
  the language's likely region if listed, otherwise the first entry.
  Compound alias keys, grandfathered tags, subdivision aliases, transformed
  extension aliases and full Unicode keyword value aliasing are excluded.
- `Intl.Segmenter` and `Intl.Segmenter.supportedLocalesOf` use the same
  canonicalization as `Intl.getCanonicalLocales`. They read a Locale's stored
  tag directly, bypassing overridden `toString()` methods even in lists.
  Both validate `localeMatcher`. For a request of `en-u-kn`,
  `supportedLocalesOf` preserves the full tag and `resolvedOptions().locale`
  returns `en` because segmentation uses no Unicode extension keys.
- `maximize()` and `minimize()` use `likelySubtags` with hyphenated keys and
  language-script-region values. Keep the language of each display name
  and alias target, `und`, and all CLDR script/region exceptions with their
  source and target languages. For example, `ru` maximizes to `ru-Cyrl-RU`.
  Preserve variants and extensions. Leave a language unchanged when no
  mapping applies. The tables omit most unnamed three-letter languages.
- `getTextInfo()` looks up the explicit or likely script in `rtlScripts`
  and `ltrScripts`. Its `direction` property is `undefined` when no script
  can be inferred, the script is unlisted or CLDR marks the direction as
  unknown (`Brai`, `Zinh`, `Zyyy`, `Zzzz`).
- [Week and hour preferences](https://402.ecma-international.org/13.0/#sec-regionpreference)
  use the explicit region, then the region of
  the `sd` subdivision, then the likely region, then `001`. A region override
  (`rg`) takes precedence without changing `locale.region`. Both keys accept
  a region followed by one to four alphanumeric characters. Nona resolves
  region aliases but does not check the subdivision registry.
- `getWeekInfo()` reports `firstDay` and `weekend` from `week` entries of the
  form `[firstDay, weekendStart, weekendEnd]` (Monday = 1, Sunday = 7,
  inclusive endpoints). Missing rows inherit `001`. The
  [first day overrides](https://unicode.org/reports/tr35/tr35-dates.html#First_Day_Overrides)
  take effect in order of priority, starting with a valid `fw`, followed by
  `rg`, `ca-iso8601` (Monday), then the base region. No other calendar
  changes the first day.
- `getHourCycles()` uses the requested `hc`, then the preferred `hourCycle`
  entry for language-region or region. If `rg` has no time data, lookup
  falls back to the base region, then `001`. For example,
  `en-US-u-rg-ruzzzz` selects Monday and `h23`.
- `getCalendars()` and `getNumberingSystems()` use the requested keyword or Nona's existing
  singleton defaults (`gregory`, `latn`). The tables provide no alternative
  preference lists, `getCollations()`, `getTimeZones()` or legacy locale
  information getters.

### Reproducing the data

From the repository root with Node.js 26, run the following commands.

```sh
node scripts/generate-intl.mjs
npm run build
node --test --test-concurrency=1 dist/tests/intl-data.test.js
git diff --exit-code -- src/runtime/data/intl-*-data.ts
```

The generator checks every input against `scripts/cldr/sha256.json` before
parsing. Paths under `scripts/cldr/48.2.0/` mirror the upstream tag's
`cldr-json/` directory byte for byte. To refresh, copy the listed files
from the reviewed release, check its license in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md),
update the version and SHA-256 pins and review the regenerated tables and
reference tests together. Treat name changes between releases separately
from option handling or canonicalization failures.

The generator writes independent `intl-en-data.ts`, `intl-ru-data.ts` and
`intl-shared-data.ts` modules under `src/runtime/data/`. The shared module
contains no translated names. Regeneration runs offline and uses no host
`Intl` data. Ordinary builds consume committed sources and never fetch CLDR
or run this generator. Generated programs need no installed ICU, network
access or additional shared library for these tables.

Distribute [LICENSE](../LICENSE) and [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)
with the generated program, including the Unicode License V3 notice.

## Startup and size

Run `npm run build` then `node bench/intl-locales.mjs` on x64. The
[benchmark](../bench/intl-locales.mjs) builds the same `console.log("ready")`
program four times. It forces `--link intl` for the last three builds to
isolate startup from lazy CLDR decoding. Each image gets one discarded
warm-up, then 21 fresh processes in rotating order. Wall time includes
process creation, prelude initialization, output and exit. The JSON includes
all samples, source commit and machine details.

Windows x64 smoke measurement, 2026-12-20 UTC, compiler
`ddccd8db1ac77e3f90a45bd0ed30d5c9a7e77fa5`, Node.js 22.22.3,
Windows 10.0.26300, AMD Ryzen 9 9950X3D, 32 logical CPUs, 31.1 GiB RAM.

| Build             | Executable bytes | Median startup (ms) |
| ----------------- | ---------------: | ------------------: |
| No Intl           |        1,319,936 |                 5.7 |
| Default Intl      |        2,397,696 |                 6.1 |
| Intl with `en`    |        2,658,304 |                 6.2 |
| Intl with `en,ru` |        2,700,288 |                 6.0 |

English adds 260,608 bytes over default Intl, including shared metadata and
constructor code. Russian adds another 41,984 bytes. Small timing differences
on a shared machine do not establish a speed difference. All four images
imported only `KERNEL32.dll` and `KERNELBASE.dll`. The benchmark checks for
distinctive table strings. [Link tests](../tests/intl-link.test.ts) also check
the complete serialized tables and compare unlinked images byte for byte.

The bilingual picker ran on Windows with those same two DLL imports. Its
cross-compiled Linux x64 ELF had four `PT_LOAD` segments and no `PT_INTERP`
or `PT_DYNAMIC` segment. This checks the file's dependencies without running
the Linux program.

The [hosted Ubuntu x64 run](https://github.com/nona-friends/nona/actions/runs/51119036509)
on 2026-12-22 UTC measured compiler
`f2d7c4bce16ae703d7fb6abcc178adbb07d1c861` with Node.js 26.9.0 on an
AMD EPYC 7763 runner (4 logical CPUs, 15.6 GiB RAM). The
[raw results](https://github.com/nona-friends/nona/actions/runs/51119036509/artifacts/17580475141)
include all 84 measured processes in `cost.json` and the eight selected
Test262 outcomes in `test262.json`. All eight passed with zero skips on
Linux using the same Test262 revision as the Windows run below.

| Build             | Executable bytes | Median startup (ms) | Median peak RSS (MiB) |
| ----------------- | ---------------: | ------------------: | --------------------: |
| No Intl           |        1,290,240 |                 2.7 |                  1.15 |
| Default Intl      |        2,347,008 |                 3.2 |                  2.29 |
| Intl with `en`    |        2,613,248 |                 3.4 |                  2.57 |
| Intl with `en,ru` |        2,654,208 |                 3.4 |                  2.52 |

English added 266,240 bytes over default Intl. Russian added 40,960 bytes
over English alone. All four Linux images passed the [benchmark's](../bench/intl-locales.mjs)
`readelf` checks for absence of an interpreter and shared library dependencies.
Linux samples include the GNU time wrapper. RSS is the median of the
per-process peaks. The small RSS difference between the two opt-in builds
does not establish a memory saving. Windows reports RSS as `null`.

## Focused Test262 and CLDR checks

After `npm run build`, use the [pinned Test262 checkout](test262.md)
including `test/intl402` and run this command from the repository root.

```sh
TEST262_EXCLUDE_FEATURES= TEST262_INTL_LOCALES=en,ru TEST262_JOBS=1 \
  TEST262_FILE_LIST=tests/test262-intl-locales.txt \
  TEST262_REPORT=work/intl-locales.json node scripts/test262-smoke.mjs intl402
```

The [eight selected cases](../tests/test262-intl-locales.txt) ran on Windows
x64 against the compiler above at Test262 revision
`7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`. All eight passed with zero skips.
The usual `post-es2020` filter excludes both `Intl.Locale-info` tests here.
Clear it for this list. Omit `TEST262_INTL_LOCALES` for default compilation.

| Group                      | Passed | Checks                                                                |
| -------------------------- | -----: | --------------------------------------------------------------------- |
| `DisplayNames`             |      3 | Invalid fallback option, ill-formed region, resolved language display |
| `Locale`                   |      2 | Week info keys and first day from Unicode extension                   |
| `Intl/getCanonicalLocales` |      2 | Locale objects and duplicate removal                                  |
| `Intl/supportedValuesOf`   |      1 | Agreement with currency display name coverage                         |

- **Semantics.** No failures in this selection. [Native tests](../tests/intl-display-names.test.ts)
  also check negotiation, malformed and unknown codes, fallback and the
  language picker. [Locale tests](../tests/intl-locale.test.ts) cover aliases,
  option order and metadata. For `und-Cyrl`, Node.js 22.22.3 reported
  `undefined` for `.language`. Nona returns `"und"` as required by
  [GetLocaleLanguage](https://402.ecma-international.org/13.0/#sec-getlocalelanguage).
  The test checks this getter directly against the standard.
- **Data versions.** Native names in all four categories and likely subtags
  for both locales matched the pinned CLDR JSON fixtures. English `saz` is
  “Sourashtra” in [48.2.0](../scripts/cldr/48.2.0/cldr-localenames-full/main/en/languages.json).
  Node.js 22.22.3 with ICU 78.2 returned “Saurashtra”, matching
  [CLDR 48.0.0](https://github.com/unicode-org/cldr-json/blob/48.0.0/cldr-json/cldr-localenames-full/main/en/languages.json).
- **Outside the subset.** Calendar and date-time field display names, full
  alias coverage and the unavailable locale information methods described
  above are outside these counts. This selection does not measure the whole
  `intl402` suite.

## Test262 `intl402`

The following historical audit predates the opt-in constructors and alias
tables. Its totals and failure categories describe that original build.
The focused run above is independent.

Revision `7ab7fafa0003f73fc85c1b95d88094d33f7eb8bd`, Windows x64,
`TEST262_EXCLUDE_FEATURES=post-es2020` (which already drops `Temporal`,
`Intl.Locale-info`, `Intl.DurationFormat` and `Intl.Era-monthcode`). Sparse
checkout: add `test/intl402` to the directories in
[test262.md](test262.md). Each group:

```sh
TEST262_EXCLUDE_FEATURES=post-es2020 TEST262_JOBS=2 node scripts/test262-smoke.mjs intl402/NumberFormat
```

| Group (`intl402/…`)               | Pass | Fail |
| --------------------------------- | ---: | ---: |
| `NumberFormat`                    |  178 |   73 |
| `DateTimeFormat`                  |  148 |   23 |
| `Collator`                        |   60 |    5 |
| `PluralRules`                     |   43 |   10 |
| `Intl/getCanonicalLocales`        |   22 |   16 |
| `Intl/supportedValuesOf`          |   16 |    8 |
| `Number/prototype/toLocaleString` |    7 |    0 |
| `String/prototype/localeCompare`  |   10 |    0 |
| `Date/prototype`                  |   12 |    0 |
| `BigInt/prototype/toLocaleString` |   10 |    1 |
| **Total**                         |  506 |  136 |

The 29 passing `toLocale*`/`localeCompare` tests are in
`tests/test262-smoke.json` (the reviewed manifest).

### Classification of the 136 failures

- **Locales other than `en`** (the largest class): `de-DE`, `ja-JP`, `ko-KR`,
  `zh-TW`, `en-IN`, `pt-PT` formats and `useGrouping`/`signDisplay`/compact
  checks, `german-weekday-no-year`, `related-year-zh`, `Collator/usage-de`,
  `ignorePunctuation-default` (`th`), `hourCycle-default` (`ja`),
  `BigInt/…/de-DE`. By design these fall back to `en-US`.
- **`NumberFormat` `style: "unit"`** and the unit tests
  (`constructor-unit`, `unit-*`, `units`, `style-unit`,
  `currency-digits-nonstandard-notation`, `return-keys-order-default`,
  `supportedValuesOf/units-*`). Not implemented.
- **`NumberFormat.prototype.formatRange`/`formatRangeToParts`**
  (Intl.NumberFormat v3). Not implemented (`DateTimeFormat` has them).
- **Missing constructors** used by the test: `supportedValuesOf` tests that
  cross-check `DisplayNames`, `RelativeTimeFormat`; `getCanonicalLocales/Locale-object`.
- **Non-Gregorian calendars, non-Latin numbering systems, named time zones**:
  `chinese-calendar-dates`, `dangi-calendar-dates`, `pattern-on-calendar`,
  `related-year`, `canonicalize-calendar`, `numbering-system`,
  `resolved-*-unicode-extensions-and-options`, `supportedValuesOf/{calendars,
numberingSystems*,timeZones-include-non-continental}`,
  `unicode-ext-canonicalize-{calendar,timezone,…}`, `offset-timezone-gmt-same`.
- **Language-tag canonicalization data** (`getCanonicalLocales`
  `grandfathered`, `preferred-*`, `complex-*-subtag-replacement`,
  `non-iana-canon`, `transformed-ext-canonical`, `canonicalized-tags`): needs the
  CLDR alias tables, which Nona does not carry.
- **`PluralRules` v3 options**: `notation` and `compactDisplay` are read and
  reported, but `select` ignores the exponent of scientific, engineering and
  compact notation; rounding options are not fully implemented.
- **Legacy constructed symbol** (`intl-legacy-constructed-symbol*`, ES2022
  `Intl.*` called as a function on a legacy-constructed object) and
  **cross-realm prototypes** (`proto-from-ctor-realm`): not implemented.
- **Tainted `Object.prototype`** (`taint-Object-prototype`,
  `default-options-object-prototype`, `constructor-option-read-order`,
  `constructor-options-throwing-getters`): option reading is not yet
  fully spec-ordered for `PluralRules`, `Collator` and `DateTimeFormat`
  `supportedLocalesOf`.
- **`timedatestyle-en`** and the `hourCycle*` tests: `h11`/`h24` handling
  combined with `dateStyle`/`timeStyle` differs from the test's expectation.

These classes were assigned from the failing test names and the features and
locales they exercise, not by reading each failure individually; the
Node.js oracle tests in `tests/intl.test.ts` cover the en-US behaviour.
