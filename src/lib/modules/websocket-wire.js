// RFC 6455 client framing without extensions. The caller checks the upgrade
// and subprotocol and supplies a single, trimmed Sec-WebSocket-Accept value.
import { createHash, randomBytes } from "node:crypto";

export function createKey() {
    return randomBytes(16).toString("base64");
}

export function verifyAccept(key, value) {
    const expected = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
    return value === expected;
}

export const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
export const MAX_FRAGMENTS = 4096;
const empty = new Uint8Array(0);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function fail(message, closeCode = 1002) {
    const error = new Error(message);
    error.closeCode = closeCode;
    throw error;
}

function decodeText(bytes) {
    try {
        return utf8.decode(bytes);
    } catch {
        fail("Invalid WebSocket UTF-8", 1007);
    }
}

function checkCloseCode(code) {
    if (
        Number.isInteger(code) &&
        ((code >= 1000 && code <= 1003) ||
            (code >= 1007 && code <= 1014) ||
            (code >= 3000 && code <= 4999))
    )
        return;
    fail("Invalid WebSocket close code");
}

// The public close() method imposes stricter rules on caller-supplied codes.
export function closePayload(code, reason = "") {
    if (code === undefined && reason === "") return new Uint8Array(0);
    checkCloseCode(code);
    if (typeof reason !== "string")
        throw new TypeError("Expected a close reason string");
    if (reason.length > 123) fail("WebSocket close reason too long");
    const text = new TextEncoder().encode(reason);
    if (text.length > 123) fail("WebSocket close reason too long");
    const payload = new Uint8Array(2 + text.length);
    payload[0] = code >> 8;
    payload[1] = code & 255;
    payload.set(text, 2);
    return payload;
}

function parseClose(payload) {
    if (!payload.length) return { code: 1005, reason: "" };
    const code = (payload[0] << 8) | payload[1];
    checkCloseCode(code);
    return { code, reason: decodeText(payload.subarray(2)) };
}

function checkOpcode(opcode) {
    if (
        opcode !== 1 &&
        opcode !== 2 &&
        opcode !== 8 &&
        opcode !== 9 &&
        opcode !== 10
    )
        fail("Invalid WebSocket opcode");
}

function checkControlLength(opcode, length) {
    if (length > 125 || (opcode === 8 && length === 1))
        fail("Invalid WebSocket control frame length");
}

function headerLength(marker) {
    return marker < 126 ? 2 : marker === 126 ? 4 : 10;
}

// Send whole messages. Input bytes can be views into application storage and
// must never be masked in place, even while the socket is backpressured.
export function encodeFrame(opcode, payload) {
    checkOpcode(opcode);
    if (!(payload instanceof Uint8Array))
        throw new TypeError("Expected WebSocket payload bytes");
    const length = payload.length;
    if (opcode >= 8) checkControlLength(opcode, length);
    if (length > MAX_MESSAGE_BYTES) fail("WebSocket message too large", 1009);
    if (opcode === 1) decodeText(payload);
    if (opcode === 8) parseClose(payload);

    const marker = length < 126 ? length : length < 65536 ? 126 : 127;
    const header = headerLength(marker);
    const frame = new Uint8Array(header + 4 + length);
    frame[0] = 0x80 | opcode;
    frame[1] = 0x80 | marker;
    // The message limit fits in 32 bits. The high word stays zero.
    if (header === 4) new DataView(frame.buffer).setUint16(2, length);
    if (header === 10) new DataView(frame.buffer).setUint32(6, length);
    const mask = randomBytes(4);
    frame.set(mask, header);
    for (let i = 0; i < length; i++)
        frame[header + 4 + i] = payload[i] ^ mask[i & 3];
    return frame;
}

function payloadLength(header) {
    const marker = header.getUint8(1);
    if (marker < 126) return marker;
    if (marker === 127) {
        // Check the high word separately, before any lossy conversion to Number.
        const high = header.getUint32(2);
        if (high >= 0x80000000) fail("Invalid WebSocket length");
        if (high !== 0) fail("WebSocket message too large", 1009);
    }
    const length = marker === 126 ? header.getUint16(2) : header.getUint32(6);
    if (length < (marker === 126 ? 126 : 65536))
        fail("Non-minimal WebSocket length");
    return length;
}

// Consume unmasked server frames. Deliver each result synchronously so even a
// large coalesced read needs no event queue. Data is a string for text and
// owned bytes otherwise. Close also carries the decoded code and reason.
export class FrameParser {
    constructor(onFrame) {
        this.onFrame = onFrame;
        this.header = new DataView(new ArrayBuffer(10));
        this.headerBytes = 0;
        this.headerLength = 2;
        this.remaining = 0;
        this.control = null;
        this.stopped = false;
        this.resetMessage();
    }
    resetMessage() {
        this.message = empty;
        this.size = 0;
        this.fragments = 0;
    }
    stop() {
        this.stopped = true;
        this.onFrame = null;
        this.control = null;
        this.resetMessage();
    }
    push(chunk) {
        let at = 0;
        try {
            while (!this.stopped && at < chunk.length) {
                if (this.remaining === 0) {
                    this.header.setUint8(this.headerBytes++, chunk[at++]);
                    if (this.headerBytes === 2) this.readPrefix();
                    if (this.headerBytes < this.headerLength) continue;
                    this.headerBytes = 0;
                    this.remaining = payloadLength(this.header);
                    if (this.opcode >= 8)
                        this.control = new Uint8Array(this.remaining);
                    else if (this.remaining > MAX_MESSAGE_BYTES - this.size)
                        fail("WebSocket message too large", 1009);
                } else {
                    const count = Math.min(this.remaining, chunk.length - at);
                    const bytes = chunk.subarray(at, at + count);
                    if (this.control !== null)
                        this.control.set(
                            bytes,
                            this.control.length - this.remaining,
                        );
                    else this.append(bytes);
                    at += count;
                    this.remaining -= count;
                }
                if (this.remaining === 0) this.finishFrame();
            }
        } catch (error) {
            this.stop();
            throw error;
        }
    }
    readPrefix() {
        const first = this.header.getUint8(0);
        const marker = this.header.getUint8(1);
        if (first & 0x70) fail("Unexpected WebSocket reserved bits");
        if (marker & 0x80) fail("Masked WebSocket server frame");
        this.fin = (first & 0x80) !== 0;
        this.opcode = first & 0x0f;
        if (this.opcode !== 0) checkOpcode(this.opcode);
        if (this.opcode >= 8) {
            if (!this.fin) fail("Fragmented WebSocket control frame");
            checkControlLength(this.opcode, marker);
        } else {
            if (this.opcode === 0) {
                if (!this.fragments) fail("Unexpected WebSocket continuation");
            } else {
                if (this.fragments) fail("Expected WebSocket continuation");
                this.messageOpcode = this.opcode;
            }
            // Count even empty fragments, independently of the byte budget.
            if (++this.fragments > MAX_FRAGMENTS)
                fail("Too many WebSocket fragments", 1009);
        }
        this.headerLength = headerLength(marker);
    }
    append(bytes) {
        // Grow geometrically with received bytes, never with a declaration.
        // No per-chunk views or fragment lists keep socket buffers alive.
        const needed = this.size + bytes.length;
        if (needed > this.message.length) {
            const capacity = Math.max(needed, this.message.length * 2);
            const next = new Uint8Array(Math.min(MAX_MESSAGE_BYTES, capacity));
            next.set(this.message);
            this.message = next;
        }
        this.message.set(bytes, this.size);
        this.size = needed;
    }
    finishFrame() {
        const onFrame = this.onFrame;
        if (this.control !== null) {
            const data = this.control;
            this.control = null;
            if (this.opcode === 8) {
                const close = parseClose(data);
                this.stop();
                onFrame({
                    opcode: 8,
                    data,
                    code: close.code,
                    reason: close.reason,
                });
            } else onFrame({ opcode: this.opcode, data });
            return;
        }
        if (!this.fin) return;
        // A UTF-8 sequence may span several fragments. Decode only at FIN.
        const opcode = this.messageOpcode;
        let data = this.message;
        if (opcode === 1) data = decodeText(data.subarray(0, this.size));
        // The recipient may transfer the buffer, even for an empty message.
        else if (data === empty || data.length !== this.size)
            data = data.slice(0, this.size);
        this.resetMessage();
        onFrame({ opcode, data });
    }
}
