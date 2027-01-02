# Native Ubuntu desktop

`nona:gui` provides experimental native GTK windows, retained layout/drawing, buttons, text entry, toggles, focus/shortcuts and asynchronous system folder selection on Ubuntu 24.04 x64 with GTK 4.14. See the shared English [API and installation contract](/reference/gui), [retained API](/reference/gui-elements) and [two-screen example](/examples/gui). Hosted X11/Wayland receipts at scales 1/2 and a live scale change remain pending; stock Ubuntu 20.04 dependencies are unsupported.

The shared English [example and exact ELF build command](/examples/gui) is the maintained source for this experimental API. Distribute the local `gui-assets/` directory beside the executable. The sample covers service/log and settings screens while a real child writes stdout. Native acceptance remains open until the hosted artifacts pass.
The log retains the latest 28 logical lines across partial/coalesced UTF-8 pipe reads; the real child still writes at 10Hz. Font setup is shared within each recording, with assets rechecked on the next update. See the maintained English example for the bounded producer-line contract.

## मीडिया और मॉडल फ़ाइल चयन

`Window.chooseFile({filters})` एक स्थानीय फ़ाइल को असिंक्रोनस रूप से चुनता है। नाम वाले फ़िल्टर फ़ाइलनाम पैटर्न और MIME प्रकार स्वीकार करते हैं; रद्द करने पर `null` मिलता है। `cancelFile()` केवल फ़ाइल चयन रद्द करता है। विंडो बंद होने पर चयन रद्द होता है; फ़ोकस केवल सक्रिय नियंत्रण पर लौटता है। GTK डेस्कटॉप पोर्टल या अपना चयनकर्ता उपयोग कर सकता है; रूप और फ़िल्टर समर्थन सिस्टम पर निर्भर हैं।

[API: limits, lifecycle and platform capabilities](/reference/gui#asynchronous-filtered-file-selection). Ubuntu 24.04 x64 / GTK 4.14; X11 / Wayland.

```sh
node dist/cli.js build site/samples/gui-media.linux.mjs --target linux-x64 -o work/gui-media
node dist/cli.js build site/samples/gui-model.linux.mjs --target linux-x64 -o work/gui-model
```

<<< ../../../samples/gui-media.linux.mjs{js}

<<< ../../../samples/gui-model.linux.mjs{js}

## Pango text layout

[Multilingual text sample](https://github.com/40oleg/nona/blob/main/site/samples/gui-text.linux.mjs): measured long labels, wrapped values and highlighted Unicode text. See the [text layout contract](../../reference/gui-elements#text-measurement-and-layout).

चित्र और लेबल वाला बटन Tab क्रम में एक ही स्थान रखता है। निष्क्रिय पाठ, समर्थित भूमिकाएँ, नाम और चयन स्थिति AT-SPI में दृश्य के साथ प्रकाशित होते हैं; अलग किए गए तत्व सुलभता वृक्ष से हट जाते हैं। [उदाहरण और सुलभता अनुबंध](/examples/gui#composite-buttons-and-accessible-scene-text) देखें।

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

## नेटिव कंट्रोल की शैली

`capabilities.controlAppearance` उपलब्ध हो तो हर स्थिति की शैली चुनें। `appearance: null` से GTK की थीम वापस आती है। `capabilities.sceneStacking` उपलब्ध हो तो `stacking: "scene"` से बटन के ऊपर चित्र बना सकते हैं। नारंगी निशान पर दो बार क्लिक करें। दूसरा क्लिक Details बटन तक पहुँचता है।

[स्थितियों की प्राथमिकता](/reference/gui-elements#native-control-appearance) · [प्लैटफ़ॉर्म समर्थन](/reference/gui#control-appearance-and-backend-support)

```sh
node dist/cli.js build site/samples/gui-appearance.linux.mjs --target linux-x64 -o work/gui-appearance
./work/gui-appearance
```

<<< ../../../samples/gui-appearance.linux.mjs{js}
