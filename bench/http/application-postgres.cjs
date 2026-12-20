// Use the repository's pinned public pg fixture, not a runtime-specific driver.
const http = require("node:http");
const { Pool } = require("../../tests/fixtures/postgres/node_modules/pg");
const { config } = require("../../tests/fixtures/postgres/config.cjs");
const pool = new Pool({ ...config("127.0.0.1"), max: 4 });
let maxDelay = 0;
let previous = Date.now();
setInterval(() => {
    const now = Date.now();
    maxDelay = Math.max(maxDelay, Math.max(0, now - previous - 20));
    previous = now;
}, 20);
http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
        if (req.url === "/metrics") {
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
            return;
        }
        const result = await pool.query(
            "SELECT 42::int AS id, 'camera café'::text AS label",
        );
        res.end(JSON.stringify(result.rows));
    } catch (error) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: String(error) }));
    }
}).listen(Number(process.env.PORT), "127.0.0.1", () => console.log("READY"));
