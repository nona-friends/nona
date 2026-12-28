import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { createContext, runInContext } from "node:vm";
import {
    modulesWebsocket,
    modulesWebsocketWire,
    runtimeBuffer,
    runtimeEncoding,
    runtimeEvents,
    runtimeUrl,
} from "../src/lib/sources.generated.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const bytes = (hex: string) => Buffer.from(hex, "hex");

function delayedRead() {
    let resolve!: (buffer: ArrayBuffer) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<ArrayBuffer>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

class Socket extends EventEmitter {
    destroyed = false;
    destroys = 0;
    ends = 0;
    bytesWritten = 0;
    writableLength = 0;
    paused = false;
    writable = true;
    synchronous = false;
    throwOnWrite = false;
    frames: [number, string][] = [];
    callbacks: ((error?: Error) => void)[] = [];
    pause() {
        this.paused = true;
    }
    resume() {
        this.paused = false;
    }
    write(input: Uint8Array, callback: (error?: Error) => void) {
        if (this.throwOnWrite) throw new Error("write failed");
        // Independently unmask the wire output, including the extended length.
        const data = Buffer.from(input);
        const marker = data[1]! & 127;
        const header = marker < 126 ? 2 : marker === 126 ? 4 : 10;
        const size =
            marker < 126
                ? marker
                : marker === 126
                  ? data.readUInt16BE(2)
                  : Number(data.readBigUInt64BE(2));
        assert.equal(data[1]! & 128, 128);
        assert.equal(data.length, header + 4 + size);
        const payload = data.subarray(header + 4);
        for (let i = 0; i < size; i++)
            payload[i] = payload[i]! ^ data[header + (i % 4)]!;
        this.frames.push([data[0]!, payload.toString("hex")]);
        this.writableLength += data.length;
        if (this.writable) this.flush();
        this.callbacks.push(callback);
        if (this.synchronous) callback();
        return this.writable;
    }
    flush(size = this.writableLength) {
        this.writableLength -= size;
        this.bytesWritten += size;
    }
    data(hex: string) {
        this.emit("data", bytes(hex));
    }
    end() {
        this.ends++;
    }
    destroy() {
        this.destroys++;
        this.destroyed = true;
        this.emit("close");
    }
}

type Options = {
    method: string;
    headers: Record<string, string>;
    agent: boolean;
};
class Request extends EventEmitter {
    secure: boolean;
    url: string;
    options: Options;
    ended = false;
    destroyed = false;
    destroys = 0;
    constructor(secure: boolean, url: string, options: Options) {
        super();
        this.secure = secure;
        this.url = url;
        this.options = options;
    }
    end() {
        this.ended = true;
    }
    destroy() {
        this.destroys++;
        this.destroyed = true;
        this.emit("error", new Error("request cancelled"));
        this.emit("close");
    }
    response(protocol?: string) {
        const key = this.options.headers["Sec-WebSocket-Key"]!;
        const accept = createHash("sha1")
            .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
            .digest("base64");
        const rawHeaders = [
            "Upgrade",
            "WebSocket",
            "cOnNeCtIoN",
            " Upgrade\t",
            "Sec-WebSocket-Accept",
            accept,
        ];
        if (protocol !== undefined)
            rawHeaders.push("Sec-WebSocket-Protocol", protocol);
        return {
            statusCode: 101,
            httpVersion: "1.1",
            rawHeaders,
            // Deliberately leave the merged view valid in all negative tests.
            headers: {
                connection: "Upgrade",
                upgrade: "websocket",
                "sec-websocket-accept": accept,
            },
        };
    }
    async upgrade(
        response = this.response(),
        head = "",
        socket = new Socket(),
    ) {
        this.emit("upgrade", response, socket, bytes(head));
        this.destroyed = true;
        this.emit("close");
        await tick();
        return socket;
    }
}

// Execute the generated provider, codec and Nona's web primitives in one
// realm. Script only the request, socket and timer boundaries.
function boundary() {
    const requests: Request[] = [];
    const timers = new Map<number, () => void>();
    let next = 0;
    let throwOnRequest = false;
    const transport = (secure: boolean) => ({
        request(url: string, options: Options) {
            if (throwOnRequest) throw new Error("request failed");
            const request = new Request(secure, url, options);
            requests.push(request);
            return request;
        },
    });
    const context = createContext({
        __nonaRegexpVm: {},
        performance,
        queueMicrotask,
        setImmediate,
        createHash,
        randomBytes,
        http: transport(false),
        https: transport(true),
        setTimeout(callback: () => void, ms: number) {
            assert.equal(ms, 30_000);
            timers.set(++next, callback);
            return next;
        },
        clearTimeout(id: number) {
            timers.delete(id);
        },
    });
    const strip = (text: string) =>
        text
            .replace(/^import[\s\S]*?;\r?\n/gm, "")
            .replace(/\bexport default /g, "const provider = ")
            .replace(/\bexport /g, "");
    runInContext(
        runtimeEvents + runtimeEncoding + runtimeUrl + runtimeBuffer,
        context,
    );
    const api = runInContext(
        "const wire = (() => {" +
            strip(modulesWebsocketWire) +
            "return {createKey,verifyAccept,closePayload,encodeFrame,FrameParser,MAX_MESSAGE_BYTES};})();\n" +
            strip(modulesWebsocket) +
            "\n({ WebSocket: provider, EventTarget, Event, Blob, Buffer, DataView, ArrayBuffer, wire })",
        context,
    ) as {
        WebSocket: typeof WebSocket;
        EventTarget: typeof EventTarget;
        Event: typeof Event;
        Blob: typeof Blob;
        Buffer: typeof Buffer;
        DataView: typeof DataView;
        ArrayBuffer: typeof ArrayBuffer;
        wire: { MAX_MESSAGE_BYTES: number };
    };
    return {
        ...api,
        requests,
        timers,
        timer() {
            assert.equal(timers.size, 1);
            return [...timers.values()][0]!;
        },
        failRequest() {
            throwOnRequest = true;
        },
        start(protocols?: string | string[], url = "ws://local/") {
            const ws = new api.WebSocket(url, protocols);
            const events: unknown[] = [];
            ws.addEventListener("open", () =>
                events.push(["open", ws.readyState]),
            );
            ws.addEventListener("error", (event) => {
                const e = event as ErrorEvent;
                events.push([
                    e.type,
                    ws.readyState,
                    e.constructor.name,
                    e.error.name,
                    e.message,
                    e.filename,
                    e.lineno,
                    e.colno,
                ]);
            });
            ws.addEventListener("close", (e) =>
                events.push([
                    e.type,
                    ws.readyState,
                    e.constructor.name,
                    e.code,
                    e.reason,
                    e.wasClean,
                ]),
            );
            return { ws, events, request: requests.at(-1)! };
        },
    };
}

const opened = ["open", 1];
const failed = [
    ["error", 3, "ErrorEvent", "TypeError", "", "", 0, 0],
    ["close", 3, "CloseEvent", 1006, "", false],
];
const closed = (code = 1000, reason = "") => [
    "close",
    3,
    "CloseEvent",
    code,
    reason,
    true,
];
function released(socket: Socket, b: ReturnType<typeof boundary>) {
    assert.equal(b.timers.size, 0);
    assert.equal(socket.destroys, 1);
    for (const key of ["data", "drain", "end", "close"])
        assert.equal(socket.listenerCount(key), 0, key);
    socket.emit("error", new Error("late socket error"));
    socket.emit("close");
    assert.equal(socket.destroys, 1);
}

test("WebSocket validation matches Node 26 before any HTTP work", () => {
    const b = boundary();
    for (const args of [
        [],
        ["relative"],
        ["ftp://local"],
        ["ws://"],
        ["ws://local:99999"],
        ["ws://local/#"],
        ["wss://local/#fragment"],
        [Symbol()],
        ...[
            "",
            ["one", "One"],
            ["a", "a"],
            "a b",
            "a,b",
            "a\n",
            "é",
            "()",
            Symbol(),
            { [Symbol.iterator]: 1, toString: () => "chat" },
            { protocols: { [Symbol.iterator]: null, toString: () => "chat" } },
        ].map((protocol) => ["ws://local/", protocol]),
    ]) {
        const error = (ctor: typeof WebSocket) => {
            try {
                Reflect.construct(ctor, args);
            } catch (e: any) {
                return [e.name, e.code];
            }
            assert.fail("accepted invalid URL or protocol");
        };
        assert.deepEqual(error(b.WebSocket), error(WebSocket));
    }
    assert.equal(b.requests.length, 0);
    assert.equal(b.timers.size, 0);
});

test("WebSocket rejects restricted ports before dispatch like Node 26", async () => {
    const b = boundary();
    for (const url of [
        "ws://localhost:25/",
        "wss://localhost:22/",
        "http://localhost:00025/",
        "https://localhost:10080/",
        "ws://localhost:6667/",
        "ws://localhost:26/",
        "wss://localhost:8443/",
        "ws://localhost:80/",
        "wss://localhost:443/",
    ]) {
        // Stop permitted upgrades at Node's dispatcher, before any socket opens.
        let dispatched = false;
        const dispatcher = {
            dispatch() {
                dispatched = true;
                throw new Error("stop before connecting");
            },
        };
        const oracle = Reflect.construct(WebSocket, [url, { dispatcher }]);
        const before = b.requests.length;
        const { ws, events, request } = b.start(undefined, url);
        assert.equal(ws.readyState, ws.CONNECTING, url);
        assert.deepEqual(events, [], url);
        await tick();
        assert.equal(oracle.readyState, oracle.CLOSED, url);
        assert.equal(b.requests.length - before, Number(dispatched), url);
        if (dispatched) {
            assert.deepEqual(events, [], url);
            assert.equal(request.secure, url.startsWith("wss:"), url);
            ws.close();
        } else {
            assert.deepEqual(events, failed, url);
            assert.equal(ws.readyState, ws.CLOSED, url);
        }
        assert.equal(b.timers.size, 0, url);
    }
});

test("WebSocket query-only URLs include the root path in the public URL and upgrade", () => {
    const b = boundary();
    for (const scheme of ["ws", "wss"]) {
        const input = scheme + "://localhost?token=abc";
        const { ws, request } = b.start(undefined, input);
        assert.equal(ws.url, new URL(input).href);
        assert.equal(request.url, new URL(input.replace("ws", "http")).href);
        ws.close();
    }
});

test("protocol iteration reads and calls the iterator method once with its receiver", () => {
    const b = boundary();
    for (const options of [false, true]) {
        let reads = 0,
            calls = 0;
        const iterable = {
            get [Symbol.iterator]() {
                assert.equal(++reads, 1);
                return function (this: unknown) {
                    assert.equal(this, iterable);
                    assert.equal(++calls, 1);
                    return ["chat", "v2"].values();
                };
            },
        };
        const ws = Reflect.construct(b.WebSocket, [
            "ws://local",
            options ? { protocols: iterable } : iterable,
        ]);
        assert.equal(reads, 1);
        assert.equal(calls, 1);
        assert.equal(
            b.requests.at(-1)!.options.headers["Sec-WebSocket-Protocol"],
            "chat, v2",
        );
        ws.close();
    }
    assert.equal(b.timers.size, 0);
});

test("protocol sequences are converted once and cannot change after the request", async () => {
    const b = boundary();
    for (const input of [new Set(["chat", 2]), { protocols: ["chat", 2] }]) {
        const ws = Reflect.construct(b.WebSocket, ["ws://local", input]);
        const request = b.requests.at(-1)!;
        assert.equal(
            request.options.headers["Sec-WebSocket-Protocol"],
            "chat, 2",
        );
        if (input instanceof Set) input.clear();
        else input.protocols.length = 0;
        const socket = await request.upgrade(request.response("2"));
        assert.equal(ws.protocol, "2");
        socket.emit("close");
        released(socket, b);
    }
});

test("WebSocket state constants, attributes, DOM exceptions and TLS request options", async () => {
    const b = boundary();
    const { ws, request, events } = b.start(
        ["chat", "v2"],
        "HTTPS://a:b@LOCAL:443/x/../y?q=a b",
    );
    assert.ok(ws instanceof b.EventTarget);
    assert.equal(Object.prototype.toString.call(ws), "[object WebSocket]");
    for (const name of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"] as const) {
        assert.deepEqual(
            Object.getOwnPropertyDescriptor(b.WebSocket, name),
            Object.getOwnPropertyDescriptor(WebSocket, name),
        );
        assert.equal(ws[name], WebSocket[name]);
    }
    assert.equal(ws.readyState, ws.CONNECTING);
    assert.equal(ws.url, "wss://a:b@local/y?q=a%20b");
    assert.equal(ws.protocol, "");
    assert.equal(ws.extensions, "");
    assert.equal(ws.bufferedAmount, 0);
    assert.equal(ws.binaryType, "blob");
    ws.binaryType = "arraybuffer";
    Reflect.set(ws, "binaryType", "unsupported");
    assert.equal(ws.binaryType, "blob");
    assert.equal(ws.onopen, null);
    assert.equal(ws.onmessage, null);
    assert.equal(ws.onerror, null);
    assert.equal(ws.onclose, null);
    assert.throws(() => ws.send("early"), {
        name: "InvalidStateError",
        code: 11,
    });
    assert.throws(() => Reflect.apply(ws.send, ws, []), { name: "TypeError" });
    for (const code of [0, 999, 1001, 1005, 2999, 5000, NaN, 66536])
        assert.throws(() => ws.close(code), {
            name: "InvalidAccessError",
            code: 15,
        });
    assert.throws(() => ws.close(1000, "€".repeat(42)), {
        name: "SyntaxError",
        code: 12,
    });
    assert.equal(request.secure, true);
    assert.equal(request.url, "https://local/y?q=a%20b");
    assert.equal(request.ended, true);
    assert.deepEqual(Object.keys(request.options).sort(), [
        "agent",
        "headers",
        "method",
    ]);
    assert.equal(request.options.agent, false);
    assert.equal(request.options.method, "GET");
    const key = request.options.headers["Sec-WebSocket-Key"]!;
    assert.equal(Buffer.from(key, "base64").length, 16);
    assert.deepEqual(
        { ...request.options.headers },
        {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": key,
            "Sec-WebSocket-Protocol": "chat, v2",
        },
    );
    const expiredSetup = b.timer();
    ws.onopen = () => events.push("replaced");
    ws.addEventListener("open", () => events.push("listener"), { once: true });
    ws.onopen = function (event) {
        events.push([
            this === ws,
            event.target === ws,
            event.currentTarget === ws,
            event instanceof b.Event,
            this.protocol,
        ]);
    };
    const socket = await request.upgrade(request.response("v2"));
    expiredSetup();
    request.emit("error", new Error("late request error"));
    assert.deepEqual(events, [
        opened,
        "listener",
        [true, true, true, true, "v2"],
    ]);
    assert.equal(b.timers.size, 0);
    assert.equal(request.destroys, 0);
    assert.equal(request.listenerCount("close"), 0);
    assert.equal(socket.paused, false);
    ws.onopen = null;
    ws.dispatchEvent(new b.Event("open"));
    assert.equal(events.length, 4);
    socket.emit("end");
    released(socket, b);
});

test("reads stay paused through open microtasks and never resume a failed socket", async () => {
    const b = boundary();
    for (const head of ["", "810141", "8180"]) {
        const { ws, events, request } = b.start();
        const socket = new Socket();
        ws.onmessage = () => events.push("unexpected");
        const upgrade = request.upgrade(undefined, head, socket);
        await Promise.resolve();
        assert.deepEqual(events, [opened]);
        assert.equal(socket.paused, true);
        if (head !== "8180") socket.emit("error", new Error("disconnected"));
        await upgrade;
        assert.equal(socket.paused, true);
        assert.deepEqual(events, [opened, ...failed]);
        released(socket, b);
    }
});

test("head follows open once, fragmented messages, origin, binaryType and peer close", async () => {
    const b = boundary();
    const { ws, events, request } = b.start("chat", "http://LOCAL:8080/p?q");
    assert.equal(request.secure, false);
    assert.equal(request.url, "http://local:8080/p?q");
    const data: any[] = [];
    ws.onmessage = function (event) {
        data.push(event.data);
        events.push([
            event.constructor.name,
            this === ws,
            event.target === ws,
            event.origin,
            event.source,
            event.lastEventId,
            event.ports.length,
        ]);
        if (data.length === 2) this.binaryType = "arraybuffer";
    };
    const socket = await request.upgrade(
        request.response("chat"),
        "810141820200ff0101e2",
    );
    assert.deepEqual(data.slice(0, 1), ["A"]);
    assert.ok(data[1] instanceof b.Blob);
    assert.equal(data[1].type, "");
    assert.deepEqual(Buffer.from(await data[1].arrayBuffer()), bytes("00ff"));
    socket.data("8901ff800282ac8201428a00880503e8627965810143");
    assert.equal(data[2], "€");
    assert.ok(data[3] instanceof b.ArrayBuffer);
    assert.deepEqual(Buffer.from(data[3]), bytes("42"));
    assert.equal(data.length, 4);
    const message = [
        "MessageEvent",
        true,
        true,
        "ws://local:8080",
        null,
        "",
        0,
    ];
    assert.deepEqual(events, [opened, message, message, message, message]);
    assert.equal(ws.readyState, ws.CLOSING);
    assert.deepEqual(socket.frames, [
        [138, "ff"],
        [136, "03e8"],
    ]);
    assert.equal(ws.bufferedAmount, 0);
    socket.callbacks[1]!();
    assert.equal(socket.ends, 0);
    socket.callbacks[0]!();
    assert.equal(socket.ends, 1);
    socket.emit("close", false);
    released(socket, b);
    assert.deepEqual(events.at(-1), closed(1000, "bye"));
    assert.equal(ws.readyState, ws.CLOSED);
});

test("rejects malformed, ambiguous or unsolicited upgrade fields using raw headers", async () => {
    const b = boundary();
    type Reply = ReturnType<Request["response"]>;
    const invalid: ((res: Reply) => void)[] = [
        (res) => (res.statusCode = 200),
        (res) => (res.httpVersion = "1.0"),
        (res) => (res.rawHeaders[1] = "h2c"),
        (res) => (res.rawHeaders[3] = "not-upgrade"),
        (res) => (res.rawHeaders[3] = "Upgrade, close"),
        (res) => (res.rawHeaders[5] = "wrong"),
        (res) => (res.rawHeaders[5] += "\r"),
        (res) => (res.rawHeaders[7] = "Chat"),
        (res) => (res.rawHeaders[7] = "chat, v2"),
        (res) => (res.rawHeaders[7] = ""),
        (res) => res.rawHeaders.push("sec-websocket-extensions", ""),
        (res) =>
            res.rawHeaders.push(
                "Sec-WebSocket-Extensions",
                "permessage-deflate",
            ),
        (res) => res.rawHeaders.push("Content-Length", "0"),
        (res) => res.rawHeaders.push("Transfer-Encoding", "chunked"),
        (res) => res.rawHeaders.pop(),
    ];
    for (const index of [0, 2, 4, 6]) {
        invalid.push((res) => res.rawHeaders.splice(index, 2));
        invalid.push((res) =>
            res.rawHeaders.push(
                res.rawHeaders[index]!.toLowerCase(),
                res.rawHeaders[index + 1]!,
            ),
        );
    }
    for (const mutate of invalid) {
        const { request, events } = b.start(["chat", "v2"]);
        const res = request.response("chat");
        mutate(res);
        const socket = await request.upgrade(res, "810141");
        released(socket, b);
        assert.deepEqual(events, failed, JSON.stringify(res.rawHeaders));
        assert.equal(request.destroys, 0);
    }
    const { request, events } = b.start();
    released(await request.upgrade(request.response("unsolicited")), b);
    assert.deepEqual(events, failed);
});

test("setup cancellation, failure and timeout release the request and dispose late upgrades", async () => {
    const b = boundary();
    for (const cause of [
        "cancel",
        "request close",
        "deadline",
        "timeout",
        "TLS",
        "response",
    ]) {
        const { ws, request, events } = b.start(undefined, "wss://local/");
        const expire = b.timer();
        if (cause === "cancel") ws.close(3000, "cancelled");
        if (cause === "request close") request.emit("close");
        if (cause === "deadline") expire();
        if (cause === "timeout") request.emit("timeout");
        if (cause === "TLS")
            request.emit("error", new Error("untrusted certificate"));
        if (cause === "response") {
            const response = Object.assign(new Socket(), { statusCode: 302 });
            request.emit("response", response);
            assert.equal(response.destroys, 1);
            response.emit("error", new Error("response aborted"));
        }
        assert.deepEqual(events, failed, cause);
        assert.equal(
            ws.readyState,
            cause === "cancel" ? ws.CLOSING : ws.CLOSED,
        );
        assert.equal(request.destroys, 1);
        assert.equal(b.timers.size, 0);
        assert.equal(request.listenerCount("timeout"), 0);
        assert.equal(request.listenerCount("close"), 0);
        ws.close();
        ws.send("ignored");
        expire();
        request.emit("error", new Error("late failure"));
        const socket = await request.upgrade(undefined, "810141");
        released(socket, b);
        assert.equal(request.destroys, 1);
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, failed);
    }
    const previous = b.requests.length;
    const zero = b.start(undefined, "ws://local:0/");
    assert.equal(zero.ws.readyState, zero.ws.CONNECTING);
    await tick();
    assert.deepEqual(zero.events, failed);
    assert.equal(b.requests.length, previous);
    b.failRequest();
    const { ws, events } = b.start();
    assert.equal(ws.readyState, ws.CONNECTING);
    await tick();
    assert.deepEqual(events, failed);
    assert.equal(b.timers.size, 0);
});

test("setup cancellation disposes a dedicated socket even if its lookup error is pending", () => {
    const b = boundary();
    for (const lookupFailed of [false, true]) {
        const { ws, request, events } = b.start(undefined, "wss://local/");
        const offer = new Socket();
        Object.assign(request, { _offeredSocket: offer });
        if (lookupFailed) offer.destroy();
        ws.close();
        released(offer, b);
        assert.equal(request.destroys, 1);
        assert.deepEqual(events, failed);
    }
});

test("close during a deferred request failure cannot dispatch twice", async () => {
    const b = boundary();
    b.failRequest();
    const { ws, events } = b.start();
    ws.onerror = () => ws.close();
    ws.close();
    // In Node 26.9.0 error and close see CLOSED before close() returns.
    assert.deepEqual(events, failed);
    assert.equal(ws.readyState, ws.CLOSING);
    await tick();
    assert.deepEqual(events, failed);
    assert.equal(b.timers.size, 0);
});

test("ordered Blob, view, ArrayBuffer and text sends keep byte snapshots and drain before local close", async () => {
    const b = boundary();
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    const read = delayedRead();
    const blob = new b.Blob(["ab"]);
    blob.arrayBuffer = () => read.promise;
    const buffer = b.Buffer.from([0, 1, 2, 3, 4]);
    ws.send(blob);
    ws.send(new b.DataView(buffer.buffer, 1, 3));
    ws.send(buffer.subarray(2, 4));
    ws.send(buffer.buffer);
    ws.send("€");
    buffer.fill(255);
    assert.equal(ws.bufferedAmount, 15);
    ws.close(3001, "ok");
    ws.close(3002);
    ws.send("ignored");
    assert.equal(ws.readyState, ws.CLOSING);
    assert.equal(socket.frames.length, 0);
    read.resolve(b.Buffer.from("ab").buffer);
    await tick();
    assert.deepEqual(socket.frames, [
        [130, "6162"],
        [130, "010203"],
        [130, "0203"],
        [130, "0001020304"],
        [129, "e282ac"],
        [136, "0bb96f6b"],
    ]);
    assert.equal(ws.bufferedAmount, 15);
    socket.callbacks[3]!();
    socket.callbacks[3]!();
    assert.equal(ws.bufferedAmount, 10);
    socket.callbacks[4]!();
    socket.callbacks[0]!();
    assert.equal(ws.bufferedAmount, 5);
    socket.data("81014188050bba627965");
    socket.callbacks[5]!();
    assert.equal(socket.ends, 0);
    socket.callbacks[2]!();
    socket.callbacks[1]!();
    assert.equal(socket.ends, 1);
    assert.equal(ws.bufferedAmount, 0);
    socket.emit("end");
    socket.emit("close");
    released(socket, b);
    assert.deepEqual(events, [opened, closed(3002, "bye")]);
    ws.send("ignored");
    assert.equal(ws.bufferedAmount, 0);
    assert.throws(() => ws.close(2000), { name: "InvalidAccessError" });
});

test("backpressure gates data on drain independently of callbacks and coalesces blocked pongs", async () => {
    const b = boundary();
    for (const first of ["callback", "drain"]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.writable = false;
        ws.send("€");
        const stale = b.timer();
        ws.send("b");
        socket.data("8901418901428a00");
        assert.deepEqual(socket.frames, [[129, "e282ac"]]);
        assert.equal(ws.bufferedAmount, 4);
        if (first === "callback") {
            socket.callbacks[0]!();
            assert.equal(ws.bufferedAmount, 1);
            assert.equal(socket.frames.length, 1);
        }
        socket.writable = true;
        socket.emit("drain");
        stale();
        assert.deepEqual(socket.frames, [
            [129, "e282ac"],
            [138, "42"],
            [129, "62"],
        ]);
        assert.equal(ws.bufferedAmount, first === "callback" ? 1 : 4);
        socket.callbacks[1]!();
        socket.callbacks[2]!();
        if (first === "drain") socket.callbacks[0]!();
        assert.equal(ws.bufferedAmount, 0);
        assert.equal(b.timers.size, 0);
        ws.close();
        socket.callbacks[3]!();
        assert.equal(socket.ends, 0);
        socket.data("8800");
        assert.deepEqual(socket.frames.at(-1), [136, ""]);
        assert.equal(socket.ends, 1);
        socket.emit("close");
        released(socket, b);
        assert.deepEqual(events, [opened, closed(1005)]);
    }
});

const pingBurst = "890141" + "8900".repeat(1022) + "890142";

test("a full send queue behind a Blob allows one outstanding Pong and coalesces later Pings", async () => {
    const b = boundary();
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    const read = delayedRead();
    const blob = new b.Blob(["x"]);
    blob.arrayBuffer = () => read.promise;
    ws.send(blob);
    for (let i = 1; i < 1024; i++) ws.send("");
    socket.data(pingBurst);
    assert.equal(socket.frames.length, 1);
    assert.deepEqual(socket.frames[0], [138, "41"]);
    assert.equal(ws.bufferedAmount, 1);

    // The pending Pong must not hold up data on a writable socket.
    read.resolve(b.Buffer.from("x").buffer);
    await tick();
    assert.equal(socket.frames.length, 1025);
    assert.deepEqual(socket.frames[1], [130, "78"]);
    socket.callbacks[0]!();
    assert.equal(socket.frames.length, 1026);
    assert.deepEqual(socket.frames.at(-1), [138, "42"]);
    assert.equal(ws.bufferedAmount, 1);
    for (const callback of socket.callbacks.slice(1)) callback();
    assert.equal(ws.bufferedAmount, 0);
    assert.equal(b.timers.size, 0);
    socket.data("880203e8");
    socket.callbacks.at(-1)!();
    socket.emit("close");
    released(socket, b);
    assert.deepEqual(events, [opened, closed()]);
});

test("a burst of Pings cannot consume the first application send from onmessage", async () => {
    const b = boundary();
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    ws.onmessage = (event) => {
        events.push(["message", ws.bufferedAmount]);
        ws.send(event.data);
    };
    socket.data(pingBurst + "810178");
    assert.equal(ws.readyState, ws.OPEN);
    assert.equal(ws.bufferedAmount, 1);
    assert.deepEqual(socket.frames, [
        [138, "41"],
        [129, "78"],
    ]);
    // A peer Close discards the unsent Pong but awaits the submitted one.
    socket.data("880203e8");
    socket.callbacks[1]!();
    socket.callbacks[2]!();
    assert.equal(socket.ends, 0);
    socket.callbacks[0]!();
    assert.equal(socket.ends, 1);
    assert.equal(socket.frames.length, 3);
    socket.emit("close");
    released(socket, b);
    assert.deepEqual(events, [opened, ["message", 0], closed()]);
});

test("a local Close still permits masked Pongs until the peer closes", async () => {
    const b = boundary();
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    socket.writable = false;
    ws.close(1000);
    socket.callbacks[0]!();
    const deadline = b.timer();
    ws.send("ignored");
    socket.data("890141890200ff");
    assert.deepEqual(socket.frames, [[136, "03e8"]]);
    socket.writable = true;
    socket.emit("drain");
    assert.deepEqual(socket.frames, [
        [136, "03e8"],
        [138, "00ff"],
    ]);
    assert.equal(ws.bufferedAmount, 0);
    assert.equal(b.timer(), deadline);
    socket.data("880203e88900");
    assert.equal(socket.ends, 0);
    socket.callbacks[1]!();
    assert.equal(socket.frames.length, 2);
    assert.equal(socket.ends, 1);
    socket.emit("close");
    released(socket, b);
    assert.deepEqual(events, [opened, closed()]);
});

test("successive backpressured Pongs renew the write deadline while Pings keep arriving", async () => {
    const b = boundary();
    for (const first of ["callback", "drain", "writable"]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.writable = first === "writable";
        socket.data("890141");
        for (let period = 0; period < 2; period++) {
            const expire = b.timer();
            // Complete one write every six seconds, always with a Pong pending.
            for (let i = 0; i < 5; i++) {
                const deadline = b.timer();
                const count = socket.frames.length;
                socket.data("890141890142");
                assert.equal(b.timer(), deadline);
                socket.flush();
                if (first === "drain") socket.emit("drain");
                socket.callbacks.at(-1)!();
                if (first === "callback") socket.emit("drain");
                assert.equal(socket.frames.length, count + 1);
                assert.deepEqual(socket.frames.at(-1), [138, "42"]);
            }
            expire();
            assert.equal(ws.readyState, ws.OPEN, first);
            assert.deepEqual(events, [opened]);
        }
        // More Pings alone cannot keep a stalled Pong alive.
        const stalled = b.timer();
        socket.data("8900");
        stalled();
        released(socket, b);
        assert.deepEqual(events, [opened, ...failed]);
    }
});

test("the first Blob queued behind a Pong gets a fresh send deadline", async () => {
    const b = boundary();
    for (const writable of [true, false]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.writable = writable;
        socket.data("890141");
        const pongDeadline = b.timer();
        const read = delayedRead();
        const blob = new b.Blob(["x"]);
        blob.arrayBuffer = () => read.promise;
        ws.send(blob);
        const sendDeadline = b.timer();
        assert.notEqual(sendDeadline, pongDeadline);
        socket.flush();
        socket.callbacks[0]!();
        socket.writable = true;
        if (!writable) socket.emit("drain");
        pongDeadline();
        assert.equal(ws.readyState, ws.OPEN);
        ws.send("queued");
        socket.data("8900");
        socket.callbacks[1]!();
        assert.equal(b.timer(), sendDeadline);
        read.resolve(b.Buffer.from("x").buffer);
        await tick();
        assert.deepEqual(socket.frames.slice(2), [
            [130, "78"],
            [129, "717565756564"],
        ]);
        socket.callbacks[2]!();
        socket.callbacks[3]!();
        assert.equal(b.timers.size, 0);
        socket.data("880203e8");
        socket.callbacks[4]!();
        socket.emit("close");
        released(socket, b);
        assert.deepEqual(events, [opened, closed()]);
    }
});

test("Pong callbacks, drains and wire bytes cannot extend a stalled Blob read or data callback", async () => {
    const b = boundary();
    for (const stall of ["Blob", "Blob with backpressure", "callback"]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        if (stall === "callback") {
            // All bytes have left the transport, but the callback is missing.
            ws.send("pending");
        } else {
            const blob = new b.Blob(["x"]);
            blob.arrayBuffer = () => new Promise(() => {});
            ws.send(blob);
            ws.send("queued");
        }
        const expire = b.timer();
        socket.writable = stall !== "Blob with backpressure";
        for (let i = 0; i < 3; i++) {
            socket.data("890141");
            assert.deepEqual(socket.frames.at(-1), [138, "41"]);
            socket.flush();
            socket.callbacks.at(-1)!();
            if (!socket.writable) socket.emit("drain");
        }
        // Include an in-flight control write when sampling bytesWritten.
        socket.data("8900");
        socket.flush();
        assert.equal(ws.bufferedAmount, 7);
        expire();
        assert.equal(ws.readyState, ws.CLOSED, stall);
        released(socket, b);
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, [opened, ...failed]);
    }
});

test("queued sends retain a write deadline and the completed Close gets a full handshake deadline", async () => {
    const b = boundary();
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    socket.writable = false;
    ws.send("a");
    ws.send("b");
    ws.close(1000);
    const first = b.timer();
    socket.callbacks[0]!();
    first();
    assert.equal(ws.readyState, ws.CLOSING);
    socket.writable = true;
    socket.emit("drain");
    socket.callbacks[1]!();
    const writingClose = b.timer();
    assert.deepEqual(socket.frames.at(-1), [136, "03e8"]);
    socket.data("8900");
    socket.callbacks[3]!();
    assert.equal(b.timer(), writingClose);
    socket.callbacks[2]!();
    writingClose();
    assert.equal(ws.readyState, ws.CLOSING);
    const handshake = b.timer();
    socket.data("8900");
    socket.callbacks[4]!();
    assert.equal(b.timer(), handshake);
    socket.data("880203e8");
    socket.emit("close");
    released(socket, b);
    assert.deepEqual(events, [opened, closed()]);
});

test("a single frame can make partial TCP writes across multiple 30 s deadlines without drain", async () => {
    const b = boundary();
    for (const stall of [false, true]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.writable = false;
        socket.bytesWritten = 256; // The upgrade request was already sent.
        ws.send("x".repeat(65536));
        for (let period = 0; period < 2; period++) {
            // A 1 KiB/s reader has not finished the frame after a minute.
            const expire = b.timer();
            for (let second = 0; second < 30; second++) socket.flush(1024);
            expire();
            assert.equal(ws.readyState, ws.OPEN);
            assert.equal(ws.bufferedAmount, 65536);
            assert.deepEqual(events, [opened]);
        }
        if (stall) {
            b.timer()();
            assert.deepEqual(events, [opened, ...failed]);
        } else {
            socket.flush();
            socket.callbacks[0]!();
            socket.writable = true;
            socket.emit("drain");
            assert.equal(b.timers.size, 0);
            assert.equal(ws.bufferedAmount, 0);
            socket.data("880203e8");
            socket.callbacks[1]!();
            socket.emit("close");
            assert.deepEqual(events, [opened, closed()]);
        }
        released(socket, b);
    }
});

test("a stalled writer cannot retain unlimited empty frames, payload bytes or outstanding callbacks", async () => {
    const b = boundary();
    for (const writable of [false, true]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.writable = writable;
        for (let i = 0; i < 1024; i++) ws.send("");
        assert.equal(ws.readyState, ws.OPEN);
        assert.equal(socket.frames.length, writable ? 1024 : 1);
        ws.send("");
        released(socket, b);
        socket.callbacks[0]!();
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, [opened, ...failed]);
    }
    const { ws, request, events } = b.start();
    const socket = await request.upgrade();
    socket.writable = false;
    ws.send("€");
    const max = b.wire.MAX_MESSAGE_BYTES;
    // Reserve a large, unread Blob without allocating or encoding its body.
    const blob = new b.Blob();
    Object.defineProperty(blob, "size", { value: max - 3 });
    ws.send(blob);
    assert.equal(ws.bufferedAmount, max);
    ws.send("x");
    released(socket, b);
    assert.equal(socket.frames.length, 1);
    assert.equal(ws.bufferedAmount, 0);
    assert.deepEqual(events, [opened, ...failed]);
});

test("the write and close deadlines survive stalled callbacks, missing drain and missing peer EOF", async () => {
    const b = boundary();
    for (const cause of ["callback", "drain", "close", "EOF", "Blob"]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        if (cause === "callback") ws.send("x");
        if (cause === "drain") {
            socket.writable = false;
            ws.send("x");
            ws.send("y");
            socket.callbacks[0]!();
        }
        if (cause === "close" || cause === "EOF") {
            ws.close(undefined, "ok");
            assert.deepEqual(socket.frames, [[136, "03e86f6b"]]);
            socket.callbacks[0]!();
            if (cause === "EOF") socket.data("880203e8");
        }
        if (cause === "Blob") {
            const blob = new b.Blob(["pending"]);
            blob.arrayBuffer = () => new Promise(() => {});
            ws.send(blob);
        }
        const expire = b.timer();
        expire();
        released(socket, b);
        expire();
        socket.emit("drain");
        for (const callback of socket.callbacks) callback(new Error("late"));
        assert.equal(ws.readyState, ws.CLOSED);
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, [opened, ...failed], cause);
    }
});

test("peer close cancels delayed Blob work and rejects malformed Blob results once", async () => {
    const b = boundary();
    for (const cause of ["peer", "disconnect", "read error", "wrong size"]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        const read = delayedRead();
        const blob = new b.Blob(["abc"]);
        blob.arrayBuffer = () => read.promise;
        ws.send(blob);
        ws.send("queued");
        if (cause === "peer") {
            socket.data("880203e8");
            socket.callbacks[0]!();
            socket.emit("close");
            read.resolve(b.Buffer.from("abc").buffer);
        } else if (cause === "wrong size") {
            read.resolve(new b.ArrayBuffer(0));
        } else {
            if (cause === "disconnect") socket.emit("close");
            read.reject(new Error("read failure"));
        }
        await tick();
        released(socket, b);
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(
            socket.frames,
            cause === "peer" ? [[136, "03e8"]] : [],
        );
        assert.deepEqual(
            events,
            cause === "peer" ? [opened, closed()] : [opened, ...failed],
        );
    }
});

test("abrupt EOF, socket and write errors, invalid frames and late callbacks terminate once", async () => {
    const b = boundary();
    for (const cause of [
        "end",
        "error",
        "close",
        "write",
        "callback",
        "8180",
        "8101ff",
        "827f0000000001000001",
    ]) {
        const { ws, request, events } = b.start();
        const socket = await request.upgrade();
        socket.throwOnWrite = cause === "write";
        ws.send("hello");
        if (cause === "callback") socket.callbacks[0]!(new Error("failed"));
        else if (cause === "end" || cause === "error" || cause === "close")
            socket.emit(cause, new Error("disconnected"));
        else if (cause !== "write") {
            socket.data(cause);
            const code =
                cause === "8180"
                    ? "03ea"
                    : cause === "8101ff"
                      ? "03ef"
                      : "03f1";
            assert.deepEqual(socket.frames[1], [136, code]);
        }
        released(socket, b);
        socket.callbacks[0]?.();
        socket.data("8800");
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, [opened, ...failed], cause);
    }
});

test("repeated upgrades and synchronous writes leave no request, data or deadline work behind", async () => {
    const b = boundary();
    for (let i = 0; i < 16; i++) {
        const { ws, request, events } = b.start();
        const socket = new Socket();
        socket.synchronous = true;
        ws.onopen = () => {
            ws.send("a".repeat(126));
            ws.close(1000, "€".repeat(41));
        };
        ws.onmessage = () => events.push("unexpected");
        ws.onclose = () => ws.close();
        await request.upgrade(undefined, "810141880203e8", socket);
        assert.equal(request.destroys, 0);
        assert.equal(socket.frames.length, 2);
        assert.equal(socket.ends, 1);
        socket.emit("close");
        released(socket, b);
        assert.equal(ws.bufferedAmount, 0);
        assert.deepEqual(events, [opened, closed()]);
    }
});
