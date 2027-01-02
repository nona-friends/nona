// Independent RFC 6455 peer for the native and Node clients. Keep the TCP
// listeners in a child process so synchronous native runs cannot starve them.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const sockets = new Set();
const servers = [];
function counters() {
    return {
        connections: {},
        upgrades: [],
        peak: 0,
        frames: 0,
        closes: 0,
        pauses: 0,
        errors: [],
    };
}
let stats = counters();
// Synchronize cancellation with an actual outstanding upgrade, even if the
// separate HTTP probe reaches the server first.
let stalled = Promise.withResolvers();
let slowSocket;
const httpPeer = http.createServer(async (req, res) => {
    if (req.url.startsWith("/resume/")) {
        const count = Number(req.url.slice("/resume/".length));
        assert.ok(Number.isInteger(count) && count >= 5 && count <= 256);
        slow(slowSocket, count);
        slowSocket = undefined;
        res.setHeader("Connection", "close");
        res.end();
        return;
    }
    assert.equal(req.url, "/pending");
    await stalled.promise;
    stalled = Promise.withResolvers();
    res.setHeader("Connection", "close");
    res.end("pending");
});

function frame(opcode, data, fin = true) {
    const payload = Buffer.from(data);
    assert.ok(payload.length < 65536);
    const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
    header[0] = (fin ? 0x80 : 0) | opcode;
    header[1] = header.length === 2 ? payload.length : 126;
    if (header.length === 4) header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
}

// Check the mask bit, lengths, opcode and actual unmasked bytes. A server
// echo alone could hide symmetric bugs in the client's encoder and decoder.
function readFrames(socket, receive) {
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
        try {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 2) {
                const first = pending[0];
                assert.equal(first & 0xf0, 0x80);
                assert.ok(pending[1] & 0x80, "unmasked client frame");
                const marker = pending[1] & 127;
                const at = marker < 126 ? 2 : marker === 126 ? 4 : 10;
                if (pending.length < at + 4) return;
                const length =
                    at === 2
                        ? marker
                        : at === 4
                          ? pending.readUInt16BE(2)
                          : Number(pending.readBigUInt64BE(2));
                assert.ok(length <= 65536);
                assert.equal(at, length < 126 ? 2 : length < 65536 ? 4 : 10);
                const end = at + 4 + length;
                if (pending.length < end) return;
                const mask = pending.readUInt32BE(at);
                const data = pending.subarray(at + 4, end);
                for (let i = 0; i < length; i++)
                    data[i] ^= pending[at + (i & 3)];
                pending = pending.subarray(end);
                stats.frames++;
                if (first === 0x88) stats.closes++;
                receive(first & 15, data, mask);
            }
        } catch (error) {
            stats.errors.push(String(error));
            socket.destroy();
        }
    });
    socket.on("close", () => {
        if (pending.length) stats.errors.push("truncated client frame");
    });
}

function exchange(socket) {
    const expected = [
        [1, Buffer.from("€")],
        [2, Buffer.from([0, 255, 128])],
        [2, Buffer.from([7, 8, 9])],
        [2, Buffer.from([8, 9])],
        [2, Buffer.from([7, 8])],
        [1, Buffer.from("end")],
        [10, Buffer.from([0, 255])],
        [1, Buffer.from("next")],
        [8, Buffer.from([0x0b, 0xb9, ...Buffer.from("bye€")])],
    ];
    const text = Buffer.from("a€z");
    const masks = new Set();
    let index = 0;
    readFrames(socket, (opcode, data, mask) => {
        masks.add(mask);
        assert.deepEqual([opcode, data], expected[index++]);
        if (index === 6) {
            // Wait for the matching pong inside a split UTF-8 character.
            socket.write(
                Buffer.concat([
                    frame(1, text.subarray(0, 2), false),
                    frame(9, [0, 255]),
                ]),
            );
        } else if (opcode === 10) {
            socket.write(
                Buffer.concat([
                    frame(0, text.subarray(2)),
                    frame(2, [0, 254, 1]),
                ]),
            );
        } else if (index === 8) socket.write(frame(2, [4, 0, 255]));
        else if (opcode === 8) {
            assert.ok(masks.size > 1, "client reused a fixed mask");
            socket.end(frame(8, data));
        }
    });
}

function stream(socket, count) {
    assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 2048);
    let sent = 0;
    const bytes = Buffer.alloc(16384, 0xa5);
    function write() {
        while (!socket.destroyed && sent < count) {
            bytes.writeUInt32BE(sent++);
            if (!socket.write(frame(2, bytes))) {
                socket.once("drain", write);
                return;
            }
        }
    }
    readFrames(socket, (opcode, data) => {
        assert.equal(sent, count);
        assert.deepEqual([opcode, data], [8, Buffer.from([3, 232])]);
        socket.end(frame(8, data));
    });
    write();
}

function slow(socket, count) {
    // Keep throttling even after the initial pause is released.
    let timer;
    function pause() {
        stats.pauses++;
        socket.pause();
        timer = setTimeout(() => socket.resume(), 25);
    }
    pause();
    socket.on("data", pause);
    socket.on("close", () => clearTimeout(timer));
    let received = 0;
    let closing = false;
    readFrames(socket, (opcode, data) => {
        if (received < count) {
            assert.equal(opcode, 2);
            assert.ok(data.equals(Buffer.alloc(65536, ++received)));
            if (received === count) socket.write(frame(1, "drained"));
        } else if (!closing) {
            assert.deepEqual([opcode, data], [8, Buffer.from([3, 232])]);
            // Withhold the peer Close until the client answers our Ping.
            closing = true;
            socket.write(frame(9, [0, 255]));
        } else {
            assert.deepEqual([opcode, data], [10, Buffer.from([0, 255])]);
            socket.end(frame(8, [3, 232]));
        }
    });
}

function upgrade(req, socket, head) {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    stats.upgrades.push(path);
    socket.on("error", () => {});
    socket.on("end", () => socket.end());
    const key = req.headers["sec-websocket-key"];
    assert.equal(head.length, 0);
    assert.equal(req.method, "GET");
    assert.equal(req.headers.upgrade.toLowerCase(), "websocket");
    assert.equal(req.headers["sec-websocket-version"], "13");
    assert.equal(Buffer.from(key, "base64").length, 16);
    if (path === "/stall") {
        stalled.resolve();
        return;
    }
    if (path === "/reject") {
        socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
        return;
    }
    // The negative control is a well-formed accept for a different nonce.
    const nonce = path === "/bad-accept" ? "dGhlIHNhbXBsZSBub25jZQ==" : key;
    const accept = createHash("sha1")
        .update(nonce + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
    const headers = [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Accept: " + accept,
    ];
    if (
        path === "/exchange" ||
        path === "/bad-protocol" ||
        path === "/missing-protocol"
    ) {
        assert.deepEqual(req.headers["sec-websocket-protocol"].split(/,\s*/), [
            "chat",
            "v2",
        ]);
        if (path !== "/missing-protocol")
            headers.push(
                "Sec-WebSocket-Protocol: " +
                    (path === "/bad-protocol" ? "other" : "v2"),
            );
    }
    const response = Buffer.from(headers.join("\r\n") + "\r\n\r\n");
    if (path === "/secure-abrupt") {
        // TLS close_notify follows the upgrade head without a WebSocket Close.
        socket.end(Buffer.concat([response, frame(1, "last")]));
        return;
    }
    if (path === "/exchange") {
        // Place the first message in the same write as the upgrade headers.
        socket.write(Buffer.concat([response, frame(1, "head")]));
        exchange(socket);
        return;
    }
    if (path === "/await-open") {
        // Close without waiting for a reply so a missed message fails promptly.
        readFrames(socket, (opcode, data) => {
            assert.deepEqual([opcode, data], [8, Buffer.from([3, 232])]);
            socket.end();
        });
        socket.write(
            Buffer.concat([
                response,
                frame(2, [0, 254, 1]),
                frame(8, [3, 232]),
            ]),
        );
        return;
    }
    socket.write(response);
    switch (path) {
        case "/bad-accept":
        case "/bad-protocol":
        case "/missing-protocol":
            socket.end();
            break;
        case "/masked":
        case "/utf8":
            readFrames(socket, (opcode, data) => {
                assert.equal(opcode, 8);
                assert.equal(
                    data.readUInt16BE(),
                    path === "/masked" ? 1002 : 1007,
                );
                socket.end();
            });
            socket.write(
                path === "/masked"
                    ? Buffer.from([0x81, 0x81, 1, 2, 3, 4, 64])
                    : frame(1, [0xc3, 0x28]),
            );
            break;
        case "/abrupt":
            socket.end(frame(1, "last"));
            break;
        case "/secure":
            readFrames(socket, (opcode, data) => {
                assert.equal(opcode, 8);
                assert.equal(data.readUInt16BE(), 1000);
                socket.end();
            });
            socket.write(
                Buffer.concat([
                    frame(1, "secure"),
                    frame(8, [3, 232, 111, 107]),
                ]),
            );
            break;
        case "/slow":
            // Wait for a separate HTTP request so the client's masking speed
            // and the kernel send buffer cannot race a fixed resume timer.
            socket.pause();
            slowSocket = socket;
            break;
        case "/overflow":
            readFrames(socket, () => assert.fail("queued Blob reached wire"));
            break;
        case "/stream":
            stream(socket, Number(url.searchParams.get("count")));
            break;
        default:
            assert.fail("unexpected path " + path);
    }
}

async function listen(name, server) {
    servers.push(server);
    server.on("connection", (socket) => {
        sockets.add(socket);
        stats.connections[name] = (stats.connections[name] || 0) + 1;
        stats.peak = Math.max(stats.peak, sockets.size);
        socket.on("close", () => sockets.delete(socket));
    });
    server.on("upgrade", upgrade);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server.address().port;
}
const pem = (name) =>
    readFileSync(new URL("./tls/chain/" + name + ".pem", import.meta.url));
function secure(name, leaf, issuer) {
    return listen(
        name,
        https.createServer({
            key: pem("leaf-key"),
            cert: Buffer.concat([pem(leaf), pem(issuer)]),
        }),
    );
}
const ports = {
    http: await listen("http", httpPeer),
    https: await secure("https", "leaf", "inter"),
    wrong: await secure("wrong", "wrong-host", "inter"),
    untrusted: await secure("untrusted", "untrusted", "untrusted-ca"),
};
process.on("disconnect", () => {
    for (const socket of sockets) socket.destroy();
    for (const server of servers) server.close();
});
process.on("message", () => {
    process.send({ ...stats, active: sockets.size });
    if (!sockets.size) stats = counters();
});
process.send(ports);
