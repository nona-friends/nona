import { capabilities, Element, Window } from "nona:gui";

const window = new Window({
    title: "Native appearance",
    width: 480,
    height: 360,
    stacking: capabilities.sceneStacking ? "scene" : "native",
});
const ink = { fontFamily: "DejaVu Sans", fontSize: 18, color: "#ffffff" };
const action = {
    ...ink,
    fontWeight: 700,
    padding: [4, 12, 4, 12],
    radius: 14,
    borderWidth: 3,
    borderColor: "#ffcc44",
    normal: { background: "#364caa" },
    focus: { background: "#7039a0" },
    hover: { background: "#007885" },
    pressed: { background: "#9b344d" },
    disabled: { background: "#657184" },
};
function control(kind, x, y, options, appearance) {
    const props = { x, y, width: 200, height: 52, ...options };
    if (capabilities.controlAppearance && appearance)
        props.appearance = appearance;
    return new Element(kind, props);
}

const entryStyle = { ...ink, background: "#24334a", padding: 8 };
const translucent = {
    ...entryStyle,
    background: "#ff000080",
    color: "#17243b",
};
const name = control(
    "entry",
    24,
    24,
    { accessibleName: "Name", text: "Ada", width: 424 },
    entryStyle,
);
const save = control("button", 24, 92, { text: "Save" }, action);
const locked = control(
    "button",
    248,
    92,
    { text: "Locked", enabled: false },
    action,
);
const notify = control(
    "toggle",
    24,
    160,
    { text: "Notify" },
    {
        ...ink,
        background: "#394654",
        padding: 6,
        borderWidth: 2,
        borderColor: "#8fb6ed",
        checked: { background: "#146437", borderColor: "#adff72" },
    },
);
const mode = control(
    "dropdown",
    248,
    160,
    {
        accessibleName: "Mode",
        items: [
            { id: "daily", label: "Daily" },
            { id: "weekly", label: "Weekly" },
        ],
        selectedId: "daily",
    },
    {
        ...ink,
        background: "#593853",
        checked: { background: "#a02969" },
        padding: 6,
    },
);
const details = control(
    "button",
    24,
    228,
    { text: "Details" },
    { ...ink, background: "#234f72" },
);
const badge = new Element("drawing", {
    x: 24,
    y: 228,
    width: 48,
    height: 52,
    background: "#eb7734",
    pointerEvents: true,
});
const themed = control("button", 248, 228, {
    text: "Save",
    accessibleName: "Theme preview",
});
const status = new Element("text", {
    x: 24,
    y: 304,
    width: 424,
    height: 32,
    text: "Ctrl+R restores the system Save button",
});

// Ctrl+E switches to the editor examples in the same window.
const password = control(
    "password",
    24,
    24,
    { accessibleName: "Passphrase", width: 424 },
    translucent,
);
const notes = control(
    "textview",
    24,
    92,
    { accessibleName: "Notes", text: "First line\nSecond line", height: 120 },
    translucent,
);
const priorities = control(
    "list",
    248,
    92,
    {
        accessibleName: "Priority",
        height: 120,
        items: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
        ],
        selectedId: "low",
    },
    {
        ...ink,
        minHeight: 32,
        padding: 6,
        background: "#234f72",
        checked: { background: "#146437" },
    },
);
const panel = new Element(
    "column",
    { x: 24, y: 228, width: 100, height: 100, scroll: true },
    [new Element("text", { text: "Scroll", height: 400 })],
);
const cover = new Element("drawing", {
    x: 104,
    y: 278,
    width: 20,
    height: 50,
    background: "#eb7734",
    pointerEvents: true,
});
password.on("input", () => console.log("password edited"));
priorities.on("change", (event) => console.log("priority " + event.selectedId));
panel.on("viewportchange", (event) => {
    if (event.viewport) console.log("scroll " + event.viewport.scrollY);
});
cover.on("pointerdown", () => console.log("cover down"));
cover.on("pointerup", () => console.log("cover up"));

function report(message) {
    status.update({ text: message });
    console.log(message);
}
name.on("input", (event) => console.log("input " + event.text));
notify.on("change", (event) => report("checked " + event.checked));
mode.on("change", (event) => report("mode " + event.selectedId));
save.on("activate", () => {
    if (save.properties.appearance)
        save.update({
            appearance: { ...action, normal: { background: "#087545" } },
        });
    report("saved");
});
locked.on("activate", () => report("locked"));
details.on("activate", () => report("details"));
themed.on("activate", () => report("preview"));
badge.on("pointerup", () => {
    badge.update({ background: "#efb923", pointerEvents: false });
    report("badge");
});
const actions = { name, save, locked, notify, mode, details, themed };
const editors = { password, notes, priorities, themed };
const controls = { ...actions, ...editors };
for (const key of Object.keys(controls)) {
    const element = controls[key];
    element.on("focus", () => console.log("focus " + key));
    element.on("pointerdown", () => console.log("pointer " + key));
}
const main = [name, save, locked, notify, mode, details, badge, themed];
const root = new Element("stack", { background: "#edf1f6" }, main);
let active = actions;
window.setRoot(root).open();
window.addShortcut(101, 4, () => {
    const showEditors = active === actions;
    root.setChildren(
        showEditors
            ? [password, notes, priorities, panel, cover, themed]
            : main,
    );
    active = showEditors ? editors : actions;
    console.log(showEditors ? "editors" : "actions");
});
// F6 changes only the entry appearance, even while editing.
window.addShortcut(65475, 0, () => {
    if (active !== actions || !capabilities.controlAppearance) return;
    const tint =
        name.properties.appearance.background === entryStyle.background;
    name.update({ appearance: tint ? translucent : entryStyle });
    console.log(tint ? "tinted" : "restored");
});
window.addShortcut(114, 4, () => {
    if (capabilities.controlAppearance) save.update({ appearance: null });
    report("reset");
});
// Ctrl+G reports live GTK allocations for comparison with the visible scene.
window.addShortcut(103, 4, () => {
    const measured = {};
    for (const key of Object.keys(active))
        measured[key] = window.inspectControl(active[key]);
    console.log(
        "geometry " +
            JSON.stringify({
                pid: process.pid,
                surface: window.inspectSurface(),
                controls: measured,
            }),
    );
});
console.log("ready");
