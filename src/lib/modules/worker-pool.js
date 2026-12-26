// Internal provider for native filesystem, DNS and compression adapters.
const native = __nonaWorkerPool;
const registerPoller = __nonaIoLoop;

const CONFIGURE = 0,
    SUBMIT = 1,
    NEXT = 2,
    MEASURE = 3,
    TAKE = 4;
const CHANGE = 5,
    CLOSE = 6,
    JOIN = 7,
    STATE = 8,
    SNAPSHOT = 9;
const Bytes = Uint8Array;
const integer = Number.isInteger;
const floor = Math.floor;

const MapConstructor = Map;
const apply = Reflect.apply;
const mapGet = Map.prototype.get;
const mapSet = Map.prototype.set;
const mapDelete = Map.prototype.delete;
const mapForEach = Map.prototype.forEach;
let requests = new MapConstructor();
let retired = 0;
const handles = new WeakMap();
const getId = WeakMap.prototype.get.bind(handles);
const setId = WeakMap.prototype.set.bind(handles);

let pending = 0,
    submitted = 0,
    completed = 0,
    failed = 0;
let cancelled = 0,
    rejected = 0,
    readyId = 0,
    registered = false;
let closing = false,
    shutdownPromise,
    resolveShutdown;

function errorFor(status) {
    const error = new Error(
        "Native worker pool operation failed (" + status + ")",
    );
    const codes = {
        "-1": "ERR_NATIVE_POOL_CANCELLED",
        "-2": "ERR_NATIVE_POOL_SATURATED",
        "-3": "ERR_NATIVE_POOL_CLOSED",
        "-4": "ERR_NATIVE_POOL_START",
        "-5": "ERR_NATIVE_POOL_MEMORY",
        "-6": "ERR_NATIVE_POOL_STALE",
        "-7": "ERR_NATIVE_POOL_GENERATION_LIMIT",
        "-8": "ERR_NATIVE_POOL_ARGUMENT",
    };
    error.code = status > 0 ? "ERR_NATIVE_POOL_OPERATION" : codes[status];
    error.nativeStatus = status;
    return error;
}

export function configure(workers, capacity) {
    if (!integer(workers) || !integer(capacity)) throw errorFor(-8);
    const result = native(CONFIGURE, workers, capacity);
    if (result < 0) throw errorFor(result);
}

function count() {
    return pending;
}

function poll(timeout) {
    readyId = native(NEXT, timeout);
    return readyId > 0 ? 1 : 0;
}

function finishShutdown() {
    native(JOIN);
    if (resolveShutdown) {
        const resolve = resolveShutdown;
        resolveShutdown = undefined;
        resolve();
    }
}

function run() {
    const id = readyId,
        request = apply(mapGet, requests, [id]);
    readyId = 0;
    let bytes, error;
    let status;
    try {
        const length = native(MEASURE, id);
        if (length >= 0) bytes = new Bytes(length);
        status =
            bytes === undefined
                ? native(TAKE, id, 1)
                : native(TAKE, id, 0, bytes);
        if (bytes !== undefined && status === -8) {
            // A rejected destination leaves the ready descriptor owned by the pool.
            native(TAKE, id, 1);
            bytes = undefined;
        }
        if (status !== 0) error = errorFor(status);
    } catch (allocationError) {
        native(TAKE, id, 1);
        error = allocationError;
    }
    apply(mapDelete, requests, [id]);
    pending--;
    // Native Map retains insertion records after delete. Copy live callbacks
    // once per 64 completions (the maximum number of native descriptors).
    if (++retired === 64) {
        const live = new MapConstructor();
        apply(mapForEach, requests, [
            function (callback, generation) {
                apply(mapSet, live, [generation, callback]);
            },
        ]);
        requests = live;
        retired = 0;
    }
    completed++;
    if (status === -1) cancelled++;
    else if (error !== undefined) failed++;
    try {
        request(error, bytes);
    } finally {
        if (closing && pending === 0) finishShutdown();
    }
}

const poller = {
    active: count,
    total: count,
    poll: poll,
    run: run,
    close: function () {
        if (!closing) {
            closing = true;
            native(CLOSE, 0);
        }
        finishShutdown();
    },
};

export function submit(kind, bytes, callback, gated = false) {
    if (!integer(kind) || typeof callback !== "function") throw errorFor(-8);
    if (!registered) {
        registerPoller(poller);
        registered = true;
    }
    const handle = {};
    const id = native(SUBMIT, kind, gated ? 1 : 0, bytes);
    if (id < 0) {
        rejected++;
        if (id === -4) {
            closing = true;
            finishShutdown();
        }
        throw errorFor(id);
    }
    setId(handle, id);
    apply(mapSet, requests, [id, callback]);
    pending++;
    submitted++;
    return handle;
}

export function cancel(handle) {
    const id = getId(handle);
    return id !== undefined && native(CHANGE, id, 0) === 1;
}

// The two probe operations have no filesystem or network side effects.
// Release lets callers test the running/queued cancellation boundary.
export function release(handle) {
    const id = getId(handle);
    return id !== undefined && native(CHANGE, id, 1) === 1;
}

export function state(handle) {
    const id = getId(handle);
    return id === undefined ? 0 : native(STATE, id);
}

export function stats() {
    const snapshot = native(SNAPSHOT);
    return {
        queued: snapshot & 127,
        running: (snapshot >>> 7) & 127,
        ready: (snapshot >>> 14) & 127,
        threads: (snapshot >>> 21) & 31,
        payloadBytes: floor(snapshot / 0x4000000),
        submitted: submitted,
        completed: completed,
        cancelled: cancelled,
        failed: failed,
        rejected: rejected,
        pending: pending,
    };
}

export function shutdown(cancelPending = false) {
    if (shutdownPromise === undefined) {
        shutdownPromise = new Promise(function (resolve) {
            resolveShutdown = resolve;
        });
        if (!closing) {
            closing = true;
            native(CLOSE, cancelPending ? 1 : 0);
        }
        if (pending === 0) finishShutdown();
    }
    return shutdownPromise;
}
