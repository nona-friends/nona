// Synthetic splitter, composite navigation and status. Private hosted desktop.
import { Window, Element } from "nona:gui";
import process from "node:process";
let seq = 0,
    dragging = false,
    actions = 0;
function emit(type, fields = {}) {
    console.log(
        JSON.stringify({ type, seq: ++seq, pid: process.pid, ...fields }),
    );
}
const status = new Element("text", {
    x: 12,
    y: 240,
    width: 580,
    height: 56,
    text: "Ready\nПривет 🐈",
    role: "status",
});
const option = new Element("text", {
    text: "Local profile",
    role: "option",
    selected: true,
    height: 28,
});
const choices = new Element(
    "column",
    {
        x: 12,
        y: 310,
        width: 200,
        height: 32,
        role: "listbox",
        accessibleName: "Profiles",
    },
    [option],
);
const splitter = new Element("stack", {
    x: 220,
    y: 55,
    width: 16,
    height: 160,
    background: "#516b8c",
    pointerEvents: true,
    dragCapture: true,
    role: "group",
    accessibleName: "Panel splitter",
});
const edit = new Element("entry", {
    x: 12,
    y: 365,
    width: 150,
    text: "Name",
    accessibleName: "Profile name",
});
const button = new Element("button", {
    x: 180,
    y: 365,
    width: 150,
    text: "Launch",
    src: "gui-assets/pixels.png",
    accessibleName: "Launch application",
});
const toggle = new Element("toggle", {
    x: 350,
    y: 365,
    width: 150,
    text: "Enabled",
});
const finish = new Element("button", {
    x: 12,
    y: 420,
    width: 150,
    text: "Finish",
});
const heading = new Element("text", {
    x: 12,
    y: 12,
    width: 580,
    height: 30,
    text: "Synthetic launcher",
    role: "heading",
});
const image = new Element("image", {
    x: 12,
    y: 60,
    width: 32,
    height: 32,
    src: "gui-assets/pixels.png",
    role: "img",
    accessibleName: "Profile icon",
});
const label = new Element("text", {
    x: 12,
    y: 110,
    width: 180,
    height: 28,
    text: "Pointer panel",
});
// These allocations are smaller than GtkLabel's intrinsic multiline minimums.
// The driver queries real AT-SPI extents, including both scroll clip edges.
const tiny = new Element("text", {
    x: 300,
    y: 20,
    width: 1,
    height: 1,
    text: "Tiny\n尾 🐈",
    accessibleName: "Tiny multiline",
});
const clipped = new Element(
    "column",
    { x: 300, y: 100, width: 64, height: 20, scroll: true, scrollY: 30 },
    [
        new Element("text", {
            width: 128,
            height: 40,
            text: "First line\nПривет 🐈\nLast",
            accessibleName: "Scrolled first",
        }),
        new Element("text", {
            width: 128,
            height: 40,
            text: "Second line\n第二行\nTail 🐈",
            accessibleName: "Scrolled second",
        }),
    ],
);
// Semantic containers keep their own bounds while descendants overflow them.
// Nest the listbox outside the group too, exercising both layout callbacks.
const overflowing = new Element(
    "stack",
    {
        x: 400,
        y: 160,
        width: 10,
        height: 10,
        role: "group",
        accessibleName: "Overflow group",
    },
    [
        new Element("text", {
            x: 50,
            width: 100,
            height: 20,
            text: "Group overflow",
        }),
        new Element(
            "stack",
            {
                x: -20,
                y: 30,
                width: 10,
                height: 10,
                role: "listbox",
                accessibleName: "Overflow listbox",
            },
            [
                new Element("text", {
                    x: 50,
                    width: 100,
                    height: 20,
                    text: "Option overflow",
                    role: "option",
                    selected: true,
                }),
            ],
        ),
    ],
);
const children = [
    heading,
    image,
    label,
    tiny,
    clipped,
    overflowing,
    splitter,
    status,
    choices,
    edit,
    button,
    toggle,
    finish,
];
const root = new Element(
    "stack",
    { width: "fill", height: "fill", background: "#ffffff" },
    children,
);
const window = new Window({
    title: "Nona scene interaction",
    width: 640,
    height: 500,
    onEvent(e) {
        if (e.type === "close") {
            emit("close");
            stop();
            return;
        }
        emit(e.type, { ...e, session: window.inspectSurface().session });
    },
});
for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointerenter",
    "pointerleave",
])
    splitter.on(type, (e) => {
        emit(type, { x: e.x, y: e.y, button: e.button });
        if (type === "pointerdown") dragging = true;
        if (type === "pointermove" && dragging)
            splitter.update({ x: Math.max(0, Math.min(600, e.x)) });
        if (type === "pointerup") dragging = false;
    });
for (const [control, name] of [
    [edit, "entry"],
    [button, "button"],
    [toggle, "toggle"],
    [finish, "finish"],
])
    control.on("focus", () => emit("focus", { name }));
button.on("activate", () => {
    actions++;
    if (actions === 1) {
        status.update({ text: "Launched\n第二行 🐈" });
        option.update({
            selected: false,
            accessibleName: "Local profile inactive",
        });
    } else if (actions === 2) {
        // A later failing native control candidate must preserve the old peers.
        try {
            root.setChildren([
                new Element("text", {
                    text: "Rejected status",
                    role: "status",
                }),
                new Element("button", { text: "Bad", src: "missing.png" }),
            ]);
        } catch {
            emit("rollback");
        }
    } else if (actions === 3) {
        root.setChildren(children.filter((e) => e !== status && e !== choices));
    }
    emit("activate", { actions });
});
function reset() {
    emit("reset-start");
    dragging = false;
    const { x, width } = splitter.properties;
    const reposition = x !== 220 || width !== 16;
    const reattach = !root.children.includes(splitter);
    const priorFrame =
        (reposition || reattach) && process.env.GDK_BACKEND === "wayland"
            ? window.inspectSurface().frame
            : null;
    if (reposition) splitter.update({ x: 220, width: 16 });
    if (reattach) root.setChildren(children);
    emit("reset", { priorFrame });
}
// Physical shortcuts cancel capture, then the driver moves outside and releases.
window.addShortcut(0x31, 4, () => {
    window.hide();
    dragging = false;
    emit("hidden");
    setTimeout(() => {
        window.show();
        emit("shown");
    }, 250);
});
window.addShortcut(0x32, 4, () => {
    emit("detach-start");
    root.setChildren(children.filter((e) => e !== splitter));
    dragging = false;
    emit("detached");
});
window.addShortcut(0x33, 4, () => {
    emit("reopen-start");
    window.close();
    dragging = false;
    window.open();
    emit("reopened");
});
window.addShortcut(0x34, 4, reset);
let clipStep = 0;
window.addShortcut(0x37, 4, () => {
    const scrollY = [39, 40, 0, 30][clipStep++ % 4];
    emit("clip-scroll-start", { scrollY });
    const started = performance.now();
    clipped.update({ scrollY });
    const updateMs = performance.now() - started;
    emit("clip-scroll", { scrollY, updateMs });
});
function stop() {
    clearTimeout(deadline);
    clearInterval(sampling);
    window.dispose();
    emit("disposed", { actions });
}
finish.on("activate", stop);
const deadlineMs = Number(process.env.NONA_GUI_SCENE_DEADLINE_MS || "180000");
const deadline = setTimeout(() => {
    emit("timeout");
    stop();
}, deadlineMs);
let origin = null,
    inspectedSession = 0,
    inspectedScale = 0,
    inspectedFrame = -1;
const sampling = setInterval(() => {
    if (!window.isOpen) return;
    const surface = window.inspectSurface();
    const mapped = surface.mapped && surface.width > 1 && surface.height > 1;
    if (!mapped) origin = null;
    if (
        mapped &&
        (surface.backend === "GdkX11Display" ||
            (surface.complete && surface.presentationTime > 0)) &&
        (origin === null ||
            surface.session !== inspectedSession ||
            surface.scaleFactor !== inspectedScale ||
            surface.frame !== inspectedFrame)
    ) {
        const content = window.inspectControl(edit).content;
        if (content) origin = content.origin;
        inspectedSession = surface.session;
        inspectedScale = surface.scaleFactor;
        inspectedFrame = surface.frame;
    }
    emit("surface", { ...surface, origin });
}, 100);
window.setRoot(root).open();
emit("ready", { deadlineMs });
