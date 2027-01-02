# Retained GUI elements

This is the retained API and ownership reference for [nona:gui](gui.md), #664.
The managed wrapper establishes tree/layout guarantees; the private native
renderer establishes recording ownership and atomic replacement. Applications
rely on both. These guarantees apply to Linux x64 main-thread GUI programs,
not other targets or worker threads. [Focused tests](../tests/gui-elements.test.ts)
cover validation, layout, ABI, GC stress and native resource accounting.

```js
import { Window, Element } from "nona:gui";
const label = new Element("text", {
    text: "Ready",
    fontFamily: "Abel",
    font: "assets/Abel-Regular.ttf",
    fontSize: 20,
    lineHeight: 28,
    height: 32,
    color: "#182030",
});
const image = new Element("image", {
    src: "assets/logo.png",
    width: 64,
    height: 64,
    imageFit: "contain",
});
const root = new Element(
    "column",
    {
        padding: 12,
        gap: 8,
        align: "stretch",
        scroll: true,
        background: "#ffffff",
        borderWidth: 1,
        borderColor: "#aabbcc",
        radius: 8,
    },
    [label, image],
);
const window = new Window();
window.setRoot(root).open();
label.update({ text: "Updated" });
root.update({ scrollY: 16 });
image.dispose();
window.dispose();
```

## Trees and transactions

For bounded long lists, log streams and wide SQL results, use the
[virtual view components](gui-virtual.md) and their runnable sample (#699).

### Scroll geometry and viewport notifications

`scroll: true` establishes a two-axis viewport. `scrollX` and `scrollY` are
nonnegative logical pixels, independent of device scale. Successful layout clamps
them to the allocated content minus the padded viewport, including after resize,
child replacement and content shrink. Content extents include the allocated
direct children's positions, sizes and gaps, not glyph or drawing overflow.
Use explicit child dimensions for a wide table or a virtualized content surface.
Offsets are capped at 1048576 logical pixels per axis.

`element.scrollTo(x, y)` updates both offsets; `element.scrollToEnd()` requests
the current vertical end while retaining the horizontal position. Both return
the element. Call `scrollToEnd()` after each log append to follow its end; it does
not install a persistent follow mode. Detached/closed trees keep requested
offsets until their next successful layout. Negative/non-finite offsets reject.

`element.viewport` is null before layout and otherwise returns a copy of the
last committed geometry: `scrollX`, `scrollY`, `viewportWidth`, `viewportHeight`,
`contentWidth`, `contentHeight`, `maxScrollX`, `maxScrollY`, and the visible
rectangle `x`, `y`, `width`, `height`. The visible rectangle follows the
container's border clip and ancestor/window clipping, including any visible
padding. Its coordinates are relative to the padded content origin before
scroll subtraction, so `x` and `y` can be negative. Detached elements retain
their last snapshot.
Removing `scroll` clears it on the next successful layout.

`element.on("viewportchange", listener)` observes committed offset, extent or
visibility changes. Delivery is deferred to the I/O loop, after the transaction
has installed its tree and properties. Multiple changes before delivery coalesce
to the latest snapshot per element. The event supplies `target` and a copied
`viewport`; listener changes/disposal follow the ordinary element event rules.
The managed poller reserves space for pending viewport notifications alongside
native input in each bounded batch, so sustained wheel/touchpad input does not
delay notifications until idle. Pending snapshots precede newly taken input;
terminal close events remain exclusive and discard that window's notifications.
Failed recordings publish neither geometry nor notifications. Closing a window
discards its pending notifications. Virtualizers can use this snapshot without
mutating layout from inside native dispatch. The focused regressions are in
[gui-scroll.test.ts](../tests/gui-scroll.test.ts).

### Scrolling input and focus

GTK's [scroll controller](https://docs.gtk.org/gtk4/class.EventControllerScroll.html)
handles wheel and touchpad deltas on both axes. Wheel units move 48 logical pixels;
surface units retain their fractional logical-pixel deltas. Shift+vertical wheel
maps to horizontal movement. The bridge queues scalar input and subtracts GTK's
native surface origin and the canvas allocation from the surface position. This
aligns hit testing with GTK's pointer focus under client-side decorations.
For GTK 4.14 scroll events, it obtains the position from the event seat's
logical pointer. This supplies XInput with its required master pointer.
JavaScript selects ownership against the latest committed scene at delivery.
Wheel input does not move keyboard focus. Momentum is supplied by the input
device/compositor; Nona adds no kinetic animation.

The innermost scrolling element under the pointer owns a wheel record if it can
move in either requested direction. Otherwise the nearest movable scrolling
ancestor owns it. Each record has one owner; leftover distance does not propagate
to another container or a sibling underneath. Ancestor/window clipping applies
to hit testing. A native textview's inner scroller keeps wheel and touchpad
input when it wins the hit test. In [scene stacking](#scene-stacking), a
scrollable panel above the textview takes wheel input over its clipped body
even when it passes clicks through. For other targets, windows with scroll containers
consume GTK scroll records at capture, and positions outside every scroll
container have no managed effect.

Overflowing axes have 10-pixel overlay tracks and proportional thumbs (minimum
20 pixels, capped by the track). Drag a thumb to move that axis, including beyond
the original thumb; clicking its track pages by 90% of the viewport. A drag uses
its press-time travel ratio and clamps against current geometry after resize or
content shrink. Detaching/disposing its owner cancels further managed movement.
Tracks paint over Cairo content without reserving layout space. An ancestor's
visible track owns input over nested scrolling content, matching the overlay
paint order. Native controls remain above the Cairo layer, so keep those edges
free of overlapping controls when the tracks must remain exposed.

Clicking painted content gives the shared canvas keyboard focus and selects its
innermost scroll container. `scrollElement.focus()` selects it programmatically
while attached in an open window. Tab/Shift+Tab traverse native controls and the
shared focusable canvas; entering the canvas uses the last selected attached
scroller, or the first attached scroller initially. Arrow keys move 48 pixels;
Page Up/Down move 90% of the viewport height; Home/End move to the vertical
start/end. Control/Alt/Super/Hyper/Meta combinations retain native propagation.
An active textview input method receives keys before window shortcuts and
retained scrolling. Registered window shortcuts otherwise take precedence over
scrolling. Focused native controls keep their editing and key behavior.
Scrolling itself emits
`viewportchange`, not synthetic control activation/input events.

The [wide table and append-to-end sample](../site/samples/gui-scroll.linux.mjs)
includes both-axis tracks, a native entry and log append/shrink controls. Build
it using the GUI sample command in [the GUI reference](gui.md#acceptance-application),
substituting its source filename and copying the same `gui-assets/` directory.
The `scrolling` job in [GUI desktop acceptance](../.github/workflows/gui-desktop.yml)
drives XTest and the private Weston seat at scales 1/2, with/without GC stress.
It archives owned-PID input traces, binary hashes, screenshots and a
`SCROLL-PASS.json` only after wheel input, both scrollbar drags, Home/End and
append/end/shrink checks succeed. Wayland additionally sends fractional finger
axis input; X11 uses physical wheel button events. Local callback probes use GTK
doubles and do not constitute compositor evidence. Hosted scrolling receipts
remain pending until these jobs run successfully on the changed source.

`new Element(kind, properties = {}, children = [])` supports `row`, `column`,
`stack`, `text`, `image`, `drawing`, `button`, `entry`, `password`, `toggle`,
`dropdown`, `list` and `textview`. Only the three containers accept children.
`id` is a process-unique monotonically increasing safe integer, never reused,
and remains readable after disposal. `kind`, `properties`, `children`, `bounds`
and `disposed` are readable. Properties, padding and copied drawing commands
are frozen snapshots; children and bounds are copies. Bounds are the last
successfully committed border-box allocation in window coordinates before
ancestor clipping, or null before rendering. Detached elements retain their
last bounds. They describe retained layout, not a live GTK allocation query;
use [window.inspectControl(element)](gui.md#mapped-surface-diagnostics) for
independent actual control borders and clipping viewport bounds. Undocumented
underscore-prefixed window fields are private.

`Window.setRoot(elementOrNull)`, `Element.update(patch)` and
`Element.setChildren(array)` validate the complete candidate before native work.
Unknown fields/kinds, wrong types, NUL strings, non-finite numbers, inconsistent
constraints and disposed elements throw. Trees reject cycles, duplicate
children, an already attached child, more than 4096 elements, or depth greater
than 64 edges. Remove a child before moving it to another parent.

A window owns every element first successfully attached to it, including later
descendants. Ownership lasts until disposal, even while detached. Elements
cannot transfer to a different window. Construct new elements for another
window. `setRoot(null)` and `setChildren` detach without disposal; the owner
keeps detached elements reachable. `Element.dispose()` permanently disposes
its subtree and removes it from its parent/root. `Window.dispose()` closes
and disposes every owned element, including detached subtrees. It clears private
bounds, topology and layout references, so retaining a disposed root does not
retain its descendants through published geometry. Disposal is idempotent;
later element updates or attachment throw. There is no finalizer
resource-release contract.

Each visible change builds a candidate Cairo recording offscreen. Only success
replaces the previous scene; failure releases candidate resources and restores
properties, child relationships, root, ownership and bounds. Removing a visible
subtree through `dispose()` obeys this transaction too. GTK presents queued
redraws asynchronously: success commits scene ownership, not a displayed frame.

Plain-text-only paints keep the committed layout when line count is unchanged, or
height is numeric/`fill`. The packet writer may reserve at most 4096 spare UTF-8
payload bytes per edited text element, including after shrink. Its contiguous
line payload retains separate native text records, fonts, clips and y positions.
Same-count updates within capacity leave unrelated string offsets unchanged;
repacking copies retained line records in one block. Packets and span metadata
belong to their candidate and are never mutated after publication. Before a
reservation would exceed the 8 MiB limit, the wrapper retries compact full
serialization: reservations cannot reject an update that fits a fresh render.
The 16384-record limit remains unchanged. Intrinsic-height line-count changes,
style/layout changes and stale resize/scale geometry require full rendering.
These are managed writer guarantees relied on by the native recording reader;
native ownership and synchronous borrowing are unchanged. The
[focused text tests](../tests/gui-render-service.test.ts) compare decoded native
operands with fresh rendering, including interleaved elements, shrink, rollback
and compaction at the byte cap.

A single-line label of at most 32 UTF-8 bytes that outgrows its slot appends a
new owned text/font span to an independent candidate. It updates only that
command's pointers, so the first status change on a cold full scene avoids
relocating unrelated commands. The previous span becomes unused storage charged
to the same 8 MiB cap; compact serialization discards it when needed. Spans need
not follow command order. Later general text edits relocate live spans by their
byte offsets, preserving fonts, command order and immutable earlier packets.
This path applies only to growth; large shrink still releases the old payload.
The cold replay in the focused tests checks fresh compact equivalence after the
first burst, the first status, later coalesced log growth and failed recording.

A patch containing only `scrollX`/`scrollY` can reuse the committed packet when
the scrolling container has only text leaves as children and viewport dimensions
and scale still match. The managed layout records each leaf's complete paint
range and its origin before scroll subtraction. The writer copies the packet
once and reconstructs every leaf's background, border, clip and line positions
in full-layout arithmetic order, including fractional offsets and negative
origins. It publishes every affected leaf's bounds and effective clip only after
native recording succeeds. The container's background and clip, unrelated packet
regions and all native control records remain unchanged; GTK keeps the same
widgets, input state and attachment generations. Both geometry interpreters
publish the updated viewport frame for subsequent scroll-only patches. The
four scrollbar rectangles move with their committed offsets. The native reader still builds
a real recording and rechecks assets synchronously before success.

Mixed patches, nested container descendants, interactive descendants, stale
viewport geometry or property getters that replace the captured scene use full
layout. Nested scrolling ancestors are safe only while their own geometry stays
committed; scrolling such an ancestor uses full layout. Negative scroll offsets
remain invalid. Text edits repair the retained paint ranges when line counts
change. Metadata belongs only to the committed scene and is bounded by its
elements/commands; no content or encoding cache accumulates across renders.
These writer guarantees preserve the bounds API and the native reader's
transaction and control-identity contract. The
[scroll source comparisons](../tests/gui-render-service.test.ts) check every
paint operand, element bound, effective text clip and native interactive region
against fresh rendering, plus immutable old packets, reentrancy, resize retries
and service/recording failure rollback. They establish source work reduction,
not hosted GTK timing or pixel acceptance.

Unowned/closed trees validate managed values without initializing GTK/loading
assets. `open()` loads assets; a failed initial recording destroys the new
session and keeps the tree available for correction. Close releases the scene
and keeps the tree; reopen builds a new scene and may fail if files disappeared.
An observed resize recomputes layout before the listener. If rebuilding fails,
the previous recording stays visible and the I/O-loop exception policy applies;
the observed dimensions remain for a subsequent update.

Native geometry observations may reuse the committed packet's draw styles and
strings while running the same full layout at the new logical viewport. This is
restricted to event delivery, where all earlier content/tree transactions have
committed or rolled back; it is not used for candidate content changes or page
navigation. The writer also proves element/child-array identity, command
structure, control count and session generation. Retained text/scroll transactions
preserve that tree identity and repair their packet spans. The packet itself is
the source of current draw data, including relocated text; there is no separate
paint or encoding cache to invalidate. Unproved structure/session or exhausted
string storage uses the ordinary compact full rebuild.

Reflow recomputes every element's allocation, exact fractional coordinates,
inherited clips, line geometry and control viewport, including nested scrolls
and intrinsic/fill sizes. Layout collects control bounds with validated state;
the wrapper iterates those controls directly. Reflow patches layout's owned
working packet without temporary control commands/argument arrays, copying it
again only when changed strings require more storage. Successful attachments
retain the immutable properties actually submitted. Comparing current caption
and effective accessible name with that snapshot avoids encoding matching
strings while still accepting native edits. Control identity, order, generation
and session are checked before reuse; live state and clipping are always written.
Changed strings overwrite their own slots when they fit, otherwise append within
the same 8 MiB cap; unused bytes remain charged until a compact rebuild.
String relocation ranges remain shared and immutable unless string-bearing
command membership changes, including native input into an initially empty
control. Then reflow builds independent ranges from the new pointers. Subsequent
text growth or shrinkage relocates every current control pointer. It submits
a full native transaction (word 12 zero), so GTK reconciles controls, checks assets
and creates a new recording even when draw strings are unchanged. Bounds, packet metadata
and attachments publish only after success; service/recording errors preserve
the previous scene and skip the resize listener. No old viewport geometry or
device scale is used to calculate new geometry.

The geometry path shares the committed structure and text-leaf scroller indices
after proving tree identity and checking the visited element/command counts.
An unchanged root version certifies the plan's descendants: content, style and
topology mutations invalidate ancestor versions before full construction, while
retained text/scroll edits preserve membership and repair their current spans.
Without that certificate, reflow checks each element's exact child-array identity
and command opcodes. A certified traversal may also prepare control attachments
from the same committed attachment map; the wrapper accepts them only while
that source map is still current. The packet pass still checks session, control
identity/order/epoch and writes live native state, strings and clipping. Neither
index contains viewport geometry. Full content,
style and topology transactions establish new indices, sharing only independently
certified clean spans; retained text and scroll writers never mutate them.
Thus changing viewport, inherited clipping, text or native
control state cannot make an earlier index stale. Control clips travel on the
new control frames instead of an all-element clip map. After native success,
publication adopts each already materialized frame; later layout/scroll candidates
create new frames and never change earlier coordinates. The public `bounds`
getter still returns only a fresh `{x, y, width, height}` copy, including for
controls with private frame metadata. Failed candidates publish nothing.

Normal layout also establishes a private geometry plan for subsequent native
geometry observations. It folds only extents independent of available space and
retains sizing rules for the other extents. A placement axis reuses the exact
sizes and offsets calculated by normal layout when that axis is independent of
available space, or when its available dimension is exactly unchanged. Otherwise
the plan evaluates sizing, fill allocation, clamps, alignment and justification
in the original floating-point order, including adding the summed padding to
intrinsic extents. Reflow still materializes new bounds and inherited clips and
re-records the scene before notifying listeners; it does not return old bounds.

Full property, content and topology transactions establish a candidate plan during
normal paint/layout traversal. A node can reuse immutable sizing and placement
rules only when its exact private property snapshot and every child rule identity
match. Ordinary construction uses its useful child traversal to prove the match,
without deferred first-resize construction. Changed descendants,
reordered/replaced children or changed properties reconstruct the affected rules.
Structurally equal child arrays can reuse rules after validation and traversal,
while the structure index still records the actual new array. The rules own no
packet indices, bounds or control attachment/state. A failed candidate may retain
its independently valid private rules, but only the committed scene supplies the
geometry plan; rollback, intervening resize and retry preserve that distinction.
Disposal releases each element's rule cache. Retained
text edits can preserve it because their existing proof requires an unchanged
line count for intrinsic height; numeric/fill height does not depend on text.
Reflow reads current text spans, so relocated and added line records never use
cached packet indices. Scroll offsets and native control state also come from
current private state. Missing plan data uses the shared rule interpreter;
root/child identity or command-count mismatch retains the full rebuild fallback.
Candidate evaluation never changes the plan's cached arrays or earlier frames.
Both construction and evaluation service GTK inside unbounded sizing, child and
paint traversals. No ABI, ownership, rooting or collection behavior changes.
The [geometry regressions](../tests/gui-render-service.test.ts) cover independent
dimensions, fractional padding/clamp boundaries, property/root/same-count child
changes, live control edits, scale/clip/scroll, snapshots and fallback against
fresh layout. [Ordinary compiled comparisons](../tests/gui-packet.test.ts) also
compare every packet byte with the original reflow interpreter. Native picking,
pixel output and forced-GC deadline acceptance remain hosted checks.

Full transactions may splice complete draw spans from the window's current
committed scene or one preceding committed scene. This is a bounded, per-window
history, released on close/disposal; it never renders an unseen subtree. The
managed layout/writer establishes the proof relied on by the native packet
reader: private subtree versions certify unchanged descendant inputs and
child-array identities, and the subtree root has exactly the same allocation
and inherited clip. General property/tree edits invalidate the element and its
private ancestors, including detached edits and rollback. Version exhaustion
disables reuse rather than wrapping. Successful proven text/scroll edits keep
those certificates. When viewport geometry is current, the text fallback checks
membership in the committed topology. Detached text invalidates its private
ancestor certificates for reattachment and keeps the current recording and its
history. An attached element still retries full rendering when required.
Successful retained text/scroll overrides are recorded
separately from immutable published metadata. Full success archives that override
map and starts an independent current map; failure changes neither map. The
source's latest text counts, spans and bounds reconstruct record indices, so
line growth, string relocation and scrolling cannot leave stale cached offsets.
Lookup indexes cumulative record shifts once, lazily, with service checkpoints;
it does not rescan the old tree's clean/dirty membership or scan every text
override at each copied descendant. The numeric index is bounded by the existing
4096-element tree limit and is published only when complete. Resolving a certified
span's two endpoints establishes either zero shifts throughout that span or a
complete prefix index. Its metadata loop reads that index directly, including
image positions, without resolving each descendant again. The
[wide retained-text regression](../tests/gui-render-service.test.ts) checks this
work bound against fresh geometry after line-count changes. Immutable geometry
and unchanged span metadata can be shared; native control staging frames remain
fresh. Constant leaf and aggregate sizing stays outside closure factories.
Only exact default constraints with positive-zero inputs share stateless sizing
functions; all other inputs retain their own rules. Fixed placement uses its
immutable coordinate array directly; simple and filled variable placement
capture their inputs separately. Sizing arithmetic and service opportunities
are preserved. An unchanged parent may reuse aggregate sizing rules when its
replacement children's private sizing rules match, distinguishing signed zero
without a replaceable public comparator. The replacement plan retains current
children and rebuilds placement. The [first Settings regression](../tests/gui-first-settings.test.ts)
checks complete construction, signed zero, detached edits and the exact replay.
Both visitors read each node's private kind, children and padding into local
bindings for that visit; native construction service queues events without
running JS that could replace those inputs. Reflow returns its command cursor
through recursive visits instead of sharing a captured counter. Optional command
fields are normalized only by the command interpreter that needs them; the
numeric writer's guards consume absent fields directly. Leaf plan construction
supplies only its empty-child fallback, with placement and line-count inputs
provided by their existing callers. These changes remove argument/property work
inside the transactions without preparing later pages or changing checkpoints.
Reorder/reparent/replace, detached edits, viewport/clipping changes and a changed
executable asset base must pass these same checks or use fresh construction.

Reuse copies draw records and each text leaf's complete owned payload into new
storage, relocates all text/font/image pointers in two stages (source to private
writer, then writer to final packet), and rebuilds the new indices and control
frames. It never copies the source's native control suffix. Current controls,
focus attachment identities, revisions and epochs are reconciled by the full
native transaction; only an exactly matching immutable attachment record can
be shared. Removed and reattached controls receive the ordinary new epoch.
Assets are still checked by native submission, even for reused drawings.
Public property/bounds snapshots, earlier packet bytes and metadata remain
unchanged. Native success precedes publication; service, packet or recording
failure retains the previous scene/history/attachments and transaction rollback.

Newly rendered subtrees write aligned records and owned UTF-8 payloads directly,
without retaining per-draw command objects. The private numeric writer validates
the fixed Uint32 view, record range and at most fourteen dense numeric Values
before writing; unsupported argument representations return without changes and
use the managed scalar loop. This bounded native leaf neither allocates nor
calls JS/GTK while borrowing storage. Larger copies service construction at
most every 4096 bytes, and tree/line/record traversals retain service checks.
The existing command interpreter remains the fresh-render oracle and compact
fallback. Copied reservations cannot reject a structurally changed scene that
fits fresh construction under the unchanged 8 MiB/16384-record limits.
The [structural regressions](../tests/gui-structural.test.ts) compare cold first
visits, return visits, late invalidation, native edits, epochs, independent
windows, asset bases, disposal/reopen, byte-cap compaction and failed recording
against fresh construction, including ordinary compiled probes. The
[desktop replay](../tests/helpers/gui-full-render.ts) restores the candidate after
each slow-oracle comparison, so validation does not warm the next transition.

Ordinary full construction parses each text element's color once, omits
intrinsic measurements superseded by fill/stretch allocation, and serializes a
leaf's UTF-8 text/font span once. Distinct per-line native draws retain their
exact positions; bounded record replication copies identical line styles. Full
construction materializes one complete style record per text leaf and only the
exact Y coordinate for subsequent lines. Serialization seeds every complete native
record from that first line and patches its text pointer and Y; all scalars, fonts,
empty/trailing lines and draw ordering remain identical. New zero-filled aligned
packet records need string-offset stores only when strings exist. Full payload
writes use the existing checked byte-copy primitive with the encoding's actual
byte offset and length, including offset views. Construction still checks service
opportunities per line, command and payload, and native submission/control
settlement precede public bounds or page/resize notification.
Short label edits use the same checked private byte copy as larger payloads,
avoiding per-byte managed stores and general typed-set preparation. The
[focused render tests](../tests/gui-render-service.test.ts) compare full and
reflow scenes, bounds, clips, control identities and packet spans after dynamic
content, fonts, images, drawing, native input, resize, navigation and rollback.
Their independent source-work counts include the selected production typed-array
helpers; they do not establish forced-GC native latency or desktop acceptance.

Packed text reuse may scan at most 4096 UTF-8 bytes and patch at most 32 line
records in one private native call, with construction service checks before and
after it. The writer supplies an owned candidate, record range and payload span;
the leaf checks the fixed Uint32 view, byte offset and all bounds before borrowing
storage. It changes only LF bytes and text-pointer fields, including empty and
trailing lines. It never allocates or calls JS/GTK while borrowing addresses.
Count mismatch discards the candidate and uses ordinary relocation from the
unmodified encoding; larger inputs retain the serviced managed scan. Controls,
font pointers, draw operands and earlier packets remain untouched. The
[ordinary compiled comparisons](../tests/gui-packet.test.ts) check complete
scrolled desktop packets against the fallback and fresh rendering, offset views,
UTF-8 geometry, range rejection and native recording rollback.

For unchanged multiline membership and sufficient owned capacity, the same leaf
can first query a primitive string without writing. It proves at most 4096 ASCII
code units, no NUL and the exact LF count. Only after that proof does the managed
writer allocate/copy an independent packet and encode directly into its owned
span. Unicode, different line counts, insufficient capacity and larger inputs
keep the ordinary UTF-8 encoding/relocation path. The committed metadata remains
unchanged; failure discards only the candidate. Geometry/scroll reflow can write
at most 32 text records' numeric prefixes per call, evaluating each line's Y as
`baseY + i * lineHeight`, including the first line and signed zero. It preserves
string pointers, style fields and the original operation order; larger leaves
retain the serviced scalar loop. Both bounded leaves borrow storage without
allocation, callbacks or service; managed construction keeps its surrounding
service checkpoints and submission still precedes bounds/listener publication.
The packet regressions above compare independent byte writes, offset views,
fractional/signed-zero geometry, negative queries and failed submissions/retry.

Both layout paths pass validated child state through sizing and placement, using
one flat size/state array per nonleaf instead of per-child pairs and repeated
WeakMap reads. Fixed extents need no padding walk; leaves without drawn content
need no child-layout setup. Reflow passes draw coordinates directly, avoiding
temporary argument/spread arrays. These changes retain the same arithmetic and
remeasure every allocation and clip against the new viewport; they introduce no
cross-render geometry cache. Sibling sizing, recursive intrinsic measurement,
fill distribution and justification each check the elapsed construction-service
budget, including when fixed extents or fill/stretch skip intrinsic work.
These checkpoints only service the committed native scene; they do not deliver
callbacks or publish candidate bounds. The focused render tests cover 100-leaf
fixed, fill/stretch and intrinsic layouts against full-render geometry and the
existing source-clock service bound; modeled work units are not native latency.

The focused resize replay uses `f17ba642`'s actual stdout boundaries through 677
lines, a scrolled 28-line tail and 760×650 → 820×700 at scale 2. Private source
measurements found 102 → 9 layout array creations, 119 → 46 state lookups and
37 → 8 text-record lookups. Nonexecuting inspection of these production bodies
with Nona's Linux x64 lowering confirms allocated array literals and array-free
reflow coordinate writes. This identifies removed allocation/lookup work, not
attained native latency. That earlier forced-GC trace ended inside layout after
the eight-second resize deadline and could not time reflow serialization.

The completed `3effa4bd` X11 2× forced-GC diagnostic (job `142198054501`,
artifact `15430306748`) observes resize seq132 at +9.405 s, still failing the
original eight-second wait. Layout returns at +7.240 s; native submission starts
at +9.194 s. The identical-source replay of its stdout boundaries through 550
lines, native entry edits and scroll reduces construction from 3146 to 2695
source work units, including selected production typed-setter preparation.
Executed array expressions fall from 50 to 12 and encodings from seven to one;
the changed entry still requires storage growth and two packet copies. A second
resize needs one copy and no encodings. The direct control pass removes 19
repeated state lookups and per-element kind arrays in this sample. Decoded native
operands match fresh rendering; rollback and subsequent text relocation retain
old snapshots. These source counts establish no native deadline result: hosted
forced-GC timing and full desktop acceptance remain required.

The subsequent `5ee576f6` diagnostic still misses the original eight-second
resize deadline. Its exact 579-line replay retains the 28-line tail, four native
entry edits, three status changes, scroll offset 104, six controls and the complete
760×650 → 820×700 transition at scale 2. An ordinary compiled Windows CPU probe
with GTK stubbed counts **353 → 161 allocations** through scene publication;
the same executable reading GC epochs reports zero collections in both intervals.
The committed regression in `tests/gui-desktop.test.ts` executes this whole
transition and compares all decoded native operands with a fresh full render.

| Complete transition operation       | `5ee576f6` | This repair |
| ----------------------------------- | ---------: | ----------: |
| Map constructions                   |          5 |           2 |
| Map insertions                      |         49 |          10 |
| Map reads                           |         43 |          43 |
| WeakMap state reads                 |         52 |          45 |
| Materialized element frames         |         19 |          19 |
| Additional publication rectangles   |         19 |           0 |
| Extent calls / child scratch arrays |     39 / 7 |      39 / 7 |
| Native numeric-string allocations   |         95 |           7 |
| Native array iterator allocations   |         22 |          10 |
| Typed packet copies / bytes         |  2 / 26088 |   2 / 26088 |
| Encodings / UTF-8 bytes             |     1 / 12 |      1 / 12 |

There are no Set operations in either transition. Intrinsic/fill/stretch
measurement remains unchanged from the preceding optimization; all 19 frames
and 88 native records remain. The changed entry still grows packet storage;
neither packet copy is discarded geometry work. Frozen padding has descriptor
indices, so numeric keys reach a native number-to-property-name conversion.
Equivalent string index reads remove that allocation without copying padding or
introducing a cache. Direct ordered traversal of private validated arrays avoids
iterator construction, keeping every explicit elapsed-service checkpoint.
Reintroducing per-child size records did not reduce those numeric conversions
and increased allocations; the existing flat scratch arrays remain.

In a separate phased probe, with identical measurement wrappers adding 12
allocations to each total, complete work is 365 → 173: layout 265 → 116,
packet preparation 36 → 36 and publication 23 → 3. Executed source statements
plus selected typed-setter work are 2695 → 2698; statement counting does not
account for the native allocations removed here. These are allocation counts,
not a proportional elapsed-time speedup. New source comparisons also exercise
smaller fractional viewports, scale changes, inherited clipping, later text/scroll
edits, reordered topology and a newly interactive scroller against fresh full
rendering, while preserving old indices, frames and packets. Hosted forced-GC
timing must still establish end-to-end headroom at the unchanged deadline.

## Layout and style

Lengths are finite logical pixels, including fractions. `x`/`y` allow
-1048576..1048576; other lengths allow 0..1048576.

| Properties                                       | Meaning and default                                                                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `width`, `height`                                | Number, `"auto"` (default) or `"fill"`; allocated border box.                                                                                                          |
| `minWidth`, `minHeight`, `maxWidth`, `maxHeight` | Clamp allocations; defaults 0 and 1048576.                                                                                                                             |
| `x`, `y`                                         | Offset from computed position, default 0; does not affect flow sizing.                                                                                                 |
| `padding`                                        | Number or `[top,right,bottom,left]`, default 0, inside border box. Border width does not add padding.                                                                  |
| `gap`                                            | Space between row/column children, default 0.                                                                                                                          |
| `align`                                          | Cross-axis `"start"` (default), `"center"`, `"end"`, `"stretch"`; both axes in stacks. Stretch affects auto sizes only.                                                |
| `justify`                                        | Flow-axis `"start"` (default), `"center"`, `"end"`; ignored in stacks.                                                                                                 |
| `clip`, `scroll`                                 | Booleans, default false; either clips descendants to the rounded border box.                                                                                           |
| `scrollX`, `scrollY`                             | Nonnegative logical-pixel offsets, default 0; clamp to content and viewport when `scroll` is true. See [scroll geometry](#scroll-geometry-and-viewport-notifications). |
| `background`, `color`, `borderColor`             | `#RRGGBB` or `#RRGGBBAA`; defaults transparent, black, black. No style inheritance.                                                                                    |
| `borderWidth`, `radius`                          | Default 0; border centres on border-box path and is clipped by ancestors. Radius clamps to half the smaller dimension.                                                 |

Rows flow left to right, columns top to bottom. Stacks paint children in array
order and position them with alignment plus offsets. Container auto dimensions
use the sum (flow axis) or maximum (cross axis) of child extents, plus gaps and
padding. Auto text width uses available width; height uses visual line count at
the resolved content width times `lineHeight`, plus padding (LF-only default
text retains LF counting). Auto images/drawings have zero intrinsic
content size: specify dimensions. The root fills the observed window unless
given numeric dimensions, then clamps to constraints.

Flow-axis fill children share remaining space equally after fixed/auto children
and gaps, then clamp individually; unused space after clamping is not
redistributed. Overflow does not shrink. Cross-axis fill uses available space.
Children paint outside allocations unless clipped. Text, images and drawing
surfaces always clip themselves. Native controls use a clipping viewport in
the GTK overlay; ancestor scroll offsets move that viewport and its child.
GTK owns control input, focus and hit testing within the visible allocation.

Layout stays in logical coordinates without rounding. GTK supplies device
scale to Cairo during drawing; the scene does not multiply it again. The private
`deviceBounds` helper covers rectangles by flooring scaled origins and ceiling
scaled far edges, including negative origins. [Bounds fixtures](../tests/fixtures/gui/layout.json)
specify two sizes independently. [Pixel fixtures](../tests/fixtures/gui/pixels.json)
check actual recording replay at device scales 1/2; these are offscreen checks,
not receipts for mapped window-system scaling.

## Text measurement and layout

`measureText(text, options = {})` returns
`{logical: {x,y,width,height}, ink: {x,y,width,height}, baseline, lineCount}`.
All values use logical pixels, independent of device scale. Rectangles are
relative to the text content origin, before clipping. The first baseline is a
y coordinate from that origin. Logical bounds unite shaped line widths and
explicit line boxes; their height is `lineCount * lineHeight`. Ink bounds unite
glyph extents, including overhangs outside those boxes. They describe glyph
geometry even for transparent colors, and can exceed a requested width/height.
Empty ink returns a zero rectangle. Measurements do not include element padding,
borders, ancestor clipping or device-pixel rounding. Drawing clips to the text
element's border box and ancestor clips; measurement does not clip its bounds.
Cairo's font hinting can shift the visible raster edge at different scales.

Options shared with text elements are `fontFamily`, executable-relative `font`
(or an absolute local path), `fontSize`, `fontWeight`, `lineHeight`, `color`,
`wrap`, `ellipsis`, `textAlign` and `spans`. Font defaults remain sans,
16, 400 and 19.2; changing font size never changes line height implicitly.
Measurement has an optional numeric `width`; elements use their resolved
content width after padding. Width is finite, 0..1048576 inclusive. Measurement
without a width is unbounded and requires the default layout modes.
Zero width suppresses all ink and returns zero logical width with one visual
line per explicit paragraph. Width never multiplies by device scale.

| Option      | Default   | Supported values and behavior                                                                                                                                                              |
| ----------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wrap`      | `"none"`  | `"word"`, `"char"`, `"word-char"` use Pango word, character, or word-with-character-fallback wrapping. Word mode can exceed width for an unbreakable word.                                 |
| `ellipsis`  | `"none"`  | `"start"`, `"middle"`, `"end"` ellipsize each explicit paragraph to one visual line at the width. Cannot combine with wrapping.                                                            |
| `textAlign` | `"start"` | `"center"`, `"end"` align each visual line horizontally to the content width. Start/end are physical left/right, independent of bidi text direction. Container `align` is separate.        |
| `spans`     | `[]`      | At most 4096 `{start,end,color}` records, copied and frozen, including each record. Colors use the normal #RRGGBB/#RRGGBBAA syntax. Later spans override earlier overlapping colors/alpha. |

A span uses half-open UTF-16 code-unit indices: `[start,end)`, with
`0 <= start < end <= text.length`. Both endpoints must be integers and must
not split a surrogate pair. Combining-sequence boundaries are allowed; shaping
and cluster coloring follow Pango. Lone surrogates use TextEncoder replacement
encoding. The wrapper translates validated endpoints to UTF-8 byte indices
required by [Pango attributes](https://docs.gtk.org/Pango/struct.Attribute.html).
Pango foreground/alpha attributes preserve one shaped layout rather than
shaping colored substrings separately. The renderer composites opacity over
each shaped run, including intrinsic-color glyphs such as emoji.
A text-only edit revalidates retained
spans before its early return; update spans and text together when needed.

Empty text is one visual line. LF, CR, CRLF and Unicode paragraph separator
U+2029 delimit paragraphs; CRLF is one break. Consecutive and trailing paragraph
delimiters retain empty lines. Unicode line separator U+2028 breaks visual lines
within a paragraph using Pango's line behavior. These rules apply to both
default and styled text. Every visual line's logical top is placed at
`i * lineHeight`, with the font's
baseline offset within that line; glyphs can overlap if lineHeight is small.
Default text containing only LF separators retains its separate single-line
commands. Text containing CR, U+2028 or U+2029 uses the shared Pango layout for
measurement and drawing, so adding a color span preserves its geometry.

For trees with wrapping, ellipsis, non-default text alignment, spans or those
additional separators, the wrapper measures auto-height at the resolved
horizontal allocation, including row fill widths, padding and stretch. Resize,
text edits, scroll edits and cached subtrees fall back to full
layout/serialization: the older independent axis, LF-count and packet-relocation
proofs apply only to LF-only default text.
No font environment survives a measurement or recording, so file isolation and
asset revalidation remain in force. Measurement borrows a checked packet of at
most 1 MiB synchronously; native validation checks lengths, offsets, span counts
and byte endpoints before borrowing. Layouts, iterators, attributes,
descriptions and font owners are released on success and failure. Failed
validation, measurement or drawing leaves committed properties, bounds, packets,
controls and pixels intact. Geometry and rollback checks live in
[gui-text-layout.test.ts](../tests/gui-text-layout.test.ts); mapped X11/Wayland
receipts supplement offscreen scale-1/2 glyph captures and are hosted checks.

## Text, images and assets

Text properties: `text` (empty), `fontFamily` (`"sans"`), positive `fontSize`
(16), integer `fontWeight` (100..1000, default 400), positive `lineHeight`
(19.2) and optional `font` path. Pango shapes text; explicit line tops remain at
exact `lineHeight` intervals. Fallback/weight synthesis follow Pango/Fontconfig;
bundle the intended family and name it explicitly for reproducible glyphs.
Changing fontSize does not implicitly change lineHeight. Strings are limited
to 65535 UTF-16 code units and cannot contain NUL.

Images accept optional PNG `src` and `imageFit`: `"contain"` (default) centres
with preserved aspect, `"cover"` centres/crops, `"stretch"` fills both dimensions.
Sampling is nearest-neighbour. PNG decoding is synchronous during scene update;
no network images or SVG decoder is supplied.

Absolute paths are used directly. Relative paths resolve against the directory
of the running **executable** (`process.execPath`), independently of source
location and working directory. `.`/`..` follow OS resolution. Assets are
external application-owned files: distribute them in the documented relative
layout and include licenses. Nona does not embed/install assets implicitly.
Missing/invalid PNG/font files, failed font registration and graphics status
errors throw scene error `-6` and preserve the old scene. Allocation failures
inside system libraries retain their platform failure behavior.

Within one candidate recording, the renderer shares one private Fontconfig
configuration, Pango font map and context for text records with identical font
filenames (compared by bytes, independently of packet string offsets). Distinct
filenames stay isolated even if their fonts declare the same family; system-font
text shares a separate map/context without an application font configuration.
The default process-wide font configuration is not changed. Every line still
gets its own layout/description, position, size, weight, color and drawing call.
All native owners, including partially initialized owners, are released on both
commit and failure. Their packet-string keys live only during that native call;
no font environment is reused across recordings. A new recording therefore
rechecks assets at the same path, including deleted or invalid replacements.
Tests in `tests/gui-elements.test.ts` count actual library-boundary calls, inject
each setup failure, and compare captured pixels with fresh per-line setup at
scales 1/2, including scroll/clipping and same-path asset rollback. These tests
require the hosted GTK stack; compile-only checks do not establish their result.
Decoded image handles are also released after recording.
Cairo retains native glyph/image references needed by its recording
until replacement/close. Removal/disposal rebuilds the scene and releases old
references. No asset file descriptor or managed-buffer borrow survives a call.
Updates replace the Cairo recording, including decoding/shaping; large
assets or frequent updates pause the runtime thread.

## Drawing and native ownership

`new Element("drawing", {width, height, commands})` copies/freezes at most
4096 validated command objects. Coordinates are relative to its padded origin:

```js
const drawing = new Element("drawing", {
    width: 160,
    height: 80,
    commands: [
        {
            op: "fillRect",
            x: 2,
            y: 3,
            width: 60,
            height: 40,
            radius: 8,
            color: "#2266cc",
        },
        {
            op: "strokeRect",
            x: 70,
            y: 3,
            width: 60,
            height: 40,
            lineWidth: 2,
            color: "#112233",
        },
        { op: "line", x1: 4, y1: 65, x2: 150, y2: 65, color: "#224422" },
        { op: "circle", x: 30, y: 24, radius: 10, color: "#ee7733" },
    ],
});
```

Rectangle radius defaults to 0; stroke lineWidth defaults to 1 and must be
positive. Other shown fields are required. Unknown commands/fields reject the
update. Rectangles/circles fill; strokeRect/line stroke. Positions can be
negative; dimensions/radii are nonnegative. Commands paint in array order
inside the element's clip. No JS drawing callback or public raw GTK handle,
native pointer or general FFI callback is exposed.

The wrapper serializes commands and UTF-8 strings into a synchronous borrowed
packet; the runtime converts them into Cairo-owned recording storage. GTK's
draw callback only saves Cairo state, sets the recording as source, paints and
restores. It never enters JS, retains a borrowed managed buffer, decodes assets,
rebuilds layout or mutates widgets. Replacement queues drawing outside that
callback, following [GTK's restrictions](https://docs.gtk.org/gtk4/method.DrawingArea.set_draw_func.html).

For a patch containing only `text` on a text element, the wrapper can reuse the
committed geometry if the line count is unchanged, or the element has a numeric
or `fill` height. This model uses available text width and a fixed line height;
only intrinsic height depends on line count. Property enumeration/validation must
not have committed another scene or changed the owning window. Reentrant scene changes fall back to full rendering
so the packet matches the outer update's validated property snapshot. This relies
on this layout model; it does not apply to font, sizing, tree, scale or viewport
changes. Stale viewport/observed-scale metadata requires full recomputation.
The first scale notification after open/reopen establishes the logical scene's
initial scale without extra rendering; Cairo applies device scaling during replay.
The private scene packet's word 12 is zero for full replacement
and one for recording-only replacement of an existing scene. The runtime validates
that flag and recording, then commits the new Cairo recording without preparing,
retiring or reconciling GTK controls. Entry/IME and accessibility identities,
epochs, native text and queued input remain intact. Failure keeps the previous
recording, packet, properties and controls. The common single-line repaint keeps
its candidate independent: allocate a packet of the committed length and bulk-copy it with
`packet.set(previous)`, then write at most 32 encoded UTF-8 bytes with bounded
stores; longer strings use a bulk copy. The bound applies only to label writes,
never the whole packet. A typed-source constructor would instead take the
compiled runtime's general per-word `Array.from` path. No committed buffer is
recycled or mutated, and UTF-8 replacement semantics, getter reentrancy and
immutable public properties are unchanged. The compiled
[controls regression](../tests/gui-controls.test.ts) checks cumulative GC work,
Unicode bytes and rollback in both modes. Close discards scene data; reopening
builds current layout and new control epochs, including updates made while
closed. Text storage growth uses an independent
candidate packet: the wrapper replaces only that element's command/string spans,
copies unrelated encoded bytes and relocates string pointers. It keeps immutable
span metadata rather than retaining a second command tree. Per-line native draws,
pen positions, requested line heights, clipping, scrolling, fonts, empty/trailing
lines and UTF-8 match fresh full rendering. LF bytes in a single UTF-8 encoding
become per-line NUL terminators; each line retains its own native text command.
For packed payload reuse, the writer copies its independent fixed packet and
encoder buffers through the existing checked native byte-copy primitive. This
avoids the general typed-array setter's repeated source/offset preparation;
it does not infer separator positions or skip any line searches or native
service checkpoints. The writer establishes ownership with fresh numeric-length
constructors; source views contribute their actual byte offsets and lengths.
The primitive checks attached buffers and both ranges before its forward copy;
these destinations are independent, so overlapping-copy semantics do not apply.
No species-selected buffer or committed packet becomes writable.
Count mismatches discard the candidate and relocate from the original encoding.
The real 368/413-line delivery regression in
[gui-render-service.test.ts](../tests/gui-render-service.test.ts) compares every
effective operand with full rendering, including shifted separators and rollback.
The same 16,384-command and 8 MiB limits apply, with rollback on overflow or native
failure. Intrinsic-height line-count changes use the full transaction. See the managed and native CPU regressions in
[gui-controls.test.ts](../tests/gui-controls.test.ts).

The single-line path validates the new string directly, copies the previous
properties before invoking a patch getter, and encodes without temporary line
arrays. It still creates a new properties object and a candidate packet on every
update: any snapshot published during a getter or failed native recording keeps
its own value. The managed operation-count regression in
[gui-text-redraw.test.ts](../tests/gui-text-redraw.test.ts) replays the controls
fixture's background callback; companion tests cover snapshots and UTF-8
boundaries. These checks measure managed work, not native latency.
The [growing-log replay](../tests/gui-render-service.test.ts) compares every
decoded effective command with a fresh full render on each of 35 real sample
deliveries, including its last-28 retention, and counts full layout, unrelated
encodings and work. Full construction skips string setup for stringless commands
and encodes repeated values once, retaining separate
mutable text storage.

Close disconnects draw entry and clears recording ownership before widget
destruction; stale draw-area identities are ignored. All graphics/callbacks
remain on the main runtime thread and perform no managed allocation. Future
helpers retaining Values across allocation must use the documented
[runtime rooting rules](runtime-memory.md).

## Scene pointer routing and capture

Non-native elements (`row`, `column`, `stack`, `text`, `image`, `drawing`) accept
`pointerEvents` and `dragCapture`, both boolean and false by default.
`dragCapture: true` requires `pointerEvents: true`; disabling eligibility must
also disable capture in the same patch. These properties reject on native
controls, which keep their existing GTK input behavior. Listener registration
does not change eligibility and may precede attachment or enabling input.

```js
const splitter = new Element("drawing", {
    width: 8,
    height: "fill",
    pointerEvents: true,
    dragCapture: true,
});
let startX = 0;
splitter.on("pointerdown", (event) => {
    startX = event.x;
});
splitter.on("pointermove", (event) => {
    if (event.modifiers & 256) console.log("drag delta", event.x - startX);
});
splitter.on("pointerup", (event) => console.log("released", event.x));
```

Scene subscriptions support `pointerdown`, `pointerup`, `pointermove`,
`pointerenter` and `pointerleave`. Each detail owns `{ type, target, x, y,
button, modifiers }`; the listener receiver is `target`. Scene `x`/`y` are
window-content logical coordinates, shared with retained `bounds`, after
ancestor scroll offsets. They are not element-local or device pixels and are
not multiplied by the scale factor. Coordinates may be fractional or outside
the window during a captured drag; transport rounds them to float32, as for
native control pointer records. The native bridge subtracts GTK's surface origin
and maps the resulting window point into the drawing canvas, matching GTK's
pointer focus under client-side decorations. `button` is the GDK button number on press/up
(1 primary, 2 middle, 3 secondary), otherwise zero. `modifiers` is the native
GDK modifier mask at that input: Shift 1, Control 4, Alt 8, button 1 held 256,
with other GDK bits preserved. Press/release masks describe the state reported
by GDK, rather than a JavaScript-maintained pressed-button state.

Layout supplies rectangular border-box hit regions intersected with the window
and every ancestor clip/scroll viewport. Empty regions cannot be hit. Radius,
transparent paint, drawing paths and image alpha do not alter hit testing.
The last eligible element in scene paint order wins, including an eligible
descendant over its ancestor; ineligible elements do not intercept input.
By default native-control clipping viewports take precedence over every scene
element. With [scene stacking](#scene-stacking), a later eligible scene element
can cover a control. In both modes even a disabled control blocks hits on
elements behind it, including its own interactive ancestors.
Events target one element with no bubbling to ancestors.

On uncaptured input, a target change queues old `pointerleave`, then new
`pointerenter`, then the press, release or motion record. A native surface
enter/leave updates these boundaries without an extra motion record. GTK's
motion controller supplies window crossings. Leave uses the last canvas point
because the GTK leave signal supplies no coordinates. On press,
the target's declarative `dragCapture` policy takes effect **during native
dispatch**, before queueing the press or running any JavaScript. Subsequent
motion, additional button presses and releases target that attachment across
element bounds, clipped areas and native-control regions. Hover stays on the
captured attachment until the initiating button is released. Release queues
`pointerup`, clears capture, then queues leave/enter for the actual hit target.
Releasing a different button does not end the initiating drag. There is one
mouse-pointer capture per window; windows keep independent routing state.
This is pointer dragging, not native file drag-and-drop or multi-touch support.

Capture and hover clear synchronously on a broken GDK grab, `Window.hide()`,
native unmap, close request, close or disposal. A successful detach, subtree
disposal or eligibility removal retires the corresponding routing identity;
turning off `dragCapture` clears that element's capture. Cancellation does not
synthesize `pointerup` or promise a final boundary event. An application must
not rely on receiving a release after cancellation. Queue overflow also clears
capture before returning from native dispatch, even when the release record
cannot fit. Existing `{ type: "overflow", dropped }` window notifications report
lost input. Capturing again requires another press.

The native renderer copies validated hit records into bounded native storage,
stages them beside the candidate recording and controls, and publishes all
three in the same successful synchronous scene transaction. At most 4096 scene
regions and 128 native-overlay regions are retained per window; scene hit
records share the existing 16384-command/8 MiB packet limits. Allocation,
recording, asset or control-preparation failure preserves the old paint, hit
table, attachments and capture. Detach/re-attach increments the attachment
generation; window reopen increments the session generation. Deferred records
are revalidated at delivery, so an earlier listener can detach/dispose/reopen
without later stale records reaching a replacement attachment. Property-only
commits keep a surviving attachment's capture, even when its geometry moves.

JavaScript listeners run later through the bounded input FIFO; return values
cannot change targeting, capture, GTK propagation or default actions. The
window-level [GTK capture-phase controller](https://docs.gtk.org/gtk4/input-handling.html#event-propagation)
consumes routed scene input, including captured input above native controls;
uncaptured native-control input propagates normally. Existing native controls
retain control-local pointer coordinates and keyboard/IME behavior. Scene
pointer eligibility supplies no focus, Tab traversal, activation semantics or
accessibility peer; those are subsequent parts of #695.

Retained text-only paint updates preserve the committed hit table. Pointer
scenes use full layout for geometry/scroll changes so clipping and hit regions
cannot lag behind paint. This does not change the optimized reflow/scroll paths
for scenes without pointer regions. [Pointer tests](../tests/gui-pointer.test.ts)
exercise the managed contract and production native routing/queue/callback
machine code in both compiler GC modes with GTK service doubles. These CPU
probes are not real desktop, compositor or AT-SPI acceptance; the desktop and
accessibility validation belongs to the later #695 steps.

## Native controls and input

### Dropdown and visible list selection

```js
const repositories = new Element("dropdown", {
    accessibleName: "Repository",
    items: [
        { id: "nona", label: "Nona" },
        { id: "пример", label: "Пример" },
    ],
});
const branches = new Element("list", {
    accessibleName: "Branch",
    items: [],
    selectedId: null,
    height: 180,
});
repositories.on("change", (event) => {
    branches.update({ items: branchesFor(event.selectedId) });
});
```

Both controls accept `items: [{ id, label }]` and `selectedId: string | null`.
The default is an empty list with no selection, including after adding the first
items. IDs are unique, nonempty strings; labels may be empty or identical.
Labels never serve as identities. Item arrays and their `{id, label}` records
are copied by index using the array length captured before reading records,
then frozen. Custom iterators are not invoked; getters cannot extend the copy
beyond that captured length. Previously published property/event snapshots remain
unchanged after native input, replacement or disposal.

Each control holds at most **256 items**. IDs occupy at most **255 UTF-8 bytes**,
labels at most **1024 UTF-8 bytes**. Both must contain well-formed Unicode and
exclude NUL, U+001E and U+001F. The shared 128-control/window, 4096-element/tree,
64-level depth and 8 MiB scene limits still apply. Invalid or duplicate IDs,
invalid labels and an explicitly supplied unknown `selectedId` reject the entire
candidate, preserving properties, revisions, native rows and the prior scene.

Replacing `items` without `selectedId` preserves the selected ID if it survives,
otherwise clears selection to `null`. Supplying `selectedId: null` explicitly
clears selection. Reordering or renaming a surviving ID preserves selection.
Programmatic updates, including removal/empty-list clearing, emit no `change`.
Keyboard focus is independent: a surviving focused row keeps its ID and native
row, even when selection changes. Removing that row focuses the item at its
former position, clamped to the remaining range. An empty list retains focus on
the control, without selecting an item. Replacement never takes focus from
another control. `focus()` also preserves selection.

The visible list supports pointer selection and GTK keyboard navigation. Tab and
Shift+Tab traverse controls. The dropdown uses a native GTK menu button with a
combobox accessible role and a native popover/listbox with option rows. The
popup uses a scrolling viewport bounded to 320 logical pixels in height, with
a vertical scrollbar when needed. When the option list exceeds that height,
the popup includes the scrollbar width in its size request. GTK reports changes
to the viewport's vertical adjustment as row styles change during navigation.
The host remeasures after allocation so the reservation can change without a
scene update. Keyboard focus
scrolls rows into view. Enter or Space opens it, and arrows move provisional
focus and selection inside the popup. Enter,
Space or a pointer activation accepts the choice and closes it. Escape or
outside dismissal cancels provisional navigation and restores the accepted
selection. Replacing options keeps an open popup and surviving native rows;
removing its focused item uses the same clamped focus rule. No table
virtualization is provided. Default extents are 240 by 36 logical pixels for
dropdowns and 240 by 180 for lists; normal size/clip properties apply. Set
`accessibleName`; optional `role` assertions are `combobox` and `listbox`.

User acceptance/selection queues one deferred, frozen
`{type: "change", target, selectedId}` event. Properties update **before** listeners,
even if no listener subscribes. Reaccepting the already selected ID emits no
duplicate change. FIFO delivery, attachment epochs and window sessions follow
the existing controls contract. An item/selection update advances the state
revision; queued old ordinals are discarded rather than interpreted against a
replacement list. Listener additions wait for the next event; removals/disposal
take effect during delivery. A listener may replace a dependent list safely.

The managed wrapper establishes snapshots, validation, replacement and event
semantics; the native bridge validates payload bounds before mutation, stages
owned snapshots/new rows, then reconciles surviving rows in place. GTK sorting
uses only native state. Callbacks retain no managed Values and execute no JS.
Rollback, removal, window close and disposal release staged/live item references
and disconnect native signals. Selection scenes deliberately use full
serialization for reflow, scroll and text redraw, preserving live revisions and
options until an equivalent retained encoding is implemented.

See the runnable [dependent-selector sample](../site/samples/gui-selection.linux.mjs)
and [focused regressions](../tests/gui-selection.test.ts). Physical input and
live AT-SPI acceptance run in the hosted GUI bridge/desktop workflows. New
selection acceptance is pending successful hosted receipts at the tested commit;
the earlier #664 desktop receipts do not certify these controls.
Acceptance requires successful hosted `check`, `compare`, GUI bridge and all
eight X11/Wayland × scale 1/2 × GC off/on desktop rows at that revision. Retain
`selection-input.json`, the complete live accessibility snapshots and
`SELECTION-PASS.json` with the executable/source receipts. The harness must apply
`full-ci` and `gc-stress` to the PR before its CI-triggering push.
Selection receipts bind both initial and reopened controls to the owned PID and
session, a mapped/presented surface, the measured GTK backend/scale and exact
native allocations corroborated by live AT-SPI identities and ancestry.
Overflow coverage requires the last of 256 choices to start outside the popup
viewport and become fully visible through keyboard navigation before acceptance.
Wayland rows also drag the native scrollbar and click that final choice using
the compositor seat. Live component receipts bound the viewport height and
record the final row's visibility; navigation alone must not emit a change.

```js
const name = new Element("entry", {
    text: "Service",
    accessibleName: "Service name",
});
const run = new Element("button", { text: "Run service" });
const enabled = new Element("toggle", { text: "Enabled", checked: true });
window.setRoot(new Element("column", { gap: 8 }, [name, run, enabled])).open();
const unsubscribe = run.on("activate", () => console.log(name.properties.text));
enabled.on("change", (event) => console.log(event.checked));
name.on("input", (event) => console.log(event.text));
name.focus();
const removeShortcut = window.addShortcut(115, 4, () =>
    console.log("Control+s"),
);
```

GTK `GtkButton`, `GtkEntry`, `GtkPasswordEntry`, `GtkCheckButton` and
`GtkTextView` own control painting, native editing, selection, clipboard, focus
and IME preedit/commit. Nona does not
reimplement text entry from raw key events. Entries hold at most 1024 Unicode
characters. Password controls use a separate private buffer and expose only
masks to GTK's displayed editable; see the
[password input and confidentiality contract](gui.md#native-password-entry-693).
Default control extent is 120 by 36 logical pixels (entry/password width
240), constrained by the available width; explicit sizing uses the retained
layout. Native GTK minimums can exceed the content allocation and are clipped
by the control viewport. By default controls form an overlay above the Cairo
scene in retained traversal order.
Ancestor scroll offsets and rectangular clipping apply to the control viewport.

### Native control appearance

Native widgets use the system theme by default. Set the optional `appearance`
object to override supported presentation properties on a native control.
Consumers can detect this API via `capabilities.controlAppearance` from
`nona:gui`.
The frozen `capabilities.controlAppearanceFields` and
`capabilities.controlAppearanceStates` arrays list the supported fields and
states. Check the [backend matrix](gui.md#control-appearance-and-backend-support)
before choosing a target. If a host lacks the flag, omit `appearance`. If it
supports a subset, send only advertised fields and states. Unknown properties,
nested state overrides and invalid values reject the update. Supply fields
directly or in a state object.

- `background`, `color`, `borderColor` accept GUI hex colors.
- `radius`, `borderWidth`, `minWidth`, `minHeight` and `padding` use nonnegative
  logical pixels. Padding accepts a number or four values in top, right,
  bottom, left order. Normal content minima plus padding and borders set a
  floor for automatic control sizes, including cross-axis stretch, within
  the element's minimum and maximum constraints. With no positive normal
  minimum on an axis, stretch keeps its usual sizing on that axis. An empty
  or color-only appearance cannot turn element padding into scroll overflow.
  Explicit bounds still clip. Interaction states never move scene hit boxes.
- `fontSize` starts at one logical pixel. `fontWeight` accepts integers from
  100 through 1000. `fontStyle` is `normal` or `italic`. `fontFamily` names one
  installed family (up to 256 UTF-16 units, excluding control characters,
  double quotes and backslashes). GTK resolves missing fonts.

For each property the last applicable value wins in this order — direct
fields, `normal`, `checked`, `focus`, `hover`, `pressed`, `disabled`. For example,
`appearance: { color: "#223344", hover: { color: "#112233" }, pressed: { radius: 4 } }`
keeps the hover color while pressed under the pointer. GTK supplies the native
states, including focus within an editor, checked toggles and selected rows.
A widget that never enters a state ignores that override. The GTK backend
targets native descendants including indicators, editable text, dropdown
triggers and rows. It leaves native focus outlines and text selection intact.
For entries, password fields and textviews, GTK paints an explicit background
once on the outer box, including its padding. The text surface becomes
transparent for that state so a translucent color blends once with the scene.
Text-only overrides leave the theme's backgrounds alone.
The trigger and the popup rows use their own interaction states. A list styles
its rows, with normal fill and text styling on the list surface. A toggle's
indicator shares the outer colors and border. GTK still draws the check glyph,
arrow, caret and selection. Framework adapters resolve CSS, variables and
selectors into these values outside the compiler.

The object and its nested values are copied and frozen. Each update replaces
the complete appearance atomically with the scene. A failed update retains
the previous appearance and `appearance: null` restores the theme.
After a failed [virtual row update](../tests/gui-virtual.test.ts), the list
refreshes its ancestors' layout flags so reopening the window still emits
the committed control styles.
In the [appearance example](../site/samples/gui-appearance.linux.mjs), press
F6 to toggle the entry tint and Ctrl+E to switch between the two views.
Rounded ancestor clipping of native controls is rectangular for now.

The GTK renderer scopes a provider to one control and its native descendants.
The [hosted X11 driver](../tests/fixtures/gui/appearance_desktop.py) compares
the reset button with an always-themed sibling and checks native identity,
focus, editing and physical input across scene updates. It also checks
preedit during an appearance change, translucent padding and text areas,
standalone list selection and three gestures that cross interactive drawings
(a button press, text selection and a scrollbar drag).

Control properties add `text`, `enabled` (default true), `accessibleName` and,
for toggles, `checked` (default false). `role` may assert the kind's native role:
`button`, `textbox`, `password`, `checkbox` for buttons, entries, passwords and
toggles; incompatible roles reject before
native work. Password accessible names default to empty. Other accessible names default to `text`; use an explicit label for an
entry so its accessible name does not change with typed content. Names are
published via GTK's accessible label property. GTK supplies the actual role,
checked/disabled/focus state and text interfaces to the native accessibility
tree. A disabled control and its clipping wrapper stay out of keyboard focus
traversal. The hosted input probe queries AT-SPI and exercises native Tab
navigation.

### Scene stacking

When `capabilities.sceneStacking` is true, `new Window({ stacking: "scene" })`
opts the entire window into retained paint order. The default is
`stacking: "native"`. Both modes support themed and styled native controls.

In scene order a container paints its background and border, its children in
array order, then its scroll tracks. Nested stacks follow the same rule.
For example, in `[entry, drawing, button]` the drawing covers the entry and the
button covers both. The drawing passes pointer input through unless it has
`pointerEvents: true`. Visible tracks own input above their descendants.
Wheel targeting starts at the topmost eligible element and follows its scrolling
ancestors. A passive scroll panel takes wheel input over its body but passes
[track clicks and thumb drags](../tests/gui-scroll.test.ts) through to the
scrollbar underneath. An existing [scene capture](#scene-pointer-routing-and-capture)
still owns the gesture. When a press reaches a native control or a primary
press reaches a track, the [window pointer router](../tests/gui-pointer.test.ts)
leaves motion and release to GTK even over an interactive drawing. This
preserves button presses, text selection and scrollbar drags across scene
updates. GTK also receives additional button presses during the gesture.
Each release ends ownership of that button only. The last release refreshes
scene hover at the release point. A fresh press of the only remaining button
starts a new hit test. If the router cannot allocate space for another held
button, it cancels the gesture and hit-tests the new press. A broken grab,
queue overflow, hiding, unmapping or closing the window clears GTK gesture
ownership and scene capture.
Native popups keep their own surface.

Layout intersects rectangular control viewports, hit regions and accessible
bounds with the same inherited clip. Rounded Cairo clips affect paint only.
In scene order GTK and scene input share whole logical pixels. After clipping,
layout rounds the left and top edges down and the right and bottom edges up.
Empty intersections stay empty. Right and bottom edges are exclusive, and
paint order resolves overlaps in a shared pixel. Public layout bounds and
Cairo drawing coordinates retain their fractional values.
The renderer rebuilds layered packets even for resize, text and scroll edits.
It stages the recordings and hit regions before publishing them together with
the controls. Reordering keeps the same attached GTK widgets and editing state.
Paint layers cannot take keyboard focus. The [pointer transaction
probe](../tests/gui-pointer.test.ts) checks reorder, capture and rollback.

### Image-and-label buttons

`button` also accepts an optional `src` image path. Set `src: null` to return
to a text-only button; empty paths, NUL and non-string values other than null
are rejected. Relative paths resolve beside `process.execPath`, independently
of the working directory, just like scene image assets. Use packaged PNG files
for portable results; the GTK texture loader may support additional formats.
Construction of an unopened tree does not read the file.

The managed layout reserves 146×36 logical pixels by default for a button with
an image (120×36 for text-only buttons). The image occupies 20 logical pixels
with a six-pixel gap before the label. Numeric/fill sizes, available width,
constraints and padding still apply; long labels should use an explicit width.
GTK scales the image and content with the window's device scale.

There is exactly one native `GtkButton`, with a passive horizontal image/label
box as its child. The box, image and label are not independently focusable and
have no scene IDs, listeners or attachment generations. GTK supplies ordinary
Tab/Shift+Tab traversal, visible focus, pressed feedback and disabled behavior.
An image does not add a tab stop. The effective accessible name is always
`accessibleName || text`; the filename never becomes the name. Give an image-only
button a nonempty `accessibleName`. On every content replacement Nona explicitly
sets GTK's accessible label, including when it becomes empty, as required by
[GTK's child-content contract](https://docs.gtk.org/gtk4/method.Button.set_child.html).
The native button retains its identity and focus across successful content edits.

The native transaction decodes the image and builds independently owned child
content before publication. Asset/decoding/widget-construction or recording
failure releases candidate resources and keeps the committed child, name, state,
packet and bounds. A failure later in a multi-button candidate also releases
earlier staged children. Full scene reconciliation rechecks the image file;
text-only scene repaint paths retain the committed GTK child. Replacing content,
removing `src`, detaching, closing or disposing releases the old child and its
texture. Closed windows rebuild content on reopening.

Buttons remain leaf elements: **all** scene children are rejected, including
passive text/images, containers and other interactive controls. Describe the
button with properties rather than nesting elements. An interactive scene
ancestor does not receive a second activation or pointer notification for a
native button hit. A disabled button also blocks its interactive ancestor.

Captured pointer notifications (`pointerdown`, then `pointerup` on release)
precede the button's semantic `activate` in GTK signal order. Nona does not
synthesize activation from these notifications: GTK's `clicked` signal is the
single semantic source. Return and KP_Enter first queue `keydown`, request GTK
activation once and consume the native press. Space propagates to GTK, which
provides its usual pressed feedback and release activation. `keyup` is queued
at native capture; GTK may defer `clicked`, so do not assume activation has
already arrived in a keyup listener. Events are delivered later in FIFO signal
order, directly to the button, with no bubbling to scene ancestors. Window
shortcuts still run before target handling and may consume a matching key.

The runnable [image-and-label sample](../site/samples/gui-composite.linux.mjs)
uses an explicit accessible name and updates passive status text on activation:

```sh
mkdir -p work/gui-composite/gui-assets
node dist/cli.js build site/samples/gui-composite.linux.mjs --target linux-x64 -o work/gui-composite/demo
cp site/samples/gui-assets/pixels.png work/gui-composite/gui-assets/
./work/gui-composite/demo
```

The [composite tests](../tests/gui-composite.test.ts) run managed packet checks
and native CPU probes in both GC modes, including actual GTK argument decoding,
single activation routing, resource ownership and fault rollback. CPU probes
replace GTK and do not establish physical keyboard or focus behavior. The
opt-in [desktop fixture](../tests/fixtures/gui/composite.mjs) and
[driver](../tests/fixtures/gui/drive-composite.py) check physical pointer,
Return/KP_Enter/Space activation, mixed entry/button/toggle Tab/Shift+Tab traversal,
disabled controls, content/name changes and missing-asset rollback through GTK
and AT-SPI. Run only on a disposable Ubuntu desktop with the
[desktop dependencies](gui.md#validation-and-acceptance-receipts):

```sh
xvfb-run -a dbus-run-session -- env NONA_GUI_COMPOSITE_DESKTOP=1 GTK_A11Y=atspi GDK_SCALE=1 node --test --test-concurrency=1 --test-name-pattern='physical GTK composite' dist/tests/gui-composite.test.js
```

Repeat with `GDK_SCALE=2`. Each invocation selects both compiler GC modes;
hosted validation supplies real desktop evidence. General passive scene
accessibility and live scale-change acceptance belong to the following step.

### Multiline textview

```js
const question = new Element("textview", {
    text: '{\n  "question": "Привет 🐈"\n}',
    width: "fill",
    height: 160,
    editable: true,
    wrap: true,
    accessibleName: "Question",
});
const output = new Element("textview", {
    editable: false,
    height: 180,
    accessibleName: "Output",
});
question.on("input", (event) => console.log(event.text));
// Install on the owning window, including when question has input focus.
const removeSubmit = window.addShortcut(65293, 4, () => {
    console.log(question.properties.text); // Ctrl+Return
});
// Optional numeric-keypad equivalent: window.addShortcut(65421, 4, submit).
```

`textview` is a leaf native control with one `GtkTextBuffer` and one
[`GtkTextView`](https://docs.gtk.org/gtk4/class.TextView.html). `editable` and
`wrap` are booleans, both defaulting to true and accepted only for this kind.
The default extent is 240 by 120 logical pixels, constrained by available width.
Wrapping prefers words and also breaks long words. Setting `wrap: false` enables
horizontal scrolling. GTK supplies automatic scrollbars, pointer and keyboard
selection across lines, caret navigation, copy/cut/paste shortcuts and input
methods. Enter inserts a newline; it never activates a textview. Read-only mode
keeps the widget focusable and selectable, including native copy shortcuts and
GTK's accessible text interface. `enabled: false` separately disables interaction.
The inner scroller stays inside the existing ancestor-clipped control viewport;
it does not change an ancestor's retained `scrollX` or `scrollY`.

`text` accepts well-formed Unicode without NUL, up to **65,535 UTF-16 code units**
in both modes. Newlines count as one unit; a supplementary character such as
`🐈` counts as two. This is JavaScript string-length indexing, not GTK's Unicode
character offsets. Lone surrogates and over-limit programmatic updates throw
before native work. Native insertion that would exceed the limit is rejected
as a whole, without truncating a character. GTK may already have deleted a
selection before a replacement paste's insertion is rejected. The text-event
bridge carries up to 196,605 UTF-8 bytes plus its terminator, so every accepted
string fits, including 65,535 three-byte BMP characters. NUL, lone high/low
surrogates and strings above the ceiling are rejected with `TypeError`, rather
than truncating or replacing them. The ceiling matches the existing GUI string
contract; it is a buffer capacity, not a log retention policy.

An `input` event owns a complete committed buffer snapshot, including empty
edits, and updates `properties.text` before listeners. IM preedit is not committed
text. Explicit `update({text})` replaces the whole native buffer, clears the
selection, puts the caret at offset zero and scrolls to the beginning. It cancels
pending incremental viewport restoration, emits no user input event, and invalidates older
queued input by revision, even for the same string. Layout, caption paints,
`editable` and `wrap` updates reuse the existing view/buffer and do not write its
text. Earlier property/scene snapshots stay immutable and a failed candidate
does not change the committed native buffer. Close/reopen restores managed text
in a new native view; unpolled edits discarded by close are not restored.

The submission pattern uses synchronous native window capture: a matched
Ctrl+Return or Ctrl+KP_Enter is consumed before GTK inserts a newline and queues
one callback until that key is released. Focus loss clears the repeat latch.
While the focused textview reports nonempty GTK
[`preedit-changed`](https://docs.gtk.org/gtk4/signal.TextView.preedit-changed.html)
text, shortcuts propagate to its input method without submitting. A Ctrl+Enter
press used during composition stays suppressed until release, even if its
commit clears preedit before an auto-repeat arrives. Use this
window shortcut rather than trying to cancel a deferred `keydown` listener.
As with other shortcuts, FIFO overflow can drop the callback after consumption.

#### Selection and incremental output

`textview.getSelection()` requires an attached control in an open window. It
returns a fresh `{start, end, anchor, caret, text}` snapshot from one synchronous
native buffer read, including native edits whose deferred `input` event has not
yet run. Offsets are zero-based **UTF-16 code units**; `[start, end)` is the sorted,
half-open range. `anchor` is the fixed selection bound and `caret` is the moving
insertion position, so backward selection has `anchor > caret`. With no
selection all four offsets are equal and `text` is `""`. GTK character offsets
are converted explicitly across supplementary characters. Returned strings and
offsets remain owned by the caller after later edits, replacement or disposal.
Reading selection does not deliver input or change `properties.text`.

`textview.appendText(text, {trimStart: 0, followEnd: false})` returns the element
and also requires an attached textview in an open window. It removes `trimStart`
units from the **old native buffer**, then appends `text` in one native insertion.
New text is not part of the trim. For example, trimming three units from
`"a🐈\nЖ"` and appending `"\nresult"` gives `"\nЖ\nresult"`.

`trimStart` must be an integer in `[0, oldText.length]` and must not split a
surrogate pair. Invalid offsets, a resulting buffer above 65,535 units and
revision exhaustion throw `RangeError`. Text uses the Unicode validation above;
`followEnd` must be a boolean and options must be an object (`TypeError`). The
complete operation is validated and its managed/native storage prepared before
mutation; rejected operations preserve text, selection, viewport and revision.
Both editable and read-only buffers accept programmatic appends.

The native bridge deletes/inserts ranges without replacing the buffer. Selection
direction and each caret/bound remain on the same old text, including insertion
exactly at a selection boundary; appending at an old end does not extend a
selection. A position `p` becomes `max(0, p - trimStart)`. The visible text anchor
and its horizontal/vertical pixel offsets are retained through GTK wrapping and
head deletion; removed anchors clamp to the beginning, within GTK's available
scroll range. `followEnd: true` explicitly scrolls to the new end while retaining
the caret and selection. Without it, output stays at its existing text anchor,
even if that anchor used to be at the end. An empty append is still a
programmatic mutation and invalidates older queued edits.

After success `properties.text` contains the complete updated native text;
older properties snapshots stay immutable. No synthetic `input` is emitted and
older queued edit snapshots are invalidated by revision. Viewport restoration
runs in a native GLib idle after GTK has validated wrapped line heights; keep the
normal Nona event loop running to finish it. Multiple appends before that idle
share a native mark that follows the retained text. Replacement, detachment,
window closure and disposal cancel that idle and release its native mark/storage.
Pending requests compose in call order: a follow request targets that append's
end with bottom/right alignment; a later default append retains that target and
alignment, while another follow request retargets the latest end. This preserves
the previously requested viewport without waiting for an idle between batches.

The bridge establishes these guarantees for applications; GTK owns editing,
accessible text/selection, rendering and desktop clipboard transfer. Focused
[managed and native CPU probes](../tests/gui-text.test.ts) exercise the UTF-16,
mutation, ownership and viewport-operation contract in both GC modes. These
probes replace GTK calls and do not prove actual layout or desktop transfer.
The [runnable multiline/output sample](../site/samples/gui-multiline.linux.mjs)
demonstrates these APIs. Dedicated [physical desktop acceptance](gui.md#multiline-desktop-acceptance-692)
checks X11/Wayland composition, selection, accessibility and cross-window clipboard
transfer; successful hosted receipts for the final revision remain required.

#### Clipboard writing

`window.writeClipboardText(text)` returns the window and requires it to be open.
It writes to the desktop's regular clipboard (not X11 primary selection).
Text must be a primitive string containing well-formed Unicode without NUL.
The clipboard-specific capacity is **1,048,576 UTF-16 code units** (`text.length`),
including line breaks; a supplementary character counts as two units. The UTF-8
transport allows **3,145,728 bytes excluding its terminating NUL**, enough for
every accepted string, including all three-byte BMP characters at the limit.
Lone high/low surrogates, embedded NUL, non-strings and over-limit text throw
before replacing the provider. Packet preparation and native validation complete
before the write, so rejection leaves the entire previous clipboard available.
Empty text replaces it with a valid empty string; this differs from no text offer.

One call can copy a complete filtered log from an application's data model
without an attached textview. Clipboard capacity does not enlarge the separate
65,535-unit textview/input limits, scene limits or normal polling storage. The
[multiline sample](../site/samples/gui-multiline.linux.mjs) copies exactly 1,500
synthetic lines (151,500 UTF-16 units, including Cyrillic, supplementary characters
and line breaks) while rendering only a 40-line excerpt.

The call synchronously copies the validated text into native GDK-owned
providers. Remote UTF-8 requests use the copied bytes directly, so an
incremental X11 transfer does not have to run the GTK string converter.
The accompanying string provider supports local and legacy text formats.
No pointer into a JS string, transfer buffer or element survives the call.
A later write replaces the prior provider independently of selection and
control lifetimes. [GDK clipboard ownership](https://docs.gtk.org/gdk4/method.Clipboard.set_content.html)
Closing or disposing the writing window does not clear the clipboard while the
process/display connection remains alive. Other applications may replace it.
External paste requests are asynchronous: keep at least one window open and the
normal Nona/GLib event loop running. Closing the last window stops the GUI poller
from servicing GTK, even if a timer or other I/O keeps the process alive. Clipboard
availability without a servicing window, and persistence after process exit,
depend on a desktop clipboard manager and are not promised;
Nona does not request a persistent clipboard-store operation.
The managed and compiled-native regressions in
[`gui-text.test.ts`](../tests/gui-text.test.ts) compare complete payloads in both
GC modes, including replacement, empty writes, exact boundaries, rejected native
packets, transfer-buffer reuse and writer closure. The physical
[desktop matrix](gui.md#multiline-desktop-acceptance-692) separately checks the
GDK provider and event-loop lifetime with an independent peer process.

### Shared control events and ownership

At most 128 controls may be attached to a window. Control IDs, attachment
generations and state revisions must fit positive signed 32-bit integers;
exhaustion fails rather than wrapping. New native widgets are staged before
committing a scene; an existing entry is reused by ID and attachment generation.
Successful commits synchronize native sibling order without unparenting retained
widgets. A graphics failure before control preparation leaves the committed
controls usable, including their native entry state.
Each window has 256 native control records for the 128 live widgets and up to
128 staged replacements. The synthetic shortcut record has separate storage,
so replacing an entire tree at the public limit does not exhaust staging.

In the Linux x64 scene packet, words 16 and 17 hold canvas width and height.
Native stacking uses two zeros. Scene stacking requires two positive signed
32-bit dimensions. If only one dimension is zero, the renderer
[rejects the packet](../tests/gui-packet.test.ts) before staging any
recording or control.

The Linux x64 scene protocol assigns opcodes 10–17 to button, entry, toggle,
textview, password, pointer region, dropdown and list, in that order. An
optional appearance record (18) immediately follows its matching control.
Scene stacking also uses scroll-track targets (19) and wheel-only viewport
bodies (20). Both carry clipped bounds in their first four scalars. The
host copies both into the ordered hit table and creates GTK input widgets
only for tracks above native controls. Selection changes use
event code 25. [The native input records](../src/runtime/gui-input-records.ts)
define the 336-byte control stride and the per-kind fields used by the input,
focus and scene transactions. The [mixed-control regression](../tests/gui-selection.test.ts)
exercises these private records together, including reconciliation and cleanup.

`element.on(type, listener)` returns an idempotent unsubscribe function. Events
are `activate`, `input`, `change`, `focus`, `blur`, `keydown`, `keyup`,
`pointerdown`, `pointerup`. Native controls accept these subscriptions; scene
pointer subscriptions follow the [scene pointer contract](#scene-pointer-routing-and-capture).
The receiver and `event.target` are the element. `input` supplies `text`,
`change` supplies `checked`, key events supply a GDK `keyval` and `modifiers`,
pointer events supply `button`, control-local logical `x`/`y` and `modifiers`.
Text/checked properties are updated before listeners, without resetting the
native widget. Programmatic `update` emits no synthetic user input event.
Native edits copy private state; reading `properties` publishes a frozen
snapshot. Previously published snapshots retain their old text/checked values,
including across empty committed edits. The construction/native-state regression
in `tests/gui-controls.test.ts` checks publication and bounds unobserved edit work.
Element validation creates ordinary bags of own data properties, so publication
uses the existing rooted native freeze walk through a private compiler binding.
The x64 emitter loads the original callables only in the linker-owned
`nona:internal/gui-elements` and `nona:internal/gui-scene` module bodies. Neither
helper is installed on the global object, even before module evaluation or in
console-only programs. Flattened native CPU probes supply explicit test hooks.
Publication retains every own data field, its order and value, and makes it
non-writable and non-configurable; padding and drawing commands remain
independently frozen. Arbitrary application objects and the
public `Object.freeze` protocol still use their general reflection path.

GTK dispatch runs first, and JavaScript observes queued native signals later.
Within input, events are FIFO in native signal order: captured pointer/key
notifications precede semantic activation/change, and IME input is emitted when
GTK changes committed text. GTK can emit multiple intermediate changes for one
edit; each copied snapshot is delivered separately. Ordinary observed keys
propagate to GTK. Return/KP_Enter on buttons/toggles invoke GTK activation and
consume the press at native capture, so default handling cannot activate again;
entries and textviews retain GTK propagation and IME handling. Gestures do not claim sequences,
and JS listener return values are ignored. There is no `preventDefault`, synchronous JS propagation decision,
DOM bubbling or promise that the current native state equals an older queued
snapshot. Listener additions take effect on the next event; removals/disposal
take effect during delivery. Exceptions follow the normal I/O-loop policy.

The managed wrapper retains owned records, including unobserved key releases,
until delivery rechecks session, attachment, epoch and state revision. It then
resolves the current listeners: a callback can subscribe to a later record
already captured in the same batch. Without listeners, input/toggle state still
updates, but no public detail or listener snapshot is built. A single listener
is selected before its call without an intermediate array; additions during
that call wait for the next event. Multiple listeners retain the removal-aware
snapshot. Every observed record gets a fresh detail shared by its listeners.
The focused regressions in `tests/gui-controls.test.ts` cover late keyup
registration, unobserved state, listener mutation and event identity. These
managed checks establish equivalence and removed work, not hosted input latency.

Tab/Shift+Tab follow GTK focus traversal. Space uses GTK's native activation;
Enter/KP_Enter activate buttons and toggles once during native key dispatch;
an entry retains GTK's native Enter behavior and emits `activate`. `focus()`
requires an attached control in an open window. Detached/disposed generations
cannot receive pending events. Native widget identity survives layout updates,
so those updates do not cancel composition or reset the caret.
During [modal confirmation](gui.md#asynchronous-modal-confirmation) or
[file selection](gui.md#asynchronous-filtered-file-selection), owner
`focus()` requests throw, native keyboard/pointer capture consumes background
input, and managed delivery suppresses owner control/shortcut events, including
events already copied into a poll batch. Completion restores the actual native
invoker by ID/attachment epoch only while attached, enabled, mapped and live;
otherwise it clears owner focus. Detaching and reattaching the same element
invalidates its old attachment epoch. GTK keeps Tab traversal inside the alert;
timers, Promises and I/O continue. Only the explicit result `"accept"` authorizes
a destructive action; the string `"cancel"` is also truthy.

`window.addShortcut(keyval, modifiers, listener)` installs up to 32 synchronous
native capture rules and returns a remover. Keyvals are GDK integers; modifiers
use Shift=1, Control=4, Alt=8, Super=0x04000000, Hyper=0x08000000,
Meta=0x10000000. Lock/button bits are ignored. The first matching rule consumes
the key press before GTK target/default processing, queues `shortcut` to its
callback and prevents that key from editing a control. An open dropdown popup
uses the same window rules while it holds keyboard focus. GTK handles unmatched
popup keys normally. Rules are restored on reopen. A removed rule's queued
callback is ignored. The native capture rule applies before its JS callback
runs. Input overflow can drop the queued callback after the key was consumed.
See the
[bounded event transport](gui.md#private-bridge-protocol-version-5).

See [folder selection](gui.md#asynchronous-folder-selection) for asynchronous
chooser ownership and cancellation during parent close/disposal. Actual IME
composition and backend-specific desktop evidence remain required acceptance
receipts; Unicode transport probes alone do not establish them.

## Scene accessibility

Committed passive text is exposed through GTK's AT-SPI Text interface, including
Unicode, combining characters and embedded newlines. Its default role is `label`
and its name defaults to the full text. `accessibleName` overrides the name
without replacing accessible text for roles that support naming. An image
remains decorative unless it has `role: "img"` and an accessible name. Supported
passive metadata is deliberately limited to these combinations:

| Element kind                | Supported explicit roles               | `selected`                         |
| --------------------------- | -------------------------------------- | ---------------------------------- |
| `text`                      | `label`, `heading`, `status`, `option` | Boolean only with `option`         |
| `image`                     | `img`                                  | Unsupported                        |
| `row`, `column`, `stack`    | `group`, `listbox`                     | Unsupported                        |
| `drawing`                   | None                                   | Unsupported                        |
| `button`, `entry`, `toggle` | Their existing native roles            | Unsupported; toggle uses `checked` |

The empty role resets passive metadata to its default. `selected: null` means
unspecified; `false` explicitly exposes selectable but unselected, and `true`
exposes selected. An `option` must be a direct scene child of a `listbox`.
Names on non-text passive elements require an explicit supported role. Unknown
roles, invalid types and unsupported role/state combinations throw during managed
validation; invalid option ancestry rejects publication before submitting the
candidate to GTK. GTK 4.14 maps `group` to AT-SPI `grouping`, `status` to `STATUS_BAR`
and `option` to `option pane`. GTK 4.14 gives a status peer an empty accessible name
even when `accessibleName` is set. Its current text remains available through AT-SPI Text.

```js
const status = new Element("text", {
    text: "Ready\nNo work pending",
    role: "status",
    height: 56,
});
const profile = new Element("text", {
    text: "Local profile",
    role: "option",
    selected: true,
});
const profiles = new Element(
    "column",
    {
        role: "listbox",
        accessibleName: "Profiles",
    },
    [profile],
);
// After a successful application selection:
profile.update({ selected: false });
status.update({ text: "Finished\nNo work pending" });
```

These roles describe passive content. They add no keyboard handlers, selection
actions or Tab stops. Applications implement selection policy using their
controls/shortcuts; use native buttons for keyboard-activatable cards and
image-and-label navigation. A `status` role exposes current information; automatic
screen-reader speech and live-region announcement timing are outside this API.

The managed encoder derives accessibility from candidate bounds and private
validated properties for every publication path: full scenes, retained subtrees,
geometry/scale reflow, text-only edits and scroll-only edits. Text reuses the
packet's UTF-8 encoding, restoring line separators for AT-SPI. The native
`gui-accessibility.ts` module validates a bounded trailer and stages an off-tree
GTK peer subtree. GTK copies text/names synchronously. Recording, controls,
pointer regions and peers publish during one synchronous native transaction
without dispatching GTK or JS between preparation and commit. A failed candidate
discards its peers and leaves all committed state intact.

Scroll-only publication keeps the complete peer tree, including unchanged
siblings and role-bearing ancestors. Its translated bounds become the retained
geometry for subsequent text-only updates; a rejected scroll leaves both the
previous peer tree and retained geometry intact.
If retained string reservations leave insufficient room for accessibility, full,
text-only and scroll-only updates retry fresh construction before rejecting a
scene that exceeds the complete submission limit.

There are at most 4096 passive peers per window plus one presentation container;
the complete submitted packet remains bounded by 8 MiB. Peers follow logical
clipped bounds; a fully clipped leaf is omitted. Partially clipped text exposes
its complete text. Text-only GTK label peers use an empty `GtkBinLayout` to
replace intrinsic text measurement: their minimum and natural content sizes are
zero, allowing `GtkFixed` to allocate the requested clipped bounds even for
one-pixel multiline text. A GTK size request alone is only a minimum, and
ellipsizing cannot constrain intrinsic height. Passive group/listbox peers use
`GtkCustomLayout` with zero minimum/natural content measurement and allocate
each child at its copied parent-relative position and committed size request.
Overflowing descendants therefore cannot enlarge a container's allocation,
including nested containers. Passive containers allow GTK overflow because
managed bounds already include inherited clipping; children remain exposed
outside an unclipped container. These layouts are confined to invisible
passive peers; native controls keep GTK's ordinary measurement.
Detach, root replacement and disposal remove the corresponding
peers; closing a window releases its subtree and reopening builds fresh peers.
AT-SPI object paths are snapshot identities and may change on successful updates;
clients must rediscover current objects. Passive role containers organize passive
peers; native controls retain their authoritative GTK overlay objects.

Peers cannot target pointer input, paint content or take focus: their presentation
container has zero opacity and every peer is non-focusable/non-targetable. Cairo
remains the visual source. Native controls receive no duplicate scene peers;
GTK's single composite button remains the semantic image-and-label control.
Its explicit `accessibleName` remains authoritative when an image is removed
and GTK replaces the composite child with a plain visual label.
The selected stacking order, nested scene hit testing and FIFO event
ordering therefore continue to apply. Scene press/motion/release notifications
do not add bubbling or synchronous JS propagation decisions.

The scene builder reuses bounded scratch storage for accessible geometry.
Each native submission owns the copied trailer, so another layout or a failed
recording cannot overwrite a committed accessibility snapshot.

[Accessibility tests](../tests/gui-accessibility.test.ts) check managed validation,
candidate rollback, Unicode, retained/scroll geometry and native construction
failure in both GC modes. The synthetic
[desktop fixture](../tests/fixtures/gui/interaction.mjs) and
[physical driver](../tests/fixtures/gui/drive-interaction.py) require actual AT-SPI
text, roles, names, selected-state changes and removal, physical splitter
press/motion/release and capture cancellation on hide, detach and close, plus
pointer/Enter/Space activation and mixed native Tab traversal. Real
`Component.GetExtents` must match the clipped logical allocation for 1×1
multiline text and both edges of partially scrolled multiline labels, including
a one-pixel remaining slice, while `Text.GetText` still returns their full text.
Scrolling fully out of view must remove the peer. The fixture also covers
10×10 groups and nested listboxes with overflowing 100×20 children: real
container and child extents must each match their own committed bounds before
and after a scene update and live scaling. Hosted rows cover
X11/Wayland, scales 1/2 and GC off/on; Wayland scale-1 rows also require another
presented frame on the same surface after a live transition to scale 2. See the
[evidence contract](gui.md#scene-interaction-and-accessibility-receipts).
