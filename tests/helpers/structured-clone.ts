// Worker-independent source fixtures: keep graph construction usable by #730.
export const propertyMutationFixture = `
for (var array of [false, true]) {
    var events = [], source = array ? [] : {};
    var first = array ? "0" : "first", later = array ? "1" : "later";
    var replaced = array ? "2" : "replaced", last = array ? "3" : "last";
    var proto = Object.create(Object.getPrototypeOf(source));
    Object.defineProperty(proto, later, { get() { events.push("inherited"); return 99; } });
    Object.setPrototypeOf(source, proto);
    Object.defineProperty(source, first, { enumerable: true, get() {
        events.push("first"); delete source[later]; source[replaced] = 42;
        source.added = 100; return 1;
    } });
    Object.defineProperty(source, later, { enumerable: true, configurable: true,
        get() { events.push("deleted"); return 2; } });
    source[replaced] = 3;
    Object.defineProperty(source, last, { enumerable: true, get() { events.push("last"); return 4; } });
    var c = structuredClone(source);
    console.log(array, Object.keys(c).join(), Object.hasOwn(c, later), c[replaced],
        Object.hasOwn(c, "added"), c[first], c[last], events.join(), array ? c.length : 0);
}
`;

export const proxyRejectionFixture = `
var traps = [];
function trap() { traps.push("trap"); throw new Error("trap executed"); }
var handler = { get: trap, ownKeys: trap, getOwnPropertyDescriptor: trap,
    getPrototypeOf: trap, has: trap, apply: trap };
var revoked = Proxy.revocable({}, handler); revoked.revoke();
var revokedFunction = Proxy.revocable(function () {}, handler); revokedFunction.revoke();
for (var value of [new Proxy({}, handler), new Proxy([], handler),
    { nested: new Proxy({}, handler) }, revoked.proxy,
    new Proxy(function () {}, handler), revokedFunction.proxy]) {
    var b = new ArrayBuffer(2);
    try { structuredClone(value, { transfer: [b] }); console.log("accepted"); }
    catch (e) { console.log(e.name, e.code, e instanceof DOMException); }
    console.log(traps.length, b.detached, b.byteLength);
}
`;

export const regexpFlagsFixture = `
for (var throwing of [false, true]) {
    for (var flags of ["", "dgimsuy", "dv"]) {
        var calls = 0, r = new RegExp("a(b)", flags); r.lastIndex = 7;
        for (var key of ["flags", "source", "hasIndices", "global", "ignoreCase", "multiline",
            "dotAll", "unicode", "unicodeSets", "sticky"])
            Object.defineProperty(r, key, { get() {
                calls++; if (throwing) throw new Error("override"); return "overridden";
            } });
        var c = structuredClone({ r: r, again: r });
        console.log(c.r.source, c.r.flags, c.r.lastIndex, c.r !== r, c.r === c.again, calls);
    }
}
`;

export const bufferGraphFixture = `
function bufferGraph(buffer) {
    var graph = {
        buffer: buffer,
        tracking: new Uint8Array(buffer, 2),
        fixed: new Uint16Array(buffer, 2, 2),
        dataTracking: new DataView(buffer, 3),
        dataFixed: new DataView(buffer, 3, 2),
        zero: new Uint8Array(buffer, 8, 0),
        dataZero: new DataView(buffer, 8, 0),
        zeroTracking: new Uint16Array(buffer, 8),
        dataZeroTracking: new DataView(buffer, 8)
    };
    graph.again = graph.tracking;
    graph.other = { buffer: buffer };
    graph.self = graph;
    new Uint8Array(buffer).set([1, 2, 3, 4, 5, 6, 7, 8]);
    return graph;
}
function printGraph(graph, source) {
    console.log(graph !== source, graph.self === graph,
        graph.buffer !== source.buffer, graph.other.buffer === graph.buffer,
        graph.again === graph.tracking, graph.tracking !== source.tracking);
    console.log(graph.tracking.buffer === graph.buffer,
        graph.fixed.buffer === graph.buffer,
        graph.dataTracking.buffer === graph.buffer,
        graph.dataFixed.buffer === graph.buffer);
    console.log(graph.buffer.byteLength, graph.buffer.maxByteLength,
        graph.tracking.byteOffset, graph.tracking.length,
        graph.fixed.byteOffset, graph.fixed.length,
        graph.dataTracking.byteOffset, graph.dataTracking.byteLength,
        graph.dataFixed.byteOffset, graph.dataFixed.byteLength,
        graph.zero.length, graph.dataZero.byteLength);
}
`;

export const resizableBufferFixture = `
var b = new ArrayBuffer(4, { maxByteLength: 16 });
new Uint8Array(b).set([1, 2, 3, 4]);
var calls = 0;
Object.defineProperty(b, "constructor", { get() { calls++; throw new Error("species"); } });
Object.defineProperty(b, "byteLength", { get() { calls++; return 99; } });
Object.defineProperty(b, "maxByteLength", { get() { calls++; return 99; } });
Object.defineProperty(b, "resizable", { get() { calls++; return false; } });
var c = structuredClone(b);
console.log(c !== b, c.byteLength, c.resizable, c.maxByteLength, calls);
c.resize(8); new Uint8Array(c)[0] = 9;
console.log(c.byteLength, new Uint8Array(c).join(), new Uint8Array(b).join());
`;

export const trackingViewsFixture =
    bufferGraphFixture +
    `
var source = bufferGraph(new ArrayBuffer(8, { maxByteLength: 16 }));
var c = structuredClone(source);
printGraph(c, source);
c.buffer.resize(12);
console.log(c.tracking.length, c.fixed.length, c.dataTracking.byteLength, c.dataFixed.byteLength,
    c.zeroTracking.length, c.dataZeroTracking.byteLength);
c.tracking[0] = 77;
console.log(source.tracking[0], c.dataTracking.getUint8(0));
c.buffer.resize(3);
console.log(c.tracking.length, c.fixed.length, c.dataTracking.byteLength);
try { console.log(c.dataFixed.byteLength); } catch (e) { console.log(e.name); }
c.buffer.resize(10);
console.log(c.tracking.length, c.fixed.length, c.dataTracking.byteLength, c.dataFixed.byteLength,
    c.zero.byteOffset, c.zero.length, c.dataZero.byteOffset, c.dataZero.byteLength,
    c.zeroTracking.length, c.dataZeroTracking.byteLength,
    new Uint8Array(c.buffer).join(), source.buffer.byteLength);
`;

export const sharedBufferFixture =
    bufferGraphFixture +
    `
for (var growable of [false, true]) {
    var source = bufferGraph(growable ? new SharedArrayBuffer(8, { maxByteLength: 16 }) : new SharedArrayBuffer(8));
    var c = structuredClone(source);
    printGraph(c, source);
    console.log(c.buffer.growable, c.buffer.maxByteLength);
    c.tracking[0] = 77;
    source.dataTracking.setUint8(0, 88);
    console.log(source.tracking[0], c.dataTracking.getUint8(0));
    var alias = structuredClone(c.buffer);
    console.log(alias !== c.buffer, alias !== source.buffer, new Uint8Array(alias)[2]);
    if (growable) {
        alias.grow(12);
        console.log(source.buffer.byteLength, c.buffer.byteLength, c.tracking.length,
            c.fixed.length, c.dataTracking.byteLength, c.dataFixed.byteLength);
        source.buffer.grow(16);
        console.log(alias.byteLength, c.tracking.length, c.dataTracking.byteLength);
    }
    // A distinct clone wrapper still has the same Shared Data Block. Species
    // must not turn slice into an overlapping write to its source storage.
    source.buffer.constructor = { [Symbol.species]: function () { return c.buffer; } };
    try { source.buffer.slice(1); console.log("slice accepted shared storage"); }
    catch (e) { console.log(e.name); }
    console.log(new Uint8Array(source.buffer).join());
}
`;

export const transferBufferFixture =
    bufferGraphFixture +
    `
var fixed = bufferGraph(new ArrayBuffer(8));
var fixedClone = structuredClone(fixed);
printGraph(fixedClone, fixed);
fixedClone.tracking[0] = 55;
console.log(fixed.tracking[0], fixedClone.tracking[0]);
var fixedTransferred = structuredClone(fixed, { transfer: [fixed.buffer] });
printGraph(fixedTransferred, fixed);
console.log(fixed.buffer.detached, fixedTransferred.buffer.resizable, fixedTransferred.buffer.maxByteLength);
var source = bufferGraph(new ArrayBuffer(8, { maxByteLength: 16 }));
var c = structuredClone(source, { transfer: [source.buffer] });
printGraph(c, source);
console.log(source.buffer.detached, source.tracking.length, source.fixed.length);
c.buffer.resize(12);
console.log(c.tracking.length, c.fixed.length, c.dataTracking.byteLength, c.dataFixed.byteLength);
var next = structuredClone(c, { transfer: [c.buffer] });
console.log(c.buffer.detached, next.buffer.resizable, next.buffer.maxByteLength,
    next.tracking.length, next.tracking[0], next.again === next.tracking);
`;

export const invalidViewsFixture = `
function attempt(value) {
    try { var c = structuredClone(value); console.log("ok", c.byteLength); }
    catch (e) { console.log(e.name); }
}
for (var kind of [0, 1, 2, 3]) {
    var b = new ArrayBuffer(8, { maxByteLength: 16 });
    var v = kind === 0 ? new Uint8Array(b, 4, 2) :
        kind === 1 ? new Uint8Array(b, 4) :
        kind === 2 ? new DataView(b, 4, 2) : new DataView(b, 4);
    b.resize(3); attempt(v);
    b.resize(8); attempt(v);
    b.transfer(); attempt(v);
}
attempt(new Uint8Array(new ArrayBuffer(0, { maxByteLength: 8 })));
attempt(new DataView(new ArrayBuffer(0, { maxByteLength: 8 })));
`;

export const transferOrderFixture = `
for (var mode of ["mutate", "grow", "shrink", "detach", "fail", "laterDetach"]) {
    var a = new ArrayBuffer(8, { maxByteLength: 16 }), b = new ArrayBuffer(2);
    new Uint8Array(a)[0] = 1;
    var events = [];
    var source = { a: a, get change() {
        events.push("get");
        if (mode === "mutate") new Uint8Array(a)[0] = 9;
        if (mode === "grow") a.resize(12);
        if (mode === "shrink") a.resize(2);
        if (mode === "detach") a.transfer();
        if (mode === "laterDetach") b.transfer();
        if (mode === "fail") return function () {};
        return a;
    }, b: b };
    try {
        var c = structuredClone(source, { transfer: [a, b] });
        console.log(mode, c.a === c.change, c.a.byteLength, c.a.resizable,
            c.a.maxByteLength, new Uint8Array(c.a)[0], c.b.byteLength, c.b.detached);
    } catch (e) { console.log(mode, e.name); }
    console.log(events.join(), a.detached, a.byteLength, b.detached, b.byteLength);
}
for (var mode of ["duplicate", "invalid", "detached", "iterator"]) {
    var b = new ArrayBuffer(2), d = new ArrayBuffer(1); d.transfer();
    var events = [];
    var source = { get value() { events.push("get"); return 1; } };
    var list = mode === "duplicate" ? [b, b] : mode === "invalid" ? [b, {}] :
        mode === "detached" ? [b, d] : { [Symbol.iterator]() {
            events.push("iterator"); throw new RangeError("iterator");
        } };
    try { structuredClone(source, { transfer: list }); console.log("ok"); }
    catch (e) { console.log(mode, e.name); }
    console.log(events.join(), b.detached, b.byteLength);
}
for (var entry of [null, 1, "x", function () {}, new SharedArrayBuffer(1), new Uint8Array(1)]) {
    var b = new ArrayBuffer(1);
    try { structuredClone(1, { transfer: [b, entry] }); console.log("ok"); }
    catch (e) { console.log(e.name, b.detached); }
}
for (var mode of ["grow", "shrink", "detach"]) {
    var b = new ArrayBuffer(8, { maxByteLength: 16 });
    var fixed = new Uint8Array(b, 2, 4), tracking = new DataView(b, 2);
    try {
        var c = structuredClone({ fixed: fixed, tracking: tracking, get change() {
            if (mode === "grow") b.resize(12);
            if (mode === "shrink") b.resize(2);
            if (mode === "detach") b.transfer();
            return b;
        } }, { transfer: [b] });
        console.log(mode, c.fixed.length, c.tracking.byteLength, c.change.byteLength);
    } catch (e) { console.log(mode, e.name); }
    console.log(b.detached, b.byteLength);
}
for (var type of ["typedFixed", "typedTracking", "dataFixed", "dataTracking"]) {
    var b = new ArrayBuffer(8, { maxByteLength: 16 });
    var view = type === "typedFixed" ? new Uint8Array(b, 0, 0) :
        type === "typedTracking" ? new Uint8Array(b) :
        type === "dataFixed" ? new DataView(b, 0, 0) : new DataView(b);
    try {
        structuredClone({ view: view, get detach() { b.transfer(); return 1; } }, { transfer: [b] });
        console.log("ok");
    } catch (e) { console.log(type, e.name, b.detached); }
}
for (var mode of ["duplicate", "invalid", "detach"]) {
    var a = new ArrayBuffer(1), b = new ArrayBuffer(2), events = [];
    var list = { [Symbol.iterator]: function* () {
        events.push("first"); yield a;
        events.push("second"); yield mode === "duplicate" ? a : mode === "invalid" ? {} : b;
        events.push("last"); if (mode === "detach") b.transfer();
    } };
    try { structuredClone(1, { transfer: list }); console.log("ok"); }
    catch (e) { console.log(mode, e.name); }
    console.log(events.join(), a.detached, b.detached);
}
for (var type of ["typedFixed", "typedTracking", "dataFixed", "dataTracking"])
for (var failLater of [false, true]) {
    var b = new ArrayBuffer(8, { maxByteLength: 16 }), transfer = new ArrayBuffer(1), events = [];
    try {
        var c = structuredClone({ b: b, get view() {
            events.push("view"); b.resize(12);
            return type === "typedFixed" ? new Uint8Array(b, 8, 4) :
                type === "typedTracking" ? new Uint8Array(b) :
                type === "dataFixed" ? new DataView(b, 8, 4) : new DataView(b);
        }, get last() { events.push("last"); return failLater ? function () {} : 1; } }, { transfer: [transfer] });
        console.log(type, c.b.byteLength, c.view.byteLength, c.view.buffer === c.b);
    } catch (e) { console.log(type, e.name); }
    console.log(events.join(), transfer.detached, b.byteLength);
}
`;
