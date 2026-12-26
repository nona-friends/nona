# Native Ubuntu desktop

The experimental `nona:gui` module provides GTK windows and retained elements on
Ubuntu 24.04 x86-64 with GTK 4.14. Its executable uses the system graphics libraries
without a browser, DOM, WebView, Electron or Node.js. Stock Ubuntu 20.04 and 22.04
do not meet the supported library floor. Native acceptance receipts are pending.

The sample has a service list and scrolling stdout log, a settings page with a
toggle and system folder chooser, local image/font assets, custom drawing, native
text entry, focus navigation, shortcuts and application-state updates. A real
child writes stdout while timers and Promise continuations run. Finish demo
disposes the controls and lets remaining work drain; closing the window reopens it.

```sh
sudo apt-get install libgtk-4-1 libpangoft2-1.0-0 python3
npm ci
npm run build
mkdir -p work/gui-demo/gui-assets
node dist/cli.js build site/samples/gui.linux.mjs --target linux-x64 -o work/gui-demo/gui
cp site/samples/gui-assets/* work/gui-demo/gui-assets/
./work/gui-demo/gui
```

The child uses Python only for this demonstration. Distribute `gui-assets/` with
the ELF. The log retains the latest 28 complete logical lines, preserving UTF-8,
CRLF and whitespace across partial or coalesced pipe deliveries; EOF publishes
the final unterminated line. A producer line over 4096 UTF-16 code units fails
explicitly instead of accumulating unlimited pending data. The real child still
writes every 100 ms. Font setup is shared only within each candidate recording;
the next recording rechecks its assets. Scroll log changes the retained scroll offset;
wheel/touchpad input, draggable scrollbars and focused keyboard scrolling are also
available. See [viewport reporting and interaction rules](/reference/gui-elements#scroll-geometry-and-viewport-notifications)
and the wide-table/append-to-end sample in that reference. Ctrl+S switches pages, Ctrl+L scrolls and
Ctrl+R resizes. Tab/Shift+Tab and Enter/Space use GTK focus and activation.

See the shared [window, installation and lifecycle reference](/reference/gui),
[layout/control reference](/reference/gui-elements) and
[hosted native evidence requirements](/reference/gui#validation-and-acceptance-receipts).
Import/element construction does not initialize a display; `open()` throws when
libraries are installed but a usable display is absent. GUI library loading still
requires the system packages. Console ELF dependencies remain unchanged.

<<< ../../samples/gui.linux.mjs{js}

## Filtered media and model selection

Use `Window.chooseFile({filters})` to choose one local file asynchronously. Named filters accept basename patterns and MIME types; cancellation returns `null`. `cancelFile()` affects file selection only. Owner close/disposal cancels pending choice and restores focus only to a live invoker. GTK may use a desktop portal or its host chooser; presentation and filtering depend on that backend.

[API: limits, lifecycle and platform capabilities](/reference/gui#asynchronous-filtered-file-selection). Ubuntu 24.04 x64 / GTK 4.14; X11 / Wayland.

```sh
node dist/cli.js build site/samples/gui-media.linux.mjs --target linux-x64 -o work/gui-media
node dist/cli.js build site/samples/gui-model.linux.mjs --target linux-x64 -o work/gui-model
```

<<< ../../samples/gui-media.linux.mjs{js}

<<< ../../samples/gui-model.linux.mjs{js}

## Pango text layout

[Multilingual text sample](https://github.com/40oleg/nona/blob/main/site/samples/gui-text.linux.mjs): measured long labels, wrapped values and highlighted Unicode text. See the [text layout contract](../reference/gui-elements#text-measurement-and-layout).

## Composite buttons and accessible scene text

An image and label can share one native button, one accessible name and one Tab
stop. Pointer, Enter and Space activation update a passive status below it. The
status exposes its current full text through AT-SPI without taking focus.

<<< ../../samples/gui-composite.linux.mjs{js}

Scene `text` also supports `label`, `heading` and `option`; `image` supports
`img`, and layout containers support `group` and `listbox`. An `option` directly
inside a `listbox` accepts boolean `selected` metadata. Applications own selection
policy. Successful text, scroll, scale and subtree updates publish matching
accessibility; failed candidates retain the old tree, and detached peers disappear.
See the [role/state and interaction contract](/reference/gui-elements#scene-accessibility).

## Selection controls

The [dropdown/list API](/reference/gui-elements#dropdown-and-visible-list-selection)
uses stable IDs, preserves surviving selection/focus, and supports dependent
repository/branch choices. Build this Ubuntu 24.04 example with:

```sh
node dist/cli.js build site/samples/gui-selection.linux.mjs --target linux-x64 -o work/gui-selection
./work/gui-selection
```

<<< ../../samples/gui-selection.linux.mjs{js}

## Multiline input and selectable output

The separate sample uses one native `textview` buffer for editable JSON/questions
and another in read-only mode for selectable logs, SQL results, diffs and cell
values. Enter inserts a newline; the window's Ctrl+Enter shortcut submits once
while the textview owns focus, with GTK composition suppression. Batch append
and head trimming retain unaffected caret/selection/visible text; Follow end is
explicit. Copy URL writes a synthetic Unicode URL through GDK for another app.
Copy whole log copies all 1,500 filtered model lines (151,500 UTF-16 units) in
one call while showing only 40 lines. Clipboard capacity is independently
1,048,576 UTF-16 units / 3,145,728 UTF-8 bytes, excluding the terminator.

```sh
node dist/cli.js build site/samples/gui-multiline.linux.mjs --target linux-x64 -o work/gui-multiline
./work/gui-multiline
```

This sample needs no external assets or Python child. Ctrl+B appends a batch,
Ctrl+T trims ten old lines and appends, Ctrl+F follows the end and Ctrl+I reads
the current output selection. Capacity demonstrates the 65,535 UTF-16-unit
ceiling; it replaces both buffers. Copy empty, Copy boundary and Reject clipboard
exercise empty content, the independent clipboard limit and atomic preservation.
Close writer disposes a temporary writer while the main window services GTK.
External paste requires a running window/event loop
while the other application pastes. See the [API contract](/reference/gui-elements#multiline-textview)
and [eight-row hosted acceptance protocol](/reference/gui#multiline-desktop-acceptance-692).
Hosted acceptance for this revision remains pending.

<<< ../../samples/gui-multiline.linux.mjs{js}

## Virtual lists, logs and SQL tables

`VirtualList`, `createVirtualLog` and `createVirtualTable` attach only viewport
rows plus bounded focus/selection pins. Stable keys preserve logical identity
through reorder and refresh; Ctrl+Alt+arrows navigate rows and cells. The sample
has 99 three-action cards, 5000-record log bursts and wide selectable SQL values.
See the [public interfaces, limits and hosted validation status](/reference/gui-virtual).

<<< ../../samples/gui-virtual.linux.mjs{js}

## Styled native controls

Use Tab and Shift+Tab to move focus, then Space or Enter to save. Compare the
styled button with the system button below it. Ctrl+R restores the theme and
Ctrl+G prints native bounds. Click the orange badge twice. The first click
turns it yellow and the second reaches Details beneath it.

Check `capabilities.controlAppearance` before supplying `appearance`. Each
property resolves from direct fields through normal, checked, focus, hover,
pressed and disabled. `appearance: null` restores GTK styling.
`capabilities.sceneStacking` enables the optional `stacking: "scene"` order.
By default native controls sit above drawings. See the
[field reference](/reference/gui-elements#native-control-appearance) and
[backend support](/reference/gui#control-appearance-and-backend-support).

```sh
node dist/cli.js build site/samples/gui-appearance.linux.mjs --target linux-x64 -o work/gui-appearance
./work/gui-appearance
```

<<< ../../samples/gui-appearance.linux.mjs{js}
