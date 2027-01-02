import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import {
    guiManagedSource,
    guiWrapper,
    runGuiProbe,
    canRunGuiProbe,
} from "./helpers/gui-native.js";
import { guiScrollProbe } from "./helpers/gui-scroll-native.js";

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
function managed(takeEvent = (_packet: Uint32Array) => 0) {
    let failure = false;
    const context: any = {
        TextEncoder,
        TextDecoder,
        performance,
        process: { execPath: "/app/demo" },
        __nonaIoLoop() {},
        __nonaGui(packet: Uint32Array) {
            if (failure && packet[0] === 6) {
                failure = false;
                return -6;
            }
            if (packet[0] === 1) {
                packet[1] = 0;
                packet[2] = 1;
            }
            if (packet[0] === 16) packet[14] = 0;
            if (packet[0] === 3 || packet[0] === 14) return takeEvent(packet);
            return 0;
        },
    };
    runInNewContext(
        guiManagedSource +
            "\nglobalThis.api={Element,Window,state,scene,deliverEvent,poller};",
        context,
    );
    return {
        ...context.api,
        fail() {
            failure = true;
        },
    };
}

test("scroll geometry clamps both axes and publishes independent committed snapshots", () => {
    const m = managed(),
        child = new m.Element("text", { width: 500, height: 600, x: 5, y: 7 }),
        root = new m.Element(
            "column",
            { scroll: true, padding: [3, 4, 5, 6], scrollX: 999, scrollY: 999 },
            [child],
        ),
        window = new m.Window({ width: 200, height: 100 }).setRoot(root).open();
    const v = plain(root.viewport),
        snapshot = root.properties;
    assert.deepEqual(v, {
        x: 309,
        y: 512,
        width: 200,
        height: 100,
        scrollX: 315,
        scrollY: 515,
        viewportWidth: 190,
        viewportHeight: 92,
        contentWidth: 505,
        contentHeight: 607,
        maxScrollX: 315,
        maxScrollY: 515,
    });
    assert.equal(child.bounds.x, 6 + 5 - 315);
    root.viewport.x = 0;
    assert.equal(root.viewport.x, 309);
    root.scrollTo(20.5, 30.25);
    assert.equal(root.properties.scrollX, 20.5);
    assert.equal(root.viewport.y, 27.25);
    assert.equal(snapshot.scrollX, 315);
    m.fail();
    const before = plain(root.viewport),
        beforeBounds = plain(child.bounds),
        beforePacket = window._scenePacket;
    assert.throws(() => root.scrollToEnd(), /scene update/);
    assert.deepEqual(plain(root.viewport), before);
    assert.deepEqual(plain(child.bounds), beforeBounds);
    assert.equal(window._scenePacket, beforePacket);
    root.scrollToEnd();
    assert.equal(root.viewport.scrollY, 515);
    child.update({ width: 40, height: 20 });
    assert.equal(root.viewport.scrollX, 0);
    assert.equal(root.viewport.scrollY, 0);
    assert.equal(root.properties.scrollY, 0);
    root.setChildren([]);
    assert.equal(root.viewport.contentWidth, 190);
    window.dispose();
    assert.throws(() => root.scrollToEnd(), /disposed/);
});

test("resize reflow reclamps scroll offsets and preserves the next retained scroll origin", () => {
    const m = managed(),
        child = new m.Element("text", { width: 800, height: 900 }),
        root = new m.Element("column", { scroll: true }, [child]),
        window = new m.Window({ width: 200, height: 100 }).setRoot(root).open();
    root.scrollTo(600, 800);
    m.deliverEvent({
        session: window._session,
        code: 2,
        width: 500,
        height: 400,
    });
    assert.equal(root.viewport.scrollX, 300);
    assert.equal(root.viewport.scrollY, 500);
    root.scrollTo(20, 30);
    assert.equal(root.viewport.viewportWidth, 500);
    assert.equal(child.bounds.x, -20);
    assert.equal(child.bounds.y, -30);
    window.dispose();
});

test("viewport notifications are deferred, coalesced and rollback-safe", () => {
    const m = managed(),
        child = new m.Element("text", { height: 500 }),
        root = new m.Element("column", { scroll: true }, [child]),
        events: any[] = [];
    const remove = root.on("viewportchange", (event: any) =>
        events.push(event),
    );
    const window = new m.Window({ width: 200, height: 100 })
        .setRoot(root)
        .open();
    root.scrollTo(0, 10);
    root.scrollTo(0, 20);
    m.fail();
    assert.throws(() => root.scrollTo(0, 30), /scene update/);
    assert.equal(events.length, 0);
    assert.equal(m.poller.poll(0), 1);
    m.poller.run(0);
    assert.equal(events.length, 1);
    assert.equal(events[0].target, root);
    assert.equal(events[0].viewport.scrollY, 20);
    events[0].viewport.scrollY = 999;
    assert.equal(root.viewport.scrollY, 20);
    remove();
    root.scrollTo(0, 40);
    assert.equal(m.poller.poll(0), 0);
    window.dispose();
});

test("appending to a native textview preserves the sibling viewport's committed input geometry", () => {
    const m = managed(),
        child = new m.Element("text", { height: 500 }),
        scroller = new m.Element("column", { scroll: true, height: 100 }, [
            child,
        ]),
        log = new m.Element("textview", { height: 36 }),
        root = new m.Element("column", {}, [scroller, log]),
        w = new m.Window({ width: 200, height: 160 }).setRoot(root).open(),
        notifications: number[] = [];
    scroller.on("viewportchange", (event: any) =>
        notifications.push(event.viewport.scrollY),
    );
    scroller.scrollTo(0, 20);
    log.appendText("more");
    assert.equal(m.poller.poll(0), 1);
    m.poller.run(0);
    assert.deepEqual(notifications, [20]);
    scroller.focus();
    m.deliverEvent({
        session: w._session,
        code: 15,
        x: 20,
        y: 30,
        dx: 0,
        dy: 48,
        value: 1,
    });
    assert.equal(scroller.viewport.scrollY, 68);
    assert.equal(log.properties.text, "more");
    w.dispose();
});

test("viewport notifications interleave with continuously populated native scroll batches", () => {
    let nativeEvents = 0;
    const m = managed((packet) => {
            nativeEvents++;
            packet[1] = 0;
            packet[2] = 1;
            packet[6] = 15;
            packet[12] = 1; // surface units
            packet[13] = 0;
            const view = new DataView(packet.buffer);
            view.setFloat32(28, 20, true);
            view.setFloat32(32, 20, true);
            view.setFloat64(64, 0, true);
            view.setFloat64(72, 1, true);
            return 1; // Neither poll nor buffered take ever observes an idle queue.
        }),
        child = new m.Element("text", { height: 10000 }),
        root = new m.Element("column", { scroll: true }, [child]),
        events: any[] = [];
    root.on("viewportchange", (event: any) => events.push(event));
    const window = new m.Window({ width: 200, height: 100 })
        .setRoot(root)
        .open();
    for (let turn = 0; turn < 100; turn++) {
        const before = root.viewport.scrollY,
            n = m.poller.poll(0);
        assert.ok(n > 0 && n <= 8, "ready batches stay bounded");
        for (let i = 0; i < n; i++) m.poller.run(i);
        assert.equal(
            events.length,
            turn + 1,
            "notify without waiting for idle",
        );
        assert.equal(events[turn].viewport.scrollY, before);
        assert.ok(
            root.viewport.scrollY > before,
            "native input also progresses",
        );
    }
    assert.equal(root.viewport.scrollY, nativeEvents);
    window.dispose();
});

test("terminal close stays exclusive when viewport notifications are pending", () => {
    let takes = 0;
    const m = managed((packet) => {
            takes++;
            packet[1] = 0;
            packet[2] = 1;
            packet[6] = 1;
            return 1;
        }),
        root = new m.Element("column", { scroll: true }),
        events: string[] = [];
    root.on("viewportchange", () => events.push("viewport"));
    const window = new m.Window({
        onEvent(event: any) {
            events.push(event.type);
        },
    })
        .setRoot(root)
        .open();
    assert.equal(m.poller.poll(0), 1);
    m.poller.run(0);
    assert.deepEqual(events, ["close"]);
    assert.equal(takes, 1, "terminal delivery never takes a buffered event");
    assert.equal(window.isOpen, false);
    assert.equal(m.poller.poll(0), 0);
    window.dispose();
});

test("retained native controls preserve their viewport after a sibling repaint", () => {
    const m = managed(),
        control = new m.Element("entry", { scroll: true }),
        sibling = new m.Element("text", { text: "sibling" }),
        root = new m.Element("column", {}, [control, sibling]),
        window = new m.Window().setRoot(root).open(),
        before = plain(control.viewport),
        frame = window._scene.bounds.find((b: any) => b.element === control);
    assert.ok(before);
    assert.equal(window._scenePacket[15], 1);
    sibling.update({ color: "#112233" });
    const current = window._scene.bounds.find(
        (b: any) => b.element === control,
    );
    assert.notEqual(current, frame, "reuse stages a new native-control frame");
    assert.deepEqual(plain(control.viewport), before);
    assert.equal(current.viewport, frame.viewport);
    assert.equal(window._scenePacket[15], 1);
    window.dispose();
});

test("zero-sized scroll viewports keep every scrollbar scalar finite", () => {
    const m = managed(),
        child = new m.Element("text", { width: 0, height: 0 }),
        root = new m.Element("column", { scroll: true, width: 0, height: 0 }, [
            child,
        ]),
        window = new m.Window().setRoot(root).open(),
        packet = window._scenePacket,
        values = new Float64Array(packet.buffer, 640, packet[10] * 16);
    for (let i = 0; i < packet[10]; i++)
        for (let j = 1; j <= 14; j++)
            assert.ok(Number.isFinite(values[i * 16 + j]));
    assert.equal(root.viewport.viewportWidth, 0);
    assert.equal(root.viewport.viewportHeight, 0);
    window.dispose();
});

test("nested viewports expose ancestor clipping in local content coordinates", () => {
    const m = managed(),
        content = new m.Element("text", { width: 500, height: 600 }),
        inner = new m.Element(
            "column",
            { scroll: true, width: 300, height: 200 },
            [content],
        ),
        outer = new m.Element("column", { scroll: true }, [inner]),
        window = new m.Window({ width: 200, height: 100 })
            .setRoot(outer)
            .open();
    outer.scrollTo(50, 60);
    inner.scrollTo(10, 20);
    assert.equal(inner.viewport.x, 60);
    assert.equal(inner.viewport.y, 80);
    assert.equal(inner.viewport.width, 200);
    assert.equal(inner.viewport.height, 100);
    window.dispose();
});

test("retained scroll reports the same padded text viewport as full layout", () => {
    const m = managed(),
        leaf = new m.Element("text", {
            width: 500,
            height: 600,
            padding: [10, 8, 10, 8],
            scroll: true,
        }),
        root = new m.Element("column", { scroll: true }, [leaf]),
        w = new m.Window({ width: 200, height: 100 }).setRoot(root).open();
    root.scrollTo(0, 20);
    assert.equal(w._scenePacket[12], 1, "use the retained scroll packet");
    const retained = plain(leaf.viewport);
    w._render(false, true);
    assert.deepEqual(retained, plain(leaf.viewport));
    assert.equal(retained.x, -8);
    assert.equal(retained.y, 10);
    assert.equal(retained.width, 200);
    assert.equal(retained.height, 100);
    w.dispose();
});

test("wheel and surface deltas select the innermost movable owner and Shift scrolls horizontally", () => {
    const m = managed(),
        content = new m.Element("text", { width: 800, height: 900 }),
        inner = new m.Element(
            "column",
            { scroll: true, width: 300, height: 200 },
            [content],
        ),
        outer = new m.Element("column", { scroll: true }, [inner]),
        window = new m.Window({ width: 200, height: 100 })
            .setRoot(outer)
            .open();
    const input = (dx: number, dy: number, value = 1, modifiers = 0) =>
        m.deliverEvent({
            session: window._session,
            code: 15,
            x: 20,
            y: 20,
            dx,
            dy,
            value,
            modifiers,
        });
    input(0.25, 1.5);
    assert.equal(inner.viewport.scrollX, 0.25);
    assert.equal(inner.viewport.scrollY, 1.5);
    assert.equal(outer.viewport.scrollY, 0);
    input(0, 1, 0, 1);
    assert.equal(inner.viewport.scrollX, 48.25);
    inner.scrollTo(500, 700);
    input(0, 1);
    assert.equal(outer.viewport.scrollY, 1);
    input(NaN, 2);
    assert.equal(outer.viewport.scrollY, 1);
    window.dispose();
});

test("fractional scene targets share clipped pixel edges with wheel and track routing", () => {
    const m = managed(),
        entry = new m.Element("entry", { x: -0.5, width: 110, height: 200 }),
        scroll = new m.Element(
            "column",
            {
                x: 0.75,
                y: 0.25,
                scroll: true,
                width: 100.5,
                height: 80.5,
            },
            [entry],
        ),
        cover = new m.Element("drawing", {
            x: 10.25,
            y: 9.75,
            width: 0.5,
            height: 4.5,
            pointerEvents: true,
        }),
        root = new m.Element("stack", {}, [scroll, cover]),
        w = new m.Window({ stacking: "scene" }).setRoot(root).open();
    const rect = (op: number, slot: number) => {
        const p = w._scenePacket;
        for (let i = 0; i < p[10]; i++)
            if (p[160 + 32 * i] === op)
                return Array.from(
                    new Float64Array(p.buffer, 648 + 128 * i + 8 * slot, 4),
                );
        assert.fail("missing opcode " + op);
    };
    const input = (code: number, x: number, y: number) =>
        m.deliverEvent({
            session: w._session,
            code,
            x,
            y,
            dx: 0,
            dy: 5,
            value: 1,
        });
    assert.equal(cover.bounds.width, 0.5);
    assert.deepEqual(rect(15, 2), [10, 9, 1, 6]);
    assert.deepEqual(rect(11, 2), [0, 0, 111, 201]);
    assert.deepEqual(rect(11, 9), [0, 0, 102, 81]);
    assert.deepEqual(rect(19, 0), [0, 70, 92, 11]);
    assert.deepEqual(rect(20, 0), [0, 0, 102, 81]);
    input(15, 10, 9);
    input(15, 10.9, 14.9);
    assert.equal(scroll.viewport.scrollY, 0);
    input(15, 11, 10);
    input(15, 10, 15);
    assert.equal(scroll.viewport.scrollY, 10);
    cover.update({ width: 0 });
    assert.equal(rect(15, 2)[2], 0);
    input(15, 10, 10);
    assert.equal(scroll.viewport.scrollY, 15);
    input(16, 101.75, 60);
    assert.ok(scroll.viewport.scrollY > 15);
    w.dispose();
});

test("layered scroll tracks, wheel ownership and control clips follow nested paint order", () => {
    const m = managed(),
        entry = new m.Element("entry", { width: 200, height: 120 }),
        content = new m.Element("text", { height: 300 }),
        scroll = new m.Element(
            "column",
            { scroll: true, width: 200, height: 100 },
            [entry, content],
        ),
        cover = new m.Element("stack", {
            width: 200,
            height: 100,
            pointerEvents: true,
        }),
        root = new m.Element("stack", {}, [scroll, cover]),
        w = new m.Window({ width: 200, height: 100, stacking: "scene" })
            .setRoot(root)
            .open();
    const wheel = () =>
        m.deliverEvent({
            session: w._session,
            code: 15,
            x: 20,
            y: 20,
            dx: 0,
            dy: 25,
            value: 1,
            modifiers: 0,
        });
    wheel();
    assert.equal(scroll.viewport.scrollY, 0);
    cover.update({ pointerEvents: false });
    wheel();
    assert.equal(scroll.viewport.scrollY, 25);
    const inspect = (width: number) => {
        const p = w._scenePacket,
            ops = Array.from({ length: p[10] }, (_, i) => p[160 + i * 32]);
        assert.ok(ops.indexOf(19) > ops.indexOf(11));
        assert.equal(p[12], 0);
        assert.equal(p[16], width);
        assert.deepEqual(
            Array.from(
                new Float64Array(p.buffer, 720 + 128 * ops.indexOf(11), 4),
            ),
            [0, 0, width, 95],
        );
    };
    inspect(200);
    m.deliverEvent({ session: w._session, code: 2, width: 198, height: 100 });
    inspect(198);
    m.deliverEvent({ session: w._session, code: 16, x: 195, y: 85 });
    assert.ok(scroll.viewport.scrollY > 25);
    w.dispose();
});

test("layered wheel-only bodies pass paging and thumb drags to the track underneath", () => {
    const m = managed(),
        panel = (width: number) =>
            new m.Element("column", { scroll: true, width, height: 100 }, [
                new m.Element("text", { height: 400 }),
            ]),
        back = panel(100),
        front = panel(200),
        root = new m.Element("stack", {}, [back, front]),
        w = new m.Window({ width: 200, height: 100, stacking: "scene" })
            .setRoot(root)
            .open();
    const input = (code: number, x: number, y: number) =>
        m.deliverEvent({
            session: w._session,
            code,
            x,
            y,
            dx: 0,
            dy: 20,
            value: 1,
        });
    // At x=95 the front body covers the back track, but its own track is at 190.
    input(15, 95, 80);
    assert.equal(front.viewport.scrollY, 20);
    assert.equal(back.viewport.scrollY, 0);
    input(16, 95, 80);
    input(18, 0, 0);
    assert.equal(back.viewport.scrollY, 90);
    input(16, 95, 30);
    input(17, 0, 15);
    assert.equal(back.viewport.scrollY, 150);
    input(18, 0, 25);
    assert.equal(back.viewport.scrollY, 190);
    assert.equal(front.viewport.scrollY, 20);
    // A bare canvas press still selects the front panel for keyboard scrolling.
    input(16, 50, 50);
    m.deliverEvent({ session: w._session, code: 19, value: 65364 });
    assert.equal(front.viewport.scrollY, 68);
    front.update({ pointerEvents: true });
    input(16, 95, 80);
    assert.equal(back.viewport.scrollY, 190);
    w.dispose();
});

test("scrollbar drags, paging and focused keyboard scrolling clamp both axes", () => {
    const m = managed(),
        child = new m.Element("text", { width: 500, height: 600 }),
        root = new m.Element("column", { scroll: true }, [child]),
        window = new m.Window({ width: 200, height: 100 }).setRoot(root).open();
    const input = (code: number, x = 0, y = 0, value = 0) =>
        m.deliverEvent({ session: window._session, code, x, y, value });
    root.focus();
    input(19, 0, 0, 65367);
    assert.equal(root.viewport.scrollY, 500);
    input(19, 0, 0, 65360);
    assert.equal(root.viewport.scrollY, 0);
    input(16, 195, 5); // vertical thumb
    input(17, 0, 1000);
    input(18, 0, 1000);
    assert.equal(root.viewport.scrollY, 500);
    root.scrollTo(0, 0);
    input(16, 5, 95); // horizontal thumb
    input(18, 1000, 0);
    assert.equal(root.viewport.scrollX, 300);
    root.scrollTo(0, 0);
    input(16, 195, 80); // vertical track pages by 90%
    assert.equal(root.viewport.scrollY, 90);
    input(19, 0, 0, 65363);
    assert.equal(root.viewport.scrollX, 48);
    window.dispose();
});

test("removed drag owners and closed sessions cannot scroll a replacement tree", () => {
    const m = managed(),
        child = new m.Element("text", { width: 500, height: 600 }),
        root = new m.Element("column", { scroll: true }, [child]),
        window = new m.Window({ width: 200, height: 100 }).setRoot(root).open(),
        session = window._session;
    m.deliverEvent({ session, code: 16, x: 195, y: 5 });
    window.setRoot(new m.Element("column"));
    m.deliverEvent({ session, code: 17, x: 0, y: 80 });
    assert.equal(root.viewport.scrollY, 0);
    window.close();
    window.setRoot(root).open();
    m.deliverEvent({
        session,
        code: 15,
        x: 20,
        y: 20,
        dx: 0,
        dy: 100,
        value: 1,
    });
    assert.equal(root.viewport.scrollY, 0);
    window.dispose();
});

test("ancestor scrollbar overlays own drags above nested scrolling content", () => {
    const m = managed(),
        content = new m.Element("text", { width: 800, height: 900 }),
        inner = new m.Element(
            "column",
            { scroll: true, width: 300, height: 200 },
            [content],
        ),
        outer = new m.Element("column", { scroll: true }, [inner]),
        window = new m.Window({ width: 200, height: 100 })
            .setRoot(outer)
            .open();
    const input = (code: number, x: number, y: number) =>
        m.deliverEvent({ session: window._session, code, x, y });
    input(16, 195, 5);
    input(18, 0, 1000);
    assert.equal(outer.viewport.scrollY, 100);
    assert.equal(inner.viewport.scrollY, 0);
    outer.scrollTo(0, 0);
    input(16, 5, 95);
    input(18, 1000, 0);
    assert.equal(outer.viewport.scrollX, 100);
    assert.equal(inner.viewport.scrollX, 0);
    window.dispose();
});

test(
    "layered scrollbar drag crosses an interactive overlay without leaking motion or release",
    { skip: !canRunGuiProbe },
    () => {
        // Canvas (95,10) -> (95,60). Drag starts use window coordinates
        // (+7,+11), GDK pointer events use surface coordinates (+3,+5 more).
        const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const panel=new Element('column',{width:100,height:100,scroll:true},[new Element('text',{height:400})]);
const cover=new Element('drawing',{x:90,y:50,width:10,height:50,pointerEvents:true,dragCapture:true});
const w=new Window({width:100,height:100,stacking:'scene'}).setRoot(new Element('stack',{},[panel,cover])).open();
function drain(){let n;do{n=poller.poll(0);for(let i=0;i<n;i++)poller.run(i);}while(n);}
for(const type of ['pointerenter','pointerdown','pointermove','pointerup','pointerleave'])
    cover.on(type,e=>console.log(e.type));
console.log('press',guiPointer(2,105,26,1,0));
guiScrollInject(1);drain();
console.log('move',guiPointer(1,105,76,0,256));
guiScrollInject(2);drain();
console.log('drag',panel.viewport.scrollY);
if(guiPointer(3,105,76,2,256))throw Error('other button stole drag');
console.log('release',guiPointer(3,105,76,1,256));
guiScrollInject(3);drain();
console.log('end',w._scrollDrag===null);
guiPointer(1,105,76,0,0);drain();
guiPointer(2,105,76,1,0);
guiPointer(3,105,26,1,256);drain();
guiPointer(2,105,26,1,0);
guiPointer(16,0,0,0,0);
guiPointer(1,105,76,0,0);drain();
w.dispose();`;
        const result = runGuiProbe(
            guiScrollProbe(source, false, true, [102, 21, 0, 50]),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout.replace(/\r/g, ""),
            "press false\nmove false\ndrag 200\nrelease false\npointerenter\nend true\n" +
                "pointermove\npointerdown\npointerup\npointerleave\npointerenter\npointermove\n",
        );
    },
);

test(
    "layered wheel routing respects a scroll panel above a native textview",
    { skip: !canRunGuiProbe },
    () => {
        // GTK picks the textview at window (31,36), canvas (24,25), even
        // through the panel body. Only its track has a GTK input widget.
        const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const view=new Element('textview',{width:200,height:100});
const panel=new Element('column',{x:22,y:23,width:80,height:60,scroll:true,background:'#ffffff'},
    [new Element('text',{height:300})]);
const root=new Element('stack',{},[view,panel]);
const w=new Window({width:200,height:100,stacking:'scene'}).setRoot(root).open();
function wheel(expected){
    if(guiScrollInject(6)!==expected)throw Error('wrong wheel owner');
    const count=poller.poll(0);
    for(let i=0;i<count;i++)poller.run(i);
}
wheel(1);
if(panel.viewport.scrollY!==1.5)throw Error('panel did not move');
root.setChildren([panel,view]);
wheel(0);
root.setChildren([view,panel]);
panel.update({x:25});
wheel(0);
if(panel.viewport.scrollY!==1.5)throw Error('textview wheel leaked');
w.dispose();`;
        const result = runGuiProbe(guiScrollProbe(source, false, true));
        assert.equal(result.status, 0, result.stderr + result.stdout);
    },
);

test("native controls retain focus priority when their legacy scroll flag is set", () => {
    const m = managed(),
        control = new m.Element("entry", { scroll: true }),
        root = new m.Element("column", {}, [control]),
        window = new m.Window().setRoot(root).open();
    control.focus();
    assert.equal(window._scrollFocus, null);
    window.dispose();
});

for (const stress of [false, true])
    test(
        `native scrolling callbacks preserve units, canvas transforms, drag capture and focus (${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const child=new Element('text',{width:500,height:600});
const root=new Element('column',{scroll:true},[child]);
const window=new Window({width:200,height:100}).setRoot(root).open();
function flush(){const count=poller.poll(0);for(let i=0;i<count;i++)poller.run(i);}
guiScrollInject(0);flush();console.log('wheel',root.properties.scrollX,root.properties.scrollY);
root.scrollTo(0,0);
guiScrollInject(1);guiScrollInject(2);guiScrollInject(3);flush();
console.log('drag',root.properties.scrollY);
console.log('key-consumed',guiScrollInject(4));flush();console.log('home',root.properties.scrollY);
root.scrollTo(0,100);guiScrollInject(5);console.log('control-key',guiScrollInject(4));flush();console.log('control-offset',root.properties.scrollY);
console.log('native-scroll-consumed',guiScrollInject(6));flush();console.log('native-scroll-offset',root.properties.scrollY);
console.log('ordinary-control-consumed',guiScrollInject(7));flush();console.log('ordinary-control-offset',root.properties.scrollY);
window.dispose();`;
            const result = runGuiProbe(guiScrollProbe(source, stress));
            assert.equal(result.error, undefined);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(
                result.stdout,
                "wheel 0.25 1.5\ndrag 500\nkey-consumed 1\nhome 0\ncontrol-key 0\ncontrol-offset 100\nnative-scroll-consumed 0\nnative-scroll-offset 100\nordinary-control-consumed 1\nordinary-control-offset 101.5\n",
            );
        },
    );
