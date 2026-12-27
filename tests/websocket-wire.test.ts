import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { withBuiltinModules } from "../src/frontend/builtin-modules.js";
import { modulesWebsocketWire } from "../src/lib/sources.generated.js";
import { runModulesOnHost } from "./helpers/host.js";

const wireUrl = new URL("../src/lib/modules/websocket-wire.js", import.meta.url)
    .href;
const {
    createKey,
    verifyAccept,
    closePayload,
    encodeFrame,
    FrameParser,
    MAX_MESSAGE_BYTES,
    MAX_FRAGMENTS,
} = await import(wireUrl);
const bytes = (hex: string) => Buffer.from(hex, "hex");
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");

type Frame =
    | { opcode: 1; data: string }
    | { opcode: 2 | 9 | 10; data: Uint8Array }
    | { opcode: 8; data: Uint8Array; code: number; reason: string };

function parse(...chunks: Uint8Array[]): Frame[] {
    const frames: Frame[] = [];
    const parser = new FrameParser((frame: Frame) => frames.push(frame));
    for (const chunk of chunks) parser.push(chunk);
    return frames;
}

test("the generated WebSocket codec resolves only as a private provider", () => {
    const name = "nona:internal/websocket-wire";
    for (const target of ["linux-x64", "win32-x64"] as const) {
        const host = withBuiltinModules(
            { resolve: () => undefined, read: () => undefined },
            target,
        );
        assert.equal(host.resolve(name, "main.mjs"), name);
        assert.equal(host.read(name), modulesWebsocketWire);
        assert.deepEqual(host.builtinAliases!(name), []);
        assert.ok(!host.builtinCandidates!(true).includes(name));
    }
});

test("RFC 6455 handshake checks the exact accept value for the original key", () => {
    const key = "dGhlIHNhbXBsZSBub25jZQ==";
    const accept = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=";
    assert.equal(verifyAccept(key, accept), true);
    for (const bad of [
        undefined,
        [accept],
        accept.toLowerCase(),
        accept.slice(0, -1),
        accept + ", " + accept,
    ])
        assert.equal(verifyAccept(key, bad), false);
    const nonce = createKey();
    assert.equal(Buffer.from(nonce, "base64").length, 16);
    assert.equal(Buffer.from(nonce, "base64").toString("base64"), nonce);
    const expected = crypto
        .createHash("sha1")
        .update(nonce + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
    assert.equal(verifyAccept(nonce, expected), true);
    assert.equal(verifyAccept(key, expected), false);
});

test("each key and client frame draws fresh bytes, including empty control frames", (t) => {
    // Feed the published nonce and masks from RFC 6455 sections 1.3 and 5.7.
    const draws = [
        Buffer.from("the sample nonce"),
        Buffer.alloc(16),
        bytes("37fa213d"),
        bytes("37fa2100"),
        bytes("00010203"),
    ];
    const random = t.mock.method(crypto, "randomBytes", (size: number) => {
        const draw = draws.shift();
        assert.equal(draw?.length, size);
        return draw;
    });
    syncBuiltinESMExports();
    try {
        assert.equal(createKey(), "dGhlIHNhbXBsZSBub25jZQ==");
        assert.equal(createKey(), "AAAAAAAAAAAAAAAAAAAAAA==");
        const hello = Buffer.from("Hello");
        assert.equal(hex(encodeFrame(1, hello)), "818537fa213d7f9f4d5158");
        assert.equal(hex(encodeFrame(10, hello)), "8a8537fa21007f9f4d6c58");
        assert.equal(hex(encodeFrame(8, closePayload())), "888000010203");
        assert.equal(hello.toString(), "Hello");
        assert.equal(draws.length, 0);
    } finally {
        random.mock.restore();
        syncBuiltinESMExports();
    }
});

test("fragmented UTF-8 and binary messages allow interleaved controls at every chunk boundary", () => {
    // Split U+1F600 across three data frames. The ping payload is not UTF-8.
    const stream = bytes(
        "010241f0890200ff00019f8a0080029880020200ff00008001018100880503e8627965",
    );
    const expected = [
        { opcode: 9, data: Uint8Array.of(0, 255) },
        { opcode: 10, data: new Uint8Array(0) },
        { opcode: 1, data: "A😀" },
        { opcode: 2, data: Uint8Array.of(0, 255, 1) },
        { opcode: 1, data: "" },
        {
            opcode: 8,
            data: Uint8Array.of(3, 232, 98, 121, 101),
            code: 1000,
            reason: "bye",
        },
    ];
    assert.deepEqual(parse(stream), expected);
    for (let i = 0; i <= stream.length; i++)
        assert.deepEqual(
            parse(stream.subarray(0, i), stream.subarray(i)),
            expected,
            "split at " + i,
        );
    assert.deepEqual(
        parse(...Array.from(stream, (b) => Uint8Array.of(b))),
        expected,
    );
});

test("client and server lengths use the shortest network byte order encoding", () => {
    for (const [length, field] of [
        [0, "00"],
        [1, "01"],
        [125, "7d"],
        [126, "7e007e"],
        [65535, "7effff"],
        [65536, "7f0000000000010000"],
        [66051, "7f0000000000010203"],
    ] as const) {
        const payload = Buffer.alloc(length + 3).subarray(3);
        for (let i = 0; i < length; i++) payload[i] = i * 7;
        const header = bytes("82" + field);
        const frame: Uint8Array = encodeFrame(2, payload);
        const start = header.length + 4;
        assert.equal(frame.length, start + length);
        const masked = Buffer.from(header);
        masked[1] = masked[1]! | 128;
        assert.deepEqual(Buffer.from(frame.subarray(0, header.length)), masked);
        const plain = Buffer.alloc(length);
        for (let i = 0; i < length; i++)
            plain[i] = frame[start + i]! ^ frame[header.length + (i % 4)]!;
        assert.deepEqual(plain, payload);

        // Deliver the independent server header byte by byte, then uneven reads.
        const frames: Frame[] = [];
        const parser = new FrameParser((f: Frame) => frames.push(f));
        for (const b of header) parser.push(Uint8Array.of(b));
        for (let at = 0; at < length; at += 113) {
            assert.equal(frames.length, 0);
            parser.push(payload.subarray(at, at + 113));
        }
        const frameData = frames[0]!.data as Uint8Array;
        assert.equal(frameData.buffer.byteLength, length);
        assert.deepEqual(frames, [
            { opcode: 2, data: new Uint8Array(payload) },
        ]);
    }
});

test("parser owns partial bytes and releases an unfinished message at close", () => {
    const events: Frame[] = [];
    const parser = new FrameParser((frame: Frame) => events.push(frame));
    const scratch = bytes("02024142");
    parser.push(scratch);
    scratch.fill(0);
    parser.push(bytes("8001430101788800810144"));
    parser.push(bytes("810145"));
    assert.deepEqual(events, [
        { opcode: 2, data: Uint8Array.of(65, 66, 67) },
        { opcode: 8, data: new Uint8Array(0), code: 1005, reason: "" },
    ]);
    assert.equal(parser.message.length, 0);
});

test("transferring an empty binary message cannot detach future parser storage", () => {
    const received: string[] = [];
    const parser = new FrameParser((frame: Frame) => {
        assert.equal(frame.opcode, 2);
        assert.ok(frame.data.buffer instanceof ArrayBuffer);
        const data = structuredClone(frame.data, {
            transfer: [frame.data.buffer],
        });
        received.push(hex(data));
    });
    parser.push(bytes("82008201418200820142"));
    assert.deepEqual(received, ["", "41", "", "42"]);
});

function rejects(hexInput: string, closeCode = 1002) {
    const parser = new FrameParser(() =>
        assert.fail("unexpected frame for " + hexInput),
    );
    const data = bytes(hexInput);
    assert.throws(
        () => {
            for (const b of data) parser.push(Uint8Array.of(b));
        },
        { closeCode },
        hexInput,
    );
    // A protocol failure is terminal, including when more bytes are queued.
    parser.push(bytes("810178"));
    assert.equal(parser.message.length, 0);
}

test("rejects masked, reserved, fragmented control and out-of-sequence frames at the header", () => {
    for (const input of [
        "8180",
        "89ff",
        "c100",
        "a200",
        "9800",
        "8000",
        "0000",
        "01008100",
        "02000100",
        "01008200",
        "0800",
        "0900",
        "0a00",
        "8801",
        "887e",
        "897f",
        "8a7e",
        "827e007d",
        "817f000000000000ffff",
        "827f8000000000000000",
    ])
        rejects(input);
    for (const op of [3, 4, 5, 6, 7, 11, 12, 13, 14, 15]) {
        rejects(hex(Uint8Array.of(128 | op, 0)));
        assert.throws(() => encodeFrame(op, bytes("")), { closeCode: 1002 });
    }
    for (const op of [8, 9, 10])
        assert.throws(() => encodeFrame(op, Buffer.alloc(126)), {
            closeCode: 1002,
        });
});

test("strict UTF-8 covers whole text messages and close reasons but leaves binary data alone", () => {
    for (const bad of [
        "80",
        "c080",
        "e08080",
        "eda080",
        "f4908080",
        "ff",
        "f09f98",
    ]) {
        const payload = bytes(bad);
        rejects(hex(Uint8Array.of(129, payload.length)) + bad, 1007);
        rejects(
            hex(Uint8Array.of(136, payload.length + 2, 3, 232)) + bad,
            1007,
        );
        assert.throws(() => encodeFrame(1, payload), { closeCode: 1007 });
    }
    rejects("0101e2800241ac", 1007);
    rejects("0101c28000", 1007);
    assert.deepEqual(parse(bytes("8103efbfbd8205efbbbfc080")), [
        { opcode: 1, data: "\ufffd" },
        { opcode: 2, data: Uint8Array.of(239, 187, 191, 192, 128) },
    ]);
});

const bomFrames =
    "8104efbbbf41" + // BOM + A
    "0101ef0001bb8002bf42" + // BOM split across three fragments, then B
    "810541efbbbf42" + // Interior U+FEFF
    "8106efbbbfefbfbd" + // BOM + encoded U+FFFD
    "880603e8efbbbf41"; // Close 1000, BOM + A

test("text messages and close reasons handle a leading BOM like Node WebSocket", async (t) => {
    const server = createServer();
    t.after(() => server.close());
    server.on("upgrade", (request, socket) => {
        t.after(() => socket.destroy());
        const accept = crypto
            .createHash("sha1")
            .update(
                request.headers["sec-websocket-key"] +
                    "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
            )
            .digest("base64");
        socket.write(
            "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n" +
                "Upgrade: websocket\r\nSec-WebSocket-Accept: " +
                accept +
                "\r\n\r\n",
        );
        socket.once("data", () => socket.end());
        socket.write(bytes(bomFrames));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const ws = new WebSocket("ws://127.0.0.1:" + address.port);
    const messages: string[] = [];
    ws.onmessage = (event) => messages.push(event.data);
    const [close] = await once(ws, "close", {
        signal: AbortSignal.timeout(5000),
    });
    assert.deepEqual(messages, ["A", "B", "A\ufeffB", "\ufffd"]);
    assert.equal(close.code, 1000);
    assert.equal(close.reason, "A");
    const frames = parse(
        ...Array.from(bytes(bomFrames), (b) => Uint8Array.of(b)),
    );
    assert.deepEqual(
        frames.map((f) => (f.opcode === 8 ? f.reason : f.data)),
        [...messages, close.reason],
    );
});

test("close payloads obey wire code ranges and the 123-byte UTF-8 limit", () => {
    for (const code of [
        0, 999, 1004, 1005, 1006, 1015, 1016, 2000, 2999, 5000, 65535,
    ]) {
        const payload = Buffer.alloc(2);
        payload.writeUInt16BE(code);
        rejects("8802" + hex(payload));
        assert.throws(() => closePayload(code), { closeCode: 1002 });
        assert.throws(() => encodeFrame(8, payload), { closeCode: 1002 });
    }
    assert.throws(() => encodeFrame(8, bytes("03")), { closeCode: 1002 });
    assert.throws(() => encodeFrame(8, bytes("03e8ff")), { closeCode: 1007 });
    const reason = "€".repeat(41);
    for (const code of [1000, 1003, 1007, 1011, 1012, 1013, 1014, 3000, 4999]) {
        const data = Buffer.alloc(125);
        data.writeUInt16BE(code);
        data.write(reason, 2);
        assert.equal(hex(closePayload(code, reason)), hex(data));
        assert.deepEqual(parse(bytes("887d"), data), [
            { opcode: 8, data: new Uint8Array(data), code, reason },
        ]);
    }
    assert.throws(() => closePayload(1000, reason + "!"), { closeCode: 1002 });
});

test("oversized declarations fail before payload allocation, including cumulative lengths", () => {
    for (const field of [
        "0000000100000000",
        "0020000000000001",
        "7fffffffffffffff",
    ])
        rejects("827f" + field, 1009);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(MAX_MESSAGE_BYTES + 1));
    rejects("827f" + hex(size), 1009);
    size.writeBigUInt64BE(BigInt(MAX_MESSAGE_BYTES));
    rejects("020101807f" + hex(size), 1009);
    const parser = new FrameParser(() => assert.fail("incomplete message"));
    parser.push(bytes("827f" + hex(size)));
    assert.equal(parser.message.length, 0);
    parser.push(bytes("ff"));
    assert.ok(parser.message.length < MAX_MESSAGE_BYTES);
    parser.stop();
    assert.equal(parser.message.length, 0);
    assert.throws(() => encodeFrame(2, new Uint8Array(MAX_MESSAGE_BYTES + 1)), {
        closeCode: 1009,
    });
});

test("empty fragments consume the fragment budget, control frames do not, FIN resets it", () => {
    const prefix = "0100" + "0000".repeat(MAX_FRAGMENTS - 2);
    assert.deepEqual(parse(bytes(prefix + "89008000" + prefix + "8000")), [
        { opcode: 9, data: new Uint8Array(0) },
        { opcode: 1, data: "" },
        { opcode: 1, data: "" },
    ]);
    rejects(prefix + "00008000", 1009);
});

test("the private compiled codec agrees with Node on the same byte vectors", () => {
    const source = `
        import {createKey, verifyAccept, encodeFrame, FrameParser, closePayload} from "nona:internal/websocket-wire";
        const key = createKey();
        console.log(key.length, key.slice(-2), verifyAccept("dGhlIHNhbXBsZSBub25jZQ==", "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
        const frame = encodeFrame(8, closePayload(1000, "ok"));
        console.log(frame[0], frame[1], frame[6] ^ frame[2], frame[7] ^ frame[3], frame[8] ^ frame[4], frame[9] ^ frame[5]);
        const parser = new FrameParser(f => console.log(f.opcode, f.opcode === 1 ? f.data : f.data.length, f.code, f.reason));
        parser.push(Buffer.from("827e007e", "hex"));
        parser.push(new Uint8Array(126));
        for (const b of Buffer.from("0101e28901ff800282ac880403e86f6b", "hex"))
            parser.push(Uint8Array.of(b));
        new FrameParser(f => console.log(f.opcode === 1 ? f.data : f.reason))
            .push(Buffer.from("${bomFrames}", "hex"));
        for (const input of ["817e0000", "827f0000000100000000", "8101ff", "880503e8eda080"]) {
            try { new FrameParser(() => {}).push(Buffer.from(input, "hex")); }
            catch (error) { console.log(error.closeCode); }
        }
    `;
    const result = runModulesOnHost({ "main.mjs": source }, "main.mjs", {
        gcStress: false,
        oracleSource: source.replace("nona:internal/websocket-wire", wireUrl),
    });
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.error, undefined);
    assert.equal(result.native.status, 0, result.native.stderr);
    assert.equal(result.native.stdout, result.oracle);
});
