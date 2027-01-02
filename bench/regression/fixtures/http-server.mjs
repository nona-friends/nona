import http from "node:http";

// Materialized twice by the driver; only this switch differs. Both paths send
// a Buffer with identical bytes, status and headers over the same connection mix.
const dynamic = true;
const port = Number(process.env.PORT);
const doc = { generated: "soak", version: 1, items: [], tags: {} };
for (let i = 0; i < 24; i++) {
    doc.items.push({
        id: i,
        name: "item-" + i,
        price: i * 1.25,
        active: i % 3 !== 0,
        sizes: [i, i + 1, i + 2],
        owner: { id: 1000 + i, login: "user" + i },
    });
    doc.tags["tag" + i] = i % 2 === 0;
}
const bytes = Buffer.from(JSON.stringify(doc));
let openSockets = 0,
    errors = 0,
    requests = 0;
const server = http.createServer((req, res) => {
    req.on("error", () => {
        errors++;
    });
    res.on("error", () => {
        errors++;
    });
    if (req.url === "/__stats") {
        res.setHeader("Content-Type", "application/json");
        res.end(
            JSON.stringify({
                token: process.env.NONA_HTTP_TOKEN,
                rss: process.memoryUsage().rss,
                openSockets,
                errors,
                requests,
                activeResources:
                    typeof process.getActiveResourcesInfo === "function"
                        ? process.getActiveResourcesInfo().length
                        : null,
            }),
        );
        return;
    }
    requests++;
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Length", String(bytes.length));
    res.setHeader("Connection", "keep-alive");
    res.setHeader("Date", "Thu, 01 Jan 1970 00:00:00 GMT");
    res.end(dynamic ? Buffer.from(JSON.stringify(doc)) : bytes);
});
server.on("connection", (socket) => {
    openSockets++;
    socket.on("close", () => {
        openSockets--;
    });
    socket.on("error", () => {
        errors++;
    });
});
server.on("clientError", (_error, socket) => {
    errors++;
    socket.destroy();
});
server.listen(port, "127.0.0.1", () => console.log("ready " + port));
