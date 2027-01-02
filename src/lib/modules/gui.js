import {
    Element,
    selectionKind,
    selectionOrdinal,
    selectionPayload,
    appearanceStates,
    appearanceFields,
    freezeProperties,
    setWindowRoot,
    disposeWindowElements,
    state,
    acceptControlState,
    invalidateLayout,
    deliverElementEvent,
    measureGuiText,
    scrollBars,
    unicodeText,
    publishBounds,
    sceneInputBounds,
} from "nona:internal/gui-elements";
import { scene, deviceBounds } from "nona:internal/gui-layout";
import {
    scenePacket,
    createSceneWriter,
    sceneWriterOverflow,
    reflowScenePacket,
    textScenePacket,
    scrollScenePacket,
    accessibleScenePacket,
    editAccessibleScenePacket,
    serviceScene,
    sceneClip,
    measureTextProperties,
} from "nona:internal/gui-scene";
import {
    VirtualList,
    createVirtualLog,
    createVirtualTable,
} from "nona:internal/gui-virtual";
export { Element, VirtualList, createVirtualLog, createVirtualTable };
export const capabilities = freezeProperties({
    sceneStacking: true,
    controlAppearance: true,
    get controlAppearanceStates() {
        return appearanceStates();
    },
    get controlAppearanceFields() {
        return appearanceFields();
    },
});
export function measureText(text, options = {}) {
    return measureGuiText(text, options, measureTextProperties);
}
// Private, synchronous buffer borrowing. No managed pointers escape to GTK.
const native = __nonaGui;
delete globalThis.__nonaGui;
let scratch = new Uint32Array(2048),
    scratchView = new DataView(scratch.buffer),
    titleBytes = new Uint8Array(scratch.buffer, 64, 512),
    filePacket;
const servicePacket = new Uint32Array(160);
servicePacket[0] = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const inputTypes = [
    "activate",
    "input",
    "change",
    "focus",
    "blur",
    "keydown",
    "keyup",
    "pointerdown",
];
const choosers = new Map();
let viewportChanges = null;
let nextChooser = 1;
// Match the 32 native window slots. A dense literal creates all slots at once.
// prettier-ignore
const sessions = [
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
];
let registered = false,
    ready = null,
    readyIndex = 0,
    count = 0;

function reserveTextScratch() {
    const textScratchWords = 49168;
    if (scratch.length === textScratchWords) return;
    // Header, up to three UTF-8 bytes per UTF-16 unit, and the terminator.
    const packet = new Uint32Array(textScratchWords);
    const view = new DataView(packet.buffer);
    const title = new Uint8Array(packet.buffer, 64, 512);
    scratch = packet;
    scratchView = view;
    titleBytes = title;
}

function prepareTextviewControl() {
    // Native input can queue a full textview snapshot after attach.
    reserveTextScratch();
    return 3;
}

function size(value) {
    if (!Number.isInteger(value) || value < 1 || value > 16384)
        throw new RangeError("GUI size must be an integer from 1 to 16384");
    return value;
}
function title(value) {
    if (typeof value !== "string" || value.includes("\0"))
        throw new TypeError("GUI title must be a string without NUL");
    const bytes = encoder.encode(value);
    if (bytes.length > 511)
        throw new RangeError("GUI title exceeds 511 UTF-8 bytes");
    return bytes;
}
function iconName(value) {
    if (value === null) return null;
    if (
        typeof value !== "string" ||
        !value ||
        value.includes("\0") ||
        value.includes("/") ||
        value.includes("\\")
    )
        throw new TypeError(
            "GUI icon name must be a themed name without NUL or path separators, or null",
        );
    const bytes = encoder.encode(value);
    if (bytes.length > 511)
        throw new RangeError("GUI icon name exceeds 511 UTF-8 bytes");
    return bytes;
}
function writeMetadataTail(bytes) {
    // Native create and confirm check byte 1151 even for short fields.
    // Prior text or path transfers may have populated this word.
    scratch[287] = 0;
    if (bytes === null) {
        scratch[160] = 0;
        return;
    }
    const target = new Uint8Array(scratch.buffer, 640, 512);
    target.set(bytes);
    target[bytes.length] = 0;
}
// Fixed native slots: 128-byte name, counts, then eight 128-byte rules.
function fileFilters(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 8)
        throw new TypeError("Expected at most eight file filters");
    const string = (value, mime) => {
        if (
            typeof value !== "string" ||
            !value ||
            /[\x00-\x1f\x7f]/.test(value)
        )
            throw new TypeError(
                "Expected nonempty file filter string without control characters",
            );
        if (
            mime &&
            !/^[A-Za-z0-9!#$&^_.+-]+\/(?:[A-Za-z0-9!#$&^_.+-]+|\*)$/.test(value)
        )
            throw new TypeError("Invalid file filter MIME type");
        const bytes = encoder.encode(value);
        if (bytes.length > 127)
            throw new RangeError("File filter exceeds 127 UTF-8 bytes");
        return bytes;
    };
    return Array.from(value, (filter) => {
        if (!filter || typeof filter !== "object")
            throw new TypeError("Expected named file filter");
        const name = string(filter.name, false);
        const patterns = filter.patterns === undefined ? [] : filter.patterns;
        const mimeTypes =
            filter.mimeTypes === undefined ? [] : filter.mimeTypes;
        if (
            !Array.isArray(patterns) ||
            !Array.isArray(mimeTypes) ||
            patterns.length + mimeTypes.length < 1 ||
            patterns.length + mimeTypes.length > 8
        )
            throw new TypeError(
                "Expected one to eight pattern/MIME rules per filter",
            );
        return {
            name,
            patterns: Array.from(patterns, (pattern) => {
                const bytes = string(pattern, false);
                if (pattern.includes("/") || pattern.includes("\\"))
                    throw new TypeError("File patterns must match basenames");
                return bytes;
            }),
            mimeTypes: Array.from(mimeTypes, (mime) => string(mime, true)),
        };
    });
}
function isInputEvent(code) {
    return (
        (code >= 4 && code <= 13) ||
        (code >= 15 && code <= 19) ||
        (code >= 22 && code <= 25)
    );
}
function retireInput(session) {
    if (ready !== null)
        for (let i = readyIndex; i < ready.length; i++) {
            const event = ready[i];
            if (event && event.session === session && isInputEvent(event.code))
                ready[i] = null;
        }
}
function command(op, session) {
    scratch[0] = op;
    scratch[1] = session ? session.slot : 0;
    scratch[2] = session ? session.generation : 0;
    return scratch;
}
function bridgeError(result) {
    if (result === -1)
        throw new Error("GTK initialization failed: no usable display");
    throw new Error("GUI operation failed (" + result + ")");
}
function call() {
    const result = native(scratch);
    if (result < 0) bridgeError(result);
    return result;
}
function callPacket(packet) {
    const result = native(packet);
    if (result < 0) bridgeError(result);
    return result;
}
const poller = {
    active() {
        return count + choosers.size;
    },
    total() {
        return count + choosers.size;
    },
    service() {
        if (count === 0 && choosers.size === 0) return;
        // Unlike poll(), this never takes a native event or replaces the ready list.
        // GTK queues input/close/chooser events for the normal dispatch phase.
        const result = native(servicePacket);
        if (result < 0) {
            if (result === -1)
                throw new Error("GTK initialization failed: no usable display");
            throw new Error("GUI operation failed (" + result + ")");
        }
    },
    poll(timeout, deadline) {
        // An outer runReady owns this enumeration until its last entry. A
        // callback/job may reenter polling; it must not steal or replace it.
        if (ready !== null) return 0;
        if (count === 0 && choosers.size === 0) return 0;
        // Poll/take select their own native slot and ignore the input session
        // header. Keep the scratch's output fields until the next native take.
        scratch[0] = 3;
        // Earlier nonblocking pollers may have consumed the original timeout.
        // The outer loop also supplies its earliest absolute timer deadline,
        // in performance.now() units. Recompute what remains before native
        // dispatch; native dispatch time is then subtracted before sleeping.
        let budget = timeout < 0 ? 10 : Math.min(10, Math.max(0, timeout));
        if (deadline !== undefined)
            budget = Math.min(
                budget,
                Math.max(0, Math.ceil(deadline - performance.now())),
            );
        const viewports = viewportChanges;
        let hasNative = true;
        if (viewports) {
            scratch[5] = 0;
            hasNative = call() !== 0;
        } else {
            scratch[5] = budget;
            if (call() === 0) return 0;
        }
        const first = hasNative ? captureEvent() : null,
            batch = [];
        // Pending viewports precede new input, even while the native queue
        // stays populated. Reserve room for both in the eight-record batch.
        // A terminal event remains exclusive because poll released its slot.
        if (viewports && (!first || first.code !== 1)) {
            const limit = hasNative ? 4 : 8;
            for (const [element, event] of viewports) {
                viewports.delete(element);
                batch.push(event);
                if (batch.length === limit) break;
            }
            if (!viewports.size) viewportChanges = null;
        }
        // Only the first operation services GTK/samples allocations/waits.
        // Buffered takes cannot create work: copy at most eight owned records
        // before any callback, including text borrowed from native storage.
        for (let i = 0; hasNative && i < 8; i++) {
            const event = i === 0 ? first : captureEvent();
            // A completion may precede owner input in this native batch. Drop
            // input captured while modal before delivery can clear ownership.
            if (
                event &&
                !(event.session?.confirmation && isInputEvent(event.code))
            )
                batch.push(event);
            // Ordinary poll alone may release a terminal slot. Dispatch it
            // exclusively, so no earlier callback can reuse that ownership.
            if (batch.length === 8 || i === 7 || (event && event.code === 1))
                break;
            scratch[0] = 14;
            if (call() === 0) break;
        }
        if (batch.length === 0) return 0;
        ready = batch;
        readyIndex = 0;
        return batch.length;
    },
    run(i = 0) {
        if (ready === null || i !== readyIndex) return;
        const event = ready[i];
        ready[i] = null;
        readyIndex++;
        if (readyIndex === ready.length) {
            ready = null;
            readyIndex = 0;
        }
        deliverEvent(event);
    },
};
function captureEvent() {
    const code = scratch[6];
    if (code >= 20 && (code === 20 || code === 27 || code === 28)) {
        return {
            code,
            request: scratch[15],
            value: scratch[12],
            text: decoder.decode(
                new Uint8Array(scratch.buffer, 64, scratch[14]),
            ),
        };
    }
    const session = sessions[scratch[1]];
    if (!session || session.generation !== scratch[2]) return null;
    // Own only the fields consumed by this event kind. Native text is copied
    // before the next take; every record still gets a fresh owned object.
    if (code === 1) return { session, code };
    if (code === 2)
        return { session, code, width: scratch[7], height: scratch[8] };
    if (code === 3) return { session, code, scaleFactor: scratch[9] };
    if (code === 4 || (code >= 7 && code <= 10))
        return {
            session,
            code,
            id: scratch[10],
            epoch: scratch[11],
            value: scratch[12],
            modifiers: scratch[13],
            text: "",
            x: 0,
            y: 0,
        };
    if (code === 12 || code === 14 || code === 26)
        return { session, code, value: scratch[12] };
    if (code >= 15 && code <= 19)
        return {
            session,
            code,
            value: scratch[12],
            modifiers: scratch[13],
            x: scratchView.getFloat32(28, true),
            y: scratchView.getFloat32(32, true),
            dx: code === 15 ? scratchView.getFloat64(64, true) : 0,
            dy: code === 15 ? scratchView.getFloat64(72, true) : 0,
        };
    return {
        session,
        code,
        id: scratch[10],
        epoch: scratch[11],
        value: scratch[12],
        modifiers: scratch[13],
        revision: scratch[9],
        text:
            code === 5
                ? decoder.decode(
                      new Uint8Array(scratch.buffer, 64, scratch[14]),
                  )
                : "",
        // reserve() zeros coordinates; only pointer callbacks write them.
        x:
            code === 11 || code === 13 || (code >= 22 && code <= 24)
                ? scratchView.getFloat32(28, true)
                : 0,
        y:
            code === 11 || code === 13 || (code >= 22 && code <= 24)
                ? scratchView.getFloat32(32, true)
                : 0,
    };
}
function clearViewportChanges(elements) {
    const viewports = viewportChanges;
    if (!viewports) return;
    for (const element of elements) viewports.delete(element);
    if (!viewports.size) viewportChanges = null;
}

function deliverEvent(event) {
    if (!event) return;
    const code = event.code;
    if (code >= 20 && (code === 20 || code === 27 || code === 28)) {
        const work = choosers.get(event.request);
        if (
            !work ||
            work.confirmation !== (code === 27) ||
            !!work.file !== (code === 28)
        )
            return;
        choosers.delete(event.request);
        const valid = work.window._session === work.session && !work.cancelled;
        if (work.session.confirmation === work)
            work.session.confirmation = null;
        if (work.confirmation) {
            work.resolve(valid && event.value === 1 ? "accept" : "cancel");
            return;
        }
        if (valid && event.value)
            work.reject(
                new Error(
                    "GUI " +
                        (work.file ? "file" : "folder") +
                        " selection failed (" +
                        event.value +
                        ")",
                ),
            );
        else work.resolve(valid && event.text ? event.text : null);
        return;
    }
    const session = event.session,
        window = session.window;
    if (sessions[session.slot] !== session || window._session !== session)
        return;
    if (session.confirmation && isInputEvent(code)) return;
    if (code === 21) {
        const element = event.element;
        if (
            !element.disposed &&
            window._scene &&
            window._scene.structure.has(element)
        )
            deliverElementEvent(element, "viewportchange", event);
        return;
    }
    if (code >= 15 && code <= 19) {
        window._scrollInput(event);
        return;
    }
    if (code === 1) {
        sessions[session.slot] = null;
        window._session = null;
        window._active = false;
        window._hasScene = false;
        window._scene = null;
        window._scenePacket = null;
        window._spareScene = null;
        window._sceneProps = null;
        window._syncedShortcuts = false;
        count--;
        window._attached.clear();
        window._scrollDrag = null;
        window._scrollFocus = null;
        clearViewportChanges(window._elements);
    }
    if ((code >= 4 && code <= 12) || code === 25) {
        if (code === 12) {
            const shortcut = window._shortcuts.get(event.value);
            if (shortcut)
                shortcut.listener.call(window, {
                    type: "shortcut",
                    keyval: shortcut.keyval,
                    modifiers: shortcut.modifiers,
                });
            return;
        }
        const target = window._attached.get(event.id);
        if (!target || target.epoch !== event.epoch || target.element.disposed)
            return;
        const element = target.element,
            s = state(element),
            stateEvent = code === 5 || code === 6 || code === 25;
        if (stateEvent && event.revision && event.revision !== s.revision)
            return;
        if (code === 25) {
            if (
                !selectionKind(s.kind) ||
                event.revision !== s.revision ||
                event.value > s.props.items.length
            )
                return;
            event.selectedId = event.value
                ? s.props.items[event.value - 1].id
                : null;
            if (event.selectedId === s.props.selectedId) return;
        }
        if (stateEvent) acceptControlState(element, event, s);
        deliverElementEvent(
            element,
            code === 25 ? "change" : inputTypes[code - 4],
            event,
            s,
        );
        return;
    }
    if (code === 13 || (code >= 22 && code <= 24)) {
        const target = window._attached.get(event.id);
        if (target && target.epoch === event.epoch && !target.element.disposed)
            deliverElementEvent(
                target.element,
                code === 13
                    ? "pointerup"
                    : ["pointermove", "pointerenter", "pointerleave"][
                          code - 22
                      ],
                event,
            );
        return;
    }
    if (code === 14) {
        window._scrollDrag = null;
        window._onEvent({ type: "overflow", dropped: event.value });
        return;
    }
    if (code === 26) {
        window._active = !!event.value;
        window._onEvent({ type: "activation", active: window._active });
        return;
    }
    const detail =
        code === 1
            ? { type: "close" }
            : code === 2
              ? { type: "resize", width: event.width, height: event.height }
              : { type: "scale", scaleFactor: event.scaleFactor };
    if (code === 2) {
        const changed =
            window._width !== event.width || window._height !== event.height;
        window._width = event.width;
        window._height = event.height;
        // GTK reports its first allocation after open() already committed
        // the requested-size scene. Leave that identical scene intact so
        // mapping/AT-SPI initialization need not wait for another layout
        // and packet build (especially under collect-before-every-op GC).
        if (changed) window._render(true);
    }
    if (code === 3) {
        // The initial notification establishes the scale of the logical scene;
        // Cairo applies device scaling during replay. Only later changes can
        // make a previously observed scale stale for a text-only transaction.
        if (window._scaleFactor === undefined)
            window._sceneScaleFactor = event.scaleFactor;
        window._scaleFactor = event.scaleFactor;
    }
    // runReady owns exception handling and the microtask checkpoint.
    window._onEvent(detail);
}
export class Window {
    constructor(options = {}) {
        if (!options || typeof options !== "object")
            throw new TypeError("Expected GUI window options");
        const stacking = options.stacking;
        if (
            stacking !== undefined &&
            stacking !== "native" &&
            stacking !== "scene"
        )
            throw new TypeError("Expected GUI stacking 'native' or 'scene'");
        this._layered = stacking === "scene";
        this._title = title(
            options.title === undefined ? "Nona" : options.title,
        );
        this._width = size(options.width === undefined ? 640 : options.width);
        this._height = size(
            options.height === undefined ? 480 : options.height,
        );
        this._requestedWidth = this._width;
        this._requestedHeight = this._height;
        const { minWidth, minHeight, iconName: icon } = options;
        this._minWidth = minWidth === undefined ? 1 : size(minWidth);
        this._minHeight = minHeight === undefined ? 1 : size(minHeight);
        this._iconName = icon == null ? null : iconName(icon);
        if (
            options.onEvent !== undefined &&
            typeof options.onEvent !== "function"
        )
            throw new TypeError("Expected GUI onEvent function");
        this._onEvent = options.onEvent || function () {};
        this._session = null;
        this._active = false;
        this._disposed = false;
        this._scene = null;
        this._scenePacket = null;
        this._spareScene = null;
        this._sceneProps = null;
        this._root = null;
        this._elements = new Set();
        this._attached = new Map();
        this._shortcuts = new Map();
        this._nextShortcut = 1;
        this._scrollFocus = null;
        this._scrollDrag = null;
    }
    get isOpen() {
        return this._session !== null;
    }
    get isActive() {
        return this._active;
    }
    get title() {
        return decoder.decode(this._title);
    }
    get iconName() {
        return this._iconName ? decoder.decode(this._iconName) : null;
    }
    get minWidth() {
        return this._minWidth;
    }
    get minHeight() {
        return this._minHeight;
    }
    setTitle(value) {
        if (this._disposed) throw new Error("GUI Window is disposed");
        const bytes = title(value);
        if (this._session) {
            command(16, this._session);
            titleBytes.fill(0);
            titleBytes.set(bytes);
            call();
        }
        this._title = bytes;
        return this;
    }
    setIconName(value) {
        if (this._disposed) throw new Error("GUI Window is disposed");
        const bytes = iconName(value);
        if (this._session) {
            command(18, this._session);
            titleBytes.fill(0);
            if (bytes) titleBytes.set(bytes);
            call();
        }
        this._iconName = bytes;
        return this;
    }
    setMinimumSize(width, height) {
        if (this._disposed) throw new Error("GUI Window is disposed");
        size(width);
        size(height);
        if (this._session) {
            command(17, this._session);
            scratch[3] = width;
            scratch[4] = height;
            call();
        }
        this._minWidth = width;
        this._minHeight = height;
        return this;
    }
    open() {
        if (this._disposed) throw new Error("GUI Window is disposed");
        if (this.isOpen) throw new Error("GUI Window is already open");
        // Install the managed ownership path before creating native resources.
        if (!registered) {
            globalThis.__nonaIoLoop(poller);
            registered = true;
        }
        const session = {
            window: this,
            slot: 0,
            generation: 0,
            confirmation: null,
        };
        command(1);
        scratch[3] = this._requestedWidth;
        scratch[4] = this._requestedHeight;
        scratch[10] = this._minWidth;
        scratch[11] = this._minHeight;
        titleBytes.fill(0);
        titleBytes.set(this._title);
        writeMetadataTail(this._iconName);
        call();
        session.slot = scratch[1];
        session.generation = scratch[2];
        sessions[session.slot] = session;
        this._session = session;
        this._active = false;
        this._width = this._requestedWidth;
        this._height = this._requestedHeight;
        this._scaleFactor = undefined;
        count++;
        try {
            this._render();
            this._syncShortcuts();
        } catch (error) {
            this.close();
            throw error;
        }
        return this;
    }
    get root() {
        return this._root;
    }
    inspectSurface() {
        this._requireOpen();
        command(11, this._session);
        scratch.fill(0, 3);
        call();
        return {
            slot: this._session.slot,
            session: this._session.generation,
            mapped: !!scratch[3],
            width: scratch[4],
            height: scratch[5],
            scaleFactor: scratch[6],
            surface: scratch[8].toString(16) + ":" + scratch[7].toString(16),
            frame: scratch[10] * 4294967296 + scratch[9],
            presentationTime: scratch[12] * 4294967296 + scratch[11],
            complete: !!scratch[13],
            backend: decoder.decode(
                new Uint8Array(scratch.buffer, 64, scratch[15]),
            ),
        };
    }
    inspectControl(element) {
        this._requireOpen();
        const s = state(element),
            target = this._attached.get(s.id);
        if (!target || target.element !== element)
            throw new Error("GUI control is not attached");
        command(15, this._session);
        scratch[10] = s.id;
        scratch[11] = target.epoch;
        scratch.fill(0, 16, 62);
        call();
        // Graphene writes float32 border bounds, including signed/fractional
        // origins. These are actual GTK queries, never retained scene bounds.
        const rect = (offset) => ({
            x: scratchView.getFloat32(offset, true),
            y: scratchView.getFloat32(offset + 4, true),
            width: scratchView.getFloat32(offset + 8, true),
            height: scratchView.getFloat32(offset + 12, true),
        });
        const result = {
            id: s.id,
            epoch: target.epoch,
            border: rect(64),
            viewport: rect(80),
            contentOrigin: {
                x: scratchView.getFloat32(96, true),
                y: scratchView.getFloat32(100, true),
            },
        };
        if (scratch[60] === 1)
            result.content = {
                root: rect(104),
                canvas: rect(120),
                border: rect(136),
                viewport: rect(152),
                canvasWindow: rect(168),
                origin: {
                    x: scratchView.getFloat32(184, true),
                    y: scratchView.getFloat32(188, true),
                },
                surfaceToWindow: {
                    x: scratchView.getFloat64(192, true),
                    y: scratchView.getFloat64(200, true),
                },
                window: rect(208),
                rootLocal: rect(224),
                scaleFactor: scratch[61],
            };
        return result;
    }
    _textCommand(op, element) {
        this._requireOpen();
        const s = state(element),
            target = this._attached.get(s.id);
        if (s.kind !== "textview" || !target || target.element !== element)
            throw new Error("GUI textview is not attached");
        command(op, this._session);
        scratch[10] = s.id;
        scratch[11] = target.epoch;
    }
    _textSnapshot(element) {
        this._textCommand(23, element);
        call();
        return {
            anchor: scratch[7],
            caret: scratch[8],
            text: decoder.decode(
                new Uint8Array(scratch.buffer, 64, scratch[14]),
            ),
        };
    }
    _appendText(element, text, trimStart, followEnd) {
        const snapshot = this._textSnapshot(element),
            old = snapshot.text;
        if (
            trimStart > old.length ||
            (trimStart > 0 &&
                old.charCodeAt(trimStart) >= 0xdc00 &&
                old.charCodeAt(trimStart) <= 0xdfff)
        )
            throw new RangeError(
                "GUI trimStart must end at a Unicode scalar boundary",
            );
        if (old.length - trimStart + text.length > 65535)
            throw new RangeError("GUI textview capacity exceeded");
        const s = state(element),
            revision = s.revision + 1;
        if (revision > 2147483647)
            throw new RangeError("GUI text revisions exhausted");
        // Allocate every managed result before borrowing/mutating native state.
        const props = { ...s.props, text: old.slice(trimStart) + text },
            bytes = encoder.encode(text);
        this._textCommand(24, element);
        scratch[3] = trimStart;
        scratch[4] = followEnd ? 1 : 0;
        scratch[9] = revision;
        scratch[14] = bytes.length;
        const raw = new Uint8Array(scratch.buffer);
        raw.set(bytes, 64);
        raw[64 + bytes.length] = 0;
        call();
        s.props = props;
        s.propsFrozen = false;
        s.revision = revision;
        invalidateLayout(s);
        // The displayed geometry still owns input. Its packet contains the old
        // text/revision, so a later render must rebuild from current controls.
        this._scenePacket = null;
        this._spareScene = null;
        this._sceneProps = null;
    }
    writeClipboardText(text) {
        this._requireOpen();
        unicodeText(text, 1048576);
        const bytes = encoder.encode(text);
        // Clipboard transfer has its own capacity, independent of polling and
        // attached textviews. Prepare everything before replacing the provider.
        const packet = new Uint32Array(
            Math.max(160, Math.ceil((bytes.length + 65) / 4)),
        );
        packet[0] = 25;
        packet[1] = this._session.slot;
        packet[2] = this._session.generation;
        packet[14] = bytes.length;
        const raw = new Uint8Array(packet.buffer);
        raw.set(bytes, 64);
        raw[64 + bytes.length] = 0;
        callPacket(packet);
        return this;
    }
    setRoot(element) {
        if (this._disposed) throw new Error("GUI Window is disposed");
        setWindowRoot(this, element);
        return this;
    }
    _render(geometryOnly = false, fresh = false) {
        try {
            return this._renderCandidate(geometryOnly, fresh);
        } catch (error) {
            if (!fresh && sceneWriterOverflow(error))
                return this._renderCandidate(false, true);
            throw error;
        }
    }
    _renderCandidate(geometryOnly, fresh) {
        if (this._deferGuiRender || !this._session) return;
        // Empty windows need no drawing widget until their first root.
        if (!this._root && !this._hasScene) return;
        geometryOnly =
            geometryOnly && !this._layered && this._scenePacket !== null;
        serviceScene();
        let result =
            !fresh &&
            geometryOnly &&
            this._scene &&
            scene(
                this._root,
                this._width,
                this._height,
                this._scene,
                this._scenePacket,
            );
        if (!result)
            result = scene(
                this._root,
                this._width,
                this._height,
                null,
                null,
                fresh || this._layered
                    ? null
                    : createSceneWriter(
                          this._scenePacket ? this._scene : null,
                          this._scenePacket,
                          this._sceneWidth,
                          this._sceneHeight,
                          this._spareScene,
                          this._sceneProps,
                      ),
                this._layered,
            );
        const prepared =
            result.attachments && result.attachmentsSource === this._attached;
        const attached = prepared ? result.attachments : new Map();
        result.controls =
            result.packet || result.writer ? result.controlBounds : [];
        if (!prepared)
            for (let i = 0; i < result.controlBounds.length; i++) {
                serviceScene();
                const bounds = result.controlBounds[i],
                    element = bounds.element,
                    s = bounds.control,
                    p = s.props;
                const kind =
                    s.kind === "button"
                        ? 0
                        : s.kind === "entry"
                          ? 1
                          : s.kind === "toggle"
                            ? 2
                            : s.kind === "password"
                              ? 4
                              : s.kind === "dropdown"
                                ? 6
                                : s.kind === "list"
                                  ? 7
                                  : prepareTextviewControl();
                if (i >= 128 || s.id > 2147483647 || s.revision > 2147483647)
                    throw new RangeError("GUI control capacity exceeded");
                const old = this._attached.get(s.id),
                    epoch = old ? old.epoch : s.epoch + 1;
                if (epoch > 2147483647)
                    throw new RangeError("GUI control generations exhausted");
                // Props are immutable snapshots of what this attachment committed,
                // unlike current state which native input can already have changed.
                attached.set(
                    s.id,
                    old &&
                        old.element === element &&
                        old.epoch === epoch &&
                        old.props === p
                        ? old
                        : { element, epoch, props: p },
                );
                if (result.packet) {
                    bounds.epoch = epoch;
                    bounds.previousProps =
                        old && old.element === element && old.epoch === epoch
                            ? old.props
                            : null;
                    continue;
                }
                // Native stacking only needs scalars. Avoid a temporary clip
                // rectangle per control on every geometry publication.
                const visible = bounds.visible,
                    clip = bounds.clip,
                    x = visible ? visible.x : Math.max(bounds.x, clip.x),
                    y = visible ? visible.y : Math.max(bounds.y, clip.y),
                    width = visible
                        ? visible.width
                        : Math.max(
                              0,
                              Math.min(
                                  bounds.x + bounds.width,
                                  clip.x + clip.width,
                              ) - x,
                          ),
                    height = visible
                        ? visible.height
                        : Math.max(
                              0,
                              Math.min(
                                  bounds.y + bounds.height,
                                  clip.y + clip.height,
                              ) - y,
                          );
                const allocation = result.layered
                    ? deviceBounds(bounds, 1)
                    : bounds;
                const args = [
                    s.id,
                    epoch,
                    allocation.x,
                    allocation.y,
                    allocation.width,
                    allocation.height,
                    kind >= 6 ? selectionOrdinal(p) : p.checked ? 1 : 0,
                    p.enabled ? 1 : 0,
                    s.revision,
                    x,
                    y,
                    width,
                    height,
                    s.kind === "textview"
                        ? (p.editable ? 1 : 0) + (p.wrap ? 2 : 0)
                        : 0,
                ];
                if (result.writer)
                    result.writer.push(
                        10 + kind,
                        args,
                        p.text,
                        p.accessibleName ||
                            (s.kind === "password" ? "" : p.text),
                        s.kind === "button" ? p.src || "" : "",
                    );
                else {
                    result.controls.push({
                        op: 10 + kind,
                        appearance: p.appearance,
                        kind: s.kind,
                        args,
                        text: p.text,
                        family:
                            p.accessibleName ||
                            (s.kind === "password" ? "" : p.text),
                        font:
                            kind >= 6
                                ? selectionPayload(p)
                                : s.kind === "button"
                                  ? p.src || ""
                                  : "",
                    });
                }
            }
        const { pointers, accessibleBounds, viewportCount } = sceneInputBounds(
            result,
            sceneClip,
            serviceScene,
        );
        const pointerCount = pointers ? pointers.length : 0;
        result.pointers = pointerCount ? [] : null;
        for (let i = 0; i < pointerCount; i++) {
            const region = pointers[i],
                s = region.state,
                old = this._attached.get(s.id),
                epoch = old ? old.epoch : s.epoch + 1;
            if (s.id > 2147483647 || epoch > 2147483647)
                throw new RangeError("GUI pointer generations exhausted");
            attached.set(s.id, {
                element: region.element,
                epoch,
                props: s.props,
            });
            const c = region.clip;
            result.pointers.push({
                op: 15,
                args: [
                    s.id,
                    epoch,
                    c.x,
                    c.y,
                    c.width,
                    c.height,
                    s.props.dragCapture ? 1 : 0,
                ],
            });
        }
        let candidate =
            result.packet &&
            reflowScenePacket(
                result,
                this._scene,
                this._scenePacket,
                this._session,
            );
        if (result.packet && !candidate) {
            this._render();
            return;
        }
        if (!candidate) candidate = scenePacket(result, this._session);
        const packet = candidate.packet;
        packet[15] = viewportCount;
        serviceScene();
        let submission;
        try {
            submission = accessibleScenePacket(
                packet,
                accessibleBounds,
                candidate.scene.textRecords,
                candidate.scene.structure,
            );
        } catch (error) {
            if (
                fresh ||
                !sceneWriterOverflow(error) ||
                (!result.packet && !result.writer)
            )
                throw error;
            this._render(false, true);
            return;
        }
        const status = native(submission);
        if (status < 0)
            throw new Error("GUI scene update failed (" + status + ")");
        const viewports = publishBounds(result);
        for (let i = 0; i < pointerCount; i++) {
            const region = pointers[i];
            region.state.epoch = attached.get(region.state.id).epoch;
        }
        if (!prepared)
            for (let i = 0; i < result.controlBounds.length; i++) {
                const s = result.controlBounds[i].control;
                s.epoch = attached.get(s.id).epoch;
            }
        this._attached = attached;
        this._hasScene = true;
        // A bounded second snapshot permits returning to a detached subtree.
        // It contains only previously committed work, never hidden pre-rendering.
        // Rotate the override map on full success: retained edits may mutate
        // only the new current map, never a source archived for future reuse.
        if (!this._layered && !geometryOnly && this._scenePacket)
            this._spareScene = {
                retained: this._scene,
                previous: this._scenePacket,
                width: this._sceneWidth,
                height: this._sceneHeight,
                props: this._sceneProps,
            };
        if (!geometryOnly)
            this._sceneProps = result.committedProps || new Map();
        candidate.scene.attachments = attached;
        this._scene = candidate.scene;
        this._scenePacket = packet;
        this._sceneWidth = this._width;
        this._sceneHeight = this._height;
        this._sceneScaleFactor = this._scaleFactor;
        this._publishViewports(viewports);
    }
    _renderText(element) {
        if (!this._session) {
            invalidateLayout(state(element));
            return;
        }
        // A resize observation updates dimensions before recording can fail.
        // Retry layout rather than reusing geometry from the older viewport.
        if (
            this._sceneWidth !== this._width ||
            this._sceneHeight !== this._height ||
            this._sceneScaleFactor !== this._scaleFactor
        ) {
            invalidateLayout(state(element));
            this._render();
            return;
        }
        const props = state(element).props,
            candidate =
                this._scenePacket &&
                textScenePacket(this._scene, this._scenePacket, element, props);
        if (!candidate) {
            invalidateLayout(state(element));
            // Detached elements retain their owner for disposal, but they do
            // not affect the current recording. Invalidate the detached layout
            // so reattaching cannot reuse stale sizing or paint.
            if (!this._scene || this._scene.structure.has(element))
                this._render();
            return;
        }
        serviceScene();
        let status;
        try {
            status = native(
                editAccessibleScenePacket(
                    candidate,
                    this._scenePacket,
                    element,
                    props,
                ),
            );
        } catch (error) {
            if (!sceneWriterOverflow(error)) throw error;
            invalidateLayout(state(element));
            this._render(false, true);
            return;
        }
        if (status < 0)
            throw new Error("GUI scene update failed (" + status + ")");
        this._scene = candidate.scene;
        this._scenePacket = candidate.packet;
        // Record this successful input snapshot without rewriting published
        // text metadata on every small paint. Full transactions archive/rotate
        // this map; failed recording never changes it.
        this._sceneProps.set(element, props);
    }
    _renderScroll(element) {
        if (!this._session) return;
        const props = state(element).props,
            candidate =
                this._scenePacket &&
                this._sceneWidth === this._width &&
                this._sceneHeight === this._height &&
                this._sceneScaleFactor === this._scaleFactor &&
                scrollScenePacket(
                    this._scene,
                    this._scenePacket,
                    element,
                    props,
                );
        if (!candidate) {
            invalidateLayout(state(element));
            this._render();
            return;
        }
        serviceScene();
        let submission;
        try {
            submission = accessibleScenePacket(
                candidate.packet,
                candidate.scene.bounds,
                candidate.scene.textRecords,
                candidate.scene.structure,
            );
        } catch (error) {
            if (!sceneWriterOverflow(error)) throw error;
            invalidateLayout(state(element));
            this._render(false, true);
            return;
        }
        const status = native(submission);
        if (status < 0)
            throw new Error("GUI scene update failed (" + status + ")");
        const viewports = publishBounds(candidate);
        this._scene = candidate.scene;
        this._scenePacket = candidate.packet;
        this._sceneProps.set(element, state(element).props);
        this._publishViewports(viewports);
    }
    _publishViewports(bounds) {
        if (!bounds) return;
        for (let i = 0; i < bounds.length; i++) {
            const b = bounds[i],
                s = state(b.element),
                old = s.viewport,
                next = b.viewport || null;
            s.viewport = next;
            if (
                old === next ||
                (old &&
                    next &&
                    Object.keys(next).every((key) => old[key] === next[key]))
            )
                continue;
            if (next) this._sceneProps.set(b.element, s.props);
            const listeners = s.listeners?.get("viewportchange");
            if (listeners?.first || listeners?.many?.size) {
                if (!viewportChanges) viewportChanges = new Map();
                viewportChanges.set(b.element, {
                    code: 21,
                    session: this._session,
                    element: b.element,
                    viewport: next,
                });
            }
        }
    }
    _focus(element) {
        this._requireOpen();
        if (this._session.confirmation)
            throw new Error("GUI confirmation owns focus");
        const target = this._attached.get(element.id);
        if (
            !target &&
            state(element).props.scroll &&
            this._scene &&
            this._scene.structure.has(element)
        ) {
            command(7, this._session);
            scratch[10] = 0;
            scratch[11] = 0;
            call();
            this._scrollFocus = element;
            return;
        }
        if (!target) throw new Error("GUI control is not attached");
        command(7, this._session);
        scratch[10] = element.id;
        scratch[11] = target.epoch;
        call();
    }
    _scrollInput(event) {
        const scene = this._scene;
        if (!scene) return;
        const attached = (element) =>
            element &&
            !element.disposed &&
            scene.structure.has(element) &&
            state(element).props.scroll;
        const frameFor = (element) =>
            scene.bounds.find((b) => b.element === element && b.viewport);
        const inside = (r, x, y) =>
            r[2] > 0 &&
            r[3] > 0 &&
            x >= r[0] &&
            y >= r[1] &&
            x < r[0] + r[2] &&
            y < r[1] + r[3];
        let trackAxis,
            bodyFocus = null;
        const hit = () => {
            if (scene.hitOrder) {
                for (let i = scene.hitOrder.length - 1; i >= 0; i--) {
                    const target = scene.hitOrder[i],
                        r = target.region;
                    if (
                        inside([r.x, r.y, r.width, r.height], event.x, event.y)
                    ) {
                        // GTK picks through passive bodies. Keep the top one
                        // for keyboard focus only if the press reaches canvas.
                        if (target.wheelOnly && event.code === 16) {
                            bodyFocus ||= target.element;
                            continue;
                        }
                        trackAxis = target.axis;
                        return target.element;
                    }
                }
                return null;
            }
            let element = null;
            for (let i = scene.bounds.length - 1; i >= 0; i--) {
                const b = scene.bounds[i],
                    c = b.inheritedClip;
                if (
                    b.viewport &&
                    inside([b.x, b.y, b.width, b.height], event.x, event.y) &&
                    inside([c.x, c.y, c.width, c.height], event.x, event.y)
                ) {
                    element = b.element;
                    break;
                }
            }
            // Ancestor tracks paint after their descendants. Resolve those
            // overlays last, just as the renderer does, so nested content
            // cannot steal a press or wheel record on a visible outer track.
            for (
                let ancestor = element && state(element).parent;
                ancestor;
                ancestor = state(ancestor).parent
            ) {
                const b = frameFor(ancestor);
                if (b && scrollBars(b).some((r) => inside(r, event.x, event.y)))
                    element = ancestor;
            }
            return element;
        };
        const move = (element, dx, dy) => {
            // One owner per gesture record. At an edge, the closest scrolling
            // ancestor which can move owns the record; residual deltas do not
            // move another container or a sibling behind the hit target.
            for (
                let current = element;
                current;
                current = state(current).parent
            ) {
                const b = frameFor(current);
                if (!b) continue;
                const v = b.viewport,
                    x = Math.max(0, Math.min(v.maxScrollX, v.scrollX + dx)),
                    y = Math.max(0, Math.min(v.maxScrollY, v.scrollY + dy));
                if (x !== v.scrollX || y !== v.scrollY) {
                    current.scrollTo(x, y);
                    return;
                }
            }
        };
        if (event.code === 15) {
            let dx = event.dx,
                dy = event.dy;
            if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
            if (event.modifiers & 1 && dx === 0) {
                dx = dy;
                dy = 0;
            }
            // GDK_SCROLL_UNIT_WHEEL=0; SURFACE=1 is already logical pixels.
            const unit = event.value === 1 ? 1 : 48;
            move(hit(), dx * unit, dy * unit);
        } else if (event.code === 16) {
            this._scrollDrag = null;
            const element = hit();
            if (!element) {
                this._scrollFocus = bodyFocus;
                return;
            }
            const b = frameFor(element);
            this._scrollFocus = b ? element : null;
            if (!b) return;
            const v = b.viewport,
                bars = scrollBars(b);
            for (let axis = 0; axis < 2; axis++) {
                const track = bars[axis * 2],
                    thumb = bars[axis * 2 + 1],
                    coordinate = axis === 0 ? event.x : event.y;
                if (
                    scene.hitOrder
                        ? trackAxis !== axis
                        : !inside(track, event.x, event.y)
                )
                    continue;
                // The winning track already covers the cross axis. Keep drag
                // travel fractional even when the thumb owns an edge pixel.
                if (
                    scene.hitOrder
                        ? coordinate >= Math.floor(thumb[axis]) &&
                          coordinate < Math.ceil(thumb[axis] + thumb[axis + 2])
                        : inside(thumb, event.x, event.y)
                )
                    this._scrollDrag = {
                        element,
                        axis,
                        offset: axis === 0 ? v.scrollX : v.scrollY,
                        travel: track[axis + 2] - thumb[axis + 2],
                        maximum: axis === 0 ? v.maxScrollX : v.maxScrollY,
                    };
                else {
                    const distance =
                        (coordinate < thumb[axis] ? -1 : 1) *
                        (axis === 0 ? v.viewportWidth : v.viewportHeight) *
                        0.9;
                    move(
                        element,
                        axis === 0 ? distance : 0,
                        axis === 1 ? distance : 0,
                    );
                }
                return;
            }
        } else if (event.code === 17 || event.code === 18) {
            const drag = this._scrollDrag;
            if (event.code === 18) this._scrollDrag = null;
            if (!drag || !attached(drag.element) || drag.travel <= 0) return;
            const v = frameFor(drag.element).viewport,
                delta = drag.axis === 0 ? event.x : event.y,
                position = Math.max(
                    0,
                    Math.min(
                        drag.maximum,
                        drag.offset + (delta * drag.maximum) / drag.travel,
                    ),
                );
            drag.element.scrollTo(
                drag.axis === 0 ? position : v.scrollX,
                drag.axis === 1 ? position : v.scrollY,
            );
        } else if (event.code === 19) {
            const element = attached(this._scrollFocus)
                ? this._scrollFocus
                : (scene.bounds.find((b) => b.viewport) || {}).element;
            if (!element) return;
            const v = frameFor(element).viewport,
                key = event.value;
            move(
                element,
                key === 65361 ? -48 : key === 65363 ? 48 : 0,
                key === 65362
                    ? -48
                    : key === 65364
                      ? 48
                      : key === 65365
                        ? -v.viewportHeight * 0.9
                        : key === 65366
                          ? v.viewportHeight * 0.9
                          : key === 65360
                            ? -v.scrollY
                            : key === 65367
                              ? v.maxScrollY - v.scrollY
                              : 0,
            );
        }
    }
    chooseFolder(options = {}) {
        return this._choose(options, false);
    }
    chooseFile(options = {}) {
        return this._choose(options, true);
    }
    _choose(options, file) {
        this._requireOpen();
        const session = this._session;
        if (session.confirmation)
            return Promise.reject(new Error("GUI confirmation is pending"));
        if (!options || typeof options !== "object")
            throw new TypeError("Expected folder chooser options");
        const filters = file ? fileFilters(options.filters) : [];
        const caption = title(
            options.title === undefined
                ? file
                    ? "Select file"
                    : "Select folder"
                : options.title,
        );
        const folder =
            options.initialFolder === undefined ? "" : options.initialFolder;
        if (
            typeof folder !== "string" ||
            folder.includes("\0") ||
            (folder && folder[0] !== "/")
        )
            throw new TypeError("Expected an absolute local initialFolder");
        const path = encoder.encode(folder);
        if (path.length > 4095 || nextChooser > 2147483647)
            throw new RangeError("GUI chooser limit exceeded");
        // Option getters can close/reopen the owner or start another dialog.
        this._requireOpen();
        if (this._session !== session)
            throw new Error(
                "GUI Window session changed while reading dialog options",
            );
        if (session.confirmation)
            return Promise.reject(new Error("GUI confirmation is pending"));
        if (file)
            for (const work of choosers.values())
                if (work.session === session)
                    return Promise.reject(
                        new Error("GUI owner already has a pending dialog"),
                    );
        const request = nextChooser++;
        return new Promise((resolve, reject) => {
            const work = {
                window: this,
                session,
                resolve,
                reject,
                cancelled: false,
                confirmation: false,
                file,
            };
            try {
                choosers.set(request, work);
                if (file) {
                    session.confirmation = work;
                    retireInput(session);
                }
                command(file ? 21 : 8, session);
                scratch[15] = request;
                titleBytes.fill(0);
                titleBytes.set(caption);
                const bytes = new Uint8Array(scratch.buffer, 640, 4096);
                bytes.fill(0);
                bytes.set(path);
                if (file) {
                    const packet = (filePacket ||= new Uint32Array(4096));
                    packet.fill(0);
                    packet.set(scratch.subarray(0, 1184));
                    packet[10] = filters.length;
                    for (let i = 0; i < filters.length; i++) {
                        const filter = filters[i],
                            offset = 4800 + i * 1168;
                        new Uint8Array(packet.buffer, offset, 128).set(
                            filter.name,
                        );
                        packet[(offset + 128) / 4] = filter.patterns.length;
                        packet[(offset + 132) / 4] = filter.mimeTypes.length;
                        const rules = filter.patterns.concat(filter.mimeTypes);
                        for (let j = 0; j < rules.length; j++)
                            new Uint8Array(
                                packet.buffer,
                                offset + 144 + j * 128,
                                128,
                            ).set(rules[j]);
                    }
                    callPacket(packet);
                } else call();
            } catch (error) {
                choosers.delete(request);
                if (session.confirmation === work) session.confirmation = null;
                reject(error);
            }
        });
    }
    cancelFolder() {
        for (const [request, work] of choosers)
            if (
                work.window === this &&
                !work.confirmation &&
                !work.file &&
                !work.cancelled
            ) {
                command(9);
                scratch[15] = request;
                call();
                work.cancelled = true;
            }
        return this;
    }
    cancelFile() {
        for (const [request, work] of choosers)
            if (work.window === this && work.file && !work.cancelled) {
                command(22);
                scratch[15] = request;
                call();
                work.cancelled = true;
            }
        return this;
    }
    confirm(options = {}) {
        this._requireOpen();
        const session = this._session;
        if (!options || typeof options !== "object")
            throw new TypeError("Expected confirmation options");
        const message = title(
            options.message === undefined ? "Confirm action?" : options.message,
        );
        const detail = title(
            options.detail === undefined ? "" : options.detail,
        );
        // Do not transfer a request to a session created by an option getter.
        this._requireOpen();
        if (this._session !== session)
            throw new Error(
                "GUI Window session changed while reading dialog options",
            );
        // Reject rather than cancelling/replacing a native dialog. Even a
        // cancelled chooser retains ownership until its completion is consumed.
        for (const work of choosers.values())
            if (work.session === session)
                return Promise.reject(
                    new Error("GUI owner already has a pending dialog"),
                );
        if (nextChooser > 2147483647)
            throw new RangeError("GUI dialog limit exceeded");
        const request = nextChooser++;
        return new Promise((resolve, reject) => {
            const work = {
                window: this,
                session,
                resolve,
                reject,
                cancelled: false,
                confirmation: true,
            };
            try {
                choosers.set(request, work);
                session.confirmation = work;
                // Completion cannot revive copied input, even when delivered
                // before the outer batch finishes.
                retireInput(session);
                command(19, session);
                scratch[15] = request;
                titleBytes.fill(0);
                titleBytes.set(message);
                writeMetadataTail(detail);
                call();
            } catch (error) {
                choosers.delete(request);
                if (session.confirmation === work) session.confirmation = null;
                reject(error);
            }
        });
    }
    cancelConfirmation() {
        for (const [request, work] of choosers)
            if (work.window === this && work.confirmation && !work.cancelled) {
                command(20);
                scratch[15] = request;
                call();
                work.cancelled = true;
            }
        return this;
    }
    addShortcut(keyval, modifiers, listener) {
        if (
            !Number.isInteger(keyval) ||
            keyval < 1 ||
            keyval > 0x10ffffff ||
            !Number.isInteger(modifiers) ||
            modifiers < 0 ||
            modifiers & ~0x1c00000d ||
            typeof listener !== "function" ||
            this._shortcuts.size >= 32 ||
            this._nextShortcut > 2147483647 ||
            this._disposed
        )
            throw new TypeError("Invalid GUI shortcut");
        const id = this._nextShortcut++;
        this._shortcuts.set(id, { keyval, modifiers, listener });
        try {
            this._syncShortcuts();
        } catch (error) {
            this._shortcuts.delete(id);
            throw error;
        }
        return () => {
            if (this._shortcuts.delete(id)) this._syncShortcuts();
        };
    }
    _syncShortcuts() {
        if (!this.isOpen) return;
        if (this._shortcuts.size === 0 && !this._syncedShortcuts) return;
        command(10, this._session);
        scratch[10] = this._shortcuts.size;
        let index = 16;
        for (const [id, shortcut] of this._shortcuts) {
            scratch[index++] = id;
            scratch[index++] = shortcut.keyval;
            scratch[index++] = shortcut.modifiers;
        }
        call();
        this._syncedShortcuts = true;
    }
    _requireOpen() {
        if (this._disposed) throw new Error("GUI Window is disposed");
        if (!this.isOpen) throw new Error("GUI Window is not open");
    }
    show() {
        this._requireOpen();
        command(4, this._session);
        call();
        return this;
    }
    hide() {
        this._requireOpen();
        command(26, this._session);
        call();
        this._scrollDrag = null;
        return this;
    }
    resize(width, height) {
        this._requireOpen();
        size(width);
        size(height);
        command(5, this._session);
        scratch[3] = width;
        scratch[4] = height;
        call();
        // GTK may ignore this request. Only resize observations change the
        // dimensions used by retained layout and subsequent element updates.
        this._requestedWidth = width;
        this._requestedHeight = height;
        return this;
    }
    close() {
        const session = this._session;
        if (session === null) return;
        this.cancelFolder();
        this.cancelFile();
        this.cancelConfirmation();
        // The exclusive terminal from ordinary poll already released its slot.
        const takenClose =
            ready !== null &&
            ready.length === 1 &&
            ready[0] &&
            ready[0].session === session &&
            ready[0].code === 1;
        if (!takenClose) {
            command(2, session);
            call();
        }
        sessions[session.slot] = null;
        this._session = null;
        this._active = false;
        this._hasScene = false;
        this._scene = null;
        this._scenePacket = null;
        this._spareScene = null;
        this._sceneProps = null;
        this._syncedShortcuts = false;
        this._attached.clear();
        this._scrollDrag = null;
        this._scrollFocus = null;
        clearViewportChanges(this._elements);
        count--;
        // Keep the enumeration intact for other windows. Identity checks at
        // dispatch reject this session's remaining records after close/reopen.
    }
    dispose() {
        this.close();
        disposeWindowElements(this);
        this._disposed = true;
        this._shortcuts.clear();
    }
}
