// Deterministic ASCII and Unicode data; no random seed or wall clock in responses.
export const events = Array.from({ length: 256 }, (_, id) => ({
    path: "/camera/cam-" + id + "/event",
    active: id % 2 === 0,
    score: id % 10,
    label: "camera café " + id,
}));
export const input = JSON.stringify(events);
export const selected = events.filter((event) => event.active);
export const routes = [
    "static",
    "precomputed",
    "serialize",
    "generic",
    "parse",
    "transform",
    "slice",
    "regexp",
    "url",
    "file",
    "promises",
    "mixed",
    "postgres",
];
export function expected(route) {
    if (route === "static") return '{"ok":true}';
    if (["precomputed", "serialize", "generic"].includes(route))
        return JSON.stringify(events);
    if (route === "parse") return JSON.stringify(selected);
    if (route === "transform")
        return JSON.stringify(
            events.map((event, id) => ({
                id,
                label: event.label,
                score: event.score * 2,
            })),
        );
    if (route === "slice" || route === "regexp")
        return JSON.stringify(events.map((_, id) => "cam-" + id));
    if (route === "url") return '{"camera":"cam-42","limit":10}';
    if (route === "file") return input;
    if (route === "promises") return JSON.stringify([input, input]);
    if (route === "mixed")
        return JSON.stringify(
            selected.map((event, id) => ({
                camera: "cam-" + id * 2,
                score: event.score,
            })),
        );
    if (route === "postgres") return '[{"id":42,"label":"camera café"}]';
    throw new Error("Unknown route " + route);
}
