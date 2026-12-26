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

const name = control(
    "entry",
    24,
    24,
    { accessibleName: "Name", text: "Ada", width: 424 },
    { ...ink, background: "#24334a", padding: 8 },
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
const controls = { name, save, locked, notify, mode, details, themed };
for (const key of Object.keys(controls)) {
    const element = controls[key];
    element.on("focus", () => console.log("focus " + key));
    element.on("pointerdown", () => console.log("pointer " + key));
}
window
    .setRoot(
        new Element("stack", { background: "#edf1f6" }, [
            name,
            save,
            locked,
            notify,
            mode,
            details,
            badge,
            themed,
        ]),
    )
    .open();
window.addShortcut(114, 4, () => {
    if (capabilities.controlAppearance) save.update({ appearance: null });
    report("reset");
});
// Ctrl+G reports live GTK allocations for comparison with the visible scene.
window.addShortcut(103, 4, () => {
    const measured = {};
    for (const key of Object.keys(controls))
        measured[key] = window.inspectControl(controls[key]);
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
