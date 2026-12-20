import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parsers } from "prettier/plugins/babel";

// Count executed statements in the real managed bodies, including recursive
// extent/layout and both packet passes. This clock models work, not GTK latency.
// Instrumentation never inserts production checkpoints or substitutes rendering.
function instrument(source: string, phase: string) {
    const tree = parsers.babel.parse(source, {} as any) as any;
    const edits: { at: number; text: string }[] = [];
    function visit(
        node: any,
        parent?: any,
        key?: string,
        checkpoint = false,
        workPhase = phase,
        scope = "",
    ) {
        if (!node || typeof node !== "object") return;
        if (node.type === "FunctionDeclaration") scope = node.id?.name || scope;
        if (
            node.type === "VariableDeclarator" &&
            node.init?.type === "ArrowFunctionExpression"
        )
            scope = node.id?.name || scope;
        if (
            node.type === "FunctionDeclaration" &&
            node.id?.name === "appendLog"
        )
            workPhase = "framing";
        checkpoint ||=
            (node.type === "FunctionDeclaration" &&
                node.id?.name === "serviceScene") ||
            (node.type === "ExpressionStatement" &&
                node.expression?.callee?.name === "serviceScene");
        const step = `step(${JSON.stringify(checkpoint ? "checkpoint" : workPhase)},${JSON.stringify(scope)});`;
        if (
            node.type &&
            (node.type.endsWith("Statement") ||
                node.type.endsWith("Declaration")) &&
            node.type !== "BlockStatement" &&
            node.type !== "CatchClause" &&
            // for(let ...; ...; ...) and class methods are not statement positions.
            !(
                parent?.type?.startsWith("For") &&
                (key === "init" || key === "left")
            )
        ) {
            const single =
                parent?.type === "IfStatement" ||
                (parent?.type?.startsWith("For") && key === "body") ||
                (parent?.type === "WhileStatement" && key === "body");
            edits.push({ at: node.start, text: (single ? "{" : "") + step });
            if (single) edits.push({ at: node.end, text: "}" });
        }
        for (const [k, value] of Object.entries(node)) {
            if (k === "loc" || k === "comments" || k === "tokens") continue;
            if (Array.isArray(value))
                for (const child of value)
                    visit(child, node, k, checkpoint, workPhase, scope);
            else if (value && typeof value === "object")
                visit(value, node, k, checkpoint, workPhase, scope);
        }
    }
    visit(tree);
    for (const edit of edits.sort((a, b) => b.at - a.at))
        source = source.slice(0, edit.at) + edit.text + source.slice(edit.at);
    return source;
}

// Execute the pinned production .set body, rather than V8's implementation.
// The bridge supplies only its native leaves. Counts include managed builtin
// statements; native validation, allocation, byte copying and GC need hosted
// compiled measurements and are not assigned fictional statement costs here.
const binaryData = readFileSync("src/lib/runtime/binary-data.js", "utf8");
const setNode = (
    parsers.babel.parse(binaryData, {} as any) as any
).program.body.find(
    (node: any) =>
        node.expression?.callee?.object?.name === "Object" &&
        node.expression?.callee?.property?.name === "defineProperty" &&
        node.expression?.arguments?.[1]?.value === "set",
);
assert.ok(setNode, "production typed setter must be inspected when it changes");
const pinnedSet = instrument(
    binaryData.slice(setNode.start, setNode.end),
    "typed-set",
);
const binaryTree = (parsers.babel.parse(binaryData, {} as any) as any).program
    .body;
const pinnedViews = binaryTree
    .filter(
        (node: any) =>
            ["typedArraySpeciesCreateView", "typedArrayRelativeIndex"].includes(
                node.expression?.left?.property?.name,
            ) || node.expression?.arguments?.[1]?.value === "subarray",
    )
    .map((node: any) =>
        instrument(binaryData.slice(node.start, node.end), "typed-view"),
    )
    .join("\n");

function application(
    stepMs = 1 / 20,
    forceFull = false,
    builtinClock = false,
    offsetViews = false,
) {
    let measuring = false,
        ticks = 0,
        lastService = 0,
        maxGap = 0,
        renderSince: number | null = null,
        maxRenderGap = 0,
        services = 0,
        recordings = 0,
        full = 0,
        textOnly = 0,
        submissionBytes = 0,
        fail: boolean | "service" = false,
        borrowed = false,
        constructing = true,
        initialEncodes = 0,
        initialTicks = 0,
        initialBuiltin = 0,
        layouts = 0;
    let colorParses = 0;
    const copies = {
        sets: 0,
        views: 0,
        bytes: 0,
        runtimeStatements: 0,
        directViews: 0,
        moves: 0,
        moveBytes: 0,
        maxMove: 0,
        sameBufferSets: 0,
        bulkCopies: 0,
    };
    let renderWorkSince: number | null = null,
        maxWorkGap = 0,
        textAccessibilityWork = 0,
        accessibilityWork = 0,
        accessibilityCopies = 0,
        measuringAccessibility = false;
    const workNow = () => ticks + copies.runtimeStatements;
    const stringWork = { searches: 0, splits: 0, splitParts: 0 };
    const serviceWork: { ticks: number; builtin: number; phase: string }[] = [];
    const paintEntries: { ticks: number; builtin: number }[] = [];
    const events: any[] = [];
    const phases: Record<string, number> = {},
        scopes: Record<string, number> = {},
        servicePhases: Record<string, number> = {};
    let phase = "",
        poller: any,
        scratch: Uint32Array | undefined,
        checkService = () => {},
        checkRecord = () => {};
    const callbacks = new Map<string, (chunk: Buffer) => void>(),
        queue: {
            code: number;
            id: number;
            text?: string;
            scale?: number;
            width?: number;
            height?: number;
            value?: number;
            epoch?: number;
            revision?: number;
        }[] = [],
        packets: Uint32Array[] = [],
        encodedValues: string[] = [];
    let encodes = 0,
        bytes = 0,
        takes = 0;
    class Encoder extends TextEncoder {
        override encode(value?: string) {
            let encoded = super.encode(value);
            if (offsetViews) {
                const padded = new Uint8Array(encoded.length + 16);
                padded.fill(0x5a);
                padded.set(encoded, 8);
                encoded = padded.subarray(8, -8);
            }
            if (measuring) {
                encodes++;
                bytes += encoded.length;
                encodedValues.push(value || "");
            } else if (constructing) initialEncodes++;
            return encoded;
        }
    }
    const context: any = {
        parseInt(value: string, radix: number) {
            if (measuring) colorParses++;
            return parseInt(value, radix);
        },
        TextEncoder: Encoder,
        TextDecoder,
        Buffer,
        __nonaGuiCopy(
            source: ArrayBuffer,
            target: ArrayBuffer,
            start: number,
            length: number,
            offset: number,
        ) {
            if (measuring) {
                copies.bulkCopies++;
                copies.bytes += length;
            }
            new Uint8Array(target).set(
                new Uint8Array(source, start, length),
                offset,
            );
        },
        performance: {
            now: () =>
                (ticks + (builtinClock ? copies.runtimeStatements : 0)) *
                stepMs,
        },
        process: { pid: 42, env: {}, execPath: "/app/desktop" },
        console: {
            log(value: string) {
                events.push(JSON.parse(value));
            },
        },
        setTimeout() {},
        clearTimeout() {},
        setInterval() {},
        clearInterval() {},
        spawn: () => ({
            stdout: { on: (name: string, cb: any) => callbacks.set(name, cb) },
            on() {},
            kill() {},
        }),
        __nonaIoLoop(value: unknown) {
            poller = value;
        },
        step(name: string, scope: string) {
            // Keep the original renderer clock/bounds comparable. Builtin work
            // is measured separately, including any selected per-word loops.
            if (name === "typed-set" || name === "typed-view") {
                if (measuring) copies.runtimeStatements++;
                else if (constructing) initialBuiltin++;
                return;
            }
            if (!measuring) {
                if (constructing) initialTicks++;
                return;
            }
            if (name === "gui" && renderSince === null) {
                renderSince = ticks;
                renderWorkSince = workNow();
                paintEntries.push({ ticks, builtin: copies.runtimeStatements });
            }
            if (name !== "checkpoint") phase = name;
            phases[name] = (phases[name] || 0) + 1;
            const key = name + ":" + scope;
            scopes[key] = (scopes[key] || 0) + 1;
            ticks++;
        },
        copyWork(kind: "sets" | "views", bytes: number) {
            if (measuring) {
                copies[kind]++;
                if (kind === "sets") copies.bytes += bytes;
            }
        },
        directView() {
            if (measuring) copies.directViews++;
        },
        moveWork(bytes: number) {
            if (measuring) {
                copies.moves++;
                copies.moveBytes += bytes;
                copies.maxMove = Math.max(copies.maxMove, bytes);
            }
        },
        sameBufferSet() {
            if (measuring) copies.sameBufferSets++;
        },
        stringWork(kind: "searches" | "splits" | "splitParts", count: number) {
            if (measuring && phase === "framing") stringWork[kind] += count;
        },
        __nonaGui(p: Uint32Array) {
            assert.equal(borrowed, false, "no nested native borrowing");
            borrowed = true;
            try {
                if (p[0] === 1) {
                    p[1] = 0;
                    p[2] = 1;
                }
                if (p[0] === 12 && measuring) {
                    assert.notEqual(
                        p,
                        scratch,
                        "service has a separate packet",
                    );
                    maxGap = Math.max(maxGap, ticks - lastService);
                    lastService = ticks;
                    if (renderSince !== null) {
                        maxRenderGap = Math.max(
                            maxRenderGap,
                            ticks - renderSince,
                        );
                        renderSince = ticks;
                    }
                    services++;
                    if (renderWorkSince !== null) {
                        maxWorkGap = Math.max(
                            maxWorkGap,
                            workNow() - renderWorkSince,
                        );
                        renderWorkSince = workNow();
                    }
                    serviceWork.push({
                        ticks,
                        builtin: copies.runtimeStatements,
                        phase,
                    });
                    servicePhases[phase] = (servicePhases[phase] || 0) + 1;
                    // Observer assertions aren't application work.
                    measuring = false;
                    try {
                        checkService();
                    } finally {
                        measuring = true;
                    }
                    if (fail === "service") return -5;
                }
                if (p[0] === 6 && measuring) {
                    measuring = false;
                    try {
                        checkRecord();
                    } finally {
                        measuring = true;
                    }
                    if (renderWorkSince !== null)
                        maxWorkGap = Math.max(
                            maxWorkGap,
                            workNow() - renderWorkSince,
                        );
                    renderWorkSince = null;
                    if (renderSince !== null)
                        maxRenderGap = Math.max(
                            maxRenderGap,
                            ticks - renderSince,
                        );
                    renderSince = null;
                    recordings++;
                    if (p[12]) textOnly++;
                    else full++;
                    packets.push(p.slice());
                    if (fail === true) return -6;
                }
                if (p[0] === 6) submissionBytes = p.byteLength;
                if (p[0] === 3 || p[0] === 14) {
                    scratch = p;
                    takes++;
                    const event = queue.shift();
                    if (!event) return 0;
                    p[1] = 0;
                    p[2] = 1;
                    p[6] = event.code;
                    p[7] = event.width || 0;
                    p[8] = event.height || 0;
                    p[9] = event.revision ?? event.scale ?? 0;
                    p[10] = event.id;
                    p[11] = event.epoch ?? 1;
                    p[12] = event.value || 0;
                    const encoded = new TextEncoder().encode(event.text || "");
                    new Uint8Array(p.buffer, 64).set(encoded);
                    p[14] = encoded.length;
                    return 1;
                }
                return 0;
            } finally {
                borrowed = false;
            }
        },
    };
    const sourceRoot = process.env.NONA_GUI_RENDER_SOURCE || "src/lib/modules";
    const managed = ["gui-elements", "gui-layout", "gui-scene", "gui"]
        .map((name) =>
            instrument(
                readFileSync(sourceRoot + "/" + name + ".js", "utf8")
                    .replace(/^import [\s\S]*?;\r?\n/gm, "")
                    .replace(/^export \{[^}]+\};\r?\n/gm, "")
                    .replace(/export (class|const|function) /g, "$1 "),
                name,
            ),
        )
        .join("\n");
    const decoder = readFileSync("src/lib/modules/string-decoder.js", "utf8")
        .replace(/^import .*;\r?\n/gm, "")
        .replace("export class", "class")
        .replace("export default { StringDecoder };", "");
    const sample = readFileSync(
        process.env.NONA_GUI_SAMPLE_SOURCE || "site/samples/gui.linux.mjs",
        "utf8",
    ).replace(/^import .*;\r?\n/gm, "");
    runInNewContext(
        `const stringIndex = String.prototype.indexOf, stringLastIndex = String.prototype.lastIndexOf,
    stringSplit = String.prototype.split;
String.prototype.indexOf = function(...args) { stringWork('searches',1); return stringIndex.apply(this,args); };
String.prototype.lastIndexOf = function(...args) { stringWork('searches',1); return stringLastIndex.apply(this,args); };
String.prototype.split = function(...args) { const result=stringSplit.apply(this,args); stringWork('splits',1); stringWork('splitParts',result.length); return result; };
const typedPrototype = Object.getPrototypeOf(Uint8Array.prototype),
    nativeTypedSet = typedPrototype.set, nativeMove = typedPrototype.copyWithin,
    tagGetter = Object.getOwnPropertyDescriptor(typedPrototype, Symbol.toStringTag).get;
const __nonaRegexpVm = {
    safeCall: (fn, receiver, ...args) => Reflect.apply(fn, receiver, args),
    typedArrayValues: typedPrototype.values,
    typedArrayLength: Object.getOwnPropertyDescriptor(typedPrototype, 'length').get,
    typedArrayBuffer: Object.getOwnPropertyDescriptor(typedPrototype, 'buffer').get,
    typedArrayRawByteOffset: value => value.byteOffset,
    typedArrayRawLength: (value, tracking) => tracking ? false : value.length,
    typedArrayDefaultConstructor: value => globalThis[Reflect.apply(tagGetter, value, [])],
    isTypedArray: value => ArrayBuffer.isView(value) && !(value instanceof DataView),
    arrayBufferTrunc: Math.trunc, arrayBufferMin: Math.min, arrayBufferMax: Math.max,
    bufferRangeError: RangeError, bufferTypeError: TypeError,
    arrayBufferCopy: (source, target, start, length, offset = 0) =>
        nativeTypedSet.call(new NativeBytes(target), new NativeBytes(source, start, length), offset)
};\n` +
            pinnedSet +
            pinnedViews +
            `\nconst typedSet = typedPrototype.set, typedSubarray = typedPrototype.subarray;
typedPrototype.set = function(source, offset) {
    copyWork('sets', source.byteLength || 0);
    if (source.buffer === this.buffer) sameBufferSet();
    return typedSet.call(this, source, offset);
};
typedPrototype.subarray = function(start, end) {
    copyWork('views', 0);
    return typedSubarray.call(this, start, end);
};
typedPrototype.copyWithin = function(target, start, end) {
    moveWork(Math.min(end-start,this.length-target)*this.BYTES_PER_ELEMENT);
    return nativeMove.call(this,target,start,end);
};
const NativeBytes = Uint8Array;
globalThis.Uint8Array = new Proxy(NativeBytes, {construct(target,args) {
    if(args.length === 3) directView();
    return Reflect.construct(target,args);
}});\n` +
            managed +
            "\nconst originalScene = scene; scene = (...args) => { if (isMeasuring()) layoutCall(); if (forceFullLayout()) args.length = 3; return originalScene(...args); };\n" +
            `
if (typeof editAccessibleScenePacket === "function") {
    const submitTextAccessibility = editAccessibleScenePacket;
    editAccessibleScenePacket = (...args) =>
        countAccessibility(() => submitTextAccessibility(...args), true);
    const submitAccessibility = accessibleScenePacket;
    accessibleScenePacket = (...args) =>
        countAccessibility(() => submitAccessibility(...args), false);
}
` +
            "\n" +
            instrument(decoder, "decoder") +
            "\n" +
            instrument(sample, "sample") +
            "\nglobalThis.app = {window,logText,log,run,input,status,root,page,servicePage,settingsPage,enabled,navigate,scrollButton:scroll,scrollLog,state,deviceBounds,Element,activate,get lines(){return lines;}};",
        Object.assign(context, {
            isMeasuring: () => measuring,
            forceFullLayout: () => forceFull,
            layoutCall: () => layouts++,
            countAccessibility<T>(submit: () => T, incremental: boolean) {
                if (measuringAccessibility) return submit();
                const before = workNow(),
                    beforeCopies = copies.sets + copies.bulkCopies;
                measuringAccessibility = true;
                try {
                    return submit();
                } finally {
                    measuringAccessibility = false;
                    const work = workNow() - before;
                    accessibilityWork += work;
                    if (incremental) textAccessibilityWork += work;
                    accessibilityCopies +=
                        copies.sets + copies.bulkCopies - beforeCopies;
                }
            },
        }),
    );
    constructing = false;
    if (forceFull)
        context.app.window._renderText = () => context.app.window._render();
    if (forceFull)
        context.app.window._renderScroll = () => context.app.window._render();
    return {
        ...context.app,
        clock: context.performance,
        packets,
        get submissionBytes() {
            return submissionBytes;
        },
        queue,
        encodedValues,
        events,
        serviceWork,
        paintEntries,
        activate() {
            measuring = true;
            try {
                context.app.activate();
            } finally {
                measuring = false;
            }
        },
        start() {
            lastService = ticks;
        },
        stop() {
            measuring = false;
            maxGap = Math.max(maxGap, ticks - lastService);
        },
        turn() {
            // The existing scheduler services between stdout callbacks. Measure
            // each synchronous delivery; don't invent one 35-delivery callback.
            maxGap = Math.max(maxGap, ticks - lastService);
            measuring = false;
            poller.service();
            lastService = ticks;
            renderSince = null;
        },
        data(text: string) {
            measuring = true;
            try {
                callbacks.get("data")!(Buffer.from(text));
            } finally {
                measuring = false;
            }
        },
        update(text: string) {
            this.edit(context.app.logText, { text });
        },
        edit(element: any, patch: any) {
            measuring = true;
            try {
                element.update(patch);
            } finally {
                measuring = false;
            }
        },
        scroll() {
            measuring = true;
            try {
                context.app.scrollLog();
            } finally {
                measuring = false;
            }
        },
        navigate(next: string) {
            measuring = true;
            try {
                context.app.navigate(next);
            } finally {
                measuring = false;
            }
        },
        children(element: any, children: any[]) {
            measuring = true;
            try {
                element.setChildren(children);
            } finally {
                measuring = false;
            }
        },
        render(geometryOnly = false) {
            measuring = true;
            try {
                context.app.window._render(geometryOnly);
            } finally {
                measuring = false;
            }
        },
        fail(value: boolean | "service") {
            fail = value;
        },
        check(callback: () => void) {
            checkService = callback;
        },
        checkRecording(callback: () => void) {
            checkRecord = callback;
        },
        deliver() {
            measuring = true;
            try {
                const n = poller.poll(0);
                for (let i = 0; i < n; i++) poller.run(i);
            } finally {
                measuring = false;
            }
        },
        get poller() {
            return poller;
        },
        get scratch() {
            return scratch;
        },
        get takes() {
            return takes;
        },
        receipt() {
            return {
                ticks,
                maxGap,
                maxRenderGap,
                maxWorkGap,
                textAccessibilityWork,
                accessibilityWork,
                accessibilityCopies,
                services,
                recordings,
                full,
                textOnly,
                encodes,
                bytes,
                layouts,
                colorParses,
                initialEncodes,
                initialTicks,
                initialBuiltin,
                phases,
                scopes,
                servicePhases,
                copies,
                stringWork,
            };
        },
    };
}

// Decode all effective native operands, rather than packet offsets, padding or
// the recording-only transaction flag. Per-line Pango draws remain separate.
function effectiveScene(p: Uint32Array) {
    const raw = new Uint8Array(p.buffer),
        view = new DataView(p.buffer);
    const string = (at: number) => {
        const offset = view.getUint32(at, true);
        return offset
            ? new TextDecoder().decode(
                  raw.subarray(offset, raw.indexOf(0, offset)),
              )
            : "";
    };
    return Array.from({ length: p[10]! }, (_, i) => {
        const at = 640 + i * 128;
        return [
            view.getUint32(at, true),
            ...Array.from({ length: 14 }, (_, j) =>
                view.getFloat64(at + 8 + j * 8, true),
            ),
            string(at + 4),
            string(at + 120),
            string(at + 124),
        ];
    });
}

function textRecords(p: Uint32Array) {
    const raw = new Uint8Array(p.buffer),
        view = new DataView(p.buffer),
        records: any[] = [];
    for (let i = 0; i < p[10]!; i++) {
        const at = 640 + i * 128;
        if (view.getUint32(at, true) !== 6) continue;
        const offset = view.getUint32(at + 4, true);
        records.push({
            text: offset
                ? new TextDecoder().decode(
                      raw.subarray(offset, raw.indexOf(0, offset)),
                  )
                : "",
            x: view.getFloat64(at + 8, true),
            y: view.getFloat64(at + 16, true),
        });
    }
    return records;
}

test("GUI genuine post-stdout scroll reuses paint and controls against a fresh full render", (t) => {
    const app = application(0, false, true),
        reference = application(0, true, true);
    const snapshot = (app: ReturnType<typeof application>) =>
        JSON.parse(JSON.stringify(app.receipt()));
    const delta = (after: any, before: any): any =>
        Object.fromEntries(
            Object.entries(after).map(([key, value]) => [
                key,
                typeof value === "number"
                    ? value - (before[key] || 0)
                    : delta(value, before[key] || {}),
            ]),
        );
    for (const a of [app, reference]) {
        // Real stdout callback leaves a 28-line retained tail after 589 receipts.
        for (let first = 0; first < 589; first += 19)
            a.data(
                Array.from(
                    { length: Math.min(19, 589 - first) },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
        a.edit(a.input, { text: "gateway 🐈 selected suffix" });
        a.edit(a.status, { text: "Actions: 4 · gateway 🐈 selected suffix" });
    }
    const prior = app.window._scenePacket,
        saved = prior.slice(),
        attached = app.window._attached;
    const before = snapshot(app),
        fullBefore = snapshot(reference);
    app.scroll();
    reference.scroll();
    const retained = delta(snapshot(app), before),
        full = delta(snapshot(reference), fullBefore);
    t.diagnostic(JSON.stringify({ retained, full }));
    assert.equal(app.log.properties.scrollY, 104);
    assert.equal(app.events.at(-1).type, "scroll");
    assert.equal(app.events.at(-1).offset, 104);
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    assert.deepEqual(prior, saved);
    const span = app.window._scene.textRecords.get(app.logText),
        oldBytes = Buffer.from(prior.buffer),
        newBytes = Buffer.from(app.window._scenePacket.buffer),
        first = 640 + span.first * 128,
        after = 640 + span.after * 128;
    // The leaf's paint, four scrollbar overlay rectangles and transaction flag
    // may change. Keep unrelated commands, controls and all payload bytes exact.
    assert.deepEqual(newBytes.subarray(0, 48), oldBytes.subarray(0, 48));
    assert.deepEqual(
        newBytes.subarray(52, first),
        oldBytes.subarray(52, first),
    );
    assert.deepEqual(
        newBytes.subarray(after + 4 * 128),
        oldBytes.subarray(after + 4 * 128),
    );
    assert.equal(retained.recordings, 1);
    assert.equal(
        retained.layouts,
        0,
        "pure clipped-text scroll must reuse committed geometry",
    );
    assert.equal(
        retained.encodes,
        0,
        "scroll does not encode unchanged strings",
    );
    assert.equal(
        app.window._attached,
        attached,
        "native controls retain their committed identities",
    );
    assert.equal(
        app.window._scenePacket[12],
        1,
        "recording-only transaction keeps native widgets",
    );
    assert.ok(
        retained.ticks + retained.copies.runtimeStatements <
            (full.ticks + full.copies.runtimeStatements) / 2,
    );
});

test("GUI real sample scroll receipt follows activation and synchronous publication", () => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference])
        a.data(
            Array.from({ length: 28 }, (_, i) => "service stdout " + i).join(
                "\n",
            ) + "\n",
        );
    const stable = app.window._scenePacket,
        bounds = JSON.stringify(app.logText.bounds);
    app.checkRecording(() => {
        assert.equal(app.events.at(-1).type, "activate");
        assert.equal(app.events.at(-1).name, "Scroll log");
        assert.equal(
            app.window._scenePacket,
            stable,
            "candidate not yet committed",
        );
        assert.equal(JSON.stringify(app.logText.bounds), bounds);
    });
    for (const a of [app, reference]) {
        a.queue.push({ code: 4, id: a.scrollButton.id });
        a.deliver();
    }
    assert.deepEqual(
        app.events.slice(-2).map((e: any) => [e.type, e.name || e.offset]),
        [
            ["activate", "Scroll log"],
            ["scroll", 104],
        ],
    );
    assert.equal(app.events.at(-1).seq, app.events.at(-2).seq + 1);
    assert.notEqual(app.window._scenePacket, stable);
    sameGeometry(app, reference);
});

test("GUI complete scrolled desktop resize reuses geometry rules with bounded work", (t) => {
    const app = application(0, false, true),
        reference = application(0, true, true);
    for (const a of [app, reference]) {
        let first = 0;
        for (const end of [
            24, 69, 120, 155, 184, 217, 251, 284, 310, 344, 373, 397, 425, 459,
            484, 511, 559, 585,
        ]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            if ([24, 120, 155].includes(end)) a.activate();
            if ([284, 344, 425, 484].includes(end)) {
                a.queue.push({
                    code: 5,
                    id: a.input.id,
                    text: [284, 425].includes(end) ? "gateway🐈" : "gateway🐈x",
                });
                a.deliver();
            }
            if (end === 511) a.scroll();
            first = end;
        }
        a.window._scaleFactor = 2;
    }
    assert.equal(
        app.events.filter((e: any) => e.type === "stdout").at(-1).lines,
        585,
    );
    assert.equal(app.window._scenePacket[10], 92);
    const prior = app.window._scenePacket,
        saved = prior.slice(),
        scene = app.window._scene,
        metadata = JSON.stringify([...scene.textRecords]),
        before = structuredClone(app.receipt());
    app.queue.push({ code: 2, id: 0, width: 820, height: 700 });
    app.deliver();
    reference.window._width = 820;
    reference.window._height = 700;
    reference.render();
    sameGeometry(app, reference);
    checkPacketSpans(app);
    assert.deepEqual(prior, saved);
    assert.equal(JSON.stringify([...scene.textRecords]), metadata);
    assert.equal(app.window._scenePacket[10], 92);
    assert.equal(app.input.properties.text, "gateway🐈x");
    assert.equal(app.log.properties.scrollY, 104);
    assert.equal(app.events.at(-1).type, "resize");
    const after = app.receipt(),
        work =
            after.ticks -
            before.ticks +
            after.copies.runtimeStatements -
            before.copies.runtimeStatements,
        accessibility = after.accessibilityWork - before.accessibilityWork;
    t.diagnostic(JSON.stringify({ work, accessibility }));
    assert.ok(accessibility > 0 && accessibility <= 360);
    assert.ok(
        // Includes viewport clamping/publication and four scrollbar overlays.
        work - accessibility < 2000,
        "complete reflow must remove repeated geometry interpretation: " + work,
    );
});

test("GUI geometry plans invalidate across independent dimensions, mutations and missing proof", () => {
    const app = application(0),
        reference = application(0, true);
    const frames = (a: typeof app, element = a.window._root): any[] => [
        [element, a.state(element).bounds, element.bounds, element.properties],
        ...element.children.flatMap((c: any) => frames(a, c)),
    ];
    // Project the exact native control viewport rectangles. GTK picking/pixels
    // remain hosted; here every edge, clipped interior and enabled target must
    // agree with independently rebuilt layout and all graphics operands.
    const hit = (a: typeof app, x: number, y: number) =>
        effectiveScene(a.window._scenePacket)
            .filter(
                (r: any) =>
                    r[0] >= 10 &&
                    r[8] &&
                    x >= r[10] &&
                    y >= r[11] &&
                    x < r[10] + r[12] &&
                    y < r[11] + r[13],
            )
            .map((r) => [r[1], r[2]])
            .at(-1);
    function resize(width: number, height: number, scale = 1) {
        const packet = app.window._scenePacket,
            saved = packet.slice(),
            scene = app.window._scene,
            spans = JSON.stringify([...scene.textRecords]),
            prior = frames(app),
            held = prior.map((f) =>
                JSON.stringify([f[1].x, f[1].y, f[1].width, f[1].height, f[3]]),
            );
        for (const a of [app, reference]) {
            a.window._width = width;
            a.window._height = height;
            a.window._scaleFactor = scale;
        }
        app.render(true);
        reference.render();
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.deepEqual(packet, saved);
        assert.equal(JSON.stringify([...scene.textRecords]), spans);
        for (const [i, f] of prior.entries()) {
            assert.equal(
                JSON.stringify([f[1].x, f[1].y, f[1].width, f[1].height, f[3]]),
                held[i],
            );
            assert.notEqual(app.state(f[0]).bounds, f[1]);
        }
        const actual = frames(app),
            expected = frames(reference);
        for (let i = 0; i < actual.length; i++) {
            const b = actual[i][2],
                e = expected[i][2];
            assert.deepEqual(
                { ...app.deviceBounds(b, scale) },
                { ...reference.deviceBounds(e, scale) },
            );
            for (const x of [
                b.x - 0.001,
                b.x,
                b.x + b.width / 2,
                b.x + b.width,
            ])
                for (const y of [
                    b.y - 0.001,
                    b.y,
                    b.y + b.height / 2,
                    b.y + b.height,
                ])
                    assert.deepEqual(hit(app, x, y), hit(reference, x, y));
        }
        assert.deepEqual(
            Array.from(app.window._attached, ([id, t]: any) => [
                id,
                t.epoch,
                t.props.text,
                t.props.checked,
                t.props.enabled,
            ]),
            Array.from(reference.window._attached, ([id, t]: any) => [
                id,
                t.epoch,
                t.props.text,
                t.props.checked,
                t.props.enabled,
            ]),
        );
    }
    // Reuse one committed plan through width-only, height-only, scale-only and
    // simultaneous changes, including either side of padding/clamp boundaries.
    for (const width of [
        820, 760.25, 32.00000000000001, 32, 31.999999999999996, 0, 1048576,
    ])
        resize(width, 650);
    for (const height of [700, 650.125, 32, 0, 1048576])
        resize(760.25, height, 1.25);
    for (const scale of [1, 2, 1.5, 1]) resize(410.125, 333.3, scale);
    for (const a of [app, reference]) {
        a.edit(a.root, {
            padding: [2.1, 3.2, 4.3, 5.4],
            gap: 0.1,
            clip: true,
            minWidth: 81.125,
            maxHeight: 700.25,
        });
        a.edit(a.status, {
            text: "auto\n\n🐈\n",
            height: "auto",
            lineHeight: 13.3,
        });
        a.edit(a.input, {
            width: "fill",
            minWidth: 7.125,
            maxWidth: 260.25,
            accessibleName: "",
        });
        a.queue.push({ code: 5, id: a.input.id, text: "native 🐈" });
        a.deliver();
    }
    for (const align of ["start", "stretch", "center", "end"])
        for (const justify of ["start", "center", "end"]) {
            for (const a of [app, reference]) {
                a.edit(a.root, { align, justify });
                a.edit(a.root.children[1], { align, justify });
            }
            resize(410.125, 333.3, 1.5);
            resize(260.24999999999994, 333.3, 2);
        }
    for (const a of [app, reference]) {
        const row = a.root.children[1];
        row.setChildren(row.children.reverse());
        a.edit(a.log, { clip: false, scrollX: 0.1, scrollY: 7.3 });
        a.edit(a.logText, { text: "changed\ncount\n\n", height: 270.125 });
        a.log.setChildren([
            new a.Element("text", {
                text: "same count replacement",
                height: 33.3,
            }),
        ]);
    }
    resize(600.5, 333.3);
    for (const name of ["Settings", "Services"])
        for (const [width, height, scale] of [
            [820, 700, 2],
            [760, 650, 1],
        ]) {
            for (const a of [app, reference]) {
                const control = a.root.children[1].children.find(
                    (e: any) => e.properties.text === name,
                );
                a.queue.push({ code: 4, id: control.id });
                a.deliver();
            }
            resize(width!, height!, scale!);
        }
    for (const a of [app, reference]) {
        const text = new a.Element("text", {
                text: "intrinsic\n\n",
                lineHeight: 13.3,
            }),
            inner = new a.Element(
                "row",
                { padding: 0.1, gap: 1 / 3, justify: "end" },
                [
                    text,
                    new a.Element("entry", {
                        text: "new",
                        width: "fill",
                        height: "fill",
                        maxHeight: 36.125,
                    }),
                ],
            );
        a.window.setRoot(
            new a.Element(
                "stack",
                { scroll: true, scrollX: 0.1, scrollY: 1.1, align: "center" },
                [inner],
            ),
        );
    }
    resize(600.5, 333.3, 1.25);
    resize(0, 0);
    for (const a of [app, reference]) {
        const entry = new a.Element("entry", {
                text: "padding",
                padding: [0.1, 0.2, 0.2, 0.1],
            }),
            intrinsic = new a.Element("column", { padding: [0.1, 0, 0.2, 0] }, [
                entry,
            ]);
        a.window.setRoot(
            new a.Element("column", { align: "stretch" }, [
                intrinsic,
                new a.Element("text", { text: "fill", height: "fill" }),
            ]),
        );
    }
    resize(301.125, 220.25);
    assert.equal(app.window._root.children[0].children[0].bounds.height, 36.3);
    // A missing plan uses the original rule interpreter; losing the structural
    // proof as well forces full paint construction. Both must publish fresh data.
    app.window._scene = { ...app.window._scene, layoutPlan: null };
    resize(301.125, 220.25);
    const before = app.receipt().colorParses;
    app.window._scene = { ...app.window._scene, structure: new Map() };
    resize(302.125, 220.25);
    assert.ok(app.receipt().colorParses > before);
});

test("GUI real retained sample commits native resize with bounded full construction work", (t) => {
    const app = application(0, false, true),
        reference = application(0, false, true);
    for (const a of [app, reference]) {
        // Actual stdout receipts at f17ba642, X11 2x forced-GC job
        // 142075083609. Preserve its three status updates and final 28-line tail.
        a.queue.push({ code: 3, id: 0, scale: 2 });
        a.deliver();
        let first = 0,
            actions = 0;
        for (const end of [
            23, 94, 144, 189, 227, 260, 294, 327, 363, 396, 435, 460, 487, 531,
            557, 593,
        ]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            if ([23, 144, 189].includes(end))
                a.edit(a.status, {
                    text: "Actions: " + ++actions + " · gateway",
                });
            first = end;
        }
        a.queue.push({ code: 5, id: a.input.id, text: "gateway🐈x" });
        a.deliver();
        a.scroll();
        for (const end of [651, 677]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            first = end;
        }
    }
    sameGeometry(app, reference);
    assert.equal(app.log.properties.scrollY, 104);
    assert.equal(app.logText.properties.text.split("\n").length, 28);
    const prior = app.window._scenePacket,
        saved = prior.slice(),
        bounds = JSON.stringify(app.root.bounds),
        events = app.events.length,
        before = JSON.parse(JSON.stringify(app.receipt()));
    app.checkRecording(() => {
        assert.equal(app.window._scenePacket, prior);
        assert.equal(JSON.stringify(app.root.bounds), bounds);
        assert.equal(
            app.events.length,
            events,
            "resize callback follows committed rendering",
        );
    });
    app.queue.push({ code: 2, id: 0, width: 820, height: 700 });
    app.deliver();
    reference.window._width = 820;
    reference.window._height = 700;
    reference.render();
    sameGeometry(app, reference);
    assert.deepEqual(prior, saved);
    assert.equal(app.root.bounds.width, 820);
    assert.equal(app.root.bounds.height, 700);
    assert.equal(app.window._scaleFactor, 2);
    assert.equal(app.log.bounds.width, 788);
    assert.equal(app.events.at(-1).type, "resize");
    assert.equal(app.events.at(-1).width, 820);
    assert.equal(
        app.window._scenePacket[12],
        0,
        "full native control reconciliation and re-recording",
    );
    const after = app.receipt(),
        work =
            after.ticks -
            before.ticks +
            after.copies.runtimeStatements -
            before.copies.runtimeStatements;
    t.diagnostic(
        JSON.stringify({
            work,
            sets: after.copies.sets - before.copies.sets,
            encodes: after.encodes - before.encodes,
            colorParses: after.colorParses - before.colorParses,
        }),
    );
    assert.equal(after.recordings - before.recordings, 1);
    assert.equal(after.layouts - before.layouts, 1);
    assert.ok(
        work < 4000,
        "reduce full resize construction including selected builtin work",
    );
    assert.equal(after.colorParses - before.colorParses, 0);
    app.checkRecording(() => {});
    for (const [name, budget] of [
        ["Settings", 4800],
        ["Services", 7000],
    ] as const) {
        const before = JSON.parse(JSON.stringify(app.receipt())),
            prior = app.window._scenePacket,
            saved = prior.slice();
        for (const a of [app, reference]) {
            const control = a.root.children[1].children.find(
                (e: any) => e.properties.text === name,
            );
            a.queue.push({ code: 4, id: control.id });
            a.deliver();
        }
        const after = app.receipt(),
            work =
                after.ticks -
                before.ticks +
                after.copies.runtimeStatements -
                before.copies.runtimeStatements;
        t.diagnostic(JSON.stringify({ navigation: name, work }));
        assert.ok(
            work < budget,
            "shared full serializer reduces page navigation work",
        );
        assert.equal(after.full - before.full, 1);
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.deepEqual(prior, saved);
    }
});

test("GUI completed 550-line resize reuses its working packet and committed control strings", (t) => {
    const app = application(0, false, true),
        reference = application(0, true, true);
    for (const a of [app, reference]) {
        a.queue.push({ code: 3, id: 0, scale: 2 });
        a.deliver();
        let first = 0;
        // 3effa4bd, artifact 15430306748: separate real stdout callbacks,
        // including 483 -> 530 -> 550 after the physical scroll.
        for (const end of [
            20, 46, 107, 129, 165, 196, 222, 249, 274, 302, 328, 358, 377, 398,
            433, 453, 483, 530, 550,
        ]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            if ([46, 129, 165].includes(end)) a.activate();
            if ([274, 328, 398, 453].includes(end)) {
                a.queue.push({
                    code: 5,
                    id: a.input.id,
                    text: [274, 398].includes(end) ? "gateway🐈" : "gateway🐈x",
                });
                a.deliver();
            }
            if (end === 483) a.scroll();
            first = end;
        }
    }
    for (let turn = 0; turn < 2; turn++) {
        const before = JSON.parse(JSON.stringify(app.receipt())),
            packet = app.window._scenePacket,
            saved = packet.slice(),
            ranges = app.window._scene.stringRanges;
        app.queue.push({
            code: 2,
            id: 0,
            width: 820 + turn,
            height: 700 + turn,
        });
        app.deliver();
        reference.window._width = 820 + turn;
        reference.window._height = 700 + turn;
        reference.render();
        const after = app.receipt(),
            work =
                after.ticks -
                before.ticks +
                after.copies.runtimeStatements -
                before.copies.runtimeStatements;
        t.diagnostic(
            JSON.stringify({
                turn,
                work,
                copies:
                    after.copies.sets +
                    after.copies.bulkCopies -
                    before.copies.sets -
                    before.copies.bulkCopies,
                encodes: after.encodes - before.encodes,
            }),
        );
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.deepEqual(packet, saved);
        assert.equal(after.recordings - before.recordings, 1);
        assert.equal(app.events.at(-1).type, "resize");
        assert.equal(app.window._scenePacket[12], 0);
        assert.equal(
            // Reflow's private native bulk copy has the same ownership work
            // as the general setter; count both without changing the bound.
            after.copies.sets +
                after.copies.bulkCopies -
                before.copies.sets -
                before.copies.bulkCopies -
                (after.accessibilityCopies - before.accessibilityCopies),
            turn === 0 ? 2 : 1,
            "copy again only when the native edit grows past packet storage",
        );
        assert.equal(
            after.encodes - before.encodes,
            turn === 0 ? 1 : 0,
            "encode native edits, reuse actually committed control strings",
        );
        assert.equal(
            app.window._scene.stringRanges,
            ranges,
            "unchanged string-bearing command membership needs no new ranges",
        );
    }
});

test("GUI captured 579-line resize shares immutable indices and publishes materialized frames", () => {
    const app = application(0, false, true),
        reference = application(0, true, true);
    for (const a of [app, reference]) {
        a.queue.push({ code: 3, id: 0, scale: 2 });
        a.deliver();
        let first = 0;
        // 5ee576f6 diagnostic, PID 4715: actual separate stdout deliveries,
        // native edits, status updates and scroll, including both final batches.
        for (const end of [
            23, 68, 118, 153, 181, 214, 247, 280, 306, 340, 369, 393, 420, 454,
            480, 506, 554, 579,
        ]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            if ([23, 118, 153].includes(end)) a.activate();
            if ([280, 340, 420, 480].includes(end)) {
                a.queue.push({
                    code: 5,
                    id: a.input.id,
                    text: [280, 420].includes(end) ? "gateway🐈" : "gateway🐈x",
                    epoch: a.state(a.input).epoch,
                    revision: a.state(a.input).revision,
                });
                a.deliver();
            }
            if (end === 506) a.scroll();
            first = end;
        }
    }
    assert.equal(
        app.events.filter((e: any) => e.type === "stdout").at(-1).lines,
        579,
    );
    assert.equal(app.log.properties.scrollY, 104);
    assert.equal(app.input.properties.text, "gateway🐈x");
    const structureSnapshot = (index: any) =>
            JSON.stringify(
                Array.from(index, ([element, span]: any) => [
                    element.id,
                    span.children.map((child: any) => child.id),
                ]),
            ),
        scrollSnapshot = (index: any) =>
            JSON.stringify(
                Array.from(index, ([element, record]: any) => [
                    element.id,
                    record.children.map((child: any) => child.id),
                ]),
            ),
        controlSnapshot = (frame: any) =>
            JSON.stringify({
                x: frame.x,
                y: frame.y,
                width: frame.width,
                height: frame.height,
                clip: frame.clip,
            });
    const old = app.window._scene,
        structure = structureSnapshot(old.structure),
        scrollRecords = scrollSnapshot(old.scrollRecords),
        packet = app.window._scenePacket,
        saved = packet.slice(),
        frame = app.state(app.logText).bounds,
        frameSnapshot = JSON.stringify(frame),
        controlFrame = app.state(app.input).bounds,
        controlGeometry = controlSnapshot(controlFrame),
        publicBounds = app.logText.bounds;
    for (const [width, height, scale] of [
        [820, 700, 2],
        [310.125, 255.25, 1],
        [760, 650, 2],
    ]) {
        for (const a of [app, reference]) {
            a.queue.push({ code: 3, id: 0, scale });
            a.queue.push({ code: 2, id: 0, width, height });
            a.deliver();
        }
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.equal(app.window._scene.structure, old.structure);
        assert.notEqual(app.window._scene.scrollRecords, old.scrollRecords);
        assert.equal(
            app.window._scene.scrollRecords.get(app.log).frame.viewport
                .viewportWidth,
            app.window._width - 48,
        );
        assert.equal(
            app.state(app.logText).bounds,
            app.window._scene.textRecords.get(app.logText).bounds,
            "publication uses the already materialized private frame",
        );
        for (const element of [app.root, app.input, app.logText]) {
            assert.deepEqual(Object.keys(element.bounds), [
                "x",
                "y",
                "width",
                "height",
            ]);
            const copy = element.bounds;
            copy.width = -1;
            assert.notEqual(element.bounds.width, -1);
        }
        for (const a of [app, reference]) {
            a.update("after resize\n\n🐈\n");
            a.scroll();
        }
        sameGeometry(app, reference);
        assert.equal(structureSnapshot(old.structure), structure);
        assert.equal(scrollSnapshot(old.scrollRecords), scrollRecords);
        assert.equal(JSON.stringify(frame), frameSnapshot);
        assert.equal(controlSnapshot(controlFrame), controlGeometry);
        assert.deepEqual(packet, saved);
        assert.notEqual(app.logText.bounds, publicBounds);
    }
    // Equal counts do not prove topology. Full transactions rebuild both
    // indices, including a scroller that is no longer exclusively text leaves.
    for (const a of [app, reference]) {
        const row = a.root.children[1];
        row.setChildren(row.children.reverse());
        a.log.setChildren([
            a.logText,
            new a.Element("button", {
                text: "new",
                width: 80,
                height: 24,
            }),
        ]);
        a.edit(a.input, { text: "programmatic 🐈" });
        a.queue.push({ code: 2, id: 0, width: 450, height: 300 });
        a.deliver();
        a.scroll();
    }
    sameGeometry(app, reference);
    assert.notEqual(app.window._scene.structure, old.structure);
    assert.notEqual(app.window._scene.scrollRecords, old.scrollRecords);
    assert.equal(app.window._scene.scrollRecords.has(app.log), false);
    assert.equal(structureSnapshot(old.structure), structure);
    assert.equal(scrollSnapshot(old.scrollRecords), scrollRecords);
    assert.equal(controlSnapshot(controlFrame), controlGeometry);
});

test("GUI reflow commits control string snapshots only after success and repairs membership", () => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference])
        a.edit(a.input, {
            text: "long original 🐈 capacity",
            accessibleName: "",
        });
    const packet = app.window._scenePacket,
        saved = packet.slice(),
        attached = app.window._attached,
        ranges = app.window._scene.stringRanges;
    for (const a of [app, reference]) {
        a.queue.push({ code: 5, id: a.input.id, text: "é🐈" });
        a.deliver();
    }
    app.fail(true);
    app.queue.push({ code: 2, id: 0, width: 800, height: 700 });
    assert.throws(() => app.deliver(), /GUI scene update failed/);
    assert.equal(app.window._attached, attached);
    assert.deepEqual(packet, saved);
    assert.equal(app.window._scene.stringRanges, ranges);
    app.fail(false);
    let width = 801;
    for (const text of ["é🐈", "", "猫 e\u0301 🐈".repeat(20)]) {
        for (const a of [app, reference]) {
            a.queue.push({ code: 5, id: a.input.id, text });
            a.deliver();
        }
        const before = app.receipt();
        const encodes = before.encodes,
            copies = before.copies.sets + before.copies.bulkCopies;
        app.queue.push({ code: 2, id: 0, width, height: 700 });
        app.deliver();
        reference.window._width = width++;
        reference.window._height = 700;
        reference.render();
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.equal(
            app.receipt().encodes - encodes,
            text ? 1 : 0,
            "shared caption/name encoding reflects current native input",
        );
        if (text === "é🐈")
            assert.equal(
                app.receipt().copies.sets +
                    app.receipt().copies.bulkCopies -
                    copies -
                    (app.receipt().accessibilityCopies -
                        before.accessibilityCopies),
                1,
                "changed UTF-8 within capacity needs only layout's copy",
            );
        const held = app.window._scene,
            metadata = JSON.stringify(held.stringRanges);
        app.edit(app.status, { text: "after resize\n".repeat(8) });
        reference.edit(reference.status, { text: "after resize\n".repeat(8) });
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.equal(JSON.stringify(held.stringRanges), metadata);
        assert.deepEqual(packet, saved);
    }
});

function checkPacketSpans(a: ReturnType<typeof application>) {
    const packet = a.window._scenePacket,
        scene = a.window._scene,
        raw = new Uint8Array(packet.buffer),
        recordsEnd = 640 + packet[10] * 128;
    assert.ok(packet.byteLength <= 8388608);
    assert.equal(packet[11], packet.byteLength);
    for (let i = 0; i < packet[10]; i++)
        for (const field of [1, 30, 31]) {
            const offset = packet[160 + i * 32 + field];
            if (!offset) continue;
            assert.ok(offset >= recordsEnd && offset < scene.bytes);
            const end = raw.indexOf(0, offset);
            assert.ok(end >= offset && end < scene.bytes);
        }
    const stringCommands = new Set<number>();
    let rangeEnd = 0;
    for (const range of scene.stringRanges) {
        assert.ok(range.index >= rangeEnd && range.count > 0);
        rangeEnd = range.index + range.count;
        assert.ok(rangeEnd <= packet[10]);
        for (let i = range.index; i < rangeEnd; i++) stringCommands.add(i);
    }
    for (let i = 0; i < packet[10]; i++)
        assert.equal(
            stringCommands.has(i),
            [1, 30, 31].some((field) => packet[160 + i * 32 + field] !== 0),
            "relocation ranges cover exactly the string-bearing commands",
        );
    for (const span of scene.textRecords.values()) {
        assert.ok(
            span.first < span.index && span.index + span.count < span.after,
        );
        assert.ok(
            span.start >= recordsEnd &&
                span.start < span.end &&
                span.end <= scene.bytes,
        );
        for (let i = 0; i < span.count; i++) {
            assert.equal(packet[160 + (span.index + i) * 32], 6);
            for (const field of [1, 30, 31]) {
                const offset = packet[160 + (span.index + i) * 32 + field];
                if (offset)
                    assert.ok(offset >= span.start && offset < span.end);
            }
        }
    }
}

test("GUI resize repairs control string ranges before retained multiline relocation", () => {
    const app = application(0),
        reference = application(0, true);
    function build(a: typeof app) {
        const E = a.Element,
            label = new E("text", {
                text: "seed",
                height: 120,
                fontFamily: "serif",
                font: "font.ttf",
            }),
            entries = [
                new E("entry", { text: "", height: 36 }),
                new E("entry", {
                    text: "",
                    accessibleName: "named entry",
                    height: 36,
                }),
                new E("entry", { text: "initial", height: 36 }),
                new E("entry", { text: "", height: 36 }),
            ];
        a.window.setRoot(
            new E("column", {}, [
                label,
                new E("image", { src: "image.png", width: 20, height: 20 }),
                new E("button", { text: "before", height: 36 }),
                ...entries,
            ]),
        );
        return { label, entries };
    }
    const actual = build(app),
        expected = build(reference),
        snapshots: {
            packet: Uint32Array;
            bytes: Uint32Array;
            scene: any;
            ranges: string;
        }[] = [];
    for (let turn = 0; turn < 3; turn++) {
        const before = app.window._scenePacket;
        snapshots.push({
            packet: before,
            bytes: before.slice(),
            scene: app.window._scene,
            ranges: JSON.stringify(app.window._scene.stringRanges),
        });
        for (const [a, elements] of [
            [app, actual],
            [reference, expected],
        ] as const) {
            for (const [i, entry] of elements.entries.entries())
                a.queue.push({
                    code: 5,
                    id: entry.id,
                    text:
                        (turn + i) % 3 === 2
                            ? ""
                            : "native 🐈 " + "x".repeat(turn * 32),
                });
            a.deliver();
            a.queue.push({
                code: 2,
                id: 0,
                width: 820 + turn,
                height: 700 + turn,
            });
            a.deliver();
        }
        sameGeometry(app, reference);
        assert.equal(app.window._scenePacket[12], 0);
        // Deliberately check actual relocated pointers first: stale metadata
        // becomes an invalid native packet only on the following text growth.
        for (const text of ["one\n\ntwo\n", "short", "🐈\n".repeat(12)]) {
            const before = app.receipt().full;
            app.edit(actual.label, { text });
            reference.edit(expected.label, { text });
            assert.equal(
                app.receipt().full,
                before,
                "retain the text transaction",
            );
            checkPacketSpans(app);
            sameGeometry(app, reference);
        }
        for (const snapshot of snapshots) {
            assert.deepEqual(snapshot.packet, snapshot.bytes);
            assert.equal(
                JSON.stringify(snapshot.scene.stringRanges),
                snapshot.ranges,
            );
        }
    }
});

test("GUI geometry reflow matches full layout through dynamic fractional nested scenes and navigation", () => {
    const app = application(0),
        reference = application(0, true);
    function build(a: typeof app) {
        const E = a.Element,
            label = new E("text", {
                text: "🐈\n\nlast\n",
                lineHeight: 13.3,
                padding: [1.2, 2.3, 3.4, 4.5],
                background: "#20304050",
                borderWidth: 0.75,
                radius: 2.125,
            }),
            entry = new E("entry", {
                text: "e",
                width: "fill",
                height: 25.125,
            }),
            toggle = new E("toggle", { text: "toggle", height: 27.25 }),
            inner = new E(
                "column",
                {
                    width: "fill",
                    height: 94.625,
                    gap: 0.1,
                    scroll: true,
                    clip: true,
                    scrollX: 0.1,
                    scrollY: 7.3,
                    padding: [1.1, 2.2, 3.3, 4.4],
                },
                [label, entry, toggle],
            ),
            image = new E("image", {
                src: "pixels.png",
                width: "fill",
                height: 23.625,
                imageFit: "cover",
            }),
            drawing = new E("drawing", {
                width: "fill",
                height: 42.125,
                commands: [
                    {
                        op: "fillRect",
                        x: 0.1,
                        y: 1.3,
                        width: 12.2,
                        height: 17.1,
                        radius: 3.2,
                        color: "#98765432",
                    },
                    {
                        op: "strokeRect",
                        x: -2.3,
                        y: 0.2,
                        width: 9.1,
                        height: 15.2,
                        lineWidth: 0.75,
                        color: "#abcdef",
                    },
                    {
                        op: "circle",
                        x: 13.2,
                        y: 9.1,
                        radius: 4.25,
                        color: "#321654",
                    },
                    {
                        op: "line",
                        x1: 0.1,
                        y1: -0.5,
                        x2: 25.2,
                        y2: 26.4,
                        lineWidth: 1.25,
                        color: "#456789",
                    },
                ],
            }),
            root = new E(
                "column",
                {
                    padding: [2.1, 3.2, 4.3, 5.4],
                    gap: 1 / 3,
                    align: "stretch",
                    scroll: true,
                    clip: true,
                    scrollY: 1.1,
                },
                [
                    inner,
                    new E(
                        "row",
                        {
                            height: "fill",
                            minHeight: 13.2,
                            maxHeight: 91.125,
                            gap: 0.3,
                            align: "stretch",
                        },
                        [
                            new E(
                                "column",
                                {
                                    width: "fill",
                                    minWidth: 12.3,
                                    maxWidth: 123.125,
                                    gap: 0.2,
                                },
                                [image, drawing],
                            ),
                            new E("column", { width: "auto", height: "auto" }, [
                                new E("text", {
                                    text: "intrinsic\nheight",
                                    lineHeight: 14.2,
                                }),
                            ]),
                        ],
                    ),
                ],
            );
        a.window.setRoot(root);
        return { root, label, entry, toggle, inner, image, drawing };
    }
    const actual = build(app),
        expected = build(reference);
    for (let i = 0; i < 12; i++) {
        for (const [a, elements] of [
            [app, actual],
            [reference, expected],
        ] as const) {
            a.edit(elements.label, {
                text: ["", "é\n\n🐈\n", "short\nend", "\ud800\n\udc00"][i % 4],
            });
            if (i % 3 === 0)
                a.edit(elements.label, {
                    font: i % 2 ? "alternate.ttf" : "font.ttf",
                    fontFamily: i === 6 ? "" : i % 2 ? "serif" : "sans",
                    fontSize: 13.25 + i,
                    color: "#12345678",
                });
            if (i > 0 && i % 4 === 0)
                a.edit(elements.image, {
                    src: (i / 4) % 2 ? "other.png" : "pixels.png",
                    imageFit: (i / 4) % 2 ? "stretch" : "contain",
                });
            if (i > 0 && i % 5 === 0)
                a.edit(elements.drawing, {
                    commands: [
                        {
                            op: "circle",
                            x: 1.2 + i,
                            y: 3.4,
                            radius: 5.6,
                            color: "#fedcba",
                        },
                    ],
                });
            a.edit(elements.inner, { scrollX: i / 3, scrollY: i * 1.125 });
            a.queue.push({
                code: 5,
                id: elements.entry.id,
                text: "native 🐈 " + "x".repeat(i * 7),
            });
            a.queue.push({ code: 6, id: elements.toggle.id, value: i % 2 });
            a.deliver();
        }
        const prior = app.window._scenePacket,
            saved = prior.slice(),
            oldScene = app.window._scene,
            spans = JSON.stringify([...oldScene.textRecords]),
            epochs = [...app.window._attached.values()].map(
                (t: any) => t.epoch,
            );
        for (const a of [app, reference]) {
            a.queue.push({ code: 3, id: 0, scale: (i % 2) + 1 });
            a.queue.push({
                code: 2,
                id: 0,
                width: [820, 410.125, 760.25][i % 3],
                height: [700, 333.3, 650.5][i % 3],
            });
            a.deliver();
        }
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.deepEqual(prior, saved);
        assert.equal(JSON.stringify([...oldScene.textRecords]), spans);
        assert.deepEqual(
            [...app.window._attached.values()].map((t: any) => t.epoch),
            epochs,
        );
        for (const [a, elements] of [
            [app, actual],
            [reference, expected],
        ] as const)
            a.edit(elements.label, { text: "after resize\n\n" + i });
        sameGeometry(app, reference);
        checkPacketSpans(app);
    }
    // Real page navigation still does a complete rebuild and fresh ownership.
    for (const name of ["Settings", "Services", "Settings", "Services"])
        for (const a of [app, reference]) {
            a.window.setRoot(a.root);
            const control = a.root.children[1].children.find(
                (e: any) => e.properties.text === name,
            );
            a.queue.push({ code: 4, id: control.id });
            a.deliver();
            checkPacketSpans(a);
        }
    sameGeometry(app, reference);
});

test("GUI native reflow failures preserve committed state and proof mismatch uses full rebuild", () => {
    for (const failure of [true, "service"] as const) {
        const app = application(failure === "service" ? 1 : 0, false, true),
            reference = application(0, true);
        for (const a of [app, reference]) {
            a.data("one\ntwo\nthree\n");
            a.scroll();
            a.edit(a.input, { text: "", accessibleName: "" });
            a.queue.push({ code: 5, id: a.input.id, text: "native 🐈" });
            a.deliver();
        }
        const packet = app.window._scenePacket,
            saved = packet.slice(),
            scene = app.window._scene,
            spans = JSON.stringify([...scene.textRecords]),
            ranges = JSON.stringify(scene.stringRanges),
            attached = app.window._attached,
            bounds = JSON.stringify(app.root.bounds),
            events = app.events.length;
        app.fail(failure);
        app.queue.push({ code: 2, id: 0, width: 820, height: 700 });
        assert.throws(
            () => app.deliver(),
            /GUI (native service|scene update) failed/,
        );
        assert.equal(app.window._scenePacket, packet);
        assert.deepEqual(packet, saved);
        assert.equal(app.window._scene, scene);
        assert.equal(JSON.stringify([...scene.textRecords]), spans);
        assert.equal(JSON.stringify(scene.stringRanges), ranges);
        assert.equal(app.window._attached, attached);
        assert.equal(JSON.stringify(app.root.bounds), bounds);
        assert.equal(app.events.length, events);
        app.fail(false);
        // Stale viewport text/scroll paths must retry full rendering.
        for (const a of [app, reference]) {
            a.window._width = 820;
            a.window._height = 700;
            a.edit(a.logText, { text: "retry\n\n🐈" });
        }
        sameGeometry(app, reference);
        checkPacketSpans(app);
        // Deliberately remove the internal proof. No public state is changed.
        app.window._scene = { ...app.window._scene, structure: new Map() };
        const before = app.receipt().colorParses;
        for (const a of [app, reference]) {
            a.queue.push({ code: 2, id: 0, width: 760, height: 650 });
            a.deliver();
        }
        assert.ok(
            app.receipt().colorParses > before,
            "unproved structure uses ordinary paint construction",
        );
        sameGeometry(app, reference);
        checkPacketSpans(app);
    }
});

for (const sizing of ["fixed", "fill/stretch", "intrinsic"])
    test(`GUI resize services GTK while sizing ${sizing} siblings`, (t) => {
        const app = application(1 / 20, false, true),
            reference = application(0, true, true);
        for (const a of [app, reference]) {
            const leaves = Array.from(
                { length: 100 },
                () =>
                    new a.Element("text", {
                        text: "leaf",
                        ...(sizing === "fill/stretch"
                            ? { height: "fill" }
                            : { width: 60, height: 20 }),
                    }),
            );
            a.window.setRoot(
                new a.Element(
                    "column",
                    { align: "stretch", justify: "center" },
                    sizing === "intrinsic"
                        ? [new a.Element("column", { width: 320 }, leaves)]
                        : leaves,
                ),
            );
        }
        const packet = app.window._scenePacket,
            saved = packet.slice();
        app.queue.push({ code: 2, id: 0, width: 820, height: 700 });
        app.deliver();
        reference.window._width = 820;
        reference.window._height = 700;
        reference.render();
        sameGeometry(app, reference);
        assert.deepEqual(packet, saved);
        const { maxWorkGap, services } = app.receipt();
        t.diagnostic(JSON.stringify({ sizing, maxWorkGap, services }));
        assert.ok(services > 0);
        assert.ok(
            maxWorkGap <= 260,
            "sizing must retain the existing elapsed service budget (modeled work, not native milliseconds)",
        );
    });

test("GUI reflow checkpoints service the committed scene before resize listeners and later input", () => {
    const app = application(1 / 20, false, true);
    app.data(
        Array.from({ length: 28 }, (_, i) => "service stdout " + i).join("\n") +
            "\n",
    );
    app.scroll();
    const packet = app.window._scenePacket,
        saved = packet.slice(),
        bounds = JSON.stringify(app.root.bounds),
        events = app.events.length,
        takes = app.takes,
        services = app.receipt().services;
    let constructing = true,
        checked = 0;
    app.check(() => {
        if (!constructing) return;
        checked++;
        assert.equal(app.window._scenePacket, packet);
        assert.deepEqual(packet, saved);
        assert.equal(JSON.stringify(app.root.bounds), bounds);
        assert.equal(app.events.length, events);
        assert.equal(
            app.takes,
            takes + 3,
            "only the initial batch take and its empty receipt",
        );
    });
    app.checkRecording(() => {
        constructing = false;
    });
    app.queue.push(
        { code: 2, id: 0, width: 820, height: 700 },
        { code: 4, id: app.run.id },
    );
    app.deliver();
    assert.ok(checked > 0 && app.receipt().services > services);
    assert.deepEqual(
        app.events.slice(events).map((e: any) => e.type),
        ["resize", "activate", "state"],
    );
    assert.equal(app.root.bounds.width, 820);
    checkPacketSpans(app);
});

function sameGeometry(
    app: ReturnType<typeof application>,
    reference: ReturnType<typeof application>,
) {
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    const frames = (element: any): any => ({
        id: element.id,
        bounds: JSON.parse(JSON.stringify(element.bounds)),
        children: element.children.map(frames),
    });
    assert.deepEqual(
        JSON.parse(JSON.stringify(frames(app.window._root))),
        JSON.parse(JSON.stringify(frames(reference.window._root))),
    );
    const clips = (a: typeof app) =>
        Array.from(a.window._scene.textRecords, ([element, span]: any) => [
            element.id,
            JSON.parse(JSON.stringify(span.clip)),
        ]);
    assert.deepEqual(clips(app), clips(reference));
}

test("GUI retained scroll preserves exact fractional geometry, clips and relocated text spans", () => {
    const app = application(0),
        reference = application(0, true);
    const build = (a: typeof app) => {
        const first = new a.Element("text", {
            text: "first\n\n猫 🐈\n",
            height: 260.25,
            width: "fill",
            x: -3.125,
            y: 0.1,
            padding: [1.125, 2.25, 3.5, 4.1],
            background: "#12345678",
            borderWidth: 0.75,
            borderColor: "#aabbcc",
            radius: 3.25,
            clip: true,
            lineHeight: 17.3,
        });
        const second = new a.Element("text", {
            text: "café\né",
            width: 150.3,
            padding: 2.1,
            y: -40.625,
            height: "auto",
            lineHeight: 26.3,
            scroll: true,
        });
        const viewport = new a.Element(
            "column",
            {
                width: 310.25,
                height: 130.125,
                padding: [4.3, 7.125, 6.1, 5.625],
                gap: 2.25,
                scroll: true,
                clip: true,
                background: "#abcdef",
                borderWidth: 1.5,
                scrollX: 0.1,
                scrollY: 0.3,
                x: -10.3,
                y: 4.25,
            },
            [first, second],
        );
        const root = new a.Element("column", { padding: 3.1, clip: true }, [
            a.input,
            viewport,
            a.run,
        ]);
        // The sample's controls must be detached before moving to this root.
        a.root.setChildren([]);
        a.window.setRoot(root);
        return { first, second, viewport };
    };
    // Use fresh controls: the sample's input/run still belong to detached rows.
    const setup = (a: typeof app) => {
        a.input = new a.Element("entry", {
            text: "focus 🐈",
            width: 200,
            height: 36,
        });
        a.run = new a.Element("button", {
            text: "Run",
            width: 100,
            height: 36,
        });
        return build(a);
    };
    const actual = setup(app),
        expected = setup(reference);
    sameGeometry(app, reference);
    const attached = app.window._attached;
    const old: {
        packet: Uint32Array;
        bytes: Uint32Array;
        scene: any;
        metadata: string;
    }[] = [];
    for (let i = 0; i < 12; i++) {
        old.push({
            packet: app.window._scenePacket,
            bytes: app.window._scenePacket.slice(),
            scene: app.window._scene,
            metadata: JSON.stringify([...app.window._scene.textRecords]),
        });
        const patch = {
            scrollX: [0.1, 24.625, 12.1, 0][i % 4],
            scrollY: [104.1, 18.625, 1 / 3, 0][i % 4],
        };
        const before = app.receipt().layouts;
        app.edit(actual.viewport, patch);
        reference.edit(expected.viewport, patch);
        assert.equal(app.receipt().layouts, before);
        assert.equal(app.window._attached, attached);
        sameGeometry(app, reference);
        const text = ["a\n\n終わり\n", "é", "x".repeat(300), "🐈\n".repeat(28)][
            i % 4
        ]!;
        // Change counts both before and after a sibling's packet spans. Auto
        // height deliberately forces layout for the second leaf when needed.
        app.edit(actual.first, { text });
        reference.edit(expected.first, { text });
        app.edit(actual.second, { text: i % 2 ? "猫\nfin" : "a\nb" });
        reference.edit(expected.second, { text: i % 2 ? "猫\nfin" : "a\nb" });
        sameGeometry(app, reference);
    }
    for (const saved of old) {
        assert.deepEqual(saved.packet, saved.bytes);
        assert.equal(
            JSON.stringify([...saved.scene.textRecords]),
            saved.metadata,
        );
    }
});

test("GUI nested scrolls, interactive descendants and mixed patches choose proven geometry or full layout", () => {
    const app = application(0),
        reference = application(0, true);
    const build = (a: typeof app) => {
        const label = new a.Element("text", {
            text: "a\n猫\n",
            height: 200,
            clip: true,
            padding: 3.25,
        });
        const inner = new a.Element(
            "column",
            {
                height: 90,
                width: 180,
                scroll: true,
                clip: true,
                padding: 6.1,
                y: -8.3,
            },
            [label],
        );
        const outer = new a.Element(
            "column",
            { height: 120, width: 220, scroll: true, clip: true, padding: 4.2 },
            [inner],
        );
        const root = new a.Element("column", { clip: true, x: -9.1, y: 5.3 }, [
            outer,
        ]);
        a.window.setRoot(root);
        return { label, inner, outer };
    };
    const actual = build(app),
        expected = build(reference);
    for (const [target, patch, full] of [
        ["outer", { scrollX: 2.3, scrollY: 15.1 }, true],
        ["inner", { scrollX: 7.25, scrollY: 13.3 }, false],
        ["inner", { scrollY: 54.25, padding: 4.125 }, true],
        ["inner", { scrollY: 99.125 }, false],
    ] as const) {
        const before = app.receipt().layouts;
        app.edit(actual[target], patch);
        reference.edit(expected[target], patch);
        assert.equal(app.receipt().layouts - before, full ? 1 : 0);
        sameGeometry(app, reference);
    }
    for (const a of [app, reference]) {
        const group = a === app ? actual : expected;
        group.inner.setChildren([
            group.label,
            new a.Element("entry", {
                text: "unchanged",
                width: 80,
                height: 36,
            }),
        ]);
    }
    const before = app.receipt().layouts;
    app.edit(actual.inner, { scrollY: 12.5 });
    reference.edit(expected.inner, { scrollY: 12.5 });
    assert.equal(app.receipt().layouts, before + 1);
    sameGeometry(app, reference);
});

test("GUI retained scroll rolls back service and recording failures before retrying text and scroll", () => {
    for (const failure of [true, "service"] as const) {
        const app = application(1),
            reference = application(0, true);
        for (const a of [app, reference])
            a.data(
                Array.from(
                    { length: 28 },
                    (_, i) => "service stdout " + i + " 猫",
                ).join("\n") + "\n",
            );
        const stable = {
            packet: app.window._scenePacket,
            scene: app.window._scene,
            attached: app.window._attached,
            bounds: JSON.stringify(app.logText.bounds),
            props: app.log.properties,
        };
        const bytes = stable.packet.slice(),
            metadata = JSON.stringify([...stable.scene.textRecords]);
        const takes = app.takes;
        app.check(() => {
            assert.equal(app.window._scene, stable.scene);
            assert.equal(app.window._scenePacket, stable.packet);
            assert.equal(app.window._attached, stable.attached);
            assert.equal(JSON.stringify(app.logText.bounds), stable.bounds);
            assert.equal(
                app.takes,
                takes,
                "construction service never takes events",
            );
        });
        app.fail(failure);
        assert.throws(
            () => app.edit(app.log, { scrollY: 104 }),
            /GUI (native service|scene update) failed/,
        );
        app.check(() => {});
        assert.equal(app.log.properties, stable.props);
        assert.equal(app.window._scenePacket, stable.packet);
        assert.equal(app.window._scene, stable.scene);
        assert.equal(app.window._attached, stable.attached);
        assert.equal(JSON.stringify(app.logText.bounds), stable.bounds);
        assert.deepEqual(stable.packet, bytes);
        assert.equal(JSON.stringify([...stable.scene.textRecords]), metadata);
        app.fail(false);
        for (const a of [app, reference]) {
            a.edit(a.log, { scrollY: 0.125 });
            a.edit(a.logText, { text: "ASCII\n🐈\n\n" });
            a.edit(a.log, { scrollX: 12.3, scrollY: 104.25 });
        }
        sameGeometry(app, reference);
    }
});

test("GUI reentrant scroll getters and stale viewport dimensions fall back to full layout", () => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference])
        a.data("service stdout 0\nservice stdout 1\n");
    let reads = 0;
    const before = app.receipt().layouts;
    for (const a of [app, reference])
        a.edit(a.log, {
            get scrollY() {
                reads++;
                a.status.update({ text: "reentrant 🐈" });
                return 1.3;
            },
        });
    assert.equal(reads, 2);
    assert.equal(
        app.receipt().layouts,
        before + 1,
        "getter replaced the captured committed packet",
    );
    sameGeometry(app, reference);
    const packet = app.window._scenePacket,
        scene = app.window._scene,
        props = app.log.properties;
    for (const scroll of [{ scrollX: -0.125 }, { scrollY: -104 }])
        assert.throws(
            () => app.edit(app.log, scroll),
            /GUI number outside supported range/,
        );
    assert.equal(app.window._scenePacket, packet);
    assert.equal(app.window._scene, scene);
    assert.equal(
        app.log.properties,
        props,
        "negative offsets retain the existing validation/rollback contract",
    );
    for (const field of ["_width", "_height", "_scaleFactor"]) {
        for (const a of [app, reference]) a.window[field] += 1;
        const layouts = app.receipt().layouts;
        const oldPacket = app.window._scenePacket,
            oldScene = app.window._scene;
        app.fail(true);
        assert.throws(
            () => app.edit(app.log, { scrollY: 16.125 }),
            /scene update failed/,
        );
        assert.equal(app.window._scenePacket, oldPacket);
        assert.equal(app.window._scene, oldScene);
        app.fail(false);
        app.edit(app.log, { scrollY: 16.125 });
        reference.edit(reference.log, { scrollY: 16.125 });
        assert.equal(app.receipt().layouts, layouts + 2);
        sameGeometry(app, reference);
    }
});

for (const first of [19, 24, 28])
    test(`GUI cold ${first}-line packet bounds bulk preparation and its finite service tail`, (t) => {
        const app = application(1 / 20, false, true),
            reference = application(0, true);
        const packet = app.window._scenePacket,
            saved = packet.slice();
        const scene = app.window._scene,
            metadata = JSON.stringify([...scene.textRecords]);
        app.check(() => {
            assert.equal(app.window._scenePacket, packet);
            assert.equal(app.window._scene, scene);
            assert.deepEqual(packet, saved);
            assert.equal(JSON.stringify([...scene.textRecords]), metadata);
        });
        const chunk =
            Array.from({ length: first }, (_, i) => "service stdout " + i).join(
                "\n",
            ) + "\n";
        app.data(chunk);
        reference.data(chunk);
        app.stop();
        const receipt = app.receipt();
        t.diagnostic(JSON.stringify({ first, ...receipt }));
        assert.deepEqual(
            effectiveScene(app.window._scenePacket),
            effectiveScene(reference.window._scenePacket),
        );
        assert.equal(
            receipt.copies.views,
            0,
            "private fixed buffers do not need species preparation",
        );
        assert.ok(
            receipt.copies.sets <= 8,
            "bounded template preparation independent of burst line count",
        );
        assert.ok(
            receipt.ticks + receipt.copies.runtimeStatements < 1600,
            "reduce total cold work, including selected builtin preparation and service checks",
        );
        assert.equal(
            receipt.copies.sameBufferSets,
            0,
            "avoid the selected managed same-buffer element loops",
        );
        assert.ok(
            receipt.copies.maxMove <= 4096,
            "bounded native replication between checkpoints",
        );
        assert.ok(
            receipt.maxWorkGap <= 260,
            "include selected builtin work and the finite recording tail",
        );
    });

test("GUI cold growth and steady real stdout preserve drawables, ownership and scrolling", (t) => {
    const app = application(1 / 20, false, true),
        reference = application(0, true);
    const costs: { name: string; work: number }[] = [];
    function burst(first: number, count: number, name: string) {
        app.turn();
        const before = app.receipt(),
            work = before.ticks + before.copies.runtimeStatements,
            packet = app.window._scenePacket,
            saved = packet.slice(),
            scene = app.window._scene,
            metadata = JSON.stringify([...scene.textRecords]);
        const chunk =
            Array.from(
                { length: count },
                (_, i) => "service stdout " + (first + i),
            ).join("\n") + "\n";
        app.data(chunk);
        reference.data(chunk);
        const after = app.receipt();
        costs.push({
            name,
            work: after.ticks + after.copies.runtimeStatements - work,
        });
        assert.deepEqual(
            effectiveScene(app.window._scenePacket),
            effectiveScene(reference.window._scenePacket),
        );
        assert.deepEqual(packet, saved);
        assert.equal(JSON.stringify([...scene.textRecords]), metadata);
        assert.equal(after.layouts, 0);
        assert.equal(app.window._scenePacket[12], 1);
    }
    // Both original cold growth packets, then the complete real 900-line
    // distribution. Cross 9/10 and 99/100; neither width nor LF positions may
    // be inferred from the byte length or the previous packet alone.
    burst(0, 19, "cold-19");
    burst(19, 24, "grow-28");
    for (let first = 43; first < 900; first += 19)
        burst(first, Math.min(19, 900 - first), "steady");
    app.stop();
    // Source work is diagnostic; compiled latency uses the desktop trace.
    t.diagnostic(JSON.stringify(costs));
    assert.ok(
        app.receipt().maxWorkGap <= 260,
        "retain bounded private service gaps",
    );
    for (const a of [app, reference]) a.scroll();
    assert.equal(app.log.properties.scrollY, reference.log.properties.scrollY);
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    sameGeometry(app, reference);
});

test("GUI real 368/413-line stdout deliveries use private byte copies with full render parity", () => {
    for (const offsetViews of [false, true]) {
        const app = application(1 / 20, false, true, offsetViews),
            full = application(0, true);
        let next = 0;
        // Artifact 15435435461: keep every delivered byte and all 28 visible lines.
        for (const count of [31, 101, 36, 60, 51, 45, 44, 45]) {
            app.turn();
            const receipt = app.receipt(),
                before = { ...receipt.copies },
                packet = app.window._scenePacket,
                saved = packet.slice(),
                chunk =
                    Array.from(
                        { length: count },
                        () => "service stdout " + next++,
                    ).join("\n") + "\n";
            app.data(chunk);
            full.data(chunk);
            assert.deepEqual(
                effectiveScene(app.window._scenePacket),
                effectiveScene(full.window._scenePacket),
            );
            assert.deepEqual(packet, saved);
            if (next >= 368) {
                const after = app.receipt();
                const accessibility =
                    after.accessibilityCopies - receipt.accessibilityCopies;
                assert.ok(accessibility > 0 && accessibility <= 4);
                assert.equal(
                    after.copies.bulkCopies - before.bulkCopies - accessibility,
                    2,
                );
                assert.equal(after.copies.sets - before.sets, 0);
            }
        }
        assert.equal(app.events.at(-1).lines, 413);
        assert.equal(
            app.logText.properties.text,
            Array.from(
                { length: 28 },
                (_, i) => "service stdout " + (385 + i),
            ).join("\n"),
        );
        const text = app.logText.properties.text;
        // Equal byte length still proves nothing about LF positions. Also exercise
        // a line-count mismatch which first tries, then discards, the private copy.
        for (const value of [
            text.replace("386\nservice", "386x\nservic"),
            text + "\nlast",
        ]) {
            const before = app.receipt().copies.bulkCopies,
                accessibility = app.receipt().accessibilityCopies,
                packet = app.window._scenePacket,
                bytes = packet.slice();
            app.update(value);
            full.update(value);
            const after = app.receipt();
            assert.equal(
                after.copies.bulkCopies -
                    before -
                    (after.accessibilityCopies - accessibility),
                2,
            );
            assert.deepEqual(
                effectiveScene(app.window._scenePacket),
                effectiveScene(full.window._scenePacket),
            );
            assert.deepEqual(packet, bytes);
        }
    }
});

test("GUI packed LF fusion preserves arbitrary equal-size layouts, font spans and rollback", () => {
    for (const fonts of [
        { fontFamily: "" },
        { fontFamily: "Abel", font: "/app/assets/Abel-Regular.ttf" },
    ]) {
        const app = application(),
            full = application(0, true);
        function tree(a: typeof app) {
            const label = new a.Element("text", {
                text: "seed",
                height: 780,
                lineHeight: 17.3,
                ...fonts,
            });
            a.window.setRoot(
                new a.Element("column", {}, [
                    new a.Element("image", { src: "picture.png", height: 20 }),
                    label,
                    new a.Element("text", { text: "after 🐈" }),
                    new a.Element("entry", { text: "native control" }),
                ]),
            );
            return label;
        }
        const labels = [tree(app), tree(full)];
        const values = [
            "aa\nb\n",
            "a\nbb\n", // Equal bytes/count, different LF positions.
            "a\nb\nc",
            "ab\n\nc", // Blank interior line; same total byte length.
            "a\nb\nc",
            "a\nb\n\n", // More lines in the same capacity.
            "ab\nc",
            "abcd", // Fewer lines must abandon private reuse.
            "a\0hidden\né 🐈",
            "é 🐈 é\n\ud800\n\udc00",
            "\n\n\n",
            "",
            "x".repeat(300),
            "\nlast\n",
            "一\n二\n三",
        ];
        for (const text of values) {
            const packet = app.window._scenePacket,
                saved = packet.slice(),
                scene = app.window._scene,
                metadata = JSON.stringify([...scene.textRecords]),
                ranges = JSON.stringify(scene.stringRanges),
                props = labels[0].properties;
            if (text.includes("\0")) {
                for (const [i, a] of [app, full].entries())
                    assert.throws(
                        () => a.edit(labels[i], { text }),
                        /without NUL/,
                    );
                assert.equal(app.window._scenePacket, packet);
                assert.equal(labels[0].properties, props);
                assert.deepEqual(packet, saved);
                continue;
            }
            app.fail(true);
            assert.throws(
                () => app.edit(labels[0], { text }),
                /scene update failed/,
            );
            assert.equal(app.window._scenePacket, packet);
            assert.equal(app.window._scene, scene);
            assert.equal(labels[0].properties, props);
            assert.deepEqual(packet, saved);
            assert.equal(JSON.stringify([...scene.textRecords]), metadata);
            assert.equal(JSON.stringify(scene.stringRanges), ranges);
            app.fail(false);
            for (const [i, a] of [app, full].entries())
                a.edit(labels[i], { text });
            assert.deepEqual(
                effectiveScene(app.window._scenePacket),
                effectiveScene(full.window._scenePacket),
            );
            assert.deepEqual(packet, saved);
            assert.equal(JSON.stringify(scene.stringRanges), ranges);
        }
    }
});

for (const first of [19, 24])
    test(`GUI cold first ${first}-line stdout burst and first application status avoid redundant framing and relocation`, (t) => {
        const app = application(),
            reference = application(0, true);
        const snapshots: {
            packet: Uint32Array;
            bytes: Uint32Array;
            scene: any;
            metadata: string;
        }[] = [];
        const profiles: any[] = [];
        function observe(name: string, action: (a: typeof app) => void) {
            const before = structuredClone(app.receipt()),
                serviceAt = app.serviceWork.length,
                paintAt = app.paintEntries.length;
            snapshots.push({
                packet: app.window._scenePacket,
                bytes: app.window._scenePacket.slice(),
                scene: app.window._scene,
                metadata: JSON.stringify([...app.window._scene.textRecords]),
            });
            app.turn();
            action(app);
            action(reference);
            app.stop();
            const after = structuredClone(app.receipt());
            const phases = Object.fromEntries(
                Object.keys(after.phases).map((k) => [
                    k,
                    (after.phases[k] || 0) - (before.phases[k] || 0),
                ]),
            );
            const profile = {
                name,
                phases,
                statements: after.ticks - before.ticks,
                accessibility:
                    after.textAccessibilityWork - before.textAccessibilityWork,
                builtin:
                    after.copies.runtimeStatements -
                    before.copies.runtimeStatements,
                sets: after.copies.sets - before.copies.sets,
                searches:
                    after.stringWork.searches - before.stringWork.searches,
                beforePaint: app.paintEntries
                    .slice(paintAt, paintAt + 1)
                    .map(
                        (s: { ticks: number; builtin: number }) =>
                            s.ticks -
                            before.ticks +
                            s.builtin -
                            before.copies.runtimeStatements,
                    ),
                firstService: app.serviceWork
                    .slice(serviceAt, serviceAt + 1)
                    .map(
                        (s: { ticks: number; builtin: number }) =>
                            s.ticks -
                            before.ticks +
                            s.builtin -
                            before.copies.runtimeStatements,
                    ),
            };
            profiles.push(profile);
            assert.deepEqual(
                effectiveScene(app.window._scenePacket),
                effectiveScene(reference.window._scenePacket),
            );
            assert.equal(app.window._scenePacket[12], 1);
            assert.equal(after.layouts, 0);
            return profile;
        }
        let next = 0;
        function burst(count: number) {
            const records = Array.from(
                { length: count },
                () => "service stdout " + next++,
            );
            return observe("stdout-" + count, (a) =>
                a.data(records.join("\n") + "\n"),
            );
        }
        const cold = burst(first);
        assert.equal(app.events.at(-1).type, "stdout");
        assert.equal(app.events.at(-1).lines, first);
        const firstStatus = observe("first-status", (a) => a.activate());
        assert.equal(app.status.properties.text, "Actions: 1 · gateway");
        assert.equal(app.events.at(-1).type, "state");
        assert.equal(app.events.at(-1).lines, first);
        const later = first === 19 ? [95, 59] : [62];
        for (const count of later) burst(count);
        observe("later-status", (a) => a.activate());
        assert.deepEqual(
            app.events
                .filter((e: any) => e.type === "stdout" || e.type === "state")
                .map((e: any) => [e.type, e.lines]),
            [
                ["stdout", first],
                ["state", first],
                ...later.map((_, i) => [
                    "stdout",
                    first + later.slice(0, i + 1).reduce((a, b) => a + b, 0),
                ]),
                ["state", next],
            ],
        );
        assert.equal(
            app.logText.properties.text,
            Array.from(
                { length: 28 },
                (_, i) => "service stdout " + (next - 28 + i),
            ).join("\n"),
        );
        for (const snapshot of snapshots) {
            assert.deepEqual(snapshot.packet, snapshot.bytes);
            assert.equal(
                JSON.stringify([...snapshot.scene.textRecords]),
                snapshot.metadata,
            );
        }
        t.diagnostic(JSON.stringify({ first, profiles }));
        assert.equal(
            cold.searches,
            0,
            "small first burst needs no per-line managed searches",
        );
        assert.ok(
            (cold.phases.framing || 0) < 45,
            "bounded work before the first paint service point",
        );
        assert.ok(
            firstStatus.sets <= 3,
            "first status growth must avoid unrelated relocation copies",
        );
        const statusWork = firstStatus.statements + firstStatus.builtin;
        assert.ok(
            statusWork - firstStatus.accessibility < 200,
            "preserve the cold draw and event work limit",
        );
        assert.ok(
            firstStatus.accessibility < 60,
            "bound the incremental accessibility trailer work",
        );
    });

test("GUI replicated text templates preserve divergent kept records, fonts and line operands", () => {
    for (const fonts of [
        { fontFamily: "" },
        { fontFamily: "sans" },
        { fontFamily: "", font: "/app/assets/Abel-Regular.ttf" },
        { fontFamily: "Abel", font: "/app/assets/Abel-Regular.ttf" },
    ]) {
        const app = application(),
            reference = application(0, true);
        function tree(a: typeof app) {
            const label = new a.Element("text", {
                text: "x",
                height: 160,
                lineHeight: 17.5,
                ...fonts,
            });
            a.window.setRoot(
                new a.Element("column", {}, [
                    new a.Element("text", { text: "before café" }),
                    label,
                    new a.Element("text", { text: "after 🐈" }),
                    new a.Element("entry", { text: "control" }),
                ]),
            );
            return label;
        }
        const actual = tree(app),
            expected = tree(reference);
        const previousEnd = app.window._scene.bytes;
        app.edit(actual, { text: "appended short label" });
        reference.edit(expected, { text: "appended short label" });
        assert.equal(
            app.window._scene.textRecords.get(actual).start,
            previousEnd,
            "grow the edited span itself from its relocated tail position",
        );
        assert.deepEqual(
            effectiveScene(app.window._scenePacket),
            effectiveScene(reference.window._scenePacket),
        );
        // Shrink, grow by one, grow by a non-power of two, cross the 32-record
        // move bound, then reuse a packed span with empty/trailing UTF-8 lines.
        for (const count of [3, 2, 19, 24, 28, 129, 130, 1, 0, 4]) {
            const text = Array.from({ length: count }, (_, i) =>
                i % 3 ? "é 🐈 é \ud800 " + i : "",
            ).join("\n");
            const before = app.window._scenePacket,
                saved = before.slice();
            app.edit(actual, { text });
            reference.edit(expected, { text });
            assert.deepEqual(
                effectiveScene(app.window._scenePacket),
                effectiveScene(reference.window._scenePacket),
            );
            assert.deepEqual(before, saved);
            assert.equal(app.window._scenePacket[12], 1);
        }
        assert.equal(app.receipt().copies.sameBufferSets, 0);
        assert.ok(app.receipt().copies.maxMove <= 4096);
        assert.ok(app.receipt().copies.moves > 0);
    }
});

test("GUI cold status growth rolls back appended bytes and metadata on recording failure", () => {
    const app = application(0),
        reference = application(0, true);
    const burst =
        Array.from({ length: 24 }, (_, i) => "service stdout " + i).join("\n") +
        "\n";
    app.data(burst);
    reference.data(burst);
    const packet = app.window._scenePacket,
        bytes = packet.slice(),
        scene = app.window._scene,
        metadata = JSON.stringify([...scene.textRecords]),
        props = app.status.properties,
        attached = app.window._attached;
    app.fail(true);
    assert.throws(() => app.activate(), /scene update failed/);
    assert.equal(app.status.properties, props);
    assert.equal(app.window._scenePacket, packet);
    assert.deepEqual(packet, bytes);
    assert.equal(app.window._scene, scene);
    assert.equal(JSON.stringify([...scene.textRecords]), metadata);
    assert.equal(app.window._attached, attached);
    assert.ok(
        !app.events.some((e: any) => e.type === "state"),
        "state is acknowledged only after a successful recording",
    );
    app.fail(false);
    // The sample's action counter advances before update; retry using the exact
    // first status so both candidates remain comparable after the failed action.
    app.edit(app.status, { text: "Actions: 1 · gateway" });
    reference.activate();
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    app.data("more\n\n最後\n");
    reference.data("more\n\n最後\n");
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
});

test("GUI production desktop interleaves growing log and UTF-8 status with bounded packet preparation", (t) => {
    const app = application(0),
        reference = application(0, true);
    const intervals: Record<
        string,
        { updates: number; statements: number; sets: number }
    > = {};
    const snapshots: {
        packet: Uint32Array;
        bytes: Uint32Array;
        scene: any;
        metadata: string;
    }[] = [];
    const edit = (
        name: "status" | "logText",
        text: string,
        mode = name as string,
    ) => {
        const before = app.receipt(),
            statements = before.ticks + before.copies.runtimeStatements,
            sets = before.copies.sets;
        app.edit(app[name], { text });
        const after = app.receipt(),
            interval = (intervals[mode] ||= {
                updates: 0,
                statements: 0,
                sets: 0,
            });
        interval.updates++;
        interval.statements +=
            after.ticks + after.copies.runtimeStatements - statements;
        interval.sets += after.copies.sets - sets;
        reference.edit(reference[name], { text });
        assert.deepEqual(
            effectiveScene(app.window._scenePacket),
            effectiveScene(reference.window._scenePacket),
        );
        assert.equal(app.window._scenePacket[12], 1);
    };
    for (let tick = 0; tick < 36; tick++) {
        const lines = Array.from(
            { length: Math.min(tick + 1, 28) },
            (_, i) => "service stdout " + (tick + i) + " café 🐈",
        );
        edit(
            "logText",
            lines.join("\n"),
            tick < 28 ? "log-line-growth" : "log-stable-count",
        );
        edit("status", "Actions: " + tick + " · " + "界".repeat(tick % 12));
        // Inspect every earlier recording and metadata after later growth/shrink.
        if (tick % 9 === 0)
            snapshots.push({
                packet: app.window._scenePacket,
                bytes: app.window._scenePacket.slice(),
                scene: app.window._scene,
                metadata: JSON.stringify([...app.window._scene.textRecords]),
            });
    }
    // Fixed-height count changes, trailing/empty lines and short regular writes
    // on a production-sized packet, interleaved with unrelated labels.
    for (const text of [
        "x\n\n終わり\n",
        "",
        "x".repeat(300),
        "é",
        "\n",
        "é 🐈",
    ]) {
        edit("logText", text);
        edit("status", "Actions: 999 · 日本語");
    }
    for (const snapshot of snapshots) {
        assert.deepEqual(snapshot.packet, snapshot.bytes);
        assert.equal(
            JSON.stringify([...snapshot.scene.textRecords]),
            snapshot.metadata,
        );
    }
    const cost = app.receipt();
    t.diagnostic(JSON.stringify(cost));
    t.diagnostic(JSON.stringify(intervals));
    assert.ok(
        cost.copies.sets < 600,
        "avoid preparing tiny typed copies for every retained line",
    );
    assert.ok(
        cost.ticks + cost.copies.runtimeStatements < 45000,
        "reduce managed renderer plus selected builtin work on the same desktop shape",
    );
});

test("GUI growing fixed-height desktop log repaints without full layout or unrelated encoding", (t) => {
    const app = application(),
        reference = application(0, true),
        bounds = JSON.stringify(app.logText.bounds);
    // Real GTK reports its initial scale before the first stdout callback.
    // This establishes the scale of the already committed logical scene.
    app.queue.push({ code: 3, id: 0, scale: 2 });
    assert.equal(app.poller.poll(0), 1);
    app.poller.run(0);
    app.start();
    for (let i = 0; i < 35; i++) {
        app.turn();
        app.data("service stdout " + i + "\n");
        reference.data("service stdout " + i + "\n");
        assert.deepEqual(
            effectiveScene(app.packets.at(-1)!),
            effectiveScene(reference.packets.at(-1)!),
        );
        assert.equal(JSON.stringify(app.logText.bounds), bounds);
        const expected = Array.from(
            { length: Math.min(i + 1, 28) },
            (_, j) => "service stdout " + (Math.max(0, i - 27) + j),
        );
        assert.equal(app.logText.properties.text, expected.join("\n"));
        const records = textRecords(app.packets.at(-1)!).slice(
            -expected.length,
        );
        assert.deepEqual(
            records.map((r) => r.text),
            expected,
        );
        assert.deepEqual(
            records.map((r) => r.y),
            expected.map((_, j) => 236 + j * 26),
        );
    }
    app.stop();
    const receipt = app.receipt();
    t.diagnostic(JSON.stringify(receipt));
    assert.equal(receipt.recordings, 35);
    assert.equal(receipt.full, 0, "fixed-height log never rebuilds controls");
    assert.equal(receipt.layouts, 0);
    assert.equal(receipt.textOnly, 35);
    assert.equal(receipt.encodes, 35);
    assert.equal(
        receipt.initialEncodes,
        15,
        "encode repeated fonts once during initial construction",
    );
    assert.ok(
        receipt.initialTicks + receipt.initialBuiltin < 9000,
        "bound initial construction including production typed setter work",
    );
    assert.deepEqual(
        app.encodedValues,
        Array.from({ length: 35 }, (_, i) =>
            Array.from(
                { length: Math.min(i + 1, 28) },
                (_, j) => "service stdout " + (Math.max(0, i - 27) + j),
            ).join("\n"),
        ),
    );
    assert.equal(receipt.phases["gui-layout"] || 0, 0);
    assert.ok(
        receipt.ticks < 60000,
        "reduce synchronous work on the same sample",
    );
    assert.ok(
        receipt.servicePhases["gui-scene"]! > 0,
        "service within packet writing",
    );
    assert.ok(
        receipt.maxRenderGap <= 260,
        "bounded renderer work, including checkpoint overhead",
    );
    assert.ok(
        receipt.maxGap <= 400,
        "include validation/publication in the delivery work bound",
    );
});

test("GUI packet span repairs preserve every effective operand across text siblings and geometry changes", () => {
    const app = application(),
        reference = application(0, true);
    function tree(a: typeof app) {
        const E = a.Element;
        const texts = [24, "fill", "auto"].map(
            (height, i) =>
                new E("text", {
                    text: ["first", "", "last"][i],
                    height,
                    padding: [1.5, 2, 3, 4.25],
                    lineHeight: 17.3,
                    fontSize: 13.5,
                    fontWeight: 600,
                    fontFamily: "Abel",
                    font: "assets/Abel-Regular.ttf",
                    color: "#11223380",
                    borderWidth: 0.5,
                    background: "#ffffff",
                    radius: 2,
                }),
        );
        const root = new E(
            "column",
            {
                width: 300,
                height: 260,
                padding: 7.5,
                scroll: true,
                scrollX: 3.25,
                scrollY: 9.5,
                gap: 2.5,
            },
            [
                texts[0],
                new E("button", { text: "before" }),
                texts[1],
                new E("image", {
                    src: "assets/image.png",
                    width: 10,
                    height: 10,
                }),
                texts[2],
                new E("entry", { text: "after" }),
            ],
        );
        a.window.setRoot(root);
        return { texts, root };
    }
    const actual = tree(app),
        expected = tree(reference);
    for (const [index, patch, full] of [
        [1, { text: "café 🙂\n\n終わり\n" }, false],
        [0, { text: "\ud800\nwide 界\n" }, false],
        [2, { text: "é".repeat(50) }, false], // intrinsic height, same count
        [2, { text: "é".repeat(16) }, false], // 32 UTF-8 bytes: bounded copy
        [2, { text: "a" + "é".repeat(16) }, false], // 33 bytes: bulk copy
        [2, { text: "\ud800 e\u0301 🐈" }, false], // encoded replacement/combining/astral
        [1, { text: "" }, false],
        [0, { text: "\n" }, false],
        [2, { text: "one\n\ntwo\n" }, true], // intrinsic height changes
        [1, { text: "a\nb", height: 80, lineHeight: 21.5 }, true],
        [1, { text: "🙂\n\n" }, false],
    ] as const) {
        const oldPacket = app.window._scenePacket,
            oldBytes = oldPacket.slice(),
            scene = app.window._scene,
            metadata = JSON.stringify([...scene.textRecords]),
            attached = app.window._attached;
        app.edit(actual.texts[index], patch);
        expected.texts[index].update(patch);
        assert.equal(app.window._scenePacket[12], full ? 0 : 1);
        assert.deepEqual(
            effectiveScene(app.window._scenePacket),
            effectiveScene(reference.window._scenePacket),
        );
        assert.equal(
            JSON.stringify(actual.root.bounds),
            JSON.stringify(expected.root.bounds),
        );
        assert.deepEqual(oldPacket, oldBytes, "independent committed packet");
        assert.equal(
            JSON.stringify([...scene.textRecords]),
            metadata,
            "independent committed metadata",
        );
        if (!full) assert.equal(app.window._attached, attached);
    }
});

test("GUI text span growth retains native command and memory limits with rollback", () => {
    for (const limit of ["commands", "bytes"]) {
        const app = application(),
            E = app.Element,
            target = new E("text", { text: "small", height: 780 });
        const children =
            limit === "commands"
                ? []
                : Array.from(
                      { length: 21 },
                      () =>
                          new E("text", {
                              text: "\u0800".repeat(65535),
                              height: 1,
                          }),
                  );
        app.window.setRoot(new E("stack", {}, [...children, target]));
        const packet = app.window._scenePacket,
            bytes = packet.slice(),
            scene = app.window._scene,
            props = target.properties;
        assert.throws(
            () =>
                app.edit(target, {
                    text:
                        limit === "commands"
                            ? "\n".repeat(16384)
                            : "\u0800".repeat(65535),
                }),
            limit === "commands" ? /command capacity/ : /8 MiB/,
        );
        assert.equal(app.window._scenePacket, packet);
        assert.deepEqual(packet, bytes);
        assert.equal(app.window._scene, scene);
        assert.equal(target.properties, props);
        assert.equal(app.receipt().recordings, 0);
        app.edit(target, { text: "retry\n" });
        assert.equal(app.window._scenePacket[12], 1);
    }
});

test("GUI reserved text compacts on demand when a fresh scene fits the byte cap", () => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference]) {
        const E = a.Element;
        const labels = [
            new E("text", { text: "first", height: 1 }),
            new E("text", { text: "small", height: 1 }),
        ];
        a.window.setRoot(
            new E("stack", {}, [
                ...Array.from(
                    { length: 21 },
                    () =>
                        new E("text", {
                            text: "\u0800".repeat(65535),
                            height: 1,
                        }),
                ),
                ...labels,
            ]),
        );
        a.labels = labels;
    }
    const cap = 8388608;
    const length = Math.floor((cap - reference.submissionBytes + 10 - 256) / 6);
    assert.ok(length > 0 && length < 65536);
    const oldPacket = app.window._scenePacket,
        oldBytes = oldPacket.slice();
    app.edit(app.labels[0], { text: "first reserved" });
    reference.edit(reference.labels[0], { text: "first reserved" });
    app.edit(app.labels[1], { text: "\u0800".repeat(length) });
    reference.edit(reference.labels[1], { text: "\u0800".repeat(length) });
    assert.equal(
        app.window._scenePacket[12],
        0,
        "on-demand compact full serialization",
    );
    assert.ok(app.submissionBytes <= cap);
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    assert.deepEqual(oldPacket, oldBytes);
    app.edit(app.labels[1], { text: "short" });
    app.edit(app.labels[0], { text: "after compaction 🐈" });
    reference.edit(reference.labels[1], { text: "short" });
    reference.edit(reference.labels[0], { text: "after compaction 🐈" });
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
});

test("GUI cold short-label append compacts at the cap when the fresh first status fits", () => {
    const app = application(0),
        reference = application(0, true),
        cap = 8388608;
    for (const a of [app, reference]) {
        const E = a.Element;
        a.filler = new E("text", { text: "", height: 1 });
        a.shortLabel = new E("text", { text: "x", height: 1 });
        a.window.setRoot(
            new E("stack", {}, [
                ...Array.from(
                    { length: 21 },
                    () =>
                        new E("text", {
                            text: "\u0800".repeat(65535),
                            height: 1,
                        }),
                ),
                a.filler,
                a.shortLabel,
            ]),
        );
    }
    const length = Math.floor((cap - reference.submissionBytes - 48) / 6);
    assert.ok(length > 0 && length < 65536);
    for (const a of [app, reference])
        a.edit(a.filler, { text: "\u0800".repeat(length) });
    const remaining = cap - app.submissionBytes;
    assert.ok(remaining >= 48 && remaining < 56, String(remaining));
    const packet = app.window._scenePacket,
        bytes = packet.slice(),
        scene = app.window._scene,
        metadata = JSON.stringify([...scene.textRecords]);
    for (const a of [app, reference])
        a.edit(a.shortLabel, { text: "Actions: 1 · gateway" });
    assert.equal(
        app.window._scenePacket[12],
        0,
        "compact fallback, not a rejected fitting edit",
    );
    assert.ok(app.submissionBytes <= cap);
    assert.deepEqual(
        effectiveScene(app.window._scenePacket),
        effectiveScene(reference.window._scenePacket),
    );
    assert.deepEqual(packet, bytes);
    assert.equal(JSON.stringify([...scene.textRecords]), metadata);
});

test("GUI render checkpoints use elapsed time and leave fast growing-log work unserviced", (t) => {
    const receipts = [];
    for (const stepMs of [0, 1 / 40]) {
        const app = application(stepMs);
        app.start();
        for (let i = 0; i < 35; i++) {
            app.turn();
            app.data("service stdout " + i + "\n");
        }
        app.stop();
        const receipt = app.receipt();
        t.diagnostic(JSON.stringify({ stepMs, ...receipt }));
        assert.equal(receipt.full, 0);
        if (stepMs === 0)
            assert.equal(receipt.services, 0, "no per-command native spinning");
        else {
            assert.ok(
                receipt.services > 0 && receipt.services < 600,
                "faster clock work needs fewer service calls",
            );
            assert.ok(
                receipt.maxRenderGap * stepMs <= 13,
                "same elapsed budget with different per-statement cost",
            );
        }
        receipts.push(receipt);
    }
    assert.equal(receipts[0]!.encodes, receipts[1]!.encodes);
    assert.equal(receipts[0]!.bytes, receipts[1]!.bytes);
});

test("GUI rendering never calls a replaced public clock inside candidate construction", () => {
    const app = application();
    app.clock.now = () =>
        assert.fail("arbitrary public clock callback during rendering");
    app.start();
    app.update("service stdout 0\nservice stdout 1");
    app.stop();
    assert.ok(app.receipt().services > 0);
    assert.deepEqual(
        textRecords(app.window._scenePacket)
            .slice(-2)
            .map((r) => r.text),
        ["service stdout 0", "service stdout 1"],
    );
});

test("layered text, scroll and resize rebuild all layers and roll back rejected candidates", () => {
    const app = application(),
        w = new app.window.constructor({ stacking: "scene" }),
        entry = new app.Element("entry", { width: 140, height: 36 }),
        text = new app.Element("text", {
            text: "first",
            width: 150,
            height: 200,
        }),
        scroll = new app.Element("column", { scroll: true, height: 80 }, [
            text,
        ]);
    app.window.close();
    w.setRoot(new app.Element("stack", {}, [entry, scroll])).open();
    const packet = w._scenePacket,
        bytes = packet.slice(),
        attached = w._attached;
    app.fail(true);
    assert.throws(() => app.edit(text, { text: "second" }), /scene update/);
    assert.equal(w._scenePacket, packet);
    assert.deepEqual(packet, bytes);
    assert.equal(w._attached, attached);
    assert.equal(text.properties.text, "first");
    app.fail(false);
    app.edit(text, { text: "second\nline" });
    const edited = w._scenePacket;
    scroll.scrollTo(0, 35);
    const scrolled = w._scenePacket;
    assert.equal(scroll.viewport.scrollY, 35);
    w._render(true);
    for (const p of [edited, scrolled, w._scenePacket]) {
        assert.equal(p[12], 0);
        assert.ok(p[16] > 0);
        const ops = Array.from({ length: p[10] }, (_, i) => p[160 + i * 32]);
        assert.ok(ops.indexOf(6) > ops.indexOf(11));
    }
    assert.equal(w._attached.get(entry.id).epoch, 1);
    w.dispose();
});

test("GUI native service failure rolls back the private growing-log candidate", () => {
    const app = application(),
        packet = app.window._scenePacket,
        bytes = packet.slice(),
        scene = app.window._scene,
        attached = app.window._attached,
        props = app.logText.properties,
        bounds = JSON.stringify(app.logText.bounds);
    app.fail("service");
    assert.throws(
        () => app.update("service stdout 0\nservice stdout 1"),
        /native service failed/,
    );
    assert.equal(app.logText.properties, props);
    assert.equal(app.window._scene, scene);
    assert.equal(app.window._attached, attached);
    assert.equal(app.window._scenePacket, packet);
    assert.deepEqual(packet, bytes);
    assert.equal(JSON.stringify(app.logText.bounds), bounds);
    app.fail(false);
    app.update("service stdout 0\nservice stdout 1");
    assert.deepEqual(
        textRecords(app.window._scenePacket)
            .slice(-2)
            .map((r) => r.text),
        ["service stdout 0", "service stdout 1"],
    );
});

test("GUI service failure after cold bulk copies rolls back the finite private tail", () => {
    const app = application(1),
        packet = app.window._scenePacket,
        saved = packet.slice(),
        scene = app.window._scene,
        metadata = JSON.stringify([...scene.textRecords]),
        props = app.logText.properties;
    app.check(() => {
        assert.equal(app.window._scenePacket, packet);
        assert.equal(app.window._scene, scene);
        // The template seed now uses a native move of the normalized record;
        // the final payload/family/font copies are the sixth setter, not seventh.
        if (app.receipt().copies.sets === 6) app.fail("service");
    });
    const text = Array.from({ length: 28 }, (_, i) => "line " + i).join("\n");
    assert.throws(() => app.update(text), /native service failed/);
    assert.equal(
        app.receipt().copies.sets,
        6,
        "reach payload and both font copies",
    );
    assert.equal(app.receipt().recordings, 0);
    assert.equal(app.logText.properties, props);
    assert.equal(app.window._scenePacket, packet);
    assert.deepEqual(packet, saved);
    assert.equal(JSON.stringify([...scene.textRecords]), metadata);
    app.check(() => {});
    app.fail(false);
    app.update(text);
    assert.equal(app.logText.properties.text, text);
});

test("GUI render service preserves committed scene, scratch, ready order and rollback", (t) => {
    const app = application(),
        delivered: string[] = [];
    let queuedDuringBuild = false;
    app.input.on("input", (e: any) => delivered.push("input:" + e.text));
    app.run.on("activate", () => delivered.push("activate"));
    app.input.on("focus", () => delivered.push("focus"));
    app.queue.push(
        { code: 5, id: app.input.id, text: "first" },
        { code: 4, id: app.run.id },
    );
    assert.equal(app.poller.poll(0), 2);
    const scratch = app.scratch!.slice(),
        takes = app.takes;
    const stable = {
        scene: app.window._scene,
        packet: app.window._scenePacket,
        attached: app.window._attached,
        bounds: JSON.stringify(app.root.bounds),
        props: app.logText.properties,
    };
    const bytes = stable.packet.slice();
    app.check(() => {
        if (!queuedDuringBuild) {
            app.queue.push({ code: 7, id: app.input.id });
            queuedDuringBuild = true;
        }
        assert.equal(app.window._scene, stable.scene);
        assert.equal(app.window._scenePacket, stable.packet);
        assert.equal(app.window._attached, stable.attached);
        assert.equal(JSON.stringify(app.root.bounds), stable.bounds);
        assert.deepEqual(app.scratch, scratch);
        assert.equal(app.takes, takes, "service never takes a native event");
        assert.deepEqual(delivered, [], "service never dispatches JS");
        assert.equal(
            app.poller.poll(0),
            0,
            "taken ready enumeration stays owned",
        );
    });
    app.fail(true);
    app.start();
    assert.throws(
        () => app.data("service stdout 0\nservice stdout 1\n"),
        /scene update failed/,
    );
    app.stop();
    assert.equal(app.logText.properties, stable.props);
    assert.equal(app.window._scene, stable.scene);
    assert.equal(app.window._scenePacket, stable.packet);
    assert.equal(app.window._attached, stable.attached);
    assert.deepEqual(stable.packet, bytes);
    const receipt = app.receipt();
    t.diagnostic(JSON.stringify(receipt));
    assert.ok(
        receipt.services > 0,
        "exercise service while the candidate is private",
    );
    app.check(() => {});
    app.fail(false);
    app.logText.update({ text: "café 🙂\n\n終わり\n" });
    assert.deepEqual(
        textRecords(app.window._scenePacket)
            .slice(-4)
            .map((r) => r.text),
        ["café 🙂", "", "終わり", ""],
    );
    app.poller.run(0);
    app.poller.run(1);
    assert.deepEqual(delivered, ["input:first", "activate"]);
    assert.equal(app.input.properties.text, "first");
    assert.equal(app.poller.poll(0), 1);
    app.poller.run(0);
    assert.deepEqual(delivered, ["input:first", "activate", "focus"]);
});

// Removing immutable rule reuse or restoring managed byte-at-a-time payload
// copying must exceed these complete-work budgets, even if resize still passes.
test("GUI full desktop open and actual page switches bound complete work with fresh scene parity", (t) => {
    const app = application(0, false, true, true),
        reference = application(0, true, true, true);
    const fresh = () => {
        const clear = (element: any) => {
            reference.state(element).layout = null;
            for (const child of element.children) clear(child);
        };
        clear(reference.root);
        clear(reference.servicePage);
        clear(reference.settingsPage);
    };
    const work = (a: typeof app) =>
        a.receipt().ticks + a.receipt().copies.runtimeStatements;
    for (const a of [app, reference]) {
        let first = 0;
        for (const end of [
            24, 71, 118, 134, 163, 185, 211, 230, 258, 287, 308, 337, 353, 372,
            394, 410, 429, 451, 481, 502, 523, 539, 555, 599, 619, 678,
        ]) {
            a.data(
                Array.from(
                    { length: end - first },
                    (_, i) => "service stdout " + (first + i),
                ).join("\n") + "\n",
            );
            if ([24, 134, 163].includes(end)) a.activate();
            if ([287, 372, 451, 502].includes(end)) {
                a.queue.push({
                    code: 5,
                    id: a.input.id,
                    text: [287, 451].includes(end) ? "gateway🐈" : "gateway🐈x",
                });
                a.deliver();
            }
            if (end === 555) a.scroll();
            if (end === 619) {
                a.window._scaleFactor = 2;
                a.queue.push({ code: 2, id: 0, width: 820, height: 700 });
                a.deliver();
            }
            first = end;
        }
    }
    assert.equal(
        app.events.filter((e: any) => e.type === "stdout").at(-1).lines,
        678,
    );
    assert.equal(app.input.properties.text, "gateway🐈x");
    assert.equal(app.log.properties.scrollY, 104);
    const costs: number[] = [];
    for (const next of ["settings", "services"]) {
        fresh();
        const before = work(app);
        app.navigate(next);
        costs.push(work(app) - before);
        reference.navigate(next);
        sameGeometry(app, reference);
        checkPacketSpans(app);
    }
    for (const next of ["settings", "services"]) {
        const packet = app.window._scenePacket,
            bytes = packet.slice(),
            scene = app.window._scene,
            metadata = JSON.stringify([...scene.textRecords]),
            props = app.input.properties,
            bounds = app.root.bounds,
            attached = app.window._attached;
        fresh();
        app.fail(true);
        assert.throws(() => app.navigate(next), /GUI scene update failed/);
        assert.equal(app.window._scenePacket, packet);
        assert.equal(app.window._scene, scene);
        assert.equal(app.window._attached, attached);
        assert.equal(app.input.properties, props);
        assert.deepEqual(app.root.bounds, bounds);
        assert.deepEqual(packet, bytes);
        assert.equal(JSON.stringify([...scene.textRecords]), metadata);
        app.fail(false);
        // A failed full candidate may have populated private rule caches. The
        // committed geometry plan must still work before that candidate retries.
        app.render(true);
        reference.render();
        sameGeometry(app, reference);
        app.navigate(next);
        reference.navigate(next);
        sameGeometry(app, reference);
        checkPacketSpans(app);
        assert.deepEqual(packet, bytes);
        assert.equal(JSON.stringify([...scene.textRecords]), metadata);
        assert.equal(app.events.at(-1).screen, next);
        assert.equal(app.input.properties.text, "gateway🐈x");
    }
    // Structurally equal replacements and changed descendants may never reuse
    // stale intrinsic height, padding, paint, strings or command order.
    for (const a of [app, reference])
        a.children(a.servicePage, a.servicePage.children);
    sameGeometry(app, reference);
    for (const a of [app, reference])
        a.edit(a.logText, {
            height: "auto",
            text: "one\ntwo\n三",
            padding: [0.1, 0.2, 0.3, 0.4],
            color: "#12345678",
        });
    fresh();
    reference.render();
    sameGeometry(app, reference);
    app.render(true);
    reference.render();
    sameGeometry(app, reference);
    t.diagnostic(
        JSON.stringify({
            initial: app.receipt().initialTicks + app.receipt().initialBuiltin,
            costs,
        }),
    );
    assert.ok(
        // Includes committed viewport publication and four overlay rectangles.
        app.receipt().initialTicks + app.receipt().initialBuiltin < 9000,
        "complete cold open work",
    );
    assert.ok(
        costs[0]! < 4000 && costs[1]! < 6000,
        "complete page-switch work: " + costs,
    );
});

test("GUI partially built full rules remain isolated after service failure and resize", () => {
    const app = application(1 / 50),
        reference = application(1 / 50, true);
    const packet = app.window._scenePacket,
        bytes = packet.slice(),
        scene = app.window._scene,
        attached = app.window._attached,
        props = app.input.properties,
        bounds = app.root.bounds,
        metadata = JSON.stringify([...scene.textRecords]);
    const child = app.settingsPage.children[0];
    assert.equal(app.state(child).layout, null);
    let partial = false;
    app.check(() => {
        assert.equal(app.window._scenePacket, packet);
        assert.equal(app.window._scene, scene);
        if (app.state(child).layout) {
            partial = true;
            app.fail("service");
        }
    });
    assert.throws(() => app.navigate("settings"), /GUI native service failed/);
    assert.equal(
        partial,
        true,
        "fail after useful full construction populated a child cache",
    );
    assert.equal(app.window._scenePacket, packet);
    assert.equal(app.window._scene, scene);
    assert.equal(app.window._attached, attached);
    assert.equal(app.input.properties, props);
    assert.deepEqual(app.root.bounds, bounds);
    assert.deepEqual(packet, bytes);
    assert.equal(JSON.stringify([...scene.textRecords]), metadata);
    assert.equal(
        app.events.some((e: any) => e.type === "screen"),
        false,
    );
    app.check(() => {});
    app.fail(false);
    for (const a of [app, reference]) {
        a.window._width = 831.125;
        a.window._height = 713.625;
    }
    app.render(true);
    reference.render();
    sameGeometry(app, reference);
    app.navigate("settings");
    reference.navigate("settings");
    sameGeometry(app, reference);
    app.navigate("services");
    reference.navigate("services");
    sameGeometry(app, reference);
});

test("GUI retained text shift lookup bounds whole-tree metadata work", (t) => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference]) {
        const labels = Array.from(
            { length: 96 },
            () => new a.Element("text", { text: "one", height: 1 }),
        );
        a.children(a.servicePage, labels);
        for (const [i, label] of labels.entries())
            a.edit(label, { text: i === 0 ? "two\nlines" : "changed" });
    }
    const before = app.receipt().scopes["gui-layout:fullSceneShift"] || 0;
    app.edit(app.root, { background: "#abcdef" });
    reference.edit(reference.root, { background: "#abcdef" });
    sameGeometry(app, reference);
    const work =
        (app.receipt().scopes["gui-layout:fullSceneShift"] || 0) - before;
    t.diagnostic(JSON.stringify({ shiftWork: work }));
    assert.ok(
        work < 1200,
        "resolve certified spans without repeating prefix lookup: " + work,
    );
});

test("GUI committed scroll never certifies a later changed descendant", () => {
    const app = application(0),
        reference = application(0, true);
    for (const a of [app, reference]) {
        a.data("one\ntwo\nthree\n");
        a.scroll();
        a.edit(a.logText, { color: "#abcdef", text: "new\npaint" });
    }
    sameGeometry(app, reference);
    for (const a of [app, reference]) {
        a.scroll();
        a.children(a.log, [new a.Element("text", { text: "replacement" })]);
    }
    sameGeometry(app, reference);
});

test("GUI empty topology replacement keeps its next geometry render on the proven plan", () => {
    const app = application(0),
        reference = application(0, true);
    for (const kind of ["row", "column", "stack"]) {
        const branches = [app, reference].map(
            (a) =>
                new a.Element(kind, { width: "fill" }, [
                    new a.Element("text", { text: "removed\nchild" }),
                ]),
        );
        for (const [i, a] of [app, reference].entries()) {
            a.children(a.page, [branches[i]]);
            a.children(branches[i], []);
        }
        sameGeometry(app, reference);
        const packet = app.window._scenePacket,
            bytes = packet.slice(),
            before = app.receipt().scopes["gui-layout:extent"] || 0;
        for (const a of [app, reference]) {
            a.window._width += 0.125;
            a.window._height += 1.25;
        }
        app.render(true);
        reference.render();
        sameGeometry(app, reference);
        assert.deepEqual(packet, bytes);
        assert.equal(
            app.receipt().scopes["gui-layout:extent"] || 0,
            before,
            "empty replacement must not fall back to repeated sizing",
        );
    }
});
