// Private retained state: public snapshots cannot bypass validation/ownership.
const elementState = new WeakMap();
// Only for locally constructed snapshots, including dense padding literals.
// Never pass a caller's object or proxy to this native freeze primitive.
export const freezeProperties =
    typeof __nonaGuiFreeze === "function" ? __nonaGuiFreeze : Object.freeze;
let nextElementId = 1;
const kinds = [
    "row",
    "column",
    "stack",
    "text",
    "image",
    "drawing",
    "button",
    "entry",
    "toggle",
    "dropdown",
    "list",
    "textview",
    "password",
];
const controlRoles = {
    button: "button",
    entry: "textbox",
    toggle: "checkbox",
    dropdown: "combobox",
    list: "listbox",
    textview: "textbox",
    password: "password",
};
// Concrete GtkAccessibleRole values supported by the passive scene bridge.
const sceneRoles = {
    label: 22,
    heading: 19,
    status: 61,
    img: 20,
    group: 18,
    listbox: 27,
    option: 42,
    // Native controls expose their own GTK accessible peers.
    button: 0,
    textbox: 0,
    checkbox: 0,
    password: 0,
};
export function sceneRole(role) {
    return sceneRoles[role || "label"];
}
export const advancedTextLayout = 1,
    selectionControlsLayout = 2,
    styledControlsLayout = 4;
export function selectionKind(kind) {
    return kind === "dropdown" || kind === "list";
}
export function selectionOrdinal(props) {
    return props.items.findIndex((item) => item.id === props.selectedId) + 1;
}
// The private UTF-8 wire format reserves these two separators. IDs and labels
// are Unicode scalar strings, so distinct IDs cannot collapse during encoding.
function selectionString(value, limit) {
    string(value);
    let bytes = 0;
    for (let i = 0; i < value.length; i++) {
        const c = value.charCodeAt(i);
        if (c === 30 || c === 31)
            throw new TypeError("Invalid GUI selection separator");
        if (c >= 0xd800 && c <= 0xdbff) {
            const low = value.charCodeAt(++i);
            if (!(low >= 0xdc00 && low <= 0xdfff))
                throw new TypeError("Invalid GUI selection Unicode");
            bytes += 4;
        } else {
            if (c >= 0xdc00 && c <= 0xdfff)
                throw new TypeError("Invalid GUI selection Unicode");
            bytes += c < 128 ? 1 : c < 2048 ? 2 : 3;
        }
    }
    if (bytes > limit)
        throw new RangeError("GUI selection string exceeds UTF-8 limit");
    return value;
}
function selectionItems(items) {
    if (!Array.isArray(items))
        throw new TypeError("Expected GUI choices array");
    const length = items.length;
    if (!Number.isInteger(length) || length < 0 || length > 256)
        throw new RangeError("Expected at most 256 GUI choices");
    const copy = [],
        ids = new Set();
    // Capture the indexed array extent before getters can grow it. Custom
    // iterators cannot bypass the bound or run an unbounded copy loop.
    for (let i = 0; i < length; i++) {
        const item = items[i];
        if (!item || typeof item !== "object")
            throw new TypeError("Expected GUI choice");
        const id = selectionString(item.id, 255),
            label = selectionString(item.label, 1024);
        if (!id || ids.has(id))
            throw new TypeError("GUI choice IDs must be unique and nonempty");
        ids.add(id);
        copy.push(Object.freeze({ id, label }));
    }
    return Object.freeze(copy);
}
export function selectionPayload(props) {
    let result = "";
    for (const item of props.items)
        result += item.id + "\x1f" + item.label + "\x1e";
    return result;
}
const elementEvents = [
    "activate",
    "input",
    "change",
    "focus",
    "blur",
    "keydown",
    "keyup",
    "pointerdown",
    "pointerup",
    "pointermove",
    "pointerenter",
    "pointerleave",
];
const numeric = {
    __proto__: null,
    x: true,
    y: true,
    width: true,
    height: true,
    minWidth: true,
    minHeight: true,
    maxWidth: true,
    maxHeight: true,
    gap: true,
    radius: true,
    borderWidth: true,
    fontSize: true,
    lineHeight: true,
    scrollX: true,
    scrollY: true,
};
const strings = {
    __proto__: null,
    text: true,
    fontFamily: true,
    font: true,
    src: true,
};
const emptyGuiArray = Object.freeze([]);
// Copy validated immutable defaults in native object-spread code rather than
// rebuilding this many-field literal at every element's forced-GC safepoints.
// The private own-data bag uses the same native freeze leaf as publication.
const defaultProperties = freezeProperties({
    x: 0,
    y: 0,
    minWidth: 0,
    minHeight: 0,
    maxWidth: 1048576,
    maxHeight: 1048576,
    gap: 0,
    padding: freezeProperties([0, 0, 0, 0]),
    align: "start",
    justify: "start",
    clip: false,
    scroll: false,
    scrollX: 0,
    scrollY: 0,
    color: "#000000",
    background: "#00000000",
    borderColor: "#000000",
    borderWidth: 0,
    radius: 0,
    text: "",
    fontFamily: "sans",
    fontSize: 16,
    fontWeight: 400,
    lineHeight: 19.2,
    wrap: "none",
    ellipsis: "none",
    textAlign: "start",
    spans: emptyGuiArray,
    imageFit: "contain",
    commands: emptyGuiArray,
    checked: false,
    enabled: true,
    accessibleName: "",
    selected: null,
    pointerEvents: false,
    dragCapture: false,
});
function finite(value, min = 0) {
    if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < min ||
        value > 1048576
    )
        throw new RangeError("GUI number outside supported range");
    return value;
}
function string(value) {
    if (
        typeof value !== "string" ||
        value.includes("\0") ||
        value.length > 65535
    )
        throw new TypeError(
            "Expected GUI string without NUL (max 65535 characters)",
        );
    return value;
}
export function unicodeText(value, maxUnits) {
    if (maxUnits === undefined) string(value);
    else if (
        typeof value !== "string" ||
        value.includes("\0") ||
        value.length > maxUnits
    )
        throw new TypeError(
            "Expected GUI string without NUL (max " +
                maxUnits +
                " UTF-16 units)",
        );
    // Large UTF-16 inputs use the native UTF-8 encoder and decoder. A round
    // trip changes a lone surrogate but preserves literal U+FFFD and U+FEFF.
    if (value.length > 4096) {
        const bytes = new TextEncoder().encode(value);
        if (
            new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !==
            value
        )
            throw new TypeError("GUI text must be well-formed Unicode");
        return value;
    }
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const low = value.charCodeAt(++i);
            if (!(low >= 0xdc00 && low <= 0xdfff))
                throw new TypeError("GUI text must be well-formed Unicode");
        } else if (code >= 0xdc00 && code <= 0xdfff)
            throw new TypeError("GUI text must be well-formed Unicode");
    }
    return value;
}
function color(value) {
    if (
        typeof value !== "string" ||
        (value.length !== 7 && value.length !== 9) ||
        value[0] !== "#"
    )
        throw new TypeError("GUI color must be #RRGGBB or #RRGGBBAA");
    for (let i = 1; i < value.length; i += 2)
        if (
            "0123456789abcdefABCDEF".indexOf(value[i]) < 0 ||
            "0123456789abcdefABCDEF".indexOf(value[i + 1]) < 0
        )
            throw new TypeError("GUI color must be #RRGGBB or #RRGGBBAA");
    return value;
}
function guiPadding(value) {
    if (typeof value === "number") {
        const padding = finite(value);
        return freezeProperties([padding, padding, padding, padding]);
    }
    if (!Array.isArray(value) || value.length !== 4)
        throw new TypeError(
            "GUI padding is a number or [top,right,bottom,left]",
        );
    return freezeProperties([
        finite(value[0]),
        finite(value[1]),
        finite(value[2]),
        finite(value[3]),
    ]);
}
// Low to high priority. Each override only replaces the fields it supplies.
let cachedAppearanceStates, cachedAppearanceFields;
export function appearanceStates() {
    return (cachedAppearanceStates ??= Object.freeze([
        "normal",
        "checked",
        "focus",
        "hover",
        "pressed",
        "disabled",
    ]));
}
export function appearanceFields() {
    return (cachedAppearanceFields ??= Object.freeze([
        "background",
        "color",
        "borderColor",
        "radius",
        "borderWidth",
        "fontSize",
        "fontWeight",
        "fontFamily",
        "fontStyle",
        "padding",
        "minWidth",
        "minHeight",
    ]));
}
function nativeAppearance(value, override = false) {
    if (!override && value === null) return null;
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new TypeError("Expected GUI native control appearance object");
    const out = {};
    for (const key of Object.keys(value)) {
        const item = value[key];
        if (!override && appearanceStates().includes(key))
            out[key] = nativeAppearance(item, true);
        else if (!appearanceFields().includes(key))
            throw new TypeError("Unknown GUI appearance property: " + key);
        else if (["background", "color", "borderColor"].includes(key))
            out[key] = color(item);
        else if (key === "padding") out.padding = guiPadding(item);
        else if (key === "fontFamily") {
            unicodeText(item, 256);
            // One literal family name, never a selector, fallback list or escape.
            if (!item.trim())
                throw new TypeError("Empty GUI appearance fontFamily");
            for (let i = 0; i < item.length; i++) {
                const code = item.charCodeAt(i);
                if (code < 32 || code === 34 || code === 92 || code === 127)
                    throw new TypeError("Invalid GUI appearance fontFamily");
            }
            out.fontFamily = item;
        } else if (key === "fontStyle") {
            if (item !== "normal" && item !== "italic")
                throw new TypeError("Invalid GUI appearance fontStyle");
            out.fontStyle = item;
        } else if (key === "fontWeight") {
            if (!Number.isInteger(item) || item < 100 || item > 1000)
                throw new RangeError("Invalid GUI appearance fontWeight");
            out.fontWeight = item;
        } else out[key] = finite(item, key === "fontSize" ? 1 : 0);
    }
    return Object.freeze(out);
}
// LF-only text can use separate single-line records. Pango needs the complete
// string to size and place other line and paragraph separators.
export const hasPangoSeparators =
    typeof __nonaGuiHasPangoSeparators === "function"
        ? __nonaGuiHasPangoSeparators
        : (text) =>
              text.includes("\r") ||
              text.includes("\u2028") ||
              text.includes("\u2029");
export function textLayoutOptions(p) {
    return (
        p.wrap !== "none" ||
        p.ellipsis !== "none" ||
        p.textAlign !== "start" ||
        p.spans !== emptyGuiArray ||
        hasPangoSeparators(p.text)
    );
}
function validateSpans(text, spans) {
    for (const span of spans) {
        if (
            !Number.isInteger(span.start) ||
            !Number.isInteger(span.end) ||
            span.start < 0 ||
            span.start >= span.end ||
            span.end > text.length
        )
            throw new RangeError("Invalid GUI text span range");
        for (const at of [span.start, span.end]) {
            const a = text.charCodeAt(at - 1),
                b = text.charCodeAt(at);
            if (a >= 0xd800 && a <= 0xdbff && b >= 0xdc00 && b <= 0xdfff)
                throw new RangeError(
                    "GUI span endpoint splits a surrogate pair",
                );
        }
    }
}
export function textLayoutFlags(p) {
    return (
        1 +
        ["none", "word", "char", "word-char"].indexOf(p.wrap) * 2 +
        ["none", "start", "middle", "end"].indexOf(p.ellipsis) * 8 +
        ["start", "center", "end"].indexOf(p.textAlign) * 32
    );
}
export function textSpanBytes(p) {
    const offsets = new Uint32Array(p.text.length + 1);
    let bytes = 0;
    for (let i = 0; i < p.text.length;) {
        const point = p.text.codePointAt(i);
        offsets[i] = bytes;
        bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
        i += point > 65535 ? 2 : 1;
        offsets[i] = bytes;
    }
    const spans = new Uint32Array(p.spans.length * 4);
    for (let i = 0; i < p.spans.length; i++) {
        const span = p.spans[i],
            c = span.color;
        spans[i * 4] = offsets[span.start];
        spans[i * 4 + 1] = offsets[span.end];
        spans[i * 4 + 2] = parseInt(
            c.slice(1, 7) + (c.length === 9 ? c.slice(7) : "ff"),
            16,
        );
    }
    return new Uint8Array(spans.buffer);
}
export function measureGuiText(text, options, measure) {
    if (!options || typeof options !== "object" || Array.isArray(options))
        throw new TypeError("Expected GUI text options");
    for (const key of Object.keys(options))
        if (
            ![
                "fontFamily",
                "font",
                "fontSize",
                "fontWeight",
                "lineHeight",
                "width",
                "wrap",
                "ellipsis",
                "textAlign",
                "spans",
                "color",
            ].includes(key)
        )
            throw new TypeError("Unknown GUI text option: " + key);
    const width = options.width;
    if (width !== undefined) finite(width);
    const p = properties("text", { ...options, text });
    if (
        width === undefined &&
        (p.wrap !== "none" || p.ellipsis !== "none" || p.textAlign !== "start")
    )
        throw new RangeError("GUI text layout requires a width");
    return measure(p, width);
}
function drawing(value) {
    if (!Array.isArray(value) || value.length > 4096)
        throw new TypeError("Expected at most 4096 GUI drawing commands");
    const result = [];
    for (const command of value) {
        if (!command || typeof command !== "object")
            throw new TypeError("Expected GUI drawing command");
        const fields =
            command.op === "line"
                ? ["x1", "y1", "x2", "y2", "lineWidth", "color"]
                : command.op === "circle"
                  ? ["x", "y", "radius", "color"]
                  : command.op === "fillRect" || command.op === "strokeRect"
                    ? [
                          "x",
                          "y",
                          "width",
                          "height",
                          "radius",
                          "color",
                          "lineWidth",
                      ]
                    : null;
        if (!fields) throw new TypeError("Unknown GUI drawing operation");
        const copy = { op: command.op };
        for (const key of Object.keys(command)) {
            if (key === "op") continue;
            if (!fields.includes(key))
                throw new TypeError("Unknown GUI drawing field: " + key);
            copy[key] =
                key === "color"
                    ? color(command[key])
                    : finite(
                          command[key],
                          key.startsWith("x") || key.startsWith("y")
                              ? -1048576
                              : 0,
                      );
        }
        for (const key of fields) {
            if (copy[key] === undefined) {
                if (key === "radius" && command.op !== "circle") copy[key] = 0;
                else if (key === "lineWidth") copy[key] = 1;
                else throw new TypeError("Missing GUI drawing field: " + key);
            }
        }
        if (copy.lineWidth === 0)
            throw new RangeError("GUI drawing lineWidth must be positive");
        result.push(Object.freeze(copy));
    }
    return Object.freeze(result);
}
function properties(kind, input, previous, keys) {
    if (!input || typeof input !== "object" || Array.isArray(input))
        throw new TypeError("Expected GUI properties");
    const out = previous
        ? { ...previous }
        : kind === "textview"
          ? {
                ...defaultProperties,
                role: "textbox",
                editable: true,
                wrap: true,
            }
          : kind === "dropdown" || kind === "list"
            ? {
                  ...defaultProperties,
                  role: controlRoles[kind],
                  items: emptyGuiArray,
                  selectedId: null,
              }
            : { ...defaultProperties, role: controlRoles[kind] || "" };
    // A text-only patch cannot change the already validated sizing fields.
    // Copy before reading text: its getter can publish the old snapshot or
    // reenter rendering. Never mutate that object, even on native failure.
    if (
        previous &&
        kind === "text" &&
        keys.length === 1 &&
        keys[0] === "text"
    ) {
        out.text = string(input.text);
        if (out.spans !== emptyGuiArray) validateSpans(out.text, out.spans);
        return out;
    }
    for (const key of keys || Object.keys(input)) {
        const value = input[key];
        if (numeric[key] === true) {
            if (key === "width" || key === "height") {
                out[key] =
                    value === "auto" || value === "fill"
                        ? value
                        : finite(value);
            } else {
                if (
                    (key === "fontSize" || key === "lineHeight") &&
                    kind !== "text"
                )
                    throw new TypeError(
                        "Font properties require a text element",
                    );
                out[key] = finite(
                    value,
                    key === "x" || key === "y" ? -1048576 : 0,
                );
            }
        } else if (strings[key] === true) {
            if (
                (key === "text" && kind !== "text" && !controlRoles[kind]) ||
                (key.startsWith("font") && kind !== "text")
            )
                throw new TypeError("Text properties require a text element");
            if (key === "src" && kind !== "image" && kind !== "button")
                throw new TypeError("src requires an image or button element");
            if (key === "src" && kind === "button" && value === null) {
                out.src = null;
                continue;
            }
            out[key] =
                kind === "textview" && key === "text"
                    ? unicodeText(value)
                    : string(value);
            if ((key === "font" || key === "src") && !value)
                throw new TypeError("Empty GUI asset path");
        } else if (key === "accessibleName" || key === "role") {
            out[key] = string(value);
            if (key === "role") {
                const allowed = controlRoles[kind]
                    ? [controlRoles[kind]]
                    : kind === "text"
                      ? ["", "label", "heading", "status", "option"]
                      : kind === "image"
                        ? ["", "img"]
                        : ["row", "column", "stack"].includes(kind)
                          ? ["", "group", "listbox"]
                          : [""];
                if (!allowed.includes(value))
                    throw new TypeError(
                        "Unsupported GUI role for element kind",
                    );
            }
        } else if (key === "selected") {
            if (typeof value !== "boolean" && value !== null)
                throw new TypeError(
                    "GUI selected state must be boolean or null",
                );
            out.selected = value;
        } else if (key === "checked" || key === "enabled") {
            if (
                !controlRoles[kind] ||
                (key === "checked" && kind !== "toggle") ||
                typeof value !== "boolean"
            )
                throw new TypeError("Invalid GUI control state");
            out[key] = value;
        } else if (key === "pointerEvents" || key === "dragCapture") {
            if (controlRoles[kind] || typeof value !== "boolean")
                throw new TypeError(
                    "Scene pointer properties require a boolean and a non-native element",
                );
            out[key] = value;
        } else if (
            key === "color" ||
            key === "background" ||
            key === "borderColor"
        )
            out[key] = color(value);
        else if (key === "padding") {
            out.padding = guiPadding(value);
        } else if (key === "align" || key === "justify") {
            if (
                !["start", "center", "end", "stretch"].includes(value) ||
                (key === "justify" && value === "stretch")
            )
                throw new TypeError("Invalid GUI alignment");
            out[key] = value;
        } else if (key === "clip" || key === "scroll") {
            if (typeof value !== "boolean")
                throw new TypeError("Expected GUI boolean");
            out[key] = value;
        } else if (key === "fontWeight") {
            if (
                kind !== "text" ||
                !Number.isInteger(value) ||
                value < 100 ||
                value > 1000
            )
                throw new RangeError("GUI fontWeight must be 100..1000");
            out[key] = value;
        } else if (
            (key === "wrap" && kind !== "textview") ||
            key === "ellipsis" ||
            key === "textAlign"
        ) {
            const modes =
                key === "wrap"
                    ? ["none", "word", "char", "word-char"]
                    : key === "ellipsis"
                      ? ["none", "start", "middle", "end"]
                      : ["start", "center", "end"];
            if (kind !== "text" || !modes.includes(value))
                throw new TypeError("Invalid GUI text layout mode: " + key);
            out[key] = value;
        } else if (key === "spans") {
            if (kind !== "text" || !Array.isArray(value) || value.length > 4096)
                throw new TypeError("Expected at most 4096 GUI text spans");
            out.spans =
                value.length === 0
                    ? emptyGuiArray
                    : Object.freeze(
                          value.map((span) => {
                              if (
                                  !span ||
                                  typeof span !== "object" ||
                                  Object.keys(span).some(
                                      (key) =>
                                          !["start", "end", "color"].includes(
                                              key,
                                          ),
                                  )
                              )
                                  throw new TypeError("Invalid GUI text span");
                              return Object.freeze({
                                  start: span.start,
                                  end: span.end,
                                  color: color(span.color),
                              });
                          }),
                      );
        } else if (key === "imageFit") {
            if (
                kind !== "image" ||
                !["contain", "cover", "stretch"].includes(value)
            )
                throw new TypeError("Invalid GUI imageFit");
            out[key] = value;
        } else if (key === "commands") {
            if (kind !== "drawing")
                throw new TypeError("commands requires a drawing element");
            out[key] = drawing(value);
        } else if (key === "editable" || key === "wrap") {
            if (kind !== "textview" || typeof value !== "boolean")
                throw new TypeError(
                    "editable and wrap require a textview boolean",
                );
            out[key] = value;
        } else if (key === "items") {
            if (!selectionKind(kind))
                throw new TypeError("items requires a selection control");
            out.items = selectionItems(value);
        } else if (key === "selectedId") {
            if (
                !selectionKind(kind) ||
                (value !== null && typeof value !== "string")
            )
                throw new TypeError("Invalid GUI selectedId");
            out.selectedId = value;
        } else if (key === "appearance") {
            if (!controlRoles[kind])
                throw new TypeError("GUI appearance requires a native control");
            out.appearance = nativeAppearance(value);
        } else throw new TypeError("Unknown GUI property: " + key);
    }
    if (
        out.minWidth > out.maxWidth ||
        out.minHeight > out.maxHeight ||
        out.fontSize <= 0 ||
        out.lineHeight <= 0
    )
        throw new RangeError("Inconsistent GUI sizing constraints");
    if (out.dragCapture || out.selected !== null || out.accessibleName) {
        if (out.dragCapture && !out.pointerEvents)
            throw new TypeError("GUI drag capture requires pointerEvents");
        if (out.selected !== null && out.role !== "option")
            throw new TypeError("GUI selected state requires the option role");
        if (
            out.accessibleName &&
            !controlRoles[kind] &&
            kind !== "text" &&
            !out.role
        )
            throw new TypeError(
                "GUI accessibleName requires a supported scene role",
            );
    }
    if (kind === "text") {
        if (out.wrap !== "none" && out.ellipsis !== "none")
            throw new TypeError("GUI wrap and ellipsis cannot be combined");
        if (out.spans !== emptyGuiArray) validateSpans(out.text, out.spans);
    } else if (controlRoles[kind]) {
        if (
            (kind === "entry" || kind === "password") &&
            Array.from(out.text).length > 1024
        )
            throw new RangeError(
                "GUI entry text exceeds 1024 Unicode characters",
            );
        if (
            (kind === "dropdown" || kind === "list") &&
            out.selectedId !== null &&
            selectionOrdinal(out) === 0
        ) {
            if ((keys || Object.keys(input)).includes("selectedId"))
                throw new RangeError("Unknown GUI selectedId");
            out.selectedId = null;
        }
    }
    // Constructor state and updated text stay private until the properties
    // getter publishes them. Avoid walking every field of unobserved snapshots.
    // Padding and copied drawing commands are already frozen independently.
    return !previous || kind === "text" ? out : Object.freeze(out);
}
export function acceptControlState(element, event, s = state(element)) {
    if (event.code === 5) s.props = { ...s.props, text: event.text };
    if (event.code === 6) s.props = { ...s.props, checked: !!event.value };
    if (event.code === 25)
        s.props = { ...s.props, selectedId: event.selectedId };
    // Native state is private until properties publishes an immutable snapshot,
    // just like constructor/text-update state. Always copy: published older
    // snapshots must retain their original committed text/checked value.
    s.propsFrozen = false;
}
export function deliverElementEvent(element, type, event, s = state(element)) {
    // Resolve listeners at delivery, after earlier callbacks may register them.
    // Unobserved records still own their fields and update native control state,
    // but need neither a public detail object nor a listener snapshot.
    const registered = s.listeners?.get(type);
    if (!registered || (!registered.first && !registered.many?.size)) return;
    const detail =
        event.code === 25
            ? freezeProperties({
                  type,
                  target: element,
                  selectedId: event.selectedId,
              })
            : type === "viewportchange"
              ? {
                    type,
                    target: element,
                    viewport: event.viewport ? { ...event.viewport } : null,
                }
              : type.startsWith("pointer")
                ? {
                      type,
                      target: element,
                      button: event.value,
                      modifiers: event.modifiers,
                      x: event.x,
                      y: event.y,
                  }
                : {
                      type,
                      target: element,
                      text: event.text,
                      checked: !!event.value,
                      keyval: event.value,
                      button: event.value,
                      modifiers: event.modifiers,
                      x: event.x,
                      y: event.y,
                  };
    if (registered.first) {
        registered.first.call(element, detail);
        return;
    }
    // Snapshot additions, but honor removal/disposal during delivery.
    const listeners = registered.many;
    for (const listener of Array.from(listeners)) {
        if (s.disposed) break;
        if (!listeners.has(listener)) continue;
        listener.call(element, detail);
    }
}
export function state(element) {
    const s = elementState.get(element);
    if (s && !s.disposed) return s;
    if (s) throw new Error("GUI Element is disposed");
    throw new TypeError("Expected GUI Element");
}
// Preorder is paint order: a later sibling or eligible descendant wins. Bounds
// are candidate-owned; inherited clipping includes scrolling ancestor viewports.
export function sceneInputBounds(result, clip, checkpoint) {
    const accessibleBounds = [],
        bounds = result.bounds;
    let pointers = null,
        viewportCount = 0;
    for (let start = 0; start < bounds.length; start += 4) {
        const end = Math.min(start + 4, bounds.length);
        checkpoint();
        for (let i = start; i < end; i++) {
            const frame = bounds[i];
            if (frame.viewport) viewportCount++;
            if (!frame.control) {
                const s = elementState.get(frame.element),
                    p = s.props;
                if (s.kind === "text" || p.role) accessibleBounds.push(frame);
                if (p.pointerEvents)
                    (pointers ||= []).push({
                        element: frame.element,
                        state: s,
                        clip:
                            frame.visible ||
                            clip(
                                frame.inheritedClip,
                                frame.x,
                                frame.y,
                                frame.width,
                                frame.height,
                            ),
                    });
            }
        }
    }
    return { pointers, accessibleBounds, viewportCount };
}
export function publishBounds(result) {
    // Frames are complete before native submission and their coordinates never
    // mutate afterward. The public getter copies only the four rectangle fields.
    let viewports = null;
    for (let i = 0; i < result.bounds.length; i++) {
        const b = result.bounds[i],
            s = elementState.get(b.element);
        s.bounds = b;
        if (b.viewport || s.viewport) (viewports ||= []).push(b);
        if (
            b.viewport &&
            (s.props.scrollX !== b.viewport.scrollX ||
                s.props.scrollY !== b.viewport.scrollY)
        ) {
            s.props = {
                ...s.props,
                scrollX: b.viewport.scrollX,
                scrollY: b.viewport.scrollY,
            };
            s.propsFrozen = false;
            invalidateLayout(s);
        }
    }
    return viewports;
}
function childLayoutFeatures(children) {
    let features = 0;
    for (let i = 0; i < children.length; i++)
        features |= state(children[i]).layoutFeatures;
    return features;
}
function ownLayoutFeatures(kind, props) {
    return kind === "text" && textLayoutOptions(props)
        ? advancedTextLayout
        : (selectionKind(kind) ? selectionControlsLayout : 0) |
              (props.appearance ? styledControlsLayout : 0);
}
function setLayoutFeatures(s, features) {
    while (s.layoutFeatures !== features) {
        s.layoutFeatures = features;
        if (!s.parent) break;
        s = state(s.parent);
        features = childLayoutFeatures(s.children);
    }
}
export function invalidateRestoredLayout(s) {
    // The snapshot already restored this subtree's features. Start propagation
    // at the first parent outside the snapshot, including its other children.
    if (s.parent) {
        const parent = state(s.parent);
        setLayoutFeatures(parent, childLayoutFeatures(parent.children));
    }
    invalidateLayout(s);
}
// Invalidate the edited subtree and its private ancestor certificates. The
// immutable sizing rules stay usable when their exact inputs still match.
export function invalidateLayout(s) {
    if (
        s.kind === "text" ||
        s.props.appearance ||
        (s.layoutFeatures & styledControlsLayout && controlRoles[s.kind])
    ) {
        const features = ownLayoutFeatures(s.kind, s.props);
        if (s.layoutFeatures !== features) setLayoutFeatures(s, features);
    }
    for (;;) {
        s.version = s.version === Number.MAX_SAFE_INTEGER ? NaN : s.version + 1;
        if (!s.parent) break;
        s = state(s.parent);
    }
}
// Overlay tracks share geometry between painting and managed input hit tests.
// Keep four records even when an axis has no overflow, so retained reflow can
// update only coordinates without changing command topology.
export function scrollBars(frame) {
    const v = frame.viewport,
        p = state(frame.element).props,
        x = frame.x + p.padding[3],
        y = frame.y + p.padding[0],
        width = v.viewportWidth,
        height = v.viewportHeight,
        size = Math.min(10, width, height),
        horizontal = v.maxScrollX > 0 && width > size && size > 0,
        vertical = v.maxScrollY > 0 && height > size && size > 0,
        w = horizontal ? width - (vertical ? size : 0) : 0,
        h = vertical ? height - (horizontal ? size : 0) : 0,
        tw = Math.min(
            w,
            Math.max(20, v.contentWidth ? (w * width) / v.contentWidth : 0),
        ),
        th = Math.min(
            h,
            Math.max(20, v.contentHeight ? (h * height) / v.contentHeight : 0),
        );
    return [
        [x, y + height - size, w, horizontal ? size : 0],
        [
            x + (v.maxScrollX ? (v.scrollX / v.maxScrollX) * (w - tw) : 0),
            y + height - size,
            tw,
            horizontal ? size : 0,
        ],
        [x + width - size, y, vertical ? size : 0, h],
        [
            x + width - size,
            y + (v.maxScrollY ? (v.scrollY / v.maxScrollY) * (h - th) : 0),
            vertical ? size : 0,
            th,
        ],
    ];
}
function inspect(element, owner, seen, depth, parent = null) {
    const s = state(element);
    if (seen.has(element) || depth > 64 || seen.size >= 4096)
        throw new Error("GUI tree cycle, duplicate, depth or capacity limit");
    seen.add(element);
    if (s.owner && s.owner !== owner)
        throw new Error("GUI Element belongs to another window");
    if (
        s.props.role === "option" &&
        (!parent || state(parent).props.role !== "listbox")
    )
        throw new TypeError("GUI option requires a direct listbox parent");
    for (let i = 0; i < s.children.length; i++)
        inspect(s.children[i], owner, seen, depth + 1, element);
}
function own(element, owner) {
    const s = state(element);
    // Child replacement has already registered any newly attached descendants.
    if (s.owner === owner) return;
    s.owner = owner;
    owner._elements.add(element);
    for (let i = 0; i < s.children.length; i++) own(s.children[i], owner);
}
export function setWindowRoot(window, element) {
    if (element !== null) {
        const s = state(element);
        if (s.parent || (s.root && s.root !== window))
            throw new Error("GUI root is already attached");
        inspect(element, window, new Set(), 0);
    }
    const old = window._root;
    window._root = element;
    try {
        window._render();
    } catch (error) {
        window._root = old;
        throw error;
    }
    if (old) state(old).root = null;
    if (element) {
        state(element).root = window;
        own(element, window);
    }
}
export function disposeWindowElements(window) {
    for (const element of window._elements) {
        const s = elementState.get(element);
        if (s.releaseVirtual) s.releaseVirtual();
        s.disposed = true;
        s.children = [];
        s.props = null;
        s.layout = null;
        s.bounds = null;
        s.viewport = null;
        s.parent = null;
        s.owner = null;
        s.root = null;
        s.listeners?.clear();
    }
    window._elements.clear();
    window._root = null;
}
export class Element {
    constructor(kind, props = {}, children = emptyGuiArray) {
        if (!kinds.includes(kind))
            throw new TypeError("Unknown GUI element kind");
        if (nextElementId > Number.MAX_SAFE_INTEGER)
            throw new RangeError("GUI element IDs exhausted");
        const normalized = properties(kind, props);
        elementState.set(this, {
            id: nextElementId++,
            kind,
            props: normalized,
            propsFrozen: false,
            children: emptyGuiArray,
            parent: null,
            owner: null,
            root: null,
            disposed: false,
            bounds: null,
            viewport: null,
            layout: null,
            layoutFeatures:
                kind === "text" && textLayoutOptions(normalized)
                    ? advancedTextLayout
                    : (kind === "dropdown" || kind === "list"
                          ? selectionControlsLayout
                          : 0) |
                      (normalized.appearance ? styledControlsLayout : 0),
            version: 0,
            listeners: null,
            epoch: 0,
            revision: 1,
        });
        // The fresh empty tree is already valid. Avoid a redundant tree walk
        // for every leaf, while still rejecting malformed children arguments.
        if (
            children !== emptyGuiArray &&
            (!Array.isArray(children) || children.length)
        )
            this.setChildren(children);
    }
    get id() {
        const s = elementState.get(this);
        if (!s) throw new TypeError("Expected GUI Element");
        return s.id;
    }
    get kind() {
        return state(this).kind;
    }
    get disposed() {
        return elementState.get(this).disposed;
    }
    get properties() {
        const s = state(this);
        if (!s.propsFrozen) {
            freezeProperties(s.props);
            s.propsFrozen = true;
        }
        return s.props;
    }
    get children() {
        return state(this).children.slice();
    }
    get bounds() {
        const b = state(this).bounds;
        return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
    }
    get viewport() {
        const v = state(this).viewport;
        return v ? { ...v } : null;
    }
    scrollTo(x, y) {
        const s = state(this);
        if (!s.props.scroll) throw new Error("GUI element is not scrollable");
        return this.update({ scrollX: finite(x), scrollY: finite(y) });
    }
    scrollToEnd() {
        const s = state(this);
        if (!s.props.scroll) throw new Error("GUI element is not scrollable");
        // A request, not a sticky follow mode: the next committed layout clamps
        // it to the current content. Call again after appending to a log.
        return this.update({ scrollY: 1048576 });
    }
    update(patch) {
        const s = state(this),
            old = s.props,
            revision = s.revision,
            frozen = s.propsFrozen,
            owner = s.owner,
            packet = owner && owner._scenePacket,
            keys = Object.keys(patch);
        s.props = properties(s.kind, patch, old, keys);
        s.propsFrozen = s.kind !== "text";
        if (
            ((s.kind === "entry" ||
                s.kind === "textview" ||
                s.kind === "password") &&
                patch.text !== undefined) ||
            (s.kind === "toggle" && patch.checked !== undefined) ||
            (selectionKind(s.kind) &&
                (keys.includes("items") || keys.includes("selectedId")))
        )
            s.revision++;
        try {
            if (s.owner && !s.owner._deferGuiRender) {
                if (
                    s.kind === "text" &&
                    keys.length === 1 &&
                    keys[0] === "text" &&
                    // Property access can reenter rendering. The copied old
                    // properties only match the scene from before validation.
                    s.owner === owner &&
                    owner._scenePacket === packet
                )
                    s.owner._renderText(this);
                else if (
                    keys.length > 0 &&
                    keys.every(
                        (key) => key === "scrollX" || key === "scrollY",
                    ) &&
                    s.owner === owner &&
                    owner._scenePacket === packet
                )
                    s.owner._renderScroll(this);
                else {
                    invalidateLayout(s);
                    s.owner._render();
                }
            } else invalidateLayout(s);
        } catch (error) {
            s.props = old;
            s.propsFrozen = frozen;
            s.revision = revision;
            invalidateLayout(s);
            throw error;
        }
        return this;
    }
    getSelection() {
        const s = state(this);
        if (s.kind !== "textview" || !s.owner)
            throw new Error("Expected an attached GUI textview");
        const snapshot = s.owner._textSnapshot(this),
            anchor = snapshot.anchor,
            caret = snapshot.caret,
            start = Math.min(anchor, caret),
            end = Math.max(anchor, caret);
        return {
            start,
            end,
            anchor,
            caret,
            text: snapshot.text.slice(start, end),
        };
    }
    appendText(text, options = {}) {
        const s = state(this);
        if (s.kind !== "textview" || !s.owner)
            throw new Error("Expected an attached GUI textview");
        unicodeText(text);
        if (!options || typeof options !== "object")
            throw new TypeError("Expected GUI append options");
        const trimStart =
                options.trimStart === undefined ? 0 : options.trimStart,
            followEnd =
                options.followEnd === undefined ? false : options.followEnd;
        if (!Number.isInteger(trimStart) || trimStart < 0 || trimStart > 65535)
            throw new RangeError("Invalid GUI trimStart");
        if (typeof followEnd !== "boolean")
            throw new TypeError("Expected GUI followEnd boolean");
        s.owner._appendText(this, text, trimStart, followEnd);
        return this;
    }
    on(type, listener) {
        const s = state(this);
        if (
            (type === "viewportchange"
                ? !s.props.scroll
                : !elementEvents.includes(type) ||
                  (controlRoles[s.kind]
                      ? type === "pointermove" ||
                        type === "pointerenter" ||
                        type === "pointerleave"
                      : !type.startsWith("pointer"))) ||
            typeof listener !== "function"
        )
            throw new TypeError("Expected a GUI element event and listener");
        let registered = (s.listeners ||= new Map()).get(type);
        if (!registered) {
            registered = { first: listener, many: null };
            s.listeners.set(type, registered);
        } else if (registered.many) {
            registered.many.add(listener);
        } else if (!registered.first) {
            registered.first = listener;
        } else if (registered.first !== listener) {
            registered.many = new Set([registered.first, listener]);
            registered.first = null;
        }
        return () => {
            if (registered.many) return registered.many.delete(listener);
            if (registered.first !== listener) return false;
            registered.first = null;
            return true;
        };
    }
    focus() {
        const s = state(this);
        if (!s.owner || (!controlRoles[s.kind] && !s.props.scroll))
            throw new Error("GUI control is not attached");
        s.owner._focus(this);
        return this;
    }
    setChildren(children) {
        const s = state(this);
        if (!Array.isArray(children))
            throw new TypeError("Expected GUI children array");
        const next = children.slice();
        if (
            next.length &&
            s.kind !== "row" &&
            s.kind !== "column" &&
            s.kind !== "stack"
        )
            throw new TypeError("GUI leaf cannot have children");
        let features = 0;
        for (let i = 0; i < next.length; i++) {
            const c = state(next[i]);
            if ((c.parent && c.parent !== this) || c.root)
                throw new Error("GUI child is already attached");
            features |= c.layoutFeatures;
        }
        const old = s.children;
        s.children = next;
        if (
            (s.kind === "row" || s.kind === "column" || s.kind === "stack") &&
            features !== s.layoutFeatures
        )
            setLayoutFeatures(s, features);
        invalidateLayout(s);
        try {
            // Validate the candidate once, including ancestors: this catches
            // duplicate/cyclic children, ownership, whole-tree depth/capacity.
            let top = this;
            for (let parent = s.parent; parent; parent = state(parent).parent)
                top = parent;
            inspect(top, s.owner, new Set(), 0);
            if (s.owner) s.owner._render();
        } catch (error) {
            s.children = old;
            if (s.kind === "row" || s.kind === "column" || s.kind === "stack")
                setLayoutFeatures(s, childLayoutFeatures(old));
            invalidateLayout(s);
            throw error;
        }
        for (let i = 0; i < old.length; i++) state(old[i]).parent = null;
        for (let i = 0; i < next.length; i++) {
            const child = next[i];
            state(child).parent = this;
            if (s.owner) own(child, s.owner);
        }
        return this;
    }
    dispose() {
        const s = elementState.get(this);
        if (!s || s.disposed) return;
        if (s.parent)
            s.parent.setChildren(
                state(s.parent).children.filter((c) => c !== this),
            );
        else if (s.root) setWindowRoot(s.root, null);
        const release = (element) => {
            const c = elementState.get(element);
            if (c.releaseVirtual) c.releaseVirtual();
            for (const child of c.children) release(child);
            if (c.owner) c.owner._elements.delete(element);
            c.disposed = true;
            c.props = null;
            c.layout = null;
            c.children = [];
            c.parent = null;
            c.root = null;
            c.owner = null;
            c.bounds = null;
            c.viewport = null;
            c.listeners?.clear();
        };
        release(this);
    }
}
