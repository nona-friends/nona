# Retained GUI fixtures

For #692, `multiline_desktop.py` runs the separate production-compiled
[`gui-multiline.linux.mjs`](../../../site/samples/gui-multiline.linux.mjs) sample.
It reuses `desktop.launch` display/process ownership, bounded live AT-SPI queries
and XTest/Weston seat input. `clipboard_peer.py` owns a separate GTK window in
the same private desktop session. Its stdin supplies clipboard source data;
all pastes into Nona and the peer use real Ctrl+V. No Nona test input endpoint,
AT-SPI editing action or clipboard read shortcut can satisfy acceptance.
`multiline_receipts.py` admits the 23 required scenarios only after launcher
cleanup, native text/selection, observed backend/scale, production image/source,
physical input and external paste evidence. `test_desktop_multiline.py` rejects
missing/foreign/incorrect evidence without a display. See the
[commands, artifacts and pending hosted status](../../../docs/gui.md#multiline-desktop-acceptance-692).
The existing entry driver and its matrix remain required alongside this fixture.

GTK 4.14's `GtkAccessibleText` dispatcher does not provide character extents
or point-to-offset queries. The driver clicks inside live Component bounds and
reads the resulting native caret to observe visible text and word wrapping.
Append/trim/follow cases verify caret and selection retention before these
deliberately selection-changing probes. Repeated clicks at the same viewport
point must resolve to the same retained text, with offsets adjusted for trimming.
Every hosted row also records `capabilities.json`: on GTK 4.14, a real negative
`GetCharacterExtents` call must return `NotSupported`; a timeout or other error
fails. It never sends the unhandled `GetOffsetAtPoint` request. This capability
check does not skip any physical acceptance scenario.

`password_entry_probe.py` is an independent hosted-only AT-SPI/XTest observer for
the compiled [`password-entry.mjs`](password-entry.mjs) Nona application,
[#693](https://github.com/40oleg/nona/issues/693). `build-password.mjs` uses the
production compiler in both GC modes; no Python GTK subject substitutes for it.
The `password-contract` job in `gui-desktop.yml` owns its private Xvfb/D-Bus
session and uploads package versions and redacted confidentiality/input results.
It uses only fixed synthetic values; no real credential input is accepted.
Any exposure or incomplete input/lifecycle observation fails the job. A
private native buffer keeps plaintext out of the widget's accessible editable;
the observer checks masks before redaction and uses ordinary-entry positive
controls. Test-only FFI getters read the live native protection flags. See the
[contract and evidence limits](../../../docs/gui.md#native-password-entry-693).
The small evidence-handler regressions can run without GTK or a display:

```sh
python3 -B -m unittest discover -s tests/fixtures/gui -p test_password_contract.py -v
```

Issue #694 adds `scroll_desktop.py` and `site/samples/gui-scroll.linux.mjs`.
`desktop.py launch --scroll-acceptance` reuses the isolated display/process-group
owner and selects the scrolling driver. The `scrolling` hosted job builds the
production ELF, drives wheel input and both scrollbar axes through XTest/Weston,
checks focused keys and append/end/shrink, and retains a screenshot, input/events,
binary hash and `SCROLL-PASS.json`. Weston additionally supplies a finger-source
fractional axis via its native seat. No driver calls an application JS handler.
All eight backend/scale/GC rows must succeed before claiming hosted scrolling
acceptance; no receipt is supplied by compile-only or native GTK-double probes.

The small controls driver uses its complete independently live 29-node snapshot
to prove startup control presence and retain only reference/ancestry hints.
Normal observations and input still perform fresh native validation; known
ancestor reads may overlap identity/state reads within the same 32-operation
GIO admission cap, and final attachment follows ancestry. The 800 ms RPC,
eight-second observation, startup and application deadlines are unchanged.
The full chooser, child, IME, physical input and cleanup workloads remain in
both GC modes. See the [d758a0ea cost receipt](../../../docs/gui.md#small-controls-cumulative-work-at-d758a0ea-664)
for the original failed forced-GC outcome and controlled request/operation
comparisons; native acceptance on the reduction remains hosted work.

These fixtures belong to Nona and exercise #664. The two-screen interactive
application is [`site/samples/gui.linux.mjs`](../../../site/samples/gui.linux.mjs).
Stage 4's `desktop.py` owns the isolated display, D-Bus and application process
groups. `weston-input.c` injects native seat input on a disposable Weston 13
compositor and changes its live output scale; it must never be installed on a
person's desktop. `desktop-layout.json` independently specifies the sample's
initial logical bounds and device conversions at scales 1/2. The driver uses
the mapped surface's measured scale for those conversions. `desktop_receipts.py`
rejects incomplete observations; `test_desktop_receipts.py` tests those rejection
paths without a display. `build-desktop.mjs` explicitly selects compiler GC
instrumentation. `no-display.mjs` checks failure without a display and `console.js`
is the identical-source dependency/headless control for both compiler revisions.
See [installation, commands and pending receipt status](../../../docs/gui.md).

The full desktop fixture selects its budget from the actual production image's
hash-bound compiler metadata (`linux-x64`, `gcStress: true`), independently in
launch and direct drive. Verified forced-GC canonical runs use a 180-second
application watchdog and 255-second outer driver cap; ordinary/public execution
keeps 80/180 seconds. All canonical actions stay at eight seconds, application
startup at 60 seconds, and X display readiness at eight seconds. Inherited mode
tokens are cleared before spawning. Allocation negatives keep 80/180 seconds.
The instrumented desktop service replay uses 240/330 seconds for its own
application and driver caps. Its action and readiness limits remain 8/60 seconds.
The separate lifecycle
diagnostic keeps 240/360 seconds and remains non-acceptance; its accounting and
admission compare against the new forced-canonical contract. Historical hosted
recordings retain their original numbers and cannot admit a new-contract replay.

`environment.json`, `image.json`, application ready events and `driver-budget.json`
identify the selected mode/deadlines. The driver rejects a mismatched application
watchdog; the launcher rejects a late zero exit as well as timeout, and preserves
the original failure through cleanup/reporting errors. Display-free regressions
in `test_desktop_budget.py` and `test_desktop_diagnostic.py` exercise selection,
isolation, deadline boundaries and accounting. The physical matrix, instruments,
workloads, strict native receipts and release gates still require hosted validation.

`test_desktop_producer.py` evaluates the sample's actual spawn arguments and runs
its embedded Python producer in real subprocesses. Controlled sleep and parent
identity let 905 actual flushed, sequential stdout records cross the former
900-record cutoff in a fast serial check, then exercise parent loss. Separate
checks cover loss before startup, broken pipe and explicit termination/reaping.
The actual closed-reader pipe check runs on Linux; controlled `BrokenPipeError`
coverage also runs on Windows. This display-free module belongs to the existing
`test_desktop*.py` discovery and does not replace native desktop acceptance:

```sh
python3 -B -m unittest discover -s tests/fixtures/gui -p test_desktop_producer.py -v
```

Desktop geometry has three distinct sources. `layout.json` records retained
intent and its device conversion. `control-native.json` records actual GTK
`compute_bounds` queries of **both** interactive controls and each actual
`GtkViewport`, separately relative to the real `GtkWindow`. A separate native
`compute_point({0,0})` query records the control's CSS content origin.
The additional `content` queries resolve the real GtkWindow child and committed
render canvas with verified mapped ancestry, then independently measure both
actual controls and viewports in canvas coordinates. The original window-relative
fields remain unchanged. Canvas/semantic-child allocation and window transforms
are measured separately, including the raw GtkNative surface transform.
`control-atspi.json` preserves fresh raw WINDOW GetExtents plus role, name,
owned PID, object reference and live ancestry. `input.json` additionally retains
raw AT-SPI receipts for each pointer target. Those input rectangles are never
rewritten as border bounds. `control-allocations.json` contains exact independent
fixture comparisons for both native borders and viewports, including measured
scale conversion. The driver suspends the owned stdout producer during the initial accessibility
and geometry reads and leaves the GUI available to answer live GTK calls. The
production run then requires a fresh stdout receipt before physical input.
The exact content bounds translate measured window rectangles
by the independently measured, verified canvas origin. Direct canvas floats are
preserved with separate device-edge corroboration under the
[ordinary layout raster contract](x11-extent-7a539ba7.md).
Native receipts and raw AT-SPI observations are saved before
asserting their agreement.

[`content-origin-ee4643e5.json`](content-origin-ee4643e5.json) preserves both
original scale-1 ordinary-GC native, raw AT-SPI, complete accessibility and layout
receipts from run 46334866625. The decorated Wayland tree has 41 nodes; X11 has 33.
Tests keep hypothetical new root queries distinct from these raw historical data.
See the [public jobs, REST metadata and exact limits](wayland-geometry-ee4643e5.md).
[`content-extent-7a539ba7.json`](content-extent-7a539ba7.json) pins the later real
X11 scale-2 float discrepancy with the complete native and raw live control
queries, frame and surface, without duplicating the full accessibility tree.
The original inputs, full tree and source discrepancy are retained; see the
[public evidence](x11-extent-7a539ba7.md).
Wayland seat replies now retain actual xdg geometry, GDK surface dimensions and
injected surface/global points alongside the unchanged raw WINDOW rectangles;
screenshots remain full output captures. Native acceptance is still pending.

`allocation-tree.json` preserves the complete 33-node desktop tree from failed
job 141393030411 (source `3c8e6bbc60049cd55ba4f32fb5c03e5afd5c8aaa`),
including its actual interactive nodes and their shifted raw origins. The
original `work/desktop-d396432c` failures, screenshot and empty input receipt
remain untouched. The allocation tests label their hypothetical native query
returns explicitly; the original job did not collect native border queries.
They reject moved/shrunk widgets inside correct viewports, either wrong viewport,
missing controls and stale/foreign input identity. The full snapshot regression
replays every node in deterministic order; it does not prune the tree or extend
the 8-second snapshot/800 ms RPC deadlines. These tests and the managed/native
instruction data-flow checks do not establish hosted GTK execution. The full
X11/Wayland × scales 1/2 × GC off/on workload, pointer, IME, chooser and lifecycle
assertions remain required. Builds/native runs stay hosted; local checks are
small, targeted and serial.

With `build-desktop.mjs ... --allocation-negatives` and
`desktop.py launch ... --allocation-negatives`, the hosted matrix first completes
the full ordinary production workload. It then requires four deliberately faulty
native binaries from the same application source to reject the original fixture:
`input-move`, `input-shrink`, `run-move`, `run-shrink`. Test-only native commit
wrappers mutate the actual GTK child, never its scrolled wrapper/viewport.
They expose no product mutation API. Each negative keeps separate image hashes,
raw receipts and `REJECTED.json`; it can neither generate production `PASS.json`
nor compensate for a production failure. A wrong/missing fault or a moved/shrunk
viewport fails. All existing per-driver/watchdog deadlines remain unchanged.
Each negative starts a fresh display/compositor at the requested scale after
production cleanup, so the live-scale row cannot contaminate later scale-1
negative controls. The display-free launcher regression also rejects starting
negatives after a production failure.

The live-scale fixture keeps two real Weston outputs enabled before GTK starts
and moves the same view between them. See the concise
[original failure and pinned Weston/GTK analysis](wayland-scale-8b5d.md).
`test_desktop_scale.py` rejects static/stale frames, foreign callbacks, changed
geometry and cross-request evidence, and replays all 109 original surface samples.
The hosted `test_desktop_scale_native.py` loads the actual private module and a
public GTK 4.14 client. It checks static scales 1/2 and live 1→2→1→2, exact 820×700
geometry, unchanged surface/view, widget/surface scale, actual protocol
enter/leave/output-scale events, new completed presented frames and native close.
It retains raw protocol, output, client and compositor logs under
`work/gui-evidence/weston-scale-*`. Run serially on the hosted Ubuntu runner after
building `weston-input.so`:

```sh
NONA_WESTON_SCALE_TEST=1 python3 -m unittest discover -s tests/fixtures/gui -p test_desktop_scale_native.py
```

The native probe is skipped by default on display-free hosts; a skip is no native
pass. It neither replaces the Nona application matrix nor alters its deadlines.

For chooser three, the full application uses ordinary desktop operation on both
backends: Cancel the owned modal, observe its null result and continued
timer/Promise/stdout progress, then observe the still-mapped original
slot/session/surface before requesting native parent close. X11 retains
`wmctrl -i -c`; Wayland retains Weston's real desktop-surface close request.
`input.json` records `cancel-before-close` and the observed sequence boundaries.
Acceptance requires an application close, the next session's mapped native
lifetime and renewed background delivery before request four. Request four still
disposes the parent while its chooser is pending. See the
[failure evidence and GTK modality distinction](../../../docs/gui.md#native-desktop-parent-close-after-chooser-three-664).

Stage 3's `controls.mjs` and `drive-controls.py` exercise native controls,
AT-SPI roles/names, Unicode text, folder selection/cancellation and close/reopen
with background timers, Promises and child stdout. X11 additionally injects
pointer and keyboard input through XTest/xdotool, including GTK simple-IM
composition commit/cancellation across redraws. The chooser checks retain public
programmatic close/reopen while request three is pending, modal background
progress and parent disposal before late completion. The driver
retains raw output, accessibility snapshots and an injected-input trace per
backend/scale/GC mode under
`work/gui-evidence/controls-*`. These are configured tests, not a claim that
this Windows checkout has run a Linux desktop or a real IME session.

Both drivers use explicit AT-SPI character counts/ranges and retain independent
nonempty text observations, including actual values on mismatches. Discovery
JSONL traces survive first-lookup timeouts and distinguish PID, tree and role
filter failures. A bounded failure-only bus probe runs before owned-process
cleanup to separate an absent connection from unserved root/cache objects.
Controls stdout timestamps initialization, native events/mapping and real redraw
duration. These diagnostics supplement the unchanged input/chooser/disposal
acceptance; the remaining GC-on delivery failure requires hosted evidence.

The controls acceptance test compiles the real production fixture in both GC
modes. Only explicit `NONA_GUI_SERVICE_DIAGNOSTIC=1` requests an additional
**diagnostic-only** native recorder through `tests/helpers/gui-service-trace.ts`.
The bridge workflow exposes this as the manual `service_diagnostic` input.
PR #671 on the owned `40oleg/nona:nona/issue-664` branch automatically enables
the separate replay alongside the full bridge suite on opening, synchronization and reopening;
other PRs keep the ordinary bridge route without the replay.
The replay writes a separate `controls-*-service-diagnostic` evidence directory,
uses the driver flag `--service-diagnostic`, and retains its own source, image,
output and result identity. It has the same 180-second driver watchdog and
8/60/80-second lookup/ready/application bounds. Its success cannot change the
production result or assertions. Normal compiler/CLI builds do not contain
the recorder. Only the diagnostic driver preallocates `controls.service.bin` (8 MiB plus a 64-byte
header), and decodes it to `controls.service.json` after its normal process-group
cleanup, on success and failure. `controls.service-schema.json` maps numeric
phase IDs. MAP_SHARED stores survive killing the app; no application exit hook
or managed flush is required. The first 262,144 complete records are retained;
`dropped` counts overflow, and unmatched entries remain visibly incomplete.
The display-free `test_desktop_service_trace.py` executes the actual driver's success
and timeout/forced-kill teardown with substituted processes, and checks the
decoded interrupted poll. Native recorder execution still needs hosted Linux.
The cross-link regression checks every stack-map table's original code-base
relocation in both GC modes while calls, direct entries and stored callable
identities use recorder wrappers. Safepoint offsets still belong to the original
function bodies.

The next production run, [46293745475, job 141442934915](https://github.com/40oleg/nona/actions/runs/46293745475/job/141442934915),
at `235c57ec` passed the entire ordinary driver. Both modes made complete
29-node/157-query snapshots. Forced GC passed the Unicode edit, toggle, physical
pointer delivery, Tab/Shift+Tab focus, Return/Space activation and consumed
Control+s. Its first failed observation was the **empty committed input** after
a successful real `SetTextContents("")`, before any IM composition. Raw receipts
remain unchanged under `work/bridge-235c`.

Times below are milliseconds since the stressed application's launch at Unix
`1795976106145`; the JSONL uses the same monotonic clock as the native recorder.

| Boundary                                            |     Since launch (ms) |
| --------------------------------------------------- | --------------------: |
| Fixture construct-start                             |                  2695 |
| Deadline timer registration start/end               |           23574–23623 |
| Driver observed ready                               |                 23689 |
| Complete snapshot start/end                         |           34956–37678 |
| Unicode input observed / live text observed         |         43091 / 44605 |
| Checked true / Return / Space observed              | 54963 / 82394 / 85730 |
| Shift+Tab focus / consumed shortcut observed        |         86830 / 86862 |
| Fresh live entry lookup returned before clear       |                 87946 |
| Post-clear empty-input observation started          |                 89058 |
| Exact eight-second observation failed, process live |                 97058 |
| Cleanup began, process live                         |                 97086 |
| Initial application deadline, approximately         |         103574–103623 |

The 80-second timer starts after initialization. Cleanup
preceded that deadline by about 6.5 seconds; the 180-second driver watchdog did
not fire. Existing receipts end before the driver's SIGTERM/reap; they do not
prove the final application/child status. Stderr contains neither `controls
deadline` nor a crash. `redraw-end 66,67` follow `shortcut`, but lack absolute
timestamps. Individual redraw bodies cost about 181–188 ms; that is not the
duration of a whole timer/child/GUI turn. Startup includes about 3.34 seconds in
lazy environment access and 13.36 seconds in spawn. The shell child's loop has
no separate deadline and belongs to application/process-group cleanup.

These receipts do **not** establish a native bug. The live text was last read
after the Unicode edit, before intervening native keyboard/pointer work. There
is no before/after-clear text, callback, FIFO or managed rejection evidence.
Clearing an already-empty entry may be a successful no-op. A changed entry with
an absent callback, muted/full reservation, queued backlog, generation/revision
rejection or long GTK/managed work would require different repairs. Production
`changedCallback` reserves a native FIFO record before duplicating committed
text; `take` copies/releases it; managed `poll/run` checks session, attachment,
epoch and revision before `acceptControlState`/`deliverElementEvent`. Background
label-only paints do not set entry text, and accepting input does not increment
its application revision. No implementation mismatch has been demonstrated.

The **diagnostic-only** replay now retains live committed CharacterCount/GetText
and the exact owned object reference before/after both edits, plus one bounded
failure observation, call/return markers, stdout progress tails and signal/reap
timing. Each additional text observation has one 800 ms budget, no retries and
no acceptance authority. Its RPCs can perturb scheduling and consume application
lifetime; canonical runs issue none of these additional text queries.
`gui-input-trace.ts` adds native scalar snapshots to the existing private recorder:
control widget/owner/id/epoch/generation/revision/muted state, owner generation/
closing state, reserve result/count, FIFO head identity/code/revision,
successful taken packet identity/code/revision and setter widget identity.
It records no text bytes, text pointers, text lengths or printable key payloads.
Empty takes never report stale packets. Managed accept/deliver entry/exit phases identify
progress beyond the actual rejection guards; existing GUI/GLib/timer/child/
background phases delimit intervening work, including forced-GC cost. No managed
observer runs inside a native callback. Pointer values are diagnostic identities,
not authority to act on a control. Every named pair stores its first value in
`arg` and second in `detail`. Raw records/schema and decoded events remain in
the uploaded artifact. Decoded `observations` correlate the original wait
intervals separately from extra failure probes and cleanup; overflow censors
correlation at the final retained record.
The setter phase covers Nona's GTK thunk; AT-SPI's internal setter is observed
through the driver's call receipts and the production changed callback.

The smallest hosted follow-up is the next PR #671 synchronization. The bridge
workflow is absent from default `main` at `7cd3f00`, so a manual dispatch cannot
bootstrap this evidence; the PR event uses its merge tree. Once available on
default main, manual **GUI window bridge** with `controls_witness: true`
selects a reduced route. Both routes run the complete, uninstrumented production
controls driver in both GC modes and one separately identified trace replay per
mode. Normal PR pushes keep the full bridge suite; only the explicit manual
witness selects the controls/recorder and stream/font regressions. The eight-row desktop matrix remains
unchanged. Both runs retain source/image/result/stdout/stderr, input/complete-tree
receipts, and the trace directory on failure as well as success. A trace pass
cannot repair a canonical failure. The helper saves the canonical result and runs
the independent replay before asserting the canonical status. Node's serial test
runner continues to the other GC mode after a failed test; `pipefail` keeps the
step red and `always()` uploads the entire evidence root. There is no bail,
continue-on-error, retry or native assertion change. Four unchanged 180-second
driver watchdogs total 12 minutes. The shell allows 25 minutes with replay:
the original 10-minute full-suite allowance, six one-minute render probes, the
two additional three-minute driver slots and three minutes of compile/link
headroom. The 35-minute job leaves 10 minutes for hosted setup and
artifact upload. Runs without diagnostic replay have a 20-minute shell limit;
manual `service_diagnostic` also gets the replay budget. A shell/job
timeout still fails visibly and retains available receipts; it establishes no
native pass. This route has been prepared, not dispatched.

Canonical native stdout/stderr files, all controls receipt text IO and service
trace schema/discovery decoding explicitly use UTF-8, including display-free
fixtures. Windows Python 3.12.15 with UTF-8 mode off and default cp1252 must retain
the genuine Japanese, combining text and emoji; no global encoding override is
required. The regression executes both canonical and diagnostic failure paths.
After diagnosing the first failure, later IM commit/cancel/redraw, ordinary
insertion, all four chooser outcomes, modal progress, close/reopen, disposal,
late-event rejection, child/timer/Promise progress and normal exit still must
pass inside the original application/driver bounds. Desktop acceptance shares
the same input FIFO and managed delivery path and also exercises preedit across
child-stdout redraws; its distinct failures must not be treated as already fixed.

Provenance SHA256 (discovery JSONL, then application stdout):

- GC off: `2383a789010c652d3d30b49f0743c0834e2982ab847506558771fa2884ce583d`,
  `5fcddfbd04461080db63065d0000b8ff74152cb31b649ca176b5c433f4b939c4`.
- GC on: `4f89d306f947388d9a11486be11c0bb0714f3166d5391fe8a65195044de3b12f`,
  `8077644f44dc4cbaa1b1cb07cfb7ff50cdffb78e115ca8d8a9b7686dab72860f`.

Both desktop drivers share `desktop_accessibility.write_snapshot` for complete
passive evidence. It pipelines at most 32 real GIO requests on the existing
connection, with five live reads per node and snapshot-local parent metadata.
Every child edge, Parent, role, state and extent remains required; start/end
root identity and PID validation remain independent. Output keeps depth-first
child order regardless of reply order. The eight-second total and 800 ms RPC
limits remain, with depth 24 and at most 4096 nodes. Missing/late replies or
stale/foreign/defunct objects fail with incomplete receipts and cancellation.
Production cleanup consumes outstanding cancellation results on the default
GLib context within a separate 100 ms / 256-iteration teardown bound, including
after budget exhaustion. It admits no new requests or acceptance results and
freezes query evidence before dispatching cleanup. Missing callbacks cannot
hang teardown; exceptionally late callbacks cannot change saved evidence.
No passive data authorizes actions or physical input. `snapshot-tree.json`
preserves the full 29-node ordinary-GC production tree from `d396432c` for
deterministic Windows/display-free tests;
its simulated latency results do not establish hosted GTK success. Both GC
modes and the eight desktop configurations still need real hosted proof.

The production follow-up `46288541525`, job `141426627526`, at `b4bdfc24`
failed earlier: forced GC exhausted the **first** Service name lookup before
any complete snapshot or input. `work/bridge-b4bdfc24` retains that failure and
the completed ordinary controls driver. Readiness preceded the lookup; the
owned tree appeared 911 ms into its existing eight-second wait. Discovery then
spent 7089 ms on serial requests, reaching 19 nodes/18 edges with 15 GetChildren
calls and six cache attempts (missing, then 3/5/10/14/17 rows). Ordinary discovery
found the entry in 401 ms at 21 nodes/20 edges with two cache attempts. The
earlier stressed snapshot failure is therefore a different failure point.

General wire discovery now shares the snapshot pipeline's bounded GIO result
ownership and cancellation lifecycle. It looks ahead at most eight metadata
jobs and eight parent lists, consumes candidates in deterministic tree order,
and refreshes partial caches concurrently. Modal filesystem containers stay
deferred, indexed fallback stays lazy, and the original libatspi path remains.
Independent current name/numeric role/state/PID validation reads overlap;
dependent Parent links and final current root attachment remain mandatory.
Cache ref/owner/parent rows and traversed live edges supply at most 25 ancestor
identities per candidate. Validation pipelines at most four live Parent requests
on that path through the same GIO owner, consumes actual replies in chain order,
and rejects changed, foreign or cyclic links. Missing hints use the existing
serial live fallback within the same deadline. A successfully checked path can
guide repeat actions/focus, but every Parent is read again before input. Root
GetChildren remains fresh after the last dependent read; no cached link proves
attachment. Snapshot's separate start/end guard remains unchanged.
Retained modal controls also recheck the exact scope identity and MODAL state
before input. Discovery reserves capacity for validation so combined outstanding
requests stay at most 32. Early success cancels speculative work without waiting
for unrelated replies; cancellation cannot extend the acceptance deadline.
Shared admission spans observations and connections, including synchronous wire
calls. Undelivered callbacks retain capacity after bounded teardown until their
results are consumed by `call_finish()`; exhaustion fails closed. Cancellation
exceptions still attempt bounded draining and remain failures. Tests assert
production cleanup before dispatching callbacks themselves, and repeat lookups
with cancellation callbacks undelivered before checking late capacity recovery.

[`discovery-tree.json`](discovery-tree.json) copies the complete ordinary tree,
both initial lookup observations and stressed ready/wait timestamps, with SHA256
provenance for the production JSONL files. The single-threaded clock regression
uses the observed service intervals and cache sizes, with explicitly simulated
60 ms service opportunities. Cache rows grow in captured discovery order; the
first 17 cannot reveal the target. Before Parent pipelining it freshly validated node 21 in
6229 ms (7140 ms including registration) and repeats in 6120 ms, peaking at nine
outstanding requests. Running that same regression against the original helper
fails on an absent result at the unchanged deadline. These model results do not
establish hosted GTK success. Additional regressions retain the wide-tree cases
and cover reordered, stale, foreign, malformed, hung and late replies, failed
cleanup, cancelled early stops, live focus and modal identity changes. Complete
snapshots still require every live result and retain their original bounds.

[`parent-read-windows.json`](parent-read-windows.json) preserves both `d48fac49`
final validation tails and raw-file SHA256 provenance. Production validated the
candidate metadata, then spent 138/283/276 ms on three successful Parent reads;
the fourth exhausted the original deadline. The diagnostic tail independently
records the same failure stage. Its timeout does not establish a fourth service
window. The regression maps each tail's three successful completion windows to
the full 29-node captured tree, retaining all already-spent lookup time. One
simulated server thread spends 1 ms per queued reply; the first possible reply
after the censored fourth wait is modeled after the original deadline. These
dispatch assumptions are explicit model inputs, not measured GTK throughput.
Both cache and live-tree hints validate in 720 ms (721 ms including repeat
GetExtents), while the original serial path times out. Six actual Parent replies
and final root attachment remain required. The tests check the initial hints
before any successful validation, repeat focus, 28 occupied discovery slots,
missing/stale links, hung/late replies, delayed cancellation, the unchanged
800 ms RPC/25-edge caps and frozen failure receipts. Native success is pending.

Records contain CLOCK_MONOTONIC nanoseconds, phase ID and two numeric scalars:
native GUI operation/requested idle milliseconds, GLib iteration result or
requested sleep microseconds. Managed GUI service/poll/run, child poll/run, timer
poll/dispatch and fixture background entry/exit delimit the allocation/callback
work between native polls. There is no observer callback, per-event managed
allocation/formatting, input/environment capture, extra thread or GTK thread
transfer. Each record costs a clock syscall and bounded native stores. The
sleep wrapper additionally checks default-context readiness immediately before
sleep, on the owning thread, without dispatching it. `sleeps.pending_before`
detects sleeping over already-ready GLib work; false does not exclude work
arriving during the sleep. Instrumentation overhead has not been measured.

The decoded `queries` correlate every existing driver request interval with
outside-poll gaps, native iteration time/dispatched count, sleep time, poll
count and zero-budget poll count. Raw phase events allow attributing gaps to
managed child/timer/background work. A long unfinished iteration differs from
an idle pump (completed iterations returning false). Timely nonempty dispatch
during a timeout narrows the investigation to GTK/GDBus handling; it does not
identify an individual GLib source or prove that a reply was sent. This is
diagnosis, with no acceptance claim. Operation-12 service-only opportunities
are included in gap/request correlation alongside operation-3 polls.
`unfinished_iteration_ms`/`unfinished_sleep_ms` are censored observation
intervals through the driver's last live cleanup observation, not completed
service durations. Overflow limits all correlation to the last retained event;
`capture_status: empty` means no native service evidence was captured.

The GUI desktop workflow runs a separate job on PR #671 or when its
manual `service_diagnostic` input is enabled. This job runs one
X11/scale-2/GC-on replay in an independent job. It builds
the unchanged `site/samples/gui.linux.mjs` via `build-service-diagnostic.mjs` and
writes `desktop.service.bin`, its schema and decoded JSON beside the separate
image, source, discovery and stdout receipts. Phases include the actual stdout
callback, StringDecoder, appendLog, layout/packet writers and native text drawing.
The 33-node snapshot, 800 ms per-call cap, eight-second observation budget and
real child/rendering workloads remain authoritative. The replay writes
`DIAGNOSTIC.json` only if its own full assertions succeed; it cannot write a
canonical `PASS.json` or overwrite canonical evidence. Overflow and unfinished
phases retain their existing censored/unfinished meaning. No hosted replay has
yet established that batching fixes the pre-input scale-2 accessibility gap.

The separate `xtest-input` hosted job runs `xtest_click.py` with real GTK windows
under two-screen Xvfb. Both scales exercise stationary and moving pointers,
nonzero origins, wrong coordinates/screen, focus theft, overlapping foreign
windows, distinct XIDs and destroy/reopen. It records actual gesture/button
delivery and application focus, including absence of delivery after rejection,
in `gui-xtest-input/receipts.json`. It does not replace canonical Nona input or
focus receipts, or any of the eight desktop rows. Additional Openbox-decorated
cases require translated client origins, client-local pointer positions and real
GTK pressed/released/clicked events at both scales. The shared click helper uses
one three-second deadline for motion, verification and physical click; subprocess
timeouts use only the remaining budget. It never uses xdotool's departure wait
or a window-directed synthetic click. On this private fixture display, the
Python-Xlib helper translates the owned client's `(0,0)` to its screen root
before motion; a second call queries the pointer and its mapped X window path.
Each call has an 800 ms cap inside the same deadline. The target must be on the
path at the verified device point and report the requested client-local point
with unchanged native geometry; the legacy
`getmouselocation WINDOW` is a WM_STATE-derived value kept only for diagnostics.
The helper's failure traceback retains expected/observed screen and device point,
expected XID, raw root/child XIDs, mapped path and exact stage. Native receipts
preserve the attempt even if the GTK event assertion fails. The hosted jobs
install test-only `python3-xlib`; this adds no application dependency.

Those four hosted installers share `install_ubuntu_deps.py`. It copies the
runner's APT sources into a temporary configuration, retaining suites,
components, architectures and signing options. Direct Ubuntu archive URIs become
APT `mirror+file` lists: the original URI has priority 1, followed by
`https://ftp.osuosl.org/pub/ubuntu/` at priority 2. For the runner image's
`mirror+file:/etc/apt/apt-mirrors.txt` URI, the installer instead stages a readable
job-private copy of that list. It preserves the original bytes, entries, metadata
and priorities (cloud archive 1, archive 2, security 3), then appends the independent
mirror once at a strictly lower priority (4 for that list). An existing unrestricted
fallback at a lower priority is retained without duplication. Only the private
source copy points to the staged list. It omits the runner's Microsoft Noble
product feed from GUI package setup. Other mirrorlist URIs are left alone. Ubuntu
[lists this mirror](https://packages.ubuntu.com/da/noble/all/python3-xlib/download);
APT's [native mirror transport](https://manpages.ubuntu.com/manpages/noble/man1/apt-transport-mirror.1.html)
fails over per file, with one retry and 15-second HTTP/HTTPS timeouts. APT still
authenticates the archive metadata and checks each selected package's filename,
size and digest. Missing or unsupported runner lists, unusable fallback priorities,
absence of active supported Ubuntu sources, and update or install failure fail
setup. System source files and mirrorlists,
requested dependencies and the separate headless/Ubuntu 20.04 route are unchanged.
`test_desktop_apt.py` checks the exact Noble runner layout for both AWS and Azure,
metadata preservation, readable private copies, unchanged originals, direct-URI
compatibility and failure propagation. Its hosted Linux transport fixture starts
with that same deb822 URI and three-entry list, then maps the staged URI locations
to loopback while retaining their priorities. Real APT checks the healthy primary,
failover after all three original mirrors lack the payload, and rejection of a
corrupt fallback using an independent expected hash. This small fixture tests the
transport and digest checks; signed index authentication remains with production
`apt-get`. Native APT integration runs only on hosted Linux.

Xvfb startup waits for its `-displayfd` notification before a genuine `xdpyinfo`
check within the same eight-second budget. See the concise
[faa2ae93 failure analysis](x11-openbox-faa2.md); hosted validation is pending.
The c0998c82 bridge and independent 7a539ba7 XTest failures reached the old
pre-click equality without logging its failing XID; see the
[existing failure discussion](../../../docs/gui.md#buffered-fifo-and-stationary-pointer-failures-at-5b0dc435-664).
These real-display cases have not run on
the Windows host; their hosted outcome remains pending.

- `layout.json`: independently specified logical bounds at 200×120 and 240×160.
- `pixels.json`: analytically specified interior ARGB pixels for clipping,
  drawing and the image, replayed by real Cairo at device scales 1 and 2.
  Text checks use an ink-area bound instead of requiring identical rasterizer
  antialiasing across graphics-library releases.
- `pixels.png`: Nona's 2×2 red/green/blue/white RGBA image, reproducible with
  `node tests/fixtures/gui/make-pixels.mjs`.
- `Abel-Regular.ttf`: Abel from the [Google Fonts repository](https://github.com/google/fonts/tree/3b99d83d2625944fc0b8bd328d793fa819b92381/ofl/abel),
  pinned to commit `3b99d83d2625944fc0b8bd328d793fa819b92381`.
  SHA-256: `8809dcad25318225052f88333e208c5aad4adcb7b2c934c135735ec19aa410b4`.
  Distributed under the adjacent [SIL Open Font License](OFL.txt).
- `retained.mjs`: bounded rendering, update, resize, scrolling, removal and
  close/reopen fixture. Copy the font and PNG beside the built executable.

`tests/gui-elements.test.ts` runs wrapper and executable native doubles on
Windows/Linux x64 in both compiler GC modes. With `NONA_GTK_GUI_TESTS=1` on
Linux x64 and a display, it additionally compares real Cairo replay with
`pixels.json`, checks local font/image loading and failed-load rollback, and
captures before/after removal and reopening. Capture helpers exist only in
test composition. The checked-in expected values are never regenerated by
the production layout or rendering implementation.

## Fourth chooser after reopening (#844)

The [Wayland scale 2 GC job](https://github.com/nona-friends/nona/actions/runs/51941016405/job/160693610879)
on PR #796's merge `1803af90` failed **after** discovery. According to
[#844](https://github.com/nona-friends/nona/issues/844), the
[failed row](https://github.com/nona-friends/nona/actions/runs/51941016405/artifacts/17935312969)
recorded results 1–3, close at event 374, reopen at 378 and continued progress.
The button lookup succeeded in 6,908 ms with 112 queries. The next live
`Properties.GetAll` timed out in `component_receipt` before input. Request four
never opened. The driver ended at 203.84 s within its 255 s limit.
[Scale 1 with GC stress](https://github.com/nona-friends/nona/actions/runs/51941016405/artifacts/17935138412)
and [scale 2 without it](https://github.com/nona-friends/nona/actions/runs/51941016405/artifacts/17934263452)
reached request four and normal exit on the same merge.

The forced Wayland lookup allows 16 s across attempts. Each `find` has at most
8 s. When a live candidate wins, closing `wire_search` cancels speculative
work. A callback still occupies its shared slot until `call_finish`. The
component check starts a separate 8 s budget, repeats validation and PID
ownership, then reads raw WINDOW bounds. The final `validate_input` repeats
live identity, state, ancestry and root attachment after focus. Neither step
retries a failed validation. A lookup's total query count cannot tell us how
many requests were still outstanding at that boundary.

### Display-free comparison

Run `python -B -m unittest -k reopened_chooser test_desktop_accessibility.WireDriver`
from this directory. On Windows with Python 3.13.14, the deterministic
`SnapshotBus` and `SnapshotContext` started with just the root and reopened
frame exported. Live traversal exposed the button and seven silent siblings.
Ordinary replies took 10 ms. The small tree took 100 ms and 26 lookup queries
with immediate cancellation, or 200 ms with delayed cancellation. Both
component checks took 40 ms. Peak asynchronous activity was 13 calls.

Adding 79 earlier siblings raised the peak to 15 calls and the query count
to 112, of which the trace retained the latest 32. This matches the reported
count only. We do not know the original tree shape or service intervals.
The wider tree gave these simulated times in milliseconds.

| Discovery cancellation delay | Lookup | Slots still occupied | Component with 10 ms GetAll | Missing GetAll | GetAll due at 950 ms |
| ---------------------------: | -----: | -------------------: | --------------------------: | -------------: | -------------------: |
|                            0 |    190 |                    0 |                    40, pass |      800, fail |            900, fail |
|                          115 |    290 |                    7 |                    40, pass |      800, fail |            900, fail |

The extra 100 ms in the second lookup was bounded discovery cleanup. Both
failure cases rejected the RPC at 800 ms and sent no pointer input. The late
case spent another 100 ms in teardown and retained one validation slot until
the callback arrived. The frozen failure stayed unchanged. A reply delivered
at the cap in the final check also failed.

Delayed client callbacks alone did not reproduce the timeout. The model
does not measure GTK's service queue, already dispatched server work, GLib
dispatch under forced GC or compiler effects. The original cause remains
open. Discovery scheduling and all acceptance deadlines are unchanged.

### Hosted evidence still needed

Run the [GUI desktop acceptance workflow](../../../.github/workflows/gui-desktop.yml)
on the integrated revision for Wayland and X11 at scales 1 and 2, GC off
and on. In `gui-desktop-wayland-2-on`, match `environment.json` to the tested
commit and compare the last successful button lookup in `discovery.jsonl`
with both `click-validation` phases for `chooser_request: 4`. Check admission,
cancellation, the GetAll callback and timing against the other rows. Confirm
physical input, all four outcomes, progress, disposal, normal exit and cleanup
in the original receipts. Retain any failures for independent review before
merge. PR #796 needs its own integrated run.

## Window metadata fixtures (#698, step 1)

`build-metadata.mjs` compiles `window-focus.mjs` and `window-activation.mjs` into
separate production ELFs. `window_metadata.py` owns private X11/Openbox or
Wayland/Weston displays, sends keyboard/compositor-seat input, and records title,
allocation, control-focus and top-level activation receipts. The return fixture
uses `metadata_peer.py` as a separate real GTK application. `test_desktop_metadata.py`
rejects missing activity edges, unowned events, control-focus/activation confusion,
unobserved title changes and undersized allocations. Workflow rows cover both GC
modes; their compositor evidence must be obtained after the coordinator pushes.

## Modal confirmation fixtures (#698, step 2)

The metadata builder also compiles `confirmation.mjs`. `confirmation.py` reuses
private hosted display ownership for Enter, Escape, explicit acceptance, removed,
disposed, disabled and reattached invokers, owner close and owner disposal.
Physical XTest/libweston seat keys and repeated owner pointer/hotkey attempts
verify background suppression and Tab confinement. Native AT-SPI focus is queried
independently after completion. Timer/Promise/filesystem progress and exactly one
synthetic destructive action after explicit acceptance are required receipts.
`test_confirmation.py` rejects unsafe defaults, duplicate delivery, escaped focus,
incorrect backend/PID and stalled progress. Both GC modes run on X11 and Wayland at scales 1/2
in `gui-desktop.yml`; real desktop results remain pending hosted execution.
CPU ownership/callback and GC probes live in `tests/gui-controls.test.ts` and
`tests/helpers/gui-confirmation-native.ts`. They also check late close/reopen
completion, cancellation before delivery, unrecycled requests and stale epochs.

## Filtered file choice fixtures (#698, step 3)

`build-file-choice.mjs <directory> off|on` compiles the independent
`file-choice.mjs` application and records its hash, commit and compiler GC mode.
`NONA_GUI_EXPECT_GC=off GDK_DEBUG=no-portals python3 -B file_choice.py --backend
x11 --scale 1 --binaries <directory> --output work/<row>` owns a private display
and runs every scenario in
`file_choice_receipts.py`: matching/nonmatching files, Unicode, pattern and MIME
filter switching, Escape/API cancellation, detached invoker, owner close/disposal
and close/reopen. Real XTest/Weston seat input chooses files; AT-SPI only observes
native file rows and focus. No application handler or accessibility DoAction
supplies acceptance. Timer, Promise and filesystem work must progress during
every pending selection.

The hosted `file-choice` job requires all eight X11/Wayland × scales 1/2 × GC
off/on rows on the final revision. It pins GTK's host chooser with
`GDK_DEBUG=no-portals` (the older `GTK_USE_PORTAL=0` and `GIO_USE_PORTALS=0`
switches alone do not pin GTK 4.14's `GtkFileDialog`); portal-specific behavior
remains a platform limitation. Each row retains partial logs on failure and rejects a
receipt with another revision/hash, wrong observed backend/scale, stale paths,
repeated results, missing filter/lifecycle observations, a compiler GC mode that
differs from `NONA_GUI_EXPECT_GC=off|on`, wrong focus or stalled progress.
`python3 -B -m unittest discover -s tests/fixtures/gui -p test_file_choice.py`
tests the receipt contract without a display. `tests/gui-file-choice.test.ts`
also runs managed protocol and emitted native CPU probes in both GC modes,
including malformed/truncated packets, filter/list-model arguments, cancellation
after extraction, backend/nonlocal errors, retained resources and late callbacks.
CPU results are separate from the pending hosted desktop receipts.

# Scene interaction and accessibility fixture (#695)

`interaction.mjs` is a synthetic splitter/composite/status application, compiled
by `build-desktop.mjs` in both GC modes. `desktop.py launch --interaction` owns
the private display, compositor/WM and D-Bus groups, and delegates to
`drive-interaction.py`. The driver uses XTest press/motion/release or the existing
Weston seat socket, physical keys and live AT-SPI queries. It never invokes an
application handler or AT-SPI activation action.

The `gui-desktop.yml` matrix runs it on X11/Wayland at scales 1/2 with GC off/on.
Wayland scale-1 rows additionally move the same mapped surface to scale 2 and
require a later completed frame before repeating capture and accessibility checks.
`environment.json` binds the source revision, fixture hashes, GC setting and
production ELF hash. `input.json`, `interaction.json`, `accessibility.json`, both
tree snapshots and raw application/driver logs accompany `PASS.json` or `FAIL.txt`.
Successful evidence is valid only for the revision and image recorded there.
The shared bounded wait dispatches AT-SPI registration/removal signals between
queries. The initial tree includes an ordinary passive label alongside the
explicit heading, image, status, listbox and selected option roles.
X11 capture uses the shared ownership/geometry/pointer-path checks and emits
separate press/release actions, skipping stationary motion at both scales.

Offline receipt negatives run with:

```sh
python3 -B -m unittest discover -s tests/fixtures/gui -p test_desktop_interaction.py
```
