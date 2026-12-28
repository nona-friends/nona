import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { compile } from "../src/compiler.js";
import { requireHostTarget } from "../src/target.js";
import { runModulesOnHost, runOnHost, type HostRun } from "./helpers/host.js";
import { runNative } from "./helpers/native.js";
import { runOracle } from "./helpers/oracle.js";

const fixtures = new URL("../../tests/fixtures/", import.meta.url);
let server: ChildProcess;
let ports: Record<string, number>;
const stopped = new AbortController();

interface PeerStats {
    connections: Record<string, number>;
    upgrades: string[];
    peak: number;
    active: number;
    frames: number;
    closes: number;
    pauses: number;
    errors: string[];
}
async function message<T>(): Promise<T> {
    const [value] = await once(server, "message", {
        signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(10_000)]),
    });
    return value;
}
before(async () => {
    if (process.env.GITHUB_ACTIONS === "true")
        assert.equal(process.versions.node, "26.9.0");
    server = spawn(
        process.execPath,
        [fileURLToPath(new URL("websocket-server.mjs", fixtures))],
        { stdio: ["ignore", "ignore", "inherit", "ipc"], windowsHide: true },
    );
    server.on("exit", () => stopped.abort());
    ports = await message();
});
after(async () => {
    if (!server || !server.pid || stopped.signal.aborted) return;
    const exit = once(server, "exit");
    const timer = setTimeout(() => server.kill(), 5000);
    try {
        if (server.connected) server.disconnect();
        assert.deepEqual(await exit, [0, null]);
    } finally {
        clearTimeout(timer);
    }
});

// The fixture counts raw sockets too, including failures before an upgrade.
// Allow the peer's last TCP close notification to catch up with process exit.
async function report() {
    for (let attempt = 0; ; attempt++) {
        const reply = message<PeerStats>();
        server.send("report");
        const stats = await reply;
        assert.deepEqual(stats.errors, []);
        if (!stats.active) return stats;
        assert.ok(attempt < 100, JSON.stringify(stats));
        await delay(20);
    }
}

function program(body: string) {
    return `const base = 'ws://127.0.0.1:${ports.http}';
(async () => {
${body}
})().catch(e => { console.log('FAIL', e.name, e.message); process.exitCode = 1; });`;
}
function output(run: HostRun) {
    assert.ifError(run.error);
    assert.equal(run.signal, null, run.stdout + run.stderr);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(run.stderr, "");
    return run.stdout;
}
async function compare(source: string, expected: string, gcStress = false) {
    const native = runOnHost(source, {
        gcStress,
        timeoutMs: gcStress ? 900_000 : 20_000,
    });
    const stats = await report();
    const oracle = runOracle(source);
    const peer = await report();
    assert.equal(output(oracle), expected);
    assert.equal(output(native), oracle.stdout);
    assert.deepEqual(stats.upgrades, peer.upgrades);
    assert.equal(stats.frames, peer.frames);
    assert.equal(stats.closes, peer.closes);
    return stats;
}

const exchange = String.raw`
const ws = new WebSocket(base + '/exchange', ['chat', 'v2']);
console.log('initial', ws.readyState, ws.binaryType, ws.url === base + '/exchange', ws.bufferedAmount);
try { ws.send('early'); } catch (e) { console.log(e.name); }
ws.addEventListener('open', function(e) {
  console.log(e.type, ws.readyState, ws.protocol, ws.extensions === '', e.target === ws, this === ws);
}, {once:true});
ws.onopen = () => console.log('handler', ws.readyState);
ws.onmessage = async e => {
  console.log(e.type, ws.readyState, e.origin === base, e.currentTarget === ws);
  if (typeof e.data === 'string') {
    console.log('text', e.data);
    if (e.data === 'head') {
      const b = new Uint8Array([7, 8, 9]);
      ws.send('€');
      ws.send(new Blob([new Uint8Array([0, 255, 128])]));
      ws.send(b.buffer);
      ws.send(b.subarray(1));
      ws.send(new DataView(b.buffer, 0, 2));
      ws.send('end');
      console.log('queued', ws.bufferedAmount);
    }
  } else if (e.data instanceof Blob) {
    ws.binaryType = 'arraybuffer';
    console.log('blob', e.data.size, new Uint8Array(await e.data.arrayBuffer()).join(','));
    ws.send('next');
  } else {
    console.log(ws.binaryType, e.data instanceof ArrayBuffer, new Uint8Array(e.data).join(','));
    ws.close(3001, 'bye€');
    console.log('closing', ws.readyState);
  }
};
ws.onerror = () => console.log('unexpected error');
ws.onclose = e => console.log(e.type, ws.readyState, e.code, e.reason, e.wasClean, ws.bufferedAmount);
`;
const exchangeTrace = `initial 0 blob true 0
InvalidStateError
open 1 v2 true true true
handler 1
message 1 true true
text head
queued 16
message 1 true true
text a€z
message 1 true true
blob 3 0,254,1
message 1 true true
arraybuffer true 4,0,255
closing 2
close 3 3001 bye€ true 0
`;

test("WebSocket: upgrade head, ordered masked sends, fragmented UTF-8, pong and local close", async () => {
    const stats = await compare(program(exchange), exchangeTrace);
    assert.deepEqual(stats.upgrades, ["/exchange"]);
    assert.equal(stats.frames, 9);
    assert.equal(stats.closes, 1);
});

test("WebSocket: awaiting open can set binaryType and listen for the upgrade head", async () => {
    const stats = await compare(
        program(`
const ws = new WebSocket(base + '/await-open');
ws.onerror = () => console.log('unexpected error');
ws.onclose = e => console.log(e.type, e.code, e.wasClean);
await new Promise(resolve => ws.addEventListener('open', resolve, {once: true}));
console.log('open', ws.readyState);
await Promise.resolve();
ws.binaryType = 'arraybuffer';
ws.onmessage = e => console.log(e.type, e.data instanceof ArrayBuffer, new Uint8Array(e.data).join(','));
`),
        "open 1\nmessage true 0,254,1\nclose 1000 true\n",
    );
    assert.deepEqual(stats.upgrades, ["/await-open"]);
    assert.equal(stats.closes, 1);
});

const trace = String.raw`
async function trace(name, url, protocols, pending) {
  const ws = new WebSocket(url, protocols);
  console.log(name, ws.readyState);
  const closed = new Promise(resolve => {
    ws.onopen = e => console.log(e.type, ws.readyState);
    ws.onmessage = e => console.log(e.type, ws.readyState, e.data);
    ws.onerror = e => console.log(e.type, ws.readyState, e.target === ws);
    ws.onclose = e => {
      console.log(e.type, ws.readyState, e.code, JSON.stringify(e.reason), e.wasClean);
      resolve();
    };
  });
  if (pending) {
    const response = await fetch(pending);
    console.log(await response.text(), ws.readyState);
    ws.close();
    console.log('returned', ws.readyState);
  }
  return closed;
}
`;
const failed = 'error 3 true\nclose 3 1006 "" false\n';
test("WebSocket: immediate close before socket assignment exits without a late lookup error", () => {
    // Native .invalid lookups fail locally on the first deferred connect.
    // Let the process exit naturally so an unhandled socket error fails the test.
    const source = `
const ws = new WebSocket('ws://test.invalid');
ws.onerror = e => console.log(e.type, ws.readyState, e.target === ws);
ws.onclose = e => console.log(e.type, ws.readyState, e.code, JSON.stringify(e.reason), e.wasClean);
ws.close();
console.log('returned', ws.readyState);
`;
    assert.equal(
        output(runOnHost(source, { gcStress: false, timeoutMs: 20_000 })),
        `${failed}returned 2\n`,
    );
});

test("WebSocket: rejects HTTP failure, wrong accept and protocol, malformed frames, abrupt EOF and setup close", async () => {
    const paths = [
        "reject",
        "bad-accept",
        "bad-protocol",
        "missing-protocol",
        "masked",
        "utf8",
        "abrupt",
    ];
    const stats = await compare(
        program(
            trace +
                `
for (const path of ${JSON.stringify(paths)}) {
  await trace(path, base + '/' + path, path.endsWith('protocol') ? ['chat', 'v2'] : []);
}
await trace('stall', base + '/stall', [], 'http://127.0.0.1:${ports.http}/pending');
`,
        ),
        `reject 0
${failed}bad-accept 0
${failed}bad-protocol 0
${failed}missing-protocol 0
${failed}masked 0
open 1
${failed}utf8 0
open 1
${failed}abrupt 0
open 1
message 1 last
${failed}stall 0
pending 0
${failed}returned 2
`,
    );
    assert.deepEqual(
        stats.upgrades,
        [...paths, "stall"].map((path) => "/" + path),
    );
    assert.equal(stats.closes, 2);
});

test("WebSocket: wss checks trust and identity, acknowledges Close and delivers the head before TLS shutdown", async () => {
    const root = fileURLToPath(new URL("tls/chain/root.pem", fixtures));
    // agent:false creates a fresh Agent. Supply the test CA in this native
    // child, leaving the original TLS connection and identity checks intact.
    const trust = `import https from 'node:https';
const connect = https.Agent.prototype.createConnection;
let coalesced = false;
https.Agent.prototype.createConnection = function(options, callback) {
  const socket = connect.call(this, {...options, ca: ${JSON.stringify(readFileSync(root, "utf8"))}}, callback);
  if (options.pathname === '/secure-abrupt') socket.once('secureConnect', () => {
    // Deliver the decrypted response and close_notify in the same turn,
    // as in a single TCP read, regardless of loopback packet boundaries.
    const engine = socket._engine;
    const {onData, onCloseNotify} = engine;
    const chunks = [];
    engine.onData = bytes => chunks.push(bytes);
    engine.onCloseNotify = () => {
      onData(Buffer.concat(chunks));
      coalesced = socket.isPaused();
      onCloseNotify();
    };
  });
  return socket;
};
`;
    const body =
        trace +
        `
await trace('untrusted', 'wss://127.0.0.1:${ports.untrusted}/secure', []);
await trace('wrong-host', 'wss://127.0.0.1:${ports.wrong}/secure', []);
await trace('trusted', 'wss://127.0.0.1:${ports.https}/secure', []);
await trace('shutdown', 'wss://127.0.0.1:${ports.https}/secure-abrupt', []);
`;
    const check =
        "if (!coalesced) throw new Error('missing coalesced shutdown');";
    const previous = process.env.NODE_EXTRA_CA_CERTS;
    process.env.NODE_EXTRA_CA_CERTS = root;
    try {
        const { native, oracleRun } = runModulesOnHost(
            { "main.mjs": trust + program(body + check) },
            "main.mjs",
            { gcStress: false, oracleSource: program(body) },
        );
        assert.equal(
            output(oracleRun),
            `untrusted 0
${failed}wrong-host 0
${failed}trusted 0
open 1
message 1 secure
close 3 1000 "ok" true
shutdown 0
open 1
message 1 last
${failed}`,
        );
        assert.equal(output(native), oracleRun.stdout);
    } finally {
        if (previous === undefined) delete process.env.NODE_EXTRA_CA_CERTS;
        else process.env.NODE_EXTRA_CA_CERTS = previous;
    }
    const stats = await report();
    assert.deepEqual(stats.connections, { untrusted: 2, wrong: 2, https: 4 });
    assert.deepEqual(stats.upgrades, [
        "/secure",
        "/secure-abrupt",
        "/secure",
        "/secure-abrupt",
    ]);
    assert.equal(stats.closes, 2);
});

const timers = `function timers() {
  return process.getActiveResourcesInfo().filter(name => name === 'Timeout').length;
}`;
test("WebSocket: slow reader drains in order, gets a Pong after Close and releases the queue on overflow", async (t) => {
    const source = program(
        timers +
            String.raw`
await new Promise(resolve => {
  const ws = new WebSocket(base + '/slow');
  let blocked = false, drained = false;
  ws.onopen = () => {
    const bytes = new Uint8Array(65536);
    // Observe the actual transport only during this synchronous burst.
    // The peer stays paused until we send a separate HTTP request.
    const proto = process.getBuiltinModule('node:net').Socket.prototype;
    const write = proto.write;
    proto.write = function(data, encoding, callback) {
      const ok = write.call(this, data, encoding, callback);
      if (ok === false && this.writableNeedDrain) {
        blocked = true;
        this.once('drain', () => { drained = true; });
      }
      return ok;
    };
    let count = 0;
    try {
      while (count < 4 || (!blocked && count < 255)) {
        ws.send(bytes.fill(++count));
        if (count <= 4) console.log('queued', ws.bufferedAmount);
      }
      // Queue one more frame behind the blocked write, within 16 MiB.
      ws.send(bytes.fill(++count));
    } finally {
      proto.write = write;
    }
    bytes.fill(0);
    console.log('writing', timers(), blocked, ws.bufferedAmount);
    process.getBuiltinModule('node:http').get(
      'http://127.0.0.1:${ports.http}/resume/' + count, {agent:false}, res => res.resume());
  };
  ws.onmessage = e => {
    console.log(e.data, drained, ws.bufferedAmount, timers());
    ws.close(1000);
    console.log('closing', timers());
  };
  ws.onerror = () => console.log('unexpected error');
  ws.onclose = e => {
    console.log('closed', e.code, e.wasClean, ws.bufferedAmount, timers());
    resolve();
  };
});
// The first Blob read yields, so all entries share one small payload and
// remain queued in the same turn, independent of kernel send-buffer sizes.
const ws = new WebSocket(base + '/overflow');
ws.onerror = () => console.log('overflow', ws.readyState);
ws.onclose = e => console.log('closed', e.code, e.wasClean, ws.bufferedAmount, timers());
ws.onopen = () => {
  const block = new Blob([new Uint8Array(65536)]);
  for (let i = 0; i < 256; i++) ws.send(block);
  console.log('limit', ws.readyState, ws.bufferedAmount, timers());
  ws.send('!');
};
`,
    );
    // A leaked 30 s setup/write/close deadline cannot expire into a pass.
    const native = runOnHost(source, { gcStress: false, timeoutMs: 20_000 });
    const stats = await report();
    assert.equal(
        output(native),
        `queued 65536
queued 131072
queued 196608
queued 262144
writing 1 true ${(stats.frames - 2) * 65536}
drained true 0 0
closing 1
closed 1000 true 0 0
limit 1 16777216 1
overflow 3
closed 1006 false 0 0
`,
    );
    assert.deepEqual(stats.upgrades, ["/slow", "/overflow"]);
    assert.ok(stats.pauses > 1);
    assert.ok(stats.frames >= 7); // At least five data frames, Close and Pong.
    assert.equal(stats.closes, 1);
    t.diagnostic(JSON.stringify({ trace: native.stdout, stats }));
});

const hosted =
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted";
const mib = 1024 * 1024;
const frameBytes = 16384;

// Use the same receiver for short cycles and sustained delivery. Sample real
// ArrayBuffer allocations independently of the explicit retain-all control.
function receiver(watermark: boolean) {
    const inspect = watermark
        ? String.raw`
const status = readFileSync('/proc/self/status', 'utf8');
const match = /^VmHWM:\s+(\d+)\s+kB$/m.exec(status);
if (!match) throw new Error('missing VmHWM');
const metrics = {rssKiB:Number(match[1])};
`
        : String.raw`
// Only the short cycle probe adds allocation pressure. The extra connection
// ends the job keeping weak targets alive. Require a real collection.
for (let i = 0; i < 16; i++) new ArrayBuffer(1024 * 1024);
if (sentinel.deref() !== undefined) throw new Error('no collection');
let liveBytes = 0;
for (const ref of refs) {
  const buffer = ref.deref();
  if (buffer) liveBytes += buffer.byteLength;
}
const metrics = {liveBytes};
`;
    const source =
        (watermark ? "import {readFileSync} from 'node:fs';\n" : "") +
        program(
            timers +
                String.raw`
const cycles = Number(process.env.NONA_WS_CYCLES);
const count = Number(process.env.NONA_WS_FRAMES);
const retain = process.env.NONA_WS_RETAIN === '1';
const kept = [], refs = ${watermark ? "null" : "[]"};
let total = 0, backingBytes = 0, opened = 0, deadlines = 0;
function sample() {
  const bytes = process.memoryUsage().arrayBuffers;
  backingBytes = Math.max(backingBytes, bytes);
  return bytes;
}
function cycle(frames, measured) {
  return new Promise((resolve, reject) => {
    let seen = 0;
    const ws = new WebSocket(base + '/stream?count=' + frames);
    ws.binaryType = 'arraybuffer';
    if (timers() === 1) deadlines++;
    ws.onopen = () => {
      if (timers() !== 0) reject(new Error('setup timer'));
      opened++;
    };
    ws.onmessage = e => {
      const bytes = new Uint8Array(e.data);
      if (!(e.data instanceof ArrayBuffer) || bytes.length !== ${frameBytes} ||
          new DataView(e.data).getUint32(0) !== seen || bytes[bytes.length - 1] !== 0xa5)
        return reject(new Error('bad frame ' + seen));
      seen++;
      if (measured) {
        total += bytes.length;
        if (retain) kept.push(e.data);
        if (refs) refs.push(new WeakRef(e.data));
        if (seen === 1 || seen % 32 === 0) sample();
      }
      if (seen === frames) {
        ws.close(1000);
        if (timers() === 1) deadlines++;
      }
    };
    ws.onerror = () => reject(new Error('socket error'));
    ws.onclose = e => {
      if (seen !== frames || !e.wasClean || e.code !== 1000 ||
          ws.bufferedAmount !== 0 || timers() !== 0) reject(new Error('cleanup'));
      resolve();
    };
  });
}
await cycle(1, false);
const baseline = sample();
for (let i = 0; i < cycles; i++) await cycle(count, true);
const sentinel = refs && new WeakRef({});
await cycle(1, false);
const finalBytes = sample();
${inspect}
// Keep every selected message live through the retry and both measurements.
let retained = 0;
for (const buffer of kept) retained += buffer.byteLength;
console.log(JSON.stringify({total, retained, opened, deadlines, timers:timers(),
  baseline, backingBytes, finalBytes, ...metrics}));
`,
        );
    const result = compile(source, {
        fileName: "websocket-receiver.mjs",
        module: true,
        target: requireHostTarget(),
        gcStress: false,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    return result.image;
}

async function measure(
    image: Uint8Array,
    cycles: number,
    frames: number,
    retain: boolean,
) {
    const bytes = cycles * frames * frameBytes;
    const native = runNative(
        image,
        bytes >= 8 * mib ? 120_000 : 20_000,
        false,
        {
            NONA_WS_CYCLES: String(cycles),
            NONA_WS_FRAMES: String(frames),
            NONA_WS_RETAIN: retain ? "1" : "0",
        },
    );
    const stats = await report();
    assert.ifError(native.error);
    assert.equal(native.signal, null);
    const context = native.stdout.toString() + native.stderr.toString();
    assert.equal(native.status, 0, context);
    assert.equal(native.stderr.toString(), "", context);
    const sample = JSON.parse(native.stdout.toString());
    assert.equal(sample.total, bytes, context);
    assert.equal(sample.retained, retain ? bytes : 0, context);
    assert.equal(sample.opened, cycles + 2, context);
    assert.equal(sample.deadlines, 2 * (cycles + 2), context);
    assert.equal(sample.timers, 0, context);
    assert.equal(stats.connections.http, cycles + 2);
    assert.equal(stats.closes, cycles + 2);
    // A final TCP close may overlap the next accept, never all prior cycles.
    assert.ok(stats.peak >= 1 && stats.peak <= 2, JSON.stringify(stats));
    for (const key of ["baseline", "backingBytes", "finalBytes"])
        assert.ok(
            Number.isSafeInteger(sample[key]) && sample[key] > 0,
            context,
        );
    if (retain) assert.ok(sample.finalBytes >= bytes, context);
    return { ...sample, peakSockets: stats.peak, activeSockets: stats.active };
}

test("WebSocket: repeated cycles release sockets and timers and exit with bounded backing storage", async (t) => {
    const image = receiver(false);
    for (const retain of [false, true]) {
        const sample = await measure(image, 6, 2, retain);
        t.diagnostic(JSON.stringify(sample));
        assert.equal(sample.liveBytes, sample.retained);
        assert.ok(sample.backingBytes - sample.baseline <= 8 * mib);
    }
});

test(
    "WebSocket: sustained discard stays bounded against retain-all (hosted Linux x64)",
    {
        skip: !hosted || process.platform !== "linux" || process.arch !== "x64",
    },
    async (t) => {
        // As in the fetch witness, measure the image's own VmHWM, avoiding the
        // Node compiler's pre-exec high-water mark. Use one image in fresh processes.
        const image = receiver(true);
        const samples: Record<
            string,
            { rssKiB: number; backingBytes: number }[]
        > = {
            small: [],
            large: [],
            retained: [],
        };
        for (let round = 0; round < 3; round++) {
            for (const [name, size, retain] of [
                ["small", 8, false],
                ["large", 30, false],
                ["retained", 30, true],
            ] as const) {
                const sample = await measure(
                    image,
                    1,
                    (size * mib) / frameBytes,
                    retain,
                );
                t.diagnostic(JSON.stringify({ round, name, ...sample }));
                assert.ok(
                    Number.isSafeInteger(sample.rssKiB) && sample.rssKiB > 0,
                );
                samples[name]!.push(sample);
            }
        }
        // Both metrics must distinguish deliberate retention by at least half
        // the 22 MiB delta. Discard gets the same 8 MiB GC allowance as fetch.
        for (const [key, unit] of [
            ["rssKiB", 1024],
            ["backingBytes", 1],
        ] as const) {
            const median = (name: string) =>
                samples[name]!.map((s) => s[key] * unit).sort(
                    (a, b) => a - b,
                )[1]!;
            const baseline = median("small");
            const control = median("retained") - baseline;
            const growth = median("large") - baseline;
            assert.ok(
                control >= 11 * mib,
                key + " insensitive control: " + control,
            );
            assert.ok(growth <= 8 * mib, key + " discard growth: " + growth);
        }
    },
);

test(
    "WebSocket: ordered Blob and fragmented message ownership under GC stress (hosted)",
    {
        skip: !hosted,
    },
    async (t) => {
        assert.notEqual(process.env.NONA_GC_STRESS, "off");
        // The normal exchange above is the matching control. Verify that a
        // collection actually intervenes between the first and last messages.
        const probe = String.raw`
if (process.versions.nona) {
  let marker;
  ws.addEventListener('message', e => {
    if (e.data === 'head') marker = new WeakRef({});
    if (e.data instanceof ArrayBuffer && marker.deref() !== undefined)
      console.log('missing collection during exchange');
  });
}
`;
        const stats = await compare(
            program(exchange + probe),
            exchangeTrace,
            true,
        );
        assert.equal(stats.frames, 9);
        assert.equal(stats.closes, 1);
        t.diagnostic(
            JSON.stringify({
                node: process.version,
                target: requireHostTarget(),
                stats,
            }),
        );
    },
);
