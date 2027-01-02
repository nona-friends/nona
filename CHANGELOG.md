# Changelog

## Unreleased

- Reuse validated object shapes for repeated key sequences in `JSON.parse`.
  Add opt-in key-cache and prediction diagnostics and a cold-process benchmark
  for repeated object layouts. Reject failed measurements and verify the
  report's medians against the raw samples
  ([#736](https://github.com/nona-friends/nona/issues/736)).

- Install the Test262 main agent before helpers even without extracted workers,
  bind parse negatives to the exact variant input, require ordered setup and async
  completion for instrumented tests, and check audit outcomes against retained
  process evidence. Resume interrupted first runs from validated journals and
  disregard witness results from terminated compilers. Verify shared inputs,
  executable identities and native targets across platforms,
  mark incomplete category totals as unmeasured and record the verified tooling
  checkout separately from the workflow event
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Isolate Test262 audit and witness subprocess environments, record effective
  settings and prevent inherited GC-stress disabling, Windows key aliases and
  Node coverage injection from changing audit execution. Add production launch
  fixtures and exclude interrupted fixture scratch files from commits
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Bind Test262 audit attempts and reviewed classifications to a distinct
  execution identity, shared across hosted shards and retained on resumption,
  and include Array.fromAsync and hashbang in later-feature coverage counts
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Add a gated hosted Test262 audit workflow with frozen candidate selections,
  bounded validation and sharding, cross-platform coverage reconciliation,
  separate Intl reports, original-artifact recovery and a bounded Node/native
  witness appendix outside Test262 totals. Require owner approval on reruns,
  verify full inventories against the frozen plan, reject results on journal
  starts and count failed input checks as infrastructure failures. Full v0.40.0
  candidate execution and measured publication remain deferred
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Make Test262 audit reports coverage-accountable with immutable inventories,
  explicit retained attempts, atomic snapshots, separate infrastructure failures,
  evidence-backed classifications and equivalent-identity comparisons. Preserve
  historical originals and keep full candidate measurements pending
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Add an opt-in supported-contract Test262 execution adapter with YAML metadata,
  strict/script/module/raw variants, reasoned exclusions, verified source/build
  provenance and separately bounded compiler/runtime processes. Preserve the
  existing filtered CI mode; no current full-audit totals are claimed
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Preserve filtered v0.8.0 Test262 evidence and document the unfinished audit
  status, comparison limits and future audit procedure as partial work; #739
  remains open, and current Linux/Windows and separate Intl measurements remain
  unavailable
  ([#739](https://github.com/nona-friends/nona/issues/739)).

- Verify that POSIX benchmark descendants with detached stdio stop within a
  bounded cleanup window after the execution deadline
  ([#850](https://github.com/nona-friends/nona/issues/850)).

- Add `node:crypto` key management on all eight native targets
  ([#864](https://github.com/nona-friends/nona/issues/864)). Import or generate
  secret `KeyObject`s for HMAC and HKDF, and generate, compare and exchange
  RSA, EC (P-256 and P-384) and Ed25519 keys in JWK, PEM and DER. Private
  keys support encrypted PKCS#8. Imports respect the original byte range of
  a Buffer, typed array or DataView. Derive a public key without retaining the
  private bytes or extract one from a PEM certificate. `util.types.isKeyObject`
  recognizes keys, and deep comparisons in `util` and `assert` check their
  contents and enumerable properties. Exports use independent buffers.
  PEM and DER exports check the encoding against both the method and the key.
  Key conversion, AES-CBC and hashing use captured methods so later diagnostic
  wrappers cannot retain private components, round keys or HMAC and HKDF input keys.
  Secret key generation rejects incomplete reads from the OS random source.
  Later overrides of `WeakMap` methods cannot inspect HMAC state. Callback
  HKDF snapshots mutable inputs and runs after pending microtasks. Both
  HKDF APIs reject zero-length output. See
  [key lifetime and compatibility](docs/host-apis.md#key-lifetime-and-compatibility).

- Define and validate 415 candidate x86-64 instruction contracts. Report
  direct encoders, coverage gaps, macro and raw observations and ARM64
  fallbacks from a pinned revision. Check the 400-ID independent verification
  threshold separately ([#819](https://github.com/nona-friends/nona/issues/819)).

- Append finite floating-point JSON values directly into UTF-16, UTF-8 and
  Latin-1 output storage, including segmented builders, without managed
  temporary number strings. Preserve integer fast paths and non-finite `null`
  handling. Keep memory comparisons compatible with the pinned compiler and
  avoid copying the segment prefix in the managed UTF-8 benchmark path
  ([#733](https://github.com/nona-friends/nona/issues/733)).

- Expose a shared allocation-free finite-double formatter for caller-owned
  ASCII/UTF-8 and UTF-16 buffers, retaining Schubfach selection and ordinary
  Number conversion semantics
  ([#733](https://github.com/nona-friends/nona/issues/733)).

- Stabilize the shared timer regression by checking native monotonic elapsed
  time and wall-clock progress directly, while comparing argument validation
  and cancellation with Node.js ([#816](https://github.com/nona-friends/nona/issues/816)).

- Add opt-in constructor capacity and backing storage diagnostics and a
  [paired comparison](docs/constructor-capacity.md) of first and repeated
  overflow on retained objects and Acorn. Count instances across realms
  and exclude ambient shape counters from benchmark builds. Keep
  first-overflow growth as the default
  ([#747](https://github.com/nona-friends/nona/issues/747)).

- Keep GC profiling and timer storage tests under GC stress in the default
  Windows pull request shards
  ([#856](https://github.com/nona-friends/nona/issues/856)).

- Preserve resizable buffer metadata, fixed and tracking view graphs, shared
  wrapper identity and transfer ordering in `structuredClone`. Respect getter-driven
  property deletion and replacement, reject proxies without invoking traps, and
  clone intrinsic RegExp source and flags without calling overridden getters.
  Reclaim shared backing stores and their allocation accounting after the final wrapper owner
  is released; reject shared-storage aliases returned by slice species
  ([#729](https://github.com/nona-friends/nona/issues/729)).

- Run independent hosted OS checks concurrently, split Promise Test262, native
  builtins and Linux HTTP Agent tests, and cancel superseded PR validation work
  ([#807](https://github.com/nona-friends/nona/issues/807)).

- Preserve shared identity of named and numbered RegExp match index pairs with
  `d`, including specialized digit captures and duplicate names in disjoint
  alternatives. Keep pairs independent across captures and matches
  ([#742](https://github.com/nona-friends/nona/issues/742)).

- Enforce HTTP server header and complete-request reception deadlines with
  Node 26 defaults, independent disabling, keep-alive/pipeline resets and
  `ERR_HTTP_REQUEST_TIMEOUT`/408 handling. Retire completed receptions and
  cancel the unreferenced server checker on close
  ([#726](https://github.com/nona-friends/nona/issues/726)).

- Give the semantic replay timeout test time for slow Windows child startup
  and verify the exact diagnostic bytes after the deadline
  ([#854](https://github.com/nona-friends/nona/issues/854)).

## v0.39.0 — 2026-12-22

- Extend fixed frame entry to functions with five through eight parameters
  and reduce compiler allocations while assigning stack slots and loading
  cached runtime images. Reduce cache misses when inherited property reads
  cycle through more prototypes than fit in the cache
  ([#800](https://github.com/nona-friends/nona/issues/800)).

- Read only complete newline-terminated JSON records from the GTK clipboard
  test peer while it appends large UTF-8 payloads; verify split characters and
  malformed complete records. Allow bounded observation time for forced-GC
  resize receipts and asynchronous GTK file-filter list refreshes. Retry
  transient Windows executable locks during Test262 image cleanup
  ([#722](https://github.com/nona-friends/nona/issues/722)).

- Allow 90 minutes for the hosted x64 self-hosting bootstrap, including full
  native CLI verification and packaging, while keeping the verification steps
  and their own limits ([#722](https://github.com/nona-friends/nona/issues/722)).

- Run independent Linux and Windows Promise correctness jobs concurrently on
  hosted runners and use four isolated workers for complete Test262 groups
  while retaining serial focused tests and the existing GC-stress coverage.
  Allow four hours for each hosted correctness job
  ([#722](https://github.com/nona-friends/nona/issues/722)).

- Stabilize the fetch memory CI witness across allocator startup growth without
  changing its growth limit or retain-all control. Synchronize GTK file-filter
  navigation with popup visibility and verify the selected label
  ([#714](https://github.com/nona-friends/nona/issues/714)).

- Retry a transient startup accessibility snapshot RPC timeout within the
  existing observation budget, preserving incomplete receipts and requiring a
  fresh complete tree ([#714](https://github.com/nona-friends/nona/issues/714)).

- Fuse eligible dense Number `map` → `filter` → `reduce` pipelines after a
  bounded callback-effect proof and inert intrinsic/storage guards. Keep the
  original stages for observable callbacks, intermediate identity and exotic
  arrays. Add independent allocation counters, Node/native regressions and a
  hosted baseline/optimized benchmark protocol
  ([#719](https://github.com/nona-friends/nona/issues/719)).

- Eliminate local records returned by guarded inlined helpers while preserving
  fallback property effects, aliases and observable materialization
  ([#717](https://github.com/nona-friends/nona/issues/717)).

- Add opt-in scalar-replacement rejection diagnostics, completed-allocation
  probes and an investigation of guarded inlined records, with unchanged-workload
  baseline evidence and a hosted measurement workflow
  ([#717](https://github.com/nona-friends/nona/issues/717)).

- Restore inherited method cache hits by reading the signed slot sentinel
  independently of its adjacent offset. Exclude empty prototype entries
  ([#716](https://github.com/nona-friends/nona/issues/716)).

- Inline small strict inherited and polymorphic methods behind bounded code
  identity guards, retaining a general fallback with the original lookup result,
  receiver and evaluated arguments. Keep the call ABI and frame-copy policy;
  add native rooting, evaluation-order and unwind regressions on both x64 hosts
  ([#716](https://github.com/nona-friends/nona/issues/716), step 2).

- Add focused call-cost benchmarks, paired hosted measurement jobs and bounded
  source-site lookup/guard traces, preserving the existing acceptance workloads.
  Record the published baseline and paired Linux and Windows results
  ([#716](https://github.com/nona-friends/nona/issues/716), step 1).

- Add a hosted three-arm GC profiling benchmark for GC churn, json-big and
  sustained HTTP, with controlled exit/drain, paired overhead/size reports,
  retained raw evidence and focused evidence/cleanup tests. Document the
  reproducible protocol, hosted comparisons and collector-design limits
  ([#722](https://github.com/nona-friends/nona/issues/722), step 3).

- Attribute GC profiles to final allocation kinds and bounded function/site IDs;
  report survival by epoch, inclusive allocation latency and delayed sweep cost,
  occupied/surviving bytes, mapping caches, side tables, generator stacks and
  ordinary/shared backing ownership ([#722](https://github.com/nona-friends/nona/issues/722), step 2).

- Add opt-in `--gc-profile <path>` collection diagnostics, bounded native event
  capture, separate collector phases and delayed chunk sweeping, and an offline
  JSON pause/byte reporter. Compose with coverage and preserve exit status on
  output failures ([#722](https://github.com/nona-friends/nona/issues/722), step 1).

- Map proven ASCII casing directly, reuse unchanged inputs and bulk-copy unchanged
  prefixes while retaining the Unicode fallback. Correct replacement callback
  Symbol coercion and observable result-getter order; add GC-stress Node oracles
  and hosted baseline/candidate/Node comparison. Use ASCII membership masks for
  simple RegExp classes. Scan short fixed-width class alternatives in priority
  order. Avoid copying RegExp cache keys and escaping patterns during receiver
  checks. Skip match lists and output pieces when the first replacement search
  misses. Reject proven ASCII misses for non-ASCII classes before VM setup.
  Avoid constructing public match arrays for builtin RegExp tests.
  Skip alternatives that require absent literal pairs
  on short subjects. Reuse global match offsets for equivalent ASCII inputs
  while returning fresh results. The first hosted profile missed the Lodash
  10× target
  ([#714](https://github.com/nona-friends/nona/issues/714), step 2 candidate).

- Add opt-in per-helper Lodash and Marked-stage profiling, complete-value Node
  receipts, separate diagnostic compiler builds and a scoped pre-merge hosted
  experiment with retained raw measurements
  ([#714](https://github.com/nona-friends/nona/issues/714), step 1).

- Keep private constants in their synchronous module evaluation frames when
  all uses are local to the frame. Use a compact buffer for pretty printing
  large arrays with ASCII indentation. The [JSON memory report](docs/issue-718-json-memory.md)
  includes the paired peak-memory and timing results
  ([#718](https://github.com/nona-friends/nona/issues/718)).

- Return retired heap chunks to the operating system after large collections
  when every cell in a chunk is dead
  ([#718](https://github.com/nona-friends/nona/issues/718)).

- Reuse recurring short strings in large JSON inputs and request garbage
  collection after large parses
  ([#718](https://github.com/nona-friends/nona/issues/718)).

- Run one paired JSON comparison per PR update, alongside independent native
  regressions on Linux and Windows
  ([#718](https://github.com/nona-friends/nona/issues/718)).

- Add paired hosted JSON memory acceptance measurements, complete byte-for-byte
  value verification, small-document throughput, retained failure evidence and
  Linux/Windows regression coverage
  ([#718](https://github.com/nona-friends/nona/issues/718), step 3).

- Reduce JSON quoted-string overreservation when escaping needs less storage,
  release serializer native buffers on exceptions, and add an opt-in native
  two-by-two growth/reservation comparison without changing the shared builder
  policy or published fixture ([#718](https://github.com/nona-friends/nona/issues/718), step 2).

- Add opt-in JSON phase memory diagnostics, reversible graph censuses,
  synchronous allocation/builder accounting and a hosted fresh-process baseline
  protocol without changing the published workload
  ([#718](https://github.com/nona-friends/nona/issues/718), step 1).

- Link large native ARM64 compilers with intermediate branches when a direct
  jump exceeds its signed range ([#778](https://github.com/nona-friends/nona/issues/778)).

- Use the native reaction path for calls to the original `Promise.prototype.then`
  when the native reaction guards succeed and async context tracking is inactive
  ([#721](https://github.com/40oleg/nona/issues/721)).

- Report Promise allocation and dispatch counter differences in paired benchmark
  comparisons instead of rejecting internal allocation reductions. Retain input
  and result validation; observable behavior is checked by semantic tests
  (part of [#721](https://github.com/40oleg/nona/issues/721)).

- Correct conditional call-statistics instrumentation so it preserves branch
  flags and counts only executed calls. The [Promise report](docs/promise-performance.md)
  includes paired timings, peak RSS, delivery regressions and hosted
  Windows/Linux GC-stress results
  (part of [#721](https://github.com/40oleg/nona/issues/721)).

- Add an opt-in Promise allocation and scheduling baseline driver, diagnostic
  call-statistics events, bounded Node-oracle scheduling regressions and a hosted
  Windows/Linux GC-stress Promise validation workflow, including a separate
  Promise.any group ([#721](https://github.com/40oleg/nona/issues/721), step 1).

- Add bounded adaptive polymorphic caches for named own-property reads:
  preserve two inline probes and allocate six tail entries after repeated
  capacity misses. Add attributed diagnostic counters, fixed-capacity controls,
  serial measurements and invalidation/GC regressions
  ([#715](https://github.com/40oleg/nona/issues/715)).

- Specialize capturing `RegExp.exec` for a literal prefix, one greedy `\d+`
  capture and a literal suffix starting with a non-digit. Avoid VM preparation
  and intermediate capture-bound arrays on eligible public calls, retaining the
  general fallback and independently owned private `execute` bounds. Add Node,
  forced-general and native GC-stress regressions. The paired hosted comparison
  measured the original capture fixture at 3.87 times the Node.js median
  ([#713](https://github.com/40oleg/nona/issues/713)).

- Add hosted, pinned RegExp capture-cost profiling with a scoped pre-merge PR
  trigger, shared exact commit validation, separate VM diagnostics,
  completed native allocation counts and explicit Pike fallback witnesses
  ([#713](https://github.com/40oleg/nona/issues/713), step 1).

- Retarget hosted CI to the current repository address while preserving
  restricted workflow admission and pinned benchmark evidence
  ([#770](https://github.com/nona-friends/nona/issues/770)).

- Publish documentation and issue links under the new repository and Pages URLs
  after the GitHub transfer ([#768](https://github.com/nona-friends/nona/issues/768)).

- Bound retained private timer registry records across repeated scheduling,
  cancellation, and completion ([#775](https://github.com/nona-friends/nona/issues/775)).

- Return a `Buffer` from binary `fs.promises.readFile()` and `node:fs/promises`
  reads. Its `subarray()` retains Buffer methods such as `equals()`
  ([#690](https://github.com/40oleg/nona/issues/690)).

- Extend guarded typed-array loop specialization to numeric header constants,
  preserving the original loop on guard failure and bounding repeated
  versioning after inlining. Add wide production bounds fixtures, arithmetic
  proof statements and hosted paired numeric/typed-array validation
  ([#720](https://github.com/40oleg/nona/issues/720), step 2).

- Characterize numeric matrix and typed-array loop proof boundaries with IR,
  x64 assembly, focused invalidation tests and a reproducible inspection command
  ([#720](https://github.com/40oleg/nona/issues/720), step 1).

- Keep native validation aligned with the GC-stressed numeric loop probe's
  timeout and ELF page layout ([#764](https://github.com/40oleg/nona/issues/764)).

- Retry transient Actions API failures in the hosted CI timing report and
  retain pagination progress when evidence is partial or unavailable
  ([#727](https://github.com/40oleg/nona/issues/727)).

## v0.38.0 — 2026-12-16

- Support atomic whole-log GUI clipboard writes up to 1,048,576 UTF-16 units
  (3,145,728 UTF-8 payload bytes), independent of textview and scene limits.
  Add complete-payload native regressions, a 1,500-line model/excerpt sample and
  physical peer-paste receipts for replacement, empty content, boundaries,
  rejection and writer lifetime ([#700](https://github.com/40oleg/nona/issues/700)).

- Add asynchronous single-file GUI selection with bounded named pattern/MIME
  filters, GTK list-model ownership, kind-scoped cancellation and session-safe
  bounded UTF-8 local-path delivery. Preserve folder selection and reuse modal
  focus restoration, including after owner close and request-buffer reuse.
  Add media/model samples, translations, managed/native regressions and required
  isolated hosted X11/Wayland scenarios at scales 1/2 with GC off/on; desktop
  receipts verify the requested compiler GC mode and lifecycle actions.
  Pending-owner cancellation uses application-driven close after observing the
  modal; document GTK compositor-close suppression and application-wide modality.
  See the hosted receipts for the final lifecycle checks ([#698](https://github.com/40oleg/nona/issues/698), step 3).

- Add asynchronous modal GUI confirmation with safe default/dismissal, explicit
  accept/cancel results, dialog arbitration, native and managed input suppression,
  and identity/epoch focus restoration. Preserve folder chooser capacity and late
  completion ownership in a focused dialog module; add samples, managed/native
  probes and hosted X11/Wayland fixtures
  ([#698](https://github.com/40oleg/nona/issues/698), step 2).

- Add runtime GUI title updates, themed icon names, minimum logical dimensions
  and deferred top-level activation independent of control focus. Retain metadata
  across reopen and register separate hosted X11/Wayland focus and application-return
  fixtures ([#698](https://github.com/40oleg/nona/issues/698), step 1).

- Add window-independent Pango text measurement, width wrapping, ellipsis,
  text alignment and copied Unicode color spans to `nona:gui`. Share font
  construction and transactional rendering, remeasure auto-height at resolved
  widths and invalidate retained LF-based shortcuts for these options and
  CR/CRLF/Unicode separators, keeping default and styled geometry consistent. Add
  multilingual samples and focused native/hosted geometry checks
  ([#696](https://github.com/40oleg/nona/issues/696)).
- Expose committed passive `nona:gui` text, supported scene roles/names and
  option selection through AT-SPI, with transactional peer replacement,
  clipped allocations independent of intrinsic label size or overflowing
  group/listbox descendants, and removal.
  Add hosted physical splitter/composite/accessibility checks across
  X11/Wayland, scales 1/2, both GC modes and live Wayland scaling
  ([#695](https://github.com/40oleg/nona/issues/695), scene-accessibility step).

- Add optional image-and-label content to native `nona:gui` buttons, with
  explicit accessible names, GTK focus/pressed feedback and transactional
  content replacement ([#695](https://github.com/40oleg/nona/issues/695),
  composite-button step).

- Add opt-in scene pointer events, clipped hit testing, native drag capture and
  `Window.hide()` to `nona:gui`, preserving transactional scene replacement and
  native-control overlay precedence
  ([#695](https://github.com/40oleg/nona/issues/695), pointer-routing step).

- Add accessible `nona:gui` dropdown and visible list controls with stable item
  IDs, scrolling dropdown popups, transactional dependent-option replacement,
  preserved keyboard focus and deferred selection events. Add a runnable dependent-selector example and
  hosted physical-input and AT-SPI acceptance coverage ([#697](https://github.com/40oleg/nona/issues/697)).

- Keep external control focus when removing a virtual row whose logical focus
  survived clipping blur ([#699](https://github.com/40oleg/nona/issues/699)).

- Add bounded `nona:gui` virtual lists, log batches and SQL tables with stable
  keyed focus/selection, explicit follow mode, row/cell navigation, lifecycle
  cleanup and a runnable sample. Add focused managed/native regressions and
  hosted GTK interaction and latency fixtures ([#699](https://github.com/40oleg/nona/issues/699)).

- Add a production-compiled multiline/output GUI sample and dedicated physical
  desktop fixtures for X11/Wayland, scales 1/2 and GC off/on. Cover an 8,000-unit
  Unicode JSON paste, IME/focus/submission, live read-only accessibility,
  cross-window clipboard transfer and retained output updates, with source/image
  and cleanup receipts plus rejection tests ([#692](https://github.com/40oleg/nona/issues/692), step 3).

- Add UTF-16 selection snapshots, incremental textview append/front trimming
  with retained selection and viewport, and Unicode clipboard writing through
  GDK-owned storage. Raise textview capacity to the 65,535-unit GUI string ceiling
  and document replacement, validation and clipboard lifetime
  ([#692](https://github.com/40oleg/nona/issues/692), step 2).

- Add the native `nona:gui` multiline `textview` with editable/read-only modes,
  wrapping, scrolling and lossless Unicode input. Preserve
  single-line entry behavior and provide composition-aware Ctrl+Enter submission
  ([#692](https://github.com/40oleg/nona/issues/692), step 1).
- Add native `Element("password")` with a private password buffer, mask-only GTK
  editable text, protected accessibility, native paste/IM/focus/activation and
  the documented application `text`/`input` API. The hosted Ubuntu 24.04 tests
  exercise compiled Nona applications in both GC modes for confidentiality,
  input, updates, clearing, disposal and ordinary-entry regression
  ([#693](https://github.com/40oleg/nona/issues/693)).
- Remove setter text bytes, entry text lengths and printable key payloads from
  fixture-only native input/service diagnostics, retaining identity and queue
  state for both ordinary and password controls
  ([#693](https://github.com/40oleg/nona/issues/693)).
- Add two-axis wheel/touchpad scrolling, draggable overlay scrollbars, focused
  keyboard scrolling, content clamping and committed viewport notifications to
  `nona:gui`, with position/end helpers and hosted input acceptance fixtures
  ([#694](https://github.com/40oleg/nona/issues/694)).

## v0.37.0 — 2026-12-03

- Discard stale socket inactivity events when I/O renews a deadline or a
  callback disables the timeout, avoiding premature HTTP connection closure
  ([#602](https://github.com/40oleg/nona/issues/602)).

- Admit a separate lifecycle diagnostic when ordered owned receipts prove that
  the application watchdog interrupted request one's folder selection during
  disposal, while preserving its canonical failure. Validate cleanup against
  the verified backend: require all actual groups reaped and a window manager
  only on X11; reject any manager record on Wayland. Both Wayland scales passed the [hosted desktop validation](https://github.com/40oleg/nona/actions/runs/46929696729)
  with the final lifecycle deadlines ([#664](https://github.com/40oleg/nona/issues/664)).

- Restore the captured WeakMap lookup through `Reflect.apply` in the shared
  stream prelude, using the exact tested `stream.js` from `e5d9bcdf` while keeping
  readable/writable state threading and the GUI and child-process fixes.
  The [same-host Linux comparison](https://github.com/40oleg/nona/issues/664#issuecomment-7326738231)
  reduced canonical fetch discard RSS growth from 8,764 KiB (fail) to 6,460 KiB
  (pass), against the unchanged 8,192 KiB allowance; all retain-all controls
  discriminated. Remove the temporary comparison workflow after retaining its evidence
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Keep the desktop example's real stdout child alive through reopen, pending
  chooser disposal and drain at its unchanged flushed 100 ms cadence. Replace
  its 900-record cutoff with owner-PID and broken-pipe exit safeguards, retaining
  explicit termination/reaping and all original watchdogs and acceptance gates.
  Add fast serial producer regressions
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add separate hosted full-lifecycle diagnostics for X11 and Wayland at both
  integer scales after a matching canonical forced-GC application deadline on
  PR #671, retaining the production ELF, workload,
  ownership checks and failed acceptance receipts. Keep all release limits
  unchanged. Measure watchdog and driver-wait edges separately from teardown.
  Verify backend, initial/live scale, production hash and launcher health before
  admission; retain the observed same-surface Wayland 1×-to-2× transition and
  partition diagnostic artifacts from canonical archives. Aggregate stress timing
  calibration still requires the other three combinations; no acceptance budget
  changes.
  Bound cold matrix dependency setup separately from the physical regression
  and conditional diagnostic, with room for build and artifact uploads.
  Give XTest dependency setup its own bounded allowance while
  preserving the five-minute native test limit
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce executed scene-transaction work by avoiding unused argument defaults,
  repeated private property reads and per-descendant prefix resolution. Keep
  reflow cursors local and retain the existing geometry, packet ownership,
  publication and service checkpoints. Ordinary compiled work decreases on
  resize and first Settings; physical responsiveness remains under hosted
  validation ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce whole-collection work by resolving exact tagged Object/Symbol payloads
  without interior-pointer division and rejecting common non-pointer roots early.
  Preserve general interior lookup, current page-map membership, survivor
  accounting and weak-key notifications; add focused tag, alias and reuse checks.
  Physical desktop validation remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce repeated collection work during the native desktop's first Settings
  presentation by tracing dictionary property chains directly, with checked
  mapping boundaries and unchanged collection policy, roots and survivor accounting.
  Avoid unused captured sizing environments on first visits, share exact default
  sizing rules and retain fixed placement arrays directly. Add the exact
  674-line ordinary replay, complete scene/control byte receipts,
  an independent old-collector comparison and cross-mapping GC controls.
  Physical desktop deadline validation remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Return the target's native status from low-level `ChildProcess.spawn()` (`0`
  on success, mapped negative errno on asynchronous start failure), preserving
  synchronous throws, event order and exported `spawn()`'s child return value.
  Reduce complete GUI render work with bounded hexadecimal color validation,
  certified geometry/attachment traversal and owned ASCII multiline packet
  encoding; retain full UTF-8/layout fallbacks and transactional publication.
  Ordinary packet/source parity and allocation controls cover the repair;
  forced-GC physical desktop deadlines and Linux native acceptance remain hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce recurring child-pipe stream work by reusing private state across internal
  calls, retaining owning Buffer copies, delivery turns and live reentrancy flags.
  Pack Linux child arguments, environment and search paths with one UTF-8 payload
  encoding and copy, preserving every native vector entry and byte offset.
  Low-level `ChildProcess.spawn()` coercion completes before native allocation.
  Ordinary compiled controls enforce whole-path allocation reductions and byte
  parity; forced-GC native and full desktop acceptance remain hosted and open
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add allocation, collection, survivor and lazy-sweep attribution to the separate
  native GUI service diagnostic, with narrower real child-delivery, stream,
  job-drain and text-redraw phases. Canonical controls acceptance is unchanged;
  the integrated-head forced-GC failure remains unresolved pending causal hosted
  evidence ([#664](https://github.com/40oleg/nona/issues/664)).

- Reuse certified GUI subtree draw spans across structural edits, with a bounded
  preceding-scene history and direct compact construction for new children.
  Relocate owned strings, reconcile live controls and preserve fresh-render
  equivalence, rollback, assets and service checkpoints. The actual 683-line
  first-navigation replay demonstrates lower complete CPU/allocation work;
  lazy versioned lookup removes eager old-tree membership scans, with bounded
  text-shift indexing and shared immutable layout metadata. Retained scroll
  cannot certify a later changed descendant; fixed sizing avoids unused
  captured-binding allocations in sizing and placement. Window disposal clears
  published geometry's descendant references. Cold/resize IR remains slightly higher, and
  forced-GC physical readiness, resize and page deadlines remain hosted
  acceptance requirements ([#664](https://github.com/40oleg/nona/issues/664)).

- Recover repeated temporary Pages link failures with up to five delayed
  full-site Lychee passes within a ten-minute recovery deadline, retaining
  verified same-job successes and every report. Require matching occurrence
  totals and a genuine successful verdict; propagate cancellation, invalid
  reports, hard failures and exhausted recovery limits.
  ([#685](https://github.com/40oleg/nona/issues/685))

- Reduce complete GUI full-render work by reusing exactly matching immutable
  layout rules, copying checked encoded payload spans and materializing multiline
  style records once per leaf. Preserve first resize, native controls, service
  opportunities, rollback and publication order; full desktop acceptance and
  startup/navigation deadlines still require fresh hosted evidence
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Repair the GUI label-repaint cost control to replace exactly one single-line
  private byte copy with the general typed-array setter, preserving full-packet
  copying and the forced-collection saving requirement
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reuse geometry rules and exact per-axis layout information established during
  normal GUI rendering instead of repeatedly interpreting committed sizing rules
  on native resize. Preserve fractional arithmetic, mutation invalidation, full
  control reconciliation and transaction rollback. The complete 585-line ordinary
  CPU replay falls from 16933 to 11799 executed IR operation sites; physical
  deadline validation remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce managed work in complete GUI stdout/status updates with bounded private
  LF packing and the existing byte-copy operation. Preserve line geometry,
  serviced fallbacks, native controls and transaction rollback; physical resize
  deadline acceptance remains hosted ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce complete GUI geometry reflow allocations by sharing proved immutable
  structure/scroller indices, carrying clips on control frames and publishing
  materialized bounds. Avoid private array iterators and numeric property-name
  allocation when reading frozen padding. The captured 579-line ordinary compiled
  CPU replay falls from 353 to 161 allocations with fresh-render parity;
  forced-GC desktop deadline validation remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce managed allocation during packed GUI text copies and frozen property
  publication by using the existing checked native copy and rooted freeze
  implementations for private owned data. Preserve every line boundary, service
  checkpoint, input delivery and immutable snapshot. Full forced-GC desktop
  deadline validation remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce native GUI resize preparation by patching the owned layout packet,
  iterating validated controls directly and reusing actually committed control
  strings and immutable relocation ranges. Preserve native edits, generations,
  clipping, storage limits and rollback. The completed 550-line source replay
  drops from 3146 to 2695 work units; hosted native deadline validation remains
  required ([#664](https://github.com/40oleg/nona/issues/664)).

- Retain bounded passive post-failure event evidence in the optional desktop
  service diagnostic for the real resize and U+1F408 commit waits. Record the
  original failure before observing JSONL for at most 12 additional seconds;
  report the exact late event, missing event, app exit or collection error
  separately. Bound incremental reads and parsing, reject results at or after
  the deadlines, and preserve the original failure through diagnostic teardown
  and artifact-write failures. Canonical runs, application
  behavior and all existing caps remain unchanged
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce GTK modal action discovery roundtrips by reusing the actual dialog's
  owner reference and batching independent live checks. Revalidate modal
  identity/state and its full attachment chain after button ancestry, including
  in-flight state loss and nested-dialog detachment. Avoid repeated bulk requests
  while a snapshot covers the visited path; retain live fallback and fresh native
  action checks. Focused replay reduces Select/Cancel launches from 50/48 to 39/37;
  hosted native timing and complete acceptance remain required
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Defer public GUI input details until delivery finds listeners, and deliver
  single-listener events without materializing a listener array. Preserve owned
  keydown/keyup records, late registration, state updates and callback ordering.
  Restore TextEncoder preparation and the original bounded scalar-write versus
  bulk-copy allocation regression after the short-ASCII shortcut increased
  native collections. Hosted desktop timing remains required
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce full GUI render/reflow work after native geometry changes. Recompute
  layout, clips and control records while reusing proven committed draw data;
  retain compact full rebuilding for content/navigation and unproved scenes.
  Batch full text serialization and short writes, parse per-element text style
  once and omit superseded intrinsic measurements. Preserve recording, bounds,
  input ownership, immutable snapshots and rollback. Repair control string
  relocation ranges when native input adds or removes strings. Reuse validated
  child state during layout, eliminate per-child size pairs and empty leaf
  layout work, and pass reflow draw coordinates without temporary arrays.
  Preserve elapsed native-service checkpoints throughout child sizing, including
  fixed, fill/stretch and intrinsic layouts. Hosted native timing and complete
  desktop acceptance remain required
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce cold GUI text relocation with string-bearing command ranges and
  aligned packet writes; fuse packed-text LF conversion and offset repair.
  Preserve private ownership, rollback, fonts, scrolling and input order.
  Native latency and full desktop acceptance remain hosted gates
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reuse committed GUI paint packets for pure scroll updates of clipped
  containers containing text leaves. Preserve native controls and publish all
  affected bounds/clips transactionally; use full layout for unproven shapes,
  reentrant validation and stale viewport geometry. The realistic post-stdout
  source replay reduces modeled managed work by about 97%; native timing and
  full desktop acceptance remain pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce recurring GUI service, poll and event preparation work. Service uses an
  independent native packet; capture reads fields by event kind and delivery
  reuses already validated state. A bounded compiled small-controls replay uses
  about 16% fewer forced collections while preserving service cadence, FIFO,
  snapshots and per-callback jobs. Real GTK deadline acceptance remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce cold multiline GUI text packet preparation by merging contiguous
  copies, using direct private buffer views and bounded native template
  replication. Service GTK at allocation/view/copy boundaries and the finite
  tail while keeping the committed frame, rendering, ownership, rollback and
  limits intact. Source work and gap bounds improve; actual GC-stress timing
  and the full desktop matrix remain hosted acceptance requirements
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Isolate GUI packet-cost measurements from duplicated full-demo setup. Reuse
  real scene packet inputs, check complete copy contents and retained text updates,
  and preserve both GC modes and the 60-second subprocess cap
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add bounded native APT mirror failover to the hosted Ubuntu GUI dependency
  setup, including job-private copies of the runner's official Ubuntu mirrorlist
  with preserved metadata and priorities. Preserve package lists, signed archive
  verification and native test coverage
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce cold desktop stdout framing with one bounded builtin split when the
  combined decoded input proves every line meets the 4096-unit limit. Keep the
  validating large-chunk fallback and exact 28-record history/counts. Repaint the
  first short status growth without relocating unrelated scene commands; retain
  caps, independent candidates, rollback and synchronous application order.
  Cold source comparisons and hosted compiled probes cover the real 19/24-line
  first bursts; native deadline acceptance remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce retained desktop text packet preparation with bounded UTF-8 reservations
  and contiguous record copies. Preserve independent candidates and snapshots,
  rollback and fresh-render capacity through on-demand compaction. Interleaved
  growing-log/status source work falls about 42%, including the selected managed
  typed setter; compiled and native deadline acceptance remains hosted
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce small native controls repaint work by bounding short UTF-8 label writes
  while retaining the native whole-packet bulk copy into independent candidates.
  Use the complete live startup snapshot for initial control presence and reference
  hints, and overlap fresh known-ancestry reads with identity validation. Preserve
  immutable snapshots, native rollback, full input/chooser coverage and deadlines;
  hosted acceptance of these changes remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Repaint retained fixed-height text when its line count or UTF-8 storage grows,
  reusing committed geometry and unrelated encoded scene content. Keep per-line
  drawing order, controls, immutable transactions, limits and rollback; guard
  intrinsic-height changes and stale geometry with full rendering. The actual
  growing-log replay matches fresh full rendering with no full layouts or
  unrelated encodes. Hosted startup and physical-progress acceptance remains
  pending ([#664](https://github.com/40oleg/nona/issues/664)).

- Service the existing native GTK context at elapsed checkpoints during private
  synchronous layout and scene-packet construction, including growing desktop
  logs. Preserve scene bytes, controls, rollback and normal JS event order;
  deterministic work bounds pass, while hosted native deadline acceptance remains
  pending ([#664](https://github.com/40oleg/nona/issues/664)).

- Correct the private X11 desktop fixture's reparented-client click origin with
  native coordinate translation and client-local pointer verification. Wait for
  Xvfb's standard readiness notification before the live protocol check, retaining
  the existing deadlines and XTest/lifecycle checks; hosted acceptance is pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce retained single-line text redraw work with direct text validation and
  packet encoding, avoiding generic property dispatch and temporary line arrays.
  Preserve immutable snapshots, UTF-8 capacity checks and transactional native
  recording; hosted forced-GC deadline acceptance remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce synchronous desktop log retention work by validating every line while
  constructing only the retained last 28, trimming history once per delivery.
  Preserve UTF-8/CRLF/EOF semantics, line limits, real text recordings and all
  acceptance clocks. Add fail-first operation counts against the original
  full-sample failure; native GTK deadline acceptance remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Revalidate previously found main-window controls directly in the GTK controls
  driver, avoiding repeated application discovery and cache queries while keeping
  live PID, name, role, state, ancestry, attachment and pre-input checks. Retain
  the successful ordinary native bridge receipt and its remaining forced-GC
  chooser/deadline failure; hosted validation of this optimization is pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Correct the private Xvfb test driver's pre-click window check to accept the
  target on the actual mapped pointer path at the verified screen/device point.
  Keep the legacy WM_STATE-derived window as diagnostic information and retain
  raw pointer failure receipts within the existing three-second click budget.
  Native GTK event delivery remains pending hosted validation
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Compare native desktop control geometry in independently measured GTK window
  and render-canvas coordinates, preserving decorated window diagnostics, raw
  AT-SPI input and genuine shifted/shrunk control negatives. Retain compositor
  geometry and injected pointer coordinates. Use measured native canvas
  translation for exact ordinary-layout fixture equality and preserve direct
  canvas floats with device-edge corroboration. Native desktop and GC acceptance
  remain pending ([#664](https://github.com/40oleg/nona/issues/664)).

- Dispatch up to eight buffered native GUI events per scheduler enumeration,
  preserving FIFO, per-callback Promise/nextTick checkpoints and lifetime checks.
  Retain terminal window ownership until preceding callbacks finish. Verify X11
  pointer position, window identity and focus within one physical-click deadline,
  and add real GTK/XTest regressions plus a separate
  opt-in replay for the desktop service gap. Targeted checks pass; canonical
  Linux bridge and all eight desktop outcomes still require hosted validation
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Establish desktop suffix replacement with physical Left then Shift+Right and
  exact live Unicode caret/selection receipts for GtkEntry's public AT-SPI
  contract. Retain per-key delivery/non-mutation checks and the original X11
  scale-2 failure; corrected native replacement and downstream acceptance remain
  pending hosted receipts ([#664](https://github.com/40oleg/nona/issues/664)).

- Establish the desktop IME append position with physical End and live AT-SPI
  selection, Unicode caret, focus and identity receipts. Preserve separate
  physical selected-text replacement coverage and run up to four independent
  hosted desktop rows concurrently; local execution stays serial. Native
  backend/scale/GC acceptance remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Fix the composed native font-work probe's binding collision and compile its
  shared source on every platform. Reduce GUI input snapshot and empty-checkpoint
  work while retaining published snapshots, job/lifetime hooks and native key
  activation. Extend physical button coverage to KP_Enter and delayed duplicate
  detection. Full native validation remains hosted and pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Bound the desktop example's log by 28 logical stdout lines across pipe/UTF-8
  boundaries, and share identical-font setup within each candidate GTK recording.
  Retain all line layouts/drawing, real 10Hz child work and native acceptance
  assertions. Scoped stream regressions pass locally; real font-load counts,
  pixels and desktop responsiveness still require hosted validation
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add diagnostic-only committed-text, input ownership/FIFO and managed-delivery
  tracing for the remaining forced-GC GTK controls failure, with a separate hosted
  production replay alongside the full bridge suite on PR synchronization and
  explicit UTF-8 receipts. Reduced witness selection requires a manual request.
  Preserve canonical deadlines, assertions and desktop
  coverage; no production fix or new native acceptance result is claimed
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Pipeline bounded live Parent reads along known candidate paths in the desktop
  acceptance driver, including repeat actions/focus. Preserve current replies,
  final fresh attachment, global admission and unchanged deadlines; add captured
  production/diagnostic service-window and stale/missing/capped regressions.
  Hosted native validation remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Compare actual GTK control borders and clipping viewports with the independent
  desktop fixture using `Window.inspectControl`. Preserve raw AT-SPI content
  origins for input instead of treating them as border origins; retain exact
  rejection checks for moved/shrunk controls and the complete live tree. The
  X11/Wayland, scale 1/2 and GC off/on native matrix remains hosted and pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Recover transient Pages link-check HTTP 502/503/504 failures with one delayed
  full-site Lychee replay using only fresh same-job cache successes. Retain both
  reports and require a complete successful pass before publication.
  ([#682](https://github.com/40oleg/nona/issues/682))

- Limit Pages external-link checks to two concurrent requests per host to reduce
  transient failures. ([#680](https://github.com/40oleg/nona/issues/680))

- Retry transient Windows sharing violations when semantic replay removes its
  own executable, with bounded waits and compilation/execution receipts saved
  before cleanup. Permanent cleanup errors still fail the worker.
  ([#678](https://github.com/40oleg/nona/issues/678))

- Service GTK/D-Bus between elapsed managed I/O/timer phases without taking
  ready events; bound native dispatch by elapsed work and reuse poller scratch.
  Bound complete live desktop snapshots, retain incomplete/error evidence and
  recheck physical-input identity. Restore production controls acceptance in
  both GC modes with a separate optional diagnostic replay. All eight production
  rows passed the [hosted desktop validation](https://github.com/40oleg/nona/actions/runs/46929696729)
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Exclude Markdown-only changes from PR validation workflows while retaining
  existing domain filters, PR-close cleanup and `main` push triggers. Document
  the release-head `[skip ci]` convention, required hosted measurements and
  merge-commit validation, including the external harness coordination needed
  to apply it. ([#368](https://github.com/40oleg/nona/issues/368))

- Add fixture-only native GUI service-gap diagnostics, decoded by the existing
  controls driver after success or killed-app failure. Correlate GLib dispatch,
  requested budgets, sleeping and managed phases with wire request deadlines;
  production scheduling and forced-GC acceptance remain unchanged
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Traverse GTK's returned owned accessibility references directly when its cache
  is lazy, avoiding duplicate indexed reacquisition and implicit libatspi
  metadata requests. Revalidate live identity, ancestry and current window
  membership before native use; preserve input/text/action outcomes and all
  existing deadlines. Forced-GC Ubuntu acceptance remains pending hosted proof
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Defer freezing private GUI constructor properties until their first public
  snapshot. Preserve validation, copied padding/drawing data and transactional
  updates while reducing forced-GC construction work; the real desktop setup's
  60-second Linux stress scenario still requires hosted confirmation
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Bound native GUI discovery traversal by the existing monotonic observation
  deadline. Cache only accessible name/numeric role, keep child enumeration live,
  and revalidate the exact owned interface before native access. Retain partial
  timed discovery and stale/defunct diagnostics; forced-GC Ubuntu acceptance of
  this driver repair still requires hosted execution
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add an opt-in CommonJS compiler benchmark, deterministic redistributable graph,
  bounded Linux process-tree supervision, isolated cache comparisons and checked
  diagnostic-build profiling with nested/incomplete phase receipts. Add a dedicated
  hosted workflow, record the verified 2026-11-28 synthetic baseline (96/96), and
  prepare a separate pinned public pg/pg-copy-streams hosted load comparison with
  explicit historical compatibility outcomes and independent Node validation.
  Original VI Toolkit reproduction and timing attribution remain pending.
  ([#670](https://github.com/40oleg/nona/issues/670))

- Add `constants` / `node:constants` with the target-specific filesystem subset,
  shared alias identity and default/named exports. Add an offline graceful-fs
  4.2.11 fixture covering package loading and callback reads, including `ENOENT`,
  plus Node-oracle and cross-target constant presence/value regressions.
  ([#669](https://github.com/40oleg/nona/issues/669))

- Expose callback `dns.lookup` through the existing TCP resolver. Add isolated,
  pinned real `pg` and `pg-copy-streams` fixtures for hostname/IP connections,
  Cyrillic parameters, rollback and byte-exact streaming COPY, with required
  hosted Linux PostgreSQL validation and retained evidence. Reject reserved
  `.invalid` names locally for deterministic DNS/socket errors; exercise a
  platform-resolved hostname in integration checks. Document resolver timeout
  limits and outstanding Linux verification.
  ([#665](https://github.com/40oleg/nona/issues/665))

- Remove application observers from Linux spawn's native resource lifetime.
  Keep fixture-scoped timing, buffer bridge diagnostics, and bound stalled
  milestones plus total lifecycle time while requiring complete stdout/EOF/close.
  Reuse unchanged text layout and preserve native controls during background
  redraws; getter reentrancy uses full rendering and public properties remain
  frozen snapshots. Forced-GC Ubuntu confirmation remains pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Reduce forced-GC startup work in POSIX process-vector decoding and Linux
  child argument encoding. Retain bounded post-open setup and child lifecycle
  timestamps, raw stdout/stderr and executable evidence for both GUI GC modes.
  The stressed GTK startup and bridge watchdog failures still need hosted
  confirmation ([#664](https://github.com/40oleg/nona/issues/664)).

- Read native GUI accessibility text with explicit Unicode character ranges and
  retain actual/count mismatches and timestamped discovery diagnostics. Avoid
  rebuilding an identical retained scene on GTK's first size allocation;
  forced-GC registration and full desktop acceptance still require hosted
  evidence ([#664](https://github.com/40oleg/nona/issues/664)).

- Repair hosted GUI drivers to use measured X11 window coordinates, refresh
  accessibility traversal and retain native control allocations. Reduce forced-GC
  scene setup/packing work and start the example's background work after window
  initialization ([#664](https://github.com/40oleg/nona/issues/664)).

- Keep continuous child stdout from starving GUI input and timers. Bound GUI
  fixture startup separately from interaction, use native checkbox input on GTK
  4.14, and retain Xvfb window captures when compositor presentation feedback is
  unavailable ([#664](https://github.com/40oleg/nona/issues/664)).

- Fix GUI CI regressions: keep GTK out of computed console built-in discovery,
  realign private SysV calls for Linux entry, and repair desktop fixture builds
  and fresh-checkout validation ([#664](https://github.com/40oleg/nona/issues/664)).

- Add the Nona-owned Ubuntu service-console example with service/log and settings
  screens, local image/font assets, native input, state updates and real periodic
  child stdout. Add mapped GDK surface diagnostics and bounded hosted X11/Xvfb and
  Wayland/Weston acceptance at scales 1/2, native compositor-seat input, live scale
  transition, chooser/lifecycle progress checks, retained traces/images/failures,
  merge-base dependency controls and a separate stock Ubuntu 20.04 outcome.
  Resolve empty control text and accessible labels to native empty strings.
  Preserve queued toggle changes across caption updates and observed layout
  dimensions after resize requests that GTK may ignore.
  Validate live scale by moving the existing surface between two real, initially
  configured Weston outputs, retaining ordinary protocol notifications, exclusive
  output membership and a newly presented same-surface frame at measured scale 2.
  Document build/install commands and unsupported environments. Native acceptance
  receipts remain pending until hosted execution
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add GTK buttons, native text entry and toggles to the retained Ubuntu GUI,
  deferred control events, focus and keyboard shortcuts, accessible names/roles
  and asynchronous system folder selection. Bound native input storage and retain
  cancelled chooser ownership through late completion. Establish Ubuntu 24.04
  x64 with GTK 4.14/GLib 2.80 as the supported baseline; add focused GC and
  hosted accessibility/input probes, atomic full-capacity control replacement,
  retained native sibling order and configured X11 composition/chooser-disposal
  checks. Complete desktop and IME receipts remain pending
  ([#664](https://github.com/40oleg/nona/issues/664)).

- Add retained elements to the experimental Ubuntu GUI: transactional trees,
  deterministic layout, clipping/scroll offsets, text and local PNG/font assets,
  styling and native-owned Cairo drawing recordings. Extend the private mixed
  GP/FP ABI, test ownership and resource cleanup with GC stress, and add pinned
  layout/pixel fixtures. Controls and complete desktop evidence remain pending.
  ([#664](https://github.com/40oleg/nona/issues/664))

- Validate the experimental Ubuntu GTK window bridge with focused wrapper and
  executable ABI, ownership, GC and event-loop regressions. Correct native
  timeout conversion and honor timer deadlines after earlier pollers; add a
  bounded real-window fixture and hosted X11 validation job. Retained UI,
  controls and complete desktop acceptance evidence remain pending.
  ([#664](https://github.com/40oleg/nona/issues/664))

- Add global `fetch` over the native HTTP/HTTPS clients on Windows/Linux x64:
  UTF-8 JSON and binary uploads, readable error responses, redirect replay,
  protected cancellation and byte-bounded incremental response streams. Preserve
  lazy selective linking and global shadowing; document response ownership and
  the supported subset with self-contained native/Node and queue regressions.
  Reject protocol upgrades with connection cleanup and resolve constant global
  keys by lexical binding, even when unrelated scopes reuse their names.
  Keep the lazy provider private to global discovery and record it in the
  completeness inventory without exposing a public builtin lookup alias.
  ([#666](https://github.com/40oleg/nona/issues/666))

- Extend the Lean move model with block-local alias validity, multi-definition
  liveness, continuation observations, bounded dead-write elimination and adjacent
  producer/copy coalescing proofs. Add matching production guard regressions and
  native/Node comparisons, plus hosted Windows/Linux move validation; document
  the remaining CFG, numeric and backend correspondence assumptions.
  ([#658](https://github.com/40oleg/nona/issues/658))
- Expose the certificate-inspection subset of `crypto.X509Certificate`: PEM/DER
  inputs, validity dates, SHA-256 certificate fingerprints, SAN text and IPv4/IPv6
  SAN matching, with copied input views and no networking dependency.
  Verify HTTPS peer pinning against the live leaf certificate with validity,
  IP SAN and SHA-256 checks while retaining CA/signature and identity verification.
  Document request diagnostics and the transport trust boundary; add loopback
  TLS 1.3 and keep-alive policy regressions with checked-in certificates.
  ([#668](https://github.com/40oleg/nona/issues/668))

- Add reusable Lean Number semantics and proofs for int32 admission, signed
  remainder and the exact static power-of-two divisor guard, with explicit
  binary64/target assumptions and native Node comparison regressions.
  ([#659](https://github.com/40oleg/nona/issues/659))
- Prove dense switch construction, unsigned table admission and first-clause
  dispatch against independent mathematical strict equality, including fractional
  identity, holes, duplicate labels and fallback. Add native differential and
  IR/emission regressions, explicit hosted x64/ARM64 routing and fresh integrated
  axiom-audit receipts; document the remaining hardware correspondence assumptions.
  ([#660](https://github.com/40oleg/nona/issues/660))

## v0.36.0 — 2026-11-23

- Document existing Lean proof scope and the policy for future production correspondence and numeric coverage, including the fractional switch counterexample and required production regressions. This is documentation of future work, not newly shipped proofs. ([#654](https://github.com/40oleg/nona/issues/654))

- Add `nona:win32/settings`, a `win32-x64` modeless settings bridge with a
  checkbox, seven choices, Save/Cancel, deferred native events, keyboard
  navigation and explicit disposal. Include a GUI-subsystem sample, a documented
  thread/lifetime/exception contract and hosted Windows control regressions in
  normal and GC-stress modes. ([#649](https://github.com/40oleg/nona/issues/649))
- Document when contributors and harness workers must update subsystem references, with a worked numeric IR guarantee and reassignment boundary. ([#648](https://github.com/40oleg/nona/issues/648))

The still-open [#653](https://github.com/40oleg/nona/issues/653), [#602](https://github.com/40oleg/nona/issues/602) and preserved draft [PR #630](https://github.com/40oleg/nona/pull/630) belong to v0.37.0 and are excluded from this release. [PR #286](https://github.com/40oleg/nona/pull/286) was closed without merging and did not ship. The [release verification record](docs/release-v0.36.0-candidate.md) links the measured source, reports and validation.

## v0.35.0 — 2026-11-18

### Release scope

- **Owner deferral (2026-11-04).** Still-open [#602](https://github.com/40oleg/nona/issues/602) and its preserved draft [PR #630](https://github.com/40oleg/nona/pull/630) move to v0.36.0. This is a scope decision, not a crash fix or successful diagnostic. Historical failures and raw evidence remain retained.
- **Owner waiver (2026-11-04).** The mandatory three-hour native/all-route campaign in [#516](https://github.com/40oleg/nona/issues/516) is cancelled for this release. This is a waiver, not a passing long-run result; short correctness, current-head CI and exact-tag publication checks remain required.
- **Release preparation and measurements.** [#634](https://github.com/40oleg/nona/issues/634) prepares the committed 0.35.0 candidate from main. Fresh [hosted measurements](https://github.com/40oleg/nona/actions/runs/44182184617) at `b57979de3ab82fc85e4c3bcf752e80895e30871b` on 2026-11-17 UTC cover all seven report suites and both HTTP generators at 1/32/256 connections; [the receipt](docs/release-v0.35.0-candidate.md#hosted-benchmark-receipt) retains source provenance, raw artifact hashes and the two Deno/lodash import limitations. [PERFORMANCE.md](PERFORMANCE.md), both READMEs and the site performance pages use these results. Final current-head validation and coordinator review remain required. Keep `NONA_WORK_AHEAD=0`, the non-release runnable queue off and the future `nona/issue-620` branch preserved until publication and milestone completion are verified.

The preparation notes below retain their original intermediate status and diagnostic limits. Final integrated-main acceptance is recorded in [#646](https://github.com/40oleg/nona/issues/646) and [#619](https://github.com/40oleg/nona/issues/619); it does not erase earlier failures or replace validation of the release candidate. See the [candidate handoff](docs/release-v0.35.0-candidate.md) for source receipts and remaining gates.

### Development

- Add a dedicated GitHub-hosted public-compile semantic replay lane with exact T01/T02 inputs, effect traces, manifest samples, raw failure reports and a historical selector-omission control. Native acceptance and measured replay budget require real Windows/Linux reports. ([#617](https://github.com/40oleg/nona/issues/617))

- **GC block lookup candidate (hosted validation pending).** Fuse the page-map
  probe and payload validation into a frame-free lookup, avoiding a nested call
  and pointer spill on each resolution while retaining pointer bounds, free-cell
  rejection and collection semantics. Add direct native boundary, epoch and
  mapping-reuse coverage. The original native failures remain unresolved; this
  candidate does not establish issue completion or release acceptance.
  ([#646](https://github.com/40oleg/nona/issues/646))

- **Partial #646 mapping-only derivation support.** Import the fixed failed
  capture without new native/oracle/sampler executions, compare equivalent UTC
  worker timestamps at 100 ns precision, and bind retained snapshots to a
  separately certified image-equal map. Preserve incomplete collection, sampler
  errors, native timeout and old verification; mapping success cannot clear
  historical failures or establish a cause or release acceptance.
  ([#646](https://github.com/40oleg/nona/issues/646))

- **Partial #646 profile support repair.** Break the mapper CLI import cycle,
  select owned native children by canonical image and process identity, abort
  incomplete observations promptly with verified tree cleanup, and retain a
  small metadata artifact alongside full evidence. The zero-sample first attempt
  and native timeout remain failures; one new bounded hosted observation is
  still pending. No production repair or release acceptance is established.
  ([#646](https://github.com/40oleg/nona/issues/646))

- **Partial hosted profiling support for the unresolved native GC diagnosis.** A single guarded Windows observation replays the retained original HTTP image with external instruction sampling and image-equality-gated address mapping. It preserves the original deadlines and failures and does not establish a cause, repair, issue completion or release acceptance. ([#646](https://github.com/40oleg/nona/issues/646))

### Fixes

- **Full CI stays on GitHub-hosted runners.** Windows jobs no longer use the owner's self-hosted overflow for pull requests, main pushes or manual runs, so full suites cannot compete with the permitted small local agent checks. ([#620](https://github.com/40oleg/nona/issues/620))

- **Optional built-ins in parameter defaults survive body shadowing.** Body `var`, `let` and function declarations no longer hide `Proxy` or `RegExp` references in parameter initializers from runtime selection. Actual parameter bindings still shadow the built-ins. ([#613](https://github.com/40oleg/nona/issues/613))

- **Computed keys preserve optional runtime parts unless proved numeric.** A string-valued `length` property or a loop counter reassigned to `"Proxy"` now keeps the global Proxy implementation in default builds. Numeric loop-counter suppression requires a lexical binding whose whole-loop writes, captures and dynamic-scope exposure preserve the restricted proof. Numeric literals, coercing arithmetic and invariant lexical counters remain selective. ([#612](https://github.com/40oleg/nona/issues/612))

- **HTTP, HTTPS and TCP writes honor backpressure through partial sends and corking.** A false write keeps an explicit drain obligation until its queued bytes leave, including HTTP auto-corked writes and TLS/raw socket tails below the high-water mark. TLS carries this obligation across handshake completion without an early drain. Terminal paths cancel pending writes and drain listeners; queued HTTP completion objects retain their completion protocol. ([#615](https://github.com/40oleg/nona/issues/615))

- **HTTP Agents wake queued origins when socket capacity is released.** Closing or detaching a connection now services eligible requests across origins while respecting `maxSockets` and `maxTotalSockets`. Queued cancellation drops unsent payloads and connection options without opening a connection; terminal events and assigned write callbacks retain Node.js ordering, including when the socket or Agent is destroyed. Connection creation errors remove the failed request so subsequent valid requests can proceed. ([#616](https://github.com/40oleg/nona/issues/616))

- **Initial Windows process environment folding scales linearly.** A temporary membership index avoids repeatedly folding earlier names while preserving initial spelling, values, ordering, descriptors and inherited enumerable suppression. Environment parsing, POSIX behavior and the mutation/Proxy path are unchanged. This source correction alone does not establish a native startup timing improvement or resolve the HTTP acceptance work in #602 ([#638](https://github.com/40oleg/nona/issues/638)).

### Testing

- **Windows HTTP Agent witnesses run in an isolated shard phase.** Run the already-assigned `http-agent` file alone after its GC-cohort peers, keeping shard membership, peer concurrency, GC selection, native fixtures, Node oracles and execution bounds. Preserve separate timing reports and execute every phase before returning the first failure. Full hosted native validation remains pending; the historical timeout cause is unknown ([#616](https://github.com/40oleg/nona/issues/616)).

- **Retain complete native GC failure evidence (partial diagnostic support).** Preserve signals, spawn error metadata, exact fixture inputs, raw Node/native streams, executable hashes and compile/link timings before helper cleanup. Add a bounded hosted diagnostic matrix for the pinned Darwin assert/RegExp and Windows HTTP witnesses, with Linux controls. Reject failed worker launchers and replay complete original assertions for unchanged comparisons and the HTTP tail; native diagnosis, repair and release admission remain unresolved ([#646](https://github.com/40oleg/nona/issues/646)).

- **Completed legacy HTTP smoke recognizes Node timer-clamp diagnostics.** Record only exact `TimeoutNegativeWarning` blocks with canonical finite negative delays and the actual driver PID as separate correctness observations. Preserve raw stderr, reports, exits and historical failures; reject other diagnostics and retain every existing correctness gate and native acceptance requirement ([#644](https://github.com/40oleg/nona/issues/644)).

- **Explicit HTTP smoke correctness policy.** Defer only p99 for explicit smoke runs while retaining measurements and the original failed criterion. Keep every other gate and strict three-hour native acceptance unchanged. The pinned legacy wrapper validates final reports and driver completion before recording a separate correctness decision; original reports and exits remain intact. Historical failures remain historical, with no performance improvement claimed ([#642](https://github.com/40oleg/nona/issues/642)).

- Split timeout liveness coverage into explicit future-unref and all-due phase contracts, with hosted public default/full and IR checks under GC off/on and a referenced negative control. Native platform event probes share both contracts. Retain the original fixture and strict four-revision experiment as manual diagnostics. The Darwin ARM64 cause and native acceptance remain unresolved; PR #624 stays held ([#632](https://github.com/40oleg/nona/issues/632)).

- **HTTP soak comparison intervals.** Preserve deadline-clipped final snapshots and all request accounting while distinguishing terminal partials from complete RSS/latency observations. Keep complete-window sample minimums and strict performance limits; empty complete intervals, gaps, missing snapshots and early/crashed runs still fail ([#640](https://github.com/40oleg/nona/issues/640)).

- **HTTP soak driver completes interrupted responses.** Premature response aborts, errors and closes settle pending requests and statistics reads, allowing workers and child cleanup to finish and write final JSON/Markdown criteria with the original server exit code and stderr. Deliberate slow-client aborts remain successful; failed runs return a nonzero driver status ([#636](https://github.com/40oleg/nona/issues/636)).

- **HTTP soak infrastructure review.** Add cheap Node decision regressions and hosted Windows/Linux control/failure fixtures, retain startup/interruption evidence, identify source and image provenance, validate all deterministic JSON values and enforce the p99 20% ratio without additive slack. Short controls remain separate from full native acceptance ([#516](https://github.com/40oleg/nona/issues/516)).

- **HTTP server soak test.** `scripts/http-soak.mjs` runs a compiled Nona HTTP server for hours under steady load and checks it stays healthy: no crash, no failed requests, RSS growth within 10%, handles return to baseline, and latency within 20%. A smoke mode runs for 5 minutes; the full test is 180 minutes (configurable). `npm run soak:http -- --smoke` locally or via the `http-soak` GitHub Actions workflow on demand ([#516](https://github.com/40oleg/nona/issues/516)). Earlier win32-x64 smoke found a keep-alive stall after large chunked responses ([#601](https://github.com/40oleg/nona/issues/601)) and a crash under concurrent 1 MiB responses ([#602](https://github.com/40oleg/nona/issues/602)). Full CI, hosted HTTP/TLS and native GC validation at the integrated head, and the separate #516 three-hour acceptance remain pending.

### Development

- **HTTP request cancellation preserves write ownership.** Discard encoded output still held by the request without invoking unsent callbacks, including cancellation in the `socket` listener; assigned corked writes and socket-owned writes retain their completion paths. Pure source checks cover this boundary; hosted Linux and Windows validation remains required ([#616](https://github.com/40oleg/nona/issues/616)).

## v0.34.0 — 2026-10-31

### Fixes

- **Native distributions preserve third-party notices.** Compiler packages and release archives include `THIRD_PARTY_NOTICES.md`, with the shared cube-root implementation's SunPro/Bruce D. Evans notice, corrected numeric-runtime attribution and the full Unicode License V3 for generated Unicode 17 data imported by RegExp and Intl support. Release verification extracts the ZIP and tar.gz files and checks their layout, checksums, required files and exact `LICENSE` and notice bytes before publication; the installation and distribution guidance lists the files to retain with generated programs. ([#618](https://github.com/40oleg/nona/issues/618))
- **The CLI protects every file read while compiling or resolving a package.** Outputs can no longer replace imported or required sources, JSON modules, package metadata or explicit icon, manifest and version information files. Canonical paths and file identity also catch symbolic links, links through parent directories and hard links. Refused builds preserve the input files and previous executable and remove temporary output. The protection is shared by the Node.js and native CLIs. ([#614](https://github.com/40oleg/nona/issues/614))
- **Large chunked HTTP responses release keep-alive connections.** A queued socket write now preserves the response's completion owner, allowing the next response to finish on the same connection after synchronous writes larger than the send buffer. ([#601](https://github.com/40oleg/nona/issues/601))
- **HTTP soak statistics tolerate collected buffers.** Heap snapshots skip dead ArrayBuffer cells awaiting lazy sweeping, avoiding stale backing-store accounting and an access violation when their backing pages have already been released. ([#601](https://github.com/40oleg/nona/issues/601))
- **`globalThis[Symbol.toStringTag]` is `"global"`.** `Object.prototype.toString.call(globalThis)` is `[object global]`, as in Node.js. ([#514](https://github.com/40oleg/nona/issues/514))
- **Error messages in spread, destructuring and iteration say `Value is not iterable`.** All three now throw a descriptive `TypeError` that says which value is not iterable, like Node.js, instead of `Invalid operation`. ([#593](https://github.com/40oleg/nona/issues/593))
- **`assert.throws` and `assert.rejects` keep the message prefix.** A string message used to replace the whole error text when the function did not throw; now it becomes `Missing expected exception: <message>` (`Missing expected rejection: <message>`), with `(<ErrorName>)` after `exception` when an error class was expected, as in Node.js. ([#594](https://github.com/40oleg/nona/issues/594))
- **Object.prototype.toString behavior is more complete.** `Object.prototype.toString.call(globalThis)` is `[object global]` instead of `[object Object]`, and other [[Class]] symbols are used correctly in built-in methods. ([#596](https://github.com/40oleg/nona/issues/596))
- **`EventEmitter` "Unhandled error" message inspects the value.** `emit("error", { code: 42 })` without a listener now shows the error like `util.inspect`, not as `[object Object]`. ([#597](https://github.com/40oleg/nona/issues/597))
- **Failed assignments in strict code have Node.js messages.** Assignment to a `const`, read-only property, getter-only accessor, non-extensible object and other failures no longer say `Invalid operation`, but give specific messages like Node.js. ([#598](https://github.com/40oleg/nona/issues/598))

- **Benchmark reports render wall-time tables again.** The micro and real-program report formatter referenced an undefined unit and threw a `ReferenceError`; its wall times are now labelled in seconds, with a zero-workload CLI regression. ([#610](https://github.com/40oleg/nona/issues/610))

### Development

- Release benchmarks run in GitHub Actions with raw samples, instruction profiles and checked HTTP results; early and final artifacts preserve failures for diagnosis. Release instructions require published release evidence before work on a later milestone. ([#610](https://github.com/40oleg/nona/issues/610))

## v0.33.0 — 2026-10-28

The fixes and documentation changes of v0.32.1 (below) are included; this release carries no further changes beyond the version bump.

## v0.32.1 — 2026-10-29

### Fixes

- **Calls of non-callable values throw TypeErrors that say what went wrong.** They all threw `TypeError: Invalid operation`. Calling a value that is not a function now throws `<callee> is not a function` and `new` on a non-constructor (an arrow function, a method, an async function or generator, a non-constructable Proxy) `<callee> is not a constructor`, with the callee as written when it is an identifier, `this` or a chain of `.name` accesses (`o.foo is not a function`, `f is not a constructor`, as in Node.js) and `value` otherwise (other expressions, calls with spread arguments, tail calls and calls made by builtins), and calling a class without `new` throws `Class constructor A cannot be invoked without 'new'`, named after the class's own `name` data property, in the class's realm. ([#504](https://github.com/40oleg/nona/issues/504))
- **RangeErrors from built-in argument checks name the check.** `toFixed`, `toPrecision`, `toExponential`, `Number.prototype.toString` radix, `String.prototype.repeat`, `String.fromCodePoint`, `normalize`, array and typed array lengths, `DataView` offsets and lengths, and `Date.prototype.toISOString` on an invalid date now throw a `RangeError` with a specific message instead of `Invalid operation`. ([#509](https://github.com/40oleg/nona/issues/509))
- **`ReferenceError` messages name the variable.** Reading an undeclared global (or assigning to one in strict code) now throws `x is not defined`, and reading a `let`/`const`/class binding or a parameter in its temporal dead zone throws `Cannot access 'x' before initialization`, also from closures. Both threw `Invalid operation`. ([#505](https://github.com/40oleg/nona/issues/505))
- **`util.getSystemErrorName` maps libuv error numbers to names.** `-2` gives `ENOENT`, `-13` gives `EACCES` and so on (the Linux values, the Windows values that `fs` reports, `EOF`, `UNKNOWN` and `ENOTFOUND`); other negative integers give `Unknown system error N`, and a non-negative or non-integer number throws `ERR_OUT_OF_RANGE`. ([#506](https://github.com/40oleg/nona/issues/506))
- **`Date.parse` and `new Date(string)` accept the common non-ISO date strings.** Strings outside the ISO format go to a token-based parser that matches V8: month and weekday names in any case and spelled out (`June 15, 2021`, `15 Jun 2021`, `Tuesday, June 15, 2021`, `toDateString()` output), slash dates (`2021/06/15`, `6/15/2021`, two-digit years as 1950–2049), an optional `H:MM[:SS[.fff]]` time with `AM`/`PM`, `GMT`/`UTC`/`UT`/`Z` with an optional `±hhmm`, `±hh:mm` or `±h` offset, and parenthesized comments. Invalid fields still give `NaN`. These strings returned `NaN`. ([#507](https://github.com/40oleg/nona/issues/507))
- **`JSON.stringify` reports circular structures and BigInt values separately.** Both threw `TypeError: Invalid operation`; a cycle now throws `Converting circular structure to JSON` and a BigInt `Do not know how to serialize a BigInt`, also in `stringifyToBuffer` from `nona:json`. ([#508](https://github.com/40oleg/nona/issues/508))

### Documentation

- **Documentation review for v0.32.1.** `README.md` and `README.ru.md` were checked against the code and say the same; `docs/host-apis.md` and `docs/npm.md` no longer list limits that were lifted ([#515](https://github.com/40oleg/nona/issues/515)); stale links to the archived status pages were fixed; broken anchors in the site pages and in `PERFORMANCE.md` were repaired, and `node scripts/check-doc-links.mjs` (`npm run check:doc-links`) checks relative links and anchors in the Markdown documents and the site pages. The `v0.13.0` changelog section, which the v0.14.0 release had renamed, is restored, and a duplicate section of v0.16.0 and a misplaced entry of v0.32.0 are merged. ([#606](https://github.com/40oleg/nona/issues/606))
- **`docs/host-apis.md` removes stale limits and updates the zlib, TLS and https paragraph.** The documentation claimed property, element and Map storage is linear (#36) and every heap block is a separate mapping on Linux (#37); both are fixed. The paragraph about `node:tls`, `node:http2` and `node:zlib` throwing `ERR_NONA_UNSUPPORTED` is replaced with the current state: zlib compresses and decompresses, TLS and https are clients only, and http2 is constants-only. ([#515](https://github.com/40oleg/nona/issues/515))

## v0.32.0 — 2026-10-27

### Fixes

- **Uncaught exceptions are reported in every program.** A program that does not use `process` printed only `Nona runtime error` for an uncaught throw, a failing timer or promise job, or an unhandled rejection; it now prints the error (`TypeError: bad thing`) on stderr and exits with code 1, like a program that does ([#501](https://github.com/40oleg/nona/issues/501)).
- **Reading or writing a property of `undefined` or `null` throws a descriptive `TypeError`.** The message was `Invalid operation`; it is now Node.js's `Cannot read properties of undefined (reading 'x')` or `Cannot set properties of null (setting 'x')`, for `o.x`, `o[k]`, method calls, assignments and compound assignments. String, number, boolean, BigInt and symbol keys are named; an object key is not converted, and the key part is left out. Destructuring an object pattern from them throws `Cannot destructure property 'a' of 'null' as it is null.` (`Cannot destructure 'null' as it is null.` for an empty pattern or a computed first key). Other runtime `TypeError`s keep `Invalid operation`. ([#503](https://github.com/40oleg/nona/issues/503))
- **`Intl.Segmenter` no longer needs the RegExp engine.** It validated the locale with a RegExp literal, so a program that segmented a string and had no RegExp of its own failed with "compiled without the RegExp engine" ([#502](https://github.com/40oleg/nona/issues/502)).

### Documentation

- **`Intl.Segmenter` coverage is documented correctly.** `docs/intl.md` lists `Intl.Segmenter` in the supported API table with `granularity: "grapheme"` only, and `docs/npm.md` describes the full `Intl` coverage (NumberFormat, DateTimeFormat, Collator, PluralRules, grapheme-only Segmenter for en locale and UTC time zone). The contradictory statements that said Segmenter was not implemented or was the only `Intl` feature are reconciled ([#499](https://github.com/40oleg/nona/issues/499)).
- **`docs/fs.md` no longer says `fs.promises` is missing.** It now has one list of the synchronous, callback and promise functions that matches `src/lib/modules/fs-common.js`, mentions `Dirent`, `Stats` and `constants`, and states that `appendFileSync` takes no options ([#498](https://github.com/40oleg/nona/issues/498)).
- **Documentation.** Archived stale language support pages (`docs/language-support.md` for Nona 0.5.0 and `docs/status.md` for 0.17–0.20) to `docs/history/` with historical notes; README links now point to the current [site Language support page](https://40oleg.github.io/nona/guide/language-support). Corrected outdated claims about Error `cause` support in documentation ([#500](https://github.com/40oleg/nona/issues/500)).

### Fixes

- **`EventEmitter` "Unhandled error" message inspects the value.** `emit("error", { code: 42 })` without a listener threw `Unhandled error. ([object Object])`; the value is now rendered like `util.inspect` (`({ code: 42 })`, `('str')`), and `undefined` stays `(undefined)`. ([#513](https://github.com/40oleg/nona/issues/513))
- **Failed assignments in strict code have the messages of Node.js.** Assignment to a `const` (`Assignment to constant variable.`), to a read-only property (`Cannot assign to read only property 'a' of object '#<Object>'`), to an accessor without a setter (`Cannot set property v of #<Object> which has only a getter`), a new property on a non-extensible object (`Cannot add property x, object is not extensible`), a property on a primitive (`Cannot create property 'x' on string 'abc'`) and `Object.setPrototypeOf` failures (`Cyclic __proto__ value`, `#<Object> is not extensible`) no longer say `Invalid operation`. ([#511](https://github.com/40oleg/nona/issues/511))
- **`assert.throws` and `assert.rejects` keep the `Missing expected exception` prefix.** A string message replaced the whole text when the function did not throw. The error message is now `Missing expected exception: <message>` (`Missing expected rejection: <message>`), with `(<ErrorName>)` after `exception` when an error class was expected, as in Node.js. ([#512](https://github.com/40oleg/nona/issues/512))

- Spreading, destructuring or iterating a non-iterable value (including `undefined` and `null`) now throws a `TypeError` saying `Value is not iterable` instead of `Invalid operation` (#510).

## v0.31.0 — 2026-10-27

### Features

- **`performance` has `timeOrigin`, `mark` and `measure`.** `performance.timeOrigin`, `mark`, `measure` (names and options forms), `getEntries`, `getEntriesByName`, `getEntriesByType`, `clearMarks`, `clearMeasures` and `toJSON` are available, and `PerformanceEntry`, `PerformanceMark` and `PerformanceMeasure` are globals and exports of `node:perf_hooks`. ([#492](https://github.com/40oleg/nona/issues/492))

### Fixes

- **`util.inspect` honors `getters` and `numericSeparator`.** Both options were accepted but ignored. `getters: true | "get" | "set"` now evaluates accessors like Node.js (`[Getter: 1]`, `[Getter/Setter: 2]`, `[Getter: <Inspection threw ([Error: boom])>]` with the thrown value inspected), prints symbol keys as `Symbol(s)` and brackets errors whose stack has no frames, as Node.js 26 does, and `numericSeparator: true` groups the digits of numbers and bigints (`1_234_567.891`, `123_456_789n`). ([#496](https://github.com/40oleg/nona/issues/496))
- **`assert.ifError` wraps errors in an `AssertionError`.** An `Error` argument was rethrown as is. `ifError` now always throws an `AssertionError` with `operator: "ifError"`, `actual` set to the value and the Node.js message `ifError got unwanted exception: <message>`. ([#494](https://github.com/40oleg/nona/issues/494))
- **`util.inspect` shows `ArrayBuffer`, `SharedArrayBuffer` and weak collections.** Buffers printed as `ArrayBuffer {}`; they now show `[Uint8Contents]` (limited by `maxArrayLength`) and `[byteLength]`, and `WeakMap`/`WeakSet` print `<items unknown>`, as in Node.js. ([#497](https://github.com/40oleg/nona/issues/497))
- **The fatal runtime error message ends with `\n`.** `Nona runtime error` was written with `\r\n` on every target, leaving a stray carriage return on Linux, macOS and BSD. ([#495](https://github.com/40oleg/nona/issues/495))
- `Date.parse` accepts ISO-like strings with a space instead of `T`, fractions longer than milliseconds (truncated) and `±hhmm` offsets without a colon ([#493](https://github.com/40oleg/nona/issues/493)).

## v0.30.0 — 2026-10-26

### Features

- **`TextEncoder.prototype.encodeInto` exists.** It writes whole UTF-8 sequences into a `Uint8Array`, replaces lone surrogates with U+FFFD and returns `{ read, written }` in UTF-16 code units and bytes. ([#490](https://github.com/40oleg/nona/issues/490))
- **`structuredClone` global.** `structuredClone(value, { transfer })` deep-copies primitives (including BigInt), plain objects, arrays (holes and extra properties), `Date`, `RegExp`, `Map`, `Set`, boxed primitives, `ArrayBuffer`, typed arrays and `DataView` (views sharing a buffer keep sharing its clone), the standard `Error` types with `message`, `stack` and `cause`, and cycles or shared references. Functions, symbols, `WeakMap`, `WeakSet`, `WeakRef` and promises throw a `DOMException` named `DataCloneError`; class instances clone as plain objects; `transfer` detaches the listed `ArrayBuffer`s. The runtime part is linked only when a program names `structuredClone` ([#489](https://github.com/40oleg/nona/issues/489)).

### Fixes

- **`fs.constants` has the open flags, file type bits and permission bits.** It had only `COPYFILE_EXCL` and the access modes; it now carries Node.js's full set (`S_IF*`, `S_I[RWX]{USR,GRP,OTH}`, `O_*`, `UV_*` and `COPYFILE_*`) with per-platform values for Linux, macOS, FreeBSD, OpenBSD and Windows (the smaller Windows set). The FreeBSD and OpenBSD values come from the platform headers, not from a Node.js dump. ([#487](https://github.com/40oleg/nona/issues/487))
- **`node:stream/web` exists.** `require("node:stream/web")`, `stream/web` and `nona:stream/web` export `ReadableStream`, `ReadableStreamDefaultReader`, `ReadableStreamBYOBReader`, `WritableStream` and `WritableStreamDefaultWriter`, identical to the globals; classes Nona lacks (such as `TransformStream`) are not exported. It failed with `MODULE_NOT_FOUND`. ([#491](https://github.com/40oleg/nona/issues/491))
- **`atob` and `btoa` are global functions.** They were only exported from `node:buffer`; they are now writable, configurable, non-enumerable properties of `globalThis`, and naming either links the buffer prelude. Bad input throws a `DOMException` named `InvalidCharacterError` (code 5) instead of a plain `Error`. ([#488](https://github.com/40oleg/nona/issues/488))

## v0.29.0 — 2026-10-25

### Features

- **`fs.chmodSync`, `fs.chmod`, `fs.promises.chmod` and `fs.utimesSync`, `fs.utimes`, `fs.promises.utimes` change file permissions and times.** `chmod` and `utimes` have callback and promise forms; times are numbers (seconds), Dates or numeric strings; on Windows `chmod` maps the write bit to the read-only attribute, and other bits are ignored ([#485](https://github.com/40oleg/nona/issues/485)).
- **`util.parseArgs` is available.** It supports `args`, `options` (`type`, `short`, `multiple`, `default`), `strict`, `allowPositionals`, `allowNegative` and `tokens`, with Node.js's error codes (`ERR_PARSE_ARGS_UNKNOWN_OPTION`, ...). `args` defaults to `process.argv.slice(1)`, because Nona's `argv` has no script path. ([#481](https://github.com/40oleg/nona/issues/481))
- **`fs.truncateSync`, `truncate` and `fs.promises.truncate`.** `truncateSync(path, len = 0)` shortens a file in place or extends it with zero bytes; a negative `len` counts as 0, and a non-number or non-integer `len` throws like Node.js. Linux and the BSDs use the `truncate` system call, Windows `SetFilePointerEx` + `SetEndOfFile`. ([#486](https://github.com/40oleg/nona/issues/486))
- **`fs.mkdtempSync`, `fs.mkdtemp` and `fs.promises.mkdtemp`.** They create a unique temporary directory from a prefix plus six random characters, with mode `0o700` on POSIX ([#483](https://github.com/40oleg/nona/issues/483)).

### Fixes

- `fs.Stats` now has `atime`, `ctime`, `birthtime` (with the `*Ms` numbers), `uid`, `gid`, `nlink`, `rdev`, `blksize` and `blocks` on every target (#482).
- **`fs.symlinkSync`, `fs.symlink` and `fs.promises.symlink` create symbolic links.** They were missing although `readlinkSync` and `lstatSync` existed. `type` (`file`, `dir`, `junction`) is honoured on Windows, including real junctions; errors carry Node.js codes (`EEXIST`, `ENOENT`, `EPERM`). ([#484](https://github.com/40oleg/nona/issues/484))

## v0.28.0 — 2026-10-25

### Fixes

- **`util.format("%s")` calls a user-defined `toString`.** Objects with an own or inherited `toString` (other than the built-in ones) were always inspected, so a class with a meaningful `toString` printed as `Point { x: 1 }`. `%s` now follows Node.js: such objects are converted with `String(value)`, and other objects are still inspected with depth 0. ([#476](https://github.com/40oleg/nona/issues/476))
- **`util.format` keeps the sign of `-0`.** `%s`, `%d` and `%i` printed `-0` as `0`; they now print `-0` like Node.js. ([#477](https://github.com/40oleg/nona/issues/477))
- **`util.inspect` honors `maxStringLength`.** Strings longer than the limit (default 10000) were printed in full. They are now cut and followed by `... N more character(s)`, as in Node.js, at the top level and inside arrays, objects, Maps, Sets and boxed strings; `null` and `Infinity` disable the limit and property keys are not truncated. ([#478](https://github.com/40oleg/nona/issues/478))
- **`util.inspect` honors the `compact` option.** It was listed in `inspect.defaultOptions` but never read. `compact: false` now prints every property and array element on its own line, a number N combines an object on one line only when it nests at most N levels (default 3) and groups arrays of more than six short items into columns like Node.js, and `compact: true` uses the old layout. Empty objects and arrays past `depth` print as `{}` and `[]`. ([#480](https://github.com/40oleg/nona/issues/480))
- **`util.inspect.custom` inspectors receive `options.stylize`.** They were called with the raw settings object, so `options.stylize(text, "special")` threw a `TypeError`. The options are now a copy with `stylize(text, styleType)` (identity unless `colors` is set, then ANSI codes from `inspect.styles`/`inspect.colors`). ([#475](https://github.com/40oleg/nona/issues/475))
- **`util.inspect` shows the state of a promise.** It printed `Promise { <unknown> }` for every promise. It now prints `Promise { <pending> }`, `Promise { 2 }` and `Promise { <rejected> 3 }` like Node.js, reading the state without marking the promise as handled. ([#479](https://github.com/40oleg/nona/issues/479))

## v0.27.0 — 2026-10-24

### Fixes

- **`fs.readdirSync({recursive: true})` enters symbolic links to directories on Linux and macOS.** The walk now lists the entries below a symlinked directory (`link/b`, `link/deep`) and the `Dirent` `parentPath` goes through the link, like Node.js. ([#558](https://github.com/40oleg/nona/issues/558))
- **The self-hosted compiler is back to its v0.25.0 speed.** Since v0.26.0 every compiler process computed the 128-bit power-of-ten tables of number parsing and formatting with BigInt while building the runtime; in the native compiler that took about four minutes per compile on x64 and timed out on arm64. The tables are now generated data (`src/runtime/data/pow10-data.ts`, written by `scripts/generate-pow10-tables.mjs`), and a cold compile takes a few seconds again. ([#558](https://github.com/40oleg/nona/issues/558))
- **`util.types.isProxy` detects proxies.** It was a stub that always returned `false`; it now returns `true` for every Proxy object (plain, callable and revoked ones) through an internal runtime check that runs no trap, and `false` for everything else. ([#469](https://github.com/40oleg/nona/issues/469))
- **`util.types.isDate`, `isMap`, `isSet`, `isRegExp`, `isWeakMap`, `isWeakSet`, `isPromise`, `isArrayBuffer` and `isSharedArrayBuffer` check the internal slot.** They used `instanceof`, so `Object.create(Date.prototype)` was reported as a date and a real date with a null prototype was not. ([#470](https://github.com/40oleg/nona/issues/470))
- **`node:fs` errors carry `errno`.** Like Node.js, `error.errno` is the libuv error number: the negated native errno on Linux and the BSDs (`-2` for `ENOENT`, `-17` for `EEXIST`, `-21` for `EISDIR`) and libuv's `UV_` values on Windows (`-4058`, `-4075`, `-4068`). ([#472](https://github.com/40oleg/nona/issues/472))
- **`util.inspect` marks circular targets with `<ref *N>`.** Each object that a `[Circular *N]` points to now gets the matching `<ref *N>` prefix, and the indexes are numbered in Node.js's order instead of always being `*1`. ([#474](https://github.com/40oleg/nona/issues/474))
- **`Promise.any` rejects with an `AggregateError` with message `"All promises were rejected"`.** When every promise passed to `Promise.any` rejects, the error's message property now matches Node.js. ([#471](https://github.com/40oleg/nona/issues/471))
- **`fs.readFileSync(0)`, `fs.writeFileSync(1, …)` and `fs.appendFileSync` accept the descriptors 0, 1 and 2.** `readFileSync(0, 'utf8')` reads all of stdin until EOF and the write functions write all bytes to stdout or stderr, on every target (Windows uses `GetStdHandle`; a broken pipe is the end of input). Invalid path, data or descriptor types now throw errors with `code: 'ERR_INVALID_ARG_TYPE'`. ([#473](https://github.com/40oleg/nona/issues/473))

## v0.26.0 — 2026-10-23

### Fixes

- **`assert.deepEqual` has cycle detection and treats `NaN` as equal to `NaN`.** The loose comparison had no cycle tracking and used `==` for primitives, so circular structures caused a `RangeError` stack overflow and `NaN` never compared equal to `NaN`; now it tracks visited pairs like strict deepEqual and treats `NaN` as equal, matching Node.js behavior ([#468](https://github.com/40oleg/nona/issues/468)).
- **`fs.readdirSync`, `readdir` and `fs.promises.readdir` honour `recursive: true`.** They listed only the top-level entries. They now list all descendants like Node.js (relative names such as `sub/deep/c`; with `withFileTypes`, `Dirent.parentPath` is the containing directory) and do not follow symbolic links to directories. ([#464](https://github.com/40oleg/nona/issues/464))
- **`console.log`, `info`, `debug`, `warn` and `error` print symbol arguments.** They converted arguments with ToString, which throws a `TypeError` for symbols; symbols are now printed as `Symbol(description)`, like `String(symbol)`. ([#463](https://github.com/40oleg/nona/issues/463))
- **`JSON.parse` errors say what was found and where.** Invalid JSON threw `SyntaxError: Invalid operation`; the message is now `Unexpected token 'c' in JSON at position N` (the code unit at the position V8 reports), `Unexpected end of JSON input`, or `Unexpected non-whitespace character after JSON at position N`. The wording differs from V8's for some errors (V8 also says, for example, `Bad escaped character` or `Unterminated string`). ([#465](https://github.com/40oleg/nona/issues/465))

### Performance

- **Number-to-string conversion of doubles uses Schubfach.** `rt.formatNumber` (`String(x)`, template literals, `+` concatenation, `JSON.stringify`) now gets the shortest round-trip digits of every finite double that is not an integer below 2^53 from Schubfach, with a 128-bit power-of-ten table and fixed-size integer arithmetic. Before, only values with at most 6 fraction digits had a fast path; the others built the exact decimal as a big integer and checked candidate digit strings by parsing them, 1–3 µs per number. Output is unchanged (checked against Node.js for 300,000 random bit patterns, every power of two and every power of ten with its neighbours). The repro of the issue on Windows x64, 100,000 conversions each: `i * 1.1` 127 → 6 ms, `Math.random()` 261 → 8 ms, `JSON.stringify` of 100,000 such doubles 132 → 7 ms. ([#467](https://github.com/40oleg/nona/issues/467))
- **Decimal strings with large exponents convert about 300x faster.** `Number()`, `parseFloat`, `JSON.parse` and the other string-to-number conversions avoided big integers only for decimal exponents in [-22, 22]; values like `1.2345e300` or `6.02e-23` took about 30 us each. A decimal with up to 19 significant digits and any exponent now takes an Eisel-Lemire fast path with a 128-bit table of powers of ten, still correctly rounded; exact ties, subnormal results, overflow and longer inputs keep the exact path. ([#466](https://github.com/40oleg/nona/issues/466))

## v0.25.0 — 2026-10-23

### Fixes

- **`assert.deepStrictEqual` and `util.isDeepStrictEqual` match Map keys deeply.** Maps keyed by structurally equal objects or arrays were reported as different because keys were looked up by identity; a key missing by identity is now matched against the other Map's unused keys, with a deeply equal value, like Set members (#459).
- **`Math.sin`, `Math.cos` and `Math.tan` reduce large arguments exactly on x64.** In the tests (fixed values near multiples of pi/2, up to 1e300, and seeded random arguments) they are within one ulp of Node.js on x64. On x64 the x87 `fsin`/`fcos`/`fptan` instructions reduce with a 66-bit approximation of pi, so `Math.sin(Math.PI)` and `Math.tan(Math.PI / 2)` were wrong from the fifth digit and `Math.sin(2 ** 62)` by 0.6%. Arguments above pi/4 are now reduced exactly first: Cody-Waite in 64-bit extended precision below 2^20·pi/2, and above it the Payne-Hanek `rt.trigReduce`, which now returns a double-double remainder from the first significant fraction bit This remainder should also make the ARM64 software routines more precise near multiples of pi/2. That has not been checked on ARM64 hardware yet, and the software `Math.tan` there can still be 2 ulps off. ([#454](https://github.com/40oleg/nona/issues/454))
- **`assert.throws` and `assert.rejects` throw an `AssertionError` when the error does not match.** They rethrew the original error when the expected class, RegExp, validation object or validation function did not match. They now throw an `AssertionError` (`code: "ERR_ASSERTION"`, `actual` the thrown error, `expected`, `operator`) with Node.js's message for the class, RegExp and validation function cases (the object case uses a simplified diff); a validation function that throws still propagates its own error. ([#458](https://github.com/40oleg/nona/issues/458))
- **`assert.strict` and `node:assert/strict` use strict equality.** They were the same object as the legacy `assert`, so `equal`, `deepEqual`, `notEqual` and `notDeepEqual` stayed loose. `assert.strict` is now a separate callable that maps them to `strictEqual`, `deepStrictEqual`, `notStrictEqual` and `notDeepStrictEqual`, with `strict.strict === strict`, as in Node.js. ([#457](https://github.com/40oleg/nona/issues/457))

### Performance

- **`Array.prototype.unshift` moves the elements of a dense array in one block move.** It moved every element with a generic `HasProperty`/`Get`/`Set` loop (20,000 unshifts took about 3 s); it now uses the `shift`/`splice` dense path and falls back to the generic loop for holes, array-likes, proxies and arrays with indexed setters on the prototype chain. ([#462](https://github.com/40oleg/nona/issues/462))

## v0.24.0 — 2026-10-22

### Fixes

- **`Math.cbrt` is correctly rounded and matches Node.js bit for bit.** It computed `exp(log(|x|) / 3)`, which lost several ulps, so perfect cubes were inexact (`Math.cbrt(27)` was `3.0000000000000004`, `Math.cbrt(1000)` `9.999999999999998`). It is now a port of the fdlibm/FreeBSD `s_cbrt.c` algorithm that V8 uses: a bit-level estimate, a polynomial step and one Newton step in double precision, with only SSE2 and integer instructions, so the ARM64 runtime uses the same code. ([#461](https://github.com/40oleg/nona/issues/461))
- **`Math.sin`, `Math.cos` and `Math.tan` reduce large arguments exactly on x64.** In the tests (fixed values near multiples of pi/2, up to 1e300, and seeded random arguments) they are within one ulp of Node.js on x64. On x64 the x87 `fsin`/`fcos`/`fptan` instructions reduce with a 66-bit approximation of pi, so `Math.sin(Math.PI)` and `Math.tan(Math.PI / 2)` were wrong from the fifth digit and `Math.sin(2 ** 62)` by 0.6%. Arguments above pi/4 are now reduced exactly first: Cody-Waite in 64-bit extended precision below 2^20·pi/2, and above it the Payne-Hanek `rt.trigReduce`, which now returns a double-double remainder from the first significant fraction bit This remainder should also make the ARM64 software routines more precise near multiples of pi/2. That has not been checked on ARM64 hardware yet, and the software `Math.tan` there can still be 2 ulps off. ([#518](https://github.com/40oleg/nona/issues/518), [#454](https://github.com/40oleg/nona/issues/454))
- **`assert.deepEqual` and `assert.notDeepEqual` compare Maps, Sets, Dates, RegExps, boxed primitives, typed arrays, ArrayBuffers and Errors.** The loose comparison only looked at own enumerable keys, so any two Maps, Sets, Dates or RegExps were equal. It now follows Node.js's loose comparison: Set elements and Map entries are matched loosely (`new Map([[1, "1"]])` equals `new Map([[1, 1]])`), Dates compare their time, RegExps their source, flags and `lastIndex`, and circular structures terminate. ([#520](https://github.com/40oleg/nona/issues/520))
- **A hashbang line (`#!`) is accepted at the start of a script or an ES module.** The lexer treats `#!` up to the first line terminator as a comment (ES2023 Hashbang Grammar) only at offset 0 of the source text; `#` elsewhere is still rejected with `E_LEX`, and later diagnostics keep their positions. ([#519](https://github.com/40oleg/nona/issues/519))
- **`assert.deepStrictEqual` and `util.isDeepStrictEqual` match Map keys deeply.** Maps keyed by structurally equal objects or arrays were reported as different because keys were looked up by identity; a key missing by identity is now matched against the other Map's unused keys, with a deeply equal value, like Set members (#459).

- **`assert.deepStrictEqual` and `util.isDeepStrictEqual` compare `ArrayBuffer` and `SharedArrayBuffer` contents.** Any two buffers used to be equal; now the length and bytes must match, and an `ArrayBuffer` never equals a `SharedArrayBuffer`. ([#460](https://github.com/40oleg/nona/issues/460))

### Performance

- **`TypedArray.prototype.sort` and `toSorted` are O(n log n).** They used the quadratic native insertion sort (100,000 elements took about 100 s); they now use a stable merge sort in the runtime prelude, with the same -0/+0 and NaN order. ([#517](https://github.com/40oleg/nona/issues/517))
- **HTTP server: at least 2x the throughput of Node.js.** Part of [#403](https://github.com/40oleg/nona/issues/403). A field-string cache (a two-way set-associative table of the last field seen per exact-case name, whose strings an array of the module keeps alive) lets `__nonaNetHeadLines` reuse the name and value strings of a field whose bytes are the same as on a recent request instead of making two strings per field, and remembers per position the lower-case name, so `__nonaNetLowerNames` neither hashes nor folds a known name; `IncomingMessage.headers` for a request with the same field names as a recent one is built natively in one call with the remembered shape (an ordinary `Object.prototype` object; a setter or read-only property added to `Object.prototype` invalidates the record, and a name inherited from it, `set-cookie` arrays and repeated names keep the JavaScript path); the request parser scans header values and `setHeader` validates values eight bytes at a time, and a value already validated for the same name is not checked again; `setHeader` finds a new name by a bit per key and stores into a preallocated field array, each name keeps its last composed line, and `end()` reuses the last response head (and its bytes) when the status line, field lines, Date, Connection and length lines are the same strings. Request bodies: sockets read into one 64 KiB arena shared by all of them, and a server body chunk of 8 KiB or more (fixed-length or chunked) is a view of the bytes read instead of a copy; later reads go after the bytes such views cover, into a fresh arena once less than 4 KiB is left, and bytes kept in a connection's pending buffer are always copied; a read that fills the buffer is repeated in a microtask without waiting for the next readiness event; a chunk for a flowing request is emitted without the stream's `push`, and the `close` that follows a request's `end` runs in the same batch of deferred stream calls, without a destroy callback. Instructions per request under QEMU (`bench/http/profile.sh`, Linux x64, against `main` before the change): `headers` 83.3k → 55.3k, `hello` 36.1k → 32.9k, `json` 48.0k → 44.8k, `close` 79.8k → 76.9k, `upload16k` 90.2k → 70.8k (of which 12.3k are two collections in 500 requests: the body bytes allocated per request set how often the collector runs), `big64k` 102.8k → 99.9k. `scripts/profile-runtime.mjs` also counts the blocks of a QEMU that prints one line per instruction (it counted one instruction per block, so earlier per-request counts made with such a QEMU are too low). An assignment that adds a property (constructors, `this.x = ...` on a fresh object) now completes in `rt.icSet` when the site's transition entry matches: the same checks as `rt.setPropertyCached` (shape epoch, prototype, an extensible receiver that is not a cached prototype, a free inline slot) without its frame; out-of-line slots still take the full path. Per HTTP request this replaces about 30 of the 42–45 `rt.setPropertyCached` calls: `hello` 32.8k → 31.5k, `json` 45.2k → 43.7k, `headers` 55.3k → 53.8k, `close` 76.9k → 74.1k, `upload16k` 71.2k → 69.9k, `big64k` 100.1k → 99.0k instructions. `rt.icGet` and `rt.icSet` also read and write an own property kept out of line (an object with more fields than its inline slots, such as a server or a request): about 35 reads and 11 writes per request that went through `rt.getPropertyCached` and `rt.setPropertyCached` now hit, and `rt.strictEquals` is a stub without a frame that tests objects and strings first: `hello` 31.5k → 30.3k, `json` 43.7k → 42.0k, `headers` 53.8k → 51.9k, `close` 74.1k → 73.2k, `upload16k` 69.9k → 67.6k, `big64k` 99.0k → 97.2k instructions. Not yet at 2× Node.js 22: `bench/http/run.sh` (load.c, WSL2 on a shared 16-CPU machine, 3 runs of 2 s) gives ×1.4–1.7 for hello, json, headers and close, ×1.6–1.8 for big64k and ×1.15 for upload16k, whose remaining cost is spread over property reads that hit (`rt.icGet`, 144–257 calls per request at about 30 instructions), calls (`rt.invoke`, 20–60 per request), and the collections that 16 KiB of body per request bring (about 12k instructions per request). ([#524](https://github.com/40oleg/nona/issues/524))

## v0.23.0 — 2026-10-22

### Performance report

- **Performance report v0.18.0: Nona against Node.js, Deno and Bun with standard suites.** `PERFORMANCE.md` has a new dated section measured on Linux x64 with the 14 [Are-We-Fast-Yet](https://github.com/smarr/are-we-fast-yet) benchmarks (all compile and verify; steady state ×13 slower than Node.js, geometric mean), nine Benchmarks Game programs (×11), real programs (acorn, marked, lodash, Prettier, the `log-scan` case of #387–#389, a 20 MB JSON file; ×11), the micro-benchmarks (×2.1–×4.5 per category), start-up and memory (×0.1: hello world in 1.3 ms and 1 MB), HTTP throughput, Node's JIT warm-up curve against Nona's flat profile, instruction counts and profiles, with a survey of how engines and AOT compilers are compared and an analysis of the causes. `node bench/report.mjs` regenerates every table (`bench/awfy/fetch.mjs` and `bench/real/fetch.mjs` fetch the pinned third-party sources). ([#392](https://github.com/40oleg/nona/issues/392))

### Fixes

- **`fs.rmSync(path, {recursive: true})` no longer fails on Linux and macOS when `path` ends in `..`.** Removing the children of `a/b/..` removes `b`, after which the path no longer resolves and the final `rmdir` reported `ENOENT`; like Node.js, the removal now treats the directory as already gone. This made the filesystem suite of `native-platforms` fail on main. ([#449](https://github.com/40oleg/nona/issues/449))

## v0.22.0 — 2026-10-21

### Performance

- **`node:fs` no longer links the public path module.** The filesystem module resolves, joins and splits paths with the new internal module `nona:internal/path-core`, which names no RegExp, `\p{…}`, normalization or Annex B method; `node:path` builds its public API on the same core. A program that only uses `existsSync` or `readFileSync`/`writeFileSync` no longer links path globbing, the RegExp engine, the Unicode property and normalization tables or Annex B: on win32-x64 it shrinks from 5,016,576 to 2,340,864 bytes, on linux-x64 from 4,919,296 to 2,256,896. `node:path` and `node:fs` behave as before; programs that import `node:path` still link what it needs. ([#439](https://github.com/40oleg/nona/issues/439), [report](docs/fs-path-dependencies.md))
- **Built-in module exports are pruned by reachability.** A named import or re-export of a built-in module (`import { existsSync } from "node:fs"`) keeps only the top-level declarations of the module that it reaches (a fixpoint over the built-in graph; effectful statements are kept), and the lexical usage that selects optional runtime parts is collected from the kept code. `existsSync` alone builds to 1,808,896 bytes on win32-x64 (`--print-link`, compiler 4aafd672) instead of 5,017,088 on v0.21.0 and no longer links `regexp`, the Unicode tables, `timers` or `annexB`; `readFileSync`+`writeFileSync`+`statSync` 1,946,112 instead of 5,021,184. Namespace and default imports, `export *`, `import()`, `require` and `process.getBuiltinModule` keep the module whole. `NONA_NO_BUILTIN_PRUNING=1` disables the pass. Fixtures: `bench/size/` and `bench/size-builtin.mjs`; design, retained map and limits: [docs/builtin-module-pruning.md](docs/builtin-module-pruning.md). ([#440](https://github.com/40oleg/nona/issues/440))
- **Register-resident Numbers and int32 loop counters.** Inside a counted loop, a proven-Number accumulator lives in an XMM register and a loop counter that provably stays in int32 range (`i < n; i++`, bounds checked once on loop entry) in a general register, so `s = s + t[i & 1023]` no longer loads and compares tags, stores a 16-byte temporary or converts the counter to and from a double. Values are written back as boxed Numbers before calls, safepoints, throws and loop exits; NaN, the infinities and -0 are unchanged (no fast-math), and a loop whose counter may leave int32 range runs the unchanged code. Same host (WSL2, i7-13620H), 11 runs, N = 10M: `f64_add_chain` 128 → 42.0 ms (x3.05; C++ -O3 5.5 ms), `f64_mul_chain` 126 → 58.8 ms, `f64_add_x4` 59.7 → 38.3 ms, `loop_control` 266 → 104 ms (x2.56), `u32_add_chain` 247 → 138 ms, `f64_array_*` 55–59 → 34–36 ms; all beyond the IQR, no neighbour slower. The `arith` executable grows by 80 KiB (+1.8%). See [docs/perf-cpp-gaps.md](docs/perf-cpp-gaps.md#register-resident-numbers-and-int32-counters-424). ([#424](https://github.com/40oleg/nona/issues/424))
- **Optional runtime parts are selected from the resolved AST, not from tokens ([#438](https://github.com/40oleg/nona/issues/438)).** The lexical rule of #182 linked a part for any identifier, property name or string that matched a built-in name. `recordProgramUsage` (`src/frontend/link-usage.ts`) now walks the AST with its scopes: a free identifier, a property name and a string in a key position (`s["normalize"]`, `"x" in o`, reflection keys, module specifiers) select; local bindings and ordinary strings do not. A string with a `\p{…}` escape links the Unicode tables only together with the RegExp engine. If a program reads properties with keys that cannot be known, every string that exactly equals a trigger counts too, `with` and sloppy direct `eval` stay conservative, and the enumerating names still link every prelude. `--link`, `--full-runtime` and `--print-link` are unchanged. On win32-x64, `console.log("normalize")` goes from 1,954,816 to 1,296,384 bytes, `console.log("\\p{L}")` from 2,985,984 to 1,296,384, and `console.log("link")` from 1,357,824 to 1,296,384 (the Annex B part is no longer selected by `link`, `bold` or `small` locals). Limitations: built-in module code still counts, keys built at run time still need `--link`, and a property name selects whatever the receiver type. See [docs/runtime-linking.md](docs/runtime-linking.md).

### Fixed

- **`bitwise-int64` no longer times out on the arm64 suites.** The full 37 x 37 value matrix allocates thousands of results and long joined strings, and GC stress collects on every allocation, so it took more than 180 s on arm64 (the spawn timeout). It now runs without GC stress, and a reduced matrix covering every operator and edge class stays under GC stress. Test-only change. ([#441](https://github.com/40oleg/nona/issues/441))

## v0.21.0 — 2026-10-20

### Performance

- **Integer fast path for number-to-string conversion.** `rt.formatNumber`, which `String(x)`, `x.toString()`, template literals, `+` concatenation and property keys use, now converts integral Numbers with |x| < 2^53 (and -0, as `"0"`) as integers. It counts the digits first, allocates the exact-length string once, and writes the digits right to left two at a time from a digit-pair table, dividing by 100 with a reciprocal multiply. Before, only 0..2^32-1 had an integer path: it divided by 10 once per digit and copied the digits through a buffer. Negative integers and integers of 2^32 and above went through the scaled decimal loop. Output is unchanged. On Windows x64, 3M conversions of 12-digit integers take 100 ms instead of 148 ms, and 3M negative integers 78 ms instead of 103 ms. ([#427](https://github.com/40oleg/nona/issues/427))
- **Scalar replacement of non-escaping object and array literals.** An object literal with static keys or an array literal that is only read through constant own keys or indices (and `length`) no longer allocates: its properties become slots. `function getArea(w, h) { const r = { width: w, height: h }; return r.width * r.height; }` contains no `newObject`, and `sumPair` with `[a, b]` no array allocation. A literal that is passed, returned, stored, captured, compared, iterated, spread or `delete`d, whose missing key or index would read the prototype chain, or that lives in a function with direct `eval`, `with` or a mapped `arguments` object, keeps its allocation. Sinking the allocation of an escaping literal to the path that uses it stays a follow-up. ([#236](https://github.com/40oleg/nona/issues/236))
- **ToInt32/ToUint32 are inline for integral operands in the int64 range.** `& | ^ << >> >>>` no longer call the runtime when an operand is an integral Number outside int32 (for example a `>>> 0` accumulator that crossed 2^31); fractions, NaN, infinities, |x| >= 2^63 and non-Numbers still take the runtime path with the same results. Against the same host's baseline (`bench/cpp`, 10^7 iterations): `u32_add_chain` 439 ms to 202 ms (x2.17; C++ -O3 2.7 ms), `u32_add_x4` 415 ms to 99 ms (x4.19), `loop_control` 450 ms to 233 ms (x1.93) and the `str_scan_*` kernels x1.5-1.8. ([#402](https://github.com/40oleg/nona/issues/402), [report](docs/perf-cpp-gaps.md))
- **`Number(string)` has an exact fast path.** `rt.parseNumber` converts decimal strings with at most 19 significant digits, `m <= 2^53` and an exponent of at most 22 in magnitude with one IEEE multiply or divide (Clinger's fast path, correctly rounded, -0 preserved); every other input takes the previous big-integer path. `str_parse_int_short` (`Number(s)` of a short integer string, 10^7 conversions) drops from 8632 ms to 407 ms (x21.2; about 41 ns per conversion, C++ `from_chars` 15 ns), and `parseFloat` benefits too. ([#402](https://github.com/40oleg/nona/issues/402), [report](docs/perf-cpp-gaps.md))
- **Inline `Math.imul`.** A `Math.imul(a, b)` call reads `Math.imul` as before, then checks at run time that the callee is the intrinsic %Math.imul% and both arguments are Numbers; ToInt32 of each operand and the 32-bit product are then computed inline instead of calling the builtin and `rt.toInt32` twice. NaN, the infinities, operands of magnitude 2^63 and above, non-Numbers (strings, objects with `valueOf`, BigInt and Symbol errors) and a replaced, deleted or shadowed `Math.imul` or `Math` keep the call. ([#426](https://github.com/40oleg/nona/issues/426))
- **Inline typed array elements.** An `a[i]` read or `a[i] = x` write in program code whose key `i` is a proven Number (a counted loop variable, for one) tests inline for a typed array over a fixed-length, attached buffer and an in-range integer index, and then accesses a `Float64Array` element in place (`Int32Array`/`Uint8Array` reads and 8- and 32-bit integer writes on a short out-of-line path) instead of calling the element stub. Other receivers and values, resizable buffers, BigInt and clamped elements keep the stub. The three 10M-element loops of `bench/13_typed.js` take about 218 ms instead of 275 ms on Windows x64; executables grow by about 1.5 KB. Counted loops `for (let i = start; i < bound; i++)` whose body cannot run user code (no calls, no property access other than elements and `length` of the arrays, no allocation) are versioned: a guard on entry checks once that the arrays are typed arrays over fixed-length, attached, non-shared buffers with the intrinsic `length`, that `start` is an integer >= 0 and `bound` at most every length, and then runs a copy of the loop whose element accesses have no receiver or bounds tests; otherwise the original loop runs. Measured on Windows x64 (shared machine, median of 3, scale 1): `bench/13_typed.js` 223 ms -> 142 ms, `bench/05_array.js` unchanged; `01_hello` unchanged at 1 166 336 bytes, `05_array` and `13_typed` +4 KB; the pass takes about 60 ms of the ~10 s compile of a 900 KB program. See [docs/object-model.md](docs/object-model.md#typed-array-loops). ([#240](https://github.com/40oleg/nona/issues/240))
- **Object literals with known keys and small array literals are written in one pass.** Their values are evaluated first; a resolved literal site then allocates its object with a constant cell size and the generated code writes the header, the values and the spare slots at once, without `rt.newLiteralObject`, the slot-clearing loop or per-key stores. Array literals of up to eight elements are built the same way. The short-lived object benchmark (`bench/09_gc.js`) drops from 488 ms to about 407 ms (x4.8 of Node.js; x3.1 at `--scale 0.1`); generational collection remains the long-term item. ([#48](https://github.com/40oleg/nona/issues/48))
- **Native promises.** A promise is now a native object kind whose state, value and pending reactions live in the object instead of a WeakMap record. A `.then` allocates one object that is both the derived promise and its reaction. For a plain `%Promise%` receiver, `then`, settling and the job runner are native: handlers are called directly and a primitive result or a thrown error settles the derived promise without running prelude code. Thenables, subclass and foreign capabilities, `queueMicrotask` jobs and `async_hooks` context tracking still go through the Promise prelude. The 100 000-reaction chain of `bench/10_async.js` (`--scale 0.1`) takes 39 ms instead of 146 ms on Windows x64 (Node.js 22: 14 ms), about 0.4 µs per reaction; 100 000 sequential `await`s of a primitive take 32 ms instead of 38 ms (Node.js: 7 ms). ([#44](https://github.com/40oleg/nona/issues/44))
- **Inline `charCodeAt`/`charAt` on primitive strings ([#425](https://github.com/40oleg/nona/issues/425)).** A member call `s.charCodeAt(i)` or `s.charAt(i)` with at most one argument checks inline that the callee is still the intrinsic `String.prototype.charCodeAt`/`charAt`, that the receiver is a primitive string and that the position is missing or a Number, then reads the code unit in place instead of going through the property lookup, the generic call and a builtin frame. Fractions, NaN, -0, negative and out-of-range positions keep the exact semantics; String objects, other receivers, replaced methods and non-Number positions take the unchanged call. Same host (WSL2, i7-13620H), 11 runs, N = 10M: `str_scan_ascii_medium` 4415 → 3054 ms (x1.45, x594 → x445 of C++), `str_scan_ascii_short` 7084 → 5127 ms, `str_scan_bmp_large` 4113 → 3419 ms, `str_scan_astral_large` 4303 → 3410 ms; all beyond the IQR, checksums equal. The scan kernels are still x256–x520 slower than vectorized C++. Raw results: `bench/cpp/results/2026-10-20-strings-{before,after}-425-linux-wsl2.json`. Executables grow by 4–8 KiB.
- **Direct calls to captured function declarations.** A helper declared in an IIFE, a module wrapper or an enclosing function is read from a cell by the functions that use it, so calls to it went through `rt.invoke`'s general dispatch. The binder now marks a local that only its one plain function declaration writes (no assignment anywhere, no `var` redeclaration or for-in/of `var` head, no duplicate declaration, no Annex B block function, no `with` or sloppy `eval` var environment that could answer for the name); its cell reads carry the declaration's code label (`readCell.function`) and calls through them are direct, with the same run-time check of the callee as for globals. Each direct call keeps a generic fallback next to its guarded path, so executables grow by 2.4% to 6% (hello 1.17 to 1.19 MB), mostly from the runtime prelude's new direct calls. ([#239](https://github.com/40oleg/nona/issues/239))
- **Parameters start initialized in the dead-zone analysis.** The pass that removes redundant `let`/`const` dead-zone checks started every function with no slot initialized, so a `let s = init` copied from a parameter was checked on every read. A function whose parameters are plain identifiers (no defaults, no destructuring, no destructured rest) now starts with its parameter slots initialized; the others keep their checks, as their prologue puts every parameter in its dead zone. `callIndirect` of the C++ comparison kernels loses two of its three checks per iteration (the remaining one is the top-level `const MASK`); `f64_add_indirect` and `u32_add_indirect` stay within noise (177 → 178 ms and 552 → 532 ms, WSL2, 11 runs, overlapping IQRs). ([#428](https://github.com/40oleg/nona/issues/428))

- Cheaper direct calls and prologues for known callees. A function that reads neither `this` nor `new.target` (and creates no arrow that would) gets a lean prologue that does not copy them, and a direct call to it passes no receiver. A direct call that passes exactly the callee's parameter count enters at a second entry with the prologue inline (no stub call, no argument-count handling) when the frame is small. Arrows that do not read their lexical `this` are now called directly too. `bench/14_calls.js` (scale 0.1, Windows x64, median of 3): direct calls `add(s, i)` 35.1 → 28.0 ms (Node.js: 4.1 ms); other rows unchanged within noise. The callee check (kind and code pointer) stays even where the binding cannot change: dropping it measured no gain. Results still go through the caller's result slot rather than registers: the slot is shared with `rt.invoke`, the call stubs and the tail-call marker, so a register convention would not stay contained to direct calls ([#47](https://github.com/40oleg/nona/issues/47)).

- Method call sites. `object.name(...)` reads the method through a record with four (shape, prototype) entries, so a site that calls one method over several classes no longer looks the key up in the receiver's shape on every call, and a plain function callee's code is called directly (no call-site stub, no `rt.invoke`); bound functions, proxies, generators, async functions, arrows, class constructors and primitive receivers of sloppy code take the general path. Only method call sites have the larger record. `bench/15_classes.js` (scale 0.1, Windows x64, median of 3): inherited method `sq.scaled()` 18.6 → 16.4 ms, polymorphic `shapes[i % 3].scaled()` 27.2 → 18.9 ms (Node.js: 2.9 and 3.7 ms); `bench/real` acorn and marked unchanged within noise. `i % n` already had an int32 fast path (#238) ([#47](https://github.com/40oleg/nona/issues/47)).

- Fast `f.call(thisArg, ...args)` and `f.apply(thisArg, list)` sites. When the callee is %Function.prototype.call% / %Function.prototype.apply% (checked by identity) and `f` a function object, `f` is called without the builtin: a plain function's code directly with the receiver handled as in direct calls, anything else through `rt.invoke`. `apply` copies a dense array of up to 16 elements, or takes no arguments for `null`/`undefined`, without generic iteration, and an array literal used only as the list (`f.apply(t, [a, b])`) is not created at all; holes, array-likes, `arguments` objects, longer arrays and overwritten `call`/`apply` take the general path. Function objects now start with a complete key filter (every property node linked onto them sets its key's bit), so the `call`/`apply` read misses the function's own properties at once instead of scanning them. `bench/14_calls.js` (scale 0.1, Windows x64, median of 3): `call`/`apply` 99.4 → 9.8 ms (Node.js: 7.8 ms, ×1.3). Final ratios to Node.js for #47: `call`/`apply` ×1.3, closures ×3.7 (44.5 against 12.1 ms), `new` ×2.2 (20.7 against 9.2 ms), direct calls ×6.9 (28.5 against 4.2 ms), monomorphic methods ×6.3 (24.0 against 3.8 ms), polymorphic methods ×5.5 (24.0 against 4.4 ms). Not done: returning values in registers instead of the caller's result slot; direct and method calls stay above the ×3 target ([#47](https://github.com/40oleg/nona/issues/47)).

### Tests

- **The long handler-less promise chains are shorter under GC stress.** The test `handler-less reactions pass values and reasons through long chains` in `tests/promise-reactions.test.ts` builds three 1000-hop chains (about 6000 live promises) before any reaction runs. GC stress collects that whole heap on every allocation, so the program took 144 s on Windows x64 and hit the 180 s timeout on CI `main`. The runtime itself does no superlinear work: 100 000 hops run in about 7 s without GC stress. The test now runs the 1000-hop chains without GC stress and 200-hop chains under it (24 s); both are checked against Node.js. ([#418](https://github.com/40oleg/nona/issues/418))

### Documentation

- **Nona vs optimized C++ report.** [`docs/perf-cpp.md`](docs/perf-cpp.md) compares Nona with g++ 11 `-O3` on matched kernels in [`bench/cpp/`](bench/cpp/README.md): double and wrapping 32-bit addition and multiplication (inline, 10 million direct, indirect and closure calls), typed-array loops and UTF-16 string operations, with an assembly check against eliminated work, exact checksums, 11 alternating runs and raw samples in `bench/cpp/results/`. In WSL2 on an i7-13620H, 10 million double additions take 119 ms in Nona and 5.45 ms in C++ (x21.9), 10 million `add(a, b)` calls 183 ms vs 5.62 ms (x32.5); medium and large string search and comparison are at or ahead of `std::u16string`. `perf` profiles rank the causes (int32 coercion paths, frame-resident values, out-of-line typed-array access, call overhead, `charCodeAt` calls, number parsing) for [#402](https://github.com/40oleg/nona/issues/402). ([#401](https://github.com/40oleg/nona/issues/401))

- **`eval` and the dynamic `Function` constructors with run-time sources are a permanent, documented exception of the ES2020 contract.** Generated executables contain no interpreter, compiler or bundled frontend, so an embedded evaluator (options 1 and 2 of the issue) is rejected. The [contract](docs/es2020-contract.md) now specifies the exact behavior (`EvalError` and its messages, `typeof eval`, `eval.name`/`length`/`toString`, the source text of ahead-of-time dynamic functions, which forms are compiled at compile time and when `SyntaxError` is thrown); new assertions in `tests/eval-exception.test.ts` and `tests/dynamic-functions.test.ts` cover it. The remaining Test262 `eval-code` failures are intentional. ([#11](https://github.com/40oleg/nona/issues/11))

## v0.20.0 — 2026-10-19

### Host APIs

- **`node:child_process` on all eight targets.** `spawn`, `exec`, `execFile` and their synchronous variants now work on macOS (darwin-x64/arm64), BSD (freebsd-x64, openbsd-x64) and ARM64 (linux-arm64, win32-arm64) in addition to the previously supported Linux x64 and Windows x64. Unsupported targets continue to throw `ERR_NONA_UNSUPPORTED`. ([#328](https://github.com/40oleg/nona/issues/328))

### Documentation

- Add the v0.20.0 [completeness and readiness report](docs/completeness-audit.md): commit-pinned capability/API inventory, reproducible package probes and bounded Windows x64/WSL2 Linux x64 evidence, compiler/assurance analysis, versioned alternatives, risk register and prioritized roadmap. Publish the report on the documentation site with consistent translated entry points; record initial independent review, corrections and a dated later-release addendum while preserving the original audit baseline. Record the final independent re-review, exact reviewed artifact hashes and local PR handoff; reference the separate unmerged #392 performance proposal without duplicating benchmarks. ([#394](https://github.com/40oleg/nona/issues/394))

### Performance

- **HTTP server throughput** ([#403](https://github.com/40oleg/nona/issues/403), part): a keep-alive request of `bench/http/server.mjs` costs 32k instructions instead of 88k (json 37k instead of 94k, ten headers read and five set 75k instead of 185k, a connection per request 70k instead of 209k, a 16 KiB upload 68k instead of 158k net of the copy), which is ×1.3–1.7 Node.js 22's throughput on hello, json, headers, close and 64 KiB responses and ×0.9–1.2 on the 16 KiB upload (`wrk` and `load.c`, 32 and 256 connections, WSL2 on a 16-CPU machine; the 2026-10-19 measurement on a 2-vCPU cloud VM had given ×2–3, which the faster machine does not reproduce); the method and the tables are in `PERFORMANCE.md`. The changes: EventEmitter no longer writes a symbol-keyed field in its constructor (every socket, request and response became a dictionary object), cheaper `addListener`, `once` removal and `emit`, and `queueMicrotask` without a closure when async_hooks is not installed; inline caches check two shapes per read and write site and two transitions per write site (shared constructors and stream methods no longer miss), the cache stubs run without a frame, string concatenation skips ToPrimitive for two strings, and dictionary objects are indexed after eight properties; the event loop runs the exit checks only when it is idle and makes no per-callback allocations; `node:http` builds request and response objects as base classes, parses header strings, folds and interns header names and copies bodies natively (`__nonaNetHeadLines`, `__nonaNetLowerNames`, `__nonaNetSlice`), caches status, Content-Length, keep-alive and header lines, reads the clock once per poll for the `Date` header and keep-alive deadlines, sends the common response in one write without intermediate callbacks, and closes connections without an `epoll_ctl` before `close`. `bench/http/run.sh` measures every case with `load.c`, `wrk` or `autocannon` at several connection counts; `bench/http/profile.sh` counts instructions per request; `NONA_FN_NAMES=<file>` names compiled functions for profiles. A hello world executable keeps its size; the acorn benchmark's shrinks by 49 KB (smaller read cache records).
- `String.prototype.replaceAll` with a string pattern now counts the matches and builds the result with one allocation, reducing time on a 200 000-match case from 321 ms to 15 ms (Node.js: 34 ms). The benchmark case `bench/16_string_scan.js` covers this with large-text, many-matches operations. ([#387](https://github.com/40oleg/nona/issues/387))
- **Faster global RegExp `match`.** `String.prototype.match` with a global, genuine RegExp (not subclassed, no own `exec`, the builtin `RegExp.prototype.exec`) collects the matched strings in the engine in one call instead of one `exec` per match; a pattern of literal strings only finds each string with `indexOf`. For patterns whose alternatives are literal strings (`ERROR|WARN`), the engine now compares the second and the last code unit of the shortest literal at each candidate found by the first-unit scan ([#258](https://github.com/40oleg/nona/issues/258)) before a `startsWith` per literal, and a match attempt no longer allocates or clears its state, which also speeds up `exec`, `matchAll` and `replace`. On win32-x64, `log.match(/(?:ERROR|WARN) \[(?:auth|gateway)\]/g)` on an 11 MB log takes about 38 ms instead of 130 ms (Node.js 22: 11 ms). `matchAll`, `replace` and `split` with `g`, and a global `match` that the native matcher handles (for example with a capturing group, `/(?:ERROR|WARN) \[(\w+)\]/g`), still call `exec` per match. ([#389](https://github.com/40oleg/nona/issues/389))

### Runtime

- **JSON straight into UTF-8 bytes.** The native JSON serializer has a byte-output mode that writes UTF-8 into a growable byte buffer with the same walk as `JSON.stringify` (replacer, `toJSON`, indentation, cycle detection, property order, lone surrogates as `\uXXXX`). The new `nona:json` module exports `stringifyToBuffer(value, replacer, space)`, a `Buffer` byte-for-byte equal to `Buffer.from(JSON.stringify(...))`. `res.end(JSON.stringify(value))` and `res.write(...)` in `node:http` use it when `JSON.stringify` is the unmodified intrinsic, so a JSON response no longer builds a UTF-16 string, a finished string and a second UTF-8 copy. `JSON.stringify` itself is unchanged. ([#155](https://github.com/40oleg/nona/issues/155))
- Speed up `Array.prototype.sort` and `toSorted`: the default order sorts all-string arrays with direct `<` comparisons (no per-comparison `String()` call), converts other elements with `ToString` once each, skips merging runs that are already ordered, and calls a user comparator without a wrapper closure. 50 000 log lines: 215 ms to 32 ms on Windows x64 (Node.js 22: 29 ms); new `bench/18_sort.js`. ([#388](https://github.com/40oleg/nona/issues/388))

### Internals

- AGENTS.md: every issue and pull request has one type label and the milestone of its version; a closed issue carries the milestone of the release that ships it and no `blocked` label ([#396](https://github.com/40oleg/nona/issues/396)).

## v0.19.0 — 2026-10-18

### Runtime

- **ES2025 iterator helpers.** The global `Iterator`, `Iterator.from`, and `map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`, `every` and `find` on `Iterator.prototype`, with the wrapping and closing protocol of the spec. They are the optional `iteratorHelpers` prelude part, linked when a program names `Iterator`, `toArray`, `take`, `drop` or `flatMap`, otherwise with `--link iteratorHelpers` or `--full-runtime`; programs that do not use them do not grow. ([#322](https://github.com/40oleg/nona/issues/322))
- **`Array.fromAsync`** (ES2026) over async iterables, sync iterables (each value awaited) and array-likes, with the mapping function, `thisArg`, construction through `this` and closing of the iterator on errors. It is a separate prelude part linked only when a program names `fromAsync`. ([#323](https://github.com/40oleg/nona/issues/323))
- **Half-precision floats (ES2025).** `Float16Array`, `Math.f16round`, `DataView.prototype.getFloat16` and `setFloat16` ([#321](https://github.com/40oleg/nona/issues/321)). Conversion is a software round-to-nearest-even path on every target (no F16C fast path). The code is linked only when a program names one of them (`--link float16` for computed access), so other programs do not grow

### Documentation

- Examples, site samples, docs and the README import built-in modules with their `nona:` names (`nona:fs`, `nona:http`, …) instead of `node:`; `fs`, `node:fs` and `nona:fs` stay the same module, and modules without a `nona:` name (`path`, `crypto`, `os`, `url`, `util`) keep `node:` ([#391](https://github.com/40oleg/nona/issues/391)).

## v0.18.0 — 2026-10-18

### Language

- **ES2024: Resizable ArrayBuffer and SharedArrayBuffer.** `ArrayBuffer` constructor accepts `options.maxByteLength`, and instances have `resize`, `resizable`, `maxByteLength`, `transfer`, `transferToFixedLength` and `detached` properties; `SharedArrayBuffer` also supports `grow` and growable sizes; length-tracking typed arrays and DataViews re-check their source buffers in method calls; typed arrays that are not fixed-length cannot be made non-extensible. Test262: `built-ins/ArrayBuffer` 192/192, `built-ins/SharedArrayBuffer` 104/104, `built-ins/TypedArray` 1304/1453 and `built-ins/DataView` 506/506 (post-ES2020 API and eval-exception mismatches excluded). ([#315](https://github.com/40oleg/nona/issues/315))
- `Promise.try(fn, ...args)` (ES2025) calls `fn` and returns a promise for its result or its thrown error. ([#317](https://github.com/40oleg/nona/issues/317))
- **`RegExp.escape`** (ES2025, [#318](https://github.com/40oleg/nona/issues/318)). A small JavaScript prelude linked only when a program names `escape`; programs that do not use it do not grow

## v0.17.0 — 2026-10-18

Highlights: ES2023 TypedArray methods, ES2024 RegExp v flag, development improvements.

### Language

- ES2023 `%TypedArray%.prototype.toSorted`, `toReversed` and `with` ([#309](https://github.com/40oleg/nona/issues/309)). The result is a new array of the receiver's intrinsic type (no species), `with` throws `RangeError` for an index outside the current length after coercing the value. The code is part of the `es2021` prelude, linked when a program names `toSorted`, `toReversed` or `with`

### RegExp

- **The `v` flag (`unicodeSets`, ES2024).** Set operations `--` and `&&`, nested classes, `q{...}` string literals, properties of strings (`p{RGI_Emoji}` and six more) and the stricter syntax of the flag, plus the `RegExp.prototype.unicodeSets` getter. The v-mode matcher is linked only for programs that use the flag, and the emoji data only when a property of strings is named (link part `unicodeStringProperties`, for `--link`). Test262 `regexp-v-flag`: 185/187. ([#314](https://github.com/40oleg/nona/issues/314))

### Development

- On a self-hosted runner the CI test scripts run 3 test files at once instead of one per hardware thread, which exhausted the memory of a 32-thread machine; `NONA_TEST_CONCURRENCY` sets the number. ([#380](https://github.com/40oleg/nona/issues/380))
- On pull requests, CI runs most test files and the program corpus without GC stress (`NONA_GC_STRESS=off`); the files of `tests/gc-stress.json` and every run on `main` keep it, and the `gc-stress` label restores it for a pull request. ([#372](https://github.com/40oleg/nona/issues/372))
- On pull requests, the Test262 directory jobs of `check` run only when the pull request changes the compiler or runtime (or has `full-ci`). ([#371](https://github.com/40oleg/nona/issues/371))
- CI runs the Windows tests of `check` in four parallel shards balanced by `tests/timings.json`, without the program corpus (the `program corpus` workflow runs it), and builds once per job. ([#370](https://github.com/40oleg/nona/issues/370))
- CI cancels the unfinished runs of a pull request when it is merged or closed. ([#373](https://github.com/40oleg/nona/issues/373))

## v0.16.0 — 2026-10-17

Highlights: FFI to shared libraries on Linux and macOS, `WeakRef` and `FinalizationRegistry`, RegExp match indices, ES2023 change-by-copy array methods.

### Language

- **ES2023 change-by-copy methods.** `Array.prototype.toSorted`, `toReversed`, `toSpliced` and `with` return a new array and leave the receiver unchanged; `toSorted` sorts with the built-in stable `sort`. Their `Symbol.unscopables` entries are added too. The methods are a prelude part linked only when a source names one of them. The Test262 directories `built-ins/Array/prototype/{toSorted,toReversed,toSpliced,with}` and `Symbol.unscopables/change-array-by-copy.js` pass (94/94). ([#308](https://github.com/40oleg/nona/issues/308))
- **Top-level `await` in ES modules (ES2022).** A module with `await` at its top level is evaluated as an async module (`[[AsyncEvaluation]]`, order of its dependents, cycles, rejection propagation), `import()` waits for it, and an entry that never settles exits with code 13. Scripts and CommonJS files still reject it; `require()` of a graph with top-level `await` throws `ERR_REQUIRE_ASYNC_MODULE`. The runtime part is linked only into programs that use it. Test262 `language/module-code/top-level-await` passes 244 of 251; the remaining failures need `Promise.withResolvers` (ES2024) or are runtime-negative tests. ([#306](https://github.com/40oleg/nona/issues/306))

### Runtime

- **Half-precision floats (ES2025).** `Float16Array`, `Math.f16round`, `DataView.prototype.getFloat16` and `setFloat16` ([#321](https://github.com/40oleg/nona/issues/321)). Conversion is a software round-to-nearest-even path on every target (no F16C fast path). The code is linked only when a program names one of them (`--link float16` for computed access), so other programs do not grow
- **`Object.groupBy` and `Map.groupBy`** (ES2024) over any iterable, with the spec's property-key coercion (`Object.groupBy` returns a null-prototype object). They live in the `es2021` prelude, linked when a program names `groupBy`. ([#311](https://github.com/40oleg/nona/issues/311))
- `WeakRef` with `deref()` ([#304](https://github.com/40oleg/nona/issues/304)). A target reachable only through WeakRefs is collected; `deref()` and the constructor keep the target alive until the end of the current job (KeepDuringJob, cleared around every microtask checkpoint). The runtime part is linked only when a program names `WeakRef`, so other programs do not grow. `built-ins/WeakRef` passes 26/26 in Test262; `FinalizationRegistry` is still not supported. Symbols are rejected as targets.
- `FinalizationRegistry` with `register`/`unregister` ([#305](https://github.com/40oleg/nona/issues/305)). Cleanup callbacks run as a host job from the event loop after a collection is seen at a checkpoint, never inside the collector, and pending cleanup does not keep the process alive. The runtime part is linked only when a program names `FinalizationRegistry`. `built-ins/FinalizationRegistry` passes 45/47 in Test262; the two failures need symbols as targets or tokens, which are rejected.
- RegExp match indices (ES2022): the `d` flag in literals and the `RegExp` constructor, `RegExp.prototype.hasIndices`, and the `indices` array (with `groups`) of `exec`, `match` and `matchAll` results. A `d` regexp runs in the RegExp VM. Test262 `built-ins/RegExp/match-indices` and `built-ins/RegExp/prototype/hasIndices` pass completely. ([#307](https://github.com/40oleg/nona/issues/307))

### Host APIs

- `node:child_process` (`child_process`, `nona:child_process`): `spawn`, `exec`, `execFile`, `spawnSync`, `execSync`, `execFileSync` and `ChildProcess` with `pipe`/`inherit`/`ignore` stdio as `stream` streams on the event loop, `cwd`, `env`, `shell`, `timeout`, `kill` and the `spawn`/`exit`/`close`/`error` events. Windows uses `CreateProcessW` with pipes and `cmd.exe /d /s /c`; Linux uses `fork`/`execve`, `pipe2` and `pidfd`/`wait4` through raw system calls. `fork()`/IPC are not supported, and macOS, BSD and arm64 targets throw `ERR_NONA_UNSUPPORTED` ([#328](https://github.com/40oleg/nona/issues/328)). ([#303](https://github.com/40oleg/nona/issues/303))
- **FFI on Linux and macOS.** `define` from `nona:ffi` calls shared library functions on linux-x64, linux-arm64, darwin-x64 and darwin-arm64: `define("libc.so.6", "strlen", "u64(str)")`, `define("/usr/lib/libSystem.B.dylib", "getpid", "i32()")`, any soname, path, dylib or framework binary. A Linux program that declares a library function becomes a dynamically linked executable (`PT_INTERP`, `DT_NEEDED`, `GLOB_DAT` relocations bound at start); a macOS program loads each library with `LC_LOAD_DYLIB` and binds the symbols through dyld. Programs without library declarations are byte-identical to before (static, libc-free on Linux; kernel startup on Intel macOS). The library argument may also be an object literal keyed by OS (`{ win32: "ucrtbase.dll", linux: "libm.so.6", darwin: "/usr/lib/libSystem.B.dylib" }`); a target without a key, a DLL name on a POSIX target, a `.so`/`.dylib` name on Windows and any library on BSD are `E_FFI_TARGET`. Calls follow the SysV AMD64 and AAPCS64 conventions, with Apple's packed stack arguments on darwin-arm64, for all signature types and up to 32 parameters; `lastError()` returns `errno` after a POSIX library call. See [docs/ffi.md](docs/ffi.md). ([#364](https://github.com/40oleg/nona/issues/364))

## v0.15.0 — 2026-10-17

### Runtime

- **`Intl` for the `en` locale.** Nona's own `Intl` without ICU: `NumberFormat` (decimal, percent, currency, unit, compact, scientific and engineering notation, significant and fraction digits, rounding, `formatToParts`, `formatRange`), `DateTimeFormat` (`dateStyle`/`timeStyle` and component options, UTC and fixed offsets, `formatToParts`, `formatRange`), `Collator`, `PluralRules`, `getCanonicalLocales`, `supportedLocalesOf` and `supportedValuesOf`, and `Number`/`BigInt`/`Date.prototype.toLocale*String` and `String.prototype.localeCompare` delegating to them. Only `en` and `en-US` are available; other locales fall back to `en-US` and `resolvedOptions().locale` says so. The part is linked when a program names `Intl` or a `toLocale*`/`localeCompare` method. [docs/intl.md](docs/intl.md) lists the supported options, the limitations and the Test262 `intl402` results. ([#300](https://github.com/40oleg/nona/issues/300))
- `Error.captureStackTrace`, `Error.stackTraceLimit` and `Error.prepareStackTrace` (the V8 stack API that `depd`, `http-errors` and Express call at load time). Nona does not walk the stack, so `captureStackTrace` defines `stack` as the `name: message` header, or passes `prepareStackTrace` an array of placeholder CallSite objects with unknown locations. ([#298](https://github.com/40oleg/nona/issues/298))
- `EventEmitter` methods work on a target whose own `_events` is `undefined` (the emitter prototype's descriptors copied onto a function or object, as Express does) and when called with `.call` on a plain object: `_events` is created lazily like Node.js, and the max-listeners check no longer calls `getMaxListeners()` on the target. ([#298](https://github.com/40oleg/nona/issues/298))

### Host APIs

- **`zlib`** (`node:zlib`, `zlib`, `nona:zlib`): Nona's own DEFLATE codec with zlib and gzip framing, Adler-32 and CRC-32, and the synchronous, callback and stream APIs of Node.js (`deflateSync`, `gunzipSync`, `createGzip`, …, `crc32`, `constants`, error codes compatible with Node.js). Brotli is not provided. Compressed bytes are valid but not byte-identical to Node.js's zlib, and the `http` client does not decompress responses, as in Node.js. See [zlib](docs/host-apis.md#zlib). ([#302](https://github.com/40oleg/nona/issues/302))

## v0.14.0 — 2026-10-16

### Runtime

- `node:fs` gains `lstatSync`, `readlinkSync` (symbolic links, and junctions on Windows), `realpathSync.native`, `accessSync`, `rmSync`, a full `fs.Dirent` (all `is*()` methods, `parentPath`, `path`) for `readdirSync(path, {withFileTypes: true})`, the `Stats` device/FIFO/socket tests, Node.js callback forms of the common functions and `fs.promises`, also as the new `node:fs/promises` module (`fs/promises`, `nona:fs/promises`). Packages such as glob's path-scurry now compile. ([#297](https://github.com/40oleg/nona/issues/297))
- `EventEmitter.prototype.once` and `prependOnceListener` register their wrapper through `this.on` and `this.prependListener`, as in Node.js, so a subclass that overrides `on` (minipass starts data flow there) sees `once('data')` listeners. `for await` over a minipass stream and glob's `Glob` iterators and streams no longer hang. ([#297](https://github.com/40oleg/nona/issues/297))
- **ES2025 Set methods.** `Set.prototype.union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf` and `isDisjointFrom` accept set-like arguments (`size`, `has`, `keys`) as ES2025 defines them. The methods are a prelude part linked only when a program names one of them. ([#316](https://github.com/40oleg/nona/issues/316))
- `crypto.hkdf` and `crypto.hkdfSync` (HKDF, RFC 5869, with Node's argument checks and an `ArrayBuffer` result), and the internal module `nona:internal/tls-crypto` with the primitives of the coming TLS client: TLS 1.3 HKDF-Expand-Label, AES-128/256-GCM, ChaCha20-Poly1305, X25519, P-256/P-384 ECDH, ECDSA and RSA (PKCS#1 v1.5, PSS) signature verification and a DER reader, in JavaScript without external code. ([#301](https://github.com/40oleg/nona/issues/301))
- `node:tls` (also `tls`, `nona:tls`) on win32-x64 and linux-x64: a TLS 1.3 client (`tls.connect`, `TLSSocket`) with SNI, ALPN, HelloRetryRequest, KeyUpdate, the three TLS 1.3 cipher suites and ECDSA/RSA-PSS certificates, checked against the RFC 8448 handshake trace and Node.js servers. TLS 1.2 is not implemented (`ERR_SSL_UNSUPPORTED_PROTOCOL`). ([#301](https://github.com/40oleg/nona/issues/301))
- TLS certificate verification: X.509 chains are built and checked like Node.js/OpenSSL do (out-of-order chains, CA flags and path lengths, `serverAuth`, key usage, critical extensions, name constraints, RSA PKCS#1/PSS and ECDSA signatures, validity periods), with Node's error codes; host names per RFC 6125 (`tls.checkServerIdentity`); trust anchors from the `ca` option or the operating system's store (a PEM bundle on Linux, the ROOT/CA system stores on Windows), also listed by `tls.rootCertificates`. No revocation checks. ([#301](https://github.com/40oleg/nona/issues/301))
- `node:https` (also `https`, `nona:https`) on win32-x64 and linux-x64: `https.request`, `https.get`, `https.Agent` and `globalAgent` with keep-alive pooling keyed by the TLS options, over `node:tls`. The https client is client-only and TLS 1.3-only; there is no global `fetch` yet. Limitations are listed in [networking](docs/network.md#security-limitations). ([#301](https://github.com/40oleg/nona/issues/301))
- **npm: `module.createRequire` and CommonJS requires.** `createRequire(filename)` from `node:module` returns a working `require` for the modules the program contains at compile time (the literal requires of the calling file, the program's CommonJS files and modules other files require); other ids throw `MODULE_NOT_FOUND`. CommonJS files get the literal requires made through `createRequire`, `require()` of an ES module returns its namespace, and `createRequire` is resolved through destructuring and `module.createRequire` too. ([#299](https://github.com/40oleg/nona/issues/299))
- **`node:fs` callbacks.** `readFile`, `writeFile`, `appendFile`, `stat`, `realpath`, `readdir`, `mkdir`, `rmdir`, `unlink`, `rename`, `copyFile` and `exists` run their synchronous function and call back on a later turn. ([#299](https://github.com/40oleg/nona/issues/299))
- **`Intl.Segmenter`** splits grapheme clusters (UAX #29), which `string-width` and `cliui` use for terminal columns; the other `Intl` services are still not available. ([#299](https://github.com/40oleg/nona/issues/299))
- **yargs** (18.2) runs with the output of Node.js for the typical API (options, aliases, commands, `.strict()`, `--help`, `--version`, errors) and is listed as a tested package; see [npm packages](docs/npm.md#tested-packages) for the two differences that remain. ([#299](https://github.com/40oleg/nona/issues/299))
- **Symbols as weak keys (ES2023).** `WeakMap` keys and `WeakSet` values may be non-registered symbols, well-known ones included; `Symbol.for` symbols are rejected with a TypeError by `set`/`add`, as other values that cannot be held weakly are, and `get`/`has`/`delete` report them as absent. The collector holds such keys weakly. Test262 `built-ins/WeakMap` passes 102/102 and `built-ins/WeakSet` 85/85 with post-ES2020 features excluded. ([#310](https://github.com/40oleg/nona/issues/310))
- `String.prototype.isWellFormed` and `toWellFormed` (ES2024), linked only when used ([#313](https://github.com/40oleg/nona/issues/313))
- **Duplicate named capture groups (ES2025).** The same group name may appear in different alternatives of a RegExp (`/(?<y>\d{4})-|(?<y>\w+)/`). `groups` and replacement `$<name>` take the group that participated, and `\k<name>` matches it. ([#319](https://github.com/40oleg/nona/issues/319))

## v0.13.0 — 2026-10-16

### Runtime

- **`Promise.withResolvers`** (ES2024) returns `{ promise, resolve, reject }` for `this` as the constructor, so subclasses work. ([#312](https://github.com/40oleg/nona/issues/312))
- Helpers that only some syntax needs (`with`, literal `eval`, class fields and private names, ES module records and `import()`) are separate prelude parts, linked when the compiled program calls them. An empty program on linux-x64 shrinks to 1.11 MB. ([#278](https://github.com/40oleg/nona/issues/278))
- **Smaller executables.** The runtime no longer links code a program cannot use: the `ArrayBuffer`/`TypedArray`/`DataView` JavaScript methods (`binaryData`) and the RegExp/String protocol methods (`regexpProtocol`) are separate prelude parts chosen by the source scan, and prelude functions no longer embed their source text (they print as `[native code]`). An empty program on linux-x64 shrinks from 1.72 MB to 1.20 MB. ([#265](https://github.com/40oleg/nona/issues/265))
- **axios runs.** `node:https` (`Agent` and `globalAgent`; requests throw `ERR_NONA_UNSUPPORTED`), `node:tls`, `node:http2` and `node:zlib` exist with the Node.js constants so that HTTP clients load; `process` has `Symbol.toStringTag` `'process'`; and a socket inactivity timeout fires after a timer with the same delay set before it, as in Node.js (axios reported `socket hang up` instead of its timeout error). ([#292](https://github.com/40oleg/nona/issues/292))
- **Global `crypto`.** The Web Crypto global (`crypto.getRandomValues`, `crypto.randomUUID`) is `node:crypto`'s `webcrypto`, linked when a program names `crypto`; packages such as `uuid` use it without importing `node:crypto`. ([#296](https://github.com/40oleg/nona/issues/296))
- **RegExp pattern modifiers (ES2025).** `(?i:…)`, `(?-i:…)` and `(?ims-ims:…)` change the `i`, `m` and `s` flags for the atoms inside the group; the spec's early errors (a repeated or conflicting flag, `(?-:`, other letters, a missing colon) are SyntaxErrors. Such groups do not capture. Patterns without modifiers are unaffected. ([#320](https://github.com/40oleg/nona/issues/320))

### Performance

- `Array.prototype.shift` and `splice` on large dense arrays move their slots with 64-byte vector copies instead of `rep movsb`, which is slow for overlapping ranges: about ten times faster (50,000 shifts of a 50,000-element array: 6.5 s → 0.6 s). ([#262](https://github.com/40oleg/nona/issues/262))
- `%` of two int32 Numbers runs inline (`idiv`, or a mask for a constant power-of-two divisor and a non-negative dividend) instead of calling the runtime; fractions, NaN, Infinity, `-0` and zero divisors keep the runtime's fmod semantics. A loop of `i % 7` and ring-buffer indexing runs about 1.8 times faster. ([#238](https://github.com/40oleg/nona/issues/238))
- A `switch` whose case tests are literals, with at least four distinct int32 Number cases in a dense range, dispatches through a jump table (a new IR terminator `switch`); other values still take the compare chain, so `'1'`, `1n`, fractions and objects behave as before. A lexer-style loop over character codes runs 22% fewer instructions in the program's own code. ([#241](https://github.com/40oleg/nona/issues/241))
- A closure's read of a captured `let`/`const`/`class` binding has no dead-zone check when every place that creates the closure runs after the binding is initialized; hoisted declarations and closures created earlier keep their checks. marked compiles with 29% fewer checks (1,768 → 1,261). ([#242](https://github.com/40oleg/nona/issues/242))
- A nullish test (`x?.y`, `x ?? y`) of a value already tested on the same path (`x === null || x === undefined`, `x != null`, `typeof x === 'string'`, …) or known to be an object, function or Number folds away. ([#237](https://github.com/40oleg/nona/issues/237))
- The RegExp engine skips start positions where no match can begin: a pattern whose matches start with one of up to eight code units (`/[<>&"']/`, `/fox|dog/`, `/k/i`) scans for them natively, eight units per vector step (`__nonaRegexpScan`), and a leading literal run (`abc` of `/abc(\d+)/`) is found with `indexOf` as a whole. Searching a 200 KB string for `/[<>]/` is about 200 times faster; marked spends about 13% fewer instructions in the engine. ([#258](https://github.com/40oleg/nona/issues/258))

### Tools

- `--link part,...` links single optional runtime parts (for a program that reaches them only through names built at run time), and `--print-link` lists the linked parts with the name or option that selected each. [docs/runtime-linking.md](docs/runtime-linking.md) records the decision to keep the lexical linking rule. ([#182](https://github.com/40oleg/nona/issues/182))

### Internals

- CI: when GitHub-hosted Windows jobs are already queued, the Windows jobs of `check` and `program corpus` run on the owner's self-hosted Windows runner if it is online and idle; a `route` job (`scripts/pick-runner.mjs`) decides, and pull requests from forks always stay hosted ([docs/ci-runners.md](docs/ci-runners.md), [#359](https://github.com/40oleg/nona/issues/359)).
- CI: a pull request runs about 190 instead of 452 runner-minutes. The platform suites (`native-platforms`, `self-hosting`) run on `main` and on pull requests labelled `full-ci`; on `main` the heavy workflows check the last commit of a burst of merges while `check` still runs on every commit; a new push to a pull request now cancels its previous `native-platforms` run. ([#353](https://github.com/40oleg/nona/issues/353))
- `src/ir/lower.ts`: the literal, template, `this`, `import`, `yield` and `await` expression cases moved into per-kind methods of `src/ir/lower/expressions.ts`; the emitted IR is unchanged. ([#290](https://github.com/40oleg/nona/issues/290))
- The module records prelude part takes `append` from the promise prelude again, stray `process.report` test outputs are no longer committed, and the closure dead-zone analysis of #242 only runs where a closure checks an initialization and below the pinned locals threshold: a function with thousands of `var`s and closures compiled 6× slower and ran out of memory. ([#287](https://github.com/40oleg/nona/issues/287))
- [docs/intrinsics.md](docs/intrinsics.md) records the decisions on the logical-x64 machine model and the `__nonaRegexpVm` intrinsic namespace, and `tests/intrinsics.test.ts` checks that every intrinsic the preludes and the runtime read is defined. ([#183](https://github.com/40oleg/nona/issues/183))

### Fixes

- In unicode mode (`u`), a lone surrogate in a pattern no longer matches half of a surrogate pair, and `matchAll` with such a pattern no longer loops. ([#277](https://github.com/40oleg/nona/issues/277))

### Documentation

- `AGENTS.md` has a release checklist: every release re-measures `PERFORMANCE.md` and updates the figures the READMEs and the site quote. ([#283](https://github.com/40oleg/nona/issues/283))
- PERFORMANCE.md compares the current `main` with Node.js, Deno and Bun again: start-up, size, memory, the micro-benchmarks and acorn/marked. ([#267](https://github.com/40oleg/nona/issues/267))
- The site's How it works page describes where the runtime uses SIMD (SSE2/NEON) and links the measurements of `docs/simd.md`. ([#268](https://github.com/40oleg/nona/issues/268))
- The documentation site is restructured and brought up to date with v0.12: a new install section and a clearer sidebar (language and compatibility, tools, host APIs), one platforms page instead of a pasted paragraph on every page, repaired tables, no stale issue links or Test262 labels, and translations aligned with the English pages ([#263](https://github.com/40oleg/nona/issues/263)).

## v0.12.0 — 2026-10-13

Highlights since v0.11.0:

- **npm packages.** Programs can import packages from `node_modules`: Nona resolves them at build time as Node.js does (`exports`, `imports`, conditions, pnpm stores) and compiles CommonJS, ES modules and JSON into the executable. 33 of 36 popular packages tested print the same as on Node.js. `nona build <package directory>` builds a package's `bin`, and new built-in modules (`node:os`, `node:util`, `node:crypto`, `node:url`, `node:assert`, …) cover what packages commonly need.
- **SIMD in the runtime.** String comparison, substring search, `split`/`replaceAll`, string copies and allocation zeroing use 128-bit vectors (SSE2 on x86-64, NEON on ARM64): long-string scans run 53% fewer instructions.
- **Typed arrays.** `fill`, `copyWithin`, `slice`, `set` and the searches `indexOf`/`lastIndexOf`/`includes` work on memory in blocks instead of element by element: 10–45× faster, and faster than Node.js on the benchmark.
- **Faster `===` on strings.** npm packages that compare many strings run 8–10% fewer instructions.
- **Tooling.** An instruction profiler for the runtime (`scripts/profile-runtime.mjs`), and the whole repository formatted with Prettier.

### npm packages

- Programs can use npm packages: Nona resolves `node_modules` at build time as Node.js does (`package.json` `exports` with subpath patterns and conditions, `imports`, self-reference, `main`, `type`, symbolic links and pnpm stores) and compiles CommonJS modules, ES modules and JSON into the executable. CommonJS works as in Node.js (the module wrapper, `module.exports`, `require.cache`, `require.resolve`, cycles, sloppy mode, retry after a failed load); ES modules import CommonJS named exports found by a `cjs-module-lexer`-style scan, and `require()` of an ES module returns its namespace. A CommonJS entry file is compiled with everything it requires. Compile errors in packages name the package file. 33 of 36 popular packages tested (lodash, chalk, commander, dayjs, date-fns, marked, js-yaml, semver, uuid, zod, …) print the same as on Node.js; see [docs/npm.md](docs/npm.md) ([#249](https://github.com/40oleg/nona/issues/249)).
- `nona build <package directory>` builds the package's `"bin"` command or `"main"` module; `--conditions <name>` (`-C`, compile option `conditions`) adds `exports` conditions ([#249](https://github.com/40oleg/nona/issues/249)).
- New built-in modules for packages: `node:os`, `node:tty`, `node:util` (`format`, `inspect`, `inherits`, `promisify`, `types`, …), `node:url`, `node:assert`, `node:crypto` (OS random values, `randomUUID`, MD5/SHA-1/SHA-256/SHA-384/SHA-512 hashes and HMAC), `node:querystring`, `node:timers`, `node:timers/promises`, `node:perf_hooks`, `node:module`, `node:worker_threads` and a `node:child_process` whose functions throw `ERR_NONA_UNSUPPORTED` ([#249](https://github.com/40oleg/nona/issues/249)).
- The global `URL` is a URL Standard parser (it parsed only `blob:` object URLs before), and `URLSearchParams` is available ([#249](https://github.com/40oleg/nona/issues/249)).
- `import.meta` has `url`, `filename` and `dirname` ([#249](https://github.com/40oleg/nona/issues/249)).
- Import attributes (`import data from './x.json' with {type: 'json'}`, and the older `assert`) are accepted, and a RegExp literal may follow `export default` ([#249](https://github.com/40oleg/nona/issues/249)).

### Performance

- `===` and `!==` on two strings compare them in `rt.strictEquals` (same record, then the lengths, then the code units 16 bytes per step) instead of going through the generic comparison; `Array.prototype.indexOf`/`includes`, `Map`, `Set` and the other runtime users of strict equality take the same path. npm packages that compare many strings (js-yaml, semver, validator) run 8–10% fewer instructions ([#257](https://github.com/40oleg/nona/issues/257)).
- Typed arrays: `fill`, `copyWithin`, `slice` and `set` between arrays of one type copy and fill memory in blocks (16 bytes per step), and `indexOf`, `lastIndexOf` and `includes` compare Number elements in place, 16 bytes per step for integer types, instead of reading every element as a value; on ARM64 every block copy of the runtime moves 16 bytes per step. `bench/17_typed_arrays.js` runs 81% fewer instructions ([#253](https://github.com/40oleg/nona/issues/253)).
- The runtime uses 128-bit SIMD (SSE2 on x86-64, NEON on ARM64) for string comparison, the first-character scan of `indexOf`, `includes`, `lastIndexOf`, `split` and `replaceAll`, the unit copies of `slice`, `substring`, `substr` and RegExp captures, and the zeroing of small allocations. `bench/16_string_scan.js` runs 53% fewer instructions; see [docs/simd.md](docs/simd.md) ([#253](https://github.com/40oleg/nona/issues/253)).

### Development

- `scripts/profile-runtime.mjs` counts the instructions each runtime routine executes (QEMU trace), `bench/16_string_scan.js` measures long-string scans, and [docs/simd.md](docs/simd.md) reports where SIMD would help ([#253](https://github.com/40oleg/nona/issues/253)).
- All sources, tests, scripts, docs and site pages are formatted with Prettier 3 (4-space indent, other options at their defaults). `npm run format` formats them and the `format` CI job runs `npm run format:check`; `.prettierignore` lists generated files and the prelude templates with substitutions. Target-specific edits of built-in sources now fail loudly when their text is not found ([#250](https://github.com/40oleg/nona/issues/250)).

## v0.11.0 — 2026-10-11

Highlights since v0.10.0:

- **Shapes and inline caches.** Plain objects use shapes (hidden classes); object literals with constant keys get their shape at compile time, and inline caches answer property reads, `in`, `hasOwnProperty`, element access on dense and typed arrays, function objects and typed array `.length`.
- **A cheaper calling convention.** One shared prologue stub, stack maps instead of clearing dead frame slots, and one static descriptor per closure and call site: the code generated for lodash is about 40 % smaller than in v0.10.0. Calls and `new` run 7–22 % faster.
- **No more quadratic string building.** A long `s += x` is a rope: 200 000 appends take 80 ms instead of 37 s. A global `replace` of many matches is no longer quadratic either.
- **An IR optimizer.** Constant folding and propagation, removal of branches on known conditions and of empty blocks, Number facts from `typeof` guards, and inline comparisons with constants (`bench/05_array`: −10 % instructions).
- **Realms per ECMA-262.** Another realm's `Function`, `eval` with literal source, `Reflect.construct` with dynamic constructors, and the errors of derived constructors are created in the right realm.
- **Tooling.** `nona build --print-asm`, located `E_INTERNAL` diagnostics for compiler bugs, `console.error`/`warn`/`info`/`debug`, and a release workflow that publishes the native compiler for all eight targets from a `v*` tag.
- **Examples.** lodash 4.17.21 with its own test suite, and a builder for standard Angular applications, both compiled by Nona.

### Objects, properties and allocation

- Plain objects use shapes (hidden classes): object literals, `new` with ordinary constructors and `JSON.parse` make objects whose named properties are 16-byte slots described by a shared shape, and `object.name` reads, writes and method calls are answered by inline caches after one shape comparison. A five-property object takes 192 bytes instead of about 500; acorn parses 6–13% faster with less than half the peak memory (99 MB instead of 229 MB), and the native compiler's stage 2 build peaks at 3.6 GB. Objects that need more than a shape describes (accessors, `delete`, other attributes, symbol keys) keep using property lists ([#114](https://github.com/40oleg/nona/issues/114)). See [docs/object-model.md](docs/object-model.md).
- Object literals whose keys are all known at compile time (no spread, computed, accessor, `__proto__` or array-index key) resolve their final shape once per site and store their values into the slots directly, instead of one transition lookup per property: a loop building two small records per iteration runs 3.5 times faster ([#194](https://github.com/40oleg/nona/issues/194)).
- `'name' in object` and `hasOwnProperty` calls (`o.hasOwnProperty(k)`, `hasOwn.call(o, k)`) on shaped objects are answered by per-site caches keyed by the shape (and, for `in`, the prototype chain, validated by the shape epoch) instead of a walk through the shapes and an `rt.invoke` of the builtin: a loop of five such checks over 100 objects runs 6.6 times faster ([#195](https://github.com/40oleg/nona/issues/195)).
- Inline caches hit on function objects and typed arrays: a read site remembers the own property of a function object (static members, `Ctor.prototype`, `f.length`), and `.length` of a typed array is read without calling the `%TypedArray%.prototype.length` getter while that accessor is the intrinsic one. A loop of static member and typed array `length` reads runs 2.6 times faster; acorn parses 8% faster ([#192](https://github.com/40oleg/nona/issues/192)).
- Element reads and writes `a[i]` with an integer index answer dense array slots, typed array elements and string code units in one shared stub before the generic property path; a string's code unit below 256 is a static one-character string instead of a new allocation. marked renders 6% faster, acorn parses 9% faster, and a loop reading and writing array, typed array and string elements runs 2.3× faster ([#193](https://github.com/40oleg/nona/issues/193)).
- Array literals without holes or spread are created with their element table in one call and store their elements into it directly, instead of one `rt.setProperty` per element, and shaped objects are written once instead of being cleared first: a loop allocating 5M two-element arrays runs 12% faster, one allocating 5M two-property literals 12% faster, and the short-lived object benchmark (`bench/09_gc.js`, 5M `{a, b: [..], c: {..}}`) takes 0.91 s instead of 1.71 s together with the static literal shapes of #194 ([#48](https://github.com/40oleg/nona/issues/48)).
- Array literals with up to eight table slots keep their element table inside the array's own cell instead of a separate raw-heap block, so creating one is a single managed allocation and its death releases nothing; arrays (`rt.newObject`) are no longer cleared before their header is written, and `rt.allocRaw` pops a small cell from its class's free list without a frame. The short-lived object benchmark (`bench/09_gc.js`, scale 0.1, Linux x64) takes 124.6 ms instead of 160.0 ms (Node.js: 20.5 ms), 27 % fewer instructions ([#48](https://github.com/40oleg/nona/issues/48)).
- On Linux, macOS and the BSDs, `HeapAlloc` blocks of up to 256 KiB (array element tables, index tables, string builders) are carved from 4 MiB arenas and recycled per size class; only larger blocks map their own pages. A loop that builds 20 000 arrays of 2 000 elements and strings made 32 845 `mmap` and 40 115 `munmap` calls and now makes 8 946 and 17 843 (the rest are managed-heap mappings of strings over 64 KiB), and runs in 1.2 s instead of 1.7 s; building arrays of 2 000 elements alone went from 20 109 `mmap` calls to 413, `JSON.stringify` of 2 000 objects with 300-element arrays from 4 071 to 160. `tests/stability.test.ts` uses the Windows sizes on Linux ([#37](https://github.com/40oleg/nona/issues/37)).
- Made `Array.prototype.shift` and `splice` move the elements of a dense array in one step instead of a Get, Set and HasProperty per element; shifting 20,000 elements one by one went from 6.6 s to 70 ms, and 10,000 middle deletions from 3.5 s to 0.2 s ([#13](https://github.com/40oleg/nona/issues/13)).
- Delete an own property of an object with a property hash index without walking its list: the index records the word that links each node, so deleting the oldest keys first is no longer quadratic (20,000 keys deleted oldest first: 2 s → 22 ms) ([#13](https://github.com/40oleg/nona/issues/13)).

### Calls and generated code

- Every compiled function starts with a 12-byte call of the shared prologue stub `rt.enterFrame` (stack check, frame, argument copies, root record from a static descriptor) instead of an inline prologue of about 275 bytes, and the safepoint at the start of a block tests one flag the allocator raises (`cmp byte [rt.gcNeeded],0`, 14 bytes instead of 38). lodash.js: user code 1 427 KB → 1 156 KB, runtime preludes 4 170 KB → 3 579 KB, executable 11.2 MB → 10.3 MB; a call costs about 16 more instructions in the stub's loops ([#167](https://github.com/40oleg/nona/issues/167)).
- Stack maps replace the clearing of dead frame slots: every function carries a table (`.rdata`) that lists, for the return address of each call it makes, which frame locations are live, and the collector scans only those (plus `this`, `new.target` and the super receiver). The stores of zeros before every operation that reached the runtime are gone; only a destination that was dead before its operation gets a one-byte tag reset. lodash.js: user code 1 156 KB → 1 019 KB, runtime preludes 3 579 KB → 3 048 KB, 517 KB of tables; executable 10.3 MB → 10.2 MB, a call executes 4–5 % fewer instructions ([#165](https://github.com/40oleg/nona/issues/165)).
- Creating a closure and making a general call are one static descriptor (`.rdata`) and one stub call each: `rt.newClosure` reads the captures, flags, name, length, source text and home object from the descriptor and the creating frame, and `rt.invokeSite`/`rt.constructSite`/`rt.tailCallSite` copy the arguments and call `rt.invoke` with the callee, receiver and new.target the descriptor names. A function literal takes 20 bytes of code instead of 87–197 and a general call 20 instead of about 85 (plus a 44 + 4·captures or 24 + 4·arguments byte descriptor); lodash's compiled code is 21 % smaller (1.02 MB → 0.80 MB, runtime preludes 3.05 MB → 2.49 MB) ([#166](https://github.com/40oleg/nona/issues/166)).
- Calls and `new` cost less: `rt.invoke` runs an ordinary function or arrow from a small frame of its own instead of the general path (bound functions, generators, class constructors, proxies and receivers that need boxing still take it), `rt.invokeConstruct` calls a compiled constructor directly, and a `new` site remembers the constructor's `prototype` property so that the instance is created without a lookup. A function's prologue clears only its parameters and the slots live at its entry, and small functions with up to four parameters copy them without a loop; `readCell`, `writeCell` and the constructor result are inline and moves into dead slots are dropped. `bench/14_calls.js` and `bench/15_classes.js` (scale 0.1, Linux x64): direct calls 71.8 → 60.4 ms, closures 117.5 → 108.9 ms, `call`/`apply` 96.6 → 89.9 ms, monomorphic methods 56.4 → 45.7 ms, polymorphic methods 83.4 → 65.1 ms, `new` 56.8 → 45.0 ms ([#47](https://github.com/40oleg/nona/issues/47)).
- The IR optimizer folds constants: unary and binary operations on known primitives (`24 * 60 * 60`, `-1`, `'a' + 1`, `typeof 'x'`, comparisons) become constants, a binding that holds the same primitive on every path to a use is propagated into it, a branch on a known condition becomes a jump and the blocks it no longer reaches are removed, and pure operations whose result is unused (`!`, `typeof`, strict equality, Number arithmetic) are dropped. Folding uses the exact JavaScript operators and leaves out anything whose result could depend on the engine (BigInt, fractional `**`, Number-to-String of fractions). The passes are listed in `docs/architecture.md` ([#146](https://github.com/40oleg/nona/issues/146)).
- Conditions cost less: a branch on `!x` (or `!!x`) tests `x` directly, `if (a || b)`, `if (a && b)` and `??` no longer test the materialized result a second time, empty blocks are skipped, straight-line blocks are merged, and the code generator leaves out jumps to the block that follows. lodash.js lowers to 16% fewer blocks and its generated code has 71% fewer unconditional jumps ([#146](https://github.com/40oleg/nona/issues/146)).
- More arithmetic runs inline on Numbers: after `if (typeof x !== 'number') return` the code that follows treats `x` as a Number, and results of operators that can only produce a Number (or throw) — `+x`, `x >>> 0`, `x | 0`, `x - 1`, `x * 2`, `x % n` — count as Numbers, so the operations that use them need no tag checks and no runtime fallback ([#146](https://github.com/40oleg/nona/issues/146)).
- `x === null`, `x === undefined`, `x !== true`, `x === 0` and `switch` cases with `undefined`, `null`, Boolean or Number constants compare inline (a tag test, plus a floating-point compare for Numbers, so `NaN` matches nothing and `-0` matches `0`) instead of calling `rt.strictEquals` ([#146](https://github.com/40oleg/nona/issues/146)).

### Strings, JSON, Promise and Buffer

- String concatenation in a loop is no longer quadratic: a long `+` result is a rope (a record pointing at both halves) that is copied into a flat string only when something reads its characters. The code generator keeps ropes inside compiled code (frame slots, script-level variables, further `+`, `typeof`, `!` and `.length`) and flattens them before any other use, so the runtime and the host always see flat strings. `s += 'abc' + i` 200 000 times takes 80 ms instead of 37 s (Node.js: 33 ms); 20 000 times 5 ms instead of 850 ms ([#46](https://github.com/40oleg/nona/issues/46), [#83](https://github.com/40oleg/nona/issues/83)).
- A global `RegExp` replace and `String.prototype.replaceAll` join their result once instead of appending to one string, which was quadratic in the number of matches: 20 000 matches of `/ /g` take 0.2 s instead of 3.6 s ([#196](https://github.com/40oleg/nona/issues/196)).
- `JSON.stringify` serializes plain data without the generic property API: a shaped object's keys come off its shape chain and its values off its slots, a dense array's elements off the element table, and whether an object has a `toJSON` is cached on its shape. Serializing no longer turns shaped objects into dictionaries (every later property access on them was slower). 30 000 objects (2.9 MB) take 30 ms instead of 72 ms (Node.js: 17 ms); a small object takes 0.44 µs instead of 0.68 µs. Nesting past the stack budget is a `RangeError`, as in a JS function, instead of a crash ([#45](https://github.com/40oleg/nona/issues/45)).
- `Buffer.from(string)` and `Buffer.byteLength(string)` in UTF-8 call the native encoder directly: one call measures, one writes the new buffer. They no longer go through `TextEncoder.prototype.encode` (receiver check, argument conversion, an argument array for `Reflect.apply`), and `byteLength` no longer encodes the whole string just to count it. For a 95-character JSON text, `Buffer.from` takes 0.89 µs instead of 1.93 µs and `Buffer.byteLength` 0.28 µs instead of 2.5 µs. An HTTP handler answering `res.end(Buffer.from(JSON.stringify(user)))` serves 22 400 instead of 19 900 requests per second. A UTF-8 byte mode of `JSON.stringify` itself is not added: for `res.end(JSON.stringify(user))` the string-to-bytes step it would remove costs about 0.3 µs of a 38 µs request ([#155](https://github.com/40oleg/nona/issues/155)).
- Promise reactions cost a third of what they did: `.then` creates one reaction record holding both handlers and the derived promise instead of a capability, two resolving closures and two list entries; a reaction job is that record itself, queued in a linked job queue to which a settled promise appends its whole reaction list at once; internal promises (derived promises of `%Promise%`, `await`, async functions and generators, `import()`) are settled directly without resolving functions. A chain of 100 000 `.then` takes 460 ms instead of 1 450 ms and 100 000 `await`s 230 ms instead of 1 070 ms; job order is unchanged. A capability `resolve` that throws now reports the error instead of calling `reject` (NewPromiseReactionJob) ([#44](https://github.com/40oleg/nona/issues/44)).
- Promise reactions and `await` take fewer generic steps. The Promise prelude's records are object literals with static shapes instead of constructor calls. `then` builds the derived promise and its reaction inline, reads `Symbol.species` and the async-context tracker from locals (an absent property of the prelude object was a scan of its whole property list per reaction), and fulfils a derived promise with a primitive without a call. `await` of a primitive queues its reaction directly instead of creating a hidden promise. `typeof x === 'name'` (also `!==`, `==`, `!=`) compiles to a test of the value's tag instead of a type-name string and a string comparison. A 20 000-reaction chain executes 210 M instructions instead of 376 M. 100 000 sequential `await`s take 142 ms instead of 450 ms, a chain of 100 000 `.then` 575 ms instead of 739 ms and 100 000 `new Promise` with `Promise.all` 1 097 ms instead of 1 368 ms (best of 3) ([#44](https://github.com/40oleg/nona/issues/44)).

### Language and runtime

- `console.error`, `console.warn`, `console.info` and `console.debug` exist: `error` and `warn` write to standard error, `info` and `debug` to standard output, formatted like `console.log`. The global `console` had only `log`, so `console.error(...)` threw a TypeError and the program ended with `Nona runtime error`. The console methods are enumerable, as in Node.js ([#230](https://github.com/40oleg/nona/issues/230)).
- `x.eval(literal)` where `x.eval` is another realm's `%eval%` (Test262 `$262.createRealm().global.eval('(class {})')`) compiles the source ahead of time as that realm's global code, through the realm-local makers of #7: classes, generators, proxies and errors it creates belong to that realm. `GeneratorFunction`, `AsyncFunction`, `AsyncGeneratorFunction` and `AggregateError` constructed with a `newTarget` whose `prototype` is not an object take the intrinsic prototype of `newTarget`'s realm ([#176](https://github.com/40oleg/nona/issues/176)).
- The `TypeError` of a derived constructor that returns a non-object and the `ReferenceError` of one that never calls `super()` are thrown in the realm of the code that constructs, as ECMA-262 does after the constructor's context is popped (the constructor returns a marker that the calling runtime's construct path turns into the error). `Reflect.construct(C, [literals], newTarget)` with `C` a variable holding a dynamic function constructor (`var C = other.eval('(function* () {})').constructor`) creates the function ahead of time in `C`'s realm. `Function(...)`, nested indirect `eval` and `x.eval`/`x.Function` with literal source inside another realm's eval code are compiled into that realm's maker and run there. Calling an async function or async generator of another realm starts it through that realm's Promise prelude, so its promise is that realm's and the `next()` promises of such an async generator settle (they never did) ([#176](https://github.com/40oleg/nona/issues/176)).
- `Reflect.construct(F, [literals], newTarget)` with `F` written as `Function` or `x.Function` compiles the source ahead of time, creates the function in `F`'s realm and gives it the prototype `newTarget` selects ([#7](https://github.com/40oleg/nona/issues/7)).
- A sloppy-mode function called with an undefined or null `this` gets the global object of its own realm, not the caller's (OrdinaryCallBindThis) ([#7](https://github.com/40oleg/nona/issues/7)).
- `x.Function(...)` and `new x.Function(...)` with literal source text compile ahead of time like `Function(...)`; when `x.Function` is another realm's `Function`, the function is created in that realm, with its global object, intrinsics and errors ([#7](https://github.com/40oleg/nona/issues/7)).
- Fixed collections in programs with several realms: every realm's runtime now shares the allocator, lazy sweep, weak collection list and the caches the collector invalidates, so objects created by another realm's code are marked and swept with the rest of the heap instead of being freed while still referenced ([#7](https://github.com/40oleg/nona/issues/7)).
- `Promise` instances constructed with a `newTarget` whose `prototype` is not an object get `%Promise.prototype%` of `newTarget`'s realm instead of `%Object.prototype%` ([#7](https://github.com/40oleg/nona/issues/7)).
- `new Function()` and `Reflect.construct(Function, [], newTarget)` take their prototype from `newTarget` (GetPrototypeFromConstructor), falling back to `%Function.prototype%` of `newTarget`'s realm ([#7](https://github.com/40oleg/nona/issues/7)).
- Programs with extra realms share the tail-call staging area, the coroutine stack pool and its byte count, the stack limit and the fatal-exit state between realms. Generators and strict tail calls created by another realm's `Function` crashed under GC stress because the collector and the shared JS code used only the main realm's copies; a new test checks that no code shared by all realms refers to a realm's own runtime data ([#198](https://github.com/40oleg/nona/issues/198)).
- `Function` calls with literal source are compiled ahead of time also in programs where some function declares its own `Function`: only the calls inside that function are left as written. lodash's top-level `Function('return this')()` threw EvalError because its `runInContext` declares `var Function` ([#196](https://github.com/40oleg/nona/issues/196)).
- Functions with more than 256 locals (a bundle's top-level scope wrapped in one function, such as typescript.js) treat their locals as live everywhere: liveness, frame slot assignment, the dead-zone check and Number inference no longer grow with locals × operations. A function with 4000 captured locals compiles in 3 s and 239 MB instead of 39 s and 5.2 GB, and typescript.js (9 MB) compiles in 95 s instead of running out of memory ([#162](https://github.com/40oleg/nona/issues/162)).
- Function source text (for `Function.prototype.toString`) is stored once per module, one byte per character when it fits, and each function keeps only its range; the string is created when `toString` is called. Nested functions no longer repeat their enclosing function's text: the Angular builder with typescript.js shrinks from 146 MB to 87 MB ([#164](https://github.com/40oleg/nona/issues/164)).

### Compiler and tooling

- `nona build --print-asm` prints the x86-64 assembly generated for the program's own functions (not the runtime or its preludes): per function its label, then each instruction with its offset, encoded bytes and Intel-syntax text. `-o` is optional with it; the compile API option is `printAsm` and the text is returned as `assembly`. Assemblers record nothing unless the listing is on ([#145](https://github.com/40oleg/nona/issues/145)).
- A failed compiler invariant (a bug in Nona) is reported as an `E_INTERNAL` diagnostic positioned in the source and naming the phase (`parse`, `bind`, `lower`, `codegen`, `link`, …) instead of a bare `nona: Missing binding: x`; the native compiler reports it the same way, without the phase wrappers the self-hosting bootstrap used to patch in. Diagnostic codes are a closed `DiagnosticCode` type and all of them are listed in the CLI reference ([#177](https://github.com/40oleg/nona/issues/177)).
- Layer direction of the compiler sources: the lexer no longer imports the runtime (`compiler.ts` installs the RegExp literal validator, `src/regexp-validator.ts`), the optional-runtime link table moved to `src/link.ts`, the `node:events` algorithms used by the runtime prelude to `src/runtime/events-module-source.ts`, and the Date, Map and ArrayBuffer layouts to `*-layout.ts` files, which removes the three import cycles of `src/runtime`. `tests/module-boundaries.test.ts` checks the direction and that value imports have no cycles; the self-hosting bootstrap no longer edits the lexer and fails when one of its remaining source edits finds nothing to replace ([#168](https://github.com/40oleg/nona/issues/168)).
- The machine model is one layer: the fragment, fixup and program model shared by the PE, ELF and Mach-O writers moved from `src/backend/pe/model.ts` to `src/backend/machine/model.ts`, the runtime imports the assembler only through `src/backend/machine/context.ts`, and the x87 and ARM64 variants of the `Math` transcendental steps sit behind a `MachineMath` interface chosen there (`backend/x64/x87-math.ts`, `runtime/numeric/software-math.ts`) instead of inline branches in `runtime/math.ts`. `tests/module-boundaries.test.ts` checks that the runtime reaches the backend only through `backend/machine/*`. Generated executables are unchanged ([#178](https://github.com/40oleg/nona/issues/178)).
- The JavaScript compiled into every executable — the runtime preludes (RegExp engine, Promise, Proxy, Reflect, timers, Buffer, `process`, streams, …) and the bodies of the `node:fs`, `node:http`, `node:net`, `node:path`, `node:stream`, `node:events` and other built-in modules — moved from `String.raw` template literals in `src/runtime/*-source.ts` and `src/frontend/*-module.ts` into 56 real `.js` files under `src/lib/runtime/` and `src/lib/modules/` (about 8,700 lines). `scripts/build.mjs` generates `src/lib/sources.generated.ts` from them before `tsc` runs and copies them to `dist/src/lib/`; a file with `${…}` substitutions becomes a template object that its TypeScript module fills in place with `String.raw`. The prelude text the compiler lexes and the generated executables are byte-identical; `tests/lib-sources.test.ts` checks the generated constants and that no large prelude stays inline ([#170](https://github.com/40oleg/nona/issues/170)).
- The two largest compiler files are split without changing generated code. `src/backend/x64/codegen.ts` (88 KB) keeps the image assembly; the per-function x86-64 emission moved to `operations.ts`, the prelude selection and lowering to `preludes.ts` and the base-image cache to `base-image.ts`. The `Lowerer` of `src/ir/lower.ts` (110 KB) is a class chain: `lower/base.ts` (function state, bindings, scopes, references), `classes.ts`, `calls.ts` (calls, tail calls, FFI, optional chains), `patterns.ts`, `control.ts` (statements and completions), and `lower.ts` (expressions and entry points). `tests/source-budget.test.ts` keeps source files below 60 KiB and lines below 200 characters, with an allow-list of the existing exceptions that may only shrink. The self-hosting bootstrap patches the prelude cache in its new place ([#169](https://github.com/40oleg/nona/issues/169)).

### Examples

- Added `examples/angular`: a builder for standard Angular applications that Nona compiles, with the TypeScript compiler, into a native executable; it builds `ng new` into a page that renders like the `ng build` output ([#156](https://github.com/40oleg/nona/issues/156)).
- `examples/lodash`: lodash 4.17.21 and its own test suite compiled by Nona. Everything passes except `_.template`, which compiles code at run time ([#196](https://github.com/40oleg/nona/issues/196)).

### CI, tests and documentation

- CI jobs run test suites named in `tests/suites.json` (`node scripts/run-suite.mjs <suite...>`) instead of hand-maintained file lists in the workflows; every test file belongs to exactly one suite, which `tests/suites.test.ts` checks ([#173](https://github.com/40oleg/nona/issues/173)).
- A `v<version>` tag publishes a GitHub release with the eight native compiler archives (`.github/workflows/release.yml`, see `docs/self-hosting.md`); a manual run builds them as a dry run. The eight Windows Test262 directory jobs of `check.yml` are one matrix, and the Node.js version and Test262 revision are set once per workflow ([#179](https://github.com/40oleg/nona/issues/179)).
- Skip nodejs.org API documentation links in the pages link check: nodejs.org currently answers 404 for its HTML API pages, which failed the check on every branch ([#190](https://github.com/40oleg/nona/issues/190)).
- Moved the 15 probe program sources (platform, process, stream, event, arm64 and self-host probes) from `src/` to `tests/probes/`, so they no longer ship in `dist/src` or in the self-host source tree ([#175](https://github.com/40oleg/nona/issues/175)).
- Re-measured the v0.7.0 micro-benchmark tables for v0.10.0 against Node.js in `PERFORMANCE.md` (Map/Set, sort, Promise and JSON are no longer quadratic; string concatenation and RegExp are the largest remaining gaps), marked the old tables as superseded and documented the measurement protocol in `bench/README.md` ([#180](https://github.com/40oleg/nona/issues/180)).
- Added `docs/architecture.md` (pipeline, layouts, calling convention, machine model, runtime linking) with a test that checks its layout tables against the source, corrected stale statements in `runtime-memory.md`, `es2020-contract.md` and `language-support.md`, and made `docs/README.md` a complete English index ([#171](https://github.com/40oleg/nona/issues/171)).
- Moved per-release status files, deferred Test262 lists, plans, the development log and agent session notes from `docs/` to `docs/history/`; the current status is `docs/status.md`, rewritten per release ([#172](https://github.com/40oleg/nona/issues/172)).
- Add a Lean 4 proof prototype for slot substitution, dead writes, destination coalescing and a modeled straight-line dead-move optimizer, with checked counterexamples, axiom auditing, production IR regressions and proof CI ([#160](https://github.com/40oleg/nona/issues/160)).
- Rewrote the English and Russian READMEs: why Nona, installation from the release builds, a quick start, the supported Node.js APIs as a table, HTTP performance figures, and current development notes ([#153](https://github.com/40oleg/nona/issues/153)).

## v0.10.0 — 2026-10-07

Highlights since v0.9.0:

- **Nona compiles itself.** The compiler builds into a standalone native executable that needs no Node.js, for all eight targets. On Windows and Linux x64 the native compiler rebuilds itself into a byte-identical stage 2. The release has a `nona` build for each target.
- **`process` on all eight targets**: environment, signals, `abort`, `execve`, `title`, CPU and memory usage, credentials and groups, diagnostic reports, `getBuiltinModule`, dotenv loading, and exit and exception events.
- **`node:stream`** with process standard I/O, and `setImmediate`.
- **The synchronous `node:fs` subset** the compiler needs, on every target.

### Native compiler self-hosting

- Begin native compiler bootstrap validation with Nona's directly compiled RegExp engine; correct template-substitution bracket depth and fold long literal Unicode data concatenations without recursive lowering ([#143](https://github.com/40oleg/nona/issues/143)).
- Keep Map and Set hash-index growth from inserting an entry twice, preserving deletion and reinsertion during native compiler liveness analysis ([#143](https://github.com/40oleg/nona/issues/143)).
- Traverse deep module ASTs and binary binding trees iteratively; validate a byte-identical native stage 2 on Windows/Linux x64 and begin full CLI/cache adapter validation. Add exclusive filesystem writes, canonical paths, exact file identities and directory entries needed by the compiler ([#143](https://github.com/40oleg/nona/issues/143)).
- Add original Darwin, FreeBSD and OpenBSD filesystem adapters and actual native compiler execution checks for all eight CPU/OS targets, including BSD guests without Node.js ([#143](https://github.com/40oleg/nona/issues/143)).

### Process and streams

- Integrate Process and public Stream providers with the merged HTTP/network loop, preserving its private fast transport provider and target-supported builtin inventory ([#141](https://github.com/40oleg/nona/issues/141)).
- Preserve allocation-free native coverage output on fatal runtime failures; match report properties for stackless plain objects and keep complete Path stress vectors in bounded batches ([#141](https://github.com/40oleg/nona/issues/141)).
- Pair native Process account and memory GC-stress scenarios with ordinary-allocation oracle runs and bound the new ARM64 Process stress suite at 180 seconds ([#141](https://github.com/40oleg/nona/issues/141)).
- Initialize the canonical EventEmitter only when Events, Stream or process uses it, reducing full-runtime GC-stress startup work without extending Blob deadlines ([#141](https://github.com/40oleg/nona/issues/141)).
- Keep type-only observations of the lazy process descriptor from linking unrelated builtin providers, while retaining inventory for callable or escaping descriptors ([#141](https://github.com/40oleg/nona/issues/141)).
- Validate complete native Stream compositions with ordinary allocation and focused per-API GC-stress cases; use untouched private virtual reservations for genuine macOS allocation-failure reports ([#141](https://github.com/40oleg/nona/issues/141)).
- Preserve native exception messages and error properties in diagnostic reports when stack capture is unavailable, and emit complete BSD probe metadata ([#141](https://github.com/40oleg/nona/issues/141)).
- Preserve native ARM64 condition/parity registers and the link register when returning from OS signal callbacks ([#141](https://github.com/40oleg/nona/issues/141)).
- Isolate Linux ARM64 kernel signal frames on an original native alternate stack to protect the logical JavaScript stack ([#141](https://github.com/40oleg/nona/issues/141)).
- Add an original Immediate check queue with cancellation, ref/unref/disposal, asynchronous context propagation and process reference protocols, required by native Stream pipelines ([#141](https://github.com/40oleg/nona/issues/141)).
- Validate full Stream and builtin-registry GC-stress probes with the standard 60-second oracle budget and preserve failure diagnostics for native pipelines ([#141](https://github.com/40oleg/nona/issues/141)).
- Keep literal calls through immutable local builtin getters selective, retain stream dependencies for folded standard-I/O access, and avoid per-field network snapshot allocations ([#141](https://github.com/40oleg/nona/issues/141)).
- Initialize Stream constructors and process standard I/O on first use so process metadata does not allocate unused stream state ([#141](https://github.com/40oleg/nona/issues/141)).
- Preserve Node 26 read-only native process identity descriptors for platform, architecture, PID and immutable argv0 ([#141](https://github.com/40oleg/nona/issues/141)).
- Add independently authored Node Stream modules and connect process standard I/O to canonical EventEmitter/Readable/Writable constructors, preserving next-tick asynchronous storage and lazy process default lookup ([#141](https://github.com/40oleg/nona/issues/141)).
- Verify emergency process reports through genuine OS-limited allocation failures in isolated native CI children, including absence of JavaScript exit callbacks after unrecoverable failure ([#141](https://github.com/40oleg/nona/issues/141)).
- Add original native process signal registration, restoration and console delivery, plus Nona diagnostic reports with actual network enumeration and an allocation-free emergency writer ([#141](https://github.com/40oleg/nona/issues/141)).
- Instantiated built-in module namespaces only when their reachable graph is requested, preserving cyclic hoisted exports and avoiding eager inventory allocation; unrelated scalar and constructor global reads keep optional runtimes omitted ([#141](https://github.com/40oleg/nona/issues/141)).
- Add immediate OS process.abort termination with real POSIX SIGABRT and Windows status134, bypassing JavaScript lifecycle hooks ([#141](https://github.com/40oleg/nona/issues/141)).
- Add a compiler-linked lazy process.getBuiltinModule registry with real provider defaults, aliases and target capabilities ([#141](https://github.com/40oleg/nona/issues/141)).
- Resolve named initgroups memberships directly from local group records and preserve native permission errors without requiring a passwd entry ([#141](https://github.com/40oleg/nona/issues/141)).
- Publish genuine build-generated Nona process metadata and share its version with the CLI ([#141](https://github.com/40oleg/nona/issues/141)).
- Add process lifecycle finalization with original native weak-key tracking and callback release; match `execve` function reflection ([#141](https://github.com/40oleg/nona/issues/141)).
- Use native bounded copies for process OS file buffers under GC stress, and expose Windows `process.execve` with Node 26's coded platform error ([#141](https://github.com/40oleg/nona/issues/141)).
- Add original OS-backed process.title operations and independently observable native probes on all eight targets ([#141](https://github.com/40oleg/nona/issues/141)).
- Preserve Nona's logical call ABI for Windows ARM64 process helpers and unavailable syscall stubs; retain native marshaling for actual Windows imports ([#141](https://github.com/40oleg/nona/issues/141)).
- Dispatch process exception monitors/capture callbacks and promise rejection lifecycle events from original native entry and job boundaries; preserve Node fatal statuses and promise identities ([#141](https://github.com/40oleg/nona/issues/141)).
- Use bounded original scanners for process account IDs and Linux memory fields under GC stress; keep source boundary fixtures current with native environment ownership ([#141](https://github.com/40oleg/nona/issues/141)).
- Add real POSIX process.execve with original UTF-8 argv/envp ownership, coded nonfatal syscall errors and safe native self-reexecution probes ([#141](https://github.com/40oleg/nona/issues/141)).
- Add actual Windows, Linux/BSD and Darwin current-thread CPU reporting with Node26 previous-value validation ([#141](https://github.com/40oleg/nona/issues/141)).
- Resolve process credential names through original Linux/BSD local account scanners and Darwin OS account services; implement native/local supplementary initgroups ([#141](https://github.com/40oleg/nona/issues/141)).
- Synchronize process.env assignments, deletion and descriptors with an original owned native envp vector on every target; preserve Node CString boundaries and Darwin OS environment consistency ([#141](https://github.com/40oleg/nona/issues/141)).
- Add current native RSS and original allocator-backed process.memoryUsage on all eight targets, including real ArrayBuffer backing accounting and separate retained SharedArrayBuffer allocation counts ([#141](https://github.com/40oleg/nona/issues/141)).
- Added original process dotenv loading, numeric POSIX credentials/groups, active resource/ref APIs and native available/constrained memory queries on all eight targets. Darwin process images use native libSystem Mach bindings; FreeBSD startup vectors use the kernel's RDI entry ABI ([#141](https://github.com/40oleg/nona/issues/141)).
- Fixed reentrant process once listeners, final exit-listener status updates, polling of unreferenced stdin while timers keep the process alive, and the OpenBSD 7.8 `kill` syscall mapping ([#141](https://github.com/40oleg/nona/issues/141)).
- Extended the original `process` adapter to all eight native targets; added `chdir`, `ppid`, `argv0`, `execArgv`, `hrtime`, `uptime`, `nextTick`, validated exit statuses, real standard streams, lifecycle/warning events, environment mutation and native CPU/resource/process control ([#141](https://github.com/40oleg/nona/issues/141)).

### Testing

- Check the same-phase unreferenced timer case in the timers prelude against its fixed expected output instead of a timing-dependent Node.js run ([#151](https://github.com/40oleg/nona/issues/151)).

## v0.9.0 — 2026-10-06

Highlights since v0.8.0:

- **`node:http` and `node:net`** on Linux and Windows x64, with `node:events`, `node:buffer` and `node:string_decoder`. The HTTP server is Nona's own: on the HTTP benchmark it is level with Node.js on small requests, 1.8 times faster on 64 KiB responses and uses a fifth of the memory (see [PERFORMANCE.md](PERFORMANCE.md#http-server)).
- **`node:events`, `node:async_hooks`, `node:path` and the global `Buffer`, `Blob` and `File`**: EventEmitter and EventTarget, `AsyncLocalStorage` with context carried through promises, timers and microtasks, `node:buffer` with Node.js-compatible encodings, and glob matching.
- **Faster runtime for every program**: inline caches for `.length`, `super.name` and global names, cheaper `Object.keys`, `push`/`pop`, `%`, default derived constructors and `JSON.stringify`, and a collector whose pauses only mark (lazy sweeping).
- **Eight native targets**: Linux, Windows and macOS on ARM64, Intel macOS and FreeBSD/OpenBSD x64 join Windows and Linux x64, also in the browser playground.
- **Testing**: native CI for every platform on each pull request, and a corpus of 1,000 combination programs checked against Node.js.

### Networking

- `node:http` runs on Nona's own HTTP/1.1 server and client: request heads are parsed and responses encoded by native code, per-request work Node.js defers is batched, and the runtime got general speedups the server exposed (inline caches for `.length`, `super.name` and global names, cheaper `Object.keys`, `push`/`pop`, `%`, default derived constructors and `JSON.stringify`, size classes that fit 16 KiB buffers, a cheaper mark phase and lazy sweeping). On the HTTP benchmark Nona is level with Node.js on small requests, 1.8 times faster on 64 KiB responses, 10–20% behind on request bodies and uses a fifth of the memory ([#115](https://github.com/40oleg/nona/issues/115)). See [PERFORMANCE.md](PERFORMANCE.md#http-server).
- Added `node:http` (HTTP/1.1 servers, clients and keep-alive agents) and `node:net` (TCP sockets and servers) on Linux and Windows, with `node:events` and `node:string_decoder`; the event loop waits for socket readiness while sockets are open ([#70](https://github.com/40oleg/nona/issues/70)). See [networking](docs/network.md).

### Node.js APIs

- Preserve Web-stream internal Promise handling without discarded species Promises or unused cancellation Promises ([#137](https://github.com/40oleg/nona/issues/137)).
- Preserve Blob reader closed-promise identity during release and avoid duplicate cleanup errors; retain original Promise and lazy asynchronous-storage constructors ([#137](https://github.com/40oleg/nona/issues/137)).
- Initialize asynchronous-context storage only on first API access and preserve root snapshots registered before initialization; avoid a redundant finally handler on ordinary Promise reactions ([#137](https://github.com/40oleg/nona/issues/137)).
- Skip redundant async-context scope calls when Promise reactions, timers and microtasks already run in their captured context, while restoring stores changed by callbacks ([#137](https://github.com/40oleg/nona/issues/137)).
- Retained asynchronous context records directly in Promise reactions, timer records and microtasks, avoiding extra callback wrappers under GC stress ([#137](https://github.com/40oleg/nona/issues/137)).
- Made `AbortSignal.timeout` cancellation timers unreferenced and aligned delay validation error codes with Node.js 26 ([#137](https://github.com/40oleg/nona/issues/137)).
- Reused immutable asynchronous context snapshots to avoid per-reaction Map copies under GC stress; fixed captured store restoration after `enterWith` and `disable`, bind argument validation and exit receiver validation ([#137](https://github.com/40oleg/nona/issues/137)).
- Added `node:events` (`events` / `nona:events`) with EventEmitter, EventTarget and abort globals, listener introspection, native disposal symbols, rejection capture, Promise `once`, async-iterator `on`, NodeEventTarget and manual async-resource context helpers, including protected Blob piping cancellation ([#137](https://github.com/40oleg/nona/issues/137)).
- Read Path working directories and Windows drive environment entries on demand through original target adapters; avoid full process startup for path-only programs under GC stress ([#135](https://github.com/40oleg/nona/issues/135)).
- Added `node:path` and `path` ES modules, including explicit POSIX/Windows variants, path component and resolution APIs, Windows relative paths on POSIX hosts, namespace conversion and Node.js 26 glob matching ([#135](https://github.com/40oleg/nona/issues/135)).
- Added global `Buffer`, `Blob` and `File` and the `node:buffer`, `buffer` and `nona:buffer` modules: typed-array byte storage, standard encodings, numeric access, shared slices, copies, search bounds, aligned allocation and immutable Blob/File data APIs. Blob byte/text streams, BYOB readers and object URL registration/resolution are included ([#136](https://github.com/40oleg/nona/issues/136)).

### Native targets

- Exposed all eight native output targets in the browser playground, including ARM64, macOS and BSD downloads ([#133](https://github.com/40oleg/nona/issues/133)).
- Added native Linux/Windows/macOS ARM64, Intel macOS and FreeBSD/OpenBSD x64 backends, architecture-specific math/call bridges and native CI probes. Apple Silicon uses system dyld/libSystem; see [native platforms](docs/native-platforms.md) ([#117](https://github.com/40oleg/nona/issues/117)).

### Fixes

- Fixed script function declarations shadowing globals installed by JavaScript preludes, including `process`, timers and `TextEncoder`/`TextDecoder`. Global function descriptors are installed after runtime initialization instead of patching static intrinsic properties ([#128](https://github.com/40oleg/nona/issues/128)).
- Fixed script functions such as `escape` and `unescape` shadowing optional built-in globals: runtime preludes initialize before script global aliases become visible ([#126](https://github.com/40oleg/nona/issues/126)).

### Testing and CI

- Run native platform CI for every pull request and `main` commit, extend the portable and host API suites to Linux x64, and make manual runs cover the complete OS matrix ([#131](https://github.com/40oleg/nona/issues/131)).
- Expanded the separate program corpus to 1,000 individually authored combination programs, with per-case purpose catalogs, source hashes, Node.js reference snapshots, ten native test shards and Linux/Windows CI on every push and pull request ([#125](https://github.com/40oleg/nona/issues/125)).
- Added a separate corpus of ten small programs combining algorithms, closures, classes, generators, collections, typed arrays, JSON and async exception cleanup, with fixed expected results and Node.js comparisons in normal and GC-stress execution. A dedicated Linux/Windows workflow runs the corpus on every branch push and pull request ([#123](https://github.com/40oleg/nona/issues/123)).

## v0.8.0 — 2026-10-05

Highlights since v0.7.0:

- **ES2022 classes**: public and private fields, private methods and accessors, static blocks and `#x in obj`, plus a first set of ES2021–ES2023 additions (numeric separators, logical assignment, `Promise.any`, `.at()`, `Object.hasOwn`, Error `cause`, `findLast`).
- **Faster generated code**: inline Number arithmetic, direct calls to known functions, a non-recursive RegExp engine with a linear-time fallback, and faster JSON, spread, await and property lookup.
- **Smaller and faster builds**: preludes and the RegExp engine are linked only when used (a hello world executable is 2.2 MB instead of 7 MB), and the command line caches the compiled runtime (builds after the first are about three times faster).
- **Tooling**: V8-format coverage (`--coverage`), call statistics (`--call-stats`), and diagnostics positioned in the imported module that caused them.
- **Documentation site** with a browser playground, eight translations, the performance comparison and the V8-inspired roadmap; a real-world benchmark corpus (acorn, marked).

### Language

- Added features newer than ES2020: numeric separators, logical assignment (`&&=`, `||=`, `??=`), `Promise.any` and `AggregateError`, `.at()` on arrays, strings and typed arrays, `findLast`/`findLastIndex`, `Object.hasOwn` and the `cause` option of error constructors ([#69](https://github.com/40oleg/nona/issues/69)).
- Added the ES2022 class elements: public and private instance and static fields, private methods and accessors, static initialization blocks and `#x in obj`. Fields are defined (not assigned) when the instance is initialized, at the start of a base constructor or when `super()` returns; private names are checked at compile time and create new names each time the class is evaluated ([#106](https://github.com/40oleg/nona/issues/106)).

### Performance

- Hot loops over numbers are several times faster: the compiler drops dead-zone checks of initialized `let`/`const` bindings, forwards copies, infers which values are Numbers and emits their arithmetic, comparisons and updates inline without type checks, fuses a comparison into the branch that uses it, and skips the GC poll in blocks that cannot allocate; the smaller code also makes a hello world 2.2 MB instead of 2.4 MB ([#94](https://github.com/40oleg/nona/issues/94)).
- Calls to function declarations known at compile time check that the callee still runs that code and call it directly instead of going through the general dispatch: a loop of calls is 1.5 times faster ([#96](https://github.com/40oleg/nona/issues/96)).
- Own property lookups compare key records by identity and length before their characters, and `object.name` reads keep the key's hash in their inline cache instead of rehashing it: acorn parses 11% and marked renders 8% faster ([#112](https://github.com/40oleg/nona/issues/112)).
- A regular expression whose every alternative starts with `^` (without the `m` flag) is only tried at the start of the input, so a failing search no longer scans the whole string; marked, whose lexer runs such patterns against the rest of the document, renders 20 times faster ([#107](https://github.com/40oleg/nona/issues/107)).
- A regular expression without backreferences or lookarounds that backtracks excessively is finished by a linear-time engine (a Pike VM) with the same result: `/(a+)+b/` on 28 `a`s takes milliseconds instead of minutes ([#98](https://github.com/40oleg/nona/issues/98)).
- Replaced the recursive continuation-passing RegExp matcher with a backtracking interpreter: a pattern is translated once into a small instruction program that runs on explicit stacks, so long inputs no longer exhaust the stack and the 500 000-step backtracking limit (which made `/abc(\d{3})-/g` fail on a 1.6 MB string) is gone. A match call is 3–9 times cheaper ([#14](https://github.com/40oleg/nona/issues/14)).
- Made `JSON.stringify` 3.2 times and `JSON.parse` 2.7 times faster on a 30 MB document: strings are quoted and integers written straight into the output, array elements are read and written with number keys, and `JSON.parse` shares repeated keys and converts short decimals exactly without going through their text ([#88](https://github.com/40oleg/nona/issues/88)).
- Made spread, array destructuring and array rest step built-in array iterators directly and append elements to the dense element store: `[...a]` and `const [x, ...rest] = a` are 5–8 times faster ([#65](https://github.com/40oleg/nona/issues/65)).
- Reused released coroutine stacks instead of mapping a fresh megabyte for every async call and generator, and created an async function's continuations only when it awaits: a loop of awaited async calls is 1.6 times faster ([#68](https://github.com/40oleg/nona/issues/68)).
- Seeded the string and number hashes of the property index and of Map, Set, WeakMap and WeakSet per process, so colliding keys cannot be prepared in advance (hash flooding) ([#66](https://github.com/40oleg/nona/issues/66)).
- The collector marks strings and other reference-free blocks without queueing them for tracing, and in GC stress mode fills freed cells with a poison pattern so a missing root fails at once instead of when the cell is reused ([#67](https://github.com/40oleg/nona/issues/67)).

### Executable size and build time

- The RegExp engine, its Unicode property tables and the Unicode normalization tables are linked only when the program can reach them: a hello world is 3 MB instead of 7 MB. `--full-runtime` (`compile({fullRuntime: true})`) links everything ([#62](https://github.com/40oleg/nona/issues/62)). See [linked runtime parts](https://40oleg.github.io/nona/guide/compatibility#linked-runtime-parts).
- Built-in libraries written in JavaScript (`Proxy`, `TextEncoder`/`TextDecoder`, `process`, timers, the ES2021 additions, Annex B `escape`/`substr`/…, the stable `sort`, `Object.freeze`/`seal` and the legacy accessor methods) are linked only when a source names them: a hello world is 2.4 MB instead of 3.2 MB ([#84](https://github.com/40oleg/nona/issues/84)).
- The command line keeps the compiled runtime and preludes in a cache directory (`NONA_CACHE_DIR`, `NONA_CACHE=0` to disable), so builds after the first are about three times faster with identical output ([#86](https://github.com/40oleg/nona/issues/86)). See [Runtime cache](https://40oleg.github.io/nona/reference/cli#runtime-cache).

### Fixes

- Fixed `super.x` and `super.x = v` with a Proxy in the prototype chain: they go through its `get` and `set` traps with the original receiver, as `base.[[Get]]`/`[[Set]]` require, instead of its `getOwnPropertyDescriptor` trap ([#91](https://github.com/40oleg/nona/issues/91)).
- Fixed RegExp literals whose group names contain non-ASCII characters or escapes (`/(?<𝒜>b)/u`): such a program now links the identifier tables the name check needs instead of failing at run time ([#80](https://github.com/40oleg/nona/issues/80)).
- Fixed errors in imported modules being reported against the entry file, which could also crash the command line with "Source offset … is outside the source text" ([#102](https://github.com/40oleg/nona/issues/102)).
- Fixed a crash when a property was looked up on an object with more than 32 own properties that also had indexed elements, such as `Math[1] = true; Array.prototype.indexOf.call(Math, true)` ([#119](https://github.com/40oleg/nona/issues/119)).

### Tooling

- Added coverage builds: `--coverage <dir>` (`compile({coverage: {directory, url}})`) makes the program write per-function call counts in the `NODE_V8_COVERAGE` format when it ends, for `c8 report` ([#100](https://github.com/40oleg/nona/issues/100)).
- Added call-statistics builds: `--call-stats` (`compile({callStats: true})`) counts every call the program and its runtime make and prints the counts to stderr when the program ends, most frequent first ([#90](https://github.com/40oleg/nona/issues/90)).

### Benchmarks

- Added a real-world benchmark corpus: `node bench/real/fetch.mjs` downloads pinned libraries from npm and `node bench/run.mjs --real` runs them on Nona and the installed runtimes; it starts with acorn parsing its own source, 14 times slower than Node.js on the first parse ([#104](https://github.com/40oleg/nona/issues/104)). See [PERFORMANCE.md](PERFORMANCE.md#real-world-code).
- Added marked to the real-world benchmark corpus (`bench/real/marked.mjs`): it renders a 200-section Markdown document ([#110](https://github.com/40oleg/nona/issues/110)).

### Documentation

- Added the documentation site on GitHub Pages: https://40oleg.github.io/nona/ ([#49](https://github.com/40oleg/nona/issues/49)).
- Translated the documentation site into Chinese, Hindi, Spanish, French, Arabic, Bengali, Portuguese and Russian ([#58](https://github.com/40oleg/nona/issues/58)).
- Added a playground to the documentation site: the compiler runs in the browser and produces a Windows or Linux executable to download ([#56](https://github.com/40oleg/nona/issues/56)).
- Published the performance comparison with Node.js, Deno and Bun on the documentation site, with startup time, executable size and memory on the home page ([#55](https://github.com/40oleg/nona/issues/55)).
- Added the [roadmap](docs/roadmap.md) from a review of the V8 blog, with the planned target architectures ([#64](https://github.com/40oleg/nona/issues/64)).

### Development

- Native test runs retry removing their temporary directory and no longer fail when Windows keeps a just-exited executable locked ([#78](https://github.com/40oleg/nona/issues/78)).

## v0.7.0 — 2026-10-01

- Added the global `process` object (`argv`, `env`, `exit`, `exitCode`, `execPath`, `cwd`, `platform`, `arch`, `pid`) and `node:process`/`nona:process` ([#23](https://github.com/40oleg/nona/issues/23)). See [process](docs/process.md).
- Added a synchronous `nona:fs`/`node:fs` subset, global `TextEncoder`/`TextDecoder`, and Linux system call declarations in `nona:ffi` ([#22](https://github.com/40oleg/nona/issues/22)). See [file system](docs/fs.md).
- Added native function calls through the built-in `nona:ffi` module and curated `nona:win32` declarations ([#20](https://github.com/40oleg/nona/issues/20)). See [FFI](docs/ffi.md).
- Counted coroutine stacks towards the collection threshold and added stability tests for long-running programs ([#26](https://github.com/40oleg/nona/issues/26)).
- Added an event loop with `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `queueMicrotask` and `performance.now()` ([#21](https://github.com/40oleg/nona/issues/21)). See [host APIs](docs/host-apis.md).
- Made typed array element access, named property lookups on typed arrays, `set` and `apply` with array-likes fast ([#31](https://github.com/40oleg/nona/issues/31)).
- Added Windows resources: `--icon`, `--manifest` (default manifest for GUI programs) and `--version-info` ([#25](https://github.com/40oleg/nona/issues/25)).
- Added `--subsystem console|windows` for GUI programs without a console window; `console.log` drops output when no standard output is available instead of terminating ([#24](https://github.com/40oleg/nona/issues/24)). See [Windows executables](docs/windows-executables.md).
- `eval` with source text known at compile time (string literals, literal concatenations, variables only assigned such constants) is compiled ahead of time with PerformEval semantics: caller scope for direct eval, EvalDeclarationInstantiation for sloppy declarations, completion values, Annex B.3.3.3, and global scope for indirect forms. Run-time computed sources keep the documented `EvalError` exception.
- `Function`/generator/async function constructors are compiled ahead of time when called through variables, `Object.getPrototypeOf(...).constructor`, or literal-source subclasses; run-time sources are converted with ToString before the exception.
- Deep recursion throws `RangeError` ("Maximum call stack size exceeded") instead of terminating the process.
- Objects with long property lists get a hash index; Linux heap allocations use a size-class allocator instead of one `mmap` per object.
- Annex B call-expression assignment targets and RegExp `\c` escapes; TypedArray element writes and descriptors on detached or invalid targets follow the pinned Test262.
- `scripts/test262-audit.ps1`/`.sh` and `scripts/test262-summary.mjs` run and classify full pinned Test262 audits. See [0.17–0.20 status](docs/history/status.md).

This release closes the ES2020 roadmap (0.17–0.20) with documented exceptions: `eval` and `Function` with source text computed at run time, other realms for a few constructors, and post-ES2020 semantics. Full pinned Test262 on Windows x64: language 17298/17337, built-ins 15491/15559, Atomics 268/268, Annex B 996/1016. See [0.17–0.20 status](docs/history/status.md).

## v0.6.0 — 2026-09-30

- Integrated the ES2020 expansion from [PR #5](https://github.com/40oleg/nona/pull/5): Date/JSON, BigInt, RegExp/String integration, buffers and typed arrays, shared memory and Atomics agents, collections, Proxy/Reflect, and Promise jobs.
- Added async functions/generators, modules and dynamic imports, `with`, realm support, tail calls, and related language/runtime corrections within the documented limits.
- Expanded native Windows/Linux and pinned Test262 coverage, and cached the runtime/prelude code-generation image.
- Updated package and CLI versions together, and corrected sort tests to verify effects without requiring Node.js's implementation-specific comparator call count.

This is an experimental subset release. It does not close the full ES2020 conformance gate. See [v0.6 status](docs/history/v0.6-status.md) for validation, dynamic-source exceptions, cross-realm gaps, and large-array performance limits.

## v0.5.0 — 2026-09-30

- Added independent String operations, Unicode 17 normalization, and canonical-aware locale comparison.
- Added Number formatting, ES2020 Math methods, and URI encoding/decoding globals on Windows/Linux x64.
- Verified compatible examples on both targets, Unicode normalization, and pinned String/Number/Math catalogs. See [v0.5 status](docs/history/v0.5-status.md).

## v0.4.0 — 2026-09-26

- Extended the ES2020 Array methods for the supported runtime types, including `concat`, `flat`, `flatMap`, stable `sort`, `toLocaleString`, species handling, and `Symbol.unscopables`.
- Added global `parseInt` and `parseFloat` with Number aliases, and fixed Array iterator completion after source growth.
- Reduced numeric index formatting allocations so million-element sparse Array operations complete without the previous timeouts.
- Expanded pinned Test262 coverage and Windows/Linux native examples. See [v0.4 status](docs/history/v0.4-status.md) for results and deferred dependencies.

This remains an experimental subset release, with the remaining ES2020 work scheduled through v0.20.

## v0.3.0 — 2026-09-26

- Added standalone Linux x64 ELF output with direct syscalls, native compatibility examples, and a Linux CI job.
- Extended the supported language subset with default and destructuring parameters, array/object/call spread, classes and inheritance, generators and `yield*`, and tagged templates.
- Added selected Math, String, Array, and global numeric built-ins; expanded Symbol, iterator, and object behavior.
- Extended precise GC to suspended generator stacks and new runtime objects, with native stress tests.
- Expanded Windows regression and pinned Test262 smoke coverage. See [v0.3 status](docs/history/v0.3-status.md) for measured results and remaining gaps.

This is an experimental subset release. It does not complete ES2020; `eval` and dynamic Function constructors remain documented exceptions.

## v0.2.0 — 2026-09-26

- Added arrows, rest parameters, untagged templates, Symbols, `for...in`, `for...of`, iterators, and selected built-ins for the Windows x64 target.
- Established the [ES2020 completion contract](docs/es2020-contract.md) and a pinned Test262 smoke baseline. See [v0.2 status](docs/history/v0.2-status.md).

## v0.1 — 2026-09-24

Initial public development release.

- Compiles the documented JavaScript subset to standalone Windows x64 PE executables.
- Emits x86-64 machine code directly and includes a small native runtime and precise mark-and-sweep garbage collector.
- Supports functions, closures, objects, arrays, descriptors, strict mode, exceptions, exponentiation, nullish coalescing, and optional chaining within the documented limits.
- Includes a command-line compiler, examples, compatibility programs, and native execution tests.

This release is experimental and does not implement complete ECMAScript or Node.js compatibility. See the [language support matrix](docs/history/language-support.md) for exact coverage.
