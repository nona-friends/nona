import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { test } from "node:test";
import { generate } from "../src/backend/x64/codegen.js";
import { compileModuleToIR } from "../src/compiler.js";
import { collectSourceUsage } from "../src/frontend/lexer.js";
import { RuntimeBuilder, slot } from "../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { emitProcessMemory } from "../src/runtime/process-memory.js";
import { rootedFn } from "../src/runtime/root-scope.js";
import { entropySource } from "../src/selfhost-adapters.js";
import {
    isolatedCrypto,
    vectors,
    withoutKeyEvidence,
} from "./fixtures/crypto-keys.js";
import { runNative } from "./helpers/native.js";
import { linkHost } from "./helpers/program.js";

// Observe live backing stores after an explicit collection, without installing
// process or exposing a collection hook in production. WeakRefs alone would
// miss a provider that leaked the bytes but dropped the KeyObject wrapper.
function runWithCollection(source: string, gcStress: boolean) {
    const { result: ir, usage } = collectSourceUsage(() =>
        compileModuleToIR(source, "keys.mjs"),
    );
    const program = generate(ir, { gcStress, link: usage });
    const b = new RuntimeBuilder();
    b.bundle = program;
    if (!program.fragments.some((f) => f.name === "process.heapSnapshot.code"))
        emitProcessMemory(b);
    prependFunctionBuiltin(
        b,
        "test.collectKeyBytes",
        "collectKeyBytes",
        0,
        "rt.globalObject",
    );
    rootedFn(
        b,
        "test.collectKeyBytes.code",
        72,
        [{ kind: "output", register: "rcx" }],
        (a) => {
            a.store(slot(64), "rcx");
            a.call("rt.collect");
            a.lea("rcx", slot(32));
            a.call("process.heapSnapshot.code");
            a.load("rax", slot(48)); // arrayBuffers, offset 16 in the snapshot
            a.cvtsi2sd("xmm0", "rax");
            a.load("rcx", slot(64));
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
            a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        },
    );
    const run = withoutKeyEvidence(() =>
        runNative(linkHost(program), gcStress ? 180_000 : 60_000),
    );
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, "native collection fixture failed");
    return run.stdout.toString();
}

test("crypto keys: secret copies and generated keys survive stress and release their buffers", () => {
    // WeakRef keeps its target through the creating/dereferencing job.
    const output = runWithCollection(
        `
import { isKeyObject } from 'node:util/types';
import { isDeepStrictEqual } from 'node:util';
import { createSecretKey, generateKeySync } from 'node:crypto';
const baseline = globalThis.collectKeyBytes();
function batch() {
    const input = new Uint8Array(64).fill(42);
    const keys = [generateKeySync('aes', {length: 256})];
    for (let i = 0; i < 4; i++) keys.push(createSecretKey(input));
    input.fill(0);
    return keys;
}
let kept = batch();
const refs = kept.map(key => new WeakRef(key));
setImmediate(() => {
    const bytes = globalThis.collectKeyBytes() - baseline;
    console.log(bytes, refs.every((ref, i) => ref.deref() === kept[i]),
        kept[0].export().length, kept[1].export()[0], kept[2].equals(kept[4]),
        kept.every(isKeyObject), isDeepStrictEqual(kept[2], kept[4]));
    kept = null;
    setImmediate(() => {
        console.log(globalThis.collectKeyBytes() - baseline,
            refs.every(ref => ref.deref() === undefined), globalThis.collectKeyBytes() - baseline);
    });
});
`,
        true,
    );
    assert.equal(output, "288 true 32 42 true true true\n0 true 0\n");
});

test("crypto keys: derived public keys outlive private components without retaining them", () => {
    // Use explicit collections between operations instead of stress inside
    // each field operation. Count the decoded RFC components independently.
    function size(fields: string[]) {
        return vectors.reduce(
            (sum, key) =>
                sum +
                Object.entries(key).reduce(
                    (n, [name, value]) =>
                        n +
                        (fields.includes(name)
                            ? Buffer.from(value, "base64url").length
                            : 0),
                    0,
                ),
            0,
        );
    }
    const publicBytes = size(["n", "e", "x", "y"]);
    const privateBytes = size(["d", "p", "q", "dp", "dq", "qi"]);
    const output = runWithCollection(
        `
import { createPrivateKey, createPublicKey } from 'node:crypto';
const fixtures = ${JSON.stringify(vectors)};
const baseline = globalThis.collectKeyBytes();
let privateKeys = fixtures.map(key => createPrivateKey({key, format:'jwk'}));
let publicKeys = privateKeys.map(key => createPublicKey(key));
const refs = privateKeys.map(key => new WeakRef(key));
setImmediate(() => {
    console.log(globalThis.collectKeyBytes() - baseline,
        privateKeys.every((key, i) => key.export({format:'jwk'}).d === fixtures[i].d));
    privateKeys = null;
    setImmediate(() => {
        console.log(globalThis.collectKeyBytes() - baseline,
            refs.every(ref => ref.deref() === undefined),
            publicKeys.every((key, i) => {
                const jwk = key.export({format:'jwk'});
                return !('d' in jwk) && Object.keys(jwk).every(k => jwk[k] === fixtures[i][k]);
            }));
        publicKeys = null;
        setImmediate(() => console.log(globalThis.collectKeyBytes() - baseline));
    });
});
`,
        false,
    );
    assert.equal(
        output,
        `${privateBytes + publicBytes} true\n${publicBytes} true true\n0\n`,
    );
});

test("signature lifetime: pending jobs retain only selected bytes and required key components", () => {
    const key = createPrivateKey({ key: vectors[3], format: "jwk" });
    const sig = sign(null, Buffer.from("test"), {
        key,
        context: Buffer.from("ctx"),
    });
    const output = runWithCollection(
        `
import { createPrivateKey, sign, verify } from 'node:crypto';
import { Buffer } from 'node:buffer';
const baseline = globalThis.collectKeyBytes();
const expected = '${sig.toString("hex")}';
let calls = 0;
let callbackRef;
function done(error, value) {
    console.log('result',error === null,Buffer.isBuffer(value) ? value.toString('hex') === expected : value === true);
    if (++calls === 2)
        setImmediate(() => console.log('complete',globalThis.collectKeyBytes() - baseline,
            callbackRef.deref() === undefined));
}
function submit() {
    const input = {key:${JSON.stringify(vectors[3])},format:'jwk'};
    const key = createPrivateKey(input);
    const other = createPrivateKey(input);
    const region = new Uint8Array(1024);
    region.set(Buffer.from('testctx'),2);
    region.set(Buffer.from(expected,'hex'),10);
    const data = new Uint16Array(region.buffer,2,2);
    const context = new DataView(region.buffer,6,3);
    const signature = new DataView(region.buffer,10,64);
    const callback = (error,value) => done(error,value);
    callbackRef = new WeakRef(callback);
    sign(null,data,{key,context},callback);
    verify(null,data,{key:other,context},signature,callback);
    return [key,other,data,context,signature,region.buffer].map(value => new WeakRef(value));
}
setImmediate(() => console.log('pending',globalThis.collectKeyBytes() - baseline,
    refs.every(ref => ref.deref() === undefined),calls));
const refs = submit();
`,
        false,
    );
    // Sign needs a seed and a public point, Verify just a point. Each job
    // owns four message and three context bytes. Only Verify owns a signature.
    const pending = 64 + 32 + 2 * (4 + 3) + 64;
    assert.equal(
        output,
        `pending ${pending} true 0\nresult true true\nresult true true\ncomplete 0 true\n`,
    );
});

test("signature lifetime: rejected and failed jobs release imports and preserve reusable keys", () => {
    const output = runWithCollection(
        `
import { createPrivateKey, sign, verify } from 'node:crypto';
const baseline = globalThis.collectKeyBytes();
let kept = createPrivateKey({key:${JSON.stringify(vectors[3])},format:'jwk'});
const ref = new WeakRef(kept);
function submit() {
    const key = kept.export({format:'der',type:'pkcs8'});
    const encoded = {key,format:'der',type:'pkcs8'};
    try { sign('unknown','message',encoded,failed); }
    catch (e) { console.log('sync',e.code); }
    sign('sha256','message',encoded,failed);
    sign('sha256','message',kept,failed);
    key.fill(0);
    return new WeakRef(key);
}
let calls = 0;
function failed(error) {
    console.log('failed',arguments.length,error.code);
    if (++calls === 2) setImmediate(reuse);
}
function reuse() {
    console.log('kept',globalThis.collectKeyBytes() - baseline,ref.deref() === kept);
    const sig = sign(null,'message',kept);
    globalThis.collectKeyBytes();
    console.log('reuse',verify(null,'message',kept,sig));
    kept = null;
    setImmediate(() => console.log('released',globalThis.collectKeyBytes() - baseline,
        ref.deref() === undefined));
}
setImmediate(() => console.log('pending',globalThis.collectKeyBytes() - baseline,
    encodedRef.deref() === undefined));
const encodedRef = submit();
`,
        false,
    );
    // One persistent and one transient key, plus two seven-byte messages.
    assert.equal(
        output,
        "sync ERR_CRYPTO_INVALID_DIGEST\npending 142 true\n" +
            "failed 1 ERR_OSSL_INVALID_DIGEST\n".repeat(2) +
            "kept 64 true\nreuse true\nreleased 0 true\n",
    );
});

test("signature lifetime: streams release abandoned, consumed and failed updates", () => {
    const output = runWithCollection(
        `
import { createPrivateKey, createSign, createVerify } from 'node:crypto';
const key = createPrivateKey({key:${JSON.stringify(vectors[0])},format:'jwk'});
const baseline = globalThis.collectKeyBytes();
let signer = createSign('sha256'), verifier = createVerify('sha256');
function update() {
    const input = new Uint8Array(1024).fill(42);
    signer.update(input.subarray(0,5)).update(input.subarray(5,12));
    verifier.update(input.subarray(0,12));
    const abandoned = createVerify('sha256').update(input);
    try { signer.sign({key,padding:'bad'}); } catch (e) { console.log(e.code); }
    return [abandoned,input.buffer].map(value => new WeakRef(value));
}
const refs = update();
const owners = [new WeakRef(signer),new WeakRef(verifier)];
setImmediate(() => {
    console.log('pending',globalThis.collectKeyBytes() - baseline,
        refs.every(ref => ref.deref() === undefined));
    const sig = signer.sign(key);
    globalThis.collectKeyBytes();
    console.log('verified',verifier.verify(key,sig));
    setImmediate(() => {
        console.log('consumed',globalThis.collectKeyBytes() - baseline,
            owners.every(ref => ref.deref() !== undefined));
        signer = createSign('sha256').update(new Uint8Array(100));
        try { signer.sign({key,padding:3}); } catch (e) { console.log(e.code); }
        setImmediate(() => {
            console.log('failed',globalThis.collectKeyBytes() - baseline);
            signer = verifier = null;
            setImmediate(() => console.log('released',globalThis.collectKeyBytes() - baseline,
                owners.every(ref => ref.deref() === undefined)));
        });
    });
});
`,
        false,
    );
    assert.equal(
        output,
        "ERR_INVALID_ARG_VALUE\npending 24 true\nverified true\nconsumed 0 true\n" +
            "ERR_OSSL_INVALID_PADDING_MODE\nfailed 0\nreleased 0 true\n",
    );
});

test("signature lifetime: deferred signing failure, verification and streaming updates survive GC stress", () => {
    // Both RSA paths stop before exponentiation: signing rejects a context
    // in the provider, and verification rejects a short signature.
    const rsa = vectors[0];
    const pub = createPublicKey({ key: rsa, format: "jwk" }).export({
        format: "jwk",
    });
    const size = (...values: string[]) =>
        values.reduce((sum, v) => sum + Buffer.byteLength(v, "base64url"), 0);
    const publicBytes = size(rsa.n, rsa.e);
    const privateBytes = size(rsa.d, rsa.p, rsa.q, rsa.dp, rsa.dq, rsa.qi);
    const output = runWithCollection(
        `
import { createPublicKey, createVerify, sign, verify } from 'node:crypto';
const baseline = globalThis.collectKeyBytes();
let calls = 0, failure, rejected;
function submit() {
    const key = createPublicKey({key:${JSON.stringify(pub)},format:'jwk'});
    const region = new Uint8Array(64).fill(42);
    const data = region.subarray(2,6);
    const context = new DataView(region.buffer,6,3);
    const stream = createVerify('sha256').update(data);
    const input = {key:${JSON.stringify(rsa)},format:'jwk',context};
    sign('sha256',data,input,failed);
    verify('sha256',data,key,data,verified);
    return [input,key,region.buffer,stream].map(value => new WeakRef(value));
}
function failed(error) {
    failure = arguments.length === 1 && error.code;
    complete();
}
function verified(error,value) {
    rejected = arguments.length === 2 && error === null && value === false;
    complete();
}
function complete() {
    if (++calls === 2) setImmediate(() => console.log('released',calls,failure,rejected,
        globalThis.collectKeyBytes() - baseline));
}
setImmediate(() => console.log('pending',globalThis.collectKeyBytes() - baseline,
    refs.every(ref => ref.deref() === undefined),calls));
const refs = submit();
`,
        true,
    );
    // Two public records, one private import, two four-byte messages,
    // a three-byte context and a four-byte signature. No abandoned updates.
    const pending = 2 * publicBytes + privateBytes + 2 * 4 + 3 + 4;
    assert.equal(
        output,
        `pending ${pending} true 0\nreleased 2 ERR_CRYPTO_OPERATION_FAILED true 0\n`,
    );
});

// Keys have no native handles. Intercept only the FFI boundary of the real
// entropy adapter, including a collection with a read in progress. Exercise
// both adapters on either host without opening a real file or loading a DLL.
for (const target of ["linux-x64", "win32-x64"] as const)
    test(`crypto keys: ${target} entropy ownership on success, failure and collection`, () => {
        const provider = (entropySource(target) + isolatedCrypto).replace(
            "import {define} from 'nona:ffi';",
            `
let request = 0, closed = [];
function define(library, name) {
    if (library === 'bcrypt.dll' && name === 'BCryptGenRandom')
        return (handle, bytes, size, flags) => {
            if (handle !== null || flags !== 2) throw new Error('expected system RNG');
            globalThis.collectKeyBytes();
            if (++request !== 1) return -1;
            bytes.fill(42);
            return 0;
        };
    if (library !== 'syscall') throw new Error('unexpected library');
    if (name === '2') return () => ++request === 3 ? -1 : 40 + request;
    if (name === '0') return (fd, bytes, size) => {
        globalThis.collectKeyBytes();
        if (fd === 41) {
            const count = Math.min(8, size);
            bytes.fill(42, 0, count);
            return count;
        }
        return size === 16 ? 8 : -1; // failed read after partial success
    };
    if (name === '3') return fd => { closed.push(fd); return 0; };
    throw new Error('unexpected entropy call');
}
`,
        );
        const output = runWithCollection(
            provider +
                `
const baseline = globalThis.collectKeyBytes();
function exercise() {
    // The successful read takes two calls on Linux. Neither view may escape.
    const retained = [];
    const original = Uint8Array.prototype.subarray;
    Uint8Array.prototype.subarray = function (start, end) {
        const view = original.call(this, start, end);
        retained.push(view);
        return view;
    };
    const key = generateKeySync('aes', {length:128});
    Uint8Array.prototype.subarray = original;
    for (const view of retained) view.fill(0);
    console.log(key.symmetricKeySize, retained.length, key.export().every(b => b === 42), closed.join());
    for (let i = 0; i < 2; i++) {
        try { generateKeySync('aes', {length:128}); }
        catch (err) { console.log(err.message, closed.join()); }
    }
}
exercise();
globalThis.collectKeyBytes();
console.log(request, globalThis.collectKeyBytes() - baseline, closed.join());
`,
            false,
        );
        assert.equal(
            output,
            target === "linux-x64"
                ? "16 0 true 41\nCannot read OS entropy 41,42\nCannot open OS entropy source 41,42\n3 0 41,42\n"
                : "16 0 true \nCannot obtain OS entropy \nCannot obtain OS entropy \n3 0 \n",
        );
    });
