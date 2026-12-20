# Native Ubuntu desktop

`nona:gui` provides experimental native GTK windows, retained layout/drawing, buttons, text entry, toggles, focus/shortcuts and asynchronous system folder selection on Ubuntu 24.04 x64 with GTK 4.14. See the shared English [API and installation contract](/reference/gui), [retained API](/reference/gui-elements) and [two-screen example](/examples/gui). Hosted X11/Wayland receipts at scales 1/2 and a live scale change remain pending; stock Ubuntu 20.04 dependencies are unsupported.

The shared English [example and exact ELF build command](/examples/gui) is the maintained source for this experimental API. Distribute the local `gui-assets/` directory beside the executable. The sample covers service/log and settings screens while a real child writes stdout. Native acceptance remains open until the hosted artifacts pass.
The log retains the latest 28 logical lines across partial/coalesced UTF-8 pipe reads; the real child still writes at 10Hz. Font setup is shared within each recording, with assets rechecked on the next update. See the maintained English example for the bounded producer-line contract.

## মিডিয়া ও মডেল ফাইল নির্বাচন

`Window.chooseFile({filters})` অসিঙ্ক্রোনাসভাবে একটি স্থানীয় ফাইল নির্বাচন করে। নামযুক্ত ফিল্টার ফাইলনামের প্যাটার্ন ও MIME ধরন গ্রহণ করে; বাতিল করলে `null` ফেরত আসে। `cancelFile()` শুধু ফাইল নির্বাচন বাতিল করে। উইন্ডো বন্ধ হলে নির্বাচন বাতিল হয়; ফোকাস শুধু সক্রিয় নিয়ন্ত্রণে ফিরে যায়। GTK ডেস্কটপ পোর্টাল বা নিজস্ব নির্বাচক ব্যবহার করতে পারে; প্রদর্শন ও ফিল্টার সমর্থন সিস্টেমের ওপর নির্ভর করে।

[API: limits, lifecycle and platform capabilities](/reference/gui#asynchronous-filtered-file-selection). Ubuntu 24.04 x64 / GTK 4.14; X11 / Wayland.

```sh
node dist/cli.js build site/samples/gui-media.linux.mjs --target linux-x64 -o work/gui-media
node dist/cli.js build site/samples/gui-model.linux.mjs --target linux-x64 -o work/gui-model
```

<<< ../../../samples/gui-media.linux.mjs{js}

<<< ../../../samples/gui-model.linux.mjs{js}

## Pango text layout

[Multilingual text sample](https://github.com/40oleg/nona/blob/main/site/samples/gui-text.linux.mjs): measured long labels, wrapped values and highlighted Unicode text. See the [text layout contract](../../reference/gui-elements#text-measurement-and-layout).

ছবি ও লেবেলসহ বোতামটি Tab ক্রমে একটি স্থান রাখে। নিষ্ক্রিয় লেখা, সমর্থিত ভূমিকা, নাম ও নির্বাচিত অবস্থা AT-SPI-তে দৃশ্যের সঙ্গে প্রকাশিত হয়; বিচ্ছিন্ন উপাদান সুলভতার গাছ থেকে সরে যায়। [উদাহরণ ও সুলভতার চুক্তি](/examples/gui#composite-buttons-and-accessible-scene-text) দেখুন।

Scroll containers support two-axis wheel/touchpad input, draggable scrollbars, focused keyboard scrolling and [viewport notifications](/reference/gui-elements#scroll-geometry-and-viewport-notifications). The shared reference includes a wide-table and append-to-end sample; hosted interaction receipts remain pending.

## Selection controls

The [dropdown/list API](/reference/gui-elements#dropdown-and-visible-list-selection)
uses stable IDs, preserves surviving selection/focus, and supports dependent
repository/branch choices. Build this Ubuntu 24.04 example with:

```sh
node dist/cli.js build site/samples/gui-selection.linux.mjs --target linux-x64 -o work/gui-selection
./work/gui-selection
```

<<< ../../../samples/gui-selection.linux.mjs{js}

## Multiline input and selectable output

The maintained English [multiline example and build command](/examples/gui#multiline-input-and-selectable-output)
cover editable JSON/questions, read-only selectable logs/SQL/diffs/cell values,
Ctrl+Enter submission, batched append/head trimming, explicit followEnd and
Unicode clipboard writing. Copy whole log writes all 1,500 filtered model lines
(151,500 UTF-16 units) while rendering 40 lines. Clipboard capacity is separately
1,048,576 UTF-16 units / 3,145,728 UTF-8 payload bytes; empty writes and atomic
rejection preserve the documented provider/event-loop lifetime. The sample is `site/samples/gui-multiline.linux.mjs`;
it needs no external assets or Python child. See the shared [API contract](/reference/gui-elements#multiline-textview)
and [X11/Wayland acceptance protocol](/reference/gui#multiline-desktop-acceptance-692).
Hosted acceptance for the final revision remains pending.

See the [virtual list, log and SQL table interfaces](/reference/gui-virtual) and [99-card runnable sample](https://github.com/40oleg/nona/blob/main/site/samples/gui-virtual.linux.mjs) for bounded rows, stable focus/selection and navigation (#699).

## নেটিভ কন্ট্রোলের শৈলী

`capabilities.controlAppearance` থাকলে প্রতিটি অবস্থার শৈলী নির্ধারণ করুন। `appearance: null` GTK থিম ফিরিয়ে আনে। `capabilities.sceneStacking` থাকলে `stacking: "scene"` দিয়ে বোতামের ওপর আঁকা যায়। কমলা চিহ্নে দুবার ক্লিক করুন। দ্বিতীয় ক্লিকে Details বোতামটি সক্রিয় হয়।

[অবস্থার অগ্রাধিকার](/reference/gui-elements#native-control-appearance) · [সমর্থিত প্ল্যাটফর্ম](/reference/gui#control-appearance-and-backend-support)

```sh
node dist/cli.js build site/samples/gui-appearance.linux.mjs --target linux-x64 -o work/gui-appearance
./work/gui-appearance
```

<<< ../../../samples/gui-appearance.linux.mjs{js}
