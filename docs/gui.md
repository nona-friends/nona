# Ubuntu native GUI foundation

`nona:gui` is an opt-in, experimental Linux x64 host module for #664. The
module implements native GTK 4 windows, deferred events, retained
elements, layout, styling, drawing, local assets, native controls, input and
asynchronous folder selection and safe modal confirmation. A Nona-owned service-console example and hosted
desktop acceptance workflow are included. All eight native desktop scenarios
and the separate instrumented replay passed before #664 was closed.

`measureText(text, options = {})` measures Pango logical/ink bounds, first
baseline and visual line count without opening a window. Text elements share
its fonts, wrapping, ellipsis, text alignment and Unicode color spans; see the
[text layout contract](gui-elements.md#text-measurement-and-layout). The
[multilingual sample](../site/samples/gui-text.linux.mjs) demonstrates measured
labels, wrapped values and highlights. Build it with
`node dist/cli.js build site/samples/gui-text.linux.mjs --target linux-x64 -o work/gui-text`.
New #696 geometry receipts are separate from the earlier #664 acceptance.

## Platform and dependencies

The hosted window bridge and desktop acceptance passed on Ubuntu 24.04 LTS
x86-64. The supported baseline is **Ubuntu 24.04 x86-64, GTK 4.14 and
GLib/GObject/GIO 2.80**.
The chooser uses [GtkFileDialog, introduced in GTK 4.10](https://docs.gtk.org/gtk4/class.FileDialog.html);
the earlier GTK 4.0/Ubuntu 22.04 compatibility claim no longer applies.
Install `libgtk-4-1`; the loader resolves `libgtk-4.so.1`,
`libgobject-2.0.so.0`, `libglib-2.0.so.0`, `libgio-2.0.so.0`, `libcairo.so.2`,
`libpango-1.0.so.0`, `libpangocairo-1.0.so.0`, `libpangoft2-1.0.so.0` and
`libfontconfig.so.1` and their system dependencies. The rendering baseline is
GTK 4.14, GLib/GObject/GIO 2.80, Cairo 1.18, Pango 1.52 and Fontconfig 2.15,
using Ubuntu 24.04 distribution packages. These are supported library floors;
the newest directly imported GTK APIs are `GtkFileDialog` and `GtkAlertDialog` (4.10), while imported
GLib/GObject/GIO APIs predate 2.80. Older combinations are unvalidated and
unsupported. The hosted check on stock Ubuntu 20.04 confirmed that the non-GUI
binary starts and produces the expected output. The GUI executable exits at the
ELF loader because the stock system lacks the required GTK 4 libraries.
No C compiler, application helper library, browser, WebView, DOM, Node.js or
Electron is used by a compiled application. Missing libraries fail at ELF
load time. With libraries installed but no working display, `open()` throws
an initialization error without terminating the process. Import and
construction alone do not initialize GTK. Failed initialization is cached;
retry in a new process after correcting the display environment.

This is a narrow opt-in exception to the dependency-free native executable
rule: only an image using the GUI bridge imports these desktop libraries.
Console binaries keep their previous dependency set, including static,
libc-free ELF output when no library FFI is used. Other targets are rejected
at compile time. Agent programs are rejected at code generation; native
entry also checks Linux gettid equals getpid before touching GTK. No GTK
access is supported from runtime worker threads, which lack libc TLS.

The compiler includes the GUI provider for explicit imports or literal
`process.getBuiltinModule("nona:gui")` requests. Computed built-in discovery
alone excludes this provider so console programs do not acquire GTK dependencies.
A computed lookup can use the GUI module after an explicit request links it.

## Angular and Vue integration readiness

The published v0.1.0 adapters ran native GTK applications on
[Nona v0.38.0](https://github.com/nona-friends/nona/commit/f7839e01ce0512689c2cb5dd7b576f01d5ac5e7c).
The shared task list still needs hosted acceptance on **both Ubuntu and
Windows** for v0.40.0. Keep [#772](https://github.com/nona-friends/nona/issues/772)
open as the umbrella until its checklist is complete. Each package owns its
framework compiler integration and renderer. Nona supplies the shared
[retained scene](gui-elements.md) from [#664](https://github.com/nona-friends/nona/issues/664)
and requires neither framework.

### Published adapter results

The following v0.1.0 results cover Ubuntu 24.04 x64, GTK 4.14+ and X11/Xvfb
with the [system libraries above](#platform-and-dependencies). Both releases
used Node.js 22.22.3 for build tooling. Their `test-report.json` assets record
the consumer and ticket workspace executable hashes and native observations.

| Adapter revision                                                                                                                  | Framework versions                | Hosted results on Nona v0.38.0                                                        |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| [angular-nona-compat e33b3d6e](https://github.com/nona-friends/angular-nona-compat/tree/e33b3d6e2372f11dfdff70b898ec4981450b52ee) | 18.2.14                           | AOT ELF, GTK counter, installed consumer ELF and native ticket workspace passed.      |
| Angular e33b3d6e                                                                                                                  | 19.2.25, 20.3.36, 21.2.27, 22.3.3 | AOT ELF and GTK counter passed for each. Installed consumers passed build tests only. |
| [vue-nona-compat 71b0bc61](https://github.com/nona-friends/vue-nona-compat/tree/71b0bc61b0e90e528d7abc4ae9b08dc3f417179c)         | 3.5.22                            | SFC demo, GTK counter, installed consumer ELF and native ticket workspace passed.     |

See the [Angular release assets](https://github.com/nona-friends/angular-nona-compat/releases/tag/v0.1.0)
and [tag run](https://github.com/nona-friends/angular-nona-compat/actions/runs/50282294466).
The [consumer workflow](https://github.com/nona-friends/angular-nona-compat/blob/e33b3d6e2372f11dfdff70b898ec4981450b52ee/.github/workflows/consumer.yml)
only launches an installed ELF for Angular 18. The [Vue release assets](https://github.com/nona-friends/vue-nona-compat/releases/tag/v0.1.0)
and [tag run](https://github.com/nona-friends/vue-nona-compat/actions/runs/50282275007)
cover Vue 3.5.22. Both ticket workspaces exercised 250 and 1,000 records.
Neither run establishes support for other versions or the v0.40.0 candidate.

### Outstanding host and styling work

- **Windows x64** is unsupported for both adapters in this checkout.
  [#784](https://github.com/nona-friends/nona/issues/784) calls for GTK 4
  with its Win32 backend. The same application source and retained scene
  must support editing, focus, selection, accessibility and event lifetime
  on both platforms. The [settings form](win32-settings.md) has a narrower
  API. A Node/WPF preview supplies no evidence of a Nona-built EXE.
- **macOS x64 and arm64** are unsupported. [#785](https://github.com/nona-friends/nona/issues/785)
  depends on the shared scene contract in #784. Its AppKit host requires
  separate native runs on both architectures.
- **UI libraries** need accessible styled controls across hosts
  ([#786](https://github.com/nona-friends/nona/issues/786)).
  [Draft PR #787](https://github.com/nona-friends/nona/pull/787) adds
  state-specific appearance and scene stacking for GTK on Linux. Verify
  these on the candidate commit and check each new host independently.
  Framework CSS interpretation stays in the adapters. The
  [Angular settings preview](https://github.com/nona-friends/angular-nona-compat/issues/14)
  covers selected Taiga controls. The reusable logical DOM and CSS cascade
  remain under [Angular #16](https://github.com/nona-friends/angular-nona-compat/issues/16)
  and [PR #17](https://github.com/nona-friends/angular-nona-compat/pull/17).
  Museum must exercise the original theme from the installed Taiga package.
  Template support is limited to mapped elements and styles. Arbitrary HTML,
  browser layout, CSS and browser-only APIs have no general compatibility guarantee.

### Shared task list acceptance for v0.40.0

Pin each adapter commit, framework and compiler version, consumer lockfile,
Nona candidate commit and SDK checksum. Record a clean build for each target.
Keep the historical v0.38.0 results separate from the candidate results.

For **existing Angular applications**, run the external toolchain against
the original project and its normal entry point. Install the packed adapter,
Nona and their dependencies in the toolchain. Keep native adapters, build
outputs and generated files outside the application. Compare a file manifest
and content hashes of the complete project before and after each build.
Report added and removed files as well as changes to TypeScript, templates,
styles, imports, manifests, lockfiles and configuration. Any difference
fails the unchanged-project check.

Apply the same rules to copied and generated code. The external compiler,
adapters and renderer must use shared behavior across applications. A
rewrite selected by application name, component path or route invalidates
the result even if the original tree stays clean. Keep application-specific
scenario knowledge in tests and reports only.

Record Angular AOT compilation, linking, native launch and end-to-end
behavior separately. For each independent Angular project, count only
scenarios from the original application. Report shared task list results
separately. Document unsupported features and the stage at which they fail.
Application-specific tags, rewritten screens, substitute services and
manual bootstrap code invalidate the compatibility result.

For the **Vue consumer fixture**, install the packed adapter in a clean
consumer project and repeat the installation with `npm ci`. Change the
fixture template, rebuild and verify the change in the native window.

- **Angular** must compile a standalone AOT component with an external
  template, signals, computed values, event bindings and `Renderer2`.
  When filtering tracked rows, exercise `removeChild(null, child)` and check
  that the renderer detaches the child from [its logical parent](https://github.com/nona-friends/angular-nona-compat/blob/e33b3d6e2372f11dfdff70b898ec4981450b52ee/src/tree.ts#L43-L50)
  exactly once ([Angular #2](https://github.com/nona-friends/angular-nona-compat/issues/2)).
- **Vue 3** must compile a real `.vue` template with `<script setup>` and
  reactive state. Inspect bundle inputs to verify that the SFC and custom
  renderer share one `@vue/runtime-core` instance. Exercise
  [keyed moves and listener lifetime](https://github.com/nona-friends/vue-nona-compat/issues/3).

Record logical tree and listener assertions separately. A renderer flush or
`applied()` alone cannot confirm what appeared on screen. Drive the same
sequence with native keyboard and pointer input on the Ubuntu x64 GTK ELF
and Windows x64 GTK EXE. Observe the controls through platform accessibility
APIs such as AT-SPI on Linux and UI Automation on Windows. The application
must run without Node.js, a browser, WebView, Electron
or an external preview process.

1. Start with one open task. Add `Купить хлеб` and verify two open rows.
   Complete the new task with one click. Expect one open and one completed.
2. Hide completed tasks and verify only the original row remains. Show all
   again and verify both IDs, their order and the completion state.
3. Focus the entry, type a draft and select part of it. Reverse the keyed
   rows within their container using a shortcut. Check the changed order,
   stable row identity, counts, focus, draft text, caret and selection.
4. Repeat the filter cycle and toggle the restored row once. Require exactly
   one event per click and two open tasks. Check that removed listeners are
   disposed, then close the window and require process exit code 0.

For each framework, version and platform, link the hosted job and archive
the adapter and Nona SHAs, SDK and package hashes, lockfiles, tool versions,
OS and desktop dependencies, exact build and launch commands, executable
SHA-256, native input trace, observed states, logs and exit codes. Report
failures, timeouts, untested rows and unsupported configurations explicitly.
Repeat against the published Nona tag when available and keep those results
separate. Publish English and Russian consumer instructions with package
links, the resulting support matrix and the HTML, CSS and browser API limits.

## Native password entry (#693)

`new Element("password", properties)` creates a protected native
`GtkPasswordEntry` with masked display, password input purpose and AT-SPI
`PASSWORD_TEXT` semantics. It uses the same layout, focus, enabled state and
deferred input/activation API as an ordinary entry:

```js
const password = new Element("password", {
    accessibleName: "Database password",
    text: "", // application-supplied initial value
});
password.on("input", (event) => {
    usePassword(event.text); // committed application input
});
// password.properties.text reads the last application-delivered value.
password.update({ text: "" }); // clear; no application input event
password.dispose();
```

The application reads the committed password value through `properties.text`
and the `text` field of an `input` event. It can initialize or update the value
through `text`. Application keyboard listeners receive key metadata for input
handling. Values are strings without NUL, limited to 1,024 Unicode
characters, like an ordinary entry. Paste, Cyrillic, native input-method
composition/commit/cancellation, selection, deletion, Tab/Shift+Tab focus and
Enter activation use GTK. Selection positions and the visible mask count are
in Unicode characters; the value and its length are not concealed from the
application. Programmatic updates use the existing revision checks to reject
older queued input. Disposal disconnects the native edit handlers, clears and
releases the private buffer, and invalidates delivery to the disposed element.

The native bridge owns a separate `GtkPasswordEntryBuffer` which is **never
attached to a widget or accessible object**. It intercepts the editable
delegate's insert/delete signals before GTK's default handler runs. Only masks
enter the displayed buffer, including while accessibility text-change events
are emitted. GTK 4.14 also uses the editable layout for AT-SPI boundary
queries. The bridge blocks the password delegate's IM preview handler so its
layout and AT-SPI responses never include uncommitted IM text. Native IM
composition, cancellation and commit still work. Password creation fails if
the bridge cannot establish this protection. A nested mask write cannot
reinsert masks into the private value.
Native buffer limits bound paste without splitting UTF-8 characters. GTK's
password buffer uses its secure-allocation implementation; this API makes no
additional process-memory or paging guarantees.

This separation addresses the GTK 4.14 source findings recorded during #693:
[AT-SPI text queries](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspitext.c)
and [accessible clipboard commands](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspieditabletext.c)
can read the widget's actual editable text. In this control that text contains
only masks. Keyboard/context-menu copy and cut remain subject to GTK's native
password restrictions; AT-SPI copy/cut and selection queries may export masks
or empty text, and a cut may delete the selected value. They cannot export its
plaintext. Pasting reads a clipboard value explicitly supplied by another
application. The peek icon and native reveal action are disabled, visibility
is reasserted if changed, and undo is disabled. Native input purpose and
accessibility remain enabled. Ordinary entries keep their plaintext behavior.

An omitted `accessibleName` stays empty for a password control; it never falls
back to its value, including on incremental scene updates. Applications must
not copy a value into an accessible name, ordinary label, drawing, log or
diagnostic. Values are available to application code and may remain in
application-owned strings, previously read snapshots and managed memory.
This is not protection against application code, process memory inspection,
a compromised display session, screen/input capture, or the originating
clipboard owner. It does not promise secure erasure of managed strings.

The hosted `password-contract` job in
[GUI desktop acceptance](../.github/workflows/gui-desktop.yml) builds the
[actual Nona application](../tests/fixtures/gui/password-entry.mjs) with both
compiler GC modes. No Python GTK application stands in for the control.
The private stdin/stdout pipe carries only application API requests/replies;
the independent [AT-SPI/XTest observer](../tests/fixtures/gui/password_entry_probe.py)
checks native paste, IM commit/cancellation, focus/activation, updates, clearing,
disposal and ordinary-entry regression. Test-only FFI getters inspect the live
native widget's visibility, peek, purpose and undo properties without adding a
production test hook. The complete accessible subtree, text queries, single
characters, selections, raw text-change signals, clipboard/cut routes, PRIMARY
and middle-button paste are checked before redaction. Ordinary entries provide
positive controls for readable text, text-change events and clipboard export.

The job retains the production ELF hash, GC mode, tested revision and exact
Ubuntu/GTK/GLib/AT-SPI package versions. It runs on an isolated Ubuntu 24.04 X11
display at 1×; the existing desktop matrix covers the ordinary GUI's other
backends/scales. Password-specific Wayland/scale receipts are not claimed.
Missing observations, timeouts, errors and plaintext exposure fail the job;
there is no expected-leak exception. New hosted receipts must pass before
claiming native desktop acceptance for this control. Local Windows validation
can compile the ELF and check the emitted native callback logic, but cannot
certify the installed GTK package's behavior.

Debug stdout/stderr is captured privately, checked against dummy values and
redacted before artifact emission. The
[display-free evidence regressions](../tests/fixtures/gui/test_password_contract.py)
check that plaintext fragments, individual characters, codepoints and observer
errors cannot be scrubbed into a passing result. The fixture-only native input
diagnostic records identity, ownership, generations, revisions, event codes and
queue state. It reads no setter text and records no entry text, lengths or
printable keyvals, for either entry kind. The
[diagnostic emitter regressions](../tests/gui-input-trace.test.ts) and
[linked diagnostic regressions](../tests/gui-service-trace.test.ts) enforce
that restricted schema. The [managed API tests](../tests/gui-password.test.ts)
and [native callback tests](../tests/gui-password-native.test.ts) cover the
label boundary, Unicode edits, limits, recursive masks, clearing and cleanup.

## Window API

```js
import { Window } from "nona:gui";
const window = new Window({
    title: "Nona",
    width: 640,
    height: 480,
    minWidth: 320,
    minHeight: 240,
    iconName: "applications-system",
    onEvent(event) {
        console.log(event.type);
    },
});
window.open(); // creates and presents; returns this
window.resize(800, 600); // requests a logical size, compositor decides final size
window.setTitle("Nona — settings");
window.setMinimumSize(400, 280);
window.setIconName("document-open"); // themed icon name; null restores GTK default
// window.show();    // present an already open window
// window.hide();    // unmap without closing; cancels scene pointer capture
// window.close();   // silently destroy this session; may reopen
// window.dispose(); // silently close and permanently reject open/updates
```

Title is a string without NUL, at most 511 UTF-8 bytes. Width and height are
integers 1..16384, in GTK logical pixels. Defaults are Nona / 640 / 480.
`minWidth` and `minHeight` use the same integer range and default to 1.
`setTitle`, `setMinimumSize` and `setIconName` return the window, work before
opening and while open, and reject disposed windows. Read their retained values
with `title`, `minWidth`, `minHeight` and `iconName`. Validation and native failures
leave the previous metadata intact. Successful metadata updates survive native
close/reopen, including a failed creation followed by a retry. Minimum dimensions
are [GTK widget size requests](https://docs.gtk.org/gtk4/method.Widget.set_size_request.html): content requirements may impose larger minimums,
and the window manager/compositor controls allocation and placement.
`onEvent` is an optional function. Invalid options throw before native work.
`isOpen` reflects the managed session. Up to 32 simultaneous windows are
supported, each independently owned. Opening an open/disposed instance throws.
`show()`, `hide()` and `resize()` require an open instance. Hiding keeps the
session, tree and event-loop reference; `isOpen` stays true. `show()` presents
the same session again. Hiding/unmap synchronously clears pointer capture and
hover without synthesizing a release. `close()` and `dispose()`
are idempotent. A failed creation disconnects handlers and destroys the
partial window before releasing its slot; another open may be attempted.

Events are `{type: "resize", width, height}`, `{type: "scale", scaleFactor}`,
`{type: "activation", active}`
and `{type: "close"}`. Resize/scale report observations after GLib dispatch;
their first positive observation is also delivered. Changes coalesce to the
latest observed value. A request is not evidence that the compositor applied
it. Retained layout keeps the last observed dimensions until a resize event
arrives, including element updates after an ignored request. Before the first
observation it uses the last successfully requested dimensions, also reused on
reopen. `resize()` saves its successful request without changing current layout;
minimum-size updates likewise wait for observed allocations. Close-request records a terminal
event and inhibits GTK default closing;
the poller destroys the window before delivering `close`. It detaches the
session before user code, allowing reopen from a listener. Explicit close or
dispose discards pending notifications and delivers no close event.

Listeners and windows are held by managed module session objects reachable
from the registered poller. Native records never hold managed Values. Ready
events carry both slot and generation; close/dispose invalidates old events.
Listeners run with the Window receiver; return values are ignored. Exceptions
use the existing I/O loop's `runReady` / uncaught-exception handling, and its
microtask checkpoint runs after each event, including handled exceptions.
No JS runs inside GTK callbacks. Long synchronous JS/native calls pause GUI
dispatch; there is no GUI background thread or nested-loop progress guarantee.

Open sessions and undelivered terminal events keep the event loop referenced.
After the last close/dispose/event, normal exit waits only for other referenced
work. Disposing all windows disconnects handlers and releases GTK toplevel
ownership. The default context/display and fixed native records remain process
resources; explicit process exit is reclaimed by the OS.

## Retained elements, layout and rendering

`Window.setRoot(elementOrNull)` attaches a retained tree constructed with the
exported `Element` class. Rows, columns, stacks, text, PNG images and drawing
surfaces are available. `Element.update`, `setChildren` and subtree `dispose`
validate changes and preserve the previous scene if native preparation fails.
IDs are stable; elements belong to their first window until disposal, including
while detached. Closing retains the tree; window disposal releases all owned
elements. See [native controls and input](gui-elements.md#native-controls-and-input)
for editing, focus, accessibility and native propagation policies.
Scene elements can opt into [pointer routing and drag capture](gui-elements.md#scene-pointer-routing-and-capture)
with `pointerEvents: true` and `dragCapture: true`. Routing/capture decisions
run synchronously during native dispatch, before deferred JavaScript listeners.
Showing a hidden window restores pointer input to its retained scene. On
Wayland the bridge invalidates the hidden surface's input region and asks
GTK to recompute it on remap using the current window decorations.
Native composite buttons provide image-and-label activation and ordinary GTK
focus traversal. Passive text and supported scene roles, names and selection
metadata are exposed through AT-SPI; see the
[scene accessibility contract](gui-elements.md#scene-accessibility).

The [retained API reference](gui-elements.md) specifies typed properties,
layout and clipping rules, scale conversion, drawing commands, native storage,
asset path resolution and ownership, rollback and limits. Its guarantees are
checked by [gui-elements.test.ts](../tests/gui-elements.test.ts) with
[local fixtures](../tests/fixtures/gui/README.md). GTK draw callbacks only
replay native-owned recordings, with no JS, asset decoding or widget mutation,
following [GTK's drawing restrictions](https://docs.gtk.org/gtk4/method.DrawingArea.set_draw_func.html).

## Asynchronous modal confirmation

```js
const result = await window.confirm({
    message: "Delete the synthetic item?", // optional, default "Confirm action?"
    detail: "This action cannot be undone.", // optional, default empty
});
if (result === "accept") deleteSyntheticItem();
// window.cancelConfirmation(); // request cancellation; returns this
```

Requires an open window. Message and detail are strings without NUL, each at
most 511 UTF-8 bytes. Invalid arguments throw; startup failures reject. The
Promise resolves to exactly `"accept"` or `"cancel"`. Only explicitly choosing
Accept returns `"accept"`; Escape, default Enter, dialog dismissal, cancellation,
owner close/disposal and asynchronous GTK errors return `"cancel"`. The fixed
buttons are Cancel (index 0) and Accept (index 1). Both GTK default and dismissal
indices are Cancel. Applications must compare the result explicitly: both
strings are truthy. See the [runnable sample](../site/samples/gui-confirmation.linux.mjs).

The runtime uses [GtkAlertDialog.choose](https://docs.gtk.org/gtk4/method.AlertDialog.choose.html)
and its asynchronous finish callback with a cancellable and an explicit modal
parent. GTK confines native focus to the alert. Owner capture controllers block
keyboard/pointer propagation before target/default handlers, and native callbacks
drop owner control/shortcut signals. Managed delivery additionally rejects owner
input copied before or during the confirmation, including remaining events in a
poll batch after the confirmation completes. Programmatic `Element.focus()` is
rejected while confirmation is pending. Timers, Promises and I/O continue through
the ordinary poller; no nested main loop or blocking dialog call runs.

One confirmation per owner may be pending. A second confirmation rejects; folder
selection rejects during confirmation. Confirmation also rejects while any folder
request for the same session remains outstanding, even after requesting its
cancellation. Arbitration lasts until completion is consumed, so another chooser
cannot steal modality. Existing overlapping folder requests and their 32-request
capacity are preserved. Confirmation has a separate pool of 32 native records.
All Nona windows use GTK's [default window group](https://docs.gtk.org/gtk4/class.WindowGroup.html),
so native modality is application-wide: the alert also blocks user interaction
with peer Nona windows. Request/cancellation ownership remains per window;
timers, Promise jobs and I/O continue across windows. Stubbed native probes of
independent owner bookkeeping do not establish physical peer interaction.

Before showing the alert, the runtime queries the actual GTK focused widget,
including an entry's internal child, and captures its control ID and attachment
epoch. On completion it restores that control only if it remains attached,
enabled, mapped and live in the same owner session. If detached, disposed,
disabled, or removed and reattached, the deterministic fallback clears owner
focus (`gtk_window_set_focus(NULL)`); it never selects another action implicitly.
Ordinary subsequent Tab traversal follows GTK. Closed/disposed owners receive no
focus restoration, and an old completion cannot change a reopened session's focus.

The managed request map roots resolvers until completion delivery; native records,
dialog and cancellable remain unrecycled until GTK finishes and the result is
taken. Cancellation, close/disposal and reopen never synthesize early completion.
Late results are consumed once and resolve cancelled/old sessions to `"cancel"`.
Pending completion keeps both poller reference counts positive after owner close.
These guarantees are established by `gui-dialogs.ts`, `gui-input.ts` and managed
delivery in `gui.js`; callers rely on them when guarding destructive actions.
The [managed/native regressions](../tests/gui-controls.test.ts) cover lifetime,
arbitration, copied batches, focus identity and safe results in both GC modes.

This API has the same Ubuntu 24.04/GTK 4.14 baseline on X11 and Wayland; there is
no host-tool fallback. Compositor placement, decoration and focus presentation
can differ. The [hosted fixtures](../tests/fixtures/gui/confirmation.py) exercise
real Enter/Escape, Tab confinement, repeated owner pointer/hotkey input, explicit
acceptance exactly once, invoker removal/disposal/reattachment and application-driven
owner close while the alert is pending. The driver signals stdin EOF after
observing the alert, trapped focus, repeated input and event-loop progress; the
application calls `Window.close()` and records its cancellation result.
GTK 4.14 [filters compositor delete events while a modal grab belongs to another window](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkmain.c#L1543-L1551),
so an owner decoration/WM/compositor close can be suppressed before Nona receives
a close event. Dismiss the dialog before requesting compositor close, or use
application-driven `Window.close()`/`dispose()` to cancel it while pending. This
also applies to file and folder choosers; Nona cannot promise a cancellation
result for a compositor close that GTK never delivers.
Their X11/Wayland receipts at scales 1/2 in both GC modes remain pending hosted execution;
CPU probes do not establish window-system behavior.

## Asynchronous folder selection

```js
const folder = await window.chooseFolder({
    title: "Choose workspace", // optional, same limits as window title
    initialFolder: "/home/me", // optional absolute local path, <=4095 UTF-8 bytes
});
if (folder !== null) console.log(folder);
// window.cancelFolder(); // cancel outstanding requests for this window
```

Requires an open window. The GTK system chooser runs asynchronously through
the default context; timers, Promises and child I/O continue. It resolves to
an absolute local path, or `null` for dismissal, explicit cancellation or parent
close/disposal. Backend failures and nonlocal selections reject. The chooser is
modal to its parent; it does not run a nested main loop. Up to 32 requests may
be outstanding across all windows.
Requests made during a pending file/confirmation dialog reject; see
[dialog arbitration](#asynchronous-modal-confirmation).

Each request keeps its native dialog, cancellable and managed resolver rooted
until GTK finishes, even after cancellation or destruction of its parent.
Both poller `active()` and `total()` include that work. Cancellation does not
prematurely release or recycle the record. Late completion is consumed exactly
once and releases its native objects/path/error; an old session cannot deliver
a selected path into a reopened window. Closing the last window therefore waits
for cancelled chooser completion as well as other referenced work.

## Asynchronous filtered file selection

```js
const path = await window.chooseFile({
    title: "Choose media or model", // optional, <=511 UTF-8 bytes without NUL
    initialFolder: "/home/me", // optional absolute local folder, <=4095 bytes
    filters: [
        {
            name: "Images",
            patterns: ["*.png", "*.jpg"],
            mimeTypes: ["image/png"],
        },
        { name: "Models", patterns: ["*.gguf", "*.onnx"] },
    ],
});
if (path !== null) console.log(path);
// window.cancelFile(); // request cancellation of this window's file chooser
```

`chooseFile()` requires an open window and returns one absolute local path, at
most 4095 UTF-8 bytes, or `null` for dismissal, Escape, `cancelFile()` or owner
close/disposal. Backend errors, nonlocal selections, non-UTF-8 filenames and paths
exceeding that bound reject the Promise. A portal document exposed as an absolute local path
can be returned; Nona does not convert remote URIs into paths or download files.
An absent `filters` or an empty array leaves the chooser unfiltered. Each of at
most eight filters needs a nonempty `name` and one to eight combined `patterns`
and `mimeTypes` rules. These arrays are optional individually. Each name/rule
is at most 127 UTF-8 bytes without control characters. Patterns are GTK basename
globs (for example `*.png`, `model-?.gguf`, `*`), without path separators.
MIME rules use `type/subtype` or `type/*` (for example `image/png`, `audio/*`).
Rules within a filter are alternatives; the first filter is selected initially
and the host chooser offers switching. Invalid options throw before starting
native work. Filters guide browsing; validate file contents before consuming
them, since host choosers can permit explicitly entered nonmatching names and
MIME classification depends on the host's content database.

Only one file/confirmation dialog may own a window at a time; file requests
reject while any owner dialog, including an outstanding folder choice, remains
pending. Folder requests reject while a file/confirmation dialog owns the window.
`cancelFile`, `cancelFolder` and `cancelConfirmation` affect only their own kind.
Cancellation does not interrupt another window. File dialogs suppress owner
input and hotkeys, retire already queued owner input, and use the same live
identity/attachment-epoch focus restoration and clear-focus fallback as
[confirmation](#asynchronous-modal-confirmation). Timers, Promise jobs and I/O
continue during selection. Cancellation remains effective after native extraction
but before managed delivery. Owner destruction or a stale session always resolves
to `null`; it cannot deliver a path or restore focus into a reopened window.

The bridge uses GTK 4.10+ `GtkFileDialog.open/open_finish` on the supported Ubuntu
24.04 x64 / GTK 4.14 baseline, on X11 or Wayland. It supplies a `GListStore` of
`GtkFileFilter` objects, following GTK's
[list-model filter contract](https://docs.gtk.org/gtk4/method.FileDialog.set_filters.html).
GTK may delegate to an installed desktop portal/host chooser; without an available
portal it uses its GTK host chooser. Appearance, filter presentation, MIME support,
placement and activation depend on that backend and compositor. GTK may fall back
to its host chooser when a portal request fails; errors reported by GTK's finish
operation reject the Promise. Nona has no shell/Zenity fallback, save dialog,
multiple-file selection or Windows/macOS GUI backend. Ubuntu 20.04's stock GTK
cannot provide this API.

`gui.js` validates and bounds the request; `gui-file-filters.ts` rechecks packet
and rule bounds before GTK work. `gui-dialogs.ts` copies the borrowed request into
native storage, owns every filter through its list-model reference, and retains
the model, dialog, cancellable, packet and extracted path until completion is
taken. No managed pointer escapes to GTK. Cancelled requests keep the poller
referenced and their native records unrecycled until the callback and take finish.
These guarantees support asynchronous launcher code; the
[managed/native tests](../tests/gui-file-choice.test.ts) cover invalid options and
packets, Unicode, kind-scoped cancellation, errors, focus and stale completions.

The independent [file chooser desktop scenarios](../tests/fixtures/gui/file_choice.py)
observe matching/nonmatching files, pattern/MIME switching, Unicode selection,
Escape/API cancellation, application-driven owner close/disposal/reopen, detached invokers and timer/
Promise/I/O progress. Filter navigation waits for a showing popup option, and the
driver records the switch only after observing the selected combo-box label.
Required hosted `gui-desktop` rows cover X11/Wayland, scales
1/2 and compiler GC off/on. The pending-owner-close driver first observes the native
chooser and event-loop progress, then signals stdin EOF for the application's
`Window.close()`; its receipt requires the application close before null completion.
GTK host chooser modality uses the same default window group and compositor-close
suppression described for [confirmation](#asynchronous-modal-confirmation);
portal behavior depends on the host. Each receipt binds the binary hash and compiler mode
to the tested commit, requires the requested GC row and records the actual GDK
backend and scale. These fixtures pin the GTK host chooser with
`GDK_DEBUG=no-portals`; the older `GTK_USE_PORTAL`/`GIO_USE_PORTALS` switches alone
do not pin `GtkFileDialog` on GTK 4.14. They do not establish every portal
implementation's behavior. Hosted receipts and full validation must pass on the final revision
before acceptance; local CPU probes alone do not establish desktop behavior.

The [media sample](../site/samples/gui-media.linux.mjs) and
[model sample](../site/samples/gui-model.linux.mjs) need no assets:

```sh
node dist/cli.js build site/samples/gui-media.linux.mjs --target linux-x64 -o work/gui-media
node dist/cli.js build site/samples/gui-model.linux.mjs --target linux-x64 -o work/gui-model
./work/gui-media
./work/gui-model
```

## Acceptance application

### Metadata and top-level activity

[`gui-metadata.linux.mjs`](../site/samples/gui-metadata.linux.mjs) is a standalone
metadata example requiring no assets:

```sh
mkdir -p work
node dist/cli.js build site/samples/gui-metadata.linux.mjs --target linux-x64 -o work/gui-metadata
./work/gui-metadata
```

`iconName` and `setIconName(name)` implement GTK's
[named themed icon contract](https://docs.gtk.org/gtk4/method.Window.set_icon_name.html),
not an image-file loader. Names are nonempty strings without NUL or path
separators, at most 511 UTF-8 bytes; `null` clears the window override. Install
custom icons into the desktop's icon theme search path (for example a matching
name under `~/.local/share/icons/hicolor/`), and install a `.desktop` entry with
its `Icon=` field for launcher/task-switcher identity. These are deployment steps,
not files written by Nona. Choosing a themed icon does not establish application
identity or install desktop integration. This bridge uses standalone `GtkWindow`,
without a public `GtkApplication`/application-ID API; matching Wayland app IDs and
desktop-file IDs is not currently configurable. X11 window decorations may use
the themed icon; Wayland shells commonly use installed desktop application
identity instead. GTK explicitly allows platforms to ignore the window icon.
A successful setter confirms the GTK request, not visible icon pixels.

`isActive` starts false and resets on close/reopen. After ordinary GLib dispatch,
the bridge samples
[`GtkWindow.is-active`](https://docs.gtk.org/gtk4/property.Window.is-active.html)
and defers changed activity to `onEvent`, setting `isActive` before the callback.
The first observed active state is reported; inactive windows do not emit an
initial false notification. Observations coalesce between polls, and transient
changes entirely between samples are not reported. No application callback runs
inside GTK signals or the service-only pump. Slot/generation and managed session
checks discard stale observations after close/reopen or disposal. Activity is a
top-level property: Tab/click movement between controls still emits their element
`focus`/`blur` events without an activation event. Returning from another
application can refresh access in an `activation` handler. `show()` requests
presentation; compositor focus-stealing policy can deny activation, particularly
on Wayland. Activity notifications describe observations, not a focus guarantee.

The hosted **window-metadata** job runs separate `window-focus.mjs` and
`window-activation.mjs` fixtures under private X11/Openbox and Wayland/Weston
displays in both GC modes. The latter switches the compositor seat to a separate
GTK Python application and back. Receipts require both activity edges, distinguish
control focus from activity, and compare updated titles and minimum allocations
with native window-system observations. CPU ABI probes do not establish compositor
behavior. These new acceptance rows require a hosted run on the shipping commit.

### Service console

Install the runtime packages on **Ubuntu 24.04 Desktop x86-64**:

```sh
sudo apt-get update
sudo apt-get install libgtk-4-1 libpangoft2-1.0-0 python3
```

Python is used only by this example's real periodic stdout child. The GUI runtime
does not require Python. Compile the example into a Nona-owned Linux ELF and copy
its assets beside the executable:

```sh
npm ci
npm run build
mkdir -p work/gui-demo/gui-assets
node dist/cli.js build site/samples/gui.linux.mjs --target linux-x64 -o work/gui-demo/gui
cp site/samples/gui-assets/* work/gui-demo/gui-assets/
./work/gui-demo/gui
```

[`gui.linux.mjs`](../site/samples/gui.linux.mjs) implements a service list with
editable service name, a scrolling stdout log, state-driven action counter,
local PNG image, custom drawing and a separate settings page with a native toggle
and system folder chooser. Tab/Shift+Tab traverse controls; Enter/Space activate
native buttons. Ctrl+S switches pages, Ctrl+L changes the log scroll offset and
Ctrl+R requests an 820×700 content size. The Scroll log button also changes the
offset. Scroll containers also accept wheel/touchpad input, draggable overlay
scrollbars and focused keyboard scrolling, with content clamping and viewport
notifications; see [scrolling and focus](gui-elements.md#scrolling-input-and-focus). GTK owns text
entry, IM composition, focus and accessible roles/names.

Closing the native window deliberately reopens the retained tree after 100 ms.
Finish demo disposes it while timers and child stdout are still pending. The
example observes another 400 ms of background progress, stops its timer and child,
then lets the event loop drain normally. It does not call `process.exit()` on
success. An 80-second safety deadline sets a nonzero exit code. In acceptance
mode (`NONA_GUI_ACCEPTANCE=1`) the fourth folder request disposes its parent while
that request is pending; this mode is set only by the integration driver.

The example's child emits flushed `service stdout N` records, numbered from zero,
with a 100 ms sleep after each record. Its lifetime belongs to the application,
with no record-count cutoff: it continues across window close/reopen, pending
chooser disposal and the post-disposal drain until the owner explicitly
terminates and reaps it. The child checks the spawning PID passed by the owner
before each record and exits if its parent changes, including before startup.
A broken stdout pipe also ends it without retrying or flushing again at shutdown.

Local PNG/font paths resolve relative to the executable, not its working
directory. Distribute the `gui-assets/` directory with the ELF. Its pinned Abel
font includes its OFL license. See [asset limits and ownership](gui-elements.md)
and the [fixture provenance](../tests/fixtures/gui/README.md).

Supported backend targets are native **GDK X11 and GDK Wayland on Linux x64**.
The application runs without Node.js, a browser or a WebView. Other architectures,
desktop stacks, Ubuntu 22.04's stock GTK 4.6, and Ubuntu 20.04's stock GTK 3 are
unsupported. The minimum supported graphics-library versions are listed above;
they are validation floors, not a claim that every older library lacks every API.
Import/element construction works without a display; opening fails as described
under [platform and dependencies](#platform-and-dependencies). A GUI ELF still
needs its libraries even when it only imports the module without opening a window.

## Mapped-surface diagnostics

`window.inspectSurface()` requires an open window and returns a copied, read-only
observation: `slot`, `session` (generation), `surface` (opaque process-local identity
string), `mapped`, `backend` (actual GDK display runtime type), `width`, `height`,
`scaleFactor`, `frame`, `complete` and `presentationTime`. It performs no event
dispatch and exposes no callable native handle. Compare surface identity only
within one process/session; native pointers can be reused after destruction.

The bridge obtains the [native GDK surface](https://docs.gtk.org/gtk4/method.Native.get_surface.html),
queries its mapped state, dimensions, integer scale and display type, then checks
the current and up to seven preceding GDK frame timings. It reports a frame only
when its timing is complete and its actual presentation timestamp is positive.
`presentationTime` uses GLib's monotonic microsecond timebase; zero means no such
recent timing is available. A mapped surface or a
[complete timing](https://docs.gtk.org/gdk4/method.FrameTimings.get_complete.html)
alone is insufficient evidence of presentation. Call again after asynchronous
dispatch/redraw. Width/height are surface logical pixels and can include native
decoration extents; retained `Element.bounds` uses content coordinates. Device
fixture conversion multiplies logical bounds by the measured integer scale.

`window.inspectControl(element)` requires an open window and an attached native
button, entry, textview, password or toggle. It returns copied `id`, `epoch`, `border`, `viewport`
and `contentOrigin` fields. Both rectangles have `{x, y, width, height}` in the
real `GtkWindow`'s logical coordinate system. Native command 13 validates the
window slot/session and element ID/epoch, requires mapped widgets in that root,
and verifies that the actual control descends from its viewport. It fails for
detached, stale, foreign, unmapped or untransformable subjects. It does not
dispatch events or expose native pointers.

The bridge calls `gtk_widget_compute_bounds(actualWidget, realWindow)` for the
interactive control and separately for the `GtkViewport` returned by
`gtk_scrolled_window_get_child`. It never returns the wrapper's rectangle in
place of the actual control. `contentOrigin` comes from a separate
`gtk_widget_compute_point(actualWidget, realWindow, {0,0})` query. These reads
borrow native GTK objects synchronously, perform no managed allocation and
read no scene/retained geometry. A GTK minimum can enlarge a control beyond its
clipping viewport; the query reports that difference unchanged. It is a
diagnostic observation, not a new layout or placement API. See the
[focused data-flow and wrapper tests](../tests/gui-control-geometry.test.ts).

The additional `content` object measures the actual render canvas separately.
`root` is the semantic `GtkWindow.child` border in window coordinates;
`rootLocal` is its own border, and `canvas` is the committed render canvas border
relative to that child. `canvasWindow` and `origin` independently measure the
canvas border and `{0,0}` in the window. `content.border` and `content.viewport`
are independent queries of the same actual control and viewport in canvas
coordinates. `window` is the window's own border. `surfaceToWindow` preserves the
two doubles returned by `gtk_native_get_surface_transform`. No scale conversion
or clipping is applied to these logical measurements. `content.scaleFactor` is
queried separately from the real window widget and checked against the surface.
Native command 15 checks
the actual window/overlay/canvas relationship and mapped parentage; legacy
command 13 preserves its original outputs. See the
[decorated Wayland evidence and acceptance limits](../tests/fixtures/gui/wayland-geometry-ee4643e5.md).
For ordinary desktop fixture validation, the measured canvas origin translates
the native window-relative control and viewport bounds into content coordinates.
Those full-precision translated bounds are the exact fixture oracle. The direct
canvas floats remain raw observations and independently corroborate device edges;
they need not have identical bits. See the
[native extent evidence and raster contract](../tests/fixtures/gui/x11-extent-7a539ba7.md).

<a id="private-bridge-protocol-version-4"></a>

<a id="private-bridge-protocol-version-5"></a>

## Private bridge protocol, version 6

Scene records use **13** for textviews, **14** for password fields, **15** for
pointer regions, **16** for dropdowns and **17** for lists. These numbers belong
to scene records. The dropdown and list records retain the existing
control geometry, ID/epoch, enabled flag and state revision. Numeric argument 6
is the one-based selected ordinal; zero means no selection. The string offset
at byte 124 addresses an owned-by-packet UTF-8 item payload: repeated
`id U+001F label U+001E`, terminated by NUL; offset zero is an empty list.
Native validation proves UTF-8, unique nonempty IDs, 255-byte IDs, 1024-byte labels,
at most 256 items, valid separators and a selected ordinal within the item count
before native mutation. General packet/offset/termination and scene bounds also
apply. No packet address survives the call. Native staging copies strings and
owns references to persistent option rows; GTK sorting does not unparent
surviving rows, including inside an open dropdown. Rollback releases pending
snapshots without changing the committed rows; removal/close/disposal disconnect
signals and release both pending and committed snapshots.

Input event code **25** carries the accepted one-based ordinal in word 12 and the
captured state revision in word 9, alongside the normal control ID/epoch and
window slot/generation. Zero denotes no selection. The managed wrapper resolves
the ordinal to `selectedId` only after all lifetime/revision checks, updates
properties without requiring a subscription, then delivers an immutable deferred
`change`. Stale ordinals are discarded, programmatic changes emit no synthetic
event, and popup provisional navigation/cancellation emits no change. See
[selection semantics and limits](gui-elements.md#dropdown-and-visible-list-selection).
Selection scenes currently fall back to full serialization for every rendering
route so cached/reflow/scroll packets cannot retain old items or revisions.

The module captures/removes `__nonaGui`. Its single argument is a Uint32Array
with at least 160 elements over a fixed, nonshared, attached ArrayBuffer,
borrowed only for a synchronous call. A view with a nonzero byte offset is
valid; the bridge borrows that view's bytes. Other element types, undersized,
detached, shared and resizable backing stores throw before GTK is touched.
The wrapper expands its window-command buffer to 49,168 words (196,672 bytes)
before attaching a textview, so complete
multiline input fits. Scene commands supply a larger packet. Service-only calls
still use 160 words. Words:
0 operation; 1 slot (0..31); 2 generation; 3 width; 4 height; 5 timeout ms;
6 event type; 7 observed width; 8 observed height; 9 observed integer scale.
Bytes 64..575 hold a NUL-terminated UTF-8 title (512 bytes). Operations are
1 create/present, 2 destroy/discard, 3 poll/take, 4 present, 5 resize, 6 replace scene,
7 focus control, 8 choose folder, 9 cancel request, 10 replace shortcuts,
11 inspect the mapped native surface, 12 service the native context only,
13 inspect a control's native window allocation, 14 take an already-buffered event,
15 inspect the same allocation plus semantic canvas coordinates,
16 set title, 17 set minimum logical dimensions, 18 set themed icon name,
19 confirm, 20 cancel confirmation request, 21 choose file, 22 cancel file request,
23 snapshot multiline text and selection, 24 append and trim multiline text,
25 write to the system clipboard, 26 hide the window, and 27 measure text without
an open window. These operation numbers are separate from scene and event kinds.
Create requires at least 288 words (1152 bytes), reads minimum width/height at
words 10/11, and a second 512-byte NUL-terminated string at bytes 640..1151 for
the icon name (empty means GTK's null/default). Title and icon updates use bytes
64..575; minimum updates use words 3/4. Create and dimension updates validate
1..16384 limits before GTK; all metadata mutations validate slot/generation.
GTK copies string arguments during the call; no borrowed pointer survives it.
Activity event code 26 writes the observed boolean in word 12. The native
sampler keeps one image-owned activity word per slot, resets it on destruction
and reports changes through the normal dirty-record path after resize/scale.
It installs no additional native callbacks. Close dominates pending activity;
buffered takes and the service pump never resample top-level activity.
Operation 12 never takes a queued event, samples/removes a window, requests
sleep or invokes a managed callback. Its caller must retain the ordinary
poll/take/run path for event delivery and resource cleanup.
During synchronous managed layout and scene-packet construction, the private
renderer also checks elapsed time between extent/command/encoding/copy units.
After 10 ms it invokes operation 12 on the GTK-owning thread using a dedicated
640-byte packet. The native context sees the previous committed recording and
controls; candidate bounds, controls and packet bytes remain private. The clock
is captured at module initialization, preventing a subsequently replaced public
clock from reentering construction. There are no checkpoints during native
buffer borrowing, control staging/commit or bounds
publication, and no scheduler drain or managed event dispatch. This is a service
opportunity budget, not a preemption or wall-clock latency guarantee: a single
GC, encoder/copy operation, native recording or GLib dispatch can exceed it.
The native service operation retains its existing two-ms nonblocking dispatch
budget, including its inability to preempt one dispatch. See the
[growing desktop log regression and receipts](../tests/fixtures/gui/desktop-render-8b5d.md).
Operation 14 uses operation 3's priority (terminal/allocation, chooser, input
FIFO, overflow), copying text and releasing event-payload ownership exactly once.
At a terminal record it stops without consuming or destroying the window and
retains that cursor for the next ordinary poll. Operation 3 alone extracts and
destroys a terminal window; its managed close record is dispatched exclusively.
Thus an earlier callback cannot open another window into a still-managed
terminal session's slot. Operation 14 never dispatches GLib, samples windows or
sleeps, including when empty or stopped at a terminal record.
Create writes slot/generation; poll writes event fields. Return is 0 (success
or no event), 1 (one event), -1 (initialization), -2 (capacity/generation),
-3 (stale/invalid command), -4 (partial creation), -5 (wrong thread),
-6 (candidate graphics/asset failure).
The protocol is private and may change alongside its only caller.

Inspection uses a zeroed output region: word 3 mapped, 4/5 logical width/height,
6 integer surface scale, 7/8 opaque native identity, 9/10 frame counter, 11/12
presentation timestamp, 13 timing complete, 15 display-name byte length (max 63),
and UTF-8 display type at byte 64. Two-word fields are low/high u32 halves.
Zero fields represent unavailable data. The caller must zero words 3 onward
before issuing the command. Native inspection validates the session generation
and borrows all GDK objects only for the synchronous call.

Control inspection commands 13/15 read element ID/epoch at bytes 40/44.
Both write float32 border bounds at 64..79, independent viewport bounds at
80..95 and CSS content origin at 96..103, all relative to the real window.
Command 15 additionally writes float32 rectangles at 104 (semantic window child
in window), 120 (canvas in that child), 136 (actual control in canvas),
152 (actual viewport in canvas), 168 (canvas in window), 208 (window in itself)
and 224 (semantic child in itself). Float32 canvas origin in window is at
184/188. Native surface-transform **float64** outputs occupy 192..199 and
200..207. Word 60 (byte 240) is set to 1 only after all extra queries succeed.
Word 61 (byte 244) holds the independently queried window widget scale.
The last written byte is 247; the existing 160-word minimum is sufficient.
Command 13 neither reads a new option nor writes these extra fields, preserving
older callers with residual event data. All commands still validate the original
typed-array view and borrow its actual byte offset. Geometry remains Linux x64
only; other targets retain the GUI import rejection.

Scene words 10/11 are record count and exact packet byte length (max 8 MiB).
Scene word 15 is the managed count of committed scroll viewports (0..4096).
Native validation checks its bound before graphics work; successful scene
replacement publishes it to the window's synthetic input record and makes the
canvas focusable while nonzero. Recording-only edits preserve this count and
native control identity. Focus command 7 with ID zero selects that canvas;
positive IDs retain the native-control ID/epoch lookup.
At byte 640 are up to 16384 128-byte records: u32 opcode at 0, primary string
offset at 4, fourteen f64 slots at 8..119, family/font offsets at 120/124.
Integers and floats are little-endian, matching the supported x64 backend;
the JS encoder bulk-copies numeric arguments into the aligned record area.
UTF-8 NUL-terminated strings follow all records; zero offset means empty.
Opcodes are save, restore, rounded clip, rounded fill, rounded stroke, text,
PNG, line, circle (1..9), button, entry, checkbox (10..12), textview (13),
password (14), and pointer region (15). Control scalar slots are ID, element generation,
x/y/width/height, checked, enabled, state revision,
clip x/y/width/height. Scalar 13 contains textview flags (bit 0 editable, bit 1
wrap); other controls write zero. Strings are text and accessible label. A
button with an image stores its resolved asset path in the font offset.
Pointer-region records carry ID, generation, clipped x/y/width/height,
and a boolean for drag capture.
The full writer, retained subtree writer and geometry reflow all serialize the
same opcode/flags. Native validation checks textview flags and the 65,535-unit
text limit before staging. The bridge uses a separate operation numbering for
control inspection and event polling. These private records belong to the same
compiled image.
The native password setter borrows text only for its private buffer. The
displayed GTK editable receives masks and the accessible label defaults to
empty. Password and textview control records share per-kind storage, and their
signal handlers and cleanup select that storage by record kind.
Native validation bounds counts/offsets, requires
terminated strings, finite scalar slots within 2^30 and a balanced save stack
of at most 65 before allocating graphics resources. Native records hold only
GTK/Cairo handles; no managed pointers survive the synchronous call.

Scene header words 13/14 optionally describe an accessibility trailer: a byte
offset and count (at most 4096). Zero count requires zero offset. The table
follows the complete retained draw packet and contains 64-byte little-endian
records: u32 GTK role, u32 parent (zero for root, otherwise a preceding peer's
one-based index), u32 text/name offsets at 8/12, i32 selected at 16 (-1, 0, 1),
reserved bytes through 31, then f64 relative x/y/width/height at 32/40/48/56.
Terminated UTF-8 strings follow the table. Role/state/parent combinations,
finite geometry and string bounds are checked again before any peer creation.
This submission-only trailer never changes retained drawing indices or string
offsets. Header word 12's repaint-only mode retains native controls while still
reconciling the accessibility candidate. GTK owns all peer strings after the
synchronous call; no borrowed packet address is retained.

Each native slot contains a GTK pointer, signal ID, generation, pending close
bit, observed dimensions/scale and coalesced dirty bits. There is no unbounded
queue: one terminal record plus the latest resize and scale per slot is the
window-notification capacity. Close dominates other notifications. Round-robin extraction
prevents one window starving another. Generations never wrap: a slot reaching
2147483647 is retired. Callbacks copy scalar data to image-owned records;
they never retain transient signal data, invoke JS or allocate managed memory.
Ownership is cleared and signals disconnected before synchronous destruction,
so nested signals cannot revive a session. Slots are reused only after cleanup.

Input uses a separate 256-record process-wide FIFO. Each window's 256 control
slots support 128 live plus 128 staged widgets; a separate native record owns
its shortcut, scrolling and modal-capture controllers. That synthetic record
uses bytes 256/264 for the modal controller/signal, independently of scrolling's
controller at 96 and signal IDs at 176/184/192, and shortcut repeat state at 216.
Control records remain 320 bytes and window records remain 128 bytes; per-kind
control storage for textviews, passwords and choices is accessed only by kind.
Native handlers copy scalar
event data and own UTF-8 entry/text-buffer snapshots before returning; they never
retain a GTK text pointer or a managed address. A record carries the window
generation, element ID/generation and state revision. Poll copies text into the
borrowed output buffer and frees native ownership before JS delivery. Each entry
is limited to 1024 Unicode characters (up to 4096 UTF-8 bytes); that behavior is
unchanged. A textview supports 65,535 UTF-16 units and at most 196,605 UTF-8 bytes.
Text transport is bounded at 196,605 bytes plus NUL, without truncation. Input
takes require enough room for the complete payload at byte 64 plus NUL (196,670
bytes for the largest payload). A short private caller gets -2, no partial
payload and retains the same FIFO record/ownership for retry. The public wrapper
always provides enough storage. Native GtkTextBuffer snapshots use GLib-owned
allocations; take, stale generation discard, purge and rollback never leave a
managed address in native storage. Snapshot allocation failure reports input
overflow rather than fabricating an empty edit.
Focus/key/pointer and semantic events preserve native signal order.
Window notifications precede this FIFO; Promise checkpoints follow each JS
event through `runReady`. Pointer coordinates are control-local logical pixels.

On capacity overflow the newest input event is dropped, and its text is never
allocated. An out-of-band `{type: "overflow", dropped}` window event reports
the loss after queued input; applications should replace state if needed.
Close has independent reserved storage, and chooser completions have 32 reserved
records, so neither can be lost to input pressure. Close purges owned queued
text synchronously. Holes left by another window's purge consume FIFO capacity
until extraction; if no events remain the FIFO resets immediately. Stale
generations/removed controls are ignored; their payloads are still freed.
No native slot holds a managed pointer. Retained entry and textview widgets survive layout
updates, preserving GTK selection, caret and IME composition. Textviews retain
one buffer/view and an inner automatic scroller inside the ancestor-clipping
wrapper. Buffer insertion/changed and view preedit handlers are disconnected
before destruction, including off-tree staged rollback. Programmatic entry/textview
`text` or toggle `checked` updates intentionally replace state, suppress their
synchronous GTK notifications and invalidate older queued state events by revision.
Toggle caption (`text`) updates preserve checked state and queued change events.
Textview mode/geometry updates leave its text revision and native buffer intact.
See [multiline textview](gui-elements.md#multiline-textview) for Unicode limits,
selection, incremental/replacement semantics and the composition-aware Ctrl+Enter pattern.
The [multiline desktop fixture](#multiline-desktop-acceptance-692) validates these
guarantees against the production-compiled public sample and a separate GTK peer.

Bridge commands 23/24/25 are synchronous native selection snapshot, incremental
append/trim and clipboard write. Commands 23/24 resolve live textviews using the
window session and words 10/11 (element ID/attachment epoch). Snapshot returns
UTF-16 anchor/caret in words 7/8 and full owned buffer text at byte 64, with its
byte count in word 14. The wrapper derives the sorted range and selected text
from that same read. Append uses words 3/4 for trim units/follow flag, word 9 for
the next revision, and word 14/byte 64 for explicit UTF-8 length/text. Clipboard
uses a separately sized transfer packet and validates the open window session.
Command 25 requires at least 160 `Uint32` words, with the existing 64-byte header,
explicit byte length in word 14 and room for the entire UTF-8 payload plus NUL.
Its independent limits are 1,048,576 UTF-16 units and 3,145,728 payload bytes
excluding the terminator. Native validation checks the actual borrowed packet
capacity, explicit length, terminating NUL, embedded NUL and UTF-8 validity before
calling GDK; the clipboard counter has its own byte bound rather than the
textview counter's 196,605-byte bound. Rejection preserves the previous provider.
Normal polling and textview scratch storage keep their independent bounds.
Payloads are bounded and validated before mutation; append additionally
checks scalar boundaries, resulting capacity and the next revision against the
current native buffer. Invalid payloads return -2 without mutation; stale window
sessions return -3. An invalid bridge argument, including fewer than 160 words,
throws. All transfers borrow managed storage synchronously and preserve the
native calling convention; GDK retains only its own copy.

Append saves GTK insertion/selection-bound offsets independently and restores
them after native range deletion/insertion with input callbacks muted. It
invalidates queued old-revision edits and retires managed scene caches so later
sibling paints cannot replay an older control revision. A native viewport owner
contains a left-gravity GTK mark, two pixel offsets and one GLib idle source;
it contains no managed address. The low-priority idle restores adjustments after
GTK's higher-priority layout validation. Consecutive appends reuse the mark;
replacement/removal cancels the source and deletes/frees its ownership before
the buffer is released. GDK clipboard providers copy their own text synchronously
and belong to the display rather than the writing window. See the
[clipboard lifetime contract](gui-elements.md#clipboard-writing) for loop and
process-exit limits. CPU operation coverage is in
[`gui-text.test.ts`](../tests/gui-text.test.ts); actual desktop acceptance remains
separate.

Folder command 8 places request ID in word 15, title at byte 64, initial path
at byte 640 (4096 bytes). Completion code 20 reports request ID in word 15,
error status in word 12, UTF-8 byte count in word 14 and local path at byte 64.
Confirmation command 19 requires at least 1152 bytes: word 15 is the positive
request ID, message is at bytes 64..575 and detail at 640..1151, each NUL-terminated.
Command 20 cancels by request ID without requiring a live owner. Completion code
27 reports request ID in word 15 and explicit accept=1/cancel=0 in word 12, with
zero text length. Native status -7 means conflicting owner dialog. The focused
`gui-dialogs.ts` module owns all three dialog pools; folder packet/results are unchanged.
File command 21 and cancellation command 22 use a separate request pool with
the same 128-byte chooser record, including owned filter and packet fields at
96/104. File completion code 28 has the same request/status/path fields as folder
completion. Confirmation completion 27 and activity event 26 therefore cannot
collide with scrolling (15..19), synthetic viewport notifications (21), scene
pointers (22..24), or choice changes (25). While confirmation owns an owner,
both native capture and managed batch filtering suppress all its control, scene
pointer, scrolling, shortcut and choice input, including input copied in the
same batch as the completion.
Modal focus restoration reuses the dropdown/list focus helper, preserving the
committed selection without producing a synthetic choice change.
Control events use words 10/11 for ID/generation, 12/13 for value/modifiers,
9 for revision and 14 for UTF-8 length; pointer x/y are float32 at bytes 28/32.
Codes 4..11 are activate/input/change/focus/blur/keydown/keyup/pointerdown;
12 is a consumed shortcut, 13 pointerup, 14 overflow. Codes 22, 23 and 24
are pointermove, pointerenter and pointerleave. Bridge command 26 hides
the native window while preserving its session. Shortcut command 10
holds count in word 10 and up to 32 `(id,keyval,modifiers)` triples at byte 64.

Scrolling uses the same bounded FIFO and window generation checks: code 15 is
wheel/touchpad input; 16/17/18 are drag begin/update/end; 19 is a canvas-focused
scrolling key. Code 15 copies float64 dx/dy at bytes 64/72 and the GDK scroll unit
in word 12 (wheel=0, surface=1); word 13 holds modifiers. Its float32 x/y at
28/32 are relative to the actual canvas, converted from surface coordinates using
`gtk_native_get_surface_transform` and `gtk_widget_compute_bounds`. Drag begin
converts window-local GTK coordinates to canvas-local; updates/end carry logical
offsets relative to the initial press. Drag callbacks ignore sequences starting
on native controls and do not claim their GTK gestures. Code 19 carries keyval in
word 12 and is consumed only with canvas focus, after shortcut matching. Native
callbacks hold no element pointer: the managed wrapper resolves the latest
committed hit/scroll owner at delivery. Overflow cancels managed drag ownership;
closing disconnects all controller signals and purges queued records before slot
reuse. See [scrolling ownership and focus](gui-elements.md#scrolling-input-and-focus).

Win64-shaped runtime calls cross dedicated SysV wrappers, preserving RDI/RSI
and full XMM6..15 with aligned calls. Private scalar signatures stage Win64's
position-based register/stack inputs into independent SysV GP/FP banks (up to
six GP/eight FP arguments), including floating returns and the AL vector count.
The wrapper realigns its outgoing stack independently of the runtime entry
alignment and restores its original frame after the call. The mixed-scalar
executable regression in `tests/gui-elements.test.ts` exercises both alignments.
Unsupported signatures fail at code generation. Drawing callbacks adapt SysV's
five integer/pointer arguments and preserve SysV nonvolatile registers. The
SysV close callback adapts to the internal Win64 record helper while preserving
SysV nonvolatile registers. The public `nona:ffi` ABI is unchanged. Helpers
perform no managed allocation; future helpers retaining Values across allocating
calls must use [rootedFn](../src/runtime/root-scope.ts) and follow
[runtime memory rules](runtime-memory.md).

`__nonaIoLoop` registers one GUI poller. Poll and service-only commands dispatch
nonblocking default-context iterations until idle or a two-millisecond elapsed
service budget expires. An individual GLib iteration cannot be preempted.
The native poll then samples live windows and extracts at most one event. When idle it
sleeps via GLib for at most 10 ms, reduced by the
relative timeout and the absolute timer deadline supplied by
[the timer loop](../src/lib/runtime/timers.js). The wrapper recomputes the
remaining deadline in `performance.now()` units after preceding pollers; the
native helper converts milliseconds to microseconds and subtracts time spent
dispatching and sampling before requesting sleep. An expired deadline or a
nonblocking poll requests no sleep. These are bounds on requested waits, not
real-time guarantees about OS scheduling or time spent in GTK callbacks.
The [timer/event-loop contract](host-apis.md#timers-and-the-event-loop) provides
elapsed service checkpoints between managed phases. Service queues native
input, close and chooser notifications without taking them or replacing the
managed batch already awaiting delivery. The GUI poller borrows a separate,
zero-initialized service packet, leaving command/event scratch bytes intact;
every requested service turn still reaches the native service operation. Poll
and buffered take select their own native slots and ignore input session headers.
The GUI hook does nothing after the
last window and pending chooser have been released. Callback/job order and
exception routing remain on the ordinary dispatch path. This uses bounded
[GLib iteration](https://docs.gtk.org/glib/main-loop.html), not a nested
`g_main_loop_run`; [GTK thread affinity](https://docs.gtk.org/gtk4/section-threading.html)
is maintained. A GLib source's own unbounded callback can still block the thread.

The managed GUI poller snapshots at most eight events: one native poll followed
by buffered takes, before application callbacks run. Every entry owns its text
and scalar data independently of the shared command packet. The scheduler uses
its existing `run(i)` loop and Promise/nextTick checkpoint for each callback,
then gives other ready pollers and due timers a turn. This is a record bound,
not a wall-clock callback limit. Reentrant polling cannot replace an unfinished
batch; the last entry releases its batch before calling application code.
Each dispatch revalidates session identity, control epoch/disposal and state
revision; chooser cancellation is checked when its entry runs. Callback changes
and native service may queue later work, which waits for another snapshot.
Capture reads only the fields used by each event kind. Native input reservation
zeros coordinates; only pointer callbacks write them, so non-pointer event
details retain zero coordinates without float reads. After dispatch validates
an element, state acceptance and listener enumeration share that state object
until the first user callback; session/epoch/revision checks still run separately
for every queued entry. The [focused controls checks](../tests/gui-controls.test.ts)
cover independent service packets, field ownership and compiled managed work;
they do not establish real GTK deadline acceptance.

Terminal records end extraction and run alone; pending terminal windows retain
native ownership through all preceding callbacks. The
[cross-window regression](../tests/gui-bridge.test.ts) checks inspecting B and
opening C from A's resize callback before B's close, eventual slot reuse and
balanced active counts, in managed checks and native CPU probes in both GC modes.
The [backlog and lifetime regressions](../tests/gui-controls.test.ts) exercise
the production native FIFO and scheduler with a READY second poller, nine
records, per-callback jobs and a counter of full mixed turns. Buffered-take
probes also check that extra entries never pump GTK or request GDK sleeps.

## Validation and acceptance receipts

The [GUI desktop workflow](../.github/workflows/gui-desktop.yml) runs only on
GitHub-hosted Ubuntu 24.04 runners. Its eight rows cover X11/Xvfb and
Wayland/headless Weston at initial scales 1 and 2, with compiler GC instrumentation
off and on. Up to four independent hosted rows run concurrently, each with its
own VM, display, child process group and artifact; operations within a row stay
serial. It requires the PR's `enhancement`, `complex`,
`full-ci` and `gc-stress` labels and the issue's shipping milestone. The harness
must apply and read back this metadata **before its CI-triggering push**. Existing `check`,
`native-platforms`, `self-hosting`, program corpus, formal-verification and pages
workflows remain required for full repository and platform validation. Full/long
validation stays hosted. Local test execution uses concurrency 1.

[The acceptance run for #671](https://github.com/40oleg/nona/actions/runs/46929696729)
passed all eight X11 and Wayland rows with GC stress off and on at 1× and 2×. The
Wayland 1× rows also verified live scaling and presentation on the same surface.
The [GTK window bridge](https://github.com/40oleg/nona/actions/runs/46929696363)
passed 191 tests, including native windows and controls in both GC modes. The
[compatibility check](https://github.com/40oleg/nona/actions/runs/46929696729/job/143635132401)
verified identical console output and no added console `DT_NEEDED` entries.

The bounded [desktop driver](../tests/fixtures/gui/desktop.py) owns its display,
D-Bus session and application process groups, and reaps them in failure paths as
well as success paths. Cleanup gives the entire driver group a bounded grace
period after its launcher exits; the outer supervisor retains the application
group ID, and Linux subreaper mode permits reaping orphaned descendants.
The issue-specific PR metadata assertions apply only to #664's PR; later source
PRs still run the reusable desktop regression without inheriting that issue's
type or milestone. X11 clears `WAYLAND_DISPLAY`, fixes `GDK_BACKEND=x11` and
waits for the owned Xvfb's `-displayfd` notification followed by successful
`xdpyinfo`, sharing the existing eight-second readiness deadline. Wayland clears `DISPLAY` and `GDK_SCALE`, creates a private
mode-0700 `XDG_RUNTIME_DIR`, sets a private Wayland socket and
`GDK_BACKEND=wayland`, and waits for a successful `wayland-info` round trip.
Environment requests never count as backend/scale observations.

The test-only [Weston 13 module](../tests/fixtures/gui/weston-input.c) creates a
native libweston seat and accepts bounded commands over a private Unix socket.
It injects native pointer and keyboard events, including IM composition, through
the compositor. X11 uses XTest/xdotool. Neither path invokes JavaScript handlers.
AT-SPI inspects roles/names, focus and bounds and accepts/dismisses the real GTK
folder dialog. The module also authorizes screenshots on this isolated disposable
display; never install or load it on a person's desktop. Its private exported
input ABI is pinned to Weston 13 and is not a Nona application dependency.

The driver requires `GdkX11Display` or `GdkWaylandDisplay`, positive native surface
dimensions and the measured initial scale. It retains PID, slot/generation,
opaque surface identity, available frame/presentation timestamps, content bounds
and ordered JavaScript event traces. Wayland requires completed timings with a
positive presentation timestamp. Xvfb has no compositor presentation feedback;
X11 instead requires PNG window captures from the X server for both the initial
and reopened sessions. `captures.json` records their hashes, byte sizes, pixel
dimensions, distinct-color counts and matching surface/session/scale observations.
Missing captures, blank captures (at most eight colors) or captures smaller than
the measured device bounds fail acceptance; zero GDK
timestamps remain zero. Each Wayland scale-1 row
separately moves the existing desktop view from a real scale-1 output to a real
scale-2 output. The private Weston 13 module creates both heads/outputs before
the client starts, using the windowed-output API's initial scale/size setters.
Ordinary output intersection supplies `wl_surface.enter/leave`; neither output
is removed or reconfigured. The acknowledgement checks the same view/surface and
exclusive destination output mask, retained alongside independent live GDK scale
and the application's scale callback. The sample captures a live scale callback's
actual surface observation immediately in addition to periodic samples. This
keeps the earliest observation when the frame clock becomes idle between polls.
After observing scale 2, acceptance requires
another completed, positively timestamped frame with increasing frame counter
and presentation time on that **same surface and session**, at unchanged geometry.
Only observations from the same GDK frame clock are compared: the driver's
monotonic clock and Weston's presentation clock need not have the same origin.
Independent initial-scale launches cannot satisfy the transition. Both GC modes
exercise it and retain the subsequent real input, close/reopen and cleanup.
The [original ordinary failure and pinned protocol diagnosis](../tests/fixtures/gui/wayland-scale-8b5d.md)
explain why recreating the sole output lost the effective GTK output membership.

The application and driver exercise pointer press/release and state updates,
Tab/Shift+Tab, Enter/Space, consumed shortcuts, real GTK simple-IM preedit across
stdout redraws, Unicode composition commit/cancellation, resize, scrolling,
drawing, both screens, a selected folder and dismissal. They check timers,
Promise continuations and real child stdout during the chooser and after every
dismissal. For chooser three on both backends, the owned dialog's Cancel must
settle with background progress before native close of the observed original
mapped parent: a standard Openbox WM request on X11 or Weston's desktop-surface
request on Wayland. Both require a close event, a new mapped native lifetime and
background delivery after reopening the retained tree; final disposal with
a chooser and background work pending must produce no disposed-control callbacks.
The application must exit normally after its remaining work drains and its child
is reaped. This tests GTK's simple input method, not IBus/Fcitx integration.

Artifacts under `work/gui-evidence/` include environment/library/Ubuntu versions,
source commit and compiler mode, display readiness output, compositor and driver
logs, ordered `events.jsonl`, `input.json`, accessibility tree, services/settings
PNG captures, a live-scale PNG, and `PASS.json` or failure traceback plus partial
logs. `PASS.json` is written only after all assertions and a zero process exit.
The pure [receipt rejection tests](../tests/fixtures/gui/test_desktop_receipts.py)
reject missing lifecycle/input events, false progress, an incorrect backend/scale,
unpresented Wayland frames, missing X11 captures and a replacement surface
masquerading as a scale transition.

Every canonical row keeps a separate 60-second application startup budget and
eight-second interaction waits; interaction waits begin after the application
reports ready. X display readiness remains eight seconds. The fixture budgets are:

| Run                                            | Per action | Application startup | Application watchdog after initialization | Outer driver wait |
| ---------------------------------------------- | ---------: | ------------------: | ----------------------------------------: | ----------------: |
| Public sample / ordinary canonical             |        8 s |                60 s |                                      80 s |             180 s |
| Verified forced-GC canonical desktop           |        8 s |                60 s |                                     180 s |             255 s |
| Instrumented service diagnostic                |        8 s |                60 s |                                     240 s |             330 s |
| Allocation fault negatives                     |        8 s |                60 s |                                      80 s |             180 s |
| Separate lifecycle diagnostic (non-acceptance) |       24 s |                60 s |                                     240 s |             360 s |

The owner authorized the forced-canonical fixture budget expansion for #664 in
v0.37.0. Its 255-second outer cap allows 60 seconds of startup, the 180-second
application watchdog and 15 seconds for driver cleanup/reporting. `build-desktop.mjs`
records production image hashes alongside the compiler's `linux-x64` target and
boolean `gcStress` flag. Both launcher and direct driver verify those flags and
the actual `desktop` bytes before selecting `forced-canonical`. Missing, malformed,
unbound or mismatched metadata falls back to ordinary limits. Each spawn clears
inherited canonical/diagnostic mode tokens; explicit service diagnostics and fault
negatives cannot inherit the forced-canonical mode. Public sample execution keeps
the default watchdog; the integration driver sets the acceptance mode and verified
canonical token together.

`environment.json`, `image.json` and `driver-budget.json` retain the selected mode
and deadlines; the application `ready` receipt must agree before physical work
proceeds. The launcher bounds the actual driver wait and rejects even a zero exit
returned after its hard cap. Wait accounting ends before group cleanup, and
cleanup/report-write errors preserve an existing failure. The window fixture
also starts its lifecycle watchdog after synchronous initialization. GTK 4.14
checkboxes are activated through native pointer input because they do not expose
an indexed AT-SPI action; their role and resulting checked state remain required.

PR #671 has separate hosted **full lifecycle diagnostics** for the four forced-GC
physical rows: X11 and Wayland at initial integer scales 1× and 2×. Each follows
its own canonical row on the same provisioned runner only when that row fails
with an owned application deadline after readiness. Admission requires a mapped
native window on the matching backend and initial scale, actual Run service
state delivery, and a genuine observation deadline, application watchdog exit,
or the first folder selection interrupted by that watchdog. The last case uses
a typed failure from the driver's independent request-one selection assertion:
the ordered application receipts must show that exact request open, the actual
watchdog firing, disposal beginning, and its null result after disposal, all in
the same owned PID and window session. The receipt retains those sequence
numbers. A wrong non-null folder, earlier null result, ordinary cancellation,
another request or unrelated assertion cannot qualify.
The canonical `APPLICATION-DEADLINE.json` records backend, initial scale,
live-scale setting, selected mode/deadlines, production ELF hash and image-bound
forced-GC compiler flags. The ready receipt must identify the 180-second canonical
watchdog; watchdog admission also checks its actual arm/fire interval. Old
80-second recordings cannot admit a diagnostic under this source contract. The launcher
confirms it only with positive driver cleanup proof, after reaping the failed
driver with live owned display/window manager and successfully unwinding owned
cleanup. Preserving the primary failure through a cleanup error cannot confirm
the deadline. Setup/compositor/launcher
failures, foreign PIDs, unrelated assertions, ordinary or instrumented images,
mismatched evidence and a canonical `PASS.json` cannot admit a diagnostic.
The shell gate and both diagnostic launch and drive verify the identity. Each
diagnostic uses a fresh sibling output directory and repeats the complete
original native input/IME, images, child stdout cadence, timer/Promise and
four-chooser sequence. Wayland 1× retains the observed live 1×-to-2× transition
on the same surface and session, completed presentation frames, compositor
output membership/input receipts and live-scale PNG; an independent 2× launch
cannot stand in for it.
All original geometry, ownership, selection/cancellation, reopen, disposal,
progress, child-reaping and pixel assertions still run. No service-trace binary
or reduced workload participates.

Only the explicit `--lifecycle-diagnostic --canonical-output ...` invocation
selects 24-second observation waits, a 240-second application watchdog and hard
cumulative driver budget after observed readiness, and a 360-second outer driver
wait. Readiness stays at 60 seconds; lower-level eight-second native query bounds
still apply. Diagnostic invocation clears the forced-canonical token and retains
its own application/driver mode. Canonical launch and direct drive derive their
budgets from verified metadata as described above. The instrumented
`--service-diagnostic` replay uses a 240-second application watchdog and a
330-second outer driver cap. Its ready receipt identifies `service-diagnostic`.
The eight-second observation and 60-second readiness limits still apply. The
replay records `DIAGNOSTIC.json` only after its own assertions pass.

Each separate `gui-desktop-<backend>-<initial-scale>-on-lifecycle-diagnostic` artifact contains
`LIFECYCLE-DIAGNOSTIC.json`, labeled `release_acceptance: false`, with
`status: completed` or `failed`; it never contains a new `PASS.json`. Inspect
its original/diagnostic deadlines, monotonic observation intervals and first
canonical exceedances alongside actual application-clock lifecycle events,
folder results, window sessions, timer/Promise/stdout counters, captures,
source/binary hashes, exit codes and owned-group cleanup. The application records
watchdog arming after initialization and disarming before child teardown;
`application_watchdog` evaluates that interval in its own `performance.now()`
clock. `first_app_event_beyond_canonical_lifetime` excludes events after disarm.
Driver readiness and cleanup remain separate measurements, with no inferred
180-second watchdog between them. `first_canonical_exceedance` orders driver
observation and outer-wait deadlines in the driver's monotonic clock. Observation
timing excludes trace writes around the wait; the outer wait ends when `wait()`
returns or raises, before process-group cleanup. The
application clock is reported independently, without ordering it against the
driver's clock. The cumulative diagnostic driver timer retains its own arm/disarm
edges. Cleanup requires present, reaped application, driver and display process
groups on both verified backends. X11 also requires its owned window manager
reaped; Wayland requires `window-manager: "not-started"` because its launcher
never starts one. Any manager PID record on Wayland, missing required group,
malformed state or surviving group fails the summary. Backend identity is
checked against the physical receipts before applying this distinction. See
the display-free regressions in
[`test_desktop_watchdog_chooser.py`](../tests/fixtures/gui/test_desktop_watchdog_chooser.py)
and [`test_desktop_diagnostic.py`](../tests/fixtures/gui/test_desktop_diagnostic.py).
A deadline, failed assertion, abnormal exit, missing evidence
or surviving owned group remains a diagnostic failure. Completion can expose
later bugs but cannot pass #664 or replace the original failed row, traceback
or receipts. The eight canonical rows and release gates remain authoritative;
new native lifecycle evidence still requires the parent's hosted run.

Canonical evidence stays in `work/gui-evidence/<backend>-<initial-scale>-on/`;
the private diagnostic sibling uses the short `-ld` suffix to leave room for
Weston's display, lock and seat socket paths. Canonical archives explicitly
exclude every `*-ld` tree, so the separately named diagnostic cannot also appear
as nested canonical evidence. Both directories keep the same private ownership
and process-group cleanup rules. This route remains restricted to the trusted
PR #671; the ordinary rows, manual reuse scope and service diagnostic are unchanged.

Three independent X11 1× diagnostic runs completed the full forced-GC lifecycle
with matching canonical/diagnostic ELF hashes and zero exits. Their application
watchdog intervals were 90.072–155.629 seconds and outer waits 107.509–186.336
seconds; every individual observation fit its original limit. The
[third hosted artifact](https://github.com/40oleg/nona/issues/664#issuecomment-7327572237)
retains one complete receipt. These measurements do not establish an aggregate
stress budget: bounded same-binary X11 2× and both Wayland scale results,
including the live Wayland transition, remain necessary. These historical runs
used the former 80-second canonical watchdog and 180-second outer wait. Their
recorded results remain unchanged; the new 180/255-second forced-canonical
contract above still requires green hosted validation of every acceptance gate.

The ordinary compiled stdout replay also compares the complete UTF-8 Buffer
decoding path with the previous copy-and-view path. All 133 scene and event
receipts match. Executed boundaries in the stdout intervals fall from 44,858 to
32,573, and from 186,560 to 174,317 across the recorded intervals. The same
compiler boundaries trigger forced collections in the stress build. The
decoder keeps its incomplete-sequence handling and preserves byte offsets and
BOM characters. Hosts that supply only Buffer retain the original decoding path. See the [Node compatibility check](../tests/events-buffer.test.ts).
These operation counts do not measure physical latency. All native input,
lifecycle and timeout checks remain in force.

The child-pipe copy also uses the exact bounded prefix of its private read
buffer directly. Its published Buffer remains an owned copy, separate from the
scratch buffer reused between stdout and stderr. An ordinary compiled
microbenchmark reconstructed 47 stdout-buffer sizes from a hosted Wayland 1×
receipt (32,130 bytes total). It checked every retained byte after overwriting
the shared scratch buffer. The copy paths execute 14,335 and 7,191 compiler
boundaries before and after the change. The [mixed-pipe regression](../tests/child-process-work.test.ts)
keeps the same data, callbacks, microtasks and cleanup for both streams and
records 2,558→2,534 allocations in the ordinary Windows probe. These isolated
work counts do not measure the time or result of physical desktop acceptance.

Each canonical desktop matrix job allows 35 minutes for authenticated native
dependency installation, independently of the unchanged 20-minute physical
regression step. Its conditional diagnostic has an eight-minute step envelope
around the six-minute outer driver wait, leaving time for display startup and
process cleanup. The finite 80-minute job cap covers all three allowances plus
17 minutes for checkout, npm/build/fixture checks and both artifact uploads.
Slow cold provisioning therefore does not consume the physical regression's
allowance or the conditional diagnostic's allowance. Setup failure still cannot
admit the diagnostic or count as a GUI result; dependencies, verified APT
downloads, scoped mirror fallback and all eight matrix rows remain unchanged.

The independent GTK/XTest job allows 20 minutes for authenticated dependency
setup and 28 minutes overall, including checkout and artifact upload. Its actual
stationary/moving, identity, geometry and focus regression retains an explicit
five-minute step limit, X11 and both scales. This repairs setup cancellation;
it changes no product responsiveness limit. Focused display-free checks live in
[test_desktop_diagnostic.py](../tests/fixtures/gui/test_desktop_diagnostic.py)
and [gui-desktop-diagnostic.test.ts](../tests/gui-desktop-diagnostic.test.ts).

The polling drivers keep libatspi's names/roles cache, but explicitly request a
fresh application-owned
[Cache.GetItems snapshot](https://gnome.pages.gitlab.gnome.org/at-spi2-core/devel-docs/doc-org.a11y.atspi.Cache.html)
when discovering owned controls. Enabling a cache mask does not reload a failed initial snapshot;
[libatspi's GetItems error handler](https://github.com/GNOME/at-spi2-core/blob/AT_SPI2_CORE_2_52_0/atspi/atspi-misc.c)
returns without populating it or scheduling another request.
GTK 4.14.5 registers the cache only after the asynchronous registry Embed reply;
its flattened rows contain object/application/parent references, index, child
count, interfaces, name, numeric role, description and states. The
[GTK cache implementation](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicache.c)
snapshots already registered contexts and always reports zero root children.
Neither that count nor a missing item establishes absence. Snapshot hints and
candidate-resolution state are discarded after each lookup.

Metadata selects candidates only. With GIO available, the driver addresses the
returned unique bus name and object path directly. It reads the candidate's
actual name, role and state, follows live Parent links through the exact lookup
scope to the owned application, and checks current visible top-level membership.
Validation needs no ancestor name/role reads or indexed reacquisition. A foreign
application, changed name/role, detached window, cycle or defunct endpoint cannot
satisfy it. Mutating actions and bounds reads repeat this validation inside an
eight-second absolute budget. The adapter implements only the fixture's existing
text, state, bounds and action operations; each uses the real GTK wire endpoint.
Chooser actions additionally require the exact named dialog's live dialog role,
modal/showing state and owned unique D-Bus connection. The actual ACTIVE bit is
recorded too: [GTK 4.14's state collection](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicontext.c#L139-L143)
sets it only for its APPLICATION role, so a dialog's absent bit does not prove
window inactivity and cannot be required as focus evidence. A previously found
dialog supplies its actual application reference, avoiding desktop/PID enumeration.
It supplies no saved live evidence: button validation batches current button
metadata and live parent reads with one daemon PID check. After all button
ancestry replies, a separate batch checks the exact modal's current name, role
and state. Its late GetAll supplies a fresh Parent; the modal's chain is checked
again, including every ancestor of a nested dialog, before the final application
GetChildren confirms top-level attachment. Losing MODAL or detaching an inner
dialog during button ancestry cannot reuse the earlier scope evidence. Independent
reads overlap within each phase and stay within discovery's four reserved slots
when busy. The later native action repeats the whole validation with fresh replies.
An equally named control on another window cannot satisfy the action.
The action still calls GTK's real [Action.DoAction](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspiaction.c#L144-L187)
at index zero (GtkButton's click action). GTK rejects hidden or insensitive
widgets and performs native widget activation. Its boolean reply is retained;
the application's four independent folder outcomes remain the completion proof.

Missing, partial, unsupported or failed snapshots fall back to a live tree.
GTK 4.14.5 implements
[Accessible.GetChildren](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicontext.c)
and realizes its immediate children in that call; it does not export Collection.
The fallback consumes those returned references directly, including children
absent from the cache. Traversal itself requests GetChildren to realize lazy
contexts. A GetChildren error falls back to live ChildCount and GetChildAtIndex;
a negative count or disappearing child is retained as an error
and does not prevent retries or remaining siblings. Child iterators are consumed
lazily: each child is examined before requesting the next sibling, including in
deferred branches. A partial snapshot with hundreds of siblings therefore cannot
delay validation of an already reached target until every sibling is fetched.
Fallback reads one Accessible Properties.GetAll per node and requests its role
only for candidate validation or modal filesystem deferral. It cannot use stale
snapshot metadata to hide a renamed live control. Clients without GIO keep the
previous libatspi traversal and native interface validation.
Modal action lookup visits
siblings before descendants and defers filesystem containers until the rest of
the dialog, including its action bar, has been searched. Deferred branches remain
available if necessary. A failed lookup invalidates each visited native interface
for the next attempt, including descendants absent from cached child arrays.

The shared driver rechecks GetItems between live child and metadata operations,
including disappearing child indexes, so a cache exported or populated during a
slow walk can supply a later candidate. Rechecks preserve suspended child
iterators and visited nodes: an unavailable, partial or stale cache must not
restart or starve live traversal. Unchanged stale candidate hints are attempted
only once per lookup. After each completed cache request, successful or failed,
the per-application cooldown grows from 250 ms to 500 ms, then caps at 1000 ms.
Repeated lookup attempts within one wait share that cooldown; the next independent
observation starts with a fresh cache request and retains no snapshot data.
Wire traversal suppresses further bulk requests while the snapshot contains every
visited reference; discovery of an uncovered reference permits rechecks again.
This coverage test does not prove absence or validate cached names, states or
parent links: live traversal and candidate/action validation remain required.

[libatspi 2.52](https://github.com/GNOME/at-spi2-core/blob/AT_SPI2_CORE_2_52_0/atspi/atspi-accessible.c)
provides selective cache masks and derives standard role names from the numeric
role. It has no supported public constructor taking a remote bus name/object
path; `_atspi_accessible_new` and `_atspi_ref_accessible` are private. The driver
does not call them or manufacture libatspi objects. This API review used the
exact upstream [GTK 4.14.5 source archive](https://download.gnome.org/sources/gtk/4.14/gtk-4.14.5.tar.xz)
(`gtk/a11y/gtkatspicontext.c`, `gtkatspiroot.c` and the AT-SPI XML files) and
[libatspi 2.52.0 source archive](https://download.gnome.org/sources/at-spi2-core/2.52/at-spi2-core-2.52.0.tar.xz)
(`atspi-accessible.h`, `atspi-accessible.c` and `atspi-misc-private.h`). The GTK
registration code exports Accessible and supported widget interfaces, without
Collection, despite including Collection.xml among its protocol definitions.
The display-free
[driver regressions](../tests/fixtures/gui/test_desktop_accessibility.py) cover
partial cached/native trees, timed wide partial snapshots, large file lists,
owned modal scope, bulk interface errors, exact control identity,
stale/disposed/mismatched candidates, stalled first connections/reconnections
and a stalled traversal. They also cover unavailable-then-exported caches during
slow fallback, permanent cache errors, partial/stale snapshots, cooldowns,
bounded application/modal ownership queries and nested native request budgets.
The wire cases additionally model an initially three-row lazy cache, successful
GetChildren with a slow/null indexed accessor, bounded requests, protocol
arguments/results, stale hints, foreign refs, destroyed/replaced objects,
detached windows and retained modal scopes. Display-free tests exercise these
cases with concurrency one; native timing and delivery require hosted evidence.
The ee1b45f8 modal replay uses the observed nine-node discovery prefix and
five-edge action ancestry alongside the existing complete controls and desktop
trees. It counts protocol launches, including cancelled speculation, rather than
accessor wrappers or completed callbacks. On the same demanding traversal, Select
falls from 50 to 39 launches and Cancel from 48 to 37; the subsequent action uses
13 fresh requests including DoAction (previously 15). These are replay counts, not native timing
or acceptance results. The separate 25-request initial-snapshot diagnostic still
fails on late live replies; a busy-source replay does not justify a queue change.
These helpers serve both X11 and Wayland drivers; neither input
transport changes. Accessibility receipts include live parentage and raw
window-relative input extents. Actual control borders and clipping viewports
are queried separately through `inspectControl`; both controls must match the
independent layout fixture exactly. Raw AT-SPI extents are not border-position
measurements. [GTK 4.14's AT-SPI implementation](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicomponent.c)
returns zero for screen-origin conversion, so X11 pointer input uses window-relative logical bounds and the
scale measured from X11 geometry versus GTK's frame allocation. It records both
the logical rectangle and device-pixel target. Using the zero screen origin
would click a different control. Wayland continues to use compositor-seat input.

The example opens its retained scene before spawning the child and starting its
background/lifecycle clocks. Immutable defaults, one candidate-tree validation,
bulk title copying and bulk numeric packet writes reduce synchronous work under
collect-before-every-operation GC stress. The native CPU setup regression bounds
that work in both modes; it does not establish hosted desktop startup time.

The wrapper commits the requested-size scene during `open()`. GTK's first
allocation still delivers the resize notification, but the wrapper rebuilds the
scene only if the observed dimensions differ. Repeating layout/packet work for
identical dimensions delays native initialization under forced collection. The
small executable allocation/redraw regression in
[gui-controls.test.ts](../tests/gui-controls.test.ts) bounds collections for that
first notification while requiring a subsequent real retained update. It uses
external GTK doubles and does not establish AT-SPI registration under load.

Both desktop drivers read committed entry text independently through AT-SPI
`Text.CharacterCount` followed by `GetText(0, characterCount)`, retaining the
actual text, count, range and expected value before asserting. Offsets are
Unicode characters: `🐈x` has two, and a combining mark consumes its own offset.
The native entry is a `GtkEntry`; GTK hides its internal `GtkText` from the
accessibility tree and exposes text on the wrapper. In GTK 4.14.5 the wrapper
uses the [editable text vtable](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspitext.c),
whose negative end clamps to zero. The separate `GtkAccessibleText` path handles
that sentinel differently. Nonempty reads before/during/after composition guard
against treating an empty or fabricated reading as evidence; application input
logs and preedit/no-leak checks remain independently required.

Discovery traces (`controls.discovery.jsonl` or `discovery.jsonl`) are flushed
on each stage/discovery attempt, including before any successful lookup. They
record wall/monotonic timestamps, the owned PID, observed application PIDs,
available owned child counts, names/roles, and separate missing PID, empty tree, role
filter, stale/defunct candidate and query-error outcomes. Each traversal records
its start, elapsed time and inherited monotonic deadline, retaining partial nodes
and errors on budget exhaustion. The concise `bulk` receipt records snapshot
availability/item count, last lookup phase, resolved ancestor edges, live
GetChildren/indexed-child/metadata work and capability/candidate errors. It also
records the total cache-attempt count, the latest 16 cache query receipts with
timestamps, elapsed time, status, item count or error, and the next retry time.
Each traversal retains a total query count and the latest 32 query receipts:
operation, monotonic start, elapsed time, timeout, native request limit and
success/error/deadline status, with error text capped at 400 characters. Snapshot
availability is the result of an actual typed GetItems call, not introspection
alone; live fallback is explicit. Ownership, cache rechecks, fallback and live
validation share one eight-second lookup deadline, inherited from the enclosing
wait when shorter. It is checked within enumeration and between reads; native
tree/name/role/state timeouts are capped at 800 ms and reserve the remaining
budget for the accessor's possible request sequence. Name, ChildCount and
GetState reserve for two requests; GetRoleName and GetChildAtIndex reserve for
three. State membership calls receive their own remaining-budget timeout and
receipt. A late result cannot satisfy a wait.
Application and retained modal ownership use GIO GetConnectionUnixProcessID on
the accessibility bus daemon, with the same 800 ms/remaining-budget bound.
Missing bus identity or a query error leaves ownership unverified; the driver
never falls back to libatspi's PID query, which ignores its configured timeout.
GIO connection setup uses one daemon worker with its caller wait also bounded
by the smaller of 800 ms and the remaining budget. This covers first session
connection, address lookup and accessibility-bus reconnection:
[GLib 2.80's internal Hello](https://github.com/GNOME/glib/blob/2.80.0/gio/gdbusconnection.c#L2442-L2452)
uses the default timeout without a cancellable, so cancellation alone cannot
bound the caller. Timed-out setup is cancelled, late private connections are
closed asynchronously and never installed, and retries fall back to live
libatspi while that one constructor remains pending. Errors identify the setup
stage; the worker may outlive the caller during an uncancellable Hello.
The 60-second ready and 80-second controls lifecycle limits are
unchanged. On failure, before killing the owned app, a
three-second diagnostic-only `gdbus` probe asks the accessibility bus daemon for
connection PIDs, then introspects only the owned service's root/cache objects.
It records errors and incomplete enumeration explicitly. This does not extend
an acceptance deadline or retry a failed input operation. Controls stdout adds
timestamped construction/open/native-event/surface stages and completed redraw
durations to correlate registration with synchronous work.

At `339f0c27`, hosted GC-off application logs reached `input 🐈x`; the failing
negative-end read did not retain its actual value. GC-on reached `ready`, one
completed redraw and a second redraw start, with a missing-cache warning and no
caught accessibility errors. That evidence does **not** distinguish an absent
owned bus connection, unfinished root/cache registration, failed tree traversal
or synchronous render delay. GTK schedules
[root registration asynchronously](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspiroot.c)
on its main context. The next hosted observation must correlate the new stages,
mapping and redraw durations with owned PID/tree/root/cache responses. The
registration cause and normal native field delivery under stress remain an
explicit evidence gap until that run succeeds; the allocation correction alone
is not proof of a registration repair.

The owner-provided receipt for hosted run
[46203367939, job 141160377930](https://github.com/40oleg/nona/actions/runs/46203367939/job/141160377930)
reports 118/119 passing with zero skips: ordinary-GC bridge/controls and the
stressed bridge including child/EOF passed. The stressed controls app reached
ready and completed 23 redraws taking 173–181 ms. Discovery progressed from no
owned PID, through a transient root child count of -1, to an owned root with a
child. Its traversal from Unix ms 1795911776163 to 1795911791719 took 15,556 ms,
observed two panels and repeatedly timed out reading names/roles at 800 ms per
query; ordinary GC found the entry by node nine. This localizes the remaining
failure to discovery work/budgeting, rather than establishing another redraw
or child-progress failure. Raw receipt SHA-256:
`0eed1b3652ea1e5fa8d0c74b72312c1227d246ee2e9fa3c11a12dd88f784bf47`.
These observations remain historical evidence; the selective-cache/deadline
repair still requires genuine timed hosted native discovery and complete input
acceptance in all eight desktop configurations. Driver doubles establish neither
native timing nor desktop success.

The subsequent verified run
[46208520770, job 141176670316](https://github.com/40oleg/nona/actions/runs/46208520770/job/141176670316)
on Ubuntu 24.04.5 / GTK 4.14.5 passed 117/119 with zero skips. Both standalone
child/window cases passed. GC-off retained real Unicode editing, physical input,
IME commit/cancellation and modal progress, but Select lookup restarted at the
application root and spent 8001 ms visiting 133 nodes, reaching the GTK file list
without query errors. The owned dialog had already been found. The earlier
successful trace reached the real Select and Cancel actions at nodes 233 and 231;
these are evidence of traversal cost, never lookup indexes.

GC-on reached ready after synchronous setup, then reported root child counts -1
and 1. A 4951 ms attempt visited only three nodes with remote metadata/child
timeouts; the last attempt exhausted its remaining 301 ms without a node.
Stdout retained nine completed redraws (roughly 177–187 ms each). The failure-only
bus probe confirmed PID 4465's unique connection and root/cache interfaces.
Both modes logged an initial missing-cache error. GTK D-Bus vtables run on the
[registering thread's main context](https://docs.gtk.org/gio/method.DBusConnection.register_object.html):
Nona services them in its bounded GUI poll, between JS/GC work, rather than during
that work. The failed initial snapshot plus serialized uncached reads explains
why metadata-only masks and strict deadlines did not remove the bottleneck.
The driver now reduces that work; there is no isolated evidence justifying a
production dispatch or GC change. The raw trace/stdout pairs in
`work/hosted-gui/controls-x11-1-gc-{false,true}/` remain unchanged. This run is
failure evidence, not validation of the bulk/scoped correction. Actual bulk
completeness, lazy-child fallback, native timing and all ordinary/stressed inputs
still require hosted validation on both display backends. No native or full
suite was run locally for this correction; the coordinator runs the small Python
driver regressions.

The same workflow runs formatting, document-link checks, all sample builds and
`npm run compare -- --linux`. [gui-baseline.sh](../scripts/gui-baseline.sh) builds
one committed console source with the merge-base and candidate compilers on the
same machine, using identical CLI flags. It retains source hash, commit IDs,
flags, raw `readelf -h/-d`, normalized `DT_NEEDED` sets, dependency/stdout diffs,
headless stdout/stderr and exit statuses. Both dependency sets must match and
remain empty, and both console programs must start with display variables cleared.
A separate GUI probe must catch initialization failure without a display when
the desktop libraries are installed.

A separate **actual Ubuntu 20.04 container** records its OS/architecture and stock
package query/install failure, runs the candidate GUI ELF and captures its loader
failure for missing `libgtk-4.so.1`, then checks headless console startup. Its
expected outcome is explicitly **unsupported stock dependencies**, not GUI
acceptance. Container execution does not establish a 20.04 desktop session.
Missing or unexpected results fail the job; no backport support is claimed.

The optional VI Toolkit commands `./proto/build-proto` and
`python3 proto/probe.py --source-cli desktop main` run only when that checkout is
present. It is unavailable in this checkout and on the normal hosted Nona runner;
the workflow records that fact. Hosted acceptance depends only on Nona's fixtures,
not VI Toolkit, Vue or Electron. The two native screens cover its representative
service/log/settings/folder use case, not an automatic port of the seven-page app.

### Focused checks and current receipt status

The later uninstrumented desktop run
[`46293745350`, job `141450043841`](https://github.com/40oleg/nona/actions/runs/46293745350/job/141450043841)
remains a failure. Its immutable `work/desktop-235c` row records Ubuntu 24.04.5,
GTK 4.14.5, Pango 1.52.1, Fontconfig 2.15.0 and Cairo 1.18.0, X11 scale 1,
compiler GC off. The complete 33-node tree took 177 queries/650 ms. Actual input
and Run service borders and viewports matched `(16,186,260,36)` and
`(284,186,150,36)`. Pointer, Tab, Return and Space worked. After Shift+Tab the
application logged Service name focus at 28,818 ms, but fresh AT-SPI validation
exhausted eight seconds with repeated GetAll timeouts (per-RPC cap 800 ms).
Recomputing successive ten-interval medians from its 100 ms timer events gives
101, 104, 153, 200, 281, 364, 474, 604 and 873 ms. This demonstrates progressive
ordinary-mode application delay before the chooser; it is not a GC-only result.

Source investigation found two amplifiers: the example retained 28 pipe chunks
instead of logical lines, and the renderer initialized a font map and loaded
Fontconfig plus the same bundled font separately for every line on every scene
update. Coalesced child output could therefore enlarge the retained log and
multiply expensive font setup while the native loop fell behind. This explains
a plausible positive feedback path; the row does not profile these calls, so
their share of the measured delay has not been established.

The current example consumes all child output with incremental UTF-8 decoding,
retains 28 complete LF/CRLF logical lines, preserves whitespace and partial lines
until completion/EOF, and rejects a producer line over 4096 UTF-16 code units
without retaining unbounded pending text. It still runs the same real 10Hz child,
timer/Promise work, displayed font/content, scroll/clip geometry and drawing.
The display-free regression executes this sample, runtime decoder, layout and
packet writer: all-at-once, one-byte and mixed deliveries of 903 logical lines
produce the same last 28 lines and 31 text records (three fixed labels).
Executing the pre-repair sample through the same managed boundary with that
single coalesced delivery displayed 903 lines and emitted 906 text records;
the repaired sample displayed 28 and emitted 31. These are measured packet
counts, independent of GTK timing. A small
real 10Hz subprocess also supplies actual stdout; no generated child line is
discarded from processing. This bounds retained work rather than slowing the
producer or omitting draw records.

The native repair shares font environments only within each candidate recording
(see [font ownership](gui-elements.md#text-images-and-assets)). For this example's
31 text records using one file, the source path now requires one map/config/font
registration/context rather than 31; all 31 layouts and drawing calls remain.
That reduction is a source-level expectation, not a locally measured native
speedup. Hosted tests count actual calls for repeated recordings, separate files
and system fonts; check partial setup failure/cleanup; and compare full-capture
pixel fingerprints against fresh per-line setup at scales 1/2 with size/weight,
scroll/clipping, deleted/invalid same-path assets, rollback and reopen. Existing
absolute pixel/ink metrics and negative cases remain in place. The GUI bridge
workflow runs these tests even on its focused diagnostic route, retaining source,
binary hashes, executable, raw output and result under `render-work-*` alongside
the existing environmental receipt. The four-line pixel fixture also checks
four real map/config/font/context setups in its per-line reference against one
in its shared path. Both compiler GC modes remain required; these counts are
hosted assertions, not measured results from this checkout.

Local verification used serial display-free stream, workflow routing and suite
manifest tests, TypeScript `--noEmit`, focused formatting, `git diff --check` and
the documentation link checker. The manifest check initially found five existing
GUI diagnostic test files without a suite; those files and the new throughput
test are now registered together. No compiler/native workload ran locally.
The native load-count/pixel tests and complete production desktop/input campaign
remain hosted. No acceptance timeout, GC setting, native assertion, staged
recorder or separate missing-empty-event diagnostic was changed. The frozen
failures above and their full artifacts remain evidence; this repair does not
claim a successful desktop acceptance or quantify end-to-end latency improvement.

The related controls receipt at `d48fac49` remains separate: ordinary production
and diagnostic runs passed, while both forced-GC processes timed out at first
entry lookup. Its eight-second trace recorded 39 polls, 49 GLib iterations
(24 ms), and 7975 ms outside native polling; this does not identify the desktop
failure's cause. Archive `15325705429` retains SHA-256
`385ad3a018a29babb60208e81bce390ea20899d51adc783c9f94d57d04e5479a`.
Run [46298587937](https://github.com/40oleg/nona/actions/runs/46298587937)
selected only seven control/diagnostic tests. That reduced PR route is repaired:
normal PR pushes now retain the full bridge suite, including the stream/font
regressions, with a separately identified service replay on owned PR #671.
Only explicit manual `controls_witness` requests reduce selection; they still
include the stream/font regressions. Tests execute once in either route. The
shell budgets are 20 minutes normally and 25 with replay; the job allows 35
minutes, including setup/upload. These orchestration bounds accommodate the
restored full suite and six one-minute render probes; application, observation,
per-RPC and driver acceptance bounds remain unchanged.

The same retained `d48fac49` production trace did find and validate Service name:
after successful GetAll/role/state it spent 138/283/276 ms on three sequential
Parent reads, and the fourth exhausted the original deadline. The diagnostic
process independently reached the same stage. The driver now uses bounded path
hints only to overlap new live Parent requests; it still checks every reply and
final fresh attachment. The captured-window regression and its explicit server
model assumptions are described in the [driver fixture reference](../tests/fixtures/gui/README.md).
Its 720 ms validation / 721 ms repeat-operation results are simulated, not native
responsiveness measurements. The empty-input diagnostic remains open.

Production bridge [run 46293745475, job 141442934915](https://github.com/40oleg/nona/actions/runs/46293745475/job/141442934915)
at `235c57ec` passed the ordinary controls driver and complete 29-node/157-query
snapshots in both GC modes. Forced GC first failed its exact eight-second
empty-committed-input observation after a successful AT-SPI clear. The process
was live; cleanup preceded the initial 80-second application deadline by about
6.5 seconds. The missing event alone does not establish a production bug.
The [fixture investigation](../tests/fixtures/gui/README.md) records the complete
timing, missing evidence, production callback/FIFO/revision path and diagnostic
interpretation. The separate replay now captures committed text around edits,
native ownership/queue snapshots and managed acceptance/delivery phases.
PR #671 synchronization on its owned `nona/issue-664` branch focuses the bridge
workflow on the complete production controls test and separate trace in both GC
modes, even after canonical native failure. The new workflow is absent from
default main at `7cd3f00`; manual `controls_witness: true` is only an additional
route once dispatch is available. Raw receipts upload on failure, and controls
text IO explicitly uses UTF-8 on Windows and Linux. Canonical
assertions, workloads, deadlines and the full desktop matrix remain intact.
This is diagnostic preparation, not a production fix or hosted success; IME,
chooser, progress and lifecycle proof remains required after the first failure.

[gui-bridge.test.ts](../tests/gui-bridge.test.ts) checks validation, independent
session ownership, deferred callbacks, invalidation, GC roots, Win64/SysV ABI,
timeout budgets, fairness and close/reopen. The new inspection probes check copied
native data in both GC modes. [gui-elements.test.ts](../tests/gui-elements.test.ts)
checks independently owned layout/scale/drawing fixtures and, on Ubuntu, actual
Cairo pixels. [gui-controls.test.ts](../tests/gui-controls.test.ts) checks native
control transactions, bounded queues, focus, state revisions and chooser lifetime.
The [bridge workflow](../.github/workflows/gui-bridge.yml) runs those focused files
at concurrency 1 against real X11/GTK, including the earlier input/chooser fixture.
[gui-desktop.test.ts](../tests/gui-desktop.test.ts) compiles the acceptance
application and headless GUI probe in both GC modes. Stubbed executable ABI probes
and managed tests supplement, and do not substitute for, native display receipts.

```sh
npm run build
node --test --test-concurrency=1 dist/tests/gui-desktop.test.js dist/tests/gui-bridge.test.js dist/tests/gui-elements.test.js dist/tests/gui-controls.test.js
python3 -m unittest discover -s tests/fixtures/gui -p 'test_desktop*.py'
```

The build/native commands above belong to the hosted workflows. Full builds,
native probes, display campaigns and the complete backend/scale/GC matrix stay
hosted. Local verification uses only small targeted checks, serially, without
installing dependencies. The workflow contains the exact native commands and
isolated X11/D-Bus environment.

### Desktop allocation failure at job 141393030411

The original `work/desktop-d396432c` archive records X11, scale 1, ordinary GC,
PID 4725, GTK 4.14.5 and source
`3c8e6bbc60049cd55ba4f32fb5c03e5afd5c8aaa`. Its complete 33-node snapshot and
initial screenshot survived; input is `[]` because the driver failed before the
first click. The tree is frozen in
[allocation-tree.json](../tests/fixtures/gui/allocation-tree.json). The original
accessibility JSON SHA-256 is
`1db19ee68241533b2f8e5b908b8a5fa309b9d0c63c141bcb0b654a9a18913f12`;
the screenshot hash is
`568858be80d6ee37623de3f923f367d9e7d04bbd4444723d425b8b022e21e96c`.

| Control                     | Independent border fixture | Raw live AT-SPI WINDOW GetExtents | Immediate panel and scroll wrapper |
| --------------------------- | -------------------------- | --------------------------------- | ---------------------------------- |
| Service name (`text`)       | `[16,186,260,36]`          | `[25,187,260,36]`                 | `[16,186,260,36]`                  |
| Run service (`push button`) | `[284,186,150,36]`         | `[301,191,150,36]`                | `[284,186,150,36]`                 |

This failure compares incompatible coordinate conventions.
[GTK 4.14.5 widget allocation and bounds](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkwidget.c)
place CSS border/padding before the widget's content origin.
`gtk_widget_accessible_get_bounds` obtains x/y from `compute_point({0,0})`, then
obtains width/height from `compute_bounds`, whose rectangle is the CSS border.
[AT-SPI Component](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicomponent.c)
translates that origin for WINDOW coordinates. Consequently its origin and size
do not describe one border rectangle. The observed offsets alone cannot
establish a moved widget or supply theme constants to subtract.

[Production placement](../src/runtime/gui-input.ts) positions the scrolled wrapper
at the retained clip origin and its actual widget within `GtkFixed` at retained
origin minus clip origin, with a separate widget size request. The saved
screenshot's visible borders agree with the intended placement. Together with
GTK's allocation code, this supports a measurement-convention error and provides
no evidence requiring a production position adjustment. The original archive
lacks an exact native border query, so it cannot certify exact widget geometry;
a matching panel or wrapper cannot fill that gap.

The corrected driver requires `control-native.json` for **both actual controls**
and their actual clipping viewports, each queried in both the real window and
independently identified render canvas. In this ordinary GTK layout, verified
semantic-root/canvas identity, local/window allocations and origin establish a
translation from window into canvas space. The validator subtracts that measured
origin from each native window rectangle, preserving size and subpixel precision,
then compares all four numbers exactly with the unchanged independent fixture
and checks device conversion using the observed surface scale. The direct canvas
queries remain in `control-native.json` and `control-allocations.json`; their
measured device edges must corroborate the translated measurements using the
[explicit raster contract](../tests/fixtures/gui/x11-extent-7a539ba7.md).
This applies to the production untransformed overlay/drawing-area layout, not
arbitrary CSS transforms. It separately
retains `control-atspi.json` with fresh name/role/PID/reference/live ancestry and
raw input extents. Raw origin/size must agree with the independent native content
origin/border-size queries. Exact acceptance uses no guessed theme offset or
epsilon tolerance.
The complete snapshot, physical pointer activation, focus, keyboard, IME,
chooser and lifecycle assertions and existing deadlines remain required.

Display-free allocation tests first failed on missing native-border acceptance.
They now reject moved/shrunk actual widgets inside correct viewports for both
controls, wrong viewports, missing controls and stale/foreign identity. Separate
managed and native-emitter data-flow checks exercise actual query selection,
GTK failure handling and unchanged viewport returns when a widget moves/shrinks.
These checks do not execute native code. The complete X11/Wayland, scales 1/2,
GC off/on matrix remains hosted and pending; this correction does not turn the
original failed job into a pass.

Every hosted matrix row first runs the uninstrumented production binary through
the entire input/IME/chooser/lifecycle acceptance. It then runs four separately
built negative binaries from the identical full application source.
[Fixture-only native wrappers](../tests/helpers/gui-allocation-fault.ts) execute
the real production reconciliation, then move the actual entry/button child by
one logical pixel or reduce its native requested width by one. They select the
native entry by kind and Run service by its GTK label, and leave the wrapper and
viewport alone. Ordinary compiler/CLI images contain no fault hook or mutator.
The unchanged production inspection query must expose the corrupted widget;
the original independent fixture must reject it, while both viewports and the
other control remain exact. A missing mutation, wrong rejection, changed
viewport or incomplete identity fails the negative run. Separate image hashes,
raw native/AT-SPI/tree/capture evidence and `REJECTED.json` retain each result;
negative runs cannot produce or replace production `PASS.json`. Each retains
the existing 180-second driver watchdog and 8/60/80-second observation/lifecycle
bounds. Every negative uses a fresh display/compositor at the requested initial
scale, after production's display has closed; the original live-scale workload
is preserved. A display-free launcher regression checks this isolation and
requires production success before starting any negative. These native negative
controls also remain pending hosted execution.

**Native acceptance remains blocked.** The owner verified the raw archive from
PR #671 head `a530a6fb7fd875d90a9946c8f6e0a46cf1ee6393`, Ubuntu 24.04.5 x64,
GTK 4.14.5 [bridge job](https://github.com/40oleg/nona/actions/runs/46190772131/job/141120806205):
artifact `15282569422`, SHA-256
`677acd64ca04907d50cf5f03b4ab3b4702c768561e7c21df2632c11761f4e502`.
Ordinary-GC real X11 bridge and controls both pass, including actual accessible
`🐈x` with count two after Escape, Unicode, all four chooser phases and cleanup.
The stressed controls process reaches `open-end` at +14.96 s but never logs ready
in the remaining 45.04 s of the external 60 s startup limit. This precedes the
driver's first Service name lookup. The stressed bridge exits 91 at its 4 s
asynchronous watchdog after `disposed`, without `stdout ended` or `progress`.
These are owner-supplied receipts; local Windows checks do not reproduce GTK.

The local startup corrections remove a per-byte JavaScript scan when lazily
decoding POSIX process vectors and an extra buffer allocation/public copy for
each Linux child argument/environment string. A tiny synthetic native probe
records forced-collection counts of 716 → 112 and 252 → 51 respectively, with
UTF-8, per-entry BOM and NUL behavior preserved. This identifies avoidable work;
it does not establish that the hosted pre-loop interval is resolved.

The controls fixture timestamps listener-registration groups, shortcuts, first
process access, the public spawn call and timer setup. These measurements belong
entirely to the fixture: production Linux spawn never consults an application
observer, including an accessor, while it owns argument mappings, descriptors or
an unregistered child. No spawn receipt API is exposed. Only aggregate counts and
fixed phases are recorded; argv and environment names/values are never logged.
The bridge buffers at most 48 lifecycle observations (names and numeric values)
and formats stderr after close or on watchdog failure, outside the stressed
critical path. Its exact stdout, genuine child, pipes, handshake and two windows
remain. The controls 80 s deadline and external 60 s ready limit remain.

Retained bridge run `46197574912`, job `141142156605`, at `1c47090f` has
104/106 passing tests and zero skips. Archive `15284986882` is 20,265,798 bytes;
SHA-256 `47e12f12a526a378ab65dd60cabbf9f6cf637df2c06408e022017aadba3f1391`
was reverified locally. Ordinary GC passes both real X11 cases. With forced GC,
the bridge acknowledges disposal at +3.205 s, observes exit 0 at +3.510 s and
all 19 stdout bytes at +4.030 s. The old all-lifecycle watchdog kills it at
+4.381 s, before EOF/close; that receipt does not prove an EOF delivery defect.
The fixture now allows at most 4 s without a new, finite handshake, native-close,
exit, full-output or EOF/pipe-close milestone, with a 12 s hard total lifecycle
cap (three 4 s phase budgets: start/close, disposal/exit, drain). Repeated timers,
jobs, events and partial output cannot renew it. Missing EOF/close still fails;
only exact stdout, EOF, pipe close, child exit/close and cleanup permit success.
Pure replay tests cover the retained sample, stalled EOF and the hard cap.

The same run records real text-label redraws of 4073.4 and 4077.6 ms, then times
out in AT-SPI discovery during a third redraw. Text-only updates now reuse the
committed layout/packet when the line count is unchanged or text height is numeric
or `fill`; UTF-8 storage growth replaces only the text's packet spans. The native
recording transaction preserves all GTK controls without synchronous control
reconciliation, including accessibility and IME identity. Public property
snapshots remain frozen, with updated private text state frozen on first public
read. Reentrant scene changes during property validation require full rendering.
The historical tiny CPU probe counted 14,189 forced collections for a full update
versus 793 for a text repaint, and zero GTK control setters for that repaint;
these are earlier local CPU-probe counts, not current counts or hosted timing.
The current [growing-log comparison](../tests/fixtures/gui/desktop-render-8b5d.md)
records managed work and the separate `eacef931` native outcomes. Native Ubuntu confirmation remains
required; no discovery/input/chooser timeout was widened.

The retained `c8707726` report, job `141272612310`, remains a failed stressed
controls receipt. Local records are in `work/hosted-gui-c8707726`, with separate
`gc-false` and `gc-true` directories. Ordinary GC reached 21 nodes in 1481 ms,
grew its cache through 3/5/13 rows, and completed 26 input steps and six text
observations, including all chooser outcomes. Stressed GC reached ready at
30441 ms, delivered shell-child data and native resize/scale events, and
completed redraws in 255–260 ms. Its three substantive walks spent 3609, 2161
and 1168 ms and visited only the application. The previous repair DID re-fetch
GetItems: after two unexported errors, repeated actual snapshots contained three
rows. Live GetChildren succeeded, but the following indexed accessor returned
no child after 801/609 ms. Other libatspi accessors consumed 339–1390 ms and
frequently timed out. The stressed input receipt contains zero steps and zero
text observations; none is counted as acceptance. The child/window cases passed
in both modes according to the owner-provided report.

At the diagnostic head, the application-side source trace was `pollNetwork`/`runReady` in
`src/lib/runtime/timers.js`, the child poller in
`src/lib/modules/child-process-common.js`, the GUI poller in
`src/lib/modules/gui.js` and the native poll command in
`src/runtime/gui-bridge.ts`. Pollers dispatch their ready callbacks and drain
jobs in sequence. Due timer batches and immediate work also run between polls;
a ready child pipe dispatches one chunk per turn. The native GUI command performs
at most eight nonblocking default-context iterations, samples windows and returns
one native event, or sleeps within the remaining absolute timer budget. A
subsequent synchronous request/reply round can therefore await another managed
turn that includes allocation, child handlers and the measured redraw. These
records do not measure the actual gaps between native service calls, identify a
specific unfair scheduler branch or justify changing its dispatch policy.
Those earlier driver-only repairs left production scheduling intact.

Hosted proof still requires the exact candidate commit's native entry discovery
and complete action/outcome receipts in all eight display/scale/GC configurations,
plus the existing child/window lifecycle checks. Keep GC stress, real redraws,
input, chooser operations, cleanup and the 8/60/80-second deadlines. The wire
regression's controlled service turns are a request-work bound, not a measured
GTK service gap or a native latency result. The native recorder described below
now supplies poll entry/exit timestamps, iteration counts and gaps independently
of application callbacks or readiness movement.

The diagnostic controls run used the fixture-only native service recorder described
in the [fixture guide](../tests/fixtures/gui/README.md). It retains a decoded
monotonic trace after the existing driver's cleanup, including an app killed
during an unfinished poll. It measures requested budgets, each GLib iteration,
sleep intervals/readiness and managed GUI/child/timer/background phases; it
does not alter production scheduling. Earlier local checks cross-linked both GC modes
and exercise synthetic decoding and the actual driver's teardown with replaced
processes. The frozen native receipts below now supply the missing evidence.

Both raw modes from owner-provided run `46245642158`, job `141292048314`, at
`5a904232` were correlated. Ordinary entry discovery took 367 ms and 21 nodes;
spawn took approximately 4 ms. In stress, spawn ended at Unix milliseconds
1795944291680, before ready was observed at 1795944291991. The first timed-out
GetChildren occupied monotonic 302312–303113 ms. The second real redraw occupied
approximately 302974–303158 ms. GetAll then timed out over 303292–304093 ms,
overlapping the third redraw at approximately 303975–304159 ms. The conversion
uses the driver's paired wall/monotonic timestamps. Redraws overlap portions of
timeouts, but the old receipts cannot measure native service in the remaining
intervals. These data do not establish the cause of the timeouts.

A single display-free mixed turn through the diagnostic head's timer/child poll bodies
used three watched child targets, one ready child callback and one GUI poll.
It counted one live-poller list with two appends and one mapped child readiness
snapshot. This controlled bookkeeping observation establishes work to inspect;
it measures neither forced-GC latency nor a before/after product improvement.
It motivated inspecting the managed phases, rather than assuming native sleep
overshoot.

The frozen `cf421d09` receipts in `work/hosted-gui-cf421d09` were read before
this correction. Bridge run `46251744868`, job `141311298923`, retained 38,972
ordinary records and 283 stressed records, both with zero drops. Ordinary
controls passed and first entry discovery took 408 ms. Stress had ten native
operation-3 polls, 44 GLib iterations across all operations and no native sleep.
For example, native poll entries at monotonic 266264.141 and 267037.537 ms
were 773.396 ms apart. Their managed phases included child polling at
266274.851–266338.194, child dispatch at 266341.099–266499.686, a drain through
266657.284 and the next background callback at 266734.467–266964.607 ms.
An 801 ms GetAll timeout had no poll/iteration; subsequent successful wire calls
spent almost all of their 771–785 ms outside native polls. Each native service
opportunity during discovery was about 2–6 ms. These pairs contradict native
sleep overshoot as this trace's cause. Capture overhead is unmeasured in both
modes; the earlier uninstrumented timeouts still require production verification.

The correction adds service-only elapsed checkpoints after polls, callbacks
and job drains, rather than waiting for the entire GUI/child/timer turn. It
reuses the multi-poller list with separate nested scratch and preserves the
one-chunk child dispatch, ready enumeration and normal event delivery. Native
dispatch ends on idle or elapsed budget instead of a fixed iteration count.
This permits native service between those phases; no latency or throughput
improvement has been measured, and it cannot preempt a long callback.

Native CLI desktop run `46251744876`, job `141313044632`, at the same source
reached genuine ready in 1.66 s and retained layout, drawn pixels and the owned
frame. Its 229 events included 58 timers, 58 Promise jobs and 60 stdout events.
It failed before input inside full snapshot bounds collection, repeatedly
validating ancestors through Properties.Get. The replacement passive snapshot
uses one eight-second budget, verifies the live owned frame and each current
child/Parent edge, reads each node's state/name/numeric role/bounds and checks
the frame again at the end. Parent descriptions reuse only that observation's
live metadata. An error writes `complete: false` with observed nodes and the
original error, then fails acceptance; it never calls a partial tree complete.
Snapshot data cannot authorize an action or input: checked actions/bounds and
the final physical-input identity check retain fresh ancestry/window validation.
X11 window discovery also intersects title and owned PID. GTK 4.14's supported
[Accessible calls](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicontext.c)
and [Component.GetExtents](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicomponent.c)
are used; role evidence maps GetRole's AT-SPI number, not GTK's role-name string.

The subsequent production bridge run `46274822816`, job `141383595441`, at
`d396432c` reported 133 passed, one failed and zero skipped. Its raw records in
`work/bridge-d396432c` show all five initial controls discovered with forced GC,
followed by an eight-second complete-snapshot failure in GetExtents: 66 RPCs and
11 completed nodes. Ordinary GC collected all 29 nodes with 157 RPCs in 1187 ms
and proceeded to input. Successful stressed requests often took 190–358 ms;
the remaining serial collection multiplied those service waits across the tree.

Both `drive-controls.py` and `desktop.py` now use the same bounded pipeline for
passive snapshots. It admits at most 32 independent asynchronous GIO requests
on the existing AT-SPI connection, retaining the five real requests per node:
Accessible properties, numeric role, state, Component extents and every child
reference. Each child must match its live Parent and owned service; states must
be non-defunct and child counts exact. Only that snapshot's replies supply
parent descriptions. Replies may arrive out of order; output remains in the
original child-order depth-first traversal. Depth remains bounded at 24 and
the observation rejects more than 4096 nodes. Start/end window identity,
ancestry, visibility and daemon PID validation remain live and independent.

The 800 ms per-RPC cap and absolute eight-second observation budget remain.
A desktop startup snapshot may retry a transient missing RPC reply within
that same observation budget, preserving the incomplete receipt and collecting
a fresh, complete tree. Other snapshot failures retain their existing checks.
A GLib timeout source also bounds a missing callback. Failures cancel outstanding
calls and write incomplete tree/query/error receipts. After collection stops,
production cleanup dispatches cancellation callbacks on the driver's existing
default context for at most 100 ms and 256 iterations, consuming each result
with `call_finish()`. This separate teardown allowance admits no new requests
or acceptance results and leaves the query evidence frozen at collection end.
Missing callbacks cannot hang cleanup; exceptionally late callbacks still
consume their GIO result without changing saved evidence. Cleanup neither
abandons a private context nor closes the shared connection. No snapshot result
survives into another observation or authorizes physical input, actions, modal
ancestry or native IME operations.

The display-free Python regressions replay the full captured ordinary tree in
`tests/fixtures/gui/snapshot-tree.json`, including exact references, roles,
parent descriptions, order and bounds. A deterministic GC-shaped latency model
completes its unchanged 157 requests in 5143 simulated milliseconds; reordered
190/358 ms replies complete in 7160 simulated milliseconds. These are controlled
regression results, not measured GTK latency. Tests also cover missing/late
replies, cancellation and immutable failure receipts, fresh subsequent snapshots,
the request/depth/node limits and changed root ownership. Cancellation regressions
assert production draining directly, including delayed callbacks after budget
exhaustion, missing callbacks and continuously ready unrelated GLib sources;
tests do not drain callbacks to establish cleanup. Real hosted production
proof for both GC modes and all eight desktop rows remains pending. The earlier
failed run remains failed; no platform, workload or validation was removed.

Snapshot follow-up verification on Windows used only serial Python 3.12.15
tests: `test_desktop_accessibility.py` (69), `test_desktop_receipts.py` (9)
and `test_desktop_service_trace.py` (5), each through
`python -B -m unittest discover -s tests/fixtures/gui -p <file>`. These cover
the shared collector, desktop receipt/process cleanup and the controls driver's
success/failure teardown with substituted processes. No native probe, build,
installation, full suite or hosted workflow was run for this follow-up.

Production bridge run `46288541525`, job `141426627526`, at `b4bdfc24`
reported 137 passed, one failed and zero skipped. Its raw production reports
under `work/bridge-b4bdfc24` show a complete ordinary controls driver, including
input and a complete snapshot. Forced GC instead failed the first Service name
lookup, before any snapshot or input. Application readiness was observed at
monotonic 344235 ms; the owned-PID tree attempt started at 345147 ms and used
the remaining 7089 ms of the original wait through 352236 ms. PID 3975 remained
alive. Serial discovery reached 19 nodes/18 edges, made 15 GetChildren calls and
retried the cache six times: missing, then 3, 5, 10, 14 and 17 rows. Successful
individual requests in the retained timing tail include 59–505 ms service waits
(and some shorter reads); cache wrapper times include 513/516 ms. Ordinary
discovery found the control in 401 ms at 21 nodes/20 edges with two cache reads.
Readiness did not imply immediate export or cheap discovery. The earlier
`d396432c` stress run found the initial controls and failed later; neither run
establishes a fixed failure stage.

### Small controls cumulative work at d758a0ea (#664)

[Production bridge run 46403557747, job 141795939088](https://github.com/40oleg/nona/actions/runs/46403557747/job/141795939088)
at `d758a0ea` completed ordinary controls, all four choosers, close/reopen and
normal exit with zero late events. Canonical ordinary completion was +7.85 s
after ready. Canonical forced GC first found Service name at +6.49 s, found it
again at +7.14 s, completed the other startup lookups by +10.20 s and captured
all 29 nodes in 2.765 s. It completed real IME, Return/KP_Enter/Space and folder
selection, opened chooser 2, and hit the original deadline at +81.33 s during
Cancel lookup. Its 49 real background redraws had a 242 ms median and 11.90 s
inclusive total. These are small-controls receipts, independent of the larger
sample's growing-log layout repair. They do not support cross-machine timing
comparisons. The independent diagnostic failed its snapshot; its 1,199 events
had zero drops. Nine background turns consumed 3.044 s, child runs 2.079 s and
child polls 829 ms; GTK calls totaled only 55 ms in that observed interval.

The controls driver now finds the owned frame first and uses its complete live
snapshot for initial name/role presence and exact references. Only reference and
ancestry hints survive; the initial text read and all subsequent observations
and actions still validate fresh native identity, state, PID and attachment.
Valid early trees lacking a required name are retried within one eight-second
observation budget; hints publish only when all required identities are present.
A failed snapshot still fails immediately, with its original diagnostic receipt.
Modal scopes retain their separate live checks. On the existing complete
29-node deterministic fixture, startup takes 179 requests versus 231, including
the same 157-request full snapshot. Equal-service-turn counts fall from 56 to 30.
Replaying 26 subsequent ordinary reference lookups keeps all 262 requests but
reduces serial turns from 96 to 52. Twelve fresh component reads keep all 144
requests and reduce serial turns from 60 to 36. These are controlled operation
counts, not a prediction of native elapsed time.

Compiled phase counters identified general typed-array setter preparation as a
large single-line packet preparation cost. Reusing two buffers did not materially
reduce work and was discarded. The final change keeps independent candidates and
the original whole-packet bulk copy: allocate by length, then `packet.set(previous)`.
Only label writes change: at most 32 encoded UTF-8 bytes use bounded stores;
longer strings retain the bulk setter. With packet copying held fixed, twelve
actual label paints in the seven-element controls tree use 7,727 forced
collections versus 8,925 (13.4% fewer), with 12 native recordings and zero GTK
control setters in both variants. The regression requires at least a 10% saving
against that isolated baseline. The earlier 8,925 to 5,375 comparison also changed
packet construction and did not establish constructor performance. Compiling the
actual wrapper shows that `new Uint32Array(previous)` uses `Array.from`, indexed
reads and conversions, without a bulk-copy specialization. Its lower small-packet
collection count cannot establish its cost for larger packets; that change was
removed. Property validation and public immutable snapshots retain their existing
semantics. Unicode, reentrant getters, failed native recording and rollback are checked
locally. Both full real-GTK GC modes and full CI on this change remain hosted
acceptance work; the earlier forced-GC failure remains a failure.

Both shared drivers now use incremental bounded GIO requests for general wire
search, repeated lookup and live validation as well as passive snapshots. The
search admits up to eight metadata jobs and eight parent lists, preserves
candidate order independently of reply order, and overlaps partial-cache refresh
with traversal. It yields the first valid target before waiting for speculative
siblings, defers modal filesystem containers, and retains lazy indexed and
libatspi-only fallbacks. Name, numeric role, state and daemon PID are read fresh
concurrently; every dependent ancestry link and the final current root attachment
are still checked. Up to 25 ancestor identities from cache rows or the traversed
live tree guide fresh Parent reads on the candidate path. When shared admission
permits, known ancestor reads overlap the candidate's independent identity/state
and PID reads in the same bounded GIO batch. The first Parent from GetAll and
every hinted edge must still agree in chain order. With discovery occupying its
28 slots, validation retains its four-slot ancestry batches; unknown links still
require dependent live reads.
Replies are assembled and checked in chain order; missing hints use authoritative
serial reads, while stale, foreign and cyclic links fail closed. Repeat actions
and focus observations read the entire path again. Final root GetChildren runs
after these dependent reads. Retained modal controls recheck scope name/role/MODAL state
before input. Discovery reserves four operation slots for current validation;
combined outstanding requests remain at most 32. Early stops, failures and
snapshots share frozen evidence, `call_finish()` consumption and the existing
100 ms/256-iteration cancellation lifecycle. A result cannot survive cleanup
past its absolute acceptance deadline. No cached identity authorizes input.
Admission spans observations and connections, including synchronous wire calls.
Callbacks left outstanding after bounded teardown retain their slots until
`call_finish()` consumes the result; exhausted capacity fails closed. Cancellation
exceptions still trigger bounded draining and remain failures. Regressions check
production cleanup before any test-side dispatch, repeat lookups with cancellation
callbacks undelivered, and verify that late completion releases shared capacity
without changing saved evidence.

The deterministic single-threaded regression uses the full captured 29-node tree
and lookup/ready records in
[`discovery-tree.json`](../tests/fixtures/gui/discovery-tree.json), including
production JSONL hashes. It models observed request intervals on simulated
60 ms service opportunities, preserves 911 ms of initial registration wait,
and grows the partial cache in discovery order through all six captured sizes.
The first 17 rows still omit the target. Before Parent pipelining, the path freshly
validated node 21 in 6229 simulated milliseconds (7140 including registration),
then repeats in 6120 ms, peaking at nine outstanding requests. The same test
against the original serial helper returns no target at the unchanged deadline.
These are model results, not measured GTK improvements. Tests also exercise
large modal directories, first-target stopping, reordered and malformed replies,
stale/foreign identity, hung/late operations, failed cleanup and scope changes
before input, while retaining the complete-snapshot and existing wide-tree tests.
The production fixture, GC stress, real input, observable conditions and all
native GTK acceptance rows remain unchanged and require hosted validation.

Local follow-up validation used Python 3.12.15 serially: accessibility (82),
receipt rejection (9), service trace/driver teardown (5) and allocation receipts
(10), all passing without GTK or a display. Focused Markdown/JSON formatting,
`git diff --check` and the documentation link checker also passed. No native
workload, build, installation, GitHub operation, staging or commit was performed.

Controls acceptance again uses the authoritative production compiler in both
GC modes. `NONA_GUI_SERVICE_DIAGNOSTIC=1` explicitly requests a separate bounded
instrumented replay; its `*-service-diagnostic` directory and build identity
cannot replace the production receipts or repair their exit status. The PR
stays draft during hosted verification. No new hosted success is claimed.

Earlier local verification for the service-checkpoint correction was serial,
inheriting two CPUs and BelowNormal priority:

- `node --test --test-concurrency=1 tests/gui-poll-bookkeeping.test.ts tests/gui-controls-receipt.test.ts`
  passed seven display-free scheduling, production-result and workflow-filter tests.
- Python 3.11.9 from the existing vpython environment ran
  `-B -m unittest discover -s tests/fixtures/gui -p 'test_desktop*.py'`:
  73 tests passed, including complete snapshot/error receipts, stale actions/input,
  bounded wire calls and production/diagnostic driver teardown.
- `node --test --test-concurrency=1 work/gui-review-managed.mjs` passed the
  selected source callbacks `GUI poll clamps waits to the outer timer budget
and does no work after last disposal`, `GUI poll recomputes the absolute timer
deadline after earlier pollers consumed time`, `GUI service preserves a taken
event and stops native calls after disposal` and `child stdout yields to other
pollers while a producer stays readable`. This private runner stripped imports
  and types and supplied their ordinary dependencies; it did not load or run the
  compiler/native helpers. Direct source imports could not run under Node's
  strip-only support for existing TypeScript parameter properties.
- Focused Prettier validation and `npm run check:doc-links` passed.

No full compiler build/check, native machine-code probe, desktop campaign,
comparison campaign or hosted workflow was run locally. The new native elapsed
budget/close probe and both production GC-mode acceptance rows await hosted
execution, as do the eight desktop rows and their existing IME, physical input,
chooser, live-allocation and complete lifecycle requirements. No Windows semantic
replay change is included. The frozen receipts were not modified.

Both GC cases retain source, executable, raw output and result metadata under
`work/gui-evidence/window-*-gc-*` and `work/gui-evidence/controls-*-gc-*`, before
assertions. The workflow uploads these on failure as well as success. The
unchanged hosted backend/scale/GC acceptance matrix must still pass.
Record successful workflow URLs, tested commit IDs and artifact hashes
here before treating this branch as resolving #664. No successful X11/Wayland desktop,
live-scale, dependency-comparison or Ubuntu 20.04 receipt is claimed here;
configured jobs, compilation and stubbed executable probes do not establish them.

### Ordinary desktop preedit failure at fd822ec9 (#664)

The run and job links below open public workflow pages. Artifact downloads
require authenticated access; the IDs and names identify the original archives.

Original [job `141511825625`](https://github.com/40oleg/nona/actions/runs/46306018718/job/141511825625)
in [run `46306018718`](https://github.com/40oleg/nona/actions/runs/46306018718)
and its `gui-desktop-x11-1-off` artifact `15336111647`
retain the X11 scale-1 failure without forced GC. The PR head was `fd822ec9`; the
tested merge was `e696a76ae9caa29bd3583c3ed6d4a892cbfa3191`. Local originals are
in `work/desktop-preedit-fd822ec9`; the display-free regression retains an
[excerpt](../tests/fixtures/gui/preedit-fd822ec9.json) without adding historical
selection or caret values.

All 33 accessible nodes and 177 reads completed. Actual control allocations,
pointer activation, focus, Return, Space and Shift+Tab succeeded. The sampled
100 ms timer medians during real child output/redraws were 101/101/100 ms.
Immediately after Shift+Tab the native committed text was `gateway` (7
characters). Ctrl+Shift+u then produced a genuine application `input` event
with empty text; the subsequent native character count was zero during hex
preedit. The append assertion failed before Return. Neither the old text
receipts nor the application trace measured the selection or caret.

GTK 4.14.5's
[non-pointer focus path](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtktext.c#L3089-L3113)
selects all when `gtk-entry-select-on-focus` is enabled, and its
[preedit-start callback](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtktext.c#L4048-L4053)
deletes the current selection. This supports selection replacement as the
explanation; it does not prove that the unmeasured historical selection was
`[0, 7]`. The driver had established keyboard focus and text, but had never
established an append position.

The corrected driver retains the original entry's bus name/object path and
records its current text, character count, caret, selection count/ranges,
focus, PID and live ancestry before physical End. XTest sends `End`; the Weston
seat sends evdev `KEY_END` (107), with real press/release and compositor replies.
A fresh application End keydown and independent live AT-SPI receipt must show
the same focused entry, `gateway`, no selection and caret 7 before composition.
Changing text or merely receiving a transport acknowledgment cannot satisfy
this precondition. Live identity/focus checks surround repeated serial text,
caret and selection reads inside the existing deadline; changing or late
replies fail.

The pinned [GTK GtkEditable AT-SPI implementation](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspitext.c#L1048-L1405)
provides the `Text.CaretOffset` property, `GetNSelections` with reply `(i)` and
`GetSelection` with index `(i)` and reply `(ii)` (two top-level outputs).
`CharacterCount`, caret and ranges use Unicode character offsets, rather than
UTF-8 bytes or UTF-16 code units. The existing explicit `GetText(0, count)`
check remains: this editable implementation clamps a negative end differently
from other GTK text interfaces. The wire adapter preserves both selection
outputs. Display-free tests cover selected/unselected and empty text, astral
and combining characters, mismatched caret/ranges, changed text, stale/foreign
identity, focus loss, deadlines and both physical key transports.

The following real sample steps were reviewed through chooser disposal and
normal child reaping. Append preedit must still preserve `gateway` without an
input edit; Return must produce `gateway🐈` with caret 8. Cancelled preedit and
Escape preserve that text and caret, and the subsequent ordinary insertion
produces `gateway🐈x` at caret 9. A separate physical Left establishes caret 8
with no selection; Shift+Right selects only the final `x` at `[8, 9]`, caret 9.
Starting hex preedit genuinely deletes that
selection and emits `gateway🐈`; committing U+0078 restores `gateway🐈x` in a
second input edit. This checks GTK's replacement semantics without treating
selection deletion as a preedit leak or changing select-on-focus settings.
No product/runtime change is inferred from this acceptance precondition error.

This follow-up leaves `eb6a0bea` and the separate forced-GC investigation intact.
The complete normal bridge and eight backend/scale/GC desktop rows, real
pixels, keyboard, redraw workload and lifecycle checks remain required on
hosted runners. Local focused tests establish driver behavior only; current-head
native acceptance is still pending.

### X11 selected-suffix setup at 5b0dc435 (#664)

The original [job `141559278189`](https://github.com/40oleg/nona/actions/runs/46328738407/job/141559278189)
and artifact `15338756061` (`gui-desktop-x11-2-off`)
retain the ordinary-GC X11 scale-2 receipt on Ubuntu 24.04.5 / GTK 4.14.5.
The head was `5b0dc435`; the tested merge was
`1a0618d21fea984da2d2f48228265ccff36a0586`. The local authoritative files are
in `work/desktop-selected-suffix-5b0dc435`; a compact
[regression excerpt](../tests/fixtures/gui/selected-suffix-5b0dc435.json)
records source-file hashes, text states and key/input sequences.

Verified in that receipt: focus selected `[0, 7]`; physical End cleared the
selection at caret 7; cat preedit preserved `gateway`; Return committed
`gateway🐈` at character 8. Cancelled preedit and Escape preserved it, and
ordinary `x` produced `gateway🐈x` at caret 9. Shift+Left keydown 196 selected
exactly `[8, 9]`, but GtkEntry exported caret 9. The driver's expected caret 8
caused the failure before replacement preedit. These successful append/cancel
steps are native evidence; suffix deletion/recommit is still pending.

Nona creates a GtkEntry. GTK's
[entry interface](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkentry.c#L909-L922)
delegates to GtkText; its
[default selection getter](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkeditable.c#L253-L260)
calls the public API that
[sorts the bounds](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkeditable.c#L639-L654).
[GetPosition](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkeditable.c#L613-L620)
returns that interface's end, which
[AT-SPI CaretOffset](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspitext.c#L1398-L1404)
exports. The internal
[GtkText getter](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtktext.c#L3290-L3300)
retains direction; it is not the actual entry's exported caret contract.

The driver now starts from a fresh stable end/unselected receipt, sends
unmodified Left and requires the same text at caret 8 with no selection, then
sends Shift+Right and requires `[8, 9]` with caret 9. XTest uses Left/Shift+Right;
Weston uses evdev 105/106 with real modifier press/release. Each key requires a
new owned-entry keydown sequence and no input mutation, plus independent live
text, Unicode offsets, selection, focus, PID and reference checks. Repeated
reads and final identity validation retain the existing per-operation deadlines.
Display-free regressions reject the original exact caret assertion, stale or
mismatched key deliveries and wrong/mutating/unowned state at either transition.
The following native preedit must still delete just `x` and produce exactly one
following commit.

Downstream review covered the existing services/settings captures, physical
scroll/resize/shortcut routing and all four chooser results, progress and
close/reopen/disposal checks. This artifact stops before those operations and
contains only the initial capture. No independent application defect was
established; those operations and the application remain unchanged. Corrected
native suffix replacement, downstream captures/lifecycle and all eight
X11/Weston × scale 1/2 × GC off/on rows require hosted receipts. Local driver
regressions do not establish current-head native acceptance.

### Integrated bridge failure at fd822ec9 (#664)

Original [job `141481394739`](https://github.com/40oleg/nona/actions/runs/46306018907/job/141481394739)
and its `gui-window-bridge` artifact `15333014175`
retain the environment and original 146/149 suite result. Local receipts remain
in `work/integrated-bridge-fd822ec9`. The font-work source declared `count`
alongside the wrapper's window count. Its single shared source now has an independent real-front-end
compile test, before platform execution; the native tests retain both files,
system font, all work counters, rollback stages and captured-pixel assertions.
The counter/fault thunks were also checked: their scalar calls forward the real
library arguments/results and the one-shot failure is consumed before rollback.

The authoritative stressed X11 driver returned 1 while its app was still alive
(`process_status: null`); cleanup reaped PID 3981 with -15. Ready was observed
at monotonic 294086 ms and Return observation failed at 340920 ms, 46834 ms
later. The original deadline was registered at Unix 1795992916050 ms; the failure
at 1795992963016 ms left approximately 33034 ms of its unchanged 80-second
budget. Forty-two real background redraws completed, normally about 178–185 ms
each. The snapshot, Unicode edit, checked toggle, physical click/activation,
entry focus, Tab traversal and Return keydown are retained; absence of a second
JS log does not establish absence of GTK activation.

The separate stressed service replay also returned 1 with a live app, later
reaped as -15 (PID 5046). Ready was 367381 ms, failure 417100 ms, and about
30158 ms remained before its app deadline. It completed 44 redraws and retained
4058 service records with zero drops. Return's native key-press reservation was
409453.194 ms; the same button's activation callback reserved event 4 at
409802.043 ms. Control ID 2/epoch 1 still had generation 1, was unmuted and
had a non-closing owner; reserve returned a non-null record and queue depth
rose from 6 to 7, below its 256-record capacity. The queue subsequently delivered Tab keydown at 410678.079 ms,
blur at 411809.736, button focus at 412945.711, Tab keyup at 414087.731,
Return keydown at 415208.680 and Return keyup at 416339.224. The activation
remained behind those records at cleanup. Native iterations in this replay
peaked at 4.382 ms; managed FIFO delivery gaps were approximately 1.13 seconds.

The replay and authoritative run agree on the failed observation, live process
and continued redraws. Only the replay exposes the activation reservation;
that evidence cannot be attributed to the uninstrumented process. It supports
a managed-throughput correction, not a GTK key-binding change.
[GTK 4.14.5's button implementation](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtkbutton.c#L737-L773)
uses a 250 ms GLib activation timer before `clicked`. Nona's capture handler
already invokes GTK and consumes Return/KP_Enter for buttons/toggles; Space
uses GTK default activation and entry keys propagate to GTK/IME. No JS key
simulation or second activation path is added.

The correction defers freezing copied native property bags until publication,
reuses the event-type table and skips empty job drains only where no linked
lifetime hook requires them. The tiny real-compiler regression reduced two
unpublished entry edits from 6630 to 108 forced collections, preserving empty
text, Unicode and frozen older snapshots. A mixed-poller key/job regression
uses a fixed test clock to exclude service-throttle timing from its work count;
it reduced forced collections from 2683 to 2496 and preserves independent callback
details, a job checkpoint, both pollers and FIFO order. The canonical native
drivers retain their real clocks. These CPU measurements
do not establish native desktop latency. The
unchanged production workload, child/redraw load and deadlines still require
full hosted X11/Wayland runs in both GC modes. The physical driver additionally
checks KP_Enter and a fresh keydown for each physical key. Return is rechecked
after the existing IME/redraw work; KP_Enter and Space are rechecked after the
existing first/second modal and after-folder progress, before another key or
close/reopen. These natural workload barriers keep a delayed GTK default
activation from satisfying the next key. The final total is checked again
after lifecycle completion; no timer or idle wait is added.

### Buffered FIFO and stationary pointer failures at 5b0dc435 (#664)

The [bridge job](https://github.com/40oleg/nona/actions/runs/46328738497/job/141553520787)
and artifact `15337939960` (`gui-window-bridge`)
retain the authoritative and separately instrumented failures. Saved excerpts
remain in `work/gtk-input-fifo-5b0dc435`; no historical outcome is replaced.
The ordinary X11 driver reached the first chooser and its progress checks, then
timed out in `xdotool mousemove --sync --window 2097156 171 31 click 1` while
revisiting the entry. Its previous entry click requested the same coordinates.
The saved successful clicks report a 400×340 XID at root origin (0, 0), screen 0;
they do not record the pointer at the failed command. A stationary pointer is
therefore an inference, not a measured cause of that canonical timeout.
[Older xdotool](https://github.com/jordansissel/xdotool/blob/v3.20160805.1/cmd_mousemove.c#L203-L209)
always waits for departure; the
[newer guard](https://github.com/jordansissel/xdotool/blob/14ca26a2c95035f9c635a6a11d075e8d7d0d6529/cmd_mousemove.c#L187-L229)
compares previous root coordinates/screen against unconverted window-relative
inputs. A stationary target at nonzero origin or a screen mismatch can enter a
wait for movement that the request will not produce.

Both drivers now use one absolute three-second deadline for the entire shared
move/verify/click helper, passing only its remaining budget to each subprocess.
They recheck XID geometry, PID, title and input focus before and after motion,
read the actual root position and screen, and move with explicit root device
coordinates only when necessary. On the isolated fixture-owned Xvfb display,
the Python-Xlib helper translates the original client `(0,0)` to its root before
motion, then queries the requested screen's root and follows the pointer through
mapped X children. Each subprocess uses at most 800 ms of that same deadline.
The target XID must occur on that live path, with unchanged native client geometry,
the requested client-local point, verified device point, screen and current focus before one physical XTest
click. `xdotool getmouselocation WINDOW` is a
[WM_STATE-derived client lookup](https://github.com/jordansissel/xdotool/blob/v3.20160805.1/xdo.c#L806-L855),
not the raw child returned by XQueryPointer. It is optional diagnostic information;
it does not decide whether the target is under the pointer. Failure tracebacks
retain the exact stage, expected window/screen/point, observed screen/point,
raw root/child XIDs and mapped path. No departure wait, target retry or synthetic window-directed click is
used. Their existing live accessibility validation and application input/focus
receipts remain required, and Weston uses its independent compositor-seat path.
Display-free regressions exercise deadlines, late replies, focus/ownership and
command failures. The separate [real GTK/XTest cases](../tests/fixtures/gui/xtest_click.py)
use actual xdotool commands, two X screens, nonzero origins, scales 1 and 2,
moving/stationary pointers, displaced targets, focus theft, overlapping foreign
windows, distinct windows and reopening; GtkGestureClick/button/focus observations
verify delivery or its absence. Their separately retained `gui-xtest-input`
artifact and all canonical results still require hosted execution.
Additional decorated Openbox cases retain the bare-window cases and require real
GTK delivery at both scales; see the
[faa2ae93 source and screenshot analysis](../tests/fixtures/gui/x11-openbox-faa2.md).

The later c0998c82 bridge job `141595233451`, artifact `15343321421`, failed
in both GC modes at the pre-click `WINDOW` equality, before clicking Enabled.
The independent 7a539ba7 native XTest job `141608094903` (run `46345417897`,
artifact `15344004889`) failed at the same equality on its first scale-1 case,
moving from another screen. Both had passed the coordinate/screen check; neither
logged the failing derived `WINDOW` or a raw XID. The focused receipts remain in
`work/gtk-xtest-owner-c0998c82`. These failures establish the fixture assertion
boundary, not which raw window was under the pointer or successful click delivery.

The stressed authoritative run instead missed delivery of the genuine empty
AT-SPI edit before composition. Its separate service replay reached Return but
failed that activation observation at monotonic 485005–493005 ms. Native FIFO
takes during that interval produced codes `13,9,8,7,10,9,10`, approximately
1.1 seconds apart. The button keydown/up and delayed activation were already
reserved; activation remained behind the older records at cleanup. The replay
retained 4003 records with zero drops, 35 dispatched GLib iterations totalling
23.4 ms and 7976.3 ms outside native polling during the witness. These are replay
measurements, not instrumentation of the canonical process. Like the earlier
fd822ec9 record, they establish a ready-event throughput problem that the
previous allocation reduction alone did not solve.

The bounded snapshot described above addresses the actual shared queue, across
all event types. A native CPU regression reserves nine real callback records
and registers a second poller that is always READY. Before the repair, the ninth
record followed eight full mixed turns; afterward it follows one, after the
first eight GUI callbacks. Both GC modes verify independent event objects,
unchanged FIFO, a real Promise and nextTick checkpoint per callback, child
progress after the batch and timer progress. This is deterministic work evidence;
it does not establish native desktop latency or a canonical bridge pass.

The independent [scale-2/GC desktop job](https://github.com/40oleg/nona/actions/runs/46328738407/job/141559278145)
and artifact `15338782266` (`gui-desktop-x11-2-on`)
retain a different failure: ready at about 54.4 seconds of process time and a
mapped native surface, then the first root GetAll exceeded its 800 ms cap after
a successful PID reply (802 ms total). No input or completed child stdout
callback had yet been observed. Batching ready input does not explain that gap.
PR #671 and the manual `service_diagnostic` workflow input run a separate
X11/scale-2/GC-on replay of the identical desktop source, with stdout callback,
StringDecoder, log append, layout/packet, native rendering and scheduler phases.
It retains the full 33-node snapshot, original query/observation caps, child load,
pixels and four chooser actions. Its separate `desktop-service-diagnostic`
directory contains source/image/schema/raw/decoded traces and can write only
`DIAGNOSTIC.json`, never a canonical `PASS.json`. All eight canonical rows and
the uninstrumented bridge remain required. No new hosted result is claimed;
remote dispatch/push was excluded from this local repair.

The `ee1b45f8` canonical X11 2× archive `15420198856` and separate service
diagnostic archive `15421650854` (job `142132165982`) both passed scroll and
timed out on resize 820×700 after eight seconds. In the diagnostic, resize
rendering began after 5.012 s and its scene after 5.033 s; teardown preceded
serialization. This does not establish late delivery or a permanently missing
event. X11 1× also observed real Return keydown without a committed U+1F408
input receipt before its deadline.

Only the optional desktop service diagnostic now keeps the same app alive after
either of those two event waits times out. The driver first writes the original
`failed` record to `discovery.jsonl`. It then passively reads `events.jsonl` for
at most one additional 12-second interval, shortened by enclosing budgets or app
exit. Reads advance through the file once in chunks of at most 4096 bytes,
retaining partial lines and split UTF-8 until a newline arrives. A line over
64 KiB ends collection with an error, bounding parsing and buffered data.
Both deadlines are checked after each read and parse; a result completed at
or after either deadline cannot count as an observed event.
It matches the owned PID and exact event fields (resize 820×700, or
`input` on `Service name` with text `gateway🐈`), with `seq` strictly greater
than the boundary captured before the original input. It sends no further input,
makes no GUI queries, pumps no GUI work and never retries the original predicate
or proceeds to another assertion.

A separate `post-failure-event` discovery receipt reports `status` as `event`,
`still-missing`, `app-exit` or `collection-error`. It retains `expected`,
`after_seq`, the complete matching `event` when present, `process_status`,
`failed_monotonic_ms`, `deadline_monotonic_ms`, the receipt's `monotonic_ms` and
`elapsed_ms` since the initial failure. These use the existing monotonic clock
for comparison with native phase records. The original observation ends at its
initial `failed` record; additional evidence cannot turn it into success or
extend its phase accounting. Collection, receipt, failure-callback, diagnostic
finalization and final artifact-write errors cannot replace the original
exception, including when a sink remains broken during teardown. Process cleanup
still runs, and even a failed `FAIL.txt` write preserves the original error.
The driver still fails and cannot write `PASS.json` or
reach its final `DIAGNOSTIC.json` on this path. Canonical rows do not collect
this evidence; their caps, application watchdog and outer launcher limits are
unchanged. Hosted timing and complete native acceptance remain required.

Run the focused display-free checks serially with
`python3 -m unittest discover -s tests/fixtures/gui -p test_desktop_service_trace.py`.
They cover late/missing events, sequence and owner matching, app exit, enclosing
budgets, collection failures, original phase boundaries and ordinary/canonical
observation behavior. Slow reads and parsing advance the test clock independently
of sleep. Teardown checks exercise `desktop.py`'s real `main`, owned-process and
failure-callback path with persistent discovery and artifact sink failures.
They execute no native application.

### Ordinary bridge acceptance and remaining deadline at 1409ea55 (#664)

[Run 46354897407, job 141636608993](https://github.com/40oleg/nona/actions/runs/46354897407/job/141636608993)
and its `gui-window-bridge` artifact `15348272299`
retain the production and separate service-diagnostic receipts in
`work/gtk-controls-progress-1409ea55`. The run's head is `1409ea55`; its actual
tested PR merge checkout is `a92674b8`, joining `118a95e1` and `1409ea55`.
The environment records Ubuntu 24.04.5, GTK 4.14.5, Node 26.9.0, X11/Xvfb,
scale 1. The job reports 168/169 tests passing with zero skips.

Both child/window cases passed. Ordinary production controls returned driver
status 0 after genuine Unicode editing, IME commit/cancellation during redraw,
pointer/focus and Return/KP_Enter/Space activation, all four chooser lifecycles,
modal/after-folder timer/Promise/stdout progress, reopen, parent disposal,
`disposed-events 0` and `normal exit`. The ordinary diagnostic replay also
returned 0. This establishes that ordinary native bridge outcome; the complete
desktop backend/scale/GC matrix remains separate.

Production forced-GC controls passed Unicode/IME, physical input and activation,
chooser 1 selection and chooser 2 cancellation, with modal and after-folder
progress. Its unchanged 80-second application timer then exited 91 while the
driver awaited chooser request 3; `choosing 3` was never logged. The driver
returned 1, about 104.4 seconds after launching the process. Application readiness
was logged at about 21.2 seconds of fixture time, including a 13.56-second spawn
call. Background text recordings during input took approximately 184–194 ms.
The separately instrumented stressed replay failed earlier in the complete
snapshot at `Properties.GetAll`; it does not replace the canonical failure.

Across the production stressed trace, 49 discovery observations recorded 711
query records and 29,445 ms. Thirty-three single-candidate successes took
17,692 ms. Of the successful unscoped main-window lookups, 27 repeated an already
found name/role. The controls driver now retains those exact object references
as optional hints. `find` tries a hint through the existing live validator,
including a fresh daemon PID, name, role, state, every Parent edge and final
root attachment, within the original observation budget. Focus still requires
the current focused state and application log. Pre-input validation remains
independent. A rejected hint is recorded with `source: previous-reference` and
its stale/error evidence, then normal discovery uses the same remaining budget.
Failed lookups discard their hint. Modal dialogs and scoped chooser controls
continue through normal discovery; clients without a WireNode hint do too.

A display-free replay of those 27 lookups against the complete captured native
tree reduced wire requests from 327 to 273: 27 repeated `Cache.GetItems` calls
and 27 redundant application PID requests were removed. The fresh candidate PID
checks and all name/role/state/Parent/attachment requests are unchanged, with
identical live identity/ancestry evidence and zero outstanding requests after
completion. This is deterministic request-count evidence, not a native latency
measurement or proof that the deadline now passes. The small driver regressions
also cover replacements, stale names/roles, defunct/detached/missing/cyclic
objects, changed PID/focus, late replies and post-lookup detachment before input.
No application/RPC/chooser deadline, workload or negative check was reduced.
The original receipts remain unchanged; the optimized canonical bridge and the
complete desktop matrix still require hosted execution.

### Desktop stdout retention work after 1409ea55 (#664)

The earlier [canonical X11/scale-2/forced-GC row](https://github.com/40oleg/nona/actions/runs/46345417897/job/141608095000)
and the independent [desktop service diagnostic](https://github.com/40oleg/nona/actions/runs/46354897514/job/141638542037)
both failed the initial snapshot's `GetState` at 801 ms, before input.
The independent original artifact `15349463764`
(`gui-desktop-x11-2-on-service-diagnostic`) in [run `46354897514`](https://github.com/40oleg/nona/actions/runs/46354897514)
records archive SHA-256
`f372165158916298c6c44252c8735c283533a8cf1bfac06b629d57780c53e4fa`.
Its environment identifies the actual tested merge source as `a92674b8`,
Ubuntu 24.04.5, GTK 4.14.5 and scale 2. The verified originals remain in
`work/desktop-stdout-service-1409`; this change does not overwrite them.

The independent trace retained 164 events with zero drops. During the request
at monotonic 189223–190024 ms, the last GUI service exited at +1.61 ms;
`timers.runReady` entered at +9 ms, child dispatch at +12 ms, the stdout
callback at +244 ms and StringDecoder at +246 ms (returning at +367 ms).
`appendLog` entered at +506 ms and had not returned at the last live capture
observation, +846 ms. There was no later GTK service. The unfinished append
span is censored: it neither identifies its current instruction nor assigns
the whole gap to decoding, retention or text rendering. This full-application
failure is separate from the smaller controls fixture's 80-second chooser
failure and the driver optimization in `a80557f0`.

The sample previously sliced each incoming line, called a retention helper,
pushed it, and shifted every line beyond 28. It now validates and counts every
line boundary first, locates at most 28 retained records backwards, splits only
that tail, and trims previous history once. It still rejects a line longer
than 4096 UTF-16 code units before CRLF removal, including discarded history.
The pending partial line remains capped at 4096; retained history remains 28
ordered lines. Split UTF-8, blank lines, CRLF and an unterminated final line
(including its literal trailing CR) keep their previous meanings. The child
read path already limits each delivery to 65536 bytes. Scanning remains linear
in that delivery; no deferred queue or additional pending work is introduced.

The deterministic regression runs the normal sample, decoder, layout and packet
writer with counters on actual log-string slices and history shifts. Only the
native boundary and clocks are substituted. It requires the real text recording
and exact retained output. Running the same regression against the original
artifact's `fixture.mjs` fails both operation bounds:

| Coalesced lines | Original log-string slices / shifts | Current slices / shifts |
| --------------- | ----------------------------------- | ----------------------- |
| 20              | 20 / 0                              | 2 / 0                   |
| 900             | 900 / 872                           | 2 / 0                   |

These are source-operation counts, not native allocation counts or GTK latency
measurements. The regression suite also checks discarded oversized lines,
incremental history/EOF, timer/Promise progress during disposal and normal exit;
a separate small real 10 Hz child supplies actual pipe output. All nine checks
pass serially. Both GC-mode desktop compiler checks and all four diagnostic
cross-link checks pass: source-origin selection still uniquely resolves the
real stdout, decoder, append, rendering and scheduler bodies and preserves
original stack-map bases.

Every completed delivery still makes the same real `logText.update`; growing
text can still rebuild layout/packets. No native callback, real child work, GC,
focus, coordinate or input assertion is removed. The eight-second observation,
800 ms RPC and 80-second application clocks remain unchanged. The original
failure is preserved; this reduction alone does not establish that its native
deadline now passes. Production bridge and all eight desktop rows, plus the
independent diagnostic replay, remain hosted validation requirements.

### Native desktop parent close after chooser three (#664)

The [ordinary X11 scale-2 job on a80557f0](https://github.com/40oleg/nona/actions/runs/46360255417/job/141653686951)
completed its 177-query native snapshot in 443 ms and passed input, Unicode
replacement, geometry, resize, scrolling, selection/cancellation and modal
progress through request three. Original artifact `15351002268`
(`gui-desktop-x11-2-off`) in [run `46360255417`](https://github.com/40oleg/nona/actions/runs/46360255417)
records Cancel followed by Alt+F4 on bare Xvfb: no close/reopen occurred through
tick 186 on the original session. Xvfb supplies an X server, not a window manager;
the driver now owns Openbox on its private display and uses `wmctrl -i -c` for
standard WM close of the verified original live parent.

The [ordinary Wayland scale-1 job on 77a3b4dd](https://github.com/40oleg/nona/actions/runs/46376938158/job/141726742234)
completed 217 accessibility queries in 444 ms, physical input/IME/Unicode, resize,
two chooser cases and the same-surface 1→2 transition (new frame 262 after 260).
During chooser three, Weston acknowledged the original-parent close request,
but no application close/reopen arrived: session 1 continued through tick 184.
[GTK modal windows prevent interaction with other application windows](https://docs.gtk.org/gtk4/method.Window.set_modal.html).
Its native delete-event dispatch respects the modal grab; public programmatic
`gtk_window_close` emits `close-request` directly.

Both desktop drivers therefore invoke the owned dialog's real Cancel action,
observe its null result and subsequent timer/Promise/stdout progress in the
original session, then observe the original mapped slot/session/surface again
before requesting native close. X11 retains its WM request and Wayland retains
the real Weston compositor request. `input.json` records `cancel-before-close`
and the observed boundaries. Both paths require an actual close event, a mapped
native lifetime in the next application session and renewed timer, Promise and
child stdout delivery before request four. A successful command or continued
work on the original session cannot satisfy these checks.

The separately compiled [native controls fixture](../tests/fixtures/gui/controls.mjs)
still exercises application-owned parent close/reopen with a pending chooser
and pending-chooser disposal. Request four in the full desktop still requires
modal progress before pending-parent disposal and null completion afterwards.
Focused display-free regressions cover the shared ordering on both backends and
reject the historical stuck-session trace. Native acceptance of this repair remains pending
for all eight hosted rows, including both GC modes; local checks do not establish
X11 or Wayland acceptance. The eight-second observation and 80-second application
budgets, GTK modality and native delivery are unchanged.

### Retained text packet preparation (#664)

The integrated `d758a0ea` evidence in `work/d758-desktop-input` separates the
ordinary production path from the service diagnostic. The uninstrumented forced-GC
X11 2× row completed all 177 snapshot queries in 1771 ms, delivered the physical
click and acknowledged application state, Return, Space, focus, End and stdout
redraw during preedit. Its next eight-second observation ended before U+1F408
composition commit was seen. The uninstrumented 1× row (`141808689932`) completed
177 queries in 2482 ms, focused and activated the button, but missed the application
state update. Neither observation establishes the Unicode failure's cause.

The separate diagnostic completed its snapshot in 2490 ms and received physical
pointer activation. Within its eight-second activation capture, a stdout repaint's
`managed.textScenePacket` ended at +2033 ms after 4586 ms total. Handler delivery
started at +4521 ms; the status-change packet started at +5561 ms and was still
active at the capture's +8027 ms end. That packet's total duration is unknown.
The public application state event remains after its label update. The actual IME
sequence and bounded driver deadlines are unchanged.

The retained writer now keeps a contiguous UTF-8 line payload with bounded spare
space, and copies retained line records together when line count changes. This
removes repeated tiny typed-copy preparation and avoids moving unrelated offsets
for updates within capacity. It uses independent candidate packets and the
[documented compaction and rollback guarantees](gui-elements.md#trees-and-transactions).

The focused regression executes the real desktop tree, packet writer and pinned
`binary-data.js` typed setter, substituting only OS edges, scheduling and native
intrinsic leaves. It interleaves 36 growing/stable log updates with status byte-width
changes, then six Unicode/empty/trailing-line growth/shrink cases with status
updates. Every recording's decoded operands agree with a fresh full render.
Against the previous `f7b908fd` writer, the identical 84-update workload gives:

| Measured work                                    |   Previous | Candidate |
| ------------------------------------------------ | ---------: | --------: |
| Executed renderer/application statements         |      45063 |     32707 |
| Executed statements inside selected typed setter |      27690 |      9750 |
| Typed copy calls / subarray views                | 1065 / 371 | 375 / 272 |
| Bytes passed to typed copies                     |     935928 |    952442 |
| 28 log line-growth updates, combined statements  |      39396 |     30409 |
| 8 stable-count log updates, combined statements  |      16224 |      3040 |
| 42 status updates, combined statements           |      12942 |      4874 |

Combined managed work falls from 72753 to 42457 (41.6%); copied bytes increase
1.8%. These are executed source counters, including the actual managed setter,
not IR instruction, allocation, GC or elapsed native measurements. Native leaves
are not assigned synthetic per-byte costs. The setter selects its same-type,
different-buffer `arrayBufferCopy` path; that private builtin validates bounds
and calls `rt.copyBytes`. Same-buffer `.set` takes managed element loops and is
not used for packet movement. Inspection of `rt.Uint32Array.construct` confirms
that a typed-source constructor instead enters `Array.from` and per-word
conversion, so packet cloning retains numeric allocation plus separate copying.

The [hosted compiled CPU probe](../tests/gui-desktop.test.ts) independently records
numeric, buffer-view and typed-source constructor costs, default-species
`ArrayBuffer.slice`, whole-packet `.set`, and short UTF-8 `.set` versus scalar
stores on initial and 28-line production packets. It reports elapsed milliseconds
and collection-epoch deltas separately, without asserting their relative order:
the native `Array.from` and conversion loops do not collect per word, so fewer
collections do not establish less synchronous work. Complete copy bytes, exact length
and independent storage are checked outside the measured intervals; the managed
differential tests above compare complete decoded renderings.
The slice comparison excludes construction of its result view. Production keeps
numeric allocation plus different-buffer `.set`: slice species may return oversized
storage or reuse another retained buffer, requiring additional ownership handling
before slicing could replace it.
The probe reuses the source/render application fixture from the stdout throughput
tests to capture the initial and 28-line packets. A fixed executable-directory
width preserves the hosted receipt's real asset strings and 9084/13132-byte shapes
without padding. Binary inputs beside the probe executable supply these opaque
arrays outside the timed intervals. The compiled process measures both sizes,
then status growth/stable and log same/new-line updates on one minimal retained
scene with the sample's text styling, fixed heights and scrolling log. Complete
hex receipts check zero initialization, view aliasing, independent copies, both
short writes, unchanged inputs and the decoded text after every retained update.
The source check uses a constant clock/counter to verify these same receipts;
only hosted Nona execution supplies timing and collection observations. This is
primitive/update measurement, not full-desktop startup or acceptance evidence.

On [`ba2a38e7`'s mandatory Linux job](https://github.com/40oleg/nona/actions/runs/46423283163/job/141863822838),
the ordinary row completed both sizes and all four updates. The forced row hit
the 60-second subprocess cap after reporting all seven first-size measurements:
7.51/7.07/6.92/58.25/109.55/108.90/139.55 ms in operation order, with
38/38/36/161/225/228/276 collections. No second size was printed; these receipts
do not attribute the deadline to any constructor. The separate full-demo setup
test took 53.38 seconds including compilation in that same job. Removing that
duplicated setup and the unmeasured second desktop render from the primitive
probe preserves one process and the original 60-second cap in each GC mode.
The full setup, cold 19/24-line callbacks and functional desktop coverage remain
separate and unchanged. Native completion of the revised probe remains pending.

`NONA_GUI_RENDER_SOURCE` selects a directory containing all four managed GUI
sources for identical before/after probes. Compiled costs and native deadline
acceptance remain unmeasured locally; no native test, driver change, pacing change
or deadline extension is part of this repair.

### Cold first stdout and first status repair

The small controls bridge on `f7b908fd` passed all 178 tests, zero skips,
including ordinary/forced controls, both diagnostics, all four chooser outcomes
and clean exit. This is distinct from the full desktop failure. Its independent
[full desktop trace](https://github.com/40oleg/nona/actions/runs/46417248805/job/141846120360)
contains 1286 events, zero drops, readiness at +58.456 s, a mapped X11 surface,
pixels and frame identity. Relative to the failed 800 ms rich-snapshot `GetAll`,
child dispatch entered at +11 ms, stdout at +231 ms, decoding ended at +349 ms
and `appendLog` began at +481 ms. Capture ended inside append, before the
retained-text update. This right-censored span establishes neither append's total
duration nor the identity of the next event.

The earlier independent `d758a0ea` trace committed **24 lines in its first child
burst**, at application +46.78 s, then delivered native activation with 24 lines
and no acknowledged first application status. Uninstrumented X11 1× likewise
first committed 24. X11 2× first committed 19, reached its first state about 3.8 s
later, then committed 95 and 59 new lines before subsequent actions. Wayland 2×
first committed 24, then 62, and missed the first status. Ordinary full desktop
acceptance had already passed on X11 and Wayland. The cold comparison therefore
uses fresh full scenes with first bursts of 19 and 24 records, the original
`activate()` transition to `Actions: 1 · gateway`, then respectively 95/59 and 62
new records. It performs no warmup update. The 35 one-line deliveries and 84
interleaved edits above remain separate workloads.

For combined pending plus decoded input of at most **4096 UTF-16 code units**,
the total length already proves the limit for every complete and partial line,
including discarded history. The sample now uses one builtin LF split (at most
4097 entries), removes the partial tail and retains at most 28 complete/final
records. Without CR it skips per-line CR checks too. Larger input uses the
existing validating search/count pass and splits only its bounded retained tail.
The maximum pipe read remains 65536 bytes. Fragmentation, CR counted before CRLF
removal, Unicode, consecutive/empty records, unterminated final CR, EOF and
post-disposal counts keep their original behavior. There is still one synchronous
text update per delivery with completed records and no changed producer/pacing.

The first short status can exceed its compact initial slot. Its growth now
appends an owned text/font span to an independent candidate and patches only
that command's pointers. Unused old bytes stay charged to the scene cap, and a
fresh compact render remains the fallback before rejecting a fitting edit.
Later log edits can relocate this live span by byte offset even though it no
longer follows command order. Large shrink, immutable earlier packets/metadata,
failed service/recording rollback, command and memory caps remain covered by
the [transaction tests](../tests/gui-render-service.test.ts).

The same source instrumentation as above separates decoding, framing, GUI paint
and the selected production managed typed setter. The measured source baseline
is `ba2a38e7`; native builtin internals, allocation, GC and GTK latency are not
represented by these statement counts. Every delivered scene, including the
very first status, matches **all effective command operands and strings** from
a fresh compact render. Application stdout/state order and exact line counts are
checked independently, as are prior snapshots and failed-status rollback.

| Cold sequence work (executed statements)            |      `ba2a38e7` |       Repair |
| --------------------------------------------------- | --------------: | -----------: |
| First 19-line framing                               |             129 |           15 |
| First 24-line framing                               |             159 |           15 |
| Before paint entry, 19 / 24 lines                   |       163 / 193 |      49 / 49 |
| First status after 19 lines, GUI + selected builtin |             959 |          158 |
| First status after 24 lines, GUI + selected builtin |             999 |          157 |
| First status typed copies                           |               8 |            2 |
| Later 95 / 59 / 62-line framing                     | 548 / 368 / 383 | 16 / 16 / 16 |
| Decoder per ordinary burst                          |              14 |           14 |

The whole first stdout callback falls from 1787 to 1673 combined statements for
19 lines, and from 2053 to 1909 for 24. First multiline paint still has real
per-line command construction; this repair does not claim to eliminate its
cost. A discarded same-buffer block-doubling trial increased selected builtin
work for the 19-line paint from 676 to 4966 statements: the pinned runtime
selects managed element loops for same-buffer copies. Production retains the
different-buffer copies. No compiler/runtime outside GUI changes.

#### Cold multiline copy boundaries (#664)

The later `19c640ee` diagnostic receipt in `work/cold-19c-service` contains
1483 events with zero drops. It reached ready in 56.651 seconds, a mapped X11
surface and drawn pixels. The first `managed.textScenePacket` began 90.96 ms
after appendLog entry. Its service-only entries reached +553 ms, followed by
the next at +1499 ms: 945.15 ms from native exit to the next entry, spanning
the live GetAll request's 800 ms cap. Attribution to the transition from LF
scanning to allocation/views/copy preparation is an inference from this trace,
not a measured boundary breakdown.

The writer now merges the header/prefix and kept records into one zero-shift
copy, and the remaining records and preceding strings into one copy with the
same relocation delta. The suffix remains separate. Direct byte-range views
use the private fixed buffers and validated spans, avoiding general subarray
species preparation. New records receive one raw template seed, then bounded
`copyWithin` replication before patching every line's y, text and font operands.
Kept records are not used as a replication block: their operands may differ.
Nona's linked native `copyWithin` calls `rt.moveBytes`; same-buffer `.set`
would select the managed element loops described above. Each replication move
is at most 4096 bytes and has an elapsed service checkpoint.

Checkpoints also surround candidate allocation, range-view construction, bulk
copies and the finite tail. They use the existing captured clock, 10 ms throttle
and service-only operation 12. GTK continues to own the old committed recording
while candidate bytes and metadata remain private; publication, ready-event
delivery, rollback, caps and native ownership retain their existing guarantees.

The source regression now executes the pinned production subarray/species
preparation as well as the typed setter. The following counts compare the same
cold callbacks with the `19c640ee` writer. They include service-check statements;
native allocation/view/copy/move internals and GC are **not** assigned costs.

| First burst lines | Total source statements, before → after | Typed setter calls | Species views | Longest modeled gap, before → after |
| ----------------: | --------------------------------------: | -----------------: | ------------: | ----------------------------------: |
|                19 |                             1945 → 1285 |             26 → 7 |         8 → 0 |                           544 → 222 |
|                24 |                             2182 → 1380 |             31 → 7 |         8 → 0 |                           422 → 207 |
|                28 |                             2371 → 1457 |             35 → 7 |         8 → 0 |                           446 → 215 |

The modeled gap uses a synthetic clock driven by both renderer and selected
builtin statements, and includes entry and the finite tail to native recording.
These are work units, **not milliseconds or measured native service intervals**.
Every effective operand/string matches fresh full rendering. Smaller and unequal
record counts, one-record growth, bounded replication beyond 32 records, absent
and present family/font strings, Unicode replacement/astral/combining characters,
empty/trailing lines, fractional line positions, old snapshots and late service
failure rollback are covered by the same focused source suite.

The existing desktop service diagnostic now timestamps `copySceneRange` and
`repeatSceneRecords`, native packet allocation, byte/DataView construction,
range copies and template moves without entering JS in the native recorder.
These markers distinguish preparation before the first copy from managed copy
preparation and native work. The existing hosted cold callback probe also covers
28 lines, without another historical-parser run for that case. Actual cold
GC-stress elapsed/collection costs and maximum native exit-to-entry intervals
are pending hosted receipts; no timing improvement or boundary attribution is
claimed from local source counts or compile/link checks. The real full desktop
matrix, production build, small GTK bridge, four real chooser outcomes, normal
exit, zero late events and all original snapshot/action/startup deadlines remain
required. Application input, producer pace and fixture behavior are unchanged.

Reproduce source checks with
`node --test --test-concurrency=1 tests/gui-render-service.test.ts tests/gui-throughput.test.ts`.
For the fail-first baseline extract the four managed GUI modules and actual
sample from `ba2a38e7`, then set `NONA_GUI_RENDER_SOURCE` to their directory and
`NONA_GUI_SAMPLE_SOURCE` to the sample file. Both cold bounds fail while scene
equivalence and order still pass. The elapsed-service model also reports the
first service opportunity separately; removing pre-paint work may move that
opportunity later within paint without implying a native service latency.

The [small hosted compiled shim](../tests/helpers/gui-cold-desktop.ts) runs the
actual sample's tree, decoder, parser, paint and first activation in a fresh
process for each 19/24-line case and each GC mode. It substitutes only OS child
and timer edges. It reports collection-epoch deltas and elapsed time separately
for decode, framing, paint, whole stdout and the first status. A second fresh
process runs the pinned `ba2a38e7` search parser for the builtin-split comparison;
the production application never imports that historical fixture. These are
actual compiled execution measurements **only when run hosted**, distinct from
the source operation counts above. Local validation compiles/links the sources
and diagnostic trace wrappers but executes no native binary. The existing real
child/GTK controls bridge, full X11/Wayland matrix, GC/platform rows and independent
desktop trace must run hosted with original workloads, deadlines and assertions.
No new native acceptance result is claimed.

#### Cold growth and repeated packed text after the scroll repair (#664)

Two independent forced-GC failures remain after successful snapshots: `4628c876`
X11 1× completed 177 queries in 1.911 s before missing the U+1F408 commit;
the pointer trace delivered Run service activation but missed its state receipt.
Its first multiline packet crossed the action from −2100 to +2947 ms.
The `ae81d50c` diagnostic recorded growing packets at 3367/3575 ms and warm
packets at 824–852 ms. During the failed composition window, completed stdout
callbacks took 1359/1358 ms, append calls 937/934 ms and packets 844/841 ms;
these inclusive costs overlap. GTK service remained active, but queued JS
callbacks cannot run inside a private synchronous text update. No incorrect
codepoint was observed; X11 2× committed the same Unicode and selected text.

Full serialization now indexes contiguous string-bearing command ranges.
Relocation skips structural commands and the edited range while preserving
offscreen text, image and control pointers. Cold growth normalizes kept font
pointers before template replication and writes existing little-endian x64
fields through owned, fixed, aligned typed views. Packed reuse fuses LF-to-NUL
conversion and offset repair, avoiding unchanged offset stores. Every LF is
still checked; equal byte length alone cannot establish a line layout. Count
changes fall back using the original encoding. Candidates remain private, with
unchanged guards, rollback, per-line drawing, fonts, FIFO and scroll semantics.

The [focused source tests](../tests/gui-render-service.test.ts) compare drawable
operands and geometry with fresh full rendering across the 900-line stdout
distribution, digit-width transitions, Unicode/surrogates, NUL rejection,
blank/trailing lines, moved separators, font variants and failed updates.
One-off complete-byte comparisons against post-scroll-fix `53791256` passed;
the historical source and baseline receipts remain on the public branch.
Executed source work (including selected typed-setter preparation) changed from
1285 to 753 for the first 19-line callback, 1451 to 965 for the next growth to
28 lines, and 421 to 330–358 for steady callbacks. These are **source work units,
not native latency or GC counts**; full serialization's extra indexing also has
a cost.

Verify source behavior with `node --test --test-concurrency=1 tests/gui-render-service.test.ts`.
Use the existing [desktop diagnostic](../tests/helpers/gui-service-trace.ts) for
actual compiled packet durations, callback spans and native service intervals;
it also records scalar-view construction. Hosted native latency measurements
and the original X11/Wayland × 1×/2× × ordinary/forced-GC matrix remain required,
including independent traces, the real 10 Hz child under application ownership,
timer/Promise progress, physical input/IME, eight-second receipts and the
preceding scroll repair.
The sample, driver, original CI caps and all native/hosted gates remain unchanged.

#### Genuine post-stdout scroll work (#664)

The owner-supplied verified failures recur after the original real Scroll log
activation, rather than an accessibility query failure:

- `19c640ee`, job `141891000034`, archive `15385945943`, SHA-256
  `54c75e0aa7c863c38cc2b6e3a0a7adf8450703db142bfef2b2b8f9209848c2d2`:
  177 live queries passed in 1.953 s, followed by physical Return/Space, real
  U+1F408 commit/cancellation and selected-suffix replacement. The verified
  XTest pointer path clicked Scroll log at window position `[216,834]`.
  Activation seq118 was at application +98.883 s with 573 child lines and
  17 timers/promises. The independent ready observation bounds activation to
  approximately 547380 monotonic ms, leaving at least 5.8 s in the original
  545208–553208 ms offset-observation interval. No AT-SPI errors were reported.
- `ae81d50c`, job `141940438655`, archive `15393363736`, SHA-256
  `b876ce4da3de734878903f509c7c07a86550e0604225411436c70be7560849e4`:
  all 177 queries passed in 1.589 s and the same editing/composition steps
  passed. Activation seq118 was at +101.595 s with 589 child lines. Ready at
  +39.966 s, independently observed at 131982 monotonic ms, bounds activation
  to at most 193611 ms within the original 191323–199323 ms wait. More than
  5.7 s remained, with zero intervening post-scroll receipts.

Neither receipt measures a particular layout/encoder/native function's duration.
The subsequent `4628c876` controls dispatch/text repair is preserved. Source
replays of `19c640ee`, `ae81d50c` and `4628c876` all execute the identical full
scroll path: 5829 application/renderer statements plus 5106 statements in the
pinned production typed setter, 194 setter calls and 41 UTF-8 encodings. Earlier
cold/warm text packet optimizations do not apply to `scrollY`.

The [source comparison](../tests/gui-render-service.test.ts) executes the actual
sample stdout callback through 589 lines, leaving its real 28-line retained tail,
then updates the entry/status with Unicode and calls the unchanged `scrollLog`.
Its independent reference forces a fresh full render. The measured full path
repeats 48 recursive intrinsic measurements, 36 color conversions (108 `parseInt`
calls, including each log line), and 41 encodings despite the packet-local
encoding map sharing fonts. Packet serialization and selected typed-setter
preparation dominate **source statement work**; this does not rank elapsed
native allocation, shaping, copying or forced-GC time. No cache or color/parser
change is justified separately by that evidence.

The writer now reuses the committed scene for the conservative text-leaf scroll
case specified in the [transaction contract](gui-elements.md#trees-and-transactions).
It copies the packet once and patches every affected leaf's complete paint range,
without remeasurement, encoding or control reconciliation. It retains exact
full-layout arithmetic rather than accumulating deltas. The new full renderer
also records the bounded reuse metadata, so its cost is reported separately:

| Same post-stdout scroll work     | Earlier full path | Current fresh full render | Retained scroll |
| -------------------------------- | ----------------: | ------------------------: | --------------: |
| Application/renderer statements  |              5829 |                      5960 |             292 |
| Selected typed-setter statements |              5106 |                      5106 |              26 |
| Typed setter calls               |               194 |                       194 |               1 |
| UTF-8 encodings                  |                41 |                        41 |               0 |
| Color component parses           |               108 |                       108 |               0 |
| Full layouts                     |                 1 |                         1 |               0 |

The combined modeled work falls from 10935 (earlier full) or 11066 (current
fresh full) to 318 statements, approximately 97%. The one bulk copy still copies
the whole retained packet (13964 bytes in this replay). Every line still reaches
the synchronous native recorder; no receipt is emitted before the real update.
A separate source delivery test drives the real sample guard through the event
dispatcher and observes activation before recording and the scroll receipt only
after publication. It substitutes the native boundary, not a physical click.
All native/full gates, real click and async workloads, offset 104, event order and
observation deadlines remain unchanged. These numbers establish source work
reduction only. Canonical X11 scale-2 forced-GC and the full hosted native matrix
still need passing receipts before the defect or #664 can be called resolved.

The release-integrated `3effa4bd` [X11 2× forced-GC service diagnostic](https://github.com/40oleg/nona/actions/runs/46517224856/job/142198054501),
artifact `15430306748` (`gui-desktop-x11-2-on-service-diagnostic`),
finally measures a complete physical resize after the original eight-second
failure: the same PID emits seq132 for 820×700 with 550 stdout lines, observed
at +9.405 s. Render spans +3.806–9.364 s, layout +3.822–7.240 s, and native
submission +9.194–9.198 s. Two separate child stdout/redraw callbacks precede it.
The 1.954 s after layout is additional measured production work, which earlier
mid-render traces could not bound. The canonical bridge on this commit passed
all 184 tests without skips, including all four real choosers in 62.12 s forced;
that does not pass the desktop resize. The [owned-packet/control repair](gui-elements.md#trees-and-transactions)
reduces source construction on the same inputs, preserving the real native
transaction, notifications, workload, fallbacks and original bounds. Hosted
before/after latency and the unchanged full desktop matrix remain required;
earlier failure receipts above remain evidence.

| Acceptance evidence                                                           | Current result                           |
| ----------------------------------------------------------------------------- | ---------------------------------------- |
| Ubuntu 24.04 X11/Xvfb, scales 1 and 2, both GC modes                          | Pending hosted receipts                  |
| Ubuntu 24.04 Wayland/headless Weston, scales 1 and 2, both GC modes           | Pending hosted receipts                  |
| Same live Wayland surface, scale 1 → 2, both GC modes                         | Pending hosted receipts                  |
| Identical-source merge-base/candidate dependency comparison and headless runs | Pending hosted receipts                  |
| Actual Ubuntu 20.04 stock-library outcome                                     | Pending; expected unsupported GTK stack  |
| VI Toolkit private checkout                                                   | Unavailable; Nona-owned fixture included |

The `537cca67` forced-GC diagnostic (artifact `15435435461`) eventually committed
the real Unicode input in the same process: seq 67, `gateway🐈`, at +9.957 s,
1.956 s after the original failed deadline, with 413 real child lines. Its
177-query initial snapshot and earlier keyboard actions succeeded. Native
iterations occupied only 88 ms inside the original wait. Across the observation,
two child deliveries occupied 3.287 s, including 2.740 s in the sample stdout
handler, 2.173 s in `appendLog` and 1.926 s in two steady text packets. These
nested intervals are not additive. Final managed input delivery took 1.368 s;
private control state took 15 ms. The diagnostic stopped before resize and
provides no negative timing evidence for the preceding geometry repair.

The current repair bypasses general typed-set preparation for the packet's
already owned byte ranges, and public reflection/descriptor construction when
freezing validated private property bags. All line searches, service checkpoints,
sample traces and dispatch ordering remain. Windows x64 ordinary-GC compiled
CPU probes, with GTK replaced, measured 38 → 16 allocations per complete packed
operation on both matching and shifted separator layouts. A line-count mismatch,
including the failed reuse and complete relocation, measured 198 → 176.
The exact sample input guard measured 431 → 46 allocations; snapshot publication
accounted for 418 → 33, while JSON serialization used two in both cases. Separate
GC-epoch runs collected zero times in those intervals. These are allocation
and CPU probes, not Linux GTK or physical-input latency results. The original
forced-GC desktop and full matrix deadlines remain hosted acceptance gates.

#### Packet and publication regression units

The [Linux check for `5ee576f6`](https://github.com/40oleg/nona/actions/runs/46544789962/job/142292622125)
failed two independent checks: `src/backend/x64/operations.ts` was 128,126 bytes
against its unchanged 127,598-byte allowance, and the packet regression applied
allocation-sized limits to GC epochs. Global-read emission now lives in the
focused `global-reads.ts` emitter; trusted module provenance is still established
in `codegen.ts`, while ordinary reads retain JS global lookup and cache semantics.

The packet CPU fixture flattens `gui-elements`, `gui-layout`, `gui-scene` and
`gui` on **both** hosts. `guiProbe` attaches `guiCopySceneBytes` directly to
`rt.arrayBufferCopy.fn.code`; `guiControlStat(96)` reads `rt.gcEpoch`, including
on Linux. It does not read an allocation counter. That hosted forced-GC run
recorded 2,559 epochs for `log-matched`, 2,533 for `log-shifted` and 10,010 for
the count mismatch. Its ordinary run recorded zero epochs. The
[earlier `537cca67` check](https://github.com/40oleg/nona/actions/runs/46530906718/job/142244401624)
recorded 10,329 epochs for its pre-existing `log-line-count` scenario. The extra
retained updates change the later scenario's starting state, so these two
mismatch counts are not a matched before/after measurement. All epoch and elapsed
observations remain separate from the allocation guard; both GC modes still run
hosted, with their full packet byte receipts.

The ordinary regression uses the existing resize probe's measurement pattern:
compile without forced GC, run the same executable with the test-only counter
reference targeting `rt.blocks`, then retarget that reference to `rt.gcEpoch`
and require **every measured interval** to have zero epochs. Sweep replaces
`rt.blocks` with `rt.markedBlocks`; a stressed live-block delta therefore cannot
count all allocations. An empty callback checks measurement overhead separately.
The fixture clock is fixed for this allocation comparison only, as in the resize
probe; it supplies no elapsed-time or physical-input evidence.

Windows x64 measurements on the six-update desktop packet fixture are allocated
blocks **per complete `element.update` operation**, including publication:

| Operation                                                       | Former `.set` path | Private copy | Bound |
| --------------------------------------------------------------- | -----------------: | -----------: | ----: |
| `log-matched`                                                   |                 47 |           25 |   <40 |
| `log-shifted`                                                   |                 47 |           25 |   <40 |
| `log-line-count`, including discarded reuse and full relocation |                181 |          159 |  <175 |

Each corresponding epoch interval is zero; the empty measurement allocates zero
blocks. The test-only old path restores exactly `packet.set(previous)` and
`raw.set(encoded, record.start)` in the retained branch. Each original numeric
bound passes the private copy and independently rejects the same operation with
that optimization disabled. All six resulting packets must also match the old
path byte for byte. These totals belong to this fixture, not the separate
38 → 16 and 198 → 176 workloads above. Source tests separately retain shifted LF
and Unicode offsets, count mismatch, fallback, rollback and snapshot/FIFO checks.

The contemporaneous publication `<80` check already measures **epochs** correctly:
the hosted Linux run recorded 36, so that check and the existing construction
`<4000` and native-edit `<400` epoch budgets remain unchanged. A separate ordinary
comparison on that same construction/edit/publication fixture measures 392 → 31
allocated blocks per snapshot publication, with zero epochs and zero empty-counter
overhead. Disabling the private freeze selects the existing public `Object.freeze`
fallback and fails a separate `<80` **allocated-block** guard. This is distinct
from the sample listener's 418 → 33 snapshot workload above.

Local compiled verification selects one exact ordinary test name (or an explicit
`GC false` / `GC stress false` variant), with concurrency 1. Shared-prefix selectors
can admit forced or native variants and are unsuitable for these local claims,
including during review. Additional source-only cases likewise use exact names.
This repair has Windows ordinary CPU evidence and Linux compile/attachment and
historical hosted evidence; new Linux allocation and forced-GC acceptance results
remain hosted gates. The earlier broad-controls reflow invocation is excluded
from these measurements. Physical deadlines, real loads, queue ordering and
stress settings are unchanged.

The `5ee576f6` [desktop run](https://github.com/40oleg/nona/actions/runs/46544790042)
passes the 187-test bridge, including real chooser and exit paths, but both
canonical X11 forced-GC scale rows and the independent diagnostic fail their
original resize wait. The [diagnostic](https://github.com/40oleg/nona/actions/runs/46544790042/job/142292585554)
(artifact `15438862703`, `gui-desktop-x11-2-on-service-diagnostic`)
contains 14,967 markers with no drops. The same PID 4715 emits resize seq128,
820×700 with 579 stdout lines, at +10.358 s after the physical trigger, beyond
the unchanged eight-second deadline. Managed render spans +4.655–10.310 s,
layout +4.675–9.281 s (4.605 s), and native submission +10.096–10.101 s.
Two earlier child deliveries take 1.154/1.159 s, including text packets of
0.636/0.634 s. These nested intervals are not additive. The post-layout gap is
about 0.815 s versus 1.954 s in the earlier capture; different jobs and workloads
prevent attributing a precise speedup.

The subsequent [geometry allocation repair](gui-elements.md#trees-and-transactions)
targets the complete existing reflow and bounds publication. Its exact ordinary
compiled Windows CPU replay, with GTK stubbed, reduces allocations from 353 to
161 with zero collections in either interval. All native draw/control operands
decode identically to fresh full rendering. It removes redundant indices,
publication copies, private iterators and numeric padding-key strings without
reusing old viewport geometry. Ordinary sub-millisecond timing does not establish
a GTK or forced-GC speedup. Real commands, scene commit before event delivery,
timer/Promise/stdout/input opportunities, fixture load, sizes, diagnostics,
watchdogs and original deadlines are unchanged. The recorded failures remain
failures; hosted forced-GC end-to-end headroom and the full matrix remain required.

The `15a4b378` [independent diagnostic](https://github.com/40oleg/nona/actions/runs/46555861213/job/142330822601)
(artifact `15443441681`, `gui-desktop-x11-2-on-service-diagnostic`)
still observes physical resize at +10.310 s with 585 lines and 4.551 s in layout;
the allocation reduction does not establish an elapsed improvement. An ignored
ordinary compiled diagnostic counts executed IR operation sites with collection
unchanged. Replaying that application's last two stdout callbacks reduces those
proxy counts from 2717/2732 to 1300/1315 using bounded native LF packing; complete
reflow stays at 16933. Complete activation falls from 918 to 554 with the existing
byte-copy primitive. A synthetic clock exercising every service opportunity
reproduces the saved `5ee576f6` packet workload's 2559 matched/2533 shifted epochs
as baseline operation-site counts; the repaired proxy counts are 590/590. The
count-mismatch proxy does not match the saved 10010 epochs and is not calibrated.
These are executed-work comparisons, not new GC measurements, elapsed timings or
physical-input acceptance. No new hosted receipt yet establishes resize headroom.
Related stubbed CPU comparisons supply identical absolute asset paths before
rendering, so POSIX temporary executable directories cannot change packet bytes;
relative asset resolution remains covered separately with the production writer.

At `0a6051da`, [run `46563588794`, job `142357020425`](https://github.com/40oleg/nona/actions/runs/46563588794/job/142357020425)
still fails canonical X11 1x forced-GC resize after the original 8000 ms;
artifact `15447461829` reports 177 completed accessibility queries and successful
Unicode, click and scroll. Separately, the local updated independent physical
trace in `work/resize-0a6051da/` is X11 2x, PID 4905, with 753 lines at resize.
Its driver observes resize seq156 at +11.963 s in the post-failure receipt;
managed render lasts 7.215 s, including 5.927 s in layout and about 7 ms in native
submission. This is a different workload and capture from `15a4b378` above.

The subsequent [geometry-plan repair](gui-elements.md#trees-and-transactions)
targets repeated sizing-rule interpretation and placement traversal. The bounded
ordinary compiled replay preserves the separate actual stdout deliveries through
585 lines, 28 retained log lines, Unicode input, 104-pixel scroll, all 19 elements
and 88 draw/control records. Complete resize work falls from 16933 to 11799
executed IR operation sites (30.3%); the two complete stdout callbacks remain
1300/1315 and activation remains 554. Counts include control reconciliation,
packet preparation and bounds publication, with ordinary collection intact.
The earlier coordinate-only experiment removed just 6.3% because it left sizing
and traversal intact. These are work proxies, not timing or deadline evidence.
Focused source and ordinary compiled tests compare fresh layout, every decoded
operand/string pointer target, previous snapshots, device bounds, clips and
control viewport hit rectangles after independent dimensions and mutations.
The new plan keeps original arithmetic grouping, serviced fallbacks and full
native submission; no input, workload, event or deadline changes. Hosted physical
forced-GC resize and the complete acceptance matrix remain unverified.

The label-repaint cost fixture failed before compilation in both GC modes at
`0a6051da` ([Linux job](https://github.com/40oleg/nona/actions/runs/46563588879/job/142356974985),
[GTK bridge job](https://github.com/40oleg/nona/actions/runs/46563588663/job/142356900467)):
its control still matched a removed scalar loop. The repaired control replaces
exactly the single-line encoded-label private copy with `raw.set(encoded, offset)`.
The source view, byte span and destination match; full-packet copying, multiline
and overflow paths remain identical. On `a6cd0811` with this fixture repair, the
ordinary compiled candidate and control both report zero collections, 12
recordings, zero GTK setters/reordering, the frozen prior snapshot, live entry
state and real Unicode. Lowered operations distinguish the candidate's private
copy from the control's general setter. These ordinary counts do not measure
forced-collection savings; the unchanged 10% minimum still requires hosted CI.
The separate real forced-GC chooser processes at `0a6051da` both reached the
80-second exit before chooser 4, while both ordinary processes completed. This
fixture repair does not resolve those native failures or change their deadlines.

The official geometry head `a6cd0811` subsequently passed real X11 2x forced-GC
resize in two independent runs, but neither published Settings within the unchanged
8 seconds after physical Ctrl+S. Canonical artifact `15449299707` records resize
at +6.692 s with 532 lines/PID 4870 and shortcut seq161 at 582 lines. Diagnostic
artifact `15449622434` records +7.820 s with 619 lines/PID 4765 and shortcut seq161
at 678 lines, with 14778 markers and zero drops. In its navigation capture,
managed full scene construction runs from +1.839 to +7.631 s; serialization starts
at +7.981 s before capture ends at +8.026 s, without completed scene submission.
This is full rendering, not geometry-only reflow. It establishes no post-capture
completion. Separately, canonical X11 1x forced-GC artifact `15450251580` has a
live PID 5158 at the 60-second readiness deadline, empty events and no screenshots
or application-ready event; neither crash nor precise cause is established.
The separate successful instrumented 2x startup takes 43.610 s, including
13.953 s in managed render, 5.145 s in full scene construction and 8.304 s in
serialization, versus 13 ms in native scene submission. Cross-run startup elapsed
times at earlier heads are not causal comparisons.

Authenticated current-head receipts in [run `46571245551`](https://github.com/40oleg/nona/actions/runs/46571245551)
confirm `208ebcc2` changes tests/docs only. Its canonical X11 2x forced-GC
artifact `15449464685` stops at resize: the last observed 820x700 surface still
has old 728-wide drawing/log bounds at 760 lines/PID 5092. Its independent diagnostic
artifact `15450664515` passes resize in 6.163 s, then misses Settings after shortcut
seq165 at 548 lines/PID 4682. That capture has 14350 markers, zero drops, full scene
construction +1.467..6.010 s and serialization entry +6.295 s, with no completed
scene submission before capture ends. The current canonical 1x forced-GC run
(`15451221416`) reaches startup and resize but also ends at Settings; this does
not erase the independent geometry-head startup failure. The geometry head's
separate real chooser acceptance passed all four sequences with normal exit in
all four processes. Those acceptances and all original workloads/deadlines remain
unchanged.

The next full-render repair shares immutable rules for unchanged nodes during
useful existing layout work, uses checked native copies for encoded payloads, and
constructs each text leaf's style once. A small ordinary compiled replay of the
actual `navigate("settings") -> page.setChildren` path retains the diagnostic's
separate stdout deliveries, Unicode edits, 104-pixel scroll, first resize at
619 lines, previous scene, controls and unchanged siblings before navigation at
678 lines, then returns to Services. On the same fixture:

| Complete CPU work (executed IR operation sites)   | Pre-plan `0a6051da` | Geometry/current product | Repair |
| ------------------------------------------------- | ------------------: | -----------------------: | -----: |
| Module initialization plus cold sample setup/open |              128122 |                   137004 | 131788 |
| First resize                                      |               16925 |                    11791 |  11791 |
| Switch to Settings                                |               28262 |                    35227 |  27957 |
| Return to Services                                |               41674 |                    50548 |  39816 |
| Steady activation                                 |                1412 |                     1412 |   1412 |
| Steady two-line stdout callback                   |                1315 |                     1315 |   1315 |

Thus complete cold work falls 3.8% and both switches fall about 21% against the
geometry product while preserving its resize improvement. Cold work remains 2.9%
above the pre-plan product: constructing geometry metadata still has a cost, and
these figures include it rather than moving it to the next deadline. On Settings,
layout/plan body work falls 15398->13557 and packet/asset/service body work
14985->9857; validation/ownership stays 1180 and control/commit wrapper work stays 1410. On Services those pairs are 23264->18367 and 20415->15074, with validation/
ownership 1567 and control/commit wrapper work 1683 unchanged. These module-body
attributions include bounds construction/publication and their service calls;
native copying/GTK commit have no managed IR sites and are not assigned timings.

A separate ordinary allocation replay checks complete decoded records, all 14
scalars, strings and public bounds against an independently freshly rebuilt scene
on both switches, structurally equal replacement and intrinsic/fractional
invalidation. All ten resulting packets/bounds also match the independent
geometry-head implementation. Sample setup/open uses 4009->3935 allocated blocks
and 547728->540336 allocated block bytes; Settings 1232->900 and 152096->120224;
Services 1707->1114 and 219104->160384. Measured intervals have zero collections,
so block/byte deltas are allocation work, not survivor counts under stress.
First resize remains 168 blocks/55952 bytes; steady activation remains 163 blocks.
The focused [ordinary compiled replay](../tests/helpers/gui-full-render.ts) and
[render regressions](../tests/gui-render-service.test.ts) also cover failed native
submission, partial construction/service failure, intervening resize and retry,
old packets/metadata/snapshots, clips and live control attachments. Rule reuse
avoids rebuilding per-node sizing/placement closures; lightweight later text
lines avoid repeated style/spread allocations. GC stress insertion and policy are
unchanged. These ordinary work proxies cannot establish a physical timing bound.
No forced executable or full/long/native GTK suite was run locally; fresh hosted
cold-open, page-switch and complete desktop acceptance remain required, with the
60-second ready-after-start requirement and every existing acceptance/deadline intact.

The independently captured `f21a6312` X11 2× forced-GC run still failed first
navigation: open took 42.850 s and resize 7.850 s. PID 4722 received Ctrl+S at
683 lines/sequence 161. Its 14850 markers have zero drops: child flush ended at
+0.538 s, keyboard dispatch began at +1.607 s, full managed scene construction
occupied +1.896..6.979 s (5.083 s), and serialization began at +7.334 s without
finishing before capture ended at +8.026 s. GTK dispatch totals 19 ms across
the witness. Canonical X11 2× resized in 7.775 s before missing Settings;
canonical 1× missed resize at 667 lines. Passing the hosted 188/188 bridge did
not establish desktop deadline acceptance.
[Instrumented job](https://github.com/40oleg/nona/actions/runs/46575968709/job/142398492482),
artifact `15452244882` (`gui-desktop-x11-2-on-service-diagnostic`);
[canonical 2× job](https://github.com/40oleg/nona/actions/runs/46575968709/job/142398492615),
artifact `15453661271` (`gui-desktop-x11-2-on`).

The structural repair reuses certified complete subtree draw spans and writes
new children directly into compact private records. It keeps at most the current
and one preceding committed scene per window. Previously unrendered Settings
children still receive full construction; returning to unchanged Services can
reuse its preceding committed span. The
[correctness contract](gui-elements.md#trees-and-transactions) specifies private
identity, geometry/clipping, pointer relocation, live control reconciliation,
asset checks, bounded storage, disposal and rollback.

An ordinary Windows compiled CPU replay uses the actual 26 stdout boundaries,
first resize at 625 lines, Unicode edits and 104-pixel scroll before navigation
at 683 lines. GTK is replaced with native doubles and the service clock is fixed;
these are work counters, never physical elapsed times. Independent native
snapshots of `rt.blocks`, `rt.liveBytes` and `rt.gcEpoch` surround layout,
control preparation, packet completion, native return and publication. A separate
ordinary instrumented build counts executed IR operations at those same points.
The old `f21a6312` bodies and repaired bodies use identical replay inputs:

| Complete transition  | Executed IR, before → repair | Allocated blocks, before → repair | Charged heap bytes, before → repair |
| -------------------- | ---------------------------: | --------------------------------: | ----------------------------------: |
| First resize         |                11865 → 11969 |                         168 → 167 |                       55952 → 55392 |
| First Settings visit |                27950 → 23100 |                         922 → 789 |                     122192 → 118384 |
| Return to Services   |                39809 → 24622 |                        1202 → 683 |                     168944 → 145392 |

Services→Settings→Services therefore removes 29.6% of complete IR work and
30.7% of allocations. For Settings, validation/scene preparation plus packet
construction falls 26090→21166 IR operations; Services falls 37523→22259.
These totals include subtree selection/validation, record/string copying,
relocation and fresh metadata. Settings preparation itself grows 15825→18436
while serialization falls 10265→2730; selecting a candidate by its serializer
alone would overstate the benefit. Control preparation/native return/publication
costs 1594→1667 IR operations on Settings and 1912→1988 on Services, with
24→23 and 28→27 allocations respectively. Stable attachment checks add CPU work;
live controls and epochs still settle in the ordinary full transaction.
The actual Cairo/GTK code has no managed IR sites; native-double work is not
assigned fictional GTK durations.

Initialization plus cold open and first resize totals 127440→124011 IR operations
(2.7% lower) in this fixed-asset-path probe; the measured cold render and resize
allocation intervals total 4800→4645 blocks. Every measured interval has zero
ordinary collections, making block/byte deltas allocation work rather than
post-collection survivor counts. The reduction comes from eliminating per-draw
command/offset objects and repeated encoding for copied spans; preparation still
allocates proof entries and current control metadata. The bounded additional
scene retains up to one extra 8 MiB packet and its metadata until replaced or
closed. The [compiled replay](../tests/helpers/gui-full-render.ts) compares the
complete scalar/string semantics, bounds, attachments and earlier immutable
snapshots with fresh construction after each action, then restores the candidate
so the oracle cannot warm the next transition. Structural, late-invalidation,
byte-cap and recording-failure checks are in
[the focused structural suite](../tests/gui-structural.test.ts).

A separate replay retaining the literal sample's relative asset paths and all
recorded timer/Promise increments measures module initialization plus cold open
at 131880→128285 IR operations, first resize at 11791→11902, and their total at
143671→140187 (2.4% lower). First Settings is 27957→23094 (17.4% lower), and
return to Services is 39816→24592 (38.2% lower). Relative asset resolution remains
ordinary required work; absolute-only scenes do not initialize `process` solely
to establish an unused asset base. These independent instrumented counts are
consistent with the segmented fixed-path probe, without equating their setup
and instrumentation overhead.

First resize has essentially unchanged work and slightly more IR. These results
demonstrate a material first-navigation improvement, not sufficient variable-runner
headroom or a cleared physical deadline. No forced executable, full/long suite or
native timing was run locally. Fresh hosted forced-GC readiness, resize and
Services→Settings→Services receipts remain required with unchanged workload,
stress policy, chooser, input driver, comparator and deadlines.

The next hosted run on product `b1149d6a` still failed first navigation. In
[canonical X11 2×](https://github.com/40oleg/nona/actions/runs/46583323188/job/142433195293),
artifact `15459798091`, resize completed in 6.913 s but Settings missed 8 s.
[The separate diagnostic job](https://github.com/40oleg/nona/actions/runs/46583323188/job/142433195246),
artifact `15460645001`, records startup 41.230 s, resize 7.761 s and Ctrl+S
consumed at sequence 161 with 675 stdout lines. Rendering began at +1.833 s;
managed scene construction occupied +1.900..7.755 s (5.855 s). The 101 native
iterations inside that phase total under 1 ms. Final packet work had not begun
when capture ended at +8.028 s; 14365 markers had zero drops. These observations
identify managed construction, without assigning a guessed post-capture event.

[Canonical Wayland 1×](https://github.com/40oleg/nona/actions/runs/46583323188/job/142433195241),
artifact `15460289072`, reached Settings in 7.915 s and confirmed the toggle in
3.615 s. The application's unchanged watchdog fired at +80.968 s after ready,
before any chooser-open receipt. [Wayland 2×](https://github.com/40oleg/nona/actions/runs/46583323188/job/142433195367),
artifact `15461750868`, missed Settings. Whole-lifetime headroom remains required.

The follow-up construction repair replaces eager recursive membership discovery
with private ancestor versions and lazy span lookup. A bounded numeric prefix
index handles retained text growth without a quadratic scan of overrides.
Private immutable bounds, span entries and small layout metadata are shared;
control staging stays fresh. Ordinary allocation attribution identified captured
bindings allocated on entry to the general sizing helper, including numeric
early returns. Numeric/fill sizing now creates only the bindings it needs.
Placement-rule construction had the same issue: fixed placement now captures
only its immutable coordinate array, while variable placement captures its own
rules. Against the retained version this removes 76 allocations and 158 IR
operations from first Settings, 47 allocations and 79 IR operations from the
return, and 188 allocations and 462 IR operations from cold construction.

The retained nonzero `fresh-b114` counters and the final replay use byte-identical
fixture tails (SHA-256 `7edb55e2d36ddb33665ca7d064b7221b9839bbb51c0ac70089d0168b47259373`)
and the same fixed asset paths. This existing replay navigates at **683 lines**;
it is not the 675-line physical diagnostic. No completed baseline was rerun.

| Ordinary interval | IR, b114 → follow-up | Scene/preparation IR | Allocated blocks, b114 → follow-up |
| ----------------- | -------------------: | -------------------: | ---------------------------------: |
| Cold construction |        90962 → 91673 |        85779 → 86490 |                        4478 → 4026 |
| First resize      |        11721 → 11765 |          8503 → 8547 |                          167 → 165 |
| First Settings    |        22778 → 20802 |        18229 → 16253 |                          789 → 571 |
| Return Services   |        23887 → 20062 |        16993 → 13168 |                          683 → 520 |

First Settings construction decreases 10.8% and its complete transaction 8.7%;
return construction decreases 22.5% and its transaction 16.0%. Settings scene
allocations fall 690→472; return scene allocations fall 569→406. Their charged
scene bytes fall 97072→74368 and 113744→91152 respectively. All four segmented
ordinary collection deltas are zero, so retained-graph pressure under forced collection
is still unmeasured. Cold IR grows 0.8% and resize IR 0.4%; lower allocation
counts do not establish a physical latency saving. Packet/control/native/
publication phase counts remain separately measured, including payload copies
and relocation. The existing checkpoints, clock, GTK work and deadlines stay
unchanged. A wide retained-text regression bounds index work; first-visit fresh
packet/asset/string, geometry, clip, scroll, control identity/epoch, detached edit,
multiple-window, failure/retry and disposal checks remain in the focused suites.
First-scene work is still 428 operations above the earlier 15825-operation
baseline on its separate replay; these results do not establish enough headroom.

The retained longer fresh-oracle replay's later intrinsic-text invalidation
triggered one ordinary collection. Its `rt.blocks` delta (`-36921`) measured live-block loss,
not allocation work. The desktop regression now instruments successful allocator
calls only in its CPU test executable, counting the raw allocator's fallback
once and leaving production accounting and collection unchanged. An exact native
check covers small, large and recycled raw allocations across collection. All
eleven complete intervals satisfy their allocation bounds; invalidation now
allocates 672 blocks against its unchanged 1200-block bound. All ten packet
receipts match the independent collection-counter run. First Settings and return
allocate 571 and 520 blocks against tightened 620 and existing 650-block bounds.
The earlier 647-allocation Settings construction fails the new bound. This final
ordinary replay records zero collections across all eleven intervals. The fixture, collector
thresholds and zero-collection checks for all eleven intervals remain unchanged. These
ordinary checks establish correctness and work bounds, not forced-GC latency.

### First Settings at the 674-line physical boundary

The `6ceeca56` X11 2× forced diagnostic (job `142679885332`) reached ready in
31.477 s, scroll in 3.399 s and resize in 7.054 s, then missed the unchanged
8 s Settings deadline. The shortcut reached managed code at 674 stdout lines.
Relative to the Settings wait, delivery began at +1.616 s, render at +1.909 s,
and scene construction ran from +1.982 to +7.559 s. That scene interval contains
17,282 collections taking 5.571 of its 5.577 s, about 322 µs per collection.
These are enclosing spans; they must not be added to their nested operations.

The [separate exact replay](../tests/helpers/gui-desktop-replay.ts) preserves
161 observations and 26 stdout callbacks from that diagnostic. It includes the
actual first subtree replacement, return, resize, subsequent stdout and cold
initialization. The previous 152-observation/24-callback replay remains a separate
calibration. Executed-function profiling finds ten scene visits on first Settings,
18 extent calls and ten `fullSceneSpan` calls. Visit's 642 exclusive statement
steps are part of its 5,435 inclusive steps; the two counts are not additive.
Command writing, geometry and span lookup still execute for this actual scene.

First visits now avoid entering closure factories for constant leaf/aggregate
sizes, keep fixed placement arrays directly, and give simple variable placement
only the captured inputs it needs. Only the exact default numeric constraints
and positive-zero padding share stateless sizing functions. Other constraints,
signed zero, intrinsic dimensions and generic container kinds keep their exact
arithmetic and independently valid rules. The cache lifetime remains the private
immutable plan. When replacement children have identical private sizing rules,
an unchanged parent may reuse its aggregate sizing rules. This comparison
distinguishes signed zero without calling a replaceable public comparator;
the replacement plan retains current children and rebuilds placement. Edits
still invalidate ancestor certificates, and failed candidates cannot mutate
old plans, frames or submitted packets.

The isolated ordinary allocator regression with private sizing-rule reuse measures
first Settings at 580→449 completed allocations and cold setup at 2396→2161.
Total runtime/module initialization through cold open falls from 9965 to 9790
allocations, excluding a transfer of work before the setup snapshot. The
[regression](../tests/gui-first-settings.test.ts) requires at most 450 first-Settings
allocations and retains the baseline cold/setup bounds.

A separate operation-boundary profile of the preceding layout revision records
20908→20808 executed IR operations and 21158→21054 possible forced collection
boundaries on first Settings. That revision, before private sizing-rule reuse,
recorded 470 first-Settings, 2178 cold-setup and 9795 startup allocations. These
IR/boundary counts have not been remeasured for the sizing-rule reuse revision.
The repair reduces collection and allocation work; these profiles do not establish
physical latency. The unchanged 683-line acceptance replay retains all effects
and fresh-layout oracles. On that preceding revision it recorded 542 invalidation
allocations, 461 first-Settings allocations, 462 return allocations and zero
collections across all eleven intervals on ordinary Windows.
Linux job `142679884863` previously collected once at invalidation on `6ceeca56`;
positive Linux proof remains pending, since collection phase timing can differ.

One explicit collection immediately before first-Settings scene construction
isolates the collector's work with counters read both immediately before and
after the call. On the same graph, the original tracer and direct property-chain
tracer each mark 8,712 blocks / 1,160,912 bytes. Dynamic assembler-operation counts
fall 1,778,899→1,440,348 (19.0%); general block lookups fall 12,105→7,684 (36.5%).
These units count executed assembler API operations, not elapsed time or CPU
instructions. Property metadata cannot be a weak key; its key and all tagged
fields still use the ordinary strong/ephemeron tracing. The narrower pointer
provenance and unchanged accounting are specified in
[runtime memory](runtime-memory.md) and [property tracing](object-model.md#property-tracing).
Startup-inclusive counters are not isolated collection measurements.
This CPU replay replaces the OS child/GTK edges; its root graph and operation
counts do not measure Linux's physical per-collection latency.

The subsequent whole-collection comparison uses the unchanged compiled capture
scaffolding against `8606473c`, which already contains the property-chain repair.
Its fresh baseline and candidate both retain 8,714 blocks / 1,161,040 bytes;
the saved 8,712 / 1,160,912 receipt above is not substituted for this baseline.
Immediately adjacent counters around one ordinary collection, including the
exact-header lookup, class selection and sweep helpers, measure
1,439,253→1,313,687 executed assembler API operations (8.7% fewer). General
lookups fall 7,682→3,821; 3,861 exact-payload lookups replace them. Pointer-mark
attempts, object/property/environment trace counts, survivor accounting and
weak-key wakes are unchanged. Sweep/preparation helper bodies, including
`classOf`, `largeUnmapPages`, `pageMapRemove` and `releaseLarge`, account for
3,325 operations on both sides. The last three contribute 89 of that subtotal.
Ordinary small-cell sweeping
remains lazy, with no `sweepClass` call in this sample. The collection's own body
is counted in the total, not in that helper subtotal. Address-hash probes can
vary between processes; these totals come from the expanded paired capture.
These counters exclude generated prologues/epilogues and host implementation
work; they are not CPU instruction or elapsed-time counts.

The initial lookup profile found single-probe hits, 87 interior references,
and strong page locality (98.6% simulated hits for 64 direct-mapped entries).
A bounded hint-table candidate nevertheless failed the timing control and was
discarded. The retained repair instead uses the exact Object/Symbol payload
guarantee in [runtime memory](runtime-memory.md), keeps general interior lookup,
and rejects common non-pointer tags early. A 64-call boundary sample costs
57→29 operations per exact small-cell lookup; null/static page-map misses remain
24 operations, with unchanged probing through collisions and tombstones.
Selecting Object/Symbol adds a three-operation tag test; miss-heavy tagged
workloads need not improve. No negative lookup or mutable metadata is cached.

Uninstrumented Windows timing uses two ten-collection sequences in one process
per sequence, with baseline/candidate order reversed in the second. Each sequence
discards its first two calls as warm-up and balances the remaining eight calls
in ABBA order. QPC brackets the complete `rt.collect`, including weak pruning,
large sweep and sweep preparation. Warm medians are 127.55→116.9 µs and
121.3→113.65 µs (8.4% and 6.3%); the pooled median is 124→115 µs (7.3%).
Ranges are 116.7–140.6 µs and 107.6–154.9 µs respectively. Every collection
within each process marks the same graph; the timing scaffold retains 8,714
blocks / 1,161,104 bytes. This bounded ordinary sample supports a shared
collector improvement, not a forced-sweep or physical desktop deadline result.

The [focused checks](../tests/gui-first-settings.test.ts) compare every compiled
scene/control receipt with an independent ordinary result, retain old submitted
packets, and compare survivor accounting with the original collector. Existing
rollback, Unicode, intrinsic/fractional, unknown-kind and root-replacement checks
remain in force. Actual 1×/2× X11 and Wayland acceptance, forced validation and
the exact Linux zero-collection gate remain hosted requirements. The canonical
Wayland Settings observations at 7.703/7.259 s ended at the watchdog before the
folder result; they do not establish complete desktop acceptance. Workload,
startup-to-second-dialog deadline, collection/service schedules and notification
ordering are unchanged.

### Executed scene work after `675eda1c`

The `675eda1c` diagnostic ([run 46695277748, job 142813593143](https://github.com/40oleg/nona/actions/runs/46695277748/job/142813593143))
still executes 7,799 collection epochs in resize scene construction and 10,378
through complete render. The scene spends 2.808 s in collection despite the
collector improvement. Correct 820×700 geometry at 704 stdout lines does not
establish navigation or whole-lifetime responsiveness.

The next repair reduces ordinary executed managed work, rather than allocation
alone. The existing compiled replay and IR instrumentation compare preserved
`675eda1c` modules with the candidate. The 704-line saved trace exercises reflow;
the separate calibrated 674-line replay exercises actual first Settings and its
return. Native GTK alone remains stubbed. Counts include complete event delivery
through publication, with separate scene/preparation, control, packet, native-call
and publication marks on both transitions.

| Ordinary interval                   | Executed IR before → after | Reduction |
| ----------------------------------- | -------------------------: | --------: |
| Cold construction                   |              57651 → 52236 |      9.4% |
| Complete first resize, both replays |                9232 → 8708 |      5.7% |
| Resize scene/preparation            |                6810 → 6286 |      7.7% |
| Complete first Settings             |              20734 → 18319 |     11.6% |
| Settings scene/preparation          |              16258 → 14028 |     13.7% |
| Settings control serialization      |                2713 → 2528 |      6.8% |
| Complete return to Services         |              19812 → 18289 |      7.7% |

Exclusive work still ranks the scene visitor first: reflow visit 4343→3888 IR,
normal Settings visit 5228→4697. In Settings scene/preparation, leaf-plan setup
falls 1112→643 and writer push 1077→482. Unused default-argument normalization,
repeated private kind/children/padding reads and repeated prefix resolution inside
certified spans account for the removed work. The reflow cursor now stays local
to each recursive visit. No native helper was introduced or expanded. Existing
native record/copy primitives retain their work; this reduction is not relocation
into a new native loop.

Resize packet preparation stays 1758 IR and publication 496; Settings packet
finalization stays 917 and publication 544. The calibrated replay's 26 stdout
deliveries stay at 42755 aggregate IR; subsequent status/stdout stay 563/1220.
These costs are included in their enclosing transitions, not added twice.
The independent ordinary compiled receipt comparison still preserves every numeric
record byte, string, frame, control property and epoch, and earlier submitted
packets remain unchanged.

All eleven existing allocation/zero-collection intervals pass with their original
bounds. Their completed allocation counts are unchanged except resize 149→148;
open remains 2140, Settings 440, return 442 and invalidation 519. The separate
674-line allocation regression remains at cold open 2161, total startup 9790
and first Settings 449. Thus the executed-work saving does not move preparation
to startup, stdout or a later observation. The strengthened wide-text metadata
check reduces prefix-resolver statement work 1959→1127 against fresh geometry.

This is partial progress below a roughly 20% reduction in dominant scene work.
It establishes neither forced-collection elapsed time nor desktop deadline or
whole-lifecycle acceptance. The unchanged full native checks, Linux allocation
gates and physical X11/Wayland matrix remain hosted requirements.

### Integrated controls failure and allocator attribution

The original [integrated `e5d9bcdf` bridge job](https://github.com/40oleg/nona/actions/runs/46619015864/job/142543517493),
artifact `15472168150`, passed 188/189 with zero skips. Both ordinary controls
processes completed all four chooser outcomes. Canonical forced-GC PID 4494
failed the **initial complete accessibility snapshot**, +2.374 s after readiness:
52 requests issued, `GetAll` timed out after 869 ms against its 800 ms limit,
and concurrent outstanding calls were cancelled. The application remained alive,
with first child data and its second completed redraw. The separate diagnostic
PID 4622 completed that tree, physical keyboard/IME/input and the third chooser
outcome. Its unchanged application watchdog exited 91 while the driver located
the fourth button, +81.371 s after readiness. Its 9,101 markers have zero drops.
These are different processes and different failure stages.

The [successful `b1149d6a` bridge job](https://github.com/40oleg/nona/actions/runs/46583322701/job/142423033016),
artifact `15456048510`, reached fourth progress at +60.28 s canonical and
+58.67 s diagnostic. Both jobs used the same Ubuntu image version, on different
runners. Integrated-head open/process/spawn phases show broad roughly 1.5× wall
differences; across 91 comparable bridge tests whose baseline duration was at
least 500 ms, the median duration ratio is 1.30. This does not establish an e5
code regression. After diagnostic readiness, the inclusive phase averages were:

| Phase                                      |   b114 |      e5 |
| ------------------------------------------ | -----: | ------: |
| `timers.pollNetwork`                       | 785 ms | 1220 ms |
| Child ready dispatch                       | 162 ms |  253 ms |
| Child polling                              |  67 ms |  100 ms |
| GUI polling                                |  69 ms |  112 ms |
| Real background callback, including redraw | 172 ms |  262 ms |

These spans overlap and must not be added. Native GLib iteration is short;
early `pollNetwork`/`runReady`, nonempty stdout delivery, GUI polling and real
background work all consume time. The original trace cannot distinguish their
managed operations from allocator/collector cost.

Short serial Windows x64 ordinary CPU probes compared the same five native
controls, retained seven-element tree, listener registrations and repeated real
`Background 1` through `Background 12` text inputs. GTK calls were doubled.
Both heads allocate 25 blocks for the first text update and 286 for updates
2–12; the empty measurement allocates zero. A separate short live-child probe
retained the complete controls fixture's timers, Promise jobs, chooser callbacks
and 80-second watchdog. Only its OS child command was adapted to a hidden host
Node process producing actual `tick\n` stdout every 50 ms, with a separate
260 ms probe stop. Environment inputs were identical. An explicit ordinary
collection **at readiness**, before timer dispatch, measured 10,952 marked blocks
and 1,463,952 charged bytes at b114 versus 10,986 and 1,470,192 at e5: +34 blocks,
+6,240 bytes (0.43%). This is a survivor census, not a difference of allocation
counts. Later child deliveries differed and are not a comparable input interval.
These probes neither reproduce Linux physical service nor explain its wall-time
ratio. A private relocation-helper split saved only three allocations per
redraw and added six persistent blocks; it was not adopted as a causal repair.

The [separate service diagnostic](../tests/helpers/gui-service-trace.ts) now
attributes real production work without changing the application. It brackets
lazy process initialization, Linux system polling/read, pipe readiness, `Buffer.from`, array map/sort,
readable queue/flow/scheduling, tick/Promise flushing, property validation, input
capture/delivery and retained text rendering. The unchanged full application
and controls fixtures still provide the live workload; no no-data surrogate
replaces their startup, bursts, input, modal ownership or four chooser lifecycle.

Each managed phase edge adds four scalar records named
`<phase>.cost.<enter|exit>.<metric>`. Their `arg`/`detail` fields are documented
in the separate `service-schema.json`'s `costs` object:

| Metric        | `arg`                                     | `detail`                                            |
| ------------- | ----------------------------------------- | --------------------------------------------------- |
| `allocations` | cumulative completed allocations          | cumulative charged bytes, including aligned headers |
| `collections` | GC epoch                                  | cumulative completed collection nanoseconds         |
| `survivors`   | last completed collection's marked blocks | its marked bytes                                    |
| `sweeps`      | cumulative lazy class sweep calls         | cumulative lazy class sweep nanoseconds             |

Subtract matching edges on the same process; use the narrower nested phases to
attribute work, never sum parent and child costs. Survivor fields describe the
**last completed collection**, not a fresh census at every edge. Collection and
sweep durations are inclusive native measurements. An unmatched entry remains
incomplete; no exit or missed reply is synthesized. The fixed 262,144-record
capture and overflow reporting remain in place. Additional records can fill the
capture sooner; inspect drops and treat its final boundary as censored. Allocations add scalar counters,
with no per-allocation timestamps or records. Only collection and lazy sweeping
get two native monotonic clock reads; snapshots invoke no JavaScript, allocation,
GTK service or collection. Native iteration/input markers receive no extra
cost records. Raw fallback is counted once, including recycled allocations.

Focused verification covers exact native allocation counts/charged bytes across
small/raw/large/recycled paths and ordinary collection, clock/sweep progress,
unchanged stack-map bases and direct/function-pointer wrappers for both linked
GC policies, and lossless decoding of incomplete cost phases. The existing
ordinary complete desktop replay still passes all eleven allocation bounds,
all eleven zero-collection assertions and all ten exact packet receipts.
No production repair is claimed: Linux allocator/phase attribution, the earliest
complete snapshot and sustained four-chooser acceptance still need hosted
evidence. No full, physical or forced-GC executable validation was run locally.
The canonical compiler/receipt, drivers, scenarios, timers, deadlines, per-RPC
limits, physical input/IME, completeness, ownership and GC policy are unchanged.

The hosted native receipts confirmed all four acceptance criteria for #664.

- [x] The documented command builds a Linux ELF that opens a native window, lays
      out text/image, accepts text, handles keyboard/pointer activation and updates
      a state label on Ubuntu.
- [x] The same example exercises scrolling, resize and custom drawing; deterministic
      Nona-owned fixtures check layout bounds, scale conversion and drawing.
- [x] Live-window evidence demonstrates timer/Promise/I/O progress, close/reopen,
      safe pending-event disposal and normal exit after remaining referenced work.
- [x] Native Wayland/X11 receipts record Ubuntu and scale; installation, supported
      backends/architecture, minimum libraries and headless behavior are documented,
      and a non-GUI binary preserves its dependency baseline.

The hosted Nona-owned service-console example passed the P1 input, folder
selection and cancellation, background progress and disposal checks.

### Scene interaction and accessibility receipts

Issue #695 adds an independent synthetic splitter/composite/status campaign to
each existing desktop matrix row. `tests/fixtures/gui/interaction.mjs` runs as a
production ELF, compiled separately with GC stress off/on. The private desktop
launcher invokes `drive-interaction.py` with the same XTest/Weston-seat transport
and coordinate conversion used by the existing drivers. Physical press, motion
outside the original splitter, release, hide/detach/close cancellation and
reacquisition are required. Native pointer, Enter, Space and Tab/Shift+Tab input
must produce exactly one activation or the expected native focus transition.

Live AT-SPI observations require full Unicode/multiline text, role/name, selected
and unselected states, no passive focus stops, one composite announcement and
removal after detach/disposal. Live `Component.GetExtents` queries must also
match 1×1 text allocations and the top/bottom clipped bounds of multiline labels
after scrolling, including a one-pixel remaining slice. Receipts retain raw
window extents, the content origin, logical expected/actual bounds and scale;
clipping must preserve full Unicode text and remove fully clipped peers.
The same queries must match the independent 10×10 bounds of a group and nested
listbox with overflowing 100×20 children, including the listbox's negative
parent-relative position. Check both containers and children after scene
replacement and the live scale transition too.
A deliberately failing composite image candidate
must retain the previous text/tree. All X11/Wayland × scale 1/2 × GC off/on rows
are required; both Wayland scale-1 rows also require a scale callback and another
completed, presented frame on the same surface after moving to scale 2, followed
by another physical drag, clipped-bounds check and text query.

The `interaction-<backend>-<scale>-<gc>` evidence directories retain
`environment.json` (revision, compiler GC mode, production image hash and fixture
hashes), raw application/driver logs, `input.json`, `interaction.json`,
`accessibility.json`, initial/updated tree snapshots and `PASS.json`/`FAIL.txt`.
A successful receipt proves only the recorded revision/image. Before the PR's
CI-triggering push, apply `full-ci` and `gc-stress`; after the hosted campaigns,
retain links to successful runs and their tested commit. Full check/compare and
physical desktops stay hosted; local checks use focused serial tests. Adding a
workflow or compiling a Linux ELF on another OS does not establish desktop
acceptance.

The interaction driver uses the shared bounded accessibility wait to dispatch
AT-SPI registration, cache and removal signals while observing physical input.
Offline driver regressions cover that dispatch as well as capture cancellation
and reject missing motion, missing release and foreign-process drag receipts.
X11 held-button actions share the existing verified root-coordinate transport:
stationary targets skip motion, and live pointer-path checks precede each button
press or release. They never wait for a stationary `xdotool mousemove --sync`.

## Multiline desktop acceptance (#692)

The public [multiline/output sample](../site/samples/gui-multiline.linux.mjs)
uses production `nona:gui` APIs for JSON/questions, selectable logs/SQL/diffs/cells,
Ctrl+Enter submission, batched append/head trimming, explicit follow-to-end and
Unicode clipboard writing. It has no assets or external runtime process:

```sh
node dist/cli.js build site/samples/gui-multiline.linux.mjs --target linux-x64 -o work/gui-multiline
./work/gui-multiline
```

`Ctrl+B`, `Ctrl+T`, `Ctrl+F` and `Ctrl+I` invoke batch append, trim, follow and
selection inspection while Output retains input focus. The same actions have
buttons. Capacity deliberately replaces both buffers with 65,535 BMP characters
and demonstrates atomic programmatic rejection. Logs/SQL/Diff/Cells deliberately
replace output and reset its caret/selection/viewport. Copy URL writes only a
synthetic `example.invalid` URL, including Cyrillic, Japanese and a supplementary
character. Keep the application open while pasting into another application;
[clipboard ownership and lifetime](gui-elements.md#clipboard-writing) apply.

Copy whole log writes the complete filtered data model in one call: exactly
1,500 synthetic lines and 151,500 UTF-16 units, including Cyrillic, supplementary
characters and line breaks. Only its first 40 lines are rendered. Copy empty
publishes an empty string; Copy boundary publishes 1,048,576 three-byte BMP
characters. Reject clipboard exercises one-unit-over, surrogate, NUL and type
rejections while preserving the previous provider. Close writer copies the full
log through a temporary window, then disposes that window while the main window
and normal GTK event loop remain alive.

The dedicated [desktop driver](../tests/fixtures/gui/multiline_desktop.py) reuses
`desktop.py`'s isolated Xvfb/Openbox or Weston display, D-Bus and process groups.
The existing entry/chooser/lifecycle workload remains independently required.
The new driver reads live PID-bound AT-SPI text, caret, selection, ancestry and
Component bounds through `desktop_accessibility.py`. GTK 4.14's
[`GtkAccessibleText` dispatcher](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspitext.c#L303)
returns `NotSupported` for character extents and does not handle point-to-offset
queries. The driver instead clicks at known points within the control's native
bounds and observes GTK's resulting caret. Different display rows within one
logical line prove wrapping; identical viewport points before/after an update
must hit the same retained text with offsets adjusted for front trimming.
Caret and selection retention are checked before these probes change selection.
Each hosted row records the peer's GTK version and a live Component capability
receipt in `capabilities.json`. On GTK 4.14 it also requires a real
`GetCharacterExtents` rejection with `NotSupported`; other errors fail, and the
unhandled `GetOffsetAtPoint` method is never called. This negative regression
does not replace or skip any acceptance scenario. The driver never sets Nona
text through accessibility. XTest and the existing private Weston 13 seat module
supply keyboard and pointer events; the module's `target` command chooses the
owned Nona or clipboard-peer window without changing the default entry target.

The [GTK peer](../tests/fixtures/gui/clipboard_peer.py) runs in a separate owned
process in the same session. Its clipboard provider supplies exact UTF-8 JSON
containing 8,000 UTF-16 units, Cyrillic, supplementary characters and newlines.
Physical Ctrl+V delivers it to Nona. Native keyboard/pointer selection spans
lines; copy/paste back into the peer is compared with actual accessible text.
The fixture checks navigation, word wrapping, scrolling, newline insertion,
Ctrl+Enter held through autorepeat, GTK Unicode composition commit/cancellation,
focus transitions and real sibling redraws during preedit. Output checks read-only
accessibility, representative copies, selection snapshots, batched append,
head trimming through retained/deleted selections, visible text-anchor retention,
explicit followEnd and native/programmatic capacity rejection.
For #700, the peer physically pastes and compares the entire independently
generated log, URL replacement, valid empty content, exact clipboard boundary,
preservation after rejection and the full log after writer closure. Every case
requires a fresh request-correlated remote text offer and a physical peer Ctrl+V.
The peer starts each paste with a nonempty witness, so missing/stale clipboard
data cannot masquerade as an empty offer. For the empty case it physically clears
that witness first, records the live empty buffer, then observes native Ctrl+V
and the still-empty result alongside the fresh empty offer: GTK 4.14's
[empty-paste path](https://github.com/GNOME/gtk/blob/4.14.5/gtk/gtktextbuffer.c#L3511-L3528)
does not replace selected content. Receipts retain complete observed text,
live process/control identity, input indices and the bounded rendering excerpt.

After the Ubuntu desktop dependencies in
[gui-desktop.yml](../.github/workflows/gui-desktop.yml) and `npm run build`:

```sh
mkdir -p work/gui-evidence
cc -Wall -Wextra -Werror -shared -fPIC tests/fixtures/gui/weston-input.c $(pkg-config --cflags --libs libweston-13 wayland-server) -o work/gui-evidence/weston-input.so
node tests/fixtures/gui/build-multiline.mjs work/gui-evidence/multiline-app off
python3 -B tests/fixtures/gui/multiline_desktop.py launch --backend x11 --scale 1 --binary work/gui-evidence/multiline-app/desktop --output work/gui-evidence/multiline-x11-1-off
python3 -B -m unittest discover -s tests/fixtures/gui -p test_desktop_multiline.py
```

Hosted CI runs all **X11/Wayland × scales 1/2 × GC off/on** rows, compiling the
same sample with explicit production compiler flags. The bridge workflow also
lists `gui-text.test.ts` and the sample/workflow regression explicitly, with
matching path filters. The desktop validation job runs comparison and sample
checks; normal PR CI supplies full compiler validation. Display-free rejection
tests and native CPU probes are useful local checks, not a desktop pass.

Each row retains `environment.json`, `compiler.json` beside its executable,
`image.json` with source hashes, actual application/peer stdout and stderr,
`accessibility.json`, `discovery.jsonl`, `observations.json`, `input.json`,
`cases.json`, screenshots, display/compositor logs, `driver-budget.json` and
`receipt.json`. Only successful launcher teardown can produce `PASS.json`;
failed observations preserve `FAIL.txt` and cannot certify a row. Admission
rejects missing scenarios, stale/foreign accessibility, wrong backend/scale,
unbound source/image/GC flags, incorrect external paste, repeated submission,
moved viewport anchors, missing captures and incomplete cleanup. The peer stays
in the owned driver's group so a deadline also cleans it up.

**Evidence status:** successful bridge/desktop run URLs and artifacts for this
revision are pending. This task prohibits pushing; GitHub Actions cannot execute
an unpushed local commit. After the harness pushes the final commit, retain the
run URLs, exact `head_sha` (including the merge commit for PR events), all eight
`gui-desktop-*` artifacts and `gui-window-bridge`/validation artifacts. Every
`image.json`/`PASS.json` must match that tested checkout. Older runs, display-free
checks and CPU probes do not establish physical acceptance. Do not mark #692's
hosted acceptance complete until all required evidence passes at that revision.
The same requirement applies independently to #700: foundation #701 runs and
mocked probes cannot certify whole-log acceptance. Record successful desktop and
bridge run URLs, the actual tested checkout SHA, PR head/merge mapping and matching
production image receipts in the implementation PR. All eight Ubuntu 24.04 rows
must pass; whole-log hosted results for this revision remain pending. The harness
must add `full-ci` and `gc-stress` before a CI-triggering push and verify the PR's
`enhancement`/`complex` labels and v0.38.0 shipping milestone. Full compiler checks,
comparison, documentation links and sample validation run on hosted runners.
