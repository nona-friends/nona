import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { GuiControl, guiControlSlots } from "../src/runtime/gui-input.js";
import { inspectControl } from "../src/runtime/gui-input-inspect.js";

// Only the private native boundary is substituted. No compiler or executable
// runs in these tests; the returned rectangles deliberately disagree with layout.
function managed() {
    const source = ["gui-elements", "gui-layout", "gui-scene", "gui"]
        .map((name) =>
            readFileSync("src/lib/modules/" + name + ".js", "utf8")
                .replace(/^import [\s\S]*?;\r?\n/gm, "")
                .replace(/^export \{[^}]+\};\r?\n/gm, "")
                .replace(/export (class|const|function) /g, "$1 "),
        )
        .join("\n");
    const calls: Uint32Array[] = [];
    let failure = 0;
    const context: any = {
        TextEncoder,
        TextDecoder,
        performance: { now: () => 0 },
        process: { execPath: "/app/demo" },
        __nonaIoLoop() {},
        __nonaGui(p: Uint32Array) {
            calls.push(p.slice());
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = 7;
            }
            if (p[0] === 15) {
                if (failure) return failure;
                const floats = new Float32Array(p.buffer, 64, 10);
                floats.set([-3.5, 12.25, 201, 35, 0, 10, 190, 36, 5.5, 13.25]);
                new Float32Array(p.buffer, 104, 22).set([
                    13, 37, 747, 613, 0, 0, 747, 613, -16.5, -24.75, 201, 35,
                    -13, -27, 190, 36, 13, 37, 747, 613, 13, 37,
                ]);
                new DataView(p.buffer).setFloat64(192, -14, true);
                new DataView(p.buffer).setFloat64(200, -15, true);
                new Float32Array(p.buffer, 208, 8).set([
                    0, 0, 760, 650, 0, 0, 747, 613,
                ]);
                p[60] = 1;
                p[61] = 2;
            }
            return 0;
        },
    };
    runInNewContext(source + "\nglobalThis.api = {Window, Element};", context);
    return {
        ...context.api,
        calls,
        fail(code: number) {
            failure = code;
        },
    };
}

test("scene stacking interleaves drawings with clipped controls and preserves native defaults", () => {
    const m = managed();
    assert.throws(() => new m.Window({ stacking: "auto" }), /stacking/);
    for (const layered of [false, true]) {
        const entry = new m.Element("entry", {
                x: -8,
                width: 80,
                height: 35,
                appearance: { color: "#000000" },
            }),
            paint = new m.Element("drawing", {
                width: 70,
                height: 50,
                background: "#ff0000",
            }),
            nested = new m.Element(
                "stack",
                { x: 10, width: 50, height: 25, clip: true, radius: 3 },
                [entry, paint],
            ),
            button = new m.Element("button", { width: 40, height: 30 }),
            root = new m.Element("stack", { clip: true }, [nested, button]),
            w = new m.Window(layered ? { stacking: "scene" } : {})
                .setRoot(root)
                .open();
        const inspect = () => {
            const p = w._scenePacket,
                ops: number[] = [];
            let depth = 0,
                roundedClip = false;
            for (let i = 0; i < p[10]; i++) {
                const op = p[160 + 32 * i];
                if (op === 1) depth++;
                if (op === 2) depth--;
                if (op >= 10) assert.equal(depth, 0);
                if (
                    op === 3 &&
                    new Float64Array(p.buffer, 680 + 128 * i, 1)[0] === 3
                )
                    roundedClip = true;
                if (op === 4)
                    assert.ok(roundedClip, "reopened rounded ancestor clip");
                if (op >= 4) ops.push(op);
                if (op === 11)
                    assert.deepEqual(
                        Array.from(
                            new Float64Array(p.buffer, 720 + 128 * i, 4),
                        ),
                        [10, 0, 50, 25],
                    );
            }
            assert.equal(depth, 0);
            assert.equal(p[16], layered ? 640 : 0);
            return ops;
        };
        assert.deepEqual(
            inspect(),
            layered ? [11, 18, 4, 10] : [4, 11, 18, 10],
        );
        root.setChildren([button, nested]);
        assert.deepEqual(
            inspect(),
            layered ? [10, 11, 18, 4] : [4, 10, 11, 18],
        );
        assert.equal(w._attached.get(entry.id).epoch, 1);
        w.dispose();
    }
});

test("GUI control inspection copies actual border and viewport independently of retained bounds", () => {
    const m = managed(),
        entry = new m.Element("entry", { width: 260, height: 36 });
    const window = new m.Window().setRoot(entry).open();
    const result = window.inspectControl(entry);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {
        id: entry.id,
        epoch: 1,
        border: { x: -3.5, y: 12.25, width: 201, height: 35 },
        viewport: { x: 0, y: 10, width: 190, height: 36 },
        contentOrigin: { x: 5.5, y: 13.25 },
        content: {
            root: { x: 13, y: 37, width: 747, height: 613 },
            canvas: { x: 0, y: 0, width: 747, height: 613 },
            border: { x: -16.5, y: -24.75, width: 201, height: 35 },
            viewport: { x: -13, y: -27, width: 190, height: 36 },
            canvasWindow: { x: 13, y: 37, width: 747, height: 613 },
            origin: { x: 13, y: 37 },
            surfaceToWindow: { x: -14, y: -15 },
            window: { x: 0, y: 0, width: 760, height: 650 },
            rootLocal: { x: 0, y: 0, width: 747, height: 613 },
            scaleFactor: 2,
        },
    });
    assert.deepEqual(Array.from(m.calls.at(-1)!.slice(0, 3)), [15, 0, 7]);
    assert.deepEqual(Array.from(m.calls.at(-1)!.slice(10, 12)), [entry.id, 1]);
    result.border.x = 999;
    result.content.border.x = 999;
    assert.equal(window.inspectControl(entry).border.x, -3.5);
    assert.equal(window.inspectControl(entry).content.border.x, -16.5);
    assert.equal(entry.bounds.x, 0);
    m.fail(-2);
    assert.throws(() => window.inspectControl(entry), /GUI operation failed/);
});

test("GUI control inspection rejects closed, detached, foreign and non-control subjects", () => {
    const m = managed(),
        entry = new m.Element("entry");
    const window = new m.Window().setRoot(entry);
    assert.throws(() => window.inspectControl(entry), /not open/);
    window.open();
    const text = new m.Element("text", { text: "label" });
    const other = new m.Window().setRoot(new m.Element("button")).open();
    for (const subject of [text, other.root, {}, { id: entry.id }])
        assert.throws(() => window.inspectControl(subject));
    window.setRoot(null);
    assert.throws(() => window.inspectControl(entry), /not attached/);
    window.dispose();
    assert.throws(() => window.inspectControl(entry), /disposed/);
    other.dispose();
});

// Execute the production emitter's instruction stream with only GTK replaced.
// This is a small data-flow check, not a GTK allocation or machine-code proof.
// It catches reading the wrapper twice, a wrong target window, stale IDs, lost
// pointers across calls, and ignored GTK failures without running native code.
function nativeInspection(
    id = 2,
    epoch = 1,
    fault = "",
    border = id === 3 ? [284, 186, 150, 36] : [16, 186, 260, 36],
    extended = false,
    origin = [0, 0],
    viewOffset = 0,
    scale = 1,
) {
    const instructions: { op: string; args: any[] }[] = [];
    let serial = 0;
    const assembler = new Proxy(
        {},
        {
            get(_object, op: string) {
                if (op === "unique") return (name: string) => name + serial++;
                return (...args: any[]) => instructions.push({ op, args });
            },
        },
    );
    inspectControl(
        {
            fn(name: string, _frame: number, body: (a: any) => void) {
                if (name === "gui.input.inspect") body(assembler);
            },
        } as any,
        GuiControl,
        guiControlSlots,
    );
    assert.ok(instructions.length, "missing native inspection implementation");
    const memory = new DataView(new ArrayBuffer(200000));
    const packet = 512 + viewOffset;
    const regs: Record<string, bigint> = {
        rsp: 170000n,
        rcx: 256n,
        rdx: BigInt(packet),
    };
    // Guard both the minimum view and the first byte after the output tail.
    new Uint8Array(memory.buffer).fill(0xa5, packet - 4, packet);
    new Uint8Array(memory.buffer).fill(0xa5, packet + 248, packet + 644);
    const put = (address: number, value: number) =>
        memory.setBigUint64(address, BigInt(value), true);
    put(256, 1024); // real window; any overlay target is a bug
    put(256 + 16, 7);
    put(256 + 64, 2048); // committed render canvas
    put(256 + 80, 3072); // native fixed control plane
    put(256 + 88, 1536); // actual GtkWindow child
    put(256 + 112, 8192);
    put(8192, 4096);
    put(8192 + 8, 4352);
    put(8192 + 32, 2);
    put(8192 + 40, 1);
    put(8192 + 16, fault === "owner" ? 300 : 256);
    put(8192 + 24, fault === "generation" ? 8 : 7);
    put(8192 + GuiControl.size, 4608);
    put(8192 + GuiControl.size + 8, 4864);
    put(8192 + GuiControl.size + 32, 3);
    put(8192 + GuiControl.size + 40, 1);
    put(8192 + GuiControl.size + 16, 256);
    put(8192 + GuiControl.size + 24, 7);
    memory.setUint32(packet + 40, id, true);
    memory.setUint32(packet + 44, epoch, true);
    memory.setUint32(packet, extended ? 15 : 13, true);
    memory.setUint32(packet + 48, 1, true); // old callers may leave event data
    function value(input: any): bigint {
        if (typeof input === "string") return regs[input] ?? 0n;
        if (typeof input === "number" || typeof input === "bigint")
            return BigInt(input);
        return address(input);
    }
    function address(input: any): bigint {
        if (input.rip) {
            assert.equal(input.rip, "gui.input.zero");
            return 160000n;
        }
        return (regs[input.base] ?? 0n) + BigInt(input.disp || 0);
    }
    let zero = false;
    const queries: string[] = [];
    const labels = new Map(
        instructions.map((i, n) => [i.op === "label" ? i.args[0] : null, n]),
    );
    for (let pc = 0, steps = 0; pc < instructions.length; pc++) {
        assert.ok(++steps < 20000, "unbounded native query");
        const { op, args: a } = instructions[pc]!;
        const destination = a[0];
        if (op === "mov") regs[destination] = value(a[1]);
        else if (op === "lea") regs[destination] = address(a[1]);
        else if (op === "load")
            regs[destination] =
                a[2] === 32
                    ? BigInt(memory.getUint32(Number(address(a[1])), true))
                    : memory.getBigUint64(Number(address(a[1])), true);
        else if (op === "store") {
            if (a[2] === 32)
                memory.setUint32(
                    Number(address(destination)),
                    Number(BigInt.asUintN(32, value(a[1]))),
                    true,
                );
            else
                memory.setBigUint64(
                    Number(address(destination)),
                    BigInt.asUintN(64, value(a[1])),
                    true,
                );
        } else if (op === "add" || op === "sub") {
            regs[destination] =
                value(destination) +
                (op === "add" ? value(a[1]) : -value(a[1]));
            zero = regs[destination] === 0n;
        } else if (op === "shl")
            regs[destination] = BigInt.asUintN(
                64,
                value(destination) << value(a[1]),
            );
        else if (op === "shr")
            regs[destination] =
                BigInt.asUintN(64, value(destination)) >> value(a[1]);
        else if (op === "cmp") zero = value(a[0]) === value(a[1]);
        else if (op === "test") zero = (value(a[0]) & value(a[1])) === 0n;
        else if (
            op === "jmp" ||
            (op === "jcc" && (a[0] === "e" ? zero : !zero))
        ) {
            assert.ok(labels.has(a.at(-1)));
            pc = labels.get(a.at(-1))!;
        } else if (op === "call") {
            const name = a[0].replace("gui.abi.", "");
            queries.push(name);
            const widget = Number(regs.rcx),
                viewport = widget === 4096 ? 4400 : 4900;
            let result = 0xfeedbeef00000001n; // gboolean upper bits are unspecified
            if (name === "gtk_scrolled_window_get_child") {
                assert.ok([4352, 4864].includes(widget));
                result =
                    fault === "missing-viewport"
                        ? 0n
                        : widget === 4352
                          ? 4400n
                          : 4900n;
            } else if (name === "gtk_window_get_child") {
                assert.equal(widget, 1024);
                result = fault === "wrong-root" ? 999n : 1536n;
            } else if (name === "gtk_overlay_get_child") {
                assert.equal(widget, 1536);
                result = fault === "wrong-canvas" ? 999n : 2048n;
            } else if (name === "gtk_widget_get_parent") {
                assert.ok([2048, 3072, 4352, 4864].includes(widget));
                result =
                    fault === "reparented"
                        ? 999n
                        : widget < 4096
                          ? 1536n
                          : 3072n;
            } else if (name === "gtk_native_get_surface_transform") {
                assert.equal(widget, 1024);
                memory.setFloat64(Number(regs.rdx), -14, true);
                memory.setFloat64(Number(regs.r8), -15, true);
            } else if (name === "gtk_widget_get_scale_factor") {
                assert.equal(widget, 1024);
                result = BigInt(scale);
            } else if (name === "gtk_widget_get_root")
                result =
                    fault === "foreign" ||
                    (fault === "root-foreign" && widget === 1536)
                        ? 999n
                        : 1024n;
            else if (
                name === "gtk_widget_get_mapped" ||
                name === "gtk_widget_is_ancestor"
            ) {
                if (name.endsWith("ancestor"))
                    assert.ok(
                        [viewport, 1536, 3072].includes(Number(regs.rdx)),
                    );
                if (
                    fault === "unmapped" ||
                    fault === "detached" ||
                    (fault === "canvas-unmapped" && widget === 2048)
                )
                    result = 0xfeedbeef00000000n;
            } else if (name === "gtk_widget_compute_bounds") {
                assert.ok([1024n, 1536n, 2048n].includes(regs.rdx!));
                assert.ok(
                    [1024, 1536, 2048, 4096, 4608, 4400, 4900].includes(widget),
                    "never replace the viewport with its wrapper",
                );
                let rect =
                    widget === 4096
                        ? border
                        : widget === 4608
                          ? border
                          : widget === 4400
                            ? [16, 186, 260, 36]
                            : [284, 186, 150, 36];
                if (widget === 1024) rect = [0, 0, 760, 650];
                else if ([1536, 2048].includes(widget))
                    rect = [0, 0, 760 - origin[0]!, 650 - origin[1]!];
                else rect = [...rect];
                if (regs.rdx === 1024n && widget !== 1024) {
                    rect[0]! += origin[0]!;
                    rect[1]! += origin[1]!;
                }
                rect.forEach((v, i) =>
                    memory.setFloat32(Number(regs.r8) + i * 4, v, true),
                );
                if (
                    fault === "bounds" ||
                    (fault === "canvas-bounds" && widget === 2048)
                )
                    result = 0xfeedbeef00000000n;
            } else if (name === "gtk_widget_compute_point") {
                assert.ok([2048, 4096, 4608].includes(widget));
                assert.equal(regs.rdx, 1024n);
                assert.equal(memory.getBigUint64(Number(regs.r8), true), 0n);
                const point =
                    widget === 2048
                        ? [0, 0]
                        : widget === 4096
                          ? [25, 187]
                          : [301, 191];
                point.forEach((v, i) =>
                    memory.setFloat32(
                        Number(regs.r9) + i * 4,
                        v + origin[i]!,
                        true,
                    ),
                );
                if (
                    fault === "point" ||
                    (fault === "canvas-point" && widget === 2048)
                )
                    result = 0xfeedbeef00000000n;
            } else assert.fail("unexpected native call " + name);
            for (const reg of ["rcx", "rdx", "r8", "r9", "r10", "r11"])
                regs[reg] = 0xbadn;
            regs.rax = result;
        } else assert.ok(["label", "jcc"].includes(op), op);
    }
    return {
        status: regs.rax,
        queries,
        rectangles: Array.from({ length: 10 }, (_, i) =>
            memory.getFloat32(packet + 64 + i * 4, true),
        ),
        content: Array.from({ length: 22 }, (_, i) =>
            memory.getFloat32(packet + 104 + i * 4, true),
        ),
        surfaceToWindow: [
            memory.getFloat64(packet + 192, true),
            memory.getFloat64(packet + 200, true),
        ],
        version: memory.getUint32(packet + 240, true),
        scaleFactor: memory.getUint32(packet + 244, true),
        guards: [
            memory.getUint32(packet - 4),
            memory.getUint32(packet + 248),
            memory.getUint32(packet + 640),
        ],
    };
}

test("semantic canvas queries preserve decorated window bounds and measure each actual control in content coordinates", () => {
    for (const scale of [1, 2])
        for (const origin of [
            [0, 0],
            [13, 37],
        ]) {
            for (const id of [2, 3]) {
                const result = nativeInspection(
                    id,
                    1,
                    "",
                    undefined,
                    true,
                    origin,
                    0,
                    scale,
                );
                assert.equal(result.status, 0n);
                assert.equal(result.version, 1);
                assert.equal(result.scaleFactor, scale);
                const expected =
                    id === 2 ? [16, 186, 260, 36] : [284, 186, 150, 36];
                assert.deepEqual(result.content.slice(8, 12), expected);
                assert.deepEqual(result.content.slice(12, 16), expected);
                assert.deepEqual(result.rectangles.slice(0, 4), [
                    expected[0]! + origin[0]!,
                    expected[1]! + origin[1]!,
                    ...expected.slice(2),
                ]);
                assert.deepEqual(result.surfaceToWindow, [-14, -15]);
            }
        }
    for (const fault of [
        "owner",
        "generation",
        "wrong-root",
        "wrong-canvas",
        "reparented",
        "unmapped",
        "bounds",
        "point",
        "root-foreign",
        "canvas-unmapped",
        "canvas-bounds",
        "canvas-point",
    ])
        assert.equal(
            nativeInspection(2, 1, fault, undefined, true).status,
            -2n,
            fault,
        );
});

test("native control output preserves old callers and the minimum offset view's boundaries", () => {
    for (const viewOffset of [0, 32]) {
        const old = nativeInspection(
            2,
            1,
            "",
            undefined,
            false,
            [13, 37],
            viewOffset,
        );
        assert.equal(old.status, 0n);
        assert.equal(old.version, 0);
        assert.ok(!old.queries.includes("gtk_window_get_child"));
        const current = nativeInspection(
            2,
            1,
            "",
            undefined,
            true,
            [13, 37],
            viewOffset,
        );
        assert.equal(current.status, 0n);
        assert.equal(current.version, 1);
        assert.equal(current.scaleFactor, 1);
        assert.deepEqual(current.rectangles, old.rectangles);
        assert.deepEqual(current.guards, [0xa5a5a5a5, 0xa5a5a5a5, 0xa5a5a5a5]);
    }
});

test("native control query reads both actual widgets and each viewport against the real window", () => {
    assert.deepEqual(
        nativeInspection().rectangles,
        [16, 186, 260, 36, 16, 186, 260, 36, 25, 187],
    );
    assert.deepEqual(
        nativeInspection(3).rectangles,
        [284, 186, 150, 36, 284, 186, 150, 36, 301, 191],
    );
    for (const [id, viewport, bad] of [
        [2, [16, 186, 260, 36], [17, 186, 260, 36]],
        [2, [16, 186, 260, 36], [16, 186, 259, 35]],
        [3, [284, 186, 150, 36], [285, 186, 150, 36]],
        [3, [284, 186, 150, 36], [284, 186, 149, 35]],
    ] as const) {
        const result = nativeInspection(id, 1, "", [...bad]);
        assert.equal(result.status, 0n);
        assert.deepEqual(result.rectangles.slice(0, 4), bad);
        assert.deepEqual(result.rectangles.slice(4, 8), viewport);
    }
});

test("native control query rejects stale identity, detached controls and failed GTK queries", () => {
    for (const [id, epoch, fault] of [
        [99, 1, ""],
        [2, 2, ""],
        [2, 1, "foreign"],
        [2, 1, "unmapped"],
        [2, 1, "detached"],
        [2, 1, "missing-viewport"],
        [2, 1, "bounds"],
        [2, 1, "point"],
    ] as const) {
        const result = nativeInspection(id, epoch, fault);
        assert.equal(result.status, -2n, fault);
        if (id === 99 || epoch === 2) assert.equal(result.queries.length, 0);
    }
});
