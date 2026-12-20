import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost, executionFailure } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";
import { EventEmitter } from "node:events";
import { httpModuleSource } from "../src/frontend/http-module.js";

const configuration = String.raw`
const http = process.getBuiltinModule('node:http');
for (const options of [{}, {requestTimeout: 1200}, {requestTimeout: 0},
    {headersTimeout: 0}, {headersTimeout: 1200, requestTimeout: 0}]) {
    const s = http.createServer(options);
    console.log(s.headersTimeout, s.requestTimeout, s.connectionsCheckingInterval);
}
for (const key of ['headersTimeout', 'requestTimeout', 'connectionsCheckingInterval']) {
    for (const value of [null, '1', -1, 0.5, NaN, Infinity, 0, 123]) {
        try { http.createServer({[key]: value}); console.log(key, String(value), 'ok'); }
        catch (e) { console.log(key, String(value), e.name, e.code); }
    }
}
try { http.createServer({requestTimeout: 1, headersTimeout: 2}); }
catch (e) { console.log(e.code); }
const unreferenced = http.createServer();
unreferenced.listen(0, '127.0.0.1', () => { unreferenced.unref(); console.log('unreferenced listener'); });
`;

// Execute the production checker/list methods with a manual monotonic clock
// and scheduler. This observes cancelled, unreferenced callbacks that public
// active-resource inventories cannot see, and makes reentrancy deterministic.
function checkerFixture() {
    let now = 0,
        nextTimer = 1;
    const timers = new Map<number, () => void>();
    const periods: number[] = [];
    class Transport extends EventEmitter {
        listening = false;
        _connections = new Set();
        listen(fail = false) {
            if (fail) throw new Error("listen failed");
            this.listening = true;
            this.emit("listening");
        }
        close() {
            this.listening = false;
        }
    }
    class Socket extends EventEmitter {
        destroyed = false;
        writable = true;
        bytesWritten = 999; // Previous responses must not suppress a 408.
        writes: string[] = [];
        write(text: string) {
            this.writes.push(text);
        }
        destroy(error?: Error) {
            this.destroyed = true;
            if (error) this.emit("error", error);
            this.emit("close");
        }
    }
    const section = httpModuleSource
        .slice(
            httpModuleSource.indexOf("function receiveTimeoutOption("),
            httpModuleSource.indexOf("// ---- Agent "),
        )
        .replaceAll("export ", "");
    const { Server, ServerConnection } = new Function(
        "net",
        "IncomingMessage",
        "ServerResponse",
        "receiveNow",
        "receiveInterval",
        "clearInterval",
        "codedError",
        "invalidArgType",
        section + "; return {Server, ServerConnection};",
    )(
        { Server: Transport },
        class {},
        class {},
        () => now,
        (callback: () => void, delay: number) => {
            periods.push(delay);
            const id = nextTimer++;
            timers.set(id, callback);
            return id;
        },
        (id: number) => timers.delete(id),
        (code: string, message: string) =>
            Object.assign(new Error(message), { code }),
        () => new TypeError(),
    );
    const server = new Server({ headersTimeout: 100, requestTimeout: 200 });
    function connection() {
        const socket = new Socket();
        const connection = new ServerConnection(server, socket);
        return { socket, connection };
    }
    return {
        server,
        connection,
        timers,
        periods,
        advance(value: number) {
            now = value;
        },
    };
}

test("receive checker detaches cancelled state, failed listen and reentrant expirations", () => {
    const f = checkerFixture(),
        s = f.server;
    assert.throws(() => s.listen(true));
    assert.equal(f.timers.size, 0);
    s.connectionsCheckingInterval = 5;
    s.listen();
    assert.deepEqual(f.periods, [5]);
    s.connectionsCheckingInterval = 10;
    assert.deepEqual(f.periods, [5]);
    const oldState = s._receiveChecker;
    const oldCallback = f.timers.get(s._receiveTimer)!;
    const first = f.connection(),
        second = f.connection();
    f.advance(150);
    const errors: string[] = [];
    s.on("clientError", (error: Error & { code: string }, socket: unknown) => {
        errors.push(error.code);
        if (socket === second.socket) {
            // First entry was in the same expiration snapshot; complete and
            // reuse it synchronously before the checker delivers its error.
            first.connection.clearReceive();
            first.connection.startReceive();
            second.connection.fail(error);
        }
    });
    oldCallback();
    assert.deepEqual(errors, ["ERR_HTTP_REQUEST_TIMEOUT"]);
    assert.equal(s._receiveCount, 1);
    assert.equal(first.socket.destroyed, false);
    first.connection.clearReceive();
    s.close();
    assert.equal(f.timers.size, 0);
    assert.equal(oldState.server, null);
    s.listen();
    assert.deepEqual(f.periods, [5, 10]);
    const fresh = f.connection();
    f.advance(500);
    oldCallback();
    assert.equal(fresh.connection.stopped, false);
    assert.equal(s._receiveCount, 1);
    fresh.socket.destroy();
    assert.equal(s._receiveCount, 0);
    s.close();
    assert.equal(f.timers.size, 0);
});

test("receive timeout is reported once when clientError asynchronously destroys with the error", async () => {
    const f = checkerFixture(),
        s = f.server;
    s.listen();
    const { socket } = f.connection();
    const events: string[] = [];
    s.on("clientError", (error: Error & { code: string }) => {
        events.push(error.code);
        if (events.length === 1) setImmediate(() => socket.destroy(error));
    });
    socket.on("error", () => events.push("socket error"));
    socket.on("close", () => events.push("socket close"));
    try {
        f.advance(150);
        f.timers.get(s._receiveTimer)!();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(events, [
            "ERR_HTTP_REQUEST_TIMEOUT",
            "socket error",
            "socket close",
        ]);
        assert.equal(s._receiveCount, 0);
        assert.deepEqual(socket.writes, []);
    } finally {
        s.close();
    }
    assert.equal(f.timers.size, 0);
});

test("receive timeout uses current response state and terminal handling is idempotent", () => {
    const f = checkerFixture(),
        s = f.server;
    s.listen();
    const { socket, connection } = f.connection();
    f.advance(150);
    f.timers.get(s._receiveTimer)!();
    assert.equal(socket.writes.length, 1);
    assert.match(socket.writes[0]!, /^HTTP\/1.1 408/);
    assert.equal(socket.destroyed, true);
    assert.equal(s._receiveCount, 0);
    connection.fail(
        Object.assign(new Error(), { code: "ERR_HTTP_REQUEST_TIMEOUT" }),
    );
    assert.equal(socket.writes.length, 1);
    const started = f.connection();
    (started.socket as any)._httpMessage = {
        _headerSent: true,
        _cancelWrites() {},
        emit() {},
    };
    f.advance(500);
    f.timers.get(s._receiveTimer)!();
    assert.deepEqual(started.socket.writes, []);
    assert.equal(started.socket.destroyed, true);
    assert.equal(s._receiveCount, 0);
    s.close();
});

// The same raw TCP conversation runs in Node 26 and the native runtime. Timers
// select broad phases; assertions concern state/event counts rather than exact
// elapsed times. In particular, a complete reception waiting for its response
// must survive several checker turns. No DNS or filesystem pool participates.
const conversation = String.raw`
const http = process.getBuiltinModule('node:http');
const net = process.getBuiltinModule('node:net');
const native = typeof process.versions.nona === 'string';
// Public clocks are writable; receive deadlines must use the internal clock.
performance.now = () => 0;
const D = 1200, tick = 40;
const cases = ['silent', 'first-byte', 'headers', 'fixed', 'chunked',
    'terminal-chunk', 'trailers', 'disabled', 'headers-disabled',
    'request-disabled', 'enable', 'disable', 'invalid-property',
    'reuse', 'idle-reuse', 'reuse-expire', 'pipeline', 'delayed', 'early', 'started-response',
    'owned', 'recover', 'peer-eof', 'peer-reset', 'upgrade', 'connect', 'relisten'];
let index = 0;
function check(value, message) { if (!value) throw new Error(cases[index] + ': ' + message); }
function run() {
    if (index === cases.length) { console.log('clean exit'); return; }
    const name = cases[index];
    let client = null, peer = null, wire = '', requests = [], events = [], timers = [];
    let errors = 0, clientCloses = 0, peerCloses = 0, responseFinishes = 0;
    let customAlive = false, settled = false;
    const custom = name === 'owned' || name === 'recover';
    const server = http.createServer({headersTimeout: D, requestTimeout: 2 * D,
        connectionsCheckingInterval: tick}, (req, res) => {
        const r = {req, end: 0, close: 0, aborted: 0, error: 0};
        requests.push(r);
        events.push('request');
        req.on('end', () => { r.end++; events.push('end');
            check(req.complete, 'end complete');
            if (name !== 'early' && name !== 'delayed' && name !== 'started-response') res.end('ok');
        });
        req.on('aborted', () => { r.aborted++; events.push('aborted'); });
        req.on('error', e => { r.error++; check(e.code === 'ECONNRESET', 'request error code'); events.push('error'); });
        req.on('close', () => { r.close++; events.push('close'); });
        req.resume();
        res.on('finish', () => { responseFinishes++; });
        if (name === 'early') res.end('early');
        if (name === 'started-response') res.write('partial');
        if (name === 'delayed') later(() => res.end('delayed'), 2 * D);
    });
    function later(fn, delay) { const t = setTimeout(fn, delay); timers.push(t); return t; }
    function head(path, framing) { return 'POST /' + path + ' HTTP/1.1\r\nHost: local\r\n' + framing + '\r\n'; }
    function get(path) { return 'GET /' + path + ' HTTP/1.1\r\nHost: local\r\n\r\n'; }
    function tracking(expected) {
        if (native) check(server._receiveCount === expected, 'active reception count ' + server._receiveCount);
    }
    function finish() {
        check(!settled, 'duplicate finish'); settled = true;
        for (const t of timers) clearTimeout(t);
        setTimeout(() => {
            check(clientCloses === 1 && peerCloses === 1, 'socket close counts');
            tracking(0);
            if (native) check(server._receiveHead === null && server._receiveTimer === null, 'checker cleanup');
            for (const r of requests) {
                // Node removes the request from its incoming queue when an
                // early response finishes, even if the body is still partial.
                if (name === 'early') {
                    check(!r.req.complete && r.end === 0 && r.close === 0 && r.aborted === 0 && r.error === 0, 'early response event ownership');
                    continue;
                }
                check(r.end <= 1 && r.close === 1 && r.aborted <= 1 && r.error <= 1, 'request terminal counts');
                check(r.req.complete ? r.end === 1 && r.aborted === 0 : r.end === 0 && r.aborted === 1, 'completion/abort');
            }
            const statuses = wire.match(/HTTP\/1.1 [0-9]+/g) || [];
            const normal = ['disabled', 'headers-disabled', 'request-disabled', 'disable',
                'invalid-property', 'reuse', 'idle-reuse', 'pipeline', 'delayed', 'relisten'].indexOf(name) >= 0;
            if (normal) {
                check(statuses.join(',') === ((name === 'reuse' || name === 'idle-reuse' || name === 'pipeline') ? 'HTTP/1.1 200,HTTP/1.1 200' : 'HTTP/1.1 200'), 'successful responses ' + statuses);
                check(errors === 0, 'no timeout');
            } else if (name === 'recover') check(errors === 1 && statuses.join(',') === 'HTTP/1.1 200,HTTP/1.1 200', 'custom listener can finish reception and reuse');
            else if (name === 'early' || name === 'reuse-expire') check(statuses.join(',') === 'HTTP/1.1 200,HTTP/1.1 408', '408 after prior response');
            else if (name === 'started-response') check(statuses.join(',') === 'HTTP/1.1 200', 'no second status after response started');
            else if (name === 'owned') check(errors === 1 && customAlive && statuses.length === 0, 'custom ownership');
            else if (name !== 'upgrade' && name !== 'connect' && name !== 'peer-eof' && name !== 'peer-reset')
                check(statuses.join(',') === 'HTTP/1.1 408', 'default 408 ' + statuses);
            if (name !== 'early' && requests.length && !requests[requests.length - 1].req.complete) {
                const abortAt = events.indexOf('aborted'), errorAt = events.indexOf('error'), closeAt = events.lastIndexOf('close');
                check(abortAt >= 0 && errorAt > abortAt && closeAt > errorAt, 'abort/error/close order');
            }
            console.log(name, 'ok', requests.map(r => [r.req.complete, r.end, r.aborted, r.error, r.close].join(':')).join(','));
            index++; run();
        }, tick * 2);
    }
    if (custom) server.on('clientError', (error, socket) => {
        errors++; check(error.code === 'ERR_HTTP_REQUEST_TIMEOUT' && error.message === 'Request timeout', 'timeout error');
        tracking(0);
        if (name === 'recover') {
            later(() => client.write('b' + get('next')), 3 * tick);
            return;
        }
        later(() => { customAlive = !socket.destroyed; socket.destroy(error); }, 3 * tick);
    });
    server.on('connection', socket => {
        peer = socket;
        socket.on('error', () => {});
        socket.on('close', () => { peerCloses++; });
    });
    for (const event of ['upgrade', 'connect']) server.on(event, (req, socket, rest) => {
        tracking(0); check(req.complete, 'handoff complete');
        later(() => { check(!socket.destroyed, 'upgrade retained'); socket.destroy(); }, 2 * D);
    });
    if (['disabled', 'enable', 'invalid-property'].indexOf(name) >= 0) server.headersTimeout = server.requestTimeout = 0;
    if (name === 'headers-disabled' || name === 'fixed' || name === 'chunked' || name === 'terminal-chunk' || name === 'trailers' || name === 'early' || name === 'started-response') {
        server.headersTimeout = 0; server.requestTimeout = D;
    }
    if (name === 'request-disabled') { server.headersTimeout = D; server.requestTimeout = 0; }
    if (name === 'headers-disabled') server.requestTimeout = 3 * D;
    if (name === 'peer-eof' || name === 'peer-reset') server.requestTimeout = D;
    function listen() {
        server.listen(0, '127.0.0.1', () => {
            if (name === 'relisten' && !server.retried) {
                server.retried = true;
                server.close(() => { if (native) check(server._receiveTimer === null, 'first checker stopped'); listen(); });
                return;
            }
            client = net.connect(server.address().port, '127.0.0.1');
            client.on('error', () => {});
            client.on('data', chunk => {
                wire += chunk.toString();
                if ((name === 'reuse' || name === 'idle-reuse' || name === 'reuse-expire') && wire.indexOf('ok') >= 0 && !client.followup) {
                    client.followup = true; tracking(0);
                    // Complete first request near its deadline, wait past that
                    // deadline, then complete the second within its own budget.
                    if (name === 'idle-reuse') later(() => { tracking(0); client.write(get('second')); }, 2 * D);
                    else {
                        client.write('GET /second HTTP/1.1\r\n');
                        if (name !== 'reuse-expire') later(() => client.write('Host: local\r\n\r\n'), D / 2);
                    }
                }
                const count = (wire.match(/HTTP\/1.1 200/g) || []).length;
                const expected = name === 'reuse' || name === 'idle-reuse' || name === 'reuse-expire' || name === 'recover' || name === 'pipeline' ? 2 : 1;
                if (count === expected && wire.endsWith(name === 'delayed' ? 'delayed' : 'ok') &&
                    ['early', 'started-response'].indexOf(name) < 0) client.end();
            });
            client.on('close', () => { clientCloses++; server.close(finish); });
            client.on('connect', () => {
                later(() => { throw new Error(name + ': guard timeout'); }, 8 * D);
                if (name === 'silent' || name === 'owned') return;
                if (name === 'recover') { client.write(head(name, 'Content-Length: 2\r\n') + 'a'); return; }
                if (name === 'first-byte') {
                    later(() => client.write('GET /first HTTP/1.1\r\n'), D * 0.7);
                    later(() => check(!client.destroyed, 'first byte resets acceptance deadline'), D * 1.3); return;
                }
                if (name === 'headers') {
                    client.write('GET /slow HTTP/1.1\r\n');
                    later(() => client.write('X-A: a\r\n'), D / 2); return;
                }
                if (name === 'fixed' || name === 'early' || name === 'started-response') {
                    client.write(head(name, 'Content-Length: 3\r\n') + 'a');
                    later(() => client.write('b'), D / 2); return;
                }
                if (name === 'chunked' || name === 'terminal-chunk' || name === 'trailers') {
                    client.write(head(name, 'Transfer-Encoding: chunked\r\n') + '1\r\na\r\n');
                    later(() => client.write(name === 'chunked' ? '1\r\nb\r\n' : name === 'trailers' ? '0\r\nX-T: yes\r\n' : ''), D / 2); return;
                }
                if (name === 'enable') { later(() => { server.headersTimeout = D / 2; }, D); return; }
                if (name === 'invalid-property') {
                    server.headersTimeout = NaN; server.requestTimeout = '1';
                    later(() => client.write(get(name)), 2 * D); return;
                }
                if (name === 'disable') {
                    client.write('GET /disable HTTP/1.1\r\n');
                    later(() => { server.headersTimeout = server.requestTimeout = 0; }, D / 3);
                    later(() => client.write('Host: local\r\n\r\n'), 2 * D); return;
                }
                if (name === 'disabled' || name === 'headers-disabled') {
                    client.write('GET /disabled HTTP/1.1\r\n');
                    later(() => client.write('Host: local\r\n\r\n'), D * 1.4); return;
                }
                if (name === 'request-disabled') {
                    client.write(head(name, 'Content-Length: 2\r\n') + 'a');
                    later(() => client.write('b'), 2 * D); return;
                }
                if (name === 'reuse') {
                    client.write('GET /first HTTP/1.1\r\n');
                    later(() => client.write('Host: local\r\n\r\n'), D * 0.65); return;
                }
                if (name === 'pipeline') {
                    client.write(get('first') + head('second', 'Transfer-Encoding: chunked\r\n') + '1\r\nx\r\n');
                    later(() => client.write('0\r\nX-T: yes\r\n\r\n'), D * 1.3); return;
                }
                if (name === 'delayed') { client.write(get(name)); later(() => tracking(0), D); return; }
                if (name === 'peer-eof' || name === 'peer-reset') {
                    client.write(head(name, 'Content-Length: 3\r\n') + 'a');
                    later(() => name === 'peer-eof' ? client.end() : client.destroy(), D);
                    return;
                }
                if (name === 'upgrade') { client.write('GET / HTTP/1.1\r\nHost: local\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\nhead'); return; }
                if (name === 'connect') { client.write('CONNECT local:80 HTTP/1.1\r\nHost: local\r\n\r\nhead'); return; }
                client.write(get(name));
            });
        });
    }
    listen();
}
run();
`;

test("HTTP receive timeout constructor defaults and validation match Node 26", () => {
    const oracle = runOracle(configuration);
    const native = runOnHost(configuration, { gcStress: true });
    assert.equal(native.status, 0, executionFailure(native));
    assert.equal(native.stdout, oracle.stdout);
});

test("HTTP receive deadlines, reuse and cleanup", () => {
    const oracle = runOracle(conversation);
    const native = runOnHost(conversation, {
        gcStress: false,
        timeoutMs: 180000,
    });
    assert.equal(native.status, 0, executionFailure(native));
    assert.equal(native.stdout, oracle.stdout);
});

test("HTTP receive deadline roots, chunked trailers and reuse under GC stress", () => {
    // Enable expiration only after the partial second reception is observed.
    // Forced GC can take tens of seconds to initialize networking; that setup
    // must not race a fixture timer or a client scheduled to send another chunk.
    const source = String.raw`
const http = process.getBuiltinModule('node:http');
const net = process.getBuiltinModule('node:net');
const native = typeof process.versions.nona === 'string';
let first = null, second = null, requests = 0, errors = 0, closes = 0;
let events = '', wire = '', sent = false;
function check(ok) { if (!ok) throw new Error('GC receive lifecycle'); }
const server = http.createServer({headersTimeout: 0, requestTimeout: 0,
    connectionsCheckingInterval: 40, keepAliveTimeout: 0}, (req, res) => {
    requests++;
    if (requests === 1) { first = req; res.end('ok'); }
    else {
        second = req;
        req.on('data', () => { server.requestTimeout = 1; });
        req.on('aborted', () => { events += 'aborted,'; });
        req.on('error', e => { check(e.code === 'ECONNRESET'); events += 'error,'; });
        req.on('close', () => { events += 'close'; });
    }
    req.resume();
});
server.on('connection', socket => socket.on('close', () => { closes++; }));
server.on('clientError', (error, socket) => {
    errors++; check(error.code === 'ERR_HTTP_REQUEST_TIMEOUT');
    if (native) check(server._receiveCount === 0);
    socket.destroy();
});
server.listen(0, '127.0.0.1', () => {
    const client = net.connect(server.address().port, '127.0.0.1');
    client.on('error', () => {});
    client.on('connect', () => client.write('GET /first HTTP/1.1\r\nHost: local\r\n\r\n'));
    client.on('data', chunk => {
        wire += chunk.toString();
        if (!sent && wire.endsWith('ok')) {
            sent = true;
            if (native) check(server._receiveCount === 0);
            client.write('POST /second HTTP/1.1\r\nHost: local\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n0\r\nX-T: yes\r\n');
        }
    });
    client.on('close', () => server.close(() => setTimeout(() => {
        check(first.complete && !second.complete && requests === 2 && errors === 1 && closes === 1);
        check(events === 'aborted,error,close');
        if (native) check(server._receiveCount === 0 && server._receiveHead === null && server._receiveTimer === null);
        console.log('reused connection, missing trailers, one timeout,', events);
    }, 80)));
});
`;
    const oracle = runOracle(source);
    const native = runOnHost(source, { gcStress: true, timeoutMs: 180000 });
    assert.equal(native.status, 0, executionFailure(native));
    assert.equal(native.stdout, oracle.stdout);
});
