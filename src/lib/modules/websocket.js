import * as http from "node:http";
import * as https from "node:https";
import { Blob, Buffer } from "node:buffer";
import * as wire from "nona:internal/websocket-wire";

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;
const connections = new WeakMap();
const token = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/;
// Bound application messages independently of payload bytes (including empty
// messages). Both limits include writes already handed to the transport.
const maxPending = 1024;
const timeout = 30000;
// Node 26.9.0 applies the Fetch bad port check to WebSocket upgrades.
// Also reject zero because ClientRequest would substitute the default port.
const restrictedPorts = new Set([
    0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77,
    79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135,
    137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531,
    532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720,
    1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667,
    6668, 6669, 6679, 6697, 10080,
]);

function domString(value) {
    if (typeof value === "symbol")
        throw new TypeError("Cannot convert a Symbol value to a string");
    return String(value);
}

function parseURL(input) {
    const text = domString(input);
    let url;
    try {
        url = new URL(text);
    } catch (error) {
        throw new DOMException(String(error), "SyntaxError");
    }
    if (url.protocol === "http:") url.protocol = "ws:";
    if (url.protocol === "https:") url.protocol = "wss:";
    if (url.protocol !== "ws:" && url.protocol !== "wss:")
        throw new DOMException("expected a ws: or wss: url", "SyntaxError");
    // URL.hash hides an explicitly empty fragment.
    if (url.href.includes("#")) throw new DOMException("hash", "SyntaxError");
    if (url.pathname === "") url.pathname = "/";
    return url;
}

function parseProtocols(input) {
    const isObject = (value) =>
        value !== null &&
        (typeof value === "object" || typeof value === "function");
    let sequence = isObject(input) && Symbol.iterator in input;
    if (isObject(input) && !sequence) {
        input = input.protocols;
        sequence = isObject(input) && Symbol.iterator in input;
    }
    if (input === undefined) return [];
    let list;
    if (sequence) {
        const method = input[Symbol.iterator];
        if (typeof method !== "function")
            throw new TypeError("Protocol iterator must be callable");
        // Array.from must not look up the caller's iterator a second time.
        list = Array.from(
            {
                [Symbol.iterator]() {
                    return Reflect.apply(method, input, []);
                },
            },
            domString,
        );
    } else list = [domString(input)];
    const seen = new Set();
    for (const name of list) {
        const lower = name.toLowerCase();
        if (!token.test(name) || seen.has(lower))
            throw new DOMException(
                "Invalid Sec-WebSocket-Protocol value",
                "SyntaxError",
            );
        seen.add(lower);
    }
    return list;
}

// Never validate against the combined headers. Duplicate singleton fields,
// even identical ones, must fail the handshake. We offer no extensions.
function selectedProtocol(response, key, protocols) {
    const raw = response.rawHeaders;
    if (
        response.statusCode !== 101 ||
        response.httpVersion !== "1.1" ||
        !Array.isArray(raw) ||
        raw.length % 2
    )
        return null;
    const fields = Object.create(null);
    for (let i = 0; i < raw.length; i += 2) {
        const name = raw[i].toLowerCase();
        const value = raw[i + 1];
        if (!token.test(name) || /[\x00-\x08\x0a-\x1f\x7f]/.test(value))
            return null;
        if (
            name === "sec-websocket-extensions" ||
            name === "content-length" ||
            name === "transfer-encoding"
        )
            return null;
        if (
            name === "connection" ||
            name === "upgrade" ||
            name === "sec-websocket-accept" ||
            name === "sec-websocket-protocol"
        ) {
            if (fields[name] !== undefined) return null;
            fields[name] = value.replace(/^[ \t]+|[ \t]+$/g, "");
        }
    }
    if (
        (fields.connection || "").toLowerCase() !== "upgrade" ||
        (fields.upgrade || "").toLowerCase() !== "websocket" ||
        !wire.verifyAccept(key, fields["sec-websocket-accept"])
    )
        return null;
    const protocol = fields["sec-websocket-protocol"];
    if (protocol === undefined) return protocols.length ? null : "";
    return protocols.includes(protocol) ? protocol : null;
}

// These event types belong to this provider. Dispatch, listener identity and
// cancellation use the shared Event and EventTarget implementations.
class MessageEvent extends Event {
    constructor(data, origin) {
        super("message");
        Object.defineProperties(this, {
            data: { value: data, enumerable: true },
            origin: { value: origin, enumerable: true },
            lastEventId: { value: "", enumerable: true },
            source: { value: null, enumerable: true },
            ports: { value: [], enumerable: true },
        });
    }
}

class ErrorEvent extends Event {
    constructor() {
        super("error");
        Object.defineProperties(this, {
            error: { value: new TypeError(), enumerable: true },
            message: { value: "", enumerable: true },
            filename: { value: "", enumerable: true },
            lineno: { value: 0, enumerable: true },
            colno: { value: 0, enumerable: true },
        });
    }
}

class CloseEvent extends Event {
    constructor(peer) {
        super("close");
        Object.defineProperties(this, {
            wasClean: { value: peer !== null, enumerable: true },
            code: { value: peer ? peer.code : 1006, enumerable: true },
            reason: { value: peer ? peer.reason : "", enumerable: true },
        });
    }
}

function ignoreError() {}
function discardStream(stream) {
    stream.on("error", ignoreError);
    if (!stream.destroyed) stream.destroy();
}
function discardUpgrade(response, socket) {
    discardStream(socket);
}

class Connection {
    constructor(target, url) {
        this.target = target;
        this.url = url.href;
        this.origin = url.origin;
        this.protocol = "";
        this.readyState = CONNECTING;
        this.cancelledSetup = false;
        this.binaryType = "blob";
        this.bufferedAmount = 0;
        this.handlers = Object.create(null);
        this.request = null;
        this.socket = null;
        this.parser = null;
        this.timer = null;
        this.queue = [];
        this.dataInFlight = 0;
        this.dataWriteEnd = 0;
        this.blockedWrite = null;
        this.pumping = false;
        this.pongInFlight = false;
        this.pendingPong = null;
        this.closeFrame = null;
        this.closeSubmitted = false;
        this.closeWritten = false;
        this.peer = null;
        this.ending = false;
        this.onFailure = () => this.finish(false);
        this.onResponse = (response) => {
            discardStream(response);
            this.finish(false);
        };
        this.onData = (bytes) => this.receive(bytes);
        this.onDrain = () => {
            const kind = this.blockedWrite;
            if (!kind) return;
            this.blockedWrite = null;
            this.pump(kind);
        };
        this.onEnd = () => {
            if (!this.peer) this.finish(false);
        };
        this.onClose = (hadError) => this.finish(this.ending && !hadError);
    }
    clearTimer() {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }
    armTimer() {
        this.clearTimer();
        const written = this.socket?.bytesWritten;
        const timer = setTimeout(() => {
            if (this.timer !== timer) return;
            // Count partial sends only up to the last application frame.
            // Later Pongs share the socket counter but cannot extend the wait.
            if (
                !this.closeWritten &&
                this.dataInFlight &&
                written < this.dataWriteEnd &&
                this.socket.bytesWritten > written
            )
                this.armTimer();
            else this.finish(false);
        }, timeout);
        this.timer = timer;
    }
    connect(url, protocols) {
        if (url.port !== "" && restrictedPorts.has(Number(url.port))) {
            queueMicrotask(this.onFailure);
            return;
        }
        try {
            const key = wire.createKey();
            const headers = {
                Connection: "Upgrade",
                Upgrade: "websocket",
                "Sec-WebSocket-Version": "13",
                "Sec-WebSocket-Key": key,
            };
            if (protocols.length)
                headers["Sec-WebSocket-Protocol"] = protocols.join(", ");
            const secure = url.protocol === "wss:";
            url.protocol = secure ? "https:" : "http:";
            // Keep userinfo in the public URL, but never synthesize Basic
            // authorization. HTTPS supplies its normal trust and identity checks.
            url.username = "";
            url.password = "";
            const request = (secure ? https : http).request(url.href, {
                method: "GET",
                headers,
                agent: false,
            });
            this.request = request;
            this.onUpgrade = (response, socket, head) =>
                this.upgrade(response, socket, head, key, protocols);
            request.on("error", this.onFailure);
            request.on("timeout", this.onFailure);
            request.on("close", this.onFailure);
            request.on("response", this.onResponse);
            request.on("upgrade", this.onUpgrade);
            this.armTimer();
            request.end();
        } catch {
            // Transport errors must be observable by constructor callers.
            queueMicrotask(this.onFailure);
        }
    }
    releaseRequest(cancel) {
        const request = this.request;
        this.request = null;
        request.removeListener("error", this.onFailure);
        request.removeListener("timeout", this.onFailure);
        request.removeListener("close", this.onFailure);
        request.removeListener("response", this.onResponse);
        request.removeListener("upgrade", this.onUpgrade);
        this.onUpgrade = null;
        request.on("error", ignoreError);
        if (cancel) {
            // With agent:false this offer belongs only to us. Stop the
            // deferred connect before ClientRequest assigns its listeners,
            // or consume a lookup error already queued on the socket.
            if (request._offeredSocket) discardStream(request._offeredSocket);
            request.on("upgrade", discardUpgrade);
            request.on("response", discardStream);
            if (!request.destroyed) request.destroy();
        }
    }
    upgrade(response, socket, head, key, protocols) {
        // ClientRequest emits close immediately after the upgrade event.
        // From here on only the detached socket owns the connection lifetime.
        this.releaseRequest(false);
        this.clearTimer();
        this.socket = socket;
        socket.on("error", this.onFailure);
        socket.on("close", this.onClose);
        socket.on("end", this.onEnd);
        socket.on("drain", this.onDrain);
        try {
            const protocol = selectedProtocol(response, key, protocols);
            if (protocol === null || socket.destroyed) {
                this.finish(false);
                return;
            }
            this.protocol = protocol;
            this.parser = new wire.FrameParser((frame) => this.frame(frame));
            // A TLS close_notify can follow the upgrade in the same read.
            // Keep the write side open until we drain the head and queued
            // data, then handle EOF or finish the WebSocket close handshake.
            socket.allowHalfOpen = true;
            socket.pause();
            this.readyState = OPEN;
            // Let callers awaiting open install listeners and choose binaryType
            // before reading even the frames sent with the 101 response.
            setImmediate(() => this.startReading(head));
            this.target.dispatchEvent(new Event("open"));
        } catch {
            this.finish(false);
        }
    }
    startReading(head) {
        const socket = this.socket;
        if (!socket || socket.destroyed) return;
        try {
            // A local close still needs the peer's Close. A failed connection
            // releases its socket, including on malformed input in the head.
            if (head.length) this.receive(head);
            if (!this.socket || socket.destroyed) return;
            socket.on("data", this.onData);
            socket.resume();
        } catch {
            this.finish(false);
        }
    }
    receive(bytes) {
        if (!this.parser) return;
        try {
            this.parser.push(bytes);
        } catch (error) {
            // Signal a wire error when possible, without waiting for a peer
            // that can no longer complete a valid handshake.
            if (error.closeCode && !this.blockedWrite && !this.closeSubmitted) {
                try {
                    this.socket.write(
                        wire.encodeFrame(8, wire.closePayload(error.closeCode)),
                        ignoreError,
                    );
                } catch {}
            }
            this.finish(false);
        }
    }
    frame(frame) {
        if (frame.opcode === 8) {
            this.peer = frame;
            this.readyState = CLOSING;
            // A peer close preempts unsent messages, including a pending Blob.
            for (const entry of this.queue) this.bufferedAmount -= entry.size;
            this.queue.length = 0;
            this.pendingPong = null;
            if (!this.closeSubmitted)
                this.closeFrame = wire.closePayload(
                    frame.code === 1005 ? undefined : frame.code,
                );
            this.pump();
        } else if (frame.opcode === 9 && !this.peer) {
            // Even after a local Close, reply until the peer's Close arrives.
            // RFC 6455 §5.5.3 allows coalescing unanswered Pings. Keep only
            // the latest payload while blocked or awaiting a Pong callback.
            this.pendingPong = frame.data;
            this.pump();
        } else if (frame.opcode !== 10 && this.readyState === OPEN) {
            const data =
                frame.opcode === 1
                    ? frame.data
                    : this.binaryType === "arraybuffer"
                      ? frame.data.buffer
                      : new Blob([frame.data]);
            this.target.dispatchEvent(new MessageEvent(data, this.origin));
        }
    }
    send(data) {
        const blob = data instanceof Blob;
        if (data instanceof ArrayBuffer) data = new Uint8Array(data);
        else if (ArrayBuffer.isView(data) && data.buffer instanceof ArrayBuffer)
            data = new Uint8Array(
                data.buffer,
                data.byteOffset,
                data.byteLength,
            );
        else if (!blob) data = domString(data);
        if (this.readyState === CONNECTING)
            throw new DOMException(
                "Sent before connected.",
                "InvalidStateError",
            );
        if (this.readyState !== OPEN) return;
        const text = typeof data === "string";
        let size;
        if (blob) {
            size = data.size;
            // A Blob subclass can run application code in its size getter.
            if (this.readyState !== OPEN) return;
        } else if (text) {
            // Reject oversized strings before encoding, even with the JS
            // fallback for Buffer.byteLength.
            size = data.length;
            if (size <= wire.MAX_MESSAGE_BYTES - this.bufferedAmount)
                size = Buffer.byteLength(data);
        } else size = data.byteLength;
        if (
            !Number.isSafeInteger(size) ||
            size < 0 ||
            size > wire.MAX_MESSAGE_BYTES - this.bufferedAmount ||
            this.queue.length + this.dataInFlight >= maxPending
        ) {
            this.finish(false);
            return;
        }
        try {
            // Masking snapshots views now, even behind a Blob or a slow write.
            const frame = blob
                ? null
                : wire.encodeFrame(
                      text ? 1 : 2,
                      text ? Buffer.from(data) : data,
                  );
            // The first send gets a full interval even if a Pong is about
            // to time out. Queueing more data cannot renew a stalled send.
            const firstSend = this.controlOnly();
            this.queue.push({ size, frame, blob: blob ? data : null });
            this.bufferedAmount += size;
            this.pump(firstSend ? "data" : undefined);
        } catch {
            this.finish(false);
        }
    }
    async readBlob(entry) {
        const blob = entry.blob;
        entry.blob = null;
        try {
            const buffer = await blob.arrayBuffer();
            if (this.queue[0] !== entry) return;
            if (
                !(buffer instanceof ArrayBuffer) ||
                buffer.byteLength !== entry.size
            )
                throw new TypeError("Invalid Blob data");
            entry.frame = wire.encodeFrame(2, new Uint8Array(buffer));
            this.pump("data");
        } catch {
            if (this.queue[0] === entry) this.finish(false);
        }
    }
    write(kind, frame, size = 0) {
        if (kind === "data") this.dataInFlight++;
        else if (kind === "pong") this.pongInFlight = true;
        this.blockedWrite = kind;
        let called = false;
        const accepted = this.socket.write(frame, (error) => {
            if (called || !this.socket) return;
            called = true;
            if (error) {
                this.finish(false);
                return;
            }
            if (kind === "data") {
                this.dataInFlight--;
                this.bufferedAmount -= size;
            } else if (kind === "pong") this.pongInFlight = false;
            else if (kind === "close") {
                // Give the peer a full handshake interval after the write,
                // independent of how long earlier sends took to drain.
                this.closeWritten = true;
                this.armTimer();
            }
            this.pump(kind);
        });
        // TCP and upgraded TLS expose the bytes sent and still queued on
        // the same FIFO transport, including TLS record overhead.
        if (kind === "data" && this.socket)
            this.dataWriteEnd =
                this.socket.bytesWritten + this.socket.writableLength;
        // A callback releases bytes. Only drain reopens a blocked writer,
        // regardless of which of the two notifications arrives first.
        if (accepted) this.blockedWrite = null;
    }
    controlOnly() {
        return (
            this.readyState === OPEN &&
            !this.dataInFlight &&
            !this.queue.length &&
            this.blockedWrite !== "data"
        );
    }
    pump(progress) {
        if (this.pumping || !this.socket || this.ending) return;
        this.pumping = true;
        try {
            while (this.socket && !this.blockedWrite) {
                if (this.pendingPong !== null && !this.pongInFlight) {
                    const pong = this.pendingPong;
                    this.pendingPong = null;
                    this.write("pong", wire.encodeFrame(10, pong));
                    continue;
                }
                if (this.closeSubmitted) break;
                if (this.queue.length) {
                    const entry = this.queue[0];
                    if (!entry.frame) {
                        if (entry.blob) this.readBlob(entry);
                        break;
                    }
                    this.queue.shift();
                    this.write("data", entry.frame, entry.size);
                } else if (this.closeFrame !== null) {
                    this.closeSubmitted = true;
                    this.write("close", wire.encodeFrame(8, this.closeFrame));
                    this.closeFrame = null;
                } else break;
            }
            if (!this.socket) return;
            // A stream of Pongs can keep the writer busy indefinitely. Renew
            // its deadline only while no send, Blob read or Close is waiting.
            const controlOnly = this.controlOnly();
            if (
                this.peer &&
                this.closeWritten &&
                !this.dataInFlight &&
                !this.pongInFlight
            ) {
                this.ending = true;
                this.socket.end();
            } else if (controlOnly && !this.pongInFlight && !this.blockedWrite)
                this.clearTimer();
            else if (
                !this.closeWritten &&
                (this.timer === null ||
                    progress === "data" ||
                    (progress === "pong" && controlOnly))
            )
                this.armTimer();
        } catch {
            this.finish(false);
        } finally {
            this.pumping = false;
        }
    }
    close(code, reason) {
        if (this.readyState === CONNECTING) {
            this.finish(false);
            // Node 26.9 dispatches both events synchronously with CLOSED, then
            // exposes CLOSING on return. Keep the actual lifecycle terminal.
            this.cancelledSetup = true;
        } else if (this.readyState === OPEN) {
            this.readyState = CLOSING;
            this.closeFrame = wire.closePayload(
                code === undefined && reason ? 1000 : code,
                reason,
            );
            this.pump();
        }
    }
    finish(clean) {
        if (this.readyState === CLOSED) return;
        this.readyState = CLOSED;
        this.clearTimer();
        if (this.parser) this.parser.stop();
        this.parser = null;
        this.queue.length = 0;
        this.bufferedAmount = 0;
        this.dataInFlight = 0;
        this.pongInFlight = false;
        this.pendingPong = null;
        this.closeFrame = null;
        if (this.request) this.releaseRequest(true);
        const socket = this.socket;
        this.socket = null;
        if (socket) {
            socket.removeListener("data", this.onData);
            socket.removeListener("drain", this.onDrain);
            socket.removeListener("end", this.onEnd);
            socket.removeListener("close", this.onClose);
            socket.removeListener("error", this.onFailure);
            discardStream(socket);
        }
        if (!clean) this.target.dispatchEvent(new ErrorEvent());
        this.target.dispatchEvent(new CloseEvent(clean ? this.peer : null));
        this.peer = null;
    }
}

function connection(target) {
    const state = connections.get(target);
    if (!state) throw new TypeError("Illegal invocation");
    return state;
}

class WebSocket extends EventTarget {
    constructor(input, protocols = []) {
        super();
        if (!arguments.length) throw new TypeError("WebSocket URL required");
        const url = parseURL(input);
        const list = parseProtocols(protocols);
        const state = new Connection(this, url);
        connections.set(this, state);
        state.connect(url, list);
    }
    close(code = undefined, reason = "") {
        const state = connection(this);
        if (code !== undefined) {
            code = Number(code);
            // Node 26 converts a fractional close code to its even neighbour.
            if (!Number.isInteger(code)) code = Math.round(code / 2) * 2;
        }
        reason = domString(reason);
        if (
            code !== undefined &&
            code !== 1000 &&
            !(code >= 3000 && code <= 4999)
        )
            throw new DOMException("invalid code", "InvalidAccessError");
        const length = Buffer.byteLength(reason);
        if (length > 123)
            throw new DOMException(
                "Reason must be less than 123 bytes; received " + length,
                "SyntaxError",
            );
        state.close(code, reason);
    }
    send(data) {
        if (!arguments.length) throw new TypeError("WebSocket data required");
        connection(this).send(data);
    }
    get readyState() {
        const state = connection(this);
        return state.cancelledSetup ? CLOSING : state.readyState;
    }
    get bufferedAmount() {
        return connection(this).bufferedAmount;
    }
    get url() {
        return connection(this).url;
    }
    get extensions() {
        connection(this);
        return "";
    }
    get protocol() {
        return connection(this).protocol;
    }
    get binaryType() {
        return connection(this).binaryType;
    }
    set binaryType(value) {
        connection(this).binaryType = value === "arraybuffer" ? value : "blob";
    }
}

for (const type of ["open", "error", "close", "message"]) {
    Object.defineProperty(WebSocket.prototype, "on" + type, {
        enumerable: true,
        configurable: true,
        get() {
            return connection(this).handlers[type] || null;
        },
        set(value) {
            const handlers = connection(this).handlers;
            const previous = handlers[type];
            if (typeof previous === "function")
                this.removeEventListener(type, previous);
            handlers[type] =
                typeof value === "function" || typeof value === "object"
                    ? value
                    : null;
            if (typeof value === "function") this.addEventListener(type, value);
        },
    });
}
for (const name of [
    "close",
    "send",
    "readyState",
    "bufferedAmount",
    "url",
    "extensions",
    "protocol",
    "binaryType",
])
    Object.defineProperty(WebSocket.prototype, name, { enumerable: true });
const states = { CONNECTING, OPEN, CLOSING, CLOSED };
for (const name of Object.keys(states)) {
    const descriptor = { value: states[name], enumerable: true };
    Object.defineProperty(WebSocket, name, descriptor);
    Object.defineProperty(WebSocket.prototype, name, descriptor);
}
for (const type of [WebSocket, MessageEvent, ErrorEvent, CloseEvent])
    Object.defineProperty(type.prototype, Symbol.toStringTag, {
        value: type.name,
        configurable: true,
    });
export default WebSocket;
