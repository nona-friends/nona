import {
    Element,
    state,
    invalidateRestoredLayout,
    unicodeText,
} from "nona:internal/gui-elements";

function virtualInteger(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max)
        throw new RangeError("Virtual view integer outside supported range");
    return value;
}
function virtualControls(element, result = []) {
    const s = state(element);
    if (["button", "entry", "toggle", "password", "textview"].includes(s.kind))
        result.push(element);
    for (const child of s.children) virtualControls(child, result);
    return result;
}
// One retained/native scene commit for a viewport update. Roll back managed
// properties and ownership if validation, the row updater or native staging fails.
// User row callbacks must be synchronous and must not reenter the window.
function virtualCommit(root, edit) {
    const owner = state(root).owner,
        saved = [],
        owned = owner ? new Set(owner._elements) : null;
    if (owner && owner._deferGuiRender)
        throw new Error("Virtual view update is already in progress");
    const save = (element) => {
        const s = state(element);
        saved.push([element, { ...s }]);
        for (const child of s.children) save(child);
    };
    save(root);
    if (owner) owner._deferGuiRender = true;
    try {
        edit();
        if (owner) {
            owner._deferGuiRender = false;
            owner._render();
        }
    } catch (error) {
        for (const [element, snapshot] of saved)
            Object.assign(state(element), snapshot);
        if (owner) {
            owner._elements = owned;
            owner._deferGuiRender = false;
        }
        invalidateRestoredLayout(state(root));
        throw error;
    }
}

export class VirtualList {
    constructor(options) {
        if (
            !options ||
            typeof options.key !== "function" ||
            typeof options.createRow !== "function" ||
            (options.updateRow !== undefined &&
                typeof options.updateRow !== "function")
        )
            throw new TypeError(
                "VirtualList requires key and createRow callbacks",
            );
        this._rowHeight = virtualInteger(
            options.rowHeight === undefined ? 40 : options.rowHeight,
            16,
            16384,
        );
        this._overscan = virtualInteger(
            options.overscan === undefined ? 1 : options.overscan,
            0,
            8,
        );
        this._maxRows = virtualInteger(
            options.maxRows === undefined ? 32 : options.maxRows,
            3,
            128,
        );
        this._key = options.key;
        this._create = options.createRow;
        this._update = options.updateRow;
        this._items = [];
        this._indices = new Map();
        this._rows = new Map();
        this._focus = null;
        this._focusedControl = null;
        this._selection = null;
        this._selectionChanged = false;
        this._removers = [];
        this._dead = false;
        this._busy = false;
        this._follow = false;
        const height = virtualInteger(
                options.height === undefined ? 240 : options.height,
                1,
                16384,
            ),
            contentWidth = virtualInteger(
                options.contentWidth === undefined ? 600 : options.contentWidth,
                1,
                1048576,
            );
        this._surface = new Element("stack", {
            width: contentWidth,
            height: 0,
        });
        this.root = new Element(
            "stack",
            {
                width: options.width === undefined ? "fill" : options.width,
                height,
                scroll: true,
            },
            [this._surface],
        );
        this._removers.push(
            this.root.on("viewportchange", () => {
                if (!this._dead) this.refresh();
            }),
        );
        state(this.root).releaseVirtual = () => this._release();
        try {
            this.setItems(options.items === undefined ? [] : options.items);
        } catch (error) {
            this.dispose();
            throw error;
        }
    }
    _check() {
        if (this._dead || this.root.disposed)
            throw new Error("Virtual view is disposed");
        if (this._busy)
            throw new Error("Virtual view update is already in progress");
    }
    get items() {
        return this._items.slice();
    }
    get focus() {
        return this._focus ? { ...this._focus } : null;
    }
    get selection() {
        return this._selection ? { ...this._selection } : null;
    }
    get mountedCount() {
        return this._rows.size;
    }
    get follow() {
        return this._follow;
    }
    setFollow(value) {
        this._check();
        if (typeof value !== "boolean")
            throw new TypeError("Expected follow boolean");
        const previous = this._follow;
        this._follow = value;
        try {
            if (value) this.scrollToIndex(Math.max(0, this._items.length - 1));
        } catch (error) {
            this._follow = previous;
            throw error;
        }
        return this;
    }
    // Input records are immutable snapshots. Replacing a record with the same
    // key calls updateRow on the retained row, never rebinds another item's widget.
    setItems(items) {
        this._check();
        if (!Array.isArray(items))
            throw new TypeError("Expected virtual items array");
        if (items.length * this._rowHeight > 1048576)
            throw new RangeError(
                "Virtual content exceeds 1048576 pixels; page the data",
            );
        const next = items.slice(),
            indices = new Map();
        for (let i = 0; i < next.length; i++) {
            const key = this._key(next[i]);
            if (
                !(
                    typeof key === "string" ||
                    (typeof key === "number" && Number.isFinite(key))
                ) ||
                indices.has(key)
            )
                throw new TypeError(
                    "Virtual item keys must be unique strings or finite numbers",
                );
            indices.set(key, i);
        }
        const p = this.root.properties,
            oldIndex = Math.floor(p.scrollY / this._rowHeight),
            anchor = this._items[oldIndex],
            anchorKey = anchor === undefined ? null : this._key(anchor);
        let y = p.scrollY;
        if (this._follow) y = 1048576;
        else if (indices.has(anchorKey))
            y =
                indices.get(anchorKey) * this._rowHeight +
                (p.scrollY % this._rowHeight);
        this._reconcile(next, indices, p.scrollX, y);
        return this;
    }
    refresh() {
        this._check();
        const p = this.root.properties;
        this._reconcile(this._items, this._indices, p.scrollX, p.scrollY);
        return this;
    }
    scrollToIndex(index) {
        this._check();
        virtualInteger(index, 0, Math.max(0, this._items.length - 1));
        const p = this.root.properties;
        this._reconcile(
            this._items,
            this._indices,
            p.scrollX,
            index * this._rowHeight,
        );
        return this;
    }
    focusItem(key, part = 0) {
        this._check();
        if (!this._indices.has(key))
            throw new RangeError("Unknown virtual item");
        virtualInteger(part, 0, 127);
        const index = this._indices.get(key),
            p = this.root.properties,
            height = this.root.viewport
                ? this.root.viewport.viewportHeight
                : p.height;
        let y = p.scrollY;
        if (index * this._rowHeight < y) y = index * this._rowHeight;
        else if ((index + 1) * this._rowHeight > y + height)
            y = (index + 1) * this._rowHeight - height;
        this._reconcile(this._items, this._indices, p.scrollX, y);
        const row = this._rows.get(key),
            control = row.controls[part];
        if (!control) throw new RangeError("Unknown virtual control");
        // Horizontal navigation also reveals wide SQL cells.
        const bounds = control.bounds,
            viewport = this.root.viewport;
        if (bounds && viewport) {
            const rootBounds = this.root.bounds;
            let x = viewport.scrollX;
            if (bounds.x < rootBounds.x) x += bounds.x - rootBounds.x;
            else if (
                bounds.x + bounds.width >
                rootBounds.x + viewport.viewportWidth
            )
                x +=
                    bounds.x +
                    bounds.width -
                    rootBounds.x -
                    viewport.viewportWidth;
            this.root.scrollTo(Math.max(0, x), this.root.properties.scrollY);
        }
        control.focus();
        this._focusedControl = control;
        this._focus = { key, part };
        return this;
    }
    moveFocus(rows, parts = 0) {
        this._check();
        virtualInteger(rows, -1048576, 1048576);
        virtualInteger(parts, -128, 128);
        if (!this._items.length) return this;
        const old = this._focus,
            index =
                old && this._indices.has(old.key)
                    ? this._indices.get(old.key)
                    : 0,
            target = Math.max(
                0,
                Math.min(this._items.length - 1, index + rows),
            ),
            key = this._key(this._items[target]);
        this.scrollToIndex(target);
        const count = this._rows.get(key).controls.length;
        if (count)
            this.focusItem(
                key,
                Math.max(0, Math.min(count - 1, (old ? old.part : 0) + parts)),
            );
        return this;
    }
    bindNavigation(window) {
        this._check();
        // Explicit capture avoids fighting GTK's text selection/caret keys.
        const removers = [
            window.addShortcut(65362, 12, () => this.moveFocus(-1)),
            window.addShortcut(65364, 12, () => this.moveFocus(1)),
            window.addShortcut(65361, 12, () => this.moveFocus(0, -1)),
            window.addShortcut(65363, 12, () => this.moveFocus(0, 1)),
        ];
        const remove = () => {
            for (const stop of removers) stop();
        };
        this._removers.push(remove);
        return remove;
    }
    captureSelection() {
        this._check();
        this._captureSelection();
        return this.selection;
    }
    clearSelection() {
        this._check();
        this._selection = null;
        this._selectionChanged = false;
        return this;
    }
    _captureSelection() {
        const f = this._focus,
            row = f && this._rows.get(f.key),
            control = row && row.controls[f.part],
            owner = state(this.root).owner;
        if (
            !control ||
            control.kind !== "textview" ||
            !owner ||
            !owner._session
        )
            return;
        const selection = control.getSelection();
        if (selection.start !== selection.end) {
            this._selection = { key: f.key, part: f.part, ...selection };
            this._selectionChanged = false;
        } else if (
            !this._selectionChanged &&
            this._selection &&
            this._selection.key === f.key &&
            this._selection.part === f.part
        )
            this._selection = null;
    }
    copySelection(window) {
        this.captureSelection();
        window.writeClipboardText(this._selection ? this._selection.text : "");
        return this;
    }
    _reconcile(items, indices, x, requestedY) {
        this._captureSelection();
        const selectedRow =
                this._selection && this._rows.get(this._selection.key),
            selectedControl =
                selectedRow && selectedRow.controls[this._selection.part],
            selectedValue = selectedControl
                ? selectedControl.properties.text
                : null;
        this._busy = true;
        const fresh = [],
            nextRows = new Map(),
            viewport = this.root.viewport,
            height = viewport
                ? viewport.viewportHeight
                : this.root.properties.height,
            y = Math.max(
                0,
                Math.min(
                    requestedY,
                    Math.max(0, items.length * this._rowHeight - height),
                ),
            ),
            first = Math.max(
                0,
                Math.floor(y / this._rowHeight) - this._overscan,
            ),
            end = Math.min(
                items.length,
                Math.ceil((y + height) / this._rowHeight) + this._overscan,
            ),
            wanted = new Set();
        for (let i = first; i < end; i++) wanted.add(this._key(items[i]));
        for (const pinned of [this._focus, this._selection])
            if (pinned && indices.has(pinned.key)) wanted.add(pinned.key);
        try {
            if (wanted.size > this._maxRows)
                throw new RangeError(
                    "Virtual viewport exceeds maxRows; increase row height or reduce viewport",
                );
            virtualCommit(this.root, () => {
                for (const key of wanted) {
                    const item = items[indices.get(key)];
                    let row = this._rows.get(key);
                    if (!row) {
                        const element = this._create(item);
                        if (
                            !(element instanceof Element) ||
                            state(element).parent ||
                            state(element).owner ||
                            state(element).root
                        )
                            throw new TypeError(
                                "createRow must return a fresh detached Element",
                            );
                        row = {
                            element,
                            item,
                            controls: virtualControls(element),
                        };
                        fresh.push(row);
                        for (let part = 0; part < row.controls.length; part++) {
                            row.controls[part].on("focus", () => {
                                this._focusedControl = row.controls[part];
                                this._focus = { key, part };
                            });
                            row.controls[part].on("blur", () => {
                                if (this._focusedControl === row.controls[part])
                                    this._focusedControl = null;
                                this._captureSelection();
                                // GTK hides a fully clipped control and can
                                // drop native focus. Keep the logical identity
                                // so explicit navigation can reveal it again.
                                const bounds = row.controls[part].bounds,
                                    rootBounds = this.root.bounds,
                                    viewport = this.root.viewport;
                                if (bounds && rootBounds && viewport) {
                                    const left =
                                            rootBounds.x +
                                            viewport.x -
                                            viewport.scrollX,
                                        top =
                                            rootBounds.y +
                                            viewport.y -
                                            viewport.scrollY;
                                    if (
                                        bounds.y + bounds.height <= top ||
                                        bounds.y >= top + viewport.height ||
                                        bounds.x + bounds.width <= left ||
                                        bounds.x >= left + viewport.width
                                    )
                                        return;
                                }
                                if (
                                    this._focus &&
                                    this._focus.key === key &&
                                    this._focus.part === part
                                )
                                    this._focus = null;
                            });
                        }
                    } else if (row.item !== item) {
                        if (!this._update)
                            throw new Error(
                                "Updated virtual items require updateRow",
                            );
                        this._update(row.element, item, row.item);
                        const controls = virtualControls(row.element);
                        if (
                            controls.length !== row.controls.length ||
                            controls.some(
                                (control, i) => control !== row.controls[i],
                            )
                        )
                            throw new Error(
                                "updateRow must preserve its control identities",
                            );
                    }
                    const position = indices.get(key) * this._rowHeight;
                    const props = row.element.properties;
                    if (
                        props.y !== position ||
                        props.height !== this._rowHeight
                    )
                        row.element.update({
                            y: position,
                            height: this._rowHeight,
                        });
                    nextRows.set(key, { ...row, item });
                }
                this._surface.update({
                    height: items.length * this._rowHeight,
                });
                this._surface.setChildren(
                    Array.from(nextRows.values(), (row) => row.element),
                );
                this.root.scrollTo(x, y);
            });
        } catch (error) {
            for (const row of fresh) {
                // The transaction restored the old parent's children. Fresh
                // candidates must not render that parent again during cleanup.
                state(row.element).parent = null;
                row.element.dispose();
            }
            throw error;
        } finally {
            this._busy = false;
        }
        const previous = this._rows;
        this._rows = nextRows;
        this._items = items;
        this._indices = indices;
        if (this._selection && nextRows.has(this._selection.key)) {
            const selected = this._selection,
                control = nextRows.get(selected.key).controls[selected.part];
            if (control && control.kind === "textview") {
                const value = control.properties.text;
                const offset = (position) => {
                    let p = Math.min(position, value.length);
                    if (
                        p > 0 &&
                        p < value.length &&
                        value.charCodeAt(p) >= 0xdc00 &&
                        value.charCodeAt(p) <= 0xdfff
                    )
                        p--;
                    return p;
                };
                const anchor = offset(selected.anchor),
                    caret = offset(selected.caret),
                    start = Math.min(anchor, caret),
                    end = Math.max(anchor, caret),
                    text = value.slice(start, end);
                if (
                    value !== selectedValue ||
                    text !== selected.text ||
                    anchor !== selected.anchor ||
                    caret !== selected.caret
                ) {
                    this._selection = {
                        key: selected.key,
                        part: selected.part,
                        anchor,
                        caret,
                        start,
                        end,
                        text,
                    };
                    this._selectionChanged = true;
                }
            }
        }
        for (const [key, row] of previous)
            if (!nextRows.has(key)) row.element.dispose();
        if (this._selection && !indices.has(this._selection.key))
            this._selection = null;
        if (this._focus && !indices.has(this._focus.key)) {
            this._focus = null;
            const owner = state(this.root).owner;
            if (this._focusedControl && owner && owner._session)
                this.root.focus();
            this._focusedControl = null;
        }
    }
    _release() {
        if (this._dead) return;
        this._dead = true;
        for (const remove of this._removers) remove();
        this._removers = [];
        this._items = [];
        this._indices.clear();
        this._rows.clear();
        this._focus = null;
        this._focusedControl = null;
        this._selection = null;
        this._key = null;
        this._create = null;
        this._update = null;
        state(this.root).releaseVirtual = null;
    }
    dispose() {
        if (this._dead) return;
        this.root.dispose();
    }
}

function virtualLogAppend(records) {
    if (!Array.isArray(records))
        throw new TypeError("Expected log records array");
    return this.setItems(this._items.concat(records));
}

export function createVirtualLog(options = {}) {
    const text =
        options.text === undefined ? (item) => item.text : options.text;
    if (typeof text !== "function")
        throw new TypeError("Expected log text callback");
    const view = new VirtualList({
        ...options,
        key: options.key === undefined ? (item) => item.id : options.key,
        createRow(item) {
            return new Element("textview", {
                width: "fill",
                text: unicodeText(text(item)),
                editable: false,
                wrap: false,
                accessibleName:
                    "Log " + String(options.key ? options.key(item) : item.id),
            });
        },
        updateRow(element, item) {
            const value = unicodeText(text(item));
            if (element.properties.text !== value)
                element.update({ text: value });
        },
    });
    // A shared method avoids retaining the factory's options/initial records
    // through an append closure after the component has been disposed.
    view.append = virtualLogAppend;
    try {
        view.setFollow(options.follow === undefined ? true : options.follow);
    } catch (error) {
        view.dispose();
        throw error;
    }
    return view;
}

export function createVirtualTable(options) {
    if (
        !options ||
        !Array.isArray(options.columns) ||
        !options.columns.length ||
        options.columns.length > 16
    )
        throw new TypeError("Expected 1..16 virtual table columns");
    let width = 0;
    const names = new Set(),
        columns = options.columns.map((column) => {
            if (
                !column ||
                typeof column.key !== "string" ||
                names.has(column.key) ||
                typeof column.label !== "string"
            )
                throw new TypeError("Expected unique column key and label");
            names.add(column.key);
            const copy = {
                key: column.key,
                label: column.label,
                width: virtualInteger(column.width, 40, 16384),
            };
            width += copy.width;
            return copy;
        });
    const cellText = (item, column) => {
        const value = item[column.key];
        return unicodeText(
            value === null ? "NULL" : value === undefined ? "" : String(value),
        );
    };
    return new VirtualList({
        ...options,
        contentWidth: width,
        createRow(item) {
            return new Element(
                "row",
                { width },
                columns.map(
                    (column) =>
                        new Element("textview", {
                            width: column.width,
                            height: "fill",
                            editable: false,
                            wrap: false,
                            text: cellText(item, column),
                            accessibleName:
                                column.label +
                                ", row " +
                                String(options.key(item)),
                        }),
                ),
            );
        },
        updateRow(element, item) {
            const children = element.children;
            for (let i = 0; i < columns.length; i++) {
                const value = cellText(item, columns[i]);
                if (children[i].properties.text !== value)
                    children[i].update({ text: value });
            }
        },
    });
}
