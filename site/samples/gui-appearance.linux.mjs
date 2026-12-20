import { Element, Window } from "nona:gui";

const button = new Element("button", {
    text: "Save",
    width: 180,
    height: 48,
    appearance: {
        background: "#526ed3",
        color: "#ffffff",
        radius: 12,
        borderWidth: 0,
        fontSize: 18,
        fontWeight: 700,
    },
});
const status = new Element("text", { text: "Ready", height: 40 });
button.on("activate", () => {
    button.update({
        appearance: { background: "#008800", color: "#ffffff", radius: 8 },
    });
    status.update({ text: "Saved" });
    console.log("Saved");
});
new Window({ title: "Native appearance", width: 300, height: 180 })
    .setRoot(new Element("column", { padding: 20, gap: 12 }, [button, status]))
    .open();
console.log("ready");
