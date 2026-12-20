import http from "node:http";
import { readFile } from "node:fs/promises";
import { events, input } from "./application-fixture.mjs";
let maxDelay = 0;
let previous = Date.now();
setInterval(() => {
    const now = Date.now();
    maxDelay = Math.max(maxDelay, Math.max(0, now - previous - 20));
    previous = now;
}, 20);
const file = process.env.APP_FILE;
const server = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
        const route = req.url.split("?")[0];
        if (route === "/metrics") {
            res.end(
                JSON.stringify({
                    eventLoopMaxMs: Math.max(
                        maxDelay,
                        Math.max(0, Date.now() - previous - 20),
                    ),
                }),
            );
            previous = Date.now();
            maxDelay = 0;
        } else if (route === "/static") res.end('{"ok":true}');
        else if (route === "/precomputed") res.end(input);
        // Keep the call shapes distinct: only this one uses Nona's endJson lowering.
        else if (route === "/serialize") res.end(JSON.stringify(events));
        else if (route === "/generic") {
            const serialized = JSON.stringify(events);
            res.end(serialized);
        } else if (route === "/parse")
            res.end(
                JSON.stringify(
                    JSON.parse(input).filter((event) => event.active),
                ),
            );
        else if (route === "/transform")
            res.end(
                JSON.stringify(
                    events.map((event, id) => ({
                        id,
                        label: event.label,
                        score: event.score * 2,
                    })),
                ),
            );
        else if (route === "/slice")
            res.end(
                JSON.stringify(events.map((event) => event.path.slice(8, -6))),
            );
        else if (route === "/regexp")
            res.end(
                JSON.stringify(
                    events.map(
                        (event) =>
                            /^\/camera\/([^/]+)\/event$/.exec(event.path)[1],
                    ),
                ),
            );
        else if (route === "/url") {
            const url = new URL(req.url, "http://localhost");
            res.end(
                JSON.stringify({
                    camera: url.searchParams.get("camera"),
                    limit: Number(url.searchParams.get("limit")),
                }),
            );
        } else if (route === "/file") res.end(await readFile(file, "utf8"));
        else if (route === "/promises")
            res.end(
                JSON.stringify(
                    await Promise.all([
                        readFile(file, "utf8"),
                        readFile(file, "utf8"),
                    ]),
                ),
            );
        else if (route === "/mixed") {
            const parsed = JSON.parse(await readFile(file, "utf8"));
            res.end(
                JSON.stringify(
                    parsed
                        .filter((event) => event.active)
                        .map((event) => ({
                            camera: /^\/camera\/([^/]+)\/event$/.exec(
                                event.path,
                            )[1],
                            score: event.score,
                        })),
                ),
            );
        } else {
            res.statusCode = 404;
            res.end("{}");
        }
    } catch (error) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: String(error) }));
    }
});
server.listen(Number(process.env.PORT), "127.0.0.1", () =>
    console.log("READY"),
);
