import assert from "node:assert/strict";
import { test } from "node:test";
import { generate } from "../src/backend/x64/codegen.js";
import { compileModuleToIR } from "../src/compiler.js";
import { collectSourceUsage } from "../src/frontend/lexer.js";
import { RuntimeBuilder, slot } from "../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { emitProcessMemory } from "../src/runtime/process-memory.js";
import { rootedFn } from "../src/runtime/root-scope.js";
import { entropySource } from "../src/selfhost-adapters.js";
import { isolatedCrypto, vectors } from "./fixtures/crypto-keys.js";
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
    const run = runNative(linkHost(program), gcStress ? 180_000 : 60_000);
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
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
