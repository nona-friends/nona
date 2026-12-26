import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { compile } from "../src/compiler.js";
import { modulesWorkerPool } from "../src/lib/sources.generated.js";
import { detectHostTarget } from "../src/target.js";
import { timersPreludeSource } from "../src/runtime/timers-source.js";
import { runNative } from "./helpers/native.js";

const target = detectHostTarget();
const nativeSupported = target === "win32-x64" || target === "linux-x64";
const poolImports = `
import { cancel, configure, release, shutdown, state, stats, submit } from 'nona:internal/worker-pool';
function check(ok, message) { if (!ok) throw Error(message); }
const bytes = () => new Uint8Array(0);
const turn = () => new Promise(resolve => setImmediate(resolve));
async function running(handle) {
    while (state(handle) !== 2) await turn();
}
`;

function runPool(source: string, gcStress = false): string {
    const result = compile(poolImports + source, {
        fileName: "native-worker-pool.mjs",
        target: target!,
        gcStress,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const run = runNative(result.image, gcStress ? 60000 : 15000);
    assert.equal(
        run.status,
        0,
        `${run.error ?? ""}\n${run.stderr}\n${run.stdout}`,
    );
    assert.equal(run.stderr.toString(), "");
    return run.stdout.toString().replaceAll("\r\n", "\n");
}

test(
    "worker pool keeps roots and copied buffers through queued cancellation and slot reuse",
    { skip: !nativeSupported },
    () => {
        assert.equal(
            runPool(
                `
check(stats().threads === 0, 'lazy startup');
configure(1, 2);
check(stats().threads === 0, 'configuration started workers');
let firstCompletion, nextCompletion, queuedCompletion;
const firstDone = new Promise(resolve => { firstCompletion = resolve; });
const nextDone = new Promise(resolve => { nextCompletion = resolve; });
const queuedDone = new Promise(resolve => { queuedCompletion = resolve; });
function startOwner() {
    const owner = { label: 'retained owner' };
    ownerRef = new WeakRef(owner);
    const input = new Uint8Array([10, 20, 30, 40]);
    const handle = submit(1, input.subarray(1, 3), (error, result) => {
        check(!error && result.length === 2, 'probe failed');
        check(result[0] === 235 && result[1] === 225, 'input view was not snapshotted');
        console.log(owner.label);
        firstCompletion();
    }, true);
    input[1] = 99;
    return handle;
}
let ownerRef;
const first = startOwner();
let queuedCalls = 0, replacementCalls = 0;
const old = submit(2, bytes(), error => {
    queuedCalls++;
    check(error.code === 'ERR_NATIVE_POOL_CANCELLED', 'queued job executed');
    queuedCompletion();
});
check(cancel(old) && !cancel(old), 'queued cancel is not single-winner');
try {
    submit(1, bytes(), () => check(false, 'rejected callback'));
    check(false, 'ready completion freed its slot too soon');
} catch (error) { check(error.code === 'ERR_NATIVE_POOL_SATURATED', error.message); }
await queuedDone;
const replacement = submit(2, bytes(), error => {
    replacementCalls++;
    check(error.code === 'ERR_NATIVE_POOL_OPERATION' && error.nativeStatus === 1, 'native status lost');
    nextCompletion();
});
check(!cancel(old) && !release(old) && state(old) === 0, 'reused slot accepted a stale token');
await running(first);
await new Promise(resolve => setTimeout(resolve, 2));
check(state(first) === 2, 'timer did not run with gated native work');
check(release(first), 'native gate did not release');
const deadline = performance.now() + 3000;
while (state(first) !== 3)
    check(performance.now() < deadline, 'worker did not publish a result');
check(!cancel(first), 'cancel overrode a committed result');
await firstDone;
await nextDone;
check(!cancel(replacement) && queuedCalls === 1 && replacementCalls === 1, 'duplicate delivery');
await turn();
for (let i = 0; i < 20; i++) ({ i });
check(ownerRef.deref() === undefined, 'completed callback retained its owner');
await shutdown();
const s = stats();
console.log(s.threads, s.pending, s.submitted, s.completed, s.cancelled, s.failed, s.rejected);
`,
                true,
            ),
            "retained owner\n0 0 3 3 1 1 1\n",
        );
    },
);

test(
    "a closed resource can be reused while its previous native job is running",
    { skip: !nativeSupported },
    () => {
        assert.equal(
            runPool(
                `
configure(2, 2);
const resource = { generation: 1, value: 0 };
let calls = 0, stale = 0;
function send(value, gated) {
    const generation = resource.generation;
    return submit(1, new Uint8Array([value]), (error, result) => {
        check(!error && result[0] === 255 - value, 'native result lost');
        calls++;
        if (generation !== resource.generation) {
            stale++;
            return;
        }
        resource.value = result[0];
    }, gated);
}
const old = send(5, true);
await running(old);
// The adapter closes and reopens a resource under the same external ID.
resource.generation++;
const current = send(17, false);
while (state(current) !== 0) await turn();
check(state(old) === 2 && resource.value === 238 && calls === 1, 'replacement blocked');
check(release(old), 'old job did not resume');
await shutdown();
check(calls === 2 && stale === 1 && resource.value === 238, 'stale result reached new resource');
console.log(stats().completed, stats().pending, stats().payloadBytes);
`,
                true,
            ),
            "2 0 0\n",
        );
    },
);

test(
    "cancelling shutdown joins concurrent workers and drains queued and running completions",
    { skip: !nativeSupported },
    () => {
        assert.equal(
            runPool(`
configure(2, 3);
let callbacks = 0;
function cancelled(error) {
    check(error.code === 'ERR_NATIVE_POOL_CANCELLED', 'expected cancellation');
    callbacks++;
}
const one = submit(1, bytes(), cancelled, true);
const two = submit(1, bytes(), cancelled, true);
const waiting = submit(1, bytes(), cancelled, true);
await running(one);
await running(two);
check(state(waiting) === 1 && stats().threads === 2, 'pool exceeded worker count');
check(stats().queued === 1 && stats().running === 2, 'wrong queue depth');
check(cancel(one), 'running cancellation lost');
const closing = shutdown(true);
check(shutdown() === closing, 'shutdown is not idempotent');
try {
    submit(1, bytes(), () => check(false, 'late callback'));
    check(false, 'late admission');
} catch (error) { check(error.code === 'ERR_NATIVE_POOL_CLOSED', error.message); }
await closing;
console.log(callbacks, stats().cancelled, stats().running, stats().pending, stats().threads);
`),
            "3 3 0 0 0\n",
        );
    },
);

test(
    "cancelling shutdown preserves ready success and failure while cancelling running and queued jobs",
    { skip: !nativeSupported },
    () => {
        for (const stress of [false, true]) {
            assert.equal(
                runPool(
                    `
configure(2, 6);
const handles = [], calls = new Uint8Array(6);
let delivered = 0, closing;
function add(i) {
    const input = new Uint8Array([i, 255 - i]);
    handles.push(submit(i === 1 ? 2 : 1, input, (error, output) => {
        check(++calls[i] === 1, 'duplicate callback');
        const old = handles[i];
        check(state(old) === 0 && !cancel(old) && !release(old), 'stale handle');
        if (i === 0) check(!error && output[0] === 255 && output[1] === 0, 'ready bytes');
        else if (i === 1) check(error.code === 'ERR_NATIVE_POOL_OPERATION', 'ready error');
        else check(error.code === 'ERR_NATIVE_POOL_CANCELLED', 'expected cancellation');
        check(shutdown(false) === closing, 'reentrant shutdown changed the promise');
        delivered++;
    }, i >= 2));
    input.fill(17);
}
// Keep JS in this turn so already published results cannot be dispatched yet.
function waitFor(i, expected) {
    const until = Date.now() + 5000;
    while (state(handles[i]) !== expected) check(Date.now() < until, 'worker state timeout');
}
add(0); add(1);
waitFor(0, 3); waitFor(1, 3);
add(2); add(3);
waitFor(2, 2); waitFor(3, 2);
add(4); add(5);
const before = stats();
check(before.queued === 2 && before.running === 2 && before.ready === 2, 'mixed state');
check(before.payloadBytes === 12 && !cancel(handles[0]) && !cancel(handles[1]), 'publication lost');
closing = shutdown(true);
check(closing === shutdown(false), 'first decision lost');
await closing;
const after = stats();
check(after.submitted === 6 && after.completed === 6, 'incomplete shutdown');
check(!after.pending && !after.queued && !after.running && !after.ready, 'remaining jobs');
console.log(delivered, after.failed, after.cancelled, after.threads, after.payloadBytes);
`,
                    stress,
                ),
                "6 1 4 0 0\n",
            );
        }
    },
);

test(
    "graceful shutdown delivers queued work and normal exit accepts beforeExit work",
    { skip: !nativeSupported },
    () => {
        assert.equal(
            runPool(`
configure(1, 2);
const first = submit(1, bytes(), (error, result) => {
    check(!error && result.length === 0, 'drain cancelled running work');
    console.log('first');
}, true);
submit(1, bytes(), (error) => { check(!error, 'drain cancelled queue'); console.log('second'); });
await running(first);
const closing = shutdown();
check(release(first), 'graceful drain requires releasing the gate');
await closing;
console.log('joined', stats().threads);
`),
            "first\nsecond\njoined 0\n",
        );
        assert.equal(
            runPool(`
configure(1, 1);
submit(1, bytes(), error => { check(!error, 'early exit'); console.log('first'); });
process.once('beforeExit', () => {
    submit(1, bytes(), error => { check(!error, 'pool closed during beforeExit'); console.log('last'); });
});
`),
            "first\nlast\n",
        );
    },
);

test(
    "native pool races cancellations against publication across descriptor reuse",
    { skip: !nativeSupported },
    (t) => {
        const result = runPool(`
configure(3, 4);
let slowCalls = 0, callbacks = 0, wins = 0;
const payload = new Uint8Array(1024);
const slow = submit(1, payload, (error, result) => {
    check(!error && result.length === payload.length, 'slow request lost');
    slowCalls++;
}, true);
await running(slow);
async function race(i) {
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    let cancelled = false, delivered = false;
    payload[0] = i;
    const job = submit(1, payload, (error, result) => {
        check(!delivered, 'duplicate callback');
        delivered = true;
        if (cancelled) {
            check(error.code === 'ERR_NATIVE_POOL_CANCELLED' && result === undefined, 'cancel lost');
        } else {
            check(!error && result[0] === 255 - i && result[1023] === 255, 'corrupt completion');
        }
        callbacks++;
        finish();
    }, true);
    await running(job);
    check(release(job), 'gate did not release');
    if (i % 3 !== 0) cancelled = cancel(job);
    if (cancelled) wins++;
    await done;
    check(state(job) === 0 && !cancel(job), 'stale descriptor');
}
const start = performance.now();
await new Promise(resolve => setTimeout(resolve, 2));
const elapsed = performance.now() - start;
for (let i = 0; i < 128; i += 2) {
    await Promise.all([race(i), race(i + 1)]);
    const live = stats();
    check(slowCalls === 0 && live.pending === 1 && live.running === 1, 'wrong live jobs');
    check(live.payloadBytes === 1024 && live.queued === 0 && live.ready === 0, 'payload leak');
}
check(release(slow), 'lost original handle');
await shutdown();
await turn();
const end = stats();
check(end.cancelled === wins && end.submitted === 129 && end.completed === 129, 'totals');
console.log(slowCalls, callbacks, end.threads, end.running, end.queued, end.ready, end.pending, end.payloadBytes);
console.log(elapsed, wins);
`);
        const [summary, metrics] = result.trim().split("\n");
        assert.equal(summary, "1 128 0 0 0 0 0 0");
        const [latency, cancellations] = metrics!.split(" ").map(Number);
        assert.ok(Number.isFinite(latency) && latency! >= 0);
        t.diagnostic(
            `2 ms timer observed after ${latency} ms, ${cancellations} cancellation wins in 128 jobs`,
        );
    },
);

test("worker pool links to Linux and Windows x64 only when imported", () => {
    const workerModule = `import { configure } from 'nona:internal/worker-pool'; configure(1, 1);`;
    for (const target of ["linux-x64", "win32-x64"] as const) {
        const result = compile(workerModule, { fileName: "pool.mjs", target });
        assert.ok(
            result.ok,
            result.ok ? "" : JSON.stringify(result.diagnostics),
        );
        if (target === "win32-x64")
            assert.ok(
                result.imports.some((name) =>
                    name.includes("WakeByAddressAll"),
                ),
            );
    }
    const unused = compile("console.log(1);", {
        fileName: "unused.js",
        target: "win32-x64",
    });
    assert.ok(unused.ok);
    assert.ok(
        !unused.imports.some((name) => name.includes("WakeByAddressAll")),
    );
    const unsupported = compile(workerModule, {
        fileName: "pool.mjs",
        target: "linux-arm64",
    });
    assert.ok(!unsupported.ok);
    assert.match(JSON.stringify(unsupported.diagnostics), /E_HOST_MODULE/);
});

test("timerless native I/O keeps polling signal watches before it closes", () => {
    let alive = true,
        signalPending = false;
    const waits: number[] = [];
    let closed = 0;
    const context = createContext({
        __nonaHostNow: () => 0,
        __nonaHostWait: () => assert.fail("expected native I/O wait"),
        __nonaPromiseDrainJobs() {},
        __nonaRegexpVm: {
            hasSignalWatches: () => true,
            pumpSignals: () => {
                if (signalPending) alive = false;
            },
        },
    });
    runInContext(timersPreludeSource, context);
    const register = runInContext("__nonaIoLoop", context) as (
        poller: unknown,
    ) => void;
    register({
        active: () => Number(alive),
        total: () => Number(alive),
        poll: (timeout: number) => {
            waits.push(timeout);
            assert.ok(timeout >= 0, "signal delivery requires a bounded wait");
            if (timeout > 0) signalPending = true;
            return 0;
        },
        close: () => closed++,
    });
    runInContext("__nonaPromiseDrainJobs()", context);
    assert.deepEqual(waits, [0, 5]);
    assert.equal(closed, 1);
});

test("worker pool bounds callback records while one descriptor remains pending", () => {
    // Native Map keeps an insertion-order record even after delete.
    let highWater = 0;
    class Registry extends Map<number, unknown> {
        records = 0;
        override set(id: number, callback: unknown) {
            if (!this.has(id)) highWater = Math.max(highWater, ++this.records);
            return super.set(id, callback);
        }
    }
    let next = 0,
        ready = 0;
    let poller: { poll(timeout: number): number; run(): void } | undefined;
    const context = createContext({
        Map: Registry,
        __nonaIoLoop: (value: typeof poller) => {
            poller = value;
        },
        __nonaWorkerPool(command: number, id: number) {
            if (command === 1) return ++next;
            if (command === 2) return ready;
            assert.ok(command === 3 || command === 4);
            assert.equal(id, ready);
            return 0;
        },
    });
    const submit = runInContext(
        modulesWorkerPool.replace(/^export /gm, "") + "\nsubmit",
        context,
    );
    const input = new Uint8Array(0);
    let slow = 0,
        fast = 0;
    submit(1, input, () => slow++);
    assert.ok(poller);
    for (let i = 1; i <= 512; i++) {
        submit(1, input, () => {
            assert.equal(++fast, i);
        });
        ready = next;
        assert.equal(poller.poll(0), 1);
        poller.run();
        assert.equal(slow, 0);
    }
    ready = 1;
    assert.equal(poller.poll(0), 1);
    poller.run();
    assert.equal(slow, 1);
    assert.equal(fast, 512);
    assert.ok(highWater <= 66, "callback records grew to " + highWater);
});

test("worker pool discards a ready descriptor when copying its result fails", async () => {
    const id = 1;
    let descriptorOwned = false;
    let joined = false;
    let poller: { poll(timeout: number): number; run(): void } | undefined;
    const context = createContext({
        Uint8Array: function (length: number) {
            return new Uint8Array(length - 1);
        },
        __nonaIoLoop: (registered: typeof poller) => {
            poller = registered;
        },
        __nonaWorkerPool: (
            command: number,
            arg?: number,
            discard?: number,
            bytes?: Uint8Array,
        ) => {
            switch (command) {
                case 1: // SUBMIT
                    descriptorOwned = true;
                    return id;
                case 2: // NEXT
                    return descriptorOwned ? id : 0;
                case 3: // MEASURE
                    assert.equal(arg, id);
                    return 2;
                case 4: // TAKE
                    assert.equal(arg, id);
                    assert.ok(descriptorOwned);
                    if (!discard) {
                        assert.equal(bytes?.byteLength, 1);
                        return -8;
                    }
                    descriptorOwned = false;
                    return 0;
                case 6: // CLOSE
                    return 0;
                case 7: // JOIN
                    assert.ok(
                        !descriptorOwned,
                        "join must follow descriptor reclamation",
                    );
                    joined = true;
                    return 0;
                default:
                    assert.fail("unexpected pool command " + command);
            }
        },
    });
    const { submit, shutdown } = runInContext(
        modulesWorkerPool.replace(/^export /gm, "") +
            "\n({ submit, shutdown })",
        context,
    );
    let callbacks = 0;
    submit(
        1,
        new Uint8Array([3, 4]),
        (
            error: {
                code: string;
                nativeStatus: number;
            },
            bytes: Uint8Array | undefined,
        ) => {
            assert.ok(
                !descriptorOwned,
                "ownership must be released before callback",
            );
            assert.equal(error.code, "ERR_NATIVE_POOL_ARGUMENT");
            assert.equal(error.nativeStatus, -8);
            assert.equal(bytes, undefined);
            callbacks++;
        },
    );
    const closing = shutdown();
    assert.ok(poller);
    assert.equal(poller.poll(0), 1);
    poller.run();
    await closing;
    assert.equal(callbacks, 1);
    assert.ok(joined);
});
