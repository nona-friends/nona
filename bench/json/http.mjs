import http from "node:http";
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
import { makeFixture } from "./fixtures.mjs";
import { count, phase, spec, verify } from "./operations.mjs";

const { value } = makeFixture(spec);
const times = [];
const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    // Time the server-side call through return from end(), excluding the
    // client, network round trip and body verification. Keep the exact
    // intrinsic call site distinct from the materialized UTF-16 control.
    if (phase === "http-end") {
        const start = performance.now();
        res.end(JSON.stringify(value));
        times.push(performance.now() - start);
    } else {
        const start = performance.now();
        const text = JSON.stringify(value);
        res.end(Buffer.from(text, "utf8"));
        times.push(performance.now() - start);
    }
});

server.listen(0, "127.0.0.1", async () => {
    const port = server.address().port;
    const expected = Number(process.env.JSON_BYTES);
    for (let i = 0; i < count; i++) {
        await new Promise((resolve) => {
            http.get({ host: "127.0.0.1", port, path: "/" }, (res) => {
                const chunks = [];
                let size = 0;
                res.on("data", (chunk) => {
                    size += chunk.length;
                    if (verify) chunks.push(chunk);
                });
                res.on("end", () => {
                    const length = res.headers["content-length"];
                    if (
                        res.statusCode !== 200 ||
                        size !== expected ||
                        (length !== undefined && Number(length) !== size)
                    )
                        throw new Error("Incomplete HTTP response");
                    if (verify)
                        writeFileSync("output.json", Buffer.concat(chunks));
                    resolve();
                });
            });
        });
    }
    server.close(() => console.log(verify ? "verified" : times.join(",")));
});
